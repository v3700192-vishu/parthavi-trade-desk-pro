import test from "node:test";
import assert from "node:assert/strict";
import { runOpeningRangeRetestBacktest } from "../openingRangeRetestBacktest.js";

function makeSession(date, { direction = "BULLISH", retest = true, wideRange = false, exitClose } = {}) {
  const base = Date.parse(date + "T03:45:00.000Z") / 1000; // 09:15 IST
  const rows = [];
  for (let offset = 0; offset < 180; offset++) {
    let o = 100, h = 100.2, l = 99.8, c = 100;
    if (wideRange && offset < 30) h = 100.6;
    if (offset === 30) {
      if (direction === "BULLISH") { o = 100; c = 101; h = 101.1; l = 99.9; }
      else { o = 100; c = 99; h = 100.1; l = 98.9; }
    }
    if (offset === 31) {
      if (retest) {
        if (direction === "BULLISH") { o = 101; c = 100; h = 101.1; l = 99.9; }
        else { o = 99; c = 100; h = 100.1; l = 98.9; }
      } else {
        if (direction === "BULLISH") { o = 101; c = 101.2; h = 101.3; l = 100.9; }
        else { o = 99; c = 98.8; h = 99.1; l = 98.7; }
      }
    }
    if (offset >= 32 && offset <= 90 && !retest) {
      if (direction === "BULLISH") { o = 101.2; c = 101.2; h = 101.3; l = 100.9; }
      else { o = 98.8; c = 98.8; h = 99.1; l = 98.7; }
    }
    if (offset === 32 && retest) {
      if (direction === "BULLISH") { o = 100; c = 101.5; h = 101.6; l = 99.9; }
      else { o = 100; c = 98.5; h = 100.1; l = 98.4; }
    }
    if (offset >= 33 && offset <= 62 && retest) {
      if (direction === "BULLISH") { o = 101.5; c = 101.5; h = 103; l = 100.5; }
      else { o = 98.5; c = 98.5; h = 99.5; l = 97; }
    }
    if (offset === 62 && retest && exitClose !== undefined) {
      c = exitClose;
      h = Math.max(h, o, c);
      l = Math.min(l, o, c);
    }
    rows.push([base + offset * 60, o, h, l, c, 1000]);
  }
  return rows;
}
function run(candles, requestedSessions = 1) {
  return runOpeningRangeRetestBacktest({ candles, requestedSessions, nowSeconds: Date.parse("2026-12-20T00:00:00Z") / 1000 });
}

test("ORB retest bullish: breakout, pullback inside range, re-breakout and 30m follow-through", () => {
  const report = run(makeSession("2026-12-01", { direction: "BULLISH", exitClose: 102.5 }));
  const s = report.sessions[0];
  assert.equal(report.status, "COMPLETE");
  assert.equal(s.status, "SIGNAL");
  assert.equal(s.direction, "BULLISH");
  assert.equal(s.breakoutTime, "09:45");
  assert.equal(s.retestTime, "09:46");
  assert.equal(s.confirmationTime, "09:47");
  assert.equal(s.entryPrice, 101.5);
  assert.equal(s.exitPrice, 102.5);
  assert.equal(s.outcome, "SAME_DIRECTION");
  assert.equal(s.directionalPoints, 1);
  assert.equal(s.mfePoints, 1.5);
  assert.equal(s.maePoints, 1);
  assert.equal(report.totals.signals, 1);
});

test("ORB retest bearish: opposite direction is measured correctly", () => {
  const report = run(makeSession("2026-12-01", { direction: "BEARISH", exitClose: 97.5 }));
  const s = report.sessions[0];
  assert.equal(s.direction, "BEARISH");
  assert.equal(s.outcome, "SAME_DIRECTION");
  assert.equal(s.directionalPoints, 1);
  assert.equal(report.bearish.sameDirection, 1);
});

test("ORB retest rejects a wide opening range", () => {
  const report = run(makeSession("2026-12-01", { wideRange: true }));
  assert.equal(report.sessions[0].status, "NO_TRADE");
  assert.equal(report.sessions[0].reason, "OPENING_RANGE_OVER_0_5_PERCENT");
  assert.equal(report.totals.signals, 0);
});

test("ORB retest does not signal without a pullback into the range", () => {
  const report = run(makeSession("2026-12-01", { retest: false }));
  assert.equal(report.sessions[0].status, "NO_TRADE");
  assert.equal(report.sessions[0].reason, "NO_RETEST_WITHIN_60_MINUTES");
});

test("ORB retest excludes incomplete sessions and keeps full-session sample size honest", () => {
  const rows = [
    ...makeSession("2026-12-01"),
    ...makeSession("2026-12-02").slice(0, 150)
  ];
  const report = run(rows, 2);
  assert.equal(report.availableCompleteSessions, 1);
  assert.equal(report.testedSessions, 1);
  assert.equal(report.status, "INSUFFICIENT_COMPLETE_SESSIONS");
});
