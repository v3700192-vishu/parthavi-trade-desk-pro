import test from "node:test";
import assert from "node:assert/strict";
import {
  buildResearchFeatures,
  classifyMarketRegime,
  evaluateBarrierOutcome,
  runResearchBacktest
} from "../researchBacktest.js";

function sampleRows(specs) {
  const first = Date.parse("2026-11-02T03:45:00Z") / 1000;
  return specs.map((spec, index) => ({
    t: first + index * 300,
    o: spec.o ?? 100,
    h: spec.h ?? 105,
    l: spec.l ?? 95,
    c: spec.c ?? 101,
    v: 1000
  }));
}

test("research feature vector is finite and stable across all four timeframes", () => {
  const frame = {
    score: 0.4,
    legacyScore: 0.3,
    rsi: 58,
    rocPct: 0.1,
    volumeRatio: 1.2,
    indicators: [{
      name: "ADX / DI 14",
      value: { adx: 27, plusDI: 32, minusDI: 14 }
    }],
    advancedIndicators: [{
      name: "TV · Choppiness Index",
      value: { value: 45, trendStrength: 30 }
    }]
  };
  const prediction = {
    score: 0.3,
    legacyScore: 0.2,
    frames: { "5M": frame, "15M": frame, "30M": frame, "1H": frame }
  };
  const features = buildResearchFeatures(prediction);
  assert.equal(features.length, 34);
  assert.ok(features.every(Number.isFinite));
});

test("classifies market regime using 30-minute ADX thresholds", () => {
  const withAdx = value => ({
    frames: {
      "30M": {
        indicators: [{ name: "ADX / DI 14", value: { adx: value } }]
      }
    }
  });
  assert.equal(classifyMarketRegime(withAdx(27)), "TRENDING");
  assert.equal(classifyMarketRegime(withAdx(18)), "RANGING");
  assert.equal(classifyMarketRegime(withAdx(22)), "TRANSITION");
  assert.equal(classifyMarketRegime({ frames: {} }), "UNCLASSIFIED");
});

test("barrier evaluation enters at the next candle open and records a target hit", () => {
  const rows = sampleRows([
    { o: 100, h: 102, l: 98, c: 101 },
    { o: 100, h: 131, l: 99, c: 128 },
    { o: 128, h: 130, l: 126, c: 129 },
    { o: 129, h: 130, l: 127, c: 129 }
  ]);
  const result = evaluateBarrierOutcome({ rows, signalIndex: 0, horizonBars: 3, side: 1 });
  assert.equal(result.outcome, "TARGET");
  assert.equal(result.entryPrice, 100);
  assert.equal(result.grossPoints, 30);
});

test("barrier evaluation treats stop and target in the same candle conservatively", () => {
  const rows = sampleRows([
    { o: 100, h: 102, l: 98, c: 101 },
    { o: 100, h: 135, l: 80, c: 110 },
    { o: 110, h: 112, l: 108, c: 111 },
    { o: 111, h: 113, l: 109, c: 112 }
  ]);
  const result = evaluateBarrierOutcome({ rows, signalIndex: 0, horizonBars: 3, side: 1 });
  assert.equal(result.outcome, "SAME_BAR_BOTH_STOP_FIRST");
  assert.equal(result.grossPoints, -15);
});

test("barrier evaluation uses timeout close and adverse excursion for bearish signals", () => {
  const rows = sampleRows([
    { o: 100, h: 102, l: 98, c: 101 },
    { o: 100, h: 104, l: 98, c: 101 },
    { o: 101, h: 103, l: 95, c: 97 },
    { o: 97, h: 99, l: 94, c: 96 }
  ]);
  const result = evaluateBarrierOutcome({ rows, signalIndex: 0, horizonBars: 3, side: -1 });
  assert.equal(result.outcome, "TIME_EXIT");
  assert.equal(result.grossPoints, 4);
  assert.equal(result.mfePoints, 6);
  assert.equal(result.maePoints, 4);
});

test("research runner refuses too little history instead of inventing a score", () => {
  const result = runResearchBacktest({ niftyCandles: [] });
  assert.equal(result.status, "INSUFFICIENT_HISTORY");
  assert.equal(result.requiredBars, 1500);
});
