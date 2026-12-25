'use strict';

const { makeSlack } = require('./slack');
const { runInTime } = require('./worker');
const openStore = require('./store');
const work = require('./work');

module.exports = async (jobRequest, context) => {
  try {
    const outcome = await runInTime(jobRequest.getJobParam('request_key'), {
      store: await openStore(context),
      slack: makeSlack({ token: process.env.SLACK_BOT_TOKEN }),
      work,
      now: Date.now,
      log: console.error
    });
    console.log('Job finished', outcome);
    // A failed job is run again (see job_config in slack_command). After 'undelivered' that finds nothing left to do.
    if (outcome === 'done') context.closeWithSuccess(); else context.closeWithFailure();
  } catch (err) {
    // SDK errors can be plain objects and can carry request headers. Log these two fields only.
    console.error('Job failed', err && err.code, err && err.message);
    context.closeWithFailure();
  }
};
