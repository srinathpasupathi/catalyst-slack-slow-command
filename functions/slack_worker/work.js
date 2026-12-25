'use strict';

const { setTimeout: sleep } = require('timers/promises');

// Slack reads &, < and > as markup. Escape them, so that text from a user cannot mention a whole channel.
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Put your slow work here. Return the text to post, and stop when the signal aborts.
// It can run again if the function dies before the result is saved, so make it safe to repeat.
module.exports = async function work({ text, signal }) {
  await sleep(10 * 1000, undefined, { signal });
  return `This took 10 seconds. You asked for: ${escape(text) || '(nothing)'}`;
};
module.exports.escape = escape;
