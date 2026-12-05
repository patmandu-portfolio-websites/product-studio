import { authRateLimit, currentUser } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { dashboardOverview, dashboardPosts, dashboardRange } from "@/lib/server/dashboard";
import { assertOrigin, errorResponse, HttpError, readJson } from "@/lib/server/http";

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    const user = await currentUser(request);
    const body = await readJson(request, 8192);
    const range = dashboardRange(body);
    if (body.action !== "overview" && body.action !== "posts") throw new HttpError(400, "Invalid dashboard action.");
    if (body.offset !== undefined && (typeof body.offset !== "number" || !Number.isSafeInteger(body.offset) || body.offset < 0)) {
      throw new HttpError(400, "Invalid activity page.");
    }
    if (body.cursor !== undefined && body.cursor !== null &&
      (typeof body.cursor !== "string" || !/^[A-Za-z0-9_+/=.-]{1,4096}$/.test(body.cursor))) {
      throw new HttpError(400, "Invalid posts page.");
    }
    await authRateLimit(`dashboard:${user.id}`, 120);
    const result = body.action === "overview"
      ? await dashboardOverview(database(), user.id, range, typeof body.offset === "number" ? body.offset : 0)
      : await dashboardPosts(database(), user.id, range, typeof body.cursor === "string" ? body.cursor : null);
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return errorResponse(error); }
}
