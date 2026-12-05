import { runResearchBacktest } from "../researchBacktest.js";

const RANGES = ["60d", "30d"];
const INTERVAL = "5m";

async function fetchCandles(symbol) {
  const hosts = ["query2.finance.yahoo.com", "query1.finance.yahoo.com"];
  let lastError = null;
  for (const range of RANGES) {
    for (const host of hosts) {
      const url = "https://" + host + "/v8/finance/chart/" + encodeURIComponent(symbol)
        + "?range=" + range + "&interval=" + INTERVAL + "&includePrePost=false";
      try {
        const response = await fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; PARTHAVI-NIFTY-Research/1.0)",
            "Accept": "application/json"
          },
          signal: AbortSignal.timeout(20000)
        });
        if (!response.ok) throw new Error(host + " HTTP " + response.status);
        const payload = await response.json();
        if (payload.chart?.error) throw new Error(payload.chart.error.description || "Yahoo chart error");
        const result = payload.chart?.result?.[0];
        const timestamps = result?.timestamp || [];
        const quote = result?.indicators?.quote?.[0];
        if (!timestamps.length || !quote) throw new Error(symbol + ": no intraday data returned");
        const rows = timestamps.map((t, i) => [
          Number(t),
          quote.open?.[i] == null ? NaN : Number(quote.open[i]),
          quote.high?.[i] == null ? NaN : Number(quote.high[i]),
          quote.low?.[i] == null ? NaN : Number(quote.low[i]),
          quote.close?.[i] == null ? NaN : Number(quote.close[i]),
          quote.volume?.[i] == null ? 0 : Number(quote.volume[i])
        ]).filter(row => row.slice(0, 5).every(Number.isFinite));
        return {
          rows,
          host,
          range,
          symbol,
          firstTimestamp: timestamps[0],
          lastTimestamp: timestamps.at(-1)
        };
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError || new Error("Unable to fetch " + symbol);
}

const nifty = await fetchCandles("^NSEI");
const report = runResearchBacktest({ niftyCandles: nifty.rows });
report.dataSource = "Yahoo Finance public chart API · NIFTY 50 (^NSEI) 5-minute candles";
report.sourceWindow = nifty.range;
report.rawFetchedBars = nifty.rows.length;
report.fetchProvider = nifty.host;
report.sourceTimestamps = {
  first: new Date(nifty.firstTimestamp * 1000).toISOString(),
  last: new Date(nifty.lastTimestamp * 1000).toISOString()
};
console.log("NIFTY_RESEARCH_RESULT=" + JSON.stringify(report));
if (report.status !== "RESEARCH_WALK_FORWARD_COMPLETE") {
  process.exitCode = 2;
}
