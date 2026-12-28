// =====================================================================
//  Carlos PDF - editor de PDF para tablet
// =====================================================================
import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, PDFPage, rgb, degrees, BlendMode, LineCapStyle, PDFTextField, PDFCheckBox, PDFDropdown } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { getStroke } from 'perfect-freehand';
import { createWorker } from 'tesseract.js';
import { ICONS } from './icons.js';
import { native, savePdf, sharePdf, readUri, nameFromUri, onOpenFile, onBack } from './platform.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', location.href).href;
const desktop = window.desktop || null;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const abs = (p) => new URL(p, location.href).href;

// ---------------------------------------------------------------------
//  Fontes
// ---------------------------------------------------------------------
const FONTS = {
  helv: { label: 'Arial', css: 'Helvetica, Arial, sans-serif', std: 'Helvetica', asc: 0.905, desc: 0.212 },
  helvb: { label: 'Arial Negrito', css: 'Helvetica, Arial, sans-serif', weight: 700, std: 'Helvetica-Bold', asc: 0.905, desc: 0.212 },
  times: { label: 'Times', css: "'Times New Roman', Times, serif", std: 'Times-Roman', asc: 0.891, desc: 0.216 },
  courier: { label: 'Courier', css: "'Courier New', Courier, monospace", std: 'Courier', asc: 0.833, desc: 0.3 },
  caveat: { label: 'Caveat', css: "'Caveat', cursive", file: 'fonts/caveat.ttf', asc: 0.96, desc: 0.3, hand: true },
  dancing: { label: 'Dancing', css: "'Dancing Script', cursive", file: 'fonts/dancing.ttf', asc: 0.92, desc: 0.28, hand: true },
  patrick: { label: 'Patrick', css: "'Patrick Hand', cursive", file: 'fonts/patrick.ttf', asc: 1.042, desc: 0.312, hand: true },
};
const LINE_H = 1.2;
const baselineOffset = (font, size) => {
  const f = FONTS[font] || FONTS.helv;
  return ((LINE_H - (f.asc + f.desc)) / 2 + f.asc) * size;
};

const PEN_COLORS = ['#111827', '#1d4ed8', '#dc2626', '#16a34a', '#7c3aed', '#ea580c', '#db2777', '#0891b2'];
const HL_COLORS = ['#fde047', '#86efac', '#f9a8d4', '#93c5fd', '#fdba74', '#c4b5fd'];
const NOTE_COLORS = ['#fff59d', '#c8f7c5', '#ffd6e7', '#cfe8ff', '#ffe0b2'];

// ---------------------------------------------------------------------
//  Estado
// ---------------------------------------------------------------------
const defaultProps = {
  pen: { color: '#1d4ed8', size: 3 },
  magic: { color: '#111827', size: 3, font: 'caveat' },
  highlight: { color: '#fde047', size: 16, snap: true },
  eraser: { size: 14, mode: 'whole' },
  text: { font: 'helv', size: 14, color: '#111827', snapLine: true },
  shape: { kind: 'rect', color: '#dc2626', size: 2.5 },
  note: { color: '#fff59d' },
  whiteout: { mode: 'white' },
  stamp: { kind: 'check', color: '#16a34a' },
  sign: { idx: 0 },
  smartHold: true,
  fingerPans: true,
};
function loadProps() {
  try {
    const saved = JSON.parse(localStorage.getItem('carlospdf.props') || '{}');
    const out = structuredClone(defaultProps);
    for (const k in saved) out[k] = typeof out[k] === 'object' ? { ...out[k], ...saved[k] } : saved[k];
    return out;
  } catch { return structuredClone(defaultProps); }
}
const S = {
  sources: [],   // { bytes, pdf, name }
  pages: [],     // { id, src, index, baseRot, rot, view, annots, fields }
  zoom: 1,
  tool: 'pen',
  props: loadProps(),
  fileName: null, filePath: null,
  dirty: false,
  undo: [], redo: [],
  sel: null,       // { pageId, id }
  editing: null,   // { pageId, a, el, before }
  stylusSeen: false,
  cur: 0,
};
const V = new Map(); // pageId -> elementos da página na tela
const textCache = new Map();
const saveProps = () => localStorage.setItem('carlospdf.props', JSON.stringify(S.props));

const pageById = (id) => S.pages.find((p) => p.id === id);
const totalRot = (p) => (p.baseRot + p.rot) % 360;
function viewSize(p) {
  const W = p.view[2] - p.view[0], H = p.view[3] - p.view[1];
  return totalRot(p) % 180 ? { w: H, h: W } : { w: W, h: H };
}
// coordenadas da tela (página em pé, escala 1) <-> coordenadas do PDF
function v2p(view, R, x, y) {
  const [x0, y0, x1, y1] = view;
  switch (R) {
    case 0: return [x0 + x, y1 - y];
    case 90: return [x0 + y, y0 + x];
    case 180: return [x1 - x, y0 + y];
    default: return [x1 - y, y1 - x];
  }
}
function p2v(view, R, X, Y) {
  const [x0, y0, x1, y1] = view;
  switch (R) {
    case 0: return [X - x0, y1 - Y];
    case 90: return [Y - y0, X - x0];
    case 180: return [x1 - X, Y - y0];
    default: return [y1 - Y, x1 - X];
  }
}

// ---------------------------------------------------------------------
//  Utilidades de interface
// ---------------------------------------------------------------------
function icon(name) { return ICONS[name] || ''; }
function fillIcons(root = document) {
  $$('i[data-icon]', root).forEach((i) => { if (!i.firstChild) i.innerHTML = icon(i.dataset.icon); });
}
let toastT;
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function busy(text) {
  if (text) { $('#busyText').textContent = text; $('#busy').hidden = false; } else $('#busy').hidden = true;
}
function setDirty(v) {
  S.dirty = v;
  desktop?.setDirty(v);
  document.title = (S.fileName ? (v ? '• ' : '') + S.fileName + ' — ' : '') + 'Carlos PDF';
}
function askText(title, value = '', password = false) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="modal-card" style="width:min(440px,94vw)"><h2></h2>
      <input class="prop-num" style="width:100%;height:46px;text-align:left;margin-top:10px;user-select:text" type="${password ? 'password' : 'text'}">
      <div class="modal-actions"><div class="spacer"></div><button class="btn" data-r="0">Cancelar</button><button class="btn primary" data-r="1">OK</button></div></div>`;
    $('h2', m).textContent = title;
    const inp = $('input', m); inp.value = value;
    document.body.appendChild(m); inp.focus();
    const done = (ok) => { m.remove(); resolve(ok ? inp.value : null); };
    m.addEventListener('click', (e) => { const r = e.target.closest('[data-r]'); if (r) done(r.dataset.r === '1'); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
  });
}

// ---------------------------------------------------------------------
//  Desfazer / refazer
// ---------------------------------------------------------------------
const structSig = () => S.pages.map((p) => p.id + ':' + p.rot).join('|');
function snapshot() { return structuredClone(S.pages); }
function pushUndo(snap = snapshot()) {
  S.undo.push(snap); if (S.undo.length > 120) S.undo.shift();
  S.redo = []; setDirty(true); updateUndoButtons();
}
function restore(pages) {
  const before = structSig();
  S.pages = pages; S.sel = null;
  if (before !== structSig()) rebuildPages(); else S.pages.forEach((p) => { renderAnnots(p); renderFields(p); });
  setDirty(true); updateUndoButtons(); hideSelBar();
}
function undo() { commitEdit(); if (!S.undo.length) return; S.redo.push(snapshot()); restore(S.undo.pop()); }
function redo() { commitEdit(); if (!S.redo.length) return; S.undo.push(snapshot()); restore(S.redo.pop()); }
function updateUndoButtons() {
  $('[data-act=undo]').disabled = !S.undo.length;
  $('[data-act=redo]').disabled = !S.redo.length;
}

// ---------------------------------------------------------------------
//  Abrir documentos
// ---------------------------------------------------------------------
async function loadPdfJs(bytes) {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(), cMapUrl: abs('vendor/cmaps/'), cMapPacked: true,
    standardFontDataUrl: abs('vendor/standard_fonts/'), isEvalSupported: false,
  });
  task.onPassword = async (cb, reason) => {
    busy(null);
    const pw = await askText(reason === 2 ? 'Senha incorreta. Tente de novo:' : 'Este PDF tem senha. Digite a senha:', '', true);
    if (pw == null) task.destroy(); else { busy('Abrindo…'); cb(pw); }
  };
  return task.promise;
}

async function pagesFromSource(srcIdx) {
  const { pdf } = S.sources[srcIdx];
  const out = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const pg = await pdf.getPage(i + 1);
    out.push({ id: uid(), src: srcIdx, index: i, baseRot: pg.rotate || 0, rot: 0, view: [...pg.view], annots: [], fields: null });
  }
  return out;
}

async function openDocument(data, name, path) {
  if (S.dirty && !confirm('Há alterações não salvas. Abrir outro arquivo mesmo assim?')) return;
  busy('Abrindo ' + (name || 'PDF') + '…');
  try {
    const bytes = new Uint8Array(data);
    const pdf = await loadPdfJs(bytes);
    closeMagic(); textCache.clear();
    S.sources = [{ bytes, pdf, name }];
    S.pages = await pagesFromSource(0);
    S.fileName = name || 'documento.pdf'; S.filePath = path || null; S.savedOnce = false;
    S.undo = []; S.redo = []; S.sel = null; S.editing = null;
    S.zoom = fitZoom();
    setDirty(false); updateUndoButtons();
    showDoc();
    rebuildPages();
    $('#viewer').scrollTo(0, 0);
    loadFields();
  } catch (e) {
    console.error(e);
    toast('Não foi possível abrir este PDF.');
  } finally { busy(null); }
}

function newDocument() {
  if (S.dirty && !confirm('Há alterações não salvas. Criar um documento novo mesmo assim?')) return;
  closeMagic(); textCache.clear();
  S.sources = []; S.pages = [blankPage()];
  S.fileName = 'novo documento.pdf'; S.filePath = null; S.savedOnce = false;
  S.undo = []; S.redo = []; S.sel = null;
  S.zoom = fitZoom(); setDirty(false); updateUndoButtons();
  showDoc(); rebuildPages();
}
function blankPage(ref) {
  const view = ref ? [0, 0, viewSize(ref).w, viewSize(ref).h] : [0, 0, 595.28, 841.89];
  return { id: uid(), src: null, index: 0, baseRot: 0, rot: 0, view, annots: [], fields: [] };
}

async function mergeDocuments(files) {
  busy('Juntando PDF…');
  try {
    const snap = snapshot();
    let added = 0;
    for (const f of files) {
      const bytes = new Uint8Array(f.data);
      const pdf = await loadPdfJs(bytes);
      S.sources.push({ bytes, pdf, name: f.name });
      const pages = await pagesFromSource(S.sources.length - 1);
      pages.forEach((p) => (p.fields = []));
      S.pages.push(...pages); added += pages.length;
    }
    pushUndo(snap); rebuildPages();
    toast(added + ' página(s) adicionada(s) no final.');
  } catch (e) { console.error(e); toast('Não foi possível juntar o PDF.'); }
  finally { busy(null); }
}

function showDoc() {
  $('#welcome').hidden = !!S.pages.length;
  document.title = (S.fileName ? S.fileName + ' — ' : '') + 'Carlos PDF';
}

async function pickPdf(multi) {
  if (desktop) return desktop.openDialog(multi);
  return new Promise((resolve) => {
    const inp = $('#fileInput'); inp.value = '';
    inp.multiple = !!multi;
    inp.onchange = async () => resolve(await Promise.all([...inp.files].map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))));
    inp.click();
  });
}
async function actOpen() { const f = await pickPdf(false); if (f && f[0]) openDocument(f[0].data, f[0].name, f[0].path); }
async function actMerge() { if (!S.pages.length) return actOpen(); const f = await pickPdf(true); if (f && f.length) mergeDocuments(f); }

// ---------------------------------------------------------------------
//  Campos de formulário do PDF
// ---------------------------------------------------------------------
async function loadFields() {
  for (const p of S.pages) {
    if (p.fields || p.src !== 0) continue;
    p.fields = [];
    try {
      const pg = await S.sources[0].pdf.getPage(p.index + 1);
      const anns = await pg.getAnnotations();
      for (const a of anns) {
        if (a.subtype !== 'Widget' || !a.fieldName || a.readOnly || a.hidden) continue;
        let kind = null;
        if (a.fieldType === 'Tx') kind = 'text';
        else if (a.fieldType === 'Btn' && a.checkBox) kind = 'check';
        else if (a.fieldType === 'Ch' && a.combo) kind = 'choice';
        if (!kind) continue;
        const R = totalRot(p);
        const c1 = p2v(p.view, R, a.rect[0], a.rect[1]), c2 = p2v(p.view, R, a.rect[2], a.rect[3]);
        const rect = [Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]), Math.abs(c2[0] - c1[0]), Math.abs(c2[1] - c1[1])];
        let value = a.fieldValue ?? '';
        if (kind === 'check') value = !!a.fieldValue && a.fieldValue !== 'Off' && a.fieldValue === (a.exportValue || a.fieldValue);
        if (kind === 'choice') value = Array.isArray(value) ? value[0] || '' : value;
        p.fields.push({ name: a.fieldName, kind, rect, value, multiline: !!a.multiLine, options: (a.options || []).map((o) => o.displayValue), changed: false });
      }
    } catch (e) { console.warn(e); }
    renderFields(p);
  }
}
function renderFields(p) {
  const v = V.get(p.id); if (!v) return;
  v.forms.innerHTML = '';
  for (const f of p.fields || []) {
    let el;
    if (f.kind === 'check') {
      el = document.createElement('input'); el.type = 'checkbox'; el.className = 'form-field check'; el.checked = !!f.value;
      el.onchange = () => { pushUndo(); f.value = el.checked; f.changed = true; };
    } else if (f.kind === 'choice') {
      el = document.createElement('select'); el.className = 'form-field';
      for (const o of ['', ...f.options]) { const op = document.createElement('option'); op.textContent = o; el.appendChild(op); }
      el.value = f.value || '';
      el.onchange = () => { pushUndo(); f.value = el.value; f.changed = true; };
    } else {
      el = document.createElement(f.multiline ? 'textarea' : 'input'); el.className = 'form-field';
      el.value = f.value || ''; el.spellcheck = false;
      let snap = null;
      el.onfocus = () => { snap = snapshot(); };
      el.oninput = () => { f.value = el.value; f.changed = true; };
      el.onchange = () => { if (snap) pushUndo(snap); snap = null; };
      if (f.multiline) el.style.resize = 'none';
    }
    const [x, y, w, h] = f.rect;
    Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', fontSize: Math.min(h * (f.multiline ? 0.5 : 0.72), 14) + 'px' });
    if (f.kind === 'check') el.style.fontSize = h * 0.8 + 'px';
    v.forms.appendChild(el);
  }
}

// ---------------------------------------------------------------------
//  Montagem das páginas na tela
// ---------------------------------------------------------------------
let observer;
const visible = new Set();
function rebuildPages() {
  const viewer = $('#viewer');
  const keep = S.pages[S.cur]?.id;
  const wrap = $('#pagesWrap');
  observer?.disconnect(); visible.clear();
  V.forEach((v) => v.task?.cancel());
  V.clear(); wrap.innerHTML = '';
  observer = new IntersectionObserver((ents) => {
    for (const e of ents) {
      const id = e.target.dataset.id;
      if (e.isIntersecting) { visible.add(id); const p = pageById(id); if (p) renderCanvas(p); }
      else {
        visible.delete(id);
        const v = [...V.values()].find((x) => x.el === e.target);
        if (v && v.canvas && S.pages.length > 4) { v.task?.cancel(); v.canvas.remove(); v.canvas = null; v.rz = 0; }
      }
    }
  }, { root: viewer, rootMargin: '1200px 0px' });

  S.pages.forEach((p, i) => {
    const el = document.createElement('div'); el.className = 'page'; el.dataset.id = p.id;
    const layer = document.createElement('div'); layer.className = 'layer';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.classList.add('ink');
    const html = document.createElement('div'); html.className = 'html';
    const forms = document.createElement('div'); forms.className = 'forms';
    const hits = document.createElement('div'); hits.className = 'hits';
    const over = document.createElement('div'); over.className = 'over';
    layer.append(svg, html, forms, hits, over);
    const label = document.createElement('div'); label.className = 'page-label'; label.textContent = i + 1;
    el.append(layer, label);
    wrap.appendChild(el);
    V.set(p.id, { el, layer, svg, html, forms, hits, over, canvas: null, rz: 0, task: null });
    sizePage(p);
    renderAnnots(p);
    renderFields(p);
    observer.observe(el);
  });
  $('#pageCount').textContent = '/ ' + S.pages.length;
  buildThumbs();
  if (S.tool === 'edittext') buildTextHits();
  const idx = Math.max(0, S.pages.findIndex((p) => p.id === keep));
  requestAnimationFrame(() => { if (idx > 0) scrollToPage(idx, false); updateCurrentPage(); });
}

function sizePage(p) {
  const v = V.get(p.id); if (!v) return;
  const { w, h } = viewSize(p);
  v.el.style.width = w * S.zoom + 'px'; v.el.style.height = h * S.zoom + 'px';
  Object.assign(v.layer.style, { width: w + 'px', height: h + 'px', transform: `scale(${S.zoom})` });
  v.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  v.svg.setAttribute('width', w); v.svg.setAttribute('height', h);
}

async function getPdfPage(p) { return S.sources[p.src].pdf.getPage(p.index + 1); }

async function renderCanvas(p) {
  const v = V.get(p.id); if (!v) return;
  const z = S.zoom;
  if (v.rz === z) return;
  v.rz = z;
  const { w, h } = viewSize(p);
  let scale = z * (window.devicePixelRatio || 1);
  const maxPx = 7e6;
  if (w * h * scale * scale > maxPx) scale = Math.sqrt(maxPx / (w * h));
  const canvas = document.createElement('canvas'); canvas.className = 'pdf';
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (p.src == null) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  } else {
    try {
      const page = await getPdfPage(p);
      if (v.rz !== z) return;
      const vp = page.getViewport({ scale, rotation: totalRot(p) });
      v.task?.cancel();
      const task = page.render({
        canvasContext: ctx, viewport: vp,
        annotationMode: p.src === 0 ? pdfjsLib.AnnotationMode.ENABLE_FORMS : pdfjsLib.AnnotationMode.ENABLE,
      });
      v.task = task;
      await task.promise;
    } catch (e) {
      if (e?.name !== 'RenderingCancelledException') console.warn(e);
      if (v.rz === z) v.rz = 0;
      return;
    }
  }
  if (v.rz !== z || V.get(p.id) !== v) return;
  if (v.canvas) v.canvas.replaceWith(canvas); else v.layer.prepend(canvas);
  v.canvas = canvas;
}

// ---------------------------------------------------------------------
//  Zoom
// ---------------------------------------------------------------------
function fitZoom() {
  const viewer = $('#viewer');
  const maxW = Math.max(...S.pages.map((p) => viewSize(p).w), 300);
  return clamp((viewer.clientWidth - 56) / maxW, 0.3, 2.2);
}
let rerenderT;
function setZoom(z, cx, cy) {
  z = clamp(z, 0.25, 6);
  if (!S.pages.length || Math.abs(z - S.zoom) < 1e-4) return;
  const viewer = $('#viewer');
  const vr = viewer.getBoundingClientRect();
  if (cx == null) { cx = vr.left + vr.width / 2; cy = vr.top + vr.height / 2; }
  // página sob o ponto (âncora)
  let anchor = null;
  for (const p of S.pages) {
    const r = V.get(p.id).el.getBoundingClientRect();
    if (cy >= r.top - 9 && cy <= r.bottom + 9) { anchor = { p, fx: (cx - r.left) / r.width, fy: (cy - r.top) / r.height }; break; }
  }
  S.zoom = z;
  document.documentElement.style.setProperty('--iz', 1 / z);
  S.pages.forEach(sizePage);
  if (anchor) {
    const v = V.get(anchor.p.id);
    viewer.scrollLeft = v.el.offsetLeft + anchor.fx * v.el.offsetWidth - (cx - vr.left);
    viewer.scrollTop = v.el.offsetTop + anchor.fy * v.el.offsetHeight - (cy - vr.top);
  }
  $('#zoomLabel').textContent = Math.round(z * 100) + '%';
  renderSelection();
  clearTimeout(rerenderT);
  rerenderT = setTimeout(() => S.pages.forEach((p) => visible.has(p.id) && renderCanvas(p)), 180);
}
function applyZoomLabel() {
  $('#zoomLabel').textContent = Math.round(S.zoom * 100) + '%';
  document.documentElement.style.setProperty('--iz', 1 / S.zoom);
}

// ---------------------------------------------------------------------
//  Navegação
// ---------------------------------------------------------------------
function updateCurrentPage() {
  const viewer = $('#viewer');
  const mid = viewer.getBoundingClientRect().top + viewer.clientHeight * 0.35;
  let best = 0, bestD = Infinity;
  S.pages.forEach((p, i) => {
    const r = V.get(p.id)?.el.getBoundingClientRect(); if (!r) return;
    const d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best !== S.cur || $('#pageInput').value != best + 1) {
    S.cur = best; $('#pageInput').value = best + 1;
    $$('.thumb').forEach((t, i) => t.classList.toggle('current', i === best));
    $$('.thumb')[best]?.scrollIntoView({ block: 'nearest' });
  }
}
function scrollToPage(i, smooth = true) {
  const p = S.pages[i]; if (!p) return;
  const v = V.get(p.id);
  $('#viewer').scrollTo({ top: v.el.offsetTop - 16, behavior: smooth ? 'smooth' : 'auto' });
}

// ---------------------------------------------------------------------
//  Miniaturas e organização de páginas
// ---------------------------------------------------------------------
let thumbGen = 0;
async function buildThumbs() {
  const gen = ++thumbGen;
  const box = $('#thumbs'); box.innerHTML = '';
  const items = S.pages.map((p, i) => {
    const t = document.createElement('div'); t.className = 'thumb' + (i === S.cur ? ' current' : '');
    const { w, h } = viewSize(p);
    const c = document.createElement('canvas');
    const tw = 140, th = Math.round((tw * h) / w);
    c.width = tw * 2; c.height = th * 2; c.style.width = tw + 'px'; c.style.height = th + 'px';
    t.appendChild(c);
    const num = document.createElement('div'); num.className = 'num'; num.textContent = i + 1; t.appendChild(num);
    const acts = document.createElement('div'); acts.className = 'thumb-actions';
    acts.innerHTML = `
      <button data-pa="rotl" title="Girar para a esquerda">${icon('rotl')}</button>
      <button data-pa="rotr" title="Girar para a direita">${icon('rotr')}</button>
      <button data-pa="up" title="Mover para cima">${icon('up')}</button>
      <button data-pa="down" title="Mover para baixo">${icon('down')}</button>
      <button data-pa="dup" title="Duplicar página">${icon('copy')}</button>
      <button data-pa="del" class="danger" title="Apagar página">${icon('trash')}</button>`;
    t.appendChild(acts);
    c.onclick = () => scrollToPage(i);
    acts.onclick = (e) => { const b = e.target.closest('[data-pa]'); if (b) pageAction(i, b.dataset.pa); };
    box.appendChild(t);
    return { p, c };
  });
  for (const { p, c } of items) {
    if (gen !== thumbGen) return;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    if (p.src == null) continue;
    try {
      const page = await getPdfPage(p);
      const vp = page.getViewport({ scale: c.width / viewSize(p).w, rotation: totalRot(p) });
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    } catch {}
  }
}

function transformAnnots(p, fn) {
  // fn: ponto na página antiga -> ponto na nova
  for (const a of p.annots) {
    if (a.type === 'ink') a.pts = a.pts.map((q) => [...fn(q[0], q[1]), q[2]]);
    else if (a.type === 'shape') { [a.x1, a.y1] = fn(a.x1, a.y1); [a.x2, a.y2] = fn(a.x2, a.y2); }
    else if (a.type === 'rect') {
      const c1 = fn(a.x, a.y), c2 = fn(a.x + a.w, a.y + a.h);
      a.x = Math.min(c1[0], c2[0]); a.y = Math.min(c1[1], c2[1]); a.w = Math.abs(c2[0] - c1[0]); a.h = Math.abs(c2[1] - c1[1]);
    } else {
      const w = a.type === 'text' ? a._w || 0 : a.w, h = a.type === 'text' ? a._h || 0 : a.h;
      const c = fn(a.x + w / 2, a.y + h / 2); a.x = c[0] - w / 2; a.y = c[1] - h / 2;
    }
  }
  for (const f of p.fields || []) {
    const [x, y, w, h] = f.rect;
    const c1 = fn(x, y), c2 = fn(x + w, y + h);
    f.rect = [Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]), Math.abs(c2[0] - c1[0]), Math.abs(c2[1] - c1[1])];
  }
}
function cloneWithNewIds(p) {
  const c = structuredClone(p); c.id = uid(); c.annots.forEach((a) => (a.id = uid()));
  if (c.src === 0 && c.fields) c.fields = []; // campos ficam só na página original
  return c;
}
function pageAction(i, act) {
  commitEdit();
  const p = S.pages[i]; if (!p) return;
  const snap = snapshot();
  if (act === 'rotl' || act === 'rotr') {
    const { w, h } = viewSize(p);
    if (act === 'rotr') { p.rot = (p.rot + 90) % 360; transformAnnots(p, (x, y) => [h - y, x]); }
    else { p.rot = (p.rot + 270) % 360; transformAnnots(p, (x, y) => [y, w - x]); }
  } else if (act === 'up') { if (i === 0) return; [S.pages[i - 1], S.pages[i]] = [S.pages[i], S.pages[i - 1]]; S.cur = i - 1; }
  else if (act === 'down') { if (i >= S.pages.length - 1) return; [S.pages[i + 1], S.pages[i]] = [S.pages[i], S.pages[i + 1]]; S.cur = i + 1; }
  else if (act === 'dup') { S.pages.splice(i + 1, 0, cloneWithNewIds(p)); }
  else if (act === 'del') {
    if (S.pages.length === 1) return toast('O documento precisa ter pelo menos uma página.');
    S.pages.splice(i, 1);
  }
  pushUndo(snap);
  rebuildPages();
}
function addBlankPage() {
  if (!S.pages.length) return newDocument();
  commitEdit();
  const snap = snapshot();
  S.pages.splice(S.cur + 1, 0, blankPage(S.pages[S.cur]));
  pushUndo(snap); rebuildPages();
  setTimeout(() => scrollToPage(S.cur + 1), 60);
}

// ---------------------------------------------------------------------
//  Desenho das anotações
// ---------------------------------------------------------------------
function strokeOpts(a) {
  return {
    size: a.size * (a.pressure ? 1.25 : 1), thinning: a.pressure ? 0.6 : 0.45, smoothing: 0.62, streamline: 0.42,
    simulatePressure: !a.pressure, last: true,
  };
}
function outlineOf(a) {
  const pts = a.pts.length === 1 ? [a.pts[0], [a.pts[0][0] + 0.1, a.pts[0][1] + 0.1, a.pts[0][2]]] : a.pts;
  return getStroke(pts, strokeOpts(a));
}
const fx = (n) => Math.round(n * 100) / 100;
function outlinePath(pts, map = (x, y) => [x, y]) {
  if (!pts.length) return '';
  const m = pts.map((q) => map(q[0], q[1]));
  let d = `M${fx(m[0][0])} ${fx(m[0][1])}Q`;
  for (let i = 0; i < m.length; i++) {
    const a = m[i], b = m[(i + 1) % m.length];
    d += `${fx(a[0])} ${fx(a[1])} ${fx((a[0] + b[0]) / 2)} ${fx((a[1] + b[1]) / 2)} `;
  }
  return d + 'Z';
}
function polyPath(pts, map = (x, y) => [x, y]) {
  return pts.map((q, i) => { const [x, y] = map(q[0], q[1]); return (i ? 'L' : 'M') + fx(x) + ' ' + fx(y); }).join('');
}
function arrowHead(a) {
  const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1), L = Math.max(10, a.size * 4.5);
  return [[a.x2, a.y2], [a.x2 - L * Math.cos(ang - 0.45), a.y2 - L * Math.sin(ang - 0.45)], [a.x2 - L * Math.cos(ang + 0.45), a.y2 - L * Math.sin(ang + 0.45)]];
}
const K = 0.5523;
// formas como comandos de caminho (para tela e PDF)
function shapeCmds(a) {
  const x = Math.min(a.x1, a.x2), y = Math.min(a.y1, a.y2), w = Math.abs(a.x2 - a.x1), h = Math.abs(a.y2 - a.y1);
  switch (a.kind) {
    case 'rect': return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
    case 'ellipse': case 'dot': {
      const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
      return [['M', cx + rx, cy], ['C', cx + rx, cy + ry * K, cx + rx * K, cy + ry, cx, cy + ry], ['C', cx - rx * K, cy + ry, cx - rx, cy + ry * K, cx - rx, cy],
        ['C', cx - rx, cy - ry * K, cx - rx * K, cy - ry, cx, cy - ry], ['C', cx + rx * K, cy - ry, cx + rx, cy - ry * K, cx + rx, cy], ['Z']];
    }
    case 'line': case 'arrow': return [['M', a.x1, a.y1], ['L', a.x2, a.y2]];
    case 'check': return [['M', x + w * 0.08, y + h * 0.55], ['L', x + w * 0.38, y + h * 0.88], ['L', x + w * 0.94, y + h * 0.12]];
    case 'cross': return [['M', x + w * 0.12, y + h * 0.12], ['L', x + w * 0.88, y + h * 0.88], ['M', x + w * 0.88, y + h * 0.12], ['L', x + w * 0.12, y + h * 0.88]];
  }
  return [];
}
function cmdsToPath(cmds, map = (x, y) => [x, y]) {
  let d = '';
  for (const c of cmds) {
    if (c[0] === 'Z') { d += 'Z'; continue; }
    d += c[0];
    for (let i = 1; i < c.length; i += 2) { const [X, Y] = map(c[i], c[i + 1]); d += fx(X) + ' ' + fx(Y) + ' '; }
  }
  return d;
}
function svgFor(a) {
  if (a.type === 'ink') {
    if (a.hl) return `<path d="${polyPath(a.pts)}" fill="none" stroke="${a.color}" stroke-width="${a.size}" stroke-linecap="${a.cap || 'round'}" stroke-linejoin="round" opacity="0.45" style="mix-blend-mode:multiply"/>`;
    return `<path d="${outlinePath(outlineOf(a))}" fill="${a.color}"/>`;
  }
  if (a.type === 'rect') {
    const extra = a.hl ? ' opacity="0.45" style="mix-blend-mode:multiply"' : '';
    return `<rect x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}" fill="${a.color}"${extra}/>`;
  }
  if (a.type === 'shape') {
    const d = cmdsToPath(shapeCmds(a));
    if (a.kind === 'dot') return `<path d="${d}" fill="${a.color}"/>`;
    let s = `<path d="${d}" fill="${a.fill ? a.color : 'none'}" ${a.fill ? 'fill-opacity="0.25"' : ''} stroke="${a.color}" stroke-width="${a.size}" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (a.kind === 'arrow') s += `<path d="${polyPath(arrowHead(a))}Z" fill="${a.color}"/>`;
    return s;
  }
  return '';
}
function htmlFor(a) {
  if (a.type === 'image') {
    const d = document.createElement('div'); d.className = 'annot-img';
    Object.assign(d.style, { left: a.x + 'px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' });
    const img = document.createElement('img'); img.src = a.src; img.draggable = false; d.appendChild(img);
    return d;
  }
  const d = document.createElement('div');
  d.className = 'annot-text' + (a.bg ? ' note' : '') + (a.stamp ? ' stampbox' : '');
  styleText(d, a);
  d.textContent = a.text;
  return d;
}
function styleText(d, a) {
  const f = FONTS[a.font] || FONTS.helv;
  Object.assign(d.style, {
    left: a.x + 'px', top: a.y + 'px', fontFamily: f.css, fontWeight: f.weight || 400,
    fontSize: a.size + 'px', color: a.color, background: a.bg || 'transparent',
  });
}
function renderAnnots(p) {
  const v = V.get(p.id); if (!v) return;
  let svg = '';
  v.html.querySelectorAll(':scope > :not(.editing)').forEach((e) => e.remove());
  const texts = [];
  for (const a of p.annots) {
    if (a.type === 'text' || a.type === 'image') {
      if (S.editing && S.editing.a.id === a.id) continue;
      const el = htmlFor(a); v.html.appendChild(el);
      if (a.type === 'text') texts.push([a, el]);
    } else svg += svgFor(a);
  }
  v.svg.innerHTML = svg + '<g class="live"></g>';
  for (const [a, el] of texts) { a._w = el.offsetWidth; a._h = el.offsetHeight; }
  if (S.sel?.pageId === p.id) renderSelection();
}

// ---------------------------------------------------------------------
//  Geometria das anotações (seleção, borracha)
// ---------------------------------------------------------------------
function bboxOf(a) {
  if (a.type === 'ink') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of a.pts) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
    const r = a.size / 2; return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
  }
  if (a.type === 'shape') {
    const r = a.kind === 'arrow' ? Math.max(10, a.size * 4.5) / 2 : a.size / 2;
    const x0 = Math.min(a.x1, a.x2), y0 = Math.min(a.y1, a.y2);
    return { x: x0 - r, y: y0 - r, w: Math.abs(a.x2 - a.x1) + 2 * r, h: Math.abs(a.y2 - a.y1) + 2 * r };
  }
  if (a.type === 'text') return { x: a.x, y: a.y, w: a._w || 20, h: a._h || a.size * LINE_H };
  return { x: a.x, y: a.y, w: a.w, h: a.h };
}
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = clamp(t, 0, 1);
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function hitsAnnot(a, x, y, tol) {
  const P = [x, y];
  if (a.type === 'ink') {
    const r = tol + a.size / 2;
    if (a.pts.length === 1) return dist(P, a.pts[0]) <= r;
    for (let i = 1; i < a.pts.length; i++) if (segDist(P, a.pts[i - 1], a.pts[i]) <= r) return true;
    return false;
  }
  if (a.type === 'shape' && (a.kind === 'line' || a.kind === 'arrow')) return segDist(P, [a.x1, a.y1], [a.x2, a.y2]) <= tol + a.size / 2 + 2;
  const b = bboxOf(a);
  return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
}
function annotAt(p, x, y, tol) {
  for (let i = p.annots.length - 1; i >= 0; i--) if (hitsAnnot(p.annots[i], x, y, tol)) return p.annots[i];
  return null;
}
function moveAnnot(a, dx, dy) {
  if (a.type === 'ink') a.pts = a.pts.map((q) => [q[0] + dx, q[1] + dy, q[2]]);
  else if (a.type === 'shape') { a.x1 += dx; a.x2 += dx; a.y1 += dy; a.y2 += dy; }
  else { a.x += dx; a.y += dy; }
}
function scaleAnnot(a, o, ox, oy, sx, sy) {
  // o = cópia original; escala em torno de (ox, oy)
  const X = (x) => ox + (x - ox) * sx, Y = (y) => oy + (y - oy) * sy;
  if (a.type === 'ink') { a.pts = o.pts.map((q) => [X(q[0]), Y(q[1]), q[2]]); a.size = Math.max(0.5, o.size * Math.sqrt(sx * sy)); }
  else if (a.type === 'shape') { a.x1 = X(o.x1); a.x2 = X(o.x2); a.y1 = Y(o.y1); a.y2 = Y(o.y2); }
  else if (a.type === 'text') { a.size = clamp(o.size * sx, 4, 300); }
  else { a.x = X(o.x); a.y = Y(o.y); a.w = Math.max(4, o.w * sx); a.h = Math.max(4, o.h * sy); }
}

// ---------------------------------------------------------------------
//  Seleção
// ---------------------------------------------------------------------
function selected() {
  if (!S.sel) return null;
  const p = pageById(S.sel.pageId); if (!p) return null;
  const a = p.annots.find((x) => x.id === S.sel.id);
  return a ? { p, a } : null;
}
function select(p, a) {
  S.sel = a ? { pageId: p.id, id: a.id } : null;
  S.pages.forEach((q) => { const v = V.get(q.id); v && $$('.sel-box', v.over).forEach((e) => e.remove()); });
  renderSelection();
  if (S.tool === 'select') renderPropbar();
}
function renderSelection() {
  $$('.sel-box').forEach((e) => e.remove());
  const s = selected();
  if (!s) { hideSelBar(); return; }
  const v = V.get(s.p.id); if (!v) return;
  const b = bboxOf(s.a);
  const box = document.createElement('div'); box.className = 'sel-box';
  const pad = 4;
  Object.assign(box.style, { left: b.x - pad + 'px', top: b.y - pad + 'px', width: b.w + 2 * pad + 'px', height: b.h + 2 * pad + 'px' });
  const hnd = document.createElement('div'); hnd.className = 'handle'; box.appendChild(hnd);
  v.over.appendChild(box);
  const r = box.getBoundingClientRect();
  const bar = $('#selBar'); bar.hidden = false;
  const bw = bar.offsetWidth;
  bar.style.left = clamp(r.left + r.width / 2 - bw / 2, 8, innerWidth - bw - 8) + 'px';
  bar.style.top = (r.top > 140 ? r.top - 58 : r.bottom + 22) + 'px';
}
function hideSelBar() { $('#selBar').hidden = true; }
function deleteSelected() {
  const s = selected(); if (!s) return;
  pushUndo(); s.p.annots = s.p.annots.filter((a) => a !== s.a); S.sel = null; renderAnnots(s.p); hideSelBar();
}
function selAction(act) {
  const s = selected(); if (!s) return;
  if (act === 'delete') return deleteSelected();
  pushUndo();
  if (act === 'dup') {
    const c = structuredClone(s.a); c.id = uid(); moveAnnot(c, 14, 14); s.p.annots.push(c); S.sel.id = c.id;
  } else if (act === 'front') {
    s.p.annots = s.p.annots.filter((a) => a !== s.a); s.p.annots.push(s.a);
  }
  renderAnnots(s.p);
}
function applyColorToSelection(color) {
  const s = selected(); if (!s || s.a.type === 'image') return;
  pushUndo(); s.a.color = color; renderAnnots(s.p);
}

// ---------------------------------------------------------------------
//  Edição de caixas de texto
// ---------------------------------------------------------------------
function startEdit(p, a, before, selectAll = false) {
  commitEdit();
  const v = V.get(p.id);
  // remove o elemento renderizado e cria o editável
  renderAnnots(p);
  const idx = p.annots.indexOf(a);
  const els = $$('.annot-text', v.html);
  const textAnnots = p.annots.filter((x) => x.type === 'text' || x.type === 'image');
  const oldEl = v.html.children[textAnnots.indexOf(a)];
  const el = document.createElement('div');
  el.className = 'annot-text editing' + (a.bg ? ' note' : '') + (a.stamp ? ' stampbox' : '');
  el.contentEditable = 'plaintext-only';
  el.spellcheck = false;
  styleText(el, a);
  el.textContent = a.text;
  if (oldEl && els.includes(oldEl)) oldEl.replaceWith(el); else v.html.appendChild(el);
  S.editing = { pageId: p.id, a, el, before: before || snapshot() };
  void idx;
  el.addEventListener('input', () => { a.text = el.innerText.replace(/\n$/, ''); a._w = el.offsetWidth; a._h = el.offsetHeight; });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); commitEdit(); } e.stopPropagation(); });
  requestAnimationFrame(() => {
    el.focus();
    const range = document.createRange(); range.selectNodeContents(el);
    if (!selectAll) range.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  });
  S.sel = null; hideSelBar();
  renderPropbar();
}
function commitEdit() {
  const E = S.editing; if (!E) return;
  S.editing = null;
  const p = pageById(E.pageId);
  E.a.text = E.el.innerText.replace(/\n$/, '');
  E.el.remove();
  if (!p) return;
  const beforeA = E.before.find((q) => q.id === p.id)?.annots.find((q) => q.id === E.a.id);
  if (!E.a.text.trim()) {
    p.annots = p.annots.filter((x) => x !== E.a);
    if (beforeA) pushUndo(E.before);
    else if (E.extraChange) pushUndo(E.before);
  } else if (!beforeA || beforeA.text !== E.a.text || E.extraChange) pushUndo(E.before);
  renderAnnots(p);
  if (S.tool === 'text' || S.tool === 'note' || S.tool === 'edittext') renderPropbar();
}
function placeText(p, x, y, opts = {}) {
  const pr = S.props.text;
  const font = opts.font || pr.font, size = opts.size || pr.size;
  let ty = y - size * 0.6;
  if (!opts.bg && pr.snapLine && !opts.noSnap) {
    const line = findLineNear(p, x, y);
    if (line != null) ty = line - 1.5 - baselineOffset(font, size);
  }
  const before = snapshot();
  const a = { id: uid(), type: 'text', x, y: ty, text: opts.text || '', font, size, color: opts.color || pr.color, bg: opts.bg || null };
  p.annots.push(a);
  startEdit(p, a, before, !!opts.text);
  if (opts.extra) S.editing.extraChange = true;
  return a;
}

// Procura uma linha impressa (sublinhado de formulário) perto do toque
function findLineNear(p, x, y) {
  const v = V.get(p.id); const c = v?.canvas; if (!c) return null;
  const { w } = viewSize(p);
  const k = c.width / w;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const sx = Math.round(clamp(x, 0, w) * k), sw = Math.round(Math.min(70, w - x) * k);
  if (sw < 8) return null;
  const y0 = Math.round((y - 8) * k), y1 = Math.round((y + 24) * k);
  if (y0 < 0 || y1 > c.height) return null;
  let data;
  try { data = ctx.getImageData(sx, y0, sw, y1 - y0).data; } catch { return null; }
  for (let row = 0; row < y1 - y0; row++) {
    let dark = 0;
    for (let col = 0; col < sw; col++) {
      const i = (row * sw + col) * 4;
      if (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11 < 150) dark++;
    }
    if (dark / sw > 0.8) {
      const ly = (y0 + row) / k;
      if (ly > y - 4) return ly;
    }
  }
  return null;
}

// ---------------------------------------------------------------------
//  Texto existente do PDF (busca, marcador inteligente, editar texto)
// ---------------------------------------------------------------------
async function textItems(p) {
  if (p.src == null) return [];
  const key = p.src + ':' + p.index + ':' + totalRot(p);
  if (textCache.has(key)) return textCache.get(key);
  const prom = (async () => {
    const page = await getPdfPage(p);
    const vp = page.getViewport({ scale: 1, rotation: totalRot(p) });
    const tc = await page.getTextContent();
    const out = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      const fh = Math.hypot(tx[2], tx[3]);
      const ang = Math.atan2(tx[1], tx[0]);
      const dir = [Math.cos(ang), Math.sin(ang)], up = [dir[1], -dir[0]];
      const o = [tx[4], tx[5]], wd = it.width;
      const pts = [
        [o[0] - up[0] * fh * 0.22, o[1] - up[1] * fh * 0.22],
        [o[0] + dir[0] * wd - up[0] * fh * 0.22, o[1] + dir[1] * wd - up[1] * fh * 0.22],
        [o[0] + up[0] * fh * 0.95, o[1] + up[1] * fh * 0.95],
        [o[0] + dir[0] * wd + up[0] * fh * 0.95, o[1] + dir[1] * wd + up[1] * fh * 0.95],
      ];
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const fam = tc.styles[it.fontName]?.fontFamily || 'sans-serif';
      const fname = (it.fontName + ' ' + fam).toLowerCase();
      out.push({
        str: it.str, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
        fh, baseX: o[0], baseY: o[1], horizontal: Math.abs(ang) < 0.02,
        font: /mono|courier/.test(fname) ? 'courier' : /serif/.test(fam) && !/sans/.test(fam) ? 'times' : /bold|black|heavy/.test(fname) ? 'helvb' : 'helv',
      });
    }
    return out;
  })();
  textCache.set(key, prom);
  return prom;
}

async function buildTextHits() {
  for (const p of S.pages) {
    const v = V.get(p.id); if (!v) continue;
    v.hits.innerHTML = '';
    if (S.tool !== 'edittext') continue;
    const items = await textItems(p);
    if (S.tool !== 'edittext') return;
    items.forEach((it, i) => {
      if (!it.horizontal || it.edited) return;
      const d = document.createElement('div'); d.className = 'text-hit'; d.dataset.i = i;
      Object.assign(d.style, { left: it.x + 'px', top: it.y + 'px', width: it.w + 'px', height: it.h + 'px' });
      v.hits.appendChild(d);
    });
  }
}
function paperColor(p, x, y, w, h) {
  const c = V.get(p.id)?.canvas; if (!c) return '#ffffff';
  const k = c.width / viewSize(p).w;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let best = [255, 255, 255], bestL = -1;
  for (const [px, py] of [[x - 3, y + h / 2], [x + w + 3, y + h / 2], [x + w / 2, y - 2], [x + w / 2, y + h + 2], [x + 2, y + 1]]) {
    try {
      const d = ctx.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data;
      const L = d[0] + d[1] + d[2];
      if (L > bestL) { bestL = L; best = d; }
    } catch {}
  }
  return '#' + [best[0], best[1], best[2]].map((n) => n.toString(16).padStart(2, '0')).join('');
}
async function editPdfText(p, i) {
  const items = await textItems(p); const it = items[i]; if (!it) return;
  const before = snapshot();
  it.edited = true;
  const pad = 1.2;
  p.annots.push({ id: uid(), type: 'rect', x: it.x - pad, y: it.y - pad, w: it.w + 2 * pad, h: it.h + 2 * pad, color: paperColor(p, it.x, it.y, it.w, it.h) });
  const a = { id: uid(), type: 'text', x: it.baseX, y: it.baseY - baselineOffset(it.font, it.fh), text: it.str, font: it.font, size: Math.round(it.fh * 10) / 10, color: '#000000', bg: null };
  p.annots.push(a);
  startEdit(p, a, before, false);
  S.editing.extraChange = true;
  buildTextHits();
}

// Marcador que gruda no texto / fica reto
async function finishHighlight(p, a) {
  const pr = S.props.highlight;
  const xs = a.pts.map((q) => q[0]), ys = a.pts.map((q) => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  if (pr.snap && x1 - x0 > 4) {
    const items = (await textItems(p)).filter((it) => it.horizontal);
    const hit = items.filter((it) => it.y - 2 <= y1 && it.y + it.h + 2 >= y0 && it.x < x1 && it.x + it.w > x0 && (y1 - y0 > it.h * 1.5 || (my >= it.y - 3 && my <= it.y + it.h + 3)));
    if (hit.length) {
      // agrupa por linha
      const lines = [];
      for (const it of hit.sort((m, n) => m.y - n.y)) {
        const sx = Math.max(it.x, x0), ex = Math.min(it.x + it.w, x1);
        // estende para pegar a palavra inteira quando o traço começa/termina no meio dela
        const L = lines.find((l) => Math.abs(l.y + l.h / 2 - (it.y + it.h / 2)) < it.h * 0.45);
        if (L) { L.x0 = Math.min(L.x0, sx); L.x1 = Math.max(L.x1, ex); L.y = Math.min(L.y, it.y); L.h = Math.max(L.h, it.h); }
        else lines.push({ x0: sx, x1: ex, y: it.y, h: it.h });
      }
      return lines.filter((l) => l.x1 - l.x0 > 1).map((l) => ({ id: uid(), type: 'rect', hl: true, x: l.x0, y: l.y, w: l.x1 - l.x0, h: l.h, color: a.color }));
    }
  }
  if (pr.snap && y1 - y0 < Math.max(a.size * 0.9, (x1 - x0) * 0.18)) {
    // traço praticamente horizontal: fica retinho
    return [{ ...a, pts: [[x0, my, 0.5], [x1, my, 0.5]], cap: 'butt' }];
  }
  return [a];
}

// ---------------------------------------------------------------------
//  Reconhecimento de formas ("segure para ficar perfeito")
// ---------------------------------------------------------------------
function recognizeShape(pts) {
  const P = pts.map((q) => [q[0], q[1]]);
  if (P.length < 4) return null;
  let len = 0; for (let i = 1; i < P.length; i++) len += dist(P[i - 1], P[i]);
  const s = P[0], e = P[P.length - 1], chord = dist(s, e);
  const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
  const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
  const bw = bx1 - bx0, bh = by1 - by0;
  if (len < 18) return null;
  if (chord > 0.86 * len) {
    let [x1, y1] = s, [x2, y2] = e;
    const ang = Math.atan2(y2 - y1, x2 - x1), L = chord;
    const snapA = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
    if (Math.abs(ang - snapA) < 0.1) { x2 = x1 + L * Math.cos(snapA); y2 = y1 + L * Math.sin(snapA); }
    return { kind: 'line', x1, y1, x2, y2 };
  }
  if (chord < Math.max(22, 0.3 * Math.max(bw, bh)) && bw > 12 && bh > 12) {
    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2, rx = bw / 2, ry = bh / 2;
    let eE = 0, eR = 0;
    for (const [x, y] of P) {
      eE += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1);
      eR += Math.min(Math.abs(x - bx0), Math.abs(x - bx1), Math.abs(y - by0), Math.abs(y - by1)) / Math.min(rx, ry);
    }
    eE /= P.length; eR /= P.length;
    let w = bw, h = bh;
    if (Math.abs(bw - bh) < 0.12 * Math.max(bw, bh)) w = h = (bw + bh) / 2;
    return { kind: eR < eE * 0.9 ? 'rect' : 'ellipse', x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2 };
  }
  return null;
}

// ---------------------------------------------------------------------
//  Escrita mágica (letra à mão -> letra bonita)
// ---------------------------------------------------------------------
let ocrPromise = null;
function getOcr() {
  if (!ocrPromise) {
    ocrPromise = (async () => {
      const w = await createWorker('por', 1, {
        workerPath: abs('vendor/tess/worker.min.js'), corePath: abs('vendor/tess/'), langPath: abs('vendor/tess'),
        workerBlobURL: false, cacheMethod: 'none', gzip: false,
      });
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })();
    ocrPromise.catch(() => { ocrPromise = null; });
  }
  return ocrPromise;
}
const M = { pageId: null, ids: [], timer: null, job: 0, font: null };
function magicAnnots() {
  const p = pageById(M.pageId); if (!p) return { p: null, list: [] };
  return { p, list: p.annots.filter((a) => M.ids.includes(a.id)) };
}
function magicBBox(list) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of list) { const b = bboxOf(a); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function magicAddStroke(p, a) {
  if (M.pageId && M.pageId !== p.id) closeMagic();
  M.pageId = p.id; M.ids.push(a.id);
  $('#magicPop').hidden = true; M.job++;
  drawMagicBox();
  clearTimeout(M.timer);
  M.timer = setTimeout(runMagic, 1400);
}
function magicPenDown() { clearTimeout(M.timer); }
function drawMagicBox() {
  $$('.magic-box').forEach((e) => e.remove());
  const { p, list } = magicAnnots(); if (!p || !list.length) return;
  const b = magicBBox(list), v = V.get(p.id);
  const d = document.createElement('div'); d.className = 'magic-box';
  Object.assign(d.style, { left: b.x - 6 + 'px', top: b.y - 6 + 'px', width: b.w + 12 + 'px', height: b.h + 12 + 'px' });
  v.over.appendChild(d);
}
function closeMagic() {
  clearTimeout(M.timer); M.job++;
  M.pageId = null; M.ids = [];
  $('#magicPop').hidden = true;
  $$('.magic-box').forEach((e) => e.remove());
}
function strokesToCanvas(list, b, targetLineH = 70) {
  // escreve os traços em preto sobre branco para o reconhecimento
  const lines = Math.max(1, Math.round(b.h / 60));
  const k = clamp(targetLineH / (b.h / lines), 0.5, 6);
  const pad = 24;
  const c = document.createElement('canvas');
  c.width = Math.ceil(b.w * k + pad * 2); c.height = Math.ceil(b.h * k + pad * 2);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000';
  for (const a of list) {
    const o = outlineOf({ ...a, size: Math.max(a.size, 2.2) });
    ctx.fill(new Path2D(outlinePath(o, (x, y) => [(x - b.x) * k + pad, (y - b.y) * k + pad])));
  }
  return c;
}
async function runMagic() {
  const { p, list } = magicAnnots(); if (!p || !list.length) return;
  const job = ++M.job;
  const b = magicBBox(list);
  showMagicPop(p, b, null);
  try {
    const ocr = await getOcr();
    if (job !== M.job) return;
    const { data } = await ocr.recognize(strokesToCanvas(list, b));
    if (job !== M.job) return;
    let text = (data.text || '').split('\n').map((l) => l.replace(/[|_~`^]+/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    showMagicPop(p, b, text);
  } catch (e) {
    console.error(e);
    if (job !== M.job) return;
    showMagicPop(p, b, '');
    toast('Não consegui ler a escrita. Digite o texto na caixa.');
  }
}
function showMagicPop(p, b, text) {
  const pop = $('#magicPop'); pop.hidden = false;
  const ta = $('#magicText');
  if (text == null) { ta.value = ''; ta.placeholder = 'Lendo sua letra…'; ta.disabled = true; }
  else { ta.disabled = false; ta.value = text; ta.placeholder = 'Digite ou corrija o texto aqui'; }
  const font = M.font || S.props.magic.font;
  ta.style.fontFamily = FONTS[font].css;
  $$('#magicFonts button').forEach((bt) => bt.classList.toggle('active', bt.dataset.font === font));
  const v = V.get(p.id); const r = v.layer.getBoundingClientRect();
  const sx = r.left + (b.x) * S.zoom, sy = r.top + (b.y + b.h) * S.zoom;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = clamp(sx, 8, innerWidth - pw - 8) + 'px';
  let top = sy + 16; if (top + ph > innerHeight - 8) top = r.top + b.y * S.zoom - ph - 16;
  pop.style.top = clamp(top, 8, innerHeight - ph - 8) + 'px';
}
function magicAction(act) {
  const { p, list } = magicAnnots(); if (!p) return closeMagic();
  if (act === 'discard') {
    pushUndo(); p.annots = p.annots.filter((a) => !M.ids.includes(a.id)); renderAnnots(p);
  } else if (act === 'keep') {
    // endireita a linha da escrita (corrige a inclinação)
    const pts = list.flatMap((a) => a.pts);
    const n = pts.length, mx = pts.reduce((s, q) => s + q[0], 0) / n, my = pts.reduce((s, q) => s + q[1], 0) / n;
    let num = 0, den = 0; for (const q of pts) { num += (q[0] - mx) * (q[1] - my); den += (q[0] - mx) ** 2; }
    const ang = den ? Math.atan(num / den) : 0;
    pushUndo();
    if (Math.abs(ang) > 0.01 && Math.abs(ang) < 0.5) {
      const c = Math.cos(-ang), s = Math.sin(-ang);
      for (const a of list) a.pts = a.pts.map((q) => [mx + (q[0] - mx) * c - (q[1] - my) * s, my + (q[0] - mx) * s + (q[1] - my) * c, q[2]]);
    }
    renderAnnots(p);
  } else if (act === 'apply') {
    const text = $('#magicText').value.trim();
    if (!text) return toast('Escreva o texto na caixa primeiro.');
    const b = magicBBox(list);
    const font = M.font || S.props.magic.font;
    const nLines = text.split('\n').length;
    const f = FONTS[font];
    let size = clamp(b.h / nLines / ((f.asc + f.desc) * 0.92), 7, 120);
    let y = b.y + (b.h - nLines * size * LINE_H) / 2;
    const line = findLineNear(p, b.x + 4, b.y + b.h * 0.7);
    if (line != null && line - (b.y + b.h) < 14) y = line - 1.5 - baselineOffset(font, size) - (nLines - 1) * size * LINE_H;
    pushUndo();
    p.annots = p.annots.filter((a) => !M.ids.includes(a.id));
    const color = list[0]?.color || S.props.magic.color;
    p.annots.push({ id: uid(), type: 'text', x: b.x, y, text, font, size: Math.round(size * 10) / 10, color, bg: null });
    renderAnnots(p);
    toast('Pronto! Use "Selecionar" para mover ou ajustar o tamanho.');
  }
  closeMagic();
}

// ---------------------------------------------------------------------
//  Assinaturas
// ---------------------------------------------------------------------
const signs = () => { try { return JSON.parse(localStorage.getItem('carlospdf.signs') || '[]'); } catch { return []; } };
const saveSigns = (l) => localStorage.setItem('carlospdf.signs', JSON.stringify(l));
let signStrokes = [], signColor = '#111827';
function openSignModal() {
  $('#signModal').hidden = false;
  signStrokes = [];
  const cols = $('#signColors'); cols.innerHTML = '';
  for (const c of ['#111827', '#1d4ed8', '#0f3d91']) {
    const b = document.createElement('button'); b.className = 'swatch' + (c === signColor ? ' active' : ''); b.style.background = c;
    b.onclick = () => { signColor = c; $$('.swatch', cols).forEach((x) => x.classList.toggle('active', x === b)); drawSignPad(); };
    cols.appendChild(b);
  }
  requestAnimationFrame(drawSignPad);
}
function drawSignPad() {
  const c = $('#signPad'); const r = c.getBoundingClientRect(); const d = devicePixelRatio || 1;
  if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
  const ctx = c.getContext('2d'); ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  ctx.strokeStyle = '#e3e6eb'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(30, r.height - 60); ctx.lineTo(r.width - 30, r.height - 60); ctx.stroke();
  ctx.fillStyle = signColor;
  for (const s of signStrokes) ctx.fill(new Path2D(outlinePath(outlineOf(s))));
}
function initSignPad() {
  const c = $('#signPad'); let cur = null;
  const pt = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, e.pointerType === 'pen' ? e.pressure : 0.5]; };
  c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); cur = { pts: [pt(e)], size: 4.5, pressure: e.pointerType === 'pen' }; signStrokes.push(cur); drawSignPad(); });
  c.addEventListener('pointermove', (e) => { if (!cur) return; for (const ce of e.getCoalescedEvents?.() || [e]) cur.pts.push(pt(ce)); drawSignPad(); });
  const end = () => { cur = null; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  $('#signModal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sign]'); if (!b) return;
    if (b.dataset.sign === 'clear') { signStrokes = []; drawSignPad(); }
    if (b.dataset.sign === 'cancel') $('#signModal').hidden = true;
    if (b.dataset.sign === 'ok') {
      if (!signStrokes.length) return toast('Faça sua assinatura no quadro.');
      const all = signStrokes.map((s) => ({ ...s, type: 'ink' }));
      const b2 = magicBBox(all);
      const k = 3, pad = 4;
      const cv = document.createElement('canvas'); cv.width = Math.ceil((b2.w + pad * 2) * k); cv.height = Math.ceil((b2.h + pad * 2) * k);
      const ctx = cv.getContext('2d'); ctx.fillStyle = signColor;
      for (const s of signStrokes) ctx.fill(new Path2D(outlinePath(outlineOf(s), (x, y) => [(x - b2.x + pad) * k, (y - b2.y + pad) * k])));
      const list = signs(); list.unshift({ src: cv.toDataURL('image/png'), w: b2.w + pad * 2, h: b2.h + pad * 2 });
      saveSigns(list.slice(0, 8)); S.props.sign.idx = 0; saveProps();
      $('#signModal').hidden = true;
      setTool('sign');
      toast('Assinatura salva. Toque na página para colocar.');
    }
  });
}

// ---------------------------------------------------------------------
//  Imagens
// ---------------------------------------------------------------------
async function insertImage() {
  if (!S.pages.length) return;
  let file;
  if (desktop) { file = await desktop.openImageDialog(); if (!file) return; file = new Blob([file.data]); }
  else {
    file = await new Promise((res) => { const i = $('#imageInput'); i.value = ''; i.onchange = () => res(i.files[0]); i.click(); });
    if (!file) return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image(); img.src = url;
  try { await img.decode(); } catch { URL.revokeObjectURL(url); return toast('Imagem inválida.'); }
  const maxSide = 2000, k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  // transparência -> PNG, foto -> JPEG (arquivo menor)
  const hasAlpha = (() => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 16) if (d[i] < 250) return true; return false; })();
  const src = hasAlpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9);
  const p = S.pages[S.cur]; const { w: pw, h: ph } = viewSize(p);
  const w = Math.min(pw * 0.6, c.width), h = (w * c.height) / c.width;
  const a = { id: uid(), type: 'image', x: (pw - w) / 2, y: Math.max(20, (ph - h) / 3), w, h, src };
  pushUndo(); p.annots.push(a); renderAnnots(p);
  setTool('select'); select(p, a);
  toast('Arraste para mover. Use a bolinha para mudar o tamanho.');
}

// ---------------------------------------------------------------------
//  Carimbos
// ---------------------------------------------------------------------
const STAMPS = [
  { kind: 'check', label: '✓', color: '#16a34a' },
  { kind: 'cross', label: '✗', color: '#dc2626' },
  { kind: 'dot', label: '●', color: '#111827' },
  { kind: 'date', label: 'Data de hoje', color: '#111827' },
  { kind: 'APROVADO', label: 'APROVADO', color: '#16a34a' },
  { kind: 'RECEBIDO', label: 'RECEBIDO', color: '#1d4ed8' },
  { kind: 'PAGO', label: 'PAGO', color: '#1d4ed8' },
  { kind: 'REVISADO', label: 'REVISADO', color: '#7c3aed' },
  { kind: 'URGENTE', label: 'URGENTE', color: '#dc2626' },
  { kind: 'CONFIDENCIAL', label: 'CONFIDENCIAL', color: '#dc2626' },
];
function placeStamp(p, x, y) {
  const st = S.props.stamp; const color = st.color;
  let a;
  if (['check', 'cross', 'dot'].includes(st.kind)) {
    const s = st.kind === 'dot' ? 7 : 20;
    a = { id: uid(), type: 'shape', kind: st.kind, x1: x - s / 2, y1: y - s / 2, x2: x + s / 2, y2: y + s / 2, color, size: 2.6 };
  } else if (st.kind === 'date') {
    const d = new Date();
    const text = String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
    a = { id: uid(), type: 'text', x, y: y - 8, text, font: 'helv', size: 12, color, bg: null };
  } else {
    a = { id: uid(), type: 'text', x: x - st.kind.length * 6, y: y - 14, text: st.kind, font: 'helvb', size: 16, color, bg: null, stamp: true };
  }
  pushUndo(); p.annots.push(a); renderAnnots(p);
}
function placeSign(p, x, y) {
  const list = signs();
  if (!list.length) return openSignModal();
  const s = list[clamp(S.props.sign.idx, 0, list.length - 1)];
  const w = Math.min(170, s.w), h = (w * s.h) / s.w;
  const a = { id: uid(), type: 'image', x: x - w / 2, y: y - h / 2, w, h, src: s.src, sig: true };
  pushUndo(); p.annots.push(a); renderAnnots(p);
  setTool('select'); select(p, a);
}

// ---------------------------------------------------------------------
//  Interação com caneta / dedo / mouse
// ---------------------------------------------------------------------
const DRAW_TOOLS = ['pen', 'magic', 'highlight', 'eraser', 'shape', 'whiteout'];
const touches = new Map();
let gesture = null; // pan / pinch
let action = null;  // ação de desenho em andamento

function pageAt(clientX, clientY) {
  for (const p of S.pages) {
    const v = V.get(p.id); const r = v.el.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return p;
  }
  return null;
}
function pagePoint(p, e) {
  const r = V.get(p.id).layer.getBoundingClientRect();
  return [(e.clientX - r.left) / S.zoom, (e.clientY - r.top) / S.zoom, e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5];
}
function fingerDraws() {
  if (S.tool === 'hand') return false;
  if (S.props.fingerPans && S.stylusSeen) return false;
  return true;
}

function onPointerDown(e) {
  if (!S.pages.length) return;
  const t = e.target;
  if (t.closest('.annot-text.editing') || t.closest('.form-field')) return;
  if (e.pointerType === 'pen' && !S.stylusSeen) { S.stylusSeen = true; }
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 2) {
      if (action?.touch) cancelAction();
      startPinch(); return;
    }
    if (touches.size > 2) return;
    if (!fingerDraws() && !(S.tool === 'select' && hitSelectable(e))) { startPan(e); return; }
  } else if (e.button === 1 || (e.pointerType === 'mouse' && S.tool === 'hand')) {
    startPan(e); return;
  } else if (e.button !== 0) return;
  if (t.classList.contains('text-hit')) {
    const p = pageAt(e.clientX, e.clientY); if (p) { e.preventDefault(); editPdfText(p, +t.dataset.i); }
    return;
  }
  const p = pageAt(e.clientX, e.clientY);
  if (!p) { if (S.tool === 'select') select(null, null); commitEdit(); return; }
  e.preventDefault();
  try { $('#viewer').setPointerCapture(e.pointerId); } catch {}
  startAction(p, e);
}
function hitSelectable(e) {
  const p = pageAt(e.clientX, e.clientY); if (!p) return false;
  const [x, y] = pagePoint(p, e);
  if (e.target.classList.contains('handle')) return true;
  return !!annotAt(p, x, y, 10 / S.zoom);
}
function onPointerMove(e) {
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (gesture?.type === 'pinch' && e.pointerType === 'touch') return movePinch();
  if (gesture?.type === 'pan' && gesture.id === e.pointerId) return movePan(e);
  if (action && action.pointerId === e.pointerId) {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    action.move(evs.length ? evs : [e]);
  } else if (S.tool === 'eraser' && e.pointerType !== 'touch') showEraserCursor(e);
}
function onPointerUp(e) {
  if (e.pointerType === 'touch') touches.delete(e.pointerId);
  if (gesture?.type === 'pinch') { if (touches.size < 2) gesture = null; return; }
  if (gesture?.type === 'pan' && gesture.id === e.pointerId) { gesture = null; $('#viewer').style.cursor = ''; return; }
  if (action && action.pointerId === e.pointerId) {
    const a = action; action = null;
    if (e.type === 'pointercancel') a.cancel?.(); else a.up(e);
  }
}
function cancelAction() { if (action) { action.cancel?.(); action = null; } }

function startPan(e) {
  gesture = { type: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY };
  try { $('#viewer').setPointerCapture(e.pointerId); } catch {}
}
function movePan(e) {
  const v = $('#viewer');
  v.scrollLeft -= e.clientX - gesture.x; v.scrollTop -= e.clientY - gesture.y;
  gesture.x = e.clientX; gesture.y = e.clientY;
}
function startPinch() {
  const [a, b] = [...touches.values()];
  gesture = { type: 'pinch', d: dist(a, b), z: S.zoom, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
}
function movePinch() {
  if (touches.size < 2) return;
  const [a, b] = [...touches.values()];
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const v = $('#viewer');
  v.scrollLeft -= mx - gesture.mx; v.scrollTop -= my - gesture.my;
  gesture.mx = mx; gesture.my = my;
  setZoom(gesture.z * (dist(a, b) / gesture.d), mx, my);
}

function liveG(p) { return V.get(p.id).svg.querySelector('g.live'); }

function startAction(p, e) {
  const [x, y, pr] = pagePoint(p, e);
  const base = { pointerId: e.pointerId, touch: e.pointerType === 'touch', p };
  const tool = S.tool;
  if (tool !== 'text' && tool !== 'note') commitEdit();

  if (tool === 'pen' || tool === 'magic') {
    if (tool === 'magic') magicPenDown();
    const props = S.props[tool];
    const a = { id: uid(), type: 'ink', pts: [[x, y, pr]], color: props.color, size: props.size, pressure: e.pointerType === 'pen' };
    const g = liveG(p);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('fill', a.color); g.appendChild(path);
    let shape = null, holdT = null, anchor = [x, y];
    const redraw = () => {
      if (shape) {
        path.setAttribute('fill', 'none'); path.setAttribute('stroke', a.color); path.setAttribute('stroke-width', a.size);
        path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('d', cmdsToPath(shapeCmds(shape)));
      } else path.setAttribute('d', outlinePath(outlineOf({ ...a, last: false })));
    };
    const armHold = () => {
      clearTimeout(holdT);
      if (!S.props.smartHold || tool === 'magic' || shape) return;
      holdT = setTimeout(() => {
        const r = recognizeShape(a.pts);
        if (r) { shape = { ...r, color: a.color, size: Math.max(1.5, a.size * 0.8) }; redraw(); if (navigator.vibrate) navigator.vibrate(15); }
      }, 550);
    };
    armHold(); redraw();
    action = {
      ...base,
      move(evs) {
        for (const ev of evs) {
          const q = pagePoint(p, ev);
          if (shape) {
            if (shape.kind === 'line') { shape.x2 = q[0]; shape.y2 = q[1]; }
            continue;
          }
          a.pts.push(q);
          if (dist(q, anchor) > 3 / S.zoom + 1.5) { anchor = q; armHold(); }
        }
        redraw();
      },
      up() {
        clearTimeout(holdT); path.remove();
        pushUndo();
        if (shape) p.annots.push({ id: uid(), type: 'shape', ...shape, fill: false });
        else p.annots.push(a);
        renderAnnots(p);
        if (tool === 'magic' && !shape) magicAddStroke(p, a);
      },
      cancel() { clearTimeout(holdT); path.remove(); },
    };
    return;
  }

  if (tool === 'highlight') {
    const pr2 = S.props.highlight;
    const a = { id: uid(), type: 'ink', hl: true, pts: [[x, y, 0.5]], color: pr2.color, size: pr2.size };
    const g = liveG(p);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    Object.entries({ fill: 'none', stroke: a.color, 'stroke-width': a.size, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.45 }).forEach(([k, v]) => path.setAttribute(k, v));
    path.style.mixBlendMode = 'multiply';
    g.appendChild(path);
    const redraw = () => path.setAttribute('d', polyPath(a.pts));
    redraw();
    action = {
      ...base,
      move(evs) { for (const ev of evs) a.pts.push(pagePoint(p, ev)); redraw(); },
      async up() {
        const res = await finishHighlight(p, a);
        path.remove();
        pushUndo(); p.annots.push(...res); renderAnnots(p);
      },
      cancel() { path.remove(); },
    };
    return;
  }

  if (tool === 'eraser') {
    let snap = snapshot(), changed = false;
    const erase = (q) => {
      const r = S.props.eraser.size / 2 / S.zoom;
      const out = [];
      let ch = false;
      for (const a of p.annots) {
        if (!hitsAnnot(a, q[0], q[1], r)) { out.push(a); continue; }
        ch = true;
        if (S.props.eraser.mode === 'part' && a.type === 'ink') {
          // apaga só o pedaço tocado
          let seg = [];
          const pieces = [];
          for (const pt of a.pts) {
            if (dist(pt, q) <= r + a.size / 2) { if (seg.length) pieces.push(seg); seg = []; }
            else seg.push(pt);
          }
          if (seg.length) pieces.push(seg);
          for (const s of pieces) if (s.length >= 2 || (!a.hl && s.length === 1 && a.pts.length === 1)) out.push({ ...a, id: uid(), pts: s });
        }
      }
      if (ch) { p.annots = out; changed = true; renderAnnots(p); }
    };
    erase([x, y]); showEraserCursor(e);
    action = {
      ...base,
      move(evs) { for (const ev of evs) erase(pagePoint(p, ev)); showEraserCursor(evs[evs.length - 1]); },
      up() { if (changed) pushUndo(snap); if (e.pointerType === 'touch') hideEraserCursor(); },
      cancel() { if (changed) pushUndo(snap); hideEraserCursor(); },
    };
    return;
  }

  if (tool === 'shape' || tool === 'whiteout') {
    const g = liveG(p);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    g.appendChild(path);
    let x2 = x, y2 = y;
    const sp = S.props.shape;
    const build = () => {
      if (tool === 'whiteout') {
        const red = S.props.whiteout.mode === 'redact';
        return { id: uid(), type: 'rect', x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x), h: Math.abs(y2 - y), color: red ? '#000000' : '#ffffff', redact: red };
      }
      return { id: uid(), type: 'shape', kind: sp.kind, x1: x, y1: y, x2, y2, color: sp.color, size: sp.size, fill: false };
    };
    const redraw = () => {
      const a = build();
      if (a.type === 'rect') {
        path.setAttribute('d', `M${a.x} ${a.y}h${a.w}v${a.h}h${-a.w}Z`);
        path.setAttribute('fill', a.color); path.setAttribute('stroke', '#888'); path.setAttribute('stroke-width', 1 / S.zoom); path.setAttribute('stroke-dasharray', 4 / S.zoom);
      } else {
        path.outerHTML; g.innerHTML = svgFor(a);
      }
    };
    action = {
      ...base,
      move(evs) { const q = pagePoint(p, evs[evs.length - 1]); x2 = q[0]; y2 = q[1]; redraw(); },
      up() {
        g.innerHTML = '';
        if (Math.hypot(x2 - x, y2 - y) < 4) return;
        pushUndo(); p.annots.push(build()); renderAnnots(p);
      },
      cancel() { g.innerHTML = ''; },
    };
    return;
  }

  if (tool === 'select') {
    const s = selected();
    const onHandle = e.target.classList.contains('handle') && s;
    let target = onHandle ? s.a : annotAt(p, x, y, 10 / S.zoom);
    if (!target) { select(p, null); startPanFromAction(e); return; }
    const tp = onHandle ? s.p : p;
    if (!onHandle) select(tp, target);
    const snap = snapshot(), orig = structuredClone(target), b0 = bboxOf(target);
    let moved = false, last = [x, y];
    const now = Date.now();
    const dbl = target.type === 'text' && S._lastTap && S._lastTap.id === target.id && now - S._lastTap.t < 400;
    S._lastTap = { id: target.id, t: now };
    if (dbl) { startEdit(tp, target); return; }
    action = {
      ...base,
      move(evs) {
        const q = pagePoint(tp, evs[evs.length - 1]);
        if (!moved && dist(q, [x, y]) < 2) return;
        moved = true;
        if (onHandle) {
          const sx = Math.max(0.05, (q[0] - b0.x) / Math.max(1, b0.w));
          const sy = target.type === 'rect' || (target.type === 'shape' && ['rect', 'ellipse'].includes(target.kind)) ? Math.max(0.05, (q[1] - b0.y) / Math.max(1, b0.h)) : sx;
          scaleAnnot(target, orig, b0.x, b0.y, sx, sy);
        } else { moveAnnot(target, q[0] - last[0], q[1] - last[1]); last = q; }
        renderAnnots(tp);
      },
      up() { if (moved) pushUndo(snap); renderSelection(); },
      cancel() { if (moved) pushUndo(snap); },
    };
    return;
  }

  if (tool === 'text' || tool === 'note') {
    const hit = annotAt(p, x, y, 4 / S.zoom);
    action = {
      ...base, move() {},
      up() {
        if (S.editing) { const wasIn = S.editing.pageId === p.id && hitsAnnot(S.editing.a, x, y, 2); if (wasIn) return; commitEdit(); }
        if (hit && hit.type === 'text') return startEdit(p, hit);
        if (tool === 'note') placeText(p, x, y - 8, { bg: S.props.note.color, font: 'helv', size: 12, color: '#111827', noSnap: true });
        else placeText(p, x, y);
      },
    };
    return;
  }

  if (tool === 'stamp' || tool === 'sign') {
    action = { ...base, move() {}, up() { tool === 'stamp' ? placeStamp(p, x, y) : placeSign(p, x, y); } };
    return;
  }
  if (tool === 'image') { action = { ...base, move() {}, up() { insertImage(); } }; return; }
  if (tool === 'edittext') { startPanFromAction(e); return; }
  startPanFromAction(e);
}
function startPanFromAction(e) { gesture = { type: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY }; }

function showEraserCursor(e) {
  const p = pageAt(e.clientX, e.clientY);
  let c = $('#eraserCursor');
  if (!p) { if (c) c.hidden = true; return; }
  if (!c) { c = document.createElement('div'); c.id = 'eraserCursor'; c.className = 'eraser-cursor'; }
  const v = V.get(p.id); if (c.parentNode !== v.over) v.over.appendChild(c);
  const [x, y] = pagePoint(p, e); const d = S.props.eraser.size / S.zoom;
  c.hidden = false; Object.assign(c.style, { left: x + 'px', top: y + 'px', width: d + 'px', height: d + 'px' });
}
function hideEraserCursor() { const c = $('#eraserCursor'); if (c) c.hidden = true; }

// ---------------------------------------------------------------------
//  Ferramentas e barra de propriedades
// ---------------------------------------------------------------------
function setTool(t) {
  if (t === 'image') { insertImage(); return; }
  if (S.tool !== t) { commitEdit(); if (t !== 'magic') closeMagic(); }
  S.tool = t;
  document.body.className = 'tool-' + t + (DRAW_TOOLS.includes(t) ? ' drawing' : '');
  $$('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  if (t !== 'select') select(null, null);
  if (t !== 'eraser') hideEraserCursor();
  renderPropbar();
  buildTextHits();
  if (t === 'sign' && !signs().length) openSignModal();
  if (t === 'magic') getOcr().catch(() => {}); // já vai preparando o leitor de letra
}

function swatches(colors, current, onPick, custom = true) {
  const g = document.createElement('div'); g.className = 'prop-group';
  for (const c of colors) {
    const b = document.createElement('button'); b.className = 'swatch' + (c.toLowerCase() === current?.toLowerCase() ? ' active' : '');
    b.style.background = c; b.title = c; b.onclick = () => onPick(c); g.appendChild(b);
  }
  if (custom) {
    const w = document.createElement('label'); w.className = 'swatch custom' + (current && !colors.includes(current) ? ' active' : ''); w.title = 'Outra cor';
    const i = document.createElement('input'); i.type = 'color'; i.value = current || '#000000'; i.onchange = () => onPick(i.value);
    w.appendChild(i); g.appendChild(w);
  }
  return g;
}
function slider(label, min, max, step, val, onChange, previewColor) {
  const g = document.createElement('div'); g.className = 'prop-group size-dot-wrap';
  g.innerHTML = `<span class="prop-label">${label}</span>`;
  const r = document.createElement('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = val;
  const pv = document.createElement('div'); pv.className = 'size-preview'; const dot = document.createElement('span'); pv.appendChild(dot);
  const upd = () => { const s = clamp(+r.value * (max > 30 ? 0.5 : 1), 2, 30); Object.assign(dot.style, { width: s + 'px', height: s + 'px', background: previewColor || '#1f2430' }); };
  r.oninput = () => { upd(); onChange(+r.value); };
  upd(); g.append(r, pv); return g;
}
function toggle(label, val, onChange, title) {
  const l = document.createElement('label'); l.className = 'toggle'; if (title) l.title = title;
  l.innerHTML = `<input type="checkbox" ${val ? 'checked' : ''}><span class="knob"></span><span>${label}</span>`;
  $('input', l).onchange = (e) => onChange(e.target.checked);
  return l;
}
function chips(options, current, onPick) {
  const g = document.createElement('div'); g.className = 'prop-group';
  for (const o of options) {
    const b = document.createElement('button'); b.className = 'chip' + (o.value === current ? ' active' : '');
    b.innerHTML = (o.icon ? `<i data-icon="${o.icon}">${icon(o.icon)}</i>` : '') + `<span>${o.label}</span>`;
    if (o.style) b.style.cssText += o.style;
    b.onclick = () => onPick(o.value); g.appendChild(b);
  }
  return g;
}
function title(iconName, text) {
  const d = document.createElement('div'); d.className = 'prop-title'; d.innerHTML = `<i data-icon="${iconName}">${icon(iconName)}</i>${text}`; return d;
}
function hint(text) { const d = document.createElement('div'); d.className = 'prop-hint'; d.textContent = text; return d; }
function fontSelect(cur, onChange, onlyHand = false) {
  const s = document.createElement('select'); s.className = 'prop-select';
  for (const [k, f] of Object.entries(FONTS)) {
    if (onlyHand && !f.hand && k !== 'helv' && k !== 'times') continue;
    const o = document.createElement('option'); o.value = k; o.textContent = f.label; o.style.fontFamily = f.css; s.appendChild(o);
  }
  s.value = cur; s.onchange = () => onChange(s.value); return s;
}
function numberInput(val, min, max, onChange) {
  const i = document.createElement('input'); i.type = 'number'; i.className = 'prop-num'; i.min = min; i.max = max; i.value = val;
  i.onchange = () => onChange(clamp(+i.value || min, min, max)); return i;
}
function fingerToggle() {
  return toggle('Dedo rola a página', S.props.fingerPans, (v) => { S.props.fingerPans = v; saveProps(); },
    'Quando você usa a caneta do tablet, o dedo serve só para rolar e dar zoom (a palma da mão não risca).');
}

function editingTarget() {
  if (S.editing) return S.editing.a;
  const s = selected(); return s && s.a.type === 'text' ? s.a : null;
}
function applyTextProp(k, v) {
  const a = editingTarget();
  if (!a) return;
  if (S.editing) { a[k] = v; styleText(S.editing.el, a); S.editing.extraChange = true; S.editing.el.focus(); }
  else { const s = selected(); pushUndo(); a[k] = v; renderAnnots(s.p); }
}

function renderPropbar() {
  const bar = $('#propbar'); bar.innerHTML = '';
  const P = S.props, t = S.tool;
  const add = (...els) => bar.append(...els);
  const set = (group, k, v, rerender = true) => { P[group][k] = v; saveProps(); if (rerender) renderPropbar(); };
  if (t === 'pen') {
    add(title('pen', 'Caneta'), swatches(PEN_COLORS, P.pen.color, (c) => set('pen', 'color', c)),
      slider('Espessura', 1, 20, 0.5, P.pen.size, (v) => set('pen', 'size', v, false), P.pen.color),
      toggle('Segure para forma perfeita', P.smartHold, (v) => { P.smartHold = v; saveProps(); }, 'Desenhe uma linha, círculo ou quadrado e segure a caneta parada no final: ele fica perfeito.'),
      fingerToggle());
  } else if (t === 'magic') {
    add(title('magic', 'Escrita mágica'), swatches(PEN_COLORS.slice(0, 5), P.magic.color, (c) => set('magic', 'color', c)),
      slider('Traço', 1.5, 8, 0.5, P.magic.size, (v) => set('magic', 'size', v, false), P.magic.color),
      fontSelect(P.magic.font, (v) => set('magic', 'font', v), true),
      hint('Escreva à mão e espere um instante: a letra vira letra bonita.'), fingerToggle());
  } else if (t === 'highlight') {
    add(title('highlight', 'Marcador'), swatches(HL_COLORS, P.highlight.color, (c) => set('highlight', 'color', c)),
      slider('Largura', 6, 36, 1, P.highlight.size, (v) => set('highlight', 'size', v, false), P.highlight.color),
      toggle('Grudar no texto e ficar reto', P.highlight.snap, (v) => set('highlight', 'snap', v)), fingerToggle());
  } else if (t === 'eraser') {
    add(title('eraser', 'Borracha'),
      chips([{ value: 'whole', label: 'Apagar o traço inteiro' }, { value: 'part', label: 'Apagar só onde passar' }], P.eraser.mode, (v) => set('eraser', 'mode', v)),
      slider('Tamanho', 6, 60, 1, P.eraser.size, (v) => set('eraser', 'size', v, false)), fingerToggle());
  } else if (t === 'text' || t === 'note' || t === 'edittext') {
    const a = editingTarget();
    const cur = a || P.text;
    if (t === 'edittext') add(title('edittext', 'Editar texto do PDF'), hint(a ? '' : 'Toque em um texto do PDF para alterar.'));
    else if (t === 'note') add(title('note', 'Nota adesiva'), swatches(NOTE_COLORS, P.note.color, (c) => { set('note', 'color', c); const e = editingTarget(); if (e?.bg) applyTextProp('bg', c); }, false), hint('Toque na página para colar uma nota.'));
    else add(title('text', 'Texto'));
    if (t !== 'note' || a) {
      add(fontSelect(cur.font, (v) => { if (!a) set('text', 'font', v); else { applyTextProp('font', v); renderPropbar(); } }),
        numberInput(cur.size, 4, 200, (v) => { if (!a) set('text', 'size', v); else applyTextProp('size', v); }),
        swatches(PEN_COLORS, cur.color, (c) => { if (!a) set('text', 'color', c); else { applyTextProp('color', c); renderPropbar(); } }));
    }
    if (t === 'text') add(toggle('Alinhar na linha', P.text.snapLine, (v) => set('text', 'snapLine', v), 'Ao tocar perto de uma linha (como em formulários), o texto fica certinho em cima dela.'));
  } else if (t === 'shape') {
    add(title('shape', 'Formas'),
      chips([{ value: 'rect', label: 'Retângulo', icon: 'rect' }, { value: 'ellipse', label: 'Círculo', icon: 'circle' }, { value: 'line', label: 'Linha', icon: 'line' }, { value: 'arrow', label: 'Seta', icon: 'arrow' }], P.shape.kind, (v) => set('shape', 'kind', v)),
      swatches(PEN_COLORS, P.shape.color, (c) => set('shape', 'color', c)),
      slider('Espessura', 1, 12, 0.5, P.shape.size, (v) => set('shape', 'size', v, false), P.shape.color));
  } else if (t === 'whiteout') {
    add(title('whiteout', 'Corretivo'),
      chips([{ value: 'white', label: 'Corretivo branco' }, { value: 'redact', label: 'Tarja preta (apaga de verdade)' }], P.whiteout.mode, (v) => set('whiteout', 'mode', v)),
      hint(P.whiteout.mode === 'redact' ? 'O que ficar debaixo da tarja é removido do arquivo ao salvar.' : 'Arraste sobre o que quer cobrir. Depois use "Texto" para escrever por cima.'));
  } else if (t === 'stamp') {
    add(title('stamp', 'Carimbos'),
      chips(STAMPS.map((s) => ({ value: s.kind, label: s.label, style: `color:${s.color};font-weight:700` })), P.stamp.kind, (v) => { P.stamp.kind = v; P.stamp.color = STAMPS.find((s) => s.kind === v).color; saveProps(); renderPropbar(); }),
      swatches(PEN_COLORS.slice(0, 5), P.stamp.color, (c) => set('stamp', 'color', c)));
  } else if (t === 'sign') {
    add(title('sign', 'Assinatura'));
    const list = signs();
    const g = document.createElement('div'); g.className = 'prop-group';
    list.forEach((s, i) => {
      const b = document.createElement('div'); b.className = 'sig-thumb' + (i === P.sign.idx ? ' active' : '');
      b.innerHTML = `<img src="${s.src}"><button class="x" title="Apagar assinatura">✕</button>`;
      b.onclick = (e) => {
        if (e.target.closest('.x')) { const l = signs(); l.splice(i, 1); saveSigns(l); P.sign.idx = 0; }
        else P.sign.idx = i;
        saveProps(); renderPropbar();
      };
      g.appendChild(b);
    });
    const nb = document.createElement('button'); nb.className = 'chip'; nb.innerHTML = `<i data-icon="plus">${icon('plus')}</i><span>Nova assinatura</span>`; nb.onclick = openSignModal;
    g.appendChild(nb);
    add(g, hint(list.length ? 'Toque na página onde quer assinar.' : ''));
  } else if (t === 'select') {
    const s = selected();
    add(title('select', 'Selecionar'));
    if (s && s.a.type !== 'image') {
      add(swatches(s.a.hl || (s.a.type === 'rect' && s.a.hl) ? HL_COLORS : PEN_COLORS, s.a.color, (c) => { applyColorToSelection(c); renderPropbar(); }));
      if (s.a.type === 'text') add(fontSelect(s.a.font, (v) => { applyTextProp('font', v); }), numberInput(s.a.size, 4, 200, (v) => applyTextProp('size', v)));
    }
    add(hint(s ? (s.a.type === 'text' ? 'Toque duas vezes no texto para editar.' : 'Arraste para mover; a bolinha muda o tamanho.') : 'Toque em algo que você adicionou para mover, mudar o tamanho ou apagar.'));
  } else if (t === 'hand') {
    add(title('hand', 'Mão'), hint('Arraste para rolar. Use dois dedos para dar zoom.'));
  }
}

// ---------------------------------------------------------------------
//  Busca
// ---------------------------------------------------------------------
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const SR = { q: '', hits: [], i: -1 };
async function runSearch(q) {
  $$('.search-hit').forEach((e) => e.remove());
  SR.q = q; SR.hits = []; SR.i = -1;
  if (!q.trim()) { $('#searchInfo').textContent = ''; return; }
  const nq = norm(q);
  for (const p of S.pages) {
    const items = await textItems(p);
    for (const it of items) {
      const ns = norm(it.str);
      let k = ns.indexOf(nq);
      while (k >= 0) {
        const f0 = k / ns.length, f1 = (k + nq.length) / ns.length;
        const r = it.horizontal ? { x: it.x + it.w * f0, y: it.y, w: it.w * (f1 - f0), h: it.h } : { x: it.x, y: it.y, w: it.w, h: it.h };
        SR.hits.push({ p, r });
        k = ns.indexOf(nq, k + 1);
      }
    }
  }
  if (SR.q !== q) return;
  for (const h of SR.hits) {
    const d = document.createElement('div'); d.className = 'search-hit';
    Object.assign(d.style, { left: h.r.x + 'px', top: h.r.y + 'px', width: h.r.w + 'px', height: h.r.h + 'px' });
    V.get(h.p.id)?.over.appendChild(d); h.el = d;
  }
  if (!SR.hits.length) { $('#searchInfo').textContent = '0'; toast('Nada encontrado.'); return; }
  searchGo(1);
}
function searchGo(dir) {
  if (!SR.hits.length) return;
  SR.hits[SR.i]?.el?.classList.remove('current');
  SR.i = (SR.i + dir + SR.hits.length) % SR.hits.length;
  const h = SR.hits[SR.i]; h.el?.classList.add('current');
  $('#searchInfo').textContent = SR.i + 1 + '/' + SR.hits.length;
  const v = V.get(h.p.id); const viewer = $('#viewer');
  viewer.scrollTo({ top: v.el.offsetTop + h.r.y * S.zoom - viewer.clientHeight / 3, left: Math.max(0, v.el.offsetLeft + h.r.x * S.zoom - viewer.clientWidth / 2), behavior: 'smooth' });
}

// ---------------------------------------------------------------------
//  Salvar (gera o PDF final)
// ---------------------------------------------------------------------
const hexRgb = (h) => { const n = parseInt(h.replace('#', '').padEnd(6, '0').slice(0, 6), 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
async function dataUrlBytes(u) { return new Uint8Array(await (await fetch(u)).arrayBuffer()); }

async function rasterPage(doc, p) {
  // usado para tarja de verdade e PDFs protegidos: a página vira imagem
  const page = await getPdfPage(p);
  const W = p.view[2] - p.view[0], H = p.view[3] - p.view[1];
  const s = clamp(2.5, 1, Math.sqrt(16e6 / (W * H)));
  const vp = page.getViewport({ scale: s, rotation: 0 });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const R = totalRot(p);
  ctx.fillStyle = '#000';
  for (const a of p.annots) {
    if (!a.redact) continue;
    const pts = [[a.x, a.y], [a.x + a.w, a.y + a.h]].map(([x, y]) => v2p(p.view, R, x, y)).map(([X, Y]) => [(X - p.view[0]) * s, (p.view[3] - Y) * s]);
    ctx.fillRect(Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.abs(pts[1][0] - pts[0][0]), Math.abs(pts[1][1] - pts[0][1]));
  }
  const jpg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
  const np = PDFPage.create(doc); np.setSize(W, H);
  np.drawImage(img, { x: 0, y: 0, width: W, height: H });
  return np;
}

async function buildPdf() {
  const libDocs = {};
  const used = [...new Set(S.pages.map((p) => p.src).filter((s) => s != null))];
  for (const i of used) {
    try {
      const d = await PDFDocument.load(S.sources[i].bytes, { ignoreEncryption: true, updateMetadata: false });
      libDocs[i] = d.isEncrypted ? 'raster' : d;
    } catch (e) { console.warn(e); libDocs[i] = 'raster'; }
  }
  const primaryOk = libDocs[0] && libDocs[0] !== 'raster';
  const doc = primaryOk ? libDocs[0] : await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setProducer('Carlos PDF'); doc.setCreator('Carlos PDF');

  // formulários
  if (primaryOk) {
    try {
      const form = doc.getForm();
      for (const p of S.pages) {
        if (p.src !== 0) continue;
        for (const f of p.fields || []) {
          if (!f.changed) continue;
          try {
            const fld = form.getField(f.name);
            if (fld instanceof PDFTextField) fld.setText(f.value || '');
            else if (fld instanceof PDFCheckBox) f.value ? fld.check() : fld.uncheck();
            else if (fld instanceof PDFDropdown) f.value ? fld.select(f.value) : fld.clear();
          } catch (e) { console.warn('campo', f.name, e); }
        }
      }
    } catch (e) { console.warn(e); }
  }

  const orig = primaryOk ? doc.getPages() : [];
  const usedOrig = new Set();
  const out = [];
  for (const p of S.pages) {
    const W = p.view[2] - p.view[0], H = p.view[3] - p.view[1];
    let pg, view = p.view;
    const raster = p.src != null && (libDocs[p.src] === 'raster' || p.annots.some((a) => a.redact));
    if (raster) { pg = await rasterPage(doc, p); view = [0, 0, W, H]; }
    else if (p.src == null) { pg = PDFPage.create(doc); pg.setSize(W, H); }
    else if (p.src === 0 && primaryOk && !usedOrig.has(p.index)) { pg = orig[p.index]; usedOrig.add(p.index); }
    else { [pg] = await doc.copyPages(libDocs[p.src], [p.index]); }
    pg.setRotation(degrees(totalRot(p)));
    out.push({ pg, p, view });
  }
  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  for (const o of out) doc.addPage(o.pg);

  const fonts = {};
  const getFont = async (k) => {
    if (fonts[k]) return fonts[k];
    const f = FONTS[k] || FONTS.helv;
    fonts[k] = f.std ? await doc.embedFont(f.std) : await doc.embedFont(await (await fetch(f.file)).arrayBuffer(), { subset: true });
    return fonts[k];
  };
  for (const o of out) await drawAnnots(o.pg, o.p, o.view, getFont, doc);
  return doc.save();
}

async function drawAnnots(pg, p, view, getFont, doc) {
  const R = totalRot(p);
  const map = (x, y) => { const [X, Y] = v2p(view, R, x, y); return [X, -Y]; }; // y invertido para o desenho SVG do pdf-lib
  const svgOpts = { x: 0, y: 0 };
  for (const a of p.annots) {
    try {
      if (a.type === 'ink' && a.hl) {
        pg.drawSvgPath(polyPath(a.pts, map), { ...svgOpts, borderColor: hexRgb(a.color), borderWidth: a.size, borderOpacity: 0.45, blendMode: BlendMode.Multiply, borderLineCap: a.cap === 'butt' ? LineCapStyle.Butt : LineCapStyle.Round });
      } else if (a.type === 'ink') {
        pg.drawSvgPath(outlinePath(outlineOf(a), map), { ...svgOpts, color: hexRgb(a.color), borderWidth: 0 });
      } else if (a.type === 'rect') {
        const d = cmdsToPath([['M', a.x, a.y], ['L', a.x + a.w, a.y], ['L', a.x + a.w, a.y + a.h], ['L', a.x, a.y + a.h], ['Z']], map);
        pg.drawSvgPath(d, a.hl ? { ...svgOpts, color: hexRgb(a.color), opacity: 0.45, blendMode: BlendMode.Multiply, borderWidth: 0 } : { ...svgOpts, color: hexRgb(a.color), borderWidth: 0 });
      } else if (a.type === 'shape') {
        const d = cmdsToPath(shapeCmds(a), map);
        if (a.kind === 'dot') pg.drawSvgPath(d, { ...svgOpts, color: hexRgb(a.color), borderWidth: 0 });
        else pg.drawSvgPath(d, { ...svgOpts, borderColor: hexRgb(a.color), borderWidth: a.size, borderLineCap: LineCapStyle.Round, ...(a.fill ? { color: hexRgb(a.color), opacity: 0.25 } : {}) });
        if (a.kind === 'arrow') pg.drawSvgPath(polyPath(arrowHead(a), map) + 'Z', { ...svgOpts, color: hexRgb(a.color), borderWidth: 0 });
      } else if (a.type === 'image') {
        const bytes = await dataUrlBytes(a.src);
        const img = a.src.startsWith('data:image/png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        const [X, Y] = v2p(view, R, a.x, a.y + a.h);
        pg.drawImage(img, { x: X, y: Y, width: a.w, height: a.h, rotate: degrees(R) });
      } else if (a.type === 'text') {
        const font = await getFont(a.font);
        const padX = a.bg ? 8 : a.stamp ? 10.5 : 0, padY = a.bg ? 6 : a.stamp ? 4.5 : 0;
        const w = a._w || 0, h = a._h || 0;
        if (a.bg || a.stamp) {
          const d = cmdsToPath([['M', a.x, a.y], ['L', a.x + w, a.y], ['L', a.x + w, a.y + h], ['L', a.x, a.y + h], ['Z']], map);
          if (a.bg) pg.drawSvgPath(d, { ...svgOpts, color: hexRgb(a.bg), borderWidth: 0 });
          else pg.drawSvgPath(d, { ...svgOpts, borderColor: hexRgb(a.color), borderWidth: 2.5 });
        }
        const charset = new Set(font.getCharacterSet ? font.getCharacterSet() : []);
        const lines = a.text.split('\n');
        lines.forEach((line, i) => {
          const clean = charset.size ? [...line].map((ch) => (charset.has(ch.codePointAt(0)) ? ch : '?')).join('') : line;
          if (!clean.trim()) return;
          const by = a.y + padY + i * a.size * LINE_H + baselineOffset(a.font, a.size);
          const [X, Y] = v2p(view, R, a.x + padX, by);
          pg.drawText(clean, { x: X, y: Y, size: a.size, font, color: hexRgb(a.color), rotate: degrees(R) });
        });
      }
    } catch (e) { console.warn('anotação não salva', a, e); }
  }
}

async function save(as = false, share = false) {
  if (!S.pages.length) return;
  commitEdit(); closeMagic();
  busy('Salvando…');
  try {
    const bytes = await buildPdf();
    let name = S.fileName || 'documento.pdf';
    if (desktop) {
      let path = S.filePath;
      if (as || !path) { busy(null); path = await desktop.saveDialog(as && S.filePath ? S.filePath.replace(/\.pdf$/i, ' (editado).pdf') : S.filePath || name); if (!path) return; busy('Salvando…'); }
      await desktop.writeFile(path, bytes);
      S.filePath = path; S.fileName = path.split(/[\\/]/).pop();
    } else if (native) {
      if (as || !S.savedOnce) {
        busy(null);
        const n = await askText('Nome do arquivo para salvar:', name.replace(/\.pdf$/i, ''));
        if (!n || !n.trim()) return;
        name = n.trim().replace(/[\\/:*?"<>|]/g, '_') + '.pdf';
        busy('Salvando…');
      }
      const r = await savePdf(name, bytes);
      S.fileName = name; S.savedOnce = true; S.lastUri = r.uri;
      setDirty(false);
      toast('Salvo em ' + r.where, 4000);
      if (share) { busy(null); await sharePdf(r.uri, name).catch(() => {}); }
      return;
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    setDirty(false);
    toast('PDF salvo ✓');
  } catch (e) {
    console.error(e); toast('Erro ao salvar: ' + (e.message || e), 5000);
  } finally { busy(null); }
}

// ---------------------------------------------------------------------
//  Início
// ---------------------------------------------------------------------
function bind() {
  fillIcons();
  
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    ({
      open: actOpen, save: () => save(false), saveas: () => save(true), share: () => save(false, true), undo, redo, newdoc: newDocument,
      zoomin: () => setZoom(S.zoom * 1.2), zoomout: () => setZoom(S.zoom / 1.2), zoomfit: () => setZoom(fitZoom()),
      pages: () => $('#sidebar').classList.toggle('hidden'),
      fullscreen: () => (desktop ? desktop.toggleFullscreen() : document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
      addblank: addBlankPage, merge: actMerge,
      searchnext: () => searchGo(1), searchprev: () => searchGo(-1),
    })[act]?.();
  });
  $$('.tool').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  $('#selBar').addEventListener('click', (e) => { const b = e.target.closest('[data-sel]'); if (b) selAction(b.dataset.sel); });
  $('#selBar').addEventListener('pointerdown', (e) => e.stopPropagation());

  const viewer = $('#viewer');
  viewer.addEventListener('pointerdown', onPointerDown);
  viewer.addEventListener('pointermove', onPointerMove);
  viewer.addEventListener('pointerup', onPointerUp);
  viewer.addEventListener('pointercancel', onPointerUp);
  viewer.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch' && !action) hideEraserCursor(); });
  viewer.addEventListener('scroll', () => { updateCurrentPage(); if (S.sel) renderSelection(); if (!$('#magicPop').hidden) { const { p, list } = magicAnnots(); if (p && list.length) showMagicPop(p, magicBBox(list), $('#magicText').disabled ? null : $('#magicText').value); } }, { passive: true });
  viewer.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY); } }, { passive: false });
  viewer.addEventListener('contextmenu', (e) => e.preventDefault());

  $('#pageInput').addEventListener('change', (e) => scrollToPage(clamp((+e.target.value || 1) - 1, 0, S.pages.length - 1)));
  $('#searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (SR.q === e.target.value && SR.hits.length) searchGo(e.shiftKey ? -1 : 1); else runSearch(e.target.value); }
    if (e.key === 'Escape') { e.target.value = ''; runSearch(''); e.target.blur(); }
    e.stopPropagation();
  });
  $('#searchInput').addEventListener('search', (e) => { if (!e.target.value) runSearch(''); });

  // escrita mágica
  const mf = $('#magicFonts');
  for (const k of ['caveat', 'dancing', 'patrick', 'helv', 'times']) {
    const b = document.createElement('button'); b.dataset.font = k; b.textContent = FONTS[k].hand ? 'Abc' : FONTS[k].label; b.style.fontFamily = FONTS[k].css;
    b.onclick = () => { M.font = k; $('#magicText').style.fontFamily = FONTS[k].css; $$('button', mf).forEach((x) => x.classList.toggle('active', x === b)); };
    mf.appendChild(b);
  }
  $('#magicPop').addEventListener('click', (e) => { const b = e.target.closest('[data-magic]'); if (b) magicAction(b.dataset.magic); });
  $('#magicText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) magicAction('apply'); e.stopPropagation(); });

  initSignPad();

  // atalhos de teclado
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, select, [contenteditable]');
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); save(e.shiftKey); return; }
    if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); actOpen(); return; }
    if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#searchInput').focus(); return; }
    if (e.key === 'F11') { e.preventDefault(); $('[data-act=fullscreen]').click(); return; }
    if (typing) return;
    if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (ctrl && (e.key === '+' || e.key === '=')) { e.preventDefault(); setZoom(S.zoom * 1.2); return; }
    if (ctrl && e.key === '-') { e.preventDefault(); setZoom(S.zoom / 1.2); return; }
    if (ctrl && e.key === '0') { e.preventDefault(); setZoom(fitZoom()); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); deleteSelected(); return; }
    if (e.key === 'Escape') { select(null, null); closeMagic(); return; }
    const keys = { v: 'select', h: 'hand', p: 'pen', m: 'highlight', e: 'eraser', t: 'text', f: 'shape' };
    if (!ctrl && keys[e.key.toLowerCase()]) setTool(keys[e.key.toLowerCase()]);
    if (e.key === 'PageDown') scrollToPage(S.cur + 1);
    if (e.key === 'PageUp') scrollToPage(S.cur - 1);
  });

  // arrastar arquivo
  const wel = $('#welcome');
  window.addEventListener('dragover', (e) => { e.preventDefault(); wel.classList.add('dragover'); });
  window.addEventListener('dragleave', () => wel.classList.remove('dragover'));
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); wel.classList.remove('dragover');
    const files = [...e.dataTransfer.files].filter((f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (!files.length) return;
    const data = await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()), path: desktop && f.path })));
    if (S.pages.length && confirm('Juntar ao documento aberto?\n\nOK = juntar no final   •   Cancelar = abrir no lugar')) mergeDocuments(data);
    else openDocument(data[0].data, data[0].name, data[0].path);
  });
  window.addEventListener('resize', () => { if (S.sel) renderSelection(); });
  window.addEventListener('beforeunload', (e) => { if (S.dirty && !desktop) { e.preventDefault(); e.returnValue = ''; } });

  if (innerWidth < 900) $('#sidebar').classList.add('hidden');
}

async function start() {
  bind();
  setTool('pen');
  applyZoomLabel();
  updateUndoButtons();
  document.fonts.load('20px Caveat'); document.fonts.load('20px "Dancing Script"'); document.fonts.load('20px "Patrick Hand"');
  if (native) {
    $('[data-act=fullscreen]').hidden = true;
    onOpenFile(async (uri) => {
      if (!/^(content|file):/i.test(uri)) return;
      try { busy('Abrindo…'); const data = await readUri(uri); busy(null); openDocument(data, nameFromUri(uri), null); }
      catch (e) { busy(null); console.error(e); toast('Não consegui abrir esse arquivo.'); }
    });
    onBack((exit) => {
      if (!$('#signModal').hidden) { $('#signModal').hidden = true; return; }
      if (!$('#magicPop').hidden) { closeMagic(); return; }
      if (S.editing) { commitEdit(); return; }
      if (S.sel) { select(null, null); return; }
      if (S.dirty && !confirm('Sair sem salvar as alterações?')) return;
      exit();
    });
  }
  if (desktop) {
    desktop.onOpenFile((f) => openDocument(f.data, f.name, f.path));
    const f = await desktop.initialFile();
    if (f) openDocument(f.data, f.name, f.path);
  }
}
start();
