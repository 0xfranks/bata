import {DrumPlayer} from './audio.js';
import {LocalizedError, plural, t, type MessageKey, type TranslationParams} from './i18n.js';
import {READING_II_CELLS, READING_II_COMBINATIONS, type Pattern} from './model.js';
import {renderBar} from './notation.js';
import {FreePadTake, PadSession, type Grade} from './pad-session.js';
import {FreePadSheet, positionPlayhead, repeatMark} from './pad-staff.js';
import {CALIBRATION_BPM, MAX_CORRECTION_MS, PadCalibration, SERIAL_GRACE_MS} from './pad-timing.js';
import {browserSerial, DEFAULT_PAD_TIMING, openPad, PadClock} from './serial.js';

const guidedBars = 4;
const repeatForPractice = (steps: number[]) => Array.from({length:guidedBars},()=>steps).flat();
const patterns = [...READING_II_CELLS, ...READING_II_COMBINATIONS].map(pattern => ({
  ...pattern,
  bars: guidedBars,
  tracks: {
    hihat: repeatForPractice(pattern.tracks.hihat),
    snare: repeatForPractice(pattern.tracks.snare),
    kick: repeatForPractice(pattern.tracks.kick),
  },
}));
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const control = (id: string) => element<HTMLButtonElement>(id);
const patternSelect = () => element<HTMLSelectElement>('pad-pattern');
const bpmInput = () => element<HTMLInputElement>('pad-bpm');
const metronomeInput = () => element<HTMLInputElement>('pad-metronome');
const dialog = (id: string) => element<HTMLDialogElement>(id);
const correctionInput = () => element<HTMLInputElement>('pad-correction');
const correctionKey = 'bata.pad-correction.v1';
const modeKey = 'bata.pad-mode.v1';
type GrooveToSave = Pick<Pattern,'name'|'bars'|'bpm'|'tracks'>;
const clampCorrection = (value: number) => Number.isFinite(value)
  ? Math.max(-MAX_CORRECTION_MS, Math.min(MAX_CORRECTION_MS, Math.round(value))) : 0;
const signed = (value: number) => value > 0 ? `+${value}` : String(value);
const hitMessages = {
  onTime: 'pad.onTime', early: 'pad.early', late: 'pad.late', extra: 'pad.extraHit',
} as const;

export class PadPractice {
  private pattern = patterns[0];
  private freeMode = false;
  private freeTake?: FreePadTake;
  private freeSheet = new FreePadSheet(element('pad-free-score'),()=>{
    this.freeSaved = false;
    this.renderFreeSave();
  });
  private freeSaved = false;
  private freeSaveError?: LocalizedError;
  private session?: PadSession;
  private pending = false;
  private playing = false;
  private previousBpm = 80;
  private generation = 0;
  private origin = 0;
  private cursor = 0;
  private bar = 0;
  private lane = false;
  private targets = new Map<number, HTMLElement>();
  private judgment: {key: MessageKey; grade?: Grade; params?: TranslationParams} = {key: 'pad.waiting'};
  private position: {key: MessageKey; params?: TranslationParams} = {key: 'pad.ready'};
  private port?: Awaited<ReturnType<typeof openPad>>;
  private connecting = false;
  private disconnecting = false;
  private connection: MessageKey = 'pad.detached';
  private minHitIntervalMs = DEFAULT_PAD_TIMING.minHitIntervalMs;
  private correction = 0;
  private takeCorrection = 0;
  private calibration?: PadCalibration;
  private suggestion?: number;
  private calibrationStatus?: {key: MessageKey; params?: TranslationParams};
  private lastResult?: {session: PadSession; pattern: Pattern; correction: number};
  private replaying = false;

  constructor(private player: DrumPlayer, private saveGroove: (groove: GrooveToSave) => void) {
    control('pad-connect').onclick = () => void this.toggleConnection();
    control('pad-start').onclick = () => this.pending || this.playing ? this.stop() : void this.start();
    control('pad-test').onclick = () => this.strike(performance.now());
    control('pad-staff-view').onclick = event => this.setView(false, event.detail > 0);
    control('pad-lane-view').onclick = event => this.setView(true, event.detail > 0);
    control('pad-prev-bar').onclick = () => this.review(-1);
    control('pad-next-bar').onclick = () => this.review(1);
    control('pad-free-stop').onclick = () => this.stop();
    control('pad-free-save').onclick = () => this.openFreeSave();
    control('pad-save-close').onclick = () => dialog('pad-save-dialog').close();
    element<HTMLFormElement>('pad-save-form').onsubmit = event => {
      event.preventDefault();
      this.saveFreeSelection();
    };
    bpmInput().oninput = bpmInput().onchange = () => this.tempo();
    metronomeInput().onchange = () => {
      if ((this.pending || this.playing) && !this.calibration) this.player.setMetronomeMuted(!metronomeInput().checked);
    };
    patternSelect().onchange = () => this.select(patternSelect().value);
    control('pad-settings').onclick = () => dialog('pad-settings-dialog').showModal();
    control('pad-settings-close').onclick = () => dialog('pad-settings-dialog').close();
    dialog('pad-settings-dialog').onclose = () => { if (this.calibration) this.stop(); };
    control('pad-calibrate').onclick = () => {
      const run = this.calibration;
      if (!run) void this.start(true);
      else if (this.playing && this.elapsed() >= run.minimumDuration) this.finishCalibration(run);
      else this.stop();
    };
    control('pad-use-calibration').onclick = () => {
      if (this.suggestion === undefined) return;
      this.saveCorrection(this.suggestion);
      this.setCalibrationStatus('pad.calibrationApplied', {offset: signed(this.correction)});
    };
    correctionInput().onchange = () => this.saveCorrection(correctionInput().valueAsNumber);
    control('pad-results').onclick = () => this.showResults();
    control('pad-results-close').onclick = () => dialog('pad-results-dialog').close();
    dialog('pad-results-dialog').onclose = () => this.stopReplay();
    control('pad-results-replay').onclick = () => this.replaying ? this.stopReplay() : void this.replayHits();
    try { this.correction = clampCorrection(Number(localStorage.getItem(correctionKey))); }
    catch { /* The correction can still be adjusted for this visit. */ }
    correctionInput().value = String(this.correction);
    this.reset();
    try { this.select(localStorage.getItem(modeKey) ?? '',false); }
    catch { /* Use the default exercise when storage is unavailable. */ }
  }

  show(selected?: Pattern) {
    if (selected?.readingII && !this.freeMode) this.select(selected.id);
    this.renderLocale();
  }

  renderLocale() {
    const groups = [
      ['readingII.cells', READING_II_CELLS],
      ['readingII.combinations', READING_II_COMBINATIONS],
    ] as const;
    const freeOption = document.createElement('option');
    freeOption.value = 'free';
    freeOption.textContent = t('pad.free');
    patternSelect().replaceChildren(freeOption, ...groups.map(([label, items]) => {
      const group = document.createElement('optgroup');
      group.label = t(label);
      for (const {id, readingII} of items) {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = t(`readingII.${readingII!.kind}.name`, {label: readingII!.label});
        group.append(option);
      }
      return group;
    }));
    patternSelect().value = this.freeMode ? 'free' : this.pattern.id;
    this.renderControls();
    this.renderConnection();
    this.renderJudgment();
    this.renderPosition();
    if (this.freeMode) this.freeSheet.render(this.freeTake, this.playing && !this.calibration, {relabel:true});
    else this.renderStaff();
    this.tempo();
    this.renderCalibration();
    this.renderResults();
    this.renderFreeSaveError();
  }

  private tempo() {
    const value = bpmInput().valueAsNumber;
    const bpm = Number.isFinite(value) ? Math.max(30, Math.min(240, Math.round(value))) : 80;
    bpmInput().value = String(bpm);
    element('pad-bpm-value').textContent = `${bpm} ${t('tempo.bpm')}`;
    const maxSixteenthBpm = Math.floor(15_000 / this.minHitIntervalMs);
    const tempoNote = element('pad-tempo-note');
    tempoNote.hidden = bpm <= maxSixteenthBpm;
    tempoNote.textContent = t('pad.tempoNote', {bpm: maxSixteenthBpm});
    return bpm;
  }

  private select(id: string, persist=true) {
    const free = id === 'free';
    const pattern = patterns.find(item => item.id === id);
    if (!free && !pattern) return;
    if (persist) {
      try { localStorage.setItem(modeKey,id); }
      catch { /* The mode still works in this tab. */ }
    }
    if (free) {
      this.freeMode = true;
      this.setPosition(this.freeTake ? 'pad.stopped' : 'pad.freeReady');
      this.renderControls();
      this.freeSheet.render(this.freeTake, false);
      return;
    }
    if (!pattern || (this.pattern === pattern && !this.freeMode)) return;
    this.freeMode = false;
    this.pattern = pattern;
    this.reset();
  }

  private reset() {
    this.session = undefined;
    this.bar = 0;
    this.cursor = 0;
    this.judgment = {key: 'pad.waiting'};
    this.setPosition('pad.ready');
    this.renderControls();
    this.renderJudgment();
    this.renderStaff();
    this.buildLane();
  }

  private async start(calibrating = false) {
    if (this.pending || this.playing || (calibrating && !this.port)) return;
    const free = this.freeMode && !calibrating;
    if (calibrating) {
      this.calibration = new PadCalibration();
      this.suggestion = undefined;
    } else {
      if (free) {
        this.cursor = 0;
        this.freeSaved = false;
        this.freeSheet.clearSelection();
        this.freeTake = undefined;
        this.freeSheet.render(undefined, false);
      } else {
        this.reset();
      }
      this.takeCorrection = this.correction;
      element('pad-display').focus({preventScroll: true});
    }
    this.pending = true;
    const token = ++this.generation;
    this.previousBpm = this.player.bpm;
    this.player.bpm = calibrating ? CALIBRATION_BPM : this.tempo();
    this.player.drums = false;
    this.player.metronome = true;
    this.player.setMetronomeMuted(!calibrating && !metronomeInput().checked);
    this.player.loop = free || calibrating;
    if (calibrating) this.setCalibrationStatus('pad.loading');
    else this.setPosition('pad.loading');
    this.renderControls();
    try {
      const started = await this.player.start(this.pattern, !free);
      if (!started || token !== this.generation) return;
      if (free) this.freeTake = new FreePadTake(this.player.bpm);
      else if (!calibrating) this.session = new PadSession(this.pattern.tracks.snare, this.player.bpm);
      this.origin = this.player.startTime + (free ? 0 : 240 / this.player.bpm);
      this.pending = false;
      this.playing = true;
      if (free) this.freeSheet.render(this.freeTake, true, {follow:true});
      this.frame();
      this.renderControls();
    } catch {
      if (token === this.generation) this.stop('error.audio');
    }
  }

  stop(reason: MessageKey = 'pad.stopped') {
    if (this.replaying) this.stopReplay();
    if (!this.pending && !this.playing) return;
    this.generation++;
    this.player.stop();
    this.player.setMetronomeMuted(false);
    this.player.bpm = this.previousBpm;
    this.pending = false;
    this.playing = false;
    if (this.calibration) {
      this.calibration = undefined;
      this.setCalibrationStatus(reason);
    } else {
      this.setPosition(reason);
    }
    this.renderControls();
    if (this.freeMode) this.freeSheet.render(this.freeTake, false);
    else this.renderStaff();
  }

  leave() {
    this.stop();
    for (const id of ['pad-settings-dialog', 'pad-results-dialog', 'pad-save-dialog']) {
      if (dialog(id).open) dialog(id).close();
    }
  }

  private elapsed() {
    return (this.player.outputTime() - this.origin) * 1000;
  }

  strike(time: number, peak?: number) {
    const serial = peak !== undefined;
    if (this.calibration) {
      if (serial && this.playing) this.calibration.strike(this.elapsed() - (performance.now() - time));
      return;
    }
    if (this.freeMode) {
      if (this.playing && this.freeTake) {
        const elapsed = this.elapsed() - (performance.now() - time) - (serial ? this.takeCorrection : 0);
        if (this.freeTake.strike(elapsed)) {
          this.freeSheet.render(this.freeTake, true, {follow:true});
          this.freeSheet.movePlayhead(this.cursor % 16);
        }
      }
      return;
    }
    if (!this.playing || !this.session) {
      if (this.pending || this.session || dialog('pad-settings-dialog').open || dialog('pad-results-dialog').open) return;
      this.judgment = {key: 'pad.detected'};
      this.renderJudgment();
      return;
    }
    const elapsed = this.elapsed() - (performance.now() - time);
    const scored = this.session.strike(elapsed - (serial ? this.takeCorrection : 0), elapsed >= this.session.duration, peak);
    if (!scored) return;
    const {hit, offset} = scored;
    const ms = Math.abs(Math.round(offset));
    this.judgment = {key: hitMessages[hit.grade], grade: hit.grade, params: {offset: ms}};
    this.addLaneMark(hit.position, 'hit').dataset.grade = hit.grade;
    if (hit.grade !== 'extra') this.updateLaneTarget(hit.step, hit.grade);
    this.renderJudgment();
    this.renderStaff();
  }

  frame() {
    if (!this.playing) return;
    const elapsed = this.elapsed();
    if (this.calibration) {
      this.calibrationFrame(this.calibration, elapsed);
      return;
    }
    if (this.freeMode && this.freeTake) {
      this.player.currentEvent();
      this.cursor = Math.max(0, elapsed / this.freeTake.stepMs);
      if (this.freeTake.advance(Math.floor(this.cursor / 16))) this.freeSheet.render(this.freeTake, true, {follow:true});
      this.setPosition('pad.freeRecording');
      this.freeSheet.movePlayhead(this.cursor % 16);
      return;
    }
    if (!this.session) return;
    const cursor = elapsed / this.session.stepMs;
    const lastStep = this.session.track.length - 1;
    this.cursor = Math.max(-16, Math.min(cursor, lastStep + 1));
    const bar = Math.max(0, Math.min(this.pattern.bars - 1, Math.floor(cursor / 16)));
    const correction = this.port ? this.takeCorrection : 0;
    const changed = this.session.advance(elapsed, correction);
    if (changed) {
      for (const [step, grade] of this.session.grades) this.updateLaneTarget(step, grade);
      this.judgment = {key: 'pad.missedHit', grade: 'missed'};
      this.renderJudgment();
    }
    if (changed || bar !== this.bar) {
      this.bar = bar;
      this.renderStaff();
    }
    if (elapsed >= this.session.duration + SERIAL_GRACE_MS + Math.max(0, correction)) {
      const session = this.session;
      this.lastResult = {session, pattern: this.pattern, correction: this.takeCorrection};
      this.stop();
      this.setPosition('pad.completed', {hits: session.summary.hits, total: session.targets.length});
      this.showResults();
      return;
    }
    if (cursor < 0) this.setPosition('pad.count', {beat: Math.max(1, Math.floor(cursor / 4) + 5)});
    else this.setPosition('pad.bar', {bar: bar + 1, total: this.pattern.bars});
    this.movePlayhead();
  }

  private setPosition(key: MessageKey, params?: TranslationParams) {
    this.position = {key, params};
    this.renderPosition();
  }

  private renderPosition() {
    const text = t(this.position.key, this.position.params);
    if (element('pad-position').textContent !== text) element('pad-position').textContent = text;
  }

  private renderControls() {
    const active = this.playing || this.pending;
    const startLabel = this.freeMode
      ? (this.freeTake ? 'pad.again' : 'pad.freeStart')
      : (this.session ? 'pad.again' : 'pad.start');
    control('pad-start').textContent = t(active ? 'pad.stop' : startLabel);
    const recordingFree = this.freeMode && this.playing && !this.calibration;
    control('pad-start').hidden = recordingFree;
    control('pad-free-stop').hidden = !recordingFree;
    bpmInput().disabled = patternSelect().disabled = active;
    control('pad-settings').disabled = control('pad-results').disabled = active;
    control('pad-results').hidden = this.freeMode || !this.lastResult;
    control('pad-prev-bar').disabled = active || !this.session || this.bar === 0;
    control('pad-next-bar').disabled = active || !this.session || this.bar === this.pattern.bars - 1;
    element('pad-screen').classList.toggle('is-free', this.freeMode);
    element('pad-screen').classList.toggle('is-recording-free', recordingFree);
    element('pad-description').textContent = t(this.freeMode ? 'pad.freeDescription' : 'pad.description');
    for (const id of ['pad-view-switch', 'pad-mobile-judgment', 'pad-grading']) element(id).hidden = this.freeMode;
    for (const id of ['pad-free-score', 'pad-free-heading']) element(id).hidden = !this.freeMode;
    element('pad-staff').hidden = this.freeMode || this.lane;
    element('pad-lane').hidden = this.freeMode || !this.lane;
    this.renderFreeSave();
    this.renderCalibration();
  }

  private renderFreeSave() {
    const available = this.freeMode && !this.pending && !this.playing && Boolean(this.freeTake?.measures(false).length);
    element('pad-free-save-controls').hidden = !available;
    element('pad-position').hidden = available;
    element('pad-screen').classList.toggle('is-selecting-free', available);
    if (!available) return;
    const count = this.freeSheet.selectedBars().length;
    const label = count ? plural('pad.selectedBars.one','pad.selectedBars.other',count)
      : this.freeSaved ? 'pad.savedSelection' : 'pad.selectBars';
    element('pad-free-selection').textContent = t(label, {count});
    control('pad-free-save').disabled = count === 0;
  }

  private openFreeSave() {
    if (!this.freeSheet.selectedBars().length) return;
    const name = element<HTMLInputElement>('pad-save-name');
    name.value = t('pad.freeGrooveName');
    this.freeSaveError = undefined;
    this.renderFreeSaveError();
    dialog('pad-save-dialog').showModal();
    name.focus();
    name.select();
  }

  private saveFreeSelection() {
    const take = this.freeTake;
    const selected = this.freeSheet.selectedBars();
    if (!take || !selected.length || this.pending || this.playing) return;
    const measures = take.measures(false);
    const snare = selected.flatMap(bar => measures[bar].map(count => Number(count>0)));
    try {
      this.saveGroove({
        name:element<HTMLInputElement>('pad-save-name').value,
        bars:selected.length,
        bpm:take.bpm,
        tracks:{snare,hihat:Array(snare.length).fill(0),kick:Array(snare.length).fill(0)},
      });
    } catch (error) {
      this.freeSaveError = error instanceof LocalizedError ? error : new LocalizedError('error.storage');
      this.renderFreeSaveError();
      return;
    }
    dialog('pad-save-dialog').close();
    this.freeSheet.clearSelection();
    this.freeSaved = true;
    this.renderFreeSave();
  }

  private renderFreeSaveError() {
    const error = element('pad-save-error');
    error.hidden = !this.freeSaveError;
    error.textContent = this.freeSaveError ? t(this.freeSaveError.key,this.freeSaveError.params) : '';
  }

  private saveCorrection(value: number) {
    this.correction = clampCorrection(value);
    correctionInput().value = String(this.correction);
    try { localStorage.setItem(correctionKey, String(this.correction)); }
    catch { /* Keep the correction in memory when storage is unavailable. */ }
  }

  private calibrationFrame(run: PadCalibration, elapsed: number) {
    this.player.currentEvent();
    if (run.isComplete(elapsed)) {
      this.finishCalibration(run);
    } else if (elapsed < 0) {
      this.setCalibrationStatus('pad.count', {beat: Math.max(1, Math.floor(elapsed / run.beatMs) + 5)});
    } else {
      const status = elapsed >= run.minimumDuration ? 'pad.calibrationContinue' : 'pad.calibrationCount';
      this.setCalibrationStatus(status, {count: run.count, total: run.total});
    }
  }

  private finishCalibration(run: PadCalibration) {
    this.stop();
    const result = run.result;
    const params = {count: run.count, total: run.total};
    this.suggestion = result?.correction;
    if (result) this.setCalibrationStatus('pad.calibrationResult', {...params, offset: signed(result.correction), variation: result.variation});
    else this.setCalibrationStatus('pad.calibrationFew', params);
  }

  private setCalibrationStatus(key: MessageKey, params?: TranslationParams) {
    this.calibrationStatus = {key, params};
    this.renderCalibration();
  }

  private renderCalibration() {
    const active = Boolean(this.calibration);
    const button = control('pad-calibrate');
    button.disabled = !this.port;
    const label = t(active ? 'pad.stopCalibration' : 'pad.startCalibration');
    if (button.textContent !== label) button.textContent = label;
    correctionInput().disabled = active;
    control('pad-use-calibration').hidden = this.suggestion === undefined;
    const status = element('pad-calibration-status');
    const text = this.port ? (this.calibrationStatus ? t(this.calibrationStatus.key, this.calibrationStatus.params) : '') : t('pad.calibrationConnect');
    if (status.textContent !== text) status.textContent = text;
  }

  private showResults() {
    if (!this.lastResult) return;
    element('pad-replay-error').hidden = true;
    this.renderResults();
    if (!dialog('pad-results-dialog').open) dialog('pad-results-dialog').showModal();
  }

  private renderResults() {
    if (!this.lastResult) return;
    const {session, pattern, correction} = this.lastResult;
    control('pad-results-replay').hidden = session.played.length === 0;
    this.renderReplay();
    const {hits, bias, error, bars} = session.summary;
    const {kind, label} = pattern.readingII!;
    const name = t(`readingII.${kind}.name`, {label});
    element('pad-results-meta').textContent = t('pad.resultsMeta', {name, bpm: Math.round(15_000 / session.stepMs), offset: signed(correction)});
    element('pad-results-summary').textContent = t('pad.completed', {hits, total: session.targets.length});
    for (const [grade, total] of Object.entries(session.totals)) {
      element(`pad-result-${grade}`).textContent = String(total);
    }
    const timing = element('pad-results-timing');
    timing.hidden = bias === undefined || error === undefined;
    if (bias !== undefined && error !== undefined) {
      timing.textContent = t('pad.resultsTiming', {bias: signed(Math.round(bias)), error: Math.round(error)});
    }
    element('pad-results-bars').replaceChildren(...bars.map((bar, index) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = String(index + 1);
      row.append(heading);
      for (const grade of ['onTime', 'early', 'late', 'missed', 'extra'] as const) {
        const cell = row.insertCell();
        cell.textContent = String(bar[grade]);
      }
      return row;
    }));
  }

  private renderReplay() {
    control('pad-results-replay').textContent = t(this.replaying ? 'pad.stopReplay' : 'pad.replay');
  }

  private async replayHits() {
    const session = this.lastResult?.session;
    if (!session?.played.length || this.pending || this.playing || !dialog('pad-results-dialog').open) return;
    this.replaying = true;
    const token = ++this.generation;
    element('pad-replay-error').hidden = true;
    this.renderReplay();
    try {
      const started = await this.player.replayHits(session.played.map(hit => ({
        time: hit.position * session.stepMs / 1000,
        gain: hit.peak === undefined ? .7 : hit.peak / 1023,
      })), session.duration / 1000);
      if (!started && token === this.generation) this.stopReplay();
    } catch {
      if (token === this.generation) {
        this.stopReplay();
        element('pad-replay-error').hidden = false;
      }
    }
  }

  stopReplay() {
    if (!this.replaying) return;
    this.generation++;
    this.replaying = false;
    this.player.stop();
    this.renderReplay();
  }

  private renderJudgment() {
    const text = t(this.judgment.key, this.judgment.params);
    for (const id of ['pad-judgment', 'pad-mobile-judgment']) {
      const feedback = element(id);
      feedback.textContent = text;
      feedback.dataset.grade = this.judgment.grade ?? '';
    }
    const {onTime, early, late, missed, extra} = this.session?.totals ?? {onTime: 0, early: 0, late: 0, missed: 0, extra: 0};
    for (const [grade, value] of Object.entries({onTime, offTime: early + late, missed, extra})) {
      element(`pad-${grade}`).textContent = String(value);
    }
  }

  private review(delta: number) {
    this.bar += delta;
    this.setPosition('pad.bar', {bar: this.bar + 1, total: this.pattern.bars});
    this.renderControls();
    this.renderStaff();
  }

  private renderStaff() {
    const session = this.session;
    const hits = new Map<number, {grade: Grade; count: number}>();
    for (const {step, grade} of session?.played ?? []) {
      const previous = hits.get(step);
      hits.set(step, {grade: grade === 'extra' && previous ? previous.grade : grade, count: (previous?.count ?? 0) + 1});
    }
    const snare = this.pattern.tracks.snare.map((_, step) => Number(hits.has(step)));
    const played: Pattern = {...this.pattern, tracks: {...this.pattern.tracks, snare}};
    for (const [id, pattern] of [['pad-target-score', this.pattern], ['pad-played-score', played]] as const) {
      const container = element(id);
      container.innerHTML = renderBar(pattern, this.bar, {voice: 'snare', transcribed: pattern === played}) + '<div class="playhead"></div>';
      const svg = container.querySelector('svg')!;
      for (const note of svg.querySelectorAll<SVGGElement>('[data-step]')) {
        const step = Number(note.dataset.step);
        const hit = hits.get(step);
        const grade = pattern === played ? hit?.grade : session?.grades.get(step);
        if (grade) note.dataset.grade = grade;
        if (pattern === played && hit && hit.count > 1) repeatMark(svg, step, hit.count);
      }
    }
    this.movePlayhead();
  }

  private movePlayhead() {
    if (this.lane) {
      element('pad-lane-scroll').style.setProperty('--cursor', String(this.cursor));
      return;
    }
    for (const id of ['pad-target-score', 'pad-played-score']) {
      positionPlayhead(element(id), this.cursor - this.bar * 16, this.playing && this.cursor >= 0);
    }
  }

  private setView(lane: boolean, pointer: boolean) {
    this.lane = lane;
    control('pad-staff-view').setAttribute('aria-pressed', String(!lane));
    control('pad-lane-view').setAttribute('aria-pressed', String(lane));
    element('pad-staff').hidden = lane;
    element('pad-lane').hidden = !lane;
    if (pointer && this.playing) element('pad-display').focus({preventScroll: true});
    this.movePlayhead();
  }

  private buildLane() {
    element('pad-lane-scroll').replaceChildren();
    this.targets.clear();
    this.pattern.tracks.snare.forEach((note, step) => {
      if (step % 4 === 0) this.addLaneMark(step, 'beat');
      if (note) this.targets.set(step, this.addLaneMark(step, 'target'));
    });
    this.movePlayhead();
  }

  private addLaneMark(step: number, kind: 'beat' | 'target' | 'hit') {
    const mark = document.createElement('div');
    mark.className = `pad-lane-${kind}`;
    mark.style.setProperty('--step', String(step));
    element('pad-lane-scroll').append(mark);
    return mark;
  }

  private updateLaneTarget(step: number, grade: Grade) {
    const target = this.targets.get(step);
    if (target) target.dataset.grade = grade;
  }

  private renderConnection() {
    const serial = browserSerial();
    control('pad-connect').hidden = !serial;
    control('pad-connect').disabled = this.connecting || this.disconnecting;
    control('pad-connect').textContent = t(this.connecting ? 'pad.connecting' : this.disconnecting ? 'pad.disconnecting' : this.port ? 'pad.disconnect' : 'pad.connect');
    const status = element('pad-connection');
    status.textContent = t(serial ? this.connection : 'pad.serialUnavailable');
    status.classList.toggle('is-connected', Boolean(this.port));
    this.renderCalibration();
  }

  private async toggleConnection() {
    if (this.connecting || this.disconnecting) return;
    if (this.port) {
      this.disconnecting = true;
      this.renderConnection();
      await this.port.cancel().catch(() => {});
      return;
    }
    const serial = browserSerial();
    if (!serial) return;
    this.connecting = true;
    this.renderConnection();
    let port: Awaited<ReturnType<typeof openPad>>;
    try {
      port = await openPad(serial);
    } catch (error) {
      this.connection = error instanceof DOMException && error.name === 'NotFoundError' ? 'pad.detached' : 'pad.serialError';
      return;
    } finally {
      this.connecting = false;
      this.renderConnection();
    }
    this.port = port;
    this.connection = 'pad.attached';
    this.renderConnection();
    const clock = new PadClock();
    try {
      await port.read((packet, received) => {
        if (this.minHitIntervalMs !== packet.timing.minHitIntervalMs) {
          this.minHitIntervalMs = packet.timing.minHitIntervalMs;
          this.tempo();
        }
        element<HTMLMeterElement>('pad-peak').value = packet.peak;
        element('pad-peak-value').textContent = String(packet.peak);
        const time = clock.time(packet, received);
        if (!element('pad-screen').hidden) this.strike(time, packet.peak);
      });
    } catch {
      // A serial read rejects if the cable is unplugged or the port fails.
    } finally {
      this.connection = this.disconnecting ? 'pad.detached' : 'pad.lost';
      this.port = undefined;
      this.disconnecting = false;
      this.minHitIntervalMs = DEFAULT_PAD_TIMING.minHitIntervalMs;
      element<HTMLMeterElement>('pad-peak').value = 0;
      element('pad-peak-value').textContent = '—';
      this.tempo();
      this.renderConnection();
      this.stop();
    }
  }
}
