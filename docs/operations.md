# Running Doonext

## Stack

Next.js, React, Vinext, Cloudflare Workers, D1, Drizzle ORM, and the Telegram Web App API. The hosted Site configuration is in `.openai/hosting.json`; database tables are defined in `db/schema.ts` and migrations in `drizzle/`.

## Local development

Requires Node.js 22.13 or newer.

```bash
npm ci
npm run dev
```

For a production build, run `npm run build`. D1 and Telegram features require bindings and environment variables configured for the hosting environment. Do not commit `.env` files, bot tokens, webhook secrets, migration codes, or task exports.

## Tests and delivery

Run `npm test`, `npm run lint`, `npm run db:check`, `npm run build`, and `npm run typecheck` before publishing. Tests exercise the Telegram route, schema migrations in memory, user isolation, replayed messages, step selection, menu setup, Widget requests and reminder delivery. Telegram calls in tests are mocked. `db:check` verifies the migration history and fails if the schema would generate an uncommitted migration.

GitHub Actions runs these checks on pull requests and pushes to `main`. A passing `main` build is saved as a `doonext-build-<commit>` artifact with the built site and migrations. Production is hosted by Sites with a separate source repository and short-lived publication credentials, so the GitHub workflow prepares a verified build but does not automatically deploy it to the current production URL. Publish through the Sites workflow after the checks pass.

## Telegram setup

The bot webhook is implemented at `/api/telegram/webhook`. Set `TELEGRAM_BOT_ID`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `REMINDER_JOB_SECRET` in the hosting environment, then register the deployed HTTPS webhook with Telegram. The reminder job checks that Telegram delivers `message`, `callback_query` and `widget_query` updates and repairs the webhook subscription when needed. Store the token and secrets as hosting secrets, never in Git. The Mini App verifies Telegram `initData` on the server before accessing tasks. Tasks are stored in Cloudflare D1, scoped to the Telegram user ID.

Change `siteUrl` in `lib/telegram-webhook.ts` for a new deployment. Check the scheduler and login domain as well. Use your own bot and secrets for development. The scheduler keeps two Doonext command suggestions (`/menu` and `/settings`), preserves unrelated commands and installs the Tasks Mini App shortcut. It reads the settings back to verify changes. The old commands still work, including `/app`. The native **Задачи** menu launches the app directly. `/start` and `/menu` reset chat overrides and remove old reply keyboards. On the first ordinary message from a v4 chat, a silent migration message removes the keyboard separately from the inline task controls. Legacy keyboard authentication remains available for previously issued buttons.

### Checking the Mini App shortcut

Open **Задачи** beside the composer, close the Mini App, and open **Открыть задачи** below the composer. Check that both show the same tasks without posting a message. On a fresh device, the bottom key may first show a sign-in hint. In that case launch from the composer or request an inline button from the hint.

[Telegram may omit initData for keyboard launches](https://core.telegram.org/bots/webapps#webappinitdata). A verified Telegram launch creates a separate 30-day Secure, HttpOnly cookie. For unsigned keyboard requests the API also checks a pseudonymous account tag. The URL alone grants no access. Switching accounts may require reopening from the composer. Signing out clears both the browser and keyboard cookies. The webhook accepts `doonext:open` from Web App data solely to return an inline launch button.

The default panel uses Telegram inline buttons and edits the same message. `/widget` is an optional HTML experiment with a fallback to the same panel. See [Bot API issue 947](https://github.com/tdlib/telegram-bot-api/issues/947) for the production restriction. The normal flow never calls `sendWidget`.

## Website sign-in and reminders

In @BotFather, select the bot and use `/setdomain` with `telegram-zadachi-vlad-2026.vladongold.chatgpt.site` for the Telegram Login Widget. A browser session uses a signed, HttpOnly cookie; the Mini App continues to use signed Telegram `initData`. Both resolve to the same Telegram user ID and D1 records.

The bot's `/settings` offers all tasks, urgent tasks, urgent and important tasks, or off. A timed deadline uses a lead time of 5, 15, 30, 60, 180 or 1,440 minutes. A date-only reminder defaults to the previous day at 15:00 Moscow time. Other options are noon, 14:00 and 18:00. Delayed date-only reminders wait for daytime. A pause affects suggestions and keeps the deadline and reminder settings intact. New chats do not automatically subscribe to reminders.

The open Mini App checks for due reminders. In production a separate Cloudflare Worker in `scheduler/` invokes `/api/jobs/reminders` every minute using `SCHEDULER_JOB_SECRET`. GitHub Actions is a fallback scheduled every five minutes with `DOONEXT_REMINDER_JOB_SECRET` matching `REMINDER_JOB_SECRET`. Scheduled runs can be delayed. D1 claims each due task before delivery and releases the claim on delivery failure.

## Storage and rollback

The user identifier scopes every personal list. Text and captions are stored in D1 with a shortened display title. An original Telegram message ID lets the bot request a copy in the same private chat. A deleted or protected original may be unavailable. Original text and capture IDs are omitted from Mini App task lists. Do not share production exports or log messages and tokens.

Migrations 0006 and 0007 are additive. Deploy the schema before enabling the new route. For rollback, restore a known good application build and keep the extra columns, indexes and tables. Verify scheduler logs and the private chat panel after a release.
