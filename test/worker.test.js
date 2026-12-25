'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startFake } = require('./fake-catalyst');
const schema = require('./schema');
const { BOT_TOKEN, RESPONSE_URL, startSlack } = require('./slack');
const { makeSlack } = require('../functions/slack_worker/slack');
const { run, runInTime, LEASE_MS, RUN_LIMIT_MS, URL_LIFE_MS, WORK_LIMIT_MS } = require('../functions/slack_worker/worker');
const openStore = require('../functions/slack_worker/store');
const { escape } = require('../functions/slack_worker/work');
const job = require('../functions/slack_worker');

const KEY = 'ab'.repeat(32);
const MINUTE = 60 * 1000;
let fake, slack, store, clock, logged, works;

function resetRow() {
  fake.tables.SlackClaims = [];
  fake.tables.SlackRequests = [{
    ROWID: '1', request_key: KEY, user_id: 'UFAKE1', command_text: 'sales', response_url: RESPONSE_URL,
    status: 'queued', attempts: '0', received_at: String(clock)
  }];
}
before(async () => {
  fake = await startFake(schema);
  slack = await startSlack();
  store = await openStore({ catalystHeaders: fake.catalystHeaders });
});
after(() => { fake.stop(); slack.stop(); });
beforeEach(() => {
  clock = 1798156800000;
  logged = [];
  works = slack.posts.length = 0;
  slack.reply = fake.before = fake.after = null;
  resetRow();
});

const row = () => fake.tables.SlackRequests[0];
const start = ({ token = '', ...extra } = {}) => run(KEY, {
  store, now: () => clock, log: (...args) => logged.push(args.join(' ')),
  slack: makeSlack({ token, fetch: slack.fetch, timeoutMs: 300 }),
  work: async ({ text }) => { works++; return `Result for ${text}`; },
  ...extra
});

test('does the work, posts the result, and clears what the user wrote', async () => {
  assert.equal(await start(), 'done');
  assert.equal(slack.posts.length, 1);
  assert.equal(slack.posts[0].path, '/commands/fake/1');
  assert.deepEqual(slack.posts[0].body, { response_type: 'ephemeral', replace_original: false, text: 'Result for sales' });
  assert.equal(row().status, 'done');
  assert.deepEqual([row().command_text, row().result_text, row().response_url], ['removed', 'removed', 'removed']);
  assert.equal(await start(), 'done');
  assert.equal(works, 1);
  assert.equal(slack.posts.length, 1);
});

test('20 jobs for one request at the same moment do the work once', async () => {
  for (let round = 0; round < 3; round++) {
    resetRow();
    works = slack.posts.length = 0;
    // Hold every reader until all of them have seen the request as free.
    let readers = 0;
    let openGate;
    const gate = new Promise((resolve) => { openGate = resolve; });
    fake.after = async (call) => {
      if (!call.raw.includes('response_url') || readers >= 20) return;
      if (++readers === 20) openGate();
      await gate;
    };
    const results = await Promise.all(Array.from({ length: 20 }, () => start()));
    fake.after = null;
    assert.equal(readers, 20);
    assert.equal(works, 1);
    assert.equal(slack.posts.length, 1);
    assert.equal(results.filter((r) => r === 'done').length, 1);
  }
});

test('the fake does not treat a conditional UPDATE as a lock', async () => {
  const update = () => fetch(`${process.env.X_ZOHO_CATALYST_CONSOLE_URL}/baas/v1/project/1/query`, {
    method: 'POST', body: JSON.stringify({ query: "UPDATE SlackRequests SET status = 'ready' WHERE status = 'queued'" })
  }).then((res) => res.json());
  const winners = (await Promise.all(Array.from({ length: 20 }, update))).filter((r) => r.data.length === 1);
  assert.ok(winners.length > 1);
});

test('a retry after a failed post sends the saved result and does not repeat the work', async () => {
  slack.reply = () => [500, 'error'];
  assert.equal(await start(), 'again');
  assert.equal(row().status, 'ready');
  slack.reply = null;
  clock += 4 * MINUTE;
  assert.equal(await start(), 'done');
  assert.equal(works, 1);
  assert.equal(slack.posts[1].body.text, 'Result for sales');
});

test('a run that died blocks the request only until its lease ends', async () => {
  await store.claimAttempt({ key: KEY, n: 1, runId: 'dead', now: clock, leaseMs: LEASE_MS });
  clock += 4 * MINUTE;
  assert.equal(await start(), 'again');
  assert.equal(works, 0);
  clock += LEASE_MS;
  assert.equal(await start(), 'done');
  assert.equal(works, 1);
});

test('the last retry of a job comes after the lease and before the response URL expires', () => {
  const lastRetry = 3 * 4 * MINUTE; // see job_config in functions/slack_command/store.js
  assert.ok(lastRetry > LEASE_MS);
  assert.ok(lastRetry + LEASE_MS < URL_LIFE_MS);
});

test('a run that hangs ends as failed before its lease does, so that a retry can take over', async () => {
  const hanging = { ...store, getRequest: () => new Promise(() => {}) };
  assert.equal(await runInTime(KEY, { store: hanging, now: () => clock, log: (...args) => logged.push(args.join(' ')) }, 50), 'again');
  assert.match(logged.join(), /took too long/);
  assert.ok(RUN_LIMIT_MS < LEASE_MS);
  assert.ok(RUN_LIMIT_MS > WORK_LIMIT_MS + MINUTE);
  assert.ok(RUN_LIMIT_MS + 4 * MINUTE > LEASE_MS); // the first retry already finds the lease over
});

test('a job with an old copy of the request does not post again', async () => {
  const old = await store.getRequest(KEY);
  await start();
  clock += LEASE_MS + 1;
  let reads = 0;
  const slow = { ...store, getRequest: (key) => (reads++ ? store.getRequest(key) : old) };
  assert.equal(await start({ store: slow }), 'done');
  assert.equal(slack.posts.length, 1);
});

test('a claim whose reply got lost still counts as won', async () => {
  let drops = 1;
  fake.after = (call) => (call.path === '/table/SlackClaims/row' && drops-- > 0 ? 'drop' : null);
  assert.equal(await start(), 'done');
  assert.equal(works, 1);
});

test('an expired response URL is not used, and the user gets a direct message', async () => {
  clock += URL_LIFE_MS;
  assert.equal(await start({ token: BOT_TOKEN }), 'done');
  assert.equal(slack.posts.length, 1);
  assert.equal(slack.posts[0].path, '/api/chat.postMessage');
  assert.equal(slack.posts[0].auth, `Bearer ${BOT_TOKEN}`);
  assert.deepEqual(slack.posts[0].body, { channel: 'UFAKE1', text: 'Result for sales' });
});

test('a response URL that Slack refuses early also leads to a direct message', async () => {
  slack.reply = (post) => (post.path.startsWith('/commands/') ? [404, 'refused'] : null);
  assert.equal(await start({ token: BOT_TOKEN }), 'done');
  assert.equal(slack.posts.length, 2);
  assert.equal(slack.posts[0].auth, undefined); // the token only goes to the Slack API
});

test('without a bot token, or when Slack says ok: false, the request ends as undelivered and keeps the result', async () => {
  slack.reply = (post) => (post.path.startsWith('/commands/') ? [404, 'refused'] : [200, '{"ok":false,"error":"x"}']);
  for (const token of ['', BOT_TOKEN]) {
    resetRow();
    assert.equal(await start({ token }), 'undelivered');
    assert.equal(row().status, 'undelivered');
    assert.equal(row().result_text, 'Result for sales');
    assert.equal(row().response_url, 'removed');
  }
  assert.doesNotMatch(logged.join('\n'), /not-a-real|hooks\.slack|sales/);
});

test('one job never posts more often than a response URL allows', async () => {
  slack.reply = () => ['drop'];
  for (let i = 0; i < 4; i++) { assert.equal(await start(), 'again'); clock += 4 * MINUTE; }
  assert.equal(slack.posts.length, 4); // Slack allows 5
});

test('work that fails, hangs or returns nothing ends in an apology', async () => {
  // Keeps the process awake while the work hangs. AbortSignal.timeout does not do that.
  const awake = setInterval(() => {}, 1000);
  for (const work of [async () => { throw new Error('boom'); }, () => new Promise(() => {}), async () => '']) {
    resetRow();
    slack.posts.length = 0;
    assert.equal(await start({ work, workLimitMs: 50 }), 'done');
    assert.match(slack.posts[0].body.text, /did not work/);
  }
  clearInterval(awake);
});

test('shortens a very long result', async () => {
  await start({ work: async () => 'x'.repeat(20000) });
  assert.ok(slack.posts[0].body.text.length < 3100);
});

test('never posts to an address outside Slack', async () => {
  row().response_url = 'https://example.org/x';
  let called = false;
  assert.equal(await start({ slack: makeSlack({ fetch: async () => { called = true; } }) }), 'undelivered');
  assert.equal(called, false);
});

test('escapes text that Slack would read as markup', () => {
  assert.equal(escape('<!channel> & co'), '&lt;!channel&gt; &amp; co');
});

// The whole job function, with the real SDK packages against the fakes.
async function runJob(t, key = KEY) {
  t.mock.method(globalThis, 'fetch', slack.fetch);
  const out = [];
  for (const name of ['log', 'error']) t.mock.method(console, name, (...args) => out.push(args.join(' ')));
  let result;
  await job({ getJobParam: () => key }, {
    catalystHeaders: fake.catalystHeaders,
    closeWithSuccess: () => { result = 'success'; },
    closeWithFailure: () => { result = 'failure'; }
  });
  return { result, out: out.join('\n') };
}

test('the job function runs with the real SDK packages', async (t) => {
  // A saved result skips the slow demo work.
  Object.assign(row(), { received_at: String(Date.now()), result_text: 'Saved earlier', status: 'ready' });
  const { result, out } = await runJob(t);
  assert.equal(result, 'success', out);
  assert.equal(slack.posts[0].body.text, 'Saved earlier');
});

test('the job fails without leaking anything when the key is wrong or the database is out', async (t) => {
  for (const key of ["x' OR '1'='1", '', 'cd'.repeat(32)]) assert.equal((await runJob(t, key)).result, 'failure');
  fake.before = () => 'drop';
  const { result, out } = await runJob(t);
  assert.equal(result, 'failure');
  assert.doesNotMatch(out, /fake-admin-token|x-zc-|hooks\.slack/);
});
