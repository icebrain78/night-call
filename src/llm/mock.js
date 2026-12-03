// Offline provider for tests and the simulator without API keys.
// It reads the alive seats from the prompt and returns canned but valid JSON.

function aliveSeats(user) {
  const m = user.match(/Alive villagers: ([^\n]+)/);
  if (!m) return [1, 2, 3, 4, 5];
  return [...m[1].matchAll(/(\d)=/g)].map((x) => Number(x[1]));
}

function validTargets(user) {
  const m = user.match(/Valid targets[^:]*: ([^\n]+)/);
  return m ? [...m[1].matchAll(/(\d)=/g)].map((x) => Number(x[1])) : [];
}

export const mockProvider = {
  name: 'mock',
  available: () => true,
  async call({ user, task }) {
    const seats = aliveSeats(user);
    let out;
    if (task === 'opening') {
      out = { lines: seats.slice(0, 2).map((s) => ({ speaker: s, text: `Seat ${s} here. Someone in this room is lying.` })) };
    } else if (task === 'reply') {
      out = { lines: [{ speaker: seats[0], text: 'That is a fair question. I was home all night.' }], wantsVote: /\bvote\b/i.test(user.split('Transcript so far:')[1]?.split('\n').filter((l) => l.includes('Caller:')).pop() || '') };
    } else if (task === 'votes') {
      const human = Number(user.match(/caller voted for seat (\d)/)?.[1]);
      out = {
        votes: seats.map((s) => {
          const target = s === human ? seats.find((x) => x !== s) : human || seats.find((x) => x !== s);
          return { voter: s, target, line: `I vote for seat ${target}.` };
        }),
      };
    } else if (task === 'night') {
      const t = validTargets(user);
      out = { whisper: 'Quietly now. Nobody will hear a thing.', target: t[0] };
    } else {
      out = {};
    }
    return { text: JSON.stringify(out), usage: { mock: true } };
  },
};
