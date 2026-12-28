'use strict';
/* 端末間の同期（GitHub の非公開 Gist に保存）
 * - 同期するもの：記録・マーク・タイマー・メモ・解答キーの編集・PDFへの書き込み
 * - 同期しないもの：PDF本体（端末ごとに読み込む）、表示位置などの端末ごとの設定
 * - トークン（gist 権限だけのもの）を各端末で1回入れると、同じ Gist を自動で見つけて同期する
 * 方式：取ってくる → 手元とまとめる（新しい方を採用、記録は足し合わせ） → まとめた結果を送る */
(function () {
  const API = 'https://api.github.com';
  const DESC = 'kyote-taisaku-sync（共テ対策アプリの同期データ）';
  const F_MAIN = 'kyote-sync.json', F_INK = 'kyote-ink.json';
  const LOCAL_ONLY = k => k.startsWith('sync:') || k.startsWith('hist:') || k === 'histdel'
    || k === 'zoom' || k === 'curSubj' || k === 'seedVer' || k === 'seed:v1' || k.startsWith('scroll:');

  const raw = k => localStorage.getItem('kt:' + k);
  const jget = (k, d) => { try { const v = raw(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const jset = (k, v) => localStorage.setItem('kt:' + k, JSON.stringify(v)); // KV.set と違い更新時刻を付けない
  const token = () => raw('sync:token') ? JSON.parse(raw('sync:token')) : null;

  async function gh(path, opt = {}) {
    const r = await fetch(API + path, { ...opt, cache: 'no-store', headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } });
    if (r.status === 401) throw new Error('トークンが正しくないか、期限切れです');
    if (r.status === 403 || r.status === 404) throw new Error('トークンに gist の権限がないか、同期データが見つかりません');
    if (!r.ok) throw new Error('GitHub との通信に失敗しました（' + r.status + '）');
    return r.json();
  }
  async function findGist() {
    for (let page = 1; page <= 10; page++) {
      const list = await gh(`/gists?per_page=100&page=${page}`);
      const g = list.find(x => x.description === DESC && x.files[F_MAIN]);
      if (g) return g.id;
      if (list.length < 100) break;
    }
    return null;
  }
  async function readFile(g, name) {
    const f = g.files[name]; if (!f) return null;
    let text = f.content;
    if (f.truncated) { const r = await fetch(f.raw_url, { cache: 'no-store' }); text = await r.text(); }
    try { return JSON.parse(text); } catch { return null; }
  }

  // 手元の状態を、送る形にまとめる
  async function localState() {
    const mt = jget('sync:mt', {});
    const kv = {};
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('kt:')) continue; const k = key.slice(3);
      if (LOCAL_ONLY(k)) continue;
      kv[k] = { v: localStorage.getItem(key), t: mt[k] || 0 };
    }
    for (const [k, t] of Object.entries(mt)) if (!LOCAL_ONLY(k) && !(k in kv)) kv[k] = { v: null, t }; // 消したもの
    const hist = {};
    for (const key of Object.keys(localStorage)) if (key.startsWith('kt:hist:')) hist[key.slice(8)] = jget(key.slice(3), []);
    const inkmt = jget('sync:inkmt', {});
    const ink = {};
    for (const [k, v] of await DB.entries('ink')) ink[k] = { v, t: inkmt[k] || 0 };
    return { kv, hist, histdel: jget('histdel', []), ink };
  }

  // 取ってきたデータを手元にまとめる。変わったものがあれば true
  async function mergeIn(main, inkData, keep) {
    let changed = false;
    const mt = jget('sync:mt', {});
    for (const [k, r] of Object.entries(main?.kv || {})) {
      if (LOCAL_ONLY(k)) continue;
      const lt = mt[k] ?? (raw(k) != null ? 0 : -1);
      if (r.t > lt) {
        if (r.v == null) localStorage.removeItem('kt:' + k); else localStorage.setItem('kt:' + k, r.v);
        mt[k] = r.t; changed = true;
      }
    }
    jset('sync:mt', mt);
    // 削除した記録は両方の端末で消す
    const del = new Set([...jget('histdel', []), ...(main?.histdel || [])]);
    if (del.size !== jget('histdel', []).length) jset('histdel', [...del]);
    // 記録は足し合わせ（同じ日時の記録はメモを後から直した方を採用）
    const ids = new Set([...Object.keys(main?.hist || {}), ...Object.keys(localStorage).filter(k => k.startsWith('kt:hist:')).map(k => k.slice(8))]);
    for (const id of ids) {
      const mine = jget('hist:' + id, []), theirs = (main?.hist || {})[id] || [];
      const by = new Map();
      for (const r of mine) by.set(r.date, r);
      for (const r of theirs) { const m = by.get(r.date); if (!m || (r.mt || 0) > (m.mt || 0)) by.set(r.date, r); }
      const out = [...by.values()].filter(r => !del.has(`${id}@${r.date}`)).sort((a, b) => a.date - b.date);
      if (JSON.stringify(out) !== JSON.stringify(mine)) {
        changed = true;
        if (out.length) jset('hist:' + id, out); else localStorage.removeItem('kt:hist:' + id);
      }
    }
    // 書き込み
    const inkmt = jget('sync:inkmt', {});
    const local = new Set(await DB.keys('ink'));
    for (const [k, r] of Object.entries(inkData?.ink || {})) {
      const lt = inkmt[k] ?? (local.has(k) ? 0 : -1);
      if (r.t > lt) {
        if (S.examId && k.startsWith(`${S.examId}_`)) { keep[k] = r; continue; } // いま開いている回は上書きしない
        await DB.put('ink', k, r.v); inkmt[k] = r.t; delete inkCache[k]; changed = true;
      }
    }
    jset('sync:inkmt', inkmt);
    return changed;
  }

  let running = null, again = false, timerId = null;
  async function run({ quiet = true } = {}) {
    if (!token()) return;
    if (running) { again = true; return running; }
    running = (async () => {
      setStatus('同期しています…');
      try {
        let id = jget('sync:gist', null);
        let g = null;
        if (id) { try { g = await gh('/gists/' + id); } catch { id = null; } }
        if (!id) { id = await findGist(); if (id) g = await gh('/gists/' + id); }
        let changed = false;
        const keep = {}; // 手元で取り込まなかった、より新しい書き込み（送るときに残す）
        if (g) changed = await mergeIn(await readFile(g, F_MAIN), await readFile(g, F_INK), keep);
        const st = await localState(); Object.assign(st.ink, keep);
        const files = {
          [F_MAIN]: { content: JSON.stringify({ v: 1, kv: st.kv, hist: st.hist, histdel: st.histdel }) },
          [F_INK]: { content: JSON.stringify({ v: 1, ink: st.ink }) },
        };
        if (g) await gh('/gists/' + id, { method: 'PATCH', body: JSON.stringify({ files }) });
        else id = (await gh('/gists', { method: 'POST', body: JSON.stringify({ description: DESC, public: false, files }) })).id;
        jset('sync:gist', id); jset('sync:last', Date.now()); jset('sync:err', null); jset('sync:errShown', null);
        if (changed) refreshScreens();
        if (!quiet) toast(changed ? '同期しました（ほかの端末の変更を取り込みました）' : '同期しました');
      } catch (e) {
        jset('sync:err', String(e.message || e));
        const msg = String(e.message || e);
        if (!quiet || jget('sync:errShown', null) !== msg) { toast('同期できませんでした：' + msg); jset('sync:errShown', msg); }
      } finally {
        running = null; renderBox();
        if (again) { again = false; run(); }
      }
    })();
    return running;
  }
  function soon() { if (!token()) return; clearTimeout(timerId); timerId = setTimeout(() => run(), 1500); }
  function refreshScreens() {
    if ($('#home').classList.contains('active')) renderHome();
    if ($('#records').classList.contains('active')) renderRecords();
  }

  /* ---- 画面（「記録」画面の下） ---- */
  function setStatus(t) { const el = $('#sync-status'); if (el) el.textContent = t; }
  function renderBox() {
    const box = $('#sync-box'); if (!box) return;
    if (!token()) {
      box.innerHTML = `<h3>端末間の同期</h3>
        <p class="muted">iPad・パソコンなど複数の端末で、記録・マーク・書き込みをそろえられます（PDF本体は各端末で読み込みます）。データはあなたのGitHubアカウントの非公開Gistに保存されます。</p>
        <ol class="muted sync-steps">
          <li><a href="https://github.com/settings/tokens/new?scopes=gist&description=kyote-taisaku-sync" target="_blank" rel="noopener">GitHubのトークン作成ページ</a>を開く（「gist」だけにチェックが入っています）</li>
          <li>Expiration（有効期限）を選んで「Generate token」→ 表示された <code>ghp_</code> で始まる文字列をコピー</li>
          <li>下に貼り付けて「同期をはじめる」。ほかの端末でも同じトークンを入れると、同じデータにつながります</li>
        </ol>
        <div class="sync-row"><input id="sync-token" type="password" autocomplete="off" placeholder="ghp_… を貼り付け"><button class="btn primary small" id="sync-start">同期をはじめる</button></div>`;
      $('#sync-start').onclick = async () => {
        const t = $('#sync-token').value.trim(); if (!t) { toast('トークンを貼り付けてください'); return; }
        jset('sync:token', t); jset('sync:gist', null);
        await run({ quiet: false });
        if (jget('sync:err', null)) { localStorage.removeItem('kt:sync:token'); renderBox(); }
      };
      return;
    }
    const last = jget('sync:last', null), err = jget('sync:err', null);
    box.innerHTML = `<h3>端末間の同期 <span class="tag key">オン</span></h3>
      <p class="muted" id="sync-status">${err ? '前回の同期に失敗：' + err.replace(/</g, '&lt;') : last ? '最終同期 ' + fmtDate(last) : 'まだ同期していません'}</p>
      <p class="muted">採点・メモ・書き込みのあとや、アプリを開いたときに自動で同期します。</p>
      <div class="sync-row"><button class="btn small primary" id="sync-now">今すぐ同期</button><button class="btn small" id="sync-off">この端末の同期をやめる</button></div>`;
    $('#sync-now').onclick = () => { saveAllInk(); run({ quiet: false }); };
    $('#sync-off').onclick = () => {
      if (!confirm('この端末の同期をやめますか？（この端末のデータと、GitHubに保存したデータはそのまま残ります）')) return;
      ['token', 'gist', 'last', 'err'].forEach(k => localStorage.removeItem('kt:sync:' + k)); renderBox();
    };
  }

  window.Sync = { run, soon, renderBox };
  renderBox();
  if (token()) run();
  // ほかの端末の変更を取り込むため、アプリに戻ってきたときと数分おきにも同期する
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); else if (token()) { saveAllInk(); run(); } });
  const every = () => { // 書いている最中は避ける（まとめる処理で画面が引っかかるため）
    if (document.visibilityState === 'visible') { if (Date.now() - lastPenT < 20000) { setTimeout(every, 20000); return; } run(); }
    setTimeout(every, 5 * 60 * 1000);
  };
  setTimeout(every, 5 * 60 * 1000);
})();
