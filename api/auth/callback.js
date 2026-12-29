'use strict';

const {
  config, CALLBACK_URL, sqlClient, ensureSchema, cookieMap, setCookie, clearCookie, digest, exchange, verifiedEmail,
  saveRefreshToken, redirect, handleError
} = require('../../lib/server');
const crypto = require('node:crypto');

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'GET') {
      res.statusCode = 405;
      return res.end('Method not allowed.');
    }
    const cookies = cookieMap(req);
    const state = req.query && req.query.state;
    const code = req.query && req.query.code;
    const sql = sqlClient();
    await ensureSchema(sql);
    if (!state || !cookies.gatp_oauth_state || state !== cookies.gatp_oauth_state) return redirect(res, '/?auth=invalid');
    const rows = await sql`DELETE FROM gatp_oauth_states WHERE state_hash = ${digest(state)} AND expires_at > ${Date.now()} RETURNING flow, email, verifier`;
    clearCookie(res, 'gatp_oauth_state');
    const oauth = rows[0];
    if (!oauth) return redirect(res, '/?auth=invalid');
    if (req.query.error || !code) return redirect(res, '/?auth=denied');
    const data = await exchange({
      code,
      grant_type: 'authorization_code',
      redirect_uri: CALLBACK_URL,
      code_verifier: oauth.verifier
    });
    const email = await verifiedEmail(data.access_token);
    const settings = config();
    if (oauth.flow === 'login') {
      if (!settings.allowed.includes(email)) return redirect(res, '/?auth=unauthorized');
      const sessionToken = crypto.randomBytes(32).toString('base64url');
      await sql`INSERT INTO gatp_sessions (token_hash, email, expires_at)
        VALUES (${digest(sessionToken)}, ${email}, ${Date.now() + 12 * 60 * 60 * 1000})`;
      setCookie(res, 'gatp_session', sessionToken, 43200);
      return redirect(res, '/?auth=login_success');
    }
    if (oauth.flow !== 'gmail' || !oauth.email || email !== settings.sender) return redirect(res, '/?auth=wrong_account');
    const sessionToken = cookies.gatp_session;
    if (!sessionToken) return redirect(res, '/?auth=signin_required');
    const sessions = await sql`SELECT email FROM gatp_sessions WHERE token_hash = ${digest(sessionToken)} AND email = ${oauth.email} AND expires_at > ${Date.now()} LIMIT 1`;
    if (!sessions[0]) return redirect(res, '/?auth=signin_required');
    if (!data.refresh_token) return redirect(res, '/?auth=no_token');
    await saveRefreshToken(sql, settings.sender, data.refresh_token);
    return redirect(res, '/?auth=success');
  } catch (error) {
    return handleError(res, error);
  }
};
