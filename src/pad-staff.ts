import {renderBar, staffStepX, staffWidth} from './notation.js';
import type {FreePadTake} from './pad-session.js';
import {t} from './i18n.js';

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
  button: HTMLButtonElement;
  counts?: readonly number[];
  open?: boolean;
}

export class FreePadSheet {
  private staves: SheetMeasure[] = [];
  private active?: HTMLElement;
  private selectable = 0;
  private selected = new Set<number>();
  private anchor?: number;

  constructor(private sheet: HTMLElement, private onSelect: () => void) {}

  selectedBars() {
    return [...this.selected].sort((a,b)=>a-b);
  }

  clearSelection() {
    this.selected.clear();
    this.anchor = undefined;
    this.paintSelection();
  }

  render(take: FreePadTake | undefined, live: boolean, {follow=false, relabel=false} = {}) {
    const measures = take?.measures(live) ?? [];
    const activeIndex = live ? measures.length - 1 : -1;
    this.selectable = live ? 0 : measures.length;
    // Leave unmarked staves ahead of the playhead and extend the sheet by a row.
    const length = Math.max(6, Math.ceil((measures.length+1)/2)*2);
    while (this.staves.length < length) {
      const element = document.createElement('div');
      element.className = 'pad-score pad-sheet-measure';
      const index = this.staves.length;
      element.dataset.bar = String(index);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pad-select-measure';
      button.onclick = event => this.select(index, event.shiftKey);
      this.staves.push({element,button});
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
      stave.button.setAttribute('aria-label', t('pad.selectMeasure',{bar:index+1}));
      stave.element.append(stave.button);
    }
    this.paintSelection();
    const next = this.staves[activeIndex]?.element;
    if (this.active && this.active !== next) positionPlayhead(this.active, 0, false, true);
    if (follow && next && this.active !== next) next.scrollIntoView({block:'nearest', inline:'nearest'});
    this.active = next;
  }

  movePlayhead(step: number) {
    if (this.active) positionPlayhead(this.active, step, true, true);
  }

  private select(index: number, range: boolean) {
    if (index >= this.selectable) return;
    if (range && this.anchor !== undefined) {
      const first = Math.min(this.anchor,index);
      const last = Math.max(this.anchor,index);
      for (let bar=first; bar<=last; bar++) this.selected.add(bar);
    } else {
      if (this.selected.has(index)) this.selected.delete(index);
      else this.selected.add(index);
      this.anchor = index;
    }
    this.paintSelection();
    this.onSelect();
  }

  private paintSelection() {
    for (const [index, {button,element}] of this.staves.entries()) {
      const selected = index < this.selectable && this.selected.has(index);
      button.hidden = index >= this.selectable;
      button.setAttribute('aria-pressed',String(selected));
      element.classList.toggle('is-selected',selected);
    }
  }

  private draw(element: HTMLElement, counts: readonly number[], measure: number, open: boolean) {
    const tracks = {hihat:emptyMeasure, snare:counts.map(count=>Number(count>0)), kick:emptyMeasure};
    element.innerHTML = renderBar({tracks}, 0, {voice:'snare', transcribed:true, sheet:true, measure, open})
      + '<div class="playhead"></div>';
    const svg = element.querySelector('svg')!;
    counts.forEach((count,step) => { if (count>1) repeatMark(svg, step, count, true); });
  }
}
