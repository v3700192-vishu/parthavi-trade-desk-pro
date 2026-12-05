import test from "node:test";
import assert from "node:assert/strict";
import { fetchFyersHistory, fetchUpstoxHistory } from "../scripts/historical-data-loader.js";

test("FYERS history is fetched in maximum 100-day chunks and normalized", async () => {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, authorization: init.headers?.Authorization });
    const from = url.searchParams.get("range_from");
    const timestamp = Date.parse(`${from}T09:15:00+05:30`) / 1000;
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ s: "ok", candles: [[timestamp, 25000, 25010, 24990, 25005, 1200]] })
    };
  };
  const result = await fetchFyersHistory({
    fromDate: "2017-07-03", toDate: "2017-10-20",
    env: { FYERS_APP_ID: "TEST-100", FYERS_ACCESS_TOKEN: "not-a-real-token" },
    fetchImpl, throttleMs: 0
  });
  assert.equal(result.ok, true);
  assert.equal(result.provider, "FYERS_V3");
  assert.equal(result.chunks, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("resolution"), "5");
  assert.equal(calls[0].url.searchParams.get("date_format"), "1");
  assert.equal(calls[0].url.searchParams.get("range_from"), "2017-07-03");
  assert.equal(calls[0].url.searchParams.get("range_to"), "2017-10-10");
  assert.equal(calls[1].url.searchParams.get("range_from"), "2017-10-11");
  assert.equal(calls[1].authorization, "TEST-100:not-a-real-token");
  assert.equal(result.rows.length, 2);
  assert.ok(result.rows.every(row => row.length === 6 && row[0] > 0));
});

test("FYERS auth rejection fails closed and never exposes credentials", async () => {
  const result = await fetchFyersHistory({
    fromDate: "2026-01-01", toDate: "2026-01-10",
    env: { FYERS_APP_ID: "TEST-100", FYERS_ACCESS_TOKEN: "secret-value" },
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ message: "unauthorized" }) }),
    throttleMs: 0
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /FYERS_AUTH_OR_PERMISSION/);
  assert.equal(result.error.includes("secret-value"), false);
});

test("Upstox history uses one-month chunks for 5-minute requests", async () => {
  const urls = [];
  const fetchImpl = async input => {
    const url = new URL(input);
    urls.push(url);
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ status: "success", data: { candles: [
        ["2022-01-03T09:15:00+05:30", 18000, 18010, 17990, 18005, 1000, 0]
      ] } })
    };
  };
  const result = await fetchUpstoxHistory({
    fromDate: "2022-01-01", toDate: "2022-02-10",
    env: { UPSTOX_ACCESS_TOKEN: "not-a-real-token" }, fetchImpl, throttleMs: 0
  });
  assert.equal(result.ok, true);
  assert.equal(result.chunks, 2);
  assert.equal(urls[0].pathname.includes("/minutes/5/2022-01-31/2022-01-01"), true);
  assert.equal(urls[1].pathname.includes("/minutes/5/2022-02-10/2022-02-01"), true);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0][1], 18000);
});
