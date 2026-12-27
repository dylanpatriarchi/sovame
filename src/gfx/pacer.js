// Keeps the game at 60 frames a second by giving up resolution before
// smoothness. Watches the time between frames; when it runs over, the picture
// is drawn a little smaller, and after a calm spell it tries growing back.
const WINDOW = 60;
const LATE = 17.6; // ms, on average: one frame in twenty dropped at 60 Hz
const FLOOR = 0.6;

export class Pacer {
  /** `apply(scale)` resizes the frame; 1 is the quality's own size. */
  constructor(apply) {
    this.apply = apply;
    this.scale = 1;
    this.reset();
  }

  reset() {
    this.times = [];
    this.skip = 30;
    this.calm = 0;
    this.patience = 45;
    this.hold = 0;
    this.trial = null;
  }

  set(scale) {
    this.scale = scale;
    this.times.length = 0;
    this.skip = 8; // frames spent reallocating say nothing
    this.calm = 0;
    this.apply(scale);
  }

  frame(ms) {
    if (ms > 80) return; // a tab switch or a hitch, not a slow picture
    this.hold -= ms / 1000;
    if (this.skip-- > 0) return;
    this.times.push(ms);
    if (this.times.length < WINDOW) return;
    // the mean: with the screen setting the pace, a median hides every drop
    const mean = this.times.reduce((a, b) => a + b) / WINDOW;
    this.times.length = 0;

    if (mean > LATE) {
      this.calm = 0;
      if (this.hold > 0) return;
      // it only just grew: the next attempt waits twice as long
      if (this.grew) this.patience = Math.min(this.patience * 2, 600);
      this.grew = false;
      this.trial ??= { from: this.scale, was: mean };
      if (this.scale > FLOOR) {
        this.set(Math.max(FLOOR, this.scale * 0.85));
      } else {
        // all the way down and no quicker: something else is slow, so give
        // the sharpness back and leave it alone for a while
        const { from, was } = this.trial;
        this.trial = null;
        this.hold = 60;
        if (mean > was * 0.95 && from > this.scale) this.set(from);
      }
      return;
    }
    this.trial = null;
    this.calm += (mean * WINDOW) / 1000;
    if (this.scale < 1 && this.calm > this.patience) {
      this.grew = true;
      this.set(Math.min(1, this.scale * 1.12));
    }
  }
}
