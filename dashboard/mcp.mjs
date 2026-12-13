// A local stdio server. No listener, background timer, credentials or tool-selected URLs.
import {once} from 'node:events';
import {manifest,tools,runClient,errorResult} from './watch.mjs';
const [modern,...legacy]=manifest.protocols;
const prefix='io.modelcontextprotocol/';
const serverInfo={name:'flop-watch',version:manifest.version};
const capabilities={tools:{}};
const instructions='Read-only Testnet observations. Check freshness and source errors. No output can authorize spending or certify a voucher.';
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const error=(id,code,message,data)=>({jsonrpc:'2.0',id,error:{code,message,...(data?{data}:{})}});
const invalid=id=>error(id,-32602,'Invalid params');
const envelope=(value,isError)=>({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value,isError});

export function connection(online=false,execute=runClient,clock=Date.now){
  let stage='new',nextRead=0;
  const available=tools(online);
  return async msg=>{
    if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')return error(null,-32600,'Invalid Request');
    const {id,method,params:p={}}=msg;
    if(id===undefined){
      if(method==='notifications/initialized'&&stage==='negotiated')stage='ready';
      return null;
    }
    if(typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'Invalid Request');
    if(!object(p))return invalid(id);
    const version=p._meta?.[prefix+'protocolVersion'];
    const modernMode=version!==undefined||method==='server/discover';
    const reply=result=>({jsonrpc:'2.0',id,result:modernMode?
      {resultType:'complete',_meta:{[prefix+'serverInfo']:serverInfo},...result}:result});
    if(modernMode){
      if(typeof version!=='string'||!object(p._meta?.[prefix+'clientCapabilities']))return invalid(id);
      if(version!==modern)return error(id,-32022,'Unsupported protocol version',{supported:[modern],requested:version.slice(0,32)});
      if(method==='server/discover')return reply({supportedVersions:[modern],capabilities,instructions});
    }else if(method==='initialize'){
      if(stage!=='new'||typeof p.protocolVersion!=='string'||!object(p.capabilities)||!object(p.clientInfo))return invalid(id);
      stage='negotiated';
      return reply({protocolVersion:legacy.includes(p.protocolVersion)?p.protocolVersion:legacy[0],capabilities,serverInfo,instructions});
    }else if(stage!=='ready'&&method!=='ping')return invalid(id);
    if(method==='ping')return reply({});
    if(method==='tools/list')return p.cursor==null?reply({tools:available}):invalid(id);
    if(method!=='tools/call')return error(id,-32601,'Method not found');
    if(!available.some(t=>t.name===p.name)||Object.keys(p).some(k=>!['name','arguments','_meta'].includes(k)))return invalid(id);
    const name=p.name.slice(5);
    try{
      if(name==='live'||name==='decision'){
        if(clock()<nextRead)throw Error('LIVE_COOLDOWN');
        nextRead=clock()+60000;
      }
      const value=await execute(name,p.arguments===undefined?{}:p.arguments);
      return reply(envelope(value,false));
    }catch(e){return reply(envelope(errorResult(e),true));}
  };
}
export async function serve(online){
  const dispatch=connection(online);
  const send=async response=>{
    if(response&&!process.stdout.write(JSON.stringify(response)+'\n'))await once(process.stdout,'drain');
  };
  process.stdin.setEncoding('utf8');
  let line='',tooLong=false;
  for await(const part of process.stdin){
    let start=0;
    while(start<part.length){
      const end=part.indexOf('\n',start);
      const text=part.slice(start,end===-1?undefined:end);
      if(line.length+text.length>65536)tooLong=true;
      if(!tooLong)line+=text;
      if(end===-1)break;
      if(tooLong)await send(error(null,-32600,'Message too large'));
      else if(line.trim()){
        let message;
        try{message=JSON.parse(line);}catch{await send(error(null,-32700,'Parse error'));}
        if(message!==undefined)await send(await dispatch(message));
      }
      line='';tooLong=false;start=end+1;
    }
  }
}
