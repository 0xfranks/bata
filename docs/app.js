/* Bata — carta. Cuatro vistas sobre una sola partitura. */
import { systemSVG, emptyBar } from './notation.js?v=12';
import { piezas, groovePropio, guardarGroove, borrarGroove } from './data.js?v=12';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/* --- estado ------------------------------------------------------------- */
const S = {
  vista: 'partitura',
  pieza: groovePropio(),
  bpm: 92,
  loop: true,
  playing: false,
  hits: [],          // {g, ms, inst, at}
  toma: null,        // resultado de la última toma
  edit: groovePropio().bars.map((b) => structuredClone(b)),
  activa: null,      // celda en edición {bar, inst, step}
};

/* --- audio -------------------------------------------------------------- */
let ctx = null;
const buf = {};
let startAt = 0, lastStep = -1, timer = null, raf = null;

function asegurarAudio() {
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    for (const n of ['hihat', 'snare', 'kick']) {
      fetch(`./sounds/${n}.wav`)
        .then((r) => r.arrayBuffer())
        .then((b) => ctx.decodeAudioData(b))
        .then((d) => { buf[n] = d; })
        .catch(() => { buf[n] = null; });
    }
  }
  try { if (ctx.state === 'suspended') ctx.resume(); } catch { /* seguimos sin audio */ }
  return ctx;
}

function blip(when, freq = 1200, dur = 0.03, gain = 0.25) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(gain, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + dur);
  o.connect(g).connect(ctx.destination);
  o.start(when); o.stop(when + dur);
}

function sound(inst, when) {
  const b = buf[inst];
  if (!b) { blip(when, inst === 'kick' ? 160 : inst === 'snare' ? 420 : 900, 0.04, 0.3); return; }
  const src = ctx.createBufferSource();
  src.buffer = b;
  const g = ctx.createGain();
  g.gain.value = inst === 'hihat' ? 0.35 : 0.8;
  src.connect(g).connect(ctx.destination);
  src.start(when);
}

/* --- partitura ---------------------------------------------------------- */
function barsDe(vista) {
  const base = S.vista === 'editar' ? S.edit : S.pieza.bars;
  const total = vista === 'partitura' ? 16 : vista === 'tocar' ? 4 : base.length * 2;
  const out = [];
  for (let i = 0; i < total; i++) out.push(base[i % base.length]);
  return out;
}

const stepX = (s, first) => {
  const left = first ? 30 : 0;
  return left + (s + 0.5) * ((390 - left) / 2 / 16);
};

function pintarPartitura(host, bars, opts = {}) {
  host.innerHTML = '';
  const systems = [];
  for (let i = 0; i < bars.length; i += 2) systems.push(bars.slice(i, i + 2));
  systems.forEach((sist, si) => {
    const first = si === 0;
    const wrap = el('div', 'sys');
    wrap.dataset.sys = si;
    const svg = systemSVG(sist, { first, playhead: null });
    wrap.innerHTML = `<div class="marks"></div>${svg}`;
    wrap.dataset.first = first ? '1' : '0';
    host.appendChild(wrap);
    if (!first) wrap.querySelector('svg').style.marginLeft = '0';
  });
  if (opts.marcas) opts.marcas.forEach((m) => ponerMarca(m));
  if (opts.perdidas) opts.perdidas.forEach((g) => ponerPerdida(g));
}

const sistemaDe = (g) => Math.floor(g / 32);   // 2 compases = 32 pasos por sistema

function ponerMarca(m) {
  const sys = sistemaDe(m.g);
  const wrap = document.querySelector(`.sys[data-sys="${sys}"]`);
  if (!wrap) return;
  const first = wrap.dataset.first === '1';
  const s = (m.g % 32);
  const x = stepX(s, first) / 390 * 100;
  const t = el('span', 'mark');
  t.style.left = `${x}%`;
  if (m.label) t.dataset.label = m.label;
  wrap.querySelector('.marks').appendChild(t);
}

function ponerPerdida(g) {
  const sys = sistemaDe(Math.floor(g / 16));
  const wrap = document.querySelector(`.sys[data-sys="${sys}"]`);
  if (!wrap) return;
  const first = wrap.dataset.first === '1';
  const x = stepX(g % 32, first) / 390 * 100;
  const c = el('span', 'ring');
  c.style.left = `${x}%`;
  wrap.querySelector('.marks').appendChild(c);
}

function moverCursor(g) {
  document.querySelectorAll('.sys .cursor').forEach((c) => c.remove());
  if (g < 0) return;
  const sys = sistemaDe(Math.floor(g / 16));
  const wrap = document.querySelector(`.sys[data-sys="${sys}"]`);
  if (!wrap) return;
  const first = wrap.dataset.first === '1';
  const c = el('div', 'cursor');
  c.style.left = `${stepX(g % 32, first) / 390 * 100}%`;
  wrap.appendChild(c);
  const r = wrap.getBoundingClientRect();
  const host = $('#score');
  const hr = host.getBoundingClientRect();
  if (r.top < hr.top + 40 || r.bottom > hr.bottom - 40) {
    host.scrollTo({ top: wrap.offsetTop - 60, behavior: 'smooth' });
  }
}

/* --- reproducción ------------------------------------------------------- */
const totalPasos = () => barsDe(S.vista).length * 16;

function programa() {
  const bars = barsDe(S.vista);
  const notas = [];   // {g, inst}
  bars.forEach((b, bi) => {
    for (const inst of ['hat', 'snare', 'kick']) {
      b[inst].forEach((on, st) => { if (on) notas.push({ g: bi * 16 + st, inst }); });
    }
  });
  notas.sort((x, y) => x.g - y.g);
  return notas;
}

function tocar() {
  S.hits = [];
  S.playing = true;
  S.toma = null;
  const a = asegurarAudio();
  if (!a) { S.playing = false; pintarTransporte(); return; }
  pintarTransporte();
  startAt = a.currentTime + 0.12;
  lastStep = -1;
  const dur = 60 / S.bpm / 4;
  const notas = programa();
  const fin = totalPasos();

  const schedule = () => {
    const ahora = ctx.currentTime;
    const hasta = ahora + 0.15;
    while (lastStep < fin - 1) {
      const paso = lastStep + 1;
      const when = startAt + paso * dur;
      if (when > hasta) break;
      for (const n of notas) if (n.g === paso) sound(n.inst, when);
      if (paso % 4 === 0) blip(when, 1800, 0.02, 0.12);
      lastStep = paso;
    }
    if (lastStep >= fin - 1) {
      const sobra = startAt + fin * dur + 0.35;
      if (ctx.currentTime > sobra) terminar();
    }
  };

  const ui = () => {
    const paso = Math.floor((ctx.currentTime - startAt) / dur);
    moverCursor(paso >= 0 && paso < fin ? paso : -1);
    if (S.playing) raf = requestAnimationFrame(ui);
  };
  const seguro = () => { try { schedule(); } catch { /* si el audio falla, el watchdog cierra la toma */ } };
  timer = setInterval(seguro, 25);
  seguro();
  clearTimeout(window.__fin);
  window.__fin = setTimeout(terminar, fin * dur * 1000 + 400);
  ui();
  pintarTransporte();
}

function terminar() {
  clearInterval(timer); cancelAnimationFrame(raf); clearTimeout(window.__fin);
  S.playing = false;
  moverCursor(-1);
  pintarTransporte();
  if (S.vista === 'tocar') cerrarToma();
  if (S.vista === 'partitura' && S.loop) tocar();
}

/* --- tocar encima ------------------------------------------------------- */
function golpear(inst) {
  if (!S.playing || !ctx) return;
  const dur = 60 / S.bpm / 4;
  const t = ctx.currentTime - startAt;
  const g = Math.round(t / dur);
  if (g < 0 || g >= totalPasos()) return;
  const esperado = g * dur;
  const ms = Math.round((t - esperado) * 1000);
  S.hits.push({ g, ms, inst, at: t });
  ponerMarca({ g });
  pintarJuicio(ms);
}

function pintarJuicio(ms) {
  const j = $('#juicio');
  if (!j) return;
  const abs = Math.abs(ms);
  const palabra = abs <= 35 ? 'En tiempo' : ms < 0 ? 'Adelantado' : 'Atrasado';
  const signo = ms > 0 ? '+' : ms < 0 ? '−' : '';
  j.innerHTML = `<b>${palabra}</b><span>${signo}${Math.abs(ms)} ms</span>`;
}

function cerrarToma() {
  const dur = 60 / S.bpm / 4;
  const notas = programa();
  const usados = new Set();
  const filas = [];
  let enTiempo = 0, adelantado = 0, atrasado = 0, perdido = 0, extra = 0;
  const errores = [];
  const porCompas = new Map();

  for (const n of notas) {
    const cerca = S.hits
      .map((h, i) => ({ ...h, i }))
      .filter((h) => !usados.has(h.i))
      .sort((a, b) => Math.abs(a.g - n.g) - Math.abs(b.g - n.g))[0];
    const bar = Math.floor(n.g / 16);
    const acc = porCompas.get(bar) || { ok: 0, mal: 0, ms: [] };
    if (cerca && Math.abs(cerca.ms) <= 120) {
      usados.add(cerca.i);
      if (Math.abs(cerca.ms) <= 35) { enTiempo++; acc.ok++; }
      else if (cerca.ms < 0) { adelantado++; acc.mal++; }
      else { atrasado++; acc.mal++; }
      acc.ms.push(cerca.ms);
      errores.push(cerca.ms);
    } else {
      perdido++; acc.mal++;
    }
    porCompas.set(bar, acc);
  }
  extra = S.hits.length - usados.size;

  const mediana = errores.length ? [...errores].sort((a, b) => a - b)[Math.floor(errores.length / 2)] : 0;
  const err = errores.length
    ? Math.round(Math.sqrt(errores.reduce((s, e) => s + e * e, 0) / errores.length))
    : 0;

  S.toma = {
    total: notas.length, enTiempo, adelantado, atrasado, perdido, extra,
    mediana, err, duracion: notas.length * dur, porCompas, hits: [...S.hits],
  };
  S.vista = 'resultado';
  window.bata = () => ({
  vista: S.vista, playing: S.playing, bpm: S.bpm, hits: S.hits.length,
  ctx: !!ctx, estado: ctx ? ctx.state : null,
  t: ctx && startAt ? +(ctx.currentTime - startAt).toFixed(2) : null,
  pasos: totalPasos(), dur: +(60 / S.bpm / 4).toFixed(3),
});

pintar();
}

function escuchar() {
  if (!S.toma) return;
  if (!asegurarAudio()) return;
  const t0 = ctx.currentTime + 0.15;
  const dur = 60 / S.bpm / 4;
  for (const h of S.toma.hits) blip(t0 + h.g * dur, h.ms < 0 ? 660 : 990, 0.05, 0.35);
}

/* --- edición ------------------------------------------------------------ */
function pintarEditor(host) {
  host.innerHTML = '';
  S.edit.forEach((bar, bi) => {
    const bloque = el('div', 'bloque');
    bloque.innerHTML = `<div class="staff">${systemSVG([bar], { first: bi === 0 })}</div>`;
    const grilla = el('div', 'grilla');
    const filas = [['hat', 'hi-hat'], ['snare', 'tambor'], ['kick', 'bombo']];
    for (const [inst, nombre] of filas) {
      const fila = el('div', 'fila');
      fila.appendChild(el('span', 'rotulo', nombre));
      const celdas = el('div', 'celdas');
      for (let st = 0; st < 16; st++) {
        const c = el('button', 'celda');
        c.dataset.bar = bi; c.dataset.inst = inst; c.dataset.step = st;
        if (bar[inst][st]) c.classList.add('on');
        if (st % 4 === 0) c.classList.add('pulso');
        if (S.activa && S.activa.bar === bi && S.activa.inst === inst && S.activa.step === st) c.classList.add('activa');
        c.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          bar[inst][st] = !bar[inst][st];
          S.activa = { bar: bi, inst, step: st };
          guardarGroove(S.edit);
          pintar();
        });
        celdas.appendChild(c);
      }
      fila.appendChild(celdas);
      grilla.appendChild(fila);
    }
    bloque.appendChild(grilla);
    bloque.appendChild(el('p', 'pie-bloque', `Compás ${bi + 1} de ${S.edit.length}`));
    host.appendChild(bloque);
  });
}

/* --- vistas ------------------------------------------------------------- */
function pintar() {
  const app = $('#app');
  app.dataset.vista = S.vista;

  if (S.vista === 'editar') {
    $('#titulo').textContent = 'Groove propio';
    $('#meta').textContent = `${S.edit.length} compases · 4/4 · ${S.bpm} BPM`;
    pintarEditor($('#score'));
  }
  else if (S.vista === 'resultado') { pintarResultado(); }
  else {
    const bars = barsDe(S.vista);
    $('#titulo').textContent = S.pieza.nombre;
    $('#meta').textContent = `${bars.length} compases · 4/4 · ${S.bpm} BPM`;
    pintarPartitura($('#score'), bars);
    if (S.vista === 'tocar') {
      $('#juicio').innerHTML = '<b>Escuchando</b><span>tocá el pad o usá h, j, k</span>';
      const pad = el('div', 'pad');
      [['hat', 'hi-hat'], ['snare', 'tambor'], ['kick', 'bombo']].forEach(([inst, nombre]) => {
        const b = el('button', 'golpe', nombre);
        b.dataset.inst = inst;
        b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); golpear(inst); });
        pad.appendChild(b);
      });
      $('#score').appendChild(pad);
    }
  }
  pintarTransporte();
}

function pintarResultado() {
  const t = S.toma;
  const host = $('#score');
  host.innerHTML = '';
  $('#titulo').textContent = `Toma de ${S.pieza.nombre}`;
  $('#meta').textContent = `4 compases · ${S.bpm} BPM · ${mmss(t.duracion)}`;

  const hero = el('div', 'hero');
  hero.innerHTML = `<span class="cifra">${t.enTiempo}</span>
    <span class="leyenda">golpes en tiempo<br>de ${t.total}</span>`;
  host.appendChild(hero);

  const cols = [
    ['en tiempo', t.enTiempo], ['adelantado', t.adelantado], ['atrasado', t.atrasado],
    ['perdido', t.perdido], ['extra', t.extra],
  ];
  const fila = el('div', 'columnas');
  cols.forEach(([k, v]) => {
    fila.appendChild(el('div', 'col', `<span>${k}</span><b>${v}</b>`));
  });
  host.appendChild(fila);

  const ms = el('p', 'medidas');
  ms.innerHTML = `mediana ${t.mediana > 0 ? '+' : '−'}${Math.abs(t.mediana)} ms
    <span>error típico ±${t.err} ms</span>`;
  host.appendChild(ms);

  const barras = el('div', 'porcompas');
  [...t.porCompas.entries()].sort((a, b) => a[0] - b[0]).forEach(([bar, acc]) => {
    const r = el('div', 'fila-compas');
    const media = acc.ms.length ? Math.round(acc.ms.reduce((s, x) => s + x, 0) / acc.ms.length) : null;
    r.innerHTML = `<span class="n">${bar + 1}</span>
      <span class="regla"><i style="left:${Math.max(0, Math.min(100, 50 + (media || 0) / 4))}%"></i></span>
      <span class="txt">${acc.ok} en tiempo, ${acc.mal} fuera</span>`;
    barras.appendChild(r);
  });
  host.appendChild(barras);
  host.appendChild(el('p', 'nota', 'Los números salen de lo que tocaste en esta toma. Nada está inventado.'));

  const pie = el('div', 'acciones-resultado');
  pie.innerHTML = '<button id="escuchar">Escuchar mis golpes</button><button id="otra">Otra toma</button>';
  host.appendChild(pie);
  $('#escuchar').addEventListener('click', escuchar);
  $('#otra').addEventListener('click', () => { S.vista = 'tocar'; pintar(); });
}

function pintarTransporte() {
  const t = $('#transporte');
  const v = S.vista;
  if (v === 'resultado') {
    t.innerHTML = `<span class="marca-pie">${S.bpm} BPM</span><a href="#" data-ir="partitura">Volver a la partitura</a>`;
  } else if (v === 'editar') {
    t.innerHTML = `<button id="play" class="icono" aria-label="Reproducir">▶</button>
      <span class="marca-pie">${S.bpm} BPM</span>
      <button class="texto" data-limpiar>Limpiar</button>
      <button class="texto" data-guardar>Guardar</button>
      <button class="texto" data-ir="partitura">Partitura</button>`;
  } else if (v === 'tocar') {
    t.innerHTML = `<button id="${S.playing ? 'stop' : 'play'}" class="bloque">${S.playing ? 'Detener' : 'Empezar'}</button>
      <span class="marca-pie">${S.bpm} BPM</span>
      <span class="teclas">h · j · k</span>
      <button class="texto" data-ir="partitura">Partitura</button>`;
  } else {
    t.innerHTML = `<button id="play" class="icono" aria-label="Reproducir">${S.playing ? '■' : '▶'}</button>
      <span class="marca-pie">${S.bpm} BPM</span>
      <button class="texto" id="menos">−</button><button class="texto" id="mas">+</button>
      <span class="loop">Loop ${S.loop ? 'activo' : 'apagado'}</span>
      <button class="texto" data-ir="tocar">Tocar</button>
      <button class="texto" data-ir="editar">Editar</button>`;
  }
  t.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    if (S.playing) parar();
    S.vista = b.dataset.ir;
    if (S.vista === 'editar') { S.edit = groovePropio().bars.map((x) => structuredClone(x)); }
    if (S.vista === 'tocar') { S.hits = []; }
    pintar();
  }));
  const play = $('#play');
  if (play) play.addEventListener('click', () => (S.playing ? parar() : tocar()));
  const stop = $('#stop');
  if (stop) stop.addEventListener('click', () => parar());
  const mas = $('#mas'); if (mas) mas.addEventListener('click', () => { S.bpm = Math.min(200, S.bpm + 4); pintar(); });
  const menos = $('#menos'); if (menos) menos.addEventListener('click', () => { S.bpm = Math.max(40, S.bpm - 4); pintar(); });
  const limpiar = t.querySelector('[data-limpiar]');
  if (limpiar) limpiar.addEventListener('click', () => {
    S.edit = [emptyBar(), emptyBar()]; guardarGroove(S.edit); pintar();
  });
  const guardar = t.querySelector('[data-guardar]');
  if (guardar) guardar.addEventListener('click', () => { guardarGroove(S.edit); pintar(); });
}

function parar() {
  clearInterval(timer); cancelAnimationFrame(raf);
  S.playing = false; moverCursor(-1); pintarTransporte();
}

/* --- arranque ----------------------------------------------------------- */
document.addEventListener('keydown', (e) => {
  if (S.vista !== 'tocar') return;
  const k = e.key.toLowerCase();
  if (k === 'h') golpear('hat');
  if (k === 'j') golpear('snare');
  if (k === 'k') golpear('kick');
});

pintar();
