(function (global) {
  'use strict';

  const NZ = (global.NZ = global.NZ || {});
  const CONFIG = global.NZ_CONFIG || {};
  const MOCK_KEY = 'ff14_naizhou_shared_mock_v1';
  let supabaseLibPromise = null;
  let supabaseClient = null;
  let supabaseClientPromise = null;

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function uid(prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + rand;
  }

  function randomToken() {
    const bytes = new Uint8Array(24);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.from(bytes).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function randomUuid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    const hex = [];
    for (let i = 0; i < 32; i++) hex.push(Math.floor(Math.random() * 16).toString(16));
    return hex.slice(0, 8).join('') + '-' +
      hex.slice(8, 12).join('') + '-' +
      hex.slice(12, 16).join('') + '-' +
      hex.slice(16, 20).join('') + '-' +
      hex.slice(20).join('');
  }

  function hasSupabaseConfig() {
    return !!(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
  }

  function loadSupabaseLib() {
    if (global.supabase && global.supabase.createClient) return Promise.resolve(global.supabase);
    if (supabaseLibPromise) return supabaseLibPromise;
    supabaseLibPromise = new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = CONFIG.supabaseLibUrl || 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      script.async = true;
      script.onload = function () {
        if (global.supabase && global.supabase.createClient) resolve(global.supabase);
        else reject(new Error('Supabase 库加载后没有找到 createClient'));
      };
      script.onerror = function () {
        reject(new Error('Supabase 库加载失败，请检查网络或 config.js 里的 supabaseLibUrl'));
      };
      document.head.appendChild(script);
    });
    return supabaseLibPromise;
  }

  async function getSupabaseClient() {
    if (supabaseClient) return supabaseClient;
    if (supabaseClientPromise) return supabaseClientPromise;

    supabaseClientPromise = (async function () {
      if (!hasSupabaseConfig()) {
        throw new Error('还没有配置 Supabase：请先填写 assets/config.js 里的 supabaseUrl 和 supabaseAnonKey');
      }
      const lib = await loadSupabaseLib();
      const client = lib.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true }
      });

      const sessionResult = await client.auth.getSession();
      if (sessionResult.error) throw new Error('读取登录状态失败：' + sessionResult.error.message);
      if (!sessionResult.data.session) {
        const signIn = await client.auth.signInAnonymously();
        if (signIn.error) {
          throw new Error('匿名登录失败：' + signIn.error.message + '（请确认 Supabase 已开启 Anonymous sign-in）');
        }
      }
      supabaseClient = client;
      return client;
    })();

    return supabaseClientPromise;
  }

  function createSupabaseAdapter() {
    return {
      mode: 'supabase',
      async createPlan(options) {
        const client = await getSupabaseClient();
        const result = await client.rpc('create_shared_plan', {
          p_name: options.name,
          p_snapshot: options.data,
          p_display_name: options.displayName || '玩家'
        });
        if (result.error) throw new Error('创建共享失败：' + result.error.message);
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        if (!row) throw new Error('创建共享失败：云端没有返回计划');
        return {
          mode: 'supabase',
          planId: row.plan_id,
          editToken: row.edit_token,
          viewToken: row.view_token
        };
      },

      async joinPlan(options) {
        const client = await getSupabaseClient();
        const result = await client.rpc('join_shared_plan', {
          p_plan_id: options.planId,
          p_token: options.token,
          p_display_name: options.displayName || '玩家'
        });
        if (result.error) throw new Error('加入共享失败：' + result.error.message);
        const raw = Array.isArray(result.data) ? result.data[0] : result.data;
        const role = typeof raw === 'string' ? raw : (raw && raw.role) || 'viewer';
        return { mode: 'supabase', role: role };
      },

      async loadPlan(planId) {
        const client = await getSupabaseClient();
        const result = await client.from('plans').select('name,snapshot').eq('id', planId).single();
        if (result.error) throw new Error('读取共享轴失败：' + result.error.message);
        return { name: result.data.name, snapshot: result.data.snapshot };
      },

      async loadOps(planId) {
        const client = await getSupabaseClient();
        const result = await client.from('plan_ops')
          .select('seq,op_id,op_type,payload,created_at')
          .eq('plan_id', planId)
          .order('seq', { ascending: true });
        if (result.error) throw new Error('读取操作记录失败：' + result.error.message);
        return result.data || [];
      },

      async appendOp(planId, opId, opType, payload) {
        const client = await getSupabaseClient();
        const result = await client.rpc('append_plan_op', {
          p_plan_id: planId,
          p_op_id: opId,
          p_op_type: opType,
          p_payload: payload
        });
        if (result.error) throw new Error('同步失败：' + result.error.message);
        if (result.data == null) throw new Error('同步失败：服务器没有返回操作序号');
        return { seq: Number(result.data) };
      },

      subscribe(planId, onOp, onStatus) {
        let channel = null;
        let closed = false;
        getSupabaseClient().then(function (client) {
          if (closed) return;
          channel = client.channel('plan-ops-' + planId);
          channel.on('postgres_changes', {
            event: 'INSERT',
            schema: 'public',
            table: 'plan_ops',
            filter: 'plan_id=eq.' + planId
          }, function (payload) {
            if (payload && payload.new) onOp(payload.new);
          });
          channel.subscribe(function (status) {
            if (status === 'SUBSCRIBED') onStatus('online');
            else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') onStatus('offline');
            else onStatus('connecting');
          });
        }).catch(function (err) {
          onStatus('offline');
          console.error(err);
        });

        return function () {
          closed = true;
          if (channel && supabaseClient) {
            try { supabaseClient.removeChannel(channel); } catch (err) { /* ignore */ }
          }
        };
      },

      async resetLinks(planId) {
        const client = await getSupabaseClient();
        const result = await client.rpc('reset_plan_links', { p_plan_id: planId });
        if (result.error) throw new Error('重置链接失败：' + result.error.message);
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        if (!row) throw new Error('重置链接失败：云端没有返回新链接');
        return { editToken: row.edit_token, viewToken: row.view_token };
      }
    };
  }

  function readMock() {
    try {
      const raw = global.localStorage.getItem(MOCK_KEY);
      if (raw) return JSON.parse(raw);
    } catch (err) { /* ignore */ }
    return { plans: {}, ops: {}, seq: 0 };
  }

  function writeMock(state) {
    global.localStorage.setItem(MOCK_KEY, JSON.stringify(state));
  }

  function createMockAdapter() {
    return {
      mode: 'mock',
      async createPlan(options) {
        const state = readMock();
        const planId = uid('mockplan');
        const editToken = randomToken();
        const viewToken = randomToken();
        if (!state.plans) state.plans = {};
        if (!state.ops) state.ops = {};
        state.plans[planId] = {
          name: options.name,
          snapshot: deepClone(options.data),
          editToken: editToken,
          viewToken: viewToken,
          createdAt: Date.now()
        };
        state.ops[planId] = [];
        writeMock(state);
        return { mode: 'mock', planId: planId, editToken: editToken, viewToken: viewToken };
      },

      async joinPlan(options) {
        const state = readMock();
        const plan = state.plans && state.plans[options.planId];
        if (!plan) throw new Error('找不到这份共享轴（本机模拟数据）');
        let role = '';
        if (plan.editToken === options.token) role = 'editor';
        else if (plan.viewToken === options.token) role = 'viewer';
        if (!role) throw new Error('链接无效或已经重置');
        return { mode: 'mock', role: role };
      },

      async loadPlan(planId) {
        const state = readMock();
        const plan = state.plans && state.plans[planId];
        if (!plan) throw new Error('找不到这份共享轴（本机模拟数据）');
        return { name: plan.name, snapshot: plan.snapshot };
      },

      async loadOps(planId) {
        const state = readMock();
        return ((state.ops && state.ops[planId]) || []).slice();
      },

      async appendOp(planId, opId, opType, payload) {
        const state = readMock();
        if (!state.ops) state.ops = {};
        if (!state.ops[planId]) state.ops[planId] = [];
        const seq = state.ops[planId].length + 1;
        const op = {
          seq: seq,
          op_id: opId,
          op_type: opType,
          payload: deepClone(payload),
          created_at: new Date().toISOString()
        };
        state.ops[planId].push(op);
        writeMock(state);
        try {
          const bc = new BroadcastChannel('ff14_shared_' + planId);
          bc.postMessage({ type: 'op', op: op });
          bc.close();
        } catch (err) { /* ignore */ }
        return { seq: seq };
      },

      subscribe(planId, onOp, onStatus) {
        let bc = null;
        const seen = new Set();
        const storageHandler = function (event) {
          if (event.key !== MOCK_KEY) return;
          const state = readMock();
          const ops = (state.ops && state.ops[planId]) || [];
          ops.forEach(function (op) {
            if (!seen.has(op.seq)) {
              seen.add(op.seq);
              onOp(op);
            }
          });
        };
        try {
          bc = new BroadcastChannel('ff14_shared_' + planId);
          bc.onmessage = function (event) {
            if (event.data && event.data.type === 'op' && event.data.op) onOp(event.data.op);
          };
        } catch (err) { /* fallback to storage events */ }
        global.addEventListener('storage', storageHandler);
        onStatus('online');
        return function () {
          if (bc) bc.close();
          global.removeEventListener('storage', storageHandler);
        };
      },

      async resetLinks(planId) {
        const state = readMock();
        const plan = state.plans && state.plans[planId];
        if (!plan) throw new Error('找不到这份共享轴（本机模拟数据）');
        plan.editToken = randomToken();
        plan.viewToken = randomToken();
        writeMock(state);
        return { editToken: plan.editToken, viewToken: plan.viewToken };
      }
    };
  }

  async function createAdapter(options) {
    const forceMock = !!(options && options.mock);
    if (forceMock || !hasSupabaseConfig()) return createMockAdapter();
    return createSupabaseAdapter();
  }

  function applyOp(plan, op) {
    if (!plan) return plan;
    const type = op && (op.op_type || op.type);
    const payload = (op && op.payload) || {};

    if (type === 'replace_plan') {
      const next = deepClone(payload.plan || {});
      if (!next.name) next.name = plan.name || '共享轴';
      if (!Array.isArray(next.rows)) next.rows = [];
      return next;
    }

    if (type === 'set_name') {
      plan.name = String(payload.name || plan.name || '共享轴');
      return plan;
    }

    if (type === 'set_cast' || type === 'remove_cast' || type === 'set_other_mit_text') {
      const rows = Array.isArray(plan.rows) ? plan.rows : [];
      const row = rows.find(function (item) { return item.id === payload.rowId; });
      if (!row) return plan;
      if (!row.assignments) row.assignments = { col5: [], col6: [] };

      if (type === 'set_other_mit_text') {
        row.otherMitText = String(payload.text || '');
        return plan;
      }

      const col = payload.col === 'col6' ? 'col6' : 'col5';
      const list = Array.isArray(row.assignments[col]) ? row.assignments[col] : [];
      if (type === 'remove_cast') {
        row.assignments[col] = list.filter(function (item) { return item.skillId !== payload.skillId; });
        return plan;
      }

      const skillId = String(payload.skillId || '');
      if (!skillId) return plan;
      const castTime = Number(payload.castTime);
      const time = isFinite(castTime) ? castTime : (Number(row.time) || 0);
      const existing = list.find(function (item) { return item.skillId === skillId; });
      if (existing) existing.castTime = time;
      else list.push({ skillId: skillId, castTime: time });
      row.assignments[col] = list;
      return plan;
    }

    return plan;
  }

  NZ.cloud = {
    hasSupabaseConfig: hasSupabaseConfig,
    createAdapter: createAdapter,
    applyOp: applyOp,
    deepClone: deepClone,
    randomToken: randomToken,
    randomUuid: randomUuid,
    loadSupabaseLib: loadSupabaseLib,
    MOCK_KEY: MOCK_KEY
  };
})(typeof window !== 'undefined' ? window : globalThis);
