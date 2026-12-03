import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, ROLES } from '../src/game/engine.js';
import { Session } from '../src/relay/session.js';
import { createRouter } from '../src/llm/router.js';
import { computeSignature, isValidSignature } from '../src/twilio.js';

const seq = (vals) => {
  let i = 0;
  return () => vals[i++ % vals.length];
};
const silent = { info() {}, warn() {}, error() {} };

test('roles: one NPC mafia, caller is detective by default', () => {
  const g = new Game({ rng: seq([0.3]) });
  assert.equal(g.players.filter((p) => p.role === ROLES.MAFIA).length, 1);
  assert.equal(g.mafia.human, false);
  assert.equal(g.human.role, ROLES.DETECTIVE);
});

test('vote eliminating the mafia means town wins', () => {
  const g = new Game({ rng: seq([0]) }); // seat 1 is mafia
  assert.equal(g.mafia.id, 1);
  const r = g.resolveVote({ 0: 1, 2: 1, 3: 1, 4: 2, 5: 2 });
  assert.equal(r.eliminated.id, 1);
  assert.equal(g.winner, 'town');
});

test('tie is broken by the caller vote', () => {
  const g = new Game({ rng: seq([0]) });
  const r = g.resolveVote({ 0: 3, 1: 2, 2: 3, 4: 2, 5: 1 });
  assert.equal(r.tie, true);
  assert.equal(r.eliminated.id, 3);
});

test('name detection in speech', () => {
  const g = new Game();
  assert.equal(g.findNpcInText('I think the doc is lying, I vote Harlan')?.id, 4);
  assert.equal(g.findNpcInText('nobody'), undefined);
});

test('night kill never targets mafia; fallback avoids caller on night 1', () => {
  const g = new Game({ rng: seq([0]) });
  assert.equal(g.nightKill(1), null);
  for (let i = 0; i < 20; i++) assert.notEqual(new Game({ rng: Math.random }).fallbackNightTarget(), 0);
});

test('twilio signature round-trip', () => {
  const params = { CallSid: 'CA1', From: '+15551234567' };
  const sig = computeSignature('token', 'https://x.test/twiml', params);
  assert.ok(isValidSignature({ authToken: 'token', signature: sig, url: 'https://x.test/twiml', params }));
  assert.ok(!isValidSignature({ authToken: 'token', signature: sig, url: 'https://x.test/other', params }));
});

test('full game plays to the end with the mock LLM', async () => {
  const said = [];
  const sms = [];
  let ended = false;
  const transport = {
    say: async (s, t) => said.push([s, t]),
    play: async () => {},
    sms: async (b) => (sms.push(b), true),
    end: async () => {
      ended = true;
    },
  };
  const s = new Session({
    transport,
    llm: createRouter({ order: ['mock'], logger: silent }),
    logger: silent,
    gameOptions: { rng: seq([0.99, 0.1, 0.5]), maxDays: 2 },
    options: { dayMaxExchanges: 2 },
  });
  await s.start();
  assert.match(sms[0], /DETECTIVE/);
  await s.onSpeech('Victor, where were you last night?');
  await s.onSpeech("Let's vote now");
  assert.equal(s.game.phase, 'vote');
  const suspect = s.game.aliveNpcs().find((p) => p.role !== 'mafia').id;
  await s.onDigit(String(suspect));
  if (s.game.phase === 'night') {
    await s.onDigit(String(s.game.mafia.id)); // investigate the mafia
    assert.ok(sms.some((m) => /THE MAFIA/.test(m)));
    assert.equal(s.game.day, 2);
    await s.onDigit('*');
    await s.onDigit(String(s.game.mafia.id));
  }
  assert.equal(s.game.phase, 'over');
  assert.ok(ended);
  assert.ok(said.length > 8);
});

import { parseSeat } from '../src/relay/session.js';
test('spoken seat numbers', () => {
  assert.equal(parseSeat('3'), 3);
  assert.equal(parseSeat('Number one'), 1);
  assert.equal(parseSeat('seat five.'), 5);
  assert.equal(parseSeat('two'), 2);
  assert.equal(parseSeat('I was there for an hour'), null);
  assert.equal(parseSeat('9'), null);
});

test('interrupt keeps only what the caller heard', async () => {
  const s = new Session({
    transport: { say: async () => {}, play: async () => {}, sms: async () => true, end: async () => {} },
    llm: createRouter({ order: ['mock'], logger: silent }),
    logger: silent,
    gameOptions: { rng: seq([0.99, 0.1]) },
  });
  await s.start();
  await s.onSpeech('Who did it?'); // mock replies with one line from the first alive seat
  const before = s.game.history.length;
  // pretend two more lines were sent this turn
  s.spokenThisTurn.push({ speaker: 2, text: 'I was at the forge.', entry: s.game.log(2, 'I was at the forge.') });
  s.spokenThisTurn.push({ speaker: 3, text: 'Me too.', entry: s.game.log(3, 'Me too.') });
  const first = s.spokenThisTurn[0].text;
  s.onInterrupt(`${first}I was at`);
  const texts = s.game.history.map((h) => h.text);
  assert.ok(texts.some((t) => t.startsWith('I was at') && t.includes('cut off')));
  assert.ok(!texts.includes('Me too.'));
  assert.equal(s.game.history.length, before + 1);
});

import { tallyLine } from '../src/relay/session.js';
test('vote tally line', () => {
  const g = new Game();
  assert.equal(tallyLine(g, { 0: 2, 1: 2, 3: 2, 4: 5, 5: 2 }), 'Four votes for Victor, one for Jesse.');
});
