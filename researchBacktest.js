import { buildNiftyDirection, normalizeCandles } from "./predictionEngine.js";

const FIVE_MIN_SECONDS = 300;
const TIMEFRAMES = ["5M", "15M", "30M", "1H"];
const REGIMES = ["TRENDING", "RANGING", "TRANSITION", "UNCLASSIFIED"];
const FRICTION_SCENARIOS = [0, 1, 2, 4];

function finite(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function indicatorValue(frame, name) {
  return (frame?.indicators || []).find(item => item.name === name)?.value ?? null;
}

export function buildResearchFeatures(prediction) {
  const features = [finite(prediction?.score), finite(prediction?.legacyScore)];
  for (const timeframe of TIMEFRAMES) {
    const frame = prediction?.frames?.[timeframe];
    const adx = indicatorValue(frame, "ADX / DI 14");
    const chop = (frame?.advancedIndicators || []).find(item => item.name === "TV · Choppiness Index")?.value;
    features.push(
      finite(frame?.score),
      finite(frame?.legacyScore),
      (finite(frame?.rsi, 50) - 50) / 50,
      finite(frame?.rocPct) / 0.25,
      finite(frame?.volumeRatio, 1) - 1,
      finite(adx?.adx, 20) / 50,
      (finite(adx?.plusDI) - finite(adx?.minusDI)) / 100,
      finite(chop?.value, 50) / 50
    );
  }
  return features.map(value => Math.max(-10, Math.min(10, finite(value))));
}

export function classifyMarketRegime(prediction) {
  const adx = finite(indicatorValue(prediction?.frames?.["30M"], "ADX / DI 14")?.adx, NaN);
  if (!Number.isFinite(adx)) return "UNCLASSIFIED";
  if (adx >= 25) return "TRENDING";
  if (adx < 20) return "RANGING";
  return "TRANSITION";
}

function isSameContinuousSession(rows, start, end, expectedBars) {
  if (end >= rows.length || end - start !== expectedBars) return false;
  const day = new Date(rows[start].t * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  for (let i = start + 1; i <= end; i++) {
    if (rows[i].t - rows[i - 1].t !== FIVE_MIN_SECONDS) return false;
    if (new Date(rows[i].t * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) !== day) return false;
  }
  return true;
}

function makeSamples(rows, horizonBars) {
  const samples = [];
  const horizonMinutes = horizonBars * 5;
  for (let index = 700; index + horizonBars < rows.length; index += horizonBars) {
    const targetIndex = index + horizonBars;
    if (!isSameContinuousSession(rows, index, targetIndex, horizonBars)) continue;
    const current = rows[index];
    const target = rows[targetIndex];
    const actual = target.c > current.c ? 1 : target.c < current.c ? -1 : 0;
    if (!actual) continue;
    const prediction = buildNiftyDirection({
      niftyCandles: rows.slice(0, index + 1),
      bankCandles: [],
      niftyQuote: null,
      now: (current.t + FIVE_MIN_SECONDS) * 1000
    });
    samples.push({
      index,
      targetIndex,
      horizonMinutes,
      actual,
      regime: classifyMarketRegime(prediction),
      prediction,
      features: buildResearchFeatures(prediction)
    });
  }
  return samples;
}

function sigmoid(value) {
  if (value >= 0) {
    const z = Math.exp(-Math.min(value, 35));
    return 1 / (1 + z);
  }
  const z = Math.exp(Math.max(value, -35));
  return z / (1 + z);
}

function fitScaler(samples, featureCount) {
  const means = Array(featureCount).fill(0);
  const scales = Array(featureCount).fill(0);
  for (const sample of samples) {
    for (let j = 0; j < featureCount; j++) means[j] += sample.features[j] || 0;
  }
  for (let j = 0; j < featureCount; j++) means[j] /= samples.length;
  for (const sample of samples) {
    for (let j = 0; j < featureCount; j++) scales[j] += ((sample.features[j] || 0) - means[j]) ** 2;
  }
  for (let j = 0; j < featureCount; j++) {
    scales[j] = Math.sqrt(scales[j] / samples.length);
    if (!Number.isFinite(scales[j]) || scales[j] < 1e-6) scales[j] = 1;
  }
  return { means, scales };
}

function normalizedFeatures(sample, scaler) {
  return sample.features.map((value, index) =>
    Math.max(-5, Math.min(5, (finite(value) - scaler.means[index]) / scaler.scales[index]))
  );
}

function linearLogit(model, sample) {
  const x = normalizedFeatures(sample, model.scaler);
  let value = model.weights[0];
  for (let j = 0; j < x.length; j++) value += model.weights[j + 1] * x[j];
  return value;
}

function fitLogistic(samples) {
  if (samples.length < 80) return null;
  const featureCount = samples[0].features.length;
  const scaler = fitScaler(samples, featureCount);
  const weights = Array(featureCount + 1).fill(0);
  const iterations = 850;
  const learningRate = 0.055;
  const regularization = 0.04;

  for (let iteration = 0; iteration < iterations; iteration++) {
    const gradients = Array(weights.length).fill(0);
    for (const sample of samples) {
      const x = normalizedFeatures(sample, scaler);
      let logit = weights[0];
      for (let j = 0; j < x.length; j++) logit += weights[j + 1] * x[j];
      const error = sigmoid(logit) - (sample.actual > 0 ? 1 : 0);
      gradients[0] += error;
      for (let j = 0; j < x.length; j++) gradients[j + 1] += error * x[j];
    }
    const divisor = samples.length;
    weights[0] -= learningRate * gradients[0] / divisor;
    for (let j = 1; j < weights.length; j++) {
      const gradient = gradients[j] / divisor + regularization * weights[j];
      weights[j] -= learningRate * gradient;
      weights[j] = Math.max(-8, Math.min(8, weights[j]));
    }
    weights[0] = Math.max(-8, Math.min(8, weights[0]));
  }
  return { scaler, weights, trainingSamples: samples.length };
}

function fitPlatt(model, validationSamples) {
  if (validationSamples.length < 25) return null;
  const rows = validationSamples.map(sample => ({
    logit: linearLogit(model, sample),
    actual: sample.actual > 0 ? 1 : 0
  }));
  let slope = 1;
  let intercept = 0;
  const learningRate = 0.025;
  for (let iteration = 0; iteration < 650; iteration++) {
    let gradSlope = 0;
    let gradIntercept = 0;
    for (const row of rows) {
      const error = sigmoid(slope * row.logit + intercept) - row.actual;
      gradSlope += error * row.logit;
      gradIntercept += error;
    }
    gradSlope = gradSlope / rows.length + 0.02 * (slope - 1);
    gradIntercept /= rows.length;
    slope -= learningRate * gradSlope;
    intercept -= learningRate * gradIntercept;
    slope = Math.max(-4, Math.min(4, slope));
    intercept = Math.max(-6, Math.min(6, intercept));
  }
  return { slope, intercept, samples: rows.length };
}

function fitCalibratedModel(trainingSamples, validationSamples) {
  const model = fitLogistic(trainingSamples);
  if (!model) return null;
  const calibrator = fitPlatt(model, validationSamples);
  if (!calibrator) return null;
  return { ...model, calibrator, validationSamples: validationSamples.length };
}

function predictProbability(model, sample) {
  const rawLogit = linearLogit(model, sample);
  return sigmoid(model.calibrator.slope * rawLogit + model.calibrator.intercept);
}

function directionFromProbability(probability) {
  if (probability >= 0.55) return 1;
  if (probability <= 0.45) return -1;
  return 0;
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

function evaluatePredictions(records, predictionKey) {
  if (!records.length) {
    return { samples: 0, signals: 0, coveragePct: 0, hits: 0, misses: 0, accuracyPct: null, accuracy95CI: null, brierScore: null, expectedCalibrationErrorPct: null };
  }
  let signals = 0;
  let hits = 0;
  let brierTotal = 0;
  const bins = Array.from({ length: 10 }, () => ({ count: 0, probability: 0, outcome: 0 }));
  for (const record of records) {
    const probability = record.probability;
    const outcome = record.sample.actual > 0 ? 1 : 0;
    brierTotal += (probability - outcome) ** 2;
    const binIndex = Math.min(9, Math.floor(probability * 10));
    bins[binIndex].count++;
    bins[binIndex].probability += probability;
    bins[binIndex].outcome += outcome;
    const predicted = record[predictionKey];
    if (predicted !== 1 && predicted !== -1) continue;
    signals++;
    if (predicted === record.sample.actual) hits++;
  }
  let ece = 0;
  for (const bin of bins) {
    if (!bin.count) continue;
    ece += bin.count / records.length * Math.abs(bin.probability / bin.count - bin.outcome / bin.count);
  }
  return {
    samples: records.length,
    signals,
    coveragePct: Number((signals / records.length * 100).toFixed(1)),
    hits,
    misses: signals - hits,
    accuracyPct: signals ? Number((hits / signals * 100).toFixed(1)) : null,
    accuracy95CI: wilsonInterval(hits, signals),
    brierScore: Number((brierTotal / records.length).toFixed(4)),
    expectedCalibrationErrorPct: Number((ece * 100).toFixed(2))
  };
}

function summarizeFoldModel(records, predictionKey) {
  const byRegime = {};
  for (const regime of REGIMES) {
    const bucket = records.filter(record => record.sample.regime === regime);
    if (!bucket.length) continue;
    byRegime[regime] = evaluatePredictions(bucket, predictionKey);
  }
  return { ...evaluatePredictions(records, predictionKey), byRegime };
}

function fitModelsBeforeFold(priorSamples) {
  const split = Math.floor(priorSamples.length * 0.75);
  const training = priorSamples.slice(0, split);
  const validation = priorSamples.slice(split);
  const global = fitCalibratedModel(training, validation);
  const byRegime = {};
  for (const regime of REGIMES) {
    const subset = priorSamples.filter(sample => sample.regime === regime);
    const regimeSplit = Math.floor(subset.length * 0.75);
    const regimeTraining = subset.slice(0, regimeSplit);
    const regimeValidation = subset.slice(regimeSplit);
    const model = fitCalibratedModel(regimeTraining, regimeValidation);
    if (model) byRegime[regime] = model;
  }
  return {
    global,
    byRegime,
    trainingSamples: training.length,
    validationSamples: validation.length,
    regimeTrainingSamples: Object.fromEntries(REGIMES.map(regime => [
      regime,
      priorSamples.filter(sample => sample.regime === regime).length
    ]))
  };
}

function runWalkForward(samples, holdoutStart) {
  const holdout = samples.filter(sample => sample.index >= holdoutStart);
  if (!holdout.length) {
    return {
      status: "NO_HOLDOUT_SAMPLES",
      globalModel: evaluatePredictions([], "globalSignal"),
      regimeAwareModel: evaluatePredictions([], "regimeSignal"),
      folds: [],
      predictionRecords: []
    };
  }
  const foldCount = 3;
  const foldSize = Math.ceil(holdout.length / foldCount);
  const folds = [];
  const predictionRecords = [];

  for (let foldIndex = 0; foldIndex < foldCount; foldIndex++) {
    const testSamples = holdout.slice(foldIndex * foldSize, (foldIndex + 1) * foldSize);
    if (!testSamples.length) continue;
    const foldStart = testSamples[0].index;
    const priorSamples = samples.filter(sample => sample.targetIndex < foldStart);
    const fitted = fitModelsBeforeFold(priorSamples);
    const globalModel = fitted.global;
    if (!globalModel) {
      folds.push({
        fold: foldIndex + 1,
        status: "INSUFFICIENT_TRAINING_OR_CALIBRATION_DATA",
        trainingSamples: fitted.trainingSamples,
        validationSamples: fitted.validationSamples,
        testSamples: testSamples.length
      });
      continue;
    }
    const foldRecords = [];
    for (const sample of testSamples) {
      const globalProbability = predictProbability(globalModel, sample);
      const regimeModel = fitted.byRegime[sample.regime] || null;
      const regimeProbability = regimeModel ? predictProbability(regimeModel, sample) : globalProbability;
      const record = {
        sample,
        globalProbability,
        regimeProbability,
        globalSignal: directionFromProbability(globalProbability),
        regimeSignal: directionFromProbability(regimeProbability),
        regimeModelUsed: !!regimeModel,
        fold: foldIndex + 1
      };
      predictionRecords.push(record);
      foldRecords.push(record);
    }
    folds.push({
      fold: foldIndex + 1,
      status: "EVALUATED",
      trainingSamples: fitted.trainingSamples,
      validationSamples: fitted.validationSamples,
      testSamples: testSamples.length,
      regimeModelsAvailable: Object.keys(fitted.byRegime),
      regimeTrainingSamples: fitted.regimeTrainingSamples,
      regimeModelUsagePct: Number((foldRecords.filter(record => record.regimeModelUsed).length / foldRecords.length * 100).toFixed(1)),
      globalModel: evaluatePredictions(foldRecords.map(record => ({
        sample: record.sample,
        probability: record.globalProbability,
        globalSignal: record.globalSignal
      })), "globalSignal"),
      regimeAwareModel: evaluatePredictions(foldRecords.map(record => ({
        sample: record.sample,
        probability: record.regimeProbability,
        regimeSignal: record.regimeSignal
      })), "regimeSignal")
    });
  }

  const globalRecords = predictionRecords.map(record => ({
    sample: record.sample,
    probability: record.globalProbability,
    globalSignal: record.globalSignal
  }));
  const regimeRecords = predictionRecords.map(record => ({
    sample: record.sample,
    probability: record.regimeProbability,
    regimeSignal: record.regimeSignal
  }));
  return {
    status: predictionRecords.length ? "WALK_FORWARD_COMPLETE" : "INSUFFICIENT_TRAINING_OR_CALIBRATION_DATA",
    globalModel: summarizeFoldModel(globalRecords, "globalSignal"),
    regimeAwareModel: summarizeFoldModel(regimeRecords, "regimeSignal"),
    regimeSpecificModelUsagePct: predictionRecords.length
      ? Number((predictionRecords.filter(record => record.regimeModelUsed).length / predictionRecords.length * 100).toFixed(1))
      : 0,
    folds,
    predictionRecords
  };
}

export function evaluateBarrierOutcome({
  rows,
  signalIndex,
  horizonBars,
  side,
  stopPoints = 15,
  targetPoints = 30
}) {
  if (!Array.isArray(rows) || (side !== 1 && side !== -1)) return null;
  const entryIndex = signalIndex + 1;
  const finalIndex = signalIndex + horizonBars;
  if (entryIndex >= rows.length || finalIndex >= rows.length) return null;
  if (!isSameContinuousSession(rows, signalIndex, finalIndex, horizonBars)) return null;

  const entry = rows[entryIndex].o;
  if (!Number.isFinite(entry)) return null;
  const stopPrice = entry - side * stopPoints;
  const targetPrice = entry + side * targetPoints;
  let mfe = 0;
  let mae = 0;

  for (let index = entryIndex; index <= finalIndex; index++) {
    const candle = rows[index];
    const favorable = side === 1 ? candle.h - entry : entry - candle.l;
    const adverse = side === 1 ? entry - candle.l : candle.h - entry;
    mfe = Math.max(mfe, favorable);
    mae = Math.max(mae, adverse);
    const targetTouched = side === 1 ? candle.h >= targetPrice : candle.l <= targetPrice;
    const stopTouched = side === 1 ? candle.l <= stopPrice : candle.h >= stopPrice;

    if (stopTouched && targetTouched) {
      return { outcome: "SAME_BAR_BOTH_STOP_FIRST", grossPoints: -stopPoints, mfePoints: mfe, maePoints: mae, entryPrice: entry, exitIndex: index };
    }
    if (stopTouched) {
      return { outcome: "STOP", grossPoints: -stopPoints, mfePoints: mfe, maePoints: mae, entryPrice: entry, exitIndex: index };
    }
    if (targetTouched) {
      return { outcome: "TARGET", grossPoints: targetPoints, mfePoints: mfe, maePoints: mae, entryPrice: entry, exitIndex: index };
    }
  }

  const exitPrice = rows[finalIndex].c;
  return {
    outcome: "TIME_EXIT",
    grossPoints: side * (exitPrice - entry),
    mfePoints: mfe,
    maePoints: mae,
    entryPrice: entry,
    exitPrice,
    exitIndex: finalIndex
  };
}

function summarizeEventRows(eventRows, denominator) {
  const outcomeCounts = { TARGET: 0, STOP: 0, TIME_EXIT: 0, SAME_BAR_BOTH_STOP_FIRST: 0 };
  let positive = 0;
  let negative = 0;
  let grossTotal = 0;
  let mfeTotal = 0;
  let maeTotal = 0;
  for (const row of eventRows) {
    outcomeCounts[row.outcome]++;
    grossTotal += row.grossPoints;
    if (row.grossPoints > 0) positive++;
    else if (row.grossPoints < 0) negative++;
    mfeTotal += row.mfePoints;
    maeTotal += row.maePoints;
  }
  const scenarios = FRICTION_SCENARIOS.map(friction => {
    const netValues = eventRows.map(row => row.grossPoints - friction);
    const wins = netValues.filter(value => value > 0);
    const losses = netValues.filter(value => value < 0);
    const grossProfit = wins.reduce((sum, value) => sum + value, 0);
    const grossLoss = Math.abs(losses.reduce((sum, value) => sum + value, 0));
    const netTotal = netValues.reduce((sum, value) => sum + value, 0);
    return {
      roundTripFrictionPoints: friction,
      netTotalPoints: Number(netTotal.toFixed(1)),
      meanNetPointsPerEvent: eventRows.length ? Number((netTotal / eventRows.length).toFixed(2)) : null,
      positiveEvents: wins.length,
      negativeEvents: losses.length,
      breakEvenEvents: netValues.length - wins.length - losses.length,
      winRatePct: eventRows.length ? Number((wins.length / eventRows.length * 100).toFixed(1)) : null,
      profitFactor: grossLoss ? Number((grossProfit / grossLoss).toFixed(3)) : grossProfit ? null : 0
    };
  });
  return {
    signals: eventRows.length,
    coveragePct: denominator ? Number((eventRows.length / denominator * 100).toFixed(1)) : 0,
    outcomes: outcomeCounts,
    grossPositiveEvents: positive,
    grossNegativeEvents: negative,
    grossTotalPoints: Number(grossTotal.toFixed(1)),
    averageMFEPoints: eventRows.length ? Number((mfeTotal / eventRows.length).toFixed(2)) : null,
    averageMAEPoints: eventRows.length ? Number((maeTotal / eventRows.length).toFixed(2)) : null,
    frictionSensitivity: scenarios
  };
}

function makeEventStudy(rows, samples, directionForSample) {
  const events = [];
  for (const sample of samples) {
    const side = directionForSample(sample);
    if (side !== 1 && side !== -1) continue;
    const result = evaluateBarrierOutcome({
      rows,
      signalIndex: sample.index,
      horizonBars: sample.horizonMinutes / 5,
      side,
      stopPoints: 15,
      targetPoints: 30
    });
    if (result) events.push({ ...result, regime: sample.regime, side, signalIndex: sample.index });
  }
  const byRegime = {};
  for (const regime of REGIMES) {
    const bucket = events.filter(event => event.regime === regime);
    if (bucket.length) byRegime[regime] = summarizeEventRows(bucket, samples.filter(sample => sample.regime === regime).length);
  }
  return {
    method: {
      entry: "Next 5-minute candle open after the completed signal candle",
      stopPoints: 15,
      targetPoints: 30,
      horizonMinutes: samples[0]?.horizonMinutes ?? null,
      intrabarAmbiguity: "If stop and target are both touched in the same 5-minute candle, the stop is counted first",
      timeout: "If neither barrier is touched, exit at the final horizon candle close",
      overlap: "Events are evaluated independently and can overlap; this is not a portfolio/equity-curve simulation",
      friction: "Sensitivity only: deduct 0, 1, 2 or 4 NIFTY index points per round trip; not a broker-fee quote"
    },
    ...summarizeEventRows(events, samples.length),
    byRegime
  };
}

export function runResearchBacktest({ niftyCandles }) {
  const rows = normalizeCandles(niftyCandles, Infinity);
  if (rows.length < 1500) {
    return {
      status: "INSUFFICIENT_HISTORY",
      sourceBars: rows.length,
      requiredBars: 1500,
      note: "At least 1,500 valid 5-minute NIFTY candles are required for the research walk-forward test."
    };
  }

  const holdoutStart = Math.floor(rows.length * 0.7);
  const horizonResults = {};
  for (const horizonBars of [3, 6]) {
    const horizonMinutes = horizonBars * 5;
    const samples = makeSamples(rows, horizonBars);
    const walkForward = runWalkForward(samples, holdoutStart);
    const holdoutSamples = samples.filter(sample => sample.index >= holdoutStart);
    const walkForwardByIndex = new Map(walkForward.predictionRecords.map(record => [record.sample.index, record]));
    const calibratedDirection = sample => walkForwardByIndex.get(sample.index)?.regimeSignal ?? 0;
    const productionDirection = sample =>
      sample.prediction.direction === "BULLISH" ? 1 :
        sample.prediction.direction === "BEARISH" ? -1 : 0;

    horizonResults[horizonMinutes + "M"] = {
      horizonMinutes,
      sample: {
        validBars: rows.length,
        calibrationBoundaryBar: holdoutStart,
        holdoutSamples: holdoutSamples.length,
        holdoutSessions: new Set(holdoutSamples.map(sample =>
          new Date(rows[sample.index].t * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
        )).size
      },
      walkForward: {
        status: walkForward.status,
        folds: walkForward.folds,
        globalLogisticModel: walkForward.globalModel,
        regimeAwareLogisticModel: walkForward.regimeAwareModel,
        regimeSpecificModelUsagePct: walkForward.regimeSpecificModelUsagePct,
        probabilityMethod: "Regularized logistic regression fitted on past samples only; standardization learned on training data; Platt scaling fitted on a later validation slice; three expanding chronological test folds; WAIT between 45% and 55%"
      },
      eventStudies: {
        liveDirectionModel: makeEventStudy(rows, holdoutSamples, productionDirection),
        walkForwardRegimeAwareLogistic: makeEventStudy(rows, holdoutSamples, calibratedDirection)
      }
    };
  }

  return {
    status: "RESEARCH_WALK_FORWARD_COMPLETE",
    instrument: "NIFTY 50",
    dataSource: "Caller-supplied historical 5-minute candles; original fetch source must be recorded by caller",
    method: {
      chronologicalSplit: "First 70% pre-holdout history for expanding training/validation; final 30% remains test period",
      walkForward: "Three sequential test folds; each fold is trained only on earlier labels and earlier feature data",
      models: "Regularized logistic regression global baseline plus per-regime models when that regime has enough past training and validation samples",
      features: "Current 30 core plus 9 research-only advanced indicator outputs across 5M, 15M, 30M and 1H",
      calibration: "Training-only feature scaling; Platt scaling fit on the later validation slice; calibration quality reported with Brier score and 10-bin ECE",
      decision: "Bullish at calibrated probability >=55%; bearish at <=45%; otherwise WAIT",
      regime: "30M ADX >=25 TRENDING; <20 RANGING; otherwise TRANSITION",
      safeguards: "No live model weights, trade execution, API credentials or existing prediction gates are changed"
    },
    horizons: horizonResults,
    caveat: "Research results only. Close-direction logistic accuracy is not a win probability for the 15/30-point barrier event. Event studies use next-candle-open entries and separate friction scenarios; overlapping events mean results are not a realizable portfolio return."
  };
}
