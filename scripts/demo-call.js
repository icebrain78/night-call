// Records a real demo call for the submission video.
// A second Twilio number calls the game and "plays" a scripted caller with <Say>/<Play digits>,
// while Twilio records both sides. Output: demo-out/<time>/{recording.wav, call.json, transcript.json}
//
// Usage (on the server, uses TWILIO_* from .env):
//   node --env-file=.env scripts/demo-call.js demo/scenario.json
import fs from 'node:fs';
import path from 'node:path';

const scenarioPath = process.argv[2] || 'demo/scenario.json';
const sc = JSON.parse(fs.readFileSync(scenarioPath, 'utf8'));
const sid = process.env.TWILIO_ACCOUNT_SID;
const token = process.env.TWILIO_AUTH_TOKEN;
if (!sid || !token) throw new Error('TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN missing in .env');
const auth = 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64');
const api = `https://api.twilio.com/2010-04-01/Accounts/${sid}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Build the scripted caller as TwiML
const voice = sc.voice || 'Polly.Matthew-Neural';
const parts = sc.steps.map((s) => {
  if (s.say) return `<Say voice="${voice}" language="en-US">${esc(s.say)}</Say>`;
  if (s.digits) return `<Play digits="${esc(s.digits)}"/>`;
  if (s.pause) return `<Pause length="${Math.round(s.pause)}"/>`;
  return '';
});
const twiml = `<Response>${parts.join('')}<Hangup/></Response>`;
console.log(`Scenario "${sc.name}": ${sc.from} -> ${sc.to}, ${sc.steps.length} steps`);

const form = (o) => new URLSearchParams(o);
const res = await fetch(`${api}/Calls.json`, {
  method: 'POST',
  headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' },
  body: form({ To: sc.to, From: sc.from, Twiml: twiml, Record: 'true', RecordingChannels: 'dual', TimeLimit: String(sc.timeLimit || 330) }),
});
const call = await res.json();
if (!res.ok) throw new Error(`create call failed: ${res.status} ${call.message}`);
const startedLocal = Date.now();
console.log(`Call ${call.sid} created. Waiting for it to finish...`);

let status = call.status;
while (!['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(status)) {
  await sleep(5000);
  const r = await fetch(`${api}/Calls/${call.sid}.json`, { headers: { authorization: auth } });
  const c = await r.json();
  if (c.status !== status) console.log(`  status: ${c.status}`);
  status = c.status;
}
if (status !== 'completed') throw new Error(`call ended with status ${status}`);

// Wait for the recording to be ready
let rec = null;
for (let i = 0; i < 24 && !rec; i++) {
  await sleep(5000);
  const r = await fetch(`${api}/Calls/${call.sid}/Recordings.json`, { headers: { authorization: auth } });
  const list = (await r.json()).recordings || [];
  rec = list.find((x) => x.status === 'completed') || null;
}
if (!rec) throw new Error('recording not ready after 2 minutes');

const outDir = path.join('demo-out', new Date(startedLocal).toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(outDir, { recursive: true });
const wav = await fetch(`${api}/Recordings/${rec.sid}.wav`, { headers: { authorization: auth } });
fs.writeFileSync(path.join(outDir, 'recording.wav'), Buffer.from(await wav.arrayBuffer()));
fs.writeFileSync(path.join(outDir, 'call.json'), JSON.stringify({ scenario: sc.name, callSid: call.sid, recording: { sid: rec.sid, start_time: rec.start_time, duration: rec.duration, channels: rec.channels }, startedLocal }, null, 2));

// Copy the server-side transcript of the answering leg (newest file written after we started)
const tdir = process.env.TRANSCRIPTS_DIR || './transcripts';
await sleep(2000);
const newest = fs
  .readdirSync(tdir)
  .map((f) => ({ f, m: fs.statSync(path.join(tdir, f)).mtimeMs }))
  .filter((x) => x.m >= startedLocal)
  .sort((a, b) => b.m - a.m)[0];
if (newest) fs.copyFileSync(path.join(tdir, newest.f), path.join(outDir, 'transcript.json'));
console.log(`Saved to ${outDir} (recording ${rec.duration}s${newest ? ', transcript ok' : ', transcript NOT found'})`);
