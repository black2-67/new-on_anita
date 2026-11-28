# HEART-HACKER_MD — Railway pairing project

## Deploy
1. Upload the **contents of this folder** to one GitHub repository (the `package.json`, `server.js`, `Dockerfile`, `railway.json`, and `public/` must be at repository root).
2. Create a Railway service from that repository.
3. Add a Railway Volume mounted at `/app/sessions` so linked-device credentials survive restarts.
4. Generate a public domain under Railway Networking.
5. Visit the domain and test with a WhatsApp number you own or are authorized to link.

The server listens on Railway's `PORT` (default 8080). It uses a separate Baileys auth directory for each pairing session and restores saved sessions from the mounted volume.

## Important scope note
The original Anita V5 source is included under `bot-source/` for reference, but its `index.js` is heavily obfuscated and uses a different Baileys-compatible package family. It has **not** been wired into each visitor's socket, so this deployment provides the multi-user pairing service and persistent WhatsApp linked-device sessions, but does not yet run Anita V5's command handlers for each visitor. Do not advertise it as a fully multi-tenant command bot until that integration is completed and tested.

## Security
- Never commit `.env`, session folders, WhatsApp credentials, API tokens, or GitHub credentials.
- The included source copy has its `.env` and `lib/githubCreds.json` removed because the original upload contained private credentials.
- Use a persistent, private Railway volume for `/app/sessions`; do not expose it publicly.
- Pair only accounts whose owners explicitly consent.
