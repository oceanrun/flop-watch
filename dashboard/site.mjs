// Optional single-process host for the community kit. Serve an explicit list, never a directory.
// Keep the statistics file on a private persistent volume. Only daily request totals are retained.
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {usageModel} from './usage.mjs';
import {verify,schema} from './contract.mjs';
import {manifest} from './watch.mjs';

const usage=usageModel();
const root=name=>new URL(name,import.meta.url);
const slot='<script type="application/json" id="flop-watch-traffic">null</script>';
const saved=root('.usage-traffic.json');
function durable(data){
  const tmp=root('.usage-traffic-'+process.pid+'.tmp');
  writeFileSync(tmp,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});
  renameSync(tmp,saved);
}
export function siteHandler({now=Date.now,initial={},persist=()=>{}}={}){
  let totals=usage.clean(initial,usage.site,now());
  const page=readFileSync(root('community.html'),'utf8');
  if(!page.includes(slot)||/"personal":|QNT-\d+|function trialPreview\(/.test(page))throw Error('Rebuild the community dashboard first.');
  const snapshot=verify(JSON.parse(readFileSync(root('snapshot.json'),'utf8')));
  const files=new Map([
    ['/', ['pages',page]],['/page.html',['pages',page]],['/index.html',['pages',page]],['/community.html',['pages',page]],
    ['/snapshot.json',['snapshots',JSON.stringify(snapshot)]],['/snapshot.schema.json',['schemas',JSON.stringify(schema)]],
    ['/manifest.json',['manifests',JSON.stringify(manifest)]]
  ]);
  return (req,res)=>{
    const send=(status,text,html=false)=>{
      res.writeHead(status,{'content-type':(html?'text/html':'application/json')+'; charset=utf-8',
        'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});
      res.end(req.method==='HEAD'?undefined:text);
    };
    if(!['GET','HEAD'].includes(req.method))return send(405,'{}');
    const current=now();
    if(req.url==='/usage.json')return send(200,JSON.stringify({schema:'flop-watch.requests.v1',
      asOf:new Date(current).toISOString(),scope:'server_responses',...usage.report(totals,usage.site,30,current)}));
    if(!files.has(req.url))return send(404,'{}');
    const [key,body]=files.get(req.url);
    if(req.method==='GET'){
      try{
        const next=usage.update(totals,usage.site,usage.day(current),[key],current);
        persist(next);
        totals=next;
      }catch{
        // Analytics failure must not block the public data or dashboard.
        if(key!=='pages')return send(200,body);
        return send(200,body.replace(slot,()=>slot.replace('>null<','>{"unavailable":true}<')),true);
      }
    }
    if(key!=='pages')return send(200,body);
    const summary=JSON.stringify({asOf:new Date(current).toISOString(),daily:totals});
    return send(200,body.replace(slot,()=>slot.replace('>null<','>'+summary+'<')),true);
  };
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.argv.length!==2)throw Error('Run node site.mjs without arguments.');
  const initial=existsSync(saved)?JSON.parse(readFileSync(saved,'utf8')):{};
  const server=createServer(siteHandler({initial,persist:durable}));
  server.listen(4173,'127.0.0.1',()=>console.log('FLOP Watch · http://127.0.0.1:4173/#usage · Press Control-C to stop.'));
}
