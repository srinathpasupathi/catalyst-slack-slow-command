'use strict';

const { createHash } = require('crypto');
const { setTimeout: sleep } = require('timers/promises');
const { verify } = require('./verify');

// Slack waits 3 seconds, network and cold start included. This is the part that our own calls may use.
const BUDGET_MS = 1500;
const MAX_TEXT = 1000;

const answer = (status, body) => ({ status, body });
// Slack shows the text of a 200 answer to the user. Any other status shows a generic error.
const say = (text) => answer(200, { response_type: 'ephemeral', text });

function isSlackUrl(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  return url.protocol === 'https:' && url.hostname === 'hooks.slack.com' &&
    !url.port && !url.username && !url.password && value.length <= 500;
}

// store is a function, so the database is only opened after the sender has proved who it is.
async function handle({ method, headers, body, env, store, nowMs, log, budgetMs = BUDGET_MS }) {
  if (method !== 'POST') return answer(405, { error: 'method_not_allowed' });
  const form = new URLSearchParams(body.toString('utf8'));
  // Slack sends this now and then to check the certificate. The docs do not say that it is signed. Nothing is done here.
  if (form.get('ssl_check') === '1') return answer(200, {});
  if (!verify({ headers, body, secret: env.SLACK_SIGNING_SECRET, nowMs })) return answer(401, { error: 'invalid_signature' });
  if (!/^[A-Z0-9]{2,30}$/.test(env.SLACK_TEAM_ID || '')) throw new Error('SLACK_TEAM_ID is not set');
  if (form.get('team_id') !== env.SLACK_TEAM_ID) return say('This command is not available in this workspace.');

  const triggerId = form.get('trigger_id');
  const responseUrl = form.get('response_url');
  const userId = form.get('user_id') || '';
  if (!triggerId || !isSlackUrl(responseUrl) || !/^[A-Z0-9]{2,30}$/.test(userId)) return answer(400, { error: 'bad_request' });
  const text = (form.get('text') || '').trim();
  if (text.length > MAX_TEXT) return say(`Please use at most ${MAX_TEXT} characters.`);

  // Every use of the command has its own trigger_id. A repeated or replayed request has the same one.
  const requestKey = createHash('sha256').update(`${env.SLACK_TEAM_ID}:${triggerId}`).digest('hex');

  async function start() {
    const db = await store();
    try {
      await db.insertRequest({
        request_key: requestKey, user_id: userId, command_text: text, response_url: responseUrl,
        status: 'queued', attempts: 0, received_at: nowMs
      });
    } catch (err) {
      // A repeated request, or an outage? Look at the row to find out.
      const status = await db.requestStatus(requestKey);
      if (!status) throw err;
      if (status !== 'queued') return;
      // The first request may have stopped before it could submit the job, so submit it again. Two jobs for one
      // request do no harm: the worker claims each attempt with a unique row.
    }
    await db.submitJob(requestKey);
  }

  const outcome = await Promise.race([
    start().then(() => 'started', (err) => {
      // SDK errors can be plain objects and can carry request headers. Log these two fields only.
      log('Could not start the work', err && err.code, err && err.message);
      return 'unsure';
    }),
    // The SDK calls have no time limit of their own.
    sleep(budgetMs, 'unsure', { ref: false })
  ]);
  if (outcome === 'started') return say('Working on it. I will post the result here.');
  // The job may still start, because a lost answer is not a refusal.
  return say('I could not confirm that the work started. If no result arrives in a few minutes, please run the command again.');
}

module.exports = { handle, isSlackUrl };
