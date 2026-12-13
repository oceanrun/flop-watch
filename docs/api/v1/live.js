import {live,decide} from './decision.js';

// The input form remains in this document. Only the fixed public sampler uses the network.
let result=null, loading=false, auto=true, failed=false, next=0, panel, expanded, lastView;
const $=id=>document.getElementById(id);
const fmt=(n,d=4)=>n==null?'—':Number(n).toLocaleString('en-GB',{maximumFractionDigits:d});
const amt=n=>n==null?'—':n!=='0'&&Number(n)<0.000001?'<0.000001':fmt(n,6);
const utc=t=>t?t.slice(11,19)+' UTC':'—';
const text=(id,v)=>{if($(id).textContent!==v)$(id).textContent=v;};
const reasons={
  RECOVERY_FLOOR_AT_OR_ABOVE_LIMIT:'Even the 1× recovery scenario reaches or exceeds this budget.',
  OPENING_MEETS_OR_EXCEEDS_LIMIT:'Escrow and other fees already reach the limit.',
  BALANCE_BELOW_RECOVERY_FLOOR:'The balance cannot cover the 1× recovery scenario.',
  CURRENT_RESERVE_AT_OR_ABOVE_LIMIT:'The current recovery reserve puts the total at or above the limit.',
  BALANCE_BELOW_CURRENT_RESERVE:'The balance cannot cover the current recovery reserve.',
  BALANCE_UNKNOWN:'Enter the balance available before the deposit to check affordability.',
  FRESH_FEES_REQUIRED:'A fresh finalized fee reading is unavailable.',
  FRESH_OFFER_SAMPLE_REQUIRED:'The offer sample is missing or expired.',
  NO_MATCH_IN_SAMPLE:'No matching escrow in this sample.',
  FAUCET_NOT_CONFIRMED_OPEN:'Faucet availability is unconfirmed.',
  RUNTIME_CHANGED:'The runtime changed. The fee model needs verification.',
  WRONG_NETWORK:'Network identity check failed.'
};
const metric=(label,id)=>'<div><span>'+label+'</span><b id="'+id+'">—</b></div>';
const field=(label,id,value)=>'<label>'+label+'<input autocomplete="off" inputmode="decimal" maxlength="38" id="'+id+'" value="'+value+'"></label>';
function mount(){
  panel=$('livePanel');
  if(!panel)return;
  expanded=panel.hasAttribute('data-expanded');
  lastView=null;
  panel.innerHTML=
    '<div class="row liveTitle"><div class="tools"><span id="feedState" class="badge">Connecting</span><span class="small" id="feedTime">Reading public Testnet sources…</span></div>'+
    '<div class="tools"><button id="autoLive"></button><button id="sampleNow">Refresh</button></div></div>'+
    (expanded?'<div class="panel liveInputs"><div class="row"><h2>Buyer assumptions</h2><span class="small">Example values · test FLOP · stays on this device</span></div>'+
      '<div class="inputGrid">'+field('Strict budget','liveBudget','1')+field('Balance before deposit','liveFree','1.01')+
      field('Escrow held','liveEscrow','0.50')+field('Other fees, including opening','liveOther','0')+'</div>'+
      '<label class="needs"><input id="needsFaucet" type="checkbox"> I need a faucet grant first</label></div>':'')+
    '<section class="liveHero"><div class="liveVerdict"><div><div class="eyebrow">Chat recovery check</div>'+
    '<h2 id="verdict" aria-live="polite">Checking…</h2><p id="because">Awaiting a finalized block.</p></div>'+
    '<div class="peakBox"><div class="eyebrow">Escrow + reserve + other fees</div><b id="peak">—</b><small>test FLOP before the deposit</small></div></div>'+
    '<div class="metrics">'+metric('Fee multiplier','liveMult')+metric('64-block reserve','liveReserve')+metric('Faucet queue','liveQueue')+metric('Screened miners','liveMiners')+'</div>'+
    (expanded?'<div class="metrics">'+metric('1× total','liveFloor')+metric('With deposit','liveRequired')+metric('Balance shortfall','liveGap')+metric('Over budget','liveOver')+'</div>':
    '<div class="liveFoot"><span>Example · 1.00 budget · 0.50 escrow · 0 other fees</span><a class="button" href="#live">Check your numbers →</a></div>')+
    '</section><p id="feedDetail" class="small"></p>'+
    (expanded?'<div class="panel indent"><div class="row"><h2>Agent response</h2><a href="api/v1/index.json">API directory</a></div><p id="explanation"></p>'+
      '<p>This model assumes the buyer needs to finalize a forced settlement. Keep the deposit separate. Check the full signed offer, fee limits and available capacity before any real decision. A review cannot approve spending.</p>'+
      '<p class="small">The browser reads Testnet directly. The Node decision API also checks <a href="https://prooflines.org/flop/status/llms.txt" rel="noreferrer">Prooflines</a> for independent network advice.</p>'+
      '<details><summary>View decision JSON</summary><pre id="decisionJSON"></pre></details></div>':'');
  if(expanded)panel.querySelector('.liveInputs').oninput=()=>render();
  $('autoLive').onclick=()=>{auto=!auto;tick();};
  $('sampleNow').onclick=()=>{if(!loading&&Date.now()>=next)sample();};
  tick();
}
function args(){
  if(!expanded)return {free:'1.01'};
  const free=$('liveFree').value.trim();
  return {budget:$('liveBudget').value.trim(),escrow:$('liveEscrow').value.trim(),
    other:$('liveOther').value.trim(),...(free?{free}:{}),needsFaucet:$('needsFaucet').checked};
}
function render(){
  if(!panel||panel!==$('livePanel'))return;
  const now=Date.now();
  text('autoLive',auto?'Pause updates':'Resume updates');
  $('sampleNow').disabled=loading||now<next;
  text('sampleNow',loading?'Checking…':now<next?'Refresh in '+Math.ceil((next-now)/1000)+'s':'Refresh');
  let d,invalid=false;
  if(result){
    try{d=decide(args(),result,now);}catch(e){invalid=e.message==='INVALID_INPUT';}
  }
  const f=d?.fees,m=d?.market,q=d?.queue,e=d?.estimate;
  const fresh=d&&Object.values(d.freshness).every(s=>s==='fresh');
  text('feedState',invalid?'Check inputs':loading?'Checking':fresh?'Fresh data':d?'Partial or stale':'Unavailable');
  $('feedState').className='badge '+(fresh?'mint':'amber');
  text('feedTime',d?'Checked '+utc(d.checkedAt)+' · '+(auto&&!failed?'60 s updates':'Updates paused'):loading?'Reading public sources…':'Public data unavailable');
  const why=invalid?'Use positive decimal amounts and escrow of at least 0.50.':
    d?d.reasons.map(k=>reasons[k]||k).join(' ')||d.next:loading?'Reading public Testnet data.':'No current decision. Check the sources before trying again.';
  const action=d?.decision??(invalid?'INVALID':loading?'Checking…':'WAIT');
  if($('verdict').textContent!==action)text('verdict',action);
  text('because',why);
  text('peak',amt(e?.currentBeforeDeposit));
  text('liveMult',f?fmt(f.multiplier,3)+'×':'—');
  text('liveReserve',amt(f?.reserve64));
  text('liveQueue',q?fmt(q.waiting)+' / '+fmt(q.capacity):'—');
  text('liveMiners',m?fmt(m.screenedMiners):'—');
  const detail=[f?'Finalized #'+fmt(f.height)+' · '+(d.rpc.fallback?'PublicNode fallback':'Official RPC')+' · '+utc(f.observedAt):'No fresh fee block',
    q?'Queue '+q.state.replaceAll('_',' '):null,
    m?fmt(m.sampled)+' of '+fmt(m.total)+' Qwen3-8B BF16 offers sampled':null,
    ...(d?Object.entries(d.errors).filter(([,v])=>v).map(([k,v])=>k+' '+v):[])].filter(Boolean).join(' · ');
  text('feedDetail',detail+'. Estimated liquidity only. No execution or voucher verification.');
  if(expanded){
    text('liveFloor',amt(e?.floorBeforeDeposit));text('liveRequired',amt(e?.requiredIncludingDeposit));
    text('liveGap',amt(e?.balanceShortfall));text('liveOver',amt(e?.budgetExcess));
    text('explanation',d?.next||why);
    const show=()=>text('decisionJSON',JSON.stringify(d??{error:invalid?'INVALID_INPUT':'NO_DATA',executionAllowed:false},null,2));
    const detail=$('decisionJSON').parentElement;
    const view=JSON.stringify([d?.checkedAt,d?.freshness,d?.assumptions,d?.decision,invalid]);
    if(detail.open&&lastView!==view){show();lastView=view;}
    detail.ontoggle=()=>{if(detail.open)show();};
  }
}
async function sample(){
  loading=true;render();
  try{
    result=await live();
    failed=!!(result.snapshot.errors.fees||result.snapshot.errors.offers||result.snapshot.errors.queue);
  }catch{result=null;failed=true;}
  finally{loading=false;next=Date.now()+60000;if(failed)auto=false;render();}
}
function tick(){
  if(!panel||document.hidden||document.prerendering||panel!==$('livePanel'))return;
  if(!loading&&auto&&Date.now()>=next)sample();
  else render();
}
window.addEventListener('hashchange',mount);
document.addEventListener('visibilitychange',tick);
document.addEventListener('prerenderingchange',tick);
window.addEventListener('pageshow',tick);
setInterval(tick,1000);
mount();
