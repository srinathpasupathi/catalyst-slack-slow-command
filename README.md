# Slow Slack slash command on Catalyst by Zoho

A Slack slash command that answers at once, does the slow work in a Catalyst by Zoho job, and posts the result back.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

**Not tested with Slack.** No real Slack workspace was used. The Catalyst side was tested live with signed, made-up requests and a small stand-in for the Slack addresses. See [Status](#status).

Slack waits [3 seconds](https://docs.slack.dev/interactivity/implementing-slash-commands) for an answer to a slash command. After that the user sees an error, even if your work finishes later. This example:

- Checks the Slack signature and the timestamp, stores the request, starts a job and answers.
- Lets the job work for up to 5 minutes and posts the result to the `response_url` from Slack.
- Handles repeated requests, a job that fails halfway, and a result that Slack did not take the first time.
- Sends a direct message instead when the `response_url` has expired, if you give it a bot token.

## Status

- **Live, on 25 December 2026, in the Development environment of one Catalyst project (India):** signature checks, answer times after a quiet period and warm, the job and its post to a stand-in for Slack, repeated commands, 20 overlapping runs of one job, and job retries. [RESULTS.md](RESULTS.md) has the numbers.
- **Locally:** 31 automated tests on Node 24, with the real SDK packages against small fakes of Catalyst and Slack on localhost.
- **Not tested:** anything with a real Slack workspace. That includes the command itself, a real `response_url`, direct messages, and the time between Slack's servers and your function. The Production environment was not tested either.

## How it fits together

```
Slack --> Advanced I/O function slack_command --> Data Store: SlackRequests
  ^          signature, store, start job, answer          |
  |                      |                                |
  |                      v                                |
  +--------- Job function slack_worker -------------------+
  result       work.js, then post        |
                                         +--> Data Store: SlackClaims
```

Your own code goes into `functions/slack_worker/work.js`. The demo waits 10 seconds and repeats your text.

## Quickest way

Clone this repo, open it in Claude Code, Codex or Cursor, and paste the prompt from [PROMPT.md](PROMPT.md).

## Doing it yourself

You need a Catalyst project, a Slack workspace where you can install an app, Node 24 and the Catalyst CLI (`npm install -g zcatalyst-cli`, then `catalyst login`).

1. In the Catalyst console, open Data Store and create two tables. The names have to match exactly.

   `SlackRequests`

   | Column | Type | Settings |
   |---|---|---|
   | `request_key` | Var Char, 64 | Is Mandatory, **Is Unique** |
   | `user_id` | Var Char, 30 | Is Mandatory |
   | `command_text` | Text | |
   | `response_url` | Text | Is Mandatory |
   | `status` | Var Char, 20 | Is Mandatory. `queued`, `ready`, `done` or `undelivered` |
   | `attempts` | Int | |
   | `received_at` | BigInt | |
   | `result_text` | Text | |
   | `finished_at` | BigInt | |

   `SlackClaims`

   | Column | Type | Settings |
   |---|---|---|
   | `claim_key` | Var Char, 80 | Is Mandatory, **Is Unique** |
   | `run_id` | Var Char, 36 | Is Mandatory |
   | `claimed_at` | BigInt | |

   Times are in milliseconds since 1970.

2. In the console, open Job Scheduling and create a [job pool](https://docs.catalyst.zoho.com/en/job-scheduling/help/implementation/create-jobpool/) of type Function with the name `slack_jobs`. Its memory [must be higher](https://docs.catalyst.zoho.com/en/job-scheduling/help/jobpool/key-concepts/) than the memory of `slack_worker`. It also decides how many jobs run at the same time: 1024 MB is room for four jobs of 256 MB. The others wait.

3. [Create a Slack app](https://api.slack.com/apps) for your workspace. You find the signing secret under Basic Information.

4. Link the folder to your project. Check afterwards that the content of `catalyst.json` is unchanged. The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

   ```sh
   catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
   ```

5. Copy the two configs and fill them in. Both copies are in `.gitignore`.

   ```sh
   cp functions/slack_command/catalyst-config.example.json functions/slack_command/catalyst-config.json
   cp functions/slack_worker/catalyst-config.example.json functions/slack_worker/catalyst-config.json
   ```

   | Variable | Meaning |
   |---|---|
   | `SLACK_SIGNING_SECRET` | From step 3 |
   | `SLACK_TEAM_ID` | The ID of your workspace. It starts with `T`. Others are refused |
   | `JOB_POOL` | The name of the job pool |
   | `SLACK_BOT_TOKEN` | Optional, for the direct message after a `response_url` has expired. The app needs the scope `chat:write` |

6. Install, test and deploy.

   ```sh
   npm run setup
   npm test
   catalyst deploy --only functions:slack_command,functions:slack_worker
   ```

7. In the Slack app, open Slash Commands and create a command, for example `/report`. The Request URL is the URL of `slack_command`. Then install the app to your workspace.

8. Type `/report sales` in Slack. You see "Working on it" and, after about 10 seconds and the time the job needs to start, the result.

## What happens when something goes wrong

| Case | What happens |
|---|---|
| The same request arrives twice | It has the same `trigger_id`, so it is stored once. The [command docs](https://docs.slack.dev/interactivity/implementing-slash-commands) do not say if Slack repeats a command, so the code is ready for it |
| The function stops after storing the request and before starting the job | A repeated request starts the job. If none comes, no result arrives. The user was not told that the work started |
| Catalyst is slow | After 1.5 seconds the user is told that the start could not be confirmed |
| Two jobs run for one request | Only one can insert the claim for an attempt |
| The work fails or takes more than 5 minutes | The user gets an apology. The work is not repeated |
| A run fails halfway, or a call to Catalyst hangs | The run ends as failed after at most 7 minutes. A retry takes over once 8 minutes have passed, so after 8 to 12 minutes. If the result was not saved yet, the work runs again |
| The whole process of the job dies | **The result can come too late or not at all.** In a test, Catalyst ended two such jobs after 15 minutes and ran them again about 28 minutes after their first start. The `response_url` is about to expire then. With a bot token the user still gets a direct message. Without one, the user has to run the command again |
| Slack does not answer, or answers 429 or 5xx | The job is run again after 4 minutes, up to 3 times. The saved result is used. If the last try fails too, the row stays `ready` with the result in it |
| The `response_url` is more than 29 minutes old, or Slack refuses it | A direct message if there is a bot token. Otherwise the request ends as `undelivered`, and the result stays in the table |

**The user can get the same result twice.** If Slack takes the message but its answer gets lost, the job cannot know and posts again. The Slack docs show no way to rule this out for a `response_url`. For the same reason, make your work safe to repeat.

## API

`slack_command` is public, because Slack cannot sign in to Catalyst. The signature is the only check, and nothing is stored before it.

Send a signed test command without Slack:

```sh
SLACK_SECRET=YOUR_SIGNING_SECRET TEAM_ID=YOUR_TEAM_ID npm run send -- YOUR_SLACK_COMMAND_FUNCTION_URL
```

It prints the answer and the time it took. The `response_url` in this test is made up, so no result arrives.

A request without a valid signature is refused:

```sh
curl -i -X POST YOUR_SLACK_COMMAND_FUNCTION_URL -d 'command=/report'
```

```
HTTP/1.1 401
{"error":"invalid_signature"}
```

## Things that can catch you out

- **Node 20 breaks this without an error.** The `@zcatalyst/*` 1.x packages need Node 22 or later. On Node 20, npm installs 0.0.x versions instead and says nothing. Use Node 24 and `npm run setup`, which uses the lockfiles.
- **A cold start counts towards the 3 seconds.** Measured on 25 December 2026 in the Development environment, from one client: 0.57 to 0.75 seconds for the first request after 14 to 31 quiet minutes, and 0.11 to 0.16 seconds after that. Slack's servers may be further away from your data centre than that test was. Run the test command above after a quiet hour and look at the time. If the first one is too slow, the user sees an error from Slack, but the work can still run and its result still arrives.
- **A `response_url` works [5 times within 30 minutes](https://docs.slack.dev/interactivity/handling-user-interaction).** The job posts once in each run, so at most 4 times. Slack does not document what it answers after that, so every other 4xx answer counts as expired.
- **Slack answers 200 even when a direct message fails.** The code checks `ok` in the reply of [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage).
- **A `response_url` is a secret for 30 minutes.** Anyone who has it can post. It is kept out of the logs and out of the job, and removed from the table when the request ends.
- **Escape what users type.** Slack reads `&`, `<` and `>` as markup. `work.js` shows how.
- **A long wait in the job pool also counts.** If many jobs are waiting, the 30 minutes can pass before yours starts. Every repeated request adds a job too.
- **Catalyst can answer 429 before your code runs**, when too many functions run at once. Slack then shows an error, and the user has to run the command again.
- **Some column names are reserved.** The Data Store refuses a column with the name `result`, so this one is `result_text`.
- **The tables grow.** Finished rows keep the user ID and the times. Delete old rows from both tables if you do not need them.
- **A deploy replaces the environment variables** with those in `catalyst-config.json`. Keep the file complete.

## When not to use this

- Your work always takes less than about a second. Answer directly.
- Your work takes more than 5 minutes. You can raise the limit in `worker.js`, but then you also have to raise the lease and the job retries. A job function [stops after 15 minutes](https://docs.catalyst.zoho.com/en/serverless/help/functions/job-functions/) by default.
- You publish the app for many workspaces. This example knows one workspace and has no OAuth flow.
- The command changes something that must happen only once, such as a payment. Add your own protection in `work.js`.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-cron-heartbeat](https://github.com/srinathpasupathi/catalyst-cron-heartbeat): get an alert when a scheduled job did not run
- [catalyst-feed-digest](https://github.com/srinathpasupathi/catalyst-feed-digest): read RSS and Atom feeds and make one digest a day
- [catalyst-page-analytics](https://github.com/srinathpasupathi/catalyst-page-analytics): count page views on a small website without storing who came
- [catalyst-scheduled-reports](https://github.com/srinathpasupathi/catalyst-scheduled-reports): email a daily or weekly report from a table, once per period

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

[MIT](LICENSE)
