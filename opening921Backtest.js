const IST = "Asia/Kolkata";
const IST_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

function istParts(epochSeconds) {
  const parts = Object.fromEntries(
    IST_PARTS.formatToParts(new Date(epochSeconds * 1000)).map(part => [part.type, part.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute)
  };
}

function validNumber(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

function normalizeOneMinuteCandles(rows, nowSeconds = Date.now() / 1000) {
  if (!Array.isArray(rows)) return [];
  const byTimestamp = new Map();
  for (const row of rows) {
    const values = Array.isArray(row)
      ? { t: row[0], o: row[1], h: row[2], l: row[3], c: row[4] }
      : { t: row?.t ?? row?.time, o: row?.o ?? row?.open, h: row?.h ?? row?.high, l: row?.l ?? row?.low, c: row?.c ?? row?.close };
    if (![values.t, values.o, values.h, values.l, values.c].every(validNumber)) continue;
    const candle = {
      t: Number(values.t),
      o: Number(values.o),
      h: Number(values.h),
      l: Number(values.l),
      c: Number(values.c)
    };
    if (!Number.isInteger(candle.t) || candle.t % 60 !== 0 || candle.t + 60 > nowSeconds) continue;
    if (![candle.o, candle.h, candle.l, candle.c].every(Number.isFinite) ||
        candle.o <= 0 || candle.h < Math.max(candle.o, candle.c) ||
        candle.l > Math.min(candle.o, candle.c) || candle.h < candle.l) continue;
    byTimestamp.set(candle.t, candle);
  }
  return [...byTimestamp.values()].sort((a, b) => a.t - b.t);
}

function wilsonInterval(hits, count) {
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

function timeLabel(minuteOfDay) {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
}

function evaluatePath(bars, direction) {
  const entryBar = bars.find(bar => bar.minuteOfDay === 9 * 60 + 21);
  if (!entryBar) throw new Error("OPENING_921_ENTRY_CANDLE_MISSING");
  const entryPrice = entryBar.candle.o;
  const targetPrice = entryPrice + direction * 30;
  const stopPrice = entryPrice - direction * 15;

  for (const bar of bars) {
    if (bar.minuteOfDay < 9 * 60 + 21 || bar.minuteOfDay >= 10 * 60) continue;
    const candle = bar.candle;
    let outcome = null;
    let exitPrice = null;
    let ambiguous = false;

    // Opening gaps are evaluated before the candle's high/low range.
    if (direction === 1 && candle.o <= stopPrice) {
      outcome = "STOP_LOSS";
      exitPrice = candle.o;
    } else if (direction === 1 && candle.o >= targetPrice) {
      outcome = "TARGET";
      exitPrice = candle.o;
    } else if (direction === -1 && candle.o >= stopPrice) {
      outcome = "STOP_LOSS";
      exitPrice = candle.o;
    } else if (direction === -1 && candle.o <= targetPrice) {
      outcome = "TARGET";
      exitPrice = candle.o;
    } else {
      const targetTouched = direction === 1 ? candle.h >= targetPrice : candle.l <= targetPrice;
      const stopTouched = direction === 1 ? candle.l <= stopPrice : candle.h >= stopPrice;
      if (targetTouched && stopTouched) {
        outcome = "STOP_LOSS";
        exitPrice = stopPrice;
        ambiguous = true;
      } else if (stopTouched) {
        outcome = "STOP_LOSS";
        exitPrice = stopPrice;
      } else if (targetTouched) {
        outcome = "TARGET";
        exitPrice = targetPrice;
      }
    }

    if (outcome) {
      return {
        outcome,
        entryPrice,
        targetPrice,
        stopPrice,
        exitPrice: Number(exitPrice.toFixed(2)),
        exitBarStart: timeLabel(bar.minuteOfDay),
        pnlPoints: Number((direction * (exitPrice - entryPrice)).toFixed(2)),
        ambiguous
      };
    }
  }

  const finalBar = bars.find(bar => bar.minuteOfDay === 9 * 60 + 59);
  const exitPrice = finalBar.candle.c;
  return {
    outcome: "TIMEOUT",
    entryPrice,
    targetPrice,
    stopPrice,
    exitPrice: Number(exitPrice.toFixed(2)),
    exitBarStart: "09:59",
    exitTime: "10:00",
    pnlPoints: Number((direction * (exitPrice - entryPrice)).toFixed(2)),
    ambiguous: false
  };
}

function summarize(records) {
  const signals = records.filter(record => record.direction !== "DOJI");
  const targetHits = signals.filter(record => record.outcome === "TARGET").length;
  const stopHits = signals.filter(record => record.outcome === "STOP_LOSS").length;
  const timeouts = signals.filter(record => record.outcome === "TIMEOUT").length;
  const resolved = targetHits + stopHits;
  const grossPoints = signals.reduce((sum, record) => sum + record.pnlPoints, 0);
  return {
    sessions: records.length,
    signals: signals.length,
    dojiNoTrade: records.length - signals.length,
    targetHits,
    stopLossHits: stopHits,
    timeouts,
    targetBeforeStopPct: resolved ? Number((targetHits / resolved * 100).toFixed(1)) : null,
    targetBeforeStop95CI: wilsonInterval(targetHits, resolved),
    targetPctOfAllSignals: signals.length ? Number((targetHits / signals.length * 100).toFixed(1)) : null,
    grossUnderlyingPoints: Number(grossPoints.toFixed(2)),
    averageGrossPointsPerSignal: signals.length ? Number((grossPoints / signals.length).toFixed(2)) : null
  };
}

export function runOpening921Backtest({
  candles,
  requestedSessions = 60,
  requestedCalendarDays = 100,
  nowSeconds = Date.now() / 1000
} = {}) {
  const normalized = normalizeOneMinuteCandles(candles, nowSeconds);
  const byDate = new Map();
  for (const candle of normalized) {
    const { date, minuteOfDay } = istParts(candle.t);
    if (minuteOfDay < 9 * 60 + 15 || minuteOfDay >= 10 * 60) continue;
    if (!byDate.has(date)) byDate.set(date, new Map());
    byDate.get(date).set(minuteOfDay, candle);
  }

  const completeSessions = [];
  for (const [date, minuteMap] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const bars = [];
    let complete = true;
    for (let minuteOfDay = 9 * 60 + 15; minuteOfDay < 10 * 60; minuteOfDay++) {
      const candle = minuteMap.get(minuteOfDay);
      if (!candle) {
        complete = false;
        break;
      }
      if (bars.length && candle.t - bars[bars.length - 1].candle.t !== 60) {
        complete = false;
        break;
      }
      bars.push({ minuteOfDay, candle });
    }
    if (!complete || bars.length !== 45) continue;

    // Five completed candles cover 09:15–09:20. The sixth candle is 09:20–09:21.
    const sixthCandle = minuteMap.get(9 * 60 + 20);
    let direction = "DOJI";
    if (sixthCandle.c > sixthCandle.o) direction = "BULLISH";
    else if (sixthCandle.c < sixthCandle.o) direction = "BEARISH";

    const baseRecord = {
      date,
      direction,
      sixthCandle: {
        open: sixthCandle.o,
        high: sixthCandle.h,
        low: sixthCandle.l,
        close: sixthCandle.c,
        candleWindow: "09:20–09:21 IST"
      }
    };
    if (direction === "DOJI") {
      completeSessions.push({ ...baseRecord, outcome: "NO_TRADE", pnlPoints: 0 });
      continue;
    }
    const path = evaluatePath(bars, direction === "BULLISH" ? 1 : -1);
    completeSessions.push({ ...baseRecord, ...path });
  }

  const testedSessions = completeSessions.slice(-requestedSessions);
  const totals = summarize(testedSessions);
  const bullish = summarize(testedSessions.filter(record => record.direction === "BULLISH"));
  const bearish = summarize(testedSessions.filter(record => record.direction === "BEARISH"));
  const enoughSessions = testedSessions.length === requestedSessions;

  return {
    status: enoughSessions ? "COMPLETE" : "INSUFFICIENT_60_SESSIONS",
    sampleComplete: enoughSessions,
    requestedSessions,
    availableCompleteSessions: completeSessions.length,
    testedSessions: testedSessions.length,
    requestedCalendarDays,
    firstSession: testedSessions[0]?.date ?? null,
    lastSession: testedSessions.at(-1)?.date ?? null,
    dataSource: "FYERS API v3 · NIFTY 50 index · 1-minute historical candles",
    rules: {
      openingWindow: "First five 1-minute candles: 09:15–09:20 IST",
      signalCandle: "Sixth 1-minute candle: 09:20–09:21 IST; bullish close = BUY, bearish close = SELL, doji = NO TRADE",
      entry: "Open of the next candle at 09:21 IST",
      targetPoints: 30,
      stopLossPoints: 15,
      exitDeadline: "10:00 IST",
      evaluationWindow: "09:21–10:00 IST",
      sameCandleBothTouched: "STOP_LOSS first (conservative)",
      openingGap: "If a candle opens beyond a barrier, classify at its open price",
      instrument: "NIFTY 50 underlying index points; not option-premium P&L"
    },
    totals,
    bullish,
    bearish,
    sessions: testedSessions
  };
}
