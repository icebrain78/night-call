// Pure game state for one call. No I/O here, so it is easy to test.
import { NPCS } from './roster.js';

export const ROLES = { MAFIA: 'mafia', DETECTIVE: 'detective', VILLAGER: 'villager' };

export class Game {
  /**
   * @param {object} opts
   * @param {() => number} [opts.rng] random source in [0,1)
   * @param {'detective'|'villager'|'random'} [opts.playerRole]
   * @param {number} [opts.maxDays]
   */
  constructor({ rng = Math.random, playerRole = 'detective', maxDays = 2, mafiaSeat = 0 } = {}) {
    this.rng = rng;
    this.maxDays = maxDays;
    this.day = 1;
    this.phase = 'intro'; // intro | day | vote | night | over
    this.exchanges = 0; // player utterances in the current day
    this.history = []; // { day, phase, speaker, text }
    this.investigations = []; // { target, role } known only to the human detective
    this.lastVictim = null;
    this.winner = null; // 'town' | 'mafia'
    this.players = [
      { id: 0, name: 'You', human: true, alive: true, role: ROLES.VILLAGER },
      ...NPCS.map((n) => ({ id: n.id, name: n.name, human: false, alive: true, role: ROLES.VILLAGER })),
    ];
    this.#assignRoles(playerRole, mafiaSeat);
  }

  #pick(arr) {
    return arr[Math.floor(this.rng() * arr.length)];
  }

  #assignRoles(playerRole, mafiaSeat = 0) {
    // The mafia is always an NPC, so the caller is never the villain. mafiaSeat fixes it (demo recordings only).
    const mafia = this.players.find((p) => !p.human && p.id === mafiaSeat) || this.#pick(this.players.filter((p) => !p.human));
    mafia.role = ROLES.MAFIA;
    const human = this.players[0];
    const wantDetective = playerRole === 'detective' || (playerRole === 'random' && this.rng() < 0.5);
    if (wantDetective) {
      human.role = ROLES.DETECTIVE;
    } else {
      this.#pick(this.players.filter((p) => !p.human && p.role !== ROLES.MAFIA)).role = ROLES.DETECTIVE;
    }
  }

  get human() {
    return this.players[0];
  }
  get mafia() {
    return this.players.find((p) => p.role === ROLES.MAFIA);
  }
  get detective() {
    return this.players.find((p) => p.role === ROLES.DETECTIVE);
  }
  player(id) {
    return this.players.find((p) => p.id === id);
  }
  alive() {
    return this.players.filter((p) => p.alive);
  }
  aliveNpcs() {
    return this.alive().filter((p) => !p.human);
  }

  /** Find an alive NPC mentioned by name in free text ("I vote Victor"). */
  findNpcInText(text) {
    const t = (text || '').toLowerCase();
    return this.aliveNpcs().find((p) => {
      const parts = p.name.toLowerCase().split(' ');
      return parts.some((w) => w.length > 2 && new RegExp(`\\b${w}\\b`).test(t));
    });
  }

  log(speaker, text) {
    const entry = { day: this.day, phase: this.phase, speaker, text };
    this.history.push(entry);
    return entry;
  }

  /** Remove transcript entries the caller never heard (talked over before they played). */
  forget(entries) {
    const drop = new Set(entries);
    this.history = this.history.filter((h) => !drop.has(h));
  }

  /** Replace the text of the most recent line by `speaker` (used when the caller interrupts). */
  truncateLast(speaker, spokenText) {
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].speaker === speaker) {
        this.history[i].text = `${spokenText} — (cut off)`;
        return;
      }
    }
  }

  /**
   * @param {Record<number, number>} votes voterId -> targetId
   * @returns {{ eliminated: object|null, tally: Record<number, number>, tie: boolean }}
   */
  resolveVote(votes) {
    const tally = {};
    for (const [voter, target] of Object.entries(votes)) {
      const v = this.player(Number(voter));
      const t = this.player(Number(target));
      if (!v?.alive || !t?.alive || t.human) continue;
      tally[t.id] = (tally[t.id] || 0) + 1;
    }
    const max = Math.max(0, ...Object.values(tally));
    const leaders = Object.keys(tally).filter((k) => tally[k] === max).map(Number);
    let eliminatedId = null;
    let tie = false;
    if (leaders.length === 1) eliminatedId = leaders[0];
    else if (leaders.length > 1) {
      tie = true;
      // The caller's vote breaks ties, so the human always has agency.
      const humanPick = Number(votes[0]);
      eliminatedId = leaders.includes(humanPick) ? humanPick : null;
    }
    const eliminated = eliminatedId != null ? this.player(eliminatedId) : null;
    if (eliminated) eliminated.alive = false;
    this.#checkWin();
    return { eliminated, tally, tie };
  }

  investigate(targetId) {
    const t = this.player(targetId);
    if (!t?.alive || t.human) return null;
    const result = { target: t.id, name: t.name, isMafia: t.role === ROLES.MAFIA };
    this.investigations.push(result);
    return result;
  }

  nightKill(targetId) {
    const t = this.player(targetId);
    if (!t?.alive || t.role === ROLES.MAFIA) return null;
    t.alive = false;
    this.lastVictim = t;
    this.#checkWin();
    return t;
  }

  /** Default night target when the LLM gives an invalid one: never the caller on night 1. */
  fallbackNightTarget() {
    const options = this.alive().filter((p) => p.role !== ROLES.MAFIA && !(p.human && this.day === 1));
    return this.#pick(options)?.id ?? null;
  }

  startNextDay() {
    this.day += 1;
    this.exchanges = 0;
    this.phase = 'day';
  }

  #checkWin() {
    if (!this.mafia.alive) this.winner = 'town';
    else if (!this.human.alive) this.winner = 'mafia';
    else if (this.alive().filter((p) => p.role !== ROLES.MAFIA).length <= 1) this.winner = 'mafia';
    if (this.winner) this.phase = 'over';
  }

  /** Called after a day's vote when the mafia survived. */
  endOfDayCheck() {
    if (!this.winner && this.day >= this.maxDays) {
      this.winner = 'mafia';
      this.phase = 'over';
    }
    return this.winner;
  }
}
