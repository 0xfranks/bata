/* Motor de dibujo: carta impresa.
   Genera un sistema de dos compases por SVG, con pentagrama, clave, cifra,
   plicas, barras y marcas de lapiz rojo. Coordenadas explicitas, sin librerias. */

export const INK = '#14161a';
const SOFT = '#5a5f66';
const RED = '#c8322b';

const GAP = 7;
const Y0 = 32;
const H = 72;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const line = (x1, y1, x2, y2, stroke = INK, w = 0.9) =>
  `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${stroke}" stroke-width="${w}"/>`;

/* --- piezas sueltas ------------------------------------------------------ */

function clef(x, g = GAP) {
  const h = g * 3.9;
  return `<rect x="${x}" y="${(Y0 + g * 0.05).toFixed(2)}" width="2" height="${h.toFixed(2)}" fill="${INK}"/>` +
    `<rect x="${x + 4.6}" y="${(Y0 + g * 0.05).toFixed(2)}" width="2" height="${h.toFixed(2)}" fill="${INK}"/>`;
}

function timesig(x, g = GAP) {
  const size = g * 1.5;
  return `<text aria-hidden="true" x="${x}" y="${(Y0 + g * 1.9).toFixed(2)}" font-size="${size}" fill="${INK}" text-anchor="middle">4</text>` +
    `<text aria-hidden="true" x="${x}" y="${(Y0 + g * 3.9).toFixed(2)}" font-size="${size}" fill="${INK}" text-anchor="middle">4</text>`;
}

function hat(x, g = GAP, color = INK) {
  const y = Y0 - g * 0.95;
  const s = g * 0.52;
  const top = Y0 - g * 3.9;
  return line(x - s, y - s, x + s, y + s, color, 1.2) +
    line(x - s, y + s, x + s, y - s, color, 1.2) +
    line(x + s * 0.3, y - s * 0.4, x + s * 0.3, top, color, 0.9);
}

function oval(x, y, color = INK, down = false, ln = GAP * 2.5) {
  const rx = GAP * 0.6, ry = GAP * 0.42;
  const head = `<ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="${rx}" ry="${ry}" fill="${color}" transform="rotate(-16 ${x.toFixed(2)} ${y.toFixed(2)})"/>`;
  const stem = down
    ? line(x - rx * 0.8, y, x - rx * 0.8, y + ln, color, 0.9)
    : line(x + rx * 0.8, y, x + rx * 0.8, y - ln, color, 0.9);
  return head + stem;
}

export function barsPerSystem() { return 2; }

/* bars: [{hat:[bools 16], snare:[bools 16], kick:[bools 16]}, ...] (2 por sistema)
   marks: [{step, off}] desvios en fraccion de paso, para dibujar sobre la nota
   missed: [step] notas que no se tocaron                                     */
export function systemSVG(bars, opts = {}) {
  const first = opts.first !== false;
  const marks = opts.marks || [];
  const missed = opts.missed || [];
  const playhead = opts.playhead;        // paso global dentro del sistema (0..31)
  const out = [];

  for (let i = 0; i < 5; i++) out.push(line(0, Y0 + i * GAP, 390, Y0 + i * GAP, INK, 0.9));
  out.push(line(0, Y0, 0, Y0 + GAP * 4, INK, 0.9));
  let left = 30;
  if (first) { out.push(clef(4)); out.push(timesig(17)); }

  const barW = (390 - left) / bars.length;
  const step = barW / 16;
  const xs = [];

  bars.forEach((b, bi) => {
    const bx = left + bi * barW;
    for (let s = 0; s < 16; s++) xs.push(bx + (s + 0.5) * step);

    for (let s = 0; s < 16; s++) {
      if (!b.hat[s]) continue;
      out.push(hat(xs[bi * 16 + s]));
      if (s % 2 === 1) {  // barra cada dos corcheas
        const x1 = xs[bi * 16 + s - 1] + GAP * 0.18;
        out.push(`<rect x="${x1.toFixed(2)}" y="${(Y0 - GAP * 3.9).toFixed(2)}" width="${(step - GAP * 0.36).toFixed(2)}" height="2.2" fill="${INK}"/>`);
      }
    }
    for (let s = 0; s < 16; s++) if (b.snare[s]) out.push(oval(xs[bi * 16 + s], Y0 + GAP * 2));
    for (let s = 0; s < 16; s++) if (b.kick[s]) out.push(oval(xs[bi * 16 + s], Y0 + GAP * 4.2, INK, true, GAP * 1.5));

    out.push(`<rect x="${(bx + barW).toFixed(2)}" y="${Y0}" width="${bi === bars.length - 1 ? 2 : 0.9}" height="${GAP * 4}" fill="${INK}"/>`);
  });

  for (const m of marks) {
    const x = xs[m.step] + (m.off || 0) * step * 0.34;
    out.push(line(x, Y0 - GAP * 4.75, x, Y0 - GAP * 4.75 + 5, RED, 1.4));
    if (m.label) {
      out.push(`<text x="${(x - 1).toFixed(2)}" y="${(Y0 - GAP * 5.5).toFixed(2)}" font-size="9" fill="${RED}" text-anchor="middle">${esc(m.label)}</text>`);
    }
  }
  for (const s of missed) {
    const x = xs[s];
    out.push(`<circle cx="${x.toFixed(2)}" cy="${(Y0 - GAP * 0.95).toFixed(2)}" r="${(GAP * 0.95).toFixed(2)}" fill="none" stroke="${RED}" stroke-width="1.1"/>`);
  }
  if (playhead != null && xs[playhead] != null) {
    const x = xs[playhead];
    out.push(line(x, Y0 - GAP * 1.4, x, Y0 + GAP * 4.9, RED, 1.3));
  }

  return `<svg viewBox="0 0 390 ${H}" class="sys-svg" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Compases">${out.join('')}</svg>`;
}

export function emptyBar() {
  return { hat: Array(16).fill(false), snare: Array(16).fill(false), kick: Array(16).fill(false) };
}

/* helpers de patron ------------------------------------------------------ */

export function patternBars(kicks, hihatEvery = 2) {
  const bar = emptyBar();
  for (let i = 0; i < 16; i += hihatEvery) bar.hat[i] = true;
  bar.snare[4] = true; bar.snare[12] = true;
  for (const k of kicks) bar.kick[k] = true;
  return bar;
}

export function stepsOf(bar) {
  const map = new Map();
  for (const inst of ['hat', 'snare', 'kick']) {
    bar[inst].forEach((on, i) => {
      if (!on) return;
      if (!map.has(i)) map.set(i, []);
      map.get(i).push(inst);
    });
  }
  return map;
}
