// No grade may punish the better play: index plays against the engine's own EVs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, rulesFor, keyRank } from '../js/engine/rules.js';
import { decide, indexPlays } from '../js/engine/strategy.js';
import { playGap } from '../js/game/sessionvalue.js';

const ranks = (d) => (d.table === 'pairs' ? [10, 10] : Number(d.row) > 11 ? [10, Number(d.row) - 10] : [Number(d.row) - 2, 2]);

test('in every game, no index play is clearly worse than basic strategy', () => {
  for (const p of PRESETS) {
    const rules = rulesFor(p.id);
    if (rules.variant !== 'classic') continue;
    for (const d of indexPlays(rules).filter((x) => x.set !== 'insurance')) for (let tc = -6; tc <= 7; tc++) {
      const o = { splitCount: 0, tc };
      const a = decide(ranks(d), keyRank(d.up), rules, { ...o, indexSet: 'i18fab4' });
      const b = decide(ranks(d), keyRank(d.up), rules, { ...o, indexSet: 'none' });
      if (a.action === b.action) continue;
      const gap = playGap({ table: a.table, row: a.row, up: keyRank(d.up), chosen: b.action, right: a.action, tc: tc + 0.5, decks: rules.decks * 0.6 }, rules);
      assert.ok(gap !== null && gap > -0.03, `${p.id} ${d.label} at ${tc}: ${a.action} is ${gap} vs ${b.action}`);
    }
  }
});

test('index plays that do not hold in a game are left out', () => {
  const ids = (id) => indexPlays(rulesFor(id)).map((d) => d.id);
  for (const x of ['i18-10v10', 'i18-10vA', 'i18-11vA']) assert.ok(!ids('euro-enhc').includes(x), x);
  assert.ok(ids('shoe-6d-s17').includes('i18-11vA'));
  assert.ok(ids('shoe-6d-h17').includes('i18-9v2') && !ids('dd-faceup').includes('i18-9v2'));
  assert.equal(decide([7, 2], 2, rulesFor('dd-faceup'), { tc: 0, indexSet: 'i18' }).action, 'double');
  assert.equal(decide([6, 5], 1, rulesFor('euro-enhc'), { tc: 6, indexSet: 'i18' }).action, 'hit');
});

test('12 v 5: stand, except at a true count of -3 or lower', () => {
  const at = (tc) => decide([10, 2], 5, rulesFor('shoe-6d-h17'), { tc, indexSet: 'i18' }).action;
  assert.deepEqual([-4, -3, -2, 0, 5].map(at), ['hit', 'hit', 'stand', 'stand', 'stand']);
  const gap = (tc) => playGap({ table: 'hard', row: '12', up: 5, chosen: 'stand', right: 'hit', tc, decks: 3 }, rulesFor('shoe-6d-h17'));
  assert.ok(gap(-2.2) < 0.005 && gap(-5) > 0.005, `${gap(-2.2)} ${gap(-5)}`);
});

test('pricing does not leak between games', () => {
  const m = { table: 'hard', row: '11', up: 1, chosen: 'hit', right: 'double', tc: 2, decks: 3 };
  assert.ok(playGap(m, rulesFor('shoe-6d-h17')) > 0 && playGap(m, rulesFor('euro-enhc')) < -0.2);
});
