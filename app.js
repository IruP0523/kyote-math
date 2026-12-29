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
  set(k, v) { localStorage.setItem('kt:' + k, JSON.stringify(v)); KV.touch(k); },
  del(k) { localStorage.removeItem('kt:' + k); KV.touch(k); },
  // 同期用に、キーごとの最終更新時刻を記録する（sync: で始まるキーは端末ごとの設定なので対象外）
  touch(k) {
    if (k.startsWith('sync:')) return;
    try { const m = JSON.parse(localStorage.getItem('kt:sync:mt') || '{}'); m[k] = Date.now(); localStorage.setItem('kt:sync:mt', JSON.stringify(m)); } catch {}
  },
};
// 書き込み（ink）の保存。中身が変わったときだけ保存して、同期用に更新時刻を残す
const inkCache = {};
function inkPut(key, strokes) {
  const j = JSON.stringify(strokes || []);
  if (inkCache[key] === j) return Promise.resolve();
  inkCache[key] = j;
  try { const m = JSON.parse(localStorage.getItem('kt:sync:inkmt') || '{}'); m[key] = Date.now(); localStorage.setItem('kt:sync:inkmt', JSON.stringify(m)); } catch {}
  return DB.put('ink', key, strokes);
}
const syncSoon = () => window.Sync?.soon();

/* ================= 科目・試験の情報 =================
 * 数学の id: "2025_IA_本"（PDF＋記号マーク）／ 選択式科目の id: "seikei_2025_本" */
const SUBJECTS = [
  { key: 'IA', name: '数学ⅠA', short: 'ⅠA', type: 'math' },
  { key: 'IIB', name: '数学ⅡB・C', short: 'ⅡB', type: 'math' },
  // 国語：2025年度から第3問（実用文）が加わり5題・90分。解説は年度ごとに追加中（data/koku_ans.js の xkeys が解説のある回）
  { key: 'koku', name: '国語', short: '国語', type: 'mc', pdf: '国語', re: /国語/, time: y => y >= 2025 ? 90 : 80, dai: y => y >= 2025 ? 5 : 4, full: 200 },
  // 英語リーディング：2020年度までは筆記（200点満点）、2021年度から100点満点、2025年度から8題。正解・配点のみ（解説なし）
  { key: 'eng', name: '英語リーディング', short: '英語R', type: 'mc', pdf: '英語R', re: /英語(R(?![a-z])|\(?(リーディング|筆記))/i, time: 80, full: y => y >= 2021 ? 100 : 200, dai: y => y >= 2025 ? 8 : 6, x: false },
  // 英語リスニング：音声(mp3)とスクリプトPDFも端末で読み込む（lis.js）。2020年度まで50点満点、2021年度から100点満点
  { key: 'lis', name: '英語リスニング', short: 'リスニング', type: 'mc', pdf: '英語リスニング', re: /リスニング/, time: 30, full: y => y >= 2021 ? 100 : 50, dai: y => y >= 2021 ? 6 : 4 },
  { key: 'seikei', name: '政治・経済', short: '政経', type: 'mc', pdf: '政治経済', re: /政治経済|政治・経済|政経/, time: 60 },
  { key: 'geo', name: '地理', short: '地理', type: 'mc', pdf: '地理', re: /地理/, time: 60 },
  { key: 'chi', name: '地学基礎', short: '地学', type: 'mc', pdf: '地学基礎', re: /地学基礎/, time: 30 },
  { key: 'bio', name: '生物基礎', short: '生物', type: 'mc', pdf: '生物基礎', re: /生物基礎/, time: 30 },
  // 情報Ⅰ：解答欄が「ア・イ・ウ…」。行の6番目が記号、7番目が組の先頭の番号（解説・間違えた問題は組ごと）
  { key: 'inf', name: '情報Ⅰ', short: '情報', type: 'mc', pdf: '情報I', re: /情報(I(?!I)|_|$)/, time: 60, dai: () => 4 },
  // 情報関係基礎（情報Ⅰの前身・〜2025年度）：記号マーク＋選択問題なので数学と同じ方式で採点（id は "2024_JK_本"、キーは data/jk_keys.js）
  { key: 'JK', name: '情報関係基礎', short: '情報基礎', type: 'math' },
];
const SUBJ = Object.fromEntries(SUBJECTS.map(x => [x.key, x]));
const subjOfId = id => { const p = id.split('_')[0]; return SUBJ[p] ? p : (['IA', 'JK'].includes(id.split('_')[1]) ? id.split('_')[1] : 'IIB'); };

const MX_IDS = window.MX_IDS || []; // 数学の解説がある回（data/mx_ids.js）
const loaded = {};
function loadScript(src) {
  return loaded[src] ||= new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = src; sc.onload = res; sc.onerror = () => { delete loaded[src]; rej(new Error(src)); }; document.head.appendChild(sc); });
}
const mcData = sub => (window.MCD || {})[sub] || {};
async function loadSubject(sub, part = 'ans') { if (SUBJ[sub]?.type === 'mc' && !mcData(sub)[part]) await loadScript(`data/${sub}_${part}.js`); return mcData(sub)[part]; }

function parseFileName(name) {
  const n = name.normalize('NFKC').replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II').replace(/\s/g, '');
  const m = n.match(/(\d{4}).*?数学(IIBC|IIB|IA|I・A|II・B)[_・-]?.*?(本試|追試|本|追).*?(問題|解答)/i)
    || n.match(/(\d{4})[_-](IIBC|IIB|IA)[_-](本|追)[_-](問題|解答)/i);
  if (m) return { id: `${m[1]}_${m[2].replace('・', '').toUpperCase()}_${m[3][0]}`, doc: m[4] };
  if (/情報関係基礎/.test(n)) { // 例: 情報関係基礎2024本試験R問題.pdf / 〜正解.pdf / 〜正答.pdf / 1995試行問題.pdf
    const jy = n.match(/(\d{4})/), jk = n.match(/(本試|追試|試行)/), jd = n.match(/(問題|解答|正解|正答)/);
    return jy && jk && jd ? { id: `${jy[1]}_JK_${jk[1][0]}`, doc: jd[1] === '問題' ? '問題' : '解答' } : null;
  }
  const le = n.match(/(\d{4})_listening_(main|supplementary)_(question|answer|script|full)\.(pdf|mp3)$/i); // 例: 2026_listening_supplementary_full.mp3
  if (le) return { id: `lis_${le[1]}_${/main/i.test(le[2]) ? '本' : '追'}`, doc: { question: '問題', answer: '解答', script: 'スクリプト', full: '音声' }[le[3].toLowerCase()] };
  const y = n.match(/(\d{4})/), k = n.match(/(本試|追試)/);
  if (y && k && SUBJ.lis.re.test(n)) { // リスニングは 問題・解答・スクリプト・音声。大問ごとに分かれた解答・スクリプト（第1問〜第4問）にも対応
    const part = n.match(/第(\d)問/), ld = /\.(mp3|m4a|wav)$/i.test(n) || /音声/.test(n) ? '音声' : /スクリプト/.test(n) ? 'スクリプト' : (n.match(/(問題|解答)/) || [])[1];
    return ld ? { id: `lis_${y[1]}_${k[1][0]}`, doc: ld + (part && ld !== '音声' ? '@' + part[1] : '') } : null;
  }
  const d = n.match(/(問題|解答)/);
  if (!y || !k || !d) return null;
  const sub = SUBJECTS.find(x => x.type === 'mc' && x.re.test(n));
  return sub ? { id: `${sub.key}_${y[1]}_${k[1][0]}`, doc: d[1] } : null;
}
function examInfo(id) {
  const sk = subjOfId(id);
  if (SUBJ[sk].type === 'mc') {
    const [, y, kind] = id.split('_'); const sb = SUBJ[sk];
    const req = sb.dai ? Array.from({ length: sb.dai(+y) }, (_, i) => i + 1) : [1, 2, 3, 4, 5, 6]; // 正解データがない年度の自己採点用
    return { id, type: 'mc', sub: sk, year: +y, kind, req, opt: [], choose: 0, time: typeof sb.time === 'function' ? sb.time(+y) : sb.time, akey: `${y}_${kind === '本' ? 'hon' : 'tsui'}`,
      title: `${y} ${sb.name} ${kind}試験`, short: `${y} ${kind}試験`, fileName: doc => `${y}_${sb.pdf}_${kind}試験_${doc}.${doc === '音声' ? 'mp3' : 'pdf'}` };
  }
  const [y, subj, kind] = id.split('_'); const year = +y;
  let req = [1, 2], opt = [3, 4, 5], choose = 2, time = 60;
  if (subj === 'IA') {
    if (year >= 2025) { req = [1, 2, 3, 4]; opt = []; choose = 0; time = 70; }
    else if (year >= 2021) time = 70;
    else if (year <= 2014) { req = [1, 2, 3, 4]; opt = []; choose = 0; }
  } else if (subj === 'IIBC') { req = [1, 2, 3]; opt = [4, 5, 6, 7]; choose = 3; time = 70; }
  else if (subj === 'JK') { opt = [3, 4]; choose = 1; }
  const subjName = { IA: '数学Ⅰ・A', IIB: '数学Ⅱ・B', IIBC: '数学Ⅱ・B・C', JK: year >= 2025 ? '旧情報関係基礎' : '情報関係基礎' }[subj] || subj;
  const kn = kind === '予' ? '予想問題' : kind === '試' ? '試行問題' : kind + '試験'; // 予＝オリジナル予想問題（pdf/ 同梱）
  return { id, type: 'math', sub: sk, year, subj, kind, req, opt, choose, time,
    title: `${year} ${subjName} ${kn}`, short: `${year} ${kn}`,
    fileName: doc => subj === 'JK' ? `情報関係基礎${year}${kind === '試' ? '試行' : kn}${doc === '解答' ? '正解' : doc}.pdf` : `${year}_数学${subj}_${kn}_${doc}.pdf` };
}
function mcRows(info) { return (mcData(info.sub).ans || {})[info.akey]?.q || null; }
/* 情報Ⅰのように記号（ア・イ…）で答える科目。組＝まとめて採点する欄 */
const mcGroup = (rows, n) => { const r = rows.find(x => x[0] === +n); return !r ? [] : r[5] ? rows.filter(x => x[6] === r[6]) : [r]; };
const mcSym = g => g[0]?.[5] ? g.map(r => r[5]).join('・') : String(g[0]?.[0] ?? '');
const mcFree = g => /順不同/.test(g[0][3]);
const mcAnsText = g => !g[0][5] ? g[0][3] : mcFree(g) ? g[0][3] : g.map(r => r[3]).join(' ');
const mcPtsText = g => !g[0][5] ? g[0][4] : g.length > 1 && /^\d+$/.test(g[0][4]) ? `${g[0][4] * g.length}（各${g[0][4]}）` : g[0][4];
const mcChip = (info, n) => { const g = mcGroup(mcRows(info) || [], n); return g[0]?.[5] ? `第${g[0][1]}問 ${mcSym(g)}` : n; }; // 間違えた問題の表示名
function mcYours(g, get) { // 組の自分の答え {text, ok}（全部空欄なら null）
  const v = g.map(r => String(get(r[0]) ?? '')); if (v.every(x => x === '')) return null;
  const free = mcFree(g), want = free ? g[0][3].match(/\d/g) : g.map(r => r[3]);
  return { text: v.map(x => x || '—').join(free ? '・' : ' '), ok: (free ? [...v].sort().join() === [...want].sort().join() : v.join() === want.join()) };
}
function hasAutoKey(info) { return info.type === 'mc' ? !!mcRows(info) : !!keySource(info.id); }

/* ================= 全国平均点（本試験のみ・data/avg.js） ================= */
const AVG = window.AVG || { data: {}, names: {}, full: {}, groups: [] };
const AVG_OF = { IA: '数学ⅠA', IIB: '数学ⅡB・C', koku: '国語', eng: '英語リーディング', lis: '英語リスニング', seikei: '政治・経済', geo: '地理', chi: '地学基礎', bio: '生物基礎', inf: '情報Ⅰ' };
const avgFull = n => AVG.full[n] || 100;
const avgName = (n, y) => (AVG.names[n] || []).find(([u]) => y <= u)?.[1] || n;
function examAvg(info) { // 追試験の平均点は公表されていない
  if (!info || info.kind !== '本') return null;
  const n = info.sub === 'lis' && info.year <= 2020 ? '英語（リスニング旧）' : info.sub === 'eng' && info.year <= 2020 ? '英語（筆記）' : AVG_OF[info.sub]; const v = n && AVG.data[n]?.[info.year];
  return v == null ? null : { v, full: avgFull(n), name: avgName(n, info.year) };
}
const fmtAvg = v => v.toFixed(2).replace(/\.?0+$/, '');
function avgCompare(info, rec) {
  const a = examAvg(info); if (!a) return '';
  if (rec.max === a.full) { const d = rec.score - a.v; return `全国平均 <b>${fmtAvg(a.v)}</b>点（あなた <b class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '＋' : '−'}${fmtAvg(Math.abs(d))}</b>点）`; }
  const d = Math.round(rec.score / rec.max * 100 - a.v / a.full * 100);
  return `全国平均 <b>${fmtAvg(a.v)}</b>/${a.full}点（得点率 ${d >= 0 ? '＋' : '−'}${Math.abs(d)}ポイント）`;
}
let avgSel = null;
function openAvgTable(name) {
  avgSel = name || avgSel || AVG_OF[curSubj] || '数学ⅠA';
  const d = AVG.data[avgSel] || {}, full = avgFull(avgSel);
  const ys = Object.keys(d).map(Number).sort((a, b) => b - a), vals = ys.map(y => d[y]);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length, mx = Math.max(...vals), mn = Math.min(...vals);
  const rows = ys.map(y => { const v = d[y], nm = avgName(avgSel, y); return `<tr><td>${y}${y >= 2021 ? '' : '<small class="muted"> セ</small>'}</td>
    <td class="muted avg-nm">${nm !== avgSel ? nm : ''}</td><td class="avg-bar"><i style="width:${v / full * 100}%" class="${v === mx ? 'hi' : v === mn ? 'lo' : ''}"></i></td><td class="r"><b>${fmtAvg(v)}</b></td></tr>`; }).join('');
  openModal('全国平均点（本試験）', `
    ${AVG.groups.map(([g, ns]) => `<div class="avg-g"><small>${g}</small><div class="seg">${ns.map(n => `<button data-a="${n}" class="${n === avgSel ? 'on' : ''}">${n}</button>`).join('')}</div></div>`).join('')}
    <p class="avg-sum"><b>${avgSel}</b>（${full}点満点）　${ys.length}回の平均 <b>${fmtAvg(Math.round(mean * 100) / 100)}</b>点・最高 ${fmtAvg(mx)}（${ys[vals.indexOf(mx)]}）・最低 ${fmtAvg(mn)}（${ys[vals.indexOf(mn)]}）</p>
    <table class="score-table avg-table">${rows}</table>
    <p class="muted">大学入試センター公表の本試験の平均点（出典：受験の月「共通テスト平均点推移」）。追試験の平均点は公表されていません。得点調整があった年は2015年が調整後、2021・2023年が調整前の値です。「セ」はセンター試験。</p>`);
  $$('#modal-body [data-a]').forEach(b => b.onclick = () => { openAvgTable(b.dataset.a); $('#modal-body').scrollTop = 0; });
}

/* ================= 解答キー =================
 * 書式（1行1項目）:  記号 正解 配点 [u] [e] [if=記号...]
 *   [1]        → 第1問の開始
 *   ウエ 32 2  → ウ=3, エ=2 で2点（全部合って得点）
 *   p=1 → 一部だけ合っているときの点（例: 両方で3点・片方だけ1点）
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
    const item = { s: [...s], a: a.split('|').map(x => [...x]), p: +p || 0, u: null, e: false, cond: null, part: 0 };
    for (const f of flags) { if (f === 'u') item.u = item.s.slice(); else if (f.startsWith('u=')) item.u = [...f.slice(2)]; else if (f === 'e') item.e = true; else if (f.startsWith('p=')) item.part = +f.slice(2); else if (f.startsWith('if=')) item.cond = [...f.slice(3)]; }
    cur.items.push(item);
  }
  return problems.length ? { problems, meta } : null;
}
function keySource(id) { return KV.get('key:' + id) ?? (window.KEY_SRC || {})[id] ?? null; }
function getKey(id) { const src = keySource(id); return src ? parseKey(src) : null; }
function applyMeta(info) { const k = getKey(info.id); if (k?.meta) { const m = k.meta; if (m.req) info.req = m.req; info.opt = m.opt || []; info.choose = m.choose || 0; } return info; }

/* ================= 状態 ================= */
const viewerEl = document.getElementById('viewer');
const S = {
  examId: null, info: null, doc: '問題', pdf: null, pages: [], zoom: KV.get('zoom', 1),
  tool: 'pen', color: '#111111', width: 2.2, fingerDraw: false, // 指では書かない（ペン・マウスのみ）
  undo: [], redo: [], loadToken: 0,
};

/* ================= ホーム ================= */
let curSubj = KV.get('curSubj', 'IA'); if (!SUBJ[curSubj]) curSubj = 'IA';
function allHist() { // 全科目の記録 [{id, rec}]
  const out = [];
  for (const k of Object.keys(localStorage)) if (k.startsWith('kt:hist:')) { const id = k.slice(8); for (const r of KV.get('hist:' + id, [])) out.push({ id, rec: r }); }
  return out.sort((a, b) => a.rec.date - b.rec.date);
}
function renderTabs() {
  const el = $('#subj-tabs');
  el.innerHTML = SUBJECTS.map(x => `<button data-s="${x.key}" class="${x.key === curSubj ? 'on' : ''}">${x.name}</button>`).join('');
  $$('button', el).forEach(b => b.onclick = () => { curSubj = b.dataset.s; KV.set('curSubj', curSubj); renderHome(); });
}
async function renderHome() {
  renderTabs();
  const sb = SUBJ[curSubj];
  const pdfKeys = await DB.keys('pdf').catch(() => []);
  const have = {};
  for (const k of pdfKeys) { const m = k.match(/^(.+)_(問題|解答|スクリプト|音声)(?:@\d)?$/); if (m) (have[m[1]] ||= {})[m[2]] = true; }
  $('#load-hint').classList.toggle('hidden', pdfKeys.length > 0);
  let ids;
  if (sb.type === 'mc') {
    try { await loadSubject(curSubj); } catch { toast('データを読み込めませんでした'); }
    ids = new Set(Object.keys(mcData(curSubj).ans || {}).map(k => `${curSubj}_${k.slice(0, 4)}_${k.endsWith('hon') ? '本' : '追'}`));
    Object.keys(have).filter(id => id.startsWith(curSubj + '_')).forEach(id => ids.add(id));
  } else {
    ids = new Set([...Object.keys(window.KEY_SRC || {}), ...Object.keys(have),
      ...Object.keys(localStorage).filter(k => k.startsWith('kt:key:')).map(k => k.slice(7))].filter(id => !SUBJ[id.split('_')[0]] && subjOfId(id) === curSubj));
  }
  const onlyKey = $('#only-key').checked;
  const list = [...ids].map(examInfo).filter(e => !onlyKey || hasAutoKey(e))
    .sort((a, b) => b.year - a.year || ((a.kind === '本' ? 0 : a.kind === '予' ? 2 : 1) - (b.kind === '本' ? 0 : b.kind === '予' ? 2 : 1)) || (a.id < b.id ? -1 : 1));
  // 科目のまとめ
  const hs = allHist().filter(h => subjOfId(h.id) === curSubj);
  const pct = r => Math.round(r.score / r.max * 100);
  $('#home-summary').innerHTML = hs.length ? `<div class="sum-card"><div><div class="sum-k">${sb.name}の記録</div>
      <div class="sum-v">${hs.length}<small>回</small>　平均 ${Math.round(hs.reduce((a, h) => a + pct(h.rec), 0) / hs.length)}<small>%</small>　最高 ${Math.max(...hs.map(h => pct(h.rec)))}<small>%</small></div></div>
      ${sparkline(hs.slice(-20).map(h => pct(h.rec)))}</div>` : '';
  const el = $('#exam-list'); el.innerHTML = '';
  let lastYear = null;
  for (const e of list) {
    if (e.year !== lastYear) { lastYear = e.year; el.insertAdjacentHTML('beforeend', `<div class="year-head">${e.kind === '予' ? `${e.year}年度（オリジナル予想問題）` : `${e.year}年度${e.kind === '試' ? '（試験問題例）' : e.year >= 2021 ? '（共通テスト）' : '（センター）'}`}</div>`); }
    const h = have[e.id] || {}; const hist = KV.get('hist:' + e.id, []);
    const best = hist.length ? Math.max(...hist.map(r => r.score)) : null;
    const last = hist[hist.length - 1];
    const card = document.createElement('button'); card.className = 'card' + (last ? ' done' : '');
    const label = e.type === 'math' && e.sub === 'IIB' ? (e.subj === 'IIBC' ? 'ⅡBC ' : 'ⅡB ') : '';
    card.innerHTML = `<div class="t">${label}${e.kind === '予' ? '予想問題' : e.kind === '試' ? '試行問題' : e.kind + '試験'}</div>
      <div class="tags">${hasAutoKey(e) ? '<span class="tag key">自動採点</span>' : '<span class="tag">自己採点</span>'}
      ${(e.type === 'mc' && SUBJ[e.sub].x !== false && hasAutoKey(e) && (!mcData(e.sub).xkeys || mcData(e.sub).xkeys.includes(e.akey))) || (e.type === 'math' && MX_IDS.includes(e.id)) ? '<span class="tag x">解説</span>' : ''}
      ${h['問題'] ? '<span class="tag">問題PDF</span>' : ''}${h['音声'] ? '<span class="tag">音声</span>' : ''}</div>
      ${last ? `<div class="score">前回 <b>${last.score}</b>/${last.max}点${best !== last.score ? `・最高 ${best}点` : ''}</div>` : '<div class="score muted">未挑戦</div>'}
      ${examAvg(e) ? `<div class="avg">全国平均 ${fmtAvg(examAvg(e).v)}点</div>` : ''}`;
    card.onclick = () => openExam(e.id);
    el.appendChild(card);
  }
  if (!list.length) el.innerHTML = '<p class="muted">表示できる年度がありません。PDFを読み込んでください。</p>';
}
function sparkline(vals) {
  if (vals.length < 2) return '';
  const w = 140, h = 44, n = vals.length;
  const pts = vals.map((v, i) => `${(i / (n - 1) * (w - 8) + 4).toFixed(1)},${(h - 4 - v / 100 * (h - 8)).toFixed(1)}`).join(' ');
  const last = pts.split(' ').pop().split(',');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--red)" stroke-width="2" stroke-linejoin="round"/><circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="var(--red)"/></svg>`;
}

// PDFは Blob ではなく ArrayBuffer のまま保存する。
// iPad/iPhone の Safari では、IndexedDB に入れた Blob が再読み込み後に読めなくなることがあるため
async function importPdfFiles(files) {
  let ok = 0; const bad = [], fail = [];
  if (navigator.storage?.persist) await navigator.storage.persist().catch(() => {});
  for (const f of files) {
    const p = parseFileName(f.name);
    if (!p) { bad.push(f.name); continue; }
    try { await DB.put('pdf', `${p.id}_${p.doc}`, await f.arrayBuffer()); ok++; }
    catch (e) { fail.push(f.name); console.warn('PDF保存失敗', f.name, e); }
  }
  let msg = `${ok}件のファイルを保存しました`;
  if (bad.length) msg += `（判別できない: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}）`;
  if (fail.length) msg += `。${fail.length}件は容量不足などで保存できませんでした`;
  toast(msg);
  renderHome();
  if (S.examId) { openDoc(S.doc); window.Lis?.open(S.info); }
}

/* ================= 画面切替 ================= */
function show(id) { $$('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }

async function openExam(id) {
  const info = examInfo(id);
  if (info.type === 'mc') { try { await loadSubject(info.sub); } catch { toast('データを読み込めませんでした'); return; } }
  if (info.type === 'math') await loadScript(mxFile(id)).catch(() => {});
  S.examId = id; S.info = info.type === 'math' ? applyMeta(info) : info; graded = null; cur = null;
  $('#exam-title').textContent = S.info.title;
  show('exam');
  timer.load();
  closeSheet();
  restoreGraded();
  if (graded && info.type === 'mc' && SUBJ[info.sub].x !== false) await loadSubject(info.sub, 'x').catch(() => {});
  renderSheet();
  $('#tab-script').classList.toggle('hidden', info.sub !== 'lis');
  window.Lis?.open(S.info);
  await openDoc('問題');
}
// 前回採点したときから答えを変えていなければ、採点結果（○×・解説ボタン）をそのまま表示する
function restoreGraded() {
  const hist = KV.get('hist:' + S.examId, []); const last = hist[hist.length - 1];
  if (!last || last.self) return;
  const now = getAns(); if (!Object.values(now).some(v => v !== '' && v != null)) return;
  const snap = KV.get('gans:' + S.examId, null);
  let same = snap != null ? snap === JSON.stringify(now) : false;
  if (snap == null && last.ans) { // 以前の記録（スナップショットなし）は記録した答えと比べる
    if (S.info.type === 'mc') { const rows = mcRows(S.info) || []; same = rows.every(([n, d]) => String(now[`${d}:${n}`] ?? '') === String(last.ans[n] ?? '')); }
    else same = JSON.stringify(Object.entries(now).filter(e => e[1] !== '').sort()) === JSON.stringify(Object.entries(last.ans).filter(e => e[1] !== '').sort());
  }
  if (!same) return;
  try { graded = S.info.type === 'mc' ? (mcRows(S.info) ? gradeMC() : null) : (getKey(S.examId) ? gradeExam() : null); } catch { graded = null; }
}
function showLastResult() {
  const hist = KV.get('hist:' + S.examId, []); if (!hist.length) { toast('まだ採点した記録がありません'); return; }
  showResult(hist[hist.length - 1], graded?.note, hist.length - 1);
}
function backHome() { window.Lis?.close(); saveAllInk(); syncSoon(); timer.pause(); graded = null; S.examId = null; S.pdf = null; closePages(); show('home'); renderHome(); }

/* ================= PDF ビューア ================= */
function docKey() { return `${S.examId}_${S.doc}`; }

async function loadPdfData(doc) {
  const key = `${S.examId}_${doc}`;
  const v = await DB.get('pdf', key).catch(() => null);
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (v) { // 以前の形式（Blob）。読めたら ArrayBuffer で保存し直す、読めなければ消して読み込み直してもらう
    try { const buf = await v.arrayBuffer(); DB.put('pdf', key, buf).catch(() => {}); return new Uint8Array(buf); }
    catch { await DB.del('pdf', key).catch(() => {}); toast('保存していたPDFが読めなくなっていました。お手数ですがもう一度読み込んでください'); }
  }
  try { // リポジトリの pdf/ フォルダに置いた場合
    const r = await fetch('pdf/' + encodeURIComponent(S.info.fileName(doc)));
    if (r.ok && (r.headers.get('content-type') || '').includes('pdf')) return new Uint8Array(await r.arrayBuffer());
  } catch {}
  return null;
}

// 大問ごとに分かれたPDF（2006年度リスニングの解答・スクリプト）は順につなげて1つの文書として開く
async function loadPdfParts(doc) {
  const one = await loadPdfData(doc); if (one) return [one];
  if (S.info?.sub !== 'lis') return [];
  const out = [], id = S.examId;
  for (let i = 1; i <= 6; i++) { const v = await DB.get('pdf', `${id}_${doc}@${i}`).catch(() => null); if (v) out.push(new Uint8Array(v)); }
  return out;
}

async function openDoc(doc) {
  saveAllInk();
  const token = ++S.loadToken;
  S.doc = doc; S.undo = []; S.redo = [];
  $$('.doc-tabs button').forEach(b => b.classList.toggle('on', b.dataset.doc === doc));
  closePages(); S.pdf = null;
  const parts = await loadPdfParts(doc);
  if (token !== S.loadToken) return;
  $('#no-pdf').classList.toggle('hidden', parts.length > 0);
  $('#no-pdf p').innerHTML = `${S.info.fileName(doc)} はまだ読み込まれていません。<br><small>PDFがなくても、右下の「マーク」から解答・採点・記録ができます。</small>`;
  const sizes = [];
  for (const data of parts) {
    let pdf;
    try {
      const lt = pdfjsLib.getDocument({ data, ...PDF_OPTS }); openTasks.push(lt);
      pdf = S.pdf = await lt.promise;
    } catch (e) { if (token !== S.loadToken) return; toast('PDFを開けませんでした'); console.error(e); return; }
    if (token !== S.loadToken) return;
    for (let i = 1; i <= pdf.numPages; i++) {
      const pg = await pdf.getPage(i).catch(() => null); if (token !== S.loadToken) return; if (!pg) { sizes.push({ w: 595, h: 842 }); continue; } // 読めないページがあっても番号がずれないように
      const vp = pg.getViewport({ scale: 1 });
      sizes.push({ w: vp.width, h: vp.height, pdfPage: pg });
    }
  }
  const extra = KV.get('extra:' + docKey(), 0);
  const base = sizes[0] || { w: 595, h: 842 };
  for (let i = 0; i < extra; i++) sizes.push({ w: base.w, h: base.h, blank: true });
  const inks = await Promise.all(sizes.map((_, i) => DB.get('ink', `${docKey()}:${i}`).catch(() => null)));
  inks.forEach((v, i) => inkCache[`${docKey()}:${i}`] = JSON.stringify(v || []));
  if (token !== S.loadToken) return;
  sizes.forEach((sz, i) => addPageEl(sz, i, inks[i] || []));
  layout();
  restorePos(KV.get('scroll:' + docKey())); rememberView();
}

// 開いているPDFと描画中の処理を片付ける（残しておくとメモリが増えて動作が重くなる）
const openTasks = [];
function closePages() {
  finishStroke(); endGesture(); observer.disconnect(); clearTimeout(posTimer);
  for (const p of S.pages) releasePage(p);
  S.pages = []; viewAnchor = null; $('#pages').innerHTML = '';
  for (const t of openTasks.splice(0)) { try { Promise.resolve(t.destroy()).catch(() => {}); } catch {} }
}
// 見ている位置は「何ページ目のどこか」で覚える（拡大率や画面の大きさが変わってもずれない）
let posTimer = 0;
function savePos() {
  if (!S.pages.length) return;
  const a = anchorAt(); if (a) KV.set('scroll:' + S.pages[0].dk, { i: a.p.idx, fx: q4(a.fx), fy: q4(a.fy) });
}
function restorePos(pos) {
  const v = $('#viewer');
  if (pos && typeof pos === 'object' && 'i' in pos) { const p = S.pages[pos.i]; if (p) { const r = v.getBoundingClientRect(); restoreAnchor({ p, fx: pos.fx, fy: pos.fy, x: r.left + v.clientWidth / 2, y: r.top + v.clientHeight / 2 }); } return; }
  if (isHoriz()) v.scrollLeft = pos != null && typeof pos === 'object' ? pos.h * v.scrollWidth : (isRTL() ? v.scrollWidth : 0); // 以前の形式
  else if (pos != null) v.scrollTop = (typeof pos === 'object' ? pos.v : pos) * v.scrollHeight;
}

function addPageEl(sz, i, strokes) {
  const div = document.createElement('div');
  div.className = 'page' + (sz.blank ? ' blank' : '');
  const pc = document.createElement('canvas'); pc.className = 'pdfc';
  const ic = document.createElement('canvas'); ic.className = 'ink';
  const no = document.createElement('div'); no.className = 'pno'; no.textContent = i + 1;
  div.append(pc, ic, no);
  $('#pages').appendChild(div);
  const page = { idx: i, div, pc, ic, ...sz, strokes, dk: docKey(), key: `${docKey()}:${i}`, visible: false, pdfW: 0, inkW: 0, task: null, cssW: 0, cssH: 0 };
  div._page = page;
  S.pages.push(page);
  pc.width = pc.height = ic.width = ic.height = 0;
  attachInk(page);
  observer.observe(div);
  return page;
}

// 横並び（右から左へ。国語は縦書きなので既定で横並び）
// 国語（縦書き）は右から左へ、それ以外（数学など）は左から右へ。数学は既定で横並び
const curSk = () => S.examId ? subjOfId(S.examId) : '';
const horizKey = () => 'horiz:' + curSk();
const isRTL = () => curSk() === 'koku';
function isHoriz() { return KV.get(horizKey(), ['koku', 'IA', 'IIB'].includes(curSk())); }
function updateHorizBtn() { const b = $('#btn-horiz'); if (b) b.textContent = isHoriz() ? '⇅ 縦並び' : '⇄ 横並び'; }
function baseWidth() { const v = $('#viewer'); return Math.min(v.clientWidth - 16, 1100); }
// 画面上の点が、どのページのどこ（0〜1）に当たるか。点を省くと画面の中央
function anchorAt(x, y) {
  const v = $('#viewer'), vr = v.getBoundingClientRect();
  x ??= vr.left + v.clientWidth / 2; y ??= vr.top + v.clientHeight / 2;
  let best = null, bd = Infinity;
  for (const p of S.pages) {
    const r = p.div.getBoundingClientRect(); if (!r.width) continue;
    const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    if (d < bd) { bd = d; best = { p, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, x, y }; if (!d) break; }
  }
  return best;
}
// anchorAt で覚えた場所が、画面の (a.x, a.y) に来るようにスクロールする
function restoreAnchor(a) {
  if (!a) return; const v = $('#viewer'), r = a.p.div.getBoundingClientRect(); if (!r.width) return;
  v.scrollLeft += r.left + a.fx * r.width - a.x; v.scrollTop += r.top + a.fy * r.height - a.y;
}
let laidH = 0, laidW = 0;
function layout(anchor) {
  const v = $('#viewer'); if (!v.clientWidth || !v.clientHeight) return; // 画面に出ていないとき
  const bw = baseWidth(); const hz = isHoriz(); laidW = v.clientWidth; laidH = v.clientHeight;
  $('#pages').classList.toggle('horiz', hz); $('#pages').classList.toggle('ltr', hz && !isRTL()); updateHorizBtn();
  const bh = Math.max(200, v.clientHeight - 28);
  for (const p of S.pages) {
    let w, h;
    if (hz) { h = Math.round(bh * S.zoom); w = Math.round(h * p.w / p.h); } else { w = Math.round(bw * S.zoom); h = Math.round(w * p.h / p.w); }
    p.div.style.order = hz ? (isRTL() ? S.pages.length - p.idx : p.idx) : '';
    if (w === p.cssW && h === p.cssH) continue;
    p.cssW = w; p.cssH = h; p.div.style.width = w + 'px'; p.div.style.height = h + 'px';
    if (p.task) { try { p.task.cancel(); } catch {} }
  }
  restoreAnchor(anchor);
  queueRender(140); // 大きさは今すぐ変え（画像は引き伸ばし）、くっきり描き直すのは動きが止まってから
}
// 画面の大きさが変わった（回転・マーク欄の開閉など）。見ていた場所を保ったまま並べ直す
let viewAnchor = null;
function relayout() {
  if (!S.examId || !S.pages.length) return;
  if (active || gesture) { setTimeout(relayout, 300); return; }
  const v = $('#viewer'); if (!v.clientWidth || (v.clientWidth === laidW && v.clientHeight === laidH)) return;
  const a = viewAnchor && S.pages[viewAnchor.i]; const r = v.getBoundingClientRect();
  layout(a ? { p: a, fx: viewAnchor.fx, fy: viewAnchor.fy, x: r.left + v.clientWidth / 2, y: r.top + v.clientHeight / 2 } : null);
}

const observer = new IntersectionObserver(entries => {
  for (const en of entries) {
    const p = en.target._page; if (!p) continue;
    p.visible = en.isIntersecting;
    if (!p.visible && active?.page !== p) releasePage(p);
  }
  queueRender(0);
}, { root: document.getElementById('viewer'), rootMargin: '60%' });

function canvasScale(p) {
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  const maxPx = 6e6; // iOS Safari のcanvas上限対策（1ページに2枚使うので控えめに）
  if (p.cssW * p.cssH * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (p.cssW * p.cssH));
  return dpr;
}
/* 描画は1ページずつ、画面の中央に近い順に行う。書いている間・拡大縮小の間は止めて、操作を優先する */
let renderT = 0, renderDue = 0, rendering = false;
function queueRender(ms) {
  const due = performance.now() + ms;
  if (renderT && ms < 100 && renderDue > due) return; // 拡大直後の待ち時間は縮めない
  clearTimeout(renderT); renderDue = due; renderT = setTimeout(() => { renderT = 0; pump(); }, ms);
}
const busyDrawing = () => !!active || !!gesture;
function nextPage() {
  const v = $('#viewer').getBoundingClientRect(), x = v.left + v.width / 2, y = v.top + v.height / 2;
  let best = null, bd = Infinity;
  for (const p of S.pages) {
    if (!p.visible || !p.cssW || (p.pdfW === p.cssW && (p.inkW === p.cssW || !p.strokes.length))) continue;
    const r = p.div.getBoundingClientRect();
    const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
async function pump() {
  if (rendering) return; rendering = true;
  try {
    while (!renderT) {
      if (busyDrawing()) { queueRender(120); break; }
      const p = nextPage(); if (!p) break;
      if (p.strokes.length) ensureInk(p);
      if (p.pdfW !== p.cssW) await renderPdf(p);
      await new Promise(r => setTimeout(r, 0));
    }
  } finally { rendering = false; }
}
async function renderPdf(p) {
  const w = p.cssW;
  if (p.blank || !p.pdfPage) { p.pdfW = w; return; }
  const c = document.createElement('canvas'); c.className = 'pdfc';
  const vp = p.pdfPage.getViewport({ scale: w / p.w * canvasScale(p) });
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const task = p.task = p.pdfPage.render({ canvasContext: c.getContext('2d'), viewport: vp });
  task.onContinue = go => { const step = () => p.task === task && busyDrawing() ? setTimeout(step, 60) : go(); step(); };
  let ok = false;
  try { await task.promise; ok = p.visible && p.cssW === w && p.div.isConnected; if (ok || (p.visible && !p.pdfW)) ok = true; }
  catch (e) { if (e?.name !== 'RenderingCancelledException') { console.error(e); p.pdfW = w; } }
  if (p.task === task) p.task = null;
  if (!ok) { c.width = c.height = 0; return; }
  const old = p.pc; old.replaceWith(c); old.width = old.height = 0; p.pc = c; p.pdfW = w; // 描き終えた画像と入れ替える（ちらつかない）
}
// 書き込み用のcanvasを今の大きさに合わせる（書き込みのないページは、書き始めるまで作らない）
function ensureInk(p) {
  if (p.inkW === p.cssW) return;
  p.inkDpr = canvasScale(p); p.ic.width = Math.round(p.cssW * p.inkDpr); p.ic.height = Math.round(p.cssH * p.inkDpr); p.inkW = p.cssW;
  redrawInk(p);
}
function releasePage(p) {
  if (p.task) { try { p.task.cancel(); } catch {} }
  if (p.pdfW) { try { p.pdfPage?.cleanup(); } catch {} }
  p.pdfW = p.inkW = 0; p.pc.width = p.pc.height = 0; p.ic.width = p.ic.height = 0;
}

let zoomSaveT = 0;
const clampZoom = z => Math.max(0.5, Math.min(4, z));
function setZoom(z, at) {
  z = clampZoom(z); if (Math.abs(z - S.zoom) < 0.001) return;
  const a = anchorAt(at?.x, at?.y);
  S.zoom = z; clearTimeout(zoomSaveT); zoomSaveT = setTimeout(() => KV.set('zoom', S.zoom), 400);
  layout(a);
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
// 線を囲む範囲 [x0,y0,x1,y1]（消しゴムの当たり判定と、部分的な描き直しに使う）
const boxes = new WeakMap();
function strokeBox(s) {
  let b = boxes.get(s); if (b) return b;
  b = [Infinity, Infinity, -Infinity, -Infinity]; const q = s.pts;
  for (let i = 0; i < q.length; i += 3) { if (q[i] < b[0]) b[0] = q[i]; if (q[i] > b[2]) b[2] = q[i]; if (q[i + 1] < b[1]) b[1] = q[i + 1]; if (q[i + 1] > b[3]) b[3] = q[i + 1]; }
  const m = s.w * (s.t === 'hl' ? 7 : 1.6) / 1200 + 0.002; b = [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
  boxes.set(s, b); return b;
}
// 範囲 b の中だけを描き直す
function redrawBox(p, b) {
  if (!p.inkW) return; const ctx = inkCtx(p), k = p.inkW, f = k * p.inkDpr;
  const x0 = Math.floor(b[0] * f), y0 = Math.floor(b[1] * f), x1 = Math.ceil(b[2] * f), y1 = Math.ceil(b[3] * f);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
  ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0);
  for (const s of p.strokes) { const c = strokeBox(s); if (c[0] <= b[2] && c[2] >= b[0] && c[1] <= b[3] && c[3] >= b[1]) drawStroke(ctx, s, k); }
  ctx.restore();
}
function redrawInk(p, extra) {
  if (!p.inkW) return;
  const ctx = inkCtx(p);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, p.ic.width, p.ic.height);
  ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0);
  const k = p.inkW;
  for (const s of p.strokes) drawStroke(ctx, s, k);
  if (extra) drawStroke(ctx, extra, k);
}

const saveTimers = {};
function saveInk(p) {
  const key = p.key;
  clearTimeout(saveTimers[key]);
  saveTimers[key] = setTimeout(() => { delete saveTimers[key]; if (active) return saveInk(p); inkPut(key, p.strokes); }, 1000);
}
function saveAllInk() {
  const wait = new Set(Object.keys(saveTimers));
  for (const k of wait) { clearTimeout(saveTimers[k]); delete saveTimers[k]; }
  for (const p of S.pages) if (wait.has(p.key)) inkPut(p.key, p.strokes); // 変わったページだけ
  if (S.examId) savePos();
}

let active = null;   // 描画中のストローク
let lastPenT = 0;    // 最後にペンが触れた時刻（手のひら誤反応の防止用）
const penBusy = () => !!active || Date.now() - lastPenT < 500;
// 書いている間に手のひらで画面が動いたら、元の位置に戻して止める
let lock = null, lockT = 0;
function inking(on) {
  clearTimeout(lockT);
  if (on) { if (!lock) lock = { l: viewerEl.scrollLeft, t: viewerEl.scrollTop }; }
  else lockT = setTimeout(() => { lock = null; viewerEl.classList.remove('inking'); }, 300);
}
let gesture = null;  // 2本指ジェスチャー
function canDraw(e) {
  if (e.pointerType === 'pen' || e.pointerType === 'mouse') return true;
  return false; // 指・手のひらでは書けない
}
const q4 = v => Math.round(v * 1e4) / 1e4, q2 = v => Math.round(v * 100) / 100; // 保存サイズを小さく
function localPt(p, e, r) {
  // 座標はページ幅を1とした値で保存（拡大率に依存しない）
  r ||= p.ic.getBoundingClientRect();
  const pr = e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5;
  return [q4((e.clientX - r.left) / r.width), q4((e.clientY - r.top) / r.width), q2(pr)];
}
function attachInk(p) {
  const c = p.ic;
  c.addEventListener('pointerdown', e => {
    if (!canDraw(e)) return;
    if (e.button && e.button !== 0) return;
    e.preventDefault();
    finishStroke(); endGesture(); // 前の操作が終わりきっていなければ片付ける（ペンを優先）
    try { c.setPointerCapture(e.pointerId); } catch {}
    ensureInk(p);
    if (e.pointerType === 'pen') lastPenT = Date.now();
    inking(true);
    const rect = p.ic.getBoundingClientRect();
    if (S.tool === 'eraser' || e.button === 5) { active = { page: p, erase: true, id: e.pointerId, pen: e.pointerType === 'pen', t: Date.now(), removed: [], rect }; eraseAt(p, e); return; }
    const [x, y, pr] = localPt(p, e, rect);
    const col = S.tool === 'hl' && S.color === '#111111' ? '#ffd400' : S.color;
    active = { page: p, id: e.pointerId, pen: e.pointerType === 'pen', t: Date.now(), rect, s: { id: strokeSeq++, t: S.tool, c: col, w: S.width, pts: [x, y, pr] } };
    if (S.tool === 'pen') { const ctx = inkCtx(p); ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0); }
  });
  c.addEventListener('pointermove', e => {
    if (!active || active.id !== e.pointerId || active.page !== p) return;
    if (e.pointerType === 'mouse' && !e.buttons) { finishStroke(); return; }
    e.preventDefault();
    active.t = Date.now(); if (e.pointerType === 'pen') lastPenT = active.t;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    if (active.erase) { for (const ev of (evs.length ? evs : [e])) eraseAt(p, ev); return; }
    const s = active.s; const ctx = inkCtx(p); const pen = s.t === 'pen';
    if (pen) { ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = s.c; }
    for (const ev of (evs.length ? evs : [e])) {
      const [x, y, pr] = localPt(p, ev, active.rect);
      const n = s.pts.length; const dx = x - s.pts[n - 3], dy = y - s.pts[n - 2];
      if (dx * dx + dy * dy < 4e-8) continue;
      s.pts.push(x, y, q2(s.pts[n - 1] * 0.65 + pr * 0.35));
      if (pen) drawSeg(ctx, s, p.inkW, s.pts.length - 3);
    }
    if (pen) ctx.restore();
    if (s.t === 'hl' && !active.raf) active.raf = requestAnimationFrame(() => { if (active) { active.raf = 0; drawLive(p, active); } });
  });
}
// マーカーを引いている間は、それまでの書き込みを1枚の画像にしておき、その上に重ねる（書き込みが多くても重くならない）
function drawLive(p, a) {
  if (!a.snap && p.strokes.length) { a.snap = document.createElement('canvas'); a.snap.width = p.ic.width; a.snap.height = p.ic.height; a.snap.getContext('2d').drawImage(p.ic, 0, 0); }
  const ctx = inkCtx(p); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, p.ic.width, p.ic.height);
  if (a.snap) ctx.drawImage(a.snap, 0, 0);
  ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0); drawStroke(ctx, a.s, p.inkW);
}
// 書き終わり。ペンを離した合図のほか、合図が届かなかったときの後片付けにも使う（書いた線は残す）
function finishStroke(cancelled) {
  if (!active) return;
  const a = active, p = a.page; active = null; inking(false);
  if (a.raf) cancelAnimationFrame(a.raf);
  if (a.erase) { if (a.eraf) { cancelAnimationFrame(a.eraf); redrawBox(p, a.dirty); } if (a.removed.length) pushOp({ type: 'del', page: p.idx, strokes: a.removed }); return; }
  if (cancelled && a.s.pts.length < 9) { redrawInk(p); return; }
  p.strokes.push(a.s); if (a.s.t === 'hl') drawLive(p, a); else if (a.s.pts.length === 3) { const ctx = inkCtx(p); ctx.setTransform(p.inkDpr, 0, 0, p.inkDpr, 0, 0); drawStroke(ctx, a.s, p.inkW); }
  if (a.snap) a.snap.width = a.snap.height = 0;
  saveInk(p); pushOp({ type: 'add', page: p.idx, strokes: [a.s] });
  if (!p.visible) releasePage(p);
}
const penEnd = e => { if (!active || active.id !== e.pointerId) return; if (e.pointerType === 'pen') lastPenT = Date.now(); finishStroke(e.type === 'pointercancel'); };
for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, penEnd, true);
window.addEventListener('blur', () => { finishStroke(); endGesture(); });
document.addEventListener('visibilitychange', () => { finishStroke(); endGesture(); }, true);
function eraseAt(p, e) {
  const a = active, [x, y] = localPt(p, e, a.rect); const r = 14 / p.cssW, r2 = r * r, keep = [];
  for (const s of p.strokes) {
    let hit = false; const m = s.t === 'hl' ? 2 : 1, b = strokeBox(s);
    if (x > b[0] - r * m && x < b[2] + r * m && y > b[1] - r * m && y < b[3] + r * m) {
      const pts = s.pts, rr = r2 * m * m;
      for (let i = 0; i < pts.length; i += 3) { const dx = pts[i] - x, dy = pts[i + 1] - y; if (dx * dx + dy * dy < rr) { hit = true; break; } }
    }
    if (hit) { a.removed.push(s); a.dirty = a.dirty ? [Math.min(a.dirty[0], b[0]), Math.min(a.dirty[1], b[1]), Math.max(a.dirty[2], b[2]), Math.max(a.dirty[3], b[3])] : b.slice(); } else keep.push(s);
  }
  if (keep.length === p.strokes.length) return;
  p.strokes = keep; saveInk(p);
  if (!a.eraf) a.eraf = requestAnimationFrame(() => { a.eraf = 0; redrawBox(p, a.dirty); a.dirty = null; });
}
function pushOp(op) { S.undo.push(op); if (S.undo.length > 300) S.undo.shift(); S.redo = []; }
function applyOp(op, inverse) {
  const p = S.pages[op.page]; if (!p) return;
  const add = (op.type === 'add') !== inverse;
  if (add) p.strokes.push(...op.strokes);
  else { const ids = new Set(op.strokes.map(s => s.id)); p.strokes = p.strokes.filter(s => !ids.has(s.id)); }
  if (add) ensureInk(p);
  redrawInk(p); saveInk(p);
  const r = p.div.getBoundingClientRect(), v = viewerEl.getBoundingClientRect(); // まったく見えていないページのときだけ動かす
  if (r.right <= v.left || r.left >= v.right || r.bottom <= v.top || r.top >= v.bottom) p.div.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function undo() { finishStroke(); const op = S.undo.pop(); if (!op) return; applyOp(op, true); S.redo.push(op); }
function redo() { finishStroke(); const op = S.redo.pop(); if (!op) return; applyOp(op, false); S.undo.push(op); }

// iPadのApple Pencilでスクロールしないように（ペンのみモード時）
$('#pages').addEventListener('touchstart', e => {
  if ([...e.touches].some(t => t.touchType === 'stylus')) e.preventDefault();
}, { passive: false });
// 書いている最中・直後の指や手のひらは無視（ページが動いたり、拡大されたり、線が消えたりしないように）
const blockPalm = e => { if (penBusy() && ![...e.changedTouches].some(t => t.touchType === 'stylus') && e.cancelable) e.preventDefault(); };
viewerEl.addEventListener('touchstart', e => {
  // ペンが触れていないのに「書いている途中」のままなら、離した合図が抜けている。固まらないように終わらせる（touchType は Safari のみ）
  const ts = [...e.touches];
  if (active && active.pen && ts.length && 'touchType' in ts[0] ? !ts.some(t => t.touchType === 'stylus') : active && Date.now() - active.t > 5000) finishStroke();
  if (gesture && ts.length === 1) endGesture();
}, { passive: true, capture: true });
viewerEl.addEventListener('scroll', () => {
  if (lock) { if (Math.abs(viewerEl.scrollLeft - lock.l) + Math.abs(viewerEl.scrollTop - lock.t) > 1) { viewerEl.classList.add('inking'); viewerEl.scrollLeft = lock.l; viewerEl.scrollTop = lock.t; } return; }
  clearTimeout(posTimer); posTimer = setTimeout(() => { if (S.examId && S.pages.length && !gesture) { rememberView(); savePos(); } }, 250);
}, { passive: true });
function rememberView() { const v = $('#viewer'); if (v.clientWidth !== laidW || v.clientHeight !== laidH) return; const a = anchorAt(); if (a) viewAnchor = { i: a.p.idx, fx: a.fx, fy: a.fy }; }
viewerEl.addEventListener('touchstart', blockPalm, { passive: false, capture: true });
viewerEl.addEventListener('touchmove', e => { if (active && e.cancelable) e.preventDefault(); }, { passive: false, capture: true });

// 2本指: ピンチ拡大・パン
function tinfo(ts) { const a = ts[0], b = ts[1]; return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }; }
viewerEl.addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || [...e.touches].some(t => t.touchType === 'stylus')) return;
  e.preventDefault();
  if (penBusy()) return; // 書いている手のひら＋指をピンチと誤認しない
  if (!S.pages.length) return;
  endGesture();
  const t = tinfo(e.touches), r = viewerEl.getBoundingClientRect(), sl = viewerEl.scrollLeft, st = viewerEl.scrollTop;
  gesture = { t0: t, t, s: 1, sl, st, a: anchorAt(t.x, t.y), raf: 0 };
  const pg = $('#pages'); pg.style.transformOrigin = `${sl + t.x - r.left}px ${st + t.y - r.top}px`; pg.style.willChange = 'transform';
}, { passive: false });
viewerEl.addEventListener('touchmove', e => {
  if (!gesture || e.touches.length < 2) return;
  if (e.cancelable) e.preventDefault();
  const g = gesture; g.t = tinfo(e.touches);
  g.s = Math.max(0.5 / S.zoom, Math.min(4 / S.zoom, g.t.d / g.t0.d));
  if (!g.raf) g.raf = requestAnimationFrame(() => { g.raf = 0; if (gesture !== g) return; // 1画面につき1回だけ動かす
    $('#pages').style.transform = `translate(${g.t.x - g.t0.x + viewerEl.scrollLeft - g.sl}px, ${g.t.y - g.t0.y + viewerEl.scrollTop - g.st}px) scale(${g.s})`; });
}, { passive: false });
function endGesture() {
  if (!gesture) return;
  const g = gesture; gesture = null; cancelAnimationFrame(g.raf);
  const pg = $('#pages'); pg.style.transform = pg.style.transformOrigin = pg.style.willChange = '';
  viewerEl.scrollLeft = g.sl; viewerEl.scrollTop = g.st;
  const a = g.a && { ...g.a, x: g.t.x, y: g.t.y }; // つまんだ場所が、離した指の下に来るように
  if (Math.abs(g.s - 1) > 0.01) { S.zoom = clampZoom(S.zoom * g.s); KV.set('zoom', S.zoom); layout(a); } else restoreAnchor(a);
}
const onPinchEnd = e => { if (gesture && e.touches.length < 2) endGesture(); };
for (const t of ['touchend', 'touchcancel']) window.addEventListener(t, onPinchEnd, true);
document.addEventListener('gesturestart', e => { if (S.examId) e.preventDefault(); }, { passive: false }); // iPadの画面全体の拡大を止める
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
  $('#btn-last')?.classList.toggle('hidden', !KV.get('hist:' + S.examId, []).length);
  $('#sheet').classList.toggle('mc', S.info.type === 'mc'); $('#sheet').classList.toggle('sym', S.info.sub === 'inf'); // 情報Ⅰは a〜f もマークできる
  $('#btn-keyedit').classList.toggle('hidden', S.info.type === 'mc');
  if (S.info.type === 'mc' && mcRows(S.info)) return renderSheetMC();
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
    if (mxOf(S.examId)?.[prob.n]) { head.insertAdjacentHTML('beforeend', '<button class="qx">解説</button>'); $('.qx', head).onclick = () => showMathExplain(S.examId, prob.n, 0); }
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
      const si = r ? mxSection(prob, it.s[0]) : -1;
      if (si >= 0) { item.insertAdjacentHTML('beforeend', '<button class="xbtn">解説</button>'); $('.xbtn', item).onclick = () => showMathExplain(S.examId, prob.n, si); }
      item.insertAdjacentHTML('beforeend', `<span class="pts">${it.p}点</span>`);
      wrap.appendChild(item);
    });
    body.appendChild(wrap);
  }
  $('#mark-count').textContent = `${filled}/${total}`;
  if (graded && mxOf(S.examId)) body.insertAdjacentHTML('beforeend', '<p class="muted" style="margin-top:14px">「解説」で解き方が読めます。</p>');
}

/* ---- 数学の解説 ---- */
const mxFile = id => { const [y, s] = id.split('_'); return `data/${s === 'JK' ? 'jkx' : 'mx'}_${y}.js`; }; // 解説データの場所
const mxOf = id => (window.MX || {})[id];
function mxSection(prob, sym, id = S.examId) {
  const secs = mxOf(id)?.[prob.n]; if (!secs) return -1;
  const order = prob.items.flatMap(it => it.s); const pos = order.indexOf(sym);
  return secs.findIndex(sec => {
    const [a, b] = sec.r.split('-'); const i0 = order.indexOf(a[0]); const i1 = order.indexOf((b || a).slice(-1));
    return i0 >= 0 && pos >= i0 && pos <= i1;
  });
}
function showMathExplain(id, n, si) {
  const secs = mxOf(id)?.[n]; if (!secs) return;
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const info = examInfo(id);
  const dais = Object.keys(mxOf(id)).map(Number);
  openModal(`第${n}問の解説`, `<div class="ex-meta">${esc(info.title)}</div>
    <div class="ex-dai">${dais.map(d => `<button data-d="${d}" class="${d === +n ? 'on' : ''}">第${d}問</button>`).join('')}</div>
    <div class="ex-nav">${secs.map((x, i) => `<button data-i="${i}" class="${i === si ? 'on' : ''}">${esc(x.r.replace('-', '〜'))}</button>`).join('')}</div>
    ${secs.map((x, i) => `<section class="ex-sec${i === si ? ' on' : ''}" id="exs-${i}"><h3 class="ex-t">${esc(x.t)}</h3><div class="ex-b">${String(x.b).split('\n').map(l => `<p>${esc(l)}</p>`).join('')}</div>${x.k ? `<div class="ex-k"><b>ポイント</b>　${esc(x.k)}</div>` : ''}</section>`).join('')}`);
  const go = i => { $$('.ex-nav button').forEach(b => b.classList.toggle('on', +b.dataset.i === i)); $$('.ex-sec').forEach((e, j) => e.classList.toggle('on', j === i)); $('#exs-' + i)?.scrollIntoView({ block: 'start' }); };
  $$('.ex-nav button').forEach(b => b.onclick = () => go(+b.dataset.i));
  $$('.ex-dai button').forEach(b => b.onclick = () => showMathExplain(id, +b.dataset.d, 0));
  if (si > 0) requestAnimationFrame(() => go(si));
}

/* ---- 解説をいつでも読む（採点前・以前のアプリの記録でも） ---- */
function hasExplain(id) {
  const info = examInfo(id); if (!info) return false;
  if (info.type === 'math') return MX_IDS.includes(id);
  return SUBJ[info.sub]?.x !== false && hasAutoKey(info);
}
async function openExplainBook(id, d, n) {
  const info = examInfo(id);
  if (info.type === 'math') {
    await loadScript(mxFile(id)).catch(() => {});
    const dais = Object.keys(mxOf(id) || {}).map(Number); if (!dais.length) { toast('解説はまだありません'); return; }
    return showMathExplain(id, d && dais.includes(+d) ? +d : dais[0], 0);
  }
  try { await loadSubject(info.sub); await loadSubject(info.sub, 'x'); } catch { toast('解説を読み込めませんでした'); return; }
  const rows = mcRows(info) || []; const xs = (mcData(info.sub).x || {})[info.akey] || {};
  const dais = [...new Set(rows.map(r => r[1]))]; d = dais.includes(+d) ? +d : dais[0];
  const its = rows.filter(r => r[1] === d && (!r[5] || r[6] === r[0])); if (n != null) n = mcGroup(rows, n)[0]?.[6] ?? n;
  const hist = KV.get('hist:' + id, []); const last = [...hist].reverse().find(r => r.ans);
  const yours = no => S.examId === id ? (getAns()[`${d}:${no}`] ?? last?.ans?.[no]) : last?.ans?.[no];
  const lis = info.sub === 'lis' && await window.Lis?.prepare(info); // 音声があれば、解説からも聞ける
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  openModal(`第${d}問の解説`, `<div class="ex-meta">${esc(info.title)}</div>
    <div class="ex-dai">${dais.map(x => `<button data-d="${x}" class="${x === d ? 'on' : ''}">第${x}問</button>`).join('')}</div>
    <div class="ex-nav">${its.map(([no]) => `<button data-n="${no}" class="${+no === +n ? 'on' : ''}">${mcSym(mcGroup(rows, no))}</button>`).join('')}</div>
    ${its.map(([no, , , a, p, sym]) => { const x = xs[no]; let y = yours(no), ok = String(y) === String(a); if (sym) { const g = mcGroup(rows, no), m = mcYours(g, yours); a = mcFree(g) ? g[0][3].replace(/（.*/, '') : mcAnsText(g); p = mcPtsText(g); y = m?.text; ok = m?.ok; } return `<section class="ex-sec${+no === +n ? ' on' : ''}" id="exn-${no}">
      <div class="ex-ans${sym ? ' sym' : ''}"><div><small>${sym ? '解答記号' : '解答番号'}</small><b>${sym ? mcSym(mcGroup(rows, no)).replace(/^(.)・.*・(.)$/, '$1〜$2') : no}</b></div><div><small>正解</small><b>${esc(a)}</b></div>${y != null && y !== '' ? `<div><small>あなた</small><b class="${ok ? 'okc' : 'ngc'}">${esc(y)}</b></div>` : ''}<div><small>配点</small><b>${esc(/^\d+（/.test(p) && (info.sub === 'lis' || sym) ? p.replace(/（.*/, '') + '※' : p)}</b></div></div>${sym && /（/.test(p) ? `<p class="muted">※${esc((mcFree(mcGroup(rows, no)) ? '順不同・' : '') + p.replace(/^\d+（|）$/g, '').replace(/^各(\d)$/, '1つ正解ごとに$1点'))}</p>` : ''}${info.sub === 'lis' && /（/.test(p) ? `<p class="muted">※${esc(p.replace(/^\d+（|）$/g, ''))}で${esc(p.match(/^\d+/)[0])}点</p>` : ''}${lis ? `<button class="btn small lis-x" data-n="${no}">♪ この問題の音声</button>` : ''}
      ${x ? `<h3 class="ex-t">${esc(x.t)}</h3><div class="ex-q">${esc(x.q)}</div><div class="ex-b">${String(x.b).split('\n').map(l => `<p>${esc(l)}</p>`).join('')}</div>${x.k ? `<div class="ex-k"><b>ポイント</b>　${esc(x.k)}</div>` : ''}` : '<p class="muted">この問題の詳しい解説はまだありません。</p>'}</section>`; }).join('')}`);
  const go = no => { $$('.ex-nav button').forEach(b => b.classList.toggle('on', b.dataset.n == no)); $$('.ex-sec').forEach(e => e.classList.toggle('on', e.id === 'exn-' + no)); $('#exn-' + no)?.scrollIntoView({ block: 'start' }); };
  $$('.ex-nav button').forEach(b => b.onclick = () => go(b.dataset.n));
  $$('.ex-dai button').forEach(b => b.onclick = () => openExplainBook(id, +b.dataset.d));
  $$('.lis-x').forEach(b => b.onclick = () => window.Lis.toggleFrom(info, +b.dataset.n));
  if (n != null) requestAnimationFrame(() => go(n));
}

/* ---- 選択式（政経・地理・理科基礎） ---- */
const shortAns = a => /^\d$/.test(a) ? a : a.startsWith('解答番号') ? '※' : a.replace(/（.*）/, '');
function renderSheetMC() {
  const body = $('#sheet-body'); body.innerHTML = '';
  const rows = mcRows(S.info); const ans = getAns(); const xs = (mcData(S.info.sub).x || {})[S.info.akey] || {};
  $('#btn-grade').textContent = '採点する';
  let filled = 0, lastD = 0, wrap = null;
  const val = n => ans[`${rows.find(r => r[0] === n)[1]}:${n}`] ?? '';
  for (const [n, d, st, a, p, sym, head] of rows) {
    if (sym && head !== n) { if (val(n) !== '') filled++; continue; } // 組の2つ目以降は先頭の欄でまとめて描く
    if (d !== lastD) {
      lastD = d; const g = graded?.perQ.find(q => q.n === d);
      const maxQ = graded ? g?.max : null;
      body.insertAdjacentHTML('beforeend', `<div class="q-head">第${d}問${g ? `<span class="qs">${g.got}/${maxQ}点</span>` : ''}${SUBJ[S.info.sub].x !== false ? `<button class="qx" data-d="${d}">解説</button>` : ''}</div>`);
      const qx = body.lastElementChild.querySelector('.qx'); if (qx) qx.onclick = () => openExplainBook(S.examId, d);
      wrap = document.createElement('div'); wrap.className = 'items'; body.appendChild(wrap);
    }
    const v = ans[`${d}:${n}`] ?? ''; if (v !== '') filled++;
    const item = document.createElement('div'); item.className = 'item';
    if (sym) {
      const g = mcGroup(rows, n), blank = g.every(r => val(r[0]) === ''), ok = graded && g.every(r => graded.okByNo[r[0]]);
      if (graded) item.classList.add(ok ? 'ok' : blank ? 'na' : 'ng');
      item.innerHTML = g.map(r => `<button class="cell${cur && cur.k === String(r[0]) ? ' cur' : ''}" data-q="${d}" data-k="${r[0]}"><span class="k">${r[5]}</span><span class="v">${val(r[0])}</span></button>`).join('')
        + (graded && !ok ? `<span class="ans">${mcFree(g) ? shortAns(a) + '<br>順不同' : g.map(r => r[3]).join('')}</span>` : '')
        + (graded && xs[n] ? '<button class="xbtn">解説</button>' : '')
        + `<span class="pts">${mcPtsText(g).replace(/（.*/, '')}点</span>`;
      $$('.cell', item).forEach(c => c.onclick = () => selectCell(d, c.dataset.k));
      const xb = $('.xbtn', item); if (xb) xb.onclick = () => openExplainBook(S.examId, d, n);
      wrap.appendChild(item); continue;
    }
    if (graded) item.classList.add(graded.okByNo[n] ? 'ok' : v === '' ? 'na' : 'ng');
    item.innerHTML = `<button class="cell${cur && cur.k === String(n) ? ' cur' : ''}" data-q="${d}" data-k="${n}"><span class="k">${n}</span><span class="v">${v}</span></button>`
      + (graded && !graded.okByNo[n] ? `<span class="ans">${shortAns(a)}</span>` : '')
      + (graded && xs[n] ? `<button class="xbtn" data-n="${n}">解説</button>` : '')
      + `<span class="pts">${/^\d+$/.test(p) ? p + '点' : p === '—' ? '' : '※'}</span>`;
    $('.cell', item).onclick = () => selectCell(d, String(n));
    const xb = $('.xbtn', item); if (xb) xb.onclick = () => openExplainBook(S.examId, d, n);
    wrap.appendChild(item);
  }
  $('#mark-count').textContent = `${filled}/${rows.length}`;
  if (graded) body.insertAdjacentHTML('beforeend', `<p class="muted" style="margin-top:14px">${SUBJ[S.info.sub].x === false ? '赤い欄の右に正解を表示しています。「解答」タブで問題を見直せます。' : '「解説」で問題ごとの詳しい解説が読めます。'}${rows[0][5] ? 'つながっている欄は、まとめて1組で採点します。' : '※は条件つきの採点（正解表のとおりに採点しています）。'}</p>`);
}
function gradeMC() {
  const rows = mcRows(S.info); const ans = getAns(); const byNo = {};
  for (const [n, d] of rows) byNo[n] = ans[`${d}:${n}`] ?? '';
  const groups = MC.buildGroups(rows); const r = MC.gradeGroups(groups, byNo);
  const dai = Object.fromEntries(rows.map(q => [q[0], q[1]]));
  const perQ = [];
  groups.forEach((g, i) => { const d = dai[g.nums[0]]; let q = perQ.find(x => x.n === d); if (!q) perQ.push(q = { n: d, got: 0, max: 0, chosen: true }); q.got += r.per[i].got; q.max += g.pts; });
  const wrong = rows.filter(q => !r.okByNo[q[0]] && !(q[3].includes('又は'))).map(q => q[6] ?? q[0]).filter((n, i, a) => a.indexOf(n) === i);
  return { perQ, score: r.score, max: r.max, okByNo: r.okByNo, wrong, ans: byNo, note: '' };
}
async function showExplain(info, n, yours) {
  if (SUBJ[info.sub].x !== false) { try { await loadSubject(info.sub, 'x'); } catch { toast('解説を読み込めませんでした'); return; } }
  const row = (mcRows(info) || []).find(q => q[0] === +n); const x = ((mcData(info.sub).x || {})[info.akey] || {})[n];
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  openModal(`解答番号 ${n} の解説`, `<div class="ex-meta">${esc(info.title)}　第${row?.[1]}問　配点 ${esc(row?.[4])}</div>
    <div class="ex-ans"><div><small>正解</small><b>${esc(row?.[3])}</b></div>${yours != null ? `<div><small>あなた</small><b class="${yours === row?.[3] ? 'okc' : 'ngc'}">${esc(yours || '—')}</b></div>` : ''}</div>
    ${x ? `<h3 class="ex-t">${esc(x.t)}</h3><div class="ex-q">${esc(x.q)}</div><div class="ex-b">${String(x.b).split('\n').map(l => `<p>${esc(l)}</p>`).join('')}</div>${x.k ? `<div class="ex-k"><b>ポイント</b>　${esc(x.k)}</div>` : ''}` : '<p class="muted">この問題の詳しい解説はまだありません。「解答」タブや問題PDFで見直してください。</p>'}`);
}

const fullOf = info => { const f = SUBJ[info.sub]?.full; return (typeof f === 'function' ? f(info.year) : f) || 100; };
function renderSelfGrade(body) {
  const info = S.info; const nums = [...info.req, ...info.opt];
  const saved = KV.get('self:' + S.examId, {});
  body.innerHTML = `<p class="muted">この年度の解答キーは入っていません。上の「解答」タブで解答PDFを見ながら、大問ごとの点数を入れて記録できます。${info.type === 'mc' ? '' : '<br>「解答キー編集」でキーを入力すれば自動採点もできます。'}</p>
    <div class="selfgrade">${nums.map(n => `<label>第${n}問${info.opt.includes(n) ? '（選択）' : ''} <input type="number" inputmode="numeric" min="0" max="60" data-n="${n}" value="${saved[n] ?? ''}"> 点</label>`).join('')}
    <label>満点 <input type="number" id="self-max" value="${saved.max ?? fullOf(info)}"></label></div>`;
  $$('.selfgrade input', body).forEach(inp => inp.oninput = () => {
    const o = {}; $$('.selfgrade input[data-n]', body).forEach(i => { if (i.value !== '') o[i.dataset.n] = +i.value; }); o.max = +$('#self-max').value || fullOf(info);
    KV.set('self:' + S.examId, o);
  });
}

function orderList() {
  if (S.info.type === 'mc') return mcRows(S.info).map(r => ({ q: r[1], k: String(r[0]) }));
  const key = getKey(S.examId); if (!key) return [];
  const out = []; for (const p of key.problems) for (const it of p.items) for (const k of it.s) out.push({ q: p.n, k });
  return out;
}
function selectCell(q, k) {
  cur = { q, k }; if (S.info.sub === 'lis') window.Lis?.focus(+k);
  $$('.cell').forEach(c => c.classList.toggle('cur', +c.dataset.q === q && c.dataset.k === k));
  $('#keypad').classList.remove('hidden'); $('#sheet').classList.add('kp');
  $('#kp-label').textContent = S.info.type === 'mc' ? (mcRows(S.info)?.find(r => r[0] === +k)?.[5] ? `第${q}問　${mcRows(S.info).find(r => r[0] === +k)[5]}` : `第${q}問　解答番号 ${k}`) : `第${q}問　${k} に入る数`;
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
      let got = ok ? it.p : (it.e && !it.cond ? Math.round(it.p * b.matched / b.len * 10) / 10 : it.part && b.matched ? it.part : 0);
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
  const key = S.info.type === 'mc' ? !!mcRows(S.info) : getKey(S.examId);
  let rec;
  if (S.info.type === 'mc' && key) {
    graded = gradeMC();
    rec = { date: Date.now(), score: graded.score, max: graded.max, perQ: graded.perQ.map(q => ({ n: q.n, got: q.got, max: q.max })), sec: Math.round(timer.elapsed()), wrong: graded.wrong, ans: graded.ans };
    renderSheet();
  } else if (!key) {
    const o = KV.get('self:' + S.examId, {});
    const nums = [...S.info.req, ...S.info.opt].filter(n => o[n] != null);
    if (!nums.length) { toast('大問ごとの点数を入力してください'); return; }
    rec = { date: Date.now(), score: nums.reduce((a, n) => a + o[n], 0), max: o.max || 100, perQ: nums.map(n => ({ n, got: o[n] })), sec: Math.round(timer.elapsed()), self: true };
  } else {
    graded = gradeExam();
    const wrong = []; const kk = getKey(S.examId);
    graded.perQ.forEach((q, qi) => { if (q.chosen) q.items.forEach((r, ii) => { if (!r.ok) wrong.push(`${q.n}:${kk.problems[qi].items[ii].s.join('')}`); }); });
    rec = { date: Date.now(), score: graded.score, max: graded.max, perQ: graded.perQ.map(q => ({ n: q.n, got: q.got, max: q.max, chosen: q.chosen })), sec: Math.round(timer.elapsed()), wrong, ans: getAns() };
    renderSheet();
  }
  timer.pause();
  const hist = KV.get('hist:' + S.examId, []); hist.push(rec); KV.set('hist:' + S.examId, hist);
  KV.set('gans:' + S.examId, JSON.stringify(getAns()));
  showResult(rec, graded?.note, hist.length - 1);
  syncSoon();
}

function showResult(rec, note, idx) {
  const hist = KV.get('hist:' + S.examId, []);
  const m = Math.floor(rec.sec / 60), s = rec.sec % 60;
  const rows = rec.perQ.map(q => `<tr><td>第${q.n}問${q.chosen === false ? '（不採用）' : ''}</td><td class="r">${q.got}${q.max ? ` / ${q.max}` : ''}</td></tr>`).join('');
  const past = hist.slice(-8).reverse().map(r => `<tr><td>${new Date(r.date).toLocaleDateString('ja-JP')}</td><td class="r">${r.score}/${r.max}点</td><td class="r muted">${r.sec ? Math.round(r.sec / 60) + '分' : ''}</td></tr>`).join('');
  openModal(Date.now() - rec.date > 60000 ? `前回の結果（${new Date(rec.date).toLocaleDateString('ja-JP')}）` : '採点結果', `
    <div class="big-score">${rec.score}<small> / ${rec.max}点</small></div>
    ${avgCompare(S.info, rec) ? `<p class="avg-cmp">${avgCompare(S.info, rec)}</p>` : ''}
    <p class="muted" style="text-align:center">かかった時間 ${m}分${s}秒 ／ 試験時間 ${S.info.time}分</p>
    ${note ? `<p class="muted">${note}</p>` : ''}
    <table class="score-table">${rows}</table>
    ${rec.self || !rec.ans ? '' : '<p class="muted">マークシート上で、正解は緑、不正解は赤で表示しています（右に正解）。</p>'}
    ${!rec.ans && !rec.self ? '<p class="muted">この記録は大問ごとの点数だけで、どの問題を間違えたかは残っていません。下のボタンで正解と解説をまとめて見直せます。</p>' : ''}
    ${hasExplain(S.examId) ? '<div class="row"><button class="btn" id="res-x">解説を見る</button></div>' : ''}
    ${S.info.type === 'math' && mxOf(S.examId) && rec.wrong?.length ? `<h4>間違えた問題（タップで解説）</h4><div class="chips">${rec.wrong.map(w => `<button class="chip" data-w="${w}">第${w.replace(':', '問 ')}</button>`).join('')}</div>` : ''}
    ${S.info.type === 'mc' && rec.wrong?.length ? `<h4>間違えた問題（タップで${SUBJ[S.info.sub].x === false ? '正解' : '解説'}）</h4><div class="chips">${rec.wrong.map(n => `<button class="chip" data-n="${n}">${mcChip(S.info, n)}</button>`).join('')}</div>` : ''}
    <h4>ふりかえりメモ</h4><textarea id="rec-memo" class="memo" placeholder="時間配分、ケアレスミス、次にやること など">${(rec.memo || '').replace(/</g, '&lt;')}</textarea>
    <h4>これまでの記録</h4><table class="score-table">${past}</table>`);
  const id = S.examId, info = S.info;
  $('#rec-memo').oninput = e => { const h = KV.get('hist:' + id, []); if (h[idx]) { h[idx].memo = e.target.value; h[idx].mt = Date.now(); KV.set('hist:' + id, h); syncSoon(); } };
  const daiOf = n => (mcRows(info) || []).find(r => r[0] === +n)?.[1];
  $$('#modal-body .chip[data-n]').forEach(c => c.onclick = () => SUBJ[info.sub]?.x === false ? showExplain(info, c.dataset.n, rec.ans?.[c.dataset.n]) : openExplainBook(id, daiOf(c.dataset.n), c.dataset.n));
  const rx = $('#res-x'); if (rx) rx.onclick = () => openExplainBook(id);
  $$('#modal-body .chip[data-w]').forEach(c => c.onclick = () => { const [q, k] = c.dataset.w.split(':'); const prob = getKey(S.examId).problems.find(x => x.n === +q); showMathExplain(S.examId, +q, Math.max(0, mxSection(prob, [...k][0]))); });
}

function openModal(title, html) { $('#modal-title').textContent = title; $('#modal-body').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { window.Lis?.modalClosed(); $('#modal').classList.add('hidden'); }

function openKeyEditor() {
  const src = keySource(S.examId) || `# 例\n[1]\nア 3 2\nイウ -2 3\nエ 5 2 if=アイウ\n[2]\nアイ 13 4 u e\n`;
  openModal('解答キー編集', `
    <p class="muted">1行に「記号 正解 配点」。<code>[1]</code>で第1問。マイナスは <code>-</code>、別解は <code>|</code>、順不同は末尾に <code>u</code>、記号ごとの部分点は <code>e</code>、一部だけ正解のときの点は <code>p=1</code>、条件付き正解は <code>if=記号</code>。</p>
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

/* ================= 記録 ================= */
let recFilter = 'all';
function fmtDate(t) { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
/* ---- 記録のグラフ ---- */
// 大問の呼び名（国語は分野名）。政経・地理は新旧課程で大問が違うので分けて集計する
function secLabel(sub, year, n) {
  if (sub === 'koku') return (year >= 2025 ? ['評論', '小説', '実用文', '古文', '漢文'] : ['評論', '小説', '古文', '漢文'])[n - 1] || `第${n}問`;
  if (sub === 'seikei') return `第${n}問（${year >= 2025 ? '公共，政経' : '旧課程'}）`;
  if (sub === 'eng') return `第${n}問（${year >= 2025 ? '2025年度〜' : year >= 2021 ? '2021〜24年度' : 'センター'}）`;
  if (sub === 'lis') return `第${n}問（${year >= 2021 ? '共通テスト' : 'センター'}）`;
  if (sub === 'geo') return `第${n}問（${year >= 2025 ? '地理総合，探究' : '地理B'}）`;
  return `第${n}問`;
}
const chartDay = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
const diffTag = (d, unit = '') => `<span class="c-diff ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '▲ ＋' : d < 0 ? '▼ −' : '± '}${Math.abs(d)}${unit}</span>`;
/* 1科目分の折れ線。横は「解いた順」に等間隔（同じ日に何回解いても重ならない）。w は実際の幅なので文字は縮まない */
function trendSvg(ps, sub, w, h, yLo, detail) {
  const n = ps.length, L = detail ? 6 : 34, R = detail ? 6 : 44, T = detail ? 30 : 12, B = detail ? 42 : 22;
  const step = (w - L - R) / (detail ? n : Math.max(1, n - 1));
  const x = i => detail ? L + step * (i + .5) : n === 1 ? (L + w - R) / 2 : L + step * i, y = v => T + (100 - v) / (100 - yLo) * (h - T - B);
  const col = `var(--s-${sub})`; let g = '';
  for (let v = yLo; v <= 100; v += detail ? 20 : Math.max(20, (100 - yLo) / 2)) g += `<line class="cg" x1="${detail ? 0 : L - 6}" x2="${detail ? w : w - R + 6}" y1="${y(v)}" y2="${y(v)}"/>${detail ? '' : `<text class="ct" x="${L - 11}" y="${y(v) + 4}" text-anchor="end">${v}</text>`}`;
  if (n > 1) g += `<polyline class="cl" style="stroke:${col}" points="${ps.map((p, i) => `${x(i).toFixed(1)},${y(p.p).toFixed(1)}`).join(' ')}"/>`;
  ps.forEach((p, i) => {
    const last = i === n - 1;
    if (detail && p.a != null) g += `<line class="ca" x1="${x(i) - 13}" x2="${x(i) + 13}" y1="${y(p.a)}" y2="${y(p.a)}"/>`;
    g += `<circle class="cd" style="fill:${col}" cx="${x(i).toFixed(1)}" cy="${y(p.p).toFixed(1)}" r="${detail || last ? 5.5 : 4}"/>`;
    if (detail) {
      // 数字は点の上。折れ線の谷や、全国平均の印が上にあるときは下に出す
      const up = y(p.p) - 12, valley = i > 0 && i < n - 1 && ps[i - 1].p > p.p && ps[i + 1].p > p.p, hit = p.a != null && y(p.a) < y(p.p) - 3 && y(p.a) > y(p.p) - 32;
      const down = (valley || hit) && y(p.p) + 26 < h - B && !(p.a != null && y(p.a) > y(p.p) + 3 && y(p.a) < y(p.p) + 32);
      g += `<text class="cv${last ? ' last' : ''}" x="${x(i)}" y="${down ? y(p.p) + 24 : up}" text-anchor="middle">${p.p}%</text>
        <text class="ct${last ? ' last' : ''}" x="${x(i)}" y="${h - 24}" text-anchor="middle">${i && chartDay(ps[i - 1].t) === chartDay(p.t) ? '〃' : chartDay(p.t)}</text><text class="ct${last ? ' last' : ''}" x="${x(i)}" y="${h - 8}" text-anchor="middle">${p.short}</text>`;
    } else if (last) g += `<text class="cv last" x="${x(i) + 10}" y="${y(p.p) + 5}">${p.p}</text>`;
  });
  if (!detail) g += n === 1 ? `<text class="ct" x="${x(0)}" y="${h - 4}" text-anchor="middle">${chartDay(ps[0].t)}</text>` : `<text class="ct" x="${x(0)}" y="${h - 4}">${chartDay(ps[0].t)}</text><text class="ct" x="${x(n - 1)}" y="${h - 4}" text-anchor="end">${chartDay(ps[n - 1].t)}</text>`;
  return { svg: `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${SUBJ[sub].name}の得点率の推移：${ps.map(p => `${chartDay(p.t)} ${p.p}%`).join('、')}">${g}</svg>`, x, y };
}
let recChartRO = null;
function renderRecChart(all) {
  const box = $('#rec-chart'); const pct = r => Math.round(r.score / r.max * 100);
  recChartRO?.disconnect(); recChartRO = null;
  const pts = all.filter(h => recFilter === 'all' || subjOfId(h.id) === recFilter).map(h => {
    const e = examInfo(h.id), a = examAvg(e);
    return { sub: subjOfId(h.id), t: h.rec.date, p: pct(h.rec), title: e.title, short: `${String(e.year).slice(2)}${e.kind}`, s: h.rec.score, m: h.rec.max, a: a ? Math.round(a.v / a.full * 100) : null };
  });
  if (!pts.length) { box.innerHTML = ''; return; }
  const yLo = Math.min(80, Math.max(0, Math.floor((Math.min(...pts.map(p => p.p), ...(recFilter === 'all' ? [] : pts.filter(p => p.a != null).map(p => p.a))) - 5) / 20) * 20));
  const bySub = SUBJECTS.map(sb => ({ sb, ps: pts.filter(p => p.sub === sb.key) })).filter(o => o.ps.length);
  // 大問（分野）別の平均得点率
  let bars = '';
  if (recFilter !== 'all') {
    const agg = new Map();
    for (const h of all) {
      if (subjOfId(h.id) !== recFilter) continue; const y0 = examInfo(h.id).year;
      for (const q of h.rec.perQ || []) {
        if (q.chosen === false || !q.max) continue;
        const k = secLabel(recFilter, y0, q.n); const a = agg.get(k) || { got: 0, max: 0, n: 0 };
        a.got += q.got; a.max += q.max; a.n++; agg.set(k, a);
      }
    }
    if (agg.size) {
      const rows = [...agg].map(([k, a]) => ({ k, p: Math.round(a.got / a.max * 100), n: a.n }));
      const low = Math.min(...rows.map(r => r.p));
      bars = `<h3 class="c-h">${recFilter === 'koku' ? '分野別' : '大問別'}の平均得点率</h3><div class="c-bars">${rows.map(r =>
        `<div class="c-row${r.p === low && rows.length > 1 ? ' low' : ''}"><span class="c-k">${r.k}</span><span class="c-track"><i style="width:${r.p}%;background:var(--s-${recFilter})"></i></span><span class="c-v"><b>${r.p}%</b> <small>${r.n}回</small></span></div>`).join('')}</div>
        <p class="muted c-note">${rows.length > 1 ? `いちばん低いのは「${rows.find(r => r.p === low).k}」です。` : ''}すべての回の合計点から計算しています。</p>`;
    }
  }
  const head = ps => { const n = ps.length, last = ps[n - 1]; return `<b class="c-now">${last.p}<small>%</small></b>${n > 1 ? `<span class="c-prev">前回より ${diffTag(last.p - ps[n - 2].p)}</span>` : '<span class="c-prev">まだ1回</span>'}`; };
  if (recFilter === 'all') { // 科目ごとに1枚ずつ。縦の目盛りは全科目でそろえる
    box.innerHTML = `<div class="c-card"><h3 class="c-h">得点率の推移</h3><p class="muted c-lead">右端の点が直近の回です。タップすると科目ごとにくわしく見られます。</p>
      <div class="c-multi">${bySub.map(({ sb, ps }) => `<button class="c-mini" data-sub="${sb.key}"><span class="c-mh"><i style="background:var(--s-${sb.key})"></i><b class="c-mn">${sb.name}</b>${head(ps)}</span><span class="c-ms"></span></button>`).join('')}</div></div>`;
    $$('.c-mini', box).forEach(b => b.onclick = () => { recFilter = b.dataset.sub; renderRecords(); $('#rec-filter').scrollIntoView({ block: 'start' }); });
    const draw = () => $$('.c-mini', box).forEach((b, i) => { const el = $('.c-ms', b), w = Math.floor(el.clientWidth); if (w > 0) el.innerHTML = trendSvg(bySub[i].ps, bySub[i].sb.key, w, 104, yLo, false).svg; });
    draw(); let pw = box.clientWidth; recChartRO = new ResizeObserver(() => { if (box.clientWidth !== pw) { pw = box.clientWidth; draw(); } }); recChartRO.observe(box);
    return;
  }
  const ps = pts, n = ps.length, H = 270, hasAvg = ps.some(p => p.a != null), best = Math.max(...ps.map(p => p.p));
  const mean3 = a => Math.round(a.reduce((x, p) => x + p.p, 0) / a.length);
  box.innerHTML = `<div class="c-card"><h3 class="c-h">得点率の推移</h3>
    <div class="c-stats"><div><small>直近</small>${head(ps)}</div>${n >= 3 ? `<div><small>直近3回の平均</small><b class="c-now">${mean3(ps.slice(-3))}<small>%</small></b></div>` : ''}<div><small>最高</small><b class="c-now">${best}<small>%</small></b></div></div>
    <div class="c-legend"><span><i class="c-lk" style="background:var(--s-${recFilter})"></i>得点率</span>${hasAvg ? '<span><i class="c-la"></i>その回の全国平均</span>' : ''}</div>
    <div class="c-plot"><div class="c-axis"></div><div class="c-scroll" tabindex="0" aria-label="得点率のグラフ（横に動かせます）"><div class="c-in"></div></div></div>
    <p class="muted c-note">左から解いた順です。「25本」は2025年度の本試験、「追」は追試験。点をタップすると点数が出ます。<b class="c-more hidden">横に動かすと前の回も見られます。</b></p>${bars}</div>`;
  const sc = $('.c-scroll', box), inn = $('.c-in', box); let T = null;
  const draw = () => {
    const w0 = Math.floor(sc.clientWidth); if (w0 <= 0) return; const w = Math.max(w0, n * 40 + 12);
    T = trendSvg(ps, recFilter, w, H, yLo, true); inn.style.width = w + 'px'; inn.innerHTML = T.svg + '<div class="c-tip hidden"></div>';
    let ax = ''; for (let v = yLo; v <= 100; v += 20) ax += `<span style="top:${T.y(v)}px">${v}%</span>`; $('.c-axis', box).innerHTML = ax;
    sc.scrollLeft = sc.scrollWidth; $('.c-more', box).classList.toggle('hidden', w <= w0); // 新しい回が見える位置から
  };
  draw(); let pw = box.clientWidth; recChartRO = new ResizeObserver(() => { if (box.clientWidth !== pw) { pw = box.clientWidth; draw(); } }); recChartRO.observe(box);
  // 点の列に触れる（ホバー／タップ）と、その回の点数を出す
  const show = ev => {
    if (!T) return; const tip = $('.c-tip', inn), r = inn.getBoundingClientRect(), mx = ev.clientX - r.left;
    let b = 0; ps.forEach((p, i) => { if (Math.abs(T.x(i) - mx) < Math.abs(T.x(b) - mx)) b = i; }); const p = ps[b];
    tip.innerHTML = `<b>${p.title}</b><br>${p.s}/${p.m}点（${p.p}%）・${chartDay(p.t)}${p.a != null ? `<br>全国平均 ${p.a}%（${p.p >= p.a ? '＋' : '−'}${Math.abs(p.p - p.a)}ポイント）` : ''}`;
    tip.classList.remove('hidden');
    const lo = sc.scrollLeft, hi = lo + sc.clientWidth - tip.offsetWidth, py = T.y(p.p);
    tip.style.left = Math.min(Math.max(T.x(b) - tip.offsetWidth / 2, lo), hi) + 'px';
    tip.style.top = (py > tip.offsetHeight + 30 ? py - tip.offsetHeight - 30 : py + 32) + 'px';
  };
  inn.onpointermove = e => { if (e.pointerType === 'mouse') show(e); }; inn.onclick = show; inn.onpointerleave = e => { if (e.pointerType === 'mouse') $('.c-tip', inn)?.classList.add('hidden'); };
}

async function renderRecords() {
  const all = allHist(); const pct = r => Math.round(r.score / r.max * 100);
  // 科目ごとのまとめ
  $('#rec-summary').innerHTML = SUBJECTS.map(sb => {
    const hs = all.filter(h => subjOfId(h.id) === sb.key);
    if (!hs.length) return `<div class="rs-card empty"><div class="rs-name">${sb.name}</div><div class="muted">まだ記録がありません</div></div>`;
    const last = hs[hs.length - 1].rec;
    return `<div class="rs-card"><div class="rs-name">${sb.name}</div>
      <div class="rs-nums"><div><small>回数</small><b>${hs.length}</b></div><div><small>平均</small><b>${Math.round(hs.reduce((a, h) => a + pct(h.rec), 0) / hs.length)}%</b></div><div><small>最高</small><b>${Math.max(...hs.map(h => pct(h.rec)))}%</b></div><div><small>直近</small><b>${pct(last)}%</b></div></div>
      ${sparkline(hs.slice(-20).map(h => pct(h.rec)))}</div>`;
  }).join('');
  $('#rec-filter').innerHTML = [['all', 'すべて'], ...SUBJECTS.map(x => [x.key, x.short])].map(([k, l]) => `<button data-f="${k}" class="${recFilter === k ? 'on' : ''}">${l}</button>`).join('');
  $$('#rec-filter button').forEach(b => b.onclick = () => { recFilter = b.dataset.f; renderRecords(); });
  const list = all.filter(h => recFilter === 'all' || subjOfId(h.id) === recFilter).reverse();
  renderRecChart(all);
  const el = $('#rec-list');
  if (!list.length) { el.innerHTML = '<p class="muted">まだ記録がありません。過去問を解いて「採点する」を押すと、ここに残ります。</p>'; return; }
  for (const h of list) if (SUBJ[subjOfId(h.id)].type === 'mc') { try { await loadSubject(subjOfId(h.id)); } catch {} }
  el.innerHTML = list.map(({ id, rec }) => {
    const info = examInfo(id); const p = pct(rec);
    const wrong = rec.wrong || [];
    return `<div class="rec-card" data-id="${id}" data-date="${rec.date}">
      <div class="rc-top"><span class="rc-subj">${SUBJ[info.sub].short}</span><b class="rc-title">${info.title}</b><span class="rc-date">${fmtDate(rec.date)}</span></div>
      <div class="rc-mid"><div class="rc-score"><b>${rec.score}</b>/${rec.max}点 <span class="rc-pct">${p}%</span></div>
        <div class="rc-bar"><i style="width:${p}%"></i></div>
        <div class="muted rc-sub">${rec.sec ? `${Math.floor(rec.sec / 60)}分${rec.sec % 60}秒` : ''}${rec.self ? '・自己採点' : ''}${examAvg(info) ? `・全国平均 ${fmtAvg(examAvg(info).v)}点` : ''}${rec.perQ?.length ? '　' + rec.perQ.filter(q => q.chosen !== false).map(q => `第${q.n}問 ${q.got}${q.max ? '/' + q.max : ''}`).join('・') : ''}</div></div>
      ${wrong.length ? `<div class="rc-wrong"><small>間違えた問題</small><div class="chips">${wrong.map(w => info.type === 'mc' ? `<button class="chip" data-n="${w}">${mcChip(info, w)}</button>` : (MX_IDS.includes(id) ? `<button class="chip" data-w="${w}">第${w.replace(':', '問 ')}</button>` : `<span class="chip plain">第${w.replace(':', '問 ')}</span>`)).join('')}</div></div>` : ''}
      ${rec.memo ? `<div class="rc-memo">${rec.memo.replace(/</g, '&lt;')}</div>` : ''}
      <div class="rc-actions"><button class="btn small rc-open">この回を開く</button>${hasExplain(id) ? '<button class="btn small rc-x">解説</button>' : ''}<button class="btn small rc-memo-btn">メモ</button><button class="btn small danger rc-del">削除</button></div>
    </div>`;
  }).join('');
  $$('.rec-card', el).forEach(card => {
    const id = card.dataset.id, date = +card.dataset.date, info = examInfo(id);
    const getRec = () => KV.get('hist:' + id, []).find(r => r.date === date);
    $$('.chip[data-n]', card).forEach(c => c.onclick = async () => {
      if (SUBJ[info.sub]?.x === false) return showExplain(info, c.dataset.n, getRec()?.ans?.[c.dataset.n]);
      await loadSubject(info.sub).catch(() => {}); openExplainBook(id, (mcRows(info) || []).find(r => r[0] === +c.dataset.n)?.[1], c.dataset.n);
    });
    $$('.chip[data-w]', card).forEach(c => c.onclick = async () => {
      await loadScript(mxFile(id)).catch(() => {});
      const [q, k] = c.dataset.w.split(':'); const prob = getKey(id)?.problems.find(x => x.n === +q);
      if (prob) showMathExplain(id, prob.n, Math.max(0, mxSection(prob, [...k][0], id)));
    });
    $('.rc-open', card).onclick = () => openExam(id);
    const rx = $('.rc-x', card); if (rx) rx.onclick = () => openExplainBook(id);
    $('.rc-memo-btn', card).onclick = () => {
      openModal('ふりかえりメモ', `<p class="muted">${info.title}（${fmtDate(date)}）</p><textarea id="memo-edit" class="memo">${(getRec()?.memo || '').replace(/</g, '&lt;')}</textarea><div class="row"><button class="btn primary" id="memo-save">保存</button></div>`);
      $('#memo-save').onclick = () => { const h = KV.get('hist:' + id, []); const r = h.find(x => x.date === date); if (r) { r.memo = $('#memo-edit').value; r.mt = Date.now(); KV.set('hist:' + id, h); syncSoon(); } closeModal(); renderRecords(); };
    };
    $('.rc-del', card).onclick = () => {
      if (!confirm('この記録を削除しますか？')) return;
      const h = KV.get('hist:' + id, []).filter(r => r.date !== date);
      if (h.length) KV.set('hist:' + id, h); else KV.del('hist:' + id);
      KV.set('histdel', [...KV.get('histdel', []), `${id}@${date}`]); // 同期先から戻ってこないように削除した記録を覚えておく
      renderRecords(); syncSoon();
    };
  });
}

/* ================= データの書き出し・読み込み ================= */
async function exportData() {
  const kv = {}; for (const k of Object.keys(localStorage)) if (k.startsWith('kt:')) kv[k] = localStorage.getItem(k);
  const ink = await DB.entries('ink');
  const blob = new Blob([JSON.stringify({ v: 1, kv, ink })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `kyote-taisaku-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importData(file) {
  try {
    const d = JSON.parse(await file.text());
    for (const [k, v] of Object.entries(d.kv || {})) localStorage.setItem(k, v);
    for (const [k, v] of d.ink || []) await DB.put('ink', k, v);
    toast('バックアップから戻しました'); renderHome(); if ($('#records').classList.contains('active')) renderRecords();
  } catch { toast('読み込めませんでした'); }
}

/* ================= その他UI ================= */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

function setFingerMode() { $('#viewer').classList.add('pen-only'); }

function bind() {
  $('#btn-load').onclick = () => $('#file-input').click();
  $('#btn-load2').onclick = () => $('#file-input').click();
  $('#file-input').onchange = e => { importPdfFiles([...e.target.files]); e.target.value = ''; };
  $('#only-key').onchange = renderHome;
  $('#btn-export').onclick = exportData;
  $('#btn-import').onclick = () => $('#import-input').click();
  $('#import-input').onchange = e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; };

  $('#btn-back').onclick = backHome;
  $('#btn-avg').onclick = () => openAvgTable(AVG_OF[curSubj]);
  $('#btn-records').onclick = () => { show('records'); renderRecords(); };
  $('#btn-rec-back').onclick = () => { show('home'); renderHome(); };
  $$('.doc-tabs button').forEach(b => b.onclick = () => { if (S.doc !== b.dataset.doc) openDoc(b.dataset.doc); });
  $$('.tool').forEach(b => b.onclick = () => { S.tool = b.dataset.tool; $$('.tool').forEach(x => x.classList.toggle('on', x === b)); $('#viewer').classList.toggle('erasing', S.tool === 'eraser'); });
  $$('.sw').forEach(b => b.onclick = () => { S.color = b.dataset.color; $$('.sw').forEach(x => x.classList.toggle('on', x === b)); if (S.tool === 'eraser') $('.tool[data-tool=pen]').click(); });
  $$('.wd').forEach(b => b.onclick = () => { S.width = +b.dataset.w; $$('.wd').forEach(x => x.classList.toggle('on', x === b)); });
  $('#btn-undo').onclick = undo; $('#btn-redo').onclick = redo;
  $('#zoom-in').onclick = () => setZoom(S.zoom * 1.25);
  $('#zoom-out').onclick = () => setZoom(S.zoom / 1.25);
  $('#btn-horiz').onclick = () => {
    const a = anchorAt(); KV.set(horizKey(), !isHoriz()); layout(a); // 見ていたページのまま切り替える
  };
  $('#btn-addpage').onclick = () => {
    const k = 'extra:' + docKey(); KV.set(k, KV.get(k, 0) + 1);
    const base = S.pages[0] || { w: 595, h: 842 };
    const p = addPageEl({ w: base.w, h: base.h, blank: true }, S.pages.length, []);
    layout(); p.div.scrollIntoView({ behavior: 'smooth' });
  };
  $('#btn-clear').onclick = () => {
    const v = $('#viewer'); const vr = v.getBoundingClientRect(); const mx = vr.left + v.clientWidth / 2, my = vr.top + v.clientHeight / 2;
    const p = S.pages.find(p => { const r = p.div.getBoundingClientRect(); return r.top <= my && r.bottom >= my && r.left <= mx && r.right >= mx; })
      || S.pages.find(p => { const r = p.div.getBoundingClientRect(); return isHoriz() ? r.left <= mx && r.right >= mx : r.top <= my && r.bottom >= my; }) || S.pages[0];
    if (!p || !p.strokes.length) { toast('このページに書き込みはありません'); return; }
    if (!confirm(`${p.idx + 1}ページの書き込みを消しますか？（元に戻すで復元できます）`)) return;
    pushOp({ type: 'del', page: p.idx, strokes: p.strokes.slice() }); p.strokes = []; redrawInk(p); saveInk(p);
  };

  $('#btn-sheet').onclick = openSheet; $('#btn-sheet-close').onclick = closeSheet;
  $$('.kp-grid button').forEach(b => b.addEventListener('click', () => typeKey(b.dataset.k)));
  $('#btn-grade').onclick = doGrade;
  $('#btn-last').onclick = showLastResult;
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
    const k = m[e.key] || (/^[0-9a-h\-±]$/.test(e.key) ? e.key : null);
    if (k) { e.preventDefault(); typeKey(k); }
  });
  let rz; new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(relayout, 120); }).observe(viewerEl);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveAllInk(); });
  window.addEventListener('pagehide', saveAllInk);
  setFingerMode(S.fingerDraw);
}

bind();
// 以前のアプリの記録（data/seed_hist.js）を取り込む。rec.seed（追加した回の番号）ごとに1度だけ
if (navigator.storage?.persist) navigator.storage.persisted?.().then(p => p || navigator.storage.persist()).catch(() => {});
(function importSeed() {
  const seed = window.SEED_HIST; if (!seed) return;
  const done = KV.get('seedVer', KV.get('seed:v1') ? 1 : 0); let top = done;
  for (const [id, recs] of Object.entries(seed)) {
    const del = new Set(KV.get('histdel', []));
    const add = recs.filter(r => (r.seed || 1) > done && !del.has(`${id}@${r.date}`)); if (!add.length) continue;
    const h = KV.get('hist:' + id, []);
    for (const r of add) { top = Math.max(top, r.seed || 1); if (!h.some(x => x.date === r.date)) h.push(r); }
    h.sort((x, y) => x.date - y.date); KV.set('hist:' + id, h);
  }
  KV.set('seedVer', top);
})();
renderHome();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
