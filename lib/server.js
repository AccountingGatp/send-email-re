'use strict';

const crypto = require('node:crypto');
const { neon } = require('@neondatabase/serverless');

const APP_URL = (process.env.APP_BASE_URL || 'https://send-email-re.vercel.app').replace(/\/+$/, '');
const CALLBACK_URL = APP_URL + '/api/auth/callback';
const SCOPES = 'openid email https://www.googleapis.com/auth/gmail.send';
const ADDRESS = /^[a-zA-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
let schemaReady;
let accessCache;

function config() {
  const sender = (process.env.GMAIL_SENDER_EMAIL || '').trim().toLowerCase();
  const allowed = (process.env.GATP_ALLOWED_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  const clientId = (process.env.GMAIL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GMAIL_CLIENT_SECRET || '').trim();
  const appUrl = process.env.APP_BASE_URL || 'https://send-email-re.vercel.app';
  return {
    sender,
    allowed,
    ready: !!(
      clientId &&
      clientSecret &&
      ADDRESS.test(sender) &&
      allowed.length &&
      (process.env.DATABASE_URL || process.env.POSTGRES_URL) &&
      process.env.APP_SESSION_SECRET &&
      process.env.TOKEN_ENCRYPTION_KEY &&
      /^https:\/\/[^/]+$/.test(appUrl)
    )
  };
}

function sqlClient() {
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connectionString) throw httpError(503, 'Persistent database is not configured.');
  return neon(connectionString);
}

async function ensureSchema(sql) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS gatp_oauth_states (
        state_hash TEXT PRIMARY KEY, flow TEXT NOT NULL, email TEXT,
        verifier TEXT NOT NULL, expires_at BIGINT NOT NULL
      )`;
      await sql`CREATE TABLE IF NOT EXISTS gatp_sessions (
        token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at BIGINT NOT NULL
      )`;
      await sql`CREATE TABLE IF NOT EXISTS gatp_gmail_tokens (
        token_id TEXT PRIMARY KEY, sender TEXT NOT NULL, ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL, auth_tag TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS gatp_sent_emails (
        request_id TEXT NOT NULL, sender TEXT NOT NULL, status TEXT NOT NULL, attempted_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (sender, request_id),
        sent_at TIMESTAMPTZ, message_id TEXT
      )`;
    })().catch(error => {
      schemaReady = undefined;
      throw error;
    });
  }
  await schemaReady;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendJson(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(JSON.stringify(value));
}

function redirect(res, path) {
  res.statusCode = 303;
  res.setHeader('Location', APP_URL + path);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end();
}

function cookieMap(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(part => {
    const split = part.trim().indexOf('=');
    return split < 0 ? ['', ''] : [part.slice(0, split).trim(), decodeURIComponent(part.slice(split + 1).trim())];
  }).filter(part => part[0]));
}

function setCookie(res, name, value, maxAge) {
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
  const existing = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', existing ? [...(Array.isArray(existing) ? existing : [existing]), cookie] : cookie);
}

function clearCookie(res, name) {
  setCookie(res, name, '', 0);
}

function digest(value) {
  return crypto.createHmac('sha256', process.env.APP_SESSION_SECRET || '').update(value).digest('hex');
}

function encryptionKey() {
  let key;
  try {
    key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || '', 'base64');
  } catch {
    key = Buffer.alloc(0);
  }
  if (key.length !== 32) throw httpError(503, 'TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return key;
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), authTag: cipher.getAuthTag().toString('base64') };
}

function decrypt(row) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(row.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(row.auth_tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(row.ciphertext, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw httpError(500, 'Stored Gmail credentials could not be decrypted. Check TOKEN_ENCRYPTION_KEY.');
  }
}

function requireSameOrigin(req) {
  const origin = req.headers.origin;
  if (origin !== APP_URL || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw httpError(403, 'A same-origin JSON request is required.');
  }
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      throw httpError(400, 'Invalid JSON request.');
    }
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 120000) throw httpError(413, 'Request too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'Invalid JSON request.');
  }
}

async function currentSession(req, sql) {
  const token = cookieMap(req).gatp_session;
  if (!token) return null;
  const rows = await sql`SELECT email FROM gatp_sessions WHERE token_hash = ${digest(token)} AND expires_at > ${Date.now()} LIMIT 1`;
  return rows[0] || null;
}

async function requireSession(req, sql) {
  const session = await currentSession(req, sql);
  if (!session) throw httpError(401, 'Sign in with an authorized GATP Google account first.');
  return session;
}

function ensureConfiguration() {
  if (!config().ready) throw httpError(503, 'The Vercel environment is not fully configured.');
}

async function requestGoogle(url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  } catch {
    throw httpError(502, 'Could not reach Google. Try again when connected.');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { response, data };
}

async function exchange(params) {
  const result = await requestGoogle('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...params,
      client_id: process.env.GMAIL_CLIENT_ID.trim(),
      client_secret: process.env.GMAIL_CLIENT_SECRET.trim()
    })
  });
  if (!result.response.ok || !result.data.access_token) throw httpError(401, 'Google authorization failed or expired. Connect again.');
  return result.data;
}

async function verifiedEmail(accessToken) {
  const result = await requestGoogle('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + accessToken }
  });
  if (!result.response.ok || result.data.email_verified !== true || !result.data.email) {
    throw httpError(401, 'Google could not verify the authorized account.');
  }
  return result.data.email.toLowerCase();
}

function authUrl(flow, state, verifier, email) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: process.env.GMAIL_CLIENT_ID.trim(),
    redirect_uri: CALLBACK_URL,
    response_type: 'code',
    scope: flow === 'gmail' ? SCOPES : 'openid email',
    access_type: 'offline',
    prompt: flow === 'gmail' ? 'consent select_account' : 'select_account',
    state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(email ? { login_hint: email } : {})
  });
  return url.href;
}

async function beginOAuth(req, res, flow) {
  ensureConfiguration();
  const sql = sqlClient();
  await ensureSchema(sql);
  const user = flow === 'gmail' ? await requireSession(req, sql) : null;
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const expires = Date.now() + 5 * 60 * 1000;
  await sql`INSERT INTO gatp_oauth_states (state_hash, flow, email, verifier, expires_at)
    VALUES (${digest(state)}, ${flow}, ${user ? user.email : null}, ${verifier}, ${expires})`;
  setCookie(res, 'gatp_oauth_state', state, 300);
  res.statusCode = 303;
  res.setHeader('Location', authUrl(flow, state, verifier, user && user.email));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end();
}

async function accessToken(sql) {
  const { sender } = config();
  if (accessCache && accessCache.sender === sender && Date.now() < accessCache.expires) return accessCache.token;
  const rows = await sql`SELECT sender, ciphertext, iv, auth_tag FROM gatp_gmail_tokens WHERE token_id = 'primary' LIMIT 1`;
  let refresh = (process.env.GMAIL_REFRESH_TOKEN || '').trim();
  if (rows[0] && rows[0].sender === sender) refresh = decrypt(rows[0]);
  if (!refresh) throw httpError(401, 'Connect the configured Gmail sender mailbox first.');
  const data = await exchange({ grant_type: 'refresh_token', refresh_token: refresh });
  if (await verifiedEmail(data.access_token) !== sender) throw httpError(403, 'Authorized Gmail account does not match GMAIL_SENDER_EMAIL.');
  if (data.refresh_token) await saveRefreshToken(sql, sender, data.refresh_token);
  else if (!rows[0] && refresh) await saveRefreshToken(sql, sender, refresh);
  const ttl = Math.max(0, (Number(data.expires_in) || 3600) - 60) * 1000;
  accessCache = { sender, token: data.access_token, expires: Date.now() + ttl };
  return data.access_token;
}

async function saveRefreshToken(sql, sender, refreshToken) {
  const encrypted = encrypt(refreshToken);
  await sql`INSERT INTO gatp_gmail_tokens (token_id, sender, ciphertext, iv, auth_tag)
    VALUES ('primary', ${sender}, ${encrypted.ciphertext}, ${encrypted.iv}, ${encrypted.authTag})
    ON CONFLICT (token_id) DO UPDATE SET sender = EXCLUDED.sender, ciphertext = EXCLUDED.ciphertext,
      iv = EXCLUDED.iv, auth_tag = EXCLUDED.auth_tag, updated_at = NOW()`;
  accessCache = undefined;
}

function parseAddresses(value, required) {
  if (typeof value !== 'string') throw httpError(400, 'Invalid email addresses.');
  const addresses = value.trim() ? value.split(/[,;]/).map(item => item.trim()) : [];
  if ((required && !addresses.length) || addresses.length > 20 || addresses.some(item => item.length > 254 || !ADDRESS.test(item))) {
    throw httpError(400, 'Enter valid email addresses.');
  }
  return addresses;
}

function encodeSubject(subject) {
  const chunks = [];
  let part = '';
  for (const char of subject) {
    if (Buffer.byteLength(part + char, 'utf8') > 42) {
      chunks.push(part);
      part = '';
    }
    part += char;
  }
  if (part) chunks.push(part);
  return chunks.map(chunk => '=?UTF-8?B?' + Buffer.from(chunk).toString('base64') + '?=').join('\r\n ');
}

function makeMessage(input, sender) {
  const to = parseAddresses(input.to, true);
  const cc = parseAddresses(input.cc || '', false);
  const subject = input.subject;
  const body = input.body;
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 300 || /[\r\n\x00]/.test(subject) ||
      typeof body !== 'string' || !body.trim() || body.length > 30000) {
    throw httpError(400, 'Enter a valid subject and message.');
  }
  const encoded = Buffer.from(body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').match(/.{1,76}/g).join('\r\n');
  const headers = [
    'From: ' + sender,
    'To: ' + to.join(',\r\n '),
    ...(cc.length ? ['Cc: ' + cc.join(',\r\n ')] : []),
    'Subject: ' + encodeSubject(subject),
    'Date: ' + new Date().toUTCString(),
    'Message-ID: <' + crypto.randomUUID() + '@' + sender.split('@')[1] + '>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64'
  ];
  return Buffer.from(headers.join('\r\n') + '\r\n\r\n' + encoded + '\r\n').toString('base64url');
}

async function handleError(res, error) {
  if (!res.headersSent) sendJson(res, error.status || 500, {
    error: error.status ? error.message : 'The request could not be completed. Check the Vercel function logs.'
  });
  else res.end();
}

module.exports = {
  APP_URL, CALLBACK_URL, ADDRESS, config, sqlClient, ensureSchema, httpError, sendJson, redirect,
  cookieMap, setCookie, clearCookie, digest, requireSameOrigin, readJson, currentSession,
  requireSession, ensureConfiguration, exchange, verifiedEmail, beginOAuth, saveRefreshToken,
  accessToken, makeMessage, requestGoogle, handleError
};
