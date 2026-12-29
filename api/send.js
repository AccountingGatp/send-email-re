'use strict';

const {
  config, sqlClient, ensureSchema, requireSameOrigin, readJson, requireSession,
  ensureConfiguration, accessToken, makeMessage, requestGoogle, sendJson, httpError, handleError
} = require('../lib/server');

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' });
    requireSameOrigin(req);
    ensureConfiguration();
    const sql = sqlClient();
    await ensureSchema(sql);
    await requireSession(req, sql);
    const input = await readJson(req);
    if (!input || typeof input !== 'object' || !/^\d{4}-(0[1-9]|1[0-2])\|(7|9)$/.test(input.requestId || '')) {
      throw httpError(400, 'Invalid statement period or entity.');
    }
    const settings = config();
    const raw = makeMessage(input, settings.sender);
    const token = await accessToken(sql);
    const reserved = await sql`INSERT INTO gatp_sent_emails (request_id, sender, status, attempted_at)
      VALUES (${input.requestId}, ${settings.sender}, 'attempted', NOW())
      ON CONFLICT (sender, request_id) DO NOTHING RETURNING request_id`;
    if (!reserved.length) {
      const existing = await sql`SELECT status, message_id, sent_at FROM gatp_sent_emails WHERE sender = ${settings.sender} AND request_id = ${input.requestId} LIMIT 1`;
      if (existing[0] && existing[0].status === 'sent') {
        return sendJson(res, 200, { status: 'sent', id: existing[0].message_id, sentAt: new Date(existing[0].sent_at).toISOString(), alreadySent: true });
      }
      throw httpError(409, 'A previous send attempt needs review. Check Gmail Sent before retrying.');
    }
    let result;
    try {
      result = await requestGoogle('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw })
      });
    } catch (error) {
      throw httpError(502, 'Gmail did not confirm the send. Check Gmail Sent before retrying.');
    }
    if (!result.response.ok) {
      if (result.response.status >= 400 && result.response.status < 500 && result.response.status !== 408) {
        await sql`DELETE FROM gatp_sent_emails WHERE sender = ${settings.sender} AND request_id = ${input.requestId} AND status = 'attempted'`;
        if (result.response.status === 401) throw httpError(401, 'Gmail authorization expired. Reconnect Gmail.');
        if (result.response.status === 403) throw httpError(403, 'Gmail rejected the request. Check Gmail API access and authorization.');
        throw httpError(502, 'Gmail rejected the request (HTTP ' + result.response.status + ').');
      }
      throw httpError(502, 'Gmail did not confirm the send. Check Gmail Sent before retrying.');
    }
    if (!result.data.id) throw httpError(502, 'Gmail did not return a message ID. Check Gmail Sent before retrying.');
    const saved = await sql`UPDATE gatp_sent_emails SET status = 'sent', sent_at = NOW(), message_id = ${result.data.id}
      WHERE sender = ${settings.sender} AND request_id = ${input.requestId} AND status = 'attempted' RETURNING sent_at`;
    if (!saved[0]) throw httpError(502, 'Gmail accepted the email, but its send record could not be confirmed. Check Gmail Sent.');
    return sendJson(res, 200, { status: 'sent', id: result.data.id, sentAt: new Date(saved[0].sent_at).toISOString() });
  } catch (error) {
    return handleError(res, error);
  }
};
