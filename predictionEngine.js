const IST = "Asia/Kolkata";
const FIVE_MIN = 300;

function istDate(epochSeconds) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date(epochSeconds * 1000));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function sessionStart(date) {
  return Date.parse(`${date}T03:45:00Z`) / 1000;
}

const IST_SESSION_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function isRegularNseCandle(epochSeconds) {
  const parts = Object.fromEntries(
    IST_SESSION_PARTS.formatToParts(new Date(epochSeconds * 1000)).map(x => [x.type, x.value])
  );
  const minuteOfDay = Number(parts.hour) * 60 + Number(parts.minute);
  return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(parts.weekday)
    && minuteOfDay >= 9 * 60 + 15
    && minuteOfDay < 15 * 60 + 30;
}

export function normalizeCandles(rows, nowSeconds = Date.now() / 1000) {
  if (!Array.isArray(rows)) return [];
  const seen = new Map();
  for (const row of rows) {
    const c = Array.isArray(row)
      ? { t: Number(row[0]), o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]), v: Number(row[5] || 0) }
      : { t: Number(row.t ?? row.time), o: Number(row.o ?? row.open), h: Number(row.h ?? row.high), l: Number(row.l ?? row.low), c: Number(row.c ?? row.close), v: Number(row.v ?? row.volume ?? 0) };
    if (![c.t,c.o,c.h,c.l,c.c].every(Number.isFinite) || c.t <= 0 || c.t + FIVE_MIN > nowSeconds) continue;
    if (!isRegularNseCandle(c.t)) continue;
    if (c.h < Math.max(c.o,c.c) || c.l > Math.min(c.o,c.c) || c.h < c.l) continue;
    seen.set(c.t, c);
  }
  return [...seen.values()].sort((a,b)=>a.t-b.t);
}

export function aggregateCandles(candles, minutes) {
  const width = minutes * 60;
  const groups = new Map();
  for (const c of candles) {
    const date = istDate(c.t);
    const start = sessionStart(date);
    const sessionOffset = c.t - start;
    if (sessionOffset < 0 || sessionOffset >= 375 * 60) continue;
    const bucket = start + Math.floor(sessionOffset / width) * width;
    const key = date + ":" + bucket;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const required = minutes / 5;
  return [...groups.values()]
    .filter(g => g.length === required)
    .map(g => ({
      t: g[0].t, o: g[0].o, h: Math.max(...g.map(x=>x.h)),
      l: Math.min(...g.map(x=>x.l)), c: g[g.length-1].c,
      v: g.reduce((s,x)=>s+(Number(x.v)||0),0)
    })).sort((a,b)=>a.t-b.t);
}

function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let value = values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for (let i=period;i<values.length;i++) value = values[i]*k + value*(1-k);
  return value;
}

function emaSeries(values, period) {
  const out=Array(values.length).fill(null);
  if(values.length<period)return out;
  const k=2/(period+1);
  let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  out[period-1]=value;
  for(let i=period;i<values.length;i++){value=values[i]*k+value*(1-k);out[i]=value;}
  return out;
}

function rsi(values, period=14) {
  if (values.length <= period) return null;
  let gain=0, loss=0;
  for(let i=1;i<=period;i++){const d=values[i]-values[i-1]; if(d>0)gain+=d;else loss-=d;}
  let avgGain=gain/period, avgLoss=loss/period;
  for(let i=period+1;i<values.length;i++){
    const d=values[i]-values[i-1];
    avgGain=(avgGain*(period-1)+Math.max(0,d))/period;
    avgLoss=(avgLoss*(period-1)+Math.max(0,-d))/period;
  }
  if(avgLoss===0)return 100;
  return 100-(100/(1+avgGain/avgLoss));
}

function metrics(candles) {
  if(candles.length<55)return null;
  const closes=candles.map(x=>x.c);
  const e8=ema(closes,8), e21=ema(closes,21), e50=ema(closes,50);
  const prior21=ema(closes.slice(0,-5),21);
  const fastSeries=emaSeries(closes,12), slowSeries=emaSeries(closes,26);
  const macdSeries=closes.map((_,i)=>fastSeries[i]===null||slowSeries[i]===null?null:fastSeries[i]-slowSeries[i]).filter(Number.isFinite);
  const macdLine=macdSeries.at(-1);
  const macdSignal=ema(macdSeries,9);
  const hist=macdLine-(macdSignal??macdLine);
  const strength=rsi(closes,14);
  const last=closes.at(-1), prior=closes.at(-4);
  const roc=prior?((last-prior)/prior)*100:0;
  let score=0;
  if(e8>e21)score+=0.7;else score-=0.7;
  if(e21>e50)score+=0.6;else score-=0.6;
  if(prior21!=null){if(e21>prior21)score+=0.45;else if(e21<prior21)score-=0.45;}
  if(strength!=null){if(strength>55)score+=0.4;else if(strength<45)score-=0.4;}
  if(hist>0)score+=0.45;else if(hist<0)score-=0.45;
  if(roc>0.04)score+=0.3;else if(roc< -0.04)score-=0.3;
  if(last>e21)score+=0.25;else score-=0.25;
  const recentVol=candles.slice(-5).reduce((s,x)=>s+x.v,0)/5;
  const baselineVol=candles.slice(-25,-5).reduce((s,x)=>s+x.v,0)/20;
  return {score,close:last,ema8:e8,ema21:e21,ema50:e50,rsi:strength,macdHistogram:hist,rocPct:roc,volumeRatio:baselineVol>0?recentVol/baselineVol:null};
}

function sign(n) { return n>0.15?1:n< -0.15?-1:0; }

export function buildNiftyDirection({niftyCandles, bankCandles=[], niftyQuote, bankQuote=null, vixQuote=null, now=Date.now()}) {
  const nowSeconds=now/1000;
  const n5=normalizeCandles(niftyCandles,nowSeconds);
  const b5=normalizeCandles(bankCandles,nowSeconds);
  const frames={
    "5M":metrics(n5),
    "15M":metrics(aggregateCandles(n5,15)),
    "30M":metrics(aggregateCandles(n5,30)),
    "1H":metrics(aggregateCandles(n5,60))
  };
  const quoteTime=Number(niftyQuote?.tt||niftyQuote?.timestamp||0);
  const quoteAgeSec=quoteTime?Math.max(0,nowSeconds-quoteTime):null;
  const enough=Object.values(frames).every(Boolean) && n5.length>=240;
  const quoteFresh=quoteAgeSec!==null && quoteAgeSec>=0 && quoteAgeSec<=90;
  const bankTime=Number(bankQuote?.tt||bankQuote?.timestamp||0);
  const bankFresh=bankTime>0 && bankTime<=nowSeconds+5 && nowSeconds-bankTime<=90;
  const vix=Number(vixQuote?.lp);
  const vixChp=Number(vixQuote?.chp);
  const reasons=[];
  let direction="MIXED", score=0, status="WAIT_DATA";
  if(enough){
    const weights={"5M":0.15,"15M":0.25,"30M":0.35,"1H":0.25};
    score=Object.entries(weights).reduce((s,[k,w])=>s+frames[k].score*w,0);
    const s15=sign(frames["15M"].score), s30=sign(frames["30M"].score), s5=sign(frames["5M"].score), s60=sign(frames["1H"].score);
    const higherAligned=s15!==0&&s15===s30;
    const entryAligned=s5===0||s5===s30;
    const hourlyConflict=s60!==0&&s60!==s30;
    const highVol=(Number.isFinite(vix)&&vix>=25)||(Number.isFinite(vixChp)&&vixChp>=10);
    if(!higherAligned)reasons.push("15M_AND_30M_NOT_ALIGNED");
    if(!entryAligned)reasons.push("5M_ENTRY_CONFLICTS_WITH_MAIN_BIAS");
    if(hourlyConflict)reasons.push("1H_BIAS_CONFLICTS");
    if(highVol)reasons.push("HIGH_VOLATILITY_FILTER");
    if(higherAligned&&entryAligned&&!highVol&&!hourlyConflict&&score>=0.55)direction="BULLISH";
    else if(higherAligned&&entryAligned&&!highVol&&!hourlyConflict&&score<=-0.55)direction="BEARISH";
    status=quoteFresh?"VERIFIED_FYERS_DATA":"LAST_CLOSED_DATA";
    if(!quoteFresh)reasons.push("NIFTY_QUOTE_MISSING_OR_STALE","USING_LAST_COMPLETED_CANDLES");
  } else {
    if(!enough)reasons.push("INSUFFICIENT_COMPLETED_CANDLES");
    if(!quoteFresh)reasons.push("NIFTY_QUOTE_MISSING_OR_STALE");
  }
  let bankRelative=null;
  if(bankFresh&&frames["15M"]&&b5.length){
    const b15=metrics(aggregateCandles(b5,15));
    if(b15)bankRelative=Number((b15.rocPct-frames["15M"].rocPct).toFixed(4));
  }
  return {
    symbol:"NIFTY",direction,status,score:Number(score.toFixed(3)),
    checkedAt:new Date(now).toISOString(),quoteAgeSec:quoteAgeSec===null?null:Number(quoteAgeSec.toFixed(1)),
    lastClosedAt:n5.length?new Date((n5.at(-1).t+FIVE_MIN)*1000).toISOString():null,
    lastClosedPrice:n5.length?n5.at(-1).c:null,quoteFresh,
    candles5m:n5.length,frames,bankRelativeStrength15mPct:bankRelative,
    indiaVix:Number.isFinite(vix)?vix:null,reasons,
    note:direction==="MIXED"?"Timeframes or data are not sufficiently aligned.":"Directional bias only; not an order or guaranteed outcome."
  };
}

export function backtestNiftyDirection({niftyCandles,bankCandles=[]}) {
  const rows=normalizeCandles(niftyCandles,Infinity);
  if(rows.length<320)return {status:"INSUFFICIENT_HISTORY",samples:0};
  const holdoutStart=Math.floor(rows.length*0.7);
  const bankRows=normalizeCandles(bankCandles,Infinity);
  let calls=0,hits=0,baselineCalls=0,baselineHits=0,eligible=0;
  for(let i=Math.max(700,holdoutStart);i<rows.length-3;i+=3){
    const sample=rows.slice(0,i+1);
    const bank=bankRows.filter(x=>x.t<=sample.at(-1).t);
    const fakeQuote={tt:sample.at(-1).t+300,lp:sample.at(-1).c};
    const p=buildNiftyDirection({niftyCandles:sample,bankCandles:bank,niftyQuote:fakeQuote,now:(sample.at(-1).t+300)*1000});
    const actual=rows[i+3].c>rows[i].c?1:rows[i+3].c<rows[i].c?-1:0;
    if(actual===0)continue;
    eligible++;
    const predicted=p.direction==="BULLISH"?1:p.direction==="BEARISH"?-1:0;
    if(predicted){calls++;if(predicted===actual)hits++;}
    const base=rows[i].c>rows[i-3].c?1:rows[i].c<rows[i-3].c?-1:0;
    if(base){baselineCalls++;if(base===actual)baselineHits++;}
  }
  return {
    status:"EXPLORATORY_HOLDOUT",
    horizonMinutes:15,
    split:"Chronological 70% history / final 30% holdout",
    holdoutWindows:eligible,
    model:{signals:calls,coveragePct:eligible?Number((calls/eligible*100).toFixed(1)):0,accuracyPct:calls?Number((hits/calls*100).toFixed(1)):null,hits},
    persistenceBaseline:{signals:baselineCalls,coveragePct:eligible?Number((baselineCalls/eligible*100).toFixed(1)):0,accuracyPct:baselineCalls?Number((baselineHits/baselineCalls*100).toFixed(1)):null,hits:baselineHits},
    caveat:"Exploratory only; requires session-block confidence intervals, more holdout days, and fresh data validation before live use."
  };
}
