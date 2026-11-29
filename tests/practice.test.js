import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {html,entry,stylesheet,load} from './built-app.js';

const {EXERCISES,READING_II_CELLS,READING_II_COMBINATIONS,validatePattern,readCollection,clone,stepEvents,stepDuration}=await load('model.js');
const {renderBar}=await load('notation.js');
const {DrumPlayer}=await load('audio.js');
const {FreePadTake,PadSession}=await load('pad-session.js');
const {PadCalibration}=await load('pad-timing.js');
const {PadClock,parsePadPacket}=await load('serial.js');

test('calibration needs six distinct clicks and resists isolated timing errors',()=>{
  const calibration=new PadCalibration();
  for (const [beat,offset] of [60,58,59,-145,61,62,57,60].entries()) {
    calibration.strike(beat*750+offset);
    if(beat<5) assert.equal(calibration.result,undefined);
  }
  calibration.strike(195);
  calibration.strike(1500+300);
  assert.equal(calibration.count,8);
  assert.deepEqual(calibration.result,{correction:60,variation:2});
});

test('calibration runs for at least eight beats and waits through two missed clicks',()=>{
  const calibration=new PadCalibration();
  assert.equal(calibration.isComplete(5999),false,'silence cannot end the run before eight beats');
  assert.equal(calibration.isComplete(6000),true);
  for(let beat=0;beat<8;beat++) calibration.strike(beat*750+60);
  calibration.strike(6350);
  assert.equal(calibration.count,8,'an off-beat hit does not extend the run');
  assert.equal(calibration.isComplete(7019),false,'waits for late hits and USB delivery');
  assert.equal(calibration.isComplete(7020),true);
  assert.equal(calibration.total,8,'the two silent clicks are excluded from the result');
});

test('pad scoring matches each target once and leaves a grace period for serial delivery',()=>{
  const practice=new PadSession([1,0,1,1,1,0,0,0],120);
  assert.equal(practice.strike(-250),undefined,'warm-up hits do not count');
  assert.equal(practice.strike(-40).hit.grade,'early');
  assert.equal(practice.strike(10).hit.grade,'extra','a target only accepts one hit');
  assert.equal(practice.strike(125).hit.grade,'extra','a hit in a rest is extra');
  assert.equal(practice.strike(255).hit.grade,'onTime');
  assert.equal(practice.advance(495),false);
  assert.equal(practice.strike(425).hit.grade,'late');
  assert.equal(practice.advance(610),false);
  assert.equal(practice.advance(650),true);
  assert.equal(practice.grades.get(4),'missed');
  assert.equal(practice.advance(800),false);
  assert.deepEqual(practice.totals,{onTime:1,early:1,late:1,missed:1,extra:2});
  assert.equal(practice.strike(1000),undefined,'hits after the final bar do not count');
});

test('a free take repeats blank measures and keeps boundary hits in chronological order',()=>{
  const take=new FreePadTake(120);
  take.advance(2);
  assert.equal(take.measures(true).length,1);
  assert.equal(take.measures(false).length,0);
  assert.ok(take.strike(4125));
  assert.equal(take.measures(true)[0][1],1);
  take.advance(4);
  assert.equal(take.measures(true).length,2);
  assert.ok(take.strike(6125),'late serial data can fill a preceding empty cycle');
  assert.equal(take.measures(true).length,3);
  assert.ok(take.strike(9990),'an early hit may quantize to beat one of the next cycle');
  assert.equal(take.measures(true)[2][0],0);
  assert.equal(take.measures(false)[2][0],1,'a capture stopped before that beat retains the hit');
});

test('both Arduino formats normalize to the same onset and the clock tolerates delayed delivery and reset',()=>{
  const csv=parsePadPacket('1,743,1000\r');
  const legacy=parsePadPacket('GOLPE | intensidad: 743/1023 | tiempo: 1015 ms');
  assert.deepEqual(csv,{peak:743,onset:1000,timing:{peakWindowMs:15,minHitIntervalMs:95}});
  assert.deepEqual(legacy,csv);
  for (const line of ['Piezo listo. Golpea el pad.','1,1024,3','1,5,4294967296','1,2','2,500,600']) assert.equal(parsePadPacket(line),null);
  const clock=new PadClock();
  assert.equal(clock.time(csv,2015),2000);
  assert.equal(clock.time({...csv,onset:1100},2145),2100);
  assert.equal(clock.time({...csv,onset:10},3015),3000);
  const timing={peakWindowMs:10,minHitIntervalMs:30};
  const fast=parsePadPacket('1,743,1000',timing);
  assert.deepEqual(fast,{peak:743,onset:1000,timing});
  assert.equal(clock.time(fast,4010),4000,'a window change discards offsets measured with the old timing');
  assert.equal(clock.time({...fast,onset:1030},4060),4030,'the onset preserves a 30 ms gap despite USB jitter');
});

test('all ten transcriptions match the kick placements on the supplied sheet',()=>{
  const expected=[[1,3],[1,3],[1,1.5],[1,2],[1,2.5],[1,3,3.5],[1,3.5],[1,4.5],[1,2.5,3.5],[1,3.5,4.5]];
  assert.equal(EXERCISES.length,10);
  EXERCISES.forEach((p,i)=>{
    assert.deepEqual(p.tracks.kick.flatMap((hit,step)=>hit?[step/4+1]:[]),expected[i]);
    assert.deepEqual(p.tracks.snare.flatMap((hit,step)=>hit?[step]:[]),[4,12]);
    assert.equal(p.tracks.hihat.filter(Boolean).length,i===0?4:8);
    assert.doesNotThrow(()=>validatePattern(p));
    assert.ok(renderBar(p).includes('<svg'));
  });
});
test('Lectura II has all six one-bar snare rhythms with the printed note values',()=>{
  const expected = [
    [[0,2,3,4,6,7,8,10,11,12,14,15],[25,25,25,25]],
    [[0,1,2,4,5,6,8,9,10,12,13,14],[25,25,25,25]],
    [[0,1,3,4,5,7,8,9,11,12,13,15],[10,-10,10,-10,10,-10,10,-10]],
    [[0,2,3,4,6,7,8,9,10,12,13,14],[25,25,25,25]],
    [[0,1,3,4,5,7,8,9,10,12,13,14],[10,-10,10,-10,25,25]],
    [[0,2,3,4,5,6,8,9,11,12,13,14,15],[25,25,10,-10,25,25,25]],
  ];
  const patterns = [...READING_II_CELLS,...READING_II_COMBINATIONS];
  assert.equal(patterns.length,expected.length);
  patterns.forEach((pattern,i)=>{
    const [hits,beams]=expected[i];
    assert.equal(pattern.bars,1);
    assert.doesNotThrow(()=>validatePattern(pattern));
    for(let bar=0;bar<pattern.bars;bar++) {
      const events=Array.from({length:16},(_,step)=>stepEvents(pattern,bar*16+step,{metronome:false}));
      assert.deepEqual(events,Array.from({length:16},(_,step)=>hits.includes(step)?[{instrument:'snare',velocity:1}]:[]));
      const svg=renderBar(pattern,bar);
      const secondaryBeams=[...svg.matchAll(/<path d="M(\d+),\d+H(\d+)" stroke-width="3"/g)];
      assert.deepEqual(secondaryBeams.map(([,from,to])=>Number(to)-Number(from)),beams);
      assert.doesNotMatch(svg,/<circle|data-flag-direction/);
    }
  });
});
test('imports round-trip accents and four-bar sixteenths; reject malformed patterns',()=>{
  const pattern=clone(EXERCISES[0]);pattern.name='Four bars';pattern.bars=4;
  for(const track in pattern.tracks)pattern.tracks[track]=Array(64).fill(0);
  pattern.tracks.kick[63]=2;pattern.tracks.snare[1]=1;
  const [restored]=readCollection(JSON.stringify({version:1,patterns:[pattern]}));
  assert.deepEqual(restored.tracks,pattern.tracks);
  const threeBars={...pattern,bars:3,tracks:Object.fromEntries(Object.entries(pattern.tracks).map(([name,steps])=>[name,steps.slice(0,48)]))};
  assert.equal(validatePattern(threeBars).bars,3);
  for(const invalid of [null,{}, {...pattern,name:''},{...pattern,bpm:0},{...pattern,bars:0},{...pattern,bars:1.5},{...pattern,bars:3},{...pattern,tracks:{kick:[1]}}])assert.throws(()=>validatePattern(invalid));
  pattern.tracks.kick[0]=3;assert.throws(()=>validatePattern(pattern));
  assert.throws(()=>readCollection('{"version":2,"patterns":[]}'));
  for(const invalid of ['null','{}','[]','{"version":1,"patterns":[]}'])assert.throws(()=>readCollection(invalid),/version 1/);
  assert.deepEqual(readCollection('{"version":1,"patterns":[]}',{allowEmpty:true}),[]);
  assert.throws(()=>readCollection('{"version":2,"patterns":[]}',{allowEmpty:true}));
  assert.equal(readCollection(JSON.stringify({version:1,patterns:Array(101).fill(EXERCISES[0])})).length,101);
  const extraTrack=clone(EXERCISES[0]);extraTrack.tracks.unexpected={not:'notes'};
  const sanitized=validatePattern(extraTrack);
  assert.deepEqual(Object.keys(sanitized.tracks),['hihat','snare','kick']);
  assert.doesNotThrow(()=>renderBar(sanitized));
});
test('count-in has only four clicks, and click-only excludes all drums',()=>{
  const countIn=Array.from({length:16},(_,i)=>stepEvents(EXERCISES[0],i-16)).flat();
  assert.deepEqual(countIn.map(e=>e.instrument),Array(4).fill('click'));
  assert.equal(countIn[0].velocity,2);
  const onlyClick=Array.from({length:16},(_,i)=>stepEvents(EXERCISES[9],i,{drums:false})).flat();
  assert.equal(onlyClick.length,4);assert.ok(onlyClick.every(e=>e.instrument==='click'));
  assert.equal(stepDuration(120)*16,2);assert.equal(stepDuration(80)*16,3);
});

class FakeNode {
  gain={value:1,setValueAtTime(value){this.value=value;},exponentialRampToValueAtTime(){},setTargetAtTime(value){this.value=value;}};
  frequency={value:0};
  connect(){} disconnect(){this.disconnected=true;}
  start(time){this.startedAt=time;} stop(){}
}
class FakeContext {
  currentTime=0;state='running';destination=new FakeNode();sources=[];
  async resume(){};
  async decodeAudioData(buffer){assert.equal(new TextDecoder().decode(buffer.slice(0,4)),'RIFF');return {duration:1.85};}
  createGain(){return new FakeNode();} createDynamicsCompressor(){return new FakeNode();}
  createOscillator(){const node=new FakeNode();this.sources.push(node);return node;}
  createBufferSource(){const node=new FakeNode();this.sources.push(node);return node;}
}
test('muting and restoring metronome audio keeps the count-in and practice on the same clock',async()=>{
  const player=new DrumPlayer();
  player.context=new FakeContext();
  player.buffers={hihat:{},snare:{},kick:{}};
  player.bpm=120;
  player.drums=false;
  player.metronome=true;
  try {
    player.setMetronomeMuted(true);
    await player.start(EXERCISES[0],true);
    const click=player.trackGains.click.gain;
    assert.equal(click.value,0);
    assert.equal(player.events[0].step,-16);
    for(let tick=1;tick<=42;tick++){player.context.currentTime=tick*.05;player.schedule();}
    assert.equal(player.currentEvent().step,0);
    player.setVolume('click',.6);
    assert.equal(click.value,0);
    player.setMetronomeMuted(false);
    assert.equal(click.value,.6);
    assert.equal(player.running,true);
    assert.equal(player.startTime,.08);
  } finally {player.stop();}
});
test('replaying detected hits uses their timestamps and waits for the last sample',async()=>{
  const player=new DrumPlayer();
  player.context=new FakeContext();
  player.buffers={hihat:{},snare:{duration:.2},kick:{}};
  let ended=false;
  player.onend=()=>{ended=true;};
  try {
    await player.replayHits([{time:-.04,gain:.5},{time:.197,gain:.9},{time:.66,gain:.7}],.75);
    const sources=player.context.sources;
    assert.ok(sources.every(source=>source.buffer===player.buffers.snare));
    assert.deepEqual(sources.map(source=>+source.startedAt.toFixed(3)),[.08,.317,.78]);
    player.context.currentTime=.97;player.schedule();
    assert.equal(ended,false);
    player.context.currentTime=.99;player.schedule();
    assert.equal(ended,true);
  } finally {player.stop();}
});
test('audio loads real bundled WAVs and schedules an exact bar without timing drift',async()=>{
  globalThis.window={AudioContext:FakeContext};
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async path=>new Response(readFileSync(new URL('../'+String(path).replace('./',''),import.meta.url)));
  const player=new DrumPlayer();
  try {
    player.bpm=120;player.loop=false;player.metronome=false;
    let ended=false;player.onend=()=>ended=true;
    await player.start(EXERCISES[1],false);
    const context=player.context;
    for(let i=0;i<40;i++){context.currentTime=i*.05;player.schedule();}
    const kicks=context.sources.filter(source=>source.buffer===player.buffers.kick).map(s=>s.startedAt);
    const snares=context.sources.filter(source=>source.buffer===player.buffers.snare).map(s=>s.startedAt);
    assert.deepEqual(kicks.map(t=>+t.toFixed(6)),[.08,1.08]);assert.deepEqual(snares.map(t=>+t.toFixed(6)),[.58,1.58]);
    assert.equal(context.sources.filter(s=>s.buffer===player.buffers.hihat).length,8);
    player.setVolume('kick',.25);assert.equal(player.trackGains.kick.gain.value,.25);
    context.currentTime=2.1;player.schedule();assert.equal(ended,true);assert.equal(player.running,false);assert.equal(player.bus.disconnected,true);
  }finally{player.stop();globalThis.fetch=originalFetch;}
});
test('loop wraps exactly and live tempo changes use the audio clock',async()=>{
  const player=new DrumPlayer();player.context=new FakeContext();player.buffers={hihat:{},snare:{},kick:{}};
  player.bpm=120;player.metronome=false;
  try {
    await player.start(EXERCISES[0],false);
    for(let i=0;i<44;i++){player.context.currentTime=i*.05;player.schedule();}
    const kicks=player.context.sources.filter(s=>s.buffer===player.buffers.kick).map(s=>s.startedAt);
    assert.deepEqual(kicks,[.08,1.08,2.08]);
    const next=player.nextTime;
    player.bpm=60;player.context.currentTime=2.3;player.schedule();
    assert.ok(Math.abs(player.nextTime-next-.25)<1e-9);
    player.stop();assert.equal(player.events.length,0);assert.equal(player.running,false);
  }finally{player.stop();}
});
test('a delayed scheduler stops instead of playing a burst of overdue notes',async()=>{
  const player=new DrumPlayer();player.context=new FakeContext();player.buffers={hihat:{},snare:{},kick:{}};
  let interruptions=0;player.oninterrupt=()=>interruptions++;
  try {
    await player.start(EXERCISES[0],false);
    const before=player.context.sources.length;
    player.context.currentTime=1;player.schedule();
    assert.equal(player.context.sources.length,before);assert.equal(interruptions,1);assert.equal(player.running,false);
  }finally{player.stop();}
});
test('cancel and restart during loading never starts a canceled groove or loads samples twice',async()=>{
  const originalFetch=globalThis.fetch;
  const releases=[];let fetched=0;
  globalThis.fetch=path=>{fetched++;return new Promise(resolve=>releases.push(()=>resolve(new Response(readFileSync(new URL('../'+String(path).replace('./',''),import.meta.url))))));};
  const player=new DrumPlayer();player.context=new FakeContext();
  try {
    const canceled=player.start(EXERCISES[0],false);
    // Let resume finish and the shared sample request begin.
    await new Promise(resolve=>setImmediate(resolve));
    player.stop();
    const started=player.start(EXERCISES[9],false);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(fetched,3);
    releases.forEach(release=>release());
    assert.equal(await canceled,false);assert.equal(await started,true);
    assert.equal(player.pattern.id,EXERCISES[9].id);assert.equal(player.running,true);
  }finally{player.stop();globalThis.fetch=originalFetch;}
});
test('notation contains exactly the played notes, including custom accents in later bars',()=>{
  const custom=clone(EXERCISES[0]);custom.bars=2;
  custom.tracks={hihat:Array(32).fill(0),snare:Array(32).fill(0),kick:Array(32).fill(0)};
  custom.tracks.hihat[17]=2;custom.tracks.snare[20]=1;custom.tracks.kick[23]=2;
  for(const pattern of [...EXERCISES,...READING_II_CELLS,...READING_II_COMBINATIONS,custom]) {
    for(let bar=0;bar<pattern.bars;bar++) {
      const svg=renderBar(pattern,bar);
      const expected=Object.entries(pattern.tracks).flatMap(([track,steps])=>steps.flatMap((value,step)=>value&&Math.floor(step/16)===bar?[`${track}:${step}:${value===2}`]:[])).sort();
      const actual=[...svg.matchAll(/data-instrument="([^"]+)" data-step="(\d+)" data-accent="(true|false)"/g)].map(([,track,step,accent])=>`${track}:${step}:${accent}`).sort();
      assert.deepEqual(actual,expected);
      assert.match(svg,/aria-label="Bar/);assert.ok(!svg.includes(' & '));
    }
  }
  assert.match(renderBar(EXERCISES[4]),/data-flag-direction="up"[^>]+c12,-5 15,-12 8,-22/);
});
test('recorded snare notation fills available subdivisions without moving hits across pulses',()=>{
  const pattern={...EXERCISES[0],tracks:{
    snare:[0,1,0,1,0,1,0,0,...Array(8).fill(0)],
    kick:Array(16).fill(0),hihat:Array(16).fill(0),
  }};
  const written=renderBar(pattern,0,{voice:'snare'});
  const recorded=renderBar(pattern,0,{voice:'snare',transcribed:true});
  const attacks=svg=>[...svg.matchAll(/data-step="(\d+)"/g)].map(([,step])=>Number(step));
  assert.deepEqual(attacks(recorded),attacks(written));
  assert.deepEqual(attacks(recorded),[1,3,5]);
  assert.match(recorded,/M112,48H162" stroke-width="4"/,'joins the eighth on e to the sixteenth on a');
  assert.match(recorded,/M162,55H152" stroke-width="3"/,'the last sixteenth keeps its partial beam');
  assert.equal([...recorded.matchAll(/data-flag-direction/g)].length,1,'a lone offbeat eighth has one flag');
});
test('production output includes samples and their attribution and leaves out the reference sheet',()=>{
  for(const match of html.matchAll(/(?:src|href)="\.\/([^"#]+)"/g))assert.ok(existsSync(`dist/${match[1]}`),match[1]);
  for(const file of ['original-sheet.png','ejercicios-de-lectura-i.pdf']) {
    assert.ok(!html.includes(file),file);
    assert.ok(!existsSync(`dist/assets/${file}`),file);
  }
  assert.ok(existsSync('dist/assets/sounds/LICENSE'));
  for(const sound of ['kick','snare','hihat'])assert.ok(readFileSync(`dist/assets/sounds/${sound}.wav`).length>1000);
});
test('the PWA launches under the deployment subdirectory and caches the assets needed offline',()=>{
  const manifest=JSON.parse(readFileSync('dist/manifest.webmanifest','utf8'));
  const location=new URL('https://example.test/bata/manifest.webmanifest');
  const start=new URL(manifest.start_url,location);
  assert.equal(start.pathname,'/bata/');
  assert.equal(new URL(manifest.id??start.href,start.origin).pathname,'/bata/');
  assert.equal(new URL(manifest.scope,location).pathname,'/bata/');
  assert.equal(manifest.display,'standalone');
  const worker=readFileSync('dist/sw.js','utf8');
  const files=JSON.parse(worker.match(/^const FILES = (.+);$/m)[1]);
  const jsDirectory=new URL('.',entry).pathname.split('/').at(-2);
  assert.match(jsDirectory,/^js-[a-f0-9]{16}$/);
  assert.match(stylesheet,/^style-[a-f0-9]{16}\.css$/);
  assert.ok(!files.some(file=>file.startsWith('js/')),'legacy module URLs cannot serve a different build');
  const required=[
    'index.html',stylesheet,'manifest.webmanifest',
    ...['app','audio','i18n','model','notation','pad','pad-session','pad-staff','pad-timing','serial'].map(name=>`${jsDirectory}/${name}.js`),
    'assets/sounds/kick.wav','assets/sounds/snare.wav','assets/sounds/hihat.wav',
    ...manifest.icons.map(icon=>icon.src.replace(/^\.\//,'')),
  ];
  for(const path of required) {
    assert.ok(files.includes(path),path);
    assert.ok(existsSync(`dist/${path}`),path);
  }
});
