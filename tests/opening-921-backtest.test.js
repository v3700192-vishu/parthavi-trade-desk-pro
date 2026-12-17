import test from "node:test";
import assert from "node:assert/strict";
import { runOpening921Backtest } from "../opening921Backtest.js";

function makeSession(date, {
  direction = "BULLISH",
  finalClose = direction === "BEARISH" ? 98 : 102,
  pathHigh = 105,
  pathLow = 95
} = {}) {
  const base = Date.parse(date + "T03:45:00.000Z") / 1000; // 09:15 IST
  const rows = [];
  for (let offset = 0; offset < 45; offset++) {
    let o = 100, h = 101, l = 99, c = 100;
    if (offset === 5) {
      if (direction === "BULLISH") c = 101;
      else if (direction === "BEARISH") c = 99;
      h = Math.max(h, c);
      l = Math.min(l, c);
    }
    if (offset === 7) {
      h = Math.max(h, pathHigh);
      l = Math.min(l, pathLow);
    }
    if (offset === 44) {
      c = finalClose;
      h = Math.max(h, c);
      l = Math.min(l, c);
    }
    rows.push([base + offset * 60, o, h, l, c, 1000]);
  }
  return rows;
}

function run(candles, requestedSessions = 1) {
  return runOpening921Backtest({
    candles,
    requestedSessions,
    nowSeconds: Date.parse("2026-12-20T00:00:00Z") / 1000
  });
}

test("opening 921: bullish direction is correct when 10:00 close is above entry", () => {
  const report = run(makeSession("2026-12-01", {
    direction: "BULLISH", finalClose: 104, pathHigh: 107, pathLow: 98
  }));
  const session = report.sessions[0];
  assert.equal(report.status, "COMPLETE");
  assert.equal(session.outcome, "SAME_DIRECTION");
  assert.equal(session.entryPrice, 100);
  assert.equal(session.finalPrice, 104);
  assert.equal(session.directionalPoints, 4);
  assert.equal(session.favorableExcursionPoints, 7);
  assert.equal(session.adverseExcursionPoints, 2);
  assert.equal(report.totals.sameDirectionAt1000, 1);
  assert.equal(report.totals.directionalAccuracyPct, 100);
});

test("opening 921: bearish direction is correct when 10:00 close is below entry", () => {
  const report = run(makeSession("2026-12-01", {
    direction: "BEARISH", finalClose: 96, pathHigh: 103, pathLow: 93
  }));
  const session = report.sessions[0];
  assert.equal(session.outcome, "SAME_DIRECTION");
  assert.equal(session.directionalPoints, 4);
  assert.equal(session.favorableExcursionPoints, 7);
  assert.equal(session.adverseExcursionPoints, 3);
  assert.equal(report.bearish.directionalAccuracyPct, 100);
});

test("opening 921: 10:00 close opposite to the signal is counted as incorrect", () => {
  const report = run(makeSession("2026-12-01", {
    direction: "BULLISH", finalClose: 97, pathHigh: 106, pathLow: 94
  }));
  const session = report.sessions[0];
  assert.equal(session.outcome, "OPPOSITE_DIRECTION");
  assert.equal(session.directionalPoints, -3);
  assert.equal(report.totals.oppositeDirectionAt1000, 1);
  assert.equal(report.totals.directionalAccuracyPct, 0);
});

test("opening 921: unchanged 10:00 close is separated from directional accuracy", () => {
  const report = run(makeSession("2026-12-01", {
    direction: "BULLISH", finalClose: 100, pathHigh: 104, pathLow: 96
  }));
  assert.equal(report.sessions[0].outcome, "UNCHANGED");
  assert.equal(report.totals.unchangedAt1000, 1);
  assert.equal(report.totals.directionalAccuracyPct, null);
  assert.equal(report.totals.sameDirectionPctOfAllSignals, 0);
});

test("opening 921: doji is NO TRADE and an incomplete session is excluded", () => {
  const rows = [
    ...makeSession("2026-12-01", { direction: "DOJI", finalClose: 100 }),
    ...makeSession("2026-12-02", { direction: "BULLISH" }).slice(0, 44)
  ];
  const report = run(rows);
  assert.equal(report.availableCompleteSessions, 1);
  assert.equal(report.totals.dojiNoTrade, 1);
  assert.equal(report.sessions[0].outcome, "NO_TRADE");
});
