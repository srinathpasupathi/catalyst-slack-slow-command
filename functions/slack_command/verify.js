'use strict';

const { createHash, createHmac, timingSafeEqual } = require('crypto');

const TOLERANCE_SECONDS = 5 * 60;

const sha256 = (value) => createHash('sha256').update(value).digest();

// Checks X-Slack-Signature against the exact bytes that arrived.
// https://docs.slack.dev/authentication/verifying-requests-from-slack
function verify({ headers, body, secret, nowMs }) {
  if (typeof secret !== 'string' || secret.length < 20) throw new Error('SLACK_SIGNING_SECRET is not set to a signing secret');
  const timestamp = headers['x-slack-request-timestamp'];
  const signature = headers['x-slack-signature'];
  if (typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp) || typeof signature !== 'string') return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = 'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:`).update(body).digest('hex');
  // Hash both sides first so the comparison takes the same time whatever the lengths are.
  return timingSafeEqual(sha256(signature), sha256(expected));
}

module.exports = { verify };
