(function (global) {
  'use strict';

  const NZ = (global.NZ = global.NZ || {});
  const util = NZ.util;
  const EPS = 1e-6;

  function jobSkills(dungeon, col) {
    if (!dungeon || !dungeon.snapshot || !dungeon.snapshot.jobs) return [];
    const jobId = dungeon.bindings && dungeon.bindings[col];
    return dungeon.snapshot.jobs[jobId] || [];
  }

  function collectCasts(dungeon, col, exclude) {
    const casts = [];
    (dungeon.rows || []).forEach(function (row, rowIndex) {
      const list = row.assignments && row.assignments[col];
      if (!Array.isArray(list)) return;
      list.forEach(function (a) {
        if (exclude && exclude.rowIndex === rowIndex && exclude.skillId === a.skillId) return;
        const castTime = a.castTime != null && isFinite(Number(a.castTime)) ? Number(a.castTime) : row.time;
        casts.push({ rowIndex: rowIndex, time: castTime, skillId: a.skillId });
      });
    });
    casts.sort(function (a, b) {
      return a.time - b.time || a.rowIndex - b.rowIndex;
    });
    return casts;
  }

  function isSelected(dungeon, col, rowIndex, skillId) {
    const row = dungeon.rows[rowIndex];
    const list = row && row.assignments && row.assignments[col];
    return Array.isArray(list) && list.some(function (a) { return a.skillId === skillId; });
  }

  function skillStatus(dungeon, col, rowIndex, skillId, castTime, ignoreCurrent) {
    const skills = jobSkills(dungeon, col);
    const skill = skills.find(function (s) { return s.id === skillId; });
    if (!skill) return { status: 'missing', reason: '技能不在当前快照中' };

    const row = dungeon.rows[rowIndex];
    if (!row) return { status: 'missing', reason: '当前行不存在' };

    if (!ignoreCurrent && isSelected(dungeon, col, rowIndex, skillId)) {
      return { status: 'selected', skill: skill };
    }

    const time = isFinite(Number(castTime)) && castTime !== null ? Number(castTime) : row.time;
    const cd = Math.max(0, Number(skill.cd) || 0);
    const casts = collectCasts(dungeon, col, { rowIndex: rowIndex, skillId: skillId });
    let before = null;
    let after = null;

    casts.forEach(function (c) {
      if (c.skillId !== skillId) return;
      if (c.time <= time + EPS) {
        if (!before || c.time > before.time) before = c;
      } else if (!after || c.time < after.time) {
        after = c;
      }
    });

    if (before && time + EPS < before.time + cd) {
      return {
        status: 'cooldown',
        skill: skill,
        remaining: Math.max(0, before.time + cd - time),
        until: before.time + cd,
        previousAt: before.time
      };
    }

    if (after && after.time + EPS < time + cd) {
      return {
        status: 'future',
        skill: skill,
        conflictTime: after.time
      };
    }

    return { status: 'available', skill: skill };
  }

  function validateColumn(dungeon, col) {
    const skills = jobSkills(dungeon, col);
    const byId = new Map(skills.map(function (s) { return [s.id, s]; }));
    const casts = collectCasts(dungeon, col).filter(function (c) { return byId.has(c.skillId); });
    const last = new Map();

    for (let i = 0; i < casts.length; i++) {
      const c = casts[i];
      const skill = byId.get(c.skillId);
      const cd = Math.max(0, Number(skill.cd) || 0);
      const prev = last.get(c.skillId);
      if (prev != null && c.time + EPS < prev + cd) {
        return {
          ok: false,
          col: col,
          skillId: c.skillId,
          skillName: skill.name,
          time: c.time,
          previousAt: prev,
          availableAt: prev + cd
        };
      }
      last.set(c.skillId, c.time);
    }
    return { ok: true, col: col };
  }

  function activePercentCasts(dungeon, col, rowIndex) {
    const row = dungeon.rows[rowIndex];
    if (!row) return [];
    const skills = jobSkills(dungeon, col);
    const byId = new Map(skills.map(function (s) { return [s.id, s]; }));
    const bySkill = new Map();

    (dungeon.rows || []).forEach(function (r, ri) {
      const list = r.assignments && r.assignments[col];
      if (!Array.isArray(list)) return;
      list.forEach(function (a) {
        const skill = byId.get(a.skillId);
        if (!skill || skill.type !== 'percent') return;
        const dur = Math.max(0, Number(skill.duration) || 0);
        const start = a.castTime != null && isFinite(Number(a.castTime)) ? Number(a.castTime) : r.time;
        let active;
        if (dur <= 0) active = Math.abs(row.time - start) <= EPS;
        else active = row.time + EPS >= start && row.time < start + dur;
        if (!active) return;
        const prev = bySkill.get(skill.id);
        if (!prev || start >= prev.start) {
          bySkill.set(skill.id, { skill: skill, start: start, rowIndex: ri, col: col });
        }
      });
    });

    return Array.from(bySkill.values());
  }

  function buildShieldMap(dungeon) {
    const out = { col5: new Map(), col6: new Map() };
    const rowOrder = (dungeon.rows || []).map(function (r, i) { return i; }).sort(function (a, b) {
      return dungeon.rows[a].time - dungeon.rows[b].time;
    });

    ['col5', 'col6'].forEach(function (col) {
      const skills = jobSkills(dungeon, col);
      const byId = new Map(skills.map(function (s) { return [s.id, s]; }));
      const casts = [];

      (dungeon.rows || []).forEach(function (row, ri) {
        const list = row.assignments && row.assignments[col];
        if (!Array.isArray(list)) return;
        list.forEach(function (a) {
          const skill = byId.get(a.skillId);
          if (!skill || skill.type !== 'shield') return;
          const castTime = a.castTime != null && isFinite(Number(a.castTime)) ? Number(a.castTime) : row.time;
          casts.push({ skill: skill, castTime: castTime, rowIndex: ri });
        });
      });

      const targets = new Map();
      casts.forEach(function (c) {
        const dur = Math.max(0, Number(c.skill.duration) || 0);
        let target = -1;
        for (let k = 0; k < rowOrder.length; k++) {
          const i = rowOrder[k];
          const t = dungeon.rows[i].time;
          if (t + EPS < c.castTime) continue;
          if (dur <= 0) {
            if (t > c.castTime + EPS) break;
            if (Math.abs(t - c.castTime) <= EPS && Number(dungeon.rows[i].damage) > 0) {
              target = i;
              break;
            }
          } else {
            if (t >= c.castTime + dur) break;
            if (Number(dungeon.rows[i].damage) > 0) {
              target = i;
              break;
            }
          }
        }
        if (target < 0) return;
        const key = c.skill.id + '|' + target;
        const prev = targets.get(key);
        if (!prev || c.castTime >= prev.castTime) {
          targets.set(key, { skill: c.skill, castTime: c.castTime, targetRow: target });
        }
      });

      targets.forEach(function (t) {
        if (!out[col].has(t.targetRow)) out[col].set(t.targetRow, { total: 0, items: [] });
        const entry = out[col].get(t.targetRow);
        const value = Math.max(0, Number(t.skill.value) || 0);
        entry.total += value;
        entry.items.push({ name: t.skill.name, value: value, source: col });
      });
    });

    return out;
  }

  function normalizedName(name) {
    return String(name == null ? '' : name).replace(/[\s（）()【】\[\]·・:：]/g, '').toLowerCase();
  }

  function findMit(token, library) {
    const target = normalizedName(token);
    if (!target || !Array.isArray(library)) return null;
    for (let i = 0; i < library.length; i++) {
      const mit = library[i];
      if (normalizedName(mit.name) === target) return mit;
      if (Array.isArray(mit.aliases)) {
        for (let j = 0; j < mit.aliases.length; j++) {
          if (normalizedName(mit.aliases[j]) === target) return mit;
        }
      }
    }
    return null;
  }

  function matchEmbedded(token, library) {
    let rest = normalizedName(token);
    if (!rest) return null;
    let candidates = [];
    (library || []).forEach(function (mit) {
      candidates.push({ mit: mit, key: normalizedName(mit.name) });
      if (Array.isArray(mit.aliases)) {
        mit.aliases.forEach(function (a) { candidates.push({ mit: mit, key: normalizedName(a) }); });
      }
    });
    candidates = candidates.filter(function (c) { return c.key; }).sort(function (a, b) {
      return b.key.length - a.key.length;
    });
    const found = [];
    const seen = new Set();
    let changed = true;
    while (changed && rest) {
      changed = false;
      for (let i = 0; i < candidates.length; i++) {
        const idx = rest.indexOf(candidates[i].key);
        if (idx < 0) continue;
        if (!seen.has(candidates[i].mit.id)) {
          seen.add(candidates[i].mit.id);
          found.push(candidates[i].mit);
        }
        rest = rest.slice(0, idx) + rest.slice(idx + candidates[i].key.length);
        changed = true;
        break;
      }
    }
    if (!found.length) return null;
    return { found: found, remainder: rest };
  }

  function normalizeDamageType(value) {
    return String(value == null ? '' : value).replace(/伤害|属性|攻击|系|\s/g, '').toLowerCase();
  }

  function resolveMitValue(mit, damageType) {
    if (mit && Array.isArray(mit.damageTypeValues) && damageType) {
      const key = normalizeDamageType(damageType);
      const found = mit.damageTypeValues.find(function (item) {
        return normalizeDamageType(item.type) === key;
      });
      if (found) return Math.max(0, Number(found.value) || 0);
    }
    return Math.max(0, Number(mit && mit.value) || 0);
  }

  function parseCommonMitText(text, library, damageType) {
    const out = { percent: [], shield: [], unknown: [], tokens: [] };
    if (text === null || text === undefined) return out;

    let source = String(text).trim();
    if (!source) return out;
    if (/^(无|没有|—|-|\/|none|n\/a|na)$/i.test(source)) return out;

    source = source
      .replace(/[＋]/g, '+')
      .replace(/[，、；]/g, ',')
      .replace(/[／]/g, '/')
      .replace(/[％]/g, '%')
      .replace(/[（）()【】\[\]]/g, '')
      .replace(/\s+/g, '');

    const tokens = source.split(/[+,;\/|]+/).map(function (t) { return t.trim(); }).filter(Boolean);
    out.tokens = tokens;
    const seen = new Set();

    function add(name, type, value, key) {
      if (!name || type === 'none') return;
      const nameKey = normalizedName(name);
      const k = key || (type + ':' + nameKey);
      if (seen.has(k)) return;
      seen.add(k);
      const mitId = key && key.indexOf('mit:') === 0 ? key.slice(4) : null;
      const v = Math.max(0, Number(value) || 0);
      if (type === 'shield') out.shield.push({ name: String(name), value: v, id: mitId });
      else out.percent.push({ name: String(name), value: Math.min(100, v), id: mitId });
    }

    tokens.forEach(function (token) {
      const mit = findMit(token, library);
      if (mit) {
        add(mit.name, mit.type, resolveMitValue(mit, damageType), 'mit:' + mit.id);
        return;
      }

      // 容错：没有分隔符的“血仇牵制”“血仇10%牵制10%”也能识别出库里的名字
      const embedded = matchEmbedded(token, library);
      if (embedded) {
        embedded.found.forEach(function (mit) {
          add(mit.name, mit.type, resolveMitValue(mit, damageType), 'mit:' + mit.id);
        });
        const leftover = embedded.remainder.replace(/\d+(?:\.\d+)?%?/g, '').trim();
        if (leftover) out.unknown.push(leftover);
        return;
      }

      const named = token.match(/^(.+?)(\d+(?:\.\d+)?)%$/);
      if (named) {
        const name = named[1].trim();
        const value = parseFloat(named[2]);
        const found = findMit(name, library);
        if (found) add(found.name, found.type, resolveMitValue(found, damageType), 'mit:' + found.id);
        else add(name, 'percent', value, 'anon:' + normalizedName(name));
        return;
      }

      const plain = token.match(/^(\d+(?:\.\d+)?)%?$/);
      if (plain) {
        const value = parseFloat(plain[1]);
        add(plain[1] + '%', 'percent', value, 'anon:%' + plain[1]);
        return;
      }

      out.unknown.push(token);
    });

    return out;
  }

  function dedupeByName(list) {
    const map = new Map();
    (list || []).forEach(function (item) {
      const key = normalizedName(item.name);
      const prev = map.get(key);
      if (!prev || Number(item.value) > Number(prev.value)) map.set(key, item);
    });
    return Array.from(map.values());
  }

  function percentMultiplier(list) {
    return (list || []).reduce(function (mul, item) {
      const value = Math.min(100, Math.max(0, Number(item.value) || 0));
      return mul * (1 - value / 100);
    }, 1);
  }

  function shieldTotal(list) {
    return (list || []).reduce(function (sum, item) {
      return sum + Math.max(0, Number(item.value) || 0);
    }, 0);
  }

  function computeRow(dungeon, rowIndex, shieldMap) {
    const row = dungeon.rows[rowIndex];
    if (!row) return null;
    const damage = Math.max(0, Number(row.damage) || 0);

    const rawHealerPercent = [];
    ['col5', 'col6'].forEach(function (col) {
      activePercentCasts(dungeon, col, rowIndex).forEach(function (entry) {
        rawHealerPercent.push({
          name: entry.skill.name,
          value: Math.max(0, Number(entry.skill.value) || 0),
          source: col,
          skillId: entry.skill.id
        });
      });
    });

    const healerPercent = dedupeByName(rawHealerPercent);
    const parsed = parseCommonMitText(row.otherMitText, dungeon.snapshot.commonMits, row.damageType);
    const commonPercent = dedupeByName(parsed.percent);
    const allPercent = dedupeByName(healerPercent.concat(commonPercent));

    const healerMul = percentMultiplier(healerPercent);
    const commonMul = percentMultiplier(commonPercent);
    const allMul = percentMultiplier(allPercent);

    const healerShieldItems = [];
    [['col5', shieldMap && shieldMap.col5], ['col6', shieldMap && shieldMap.col6]].forEach(function (pair) {
      const entry = pair[1] && pair[1].get(rowIndex);
      if (entry && entry.items) healerShieldItems.push.apply(healerShieldItems, entry.items);
    });
    const commonShieldItems = parsed.shield.slice();
    const healerShieldTotal = shieldTotal(healerShieldItems);
    const commonShieldTotal = shieldTotal(commonShieldItems);

    const after7 = damage * healerMul;
    const after8 = damage * allMul;
    const healerAbsorbed = Math.min(healerShieldTotal, after7);
    const commonAbsorbed = Math.min(commonShieldTotal, Math.max(0, after8 - healerShieldTotal));
    const final7 = Math.max(0, after7 - healerShieldTotal);
    const final8 = Math.max(0, after8 - healerShieldTotal - commonShieldTotal);

    return {
      rowIndex: rowIndex,
      time: row.time,
      damageType: row.damageType || '',
      damage: damage,
      healerPercent: healerPercent,
      commonPercent: commonPercent,
      allPercent: allPercent,
      healerMul: healerMul,
      commonMul: commonMul,
      allMul: allMul,
      healerShieldItems: healerShieldItems,
      commonShieldItems: commonShieldItems,
      healerShieldTotal: healerShieldTotal,
      commonShieldTotal: commonShieldTotal,
      healerAbsorbed: healerAbsorbed,
      commonAbsorbed: commonAbsorbed,
      after7: after7,
      after8: after8,
      final7: final7,
      final8: final8,
      unknown: parsed.unknown.slice()
    };
  }

  function computeAll(dungeon) {
    const shieldMap = buildShieldMap(dungeon);
    const results = (dungeon.rows || []).map(function (_, i) {
      return computeRow(dungeon, i, shieldMap);
    });

    const totals = {
      original: 0,
      final7: 0,
      final8: 0,
      reduction7: 0,
      reduction8: 0,
      healerShield: 0,
      commonShield: 0
    };
    results.forEach(function (r) {
      if (!r) return;
      totals.original += r.damage;
      totals.final7 += r.final7;
      totals.final8 += r.final8;
      totals.healerShield += r.healerAbsorbed;
      totals.commonShield += r.commonAbsorbed;
    });
    if (totals.original > 0) {
      totals.reduction7 = (1 - totals.final7 / totals.original) * 100;
      totals.reduction8 = (1 - totals.final8 / totals.original) * 100;
    }

    const conflicts = [validateColumn(dungeon, 'col5'), validateColumn(dungeon, 'col6')]
      .filter(function (c) { return !c.ok; });

    return { results: results, shieldMap: shieldMap, totals: totals, conflicts: conflicts };
  }

  function commonMitSummary(parsed) {
    if (!parsed) return null;
    if (!parsed.percent.length && !parsed.shield.length && !parsed.unknown.length) return null;
    const mul = percentMultiplier(parsed.percent);
    return {
      percent: (1 - mul) * 100,
      shield: shieldTotal(parsed.shield),
      unknown: parsed.unknown.slice(),
      percentItems: parsed.percent.slice(),
      shieldItems: parsed.shield.slice()
    };
  }

  function breakdownText(r) {
    if (!r) return '';
    const lines = [];
    if (r.damageType) lines.push('伤害类型：' + r.damageType);
    lines.push('原始伤害：' + util.formatNumber(r.damage));
    if (r.healerPercent.length) {
      lines.push('奶职百分比：' + r.healerPercent.map(function (p) { return p.name + ' ' + p.value + '%'; }).join('、') +
        ' → ×' + r.healerMul.toFixed(3));
    }
    lines.push('仅奶职减伤后：' + util.formatNumber(r.after7));
    if (r.healerShieldTotal > 0) {
      lines.push('奶职护盾：' + r.healerShieldItems.map(function (s) { return s.name + ' ' + util.formatNumber(s.value); }).join('、') +
        ' → 提供 ' + util.formatNumber(r.healerShieldTotal) + '，抵扣 ' + util.formatNumber(r.healerAbsorbed));
    }
    lines.push('第九列：' + util.formatNumber(r.final7));
    if (r.commonPercent.length) {
      lines.push('其他百分比：' + r.commonPercent.map(function (p) { return p.name + ' ' + p.value + '%'; }).join('、') +
        ' → ×' + r.commonMul.toFixed(3));
    }
    lines.push('奶职+其他百分比后：' + util.formatNumber(r.after8));
    if (r.commonShieldTotal > 0) {
      lines.push('其他护盾：' + r.commonShieldItems.map(function (s) { return s.name + ' ' + util.formatNumber(s.value); }).join('、') +
        ' → 提供 ' + util.formatNumber(r.commonShieldTotal) + '，抵扣 ' + util.formatNumber(r.commonAbsorbed));
    }
    lines.push('第十列：' + util.formatNumber(r.final8));
    if (r.unknown.length) lines.push('未识别：' + r.unknown.join('、'));
    return lines.join('\n');
  }

  NZ.engine = {
    jobSkills: jobSkills,
    collectCasts: collectCasts,
    isSelected: isSelected,
    skillStatus: skillStatus,
    validateColumn: validateColumn,
    activePercentCasts: activePercentCasts,
    buildShieldMap: buildShieldMap,
    parseCommonMitText: parseCommonMitText,
    resolveMitValue: resolveMitValue,
    computeRow: computeRow,
    computeAll: computeAll,
    commonMitSummary: commonMitSummary,
    breakdownText: breakdownText
  };
})(typeof window !== 'undefined' ? window : globalThis);
