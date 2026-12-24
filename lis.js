'use strict';
/* 英語リスニングの音声プレーヤー
 * 音声（mp3）は端末で読み込んだものを IndexedDB から再生する。頭出し位置は data/lis_ans.js の t（[最初の解答番号, 秒]） */
(function () {
  const el = id => document.getElementById(id);
  const au = new Audio(); au.preload = 'auto';
  let id = null, url = null, segs = [], idx = 0, stopAt = Infinity, fromModal = false, token = 0, seeking = false;

  const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const oneByOne = () => segs.length > 0 && el('lis-mode').value === 'one';
  const segAt = n => { let k = -1; segs.forEach((s, i) => { if (s.a <= n) k = i; }); return Math.max(0, k); };

  function buildSegs(info) {
    const t = (mcData('lis').t || {})[info.akey] || [], rows = mcRows(info) || [], last = rows.length ? rows[rows.length - 1][0] : 0;
    return t.map(([a, s], i) => { const z = t[i + 1] ? t[i + 1][0] - 1 : last; return { a, z, s, e: t[i + 1] ? t[i + 1][1] : Infinity, name: z > a ? `問${a}〜${z}` : `問${a}` }; });
  }
  async function getData(info) {
    const v = await DB.get('pdf', `${info.id}_音声`).catch(() => null);
    if (v) return v;
    try { // 非公開で使う場合の pdf/ フォルダ
      const r = await fetch('pdf/' + encodeURIComponent(info.fileName('音声')));
      if (r.ok && (r.headers.get('content-type') || '').includes('audio')) return r.arrayBuffer();
    } catch {}
    return null;
  }
  // 音声を用意する。あれば true
  async function prepare(info) {
    if (id === info.id && url) return true;
    const my = ++token; const data = await getData(info);
    if (my !== token) return false;
    au.pause(); if (url) URL.revokeObjectURL(url);
    url = null; id = info.id; segs = buildSegs(info); idx = 0; stopAt = Infinity;
    if (!data) { au.removeAttribute('src'); return false; }
    url = URL.createObjectURL(new Blob([data], { type: 'audio/mpeg' }));
    au.src = url; au.load(); au.defaultPlaybackRate = au.playbackRate = +el('lis-rate').value;
    return true;
  }
  async function open(info) {
    const bar = el('lis-bar'); bar.classList.toggle('hidden', info.sub !== 'lis'); if (info.sub !== 'lis') return;
    const ok = await prepare(info); if (S.examId !== info.id) return;
    bar.classList.toggle('empty', !ok); el('lis-msg').classList.toggle('hidden', ok);
    el('lis-msg').textContent = `「PDFを読み込む」から ${info.fileName('音声')} を選ぶと、ここで音声を再生できます。`;
    el('lis-q').innerHTML = segs.map((s, i) => `<option value="${i}">${s.name}</option>`).join('');
    for (const k of ['lis-q', 'lis-prev', 'lis-next', 'lis-mode']) el(k).classList.toggle('hidden', !segs.length);
    paint();
  }
  function close() { token++; au.pause(); el('lis-bar').classList.add('hidden'); if (url) URL.revokeObjectURL(url); url = null; id = null; au.removeAttribute('src'); }

  function seek(t) { // 読み込み直後はまだ位置を動かせないことがあるので、準備できてから動かす
    if (au.readyState >= 1) au.currentTime = t; else au.addEventListener('loadedmetadata', () => { au.currentTime = t; }, { once: true });
  }
  function start() { au.play().catch(e => { if (e.name !== 'AbortError') toast('もう一度「再生」を押してください'); }); }
  function playSeg(i, single) { idx = i; el('lis-q').value = i; seek(segs[i].s); stopAt = single ? segs[i].e : Infinity; start(); }
  function select(i) { // 前後の問題へ。再生中ならそのまま続ける
    if (!segs[i]) return; idx = i; el('lis-q').value = i;
    if (!au.paused) playSeg(i, oneByOne()); else { seek(segs[i].s); stopAt = Infinity; paint(); }
  }
  function togglePlay() {
    fromModal = false;
    if (!au.paused) { au.pause(); return; }
    const t = au.currentTime;
    if (oneByOne()) { const s = segs[idx]; if (t < s.s - 1 || t >= s.e - .6) return playSeg(idx, true); stopAt = s.e; } else stopAt = Infinity;
    start();
  }
  // 解説画面から、その問題だけ再生／停止
  function toggleFrom(info, n) {
    if (id !== info.id || !url) return;
    const i = segs.length ? segAt(n) : -1;
    if (!au.paused && (i < 0 || i === idx)) { au.pause(); return; }
    fromModal = true; if (i < 0) { stopAt = Infinity; start(); } else playSeg(i, true);
  }
  function paint() {
    el('lis-play').textContent = au.paused ? '▶ 再生' : '❚❚ 停止';
    const d = au.duration || 0; el('lis-time').textContent = d ? `${mmss(au.currentTime)} / ${mmss(d)}` : '';
    if (!seeking) { el('lis-seek').max = d || 1; el('lis-seek').value = au.currentTime; }
    document.querySelectorAll('.lis-x').forEach(b => { const on = !au.paused && (!segs.length || segAt(+b.dataset.n) === idx); b.classList.toggle('on', on); b.textContent = on ? '❚❚ 音声を止める' : '♪ この問題の音声'; });
  }
  au.addEventListener('timeupdate', () => {
    if (!au.paused && au.currentTime >= stopAt - .3) { au.pause(); stopAt = Infinity; }
    else if (!au.paused && segs.length && stopAt === Infinity) { // 通し再生では、いまの問題を追いかけて表示
      let k = 0; segs.forEach((s, i) => { if (s.s <= au.currentTime + .1) k = i; }); if (k !== idx) { idx = k; el('lis-q').value = k; }
    }
    paint();
  });
  ['play', 'pause', 'loadedmetadata', 'seeked'].forEach(e => au.addEventListener(e, paint));
  au.addEventListener('error', () => { if (url) toast('音声を再生できませんでした。もう一度読み込んでください'); });

  el('lis-play').onclick = togglePlay;
  el('lis-prev').onclick = () => select(idx - 1);
  el('lis-next').onclick = () => select(idx + 1);
  el('lis-q').onchange = e => select(+e.target.value);
  el('lis-back').onclick = () => { au.currentTime = Math.max(0, au.currentTime - 5); };
  el('lis-rate').onchange = e => { au.defaultPlaybackRate = au.playbackRate = +e.target.value; };
  el('lis-mode').onchange = () => { stopAt = oneByOne() && !au.paused ? segs[idx].e : Infinity; };
  el('lis-seek').oninput = e => { seeking = true; stopAt = Infinity; el('lis-time').textContent = `${mmss(+e.target.value)} / ${mmss(au.duration || 0)}`; };
  el('lis-seek').onchange = e => { au.currentTime = +e.target.value; seeking = false; let k = 0; segs.forEach((s, i) => { if (s.s <= au.currentTime + .1) k = i; }); idx = k; el('lis-q').value = k; if (oneByOne()) stopAt = segs[idx].e; };

  window.Lis = {
    open, close, prepare, toggleFrom,
    focus: n => { if (url && au.paused && oneByOne()) { const i = segAt(n); if (i !== idx) select(i); } }, // マークする欄に合わせて頭出し
    modalClosed: () => { if (fromModal) { fromModal = false; au.pause(); } },
  };
})();
