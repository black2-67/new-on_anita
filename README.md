# HEART-HACKER_MD — Session Import Portal

## New user flow
1. The visitor opens the Anita session generator at https://pair.anita.name.ng/.
2. The visitor generates a session for a WhatsApp account they own or are authorized to use.
3. The visitor copies the **complete session data** (the Anita V5-compatible JSON `SESSION_ID` payload, not a short label or pairing code).
4. The visitor pastes it into this portal. The server validates the expected registered Baileys credential shape, encrypts the payload at rest, and starts an isolated Anita V5 child process for that visitor.
5. The visitor receives a private reference and can check or stop/delete their own bot process.

## Deploy on Railway
- Upload the contents of this folder to the root of one GitHub repository.
- Deploy the repository using the included Dockerfile.
- Attach a private persistent Railway Volume at `/app/sessions`.
- Generate a public domain under Railway Networking.
- Do not expose or share the `/app/sessions` volume.

The server limits active/imported bot sessions to 10 by default (`MAX_BOT_SESSIONS` can be changed in Railway Variables). Each visitor runs in a separate child process, so set a conservative limit appropriate to your Railway plan. The server creates a local encryption key in the persistent volume on first boot. Keep that volume private and persistent. If it is deleted, saved session data cannot be decrypted. You may instead set `SESSION_ENCRYPTION_KEY` in Railway Variables to a stable 64-character hex key.

## Compatibility caveat
The Anita V5 README points to its own pairing generator (`pair.david-cyril.net.ng`), while this portal links to `pair.anita.name.ng` (QUEEN ANITA V4). The portal accepts the JSON auth-credential shape found in the uploaded Anita V5 `.env` example. That does **not** prove the V4 generator's output is compatible with the uploaded V5 bot. Test with an account you own. If its output uses a different format, this portal will reject it; do not paste a short random session label and expect it to work.

The bot's `index.js` is heavily obfuscated. Each visitor gets a separate child process and working directory, but the source's own behavior and runtime compatibility still need to be verified from Railway logs. This package is a best-effort integration, not a guarantee that every bot command will run. The original source's `.env` and GitHub credential file are excluded.

## Security
- Session data is equivalent to account access. Never commit it, send it in screenshots, or share it with anyone.
- The portal stores session payloads encrypted with AES-256-GCM. The management token is shown only once and is kept in page memory for status/delete actions.
- Visitors must only import sessions for accounts they own or are authorized to link.
- Do not log request bodies or session data.
- Rate limiting is enabled on imports.
- The owner can configure `OWNER_NUMBER` in Railway Variables.
