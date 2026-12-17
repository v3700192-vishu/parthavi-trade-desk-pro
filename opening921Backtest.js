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

function timeLabel(minuteOfDay) {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
}

function round2(value) {
  return Number(value.toFixed(2));
}

function evaluatePath(bars, direction) {
  const entryBar = bars.find(bar => bar.minuteOfDay === 9 * 60 + 21);
  const finalBar = bars.find(bar => bar.minuteOfDay === 9 * 60 + 59);
  if (!entryBar || !finalBar) throw new Error("OPENING_921_ENTRY_OR_1000_CANDLE_MISSING");

  const entryPrice = entryBar.candle.o;
  const finalPrice = finalBar.candle.c;
  const evaluationBars = bars.filter(bar =>
    bar.minuteOfDay >= 9 * 60 + 21 && bar.minuteOfDay < 10 * 60
  );
  const highestPrice = Math.max(...evaluationBars.map(bar => bar.candle.h));
  const lowestPrice = Math.min(...evaluationBars.map(bar => bar.candle.l));
  const directionalPoints = round2(direction * (finalPrice - entryPrice));
  const outcome = directionalPoints > 0
    ? "SAME_DIRECTION"
    : directionalPoints < 0
      ? "OPPOSITE_DIRECTION"
      : "UNCHANGED";

  const favorableExcursionPoints = direction === 1
    ? Math.max(0, highestPrice - entryPrice)
    : Math.max(0, entryPrice - lowestPrice);
  const adverseExcursionPoints = direction === 1
    ? Math.max(0, entryPrice - lowestPrice)
    : Math.max(0, highestPrice - entryPrice);

  return {
    outcome,
    entryPrice: round2(entryPrice),
    finalPrice: round2(finalPrice),
    finalCandleStart: "09:59",
    finalTime: "10:00",
    directionalPoints,
    favorableExcursionPoints: round2(favorableExcursionPoints),
    adverseExcursionPoints: round2(adverseExcursionPoints),
    highestPrice: round2(highestPrice),
    lowestPrice: round2(lowestPrice)
  };
}

function summarize(records) {
  const signals = records.filter(record => record.direction !== "DOJI");
  const sameDirection = signals.filter(record => record.outcome === "SAME_DIRECTION").length;
  const oppositeDirection = signals.filter(record => record.outcome === "OPPOSITE_DIRECTION").length;
  const unchanged = signals.filter(record => record.outcome === "UNCHANGED").length;
  const decisive = sameDirection + oppositeDirection;
  const sum = key => signals.reduce((total, record) => total + Number(record[key] || 0), 0);
  return {
    sessions: records.length,
    signals: signals.length,
    dojiNoTrade: records.length - signals.length,
    sameDirectionAt1000: sameDirection,
    oppositeDirectionAt1000: oppositeDirection,
    unchangedAt1000: unchanged,
    directionalAccuracyPct: decisive ? Number((sameDirection / decisive * 100).toFixed(1)) : null,
    sameDirectionPctOfAllSignals: signals.length
      ? Number((sameDirection / signals.length * 100).toFixed(1)) : null,
    averageDirectionalPoints: signals.length ? round2(sum("directionalPoints") / signals.length) : null,
    averageFavorableExcursionPoints: signals.length
      ? round2(sum("favorableExcursionPoints") / signals.length) : null,
    averageAdverseExcursionPoints: signals.length
      ? round2(sum("adverseExcursionPoints") / signals.length) : null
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

    // The 09:20–09:21 candle sets the direction; entry is the 09:21 candle open.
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
      completeSessions.push({
        ...baseRecord,
        outcome: "NO_TRADE",
        directionalPoints: 0,
        favorableExcursionPoints: 0,
        adverseExcursionPoints: 0
      });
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
      signalCandle: "09:20–09:21 IST; bullish close = BULLISH, bearish close = BEARISH, doji = NO TRADE",
      entry: "Open of the next candle at 09:21 IST",
      evaluationWindow: "09:21–10:00 IST",
      primaryDecision: "Compare the 10:00 IST close with the 09:21 entry price in the signal direction",
      stopLoss: "Not used",
      target: "Not used",
      intradayRange: "High/low are used only to calculate favorable/adverse excursion, not to exit the test",
      instrument: "NIFTY 50 underlying index points; not option-premium P&L"
    },
    totals,
    bullish,
    bearish,
    sessions: testedSessions
  };
}
