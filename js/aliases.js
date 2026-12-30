/*
 * aliases.js — 같은 항목인데 이름이 조금씩 다른 경우(띄어쓰기·괄호 설명·글자 빠짐·오타)를
 * 찾아 제안하고, 사용자가 확인한 "묶음 규칙"으로 분석용 대표 이름을 만든다.
 *
 * 원칙
 *  - 저장된 원본 기록의 항목명은 절대 바꾸지 않는다. 규칙만 따로 저장한다.
 *  - 자동으로 묶지 않는다. 항상 사용자 확인을 거친다.
 *  - 급여·세금·공제 그룹끼리는 묶지 않는다.
 *
 * 규칙 구조(rules)
 *  { groups: [{ id, g:'payments'|'taxes'|'deductions', name:'대표 이름', members:['원본 이름', ...] }],
 *    rejected: ['payments|이름A|이름B', ...]   // "다른 항목"으로 답한 쌍(이름 정렬)
 *  }
 */
(function (root) {
  const PS = (root.PS = root.PS || {});
  const AL = (PS.alias = {});
  const GROUPS = ['payments', 'taxes', 'deductions'];

  /* ---------- 이름 다듬기 ---------- */
  const PAREN = /[(（][^)）]*[)）]/g;
  AL.nospace = (s) => String(s || '').replace(/\s+/g, '');
  /** 괄호 속 설명과 공백을 뺀 핵심 이름 */
  AL.base = (s) => AL.nospace(String(s || '').replace(PAREN, ''));
  /** 괄호 기호만 지우고 안의 글자는 살린 이름 */
  AL.flat = (s) => AL.nospace(s).replace(/[()（）]/g, '');
  AL.hasParen = (s) => /[(（][^)）]*[)）]/.test(String(s || ''));
  /** 괄호 속 설명만 (없으면 '') */
  AL.detail = (s) => {
    const m = String(s || '').match(/[(（]([^)）]*)[)）]/g);
    return m ? m.map((x) => x.slice(1, -1).trim()).join(', ') : '';
  };
  AL.lev = (a, b) => {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  };
  const pairKey = (g, a, b) => { const [x, y] = [a, b].sort(); return `${g}|${x}|${y}`; };
  AL.pairKey = pairKey;

  /**
   * 두 이름이 같은 항목일 가능성이 있는지와 그 이유.
   * coOccur: 두 이름이 같은 달 명세서에 함께 나온 적이 있는지(함께 나오면 서로 다른 항목일 가능성이 큼)
   */
  AL.similar = (a, b, coOccur) => {
    if (a === b) return null;
    const na = AL.nospace(a), nb = AL.nospace(b);
    if (na === nb) return 'space';                                 // 띄어쓰기만 다름
    const ba = AL.base(a), bb = AL.base(b);
    if (!ba || !bb) return null;
    const pa = AL.hasParen(a), pb = AL.hasParen(b);
    if (ba === bb) {
      // 한쪽만 괄호 설명이 붙음 → 같은 항목의 세부일 가능성
      if (pa !== pb) return 'paren';
      // 둘 다 괄호가 있는데 내용이 다름: 같은 달에 함께 나오면 서로 다른 항목(예: 정액분/초과분)
      return coOccur ? null : 'paren';
    }
    if (coOccur) return null;
    // 괄호 위치가 다름: 괄호 기호만 지운 이름이 상대의 핵심 이름과 같음
    // (교직수당(가산금4) → 교직수당가산금4 = 교직수당가산금4(학급담당)의 핵심 이름)
    const fa = AL.flat(a), fb = AL.flat(b);
    if ((pa || pb) && (fa === bb || fb === ba || fa === fb)) return 'parenpos';
    // 끝 글자 하나 빠짐 (특기적성교육 ↔ 특기적성교육비)
    const [s, l] = ba.length <= bb.length ? [ba, bb] : [bb, ba];
    if (s.length >= 4 && l.length - s.length === 1 && l.startsWith(s)) return 'partial';
    // 오타: 핵심 이름 길이에 따라 1~2글자 차이 허용
    if (Math.abs(ba.length - bb.length) <= 1 && s.length >= 5) {
      const d = AL.lev(ba, bb);
      const allow = s.length >= 7 ? 2 : 1;
      if (d <= allow) return 'typo';
    }
    return null;
  };
  AL.REASON = { space: '띄어쓰기 차이', paren: '괄호 속 설명 차이', parenpos: '괄호 위치 차이', partial: '글자 일부 빠짐', typo: '오타로 보임', keyword: '등록한 핵심 단어' };

  /* ---------- 규칙 다루기 ---------- */
  AL.empty = () => ({ groups: [], rejected: [], keywords: [] });
  AL.normalizeRules = (r) => {
    const out = AL.empty();
    if (!r) return out;
    (r.groups || []).forEach((gr) => {
      if (!gr || !GROUPS.includes(gr.g) || !gr.name) return;
      const members = [...new Set((gr.members || []).filter(Boolean))];
      if (members.length < 2 && !(members.length === 1 && members[0] !== gr.name)) return;
      out.groups.push({ id: gr.id || `${gr.g}:${gr.name}:${Date.now()}`, g: gr.g, name: String(gr.name).trim(), members });
    });
    out.rejected = [...new Set((r.rejected || []).filter((x) => typeof x === 'string'))];
    const seen = new Set();
    (r.keywords || []).forEach((k) => {
      if (!k || !GROUPS.includes(k.g)) return;
      const word = AL.flat(k.word);
      if (word.length < 2 || seen.has(k.g + '|' + word)) return;
      seen.add(k.g + '|' + word);
      out.keywords.push({ g: k.g, word });
    });
    return out;
  };
  /** 핵심 단어 추가·삭제 */
  AL.addKeyword = (rules0, g, word) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    rules.keywords.push({ g, word });
    return AL.normalizeRules(rules);
  };
  AL.removeKeyword = (rules0, g, word) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    rules.keywords = rules.keywords.filter((k) => !(k.g === g && k.word === AL.flat(word)));
    return rules;
  };
  /** 이름에 들어 있는 등록 핵심 단어 */
  AL.keywordOf = (rules, g, name) => {
    const f = AL.flat(name);
    return ((rules && rules.keywords) || []).filter((k) => k.g === g && f.includes(k.word)).map((k) => k.word);
  };
  /** g 그룹에서 원본 이름 → 대표 이름 */
  AL.mapOf = (rules) => {
    const map = { payments: new Map(), taxes: new Map(), deductions: new Map() };
    (rules && rules.groups || []).forEach((gr) => gr.members.forEach((m) => map[gr.g].set(m, gr.name)));
    return map;
  };
  AL.groupOf = (rules, g, name) => (rules && rules.groups || []).find((gr) => gr.g === g && gr.members.includes(name)) || null;

  /** 이름들을 하나의 묶음으로 (기존 묶음에 들어 있던 이름은 그 묶음에서 빠지고, 겹치는 묶음은 합쳐짐) */
  AL.merge = (rules0, g, names, repName) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    const set = new Set(names);
    // 이름이 들어 있던 기존 묶음의 다른 이름들도 함께 가져온다
    rules.groups.filter((gr) => gr.g === g && gr.members.some((m) => set.has(m))).forEach((gr) => gr.members.forEach((m) => set.add(m)));
    rules.groups = rules.groups.filter((gr) => !(gr.g === g && gr.members.some((m) => set.has(m))));
    const members = [...set];
    rules.groups.push({ id: `${g}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`, g, name: String(repName).trim(), members });
    // 묶은 이름끼리의 "다른 항목" 기록은 지운다
    rules.rejected = rules.rejected.filter((k) => {
      const [kg, a, b] = k.split('|');
      return !(kg === g && set.has(a) && set.has(b));
    });
    return rules;
  };
  AL.reject = (rules0, g, names) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) rules.rejected.push(pairKey(g, names[i], names[j]));
    rules.rejected = [...new Set(rules.rejected)];
    return rules;
  };
  /** 묶음에 넣은 이름과 뺀 이름 사이를 "다른 항목"으로 기록 */
  AL.rejectBetween = (rules0, g, inNames, outNames) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    inNames.forEach((a) => outNames.forEach((b) => rules.rejected.push(pairKey(g, a, b))));
    rules.rejected = [...new Set(rules.rejected)];
    return rules;
  };
  AL.removeMember = (rules0, groupId, name) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    const gr = rules.groups.find((x) => x.id === groupId);
    if (!gr) return rules;
    gr.members = gr.members.filter((m) => m !== name);
    // 뺀 이름이 다시 제안되지 않도록 남은 이름들과 "다른 항목"으로 기록
    gr.members.forEach((m) => rules.rejected.push(pairKey(gr.g, m, name)));
    rules.groups = rules.groups.filter((x) => x.members.length >= 2 || (x.members.length === 1 && x.members[0] !== x.name));
    rules.rejected = [...new Set(rules.rejected)];
    return rules;
  };
  AL.dissolve = (rules0, groupId) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    const gr = rules.groups.find((x) => x.id === groupId);
    if (!gr) return rules;
    rules.groups = rules.groups.filter((x) => x.id !== groupId);
    for (let i = 0; i < gr.members.length; i++) for (let j = i + 1; j < gr.members.length; j++) rules.rejected.push(pairKey(gr.g, gr.members[i], gr.members[j]));
    rules.rejected = [...new Set(rules.rejected)];
    return rules;
  };
  AL.rename = (rules0, groupId, name) => {
    const rules = AL.normalizeRules(JSON.parse(JSON.stringify(rules0 || AL.empty())));
    const gr = rules.groups.find((x) => x.id === groupId);
    if (gr && String(name).trim()) gr.name = String(name).trim();
    return rules;
  };
  /** 백업 복원 시 두 규칙을 합친다 */
  AL.union = (a0, b0) => {
    let out = AL.normalizeRules(a0);
    const b = AL.normalizeRules(b0);
    b.groups.forEach((gr) => { out = AL.merge(out, gr.g, gr.members, (AL.groupOf(out, gr.g, gr.members[0]) || gr).name); });
    out.keywords = AL.normalizeRules({ keywords: out.keywords.concat(b.keywords) }).keywords;
    out.rejected = [...new Set(out.rejected.concat(b.rejected))].filter((k) => {
      const [g, x, y] = k.split('|');
      const gx = AL.groupOf(out, g, x);
      return !(gx && gx.members.includes(y));
    });
    return out;
  };

  /* ---------- 분석용 변환 ---------- */
  /** 원본 기록을 바꾸지 않고, 항목명을 대표 이름으로 바꾼 사본을 만든다. 원래 이름은 orig에 보관 */
  AL.canonize = (records, rules) => {
    const map = AL.mapOf(rules);
    if (!GROUPS.some((g) => map[g].size)) return records;
    return records.map((r) => {
      const c = Object.assign({}, r);
      GROUPS.forEach((g) => {
        c[g] = (r[g] || []).map((it) => {
          const rep = map[g].get(it.name);
          return rep ? Object.assign({}, it, { name: rep, orig: it.name }) : it;
        });
      });
      return c;
    });
  };

  /* ---------- 후보 찾기 ---------- */
  /**
   * records 전체에서 묶을 후보를 찾는다.
   * opts.only: 이 이름들 중 하나라도 들어간 후보만 (저장할 때 새 명세서 이름 기준)
   * opts.extra: 아직 저장되지 않은 기록(저장 직전의 명세서)
   */
  AL.suggest = (records, rules0, opts) => {
    const rules = AL.normalizeRules(rules0);
    const rejected = new Set(rules.rejected);
    const all = (opts && opts.extra ? records.concat(opts.extra) : records);
    const out = [];
    GROUPS.forEach((g) => {
      const count = new Map();      // 이름 → 등장한 달 수
      const months = new Map();     // 이름 → 등장한 달(id) 집합
      all.forEach((r) => (r[g] || []).forEach((it) => {
        if (!it.name) return;
        count.set(it.name, (count.get(it.name) || 0) + 1);
        if (!months.has(it.name)) months.set(it.name, new Set());
        months.get(it.name).add(r.id);
      }));
      const names = [...count.keys()];
      const repOf = (n) => { const gr = AL.groupOf(rules, g, n); return gr ? gr.id : null; };
      // 연결(유니온 파인드)
      const parent = new Map(names.map((n) => [n, n]));
      const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
      const reasons = new Map();
      const co = (a, b) => [...months.get(a)].some((id) => months.get(b).has(id));
      const memberList = new Map(names.map((n) => [n, [n]]));
      // 두 후보를 이을 때, 합친 결과 안에 같은 달에 함께 나온 이름이 생기면 잇지 않는다
      const join = (a, b) => {
        const ra = find(a), rb = find(b);
        if (ra === rb) return true;
        const A0 = memberList.get(ra), B0 = memberList.get(rb);
        if (A0.some((x) => B0.some((y) => co(x, y)))) return false;
        parent.set(ra, rb); memberList.set(rb, B0.concat(A0)); memberList.delete(ra);
        return true;
      };
      const kws = rules.keywords.filter((k) => k.g === g);
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          const a = names[i], b = names[j];
          if (rejected.has(pairKey(g, a, b))) continue;
          const ra = repOf(a), rb = repOf(b);
          if (ra && ra === rb) continue;                      // 이미 같은 묶음
          const isCo = co(a, b);
          let why = AL.similar(a, b, isCo);
          if (!why && !isCo && kws.length) {
            const fa = AL.flat(a), fb = AL.flat(b);
            if (kws.some((k) => fa.includes(k.word) && fb.includes(k.word))) why = 'keyword';
          }
          if (!why) continue;
          if (!join(a, b)) continue;
          reasons.set(pairKey(g, a, b), why);
        }
      }
      // 이미 같은 묶음인 이름들도 하나로 이어 둔다(새 이름이 묶음 일부와 비슷할 때 묶음 전체를 보이기 위해)
      rules.groups.filter((gr) => gr.g === g).forEach((gr) => {
        const present = gr.members.filter((m) => parent.has(m));
        for (let k = 1; k < present.length; k++) {
          const ra = find(present[k]), rb = find(present[0]);
          if (ra === rb) continue;
          parent.set(ra, rb); memberList.set(rb, memberList.get(rb).concat(memberList.get(ra))); memberList.delete(ra);
        }
      });
      const clusters = new Map();
      names.forEach((n) => { const r = find(n); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(n); });
      clusters.forEach((list) => {
        if (list.length < 2) return;
        // 모두 이미 한 묶음이면 제안할 것 없음
        const gid = repOf(list[0]);
        if (gid && list.every((n) => repOf(n) === gid)) return;
        if (opts && opts.only && !list.some((n) => opts.only.includes(n))) return;
        const existing = rules.groups.find((gr) => gr.g === g && list.some((n) => gr.members.includes(n))) || null;
        const items = list.map((n) => ({ name: n, count: count.get(n), inGroup: !!(existing && existing.members.includes(n)) }))
          .sort((x, y) => y.count - x.count || Number(AL.hasParen(x.name)) - Number(AL.hasParen(y.name)) || x.name.length - y.name.length || x.name.localeCompare(y.name, 'ko'));
        const why = new Set();
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const w = reasons.get(pairKey(g, list[i], list[j])); if (w) why.add(w);
        }
        // 대표 이름: 기존 묶음이 있으면 그 이름, 없으면 가장 많이 나온 이름(같으면 괄호 없는 것 → 짧은 것)
        const suggested = existing ? existing.name : items[0].name;
        out.push({ g, items, suggestedName: suggested, existingId: existing ? existing.id : null, reasons: [...why].map((w) => AL.REASON[w]) });
      });
    });
    return out;
  };

  /**
   * 직접 묶기 창: 한 이름을 기준으로 같은 구분의 다른 이름들을 비슷한 순서로 정렬
   * 반환: [{ name, count, why: 이유|null, coOccur, group: 묶음 이름|null }]
   */
  AL.rankFor = (records, rules0, g, target) => {
    const rules = AL.normalizeRules(rules0);
    const count = new Map(), months = new Map();
    records.forEach((r) => (r[g] || []).forEach((it) => {
      if (!it.name) return;
      count.set(it.name, (count.get(it.name) || 0) + 1);
      if (!months.has(it.name)) months.set(it.name, new Set());
      months.get(it.name).add(r.id);
    }));
    const tm = months.get(target) || new Set();
    const tKw = AL.keywordOf(rules, g, target);
    const score = (x) => (x.why ? (x.why === 'keyword' ? 2 : 3) : 0) + (x.coOccur ? -2 : 0);
    return [...count.keys()].filter((n) => n !== target).map((n) => {
      const isCo = [...(months.get(n) || [])].some((id) => tm.has(id));
      let why = AL.similar(target, n, isCo);
      if (!why && !isCo && tKw.some((w) => AL.flat(n).includes(w))) why = 'keyword';
      const gr = AL.groupOf(rules, g, n);
      // 글자가 겹치는 정도(보조 정렬)
      const a = AL.base(target), b = AL.base(n);
      let common = 0; for (const ch of new Set(a)) if (b.includes(ch)) common++;
      return { name: n, count: count.get(n), why, reason: why ? AL.REASON[why] : '', coOccur: isCo, group: gr ? gr.name : null, common };
    }).sort((x, y) => score(y) - score(x) || y.common - x.common || y.count - x.count || x.name.localeCompare(y.name, 'ko'));
  };

  /** 묶음의 원본 이름별 합계 (연도와 달 목록으로 범위를 정함) */
  AL.memberSums = (canonRecords, g, name, year, monthsList) => {
    const out = new Map();
    canonRecords.forEach((r) => {
      if (r.year !== year || (monthsList && !monthsList.includes(r.month))) return;
      (r[g] || []).forEach((it) => {
        if (it.name !== name) return;
        const o = it.orig || it.name;
        if (!out.has(o)) out.set(o, { sum: 0, months: 0, missing: 0 });
        const e = out.get(o);
        if (it.amount == null) e.missing += 1; else e.sum += it.amount;
        e.months += 1;
      });
    });
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
