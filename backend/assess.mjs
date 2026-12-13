import { GENESIS, LIMIT, MODEL } from './public.mjs';

const budget = 10n ** 18n;
const reserve = budget / 10n;
const hash = value => typeof value === 'string' && /^0x[\da-f]{64}$/i.test(value);
const uint = value => typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
const block = value => uint(value) || (Number.isSafeInteger(value) && value >= 0);

function status(read) {
  if (read?.skipped) return 'skipped';
  if (read?.error) return read.status ? 'HTTP ' + read.status + ' unreadable' : 'unreachable';
  return Number.isInteger(read?.status) ? 'HTTP ' + read.status : 'unknown';
}

export function finality(read, checkedMs) {
  if (!read || read.error) return { status: 'unavailable', reason: read?.error ?? 'missing RPC evidence' };
  if (read.genesis !== GENESIS) return { status: 'genesis-mismatch' };
  if (!hash(read.hash) || !/^0x[0-9a-f]+$/i.test(read.height) || !/^0x[0-9a-f]{16}$/i.test(read.timestamp)) {
    return { status: 'incomplete' };
  }
  const stamp = Buffer.from(read.timestamp.slice(2), 'hex').readBigUInt64LE();
  const age = BigInt(checkedMs) - stamp;
  if (age < 0n || age > 120000n) return { status: 'stale-or-future' };
  return {
    status: 'fresh-at-capture', genesisHash: GENESIS, finalizedHash: read.hash,
    height: String(BigInt(read.height)), timeUtc: new Date(Number(stamp)).toISOString(), ageMs: Number(age)
  };
}

function endpoint(venue) {
  const text = venue?.endpoint ?? venue?.endpointUrl ?? venue?.url;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.origin : null;
  } catch {
    return null;
  }
}

export function inspect(row, registry, head, checkedMs, rowIndex) {
  const fail = [], unknown = [];
  const offer = row?.offer ?? {};
  const facts = row?.onChainFacts ?? {};
  function flag(value, expected, reason) {
    if (typeof value !== 'boolean') unknown.push(reason + '-unknown');
    else if (value !== expected) fail.push(reason);
  }
  flag(facts.active, true, 'inactive');
  flag(facts.blacklisted, false, 'blacklisted');
  flag(row?.venueVerified, true, 'venue-not-declared-verified');
  const origin = endpoint(row?.venue);
  if (row?.venueVerified === true && !origin) unknown.push('declared-https-endpoint-missing');
  if (!hash(offer.modelHash) || !Number.isInteger(offer.precision)) unknown.push('offer-model-incomplete');
  else if (offer.modelHash.toLowerCase() !== registry.model_hash.toLowerCase() || offer.precision !== registry.precision) fail.push('model-or-precision-mismatch');
  for (const key of ['genesis', 'genesisHash']) {
    if (Object.hasOwn(offer, key) && offer[key] !== GENESIS) { fail.push('offer-genesis-mismatch'); break; }
  }
  if (!/^0x[\da-f]{128}$/i.test(row?.minerSignature) || !hash(offer.enclaveKey) ||
      typeof offer.miner !== 'string' || !offer.miner || !block(offer.nonce)) unknown.push('incomplete-signed-offer');
  if (!block(offer.maxTurns) || !block(offer.maxDuration)) unknown.push('turn-or-duration-unknown');
  else if (BigInt(offer.maxTurns) === 0n || BigInt(offer.maxDuration) === 0n) fail.push('no-turn-or-duration');
  let cost = null;
  if (!uint(offer.minEscrow)) unknown.push('escrow-unknown');
  else {
    cost = BigInt(offer.minEscrow) + reserve;
    if (cost > budget) fail.push('escrow-plus-reserve-over-budget');
  }
  if (head.status !== 'fresh-at-capture') unknown.push('publication-and-expiry-unchecked');
  else {
    if (!block(offer.expiry)) unknown.push('expiry-unknown');
    else if (BigInt(offer.expiry) <= BigInt(head.height)) fail.push('expired-at-finality');
    if (!Number.isSafeInteger(row?.publishedAt) || row.publishedAt <= 0) unknown.push('publication-time-unknown');
    else if (row.publishedAt > checkedMs) fail.push('future-publication-time');
  }
  const candidate = fail.length || unknown.length ? null : {
    rowIndex, miner: offer.miner, nonce: String(offer.nonce), declaredOrigin: origin,
    minEscrowRaw: offer.minEscrow, escrowPlusReserveRaw: String(cost), expiryHeight: String(offer.expiry)
  };
  return { fail, unknown, candidate };
}

export function assess(sample) {
  if (!['FAKE-SYNTHETIC', 'public-read-only'].includes(sample?.source)) throw new Error('Unknown sample source.');
  const checkedMs = Date.parse(sample.checkedAt);
  if (!Number.isSafeInteger(checkedMs)) throw new Error('Invalid capture time.');
  const { limits, catalog, mailbox } = sample;
  const http = { limits: status(limits), catalog: status(catalog), mailbox: status(mailbox) };
  const head = finality(sample.finality, checkedMs);
  const info = limits?.body;
  const chainOK = info?.network === 'testnet' && info.claimService?.genesisHash === GENESIS;
  const queue = info?.faucet?.agent?.queue;
  const queueAge = checkedMs - Date.parse(info?.asOf);
  const queueKnown = http.limits === 'HTTP 200' && chainOK && info.stale === false &&
    queueAge >= 0 && queueAge <= 120000 && typeof queue?.accepting === 'boolean';
  const catalogRows = Array.isArray(catalog?.body?.data) ? catalog.body.data.filter(r => r?.id === MODEL) : [];
  const registry = catalogRows.length === 1 ? catalogRows[0]['x-flop'] : null;
  const modelOK = hash(registry?.model_hash) && Number.isInteger(registry.precision) && registry.precision >= 0 && registry.precision <= 5;
  const rows = mailbox?.body?.data;
  const page = mailbox?.body?.pagination;
  const total = Number.isSafeInteger(page?.total) && page.total >= 0 ? page.total : null;
  const result = {
    source: sample.source, checkedAt: sample.checkedAt, timeBasis: 'as of capture', http,
    faucetGenesisMatches: http.limits === 'HTTP 200' ? chainOK : null,
    agentQueue: {
      state: queueKnown ? (queue.accepting ? 'open' : 'closed') : 'unknown',
      asOf: info?.asOf ?? null, waiting: queue?.waiting ?? null, capacity: queue?.capacity ?? null,
      signingHeld: info?.signingHeld ?? null
    },
    finality: head, model: MODEL, modelHash: registry?.model_hash ?? null, precision: registry?.precision ?? null,
    scope: { filter: mailbox?.filter ?? null, offset: 0, limit: LIMIT,
      sampled: Array.isArray(rows) ? rows.length : null, reportedTotal: total },
    budgetRaw: String(budget), reservedFeeRaw: String(reserve), maxEscrowRaw: String(budget - reserve),
    offerStatus: 'inconclusive', reasons: {}, candidates: [], liveRunApproved: false,
    outstanding: ['Official CLI signed-offer and finalized nonce/registry checks', 'Independent endpoint authorization and readiness proof', 'Current tariff and transaction fee quote']
  };
  function stop(reason) { result.reasons[reason] = 1; return result; }
  if ((http.limits === 'HTTP 200' && !chainOK) || head.status === 'genesis-mismatch') return stop('testnet-identity-mismatch-or-missing');
  if (http.catalog !== 'HTTP 200') return stop('catalog-' + http.catalog);
  if (!modelOK) return stop('catalog-model-ambiguous-missing-or-invalid');
  if (http.mailbox !== 'HTTP 200') {
    result.offerStatus = http.mailbox === 'HTTP 503' ? 'mailbox-http-503' : 'mailbox-unavailable';
    return stop('mailbox-' + http.mailbox);
  }
  if (mailbox.filter !== registry.model_hash || !Array.isArray(rows) || rows.length > LIMIT ||
      (page?.offset !== undefined && page.offset !== 0) || (page?.limit !== undefined && page.limit !== LIMIT) ||
      (page?.total !== undefined && (total === null || total < rows.length))) return stop('unconfirmed-query-scope');
  if (!chainOK && head.status !== 'fresh-at-capture') return stop('no-confirmed-testnet-identity');
  let undecidable = 0;
  for (const [index, row] of rows.entries()) {
    const { fail, unknown, candidate } = inspect(row, registry, head, checkedMs, index);
    for (const reason of [...fail, ...unknown]) result.reasons[reason] = (result.reasons[reason] ?? 0) + 1;
    if (!fail.length && unknown.length) undecidable++;
    if (candidate) result.candidates.push(candidate);
  }
  if (result.candidates.length) result.offerStatus = 'candidate-not-independently-verified';
  else if (undecidable === 0) result.offerStatus = 'no-eligible-offers-in-sample';
  return result;
}
