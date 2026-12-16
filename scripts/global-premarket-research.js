import { setTimeout as sleep } from "node:timers/promises";

const IST = "Asia/Kolkata";
const BAR_SECONDS = 60 * 60;
const LOOKBACK_DAYS = 110;
const REQUIRED_SESSIONS = 60;
const SCALE_SESSIONS = 20;
const SIGNAL_THRESHOLD = 0.35;

const ASSETS = [
  { key: "nifty", symbol: "^NSEI", group: "local", role: "nifty" },
  { key: "bankNifty", symbol: "^NSEBANK", group: "local", role: "context" },
  { key: "sp500Futures", symbol: "ES=F", group: "usEquity", role: "overnight" },
  { key: "nasdaqFutures", symbol: "NQ=F", group: "usEquity", role: "overnight" },
  { key: "dowFutures", symbol: "YM=F", group: "usEquity", role: "overnight" },
  { key: "nikkei", symbol: "^N225", group: "asiaEquity", role: "asia" },
  { key: "hangSeng", symbol: "^HSI", group: "asiaEquity", role: "asia" },
  { key: "kospi", symbol: "^KS11", group: "asiaEquity", role: "asia" },
  { key: "shanghai", symbol: "000001.SS", group: "asiaEquity", role: "asia" },
  { key: "dxy", symbol: "DX-Y.NYB", group: "fxRisk", role: "overnight", sign: -1 },
  { key: "usdInr", symbol: "INR=X", group: "fxRisk", role: "overnight", sign: -1 },
  { key: "vix", symbol: "^VIX", group: "riskVol", role: "previousSession", sign: -1 },
  { key: "us10y", symbol: "^TNX", group: "riskVol", role: "previousSession", sign: -1 },
  { key: "brent", symbol: "BZ=F", group: "commodityRisk", role: "overnight", sign: -1 },
  { key: "copper", symbol: "HG=F", group: "commodityRisk", role: "overnight", sign: 1 },
  { key: "gold", symbol: "GC=F", group: "commodityRisk", role: "overnight", sign: -1 },
  { key: "dax", symbol: "^GDAXI", group: "europePrev", role: "previousSession" },
  { key: "ftse", symbol: "^FTSE", group: "europePrev", role: "previousSession" }
];

const GLOBAL_GROUPS = [
  "usEquity",
  "asiaEquity",
  "fxRisk",
  "riskVol",
  "commodityRisk",
  "europePrev"
];

const TZ_FORMATTERS = new Map();

function formatter(timeZone) {
  if (!TZ_FORMATTERS.has(timeZone)) {
    TZ_FORMATTERS.set(timeZone, new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }));
  }
  return TZ_FORMATTERS.get(timeZone);
}

export function zonedParts(epochSeconds, timeZone) {
  const parts = Object.fromEntries(
    formatter(timeZone).formatToParts(new Date(epochSeconds * 1000))
      .map(part => [part.type, part.value])
  );
  return {
    date: parts.year + "-" + parts.month + "-" + parts.day,
    hour: Number(parts.hour),
    minute: Number(parts.minute)
  };
}

function addDays(dateText, days) {
  const date = new Date(dateText + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function mean(values) {
  const valid = values.filter(value => Number.isFinite(value));
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function percentChange(from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0) return null;
  return (to / from - 1) * 100;
}

function parseYahooChart(payload, symbol) {
  const result = payload?.chart?.result?.[0];
  const timestamps = result?.timestamp || [];
  const quote = result?.indicators?.quote?.[0];
  const timeZone = result?.meta?.exchangeTimezoneName;
  if (!timestamps.length || !quote || !timeZone) {
    throw new Error(symbol + ": Yahoo returned no hourly OHLC or exchange timezone");
  }
  const bars = timestamps.map((timestamp, index) => ({
    t: Number(timestamp),
    o: Number(quote.open?.[index]),
    h: Number(quote.high?.[index]),
    l: Number(quote.low?.[index]),
    c: Number(quote.close?.[index])
  })).filter(bar =>
    Number.isFinite(bar.t) && bar.t > 0 &&
    [bar.o, bar.h, bar.l, bar.c].every(Number.isFinite) &&
    bar.o > 0 && bar.c > 0 && bar.h >= bar.l
  ).sort((a, b) => a.t - b.t);

  return {
    symbol,
    timeZone,
    bars: [...new Map(bars.map(bar => [bar.t, bar])).values()]
  };
}

async function fetchYahooHourly(symbol, from, to, fetchImpl) {
  const url = new URL("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol));
  url.search = new URLSearchParams({
    period1: String(from),
    period2: String(to),
    interval: "60m",
    events: "history"
  }).toString();

  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; PARTHAVI-Global-Premarket-Research/1.0)",
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(18000)
      });
      if (response.status === 429 || response.status >= 500) {
        await sleep(500 * (attempt + 1));
        throw new Error(symbol + ": Yahoo HTTP " + response.status);
      }
      if (!response.ok) throw new Error(symbol + ": Yahoo HTTP " + response.status);
      const payload = await response.json();
      if (payload?.chart?.error) {
        throw new Error(symbol + ": " + String(payload.chart.error.description || "Yahoo chart error"));
      }
      return parseYahooChart(payload, symbol);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(400 * (attempt + 1));
    }
  }
  throw lastError || new Error(symbol + ": Yahoo request failed");
}

async function fetchAssets(fetchImpl, now) {
  const to = Math.floor(now / 1000) - BAR_SECONDS;
  const from = to - LOOKBACK_DAYS * 86400;
  const output = {};
  const failures = [];
  let cursor = 0;
  const workers = Array.from({ length: 3 }, async () => {
    while (cursor < ASSETS.length) {
      const asset = ASSETS[cursor++];
      try {
        output[asset.key] = await fetchYahooHourly(asset.symbol, from, to, fetchImpl);
      } catch (error) {
        failures.push({ key: asset.key, symbol: asset.symbol, error: String(error?.message || error).slice(0, 180) });
      }
    }
  });
  await Promise.all(workers);
  return { output, failures, fetchedAt: new Date(now).toISOString() };
}

function lastClosedBefore(asset, cutoffSeconds) {
  if (!asset?.bars?.length) return null;
  for (let index = asset.bars.length - 1; index >= 0; index--) {
    const bar = asset.bars[index];
    if (bar.t + BAR_SECONDS <= cutoffSeconds) return bar;
  }
  return null;
}

function sourceSessionBars(asset, date, beforeDate = false) {
  if (!asset?.bars?.length) return [];
  return asset.bars.filter(bar => {
    const barDate = zonedParts(bar.t, asset.timeZone).date;
    return beforeDate ? barDate < date : barDate === date;
  });
}

function previousSessionMove(asset, beforeDate) {
  if (!asset?.bars?.length) return null;
  const dates = [...new Set(asset.bars
    .map(bar => zonedParts(bar.t, asset.timeZone).date)
    .filter(date => date < beforeDate))]
    .sort()
    .reverse();

  for (const date of dates) {
    const rows = sourceSessionBars(asset, date);
    if (rows.length < 2) continue;
    const first = rows[0];
    const last = rows.at(-1);
    const move = percentChange(first.o, last.c);
    if (move !== null) return { move, date, lastTimestamp: last.t + BAR_SECONDS };
  }
  return null;
}

function latestAtLocalClose(asset, date, closeMinute = 16 * 60) {
  if (!asset?.bars?.length) return null;
  let picked = null;
  for (const bar of asset.bars) {
    const end = zonedParts(bar.t + BAR_SECONDS, asset.timeZone);
    const endMinute = end.hour * 60 + end.minute;
    if (end.date === date && endMinute <= closeMinute && (!picked || bar.t > picked.t)) {
      picked = bar;
    }
  }
  return picked;
}

function overnightMove(asset, niftDate, cutoffSeconds) {
  const current = lastClosedBefore(asset, cutoffSeconds);
  const previousDate = addDays(niftDate, -1);
  const baseline = latestAtLocalClose(asset, previousDate, 16 * 60);
  if (!current || !baseline || current.t <= baseline.t) return null;
  return {
    move: percentChange(baseline.c, current.c),
    timestamp: current.t + BAR_SECONDS,
    baselineTimestamp: baseline.t + BAR_SECONDS
  };
}

function asiaSessionMove(asset, niftDate, cutoffSeconds) {
  if (!asset?.bars?.length) return null;
  const sessionBars = sourceSessionBars(asset, niftDate);
  const completed = sessionBars.filter(bar => bar.t + BAR_SECONDS <= cutoffSeconds);
  if (sessionBars.length < 1 || completed.length < 1) return null;
  const first = sessionBars[0];
  const last = completed.at(-1);
  const move = percentChange(first.o, last.c);
  if (move === null) return null;
  return {
    move,
    timestamp: last.t + BAR_SECONDS,
    sessionOpenTimestamp: first.t
  };
}

function signedMove(asset, niftDate, cutoffSeconds, role, sign = 1) {
  let result = null;
  if (role === "asia") result = asiaSessionMove(asset, niftDate, cutoffSeconds);
  else if (role === "previousSession") result = previousSessionMove(asset, niftDate);
  else result = overnightMove(asset, niftDate, cutoffSeconds);
  if (!result || !Number.isFinite(result.move)) return null;
  return { ...result, rawMovePct: result.move, move: result.move * sign };
}

function groupForSession(assets, niftDate, cutoffSeconds) {
  const byGroup = Object.fromEntries(GLOBAL_GROUPS.map(group => [group, []]));
  const assetMoves = {};

  for (const descriptor of ASSETS) {
    if (descriptor.group === "local" || descriptor.role === "context") continue;
    const asset = assets[descriptor.key];
    const value = signedMove(
      asset, niftDate, cutoffSeconds, descriptor.role, descriptor.sign ?? 1
    );
    if (!value) continue;
    byGroup[descriptor.group].push(value.move);
    assetMoves[descriptor.key] = {
      symbol: descriptor.symbol,
      signedMovePct: Number(value.move.toFixed(4)),
      rawMovePct: Number(value.rawMovePct.toFixed(4)),
      asOf: new Date(value.timestamp || value.lastTimestamp).toISOString(),
      method: descriptor.role
    };
  }

  const groups = {};
  for (const group of GLOBAL_GROUPS) {
    groups[group] = mean(byGroup[group]);
    if (groups[group] !== null) groups[group] = Number(groups[group].toFixed(5));
  }

  const nifty = assets.nifty;
  const previousNifty = previousSessionMove(nifty, niftDate);
  return {
    groups,
    assetMoves,
    previousNiftyMovePct: previousNifty ? Number(previousNifty.move.toFixed(5)) : null,
    previousNiftySession: previousNifty?.date || null,
    cutoff: new Date(cutoffSeconds * 1000).toISOString(),
    availableGroups: Object.values(groups).filter(Number.isFinite).length
  };
}

export function buildNiftySessions(niftyAsset) {
  if (!niftyAsset?.bars?.length) return [];
  const byDate = new Map();
  for (const bar of niftyAsset.bars) {
    const parts = zonedParts(bar.t, IST);
    if (!byDate.has(parts.date)) byDate.set(parts.date, []);
    byDate.get(parts.date).push(bar);
  }

  const sessions = [];
  for (const [date, rowsUnsorted] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const rows = rowsUnsorted.sort((a, b) => a.t - b.t);
    const first = rows.find(bar => {
      const parts = zonedParts(bar.t, IST);
      return parts.hour === 9 && parts.minute === 15;
    });
    if (!first || rows.length < 4) continue;
    const last = rows.at(-1);
    if (![first.o, first.c, last.c].every(Number.isFinite)) continue;
    const firstHourPct = percentChange(first.o, first.c);
    const dayPct = percentChange(first.o, last.c);
    if (firstHourPct === null || dayPct === null) continue;
    sessions.push({
      date,
      firstBar: first,
      lastBar: last,
      firstHourPct,
      dayPct,
      firstHourPoints: first.c - first.o,
      dayPoints: last.c - first.o
    });
  }
  return sessions;
}

export function fitFeatureScaler(rows) {
  const scaler = {};
  for (const group of GLOBAL_GROUPS) {
    const values = rows.map(row => row.features?.groups?.[group]).filter(Number.isFinite);
    const avg = mean(values);
    const variance = values.length
      ? mean(values.map(value => (value - avg) ** 2))
      : null;
    const deviation = variance === null ? null : Math.sqrt(variance);
    scaler[group] = {
      mean: avg,
      deviation: Number.isFinite(deviation) && deviation > 1e-8 ? deviation : 1,
      trainingSamples: values.length
    };
  }
  return scaler;
}

export function scoreFeatureGroups(groups, scaler) {
  const zScores = {};
  for (const group of GLOBAL_GROUPS) {
    const value = groups?.[group];
    const scale = scaler?.[group];
    if (!Number.isFinite(value) || !Number.isFinite(scale?.mean) || !Number.isFinite(scale?.deviation)) {
      zScores[group] = null;
      continue;
    }
    const z = (value - scale.mean) / scale.deviation;
    zScores[group] = Number(Math.max(-3, Math.min(3, z)).toFixed(4));
  }
  const active = Object.values(zScores).filter(Number.isFinite);
  const score = active.length >= 3 ? mean(active) : null;
  const direction = score === null || Math.abs(score) < SIGNAL_THRESHOLD
    ? "WAIT"
    : score > 0 ? "BULLISH" : "BEARISH";
  return {
    score: score === null ? null : Number(score.toFixed(4)),
    direction,
    activeGroups: active.length,
    zScores
  };
}

export function wilsonInterval(hits, count) {
  if (!count) return null;
  const z = 1.96;
  const p = hits / count;
  const denominator = 1 + z * z / count;
  const center = (p + z * z / (2 * count)) / denominator;
  const half = z * Math.sqrt((p * (1 - p) + z * z / (4 * count)) / count) / denominator;
  return {
    lowerPct: Number((Math.max(0, center - half) * 100).toFixed(1)),
    upperPct: Number((Math.min(1, center + half) * 100).toFixed(1))
  };
}

function evaluateSignals(rows, directionForRow, horizon) {
  const eligible = rows.filter(row => horizon === "firstHour"
    ? Number.isFinite(row.session.firstHourPct)
    : Number.isFinite(row.session.dayPct));
  const selected = eligible.map(row => ({ row, side: directionForRow(row) }))
    .filter(item => item.side === 1 || item.side === -1);
  let hits = 0;
  let grossPoints = 0;
  let grossPositive = 0;
  let grossNegative = 0;
  const pointRows = [];

  for (const item of selected) {
    const realized = horizon === "firstHour"
      ? item.row.session.firstHourPoints
      : item.row.session.dayPoints;
    const points = item.side * realized;
    grossPoints += points;
    if (points > 0) { hits++; grossPositive += points; }
    else if (points < 0) grossNegative += Math.abs(points);
    pointRows.push(points);
  }
  const signals = selected.length;
  const friction = [0, 1, 2].map(points => {
    const net = pointRows.map(value => value - points);
    const netProfit = net.filter(value => value > 0).reduce((sum, value) => sum + value, 0);
    const netLoss = Math.abs(net.filter(value => value < 0).reduce((sum, value) => sum + value, 0));
    const netTotal = net.reduce((sum, value) => sum + value, 0);
    return {
      assumedRoundTripFrictionPoints: points,
      netTotalPoints: Number(netTotal.toFixed(2)),
      meanNetPointsPerSignal: signals ? Number((netTotal / signals).toFixed(3)) : null,
      profitFactor: netLoss ? Number((netProfit / netLoss).toFixed(3)) : netProfit ? null : 0
    };
  });

  return {
    sessions: eligible.length,
    signals,
    coveragePct: eligible.length ? Number((signals / eligible.length * 100).toFixed(1)) : 0,
    hits,
    misses: signals - hits,
    accuracyPct: signals ? Number((hits / signals * 100).toFixed(1)) : null,
    accuracy95CI: wilsonInterval(hits, signals),
    grossPoints: Number(grossPoints.toFixed(2)),
    meanGrossPointsPerSignal: signals ? Number((grossPoints / signals).toFixed(3)) : null,
    grossPositivePoints: Number(grossPositive.toFixed(2)),
    grossNegativePoints: Number(grossNegative.toFixed(2)),
    frictionSensitivity: friction
  };
}

export async function runGlobalPremarketResearch({
  fetchImpl = globalThis.fetch,
  now = Date.now()
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("Fetch is unavailable in this runtime");
  const fetched = await fetchAssets(fetchImpl, now);
  const nifty = fetched.output.nifty;
  if (!nifty) throw new Error("NIFTY hourly history could not be fetched");

  const allSessions = buildNiftySessions(nifty);
  if (allSessions.length < REQUIRED_SESSIONS) {
    throw new Error(
      "Only " + allSessions.length + " complete NIFTY sessions were fetched; " +
      REQUIRED_SESSIONS + " are required for this study."
    );
  }

  const sessions = allSessions.slice(-REQUIRED_SESSIONS);
  const rows = sessions.map(session => {
    const cutoffSeconds = Date.parse(session.date + "T09:10:00+05:30") / 1000;
    const features = groupForSession(fetched.output, session.date, cutoffSeconds);
    return { session, features };
  });

  const training = rows.slice(0, SCALE_SESSIONS);
  const holdout = rows.slice(SCALE_SESSIONS);
  if (training.length !== SCALE_SESSIONS || holdout.length < 30) {
    throw new Error("Insufficient chronological training/holdout coverage for a 60-session test.");
  }

  const scaler = fitFeatureScaler(training);
  const scored = holdout.map(row => ({
    ...row,
    model: scoreFeatureGroups(row.features.groups, scaler)
  }));

  const globalDirection = row => row.model.direction === "BULLISH" ? 1
    : row.model.direction === "BEARISH" ? -1 : 0;
  const usDirection = row => Math.sign(row.features.groups.usEquity || 0);
  const asiaDirection = row => Math.sign(row.features.groups.asiaEquity || 0);
  const priorNiftyDirection = row => Math.sign(row.features.previousNiftyMovePct || 0);

  const firstHour = {
    globalComposite: evaluateSignals(scored, globalDirection, "firstHour"),
    usFuturesOnly: evaluateSignals(scored, usDirection, "firstHour"),
    asiaOnly: evaluateSignals(scored, asiaDirection, "firstHour"),
    previousNiftyDayOnly: evaluateSignals(scored, priorNiftyDirection, "firstHour")
  };
  const fullDay = {
    globalComposite: evaluateSignals(scored, globalDirection, "fullDay"),
    usFuturesOnly: evaluateSignals(scored, usDirection, "fullDay"),
    asiaOnly: evaluateSignals(scored, asiaDirection, "fullDay"),
    previousNiftyDayOnly: evaluateSignals(scored, priorNiftyDirection, "fullDay")
  };

  const main = firstHour.globalComposite;
  const passed = main.signals >= 30 &&
    main.accuracyPct >= 68 &&
    main.accuracy95CI?.lowerPct > 50 &&
    (main.frictionSensitivity.find(item => item.assumedRoundTripFrictionPoints === 1)?.meanNetPointsPerSignal ?? -Infinity) > 0;

  const assetSummary = Object.fromEntries(ASSETS.map(asset => {
    const result = fetched.output[asset.key];
    return [asset.key, {
      symbol: asset.symbol,
      status: result ? "AVAILABLE" : "UNAVAILABLE",
      bars: result?.bars?.length ?? 0,
      timeZone: result?.timeZone ?? null
    }];
  }));

  const groupCoverage = Object.fromEntries(GLOBAL_GROUPS.map(group => {
    const samples = rows.filter(row => Number.isFinite(row.features.groups[group])).length;
    return [group, {
      availableSessions: samples,
      coveragePct: Number((samples / rows.length * 100).toFixed(1))
    }];
  }));

  return {
    status: "SIXTY_SESSION_GLOBAL_PREMARKET_BACKTEST_COMPLETE",
    instrument: "NIFTY 50",
    dataProvider: "Yahoo Finance public chart endpoint, 60-minute OHLC bars",
    dataFetchedAt: fetched.fetchedAt,
    lookback: {
      requestedCalendarDays: LOOKBACK_DAYS,
      requiredNiftyTradingSessions: REQUIRED_SESSIONS,
      actualNiftyTradingSessions: sessions.length,
      firstSession: sessions[0].date,
      lastSession: sessions.at(-1).date,
      scalerSessions: training.length,
      blindHoldoutSessions: holdout.length,
      holdoutStart: holdout[0].session.date,
      holdoutEnd: holdout.at(-1).session.date
    },
    cutoff: "Only source bars fully closed by 09:10 Asia/Kolkata are used. The NIFTY 09:15–10:15 hourly candle is the first-hour outcome and is never used as an input.",
    model: {
      method: "Equal-weight average of standardized independent market groups; group means and standard deviations are estimated on the first 20 sessions only; scores are clipped at +/-3; signal threshold is +/-0.35; at least three groups must be available.",
      groups: GLOBAL_GROUPS,
      noLookahead: true,
      numericProbability: "NOT_CALIBRATED",
      giftNifty: "NOT_INCLUDED_IN_HISTORICAL_TEST: no dependable hourly GIFT Nifty series was returned by the selected public chart source."
    },
    results: { firstHour, fullDay },
    dataQuality: {
      assets: assetSummary,
      groupCoverage,
      fetchFailures: fetched.failures
    },
    edgeGate: {
      passed,
      threshold: "At least 30 blind-holdout first-hour signals, >=68% accuracy, 95% Wilson lower bound >50%, and positive mean points after 1 point assumed round-trip friction.",
      reason: passed
        ? "The defined out-of-sample entry gate passed. This is preliminary research and still requires independent confirmation with broker-grade data."
        : "No validated edge under the predeclared out-of-sample gate. Do not promote the composite into live trade signals."
    },
    sessionSamples: scored.map(row => ({
      date: row.session.date,
      groupFeaturesPct: row.features.groups,
      availableGroups: row.features.availableGroups,
      previousNiftyMovePct: row.features.previousNiftyMovePct,
      direction: row.model.direction,
      score: row.model.score,
      firstHourMovePct: Number(row.session.firstHourPct.toFixed(4)),
      firstHourPoints: Number(row.session.firstHourPoints.toFixed(2)),
      dayMovePct: Number(row.session.dayPct.toFixed(4)),
      dayPoints: Number(row.session.dayPoints.toFixed(2))
    })),
    limitations: [
      "This is a public hourly-bar study, not a tick-level or order-book replay.",
      "GIFT Nifty is unavailable in the selected historical source and is excluded rather than fabricated.",
      "Public data can be delayed, revised, incomplete or have provider-specific bar boundaries.",
      "The 60-session study is small; a passing result would not establish stable profitability.",
      "Points are NIFTY index points, not option-premium returns; costs are sensitivity assumptions, not broker fee quotes."
    ]
  };
}
