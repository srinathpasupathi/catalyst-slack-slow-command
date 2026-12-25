'use strict';

const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const REQUESTS = 'SlackRequests';
const CLAIMS = 'SlackClaims';
const COLUMNS = 'ROWID, user_id, command_text, response_url, status, attempts, received_at, result_text';

// Everything that goes into a query passes one of these.
const checked = (pattern, what) => (value) => {
  if (!pattern.test(String(value))) throw new Error(`Unexpected ${what}`);
  return String(value);
};
const requestKey = checked(/^[0-9a-f]{64}$/, 'request key');
const int = checked(/^\d{1,9}$/, 'number');

module.exports = async function openStore(context) {
  // Admin scope, because a job has no signed-in user.
  // Always pass the app to the service class, so calls run with the scope you chose.
  const app = await zcAuth.init(context, { scope: 'admin' });
  const db = new Datastore(app);
  const selectOne = async (table, sql) => {
    const [row] = await db.executeZCQLQuery(sql);
    return row && row[table];
  };

  return {
    async getRequest(key) {
      const row = await selectOne(REQUESTS, `SELECT ${COLUMNS} FROM ${REQUESTS} WHERE request_key = '${requestKey(key)}'`);
      return row && {
        id: row.ROWID,
        userId: row.user_id,
        text: row.command_text || '',
        responseUrl: row.response_url,
        status: row.status,
        attempts: Number(row.attempts),
        receivedAt: Number(row.received_at),
        result: row.result_text || null
      };
    },

    // Takes attempt number n. claim_key is unique, so only one run can insert it.
    // A conditional UPDATE is not a lock; use an insert into a unique column.
    async claimAttempt({ key, n, runId, now, leaseMs }) {
      const claimKey = `${requestKey(key)}-${int(n)}`;
      try {
        await db.table(CLAIMS).insertRow({ claim_key: claimKey, run_id: runId, claimed_at: now });
        return 'won';
      } catch (err) {
        // Taken, or a real failure? Look at the row to find out.
        const row = await selectOne(CLAIMS, `SELECT run_id, claimed_at FROM ${CLAIMS} WHERE claim_key = '${claimKey}'`);
        if (!row) throw err;
        // The insert went through but its reply got lost, and the SDK sent it again.
        if (row.run_id === runId) return 'won';
        return Number(row.claimed_at) + leaseMs > now ? 'held' : 'expired';
      }
    },

    // Only the run that holds the claim calls this.
    updateRequest: ({ id, ...columns }) => db.table(REQUESTS).updateRow({ ROWID: id, ...columns })
  };
};
