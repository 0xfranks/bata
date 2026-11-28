import {renderBar, staffStepX, staffWidth} from './notation.js';
import type {FreePadTake} from './pad-session.js';

const svgNamespace = 'http://www.w3.org/2000/svg';
const emptyMeasure = Array<number>(16).fill(0);

export function repeatMark(svg: SVGSVGElement, step: number, count: number, sheet=false) {
  const label = document.createElementNS(svgNamespace, 'text');
  label.setAttribute('x', String(staffStepX(step % 16, sheet)));
  label.setAttribute('y', '125');
  label.setAttribute('class', 'pad-repeat');
  label.textContent = `×${count}`;
  svg.append(label);
}

export function positionPlayhead(score: HTMLElement, step: number, active: boolean, sheet=false) {
  score.classList.toggle('pad-reading', active);
  if (active) {
    const fraction = staffStepX(Math.min(16, Math.max(0, step)), sheet) / staffWidth;
    score.querySelector<HTMLElement>('.playhead')!.style.left = `${fraction * 100}%`;
  }
}

interface SheetMeasure {
  element: HTMLElement;
  counts?: readonly number[];
  open?: boolean;
}

export class FreePadSheet {
  private staves: SheetMeasure[] = [];
  private active?: HTMLElement;

  constructor(private sheet: HTMLElement) {}

  render(take: FreePadTake | undefined, live: boolean, {follow=false, relabel=false} = {}) {
    const measures = take?.measures(live) ?? [];
    const activeIndex = live ? measures.length - 1 : -1;
    // Leave unmarked staves ahead of the playhead and extend the sheet by a row.
    const length = Math.max(6, Math.ceil((measures.length+1)/2)*2);
    while (this.staves.length < length) {
      const element = document.createElement('div');
      element.className = 'pad-score pad-sheet-measure';
      element.dataset.bar = String(this.staves.length);
      this.staves.push({element});
      this.sheet.append(element);
    }
    while (this.staves.length > length) this.staves.pop()!.element.remove();
    for (const [index, stave] of this.staves.entries()) {
      const counts = measures[index] ?? emptyMeasure;
      const open = index === activeIndex;
      if (!relabel && stave.counts === counts && stave.open === open) continue;
      stave.counts = counts;
      stave.open = open;
      this.draw(stave.element, counts, index+1, open);
    }
    const next = this.staves[activeIndex]?.element;
    if (this.active && this.active !== next) positionPlayhead(this.active, 0, false, true);
    if (follow && next && this.active !== next) next.scrollIntoView({block:'nearest', inline:'nearest'});
    this.active = next;
  }

  movePlayhead(step: number) {
    if (this.active) positionPlayhead(this.active, step, true, true);
  }

  private draw(element: HTMLElement, counts: readonly number[], measure: number, open: boolean) {
    const tracks = {hihat:emptyMeasure, snare:counts.map(count=>Number(count>0)), kick:emptyMeasure};
    element.innerHTML = renderBar({tracks}, 0, {voice:'snare', transcribed:true, sheet:true, measure, open})
      + '<div class="playhead"></div>';
    const svg = element.querySelector('svg')!;
    counts.forEach((count,step) => { if (count>1) repeatMark(svg, step, count, true); });
  }
}
