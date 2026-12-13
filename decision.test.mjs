import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {GENESIS,URLS,COMMUNITY_RPC} from './backend/public.mjs';
import {collect,createFeed,decision,decide,rpcPoint} from './dashboard/decision.mjs';
import {decide as portable} from './docs/api/v1/decision.js';
import {api} from './dashboard/api.mjs';
import {connection} from './dashboard/mcp.mjs';
import {modelFees} from './dashboard/public-stats.mjs';
import {manifest,readSnapshot,tools} from './dashboard/watch.mjs';
import {schema} from './dashboard/contract.mjs';

const at=Date.parse('2026-12-13T04:00:00Z');
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const encodeLE=(n,bytes)=>'0x'+BigInt(n).toString(16).padStart(bytes*2,'0').match(/../g).reverse().join('');
const fakeHead=(ms=at)=>({genesis:GENESIS,hash:'0x'+'1'.repeat(64),height:'0x140000',
  timestamp:encodeLE(ms,8),spec:1014049,multiplierLE:encodeLE(10n**18n,16)});
function fake(now=at,multiplier='1'){
  const snapshot=readSnapshot(),fees=snapshot.fees;
  const calc=modelFees(multiplier);
  Object.assign(fees,{multiplier,method:'multiplier_projection',hash:fakeHead().hash,finalizeCallOnly:calc.fee,reserve64:calc.reserve});
  snapshot.checkedAt=new Date(now).toISOString();
  for(const part of [snapshot.fees,snapshot.queue,snapshot.offers]){
    part.observedAt=snapshot.checkedAt;
    part.validUntil=new Date(now+120000).toISOString();
  }
  return {snapshot};
}
const room={free:'2',budget:'2'};
test('synthetic buyer can open but fails recovery, excluding the separate deposit',()=>{
  const a=decide({free:'1.01'},fake(),at);
  assert.equal(a.decision,'STOP');
  assert.equal(a.estimate.openingFitsBalance,true);
  assert.equal(a.estimate.recoveryFitsBalance,false);
  assert.equal(a.estimate.balanceShortfall,'0.091132976786005309');
  assert.equal(a.estimate.currentBeforeDeposit,'1.091132976786005309');
  assert.equal(a.executionAllowed,false);
  assert.equal(a.allInCap,null);
});
test('exact strict limits, one raw unit margin, fee spike and no execution authority',()=>{
  const tight={free:'1.101132976786005309',budget:'1.091132976786005309'};
  assert.equal(decide(tight,fake(),at).decision,'STOP');
  const input={...tight,budget:'1.091132976786005310'};
  const d=decide(input,fake(),at);
  assert.equal(d.decision,'REVIEW');
  assert.equal(d.estimate.recoveryFitsBalance,true);
  assert.equal(d.executionAllowed,false);
  assert.equal(d.verifiedCredit,null);
  assert.equal(decide(input,fake(at,'5'),at).decision,'WAIT');
  assert.equal(decide({...input,other:'0.000000000000000001'},fake(),at).decision,'STOP');
  assert.equal(decide({budget:'3'},fake(),at).decision,'WAIT');
});
test('unknown inputs and out-of-scope amounts fail before any public lookup',async()=>{
  let calls=0;
  for(const args of [{budget:'0'},{free:-1},{address:'FAKE'},{escrow:'0.2'},{budget:'1.0000000000000000001'},null]){
    await assert.rejects(decision(args,()=>{calls++;}),/INVALID_INPUT/);
  }
  assert.equal(calls,0);
});
test('stale or future is not live, expired evidence cannot be used on the boundary',()=>{
  for(const t of [at-1,at+120000]){
    const d=decide(room,fake(),t);
    assert.equal(d.decision,'WAIT');assert.equal(d.fees,null);assert.equal(d.validUntil,null);
    assert.equal(d.estimate,null);assert.equal(d.requiresFreshData,true);
  }
  const f=fake();
  f.snapshot.fees.reserve64='0';
  assert.throws(()=>decide(room,f,at),/INVALID_SNAPSHOT/);
});
test('closed faucet matters for grant-dependent callers, missing offers are not zero prices',()=>{
  const f=fake();f.snapshot.queue.state='closed';
  assert.equal(decide(room,f,at).decision,'REVIEW');
  assert.equal(decide({...room,needsFaucet:true},f,at).decision,'WAIT');
  f.snapshot.offers=null;f.snapshot.errors.offers='HTTP_503';
  const a=decide(room,f,at);
  assert.equal(a.market,null);assert.equal(a.decision,'WAIT');assert.equal(a.errors.offers,'HTTP_503');
});
test('backup only for an unavailable or old primary, never for a wrong network, future or runtime',async()=>{
  for(const first of [fakeHead(at-120000),{error:'unavailable'}]){
    const calls=[];
    const a=await rpcPoint(async o=>{calls.push(o.community);return o.community?fakeHead():first;},()=>at);
    assert.deepEqual(calls,[false,true]);assert.equal(a.rpc.source,COMMUNITY_RPC);
  }
  for(const point of [{...fakeHead(),genesis:'FAKE'},{...fakeHead(),spec:99},fakeHead(at+1)]){
    const calls=[];
    const d=await collect({clock:()=>at,read:async()=>({status:503}),head:async o=>{calls.push(o.community);return point;}});
    assert.deepEqual(calls,[false]);
    assert.equal(d.snapshot.fees,null);
    assert.equal(decide(room,d,at).decision,point.spec===99||point.genesis!==GENESIS?'STOP':'WAIT');
  }
});
test('partial sample keeps valid fee data, labels community source and rejects stale independent advice',async()=>{
  const s=await collect({clock:()=>at,prooflines:true,head:async o=>o.community?fakeHead():fakeHead(at-300000),
    read:async url=>url.startsWith('https://prooflines.org/')?{status:200,body:{
      updated:at/1000-121,network:'flop_testnet',genesis:GENESIS,advice:{submit_transactions:'ok'}}}:{status:503}});
  const d=decide(room,s,at);
  assert.equal(d.rpc.source,COMMUNITY_RPC);assert.equal(d.fees.multiplier,'1');
  assert.equal(d.prooflines.state,'stale');assert.equal(d.decision,'WAIT');
  assert.equal(d.errors.queue,'HTTP_503');assert.equal(d.validUntil,null);
});
test('advisory can hold review but never override the local budget',()=>{
  const a=fake();a.prooflines={advice:'caution',state:'fresh',observedAt:a.snapshot.checkedAt,validUntil:a.snapshot.fees.validUntil};
  assert.equal(decide(room,a,at).decision,'WAIT');
  assert.equal(decide({},a,at).decision,'STOP');
  a.prooflines.advice='ok';
  assert.equal(decide(room,a,at).decision,'REVIEW');
});
test('one public sample per minute and separate local decisions',async()=>{
  let calls=0,t=at;
  const feed=createFeed(async()=>{calls++;return fake(t);},()=>t);
  await Promise.all([feed(),feed()]);
  const x=await feed();x.snapshot.fees.multiplier='0';
  assert.equal((await feed()).snapshot.fees.multiplier,'1');
  assert.equal(calls,1);t+=60000;await feed();assert.equal(calls,2);
});
test('Pages module, embedded schema, tool manifest and API directory match the checked implementation',()=>{
  for(const args of [room,{}, {free:'1.01'}])assert.deepEqual(portable(args,fake(),at),decide(args,fake(),at));
  const page=read('./docs/index.html');
  assert.deepEqual(JSON.parse(page.match(/id="flop-watch-schema">([^<]+)</)[1]),schema);
  assert.deepEqual(JSON.parse(read('./docs/manifest.json')),manifest);
  assert.deepEqual(JSON.parse(read('./docs/api/v1/index.json')).inputSchema,manifest.tools.find(t=>t.name==='flop_decision').inputSchema);
  assert.ok(!tools(false).some(t=>t.name==='flop_decision'));
  assert.ok(page.includes('id="livePanel"'));
});
test('CLI rejects non-numeric text via actual entry point',()=>{
  const r=spawnSync(process.execPath,['dashboard/watch.mjs','decision','{"free":"FAKE"}'],{encoding:'utf8'});
  assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).error,'INVALID_INPUT');
});
test('MCP exposes decision only with explicit live permission and enforces the read cooldown',async()=>{
  for(const allowed of [true,false]){
    const dispatch=connection(allowed,async()=>decide(room,fake(),at));
    const msg={id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'flop_decision',arguments:{},
      _meta:{'io.modelcontextprotocol/protocolVersion':manifest.protocols[0],'io.modelcontextprotocol/clientCapabilities':{}}}};
    const reply=await dispatch(msg);
    if(!allowed){assert.equal(reply.error.code,-32602);continue;}
    assert.equal(reply.result.structuredContent.decision,'REVIEW');
    assert.equal((await dispatch(msg)).result.structuredContent.error,'LIVE_COOLDOWN');
  }
});
test('loopback HTTP handles valid and invalid data and never accepts identifiers, remote origins or secrets',async t=>{
  const server=api(async()=>fake(Date.now()));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const post=body=>fetch(base+'/v1/decision',{method:'POST',headers:{'content-type':'application/json'},body});
  const good=await post(JSON.stringify(room));
  assert.equal(good.status,200);assert.equal(good.headers.get('cache-control'),'no-store');
  assert.equal((await good.json()).decision,'REVIEW');
  assert.equal((await (await fetch(base+'/v1/decision')).json()).decision,'STOP');
  assert.equal((await (await fetch(base+'/v1/live')).json()).snapshot.genesis,GENESIS);
  assert.equal((await post('{"wallet":"FAKE"}')).status,400);
  assert.equal((await post('invalid')).status,400);
  assert.equal((await post('a'.repeat(2049))).status,413);
  assert.equal((await fetch(base+'/v1/decision?free=2')).status,404);
  assert.equal((await fetch(base+'/v1/live',{headers:{Origin:'https://example.com'}})).status,403);
  assert.equal((await fetch(base+'/v1/decision',{headers:{Authorization:'FAKE'}})).status,403);
});
