const IST = "Asia/Kolkata";
const FIVE_MIN = 300;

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

export function strictAlignmentDirection(frames, key="score", highVolatility=false) {
  const side30=sign(Number(frames?.["30M"]?.[key]));
  const side15=sign(Number(frames?.["15M"]?.[key]));
  const side5=sign(Number(frames?.["5M"]?.[key]));
  if(highVolatility||side30===0||side15!==side30||side5!==side30)return "WAIT";
  return side30===1?"BULLISH":"BEARISH";
}

export function buildNiftyDirection({niftyCandles, bankCandles=[], niftyQuote, bankQuote=null, vixQuote=null, quoteFetchedAt=null, marketSessionLikely=true, now=Date.now()}) {
  const nowSeconds=now/1000;
  const n5=normalizeCandles(niftyCandles,nowSeconds);
  const b5=normalizeCandles(bankCandles,nowSeconds);
  const frames={
    "5M":metrics(n5),
    "15M":metrics(aggregateCandles(n5,15)),
    "30M":metrics(aggregateCandles(n5,30)),
    "1H":metrics(aggregateCandles(n5,60))
  };
  // FYERS Quotes API "tt" is documented as Today's time, not a reliable
  // intraday last-trade timestamp. Use the server-side successful snapshot
  // receipt time for freshness, and keep "tt" only as a same-UTC-day guard.
  const quoteTime=Number(niftyQuote?.tt||niftyQuote?.timestamp||0);
  const quoteDate=quoteTime>0?new Date(quoteTime*1000).toISOString().slice(0,10):null;
  const todayUtc=new Date(now).toISOString().slice(0,10);
  const quoteDayCurrent=quoteDate===todayUtc;
  const fetchedAtMs=typeof quoteFetchedAt==="string"?Date.parse(quoteFetchedAt):Number(quoteFetchedAt);
  const quoteAgeRaw=Number.isFinite(fetchedAtMs)&&fetchedAtMs>0?(now-fetchedAtMs)/1000:null;
  const quoteAgeSec=quoteAgeRaw===null?null:Number(Math.max(0,quoteAgeRaw).toFixed(1));
  // 30M bias + 15M setup + 5M entry are required. 1H is context only.
  const coreFrames=["5M","15M","30M"];
  const enough=coreFrames.every(key=>Boolean(frames[key]))&&n5.length>=240;
  const quotePrice=Number(niftyQuote?.lp);
  const quoteFresh=quoteAgeRaw!==null&&quoteAgeRaw>=-5&&quoteAgeRaw<=15&&quoteDayCurrent&&Number.isFinite(quotePrice)&&quotePrice>0;
  const bankPrice=Number(bankQuote?.lp);
  const bankFresh=quoteFresh&&Number.isFinite(bankPrice)&&bankPrice>0;
  const vix=Number(vixQuote?.lp),vixChp=Number(vixQuote?.chp);
  // Renormalize the core timeframe weights; 1H must not contribute to direction.
  const weights={"5M":0.15,"15M":0.25,"30M":0.35};
  const coreWeightTotal=Object.values(weights).reduce((sum,weight)=>sum+weight,0);
  let score=0,legacyScore=0,direction="WAIT",legacyDirection="WAIT",status="WAIT_DATA",signalReady=false;
  const reasons=[];
  if(enough){
    score=Object.entries(weights).reduce((sum,[k,w])=>sum+frames[k].score*w,0)/coreWeightTotal;
    legacyScore=Object.entries(weights).reduce((sum,[k,w])=>sum+frames[k].legacyScore*w,0)/coreWeightTotal;
    const highVol=(Number.isFinite(vix)&&vix>=25)||(Number.isFinite(vixChp)&&vixChp>=10);
    const decide=key=>strictAlignmentDirection(frames,key,highVol);
    const candidateDirection=decide("score");
    const candidateLegacyDirection=decide("legacyScore");
    signalReady=quoteFresh&&marketSessionLikely;
    direction=signalReady?candidateDirection:"WAIT";
    legacyDirection=signalReady?candidateLegacyDirection:"WAIT";
    const s15=sign(frames["15M"].score),s30=sign(frames["30M"].score),s5=sign(frames["5M"].score);
    if(!(s30!==0&&s15===s30))reasons.push("30M_BIAS_AND_15M_SETUP_NOT_ALIGNED");
    if(!(s30!==0&&s5===s30))reasons.push("30M_BIAS_AND_5M_ENTRY_NOT_ALIGNED");
    if(highVol)reasons.push("HIGH_VOLATILITY_FILTER");
    status=signalReady?"VERIFIED_FYERS_DATA":!quoteFresh?"LAST_CLOSED_DATA":"MARKET_CLOSED";
    if(!quoteFresh)reasons.push("NIFTY_QUOTE_MISSING_OR_STALE","USING_LAST_COMPLETED_CANDLES");
    else if(!marketSessionLikely)reasons.push("MARKET_SESSION_CLOSED");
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
    checkedAt:new Date(now).toISOString(),quoteAgeSec:quoteAgeSec===null?null:Number(quoteAgeSec.toFixed(1)),quoteDate,quoteDayCurrent,
    lastClosedAt:n5.length?new Date((n5.at(-1).t+FIVE_MIN)*1000).toISOString():null,
    lastClosedPrice:n5.length?n5.at(-1).c:null,quoteFresh,signalReady,marketSessionLikely,candles5m:n5.length,frames,
    timeframeRoles:{"30M":"BIAS","15M":"SETUP","5M":"ENTRY","1H":"CONTEXT_ONLY"},
    contextWarnings:frames["1H"]?[]:["1H_CONTEXT_UNAVAILABLE"],
    indicators:frames["5M"]?.indicators||[],indicatorCount:frames["5M"]?.indicatorCount||0,
    advancedIndicators:frames["5M"]?.advancedIndicators||[],advancedIndicatorCount:frames["5M"]?.advancedIndicatorCount||0,
    bankRelativeStrength15mPct:bankRelative,indiaVix:Number.isFinite(vix)?vix:null,reasons,
    note:!quoteFresh?"WAIT · FYERS NIFTY quote is stale or unavailable; live direction is blocked. Last completed candles are for reference only.":!marketSessionLikely?"WAIT · NSE market session is closed; live direction is disabled.":direction==="WAIT"?(reasons.includes("HIGH_VOLATILITY_FILTER")?"WAIT · high-volatility filter active.":"WAIT · 30M bias, 15M setup and 5M entry must all align."):"30M bias, 15M setup and 5M entry aligned. Directional bias only; not an order or guaranteed outcome."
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

// Entry is next 5-minute open; same-bar target/stop ambiguity is conservatively scored as stop.
export function evaluateBarrierEvent(futureCandles,direction,entryPrice,{targetPoints=30,stopPoints=15}={}){
 if(![1,-1].includes(direction)||!Number.isFinite(Number(entryPrice))||!Array.isArray(futureCandles)||!futureCandles.length)return null;
 const entry=Number(entryPrice),target=entry+direction*targetPoints,stop=entry-direction*stopPoints;let mfe=0,mae=0;
 for(const c of futureCandles){const o=Number(c.o??c.open),h=Number(c.h??c.high),l=Number(c.l??c.low);if(![o,h,l].every(Number.isFinite)||h<l)continue;
  mfe=Math.max(mfe,direction===1?h-entry:entry-l);mae=Math.max(mae,direction===1?entry-l:h-entry);
  const gapStop=direction===1?o<=stop:o>=stop,gapTarget=direction===1?o>=target:o<=target;
  const sl=gapStop||(direction===1?l<=stop:h>=stop),tp=gapTarget||(direction===1?h>=target:l<=target);
  if(sl&&tp)return{outcome:"STOP_FIRST_SAME_CANDLE",points:-stopPoints,sameCandleBoth:true,maxFavorablePoints:mfe,maxAdversePoints:mae};
  if(sl){const fill=gapStop?o:stop;return{outcome:"STOP_LOSS",points:direction*(fill-entry),sameCandleBoth:false,maxFavorablePoints:mfe,maxAdversePoints:mae};}
  if(tp)return{outcome:"TARGET_HIT",points:targetPoints,sameCandleBoth:false,maxFavorablePoints:mfe,maxAdversePoints:mae};
 }
 const close=Number(futureCandles.at(-1)?.c??futureCandles.at(-1)?.close);if(!Number.isFinite(close))return null;
 return{outcome:"TIME_EXIT",points:direction*(close-entry),sameCandleBoth:false,maxFavorablePoints:mfe,maxAdversePoints:mae};
}
function createBarrierCounter(){return{signals:0,targetHits:0,stopHits:0,timeExits:0,sameCandleBoth:0,points:0,favorable:0,adverse:0};}
function recordBarrierOutcome(counter,direction,bars){if(direction!==1&&direction!==-1)return;const result=evaluateBarrierEvent(bars,direction,Number(bars?.[0]?.o));if(!result)return;counter.signals++;if(result.outcome==="TARGET_HIT")counter.targetHits++;else if(result.outcome==="STOP_LOSS"||result.outcome==="STOP_FIRST_SAME_CANDLE")counter.stopHits++;else counter.timeExits++;if(result.sameCandleBoth)counter.sameCandleBoth++;counter.points+=result.points;counter.favorable+=result.maxFavorablePoints;counter.adverse+=result.maxAdversePoints;}
function summarizeBarrierCounter(c){const resolved=c.targetHits+c.stopHits;return{signals:c.signals,targetHits:c.targetHits,stopHits:c.stopHits,timeExits:c.timeExits,sameCandleBothCountedAsStop:c.sameCandleBoth,targetHitPctOfSignals:c.signals?Number((c.targetHits/c.signals*100).toFixed(1)):null,resolvedHitRatePct:resolved?Number((c.targetHits/resolved*100).toFixed(1)):null,resolvedHitRate95CI:wilsonInterval(c.targetHits,resolved),averageGrossUnderlyingPoints:c.signals?Number((c.points/c.signals).toFixed(2)):null,averageMFEPoints:c.signals?Number((c.favorable/c.signals).toFixed(2)):null,averageMAEPoints:c.signals?Number((c.adverse/c.signals).toFixed(2)):null};}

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


export function evaluateDirectionalPath({
  rows, startIndex, horizonBars, direction, stopPoints=15, targetPoints=30
}={}) {
  const side=direction===1||direction==="BULLISH"?1:
    direction===-1||direction==="BEARISH"?-1:0;
  if(!Array.isArray(rows)||!Number.isInteger(startIndex)||!Number.isInteger(horizonBars)||
    horizonBars<1||startIndex<0||startIndex+horizonBars>=rows.length||!side||
    !Number.isFinite(stopPoints)||stopPoints<=0||!Number.isFinite(targetPoints)||targetPoints<=0) return null;
  const entry=Number(rows[startIndex]?.c);
  if(!Number.isFinite(entry)||entry<=0)return null;
  const stop=entry-side*stopPoints,target=entry+side*targetPoints;
  let mfe=0,mae=0,exitPrice=null,exitIndex=null,outcome="TIMEOUT";
  for(let i=startIndex+1;i<=startIndex+horizonBars;i++){
    const candle=rows[i],high=Number(candle?.h),low=Number(candle?.l);
    if(!Number.isFinite(high)||!Number.isFinite(low)||high<low)return null;
    mfe=Math.max(mfe,side===1?high-entry:entry-low);
    mae=Math.max(mae,side===1?entry-low:high-entry);
    const targetHit=side===1?high>=target:low<=target;
    const stopHit=side===1?low<=stop:high>=stop;
    if(targetHit&&stopHit){
      outcome="AMBIGUOUS";
      exitPrice=stop;
      exitIndex=i;
      break;
    }
    if(stopHit){
      outcome="LOSS";
      exitPrice=stop;
      exitIndex=i;
      break;
    }
    if(targetHit){
      outcome="WIN";
      exitPrice=target;
      exitIndex=i;
      break;
    }
  }
  if(exitPrice===null){
    exitIndex=startIndex+horizonBars;
    exitPrice=Number(rows[exitIndex]?.c);
    if(!Number.isFinite(exitPrice))return null;
  }
  return {
    outcome,side,entry,stop,target,exitPrice,exitIndex,
    barsHeld:exitIndex-startIndex,
    pnlPoints:Number((side*(exitPrice-entry)).toFixed(2)),
    mfePoints:Number(Math.max(0,mfe).toFixed(2)),
    maePoints:Number(Math.max(0,mae).toFixed(2)),
    ambiguousPolicy:outcome==="AMBIGUOUS"?"CONSERVATIVE_STOP_FIRST":null
  };
}

function riskFeatures(prediction,side){
  const frames=prediction?.frames||{};
  const frame=(name,key)=>Number(frames[name]?.[key]||0);
  const group=(name,key)=>Number(frames[name]?.indicatorGroups?.[key]||0);
  return [
    side*Number(prediction?.score||0),
    side*Number(prediction?.legacyScore||0)/3.2,
    side*frame("5M","score"),side*frame("15M","score"),
    side*frame("30M","score"),side*frame("1H","score"),
    side*frame("15M","legacyScore")/3.2,
    side*frame("30M","legacyScore")/3.2,
    side*group("15M","trend"),side*group("15M","momentum"),
    side*group("30M","trend"),side*group("30M","momentum")
  ].map(x=>Math.max(-1,Math.min(1,Number.isFinite(x)?x:0)));
}

function logisticSigmoid(value){
  const x=Math.max(-25,Math.min(25,value));
  return 1/(1+Math.exp(-x));
}

function fitLogistic(samples){
  if(!Array.isArray(samples)||samples.length<60)return null;
  const dimensions=samples[0].x.length;
  if(!dimensions||samples.some(s=>s.x.length!==dimensions||!Number.isFinite(s.y)))return null;
  const weights=Array(dimensions+1).fill(0);
  const iterations=500,learningRate=0.12,regularization=0.035;
  for(let step=0;step<iterations;step++){
    const gradient=Array(dimensions+1).fill(0);
    for(const sample of samples){
      let z=weights[0];
      for(let i=0;i<dimensions;i++)z+=weights[i+1]*sample.x[i];
      const error=logisticSigmoid(z)-sample.y;
      gradient[0]+=error;
      for(let i=0;i<dimensions;i++)gradient[i+1]+=error*sample.x[i];
    }
    for(let i=0;i<weights.length;i++){
      const penalty=i===0?0:regularization*weights[i];
      weights[i]-=learningRate*((gradient[i]/samples.length)+penalty);
    }
  }
  return {weights,trainingSamples:samples.length,dimensions,iterations,regularization};
}

function logisticProbability(model,features){
  if(!model||!Array.isArray(features)||features.length!==model.dimensions)return null;
  let z=model.weights[0];
  for(let i=0;i<features.length;i++)z+=model.weights[i+1]*features[i];
  return logisticSigmoid(z);
}

function createEventCounter(){
  return {signals:0,wins:0,stopLosses:0,ambiguous:0,timeouts:0,
    netPoints:0,grossProfit:0,grossLoss:0,mfeTotal:0,maeTotal:0};
}

function recordEvent(counter,event){
  if(!event)return;
  counter.signals++;
  if(event.outcome==="WIN")counter.wins++;
  else if(event.outcome==="LOSS")counter.stopLosses++;
  else if(event.outcome==="AMBIGUOUS")counter.ambiguous++;
  else counter.timeouts++;
  counter.netPoints+=event.pnlPoints;
  if(event.pnlPoints>0)counter.grossProfit+=event.pnlPoints;
  else counter.grossLoss+=Math.abs(event.pnlPoints);
  counter.mfeTotal+=event.mfePoints;
  counter.maeTotal+=event.maePoints;
}

function summarizeEventCounter(counter,windows){
  const resolved=counter.wins+counter.stopLosses+counter.ambiguous;
  return {
    signals:counter.signals,
    coveragePct:windows?Number((counter.signals/windows*100).toFixed(1)):0,
    wins:counter.wins,stopLosses:counter.stopLosses,ambiguous:counter.ambiguous,
    timeouts:counter.timeouts,resolvedSignals:resolved,
    targetBeforeStopPct:resolved?Number((counter.wins/resolved*100).toFixed(1)):null,
    targetHitPct:counter.signals?Number((counter.wins/counter.signals*100).toFixed(1)):null,
    accuracy95CI:wilsonInterval(counter.wins,resolved),
    netPoints:Number(counter.netPoints.toFixed(2)),
    avgNetPoints:counter.signals?Number((counter.netPoints/counter.signals).toFixed(2)):null,
    profitFactor:counter.grossLoss?Number((counter.grossProfit/counter.grossLoss).toFixed(2)):
      counter.grossProfit>0?"INF":null,
    avgMFE:counter.signals?Number((counter.mfeTotal/counter.signals).toFixed(2)):null,
    avgMAE:counter.signals?Number((counter.maeTotal/counter.signals).toFixed(2)):null
  };
}

function addProbabilityScore(probability,event,stats){
  if(!Number.isFinite(probability)||!event||!["WIN","LOSS"].includes(event.outcome))return;
  const actual=event.outcome==="WIN"?1:0;
  stats.count++;
  stats.brierTotal+=(probability-actual)**2;
  stats.logLossTotal-=actual*Math.log(Math.max(1e-8,probability))+
    (1-actual)*Math.log(Math.max(1e-8,1-probability));
  const bin=probability<0.5?"<50%":probability<0.55?"50–55%":
    probability<0.60?"55–60%":probability<0.65?"60–65%":"65%+";
  if(!stats.bins[bin])stats.bins[bin]={samples:0,probabilityTotal:0,wins:0};
  stats.bins[bin].samples++;
  stats.bins[bin].probabilityTotal+=probability;
  if(actual)stats.bins[bin].wins++;
}

function summarizeProbabilityScore(stats){
  return {
    samples:stats.count,
    brierScore:stats.count?Number((stats.brierTotal/stats.count).toFixed(4)):null,
    logLoss:stats.count?Number((stats.logLossTotal/stats.count).toFixed(4)):null,
    reliability:Object.fromEntries(Object.entries(stats.bins).map(([bin,value])=>[bin,{
      samples:value.samples,
      meanPredictedPct:Number((value.probabilityTotal/value.samples*100).toFixed(1)),
      observedWinPct:Number((value.wins/value.samples*100).toFixed(1))
    }]))
  };
}

function runRiskRewardBacktest({
  rows,holdoutStart,horizonBars,horizonMinutes,
  stopPoints=15,targetPoints=30,probabilityThreshold=0.55
}){
  const training=[],trainingByRegime={};
  let calibrationWindows=0,calibrationSignals=0,skippedCalibration=0;
  const predictAt=index=>{
    const current=rows[index];
    return buildNiftyDirection({
      niftyCandles:rows.slice(0,index+1),bankCandles:[],niftyQuote:null,
      now:(current.t+FIVE_MIN)*1000
    });
  };
  for(let i=700;i+horizonBars<holdoutStart;i+=horizonBars){
    const current=rows[i],future=rows[i+horizonBars];
    if(future.t-current.t!==horizonMinutes*60||istDate(future.t)!==istDate(current.t)){
      skippedCalibration++;continue;
    }
    calibrationWindows++;
    const prediction=predictAt(i);
    const side=prediction.direction==="BULLISH"?1:prediction.direction==="BEARISH"?-1:0;
    if(!side)continue;
    calibrationSignals++;
    const event=evaluateDirectionalPath({rows,startIndex:i,horizonBars,direction:side,stopPoints,targetPoints});
    if(!event||!["WIN","LOSS"].includes(event.outcome))continue;
    const regime=marketRegimeFromPrediction(prediction);
    const sample={x:riskFeatures(prediction,side),y:event.outcome==="WIN"?1:0};
    training.push(sample);
    if(!trainingByRegime[regime])trainingByRegime[regime]=[];
    trainingByRegime[regime].push(sample);
  }

  const globalModel=fitLogistic(training);
  const regimeModels={};
  for(const [regime,samples] of Object.entries(trainingByRegime)){
    const fitted=fitLogistic(samples);
    if(fitted)regimeModels[regime]=fitted;
  }

  const counters={
    directionalModel:createEventCounter(),
    legacyModel:createEventCounter(),
    momentumBaseline:createEventCounter(),
    regimeAwareLogisticFilter:createEventCounter()
  };
  const byRegime={};
  const probabilityStats={count:0,brierTotal:0,logLossTotal:0,bins:{}};
  const holdoutDays=new Set();
  let holdoutWindows=0,skippedHoldout=0,probabilityAvailable=0;
  const modelSources={};
  function regimeBucket(regime){
    if(!byRegime[regime])byRegime[regime]={
      windows:0,directionalModel:createEventCounter(),legacyModel:createEventCounter(),
      momentumBaseline:createEventCounter(),regimeAwareLogisticFilter:createEventCounter()
    };
    return byRegime[regime];
  }
  for(let i=Math.max(700,holdoutStart);i+horizonBars<rows.length;i+=horizonBars){
    const current=rows[i],future=rows[i+horizonBars];
    if(future.t-current.t!==horizonMinutes*60||istDate(future.t)!==istDate(current.t)){
      skippedHoldout++;continue;
    }
    holdoutWindows++;
    holdoutDays.add(istDate(current.t));
    const prediction=predictAt(i),regime=marketRegimeFromPrediction(prediction);
    const bucket=regimeBucket(regime);
    bucket.windows++;
    const side=prediction.direction==="BULLISH"?1:prediction.direction==="BEARISH"?-1:0;
    const legacySide=prediction.legacyDirection==="BULLISH"?1:
      prediction.legacyDirection==="BEARISH"?-1:0;
    const previous=rows[i-horizonBars];
    const momentumSide=previous&&current.t-previous.t===horizonMinutes*60&&
      istDate(previous.t)===istDate(current.t)?
      (current.c>previous.c?1:current.c<previous.c?-1:0):0;
    const directionalEvent=side?evaluateDirectionalPath({rows,startIndex:i,horizonBars,direction:side,stopPoints,targetPoints}):null;
    const legacyEvent=legacySide?evaluateDirectionalPath({rows,startIndex:i,horizonBars,direction:legacySide,stopPoints,targetPoints}):null;
    const momentumEvent=momentumSide?evaluateDirectionalPath({rows,startIndex:i,horizonBars,direction:momentumSide,stopPoints,targetPoints}):null;
    recordEvent(counters.directionalModel,directionalEvent);
    recordEvent(counters.legacyModel,legacyEvent);
    recordEvent(counters.momentumBaseline,momentumEvent);
    recordEvent(bucket.directionalModel,directionalEvent);
    recordEvent(bucket.legacyModel,legacyEvent);
    recordEvent(bucket.momentumBaseline,momentumEvent);

    let probability=null;
    if(side&&globalModel){
      const selectedModel=regimeModels[regime]||globalModel;
      const modelSource=regimeModels[regime]?"REGIME_SPECIFIC":"GLOBAL_FALLBACK";
      modelSources[regime]=modelSource;
      probability=logisticProbability(selectedModel,riskFeatures(prediction,side));
      if(probability!==null){
        probabilityAvailable++;
        const modelEvent=probability>=probabilityThreshold?
          evaluateDirectionalPath({rows,startIndex:i,horizonBars,direction:side,stopPoints,targetPoints}):null;
        recordEvent(counters.regimeAwareLogisticFilter,modelEvent);
        recordEvent(bucket.regimeAwareLogisticFilter,modelEvent);
        addProbabilityScore(probability,directionalEvent,probabilityStats);
      }
    }
  }
  const summarize=counter=>summarizeEventCounter(counter,holdoutWindows);
  const regimeSummary={};
  for(const [name,value] of Object.entries(byRegime)){
    regimeSummary[name]={
      windows:value.windows,
      directionalModel:summarizeEventCounter(value.directionalModel,value.windows),
      legacyModel:summarizeEventCounter(value.legacyModel,value.windows),
      momentumBaseline:summarizeEventCounter(value.momentumBaseline,value.windows),
      regimeAwareLogisticFilter:summarizeEventCounter(value.regimeAwareLogisticFilter,value.windows)
    };
  }
  return {
    horizonMinutes,stopPoints,targetPoints,
    sample:{
      calibrationWindows,calibrationSignals,calibrationResolvedTrainingSamples:training.length,
      skippedCalibrationWindows:skippedCalibration,
      holdoutWindows,holdoutTradingDays:holdoutDays.size,skippedHoldoutWindows:skippedHoldout,
      probabilityEvaluations:probabilityAvailable
    },
    logisticModel:{
      available:Boolean(globalModel),
      status:globalModel?"CALIBRATED_ON_CALIBRATION_SPLIT":"INSUFFICIENT_TRAINING_SAMPLES",
      minimumGlobalTrainingSamples:60,
      globalTrainingSamples:training.length,
      regimeTrainingSamples:Object.fromEntries(Object.entries(trainingByRegime).map(([k,v])=>[k,v.length])),
      regimeModels:Object.fromEntries(Object.entries(regimeModels).map(([k,v])=>[k,{
        trainingSamples:v.trainingSamples,dimensions:v.dimensions
      }])),
      regimeModelUsage:modelSources,
      probabilityThresholdPct:Number((probabilityThreshold*100).toFixed(1)),
      features:"Direction-signed multi-timeframe score, legacy score and trend/momentum group scores; first 70% only.",
      regularization:0.035,iterations:500
    },
    results:{
      directionalModel:summarize(counters.directionalModel),
      legacyModel:summarize(counters.legacyModel),
      momentumBaseline:summarize(counters.momentumBaseline),
      regimeAwareLogisticFilter:summarize(counters.regimeAwareLogisticFilter)
    },
    marketRegimes:regimeSummary,
    probabilityDiagnostics:summarizeProbabilityScore(probabilityStats),
    method:{
      entry:"Close of the prediction candle; only subsequent completed 5-minute candles are examined.",
      targetAndStop:"Fixed +30 NIFTY points target and -15 NIFTY points stop, mirrored for bearish signals.",
      sameCandle:"If target and stop both appear in one 5-minute candle, conservatively count stop first.",
      timeout:"If neither level is hit within the forecast horizon, close at the final candle close and mark to market.",
      training:"First 70% chronological calibration only; final 30% untouched holdout.",
      windows:"Non-overlapping horizon windows, exact 15M/30M elapsed time and same NSE session only.",
      costs:"Gross underlying-index points; brokerage, spread, slippage, taxes and option premium are not included.",
      interpretation:"Target-before-stop percentage excludes timeouts but counts same-candle ambiguity as a failure. Net points include timeouts marked to market."
    }
  };
}

function runHorizonBacktest({ rows, holdoutStart, horizonBars, horizonMinutes }) {
  const selectionTimeframe = horizonMinutes === 15 ? "15M" : "30M";
  const calibrationAccumulator = createIndicatorAccumulator();
  const holdoutAccumulator = createIndicatorAccumulator();
  const calibrationWindowsByRegime = {};
  const calibrationAccumulatorByRegime = {};
  const holdoutByRegime = {};
  const barrierCounters = { model:createBarrierCounter(), legacy:createBarrierCounter(), momentum:createBarrierCounter(), selectedEnsemble:createBarrierCounter(), regimeEnsemble:createBarrierCounter() };
  let calibrationWindows = 0;
  let holdoutWindows = 0;
  let skippedNonContiguous = 0;

  function predictAt(index) {
    const current = rows[index];
    // Historical backtest is NIFTY-only. Bank NIFTY live quote freshness is not
    // available for old bars, so no synthetic relative-strength input is injected.
    return buildNiftyDirection({
      niftyCandles: rows.slice(0, index + 1),
      bankCandles: [],
      niftyQuote: null,
      now: (current.t + FIVE_MIN) * 1000
    });
  }

  function updateRegime(regimeMap, regime, predicted, legacyPredicted, baselinePredicted, selectedPredicted, regimePredicted, actual, futureBars) {
    if (!regimeMap[regime]) {
      regimeMap[regime] = {
        windows: 0,
        model: createForecastCounter(),
        legacy: createForecastCounter(),
        momentum: createForecastCounter(),
        selectedEnsemble: createForecastCounter(),
        regimeEnsemble: createForecastCounter(),
        barriers:{model:createBarrierCounter(),legacy:createBarrierCounter(),momentum:createBarrierCounter(),selectedEnsemble:createBarrierCounter(),regimeEnsemble:createBarrierCounter()}
      };
    }
    const bucket = regimeMap[regime];
    bucket.windows++;
    recordForecast(bucket.model, predicted, actual);
    recordForecast(bucket.legacy, legacyPredicted, actual);
    recordForecast(bucket.momentum, baselinePredicted, actual);
    recordForecast(bucket.selectedEnsemble, selectedPredicted, actual);
    recordForecast(bucket.regimeEnsemble,regimePredicted,actual);
    recordBarrierOutcome(bucket.barriers.model,predicted,futureBars);
    recordBarrierOutcome(bucket.barriers.legacy,legacyPredicted,futureBars);
    recordBarrierOutcome(bucket.barriers.momentum,baselinePredicted,futureBars);
    recordBarrierOutcome(bucket.barriers.selectedEnsemble,selectedPredicted,futureBars);
    recordBarrierOutcome(bucket.barriers.regimeEnsemble,regimePredicted,futureBars);
  }

  // Calibration uses only data before the final 30% chronological blind holdout.
  for (let i = 700; i + horizonBars < holdoutStart; i += horizonBars) {
    const current = rows[i], target = rows[i + horizonBars];
    if (target.t - current.t !== horizonMinutes * 60 || istDate(target.t) !== istDate(current.t)) continue;
    const actual = target.c > current.c ? 1 : target.c < current.c ? -1 : 0;
    if (!actual) continue;
    const prediction = predictAt(i);
    calibrationWindows++;
    recordIndicatorWindow(calibrationAccumulator, prediction, actual);
    const regime = marketRegimeFromPrediction(prediction);
    if (!calibrationWindowsByRegime[regime]) calibrationWindowsByRegime[regime] = 0;
    calibrationWindowsByRegime[regime]++;
    if (!calibrationAccumulatorByRegime[regime]) calibrationAccumulatorByRegime[regime] = createIndicatorAccumulator();
    recordIndicatorWindow(calibrationAccumulatorByRegime[regime], prediction, actual);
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

  const regimeSpecificSelections = {};
  for (const [regime, accumulator] of Object.entries(calibrationAccumulatorByRegime)) {
    const regimeWindows=calibrationWindowsByRegime[regime]||0;
    const stats=summarizeIndicatorAccumulator(accumulator,regimeWindows)[selectionTimeframe]||[];
    const minimum=Math.max(30,Math.ceil(regimeWindows*.25));
    const candidatesForRegime=stats.filter(x=>x.signals>=minimum&&x.accuracy95CI?.lowerPct>50)
      .sort((a,b)=>(b.accuracy95CI?.lowerPct??0)-(a.accuracy95CI?.lowerPct??0)||(b.accuracyPct??0)-(a.accuracyPct??0));
    const picks=[],counts={};
    for(const item of candidatesForRegime){if((counts[item.group]||0)>=2)continue;picks.push({name:item.name,group:item.group,accuracyPct:item.accuracyPct,lowerConfidenceBoundPct:item.accuracy95CI.lowerPct,signals:item.signals,weight:Number(Math.max(.25,item.accuracy95CI.lowerPct-50).toFixed(2))});counts[item.group]=(counts[item.group]||0)+1;if(picks.length===5)break;}
    regimeSpecificSelections[regime]={calibrationWindows:regimeWindows,selectedIndicators:picks};
  }

  const modelCounter = createForecastCounter();
  const legacyCounter = createForecastCounter();
  const momentumCounter = createForecastCounter();
  const selectedCounter = createForecastCounter();
  const regimeEnsembleCounter = createForecastCounter();
  const bullish = { signals: 0, hits: 0 };
  const bearish = { signals: 0, hits: 0 };
  const selectedBullish = { signals: 0, hits: 0 };
  const selectedBearish = { signals: 0, hits: 0 };
  const holdoutDays = new Set();
  const outcomes = { up: 0, down: 0, flat: 0 };

  for (let i = Math.max(700, holdoutStart); i + horizonBars < rows.length; i += horizonBars) {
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

    recordForecast(modelCounter, predicted, actual);
    recordForecast(legacyCounter, legacyPredicted, actual);
    recordForecast(momentumCounter, baselinePredicted, actual);
    recordForecast(selectedCounter, selectedPredicted, actual);

    const regime=marketRegimeFromPrediction(prediction);
    const picks=regimeSpecificSelections[regime]?.selectedIndicators||[];
    const frameVotes=[...(prediction.frames?.[selectionTimeframe]?.indicators||[]),...(prediction.frames?.[selectionTimeframe]?.advancedIndicators||[])];
    const votesByName=new Map(frameVotes.map(x=>[x.name,x.signal]));
    let rVote=0,rWeight=0,rActive=0;
    for(const item of picks){const vote=votesByName.get(item.name);if(vote!==1&&vote!==-1)continue;rVote+=vote*item.weight;rWeight+=item.weight;rActive++;}
    const rScore=rWeight?rVote/rWeight:0;
    const regimeEnsemblePredicted=picks.length>=3&&rActive>=3?(rScore>=.30?1:rScore<=-.30?-1:0):0;
    recordForecast(regimeEnsembleCounter,regimeEnsemblePredicted,actual);
    const futureBars=rows.slice(i+1,i+horizonBars+1);
    for(const [name,vote] of Object.entries({model:predicted,legacy:legacyPredicted,momentum:baselinePredicted,selectedEnsemble:selectedPredicted,regimeEnsemble:regimeEnsemblePredicted}))recordBarrierOutcome(barrierCounters[name],vote,futureBars);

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
    updateRegime(holdoutByRegime,regime,predicted,legacyPredicted,baselinePredicted,selectedPredicted,regimeEnsemblePredicted,actual,futureBars);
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

  const regimeSummary = {};
  for (const [name, value] of Object.entries(holdoutByRegime)) {
    regimeSummary[name] = {
      windows: value.windows,
      model: summarizeForecast(value.model, value.windows),
      legacy: summarizeForecast(value.legacy, value.windows),
      momentum: summarizeForecast(value.momentum, value.windows),
      selectedEnsemble: summarizeForecast(value.selectedEnsemble, value.windows),
      regimeEnsemble:summarizeForecast(value.regimeEnsemble,value.windows),
      barrierAnalysis:{model:summarizeBarrierCounter(value.barriers.model),legacy:summarizeBarrierCounter(value.barriers.legacy),momentum:summarizeBarrierCounter(value.barriers.momentum),selectedEnsemble:summarizeBarrierCounter(value.barriers.selectedEnsemble),regimeEnsemble:summarizeBarrierCounter(value.barriers.regimeEnsemble)}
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
    regimeEnsemble:{
      available:Object.values(regimeSpecificSelections).some(x=>x.selectedIndicators.length>=3),
      selectionTimeframe,selectedByRegime:regimeSpecificSelections,
      signals:regimeEnsembleCounter.signals,
      coveragePct:holdoutWindows?Number((regimeEnsembleCounter.signals/holdoutWindows*100).toFixed(1)):0,
      hits:regimeEnsembleCounter.hits,
      accuracyPct:regimeEnsembleCounter.signals?Number((regimeEnsembleCounter.hits/regimeEnsembleCounter.signals*100).toFixed(1)):null,
      accuracy95CI:wilsonInterval(regimeEnsembleCounter.hits,regimeEnsembleCounter.signals),
      rule:"Indicator sets are selected independently within each regime using calibration data only. A regime without enough calibration evidence emits no regime-specific signal."
    },
    barrierAnalysis:{targetPoints:30,stopPoints:15,entryRule:"Next 5-minute candle open after forecast candle closes",ambiguousRule:"If both barriers are touched in one 5-minute candle, count the stop first",note:"Underlying NIFTY points only; excludes options pricing, fees, spread and slippage.",byStrategy:Object.fromEntries(Object.entries(barrierCounters).map(([name,c])=>[name,summarizeBarrierCounter(c)]))},
    indicatorDiagnostics: {
      target: "Indicators are scored against the next horizon close-to-close move. Signals are independent per timeframe; zero/neutral votes are not counted.",
      calibration: { windows: calibrationWindows, byTimeframe: calibrationIndicators },
      selectedIndicators,
      blindHoldout: { windows: holdoutWindows, byTimeframe: holdoutIndicators },
      selectedEnsemble
    },
    marketRegimes: regimeSummary,
    caveat: "Close-to-close direction remains exploratory. Barrier statistics are an OHLC simulation with next-bar entry, 30-point target and 15-point stop, same-bar dual touch treated as stop, and gross underlying NIFTY points only; they do not establish option profitability."
  };
}

export function backtestNiftyDirection({niftyCandles,bankCandles=[]}) {
  const rows = normalizeCandles(niftyCandles, Infinity);
  if (rows.length < 700) return { status: "INSUFFICIENT_HISTORY", sourceBars: rows.length, holdoutWindows: 0 };
  const holdoutStart = Math.floor(rows.length * 0.7);
  const fifteen = runHorizonBacktest({ rows, holdoutStart, horizonBars: 3, horizonMinutes: 15 });
  const thirty = runHorizonBacktest({ rows, holdoutStart, horizonBars: 6, horizonMinutes: 30 });
  const riskRewardFifteen = runRiskRewardBacktest({ rows, holdoutStart, horizonBars: 3, horizonMinutes: 15 });
  const riskRewardThirty = runRiskRewardBacktest({ rows, holdoutStart, horizonBars: 6, horizonMinutes: 30 });
  const bankRows = normalizeCandles(bankCandles, Infinity);
  return {
    status: "BLIND_HOLDOUT_COMPLETE",
    instrument: "NIFTY",
    dataSource: "PROVIDER_HISTORICAL_5M",
    evaluation: "15-minute and 30-minute close-to-close direction; not intrabar SL/target hit-rate",
    method: {
      split: "Chronological first 70% calibration / final 30% blind holdout",
      horizons: [15, 30],
      candlesUsed: "Only completed 5-minute candles available at each prediction point",
      sessionRule: "Each outcome must be exactly 3 or 6 five-minute bars later in the same NSE session",
      quoteHandling: "No synthetic live quote; historical candles only",
      marketRegime: "30M ADX: TRENDING >=25, RANGING <20, otherwise TRANSITION",
      selection: "Indicators selected only from calibration data; candidate sets frozen before the blind holdout"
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
    riskRewardAnalysis: {
      target: "15-point underlying-index stop / 30-point target event test",
      "15M": riskRewardFifteen,
      "30M": riskRewardThirty
    },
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
