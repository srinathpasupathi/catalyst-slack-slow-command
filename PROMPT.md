# Setup prompt

Open this folder in Claude Code, Codex or Cursor on a machine with Node 24 and the Catalyst CLI, and paste this:

```text
Set up this Slack slash command in my own Catalyst by Zoho project. Read README.md and AGENTS.md first.

1. Check that Node is version 22 or later, that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run.
2. Show me my Catalyst projects and ask which one to use. Do not pick one yourself. Run catalyst init for it and keep the existing catalyst.json.
3. Create the two tables exactly as in README.md. If you cannot create tables, give me the steps for the console and wait. Check with me that request_key and claim_key are unique columns.
4. Guide me through the job pool slack_jobs in the console.
5. Guide me through creating the Slack app. Ask me if I want direct messages when a result comes too late. Only then do I need a bot token with chat:write.
6. Copy both catalyst-config.example.json files to catalyst-config.json in the same folders. I will enter the signing secret and the bot token myself. Do not ask me to paste them into this chat, and do not commit these files.
7. Ask me what the command should do and write it in functions/slack_worker/work.js. Keep the escaping, stop when the signal aborts, and make it safe to run twice. Add a test. If I do not know yet, keep the demo.
8. Run npm run setup and npm test. Stop if a test fails.
9. Tell me what will be deployed and where, and ask me before you run: catalyst deploy --only functions:slack_command,functions:slack_worker
10. Guide me through creating the slash command in Slack with the URL of slack_command, and installing the app.
11. Help me try the command. Then measure the answer time with npm run send after the function has been idle for a while, and tell me if it is close to 3 seconds.
```
