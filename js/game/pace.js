// pace.js — how fast cards land on the table, as milliseconds per card.
//
// The anchor is what a person can count, not what looks brisk on screen:
// counters train until a whole deck takes 25-30 seconds (docs/SOURCES.md,
// `bja-countdown`), about half a second a card. That is the FASTEST setting.
// Every card gets the full time, whoever it is dealt to, because every card
// has to be read and counted. (Until 0.1.3 "Normal" was 0.17 s a card, a deck in
// nine seconds: nobody can count that.)

export const TRAINED_DECK_SECONDS = 25;

export const PACES = [
  { id: 'learning', label: 'Learning', ms: 1500 },
  { id: 'normal', label: 'Normal', ms: 1000 },
  { id: 'brisk', label: 'Brisk', ms: 700 },
  { id: 'pro', label: 'Pro', ms: 500 },
];

export function paceById(id) {
  return PACES.find((p) => p.id === id) || PACES[1];
}

export function nextPace(id) {
  return PACES[(PACES.indexOf(paceById(id)) + 1) % PACES.length];
}

export const paceText = (p) => `${(p.ms / 1000).toFixed(1)}s a card`;

// The running-count drill. The fastest speed is the one its checkpoints use (two
// cards every 0.92 s, a deck in 24 s), so you can practise at exactly that pace.
export const FLASH_PACES = [
  ...PACES.slice(0, 3),
  { id: 'checkpoint', label: 'Checkpoint', ms: 460 },
];

// A flash is the time a group is up plus a short blank. Lessons give the time it
// is up (`speed`); flashTotal adds the blank, flashTiming splits a total again.
export const flashTotal = (speed) => speed + Math.min(120, speed / 5);
export function flashTiming(total) {
  const gap = Math.min(120, total / 6);
  return { show: total - gap, gap };
}
export const deckSeconds = (total, group) => (total * 52) / group / 1000;

// The multipliers saved by versions up to 0.1.3, by position on the old scale.
export function paceFromOldSpeed(x) {
  return { 0.5: 'learning', 1: 'normal', 1.6: 'brisk', 2.5: 'pro' }[x] || 'normal';
}

// Simulator pauses. kind: 'deal' | 'dealer' | 'action' (table.js), 'think'
// (another player deciding). mine: it is the student's own turn. stood: the
// action put no card on the table.
export function pauseMs(kind, ms, { mine = false, stood = false } = {}) {
  if (kind === 'think') return ms * 0.4;
  if (kind === 'action') {
    if (stood) return ms * 0.3;
    return mine ? ms * 0.6 : ms;   // on your own turn the table waits for you anyway
  }
  return ms;
}

// The full-hands drill trains the play, not the count: the cards stay on the
// table while you decide, so the deal itself can be quicker.
export function drillPauseMs(kind, ms) {
  return ms * (kind === 'deal' ? 0.35 : kind === 'dealer' ? 0.7 : 0.3);
}
