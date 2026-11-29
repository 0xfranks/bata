export const SERIAL_GRACE_MS = 70;
export const MAX_CORRECTION_MS = 200;
export const CALIBRATION_BPM = 80;
const CALIBRATION_MIN_BEATS = 8;
const CALIBRATION_IDLE_BEATS = 2;

export function median(values: readonly number[]) {
  if (values.length === 0) return undefined;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[middle]) / 2;
}

export class PadCalibration {
  readonly beatMs = 60_000 / CALIBRATION_BPM;
  readonly minimumDuration = CALIBRATION_MIN_BEATS * this.beatMs;
  private readonly offsets = new Map<number, number>();
  private lastMatchedBeat = -1;

  strike(elapsed: number) {
    const beat = Math.round(elapsed / this.beatMs);
    const offset = elapsed - beat * this.beatMs;
    if (beat < 0 || Math.abs(offset) > MAX_CORRECTION_MS) return;
    const previous = this.offsets.get(beat);
    if (previous === undefined || Math.abs(offset) < Math.abs(previous)) this.offsets.set(beat, offset);
    this.lastMatchedBeat = Math.max(this.lastMatchedBeat, beat);
  }

  get count() { return this.offsets.size; }
  get total() { return Math.max(CALIBRATION_MIN_BEATS, this.lastMatchedBeat + 1); }

  isComplete(elapsed: number) {
    const lastIdleClick = (this.lastMatchedBeat + CALIBRATION_IDLE_BEATS) * this.beatMs;
    return elapsed >= Math.max(this.minimumDuration, lastIdleClick + MAX_CORRECTION_MS + SERIAL_GRACE_MS);
  }

  get result() {
    if (this.count < 6) return;
    const offsets = [...this.offsets.values()];
    const center = median(offsets)!;
    const variation = median(offsets.map(offset => Math.abs(offset - center)))!;
    return {correction: Math.round(center), variation: Math.round(variation)};
  }
}
