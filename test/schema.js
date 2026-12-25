'use strict';

// The two tables from the README.
const int = { type: 'int' };
module.exports = {
  SlackRequests: {
    request_key: { max: 64, unique: true, mandatory: true },
    user_id: { max: 30, mandatory: true },
    command_text: { max: 10000 },
    response_url: { max: 10000, mandatory: true },
    status: { max: 20, mandatory: true },
    attempts: int,
    received_at: int,
    result_text: { max: 10000 },
    finished_at: int
  },
  SlackClaims: {
    claim_key: { max: 80, unique: true, mandatory: true },
    run_id: { max: 36, mandatory: true },
    claimed_at: int
  }
};
