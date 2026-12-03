// Compare Gemini models on a real Night Call turn: latency, valid JSON, sample line.
// Usage: node --env-file=.env scripts/bench-gemini.js model1 model2 ...
import { Game } from '../src/game/engine.js';
import { STATIC_SYSTEM, dynamicSystem, TASKS } from '../src/llm/prompts.js';
import { extractJson } from '../src/llm/router.js';

const key = process.env.GEMINI_API_KEY;
const models = process.argv.slice(2);
if (!key || !models.length) {
  console.error('Usage: node --env-file=.env scripts/bench-gemini.js <model> [model...]');
  process.exit(1);
}

const g = new Game();
g.phase = 'day';
g.log('narrator', 'Welcome to Night Call. The mayor was found dead this morning.');
g.log(2, 'I was at the forge all night. Ask anyone.');
g.log(0, 'Victor, nobody saw you at the forge. And Martha, you said you heard footsteps?');
const body = (thinkingLevel) => {
  const generationConfig = { responseMimeType: 'application/json', temperature: 0.9, maxOutputTokens: 800 };
  if (thinkingLevel) generationConfig.thinkingConfig = { thinkingLevel };
  return JSON.stringify({
    systemInstruction: { parts: [{ text: `${STATIC_SYSTEM}\n\n${dynamicSystem(g)}` }] },
    contents: [{ role: 'user', parts: [{ text: TASKS.reply(g) }] }],
    generationConfig,
  });
};

for (const model of models) {
  for (const level of ['', process.env.GEMINI_THINKING_LEVEL || 'minimal']) {
    const times = [];
    let sample = '';
    let error = '';
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now();
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: body(level),
      });
      const ms = Date.now() - t0;
      if (!res.ok) {
        error = `HTTP ${res.status} ${(await res.text()).replace(/\s+/g, ' ').slice(0, 120)}`;
        break;
      }
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
      try {
        const j = extractJson(text);
        sample = j.lines?.map((l) => `${g.player(Number(l.speaker))?.name}: ${l.text}`).join(' / ') || text.slice(0, 120);
        times.push(ms);
      } catch {
        error = `bad JSON: ${text.slice(0, 80)}`;
      }
    }
    const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : '-';
    console.log(`\n${model} thinking=${level || 'default'}  avg ${avg} ms  ok ${times.length}/3 ${error ? ' ERR ' + error : ''}`);
    if (sample) console.log(`  ${sample}`);
  }
}
