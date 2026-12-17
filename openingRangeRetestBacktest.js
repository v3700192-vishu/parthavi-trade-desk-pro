const IST_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function pad2(value) { return String(value).padStart(2, "0"); }
function timeText(minute) { return pad2(Math.floor(minute / 60)) + ":" + pad2(minute % 60); }

function istParts(epochSeconds) {
  const parts = Object.fromEntries(IST_PARTS.formatToParts(new Date(epochSeconds * 1000)).map(p => [p.type, p.value]));
  return { date: parts.year + "-" + parts.month + "-" + parts.day, minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute) };
}
function validNumber(v) { return v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)); }
function round2(v) { return Number(v.toFixed(2)); }

function normalizeOneMinuteCandles(rows, nowSeconds = Date.now() / 1000) {
  if (!Array.isArray(rows)) return [];
  const byTimestamp = new Map();
  for (const row of rows) {
    const v = Array.isArray(row)
      ? { t: row[0], o: row[1], h: row[2], l: row[3], c: row[4] }
      : { t: row?.t ?? row?.time, o: row?.o ?? row?.open, h: row?.h ?? row?.high, l: row?.l ?? row?.low, c: row?.c ?? row?.close };
    if (![v.t, v.o, v.h, v.l, v.c].every(validNumber)) continue;
    const candle = { t: Number(v.t), o: Number(v.o), h: Number(v.h), l: Number(v.l), c: Number(v.c) };
    if (!Number.isInteger(candle.t) || candle.t % 60 !== 0 || candle.t + 60 > nowSeconds) continue;
    if (candle.o <= 0 || candle.h < Math.max(candle.o, candle.c) || candle.l > Math.min(candle.o, candle.c) || candle.h < candle.l) continue;
    byTimestamp.set(candle.t, candle);
  }
  return [...byTimestamp.values()].sort((a, b) => a.t - b.t);
}

function summarize(records) {
  const signals = records.filter(r => r.status === "SIGNAL");
  const same = signals.filter(r => r.outcome === "SAME_DIRECTION").length;
  const opposite = signals.filter(r => r.outcome === "OPPOSITE_DIRECTION").length;
  const unchanged = signals.filter(r => r.outcome === "UNCHANGED").length;
  const decisive = same + opposite;
  const sum = key => signals.reduce((s, r) => s + Number(r[key] || 0), 0);
  return {
    sessions: records.length, signals: signals.length,
    noTradeSessions: records.length - signals.length,
    sameDirection: same, oppositeDirection: opposite, unchanged,
    directionalAccuracyPct: decisive ? round2(same / decisive * 100) : null,
    sameDirectionPctOfSignals: signals.length ? round2(same / signals.length * 100) : null,
    averageDirectionalPoints: signals.length ? round2(sum("directionalPoints") / signals.length) : null,
    averageMFEPoints: signals.length ? round2(sum("mfePoints") / signals.length) : null,
    averageMAEPoints: signals.length ? round2(sum("maePoints") / signals.length) : null
  };
}

function analyzeSession(date, minuteMap) {
  const firstMinute = 9 * 60 + 15;
  const lastMinuteExclusive = 12 * 60 + 15;
  const bars = [];
  for (let m = firstMinute; m < lastMinuteExclusive; m++) {
    const candle = minuteMap.get(m);
    if (!candle || (bars.length && candle.t - bars[bars.length - 1].candle.t !== 60)) {
      return { date, status: "INCOMPLETE", reason: "MISSING_1M_BAR" };
    }
    bars.push({ minuteOfDay: m, candle });
  }
  if (bars.length !== 180) return { date, status: "INCOMPLETE", reason: "MORNING_WINDOW_INCOMPLETE" };

  const opening = bars.slice(0, 30);
  const rangeHigh = Math.max(...opening.map(x => x.candle.h));
  const rangeLow = Math.min(...opening.map(x => x.candle.l));
  const referenceOpen = opening[0].candle.o;
  const rangePct = (rangeHigh - rangeLow) / referenceOpen * 100;
  const base = { date, rangeHigh: round2(rangeHigh), rangeLow: round2(rangeLow), rangePct: round2(rangePct) };
  if (rangePct > 0.5) return { ...base, status: "NO_TRADE", reason: "OPENING_RANGE_OVER_0_5_PERCENT" };

  const breakoutWindow = bars.filter(x => x.minuteOfDay >= 9 * 60 + 45 && x.minuteOfDay <= 10 * 60 + 44);
  let breakout = null;
  for (const item of breakoutWindow) {
    if (item.candle.c > rangeHigh) { breakout = { ...item, direction: 1, directionLabel: "BULLISH" }; break; }
    if (item.candle.c < rangeLow) { breakout = { ...item, direction: -1, directionLabel: "BEARISH" }; break; }
  }
  if (!breakout) return { ...base, status: "NO_TRADE", reason: "NO_BREAKOUT_IN_60_MINUTES" };

  const deadline = breakout.minuteOfDay + 60;
  let retestIndex = -1;
  for (let m = breakout.minuteOfDay + 1; m <= deadline; m++) {
    const candle = minuteMap.get(m);
    if (!candle) return { ...base, status: "NO_TRADE", reason: "MISSING_BAR_DURING_SETUP", breakoutDirection: breakout.directionLabel };
    if (candle.c >= rangeLow && candle.c <= rangeHigh) { retestIndex = m; break; }
  }
  if (retestIndex < 0) return { ...base, status: "NO_TRADE", reason: "NO_RETEST_WITHIN_60_MINUTES", breakoutDirection: breakout.directionLabel };

  let confirmation = null;
  for (let m = retestIndex + 1; m <= deadline; m++) {
    const candle = minuteMap.get(m);
    if (!candle) return { ...base, status: "NO_TRADE", reason: "MISSING_BAR_DURING_SETUP", breakoutDirection: breakout.directionLabel };
    if (breakout.direction === 1 && candle.c > rangeHigh) { confirmation = { minuteOfDay: m, candle }; break; }
    if (breakout.direction === -1 && candle.c < rangeLow) { confirmation = { minuteOfDay: m, candle }; break; }
  }
  if (!confirmation) return { ...base, status: "NO_TRADE", reason: "NO_REBREAKOUT_AFTER_RETEST", breakoutDirection: breakout.directionLabel };

  // Entry is at the confirmation candle close. The 30-minute outcome is the close 30 minutes later.
  const entryPrice = confirmation.candle.c;
  const exitMinute = confirmation.minuteOfDay + 30;
  const exitCandle = minuteMap.get(exitMinute);
  if (!exitCandle) return { ...base, status: "INCOMPLETE", reason: "30_MINUTE_OUTCOME_MISSING" };
  const evaluationBars = [];
  for (let m = confirmation.minuteOfDay + 1; m <= exitMinute; m++) {
    const candle = minuteMap.get(m);
    if (!candle) return { ...base, status: "INCOMPLETE", reason: "MISSING_BAR_IN_30_MINUTE_OUTCOME" };
    evaluationBars.push(candle);
  }
  const direction = breakout.direction;
  const directionalPoints = round2(direction * (exitCandle.c - entryPrice));
  const outcome = directionalPoints > 0 ? "SAME_DIRECTION" : directionalPoints < 0 ? "OPPOSITE_DIRECTION" : "UNCHANGED";
  const highest = Math.max(...evaluationBars.map(c => c.h));
  const lowest = Math.min(...evaluationBars.map(c => c.l));
  const mfe = direction === 1 ? Math.max(0, highest - entryPrice) : Math.max(0, entryPrice - lowest);
  const mae = direction === 1 ? Math.max(0, entryPrice - lowest) : Math.max(0, highest - entryPrice);
  return {
    ...base, status: "SIGNAL", reason: null, direction: breakout.directionLabel,
    breakoutTime: timeText(breakout.minuteOfDay),
    retestTime: timeText(retestIndex),
    confirmationTime: timeText(confirmation.minuteOfDay),
    entryPrice: round2(entryPrice), exitTime: timeText(exitMinute),
    exitPrice: round2(exitCandle.c), outcome, directionalPoints,
    mfePoints: round2(mfe), maePoints: round2(mae)
  };
}

export function runOpeningRangeRetestBacktest({ candles, requestedSessions = 60, requestedCalendarDays = 100, nowSeconds = Date.now() / 1000 } = {}) {
  const normalized = normalizeOneMinuteCandles(candles, nowSeconds);
  const byDate = new Map();
  for (const candle of normalized) {
    const { date, minuteOfDay } = istParts(candle.t);
    if (minuteOfDay < 9 * 60 + 15 || minuteOfDay >= 12 * 60 + 15) continue;
    if (!byDate.has(date)) byDate.set(date, new Map());
    byDate.get(date).set(minuteOfDay, candle);
  }
  const complete = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, minuteMap]) => analyzeSession(date, minuteMap))
    .filter(record => record.status !== "INCOMPLETE");
  const tested = complete.slice(-requestedSessions);
  const totals = summarize(tested);
  const bullish = summarize(tested.filter(r => r.direction === "BULLISH" || (r.status === "NO_TRADE" && r.breakoutDirection === "BULLISH")));
  const bearish = summarize(tested.filter(r => r.direction === "BEARISH" || (r.status === "NO_TRADE" && r.breakoutDirection === "BEARISH")));
  const enough = tested.length === requestedSessions;
  return {
    status: enough ? "COMPLETE" : "INSUFFICIENT_COMPLETE_SESSIONS",
    sampleComplete: enough, requestedSessions, availableCompleteSessions: complete.length,
    testedSessions: tested.length, requestedCalendarDays,
    firstSession: tested[0]?.date ?? null, lastSession: tested.at(-1)?.date ?? null,
    dataSource: "FYERS API v3 · NIFTY 50 index · 1-minute historical candles",
    rules: {
      openingRange: "09:15–09:45 IST; first 30 one-minute candles",
      rangeFilter: "(Opening range high − low) / 09:15 open ≤ 0.50%",
      breakout: "First 1-minute close outside the opening range between 09:45 and 10:44 IST",
      retest: "After breakout, a 1-minute candle must close back inside the opening range",
      confirmation: "A later 1-minute close must break outside the original range in the breakout direction, within 60 minutes of first breakout",
      entry: "Confirmation candle close; at most one signal per session",
      outcome: "Compare the close 30 minutes after entry with entry price in the signal direction",
      riskRules: "No stop loss or target; MFE and MAE are excursion statistics only",
      instrument: "NIFTY 50 underlying index points; not option-premium P&L"
    },
    totals, bullish, bearish,
    noTradeReasons: tested.filter(r => r.status === "NO_TRADE").reduce((acc, r) => { acc[r.reason] = (acc[r.reason] || 0) + 1; return acc; }, {}),
    sessions: tested
  };
}
