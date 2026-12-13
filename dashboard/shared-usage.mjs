import {agentReadURL,privacyOn} from './agent-usage.mjs';
const root='https://abacus.jasoncameron.dev/get/oceanrun.github.io/flop-watch-v1-';
export const usageIndex = {
  schema:'flop-watch.counters.v1',
  site:'https://oceanrun.github.io/flop-watch/',
  startedUTC:'2026-12-13',
  scope:'Cumulative views and actions across browsers. Agent requests are separate and opt-in.',
  method:'GET',
  response:'Read value as a non-negative integer. A missing key has no recorded total. Treat other failures as unknown.',
  limits:'Unaudited counts include tests, automation and repeat visits. Source suppression, privacy settings, unreported API use, counter expiry and network errors can leave gaps.',
  counters:{
    views:{label:'Page views',description:'Dashboard and field note',read:root+'views'},
    used:{label:'Views with tool use',description:'Any tool or data click',read:root+'used'},
    data:{label:'Views with data clicks',description:'Snapshot or schema button',read:root+'data'},
    prooflines:{label:'Prooflines referrals',description:'Views with a Prooflines origin',read:root+'prooflines'},
    live:{label:'Live calculator',description:'Views with a manual change',read:root+'live'},
    agent:{label:'Agent API requests',description:'Opted-in live and decision calls',read:agentReadURL}
  },
  daily:{label:'Daily page views',startedUTC:'2026-12-13',days:7,firstDayPartial:true,
    openingSample:{date:'2026-12-13',asOf:'2026-12-13T18:39:41.771Z',views:46,
      source:'Same-day lifetime views before daily counters started. Any gap before deployment is excluded.'},
    readPrefix:'https://abacus.jasoncameron.dev/get/flop-watch-daily.oceanrun.github.io/',
    key:'Append the UTC date as YYYY-MM-DD. Earlier dates are out of scope.'}
};

// Also inlined on the dashboard and field note. No user identifier or persisted referrer.
export function sharedUsage(index,{location,navigator,request,timeout=5000,clock=Date.now}){
  const {site,counters,startedUTC,daily}=index;
  const published=[site,site+'index.html',site+'recovery/',site+'recovery/index.html'];
  const mode=!published.includes(location.origin+location.pathname)?'offline':privacyOn(navigator)?'private':
    new URLSearchParams(location.search).getAll('stats').includes('read')?'read':'count';
  const sent=new Map();
  const names=Object.keys(counters);
  const day=now=>new Date(now).toISOString().slice(0,10);
  let opened=false;
  async function query(read,increment=false){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await request(increment?read.replace('/get/','/hit/'):read,{
        method:'GET',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
        cache:'no-store',mode:'cors',keepalive:increment,signal:controller.signal
      });
      const body=await response.json();
      if(!increment&&response.status===404&&body?.error==='Key not found')return {state:'no_record',value:null};
      if(response.status===200&&Number.isSafeInteger(body?.value)&&body.value>=(increment?1:0)){
        return {state:'ok',value:body.value};
      }
    }catch{/* No write retry. Keep a failed read distinct from a zero. */}
    finally{clearTimeout(timer);}
    return {state:'unavailable',value:null};
  }
  function once(name,read=counters[name].read){
    if(mode==='count'&&!sent.has(name))sent.set(name,query(read,true));
  }
  function record(tool){
    if(!['live','planner','filter','refill','vouchers','snapshot','schema'].includes(tool))return;
    once('used');
    if(tool==='live')once('live');
    if(tool==='snapshot'||tool==='schema')once('data');
  }
  function open(referrer=''){
    if(mode!=='count'||opened)return;
    opened=true;
    const date=day(clock());
    once('views');
    if(date>=daily.startedUTC)once(date,daily.readPrefix+date);
    try{
      if(referrer){
        const from=new URL(referrer);
        if(from.protocol==='https:'&&from.origin==='https://prooflines.org'&&!from.username&&!from.password)once('prooflines');
      }
    }catch{/* Unknown referrer. */}
  }
  async function collect(){
    const report={schema:'flop-watch.shared.v1',mode,startedUTC,asOf:null,
      status:mode,totals:{},states:{},daily:[],unconfirmed:[]};
    if(mode==='private'||mode==='offline')return report;
    const now=clock();
    const dates=Array.from({length:daily.days},(_,i)=>day(now-(daily.days-i-1)*86400000));
    const reads=[...names.map(name=>[name,counters[name].read]),
      ...dates.filter(d=>d>=daily.startedUTC).map(date=>[date,daily.readPrefix+date])];
    const replies=new Map(await Promise.all(reads.map(async ([key,url])=>{
      const hit=await sent.get(key);
      if(hit&&hit.state!=='ok')report.unconfirmed.push(key);
      return [key,await query(url)];
    })));
    for(const key of names){
      const {state,value}=replies.get(key);
      report.states[key]=state;
      report.totals[key]=value;
    }
    report.daily=dates.map(date=>{
      let {value,state}=replies.get(date)??{state:'before_start',value:null};
      const prior=date===daily.openingSample.date?daily.openingSample.views:0;
      if(state==='ok'&&!Number.isSafeInteger(prior+value)){state='unavailable';value=null;}
      const views=state==='ok'?prior+value:state==='no_record'&&prior?prior:null;
      return {date,partial:date===daily.startedUTC||date===dates.at(-1),state,value,prior,views};
    });
    const errors=[...replies.values()].filter(r=>r.state==='unavailable').length;
    report.status=errors===reads.length?'unavailable':errors?'partial':'available';
    report.asOf=new Date(now).toISOString();
    return report;
  }
  // Cap repeated tab switches. A new local action or UTC rollover invalidates the cache.
  let inFlight,last,lastSize;
  function read(){
    if(inFlight)return inFlight;
    const now=clock(),elapsed=now-Date.parse(last?.asOf);
    if(lastSize===sent.size&&elapsed>=0&&elapsed<15000&&day(now)===last.asOf.slice(0,10))return Promise.resolve(last);
    lastSize=sent.size;
    inFlight=collect().then(report=>last=report).finally(()=>{inFlight=null;});
    return inFlight;
  }
  return {mode,open,record,read};
}

if(import.meta.main){
  const tracker=sharedUsage(usageIndex,{
    location:new URL(usageIndex.site+'?stats=read'),navigator:{},request:fetch
  });
  const report=await tracker.read();
  console.log(JSON.stringify(report,null,2));
  if(report.status!=='available')process.exitCode=2;
}
