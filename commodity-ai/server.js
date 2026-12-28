'use strict';

const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const FyersAPI = require('fyers-api-v3').fyersModel;
const DataSocket = require('fyers-api-v3').fyersDataSocket;
const { analyse } = require('./src/engine');
const { getIntelligence } = require('./src/intelligence');

const app = express();
const PORT = Number(process.env.PORT || 10000);
const MASTER_URL = 'https://public.fyers.in/sym_details/MCX_COM_sym_master.json';
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.use(express.static(path.join(__dirname, 'public')));

const runtime = {
  token: null, api: null, socket: null, socketConnected: false,
  lastTickAt: null, lastError: null, universe: [], ticks: {},
  pendingStates: new Map()
};

function envReady() {
  return Boolean(process.env.FYERS_APP_ID && process.env.FYERS_SECRET_KEY && process.env.FYERS_REDIRECT_URI);
}
function safeError(error) {
  const message = error && error.message ? String(error.message) : 'Unknown provider error';
  return message.replace(/eyJ[a-zA-Z0-9._-]{20,}/g, '[redacted]').slice(0, 220);
}
function makeFyers() {
  fs.mkdirSync('/tmp/parthavi-commodity-ai', {recursive:true});
  const client = new FyersAPI({ path:'/tmp/parthavi-commodity-ai', enableLogging:false });
  client.setAppId(process.env.FYERS_APP_ID);
  client.setRedirectUrl(process.env.FYERS_REDIRECT_URI);
  if (runtime.token) client.setAccessToken(runtime.token);
  return client;
}
function expiryMillis(row) {
  const value = row.expiryDate ?? row.expiry ?? row.expiry_date ?? row.expiry_timestamp ?? null;
  if (value === null || value === undefined || value === '') return Number.MAX_SAFE_INTEGER;
  const n = Number(value);
  if (Number.isFinite(n) && n > 1000000000) return n > 100000000000 ? n : n * 1000;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

async function loadUniverse() {
  const response = await fetch(MASTER_URL, { headers:{'User-Agent':'PARTHAVI-Commodity-AI'} });
  if (!response.ok) throw new Error('MCX Symbol Master HTTP ' + response.status);
  const master = await response.json();
  const rows = Object.entries(master).map(([symbol, data]) => ({ symbol, data:data || {} }));
  const wanted = [
    {id:'GOLD',name:'Gold',pattern:/(^|:)GOLD(?!M)/i},
    {id:'SILVER',name:'Silver',pattern:/(^|:)SILVER(?!M)/i},
    {id:'CRUDEOIL',name:'Crude Oil',pattern:/(^|:)CRUDEOIL(?!M)/i}
  ];
  runtime.universe = wanted.map((item) => {
    const list = rows.filter((row) => item.pattern.test(row.symbol))
      .filter((row) => /FUT/i.test(row.symbol))
      .filter((row) => !/(CE|PE|OPT)$/i.test(row.symbol))
      .filter((row) => row.data.tradeStatus === undefined || String(row.data.tradeStatus) === '1')
      .filter((row) => expiryMillis(row.data) >= Date.now())
      .sort((a,b) => expiryMillis(a.data) - expiryMillis(b.data));
    const chosen = list[0];
    if (!chosen) return {id:item.id,name:item.name,available:false,symbol:null,expiry:null,lotSize:null,tickSize:null};
    const d = chosen.data, exp = expiryMillis(d);
    return {
      id:item.id,name:item.name,available:true,symbol:chosen.symbol,
      expiry:exp === Number.MAX_SAFE_INTEGER ? null : new Date(exp).toISOString(),
      lotSize:d.minLotSize || null,tickSize:d.tickSize || null
    };
  });
  return runtime.universe;
}
function connectDataSocket() {
  if (!runtime.token || !process.env.FYERS_APP_ID) return;
  try {
    if (runtime.socket && typeof runtime.socket.close === 'function') {
      try { runtime.socket.close(); } catch (_) {}
    }
    const socket = DataSocket.getInstance(process.env.FYERS_APP_ID + ':' + runtime.token, '/tmp/parthavi-commodity-ai');
    runtime.socket = socket;
    socket.on('connect', () => {
      runtime.socketConnected = true; runtime.lastError = null;
      const symbols = runtime.universe.filter((x) => x.available).map((x) => x.symbol);
      if (symbols.length) socket.subscribe(symbols);
    });
    socket.on('message', (message) => {
      runtime.lastTickAt = new Date().toISOString();
      const messages = Array.isArray(message) ? message : [message];
      for (const item of messages) {
        if (!item || typeof item !== 'object') continue;
        const symbol = item.symbol || item.n || item.ticker || item.name;
        if (symbol) runtime.ticks[symbol] = {...item,receivedAt:runtime.lastTickAt};
      }
    });
    socket.on('error', (error) => { runtime.lastError = safeError(error); });
    socket.on('close', () => { runtime.socketConnected = false; });
    socket.connect();
    if (typeof socket.autoreconnect === 'function') socket.autoreconnect();
  } catch (error) {
    runtime.socketConnected = false; runtime.lastError = safeError(error);
  }
}
function statusPayload() {
  return {
    service:'PARTHAVI COMMODITY AI', serviceState:'ONLINE',
    fyersConfigured:envReady(), fyersConnected:Boolean(runtime.token),
    marketDataConnected:runtime.socketConnected,lastTickAt:runtime.lastTickAt,
    lastError:runtime.lastError, tokenMode:'daily-2FA-login',
    commodities:runtime.universe,
    sources:{
      fyersLive:!envReady()?'CREDENTIALS_REQUIRED':(runtime.socketConnected?'CONNECTED':(runtime.token?'CONNECTING':'LOGIN_REQUIRED')),
      mcxSymbolMaster:runtime.universe.length?'LOADED':'NOT_LOADED',
      technicalAnalysis:runtime.token?'READY_FOR_MARKET_DATA':'WAITING_FOR_FYERS',
      derivativesOI:'NOT_CONNECTED',internationalMarkets:'NOT_CONNECTED',
      currencyAndRates:'NOT_CONNECTED',globalNews:'NOT_CONNECTED',
      inventoryAndSupply:'NOT_CONNECTED',calibratedBacktest:'PENDING'
    }
  };
}

app.get('/api/health',(req,res)=>res.json({ok:true,service:'parthavi-commodity-ai',timestamp:new Date().toISOString()}));
app.get('/api/status',(req,res)=>res.json(statusPayload()));
app.get('/api/universe',async(req,res)=>{
  try { if (!runtime.universe.length) await loadUniverse(); res.json({ok:true,instruments:runtime.universe}); }
  catch(error) { res.status(502).json({ok:false,message:safeError(error),instruments:runtime.universe}); }
});
app.get('/api/fyers/login',(req,res)=>{
  if (!envReady()) return res.status(503).send('FYERS setup incomplete. Add FYERS_APP_ID, FYERS_SECRET_KEY and FYERS_REDIRECT_URI in Render Environment.');
  try {
    const state=crypto.randomBytes(24).toString('hex');
    runtime.pendingStates.set(state,Date.now()+10*60*1000);
    const authUrl=new URL(makeFyers().generateAuthCode());
    authUrl.searchParams.set('state',state);
    res.redirect(authUrl.toString());
  } catch(error) { runtime.lastError=safeError(error); res.status(500).send('Unable to start FYERS login. Check the API app and redirect URI settings.'); }
});
app.get('/api/fyers/callback',async(req,res)=>{
  const state=String(req.query.state||''), expiry=runtime.pendingStates.get(state);
  runtime.pendingStates.delete(state);
  if (!state || !expiry || expiry<Date.now()) return res.status(400).send('FYERS login state invalid or expired. Return to the dashboard and press Connect FYERS again.');
  const authCode=String(req.query.auth_code||'');
  if (!authCode) return res.status(400).send('FYERS did not return an auth_code. Please retry login.');
  try {
    const result=await makeFyers().generate_access_token({secret_key:process.env.FYERS_SECRET_KEY,auth_code:authCode});
    const token=result && (result.access_token || (result.data && result.data.access_token));
    if (!token) { runtime.lastError='FYERS token exchange returned no access token'; return res.status(502).send('FYERS did not return an access token. Check API app configuration and retry.'); }
    runtime.token=token; runtime.api=makeFyers();
    try { await loadUniverse(); } catch(error) { runtime.lastError=safeError(error); }
    connectDataSocket();
    res.redirect('/?fyers=connected');
  } catch(error) { runtime.lastError=safeError(error); res.status(502).send('FYERS authentication failed. Retry the daily login and 2FA.'); }
});
app.get('/api/quotes',async(req,res)=>{
  if (!runtime.token || !runtime.api) return res.status(401).json({ok:false,live:false,quotes:[],message:'Connect FYERS with today’s 2FA login first.'});
  try {
    const symbols=runtime.universe.filter((x)=>x.available).map((x)=>x.symbol);
    if (!symbols.length) await loadUniverse();
    const activeSymbols=runtime.universe.filter((x)=>x.available).map((x)=>x.symbol);
    const result=activeSymbols.length ? await runtime.api.getQuotes(activeSymbols) : {d:[]};
    res.json({ok:true,live:runtime.socketConnected,quotes:Array.isArray(result.d)?result.d:[],lastTickAt:runtime.lastTickAt,updatedAt:new Date().toISOString()});
  } catch(error) {
    runtime.lastError=safeError(error);
    res.status(502).json({ok:false,live:runtime.socketConnected,quotes:[],message:safeError(error)});
  }
});
app.get('/api/intelligence/:id',async(req,res)=>{
  const id=String(req.params.id).toUpperCase();
  if (!['GOLD','SILVER','CRUDEOIL'].includes(id)) return res.status(404).json({ok:false,message:'Unsupported commodity.'});
  try {
    const intelligence=await getIntelligence(id);
    res.json({ok:true,intelligence});
  } catch(error) {
    res.status(502).json({ok:false,message:'News/global intelligence unavailable: '+safeError(error)});
  }
});
app.get('/api/depth/:id',async(req,res)=>{
  if (!runtime.token || !runtime.api) return res.status(401).json({ok:false,message:'Connect FYERS first.'});
  const instrument=runtime.universe.find((x)=>x.id===String(req.params.id).toUpperCase());
  if (!instrument || !instrument.available) return res.status(404).json({ok:false,message:'Active contract not found.'});
  try {
    const result=await runtime.api.getMarketDepth({symbol:[instrument.symbol],ohlcv_flag:1});
    res.json({ok:true,symbol:instrument.symbol,depth:result.d||result});
  } catch(error) {
    runtime.lastError=safeError(error);
    res.status(502).json({ok:false,message:safeError(error)});
  }
});
app.get('/api/analyze/:id',async(req,res)=>{
  if (!runtime.token || !runtime.api) return res.status(401).json({ok:false,decision:'WAIT',message:'Connect FYERS with today’s 2FA login before analysis.'});
  const instrument=runtime.universe.find((x)=>x.id===String(req.params.id).toUpperCase());
  if (!instrument || !instrument.available) return res.status(404).json({ok:false,decision:'WAIT',message:'No active MCX futures contract was found in the latest FYERS Symbol Master.'});
  try {
    const now=Math.floor(Date.now()/1000),from=now-30*24*60*60;
    const intervals=['5','15','30','60'];
    const history=await Promise.all(intervals.map(async(resolution)=>{
      const result=await runtime.api.getHistory({
        symbol:instrument.symbol,resolution,date_format:'0',
        range_from:String(from),range_to:String(now),cont_flag:'1'
      });
      return [resolution,(result && result.s==='ok' && Array.isArray(result.candles))?result.candles:[]];
    }));
    const quote=await runtime.api.getQuotes([instrument.symbol]);
    const ltp=quote && Array.isArray(quote.d) && quote.d[0] && quote.d[0].v ? Number(quote.d[0].v.lp) : null;
    const analysis=analyse(Object.fromEntries(history),ltp);
    let intelligence=null;
    try {
      intelligence=await getIntelligence(instrument.id);
      analysis.confirmation.newsAndMacro=intelligence.newsFeedStatus;
      analysis.confirmation.externalMarkets=intelligence.globalRisk.availableBenchmarks>=3?'INDICATIVE_BENCHMARKS_AVAILABLE':'PARTIAL_BENCHMARKS';
      analysis.blockers=analysis.blockers.filter(x=>!x.includes('External-market and macro-news feeds are not connected.'));
      analysis.externalConfirmation={
        newsFeed:intelligence.newsFeedStatus,
        relevantHeadlines:intelligence.news.headlines.length,
        classifiedHeadlines:intelligence.news.classified,
        globalRisk:intelligence.globalRisk.level,
        availableBenchmarks:intelligence.globalRisk.availableBenchmarks,
        newsScore:intelligence.news.score,
        status:'CONTEXT_ONLY_NOT_FULLY_VERIFIED'
      };
      const dxy=intelligence.benchmarks.DXY, yields=intelligence.benchmarks.US10Y;
      let pressure='NEUTRAL';
      if (instrument.id==='GOLD' || instrument.id==='SILVER') {
        const dollarUp=dxy.status==='AVAILABLE' && dxy.changePct>0.35;
        const yieldsUp=yields.status==='AVAILABLE' && yields.changePct>0.5;
        const dollarDown=dxy.status==='AVAILABLE' && dxy.changePct < -0.35;
        const yieldsDown=yields.status==='AVAILABLE' && yields.changePct < -0.5;
        if (dollarUp && yieldsUp) pressure='BEARISH_PRECIOUS_METALS';
        else if (dollarDown && yieldsDown) pressure='BULLISH_PRECIOUS_METALS';
        else if (dxy.status!=='AVAILABLE' || yields.status!=='AVAILABLE') pressure='INSUFFICIENT';
      } else {
        const oil=intelligence.benchmarks.CRUDEOIL;
        if (oil.status==='AVAILABLE' && oil.changePct>0.6) pressure='BULLISH_CRUDE_CONTEXT';
        else if (oil.status==='AVAILABLE' && oil.changePct < -0.6) pressure='BEARISH_CRUDE_CONTEXT';
        else if (oil.status!=='AVAILABLE') pressure='INSUFFICIENT';
      }
      analysis.externalConfirmation.pressure=pressure;
      if (intelligence.newsFeedStatus!=='CONNECTED') analysis.blockers.push('News feed unavailable; headline context is missing.');
      analysis.blockers.push('MCX derivatives/OI, inventory feeds and calibrated backtest remain unconnected.');
      const conflicts=(analysis.technicalCandidate==='BULLISH' && pressure.startsWith('BEARISH')) ||
        (analysis.technicalCandidate==='BEARISH' && pressure.startsWith('BULLISH'));
      if (conflicts) {
        analysis.finalDecision='WAIT';
        analysis.blockers.push('Daily global benchmark context conflicts with the technical direction.');
      }
      analysis.note += ' Global benchmarks and news headlines are attached as context; daily indicative quotes and headline keyword scoring are not institutional or intraday verification.';
    } catch(error) {
      analysis.externalConfirmation={status:'UNAVAILABLE',error:safeError(error)};
      analysis.finalDecision='WAIT';
      analysis.blockers.push('News/global context could not be verified; directional decision held at WAIT.');
    }
    res.json({ok:true,instrument,ltp:Number.isFinite(ltp)?ltp:null,analysis,intelligence,updatedAt:new Date().toISOString()});
  } catch(error) { runtime.lastError=safeError(error); res.status(502).json({ok:false,decision:'WAIT',message:'Market-data request failed: '+safeError(error)}); }
});
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,'0.0.0.0',()=>console.log('PARTHAVI COMMODITY AI listening on '+PORT));