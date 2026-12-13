import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {readSnapshot,evaluate,manifest} from './dashboard/watch.mjs';
import {siteHandler} from './dashboard/site.mjs';
import {sharedUsage,usageIndex} from './dashboard/shared-usage.mjs';
const read=name=>readFileSync(new URL('./dashboard/'+name,import.meta.url),'utf8');
const snapshot=readSnapshot();
test('community HTML, CSP and machine feed agree',()=>{
  const body=read('community.html');
  const code=body.split('<script>')[1].split('</script>')[0];
  assert.ok(body.includes('sha256-'+createHash('sha256').update(code).digest('base64')));
  assert.deepEqual(JSON.parse(body.match(/id="flop-watch-snapshot">([^<]+)</)[1]),snapshot);
  assert.deepEqual(JSON.parse(read('manifest.json')),manifest);
  assert.equal(snapshot.executionAllowed,false);
});
test('hypothetical buyer can open but lacks the reserve for a forced close',()=>{
  const result=evaluate('plan',{escrow:'0.5',gross:'0.45',other:'0',free:'1.01'},snapshot);
  assert.equal(result.estimate.balanceCoversBeforeRecovery,true);
  assert.equal(result.estimate.balanceShortfall,'0.091132976786005309');
  assert.equal(result.estimate.expectedMinerPayment,'0.3825');
  assert.equal(result.allInCap,null);
  assert.equal(result.executionAllowed,false);
});
test('historical samples and unmatched balances do not authorize execution or prove credit',()=>{
  const result=evaluate('status',{},snapshot,Date.parse(snapshot.checkedAt)+3600000);
  assert.equal(result.requiresFreshData,true);
  assert.equal(evaluate('vouchers',{before:'0',after:'2'},null).verifiedCredit,null);
  assert.throws(()=>evaluate('status',{}, {...snapshot,network:'other'}));
});
test('usage counts separate page and data requests and exclude the report itself',()=>{
  const handle=siteHandler();
  const get=url=>{
    let result;
    handle({method:'GET',url},{writeHead(n){assert.equal(n,200);},end(x){result=x;}});
    return result;
  };
  get('/');get('/snapshot.json');get('/usage.json');
  assert.deepEqual(JSON.parse(get('/usage.json')).total,{pages:1,snapshots:1,schemas:0,manifests:0});
});
test('Pages restricts counters and public reads to fixed destinations and keeps offline copies network-free',()=>{
  const page=readFileSync(new URL('./docs/index.html',import.meta.url),'utf8');
  const index=JSON.parse(readFileSync(new URL('./docs/usage.json',import.meta.url),'utf8'));
  assert.deepEqual(index,usageIndex);
  const paths=Object.values(index.counters).map(c=>c.read);
  for(const p of paths)assert.match(p,/^https:\/\/abacus\.jasoncameron\.dev\/get\/oceanrun\.github\.io\/flop-watch-v1-(views|used|data|prooflines|live|agent)$/);
  assert.deepEqual(page.match(/connect-src ([^;]+)/)[1].split(' '),[
    ...paths.flatMap(p=>p===index.counters.agent.read?[p]:[p,writeURL(p)]),
    'https://abacus.jasoncameron.dev/get/flop-watch-daily.oceanrun.github.io/',
    'https://abacus.jasoncameron.dev/hit/flop-watch-daily.oceanrun.github.io/',
    'https://faucet.flop.network/limits','https://gateway.testnet.flop.network/v1/models',
    'https://mailbox.testnet.flop.network/api/session-offers','wss://testnet.flop.network','wss://flop-testnet-rpc.publicnode.com'
  ]);
  assert.match(page,/script-src https:\/\/oceanrun\.github\.io\/flop-watch\/api\/v1\/ 'sha256-[^']+';/);
  assert.deepEqual([...page.matchAll(/<script [^>]*src="([^"]+)"/g)].map(m=>m[1]),['./api/v1/live.js']);
  assert.ok(page.includes(sharedUsage.toString()));
  assert.ok(page.includes('siteUsage.record(name)'));
  assert.match(page,/siteUsage\.open\(document\.referrer\)/);
  assert.doesNotMatch(page,/XMLHttpRequest|sendBeacon|<script src=|<iframe|Browser only|No tool activity is sent/);
  assert.doesNotMatch(read('community.html'),/fetch\(|abacus\.jasoncameron/);
  const script=page.split('<script>')[1].split('</script>')[0];
  assert.equal(script.match(/\bfetch\(/g).length,1);
  new Function(script);
  assert.ok(page.includes('sha256-'+createHash('sha256').update(script).digest('base64')));
  assert.deepEqual(JSON.parse(page.match(/id="flop-watch-snapshot">([^<]+)</)[1]),snapshot);
});

const releaseDay='2026-12-13';
const clock=()=>Date.parse(releaseDay+'T19:00Z');
const writeURL=read=>read.replace('/get/','/hit/');
const dailyURL=date=>writeURL(usageIndex.daily.readPrefix)+date;
const today=()=>new Date().toISOString().slice(0,10);
const mock=(status,body)=>({status,json:async()=>body});
function fixture({location=new URL(usageIndex.site+'?test=secret#planner'),navigator={},reply,timeout}={}){
  const calls=[],values=new Map();
  const request=async(url,options)=>{
    calls.push({url,options});
    if(reply)return reply(url,options);
    const key=url.split('/').at(-1);
    if(url.includes('/hit/'))values.set(key,(values.get(key)??0)+1);
    return mock(200,{value:values.get(key)??0});
  };
  return {calls,tracker:sharedUsage(usageIndex,{request,location,navigator,timeout,clock})};
}

test('one view, one tool flag and one data flag per document, with no inputs or credentials',async()=>{
  const {calls,tracker}=fixture();
  tracker.open();tracker.open();
  for(const tool of ['planner','planner','refill','filter','schema','snapshot','vouchers'])tracker.record(tool);
  const [a,b]=await Promise.all([tracker.read(),tracker.read()]);
  assert.deepEqual(a,b);
  assert.deepEqual(a.totals,{views:1,used:1,data:1,prooflines:0,live:0,agent:0});
  assert.equal(calls.length,11);
  await tracker.read();
  assert.equal(calls.filter(c=>c.url.includes('/hit/')).length,4);
  for(const {url,options:o} of calls){
    const urls=Object.values(usageIndex.counters).map(item=>item.read).concat(usageIndex.daily.readPrefix+releaseDay);
    assert.ok([...urls,...urls.filter(p=>p!==usageIndex.counters.agent.read).map(writeURL)].includes(url));
    assert.equal(o.method,'GET');
    assert.equal(o.body,undefined);
    assert.equal(o.headers,undefined);
    assert.equal(o.credentials,'omit');
    assert.equal(o.redirect,'error');
    assert.equal(o.cache,'no-store');
    assert.equal(o.referrerPolicy,'no-referrer');
  }
});

test('ordinary use counts no download and unknown actions send nothing',async()=>{
  const {calls,tracker}=fixture();
  tracker.open();
  tracker.record('unknown');
  assert.equal(calls.length,2);
  tracker.record('planner');
  assert.deepEqual((await tracker.read()).totals,{views:1,used:1,data:0,prooflines:0,live:0,agent:0});
});

test('read-only stats mode never adds a view or a tool event',async()=>{
  const {calls,tracker}=fixture({location:new URL(usageIndex.site+'?stats=read#usage')});
  tracker.open();tracker.record('snapshot');
  const result=await tracker.read();
  assert.equal(result.mode,'read');
  assert.equal(calls.length,7);
  assert.ok(calls.every(c=>c.url.includes('/get/')));
});

test('privacy signals, other sites, other paths and file copies make no requests',async()=>{
  for(const config of [{navigator:{globalPrivacyControl:true}},{navigator:{doNotTrack:'1'}},
    ...['file:///docs/index.html','https://example.org/flop-watch/','https://oceanrun.github.io/other/'].map(url=>({location:new URL(url)}))]){
    const {calls,tracker}=fixture(config);
    tracker.open();tracker.record('filter');
    const result=await tracker.read();
    assert.ok(['offline','private'].includes(result.status));
    assert.equal(calls.length,0);
  }
});

test('never resend a failed increment, distinguish unrecorded, zero and failed counters',async()=>{
  const {calls,tracker}=fixture({reply:url=>{
    if(url.includes('/hit/'))throw Error('blocked');
    if(url.endsWith('views'))return mock(200,{value:0});
    if(url.endsWith('used'))return mock(404,{error:'Key not found'});
    return mock(429,{error:'limited'});
  }});
  tracker.open();tracker.open();
  const result=await tracker.read();
  assert.deepEqual(result.states,{views:'ok',used:'no_record',data:'unavailable',live:'unavailable',prooflines:'unavailable',agent:'unavailable'});
  assert.deepEqual(result.totals,{views:0,used:null,data:null,live:null,prooflines:null,agent:null});
  assert.equal(result.status,'partial');
  assert.deepEqual(result.unconfirmed,['views',releaseDay]);
  assert.equal(calls.filter(c=>c.url.includes('/hit/')).length,2);
});

test('malformed, unsafe and timed-out responses never become reported counts',async()=>{
  const {tracker}=fixture({timeout:15,reply:(url,{signal})=>{
    if(url.endsWith('views'))return mock(200,{value:'<b>7</b>'});
    if(url.endsWith('used'))return mock(200,{value:2**54});
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('timeout'))));
  }});
  const result=await tracker.read();
  assert.equal(result.status,'unavailable');
  assert.deepEqual(result.totals,{views:null,used:null,data:null,live:null,prooflines:null,agent:null});
});

test('generated dashboard renders, refreshes and exports separate scopes with a synthetic server',async()=>{
  const page=readFileSync(new URL('./docs/index.html',import.meta.url),'utf8');
  const script=page.split('<script>')[1].split('</script>')[0];
  for(const mode of ['count','read']){
    const seen=[],els={},handlers={};
    const period={dataset:{period:'30'},setAttribute(){}};
    const location=new URL(usageIndex.site+'?stats='+mode+'#usage');
    const window={addEventListener:(event,fn)=>handlers[event]=fn,scrollTo(){}};
    const document={getElementById:id=>els[id]??={},createElement:()=>({click(){}}),
      querySelectorAll:selector=>selector==='[data-period]'?[period]:[]};
    let exported;
    const fetch=async url=>{seen.push(url);return mock(200,{value:97});};
    runInNewContext(script,{document,window,location,fetch,navigator:{},AbortController,URLSearchParams,
      URL:{createObjectURL:blob=>{exported=blob;return 'fake';},revokeObjectURL(){}},
      Blob,clearTimeout,setTimeout:(fn,ms)=>setTimeout(fn,ms).unref()});
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(els.sharedReport.innerHTML,/Site-wide totals/);
    assert.match(els.sharedReport.innerHTML,/>97</);
    assert.match(els.usageReport.innerHTML,/Daily activity/);
    assert.equal(els.usageExport.disabled,false);
    period.onclick();
    await els.usageRefresh.onclick();
    els.usageExport.onclick();
    const data=JSON.parse(await exported.text());
    assert.equal(data.shared.totals.views,97);
    assert.equal(data.periodDays,30);
    assert.equal(data.browser.total.views,mode==='read'?0:1);
    location.hash='#overview';handlers.hashchange();
    location.hash='#usage';handlers.hashchange();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(seen.filter(url=>url.includes('/hit/')).length,mode==='read'?0:2);
    assert.equal(data.shared.daily.length,7);
    assert.equal(data.shared.totals.agent,97);
  }
});

test('the signed field note is readable without scripts and preserves read-only navigation',async()=>{
  const note=readFileSync(new URL('./docs/recovery/index.html',import.meta.url),'utf8');
  const [body,tail]=note.split('<script>');
  assert.match(body,/<meta name="author" content="oceanrun">/);
  assert.match(body,/<strong>oceanrun<\/strong>/);
  assert.match(body,/href="\.\.\/#recovery-example"/);
  const params=JSON.parse(body.match(/watch\.mjs plan '([^']+)'/)[1]);
  const {estimate}=evaluate('plan',params,snapshot);
  assert.equal(estimate.balanceCoversBeforeRecovery,true);
  assert.equal(estimate.balanceCoversScenario,false);
  for(const k of ['finalizationReserve','liquidityBeforeDeposit','balanceShortfall']){
    assert.ok(body.includes(Number(estimate[k]).toFixed(6)),k);
  }
  const script=tail.split('</script>')[0];
  assert.ok(body.includes('sha256-'+createHash('sha256').update(script).digest('base64')));
  assert.deepEqual(body.match(/connect-src ([^;]+)/)[1].split(' '),[writeURL(usageIndex.counters.views.read),
    writeURL(usageIndex.counters.prooflines.read),writeURL(usageIndex.daily.readPrefix)]);
  for(const query of ['','?stats=read']){
    const calls=[],anchor={hash:'#recovery-example',href:'../#recovery-example'};
    const location=new URL(usageIndex.site+'recovery/'+query);
    runInNewContext(script,{location,navigator:{},URLSearchParams,AbortController,clearTimeout,setTimeout,
      document:{querySelectorAll:()=>[anchor]},fetch:async url=>{calls.push(url);return mock(200,{value:1});}});
    assert.equal(anchor.href,'../'+query+'#recovery-example');
    assert.deepEqual(calls,query?[]:[writeURL(usageIndex.counters.views.read),dailyURL(today())]);
  }
});

test('article deep link fills the 1.01 scenario without triggering a tool event',()=>{
  const page=readFileSync(new URL('./docs/index.html',import.meta.url),'utf8');
  const script=page.split('<script>')[1].split('</script>')[0];
  const calls=[],els={};
  const document={getElementById:id=>els[id]??={},querySelectorAll:()=>[]};
  const window={addEventListener(){},scrollTo(){}};
  for(const [id,value] of Object.entries({escrow:'0.50',gross:'0.45',other:'0',rate:'floor'}))els[id]={value};
  runInNewContext(script,{document,window,location:new URL(usageIndex.site+'#recovery-example'),navigator:{},
    URLSearchParams,AbortController,clearTimeout,setTimeout,fetch:async url=>{calls.push(url);return mock(200,{value:1});}});
  assert.equal(els.free.value,'1.01');
  assert.match(els.calculation.innerHTML,/0\.091132976786005309/);
  assert.match(els.calculation.innerHTML,/Balance covers this scenario<\/span><b>No/);
  assert.deepEqual(calls,[writeURL(usageIndex.counters.views.read),dailyURL(today())]);
});
