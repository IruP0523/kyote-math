// 予想問題の問題PDF・解答PDF用HTMLを生成（本番の問題冊子に近い体裁・KaTeXで描画）
const fs = require('fs'), katex = require('katex');
const C = require('./content.js');
const KEYS = fs.readFileSync(__dirname + '/keys.txt', 'utf8');
const css = fs.readFileSync(__dirname + '/node_modules/katex/dist/katex.min.css', 'utf8')
  .replace(/url\(fonts\//g, 'url(file://' + __dirname + '/node_modules/katex/dist/fonts/');

const box = ch => `<span class="bx">${ch}</span>`;
function tex(src, display) {
  const t = src.replace(/\[([ア-ン]+)\]/g, (_, s) => [...s].map(ch => `\\kern1pt\\fbox{\\htmlClass{bxi}{${ch}}}\\kern1pt`).join(''));
  return katex.renderToString(t, { displayMode: display, trust: true, strict: false, throwOnError: true });
}
const plain = s => s.replace(/\[([ア-ン]+)\]/g, (_, x) => [...x].map(box).join(''));
function inline(s) {
  let out = ''; const re = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g; let i = 0, m;
  while ((m = re.exec(s))) { out += plain(s.slice(i, m.index)); out += m[1] ? `<div class="disp">${tex(m[1], true)}</div>` : tex(m[2], false); i = re.lastIndex; }
  return out + plain(s.slice(i));
}

/* ---------- 図 ---------- */
const P = (x, y) => ({ x, y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function circum(A, B, Cc) {
  const d = 2 * (A.x * (B.y - Cc.y) + B.x * (Cc.y - A.y) + Cc.x * (A.y - B.y));
  const s = p => p.x * p.x + p.y * p.y;
  const o = P((s(A) * (B.y - Cc.y) + s(B) * (Cc.y - A.y) + s(Cc) * (A.y - B.y)) / d, (s(A) * (Cc.x - B.x) + s(B) * (A.x - Cc.x) + s(Cc) * (B.x - A.x)) / d);
  return { o, r: dist(o, A) };
}
function svgFig(pts, extra, labels, w = 300, h = 250) {
  const all = Object.values(pts); const xs = all.map(p => p.x), ys = all.map(p => p.y);
  const pad = 26, minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const k = Math.min((w - 2 * pad) / (maxx - minx), (h - 2 * pad) / (maxy - miny));
  const T = p => [pad + (p.x - minx) * k + ((w - 2 * pad) - (maxx - minx) * k) / 2, h - pad - (p.y - miny) * k - ((h - 2 * pad) - (maxy - miny) * k) / 2];
  let g = extra(T, k);
  for (const [n, [dx, dy]] of Object.entries(labels)) { const [x, y] = T(pts[n]); g += `<text x="${x + dx}" y="${y + dy}" class="lb">${n}</text>`; }
  return `<div class="fig"><svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${g}</svg></div>`;
}
const line = (T, a, b) => { const [x1, y1] = T(a), [x2, y2] = T(b); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; };
const circ = (T, k, c) => { const [x, y] = T(c.o); return `<circle cx="${x}" cy="${y}" r="${c.r * k}"/>`; };
const dot = (T, p) => { const [x, y] = T(p); return `<circle cx="${x}" cy="${y}" r="2.2" class="dt"/>`; };

const FIGS = {
  tri1() {
    const B = P(0, 0), Cc = P(8, 0), A = P(5.5, Math.sqrt(18.75)); const c = circum(A, B, Cc);
    const M = P((A.x + B.x) / 2, (A.y + B.y) / 2); const v = P(M.x - c.o.x, M.y - c.o.y); const L = Math.hypot(v.x, v.y);
    const D = P(c.o.x + v.x / L * c.r, c.o.y + v.y / L * c.r);
    const pts = { A, B, C: Cc, D, t1: P(c.o.x - c.r, c.o.y - c.r), t2: P(c.o.x + c.r, c.o.y + c.r) };
    return svgFig(pts, (T, k) => circ(T, k, c) + line(T, A, B) + line(T, B, Cc) + line(T, Cc, A) + line(T, A, D) + line(T, D, B) + `<g class="dash">${line(T, Cc, D)}</g>` + [A, B, Cc, D].map(p => dot(T, p)).join(''),
      { A: [4, -6], B: [-14, 14], C: [6, 14], D: [-14, -4] }, 250, 240);
  },
  tri2() {
    const B = P(0, 0), Cc = P(5, 0), A = P(4.5, Math.sqrt(15.75)); const c = circum(A, B, Cc);
    const D = P(3, 0); const u = P(D.x - A.x, D.y - A.y);
    const aa = u.x * u.x + u.y * u.y, bb = 2 * (u.x * (A.x - c.o.x) + u.y * (A.y - c.o.y)); const s = -bb / aa;
    const E = P(A.x + s * u.x, A.y + s * u.y);
    const I = P((5 * A.x + 4 * B.x + 6 * Cc.x) / 15, (5 * A.y + 4 * B.y + 6 * Cc.y) / 15);
    const pts = { A, B, C: Cc, D, E, I, t1: P(c.o.x - c.r, c.o.y - c.r), t2: P(c.o.x + c.r, c.o.y + c.r) };
    return svgFig(pts, (T, k) => circ(T, k, c) + line(T, A, B) + line(T, B, Cc) + line(T, Cc, A) + line(T, A, E) + `<g class="dash">${line(T, B, E)}${line(T, Cc, E)}</g>` + [A, B, Cc, D, E, I].map(p => dot(T, p)).join(''),
      { A: [4, -7], B: [-15, 6], C: [7, 6], D: [-4, -8], E: [4, 16], I: [-14, 2] }, 240, 240);
  },
  scatter() {
    const x = [4, 6, 7, 5, 8, 6, 9, 3, 7, 5], y = [5, 7, 8, 6, 9, 6, 10, 4, 6, 9];
    const W = 250, H = 240, o = 32, s = 18; let g = '';
    for (let i = 0; i <= 10; i++) {
      g += `<line x1="${o + i * s}" y1="${H - o}" x2="${o + i * s}" y2="${H - o - 10 * s}" class="grid"/><line x1="${o}" y1="${H - o - i * s}" x2="${o + 10 * s}" y2="${H - o - i * s}" class="grid"/>`;
      if (i % 2 === 0) g += `<text x="${o + i * s}" y="${H - o + 13}" class="tk" text-anchor="middle">${i}</text><text x="${o - 6}" y="${H - o - i * s + 3}" class="tk" text-anchor="end">${i}</text>`;
    }
    g += `<line x1="${o}" y1="${H - o}" x2="${o + 10 * s + 6}" y2="${H - o}"/><line x1="${o}" y1="${H - o}" x2="${o}" y2="${H - o - 10 * s - 6}"/>`;
    x.forEach((v, i) => g += `<circle cx="${o + v * s}" cy="${H - o - y[i] * s}" r="3.4" class="dt"/>`);
    g += `<text x="${o + 10 * s + 9}" y="${H - o + 4}" class="tk" font-style="italic">x</text><text x="${o - 3}" y="${H - o - 10 * s - 10}" class="tk" font-style="italic">y</text>`;
    return `<div class="fig"><svg width="${W}" height="${H}">${g}</svg><div class="cap">図1　数学の得点 ${tex('x', false)} と英語の得点 ${tex('y', false)} の散布図</div></div>`;
  },
};

/* ---------- 本文 ---------- */
function block(src) {
  const html = [];
  const paras = src.trim().split(/\n\s*\n/).flatMap(p => { const m = p.match(/^(\[[ア-ン，\]\[]+\s*の解答群.*)\n([\s\S]+)$/); return m ? [m[1], m[2]] : [p]; });
  for (const p of paras) {
    const t = p.trim();
    if (t.startsWith('<table')) { html.push(t.replace(/\$([^$]+)\$/g, (_, x) => tex(x, false))); continue; }
    if (t.startsWith('<div class="frame">')) { html.push(t.replace(/<div class="frame">([\s\S]*)<\/div>/, (_, x) => `<div class="frame">${inline(x)}</div>`)); continue; }
    const fm = t.match(/^<fig:(\w+)>$/); if (fm) { html.push(FIGS[fm[1]]()); continue; }
    const lines = t.split('\n');
    if (lines.every(l => l.startsWith('>'))) { html.push(`<div class="choices">${lines.map(l => `<div>${inline(l.slice(1).trim())}</div>`).join('')}</div>`); continue; }
    if (/^\[[ア-ン，\]\[]+\s*の解答群/.test(t)) { html.push(`<div class="grp-h">${inline(t)}</div>`); continue; }
    if (/^(太郎|花子)：/.test(lines[0])) {
      const turns = []; for (const l of lines) { if (/^(太郎|花子)：/.test(l)) turns.push(l); else turns[turns.length - 1] += '\n' + l; }
      html.push(`<div class="talk">${turns.map(l => { const [, n, b] = l.match(/^(太郎|花子)：([\s\S]*)$/); return `<div class="tl"><span class="who">${n}</span><span class="say">「${inline(b)}」</span></div>`; }).join('')}</div>`); continue;
    }
    const cls = /^〔\d〕/.test(t) ? 'p sub' : /^\((\d|i+)\)/.test(t) ? 'p q' : 'p';
    html.push(`<p class="${cls}">${inline(t.replace(/^(〔\d〕)/, '<b>$1</b>'))}</p>`);
  }
  return html.join('\n');
}

const head = title => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title><style>${css}
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Noto Serif CJK JP', serif; font-size: 11.3pt; line-height: 2.05; color: #111; }
.pg { width: 210mm; height: 297mm; padding: 14mm 24mm 12mm; display: flex; flex-direction: column; page-break-after: always; overflow: hidden; }
.pg .hd { font-family: 'Noto Sans CJK JP', sans-serif; font-size: 9.5pt; color: #222; border-bottom: .6pt solid #555; padding-bottom: 1mm; margin-bottom: 7mm; }
.pg .ct { flex: 1; overflow: hidden; }
.pg .ft { position: relative; height: 12mm; font-size: 9.5pt; }
.pg .ft .cont { position: absolute; right: 0; top: 0; font-family: 'Noto Sans CJK JP', sans-serif; }
.pg .ft .no { position: absolute; left: 0; right: 0; bottom: 0; text-align: center; font-family: 'Noto Sans CJK JP', sans-serif; }
.pg.blank .ct { display: flex; justify-content: center; } .pg.blank .bt { font-family: 'Noto Sans CJK JP', sans-serif; font-size: 11pt; margin-top: 2mm; letter-spacing: .2em; }
.pg.blank .ft .cont { left: 0; text-align: center; }
.katex { font-size: 1.08em; }
.bx { display: inline-block; border: 1px solid #111; min-width: 1.4em; height: 1.4em; line-height: 1.32em; text-align: center; font-family: 'Noto Sans CJK JP', sans-serif; font-size: 0.82em; margin: 0 1px; vertical-align: -0.3em; padding: 0 1px; text-indent: 0; }
.katex .fbox { border-color: #111 !important; padding: 0 .14em !important; } .katex .bxi { font-family: 'Noto Sans CJK JP', sans-serif; font-size: .8em; font-style: normal; display: inline-block; min-width: 1.15em; text-align: center; }
.ph { display: flex; align-items: center; gap: 4mm; margin-bottom: 6mm; }
.ph .n { font-family: 'Noto Sans CJK JP', sans-serif; font-weight: 700; font-size: 15pt; border: 1.6pt solid #111; padding: 0 3.5mm; line-height: 1.6; }
.ph .r { font-family: 'Noto Sans CJK JP', sans-serif; font-size: 10.5pt; }
p { margin: 0 0 5mm; text-align: left; line-break: strict; } p.sub { margin-top: 2mm; } p.q { padding-left: 1.9em; text-indent: -1.9em; }
.disp { margin: 1mm 0 2mm; text-indent: 0; }
.choices { border: 1px solid #111; padding: 2.5mm 6mm; margin: 0 0 6mm 1.9em; line-height: 2.25; }
.grp-h { margin: 0 0 1.5mm 1.9em; font-size: 10.5pt; }
.talk { margin: 0 0 6mm 1.9em; }
.tl { display: flex; margin-bottom: 1.5mm; } .tl .who { flex: 0 0 3.2em; font-family: 'Noto Sans CJK JP', sans-serif; font-weight: 500; } .tl .say { flex: 1; padding-left: .55em; text-indent: -.55em; }
.frame { border: 1px solid #111; padding: 3mm 6mm; margin: 0 1.9em 6mm; }
.fig { text-align: center; margin: 0 0 6mm; } .fig svg { overflow: visible; }
.fig line, .fig circle { stroke: #111; stroke-width: 1.1; fill: none; } .fig .dash line { stroke-dasharray: 4 3; } .fig circle.dt { fill: #111; stroke: none; }
.fig line.grid { stroke: #bbb; stroke-width: .5; } .fig .lb { font-family: 'Noto Serif CJK JP', serif; font-size: 13px; } .fig .tk { font-size: 10px; font-family: 'Noto Serif CJK JP', serif; }
.cap { font-size: 10pt; margin-top: 1mm; }
table.dt { border-collapse: collapse; margin: 0 auto 6mm; font-size: 10.5pt; line-height: 1.6; }
table.dt th, table.dt td { border: 1px solid #111; padding: .8mm 3.2mm; text-align: center; } table.dt th { font-weight: normal; background: #f0f0f0; }
.cover { text-align: center; }
.cover .t0 { font-size: 13pt; margin-top: 16mm; } .cover h1 { font-size: 32pt; letter-spacing: .25em; margin: 6mm 0 4mm; }
.cover .tag { display: inline-block; border: 2px solid #111; padding: 1.5mm 8mm; font-size: 13pt; margin: 4mm 0 2mm; font-family: 'Noto Sans CJK JP', sans-serif; font-weight: 700; }
.cover .note { text-align: left; border: 1px solid #111; padding: 4mm 7mm; margin: 10mm 0 0; font-size: 10pt; line-height: 1.85; }
.cover .note h3 { text-align: center; margin: 0 0 2mm; letter-spacing: .5em; font-size: 12pt; }
.cover .note ol { margin: 0; padding-left: 1.4em; } .cover .note li { margin-bottom: 1.2mm; }
.cover .ex { border: 1px dashed #555; padding: 2mm 4mm; margin: 2mm 0; }
.nt table { border-collapse: collapse; margin: 0 auto; font-size: 8.6pt; line-height: 1.3; }
.nt td, .nt th { border: 1px solid #555; padding: .5mm 1.5mm; text-align: center; } .nt th { background: #eee; }
.ans table { border-collapse: collapse; width: 100%; font-size: 10.5pt; line-height: 1.5; margin-bottom: 4mm; }
.ans td, .ans th { border: 1px solid #111; padding: 1mm 2mm; text-align: center; } .ans th { background: #eee; }
.ans h2 { font-family: 'Noto Sans CJK JP', sans-serif; font-size: 13pt; margin: 3mm 0 2mm; }
.ans .tot { text-align: right; font-size: 10pt; margin: -2mm 0 4mm; }
</style></head><body>`;

function normalTable() {
  const phi = z => { let s = 0, n = 2000; for (let i = 0; i < n; i++) { const t = z * (i + .5) / n; s += Math.exp(-t * t / 2); } return s * z / n / Math.sqrt(2 * Math.PI); };
  let h = `<div class="nt"><p style="text-align:center;font-family:'Noto Sans CJK JP',sans-serif;font-weight:700;margin:0 0 1mm;letter-spacing:.4em">正規分布表</p>
  <p style="text-align:center;font-size:10pt;margin:0 0 3mm">標準正規分布に従う確率変数 $Z$ について，$p(z_0)=P(0\\leqq Z\\leqq z_0)$ の値をまとめたものである。</p><table><tr><th>$z_0$</th>`;
  for (let j = 0; j < 10; j++) h += `<th>0.0${j}</th>`;
  h += '</tr>';
  for (let i = 0; i < 31; i++) { h += `<tr><th>${(i / 10).toFixed(1)}</th>`; for (let j = 0; j < 10; j++) h += `<td>${phi(i / 10 + j / 100).toFixed(4).slice(1)}</td>`; h += '</tr>'; }
  return h.replace(/\$([^$]+)\$/g, (_, x) => tex(x, false)) + '</table></div>';
}

function problemHTML(ex) {
  const pages = [];
  pages.push({ cover: true, html: `<div class="cover"><div class="t0">2027年度 大学入学共通テスト 対策</div><h1>${ex.subj.replace(/，/g, '・')}</h1>
  <div class="tag">オリジナル予想問題</div><div>（試験時間 ${ex.time}分　100点満点）</div>
  <div class="note"><h3>注意事項</h3><ol>
  <li>${ex.note}</li>
  <li>問題の文中の ${box('ア')}，${box('イ')}${box('ウ')} などには，符号（－）または数字（0〜9）が入ります。ア，イ，ウ，…の一つ一つは，これらのいずれか一つに対応します。それらを解答用紙のア，イ，ウ，…で示された解答欄にマークしてください。
  <div class="ex">例　${box('ア')}${box('イ')}${box('ウ')} に －83 と答えたいときは，ア に －，イ に 8，ウ に 3 をマークします。</div></li>
  <li>分数形で解答する場合，分数の符号は分子につけ，分母につけてはいけません。また，それ以上約分できない形で答えてください。</li>
  <li>根号を含む形で解答する場合，根号の中に現れる自然数が最小となる形で答えてください。</li>
  <li>小数の形で解答する場合，指定された桁数の一つ下の桁を四捨五入して答えてください。また，必要に応じて，指定された桁まで⓪にマークしてください。</li>
  <li>解答群から選ぶ問題では，⓪，①，②，…のうちから当てはまるものを選んでください。</li>
  <li>問題冊子の余白等は適宜利用してよいが，どのページも切り離してはいけません。</li>
  <li>この問題は本番の形式を想定して作成したオリジナル問題であり，実際の出題とは関係ありません。</li></ol></div></div>` });
  pages.push({ blank: true });
  for (const p of ex.problems) {
    const parts = p.body.split(/\n---\n/);
    parts.forEach((part, i) => {
      const hd = i === 0 ? `<div class="ph"><span class="n">第${p.no}問</span><span class="r">（${p.req ? '必答問題' : '選択問題'}）（配点 ${p.pts}）</span></div>` : '';
      pages.push({ html: hd + block(part), cont: i < parts.length - 1 ? `（第${p.no}問は次ページに続く。）` : '' });
    });
    pages.push({ blank: true });
  }
  pages.pop();
  if (ex === C.IIBC) pages.push({ html: normalTable() });
  let h = head(ex.file + '_問題');
  pages.forEach((pg, i) => {
    const last = i === pages.length - 1;
    if (pg.cover) { h += `<div class="pg"><div class="ct">${pg.html}</div></div>`; return; }
    if (pg.blank) { h += `<div class="pg blank"><div class="hd">${ex.subj}</div><div class="ct"><div class="bt">（下書き用紙）</div></div><div class="ft">${!last ? `<span class="cont">${ex.subj}の試験問題は次に続く。</span>` : ''}<span class="no">— ${i} —</span></div></div>`; return; }
    h += `<div class="pg"><div class="hd">${ex.subj}</div><div class="ct">${pg.html}</div><div class="ft"><span class="cont">${pg.cont || ''}</span><span class="no">— ${i} —</span></div></div>`;
  });
  return h + '</body></html>';
}

function answerHTML(ex) {
  const blk = KEYS.split('@' + ex.id)[1].split('@')[0];
  let h = head(ex.file + '_解答') + `<div class="pg"><div class="ct ans"><h1 style="font-size:16pt;text-align:center;margin:0 0 1mm">${ex.subj.replace(/，/g, '・')}　オリジナル予想問題　正解と配点</h1>
  <p style="text-align:center;font-size:10pt;margin-bottom:3mm">${ex.note}（−は負の符号。「順不同」は解答の順序を問わない。）</p>`;
  let rowsOnPage = 4;
  for (const sec of blk.split(/\n(?=\[\d\])/).filter(s => /^\[\d\]/.test(s.trim()))) {
    const no = sec.trim().match(/^\[(\d)\]/)[1];
    const rows = sec.trim().split('\n').slice(1).filter(Boolean).map(l => l.trim().split(/\s+/));
    if (rowsOnPage + rows.length + 3 > 27) { h += '</div></div><div class="pg"><div class="ct ans">'; rowsOnPage = 0; }
    rowsOnPage += rows.length + 3;
    const tot = rows.reduce((a, r) => a + +r[2], 0);
    const p = ex.problems.find(q => q.no == no);
    h += `<h2>第${no}問（${p.req ? '必答' : '選択'}）</h2><table><tr><th style="width:38%">解答記号</th><th style="width:38%">正解</th><th>配点</th></tr>`;
    for (const [b, a, pt, f] of rows) h += `<tr><td>${[...b].map(box).join('')}</td><td>${[...a].map(c => c === '-' ? '−' : c).join(' ')}${f === 'u' ? '（順不同）' : ''}</td><td>${pt}</td></tr>`;
    h += `</table><div class="tot">第${no}問 計 ${tot}点</div>`;
  }
  return h + '</div></div></body></html>';
}

fs.mkdirSync(__dirname + '/out', { recursive: true });
for (const ex of [C.IA, C.IIBC]) {
  fs.writeFileSync(`${__dirname}/out/${ex.file}_問題.html`, problemHTML(ex));
  fs.writeFileSync(`${__dirname}/out/${ex.file}_解答.html`, answerHTML(ex));
}
console.log('ok');
