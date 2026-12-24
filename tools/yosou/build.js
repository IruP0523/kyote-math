// 予想問題の問題PDF・解答PDF用HTMLを生成（KaTeXでサーバーサイド描画）
const fs = require('fs'), katex = require('katex');
const C = require('./content.js');
const KEYS = fs.readFileSync(__dirname + '/keys.txt', 'utf8');
const css = fs.readFileSync(__dirname + '/node_modules/katex/dist/katex.min.css', 'utf8')
  .replace(/url\(fonts\//g, 'url(file://' + __dirname + '/node_modules/katex/dist/fonts/');

const box = ch => `<span class="bx">${ch}</span>`;
function tex(src, display) {
  // 数式内の [アイ] → 枠
  const t = src.replace(/\[([ア-ン]+)\]/g, (_, s) => [...s].map(ch => `\\kern1pt\\fbox{\\htmlClass{bxi}{${ch}}}\\kern1pt`).join(''));
  return katex.renderToString(t, { displayMode: display, trust: true, strict: false, throwOnError: true });
}
function inline(s) {
  let out = '';
  const re = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g; let i = 0, m;
  while ((m = re.exec(s))) {
    out += plain(s.slice(i, m.index));
    out += m[1] ? `<div class="disp">${tex(m[1], true)}</div>` : tex(m[2], false);
    i = re.lastIndex;
  }
  return out + plain(s.slice(i));
}
const plain = s => s.replace(/\[([ア-ン]+)\]/g, (_, x) => [...x].map(box).join(''));
function body(src) {
  const html = [];
  const paras = src.trim().split(/\n\s*\n/).flatMap(p => p.split(/\n(?=\[[ア-ン]+\] の解答群)/)).flatMap(p => { const m = p.match(/^(\[[ア-ン]+\] の解答群)\n([\s\S]+)$/); return m ? [m[1], m[2]] : [p]; });
  for (const p of paras) {
    const t = p.trim();
    if (t.startsWith('<table')) { html.push(t.replace(/\$([^$]+)\$/g, (_, x) => tex(x, false))); continue; }
    const lines = t.split('\n');
    if (lines.every(l => l.startsWith('>'))) {
      html.push(`<div class="choices">${lines.map(l => `<div>${inline(l.slice(1).trim())}</div>`).join('')}</div>`); continue;
    }
    if (/^\[[ア-ン]+\] の解答群$/.test(t)) { html.push(`<div class="grp-h">${inline(t)}</div>`); continue; }
    const cls = /^〔\d〕/.test(t) ? 'p sub' : /^\(\d\)/.test(t) ? 'p q' : 'p';
    html.push(`<p class="${cls}">${inline(t.replace(/^(〔\d〕)/, '<b>$1</b>'))}</p>`);
  }
  return html.join('\n');
}
const head = title => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title><style>${css}
@page { size: A4; margin: 18mm 18mm 16mm; }
body { font-family: 'Noto Serif CJK JP', serif; font-size: 11.2pt; line-height: 1.95; color: #111; }
.katex { font-size: 1.08em; }
.bx, .katex .bx { display: inline-block; border: 1px solid #111; min-width: 1.35em; height: 1.35em; line-height: 1.3em; text-align: center;
  font-family: 'Noto Sans CJK JP', sans-serif; font-size: 0.85em; margin: 0 1px; vertical-align: -0.25em; padding: 0 1px; box-sizing: border-box; }
.katex .fbox { border-color: #111 !important; padding: 0 .12em !important; } .katex .bxi { font-family: 'Noto Sans CJK JP', sans-serif; font-size: .8em; font-style: normal; display:inline-block; min-width:1.1em; text-align:center }
.cover { page-break-after: always; text-align: center; padding-top: 28mm; }
.cover h1 { font-size: 30pt; letter-spacing: .3em; margin: 0 0 4mm; }
.cover .sub { font-size: 13pt; } .cover .tag { display:inline-block; border:2px solid #111; padding: 2mm 8mm; font-size: 14pt; margin: 8mm 0; font-family:'Noto Sans CJK JP',sans-serif; font-weight:700 }
.cover .note { text-align: left; border: 1px solid #111; padding: 5mm 8mm; margin: 12mm 4mm 0; font-size: 10.5pt; line-height: 1.9; }
.cover .note h3 { text-align: center; margin: 0 0 3mm; letter-spacing: .5em; }
.cover .sample { margin-top: 3mm }
.prob { page-break-before: always; }
.prob:first-of-type { page-break-before: auto; }
.ph { display: flex; align-items: baseline; gap: 4mm; border-bottom: 2px solid #111; padding-bottom: 1.5mm; margin-bottom: 4mm; }
.ph .n { font-family: 'Noto Sans CJK JP', sans-serif; font-weight: 700; font-size: 15pt; background: #111; color: #fff; padding: 0 3mm; }
.ph .r { font-family: 'Noto Sans CJK JP', sans-serif; font-size: 10.5pt; }
p { margin: 0 0 3.2mm; text-align: left; line-break: strict; } p.sub { margin-top: 5mm; } p.q { padding-left: 1.6em; text-indent: -1.6em; }
.disp { margin: 1mm 0 3mm; }
.choices { border: 1px solid #111; padding: 2mm 5mm; margin: 0 0 4mm 1.6em; line-height: 2.1; }
.grp-h { margin: 3mm 0 1mm 1.6em; font-size: 10.5pt; font-family: 'Noto Sans CJK JP', sans-serif; }
table.dt { border-collapse: collapse; margin: 2mm auto 5mm; font-size: 10.5pt; }
table.dt th, table.dt td { border: 1px solid #111; padding: 1mm 3.2mm; text-align: center; } table.dt th { background: #eee; font-weight: normal }
.foot { position: running(f); }
.nt { page-break-before: always; } .nt table { border-collapse: collapse; margin: 0 auto; font-size: 9pt; line-height: 1.3; }
.nt td, .nt th { border: 1px solid #555; padding: .6mm 1.6mm; text-align: center; } .nt th { background: #eee; }
.ans table { border-collapse: collapse; width: 100%; font-size: 10.5pt; line-height: 1.5; margin-bottom: 6mm; }
.ans td, .ans th { border: 1px solid #111; padding: 1mm 2mm; text-align: center; } .ans th { background: #eee; }
.ans h2 { font-family: 'Noto Sans CJK JP', sans-serif; font-size: 14pt; margin: 4mm 0 2mm; }
.ans .tot { text-align: right; font-size: 10pt; margin: -4mm 0 6mm; }
</style></head><body>`;

function normalTable() {
  const phi = z => { // ∫0^z 標準正規密度（数値積分）
    let s = 0, n = 2000; for (let i = 0; i < n; i++) { const t = z * (i + .5) / n; s += Math.exp(-t * t / 2); } return s * z / n / Math.sqrt(2 * Math.PI);
  };
  let h = `<div class="nt"><p style="text-align:center;font-family:'Noto Sans CJK JP',sans-serif;font-weight:700">正 規 分 布 表</p>
  <p style="text-align:center;font-size:10pt">標準正規分布に従う確率変数 $Z$ について，$p(z_0)=P(0\\leqq Z\\leqq z_0)$ の値をまとめたものである。</p><table><tr><th>$z_0$</th>`;
  for (let j = 0; j < 10; j++) h += `<th>0.0${j}</th>`;
  h += '</tr>';
  for (let i = 0; i < 31; i++) {
    h += `<tr><th>${(i / 10).toFixed(1)}</th>`;
    for (let j = 0; j < 10; j++) h += `<td>${phi(i / 10 + j / 100).toFixed(4).slice(1)}</td>`;
    h += '</tr>';
  }
  return h.replace(/\$([^$]+)\$/g, (_, x) => tex(x, false)) + '</table></div>';
}

function problemHTML(ex) {
  let h = head(ex.file + '_問題');
  h += `<div class="cover"><div class="sub">2027年度 大学入学共通テスト 対策</div><h1>${ex.subj.replace(/，/g, '・')}</h1>
  <div class="tag">オリジナル予想問題</div><div class="sub">（試験時間 ${ex.time}分　100点満点）</div>
  <div class="note"><h3>注意事項</h3>
  1. ${ex.note}<br>
  2. 問題の文中の ${box('ア')}，${box('イ')}${box('ウ')} などには，符号（－），数字（0〜9）が入ります。ア，イ，ウ，…の一つ一つは，これらのいずれか一つに対応します。<br>
  <span class="sample">　例：${box('ア')}${box('イ')} に －8 と答えるときは，ア に －，イ に 8 をマークします。</span><br>
  3. 分数形で解答する場合，分数の符号は分子につけ，既約分数で答えてください。<br>
  4. 根号を含む形で解答する場合，根号の中の自然数が最小となる形で答えてください。<br>
  5. 小数の形で解答する場合，指定された桁数の一つ下の桁を四捨五入して答えてください。<br>
  6. 解答群から選ぶ問題では，⓪，①，②，…のうちから一つ選んでください。<br>
  7. この問題は本番の形式を想定して作成したオリジナル問題であり，実際の出題とは関係ありません。</div></div>`;
  for (const p of ex.problems) {
    h += `<section class="prob"><div class="ph"><span class="n">第${p.no}問</span><span class="r">（${p.req ? '必答問題' : '選択問題'}）（配点 ${p.pts}）</span></div>${body(p.body)}</section>`;
  }
  if (ex === C.IIBC) h += normalTable();
  return h + '</body></html>';
}

function answerHTML(ex) {
  const blk = KEYS.split('@' + ex.id)[1].split('@')[0];
  let h = head(ex.file + '_解答') + `<div class="ans"><h1 style="font-size:17pt;text-align:center;margin:0 0 2mm">${ex.subj.replace(/，/g, '・')}　オリジナル予想問題　正解と配点</h1>
  <p style="text-align:center;font-size:10pt">${ex.note}（−は負の符号）</p>`;
  for (const sec of blk.split(/\n(?=\[\d\])/).filter(s => /^\[\d\]/.test(s.trim()))) {
    const no = sec.trim().match(/^\[(\d)\]/)[1];
    const rows = sec.trim().split('\n').slice(1).filter(Boolean).map(l => l.trim().split(/\s+/));
    const tot = rows.reduce((a, r) => a + +r[2], 0);
    const p = ex.problems.find(q => q.no == no);
    h += `<h2>第${no}問（${p.req ? '必答' : '選択'}）</h2><table><tr><th style="width:38%">解答記号</th><th style="width:38%">正解</th><th>配点</th></tr>`;
    for (const [b, a, pt] of rows) h += `<tr><td>${[...b].map(box).join('')}</td><td>${[...a].map(c => c === '-' ? '−' : c).join(' ')}</td><td>${pt}</td></tr>`;
    h += `</table><div class="tot">第${no}問 計 ${tot}点</div>`;
  }
  return h + '</div></body></html>';
}

fs.mkdirSync(__dirname + '/out', { recursive: true });
for (const ex of [C.IA, C.IIBC]) {
  fs.writeFileSync(`${__dirname}/out/${ex.file}_問題.html`, problemHTML(ex));
  fs.writeFileSync(`${__dirname}/out/${ex.file}_解答.html`, answerHTML(ex));
}
console.log('ok');
