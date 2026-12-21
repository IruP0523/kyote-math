'use strict';
/* 共テ数学 過去問ノート — PDFに直接書き込み + マークシート自動採点
 * データはすべてブラウザ内(IndexedDB / localStorage)に保存。サーバー不要。 */

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'build/pdf.worker.min.js';
const PDF_OPTS = { cMapUrl: PDFJS + 'cmaps/', cMapPacked: true, standardFontDataUrl: PDFJS + 'standard_fonts/' };

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const GOJUON = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';

/* ================= IndexedDB ================= */
const DB = (() => {
  let dbp;
  function open() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('kyote-math', 1);
      r.onupgradeneeded = () => { const d = r.result; ['pdf', 'ink', 'kv'].forEach(s => d.objectStoreNames.contains(s) || d.createObjectStore(s)); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode); const st = t.objectStore(store);
      const r = fn(st); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  return {
    get: (s, k) => tx(s, 'readonly', st => st.get(k)),
    put: (s, k, v) => tx(s, 'readwrite', st => st.put(v, k)),
    del: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
    keys: (s) => tx(s, 'readonly', st => st.getAllKeys()),
    async entries(s) {
      const d = await open();
      return new Promise((res, rej) => {
        const out = []; const t = d.transaction(s); const c = t.objectStore(s).openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue(); } else res(out); };
        c.onerror = () => rej(c.error);
      });
    },
  };
})();
const KV = {
  get(k, d = null) { try { const v = localStorage.getItem('kt:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('kt:' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('kt:' + k); },
};

/* ================= 試験の情報 ================= */
// id 例: "2025_IA_本"
function parseFileName(name) {
  const n = name.normalize('NFKC').replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II').replace(/\s/g, '');
  const m = n.match(/(\d{4}).*?数学(IIBC|IIB|IA|I・A|II・B)[_・-]?.*?(本試|追試|本|追).*?(問題|解答)/i)
    || n.match(/(\d{4})[_-](IIBC|IIB|IA)[_-](本|追)[_-](問題|解答)/i);
  if (!m) return null;
  const subj = m[2].replace('・', '').toUpperCase();
  return { id: `${m[1]}_${subj}_${m[3][0]}`, doc: m[4] };
}
function examInfo(id) {
  const [y, subj, kind] = id.split('_'); const year = +y;
  let req = [1, 2], opt = [3, 4, 5], choose = 2, time = 60;
  if (subj === 'IA') {
    if (year >= 2025) { req = [1, 2, 3, 4]; opt = []; choose = 0; time = 70; }
    else if (year >= 2021) time = 70;
    else if (year <= 2014) { req = [1, 2, 3, 4]; opt = []; choose = 0; }
  } else if (subj === 'IIBC') { req = [1, 2, 3]; opt = [4, 5, 6, 7]; choose = 3; time = 70; }
  const subjName = { IA: '数学Ⅰ・A', IIB: '数学Ⅱ・B', IIBC: '数学Ⅱ・B・C' }[subj] || subj;
  return { id, year, subj, kind, req, opt, choose, time,
    title: `${year} ${subjName} ${kind}試験`, short: `${year} ${kind}試験`,
    fileName: doc => `${year}_数学${subj}_${kind}試験_${doc}.pdf` };
}

/* ================= 解答キー =================
 * 書式（1行1項目）:  記号 正解 配点 [u] [e] [if=記号...]
 *   [1]        → 第1問の開始
 *   ウエ 32 2  → ウ=3, エ=2 で2点（全部合って得点）
 *   正解の "-" はマイナス、"|" で別解、u=順不同、e=各記号ごとに部分点、if=…の記号が全部正解のときのみ得点 */
function parseKey(text) {
  const problems = []; let cur = null, meta = null;
  for (let raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    if (line.startsWith('!')) { // 大問構成  !req=1,2 opt=3,4,5 choose=2
      meta = {}; for (const kv of line.slice(1).split(/\s+/)) { const [k, v] = kv.split('='); meta[k] = k === 'choose' ? +v : v ? v.split(',').map(Number) : []; }
      continue;
    }
    const h = line.match(/^\[(\d+)\]/);
    if (h) { cur = { n: +h[1], items: [] }; problems.push(cur); continue; }
    if (!cur) continue;
    const [s, a, p, ...flags] = line.split(/\s+/);
    const item = { s: [...s], a: a.split('|').map(x => [...x]), p: +p || 0, u: null, e: false, cond: null };
    for (const f of flags) { if (f === 'u') item.u = item.s.slice(); else if (f.startsWith('u=')) item.u = [...f.slice(2)]; else if (f === 'e') item.e = true; else if (f.startsWith('if=')) item.cond = [...f.slice(3)]; }
    cur.items.push(item);
  }
  return problems.length ? { problems, meta } : null;
}
function keySource(id) { return KV.get('key:' + id) ?? (window.KEY_SRC || {})[id] ?? null; }
function getKey(id) { const src = keySource(id); return src ? parseKey(src) : null; }
function applyMeta(info) { const k = getKey(info.id); if (k?.meta) { const m = k.meta; if (m.req) info.req = m.req; info.opt = m.opt || []; info.choose = m.choose || 0; } return info; }

/* ================= 状態 ================= */
const S = {
  examId: null, info: null, doc: '問題', pdf: null, pages: [], zoom: KV.get('zoom', 1),
  tool: 'pen', color: '#111111', width: 2.2, fingerDraw: KV.get('fingerDraw', true),
  undo: [], redo: [], loadToken: 0,
};

/* ================= ホーム ================= */
let subjFilter = KV.get('subjFilter', 'IA');
async function renderHome() {
  const pdfKeys = await DB.keys('pdf').catch(() => []);
  const have = {};
  for (const k of pdfKeys) { const m = k.match(/^(.+)_(問題|解答)$/); if (m) (have[m[1]] ||= {})[m[2]] = true; }
  const ids = new Set([...Object.keys(window.KEY_SRC || {}), ...Object.keys(have),
    ...Object.keys(localStorage).filter(k => k.startsWith('kt:key:')).map(k => k.slice(7))]);
  $('#load-hint').classList.toggle('hidden', pdfKeys.length > 0);
  const onlyKey = $('#only-key').checked;
  const list = [...ids].map(examInfo)
    .filter(e => subjFilter === 'IA' ? e.subj === 'IA' : e.subj !== 'IA')
    .filter(e => !onlyKey || keySource(e.id))
    .sort((a, b) => b.year - a.year || (a.kind === '本' ? -1 : 1));
  const el = $('#exam-list'); el.innerHTML = '';
  let lastYear = null;
  for (const e of list) {
    if (e.year !== lastYear) { lastYear = e.year; el.insertAdjacentHTML('beforeend', `<div class="year-head">${e.year}年度${e.year >= 2021 ? '（共通テスト）' : '（センター）'}</div>`); }
    const h = have[e.id] || {}; const hist = KV.get('hist:' + e.id, []);
    const best = hist.length ? Math.max(...hist.map(r => r.score)) : null;
    const last = hist[hist.length - 1];
    const card = document.createElement('button'); card.className = 'card';
    card.innerHTML = `<div class="t">${e.subj === 'IIBC' ? 'ⅡBC ' : e.subj === 'IIB' ? 'ⅡB ' : ''}${e.kind}試験</div>
      <div class="tags">${keySource(e.id) ? '<span class="tag key">自動採点</span>' : '<span class="tag">自己採点</span>'}
      ${h['問題'] ? '' : '<span class="tag nopdf">問題PDFなし</span>'}${h['解答'] ? '' : '<span class="tag">解答PDFなし</span>'}</div>
      ${last ? `<div class="score">前回 ${last.score}/${last.max}点${best !== last.score ? `・最高 ${best}点` : ''}</div>` : ''}`;
    card.onclick = () => openExam(e.id);
    el.appendChild(card);
  }
  if (!list.length) el.innerHTML = '<p class="muted">表示できる年度がありません。PDFを読み込んでください。</p>';
}

async function importPdfFiles(files) {
  let ok = 0; const bad = [];
  for (const f of files) {
    const p = parseFileName(f.name);
    if (!p) { bad.push(f.name); continue; }
    const blob = new Blob([await f.arrayBuffer()], { type: 'application/pdf' });
    await DB.put('pdf', `${p.id}_${p.doc}`, blob); ok++;
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  toast(`${ok}件のPDFを保存しました` + (bad.length ? `（判別できない: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}）` : ''));
  renderHome();
  if (S.examId) openDoc(S.doc);
}

/* ================= 画面切替 ================= */
function show(id) { $$('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }

async function openExam(id) {
  S.examId = id; S.info = applyMeta(examInfo(id));
  $('#exam-title').textContent = S.info.title;
  show('exam');
  timer.load();
  closeSheet();
  renderSheet();
  await openDoc('問題');
}
function backHome() { saveAllInk(); timer.pause(); S.examId = null; S.pdf = null; $('#pages').innerHTML = ''; S.pages = []; show('home'); renderHome(); }

/* ================= PDF ビューア ================= */
function docKey() { return `${S.examId}_${S.doc}`; }

async function loadPdfData(doc) {
  const blob = await DB.get('pdf', `${S.examId}_${doc}`).catch(() => null);
  if (blob) return new Uint8Array(await blob.arrayBuffer());
  try { // リポジトリの pdf/ フォルダに置いた場合
    const r = await fetch('pdf/' + encodeURIComponent(S.info.fileName(doc)));
    if (r.ok && (r.headers.get('content-type') || '').includes('pdf')) return new Uint8Array(await r.arrayBuffer());
  } catch {}
  return null;
}

async function openDoc(doc) {
  saveAllInk();
  const token = ++S.loadToken;
  S.doc = doc; S.undo = []; S.redo = [];
  $$('.doc-tabs button').forEach(b => b.classList.toggle('on', b.dataset.doc === doc));
  const pagesEl = $('#pages'); pagesEl.innerHTML = ''; S.pages = []; S.pdf = null;
  observer.disconnect();
  const data = await loadPdfData(doc);
  if (token !== S.loadToken) return;
  $('#no-pdf').classList.toggle('hidden', !!data);
  $('#no-pdf p').textContent = `${S.info.fileName(doc)} がまだ読み込まれていません。`;
  const sizes = [];
  if (data) {
    try {
      S.pdf = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
    } catch (e) { toast('PDFを開けませんでした'); console.error(e); return; }
    if (token !== S.loadToken) return;
    for (let i = 1; i <= S.pdf.numPages; i++) {
      const pg = await S.pdf.getPage(i); const vp = pg.getViewport({ scale: 1 });
      sizes.push({ w: vp.width, h: vp.height, pdfPage: pg });
    }
  }
  const extra = KV.get('extra:' + docKey(), 0);
  const base = sizes[0] || { w: 595, h: 842 };
  for (let i = 0; i < extra; i++) sizes.push({ w: base.w, h: base.h, blank: true });
  const inks = await Promise.all(sizes.map((_, i) => DB.get('ink', `${docKey()}:${i}`).catch(() => null)));
  if (token !== S.loadToken) return;
  sizes.forEach((sz, i) => addPageEl(sz, i, inks[i] || []));
  layout();
  const pos = KV.get('scroll:' + docKey());
  if (pos != null) requestAnimationFrame(() => { const v = $('#viewer'); v.scrollTop = pos * v.scrollHeight; });
}

function addPageEl(sz, i, strokes) {
  const div = document.createElement('div');
  div.className = 'page' + (sz.blank ? ' blank' : '');
  const pc = document.createElement('canvas'); pc.className = 'pdfc';
  const ic = document.createElement('canvas'); ic.className = 'ink';
  const no = document.createElement('div'); no.className = 'pno'; no.textContent = i + 1;
  div.append(pc, ic, no);
  $('#pages').appendChild(div);
  const page = { idx: i, div, pc, ic, ...sz, strokes, rendered: false, task: null, cssW: 0, cssH: 0 };
  div._page = page;
  S.pages.push(page);
  attachInk(page);
  observer.observe(div);
  return page;
}

function baseWidth() { const v = $('#viewer'); return Math.min(v.clientWidth - 16, 1100); }
function layout() {
  const bw = baseWidth();
  for (const p of S.pages) {
    p.cssW = Math.round(bw * S.zoom); p.cssH = Math.round(p.cssW * p.h / p.w);
    p.div.style.width = p.cssW + 'px'; p.div.style.height = p.cssH + 'px';
    if (p.rendered) { p.rendered = false; if (p.visible) renderPage(p); }
  }
}

const observer = new IntersectionObserver(entries => {
  for (const en of entries) {
    const p = en.target._page; if (!p) continue;
    p.visible = en.isIntersecting;
    if (en.isIntersecting) renderPage(p); else releasePage(p);
  }
}, { root: document.getElementById('viewer'), rootMargin: '120% 0px' });

function canvasScale(p) {
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  const maxPx = 9e6; // iOS Safari のcanvas上限対策
  if (p.cssW * p.cssH * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (p.cssW * p.cssH));
  return dpr;
}
async function renderPage(p) {
  if (p.rendered) return; p.rendered = true;
  const dpr = canvasScale(p);
  p.ic.width = Math.round(p.cssW * dpr); p.ic.height = Math.round(p.cssH * dpr); p.inkDpr = dpr;
  redrawInk(p);
  if (p.blank || !p.pdfPage) { p.pc.width = 1; p.pc.height = 1; return; }
  if (p.task) { try { p.task.cancel(); } catch {} }
  const c = document.createElement('canvas');
  const vp = p.pdfPage.getViewport({ scale: p.cssW / p.w * dpr });
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  p.task = p.pdfPage.render({ canvasContext: c.getContext('2d'), viewport: vp });
  try {
    await p.task.promise;
    if (!p.rendered) return;
    p.pc.width = c.width; p.pc.height = c.height; p.pc.getContext('2d').drawImage(c, 0, 0);
  } catch (e) { if (e?.name !== 'RenderingCancelledException') console.error(e); }
  finally { p.task = null; c.width = c.height = 0; }
}
function releasePage(p) {
  if (!p.rendered) return; p.rendered = false;
  if (p.task) { try { p.task.cancel(); } catch {} }
  p.pc.width = p.pc.height = 0; p.ic.width = p.ic.height = 0;
}

function setZoom(z, anchor) {
  const v = $('#viewer');
  z = Math.max(0.5, Math.min(4, z));
  const old = S.zoom; if (Math.abs(z - old) < 0.001) return;
  const rect = v.getBoundingClientRect();
  const ax = anchor ? anchor.x - rect.left : v.clientWidth / 2, ay = anchor ? anchor.y - rect.top : v.clientHeight / 2;
  const cx = v.scrollLeft + ax, cy = v.scrollTop + ay, r = z / old;
  S.zoom = z; KV.set('zoom', z); layout();
  v.scrollLeft = cx * r - ax; v.scrollTop = cy * r - ay;
}

/* ================= 手書き ================= */
let strokeSeq = Date.now();
function lineW(s, k) { return s.w * k / 600; } // 太さはページ幅基準（拡大で太くなる）
function drawStroke(ctx, s, k) {
  const pts = s.pts; if (pts.length < 3) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = s.c;
  if (s.t === 'hl') {
    ctx.globalAlpha = 0.32; ctx.lineWidth = lineW(s, k) * 7; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(pts[0] * k, pts[1] * k);
    for (let i = 3; i < pts.length; i += 3) ctx.lineTo(pts[i] * k, pts[i + 1] * k);
    ctx.stroke(); ctx.restore(); return;
  }
  if (pts.length === 3) { // 点
    ctx.fillStyle = s.c; ctx.beginPath(); ctx.arc(pts[0] * k, pts[1] * k, lineW(s, k) * 0.6, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return;
  }
  for (let i = 3; i < pts.length; i += 3) drawSeg(ctx, s, k, i);
  ctx.restore();
}
function drawSeg(ctx, s, k, i) {
  const p = s.pts;
  const pr = (p[i + 2] + p[i - 1]) / 2;
  ctx.lineWidth = lineW(s, k) * (0.45 + pr * 1.1);
  ctx.beginPath();
  if (i >= 6) { // 中点をつないで滑らかに
    const mx0 = (p[i - 6] + p[i - 3]) / 2, my0 = (p[i - 5] + p[i - 2]) / 2;
    const mx1 = (p[i - 3] + p[i]) / 2, my1 = (p[i - 2] + p[i + 1]) / 2;
    ctx.moveTo(mx0 * k, my0 * k); ctx.quadraticCurveTo(p[i - 3] * k, p[i - 2] * k, mx1 * k, my1 * k);
  } else { ctx.moveTo(p[i - 3] * k, p[i - 2] * k); ctx.lineTo((p[i - 3] + p[i]) / 2 * k, (p[i - 2] + p[i + 1]) / 2 * k); }
  ctx.stroke();
}
function inkCtx(p) { return p.ctx || (p.ctx = p.ic.getContext('2d', { desynchronized: true })); }
function redrawInk(p, extra) {
  if (!p.ic.width) return;
  const ctx = inkCtx(p);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, p.ic.width, p.ic.height);
  ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0);
  const k = p.cssW;
  for (const s of p.strokes) drawStroke(ctx, s, k);
  if (extra) drawStroke(ctx, extra, k);
}

const saveTimers = {};
function saveInk(p) {
  const key = `${docKey()}:${p.idx}`;
  clearTimeout(saveTimers[key]);
  saveTimers[key] = setTimeout(() => { delete saveTimers[key]; DB.put('ink', key, p.strokes); }, 300);
}
function saveAllInk() {
  for (const k of Object.keys(saveTimers)) { clearTimeout(saveTimers[k]); delete saveTimers[k]; }
  if (!S.examId) return;
  for (const p of S.pages) DB.put('ink', `${docKey()}:${p.idx}`, p.strokes);
  const v = $('#viewer'); if (v.scrollHeight) KV.set('scroll:' + docKey(), v.scrollTop / v.scrollHeight);
}

let active = null;   // 描画中のストローク
let gesture = null;  // 2本指ジェスチャー
function canDraw(e) {
  if (gesture) return false;
  if (e.pointerType === 'pen' || e.pointerType === 'mouse') return true;
  return S.fingerDraw && e.pointerType === 'touch' && e.isPrimary;
}
function localPt(p, e) {
  // 座標はページ幅を1とした値で保存（拡大率に依存しない）
  const r = p.ic.getBoundingClientRect();
  const pr = e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5;
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.width, pr];
}
function attachInk(p) {
  const c = p.ic;
  c.addEventListener('pointerdown', e => {
    if (!canDraw(e)) return;
    if (e.button && e.button !== 0) return;
    e.preventDefault();
    c.setPointerCapture(e.pointerId);
    if (S.tool === 'eraser' || e.button === 5) { active = { page: p, erase: true, id: e.pointerId, removed: [] }; eraseAt(p, e); return; }
    const [x, y, pr] = localPt(p, e);
    const col = S.tool === 'hl' && S.color === '#111111' ? '#ffd400' : S.color;
    active = { page: p, id: e.pointerId, s: { id: strokeSeq++, t: S.tool, c: col, w: S.width, pts: [x, y, pr] } };
    if (S.tool === 'pen') { const ctx = inkCtx(p); ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0); }
    if (e.pointerType === 'pen' && S.fingerDraw && !KV.get('penAuto')) { KV.set('penAuto', 1); setFingerMode(false); toast('ペンを検出：指はスクロール、ペンで書き込みにしました'); }
  });
  c.addEventListener('pointermove', e => {
    if (!active || active.id !== e.pointerId || active.page !== p) return;
    e.preventDefault();
    if (active.erase) { eraseAt(p, e); return; }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    const s = active.s; const ctx = inkCtx(p);
    for (const ev of (evs.length ? evs : [e])) {
      const [x, y, pr] = localPt(p, ev);
      const n = s.pts.length; const dx = x - s.pts[n - 3], dy = y - s.pts[n - 2];
      if (dx * dx + dy * dy < 1e-7) continue;
      const prS = s.pts[n - 1] * 0.65 + pr * 0.35;
      s.pts.push(x, y, prS);
      if (s.t === 'pen') { ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = s.c; drawSeg(ctx, s, p.cssW, s.pts.length - 3); ctx.restore(); }
    }
    if (s.t === 'hl' && !active.raf) active.raf = requestAnimationFrame(() => { if (active) { active.raf = 0; redrawInk(p, active.s); } });
  });
  const end = e => {
    if (!active || active.id !== e.pointerId || active.page !== p) return;
    const a = active; active = null;
    if (a.raf) cancelAnimationFrame(a.raf);
    if (a.erase) { if (a.removed.length) pushOp({ type: 'del', page: p.idx, strokes: a.removed }); return; }
    if (e.type === 'pointercancel' && a.s.pts.length < 9) { redrawInk(p); return; }
    p.strokes.push(a.s); redrawInk(p); saveInk(p);
    pushOp({ type: 'add', page: p.idx, strokes: [a.s] });
  };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
}
function eraseAt(p, e) {
  const [x, y] = localPt(p, e); const r = 14 / p.cssW; const r2 = r * r;
  const keep = [];
  for (const s of p.strokes) {
    let hit = false; const pts = s.pts; const rr = s.t === 'hl' ? r2 * 4 : r2;
    for (let i = 0; i < pts.length; i += 3) { const dx = pts[i] - x, dy = pts[i + 1] - y; if (dx * dx + dy * dy < rr) { hit = true; break; } }
    if (hit) active.removed.push(s); else keep.push(s);
  }
  if (keep.length !== p.strokes.length) { p.strokes = keep; redrawInk(p); saveInk(p); }
}
function cancelActive() {
  if (!active) return; const p = active.page;
  if (active.erase && active.removed.length) { p.strokes.push(...active.removed); saveInk(p); }
  active = null; redrawInk(p);
}
function pushOp(op) { S.undo.push(op); if (S.undo.length > 300) S.undo.shift(); S.redo = []; }
function applyOp(op, inverse) {
  const p = S.pages[op.page]; if (!p) return;
  const add = (op.type === 'add') !== inverse;
  if (add) p.strokes.push(...op.strokes);
  else { const ids = new Set(op.strokes.map(s => s.id)); p.strokes = p.strokes.filter(s => !ids.has(s.id)); }
  redrawInk(p); saveInk(p);
  p.div.scrollIntoView({ block: 'nearest' });
}
function undo() { const op = S.undo.pop(); if (!op) return; applyOp(op, true); S.redo.push(op); }
function redo() { const op = S.redo.pop(); if (!op) return; applyOp(op, false); S.undo.push(op); }

// iPadのApple Pencilでスクロールしないように（ペンのみモード時）
$('#pages').addEventListener('touchstart', e => {
  if ([...e.touches].some(t => t.touchType === 'stylus')) e.preventDefault();
}, { passive: false });

// 2本指: ピンチ拡大・パン
const viewerEl = document.getElementById('viewer');
function tinfo(ts) { const a = ts[0], b = ts[1]; return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }; }
viewerEl.addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || [...e.touches].some(t => t.touchType === 'stylus')) return;
  e.preventDefault();
  if (active && active.page && !active.erase && active.s && active.id != null) cancelActive();
  const t = tinfo(e.touches); const r = viewerEl.getBoundingClientRect();
  gesture = { t0: t, s: 1, ox: viewerEl.scrollLeft + t.x - r.left, oy: viewerEl.scrollTop + t.y - r.top, sl: viewerEl.scrollLeft, st: viewerEl.scrollTop };
  const pg = $('#pages'); pg.style.transformOrigin = `${gesture.ox}px ${gesture.oy}px`;
}, { passive: false });
viewerEl.addEventListener('touchmove', e => {
  if (!gesture || e.touches.length < 2) return;
  e.preventDefault();
  const t = tinfo(e.touches);
  const s = Math.max(0.5 / S.zoom, Math.min(4 / S.zoom, t.d / gesture.t0.d));
  gesture.s = s; gesture.t = t;
  $('#pages').style.transform = `translate(${t.x - gesture.t0.x}px, ${t.y - gesture.t0.y}px) scale(${s})`;
}, { passive: false });
const endGesture = e => {
  if (!gesture || e.touches.length >= 2) return;
  const g = gesture; gesture = null;
  const pg = $('#pages'); pg.style.transform = ''; pg.style.transformOrigin = '';
  const t = g.t || g.t0; const r = viewerEl.getBoundingClientRect();
  const old = S.zoom; const z = Math.max(0.5, Math.min(4, old * g.s)); const k = z / old;
  if (Math.abs(k - 1) > 0.01) { S.zoom = z; KV.set('zoom', z); layout(); }
  viewerEl.scrollLeft = g.ox * k - (t.x - r.left);
  viewerEl.scrollTop = g.oy * k - (t.y - r.top);
};
viewerEl.addEventListener('touchend', endGesture); viewerEl.addEventListener('touchcancel', endGesture);
// トラックパッド・Ctrl+ホイール
viewerEl.addEventListener('wheel', e => {
  if (!e.ctrlKey) return; e.preventDefault();
  setZoom(S.zoom * Math.exp(-e.deltaY * 0.01), { x: e.clientX, y: e.clientY });
}, { passive: false });

/* ================= タイマー ================= */
const timer = {
  st: null, iv: null,
  load() { this.st = KV.get('timer:' + S.examId, { elapsed: 0, running: false, since: 0 }); if (this.st.running) this.st.since = Date.now(); this.tick(); this.loop(); },
  save() { if (S.examId) KV.set('timer:' + S.examId, this.st); },
  elapsed() { return this.st.elapsed + (this.st.running ? (Date.now() - this.st.since) / 1000 : 0); },
  toggle() { if (this.st.running) this.pause(); else { this.st.running = true; this.st.since = Date.now(); this.save(); } this.tick(); },
  pause() { if (!this.st?.running) return; this.st.elapsed = this.elapsed(); this.st.running = false; this.save(); this.tick(); },
  reset() { this.st = { elapsed: 0, running: false, since: 0 }; this.save(); this.tick(); },
  loop() { clearInterval(this.iv); this.iv = setInterval(() => this.tick(), 1000); },
  tick() {
    if (!this.st || !S.info) return;
    const lim = S.info.time * 60; const el = this.elapsed(); const rem = lim - el;
    const a = Math.abs(Math.floor(rem)); const t = `${rem < 0 ? '+' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
    const b = $('#timer'); b.textContent = (!this.st.running && el === 0) ? `▶ ${S.info.time}分` : t;
    b.classList.toggle('run', this.st.running && rem >= 0); b.classList.toggle('over', rem < 0);
    if (this.st.running && rem < 0 && !this.warned) { this.warned = true; toast('試験時間終了です'); }
    if (rem >= 0) this.warned = false;
  },
};
(() => {
  const b = $('#timer'); let lp = null, long = false;
  b.addEventListener('pointerdown', () => { long = false; lp = setTimeout(() => { long = true; if (confirm('タイマーをリセットしますか？')) timer.reset(); }, 650); });
  b.addEventListener('pointerup', () => { clearTimeout(lp); if (!long) timer.toggle(); });
  b.addEventListener('pointerleave', () => clearTimeout(lp));
})();

/* ================= マークシート ================= */
let cur = null;      // {q, k}
let graded = null;   // 採点結果
function ansKey() { return 'ans:' + S.examId; }
function getAns() { return KV.get(ansKey(), {}); }
function setAns(a) { KV.set(ansKey(), a); }

function renderSheet() {
  const body = $('#sheet-body'); body.innerHTML = '';
  const key = getKey(S.examId); const ans = getAns(); const info = S.info;
  $('#btn-grade').textContent = key ? '採点する' : '点数を記録';
  if (!key) { renderSelfGrade(body); $('#mark-count').textContent = ''; return; }
  let filled = 0, total = 0;
  for (const prob of key.problems) {
    const isOpt = info.opt.includes(prob.n);
    const g = graded?.perQ.find(q => q.n === prob.n);
    const maxQ = prob.items.reduce((a, b) => a + b.p, 0);
    const head = document.createElement('div'); head.className = 'q-head';
    head.innerHTML = `第${prob.n}問 <span class="opt">${isOpt ? '選択' : '必答'}・${maxQ}点</span>${g ? `<span class="qs">${g.got}/${g.max}点${isOpt && !g.chosen ? '（不採用）' : ''}</span>` : ''}`;
    body.appendChild(head);
    const wrap = document.createElement('div'); wrap.className = 'items';
    prob.items.forEach((it, ii) => {
      const item = document.createElement('div'); item.className = 'item';
      const r = g?.items[ii];
      const blank = it.s.every(k => (ans[`${prob.n}:${k}`] ?? '') === '');
      if (r) item.classList.add(r.ok ? 'ok' : blank ? 'na' : 'ng');
      for (const k of it.s) {
        total++; const v = ans[`${prob.n}:${k}`] ?? ''; if (v !== '') filled++;
        const cell = document.createElement('button'); cell.className = 'cell'; cell.dataset.q = prob.n; cell.dataset.k = k;
        if (cur && cur.q === prob.n && cur.k === k) cell.classList.add('cur');
        cell.innerHTML = `<span class="k">${k}</span><span class="v">${v === '-' ? '−' : v}</span>`;
        cell.onclick = () => selectCell(prob.n, k);
        item.appendChild(cell);
      }
      if (r && !r.ok) item.insertAdjacentHTML('beforeend', `<span class="ans">${it.a[0].map(c => c === '-' ? '−' : c).join('')}${it.u ? '<br>順不同' : ''}${r.got ? `<br>${r.got}点` : ''}</span>`);
      item.insertAdjacentHTML('beforeend', `<span class="pts">${it.p}点</span>`);
      wrap.appendChild(item);
    });
    body.appendChild(wrap);
  }
  $('#mark-count').textContent = `${filled}/${total}`;
}

function renderSelfGrade(body) {
  const info = S.info; const nums = [...info.req, ...info.opt];
  const saved = KV.get('self:' + S.examId, {});
  body.innerHTML = `<p class="muted">この年度の解答キーは入っていません。上の「解答」タブで解答PDFを見ながら、大問ごとの点数を入れて記録できます。<br>「解答キー編集」でキーを入力すれば自動採点もできます。</p>
    <div class="selfgrade">${nums.map(n => `<label>第${n}問${info.opt.includes(n) ? '（選択）' : ''} <input type="number" inputmode="numeric" min="0" max="40" data-n="${n}" value="${saved[n] ?? ''}"> 点</label>`).join('')}
    <label>満点 <input type="number" id="self-max" value="${saved.max ?? 100}"></label></div>`;
  $$('.selfgrade input', body).forEach(inp => inp.oninput = () => {
    const o = {}; $$('.selfgrade input[data-n]', body).forEach(i => { if (i.value !== '') o[i.dataset.n] = +i.value; }); o.max = +$('#self-max').value || 100;
    KV.set('self:' + S.examId, o);
  });
}

function orderList() {
  const key = getKey(S.examId); if (!key) return [];
  const out = []; for (const p of key.problems) for (const it of p.items) for (const k of it.s) out.push({ q: p.n, k });
  return out;
}
function selectCell(q, k) {
  cur = { q, k };
  $$('.cell').forEach(c => c.classList.toggle('cur', +c.dataset.q === q && c.dataset.k === k));
  $('#keypad').classList.remove('hidden'); $('#sheet').classList.add('kp');
  $('#kp-label').textContent = `第${q}問　${k} に入る数`;
  const cell = $(`.cell[data-q="${q}"][data-k="${k}"]`);
  if (cell) requestAnimationFrame(() => cell.scrollIntoView({ block: 'nearest' }));
}
function moveCur(d) {
  const L = orderList(); if (!cur) return;
  const i = L.findIndex(x => x.q === cur.q && x.k === cur.k);
  const n = L[i + d]; if (n) selectCell(n.q, n.k);
}
function typeKey(v) {
  if (!cur) return;
  if (v === 'close') { cur = null; $('#keypad').classList.add('hidden'); $('#sheet').classList.remove('kp'); renderSheet(); return; }
  if (v === 'next') return moveCur(1);
  if (v === 'prev') return moveCur(-1);
  const a = getAns(); const id = `${cur.q}:${cur.k}`;
  if (v === 'del') delete a[id]; else a[id] = v;
  setAns(a); graded = null;
  const cell = $(`.cell[data-q="${cur.q}"][data-k="${cur.k}"] .v`); if (cell) cell.textContent = v === 'del' ? '' : (v === '-' ? '−' : v);
  $$('.item.ok, .item.ng, .item.na').forEach(x => x.classList.remove('ok', 'ng', 'na'));
  if (v !== 'del') moveCur(1);
  const filled = Object.keys(a).filter(k => a[k] !== '').length; const tot = orderList().length;
  $('#mark-count').textContent = `${filled}/${tot}`;
}

/* ---- 採点 ---- */
function gradeExam() {
  const key = getKey(S.examId); const ans = getAns(); const info = S.info;
  const perQ = key.problems.map(prob => {
    const val = k => ans[`${prob.n}:${k}`] ?? '';
    const base = prob.items.map(it => {
      const vals = it.s.map(val); let best = 0, full = false;
      const uIdx = it.u ? it.s.map((k, i) => it.u.includes(k) ? i : -1).filter(i => i >= 0) : [];
      for (const alt of it.a) {
        let m = 0;
        alt.forEach((ch, i) => { if (!uIdx.includes(i) && vals[i] === ch) m++; });
        const pool = uIdx.map(i => alt[i]); // 順不同の部分は集合として比較
        for (const i of uIdx) { const j = pool.indexOf(vals[i]); if (vals[i] !== '' && j >= 0) { m++; pool.splice(j, 1); } }
        if (m > best) best = m; if (m === alt.length) full = true;
      }
      return { full, matched: best, len: it.s.length };
    });
    const symOk = {}; prob.items.forEach((it, i) => it.s.forEach(k => symOk[k] = base[i].full));
    const items = prob.items.map((it, i) => {
      const b = base[i]; let ok = b.full;
      if (it.cond && !it.cond.every(k => symOk[k])) ok = false;
      let got = ok ? it.p : (it.e && !it.cond ? Math.round(it.p * b.matched / b.len * 10) / 10 : 0);
      return { ok, got };
    });
    const got = items.reduce((a, b) => a + b.got, 0);
    const answered = prob.items.some(it => it.s.some(k => val(k) !== ''));
    return { n: prob.n, got: Math.round(got * 10) / 10, max: prob.items.reduce((a, b) => a + b.p, 0), items, answered, chosen: true };
  });
  // 選択問題：解答したもののうち得点の高い順に規定数まで採用
  let note = '';
  if (info.choose) {
    const opts = perQ.filter(q => info.opt.includes(q.n));
    let cand = opts.filter(q => q.answered);
    if (cand.length > info.choose) note = `選択問題を${cand.length}題解答していたので、得点の高い${info.choose}題を採用しました。`;
    if (cand.length < info.choose) cand = [...cand, ...opts.filter(q => !q.answered)];
    const pick = new Set([...cand].sort((a, b) => b.got - a.got).slice(0, info.choose).map(q => q.n));
    opts.forEach(q => q.chosen = pick.has(q.n));
  }
  const score = Math.round(perQ.filter(q => q.chosen).reduce((a, q) => a + q.got, 0) * 10) / 10;
  const max = perQ.filter(q => q.chosen).reduce((a, q) => a + q.max, 0);
  return { perQ, score, max, note };
}

function doGrade() {
  const key = getKey(S.examId);
  let rec;
  if (!key) {
    const o = KV.get('self:' + S.examId, {});
    const nums = [...S.info.req, ...S.info.opt].filter(n => o[n] != null);
    if (!nums.length) { toast('大問ごとの点数を入力してください'); return; }
    rec = { date: Date.now(), score: nums.reduce((a, n) => a + o[n], 0), max: o.max || 100, perQ: nums.map(n => ({ n, got: o[n] })), sec: Math.round(timer.elapsed()), self: true };
  } else {
    graded = gradeExam();
    rec = { date: Date.now(), score: graded.score, max: graded.max, perQ: graded.perQ.map(q => ({ n: q.n, got: q.got, max: q.max, chosen: q.chosen })), sec: Math.round(timer.elapsed()) };
    renderSheet();
  }
  timer.pause();
  const hist = KV.get('hist:' + S.examId, []); hist.push(rec); KV.set('hist:' + S.examId, hist);
  showResult(rec, graded?.note);
}

function showResult(rec, note) {
  const hist = KV.get('hist:' + S.examId, []);
  const m = Math.floor(rec.sec / 60), s = rec.sec % 60;
  const rows = rec.perQ.map(q => `<tr><td>第${q.n}問${q.chosen === false ? '（不採用）' : ''}</td><td class="r">${q.got}${q.max ? ` / ${q.max}` : ''}</td></tr>`).join('');
  const past = hist.slice(-8).reverse().map(r => `<tr><td>${new Date(r.date).toLocaleDateString('ja-JP')}</td><td class="r">${r.score}/${r.max}点</td><td class="r muted">${r.sec ? Math.round(r.sec / 60) + '分' : ''}</td></tr>`).join('');
  openModal('採点結果', `
    <div class="big-score">${rec.score}<small> / ${rec.max}点</small></div>
    <p class="muted" style="text-align:center">かかった時間 ${m}分${s}秒 ／ 試験時間 ${S.info.time}分</p>
    ${note ? `<p class="muted">${note}</p>` : ''}
    <table class="score-table">${rows}</table>
    ${rec.self ? '' : '<p class="muted">マークシート上で、正解は緑、不正解は赤で表示しています（右に正解）。</p>'}
    <h4>これまでの記録</h4><table class="score-table">${past}</table>`);
}

function openModal(title, html) { $('#modal-title').textContent = title; $('#modal-body').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }

function openKeyEditor() {
  const src = keySource(S.examId) || `# 例\n[1]\nア 3 2\nイウ -2 3\nエ 5 2 if=アイウ\n[2]\nアイ 13 4 u e\n`;
  openModal('解答キー編集', `
    <p class="muted">1行に「記号 正解 配点」。<code>[1]</code>で第1問。マイナスは <code>-</code>、別解は <code>|</code>、順不同は末尾に <code>u</code>、記号ごとの部分点は <code>e</code>、条件付き正解は <code>if=記号</code>。</p>
    <textarea class="keyedit" id="key-text" spellcheck="false">${src.replace(/</g, '&lt;')}</textarea>
    <div class="row"><button class="btn primary" id="key-save">保存</button>
    ${(window.KEY_SRC || {})[S.examId] ? '<button class="btn" id="key-reset">標準に戻す</button>' : ''}</div>`);
  $('#key-save').onclick = () => {
    const t = $('#key-text').value; const k = parseKey(t);
    if (!k) { toast('キーを読み取れませんでした'); return; }
    KV.set('key:' + S.examId, t); S.info = applyMeta(examInfo(S.examId)); graded = null; closeModal(); renderSheet(); toast('解答キーを保存しました');
  };
  const rs = $('#key-reset'); if (rs) rs.onclick = () => { KV.del('key:' + S.examId); graded = null; closeModal(); renderSheet(); toast('標準のキーに戻しました'); };
}

function openSheet() { $('#sheet').classList.add('open'); $('#exam').classList.add('sheet-open'); if (window.innerWidth >= 900) setTimeout(layout, 250); }
function closeSheet() { $('#sheet').classList.remove('open', 'kp'); $('#exam').classList.remove('sheet-open'); $('#keypad').classList.add('hidden'); cur = null; if (window.innerWidth >= 900) setTimeout(layout, 250); }

/* ================= データの書き出し・読み込み ================= */
async function exportData() {
  const kv = {}; for (const k of Object.keys(localStorage)) if (k.startsWith('kt:')) kv[k] = localStorage.getItem(k);
  const ink = await DB.entries('ink');
  const blob = new Blob([JSON.stringify({ v: 1, kv, ink })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `kyote-math-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importData(file) {
  try {
    const d = JSON.parse(await file.text());
    for (const [k, v] of Object.entries(d.kv || {})) localStorage.setItem(k, v);
    for (const [k, v] of d.ink || []) await DB.put('ink', k, v);
    toast('データを読み込みました'); renderHome();
  } catch { toast('読み込めませんでした'); }
}

/* ================= その他UI ================= */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

function setFingerMode(on) {
  S.fingerDraw = on; KV.set('fingerDraw', on);
  const b = $('#btn-finger'); b.textContent = on ? '指でも書く' : 'ペンのみ'; b.classList.toggle('on', !on);
  $('#viewer').classList.toggle('pen-only', !on);
}

function bind() {
  $('#btn-load').onclick = () => $('#file-input').click();
  $('#btn-load2').onclick = () => $('#file-input').click();
  $('#file-input').onchange = e => { importPdfFiles([...e.target.files]); e.target.value = ''; };
  $$('#subj-filter button').forEach(b => { b.classList.toggle('on', b.dataset.v === subjFilter); b.onclick = () => { subjFilter = b.dataset.v; KV.set('subjFilter', subjFilter); $$('#subj-filter button').forEach(x => x.classList.toggle('on', x === b)); renderHome(); }; });
  $('#only-key').onchange = renderHome;
  $('#btn-export').onclick = exportData;
  $('#btn-import').onclick = () => $('#import-input').click();
  $('#import-input').onchange = e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; };

  $('#btn-back').onclick = backHome;
  $$('.doc-tabs button').forEach(b => b.onclick = () => { if (S.doc !== b.dataset.doc) openDoc(b.dataset.doc); });
  $$('.tool').forEach(b => b.onclick = () => { S.tool = b.dataset.tool; $$('.tool').forEach(x => x.classList.toggle('on', x === b)); $('#viewer').classList.toggle('erasing', S.tool === 'eraser'); });
  $$('.sw').forEach(b => b.onclick = () => { S.color = b.dataset.color; $$('.sw').forEach(x => x.classList.toggle('on', x === b)); if (S.tool === 'eraser') $('.tool[data-tool=pen]').click(); });
  $$('.wd').forEach(b => b.onclick = () => { S.width = +b.dataset.w; $$('.wd').forEach(x => x.classList.toggle('on', x === b)); });
  $('#btn-undo').onclick = undo; $('#btn-redo').onclick = redo;
  $('#zoom-in').onclick = () => setZoom(S.zoom * 1.25);
  $('#zoom-out').onclick = () => setZoom(S.zoom / 1.25);
  $('#btn-finger').onclick = () => { setFingerMode(!S.fingerDraw); toast(S.fingerDraw ? '指でも書けます（2本指でスクロール・拡大）' : 'ペンだけで書けます（指でスクロール）'); };
  $('#btn-addpage').onclick = () => {
    const k = 'extra:' + docKey(); KV.set(k, KV.get(k, 0) + 1);
    const base = S.pages[0] || { w: 595, h: 842 };
    const p = addPageEl({ w: base.w, h: base.h, blank: true }, S.pages.length, []);
    layout(); p.div.scrollIntoView({ behavior: 'smooth' });
  };
  $('#btn-clear').onclick = () => {
    const v = $('#viewer'); const mid = v.getBoundingClientRect().top + v.clientHeight / 2;
    const p = S.pages.find(p => { const r = p.div.getBoundingClientRect(); return r.top <= mid && r.bottom >= mid; }) || S.pages[0];
    if (!p || !p.strokes.length) { toast('このページに書き込みはありません'); return; }
    if (!confirm(`${p.idx + 1}ページの書き込みを消しますか？（元に戻すで復元できます）`)) return;
    pushOp({ type: 'del', page: p.idx, strokes: p.strokes.slice() }); p.strokes = []; redrawInk(p); saveInk(p);
  };

  $('#btn-sheet').onclick = openSheet; $('#btn-sheet-close').onclick = closeSheet;
  $$('.kp-grid button').forEach(b => b.addEventListener('click', () => typeKey(b.dataset.k)));
  $('#btn-grade').onclick = doGrade;
  $('#btn-keyedit').onclick = openKeyEditor;
  $('#btn-reset').onclick = () => {
    if (!confirm('マークした答えを全部消して、タイマーもリセットしますか？\n（書き込みは残ります）')) return;
    KV.del(ansKey()); KV.del('self:' + S.examId); graded = null; cur = null; timer.reset(); $('#keypad').classList.add('hidden'); renderSheet();
  };
  $('#modal-close').onclick = closeModal;
  $('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };

  document.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea')) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (!cur) return;
    const m = { Backspace: 'del', Delete: 'del', ArrowRight: 'next', ArrowLeft: 'prev', Enter: 'next', Escape: 'close', '−': '-' };
    const k = m[e.key] || (/^[0-9abcd\-±]$/.test(e.key) ? e.key : null);
    if (k) { e.preventDefault(); typeKey(k); }
  });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (S.examId) layout(); }, 200); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveAllInk(); });
  window.addEventListener('pagehide', saveAllInk);
  setFingerMode(S.fingerDraw);
}

bind();
renderHome();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
