const MAX_QUOTE_AGE_SECONDS = 120;
const NEWS_MAX_AGE_MS = 72 * 60 * 60 * 1000;

export const NIFTY50_COMPONENTS = Object.freeze([
  { symbol: "ADANIENT", name: "Adani Enterprises", sector: "Metals & Mining" },
  { symbol: "ADANIPORTS", name: "Adani Ports and Special Economic Zone", sector: "Services" },
  { symbol: "APOLLOHOSP", name: "Apollo Hospitals Enterprise", sector: "Healthcare" },
  { symbol: "ASIANPAINT", name: "Asian Paints", sector: "Consumer Durables" },
  { symbol: "AXISBANK", name: "Axis Bank", sector: "Financial Services" },
  { symbol: "BSE", name: "BSE", sector: "Financial Services" },
  { symbol: "BAJAJ-AUTO", name: "Bajaj Auto", sector: "Automobile and Auto Components" },
  { symbol: "BAJFINANCE", name: "Bajaj Finance", sector: "Financial Services" },
  { symbol: "BAJAJFINSV", name: "Bajaj Finserv", sector: "Financial Services" },
  { symbol: "BEL", name: "Bharat Electronics", sector: "Capital Goods" },
  { symbol: "BHARTIARTL", name: "Bharti Airtel", sector: "Telecommunication" },
  { symbol: "CIPLA", name: "Cipla", sector: "Healthcare" },
  { symbol: "COALINDIA", name: "Coal India", sector: "Oil Gas & Consumable Fuels" },
  { symbol: "DRREDDY", name: "Dr. Reddy's Laboratories", sector: "Healthcare" },
  { symbol: "EICHERMOT", name: "Eicher Motors", sector: "Automobile and Auto Components" },
  { symbol: "ETERNAL", name: "Eternal", sector: "Consumer Services" },
  { symbol: "GRASIM", name: "Grasim Industries", sector: "Construction Materials" },
  { symbol: "HCLTECH", name: "HCL Technologies", sector: "Information Technology" },
  { symbol: "HDFCBANK", name: "HDFC Bank", sector: "Financial Services" },
  { symbol: "HDFCLIFE", name: "HDFC Life Insurance", sector: "Financial Services" },
  { symbol: "HINDALCO", name: "Hindalco Industries", sector: "Metals & Mining" },
  { symbol: "HINDUNILVR", name: "Hindustan Unilever", sector: "Fast Moving Consumer Goods" },
  { symbol: "ICICIBANK", name: "ICICI Bank", sector: "Financial Services" },
  { symbol: "ITC", name: "ITC", sector: "Fast Moving Consumer Goods" },
  { symbol: "INFY", name: "Infosys", sector: "Information Technology" },
  { symbol: "INDIGO", name: "InterGlobe Aviation", sector: "Services" },
  { symbol: "JSWSTEEL", name: "JSW Steel", sector: "Metals & Mining" },
  { symbol: "JIOFIN", name: "Jio Financial Services", sector: "Financial Services" },
  { symbol: "KOTAKBANK", name: "Kotak Mahindra Bank", sector: "Financial Services" },
  { symbol: "LT", name: "Larsen & Toubro", sector: "Construction" },
  { symbol: "M&M", name: "Mahindra & Mahindra", sector: "Automobile and Auto Components" },
  { symbol: "MARUTI", name: "Maruti Suzuki India", sector: "Automobile and Auto Components" },
  { symbol: "MAXHEALTH", name: "Max Healthcare Institute", sector: "Healthcare" },
  { symbol: "NTPC", name: "NTPC", sector: "Power" },
  { symbol: "NESTLEIND", name: "Nestle India", sector: "Fast Moving Consumer Goods" },
  { symbol: "ONGC", name: "Oil & Natural Gas Corporation", sector: "Oil Gas & Consumable Fuels" },
  { symbol: "POWERGRID", name: "Power Grid Corporation of India", sector: "Power" },
  { symbol: "RELIANCE", name: "Reliance Industries", sector: "Oil Gas & Consumable Fuels" },
  { symbol: "SBILIFE", name: "SBI Life Insurance", sector: "Financial Services" },
  { symbol: "SHRIRAMFIN", name: "Shriram Finance", sector: "Financial Services" },
  { symbol: "SBIN", name: "State Bank of India", sector: "Financial Services" },
  { symbol: "SUNPHARMA", name: "Sun Pharmaceutical Industries", sector: "Healthcare" },
  { symbol: "TCS", name: "Tata Consultancy Services", sector: "Information Technology" },
  { symbol: "TATACONSUM", name: "Tata Consumer Products", sector: "Fast Moving Consumer Goods" },
  { symbol: "TMPV", name: "Tata Motors Passenger Vehicles", sector: "Automobile and Auto Components" },
  { symbol: "TATASTEEL", name: "Tata Steel", sector: "Metals & Mining" },
  { symbol: "TECHM", name: "Tech Mahindra", sector: "Information Technology" },
  { symbol: "TITAN", name: "Titan Company", sector: "Consumer Durables" },
  { symbol: "TRENT", name: "Trent", sector: "Consumer Services" },
  { symbol: "ULTRACEMCO", name: "UltraTech Cement", sector: "Construction" }
]);

export const NIFTY_SECTOR_INDICES = Object.freeze([
  { symbol: "NIFTYAUTO-INDEX", name: "Nifty Auto" },
  { symbol: "NIFTYBANK-INDEX", name: "Nifty Bank" },
  { symbol: "FINNIFTY-INDEX", name: "Nifty Financial Services" },
  { symbol: "NIFTYFMCG-INDEX", name: "Nifty FMCG" },
  { symbol: "NIFTYHEALTHCARE-INDEX", name: "Nifty Healthcare" },
  { symbol: "NIFTYIT-INDEX", name: "Nifty IT" },
  { symbol: "NIFTYMEDIA-INDEX", name: "Nifty Media" },
  { symbol: "NIFTYMETAL-INDEX", name: "Nifty Metal" },
  { symbol: "NIFTYOILANDGAS-INDEX", name: "Nifty Oil & Gas" },
  { symbol: "NIFTYPHARMA-INDEX", name: "Nifty Pharma" },
  { symbol: "NIFTYPSUBANK-INDEX", name: "Nifty PSU Bank" },
  { symbol: "NIFTYPVTBANK-INDEX", name: "Nifty Private Bank" },
  { symbol: "NIFTYREALTY-INDEX", name: "Nifty Realty" },
  { symbol: "NIFTYCONSRDURBL-INDEX", name: "Nifty Consumer Durables" }
]);

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function round(value, digits = 2) {
  return value === null || value === undefined || !Number.isFinite(Number(value))
    ? null : Number(Number(value).toFixed(digits));
}
function clamp(value, min = -1, max = 1) {
  return Math.max(min, Math.min(max, value));
}
function symbolKey(value) {
  return String(value || "").replace(/^NSE:/i, "").replace(/-EQ$/i, "").trim().toUpperCase();
}
function quoteSnapshotAgeSeconds(snapshotAt, now) {
  const fetchedAtMs = typeof snapshotAt === "number" ? snapshotAt : Date.parse(snapshotAt);
  return Number.isFinite(fetchedAtMs) ? (now - fetchedAtMs) / 1000 : null;
}
function quoteBelongsToCurrentUtcDay(tt, now) {
  const numeric = finite(tt);
  const markerMs = numeric !== null ? (numeric > 1e12 ? numeric : numeric * 1000) : Date.parse(tt);
  if (!Number.isFinite(markerMs)) return false;
  return new Date(markerMs).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);
}

export function summarizeNifty50Constituents(rows, now = Date.now(), snapshotAt = now) {
  const bySymbol = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const v = row?.v || {};
    const key = symbolKey(row?.n || v.symbol || v.short_name);
    if (key) bySymbol.set(key, { row, quote: v });
  }
  const fresh = [], staleSymbols = [];
  const snapshotAgeSec = quoteSnapshotAgeSeconds(snapshotAt, now);
  for (const component of NIFTY50_COMPONENTS) {
    const found = bySymbol.get(component.symbol.toUpperCase());
    if (!found || found.row?.s !== "ok") { staleSymbols.push(component.symbol); continue; }
    const changePct = finite(found.quote.chp), price = finite(found.quote.lp);
    // FYERS tt is a daily time marker, not a reliable per-tick timestamp.
    // Use the receipt time of the complete quotes response for freshness.
    if (changePct === null || price === null || snapshotAgeSec === null
      || snapshotAgeSec < -5 || snapshotAgeSec > MAX_QUOTE_AGE_SECONDS
      || !quoteBelongsToCurrentUtcDay(found.quote.tt, now)) {
      staleSymbols.push(component.symbol); continue;
    }
    fresh.push({
      symbol: component.symbol, name: component.name, sector: component.sector,
      price, changePct: round(changePct), volume: finite(found.quote.volume),
      ageSec: round(Math.max(0, snapshotAgeSec), 1)
    });
  }
  const advancers = fresh.filter(x => x.changePct > 0.05).length;
  const decliners = fresh.filter(x => x.changePct < -0.05).length;
  const unchanged = fresh.length - advancers - decliners;
  const breadthScore = fresh.length ? (advancers - decliners) / fresh.length : null;
  const status = fresh.length >= 40 ? "LIVE" : fresh.length >= 25 ? "PARTIAL" : fresh.length ? "STALE" : "UNAVAILABLE";
  const sorted = [...fresh].sort((a, b) => b.changePct - a.changePct);
  const sectorMap = new Map();
  for (const stock of fresh) {
    if (!sectorMap.has(stock.sector)) sectorMap.set(stock.sector, []);
    sectorMap.get(stock.sector).push(stock);
  }
  const sectors = [...sectorMap.entries()].map(([sector, stocks]) => ({
    sector,
    averageChangePct: round(stocks.reduce((sum, x) => sum + x.changePct, 0) / stocks.length, 2),
    advancers: stocks.filter(x => x.changePct > 0.05).length,
    decliners: stocks.filter(x => x.changePct < -0.05).length,
    stockCount: stocks.length
  })).sort((a, b) => b.averageChangePct - a.averageChangePct);
  let bias = "INSUFFICIENT";
  if (fresh.length >= 40 && breadthScore !== null) {
    if (breadthScore >= 0.20) bias = "BULLISH";
    else if (breadthScore <= -0.20) bias = "BEARISH";
    else bias = "MIXED";
  }
  return {
    status, source: "FYERS_QUOTES", membershipAsOf: "2026-10-28",
    total: NIFTY50_COMPONENTS.length, freshCount: fresh.length, staleCount: staleSymbols.length, snapshotAgeSec: round(snapshotAgeSec, 1),
    advancers, decliners, unchanged, breadthScore: round(breadthScore, 3),
    breadthPct: round(breadthScore === null ? null : breadthScore * 100, 1), bias,
    leaders: sorted.slice(0, 5), laggards: sorted.slice(-5).reverse(),
    sectors, strongestSectors: sectors.slice(0, 3),
    weakestSectors: sectors.slice(-3).reverse()
  };
}

export function summarizeNiftySectorIndices(rows, now = Date.now(), snapshotAt = now) {
  const bySymbol = new Map();
  const snapshotAgeSec = quoteSnapshotAgeSeconds(snapshotAt, now);
  for (const row of Array.isArray(rows) ? rows : []) {
    const v = row?.v || {};
    const key = symbolKey(row?.n || v.symbol);
    if (key) bySymbol.set(key, { row, quote: v });
  }
  const fresh = [];
  for (const sector of NIFTY_SECTOR_INDICES) {
    const found = bySymbol.get(sector.symbol);
    if (!found || found.row?.s !== "ok") continue;
    const changePct = finite(found.quote.chp);
    const price = finite(found.quote.lp);
    if (changePct === null || price === null || snapshotAgeSec === null
      || snapshotAgeSec < -5 || snapshotAgeSec > MAX_QUOTE_AGE_SECONDS
      || !quoteBelongsToCurrentUtcDay(found.quote.tt, now)) continue;
    fresh.push({
      symbol: sector.symbol,
      name: sector.name,
      price,
      changePct: round(changePct),
      ageSec: round(Math.max(0, snapshotAgeSec), 1)
    });
  }
  const advancers = fresh.filter(x => x.changePct > 0.05).length;
  const decliners = fresh.filter(x => x.changePct < -0.05).length;
  const averageChangePct = fresh.length
    ? fresh.reduce((sum, x) => sum + x.changePct, 0) / fresh.length : null;
  const breadth = fresh.length ? (advancers - decliners) / fresh.length : null;
  let bias = "INSUFFICIENT";
  if (fresh.length >= 8 && averageChangePct !== null) {
    if (averageChangePct >= 0.15 && breadth >= 0.30) bias = "BULLISH";
    else if (averageChangePct <= -0.15 && breadth <= -0.30) bias = "BEARISH";
    else bias = "MIXED";
  }
  const sorted = [...fresh].sort((a,b)=>b.changePct-a.changePct);
  return {
    status: fresh.length >= 8 ? "LIVE" : fresh.length >= 5 ? "PARTIAL" : "UNAVAILABLE",
    total: NIFTY_SECTOR_INDICES.length,
    freshCount: fresh.length,
    advancers,
    decliners,
    averageChangePct: round(averageChangePct),
    breadth: round(breadth, 3),
    bias,
    leaders: sorted.slice(0, 4),
    laggards: sorted.slice(-4).reverse()
  };
}

export function detectNiftyChartPatterns(candles) {
  const rows = Array.isArray(candles) ? candles.filter(c =>
    [c?.o, c?.h, c?.l, c?.c].every(value => Number.isFinite(Number(value)))
      && Number(c.h) >= Math.max(Number(c.o), Number(c.c))
      && Number(c.l) <= Math.min(Number(c.o), Number(c.c))
  ) : [];
  const patterns = [];
  if (rows.length < 22) return { status: "INSUFFICIENT_HISTORY", patterns, score: null, bias: "INSUFFICIENT" };
  const last = rows.at(-1), previous = rows.at(-2);
  const o = Number(last.o), h = Number(last.h), l = Number(last.l), c = Number(last.c);
  const po = Number(previous.o), pc = Number(previous.c);
  const body = Math.abs(c - o), range = Math.max(0.000001, h - l);
  const upperWick = h - Math.max(o, c), lowerWick = Math.min(o, c) - l;
  let score = 0;
  if (c > o && pc < po && o <= pc && c >= po) {
    patterns.push({ name: "Bullish engulfing", direction: "BULLISH", strength: 0.35 }); score += 0.35;
  } else if (c < o && pc > po && o >= pc && c <= po) {
    patterns.push({ name: "Bearish engulfing", direction: "BEARISH", strength: -0.35 }); score -= 0.35;
  }
  if (body / range <= 0.35 && lowerWick >= Math.max(body * 2, range * 0.45) && upperWick <= range * 0.25) {
    patterns.push({ name: "Hammer-like rejection", direction: "BULLISH", strength: 0.25 }); score += 0.25;
  } else if (body / range <= 0.35 && upperWick >= Math.max(body * 2, range * 0.45) && lowerWick <= range * 0.25) {
    patterns.push({ name: "Shooting-star-like rejection", direction: "BEARISH", strength: -0.25 }); score -= 0.25;
  }
  if (h < Number(previous.h) && l > Number(previous.l)) {
    patterns.push({ name: "Inside bar / compression", direction: "NEUTRAL", strength: 0 });
  }
  const lookback = rows.slice(-21, -1);
  const priorHigh = Math.max(...lookback.map(x => Number(x.h)));
  const priorLow = Math.min(...lookback.map(x => Number(x.l)));
  if (c > priorHigh) {
    patterns.push({ name: "20-candle range breakout", direction: "BULLISH", strength: 0.40 }); score += 0.40;
  } else if (c < priorLow) {
    patterns.push({ name: "20-candle range breakdown", direction: "BEARISH", strength: -0.40 }); score -= 0.40;
  }
  score = round(clamp(score), 3);
  return {
    status: "READY", candleTime: last.t ? new Date(Number(last.t) * 1000).toISOString() : null,
    patterns, score, bias: score >= 0.25 ? "BULLISH" : score <= -0.25 ? "BEARISH" : "MIXED"
  };
}

export function summarizeNiftyOptionChain(response, now = Date.now(), history = [], underlyingPrice = null, snapshotAt = now, marketSessionLikely = true) {
  const data=response?.data||response, chain=Array.isArray(data?.optionsChain)?data.optionsChain:[];
  const globalCallOi=finite(data?.callOi),globalPutOi=finite(data?.putOi);
  const fetchedMs=typeof snapshotAt==="number"?snapshotAt:Date.parse(snapshotAt);
  const snapshotAgeSec=Number.isFinite(fetchedMs)?round((now-fetchedMs)/1000,1):null;
  const fresh=snapshotAgeSec!==null&&snapshotAgeSec>=-5&&snapshotAgeSec<=120;
  if(response?.ok===false||!chain.length||globalCallOi===null||globalPutOi===null||globalCallOi<=0||globalPutOi<0)
    return {status:"UNAVAILABLE",source:"FYERS_OPTION_CHAIN",bias:"INSUFFICIENT",snapshotAgeSec};
  const calls=chain.filter(x=>String(x.option_type||"").toUpperCase()==="CE");
  const puts=chain.filter(x=>String(x.option_type||"").toUpperCase()==="PE");
  const underlying=chain.find(x=>!x.option_type||Number(x.strike_price)===-1);
  const spot=finite(underlyingPrice)??finite(underlying?.fp);
  const strikes=[...new Set(chain.filter(x=>["CE","PE"].includes(String(x.option_type||"").toUpperCase())).map(x=>finite(x.strike_price)).filter(x=>x!==null))].sort((a,b)=>a-b);
  const atmStrike=spot===null||!strikes.length?null:strikes.reduce((best,strike)=>Math.abs(strike-spot)<Math.abs(best-spot)?strike:best,strikes[0]);
  const atmIndex=atmStrike===null?-1:strikes.indexOf(atmStrike);
  const nearStrikes=atmIndex<0?new Set(strikes):new Set(strikes.slice(Math.max(0,atmIndex-5),atmIndex+6));
  const nearCalls=calls.filter(x=>nearStrikes.has(finite(x.strike_price))),nearPuts=puts.filter(x=>nearStrikes.has(finite(x.strike_price)));
  const sumField=(rows,key)=>rows.reduce((sum,item)=>sum+(finite(item[key])??0),0);
  const nearCallOi=sumField(nearCalls,"oi"),nearPutOi=sumField(nearPuts,"oi");
  const nearAtmCallOiChangeDaily=sumField(nearCalls,"oich"),nearAtmPutOiChangeDaily=sumField(nearPuts,"oich");
  const nearPcr=nearCallOi>0?nearPutOi/nearCallOi:null;
  const legSummary=item=>({oi:finite(item?.oi),oiChange:finite(item?.oich),volume:finite(item?.volume),ltp:finite(item?.ltp),iv:finite(item?.greeks?.iv??item?.iv),delta:finite(item?.greeks?.delta),gamma:finite(item?.greeks?.gamma),theta:finite(item?.greeks?.theta),vega:finite(item?.greeks?.vega)});
  const strikeMap=new Map();
  for(const item of [...calls,...puts]){
    const strike=finite(item.strike_price);if(strike===null)continue;
    if(!strikeMap.has(strike))strikeMap.set(strike,{strike,CE:null,PE:null});
    const type=String(item.option_type||"").toUpperCase();if(type==="CE"||type==="PE")strikeMap.get(strike)[type]=legSummary(item);
  }
  const strikeRows=[...strikeMap.values()].sort((a,b)=>a.strike-b.strike).filter(x=>nearStrikes.has(x.strike));
  const currentByKey=new Map();
  for(const item of [...nearCalls,...nearPuts]){
    const type=String(item.option_type||"").toUpperCase(),strike=finite(item.strike_price),oi=finite(item.oi);
    if(["CE","PE"].includes(type)&&strike!==null&&oi!==null)currentByKey.set(type+":"+strike,{oi,ltp:finite(item.ltp)});
  }
  const targetTime=now-15*60*1000;
  const baseline=(Array.isArray(history)?history:[]).filter(x=>Number(x?.at)<=targetTime&&Number(x?.at)>=targetTime-3*60*1000).sort((a,b)=>Number(b.at)-Number(a.at))[0]||null;
  let oi15m={status:"WARMING",sampleAgeMinutes:null,matchedContracts:0,callChange:null,putChange:null,pcrStart:null,pcrNow:round(nearPcr,3),pcrChange:null,callPremiumChangePct:null,putPremiumChangePct:null,callPriceContext:"WAITING",putPriceContext:"WAITING"};
  if(baseline&&Array.isArray(baseline.rows)){
    const previous=new Map(baseline.rows.map(x=>[String(x.type)+":"+String(x.strike),{oi:finite(x.oi),ltp:finite(x.ltp)}]));
    let callChange=0,putChange=0,previousCallOi=0,previousPutOi=0,matched=0;
    const priceRows={CE:[],PE:[]};
    for(const [key,current] of currentByKey){
      const old=previous.get(key);if(!old||old.oi===null)continue;
      const delta=current.oi-old.oi;
      if(key.startsWith("CE:")){callChange+=delta;previousCallOi+=old.oi;priceRows.CE.push({oldOi:old.oi,oldLtp:old.ltp,newLtp:current.ltp});}
      else{putChange+=delta;previousPutOi+=old.oi;priceRows.PE.push({oldOi:old.oi,oldLtp:old.ltp,newLtp:current.ltp});}
      matched++;
    }
    const premiumMove=rows=>{
      const valid=rows.filter(x=>x.oldLtp!==null&&x.newLtp!==null&&x.oldLtp>0&&x.newLtp>0);
      const weight=valid.reduce((sum,x)=>sum+(x.oldOi>0?x.oldOi:1),0);
      return weight?round(valid.reduce((sum,x)=>sum+((x.newLtp-x.oldLtp)/x.oldLtp*100)*(x.oldOi>0?x.oldOi:1),0)/weight,2):null;
    };
    const callPremiumChangePct=premiumMove(priceRows.CE),putPremiumChangePct=premiumMove(priceRows.PE);
    const context=(delta,premium)=>premium===null?"PRICE DATA MISSING":delta>0&&premium>0.25?"OI UP · PREMIUM UP":delta>0&&premium< -0.25?"OI UP · PREMIUM DOWN":delta<0&&premium>0.25?"OI DOWN · PREMIUM UP":delta<0&&premium< -0.25?"OI DOWN · PREMIUM DOWN":"OI / PREMIUM FLAT";
    if(matched>=8){
      const pcrStart=previousCallOi>0?previousPutOi/previousCallOi:null;
      oi15m={status:"READY",sampleAgeMinutes:round((now-Number(baseline.at))/60000,1),matchedContracts:matched,callChange:round(callChange,0),putChange:round(putChange,0),pcrStart:round(pcrStart,3),pcrNow:round(nearPcr,3),pcrChange:pcrStart===null||nearPcr===null?null:round(nearPcr-pcrStart,3),callPremiumChangePct,putPremiumChangePct,callPriceContext:context(callChange,callPremiumChangePct),putPriceContext:context(putChange,putPremiumChangePct)};
    }else oi15m={...oi15m,status:"INSUFFICIENT_OVERLAP",matchedContracts:matched};
  }
  const atmCall=atmStrike===null?null:calls.find(x=>Number(x.strike_price)===atmStrike);
  const atmPut=atmStrike===null?null:puts.find(x=>Number(x.strike_price)===atmStrike);
  const callWall=calls.filter(x=>finite(x.oi)!==null).sort((a,b)=>Number(b.oi)-Number(a.oi))[0]||null;
  const putWall=puts.filter(x=>finite(x.oi)!==null).sort((a,b)=>Number(b.oi)-Number(a.oi))[0]||null;
  const topRows=rows=>rows.filter(x=>finite(x.oi)!==null).sort((a,b)=>Number(b.oi)-Number(a.oi)).slice(0,5).map(x=>({strike:finite(x.strike_price),oi:finite(x.oi),oiChange:finite(x.oich),volume:finite(x.volume)}));
  let maxPain=null,minPayout=Infinity;
  for(const candidate of strikes){
    let payout=0;
    for(const item of calls)payout+=Math.max(0,candidate-Number(item.strike_price))*(finite(item.oi)??0);
    for(const item of puts)payout+=Math.max(0,Number(item.strike_price)-candidate)*(finite(item.oi)??0);
    if(payout<minPayout){minPayout=payout;maxPain=candidate;}
  }
  let bias="WARMING",contextText="Waiting for a full 15-minute option OI comparison";
  if(!fresh){bias="INSUFFICIENT";contextText="Option-chain snapshot is stale; no PCR direction vote is allowed";}
  else if(!marketSessionLikely){bias="INSUFFICIENT";contextText="NSE regular session is closed; option-chain values are context only, not a direction vote";}
  else if(oi15m.status==="READY"&&nearPcr!==null){
    if(nearPcr>=1.15&&oi15m.putChange>0&&oi15m.putChange>oi15m.callChange){bias="BULLISH";contextText="Near-ATM PCR is elevated and put-side OI expanded faster over 15 minutes";}
    else if(nearPcr<=0.85&&oi15m.callChange>0&&oi15m.callChange>oi15m.putChange){bias="BEARISH";contextText="Near-ATM PCR is low and call-side OI expanded faster over 15 minutes";}
    else{bias="MIXED";contextText="Near-ATM PCR and 15-minute OI changes do not confirm one direction";}
  }
  return {status:fresh?"LIVE":"STALE",source:"FYERS_OPTION_CHAIN",sampledAt:Number.isFinite(fetchedMs)?new Date(fetchedMs).toISOString():new Date(now).toISOString(),snapshotAgeSec,spotPrice:spot,expiry:data?.expiryData?.[0]?.date||null,strikeCount:strikes.length,globalCallOi,globalPutOi,globalPcr:round(globalPutOi/globalCallOi,3),nearAtmCallOi:nearCallOi,nearAtmPutOi:nearPutOi,nearAtmPcr:round(nearPcr,3),nearAtmCallOiChangeDaily,nearAtmPutOiChangeDaily,oi15m,atmStrike,atmCallGreeks:atmCall?.greeks||null,atmPutGreeks:atmPut?.greeks||null,atmCall:atmCall?legSummary(atmCall):null,atmPut:atmPut?legSummary(atmPut):null,callWall:callWall?{strike:Number(callWall.strike_price),oi:finite(callWall.oi)}:null,putWall:putWall?{strike:Number(putWall.strike_price),oi:finite(putWall.oi)}:null,topCallOiStrikes:topRows(calls),topPutOiStrikes:topRows(puts),maxPain,maxPainPayout:Number.isFinite(minPayout)?round(minPayout,0):null,strikeRows,bias:fresh&&marketSessionLikely?bias:"INSUFFICIENT",marketSessionLikely,context:contextText};
}

export function summarizeNiftyOrderBook(response, now = Date.now(), snapshotAt = now, marketSessionLikely = true) {
  const data = response?.data || response?.body || response;
  const fetchedMs = typeof snapshotAt === "number" ? snapshotAt : Date.parse(snapshotAt);
  const snapshotAgeSec = Number.isFinite(fetchedMs) ? round((now - fetchedMs) / 1000, 1) : null;
  if (response?.error === "NSE_MARKET_CLOSED") {
    return { status: "MARKET_CLOSED", source: "FYERS_NIFTY_FUTURES_DEPTH", bias: "INSUFFICIENT", snapshotAgeSec, context: "NSE regular market is closed; no order-book direction vote is active" };
  }
  if (response?.ok === false || !data || !Array.isArray(data.bids) || !Array.isArray(data.ask)) {
    return { status: "UNAVAILABLE", source: "FYERS_NIFTY_FUTURES_DEPTH", bias: "INSUFFICIENT", snapshotAgeSec, context: "FYERS NIFTY futures market depth is unavailable" };
  }
  const bids = data.bids.map(x => ({ price: finite(x?.price), quantity: finite(x?.volume), orders: finite(x?.ord) }))
    .filter(x => x.price !== null && x.quantity !== null && x.quantity >= 0)
    .sort((a,b) => b.price - a.price).slice(0,5);
  const asks = data.ask.map(x => ({ price: finite(x?.price), quantity: finite(x?.volume), orders: finite(x?.ord) }))
    .filter(x => x.price !== null && x.quantity !== null && x.quantity >= 0)
    .sort((a,b) => a.price - b.price).slice(0,5);
  if (bids.length < 3 || asks.length < 3) {
    return { status: "UNAVAILABLE", source: "FYERS_NIFTY_FUTURES_DEPTH", bias: "INSUFFICIENT", snapshotAgeSec, context: "Insufficient bid/ask levels returned by FYERS" };
  }
  const sum = rows => rows.reduce((total,row) => total + row.quantity, 0);
  const top5BidQty = sum(bids), top5AskQty = sum(asks);
  const totalBidQty = finite(data.totalbuyqty) ?? top5BidQty;
  const totalAskQty = finite(data.totalsellqty) ?? top5AskQty;
  const totalQty = totalBidQty + totalAskQty;
  const top5Qty = top5BidQty + top5AskQty;
  const imbalancePct = totalQty > 0 ? round((totalBidQty - totalAskQty) / totalQty * 100, 1) : null;
  const top5ImbalancePct = top5Qty > 0 ? round((top5BidQty - top5AskQty) / top5Qty * 100, 1) : null;
  const bestBid = bids[0], bestAsk = asks[0];
  const mid = (bestBid.price + bestAsk.price) / 2;
  const spreadPoints = round(bestAsk.price - bestBid.price, 2);
  const spreadBps = mid > 0 ? round(spreadPoints / mid * 10000, 2) : null;
  const fresh = snapshotAgeSec !== null && snapshotAgeSec >= -5 && snapshotAgeSec <= 20;
  const status = !fresh ? "STALE" : !marketSessionLikely ? "MARKET_CLOSED" : "LIVE";
  let bias = "INSUFFICIENT";
  let context = !fresh ? "Market-depth snapshot is stale; no order-book direction vote is allowed"
    : !marketSessionLikely ? "NSE regular market is closed; order-book values are context only"
    : "Bid and ask depth are reasonably balanced";
  if (status === "LIVE" && imbalancePct !== null && top5ImbalancePct !== null) {
    if (imbalancePct >= 12 && top5ImbalancePct >= 8) {
      bias = "BULLISH"; context = "Buy-side quantity is stronger across total and top-five depth";
    } else if (imbalancePct <= -12 && top5ImbalancePct <= -8) {
      bias = "BEARISH"; context = "Sell-side quantity is stronger across total and top-five depth";
    } else {
      bias = "MIXED"; context = "Order-book imbalance is below the directional confirmation threshold";
    }
  }
  return {
    status, source: "FYERS_NIFTY_FUTURES_DEPTH", symbol: String(data.symbol || ""),
    expiry: data.expiry ?? null,
    sampledAt: Number.isFinite(fetchedMs) ? new Date(fetchedMs).toISOString() : new Date(now).toISOString(),
    snapshotAgeSec, ltp: finite(data.ltp), volume: finite(data.v), openInterest: finite(data.oi),
    totalBidQty, totalAskQty, top5BidQty, top5AskQty, imbalancePct, top5ImbalancePct,
    bestBid: bestBid.price, bestAsk: bestAsk.price, spreadPoints, spreadBps,
    bids, asks, bias: status === "LIVE" ? bias : "INSUFFICIENT", context
  };
}

function xmlDecode(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ").trim();
}
function xmlField(item, tag) {
  const match = String(item).match(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i"));
  return match ? xmlDecode(match[1]) : "";
}
function findCompany(text) {
  const lower = String(text || "").toLowerCase();
  for (const company of NIFTY50_COMPONENTS) {
    if (company.name.length >= 5 && lower.includes(company.name.toLowerCase())) return company;
    const symbol = company.symbol;
    if (symbol.length >= 4 && new RegExp("(^|[^a-z0-9])" + symbol.replace(/[.*+?^|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)", "i").test(text)) return company;
  }
  return null;
}
function classifyHeadline(text) {
  const value = String(text || "").toLowerCase();
  const negativeTerms = [
    "fraud", "default", "insolvency", "bankruptcy", "accounting irregularity",
    "sebi penalty", "penalty imposed", "regulatory action", "search operation",
    "investigation", "plant shutdown", "production halted", "credit downgrade",
    "rating downgrade", "guidance cut", "profit falls", "loss widens", "resigns"
  ];
  const positiveTerms = [
    "large order", "order win", "order received", "new order", "profit rises",
    "profit jumps", "profit increases", "record profit", "guidance raised",
    "capacity expansion", "commercial production", "buyback", "dividend declared",
    "credit upgrade", "rating upgrade"
  ];
  const negative = negativeTerms.filter(term => value.includes(term));
  const positive = positiveTerms.filter(term => value.includes(term));
  if (negative.length && !positive.length) return { sentiment: "NEGATIVE", impact: "HIGH", matchedTerms: negative };
  if (positive.length && !negative.length) return { sentiment: "POSITIVE", impact: "MEDIUM", matchedTerms: positive };
  if (negative.length && positive.length) return { sentiment: "MIXED", impact: "REVIEW", matchedTerms: [...negative, ...positive] };
  return { sentiment: "UNCLASSIFIED", impact: "REVIEW", matchedTerms: [] };
}

export function parseNseCorporateNews(xml, now = Date.now()) {
  if (typeof xml !== "string" || !xml.trim()) {
    return { status: "UNAVAILABLE", source: "NSE_CORPORATE_RSS", matchedCount: 0, headlines: [], riskAlert: false };
  }
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const matched = [];
  for (const item of items) {
    const title = xmlField(item, "title"), description = xmlField(item, "description");
    const link = xmlField(item, "link"), publishedAt = xmlField(item, "pubDate");
    const timestamp = publishedAt ? Date.parse(publishedAt) : NaN;
    if (!title || !Number.isFinite(timestamp) || timestamp > now + 5 * 60 * 1000 || now - timestamp > NEWS_MAX_AGE_MS) continue;
    const company = findCompany(title + " " + description + " " + link);
    if (!company) continue;
    const classification = classifyHeadline(title + " " + description);
    let safeLink = null;
    try { const parsed = new URL(link); if (parsed.protocol === "https:") safeLink = parsed.toString(); } catch {}
    matched.push({
      company: company.name, symbol: company.symbol, title, description: description.slice(0, 260),
      publishedAt: new Date(timestamp).toISOString(), link: safeLink, ...classification
    });
  }
  matched.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const headlines = matched.slice(0, 12);
  const highRisk = headlines.filter(x => x.sentiment === "NEGATIVE" && x.impact === "HIGH");
  return {
    status: "LIVE", source: "NSE_CORPORATE_RSS", feedItemsScanned: items.length,
    matchedCount: matched.length,
    positiveCount: matched.filter(x => x.sentiment === "POSITIVE").length,
    negativeCount: matched.filter(x => x.sentiment === "NEGATIVE").length,
    unclassifiedCount: matched.filter(x => x.sentiment === "UNCLASSIFIED").length,
    riskAlert: highRisk.length > 0, headlines
  };
}

const OUTLOOK_WEIGHTS = Object.freeze({
  CORE_MTF: 35,
  NIFTY50_BREADTH: 20,
  SECTOR_INDICES: 15,
  OPTION_OI_15M: 15,
  CHART_PATTERNS: 10,
  ORDER_BOOK_DEPTH: 5,
  CORPORATE_NEWS: 5
});

function validBias(value) {
  return ["BULLISH", "BEARISH", "MIXED"].includes(value) ? value : null;
}

const LIQUIDITY_SHADOW_COMPONENTS = Object.freeze([
  {
    key: "LIQUIDITY_DEPTH_PERSISTENCE",
    label: "Futures depth persistence",
    component: "depthPersistence",
    direction: "signal",
    limitation: "Resting Futures book-depth snapshots; this is not executed trade flow."
  },
  {
    key: "LIQUIDITY_SWEEP_RECLAIM",
    label: "Futures sweep / reclaim",
    component: "sweep",
    direction: "signal",
    limitation: "Completed 5-minute candle wick/reclaim heuristic; this is not transaction-level stop-flow."
  },
  {
    key: "LIQUIDITY_BAR_VOLUME_PROFILE",
    label: "Futures bar-volume profile",
    component: "volumeProfile",
    direction: "bias",
    limitation: "Approximate 5-minute bar-volume proxy; this is not transaction-level volume-at-price."
  }
]);

/**
 * Adds the three Liquidity Intelligence observations to the source audit only.
 * They carry zero weight and never enter factors, coverage or the 68% decision.
 * They remain shadow-only until independently validated out of sample.
 */
export function appendLiquidityShadowSources(unifiedOutlook, liquidity = {}, dataSource = null) {
  if (!unifiedOutlook || !Array.isArray(unifiedOutlook.sourceAudit)) return unifiedOutlook;

  const shadowRows = LIQUIDITY_SHADOW_COMPONENTS.map(spec => {
    const component = liquidity?.[spec.component] || {};
    const componentStatus = String(component.status || "UNAVAILABLE");
    const rawDirection = component?.[spec.direction];
    const bias = validBias(rawDirection) || "WAIT";
    const details = [
      component.reason || "No component evidence is currently available.",
      spec.limitation,
      "NOT BACKTESTED · excluded from the primary 68% weighted-agreement score."
    ];
    if (spec.key === "LIQUIDITY_BAR_VOLUME_PROFILE") {
      if (dataSource?.status === "LIVE") {
        details.push("FYERS " + (dataSource.symbol || "front-month NIFTY Futures")
          + " 5M source · " + (dataSource.candleCount ?? 0) + " bars · "
          + (dataSource.positiveVolumeCandles ?? 0) + " positive-volume bars.");
      } else {
        details.push("FYERS Futures candle source unavailable: "
          + (dataSource?.error || "front-month contract data pending") + ".");
      }
    }
    return {
      key: spec.key,
      weight: 0,
      active: false,
      status: "SHADOW_ONLY",
      componentStatus,
      bias,
      shadowOnly: true,
      validation: "NOT_BACKTESTED",
      reason: details.join(" ")
    };
  });

  const shadowKeys = new Set(shadowRows.map(row => row.key));
  return {
    ...unifiedOutlook,
    sourceAudit: [
      ...unifiedOutlook.sourceAudit.filter(row => !shadowKeys.has(row.key)),
      ...shadowRows
    ],
    shadowOnlySourceCount: shadowRows.length
  };
}

export function buildUnifiedOutlook({
  prediction = null,
  constituents = {},
  sectorIndices = {},
  options = {},
  orderBook = {},
  patterns = {},
  news = {},
  marketSessionLikely = false,
  now = Date.now()
} = {}) {
  const factors = [];
  const add = (key, bias, reason) => {
    const weight = OUTLOOK_WEIGHTS[key];
    if (!weight || !validBias(bias)) return;
    factors.push({ key, bias, weight, reason });
  };

  const liveQuote = prediction?.quoteFresh === true && marketSessionLikely === true;
  const coreDirection = prediction?.direction;
  if (liveQuote && ["BULLISH", "BEARISH"].includes(coreDirection) && prediction?.signalReady === true) {
    add("CORE_MTF", coreDirection, "Verified 30M bias + 15M setup + 5M entry direction");
  } else if (liveQuote && coreDirection === "WAIT"
    && prediction?.frames?.["5M"] && prediction?.frames?.["15M"] && prediction?.frames?.["30M"]) {
    add("CORE_MTF", "MIXED", "Core model is WAIT; the 30M/15M/5M signal is not aligned");
  }

  if (constituents?.status === "LIVE") {
    add("NIFTY50_BREADTH", validBias(constituents.bias), "NIFTY 50 advancers vs decliners ("+
      (constituents.freshCount ?? 0)+"/"+(constituents.total ?? 50)+" fresh)");
  }
  if (sectorIndices?.status === "LIVE") {
    add("SECTOR_INDICES", validBias(sectorIndices.bias), "Live NIFTY sector index breadth ("+
      (sectorIndices.freshCount ?? 0)+"/"+(sectorIndices.total ?? 0)+" fresh)");
  }
  if (marketSessionLikely && options?.status === "LIVE" && options?.oi15m?.status === "READY") {
    add("OPTION_OI_15M", validBias(options.bias), "Near-ATM option PCR + matched 15-minute CE/PE OI change");
  }
  if (marketSessionLikely && orderBook?.status === "LIVE") {
    add("ORDER_BOOK_DEPTH", validBias(orderBook.bias), "Live five-level NIFTY futures bid/ask quantity imbalance");
  }
  if (patterns?.status === "READY") {
    add("CHART_PATTERNS", validBias(patterns.bias), "Completed 5M, 15M and 30M chart-pattern agreement");
  }
  if (news?.status === "LIVE" && Number(news.matchedCount) > 0) {
    const positive = Number(news.positiveCount) || 0;
    const negative = Number(news.negativeCount) || 0;
    if (positive > 0 || negative > 0) {
      const bias = positive > 0 && negative > 0 ? "MIXED"
        : positive > negative ? "BULLISH"
        : negative > positive ? "BEARISH" : "MIXED";
      add("CORPORATE_NEWS", bias, "Rule-classified NIFTY 50 corporate disclosures ("+
        positive+" positive, "+negative+" negative)");
    }
  }

  const totalWeight = factors.reduce((sum, factor) => sum + factor.weight, 0);
  const totalPossibleWeight = Object.values(OUTLOOK_WEIGHTS).reduce((sum, weight) => sum + weight, 0);
  const share = key => totalWeight
    ? Number((factors.filter(x => x.bias === key).reduce((sum, x) => sum + x.weight, 0) / totalWeight * 100).toFixed(1))
    : 0;
  const bullishPct = share("BULLISH");
  const bearishPct = share("BEARISH");
  const mixedPct = share("MIXED");
  const coveragePct = totalPossibleWeight > 0
    ? Number((totalWeight / totalPossibleWeight * 100).toFixed(1)) : 0;
  const coreFactor = factors.find(x => x.key === "CORE_MTF");
  const coreDirectional = liveQuote && prediction?.signalReady === true
    && ["BULLISH", "BEARISH"].includes(coreDirection)
    && coreFactor?.bias === coreDirection;
  const sourceCountReady = factors.length >= 3 && coveragePct >= 60;
  const candidateDirection = bullishPct >= 68 ? "BULLISH"
    : bearishPct >= 68 ? "BEARISH" : "WAIT";
  const coreAligned = coreDirectional && candidateDirection === coreDirection;
  let status = "WAIT_SOURCE_AGREEMENT";
  let directionReason = "WAIT · No direction has at least 68% weighted agreement from verified sources.";
  if (!marketSessionLikely) {
    status = "WAIT_MARKET_CLOSED";
    directionReason = "WAIT · NSE regular market is closed; live directional output and its percentage are withheld.";
  } else if (!liveQuote) {
    status = "WAIT_LIVE_QUOTE";
    directionReason = "WAIT · A fresh in-session FYERS NIFTY quote is required.";
  } else if (!coreDirectional) {
    status = "WAIT_CORE_MTF";
    directionReason = "WAIT · 30M bias, 15M setup and 5M entry are not all aligned.";
  } else if (!sourceCountReady) {
    status = "WAIT_SOURCE_COVERAGE";
    directionReason = "WAIT · At least 3 verified source groups and 60% of total source weight are required.";
  } else if (candidateDirection === "WAIT") {
    status = "WAIT_SOURCE_AGREEMENT";
    directionReason = "WAIT · Weighted directional agreement is below the 68% decision threshold.";
  } else if (!coreAligned) {
    status = "WAIT_CORE_CONFLICT";
    directionReason = "WAIT · Multi-source direction conflicts with the verified 30M / 15M / 5M core direction.";
  } else {
    status = "READY";
    directionReason = candidateDirection + " · " + (candidateDirection === "BULLISH" ? bullishPct : bearishPct).toFixed(1)
      + "% weighted agreement; core MTF and verified source votes are aligned.";
  }
  const direction = status === "READY" ? candidateDirection : "WAIT";
  const directionalAgreementPct = status === "READY"
    ? (direction === "BULLISH" ? bullishPct : bearishPct) : null;
  const strongestPct = Math.max(bullishPct, bearishPct, mixedPct);
  const sourceReasons = {
    CORE_MTF: !liveQuote ? "Fresh in-session NIFTY quote required"
      : !coreDirectional ? "30M bias, 15M setup and 5M entry are not aligned or verified"
      : "Verified core MTF direction",
    NIFTY50_BREADTH: constituents?.status === "LIVE" ? "No valid directional breadth vote"
      : "NIFTY 50 constituent breadth unavailable or stale",
    SECTOR_INDICES: sectorIndices?.status === "LIVE" ? "No valid directional sector vote"
      : "Sector index snapshot unavailable or stale",
    OPTION_OI_15M: !marketSessionLikely ? "Market closed; 15M option OI vote disabled"
      : options?.oi15m?.status !== "READY" ? "Verified 15-minute CE/PE OI comparison is not ready"
      : "No valid option OI direction vote",
    ORDER_BOOK_DEPTH: !marketSessionLikely ? "Market closed; live order-book vote disabled"
      : orderBook?.status !== "LIVE" ? "Fresh five-level NIFTY Futures depth is unavailable"
      : "No valid order-book direction vote",
    CHART_PATTERNS: patterns?.status !== "READY" ? "Completed 5M / 15M / 30M pattern set is incomplete"
      : "No valid multi-timeframe pattern vote",
    CORPORATE_NEWS: news?.status !== "LIVE" || Number(news?.matchedCount) < 1
      ? "No fresh matched NIFTY 50 corporate disclosures"
      : "No classifiable positive or negative disclosure vote"
  };
  const sourceAudit = Object.keys(OUTLOOK_WEIGHTS).map(key => {
    const factor = factors.find(x => x.key === key);
    return {
      key,
      weight: OUTLOOK_WEIGHTS[key],
      active: Boolean(factor),
      status: factor ? "VERIFIED" : "WAIT",
      bias: factor?.bias || "WAIT",
      reason: factor?.reason || sourceReasons[key] || "No verified source vote"
    };
  });
  return {
    status,
    direction,
    candidateDirection,
    coreDirection: coreDirection || "WAIT",
    coreAligned: Boolean(coreAligned),
    directionReason,
    directionalAgreementPct,
    sourceAudit,
    bullishPct,
    bearishPct,
    mixedPct,
    coveragePct,
    activeSources: factors.length,
    totalSources: Object.keys(OUTLOOK_WEIGHTS).length,
    availableWeight: totalWeight,
    totalPossibleWeight,
    strongestPct,
    decisionThresholdPct: 68,
    factors,
    asOf: new Date(now).toISOString(),
    method: "WEIGHTED_SOURCE_AGREEMENT_V2_CORE_ALIGNED",
    calibration: "NOT_BACKTESTED",
    confidenceMeaning: "WEIGHTED_SHARE_OF_VERIFIED_SOURCE_VOTES",
    disclaimer: "Directional agreement is the weighted share of available verified source votes, not a win probability, calibrated confidence or historical accuracy. Final direction is shown only when fresh in-session data, at least 3 verified source groups, at least 60% total source-weight coverage, 68% directional agreement and core 30M/15M/5M alignment all pass."
  };}

export function buildMarketImpact({
  componentRows = null,
  sectorIndexRows = null,
  optionChainResponse = null,
  optionOiHistory = [],
  optionChainSnapshotFetchedAt = null,
  orderBookResponse = null,
  orderBookSnapshotFetchedAt = null,
  underlyingPrice = null,
  newsXml = null,
  candles = [],
  candles15m = [],
  candles30m = [],
  componentSnapshotFetchedAt = null,
  coreDirection = "WAIT",
  corePrediction = null,
  marketSessionLikely = false,
  now = Date.now()
} = {}) {
  const componentSnapshotAt = componentSnapshotFetchedAt ?? now;
  const constituents = summarizeNifty50Constituents(componentRows, now, componentSnapshotAt);
  const sectorIndices = summarizeNiftySectorIndices(sectorIndexRows, now, componentSnapshotAt);
  const options = summarizeNiftyOptionChain(optionChainResponse, now, optionOiHistory, underlyingPrice, optionChainSnapshotFetchedAt ?? now, marketSessionLikely);
  const orderBook = summarizeNiftyOrderBook(orderBookResponse, now, orderBookSnapshotFetchedAt ?? now, marketSessionLikely);
  const news = parseNseCorporateNews(newsXml, now);
  const patternByTimeframe = {
    "5M": detectNiftyChartPatterns(candles),
    "15M": detectNiftyChartPatterns(candles15m),
    "30M": detectNiftyChartPatterns(candles30m)
  };
  const patternRows = Object.values(patternByTimeframe);
  const patternsReady = patternRows.every(x => x.status === "READY");
  const patternBias = !patternsReady ? "INSUFFICIENT"
    : patternRows.every(x => x.bias === "BULLISH") ? "BULLISH"
    : patternRows.every(x => x.bias === "BEARISH") ? "BEARISH"
    : patternRows.some(x => ["BULLISH", "BEARISH", "MIXED"].includes(x.bias)) ? "MIXED"
    : "INSUFFICIENT";
  const patterns = { status: patternsReady ? "READY" : "PARTIAL", bias: patternBias, timeframes: patternByTimeframe };

  const votes = [];
  if (constituents.status === "LIVE" && ["BULLISH", "BEARISH"].includes(constituents.bias)) {
    votes.push({ source: "NIFTY50_BREADTH", bias: constituents.bias });
  }
  if (sectorIndices.status === "LIVE" && ["BULLISH", "BEARISH"].includes(sectorIndices.bias)) {
    votes.push({ source: "NIFTY_SECTOR_INDICES", bias: sectorIndices.bias });
  }
  if (marketSessionLikely && options.status === "LIVE" && options.oi15m?.status === "READY" && ["BULLISH", "BEARISH"].includes(options.bias)) {
    votes.push({ source: "NEAR_ATM_15M_OPTION_OI", bias: options.bias });
  }
  if (marketSessionLikely && orderBook.status === "LIVE" && ["BULLISH", "BEARISH"].includes(orderBook.bias)) {
    votes.push({ source: "NIFTY_FUTURES_ORDER_BOOK", bias: orderBook.bias });
  }
  if (["BULLISH", "BEARISH"].includes(patterns.bias)) {
    votes.push({ source: "NIFTY_MULTI_TF_CHART_PATTERN", bias: patterns.bias });
  }
  const bullishVotes = votes.filter(x => x.bias === "BULLISH").length;
  const bearishVotes = votes.filter(x => x.bias === "BEARISH").length;
  let bias = "INSUFFICIENT";
  if (bullishVotes >= 2 && bearishVotes === 0) bias = "BULLISH";
  else if (bearishVotes >= 2 && bullishVotes === 0) bias = "BEARISH";
  else if (bullishVotes || bearishVotes) bias = "MIXED";

  let agreement = "NOT_AVAILABLE";
  if (bias === "BULLISH" || bias === "BEARISH") {
    agreement = coreDirection === bias ? "SUPPORTS_CORE"
      : ["BULLISH", "BEARISH"].includes(coreDirection) ? "CONFLICTS_CORE" : "CORE_WAIT";
  } else if (bullishVotes && bearishVotes) agreement = "MIXED";

  const unifiedOutlook = buildUnifiedOutlook({
    prediction: corePrediction,
    constituents,
    sectorIndices,
    options,
    orderBook,
    patterns,
    news,
    marketSessionLikely,
    now
  });

  return {
    mode: "SHADOW_CONFIRMATION",
    validation: "NOT_YET_BACKTESTED",
    unifiedOutlook,
    asOf: new Date(now).toISOString(),
    bias,
    agreement,
    votes,
    constituents,
    sectorIndices,
    options,
    orderBook,
    news,
    patterns,
    note: "Prime market-impact modules are displayed for comparison only. News is rule-classified; option OI requires a matched 15-minute snapshot. No module changes the core 30M/15M/5M direction until out-of-sample validation is completed."
  };
}
