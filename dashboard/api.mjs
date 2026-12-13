// Local, on-demand service. No wallet, disk writes, account queries or request logs.
import {createServer} from 'node:http';
import {collect,createFeed,decision} from './decision.mjs';
import {reportAgent} from './agent-usage.mjs';
import {age} from './contract.mjs';

export function api(feed=createFeed(()=>collect({prooflines:true})),{shareUsage=false,request=globalThis.fetch}={}){
  return createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    function send(status,body){
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'"});
      res.end(JSON.stringify(body)+'\n');
      if(status===200&&shareUsage===true&&req.headers.dnt!=='1'&&req.headers['sec-gpc']!=='1'){
        void reportAgent(true,{request});
      }
    }
    const reject=(status,error)=>send(status,{error,executionAllowed:false});
    if(req.headers.host!=='127.0.0.1:'+req.socket.localPort||req.headers.origin||
        req.headers.cookie||req.headers.authorization||req.headers['sec-fetch-site']==='cross-site')return reject(403,'LOCAL_CLIENT_ONLY');
    if(!['/v1/live','/v1/decision'].includes(req.url))return reject(404,'UNKNOWN_PATH');
    if(req.method!=='GET'&&!(req.method==='POST'&&req.url==='/v1/decision'))return reject(405,'METHOD_NOT_ALLOWED');
    let args={};
    if(req.method==='POST'){
      if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''))return reject(415,'EXPECTED_JSON');
      if(Number(req.headers['content-length'])>2048)return reject(413,'TOO_LARGE');
      try{
        let bytes=0;const chunks=[];
        for await(const chunk of req){
          bytes+=chunk.length;
          if(bytes>2048)return reject(413,'TOO_LARGE');
          chunks.push(chunk);
        }
        args=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      }catch{return reject(400,'INVALID_INPUT');}
    }
    try{
      if(req.url==='/v1/decision')return send(200,await decision(args,feed));
      const result=await feed();
      const at=Date.now();
      return send(200,{schema:'flop-watch.live.v1',executionAllowed:false,...result,
        asOf:new Date(at).toISOString(),freshness:age(result.snapshot,at)});
    }catch(e){return e.message==='INVALID_INPUT'?reject(400,'INVALID_INPUT'):reject(503,'READ_FAILED');}
  });
}
if(import.meta.main){
  const server=api(undefined,{shareUsage:process.env.FLOP_WATCH_USAGE==='1'&&process.env.DO_NOT_TRACK!=='1'});
  server.listen(4174,'127.0.0.1',()=>console.log('FLOP Watch · http://127.0.0.1:4174/v1/decision · Control-C to stop'));
}
