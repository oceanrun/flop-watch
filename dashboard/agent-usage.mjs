// Only an explicit opt-in can send a fixed, unparameterized count. No payload or result.
export const agentReadURL='https://abacus.jasoncameron.dev/get/oceanrun.github.io/flop-watch-v1-agent';
export function privacyOn(nav){
  return nav?.globalPrivacyControl===true||['1','yes'].includes(nav?.doNotTrack);
}

export async function reportAgent(enabled,{request=globalThis.fetch,nav=globalThis.navigator,location=globalThis.location}={}){
  try{
    if(enabled!==true||privacyOn(nav)||new URLSearchParams(location?.search).getAll('stats').includes('read'))return;
    const reply=await request(agentReadURL.replace('/get/','/hit/'),{
      method:'GET',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
      cache:'no-store',mode:'no-cors',keepalive:true,signal:AbortSignal.timeout(1200)
    });
    await reply.body?.cancel();
  }catch{/* Optional reporting never changes the agent response or retries. */}
}
