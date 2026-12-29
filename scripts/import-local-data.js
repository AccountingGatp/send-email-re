'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { config, sqlClient, ensureSchema, saveRefreshToken } = require('../lib/server');

function readOptionalJson(filename) {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', filename), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('Unable to read local migration data: ' + filename);
  }
}

function timestamp(value) {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new Error('Local send history contains an invalid timestamp.');
  return parsed;
}

async function main() {
  const settings = config();
  if (!settings.ready) throw new Error('Set the Vercel application environment variables before importing data.');
  const sql = sqlClient();
  await ensureSchema(sql);

  const oldToken = readOptionalJson('.gmail-token.json');
  let tokenImported = false;
  if (oldToken) {
    if (oldToken.clientId !== process.env.GMAIL_CLIENT_ID.trim() || oldToken.sender !== settings.sender || !oldToken.refreshToken) {
      throw new Error('The saved Gmail token belongs to a different configured client or sender. Reconnect Gmail after deployment.');
    }
    await saveRefreshToken(sql, settings.sender, oldToken.refreshToken);
    tokenImported = true;
  }

  const oldLedger = readOptionalJson('.gmail-sent.json') || {};
  let imported = 0;
  for (const [key, record] of Object.entries(oldLedger)) {
    const prefix = settings.sender + '|';
    if (!key.startsWith(prefix) || !record || !['sent', 'attempted'].includes(record.status)) continue;
    const requestId = key.slice(prefix.length);
    if (!/^\d{4}-(0[1-9]|1[0-2])\|(7|9)$/.test(requestId)) continue;
    const attemptedAt = timestamp(record.attemptedAt || record.sentAt);
    const isSent = record.status === 'sent';
    const sentAt = isSent ? timestamp(record.sentAt) : null;
    if (isSent && (typeof record.id !== 'string' || !record.id)) {
      throw new Error('Local send history contains a sent record without a Gmail message ID.');
    }
    const rows = await sql`INSERT INTO gatp_sent_emails (request_id, sender, status, attempted_at, sent_at, message_id)
      VALUES (${requestId}, ${settings.sender}, ${record.status}, ${attemptedAt}, ${sentAt}, ${isSent ? record.id : null})
      ON CONFLICT (sender, request_id) DO NOTHING RETURNING request_id`;
    imported += rows.length;
  }
  console.log(`Imported ${imported} historical send record(s); saved Gmail token: ${tokenImported ? 'yes' : 'no'}.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
