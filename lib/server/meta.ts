import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { configuredOrigin } from "./database";

function encryptionKey() {
  const raw = process.env.META_TOKEN_KEY;
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new Error("META_TOKEN_KEY must be 32 random bytes encoded as base64url.");
  const key = Buffer.from(raw, "base64url");
  if (key.length !== 32) throw new Error("Invalid META_TOKEN_KEY.");
  return key;
}

export function encryptToken(value: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function decryptToken(value: string, context: string) {
  const parts = value.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) throw new Error("Invalid encrypted token.");
  const [iv, tag, ciphertext] = parts.map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function tokenContext(owner: string, platform: string, externalId: string) {
  return JSON.stringify([owner, platform, externalId]);
}

export function metaConfig() {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  const version = process.env.META_GRAPH_VERSION || "v27.0";
  if (!appId || !/^\d+$/.test(appId) || !appSecret || !/^v\d+\.\d+$/.test(version)) {
    throw new Error("Meta application settings are missing or invalid.");
  }
  encryptionKey();
  return { appId, appSecret, version, redirectUri: `${configuredOrigin()}/api/meta/callback` };
}

export function graphUrl(path: string) {
  if (!/^[\w/]+$/.test(path)) throw new Error("Invalid Meta endpoint.");
  return new URL(`https://graph.facebook.com/${metaConfig().version}/${path}`);
}

export async function graphGet(path: string, params: Record<string, string>, accessToken?: string) {
  const url = graphUrl(path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Meta request failed (${response.status}).`);
  return response.json() as Promise<unknown>;
}

export function accessTokenFrom(value: unknown): string {
  if (!value || typeof value !== "object" || !("access_token" in value) ||
      typeof value.access_token !== "string" || !value.access_token) {
    throw new Error("Meta did not return an access token.");
  }
  return value.access_token;
}
