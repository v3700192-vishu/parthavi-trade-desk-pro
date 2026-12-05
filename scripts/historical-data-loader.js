const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const DAY = 86400000;
const FIRST_FYERS_DATE = "2017-07-03";
const FIRST_UPSTOX_DATE = "2022-01-01";

function dateText(d) { return d.toISOString().slice(0, 10); }
function plusDays(text, n) { const d = new Date(text + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return dateText(d); }
function plusMonths(text, n) { const d = new Date(text + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return dateText(d); }
function priorIstDate(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).map(x=>[x.type,x.value]));
  return plusDays(`${p.year}-${p.month}-${p.day}`, -1);
}
function candlesFromArrays(input) {
  return (Array.isArray(input) ? input : []).map(x => {
    if (!Array.isArray(x) || x.length < 5) return null;
    const [t,o,h,l,c] = x.slice(0,5).map(Number), v = Number(x[5] || 0);
    return [t,o,h,l,c,Number.isFinite(v)&&v>=0?v:0].every(Number.isFinite) && t>0 && o>0 && h>=l && l>0 && c>0
      ? [t,o,h,l,c,Number.isFinite(v)&&v>=0?v:0] : null;
  }).filter(Boolean);
}
function merge(rows) { return [...new Map(rows.map(x=>[x[0],x])).values()].sort((a,b)=>a[0]-b[0]); }
function cleanError(e) { return String(e?.message || e || "Unknown error").replace(/Bearer\s+\S+/gi,"Bearer [redacted]").slice(0,260); }

async function fyersChunk({symbol,fromDate,toDate,appId,token,fetchImpl}) {
  const url = new URL("https://api-t1.fyers.in/data/history");
  url.search = new URLSearchParams({symbol,resolution:"5",date_format:"1",range_from:fromDate,range_to:toDate,cont_flag:"1"}).toString();
  for (let attempt=0; attempt<4; attempt++) {
    const response = await fetchImpl(url, {headers:{Accept:"application/json",Authorization:`${appId}:${token}`},signal:AbortSignal.timeout(20000)});
    const body = await response.text();
    let data; try { data = body ? JSON.parse(body) : {}; } catch { throw new Error(`FYERS non-JSON response HTTP ${response.status}`); }
    if ([401,403].includes(response.status)) throw new Error("FYERS_AUTH_OR_PERMISSION: token or market-data permission rejected");
    if (response.status===429) { await sleep(1200*(attempt+1)); continue; }
    if (!response.ok) throw new Error(`FYERS HTTP ${response.status}: ${data.message||"request failed"}`);
    if (["no_data","no-data"].includes(data.s)) return [];
    if (data.s!=="ok" || !Array.isArray(data.candles)) throw new Error(`FYERS_HISTORY_REJECTED: ${data.message||data.code||data.s||"unexpected response"}`);
    return candlesFromArrays(data.candles);
  }
  throw new Error("FYERS rate limit remained active after retries");
}

export async function fetchFyersHistory({fromDate=FIRST_FYERS_DATE,toDate=priorIstDate(),symbol="NSE:NIFTY50-INDEX",env=process.env,fetchImpl=globalThis.fetch,throttleMs=260}={}) {
  const appId=String(env.FYERS_APP_ID||env.FYERS_CLIENT_ID||"").trim(), token=String(env.FYERS_ACCESS_TOKEN||"").trim();
  if(!appId||!token)return {ok:false,configured:false,provider:"FYERS",rows:[],error:"FYERS credentials not configured"};
  const rows=[]; let chunks=0,emptyChunks=0;
  try {
    for(let from=fromDate;from<=toDate;) {
      const to=[plusDays(from,99),toDate].sort()[0];
      if(chunks) await sleep(throttleMs);
      const part=await fyersChunk({symbol,fromDate:from,toDate:to,appId,token,fetchImpl});
      if(!part.length) emptyChunks++;
      rows.push(...part); chunks++; from=plusDays(to,1);
    }
    return {ok:true,configured:true,provider:"FYERS_V3",symbol,fromDate,toDate,chunks,emptyChunks,rawRows:rows.length,rows:merge(rows)};
  } catch(error) {
    return {ok:false,configured:true,provider:"FYERS",symbol,fromDate,toDate,chunksCompleted:chunks,partialRows:merge(rows).length,rows:[],error:cleanError(error)};
  }
}

async function upstoxMonth({fromDate,toDate,env,fetchImpl}) {
  const token=String(env.UPSTOX_ACCESS_TOKEN||"").trim();
  const key=String(env.UPSTOX_NIFTY_INDEX_KEY||"NSE_INDEX|Nifty 50").trim();
  const url=`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(key)}/minutes/5/${toDate}/${fromDate}`;
  const response=await fetchImpl(url,{headers:{Accept:"application/json",Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(20000)});
  const body=await response.text(); let data; try{data=body?JSON.parse(body):{};}catch{throw new Error("UPSTOX returned non-JSON history response");}
  if(!response.ok||String(data.status||"").toLowerCase()!=="success")throw new Error(`UPSTOX_HISTORY_REJECTED: ${data.errors?.[0]?.message||data.message||response.status}`);
  return (data.data?.candles||[]).map(x=>[Date.parse(x[0])/1000,...x.slice(1,6).map(Number)])
    .filter(x=>x.length>=6&&x.slice(0,5).every(Number.isFinite)&&x[0]>0&&x[1]>0&&x[2]>=x[3]&&x[3]>0&&x[4]>0);
}
export async function fetchUpstoxHistory({fromDate=FIRST_UPSTOX_DATE,toDate=priorIstDate(),env=process.env,fetchImpl=globalThis.fetch,throttleMs=260}={}) {
  if(!String(env.UPSTOX_ACCESS_TOKEN||"").trim())return {ok:false,configured:false,provider:"UPSTOX",rows:[],error:"UPSTOX_ACCESS_TOKEN not configured"};
  const rows=[];let chunks=0;
  try {
    for(let from=fromDate;from<=toDate;) {
      const next=plusMonths(from,1),to=[plusDays(next,-1),toDate].sort()[0];
      if(chunks)await sleep(throttleMs);
      rows.push(...await upstoxMonth({fromDate:from,toDate:to,env,fetchImpl}));
      chunks++;from=plusDays(to,1);
    }
    return {ok:true,configured:true,provider:"UPSTOX_V3",fromDate,toDate,chunks,rawRows:rows.length,rows:merge(rows)};
  } catch(error) {return {ok:false,configured:true,provider:"UPSTOX",fromDate,toDate,chunksCompleted:chunks,partialRows:merge(rows).length,rows:[],error:cleanError(error)};}
}

export async function fetchYahooHistory({symbol="^NSEI",fetchImpl=globalThis.fetch}={}) {
  let lastError;
  for(const range of ["60d","30d"])for(const host of ["query2.finance.yahoo.com","query1.finance.yahoo.com"]) {
    try {
      const url=`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=5m&includePrePost=false`;
      const response=await fetchImpl(url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; PARTHAVI-NIFTY-Backtest/2.0)",Accept:"application/json"},signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw new Error(`Yahoo HTTP ${response.status}`);
      const data=await response.json(); if(data.chart?.error)throw new Error(data.chart.error.description||"Yahoo chart error");
      const r=data.chart?.result?.[0],ts=r?.timestamp||[],q=r?.indicators?.quote?.[0];
      if(!ts.length||!q)throw new Error("Yahoo returned no intraday candles");
      const rows=ts.map((t,i)=>[Number(t),q.open?.[i]==null?NaN:Number(q.open[i]),q.high?.[i]==null?NaN:Number(q.high[i]),q.low?.[i]==null?NaN:Number(q.low[i]),q.close?.[i]==null?NaN:Number(q.close[i]),q.volume?.[i]==null?0:Number(q.volume[i])]).filter(x=>x.slice(0,5).every(Number.isFinite));
      return {ok:true,configured:true,provider:"YAHOO_FINANCE",symbol,range,rawRows:rows.length,rows};
    }catch(e){lastError=e;}
  }
  return {ok:false,configured:true,provider:"YAHOO_FINANCE",rows:[],error:cleanError(lastError)};
}

export async function fetchMaximumNiftyHistory({env=process.env,fetchImpl=globalThis.fetch}={}) {
  const toDate=priorIstDate(),attempts=[];
  const fyers=await fetchFyersHistory({toDate,env,fetchImpl});
  attempts.push({provider:fyers.provider,configured:fyers.configured,ok:fyers.ok,chunks:fyers.chunks??fyers.chunksCompleted??0,error:fyers.error||null});
  if(fyers.ok&&fyers.rows.length>=700)return {...fyers,attempts};
  if(fyers.configured&&!String(fyers.error||"").includes("FYERS_AUTH_OR_PERMISSION")) {
    const recent=await fetchFyersHistory({fromDate:plusDays(toDate,-365),toDate,env,fetchImpl});
    attempts.push({provider:"FYERS_V3_RECENT_RANGE",configured:true,ok:recent.ok,chunks:recent.chunks??recent.chunksCompleted??0,error:recent.error||null});
    if(recent.ok&&recent.rows.length>=700)return {...recent,attempts};
  }
  const upstox=await fetchUpstoxHistory({toDate,env,fetchImpl});
  attempts.push({provider:upstox.provider,configured:upstox.configured,ok:upstox.ok,chunks:upstox.chunks??upstox.chunksCompleted??0,error:upstox.error||null});
  if(upstox.ok&&upstox.rows.length>=700)return {...upstox,attempts};
  const yahoo=await fetchYahooHistory({fetchImpl});
  attempts.push({provider:yahoo.provider,ok:yahoo.ok,range:yahoo.range||null,error:yahoo.error||null});
  if(yahoo.ok&&yahoo.rows.length>=700)return {...yahoo,attempts};
  throw new Error(`No usable NIFTY 5-minute dataset: ${JSON.stringify(attempts)}`);
}
