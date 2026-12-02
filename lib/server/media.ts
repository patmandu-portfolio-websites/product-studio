import { createHmac, timingSafeEqual } from "node:crypto";
import { configuredOrigin } from "./database";

function mediaKey() {
  const raw = process.env.META_MEDIA_KEY;
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new Error("META_MEDIA_KEY must be 32 random bytes encoded as base64url.");
  return Buffer.from(raw, "base64url");
}

function signature(id: string, attempt: string, expires: number) {
  return createHmac("sha256", mediaKey()).update(`${id}:${attempt}:${expires}`).digest("base64url");
}

export function mediaUrl(id: string, attempt: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + 600;
  const url = new URL("/api/meta/media", configuredOrigin());
  url.searchParams.set("id", id);
  url.searchParams.set("attempt", attempt);
  url.searchParams.set("expires", String(expires));
  url.searchParams.set("signature", signature(id, attempt, expires));
  return url.toString();
}

export function verifyMediaUrl(url: URL, now = Date.now()) {
  const id = url.searchParams.get("id") || "";
  const attempt = url.searchParams.get("attempt") || "";
  const expiresRaw = url.searchParams.get("expires") || "";
  const signed = url.searchParams.get("signature") || "";
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  if (!uuid.test(id) || !uuid.test(attempt) || !/^\d{10}$/.test(expiresRaw) || !/^[A-Za-z0-9_-]{43}$/.test(signed)) return null;
  const expires = Number(expiresRaw);
  if (expires < Math.floor(now / 1000) || expires > Math.floor(now / 1000) + 600) return null;
  const expected = signature(id, attempt, expires);
  if (!timingSafeEqual(Buffer.from(signed), Buffer.from(expected))) return null;
  return { id, attempt };
}
