'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const pino = require('pino');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  Browsers
} = require('@whiskeysockets/baileys');

const app = express();
const PORT = Number(process.env.PORT || 8080);
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSIONS_DIR = process.env.SESSIONS_DIR || path.join(__dirname, 'sessions');
const BRAND = {
  name: 'HEART-HACKER_MD', owner: 'HEART-HACKER',
  banner: 'https://i.postimg.cc/43nnp6yM/alpi-editz-4013787462329586248.jpg',
  channel: 'https://whatsapp.com/channel/0029Vb9hrNN2UPBDE6Rng324'
};
fs.mkdirSync(SESSIONS_DIR, { recursive: true, mode: 0o700 });
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
const logger = pino({ level: process.env.LOG_LEVEL || 'silent' });
const sessions = new Map();
// Unlinked pairing attempts expire automatically so abandoned numbers can retry.
const PENDING_TTL_MS = Math.max(2, Number(process.env.PENDING_TTL_MINUTES || 10)) * 60 * 1000;
const CLEANUP_INTERVAL_MS = 30 * 1000;
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 4, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait 15 minutes.' } });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const normalizePhone = v => String(v || '').replace(/\D/g, '');
const validPhone = p => p.length >= 8 && p.length <= 15;
function publicStatus(s) { return { status: s.status, createdAt: s.createdAt, connectedAt: s.connectedAt || null }; }
async function removeSession(id, reason = 'expired') {
  const rec = sessions.get(id);
  if (!rec) return;
  // Remove from the map first so close events cannot schedule another reconnect.
  sessions.delete(id);
  rec.status = reason;
  try { rec.sock?.ws?.close?.(); } catch {}
  try { rec.sock?.end?.(new Error(reason)); } catch {}
  try { await fs.promises.rm(path.join(SESSIONS_DIR, id), { recursive: true, force: true }); }
  catch (err) { console.error('Session files cleanup failed:', id, err?.message || err); }
}
async function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [id, rec] of sessions) {
    const pending = !rec.isRegistered && ['starting', 'waiting_for_pairing', 'connecting', 'disconnected', 'error'].includes(rec.status);
    const created = Date.parse(rec.createdAt || '') || now;
    const deadline = rec.expiresAt || (created + PENDING_TTL_MS);
    if (pending && now >= deadline) await removeSession(id, 'expired');
  }
}
setInterval(() => cleanupExpiredSessions().catch(err => console.error('Session cleanup failed:', err)), CLEANUP_INTERVAL_MS).unref();

async function startSocket(id, phone, requestCode) {
  const dir = path.join(SESSIONS_DIR, id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  const sock = makeWASocket({
    auth: state, logger, printQRInTerminal: false,
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: false, syncFullHistory: false,
    connectTimeoutMs: 60_000, defaultQueryTimeoutMs: 60_000,
    retryRequestDelayMs: 250
  });
  const rec = sessions.get(id) || { id, phone, status: 'starting', createdAt: new Date().toISOString(), expiresAt: Date.now() + PENDING_TTL_MS };
  rec.sock = sock; rec.phone = phone; rec.isRegistered = !!state.creds.registered;
  rec.expiresAt = state.creds.registered ? null : (rec.expiresAt || Date.now() + PENDING_TTL_MS);
  rec.status = state.creds.registered ? 'connecting' : 'waiting_for_pairing';
  sessions.set(id, rec);
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') { rec.status = 'connected'; rec.connectedAt = new Date().toISOString(); }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      rec.status = code === DisconnectReason.loggedOut ? 'logged_out' : 'disconnected';
      if (code !== DisconnectReason.loggedOut && sessions.has(id) && Date.now() < (rec.expiresAt || Infinity)) {
        const timer = setTimeout(() => {
          if (!sessions.has(id) || Date.now() >= (rec.expiresAt || Infinity)) return;
          startSocket(id, phone, false).catch(err => {
            rec.status = 'disconnected'; console.error('Reconnect failed:', err?.message || err);
          });
        }, 5000);
        timer.unref?.();
      } else if (code === DisconnectReason.loggedOut && sessions.has(id)) {
        removeSession(id, 'logged_out').catch(err => console.error('Logout cleanup failed:', err));
      }
    }
  });
  if (requestCode && !state.creds.registered) {
    // Let the initial websocket handshake settle before requesting the pairing code.
    await sleep(1800);
    if (sock.ws?.isOpen === false) throw new Error('WhatsApp websocket closed before pairing-code request');
    return await sock.requestPairingCode(phone);
  }
  return null;
}

app.get('/api/health', (_req, res) => res.json({ ok: true, service: BRAND.name }));
app.get('/api/config', (_req, res) => res.json(BRAND));
app.get('/api/stats', (_req, res) => {
  const all = [...sessions.values()];
  res.json({ total: all.length, connected: all.filter(s => s.status === 'connected').length,
    pending: all.filter(s => ['starting','waiting_for_pairing','connecting'].includes(s.status)).length });
});
app.post('/api/pair', limiter, async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  if (!validPhone(phone)) return res.status(400).json({ error: 'Enter a valid phone number with country code.' });
  if (req.body?.consent !== true) return res.status(400).json({ error: 'Confirm that you own or are authorized to link this WhatsApp account.' });
  const existing = [...sessions.values()].find(s => s.phone === phone && ['starting','waiting_for_pairing','connecting','connected'].includes(s.status));
  if (existing) return res.status(409).json({ error: 'This number already has an active pairing session.' });
  const id = crypto.randomUUID();
  sessions.set(id, { id, phone, status: 'starting', createdAt: new Date().toISOString(), expiresAt: Date.now() + PENDING_TTL_MS });
  try {
    const pairingCode = await startSocket(id, phone, true);
    return res.json({ sessionId: id, pairingCode, status: 'waiting_for_pairing' });
  } catch (err) {
    console.error('Pairing request failed:', err?.message || err);
    // A failed initial pairing attempt must not reserve this phone number.
    await removeSession(id, 'pairing_failed');
    return res.status(502).json({ error: 'WhatsApp closed the connection before a pairing code was issued. Check server logs and try again later.' });
  }
});
app.get('/api/session/:id', (req, res) => {
  const s = sessions.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Session not found.' });
  res.json({ ...publicStatus(s), expiresAt: s.expiresAt || null });
});
async function restoreSessions() {
  for (const entry of fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const id = entry.name; const dir = path.join(SESSIONS_DIR, id);
    try {
      const cp = path.join(dir, 'creds.json'); if (!fs.existsSync(cp)) continue;
      const creds = JSON.parse(fs.readFileSync(cp, 'utf8'));
      if (!creds.registered) { await fs.promises.rm(dir, { recursive: true, force: true }); continue; }
      const phone = String(creds.me?.id || '').split(':')[0].replace(/\D/g, '');
      if (!phone) { await fs.promises.rm(dir, { recursive: true, force: true }); continue; }
      sessions.set(id, { id, phone, status: 'starting', createdAt: new Date().toISOString(), expiresAt: Date.now() + PENDING_TTL_MS });
      await startSocket(id, phone, false);
    } catch (err) { console.error('Restore failed:', id, err?.message || err); }
  }
}
app.get('*', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
restoreSessions().then(() => app.listen(PORT, HOST, () => console.log(`${BRAND.name} pairing API listening on ${PORT}`)))
  .catch(err => { console.error('Startup failed:', err); process.exit(1); });
