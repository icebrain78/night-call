// One call = one Session. Turns caller input (speech, keypad, interrupts) into game moves
// and spoken lines. Transport-agnostic: the same class drives the phone call and the CLI simulator.
import { Game, ROLES } from '../game/engine.js';
import { STATIC_SYSTEM, dynamicSystem, TASKS } from '../llm/prompts.js';

const VOTE_WORDS = /\b(let'?s vote|vote now|time to vote|start the vote|i want to vote|call a vote|ready to vote)\b/i;
const NUMBER_WORDS = { one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5 };

/** Seat number spoken aloud: "1", "number one", "seat three". Short utterances only, to avoid "for" in sentences. */
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** First part of `text` whose normalized length is `n` characters. */
function partialText(text, n) {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (/[a-z0-9]/i.test(text[i])) count++;
    if (count >= n) return text.slice(0, i + 1);
  }
  return n > 0 ? text : '';
}

const NUM = ['no', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
/** "Three votes for Victor, two for Lily." */
export function tallyLine(game, votes) {
  const count = {};
  for (const t of Object.values(votes)) count[t] = (count[t] || 0) + 1;
  const parts = Object.entries(count)
    .sort((a, b) => b[1] - a[1])
    .map(([id, n], i) => {
      const name = game.player(Number(id))?.name;
      const num = i === 0 ? NUM[n] : NUM[n].toLowerCase();
      return i === 0 ? `${num} vote${n > 1 ? 's' : ''} for ${name}` : `${num} for ${name}`;
    });
  return `${parts.join(', ')}.`;
}

export function parseSeat(text) {
  const t = (text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim();
  const digit = t.match(/\b([1-5])\b/);
  if (digit) return Number(digit[1]);
  const words = t.split(/\s+/).filter((w) => !['number', 'seat', 'press', 'i', 'pick', 'choose', 'vote'].includes(w));
  if (words.length === 1 && NUMBER_WORDS[words[0]]) return NUMBER_WORDS[words[0]];
  return null;
}

export class Session {
  /**
   * @param {object} deps
   * @param {{say:Function, play:Function, sms:Function, end:Function}} deps.transport
   * @param {{json:Function}} deps.llm
   * @param {object} deps.gameOptions passed to Game
   * @param {object} [deps.options] { dayMaxExchanges, nightSoundUrl }
   * @param {Console} [deps.logger]
   */
  constructor({ transport, llm, gameOptions = {}, options = {}, logger = console }) {
    this.t = transport;
    this.llm = llm;
    this.log = logger;
    this.opts = { dayMaxExchanges: 5, nightSoundUrl: '', ...options };
    this.game = new Game(gameOptions);
    this.queue = Promise.resolve();
    this.spokenThisTurn = []; // [{ speaker, text }] lines sent since the caller last spoke
  }

  // ---- public entry points (serialized so turns never overlap) ----
  start() {
    return this.#enqueue(() => this.#intro());
  }
  onSpeech(text) {
    return this.#enqueue(() => this.#handleSpeech(text));
  }
  onDigit(digit) {
    return this.#enqueue(() => this.#handleDigit(String(digit)));
  }
  /** Caller talked over a line: record only the part that was actually heard. */
  onInterrupt(utteranceUntilInterrupt = '') {
    const heard = norm(utteranceUntilInterrupt);
    const lines = this.spokenThisTurn;
    if (!lines.length) return;
    // Conversation Relay reports everything played in this talk cycle as one string.
    // Walk the lines we sent until we've covered what was heard: that line was cut, later ones were never heard.
    let covered = 0;
    let cutIdx = lines.length - 1;
    for (let i = 0; i < lines.length; i++) {
      const len = norm(lines[i].text).length;
      if (covered + len > heard.length) {
        cutIdx = i;
        break;
      }
      covered += len;
      if (i === lines.length - 1) return; // everything was fully heard
    }
    const cut = lines[cutIdx];
    const partial = partialText(cut.text, heard.length - covered);
    if (cut.entry) cut.entry.text = partial ? `${partial} — (cut off by the Stranger)` : '(cut off before speaking)';
    this.game.forget(lines.slice(cutIdx + 1).map((l) => l.entry));
    this.spokenThisTurn = lines.slice(0, cutIdx + 1);
    const who = cut.speaker === 'narrator' ? 'narrator' : this.game.player(cut.speaker)?.name;
    this.log.info?.(`[session] interrupted ${who} after "${partial}" (dropped ${lines.length - cutIdx - 1} unheard lines)`);
  }

  #enqueue(fn) {
    this.queue = this.queue.then(fn).catch((err) => {
      this.log.error?.('[session] error', err);
      return this.#say('narrator', 'The line crackles... Say that again?');
    });
    return this.queue;
  }

  // ---- speaking helpers ----
  async #say(speaker, text, opts = {}) {
    if (!text) return;
    const entry = this.game.log(speaker, text);
    this.spokenThisTurn.push({ speaker, text, entry });
    await this.t.say(speaker, text, opts);
  }
  async #sayLines(lines = []) {
    const g = this.game;
    const seen = new Set();
    for (const l of lines.slice(0, 3)) {
      const p = g.player(Number(l.speaker));
      if (!p || p.human || !p.alive || !l.text) continue;
      if (seen.has(p.id) && lines.length > 1) continue;
      seen.add(p.id);
      await this.#say(p.id, String(l.text).slice(0, 220));
    }
  }
  #prompt(taskName, ...args) {
    return { staticSystem: STATIC_SYSTEM, dynamicSystem: dynamicSystem(this.game), user: TASKS[taskName](this.game, ...args) };
  }
  async #secret(text) {
    const sent = await this.t.sms(text);
    if (sent) await this.#say('narrator', 'Check your phone. A secret message just arrived.');
    else await this.#say('narrator', `Psst... only you can hear this. ${text}`);
  }

  // ---- phases ----
  async #intro() {
    const g = this.game;
    g.phase = 'intro';
    const names = g.aliveNpcs().map((p) => p.name);
    const cast = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    await this.#say(
      'narrator',
      `Welcome to Night Call. You are a stranger who arrived in town last night, and this morning the mayor was found dead. One of five villagers is the Mafia: ${cast}. Question them and listen for lies. Press star when you're ready to vote.`,
    );
    const roleText =
      g.human.role === ROLES.DETECTIVE
        ? 'NIGHT CALL - your secret role: DETECTIVE. Each night you will investigate one villager.'
        : 'NIGHT CALL - your secret role: VILLAGER. Find the Mafia before it is too late.';
    await this.#secret(roleText);
    g.phase = 'day';
    await this.#opening();
  }

  async #opening() {
    const { data } = await this.llm.json('opening', this.#prompt('opening'));
    await this.#sayLines(data.lines);
  }

  async #handleSpeech(text) {
    const g = this.game;
    const said = (text || '').trim();
    if (!said || g.phase === 'over') return;
    this.spokenThisTurn = [];
    g.log(0, said);

    if (g.phase === 'vote') {
      const target = g.findNpcInText(said) || this.#aliveNpcAt(parseSeat(said));
      if (target) return this.#runVote(target.id);
      return this.#say('narrator', 'Press the number of the villager you vote for, or say their name.');
    }
    if (g.phase === 'night') {
      const target = g.findNpcInText(said) || this.#aliveNpcAt(parseSeat(said));
      if (target) return this.#runInvestigation(target.id);
      return this.#say('narrator', 'Press a number from 1 to 5 to investigate someone.');
    }
    if (g.phase !== 'day') return;

    if (VOTE_WORDS.test(said)) return this.#callVote();
    g.exchanges += 1;
    const { data } = await this.llm.json('reply', this.#prompt('reply'));
    await this.#sayLines(data.lines);
    if (data.wantsVote || g.exchanges >= this.opts.dayMaxExchanges) await this.#callVote();
  }

  #aliveNpcAt(seat) {
    const p = seat != null ? this.game.player(seat) : null;
    return p && !p.human && p.alive ? p : null;
  }

  async #handleDigit(d) {
    const g = this.game;
    this.spokenThisTurn = [];
    if (g.phase === 'day' && (d === '*' || d === '#')) return this.#callVote();
    if (g.phase === 'day') return this.#say('narrator', 'Keep talking, or press star when you are ready to vote.');
    const seat = Number(d);
    const p = g.player(seat);
    const validNpc = p && !p.human && p.alive;
    if (g.phase === 'vote') {
      if (validNpc) return this.#runVote(seat);
      return this.#say('narrator', 'That seat is empty. Pick a villager who is still alive.');
    }
    if (g.phase === 'night') {
      if (validNpc) return this.#runInvestigation(seat);
      return this.#say('narrator', 'Pick a villager who is still alive.');
    }
  }

  async #callVote() {
    const g = this.game;
    g.phase = 'vote';
    const options = g.aliveNpcs().map((p) => `${p.id} for ${p.name}`).join(', ');
    await this.#say('narrator', `Time to vote. Press ${options}.`);
  }

  async #runVote(humanTarget) {
    const g = this.game;
    g.phase = 'resolving'; // ignore extra key presses while votes are counted
    const votes = { 0: humanTarget };
    await this.#say('narrator', `You vote for ${g.player(humanTarget).name}. The others are making up their minds...`);
    try {
      const { data } = await this.llm.json('votes', this.#prompt('votes', humanTarget));
      const spoken = [];
      for (const v of data.votes || []) {
        const voter = g.player(Number(v.voter));
        const target = g.player(Number(v.target));
        if (!voter?.alive || voter.human || !target?.alive || target.human || voter.id === target.id) continue;
        votes[voter.id] = target.id;
        spoken.push({ voter, line: v.line || `I vote ${target.name}.` });
      }
      // Only two villagers announce their vote in their own voice; the narrator reads the tally.
      // (Fewer voice switches per turn keeps us under Conversation Relay's config-message rate limit.)
      for (const { voter, line } of spoken.slice(0, 2)) await this.#say(voter.id, line);
      await this.#say('narrator', tallyLine(g, votes));
    } catch (err) {
      this.log.warn?.('[session] vote LLM failed, using caller vote only', err.message);
    }
    const { eliminated, tie } = g.resolveVote(votes);
    if (!eliminated) {
      await this.#say('narrator', tie ? 'A tie, and nobody leaves the table tonight.' : 'Nobody is eliminated.');
    } else {
      const reveal = eliminated.role === ROLES.MAFIA ? 'was the Mafia!' : `was an innocent ${eliminated.role}.`;
      await this.#say('narrator', `The village has spoken. ${eliminated.name} ${reveal}`);
    }
    if (g.phase === 'over' || g.endOfDayCheck()) return this.#finish();
    return this.#night();
  }

  async #night() {
    const g = this.game;
    g.phase = 'night';
    if (this.opts.nightSoundUrl) await this.t.play(this.opts.nightSoundUrl);
    await this.#say('narrator', 'Night falls over the village. Everyone closes their eyes...');
    let target = null;
    try {
      const { data } = await this.llm.json('night', this.#prompt('night'));
      if (data.whisper) await this.#say(g.mafia.id, data.whisper, { whisper: true });
      target = Number(data.target);
    } catch (err) {
      this.log.warn?.('[session] night LLM failed', err.message);
    }
    this.pendingKill = Number.isInteger(target) ? target : null;
    if (g.human.role === ROLES.DETECTIVE) {
      const options = g.aliveNpcs().map((p) => `${p.id} for ${p.name}`).join(', ');
      return this.#say('narrator', `Detective, choose someone to investigate. Press ${options}.`);
    }
    return this.#dawn();
  }

  async #runInvestigation(seat) {
    this.game.phase = 'resolving';
    const r = this.game.investigate(seat);
    if (r) await this.#secret(`NIGHT CALL - investigation: ${r.name} is ${r.isMafia ? 'THE MAFIA' : 'innocent'}.`);
    return this.#dawn();
  }

  async #dawn() {
    const g = this.game;
    let victimId = this.pendingKill;
    const v = g.player(victimId);
    const valid = v && v.alive && v.role !== ROLES.MAFIA && !(v.human && g.day === 1);
    if (!valid) victimId = g.fallbackNightTarget();
    const victim = victimId != null ? g.nightKill(victimId) : null;
    if (g.phase === 'over') return this.#finish();
    g.startNextDay();
    await this.#say(
      'narrator',
      victim ? `Morning comes. ${victim.name} was found dead. Day ${g.day} begins.` : `Morning comes. Somehow, everyone survived. Day ${g.day} begins.`,
    );
    await this.#opening();
  }

  async #finish() {
    const g = this.game;
    g.phase = 'over';
    const mafia = g.mafia;
    const msg =
      g.winner === 'town'
        ? `You did it. The Mafia was ${mafia.name}. The village is safe.`
        : `The Mafia wins. It was ${mafia.name} all along.`;
    await this.#say('narrator', `${msg} Thanks for playing Night Call. Call back any time for a new mystery.`);
    await this.t.sms(`NIGHT CALL - ${g.winner === 'town' ? 'You won' : 'You lost'}. The Mafia was ${mafia.name}.`);
    await this.t.end();
  }
}
