/**
 * Prints the "Run context" appended to daily-prompt.md. Claude cannot read
 * src/data or list the queue, so everything it needs is assembled here.
 *
 *   node agents/social/build-context.mjs --today 2026-12-04 --dates 2026-12-04,2026-12-05,2026-12-06 [--blog]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, weekdayOf } from './worker/src/time.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const QUEUE = join(ROOT, 'agents/social/queue');
const BLOG = join(ROOT, 'src/content/blog');
const FACT_FILES = ['src/data/services.js', 'src/data/pricing.js', 'src/data/projects.js', 'src/data/testimonials.js', 'public/llms.txt'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const today = option('--today');
const dates = option('--dates').split(',');
const blogDay = args.includes('--blog');
const blogOnly = args.includes('--blog-only');

const readDay = (date) => {
  const file = join(QUEUE, `${date}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

const postLine = (date, post) =>
  `- ${date} [${post.audience ?? 'untagged'}, ${post.type}${post.cta ? ', CTA' : ''}] ${post.card?.headline ?? ''} | ${post.linkedin.split('\n')[0]}`;

const last = (days) => Array.from({ length: days }, (_, index) => addDays(today, index - days)).filter((date) => readDay(date));

const recentPosts = last(30).flatMap((date) => readDay(date).posts.map((post) => postLine(date, post)));
const rollingPosts = last(6).flatMap((date) => readDay(date).posts);
const used = {
  cta: rollingPosts.filter((post) => post.cta).length,
  showcase: rollingPosts.filter((post) => post.type === 'showcase').length,
  blog: rollingPosts.filter((post) => post.type === 'blog').length,
};
const audiences = ['business', 'tech', 'everyone'].map(
  (audience) => `${audience} ${rollingPosts.filter((post) => post.audience === audience).length}`,
);

const blogPosts = readdirSync(BLOG)
  .filter((file) => file.endsWith('.md'))
  .map((file) => {
    const title = readFileSync(join(BLOG, file), 'utf8').match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? '';
    const date = readFileSync(join(BLOG, file), 'utf8').match(/^date:\s*["']?(\S+?)["']?\s*$/m)?.[1] ?? '';
    return { slug: file.replace(/\.md$/, ''), title, date };
  })
  .sort((a, b) => b.date.localeCompare(a.date));

const dateLines = dates.map((date) => {
  const weekend = [0, 6].includes(weekdayOf(date));
  return `- ${date} (${DAY_NAMES[weekdayOf(date)]})${weekend ? ': weekend, evergreen only (tip, question, checklist), no news, at most 1 post' : ''}`;
});

const fence = '```';
const facts = FACT_FILES.map((path) => `### ${path}\n${fence}\n${readFileSync(join(ROOT, path), 'utf8').trim()}\n${fence}`);

console.log(`
## Run context

- Today: ${today} (${DAY_NAMES[weekdayOf(today)]})
${blogOnly ? '' : '- Write one queue file for each of these dates:\n'}${blogOnly ? '- BLOG-ONLY RUN: today\'s social posts are already done. Do not write, edit or render any queue files or cards; Steps 2–4 and 6 do not apply. Write only the blog post (Step 5), then run the blog validator and npm run build.' : dateLines.join('\n')}
- Blog post: ${blogDay ? 'REQUIRED today. We publish 2–3 articles a week; pick a topic, angle and audience that none of the existing posts below already covers.' : 'not today (2–3 a week, never on back-to-back days, weekdays only). Do not write one.'}

### Rolling 7-day mix (limits apply to every 7-day window)

Already used in the 6 days before today: ${used.cta} of 2 CTA posts, ${used.showcase} of 1 project showcase, ${used.blog} of 1 blog teaser.

Audiences in those 6 days (target about 50% business, 30% tech, 20% everyone, ±1 post): ${audiences.join(', ')}. Pick today's audience to keep the mix on target.

Approved hashtags: agents/social/hashtags.json (Read it; use only the list for the post's audience).

### Posts from the last 30 days
${recentPosts.length ? recentPosts.join('\n') : '(none)'}

### Existing blog posts (newest first: slug, date, title)
${blogPosts.length ? blogPosts.map((post) => `- ${post.slug}, ${post.date}: ${post.title}`).join('\n') : '(none)'}

## Repo facts (the only source for claims about Nukt and its clients)

${facts.join('\n\n')}
`);
