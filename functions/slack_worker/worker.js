'use strict';

const { randomUUID } = require('crypto');

const MINUTE = 60 * 1000;
// Slack accepts a response URL for 30 minutes: https://docs.slack.dev/interactivity/handling-user-interaction.
// Stop a little earlier, because our clock may be off.
const URL_LIFE_MS = 29 * MINUTE;
const WORK_LIMIT_MS = 5 * MINUTE;
// Longer than the work and the posts of one run together. If a run is silent for longer, another one takes over.
const LEASE_MS = 8 * MINUTE;
// The SDK calls have no time limit of their own. A job that hangs until Catalyst stops it is run again far too late.
// Shorter than the lease, so give up first and let the retry take over.
const RUN_LIMIT_MS = 7 * MINUTE;
const MAX_RESULT = 3000;

const FAILED = 'Sorry, that did not work. Please run the command again.';
const isFinished = (request) => request.status === 'done' || request.status === 'undelivered';

// Takes the next free attempt of a request. Two jobs can both see the request, but claim_key is unique, so only one of
// them can insert a given attempt. The attempts column holds the number of the last attempt that ended.
async function claim(key, { store, now }) {
  const runId = randomUUID();
  const seen = await store.getRequest(key);
  if (!seen) throw new Error('No such request');
  if (isFinished(seen)) return { finished: true };
  for (let n = seen.attempts + 1; ; n++) {
    const result = await store.claimAttempt({ key, n, runId, now: now(), leaseMs: LEASE_MS });
    if (result === 'held') return { held: true };
    if (result === 'expired') continue; // that run died before it could finish

    // Another run may have finished between the read above and the claim. Look again before doing anything.
    const request = await store.getRequest(key);
    if (isFinished(request)) return { finished: true };
    if (request.attempts >= n) return { held: true };
    return { request, n };
  }
}

async function doWork(request, { work, log, workLimitMs = WORK_LIMIT_MS }) {
  const signal = AbortSignal.timeout(workLimitMs);
  try {
    // The race ends the wait even if the work ignores the signal.
    const result = await Promise.race([
      work({ text: request.text, signal }),
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    ]);
    if (typeof result !== 'string' || !result) throw new Error('The work returned no text');
    return result.length > MAX_RESULT ? result.slice(0, MAX_RESULT) + '\n(shortened)' : result;
  } catch (err) {
    log('The work failed', err && err.code, err && err.message);
    return FAILED;
  }
}

// One post in each run. With the three retries of the job that makes four, and Slack allows five for one response URL.
async function deliver(request, text, { slack, now }) {
  const expired = now() - request.receivedAt >= URL_LIFE_MS;
  const result = expired ? 'refused' : await slack.toResponseUrl(request.responseUrl, text);
  // The URL has expired, or Slack does not take it any more. Send the user a direct message if we have a bot token.
  return result === 'refused' && slack.canMessage ? slack.toUser(request.userId, text) : result;
}

// Returns 'done', 'undelivered', or 'again' when the job should end as failed so that Catalyst runs it again.
async function run(key, deps) {
  const { store, log, now } = deps;
  const { request, n, finished, held } = await claim(key, deps);
  if (finished) return 'done';
  // If the other run is alive, the retry will find the request finished. If it died, the retry takes over.
  if (held) return 'again';
  const { id } = request;

  let { result } = request;
  if (!result) {
    result = await doWork(request, deps);
    // Saved before it is posted, so that a retry does not do the slow work again.
    await store.updateRequest({ id, status: 'ready', result_text: result });
  }

  const delivery = await deliver(request, result, deps);
  if (delivery === 'sent') {
    // The row stays, to recognise a repeated request. What the user wrote and got does not have to.
    await store.updateRequest({
      id, attempts: n, status: 'done', command_text: 'removed', result_text: 'removed', response_url: 'removed', finished_at: now()
    });
    return 'done';
  }
  log('Could not deliver the result', id, delivery);
  if (delivery === 'refused') {
    await store.updateRequest({ id, attempts: n, status: 'undelivered', response_url: 'removed', finished_at: now() });
    return 'undelivered';
  }
  await store.updateRequest({ id, attempts: n });
  return 'again';
}

// Ends a run that hangs, so that the job can fail in time and be run again.
function runInTime(key, deps, limitMs = RUN_LIMIT_MS) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => { deps.log('The run took too long'); resolve('again'); }, limitMs);
  });
  return Promise.race([run(key, deps), limit]).finally(() => clearTimeout(timer));
}

module.exports = { run, runInTime, LEASE_MS, RUN_LIMIT_MS, URL_LIFE_MS, WORK_LIMIT_MS };
