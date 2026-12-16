import express from "express";
import { runGlobalPremarketResearch } from "./scripts/global-premarket-research.js";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

const PORT = Number(process.env.PORT || 10000);
let lastReport = null;
let lastReportAt = 0;
let activeRun = null;
const CACHE_MS = 10 * 60 * 1000;
const MIN_RUN_GAP_MS = 3 * 60 * 1000;

app.get("/api/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    ok: true,
    service: "PARTHAVI_NIFTY_GLOBAL_PREMARKET_RESEARCH",
    time: new Date().toISOString()
  });
});

app.get("/api/backtest/status", (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (activeRun) {
    return res.json({
      ok: true,
      status: "RUNNING",
      startedAt: activeRun.startedAt
    });
  }
  if (lastReport) {
    return res.json({
      ok: true,
      status: lastReport.status,
      completedAt: new Date(lastReportAt).toISOString(),
      report: lastReport
    });
  }
  return res.json({ ok: true, status: "NOT_RUN" });
});

app.get("/api/backtest", (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (lastReport && Date.now() - lastReportAt < CACHE_MS) {
    return res.json({ ok: true, cached: true, status: lastReport.status, report: lastReport });
  }
  if (activeRun) {
    return res.status(202).json({ ok: true, status: "RUNNING", startedAt: activeRun.startedAt });
  }
  if (lastReportAt && Date.now() - lastReportAt < MIN_RUN_GAP_MS) {
    return res.status(429).json({ ok: false, error: "BACKTEST_RATE_LIMITED" });
  }

  const run = { startedAt: new Date().toISOString() };
  activeRun = run;
  runGlobalPremarketResearch()
    .then(report => {
      lastReport = report;
      lastReportAt = Date.now();
      console.log("[GLOBAL_PREMARKET_BACKTEST]", JSON.stringify(report));
    })
    .catch(error => {
      lastReportAt = Date.now();
      console.error("[GLOBAL_PREMARKET_BACKTEST_ERROR]", String(error?.message || error));
      run.error = String(error?.message || error).slice(0, 300);
    })
    .finally(() => {
      if (activeRun === run) activeRun = null;
    });

  return res.status(202).json({
    ok: true,
    status: "STARTED",
    startedAt: run.startedAt,
    poll: "/api/backtest/status"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("PARTHAVI NIFTY global premarket research listening on " + PORT);
});
