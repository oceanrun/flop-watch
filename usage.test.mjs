// Synthetic observations and simulated traffic only. No event leaves the test process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {once} from 'node:events';
import {api} from './dashboard/api.mjs';
import {readSnapshot,runClient} from './dashboard/watch.mjs';
import {sharedUsage,usageIndex as index} from './dashboard/shared-usage.mjs';
import {reportAgent,agentReadURL} from './dashboard/agent-usage.mjs';
import {decision,live} from './docs/api/v1/decision.js';

const hit=url=>url.replace('/get/','/hit/');
const agent=hit(agentReadURL);
const response=(status,value)=>({status,json:async()=>value});
const firstDay=Date.parse('2026-12-13T23:59:59Z');
const proof='https://prooflines.org/flop/status/?private=TEST#ecosystem';
function simulate(options={}){
  const calls=[];
  const tracker=sharedUsage(index,{location:new URL(index.site),navigator:{},clock:()=>firstDay,
    request:async(url,opts)=>{calls.push({url,opts});return response(200,{value:1});},...options});
  const writes=()=>calls.map(c=>c.url).filter(u=>u.includes('/hit/'));
  return {tracker,calls,writes};
}
test('only exact HTTPS Prooflines landings count, once, without retaining any URL information',async()=>{
  for(const ref of [proof,'','https://prooflines.org.evil.invalid/','https://prooflines.org@evil.invalid',
    'http://prooflines.org/','https://prooflines.org:8080','blob:https://prooflines.org/id','bad url']){
    const {tracker,writes,calls}=simulate();
    tracker.open(ref);tracker.open(proof);tracker.record('live');tracker.record('live');tracker.record('agent');
    const report=await tracker.read();
    const expected=[hit(index.counters.views.read),hit(index.daily.readPrefix)+'2026-12-13',
      ...(ref===proof?[hit(index.counters.prooflines.read)]:[]),hit(index.counters.used.read),hit(index.counters.live.read)];
    assert.deepEqual(writes(),expected);
    assert.doesNotMatch(JSON.stringify([calls,report]),/private|TEST|prooflines\.org|evil\.invalid/);
    for(const {opts} of calls){
      assert.equal(opts.referrerPolicy,'no-referrer');assert.equal(opts.credentials,'omit');assert.equal(opts.body,undefined);
    }
  }
});
test('read-only, GPC and DNT suppress referrals, daily, calculator and optional agent reports',async()=>{
  for(const [navigator,query] of [[{doNotTrack:'1'},''],[{globalPrivacyControl:true},''],[{},'?stats=count&stats=read']]){
    const location=new URL(index.site+query),{tracker,writes,calls}=simulate({navigator,location});
    tracker.open(proof);tracker.record('live');await tracker.read();
    assert.deepEqual(writes(),[]);
    if(!query)assert.equal(calls.length,0);
    await reportAgent(true,{request:async()=>calls.push('UNEXPECTED'),nav:navigator,location});
    assert.equal(calls.includes('UNEXPECTED'),false);
  }
});
test('UTC day rollover preserves one opening sample and keeps missing, zero, failures and prelaunch separate',async()=>{
  let t=firstDay;
  const reads=[];
  const {tracker}=simulate({clock:()=>t,request:async url=>{
    reads.push(url);
    if(url.endsWith('12-13'))return response(200,{value:2});
    if(url.endsWith('12-14'))return response(404,{error:'Key not found'});
    if(url.endsWith('12-15'))return response(429,{error:'limited'});
    return response(200,{value:0});
  }});
  const first=await tracker.read();
  assert.equal(first.daily.at(-1).views,index.daily.openingSample.views+2);
  assert.equal(first.daily[5].state,'before_start');
  assert.equal(first.daily.at(-1).partial,true);
  assert.equal(reads.length,7);
  await tracker.read();assert.equal(reads.length,7);
  t+=1000;
  const second=await tracker.read();
  assert.equal(second.daily.at(-1).date,'2026-12-14');
  assert.equal(second.daily.at(-1).views,null);
  t+=2*86400000;
  const later=await tracker.read();
  assert.equal(later.status,'partial');
  assert.equal(later.daily.at(-2).state,'unavailable');
  assert.equal(later.daily.at(-1).views,0);
  t+=7*86400000;
  const week=await tracker.read();
  assert.equal(week.daily.length,7);
  assert.ok(week.daily.every(d=>d.prior===0&&d.views===0));
});
test('published dashboard counts a trusted live edit once and migrates previous local activity',async()=>{
  const html=readFileSync(new URL('./docs/index.html',import.meta.url),'utf8');
  const script=html.split('<script>')[1].split('</script>')[0];
  const els={},calls=[],events={};
  const document={referrer:proof,getElementById:id=>els[id]??={},querySelectorAll:()=>[]};
  const original={views:2,used:1,planner:1,refill:0,vouchers:0,filter:0,snapshot:0,schema:0};
  const today=new Date().toISOString().slice(0,10);
  const saved={[today]:original};
  const window={addEventListener:(n,h)=>events[n]=h,scrollTo(){}};
  const location=new URL(index.site+'#live');
  runInNewContext(script.replace('start();\n})();','start();\nwindow.migrated=activity.clean(window.previous,activity.local,Date.now());\n})();'),
    {window:Object.assign(window,{previous:saved}),document,location,navigator:{},URL,URLSearchParams,AbortController,clearTimeout,
      setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),fetch:async url=>{calls.push(url);return response(200,{value:2});}});
  assert.equal(window.migrated[today].live,0);
  assert.equal(window.migrated[today].planner,1);
  for(const [id,value] of Object.entries({liveBudget:'1',liveFree:'4.023456',liveEscrow:'0.1',liveOther:'0'}))els[id]={value,id};
  const change=isTrusted=>els.app.onchange({isTrusted,target:els.liveEscrow});
  change(true);els.liveEscrow.value='0.5';change(false);
  assert.equal(calls.length,3);
  change(true);change(true);location.hash='#usage';events.hashchange();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.filter(u=>u.endsWith('-live')&&u.includes('/hit/')).length,1);
  assert.equal(calls.filter(u=>u.endsWith('-used')&&u.includes('/hit/')).length,1);
  assert.doesNotMatch(JSON.stringify(calls),/4\.023456|TEST|prooflines\.org/);
  for(const label of ['Prooflines referrals','Live calculator','Agent API requests','Daily page views'])assert.ok(els.sharedReport.innerHTML.includes(label));
  assert.match(els.usageReport.innerHTML,/Live calculator/);
});
test('public JavaScript API reports only opted-in, completed calls and never their arguments',async t=>{
  const calls=[];
  t.mock.method(globalThis,'WebSocket',function(){throw Error('synthetic transport');});
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url===agent)calls.push({url,opts});
    throw Error('synthetic outage');
  });
  await live();await decision({free:'4.023456'});
  await assert.rejects(decision({address:'FAKE'},{shareUsage:true}),/INVALID_INPUT/);
  assert.equal(calls.length,0);
  await live({shareUsage:true});
  const result=await decision({free:'4.023456'},{shareUsage:true});
  assert.equal(result.executionAllowed,false);
  assert.equal(calls.length,2);
  for(const {url,opts} of calls){
    assert.equal(url,agent);assert.equal(opts.referrerPolicy,'no-referrer');assert.equal(opts.credentials,'omit');
    assert.equal(opts.body,undefined);assert.equal(opts.headers,undefined);
  }
  assert.doesNotMatch(JSON.stringify(calls),/4\.023456|FAKE|WAIT/);
});
test('CLI and MCP runner defaults to no analytics and respects opt-out even when enabled',async()=>{
  const seen=[],request=async url=>seen.push(url),execute=async()=>({ok:true});
  for(const env of [{},{FLOP_WATCH_USAGE:'1',DO_NOT_TRACK:'1'},{FLOP_WATCH_USAGE:'true'}]){
    await runClient('decision',{},execute,{env,request});
  }
  const env={FLOP_WATCH_USAGE:'1'};
  await runClient('status',{},execute,{env,request});
  await assert.rejects(runClient('live',{},async()=>{throw Error('failed');},{env,request}));
  assert.equal(seen.length,0);
  await runClient('decision',{},execute,{env,request});
  await runClient('live',{},execute,{env,request});
  assert.deepEqual(seen,[agent,agent]);
});
test('opted-in loopback server counts successful requests and skips errors and per-request privacy signals',async t=>{
  const seen=[];
  const server=api(async()=>({snapshot:readSnapshot()}),{shareUsage:true,request:async url=>seen.push(url)});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/v1/';
  for(const headers of [{dnt:'1'},{'sec-gpc':'1'}])assert.equal((await fetch(base+'live',{headers})).status,200);
  assert.equal((await fetch(base+'decision?private=1')).status,404);
  assert.deepEqual(seen,[]);
  for(const path of ['live','decision'])assert.equal((await fetch(base+path)).status,200);
  assert.deepEqual(seen,[agent,agent]);
});
