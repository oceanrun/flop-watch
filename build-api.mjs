// Dependency-free release. Publish only the fixed, read-only browser modules.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {manifest} from './dashboard/watch.mjs';
import {schema} from './dashboard/contract.mjs';
import {decisionInput} from './dashboard/decision.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const dir='docs/api/v1/';
mkdirSync(dir,{recursive:true});
const save=(file,value)=>writeFileSync(file,JSON.stringify(value,null,2)+'\n');
for(const base of ['docs/','dashboard/']){
  save(base+'manifest.json',manifest);
  save(base+'snapshot.schema.json',schema);
}
for(const name of ['backend/public','backend/assess','dashboard/math','dashboard/public-stats','dashboard/contract','dashboard/decision','dashboard/agent-usage']){
  const code=readFileSync(name+'.mjs','utf8').replace(/from ['"](?:\.\.\/backend\/|\.\/)([\w-]+)\.mjs['"]/g,"from './$1.js'");
  if(/node:|\bprocess\.|\bBuffer\b/.test(code))throw Error('Not a portable module');
  writeFileSync(dir+name.split('/')[1]+'.js',code);
}
save(dir+'index.json',{
  schema:'flop-watch.api.v1',network:'flop_testnet',executionAllowed:false,
  page:'https://oceanrun.github.io/flop-watch/?stats=read#live',
  module:'https://oceanrun.github.io/flop-watch/api/v1/decision.js',
  methods:['await live()','await decision(input)','decide(input, evidence)'],
  cli:'node dashboard/watch.mjs decision -',mcp:'flop_decision',
  localServer:'node dashboard/api.mjs',loopback:'http://127.0.0.1:4174',
  routes:[{method:'GET',path:'/v1/live'},{method:'GET',path:'/v1/decision'},{method:'POST',path:'/v1/decision',contentType:'application/json'}],
  inputSchema:decisionInput,
  result:{schema:'flop-watch.decision.v1',decision:{STOP:'Hard constraint fails for this scenario.',WAIT:'Evidence, balance or conditions need attention.',REVIEW:'Screen passed. Independent checks are still required.'},
    executionAllowed:false,allInCap:null,verifiedCredit:null},
  validity:'Reject missing or expired validUntil and incomplete data. Check freshness per field. Public samples cached for up to 60 seconds. No automatic submission.',
  usage:{default:'off',browser:'Explicitly pass {shareUsage:true} to live or as the second argument of decision.',node:'FLOP_WATCH_USAGE=1',scope:'Aggregate completed live or decision requests only. No arguments or outcomes.',directory:'https://oceanrun.github.io/flop-watch/usage.json'},
  privacy:'All amounts stay with the caller. No address, wallet, credentials or transaction data. Node decision checks include an advisory from Prooflines. The browser reads Testnet directly.',
  docs:'https://oceanrun.github.io/flop-watch/AGENT-GUIDE.md'
});
