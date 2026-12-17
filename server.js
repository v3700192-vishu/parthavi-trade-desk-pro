import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildNiftyDirection, backtestNiftyDirection, normalizeCandles, aggregateCandles } from "./predictionEngine.js";
import { NIFTY50_COMPONENTS, NIFTY_SECTOR_INDICES, buildMarketImpact, appendLiquidityShadowSources } from "./marketImpact.js";
import { buildFootprintRadar } from "./footprintEngine.js";
import { buildLiquidityIntelligence, recordDepthSample } from "./liquidityEngine.js";
import { nextFyersTokenExpiryAt, isFyersTokenExpired, isFyersAuthFailure } from "./fyersAuth.js";
import { nseRegularMarketOpen } from "./marketCalendar.js";
import { runOpening921Backtest } from "./opening921Backtest.js";
import { runOpeningRangeRetestBacktest } from "./openingRangeRetestBacktest.js";

const __dirname=path.dirname(fileURLToPath(import.meta.url));
const app=express();
app.disable("x-powered-by");
app.use(express.json({limit:"32kb"}));
app.use(express.static(path.join(__dirname,"public"),{etag:true,maxAge:0,setHeaders:res=>res.setHeader("Cache-Control","no-store")}));
const PORT=Number(process.env.PORT||10000);
const APP_ID=String(process.env.FYERS_APP_ID||"").trim();
const APP_SECRET=String(process.env.FYERS_APP_SECRET||"").trim();
const BASE_URL=String(process.env.APP_BASE_URL||"").trim().replace(/\/$/,"");
const REDIRECT_URI=String(process.env.FYERS_REDIRECT_URI||(BASE_URL?BASE_URL+"/api/fyers/callback":"")).trim();
const API="https://api-t1.fyers.in";
let accessToken="";
let tokenCreatedAt=0;
let tokenExpiresAt=0;
let lastError=null;
const authStates=new Map();
const cache=new Map();
const inFlightCache=new Map();
let cacheGeneration=0;
let openingHistoryCooldownUntil=0;
const optionOiSnapshots=[];
const depthHistory=[];

function noStore(res){res.set("Cache-Control","no-store, no-cache, must-revalidate");}
function authReady(){return !!(APP_ID&&APP_SECRET&&REDIRECT_URI);}
function clearFyersToken(reason=null){
  accessToken="";
  tokenCreatedAt=0;
  tokenExpiresAt=0;
  cache.clear();
  cacheGeneration += 1;
  optionOiSnapshots.length=0;
  depthHistory.length=0;
  if(reason)lastError=reason;
}
function hasActiveFyersToken(){
  if(!accessToken)return false;
  if(isFyersTokenExpired(tokenExpiresAt,Date.now())){
    clearFyersToken("FYERS_DAILY_TOKEN_EXPIRED");
    return false;
  }
  return true;
}
function requireToken(res){
  if(!authReady()){
    noStore(res);
    res.status(503).json({ok:false,error:"FYERS_SETUP_REQUIRED",message:"FYERS app credentials are not configured on Render."});
    return false;
  }
  if(!hasActiveFyersToken()){
    noStore(res);
    res.status(401).json({ok:false,error:"FYERS_RECONNECT_REQUIRED",message:"Connect FYERS and complete today's 2FA login to enable live NIFTY data."});
    return false;
  }
  return true;
}
function fyersRequestError(response,body){
  const code=Number(body?.code);
  const detail=String(body?.message||response.statusText||"FYERS request failed").slice(0,120);
  if(isFyersAuthFailure(response.status,code)){
    clearFyersToken("FYERS_AUTH_REJECTED");
    return new Error("FYERS_RECONNECT_REQUIRED: "+detail);
  }
  const error=new Error("FYERS_API_"+(body?.code||response.status)+": "+detail);
  const retryAfterMs=Number(response.headers?.get("x-retry-after-ms"));
  const retryAfterSeconds=Number(response.headers?.get("retry-after"));
  if(Number.isFinite(retryAfterMs)&&retryAfterMs>0)error.retryAfterMs=retryAfterMs;
  else if(Number.isFinite(retryAfterSeconds)&&retryAfterSeconds>0)error.retryAfterMs=retryAfterSeconds*1000;
  return error;
}
async function fyers(pathname,params={}){
  if(!hasActiveFyersToken())throw new Error("FYERS_RECONNECT_REQUIRED");
  const url=new URL(API+pathname);
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
  const response=await fetch(url,{headers:{Authorization:APP_ID+":"+accessToken,Accept:"application/json"},signal:AbortSignal.timeout(12000)});
  const body=await response.json().catch(()=>({}));
  if(!response.ok||body.s==="error"||Number(body.code)<0)throw fyersRequestError(response,body);
  return body;
}
async function fyersPost(pathname,payload){
  if(!hasActiveFyersToken())throw new Error("FYERS_RECONNECT_REQUIRED");
  const response=await fetch(API+pathname,{
    method:"POST",
    headers:{Authorization:APP_ID+":"+accessToken,Accept:"application/json","Content-Type":"application/json"},
    body:JSON.stringify(payload),
    signal:AbortSignal.timeout(12000)
  });
  const body=await response.json().catch(()=>({}));
  if(!response.ok||body.s==="error"||Number(body.code)<0)throw fyersRequestError(response,body);
  return body;
}
function pickQuote(payload,symbol){
  const row=(payload.d||[]).find(x=>x.n===symbol||x.v?.symbol===symbol);
  if(!row||row.s!=="ok")return null;
  const v=row.v||{};
  return {...v,tt:Number(v.tt||0),symbol};
}
async function cached(key,ttl,fn){
  const now=Date.now();
  const old=cache.get(key);
  if(old&&now-old.at<ttl)return old.value;
  const generation=cacheGeneration;
  const flightKey=generation+":"+key;
  const pending=inFlightCache.get(flightKey);
  if(pending)return pending;
  const request=Promise.resolve().then(fn).then(value=>{
    if(cacheGeneration===generation)cache.set(key,{at:Date.now(),value});
    return value;
  }).finally(()=>inFlightCache.delete(flightKey));
  inFlightCache.set(flightKey,request);
  return request;
}
async function getQuotes(){
  return cached("quotes",4000,async()=>{
    const symbols=["NSE:NIFTY50-INDEX","NSE:NIFTYBANK-INDEX","NSE:INDIAVIX-INDEX"];
    const data=await fyers("/data/quotes",{symbols:symbols.join(",")});
    return {
      nifty:pickQuote(data,symbols[0]),
      bank:pickQuote(data,symbols[1]),
      vix:pickQuote(data,symbols[2]),
      fetchedAt:new Date().toISOString()
    };
  });
}
async function getHistory(symbol){
  return cached("history:"+symbol,20000,async()=>{
    const now=Math.floor(Date.now()/1000);
    const rangeTo=now-300;
    const rangeFrom=now-30*86400;
    const data=await fyers("/data/history",{
      symbol,resolution:"5",date_format:"0",
      range_from:rangeFrom,range_to:rangeTo,cont_flag:"1"
    });
    if(!Array.isArray(data.candles))throw new Error("FYERS_HISTORY_RESPONSE_INVALID");
    return normalizeCandles(data.candles,now);
  });
}

const NSE_CORPORATE_RSS_URL="https://archives.nseindia.com/content/RSS/Online_announcements.xml";

async function getNifty50Quotes(){
  return cached("nifty50-quotes",30*1000,async()=>{
    try{
      const symbols=[
        ...NIFTY50_COMPONENTS.map(item=>"NSE:"+item.symbol+"-EQ"),
        ...NIFTY_SECTOR_INDICES.map(item=>"NSE:"+item.symbol)
      ];
      // FYERS Prime supports up to 1,000 symbols per POST quote request.
      const payload=await fyersPost("/data/quotes",{symbols});
      if(!Array.isArray(payload.d))throw new Error("FYERS_NIFTY50_QUOTES_RESPONSE_INVALID");
      return {ok:true,rows:payload.d,fetchedAt:new Date().toISOString()};
    }catch(error){
      return {ok:false,error:String(error.message||error).slice(0,160)};
    }
  });
}

async function getNiftyOptionChain(){
  return cached("nifty-option-chain",60*1000,async()=>{
    try{
      // Prime supports deeper strike windows; capture Greeks and retain a rolling OI snapshot series.
      const payload=await fyers("/data/options-chain-v3",{
        symbol:"NSE:NIFTY50-INDEX",strikecount:"20",greeks:"1"
      });
      if(payload.s!=="ok"||!payload.data?.optionsChain)throw new Error("FYERS_OPTION_CHAIN_RESPONSE_INVALID");
      const sampledAt=Date.now();
      const rows=payload.data.optionsChain
        .filter(x=>["CE","PE"].includes(String(x.option_type||"").toUpperCase()))
        .map(x=>({type:String(x.option_type).toUpperCase(),strike:Number(x.strike_price),oi:Number(x.oi),ltp:Number.isFinite(Number(x.ltp))?Number(x.ltp):null}))
        .filter(x=>Number.isFinite(x.strike)&&Number.isFinite(x.oi));
      const previous=optionOiSnapshots.at(-1);
      if(nseRegularMarketOpen(new Date(sampledAt))&&(!previous||sampledAt-previous.at>=55*1000)){
        optionOiSnapshots.push({at:sampledAt,rows});
        while(optionOiSnapshots.length&&sampledAt-optionOiSnapshots[0].at>45*60*1000)optionOiSnapshots.shift();
        if(optionOiSnapshots.length>50)optionOiSnapshots.splice(0,optionOiSnapshots.length-50);
      }
      return {ok:true,body:payload,fetchedAt:new Date(sampledAt).toISOString()};
    }catch(error){
      return {ok:false,error:String(error.message||error).slice(0,160)};
    }
  });
}

// NIFTY spot is an index, so use the nearest listed NIFTY FUT contract as its order-book proxy.
async function getNiftyFrontFuture(){
  return cached("nifty-front-future",5*60*1000,async()=>{
    const payload=await fyers("/data/futures-chain",{symbol:"NSE:NIFTY50-INDEX"});
    const nowSeconds=Date.now()/1000;
    const contracts=(Array.isArray(payload.data)?payload.data:[])
      .filter(x=>x?.symbol&&Number.isFinite(Number(x.expiry))&&Number(x.expiry)>nowSeconds)
      .sort((a,b)=>Number(a.expiry)-Number(b.expiry));
    const front=contracts[0];
    if(!front)throw new Error("NIFTY_FRONT_FUTURE_NOT_FOUND");
    return {symbol:String(front.symbol),expiry:Number(front.expiry),lp:Number.isFinite(Number(front.lp))?Number(front.lp):null};
  });
}

async function getNiftyFuturesOrderBook(){
  return cached("nifty-futures-order-book",10*1000,async()=>{
    try{
      const contract=await getNiftyFrontFuture();
      const payload=await fyers("/data/depth",{symbol:contract.symbol,ohlcv_flag:"1"});
      const depth=payload?.d?.[contract.symbol]||null;
      if(payload.s!=="ok"||!depth||!Array.isArray(depth.bids)||!Array.isArray(depth.ask)){
        throw new Error("FYERS_NIFTY_FUTURES_DEPTH_RESPONSE_INVALID");
      }
      const sampledAt=Date.now();
      return {ok:true,data:{...depth,symbol:contract.symbol,expiry:contract.expiry},fetchedAt:new Date(sampledAt).toISOString()};
    }catch(error){
      return {ok:false,error:String(error.message||error).slice(0,160)};
    }
  });
}

async function getNseCorporateNews(){
  return cached("nse-corporate-rss",10*60*1000,async()=>{
    try{
      const response=await fetch(NSE_CORPORATE_RSS_URL,{
        headers:{Accept:"application/rss+xml, application/xml, text/xml"},
        signal:AbortSignal.timeout(8000)
      });
      if(!response.ok)throw new Error("NSE_RSS_HTTP_"+response.status);
      const xml=await response.text();
      if(!xml.includes("<item"))throw new Error("NSE_RSS_EMPTY_OR_INVALID");
      return {ok:true,xml};
    }catch(error){
      return {ok:false,error:String(error.message||error).slice(0,160)};
    }
  });
}

async function getBacktestHistory(symbol){
  return cached("backtest-history:"+symbol,10*60*1000,async()=>{
    const now=Math.floor(Date.now()/1000);
    const rangeTo=now-300;
    let lastError=null;
    for(const days of [60,30]){
      try{
        const data=await fyers("/data/history",{
          symbol,resolution:"5",date_format:"0",
          range_from:now-days*86400,range_to:rangeTo,cont_flag:"1"
        });
        if(!Array.isArray(data.candles))throw new Error("FYERS_HISTORY_RESPONSE_INVALID");
        const candles=normalizeCandles(data.candles,now);
        if(candles.length<700)throw new Error("FYERS_BACKTEST_HISTORY_TOO_SHORT");
        const coveredCalendarDays=candles.length
          ?Math.max(1,Math.round((now-candles[0].t)/86400)):0;
        return {candles,requestedDays:days,coveredCalendarDays};
      }catch(error){
        lastError=error;
      }
    }
    throw lastError||new Error("FYERS_BACKTEST_HISTORY_UNAVAILABLE");
  });
}

function isFyersRateLimitMessage(message){
  return /FYERS_API_(?:1015|-?429)|too many requests|rate limit exceeded|FYERS_HISTORY_RATE_LIMIT_COOLDOWN/i.test(String(message||""));
}
async function getOpeningOneMinuteBacktestHistory(){
  return cached("nifty-opening-1m-100d-history",5*60*1000,async()=>{
    if(Date.now()<openingHistoryCooldownUntil){
      const waitSeconds=Math.ceil((openingHistoryCooldownUntil-Date.now())/1000);
      throw new Error("FYERS_HISTORY_RATE_LIMIT_COOLDOWN: retry in "+waitSeconds+"s");
    }
    const now=Math.floor(Date.now()/1000);
    try{
      const data=await fyers("/data/history",{
        symbol:"NSE:NIFTY50-INDEX",resolution:"1",date_format:"0",
        range_from:now-100*86400,range_to:now-60,cont_flag:"1"
      });
      if(!Array.isArray(data.candles)||!data.candles.length){
        throw new Error("FYERS_OPENING_ONE_MINUTE_HISTORY_EMPTY");
      }
      return {
        candles:data.candles,
        fetchedAt:new Date().toISOString(),
        firstTimestamp:Number(data.candles[0][0]),
        lastTimestamp:Number(data.candles.at(-1)[0])
      };
    }catch(error){
      const message=String(error.message||error);
      if(isFyersRateLimitMessage(message)&&!message.includes("FYERS_HISTORY_RATE_LIMIT_COOLDOWN")){
        const requestedWait=Number(error.retryAfterMs);
        const cooldownMs=Number.isFinite(requestedWait)&&requestedWait>0
          ?Math.min(requestedWait,60*60*1000):60*1000;
        openingHistoryCooldownUntil=Date.now()+cooldownMs;
        throw new Error("FYERS_HISTORY_RATE_LIMIT_COOLDOWN: retry in "+
          Math.ceil(cooldownMs/1000)+"s; "+message);
      }
      throw error;
    }
  });
}
function istClock(now=new Date()){
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const minute=Number(p.hour)*60+Number(p.minute);
  return {weekday:p.weekday,minute,sessionLikely:nseRegularMarketOpen(now)};
}

app.get("/api/health",(req,res)=>{noStore(res);res.json({ok:true,service:"PARTHAVI_NIFTY_DIRECTION_AI",time:new Date().toISOString()});});
app.get("/api/status",(req,res)=>{
  noStore(res);
  const fyersConnected=hasActiveFyersToken();
  res.json({
    ok:true,service:"PARTHAVI_NIFTY_DIRECTION_AI",
    fyersConfigured:authReady(),fyersConnected,
    tokenAgeMinutes:fyersConnected&&tokenCreatedAt?Math.round((Date.now()-tokenCreatedAt)/60000):null,
    tokenExpiresAt:fyersConnected?new Date(tokenExpiresAt).toISOString():null,
    reconnectRequired:authReady()&&!fyersConnected,
    tokenPolicy:"FYERS access tokens expire daily at 06:30 IST; complete a fresh 2FA login each trading day.",
    redirectConfigured:!!REDIRECT_URI,lastError
  });
});
app.get("/api/fyers/connect",(req,res)=>{
  noStore(res);
  if(!authReady())return res.status(503).send("FYERS setup required: configure FYERS_APP_ID, FYERS_APP_SECRET and FYERS_REDIRECT_URI in Render environment variables.");
  const state=crypto.randomBytes(24).toString("hex");
  authStates.set(state,Date.now()+5*60*1000);
  for(const [key,expiry] of authStates)if(expiry<Date.now())authStates.delete(key);
  const url=new URL(API+"/api/v3/generate-authcode");
  url.searchParams.set("client_id",APP_ID);
  url.searchParams.set("redirect_uri",REDIRECT_URI);
  url.searchParams.set("response_type","code");
  url.searchParams.set("state",state);
  res.redirect(url.toString());
});
app.get("/api/fyers/callback",async(req,res)=>{
  noStore(res);
  const code=String(req.query.auth_code||"");
  const state=String(req.query.state||"");
  const expiry=authStates.get(state);
  authStates.delete(state);
  if(!code||!expiry||expiry<Date.now())return res.status(400).send("FYERS login state invalid or expired. Return to the app and connect again.");
  if(!authReady())return res.status(503).send("FYERS credentials are not configured on this Render service.");
  try{
    const appIdHash=crypto.createHash("sha256").update(APP_ID+":"+APP_SECRET).digest("hex");
    const response=await fetch(API+"/api/v3/validate-authcode",{
      method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},
      body:JSON.stringify({grant_type:"authorization_code",appIdHash,code}),
      signal:AbortSignal.timeout(12000)
    });
    const body=await response.json().catch(()=>({}));
    if(!response.ok||body.s!=="ok"||!body.access_token)throw new Error(String(body.message||"FYERS token exchange failed").slice(0,160));
    accessToken=body.access_token;
    tokenCreatedAt=Date.now();
    tokenExpiresAt=nextFyersTokenExpiryAt(tokenCreatedAt);
    lastError=null;cache.clear();optionOiSnapshots.length=0;
    res.redirect("/?connected=1");
  }catch(error){
    clearFyersToken();
    lastError=String(error.message||error).slice(0,180);
    res.status(502).send("FYERS connection failed: "+lastError+". Return to the app and retry.");
  }
});
app.post("/api/fyers/disconnect",(req,res)=>{clearFyersToken();lastError=null;noStore(res);res.json({ok:true,connected:false});});

app.get("/api/prediction",async(req,res)=>{
  noStore(res);
  if(!requireToken(res))return;
  try{
    const [quotes,niftyCandles,bankCandles]=await Promise.all([
      getQuotes(),getHistory("NSE:NIFTY50-INDEX"),getHistory("NSE:NIFTYBANK-INDEX")
    ]);
    const now=Date.now();
    const clock=istClock();
    const prediction=buildNiftyDirection({
      niftyCandles,bankCandles,niftyQuote:quotes.nifty,bankQuote:quotes.bank,
      vixQuote:quotes.vix,quoteFetchedAt:quotes.fetchedAt,marketSessionLikely:clock.sessionLikely,now
    });
    const [componentSnapshot,optionSnapshot,corporateNews,orderBookSnapshot]=await Promise.all([
      getNifty50Quotes(),getNiftyOptionChain(),getNseCorporateNews(),
      clock.sessionLikely?getNiftyFuturesOrderBook():Promise.resolve({ok:false,error:"NSE_MARKET_CLOSED"})
    ]);
    // Use the exact front-month Futures contract returned by the live depth request.
    // Core NIFTY spot prediction candles remain unchanged; Futures candles are isolated
    // to the liquidity shadow engine so its volume profile uses real contract volume.
    const futuresSymbol = orderBookSnapshot.ok ? String(orderBookSnapshot.data?.symbol || "") : "";
    const futuresCandleSnapshot = clock.sessionLikely && futuresSymbol
      ? await getHistory(futuresSymbol)
          .then(candles=>({ok:true,candles}))
          .catch(error=>({ok:false,candles:[],error:String(error.message||error).slice(0,160)}))
      : {ok:false,candles:[],error:!clock.sessionLikely?"NSE_MARKET_CLOSED":"NIFTY_FUTURES_SYMBOL_UNAVAILABLE"};
    if(!hasActiveFyersToken())throw new Error("FYERS_RECONNECT_REQUIRED");
    const marketImpact=buildMarketImpact({
      componentRows:componentSnapshot.ok?componentSnapshot.rows:null,
      sectorIndexRows:componentSnapshot.ok?componentSnapshot.rows:null,
      optionChainResponse:optionSnapshot.ok?optionSnapshot.body:null,
      newsXml:corporateNews.ok?corporateNews.xml:null,
      optionOiHistory:optionOiSnapshots,
      optionChainSnapshotFetchedAt:optionSnapshot.ok?optionSnapshot.fetchedAt:null,
      orderBookResponse:orderBookSnapshot,
      orderBookSnapshotFetchedAt:orderBookSnapshot.ok?orderBookSnapshot.fetchedAt:null,
      underlyingPrice:quotes.nifty?.lp??null,
      candles:niftyCandles,
      candles15m:aggregateCandles(niftyCandles,15),
      candles30m:aggregateCandles(niftyCandles,30),
      componentSnapshotFetchedAt:componentSnapshot.ok?componentSnapshot.fetchedAt:null,
      coreDirection:prediction.direction,
      corePrediction:prediction,
      marketSessionLikely:clock.sessionLikely,
      now
    });
    marketImpact.footprint = buildFootprintRadar(marketImpact.orderBook, now, clock.sessionLikely);
    const retainedDepthHistory = recordDepthSample(depthHistory, marketImpact.orderBook, now);
    depthHistory.splice(0, depthHistory.length, ...retainedDepthHistory);
    const liquidityCandles = futuresCandleSnapshot.ok ? futuresCandleSnapshot.candles : [];
    marketImpact.liquidity = buildLiquidityIntelligence({
      candles:liquidityCandles,orderBook:marketImpact.orderBook,depthHistory,
      marketSessionLikely:clock.sessionLikely,now
    });
    marketImpact.liquidity.dataSource = {
      provider:"FYERS_API_V3",
      kind:"FRONT_MONTH_NIFTY_FUTURES_5M",
      status:futuresCandleSnapshot.ok?"LIVE":"UNAVAILABLE",
      symbol:futuresSymbol||null,
      candleCount:liquidityCandles.length,
      positiveVolumeCandles:liquidityCandles.filter(c=>Number(c.v)>0).length,
      latestCandleAt:liquidityCandles.length?new Date(Number(liquidityCandles.at(-1).t)*1000).toISOString():null,
      error:futuresCandleSnapshot.error||null
    };
    // Liquidity is visible in the audit as shadow evidence, but never changes
    // the primary weighted factors, available weight, coverage or 68% threshold.
    marketImpact.unifiedOutlook=appendLiquidityShadowSources(
      marketImpact.unifiedOutlook,marketImpact.liquidity,marketImpact.liquidity.dataSource
    );
    marketImpact.sources={
      nifty50:componentSnapshot.ok?"LIVE":"UNAVAILABLE",
      optionChain:optionSnapshot.ok?"LIVE":"UNAVAILABLE",
      orderBook:orderBookSnapshot.ok?"LIVE":"UNAVAILABLE",
      corporateNews:corporateNews.ok?"LIVE":"UNAVAILABLE"
    };
    marketImpact.sourceErrors={
      nifty50:componentSnapshot.ok?null:componentSnapshot.error,
      optionChain:optionSnapshot.ok?null:optionSnapshot.error,
      orderBook:orderBookSnapshot.ok?null:orderBookSnapshot.error,
      corporateNews:corporateNews.ok?null:corporateNews.error
    };
    res.json({
      ok:true,prediction,marketImpact,
      market:{sessionLikely:clock.sessionLikely,weekday:clock.weekday,istMinute:clock.minute},
      data:{source:"FYERS_API_V3",quoteFetchedAt:quotes.fetchedAt,niftyQuote:quotes.nifty?{price:quotes.nifty.lp,changePct:quotes.nifty.chp,timestamp:quotes.fetchedAt,exchangeTimestamp:quotes.nifty.tt}:null,
        bankQuote:quotes.bank?{price:quotes.bank.lp,changePct:quotes.bank.chp,timestamp:quotes.fetchedAt,exchangeTimestamp:quotes.bank.tt}:null,
        vix:quotes.vix?{value:quotes.vix.lp,changePct:quotes.vix.chp,timestamp:quotes.fetchedAt,exchangeTimestamp:quotes.vix.tt}:null,
        candles5m:niftyCandles.length}
    });
  }catch(error){
    lastError=String(error.message||error).slice(0,180);
    const reconnectRequired=String(error.message||error).startsWith("FYERS_RECONNECT_REQUIRED")||!hasActiveFyersToken();
    res.status(reconnectRequired?401:502).json({
      ok:false,
      error:reconnectRequired?"FYERS_RECONNECT_REQUIRED":"FYERS_DATA_UNAVAILABLE",
      message:reconnectRequired?"FYERS access token is expired or invalid. Connect FYERS and complete 2FA again.":lastError
    });
  }
});
function reportPage(report){
  const esc=value=>String(value??"—").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const pct=value=>value===null||value===undefined?"N/A":Number(value).toFixed(1)+"%";
  const horizons=report.horizonAnalysis||{};
  const horizonCards=Object.entries(horizons).map(([label,item])=>`
    <section class="panel"><h2>${esc(label)} FORECAST</h2>
      <div class="grid">
        <div class="cell"><small>Model accuracy</small><strong>${esc(pct(item.model?.accuracyPct))}</strong></div>
        <div class="cell"><small>Momentum baseline</small><strong>${esc(pct(item.momentumBaseline?.accuracyPct))}</strong></div>
        <div class="cell"><small>Legacy model</small><strong>${esc(pct(item.legacyModel?.accuracyPct))}</strong></div>
        <div class="cell"><small>Coverage / sample</small><strong>${esc(pct(item.model?.coveragePct))} · ${esc(item.sample?.holdoutWindows??0)} windows</strong></div>
        <div class="cell"><small>Selected research combination</small><strong>${esc(pct(item.indicatorDiagnostics?.selectedEnsemble?.accuracyPct))}</strong></div>
        <div class="cell"><small>Selected combination coverage</small><strong>${esc(pct(item.indicatorDiagnostics?.selectedEnsemble?.coveragePct))}</strong></div>
      </div>
      <div class="sub">Selected indicators: ${esc((item.indicatorDiagnostics?.selectedEnsemble?.selectedIndicators||[]).map(x=>x.name).join(", ")||"No stable candidate passed calibration")}</div>
      <h3>Market regime holdout</h3>
      <table><tr><th>Regime</th><th>Windows</th><th>Model</th><th>Momentum</th><th>Regime ensemble</th></tr>
      ${Object.entries(item.marketRegimes||{}).map(([name,r])=>`<tr><td>${esc(name)}</td><td>${esc(r.windows)}</td><td>${esc(pct(r.model?.accuracyPct))}</td><td>${esc(pct(r.momentum?.accuracyPct))}</td><td>${esc(pct(r.regimeEnsemble?.accuracyPct))} · ${esc(r.regimeEnsemble?.signals??0)} signals</td></tr>`).join("")||"<tr><td colspan='5'>No regime observations</td></tr>"}
      </table>
      <h3>Regime-specific ensemble · research only</h3>
      <div class="grid">
        <div class="cell"><small>Holdout accuracy</small><strong>${esc(pct(item.regimeEnsemble?.accuracyPct))}</strong></div>
        <div class="cell"><small>Signal coverage</small><strong>${esc(pct(item.regimeEnsemble?.coveragePct))}</strong></div>
        <div class="cell"><small>Signals / hits</small><strong>${esc(item.regimeEnsemble?.signals??0)} / ${esc(item.regimeEnsemble?.hits??0)}</strong></div>
        <div class="cell"><small>95% confidence interval</small><strong>${esc(item.regimeEnsemble?.accuracy95CI?.lowerPct??"N/A")}–${esc(item.regimeEnsemble?.accuracy95CI?.upperPct??"N/A")}%</strong></div>
      </div>
      <div class="sub">Regime calibration selections: ${esc(Object.entries(item.regimeEnsemble?.selectedByRegime||{}).map(([name,data])=>name+": "+(data.selectedIndicators||[]).map(x=>x.name).join(", ")).join(" · ")||"No regime had enough calibration evidence")}</div>
      <div class="sub">Separate +30 / −15 underlying-point event test · next 5M candle open · same-candle double touch counted as stop</div>
      <table><tr><th>Strategy</th><th>Signals</th><th>Target</th><th>Stop</th><th>Timeout</th><th>Gross avg pts/event</th><th>Avg MFE</th><th>Avg MAE</th></tr>
      ${Object.entries(item.barrierAnalysis?.byStrategy||{}).map(([name,x])=>`<tr><td>${esc(name)}</td><td>${esc(x.signals)}</td><td>${esc(x.targetHits)}</td><td>${esc(x.stopHits)}</td><td>${esc(x.timeExits)}</td><td>${esc(x.averageGrossUnderlyingPoints)}</td><td>${esc(x.averageMFEPoints)}</td><td>${esc(x.averageMAEPoints)}</td></tr>`).join("")||"<tr><td colspan='8'>Event test not available</td></tr>"}</table>
      <h3>Top indicators by timeframe</h3>
      ${["5M","15M","30M","1H"].map(tf=>`<div class="sub">${tf}</div><table><tr><th>Indicator</th><th>Signals</th><th>Accuracy</th><th>95% CI</th></tr>
      ${(item.indicatorDiagnostics?.blindHoldout?.byTimeframe?.[tf]||[]).slice(0,5).map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.signals)}</td><td>${esc(pct(x.accuracyPct))}</td><td>${esc(x.accuracy95CI?.lowerPct)}–${esc(x.accuracy95CI?.upperPct)}%</td></tr>`).join("")}</table>
      <div class="sub">TradingView-style advanced indicators</div><table><tr><th>Advanced indicator</th><th>Signals</th><th>Accuracy</th><th>95% CI</th></tr>
      ${(item.indicatorDiagnostics?.blindHoldout?.byTimeframe?.[tf]||[]).filter(x=>x.name.startsWith("TV · ")).sort((a,b)=>(b.accuracy95CI?.lowerPct??-1)-(a.accuracy95CI?.lowerPct??-1)).map(x=>`<tr><td>${esc(x.name.replace("TV · ",""))}</td><td>${esc(x.signals)}</td><td>${esc(pct(x.accuracyPct))}</td><td>${esc(x.accuracy95CI?.lowerPct)}–${esc(x.accuracy95CI?.upperPct)}%</td></tr>`).join("")}</table>`).join("")}
    </section>`).join("");
  const riskRewardCards=["15M","30M"].map(label=>{
    const item=report.riskRewardAnalysis?.[label];
    if(!item)return "";
    const results=item.results||{};
    const names=[
      ["Current direction model",results.directionalModel],
      ["Legacy model",results.legacyModel],
      ["Momentum baseline",results.momentumBaseline],
      ["Regime-aware logistic filter",results.regimeAwareLogisticFilter]
    ];
    const cells=names.map(([name,value])=>"<tr><td>"+esc(name)+"</td><td>"+esc(value?.signals??0)+"</td><td>"+esc(pct(value?.coveragePct))+"</td><td>"+esc(pct(value?.targetBeforeStopPct))+"</td><td>"+esc(value?.wins??0)+" / "+esc(value?.stopLosses??0)+" / "+esc(value?.ambiguous??0)+"</td><td>"+esc(value?.timeouts??0)+"</td><td>"+esc(value?.netPoints??0)+"</td><td>"+esc(value?.avgNetPoints??"N/A")+"</td><td>"+esc(value?.profitFactor??"N/A")+"</td></tr>").join("");
    const regimes=Object.entries(item.marketRegimes||{}).map(([name,value])=>"<tr><td>"+esc(name)+"</td><td>"+esc(value.windows)+"</td><td>"+esc(value.directionalModel?.signals??0)+"</td><td>"+esc(pct(value.directionalModel?.targetBeforeStopPct))+"</td><td>"+esc(value.regimeAwareLogisticFilter?.signals??0)+"</td><td>"+esc(pct(value.regimeAwareLogisticFilter?.targetBeforeStopPct))+"</td></tr>").join("");
    const reliability=Object.entries(item.probabilityDiagnostics?.reliability||{}).map(([bin,value])=>"<tr><td>"+esc(bin)+"</td><td>"+esc(value.samples)+"</td><td>"+esc(value.meanPredictedPct)+"%</td><td>"+esc(value.observedWinPct)+"%</td></tr>").join("");
    return "<section class='panel'><h2>"+esc(label)+" · FIXED 1:2 RISK / REWARD PATH TEST</h2>"+
      "<div class='grid'>"+
      "<div class='cell'><small>Training samples · calibration only</small><strong>"+esc(item.logisticModel?.globalTrainingSamples??0)+"</strong></div>"+
      "<div class='cell'><small>Blind holdout windows</small><strong>"+esc(item.sample?.holdoutWindows??0)+"</strong></div>"+
      "<div class='cell'><small>Logistic filter status</small><strong>"+esc(item.logisticModel?.status??"NOT RUN")+"</strong></div>"+
      "<div class='cell'><small>Filter threshold</small><strong>"+esc(item.logisticModel?.probabilityThresholdPct??55)+"%</strong></div></div>"+
      "<div class='sub'>Entry at signal-candle close · +"+esc(item.targetPoints)+" target / −"+esc(item.stopPoints)+" stop · "+esc(item.horizonMinutes)+"-minute maximum hold</div>"+
      "<table><tr><th>Model</th><th>Signals</th><th>Coverage</th><th>Target before SL</th><th>Win / SL / ambiguous</th><th>Timeouts</th><th>Net pts</th><th>Avg pts</th><th>PF</th></tr>"+cells+"</table>"+
      "<h3>Market-regime results</h3><table><tr><th>Regime</th><th>Windows</th><th>Direction signals</th><th>Direction T-before-SL</th><th>Logistic signals</th><th>Logistic T-before-SL</th></tr>"+(regimes||"<tr><td colspan='6'>No regime observations</td></tr>")+"</table>"+
      "<h3>Probability calibration check</h3><div class='sub'>Brier: "+esc(item.probabilityDiagnostics?.brierScore??"N/A")+" · Log loss: "+esc(item.probabilityDiagnostics?.logLoss??"N/A")+" · scored probability outcomes: "+esc(item.probabilityDiagnostics?.samples??0)+"</div>"+
      "<table><tr><th>Predicted band</th><th>Samples</th><th>Mean predicted</th><th>Observed target-before-SL</th></tr>"+(reliability||"<tr><td colspan='4'>Insufficient resolved outcomes</td></tr>")+"</table>"+
      "<p class='note'>The filter is trained only on the first 70% calibration window; the final 30% is untouched. Regime models are used only when their calibration sample is sufficient, otherwise the global logistic model is used. A target/SL touch in the same candle is counted stop-first. Timeout exits use the horizon close. Gross underlying-index points exclude brokerage, spread, slippage, taxes and option-premium movement.</p></section>";
  }).join("");
  const top=item=>item?.accuracy95CI?`${item.accuracy95CI.lowerPct}% – ${item.accuracy95CI.upperPct}%`:"N/A";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>PARTHAVI NIFTY Blind Test</title>
  <style>
  *{box-sizing:border-box}body{margin:0;padding:22px 14px;background:#090609;color:#fff;font-family:Arial,sans-serif}
  main{max-width:760px;margin:0 auto;border:1px solid #6c4d27;border-radius:20px;padding:22px;background:linear-gradient(145deg,#2b1119,#150a0e)}
  h1{font-size:25px;margin:4px 0 8px;color:#ffdf68}h2{font-size:16px;color:#ffdf68;margin:0 0 12px}h3{font-size:12px;color:#f1dca2;margin:18px 0 8px}
  .sub,.note{color:#c9b7be;font-size:12px;line-height:1.55}.hero{text-align:center;padding:18px 0}.hero b{display:block;font-size:46px;color:#ffe06a}.hero span{font-size:10px;color:#d7c5cb;letter-spacing:.12em}
  .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.cell{padding:13px;border:1px solid #584021;border-radius:12px;background:#160b10}.cell small{display:block;color:#c8b6bd;font-size:10px}.cell strong{display:block;margin-top:6px;color:#ffedb0;font-size:16px;overflow-wrap:anywhere}
  .panel{border-top:1px solid #584021;margin-top:18px;padding-top:18px}table{width:100%;border-collapse:collapse;font-size:11px;margin:5px 0 12px}td,th{text-align:left;padding:7px 4px;border-bottom:1px solid #49323a}th{color:#f2d97e}td{color:#e1d4d8}
  .baseline{display:flex;justify-content:space-between;padding:15px 0;border-top:1px solid #584021;margin-top:15px;gap:10px}.baseline strong{color:#ffdf68}
  a{display:block;text-decoration:none;text-align:center;border-radius:12px;padding:14px;margin-top:18px;background:#f2d04a;color:#210d10;font-weight:bold}
  @media(max-width:420px){main{padding:16px}.grid{gap:7px}.hero b{font-size:38px}table{font-size:10px}td,th{padding:6px 2px}}
  </style><main><div class="sub">PARTHAVI MARKET INTELLIGENCE · HISTORICAL VALIDATION</div>
  <h1>NIFTY Blind Test Report</h1><div class="sub">Chronological 70/30 calibration and untouched holdout · 15M / 30M close direction · ${esc(report.dataSource||"historical 5-minute candles")} · ${esc(report.sourceWindowDays??report.sourceWindow??"—")} day history</div>
  <div class="hero"><span>15M MODEL BLIND ACCURACY</span><b>${esc(pct(report.model?.accuracyPct))}</b><div class="sub">${esc(report.model?.signals??0)} scored signals · ${esc(report.sample?.eligibleWindows??0)} eligible windows · ${esc(report.sample?.holdoutTradingDays??0)} holdout sessions</div></div>
  <div class="grid">
   <div class="cell"><small>Correct signals</small><strong>${esc(report.model?.hits??0)}</strong></div>
   <div class="cell"><small>Wrong signals</small><strong>${esc(report.model?.misses??0)}</strong></div>
   <div class="cell"><small>Signal coverage</small><strong>${esc(pct(report.model?.coveragePct))}</strong></div>
   <div class="cell"><small>95% confidence interval</small><strong>${esc(top(report.model))}</strong></div>
   <div class="cell"><small>Bullish accuracy</small><strong>${esc(pct(report.horizonAnalysis?.["15M"]?.bullish?.accuracyPct))}</strong></div>
   <div class="cell"><small>Bearish accuracy</small><strong>${esc(pct(report.horizonAnalysis?.["15M"]?.bearish?.accuracyPct))}</strong></div>
  </div>
  <div class="baseline"><span>15M momentum baseline</span><strong>${esc(pct(report.momentumBaseline?.accuracyPct))} · ${esc(report.momentumBaseline?.signals??0)} signals</strong></div>
  <div class="baseline"><span>15M legacy model</span><strong>${esc(pct(report.legacyModel?.accuracyPct))} · ${esc(report.legacyModel?.signals??0)} signals</strong></div>
  ${horizonCards}
  ${riskRewardCards}
  <p class="note">Source bars: ${esc(report.sample?.sourceBars??0)} · Calibration bars: ${esc(report.sample?.calibrationBars??0)} · Holdout bars: ${esc(report.sample?.holdoutBars??0)}. A market-regime or indicator result is useful only when its signal count and uncertainty are considered.</p>
  <p class="note">This is a historical close-to-close direction test, not an intrabar stop-loss/target hit-rate, calibrated win probability or profit guarantee. Research combinations do not change live model weights.</p>
  <a href="/">RETURN TO NIFTY DASHBOARD</a></main></html>`;
}
function connectRequiredPage(){
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect FYERS</title>
  <body style="margin:0;padding:24px;background:#0b070a;color:#fff;font:16px Arial;text-align:center"><h2 style="color:#ffe16c">FYERS connection required</h2><p>Connect FYERS first. After login, open the blind test link again.</p><a style="display:inline-block;padding:14px 20px;border-radius:12px;background:#f1d04c;color:#211014;text-decoration:none;font-weight:bold" href="/api/fyers/connect">CONNECT FYERS</a><p><a style="color:#ffe16c" href="/">Return to dashboard</a></p></body></html>`;
}
function errorPage(message){
  const safe=String(message||"Backtest unavailable").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;padding:24px;background:#0b070a;color:#fff;font:15px Arial"><h2 style="color:#ffdf68">Blind test could not finish</h2><p>${safe}</p><a style="color:#ffdf68" href="/">Return to dashboard</a></body></html>`;
}
app.get("/api/backtest",async(req,res)=>{
  noStore(res);
  const browserView=req.accepts(["html","json"])==="html";
  if(!hasActiveFyersToken()){
    if(browserView)return res.status(401).type("html").send(connectRequiredPage());
    return requireToken(res);
  }
  try{
    const [niftyHistory,bankHistory]=await Promise.all([getBacktestHistory("NSE:NIFTY50-INDEX"),getBacktestHistory("NSE:NIFTYBANK-INDEX")]);
    const report=backtestNiftyDirection({niftyCandles:niftyHistory.candles,bankCandles:bankHistory.candles});
    report.dataSource="FYERS API v3 historical 5-minute candles";
    report.sourceWindowDays=niftyHistory.coveredCalendarDays;
    report.requestedHistoryDays=niftyHistory.requestedDays;
    report.bankHistoryDays=bankHistory.coveredCalendarDays;
    console.log("[NIFTY_BLIND_BACKTEST]",JSON.stringify(report));
    if(browserView)return res.type("html").send(reportPage(report));
    return res.type("application/json").json({ok:true,report});
  }catch(error){
    lastError=String(error.message||error).slice(0,180);
    console.log("[NIFTY_BLIND_BACKTEST_ERROR]",lastError);
    const reconnectRequired=String(error.message||error).startsWith("FYERS_RECONNECT_REQUIRED")||!hasActiveFyersToken();
    if(browserView&&reconnectRequired)return res.status(401).type("html").send(connectRequiredPage());
    if(browserView)return res.status(502).type("html").send(errorPage(lastError));
    return res.status(reconnectRequired?401:502).type("application/json").json({
      ok:false,
      error:reconnectRequired?"FYERS_RECONNECT_REQUIRED":"FYERS_BACKTEST_UNAVAILABLE",
      message:reconnectRequired?"FYERS access token is expired or invalid. Connect FYERS and complete 2FA again.":lastError
    });
  }
});

function opening921Page(report) {
  const pct = value => value == null ? "N/A" : Number(value).toFixed(1) + "%";
  const points = value => value == null ? "—" : Number(value).toFixed(2);
  const escHtml = value => String(value ?? "—").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
  const rows = (report.sessions || []).map(item => {
    const direction = item.direction === "DOJI" ? "NO TRADE" : item.direction;
    return "<tr><td>" + escHtml(item.date) + "</td><td>" + escHtml(direction) +
      "</td><td>" + escHtml(item.entryPrice ?? "—") + "</td><td>" +
      escHtml(item.finalPrice ?? "—") + "</td><td>" + escHtml(item.outcome) +
      "</td><td>" + points(item.directionalPoints) + "</td><td>" +
      points(item.favorableExcursionPoints) + "</td><td>" +
      points(item.adverseExcursionPoints) + "</td></tr>";
  }).join("");
  const complete = report.sampleComplete;
  return "<!doctype html><html lang='en'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>" +
    "<title>PARTHAVI 9:21 to 10:00 Direction Test</title><style>" +
    "body{margin:0;padding:18px;background:#0b080b;color:#f5edf0;font:14px Arial}main{max-width:1000px;margin:auto;padding:20px;border:1px solid #73542b;border-radius:16px;background:#1b0d13}" +
    "h1,h2{color:#ffdf70}h1{font-size:23px}.muted{color:#cbbbc1;line-height:1.5}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.cell{padding:12px;border:1px solid #60472c;border-radius:10px}.cell small{display:block;color:#cbbbc1}.cell strong{display:block;color:#ffe9a6;font-size:22px;margin-top:6px}" +
    "table{width:100%;border-collapse:collapse;font-size:12px;margin-top:12px}td,th{text-align:left;padding:8px 5px;border-bottom:1px solid #543a42}th{color:#ffdf70}a{color:#ffdf70}@media(max-width:500px){main{padding:13px}table{font-size:10px}td,th{padding:6px 2px}}" +
    "</style><main><div class='muted'>PARTHAVI · HISTORICAL RESEARCH ONLY</div><h1>9:21 Opening Direction · 10:00 Follow-through</h1>" +
    "<p class='muted'>Sample: " + escHtml(report.testedSessions) + " / " + escHtml(report.requestedSessions) +
    " complete sessions · " + escHtml(report.firstSession) + " to " + escHtml(report.lastSession) + "</p>" +
    "<h2>" + (complete ? "60-session test complete" : "Insufficient complete sessions") + "</h2>" +
    "<div class='grid'><div class='cell'><small>Same direction at 10:00</small><strong>" + report.totals.sameDirectionAt1000 +
    " / " + report.totals.signals + "</strong></div><div class='cell'><small>Directional accuracy · unchanged excluded</small><strong>" +
    pct(report.totals.directionalAccuracyPct) + "</strong></div><div class='cell'><small>Opposite / Unchanged at 10:00</small><strong>" +
    report.totals.oppositeDirectionAt1000 + " / " + report.totals.unchangedAt1000 + "</strong></div><div class='cell'><small>Average direction-adjusted points</small><strong>" +
    points(report.totals.averageDirectionalPoints) + "</strong></div><div class='cell'><small>Average favorable excursion (MFE)</small><strong>" +
    points(report.totals.averageFavorableExcursionPoints) + "</strong></div><div class='cell'><small>Average adverse excursion (MAE)</small><strong>" +
    points(report.totals.averageAdverseExcursionPoints) + "</strong></div></div>" +
    "<p class='muted'>Signal: 09:20–09:21 candle. Entry: 09:21 candle open. Main result compares the 10:00 close (09:59 candle close) with entry in the signal direction. Stop loss and target are not used. MFE/MAE are range statistics only, not exits. NIFTY underlying index points; option premium, fees, spread and slippage are excluded.</p>" +
    "<h2>Session-by-session results</h2><div style='overflow-x:auto'><table><tr><th>Date</th><th>Direction</th><th>Entry</th><th>10:00 Close</th><th>Result</th><th>Dir. Pts</th><th>MFE</th><th>MAE</th></tr>" + rows +
    "</table></div><p><a href='/'>Return to NIFTY dashboard</a></p></main></html>";
}

app.get("/api/opening-921-backtest", async (req, res) => {
  noStore(res);
  const browserView = req.accepts(["html", "json"]) === "html";
  if (!hasActiveFyersToken()) {
    if (browserView) {
      if (authReady()) return res.status(401).type("html").send(connectRequiredPage());
      return res.status(503).type("html").send(errorPage("FYERS app credentials are not configured on this Render service."));
    }
    return requireToken(res);
  }
  try {
    const history = await getOpeningOneMinuteBacktestHistory();
    const report = runOpening921Backtest({
      candles: history.candles,
      requestedSessions: 60,
      requestedCalendarDays: 100
    });
    report.fetchedAt = history.fetchedAt;
    report.rawOneMinuteBars = history.candles.length;
    report.sourceFirstTimestamp = Number.isFinite(history.firstTimestamp)
      ? new Date(history.firstTimestamp * 1000).toISOString() : null;
    report.sourceLastTimestamp = Number.isFinite(history.lastTimestamp)
      ? new Date(history.lastTimestamp * 1000).toISOString() : null;
    console.log("[OPENING_921_BACKTEST]", JSON.stringify(report));
    if (browserView) return res.type("html").send(opening921Page(report));
    return res.json({ ok: true, report });
  } catch (error) {
    const message = String(error.message || error).slice(0, 180);
    console.log("[OPENING_921_BACKTEST_ERROR]", message);
    const reconnectRequired = message.startsWith("FYERS_RECONNECT_REQUIRED") || !hasActiveFyersToken();
    const rateLimited = isFyersRateLimitMessage(message);
    if (browserView && reconnectRequired) {
      return res.status(401).type("html").send(connectRequiredPage());
    }
    if (browserView) {
      return res.status(rateLimited ? 429 : 502).type("html").send(errorPage(message));
    }
    return res.status(reconnectRequired ? 401 : rateLimited ? 429 : 502).json({
      ok: false,
      error: reconnectRequired ? "FYERS_RECONNECT_REQUIRED" : "OPENING_921_BACKTEST_UNAVAILABLE",
      message: reconnectRequired
        ? "FYERS access token is expired or invalid. Connect FYERS and complete today's 2FA login again."
        : message
    });
  }
});


app.get("/api/orb-retest-backtest", async (req, res) => {
  noStore(res);
  if (!hasActiveFyersToken()) return requireToken(res);
  try {
    const history = await getOpeningOneMinuteBacktestHistory();
    const report = runOpeningRangeRetestBacktest({
      candles: history.candles,
      requestedSessions: 60,
      requestedCalendarDays: 100
    });
    report.fetchedAt = history.fetchedAt;
    report.rawOneMinuteBars = history.candles.length;
    report.sourceFirstTimestamp = Number.isFinite(history.firstTimestamp)
      ? new Date(history.firstTimestamp * 1000).toISOString() : null;
    report.sourceLastTimestamp = Number.isFinite(history.lastTimestamp)
      ? new Date(history.lastTimestamp * 1000).toISOString() : null;
    console.log("[ORB_RETEST_BACKTEST]", JSON.stringify(report));
    return res.json({ ok: true, report });
  } catch (error) {
    const message = String(error.message || error).slice(0, 180);
    console.log("[ORB_RETEST_BACKTEST_ERROR]", message);
    const reconnectRequired = message.startsWith("FYERS_RECONNECT_REQUIRED") || !hasActiveFyersToken();
    const rateLimited = isFyersRateLimitMessage(message);
    return res.status(reconnectRequired ? 401 : rateLimited ? 429 : 502).json({
      ok: false,
      error: reconnectRequired ? "FYERS_RECONNECT_REQUIRED" : "ORB_RETEST_BACKTEST_UNAVAILABLE",
      message: reconnectRequired
        ? "FYERS access token is expired or invalid. Connect FYERS and complete today's 2FA login again."
        : message
    });
  }
});

app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,"0.0.0.0",()=>console.log("PARTHAVI NIFTY DIRECTION AI listening on "+PORT));
