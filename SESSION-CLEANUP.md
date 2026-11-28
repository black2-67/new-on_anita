# Pending pairing session cleanup

- Unlinked pairing attempts expire after 10 minutes by default.
- Expired/failed attempts have their socket closed and their session directory deleted.
- A phone number can request a new code after its previous attempt expires or fails.
- Set `PENDING_TTL_MINUTES` in Railway Variables to change the pending window (minimum 2 minutes).
- Successfully linked sessions are retained and restored from the persistent volume.

Use a Railway Volume mounted at `/app/sessions` and set `SESSIONS_DIR=/app/sessions`.

This cleanup change does not integrate Anita V5's message handlers into each session. It only fixes stale pending-session reservations and their stored credentials.
