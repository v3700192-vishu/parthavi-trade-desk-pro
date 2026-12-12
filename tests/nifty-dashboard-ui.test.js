import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const server = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("1H is labeled as context only and never presented as a required signal gate", () => {
  assert.match(html, /<small>1H CONTEXT<\/small>/);
  assert.ok(html.includes(':"CONTEXT ONLY"'));
  assert.match(html, /CONTEXT ONLY · NOT A SIGNAL GATE/);
  assert.match(html, /30M BIAS → 15M SETUP → 5M ENTRY/);
});

test("dashboard distinguishes stale quotes from incomplete completed-candle history", () => {
  assert.ok(html.includes("LIVE QUOTE STALE · SIGNAL BLOCKED"));
  assert.ok(html.includes("QUOTE VERIFIED · WAITING FOR COMPLETED CORE HISTORY"));
  assert.ok(html.includes("NSE market is closed, outside regular hours, or on an exchange holiday."));
});

test("dashboard reports daily FYERS 2FA reconnect requirements after token expiry or restart", () => {
  assert.ok(html.includes("FYERS 2FA LOGIN REQUIRED"));
  assert.ok(html.includes('data.error==="FYERS_RECONNECT_REQUIRED"'));
  assert.ok(html.includes("FYERS daily 2FA login is required."));
});


test("dashboard includes a complete PCR and option-chain intelligence panel", () => {
  assert.match(html, /NIFTY PCR & OPTION CHAIN PREDICTION/);
  for (const id of ["pcrGlobal","pcrNear","pcr15mChange","pcrCallOi","pcrPutOi","pcrAtmMaxPain","pcrOi15m","pcrPremium15m","pcrWalls","pcrGreeks","pcrStrikeRows"]) {
    assert.ok(html.includes('id="'+id+'"'), "missing PCR field: "+id);
  }
  assert.match(html, /OI increases do not prove writing or buying/);
  assert.ok(html.includes("renderOptionChain(o)"));
});


test("PCR panel labels closed-session snapshots and forces WAIT", () => {
  assert.ok(html.includes('o.marketSessionLikely?"LIVE · "'));
  assert.ok(html.includes('!o.marketSessionLikely?"WAIT"'));
});


test("dashboard includes a NIFTY futures five-level order-book panel", () => {
  assert.match(html, /NIFTY FUTURES ORDER BOOK/);
  for (const id of ["depthStatus","depthSignal","depthBidQty","depthAskQty","depthImbalance","depthTop5Imbalance","depthBestPrices","depthSpread","depthRows"]) {
    assert.ok(html.includes('id="'+id+'"'), "missing order-book field: "+id);
  }
  assert.ok(html.includes("renderOrderBook(ob)"));
  assert.match(html, /NIFTY spot index itself has no tradable order book/);
});

test("source panels explicitly render the PCR and Futures depth with market-session guards", () => {
  assert.match(html, /o\.marketSessionLikely\?"LIVE · "/);
  assert.match(html, /!o\.marketSessionLikely\?"WAIT"/);
  assert.match(html, /NIFTY spot index itself has no tradable order book/);
  assert.match(html, /function renderOptionChain\(o\)/);
  assert.match(html, /function renderOrderBook\(o\)/);
});

test("main NIFTY panel displays the unified direction with weighted source agreement", () => {
  assert.match(html, /NIFTY DIRECTION AI · MULTI-SOURCE CONSENSUS/);
  assert.ok(html.includes('u?.status==="READY"&&["BULLISH","BEARISH"].includes(u.direction)'));
  assert.match(html, /DIRECTIONAL AGREEMENT · WITHHELD/);
  assert.match(html, /not a win probability/i);
  assert.ok(html.includes("ORDER_BOOK_DEPTH"));
  assert.ok(html.includes("directionAgreementBar"));
  assert.ok(html.includes("u?.totalSources??7"));
});

test("the source audit is secondary and does not render a second final direction", () => {
  assert.match(html, /NIFTY Source Agreement Audit/);
  assert.doesNotMatch(html, /id="outlookDirection"/);
  assert.match(html, /68% weighted-agreement gate/);
});

test("source audit displays seven weighted groups plus the three zero-weight liquidity shadow inputs", () => {
  assert.match(html, /7 WEIGHTED SOURCES \+ 3 SHADOW INPUTS/);
  assert.match(html, /NSE DISCLOSURES/);
  assert.match(html, /NIFTY FUTURES ORDER BOOK/);
  assert.match(html, /FUTURES DEPTH PERSISTENCE/);
  assert.match(html, /FUTURES SWEEP \/ RECLAIM/);
  assert.match(html, /FUTURES BAR-VOLUME PROFILE/);
  assert.ok(html.includes("NO VERIFIED VOTE"));
  assert.ok(html.includes("sourceAudit"));
  assert.match(server, /appendLiquidityShadowSources\(/);
});


test("dashboard includes the isolated Footprint AI depth-proxy panel without changing the primary direction engine", () => {
  assert.match(html, /FULL FOOTPRINT \+ AI RADAR/);
  for (const id of ["footprintStatus","footprintSignal","fpBidQty","fpAskQty","fpWeightedImbalance","fpStacked","fpDelta","fpAbsorption","fpExhaustion","fpRows"]) {
    assert.ok(html.includes('id="'+id+'"'), "missing Footprint AI field: "+id);
  }
  assert.ok(html.includes("renderFootprint(m.footprint)"));
  assert.match(html, /does not affect the main NIFTY direction/i);
  assert.match(html, /not executed volume/i);
});

test("dashboard includes a separate shadow-only liquidity intelligence panel", () => {
  assert.match(html, /NIFTY LIQUIDITY INTELLIGENCE ENGINE/);
  for (const id of ["liquidityStatus","liquiditySignal","liquidityDepth","liquiditySweep","liquidityPoc","liquidityValueArea","liquidityVotes","liquiditySamples"]) {
    assert.ok(html.includes('id="'+id+'"'), "missing liquidity field: "+id);
  }
  assert.ok(html.includes("renderLiquidity(m.liquidity)"));
  assert.match(html, /not included in the primary 68% weighted-agreement score/i);
  assert.match(html, /approximate 5-minute bar-volume allocation/i);
});


test("Liquidity Intelligence uses live front-month NIFTY Futures candles for sweeps and volume profile", () => {
  assert.match(server, /getHistory\(futuresSymbol\)/);
  assert.match(server, /candles:liquidityCandles/);
  assert.match(server, /kind:"FRONT_MONTH_NIFTY_FUTURES_5M"/);
  assert.match(server, /positiveVolumeCandles:liquidityCandles\.filter/);
  assert.ok(html.includes("source.symbol||\"front-month Futures pending\""));
  assert.match(html, /positive-volume Futures bars/);
});
