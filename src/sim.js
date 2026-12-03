// Play Night Call in the terminal, no phone needed. Uses the same Session as the real call.
//   type text      -> what you say
//   #3  / #*       -> press keypad 3 / star
//   !cut words...  -> simulate interrupting the last line after "words..."
//   /quit
import readline from 'node:readline';
import { config } from './config.js';
import { createRouter } from './llm/router.js';
import { Session } from './relay/session.js';
import { npcById } from './game/roster.js';

const quietLog = { info: () => {}, warn: (...a) => console.warn('  (warn)', ...a), error: (...a) => console.error('  (error)', ...a) };
const verbose = process.argv.includes('--verbose');
const llm = createRouter({ logger: verbose ? console : quietLog });

const transport = {
  async say(speaker, text, { whisper } = {}) {
    const who = speaker === 'narrator' ? 'NARRATOR' : npcById(speaker)?.name?.toUpperCase();
    console.log(`  ${who}${whisper ? ' (whispering)' : ''}: ${text}`);
  },
  async play(url) {
    console.log(`  [sound] ${url}`);
  },
  async sms(body) {
    console.log(`  [SMS] ${body}`);
    return true;
  },
  async end() {
    console.log('  [call ended]');
    process.exit(0);
  },
};

const session = new Session({
  transport,
  llm,
  logger: quietLog,
  gameOptions: { playerRole: config.game.playerRole, maxDays: config.game.maxDays },
  options: { dayMaxExchanges: config.game.dayMaxExchanges },
});

console.log(`Night Call simulator — LLM: ${llm.providers.join(' > ')}`);
if (process.argv.includes('--reveal')) console.log(`  (debug) Mafia is ${session.game.mafia.name}`);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'YOU> ' });
await session.start();
rl.prompt();
rl.on('line', async (line) => {
  const s = line.trim();
  if (s === '/quit') process.exit(0);
  if (s.startsWith('#')) await session.onDigit(s.slice(1, 2));
  else if (s.startsWith('!cut')) session.onInterrupt(s.slice(4));
  else if (s) await session.onSpeech(s);
  rl.prompt();
});
