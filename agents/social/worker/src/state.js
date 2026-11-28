import { addDays } from './time.js';

const LOG_TTL_SECONDS = 60 * 86_400;
export const DRY_RUN_DAYS = 3;

/** Kill switch: posting runs only while KV "enabled" is exactly "true". */
export const isEnabled = async (kv) => (await kv.get('enabled')) === 'true';

/**
 * The first enabled tick starts the clock; the first DRY_RUN_DAYS Eastern
 * calendar days only log what would be posted. "force_dry_run" = "true" keeps it dry.
 */
export async function isDryRun(kv, date) {
  if ((await kv.get('force_dry_run')) === 'true') return true;

  let firstRun = await kv.get('first_run');
  if (!firstRun) {
    firstRun = date;
    await kv.put('first_run', date);
  }
  return date < addDays(firstRun, DRY_RUN_DAYS);
}

/**
 * One record per post and platform. It is written before the platform call
 * ("claimed"), so even a crash mid-request can never lead to a second post.
 */
const itemKey = (postId, platform) => `item:${postId}:${platform}`;

export const getItem = (kv, postId, platform) => kv.get(itemKey(postId, platform), 'json');

export const setItem = (kv, postId, platform, record) => kv.put(itemKey(postId, platform), JSON.stringify(record));

/** Sets a once-per-key flag; returns false if it was already set. */
export async function once(kv, key) {
  if (await kv.get(key)) return false;
  await kv.put(key, '1', { expirationTtl: LOG_TTL_SECONDS });
  return true;
}

export const getLog = async (kv, date) => (await kv.get(`log:${date}`, 'json')) ?? [];

export async function appendLog(kv, date, events) {
  if (!events.length) return;
  const existing = await getLog(kv, date);
  await kv.put(`log:${date}`, JSON.stringify([...existing, ...events]), { expirationTtl: LOG_TTL_SECONDS });
}

/**
 * Posts Buffer has accepted but not yet confirmed as sent:
 * [{ postId, platform, bufferId, submittedAt, date }]. Checked on every tick.
 */
export const getPending = async (kv) => (await kv.get('pending', 'json')) ?? [];

export const setPending = (kv, pending) => kv.put('pending', JSON.stringify(pending));
