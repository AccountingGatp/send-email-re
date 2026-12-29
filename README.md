# GATP Monthly Statement Requests — Gmail integration

The original lightweight Forest & Sage HTML frontend now sends directly from your Gmail account through a dependency-free local Node.js server. The server is restricted to this computer. No secrets are embedded in HTML.

## Setup (one time)

1. Install Node.js 22 or later. Extract the ZIP into a private folder and open it in VS Code.
2. In Google Cloud Console, enable the **Gmail API** for the OAuth project.
3. Set up the OAuth consent screen. If the app is in external Testing mode, add your sender account as a test user. Use an appropriate internal/production configuration for ongoing use; Google may expire external testing refresh tokens after seven days.
4. Use an OAuth 2.0 **Web application** client. Add this exact authorized redirect URI:
   `http://127.0.0.1:8787/oauth/callback`
5. Open `.env` locally, and enter your Client ID, Client Secret, and the exact sender mailbox address. No quotes are needed for ordinary values. Leave GMAIL_REFRESH_TOKEN blank unless you already have a token issued to that client that grants gmail.send and OpenID email access. Do not use an API key instead of OAuth credentials.
6. From the folder's terminal run:

   ```sh
   node --env-file=.env server.js
   ```

7. Open **http://127.0.0.1:8787** (not the HTML file or VS Code Live Server). Click **Connect Gmail**, select the configured sender account, and authorize permission to send email and verify the account email address. The local server saves the refresh token to `.gmail-token.json` for future sessions. If a previously supplied token doesn't include the required scopes, reconnect.
8. Configure the two recipients and templates in **Email settings**. Browser storage is tied to the local server URL; if you used the earlier standalone file, re-enter your settings there.

## Monthly process

- Open the local app. The prior month is selected automatically.
- Review recipients and draft. Click **Send Email** and confirm. Gmail sends the message directly; no draft window opens.
- A successful Gmail API response marks the email as sent and stores its message ID in the local send ledger. The same sender, month and entity cannot be sent twice by this server. A manual sent marker is also available for emails sent outside the tool.
- API success confirms Gmail accepted the message for sending, not recipient inbox placement or guaranteed delivery.
- Calendar reminder is optional; this is an on-click tool, not unattended monthly sending.

## Security and troubleshooting

- Keep `.env`, `.gmail-token.json` and `.gmail-sent.json` private. The provided `.gitignore` excludes them. Do not upload populated credentials to GitHub or share them in chat.
- Only run on your workstation with the default loopback address. This is not a production multi-user server.
- If credentials or sender change, restart the Node server and reconnect. If Gmail authorization expires, reconnect. If your Google Workspace administrator blocks the app or Gmail API, ask your admin.
- If a send times out or Gmail does not confirm it, check the configured account's Gmail Sent folder before trying again. The local ledger intentionally blocks automatic retries of uncertain requests to avoid duplicates. With the server stopped, back up the ledger and remove only the matching `attempted` entry from `.gmail-sent.json` after you have verified no email was sent. If it was sent, mark it sent manually and keep the ledger entry as a duplicate guard.
- To disconnect, revoke access in your Google Account and remove the local token file (and any optional refresh token from .env). Restart the server.
- The token is stored locally, not encrypted; protect the folder and restrict computer access.
- For first use, test with your own email address (and a separate test statement month) before sending to actual clients.

Official references: https://developers.google.com/identity/protocols/oauth2/web-server and https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
