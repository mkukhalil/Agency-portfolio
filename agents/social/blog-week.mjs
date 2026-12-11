/**
 * Blog cadence: 2–3 articles per ISO week (Monday–Sunday), written by weekday
 * runs, never two on the same or consecutive days. With a run every weekday that
 * gives Monday, Wednesday and Friday; a missed or failed day shifts the next
 * article by a day, which still leaves at least two in a week.
 *
 *   node agents/social/blog-week.mjs --today 2026-12-08 [--root <dir>]
 *   → "needed (1 of 3 this week)"  or  "done (<reason>)"
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, isoWeek, weekdayOf } from './worker/src/time.js';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const BLOG_CADENCE = { minPerWeek: 2, maxPerWeek: 3, minDaysApart: 2 };

/** Every blog post with its frontmatter date. */
export function readBlogDates(root = DEFAULT_ROOT) {
  const dir = join(root, 'src/content/blog');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => ({
      slug: file.replace(/\.md$/, ''),
      date: readFileSync(join(dir, file), 'utf8').match(/^date:\s*["']?(\d{4}-\d{2}-\d{2})["']?\s*$/m)?.[1] ?? null,
    }));
}

export const blogsInWeek = (week, root) => readBlogDates(root).filter((post) => post.date && isoWeek(post.date) === week);

/** Other blog posts within minDaysApart-1 days of `date` (same day or the day before/after). */
export const blogsTooClose = (date, root, exceptSlug) => {
  const near = new Set(Array.from({ length: BLOG_CADENCE.minDaysApart * 2 - 1 }, (_, i) => addDays(date, i - (BLOG_CADENCE.minDaysApart - 1))));
  return readBlogDates(root).filter((post) => post.slug !== exceptSlug && near.has(post.date));
};

/** Whether today's run should write a blog post, with the reason. */
export function blogStatus(today, root = DEFAULT_ROOT) {
  const thisWeek = blogsInWeek(isoWeek(today), root);
  const count = thisWeek.length;
  if ([0, 6].includes(weekdayOf(today))) return { needed: false, count, reason: 'weekend' };
  if (count >= BLOG_CADENCE.maxPerWeek) return { needed: false, count, reason: `${count} of ${BLOG_CADENCE.maxPerWeek} already this week` };
  const close = blogsTooClose(today, root);
  if (close.length) return { needed: false, count, reason: `${close[0].slug} is dated ${close[0].date}; articles need a day between them` };
  return { needed: true, count, reason: `${count + 1} of ${BLOG_CADENCE.maxPerWeek} this week` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const today = option('--today');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) {
    console.error('Usage: node agents/social/blog-week.mjs --today YYYY-MM-DD');
    process.exit(2);
  }
  const status = blogStatus(today, option('--root') ?? DEFAULT_ROOT);
  console.log(status.needed ? `needed (${status.reason})` : `done (${status.reason})`);
}
