import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildNiftyDirection, backtestNiftyDirection, normalizeCandles } from "./predictionEngine.js";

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
let lastError=null;
const authStates=new Map();
const cache=new Map();

function noStore(res){res.set("Cache-Control","no-store, no-cache, must-revalidate");}
function authReady(){return !!(APP_ID&&APP_SECRET&&REDIRECT_URI);}
function requireToken(res){
  if(!accessToken){noStore(res);res.status(401).json({ok:false,error:"FYERS_NOT_CONNECTED",message:"Connect your FYERS non-trading app to enable live NIFTY data."});return false;}
  return true;
}
async function fyers(pathname,params={}) {
  if(!accessToken)throw new Error("FYERS_NOT_CONNECTED");
  const url=new URL(API+pathname);
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
  const response=await fetch(url,{headers:{Authorization:APP_ID+":"+accessToken,Accept:"application/json"},signal:AbortSignal.timeout(12000)});
  const body=await response.json().catch(()=>({}));
  if(!response.ok||body.s==="error"||body.code<0)throw new Error("FYERS_API_"+(body.code||response.status)+": "+String(body.message||response.statusText).slice(0,120));
  return body;
}
function pickQuote(payload,symbol){
  const row=(payload.d||[]).find(x=>x.n===symbol||x.v?.symbol===symbol);
  if(!row||row.s!=="ok")return null;
  const v=row.v||{};
  return {...v,tt:Number(v.tt||0),symbol};
}
async function cached(key,ttl,fn){
  const old=cache.get(key);
  if(old&&Date.now()-old.at<ttl)return old.value;
  const value=await fn();
  cache.set(key,{at:Date.now(),value});
  return value;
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
function istClock(){
  const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const minute=Number(p.hour)*60+Number(p.minute);
  return {weekday:p.weekday,minute,sessionLikely:["Mon","Tue","Wed","Thu","Fri"].includes(p.weekday)&&minute>=555&&minute<930};
}

app.get("/api/health",(req,res)=>{noStore(res);res.json({ok:true,service:"PARTHAVI_NIFTY_DIRECTION_AI",time:new Date().toISOString()});});
app.get("/api/status",(req,res)=>{
  noStore(res);
  res.json({
    ok:true,service:"PARTHAVI_NIFTY_DIRECTION_AI",
    fyersConfigured:authReady(),fyersConnected:!!accessToken,
    tokenAgeMinutes:tokenCreatedAt?Math.round((Date.now()-tokenCreatedAt)/60000):null,
    tokenPolicy:"FYERS access token expires daily; reconnect after expiry.",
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
    lastError=null;cache.clear();
    res.redirect("/?connected=1");
  }catch(error){
    accessToken="";tokenCreatedAt=0;lastError=String(error.message||error).slice(0,180);
    res.status(502).send("FYERS connection failed: "+lastError+". Return to the app and retry.");
  }
});
app.post("/api/fyers/disconnect",(req,res)=>{accessToken="";tokenCreatedAt=0;cache.clear();noStore(res);res.json({ok:true,connected:false});});

app.get("/api/prediction",async(req,res)=>{
  noStore(res);
  if(!requireToken(res))return;
  try{
    const [quotes,niftyCandles,bankCandles]=await Promise.all([
      getQuotes(),getHistory("NSE:NIFTY50-INDEX"),getHistory("NSE:NIFTYBANK-INDEX")
    ]);
    const prediction=buildNiftyDirection({
      niftyCandles,bankCandles,niftyQuote:quotes.nifty,bankQuote:quotes.bank,
      vixQuote:quotes.vix,now:Date.now()
    });
    const clock=istClock();
    res.json({
      ok:true,prediction,
      market:{sessionLikely:clock.sessionLikely,weekday:clock.weekday,istMinute:clock.minute},
      data:{source:"FYERS_API_V3",niftyQuote:quotes.nifty?{price:quotes.nifty.lp,changePct:quotes.nifty.chp,timestamp:quotes.nifty.tt}:null,
        bankQuote:quotes.bank?{price:quotes.bank.lp,changePct:quotes.bank.chp,timestamp:quotes.bank.tt}:null,
        vix:quotes.vix?{value:quotes.vix.lp,changePct:quotes.vix.chp,timestamp:quotes.vix.tt}:null,
        candles5m:niftyCandles.length}
    });
  }catch(error){
    lastError=String(error.message||error).slice(0,180);
    res.status(502).json({ok:false,error:"FYERS_DATA_UNAVAILABLE",message:lastError});
  }
});
app.get("/api/backtest",async(req,res)=>{
  noStore(res);
  if(!requireToken(res))return;
  try{
    const [niftyCandles,bankCandles]=await Promise.all([getHistory("NSE:NIFTY50-INDEX"),getHistory("NSE:NIFTYBANK-INDEX")]);
    const report=backtestNiftyDirection({niftyCandles,bankCandles});
    console.log("[NIFTY_BLIND_BACKTEST]",JSON.stringify(report));
    res.json({ok:true,report});
  }catch(error){lastError=String(error.message||error).slice(0,180);console.log("[NIFTY_BLIND_BACKTEST_ERROR]",lastError);res.status(502).json({ok:false,error:"FYERS_BACKTEST_UNAVAILABLE",message:lastError});}
});
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,"0.0.0.0",()=>console.log("PARTHAVI NIFTY DIRECTION AI listening on "+PORT));
