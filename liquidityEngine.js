const MAX_DEPTH_AGE_SECONDS = 20;
const DEPTH_WINDOW_MS = 90_000;
const HISTORY_WINDOW_MS = 20 * 60_000;
const PROFILE_BIN_POINTS = 5;
const IST_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
});

function finite(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value, places = 2) {
  if (!Number.isFinite(Number(value))) return null;
  return Number(Number(value).toFixed(places));
}

function istDate(epochSeconds) {
  const parts = IST_DATE_FORMATTER.formatToParts(new Date(Number(epochSeconds) * 1000));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return p.year + "-" + p.month + "-" + p.day;
}

function validCandles(candles, now) {
  const today = istDate(now / 1000);
  return (Array.isArray(candles) ? candles : [])
    .filter(c => [c?.t, c?.o, c?.h, c?.l, c?.c, c?.v].every(x => finite(x) !== null)
      && Number(c.t) > 0
      && Number(c.h) >= Math.max(Number(c.o), Number(c.c))
      && Number(c.l) <= Math.min(Number(c.o), Number(c.c))
      && Number(c.h) >= Number(c.l)
      && Number(c.v) >= 0
      && Number(c.t) + 300 <= now / 1000
      && istDate(c.t) === today)
    .sort((a, b) => Number(a.t) - Number(b.t));
}

/**
 * Retains distinct, fresh snapshots from the same front-month contract.
 * This is process memory only: it intentionally warms up again after a restart.
 */
export function recordDepthSample(history, orderBook, now = Date.now()) {
  const samples = Array.isArray(history) ? history : [];
  const kept = samples.filter(x => finite(x?.at) !== null
    && x.at >= now - HISTORY_WINDOW_MS && x.at <= now + 5000);

  if (orderBook?.status !== "LIVE" || !orderBook?.symbol) return kept;
  const at = Date.parse(orderBook.sampledAt || "");
  const ageSec = Number.isFinite(at) ? (now - at) / 1000 : null;
  if (ageSec === null || ageSec < -5 || ageSec > MAX_DEPTH_AGE_SECONDS) return kept;

  const bidQty = finite(orderBook.top5BidQty);
  const askQty = finite(orderBook.top5AskQty);
  const imbalance = finite(orderBook.top5ImbalancePct);
  if (bidQty === null || askQty === null || imbalance === null || bidQty < 0 || askQty < 0) return kept;
  if (kept.some(x => x.at === at && x.symbol === orderBook.symbol)) return kept;

  kept.push({
    at,
    symbol: String(orderBook.symbol),
    bidQty,
    askQty,
    imbalancePct: imbalance,
    spreadPoints: finite(orderBook.spreadPoints)
  });
  return kept.slice(-180);
}

function summarizeDepthPersistence(orderBook, history, now) {
  const empty = {
    status: "WARMING", signal: "WAIT", sampleCount: 0, spanSeconds: null,
    meanImbalancePct: null, directionalConsistencyPct: null,
    reason: "Need at least three distinct fresh depth snapshots spanning 15 seconds."
  };
  if (orderBook?.status !== "LIVE" || finite(orderBook.snapshotAgeSec) === null
    || Number(orderBook.snapshotAgeSec) < -5 || Number(orderBook.snapshotAgeSec) > MAX_DEPTH_AGE_SECONDS) {
    return { ...empty, status: orderBook?.status === "MARKET_CLOSED" ? "MARKET_CLOSED" : "UNAVAILABLE",
      reason: "A fresh in-session five-level NIFTY Futures depth snapshot is required." };
  }
  const symbol = String(orderBook.symbol || "");
  const rows = (Array.isArray(history) ? history : [])
    .filter(x => x.symbol === symbol && x.at >= now - DEPTH_WINDOW_MS && x.at <= now + 5000)
    .sort((a, b) => a.at - b.at)
    .slice(-6);
  if (rows.length < 3 || rows.at(-1).at - rows[0].at < 15_000) {
    return { ...empty, sampleCount: rows.length,
      spanSeconds: rows.length > 1 ? round((rows.at(-1).at - rows[0].at) / 1000, 1) : 0 };
  }
  const meanImbalancePct = rows.reduce((sum, x) => sum + x.imbalancePct, 0) / rows.length;
  const positive = rows.filter(x => x.imbalancePct >= 5).length;
  const negative = rows.filter(x => x.imbalancePct <= -5).length;
  const directionalConsistencyPct = Math.max(positive, negative) / rows.length * 100;
  const signal = meanImbalancePct >= 8 && positive / rows.length >= 0.75 ? "BULLISH"
    : meanImbalancePct <= -8 && negative / rows.length >= 0.75 ? "BEARISH" : "MIXED";
  return {
    status: "READY", signal, sampleCount: rows.length,
    spanSeconds: round((rows.at(-1).at - rows[0].at) / 1000, 1),
    meanImbalancePct: round(meanImbalancePct, 1),
    directionalConsistencyPct: round(directionalConsistencyPct, 1),
    latestSpreadPoints: finite(orderBook.spreadPoints),
    reason: signal === "BULLISH" ? "Bid-side depth imbalance persisted across distinct snapshots."
      : signal === "BEARISH" ? "Ask-side depth imbalance persisted across distinct snapshots."
      : "Depth imbalance did not remain directionally consistent across the sample window."
  };
}

function detectRecentLiquiditySweep(candles, now) {
  const rows = validCandles(candles, now);
  if (rows.length < 8) {
    return { status: "WARMING", signal: "WAIT", event: null,
      reason: "At least eight completed 5-minute candles from the current IST session are required." };
  }
  const start = Math.max(6, rows.length - 3);
  for (let index = rows.length - 1; index >= start; index -= 1) {
    const bar = rows[index];
    const prior = rows.slice(Math.max(0, index - 12), index);
    if (prior.length < 6) continue;
    const priorLow = Math.min(...prior.map(x => Number(x.l)));
    const priorHigh = Math.max(...prior.map(x => Number(x.h)));
    const range = Math.max(0.01, Number(bar.h) - Number(bar.l));
    const tolerance = Math.max(0.05, range * 0.02);
    const sweptLow = Number(bar.l) < priorLow - tolerance && Number(bar.c) > priorLow;
    const sweptHigh = Number(bar.h) > priorHigh + tolerance && Number(bar.c) < priorHigh;
    if (sweptLow && sweptHigh) {
      return { status: "READY", signal: "MIXED", event: {
        direction: "MIXED", candleAt: new Date(Number(bar.t) * 1000).toISOString(),
        priorLow: round(priorLow), priorHigh: round(priorHigh), ageBars: rows.length - 1 - index
      }, reason: "Both sides of the recent range were swept and reclaimed in the same candle; directional read withheld." };
    }
    if (sweptLow || sweptHigh) {
      const direction = sweptLow ? "BULLISH" : "BEARISH";
      const level = sweptLow ? priorLow : priorHigh;
      return { status: "READY", signal: direction, event: {
        direction, side: sweptLow ? "LOW" : "HIGH", level: round(level),
        candleAt: new Date(Number(bar.t) * 1000).toISOString(),
        excursionPoints: round(sweptLow ? priorLow - Number(bar.l) : Number(bar.h) - priorHigh),
        closeBackInside: true, ageBars: rows.length - 1 - index
      }, reason: direction === "BULLISH"
        ? "A completed 5-minute candle swept a recent low and closed back above that level."
        : "A completed 5-minute candle swept a recent high and closed back below that level."
      };
    }
  }
  return { status: "READY", signal: "NONE", event: null,
    reason: "No confirmed sweep-and-reclaim event in the latest three completed 5-minute candles." };
}

function buildBarVolumeProfile(candles, now) {
  const rows = validCandles(candles, now).filter(x => Number(x.v) > 0);
  if (rows.length < 12) {
    return { status: "WARMING", method: "BAR_VOLUME_PROXY", bias: "WAIT",
      bars: rows.length, poc: null, vah: null, val: null,
      reason: "At least 12 completed current-session bars with positive volume are required." };
  }
  const bins = new Map();
  let totalVolume = 0;
  for (const bar of rows) {
    const typicalPrice = (Number(bar.h) + Number(bar.l) + Number(bar.c)) / 3;
    const key = Math.round(typicalPrice / PROFILE_BIN_POINTS) * PROFILE_BIN_POINTS;
    const volume = Number(bar.v);
    bins.set(key, (bins.get(key) || 0) + volume);
    totalVolume += volume;
  }
  if (!(totalVolume > 0) || !bins.size) {
    return { status: "UNAVAILABLE", method: "BAR_VOLUME_PROXY", bias: "WAIT",
      bars: rows.length, poc: null, vah: null, val: null, reason: "No usable positive candle volume." };
  }
  const entries = [...bins.entries()].sort((a, b) => b[1] - a[1]);
  const minPrice = Math.min(...bins.keys());
  const maxPrice = Math.max(...bins.keys());
  const firstBin = Math.floor(minPrice / PROFILE_BIN_POINTS) * PROFILE_BIN_POINTS;
  const lastBin = Math.ceil(maxPrice / PROFILE_BIN_POINTS) * PROFILE_BIN_POINTS;
  const denseBins = [];
  for (let price = firstBin; price <= lastBin; price += PROFILE_BIN_POINTS) {
    denseBins.push({ price, volume: bins.get(price) || 0 });
  }
  let pocIndex = 0;
  for (let i = 1; i < denseBins.length; i += 1) {
    if (denseBins[i].volume > denseBins[pocIndex].volume) pocIndex = i;
  }
  let lowIndex = pocIndex;
  let highIndex = pocIndex;
  let covered = denseBins[pocIndex].volume;
  while (covered / totalVolume < 0.70 && (lowIndex > 0 || highIndex < denseBins.length - 1)) {
    const lowerVolume = lowIndex > 0 ? denseBins[lowIndex - 1].volume : -1;
    const higherVolume = highIndex < denseBins.length - 1 ? denseBins[highIndex + 1].volume : -1;
    if (higherVolume >= lowerVolume && highIndex < denseBins.length - 1) {
      highIndex += 1;
      covered += denseBins[highIndex].volume;
    } else if (lowIndex > 0) {
      lowIndex -= 1;
      covered += denseBins[lowIndex].volume;
    } else {
      break;
    }
  }
  const poc = denseBins[pocIndex].price;
  const val = denseBins[lowIndex].price;
  const vah = denseBins[highIndex].price;
  const lastClose = Number(rows.at(-1).c);
  const bias = lastClose > vah ? "BULLISH" : lastClose < val ? "BEARISH" : "BALANCED";
  const topNodes = entries.slice(0, 3).map(([price, volume]) => ({
    price, volume: round(volume, 0), sharePct: round(volume / totalVolume * 100, 1)
  }));
  return {
    status: "READY", method: "BAR_VOLUME_PROXY", bias, bars: rows.length,
    totalVolume: round(totalVolume, 0), binSizePoints: PROFILE_BIN_POINTS,
    poc: round(poc), vah: round(vah), val: round(val), lastClose: round(lastClose),
    valueAreaVolumePct: round(covered / totalVolume * 100, 1),
    topNodes,
    reason: bias === "BULLISH" ? "Last close is above the approximate 70% bar-volume value area."
      : bias === "BEARISH" ? "Last close is below the approximate 70% bar-volume value area."
      : "Last close is inside the approximate bar-volume value area.",
    disclaimer: "This is a bar-volume proxy: each 5-minute candle's full volume is assigned to its typical price. It is not transaction-level volume-at-price or an exchange footprint."
  };
}

export function buildLiquidityIntelligence({
  candles = [], orderBook = {}, depthHistory = [],
  marketSessionLikely = false, now = Date.now()
} = {}) {
  if (!marketSessionLikely) {
    return {
      schema: "PTD_LIQUIDITY_INTELLIGENCE_V1", status: "MARKET_CLOSED",
      signal: "WAIT", votes: [], depthPersistence: null, sweep: null,
      volumeProfile: null, affectsPrediction: false, probabilityPct: null,
      calibration: "NOT_BACKTESTED", historyMode: "IN_MEMORY_WARMUP",
      reason: "NSE regular market is closed; live liquidity readings are disabled.",
      disclaimer: "Shadow-only confirmation; no impact on the main NIFTY direction or weighted agreement."
    };
  }
  const depthPersistence = summarizeDepthPersistence(orderBook, depthHistory, now);
  const sweep = detectRecentLiquiditySweep(candles, now);
  const volumeProfile = buildBarVolumeProfile(candles, now);
  const votes = [];
  if (depthPersistence.status === "READY" && ["BULLISH", "BEARISH"].includes(depthPersistence.signal)) {
    votes.push({ source: "DEPTH_PERSISTENCE", direction: depthPersistence.signal });
  }
  if (sweep.status === "READY" && ["BULLISH", "BEARISH"].includes(sweep.signal)) {
    votes.push({ source: "SWEEP_RECLAIM", direction: sweep.signal });
  }
  if (volumeProfile.status === "READY" && ["BULLISH", "BEARISH"].includes(volumeProfile.bias)) {
    votes.push({ source: "BAR_VOLUME_PROFILE", direction: volumeProfile.bias });
  }
  const bullish = votes.filter(x => x.direction === "BULLISH").length;
  const bearish = votes.filter(x => x.direction === "BEARISH").length;
  const signal = bullish >= 2 && bearish === 0 ? "BULLISH"
    : bearish >= 2 && bullish === 0 ? "BEARISH"
      : bullish > 0 && bearish > 0 ? "MIXED" : "WAIT";
  const readyComponents = [depthPersistence, sweep, volumeProfile]
    .filter(x => x?.status === "READY").length;
  const status = readyComponents >= 2 ? "READY" : "WARMING";
  return {
    schema: "PTD_LIQUIDITY_INTELLIGENCE_V1", status, signal, votes,
    depthPersistence, sweep, volumeProfile,
    readyComponents, totalComponents: 3,
    affectsPrediction: false, probabilityPct: null,
    calibration: "NOT_BACKTESTED", historyMode: "IN_MEMORY_WARMUP",
    reason: signal === "BULLISH" ? "At least two of the three liquidity components support bullish context."
      : signal === "BEARISH" ? "At least two of the three liquidity components support bearish context."
      : signal === "MIXED" ? "Liquidity components disagree; no directional confirmation."
      : "Fewer than two directional liquidity components agree; no liquidity direction is issued.",
    disclaimer: "SHADOW ONLY: not included in the primary 68% score. Depth is resting Futures liquidity; sweeps are completed-candle wick/reclaim heuristics; volume profile is approximate 5-minute bar-volume allocation. No true executed Bid x Ask delta, CVD, absorption or win probability is inferred."
  };
}
