'use strict';
/* 選択式科目（政経・地理・地学基礎・生物基礎…）の解答データ → 採点グループに変換して採点する。
 * 行の形式: [解答番号, 大問, 設問, 正解, 配点]（大学入試センターの正解表をそのまま書いた文字列） */
(function (G) {
  const Z = s => String(s).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  function buildGroups(rows) {
    const groups = []; const used = new Set();
    const byNo = Object.fromEntries(rows.map(r => [r[0], r]));
    for (let i = 0; i < rows.length; i++) {
      const [n, , , a0, p0] = rows[i]; if (used.has(n)) continue;
      const a = Z(a0), p = Z(p0);
      // 選択肢を選ぶマーク（例: "1又は2" 配点"—"）+ 次の行がそれに依存
      let m;
      if ((m = a.match(/^(\d)又は(\d)$/))) {
        used.add(n);
        groups.push({ nums: [n], pts: 0, kind: 'any', set: [m[1], m[2]], label: a0 });
        continue;
      }
      if ((m = a.match(/^解答番号(\d+)が(\d)なら(\d)、(\d)なら(\d)$/))) {
        used.add(n);
        groups.push({ nums: [n], pts: +p.match(/\d+/)[0], kind: 'dep', dep: +m[1], map: { [m[2]]: m[3], [m[4]]: m[5] }, label: a0 });
        continue;
      }
      // 同じ文字列の行がまとまっている → 1組
      const same = [rows[i]];
      for (let j = i + 1; j < rows.length && (Z(rows[j][3]) === a && /順不同/.test(a) || Z(rows[j][4]) === p && /全部|両方|各/.test(p)); j++) {
        // 「両方正解のみ」「4つ全部正解のみ」が続くとき（リスニングの問28・29と問30・31など）は、書いてある個数で区切る
        const lim = /順不同/.test(a) ? 0 : /両方/.test(p) ? 2 : +(p.match(/(\d+)つ/) || [])[1] || 0;
        if (lim && same.length >= lim) break;
        same.push(rows[j]);
      }
      if ((m = p.match(/^(\d+)（(\d+)・(\d+)両方正解で）$/))) { // 例: 15・16両方正解で3点（16は"—"）
        const nums = [+m[2], +m[3]]; nums.forEach(x => used.add(x));
        groups.push({ nums, pts: +m[1], kind: 'all', ans: nums.map(x => Z(byNo[x][3])), label: '両方正解で' + m[1] + '点' });
        continue;
      }
      if (/順不同/.test(a) && /つ全部正解のみ/.test(p)) { // 例: 40・41は順不同、42とあわせて3つ全部正解で4点（英語リーディング2025年度〜 第8問）
        const un = same.filter(r => Z(r[3]) === a).map(r => r[0]), rest = same.filter(r => Z(r[3]) !== a);
        const nums = same.map(r => r[0]); nums.forEach(x => used.add(x));
        groups.push({ nums, pts: +p.match(/\d+/)[0], kind: 'mix_all', un, set: a.match(/\d/g), fixed: Object.fromEntries(rest.map(r => [r[0], Z(r[3])])), label: p0 });
        continue;
      }
      if (/順不同/.test(a)) {
        const set = a.match(/\d/g); const nums = same.map(r => r[0]); nums.forEach(x => used.add(x));
        const each = +p.match(/\d+/)[0];
        if (/両方正解のみ/.test(p)) groups.push({ nums, pts: each, kind: 'set_all', set, label: a0 + '・両方正解で' + each + '点' });
        else groups.push({ nums, pts: each * nums.length, each, kind: 'set_each', set, label: a0 });
        continue;
      }
      if (same.length > 1 && /全部|両方|各/.test(p)) {
        const nums = same.map(r => r[0]); nums.forEach(x => used.add(x)); const ans = same.map(r => Z(r[3]));
        if ((m = p.match(/^各(\d+)（\d+つ全部正解で(\d+)点）$/))) groups.push({ nums, ans, pts: +m[2], each: +m[1], kind: 'each_bonus', label: p0 });
        else if ((m = p.match(/^(\d+)（\d+つ全部正解のみ）$/)) || (m = p.match(/^(\d+)（両方正解のみ）$/))) groups.push({ nums, ans, pts: +m[1], kind: 'all', label: p0 });
        else if ((m = p.match(/^(\d+)（両方正解で\d+点・片方で(\d+)点）$/))) groups.push({ nums, ans, pts: +m[1], part: +m[2], kind: 'all_part', label: p0 });
        else throw new Error('unknown rule ' + p0);
        continue;
      }
      used.add(n);
      if ((m = p.match(/^(\d+)（([\d・]+)なら(\d+)点）$/))) groups.push({ nums: [n], ans: [a], pts: +m[1], partSet: m[2].split('・'), partPts: +m[3], kind: 'one', label: p0 });
      else if (/^\d+$/.test(p)) groups.push({ nums: [n], ans: [a], pts: +p, kind: 'one' });
      else if (p === '—') groups.push({ nums: [n], ans: [a], pts: 0, kind: 'one' });
      else throw new Error('unknown points ' + p0);
    }
    return groups;
  }
  // ans: {解答番号: '3'} → {score, max, perGroup:[{got, ok}], okByNo}
  function gradeGroups(groups, ans) {
    let score = 0, max = 0; const okByNo = {}; const per = [];
    const v = n => ans[n] ?? '';
    for (const g of groups) {
      let got = 0, ok = false;
      switch (g.kind) {
        case 'any': ok = g.set.includes(v(g.nums[0])); break;
        case 'dep': ok = v(g.nums[0]) !== '' && g.map[v(g.dep)] === v(g.nums[0]); got = ok ? g.pts : 0; break;
        case 'one':
          ok = v(g.nums[0]) === g.ans[0]; got = ok ? g.pts : (g.partSet && g.partSet.includes(v(g.nums[0])) ? g.partPts : 0); break;
        case 'set_each': case 'set_all': {
          const pool = [...g.set]; let c = 0;
          for (const n of g.nums) { const j = pool.indexOf(v(n)); if (j >= 0) { c++; pool.splice(j, 1); okByNo[n] = true; } else okByNo[n] = false; }
          ok = c === g.nums.length; got = g.kind === 'set_each' ? c * g.each : (ok ? g.pts : 0);
          break; }
        case 'mix_all': {
          const pool = [...g.set];
          for (const n of g.nums) { if (g.un.includes(n)) { const j = pool.indexOf(v(n)); okByNo[n] = j >= 0; if (j >= 0) pool.splice(j, 1); } else okByNo[n] = v(n) === g.fixed[n]; }
          ok = g.nums.every(n => okByNo[n]); got = ok ? g.pts : 0;
          break; }
        case 'all': case 'all_part': case 'each_bonus': {
          const c = g.nums.filter((n, i) => v(n) === g.ans[i]).length; ok = c === g.nums.length;
          got = ok ? g.pts : g.kind === 'all_part' && c > 0 ? g.part : g.kind === 'each_bonus' ? c * g.each : 0;
          g.nums.forEach((n, i) => okByNo[n] = v(n) === g.ans[i]);
          break; }
      }
      if (!(g.kind === 'mix_all' || g.kind === 'set_each' || g.kind === 'set_all' || g.kind === 'all' || g.kind === 'all_part' || g.kind === 'each_bonus')) g.nums.forEach(n => okByNo[n] = ok);
      score += got; max += g.pts; per.push({ got, ok });
    }
    return { score, max, per, okByNo };
  }
  G.MC = { buildGroups, gradeGroups };
})(typeof window !== 'undefined' ? window : globalThis);
