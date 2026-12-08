import test from "node:test";
import assert from "node:assert/strict";
import { aggregateCandles, normalizeCandles, buildNiftyDirection, backtestNiftyDirection, evaluateDirectionalPath, strictAlignmentDirection } from "../predictionEngine.js";

function candles(count=1000,trend=1) {
  const out=[];
  const firstSession=Date.parse("2026-11-02T03:45:00Z")/1000;
  let price=25000, index=0;
  while(index<count){
    const day=Math.floor(index/75);
    const inDay=index%75;
    const t=firstSession+day*86400+inDay*300;
    price+=trend*2+Math.sin(index/5)*0.4;
    out.push([t,price-1,price+2,price-2,price,1000+index%20]);
    index++;
  }
  return out;
}


test("strict direction requires 30M bias, 15M setup and 5M entry to agree; 1H is context only",()=>{
  const frames={
    "5M":{score:0.8,legacyScore:0.8},
    "15M":{score:0.5,legacyScore:0.5},
    "30M":{score:0.7,legacyScore:0.7},
    "1H":{score:-0.9,legacyScore:-0.9}
  };
  assert.equal(strictAlignmentDirection(frames),"BULLISH");
  frames["5M"].score=0;
  assert.equal(strictAlignmentDirection(frames),"WAIT");
  frames["5M"].score=-0.7;
  assert.equal(strictAlignmentDirection(frames),"WAIT");
  frames["5M"].score=0.7;
  frames["15M"].score=-0.5;
  assert.equal(strictAlignmentDirection(frames),"WAIT");
  frames["30M"].score=-0.7;
  frames["15M"].score=-0.5;
  frames["5M"].score=-0.7;
  assert.equal(strictAlignmentDirection(frames),"BEARISH");
  assert.equal(strictAlignmentDirection(frames,"score",true),"WAIT");
});

test("risk-reward evaluator checks only future candles and treats same-candle dual hit as stop-first",()=>{
  const base=[
    {t:1,o:100,h:101,l:99,c:100,v:1},
    {t:2,o:100,h:131,l:100,c:130,v:1},
    {t:3,o:130,h:132,l:128,c:131,v:1}
  ];
  const win=evaluateDirectionalPath({rows:base,startIndex:0,horizonBars:2,direction:"BULLISH"});
  assert.equal(win.outcome,"WIN");
  assert.equal(win.pnlPoints,30);
  assert.equal(win.exitIndex,1);

  const stopped=evaluateDirectionalPath({
    rows:[base[0],{...base[1],h:105,l:84,c:90},base[2]],
    startIndex:0,horizonBars:2,direction:"BULLISH"
  });
  assert.equal(stopped.outcome,"LOSS");
  assert.equal(stopped.pnlPoints,-15);

  const ambiguous=evaluateDirectionalPath({
    rows:[base[0],{...base[1],h:131,l:84,c:100},base[2]],
    startIndex:0,horizonBars:2,direction:"BULLISH"
  });
  assert.equal(ambiguous.outcome,"AMBIGUOUS");
  assert.equal(ambiguous.pnlPoints,-15);
  assert.equal(ambiguous.ambiguousPolicy,"CONSERVATIVE_STOP_FIRST");
});

test("risk-reward evaluator marks timeouts to market at the horizon close",()=>{
  const rows=[
    {t:1,o:100,h:101,l:99,c:100,v:1},
    {t:2,o:100,h:108,l:98,c:105,v:1},
    {t:3,o:105,h:110,l:103,c:107,v:1}
  ];
  const result=evaluateDirectionalPath({rows,startIndex:0,horizonBars:2,direction:1});
  assert.equal(result.outcome,"TIMEOUT");
  assert.equal(result.exitIndex,2);
  assert.equal(result.pnlPoints,7);
});

test("normalizes only completed valid candles",()=>{
  const rows=candles(10);
  const result=normalizeCandles([...rows,[rows.at(-1)[0],1,0,2,1,1]],Infinity);
  assert.equal(result.length,10);
});

test("aggregates only complete aligned 15m candles",()=>{
  const rows=normalizeCandles(candles(60),Infinity);
  const result=aggregateCandles(rows,15);
  assert.equal(result.length,20);
  assert.equal(result[0].v,rows.slice(0,3).reduce((s,x)=>s+x.v,0));
});

test("uses last completed candle direction when quote is stale and labels it non-live",()=>{
  const rows=candles();
  const validRows=normalizeCandles(rows,Infinity);
  const last=validRows.at(-1).t;
  const now=(last+300)*1000;
  const result=buildNiftyDirection({niftyCandles:rows,niftyQuote:{tt:last-1000,lp:26000},quoteFetchedAt:now-120000,now});
  assert.equal(result.status,"LAST_CLOSED_DATA");
  assert.equal(result.lastClosedPrice,validRows.at(-1).c);
  assert.equal(result.quoteFresh,false);
  assert.equal(result.signalReady,false);
  assert.equal(result.direction,"WAIT");
  assert.equal(result.legacyDirection,"WAIT");
  assert.ok(result.reasons.includes("NIFTY_QUOTE_MISSING_OR_STALE"));
});

test("treats FYERS tt as a date marker and checks snapshot receipt time for freshness",()=>{
  const rows=candles();
  const last=normalizeCandles(rows,Infinity).at(-1).t;
  const now=(last+300)*1000;
  const dayMarker=Date.parse(new Date(now).toISOString().slice(0,10)+"T00:00:00Z")/1000;
  const result=buildNiftyDirection({
    niftyCandles:rows,niftyQuote:{tt:dayMarker,lp:27000},
    quoteFetchedAt:now-1500,now
  });
  assert.equal(result.quoteFresh,true);
  assert.equal(result.quoteDayCurrent,true);
  assert.equal(result.quoteAgeSec,1.5);
  assert.equal(result.signalReady,true);
  assert.equal(result.status,"VERIFIED_FYERS_DATA");
});

test("blocks a fresh API snapshot when FYERS tt belongs to a prior UTC day",()=>{
  const rows=candles();
  const last=normalizeCandles(rows,Infinity).at(-1).t;
  const now=(last+300)*1000;
  const previousDay=Date.parse(new Date(now-86400000).toISOString().slice(0,10)+"T00:00:00Z")/1000;
  const result=buildNiftyDirection({
    niftyCandles:rows,niftyQuote:{tt:previousDay,lp:27000},
    quoteFetchedAt:now-1000,now
  });
  assert.equal(result.quoteFresh,false);
  assert.equal(result.quoteDayCurrent,false);
  assert.equal(result.signalReady,false);
  assert.equal(result.direction,"WAIT");
});

test("blocks live direction when the market session is closed even with a fresh quote",()=>{
  const rows=candles();
  const last=normalizeCandles(rows,Infinity).at(-1).t;
  const result=buildNiftyDirection({
    niftyCandles:rows,niftyQuote:{tt:last+300,lp:27000},
    quoteFetchedAt:(last+300)*1000-1000,now:(last+300)*1000,marketSessionLikely:false
  });
  assert.equal(result.quoteFresh,true);
  assert.equal(result.signalReady,false);
  assert.equal(result.status,"MARKET_CLOSED");
  assert.equal(result.direction,"WAIT");
  assert.equal(result.legacyDirection,"WAIT");
  assert.ok(result.reasons.includes("MARKET_SESSION_CLOSED"));
});

test("missing 1H context does not block a verified 5M/15M/30M forecast",()=>{
  const rows=candles(600,1);
  const validRows=normalizeCandles(rows,Infinity);
  const last=validRows.at(-1).t;
  const now=(last+300)*1000;
  const result=buildNiftyDirection({
    niftyCandles:rows,
    niftyQuote:{tt:last+300,lp:27000},
    quoteFetchedAt:now-1000,
    now
  });
  assert.equal(result.frames["1H"],null,"fixture intentionally has fewer than 55 completed 1H candles");
  assert.equal(result.status,"VERIFIED_FYERS_DATA");
  assert.equal(result.signalReady,true);
  assert.equal(result.timeframeRoles["30M"],"BIAS");
  assert.equal(result.timeframeRoles["15M"],"SETUP");
  assert.equal(result.timeframeRoles["5M"],"ENTRY");
  assert.equal(result.timeframeRoles["1H"],"CONTEXT_ONLY");
  assert.ok(["BULLISH","BEARISH","WAIT"].includes(result.direction));
  assert.ok(!result.reasons.includes("INSUFFICIENT_COMPLETED_CANDLES"));
});

test("requires completed multi-timeframe history and fresh quote",()=>{
  const rows=candles(1000,1);
  const last=normalizeCandles(rows,Infinity).at(-1).t;
  const now=(last+300)*1000;
  const result=buildNiftyDirection({niftyCandles:rows,niftyQuote:{tt:last+300,lp:27000},quoteFetchedAt:now-1000,now});
  assert.ok(["BULLISH","BEARISH","WAIT"].includes(result.direction));
  assert.equal(result.status,"VERIFIED_FYERS_DATA");
  assert.equal(result.signalReady,true);
  assert.equal(result.marketSessionLikely,true);
  assert.equal(result.indicatorCount,30);
  assert.equal(result.indicators.length,30);
  assert.ok(result.indicatorCount===result.frames["5M"].indicatorCount);
  assert.ok(result.frames["15M"].indicatorGroups.trend>=-1&&result.frames["15M"].indicatorGroups.trend<=1);
  assert.equal(result.advancedIndicatorCount,9);
  assert.equal(result.advancedIndicators.length,9);
  assert.ok(result.advancedIndicators.every(x=>x.name.startsWith("TV · ")));
  assert.ok(result.frames["30M"].advancedIndicators.length===9);
  assert.ok(["BULLISH","BEARISH","WAIT"].includes(result.legacyDirection));
});


test("rejects weekend and out-of-session candles",()=>{
  const mondayOpen=Date.parse("2026-12-07T03:45:00Z")/1000;
  const mondayLast=Date.parse("2026-12-07T09:55:00Z")/1000;
  const mondayBefore=Date.parse("2026-12-07T03:40:00Z")/1000;
  const mondayAfter=Date.parse("2026-12-07T10:00:00Z")/1000;
  const saturday=Date.parse("2026-12-05T03:45:00Z")/1000;
  const row=t=>[t,100,102,99,101,10];
  const result=normalizeCandles([
    row(mondayBefore),row(mondayOpen),row(mondayLast),row(mondayAfter),row(saturday)
  ],Infinity);
  assert.deepEqual(result.map(x=>x.t),[mondayOpen,mondayLast]);
});


test("blind holdout only scores exact same-session 15-minute outcomes",()=>{
  const rows=candles(1600,1);
  const report=backtestNiftyDirection({niftyCandles:rows});
  assert.equal(report.status,"BLIND_HOLDOUT_COMPLETE");
  assert.equal(report.horizonAnalysis["15M"].horizonMinutes,15);
  assert.equal(report.horizonAnalysis["30M"].horizonMinutes,30);
  assert.ok(report.horizonAnalysis["30M"].sample.holdoutWindows>0);
  assert.ok(report.horizonAnalysis["15M"].marketRegimes);
  assert.ok(report.horizonAnalysis["30M"].marketRegimes);
  assert.equal(report.method.horizons.join(","),"15,30");
  assert.ok(report.sample.holdoutTradingDays>0);
  assert.ok(report.sample.eligibleWindows>0);
  assert.equal(report.sample.skippedNonContiguousWindows>=0,true);
  assert.ok(report.model.coveragePct>=0&&report.model.coveragePct<=100);
  assert.equal(report.riskRewardAnalysis["15M"].stopPoints,15);
  assert.equal(report.riskRewardAnalysis["15M"].targetPoints,30);
  assert.equal(report.riskRewardAnalysis["30M"].horizonMinutes,30);
  assert.ok(report.riskRewardAnalysis["15M"].results.directionalModel.signals>=0);
  for (const horizon of ["15M","30M"]) {
    const item=report.horizonAnalysis[horizon];
    assert.ok(item.regimeEnsemble);
    assert.ok(item.regimeEnsemble.selectedByRegime);
    assert.ok(item.barrierAnalysis);
    assert.equal(item.barrierAnalysis.targetPoints,30);
    assert.equal(item.barrierAnalysis.stopPoints,15);
    assert.ok(item.barrierAnalysis.byStrategy.regimeEnsemble);
    assert.ok(item.barrierAnalysis.byStrategy.model.signals>=0);
  }
  assert.ok(["CALIBRATED_ON_CALIBRATION_SPLIT","INSUFFICIENT_TRAINING_SAMPLES"].includes(report.riskRewardAnalysis["15M"].logisticModel.status));
  assert.equal(report.indicatorSet.count,39);
  assert.equal(report.indicatorSet.coreCount,30);
  assert.equal(report.indicatorSet.advancedCount,9);
  assert.equal(report.indicatorDiagnostics.calibration.byTimeframe["15M"].length,39);
  assert.equal(report.indicatorDiagnostics.blindHoldout.byTimeframe["15M"].length,39);
  assert.ok(report.indicatorDiagnostics.calibration.windows>0);
  assert.equal(
    report.indicatorDiagnostics.selectedEnsemble.selectedCount,
    report.indicatorDiagnostics.selectedEnsemble.selectedNames.length
  );
  assert.ok(report.indicatorDiagnostics.selectedEnsemble.coveragePct>=0);

  assert.ok(report.legacyModel);
  assert.ok(report.legacyModel.coveragePct>=0&&report.legacyModel.coveragePct<=100);
  if(report.model.signals>0){
    assert.equal(report.model.accuracyPct,Number((report.model.hits/report.model.signals*100).toFixed(1)));
    assert.ok(report.model.accuracy95CI.lowerPct<=report.model.accuracy95CI.upperPct);
  }
});
