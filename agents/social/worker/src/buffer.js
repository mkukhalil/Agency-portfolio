/**
 * Buffer GraphQL API (https://api.buffer.com), per developers.buffer.com:
 * Bearer API key, POST { query, variables }, createPost → PostActionPayload
 * (PostActionSuccess | MutationError), post(input: PostInput!) for status.
 */
const ENDPOINT = 'https://api.buffer.com';

const CREATE_POST = `mutation CreatePost($input: CreatePostInput!) {
  createPost(input: $input) {
    __typename
    ... on PostActionSuccess { post { id status } }
    ... on MutationError { message }
  }
}`;

const GET_POST = `query GetPost($input: PostInput!) {
  post(input: $input) { id status error { message } }
}`;

export class BufferError extends Error {
  constructor(message, { code, rateLimit } = {}) {
    super(message);
    this.code = code;
    this.rateLimit = rateLimit;
  }
}

/** Remaining-quota headers, e.g. "150-in-15min";r=98;t=897 — logged when present. */
const rateLimitOf = (response) => {
  const value = response.headers.get('RateLimit');
  return value ? value : undefined;
};

export async function bufferRequest(env, query, variables) {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.BUFFER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const rateLimit = rateLimitOf(response);
  if (rateLimit) console.log(JSON.stringify({ buffer: 'rate-limit', rateLimit }));

  const body = await response.json().catch(() => ({}));
  const error = body.errors?.[0];
  if (response.status === 429 || error?.extensions?.code === 'RATE_LIMIT_EXCEEDED') {
    const retry = response.headers.get('Retry-After');
    throw new BufferError(`Buffer rate limit exceeded${retry ? `; retry after ${retry}s` : ''}`, { code: 'RATE_LIMIT_EXCEEDED', rateLimit });
  }
  if (!response.ok || error) {
    throw new BufferError(`Buffer ${error?.extensions?.code ?? response.status}: ${error?.message ?? 'request failed'}`, {
      code: error?.extensions?.code ?? `HTTP_${response.status}`,
      rateLimit,
    });
  }
  return { data: body.data, rateLimit };
}

/**
 * Creates a post that Buffer publishes immediately (mode shareNow), bypassing the
 * queue. Resolves with Buffer's post id once Buffer accepts it; publication is
 * confirmed later with getPostStatus.
 */
export async function createPost(env, { channelId, text, imageUrl, platform }) {
  const input = {
    channelId,
    text,
    mode: 'shareNow',
    schedulingType: 'automatic',
    needsApproval: false,
    assets: [{ image: { url: imageUrl } }],
    ...(platform === 'facebook' && { metadata: { facebook: { type: 'post' } } }),
  };
  const { data, rateLimit } = await bufferRequest(env, CREATE_POST, { input });
  const result = data?.createPost;

  if (result?.__typename !== 'PostActionSuccess' || !result.post?.id) {
    throw new BufferError(`Buffer rejected the post (${result?.__typename ?? 'no result'}): ${result?.message ?? 'no message'}`, {
      code: result?.__typename,
      rateLimit,
    });
  }
  return { id: result.post.id, status: result.post.status, rateLimit };
}

/** The post's current status (draft | error | needs_approval | scheduled | sending | sent), or null if Buffer has no such post. */
export async function getPostStatus(env, id) {
  try {
    const { data } = await bufferRequest(env, GET_POST, { input: { id } });
    if (!data?.post) return null;
    return { status: data.post.status, error: data.post.error?.message };
  } catch (error) {
    if (error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

export const QUERIES = { CREATE_POST, GET_POST };
