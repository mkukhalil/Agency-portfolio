/**
 * Deterministic guardrails for daily social content. The run script runs this
 * after scheduling and before committing; anything failing blocks the push.
 *
 *   node agents/social/validate-queue.mjs --dates 2026-12-04,2026-12-05 [--root <dir>]
 *   node agents/social/validate-queue.mjs --blog <slug> --blog-date 2026-12-08
 *
 * --dates checks each day file, its posts and schedule, and the rolling 7-day
 * mix (read from every queue file in the window). --blog checks a new blog
 * post: dated --blog-date, at most 3 per ISO week, never on the same or
 * back-to-back days as another article, and the content rules.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { POST_WINDOW, addDays, easternParts, isoWeek, weekdayOf } from './worker/src/time.js';
import { RULES } from './schedule.mjs';
import { BLOG_CADENCE, blogsInWeek, blogsTooClose } from './blog-week.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const ROOT = resolve(option('--root') ?? join(dirname(fileURLToPath(import.meta.url)), '../..'));
const QUEUE = join(ROOT, 'agents/social/queue');
const BLOG = join(ROOT, 'src/content/blog');

const TYPES = ['tip', 'checklist', 'myth', 'explainer', 'news', 'question', 'showcase', 'behind-the-scenes', 'blog'];
const AUDIENCES = ['business', 'tech', 'everyone'];
const AUDIENCE_TARGETS = { business: 0.5, tech: 0.3, everyone: 0.2 }; // share of posts in any rolling 7 days, ±1 post
const HASHTAG_LIMITS = { linkedin: [3, 5], facebook: [1, 3] };
const HOOK_MAX = 120; // first line, visible before "see more"
const WEEKEND_TYPES = ['tip', 'question', 'checklist'];
const BANNED = ['seamless', 'cutting-edge', 'cutting edge', 'elevate', 'unlock', 'game-changer', 'game changer', 'delve', 'revolutionize', "in today's fast-paced", 'supercharge'];
const BAIT = [/comment\s+["“']?(yes|below|if|a\b)/i, /tag\s+(a|your)\s+friend/i, /\b(like|share)\s+if\b/i, /type\s+["“']?\w+["”']?\s+(below|in the comments)/i, /\bsmash\b/i];
const CTA_URL = 'https://nukt.agency/services/seo-aeo';
const ROLLING_LIMITS = { cta: 2, showcase: 1, blog: 1 }; // per rolling 7 days
const MAX_POSTS_PER_DAY = 2;
const LINKEDIN_MAX = 1200;
const FACEBOOK_MAX = 700;
const UTM_ALLOWANCE = 70; // the Worker appends ?utm_source=…&utm_medium=social&utm_campaign=YYYY-MM-DD

const HASHTAGS = JSON.parse(readFileSync(join(ROOT, 'agents/social/hashtags.json'), 'utf8'));
const approvedFor = (audience) => new Set((HASHTAGS[audience] ?? []).map((tag) => tag.toLowerCase()));

const errors = [];
const fail = (where, message) => errors.push(`${where}: ${message}`);

const findBanned = (text) => BANNED.filter((word) => new RegExp(`\\b${word.replace(/[-']/g, (c) => `\\${c}`)}`, 'i').test(text));

function checkCopy(where, text) {
  for (const word of findBanned(text)) fail(where, `banned word "${word}"`);
  for (const pattern of BAIT) if (pattern.test(text)) fail(where, `engagement bait (${pattern})`);
  if (/https?:\/\//i.test(text)) fail(where, 'contains a raw URL; use {link} and the "link" field');
}

function pngSize(path) {
  const header = readFileSync(path).subarray(0, 24);
  if (header.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

const readDay = (date) => {
  const file = join(QUEUE, `${date}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

function checkLink(where, post) {
  const { linkedin = '', facebook = '' } = post;
  if (post.link === null || post.link === undefined) {
    if (/\{link\}/.test(linkedin + facebook)) fail(where, 'uses {link} but link is null');
    return;
  }
  let url;
  try {
    url = new URL(post.link);
  } catch {
    return fail(where, 'link is not a valid URL');
  }
  if (url.protocol !== 'https:') fail(where, 'link must be https');
  if ([...url.searchParams.keys()].some((key) => key.startsWith('utm_'))) fail(where, 'link must not carry utm_ tags; the Worker adds them');
  if (post.type === 'blog') {
    const slug = url.hostname === 'nukt.agency' && url.pathname.match(/^\/blog\/([a-z0-9-]+)$/)?.[1];
    if (!slug || !existsSync(join(BLOG, `${slug}.md`))) fail(where, 'blog teaser must link to an existing https://nukt.agency/blog/<slug>');
  }
}

function checkSchedule(where, date, post) {
  const { schedule } = post;
  if (!schedule?.facebook || !schedule?.linkedin) return fail(where, 'schedule.facebook and schedule.linkedin are required (run schedule.mjs)');

  const minutes = {};
  for (const platform of ['facebook', 'linkedin']) {
    const at = Date.parse(schedule[platform]);
    const local = easternParts(at);
    if (Number.isNaN(at) || local.date !== date) fail(where, `${platform} time is not on ${date} (US Eastern)`);
    if (local.minutes < POST_WINDOW.start || local.minutes > POST_WINDOW.end) fail(where, `${platform} time is outside 08:00–18:00 ET`);
    if (local.minute % 5 === 0) fail(where, `${platform} time is on a round minute`);
    minutes[platform] = local.minutes;
  }
  const gap = Math.abs(minutes.facebook - minutes.linkedin);
  if (gap < RULES.minGap || gap > RULES.maxGap) fail(where, `facebook and linkedin are ${gap} min apart; need ${RULES.minGap}–${RULES.maxGap}`);
  return minutes;
}

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const HASHTAG = /#[A-Za-z0-9_]+/g;

/**
 * Hook, hashtags and closing question for one platform's text:
 * - the first line is a hook of at most HOOK_MAX characters;
 * - hashtags sit only on the last line, which holds nothing else, within the
 *   platform's limits, all from hashtags.json for the post's audience;
 * - Facebook ends (before the hashtag line) with a question.
 */
function checkEngagement(where, platform, text, audience) {
  const textLines = lines(text);
  if (!textLines.length) return;

  const hook = textLines[0];
  if (hook.length > HOOK_MAX) fail(where, `first line (hook) is ${hook.length} characters; max ${HOOK_MAX}`);

  const last = textLines[textLines.length - 1];
  const tagLine = last.replace(HASHTAG, '').trim() === '' ? last : null;
  const tags = tagLine ? tagLine.match(HASHTAG) : [];
  const elsewhere = textLines.slice(0, tagLine ? -1 : undefined).join(' ').match(HASHTAG) ?? [];

  const [min, max] = HASHTAG_LIMITS[platform];
  if (elsewhere.length) fail(where, `hashtags must all be on the last line (found ${elsewhere.join(' ')} earlier)`);
  if (tags.length < min || tags.length > max) fail(where, `${tags.length} hashtags; needs ${min}–${max} on the last line`);
  if (new Set(tags.map((tag) => tag.toLowerCase())).size !== tags.length) fail(where, 'repeated hashtag');
  const approved = approvedFor(audience);
  const unapproved = tags.filter((tag) => !approved.has(tag.toLowerCase()));
  if (unapproved.length) fail(where, `hashtags not in hashtags.json for audience "${audience}": ${unapproved.join(' ')}`);

  const closing = tagLine ? textLines[textLines.length - 2] ?? '' : last;
  if (platform === 'facebook' && !closing.endsWith('?')) fail(where, 'must end with a question (before its hashtags)');
}

function checkPost(where, date, post, index) {
  if (post.id !== `${date}-${index + 1}`) fail(where, `id must be ${date}-${index + 1}`);
  if (!TYPES.includes(post.type)) fail(where, `type must be one of ${TYPES.join(', ')}`);
  if (typeof post.cta !== 'boolean') fail(where, 'cta must be true or false');
  if (!AUDIENCES.includes(post.audience)) fail(where, `audience must be one of ${AUDIENCES.join(', ')}`);
  if (post.cta && post.audience !== 'business') fail(where, 'CTA posts must be business-owner posts (audience "business")');

  const { linkedin = '', facebook = '' } = post;
  const linkLength = post.link ? post.link.length + UTM_ALLOWANCE : 0;
  if (!linkedin.trim()) fail(where, 'linkedin text missing');
  if (!facebook.trim()) fail(where, 'facebook text missing');
  if (linkedin.replace('{link}', '').length + linkLength > LINKEDIN_MAX) fail(where, `linkedin over ${LINKEDIN_MAX} characters with its link`);
  if (facebook.replace('{link}', '').length + linkLength > FACEBOOK_MAX) fail(where, `facebook over ${FACEBOOK_MAX} characters with its link`);
  if (facebook.length >= linkedin.length) fail(where, 'facebook version should be shorter than linkedin');
  for (const platform of ['linkedin', 'facebook']) checkEngagement(`${where} ${platform}`, platform, post[platform] ?? '', post.audience);
  checkCopy(`${where} linkedin`, linkedin);
  checkCopy(`${where} facebook`, facebook);
  checkLink(where, post);

  const mentionsCheck = /free AI visibility check/i.test(linkedin + facebook);
  if (post.cta && post.link !== CTA_URL) fail(where, `CTA posts must link to ${CTA_URL}`);
  if (post.cta && !mentionsCheck) fail(where, 'CTA posts must name the free AI visibility check');
  if (!post.cta && mentionsCheck) fail(where, 'mentions the free check but cta is false');

  if (post.type === 'news') {
    const sources = post.sources ?? [];
    if (!sources.length || !sources.every((source) => /^https:\/\//.test(source))) fail(where, 'news posts need https sources');
    if (!post.link || !sources.includes(post.link)) fail(where, 'news posts must link to their primary source');
  }

  if (!post.card?.kicker || !post.card?.headline) fail(where, 'card.kicker and card.headline required');
  else checkCopy(`${where} card`, `${post.card.kicker} ${post.card.headline}`);

  const image = `agents/social/images/${date}-${index + 1}.png`;
  if (post.image !== image) fail(where, `image must be ${image}`);
  else if (!existsSync(join(ROOT, image))) fail(where, 'image file missing');
  else {
    const size = pngSize(join(ROOT, image));
    if (!size || size.width !== 1080 || size.height !== 1080) fail(where, 'image must be a 1080x1080 PNG');
  }

  return checkSchedule(where, date, post);
}

/** A new blog post: dated `date`, within the weekly cadence (blog-week.mjs), and passing the content rules. */
function checkBlog(date, slug) {
  const where = `blog/${slug}.md`;
  const file = join(BLOG, `${slug}.md`);
  if (!existsSync(file)) return fail(where, 'missing');

  const week = isoWeek(date);
  const others = blogsInWeek(week, ROOT).filter((post) => post.slug !== slug);
  if (others.length >= BLOG_CADENCE.maxPerWeek) {
    fail(where, `${week} already has ${others.length} blog posts (${others.map((post) => post.slug).join(', ')}); max ${BLOG_CADENCE.maxPerWeek} per ISO week`);
  }
  const close = blogsTooClose(date, ROOT, slug);
  if (close.length) fail(where, `${close.map((post) => `${post.slug} (${post.date})`).join(', ')} is too close; articles need a day between them`);

  const source = readFileSync(file, 'utf8');
  const body = source.replace(/^---[\s\S]*?---/, '');
  const prose = body.split(/^#{1,4}\s+Sources\s*$/im)[0];
  const words = prose.split(/\s+/).filter(Boolean).length;

  if (!new RegExp(`^date:\\s*["']?${date}["']?\\s*$`, 'm').test(source)) fail(where, `frontmatter date must be ${date}`);
  if (words < 800 || words > 1200) fail(where, `${words} words before Sources; needs 800–1,200`);
  if (!/^#{2,3}\s+Sources[\s\S]*\]\(https:\/\//im.test(body)) fail(where, 'needs a "## Sources" section with linked sources');
  if (!/free AI visibility check/i.test(prose.slice(-900))) fail(where, 'must end with the free AI visibility check CTA');
  for (const word of findBanned(body)) fail(where, `banned word "${word}"`);
  for (const quote of body.match(/["“][^"”]+["”]/g) ?? []) {
    if (quote.split(/\s+/).length > 15) fail(where, `quote over 15 words: ${quote.slice(0, 60)}…`);
  }
}

function checkDay(date) {
  const where = `queue/${date}.json`;
  let day;
  try {
    day = readDay(date);
  } catch (error) {
    return fail(where, `unreadable JSON (${error.message})`);
  }
  if (!day) return fail(where, 'missing');
  if (day.date !== date) fail(where, `date field is ${day.date}`);
  if (!Array.isArray(day.posts)) return fail(where, 'posts must be an array (empty is allowed)');
  if (day.posts.length > MAX_POSTS_PER_DAY) fail(where, `${day.posts.length} posts; max ${MAX_POSTS_PER_DAY}`);
  if (day.posts.length === 2 && !day.posts.some((post) => post.type === 'news')) {
    fail(where, 'a second post is only allowed for significant news (one post must be type "news")');
  }

  const weekend = [0, 6].includes(weekdayOf(date));
  const slots = day.posts.map((post, index) => {
    const postWhere = `${where} post ${index + 1}`;
    if (weekend && !WEEKEND_TYPES.includes(post.type)) fail(postWhere, `weekend posts must be ${WEEKEND_TYPES.join(', ')}`);
    return checkPost(postWhere, date, post, index);
  });

  if (slots.length === 2 && slots.every(Boolean)) {
    for (const platform of ['facebook', 'linkedin']) {
      if (Math.abs(slots[1][platform] - slots[0][platform]) < RULES.postSpacing) fail(where, `the two ${platform} posts are under 3 hours apart`);
    }
  }

  return day;
}

/** Rolling 7 days ending on each date, across every queue file in the window. */
function checkRolling(date) {
  const window = Array.from({ length: 7 }, (_, index) => addDays(date, index - 6));
  const posts = window.flatMap((day) => readDay(day)?.posts ?? []);
  const counts = {
    cta: posts.filter((post) => post.cta).length,
    showcase: posts.filter((post) => post.type === 'showcase').length,
    blog: posts.filter((post) => post.type === 'blog').length,
  };
  for (const [rule, limit] of Object.entries(ROLLING_LIMITS)) {
    if (counts[rule] > limit) fail(`rolling 7 days to ${date}`, `${counts[rule]} ${rule} posts; max ${limit}`);
  }

  // Audience mix: each audience within ±1 post of its target share.
  // Posts from before audiences were tagged are not counted.
  const tagged = posts.filter((post) => AUDIENCES.includes(post.audience));
  for (const [audience, share] of Object.entries(AUDIENCE_TARGETS)) {
    const actual = tagged.filter((post) => post.audience === audience).length;
    const target = share * tagged.length;
    if (Math.abs(actual - target) > 1) {
      fail(`rolling 7 days to ${date}`, `${actual} of ${tagged.length} posts for "${audience}"; target ${target.toFixed(1)} ±1`);
    }
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dates = (option('--dates') ?? '').split(',').filter(Boolean);
const blog = option('--blog');
const blogDate = option('--blog-date');
if ((!dates.length && !blog) || !dates.every((date) => DATE.test(date)) || (blog && !DATE.test(blogDate ?? ''))) {
  console.error('Usage: node agents/social/validate-queue.mjs [--dates YYYY-MM-DD[,…]] [--blog <slug> --blog-date YYYY-MM-DD]');
  process.exit(2);
}

// Blog and posts are validated independently, so a failing blog never blocks the day's posts.
const days = dates.map(checkDay);
dates.forEach(checkRolling);
if (blog) checkBlog(blogDate, blog);

if (errors.length) {
  console.error(`✗ ${errors.length} problem(s):\n${errors.map((error) => `  - ${error}`).join('\n')}`);
  process.exit(1);
}
const total = days.reduce((sum, day) => sum + (day?.posts.length ?? 0), 0);
console.log(`✓ ${[dates.length && `${dates.join(', ')}: ${total} post(s)`, blog && `blog ${blog}`].filter(Boolean).join('; ')} passed`);
