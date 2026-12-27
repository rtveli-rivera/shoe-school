// evcard.js — the expected-value card: what a session's bets and plays earn on
// average, what perfect play would have earned on the same cards, and how the
// cards fell. Used by the session summary; the results page shares its rows.

import { el } from '../ui.js';

const sign = (v, txt) => (Math.abs(v) < 1e-9 || Number(txt) === 0 ? '' : v > 0 ? '+' : '−');
export function units(v) {
  const t = Math.abs(v).toFixed(1);
  return `${sign(v, t)}${t}u`;
}
export function dollars(v) {
  const t = Math.abs(v).toFixed(Math.abs(v) < 10 ? 2 : 0);
  return `${sign(v, t)}$${Number(t).toLocaleString('en-US', { minimumFractionDigits: Math.abs(v) < 10 && Number(t) % 1 ? 2 : 0 })}`;
}

// rows: [{ label, u, usd, strong?, note? }]
export function moneyTable(rows) {
  const cell = (r, text, right) => el('td', { class: right ? 'num' : '', style: right ? { textAlign: 'right', whiteSpace: 'nowrap' } : {} }, r.strong ? el('b', {}, text) : text);
  return el('table', { class: 'plain' }, el('tbody', {}, rows.map((r) => el('tr', {},
    el('td', {}, r.strong ? el('b', {}, r.label) : r.label, r.note ? el('div', { class: 'faint', style: { fontSize: '12px' } }, r.note) : null),
    cell(r, units(r.u), true), cell(r, dollars(r.usd), true)))));
}

// a: analyzeSession(); longRun: longRunEv() or null; unit: dollars per unit
export function evCard(a, { unit, longRun, swing, twoHands = false }) {
  const t = a.totals;
  const row = (label, u, more = {}) => ({ label, u, usd: u * unit, ...more });
  const lost = t.perfect - t.expected;
  const per100 = (lost / a.rounds) * 100;
  return el('div', { class: 'card' },
    el('h3', { style: { marginTop: 0 } }, 'Expected value (EV)'),
    el('p', { class: 'muted', style: { fontSize: '14px', margin: '0 0 6px' } },
      'What your bets and plays earn on average, whatever happened this time.'),
    moneyTable([
      row('Bets when you had the edge', t.goodBets),
      row('Bets when the house had the edge', t.badBets),
      row('Playing mistakes', -t.mistakeCost),
      row('Your expected value', t.expected, { strong: true }),
      row('How the cards fell', t.luck, { note: `your result minus your EV; usually within ±${t.sd.toFixed(0)}u in a session like this` }),
      row('Your result', t.actual, { strong: true }),
    ]),
    el('p', { style: { margin: '0 0 12px', fontSize: '14px' } }, swing),
    el('h3', {}, 'Compared with perfect play'),
    moneyTable([
      row('Perfect play, same cards', t.perfect, { note: 'your bet ramp, no mistakes' }),
      row('Bets off your ramp', t.offRamp, t.offRamp > 0.05 ? { note: 'betting above your ramp raises EV, but also your risk of going broke' } : {}),
      row('Playing mistakes', -t.mistakeCost),
      row('Your expected value', t.expected, { strong: true }),
    ]),
    a.costly.length ? [
      el('h3', {}, 'Most expensive mistakes'),
      el('table', { class: 'plain' }, el('tbody', {}, a.costly.slice(0, 3).map((m) => el('tr', {},
        el('td', {}, `Round ${m.round}: ${m.text}`),
        el('td', { class: 'num', style: { textAlign: 'right', whiteSpace: 'nowrap' } }, dollars(-m.cost * unit)))))),
    ] : null,
    longRun ? [
      el('h3', {}, 'In the long run'),
      el('p', { style: { margin: 0 } }, `With perfect play, this game and your bet ramp${twoHands ? ', with two hands whenever the ramp goes up,' : ''} earn about `,
        el('b', {}, `${dollars(longRun.per100 * unit).replace('+', '')} per 100 rounds`), twoHands ? '.' : ' (roughly an hour alone with the dealer).',
        a.rounds >= 20
          ? [' At the level you played today: about ', el('b', {}, dollars((longRun.per100 - per100) * unit)), `. That second number is a rough guess from only ${a.rounds} rounds.`]
          : ' Play at least 20 rounds to see what your own level would earn.'),
    ] : null,
    el('div', { style: { marginTop: '12px' } }, el('a', { class: 'btn small', href: '#/results' }, '📈 All your sessions')),
  );
}
