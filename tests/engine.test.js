import test from "node:test";
import assert from "node:assert/strict";
import { aggregateCandles, normalizeCandles, buildNiftyDirection, backtestNiftyDirection, evaluateNiftyBarrier } from "../predictionEngine.js";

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

test("normalizes only completed valid candles",()=>{
  const rows=candles(10);
  const result=normalizeCandles([...rows,[rows.at(-1)[0],1,0,2,1,1]],Infinity);
  assert.equal(result.length,10);
});


test("scores bullish and bearish 15/30 point barriers without guessing same-candle order",()=>{
  const first=Date.parse("2026-12-01T03:45:00Z")/1000;
  const rowsFor=(bars)=>[
    {t:first,o:100,h:102,l:98,c:100,v:1},
    ...bars.map((bar,i)=>({t:first+(i+1)*300,o:100,h:bar.h,l:bar.l,c:100,v:1}))
  ];
  assert.equal(evaluateNiftyBarrier({rows:rowsFor([{h:131,l:99},{h:110,l:99},{h:110,l:99}]),startIndex:0,direction:1,horizonBars:3}).outcome,"TARGET_FIRST");
  assert.equal(evaluateNiftyBarrier({rows:rowsFor([{h:110,l:84},{h:110,l:99},{h:110,l:99}]),startIndex:0,direction:1,horizonBars:3}).outcome,"STOP_FIRST");
  assert.equal(evaluateNiftyBarrier({rows:rowsFor([{h:131,l:84},{h:110,l:99},{h:110,l:99}]),startIndex:0,direction:1,horizonBars:3}).outcome,"AMBIGUOUS");
  assert.equal(evaluateNiftyBarrier({rows:rowsFor([{h:110,l:99},{h:110,l:99},{h:110,l:99}]),startIndex:0,direction:1,horizonBars:3}).outcome,"NO_HIT");
  assert.equal(evaluateNiftyBarrier({rows:rowsFor([{h:101,l:69},{h:101,l:99},{h:101,l:99}]),startIndex:0,direction:-1,horizonBars:3}).outcome,"TARGET_FIRST");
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
  const result=buildNiftyDirection({niftyCandles:rows,niftyQuote:{tt:last-1000,lp:26000},now:(last+300)*1000});
  assert.equal(result.status,"LAST_CLOSED_DATA");
  assert.equal(result.lastClosedPrice,validRows.at(-1).c);
  assert.equal(result.quoteFresh,false);
  assert.ok(result.reasons.includes("NIFTY_QUOTE_MISSING_OR_STALE"));
});

test("requires completed multi-timeframe history and fresh quote",()=>{
  const rows=candles(1000,1);
  const last=normalizeCandles(rows,Infinity).at(-1).t;
  const result=buildNiftyDirection({niftyCandles:rows,niftyQuote:{tt:last+300,lp:27000},now:(last+300)*1000});
  assert.ok(["BULLISH","BEARISH","MIXED"].includes(result.direction));
  assert.equal(result.status,"VERIFIED_FYERS_DATA");
  assert.equal(result.indicatorCount,30);
  assert.equal(result.indicators.length,30);
  assert.ok(result.indicatorCount===result.frames["5M"].indicatorCount);
  assert.ok(result.frames["15M"].indicatorGroups.trend>=-1&&result.frames["15M"].indicatorGroups.trend<=1);
  assert.equal(result.advancedIndicatorCount,9);
  assert.equal(result.advancedIndicators.length,9);
  assert.ok(result.advancedIndicators.every(x=>x.name.startsWith("TV · ")));
  assert.ok(result.frames["30M"].advancedIndicators.length===9);
  assert.ok(["BULLISH","BEARISH","MIXED"].includes(result.legacyDirection));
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
  for (const horizon of ["15M","30M"]) {
    const result=report.horizonAnalysis[horizon];
    assert.equal(result.barrierAnalysis.targetPoints,30);
    assert.equal(result.barrierAnalysis.stopPoints,15);
    assert.ok(result.barrierAnalysis.signals.model.signals>=0);
    assert.ok(result.barrierAnalysis.signals.selectedEnsemble.signals>=0);
    assert.ok(result.logisticRegression);
    assert.ok(result.logisticRegression.probabilityCalibration.brierScore===null ||
      (result.logisticRegression.probabilityCalibration.brierScore>=0 && result.logisticRegression.probabilityCalibration.brierScore<=1));
    assert.ok(result.barrierAnalysis.byMarketRegime);
  }

  assert.ok(report.legacyModel);
  assert.ok(report.legacyModel.coveragePct>=0&&report.legacyModel.coveragePct<=100);
  if(report.model.signals>0){
    assert.equal(report.model.accuracyPct,Number((report.model.hits/report.model.signals*100).toFixed(1)));
    assert.ok(report.model.accuracy95CI.lowerPct<=report.model.accuracy95CI.upperPct);
  }
});


test("NIFTY barrier evaluation distinguishes target-first, stop-first, ambiguous and no-hit", () => {
  const start = Date.parse("2026-12-07T04:00:00Z") / 1000;
  const make = (offset, high, low) => ({ t: start + offset * 300, o: 100, h: high, l: low, c: 100, v: 100 });
  const targetFirst = evaluateNiftyBarrier({
    rows: [make(0, 101, 99), make(1, 110, 90), make(2, 131, 100), make(3, 110, 100)],
    startIndex: 0, direction: 1, horizonBars: 3
  });
  assert.equal(targetFirst.outcome, "TARGET_FIRST");
  const stopFirst = evaluateNiftyBarrier({
    rows: [make(0, 101, 99), make(1, 110, 84), make(2, 131, 100), make(3, 110, 100)],
    startIndex: 0, direction: 1, horizonBars: 3
  });
  assert.equal(stopFirst.outcome, "STOP_FIRST");
  const ambiguous = evaluateNiftyBarrier({
    rows: [make(0, 101, 99), make(1, 131, 84), make(2, 110, 100), make(3, 110, 100)],
    startIndex: 0, direction: 1, horizonBars: 3
  });
  assert.equal(ambiguous.outcome, "AMBIGUOUS");
  const noHit = evaluateNiftyBarrier({
    rows: [make(0, 101, 99), make(1, 110, 90), make(2, 112, 91), make(3, 109, 92)],
    startIndex: 0, direction: 1, horizonBars: 3
  });
  assert.equal(noHit.outcome, "NO_HIT");
  const bearishTarget = evaluateNiftyBarrier({
    rows: [make(0, 101, 99), make(1, 110, 90), make(2, 100, 69), make(3, 100, 90)],
    startIndex: 0, direction: -1, horizonBars: 3
  });
  assert.equal(bearishTarget.outcome, "TARGET_FIRST");
});

test("blind holdout includes separate barrier metrics and logistic research baseline", () => {
  const report = backtestNiftyDirection({ niftyCandles: candles(1600, 1) });
  for (const timeframe of ["15M", "30M"]) {
    const result = report.horizonAnalysis[timeframe];
    assert.ok(report.topDownAlignment[timeframe]);
    assert.ok(report.topDownAlignment[timeframe].biasSetup.direction);
    assert.ok(report.topDownAlignment[timeframe].biasSetupEntry.barrier);
    assert.ok(report.topDownAlignment[timeframe].biasSetup.byMarketRegime);
    assert.ok(report.topDownAlignment[timeframe].biasSetupEntry.byMarketRegime);
    assert.ok(Array.isArray(report.annualForwardValidation.folds));
    assert.ok(report.annualForwardValidation.method.includes("Annual chronological"));
    assert.equal(result.barrierAnalysis.targetPoints, 30);
    assert.equal(result.barrierAnalysis.stopPoints, 15);
    assert.ok(result.barrierAnalysis.signals.model);
    assert.ok(result.logisticRegression);
    assert.ok(result.logisticRegression.probabilityCalibration);
    assert.ok(result.logisticRegression.barrier);
  }
});
