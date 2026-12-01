/* Los datos son los del proyecto: diez patrones de bombo para Lectura I,
   celdas rítmicas para Lectura II, y los grooves propios del usuario. */
import { patternBars, emptyBar } from './notation.js?v=10';

export const KICKS = [
  [0, 8], [0, 8], [0, 2], [0, 4], [0, 6],
  [0, 8, 10], [0, 10], [0, 14], [0, 6, 10], [0, 10, 14],
];

const LETRAS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

export const LECTURA_I = KICKS.map((kicks, i) => ({
  id: `lectura-i-${LETRAS[i].toLowerCase()}`,
  nombre: `Ejercicio ${LETRAS[i]}`,
  detalle: i === 0 ? 'hi-hat en negras' : 'hi-hat en corcheas',
  bpm: 80,
  bars: [patternBars(kicks, i === 0 ? 4 : 2)],
}));

const CELDAS = {
  B: [1, 0, 1, 1],
  C: [1, 1, 1, 0],
  D: [1, 1, 0, 1],
};

function celda(letra) {
  const bar = emptyBar();
  const ritmo = CELDAS[letra];
  const pulsos = [letra, letra, letra, letra];
  pulsos.forEach((c, beat) => {
    CELDAS[c].forEach((on, i) => { if (on) bar.snare[beat * 4 + i] = true; });
  });
  return { bar, ritmo };
}

export const LECTURA_II = ['B', 'C', 'D'].map((letra) => {
  const { bar } = celda(letra);
  return {
    id: `lectura-ii-${letra.toLowerCase()}`,
    nombre: `Lectura II · ${letra}`,
    detalle: 'celda rítmica',
    bpm: 76,
    bars: [bar],
  };
});

const CLAVE_GROOVE = 'bata.carta.groove';

export function groovePropio() {
  let bars;
  try {
    bars = JSON.parse(localStorage.getItem(CLAVE_GROOVE) || 'null');
  } catch { bars = null; }
  if (!Array.isArray(bars) || bars.length !== 2) {
    bars = [patternBars([0, 3, 4]), patternBars([0, 2, 6])];
  }
  return { id: 'groove-propio', nombre: 'Groove propio', detalle: 'propio · 2 compases', bpm: 92, bars };
}

export function guardarGroove(bars) {
  localStorage.setItem(CLAVE_GROOVE, JSON.stringify(bars));
}

export function borrarGroove() {
  localStorage.removeItem(CLAVE_GROOVE);
}

export function piezas() {
  return [...LECTURA_I, ...LECTURA_II, groovePropio()];
}
