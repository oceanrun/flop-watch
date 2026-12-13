// Same read-only decision logic in the website, CLI, MCP and loopback HTTP service.
import {GENESIS,URLS,COMMUNITY_RPC,get,readFinality,littleEndian} from '../backend/public.mjs';
import {finality} from '../backend/assess.mjs';
import {liveSample} from './public-stats.mjs';
import {age,verify,makeSnapshot,obj,decimal,bool,valid,ttl} from './contract.mjs';
import {reportAgent} from './agent-usage.mjs';
import {arithmetic} from './math.mjs';

const {parse,format}=arithmetic();
const advisoryUrl='https://prooflines.org/flop/status/data/agent.json';
export const decisionInput=obj({
  budget:{...decimal,description:'Exclusive liquidity limit, before the account deposit. Default 1.'},
  escrow:{...decimal,description:'Chat scenario escrow, at least 0.50. Default 0.50.'},
  other:{...decimal,description:'Estimated other buyer fees, including opening. Default 0 is optimistic.'},
  free:{...decimal,description:'Optional unrestricted balance before the deposit. No address.'},
  needsFaucet:{...bool,description:'Require a fresh accepting queue for further review. Default false.'}
},[]);
export function inputs(args={}){
  if(!valid(args,decisionInput))throw Error('INVALID_INPUT');
  const a={budget:'1',escrow:'0.50',other:'0',needsFaucet:false,...args};
  if(parse(a.budget)===0n||parse(a.escrow)<parse('0.5'))throw Error('INVALID_INPUT');
  return a;
}

export async function rpcPoint(head=readFinality,clock=Date.now){
  async function attempt(community){
    try{return await head({feeInputs:true,community});}
    catch{return {error:'Unavailable'};}
  }
  const first=await attempt(false);
  const primary=finality(first,clock()).status;
  // Never paper over a wrong genesis, malformed block, future timestamp or changed runtime.
  const stale=primary==='stale-or-future'&&littleEndian(first.timestamp)<=BigInt(clock()-ttl);
  const fallback=primary==='unavailable'||(stale&&first.spec===1014049);
  const point=fallback?await attempt(true):first;
  return {point,rpc:{primary,source:fallback?COMMUNITY_RPC:URLS.rpc,fallback,
    status:finality(point,clock()).status}};
}

function proof(read,now){
  const p=read?.body;
  const bad={source:advisoryUrl,state:'unavailable',advice:null};
  if(read?.status!==200||p?.network!=='flop_testnet'||p.genesis!==GENESIS||
     !Number.isSafeInteger(p.updated)||p.updated<=0||p.updated>8e12||
     !['ok','caution','wait'].includes(p.advice?.submit_transactions))return bad;
  const when=p.updated*1000;
  if(when>now||when+ttl<=now)return {...bad,state:'stale'};
  return {source:advisoryUrl,state:'fresh',advice:p.advice.submit_transactions,
    observedAt:new Date(when).toISOString(),validUntil:new Date(when+ttl).toISOString()};
}

export async function collect({read=get,head=readFinality,clock=Date.now,prooflines=false}={}){
  let rpc;
  const safe=async url=>{try{return await read(url);}catch{return {error:'Unavailable'};}};
  const [data,advice]=await Promise.all([
    liveSample(safe,async()=>{const result=await rpcPoint(head,clock);rpc=result.rpc;return result.point;},clock),
    prooflines?safe(advisoryUrl):null
  ]);
  const snapshot=makeSnapshot({...data,rpc:rpc.source},'multiplier_projection');
  return {snapshot,rpc,prooflines:prooflines?proof(advice,clock()):null};
}

// Cache public data only. Recheck each timestamp when a caller asks for a decision.
export function createFeed(load=collect,clock=Date.now){
  let inFlight,last,storedAt=0;
  return async function read(){
    if(inFlight)return inFlight;
    const elapsed=clock()-storedAt;
    if(last&&elapsed>=0&&elapsed<60000)return structuredClone(last);
    inFlight=Promise.resolve().then(load).then(value=>{
      last=structuredClone(value);storedAt=clock();return value;
    }).finally(()=>{inFlight=null;});
    return inFlight;
  };
}

export function decide(args={},evidence,now=Date.now()){
  const a=inputs(args);
  const s=verify(evidence.snapshot),freshness=age(s,now);
  const rpc=evidence.rpc??{source:s.source.fees,primary:'unknown',fallback:s.source.fees===COMMUNITY_RPC};
  if(rpc.source!==s.source.fees)throw Error('INVALID_SNAPSHOT');
  const supplied=evidence.prooflines;
  const advisory=supplied&&supplied.state==='fresh'&&
    !(Date.parse(supplied.observedAt)<=now&&Date.parse(supplied.validUntil)>now)
    ?{state:'stale',advice:null,source:advisoryUrl}:supplied??null;
  const f=freshness.fees==='fresh'?s.fees:null;
  const offers=freshness.offers==='fresh'?s.offers:null;
  const queue=freshness.queue==='fresh'?s.queue:null;
  const budget=parse(a.budget),escrow=parse(a.escrow),other=parse(a.other);
  const free=a.free===undefined?null:parse(a.free);
  const stop=[],wait=[],notes=[];
  const gap=(need,have)=>format(need>have?need-have:0n);
  let estimate=null;
  if(Object.values(s.errors).includes('WRONG_NETWORK'))stop.push('WRONG_NETWORK');
  if(Object.values(s.errors).includes('RUNTIME_CHANGED'))stop.push('RUNTIME_CHANGED');
  if(escrow+other>=budget)stop.push('OPENING_MEETS_OR_EXCEEDS_LIMIT');
  if(!f)wait.push('FRESH_FEES_REQUIRED');
  else {
    const floor=escrow+other+parse(f.floorReserve64);
    const peak=escrow+other+parse(f.reserve64);
    const deposit=parse(f.deposit);
    const spendable=free===null?null:(free>deposit?free-deposit:0n);
    if(floor>=budget)stop.push('RECOVERY_FLOOR_AT_OR_ABOVE_LIMIT');
    else if(peak>=budget)wait.push('CURRENT_RESERVE_AT_OR_ABOVE_LIMIT');
    if(free===null)wait.push('BALANCE_UNKNOWN');
    else if(free<floor+deposit)stop.push('BALANCE_BELOW_RECOVERY_FLOOR');
    else if(free<peak+deposit)wait.push('BALANCE_BELOW_CURRENT_RESERVE');
    estimate={floorBeforeDeposit:format(floor),currentBeforeDeposit:format(peak),
      requiredIncludingDeposit:format(peak+deposit),spendable:spendable===null?null:format(spendable),
      balanceShortfall:free===null?null:gap(peak+deposit,free),budgetExcess:gap(peak,budget),
      fitsStrictLimit:peak<budget,openingFitsBalance:free===null?null:free>=escrow+other+deposit,
      recoveryFitsBalance:free===null?null:free>=peak+deposit};
  }
  if(!offers)wait.push('FRESH_OFFER_SAMPLE_REQUIRED');
  else if(!offers.tiers.some(t=>parse(t.escrow)<=escrow))wait.push('NO_MATCH_IN_SAMPLE');
  if(!queue||queue.state!=='accepting')(a.needsFaucet?wait:notes).push('FAUCET_NOT_CONFIRMED_OPEN');
  if(advisory&&advisory.advice!=='ok')wait.push(advisory.advice==='wait'?'PROOFLINES_WAIT':
    advisory.advice==='caution'?'PROOFLINES_CAUTION':'PROOFLINES_UNAVAILABLE');
  if(rpc.fallback)notes.push('COMMUNITY_RPC');
  if(!advisory)notes.push('NO_EXTERNAL_HEALTH_CHECK');
  if(other===0n)notes.push('ZERO_OTHER_FEES_ASSUMED');
  const times=[s.fees?.validUntil,s.offers?.validUntil,a.needsFaucet?s.queue?.validUntil:null,advisory?.validUntil].filter(Boolean);
  const decision=stop.length?'STOP':wait.length?'WAIT':'REVIEW';
  const deadline=times.sort()[0];
  return {schema:'flop-watch.decision.v1',network:s.network,genesis:s.genesis,unit:s.unit,
    scope:'chat_buyer_finalization_scenario',decision,reasons:[...stop,...wait],notes,
    asOf:new Date(now).toISOString(),checkedAt:s.checkedAt,
    validUntil:f&&offers&&(!a.needsFaucet||queue)&&(!advisory||advisory.state==='fresh')?deadline:null,
    requiresFreshData:!f||!offers||(a.needsFaucet&&!queue)||!!(advisory&&advisory.state!=='fresh'),
    assumptions:a,estimate,freshness,errors:s.errors,rpc,prooflines:advisory,fees:f,
    market:offers?{model:offers.model,precision:offers.precision,sampled:offers.sampled,total:offers.total,
      screenedMiners:offers.miners,lowestEscrow:offers.tiers[0]?.escrow??null,independentVerification:false}:null,
    queue,executionAllowed:false,allInCap:null,verifiedCredit:null,
    next:decision==='STOP'?'Do not open under these assumptions.':decision==='WAIT'?
      'Resolve the reasons before review. No automatic submission.':
      'Review signed terms, capacity, payer and enforceable fees independently. No authorization.'};
}

const defaultFeed=createFeed();
export async function decision(args={},options={}){
  inputs(args);
  const read=typeof options==='function'?options:defaultFeed;
  const result=decide(args,await read());
  if(options?.shareUsage===true)void reportAgent(true);
  return result;
}
export async function live(options={}){
  const result=await defaultFeed();
  if(options?.shareUsage===true)void reportAgent(true);
  return result;
}
