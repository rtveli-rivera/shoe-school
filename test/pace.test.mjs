// Dealing speed: a person has to be able to count every card at every setting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PACES, TRAINED_DECK_SECONDS, paceById, nextPace, paceFromOldSpeed, pauseMs, drillPauseMs } from '../js/game/pace.js';
import { Table, cardsValue } from '../js/game/table.js';
import { rulesFor } from '../js/engine/rules.js';
import { mulberry32 } from '../js/engine/rng.js';

test('no setting deals a deck faster than a trained counter can count one', () => {
  for (const p of PACES) assert.ok((p.ms * 52) / 1000 >= TRAINED_DECK_SECONDS, `${p.id}: a deck in ${(p.ms * 52) / 1000}s`);
  assert.deepEqual(PACES.map((p) => p.ms), PACES.map((p) => p.ms).sort((a, b) => b - a), 'slowest first');
  assert.equal(paceById('normal').ms, 1000);
  assert.equal(paceById(undefined).id, 'normal');
  assert.equal(nextPace('pro').id, 'learning');
});

test('speeds saved by older versions carry over by name', () => {
  assert.deepEqual([0.5, 1, 1.6, 2.5, 7].map(paceFromOldSpeed), ['learning', 'normal', 'brisk', 'pro', 'normal']);
});

// Play real rounds and add up the time the simulator would wait, checking that
// each card another player or the dealer gets stays the newest for a full beat.
test('every card at the table gets its full time', async () => {
  for (const preset of ['shoe-6d-h17', 'dd-pitch', 'euro-enhc', 'double-exposure']) {
    const ms = paceById('normal').ms;
    const t = new Table({ rules: rulesFor(preset), rand: mulberry32(3), bots: 3 });
    const shownFor = new Map();
    let lastAction = null;
    const wait = (n) => { if (t.last) shownFor.set(t.last, (shownFor.get(t.last) || 0) + n); };
    const io = {
      bet: async () => 1, insurance: async () => false, update() {},
      pause: async (kind) => wait(pauseMs(kind, ms, { mine: Boolean(t.activeSeat?.me), stood: lastAction === 'stand' })),
      decide: async (seat, hand) => {
        if (!seat.me) wait(pauseMs('think', ms));
        lastAction = cardsValue(hand.cards).total < 17 ? 'hit' : 'stand';
        return lastAction;
      },
    };
    for (let i = 0; i < 40; i++) {
      if (t.needsShuffle) t.newShoe();
      shownFor.clear();
      await t.playRound(io);
      const mine = new Set(t.seats[t.myIndex].hands.flatMap((h) => h.cards));
      for (const s of t.seats) for (const h of s.hands) for (const c of h.cards) {
        if (!mine.has(c)) assert.ok(shownFor.get(c) >= ms, `${preset} round ${i}: ${c.r} shown ${shownFor.get(c)}ms`);
      }
    }
  }
});

test('the full-hands drill deals quicker than the simulator, and still readably', () => {
  for (const p of PACES) for (const kind of ['deal', 'dealer', 'action']) {
    assert.ok(drillPauseMs(kind, p.ms) < p.ms);
    assert.ok(drillPauseMs(kind, p.ms) >= 150);
  }
});
