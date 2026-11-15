// Nucli del panell amb foto (prototip, només cuina): el fan servir la pàgina de prova (prototips/foto-cocina.js) i
// la Function (functions/api/foto.js), perquè el preu i el catàleg siguin els mateixos a tots dos llocs.
// Tot és pur: ni DOM ni xarxa.
//
// PREUS, VALORS, ESTILS i RANG_M2 són una CÒPIA de la cuina de js/panell.js i presupuesto.html. El panell no s'ha
// tocat; `node PLA-eines/proves-foto.mjs nucli` falla si la còpia deixa de ser igual.

export const RANG_M2 = [6, 30];        // RANG.cocina
export const MIN_ISLA = 16;            // una illa demana 16 m² o més (regla del panell)
export const FORQ = [0.95, 1.10];      // forquilla: del total −5 % al +10 %, arrodonida a 100 €

export const PREUS = {
  obra: 210,
  forma: { lineal: 5800, l: 7400, isla: 9900 },
  frente: { roble: 900 },
  acabado: { satinado: 350, ranurado: 780 },
  encimera: { cuarzo: 1450, marmol: 2900 },
  tiradores: { laton: 120, gola: 450 },
  frontal: { metro: 380, porcelanico: 520 },
  'suelo/m2': { espiga: 95, microcemento: 75 },
  paredes: { arena: 180, humo: 180 },
  lamparas: { laton: 260, cristal: 340 },
  led: { si: 240 },
  grifo: { negro: 140, laton: 290 },
  electro: { inox: 1900, negro: 2100, integrados: 2600 },
  paquete: { completa: 2300, llave: 2600 },
};

// Els valors que existeixen de cada camp (els `value` dels <input> de la cuina a presupuesto.html)
export const VALORS = {
  forma: ['lineal', 'l', 'isla'],
  frente: ['blanco', 'salvia', 'noche', 'grafito', 'roble'],
  acabado: ['mate', 'satinado', 'ranurado'],
  encimera: ['roble', 'cuarzo', 'marmol'],
  tiradores: ['negro', 'laton', 'gola'],
  frontal: ['pintura', 'metro', 'porcelanico'],
  suelo: ['porcelanico', 'espiga', 'microcemento'],
  paredes: ['blanco', 'arena', 'humo'],
  lamparas: ['focos', 'laton', 'cristal'],
  led: ['no', 'si'],
  grifo: ['cromo', 'negro', 'laton'],
  electro: ['ninguno', 'inox', 'negro', 'integrados'],
  paquete: ['esencial', 'completa', 'llave'],
};

export const ESTILS = {
  norte: { frente: 'blanco', acabado: 'mate', tiradores: 'negro', encimera: 'roble', frontal: 'metro', suelo: 'porcelanico', paredes: 'blanco', lamparas: 'cristal', grifo: 'cromo' },
  pueblo: { frente: 'salvia', acabado: 'ranurado', tiradores: 'laton', encimera: 'cuarzo', frontal: 'metro', suelo: 'espiga', paredes: 'arena', lamparas: 'laton', grifo: 'laton' },
  piedra: { frente: 'grafito', acabado: 'mate', tiradores: 'gola', encimera: 'marmol', frontal: 'porcelanico', suelo: 'microcemento', paredes: 'humo', lamparas: 'laton', grifo: 'negro' },
};

export const INICIALS = { m2: 9, forma: 'lineal', ...ESTILS.norte, led: 'no', electro: 'ninguno', paquete: 'esencial' };

/* ── Validació: només valors tancats ─────────────────────────────── */

const propi = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Torna les opcions netes, o null si hi falta un camp, n'hi sobra un o hi ha un valor que no és del catàleg.
// Res del que entra arriba a la instrucció: el que en surt són només claus i valors de VALORS i un enter de m².
export function normalitza(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const claus = Object.keys(o);
  if (claus.length !== Object.keys(VALORS).length + 1) return null;
  if (!propi(o, 'm2') || typeof o.m2 !== 'number' || !Number.isInteger(o.m2) || o.m2 < RANG_M2[0] || o.m2 > RANG_M2[1]) return null;
  const net = { m2: o.m2 };
  for (const [nom, valors] of Object.entries(VALORS)) {
    if (!propi(o, nom) || typeof o[nom] !== 'string') return null;
    const i = valors.indexOf(o[nom]);
    if (i < 0) return null;
    net[nom] = valors[i];            // el text del catàleg, no el que ha arribat
  }
  if (net.forma === 'isla' && net.m2 < MIN_ISLA) net.forma = 'l';   // com el panell
  return net;
}

// El que torna la lectura de la foto: forma i m² dins del rang, amb la regla de l'illa
export function normalitzaLectura(forma, m2) {
  if (!VALORS.forma.includes(forma)) return null;
  let n = Math.round(Number(m2));
  if (!Number.isFinite(n)) return null;
  n = Math.max(RANG_M2[0], Math.min(RANG_M2[1], n));
  if (forma === 'isla' && n < MIN_ISLA) n = MIN_ISLA;   // si es veu una illa, la cuina fa 16 m² o més
  return { forma, m2: n };
}

/* ── Preu (la mateixa suma que preuZona de panell.js) ────────────── */

export function preu(o) {
  let total = o.m2 * PREUS.obra;
  for (const [k, taula] of Object.entries(PREUS)) {
    if (k === 'obra') continue;
    const [nom, perM2] = k.split('/');
    total += (taula[o[nom]] || 0) * (perM2 ? o.m2 : 1);
  }
  return Math.round(total);
}

export function forquilla(total) {
  return FORQ.map((k) => Math.round((total * k) / 100) * 100);
}

/* ── Instrucció del render: frases fixes, triades pel catàleg ────── */

// Cada valor del catàleg té el seu tros de frase. No hi ha cap altra font de text.
export const FRASES = {
  frente: { blanco: 'matte white', salvia: 'sage green', noche: 'deep midnight blue', grafito: 'dark graphite grey', roble: 'natural light oak wood' },
  acabado: { mate: 'a flat matte finish', satinado: 'a satin finish', ranurado: 'a vertically fluted finish' },
  encimera: { roble: 'solid oak wood', cuarzo: 'white quartz', marmol: 'white marble with soft grey veining' },
  tiradores: { negro: 'slim matte black handles', laton: 'brushed brass handles', gola: 'no handles, with recessed grip channels' },
  frontal: { pintura: 'a plain painted wall', metro: 'glossy white subway tiles', porcelanico: 'a large-format porcelain slab' },
  suelo: { porcelanico: 'large light grey porcelain tiles', espiga: 'oak herringbone parquet', microcemento: 'seamless grey microcement' },
  paredes: { blanco: 'white', arena: 'warm sand beige', humo: 'smoky grey' },
  lamparas: { focos: 'recessed ceiling spotlights', laton: 'brass pendant lamps', cristal: 'clear glass pendant lamps' },
  grifo: { cromo: 'chrome', negro: 'matte black', laton: 'brushed brass' },
};

// `o` ha de venir de normalitza(). Els camps que no es veuen en una foto (forma, m², electrodomèstics, paquet) no hi entren.
export function instruccio(o) {
  const F = FRASES;
  return [
    'Renovate the kitchen in this photo by changing only its finishes.',
    `Change the cabinet fronts to ${F.frente[o.frente]} with ${F.acabado[o.acabado]}, with ${F.tiradores[o.tiradores]}.`,
    `Change the countertop to ${F.encimera[o.encimera]}.`,
    `Change the backsplash to ${F.frontal[o.frontal]}.`,
    `Change the floor to ${F.suelo[o.suelo]}.`,
    `Paint the walls ${F.paredes[o.paredes]}.`,
    `Use ${F.lamparas[o.lamparas]} for lighting and a ${F.grifo[o.grifo]} kitchen tap.`,
    ...(o.led === 'si' ? ['Add a warm LED strip under the wall cabinets.'] : []),
    'Keep the same room, camera angle and framing, and the same walls, windows, doors, ceiling, cabinet layout and appliance positions.',
    'Do not add, remove or move any furniture or object. Photorealistic interior photograph, natural light.',
  ].join(' ');
}

// La pregunta de la lectura és fixa: no porta res del visitant tret de la foto.
// Es pregunten dos sí/no (illa, cantonada) i no la forma: demanant «lineal | l | isla», Mistral Small 3.1 deia «l» a
// totes les cuines sense illa (6 de 10 a la prova del 15/11/2026); amb els dos sí/no, 9 de 10.
export const PREGUNTA_LECTURA = [
  'This is a photo of a kitchen. Look at where the kitchen cabinets and the countertop are, then reply with one JSON object and nothing else:',
  '{"cocina": true, "isla": true | false, "esquina": true | false, "m2": <integer>}',
  'isla: true only if there is a freestanding island or a peninsula, that is, a block of cabinets or a counter that stands out into the room, away from the walls. A dining table is not an island.',
  'esquina: true only if the countertop turns a corner and continues along a second wall (L or U shape). false if all the cabinets and the countertop run in one straight line along a single wall.',
  'm2: your best estimate of the floor area of the kitchen in square metres, an integer from 6 to 30.',
  'If the photo does not show a kitchen, reply {"cocina": false}.',
].join('\n');

// Treu el JSON de la resposta del model (pot venir envoltat de text). null si no s'entén; {cuina:false} si no és una cuina.
// La forma la posa aquest codi a partir de dos booleans: cap text del model arriba a la pàgina.
export function llegeixResposta(text) {
  const m = /\{[^{}]*\}/.exec(String(text ?? ''));
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch { return null; }
  if (j.cocina === false) return { cuina: false };
  if (typeof j.isla !== 'boolean' || typeof j.esquina !== 'boolean') return null;
  const net = normalitzaLectura(j.isla ? 'isla' : j.esquina ? 'l' : 'lineal', j.m2);
  return net && { cuina: true, ...net };
}

/* ── Nivells de qualitat (variable NIVELL_FOTO) ──────────────────── */

// La lectura del bàsic no pot ser llama-3.2-11b-vision-instruct: Cloudflare hi fa declarar que no ets a la UE.
export const NIVELLS = {
  basic: { lectura: ['workers-ai', '@cf/mistralai/mistral-small-3.1-24b-instruct'], render: ['workers-ai', '@cf/black-forest-labs/flux-2-klein-4b'] },
  mitja: { lectura: ['anthropic', 'claude-haiku-5-5'], render: ['workers-ai', '@cf/black-forest-labs/flux-2-klein-9b'] },
  alt: { lectura: ['anthropic', 'claude-haiku-5-5'], render: ['gemini', 'gemini-2.5-flash-image'] },
};

// Variables amb el valor per defecte del prototip (§6 bis). Un valor que no és un enter dins del rang torna al defecte.
const enter = (v, defecte, min, max) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isInteger(n) && n >= min && n <= max ? n : defecte;
};
export function config(env) {
  return {
    nivell: propi(NIVELLS, env.NIVELL_FOTO || '') ? env.NIVELL_FOTO : 'basic',
    diesFoto: enter(env.DIES_FOTO, 0, 0, 90),                  // 0 = no es desa cap foto
    rendersPersona: enter(env.RENDERS_PERSONA, 3, 0, 1000),    // per persona i dia
    rendersDia: enter(env.RENDERS_DIA, 50, 0, 100000),         // tots junts, per dia
    lecturesPersona: enter(env.LECTURES_PERSONA, 6, 0, 1000),
    lecturesDia: enter(env.LECTURES_DIA, 100, 0, 100000),
    prova: env.IA_PROVA === '1',
  };
}
