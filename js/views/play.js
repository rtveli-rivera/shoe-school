// play.js — the casino simulator: a full table, your bets, your plays, your count.
//
// Practice mode corrects you on the spot. Test-out mode grades silently and
// shows everything at the end. Grading is fair to the counter: a bet or a play
// counts as right if it matches the true count computed with either the exact
// decks remaining or the half-deck estimate you would make from the tray.

import { el, sleep, numberPad, fmtSigned, fmtPct, mdInline } from '../ui.js';
import { handEl, cardEl } from '../game/cards.js';
import { Table, cardsValue } from '../game/table.js';
import { trayEl } from '../game/tray.js';
import { strategy, doubleExposure, ACTIONS, CODE_TEXT } from '../game/shared.js';
import { rampFor, unitsFor, twoHandBets } from '../game/ramps.js';
import { actionButtons, choiceButtons } from '../drills/common.js';
import { allowedSet } from '../drills/bs-flash.js';
import { settings, setSetting, recordSim, recordCheckpoint, recordEvSession, noteItem } from '../store.js';
import { paceById, nextPace, paceText, pauseMs } from '../game/pace.js';
import { CountPeek } from '../game/countpeek.js';
import { presetById, rulesFor, describeRules } from '../engine/rules.js';
import { trueCount } from '../engine/hilo.js';
import { mulberry32, randomSeed } from '../engine/rng.js';
import { loadLessons } from '../game/content.js';
import { openGamePicker } from '../app.js';
import { playGap, CLOSE_CALL, analyzeSession, longRunEv, swingText } from '../game/sessionvalue.js';
import { peekButton, showChartPeek, showRampPeek } from '../game/peek.js';
import { evCard } from '../game/evcard.js';
import { sessionChart, sessionLegend } from '../game/linechart.js';

const TEST_ROUNDS = 50;

export async function render(root, { query, navigate }) {
  const presetId = query.preset && presetById(query.preset) ? query.preset : settings().preset;
  const mode = query.mode === 'test' ? 'test' : (query.mode === 'practice' ? 'practice' : null);
  if (!mode || query.setup) return setupScreen(root, presetId, query, navigate);
  return runTable(root, presetId, mode, query, navigate);
}

function setupScreen(root, presetId, query, navigate) {
  const p = presetById(presetId);
  const rules = rulesFor(presetId);
  const go = (mode) => {
    const q = new URLSearchParams({ preset: presetId, mode, ...(query.checkpoint ? { checkpoint: query.checkpoint } : {}) });
    navigate(`#/play?${q}`);
  };
  root.append(el('div', { class: 'kicker' }, 'Casino simulator'), el('h1', {}, 'Take a seat'),
    el('div', { class: 'card' },
      el('div', { class: 'row between' }, el('b', {}, p.name),
        el('button', { class: 'btn small', type: 'button', onclick: () => openGamePicker((id) => navigate(`#/play?preset=${id}`)) }, 'Change game')),
      el('p', { class: 'muted', style: { fontSize: '14px', margin: '6px 0 0' } }, describeRules(rules).join(' · '))),
    el('div', { class: 'grid2' },
      el('button', { class: 'card link', type: 'button', style: { textAlign: 'left' }, onclick: () => go('practice') },
        el('div', { style: { fontSize: '26px' } }, '🎓'), el('h3', { style: { margin: '6px 0 4px' } }, 'Practice'),
        el('p', { class: 'muted', style: { margin: 0, fontSize: '14px' } }, 'Every bet, play and count is checked on the spot. You can peek at the count.')),
      el('button', { class: 'card link', type: 'button', style: { textAlign: 'left' }, onclick: () => go('test') },
        el('div', { style: { fontSize: '26px' } }, '🏁'), el('h3', { style: { margin: '6px 0 4px' } }, `Test-out (${TEST_ROUNDS} rounds)`),
        el('p', { class: 'muted', style: { margin: 0, fontSize: '14px' } }, 'Real conditions. No help, no feedback until the end. Pass it and you are table-ready.'))),
    el('div', { class: 'card tight', style: { marginTop: '12px' } },
      el('p', { class: 'muted', style: { margin: 0, fontSize: '14px' } },
        `Table: ${settings().seats} other player${settings().seats === 1 ? '' : 's'}, index plays: ${{ none: 'none', i18: 'Illustrious 18', i18fab4: 'I18 + Fab 4' }[settings().indexSet]}, dealing ${paceText(paceById(settings().pace))}. `,
        el('a', { href: '#/settings' }, 'Change in Settings'), '.')),
  );
}

async function runTable(root, presetId, mode, query, navigate) {
  const rules = rulesFor(presetId);
  const s = await strategy();
  const de = rules.variant === 'de' ? await doubleExposure() : null;
  const st = settings();
  const cardMs = () => paceById(settings().pace).ms;   // read each time: it can be changed at the table
  let lastAction = null;
  const indexSet = st.indexSet;
  const ramp = rampFor(rules);
  const rand = mulberry32(randomSeed());
  const table = new Table({ rules, rand, bots: st.seats, mySpots: 2 });
  const mySeats = table.seats.filter((x) => x.me);
  const twoHands = () => mySeats[1].hands.length > 0;
  document.body.classList.add('fullscreen');

  let alive = true;
  const countPeek = new CountPeek();   // practice only: the running/true count on screen
  let lastBet = 1;        // units on each hand
  let lastHands = 1;
  let secondBet = 0;      // this round's bet on the second spot (0: one hand)
  let insured = false;    // the round's insurance answer, for both hands
  let round = 0;          // rounds started (the HUD shows the one in play)
  let completed = 0;      // rounds finished (the summary counts these)
  let net = 0;
  const stats = { decisions: 0, errors: 0, bets: 0, betErrors: 0, counts: 0, countErrors: 0, insurance: 0, insuranceErrors: 0, peeks: 0, betPeeks: 0 };
  // practice mode only: decisions made after a hint (a peek at the chart) are not scored
  const canPeek = mode === 'practice';
  const peeked = [];       // { round, text, key } for the summary and the flashcards
  const mistakes = [];
  // per finished round, for the EV card: { bet, hands, ideal, betText, tc, net, mistakes }
  const rounds = [];
  let cur = null;          // the round in play
  const where = () => ({ tc: table.tcExact, decks: table.decksLeftExact });
  let nextCheck = 3 + Math.floor(rand() * 3);

  // ---- layout ----
  const hud = el('div', { class: 'hud' });
  const felt = el('div', { class: 'felt' });
  const controls = el('div', { style: { marginTop: '12px', minHeight: '120px' } });
  const note = el('div');
  const logBox = el('div', { class: 'log' });
  root.append(
    el('div', { class: 'row between', style: { marginBottom: '8px' } },
      el('button', { class: 'btn small ghost', type: 'button', onclick: () => endSession('exit') }, '✕ Leave table'),
      el('span', { class: 'pill gold' }, `${presetById(presetId).short} · ${mode === 'test' ? 'TEST-OUT' : 'practice'}`)),
    hud, el('div', { style: { height: '8px' } }), felt, note, controls,
    mode === 'practice' ? el('details', { class: 'more card tight', style: { marginTop: '12px' } }, el('summary', {}, 'Mistakes this session'), logBox) : null,
  );

  const decisionTc = () => ({
    est: table.tc,
    exact: trueCount(table.rc, table.decksLeftExact),
  });

  function paintHud() {
    const acc = stats.decisions ? `${(100 - (stats.errors / stats.decisions) * 100).toFixed(0)}%` : '—';
    hud.replaceChildren(
      el('span', {}, 'Round ', el('b', { class: 'num' }, mode === 'test' ? `${round}/${TEST_ROUNDS}` : round)),
      el('span', {}, 'Result ', el('b', { class: 'num' }, `${fmtSigned(net)}u`)),
      el('span', {}, 'Plays ', el('b', { class: 'num' }, acc)),
      countPeek.shown ? el('span', {}, 'RC ', el('b', { class: 'num' }, fmtSigned(table.rc)), ' · TC ', el('b', { class: 'num' }, fmtSigned(table.tc))) : null,
      mode === 'practice' ? el('button', { class: 'btn small ghost', type: 'button', style: { minHeight: '28px', padding: '2px 10px' }, title: 'Count checks are not scored while you peek', onclick: () => { countPeek.toggle(); paintHud(); } }, countPeek.shown ? 'Hide count' : 'Peek count') : null,
      mode === 'practice' ? el('button', { class: 'btn small ghost', type: 'button', title: `Dealing speed: ${paceText(paceById(settings().pace))}. Tap to change.`, style: { minHeight: '28px', padding: '2px 10px' }, onclick: () => { setSetting('pace', nextPace(settings().pace).id); paintHud(); } }, `⏱ ${(cardMs() / 1000).toFixed(1)}s`) : null,
    );
  }

  function seatEl(seat) {
    const active = table.activeSeat === seat;
    return el('div', { class: `seat${seat.me ? ' me' : ''}${active ? ' active' : ''}` },
      el('span', { class: 'sname' }, seat.me && twoHands() ? `Your hand ${seat.spot}` : seat.name),
      seat.hands.length ? el('div', { class: 'row', style: { gap: '6px', justifyContent: 'center', flexWrap: seat.me ? 'wrap' : 'nowrap' } }, seat.hands.map((h, i) => {
        // a card you have not seen yet is drawn face down (pitch games, double cards)
        const hidden = h.cards.map((c, k) => (c.seen ? -1 : k)).filter((k) => k >= 0);
        const shownAll = hidden.length === 0;
        const v = cardsValue(h.cards);
        return el('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', outline: seat.me && active && table.activeHand === i && seat.hands.length > 1 ? '2px solid var(--gold)' : 'none', borderRadius: '8px', padding: '2px' } },
          handEl(h.cards, { hidden, spread: false, newest: table.last }),
          shownAll && h.cards.length ? el('span', { class: 'total-badge' }, `${v.soft && v.total < 21 ? 's' : ''}${v.total}`) : null,
          el('span', { class: 'bet' }, `${h.bet}u`),
          h.result ? el('span', { class: `outcome ${h.net > 0 ? 'win' : h.net < 0 ? 'lose' : 'push'}` }, h.result) : null);
      })) : el('span', { class: 'faint', style: { fontSize: '11px' } }, '—'));
  }

  function paint() {
    const d = table.dealer;
    const dv = cardsValue(d.cards.filter((_, i) => !(i === 1 && d.holeHidden)));
    const others = table.seats.filter((x) => !x.me);
    const myHands = mySeats.reduce((n, x) => n + x.hands.length, 0);
    felt.replaceChildren(
      el('div', { class: 'row between', style: { alignItems: 'flex-start' } },
        el('div', { class: 'shoe-mini' }, el('div', { style: { transform: 'scale(0.42)', transformOrigin: 'top left', width: '34px', height: '96px' } }, trayEl(rules.decks, table.discards, { label: '' }))),
        el('div', { class: 'dealer-zone' }, el('span', { class: 'label' }, 'Dealer'),
          handEl(d.cards, { hidden: d.holeHidden ? [1] : [], spread: true, newest: table.last }),
          d.cards.length ? el('span', { class: 'total-badge' }, `${dv.soft && dv.total < 21 && !d.holeHidden ? 's' : ''}${dv.total}`) : el('span', { style: { height: '22px' } })),
        el('div', { style: { width: '34px' } })),
      el('div', { class: 'felt-msg' }, rules.variant === 'de' ? 'Double Exposure · ties lose · blackjack pays 1:1' : `Blackjack pays ${rules.bjPays === 1.5 ? '3 to 2' : '6 to 5'} · dealer ${rules.hitSoft17 ? 'hits' : 'stands on'} soft 17`),
      others.length ? el('div', { class: 'seat-row others' }, others.map(seatEl)) : null,
      el('div', { class: `seat-row me-zone${myHands > 2 ? ' many' : myHands === 2 ? ' two' : ''}`, style: { marginTop: '8px' } }, mySeats.filter((x) => x.spot === 1 || x.hands.length).map(seatEl)),
    );
    paintHud();
  }

  function logMistake(kind, text) {
    mistakes.push({ kind, text, round });
    logBox.prepend(el('div', { class: 'bad', html: mdInline(`R${round} · ${text}`) }));
  }

  function practiceNote(ok, text) {
    if (mode !== 'practice') return;
    note.replaceChildren(el('div', { class: `feedback ${ok ? 'good' : 'bad'}`, style: { margin: '8px 0 0', padding: '8px 12px' }, html: mdInline(text) }));
  }

  // ---- the io the table calls ----
  const io = {
    update: paint,
    pause: (kind) => sleep(pauseMs(kind, cardMs(), { mine: Boolean(table.activeSeat?.me), stood: lastAction === 'stand' || lastAction === 'surrender' })),
    bet: (seat) => {
      if (!seat.me) return Promise.resolve(1 + Math.floor(rand() * 3));
      return seat.spot === 2 ? Promise.resolve(secondBet) : askBet();   // one question, both bets
    },
    insurance: (seat) => {
      if (!seat.me) return Promise.resolve(false);
      if (seat.spot === 2) return Promise.resolve(insured);   // same count, same answer: asked once
      return new Promise((resolve) => {
        const tc = decisionTc();
        const right = s.takeInsurance(tc.est, rules);
        const rightAlt = s.takeInsurance(tc.exact, rules);
        const opts = [{ label: 'Insurance', value: true }, { label: 'No insurance', value: false }];
        const c = choiceButtons(opts, (val) => {
          c.lock();
          const ok = val === right || val === rightAlt;
          stats.insurance++;
          if (!ok) {
            stats.insuranceErrors++;
            logMistake('insurance', `Insurance at TC ${fmtSigned(tc.est)}: should ${right ? 'take' : 'decline'}`);
            cur?.mistakes.push({ text: `${val ? 'took' : 'declined'} insurance at true count ${fmtSigned(tc.est)}`, kind: 'insurance', took: val, bet: seat.hands[0].bet + secondBet, ...where() });
          }
          practiceNote(ok, ok ? '✓ Insurance decision right.' : `✗ At true count ${fmtSigned(tc.est)} you should **${right ? 'take' : 'decline'}** insurance (take it at +3 or more).`);
          insured = val;
          resolve(val);
        });
        controls.replaceChildren(el('p', { class: 'prompt' }, `Dealer shows an ace. Insurance${twoHands() ? ' for both hands' : ''}?`), c.node);
      });
    },
    decide: (seat, hand, opts) => {
      const ranks = hand.cards.map((c) => c.v);
      const dealerRanks = table.dealer.cards.map((c) => c.v);
      if (!seat.me) {
        const res = de ? de.decideDE(ranks, dealerRanks, rules, { ...opts, indexSet: 'none' }) : s.decide(ranks, dealerRanks[0], rules, { ...opts, indexSet: 'none' });
        return sleep(pauseMs('think', cardMs())).then(() => res.action);
      }
      return new Promise((resolve) => {
        const tc = decisionTc();
        const ask = (t) => de
          ? de.decideDE(ranks, dealerRanks, rules, { ...opts, tc: t, indexSet })
          : s.decide(ranks, dealerRanks[0], rules, { ...opts, tc: t, indexSet });
        const res = ask(tc.est);
        const resAlt = ask(tc.exact);
        const basicPlay = () => ACTIONS[s.decide(ranks, dealerRanks[0], rules, { ...opts, indexSet: 'none' }).action].label;   // classic games only: Double Exposure has no index plays
        let didPeek = false;
        const handText = `${twoHands() ? `hand ${seat.spot}, ` : ''}${cardsValue(hand.cards).soft ? 'soft ' : ''}${cardsValue(hand.cards).total} vs ${dealerRanks[0] === 1 ? 'A' : dealerRanks[0]}`;
        const buttons = actionButtons(allowedSet(opts), (picked) => {
          buttons.lock();
          const byIndex = res.source === 'deviation';
          const mistake = {
            text: `${handText}${byIndex ? ` at true count ${fmtSigned(tc.est)}` : ''}: you ${ACTIONS[picked].label.toLowerCase()}, right is ${ACTIONS[res.action].label.toLowerCase()}`,
            kind: 'play', table: res.table, row: res.row, col: res.col, up: dealerRanks[0],
            chosen: picked, right: res.action, bet: hand.bet, chart: de ? de.getDEChart(rules) : s.getChart(rules), ...where(),
          };
          const same = picked === res.action || picked === resAlt.action;
          // Around an index the two plays are worth the same: a toss-up is not a mistake.
          const gap = same ? 0 : playGap(mistake, rules);
          const ok = same || (gap !== null && gap < CLOSE_CALL);
          if (didPeek) {
            // assisted: not scored, but a wrong play still costs money (EV card)
            if (!ok) cur?.mistakes.push(mistake);
            practiceNote(ok, ok ? '✓ (hint used: not scored)' : `✗ **${ACTIONS[res.action].label}**. You used a hint, so it isn’t scored. Playing your choice.`);
            resolve(picked);
            return;
          }
          stats.decisions++;
          if (!ok) {
            stats.errors++;
            const why = byIndex
              ? `. Basic strategy says ${basicPlay().toLowerCase()}, but at true count **${fmtSigned(tc.est)}** the index play takes over: ${res.deviation?.label || 'deviation'}`
              : ` (chart: ${CODE_TEXT[res.code] || res.code})`;
            logMistake('play', `${handText} at TC ${fmtSigned(tc.est)}: you ${ACTIONS[picked].label.toLowerCase()}, right is **${ACTIONS[res.action].label}**${why}`);
            cur?.mistakes.push(mistake);
            practiceNote(false, `✗ **${ACTIONS[res.action].label}**${why}. Playing your choice.`);
          } else {
            practiceNote(true, !same ? `✓ Fine: at this count, ${ACTIONS[picked].label.toLowerCase()} and ${ACTIONS[res.action].label.toLowerCase()} are worth almost the same.` : picked === res.action && byIndex ? `✓ Index play: ${res.deviation?.label || ''}` : '✓');
          }
          resolve(picked);
        });
        const peek = canPeek ? peekButton(async () => {
          if (!didPeek) {
            didPeek = true; stats.peeks++;
            const cell = await showChartPeek({ rules, presetId, hand: ranks, up: de ? dealerRanks : dealerRanks[0], opts, indexSet });
            peeked.push({ round, text: handText, key: de ? null : `${presetId}|${cell.table}|${cell.row}|${cell.col}` });
          } else {
            showChartPeek({ rules, presetId, hand: ranks, up: de ? dealerRanks : dealerRanks[0], opts, indexSet });
          }
        }) : null;
        controls.replaceChildren(twoHands() ? el('p', { class: 'center muted', style: { margin: '0 0 4px' } }, `Hand ${seat.spot} of 2`) : '', buttons.node, peek ? el('div', { class: 'row', style: { justifyContent: 'center', marginTop: '6px' } }, peek) : null);
      });
    },
  };

  const ask = io.decide;
  io.decide = async (...args) => { lastAction = await ask(...args); return lastAction; };

  // ---- betting ----
  function askBet() {
    return new Promise((resolve) => {
      let bet = lastBet;
      const roomForTwo = table.secondSpotFits;   // single deck, crowded table: not enough cards for another hand
      let hands = roomForTwo ? lastHands : 1;
      const tc = decisionTc();
      const shown = el('div', { class: 'result-big num', style: { fontSize: '34px' } });
      const eachNote = el('p', { class: 'center faint', style: { margin: '0 0 6px', fontSize: '12px', minHeight: '18px' } });
      const paintBet = () => {
        eachNote.textContent = !roomForTwo ? 'Too few cards left for a second hand.' : hands === 2 ? 'The chips set the bet on each hand.' : '';
        shown.textContent = hands === 2 ? `2 × ${bet}u · $${2 * bet * st.unitSize}` : `${bet}u · $${bet * st.unitSize}`;
      };
      const handsSeg = el('div', { class: 'seg' }, [1, 2].map((n) => el('button', {
        type: 'button', class: hands === n ? 'on' : '', 'aria-pressed': String(hands === n), disabled: n === 2 && !roomForTwo,
        onclick: (e) => {
          hands = n;
          for (const b of handsSeg.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
          paintBet();
        },
      }, n === 1 ? '1 hand' : '2 hands')));
      const chip = (u, cls) => el('button', { class: `chipbtn ${cls}`, type: 'button', onclick: () => { bet = Math.min(bet + u, 40); paintBet(); } }, `+${u}`);
      let placed = false;
      let rampPeeked = false;
      const deal = () => {
        // one bet per round: a double tap or a held Enter must not count twice
        if (placed) return;
        placed = true;
        document.removeEventListener('keydown', onKey);
        controls.replaceChildren(el('p', { class: 'felt-msg', style: { color: 'var(--muted)' } }, 'Dealing…'));
        const right = unitsFor(ramp, tc.est);
        const rightAlt = unitsFor(ramp, tc.exact);
        const each = twoHandBets(ramp, tc.est);
        const ok = hands === 2
          ? each.includes(bet) || twoHandBets(ramp, tc.exact).includes(bet)
          : bet === right || bet === rightAlt;
        const plural = (n) => `${n} unit${n > 1 ? 's' : ''}`;
        const at = `At true count ${fmtSigned(tc.est)}`;
        const fix = hands === 1 ? `${at} your ramp says **${plural(right)}**.`
          : each.length ? `${at} your ramp says ${plural(right)} on one hand, so for two hands **${each.join(' or ')} on each**.`
            : `${at} your ramp is at its minimum: play **one hand of ${plural(right)}**. A second hand only puts out more money without an edge.`;
        const said = hands === 2 ? `2 × ${bet}u` : `${bet}u`;
        const should = hands === 2 && each.length ? `2 × ${each.join(' or ')}u` : `${right}u`;
        // the ramp's own bet, in total: what perfect play would have put out
        const ideal = hands === 2 && each.length ? each[0] + each[each.length - 1] : right;
        if (rampPeeked) {
          practiceNote(ok, ok ? '✓ (hint used: not scored)' : `✗ ${fix} You used a hint, so it isn’t scored.`);
        } else {
          stats.bets++;
          if (!ok) { stats.betErrors++; logMistake('bet', `Bet ${said} at TC ${fmtSigned(tc.est)}: the ramp says **${should}**`); }
          practiceNote(ok, ok ? '✓ Bet right.' : `✗ ${fix}`);
        }
        lastBet = bet;
        lastHands = hands;
        secondBet = hands === 2 ? bet : 0;
        insured = false;
        cur = { bet: bet * hands, hands, ideal: ok ? bet * hands : ideal, betText: `bet ${said} at true count ${fmtSigned(tc.est)}, your ramp says ${should}`, tc: table.tcExact, net: 0, mistakes: [] };
        resolve(bet);
      };
      const onKey = (e) => { if (document.querySelector('.modal-back')) return; if (e.key === 'Enter') { e.preventDefault(); deal(); } };
      document.addEventListener('keydown', onKey);
      controls.replaceChildren(
        el('p', { class: 'center muted', style: { margin: '0 0 4px' } }, 'Place your bet'),
        el('div', { class: 'row', style: { justifyContent: 'center' } }, handsSeg),
        shown,
        eachNote,
        el('div', { class: 'chips' }, chip(1, 'chip-1'), chip(2, 'chip-5'), chip(4, 'chip-25'), chip(8, 'chip-100'),
          el('button', { class: 'btn small', type: 'button', onclick: () => { bet = 1; paintBet(); } }, 'Min')),
        el('button', { class: 'btn primary block', type: 'button', style: { marginTop: '10px' }, onclick: deal }, 'Deal (Enter)'),
        canPeek ? el('div', { class: 'row', style: { justifyContent: 'center', marginTop: '6px' } },
          peekButton(() => { if (!rampPeeked) { rampPeeked = true; stats.betPeeks++; } showRampPeek(ramp, st.unitSize); }, { title: 'Hint: your bet ramp (?)' })) : null);
      paintBet();
    });
  }

  // ---- count checks ----
  function askNumber(prompt) {
    return new Promise((resolve) => {
      const pad = numberPad({ onSubmit: (v) => { pad.setDisabled(true); resolve(v); } });
      controls.replaceChildren(el('p', { class: 'prompt' }, prompt), pad.node);
    });
  }

  async function countCheck(reason) {
    if (countPeek.skip()) {
      if (reason === 'check') practiceNote(true, 'The count is on screen, so there is no count check. Hide it to be tested.');
      return;
    }
    await askCount(reason);
    countPeek.done();
  }

  // Score one answer, unless the count was peeked at. Returns the note's suffix.
  function scoreCount(ok, text) {
    if (countPeek.used) return false;
    stats.counts++;
    if (!ok) { stats.countErrors++; logMistake('count', text); }
    return true;
  }

  async function askCount(reason) {
    const rc = table.rc;
    const tc = decisionTc();
    const a = await askNumber(reason === 'shuffle' ? 'Shuffle time. What was the final running count?' : 'Count check: what is the running count?');
    if (!alive) return;
    const okRc = a === rc;
    let scored = scoreCount(okRc, `Running count was **${fmtSigned(rc)}**, you said ${fmtSigned(a)}`);
    const unscored = () => (scored ? '' : ' You peeked at the count, so it isn’t scored.');
    if (reason === 'shuffle') { practiceNote(okRc, `${okRc ? '✓ Count right.' : `✗ It was **${fmtSigned(rc)}**.`}${unscored()} New shoe: start again from 0.`); return; }
    const b = await askNumber(`And the true count? (${table.decksLeftEstimate} deck${table.decksLeftEstimate === 1 ? '' : 's'} left: read the tray)`);
    if (!alive) return;
    const okTc = b === tc.est || b === tc.exact;
    scored = scoreCount(okTc, `True count was **${fmtSigned(tc.est)}**, you said ${fmtSigned(b)}`) && scored;
    practiceNote(okRc && okTc, `${okRc ? '✓' : '✗'} Running count ${fmtSigned(rc)} · ${okTc ? '✓' : '✗'} true count ${fmtSigned(tc.est)} (${table.decksLeftEstimate} decks left).${unscored()}`);
  }

  // ---- the session ----
  async function loop() {
    paint();
    while (alive) {
      if (table.needsShuffle) {
        await countCheck('shuffle');
        if (!alive) return;
        table.newShoe();
        paint();
        controls.replaceChildren(el('p', { class: 'felt-msg', style: { color: 'var(--muted)' } }, '🔀 The dealer shuffles. Count starts at 0.'));
        await sleep(1200);
      }
      if (round >= nextCheck) {
        await countCheck('check');
        nextCheck = round + 3 + Math.floor(rand() * 4);
        if (!alive) return;
      }
      round++;
      const result = await table.playRound(io);
      if (!alive) return;
      completed++;
      const spots = result.results?.filter((r) => r.me) || [];
      const mine = spots.length ? { net: spots.reduce((n, r) => n + r.net, 0) } : null;   // both hands together
      if (mine) net += mine.net;
      if (cur) { cur.net = mine ? mine.net : 0; rounds.push(cur); cur = null; }
      paint();
      controls.replaceChildren(el('p', { class: 'felt-msg', style: { color: 'var(--muted)' } },
        !mine ? '' : mine.net > 0 ? `You win ${mine.net}u` : mine.net < 0 ? `You lose ${-mine.net}u` : 'Push'));
      await sleep(Math.max(1000, cardMs()));
      if (mode === 'test' && round >= TEST_ROUNDS) { endSession('done'); return; }
    }
  }

  // The session's EV; saved once, also when the student walks away without
  // pressing "Leave table".
  let saved = false;
  function finishEv() {
    if (saved || !rounds.length) return null;
    saved = true;
    const a = analyzeSession(rounds, { presetId, rules, houseEdge: safeHouseEdge() });
    const { actual, expected, perfect, sd } = a.totals;
    recordEvSession({
      ts: Date.now(), preset: presetId, mode, rounds: a.rounds, actual, expected, perfect, sd,
      usd: { actual: actual * st.unitSize, expected: expected * st.unitSize, perfect: perfect * st.unitSize },
    });
    const two = rounds.some((r) => r.hands === 2);
    const card = evCard(a, { unit: st.unitSize, twoHands: two, longRun: longRunEv(presetId, rules, ramp, safeHouseEdge(), { twoHands: two }), swing: swingText(a.totals.z) });
    return [card, graphCard(a.points)];
  }

  // Result and EV after every round. Only after the session: never at the table.
  function graphCard(points) {
    if (points.length < 3) return null;
    const withInfo = points.map((p, i) => {
      const r = rounds[i - 1];
      if (!r) return p;
      const bet = r.hands === 2 ? `2 × ${r.bet / 2}u` : `${r.bet}u`;
      const how = r.net > 0 ? `won ${r.net}u` : r.net < 0 ? `lost ${-r.net}u` : 'push';
      const wrong = r.mistakes.length ? ` · ${r.mistakes.length} mistake${r.mistakes.length > 1 ? 's' : ''}` : '';
      return { ...p, info: `This round: bet ${bet} at true count ${fmtSigned(Math.floor(r.tc))}, ${how}${wrong}` };
    });
    const box = el('div');
    // drawn once the card is on screen: it needs the card's real width
    requestAnimationFrame(() => box.replaceChildren(sessionChart(withInfo, { width: Math.min(box.clientWidth || 320, 720), height: 230 })));
    return el('div', { class: 'card' },
      el('h3', { style: { marginTop: 0 } }, 'Your session, round by round'),
      sessionLegend(), box,
      el('p', { class: 'faint', style: { fontSize: '12px', margin: '8px 0 0' } }, 'Blue is what you won or lost so far. Orange is what your bets and plays earn on average: it rises when you bet with an edge, sinks slowly while the house has the edge, and drops when you make a mistake.'));
  }

  // percent; only used where tcedges.js has no table (Double Exposure, custom rules)
  function safeHouseEdge() {
    try { return de ? de.houseEdgeDE(rules) : s.houseEdge(rules); } catch { return 0.5; }
  }

  async function endSession(why) {
    if (!alive) return;
    alive = false;
    document.body.classList.remove('fullscreen');
    for (const x of peeked) if (x.key) noteItem('bs-flash', x.key, false);
    const ev = finishEv();
    recordSim({ rounds: completed, decisions: stats.decisions, errors: stats.errors, betErrors: stats.betErrors, countChecks: stats.counts, countErrors: stats.countErrors });
    const part = (n, e) => (n ? (n - e) / n : 1);
    const show = (n, e) => (n ? `${fmtPct(part(n, e) * 100, 1)} (${n - e}/${n})` : '—');
    const playAcc = part(stats.decisions + stats.insurance, stats.errors + stats.insuranceErrors);
    const betAcc = part(stats.bets, stats.betErrors);
    const countAcc = part(stats.counts, stats.countErrors);
    const total = stats.decisions + stats.insurance + stats.bets + stats.counts;
    const overall = total ? (total - stats.errors - stats.insuranceErrors - stats.betErrors - stats.countErrors) / total : 0;
    let verdict = null;
    if (mode === 'test') {
      const finished = why === 'done';
      let passAcc = 0.95;
      let cpModule = null;
      if (query.checkpoint) {
        const MODULES = await loadLessons();
        cpModule = MODULES.find((m) => m.id === query.checkpoint);
        passAcc = cpModule?.checkpoint?.pass?.accuracy || passAcc;
      }
      const passed = finished && overall >= passAcc && playAcc >= 0.9 && betAcc >= 0.9 && countAcc >= 0.9;
      recordSim({ test: { ts: Date.now(), preset: presetId, overall, passed } });
      if (cpModule) recordCheckpoint(cpModule.id, { accuracy: overall, passed });
      verdict = el('div', { class: `feedback ${passed ? 'good' : 'bad'}` }, el('b', {}, passed ? '✓ Test passed. ' : finished ? 'Not yet. ' : 'Test abandoned. '),
        passed ? 'You played, bet and counted like a professional. Keep it sharp with short sessions.' : `You need ${Math.round(passAcc * 100)}% overall and at least 90% in each part over all ${TEST_ROUNDS} rounds.`);
    }
    root.replaceChildren(
      el('div', { class: 'kicker' }, mode === 'test' ? 'Test-out results' : 'Session summary'),
      el('h1', {}, `${completed} round${completed === 1 ? '' : 's'} · ${fmtSigned(net)} units`),
      verdict,
      el('div', { class: 'card' }, el('div', { class: 'kv' },
        el('span', {}, 'Playing decisions'), el('span', { class: 'v' }, show(stats.decisions + stats.insurance, stats.errors + stats.insuranceErrors)),
        el('span', {}, 'Bets on the ramp'), el('span', { class: 'v' }, show(stats.bets, stats.betErrors)),
        el('span', {}, 'Count checks'), el('span', { class: 'v' }, show(stats.counts, stats.countErrors)),
        el('span', {}, 'Overall'), el('span', { class: 'v' }, total ? fmtPct(overall * 100, 1) : '—'),
        countPeek.unscored ? [el('span', {}, 'Count checks not scored'), el('span', { class: 'v' }, `${countPeek.unscored} (you peeked)`)] : null,
        stats.peeks || stats.betPeeks ? [el('span', {}, 'Hints used (not scored)'), el('span', { class: 'v' }, `${stats.peeks} play${stats.peeks === 1 ? '' : 's'} · ${stats.betPeeks} bet${stats.betPeeks === 1 ? '' : 's'}`)] : null)),
      peeked.length ? el('div', { class: 'card' },
        el('h3', { style: { marginTop: 0 } }, 'Hands you used a hint on'),
        el('p', { class: 'muted', style: { fontSize: '14px', margin: '0 0 6px' } }, peeked.some((x) => x.key) ? 'These are now in your strategy flashcards, so they come back until you know them cold.' : 'Worth a look in the Charts tab before your next session.'),
        el('div', { class: 'log', style: { maxHeight: 'none' } }, peeked.map((x) => el('div', {}, `R${x.round} · ${x.text}`)))) : null,
      ev,
      mistakes.length ? el('div', { class: 'card' }, el('h3', { style: { marginTop: 0 } }, 'Every mistake'),
        el('div', { class: 'log', style: { maxHeight: 'none' } }, mistakes.map((m) => el('div', { class: 'bad', html: mdInline(`R${m.round} · ${m.text}`) })))) : el('p', { class: 'muted' }, 'No mistakes. 👏'),
      el('div', { class: 'row' },
        el('button', { class: 'btn primary', type: 'button', onclick: () => navigate(`#/play?preset=${presetId}&mode=${mode}${query.checkpoint ? `&checkpoint=${query.checkpoint}` : ''}&r=${Date.now()}`) }, 'Play again'),
        el('a', { class: 'btn', href: '#/play?setup=1' }, 'Change table'),
        el('a', { class: 'btn ghost', href: '#/learn' }, 'Back to the course')),
    );
  }

  loop().catch((err) => {
    if (!alive) return;
    console.error(err);
    controls.replaceChildren(el('div', { class: 'feedback bad' }, `The table hit an error: ${err.message}`));
  });

  return () => { if (alive) { alive = false; finishEv(); document.body.classList.remove('fullscreen'); } };
}
