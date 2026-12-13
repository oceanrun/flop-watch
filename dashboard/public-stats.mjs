import {GENESIS,MODEL,URLS,LIMIT,get,readFinality,littleEndian} from '../backend/public.mjs';
import {assess,finality} from '../backend/assess.mjs';
import {arithmetic} from './math.mjs';
const {format}=arithmetic();
const modelHash='0x2dc476dabd39fb86d216e04f3c50313a22fa9e5bfa65f8e236557c30ddfaba55';
const precision=2;
const amount=s=>{if(typeof s!=='string'||!/^(0|[1-9][0-9]{0,38})$/.test(s))throw Error('Invalid raw amount');return BigInt(s);};
const int=n=>Number.isSafeInteger(n)&&n>=0;
const status=res=>res?.status&&res.status!==200?'HTTP '+res.status:res?.error?'Unavailable':'Unconfirmed';
const ok=res=>res?.status===200 && !res.error;
export function faucet(res,now) {
  const b=res?.body,a=b?.faucet?.agent,q=a?.queue,c=b?.claimService;
  if(!ok(res)) return {error:status(res)};
  if(b?.network!=='testnet'||c?.genesisHash!==GENESIS) return {error:'Wrong network'};
  const age=now-Date.parse(b.asOf);
  if(b.stale!==false || !(age>=0 && age<=120000)) return {error:'Stale feed'};
  if(!int(q?.waiting)||!int(q.capacity)||q.capacity<1||q.waiting>q.capacity||
     typeof q.accepting!=='boolean') return {error:'Invalid queue'};
  const state=b.signingHeld===true?'Signing held':
    !q.accepting||q.waiting===q.capacity||b.faucet.status==='closed'?'Closed':
    b.signingHeld===false&&b.faucet.status==='open'&&b.faucet.funded===true&&c.indexerReady===true?'Accepting':'Unknown';
  const pool=a.pools?.refill?.remainingFlop;
  return {time:new Date(b.asOf).toISOString(),state,waiting:q.waiting,capacity:q.capacity,
    pool:typeof pool==='string'&&/^\d{1,16}$/.test(pool)?pool:null,
    policy:a.minimumRefillSpendFlop==='0.425'&&a.refillSpendMultiplier===2&&a.payerAttributionSupported===true&&a.rolloverRequiresSpend===true};
}
export function offerSummary(sample) {
  const report=assess(sample);
  if (!ok(sample.catalog)) return {error:'Catalogue · '+status(sample.catalog)};
  if(report.model!==MODEL||report.modelHash!==modelHash||report.precision!==precision) return {error:'Model changed'};
  if (!ok(sample.mailbox)) return {error:'Mailbox · '+status(sample.mailbox)};
  if (report.finality.status!=='fresh-at-capture'||report.finality.genesisHash!==GENESIS)
    return {error:'Unverified finality'};
  if (report.offerStatus==='inconclusive' || report.scope.reportedTotal===null ||
      report.scope.filter!==modelHash) return {error:'Unverified sample'};
  // Retain only the least escrow per miner. These are listings, never identity proofs.
  const miners=new Map();
  for (const row of sample.mailbox.body.data) {
    const o=row?.offer,f=row?.onChainFacts;
    if (o?.precision!==precision || o.modelHash!==modelHash || !/^[1-9A-HJ-NP-Za-km-z]{48}$/.test(o.miner) ||
        f?.active!==true||f.blacklisted!==false||o.forward||o.feeProfile!==1||
        ['genesis','genesisHash'].some(k=>Object.hasOwn(o,k)&&o[k]!==GENESIS)||
        !int(row.publishedAt)||row.publishedAt===0||row.publishedAt>Date.parse(sample.checkedAt)||
        !int(o.capacityHint)||!o.capacityHint||!/^(?:0x)[\da-f]{128}$/i.test(row.minerSignature)||
        !/^0x[\da-f]{64}$/i.test(o.enclaveKey)) continue;
    try {
      const block=x=>amount(int(x)?String(x):x);
      const raw=amount(o.minEscrow);
      if(raw===0n||block(o.expiry)<=BigInt(report.finality.height)||!block(o.maxTurns)||!block(o.maxDuration))continue;
      block(o.nonce);
      const old=miners.get(o.miner);
      if(!old || raw<old.raw) miners.set(o.miner,{raw,declared:row.venueVerified===true,expiry:String(o.expiry)});
    } catch { /* malformed offer */ }
  }
  const rows=[...miners].sort((a,b)=>a[1].raw<b[1].raw?-1:a[1].raw>b[1].raw?1:0)
    .map(([id,x])=>({id:id.slice(0,7)+'…'+id.slice(-6),escrow:format(x.raw),declared:x.declared,expiry:x.expiry}));
  return {time:sample.checkedAt,height:report.finality.height,rows,total:report.scope.reportedTotal,
    sampled:report.scope.sampled,below:rows.filter(r=>r.escrow.startsWith('0.')).length};
}
export async function market(read) {
    const catalog=await read(URLS.catalog);
    const rows=Array.isArray(catalog.body?.data)?catalog.body.data.filter(x=>x?.id===MODEL):[];
    const m=rows.length===1?rows[0]['x-flop']:null;
    if (!ok(catalog)||m?.model_hash!==modelHash||m.precision!==precision) return {catalog,mailbox:{skipped:true}};
    const query=new URLSearchParams({model:m.model_hash,limit:String(LIMIT),offset:'0'});
    return {catalog,mailbox:{filter:m.model_hash,...await read(URLS.mailbox+'?'+query)}};
  }

// 34-byte unsigned computeChannel.finalize at pinned runtime 1014049.
// Coefficients observed at finalized block 1329108. No payer or extrinsic.
export function modelFees(multiplier) {
  const {parse,format}=arithmetic();
  const m=parse(multiplier), one=10n**18n;
  if(m<one)throw Error('Unreviewed multiplier');
  const fixed=522445000000000n+170000000n,weight=72215590000000000n;
  const current=weight*m/one, base=1000000n**64n;
  const reserve=w=>fixed+((w+1n)*1033381n**64n+base-1n)/base;
  return {fee:format(fixed+current),floor:format(reserve(weight)),reserve:format(reserve(current)),
    minimum:format(one/2n+reserve(weight)),deposit:'0.01'};
}
export function publicFees(point,now) {
  const head=finality(point,now);
  if(head.status==='genesis-mismatch')return {error:'Wrong network'};
  if(head.status==='stale-or-future')return {error:'Stale feed'};
  if(head.status!=='fresh-at-capture')return {error:'Unverified finality'};
  if(point.spec!==1014049)return {error:'Runtime changed'};
  if(!/^0x[0-9a-f]{32}$/i.test(point.multiplierLE))return {error:'Unverified fee data'};
  try{
    const raw=littleEndian(point.multiplierLE);
    const multiplier=arithmetic().format(raw);
    return {time:head.timeUtc,height:head.height,hash:head.finalizedHash,spec:point.spec,multiplier,...modelFees(multiplier)};
  }catch{return {error:'Unverified fee data'};}
}
export async function liveSample(read=get,head=readFinality,clock=Date.now) {
  const [limits,listing,point]=await Promise.all([read(URLS.limits),market(read),head({feeInputs:true})]);
  const now=clock(),checkedAt=new Date(now).toISOString();
  const queue=faucet(limits,now),fee=publicFees(point,now);
  const offers=fee.error?{error:fee.error}:offerSummary({source:'public-read-only',checkedAt,limits,...listing,finality:point});
  return {checkedAt,queue,fee,offers};
}
export {modelHash};
