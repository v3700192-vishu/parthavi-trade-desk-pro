import assert from "node:assert/strict";
import test from "node:test";
import { buildFootprintRadar } from "../footprintEngine.js";

const now = Date.parse("2026-12-11T04:00:00.000Z");
const liveBook = {
  status: "LIVE", snapshotAgeSec: 2, sampledAt: new Date(now - 2000).toISOString(),
  symbol: "NSE:NIFTY27JANFUT", expiry: 1790000000,
  bids: [
    { price: 25000, quantity: 900, orders: 8 },
    { price: 24999, quantity: 800, orders: 7 },
    { price: 24998, quantity: 700, orders: 6 },
    { price: 24997, quantity: 500, orders: 4 },
    { price: 24996, quantity: 300, orders: 3 }
  ],
  asks: [
    { price: 25001, quantity: 100, orders: 2 },
    { price: 25002, quantity: 120, orders: 2 },
    { price: 25003, quantity: 140, orders: 2 },
    { price: 25004, quantity: 400, orders: 3 },
    { price: 25005, quantity: 450, orders: 4 }
  ]
};

test("builds a bullish five-level depth proxy and identifies stacked bid liquidity", () => {
  const result = buildFootprintRadar(liveBook, now, true);
  assert.equal(result.status, "LIVE");
  assert.equal(result.signal, "BULLISH");
  assert.equal(result.rows.length, 5);
  assert.equal(result.stackedDepth.status, "DETECTED");
  assert.equal(result.stackedDepth.side, "BID");
  assert.ok(result.weightedImbalancePct > 18);
});

test("does not fabricate trade delta, absorption or exhaustion from displayed depth", () => {
  const result = buildFootprintRadar(liveBook, now, true);
  assert.equal(result.delta.status, "NOT_AVAILABLE");
  assert.equal(result.delta.value, null);
  assert.equal(result.absorption.status, "NOT_AVAILABLE");
  assert.equal(result.exhaustion.status, "NOT_AVAILABLE");
  assert.equal(result.affectsPrediction, false);
  assert.equal(result.probabilityPct, null);
});

test("stale depth is WAIT and does not return directional ladder rows", () => {
  const result = buildFootprintRadar({ ...liveBook, status: "STALE", snapshotAgeSec: 45 }, now, true);
  assert.equal(result.status, "STALE");
  assert.equal(result.signal, "WAIT");
  assert.deepEqual(result.rows, []);
});

test("closed market disables the live footprint proxy", () => {
  const result = buildFootprintRadar(liveBook, now, false);
  assert.equal(result.status, "MARKET_CLOSED");
  assert.equal(result.signal, "WAIT");
});

test("insufficient depth levels are rejected", () => {
  const result = buildFootprintRadar({ ...liveBook, bids: liveBook.bids.slice(0, 2) }, now, true);
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.signal, "WAIT");
});
