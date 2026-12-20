// Peeking at the count switches off the test of the count, and nothing in the
// counting drill is faster than its checkpoints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CountPeek } from '../js/game/countpeek.js';
import { FLASH_PACES, flashTiming, flashTotal, deckSeconds } from '../js/game/pace.js';
import { MODULES } from '../js/data/lessons.js';

test('no peek: the check is asked and scored', () => {
  const p = new CountPeek();
  assert.equal(p.skip(), false);
  assert.equal(p.used, false);
  p.done();
  assert.equal(p.unscored, 0);
});

test('count on screen: no question, and every skipped check is reported', () => {
  const p = new CountPeek();
  p.toggle();
  assert.equal(p.skip(), true);
  assert.equal(p.skip(), true);
  assert.equal(p.unscored, 2);
});

test('peeked then hidden: asked, not scored, and the next check counts again', () => {
  const p = new CountPeek();
  p.toggle(); p.toggle();
  assert.equal(p.skip(), false);
  assert.equal(p.used, true);
  p.done();
  assert.equal(p.unscored, 1);
  assert.equal(p.used, false);
  assert.equal(p.skip(), false);
  p.done();
  assert.equal(p.unscored, 1);
});

test('peeking while the question is open also takes the score away', () => {
  const p = new CountPeek();
  assert.equal(p.skip(), false);
  p.toggle();
  assert.equal(p.used, true);
  p.done();
  assert.equal(p.unscored, 1, 'and the summary says so');
  assert.equal(p.skip(), true, 'still on screen: the next one is skipped');
});

test('the running-count drill never outruns a deck in 24 seconds, at any group size', () => {
  for (const pace of FLASH_PACES) for (const group of [1, 2, 3]) {
    const total = pace.ms * group;
    assert.ok(Math.round(deckSeconds(total, group)) >= 24, `${pace.id} ${group}`);
    const { show, gap } = flashTiming(total);
    assert.ok(Math.abs(show + gap - total) < 1e-9 && show >= 350);
  }
  const uses = MODULES.flatMap((m) => [m.checkpoint, ...m.lessons.flatMap((l) => l.blocks.filter((b) => b.t === 'drill'))])
    .filter((d) => d.drill === 'running-count');
  assert.ok(uses.length >= 4);
  for (const d of uses) {
    assert.ok(Math.round(deckSeconds(flashTotal(d.params.speed), d.params.group)) >= 24, d.label);
  }
  // the drill's own fastest speed is exactly the checkpoints' pace
  assert.equal(FLASH_PACES.at(-1).ms * 2, flashTotal(800));
});
