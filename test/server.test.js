'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { makeMessage, digest } = require('../lib/server');

test('builds a Gmail MIME message with validated To and CC recipients', () => {
  const raw = makeMessage({
    to: 'client@example.com, finance@example.com',
    cc: 'reviewer@example.com',
    subject: 'ADI 7 - March 2026',
    body: 'Hello,\nStatement attached.'
  }, 'statements@example.com');
  const message = Buffer.from(raw, 'base64url').toString('utf8');

  assert.match(message, /From: statements@example\.com/);
  assert.match(message, /To: client@example\.com,\r\n finance@example\.com/);
  assert.match(message, /Cc: reviewer@example\.com/);
  assert.match(message, /Content-Transfer-Encoding: base64/);
  assert.match(message, /SGVsbG8sDQpTdGF0ZW1lbnQgYXR0YWNoZWQu/);
});

test('rejects invalid addresses and header injection in subjects', () => {
  assert.throws(() => makeMessage({
    to: 'valid@example.com\r\nBcc: attacker@example.com',
    subject: 'Statement',
    body: 'Hello'
  }, 'statements@example.com'), /valid email addresses/);
  assert.throws(() => makeMessage({
    to: 'client@example.com',
    subject: 'Statement\r\nBcc: attacker@example.com',
    body: 'Hello'
  }, 'statements@example.com'), /valid subject and message/);
});

test('hashes sessions using the configured application secret', () => {
  const prior = process.env.APP_SESSION_SECRET;
  try {
    process.env.APP_SESSION_SECRET = 'first-secret';
    const first = digest('session-token');
    assert.equal(digest('session-token'), first);
    process.env.APP_SESSION_SECRET = 'second-secret';
    assert.notEqual(digest('session-token'), first);
  } finally {
    if (prior === undefined) delete process.env.APP_SESSION_SECRET;
    else process.env.APP_SESSION_SECRET = prior;
  }
});
