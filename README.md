# GATP Monthly Statement Requests

Production app: [https://send-email-re.vercel.app](https://send-email-re.vercel.app)

The static GATP interface is served by Vercel. Its serverless API functions use Google OAuth and the Gmail API; OAuth credentials and email content are never placed in frontend code. Team access is restricted to Google accounts listed in `GATP_ALLOWED_EMAILS`.

## Vercel setup

1. Import this project into Vercel and connect a Neon Postgres database. Set `DATABASE_URL` (or `POSTGRES_URL`) in the Vercel project environment variables.
2. Set the following Vercel environment variables for Production (and Preview if previews will be used):

   | Variable | Value |
   | --- | --- |
   | `GMAIL_CLIENT_ID` | Google OAuth 2.0 Web application client ID |
   | `GMAIL_CLIENT_SECRET` | The matching Google OAuth client secret |
   | `GMAIL_SENDER_EMAIL` | Exact mailbox that sends the statement requests |
   | `GATP_ALLOWED_EMAILS` | Comma-separated, exact Google account email addresses for authorized team members |
   | `DATABASE_URL` | Neon Postgres connection string |
   | `TOKEN_ENCRYPTION_KEY` | Base64 encoding of a randomly generated 32-byte key |
   | `APP_SESSION_SECRET` | A randomly generated secret used to hash session and OAuth state tokens |
   | `APP_BASE_URL` | `https://send-email-re.vercel.app` |
   | `GMAIL_REFRESH_TOKEN` | Optional existing refresh token; preferably connect Gmail in the app instead |

   Generate the two random values locally with Node.js:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Use the base64 output for `TOKEN_ENCRYPTION_KEY`; use the hex output for `APP_SESSION_SECRET`. Keep all values private and do not commit them.

3. In Google Cloud Console, enable the Gmail API and configure the OAuth consent screen for your organization and team. Add the sender and team accounts as appropriate test users if the application is in Testing mode. External Testing refresh tokens can expire after seven days.
4. In the Google OAuth client, add this exact authorized redirect URI:

   `https://send-email-re.vercel.app/api/auth/callback`

5. Deploy. Visit the production URL, sign in with an address from `GATP_ALLOWED_EMAILS`, then choose **Connect Gmail** and authorize the exact `GMAIL_SENDER_EMAIL` mailbox. The OAuth flow requests send-only Gmail access; the sender's refresh token is encrypted using `TOKEN_ENCRYPTION_KEY` and stored in Neon.

The API creates its tables on first use: OAuth state, hashed login sessions, encrypted Gmail credentials, and the persistent send ledger. Do not change or lose `TOKEN_ENCRYPTION_KEY` after connecting Gmail; existing encrypted credentials cannot be decrypted without the same key. Set a strong `APP_SESSION_SECRET` and keep it stable to avoid invalidating active sessions and state records.

To carry forward data from the earlier local version, first provide the production environment values to a trusted local shell (for example, `vercel env pull .env.local`), then run `node --env-file=.env.local scripts/import-local-data.js` from this folder. The script imports only matching-sender sent/uncertain ledger records and encrypts a matching local Gmail refresh token before storing it in Neon. It does not print credentials or alter the local JSON files. You can instead reconnect Gmail after deployment; importing the ledger is recommended to preserve duplicate protection for prior months.

## Monthly process

- The previous month is selected automatically. Configure recipients and templates in **Email settings**.
- Review each draft and use **Send Email**. Gmail sends directly through the Gmail API.
- The database uniquely reserves each statement month/entity before sending. Confirmed Gmail sends are stored persistently and duplicate sends are blocked across Vercel instances.
- A send timeout or uncertain Gmail response leaves an attempted record to prevent an unsafe retry. Check the sender's Gmail Sent folder before resolving the record in the database.
- The calendar reminder is optional; the application does not send unattended monthly emails.

The UI's settings, drafts, and manual sent markers remain in browser storage. OAuth credentials and Gmail send history are server-side only. A successful Gmail API response means Gmail accepted the message, not that it reached a recipient's inbox.
