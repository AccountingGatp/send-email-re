'use strict';

const { config, sqlClient, ensureSchema, currentSession, sendJson, handleError } = require('../lib/server');

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed.' });
    const settings = config();
    if (!settings.ready) {
      return sendJson(res, 200, { configured: false, authenticated: false, user: '', connected: false, sender: '', sent: {} });
    }
    const sql = sqlClient();
    await ensureSchema(sql);
    const user = await currentSession(req, sql);
    if (!user) {
      return sendJson(res, 200, { configured: true, authenticated: false, user: '', connected: false, sender: '', sent: {} });
    }
    const [tokens, history] = await Promise.all([
      sql`SELECT token_id FROM gatp_gmail_tokens WHERE token_id = 'primary' AND sender = ${settings.sender} LIMIT 1`,
      sql`SELECT request_id, message_id, sent_at FROM gatp_sent_emails WHERE sender = ${settings.sender} AND status = 'sent' ORDER BY sent_at DESC LIMIT 1000`
    ]);
    const sent = {};
    for (const row of history) sent[row.request_id] = { sentAt: new Date(row.sent_at).toISOString(), id: row.message_id };
    return sendJson(res, 200, {
      configured: true,
      authenticated: true,
      user: user.email,
      connected: !!(tokens[0] || process.env.GMAIL_REFRESH_TOKEN),
      sender: settings.sender,
      sent
    });
  } catch (error) {
    return handleError(res, error);
  }
};
