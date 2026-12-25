'use strict';

const TIMEOUT_MS = 10 * 1000;

// Each function answers 'sent', 'refused' (trying again will not help) or 'unsure' (it may or may not have arrived).
function makeSlack({ token, fetch = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  async function post(url, body, headers = {}) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
        body: JSON.stringify(body)
      });
      return { status: res.status, text: await res.text() };
    } catch {
      return { status: 0, text: '' };
    }
  }
  const verdict = (status) => {
    if (status >= 200 && status < 300) return 'sent';
    return status === 0 || status === 429 || status >= 500 ? 'unsure' : 'refused';
  };

  return {
    canMessage: Boolean(token),

    async toResponseUrl(url, text) {
      const { protocol, hostname } = new URL(url);
      if (protocol !== 'https:' || hostname !== 'hooks.slack.com') return 'refused';
      const { status } = await post(url, { response_type: 'ephemeral', replace_original: false, text });
      return verdict(status);
    },

    // https://docs.slack.dev/reference/methods/chat.postMessage takes a user ID as the channel. It needs chat:write.
    async toUser(userId, text) {
      const { status, text: reply } = await post('https://slack.com/api/chat.postMessage', { channel: userId, text },
        { authorization: `Bearer ${token}` });
      if (verdict(status) !== 'sent') return verdict(status);
      // This method answers 200 for errors too.
      try { return JSON.parse(reply).ok === true ? 'sent' : 'refused'; } catch { return 'unsure'; }
    }
  };
}

module.exports = { makeSlack };
