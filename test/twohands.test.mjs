// Playing two hands: the second spot, the right bets, and the swings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Table, cardsValue } from '../js/game/table.js';
import { rulesFor } from '../js/engine/rules.js';
import { mulberry32 } from '../js/engine/rng.js';
import { runningCount } from '../js/engine/hilo.js';
import { DEFAULT_RAMPS, twoHandBets, twoHandUnits } from '../js/game/rampmath.js';
import { analyzeSession, longRunEv, roundVariance } from '../js/game/sessionvalue.js';

test('the second spot plays its own hand, sits out on 0, and the count stays right', async () => {
  for (const preset of ['shoe-6d-h17', 'dd-pitch', 'euro-enhc', 'double-exposure']) {
    const rand = mulberry32(21);
    const t = new Table({ rules: rulesFor(preset), rand, bots: 2, mySpots: 2 });
    const mine = t.seats.filter((s) => s.me);
    assert.deepEqual(mine.map((s) => s.spot), [1, 2]);
    assert.equal(mine[1].index, mine[0].index + 1);
    let two = false;
    const io = { bet: (s) => (s.spot === 2 ? (two ? 3 : 0) : 3), insurance: () => false, pause() {}, update() {},
      decide: (s, h, o) => (o.canSplit && rand() < 0.4 ? 'split' : o.canDouble && rand() < 0.2 ? 'double' : cardsValue(h.cards).total < 17 ? 'hit' : 'stand') };
    for (let i = 0; i < 300; i++) {
      if (t.needsShuffle) t.newShoe();
      two = i % 2 === 1;
      const { results } = await t.playRound(io);
      assert.equal(results.filter((r) => r.me).length, two ? 2 : 1);
      assert.equal(mine[1].hands.length > 0, two);
      assert.equal(t.rc, runningCount(t.shoe.slice(1, t.pos).map((c) => c.v)), `${preset} round ${i}`);
      assert.equal(t.discards, t.pos);
    }
  }
});

test('an unused second spot changes nothing', async () => {
  const play = async (mySpots) => {
    const t = new Table({ rules: rulesFor('sd-32'), rand: mulberry32(5), bots: 3, mySpots });
    const out = [];
    const io = { bet: (s) => (s.spot === 2 ? 0 : 1), insurance: () => false, pause() {}, update() {}, decide: (s, h) => (cardsValue(h.cards).total < 17 ? 'hit' : 'stand') };
    for (let i = 0; i < 100; i++) { if (t.needsShuffle) t.newShoe(); out.push((await t.playRound(io)).results.map((r) => r.net)); }
    return { out, shuffles: t.shuffles };
  };
  assert.deepEqual(await play(2), await play(1));
});

test('single deck, crowded table: no second hand without the cards for it', () => {
  const t = new Table({ rules: rulesFor('sd-32'), rand: mulberry32(5), bots: 4, mySpots: 2 });
  assert.equal(t.secondSpotFits, false);
});

test('bets for two hands: about three quarters each, never at the ramp minimum', () => {
  assert.deepEqual([2, 3, 4, 6, 8, 12].map(twoHandUnits), [[1, 2], [2], [3], [4, 5], [6], [9]]);
  assert.deepEqual([-3, 1, 2, 3, 4, 5].map((tc) => twoHandBets(DEFAULT_RAMPS.shoe, tc)), [[], [], [1, 2], [3], [6], [9]]);
});

test('two hands swing less than one hand of the same total', () => {
  assert.ok(Math.abs(roundVariance(2, 2) / roundVariance(2, 1) - 0.685) < 1e-9);
  const o = { presetId: 'shoe-6d-h17', rules: rulesFor('shoe-6d-h17') };
  const r = { bet: 12, tc: 4, net: 0, mistakes: [] };
  const one = analyzeSession([r], o).totals, two = analyzeSession([{ ...r, hands: 2 }], o).totals;
  assert.equal(one.expected, two.expected);
  assert.ok(two.sd < one.sd);
});

test('long run: two hands earn more per round at about the same risk', () => {
  for (const [id, kind] of [['shoe-6d-h17', 'shoe'], ['shoe-6d-s17', 'shoe'], ['dd-faceup', 'double']]) {
    const f = (twoHands) => longRunEv(id, rulesFor(id), DEFAULT_RAMPS[kind], 0.5, { twoHands });
    const a = f(false), b = f(true);
    const risk = (x) => x.per100 / x.sd ** 2;      // risk of ruin falls with EV / variance
    assert.ok(b.per100 > a.per100 * 1.2, `${id} ${a.per100} ${b.per100}`);
    assert.ok(risk(b) > risk(a) * 0.95, `${id} ${risk(a)} ${risk(b)}`);
  }
});
