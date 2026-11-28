/**
 * One-off Buffer checks. Publishes nothing.
 *
 * The API key is read from the BUFFER_API_KEY environment variable only (never
 * a command-line argument, so it stays out of shell history).
 *
 *   node agents/social/buffer-probe.mjs
 *       Lists your organizations and channels with their ids. Use the ids of the
 *       Nukt Agency Facebook Page and LinkedIn Page for BUFFER_FACEBOOK_CHANNEL_ID
 *       and BUFFER_LINKEDIN_CHANNEL_ID.
 *
 *   node agents/social/buffer-probe.mjs --draft --channel <channelId> [--facebook] [--image <https url>]
 *       Creates a DRAFT post (saveToDraft: true) with an image, using the same
 *       fields the Worker sends, to verify auth, fields and image handling.
 *       Delete the draft in Buffer afterwards.
 *
 *   node agents/social/buffer-probe.mjs --status <bufferPostId>
 *       Reads a post's status with the same query the Worker uses.
 */
import { BufferError, bufferRequest, getPostStatus } from './worker/src/buffer.js';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const env = { BUFFER_API_KEY: process.env.BUFFER_API_KEY };
const DEFAULT_IMAGE = 'https://nukt.agency/og-image.jpg';

if (!env.BUFFER_API_KEY) {
  console.error('Set BUFFER_API_KEY first, e.g. in PowerShell:  $env:BUFFER_API_KEY = "<your key>"');
  process.exit(2);
}

const ORGANIZATIONS = `query GetOrganizations { account { organizations { id name } } }`;
const CHANNELS = `query GetChannels($input: ChannelsInput!) {
  channels(input: $input) { id name displayName service type isDisconnected isLocked isQueuePaused }
}`;
// Same input shape as the Worker's createPost, but saved as a draft.
// mode addToQueue (not shareNow) so that even if saveToDraft were ignored, nothing publishes immediately.
const CREATE_DRAFT = `mutation CreatePost($input: CreatePostInput!) {
  createPost(input: $input) {
    __typename
    ... on PostActionSuccess { post { id status } }
    ... on MutationError { message }
  }
}`;

async function listChannels() {
  const { data, rateLimit } = await bufferRequest(env, ORGANIZATIONS, {});
  const organizations = data?.account?.organizations ?? [];
  if (!organizations.length) console.log('No organizations found for this key.');

  for (const organization of organizations) {
    console.log(`\nOrganization: ${organization.name} (${organization.id})`);
    const result = await bufferRequest(env, CHANNELS, { input: { organizationId: organization.id } });
    const rows = (result.data?.channels ?? []).map((channel) => ({
      id: channel.id,
      service: channel.service,
      type: channel.type,
      name: channel.displayName || channel.name,
      status: channel.isDisconnected ? 'DISCONNECTED' : channel.isLocked ? 'locked' : channel.isQueuePaused ? 'queue paused' : 'ok',
    }));
    console.table(rows);
  }
  if (rateLimit) console.log(`Rate limit: ${rateLimit}`);
}

async function createDraft() {
  const channelId = option('--channel');
  if (!channelId) throw new Error('--draft needs --channel <channelId>');
  const imageUrl = option('--image') ?? DEFAULT_IMAGE;

  const input = {
    channelId,
    text: 'nukt-social test draft. Created by buffer-probe.mjs to verify the API. Safe to delete.',
    mode: 'addToQueue',
    schedulingType: 'automatic',
    needsApproval: false,
    saveToDraft: true,
    assets: [{ image: { url: imageUrl } }],
    ...(args.includes('--facebook') && { metadata: { facebook: { type: 'post' } } }),
  };
  const { data, rateLimit } = await bufferRequest(env, CREATE_DRAFT, { input });
  const result = data?.createPost;
  console.log(JSON.stringify(result, null, 2));
  if (rateLimit) console.log(`Rate limit: ${rateLimit}`);
  if (result?.__typename !== 'PostActionSuccess') throw new Error('Buffer did not create the draft (see above).');
  console.log(`\nDraft created (status ${result.post.status}). Check it in Buffer, then delete it.`);
  console.log(`Check its status with: node agents/social/buffer-probe.mjs --status ${result.post.id}`);
}

async function showStatus() {
  const result = await getPostStatus(env, option('--status'));
  console.log(result ? JSON.stringify(result, null, 2) : 'Buffer has no post with that id.');
}

try {
  if (args.includes('--draft')) await createDraft();
  else if (args.includes('--status')) await showStatus();
  else await listChannels();
} catch (error) {
  console.error(error instanceof BufferError ? `${error.message}${error.code ? ` [${error.code}]` : ''}` : error.message);
  process.exit(1);
}
