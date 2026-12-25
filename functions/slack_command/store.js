'use strict';

const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { JobScheduling } = require('@zcatalyst/job-scheduling');

const TABLE = 'SlackRequests';

module.exports = async function openStore(req, { jobPool }) {
  if (!/^\w{1,100}$/.test(jobPool || '')) throw new Error('JOB_POOL is not set');
  // Admin scope, because Slack is not a signed-in Catalyst user. The signature was checked before this.
  // Always pass the app to the service class, so calls run with the scope you chose.
  const app = await zcAuth.init(req, { scope: 'admin' });
  const db = new Datastore(app);
  const jobs = new JobScheduling(app);

  return {
    insertRequest: (row) => db.table(TABLE).insertRow(row),

    async requestStatus(key) {
      if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Unexpected request key');
      const [row] = await db.executeZCQLQuery(`SELECT status FROM ${TABLE} WHERE request_key = '${key}'`);
      return row && row[TABLE].status;
    },

    // Only the key goes into the job. The response URL lets anyone post, so it stays in the table.
    submitJob: (key) => jobs.JOB.submitJob({
      job_name: `slack_${key.slice(0, 12)}`,
      jobpool_name: jobPool,
      target_type: 'Function',
      target_name: 'slack_worker',
      params: { request_key: key },
      // The interval is in seconds. Together the retries stay inside the 30 minutes of the response URL,
      // and the last one comes after the lease of a worker that died (see LEASE_MS in slack_worker).
      job_config: { number_of_retries: 3, retry_interval: 4 * 60 }
    })
  };
};
