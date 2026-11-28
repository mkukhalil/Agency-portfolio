import { createPost } from './buffer.js';
import { composeText, withUtm } from './util.js';

/** Final post text for a platform, with its UTM-tagged link. */
export const textFor = (post, platform, date) =>
  composeText(post[platform], post.link ? withUtm(post.link, platform, date) : null);

/** Public, stable card URL: the site build publishes agents/social/images/ at /social/. */
export const imageUrlFor = (env, post) => `${env.SITE_URL || 'https://nukt.agency'}/social/${post.image.split('/').pop()}`;

const BUFFER_CHANNEL = {
  facebook: (env) => env.BUFFER_FACEBOOK_CHANNEL_ID,
  linkedin: (env) => env.BUFFER_LINKEDIN_CHANNEL_ID,
};

/** Sends through Buffer; returns { id, status } once Buffer accepts the post. */
const bufferSender = (platform) => (env, post, { date }) =>
  createPost(env, {
    platform,
    channelId: BUFFER_CHANNEL[platform](env),
    text: textFor(post, platform, date),
    imageUrl: imageUrlFor(env, post),
  });

/**
 * One sender per platform. Every sender returns { id, status } and must be
 * confirmed later (see confirmPending). A direct Facebook sender could replace
 * the Buffer one here without touching the scheduling or safety logic.
 */
export const senders = {
  facebook: bufferSender('facebook'),
  linkedin: bufferSender('linkedin'),
};
