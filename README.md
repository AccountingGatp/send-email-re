# GATP — Individual Gmail sender (no database)

Vercel-ready replacement for the earlier database-backed statement tool. The single page has an editable To field, previous statement month, subject and message. The default recipient is avtar.s@gatpsolutions.com. No recipient list or settings page; no separate confirmation, duplicate checks or email-history database. Every successful click sends one email. The button is disabled while its request is in progress, but repeat clicks after success send again.

## Deploy on the existing Vercel project

1. Back up the existing Git repository. Replace the old application source with the contents of this ZIP (old api/, lib/, scripts/, test/, root index.html, package.json, package-lock.json and vercel.json should not remain alongside this replacement). The new static HTML lives in public/index.html. Keep your repository's .git directory; never copy or commit actual credentials.
2. In Vercel Project Settings → General/Build and Deployment, use the Other framework preset (no framework), default install, no custom build command, and output directory public. This project has no dependencies. If your old Vercel dashboard overrides have been set, clear conflicting scripts/output directories.
3. In Vercel Settings → Environment Variables, set these in Production:
   - APP_BASE_URL = https://send-email-re.vercel.app
   - GMAIL_CLIENT_ID = existing Google OAuth Web client ID
   - GMAIL_CLIENT_SECRET = existing Google OAuth client secret
   - APP_SESSION_SECRET = a random private secret at least 32 characters (generate using command below)
   - GMAIL_SENDER_EMAIL = optional, set to the accounting mailbox if only that mailbox may be authorized. Leave absent to let each individual authorize and send from their own Gmail account.
4. In Google Cloud Console, enable Gmail API and ensure the OAuth Web client has the exact redirect URI https://send-email-re.vercel.app/api/auth/callback and the JavaScript origin https://send-email-re.vercel.app. Add test users if your consent screen is in Testing mode. Keep your existing permanent URL.
5. Push to main, redeploy, open https://send-email-re.vercel.app/ and click Connect Gmail. Authorize the account that will send mail. The session lasts up to 14 days, subject to Google's token availability. Each browser session is independent. The app does not require GMAIL_REFRESH_TOKEN, PostgreSQL, DATABASE_URL, POSTGRES_URL, TOKEN_ENCRYPTION_KEY, or GATP_ALLOWED_EMAILS.
6. Configure secrets directly in Vercel, not in Git. Generate APP_SESSION_SECRET in PowerShell:

   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

## What changed

- No database, recipient allowlist, monthly sent ledger, settings page, or confirmation popup.
- One Google sign-in is necessary to authorize sending. Each user sends using their own authorized Gmail account by default. If GMAIL_SENDER_EMAIL is configured, only that account can connect.
- An encrypted, HttpOnly, Secure browser cookie retains the OAuth refresh token for up to 14 days; no server-side storage or shared tokens. Signing out clears the local session. Google may revoke or expire tokens earlier; reconnect when requested. If security is a concern, revoke the OAuth app from the Google account as well.
- Basic message and address checks prevent malformed messages, and requests must come from the same production origin. Email delivery to the recipient's inbox cannot be guaranteed, only acceptance by Gmail.
- Test with your own address first. Do not send twice unless you intend to repeat the email. If a network error occurs, check Gmail Sent before retrying.
