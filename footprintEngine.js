const LEVEL_WEIGHTS = [5, 4, 3, 2, 1];

function finite(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value, places = 2) {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function normalizeLevels(rows, side) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 5).map((row) => ({
    price: finite(row?.price),
    quantity: finite(row?.quantity),
    orders: finite(row?.orders)
  })).filter((row) => row.price !== null && row.price > 0 &&
    row.quantity !== null && row.quantity >= 0 &&
    (row.orders === null || row.orders >= 0))
    .sort((a, b) => side === "bid" ? b.price - a.price : a.price - b.price);
}

function longestRun(rows, predicate) {
  let longest = 0;
  let current = 0;
  for (const row of rows) {
    if (predicate(row)) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

/**
 * Builds a transparent order-book footprint proxy from FYERS five-level depth.
 * It deliberately does not infer executed Bid x Ask volume, trade delta,
 * absorption, exhaustion, probability, or institutional intent.
 */
export function buildFootprintRadar(orderBook = {}, now = Date.now(), marketSessionLikely = true) {
  const snapshotAgeSec = finite(orderBook?.snapshotAgeSec);
  const bidLevels = normalizeLevels(orderBook?.bids, "bid");
  const askLevels = normalizeLevels(orderBook?.asks, "ask");
  const sourceLive = orderBook?.status === "LIVE" && snapshotAgeSec !== null &&
    snapshotAgeSec >= -5 && snapshotAgeSec <= 20;
  const status = !marketSessionLikely ? "MARKET_CLOSED"
    : !sourceLive ? (orderBook?.status === "UNAVAILABLE" ? "UNAVAILABLE" : "STALE")
    : bidLevels.length < 3 || askLevels.length < 3 ? "UNAVAILABLE" : "LIVE";

  const common = {
    schema: "PTD_FOOTPRINT_RADAR_V1",
    mode: "DEPTH_PROXY_SHADOW",
    source: "FYERS_NIFTY_FUTURES_DEPTH",
    status,
    signal: "WAIT",
    symbol: String(orderBook?.symbol || ""),
    expiry: orderBook?.expiry ?? null,
    sampledAt: orderBook?.sampledAt || null,
    snapshotAgeSec,
    marketSessionLikely: Boolean(marketSessionLikely),
    affectsPrediction: false,
    generatesProbability: false,
    probabilityPct: null,
    calibration: "NOT_BACKTESTED",
    context: !marketSessionLikely ? "NSE regular market is closed; live footprint-proxy direction is disabled."
      : status === "STALE" ? "Depth snapshot is stale; no directional order-flow read is allowed."
      : status === "UNAVAILABLE" ? "At least three valid bid and ask levels with a fresh snapshot are required."
      : "Live five-level displayed liquidity only; this is not an executed-trade footprint."
  };

  if (status !== "LIVE") {
    return {
      ...common,
      bidLevels: [], askLevels: [], rows: [],
      totalBidQty: null, totalAskQty: null, weightedImbalancePct: null,
      imbalancePct: null, stackedDepth: { status: "WAIT", side: "NONE", levels: 0, ratio: null },
      bidWall: null, askWall: null,
      delta: { status: "NOT_AVAILABLE", value: null, reason: "Trade-side classified executions are not available in this depth snapshot." },
      absorption: { status: "NOT_AVAILABLE", reason: "Executed trade flow is required; resting liquidity alone cannot confirm absorption." },
      exhaustion: { status: "NOT_AVAILABLE", reason: "Executed trade flow and price response are required to test exhaustion." }
    };
  }

  const bids = bidLevels.slice(0, 5);
  const asks = askLevels.slice(0, 5);
  const count = Math.min(bids.length, asks.length, 5);
  const rows = [];
  let bidQty = 0, askQty = 0, weightedBidQty = 0, weightedAskQty = 0;
  for (let i = 0; i < count; i += 1) {
    const bid = bids[i], ask = asks[i], weight = LEVEL_WEIGHTS[i];
    bidQty += bid.quantity;
    askQty += ask.quantity;
    weightedBidQty += bid.quantity * weight;
    weightedAskQty += ask.quantity * weight;
    const pairedTotal = bid.quantity + ask.quantity;
    rows.push({
      level: i + 1,
      weight,
      bidPrice: bid.price,
      bidQty: bid.quantity,
      bidOrders: bid.orders,
      askPrice: ask.price,
      askQty: ask.quantity,
      askOrders: ask.orders,
      pairedDepthImbalancePct: pairedTotal > 0 ? round((bid.quantity - ask.quantity) / pairedTotal * 100, 1) : 0,
      bidAskRatio: ask.quantity > 0 ? round(bid.quantity / ask.quantity, 2) : bid.quantity > 0 ? null : 1
    });
  }

  const plainTotal = bidQty + askQty;
  const weightedTotal = weightedBidQty + weightedAskQty;
  const imbalancePct = plainTotal > 0 ? round((bidQty - askQty) / plainTotal * 100, 1) : 0;
  const weightedImbalancePct = weightedTotal > 0
    ? round((weightedBidQty - weightedAskQty) / weightedTotal * 100, 1) : 0;
  const signal = imbalancePct >= 12 && weightedImbalancePct >= 18 ? "BULLISH"
    : imbalancePct <= -12 && weightedImbalancePct <= -18 ? "BEARISH" : "MIXED";

  const bidStack = longestRun(rows, (row) => row.askQty > 0 && row.bidQty / row.askQty >= 2.5);
  const askStack = longestRun(rows, (row) => row.bidQty > 0 && row.askQty / row.bidQty >= 2.5);
  const stackedDepth = bidStack >= 3
    ? { status: "DETECTED", side: "BID", levels: bidStack, ratio: 2.5 }
    : askStack >= 3
      ? { status: "DETECTED", side: "ASK", levels: askStack, ratio: 2.5 }
      : { status: "NOT_DETECTED", side: "NONE", levels: Math.max(bidStack, askStack), ratio: 2.5 };

  const maxByQty = (levels) => levels.reduce((best, row) => !best || row.quantity > best.quantity ? row : best, null);
  const bidWall = maxByQty(bids), askWall = maxByQty(asks);
  return {
    ...common,
    status: "LIVE",
    signal,
    context: signal === "BULLISH" ? "Bid-side displayed liquidity is stronger across total and weighted top-five depth."
      : signal === "BEARISH" ? "Ask-side displayed liquidity is stronger across total and weighted top-five depth."
      : "Displayed bid and ask liquidity do not meet the directional thresholds.",
    bidLevels: bids,
    askLevels: asks,
    rows,
    totalBidQty: round(bidQty, 2),
    totalAskQty: round(askQty, 2),
    weightedBidQty: round(weightedBidQty, 2),
    weightedAskQty: round(weightedAskQty, 2),
    imbalancePct,
    weightedImbalancePct,
    stackedDepth,
    bidWall: bidWall ? { price: bidWall.price, quantity: bidWall.quantity, orders: bidWall.orders } : null,
    askWall: askWall ? { price: askWall.price, quantity: askWall.quantity, orders: askWall.orders } : null,
    delta: { status: "NOT_AVAILABLE", value: null, reason: "Trade-side classified executions are not available; displayed depth is not executed volume." },
    absorption: { status: "NOT_AVAILABLE", reason: "Executed trade flow is required; resting liquidity alone cannot confirm absorption." },
    exhaustion: { status: "NOT_AVAILABLE", reason: "Executed trade flow and price response are required to test exhaustion." },
    disclaimer: "Depth-proxy shadow only. This module does not measure executed Bid x Ask volume and does not change the primary NIFTY direction signal."
  };
}
