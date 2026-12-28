'use strict';

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();
const symbols = {
  DXY: 'DX-Y.NYB', US10Y: '^TNX', VIX: '^VIX',
  SP500: 'ES=F', GOLD: 'GC=F', SILVER: 'SI=F',
  CRUDEOIL: 'CL=F', USDINR: 'INR=X'
};
const queries = {
  GOLD: 'gold bullion central bank demand Federal Reserve dollar Treasury yields geopolitics',
  SILVER: 'silver prices industrial demand solar electronics Federal Reserve dollar',
  CRUDEOIL: 'crude oil OPEC supply inventory refinery Strait Hormuz geopolitics demand'
};
const positive = /\b(surge|surges|rally|rallies|rise|rises|higher|gain|gains|bullish|support|supportive|shortage|disruption|sanction|sanctions|cut output|production cut|strong demand|safe haven|inflow|inflows|beat forecast|drawdown)\b/i;
const negative = /\b(fall|falls|drop|drops|lower|decline|declines|bearish|pressure|oversupply|surplus|ceasefire|peace deal|output hike|production increase|weak demand|outflow|outflows|build|build-up|draws less)\b/i;

function decode(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
function tag(xml, name) {
  const m = xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i'));
  return m ? decode(m[1]) : '';
}
async function fetchText(url, timeout = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {signal:controller.signal,headers:{'User-Agent':'Mozilla/5.0 PARTHAVI-Commodity-AI/1.0','Accept':'application/rss+xml, application/xml, application/json'}});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.text();
  } finally { clearTimeout(timer); }
}
async function getYahoo(symbol) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=5d&interval=1d';
  const json = JSON.parse(await fetchText(url));
  const result = json && json.chart && json.chart.result && json.chart.result[0];
  if (!result) throw new Error('No benchmark data');
  const q = result.indicators && result.indicators.quote && result.indicators.quote[0];
  const closes = (q && q.close || []).filter(Number.isFinite);
  if (closes.length < 2) throw new Error('Insufficient benchmark history');
  const last = closes[closes.length - 1], prev = closes[closes.length - 2];
  return {value:last,previous:prev,change:last-prev,changePct:prev ? ((last-prev)/prev)*100 : null,updatedAt:new Date((result.timestamp || []).slice(-1)[0]*1000).toISOString(),source:'Yahoo Finance chart',freshness:'DAILY_INDICATIVE'};
}
async function getBenchmarks() {
  const entries = await Promise.all(Object.entries(symbols).map(async ([key,symbol]) => {
    try { return [key,{...await getYahoo(symbol),symbol,status:'AVAILABLE'}]; }
    catch (e) { return [key,{symbol,status:'UNAVAILABLE',error:String(e.message || e).slice(0,100)}]; }
  }));
  return Object.fromEntries(entries);
}
async function getHeadlines() {
  const q = encodeURIComponent('(gold OR silver OR crude oil OR OPEC OR Federal Reserve OR US dollar OR Treasury yields OR oil inventories)');
  const url = 'https://news.google.com/rss/search?q=' + q + '+when:2d&hl=en-IN&gl=IN&ceid=IN:en';
  const xml = await fetchText(url);
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0,35).map(m => {
    const item = m[1];
    return {title:tag(item,'title'),url:tag(item,'link'),publishedAt:tag(item,'pubDate'),source:tag(item,'source') || 'Google News'};
  }).filter(x => x.title && x.url);
  return items;
}
function scoreNews(items, id) {
  const relevant = items.filter(x => {
    const t=x.title.toLowerCase();
    if (id==='GOLD') return /gold|bullion|central bank|treasury|federal reserve|dollar|safe.haven|geopolit/i.test(t);
    if (id==='SILVER') return /silver|bullion|solar|industrial metal|federal reserve|dollar|treasury/i.test(t);
    return /crude|oil|opec|brent|wti|petroleum|iran|hormuz|inventory|eia|supply|production/i.test(t);
  }).slice(0,12);
  let score=0, counted=0;
  for (const item of relevant) {
    const p=positive.test(item.title), n=negative.test(item.title);
    if (p !== n) {score += p ? 1 : -1; counted += 1;}
  }
  return {headlines:relevant,score:counted ? score/counted : null,classified:counted,status:relevant.length?'HEADLINES_AVAILABLE':'NO_RELEVANT_HEADLINES',method:'Headline keyword heuristic; context only, not verified sentiment'};
}
function globalRisk(benchmarks) {
  const vix=benchmarks.VIX, dxy=benchmarks.DXY, yields=benchmarks.US10Y, sp=benchmarks.SP500;
  const available=[vix,dxy,yields,sp].filter(x=>x && x.status==='AVAILABLE').length;
  let risk='UNKNOWN', notes=[];
  if (vix && vix.status==='AVAILABLE') {
    if (vix.value>=25 || vix.changePct>=10) {risk='ELEVATED';notes.push('VIX elevated or rising sharply');}
    else if (vix.value<18 && vix.changePct<=3) {risk='CALM';notes.push('VIX relatively contained');}
    else {risk='MIXED';notes.push('VIX in intermediate range');}
  }
  if (sp && sp.status==='AVAILABLE' && sp.changePct < -1) notes.push('US equity futures down over 1%');
  if (dxy && dxy.status==='AVAILABLE' && dxy.changePct > 0.35) notes.push('US dollar strengthening');
  if (yields && yields.status==='AVAILABLE' && yields.changePct > 0.5) notes.push('US 10Y yield rising');
  return {level:risk,availableBenchmarks:available,notes,method:'Rule-based daily benchmark context; not an intraday risk model'};
}
async function getIntelligence(id) {
  const key=String(id || '').toUpperCase();
  if (!queries[key]) throw new Error('Unsupported commodity');
  const old=cache.get(key);
  if (old && Date.now()-old.fetchedAt<CACHE_MS) return old.data;
  const [benchmarks,newsResult]=await Promise.all([
    getBenchmarks(),
    getHeadlines().then(items=>({items,error:null})).catch(e=>({items:[],error:String(e.message||e).slice(0,160)}))
  ]);
  const news=scoreNews(newsResult.items,key);
  const data={
    commodity:key,updatedAt:new Date().toISOString(),cacheSeconds:CACHE_MS/1000,
    benchmarks,globalRisk:globalRisk(benchmarks),news,
    newsFeedStatus:newsResult.error?'UNAVAILABLE':'CONNECTED',
    newsFeedError:newsResult.error,
    limitations:['Benchmark quotes are daily indicative data and may be delayed; they are not an intraday execution feed.','News sentiment is a headline keyword heuristic and can misclassify context.','No paid institutional news, live DXY/Treasury feed, MCX OI, or EIA/API inventory feed is connected.']
  };
  cache.set(key,{fetchedAt:Date.now(),data});
  return data;
}
module.exports={getIntelligence};
