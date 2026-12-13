// Fixed public destinations. No offer-provided URL is fetched.
export const GENESIS = '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800';
export const MODEL = 'qwen/qwen3-8b';
export const LIMIT = 50;
export const COMMUNITY_RPC = 'wss://flop-testnet-rpc.publicnode.com';
export function littleEndian(hex) {
  return BigInt('0x'+hex.slice(2).match(/../g).reverse().join(''));
}
export const URLS = Object.freeze({
  limits: 'https://faucet.flop.network/limits',
  catalog: 'https://gateway.testnet.flop.network/v1/models',
  mailbox: 'https://mailbox.testnet.flop.network/api/session-offers',
  rpc: 'wss://testnet.flop.network'
});
const timeout = 10000;
const timestampNow = '0xf0c365c3cf59d671eb72da0e7a4113c49f1f0515f462cdcf84e0f1d6045dfcbb';

export async function get(url) {
  let status = null;
  try {
    const res = await fetch(url, {
      method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout)
    });
    status = res.status;
    if (status !== 200) {
      await res.body?.cancel();
      return { status };
    }
    const chunks = [];
    let length = 0;
    const reader=res.body.getReader();
    for (;;) {
      const {done,value:chunk}=await reader.read();
      if(done)break;
      length += chunk.length;
      if (length > 8 * 1024 * 1024) { await reader.cancel(); throw new Error('Public response exceeded 8 MiB'); }
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(length);
    let start = 0;
    for(const chunk of chunks){bytes.set(chunk,start);start+=chunk.length;}
    return { status, body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch (error) {
    return { status, error: error.cause?.code ?? error.name + ' ' + error.message };
  }
}

// Read block zero, then the header and Timestamp.Now at exactly one finalized hash.
// Timestamp.Now is a SCALE-encoded little-endian u64 millisecond timestamp.
export async function readFinality({ feeInputs = false, community = false } = {}) {
  const socket = new WebSocket(community ? COMMUNITY_RPC : URLS.rpc);
  let nextId = 0;
  let pending;
  const stopped = new Promise((_, reject) => {
    socket.addEventListener('error', event => reject(new Error(event.message || 'WSS connection error')), { once: true });
    socket.addEventListener('close', () => reject(new Error('WSS connection closed')), { once: true });
  });
  const timer = AbortSignal.timeout(timeout);
  const deadline = new Promise((_, reject) => timer.addEventListener('abort', () => reject(new Error('WSS timeout')), { once: true }));
  socket.addEventListener('message', ({ data }) => {
    if (!pending) return;
    try {
      if(typeof data!=='string'||data.length>262144) throw Error('Invalid RPC message');
      const msg = JSON.parse(data);
      if (msg.id !== nextId) return;
      if (msg.jsonrpc!=='2.0'||msg.error||msg.result==null) throw new Error('RPC read failed');
      pending.resolve(msg.result);
    } catch (error) {
      pending.reject(error);
    }
  });
  function read(method, params) {
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      socket.send(JSON.stringify({ jsonrpc: '2.0', id: ++nextId, method, params }));
    });
  }
  async function sample() {
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    const genesis = await read('chain_getBlockHash', [0]);
    if (genesis !== GENESIS) return { genesis };
    const hash = await read('chain_getFinalizedHead', []);
    if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid finalized head');
    const header = await read('chain_getHeader', [hash]);
    const timestamp = await read('state_getStorage', [timestampNow, hash]);
    const point = { genesis, hash, height: header?.number, timestamp };
    // Optional public statistics only. Pin both reads to the same finalized block.
    if (feeInputs) {
      const version = await read('state_getRuntimeVersion', [hash]);
      point.spec = version?.specVersion;
      if (point.spec === 1014049) {
        // Twox128(TransactionPayment) || Twox128(NextFeeMultiplier), a little-endian u128.
        const key = '0x3f1467a096bcd71a5b6a0c8155e208103f2edf3bdf381debe331ab7446addfdc';
        point.multiplierLE = await read('state_getStorage', [key, hash]);
      }
    }
    return point;
  }
  try {
    return await Promise.race([stopped, deadline, sample()]);
  } catch (error) {
    return { error: error.message };
  } finally {
    socket.close();
  }
}

// Same pinned chain and four public reads when the WebSocket transport is unavailable.
export async function readHttpFinality() {
  let nextId = 0;
  async function rpc(method, params) {
    const id = ++nextId;
    const res = await fetch('https://testnet.flop.network', { method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error('RPC HTTP ' + res.status);
    const msg = await res.json();
    if (msg.id !== id || msg.error || msg.result == null) throw new Error('RPC read failed: ' + method);
    return msg.result;
  }
  try {
    const genesis = await rpc('chain_getBlockHash', [0]);
    if (genesis !== GENESIS) return { genesis };
    const hash = await rpc('chain_getFinalizedHead', []);
    if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid finalized head');
    const [header, timestamp] = await Promise.all([rpc('chain_getHeader', [hash]), rpc('state_getStorage', [timestampNow, hash])]);
    return { genesis, hash, height: header?.number, timestamp };
  } catch (e) { return { error: e.message }; }
}

export async function samplePublic() {
  const [limits, catalog, finality] = await Promise.all([get(URLS.limits), get(URLS.catalog), readFinality()]);
  const rows = Array.isArray(catalog.body?.data) ? catalog.body.data.filter(entry => entry?.id === MODEL) : [];
  const filter = rows.length === 1 ? rows[0]['x-flop']?.model_hash : null;
  let mailbox = { skipped: 'Exact registry model hash unavailable or ambiguous.' };
  if (typeof filter === 'string' && /^0x[\da-f]{64}$/i.test(filter)) {
    const query = new URLSearchParams({ model: filter, limit: String(LIMIT), offset: '0' });
    mailbox = { filter, ...await get(URLS.mailbox + '?' + query) };
  }
  return { source: 'public-read-only', checkedAt: new Date().toISOString(), limits, catalog, mailbox, finality };
}
