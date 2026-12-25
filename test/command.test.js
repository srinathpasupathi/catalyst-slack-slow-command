'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startFake } = require('./fake-catalyst');
const schema = require('./schema');
const { SECRET, TEAM, form, signed } = require('./slack');
const command = require('../functions/slack_command');
const { isSlackUrl } = require('../functions/slack_command/command');

let fake, server, url, logged;

before(async () => {
  fake = await startFake(schema);
  server = http.createServer((req, res) => {
    Object.assign(req.headers, fake.catalystHeaders);
    command(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
});
after(() => { fake.stop(); server.closeAllConnections(); server.close(); });
beforeEach((t) => {
  fake.tables.SlackRequests = [];
  fake.calls.length = fake.jobs.length = 0;
  fake.before = fake.after = null;
  Object.assign(process.env, { SLACK_SIGNING_SECRET: SECRET, SLACK_TEAM_ID: TEAM, JOB_POOL: 'slack_jobs' });
  logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args.join(' ')));
});

async function send(body, headers = signed({ body })) {
  const res = await fetch(url, { method: 'POST', headers, body });
  return { status: res.status, body: await res.json() };
}
const rows = () => fake.tables.SlackRequests;

test('stores the request, submits a job, and answers', async () => {
  const answer = await send(form());
  assert.equal(answer.status, 200);
  assert.equal(answer.body.response_type, 'ephemeral');
  assert.match(answer.body.text, /Working on it/);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].status, 'queued');
  assert.equal(rows()[0].command_text, 'sales');
  assert.equal(fake.jobs.length, 1);
  const [job] = fake.jobs;
  assert.deepEqual(job.params, { request_key: rows()[0].request_key });
  assert.equal(job.jobpool_name, 'slack_jobs');
  assert.equal(job.target_name, 'slack_worker');
  assert.match(job.job_name, /^\w+$/);
  assert.deepEqual(job.job_config, { number_of_retries: 3, retry_interval: 240 });
  // The response URL lets anyone post, so it must not travel with the job.
  assert.doesNotMatch(JSON.stringify(job), /hooks\.slack/);
});

test('refuses bad signatures and old timestamps without touching the database', async () => {
  const body = form();
  const now = Math.floor(Date.now() / 1000);
  const good = signed({ body });
  for (const headers of [
    {}, { ...good, 'x-slack-signature': '' }, { ...good, 'x-slack-signature': good['x-slack-signature'].replace('v0', 'v1') },
    { ...good, 'x-slack-request-timestamp': String(now - 5) }, { ...good, 'x-slack-request-timestamp': 'NaN' },
    signed({ body, secret: 'another-made-up-signing-secret' }),
    signed({ body, timestamp: now - 301 }), signed({ body, timestamp: now + 310 })
  ]) assert.equal((await send(body, headers)).status, 401);
  assert.equal((await send(body + '&text=other', good)).status, 401);
  assert.equal(fake.calls.length, 0);
});

test('a repeated request does not store or start anything new once the work has moved on', async () => {
  const body = form();
  await send(body);
  rows()[0].status = 'ready';
  const again = await send(body);
  assert.equal(again.status, 200);
  assert.equal(rows().length, 1);
  assert.equal(fake.jobs.length, 1);
});

test('a repeated request submits the job if the first one stopped before that', async () => {
  const body = form();
  fake.before = (call) => (call.path === '/job_scheduling/job' ? 'drop' : null);
  assert.match((await send(body)).body.text, /could not confirm/);
  fake.before = null;
  assert.match((await send(body)).body.text, /Working on it/);
  assert.equal(rows().length, 1);
  assert.equal(fake.jobs.length, 1);
});

test('20 copies at the same moment store one row', async () => {
  const body = form();
  const answers = await Promise.all(Array.from({ length: 20 }, () => send(body)));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(rows().length, 1);
  assert.equal(new Set(fake.jobs.map((job) => job.params.request_key)).size, 1);
});

test('trigger IDs that differ only in upper and lower case are two requests', async () => {
  await send(form({ trigger_id: '13.37.abC' }));
  rows()[0].status = 'done';
  await send(form({ trigger_id: '13.37.aBc' }));
  assert.equal(rows().length, 2);
  assert.equal(fake.jobs.length, 2);
  assert.notEqual(fake.jobs[0].params.request_key, fake.jobs[1].params.request_key);
});

test('two uses of the command are two requests, even with the same text', async () => {
  await send(form());
  await send(form());
  assert.equal(rows().length, 2);
});

test('answers in time, and does not claim success, when Catalyst is slow', async () => {
  fake.before = () => new Promise((resolve) => setTimeout(resolve, 2500));
  const started = Date.now();
  const answer = await send(form());
  assert.ok(Date.now() - started < 2200);
  assert.equal(answer.status, 200);
  assert.match(answer.body.text, /could not confirm/);
});

test('tells the user when the database is out, and logs no secrets', async () => {
  fake.before = () => 'drop';
  const answer = await send(form());
  assert.equal(answer.status, 200);
  assert.match(answer.body.text, /could not confirm/);
  assert.ok(logged.length > 0);
  assert.doesNotMatch(logged.join('\n'), /fake-admin-token|x-zc-|not-a-real|hooks\.slack/);
});

test('answers the certificate check of Slack', async () => {
  assert.equal((await send('ssl_check=1&token=x', {})).status, 200);
  assert.equal(fake.calls.length, 0);
});

test('refuses other workspaces, long texts and unknown response URLs', async () => {
  assert.match((await send(form({ team_id: 'TOTHER' }))).body.text, /not available/);
  assert.match((await send(form({ text: 'x'.repeat(1001) }))).body.text, /at most 1000/);
  for (const bad of ['https://example.org/x', 'http://hooks.slack.com/x', 'https://hooks.slack.com.example.org/x',
    'https://hooks.slack.com:8443/x', 'https://a@hooks.slack.com/x', '']) {
    assert.equal(isSlackUrl(bad), false, bad);
    assert.equal((await send(form({ response_url: bad }))).status, 400);
  }
  assert.equal((await send(form({ trigger_id: '' }))).status, 400);
  assert.equal(rows().length, 0);
});

test('fails clearly for other methods, large bodies and a missing configuration', async () => {
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await send('x'.repeat(64 * 1024 + 1))).status, 413);
  process.env.SLACK_SIGNING_SECRET = 'replace-me';
  assert.equal((await send(form())).status, 500);
  process.env.SLACK_SIGNING_SECRET = SECRET;
  process.env.SLACK_TEAM_ID = 'replace-me';
  assert.equal((await send(form())).status, 500);
  assert.equal(rows().length, 0);
});
