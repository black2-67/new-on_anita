'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const pino = require('pino');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

const app = express();
const PORT = Number(process.env.PORT || 8080);
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSIONS_DIR = process.env.SESSIONS_DIR || '/app/sessions';
const BOT_SOURCE = path.join(__dirname, 'bot-source');
const BRAND = { name: 'HEART-HACKER_MD', owner: 'HEART-HACKER', banner: 'https://i.postimg.cc/43nnp6yM/alpi-editz-4013787462329586248.jpg', channel: 'https://whatsapp.com/channel/0029Vb9hrNN2UPBDE6Rng324' };
fs.mkdirSync(SESSIONS_DIR, { recursive: true, mode: 0o700 });
app.disable('x-powered-by'); app.set('trust proxy', 1);
app.use(express.json({ limit: '250kb' }));
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
const logger = pino({ level: process.env.LOG_LEVEL || 'warn' });
const sessions = new Map();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 3, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many imports. Please wait 15 minutes.' } });
let masterKey;
function getMasterKey() {
  if (masterKey) return masterKey;
  if (process.env.SESSION_ENCRYPTION_KEY) {
    const raw = process.env.SESSION_ENCRYPTION_KEY.trim();
    masterKey = /^[a-f0-9]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : crypto.createHash('sha256').update(raw).digest();
    return masterKey;
  }
  const keyPath = path.join(SESSIONS_DIR, '.master-key');
  if (fs.existsSync(keyPath)) masterKey = fs.readFileSync(keyPath);
  else { masterKey = crypto.randomBytes(32); fs.writeFileSync(keyPath, masterKey, { mode: 0o600, flag: 'wx' }); }
  if (masterKey.length !== 32) throw new Error('Invalid session encryption key');
  return masterKey;
}
function encrypt(text) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') });
}
function decrypt(blob) {
  const x = JSON.parse(blob); if (x.v !== 1) throw new Error('Unsupported encrypted session format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), Buffer.from(x.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(x.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(x.data, 'base64')), decipher.final()]).toString('utf8');
}
function parseSessionInput(input) {
  let value = String(input || '').trim();
  if (value.startsWith('SESSION_ID=')) value = value.slice('SESSION_ID='.length).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1).trim();
  let parsed;
  try { parsed = JSON.parse(value); }
  catch (_) {
    try { const decoded = Buffer.from(value, 'base64').toString('utf8'); parsed = JSON.parse(decoded); value = decoded; }
    catch (_) { throw new Error('Session data must be the JSON session string from a compatible Anita pairing generator.'); }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.registered !== true || !parsed.noiseKey || !parsed.signedIdentityKey || !parsed.me?.id) {
    throw new Error('This does not look like a registered Anita/ Baileys session. Generate a fresh session from a compatible generator.');
  }
  const normalized = JSON.stringify(parsed);
  if (normalized.length > 200000) throw new Error('Session data is too large.');
  return { json: normalized, phone: String(parsed.me.id).split(':')[0].replace(/\D/g, '') };
}
function maskedPhone(phone) { return phone ? `${'*'.repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}` : 'Private'; }
function sessionDir(id) { return path.join(SESSIONS_DIR, id); }
function safeMeta(rec) { return { id: rec.id, status: rec.status, phone: rec.phoneMasked, createdAt: rec.createdAt, updatedAt: rec.updatedAt || null, error: rec.publicError || null }; }
function ownerOK(req, rec) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || !rec.ownerHash) return false;
  return crypto.timingSafeEqual(Buffer.from(crypto.createHash('sha256').update(token).digest('hex')), Buffer.from(rec.ownerHash));
}
async function prepareWorkspace(id) {
  const base = sessionDir(id), workspace = path.join(base, 'bot');
  await fs.promises.mkdir(base, { recursive: true, mode: 0o700 });
  await fs.promises.rm(workspace, { recursive: true, force: true });
  await fs.promises.cp(BOT_SOURCE, workspace, { recursive: true, filter: (src) => {
    const rel = path.relative(BOT_SOURCE, src).split(path.sep);
    return !rel.includes('node_modules') && !rel.includes('.git') && !rel.includes('.env') && !rel.includes('githubCreds.json');
  }});
  const sharedModules = path.join(BOT_SOURCE, 'node_modules');
  if (!fs.existsSync(sharedModules)) throw new Error('Bot dependencies are missing. Rebuild the Railway image.');
  await fs.promises.symlink(sharedModules, path.join(workspace, 'node_modules'), 'dir');
  return workspace;
}
async function launchBot(rec, sessionJson) {
  const workspace = await prepareWorkspace(rec.id);
  const env = { ...process.env, SESSION_ID: sessionJson, BOT_NAME: 'HEART-HACKER_MD', OWNER_NAME: 'HEART-HACKER', OWNER_NUMBER: process.env.OWNER_NUMBER || '923047309910', OWNER_NUMBERS: process.env.OWNER_NUMBER || '923047309910', PUBLIC: 'true', MENU_IMAGE: BRAND.banner, CHANNEL_LINK: BRAND.channel };
  delete env.SESSION_ENCRYPTION_KEY;
  const child = spawn(process.execPath, ['index.js'], { cwd: workspace, env, stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
  rec.child = child; rec.status = 'starting'; rec.updatedAt = new Date().toISOString();
  child.once('spawn', () => { if (sessions.has(rec.id)) { rec.status = 'running'; rec.updatedAt = new Date().toISOString(); } });
  child.once('error', (err) => { rec.status = 'error'; rec.publicError = 'Bot process could not start. Check Railway build logs.'; rec.updatedAt = new Date().toISOString(); logger.error({ id: rec.id, err: err.message }, 'Bot spawn failed'); });
  child.once('exit', (code, signal) => {
    if (!sessions.has(rec.id)) return;
    rec.status = code === 0 ? 'stopped' : 'error';
    rec.publicError = code === 0 ? null : 'Bot process stopped. Check private Railway logs.';
    rec.updatedAt = new Date().toISOString();
    logger.warn({ id: rec.id, code, signal }, 'Visitor bot process exited');
  });
}
async function importSession(sessionJson, phone, id) {
  const ownerToken = crypto.randomBytes(32).toString('hex');
  const rec = { id, status: 'queued', phoneMasked: maskedPhone(phone), createdAt: new Date().toISOString(), ownerHash: crypto.createHash('sha256').update(ownerToken).digest('hex') };
  await fs.promises.mkdir(sessionDir(id), { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(path.join(sessionDir(id), 'session.enc'), encrypt(sessionJson), { mode: 0o600 });
  await fs.promises.writeFile(path.join(sessionDir(id), 'meta.json'), JSON.stringify({ id, ownerHash: rec.ownerHash, phoneMasked: rec.phoneMasked, createdAt: rec.createdAt }), { mode: 0o600 });
  sessions.set(id, rec);
  try { await launchBot(rec, sessionJson); }
  catch (err) { rec.status = 'error'; rec.publicError = err.message; rec.updatedAt = new Date().toISOString(); logger.error({ id, err: err.message }, 'Session import failed'); }
  return { rec, ownerToken };
}
app.get('/api/health', (_req, res) => res.json({ ok: true, service: BRAND.name }));
app.get('/api/config', (_req, res) => res.json(BRAND));
app.get('/api/stats', (_req, res) => { const all = [...sessions.values()]; res.json({ total: all.length, connected: all.filter(s => s.status === 'running').length, pending: all.filter(s => ['queued','starting'].includes(s.status)).length }); });
app.post('/api/import-session', limiter, async (req, res) => {
  if (sessions.size >= Number(process.env.MAX_BOT_SESSIONS || 10)) return res.status(429).json({ error: 'The service has reached its current session limit. Please try again later.' });
  if (req.body?.consent !== true) return res.status(400).json({ error: 'Confirm that you own or are authorized to use this WhatsApp account.' });
  let parsed;
  try { parsed = parseSessionInput(req.body?.sessionData); }
  catch (err) { return res.status(400).json({ error: err.message }); }
  const id = crypto.randomUUID();
  try {
    const { rec, ownerToken } = await importSession(parsed.json, parsed.phone, id);
    res.status(202).json({ sessionId: id, ownerToken, status: rec.status, phone: rec.phoneMasked, message: rec.status === 'error' ? rec.publicError : 'Session received. Bot startup has begun.' });
  } catch (err) { logger.error({ id, err: err.message }, 'Session import failed'); res.status(500).json({ error: 'Could not securely import this session. Check the Railway logs.' }); }
});
app.get('/api/session/:id', (req, res) => {
  const rec = sessions.get(req.params.id);
  if (!rec) return res.status(404).json({ error: 'Session not found.' });
  if (!ownerOK(req, rec)) return res.status(403).json({ error: 'Session access denied.' });
  res.json(safeMeta(rec));
});
app.delete('/api/session/:id', async (req, res) => {
  const rec = sessions.get(req.params.id);
  if (!rec) return res.status(404).json({ error: 'Session not found.' });
  if (!ownerOK(req, rec)) return res.status(403).json({ error: 'Session access denied.' });
  sessions.delete(rec.id);
  try { rec.child?.kill('SIGTERM'); } catch {}
  await fs.promises.rm(sessionDir(rec.id), { recursive: true, force: true });
  res.json({ ok: true });
});
async function restoreSessions() {
  for (const entry of await fs.promises.readdir(SESSIONS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[0-9a-f-]{36}$/i.test(entry.name)) continue;
    const id = entry.name, base = sessionDir(id);
    try {
      const [encrypted, meta] = await Promise.all([fs.promises.readFile(path.join(base, 'session.enc'), 'utf8'), fs.promises.readFile(path.join(base, 'meta.json'), 'utf8')]);
      const m = JSON.parse(meta), sessionJson = decrypt(encrypted);
      const rec = { ...m, id, status: 'queued', child: null };
      sessions.set(id, rec);
      await launchBot(rec, sessionJson);
    } catch (err) { logger.error({ id, err: err.message }, 'Could not restore imported session'); }
  }
}
app.get('*', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
restoreSessions().then(() => app.listen(PORT, HOST, () => console.log(`${BRAND.name} session-import service listening on ${PORT}`))).catch(err => { console.error('Startup failed:', err); process.exit(1); });
