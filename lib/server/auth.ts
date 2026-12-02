import { createHash, randomBytes, scrypt as callbackScrypt, timingSafeEqual } from "node:crypto";
import { configuredOrigin, database, ownerEmail } from "./database";
import { HttpError } from "./http";

export const randomToken = () => randomBytes(32).toString("base64url");
export const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");

function scrypt(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    callbackScrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

let passwordWork = 0;
export async function withPasswordWork<T>(operation: () => Promise<T>): Promise<T> {
  if (passwordWork >= 1) throw new HttpError(503, "Sign-in is busy. Please try again.");
  passwordWork++;
  try { return await operation(); } finally { passwordWork--; }
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt);
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded: string) {
  const [salt, key] = encoded.split(":");
  if (!/^[a-f0-9]{32}$/.test(salt || "") || !/^[a-f0-9]{128}$/.test(key || "")) return false;
  const derived = await scrypt(password, salt);
  return timingSafeEqual(derived, Buffer.from(key, "hex"));
}

export function sessionCookie(value: string, maxAge: number) {
  const secure = configuredOrigin().startsWith("https:");
  const name = secure ? "__Host-studio_session" : "studio_session";
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function sessionToken(request: Request) {
  const name = configuredOrigin().startsWith("https:") ? "__Host-studio_session=" : "studio_session=";
  return request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(name))?.slice(name.length);
}

export async function currentUser(request: Request) {
  const raw = sessionToken(request);
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new HttpError(401, "Please sign in.");
  const result = await database().query<{ id: string; email: string }>(
    `SELECT u.id, u.email FROM studio_sessions s JOIN studio_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.verified = true AND u.email = $2`,
    [tokenHash(raw), ownerEmail()],
  );
  if (!result.rows[0]) throw new HttpError(401, "Your session expired. Please sign in.");
  return result.rows[0];
}

export async function authRateLimit(action: string, limit: number) {
  const bucket = Math.floor(Date.now() / (15 * 60 * 1000));
  const result = await database().query<{ count: number }>(
    `INSERT INTO studio_auth_limits (action, bucket, count) VALUES ($1, $2, 1)
     ON CONFLICT (action, bucket) DO UPDATE SET count = studio_auth_limits.count + 1 RETURNING count`,
    [action, bucket],
  );
  if (result.rows[0].count > limit) throw new HttpError(429, "Too many attempts. Please try again later.");
}
