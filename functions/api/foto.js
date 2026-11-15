// POST /api/foto — el panell amb foto (prototip, només cuina).
//  · accio "lectura": un model mira la foto i torna la forma de la cuina i uns m² proposats. L'usuari els confirma.
//  · accio "render": un model repinta la foto amb els acabats triats. La instrucció es munta a js/foto-nucli.js amb
//    frases fixes del catàleg: del visitant només hi arriben la foto i valors tancats, mai text lliure.
// Variables (wrangler.toml o panell de Pages; cap és secreta):
//    NIVELL_FOTO = basic | mitja | alt      quins models llegeixen i repinten (taula NIVELLS de foto-nucli.js)
//    DIES_FOTO = 0                          dies que es desen la foto i el render a KV; 0 = no es desa res
//    RENDERS_PERSONA = 3, RENDERS_DIA = 50, LECTURES_PERSONA = 6, LECTURES_DIA = 100
//    IA_PROVA = 1                           respostes simulades: no crida cap model ni gasta res
// Secrets (mai al repo, que és públic): TURNSTILE_SECRET sempre; ANTHROPIC_API_KEY als nivells mitjà i alt;
// GEMINI_API_KEY al nivell alt. El nivell bàsic va tot amb el binding AI (Workers AI) i no en necessita cap més.
// La IP no es desa: la clau del límit és un hash de la IP amb el dia, i caduca als 2 dies.

import { config, normalitza, instruccio, llegeixResposta, PREGUNTA_LECTURA, NIVELLS } from '../../js/foto-nucli.js';

const MAX_FOTO = 1.5 * 1024 * 1024;                 // 1,5 MB de JPEG (el navegador la redueix a ~1 MP abans d'enviar-la)
const MAX_B64 = Math.ceil(MAX_FOTO / 3) * 4;
const MAX_COS = MAX_B64 + 4 * 1024;                 // la foto i un JSON petit
const TTL_LIMIT = 2 * 86400;
const COSTAT = 1024;                                // costat llarg del render: 1 MP com a molt

function json(dades, status = 200) {
  return new Response(JSON.stringify(dades), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function hash(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function aBytes(b64) {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function aBase64(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
const tipusImatge = (b64) => (b64.startsWith('/9j/') ? 'image/jpeg' : b64.startsWith('iVBOR') ? 'image/png' : b64.startsWith('UklGR') ? 'image/webp' : '');

/* ── Límits (KV CODIS): per persona i tots junts, per dia ────────── */

async function usats(env, clau) { return Number(await env.CODIS.get(clau)) || 0; }
async function suma(env, clau, d) {
  const n = Math.max(0, (await usats(env, clau)) + d);
  await env.CODIS.put(clau, String(n), { expirationTtl: TTL_LIMIT });
}
// Torna { ok, quin, queden } i, si hi cap, ja ha sumat 1 a tots dos comptadors
async function agafa(env, claus, maxims) {
  const [p, t] = await Promise.all(claus.map((c) => usats(env, c)));
  if (p >= maxims[0]) return { ok: false, quin: 'persona', queden: 0 };
  if (t >= maxims[1]) return { ok: false, quin: 'dia', queden: 0 };
  await Promise.all(claus.map((c) => suma(env, c, 1)));
  return { ok: true, queden: Math.min(maxims[0] - p - 1, maxims[1] - t - 1) };
}
const retorna = (env, claus) => Promise.all(claus.map((c) => suma(env, c, -1)));

/* ── Models ───────────────────────────────────────────────────────── */

class ErrorModel extends Error {}

// Lectura amb Workers AI (model de visió): torna el text de la resposta
async function lecturaWorkersAI(env, model, foto) {
  const r = await env.AI.run(model, {
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: PREGUNTA_LECTURA },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + foto } },
      ],
    }],
    max_tokens: 80,
    temperature: 0,
  });
  return r && (typeof r.response === 'string' ? r.response : JSON.stringify(r.response ?? ''));
}

// Lectura amb Claude (Messages API). Sense temperatura (la versió 2026-10-21 la rebutja) i amb esforç baix.
async function lecturaAnthropic(env, model, foto) {
  if (!env.ANTHROPIC_API_KEY) throw new ErrorModel('falta ANTHROPIC_API_KEY');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      output_config: { effort: 'low' },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: foto } },
          { type: 'text', text: PREGUNTA_LECTURA },
        ],
      }],
    }),
  });
  if (!res.ok) throw new ErrorModel('Anthropic ' + res.status);
  const j = await res.json();
  if (j.stop_reason === 'refusal') throw new ErrorModel('Anthropic: refusal');
  return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

// Render amb Workers AI (FLUX.2 klein): formulari amb la instrucció i la foto de referència
async function renderWorkersAI(env, model, foto, text, mida) {
  const form = new FormData();
  form.append('prompt', text);
  form.append('input_image_0', new Blob([aBytes(foto)], { type: 'image/jpeg' }), 'foto.jpg');
  form.append('width', String(mida[0]));
  form.append('height', String(mida[1]));
  const cos = new Response(form);
  const r = await env.AI.run(model, { multipart: { body: cos.body, contentType: cos.headers.get('content-type') } });
  return r && r.image;
}

// Render amb Gemini 2.5 Flash Image
async function renderGemini(env, model, foto, text) {
  if (!env.GEMINI_API_KEY) throw new ErrorModel('falta GEMINI_API_KEY');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'POST',
    headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text }, { inline_data: { mime_type: 'image/jpeg', data: foto } }] }] }),
  });
  if (!res.ok) throw new ErrorModel('Gemini ' + res.status);
  const j = await res.json();
  const part = (j.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData || p.inline_data);
  return part && (part.inlineData || part.inline_data).data;
}

async function llegeix(env, cfg, foto) {
  const [servei, model] = NIVELLS[cfg.nivell].lectura;
  const text = servei === 'anthropic' ? await lecturaAnthropic(env, model, foto) : await lecturaWorkersAI(env, model, foto);
  const r = llegeixResposta(text);
  if (!r) throw new ErrorModel('resposta de lectura que no s\'entén');
  return r;
}

async function repinta(env, cfg, foto, text, mida) {
  const [servei, model] = NIVELLS[cfg.nivell].render;
  const img = servei === 'gemini' ? await renderGemini(env, model, foto, text) : await renderWorkersAI(env, model, foto, text, mida);
  if (typeof img !== 'string' || !tipusImatge(img)) throw new ErrorModel('el model no ha tornat cap imatge');
  return img;
}

// Mida del render a partir de la de la foto: costat llarg de 1024, múltiples de 16, proporció entre 1:2 i 2:1
function midaRender(ample, alt) {
  const k = Math.max(0.5, Math.min(2, ample / alt));
  const a16 = (n) => Math.max(256, Math.round(n / 16) * 16);
  return k >= 1 ? [COSTAT, a16(COSTAT / k)] : [a16(COSTAT * k), COSTAT];
}

/* ── La petició ───────────────────────────────────────────────────── */

export async function onRequestPost({ request, env }) {
  // Només des de la mateixa web
  const propi = new URL(request.url).origin;
  if (request.headers.get('Origin') !== propi) return json({ ok: false, error: 'origen' }, 403);

  if (Number(request.headers.get('Content-Length')) > MAX_COS) return json({ ok: false, error: 'mida' }, 413);
  let brut;
  try { brut = await request.text(); } catch { return json({ ok: false, error: 'json' }, 400); }
  if (brut.length > MAX_COS) return json({ ok: false, error: 'mida' }, 413);
  let d;
  try { d = JSON.parse(brut); } catch { return json({ ok: false, error: 'json' }, 400); }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return json({ ok: false, error: 'dades' }, 400);

  if (d.web) return json({ ok: false, error: 'dades' }, 400);                     // camp trampa: una persona no l'omple
  const accio = d.accio === 'lectura' || d.accio === 'render' ? d.accio : null;
  if (!accio) return json({ ok: false, error: 'accio' }, 400);

  // La foto: un JPEG en base64, d'1,5 MB com a molt
  const foto = typeof d.foto === 'string' ? d.foto : '';
  if (foto.length > MAX_B64) return json({ ok: false, error: 'mida' }, 413);
  if (!foto.startsWith('/9j/') || !/^[A-Za-z0-9+/]+={0,2}$/.test(foto)) return json({ ok: false, error: 'foto' }, 400);

  // Les tries: només valors del catàleg. La instrucció es munta amb el que torna normalitza(), no amb el que ha arribat.
  let opts = null, mida = null;
  if (accio === 'render') {
    opts = normalitza(d.opts);
    if (!opts) return json({ ok: false, error: 'opcions' }, 400);
    const ample = Number(d.ample), alt = Number(d.alt);
    if (!Number.isInteger(ample) || !Number.isInteger(alt) || ample < 64 || alt < 64 || ample > 8192 || alt > 8192) return json({ ok: false, error: 'opcions' }, 400);
    mida = midaRender(ample, alt);
  }

  const cfg = config(env);
  const ip = request.headers.get('CF-Connecting-IP') || 'desconeguda';

  // Turnstile, validat al servidor. Sense secret no es fa res.
  if (!env.TURNSTILE_SECRET) return json({ ok: false, error: 'config' }, 503);
  const verif = new FormData();
  verif.append('secret', env.TURNSTILE_SECRET);
  verif.append('response', String(d.token || ''));
  verif.append('remoteip', ip);
  const captcha = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: verif })
    .then((r) => r.json())
    .catch(() => ({ success: false }));
  if (!captcha.success) return json({ ok: false, error: 'captcha' }, 400);

  // Límit per persona i de tots junts, per dia
  const dia = new Date().toISOString().slice(0, 10);
  const persona = (await hash(ip + '|' + dia)).slice(0, 32);
  const claus = ['foto:' + accio + ':' + dia + ':p:' + persona, 'foto:' + accio + ':' + dia + ':tots'];
  const maxims = accio === 'render' ? [cfg.rendersPersona, cfg.rendersDia] : [cfg.lecturesPersona, cfg.lecturesDia];
  const lloc = await agafa(env, claus, maxims);
  if (!lloc.ok) return json({ ok: false, error: 'limit', quin: lloc.quin }, 429);

  const models = NIVELLS[cfg.nivell];
  const base = { ok: true, nivell: cfg.nivell, model: models[accio][1], queden: lloc.queden, ...(cfg.prova ? { prova: true } : {}) };

  try {
    if (accio === 'lectura') {
      let r;
      if (cfg.prova) {
        if (d.prova === 'error') throw new ErrorModel('error simulat');
        r = d.prova === 'no-cuina' ? { cuina: false } : { cuina: true, forma: 'l', m2: 12 };
      } else {
        r = await llegeix(env, cfg, foto);
      }
      if (!r.cuina) return json({ ok: false, error: 'cuina', queden: lloc.queden }, 422);   // el model ha treballat: compta
      return json({ ...base, forma: r.forma, m2: r.m2 });
    }

    const text = instruccio(opts);
    let imatge;
    if (cfg.prova) {
      if (d.prova === 'error') throw new ErrorModel('error simulat');
      await new Promise((r) => setTimeout(r, 900));                                // que es vegi l'estat de càrrega
      const res = await env.ASSETS.fetch(new URL('/assets/img/ab-cocina-despues.jpg', request.url));
      if (!res.ok) throw new ErrorModel('falta la imatge simulada');
      imatge = aBase64(await res.arrayBuffer());
    } else {
      imatge = await repinta(env, cfg, foto, text, mida);
    }

    // Només es desa res si DIES_FOTO > 0 (per defecte, 0): la foto i el render, amb caducitat
    let desat;
    if (cfg.diesFoto > 0) {
      desat = crypto.randomUUID();
      const ttl = { expirationTtl: cfg.diesFoto * 86400 };
      await Promise.all([
        env.CODIS.put('foto:img:' + desat + ':abans', aBytes(foto), ttl),
        env.CODIS.put('foto:img:' + desat + ':despres', aBytes(imatge), ttl),
      ]);
    }
    return json({ ...base, imatge, tipus: tipusImatge(imatge), ia: true, ...(cfg.prova ? { instruccio: text } : {}), ...(desat ? { desat } : {}) });
  } catch (e) {
    await retorna(env, claus);                                                     // si falla el model, no compta al límit
    console.error('foto ' + accio + ':', e && e.message);
    return json({ ok: false, error: 'model' }, 502);
  }
}

export function onRequest() {
  return json({ ok: false, error: 'metode' }, 405);
}
