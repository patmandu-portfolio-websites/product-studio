This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## AI marketing wording

To enable optional wording suggestions, set `OPENAI_API_KEY` in `.env.local` or in the server environment. Optionally set `OPENAI_MODEL` to an OpenAI Responses API model that supports image input (default: `gpt-4o-mini`). Restart the server after changing environment variables. The key stays on the server; do not put it in a `NEXT_PUBLIC_` variable or commit it.

In Product details, enter a description, opt in to include the selected product photo, or do both, then choose **Generate wording**. The product name and description, plus the photo only when selected, are sent to OpenAI. Requests may incur charges. Suggestions can be inaccurate: review and edit them, then explicitly approve the wording before saving the product. The library remains in browser storage.

In production the AI endpoint requires a signed-in Product Studio account and is rate limited. In development it remains available without sign-in unless `AUTH_ENABLED=true` is set. Never expose the development server to an untrusted network.

## Accounts and social scheduling

Product Studio supports one configured owner account, separate from LiftLog. Sign-up sends a Brevo verification link; its recipient chooses a password. Sessions are stored in Postgres and use HttpOnly cookies. Password reset revokes existing sessions. Local editing and the browser-local product library remain available without signing in.

The scheduling panel connects Facebook Pages and linked Instagram professional accounts through Facebook Login. Select a destination, choose a local date and time, and explicitly approve the current image and caption. Schedule each destination separately. Dates are stored as UTC; the UI uses the browser's local time zone and shows the selected UTC offset. When clocks repeat a local time, the earlier occurrence is used; nonexistent local times are rejected. The scheduled image and caption are stored in Postgres, so configure access controls, retention and backups appropriate to your data.

Render's cron job checks for due posts once per minute and processes at most one per run. Actual publication can be delayed by cron scheduling, outages, backlogs or Meta. Only jobs still marked scheduled can be cancelled. Disconnecting an account prevents future scheduled jobs using it from publishing; a job already processing may still publish. Review the status list and refresh it to see results.

An interrupted or ambiguous publication becomes `uncertain` and is never automatically retried. Check the social account before scheduling it again. Meta may reject posts if permissions expire, the Page needs publishing authorization, the image does not meet its requirements, or a rate limit is reached. Instagram requires JPEG images at least 320 pixels wide and an aspect ratio between 4:5 and 1.91:1. The server converts the edited image to JPEG. To let Meta fetch it, a short-lived signed image URL is publicly accessible during the publishing attempt; anyone possessing that URL can view the image until the attempt finishes or the link expires.

### Render setup

The included `render.yaml` provisions a web service, Render Postgres and a cron job. These services may incur charges. The web service runs the database migration at startup. Choose appropriate plans and backups in Render; the product library itself is still stored in each browser.

1. Create a Brevo account, verify a sender and obtain a transactional-email API key.
2. Create a Meta developer app with Facebook Login for Business. Set the exact valid OAuth redirect URI to `https://YOUR-RENDER-HOST/api/meta/callback`. Request `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic` and `instagram_content_publish`. Connect the Instagram professional account to the Facebook Page. Meta app roles, app review, permissions and Page Publishing Authorization may be required; see the [Meta publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing) and [Pages API guide](https://developers.facebook.com/documentation/pages-api/posts).
3. Configure the web service's `OWNER_EMAIL`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `META_APP_ID` and `META_APP_SECRET` as private environment variables. Set `META_TOKEN_KEY` and `META_MEDIA_KEY` to **different** 32-byte random values encoded as base64url. Generate each privately with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`; never commit or share the values. Losing or changing `META_TOKEN_KEY` makes previously stored Meta tokens unreadable; reconnect accounts if it changes.
4. Set the web service's `APP_ORIGIN` to the exact public HTTPS origin with no trailing slash. The Blueprint references it from the cron job and shares a generated `CRON_SECRET` between web and cron; keep the secret private. Render injects the internal `DATABASE_URL` into the web service. If not using the Blueprint, run `npm run migrate:scheduling` against your dedicated database and configure a Render cron job every minute with command `npm run cron:publish`, using the same `APP_ORIGIN` and `CRON_SECRET` as the web service. If changing `APP_ORIGIN`, sync the Blueprint so the cron job picks up the new value.
5. After deployment, create the owner account using `OWNER_EMAIL`, open its verification email and choose a password. Connect Meta, schedule a test post on an appropriate test Page/account, and verify both the queue status and the actual post. Configure optional `OPENAI_API_KEY` separately if using AI wording.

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

