/**
 * nukt-social poster.
 *
 * Cron every 15 minutes:
 * 1. Confirms posts Buffer has accepted: "sent" → posted; "error", missing,
 *    or not sent within 24 hours → one alert.
 * 2. Reads today's queue file (US Eastern date) from GitHub and, for every
 *    post/platform whose time has passed and that has no record yet, checks
 *    its card image is live on the site, writes a KV record, then asks Buffer
 *    to publish it immediately (shareNow).
 *
 * KV keeps one record per post and platform (written before sending, so
 * nothing is ever posted twice), the pending confirmations, the kill switch
 * ("enabled"), and daily logs for the Monday digest. POST /alert lets the
 * laptop's daily run send its failure alerts through the same email binding.
 */
import { getPostStatus } from './buffer.js';
import { sendAlert, sendDigest, sendEmail } from './email.js';
import { getQueueDay } from './github.js';
import { imageUrlFor, senders, textFor } from './platforms.js';
import { appendLog, getItem, getPending, isDryRun, isEnabled, once, setItem, setPending } from './state.js';
import { POST_WINDOW, easternParts, weekdayOf } from './time.js';
import { PLATFORMS, escapeHtml, hmac } from './util.js';

const HOUR = 3_600_000;
const IMAGE_WAIT_MS = 2 * HOUR; // site deploy must publish the card within this
const CONFIRM_WITHIN_MS = 24 * HOUR; // Buffer must report "sent" within this

/** Collects log events per Eastern date and alert lines for this tick. */
function tickRecorder() {
  const byDate = new Map();
  const problems = [];
  return {
    problems,
    log(date, event) {
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(event);
    },
    async flush(kv) {
      for (const [date, events] of byDate) await appendLog(kv, date, events);
      return [...byDate.values()].flat();
    },
  };
}

/** The card must be live on the site (deploy finished) before Buffer fetches it. */
async function imageIsLive(url) {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    return response.status === 200;
  } catch {
    return false;
  }
}

async function confirmPending(env, kv, now, rec) {
  const pending = await getPending(kv);
  if (!pending.length) return;

  const keep = [];
  for (const item of pending) {
    const base = { at: now, post: item.postId, platform: item.platform };
    let result;
    try {
      result = await getPostStatus(env, item.bufferId);
    } catch (error) {
      keep.push(item);
      if (await once(kv, `confirm-error:${easternParts(now).date}:${error.message.slice(0, 60)}`)) {
        rec.log(item.date, { ...base, status: 'error', detail: `Could not check Buffer status: ${error.message}` });
        rec.problems.push(`Could not check Buffer status for ${item.postId} ${item.platform}: ${error.message}`);
      }
      continue;
    }

    const fail = async (detail) => {
      await setItem(kv, item.postId, item.platform, { status: 'failed', at: now, bufferId: item.bufferId, error: detail });
      rec.log(item.date, { ...base, status: 'failed', detail });
      rec.problems.push(`${item.postId} ${item.platform}: ${detail}`);
    };

    if (!result) await fail(`Buffer has no post ${item.bufferId}`);
    else if (result.status === 'sent') {
      await setItem(kv, item.postId, item.platform, { status: 'posted', at: now, bufferId: item.bufferId });
      rec.log(item.date, { ...base, status: 'posted', detail: `Buffer post ${item.bufferId} sent` });
    } else if (result.status === 'error') await fail(`Buffer failed to publish: ${result.error ?? 'no reason given'}`);
    else if (now - item.submittedAt > CONFIRM_WITHIN_MS) await fail(`Buffer has not sent post ${item.bufferId} within 24 hours (status ${result.status})`);
    else keep.push(item);
  }

  if (keep.length !== pending.length) await setPending(kv, keep);
}

async function publishDue(env, kv, day, now, rec) {
  const due = day.posts.flatMap((post) =>
    PLATFORMS.map((platform) => ({ post, platform, at: Date.parse(post.schedule[platform]) })).filter((item) => item.at <= now),
  );
  if (!due.length) return;

  const dryRun = await isDryRun(kv, day.date);
  const submitted = [];

  for (const { post, platform, at } of due) {
    if (await getItem(kv, post.id, platform)) continue;
    const base = { at: now, post: post.id, platform };

    // Dry run calls nothing outside KV: no image check, no Buffer.
    if (dryRun) {
      await setItem(kv, post.id, platform, { status: 'dry-run', at: now });
      rec.log(day.date, { ...base, status: 'dry-run', detail: textFor(post, platform, day.date) });
      continue;
    }

    const imageUrl = imageUrlFor(env, post);
    if (!(await imageIsLive(imageUrl))) {
      if (now - at < IMAGE_WAIT_MS) continue; // site still deploying: try again next tick
      const detail = `Card image ${imageUrl} still not live 2 hours after the scheduled time; not posted`;
      await setItem(kv, post.id, platform, { status: 'failed', at: now, error: detail });
      rec.log(day.date, { ...base, status: 'failed', detail });
      rec.problems.push(`${post.id} ${platform}: ${detail}`);
      continue;
    }

    // Record first: even if the request below dies half-way, this item is never sent again.
    await setItem(kv, post.id, platform, { status: 'claimed', at: now });
    try {
      const result = await senders[platform](env, post, { date: day.date });
      const rateLimit = result.rateLimit ? ` (rate limit ${result.rateLimit})` : '';
      await setItem(kv, post.id, platform, { status: 'submitted', at: now, bufferId: result.id });
      submitted.push({ postId: post.id, platform, bufferId: result.id, submittedAt: now, date: day.date });
      rec.log(day.date, { ...base, status: 'submitted', detail: `Buffer post ${result.id}, status ${result.status}${rateLimit}` });
    } catch (error) {
      const rateLimit = error.rateLimit ? ` (rate limit ${error.rateLimit})` : '';
      await setItem(kv, post.id, platform, { status: 'failed', at: now, error: error.message });
      rec.log(day.date, { ...base, status: 'failed', detail: `${error.message}${rateLimit}` });
      rec.problems.push(`${post.id} ${platform}: ${error.message}`);
    }
  }

  if (submitted.length) await setPending(kv, [...(await getPending(kv)), ...submitted]);
}

export async function runTick(env, now = Date.now()) {
  const kv = env.SOCIAL_KV;
  const { date, minutes } = easternParts(now);
  const inWindow = minutes >= POST_WINDOW.start;
  const rec = tickRecorder();

  try {
    // Read-only status checks keep running even while paused.
    await confirmPending(env, kv, now, rec);

    if (!(await isEnabled(kv))) {
      if (await once(kv, `paused:${date}`)) rec.log(date, { at: now, status: 'paused', detail: 'KV "enabled" is not "true"' });
    } else {
      const day = await getQueueDay(env, date);
      if (!day) {
        if (inWindow && (await once(kv, `missing:${date}`))) {
          rec.log(date, { at: now, status: 'missing', detail: `No queue file for ${date} at 08:00 ET` });
          rec.problems.push(`No queue file for ${date} at 08:00 ET: the daily run failed or has not run, so nothing is posting. If a run completes later today, its posts still go out at their scheduled times.`);
        }
      } else if (!day.posts.length) {
        if (await once(kv, `empty:${date}`)) rec.log(date, { at: now, status: 'no posts', detail: day.note ?? 'Nothing worth posting today' });
      } else {
        await publishDue(env, kv, day, now, rec);
      }
    }
  } catch (error) {
    // Errors repeat every tick (e.g. an expired token); alert once per message per day.
    rec.log(date, { at: now, status: 'error', detail: error.message });
    if (await once(kv, `error:${date}:${error.message.slice(0, 80)}`)) rec.problems.push(error.message);
  }

  const events = await rec.flush(kv);
  if (rec.problems.length) await sendAlert(env, date, rec.problems).catch((error) => console.error('alert failed', error));

  if (weekdayOf(date) === 1 && inWindow && (await once(kv, `digest:${date}`))) {
    await sendDigest(env, kv, date).catch((error) => console.error('digest failed', error));
  }

  if (events.length) console.log(JSON.stringify({ date, events }));
  return { date, events, problems: rec.problems };
}

const json = (body, status = 200) => Response.json(body, { status });

/** Constant-time comparison: compare HMACs of both values instead of the values. */
const sameToken = async (a, b) => (await hmac('alert-token', a)) === (await hmac('alert-token', b));

/** POST /alert — the laptop's failure alerts, authenticated with ALERT_TOKEN. */
async function handleAlert(request, env) {
  if (request.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405);

  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!env.ALERT_TOKEN || !token || !(await sameToken(token, env.ALERT_TOKEN))) return json({ ok: false, error: 'unauthorized' }, 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'invalid JSON' }, 400);
  }
  const { subject, text } = body ?? {};
  if (typeof subject !== 'string' || typeof text !== 'string' || !subject.trim() || subject.length > 200 || text.length > 20_000) {
    return json({ ok: false, error: 'subject (≤200 chars) and text (≤20,000 chars) are required' }, 400);
  }

  try {
    await sendEmail(env, `[nukt-social] ${subject}`, `<pre style="white-space:pre-wrap">${escapeHtml(text)}</pre>`);
  } catch (error) {
    return json({ ok: false, error: `email failed: ${error.message}` }, 502);
  }
  return json({ ok: true });
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runTick(env, controller.scheduledTime));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return new Response('ok');
    if (url.pathname === '/alert') return handleAlert(request, env);
    return new Response('Not found', { status: 404 });
  },
};
