import test from "node:test";
import assert from "node:assert/strict";
import { nextFyersTokenExpiryAt, isFyersTokenExpired, isFyersAuthFailure } from "../fyersAuth.js";

test("FYERS token created before 06:30 IST expires at today's 06:30 IST cutoff", () => {
  const now = Date.parse("2026-12-09T00:00:00Z");
  assert.equal(nextFyersTokenExpiryAt(now), Date.parse("2026-12-09T01:00:00Z"));
});

test("FYERS token created after 06:30 IST expires at next day's 06:30 IST cutoff", () => {
  const now = Date.parse("2026-12-09T04:00:00Z");
  assert.equal(nextFyersTokenExpiryAt(now), Date.parse("2026-12-10T01:00:00Z"));
});

test("token expiry comparison rejects missing and expired values but accepts a future cutoff", () => {
  assert.equal(isFyersTokenExpired(null, 1000), true);
  assert.equal(isFyersTokenExpired(999, 1000), true);
  assert.equal(isFyersTokenExpired(1001, 1000), false);
});

test("FYERS authentication expiry codes invalidate the in-memory token", () => {
  for (const code of [-8, -15, -16, -17, "-17"]) {
    assert.equal(isFyersAuthFailure(200, code), true);
  }
  assert.equal(isFyersAuthFailure(401, 0), true);
  assert.equal(isFyersAuthFailure(403, 403), false);
  assert.equal(isFyersAuthFailure(429, 429), false);
});
