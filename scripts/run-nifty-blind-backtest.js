import { backtestNiftyDirection } from "../predictionEngine.js";
import { fetchMaximumNiftyHistory } from "./historical-data-loader.js";

const dataset = await fetchMaximumNiftyHistory();
const report = backtestNiftyDirection({ niftyCandles: dataset.rows, bankCandles: [] });
const first = dataset.rows[0]?.[0];
const last = dataset.rows.at(-1)?.[0];
report.dataSource = dataset.provider + " · NIFTY 50 5-minute historical candles";
report.sourceWindow = {
  requestedFrom: dataset.fromDate || dataset.range || null,
  requestedTo: dataset.toDate || dataset.requestedToDate || null,
  actualFirstCandle: Number.isFinite(first) ? new Date(first * 1000).toISOString() : null,
  actualLastCandle: Number.isFinite(last) ? new Date(last * 1000).toISOString() : null
};
report.rawFetchedBars = dataset.rawRows ?? dataset.rows.length;
report.fetchProvider = dataset.provider;
report.historicalFetchAttempts = dataset.attempts || [];
report.historyChunks = dataset.chunks || null;
report.historyEmptyChunks = dataset.emptyChunks || 0;
console.log("NIFTY_BLIND_TEST_RESULT=" + JSON.stringify(report));
if (report.status !== "BLIND_HOLDOUT_COMPLETE" || !report.sample?.eligibleWindows) {
  process.exitCode = 2;
}
