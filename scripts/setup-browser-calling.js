// One-time setup for browser calling. Uses TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN from .env to create:
//   1) an API Key (for signing Access Tokens)  2) a TwiML App whose Voice URL is our /twiml
// and writes their SIDs + the key secret into .env. The secret is never printed.
// Usage: node --env-file=.env scripts/setup-browser-calling.js
import fs from 'node:fs';

const sid = process.env.TWILIO_ACCOUNT_SID;
const token = process.env.TWILIO_AUTH_TOKEN;
const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
if (!sid || !token || !base) {
  console.error('TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and PUBLIC_BASE_URL must be set in .env');
  process.exit(1);
}
const auth = 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64');
const api = async (path, form) => {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, {
    method: 'POST',
    headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${body.message || ''}`);
  return body;
};

const envPath = '.env';
let env = fs.readFileSync(envPath, 'utf8');
const setVar = (k, v) => {
  const line = `${k}=${v}`;
  env = new RegExp(`^${k}=.*$`, 'm').test(env) ? env.replace(new RegExp(`^${k}=.*$`, 'm'), line) : `${env.trimEnd()}\n${line}\n`;
};

if (!process.env.TWILIO_API_KEY_SID) {
  const key = await api('Keys.json', { FriendlyName: 'night-call-browser' });
  setVar('TWILIO_API_KEY_SID', key.sid);
  setVar('TWILIO_API_KEY_SECRET', key.secret);
  console.log(`API key created: ${key.sid}`);
} else console.log(`API key already set: ${process.env.TWILIO_API_KEY_SID}`);

if (!process.env.TWILIO_TWIML_APP_SID) {
  const app = await api('Applications.json', { FriendlyName: 'Night Call (browser)', VoiceUrl: `${base}/twiml`, VoiceMethod: 'POST' });
  setVar('TWILIO_TWIML_APP_SID', app.sid);
  console.log(`TwiML App created: ${app.sid} -> ${base}/twiml`);
} else console.log(`TwiML App already set: ${process.env.TWILIO_TWIML_APP_SID}`);

fs.writeFileSync(envPath, env, { mode: 0o600 });
console.log('Saved to .env. Restart the server: sudo systemctl restart nightcall');
