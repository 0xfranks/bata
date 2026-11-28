// Optional real-browser QA. Start the static server and a dedicated Firefox
// WebDriver BiDi instance first; see README.md. No browser driver package needed.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

const url=process.env.BATA_URL??'http://127.0.0.1:8000/';
const socket=new WebSocket(process.env.BATA_BIDI_URL??'ws://127.0.0.1:9222/session');
const pending=new Map(), errors=[];
let sequence=0,context,session=false;
socket.addEventListener('message',event=>{
  const response=JSON.parse(String(event.data));
  if(response.method==='log.entryAdded'&&response.params.level==='error')errors.push(response.params);
  const request=pending.get(response.id);
  if(request){clearTimeout(request.timeout);pending.delete(response.id);response.type==='error'?request.reject(new Error(JSON.stringify(response))):request.resolve(response.result);}
});
await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
function call(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timeout=setTimeout(()=>{pending.delete(id);reject(new Error(`Timed out: ${method}`));},15000);
    pending.set(id,{resolve,reject,timeout});socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression) {
  const result=await call('script.evaluate',{expression:`(async()=>JSON.stringify(await (${expression})))()`,target:{context},awaitPromise:true});
  if(result.type==='exception')throw new Error(JSON.stringify(result));
  return 'value' in result.result?JSON.parse(result.result.value):null;
}
const resize=(width,height=1000)=>call('browsingContext.setViewport',{context,viewport:{width,height}});
const pause=ms=>evaluate(`(async()=>{await new Promise(r=>setTimeout(r,${ms}));return true;})()`);
const change=(id,value,property='value')=>evaluate(`(()=>{const el=document.getElementById(${JSON.stringify(id)});el[${JSON.stringify(property)}]=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
async function reloadAtTop() {
  await evaluate(`(()=>{history.scrollRestoration='manual';window.scrollTo(0,0);})()`);
  await call('browsingContext.reload',{context,wait:'complete'});
}
async function click(selector) {
  const point=await evaluate(`(async()=>{
    const el=document.querySelector(${JSON.stringify(selector)});
    el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const r=el.getBoundingClientRect();
    return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  })()`);
  assert.ok(point.x>=0&&point.y>=0,`Click target ${selector} is outside the viewport at ${point.x},${point.y}`);
  await call('input.performActions',{context,actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',...point},{type:'pointerDown',button:0},{type:'pointerUp',button:0}]}]});
}
async function screenshot(name) {
  const result=await call('browsingContext.captureScreenshot',{context,origin:'viewport',format:{type:'image/png'}});
  await writeFile(`test-results/browser/${name}.png`,Buffer.from(result.data,'base64'));
}
try {
  await call('session.new',{capabilities:{}});session=true;
  await call('session.subscribe',{events:['log.entryAdded']});
  context=(await call('browsingContext.create',{type:'tab'})).context;
  await call('browsingContext.activate',{context});
  await call('browsingContext.navigate',{context,url:new URL('#pad',url).href,wait:'complete'});
  // Simulate a hard reload when this dedicated profile still has a legacy build.
  const modulePath=()=>evaluate(`new URL(document.querySelector('script[type="module"]').src).pathname`);
  const builtPage=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const entry=builtPage.match(/<script type="module" src="\.\/([^"]+)"/)[1];
  if (!(await modulePath()).endsWith(`/${entry}`)) {
    await call('browsingContext.reload',{context,ignoreCache:true,wait:'complete'});
  }
  assert.ok((await modulePath()).endsWith(`/${entry}`));
  // Only use this check with the dedicated test profile described in the README.
  const originalStorage=await evaluate(`Object.fromEntries(['bata.grooves.v1','bata.locale.v1','bata.pad-mode.v1'].map(key=>[key,localStorage.getItem(key)]))`);
  await change('language','es-AR');
  await change('pad-pattern','reading-ii-cell-b');
  assert.ok(await evaluate(`!document.getElementById('pad-screen').hidden && document.getElementById('library-screen').hidden`));
  assert.equal(await evaluate(`document.getElementById('pad-settings').textContent`),'Calibración');
  assert.equal(await evaluate(`document.getElementById('pad-feedback-title').textContent`),'Precisión rítmica');
  await evaluate(`(()=>{
    const tempo=document.getElementById('pad-bpm');
    tempo.value='115';
    tempo.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  })()`);
  assert.equal(await evaluate(`document.getElementById('pad-bpm-value').textContent`),'115 BPM');
  await click('#pad-settings');
  assert.equal(await evaluate(`document.getElementById('pad-settings-dialog').open`),true);
  await click('#pad-settings-close');
  await click('#library-link');await pause(100);
  await mkdir('test-results/browser',{recursive:true});
  const results={layouts:[]};
  try {
    for(const locale of ['en','es-AR']) {
      await change('language',locale);
      for(const width of [320,375,768,1280]) {
        await resize(width);
        const layout=await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,locale:document.documentElement.lang})`);
        assert.equal(layout.locale,locale);assert.ok(layout.scroll<=width,JSON.stringify(layout));results.layouts.push(layout);
        if(width===375||width===1280){await evaluate('window.scrollTo(0,0)');await screenshot(`${locale}-${width}`);}
      }
    }
    await resize(1280);
    await evaluate(`(async()=>{
      const {DrumPlayer}=await import(new URL('audio.js',document.querySelector('script[type="module"]').src));window.qaEvents=[];
      const hit=DrumPlayer.prototype.hit;
      DrumPlayer.prototype.hit=function(name,velocity,time){qaEvents.push({name,velocity,time});return hit.call(this,name,velocity,time);};
      const start=DrumPlayer.prototype.start;
      DrumPlayer.prototype.start=async function(...args){window.qaPlayer=this;const result=await start.apply(this,args);if(result){const analyser=this.context.createAnalyser(),silence=this.context.createGain();silence.gain.value=0;this.bus.connect(analyser);analyser.connect(silence);silence.connect(this.context.destination);window.qaAnalyser=analyser;}return result;};
      return true;
    })()`);
    await change('count-in',false,'checked');await change('metronome',false,'checked');await change('loop',true,'checked');await change('bpm','120');
    await click('#play');
    results.audio=await evaluate(`(async()=>{let peak=0;for(let i=0;i<150;i++){await new Promise(r=>setTimeout(r,10));if(window.qaAnalyser){const data=new Float32Array(qaAnalyser.fftSize);qaAnalyser.getFloatTimeDomainData(data);for(const value of data)peak=Math.max(peak,Math.abs(value));}}return {peak,state:qaPlayer.context.state,running:qaPlayer.running,samples:Object.keys(qaPlayer.buffers||{})};})()`);
    assert.equal(results.audio.state,'running');assert.ok(results.audio.running&&results.audio.peak>.001,JSON.stringify(results.audio));
    assert.deepEqual(results.audio.samples.sort(),['hihat','kick','snare']);
    await change('language','en');assert.equal(await evaluate('qaPlayer.running'),true);
    await change('bpm','240');await pause(1200);
    const hats=await evaluate(`qaEvents.filter(e=>e.name==='hihat').map(e=>e.time)`);
    assert.ok(Math.abs(hats.at(-1)-hats.at(-2)-.25)<.001);
    const cutoff=await evaluate('qaPlayer.context.currentTime+.15');await change('click-only',true,'checked');await pause(900);
    const clicks=await evaluate(`qaEvents.filter(e=>e.time>${cutoff})`);
    assert.ok(clicks.length>=2&&clicks.every(e=>e.name==='click'));
    await click('#play');await evaluate('window.qaEvents=[]');
    await change('count-in',true,'checked');await change('click-only',false,'checked');await change('loop',false,'checked');
    await click('#play');await pause(2400);
    assert.equal(await evaluate('qaPlayer.running'),false);
    assert.equal(await evaluate(`qaEvents.filter(e=>e.name==='click').length`),4);
    assert.equal(await evaluate(`qaEvents.filter(e=>e.name==='hihat').length`),4);
    await resize(375);await change('language','es-AR');await click('#new-groove');
    await change('groove-name','Práctica de prueba');await change('resolution','1');await change('bars','2');
    await click('.grid-bar:nth-child(2) .grid-row:last-child .cell[data-step="31"]');await click('#save');
    await reloadAtTop();
    assert.equal(await evaluate('document.documentElement.lang'),'es-AR');
    await click('#custom-list button:last-child');await click('#edit');
    assert.equal(await evaluate('document.querySelectorAll(".cell").length'),96);
    results.editor=await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,grid:document.querySelector('.grid-bar').scrollWidth,visibleGrid:document.querySelector('.grid-bar').clientWidth})`);
    assert.ok(results.editor.scroll<=375&&results.editor.grid>results.editor.visibleGrid,JSON.stringify(results.editor));
    await evaluate(`document.getElementById('editor').scrollIntoView({block:'start'})`);await screenshot('es-AR-editor');
    await change('language','en');assert.equal(await evaluate('document.getElementById("groove-name").value'),'Práctica de prueba');
    await click('#pad-link');await pause(100);
    assert.equal(await evaluate('location.hash'),'#pad');
    for(const width of [320,375,768,1280]) {
      await resize(width);
      for(const view of ['staff','lane']) {
        await click(`#pad-${view}-view`);
        const layout=await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,visible:!document.getElementById('pad-${view}').hidden})`);
        assert.ok(layout.visible&&layout.scroll<=width,JSON.stringify(layout));
        if(width===375||width===1280){await evaluate('window.scrollTo(0,0)');await pause(150);await screenshot(`pad-${view}-${width}`);}
      }
    }
    await evaluate(`(async()=>{
      const {DrumPlayer}=await import(new URL('audio.js',document.querySelector('script[type="module"]').src));
      const start=DrumPlayer.prototype.start;
      DrumPlayer.prototype.start=function(...args){window.qaPlayer=this;return start.apply(this,args);};
      return true;
    })()`);
    await evaluate(`(()=>{
      const readable=new ReadableStream({start(controller){window.qaSerial=controller;}});
      Object.defineProperty(navigator,'serial',{value:{
        requestPort:async()=>({readable,open:async()=>{},close:async()=>{}}),
      }});
      return true;
    })()`);
    await change('language','en');await click('#pad-connect');
    await change('pad-bpm','120');
    await click('#pad-metronome');
    await click('#pad-start');
    results.pad=await evaluate(`(async()=>{
      const start=performance.now();
      while(performance.now()-start<4500) {
        if(window.qaPlayer?.running && qaPlayer.outputTime()>=qaPlayer.startTime+2) {
          document.getElementById('pad-test').click();
          return {
            matched:document.getElementById('pad-onTime').textContent,
            rendered:document.querySelector('.pad-lane-hit')?.dataset.grade,
            clickGain:qaPlayer.trackGains.click.gain.value,
          };
        }
        await new Promise(resolve=>setTimeout(resolve,4));
      }
      return {position:document.getElementById('pad-position').textContent};
    })()`);
    assert.deepEqual(results.pad,{matched:'1',rendered:'onTime',clickGain:0});
    const padStart=await evaluate('qaPlayer.startTime');
    await click('#pad-metronome');
    assert.ok(await evaluate('qaPlayer.trackGains.click.gain.value > 0'));
    assert.equal(await evaluate('qaPlayer.startTime'),padStart);
    await click('#pad-staff-view');
    assert.equal(await evaluate(`document.querySelector('#pad-played-score [data-step="0"]')?.dataset.grade`),'onTime');
    await pause(8250);
    assert.equal(await evaluate(`document.getElementById('pad-results-dialog').open`),true);
    assert.match(await evaluate(`document.getElementById('pad-results-summary').textContent`),/^1 of \d+ notes hit$/);
    await resize(375);await screenshot('pad-results-375');
    await click('#pad-results-replay');
    await pause(150);
    const replay=await evaluate(`({running:qaPlayer.running, hiddenError:document.getElementById('pad-replay-error').hidden})`);
    assert.deepEqual(replay,{running:true,hiddenError:true});
    await click('#pad-results-close');await pause(100);
    assert.equal(await evaluate('qaPlayer.running'),false);
    await click('#pad-settings');
    assert.equal(await evaluate(`document.getElementById('pad-settings-dialog').open`),true);
    await screenshot('pad-settings-375');
    await click('#pad-settings-close');
    await change('language','es-AR');
    for(const width of [320,349,375]) {
      await resize(width,780);
      await evaluate('window.scrollTo(0,0)');
      const layout=await evaluate(`(()=>{
        const rect=id=>document.getElementById(id).getBoundingClientRect();
        const tops=['pad-start','pad-settings','pad-results'].map(id=>rect(id).top);
        return {width:innerWidth,scroll:document.documentElement.scrollWidth,
          scoreTop:rect('pad-display').top, actionSpread:Math.max(...tops)-Math.min(...tops),
          connected:document.getElementById('pad-connection').classList.contains('is-connected')};
      })()`);
      assert.ok(layout.connected&&layout.scroll<=width&&layout.scoreTop<385&&layout.actionSpread<1,JSON.stringify(layout));
      if(width===349)await screenshot('pad-connected-es-AR-349');
    }
    const headerPositions=()=>evaluate(`['.brand','.screen-nav','#language'].map(selector=>{
      const {x,y}=document.querySelector(selector).getBoundingClientRect();
      return [x,y];
    })`);
    for(const width of [320,375,768,1280]) {
      await resize(width,780);
      const padHeader=await headerPositions();
      await click('#library-link');await pause(60);
      assert.deepEqual(await headerPositions(),padHeader,`header at ${width}px`);
      await click('#pad-link');await pause(60);
    }
    await resize(375,780);
    await change('pad-pattern','free');
    assert.equal(await evaluate(`document.getElementById('pad-free-score').hidden`),false);
    assert.equal(await evaluate(`document.querySelectorAll('#pad-free-score [data-step]').length`),0);
    await evaluate('window.scrollTo(0,0)');
    await screenshot('pad-free-blank-375');
    await resize(375,580);
    await change('pad-bpm','240');
    await click('#pad-start');
    results.free=await evaluate(`(async()=>{
      const wait=async time=>{
        while (!qaPlayer.running || qaPlayer.outputTime()<qaPlayer.startTime+time)
          await new Promise(resolve=>setTimeout(resolve,20));
      };
      const active=()=>document.querySelector('#pad-free-score .pad-reading')?.dataset.bar;
      const send=()=>qaSerial.enqueue(new TextEncoder().encode('1,725,'+Math.round(performance.now())+'\\n'));
      await wait(.3);
      const top=scrollY;
      send();
      await wait(1.3);
      const firstBlank=active();
      await wait(2.3);
      const repeated=active();
      for(let cycle=2;cycle<=7;cycle++) {
        await wait(cycle+.3);
        send();
      }
      await wait(8.25);
      return {firstBlank,repeated,previous:document.querySelectorAll('#pad-free-score [data-step]').length,
        current:active(),scrolled:scrollY>top,stopTop:document.getElementById('pad-free-stop').getBoundingClientRect().top};
    })()`);
    await screenshot('pad-free-following-375');
    const {stopTop,...written}=results.free;
    assert.deepEqual(written,{firstBlank:'1',repeated:'1',previous:7,current:'7',scrolled:true});
    assert.ok(stopTop>=0&&stopTop<64,JSON.stringify(results.free));
    await click('#pad-free-stop');
    assert.equal(await evaluate(`document.getElementById('pad-results-dialog').open`),false);
    await resize(1280,780);
    await evaluate('window.scrollTo(0,0)');
    assert.ok(await evaluate(`(()=>{
      const [first,second]=[...document.getElementById('pad-free-score').children].map(el=>el.getBoundingClientRect());
      return Math.abs(first.right-second.left)<1&&Math.abs(first.top-second.top)<1;
    })()`));
    await screenshot('pad-free-es-AR-1280');
    await resize(375,780);
    await evaluate('window.scrollTo(0,0)');
    for(const bar of [2,0,3])await click(`#pad-free-score [data-bar="${bar}"] .pad-select-measure`);
    assert.equal(await evaluate(`document.getElementById('pad-free-selection').textContent`),'3 compases seleccionados');
    await screenshot('pad-free-selection-es-AR-375');
    await click('#pad-free-save');
    await change('pad-save-name','Tres compases del pad');
    await click('#pad-save-form [type="submit"]');
    assert.equal(await evaluate(`document.getElementById('pad-save-dialog').open`),false);
    await click('#pad-connect');
    await reloadAtTop();
    assert.equal(await evaluate(`document.getElementById('pad-pattern').value`),'free');
    await click('#library-link');await pause(60);
    await click('#custom-list button:last-child');
    assert.equal(await evaluate(`document.getElementById('pattern-name').textContent`),'Tres compases del pad');
    assert.equal(await evaluate(`document.querySelectorAll('.notation-bar').length`),3);
    await click('#reading-ii-cells button:first-child');
    assert.equal(await evaluate(`document.querySelectorAll('.notation-bar').length`),1);
    assert.deepEqual(errors,[]);results.errors=errors;
    await writeFile('test-results/browser/results.json',JSON.stringify(results,null,2));
    console.log('PASS: responsive layouts, real Web Audio signal, custom editor, pad scoring, results, and hit playback.');
    console.log('Screenshots and results: test-results/browser/');
  } finally {
    await evaluate(`(()=>{for(const [key,value] of Object.entries(${JSON.stringify(originalStorage)})){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}return true;})()`);
    await call('browsingContext.close',{context});
  }
} finally {
  if(session)await call('session.end');socket.close();
}
