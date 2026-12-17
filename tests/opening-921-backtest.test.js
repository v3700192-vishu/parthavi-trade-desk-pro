import test from "node:test";
import assert from "node:assert/strict";
import { runOpening921Backtest } from "../opening921Backtest.js";

function makeSession(date, { direction = "BULLISH", outcome = "TIMEOUT" } = {}) {
  const base = Date.parse(date + "T03:45:00.000Z") / 1000; // 09:15 IST
  const rows = [];
  for (let offset = 0; offset < 45; offset++) {
    const minute = 555 + offset;
    let o = 100, h = 105, l = 95, c = 100;
    if (offset === 5) {
      if (direction === "BULLISH") c = 101;
      else if (direction === "BEARISH") c = 99;
      else c = 100;
    }
    if (offset === 6) {
      o = 100; h = 105; l = 95; c = 102;
    }
    if (offset === 7 && direction !== "DOJI") {
      if (outcome === "TARGET") {
        if (direction === "BULLISH") h = 131;
        else l = 69;
      } else if (outcome === "STOP_LOSS") {
        if (direction === "BULLISH") l = 84;
        else h = 116;
      } else if (outcome === "AMBIGUOUS") {
        h = 131; l = 84;
      }
    }
    rows.push([base + offset * 60, o, h, l, c, 1000]);
  }
  return rows;
}

test("opening 921: bullish sixth candle targets +30 before -15", () => {
  const report = runOpening921Backtest({
    candles: makeSession("2026-12-01", { direction: "BULLISH", outcome: "TARGET" }),
    requestedSessions: 1,
    nowSeconds: Date.parse("2026-12-02T00:00:00Z") / 1000
  });
  assert.equal(report.status, "COMPLETE");
  assert.equal(report.totals.targetHits, 1);
  assert.equal(report.sessions[0].entryPrice, 100);
  assert.equal(report.sessions[0].targetPrice, 130);
  assert.equal(report.sessions[0].stopPrice, 85);
});

test("opening 921: bearish sixth candle targets 30 points downward", () => {
  const report = runOpening921Backtest({
    candles: makeSession("2026-12-01", { direction: "BEARISH", outcome: "TARGET" }),
    requestedSessions: 1,
    nowSeconds: Date.parse("2026-12-02T00:00:00Z") / 1000
  });
  assert.equal(report.totals.targetHits, 1);
  assert.equal(report.sessions[0].targetPrice, 70);
  assert.equal(report.sessions[0].stopPrice, 115);
});

test("opening 921: stop loss is counted when touched first", () => {
  const report = runOpening921Backtest({
    candles: makeSession("2026-12-01", { direction: "BULLISH", outcome: "STOP_LOSS" }),
    requestedSessions: 1,
    nowSeconds: Date.parse("2026-12-02T00:00:00Z") / 1000
  });
  assert.equal(report.totals.stopLossHits, 1);
  assert.equal(report.sessions[0].pnlPoints, -15);
});

test("opening 921: both barriers in one candle count conservatively as stop first", () => {
  const report = runOpening921Backtest({
    candles: makeSession("2026-12-01", { direction: "BULLISH", outcome: "AMBIGUOUS" }),
    requestedSessions: 1,
    nowSeconds: Date.parse("2026-12-02T00:00:00Z") / 1000
  });
  assert.equal(report.totals.stopLossHits, 1);
  assert.equal(report.sessions[0].ambiguous, true);
});

test("opening 921: doji is NO TRADE and an incomplete session is excluded", () => {
  const rows = [
    ...makeSession("2026-12-01", { direction: "DOJI" }),
    ...makeSession("2026-12-02", { direction: "BULLISH" }).slice(0, 44)
  ];
  const report = runOpening921Backtest({
    candles: rows,
    requestedSessions: 1,
    nowSeconds: Date.parse("2026-12-03T00:00:00Z") / 1000
  });
  assert.equal(report.availableCompleteSessions, 1);
  assert.equal(report.totals.dojiNoTrade, 1);
  assert.equal(report.sessions[0].outcome, "NO_TRADE");
});
