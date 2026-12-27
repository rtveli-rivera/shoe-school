// results.js — every simulator session added up: total EV against total result.

import { el } from '../ui.js';
import { evSessions, settings } from '../store.js';
import { rulesFor, presetById } from '../engine/rules.js';
import { rampFor } from '../game/ramps.js';
import { sessionTotals, longRunEv, swingText } from '../game/sessionvalue.js';
import { sessionChart, sessionLegend } from '../game/linechart.js';
import { moneyTable, dollars } from '../game/evcard.js';

export async function render(root) {
  const list = evSessions();
  root.append(el('div', { class: 'kicker' }, 'Casino simulator'), el('h1', {}, 'All your sessions'));
  if (!list.length) {
    root.append(el('div', { class: 'card' },
      el('p', {}, 'Nothing here yet. From your next simulator session on, this page adds up what your play is worth and what you actually won.'),
      el('a', { class: 'btn primary', href: '#/play' }, 'Take a seat')));
    return;
  }
  const { points, totals: t, usd, rounds, sessions } = sessionTotals(list);
  const presetId = settings().preset;
  const lr = longRunEv(presetId, rulesFor(presetId), rampFor(rulesFor(presetId)));
  const n0 = lr.per100 > 0 ? Math.round(lr.n0 / 1000) * 1000 : null;
  const box = el('div');
  root.append(
    el('div', { class: 'card' },
      el('p', { class: 'muted', style: { margin: '0 0 6px' } }, `${sessions} session${sessions === 1 ? '' : 's'}, ${rounds.toLocaleString('en-US')} rounds.`),
      moneyTable([
        { label: 'Perfect play, same cards', u: t.perfect, usd: usd.perfect },
        { label: 'Your expected value', u: t.expected, usd: usd.expected, strong: true },
        { label: 'How the cards fell', u: t.luck, usd: usd.actual - usd.expected, note: `usually within ±${t.sd.toFixed(0)}u over this many rounds` },
        { label: 'Your result', u: t.actual, usd: usd.actual, strong: true },
      ]),
      el('p', { style: { margin: 0, fontSize: '14px' } }, swingText(t.z))),
    el('div', { class: 'card' },
      el('h3', { style: { marginTop: 0 } }, 'Expected value and result, session by session'),
      sessionLegend(), box,
      el('p', { class: 'faint', style: { fontSize: '12px', margin: '8px 0 0' } }, 'Steer by the orange line: it moves only with your bets and plays. The blue one also depends on how the cards fell. Sessions where you used hints or peeked at the count are included.')),
    el('div', { class: 'card' },
      el('h3', { style: { marginTop: 0 } }, 'When does skill outweigh luck?'),
      el('p', { style: { margin: 0 } }, n0
        ? `Playing perfectly at the ${presetById(presetId).name} with your ramp, you’d expect to earn ${dollars(lr.per100 * settings().unitSize).replace('+', '')} per 100 rounds. It takes about ${n0.toLocaleString('en-US')} rounds before that adds up to as much as a normal swing of luck. The swings never stop, but EV grows faster than they do.`
        : `Even perfect play loses money at the ${presetById(presetId).name} with your ramp, so more rounds only make it more certain. Pick a better game.`)),
  );
  requestAnimationFrame(() => box.replaceChildren(sessionChart(points, {
    width: Math.min(box.clientWidth || 320, 720), height: 240, step: 'session',
  })));
}
