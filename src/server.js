// HTTP + WebSocket server for Twilio Conversation Relay.
//   POST /twiml   -> TwiML that connects the call to our WebSocket
//   WS   /relay   -> Conversation Relay session (one game per call)
//   GET  /health  -> status
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { createRouter } from './llm/router.js';
import { Session } from './relay/session.js';
import { createRelayTransport } from './relay/relayTransport.js';
import { buildTwiml } from './relay/voices.js';
import { isValidSignature } from './twilio.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { createVoiceToken } from './web/token.js';
import { callPageHtml } from './web/callPage.js';

// The package's "exports" hides dist/, so point at the file directly.
const sdkPath = fileURLToPath(new URL('../node_modules/@twilio/voice-sdk/dist/twilio.min.js', import.meta.url));
const tokenHits = new Map(); // ip -> [timestamps]

function clientIp(req) {
  return req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
}
function allowToken(ip) {
  const now = Date.now();
  const recent = (tokenHits.get(ip) || []).filter((t) => now - t < 3_600_000);
  if (recent.length >= config.web.tokensPerHourPerIp) return false;
  recent.push(now);
  tokenHits.set(ip, recent);
  return true;
}
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const log = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
  error: (...a) => console.error(new Date().toISOString(), ...a),
};

const llm = createRouter({ logger: log });
const twimlTimes = new Map(); // CallSid -> ms when Twilio fetched TwiML (≈ call answered)

/** Save a timestamped transcript of each call (used to build demo videos and to debug). */
function saveTranscript(record) {
  try {
    fs.mkdirSync(config.transcriptsDir, { recursive: true });
    fs.writeFileSync(`${config.transcriptsDir}/${record.startedAt.replace(/[:.]/g, '-')}_${record.callSid}.json`, JSON.stringify(record, null, 2));
  } catch (err) {
    log.warn(`[transcript] ${err.message}`);
  }
}
const sessions = new Map();

function publicUrl(req, path) {
  if (config.publicBaseUrl) return `${config.publicBaseUrl}${path}`;
  return `https://${req.headers.host}${path}`;
}

async function readForm(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

const server = http.createServer(async (req, res) => {
  const path = (req.url || '/').split('?')[0];
  try {
    if (req.method === 'GET' && path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, sessions: sessions.size, llm: llm.providers }));
    }
    if (req.method === 'GET' && (path === '/' || path === '/call')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(callPageHtml({ needsPasscode: Boolean(config.web.passcode) }));
    }
    if (req.method === 'GET' && path === '/sounds/night.mp3') {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=86400' });
      return fs.createReadStream(new URL('../assets/night.mp3', import.meta.url)).pipe(res);
    }
    if (req.method === 'GET' && path === '/voice-sdk.js') {
      res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'public, max-age=86400' });
      return fs.createReadStream(sdkPath).pipe(res);
    }
    if (req.method === 'POST' && path === '/token') {
      const { apiKeySid, apiKeySecret, twimlAppSid, accountSid } = config.twilio;
      if (!apiKeySid || !apiKeySecret || !twimlAppSid) {
        res.writeHead(503, { 'content-type': 'application/json' });
        return res.end('{"error":"browser calling not configured"}');
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
      if (config.web.passcode && !safeEqual(body.passcode || '', config.web.passcode)) {
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end('{"error":"wrong passcode"}');
      }
      const ip = clientIp(req);
      if (!allowToken(ip)) {
        res.writeHead(429, { 'content-type': 'application/json' });
        return res.end('{"error":"rate limited"}');
      }
      const identity = `web-${crypto.randomBytes(4).toString('hex')}`;
      const token = createVoiceToken({ accountSid, apiKeySid, apiKeySecret, appSid: twimlAppSid, identity, ttl: 900 });
      log.info(`[token] issued ${identity} ip=${ip}`);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ token, identity }));
    }
    if (req.method === 'POST' && path === '/debug/say') {
      // Test helper: inject typed text as if the caller had spoken it (for quiet offices).
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
      if (!config.web.debugKey || !safeEqual(body.key || '', config.web.debugKey)) {
        res.writeHead(403, { 'content-type': 'application/json' });
        return res.end('{"error":"forbidden"}');
      }
      const session = sessions.get(body.callSid) || (sessions.size === 1 ? [...sessions.values()][0] : null);
      if (!session) {
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end('{"error":"no active call"}');
      }
      const text = String(body.text || '').slice(0, 300);
      log.info(`[debug] typed "${text}"`);
      if (/^#[0-9*#]$/.test(text)) session.onDigit(text[1]);
      else session.onSpeech(text);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (req.method === 'POST' && path === '/twiml') {
      const params = await readForm(req);
      if (config.twilio.validateSignature && config.twilio.authToken) {
        const ok = isValidSignature({
          authToken: config.twilio.authToken,
          signature: req.headers['x-twilio-signature'],
          url: publicUrl(req, req.url),
          params,
        });
        if (!ok) {
          log.warn('[twiml] invalid signature');
          res.writeHead(403);
          return res.end('invalid signature');
        }
      }
      const full = sessions.size >= config.maxSessions;
      const twiml = full
        ? '<?xml version="1.0" encoding="UTF-8"?><Response><Say>All the lines in the village are busy. Please call back in a few minutes.</Say></Response>'
        : buildTwiml({
            wsUrl: publicUrl(req, '/relay').replace(/^http/, 'ws'),
            welcome: 'Night Call. Connecting you to the village...',
          });
      log.info(`[twiml] call from ${params.From || '?'} sid=${params.CallSid || '?'}${full ? ' (busy)' : ''}`);
      if (params.CallSid) twimlTimes.set(params.CallSid, Date.now());
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(twiml);
    }
    res.writeHead(404);
    res.end('not found');
  } catch (err) {
    log.error('[http] error', err);
    res.writeHead(500);
    res.end('error');
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const path = (req.url || '').split('?')[0];
  if (path !== '/relay') return socket.destroy();
  if (config.twilio.authToken) {
    const ok = isValidSignature({
      authToken: config.twilio.authToken,
      signature: req.headers['x-twilio-signature'],
      url: publicUrl(req, req.url).replace(/^http/, 'ws'),
      params: {},
    });
    if (!ok) {
      log.warn(`[ws] signature check failed (mode=${config.twilio.wsSignatureMode})`);
      if (config.twilio.wsSignatureMode === 'enforce') return socket.destroy();
    }
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  let session = null;
  let id = null;
  let from = '';
  const events = [];
  const ev = (type, data) => events.push({ t: Date.now(), type, ...data });
  const killTimer = setTimeout(() => {
    log.warn(`[ws] max call length reached, ending ${id}`);
    ws.send(JSON.stringify({ type: 'end', handoffData: '{"reason":"max-duration"}' }));
  }, config.maxCallMinutes * 60_000);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return log.warn('[ws] non-JSON message');
    }
    switch (msg.type) {
      case 'setup': {
        id = msg.callSid || msg.sessionId;
        log.info(`[ws] setup call=${id} from=${msg.from}`);
        from = msg.from || '';
        const relay = createRelayTransport(ws, { callerNumber: msg.from, logger: log });
        const transport = {
          ...relay,
          say: (speaker, text, opts) => (ev('say', { speaker, text, whisper: Boolean(opts?.whisper) }), relay.say(speaker, text, opts)),
          play: (url) => (ev('play', { url }), relay.play(url)),
          sms: async (body) => {
            const ok = await relay.sms(body);
            ev('sms', { body, delivered: ok });
            return ok;
          },
        };
        const isDemo = config.demo.caller && msg.from === config.demo.caller;
        session = new Session({
          transport,
          llm,
          logger: log,
          gameOptions: { playerRole: config.game.playerRole, maxDays: config.game.maxDays, mafiaSeat: isDemo ? config.demo.mafiaSeat : 0 },
          options: {
            dayMaxExchanges: config.game.dayMaxExchanges,
            // Bundled night ambience unless NIGHT_SOUND_URL overrides it ("off" disables)
            nightSoundUrl: config.voices.nightSoundUrl === 'off' ? '' : config.voices.nightSoundUrl || (config.publicBaseUrl ? `${config.publicBaseUrl}/sounds/night.mp3` : ''),
          },
        });
        sessions.set(id, session);
        session.start();
        break;
      }
      case 'prompt':
        if (msg.last !== false) {
          log.info(`[ws] prompt "${msg.voicePrompt}"`);
          ev('heard', { text: msg.voicePrompt });
          session?.onSpeech(msg.voicePrompt);
        }
        break;
      case 'dtmf':
        log.info(`[ws] dtmf ${msg.digit}`);
        ev('dtmf', { digit: msg.digit });
        session?.onDigit(msg.digit);
        break;
      case 'interrupt':
        ev('interrupt', { heard: msg.utteranceUntilInterrupt });
        session?.onInterrupt(msg.utteranceUntilInterrupt);
        break;
      case 'info':
        log.info(`[ws] info ${JSON.stringify(msg)}`);
        break;
      case 'error':
        log.warn(`[ws] relay error: ${msg.description}`);
        break;
      default:
        log.info(`[ws] unhandled ${msg.type}`);
    }
  });

  ws.on('close', () => {
    clearTimeout(killTimer);
    if (id) {
      const answeredAt = twimlTimes.get(id) || events[0]?.t || Date.now();
      twimlTimes.delete(id);
      saveTranscript({ callSid: id, from, startedAt: new Date(answeredAt).toISOString(), answeredAt, mafia: session?.game?.mafia?.name, events });
    }
    if (id) sessions.delete(id);
    log.info(`[ws] closed call=${id}`);
  });
});

server.listen(config.port, () => {
  log.info(`Night Call listening on :${config.port} (public ${config.publicBaseUrl || 'auto'}) llm=${llm.providers.join('>')}`);
});
