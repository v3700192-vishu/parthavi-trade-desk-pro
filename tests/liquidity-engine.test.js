import assert from "node:assert/strict";
import test from "node:test";
import { buildLiquidityIntelligence, recordDepthSample } from "../liquidityEngine.js";

const now = Date.parse("2026-12-11T05:30:00.000Z");

function candle(t, o, h, l, c, v = 1000) {
  return { t, o, h, l, c, v };
}

function currentSessionBars(count = 18) {
  const first = Math.floor(Date.parse("2026-12-11T03:45:00.000Z") / 1000);
  return Array.from({ length: count }, (_, i) => {
    const base = 25000 + (i % 4) * 0.5;
    return candle(first + i * 300, base, base + 2, base - 2, base + 0.5, 1000 + i * 10);
  });
}

function liveBook(imbalancePct = 20) {
  return {
    status: "LIVE", symbol: "NSE:NIFTY27JANFUT", snapshotAgeSec: 1,
    sampledAt: new Date(now - 1000).toISOString(),
    top5BidQty: 6000, top5AskQty: 4000,
    top5ImbalancePct: imbalancePct, spreadPoints: 0.5
  };
}

test("records only distinct, fresh snapshots from the same live futures contract", () => {
  const initial = [];
  const first = liveBook();
  const a = recordDepthSample(initial, first, now);
  const duplicate = recordDepthSample(a, first, now + 1000);
  assert.equal(a.length, 1);
  assert.equal(duplicate.length, 1);
  const stale = recordDepthSample(duplicate, {
    ...first, sampledAt: new Date(now - 60_000).toISOString()
  }, now);
  assert.equal(stale.length, 1);
  const next = recordDepthSample(stale, {
    ...first, sampledAt: new Date(now + 10_000).toISOString()
  }, now + 10_000);
  assert.equal(next.length, 2);
});

test("depth persistence requires three distinct snapshots over at least 15 seconds", () => {
  const history = [];
  for (let i = 0; i < 3; i += 1) {
    const at = now - (20 - i * 10) * 1000;
    const book = { ...liveBook(22), sampledAt: new Date(at).toISOString(), snapshotAgeSec: (now - at) / 1000 };
    history.push({
      at, symbol: book.symbol, bidQty: 6000, askQty: 4000,
      imbalancePct: 22, spreadPoints: 0.5
    });
  }
  const result = buildLiquidityIntelligence({
    candles: currentSessionBars(), orderBook: liveBook(22), depthHistory: history,
    marketSessionLikely: true, now
  });
  assert.equal(result.depthPersistence.status, "READY");
  assert.equal(result.depthPersistence.signal, "BULLISH");
  assert.equal(result.depthPersistence.sampleCount, 3);
  assert.equal(result.depthPersistence.meanImbalancePct, 22);
});

test("detects a completed bullish sweep-and-reclaim of a recent session low", () => {
  const rows = currentSessionBars(18);
  const previous = rows.at(-1);
  rows.push(candle(previous.t + 300, 25001, 25012, 24985, 25010, 1800));
  const result = buildLiquidityIntelligence({
    candles: rows, orderBook: { status: "UNAVAILABLE" },
    marketSessionLikely: true, now: Date.parse("2026-12-11T05:35:00.000Z")
  });
  assert.equal(result.sweep.status, "READY");
  assert.equal(result.sweep.signal, "BULLISH");
  assert.equal(result.sweep.event.side, "LOW");
  assert.equal(result.sweep.event.closeBackInside, true);
});

test("bar-volume profile is explicitly marked as an approximation", () => {
  const result = buildLiquidityIntelligence({
    candles: currentSessionBars(), orderBook: { status: "UNAVAILABLE" },
    marketSessionLikely: true, now
  });
  assert.equal(result.volumeProfile.status, "READY");
  assert.equal(result.volumeProfile.method, "BAR_VOLUME_PROXY");
  assert.ok(result.volumeProfile.poc !== null);
  assert.ok(result.volumeProfile.vah >= result.volumeProfile.val);
  assert.ok(result.volumeProfile.valueAreaVolumePct >= 70);
  assert.match(result.volumeProfile.disclaimer, /not transaction-level/i);
});

test("liquidity direction requires two agreeing components and never claims probability", () => {
  const history = [];
  for (let i = 0; i < 3; i += 1) {
    const at = now - (20 - i * 10) * 1000;
    history.push({ at, symbol: "NSE:NIFTY27JANFUT", bidQty: 6000,
      askQty: 4000, imbalancePct: 22, spreadPoints: 0.5 });
  }
  const rows = currentSessionBars(18);
  const last = rows.at(-1);
  rows.push(candle(last.t + 300, 25001, 25012, 24985, 25010, 1800));
  const result = buildLiquidityIntelligence({
    candles: rows, orderBook: liveBook(22), depthHistory: history,
    marketSessionLikely: true, now: Date.parse("2026-12-11T05:35:00.000Z")
  });
  assert.equal(result.signal, "BULLISH");
  assert.equal(result.affectsPrediction, false);
  assert.equal(result.probabilityPct, null);
  assert.equal(result.calibration, "NOT_BACKTESTED");
  assert.match(result.disclaimer, /SHADOW ONLY/i);
});

test("closed market and insufficient data fail closed to WAIT", () => {
  const closed = buildLiquidityIntelligence({ marketSessionLikely: false, now });
  assert.equal(closed.status, "MARKET_CLOSED");
  assert.equal(closed.signal, "WAIT");
  const thin = buildLiquidityIntelligence({
    candles: [], orderBook: { status: "STALE" }, depthHistory: [],
    marketSessionLikely: true, now
  });
  assert.equal(thin.status, "WARMING");
  assert.equal(thin.signal, "WAIT");
});
