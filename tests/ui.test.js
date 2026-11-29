import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {html,load} from './built-app.js';

const {DrumPlayer}=await load('audio.js');
const {EXERCISES,clone}=await load('model.js');
const {renderBar}=await load('notation.js');
const {PadClock}=await load('serial.js');
const {en,es,getLocale,setLocale,t,plural,LocalizedError}=await load('i18n.js');

let run=0;
function setup() {
  const dom=new JSDOM(html,{url:'http://localhost:8000/',pretendToBeVisual:true});
  // Most tests exercise the English UI; the Spanish first-visit default has its own test.
  dom.window.localStorage.setItem('bata.locale.v1','en');
  for(const key of ['window','document','HTMLElement','HTMLInputElement','localStorage'])globalThis[key]=dom.window[key];
  globalThis.requestAnimationFrame=()=>0;
  globalThis.confirm=()=>true;
  dom.window.HTMLElement.prototype.scrollIntoView=()=>{};
  dom.window.HTMLAnchorElement.prototype.click=()=>{};
  // JSDOM models the open state but leaves the native modal methods unimplemented.
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'));};
  return {
    dom,
    byId:id=>dom.window.document.getElementById(id),
    change:id=>dom.window.document.getElementById(id).dispatchEvent(new dom.window.Event('change')),
    boot:()=>load(`app.js?test=${run++}`),
  };
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('opening Pad Arduino directly initializes the Spanish view, tempo slider and settings',async()=>{
  const {dom,byId,boot}=setup();
  try {
    dom.reconfigure({url:'http://localhost:8000/#pad'});
    localStorage.removeItem('bata.locale.v1');
    const fallback=document.createElement('span');
    fallback.dataset.i18n='pad.unknown';
    fallback.textContent='Original label';
    document.body.append(fallback);
    await boot();
    assert.equal(byId('library-screen').hidden,true);
    assert.equal(byId('pad-screen').hidden,false);
    assert.equal(byId('pad-link').getAttribute('aria-current'),'page');
    assert.equal(fallback.textContent,'Original label');
    assert.equal(byId('pad-title').textContent,'Práctica con pad');
    assert.equal(byId('pad-settings').textContent,'Calibración');
    assert.equal(byId('pad-feedback-title').textContent,'Precisión rítmica');
    assert.equal(byId('pad-metronome').checked,true);
    assert.equal(byId('pad-metronome').labels[0].textContent.trim(),'Metrónomo');
    assert.equal(byId('pattern-name').textContent,'Ejercicio A');
    byId('pad-bpm').value='112';
    byId('pad-bpm').dispatchEvent(new dom.window.Event('input'));
    assert.equal(byId('pad-bpm-value').textContent,'112 BPM');
    byId('pad-settings').click();
    assert.equal(byId('pad-settings-dialog').open,true);
    assert.equal(byId('pad-settings-heading').textContent,'Ajustes de calibración');
  }finally{dom.window.close();}
});

test('free mode writes on a blank sheet and follows only measures with hits',async()=>{
  const {dom,byId,change,boot}=setup();
  const {start,outputTime}=DrumPlayer.prototype;
  let audioTime=1,nextFrame;
  const scrolled=[];
  const currentBar=()=>byId('pad-free-score').querySelector('.pad-reading')?.dataset.bar;
  try {
    dom.reconfigure({url:'http://localhost:8000/#pad'});
    dom.window.HTMLElement.prototype.scrollIntoView=function(){scrolled.push(this.dataset.bar);};
    globalThis.requestAnimationFrame=callback=>{nextFrame=callback;};
    DrumPlayer.prototype.start=async function(pattern,countIn) {
      assert.equal(countIn,false);
      assert.equal(this.loop,true);
      assert.equal(this.drums,false);
      this.startTime=1;this.running=true;
      return true;
    };
    DrumPlayer.prototype.outputTime=()=>audioTime;
    await boot();
    byId('pad-pattern').value='free';change('pad-pattern');
    assert.equal(byId('pad-free-score').hidden,false);
    assert.equal(byId('pad-free-score').querySelectorAll('.pad-sheet-measure').length,6);
    assert.equal(byId('pad-free-score').querySelectorAll('svg [data-step], svg rect').length,0);
    assert.equal(byId('pad-view-switch').hidden,true);
    assert.equal(byId('pad-grading').hidden,true);
    byId('pad-bpm').value='120';change('pad-bpm');
    byId('pad-start').click();await settle();
    audioTime=5.1;nextFrame();
    assert.equal(currentBar(),'0','two silent cycles repeat the initial measure');
    assert.deepEqual(scrolled,['0']);
    audioTime=5.125;byId('pad-test').click();byId('pad-test').click();
    assert.equal(byId('pad-free-score').querySelector('[data-step="1"]').dataset.grade,undefined);
    assert.equal(byId('pad-free-score').querySelector('.pad-repeat').textContent,'×2');
    audioTime=7.1;nextFrame();
    assert.equal(byId('pad-position').textContent,'Recording hits');
    assert.equal(currentBar(),'1');
    audioTime=11.1;nextFrame();
    assert.equal(currentBar(),'1','an empty bar on a partially filled sheet repeats as well');
    byId('pad-test').click();
    assert.equal(byId('pad-free-score').querySelectorAll('[data-step]').length,2);
    audioTime=13.1;nextFrame();
    assert.equal(currentBar(),'2');
    assert.deepEqual(scrolled,['0','1','2']);
    assert.equal(byId('pad-free-stop').hidden,false);
    byId('pad-free-stop').click();
    assert.equal(byId('pad-results-dialog').open,false);
    assert.equal(currentBar(),undefined);
    assert.ok(byId('pad-free-score').querySelector('[data-bar="0"] [data-step="1"]'));
    byId('pad-pattern').value='reading-ii-cell-b';change('pad-pattern');
    assert.equal(byId('pad-free-score').hidden,true);
    assert.equal(byId('pad-grading').hidden,false);
    assert.equal(byId('pad-staff').hidden,false);
  }finally{
    DrumPlayer.prototype.start=start;
    DrumPlayer.prototype.outputTime=outputTime;
    dom.window.close();
  }
});

test('selected free bars save as an editable groove at the take tempo and the last pad mode survives reload',async()=>{
  const {dom,byId,change,boot}=setup();
  const {start,outputTime}=DrumPlayer.prototype;
  let audioTime=1,nextFrame;
  const measureButton=index=>byId('pad-free-score').querySelector(`[data-bar="${index}"] button`);
  try {
    dom.reconfigure({url:'http://localhost:8000/#pad'});
    globalThis.requestAnimationFrame=callback=>{nextFrame=callback;};
    DrumPlayer.prototype.start=async function(){this.startTime=1;this.running=true;return true;};
    DrumPlayer.prototype.outputTime=()=>audioTime;
    await boot();
    byId('pad-pattern').value='reading-ii-combination-2';change('pad-pattern');
    await boot();
    assert.equal(byId('pad-pattern').value,'reading-ii-combination-2');
    byId('pad-pattern').value='free';change('pad-pattern');
    byId('pad-bpm').value='120';change('pad-bpm');
    byId('pad-start').click();await settle();
    for(let bar=0;bar<4;bar++){
      audioTime=1+bar*2+(bar+1)*.125;
      nextFrame();byId('pad-test').click();
    }
    assert.equal(measureButton(0).hidden,true);
    byId('pad-free-stop').click();
    assert.equal(measureButton(4).hidden,true);
    assert.equal(byId('pad-free-save').disabled,true);
    for(const index of [2,0,3])measureButton(index).click();
    assert.equal(measureButton(2).getAttribute('aria-pressed'),'true');
    assert.equal(byId('pad-free-selection').textContent,'3 bars selected');
    byId('pad-bpm').value='95';change('pad-bpm');
    byId('pad-free-save').click();
    assert.equal(byId('pad-save-dialog').open,true);
    const submit=()=>byId('pad-save-form').dispatchEvent(new dom.window.Event('submit',{cancelable:true}));
    byId('pad-save-name').value='   ';submit();
    assert.equal(byId('pad-save-error').hidden,false);
    byId('pad-save-name').value='Three from the pad';submit();
    assert.equal(byId('pad-save-dialog').open,false);
    assert.equal(byId('pad-free-selection').textContent,'Groove saved in the Library.');
    const [pattern]=JSON.parse(localStorage.getItem('bata.grooves.v1')).patterns;
    assert.equal(pattern.bars,3);
    assert.equal(pattern.bpm,120);
    assert.deepEqual(pattern.tracks.snare.flatMap((note,i)=>note?[i]:[]),[1,19,36]);
    assert.ok(pattern.tracks.hihat.every(note=>note===0));
    assert.ok(pattern.tracks.kick.every(note=>note===0));
    await boot();
    assert.equal(byId('pad-pattern').value,'free');
    assert.equal(byId('pad-free-score').hidden,false);
    assert.equal(byId('custom-list').firstElementChild.textContent,'Three from the pad');
    dom.reconfigure({url:'http://localhost:8000/'});
    dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
    byId('custom-list').firstElementChild.click();
    assert.equal(document.querySelectorAll('.notation-bar').length,3);
    byId('edit').click();
    assert.equal(byId('bars').value,'3');
    assert.equal(document.querySelectorAll('#step-grid .grid-bar').length,3);
  }finally{
    DrumPlayer.prototype.start=start;
    DrumPlayer.prototype.outputTime=outputTime;
    dom.window.close();
  }
});

test('the pad screen reads split serial packets and shares a scored performance between both views',async()=>{
  const {dom,byId,change,boot}=setup();
  const {start,outputTime,replayHits}=DrumPlayer.prototype;
  let serial, opened, closed=false, audioTime=1, nextFrame, replay;
  const readable = new ReadableStream({start(controller){serial=controller;}});
  const bytes = new TextEncoder();
  Object.defineProperty(dom.window.navigator,'serial',{value:{
    requestPort:async()=>({
      readable,
      open:async options=>{opened=options;},
      close:async()=>{closed=true;},
    }),
  }});
  try {
    globalThis.requestAnimationFrame=callback=>{nextFrame=callback;};
    DrumPlayer.prototype.start=async function(pattern,countIn){
      assert.equal(pattern.id,'reading-ii-combination-3');
      assert.equal(pattern.bars,4);
      assert.equal(countIn,true);
      assert.equal(this.metronome,true);
      assert.equal(this.drums,false);
      this.startTime=1;
      this.running=true;
      return true;
    };
    DrumPlayer.prototype.outputTime=()=>audioTime;
    DrumPlayer.prototype.replayHits=async function(hits,duration){replay={hits,duration};this.running=true;return true;};
    await boot();
    byId('reading-ii-combinations').lastElementChild.click();
    dom.reconfigure({url:'http://localhost:8000/#pad'});
    dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
    assert.equal(byId('library-screen').hidden,true);
    assert.equal(byId('pad-link').getAttribute('aria-current'),'page');
    assert.equal(byId('pad-pattern').value,'reading-ii-combination-3');
    byId('pad-connect').click();await settle();
    assert.deepEqual(opened,{baudRate:115200});
    byId('pad-start').click();await settle();
    assert.equal(document.activeElement,byId('pad-display'));
    assert.match(byId('pad-position').textContent,/Count-in/);
    audioTime=4.015;
    serial.enqueue(bytes.encode('Piezo listo. Golpea el pad.\r\n1,7'));
    serial.enqueue(bytes.encode('91,1000\r\n'));
    await settle();
    assert.equal(byId('pad-onTime').textContent,'1');
    assert.equal(byId('pad-peak-value').textContent,'791');
    assert.equal(byId('pad-played-score').querySelector('[data-step="0"]').dataset.grade,'onTime');
    byId('pad-lane-view').click();
    assert.equal(byId('pad-staff').hidden,true);
    assert.equal(byId('pad-lane').querySelector('.pad-lane-hit').dataset.grade,'onTime');
    audioTime=4.1875;
    const space=new dom.window.KeyboardEvent('keydown',{code:'Space',bubbles:true});
    Object.defineProperty(space,'timeStamp',{value:performance.now()});
    byId('pad-display').dispatchEvent(space);
    assert.equal(byId('pad-extra').textContent,'1');
    audioTime=4.5025;byId('pad-test').click();
    audioTime=4.6;nextFrame();
    assert.equal(byId('pad-missed').textContent,'1');
    byId('language').value='es-AR';change('language');
    assert.equal(byId('pad-judgment').textContent,'Nota omitida');
    audioTime=4.81;byId('pad-test').click();
    audioTime=16.1;nextFrame();
    assert.match(byId('pad-position').textContent,/Tocaste 3 de \d+ notas/);
    assert.equal(byId('pad-results-dialog').open,true);
    assert.equal(byId('pad-result-early').textContent,'1');
    assert.equal(byId('pad-result-late').textContent,'1');
    assert.equal(byId('pad-results-bars').rows.length,4);
    const feedback=byId('pad-judgment').textContent;
    serial.enqueue(bytes.encode('1,810,13000\r\n'));
    await settle();
    assert.equal(byId('pad-judgment').textContent,feedback);
    byId('pad-results-replay').click();await settle();
    assert.equal(replay.duration,12);
    assert.equal(replay.hits.length,4,'includes the extra hit');
    assert.equal(replay.hits[0].gain,791/1023);
    assert.ok(Math.abs(replay.hits[2].time-.5025)<.003,'preserves the early timing');
    assert.match(byId('pad-results-replay').textContent,/Detener audio/);
    byId('pad-results-close').click();
    assert.match(byId('pad-results-replay').textContent,/Escuchar mis golpes/);
    byId('pad-test').click();
    assert.equal(byId('pad-judgment').textContent,feedback);
    assert.equal(byId('pad-extra').textContent,'1');
    byId('pad-staff-view').click();
    byId('pad-prev-bar').click();
    assert.equal(byId('pad-position').textContent,'Compás 3 / 4');
    byId('pad-results').click();
    assert.match(byId('pad-results-summary').textContent,/Tocaste 3 de \d+ notas/);
    byId('pad-results-close').click();
    byId('pad-connect').click();await settle();
    assert.equal(closed,true);
    assert.equal(readable.locked,false);
    dom.reconfigure({url:'http://localhost:8000/'});
    dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
    assert.equal(byId('pad-screen').hidden,true);
    assert.equal(byId('library-screen').hidden,false);
    assert.equal(byId('pattern-name').textContent,'Combinación 3');
  } finally {
    DrumPlayer.prototype.start=start;
    DrumPlayer.prototype.outputTime=outputTime;
    DrumPlayer.prototype.replayHits=replayHits;
    dom.window.close();
  }
});

test('calibration uses extra clicks until the player stops hitting and the tempo slider updates immediately',async()=>{
  const {dom,byId,change,boot}=setup();
  const {start,outputTime}=DrumPlayer.prototype;
  const originalClock=PadClock.prototype.time;
  let serial,audioTime=1,nextFrame,padPlayer;
  const readable=new ReadableStream({start(controller){serial=controller;}});
  const encoder=new TextEncoder();
  const send=step=>serial.enqueue(encoder.encode(`1,791,${1000+step*750}\n`));
  Object.defineProperty(dom.window.navigator,'serial',{value:{
    requestPort:async()=>({readable,open:async()=>{},close:async()=>{}}),
  }});
  try {
    PadClock.prototype.time=(_,received)=>received;
    globalThis.requestAnimationFrame=callback=>{nextFrame=callback;};
    DrumPlayer.prototype.start=async function(){padPlayer=this;this.startTime=1;this.running=true;return true;};
    DrumPlayer.prototype.outputTime=()=>audioTime;
    dom.reconfigure({url:'http://localhost:8000/#pad'});
    await boot();
    assert.equal(byId('pad-bpm').type,'range');
    byId('pad-bpm').value='160';
    byId('pad-bpm').dispatchEvent(new dom.window.Event('input'));
    assert.equal(byId('pad-bpm-value').textContent,'160 BPM');
    assert.equal(byId('pad-tempo-note').hidden,false);
    byId('pad-bpm').value='80';change('pad-bpm');
    byId('pad-settings').click();
    assert.equal(byId('pad-calibrate').disabled,true);
    byId('pad-settings-close').click();
    byId('pad-connect').click();await settle();
    byId('pad-bpm').value='240';change('pad-bpm');
    serial.enqueue(encoder.encode('BATA,10,'));
    await settle();
    serial.enqueue(encoder.encode('30\r\n1,743,1000\r\n'));
    await settle();
    assert.equal(byId('pad-tempo-note').hidden,true);
    assert.equal(byId('pad-peak-value').textContent,'743');
    byId('pad-bpm').value='80';change('pad-bpm');
    byId('pad-settings').click();
    byId('pad-correction').value='20';change('pad-correction');
    byId('pad-calibrate').click();await settle();
    assert.equal(padPlayer.loop,true,'the click track can play beyond the minimum');
    for(let beat=0;beat<8;beat++) {
      audioTime=4+beat*.75+.060;
      send(beat);await settle();
    }
    audioTime=10.5;nextFrame();
    assert.match(byId('pad-calibration-status').textContent,/8 \/ 8.*Keep playing/);
    assert.equal(byId('pad-use-calibration').hidden,true,'one missed click does not stop calibration');
    for(let beat=9;beat<18;beat++) {
      audioTime=4+beat*.75+.090;
      send(beat);await settle();nextFrame();
    }
    assert.match(byId('pad-calibration-status').textContent,/17 \/ 18.*Keep playing/);
    audioTime=18.51;nextFrame();
    assert.equal(padPlayer.running,true);
    audioTime=18.53;nextFrame();
    assert.equal(padPlayer.running,false);
    assert.match(byId('pad-calibration-status').textContent,/Suggested correction: \+90 ms.*17 \/ 18/);
    assert.equal(byId('pad-correction').value,'20','suggestions require applying');
    byId('pad-use-calibration').click();
    assert.equal(localStorage.getItem('bata.pad-correction.v1'),'90');
    byId('pad-settings-close').click();
    audioTime=1;
    byId('pad-start').click();await settle();
    audioTime=4.09;send(18);await settle();
    assert.equal(byId('pad-onTime').textContent,'1','the USB hit is corrected by 90 ms');
    audioTime=4.435;byId('pad-test').click();
    assert.equal(byId('pad-offTime').textContent,'1','keyboard hits keep their original timing');
    byId('pad-connect').click();await settle();
  } finally {
    DrumPlayer.prototype.start=start;
    DrumPlayer.prototype.outputTime=outputTime;
    PadClock.prototype.time=originalClock;
    dom.window.close();
  }
});

test('a first visit opens in Argentine Spanish with metronome and count-in off',async()=>{
  const {dom,byId,boot}=setup();
  try {
    dom.window.localStorage.removeItem('bata.locale.v1');
    await boot();
    assert.equal(dom.window.document.documentElement.lang,'es-AR');
    assert.equal(dom.window.document.title,'Bata · Práctica de batería');
    assert.equal(byId('language').value,'es-AR');
    assert.equal(byId('pattern-name').textContent,'Ejercicio A');
    assert.equal(byId('play').textContent,'▶ Reproducir');
    assert.equal(byId('metronome').checked,false);
    assert.equal(byId('count-in').checked,false);
    assert.equal(byId('loop').checked,true);
    assert.equal(localStorage.getItem('bata.locale.v1'),null,'the default is not persisted as a choice');
  }finally{setLocale('en',false);dom.window.close();}
});

test('Lectura II is in the exercise navigation and its grooves can be saved as copies',async()=>{
  const {dom,byId,change,boot}=setup();
  try {
    await boot();
    assert.deepEqual([...byId('reading-ii-cells').children].map(button=>button.textContent),['B','C','D']);
    assert.deepEqual([...byId('reading-ii-combinations').children].map(button=>button.textContent),['1','2','3']);
    byId('exercise-list').lastElementChild.click();
    byId('next').click();
    assert.equal(byId('pattern-name').textContent,'Cell B');
    assert.equal(byId('collection-label').textContent,'EJERCICIOS DE LECTURA II');
    assert.equal(byId('reading-ii-cells').firstElementChild.getAttribute('aria-pressed'),'true');
    byId('reading-ii-combinations').lastElementChild.click();
    byId('language').value='es-AR';change('language');
    assert.equal(byId('pattern-name').textContent,'Combinación 3');
    assert.match(byId('pattern-description').textContent,/B C D A/);
    assert.equal(document.querySelectorAll('.notation-bar').length,1);
    assert.equal(byId('edit').textContent,'Editar una copia');
    byId('edit').click();
    assert.equal(byId('resolution').value,'1');
    byId('save').click();
    assert.equal(byId('pattern-name').textContent,'Variación de Combinación 3');
    assert.equal(byId('custom-list').children.length,1);
    byId('previous').click();
    assert.equal(byId('pattern-name').textContent,'Combinación 3');
  }finally{dom.window.close();}
});

test('exercise navigation, multi-bar editing, storage, tempo, import, and deletion work together',async()=>{
  const {dom,byId,change,boot}=setup();
  try {
    await boot();
    assert.equal(byId('exercise-list').children.length,10);
    byId('exercise-list').children[9].click();assert.equal(byId('pattern-name').textContent,'Exercise J');
    byId('edit').click();assert.equal(byId('editor').hidden,false);
    assert.equal(document.querySelectorAll('.cell').length,24);
    byId('groove-name').value='My variation';
    const first=document.querySelector('.cell');
    first.click();assert.equal(first.dataset.value,'2');
    first.click();assert.equal(first.dataset.value,'0');
    first.click();assert.equal(first.dataset.value,'1');
    byId('resolution').value='1';change('resolution');
    assert.equal(document.querySelectorAll('.cell').length,48);
    // A sixteenth-note hit must remain visible when changing grid resolution.
    const offbeat=document.querySelector('.cell[data-step="1"]');offbeat.click();
    byId('resolution').value='2';change('resolution');assert.equal(byId('resolution').value,'1');
    byId('bars').value='4';change('bars');
    assert.equal(document.querySelectorAll('.cell').length,192);
    byId('save').click();assert.equal(byId('pattern-name').textContent,'My variation');
    assert.equal(byId('custom-list').children.length,1);
    const stored=JSON.parse(localStorage.getItem('bata.grooves.v1'));
    assert.equal(stored.patterns[0].bars,4);assert.equal(stored.patterns[0].tracks.kick.length,64);
    assert.equal(stored.patterns[0].tracks.hihat[1],1);
    byId('new-groove').click();byId('groove-name').value='Empty practice';byId('save').click();
    assert.equal(byId('custom-list').children.length,2);
    byId('bpm').value='999';change('bpm');assert.equal(byId('bpm').value,'240');
    byId('bpm').value='-3';change('bpm');assert.equal(byId('bpm').value,'30');
    const fileInput=byId('import-file');
    Object.defineProperty(fileInput,'files',{configurable:true,value:[{size:100,text:async()=>JSON.stringify(stored)}]});
    await fileInput.onchange();assert.equal(byId('custom-list').children.length,3);
    Object.defineProperty(fileInput,'files',{configurable:true,value:[{size:100,text:async()=>'{"version":1,"patterns":[{}]}'}]});
    await fileInput.onchange();assert.ok(byId('status').classList.contains('error'));
    assert.equal(byId('custom-list').children.length,3);
    byId('edit').click();byId('delete').click();assert.equal(byId('custom-list').children.length,2);
    const saved=localStorage.getItem('bata.grooves.v1');
    await boot();assert.equal(byId('custom-list').children.length,2);
    assert.equal(localStorage.getItem('bata.grooves.v1'),saved);
  }finally{dom.window.close();}
});

test('the displayed draft is what Play and Export use; editing cancels pending playback',async()=>{
  const {dom,byId,boot}=setup();
  const originalStart=DrumPlayer.prototype.start;
  const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;
  try {
    let played;
    // The audio scheduler itself is exercised in practice.test.js. This spy
    // checks which pattern the UI hands to it, without requiring an audio device.
    DrumPlayer.prototype.start=async function(pattern){played=pattern;this.running=true;return true;};
    await boot();
    byId('new-groove').click();byId('groove-name').value='Displayed draft';
    byId('groove-name').dispatchEvent(new dom.window.Event('input'));
    assert.equal(byId('pattern-name').textContent,'Displayed draft');
    assert.equal(byId('collection-label').textContent,'GROOVE DRAFT');
    byId('play').click();await settle();
    assert.ok(Object.values(played.tracks).every(notes=>notes.every(note=>note===0)),'plays empty draft, not Exercise A');
    byId('play').click();
    let exported;URL.createObjectURL=blob=>{exported=blob;return 'blob:test';};URL.revokeObjectURL=()=>{};
    byId('export').click();assert.equal(JSON.parse(await exported.text()).patterns[0].name,'Displayed draft');
    byId('close-editor').click();assert.equal(byId('pattern-name').textContent,'Exercise A');
    byId('new-groove').click();
    let finish;DrumPlayer.prototype.start=function(){return new Promise(resolve=>finish=resolve);};
    byId('play').click();assert.equal(byId('play').textContent,'■ Cancel');assert.equal(byId('play').disabled,false);
    document.querySelector('.cell').click();assert.equal(byId('play').textContent,'▶ Play');finish(false);
    await settle();assert.equal(byId('play').textContent,'▶ Play');
  }finally{
    DrumPlayer.prototype.start=originalStart;URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;
    dom.window.close();
  }
});

test('more than 100 saved grooves and empty collections survive a reload',async()=>{
  const {dom,byId,boot}=setup();
  try {
    const patterns=Array.from({length:101},(_,i)=>({...clone(EXERCISES[0]),id:`custom-${i}`,name:`Groove ${i}`}));
    localStorage.setItem('bata.grooves.v1',JSON.stringify({version:1,patterns}));
    await boot();assert.equal(byId('custom-list').children.length,101);
    byId('custom-list').lastElementChild.click();assert.equal(byId('pattern-name').textContent,'Groove 100');
    localStorage.setItem('bata.grooves.v1','{"version":1,"patterns":[]}');
    await boot();assert.equal(byId('custom-list').children.length,0);assert.equal(byId('empty-custom').hidden,false);
    localStorage.setItem('bata.grooves.v1','{"version":2,"patterns":[]}');
    await boot();assert.ok(byId('status').classList.contains('error'));
  }finally{dom.window.close();}
});

test('generated notation is valid SVG XML for every supplied exercise',()=>{
  const {dom}=setup();
  try {
    for(const pattern of EXERCISES) {
      // Read the same renderer used by the production page, without injecting
      // it through the more forgiving HTML parser.
      const parsed=new dom.window.DOMParser().parseFromString(renderBar(pattern),'image/svg+xml');
      assert.equal(parsed.querySelector('parsererror'),null,pattern.name);
    }
  }finally{dom.window.close();}
});

test('both dictionaries have the same keys and interpolation parameters',()=>{
  assert.deepEqual(Object.keys(es).sort(),Object.keys(en).sort());
  for(const key of Object.keys(en)) {
    const parameters=text=>[...text.matchAll(/\{(\w+)\}/g)].map(match=>match[1]).sort();
    assert.deepEqual(parameters(es[key]),parameters(en[key]),key);
  }
  for(const [,key] of html.matchAll(/data-i18n(?:-aria|-placeholder|-alt)?="([^"]+)"/g)) {
    assert.ok(Object.hasOwn(en,key),`Missing translation for ${key}`);
  }
});

test('switching language preserves drafts, updates validation and accessibility, and persists the choice',async()=>{
  const {dom,byId,change,boot}=setup();
  try {
    await boot();
    byId('language').value='es-AR';change('language');
    assert.equal(document.documentElement.lang,'es-AR');assert.equal(document.title,'Bata · Práctica de batería');
    assert.equal(byId('pattern-name').textContent,'Ejercicio A');
    assert.match(byId('pattern-description').textContent,/negras.*Bombo/);
    assert.equal(byId('play').textContent,'▶ Reproducir');
    assert.match(document.querySelector('.notation-bar svg').getAttribute('aria-label'),/^Compás 1.*Tambor.*Bombo/);
    byId('new-groove').click();byId('groove-name').value='Mi práctica';
    document.querySelector('.cell').click();
    byId('groove-name').value='';byId('save').click();
    assert.match(byId('status').textContent,/Poné un nombre/);
    byId('language').value='en';change('language');
    assert.equal(byId('editor').hidden,false);assert.equal(document.querySelector('.cell').dataset.value,'1');
    assert.match(byId('status').textContent,/Give each groove a name/);
    assert.match(document.querySelector('.cell').getAttribute('aria-label'),/bar 1, beat 1: hit/);
    byId('groove-name').value='Mi práctica';byId('save').click();
    byId('language').value='es-AR';change('language');
    assert.equal(byId('pattern-name').textContent,'Mi práctica','custom names are never translated');
    assert.equal(localStorage.getItem('bata.locale.v1'),'es-AR');
    await boot();assert.equal(getLocale(),'es-AR');assert.equal(byId('language').value,'es-AR');
    assert.equal(byId('pattern-name').textContent,'Ejercicio A');
    assert.equal(t(plural('pattern.bars.one','pattern.bars.other',1),{count:1}),'1 compás · se repite');
    assert.equal(t(plural('pattern.bars.one','pattern.bars.other',2),{count:2}),'2 compases · se repiten');
    const error=new LocalizedError('error.steps',{sound:'kick',count:16});
    assert.match(error.message,/Bombo necesita 16 pasos/);
    assert.match(byId('glossary-terms').textContent,/Snare drumTambor \/ redoblante/);
  }finally{setLocale('en',false);dom.window.close();}
});
