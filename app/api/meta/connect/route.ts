import { currentUser, randomToken, sessionToken, tokenHash } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { assertOrigin, errorResponse, readJson } from "@/lib/server/http";
import { metaConfig } from "@/lib/server/meta";

export async function POST(request: Request) {
  try {
    assertOrigin(request);
    await readJson(request, 1024);
    const user = await currentUser(request);
    const session = sessionToken(request);
    if (!session) throw new Error("Missing session.");
    const config = metaConfig();
    const state = randomToken();
    await database().query(
      "INSERT INTO meta_oauth_states (state_hash, user_id, session_hash, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes')",
      [tokenHash(state), user.id, tokenHash(session)],
    );
    const url = new URL(`https://www.facebook.com/${config.version}/dialog/oauth`);
    url.searchParams.set("client_id", config.appId);
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish");
    return Response.json({ url: url.toString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}
