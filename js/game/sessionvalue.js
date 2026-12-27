// sessionvalue.js — the expected value (EV) of simulator play.
//
// For every round the simulator records the bet, the bet the ramp asked for, the
// true count, the result, and any graded mistakes. From that:
//   expected  bet x edge at that count (tcedges.js), minus what each mistake cost
//             at the count it was made
//   perfect   the same rounds with the ramp's bets and no mistakes
//   luck      actual result minus expected: how the cards fell
//   sd        the normal size of luck: one blackjack hand swings about 1.15 bets
//             (standard deviation), and swings add up as the root of the squares
// longRunEv() is the other EV: a game and a ramp, played perfectly for ever.

import { TC_EDGES } from '../data/tcedges.js';
import { TC_FREQ } from '../data/tcfreq.js';
import { shoeAtTrueCount } from '../engine/shoe.js';
import { makeGame, accumulateRow, rowEV } from '../engine/ev.js';
import { normCdf } from '../engine/risk.js';
import { unitsFor, twoHandBets } from './rampmath.js';
import { chartKey } from '../engine/rules.js';

export const HAND_SD = 1.15;          // per unit bet; blackjack's flat-bet standard deviation
// Correlation between two hands of the same round (same dealer hand): 0.486 / 1.31.
export const HANDS_CORR = 0.37;
// Variance of a round with `bet` units in total, split evenly over `hands` hands.
export function roundVariance(bet, hands = 1) {
  return (HAND_SD * bet) ** 2 * (hands === 2 ? (1 + HANDS_CORR) / 2 : 1);
}
const SLOPE_FALLBACK = 0.005;         // the classic "0.5% per true count" when no table exists
const EV_KEY = { stand: 'stand', hit: 'hit', double: 'double', split: 'split', surrender: 'surrender' };

// Player edge (fraction of the bet) at a true count, interpolated in the table.
export function edgeAt(presetId, tc, fallbackHouseEdge = 0.5) {
  const t = TC_EDGES[presetId];
  if (!t) return -fallbackHouseEdge / 100 + SLOPE_FALLBACK * tc;
  const keys = Object.keys(t.edges).map(Number).sort((a, b) => a - b);
  const lo = keys[0], hi = keys[keys.length - 1];
  const x = Math.max(lo, Math.min(hi, tc));
  const a = Math.floor(x), b = Math.min(hi, a + 1);
  const f = x - a;
  return t.edges[a] * (1 - f) + t.edges[b] * f;
}

// What one graded mistake cost, in units (never negative).
// m: { kind: 'play', table, row, up (engine rank), chosen, right, tc, decks, bet, chart? }
//    { kind: 'insurance', took, tc, decks, bet }
// The cell is priced on the representative shoe for the count it was made at.
// When that shoe cannot be built (very few cards left), the chart's neutral EVs
// are used instead.
const gameCache = new Map();
function gameAt(rules, tc, decks) {
  const d = Math.max(1, Math.round(decks * 2) / 2);
  const t = Math.round(tc * 4) / 4;
  const key = `${chartKey(rules)}|${d}|${t}`;
  if (!gameCache.has(key)) gameCache.set(key, makeGame(rules, shoeAtTrueCount(t, d)));
  return gameCache.get(key);
}

// Two plays worth less than this apart (fraction of the bet) are a toss-up at the
// table: neither is graded wrong.
export const CLOSE_CALL = 0.005;

// EV of the right play minus the chosen one at this count, as a fraction of the
// bet; null when it cannot be priced.
export function playGap(m, rules) {
  let ev = null;
  if (rules.variant === 'classic') {
    try {
      const u = gameAt(rules, m.tc, m.decks).perUp.find((x) => x.up === m.up);
      ev = rowEV(accumulateRow({ den: 0 }, u, rules, m.table, String(m.row)));
    } catch { ev = null; }
  }
  if (!ev && m.chart) ev = m.chart.ev?.[m.table]?.[m.row]?.[m.col ?? (m.up === 1 ? 'A' : String(m.up))];
  const a = ev?.[EV_KEY[m.right]], b = ev?.[EV_KEY[m.chosen]];
  return typeof a === 'number' && typeof b === 'number' ? a - b : null;
}

export function mistakeCost(m, rules) {
  if (m.kind === 'insurance') {
    let pTen = 4 / 13;
    try {
      const s = shoeAtTrueCount(m.tc, Math.max(1, m.decks));
      const n = s.reduce((x, y) => x + y, 0) - 1; // the dealer's ace is out
      pTen = s[10] / n;
    } catch { /* keep the neutral share */ }
    const evPerUnit = 3 * pTen - 1;            // insurance pays 2:1 on half the bet
    const insBet = m.bet / 2;
    return Math.max(0, (m.took ? -evPerUnit : evPerUnit) * insBet);
  }
  return Math.max(0, playGap(m, rules) ?? 0) * m.bet;
}

// rounds: [{ bet (all hands together), hands? (1 or 2), ideal?, betText?, tc, net, mistakes: [{ ..., text }] }]
// ideal: what the ramp asked for (left out: the bet was right).
export function analyzeSession(rounds, { presetId, rules, houseEdge = 0.5 }) {
  let actual = 0, goodBets = 0, badBets = 0, perfect = 0, mistakeSum = 0, varSum = 0;
  const costly = [];
  const points = [{ round: 0, actual: 0, expected: 0 }];   // running totals, for the graph
  rounds.forEach((r, i) => {
    const edge = edgeAt(presetId, r.tc, houseEdge);
    const ideal = r.ideal ?? r.bet;
    actual += r.net;
    if (edge > 0) goodBets += r.bet * edge; else badBets += r.bet * edge;
    perfect += ideal * edge;
    varSum += roundVariance(r.bet, r.hands);
    const betCost = (ideal - r.bet) * edge;
    if (betCost > 0) costly.push({ round: i + 1, text: r.betText || 'bet off the ramp', cost: betCost });
    for (const m of r.mistakes || []) {
      const cost = mistakeCost(m, rules);
      mistakeSum += cost;
      if (cost > 0) costly.push({ round: i + 1, text: m.text || 'playing mistake', cost });
    }
    points.push({ round: i + 1, actual, expected: goodBets + badBets - mistakeSum });
  });
  const betValue = goodBets + badBets;
  const expected = betValue - mistakeSum;
  const sd = Math.sqrt(varSum);
  const luck = actual - expected;
  return {
    rounds: rounds.length,
    points,
    costly: costly.sort((a, b) => b.cost - a.cost),
    totals: { actual, expected, perfect, goodBets, badBets, betValue, offRamp: betValue - perfect, mistakeCost: mistakeSum, luck, sd, z: sd ? luck / sd : 0 },
  };
}

// Long-run EV of a game with a bet ramp and perfect play, in units.
// twoHands: spread to two hands whenever the ramp is above its minimum.
export function longRunEv(presetId, rules, ramp, houseEdge = 1.15, { twoHands = false } = {}) {
  const freq = TC_FREQ[presetId];
  if (!freq) return null;
  let ev = 0, variance = 0;
  for (const [tc, share, meanTc] of freq) {
    const each = twoHands ? twoHandBets(ramp, tc) : [];
    const hands = each.length ? 2 : 1;
    const u = each.length ? each[0] + each[each.length - 1] : unitsFor(ramp, tc);   // the middle of the bets that are right
    ev += share * u * edgeAt(presetId, meanTc, houseEdge);
    variance += share * roundVariance(u, hands);
  }
  return { per100: ev * 100, sd: Math.sqrt(variance), n0: variance / (ev * ev) };
}

// Saved sessions (store.js evSessions) added up, for the results page.
export function sessionTotals(list) {
  const points = [{ round: 0, actual: 0, expected: 0, sd: 0 }];
  const t = { actual: 0, expected: 0, perfect: 0 };
  const usd = { actual: 0, expected: 0, perfect: 0 };
  let varSum = 0, rounds = 0, sessions = 0;
  list.forEach((s, i) => {
    for (const k of ['actual', 'expected', 'perfect']) { t[k] += s[k]; usd[k] += s.usd[k]; }
    varSum += s.sd ** 2; rounds += s.rounds; sessions += s.merged || 1;
    points.push({ round: i + 1, actual: t.actual, expected: t.expected, sd: Math.sqrt(varSum) });
  });
  const sd = Math.sqrt(varSum);
  const luck = t.actual - t.expected;
  return { points, rounds, sessions, usd, totals: { ...t, luck, sd, z: sd ? luck / sd : 0 } };
}

// How unusual the swing of the cards was. "1 in N" is one-sided: the chance of
// a swing at least this far in this direction.
export function swingText(z) {
  const a = Math.abs(z);
  const way = z < 0 ? 'unlucky' : 'lucky';
  const oneIn = Math.max(2, Math.round(1 / (1 - normCdf(a))));
  if (a < 1) return 'That swing is normal: about 2 times in 3, a result lands within that range.';
  if (a < 2) return `The cards were ${way}, but nothing unusual: about 1 time in ${oneIn} they are this ${way} or more.`;
  return `The cards were very ${way}: only about 1 time in ${oneIn} are they this ${way} or more.`;
}
