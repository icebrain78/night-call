// A tiny browser phone: call Night Call from any computer with a microphone (Twilio Voice JS SDK).
export const callPageHtml = ({ needsPasscode }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Night Call</title>
<style>
  :root { --bg:#0e0f14; --card:#171923; --text:#e8e6e3; --muted:#9a9aa5; --accent:#e0a84f; --red:#d9534f; --line:#2a2d3a; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:var(--bg); color:var(--text);
         font-family: system-ui, -apple-system, "Segoe UI", sans-serif; padding:16px; }
  .card { width:100%; max-width:380px; background:var(--card); border:1px solid var(--line); border-radius:20px; padding:28px 24px; text-align:center; }
  h1 { margin:0 0 4px; font-size:30px; letter-spacing:1px; }
  .sub { color:var(--muted); font-size:14px; margin-bottom:22px; line-height:1.5; }
  .status { min-height:22px; font-size:15px; margin:14px 0 18px; color:var(--accent); }
  .timer { font-variant-numeric: tabular-nums; color:var(--muted); font-size:13px; min-height:18px; }
  input { width:100%; padding:12px; border-radius:10px; border:1px solid var(--line); background:#0f1118; color:var(--text); font-size:16px; margin-bottom:14px; }
  .main { width:100%; padding:16px; border:0; border-radius:14px; font-size:18px; font-weight:600; cursor:pointer; background:var(--accent); color:#1a1405; }
  .main.hang { background:var(--red); color:#fff; }
  .main:disabled { opacity:.5; cursor:default; }
  .pad { display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-top:18px; }
  .pad button { padding:14px 0; border-radius:12px; border:1px solid var(--line); background:#0f1118; color:var(--text); font-size:18px; cursor:pointer; }
  .pad button small { display:block; font-size:10px; color:var(--muted); margin-top:2px; }
  .pad button:disabled { opacity:.35; cursor:default; }
  .debug { margin-top:16px; text-align:left; }
  .debug .row { display:flex; gap:8px; }
  .debug .row input { margin:0; }
  .debug button { padding:0 16px; border-radius:10px; border:0; background:var(--accent); color:#1a1405; font-weight:600; cursor:pointer; }
  .help { margin-top:18px; color:var(--muted); font-size:12px; line-height:1.6; text-align:left; }
</style>
</head>
<body>
<div class="card">
  <h1>NIGHT CALL</h1>
  <div class="sub">A phone-call Mafia game against five AI villagers.<br>Use headphones for the best experience.</div>
  ${needsPasscode ? '<input id="pass" type="password" placeholder="Passcode" autocomplete="off">' : ''}
  <button id="call" class="main">Call the village</button>
  <div class="status" id="status">Ready</div>
  <div class="timer" id="timer"></div>
  <div class="pad" id="pad">
    <button data-d="1">1<small>Martha</small></button>
    <button data-d="2">2<small>Victor</small></button>
    <button data-d="3">3<small>Lily</small></button>
    <button data-d="4">4<small>Doc Harlan</small></button>
    <button data-d="5">5<small>Jesse</small></button>
    <button data-d="*">*<small>Vote</small></button>
  </div>
  <div id="debug" class="debug" hidden>
    <input id="dkey" type="password" placeholder="Debug key" autocomplete="off">
    <div class="row"><input id="dtext" type="text" placeholder="Type what you would say (or #3, #*)"><button id="dsend">Say</button></div>
  </div>
  <div class="help">Talk normally and interrupt anyone. Press <b>*</b> to start the vote, then a number to vote or investigate.</div>
</div>
<script src="/voice-sdk.js"></script>
<script>
  const $ = (id) => document.getElementById(id);
  const btn = $('call'), statusEl = $('status'), timerEl = $('timer');
  const padButtons = [...document.querySelectorAll('#pad button')];
  let device = null, call = null, t0 = 0, tick = null;
  const setStatus = (s) => (statusEl.textContent = s);
  const setPad = (on) => padButtons.forEach((b) => (b.disabled = !on));
  setPad(false);

  function idle() {
    call = null; clearInterval(tick); timerEl.textContent = '';
    btn.textContent = 'Call the village'; btn.classList.remove('hang'); btn.disabled = false; setPad(false);
  }

  async function getToken() {
    const pass = $('pass') ? $('pass').value : '';
    const res = await fetch('/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: pass }) });
    if (!res.ok) throw new Error(res.status === 401 ? 'Wrong passcode' : res.status === 429 ? 'Too many calls, try later' : res.status === 503 ? 'Browser calling is not set up yet' : 'Server error');
    return (await res.json()).token;
  }

  btn.onclick = async () => {
    if (call) { call.disconnect(); return; }
    btn.disabled = true; setStatus('Connecting...');
    try {
      const token = await getToken();
      if (device) device.destroy();
      device = new Twilio.Device(token, { codecPreferences: ['opus', 'pcmu'], logLevel: 'warn' });
      device.on('error', (e) => setStatus('Error: ' + (e.message || e.code)));
      call = await device.connect();
      btn.textContent = 'Hang up'; btn.classList.add('hang'); btn.disabled = false;
      call.on('accept', () => {
        setStatus('Connected — the village is listening'); setPad(true);
        t0 = Date.now(); tick = setInterval(() => {
          const s = Math.floor((Date.now() - t0) / 1000);
          timerEl.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
        }, 500);
      });
      call.on('disconnect', () => { setStatus('Call ended'); idle(); });
      call.on('cancel', () => { setStatus('Call cancelled'); idle(); });
      call.on('error', (e) => setStatus('Call error: ' + (e.message || e.code)));
    } catch (e) {
      setStatus(e.message || 'Could not connect'); idle();
    }
  };
  padButtons.forEach((b) => (b.onclick = () => call && call.sendDigits(b.dataset.d)));

  // Quiet-office test mode: /call?debug=1 shows a box that sends typed text as your speech.
  if (new URLSearchParams(location.search).has('debug')) {
    $('debug').hidden = false;
    const send = async () => {
      const text = $('dtext').value.trim();
      if (!text) return;
      const callSid = call && call.parameters ? call.parameters.CallSid : '';
      const res = await fetch('/debug/say', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: $('dkey').value, text, callSid }) });
      setStatus(res.ok ? 'You (typed): ' + text : 'Debug error ' + res.status);
      if (res.ok) $('dtext').value = '';
    };
    $('dsend').onclick = send;
    $('dtext').addEventListener('keydown', (e) => e.key === 'Enter' && send());
  }
</script>
</body>
</html>`;
