import {stepDuration} from './model.js';
import {median, SERIAL_GRACE_MS} from './pad-timing.js';

export type HitGrade = 'onTime' | 'early' | 'late' | 'extra';
export type Grade = HitGrade | 'missed';
export interface PlayedHit {
  position: number;
  step: number;
  grade: HitGrade;
  offset: number;
  peak?: number;
}

const emptyMeasure = Array<number>(16).fill(0);

export class FreePadTake {
  readonly stepMs: number;
  private counts = new Map<number, number[]>();
  private cycle = 0;

  constructor(readonly bpm: number) {
    this.stepMs = stepDuration(bpm) * 1000;
  }

  advance(cycle: number) {
    if (cycle <= this.cycle) return false;
    this.cycle = cycle;
    return true;
  }

  strike(elapsed: number) {
    if (elapsed < -this.stepMs / 2) return;
    const step = Math.max(0, Math.round(elapsed / this.stepMs));
    const cycle = Math.floor(step / 16);
    const counts = [...(this.counts.get(cycle) ?? emptyMeasure)];
    counts[step % 16]++;
    this.counts.set(cycle, counts);
    return true;
  }

  measures(live: boolean): readonly (readonly number[])[] {
    const written = [...this.counts.keys()].filter(cycle => !live || cycle <= this.cycle).sort((a,b) => a-b);
    if (live && written.at(-1) !== this.cycle) written.push(this.cycle);
    return written.map(cycle => this.counts.get(cycle) ?? emptyMeasure);
  }
}

export class PadSession {
  readonly targets: number[];
  readonly stepMs: number;
  readonly played: PlayedHit[] = [];
  readonly grades = new Map<number, Grade>();
  readonly totals = {onTime: 0, early: 0, late: 0, missed: 0, extra: 0};
  private readonly window: number;
  private readonly onTimeWindow: number;
  private next = 0;

  constructor(readonly track: readonly number[], bpm: number) {
    this.stepMs = stepDuration(bpm) * 1000;
    this.targets = track.flatMap((note, step) => note ? [step] : []);
    this.window = Math.min(110, this.stepMs * .48);
    this.onTimeWindow = Math.min(35, this.stepMs * .28);
  }

  get duration() { return this.track.length * this.stepMs; }

  strike(elapsed: number, matchedOnly = false, peak?: number) {
    if (elapsed < -this.window || elapsed >= this.duration) return;
    const position = elapsed / this.stepMs;
    const step = Math.max(0, Math.min(this.track.length - 1, Math.round(position)));
    const offset = elapsed - step * this.stepMs;
    const distance = Math.abs(offset);
    let grade: HitGrade = 'extra';
    if (this.track[step] && distance <= this.window && !this.grades.has(step)) {
      grade = distance <= this.onTimeWindow ? 'onTime' : offset < 0 ? 'early' : 'late';
      this.grades.set(step, grade);
    }
    if (matchedOnly && grade === 'extra') return;
    const hit = {position, step, grade, offset, peak};
    this.played.push(hit);
    this.totals[grade]++;
    return {hit, offset};
  }

  advance(elapsed: number, correction = 0) {
    // Give the serial line time to arrive before counting a note as missed.
    const deadline = elapsed - this.window - SERIAL_GRACE_MS - Math.max(0, correction);
    let missed = false;
    while (this.next < this.targets.length && this.targets[this.next] * this.stepMs < deadline) {
      const step = this.targets[this.next++];
      if (this.grades.has(step)) continue;
      this.grades.set(step, 'missed');
      this.totals.missed++;
      missed = true;
    }
    return missed;
  }

  get summary() {
    const matched = this.played.filter(hit => hit.grade !== 'extra');
    const offsets = matched.map(hit => hit.offset);
    return {
      hits: matched.length,
      bias: median(offsets),
      error: median(offsets.map(Math.abs)),
      bars: Array.from({length: this.track.length / 16}, (_, bar) => {
        const inBar = (step: number) => Math.floor(step / 16) === bar;
        const counts = {onTime: 0, early: 0, late: 0, missed: 0, extra: 0};
        for (const [step, grade] of this.grades) if (inBar(step)) counts[grade]++;
        for (const hit of this.played) if (hit.grade === 'extra' && inBar(hit.step)) counts.extra++;
        return counts;
      }),
    };
  }
}
