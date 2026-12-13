import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {reportAgent} from './agent-usage.mjs';
import {arithmetic} from './math.mjs';
import {age,decimal,bool,integer,obj,valid,verify,makeSnapshot} from './contract.mjs';
import {decisionInput,decision,createFeed,collect} from './decision.mjs';

const {parse,format,plan}=arithmetic();
const descriptions={
  decision:['Read public Testnet data and Prooflines. Return STOP, WAIT or REVIEW for a Chat liquidity scenario. REVIEW never authorizes execution.',decisionInput],
  status:['Start here. Compact Testnet queue, recovery and offer counts. Check freshness before using observations.',obj({})],
  offers:['List escrow tiers by distinct screened miner at the captured block. Neither capacity nor identity is verified.',obj({
    below:{...decimal,description:'Exclusive escrow ceiling in test FLOP.'},
    limit:{...integer,minimum:1,maximum:50,description:'Maximum number of price tiers. Default 10.'}},[])],
  history:['Recent queue samples, oldest first. Irregular UTC times. Default 12 observations.',obj({limit:{...integer,minimum:1,maximum:120}},[])],
  plan:['Estimate Chat recovery liquidity and the balance shortfall before locking escrow. Include free for a balance check. Budget is strictly below 1 test FLOP. No execution.',obj({
    escrow:{...decimal,description:'At least 0.5 for the reviewed Chat channel.'},
    gross:{...decimal,description:'Expected consumption within escrow.'},
    other:{...decimal,description:'Other buyer fees including opening. Use 0 only for an optimistic floor.'},
    rate:{enum:['floor','snapshot'],description:'1x floor (default) or the multiplier at capture.'},
    free:{...decimal,description:'Optional balance after accounting for restrictions, before deposit.'}
  },['escrow','gross','other'])],
  refill:['Compare net miner payment since last grant with the recorded spend rule. Evidence flags are caller assertions. No claim.',obj({
    net:{...decimal,description:'Sum of distinct finalized miner_paid amounts, excluding fees and escrow.'},
    finalized:bool,independent:bool,attributed:bool},['net'])],
  vouchers:['Compare same-account voucher balances locally. Set matched only after checking the exact finalized settlement and excluding unrelated changes.',obj({
    before:decimal,after:decimal,matched:bool},[])],
  live:['One public Testnet sample. No wallet or provider calls. Fees projected from a finalized multiplier. Never retries or writes.',obj({
    includeTiers:{...bool,description:'Include all aggregate escrow tiers in the same public read. Default false.'}
  },[])]
};
const names=Object.keys(descriptions);
const networkTools=['live','decision'];
export const tools=(online=false)=>names.filter(k=>online||!networkTools.includes(k)).map(k=>({
  name:'flop_'+k,description:descriptions[k][0],inputSchema:descriptions[k][1],
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:networkTools.includes(k)}
}));
export const manifest={name:'FLOP Watch',version:'1.3.0',protocols:['2026-07-28','2025-11-25','2025-06-18','2025-03-26'],
  snapshot:'snapshot.json',schema:'snapshot.schema.json',cli:'node watch.mjs <command> [JSON|-]',
  mcp:'node watch.mjs mcp',liveOptIn:'node watch.mjs mcp --allow-live',
  exitCodes:{0:'Result available. Check executionAllowed and freshness.',1:'Invalid request or data.',2:'Requested current data missing or expired. No automatic retry.'},
  usage:{default:'off',optIn:'FLOP_WATCH_USAGE=1',optOut:'DO_NOT_TRACK=1',scope:'One aggregate event per completed live or decision call. No inputs or results.'},
  executionAllowed:false,tools:tools(true)};
const id='flop-watch.result.v1';
const failure=code=>({schema:id,error:code,executionAllowed:false});
function fail(code){throw Error(code);}
export function readSnapshot() {
  try{
    const text=readFileSync(new URL('snapshot.json',import.meta.url),'utf8');
    if(text.length>128*1024)fail('INVALID_SNAPSHOT');
    return verify(JSON.parse(text));
  }catch{fail('INVALID_SNAPSHOT');}
}
function instruction(s,freshness) {
  const codes=[];
  if(Object.values(freshness).some(x=>x!=='fresh'))codes.push('INCOMPLETE_OR_STALE');
  if(s.fees&&parse(s.fees.minimumWithEscrow)>=10n**18n)codes.push('CHAT_RECOVERY_FLOOR_EXCEEDS_BUDGET');
  if(s.queue?.state!=='accepting')codes.push('QUEUE_ADMISSION_UNCERTAIN');
  if(!s.queue?.policyMatched)codes.push('REFILL_POLICY_UNCONFIRMED');
  codes.push('NO_ENFORCED_ALL_IN_CAP','OFFERS_UNVERIFIED');
  return codes;
}
const delta=n=>n<0n?'-'+format(-n):format(n);
const compare=n=>n<parse('0.425')?'below':n===parse('0.425')?'at':'above';
function answer(tool,a,s,now) {
  const base={schema:id,tool,network:'flop_testnet',executionAllowed:false};
  if(tool==='vouchers') {
    const x=a.before===undefined||a.after===undefined?null:parse(a.after)-parse(a.before);
    return {...base,unit:'agent_vouchers',balanceDelta:x===null?null:delta(x),
      evidence:x===null?'missing_balances':x<0n?'balance_decreased':a.matched!==true?'unattributed':
        x===0n?'no_increase':'caller_matched',verifiedCredit:null};
  }
  const freshness=age(s,now);
  const common={...base,unit:s.unit,genesis:s.genesis,checkedAt:s.checkedAt,asOf:new Date(now).toISOString(),freshness,errors:s.errors};
  const q=s.queue,f=s.fees,o=s.offers;
  if(tool==='status'||tool==='live') {
    const {tiers,...summary}=o??{};
    return {...common,source:s.source,requiresFreshData:Object.values(freshness).some(x=>x!=='fresh'),reasons:instruction(s,freshness),
      queue:q,fees:f,offers:o?{...summary,lowestEscrow:tiers[0]?.escrow??null,venueFlags:tiers.reduce((n,t)=>n+t.venueFlags,0),
        ...(a.includeTiers?{tiers}:{})}:null,
      admissionConfirmed:false,allInCap:null,scope:'chat_buyer_finalization',budgetExclusive:'1'};
  }
  if(tool==='history')return {...common,scope:'historical',samples:s.history.slice(-(a.limit??12))};
  if(tool==='offers'){
    const rows=o?.tiers.filter(g=>a.below===undefined||parse(g.escrow)<parse(a.below));
    return {...common,requiresFreshData:freshness.offers!=='fresh',scope:'escrow_only',allInCap:null,
      market:o?{...o,matchingTiers:rows.length,tiers:rows.slice(0,a.limit??10)}:null};
  }
  if(tool==='refill'){
    const evidence=a.finalized===true&&a.independent===true&&a.attributed===true;
    const result=q?.policyMatched?compare(parse(a.net)):null;
    const usable=freshness.queue==='fresh'&&q?.policyMatched===true;
    return {...common,requiresFreshData:!usable,net:a.net,minimumAtCapture:result?'0.425':null,
      basis:'reported_net_miner_paid',comparisonAtCapture:result,
      spendRequirement:!usable?'policy_unconfirmed':!evidence?'evidence_incomplete':result==='below'?'below':'met_by_caller_evidence',
      eligible:null,promisedAmount:null,verifiedCredit:null};
  }
  if(tool==='plan'){
    if(parse(a.escrow)<parse('0.5')||parse(a.gross)>parse(a.escrow))fail('INVALID_INPUT');
    if(!f)return {...common,requiresFreshData:true,estimate:null,allInCap:null};
    const reserve=a.rate==='snapshot'?f.reserve64:f.floorReserve64;
    const x=plan({...a,reserve,retained:f.deposit});
    // The balance must retain the deposit. The separate 1 FLOP budget excludes it.
    const free=a.free===undefined?null:parse(a.free);
    const committed=parse(a.escrow)+parse(a.other);
    const peak=committed+parse(reserve);
    const missing=free===null?null:peak+parse(f.deposit)-free;
    const excess=peak-parse('1');
    return {...common,scope:'chat_buyer_finalization_scenario',requiresFreshData:freshness.fees!=='fresh',
      rate:a.rate??'floor',budgetExclusive:'1',estimate:{escrow:a.escrow,gross:a.gross,otherFees:a.other,
        finalizationReserve:reserve,liquidityBeforeDeposit:x.peak,requiredIncludingDeposit:x.requiredFree,
        deposit:f.deposit,budgetExcess:format(excess>0n?excess:0n),
        balanceCoversBeforeRecovery:free===null?null:free>=committed+parse(f.deposit),
        balanceShortfall:missing===null?null:format(missing>0n?missing:0n),
        belowLimit:x.fits,balanceCoversScenario:x.available,expectedMinerPayment:x.net,
        comparisonAtCapture:q?.policyMatched?compare(parse(x.net)):null},
      allInCap:null,verifiedCredit:null};
  }
  fail('UNKNOWN_TOOL');
}
export function evaluate(name,args,snapshot,now=Date.now()){
  if(!names.includes(name))fail('UNKNOWN_TOOL');
  if(!valid(args,descriptions[name][1]))fail('INVALID_INPUT');
  return answer(name,args,name==='vouchers'?null:verify(snapshot),now);
}
const publicFeed=createFeed(()=>collect({prooflines:true}));
export async function run(name,args={},live) {
  if(!names.includes(name))fail('UNKNOWN_TOOL');
  if(!valid(args,descriptions[name][1]))fail('INVALID_INPUT');
  if(name==='decision')return decision(args,live??publicFeed);
  const s=name==='vouchers'?null:name==='live'?(live?makeSnapshot(await live(),'multiplier_projection'):(await collect()).snapshot):readSnapshot();
  return answer(name,args,s,Date.now());
}
// Opt-in is a process setting. Tool arguments cannot enable it.
export async function runClient(name,args,execute=run,{env=process.env,request=globalThis.fetch}={}){
  const result=await execute(name,args);
  if(networkTools.includes(name)&&env.FLOP_WATCH_USAGE==='1'&&env.DO_NOT_TRACK!=='1'){
    await reportAgent(true,{request});
  }
  return result;
}
const known=['INVALID_INPUT','INVALID_SNAPSHOT','UNKNOWN_TOOL','LIVE_COOLDOWN'];
export const errorResult=e=>failure(known.includes(e?.message)?e.message:'READ_FAILED');
async function main([name='status',arg,...rest]){
  if(rest.length)fail('INVALID_INPUT');
  if(name==='mcp') {
    if(arg!==undefined&&arg!=='--allow-live')fail('INVALID_INPUT');
    const {serve}=await import('./mcp.mjs');
    await serve(arg==='--allow-live');
    process.stdout.write('',()=>process.exit(0));
    return;
  }
  if(name==='manifest'||name==='--help') {
    if(arg!==undefined)fail('INVALID_INPUT');
    console.log(JSON.stringify(manifest));return;
  }
  let args={};
  if(arg!==undefined) {
    if(arg==='-'){
      arg='';process.stdin.setEncoding('utf8');
      for await(const chunk of process.stdin){arg+=chunk;if(arg.length>8192)fail('INVALID_INPUT');}
    }
    if(arg.length>8192)fail('INVALID_INPUT');
    try{args=JSON.parse(arg);}catch{fail('INVALID_INPUT');}
  }
  const out=await runClient(name,args);
  // Some remote WebSockets leave a shutdown handle after their final reply.
  // A one-shot CLI has no pending work once its single response has flushed.
  const code=out.requiresFreshData?2:0;
  process.stdout.write(JSON.stringify(out)+'\n',()=>process.exit(code));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main(process.argv.slice(2)).catch(e=>{process.stdout.write(JSON.stringify(errorResult(e))+'\n',()=>process.exit(1));});
