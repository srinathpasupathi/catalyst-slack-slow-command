'use strict';

// Sends one signed, made-up command to your function, without Slack:
//   SLACK_SECRET=... TEAM_ID=... node test/send.js YOUR_FUNCTION_URL
// Its response URL is not a real one, so no result arrives. Use Slack itself to see one.
const { form, signed } = require('./slack');

const { SLACK_SECRET, TEAM_ID } = process.env;
const [url] = process.argv.slice(2);
if (!url || !SLACK_SECRET || !TEAM_ID) {
  console.error('Usage: SLACK_SECRET=... TEAM_ID=... node test/send.js YOUR_FUNCTION_URL');
  process.exit(1);
}
const body = form({ team_id: TEAM_ID, trigger_id: `sample-${Date.now()}` });

(async () => {
  for (const label of ['First request', 'Same request again']) {
    const started = Date.now();
    const res = await fetch(url, { method: 'POST', headers: signed({ body, secret: SLACK_SECRET }), body });
    console.log(`${label}: ${res.status} in ${Date.now() - started} ms: ${await res.text()}`);
  }
})();
