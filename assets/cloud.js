(function (global) {
  'use strict';

  const NZ = (global.NZ = global.NZ || {});
  const CONFIG = global.NZ_CONFIG || {};
  const MOCK_KEY = 'ff14_workspace_mock_v1';
  const MOCK_ADMIN_KEY = 'ff14_workspace_mock_admin';
  let supabaseLibPromise = null;
  let supabaseClient = null;
  let supabaseClientPromise = null;

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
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

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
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
        throw new Error('还没有配置 Supabase：请先填写 assets/config.js');
      }
      const lib = await loadSupabaseLib();
      const client = lib.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
      supabaseClient = client;
      return client;
    })();

    return supabaseClientPromise;
  }

  function createSupabaseAdapter() {
    let currentRole = 'editor';
    let currentEmail = '';
    let client = null;

    async function ensureClient() {
      if (!client) client = await getSupabaseClient();
      return client;
    }

    async function init() {
      const c = await ensureClient();
      const sessionResult = await c.auth.getSession();
      if (sessionResult.error) throw new Error('读取登录状态失败：' + sessionResult.error.message);
      let session = sessionResult.data.session;

      if (!session) {
        // magic link 回来时，Supabase 需要一点时间从 URL 里恢复 session；
        // 不能立刻匿名登录，否则会把管理员登录状态覆盖掉。
        const authInUrl = /access_token=|refresh_token=|code=|error=/.test(location.hash + location.search);
        if (authInUrl) {
          await new Promise(function (resolve) { setTimeout(resolve, 400); });
          const retry = await c.auth.getSession();
          session = retry.data.session;
        }
      }

      if (!session) {
        const signIn = await c.auth.signInAnonymously();
        if (signIn.error) {
          throw new Error('匿名登录失败：' + signIn.error.message + '（请确认 Supabase 已开启 Anonymous sign-in）');
        }
        session = signIn.data.session;
      }

      currentEmail = (session && session.user && session.user.email) || '';
      const roleResult = await c.rpc('get_my_role');
      if (roleResult.error) throw new Error('读取权限失败：' + roleResult.error.message);
      currentRole = roleResult.data === 'admin' ? 'admin' : 'editor';
      return { mode: 'supabase', role: currentRole, email: currentEmail };
    }

    async function loadLibrary() {
      const c = await ensureClient();
      const result = await c.from('workspace_libraries').select('data').eq('id', 'default').maybeSingle();
      if (result.error) throw new Error('读取技能库失败：' + result.error.message);
      return result.data ? result.data.data : null;
    }

    async function saveLibrary(data) {
      const c = await ensureClient();
      const result = await c.rpc('save_workspace_library', { p_data: data });
      if (result.error) throw new Error('保存技能库失败：' + result.error.message);
    }

    async function listPlans() {
      const c = await ensureClient();
      const result = await c.from('plans')
        .select('id,name,snapshot,updated_at')
        .order('updated_at', { ascending: false });
      if (result.error) throw new Error('读取轴列表失败：' + result.error.message);
      return result.data || [];
    }

    async function createPlan(name, data) {
      const c = await ensureClient();
      const result = await c.rpc('create_workspace_plan', { p_name: name, p_data: data });
      if (result.error) throw new Error('创建轴失败：' + result.error.message);
      return result.data;
    }

    async function deletePlan(planId) {
      const c = await ensureClient();
      const result = await c.rpc('delete_workspace_plan', { p_plan_id: planId });
      if (result.error) throw new Error('删除轴失败：' + result.error.message);
    }

    async function loadPlan(planId) {
      const c = await ensureClient();
      const result = await c.from('plans').select('id,name,snapshot,updated_at').eq('id', planId).single();
      if (result.error) throw new Error('读取轴失败：' + result.error.message);
      return result.data;
    }

    async function loadOps(planId) {
      const c = await ensureClient();
      const result = await c.from('plan_ops')
        .select('seq,op_id,op_type,payload,created_at')
        .eq('plan_id', planId)
        .order('seq', { ascending: true });
      if (result.error) throw new Error('读取操作记录失败：' + result.error.message);
      return result.data || [];
    }

    async function appendOp(planId, opId, opType, payload) {
      const c = await ensureClient();
      const result = await c.rpc('append_workspace_op', {
        p_plan_id: planId,
        p_op_id: opId,
        p_op_type: opType,
        p_payload: payload
      });
      if (result.error) throw new Error('同步失败：' + result.error.message);
      if (result.data == null) throw new Error('同步失败：服务器没有返回操作序号');
      return Number(result.data);
    }

    async function sendMagicLink(email) {
      const c = await ensureClient();
      const redirect = location.href.split('?')[0].split('#')[0];
      // 先清掉匿名 session，避免 magic link 登录和匿名身份混在一起。
      await c.auth.signOut();
      const result = await c.auth.signInWithOtp({
        email: email,
        options: { emailRedirectTo: redirect }
      });
      if (result.error) throw new Error('发送登录邮件失败：' + result.error.message);
    }

    async function signOut() {
      const c = await ensureClient();
      await c.auth.signOut();
      currentEmail = '';
      currentRole = 'editor';
      await c.auth.signInAnonymously().catch(function () { /* reload will retry */ });
    }

    function subscribePlan(planId, onOp, onStatus) {
      let channel = null;
      let closed = false;
      ensureClient().then(function (c) {
        if (closed) return;
        channel = c.channel('workspace-plan-' + planId);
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
      }).catch(function () { onStatus('offline'); });

      return function () {
        closed = true;
        if (channel && client) {
          try { client.removeChannel(channel); } catch (err) { /* ignore */ }
        }
      };
    }

    function subscribePlans(onChange) {
      let channel = null;
      let closed = false;
      ensureClient().then(function (c) {
        if (closed) return;
        channel = c.channel('workspace-plans');
        channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'plans' }, onChange);
        channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'plans' }, onChange);
        channel.subscribe();
      }).catch(function () { /* ignore */ });
      return function () {
        closed = true;
        if (channel && client) {
          try { client.removeChannel(channel); } catch (err) { /* ignore */ }
        }
      };
    }

    function subscribeLibrary(onChange) {
      let channel = null;
      let closed = false;
      ensureClient().then(function (c) {
        if (closed) return;
        channel = c.channel('workspace-library');
        channel.on('postgres_changes', { event: '*', schema: 'public', table: 'workspace_libraries' }, onChange);
        channel.subscribe();
      }).catch(function () { /* ignore */ });
      return function () {
        closed = true;
        if (channel && client) {
          try { client.removeChannel(channel); } catch (err) { /* ignore */ }
        }
      };
    }

    return {
      mode: 'supabase',
      init: init,
      getRole: function () { return currentRole; },
      getEmail: function () { return currentEmail; },
      loadLibrary: loadLibrary,
      saveLibrary: saveLibrary,
      listPlans: listPlans,
      createPlan: createPlan,
      deletePlan: deletePlan,
      loadPlan: loadPlan,
      loadOps: loadOps,
      appendOp: appendOp,
      sendMagicLink: sendMagicLink,
      signOut: signOut,
      subscribePlan: subscribePlan,
      subscribePlans: subscribePlans,
      subscribeLibrary: subscribeLibrary
    };
  }

  function defaultLibrary() {
    if (NZ.data && NZ.data.createDefaultDB) {
      return NZ.data.snapshotFrom(NZ.data.createDefaultDB());
    }
    return { jobs: {}, commonMits: [] };
  }

  function readMock() {
    try {
      const raw = global.localStorage.getItem(MOCK_KEY);
      if (raw) return JSON.parse(raw);
    } catch (err) { /* ignore */ }
    return {
      library: defaultLibrary(),
      plans: {},
      ops: {},
      nextSeq: 0
    };
  }

  function writeMock(value) {
    global.localStorage.setItem(MOCK_KEY, JSON.stringify(value));
  }

  function broadcast(name, message) {
    try {
      const bc = new BroadcastChannel(name);
      bc.postMessage(message);
      bc.close();
    } catch (err) { /* ignore */ }
  }

  function createMockAdapter() {
    const listeners = [];
    const mockAdmin = function () {
      try { return global.localStorage.getItem(MOCK_ADMIN_KEY) === '1'; } catch (err) { return false; }
    };
    const role = function () { return mockAdmin() ? 'admin' : 'editor'; };
    const allowed = function (opType) {
      if (mockAdmin()) return true;
      return ['set_cast', 'remove_cast', 'set_other_mit_text', 'set_binding'].indexOf(opType) >= 0;
    };

    return {
      mode: 'mock',
      init: async function () {
        return { mode: 'mock', role: role(), email: '' };
      },
      getRole: role,
      getEmail: function () { return ''; },
      loadLibrary: async function () {
        const state = readMock();
        return state.library || defaultLibrary();
      },
      saveLibrary: async function (data) {
        if (!mockAdmin()) throw new Error('只有管理员可以编辑技能库');
        const state = readMock();
        state.library = deepClone(data);
        writeMock(state);
        broadcast('ff14-workspace-library', { type: 'library' });
        return true;
      },
      listPlans: async function () {
        const state = readMock();
        return Object.keys(state.plans || {}).map(function (id) {
          return Object.assign({ id: id }, state.plans[id]);
        }).sort(function (a, b) {
          return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
        });
      },
      createPlan: async function (name, data) {
        if (!mockAdmin()) throw new Error('只有管理员可以创建轴');
        const state = readMock();
        const id = uid('mockplan');
        state.plans = state.plans || {};
        state.plans[id] = { name: name, snapshot: deepClone(data), updated_at: new Date().toISOString() };
        state.ops = state.ops || {};
        state.ops[id] = [];
        writeMock(state);
        broadcast('ff14-workspace-plans', { type: 'plans' });
        return id;
      },
      deletePlan: async function (planId) {
        if (!mockAdmin()) throw new Error('只有管理员可以删除轴');
        const state = readMock();
        delete state.plans[planId];
        delete state.ops[planId];
        writeMock(state);
        broadcast('ff14-workspace-plans', { type: 'plans' });
      },
      loadPlan: async function (planId) {
        const state = readMock();
        const plan = state.plans && state.plans[planId];
        if (!plan) throw new Error('轴不存在');
        return Object.assign({ id: planId }, plan);
      },
      loadOps: async function (planId) {
        const state = readMock();
        return ((state.ops && state.ops[planId]) || []).slice();
      },
      appendOp: async function (planId, opId, opType, payload) {
        if (!allowed(opType)) throw new Error('没有权限执行这个操作');
        const state = readMock();
        if (!state.plans || !state.plans[planId]) throw new Error('轴不存在');
        state.ops = state.ops || {};
        state.ops[planId] = state.ops[planId] || [];
        const seq = state.ops[planId].length + 1;
        const op = {
          seq: seq,
          op_id: opId,
          op_type: opType,
          payload: deepClone(payload),
          created_at: new Date().toISOString()
        };
        state.ops[planId].push(op);
        state.plans[planId].updated_at = op.created_at;
        writeMock(state);
        broadcast('ff14-workspace-plan-' + planId, { type: 'op', op: op });
        return seq;
      },
      sendMagicLink: async function () {
        global.localStorage.setItem(MOCK_ADMIN_KEY, '1');
        throw new Error('本机模拟模式：已切换为模拟管理员，请刷新页面');
      },
      signOut: async function () {
        global.localStorage.removeItem(MOCK_ADMIN_KEY);
      },
      subscribePlan: function (planId, onOp, onStatus) {
        let bc = null;
        try {
          bc = new BroadcastChannel('ff14-workspace-plan-' + planId);
          bc.onmessage = function (event) {
            if (event.data && event.data.type === 'op') onOp(event.data.op);
          };
        } catch (err) { /* ignore */ }
        onStatus('online');
        return function () { if (bc) bc.close(); };
      },
      subscribePlans: function (onChange) {
        let bc = null;
        try {
          bc = new BroadcastChannel('ff14-workspace-plans');
          bc.onmessage = function (event) { if (event.data && event.data.type === 'plans') onChange(); };
        } catch (err) { /* ignore */ }
        listeners.push(bc);
        return function () { if (bc) bc.close(); };
      },
      subscribeLibrary: function (onChange) {
        let bc = null;
        try {
          bc = new BroadcastChannel('ff14-workspace-library');
          bc.onmessage = function (event) { if (event.data && event.data.type === 'library') onChange(); };
        } catch (err) { /* ignore */ }
        return function () { if (bc) bc.close(); };
      }
    };
  }

  async function createWorkspaceAdapter(options) {
    if (options && options.mock) return createMockAdapter();
    if (!hasSupabaseConfig()) return createMockAdapter();
    return createSupabaseAdapter();
  }

  function applyOp(plan, op) {
    if (!plan) return plan;
    const type = op && (op.op_type || op.type);
    const payload = (op && op.payload) || {};

    if (type === 'replace_plan') {
      const next = deepClone(payload.plan || {});
      if (!next.name) next.name = plan.name || '未命名轴';
      if (!Array.isArray(next.rows)) next.rows = [];
      return next;
    }
    if (type === 'set_name') {
      plan.name = String(payload.name || plan.name || '未命名轴');
      return plan;
    }
    if (type === 'set_binding') {
      const col = payload.col === 'col6' ? 'col6' : 'col5';
      if (!plan.bindings) plan.bindings = { col5: 'whm', col6: 'sch' };
      plan.bindings[col] = String(payload.jobId || plan.bindings[col]);
      (plan.rows || []).forEach(function (row) {
        if (!row.assignments) row.assignments = { col5: [], col6: [] };
        row.assignments[col] = [];
      });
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
    createWorkspaceAdapter: createWorkspaceAdapter,
    applyOp: applyOp,
    deepClone: deepClone,
    randomUuid: randomUuid,
    loadSupabaseLib: loadSupabaseLib,
    MOCK_KEY: MOCK_KEY,
    MOCK_ADMIN_KEY: MOCK_ADMIN_KEY
  };
})(typeof window !== 'undefined' ? window : globalThis);
