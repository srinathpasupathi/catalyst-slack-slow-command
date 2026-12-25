# Notes for coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Slow Slack slash command on Catalyst by Zoho. Two Node functions, two Data Store tables, one job pool.

## Layout

- `functions/slack_command`: Advanced I/O function. `verify.js` checks the signature, `command.js` has the rules, `store.js` has all SDK calls.
- `functions/slack_worker`: job function. `work.js` is the user's own work, `worker.js` has the rules, `slack.js` all calls to Slack, `store.js` all SDK calls.
- `test/fake-catalyst.js`, `test/slack.js`: local stand-ins. They know only what this repo uses.

## Commands

- Install: `npm run setup` (Node 24)
- Test: `npm test`
- Deploy: `catalyst deploy --only functions:slack_command,functions:slack_worker`. Ask the user first.

## Catalyst rules this code relies on

- `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, npm installs 0.0.x without an error. Keep the exact 1.x versions and the lockfiles.
- Always give the scope to `zcAuth.init`. In a job function pass `context`, in Advanced I/O pass `req`.
- Always pass the app to the service class, so calls run with the scope you chose.
- Jobs are submitted with `new JobScheduling(app).JOB.submitJob()`. Params are strings. A job name can only have letters, digits and underscores.
- A conditional UPDATE is not a lock; use an insert into a unique column.
- The SDK can send a write again after a connection error, so `DUPLICATE_VALUE` can be about your own row, and one submit can start two jobs. Read the row and compare `run_id`.
- ZCQL `=` ignores upper and lower case, a unique column does not. Slack IDs use both, so `request_key` is a hash of the trigger ID. Compare any other ID exactly in code.
- `retry_interval` of a job is in seconds, from 60 to 86400.
- Rows come back as `{ TableName: {...} }`. Numbers are strings.
- SDK calls have no timeout, and API errors are plain objects, not `Error`.

## Do not change

- Do not check the signature on a parsed body. It covers the raw bytes.
- Do not wait for the work in `slack_command`, and do not raise its time budget much. Slack waits 3 seconds in total.
- Do not tell the user that the work started unless the job was submitted.
- Do not remove the unique columns `request_key` and `claim_key`.
- Do not post before the result is saved, or a retry repeats the work.
- Do not put the `response_url` or the text into the job params or the logs.
- Do not log a whole SDK error. Some contain the request headers with the access token.
- `WORK_LIMIT_MS`, `RUN_LIMIT_MS`, `LEASE_MS` and `job_config` belong together: a run gives up before its lease ends, and the last retry comes after the lease and before the `response_url` expires.
- Do not put a value into ZCQL without one of the checks in `store.js`.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
