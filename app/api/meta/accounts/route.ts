import { currentUser } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { assertOrigin, errorResponse, HttpError, readJson } from "@/lib/server/http";

export async function GET(request: Request) {
  if (!request.headers.has("cookie")) return Response.json({ error: "Please sign in." }, { status: 401 });
  try {
    const user = await currentUser(request);
    const result = await database().query(
      "SELECT id, platform, name FROM meta_connections WHERE owner_id = $1 ORDER BY name, platform", [user.id],
    );
    return Response.json({ accounts: result.rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    assertOrigin(request);
    const user = await currentUser(request);
    const body = await readJson(request, 1024);
    if (typeof body.id !== "string" || !/^[a-f0-9-]{36}$/i.test(body.id)) throw new HttpError(400, "Invalid account.");
    const result = await database().query("DELETE FROM meta_connections WHERE owner_id = $1 AND id = $2 RETURNING id", [user.id, body.id]);
    if (!result.rows.length) throw new HttpError(404, "Account not found.");
    return Response.json({ message: "Account disconnected. Scheduled posts cannot publish, but a post already processing may still publish." });
  } catch (error) { return errorResponse(error); }
}
