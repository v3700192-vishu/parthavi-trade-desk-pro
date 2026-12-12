import test from "node:test";
import assert from "node:assert/strict";
import {
  NIFTY50_COMPONENTS,
  NIFTY_SECTOR_INDICES,
  summarizeNifty50Constituents,
  summarizeNiftySectorIndices,
  summarizeNiftyOptionChain,
  summarizeNiftyOrderBook,
  detectNiftyChartPatterns,
  parseNseCorporateNews,
  buildUnifiedOutlook,
  appendLiquidityShadowSources,
  buildMarketImpact
} from "../marketImpact.js";

const now = Date.parse("2026-12-07T10:00:00Z");
const makeRows = (change = 1, count = 50) => NIFTY50_COMPONENTS.slice(0, count).map((x, i) => ({
  n: "NSE:" + x.symbol + "-EQ", s: "ok",
  v: { symbol: "NSE:" + x.symbol + "-EQ", lp: 100 + i, chp: change, tt: String(now / 1000), volume: 10000 + i }
}));
const makeSectorRows = (change = 1) => NIFTY_SECTOR_INDICES.map((x, i) => ({
  n: "NSE:" + x.symbol, s: "ok",
  v: { symbol: "NSE:" + x.symbol, lp: 1000 + i, chp: change, tt: String(now / 1000) }
}));
const bullishOptions = {
  s: "ok",
  data: {
    callOi: 1000, putOi: 1500,
    expiryData: [{ date: "10-12-2026", expiry: String(now / 1000 + 86400) }],
    optionsChain: [
      { option_type: "", strike_price: -1, fp: 25000 },
      { option_type: "CE", strike_price: 24800, oi: 50, oich: 5 },
      { option_type: "CE", strike_price: 24900, oi: 80, oich: 10 },
      { option_type: "CE", strike_price: 25000, oi: 100, oich: 20 },
      { option_type: "CE", strike_price: 25100, oi: 120, oich: 10 },
      { option_type: "PE", strike_price: 24800, oi: 70, oich: 15 },
      { option_type: "PE", strike_price: 24900, oi: 130, oich: 15 },
      { option_type: "PE", strike_price: 25000, oi: 160, oich: 40 },
      { option_type: "PE", strike_price: 25100, oi: 100, oich: 25 }
    ]
  }
};

test("sector quote universe includes oil and gas, private bank and consumer durables", () => {
  const symbols = new Set(NIFTY_SECTOR_INDICES.map(x => x.symbol));
  assert.ok(symbols.has("NIFTYOILANDGAS-INDEX"));
  assert.ok(symbols.has("NIFTYPVTBANK-INDEX"));
  assert.ok(symbols.has("NIFTYCONSRDURBL-INDEX"));
  assert.equal(symbols.has("NIFTYOILGAS-INDEX"), false);
});

test("NIFTY 50 constituent universe contains exactly 50 unique symbols", () => {
  assert.equal(NIFTY50_COMPONENTS.length, 50);
  assert.equal(new Set(NIFTY50_COMPONENTS.map(x => x.symbol)).size, 50);
  assert.ok(NIFTY50_COMPONENTS.some(x => x.symbol === "TMPV"));
  assert.ok(NIFTY50_COMPONENTS.some(x => x.symbol === "M&M"));
});

test("NIFTY 50 breadth requires at least 40 fresh constituents before publishing bias", () => {
  const rows = makeRows(0.8);
  rows.slice(0, 32).forEach(x => { x.v.chp = 1.2; });
  rows.slice(32, 40).forEach(x => { x.v.chp = -0.8; });
  rows.slice(40).forEach(x => { x.v.chp = 0; });
  const result = summarizeNifty50Constituents(rows, now);
  assert.equal(result.status, "LIVE");
  assert.equal(result.freshCount, 50);
  assert.equal(result.advancers, 32);
  assert.equal(result.decliners, 8);
  assert.equal(result.unchanged, 10);
  assert.equal(result.bias, "BULLISH");
  assert.equal(result.membershipAsOf, "2026-10-28");
  assert.ok(result.sectors.length >= 8);
  assert.ok(result.strongestSectors.length <= 3);
  assert.ok(result.weakestSectors.length <= 3);
  const partial = summarizeNifty50Constituents(rows.slice(0, 39), now);
  assert.equal(partial.status, "PARTIAL");
  assert.equal(partial.bias, "INSUFFICIENT");
});

test("stale component quote snapshots are not used to calculate breadth", () => {
  const rows = makeRows(1);
  const result = summarizeNifty50Constituents(rows, now, now - 600_000);
  assert.equal(result.freshCount, 0);
  assert.equal(result.staleCount, 50);
  assert.equal(result.bias, "INSUFFICIENT");
});

test("FYERS daily tt marker is not treated as a per-second quote timestamp", () => {
  const rows = makeRows(1);
  const todayMarker = Date.parse("2026-12-07T00:00:00Z") / 1000;
  rows.forEach(row => { row.v.tt = String(todayMarker); });
  const freshSnapshot = summarizeNifty50Constituents(rows, now, now - 10_000);
  assert.equal(freshSnapshot.freshCount, 50);
  assert.equal(freshSnapshot.snapshotAgeSec, 10);

  const priorDayMarker = Date.parse("2026-12-06T00:00:00Z") / 1000;
  rows.forEach(row => { row.v.tt = String(priorDayMarker); });
  const priorDay = summarizeNifty50Constituents(rows, now, now - 10_000);
  assert.equal(priorDay.freshCount, 0);
  assert.equal(priorDay.bias, "INSUFFICIENT");
});

test("sector index breadth aggregates live NIFTY sector leaders and laggards", () => {
  const result = summarizeNiftySectorIndices(makeSectorRows(0.8), now);
  assert.equal(result.status, "LIVE");
  assert.equal(result.freshCount, NIFTY_SECTOR_INDICES.length);
  assert.equal(result.advancers, NIFTY_SECTOR_INDICES.length);
  assert.equal(result.bias, "BULLISH");
  assert.ok(result.leaders.length > 0);
  const partial = summarizeNiftySectorIndices(makeSectorRows(-1).slice(0, 4), now);
  assert.equal(partial.status, "UNAVAILABLE");
  assert.equal(partial.bias, "INSUFFICIENT");
});


const bullishDepth = {
  ok: true,
  data: {
    symbol: "NSE:NIFTY26DECFUT", expiry: 1798300800, ltp: 25001.5, v: 250000,
    totalbuyqty: 9000, totalsellqty: 3000,
    bids: [
      { price: 25001, volume: 2400, ord: 12 }, { price: 25000.5, volume: 1900, ord: 10 },
      { price: 25000, volume: 1700, ord: 9 }, { price: 24999.5, volume: 1600, ord: 8 },
      { price: 24999, volume: 1400, ord: 7 }
    ],
    ask: [
      { price: 25001.5, volume: 700, ord: 4 }, { price: 25002, volume: 650, ord: 4 },
      { price: 25002.5, volume: 600, ord: 3 }, { price: 25003, volume: 550, ord: 3 },
      { price: 25003.5, volume: 500, ord: 2 }
    ]
  }
};

test("NIFTY futures order book calculates five-level bid/ask imbalance and spread", () => {
  const result = summarizeNiftyOrderBook(bullishDepth, now, now, true);
  assert.equal(result.status, "LIVE");
  assert.equal(result.bias, "BULLISH");
  assert.equal(result.totalBidQty, 9000);
  assert.equal(result.totalAskQty, 3000);
  assert.equal(result.imbalancePct, 50);
  assert.equal(result.top5ImbalancePct, 50);
  assert.equal(result.bestBid, 25001);
  assert.equal(result.bestAsk, 25001.5);
  assert.equal(result.spreadPoints, 0.5);
  assert.equal(result.bids.length, 5);
  assert.equal(result.asks.length, 5);
});

test("stale and closed-session order books cannot create a directional vote", () => {
  const stale = summarizeNiftyOrderBook(bullishDepth, now, now - 45_000, true);
  assert.equal(stale.status, "STALE");
  assert.equal(stale.bias, "INSUFFICIENT");
  const closed = summarizeNiftyOrderBook(bullishDepth, now, now, false);
  assert.equal(closed.status, "MARKET_CLOSED");
  assert.equal(closed.bias, "INSUFFICIENT");
});

test("order-book imbalance is only one shadow source and is included in the weighted outlook", () => {
  const result = buildMarketImpact({
    orderBookResponse: bullishDepth, orderBookSnapshotFetchedAt: now,
    marketSessionLikely: true, now
  });
  assert.equal(result.orderBook.bias, "BULLISH");
  assert.deepEqual(result.votes.map(x => x.source), ["NIFTY_FUTURES_ORDER_BOOK"]);
  assert.equal(result.bias, "MIXED");
  assert.ok(result.unifiedOutlook.factors.some(x => x.key === "ORDER_BOOK_DEPTH"));
  assert.equal(result.unifiedOutlook.calibration, "NOT_BACKTESTED");
});

test("option chain uses aggregate PCR and near-ATM OI changes", () => {
  const result = summarizeNiftyOptionChain(bullishOptions, now);
  assert.equal(result.status, "LIVE");
  assert.equal(result.bias, "WARMING");
  assert.equal(result.oi15m.status, "WARMING");
  const history = [{
    at: now - 15 * 60 * 1000,
    rows: [
      { type: "CE", strike: 24800, oi: 45 },
      { type: "CE", strike: 24900, oi: 70 },
      { type: "CE", strike: 25000, oi: 80 },
      { type: "CE", strike: 25100, oi: 110 },
      { type: "PE", strike: 24800, oi: 55 },
      { type: "PE", strike: 24900, oi: 115 },
      { type: "PE", strike: 25000, oi: 120 },
      { type: "PE", strike: 25100, oi: 75 }
    ]
  }];
  const ready = summarizeNiftyOptionChain(bullishOptions, now, history, 25000);
  assert.equal(ready.globalPcr, 1.5);
  assert.equal(ready.nearAtmPcr, 1.314);
  assert.equal(ready.oi15m.callChange, 45);
  assert.equal(ready.oi15m.putChange, 95);
  assert.equal(ready.bias, "BULLISH");
  assert.equal(ready.atmStrike, 25000);
  assert.equal(ready.oi15m.pcrStart, 1.197);
  assert.equal(ready.oi15m.pcrNow, 1.314);
  assert.equal(ready.oi15m.pcrChange, 0.118);
  assert.equal(ready.strikeRows.length, 4);
  assert.equal(ready.topCallOiStrikes[0].strike, 25100);
  assert.equal(ready.topPutOiStrikes[0].strike, 25000);
  assert.ok(Number.isFinite(ready.maxPain));
});

test("missing option-chain data stays unavailable rather than inventing PCR", () => {
  const result = summarizeNiftyOptionChain(null, now);
  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(result.globalPcr, undefined);
});

test("chart-pattern detector identifies completed-candle engulfing pattern", () => {
  const candles = Array.from({ length: 20 }, (_, i) => ({
    t: now / 1000 - (22 - i) * 300, o: 95, h: 100, l: 90, c: 96, v: 100
  }));
  candles.push({ t: now / 1000 - 600, o: 98, h: 99, l: 94, c: 96, v: 100 });
  candles.push({ t: now / 1000 - 300, o: 95, h: 100, l: 94, c: 99, v: 100 });
  const result = detectNiftyChartPatterns(candles);
  assert.equal(result.status, "READY");
  assert.ok(result.patterns.some(x => x.name === "Bullish engulfing"));
  assert.equal(result.bias, "BULLISH");
});

test("chart-pattern consensus requires 5M, 15M and 30M to agree", () => {
  const base = Array.from({ length: 22 }, (_, i) => ({
    t: now / 1000 - (22 - i) * 300, o: 95, h: 100, l: 90, c: 96, v: 100
  }));
  const bullish = base.map(x => ({ ...x }));
  bullish[bullish.length - 1] = {
    t: now / 1000 - 300, o: 99, h: 103, l: 98, c: 102, v: 150
  };
  const result = buildMarketImpact({
    candles: base, candles15m: bullish, candles30m: bullish,
    coreDirection: "WAIT", now
  });
  assert.equal(result.patterns.timeframes["5M"].bias, "MIXED");
  assert.equal(result.patterns.timeframes["15M"].bias, "BULLISH");
  assert.equal(result.patterns.timeframes["30M"].bias, "BULLISH");
  assert.equal(result.patterns.bias, "MIXED");
  assert.equal(result.votes.some(x => x.source === "NIFTY_MULTI_TF_CHART_PATTERN"), false);
});

test("NSE corporate news parser matches constituent and labels rule-based headline tone", () => {
  const xml = [
    "<rss><channel>",
    "<item><title>ICICI Bank announces profit rises after strong quarter</title>",
    "<link>https://www.nseindia.com/example/icici</link>",
    "<description><![CDATA[Company update reports record profit.]]></description>",
    "<pubDate>Mon, 07 Dec 2026 09:45:00 GMT</pubDate></item>",
    "<item><title>HDFC Bank regulatory investigation update</title>",
    "<link>https://www.nseindia.com/example/hdfc</link>",
    "<description>Investigation by regulator disclosed.</description>",
    "<pubDate>Mon, 07 Dec 2026 09:40:00 GMT</pubDate></item>",
    "<item><title>Unrelated company announcement</title>",
    "<link>https://www.nseindia.com/example/other</link>",
    "<description>Nothing relevant.</description>",
    "<pubDate>Mon, 07 Dec 2026 09:35:00 GMT</pubDate></item>",
    "</channel></rss>"
  ].join("");
  const result = parseNseCorporateNews(xml, now);
  assert.equal(result.status, "LIVE");
  assert.equal(result.matchedCount, 2);
  assert.equal(result.positiveCount, 1);
  assert.equal(result.negativeCount, 1);
  assert.equal(result.riskAlert, true);
  assert.equal(result.headlines[0].symbol, "ICICIBANK");
});

test("news by itself cannot create a directional market-impact vote", () => {
  const xml = [
    "<rss><channel><item>",
    "<title>ICICI Bank announces large order win</title>",
    "<link>https://www.nseindia.com/example</link>",
    "<description>New order received.</description>",
    "<pubDate>Mon, 07 Dec 2026 09:45:00 GMT</pubDate>",
    "</item></channel></rss>"
  ].join("");
  const result = buildMarketImpact({ newsXml: xml, coreDirection: "BULLISH", now });
  assert.equal(result.bias, "INSUFFICIENT");
  assert.equal(result.agreement, "NOT_AVAILABLE");
  assert.equal(result.validation, "NOT_YET_BACKTESTED");
  assert.equal(result.mode, "SHADOW_CONFIRMATION");
});

test("two agreeing live impact sources may support but do not override the core rule", () => {
  const history = [{ at: now - 15 * 60 * 1000, rows: [
    { type: "CE", strike: 24800, oi: 45 },
    { type: "CE", strike: 24900, oi: 70 },
    { type: "CE", strike: 25000, oi: 80 },
    { type: "CE", strike: 25100, oi: 110 },
    { type: "PE", strike: 24800, oi: 55 },
    { type: "PE", strike: 24900, oi: 115 },
    { type: "PE", strike: 25000, oi: 120 },
    { type: "PE", strike: 25100, oi: 75 }
  ] }];
  const result = buildMarketImpact({
    componentRows: makeRows(1), optionChainResponse: bullishOptions,
    optionOiHistory: history, underlyingPrice: 25000,
    candles: [], candles15m: [], candles30m: [], coreDirection: "BULLISH", marketSessionLikely: true, now
  });
  assert.equal(result.bias, "BULLISH");
  assert.equal(result.agreement, "SUPPORTS_CORE");
  assert.equal(result.mode, "SHADOW_CONFIRMATION");
  assert.equal(result.validation, "NOT_YET_BACKTESTED");
});

test("mixed constituent and option context does not force a new direction", () => {
  const rows = makeRows(-1);
  const bearishOptions = {
    s: "ok",
    data: {
      callOi: 1500, putOi: 1000,
      optionsChain: [
        { option_type: "CE", strike_price: 24800, oi: 200, oich: 60 },
        { option_type: "CE", strike_price: 24900, oi: 180, oich: 50 },
        { option_type: "CE", strike_price: 25000, oi: 160, oich: 40 },
        { option_type: "CE", strike_price: 25100, oi: 140, oich: 30 },
        { option_type: "PE", strike_price: 24800, oi: 90, oich: 10 },
        { option_type: "PE", strike_price: 24900, oi: 100, oich: 10 },
        { option_type: "PE", strike_price: 25000, oi: 110, oich: 10 },
        { option_type: "PE", strike_price: 25100, oi: 120, oich: 10 }
      ]
    }
  };
  const history = [{ at: now - 15 * 60 * 1000, rows: [
    { type: "CE", strike: 24800, oi: 140 },
    { type: "CE", strike: 24900, oi: 130 },
    { type: "CE", strike: 25000, oi: 120 },
    { type: "CE", strike: 25100, oi: 110 },
    { type: "PE", strike: 24800, oi: 80 },
    { type: "PE", strike: 24900, oi: 90 },
    { type: "PE", strike: 25000, oi: 100 },
    { type: "PE", strike: 25100, oi: 110 }
  ] }];
  const result = buildMarketImpact({
    componentRows: rows, optionChainResponse: bearishOptions,
    optionOiHistory: history, underlyingPrice: 25000,
    coreDirection: "BEARISH", marketSessionLikely: true, now
  });
  assert.equal(result.bias, "BEARISH");
  assert.equal(result.agreement, "SUPPORTS_CORE");
});


test("unified outlook reports weighted source agreement, not probability", () => {
  const result = buildUnifiedOutlook({
    prediction: {
      direction: "BULLISH", quoteFresh: true, signalReady: true,
      frames: { "5M": {}, "15M": {}, "30M": {} }
    },
    constituents: { status: "LIVE", bias: "BULLISH", freshCount: 50, total: 50 },
    sectorIndices: { status: "LIVE", bias: "BULLISH", freshCount: 14, total: 14 },
    options: { status: "LIVE", bias: "BULLISH", oi15m: { status: "READY" } },
    patterns: { status: "READY", bias: "BEARISH" },
    news: { status: "LIVE", matchedCount: 2, positiveCount: 1, negativeCount: 1 },
    marketSessionLikely: true,
    now
  });
  assert.equal(result.status, "READY");
  assert.equal(result.direction, "BULLISH");
  assert.equal(result.candidateDirection, "BULLISH");
  assert.equal(result.coreAligned, true);
  assert.equal(result.directionalAgreementPct, 85);
  assert.equal(result.bullishPct, 85);
  assert.equal(result.bearishPct, 10);
  assert.equal(result.mixedPct, 5);
  assert.equal(result.coveragePct, 95.2);
  assert.equal(result.activeSources, 6);
  assert.equal(result.totalSources, 7);
  assert.equal(result.sourceAudit.length, 7);
  assert.equal(result.sourceAudit.find(x => x.key === "ORDER_BOOK_DEPTH").active, false);
  assert.equal(result.decisionThresholdPct, 68);
  assert.equal(result.calibration, "NOT_BACKTESTED");
  assert.match(result.disclaimer, /not a win probability/i);
});

test("Liquidity observations appear in source audit as zero-weight shadow inputs only", () => {
  const base = buildUnifiedOutlook({
    prediction: {
      direction: "BULLISH", quoteFresh: true, signalReady: true,
      frames: { "5M": {}, "15M": {}, "30M": {} }
    },
    constituents: { status: "LIVE", bias: "BULLISH", freshCount: 50, total: 50 },
    sectorIndices: { status: "LIVE", bias: "BULLISH", freshCount: 14, total: 14 },
    marketSessionLikely: true,
    now
  });
  const attached = appendLiquidityShadowSources(base, {
    status: "READY",
    depthPersistence: { status: "READY", signal: "BULLISH", sampleCount: 4, spanSeconds: 20, reason: "Bid persistence observed." },
    sweep: { status: "READY", signal: "BEARISH", reason: "Recent high swept and reclaimed." },
    volumeProfile: { status: "READY", bias: "BALANCED", bars: 18, reason: "Close is inside value area." }
  }, {
    status: "LIVE", provider: "FYERS_API_V3", symbol: "NSE:NIFTY26DECFUT",
    candleCount: 20, positiveVolumeCandles: 18
  });
  const rows = attached.sourceAudit.filter(row => row.shadowOnly);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.key), [
    "LIQUIDITY_DEPTH_PERSISTENCE",
    "LIQUIDITY_SWEEP_RECLAIM",
    "LIQUIDITY_BAR_VOLUME_PROFILE"
  ]);
  assert.deepEqual(rows.map(row => row.bias), ["BULLISH", "BEARISH", "WAIT"]);
  assert.ok(rows.every(row => row.weight === 0 && row.active === false && row.status === "SHADOW_ONLY"));
  assert.equal(attached.totalSources, base.totalSources);
  assert.equal(attached.totalPossibleWeight, base.totalPossibleWeight);
  assert.equal(attached.availableWeight, base.availableWeight);
  assert.equal(attached.factors.length, base.factors.length);
  assert.match(rows[2].reason, /positive-volume bars/);
  assert.match(rows[2].reason, /NOT BACKTESTED/);
});

test("unified outlook returns MIXED when no direction has 55% weighted support", () => {
  const result = buildUnifiedOutlook({
    prediction: { direction: "BULLISH", quoteFresh: true, signalReady: true },
    constituents: { status: "LIVE", bias: "BEARISH", freshCount: 50, total: 50 },
    sectorIndices: { status: "LIVE", bias: "BEARISH", freshCount: 14, total: 14 },
    options: { status: "LIVE", bias: "BULLISH", oi15m: { status: "READY" } },
    patterns: { status: "READY", bias: "MIXED" },
    news: { status: "LIVE", matchedCount: 2, positiveCount: 1, negativeCount: 1 },
    marketSessionLikely: true,
    now
  });
  assert.equal(result.status, "WAIT_SOURCE_AGREEMENT");
  assert.equal(result.direction, "WAIT");
  assert.equal(result.candidateDirection, "WAIT");
  assert.equal(result.directionalAgreementPct, null);
  assert.equal(result.bullishPct, 50);
  assert.equal(result.bearishPct, 35);
  assert.equal(result.mixedPct, 15);
});

test("unified outlook blocks forecast when market is closed or source coverage is insufficient", () => {
  const closed = buildUnifiedOutlook({
    prediction: { direction: "BULLISH", quoteFresh: true, signalReady: true },
    constituents: { status: "LIVE", bias: "BULLISH" },
    sectorIndices: { status: "LIVE", bias: "BULLISH" },
    marketSessionLikely: false,
    now
  });
  assert.equal(closed.status, "WAIT_MARKET_CLOSED");
  assert.equal(closed.direction, "WAIT");
  assert.equal(closed.directionalAgreementPct, null);

  const thin = buildUnifiedOutlook({
    prediction: { direction: "BULLISH", quoteFresh: true, signalReady: true },
    patterns: { status: "READY", bias: "BULLISH" },
    marketSessionLikely: true,
    now
  });
  assert.equal(thin.coveragePct, 42.9);
  assert.equal(thin.status, "WAIT_SOURCE_COVERAGE");
  assert.equal(thin.direction, "WAIT");
  assert.equal(thin.directionalAgreementPct, null);
});

test("15-minute option OI vote needs a snapshot near the 15-minute baseline", () => {
  const staleHistory = [{
    at: now - 25 * 60 * 1000,
    rows: [{ type: "CE", strike: 25000, oi: 80 }, { type: "PE", strike: 25000, oi: 120 }]
  }];
  const result = summarizeNiftyOptionChain(bullishOptions, now, staleHistory, 25000);
  assert.equal(result.status, "LIVE");
  assert.equal(result.oi15m.status, "WARMING");
  assert.equal(result.bias, "WARMING");
});


test("stale option-chain snapshots never produce a directional PCR vote", () => {
  const result = summarizeNiftyOptionChain(bullishOptions, now, [], 25000, now - 180_000);
  assert.equal(result.status, "STALE");
  assert.equal(result.bias, "INSUFFICIENT");
  assert.equal(result.snapshotAgeSec, 180);
});


test("PCR direction remains WAIT outside NSE regular market hours", () => {
  const history = [{
    at: now - 15 * 60 * 1000,
    rows: [
      { type: "CE", strike: 24800, oi: 45 }, { type: "CE", strike: 24900, oi: 70 },
      { type: "CE", strike: 25000, oi: 80 }, { type: "CE", strike: 25100, oi: 110 },
      { type: "PE", strike: 24800, oi: 55 }, { type: "PE", strike: 24900, oi: 115 },
      { type: "PE", strike: 25000, oi: 120 }, { type: "PE", strike: 25100, oi: 75 }
    ]
  }];
  const result = summarizeNiftyOptionChain(bullishOptions, now, history, 25000, now, false);
  assert.equal(result.status, "LIVE");
  assert.equal(result.marketSessionLikely, false);
  assert.equal(result.bias, "INSUFFICIENT");
});

test("closed NSE session prevents option-chain votes in market impact", () => {
  const history = [{
    at: now - 15 * 60 * 1000,
    rows: [
      { type: "CE", strike: 24800, oi: 45 }, { type: "CE", strike: 24900, oi: 70 },
      { type: "CE", strike: 25000, oi: 80 }, { type: "CE", strike: 25100, oi: 110 },
      { type: "PE", strike: 24800, oi: 55 }, { type: "PE", strike: 24900, oi: 115 },
      { type: "PE", strike: 25000, oi: 120 }, { type: "PE", strike: 25100, oi: 75 }
    ]
  }];
  const result = buildMarketImpact({
    componentRows: makeRows(1), optionChainResponse: bullishOptions,
    optionOiHistory: history, underlyingPrice: 25000,
    coreDirection: "BULLISH", marketSessionLikely: false, now
  });
  assert.equal(result.options.bias, "INSUFFICIENT");
  assert.equal(result.votes.some(x => x.source === "NEAR_ATM_15M_OPTION_OI"), false);
});

test("unified direction requires 68% weighted agreement and core MTF alignment", () => {
  const base = {
    prediction: { direction: "BULLISH", quoteFresh: true, signalReady: true },
    constituents: { status: "LIVE", bias: "BULLISH" },
    sectorIndices: { status: "LIVE", bias: "BULLISH" },
    options: { status: "LIVE", bias: "BULLISH", oi15m: { status: "READY" } },
    marketSessionLikely: true,
    now
  };
  const aligned = buildUnifiedOutlook(base);
  assert.equal(aligned.status, "READY");
  assert.equal(aligned.direction, "BULLISH");
  assert.equal(aligned.directionalAgreementPct, 100);
  assert.equal(aligned.coreAligned, true);
  assert.equal(aligned.calibration, "NOT_BACKTESTED");

  const opposing = buildUnifiedOutlook({
    ...base,
    constituents: { status: "LIVE", bias: "BEARISH" },
    sectorIndices: { status: "LIVE", bias: "BEARISH" },
    options: { status: "LIVE", bias: "BEARISH", oi15m: { status: "READY" } },
    patterns: { status: "READY", bias: "BEARISH" },
    orderBook: { status: "LIVE", bias: "BEARISH" },
    news: { status: "LIVE", matchedCount: 1, positiveCount: 0, negativeCount: 1 }
  });
  assert.equal(opposing.candidateDirection, "WAIT");
  assert.equal(opposing.direction, "WAIT");
  assert.equal(opposing.directionalAgreementPct, null);
});

test("unified direction remains WAIT if the core MTF signal itself is WAIT", () => {
  const result = buildUnifiedOutlook({
    prediction: {
      direction: "WAIT", quoteFresh: true, signalReady: false,
      frames: { "5M": {}, "15M": {}, "30M": {} }
    },
    constituents: { status: "LIVE", bias: "BULLISH" },
    sectorIndices: { status: "LIVE", bias: "BULLISH" },
    options: { status: "LIVE", bias: "BULLISH", oi15m: { status: "READY" } },
    marketSessionLikely: true,
    now
  });
  assert.equal(result.direction, "WAIT");
  assert.equal(result.status, "WAIT_CORE_MTF");
  assert.equal(result.directionalAgreementPct, null);
});
