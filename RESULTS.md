# Test results

Measured on 25 December 2026 in the Development environment of one Catalyst project, with made-up commands.
These are observations from one short session, not guarantees.

**No real Slack workspace was used.** Requests were signed with a throwaway secret. A second function in the same project stood in for `hooks.slack.com` and `slack.com/api`, so these results say nothing about how Slack itself answers.

| | |
|---|---|
| Data centre | India |
| Functions | `node24` stack, 256 MB |
| Job pool | 1024 MB |
| Packages | `@zcatalyst/auth` 1.0.1, `@zcatalyst/datastore` 1.0.0, `@zcatalyst/job-scheduling` 1.0.1 |
| Change for the test | The worker sent its posts to the stand-in instead of to Slack |

## Time to answer

Slack waits 3 seconds. Each time is for a full request from one client: signature check, one row stored, one job submitted, answer. Four extra copies of `slack_command` gave more than one first request for each quiet period.

| | Milliseconds |
|---|---|
| First request after a deploy | 721, 579, 560, 632 |
| First request after 14 quiet minutes | 750, 591 |
| First request after 17 quiet minutes | 636, 584 |
| First request after 31 quiet minutes | 720, 573 |
| The requests right after those | 114 to 140 |

The way from Slack's servers to the function is not part of this.

## Requests

| Request | Answer |
|---|---|
| Signed command | `200`, "Working on it. I will post the result here." |
| No headers, text added after signing, wrong secret, `v1` instead of `v0`, timestamp 301 seconds or 10 minutes old, timestamp 10 minutes ahead | `401 {"error":"invalid_signature"}` for each |
| Signed, from another workspace | `200`, "This command is not available in this workspace." |
| Signed, `response_url` outside Slack | `400 {"error":"bad_request"}` |
| Signed, 1,001 characters of text | `200`, "Please use at most 1000 characters." |
| Signed, 70 KB | `413 {"error":"body_too_large"}` |
| `ssl_check=1` | `200 {}` |
| `GET` | `405 {"error":"method_not_allowed"}` |

## Jobs and posts

| Test | Result |
|---|---|
| One command | One post, 10 to 12 seconds after the command when the pool was free. The work itself takes 10 seconds |
| Text with `<!channel>`, `&`, accents, Japanese and an emoji | Posted, with the markup escaped |
| The same command 3 times in a row | One row, one post |
| The same command 20 times at once, 3 rounds | One post in each round. 2 to 5 of the 20 got a 429 from the platform |
| 20 overlapping runs of one job, 6 rounds | The work ran once and one post was made in each round |
| Stand-in answers 500 once | Posted again 4 minutes and 1 second later, without repeating the work |
| Stand-in never answers in time | 4 posts, each about 4 minutes after the last. The row stays `ready` |
| Stand-in answers 404, no bot token | `undelivered`, the result stays in the table |
| Stand-in answers 404, with a made-up bot token | One call to `chat.postMessage` with the user ID and the result |
| Many jobs waiting while others blocked the pool | Some waited up to 80 seconds before they started |
| A run that passes its time limit, with the limit set to 5 seconds for this test | It ended without a post. A retry took over after the lease, and the one post came 8 minutes and 17 seconds after the command |

The row about 20 overlapping runs used the repo's own database and worker code inside one function, with a short piece of work and a stub in place of the post.

The 429 came before the function ran:

```
429 {"status":"failure","data":{"message":"Concurrency limit reached for the feature FUNCTIONS","error_code":"TOO_MANY_REQUESTS"}}
```

Other tests were running in the same project.

## How Catalyst repeats a job

A small extra job function, with `number_of_retries` 2 and `retry_interval` 60:

| The job | What happened |
|---|---|
| Calls `closeWithFailure()` | Run again after 64 and 61 seconds, then no more |
| Throws an error | Run again after 65 and 61 seconds, then no more |
| Never ends | Ended by Catalyst after 15 minutes as a timeout. Run again 27 minutes after its first start |
| Ends its own process | The same, 28 minutes after its first start |

So the interval is in seconds. A smaller value is refused:

```
retry interval should be within 60s (1 minute) to 86400s (24 hours)
```

## Not tested live

- Slack itself: the command, a real `response_url`, and direct messages.
- Lost database replies. Local tests cover them.
- The Production environment and other data centres.
