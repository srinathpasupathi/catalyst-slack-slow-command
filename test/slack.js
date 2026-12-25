'use strict';

const http = require('http');
const { createHmac } = require('crypto');

// Made up, and without the format of real ones.
const SECRET = 'not-a-real-signing-secret';
const BOT_TOKEN = 'not-a-real-bot-token';
const TEAM = 'TFAKE1';
const RESPONSE_URL = 'https://hooks.slack.com/commands/fake/1';

let counter = 0;
const form = (extra = {}) => new URLSearchParams({
  team_id: TEAM, user_id: 'UFAKE1', command: '/report', text: 'sales', trigger_id: `trigger-${++counter}`,
  response_url: RESPONSE_URL, ...extra
}).toString();

function signed({ body, secret = SECRET, timestamp = Math.floor(Date.now() / 1000) }) {
  return {
    'content-type': 'application/x-www-form-urlencoded',
    'x-slack-request-timestamp': String(timestamp),
    'x-slack-signature': 'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')
  };
}

// A stand-in for the two Slack addresses that the worker posts to.
async function startSlack() {
  const slack = { posts: [], reply: null };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const post = { path: req.url, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks)) };
    slack.posts.push(post);
    const [status, text] = (slack.reply && slack.reply(post)) || [200, post.path.startsWith('/api/') ? '{"ok":true}' : 'ok'];
    if (status === 'drop') return req.socket.destroy();
    res.writeHead(status);
    res.end(text);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  // The code only accepts Slack addresses, so the tests turn them into this server at the last moment.
  const realFetch = globalThis.fetch;
  slack.fetch = (url, options) => realFetch(String(url).replace(/^https:\/\/(hooks\.)?slack\.com/, origin), options);
  slack.stop = () => { server.closeAllConnections(); server.close(); };
  return slack;
}

module.exports = { SECRET, BOT_TOKEN, TEAM, RESPONSE_URL, form, signed, startSlack };
