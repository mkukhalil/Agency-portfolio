# nukt-social setup

Automatic social content and posting for Nukt, at $0 running cost.

```
Mon–Fri 12:30 PKT   Windows laptop ─ run-daily.ps1 ─ claude -p daily-prompt.md (path-scoped tools)
(+ logon, Mon–Fri)  research → today's posts (0, 1, or 2 for big news) + 1080x1080 cards → review
                    Friday also writes Saturday + Sunday (evergreen only)
                    and, 2–3 times a week (never on back-to-back days), a blog post
                    → script guard (only content files changed) → schedule.mjs picks post times
                    → validator → build → script commits and pushes
                                   │
                    Cloudflare Pages deploys the site: cards go live at https://nukt.agency/social/<date>-<n>.png
                                   │
Every 15 minutes    Cloudflare Worker reads today's queue file (US Eastern date) from GitHub
                    for each post/platform whose time has passed and has no record yet:
                      card live on the site? → KV record → Buffer createPost (shareNow)
                    on later ticks: Buffer status "sent" → done; "error"/missing/24h → alert
                    ├─ Facebook Page  ─┐
                    └─ LinkedIn Page  ─┴─ via Buffer's GraphQL API (free plan)
                    Email alerts + Monday digest: Cloudflare Email Service (send_email binding)
                    POST /alert: the laptop's failure alerts go out through the same binding
```

Nothing posts until you switch it on, and the first 3 days after that are a dry run that calls nothing outside Cloudflare.

**About the $0:** Buffer (free plan), Cloudflare Workers + KV + Email Service (Workers Free, sending to your own verified address) and GitHub are used within their free tiers. The daily content run uses Claude Code with your existing Claude subscription.

Contents:

1. [Claude Code CLI](#1-claude-code-cli)
2. [Laptop: git push and alerts](#2-laptop-git-push-and-alerts)
3. [Task Scheduler](#3-task-scheduler)
4. [GitHub read-only token](#4-github-read-only-token)
5. [Buffer: API key and channel ids](#5-buffer-api-key-and-channel-ids)
6. [Cloudflare email](#6-cloudflare-email)
7. [Cloudflare Worker: KV, secrets, deploy](#7-cloudflare-worker-kv-secrets-deploy)
8. [Switching on](#8-switching-on)
9. [Testing locally](#9-testing-locally)
10. [How to pause, skip or fix things](#10-how-to-pause-skip-or-fix-things)

---

## 1. Claude Code CLI

Install it once (already done on this laptop: `C:\Users\muham\.local\bin\claude.exe`, on your user PATH):

```powershell
irm https://claude.ai/install.ps1 | iex
```

Run `claude` in a new terminal and sign in with your Claude subscription (not an API key), then `/exit`. Check the run script sees it:

```powershell
powershell -ExecutionPolicy Bypass -File G:\Khalil\portfolio-new\agents\social\run-daily.ps1 -Preview
```

It prints today's dates, whether this week still needs its blog post, the start of the run context, the CLI path and the exact `claude -p` command. `-Preview` never calls Claude or touches git. Add `-Today 2026-12-04` to preview another day (a Friday shows the weekend files).

---

## 2. Laptop: git push and alerts

**Push without a prompt.** The task runs unattended. Test from a fresh PowerShell window:

```powershell
git -C G:\Khalil\portfolio-new push --dry-run
```

If it asks for a passphrase, start the Windows `ssh-agent` service (Services → OpenSSH Authentication Agent → Startup type: Automatic → Start) and run `ssh-add` once.

Keep the working tree clean on `main` (including untracked files): the script refuses to start otherwise.

**Failure alerts.** The laptop sends its alerts through the Worker's `POST /alert` endpoint (step 7 deploys it). Once the Worker exists, set two user environment variables (the token is the same `ALERT_TOKEN` you give the Worker):

```powershell
[Environment]::SetEnvironmentVariable('NUKT_ALERT_URL', 'https://nukt-social.YOUR-SUBDOMAIN.workers.dev/alert', 'User')
```

```powershell
[Environment]::SetEnvironmentVariable('NUKT_ALERT_TOKEN', 'PASTE_THE_ALERT_TOKEN', 'User')
```

Without them, failures only go to `agents\social\logs\` and Task Scheduler's Last Run Result. Either way, a failed run commits nothing, so nothing posts, and the Worker emails you at 08:00 ET if there is no queue file for the day.

---

## 3. Task Scheduler

**Quick way** (also removes an old `nukt-social weekly` task):

```powershell
powershell -ExecutionPolicy Bypass -File G:\Khalil\portfolio-new\agents\social\register-task.ps1
```

**Manual way (same result):** Task Scheduler → **Create Task…**

1. **General:** name `nukt-social daily`; **Run only when user is logged on**.
2. **Triggers → New:** Weekly, every 1 week on **Monday–Friday**, start **12:30:00 PM** (PKT on this laptop, about 2:30–3:30 AM US Eastern).
3. **Triggers → New:** **At log on**, your user, **Delay task for 5 minutes**. Task Scheduler cannot limit this to weekdays, so the action passes `-WeekdaysOnly` and the script exits on Saturday and Sunday; on weekdays it exits if today's run already completed.
4. **Actions → New:** Program `powershell.exe`, arguments
   `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "G:\Khalil\portfolio-new\agents\social\run-daily.ps1" -WeekdaysOnly`,
   start in `G:\Khalil\portfolio-new`.
5. **Conditions:** uncheck "only if on AC power"; check "only if any network connection is available".
6. **Settings:** ✓ Allow on demand; ✓ **Run task as soon as possible after a scheduled start is missed**; stop if it runs longer than 1 hour; do not start a new instance if already running.

Right-click → **Run** to test. Logs: `agents\social\logs\daily-<time>.log`. Last Run Result `0x0` = success or clean skip, `0x1` = failed (the log says why).

### What a run does

- **Skips** once today's queue file is committed.
- **Dates:** today; Friday also Saturday and Sunday (tip, question or checklist only, at most 1 post each).
- **Volume:** 1 post a day by default, a 2nd only for significant news (must be a news post), never more than 2, and 0 is fine.
- **Rolling 7 days:** at most 2 CTA posts, 1 project showcase, 1 blog teaser.
- **Blog:** 2–3 articles per ISO week, written by weekday runs, never on the same or back-to-back days (`blog-week.mjs`). A normal week gives Monday, Wednesday and Friday; a missed day shifts the next article by a day, which still leaves at least two. Each article is checked on its own; if it is missing, fails the validator or breaks the build, it is set aside to `agents\social\logs\blog-failed-<time>\`, the day's posts still go out, you get an alert, and the next eligible weekday run tries again.
- **Claude's tools** (no `--dangerously-skip-permissions`; anything else is refused): `WebSearch`, `WebFetch`; `Read` in `src/content/blog/` and `agents/social/`; `Write`/`Edit` in `src/content/blog/` and `agents/social/queue/`; shell only for `node agents/social/render-card.mjs`, `node agents/social/validate-queue.mjs`, `npm run build`. No git.
- **If Claude fails or hits a usage limit:** nothing is committed (nothing posts), its files are saved to `agents\social\logs\failed-<time>\` and removed, and an alert is sent.
- **Guard (script, not Claude):** only `src/content/blog/<slug>.md`, `agents/social/queue/<date>.json` and `agents/social/images/<date>-<n>.png` may change; no deletions, no commits by Claude. Otherwise the run aborts, keeps the files for inspection and alerts.
- **Times (`schedule.mjs`):** random 08:00–18:00 US Eastern (DST-aware), never a round minute, at least 20 minutes from now; Facebook and LinkedIn 30–120 minutes apart in random order; two posts 3+ hours apart per platform.
- Then validator, build, commit of only those folders, re-check of the commit, push. The push also deploys the cards (and any blog post) to the site.

Test the guard yourself: change any other file and run `powershell -ExecutionPolicy Bypass -File agents\social\run-daily.ps1 -GuardOnly`.

---

## 4. GitHub read-only token

The Worker reads queue files from the private repo.

1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.
2. Name `nukt-social-worker`, expiry up to 1 year (calendar reminder; an expired token produces a GitHub 401 alert).
3. Repository access: **Only select repositories** → `mkukhalil/Nukt`.
4. Permissions: **Contents: Read-only**. Nothing else.
5. Copy it for `GITHUB_TOKEN` in step 7.

---

## 5. Buffer: API key and channel ids

1. In Buffer, connect the **Nukt Agency Facebook Page** and the **Nukt Agency LinkedIn Page** as channels (free plan).
2. Create an API key: **Settings → API** (`https://publish.buffer.com/settings/api`) → create a key. The free plan allows one key.
3. List your channels and their ids (publishes nothing). In PowerShell, from the repo folder:

   ```powershell
   $env:BUFFER_API_KEY = 'PASTE_YOUR_KEY'
   ```

   ```powershell
   node agents/social/buffer-probe.mjs
   ```

   It prints each organization and a table of channels (`id`, `service`, `type`, `name`, `status`). Use the id of the row with service `facebook` and type Page for `BUFFER_FACEBOOK_CHANNEL_ID`, and the `linkedin` Page row for `BUFFER_LINKEDIN_CHANNEL_ID`.
4. Verify auth, fields and image handling with a **draft** (not published; delete it in Buffer afterwards):

   ```powershell
   node agents/social/buffer-probe.mjs --draft --facebook --channel FACEBOOK_CHANNEL_ID
   ```

   ```powershell
   node agents/social/buffer-probe.mjs --draft --channel LINKEDIN_CHANNEL_ID
   ```

   Each prints Buffer's response and the draft's id. The draft uses `saveToDraft: true` and `mode: addToQueue` (not `shareNow`), so even if Buffer ignored the draft flag nothing would publish immediately. It uses `https://nukt.agency/og-image.jpg` unless you pass `--image <https url>`. Check a post's status with `--status <id>`.

**How the Worker posts:** at each item's time it calls `createPost` with `mode: shareNow`, `schedulingType: automatic`, `needsApproval: false`, the text, `assets: [{ image: { url: "https://nukt.agency/social/<date>-<n>.png" } }]`, and for Facebook `metadata: { facebook: { type: post } }`. Buffer's reply only means accepted; the Worker counts a post as done only when a later tick reads status `sent`. `error`, a missing post, or no `sent` within 24 hours → one alert. Buffer rate-limit headers are written to the log.

**Images:** Buffer needs public, stable image URLs, so the site build copies `agents/social/images/*.png` to `/social/` (not in the sitemap; `X-Robots-Tag: noindex` in `public/_headers`). The Worker checks the image returns 200 before posting; if the site is still deploying it tries again next tick, and alerts if it is still missing 2 hours after the scheduled time.

---

## 6. Cloudflare email

Alerts and the Monday digest go from `alerts@nukt.agency` to your own address through Cloudflare Email Service (Email Sending is in beta). On Workers Free it can send only to **verified destination addresses**, which is all we need.

1. **Onboard the domain for sending:** Cloudflare dashboard → **Compute → Email Service → Email Sending → Onboard Domain** → `nukt.agency` → Done. Cloudflare adds the records it needs (a `cf-bounce` MX, SPF, DKIM, and a DMARC record on `_dmarc` if you have none; its default is `p=reject`, fine if Cloudflare is the only service sending as nukt.agency). Allow 5–15 minutes.
2. **Verify your address:** **Compute → Email Service → Email Routing → Destination Addresses** → add the address you want alerts at → click the link in the verification email.
3. The Worker's binding is already in `wrangler.toml`:

   ```toml
   [[send_email]]
   name = "EMAIL"
   allowed_sender_addresses = ["alerts@nukt.agency"]
   ```

   The recipient is the `ALERT_EMAIL` secret (kept out of the repo). The Worker sends with `env.EMAIL.send({ from, to, subject, html, text })`.

Note: sends from a Worker can show as "dropped" in the Email Routing summary even when delivered; check Email Sending's metrics instead.

---

## 7. Cloudflare Worker: KV, secrets, deploy

From `G:\Khalil\portfolio-new\agents\social\worker`:

```powershell
cd G:\Khalil\portfolio-new\agents\social\worker
```

```powershell
npm install
```

```powershell
npx wrangler login
```

**KV namespace:**

```powershell
npx wrangler kv namespace create SOCIAL_KV
```

Paste the printed `id` into `wrangler.toml` (replace `REPLACE_WITH_KV_NAMESPACE_ID`).

**Secrets** (wrangler asks for each value; nothing is written to disk or git):

| Secret | Value |
| --- | --- |
| `GITHUB_TOKEN` | step 4 |
| `BUFFER_API_KEY` | step 5 |
| `BUFFER_FACEBOOK_CHANNEL_ID` | step 5 (facebook Page row) |
| `BUFFER_LINKEDIN_CHANNEL_ID` | step 5 (linkedin Page row) |
| `ALERT_EMAIL` | your verified destination address (step 6) |
| `ALERT_TOKEN` | a long random string (below); also goes in `NUKT_ALERT_TOKEN` on the laptop |

```powershell
npx wrangler secret put GITHUB_TOKEN
```

```powershell
npx wrangler secret put BUFFER_API_KEY
```

```powershell
npx wrangler secret put BUFFER_FACEBOOK_CHANNEL_ID
```

```powershell
npx wrangler secret put BUFFER_LINKEDIN_CHANNEL_ID
```

```powershell
npx wrangler secret put ALERT_EMAIL
```

```powershell
npx wrangler secret put ALERT_TOKEN
```

A random token:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
```

Non-secret settings are in `[vars]` in `wrangler.toml`: `GITHUB_REPO`, `GITHUB_BRANCH`, `SITE_URL` (`https://nukt.agency`), `ALERT_FROM` (`alerts@nukt.agency`).

**Deploy** (when you are ready; this alone posts nothing, because the kill switch is off):

```powershell
npx wrangler deploy
```

It prints `https://nukt-social.<subdomain>.workers.dev`. Use `<that URL>/alert` for `NUKT_ALERT_URL` (step 2). Check it is up:

```powershell
Invoke-RestMethod https://nukt-social.YOUR-SUBDOMAIN.workers.dev/health
```

Test the alert path end to end (sends you one email):

```powershell
Invoke-RestMethod -Method Post -Uri ([Environment]::GetEnvironmentVariable('NUKT_ALERT_URL','User')) -ContentType 'application/json' -Headers @{ Authorization = "Bearer $([Environment]::GetEnvironmentVariable('NUKT_ALERT_TOKEN','User'))" } -Body '{"subject":"Test alert","text":"Hello from the laptop."}'
```

---

## 8. Switching on

Nothing posts until the kill switch is `true`:

```powershell
npx wrangler kv key put enabled true --binding SOCIAL_KV --remote
```

From the first post that falls due, the next 3 calendar days (US Eastern) are a **dry run**: the Worker records and logs exactly what it would post (visible in the Monday digest and `npx wrangler tail`) but calls nothing outside Cloudflare, not even the image check or Buffer. Day 4 goes live by itself. A post goes out within 15 minutes of its scheduled time.

Watch it:

```powershell
npx wrangler tail
```

---

## 9. Testing locally

All offline; nothing is posted or emailed.

**Worker** (real Worker code, mocked GitHub, site images, Buffer and email binding):

```powershell
node G:\Khalil\portfolio-new\agents\social\worker\test\local-test.mjs
```

Covers: success per platform (createPost fields, confirmation on a later tick, rate-limit info logged); each platform at the first tick after its time; no duplicates across every 15-minute tick, even while Buffer stays `sending`; Buffer rejecting a post, auth errors and rate limits (one alert each, no retry); status `error`, missing post and no `sent` within 24 hours (one alert each); image not live yet (retried, then posted) and still missing after 2 hours (one alert, never posted); dry run calls nothing; kill switch (and confirmations continuing while paused); 0-post days and missing day files; the Monday digest by email binding; `POST /alert` auth and validation.

**Scheduler, DST and validator:**

```powershell
node G:\Khalil\portfolio-new\agents\social\test\daily-test.mjs
```

**Full daily run with a fake Claude** (throwaway worktree pushing to a local test remote, never GitHub; tests the committed code):

```powershell
powershell -ExecutionPolicy Bypass -File G:\Khalil\portfolio-new\agents\social\test\run-daily-e2e.ps1
```

Covers a missed Monday (blog on Tuesday), no second blog that week, a failing blog with the posts still going out, the blog retry, a usage limit (nothing committed) and the same-day skip.

**With wrangler dev:** create `agents/social/worker/.dev.vars` (git-ignored) with the secrets, set `enabled` and `force_dry_run` in local KV, run `npx wrangler dev --test-scheduled`, and trigger `http://localhost:8787/__scheduled?cron=*/15+*+*+*+*`. With `force_dry_run` it reads today's real queue file and logs what is due without calling Buffer. Local email is simulated (logged, not sent) unless you add `remote = true` to the binding.

---

## 10. How to pause, skip or fix things

| I want to… | Do this |
| --- | --- |
| Stop all posting now | `npx wrangler kv key put enabled false --binding SOCIAL_KV --remote` (or dashboard → KV → SOCIAL_KV → `enabled`). Posts already sent to Buffer are still confirmed. |
| Resume posting | same command with `true` |
| Keep running but post nothing | `npx wrangler kv key put force_dry_run true --binding SOCIAL_KV --remote`; delete the key to go live again |
| Restart the 3-day dry run | `npx wrangler kv key delete first_run --binding SOCIAL_KV --remote` |
| Stop generating content | Task Scheduler → `nukt-social daily` → **Disable** |
| Skip one post | Remove it from `posts` in `agents/social/queue/<date>.json` (or `"posts": []`), commit and push before its time |
| Change a post's time | Edit its `schedule` (UTC ISO) in the day file and push |
| Redo today's posts | Before the first scheduled time: delete today's day file and images, push, then run the task |
| Add a blog article now (if one is due) | `powershell -ExecutionPolicy Bypass -File agents\social\run-daily.ps1 -BlogOnly` (same guard, validator and build; writes no social posts) |
| See today's times | `agents/social/queue/<date>.json` → each post's `scheduleEastern` |
| Retry a failed platform | The Worker never retries. Post it by hand, or delete KV key `item:<post id>:<platform>` (only if you are sure it did not post) |
| See what happened | Monday digest, `npx wrangler tail`, KV keys `log:<date>`, `item:<post id>:<platform>`, `pending` |
| Rotate the alert token | `npx wrangler secret put ALERT_TOKEN` and update `NUKT_ALERT_TOKEN` on the laptop |

### Free-tier limits

| Service | Free tier | nukt-social use |
| --- | --- | --- |
| Buffer | 150 API requests / 15 min, 600 / day, 1,000 per channel / 30 days | 2–4 creates + a few status checks a day |
| Cloudflare Workers | 100,000 requests/day | 96 cron ticks + alerts |
| Workers KV | 100,000 reads, 1,000 writes/day | a few hundred reads, under 30 writes a day |
| Cloudflare Email Service | free to verified destination addresses | 1 digest a week + alerts |
| GitHub API | 5,000 requests/hour per token | about 100 a day |
| Claude Code | your Claude plan | 1 run per weekday |
