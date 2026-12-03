// Video harness only: a stand-in for Firestore's Timestamp (toMillis, toDate,
// seconds), shared by the demo fixtures and the in-page Firestore
// (dev/mock-firestore-demo.js), so screens that read `x.at.toMillis()` work.
export class Timestamp {
  constructor(seconds, nanoseconds = 0) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
  static fromDate(d) { return Timestamp.fromMillis(new Date(d).getTime()); }
  static now() { return Timestamp.fromMillis(Date.now()); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
  isEqual(o) { return o instanceof Timestamp && o.toMillis() === this.toMillis(); }
  valueOf() { return String(this.toMillis()).padStart(15, '0'); }
  toJSON() { return this.toDate().toISOString(); }
  toString() { return this.toDate().toISOString(); }
}

/** A Timestamp `minutes` from now (negative = in the past). */
export const tsMin = (minutes) => Timestamp.fromMillis(Date.now() + minutes * 60e3);
