import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {readSnapshot,evaluate,manifest} from './dashboard/watch.mjs';
import {siteHandler} from './dashboard/site.mjs';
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
test('Pages has browser-only counters and no remote analytics calls',()=>{
  const page=readFileSync(new URL('./docs/index.html',import.meta.url),'utf8');
  assert.ok(page.includes("connect-src 'none'"));
  assert.ok(page.includes('Browser only'));
  assert.doesNotMatch(page,/fetch\(|XMLHttpRequest|sendBeacon|<script src=|<iframe/);
  const script=page.split('<script>')[1].split('</script>')[0];
  assert.ok(page.includes('sha256-'+createHash('sha256').update(script).digest('base64')));
  assert.deepEqual(JSON.parse(page.match(/id="flop-watch-snapshot">([^<]+)</)[1]),snapshot);
});
