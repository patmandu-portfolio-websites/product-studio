import { randomUUID } from "node:crypto";
import { configuredOrigin, database, ownerEmail } from "@/lib/server/database";
import { assertOrigin, errorResponse, HttpError, readJson } from "@/lib/server/http";
import { authRateLimit, currentUser, hashPassword, randomToken, sessionCookie, sessionToken, tokenHash, verifyPassword, withPasswordWork } from "@/lib/server/auth";

type Context = { params: Promise<{ action: string }> };
const genericMessage = "If this address is eligible, an email will arrive shortly.";

async function sendEmail(email: string, purpose: "verify" | "reset", value: string) {
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) throw new Error("Brevo email settings are missing.");
  const link = `${configuredOrigin()}/#auth=${purpose}&token=${value}`;
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      sender: { email: process.env.BREVO_SENDER_EMAIL, name: "Product Studio" },
      to: [{ email }],
      subject: purpose === "verify" ? "Verify your Product Studio account" : "Reset your Product Studio password",
      textContent: `Open this link to ${purpose === "verify" ? "verify your email and choose a password" : "reset your password"}:\n${link}\n\nThe link expires in ${purpose === "verify" ? "24 hours" : "30 minutes"} and can be used once. If you did not request it, ignore this email.`,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    console.error("Brevo transactional email request failed with HTTP status:", response.status);
    throw new Error("Email delivery failed.");
  }
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("messageId" in result)) throw new Error("Email delivery was not confirmed.");
}

function passwordFrom(body: Record<string, unknown>) {
  if (typeof body.password !== "string" || body.password.length < 15 || body.password.length > 128) {
    throw new HttpError(400, "Use a password between 15 and 128 characters.");
  }
  return body.password;
}

export async function GET(request: Request, context: Context) {
  const hasCookie = request.headers.has("cookie");
  try {
    if ((await context.params).action !== "session") throw new HttpError(404, "Not found.");
    if (!hasCookie) return Response.json({ user: null }, { headers: { "Cache-Control": "no-store" } });
    try {
      return Response.json({ user: await currentUser(request) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        return Response.json({ user: null }, { headers: { "Cache-Control": "no-store" } });
      }
      throw error;
    }
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request, context: Context) {
  let stage = "checking request origin";
  try {
    assertOrigin(request);
    stage = "reading account request";
    const action = (await context.params).action;
    if (!["register", "login", "logout", "forgot", "verify", "reset"].includes(action)) throw new HttpError(404, "Not found.");
    const body = await readJson(request, 8192);
    stage = "checking account rate limit";
    const db = database();
    await authRateLimit(action, action === "login" ? 30 : 15);

    if (action === "logout") {
      stage = "signing out";
      const raw = sessionToken(request);
      if (raw) await db.query("DELETE FROM studio_sessions WHERE token_hash = $1", [tokenHash(raw)]);
      return Response.json({ message: "Signed out." }, { headers: { "Set-Cookie": sessionCookie("", 0), "Cache-Control": "no-store" } });
    }
    if (action === "register" || action === "forgot" || action === "login") {
      if (typeof body.email !== "string" || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
        throw new HttpError(400, "Enter a valid email address.");
      }
      const email = body.email.trim().toLowerCase();
      stage = "checking owner configuration";
      const allowed = email === ownerEmail();
      if (action === "login") {
        stage = "signing in";
        if (typeof body.password !== "string" || body.password.length > 128) throw new HttpError(400, "Enter your email and password.");
        const password = body.password;
        const found = allowed ? await db.query<{ id: string; email: string; password_hash: string | null; verified: boolean }>(
          "SELECT id, email, password_hash, verified FROM studio_users WHERE email = $1", [email],
        ) : { rows: [] };
        const user = found.rows[0];
        const dummy = `${"0".repeat(32)}:${"0".repeat(128)}`;
        const valid = await withPasswordWork(() => verifyPassword(password, user?.password_hash || dummy));
        if (!user || !user.verified || !valid) throw new HttpError(401, "Email or password is incorrect, or email verification is required.");
        const raw = randomToken();
        const client = await db.connect();
        try {
          await client.query("BEGIN");
          const current = await client.query(
            "SELECT id FROM studio_users WHERE id = $1 AND password_hash = $2 AND verified = true FOR UPDATE",
            [user.id, user.password_hash],
          );
          if (!current.rows.length) throw new HttpError(401, "Your password changed. Please sign in again.");
          await client.query("INSERT INTO studio_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '7 days')", [tokenHash(raw), user.id]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally { client.release(); }
        return Response.json({ user: { id: user.id, email: user.email } }, { headers: { "Set-Cookie": sessionCookie(raw, 604800), "Cache-Control": "no-store" } });
      }
      if (allowed) {
        const raw = randomToken();
        if (action === "register") {
          stage = "saving registration";
          const result = await db.query<{ email: string }>(
            `INSERT INTO studio_users (id, email, verify_hash, verify_expires_at)
             VALUES ($1, $2, $3, now() + interval '24 hours')
             ON CONFLICT (email) DO UPDATE SET verify_hash = $3, verify_expires_at = now() + interval '24 hours'
             WHERE studio_users.verified = false RETURNING email`,
            [randomUUID(), email, tokenHash(raw)],
          );
          if (result.rows.length) {
            stage = "sending verification email";
            await sendEmail(email, "verify", raw);
          }
        } else {
          stage = "saving password reset";
          const result = await db.query<{ email: string }>(
            `UPDATE studio_users SET reset_hash = $2, reset_expires_at = now() + interval '30 minutes'
             WHERE email = $1 AND verified = true RETURNING email`, [email, tokenHash(raw)],
          );
          if (result.rows.length) {
            stage = "sending password reset email";
            await sendEmail(email, "reset", raw);
          }
        }
      }
      return Response.json({ message: genericMessage });
    }
    if (typeof body.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.token)) throw new HttpError(400, "Invalid or expired link.");
    const password = passwordFrom(body);
    stage = "updating account password";
    const encoded = await withPasswordWork(() => hashPassword(password));
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const result = action === "verify"
        ? await client.query<{ id: string }>(
          `UPDATE studio_users SET verified = true, password_hash = $2, verify_hash = NULL, verify_expires_at = NULL
           WHERE verify_hash = $1 AND verify_expires_at > now() AND verified = false AND email = $3 RETURNING id`,
          [tokenHash(body.token), encoded, ownerEmail()])
        : await client.query<{ id: string }>(
          `UPDATE studio_users SET password_hash = $2, reset_hash = NULL, reset_expires_at = NULL
           WHERE reset_hash = $1 AND reset_expires_at > now() AND verified = true AND email = $3 RETURNING id`,
          [tokenHash(body.token), encoded, ownerEmail()]);
      if (!result.rows.length) throw new HttpError(400, "Invalid or expired link.");
      await client.query("DELETE FROM studio_sessions WHERE user_id = $1", [result.rows[0].id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
    return Response.json({ message: action === "verify" ? "Email verified. You can sign in." : "Password reset. Please sign in again." });
  } catch (error) {
    if (!(error instanceof HttpError)) console.error("Account request failed during:", stage);
    return errorResponse(error);
  }
}
