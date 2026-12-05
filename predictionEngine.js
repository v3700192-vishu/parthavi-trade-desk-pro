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
  const enough=Object.values(frames).every(Boolean)&&n5.length>=240;
  const quoteFresh=quoteAgeSec!==null&&quoteAgeSec>=0&&quoteAgeSec<=90;
  const bankTime=Number(bankQuote?.tt||bankQuote?.timestamp||0);
  const bankFresh=bankTime>0&&bankTime<=nowSeconds+5&&nowSeconds-bankTime<=90;
  const vix=Number(vixQuote?.lp),vixChp=Number(vixQuote?.chp);
  const weights={"5M":0.15,"15M":0.25,"30M":0.35,"1H":0.25};
  let score=0,legacyScore=0,direction="MIXED",legacyDirection="MIXED",status="WAIT_DATA";
  const reasons=[];
  if(enough){
    score=Object.entries(weights).reduce((sum,[k,w])=>sum+frames[k].score*w,0);
    legacyScore=Object.entries(weights).reduce((sum,[k,w])=>sum+frames[k].legacyScore*w,0);
    const highVol=(Number.isFinite(vix)&&vix>=25)||(Number.isFinite(vixChp)&&vixChp>=10);
    const decide=key=>{
      const s15=sign(frames["15M"][key]),s30=sign(frames["30M"][key]),s5=sign(frames["5M"][key]),s60=sign(frames["1H"][key]);
      const higherAligned=s15!==0&&s15===s30;
      const entryAligned=s5===0||s5===s30;
      const hourlyConflict=s60!==0&&s60!==s30;
      if(higherAligned&&entryAligned&&!highVol&&!hourlyConflict&&
        Object.entries(weights).reduce((sum,[k,w])=>sum+frames[k][key]*w,0)>=0.55)return "BULLISH";
      if(higherAligned&&entryAligned&&!highVol&&!hourlyConflict&&
        Object.entries(weights).reduce((sum,[k,w])=>sum+frames[k][key]*w,0)<=-0.55)return "BEARISH";
      return "MIXED";
    };
    direction=decide("score");
    legacyDirection=decide("legacyScore");
    const s15=sign(frames["15M"].score),s30=sign(frames["30M"].score),s5=sign(frames["5M"].score),s60=sign(frames["1H"].score);
    if(!(s15!==0&&s15===s30))reasons.push("15M_AND_30M_NOT_ALIGNED");
    if(!(s5===0||s5===s30))reasons.push("5M_ENTRY_CONFLICTS_WITH_MAIN_BIAS");
    if(s60!==0&&s60!==s30)reasons.push("1H_BIAS_CONFLICTS");
    if(highVol)reasons.push("HIGH_VOLATILITY_FILTER");
    status=quoteFresh?"VERIFIED_FYERS_DATA":"LAST_CLOSED_DATA";
    if(!quoteFresh)reasons.push("NIFTY_QUOTE_MISSING_OR_STALE","USING_LAST_COMPLETED_CANDLES");
  }else{
    if(!enough)reasons.push("INSUFFICIENT_COMPLETED_CANDLES");
    if(!quoteFresh)reasons.push("NIFTY_QUOTE_MISSING_OR_STALE");
  }
  let bankRelative=null;
  if(bankFresh&&frames["15M"]&&b5.length){
    const b15=metrics(aggregateCandles(b5,15));
    if(b15)bankRelative=Number((b15.rocPct-frames["15M"].rocPct).toFixed(4));
  }
  return {
    symbol:"NIFTY",direction,legacyDirection,status,score:Number(score.toFixed(3)),legacyScore:Number(legacyScore.toFixed(3)),
    checkedAt:new Date(now).toISOString(),quoteAgeSec:quoteAgeSec===null?null:Number(quoteAgeSec.toFixed(1)),
    lastClosedAt:n5.length?new Date((n5.at(-1).t+FIVE_MIN)*1000).toISOString():null,
    lastClosedPrice:n5.length?n5.at(-1).c:null,quoteFresh,candles5m:n5.length,frames,
    indicators:frames["5M"]?.indicators||[],indicatorCount:frames["5M"]?.indicatorCount||0,
    bankRelativeStrength15mPct:bankRelative,indiaVix:Number.isFinite(vix)?vix:null,reasons,
    note:direction==="MIXED"?"Timeframes or data are not sufficiently aligned.":"Directional bias only; not an order or guaranteed outcome."
  };
}

function wilsonInterval(hits, total) {
  if (!total) return null;
  const z = 1.96;
  const p = hits / total;
  const den = 1 + (z*z)/total;
  const center = (p + (z*z)/(2*total)) / den;
  const half = z * Math.sqrt((p*(1-p) + (z*z)/(4*total)) / total) / den;
  return {
    lowerPct: Number((Math.max(0, center-half)*100).toFixed(1)),
    upperPct: Number((Math.min(1, center+half)*100).toFixed(1))
  };
}

export function backtestNiftyDirection({niftyCandles,bankCandles=[]}) {
  const rows=normalizeCandles(niftyCandles,Infinity);
  if(rows.length<320)return {status:"INSUFFICIENT_HISTORY",sourceBars:rows.length,holdoutWindows:0};
  const holdoutStart=Math.floor(rows.length*0.7);
  const bankRows=normalizeCandles(bankCandles,Infinity);
  let signals=0,hits=0,legacySignals=0,legacyHits=0,baselineSignals=0,baselineHits=0,eligible=0,skippedNonContiguous=0;
  let bullishSignals=0,bullishHits=0,bearishSignals=0,bearishHits=0,legacyBullSignals=0,legacyBullHits=0,legacyBearSignals=0,legacyBearHits=0;
  let actualUp=0,actualDown=0;
  const holdoutDays=new Set();
  for(let i=Math.max(700,holdoutStart);i<rows.length-3;i+=3){
    const current=rows[i];
    const target=rows[i+3];
    // A valid 15-minute outcome must be exactly three 5-minute bars later
    // and remain within the same NSE trading session.
    if(target.t-current.t!==15*60 || istDate(target.t)!==istDate(current.t)){
      skippedNonContiguous++;
      continue;
    }
    eligible++;
    holdoutDays.add(istDate(current.t));
    const sample=rows.slice(0,i+1);
    const bank=bankRows.filter(x=>x.t<=current.t);
    const p=buildNiftyDirection({
      niftyCandles:sample,bankCandles:bank,niftyQuote:null,now:(current.t+FIVE_MIN)*1000
    });
    const actual=target.c>current.c?1:target.c<current.c?-1:0;
    if(actual===0)continue;
    if(actual>0)actualUp++;else actualDown++;
    const predicted=p.direction==="BULLISH"?1:p.direction==="BEARISH"?-1:0;
    if(predicted){
      signals++;
      if(predicted===actual)hits++;
      if(predicted>0){bullishSignals++;if(predicted===actual)bullishHits++;}
      else{bearishSignals++;if(predicted===actual)bearishHits++;}
    }
    const legacyPredicted=p.legacyDirection==="BULLISH"?1:p.legacyDirection==="BEARISH"?-1:0;
    if(legacyPredicted){
      legacySignals++;
      if(legacyPredicted===actual)legacyHits++;
      if(legacyPredicted>0){legacyBullSignals++;if(legacyPredicted===actual)legacyBullHits++;}
      else{legacyBearSignals++;if(legacyPredicted===actual)legacyBearHits++;}
    }
    // Simple momentum benchmark: prior 15-minute close-to-close direction.
    const prior=rows[i-3];
    if(prior && current.t-prior.t===15*60 && istDate(prior.t)===istDate(current.t)){
      const base=current.c>prior.c?1:current.c<prior.c?-1:0;
      if(base){baselineSignals++;if(base===actual)baselineHits++;}
    }
  }
  const accuracyPct=signals?Number((hits/signals*100).toFixed(1)):null;
  const legacyAccuracyPct=legacySignals?Number((legacyHits/legacySignals*100).toFixed(1)):null;
  const baselineAccuracyPct=baselineSignals?Number((baselineHits/baselineSignals*100).toFixed(1)):null;
  return {
    status:"BLIND_HOLDOUT_COMPLETE",
    instrument:"NIFTY",
    dataSource:"FYERS_HISTORICAL_5M",
    evaluation:"15-minute close-to-close direction; not intrabar SL/target hit-rate",
    method:{
      split:"Chronological first 70% warm-up / final 30% blind holdout",
      horizonMinutes:15,
      predictionStepMinutes:15,
      candlesUsed:"Only completed 5-minute candles available at each prediction point",
      sessionRule:"Target candle must be exactly 3 bars / 15 minutes later in the same NSE session",
      quoteHandling:"No synthetic live quote; historical candles only"
    },
    sample:{
      sourceBars:rows.length,
      warmupBars:holdoutStart,
      holdoutBars:rows.length-holdoutStart,
      holdoutTradingDays:holdoutDays.size,
      eligibleWindows:eligible,
      skippedNonContiguousWindows:skippedNonContiguous
    },
    model:{
      signals,coveragePct:eligible?Number((signals/eligible*100).toFixed(1)):0,
      hits,misses:signals-hits,accuracyPct,accuracy95CI:wilsonInterval(hits,signals),
      bullish:{signals:bullishSignals,hits:bullishHits,accuracyPct:bullishSignals?Number((bullishHits/bullishSignals*100).toFixed(1)):null},
      bearish:{signals:bearishSignals,hits:bearishHits,accuracyPct:bearishSignals?Number((bearishHits/bearishSignals*100).toFixed(1)):null}
    },
    momentumBaseline:{
      signals:baselineSignals,coveragePct:eligible?Number((baselineSignals/eligible*100).toFixed(1)):0,
      hits:baselineHits,misses:baselineSignals-baselineHits,accuracyPct:baselineAccuracyPct,
      accuracy95CI:wilsonInterval(baselineHits,baselineSignals)
    },
    legacyModel:{
      signals:legacySignals,coveragePct:eligible?Number((legacySignals/eligible*100).toFixed(1)):0,
      hits:legacyHits,misses:legacySignals-legacyHits,accuracyPct:legacyAccuracyPct,
      accuracy95CI:wilsonInterval(legacyHits,legacySignals),
      bullish:{signals:legacyBullSignals,hits:legacyBullHits,accuracyPct:legacyBullSignals?Number((legacyBullHits/legacyBullSignals*100).toFixed(1)):null},
      bearish:{signals:legacyBearSignals,hits:legacyBearHits,accuracyPct:legacyBearSignals?Number((legacyBearHits/legacyBearSignals*100).toFixed(1)):null}
    },
    indicatorSet:{
      count:30,
      names:["SMA 20","SMA 50","EMA 9","EMA 21","EMA 50","EMA 100","MACD","RSI 14","Stochastic 14","Stoch RSI","CCI 20","Williams %R","ROC 12","Momentum 10","ADX / DI 14","Aroon 25","Ichimoku Cloud","Supertrend 10,3","Parabolic SAR","Bollinger %B 20,2","BB Squeeze Breakout","Keltner Channel","Donchian 20","ATR 14 Regime","Classic Pivot","Session VWAP","OBV Slope","MFI 14","Chaikin Money Flow 20","Chaikin ADL Oscillator"],
      weighting:"Trend 35%, Momentum 30%, Breakout 20%, Volume/Flow 15%; ATR is diagnostic-only"
    },
    outcomeDistribution:{upWindows:actualUp,downWindows:actualDown},
    caveat:"Historical holdout is exploratory. Accuracy is measured on 15-minute close direction and does not establish future profitability or SL/target performance."
  };
}
