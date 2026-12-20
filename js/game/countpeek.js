// countpeek.js — what "Peek count" does to the simulator's count checks.
//
// A count check measures whether the student kept the count. If the app has been
// showing it, there is nothing to measure: no question while it is on screen,
// and no score if it was on screen at any moment since the last check (also
// while the question is being answered). Every check ends with the right count
// known, so scoring starts afresh after it.

export class CountPeek {
  constructor() {
    this.shown = false;
    this.used = false;      // shown at some point since the last check
    this.unscored = 0;      // checks skipped or not scored, for the summary
  }

  toggle() {
    this.shown = !this.shown;
    if (this.shown) this.used = true;
  }

  // Ask before a check. true: do not ask the question.
  skip() {
    if (!this.shown) return false;
    this.unscored++;
    return true;
  }

  // A check that was asked is over.
  done() {
    if (this.used) this.unscored++;
    this.used = this.shown;
  }
}
