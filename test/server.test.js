// Starts the real server with the mock LLM and plays a call over the WebSocket like Conversation Relay would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 18790;

test('twiml + relay websocket flow', async () => {
  const proc = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(PORT), LLM_ORDER: 'mock', TWILIO_AUTH_TOKEN: '', PUBLIC_BASE_URL: `http://localhost:${PORT}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((res, rej) => {
      proc.stdout.on('data', (d) => d.toString().includes('listening') && res());
      setTimeout(() => rej(new Error('server did not start')), 5000);
    });

    const tw = await fetch(`http://localhost:${PORT}/twiml`, { method: 'POST', body: 'From=%2B15550001111&CallSid=CA123' });
    const xml = await tw.text();
    assert.match(xml, /<ConversationRelay [^>]*url="ws:\/\/localhost:18790\/relay"/);
    assert.match(xml, /dtmfDetection="true"/);

    const ws = new WebSocket(`ws://localhost:${PORT}/relay`);
    const got = [];
    ws.on('message', (m) => got.push(JSON.parse(m.toString())));
    await new Promise((r) => ws.on('open', r));
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    ws.send(JSON.stringify({ type: 'setup', callSid: 'CA123', from: 'client:test' }));
    await wait(300);
    assert.ok(got.some((m) => m.type === 'text' && /Welcome to Night Call/.test(m.token)));
    assert.ok(got.some((m) => m.type === 'config' && m.language?.voice), 'voice switches via config');

    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'Who did it?', last: true }));
    ws.send(JSON.stringify({ type: 'dtmf', digit: '*' }));
    await wait(300);
    assert.ok(got.some((m) => m.type === 'text' && /Time to vote/.test(m.token)));

    const health = await (await fetch(`http://localhost:${PORT}/health`)).json();
    assert.equal(health.sessions, 1);
    ws.close();
  } finally {
    proc.kill();
  }
});
