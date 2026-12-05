const IST = "Asia/Kolkata";
const FIVE_MIN = 300;
const BACKTEST_LOOKBACK_BARS = 3200;

function historicalPredictionWindow(rows, index) {
  return rows.slice(Math.max(0, index - BACKTEST_LOOKBACK_BARS + 1), index + 1);
}


const IST_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit"
});
const IST_DATE_CACHE = new Map();
function istDate(epochSeconds) {
  const key=Number(epochSeconds);
  const cached=IST_DATE_CACHE.get(key);
  if(cached)return cached;
  const parts=IST_DATE_FORMATTER.formatToParts(new Date(key*1000));
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const day=`${p.year}-${p.month}-${p.day}`;
  if(IST_DATE_CACHE.size>30000)IST_DATE_CACHE.clear();
  IST_DATE_CACHE.set(key,day);
  return day;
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

function mean(v){return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;}
function sma(v,n){return v.length>=n?mean(v.slice(-n)):null;}
function std(v){const m=mean(v);return m===null?null:Math.sqrt(mean(v.map(x=>(x-m)**2)));}
function hi(r,n){return r.length>=n?Math.max(...r.slice(-n).map(x=>x.h)):null;}
function lo(r,n){return r.length>=n?Math.min(...r.slice(-n).map(x=>x.l)):null;}
function atr(r,n=14){
 if(r.length<n+1)return null;const tr=[];
 for(let i=r.length-n;i<r.length;i++){const c=r[i],p=r[i-1];tr.push(Math.max(c.h-c.l,Math.abs(c.h-p.c),Math.abs(c.l-p.c)));}
 return mean(tr);
}
function rsiSeries(v,n=14){
 const out=Array(v.length).fill(null);if(v.length<=n)return out;
 let g=0,l=0;for(let i=1;i<=n;i++){const d=v[i]-v[i-1];if(d>0)g+=d;else l-=d;}
 let ag=g/n,al=l/n;out[n]=al===0?100:100-100/(1+ag/al);
 for(let i=n+1;i<v.length;i++){const d=v[i]-v[i-1];ag=(ag*(n-1)+Math.max(0,d))/n;al=(al*(n-1)+Math.max(0,-d))/n;out[i]=al===0?100:100-100/(1+ag/al);}
 return out;
}
function adxData(r,n=14){
 if(r.length<2*n+1)return null;const dx=[];
 for(let end=n;end<r.length;end++){
  let tr=0,up=0,dn=0;
  for(let i=end-n+1;i<=end;i++){
   const c=r[i],p=r[i-1],u=c.h-p.h,d=p.l-c.l;
   if(u>d&&u>0)up+=u;if(d>u&&d>0)dn+=d;
   tr+=Math.max(c.h-c.l,Math.abs(c.h-p.c),Math.abs(c.l-p.c));
  }
  if(tr){const pdi=100*up/tr,mdi=100*dn/tr;dx.push({dx:100*Math.abs(pdi-mdi)/(pdi+mdi||1),pdi,mdi});}
 }
 const tail=dx.slice(-n);return tail.length?{adx:mean(tail.map(x=>x.dx)),plusDI:tail.at(-1).pdi,minusDI:tail.at(-1).mdi}:null;
}
function aroonData(r,n=25){
 if(r.length<n)return null;const a=r.slice(-n);let h=0,l=0;
 for(let i=1;i<a.length;i++){if(a[i].h>=a[h].h)h=i;if(a[i].l<=a[l].l)l=i;}
 return {up:100*(h+1)/n,down:100*(l+1)/n};
}
function supertrend(r,n=10,mult=3){
 if(r.length<n+2)return null;
 const tr=Array(r.length).fill(null);
 for(let i=1;i<r.length;i++){const c=r[i],p=r[i-1];tr[i]=Math.max(c.h-c.l,Math.abs(c.h-p.c),Math.abs(c.l-p.c));}
 let upper=null,lower=null,d=1;
 for(let i=n;i<r.length;i++){
  const av=mean(tr.slice(i-n+1,i+1));if(av===null)continue;
  const mid=(r[i].h+r[i].l)/2,bu=mid+mult*av,bl=mid-mult*av,pc=r[i-1].c;
  const fu=upper===null||bu<upper||pc>upper?bu:upper;
  const fl=lower===null||bl>lower||pc<lower?bl:lower;
  if(r[i].c>fu)d=1;else if(r[i].c<fl)d=-1;upper=fu;lower=fl;
 }
 return d;
}
function psar(r){
 if(r.length<5)return null;let up=r[1].c>=r[0].c;
 let sar=up?Math.min(r[0].l,r[1].l):Math.max(r[0].h,r[1].h);
 let ep=up?Math.max(r[0].h,r[1].h):Math.min(r[0].l,r[1].l),af=0.02;
 for(let i=2;i<r.length;i++){
  const c=r[i],p=r[i-1],p2=r[i-2];sar+=af*(ep-sar);
  if(up){sar=Math.min(sar,p.l,p2.l);if(c.l<sar){up=false;sar=ep;ep=c.l;af=.02;}else if(c.h>ep){ep=c.h;af=Math.min(.2,af+.02);}}
  else{sar=Math.max(sar,p.h,p2.h);if(c.h>sar){up=true;sar=ep;ep=c.h;af=.02;}else if(c.l<ep){ep=c.l;af=Math.min(.2,af+.02);}}
 }
 return r.at(-1).c>sar?1:-1;
}
function alma(values, period=9, offset=0.85, sigma=6) {
  if(values.length<period)return null;
  const slice=values.slice(-period),m=offset*(period-1),s=period/sigma;
  let weighted=0,weights=0;
  for(let i=0;i<period;i++){
    const w=Math.exp(-((i-m)**2)/(2*s*s));
    weighted+=slice[i]*w;weights+=w;
  }
  return weights?weighted/weights:null;
}

function rollingTrueRangeSum(rows, period) {
  if(rows.length<period+1)return null;
  let total=0;
  for(let i=rows.length-period;i<rows.length;i++){
    const c=rows[i],p=rows[i-1];
    total+=Math.max(c.h-c.l,Math.abs(c.h-p.c),Math.abs(c.l-p.c));
  }
  return total;
}

function vortexData(rows,period=14) {
  if(rows.length<period+1)return null;
  let tr=0,plus=0,minus=0;
  for(let i=rows.length-period;i<rows.length;i++){
    const c=rows[i],p=rows[i-1];
    tr+=Math.max(c.h-c.l,Math.abs(c.h-p.c),Math.abs(c.l-p.c));
    plus+=Math.abs(c.h-p.l);
    minus+=Math.abs(c.l-p.h);
  }
  return tr>0?{plus:plus/tr,minus:minus/tr}:null;
}

function waveTrendData(rows) {
  if(rows.length<45)return null;
  const ap=rows.map(x=>(x.h+x.l+x.c)/3);
  const esa=emaSeries(ap,10);
  const deviation=emaSeries(ap.map((x,i)=>esa[i]===null?null:Math.abs(x-esa[i])),10);
  const ci=ap.map((x,i)=>deviation[i]===null||deviation[i]===0?null:(x-esa[i])/(0.015*deviation[i]))
    .filter(Number.isFinite);
  const wt1Series=emaSeries(ci,21);
  const wt1=wt1Series.at(-1);
  const wt2=mean(wt1Series.filter(Number.isFinite).slice(-4));
  return Number.isFinite(wt1)&&Number.isFinite(wt2)?{wt1,wt2}:null;
}

function qqeModData(closes) {
  const fastRaw=rsiSeries(closes,6).filter(Number.isFinite);
  const slowRaw=rsiSeries(closes,14).filter(Number.isFinite);
  const fastSeries=emaSeries(fastRaw,5);
  const slowSeries=emaSeries(slowRaw,5);
  const fast=fastSeries.at(-1),slow=slowSeries.at(-1);
  const priorFast=fastSeries.at(-2),priorSlow=slowSeries.at(-2);
  if(![fast,slow,priorFast,priorSlow].every(Number.isFinite))return null;
  const aligned=fast>slow&&slow>50&&fast>=priorFast
    ?1:fast<slow&&slow<50&&fast<=priorFast?-1:0;
  return {fast,slow,signal:aligned};
}

function choppinessIndex(rows,period=14) {
  const sumTR=rollingTrueRangeSum(rows,period);
  const range=hi(rows,period)-lo(rows,period);
  if(sumTR===null||!Number.isFinite(range)||range<=0||sumTR<=0)return null;
  return 100*Math.log10(sumTR/range)/Math.log10(period);
}

function squeezeMomentumData(rows) {
  if(rows.length<30)return null;
  const last=rows.at(-1),prior=rows.at(-4);
  const closes=rows.map(x=>x.c);
  const bbMid=sma(closes,20),bbSd=std(closes.slice(-20));
  const bbUpper=bbMid+2*bbSd,bbLower=bbMid-2*bbSd;
  const kcMid=ema(closes,20),kcAtr=atr(rows,20);
  if(![bbUpper,bbLower,kcMid,kcAtr].every(Number.isFinite))return null;
  const squeezeOn=bbUpper<kcMid+1.5*kcAtr&&bbLower>kcMid-1.5*kcAtr;
  const wasSqueezed=[-2,-3,-4].some(offset=>{
    const end=rows.length+offset,subset=rows.slice(0,end+1);
    if(subset.length<25)return false;
    const cc=subset.map(x=>x.c),mid=sma(cc,20),sd=std(cc.slice(-20)),kcm=ema(cc,20),ka=atr(subset,20);
    return [mid,sd,kcm,ka].every(Number.isFinite)
      &&mid+2*sd<kcm+1.5*ka&&mid-2*sd>kcm-1.5*ka;
  });
  const displacement=(bar,subset)=>{
    const cs=subset.map(x=>x.c),hh=hi(subset,20),ll=lo(subset,20),sm=sma(cs,20);
    return hh===null||ll===null||sm===null?null:bar.c-(((hh+ll)/2+sm)/2);
  };
  const current=displacement(last,rows),previous=displacement(prior,rows.slice(0,-3));
  const signal=!squeezeOn&&wasSqueezed&&current!==null
    ?(current>0?1:current<0?-1:0):0;
  return {squeezeOn,squeezeReleased:!squeezeOn&&wasSqueezed,momentum:current,
    momentumChange:current!==null&&previous!==null?current-previous:null,signal};
}

function waddahExplosionData(rows) {
  if(rows.length<45)return null;
  const closes=rows.map(x=>x.c),fast=emaSeries(closes,20),slow=emaSeries(closes,40);
  const macd=closes.map((_,i)=>fast[i]===null||slow[i]===null?null:fast[i]-slow[i]).filter(Number.isFinite);
  if(macd.length<2)return null;
  const impulse=(macd.at(-1)-macd.at(-2))*150;
  const mid=sma(closes,20),sd=std(closes.slice(-20));
  const explosion=mid===null||sd===null?null:4*sd;
  const deadZone=(atr(rows,14)??0)*3.7;
  const threshold=Math.max(explosion??0,deadZone);
  const signal=Math.abs(impulse)>threshold?(impulse>0?1:-1):0;
  return {impulse,explosion,deadZone,threshold,signal};
}

function advancedIndicatorSet(rows, closes, last) {
  const list=[];
  const add=(name,group,value,signal)=>list.push({
    name,group,value:value===undefined?null:value,
    signal:signal===undefined?null:signal,
    ready:signal!==null&&signal!==undefined
  });
  const dir=(value)=>value===null||!Number.isFinite(value)?null:value>0?1:value<0?-1:0;

  // TradingView community-style advanced indicators, implemented from their published concepts.
  // These are independent calculations; no third-party Pine source is copied.
  const smaHigh=mean(rows.slice(-10).map(x=>x.h));
  const smaLow=mean(rows.slice(-10).map(x=>x.l));
  const sslSignal=smaHigh===null||smaLow===null?null:last>smaHigh?1:last<smaLow?-1:0;
  add("TV · SSL Channel (10)","trend",{upper:smaHigh,lower:smaLow},sslSignal);

  const qqe=qqeModData(closes);
  add("TV · QQE MOD-style dual RSI","momentum",qqe,qqe?.signal??null);

  const wae=waddahExplosionData(rows);
  add("TV · Waddah Attar Explosion","breakout",wae,wae?.signal??null);

  const squeeze=squeezeMomentumData(rows);
  add("TV · Squeeze Momentum","breakout",squeeze,squeeze?.signal??null);

  const wt=waveTrendData(rows);
  add("TV · WaveTrend","momentum",wt,wt?dir(wt.wt1-wt.wt2):null);

  const chop=choppinessIndex(rows,14),adx=adxData(rows,14);
  const chopSignal=chop!==null&&chop<61.8&&adx
    ?(adx.plusDI>adx.minusDI?1:adx.minusDI>adx.plusDI?-1:0):0;
  add("TV · Choppiness Index","regime",{value:chop,trendStrength:adx?.adx??null},chopSignal);

  const vortex=vortexData(rows,14);
  add("TV · Vortex Indicator","trend",vortex,vortex?dir(vortex.plus-vortex.minus):null);

  const almaValue=alma(closes,9,0.85,6);
  add("TV · ALMA 9","trend",almaValue,almaValue===null?null:dir(last-almaValue));

  const kAtr=atr(rows,10),highest=hi(rows,20),lowest=lo(rows,20);
  const longStop=highest===null||kAtr===null?null:highest-2*kAtr;
  const shortStop=lowest===null||kAtr===null?null:lowest+2*kAtr;
  const ckSignal=longStop===null||shortStop===null?null:last>longStop?1:last<shortStop?-1:0;
  add("TV · Chande Kroll Stop-style","trend",{longStop,shortStop},ckSignal);

  return list;
}

function metrics(candles){
 if(candles.length<55)return null;
 const closes=candles.map(x=>x.c),last=closes.at(-1);
 const e8=ema(closes,8),e9=ema(closes,9),e21=ema(closes,21),e50=ema(closes,50),e100=ema(closes,100),prior21=ema(closes.slice(0,-5),21);
 const fs=emaSeries(closes,12),ss=emaSeries(closes,26),macd=closes.map((_,i)=>fs[i]===null||ss[i]===null?null:fs[i]-ss[i]).filter(Number.isFinite);
 const hist=macd.at(-1)-(ema(macd,9)??macd.at(-1)),strength=rsi(closes,14),prior=closes.at(-4),roc=prior?100*(last/prior-1):0;
 const list=[],add=(name,group,value,signal)=>list.push({name,group,value:value===undefined?null:value,signal:signal===undefined?null:signal,ready:signal!==null&&signal!==undefined});
 const dir=(x,up=0,dn=0)=>x===null||!Number.isFinite(x)?null:x>up?1:x<dn?-1:0;

 // 1-6 moving averages
 const sma20=sma(closes,20),sma50=sma(closes,50);
 add("SMA 20","trend",sma20,dir(sma20===null?null:last-sma20));
 add("SMA 50","trend",sma50,dir(sma50===null?null:last-sma50));
 add("EMA 9","trend",e9,dir(e9===null?null:last-e9));
 add("EMA 21","trend",e21,dir(e21===null?null:last-e21));
 add("EMA 50","trend",e50,dir(e50===null?null:last-e50));
 add("EMA 100","trend",e100,dir(e100===null?null:last-e100));

 // 7-19 momentum and trend-momentum indicators
 add("MACD","momentum",hist,dir(hist));
 add("RSI 14","momentum",strength,dir(strength,55,45));
 const hh=hi(candles,14),ll=lo(candles,14),stoch=hh!==null&&hh>ll?100*(last-ll)/(hh-ll):null;
 add("Stochastic 14","momentum",stoch,dir(stoch,55,45));
 const rv=rsiSeries(closes,14).filter(Number.isFinite).slice(-14);
 const srsi=rv.length===14&&Math.max(...rv)>Math.min(...rv)?100*(rv.at(-1)-Math.min(...rv))/(Math.max(...rv)-Math.min(...rv)):null;
 add("Stoch RSI","momentum",srsi,dir(srsi,60,40));
 const typ=candles.slice(-20).map(x=>(x.h+x.l+x.c)/3),tm=mean(typ),md=tm===null?null:mean(typ.map(x=>Math.abs(x-tm)));
 const cci=md?((typ.at(-1)-tm)/(0.015*md)):null;
 add("CCI 20","momentum",cci,dir(cci,50,-50));
 const wh=hi(candles,14),wl=lo(candles,14),wr=wh!==null&&wh>wl?-100*(wh-last)/(wh-wl):null;
 add("Williams %R","momentum",wr,wr===null?null:wr>-50?1:wr<-50?-1:0);
 const roc12=closes.length>12?100*(last/closes.at(-13)-1):null;
 add("ROC 12","momentum",roc12,dir(roc12));
 const mom=closes.length>10?last-closes.at(-11):null;
 add("Momentum 10","momentum",mom,dir(mom));
 const ax=adxData(candles,14),adxSignal=ax===null?null:ax.adx>=18?(ax.plusDI>ax.minusDI?1:ax.minusDI>ax.plusDI?-1:0):0;
 add("ADX / DI 14","momentum",ax,adxSignal);
 const ar=aroonData(candles,25);
 add("Aroon 25","trend",ar,ar?dir(ar.up-ar.down,15,-15):null);
 const th=hi(candles,9),tl=lo(candles,9),kh=hi(candles,26),kl=lo(candles,26),bh=hi(candles,52),bl=lo(candles,52);
 const tenkan=th===null?null:(th+tl)/2,kijun=kh===null?null:(kh+kl)/2,spanA=tenkan!==null&&kijun!==null?(tenkan+kijun)/2:null,spanB=bh===null?null:(bh+bl)/2;
 const ichi=spanA!==null&&spanB!==null?{tenkan,kijun,spanA,spanB}:null;
 const ichiSignal=ichi?(last>Math.max(spanA,spanB)&&tenkan>kijun?1:last<Math.min(spanA,spanB)&&tenkan<kijun?-1:0):null;
 add("Ichimoku Cloud","trend",ichi,ichiSignal);
 const st=supertrend(candles,10,3);add("Supertrend 10,3","trend",st,st);
 const sar=psar(candles);add("Parabolic SAR","trend",sar,sar);

 // 20-25 volatility, breakout and pivot indicators
 const mid=sma20,sd=std(closes.slice(-20)),bu=mid!==null&&sd!==null?mid+2*sd:null,bd=mid!==null&&sd!==null?mid-2*sd:null;
 const pctB=bu!==null&&bu>bd?(last-bd)/(bu-bd):null;
 add("Bollinger %B 20,2","breakout",pctB,dir(pctB,.55,.45));
 const width=mid?100*(bu-bd)/mid:null,priorWidths=[];
 if(closes.length>=40)for(let end=closes.length-10;end<closes.length-1;end++){const q=closes.slice(end-19,end+1),m=mean(q),s=std(q);if(m&&s!==null)priorWidths.push(400*s/m);}
 const pw=mean(priorWidths),squeeze=bu!==null&&pw!==null&&width>pw*1.05?(last>bu?1:last<bd?-1:0):0;
 add("BB Squeeze Breakout","breakout",width,squeeze);
 const av20=atr(candles,20),kc=e21!==null&&av20!==null?{upper:e21+1.5*av20,lower:e21-1.5*av20}:null;
 add("Keltner Channel","breakout",kc,kc?(last>kc.upper?1:last<kc.lower?-1:0):null);
 const priorRows=candles.length>=21?candles.slice(-21,-1):[],don=priorRows.length===20?{upper:Math.max(...priorRows.map(x=>x.h)),lower:Math.min(...priorRows.map(x=>x.l))}:null;
 add("Donchian 20","breakout",don,don?(last>don.upper?1:last<don.lower?-1:0):null);
 const av=atr(candles,14);add("ATR 14 Regime","volatility",av===null?null:Number((100*av/last).toFixed(4)),null);
 const day=istDate(candles.at(-1).t),priorBars=candles.filter(x=>istDate(x.t)<day),priorDay=priorBars.length?istDate(priorBars.at(-1).t):null,priorSession=priorDay?priorBars.filter(x=>istDate(x.t)===priorDay):[];
 const pivot=priorSession.length?{p:(Math.max(...priorSession.map(x=>x.h))+Math.min(...priorSession.map(x=>x.l))+priorSession.at(-1).c)/3}:null;
 add("Classic Pivot","breakout",pivot,pivot?dir(last-pivot.p):null);

 // 26-30 volume / money-flow indicators
 const today=candles.filter(x=>istDate(x.t)===day),todayVol=today.reduce((s,x)=>s+(Number(x.v)||0),0);
 const vwap=todayVol?today.reduce((s,x)=>s+((x.h+x.l+x.c)/3)*(Number(x.v)||0),0)/todayVol:null;
 add("Session VWAP","flow",vwap,dir(vwap===null?null:last-vwap));
 const obvBars=candles.slice(-21);let obv=0,obvArr=[];
 for(let i=1;i<obvBars.length;i++){const d=obvBars[i].c-obvBars[i-1].c;obv+=d>0?(Number(obvBars[i].v)||0):d<0?-(Number(obvBars[i].v)||0):0;obvArr.push(obv);}
 const obvDelta=obvArr.length>=10?obvArr.at(-1)-obvArr.at(-10):null;
 add("OBV Slope","flow",obvDelta,dir(obvDelta));
 let pos=0,neg=0;
 if(candles.length>=15)for(let i=candles.length-14;i<candles.length;i++){const c=candles[i],p=candles[i-1],f=((c.h+c.l+c.c)/3)*(Number(c.v)||0);if(c.c>p.c)pos+=f;else if(c.c<p.c)neg+=f;}
 const mfi=pos+neg>0?100*pos/(pos+neg):null;add("MFI 14","flow",mfi,dir(mfi,55,45));
 const cb=candles.slice(-20),cv=cb.reduce((s,x)=>s+(Number(x.v)||0),0);
 const cf=cb.reduce((s,x)=>{const r=x.h-x.l,m=r?((x.c-x.l)-(x.h-x.c))/r:0;return s+m*(Number(x.v)||0);},0);
 const cmf=cv?cf/cv:null;add("Chaikin Money Flow 20","flow",cmf,dir(cmf,.05,-.05));
 let adl=0,adls=[];
 for(const x of candles){const r=x.h-x.l,m=r?((x.c-x.l)-(x.h-x.c))/r:0;adl+=m*(Number(x.v)||0);adls.push(adl);}
 const chaikin=ema(adls,3)!==null&&ema(adls,10)!==null?ema(adls,3)-ema(adls,10):null;
 add("Chaikin ADL Oscillator","flow",chaikin,dir(chaikin));
 const advancedIndicators=advancedIndicatorSet(candles,closes,last);

 const groupScore=g=>{const v=list.filter(x=>x.group===g&&x.signal!==null).map(x=>x.signal);return v.length?mean(v):0;};
 const trendScore=groupScore("trend"),momentumScore=groupScore("momentum"),breakoutScore=groupScore("breakout"),flowScore=groupScore("flow");
 const score=.35*trendScore+.30*momentumScore+.20*breakoutScore+.15*flowScore;

 // Keep the original seven-rule score for same-sample comparison.
 let legacyScore=0;
 if(e8>e21)legacyScore+=.7;else legacyScore-=.7;
 if(e21>e50)legacyScore+=.6;else legacyScore-=.6;
 if(prior21!=null){if(e21>prior21)legacyScore+=.45;else if(e21<prior21)legacyScore-=.45;}
 if(strength!=null){if(strength>55)legacyScore+=.4;else if(strength<45)legacyScore-=.4;}
 if(hist>0)legacyScore+=.45;else if(hist<0)legacyScore-=.45;
 if(roc>.04)legacyScore+=.3;else if(roc<-.04)legacyScore-=.3;
 if(last>e21)legacyScore+=.25;else legacyScore-=.25;
 const recentVolume=candles.slice(-5).reduce((s,x)=>s+x.v,0)/5,baseVolume=candles.slice(-25,-5).reduce((s,x)=>s+x.v,0)/20;
 return {score:Number(score.toFixed(4)),legacyScore:Number(legacyScore.toFixed(4)),close:last,ema8:e8,ema21:e21,ema50:e50,rsi:strength,macdHistogram:hist,rocPct:roc,volumeRatio:baseVolume>0?recentVolume/baseVolume:null,indicators:list,indicatorCount:list.length,advancedIndicators,advancedIndicatorCount:advancedIndicators.length,indicatorGroups:{trend:Number(trendScore.toFixed(3)),momentum:Number(momentumScore.toFixed(3)),breakout:Number(breakoutScore.toFixed(3)),flow:Number(flowScore.toFixed(3))}};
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
    advancedIndicators:frames["5M"]?.advancedIndicators||[],advancedIndicatorCount:frames["5M"]?.advancedIndicatorCount||0,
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

function createIndicatorAccumulator() {
  return { "5M": new Map(), "15M": new Map(), "30M": new Map(), "1H": new Map() };
}

function recordIndicatorWindow(accumulator, prediction, actual) {
  for (const timeframe of ["5M", "15M", "30M", "1H"]) {
    const indicators = [...(prediction.frames?.[timeframe]?.indicators || []), ...(prediction.frames?.[timeframe]?.advancedIndicators || [])];
    const frame = accumulator[timeframe];
    for (const item of indicators) {
      if (!frame.has(item.name)) {
        frame.set(item.name, {
          name: item.name, group: item.group, signals: 0, hits: 0,
          bullishSignals: 0, bullishHits: 0, bearishSignals: 0, bearishHits: 0
        });
      }
      const stat = frame.get(item.name);
      if (item.signal !== 1 && item.signal !== -1) continue;
      stat.signals++;
      if (item.signal === actual) stat.hits++;
      if (item.signal === 1) {
        stat.bullishSignals++;
        if (item.signal === actual) stat.bullishHits++;
      } else {
        stat.bearishSignals++;
        if (item.signal === actual) stat.bearishHits++;
      }
    }
  }
}

function summarizeIndicatorAccumulator(accumulator, windows) {
  const result = {};
  for (const timeframe of ["5M", "15M", "30M", "1H"]) {
    result[timeframe] = [...accumulator[timeframe].values()]
      .map(stat => ({
        name: stat.name,
        group: stat.group,
        signals: stat.signals,
        coveragePct: windows ? Number((stat.signals / windows * 100).toFixed(1)) : 0,
        hits: stat.hits,
        misses: stat.signals - stat.hits,
        accuracyPct: stat.signals ? Number((stat.hits / stat.signals * 100).toFixed(1)) : null,
        accuracy95CI: wilsonInterval(stat.hits, stat.signals),
        bullish: {
          signals: stat.bullishSignals,
          hits: stat.bullishHits,
          accuracyPct: stat.bullishSignals ? Number((stat.bullishHits / stat.bullishSignals * 100).toFixed(1)) : null
        },
        bearish: {
          signals: stat.bearishSignals,
          hits: stat.bearishHits,
          accuracyPct: stat.bearishSignals ? Number((stat.bearishHits / stat.bearishSignals * 100).toFixed(1)) : null
        }
      }))
      .sort((a, b) => (b.accuracy95CI?.lowerPct ?? -1) - (a.accuracy95CI?.lowerPct ?? -1)
        || (b.accuracyPct ?? -1) - (a.accuracyPct ?? -1)
        || b.signals - a.signals);
  }
  return result;
}

function marketRegimeFromPrediction(prediction) {
  const items = prediction.frames?.["30M"]?.indicators || [];
  const adx = items.find(x => x.name === "ADX / DI 14")?.value?.adx;
  if (!Number.isFinite(Number(adx))) return "UNCLASSIFIED";
  if (Number(adx) >= 25) return "TRENDING";
  if (Number(adx) < 20) return "RANGING";
  return "TRANSITION";
}

function createForecastCounter() {
  return { signals: 0, hits: 0 };
}

function recordForecast(counter, predicted, actual) {
  if (!predicted) return;
  counter.signals++;
  if (predicted === actual) counter.hits++;
}

function summarizeForecast(counter, windows) {
  return {
    signals: counter.signals,
    coveragePct: windows ? Number((counter.signals / windows * 100).toFixed(1)) : 0,
    hits: counter.hits,
    misses: counter.signals - counter.hits,
    accuracyPct: counter.signals ? Number((counter.hits / counter.signals * 100).toFixed(1)) : null,
    accuracy95CI: wilsonInterval(counter.hits, counter.signals)
  };
}


export function evaluateNiftyBarrier({ rows, startIndex, direction, horizonBars = 3, targetPoints = 30, stopPoints = 15 } = {}) {
  if (!Array.isArray(rows) || !Number.isInteger(startIndex) || startIndex < 0 || startIndex >= rows.length ||
      ![1, -1].includes(direction) || !Number.isInteger(horizonBars) || horizonBars < 1 ||
      !Number.isFinite(targetPoints) || targetPoints <= 0 || !Number.isFinite(stopPoints) || stopPoints <= 0) {
    return { outcome: "INCOMPLETE", mfePoints: null, maePoints: null };
  }
  const entry = Number(rows[startIndex]?.c);
  if (!Number.isFinite(entry) || startIndex + horizonBars >= rows.length) return { outcome: "INCOMPLETE", mfePoints: null, maePoints: null };
  const target = direction > 0 ? entry + targetPoints : entry - targetPoints;
  const stop = direction > 0 ? entry - stopPoints : entry + stopPoints;
  let maxFavorable = 0, maxAdverse = 0;
  for (let offset = 1; offset <= horizonBars; offset++) {
    const prior = rows[startIndex + offset - 1], bar = rows[startIndex + offset];
    if (!bar || Number(bar.t) - Number(prior.t) !== FIVE_MIN || istDate(Number(bar.t)) !== istDate(Number(prior.t)) ||
        ![Number(bar.h), Number(bar.l)].every(Number.isFinite)) {
      return { outcome: "INCOMPLETE", mfePoints: null, maePoints: null };
    }
    const high = Number(bar.h), low = Number(bar.l);
    maxFavorable = Math.max(maxFavorable, direction > 0 ? high - entry : entry - low, 0);
    maxAdverse = Math.max(maxAdverse, direction > 0 ? entry - low : high - entry, 0);
    const targetTouched = direction > 0 ? high >= target : low <= target;
    const stopTouched = direction > 0 ? low <= stop : high >= stop;
    const excursion = { mfePoints: Number(maxFavorable.toFixed(2)), maePoints: Number(maxAdverse.toFixed(2)) };
    if (targetTouched && stopTouched) return { outcome: "AMBIGUOUS", ...excursion, outcomeBar: offset };
    if (targetTouched) return { outcome: "TARGET_FIRST", ...excursion, outcomeBar: offset };
    if (stopTouched) return { outcome: "STOP_FIRST", ...excursion, outcomeBar: offset };
  }
  return { outcome: "NO_HIT", mfePoints: Number(maxFavorable.toFixed(2)), maePoints: Number(maxAdverse.toFixed(2)) };
}

function createBarrierCounter() {
  return { signals: 0, targetFirst: 0, stopFirst: 0, ambiguous: 0, noHit: 0, incomplete: 0, sumMfe: 0, sumMae: 0, excursionSamples: 0 };
}
function recordBarrier(counter, rows, index, direction, horizonBars) {
  if (!direction) return;
  const result = evaluateNiftyBarrier({ rows, startIndex: index, direction, horizonBars });
  if (result.outcome === "INCOMPLETE") { counter.incomplete++; return; }
  counter.signals++;
  if (result.outcome === "TARGET_FIRST") counter.targetFirst++;
  else if (result.outcome === "STOP_FIRST") counter.stopFirst++;
  else if (result.outcome === "AMBIGUOUS") counter.ambiguous++;
  else counter.noHit++;
  if (Number.isFinite(result.mfePoints) && Number.isFinite(result.maePoints)) {
    counter.sumMfe += result.mfePoints; counter.sumMae += result.maePoints; counter.excursionSamples++;
  }
}
function summarizeBarrier(counter) {
  const n = counter.signals;
  return {
    rule: "NIFTY spot reference: +30 points target / -15 points adverse stop for bullish; reversed for bearish; first touch within the next horizon",
    signals: n, targetFirst: counter.targetFirst, stopFirst: counter.stopFirst,
    ambiguousSameCandle: counter.ambiguous, noTargetOrStop: counter.noHit, incompleteExcluded: counter.incomplete,
    targetBeforeStopPct: n ? Number((counter.targetFirst / n * 100).toFixed(1)) : null,
    stopBeforeTargetPct: n ? Number((counter.stopFirst / n * 100).toFixed(1)) : null,
    ambiguousPct: n ? Number((counter.ambiguous / n * 100).toFixed(1)) : null,
    noHitPct: n ? Number((counter.noHit / n * 100).toFixed(1)) : null,
    resolvedOnlyTargetPct: counter.targetFirst + counter.stopFirst
      ? Number((counter.targetFirst / (counter.targetFirst + counter.stopFirst) * 100).toFixed(1)) : null,
    targetBeforeStop95CI: wilsonInterval(counter.targetFirst, n),
    averageMFEPoints: counter.excursionSamples ? Number((counter.sumMfe / counter.excursionSamples).toFixed(2)) : null,
    averageMAEPoints: counter.excursionSamples ? Number((counter.sumMae / counter.excursionSamples).toFixed(2)) : null
  };
}
function predictionFeatures(prediction, timeframe) {
  const f = prediction?.frames?.[timeframe];
  if (!f) return null;
  const close = Number(f.close), volumeRatio = Number(f.volumeRatio);
  const features = [
    Number(f.score), Number(f.legacyScore),
    Number.isFinite(Number(f.rsi)) ? (Number(f.rsi) - 50) / 50 : 0,
    Number.isFinite(Number(f.rocPct)) ? Math.max(-1, Math.min(1, Number(f.rocPct))) : 0,
    Number.isFinite(Number(f.macdHistogram)) && close > 0 ? Math.max(-1, Math.min(1, Number(f.macdHistogram) / close * 100)) : 0,
    Number.isFinite(volumeRatio) && volumeRatio > 0 ? Math.max(-3, Math.min(3, Math.log(volumeRatio))) : 0
  ];
  return features.every(Number.isFinite) ? features : null;
}
function logistic(value) { return 1 / (1 + Math.exp(-Math.max(-25, Math.min(25, value)))); }
function fitLogisticRegression(examples) {
  if (!Array.isArray(examples) || examples.length < 80) return null;
  const dimension = examples[0]?.features?.length || 0;
  if (!dimension || examples.some(x => !Array.isArray(x.features) || x.features.length !== dimension)) return null;
  const positive = examples.reduce((sum, x) => sum + (x.label === 1 ? 1 : 0), 0), negative = examples.length - positive;
  if (!positive || !negative) return null;
  const means = Array.from({ length: dimension }, (_, j) => examples.reduce((sum, x) => sum + x.features[j], 0) / examples.length);
  const scales = means.map((m, j) => Math.sqrt(examples.reduce((sum, x) => sum + (x.features[j] - m) ** 2, 0) / examples.length) || 1);
  const normalized = examples.map(x => x.features.map((v, j) => Math.max(-5, Math.min(5, (v - means[j]) / scales[j]))));
  const weights = Array(dimension).fill(0);
  let bias = Math.log((positive + 0.5) / (negative + 0.5));
  for (let epoch = 0; epoch < 700; epoch++) {
    const gradients = Array(dimension).fill(0); let biasGradient = 0;
    for (let i = 0; i < normalized.length; i++) {
      let z = bias; for (let j = 0; j < dimension; j++) z += weights[j] * normalized[i][j];
      const error = logistic(z) - examples[i].label; biasGradient += error;
      for (let j = 0; j < dimension; j++) gradients[j] += error * normalized[i][j];
    }
    bias -= 0.12 * biasGradient / normalized.length;
    for (let j = 0; j < dimension; j++) weights[j] -= 0.12 * (gradients[j] / normalized.length + 0.02 * weights[j]);
  }
  return { means, scales, weights, bias, trainingWindows: examples.length };
}
function logisticProbability(model, features) {
  if (!model || !features || features.length !== model.weights.length) return null;
  let z = model.bias;
  for (let j = 0; j < features.length; j++) z += model.weights[j] * Math.max(-5, Math.min(5, (features[j] - model.means[j]) / model.scales[j]));
  return logistic(z);
}
function createProbabilityMetrics() {
  return { samples: 0, brierSum: 0, logLossSum: 0, probabilitySum: 0, observedUp: 0,
    bins: Array.from({ length: 5 }, (_, i) => ({ range: `${i * 20}-${(i + 1) * 20}%`, samples: 0, probabilitySum: 0, observedUp: 0 })) };
}
function recordProbabilityMetrics(m, probability, actual) {
  if (!Number.isFinite(probability)) return;
  const label = actual > 0 ? 1 : 0, p = Math.max(0.000001, Math.min(0.999999, probability));
  m.samples++; m.brierSum += (p - label) ** 2;
  m.logLossSum += -(label * Math.log(p) + (1 - label) * Math.log(1 - p));
  m.probabilitySum += p; m.observedUp += label;
  const bin = m.bins[Math.min(4, Math.floor(p * 5))];
  bin.samples++; bin.probabilitySum += p; bin.observedUp += label;
}
function summarizeProbabilityMetrics(m) {
  const n = m.samples;
  return {
    samples: n, brierScore: n ? Number((m.brierSum / n).toFixed(4)) : null,
    logLoss: n ? Number((m.logLossSum / n).toFixed(4)) : null,
    meanPredictedUpPct: n ? Number((m.probabilitySum / n * 100).toFixed(1)) : null,
    observedUpPct: n ? Number((m.observedUp / n * 100).toFixed(1)) : null,
    reliabilityBins: m.bins.map(b => ({
      range: b.range, samples: b.samples,
      meanPredictedUpPct: b.samples ? Number((b.probabilitySum / b.samples * 100).toFixed(1)) : null,
      observedUpPct: b.samples ? Number((b.observedUp / b.samples * 100).toFixed(1)) : null
    }))
  };
}

function runHorizonBacktest({ rows, holdoutStart, horizonBars, horizonMinutes }) {
  const selectionTimeframe = horizonMinutes === 15 ? "15M" : "30M";
  const calibrationAccumulator = createIndicatorAccumulator();
  const holdoutAccumulator = createIndicatorAccumulator();
  const logisticTrainingExamples = [];
  const calibrationWindowsByRegime = {};
  const holdoutByRegime = {};
  let calibrationWindows = 0;
  let holdoutWindows = 0;
  let skippedNonContiguous = 0;

  function predictAt(index) {
    const current = rows[index];
    // Historical backtest is NIFTY-only. Bank NIFTY live quote freshness is not
    // available for old bars, so no synthetic relative-strength input is injected.
    return buildNiftyDirection({
      niftyCandles: historicalPredictionWindow(rows, index),
      bankCandles: [],
      niftyQuote: null,
      now: (current.t + FIVE_MIN) * 1000
    });
  }

  function updateRegime(regimeMap, regime, predicted, legacyPredicted, baselinePredicted, selectedPredicted, actual) {
    if (!regimeMap[regime]) {
      regimeMap[regime] = {
        windows: 0,
        model: createForecastCounter(),
        legacy: createForecastCounter(),
        momentum: createForecastCounter(),
        selectedEnsemble: createForecastCounter()
      };
    }
    const bucket = regimeMap[regime];
    bucket.windows++;
    recordForecast(bucket.model, predicted, actual);
    recordForecast(bucket.legacy, legacyPredicted, actual);
    recordForecast(bucket.momentum, baselinePredicted, actual);
    recordForecast(bucket.selectedEnsemble, selectedPredicted, actual);
  }

  // Calibration uses only data before the final 30% chronological blind holdout.
  for (let i = 700; i + horizonBars < holdoutStart; i += horizonBars) {
    const current = rows[i], target = rows[i + horizonBars];
    if (target.t - current.t !== horizonMinutes * 60 || istDate(target.t) !== istDate(current.t)) continue;
    const actual = target.c > current.c ? 1 : target.c < current.c ? -1 : 0;
    if (!actual) continue;
    const prediction = predictAt(i);
    const features = predictionFeatures(prediction, selectionTimeframe);
    if (features) logisticTrainingExamples.push({ features, label: actual > 0 ? 1 : 0 });
    calibrationWindows++;
    recordIndicatorWindow(calibrationAccumulator, prediction, actual);
    const regime = marketRegimeFromPrediction(prediction);
    if (!calibrationWindowsByRegime[regime]) calibrationWindowsByRegime[regime] = 0;
    calibrationWindowsByRegime[regime]++;
  }

  const calibrationIndicators = summarizeIndicatorAccumulator(calibrationAccumulator, calibrationWindows);
  const minCalibrationSignals = Math.max(30, Math.ceil(calibrationWindows * 0.25));
  const candidates = (calibrationIndicators[selectionTimeframe] || [])
    .filter(x => x.signals >= minCalibrationSignals && x.accuracy95CI?.lowerPct > 50)
    .sort((a, b) => (b.accuracy95CI?.lowerPct ?? 0) - (a.accuracy95CI?.lowerPct ?? 0)
      || (b.accuracyPct ?? 0) - (a.accuracyPct ?? 0));
  // Limit correlated duplicates: no more than two candidates from one indicator family.
  const selectedIndicators = [];
  const groupCounts = {};
  for (const item of candidates) {
    if ((groupCounts[item.group] || 0) >= 2) continue;
    selectedIndicators.push({
      name: item.name,
      group: item.group,
      accuracyPct: item.accuracyPct,
      lowerConfidenceBoundPct: item.accuracy95CI.lowerPct,
      signals: item.signals,
      weight: Number(Math.max(0.25, item.accuracy95CI.lowerPct - 50).toFixed(2))
    });
    groupCounts[item.group] = (groupCounts[item.group] || 0) + 1;
    if (selectedIndicators.length === 5) break;
  }

  const logisticModel = fitLogisticRegression(logisticTrainingExamples);
  const logisticCounter = createForecastCounter();
  const logisticBarrierCounter = createBarrierCounter();
  const probabilityMetrics = createProbabilityMetrics();
  const barrierCounters = { model: createBarrierCounter(), legacyModel: createBarrierCounter(), momentumBaseline: createBarrierCounter(), selectedEnsemble: createBarrierCounter() };
  const holdoutBarrierByRegime = {};
  const modelCounter = createForecastCounter();
  const legacyCounter = createForecastCounter();
  const momentumCounter = createForecastCounter();
  const selectedCounter = createForecastCounter();
  const bullish = { signals: 0, hits: 0 };
  const bearish = { signals: 0, hits: 0 };
  const selectedBullish = { signals: 0, hits: 0 };
  const selectedBearish = { signals: 0, hits: 0 };
  const holdoutDays = new Set();
  const outcomes = { up: 0, down: 0, flat: 0 };

  for (let i = Math.max(700, holdoutStart); i + horizonBars < Math.min(rows.length, holdoutEnd); i += horizonBars) {
    const current = rows[i], target = rows[i + horizonBars];
    if (target.t - current.t !== horizonMinutes * 60 || istDate(target.t) !== istDate(current.t)) {
      skippedNonContiguous++;
      continue;
    }
    holdoutWindows++;
    holdoutDays.add(istDate(current.t));
    const actual = target.c > current.c ? 1 : target.c < current.c ? -1 : 0;
    if (!actual) {
      outcomes.flat++;
      continue;
    }
    if (actual > 0) outcomes.up++; else outcomes.down++;

    const prediction = predictAt(i);
    recordIndicatorWindow(holdoutAccumulator, prediction, actual);
    const predicted = prediction.direction === "BULLISH" ? 1 : prediction.direction === "BEARISH" ? -1 : 0;
    const legacyPredicted = prediction.legacyDirection === "BULLISH" ? 1 : prediction.legacyDirection === "BEARISH" ? -1 : 0;
    const prior = rows[i - horizonBars];
    const baselinePredicted = prior && current.t - prior.t === horizonMinutes * 60
      && istDate(prior.t) === istDate(current.t)
      ? (current.c > prior.c ? 1 : current.c < prior.c ? -1 : 0) : 0;

    let selectedPredicted = 0;
    if (selectedIndicators.length >= 3) {
      const values = [...(prediction.frames?.[selectionTimeframe]?.indicators || []), ...(prediction.frames?.[selectionTimeframe]?.advancedIndicators || [])];
      const byName = new Map(values.map(x => [x.name, x.signal]));
      let weightedVote = 0, totalWeight = 0, active = 0;
      for (const item of selectedIndicators) {
        const vote = byName.get(item.name);
        if (vote !== 1 && vote !== -1) continue;
        weightedVote += vote * item.weight;
        totalWeight += item.weight;
        active++;
      }
      const ensembleScore = totalWeight ? weightedVote / totalWeight : 0;
      selectedPredicted = active >= 3 && ensembleScore >= 0.30 ? 1
        : active >= 3 && ensembleScore <= -0.30 ? -1 : 0;
    }

    const logisticFeatures = predictionFeatures(prediction, selectionTimeframe);
    const logisticUpProbability = logisticProbability(logisticModel, logisticFeatures);
    const logisticPredicted = logisticUpProbability === null ? 0
      : logisticUpProbability >= 0.55 ? 1 : logisticUpProbability <= 0.45 ? -1 : 0;
    if (logisticUpProbability !== null) recordProbabilityMetrics(probabilityMetrics, logisticUpProbability, actual);

    recordForecast(modelCounter, predicted, actual);
    recordForecast(legacyCounter, legacyPredicted, actual);
    recordForecast(momentumCounter, baselinePredicted, actual);
    recordForecast(selectedCounter, selectedPredicted, actual);
    recordForecast(logisticCounter, logisticPredicted, actual);

    const barrierSignals = { model: predicted, legacyModel: legacyPredicted, momentumBaseline: baselinePredicted, selectedEnsemble: selectedPredicted, logisticRegression: logisticPredicted };
    const currentRegime = marketRegimeFromPrediction(prediction);
    if (!holdoutBarrierByRegime[currentRegime]) holdoutBarrierByRegime[currentRegime] = {
      model: createBarrierCounter(), legacyModel: createBarrierCounter(), momentumBaseline: createBarrierCounter(),
      selectedEnsemble: createBarrierCounter(), logisticRegression: createBarrierCounter()
    };
    for (const [name, direction] of Object.entries(barrierSignals)) {
      if (!direction) continue;
      recordBarrier(name === "logisticRegression" ? logisticBarrierCounter : barrierCounters[name], rows, i, direction, horizonBars);
      recordBarrier(holdoutBarrierByRegime[currentRegime][name], rows, i, direction, horizonBars);
    }
    if (predicted > 0) {
      bullish.signals++;
      if (predicted === actual) bullish.hits++;
    } else if (predicted < 0) {
      bearish.signals++;
      if (predicted === actual) bearish.hits++;
    }
    if (selectedPredicted > 0) {
      selectedBullish.signals++;
      if (selectedPredicted === actual) selectedBullish.hits++;
    } else if (selectedPredicted < 0) {
      selectedBearish.signals++;
      if (selectedPredicted === actual) selectedBearish.hits++;
    }
    updateRegime(holdoutByRegime, marketRegimeFromPrediction(prediction),
      predicted, legacyPredicted, baselinePredicted, selectedPredicted, actual);
  }

  const holdoutIndicators = summarizeIndicatorAccumulator(holdoutAccumulator, holdoutWindows);
  const selectedEnsemble = {
    available: selectedIndicators.length >= 3,
    selectionTimeframe,
    selectedCount: selectedIndicators.length,
    selectedNames: selectedIndicators.map(x => x.name),
    selectedIndicators,
    signals: selectedCounter.signals,
    coveragePct: holdoutWindows ? Number((selectedCounter.signals / holdoutWindows * 100).toFixed(1)) : 0,
    hits: selectedCounter.hits,
    misses: selectedCounter.signals - selectedCounter.hits,
    accuracyPct: selectedCounter.signals ? Number((selectedCounter.hits / selectedCounter.signals * 100).toFixed(1)) : null,
    accuracy95CI: wilsonInterval(selectedCounter.hits, selectedCounter.signals),
    bullish: { signals: selectedBullish.signals, hits: selectedBullish.hits,
      accuracyPct: selectedBullish.signals ? Number((selectedBullish.hits / selectedBullish.signals * 100).toFixed(1)) : null },
    bearish: { signals: selectedBearish.signals, hits: selectedBearish.hits,
      accuracyPct: selectedBearish.signals ? Number((selectedBearish.hits / selectedBearish.signals * 100).toFixed(1)) : null },
    rule: "Candidates require at least 30 calibration signals and a calibration 95% Wilson lower bound above 50%; at most two candidates per indicator family; at least three active votes and a weighted vote of >= 0.30 or <= -0.30. Research only."
  };

  const barrierAnalysis = Object.fromEntries(Object.entries(barrierCounters).map(([name, counter]) => [name, summarizeBarrier(counter)]));
  barrierAnalysis.logisticRegression = summarizeBarrier(logisticBarrierCounter);
  const barrierRegimes = Object.fromEntries(Object.entries(holdoutBarrierByRegime).map(([regime, values]) => [
    regime, Object.fromEntries(Object.entries(values).map(([name, counter]) => [name, summarizeBarrier(counter)]))
  ]));
  const logisticRegression = {
    available: Boolean(logisticModel), model: "L2-regularized logistic regression baseline",
    trainingWindows: logisticModel?.trainingWindows ?? 0,
    thresholds: { bullishAtOrAbove: 0.55, bearishAtOrBelow: 0.45, otherwise: "WAIT" },
    direction: summarizeForecast(logisticCounter, holdoutWindows),
    probabilityCalibration: summarizeProbabilityMetrics(probabilityMetrics),
    barrier: barrierAnalysis.logisticRegression,
    note: "Fit only on the chronological calibration segment; probability quality is assessed on the untouched holdout. Research only; not a production signal."
  };

  const regimeSummary = {};
  for (const [name, value] of Object.entries(holdoutByRegime)) {
    regimeSummary[name] = {
      windows: value.windows,
      model: summarizeForecast(value.model, value.windows),
      legacy: summarizeForecast(value.legacy, value.windows),
      momentum: summarizeForecast(value.momentum, value.windows),
      selectedEnsemble: summarizeForecast(value.selectedEnsemble, value.windows)
    };
  }

  return {
    horizonMinutes,
    selectionTimeframe,
    sample: {
      calibrationWindows,
      holdoutWindows,
      holdoutTradingDays: holdoutDays.size,
      skippedNonContiguousWindows: skippedNonContiguous,
      outcomes,
      calibrationRegimes: calibrationWindowsByRegime
    },
    model: summarizeForecast(modelCounter, holdoutWindows),
    legacyModel: summarizeForecast(legacyCounter, holdoutWindows),
    momentumBaseline: summarizeForecast(momentumCounter, holdoutWindows),
    bullish: {
      ...bullish,
      accuracyPct: bullish.signals ? Number((bullish.hits / bullish.signals * 100).toFixed(1)) : null
    },
    bearish: {
      ...bearish,
      accuracyPct: bearish.signals ? Number((bearish.hits / bearish.signals * 100).toFixed(1)) : null
    },
    indicatorDiagnostics: {
      target: "Indicators are scored against the next horizon close-to-close move. Signals are independent per timeframe; zero/neutral votes are not counted.",
      calibration: { windows: calibrationWindows, byTimeframe: calibrationIndicators },
      selectedIndicators,
      blindHoldout: { windows: holdoutWindows, byTimeframe: holdoutIndicators },
      selectedEnsemble
    },
    marketRegimes: regimeSummary,
    barrierAnalysis: { targetPoints: 30, stopPoints: 15, horizonMinutes, signals: barrierAnalysis, byMarketRegime: barrierRegimes,
      method: "Only subsequent completed 5-minute bars are checked. First target/stop touch determines outcome; both touched in the same candle are AMBIGUOUS and no hit within the horizon is NO_HIT." },
    logisticRegression,
    caveat: "Historical research only. Close-to-close direction and 15/30-minute 30-point-target/15-point-stop spot-index barrier tests are separate metrics. Charges, slippage, option premium, execution queue and tradable P&L are not modelled. Same-candle target/stop is ambiguous. No live weights are changed."
  };
}


function createTopDownResult() {
  return {
    eligibleWindows: 0,
    alignedSignals: 0,
    direction: createForecastCounter(),
    barrier: createBarrierCounter(),
    byRegime: {}
  };
}
function summarizeTopDown(value) {
  const barrier = summarizeBarrier(value.barrier);
  const conservativeGrossPoints = value.barrier.targetFirst * 30
    - (value.barrier.stopFirst + value.barrier.ambiguous) * 15;
  const byMarketRegime = Object.fromEntries(Object.entries(value.byRegime).map(([regime, bucket]) => {
    const gross = bucket.barrier.targetFirst * 30
      - (bucket.barrier.stopFirst + bucket.barrier.ambiguous) * 15;
    return [regime, {
      eligibleWindows: bucket.eligibleWindows,
      alignedSignals: bucket.alignedSignals,
      direction: summarizeForecast(bucket.direction, bucket.eligibleWindows),
      barrier: summarizeBarrier(bucket.barrier),
      conservativeGrossPointEquivalent: gross,
      conservativeGrossPointsPerSignal: bucket.barrier.signals
        ? Number((gross / bucket.barrier.signals).toFixed(2)) : null
    }];
  }));
  return {
    eligibleWindows: value.eligibleWindows,
    alignedSignals: value.alignedSignals,
    direction: summarizeForecast(value.direction, value.eligibleWindows),
    barrier,
    conservativeGrossPointEquivalent: conservativeGrossPoints,
    conservativeGrossPointsPerSignal: value.barrier.signals
      ? Number((conservativeGrossPoints / value.barrier.signals).toFixed(2)) : null,
    conservativeGrossRPerSignal: value.barrier.signals
      ? Number((conservativeGrossPoints / value.barrier.signals / 15).toFixed(3)) : null,
    byMarketRegime,
    note: "Ambiguous same-candle touches are conservatively counted as stop losses for gross point-equivalent; no-hit outcomes are zero. Excludes all fees, slippage, futures basis, option premium and execution effects."
  };
}

function runTopDownAlignmentBacktest({ rows, holdoutStart, holdoutEnd = rows.length, horizonBars, horizonMinutes }) {
  const results = {
    biasSetup: createTopDownResult(),
    biasSetupEntry: createTopDownResult()
  };
  let skippedNonContiguous = 0;
  for (let i = Math.max(700, holdoutStart); i + horizonBars < rows.length; i += horizonBars) {
    const current = rows[i], target = rows[i + horizonBars];
    if (target.t - current.t !== horizonMinutes * 60 || istDate(target.t) !== istDate(current.t)) {
      skippedNonContiguous++;
      continue;
    }
    for (const result of Object.values(results)) result.eligibleWindows++;
    const prediction = buildNiftyDirection({
      niftyCandles: historicalPredictionWindow(rows, i),
      bankCandles: [],
      niftyQuote: null,
      now: (current.t + FIVE_MIN) * 1000
    });
    const regime = marketRegimeFromPrediction(prediction);
    for (const result of Object.values(results)) {
      if (!result.byRegime[regime]) result.byRegime[regime] = {
        eligibleWindows: 0, alignedSignals: 0,
        direction: createForecastCounter(), barrier: createBarrierCounter()
      };
      result.byRegime[regime].eligibleWindows++;
    }
    const actual = target.c > current.c ? 1 : target.c < current.c ? -1 : 0;
    if (!actual) continue;
    const bias = sign(Number(prediction.frames?.["30M"]?.score));
    const setup = sign(Number(prediction.frames?.["15M"]?.score));
    const entry = sign(Number(prediction.frames?.["5M"]?.score));

    if (bias && setup && bias === setup) {
      const result = results.biasSetup;
      result.alignedSignals++;
      const biasBucket = result.byRegime[regime];
      biasBucket.alignedSignals++;
      recordForecast(result.direction, bias, actual);
      recordForecast(biasBucket.direction, bias, actual);
      recordBarrier(result.barrier, rows, i, bias, horizonBars);
      recordBarrier(biasBucket.barrier, rows, i, bias, horizonBars);
      if (entry && entry === bias) {
        const strict = results.biasSetupEntry;
        strict.alignedSignals++;
        const strictBucket = strict.byRegime[regime];
        strictBucket.alignedSignals++;
        recordForecast(strict.direction, entry, actual);
        recordForecast(strictBucket.direction, entry, actual);
        recordBarrier(strict.barrier, rows, i, entry, horizonBars);
        recordBarrier(strictBucket.barrier, rows, i, entry, horizonBars);
      }
    }
  }
  return {
    horizonMinutes,
    method: "30M frame score sets the bias; 15M score must agree for setup; optional 5M score must also agree for strict entry. Fixed ±0.15 score threshold; no threshold tuning on the holdout.",
    skippedNonContiguousWindows: skippedNonContiguous,
    biasSetup: summarizeTopDown(results.biasSetup),
    biasSetupEntry: summarizeTopDown(results.biasSetupEntry)
  };
}


function firstRowAtOrAfterDate(rows, dateText) {
  const boundary = Date.parse(`${dateText}T00:00:00Z`) / 1000;
  let low = 0, high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (rows[middle].t < boundary) low = middle + 1;
    else high = middle;
  }
  return low;
}

function runAnnualTopDownForwardValidation(rows) {
  if (rows.length < 1500) return { method: "Fixed ±0.15 score threshold; no tuning on annual holdout folds.", folds: [] };
  const firstYear = Number(istDate(rows[0].t).slice(0, 4)) + 1;
  const lastYear = Number(istDate(rows.at(-1).t).slice(0, 4));
  const folds = [];
  for (let year = firstYear; year <= lastYear; year++) {
    const holdoutStart = firstRowAtOrAfterDate(rows, `${year}-01-01`);
    const holdoutEnd = firstRowAtOrAfterDate(rows, `${year + 1}-01-01`);
    if (holdoutStart < 700 || holdoutEnd - holdoutStart < 300) continue;
    const fifteen = runTopDownAlignmentBacktest({
      rows, holdoutStart, holdoutEnd, horizonBars: 3, horizonMinutes: 15
    });
    const thirty = runTopDownAlignmentBacktest({
      rows, holdoutStart, holdoutEnd, horizonBars: 6, horizonMinutes: 30
    });
    folds.push({
      year,
      testStart: istDate(rows[holdoutStart].t),
      testEnd: istDate(rows[Math.max(holdoutStart, holdoutEnd - 1)].t),
      "15M": fifteen,
      "30M": thirty
    });
  }
  return {
    method: "Annual chronological forward folds. Each year is scored only inside that year's unseen block; 30M bias / 15M setup / 5M entry rule and ±0.15 score threshold are frozen. No parameters are tuned on the annual test block.",
    warmup: "The indicator engine uses only the latest 3,200 completed 5-minute candles at each historical decision point; no candle after the decision point is used.",
    folds
  };
}

export function backtestNiftyDirection({niftyCandles,bankCandles=[]}) {
  const rows = normalizeCandles(niftyCandles, Infinity);
  if (rows.length < 700) return { status: "INSUFFICIENT_HISTORY", sourceBars: rows.length, holdoutWindows: 0 };
  const holdoutStart = Math.floor(rows.length * 0.7);
  const fifteen = runHorizonBacktest({ rows, holdoutStart, horizonBars: 3, horizonMinutes: 15 });
  const thirty = runHorizonBacktest({ rows, holdoutStart, horizonBars: 6, horizonMinutes: 30 });
  const topDownFifteen = runTopDownAlignmentBacktest({ rows, holdoutStart, horizonBars: 3, horizonMinutes: 15 });
  const topDownThirty = runTopDownAlignmentBacktest({ rows, holdoutStart, horizonBars: 6, horizonMinutes: 30 });
  const annualForwardValidation = runAnnualTopDownForwardValidation(rows);
  const bankRows = normalizeCandles(bankCandles, Infinity);
  return {
    status: "BLIND_HOLDOUT_COMPLETE",
    instrument: "NIFTY",
    dataSource: "PROVIDER_HISTORICAL_5M",
    evaluation: "15M/30M close-to-close direction plus separate forward 15M/30M NIFTY spot barrier test (30-point target / 15-point adverse stop)",
    method: {
      split: "Chronological first 70% calibration / final 30% blind holdout",
      horizons: [15, 30],
      candlesUsed: "Only completed 5-minute candles available at each prediction point; historical indicators use a rolling 3,200-candle context window to keep the full multi-year test computationally bounded",
      sessionRule: "Each outcome must be exactly 3 or 6 five-minute bars later in the same NSE session",
      quoteHandling: "No synthetic live quote; historical candles only",
      marketRegime: "30M ADX: TRENDING >=25, RANGING <20, otherwise TRANSITION",
      selection: "Indicators selected only from calibration data; candidate sets frozen before the blind holdout",
      barrierTest: "For each non-neutral direction, test the next 3 or 6 completed 5-minute candles for +30/-15 NIFTY index points; ambiguous same-candle touches are counted as non-wins",
      logisticBaseline: "L2-regularized logistic regression trained only on calibration windows; 55/45 directional thresholds; Brier score and log loss on blind holdout",
      regimes: "Barrier outcomes are separated by TRENDING / RANGING / TRANSITION regime"
    },
    sample: {
      sourceBars: rows.length,
      calibrationBars: holdoutStart,
      holdoutBars: rows.length - holdoutStart,
      eligibleWindows: fifteen.sample.holdoutWindows,
      holdoutTradingDays: fifteen.sample.holdoutTradingDays,
      skippedNonContiguousWindows: fifteen.sample.skippedNonContiguousWindows,
      calibrationWindows: fifteen.sample.calibrationWindows,
      thirtyMinuteWindows: thirty.sample.holdoutWindows
    },
    model: fifteen.model,
    momentumBaseline: fifteen.momentumBaseline,
    legacyModel: fifteen.legacyModel,
    indicatorDiagnostics: {
      target: fifteen.indicatorDiagnostics.target,
      calibration: fifteen.indicatorDiagnostics.calibration,
      selected15mIndicators: fifteen.indicatorDiagnostics.selectedIndicators,
      blindHoldout: fifteen.indicatorDiagnostics.blindHoldout,
      selectedEnsemble: fifteen.indicatorDiagnostics.selectedEnsemble
    },
    horizonAnalysis: {
      "15M": fifteen,
      "30M": thirty
    },
    topDownAlignment: {
      "15M": topDownFifteen,
      "30M": topDownThirty
    },
    annualForwardValidation,
    marketRegimes: {
      "15M": fifteen.marketRegimes,
      "30M": thirty.marketRegimes
    },
    indicatorSet: {
      coreCount:30,
      advancedCount:9,
      count:39,
      advancedNames:["TV · SSL Channel (10)","TV · QQE MOD-style dual RSI","TV · Waddah Attar Explosion","TV · Squeeze Momentum","TV · WaveTrend","TV · Choppiness Index","TV · Vortex Indicator","TV · ALMA 9","TV · Chande Kroll Stop-style"],
      names: ["SMA 20","SMA 50","EMA 9","EMA 21","EMA 50","EMA 100","MACD","RSI 14","Stochastic 14","Stoch RSI","CCI 20","Williams %R","ROC 12","Momentum 10","ADX / DI 14","Aroon 25","Ichimoku Cloud","Supertrend 10,3","Parabolic SAR","Bollinger %B 20,2","BB Squeeze Breakout","Keltner Channel","Donchian 20","ATR 14 Regime","Classic Pivot","Session VWAP","OBV Slope","MFI 14","Chaikin Money Flow 20","Chaikin ADL Oscillator"],
      weighting: "Live core model unchanged: Trend 35%, Momentum 30%, Breakout 20%, Volume/Flow 15%; nine advanced TradingView-style indicators are research-only."
    },
    caveat: "Accuracy is based on historical close-to-close direction and does not establish future profitability, SL/target performance or calibrated probability. The nine advanced TradingView-style calculations are independent implementations of published concepts, not official TradingView data or copied Pine scripts. Research-only; no live production weights are changed."
  };
}
