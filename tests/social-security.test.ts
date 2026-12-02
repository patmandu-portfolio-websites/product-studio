import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { decryptToken, encryptToken, tokenContext } from "../lib/server/meta";
import { mediaUrl, verifyMediaUrl } from "../lib/server/media";

test("Meta tokens are encrypted and bound to the owning account", () => {
  process.env.META_TOKEN_KEY = randomBytes(32).toString("base64url");
  const context = tokenContext("owner", "facebook", "123");
  const encrypted = encryptToken("test-token", context);
  assert.notEqual(encrypted, encryptToken("test-token", context));
  assert.equal(decryptToken(encrypted, context), "test-token");
  assert.throws(() => decryptToken(encrypted, tokenContext("other-owner", "facebook", "123")));
  const parts = encrypted.split(".");
  parts[1] = randomBytes(16).toString("base64url");
  assert.throws(() => decryptToken(parts.join("."), context));
});

test("temporary media links are scoped, tamper-resistant and expire", () => {
  process.env.APP_ORIGIN = "https://studio.example.test";
  process.env.META_MEDIA_KEY = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const attempt = randomUUID();
  const now = Date.parse("2030-01-01T00:00:00Z");
  const url = new URL(mediaUrl(id, attempt, now));
  assert.deepEqual(verifyMediaUrl(url, now), { id, attempt });
  assert.equal(verifyMediaUrl(url, now + 601000), null);
  url.searchParams.set("id", randomUUID());
  assert.equal(verifyMediaUrl(url, now), null);
});
