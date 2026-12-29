'use strict';

const { sqlClient, ensureSchema, requireSameOrigin, readJson, cookieMap, digest, clearCookie, sendJson, handleError } = require('../../lib/server');

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' });
    requireSameOrigin(req);
    await readJson(req);
    const sql = sqlClient();
    await ensureSchema(sql);
    const token = cookieMap(req).gatp_session;
    if (token) await sql`DELETE FROM gatp_sessions WHERE token_hash = ${digest(token)}`;
    clearCookie(res, 'gatp_session');
    return sendJson(res, 200, { ok: true });
  } catch (error) {
    return handleError(res, error);
  }
};
