const TOKEN_EXPIRY_HOUR = 6;
const TOKEN_EXPIRY_MINUTE = 30;
const IST_OFFSET = "+05:30";
const DAY_MS = 24 * 60 * 60 * 1000;

export function nextFyersTokenExpiryAt(nowMs = Date.now()) {
  const now = Number(nowMs);
  if (!Number.isFinite(now)) throw new TypeError("nowMs must be a finite timestamp");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(now));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const date = `${values.year}-${values.month}-${values.day}`;
  const cutoff = Date.parse(`${date}T0${TOKEN_EXPIRY_HOUR}:${TOKEN_EXPIRY_MINUTE}:00${IST_OFFSET}`);
  return cutoff > now ? cutoff : cutoff + DAY_MS;
}

export function isFyersTokenExpired(expiresAt, nowMs = Date.now()) {
  const expiry = Number(expiresAt);
  const now = Number(nowMs);
  return !Number.isFinite(expiry) || expiry <= 0 || !Number.isFinite(now) || now >= expiry;
}

export function isFyersAuthFailure(httpStatus, providerCode) {
  const status = Number(httpStatus);
  const code = Number(providerCode);
  return status === 401 || [-8, -15, -16, -17].includes(code);
}
