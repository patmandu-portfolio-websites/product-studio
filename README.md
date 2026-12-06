# Post Studio

Create and review social content for announcements, events, tips, stories, products and more. The workspace uses **Content library**, **Post title**, **Post details** and **Reviewed wording** rather than assuming every post is about a product.

This is a naming and wording update, not a storage migration. Existing saved items remain available: the internal `product-studio-library` and `product-studio-video-job` storage keys, existing API paths, session cookies, job signatures and deployment URLs are unchanged. Library entries still use the same image-backed format and review requirements; this update does not add text-only scheduling.

## Workspace design

The app keeps its dashboard layout with a light sidebar, bright cyan accents, white/cream cards and pale aqua panels. Airier spacing, italic serif accents and simple visual icons help distinguish the workflow and workspace sections. Cyan, dark ink and amber distinguish chart series; bright cyan surfaces use dark text for readability. Shared theme colors also apply to the wording, media, sign-in and scheduling controls. Sidebar links open the content workspace or analytics. In-page section links jump to content, photo, wording, media and scheduling tools without resetting the current workspace. Switching pages still clears unsaved drafts and temporary media: save posts and download previews before opening analytics. On tablets the sidebar becomes an icon rail; on phones it becomes a horizontally scrollable navigation bar. Keyboard focus and a skip-to-content link are available.

The dashboard includes an engagement chart and a network-mix chart based only on loaded posts. Engagement is the sum of available lifetime likes/reactions, comments and shares grouped by **UTC publication date**, not engagement earned on that day. Missing metrics create gaps, not zeros; the expandable data table includes exact values and reporting coverage. The network chart counts loaded Facebook/Instagram posts. No demonstration statistics, invented trends or unsupported engagement-rate calculations are shown. Editing, review gates, individual exports, scheduling and generation billing behavior are unchanged.

## AI wording

To enable optional wording suggestions, set `OPENAI_API_KEY` in `.env.local` or in the server environment. Optionally set `OPENAI_MODEL` to an OpenAI Responses API model that supports image input (default: `gpt-4o-mini`). Restart the server after changing environment variables. The key stays on the server; do not put it in a `NEXT_PUBLIC_` variable or commit it.

In Post details, enter a description, opt in to include the selected post photo, or do both, then choose **Generate wording**. The post title and description, plus the photo only when selected, are sent to OpenAI. Suggestions support any topic and use only supplied or visible facts; dates, locations, participants and claims must not be invented. Requests may incur charges. Review and edit suggestions, then explicitly approve the wording before saving the post. The content library remains in browser storage.

In production the AI endpoint requires a signed-in Post Studio account and is rate limited. In development it remains available without sign-in unless `AUTH_ENABLED=true` is set. Never expose the development server to an untrusted network.

## AI image creation

In the photo editor, describe an image and choose **Generate image**. Optionally check **Use the selected post photo as a reference** to create a new scene for any subject. The prompt and explicitly selected photo are sent to OpenAI. Images are square JPEGs generated at medium quality. This uses `OPENAI_API_KEY`, with an optional `OPENAI_IMAGE_MODEL` override (default: `gpt-image-2.6-flare`). Image-model access, API billing, and possibly OpenAI organization verification are required; a ChatGPT subscription does not cover API charges.

Review scene accuracy, visible text, people and any implied endorsements; review labels and packaging when a product is shown. AI recreates the entire scene and cannot guarantee exact original pixels or text. Check the review box, then choose **Use reviewed image** to use it for download or scheduling. Scheduling still requires its own approval. The original library photo is unchanged; the AI scene is temporary until downloaded or scheduled, and selecting another post or reloading clears it. Returning to the background editor restores the locally edited photo.

Production image creation requires sign-in and allows at most ten attempts per 15 minutes. Development follows the wording endpoint's sign-in exception. Requests time out after three minutes, are never automatically retried, and may incur charges even if the result is not received. Provider calls are validated with mocks, not live paid generation.

## Video, music and voice-over

The **Video and audio studio** creates individual media files and can combine the generated video, soundtrack and AI voice-over into one MP4 for manual posting. It does not add video/audio publishing to the existing photo scheduling queue. Preview each result, review its accuracy and usage rights, then check the review box to enable its download.

Configure these **private web-service environment variables** on Render (or locally in `.env.local`), then restart/redeploy:

- `REPLICATE_API_TOKEN`: a Replicate API token with billing and access to [Google Veo 3.1 Fast](https://replicate.com/google/veo-3.1-fast). This integration replaces the unavailable OpenAI Sora API.
- `ELEVENLABS_API_KEY`: an ElevenLabs API key with access to music generation and text-to-speech. Music uses `music_v2_5`; speech uses `eleven_multilingual_v2`.
- `ELEVENLABS_VOICE_ID`: copy the ID of a voice you are entitled to use from your ElevenLabs voice library. Voice cloning is not provided by this app.
- `OPENAI_API_KEY`: the existing key is reused for optional script drafts, using `OPENAI_MODEL` as for wording.

Video accepts a prompt alone, the original post photo, or the current edited/reviewed AI image. Choose portrait or landscape and 4, 6 or 8 seconds; output is a silent 720p MP4. Reference images are resized and padded rather than cropped. Requests are asynchronous: the app checks every 15 seconds while open and offers manual **Check progress** if a check fails. The latest job ticket is stored in this tab's session storage so reloading can resume status checks. The ticket is signed, account-bound and expires after 24 hours; rotating the Replicate key invalidates it. Use **Clear saved job** to recover from an expired/unreadable ticket or discard a completed job; clearing does not cancel the provider job or its charges. Replicate output files are removed after about **one hour**, so load and download the finished video promptly. Jobs continue after the tab closes, with a provider deadline of 15 minutes; leaving the page does not cancel billing. Download an existing video before starting another.

Music accepts a description and a 10, 15, 30 or 60-second duration, requests instrumental output, and downloads as MP3. Voice-over uses the exact script you edit and explicitly approve, then produces a separate MP3. Optional OpenAI script drafts use supplied facts only and require review before speech generation. Editing the script invalidates its approval. Audio previews live only in browser memory; download them before reloading or leaving the page.

### Combining video and audio

Load the generated video preview and generate music and/or a voice-over. In **Add audio to your video**, select either or both tracks, adjust their separate volume controls, and optionally enable automatic music ducking during narration. Choose **Combine video and audio**, then listen to and approve the resulting preview before downloading the combined MP4. Changing a source file or mix setting invalidates the combined draft; original files and their separate downloads are unchanged.

The video keeps its original visual frames and duration. Music loops if shorter and is trimmed if longer. Short narration is padded with silence rather than looped. Longer narration requires explicit confirmation before trimming; words may be cut off, so consider a shorter script instead. The original video's audio is replaced by the selected tracks. The combined preview is audible, unlike the silent source preview.

Mixing uploads the selected files to this app's server, not an AI provider, and creates no new AI generation charges. Render CPU and temporary disk space are used. Uploads stream to an isolated temporary folder and are removed after processing. The server accepts MP4 video up to 50 MB/30 seconds and MP3 audio up to 8 MB per track, limits each instance to one active mix, and rate limits authenticated mixing to ten requests per 15-minute bucket. Upload and processing timeouts are bounded; errors are surfaced without automatic retries.

No additional API keys are required. Deploy the updated dependency manifest and lockfile: `npm install` installs the platform-specific FFmpeg and FFprobe binaries. Keep package install scripts enabled, reinstall dependencies on the target platform rather than copying Windows `node_modules` to Linux, and retain the binaries' bundled licenses/notices. The current Render Node web service supports this native processing setup. Combined files remain temporary browser previews until downloaded and are not saved to the content library or scheduled automatically.

Production requires the authenticated owner and same-origin submissions. Generation limits per 15-minute bucket are five video submissions, ten music requests, ten speech requests and thirty script drafts. Development has the same sign-in exception as AI wording; never expose it publicly. Provider failures are surfaced, secrets are not returned, and no paid generation request is automatically retried. Timeouts may still incur charges; check the provider dashboard before submitting again.

Prompts, selected images and scripts are sent to the indicated providers and are subject to their retention policies. Each provider requires separate billing; ChatGPT subscriptions do not cover these services. Review scene/text fidelity, pronunciations, AI disclosure requirements, unintended endorsements and your plan's commercial-use rights. Do not request copyrighted songs, imitate artists, or use voices without permission. Provider integrations are tested with mocked requests, not paid live generations.

## Accounts and social scheduling

Post Studio supports one configured owner account, separate from LiftLog. Sign-up sends a Brevo verification link; its recipient chooses a password. Sessions are stored in Postgres and use HttpOnly cookies. Password reset revokes existing sessions. Local editing and the browser-local content library remain available without signing in.

The scheduling panel connects Facebook Pages and linked Instagram professional accounts through Facebook Login. Select a destination, choose a local date and time, and explicitly approve the current image and caption. Schedule each destination separately. Dates are stored as UTC; the UI uses the browser's local time zone and shows the selected UTC offset. When clocks repeat a local time, the earlier occurrence is used; nonexistent local times are rejected. The scheduled image and caption are stored in Postgres, so configure access controls, retention and backups appropriate to your data.

Render's cron job checks for due posts once per minute and processes at most one per run. Actual publication can be delayed by cron scheduling, outages, backlogs or Meta. Only jobs still marked scheduled can be cancelled. Disconnecting an account prevents future scheduled jobs using it from publishing; a job already processing may still publish. Review the status list and refresh it to see results.

An interrupted or ambiguous publication becomes `uncertain` and is never automatically retried. Check the social account before scheduling it again. Meta may reject posts if permissions expire, the Page needs publishing authorization, the image does not meet its requirements, or a rate limit is reached. Instagram requires JPEG images at least 320 pixels wide and an aspect ratio between 4:5 and 1.91:1. The server converts the edited image to JPEG. To let Meta fetch it, a short-lived signed image URL is publicly accessible during the publishing attempt; anyone possessing that URL can view the image until the attempt finishes or the link expires.

### Posts dashboard

Open **Posts dashboard** from the sidebar or the signed-in scheduling panel. The private dashboard reads connected Facebook Pages' published posts and Instagram professional accounts' feed posts, carousels and reels, including content posted outside Post Studio. The default publication window is the last 30 days; choose 7 days, 90 days or all available history, and filter by account.

The dashboard displays likes/reactions, comments, shares, views and per-post reach/unique viewers where Meta provides them. Counts are lifetime/current values at refresh for posts published in the chosen window, **not engagement earned only within that window**. Summary cards cover loaded posts and show metric coverage; missing data is labelled **Unavailable**, never zero. Reach is not summed across posts because this would double-count people. Facebook reactions and Instagram likes, and each platform's view definitions, are not identical. Instagram insights here are organic media metrics, not an ads report.

Posts load ten at a time per account. Use **Load more posts** until Meta's available results end; there is no app-imposed total-post cap. Refresh reloads the current selection and explicitly retries failed accounts. Provider cursors are used on a fixed Graph API endpoint; token-bearing paging URLs and access tokens are never sent to the browser. Data is fetched on demand, not polled in the background or stored as historical analytics snapshots. Dashboard requests always require the authenticated owner (including development), exact origin and a limit of 120 requests per 15-minute bucket.

**Enable statistics permissions** reconnects through Meta and optionally requests `read_insights` and `instagram_manage_insights` in addition to the existing publishing permissions. Normal publishing-only connection is unchanged. Enable these permissions/use cases in the Meta developer app first, complete any required app review, and grant the requested access. Facebook Page insights require the ANALYZE task and can be unavailable for small Pages. Missing permissions, expired tokens, unsupported metrics and provider failures are surfaced; available public engagement counts remain visible even if insights fail. Insights may lag 24-48 hours and are generally retained by Meta for up to two years.

The separate Post Studio activity panel shows exact scheduled/processing/published/failed/uncertain/cancelled counts from Postgres, not the scheduling panel's latest-100 list. It includes all queued/processing posts plus history filtered by scheduled time, with paginated activity and warnings for failed/uncertain jobs. It does not add local published counts to the Meta totals. Disconnected-account history remains visible under the all-accounts selection.

Only API-accessible posts can be tracked: deleted/restricted content, expired stories, and standalone Facebook reels not returned by the published Page-post edge are not included. Meta also limits available historical results (approximately 600 ranked Page posts per year). This is not a guarantee of every item shown in Meta Business Suite. No new API keys or database migration are needed; live access and metric availability must be verified on the deployed Meta app.

Official references: [Page published posts](https://developers.facebook.com/docs/graph-api/reference/page/published_posts/), [Page insights](https://developers.facebook.com/docs/graph-api/reference/insights/), [deprecated Page metrics](https://developers.facebook.com/docs/platforminsights/page/deprecated-metrics), and [Instagram media insights](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights).

### Render setup

The included `render.yaml` provisions a web service, Render Postgres and a cron job. These services may incur charges. The web service runs the database migration at startup. Choose appropriate plans and backups in Render; the content library itself is still stored in each browser.

1. Create a Brevo account, verify a sender and obtain a transactional-email API key.
2. Create a Meta developer app with Facebook Login for Business. Set the exact valid OAuth redirect URI to `https://YOUR-RENDER-HOST/api/meta/callback`. Request `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic` and `instagram_content_publish`. Connect the Instagram professional account to the Facebook Page. Meta app roles, app review, permissions and Page Publishing Authorization may be required; see the [Meta publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing) and [Pages API guide](https://developers.facebook.com/documentation/pages-api/posts).
3. Configure the web service's `OWNER_EMAIL`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `META_APP_ID` and `META_APP_SECRET` as private environment variables. Set `META_TOKEN_KEY` and `META_MEDIA_KEY` to **different** 32-byte random values encoded as base64url. Generate each privately with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`; never commit or share the values. Losing or changing `META_TOKEN_KEY` makes previously stored Meta tokens unreadable; reconnect accounts if it changes.
4. Set the web service's `APP_ORIGIN` to the exact public HTTPS origin with no trailing slash. The Blueprint references it from the cron job and shares a generated `CRON_SECRET` between web and cron; keep the secret private. Render injects the internal `DATABASE_URL` into the web service. If not using the Blueprint, run `npm run migrate:scheduling` against your dedicated database and configure a Render cron job every minute with command `npm run cron:publish`, using the same `APP_ORIGIN` and `CRON_SECRET` as the web service. If changing `APP_ORIGIN`, sync the Blueprint so the cron job picks up the new value.
5. After deployment, create the owner account using `OWNER_EMAIL`, open its verification email and choose a password. Connect Meta, schedule a test post on an appropriate test Page/account, and verify both the queue status and the actual post. Configure optional `OPENAI_API_KEY` separately if using AI wording or images.

The endpoint and account flows are tested with mocks; real Meta permissions, email delivery, database connectivity and Render scheduling require deployment verification. `npm test` does not post to Meta.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

