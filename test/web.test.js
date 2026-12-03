import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createVoiceToken } from '../src/web/token.js';

test('voice access token is a valid HS256 JWT with a voice grant', () => {
  const t = createVoiceToken({ accountSid: 'ACx', apiKeySid: 'SKx', apiKeySecret: 'secret', appSid: 'APx', identity: 'web-1', now: 1000 });
  const [h, p, s] = t.split('.');
  const expected = crypto.createHmac('sha256', 'secret').update(`${h}.${p}`).digest('base64url');
  assert.equal(s, expected);
  const header = JSON.parse(Buffer.from(h, 'base64url'));
  const payload = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(header.cty, 'twilio-fpa;v=1');
  assert.equal(payload.iss, 'SKx');
  assert.equal(payload.sub, 'ACx');
  assert.equal(payload.exp, 4600);
  assert.equal(payload.grants.voice.outgoing.application_sid, 'APx');
  assert.equal(payload.grants.identity, 'web-1');
});

test('call page, sdk and token endpoints', async () => {
  const PORT = 18791;
  const proc = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(PORT), LLM_ORDER: 'mock', TWILIO_ACCOUNT_SID: 'ACx', TWILIO_API_KEY_SID: 'SKx', TWILIO_API_KEY_SECRET: 's', TWILIO_TWIML_APP_SID: 'APx', WEB_CALL_PASSCODE: 'pw', WEB_TOKENS_PER_HOUR: '2', TWILIO_AUTH_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((res, rej) => {
      proc.stdout.on('data', (d) => d.toString().includes('listening') && res());
      setTimeout(() => rej(new Error('no start')), 5000);
    });
    const u = `http://localhost:${PORT}`;
    assert.match(await (await fetch(`${u}/call`)).text(), /Call the village/);
    const sdk = await fetch(`${u}/voice-sdk.js`);
    assert.equal(sdk.status, 200);
    assert.ok((await sdk.text()).length > 10000);
    const post = (pass) => fetch(`${u}/token`, { method: 'POST', body: JSON.stringify({ passcode: pass }) });
    assert.equal((await post('bad')).status, 401);
    const ok = await post('pw');
    assert.equal(ok.status, 200);
    assert.ok((await ok.json()).token.split('.').length === 3);
    await post('pw');
    assert.equal((await post('pw')).status, 429);
  } finally {
    proc.kill();
  }
});

test('debug say is forbidden without key and 404 without a call', async () => {
  const PORT = 18792;
  const proc = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(PORT), LLM_ORDER: 'mock', DEBUG_KEY: 'k', TWILIO_AUTH_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((res, rej) => {
      proc.stdout.on('data', (d) => d.toString().includes('listening') && res());
      setTimeout(() => rej(new Error('no start')), 5000);
    });
    const post = (key) => fetch(`http://localhost:${PORT}/debug/say`, { method: 'POST', body: JSON.stringify({ key, text: 'hi' }) });
    assert.equal((await post('wrong')).status, 403);
    assert.equal((await post('k')).status, 404);
  } finally {
    proc.kill();
  }
});
