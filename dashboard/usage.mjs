// Identical UTC buckets for the standalone page, JSON export and optional HTTP host.
export function usageModel() {
  const actions=['planner','refill','vouchers','filter','snapshot','schema'];
  const local=['views','used',...actions];
  const site=['pages','snapshots','schemas','manifests'];
  const day=(now=Date.now())=>new Date(now).toISOString().slice(0,10);
  const days=(now,size)=>Array.from({length:size},(_,i)=>day(now-(size-i-1)*86400000));
  const zero=keys=>Object.fromEntries(keys.map(k=>[k,0]));
  function clean(data,keys,now){
    const result={};
    for(const date of days(now,30)){
      const row=data?.[date];
      if(!row)continue;
      if(!keys.every(k=>Number.isSafeInteger(row[k])&&row[k]>=0&&row[k]<=1e12))throw Error('Invalid daily counts');
      if(keys===local && (row.used>row.views||actions.some(k=>row[k]>row.used)||
        row.used>actions.reduce((n,k)=>n+row[k],0)))throw Error('Inconsistent activity');
      result[date]=Object.fromEntries(keys.map(k=>[k,row[k]]));
    }
    return result;
  }
  function update(data,keys,date,events,now=Date.now()){
    const out=clean(data,keys,now);
    if(!days(now,30).includes(date))return out;
    const row=out[date]??=zero(keys);
    for(const k of events){
      if(!keys.includes(k))throw Error('Unknown event');
      row[k]++;
    }
    return clean(out,keys,now);
  }
  function report(data,keys,size,now=Date.now()){
    if(![7,30].includes(size))throw Error('Unknown period');
    const all=clean(data,keys,now);
    const total=zero(keys),first=Object.keys(all)[0];
    const daily=days(now,size).map(date=>{
      if(!first||date<first)return {date,counts:null};
      const counts=all[date]??zero(keys);
      for(const k of keys)total[k]+=counts[k];
      return {date,counts};
    });
    return {firstRecorded:first??null,total,daily};
  }
  return {actions,local,site,day,update,report,clean};
}
