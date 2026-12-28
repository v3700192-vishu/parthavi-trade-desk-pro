'use strict';

function normaliseCandles(input) {
  return (Array.isArray(input) ? input : [])
    .filter((c) => Array.isArray(c) && c.length >= 6)
    .map((c) => ({
      time: Number(c[0]), open: Number(c[1]), high: Number(c[2]),
      low: Number(c[3]), close: Number(c[4]), volume: Number(c[5] || 0)
    }))
    .filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite));
}

function ema(values, period) {
  if (values.length < period) return null;
  const alpha = 2 / (period + 1);
  let current = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i += 1) current = alpha * values[i] + (1 - alpha) * current;
  return current;
}

function rsi(values, period = 14) {
  if (values.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    gain += Math.max(change, 0);
    loss += Math.max(-change, 0);
  }
  let avgGain = gain / period, avgLoss = loss / period;
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    avgGain = ((period - 1) * avgGain + Math.max(change, 0)) / period;
    avgLoss = ((period - 1) * avgLoss + Math.max(-change, 0)) / period;
  }
  return avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
}

function atr(candles, period = 14) {
  if (candles.length <= period) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i], prev = candles[i - 1].close;
    ranges.push(Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev)));
  }
  const tail = ranges.slice(-period);
  return tail.reduce((a, b) => a + b, 0) / tail.length;
}

function vwap(candles) {
  let pv = 0, totalVolume = 0;
  for (const c of candles.slice(-50)) {
    const typical = (c.high + c.low + c.close) / 3;
    pv += typical * c.volume;
    totalVolume += c.volume;
  }
  return totalVolume > 0 ? pv / totalVolume : null;
}

function macd(values) {
  if (values.length < 35) return null;
  const fast = ema(values, 12), slow = ema(values, 26);
  const line = fast - slow;
  const lineSeries = [];
  for (let i = 34; i < values.length; i += 1) {
    const slice = values.slice(0, i + 1);
    lineSeries.push(ema(slice, 12) - ema(slice, 26));
  }
  const signal = ema(lineSeries, 9);
  return signal === null ? null : { line, signal, histogram: line - signal };
}

function analyseTimeframe(rawCandles) {
  const candles = normaliseCandles(rawCandles);
  const closes = candles.map((c) => c.close);
  if (candles.length < 60) {
    return { direction: 'UNAVAILABLE', candleCount: candles.length, reason: 'Need at least 60 valid candles' };
  }
  const e9 = ema(closes, 9), e21 = ema(closes, 21), e50 = ema(closes, 50);
  const momentum = rsi(closes, 14), moving = macd(closes);
  const range = atr(candles, 14), weightedAverage = vwap(candles);
  const last = closes[closes.length - 1];
  const recentVolume = candles.slice(-5).reduce((sum, c) => sum + c.volume, 0) / 5;
  const baseVolume = candles.slice(-25, -5).reduce((sum, c) => sum + c.volume, 0) / 20;
  const volumeRatio = baseVolume > 0 ? recentVolume / baseVolume : null;

  const bullish = e9 > e21 && last > e50 && momentum >= 52 && moving && moving.histogram > 0;
  const bearish = e9 < e21 && last < e50 && momentum <= 48 && moving && moving.histogram < 0;
  return {
    direction: bullish ? 'BULLISH' : bearish ? 'BEARISH' : 'NEUTRAL',
    candleCount: candles.length, close: last,
    ema9: e9, ema21: e21, ema50: e50, rsi14: momentum,
    macdHistogram: moving ? moving.histogram : null,
    atr14: range, vwap: weightedAverage, volumeRatio,
    aboveVwap: weightedAverage === null ? null : last > weightedAverage
  };
}

function makeRiskPlan(direction, entry, atrValue) {
  if (!Number.isFinite(entry) || !Number.isFinite(atrValue) || atrValue <= 0) return null;
  const risk = atrValue * 1.25;
  if (direction === 'BULLISH') return {
    side:'BUY', entry, stopLoss:entry-risk,
    targets:[entry+risk,entry+(2*risk),entry+(3*risk)],
    riskPoints:risk, status:'PROVISIONAL_TECHNICAL_LEVELS_ONLY'
  };
  if (direction === 'BEARISH') return {
    side:'SELL', entry, stopLoss:entry+risk,
    targets:[entry-risk,entry-(2*risk),entry-(3*risk)],
    riskPoints:risk, status:'PROVISIONAL_TECHNICAL_LEVELS_ONLY'
  };
  return null;
}

function analyse(raw, ltp) {
  const timeframes = {
    '5M': analyseTimeframe(raw['5']),
    '15M': analyseTimeframe(raw['15']),
    '30M': analyseTimeframe(raw['30']),
    '1H': analyseTimeframe(raw['60'])
  };
  const states = Object.values(timeframes).map((x) => x.direction);
  const hasBull = states.includes('BULLISH'), hasBear = states.includes('BEARISH');
  const missing = states.includes('UNAVAILABLE');
  let technicalCandidate = 'WAIT';
  if (hasBull && hasBear) technicalCandidate = 'MIXED';
  else if (!missing && states.every((x) => x === 'BULLISH')) technicalCandidate = 'BULLISH';
  else if (!missing && states.every((x) => x === 'BEARISH')) technicalCandidate = 'BEARISH';

  const current = Number.isFinite(Number(ltp)) ? Number(ltp) : timeframes['5M'].close;
  const plan = technicalCandidate === 'WAIT' || technicalCandidate === 'MIXED'
    ? null : makeRiskPlan(technicalCandidate, current, timeframes['5M'].atr14);

  // Final decision is a strict technical-only consensus across 5M/15M/30M/1H.
  // It is deliberately not presented as a fully verified macro/fundamental signal.
  const finalDecision = technicalCandidate === 'BULLISH' || technicalCandidate === 'BEARISH'
    ? technicalCandidate
    : technicalCandidate === 'MIXED' ? 'MIXED' : 'WAIT';

  return {
    technicalCandidate,
    finalDecision,
    decisionMode: 'STRICT_MULTI_TIMEFRAME_TECHNICAL_CONSENSUS',
    calibratedProbability: null,
    probabilityStatus: 'NOT_CALIBRATED',
    timeframes,
    provisionalPlan: plan,
    confirmation: {
      technical: missing ? 'INCOMPLETE' : technicalCandidate,
      externalMarkets: 'NOT_CONNECTED',
      derivativesAndOi: 'NOT_CONNECTED',
      newsAndMacro: 'NOT_CONNECTED',
      supplyAndInventory: 'NOT_CONNECTED',
      backtestCalibration: 'PENDING'
    },
    blockers: [
      'External-market and macro-news feeds are not connected.',
      'MCX derivatives/OI confirmation is not connected.',
      'Walk-forward backtesting and probability calibration are pending.'
    ],
    note: 'Technical-only decision based on 5M, 15M, 30M and 1H agreement. Global markets, news, derivatives/OI and inventory are not connected; probability is not calibrated. No order is sent to FYERS.'
  };
}

module.exports = { analyse, analyseTimeframe, normaliseCandles };