import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNiftySessions,
  fitFeatureScaler,
  scoreFeatureGroups,
  wilsonInterval,
  zonedParts
} from "../scripts/global-premarket-research.js";

test("NIFTY hourly candle open time is interpreted in IST", () => {
  const t = Date.parse("2026-12-16T03:45:00Z") / 1000;
  assert.deepEqual(zonedParts(t, "Asia/Kolkata"), {
    date: "2026-12-16", hour: 9, minute: 15
  });
});

test("session builder uses the 09:15 candle for first-hour direction", () => {
  const date = "2026-12-16";
  const bars = [
    ["09:15", 25000, 25070, 24990, 25050],
    ["10:15", 25050, 25080, 25010, 25020],
    ["11:15", 25020, 25050, 24980, 25010],
    ["12:15", 25010, 25030, 24990, 25025],
    ["13:15", 25025, 25045, 25000, 25030],
    ["14:15", 25030, 25060, 25010, 25055]
  ].map(([time, o, h, l, c]) => ({
    t: Date.parse(date + "T" + time + ":00+05:30") / 1000,
    o, h, l, c
  }));
  const sessions = buildNiftySessions({ timeZone: "Asia/Kolkata", bars });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].firstHourPoints, 50);
  assert.equal(sessions[0].dayPoints, 55);
});

test("feature scaler uses only supplied calibration rows and score requires three groups", () => {
  const rows = [
    { features: { groups: { usEquity: -0.2, asiaEquity: -0.1, fxRisk: 0.1, riskVol: null, commodityRisk: 0.2, europePrev: 0 } } },
    { features: { groups: { usEquity: 0.2, asiaEquity: 0.1, fxRisk: -0.1, riskVol: 0.1, commodityRisk: -0.2, europePrev: 0.1 } } },
    { features: { groups: { usEquity: -0.1, asiaEquity: 0.2, fxRisk: 0.2, riskVol: -0.1, commodityRisk: 0.1, europePrev: -0.1 } } }
  ];
  const scaler = fitFeatureScaler(rows);
  const result = scoreFeatureGroups({
    usEquity: 0.4, asiaEquity: 0.3, fxRisk: 0.2,
    riskVol: 0.1, commodityRisk: 0.3, europePrev: 0.2
  }, scaler);
  assert.equal(result.activeGroups, 6);
  assert.equal(result.direction, "BULLISH");
  const missing = scoreFeatureGroups({ usEquity: 0.1, asiaEquity: -0.1 }, scaler);
  assert.equal(missing.direction, "WAIT");
  assert.equal(missing.score, null);
});

test("Wilson interval is null without a sample and bounded with a sample", () => {
  assert.equal(wilsonInterval(0, 0), null);
  const interval = wilsonInterval(7, 10);
  assert.ok(interval.lowerPct < 70);
  assert.ok(interval.upperPct > 70);
});
