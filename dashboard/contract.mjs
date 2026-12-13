import {GENESIS,MODEL,URLS,LIMIT,COMMUNITY_RPC} from '../backend/public.mjs';
import {modelFees,modelHash} from './public-stats.mjs';
import {arithmetic} from './math.mjs';
const {format,parse}=arithmetic();
export const ttl=120000;
export const schemaId='flop-watch.snapshot.v1';
export const decimal={type:'string',pattern:'^(0|[1-9][0-9]{0,18})(\\.[0-9]{1,18})?$'};
export const integer={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
export const bool={type:'boolean'};
export const obj=(properties,required=Object.keys(properties))=>({type:'object',additionalProperties:false,properties,required});
export const list=(items,maxItems)=>({type:'array',items,maxItems});
export const fixed=value=>({const:value});
const optional=s=>({anyOf:[s,{type:'null'}]});
const date={type:'string',format:'date-time',pattern:'^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$'};
const height={type:'string',pattern:'^[1-9][0-9]{0,14}$'};
const hash={type:'string',pattern:'^0x[0-9a-f]{64}$'};
const stamp={observedAt:date,validUntil:date};
const queueStats={observedAt:date,state:{enum:['accepting','closed','signing_held','unknown']},waiting:integer,capacity:{...integer,minimum:1}};
const queue=obj({...stamp,...queueStats,poolRemaining:optional(decimal),policyMatched:bool});
const fee=obj({...stamp,height,hash,runtime:fixed(1014049),method:{enum:['runtime_call','multiplier_projection']},
  multiplier:decimal,finalizeCallOnly:decimal,reserve64:decimal,floorReserve64:decimal,
  minimumWithEscrow:decimal,deposit:decimal});
const tier=obj({escrow:decimal,minerCount:{...integer,minimum:1},venueFlags:integer,firstExpiry:height,lastExpiry:height});
const offers=obj({...stamp,height,model:fixed(MODEL),modelHash:fixed(modelHash),precision:fixed('BF16'),
  limit:fixed(LIMIT),offset:fixed(0),sampled:integer,total:integer,miners:integer,belowOne:integer,
  independentVerification:fixed(false),tiers:list(tier,LIMIT)});
const fault=optional({enum:['HTTP_503','UNAVAILABLE','INVALID','WRONG_NETWORK','RUNTIME_CHANGED','STALE_SOURCE','MODEL_CHANGED','FINALITY_UNKNOWN']});
export const schema={$schema:'https://json-schema.org/draft/2020-12/schema',title:'FLOP Watch public snapshot v1',
  ...obj({schema:fixed(schemaId),network:fixed('flop_testnet'),genesis:fixed(GENESIS),unit:fixed('test_FLOP'),
    checkedAt:optional(date),readOnly:fixed(true),executionAllowed:fixed(false),
    source:obj({queue:fixed(URLS.limits),fees:{enum:[URLS.rpc,COMMUNITY_RPC]},catalog:fixed(URLS.catalog),mailbox:fixed(URLS.mailbox)}),
    queue:optional(queue),fees:optional(fee),offers:optional(offers),
    errors:obj({queue:fault,fees:fault,offers:fault}),history:list(obj(queueStats),120)})};

// Closed subset of JSON Schema used above and for tool inputs. Never load remote schemas.
export function valid(x,s) {
  if(s.anyOf)return s.anyOf.some(t=>valid(x,t));
  if(Object.hasOwn(s,'const'))return x===s.const;
  if(s.enum)return s.enum.includes(x);
  switch(s.type) {
    case 'object':return x!==null&&typeof x==='object'&&!Array.isArray(x)&&s.required.every(k=>Object.hasOwn(x,k))&&
      Object.entries(x).every(([k,v])=>Object.hasOwn(s.properties,k)&&valid(v,s.properties[k]));
    case 'array':return Array.isArray(x)&&x.length<=s.maxItems&&x.every(y=>valid(y,s.items));
    case 'integer':return Number.isSafeInteger(x)&&x>=s.minimum&&x<=s.maximum;
    case 'boolean':return typeof x==='boolean';
    case 'null':return x===null;
    case 'string':return typeof x==='string'&&(!s.pattern||new RegExp(s.pattern).test(x))&&
      (!s.format||(s.format==='date-time'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x));
    default:return false;
  }
}
function code(s) {
  if(!s)return null;
  if(/HTTP 503/.test(s))return 'HTTP_503';
  if(/HTTP|Unavailable/.test(s))return 'UNAVAILABLE';
  return new Map([['Wrong network','WRONG_NETWORK'],['Runtime changed','RUNTIME_CHANGED'],['Stale feed','STALE_SOURCE'],
    ['Model changed','MODEL_CHANGED'],['Unverified finality','FINALITY_UNKNOWN']]).get(s)??'INVALID';
}
function time(t) {
  return {observedAt:t,validUntil:new Date(Date.parse(t)+ttl).toISOString()};
}
const fields=q=>({observedAt:q.time,state:({Accepting:'accepting',Closed:'closed','Signing held':'signing_held'})[q.state]??'unknown',
  waiting:q.waiting,capacity:q.capacity});
function aggregate(o) {
  const grouped=new Map();
  for(const r of o.rows) {
    const escrow=format(parse(r.escrow));
    const g=grouped.get(escrow)??{escrow,minerCount:0,venueFlags:0,firstExpiry:r.expiry,lastExpiry:r.expiry};
    g.minerCount++;
    if(r.declared===true) g.venueFlags++;
    if(BigInt(r.expiry)<BigInt(g.firstExpiry))g.firstExpiry=r.expiry;
    if(BigInt(r.expiry)>BigInt(g.lastExpiry))g.lastExpiry=r.expiry;
    grouped.set(escrow,g);
  }
  const tiers=[...grouped.values()].sort((a,b)=>parse(a.escrow)<parse(b.escrow)?-1:1);
  return {...time(o.time),height:o.height,model:MODEL,modelHash,precision:'BF16',limit:LIMIT,offset:0,
    sampled:o.sampled,total:o.total,miners:o.rows.length,belowOne:o.below,independentVerification:false,tiers};
}
// Only explicitly projected public values leave the publisher. No account IDs or provider prose.
export function makeSnapshot(data,method='runtime_call') {
  const q=data.queue,f=data.fee,o=data.offers;
  const error=(key,x)=>code(data.errors?.[key]??x?.error)??(!x?'UNAVAILABLE':null);
  const errors={queue:error('queue',q),fees:error('fee',f),offers:error('offers',o)};
  if(errors.fees&&!errors.offers)errors.offers='FINALITY_UNKNOWN';
  const history=(data.queueHistory??(q?.time?[q]:[])).slice(-120).map(fields);
  const snap={schema:schemaId,network:'flop_testnet',genesis:GENESIS,unit:'test_FLOP',
    checkedAt:data.checkedAt??data.checked??null,readOnly:true,executionAllowed:false,
    source:{queue:URLS.limits,fees:data.rpc??URLS.rpc,catalog:URLS.catalog,mailbox:URLS.mailbox},
    queue:errors.queue?null:{...time(q.time),...fields(q),poolRemaining:q.pool??null,policyMatched:q.policy===true},
    fees:errors.fees?null:{...time(f.time),height:f.height,hash:f.hash,runtime:f.spec,method,multiplier:f.multiplier,
      finalizeCallOnly:f.fee,reserve64:f.reserve,floorReserve64:f.floor,minimumWithEscrow:f.minimum,deposit:f.deposit},
    offers:errors.offers?null:aggregate(o),errors,history};
  if(snap.offers&&snap.offers.height!==snap.fees.height){snap.errors.offers='FINALITY_UNKNOWN';snap.offers=null;}
  return verify(snap);
}
function check(ok){if(!ok)throw Error('INVALID_SNAPSHOT');}
export function verify(s) {
  check(valid(s,schema));
  for(const k of ['queue','fees','offers']){
    const x=s[k];
    check(Boolean(x)!==Boolean(s.errors[k]));
    if(x)check(Date.parse(x.validUntil)-Date.parse(x.observedAt)===ttl&&(!s.checkedAt||x.observedAt<=s.checkedAt));
  }
  for(const q of [...s.history,...(s.queue?[s.queue]:[])])check(q.waiting<=q.capacity&&(q.waiting<q.capacity||q.state!=='accepting'));
  if(s.fees){
    const f=s.fees,p=modelFees(f.multiplier);
    for(const [a,b] of Object.entries({fee:f.finalizeCallOnly,reserve:f.reserve64,minimum:f.minimumWithEscrow,
      floor:f.floorReserve64,deposit:f.deposit}))check(parse(p[a])===parse(b));
  }
  if(s.offers) {
    const o=s.offers;
    check(o.height===s.fees?.height && o.miners<=o.sampled&&o.sampled<=o.total&&o.sampled<=LIMIT);
    let sum=0,below=0,last=0n;
    for(const g of o.tiers){
      check(g.venueFlags<=g.minerCount&&BigInt(g.firstExpiry)>BigInt(o.height)&&BigInt(g.lastExpiry)>=BigInt(g.firstExpiry));
      check(parse(g.escrow)>last);
      last=parse(g.escrow);sum+=g.minerCount;if(last<10n**18n)below+=g.minerCount;
    }
    check(sum===o.miners&&below===o.belowOne);
  }
  return s;
}
export function age(s,now=Date.now()) {
  const result={};
  for(const k of ['queue','fees','offers']) {
    const v=s[k];
    result[k]=!v?'unavailable':!s.checkedAt?'historical':now<Date.parse(s.checkedAt)||now<Date.parse(v.observedAt)?
      'clock_skew':now>=Date.parse(v.validUntil)?'stale':'fresh';
  }
  if(result.offers==='fresh'&&result.fees!=='fresh')result.offers='stale';
  return result;
}
