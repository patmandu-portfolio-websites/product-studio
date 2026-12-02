const origin = process.env.APP_ORIGIN;
const secret = process.env.CRON_SECRET;
if (!origin || !secret || Buffer.byteLength(secret) < 32) {
  throw new Error("APP_ORIGIN and a CRON_SECRET of at least 32 bytes are required.");
}
const url = new URL(origin);
if (url.origin !== origin || (url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) {
  throw new Error("APP_ORIGIN must be an HTTPS origin or localhost.");
}
const response = await fetch(new URL("/api/cron/publish", url), {
  method: "POST",
  headers: { Authorization: `Bearer ${secret}` },
  signal: AbortSignal.timeout(240000),
});
if (!response.ok) throw new Error(`Publishing run failed with HTTP ${response.status}.`);
console.log("Publishing run completed:", await response.json());
