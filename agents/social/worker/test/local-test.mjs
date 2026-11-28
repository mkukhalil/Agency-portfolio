/**
 * Local end-to-end test of the Worker with a sample queue. Runs the real
 * Worker code in Node with in-memory KV and mocked GitHub, site images,
 * Buffer GraphQL and the Cloudflare email binding. Nothing is posted.
 *
 *   node agents/social/worker/test/local-test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { runTick } from '../src/index.js';
import { easternToUtc, formatEastern } from '../src/time.js';
import { scheduleDay, seededRandom } from '../../schedule.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const samplePost = (kind, date, index, type) => ({
  ...JSON.parse(String(fixture(`queue/sample-${kind}.json`))),
  id: `${date}-${index}`,
  image: `agents/social/images/${date}-${index}.png`,
  ...(type && { type }),
});
const day = (date, posts, seed = 1) =>
  scheduleDay({ date, posts }, { now: Date.parse(`${date}T00:00:00Z`) - 86_400_000, random: seededRandom(seed) }).day;

// ---- Mocks ------------------------------------------------------------------

let queue = {};
let calls;
let behaviour;

const resetMocks = () => {
  queue = {};
  calls = { creates: [], statusChecks: [], images: [], github: 0, email: [] };
  behaviour = {
    imageLive: () => true,
    create: () => 'ok', // 'ok' | 'mutationError' | 'unauthorized' | 'rateLimit'
    status: () => 'sent', // a PostStatus value, or 'missing'
  };
};

const gql = (data, init = {}) =>
  new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', RateLimit: '"150-in-15min";r=140;t=600', ...(init.headers ?? {}) },
  });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);

  if (url.hostname === 'api.github.com') {
    calls.github += 1;
    const date = url.pathname.match(/agents\/social\/queue\/(.+)\.json$/)?.[1];
    return date && queue[date] ? Response.json(queue[date]) : new Response('', { status: 404 });
  }

  if (url.hostname === 'nukt.agency' && url.pathname.startsWith('/social/')) {
    calls.images.push(url.pathname);
    assert.equal(init.method, 'HEAD');
    return new Response(null, { status: behaviour.imageLive(url.pathname) ? 200 : 404 });
  }

  if (url.hostname === 'api.buffer.com') {
    assert.equal(init.headers.Authorization, 'Bearer test-buffer-key');
    const { query, variables } = JSON.parse(init.body);

    if (query.includes('createPost')) {
      const input = variables.input;
      calls.creates.push(input);
      const mode = behaviour.create(input);
      if (mode === 'mutationError') return gql({ data: { createPost: { __typename: 'InvalidInputError', message: 'Failed to create post: Failed to fetch image dimensions: Not Found' } } });
      if (mode === 'unauthorized') return gql({ errors: [{ message: 'Invalid API key', extensions: { code: 'UNAUTHORIZED' } }] });
      if (mode === 'rateLimit') return gql({ errors: [{ message: 'Too many requests', extensions: { code: 'RATE_LIMIT_EXCEEDED', window: '15m' } }] }, { status: 429, headers: { 'Retry-After': '120' } });
      const id = `buf_${calls.creates.length}`;
      return gql({ data: { createPost: { __typename: 'PostActionSuccess', post: { id, status: 'sending' } } } });
    }

    if (query.includes('post(input')) {
      const id = variables.input.id;
      calls.statusChecks.push(id);
      const status = behaviour.status(id);
      if (status === 'missing') return gql({ errors: [{ message: 'Post not found', extensions: { code: 'NOT_FOUND' } }] });
      return gql({ data: { post: { id, status, error: status === 'error' ? { message: 'Facebook rejected the image' } : null } } });
    }
  }

  throw new Error(`Unexpected fetch ${url}`);
};

class MemoryKV {
  store = new Map();
  async get(key, type) {
    const value = this.store.get(key);
    if (value === undefined) return null;
    return type === 'json' ? JSON.parse(value) : value;
  }
  async put(key, value) {
    this.store.set(key, String(value));
  }
  async delete(key) {
    this.store.delete(key);
  }
}

const baseEnv = {
  GITHUB_REPO: 'owner/repo',
  GITHUB_TOKEN: 'test-github-token',
  BUFFER_API_KEY: 'test-buffer-key',
  BUFFER_FACEBOOK_CHANNEL_ID: 'chan_fb',
  BUFFER_LINKEDIN_CHANNEL_ID: 'chan_li',
  SITE_URL: 'https://nukt.agency',
  ALERT_FROM: 'alerts@nukt.agency',
  ALERT_EMAIL: 'owner@example.com',
  ALERT_TOKEN: 'test-alert-token',
};

const freshEnv = async ({ live = true, enabled = true } = {}) => {
  const kv = new MemoryKV();
  if (enabled) await kv.put('enabled', 'true');
  if (live) await kv.put('first_run', '2026-01-01');
  return { ...baseEnv, SOCIAL_KV: kv, EMAIL: { send: async (message) => calls.email.push(message) } };
};

const alerts = () => calls.email.filter((email) => /problem/.test(email.subject));

/** Every 15-minute tick from `fromMinute` on `date` (Eastern) for `minutes` minutes. */
async function runTicks(env, date, { fromMinute = 0, minutes = 24 * 60 } = {}) {
  for (let minute = fromMinute; minute < fromMinute + minutes; minute += 15) {
    await runTick(env, easternToUtc(date, 0) + minute * 60_000);
  }
}

// ---- Tests ------------------------------------------------------------------

const steps = [];
const step = (name, fn) => steps.push([name, fn]);

step('success per platform: one shareNow createPost each, confirmed on a later tick', async () => {
  const env = await freshEnv();
  const file = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  queue['2026-12-03'] = file;
  await runTicks(env, '2026-12-03');

  assert.equal(calls.creates.length, 2, 'one createPost per platform');
  const fb = calls.creates.find((input) => input.channelId === 'chan_fb');
  const li = calls.creates.find((input) => input.channelId === 'chan_li');
  for (const input of [fb, li]) {
    assert.equal(input.mode, 'shareNow');
    assert.equal(input.schedulingType, 'automatic');
    assert.equal(input.needsApproval, false);
    assert.deepEqual(input.assets, [{ image: { url: 'https://nukt.agency/social/2026-12-03-1.png' } }]);
  }
  assert.deepEqual(fb.metadata, { facebook: { type: 'post' } });
  assert.equal(li.metadata, undefined);
  assert.match(fb.text, /utm_source=facebook&utm_medium=social&utm_campaign=2026-12-03/);
  assert.match(li.text, /utm_source=linkedin/);

  for (const platform of ['facebook', 'linkedin']) {
    const record = await env.SOCIAL_KV.get(`item:2026-12-03-1:${platform}`, 'json');
    assert.equal(record.status, 'posted', `${platform} confirmed as sent`);
  }
  assert.deepEqual(await env.SOCIAL_KV.get('pending', 'json'), []);
  assert.equal(alerts().length, 0);
  const log = await env.SOCIAL_KV.get('log:2026-12-03', 'json');
  assert.ok(log.some((event) => event.status === 'submitted' && /rate limit "150-in-15min";r=140/.test(event.detail)), 'rate-limit info logged');
});

step('each platform is sent at the first tick after its own scheduled time', async () => {
  const env = await freshEnv();
  const file = day('2026-12-04', [samplePost('cta', '2026-12-04', 1), samplePost('tip', '2026-12-04', 2, 'news')], 11);
  queue['2026-12-04'] = file;
  const sentAt = [];
  for (let minute = 0; minute < 24 * 60; minute += 15) {
    const now = easternToUtc('2026-12-04', 0) + minute * 60_000;
    const before = calls.creates.length;
    await runTick(env, now);
    for (const input of calls.creates.slice(before)) sentAt.push({ channelId: input.channelId, now });
  }
  assert.equal(sentAt.length, 4);
  for (const post of file.posts) {
    for (const [platform, channel] of [['facebook', 'chan_fb'], ['linkedin', 'chan_li']]) {
      const due = Date.parse(post.schedule[platform]);
      const tick = Math.ceil(due / 900_000) * 900_000;
      assert.ok(sentAt.some((entry) => entry.channelId === channel && entry.now === tick), `${post.id} ${platform} at ${formatEastern(due)}`);
    }
  }
});

step('no duplicates: re-running every tick of the day again sends nothing', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  await runTicks(env, '2026-12-03');
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.length, 2);
});

step('no duplicates even if Buffer stays "sending" for hours', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.status = () => 'sending';
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.length, 2);
  assert.ok(calls.statusChecks.length > 4, 'keeps checking status');
});

step('Buffer rejects the post (MutationError) -> one alert, never retried', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.create = (input) => (input.channelId === 'chan_fb' ? 'mutationError' : 'ok');
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.filter((input) => input.channelId === 'chan_fb').length, 1, 'Facebook attempted once');
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].html, /Failed to fetch image dimensions/);
  assert.equal((await env.SOCIAL_KV.get('item:2026-12-03-1:facebook', 'json')).status, 'failed');
  assert.equal((await env.SOCIAL_KV.get('item:2026-12-03-1:linkedin', 'json')).status, 'posted');
});

step('Buffer auth error or rate limit -> one alert per failure, logged with rate-limit info', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.create = (input) => (input.channelId === 'chan_fb' ? 'unauthorized' : 'rateLimit');
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.length, 2);
  const html = alerts().map((email) => email.html).join(' ');
  assert.match(html, /UNAUTHORIZED/);
  assert.match(html, /rate limit exceeded; retry after 120s/);
});

step('Buffer reports status "error" later -> one alert with Buffer\'s reason', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.status = (id) => (id === 'buf_1' ? 'error' : 'sent');
  await runTicks(env, '2026-12-03');
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].html, /Buffer failed to publish: Facebook rejected the image/);
});

step('post missing in Buffer -> one alert', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.status = (id) => (id === 'buf_2' ? 'missing' : 'sent');
  await runTicks(env, '2026-12-03');
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].html, /Buffer has no post buf_2/);
});

step('not sent within 24 hours -> one alert, then checking stops', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.status = (id) => (id === 'buf_1' ? 'sending' : 'sent');
  for (const date of ['2026-12-04', '2026-12-05']) queue[date] = { date, posts: [] };
  await runTicks(env, '2026-12-03');
  await runTicks(env, '2026-12-04');
  const checksAfter = calls.statusChecks.length;
  await runTicks(env, '2026-12-05', { minutes: 120 });
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].html, /has not sent post buf_1 within 24 hours/);
  assert.equal(calls.statusChecks.length, checksAfter, 'no more status checks after giving up');
});

step('image not live yet: retried each tick, posted once the deploy finishes', async () => {
  const env = await freshEnv();
  const file = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  queue['2026-12-03'] = file;
  const firstDue = Math.min(...['facebook', 'linkedin'].map((p) => Date.parse(file.posts[0].schedule[p])));
  let live = false;
  behaviour.imageLive = () => live;
  for (let now = firstDue - (firstDue % 900_000) + 900_000, i = 0; i < 4; now += 900_000, i += 1) await runTick(env, now);
  assert.equal(calls.creates.length, 0, 'nothing sent while the image 404s');
  assert.ok(calls.images.length >= 4, 'image checked on every tick');
  live = true;
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.length, 2);
  assert.equal(alerts().length, 0);
});

step('image still missing 2 hours after its time -> one alert, never posted', async () => {
  const env = await freshEnv();
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  behaviour.imageLive = () => false;
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.length, 0);
  assert.ok(alerts().length >= 1 && alerts().length <= 2, 'one alert per platform at most');
  assert.match(alerts()[0].html, /still not live 2 hours after the scheduled time/);
  const imageChecks = calls.images.length;
  await runTicks(env, '2026-12-03');
  assert.equal(calls.images.length, imageChecks, 'stops checking once failed');
});

step('dry run sends nothing: no image check, no Buffer call', async () => {
  const env = await freshEnv({ live: false });
  for (const [index, date] of ['2026-12-07', '2026-12-08', '2026-12-09'].entries()) {
    queue[date] = day(date, [samplePost('tip', date, 1)], 20 + index);
    await runTicks(env, date);
  }
  assert.equal(calls.creates.length + calls.statusChecks.length + calls.images.length, 0);
  const log = await env.SOCIAL_KV.get('log:2026-12-08', 'json');
  assert.deepEqual(log.filter((event) => event.platform).map((event) => event.status), ['dry-run', 'dry-run']);
  queue['2026-12-10'] = day('2026-12-10', [samplePost('tip', '2026-12-10', 1)], 30);
  await runTicks(env, '2026-12-10');
  assert.equal(calls.creates.length, 2, 'day 4 goes live');
});

step('kill switch: nothing sent while "enabled" is not "true"', async () => {
  const env = await freshEnv({ enabled: false });
  queue['2026-12-03'] = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  await runTicks(env, '2026-12-03');
  assert.equal(calls.creates.length + calls.images.length, 0);
});

step('kill switch on mid-flight: already-submitted posts are still confirmed', async () => {
  const env = await freshEnv();
  const file = day('2026-12-03', [samplePost('tip', '2026-12-03', 1)], 7);
  queue['2026-12-03'] = file;
  behaviour.status = () => 'sending';
  const lastDue = Math.max(...['facebook', 'linkedin'].map((p) => Date.parse(file.posts[0].schedule[p])));
  await runTick(env, Math.ceil(lastDue / 900_000) * 900_000);
  await env.SOCIAL_KV.put('enabled', 'false');
  behaviour.status = () => 'sent';
  await runTick(env, Math.ceil(lastDue / 900_000) * 900_000 + 900_000);
  assert.equal((await env.SOCIAL_KV.get('item:2026-12-03-1:linkedin', 'json')).status, 'posted');
});

step('day with 0 posts and missing day file', async () => {
  const env = await freshEnv();
  queue['2026-12-02'] = { date: '2026-12-02', note: 'quiet day', posts: [] };
  await runTicks(env, '2026-12-02');
  await runTicks(env, '2026-12-05');
  assert.equal(calls.creates.length, 0);
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].html, /No queue file for 2026-12-05/);
});

step('Monday digest by email binding: once, from alerts@nukt.agency, with scheduled times', async () => {
  const env = await freshEnv();
  queue['2026-12-07'] = day('2026-12-07', [samplePost('tip', '2026-12-07', 1)], 3);
  await runTicks(env, '2026-12-07');
  const digests = calls.email.filter((email) => /Weekly digest 2026-12-07/.test(email.subject));
  assert.equal(digests.length, 1);
  assert.equal(digests[0].from, 'alerts@nukt.agency');
  assert.equal(digests[0].to, 'owner@example.com');
  assert.ok(digests[0].text.length > 0, 'plain-text part included');
  const post = queue['2026-12-07'].posts[0];
  assert.ok(digests[0].html.includes(formatEastern(Date.parse(post.schedule.facebook))));
  assert.ok(digests[0].html.includes(formatEastern(Date.parse(post.schedule.linkedin))));
});

step('POST /alert: valid token emails the alert; bad token, GET or bad body are refused', async () => {
  const env = await freshEnv();
  const send = (init) => worker.fetch(new Request('https://nukt-social.example.workers.dev/alert', init), env);
  const body = JSON.stringify({ subject: 'Daily run failed', text: 'Claude hit a usage limit.' });

  const ok = await send({ method: 'POST', headers: { Authorization: 'Bearer test-alert-token' }, body });
  assert.equal(ok.status, 200);
  assert.equal(calls.email.length, 1);
  assert.equal(calls.email[0].subject, '[nukt-social] Daily run failed');
  assert.match(calls.email[0].text, /usage limit/);

  assert.equal((await send({ method: 'POST', headers: { Authorization: 'Bearer wrong' }, body })).status, 401);
  assert.equal((await send({ method: 'POST', body })).status, 401);
  assert.equal((await send({ method: 'GET' })).status, 405);
  assert.equal((await send({ method: 'POST', headers: { Authorization: 'Bearer test-alert-token' }, body: '{"subject":""}' })).status, 400);
  assert.equal(calls.email.length, 1, 'only the valid request sent email');
});

let failed = 0;
console.log = ((log) => (...parts) => {
  const first = String(parts[0]);
  if (first.startsWith('{"date"') || first.startsWith('{"buffer"')) return;
  log(...parts);
})(console.log);
for (const [name, fn] of steps) {
  resetMocks();
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${name}\n    ${error.message}`);
  }
}
console.log(failed ? `\n${failed} failed` : `\nAll ${steps.length} Worker checks passed`);
process.exit(failed ? 1 : 0);
