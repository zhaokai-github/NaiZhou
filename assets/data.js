(function (global) {
  'use strict';

  const NZ = (global.NZ = global.NZ || {});
  const util = NZ.util;
  const STORAGE_KEY = 'ff14_naizhou_db_v1';

  const JOB_DEFS = [
    { id: 'whm', name: '白魔', short: 'WHM', color: '#e8e8e8' },
    { id: 'sch', name: '学者', short: 'SCH', color: '#7fb8ff' },
    { id: 'ast', name: '占星', short: 'AST', color: '#ffcf6b' },
    { id: 'sge', name: '贤者', short: 'SGE', color: '#74e0b4' }
  ];

  const DEMO_SKILLS = {
    whm: [
      { id: 'whm_1', name: '神祝祷', cd: 30, type: 'shield', value: 15000, duration: 15, note: '示例数值，请在职业库中替换' },
      { id: 'whm_2', name: '节制', cd: 120, type: 'percent', value: 10, duration: 20, note: '示例数值，请在职业库中替换' }
    ],
    sch: [
      { id: 'sch_1', name: '鼓舞', cd: 30, type: 'shield', value: 12000, duration: 15, note: '示例数值，请在职业库中替换' },
      { id: 'sch_2', name: '展开战术', cd: 90, type: 'shield', value: 10000, duration: 30, note: '示例数值，请在职业库中替换' },
      { id: 'sch_3', name: '异想的幻光', cd: 120, type: 'percent', value: 10, duration: 20, note: '示例数值，请在职业库中替换' }
    ],
    ast: [
      { id: 'ast_1', name: '命运之轮', cd: 60, type: 'percent', value: 10, duration: 15, note: '示例数值，请在职业库中替换' },
      { id: 'ast_2', name: '天星冲日', cd: 60, type: 'shield', value: 10000, duration: 30, note: '示例数值，请在职业库中替换' }
    ],
    sge: [
      { id: 'sge_1', name: '坚角清汁', cd: 30, type: 'percent', value: 10, duration: 15, note: '示例数值，请在职业库中替换' },
      { id: 'sge_2', name: '整体论', cd: 120, type: 'shield', value: 18000, duration: 30, note: '示例数值，请在职业库中替换' }
    ]
  };

  const DEMO_MITS = [
    { id: 'mit_1', name: '血仇', aliases: ['Reprisal'], type: 'percent', value: 10, damageTypeValues: [], note: '示例数值，请替换成你的常用减伤库' },
    { id: 'mit_2', name: '牵制', aliases: ['Feint'], type: 'percent', value: 10, damageTypeValues: [{ type: '魔法', value: 5 }], note: '示例：物理 10%，魔法 5%' },
    { id: 'mit_3', name: '昏乱', aliases: ['Addle'], type: 'percent', value: 10, damageTypeValues: [{ type: '物理', value: 5 }], note: '示例：魔法 10%，物理 5%' },
    { id: 'mit_4', name: '光之心', aliases: ['Heart of Light'], type: 'percent', value: 10, damageTypeValues: [], note: '示例数值，请替换成你的常用减伤库' },
    { id: 'mit_5', name: '幕帘', aliases: ['Divine Veil'], type: 'shield', value: 10000, damageTypeValues: [], note: '示例数值，请替换成你的常用减伤库' }
  ];

  const DEMO_ROWS = [
    { time: 10, skill: '双重攻击', effect: '物理伤害', damageType: '物理', damage: 120000, other: '血仇+牵制', col5: ['whm_1', 'whm_2'], col6: ['sch_1'] },
    { time: 35, skill: '分摊', effect: '魔法伤害', damageType: '魔法', damage: 80000, other: '昏乱', col5: [], col6: ['sch_2'] },
    { time: 60, skill: '大伤害', effect: '魔法伤害', damageType: '魔法', damage: 250000, other: '血仇+光之心', col5: ['whm_1'], col6: ['sch_1', 'sch_3'] },
    { time: 80, skill: '连续攻击', effect: '物理伤害', damageType: '物理', damage: 90000, other: '牵制', col5: [], col6: [] },
    { time: 105, skill: '分摊', effect: '魔法伤害', damageType: '魔法', damage: 110000, other: '昏乱+血仇', col5: ['whm_1'], col6: ['sch_1'] },
    { time: 130, skill: '大伤害', effect: '魔法伤害', damageType: '魔法', damage: 300000, other: '血仇+牵制+昏乱', col5: ['whm_2'], col6: ['sch_2'] },
    { time: 155, skill: '分散', effect: '魔法伤害', damageType: '魔法', damage: 70000, other: '无', col5: ['whm_1'], col6: ['sch_1'] },
    { time: 180, skill: '狂暴', effect: '魔法伤害 · 击退', damageType: '魔法', damage: 400000, other: '血仇+牵制+昏乱', col5: [], col6: ['sch_3'] }
  ];

  function formatDuration(seconds) {
    const n = Math.max(0, Number(seconds) || 0);
    if (n < 60) return (Number.isInteger(n) ? n : n.toFixed(1)) + '秒';
    const m = Math.floor(n / 60);
    const s = Math.round((n - m * 60) * 10) / 10;
    return m + '分' + (s ? s + '秒' : '');
  }

  function typeLabel(type) {
    if (type === 'shield') return '盾值';
    if (type === 'none') return '不参与';
    return '百分比';
  }

  function normalizeSkill(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    let type = raw.type;
    if (type !== 'percent' && type !== 'shield' && type !== 'none') type = 'percent';
    return {
      id: String(raw.id || util.uid('sk')),
      name: name,
      cd: Math.max(0, Number(raw.cd) || 0),
      type: type,
      value: Math.max(0, Number(raw.value) || 0),
      duration: Math.max(0, Number(raw.duration) || 0),
      note: String(raw.note || ''),
      archived: !!raw.archived
    };
  }

  function parseTypeValueText(text) {
    if (!text) return [];
    return String(text).split(/[\r\n;；,，]+/).map(function (line) {
      const m = line.trim().match(/^(.+?)\s*[=:：]\s*(\d+(?:\.\d+)?)\s*%?$/);
      if (!m) return null;
      const type = m[1].trim();
      if (!type) return null;
      return { type: type, value: Math.max(0, parseFloat(m[2]) || 0) };
    }).filter(Boolean);
  }

  function normalizeTypeValues(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
      return raw.map(function (item) {
        if (!item || typeof item !== 'object') return null;
        const type = String(item.type || item.damageType || '').trim();
        if (!type) return null;
        return { type: type, value: Math.max(0, Number(item.value) || 0) };
      }).filter(Boolean);
    }
    if (typeof raw === 'object') {
      return Object.keys(raw).map(function (key) {
        const type = String(key).trim();
        if (!type) return null;
        return { type: type, value: Math.max(0, Number(raw[key]) || 0) };
      }).filter(Boolean);
    }
    if (typeof raw === 'string') return parseTypeValueText(raw);
    return [];
  }

  function normalizeMit(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    let type = raw.type;
    if (type !== 'percent' && type !== 'shield' && type !== 'none') type = 'percent';
    let aliases = [];
    if (Array.isArray(raw.aliases)) aliases = raw.aliases.map(function (a) { return String(a).trim(); }).filter(Boolean);
    else if (typeof raw.aliases === 'string') aliases = raw.aliases.split(/[,，、/;；]/).map(function (a) { return a.trim(); }).filter(Boolean);
    return {
      id: String(raw.id || util.uid('mit')),
      name: name,
      aliases: aliases,
      type: type,
      value: Math.max(0, Number(raw.value) || 0),
      damageTypeValues: normalizeTypeValues(raw.damageTypeValues),
      note: String(raw.note || ''),
      archived: !!raw.archived
    };
  }

  function normalizeJobs(rawJobs) {
    return JOB_DEFS.map(function (def) {
      const raw = Array.isArray(rawJobs) ? rawJobs.find(function (j) { return j && j.id === def.id; }) : null;
      const skills = raw && Array.isArray(raw.skills)
        ? raw.skills.map(normalizeSkill).filter(Boolean)
        : [];
      return {
        id: def.id,
        name: def.name,
        short: def.short,
        color: def.color,
        skills: skills
      };
    });
  }

  function snapshotFrom(db) {
    const jobs = {};
    db.jobs.forEach(function (job) {
      jobs[job.id] = util.deepClone(job.skills);
    });
    return { jobs: jobs, commonMits: util.deepClone(db.commonMits) };
  }

  function normalizeLibrary(raw) {
    const jobs = {};
    JOB_DEFS.forEach(function (def) {
      const list = raw && raw.jobs ? raw.jobs[def.id] : null;
      jobs[def.id] = Array.isArray(list) ? list.map(normalizeSkill).filter(Boolean) : [];
    });
    const commonMits = raw && Array.isArray(raw.commonMits)
      ? raw.commonMits.map(normalizeMit).filter(Boolean)
      : [];
    return { jobs: jobs, commonMits: commonMits };
  }

  function applyLibrary(db, library) {
    const lib = normalizeLibrary(library);
    db.jobs = normalizeJobs(JOB_DEFS.map(function (def) {
      return { id: def.id, skills: lib.jobs[def.id] || [] };
    }));
    db.commonMits = lib.commonMits;
    return db;
  }

  function normalizeAssignments(list, validIds) {
    const out = [];
    const seen = new Set();
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const skillId = typeof item === 'string' ? item : (item && item.skillId);
      if (!skillId || seen.has(skillId)) continue;
      if (validIds && !validIds.has(skillId)) continue;
      seen.add(skillId);
      const castTime = item && typeof item === 'object' && isFinite(Number(item.castTime)) && item.castTime !== null
        ? Number(item.castTime)
        : null;
      out.push({ skillId: String(skillId), castTime: castTime });
    }
    return out;
  }

  function normalizeDungeon(raw, db) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || util.uid('dun'));
    const name = String(raw.name || '未命名副本').trim() || '未命名副本';

    let snapshot = raw.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.jobs) {
      snapshot = snapshotFrom(db);
    } else {
      const jobs = {};
      db.jobs.forEach(function (job) {
        const list = snapshot.jobs[job.id];
        jobs[job.id] = Array.isArray(list) ? list.map(normalizeSkill).filter(Boolean) : util.deepClone(job.skills);
      });
      const mits = Array.isArray(snapshot.commonMits)
        ? snapshot.commonMits.map(normalizeMit).filter(Boolean)
        : util.deepClone(db.commonMits);
      snapshot = { jobs: jobs, commonMits: mits };
    }

    const bindings = {
      col5: raw.bindings && raw.bindings.col5,
      col6: raw.bindings && raw.bindings.col6
    };
    const jobIds = new Set(JOB_DEFS.map(function (j) { return j.id; }));
    if (!jobIds.has(bindings.col5)) bindings.col5 = 'whm';
    if (!jobIds.has(bindings.col6)) bindings.col6 = 'sch';

    const valid5 = new Set((snapshot.jobs[bindings.col5] || []).map(function (s) { return s.id; }));
    const valid6 = new Set((snapshot.jobs[bindings.col6] || []).map(function (s) { return s.id; }));

    const rows = [];
    const rawRows = Array.isArray(raw.rows) ? raw.rows : [];
    rawRows.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      const time = Number(r.time);
      const bossSkill = String(r.bossSkill || '').trim();
      const skillEffect = String(r.skillEffect || '').trim();
      const damageType = String(r.damageType || '').trim();
      const damage = Math.max(0, Number(r.damage) || 0);
      const otherMitText = String(r.otherMitText || '').trim();
      if (!bossSkill && !skillEffect && !damage && !otherMitText) return;
      rows.push({
        id: String(r.id || util.uid('row')),
        time: isFinite(time) ? time : 0,
        bossSkill: bossSkill,
        skillEffect: skillEffect,
        damageType: damageType,
        damage: damage,
        otherMitText: otherMitText,
        assignments: {
          col5: normalizeAssignments(r.assignments && r.assignments.col5, valid5),
          col6: normalizeAssignments(r.assignments && r.assignments.col6, valid6)
        }
      });
    });
    rows.sort(function (a, b) { return a.time - b.time; });

    return {
      id: id,
      name: name,
      createdAt: Number(raw.createdAt) || Date.now(),
      updatedAt: Number(raw.updatedAt) || Date.now(),
      bindings: bindings,
      snapshot: snapshot,
      rows: rows
    };
  }

  function normalizeDB(raw) {
    if (!raw || typeof raw !== 'object') return createDefaultDB();
    const jobs = normalizeJobs(raw.jobs);
    const commonMits = Array.isArray(raw.commonMits)
      ? raw.commonMits.map(normalizeMit).filter(Boolean)
      : util.deepClone(DEMO_MITS);
    const db = {
      version: 1,
      jobs: jobs,
      commonMits: commonMits,
      dungeons: [],
      ui: {
        currentDungeonId: raw.ui && raw.ui.currentDungeonId ? String(raw.ui.currentDungeonId) : null,
        activeJobId: raw.ui && raw.ui.activeJobId ? String(raw.ui.activeJobId) : 'whm'
      }
    };

    const seenDungeonIds = new Set();
    (Array.isArray(raw.dungeons) ? raw.dungeons : []).forEach(function (r) {
      const dungeon = normalizeDungeon(r, db);
      if (!dungeon || seenDungeonIds.has(dungeon.id)) return;
      seenDungeonIds.add(dungeon.id);
      db.dungeons.push(dungeon);
    });

    if (!db.ui.currentDungeonId || !db.dungeons.some(function (d) { return d.id === db.ui.currentDungeonId; })) {
      db.ui.currentDungeonId = db.dungeons.length ? db.dungeons[0].id : null;
    }
    if (!JOB_DEFS.some(function (j) { return j.id === db.ui.activeJobId; })) {
      db.ui.activeJobId = 'whm';
    }
    return db;
  }

  function createDemoDungeon(jobs, commonMits) {
    const snapshot = { jobs: {}, commonMits: util.deepClone(commonMits) };
    jobs.forEach(function (job) {
      snapshot.jobs[job.id] = util.deepClone(job.skills);
    });
    const now = Date.now();
    return {
      id: 'demo_dungeon',
      name: '示例副本 · 请替换',
      createdAt: now,
      updatedAt: now,
      bindings: { col5: 'whm', col6: 'sch' },
      snapshot: snapshot,
      rows: DEMO_ROWS.map(function (r, i) {
        return {
          id: 'demo_row_' + i,
          time: r.time,
          bossSkill: r.skill,
          skillEffect: r.effect,
          damageType: r.damageType,
          damage: r.damage,
          otherMitText: r.other,
          assignments: {
            col5: r.col5.map(function (id) { return { skillId: id }; }),
            col6: r.col6.map(function (id) { return { skillId: id }; })
          }
        };
      })
    };
  }

  function createDefaultDB() {
    const jobs = JOB_DEFS.map(function (def) {
      return {
        id: def.id,
        name: def.name,
        short: def.short,
        color: def.color,
        skills: util.deepClone(DEMO_SKILLS[def.id] || [])
      };
    });
    const commonMits = util.deepClone(DEMO_MITS);
    return {
      version: 1,
      jobs: jobs,
      commonMits: commonMits,
      dungeons: [],
      ui: { currentDungeonId: null, activeJobId: 'whm' }
    };
  }

  function loadDB() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (raw) return normalizeDB(JSON.parse(raw));
    } catch (err) {
      // corrupted storage falls back to demo data
    }
    return createDefaultDB();
  }

  function saveDB(db) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  function storageAvailable() {
    try {
      const key = '__nz_storage_test__';
      global.localStorage.setItem(key, '1');
      global.localStorage.removeItem(key);
      return true;
    } catch (err) {
      return false;
    }
  }

  function jobById(db, id) {
    return db.jobs.find(function (j) { return j.id === id; }) || null;
  }

  function skillMeta(skill) {
    if (!skill) return '';
    const parts = ['CD ' + formatDuration(skill.cd)];
    if (skill.type === 'percent') parts.push('减伤 ' + skill.value + '%');
    else if (skill.type === 'shield') parts.push('盾 ' + util.formatNumber(skill.value));
    else parts.push('不参与计算');
    if (skill.duration) parts.push('持续 ' + formatDuration(skill.duration));
    return parts.join(' · ');
  }

  NZ.data = {
    STORAGE_KEY: STORAGE_KEY,
    JOB_DEFS: JOB_DEFS,
    formatDuration: formatDuration,
    typeLabel: typeLabel,
    normalizeSkill: normalizeSkill,
    normalizeMit: normalizeMit,
    parseTypeValueText: parseTypeValueText,
    normalizeTypeValues: normalizeTypeValues,
    normalizeDB: normalizeDB,
    createDefaultDB: createDefaultDB,
    snapshotFrom: snapshotFrom,
    normalizeLibrary: normalizeLibrary,
    applyLibrary: applyLibrary,
    loadDB: loadDB,
    saveDB: saveDB,
    storageAvailable: storageAvailable,
    jobById: jobById,
    skillMeta: skillMeta
  };
})(typeof window !== 'undefined' ? window : globalThis);
