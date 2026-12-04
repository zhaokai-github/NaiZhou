(function () {
  'use strict';

  const NZ = window.NZ;
  const util = NZ.util;
  const data = NZ.data;
  const engine = NZ.engine;
  const esc = util.escapeHtml;

  const TABS = [
    { id: 'home', label: '轴列表' },
    { id: 'plan', label: '排轴' },
    { id: 'jobs', label: '职业库', admin: true },
    { id: 'mits', label: '常用减伤库', admin: true }
  ];

  const state = {
    db: null,
    tab: 'home',
    activeJobId: 'whm',
    modal: null,
    modalJustOpened: false,
    lastRenderedTab: null,
    pickerSearch: '',
    pickerTime: 0,
    pickerTimeRaw: '00:00',
    commonPicker: null,
    shared: null,
    workspace: {
      loading: true,
      error: '',
      role: 'editor',
      email: '',
      adapter: null,
      plans: [],
      library: null
    },
    storageOk: true,
    saveErrorShown: false,
    timelineImport: null,
    skillImport: null,
    mitImport: null
  };

  /* ------------------------------------------------------------------ */
  /* boot                                                               */
  /* ------------------------------------------------------------------ */

  function init() {
    state.db = data.loadDB();
    state.activeJobId = state.db.ui.activeJobId || 'whm';
    state.storageOk = data.storageAvailable();
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', onKeydown);
    window.addEventListener('error', function (event) {
      if (state.tab) toast('页面出错：' + (event.message || '未知错误'), 'error');
    });
    window.addEventListener('unhandledrejection', function (event) {
      const reason = event.reason;
      toast('操作失败：' + (reason && reason.message ? reason.message : String(reason)), 'error');
    });
    render();
    initWorkspace();
    if (location.search.indexOf('selftest') >= 0) {
      setTimeout(runSelfTest, 120);
    }
    window.NZ_APP = {
      getState: function () { return state; },
      getDB: function () { return state.db; },
      setDB: function (db) { state.db = data.normalizeDB(db); save(); render(); },
      render: render,
      addCast: addCast,
      removeCast: removeCast,
      openPicker: openPicker,
      getShared: function () { return state.shared; },
      getWorkspace: function () { return state.workspace; },
      openPlan: openWorkspacePlan,
      closePlan: closeWorkspacePlan,
      reloadPlans: reloadPlans,
      initWorkspace: initWorkspace,
      joinShared: doJoinShared,
      createShared: createSharedPlan,
      leaveShared: leaveSharedMode,
      getCurrentDungeon: currentDungeon,
      openTimelineImport: function (sheets, fileName) {
        const current = currentDungeon();
        state.timelineImport = {
          fileName: fileName || 'test.xlsx',
          sheets: sheets,
          sheetIndex: 0,
          headerRow: 0,
          mapping: { time: 0, skill: 1, effect: 2, damageType: 3, damage: 4, other: 5 },
          timeMode: 'auto',
          name: (fileName || '测试副本').replace(/\.[^.]+$/, ''),
          job5: current ? current.bindings.col5 : 'whm',
          job6: current ? current.bindings.col6 : 'sch',
          sort: true
        };
        autoDetectTimeline(state.timelineImport);
        openModal({ type: 'timeline-import' });
      },
      openSkillImport: function (jobId, sheets, fileName) {
        state.skillImport = {
          jobId: jobId,
          fileName: fileName || 'skills.xlsx',
          sheets: sheets,
          sheetIndex: 0,
          headerRow: 0,
          mapping: { name: 0, cd: 1, type: 2, value: 3, duration: 4, note: 5 },
          defaultType: 'percent',
          mode: 'replace'
        };
        autoDetectSkills(state.skillImport);
        openModal({ type: 'skill-import' });
      },
      openMitImport: function (sheets, fileName) {
        state.mitImport = {
          fileName: fileName || 'mits.xlsx',
          sheets: sheets,
          sheetIndex: 0,
          headerRow: 0,
          mapping: { name: 0, aliases: 1, type: 2, value: 3, typeValues: 4, note: 5 },
          defaultType: 'percent',
          mode: 'replace'
        };
        autoDetectMits(state.mitImport);
        openModal({ type: 'mit-import' });
      },
      confirmTimelineImport: confirmTimelineImport,
      confirmSkillImport: confirmSkillImport,
      confirmMitImport: confirmMitImport
    };
  }

  function save() {
    const result = data.saveDB(state.db);
    if (!result.ok) {
      state.storageOk = false;
      if (!state.saveErrorShown) {
        state.saveErrorShown = true;
        toast('浏览器不允许自动保存，请用“导出备份”保存数据', 'error');
      }
    } else {
      state.storageOk = true;
    }
  }

  function currentDungeon() {
    if (state.shared && state.shared.viewPlan) return state.shared.viewPlan;
    return null;
  }

  function isShared() {
    return !!(state.shared && state.shared.planId);
  }

  function isReadOnly() {
    return false;
  }

  function isAdmin() {
    return state.workspace && state.workspace.role === 'admin';
  }

  function attachLibrary(plan) {
    if (!plan) return plan;
    plan.snapshot = data.snapshotFrom(state.db);
    return plan;
  }

  function getDisplayName() {
    try {
      return window.localStorage.getItem('ff14_naizhou_display_name') || '';
    } catch (err) {
      return '';
    }
  }

  function setDisplayName(name) {
    try {
      window.localStorage.setItem('ff14_naizhou_display_name', String(name || '').slice(0, 40));
    } catch (err) { /* ignore */ }
  }

  function setDungeon(id) {
    state.db.ui.currentDungeonId = id;
    save();
    state.tab = 'plan';
    render();
  }

  function setTab(tab) {
    if (state.tab === tab) return;
    state.tab = tab;
    window.scrollTo(0, 0);
    render();
  }

  /* ------------------------------------------------------------------ */
  /* workspace boot / plans                                             */
  /* ------------------------------------------------------------------ */

  async function initWorkspace() {
    state.workspace.loading = true;
    state.workspace.error = '';
    render();

    try {
      const params = new URLSearchParams(location.search);
      const forceMock = params.get('mock') === '1';
      const adapter = await NZ.cloud.createWorkspaceAdapter({ mock: forceMock });
      state.workspace.adapter = adapter;
      const me = await adapter.init();
      state.workspace.role = me.role === 'admin' ? 'admin' : 'editor';
      state.workspace.email = me.email || '';
      if (state.workspace.email && state.workspace.role !== 'admin') {
        toast('这个邮箱还不是管理员；请先把邮箱加入 app_admins', 'error');
      }

      let library = await adapter.loadLibrary();
      if (!library) {
        if (isAdmin()) {
          library = data.snapshotFrom(state.db);
          await adapter.saveLibrary(library);
        }
      }
      if (library) {
        data.applyLibrary(state.db, library);
        state.workspace.library = library;
      }

      state.workspace.plans = await adapter.listPlans();
      state.workspace.loading = false;
      state.tab = 'home';

      subscribeWorkspace();

      const legacyPlan = params.get('p');
      if (legacyPlan) {
        openWorkspacePlan(legacyPlan).catch(function (err) {
          toast(err && err.message ? err.message : '打开轴失败', 'error');
        });
      }
      render();
    } catch (err) {
      state.workspace.loading = false;
      state.workspace.error = err && err.message ? err.message : String(err);
      render();
    }
  }

  function subscribeWorkspace() {
    const adapter = state.workspace.adapter;
    if (!adapter) return;
    if (state.workspace.unsubscribers) {
      state.workspace.unsubscribers.forEach(function (fn) {
        try { fn(); } catch (err) { /* ignore */ }
      });
    }
    state.workspace.unsubscribers = [
      adapter.subscribePlans(function () {
        reloadPlans();
      }),
      adapter.subscribeLibrary(function () {
        reloadLibrary();
      })
    ];
  }

  async function reloadPlans() {
    if (!state.workspace.adapter || state.workspace.loading) return;
    try {
      state.workspace.plans = await state.workspace.adapter.listPlans();
      if (state.tab === 'home') render();
    } catch (err) { /* keep old list */ }
  }

  async function reloadLibrary() {
    if (!state.workspace.adapter || state.workspace.loading) return;
    try {
      const library = await state.workspace.adapter.loadLibrary();
      if (!library) return;
      data.applyLibrary(state.db, library);
      state.workspace.library = library;
      if (state.shared) {
        attachLibrary(state.shared.basePlan);
        rebuildSharedView();
      }
      render();
      refreshOpenPickerList();
    } catch (err) {
      toast('读取技能库失败：' + (err && err.message ? err.message : err), 'error');
    }
  }

  async function openWorkspacePlan(planId) {
    const adapter = state.workspace.adapter;
    if (!adapter) throw new Error('工作区还没有准备好');
    if (!state.workspace.library) throw new Error('管理员还没有发布云端技能库');
    const plan = await adapter.loadPlan(planId);
    const ops = await adapter.loadOps(planId);
    let base = NZ.cloud.deepClone(plan.snapshot || {});
    base.name = plan.name || base.name || '未命名轴';
    if (!base.bindings) base.bindings = { col5: 'whm', col6: 'sch' };
    if (!Array.isArray(base.rows)) base.rows = [];
    let lastSeq = 0;
    (ops || []).slice().sort(function (a, b) { return Number(a.seq) - Number(b.seq); }).forEach(function (op) {
      const seq = Number(op.seq);
      if (isFinite(seq) && seq > lastSeq) lastSeq = seq;
      base = NZ.cloud.applyOp(base, op);
    });
    attachLibrary(base);

    if (state.shared && state.shared.unsubscribe) {
      try { state.shared.unsubscribe(); } catch (err) { /* ignore */ }
    }

    state.shared = {
      adapter: adapter,
      planId: planId,
      role: state.workspace.role,
      basePlan: base,
      viewPlan: NZ.cloud.deepClone(base),
      pending: [],
      lastSeq: lastSeq,
      status: 'online',
      mode: adapter.mode,
      unsubscribe: null,
      reloading: false
    };
    state.tab = 'plan';
    subscribeShared();
    render();
  }

  function closeWorkspacePlan() {
    if (state.shared && state.shared.unsubscribe) {
      try { state.shared.unsubscribe(); } catch (err) { /* ignore */ }
    }
    state.shared = null;
    state.tab = 'home';
    render();
  }

  function persistLibrary() {
    if (!isAdmin() || !state.workspace.adapter) return;
    state.workspace.adapter.saveLibrary(data.snapshotFrom(state.db)).then(function () {
      state.workspace.library = data.snapshotFrom(state.db);
      if (state.shared) {
        attachLibrary(state.shared.basePlan);
        rebuildSharedView();
        render();
      }
    }).catch(function (err) {
      toast('技能库保存失败：' + (err && err.message ? err.message : err), 'error');
    });
  }

  /* ------------------------------------------------------------------ */
  /* shared plan engine                                                 */
  /* ------------------------------------------------------------------ */

  function sharedStatusLabel() {
    if (!state.shared) return '';
    const status = state.shared.status === 'online'
      ? '已同步'
      : state.shared.status === 'syncing'
        ? '同步中…'
        : state.shared.status === 'connecting'
          ? '连接中…'
          : '离线';
    return (isReadOnly() ? '只读 · ' : '') + status;
  }

  function updateSharedStatusDom() {
    const el = document.querySelector('[data-shared-status]');
    if (!el || !state.shared) return;
    el.textContent = sharedStatusLabel();
    el.className = 'shared-badge ' + state.shared.status;
  }

  function rebuildSharedView() {
    if (!state.shared) return;
    let view = NZ.cloud.deepClone(state.shared.basePlan);
    state.shared.pending.forEach(function (op) {
      view = NZ.cloud.applyOp(view, op);
    });
    attachLibrary(view);
    state.shared.viewPlan = view;
  }

  function refreshOpenPickerList() {
    if (!state.modal) return;
    if (state.modal.type === 'picker') {
      const list = document.getElementById('picker-list');
      if (list) list.innerHTML = renderPickerList();
    } else if (state.modal.type === 'common-picker') {
      const list = document.getElementById('common-picker-list');
      if (list) list.innerHTML = renderCommonPickerList();
    }
  }

  async function loadSharedBase(adapter, planId) {
    const plan = await adapter.loadPlan(planId);
    const ops = await adapter.loadOps(planId);
    let base = NZ.cloud.deepClone(plan.snapshot || {});
    base.name = plan.name || base.name || '共享轴';
    let lastSeq = 0;
    const opIds = new Set();
    (ops || []).slice().sort(function (a, b) {
      return Number(a.seq) - Number(b.seq);
    }).forEach(function (op) {
      const seq = Number(op.seq);
      if (isFinite(seq) && seq > lastSeq) lastSeq = seq;
      if (op.op_id) opIds.add(op.op_id);
      base = NZ.cloud.applyOp(base, op);
    });
    return { plan: base, lastSeq: lastSeq, opIds: opIds };
  }

  async function doJoinShared(planId, token, displayName, mock) {
    if (!planId || !token) throw new Error('共享链接缺少参数');
    if (!mock && !NZ.cloud.hasSupabaseConfig()) {
      throw new Error('还没有配置 Supabase，无法加入云端共享轴');
    }
    const adapter = await NZ.cloud.createAdapter({ mock: !!mock });
    const joined = await adapter.joinPlan({ planId: planId, token: token, displayName: displayName });
    const loaded = await loadSharedBase(adapter, planId);

    if (state.shared && state.shared.unsubscribe) {
      try { state.shared.unsubscribe(); } catch (err) { /* ignore */ }
    }

    state.shared = {
      adapter: adapter,
      planId: planId,
      token: token,
      role: joined.role,
      displayName: displayName,
      basePlan: loaded.plan,
      viewPlan: NZ.cloud.deepClone(loaded.plan),
      pending: [],
      lastSeq: loaded.lastSeq,
      status: 'online',
      mode: adapter.mode,
      unsubscribe: null,
      reloading: false
    };
    state.tab = 'plan';
    subscribeShared();
    render();
    toast('已加入共享轴（' + (joined.role === 'viewer' ? '只读' : '可编辑') + '）', 'success');
    return state.shared;
  }

  function subscribeShared() {
    if (!state.shared || state.shared.unsubscribe) return;
    const planId = state.shared.planId;
    state.shared.unsubscribe = state.shared.adapter.subscribePlan(
      planId,
      function (op) {
        if (!state.shared || state.shared.planId !== planId) return;
        handleSharedOp(op);
      },
      function (status) {
        if (!state.shared || state.shared.planId !== planId) return;
        handleSharedStatus(status);
      }
    );
    // 加载和订阅之间可能刚好有人写入；订阅完成后再补拉一次，避免漏掉最后一条。
    setTimeout(function () {
      if (state.shared && state.shared.planId === planId) reloadSharedBase();
    }, 500);
  }

  function handleSharedStatus(status) {
    if (!state.shared) return;
    const wasOffline = state.shared.status === 'offline' || state.shared.status === 'connecting';
    state.shared.status = status === 'online' ? 'online' : status === 'connecting' ? 'connecting' : 'offline';
    updateSharedStatusDom();
    if (status === 'online' && wasOffline) {
      setTimeout(reloadSharedBase, 300);
    }
  }

  function handleSharedOp(op) {
    if (!state.shared || !op) return;
    const seq = Number(op.seq);
    if (!isFinite(seq)) return;

    if (seq <= state.shared.lastSeq) {
      const staleIndex = state.shared.pending.findIndex(function (item) { return item.op_id === op.op_id; });
      if (staleIndex >= 0) {
        state.shared.pending.splice(staleIndex, 1);
        rebuildSharedView();
        render();
      }
      return;
    }

    if (seq > state.shared.lastSeq + 1) {
      reloadSharedBase();
      return;
    }

    const pendingIndex = state.shared.pending.findIndex(function (item) { return item.op_id === op.op_id; });
    if (pendingIndex >= 0) state.shared.pending.splice(pendingIndex, 1);

    if (op.op_type === 'replace_plan' && state.shared.pending.length) {
      state.shared.pending = [];
      toast('共享轴已被整份替换，未同步的本地改动已放弃', 'error');
    }

    state.shared.basePlan = NZ.cloud.applyOp(state.shared.basePlan, op);
    state.shared.lastSeq = seq;
    state.shared.status = 'online';
    rebuildSharedView();
    render();
    refreshOpenPickerList();
  }

  async function reloadSharedBase() {
    const shared = state.shared;
    if (!shared || shared.reloading) return;
    shared.reloading = true;
    try {
      const loaded = await loadSharedBase(shared.adapter, shared.planId);
      if (state.shared !== shared) return;
      shared.basePlan = loaded.plan;
      shared.lastSeq = loaded.lastSeq;
      shared.pending = shared.pending.filter(function (op) {
        return !loaded.opIds.has(op.op_id);
      });
      shared.status = 'online';
      rebuildSharedView();
      render();
      refreshOpenPickerList();
    } catch (err) {
      if (state.shared !== shared) return;
      shared.status = 'offline';
      updateSharedStatusDom();
      toast('重新同步失败：' + (err && err.message ? err.message : err), 'error');
    } finally {
      shared.reloading = false;
    }
  }

  function sharedSend(opType, payload, options) {
    if (!state.shared || isReadOnly()) return;
    if (options && options.clearPending) state.shared.pending = [];

    const opId = NZ.cloud.randomUuid();
    const payloadWithBy = Object.assign({}, payload, { _by: isAdmin() ? '管理员' : '访客' });
    const op = {
      op_id: opId,
      op_type: opType,
      payload: NZ.cloud.deepClone(payloadWithBy)
    };
    state.shared.pending.push(op);
    state.shared.status = 'syncing';
    updateSharedStatusDom();
    rebuildSharedView();

    const planId = state.shared.planId;
    state.shared.adapter.appendOp(planId, opId, opType, op.payload).then(function (res) {
      if (!state.shared || state.shared.planId !== planId) return;
      const seq = Number(res);
      if (!isFinite(seq)) throw new Error('同步失败：无效的操作序号');

      const index = state.shared.pending.findIndex(function (item) { return item.op_id === opId; });
      if (index < 0) {
        // 实时回包已经处理过这条操作。
        state.shared.status = 'online';
        rebuildSharedView();
        render();
        refreshOpenPickerList();
        return;
      }

      if (seq > state.shared.lastSeq + 1) {
        // 服务器序号比本地多：说明中间还有别人的操作没到，保留 pending 并补拉。
        reloadSharedBase();
        return;
      }

      state.shared.pending.splice(index, 1);
      if (seq === state.shared.lastSeq + 1) {
        state.shared.basePlan = NZ.cloud.applyOp(state.shared.basePlan, {
          seq: seq,
          op_id: opId,
          op_type: opType,
          payload: op.payload
        });
        state.shared.lastSeq = seq;
      }
      state.shared.status = 'online';
      rebuildSharedView();
      render();
      refreshOpenPickerList();
    }).catch(function (err) {
      if (!state.shared || state.shared.planId !== planId) return;
      state.shared.pending = state.shared.pending.filter(function (item) { return item.op_id !== opId; });
      state.shared.status = 'offline';
      rebuildSharedView();
      render();
      toast('同步失败：' + (err && err.message ? err.message : err), 'error');
    });
  }

  function buildShareLink(planId, token, mock) {
    const base = location.href.split('?')[0].split('#')[0];
    const params = new URLSearchParams();
    params.set('p', planId);
    params.set('t', token);
    if (mock) params.set('mock', '1');
    return base + '?' + params.toString();
  }

  async function createSharedPlan(name, displayName) {
    const dungeon = currentDungeon();
    if (!dungeon) throw new Error('当前没有可共享的轴');
    const adapter = await NZ.cloud.createAdapter({ mock: !NZ.cloud.hasSupabaseConfig() });
    const data = NZ.cloud.deepClone(dungeon);
    data.name = name;

    const created = await adapter.createPlan({
      name: name,
      data: data,
      displayName: displayName
    });
    setDisplayName(displayName);

    const links = {
      edit: buildShareLink(created.planId, created.editToken, created.mode === 'mock'),
      view: buildShareLink(created.planId, created.viewToken, created.mode === 'mock')
    };
    state.modal = {
      type: 'share-result',
      mode: created.mode,
      links: links,
      planId: created.planId,
      editToken: created.editToken,
      viewToken: created.viewToken,
      displayName: displayName,
      title: '共享已创建'
    };
    state.modalJustOpened = true;
    renderModal();
  }

  async function resetSharedLinks() {
    if (!state.shared || isReadOnly()) return;
    const adapter = state.shared.adapter;
    const planId = state.shared.planId;
    const res = await adapter.resetLinks(planId);
    const links = {
      edit: buildShareLink(planId, res.editToken, adapter.mode === 'mock'),
      view: buildShareLink(planId, res.viewToken, adapter.mode === 'mock')
    };
    state.shared.token = res.editToken;
    state.shared.shareLinks = links;
    history.replaceState(null, '', links.edit);
    state.modal = {
      type: 'share-result',
      mode: adapter.mode,
      links: links,
      planId: planId,
      editToken: res.editToken,
      viewToken: res.viewToken,
      displayName: state.shared.displayName,
      title: '链接已重置'
    };
    state.modalJustOpened = true;
    renderModal();
  }

  function leaveSharedMode() {
    if (state.shared && state.shared.unsubscribe) {
      try { state.shared.unsubscribe(); } catch (err) { /* ignore */ }
    }
    state.shared = null;
    history.replaceState(null, '', location.pathname);
    state.tab = 'plan';
    render();
    toast('已返回本地模式');
  }

  function initSharedFromUrl() {
    const params = new URLSearchParams(location.search);
    const planId = params.get('p');
    const token = params.get('t');
    if (!planId || !token) return;
    const mock = params.get('mock') === '1';
    const displayName = getDisplayName();
    if (displayName) {
      doJoinShared(planId, token, displayName, mock).catch(function (err) {
        const message = err && err.message ? err.message : '加入共享失败';
        toast(message, 'error');
        state.modal = {
          type: 'join-shared',
          planId: planId,
          token: token,
          mock: mock,
          displayName: displayName,
          error: message
        };
        state.modalJustOpened = true;
        renderModal();
      });
    } else {
      state.modal = {
        type: 'join-shared',
        planId: planId,
        token: token,
        mock: mock,
        displayName: ''
      };
      state.modalJustOpened = true;
      renderModal();
    }
  }

  /* ------------------------------------------------------------------ */
  /* render shell                                                       */
  /* ------------------------------------------------------------------ */

  function render() {
    const app = document.getElementById('app');
    if (!app) return;
    const sameTab = state.lastRenderedTab === state.tab;
    const oldWrap = sameTab ? document.querySelector('.table-wrap') : null;
    const scrollTop = oldWrap ? oldWrap.scrollTop : 0;
    const scrollLeft = oldWrap ? oldWrap.scrollLeft : 0;
    const pageY = sameTab ? window.scrollY : 0;

    app.innerHTML = renderHeader() + renderPage();
    state.lastRenderedTab = state.tab;

    const newWrap = document.querySelector('.table-wrap');
    if (newWrap) {
      newWrap.scrollTop = scrollTop;
      newWrap.scrollLeft = scrollLeft;
    }
    window.scrollTo(0, pageY);
  }

  function renderHeader() {
    const tabs = TABS.filter(function (tab) {
      if (tab.id === 'plan') return !!state.shared;
      if (tab.admin) return isAdmin();
      return true;
    });
    const adminLabel = state.workspace.loading
      ? '连接中…'
      : isAdmin()
        ? '管理员' + (state.workspace.email ? ' · ' + esc(state.workspace.email) : '')
        : '访客';
    return '<header class="app-header">' +
      '<div class="brand">' +
        '<div class="brand-mark">奶</div>' +
        '<div>' +
          '<div class="brand-title">FF14 奶轴排布器</div>' +
          '<div class="brand-sub">云端轴 × 双奶减伤</div>' +
        '</div>' +
      '</div>' +
      '<nav class="tabs">' +
        tabs.map(function (tab) {
          return '<button class="tab ' + (state.tab === tab.id ? 'active' : '') + '" data-action="tab" data-tab="' + tab.id + '">' + tab.label + '</button>';
        }).join('') +
      '</nav>' +
      '<div class="header-actions">' +
        '<span class="save-status ' + (state.workspace.loading ? 'warn' : '') + '"><span class="save-dot"></span>' + esc(adminLabel) + '</span>' +
        (isAdmin()
          ? '<button class="btn ghost small" data-action="admin-logout">退出管理员</button>'
          : '<button class="btn ghost small" data-action="admin-login">管理员登录</button>') +
      '</div>' +
    '</header>';
  }

  function renderPage() {
    if (state.workspace.loading) {
      return '<main class="page"><div class="empty-state" style="margin-top:80px">' +
        '<h2>正在连接云端工作区…</h2>' +
        '<p>正在读取管理员权限、云端轴列表和技能库。</p>' +
      '</div></main>';
    }
    if (state.workspace.error) {
      return '<main class="page"><div class="empty-state" style="margin-top:60px">' +
        '<h2>工作区连接失败</h2>' +
        '<p class="parse-warn" style="word-break:break-word">' + esc(state.workspace.error) + '</p>' +
        '<p>请检查 assets/config.js 的 Supabase 地址、key、匿名登录和 schema.sql 是否已执行。</p>' +
        '<button class="btn primary" data-action="reload-workspace">重试</button>' +
      '</div></main>';
    }

    let content = '';
    if (state.tab === 'plan' && state.shared) content = renderPlan();
    else if (state.tab === 'jobs' && isAdmin()) content = renderJobs();
    else if (state.tab === 'mits' && isAdmin()) content = renderMits();
    else if (state.tab === 'data' && isAdmin()) content = renderDataView();
    else content = renderPlanList();

    return '<main class="page">' + content + '</main>';
  }

  function renderPlanList() {
    const plans = (state.workspace.plans || []).slice().sort(function (a, b) {
      return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
    });
    const cards = plans.map(function (plan) {
      const d = plan.snapshot || {};
      const rows = Array.isArray(d.rows) ? d.rows.length : 0;
      const bindings = d.bindings || {};
      const job5 = data.jobById(state.db, bindings.col5);
      const job6 = data.jobById(state.db, bindings.col6);
      return '<div class="dungeon-card">' +
        '<h3>' + esc(plan.name || d.name || '未命名轴') + '</h3>' +
        '<div class="dungeon-meta">' + rows + ' 行 · ' + jobBadge(job5) + ' + ' + jobBadge(job6) + '</div>' +
        '<div class="dungeon-meta">更新于 ' + util.formatDate(plan.updated_at) + '</div>' +
        '<div class="dungeon-actions">' +
          '<button class="btn primary small" data-action="open-plan" data-id="' + esc(plan.id) + '">进入排轴</button>' +
          (isAdmin() ? '<button class="btn danger small" data-action="delete-plan" data-id="' + esc(plan.id) + '">删除</button>' : '') +
        '</div>' +
      '</div>';
    }).join('');

    const localCount = state.db.dungeons ? state.db.dungeons.length : 0;
    const migration = isAdmin() && localCount
      ? '<div class="banner info">检测到 ' + localCount + ' 份旧本地轴。它们不会自动公开；可以点「迁移本地轴」上传到云端。</div>'
      : '';

    return '<div class="page-head">' +
        '<div><h1 class="page-title">轴列表</h1>' +
          '<div class="page-sub">所有人打开主站后，从这里选择任意轴直接排轴。' +
            (isAdmin() ? '你是管理员，可以新建、导入和删除轴。' : '你可以编辑排轴，但不能上传轴或修改技能库。') +
          '</div></div>' +
        (isAdmin()
          ? '<div class="toolbar-group">' +
              '<button class="btn primary" data-action="import-timeline">＋ 新建 / 导入轴</button>' +
              (localCount ? '<button class="btn" data-action="migrate-local">迁移本地轴</button>' : '') +
            '</div>'
          : '') +
      '</div>' +
      migration +
      (!state.workspace.library
        ? '<div class="banner warn">管理员还没有发布云端技能库。' + (isAdmin() ? '你可以在职业库/常用减伤库编辑后保存。' : '请等管理员配置。') + '</div>'
        : '') +
      (cards
        ? '<div class="dungeon-grid">' + cards + '</div>'
        : '<div class="empty-state"><h2>还没有云端轴</h2><p>' +
            (isAdmin() ? '点「新建 / 导入轴」创建第一份。' : '管理员还没有创建轴。') +
          '</p></div>');
  }

  /* ------------------------------------------------------------------ */
  /* plan view                                                          */
  /* ------------------------------------------------------------------ */

  function renderPlan() {
    const dungeon = currentDungeon();
    if (!dungeon) {
      return '<div class="page-head">' +
          '<div><h1 class="page-title">排轴</h1><div class="page-sub">导入副本时间轴，选择两个奶职，然后逐格点技能。</div></div>' +
        '</div>' +
        '<div class="empty-state">' +
          '<h2>还没有副本</h2>' +
          '<p>先上传一份副本时间轴（Excel / CSV / TXT），再选择第七列和第八列使用的奶职，就可以开始排轴了。</p>' +
          '<div class="toolbar-group" style="justify-content:center">' +
            '<button class="btn primary" data-action="import-timeline">＋ 导入副本时间轴</button>' +
            '<a class="btn ghost" href="导入示例.xlsx" download>下载示例 Excel</a>' +
          '</div>' +
        '</div>';
    }

    const computed = engine.computeAll(dungeon);
    const job5 = data.jobById(state.db, dungeon.bindings.col5);
    const job6 = data.jobById(state.db, dungeon.bindings.col6);

    let conflictBanner = '';
    if (computed.conflicts.length) {
      const c = computed.conflicts[0];
      conflictBanner = '<div class="banner warn">检测到 CD 冲突：第' + (c.col === 'col5' ? '七' : '八') + '列的「' +
        esc(c.skillName) + '」在 ' + util.formatTime(c.time) + ' 与 ' + util.formatTime(c.previousAt) +
        ' 的施放冲突（要到 ' + util.formatTime(c.availableAt) + ' 才能再用）。</div>';
    }

    const shared = isShared();
    const titleSuffix = shared
      ? ' <span class="shared-badge ' + state.shared.status + '" data-shared-status>' + esc(sharedStatusLabel()) + '</span>'
      : '';
    const pageSub = dungeon.rows.length + ' 行 · 第七列 ' + (job5 ? job5.name : '未选') +
      ' · 第八列 ' + (job6 ? job6.name : '未选') + ' · 云端轴';

    const headActions = '<button class="btn ghost" data-action="shared-history">历史</button>' +
      '<button class="btn ghost" data-action="export-csv">导出 CSV</button>' +
      (isAdmin() ? '<button class="btn danger" data-action="delete-current-plan">删除这本轴</button>' : '');

    return '<div class="page-head">' +
        '<div>' +
          '<h1 class="page-title">' + esc(dungeon.name) + titleSuffix + '</h1>' +
          '<div class="page-sub">' + pageSub + '</div>' +
        '</div>' +
        '<div class="toolbar-group">' + headActions + '</div>' +
      '</div>' +
      renderPlanToolbar(dungeon) +
      conflictBanner +
      renderSummary(computed, dungeon) +
      renderPlanTable(dungeon, computed) +
      '<div class="banner info" style="margin-top:12px">' +
        '百分比减伤按持续时间覆盖后续行；护盾只抵扣施放后第一个有伤害的行，剩余不结转。' +
        ' 所有轴共用云端技能库，技能数值修改会实时影响所有轴。' +
        (isAdmin()
          ? ' 管理员可以清空整轴或切换任意职业。'
          : ' 访客只能在该列没有任何技能时切换职业。') +
      '</div>';
  }

  function renderPlanToolbar(dungeon) {
    const has5 = dungeon.rows.some(function (row) { return (row.assignments.col5 || []).length > 0; });
    const has6 = dungeon.rows.some(function (row) { return (row.assignments.col6 || []).length > 0; });
    const canSwitch5 = isAdmin() || !has5;
    const canSwitch6 = isAdmin() || !has6;
    return '<div class="toolbar">' +
      '<div class="toolbar-group">' +
        '<button class="btn ghost small" data-action="back-to-plans">← 返回轴列表</button>' +
        '<span class="tag">云端轴</span>' +
      '</div>' +
      '<div class="toolbar-group">' +
        '<label>第七列职业</label>' +
        '<select class="select" data-setting="col5" ' + (canSwitch5 ? '' : 'disabled') + ' title="' + (canSwitch5 ? '' : '该列已有技能，只有管理员可以切换') + '">' + jobOptions(dungeon.bindings.col5) + '</select>' +
        '<label>第八列职业</label>' +
        '<select class="select" data-setting="col6" ' + (canSwitch6 ? '' : 'disabled') + ' title="' + (canSwitch6 ? '' : '该列已有技能，只有管理员可以切换') + '">' + jobOptions(dungeon.bindings.col6) + '</select>' +
      '</div>' +
      '<div class="toolbar-group right">' +
        (isAdmin()
          ? '<button class="btn ghost" data-action="clear-plan">清空本轴</button>'
          : '<span class="muted small">' + ((!has5 && !has6) ? '访客可以切换空列职业' : '有技能的列只有管理员能切换') + '</span>') +
      '</div>' +
    '</div>';
  }

  function dungeonOptions(selected) {
    return state.db.dungeons.map(function (d) {
      return '<option value="' + esc(d.id) + '" ' + (d.id === selected ? 'selected' : '') + '>' +
        esc(d.name) + '（' + d.rows.length + ' 行）</option>';
    }).join('');
  }

  function jobOptions(selected) {
    return state.db.jobs.map(function (j) {
      return '<option value="' + j.id + '" ' + (j.id === selected ? 'selected' : '') + '>' +
        esc(j.name) + '（' + j.short + '）</option>';
    }).join('');
  }

  function jobBadge(job) {
    if (!job) return '<span class="muted">未选择</span>';
    return '<span class="job-badge"><span class="job-dot" style="background:' + job.color + '"></span>' + esc(job.name) + '</span>';
  }

  function renderSummary(computed, dungeon) {
    const totals = computed.totals;
    const r7 = totals.original > 0 ? totals.reduction7.toFixed(1) + '%' : '—';
    const r8 = totals.original > 0 ? totals.reduction8.toFixed(1) + '%' : '—';
    return '<div class="summary-grid">' +
      '<div class="stat">' +
        '<div class="stat-label">原始总伤害</div>' +
        '<div class="stat-value">' + util.formatNumber(totals.original) + '</div>' +
        '<div class="stat-sub">' + dungeon.rows.length + ' 行</div>' +
      '</div>' +
      '<div class="stat">' +
        '<div class="stat-label">仅奶职减伤后</div>' +
        '<div class="stat-value">' + util.formatNumber(totals.final7) + '</div>' +
        '<div class="stat-sub">↓ ' + r7 + '</div>' +
      '</div>' +
      '<div class="stat good">' +
        '<div class="stat-label">奶职 + 其他减伤后</div>' +
        '<div class="stat-value">' + util.formatNumber(totals.final8) + '</div>' +
        '<div class="stat-sub">↓ ' + r8 + '</div>' +
      '</div>' +
      '<div class="stat">' +
        '<div class="stat-label">护盾抵扣合计</div>' +
        '<div class="stat-value">' + util.formatNumber(totals.healerShield + totals.commonShield) + '</div>' +
        '<div class="stat-sub">奶职 ' + util.formatNumber(totals.healerShield) + ' · 其他 ' + util.formatNumber(totals.commonShield) + '</div>' +
      '</div>' +
    '</div>';
  }

  function renderPlanTable(dungeon, computed) {
    const job5 = data.jobById(state.db, dungeon.bindings.col5);
    const job6 = data.jobById(state.db, dungeon.bindings.col6);
    const body = dungeon.rows.map(function (row, i) {
      const result = computed.results[i];
      return '<tr>' +
        '<td class="time-cell">' + util.formatTime(row.time) + '</td>' +
        '<td class="boss-skill">' + (row.bossSkill ? esc(row.bossSkill) : '<span class="muted">—</span>') + '</td>' +
        '<td class="skill-effect">' + (row.skillEffect ? esc(row.skillEffect) : '<span class="muted">—</span>') + '</td>' +
        '<td class="damage-type">' + (row.damageType ? esc(row.damageType) : '<span class="muted">—</span>') + '</td>' +
        '<td class="num">' + util.formatNumber(row.damage) + '</td>' +
        renderOtherMitCell(dungeon, row, i) +
        renderAssignCell(dungeon, row, i, 'col5') +
        renderAssignCell(dungeon, row, i, 'col6') +
        renderCalcCell(result, 'final7') +
        renderCalcCell(result, 'final8') +
      '</tr>';
    }).join('');

    return '<div class="table-wrap">' +
      '<table class="plan-table">' +
        '<thead><tr>' +
          '<th class="col-time">时间</th>' +
          '<th class="col-skill">技能名</th>' +
          '<th class="col-effect">技能效果</th>' +
          '<th class="col-dtype">伤害类型</th>' +
          '<th class="col-damage right">伤害量</th>' +
          '<th class="col-other">常用其他减伤</th>' +
          '<th class="col-assign">我的安排 ' + jobBadge(job5) + '</th>' +
          '<th class="col-assign">第二个奶职 ' + jobBadge(job6) + '</th>' +
          '<th class="col-calc right">仅奶职减伤后</th>' +
          '<th class="col-calc right">奶职+其他减伤后</th>' +
        '</tr></thead>' +
        '<tbody>' + (body || '<tr><td colspan="10"><div class="empty-state" style="border:0">这个副本还没有行。</div></td></tr>') + '</tbody>' +
      '</table>' +
    '</div>';
  }

  function renderOtherMitCell(dungeon, row, rowIndex) {
    const parsed = engine.parseCommonMitText(row.otherMitText, dungeon.snapshot.commonMits, row.damageType);
    const summary = engine.commonMitSummary(parsed);
    const readOnly = isReadOnly();
    const known = [];
    parsed.percent.forEach(function (entry) {
      if (entry.id) known.push({ id: entry.id, name: entry.name, value: entry.value, type: 'percent' });
    });
    parsed.shield.forEach(function (entry) {
      if (entry.id) known.push({ id: entry.id, name: entry.name, value: entry.value, type: 'shield' });
    });

    const chips = known.map(function (entry) {
      const valueText = entry.type === 'percent' ? entry.value + '%' : util.formatNumber(entry.value);
      if (readOnly) {
        return '<span class="chip ' + entry.type + '" title="' + esc(valueText) + '">' + esc(entry.name) + '</span>';
      }
      return '<span class="chip ' + entry.type + '">' +
        '<button class="chip-main" type="button" data-action="open-common-picker" data-row="' + rowIndex + '" title="' + esc(valueText + '\n点击修改常用减伤') + '">' +
          esc(entry.name) +
        '</button>' +
        '<button class="chip-x" type="button" data-action="remove-common-mit" data-row="' + rowIndex + '" data-mit="' + esc(entry.id) + '" title="移除">×</button>' +
      '</span>';
    }).join('');

    const bits = [];
    if (summary) {
      if (summary.percent > 0) bits.push('<span class="parse-ok">≈' + summary.percent.toFixed(1) + '%</span>');
      if (summary.shield > 0) bits.push('<span class="parse-ok">盾 ' + util.formatNumber(summary.shield) + '</span>');
      if (summary.unknown.length) bits.push('<span class="parse-warn">未识别: ' + esc(summary.unknown.join('、')) + '</span>');
    }

    return '<td class="col-other other-mit">' +
      '<div class="assign-wrap">' + chips +
        (readOnly
          ? (chips ? '' : '<span class="muted">—</span>')
          : '<button class="add-skill" type="button" data-action="open-common-picker" data-row="' + rowIndex + '">＋' + (chips ? '' : ' 选择减伤') + '</button>') +
      '</div>' +
      '<div class="mit-line">' + (bits.length ? bits.join(' · ') : '<span class="parse-none">没有识别到减伤</span>') +
        (readOnly ? '' : '<button class="icon-btn" style="width:22px;height:22px;font-size:11px" data-action="edit-other-mit" data-row="' + rowIndex + '" title="手动编辑这一行的减伤文字">✎</button>') +
      '</div>' +
    '</td>';
  }

  function renderAssignCell(dungeon, row, rowIndex, col) {
    const jobId = dungeon.bindings[col];
    const skills = (dungeon.snapshot.jobs && dungeon.snapshot.jobs[jobId]) || [];
    const casts = (row.assignments && row.assignments[col]) || [];
    const readOnly = isReadOnly();
    const chips = casts.map(function (cast) {
      const skill = skills.find(function (s) { return s.id === cast.skillId; });
      if (!skill) return '';
      const castTime = cast.castTime != null && isFinite(Number(cast.castTime)) ? Number(cast.castTime) : row.time;
      const custom = Math.abs(castTime - row.time) > 0.001;
      const title = data.skillMeta(skill) + '\n施放时间：' + util.formatTime(castTime) +
        (custom ? '（行时间 ' + util.formatTime(row.time) + '）' : '') +
        (skill.note ? '\n' + skill.note : '') +
        (readOnly ? '' : '\n点击修改施放时间');

      if (readOnly) {
        return '<span class="chip ' + skill.type + '" title="' + esc(title) + '">' +
          esc(skill.name) + ' <span class="chip-time' + (custom ? ' custom' : '') + '">@' + util.formatTime(castTime) + '</span>' +
        '</span>';
      }
      return '<span class="chip ' + skill.type + '">' +
        '<button class="chip-main" type="button" data-action="edit-cast-time" data-col="' + col + '" data-row="' + rowIndex + '" data-skill="' + esc(skill.id) + '" title="' + esc(title) + '">' +
          esc(skill.name) + ' <span class="chip-time' + (custom ? ' custom' : '') + '">@' + util.formatTime(castTime) + '</span>' +
        '</button>' +
        '<button class="chip-x" type="button" data-action="remove-cast" data-col="' + col + '" data-row="' + rowIndex + '" data-skill="' + esc(skill.id) + '" title="移除">×</button>' +
      '</span>';
    }).join('');

    let hint = '';
    if (!skills.length) hint = '<span class="parse-warn">该职业在导入时没有技能</span>';
    return '<td class="col-assign">' +
      '<div class="assign-wrap">' + chips +
        (readOnly
          ? (chips ? '' : '<span class="muted">—</span>')
          : '<button class="add-skill" data-action="open-picker" data-col="' + col + '" data-row="' + rowIndex + '">＋' + (chips ? '' : ' 选择技能') + '</button>') +
        hint +
      '</div>' +
    '</td>';
  }

  function renderCalcCell(result, key) {
    if (!result) return '<td class="calc">—</td>';
    const value = result[key];
    const reduction = util.reductionPercent(result.damage, value);
    let cls = 'calc-low';
    if (reduction == null) cls = '';
    else if (reduction >= 30) cls = 'calc-good';
    else if (reduction >= 10) cls = 'calc-mid';
    const title = engine.breakdownText(result);
    return '<td class="calc ' + cls + '" title="' + esc(title) + '">' +
      '<div class="calc-main">' + (result.damage ? util.formatNumber(value) : '—') + '</div>' +
      '<div class="calc-sub">' + (reduction == null ? '' : '↓ ' + reduction.toFixed(1) + '%') + '</div>' +
    '</td>';
  }

  /* ------------------------------------------------------------------ */
  /* dungeon library                                                    */
  /* ------------------------------------------------------------------ */

  function renderDungeons() {
    const list = state.db.dungeons.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    const cards = list.map(function (d) {
      const job5 = data.jobById(state.db, d.bindings.col5);
      const job6 = data.jobById(state.db, d.bindings.col6);
      return '<div class="dungeon-card">' +
        '<h3>' + esc(d.name) + '</h3>' +
        '<div class="dungeon-meta">' + d.rows.length + ' 行 · ' + jobBadge(job5) + ' + ' + jobBadge(job6) + '</div>' +
        '<div class="dungeon-meta">更新于 ' + util.formatDate(d.updatedAt) + '</div>' +
        '<div class="dungeon-actions">' +
          '<button class="btn primary small" data-action="open-dungeon" data-id="' + esc(d.id) + '">打开排轴</button>' +
          '<button class="btn small" data-action="rename-dungeon" data-id="' + esc(d.id) + '">重命名</button>' +
          '<button class="btn small" data-action="duplicate-dungeon" data-id="' + esc(d.id) + '">复制</button>' +
          '<button class="btn danger small" data-action="delete-dungeon" data-id="' + esc(d.id) + '">删除</button>' +
        '</div>' +
      '</div>';
    }).join('');

    return '<div class="page-head">' +
        '<div><h1 class="page-title">副本库</h1>' +
          '<div class="page-sub">每个副本独立保存自己的时间轴、两个奶职和技能快照。</div></div>' +
        '<button class="btn primary" data-action="import-timeline">＋ 导入新副本</button>' +
      '</div>' +
      '<div class="banner info">导入副本时会固定当时的职业库和常用减伤库；之后改库只影响新导入的副本。</div>' +
      (cards ? '<div class="dungeon-grid">' + cards + '</div>' :
        '<div class="empty-state"><h2>副本库是空的</h2><p>导入一份时间轴，就会在这里生成一个副本。</p>' +
        '<div class="toolbar-group" style="justify-content:center">' +
          '<button class="btn primary" data-action="import-timeline">＋ 导入副本时间轴</button>' +
          '<a class="btn ghost" href="导入示例.xlsx" download>下载示例 Excel</a>' +
        '</div></div>');
  }

  /* ------------------------------------------------------------------ */
  /* job library                                                        */
  /* ------------------------------------------------------------------ */

  function renderJobs() {
    const job = data.jobById(state.db, state.activeJobId) || state.db.jobs[0];
    state.activeJobId = job.id;
    const tabs = state.db.jobs.map(function (j) {
      return '<button class="job-tab ' + (j.id === job.id ? 'active' : '') + '" data-action="switch-job" data-job="' + j.id + '">' +
        '<span class="job-dot" style="background:' + j.color + '"></span>' + esc(j.name) +
        '<span class="count">' + j.skills.length + '</span></button>';
    }).join('');

    const skills = job.skills.slice().sort(function (a, b) {
      return (a.archived ? 1 : 0) - (b.archived ? 1 : 0) || a.name.localeCompare(b.name, 'zh-CN');
    });
    const rows = skills.map(function (skill) {
      return '<tr' + (skill.archived ? ' style="opacity:.62"' : '') + '>' +
        '<td><strong>' + esc(skill.name) + '</strong>' + (skill.archived ? ' <span class="tag">已归档</span>' : '') + '</td>' +
        '<td class="nowrap">' + data.formatDuration(skill.cd) + '</td>' +
        '<td><span class="tag ' + skill.type + '">' + data.typeLabel(skill.type) + '</span></td>' +
        '<td class="num">' + skillValue(skill) + '</td>' +
        '<td class="nowrap">' + (skill.duration ? data.formatDuration(skill.duration) : '—') + '</td>' +
        '<td class="muted">' + (skill.note ? esc(skill.note) : '—') + '</td>' +
        '<td class="right nowrap">' +
          '<button class="btn small" data-action="edit-skill" data-job="' + job.id + '" data-skill="' + esc(skill.id) + '">编辑</button> ' +
          (skill.archived
            ? '<button class="btn small" data-action="restore-skill" data-job="' + job.id + '" data-skill="' + esc(skill.id) + '">恢复</button>'
            : '<button class="btn danger small" data-action="delete-skill" data-job="' + job.id + '" data-skill="' + esc(skill.id) + '">归档</button>') +
        '</td>' +
      '</tr>';
    }).join('');

    return '<div class="page-head">' +
        '<div><h1 class="page-title">职业库</h1>' +
          '<div class="page-sub">云端共享技能库。修改会实时影响所有轴；归档技能不会破坏已有轴。</div></div>' +
      '</div>' +
      '<div class="job-tabs">' + tabs + '</div>' +
      '<div class="panel">' +
        '<div class="panel-head">' +
          '<div>' +
            '<div class="panel-title">' + jobBadge(job) + ' <span class="muted small">' + job.skills.length + ' 个技能</span></div>' +
            '<div class="page-sub">持续时间为 0 的百分比技能只作用于施放所在行。</div>' +
          '</div>' +
          '<div class="panel-actions">' +
            '<button class="btn primary" data-action="add-skill" data-job="' + job.id + '">＋ 添加技能</button>' +
            '<button class="btn" data-action="import-skills" data-job="' + job.id + '">导入技能表</button>' +
            '<button class="btn ghost" data-action="export-job-csv" data-job="' + job.id + '">导出 CSV</button>' +
            '<button class="btn danger" data-action="clear-job" data-job="' + job.id + '">清空</button>' +
          '</div>' +
        '</div>' +
        '<div class="table-wrap" style="max-height:none;border-left:0;border-right:0;border-bottom:0;border-radius:0">' +
          '<table class="data-table fixed">' +
            '<colgroup>' +
              '<col style="width:24%"><col style="width:9%"><col style="width:10%">' +
              '<col style="width:10%"><col style="width:9%"><col style="width:26%"><col style="width:12%">' +
            '</colgroup>' +
            '<thead><tr><th>技能名</th><th>CD</th><th>类型</th><th class="right">数值</th><th>持续</th><th>备注</th><th class="right">操作</th></tr></thead>' +
            '<tbody>' + (rows || '<tr><td colspan="7"><div class="empty-state" style="border:0;padding:34px"><h2>这个职业还没有技能</h2><p>手动添加，或者导入一份技能表。</p><button class="btn primary" data-action="import-skills" data-job="' + job.id + '">导入技能表</button></div></td></tr>') + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>';
  }

  function skillValue(skill) {
    if (skill.type === 'percent') return skill.value + '%';
    if (skill.type === 'shield') return util.formatNumber(skill.value);
    return '—';
  }

  /* ------------------------------------------------------------------ */
  /* common mitigation library                                          */
  /* ------------------------------------------------------------------ */

  function mitTypeValuesText(mit) {
    if (!mit.damageTypeValues || !mit.damageTypeValues.length) return '—';
    return mit.damageTypeValues.map(function (item) {
      const value = mit.type === 'percent' ? item.value + '%' : util.formatNumber(item.value);
      return esc(item.type) + ' ' + value;
    }).join(' · ');
  }

  function renderMits() {
    const mits = state.db.commonMits.slice().sort(function (a, b) {
      return (a.archived ? 1 : 0) - (b.archived ? 1 : 0) || a.name.localeCompare(b.name, 'zh-CN');
    });
    const rows = mits.map(function (mit) {
      return '<tr' + (mit.archived ? ' style="opacity:.62"' : '') + '>' +
        '<td><strong>' + esc(mit.name) + '</strong>' + (mit.archived ? ' <span class="tag">已归档</span>' : '') + '</td>' +
        '<td class="muted">' + (mit.aliases && mit.aliases.length ? esc(mit.aliases.join('、')) : '—') + '</td>' +
        '<td><span class="tag ' + mit.type + '">' + data.typeLabel(mit.type) + '</span></td>' +
        '<td class="num">' + (mit.type === 'percent' ? mit.value + '%' : mit.type === 'shield' ? util.formatNumber(mit.value) : '—') + '</td>' +
        '<td class="muted small">' + mitTypeValuesText(mit) + '</td>' +
        '<td class="muted">' + (mit.note ? esc(mit.note) : '—') + '</td>' +
        '<td class="right nowrap">' +
          '<button class="btn small" data-action="edit-mit" data-mit="' + esc(mit.id) + '">编辑</button> ' +
          (mit.archived
            ? '<button class="btn small" data-action="restore-mit" data-mit="' + esc(mit.id) + '">恢复</button>'
            : '<button class="btn danger small" data-action="delete-mit" data-mit="' + esc(mit.id) + '">归档</button>') +
        '</td>' +
      '</tr>';
    }).join('');

    return '<div class="page-head">' +
        '<div><h1 class="page-title">常用减伤库</h1>' +
          '<div class="page-sub">云端共享库。修改会实时影响所有轴的常用减伤匹配；归档不会破坏已有轴。</div></div>' +
        '<div class="toolbar-group">' +
          '<button class="btn primary" data-action="add-mit">＋ 添加减伤</button>' +
          '<button class="btn" data-action="import-mits">导入减伤库</button>' +
          '<button class="btn ghost" data-action="export-mit-csv">导出 CSV</button>' +
        '</div>' +
      '</div>' +
      '<div class="panel">' +
        '<div class="table-wrap" style="max-height:none;border:0;border-radius:0">' +
          '<table class="data-table fixed">' +
            '<colgroup>' +
              '<col style="width:18%"><col style="width:17%"><col style="width:10%">' +
              '<col style="width:10%"><col style="width:23%"><col style="width:12%"><col style="width:10%">' +
            '</colgroup>' +
            '<thead><tr><th>名称</th><th>别称</th><th>类型</th><th class="right">默认数值</th><th>按伤害类型</th><th>备注</th><th class="right">操作</th></tr></thead>' +
            '<tbody>' + (rows || '<tr><td colspan="7"><div class="empty-state" style="border:0;padding:34px"><h2>还没有常用减伤</h2><p>加上血仇、牵制、昏乱这些，第六栏就能自动识别。</p><button class="btn primary" data-action="add-mit">＋ 添加减伤</button></div></td></tr>') + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>' +
      '<div class="banner info" style="margin-top:12px">匹配规则：先找名称/别称；找不到时，像“10%”这样的写法会当成匿名百分比；完全认不出的词会标黄，但不参与计算。' +
        ' 如果技能写了“按伤害类型”的数值，排轴时会根据这一行的伤害类型取值；没匹配到就用「默认数值」。</div>';
  }

  /* ------------------------------------------------------------------ */
  /* data view                                                          */
  /* ------------------------------------------------------------------ */

  function renderDataView() {
    const totalSkills = state.db.jobs.reduce(function (sum, j) { return sum + j.skills.length; }, 0);
    return '<div class="page-head">' +
        '<div><h1 class="page-title">数据</h1>' +
          '<div class="page-sub">全部数据保存在这个浏览器里；换电脑或清缓存前记得导出备份。</div></div>' +
      '</div>' +
      '<div class="summary-grid">' +
        '<div class="stat"><div class="stat-label">副本</div><div class="stat-value">' + state.db.dungeons.length + '</div></div>' +
        '<div class="stat"><div class="stat-label">职业</div><div class="stat-value">' + state.db.jobs.length + '</div></div>' +
        '<div class="stat"><div class="stat-label">职业技能总数</div><div class="stat-value">' + totalSkills + '</div></div>' +
        '<div class="stat"><div class="stat-label">常用减伤</div><div class="stat-value">' + state.db.commonMits.length + '</div></div>' +
      '</div>' +
      '<div class="panel">' +
        '<div class="panel-head"><div><div class="panel-title">备份与恢复</div>' +
          '<div class="page-sub">导出的 JSON 包含副本、职业、技能和常用减伤库。</div></div></div>' +
        '<div style="padding:14px;display:flex;gap:8px;flex-wrap:wrap">' +
          '<button class="btn primary" data-action="export-backup">导出全部数据</button>' +
          '<button class="btn" data-action="import-backup">导入备份</button>' +
          '<a class="btn ghost" href="导入示例.xlsx" download>下载示例 Excel</a>' +
          '<button class="btn" data-action="reset-demo">恢复示例数据</button>' +
          '<button class="btn danger" data-action="clear-all">清空全部数据</button>' +
        '</div>' +
      '</div>' +
      '<div class="panel" style="margin-top:12px">' +
        '<div class="panel-head"><div><div class="panel-title">存储状态</div>' +
          '<div class="page-sub">' + (state.storageOk ? '自动保存正常（localStorage）' : '自动保存不可用，请导出备份') +
            ' · 关闭网页或浏览器后数据仍在；换浏览器、清缓存或移动文件路径可能看不到，请用导出备份。</div></div></div>' +
        '<div style="padding:14px;word-break:break-all" class="muted small">数据版本：v1 · 浏览器：' + esc(navigator.userAgent) + '</div>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* modal shell                                                        */
  /* ------------------------------------------------------------------ */

  function openModal(modal) {
    state.modal = modal;
    state.modalJustOpened = true;
    renderModal();
  }

  function closeModal() {
    state.modal = null;
    state.pickerSearch = '';
    state.commonPicker = null;
    renderModal();
  }

  function renderModal() {
    const root = document.getElementById('modal-root');
    if (!root) return;
    if (!state.modal) {
      root.innerHTML = '';
      return;
    }
    const m = state.modal;
    let html = '';
    if (m.type === 'picker') html = renderPickerModal();
    else if (m.type === 'common-picker') html = renderCommonPickerModal();
    else if (m.type === 'timeline-import') html = renderTimelineImportModal();
    else if (m.type === 'skill-import') html = renderSkillImportModal();
    else if (m.type === 'mit-import') html = renderMitImportModal();
    else if (m.type === 'skill-edit') html = renderSkillEditModal();
    else if (m.type === 'mit-edit') html = renderMitEditModal();
    else if (m.type === 'other-mit') html = renderOtherMitModal();
    else if (m.type === 'cast-time') html = renderCastTimeModal();
    else if (m.type === 'text-input') html = renderTextInputModal();
    else if (m.type === 'confirm') html = renderConfirmModal();
    else if (m.type === 'share-create') html = renderShareCreateModal();
    else if (m.type === 'share-result') html = renderShareResultModal();
    else if (m.type === 'join-shared') html = renderJoinSharedModal();
    else if (m.type === 'share-manage') html = renderShareManageModal();
    else if (m.type === 'shared-history') html = renderSharedHistoryModal();
    else if (m.type === 'admin-login') html = renderAdminLoginModal();
    root.innerHTML = html;

    if (state.modalJustOpened) {
      state.modalJustOpened = false;
      setTimeout(function () {
        const picker = root.querySelector('#picker-search');
        if (picker) {
          picker.focus();
          picker.setSelectionRange(picker.value.length, picker.value.length);
          return;
        }
        const common = root.querySelector('#common-picker-search');
        if (common) {
          common.focus();
          common.setSelectionRange(common.value.length, common.value.length);
          return;
        }
        const first = root.querySelector('.modal input:not([type="hidden"]):not([disabled]), .modal select:not([disabled])');
        if (first) first.focus();
      }, 20);
    }
  }

  function modalShell(options) {
    return '<div class="modal-backdrop" data-action="backdrop-close">' +
      '<div class="modal ' + (options.size || '') + '" role="dialog" aria-modal="true">' +
        '<div class="modal-header">' +
          '<div>' +
            '<h2 class="modal-title">' + esc(options.title) + '</h2>' +
            (options.sub ? '<div class="modal-sub">' + options.sub + '</div>' : '') +
          '</div>' +
          '<button class="icon-btn" type="button" data-action="close-modal" title="关闭">×</button>' +
        '</div>' +
        '<div class="modal-body">' + options.body + '</div>' +
        (options.footer ? '<div class="modal-footer">' + options.footer + '</div>' : '') +
      '</div>' +
    '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* skill picker                                                       */
  /* ------------------------------------------------------------------ */

  function openPicker(col, rowIndex) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    const row = dungeon && dungeon.rows[rowIndex];
    state.pickerSearch = '';
    state.pickerTime = row ? row.time : 0;
    state.pickerTimeRaw = row ? util.formatTime(row.time) : '00:00';
    openModal({ type: 'picker', col: col, rowIndex: rowIndex });
  }

  function renderPickerModal() {
    const m = state.modal;
    const dungeon = currentDungeon();
    if (!dungeon || !dungeon.rows[m.rowIndex]) {
      setTimeout(closeModal, 0);
      return '';
    }
    const row = dungeon.rows[m.rowIndex];
    const job = data.jobById(state.db, dungeon.bindings[m.col]);
    const body = '<div class="form-grid" style="margin-bottom:10px">' +
        '<div class="field"><label>施放时间</label>' +
          '<input class="input" id="picker-time" type="text" autocomplete="off" value="' + esc(state.pickerTimeRaw) + '">' +
          '<div class="hint" id="picker-time-hint">这一行的时间是 ' + util.formatTime(row.time) + '；可以改成任意时间</div>' +
        '</div>' +
        '<div class="field"><label>搜索技能</label>' +
          '<input class="input" id="picker-search" type="text" placeholder="搜索技能名…" value="' + esc(state.pickerSearch) + '">' +
        '</div>' +
      '</div>' +
      '<div class="picker-list" id="picker-list">' + renderPickerList() + '</div>';
    const footer = '<span class="muted small">灰色为 CD 中或与后续施放冲突；点技能会按上面的施放时间加入。</span>' +
      '<button class="btn primary" type="button" data-action="close-modal">完成</button>';
    return modalShell({
      title: '选择技能',
      sub: '第' + (m.col === 'col5' ? '七' : '八') + '列 · ' + esc(job ? job.name : '未选职业') +
        ' · 行时间 ' + util.formatTime(row.time) + (row.bossSkill ? ' · ' + esc(row.bossSkill) : ''),
      body: body,
      footer: footer
    });
  }

  function renderPickerList() {
    const m = state.modal;
    if (!m || m.type !== 'picker') return '';
    const dungeon = currentDungeon();
    if (!dungeon) return '';
    const jobId = dungeon.bindings[m.col];
    const skills = ((dungeon.snapshot.jobs && dungeon.snapshot.jobs[jobId]) || []).filter(function (skill) { return !skill.archived; });
    const job = data.jobById(state.db, jobId);

    if (!skills.length) {
      return '<div class="empty-state" style="padding:34px 14px">' +
        '<h2>这个职业没有可用技能</h2>' +
        '<p>' + (job ? esc(job.name) : '该职业') + '在云端技能库里没有可用技能。请联系管理员添加或恢复技能。</p>' +
        (isAdmin() ? '<button class="btn primary" type="button" data-action="goto-job-library" data-job="' + esc(jobId) + '">去职业库</button>' : '') +
      '</div>';
    }

    if (state.pickerTime == null || !isFinite(Number(state.pickerTime))) {
      return '<div class="empty-state" style="padding:28px 14px"><p>先把施放时间填成有效格式，例如 00:08、8、1:30。</p></div>';
    }

    const query = state.pickerSearch.trim().toLowerCase();
    const items = skills.map(function (skill) {
      return { skill: skill, status: engine.skillStatus(dungeon, m.col, m.rowIndex, skill.id, state.pickerTime) };
    }).filter(function (item) {
      return !query || item.skill.name.toLowerCase().indexOf(query) >= 0;
    });

    const order = { selected: 0, available: 1, cooldown: 2, future: 3, missing: 4 };
    items.sort(function (a, b) {
      const d = (order[a.status.status] || 9) - (order[b.status.status] || 9);
      if (d) return d;
      return a.skill.name.localeCompare(b.skill.name, 'zh-CN');
    });

    if (!items.length) {
      return '<div class="empty-state" style="padding:30px 14px"><p>没有匹配的技能。</p></div>';
    }

    return items.map(function (item) {
      const skill = item.skill;
      const status = item.status;
      let statusText = '';
      if (status.status === 'selected') statusText = '已选';
      else if (status.status === 'available') statusText = '可用';
      else if (status.status === 'cooldown') statusText = '还剩 ' + util.formatTime(status.remaining);
      else if (status.status === 'future') statusText = '与 ' + util.formatTime(status.conflictTime) + ' 冲突';
      else statusText = status.reason || '不可用';

      const disabled = status.status !== 'available' && status.status !== 'selected';
      const action = status.status === 'selected' ? 'remove-cast' : 'pick-skill';
      return '<button class="skill-option ' + status.status + '" type="button" data-action="' + action + '" data-col="' + m.col + '" data-row="' + m.rowIndex + '" data-skill="' + esc(skill.id) + '" ' + (disabled ? 'disabled' : '') + ' title="' + esc(skill.note || '') + '">' +
        '<span class="skill-name">' + esc(skill.name) + '</span>' +
        '<span class="skill-meta">' + esc(data.skillMeta(skill)) + '</span>' +
        '<span class="skill-status">' + statusText + '</span>' +
      '</button>';
    }).join('');
  }

  /* ------------------------------------------------------------------ */
  /* common mitigation picker                                           */
  /* ------------------------------------------------------------------ */

  function openCommonPicker(rowIndex) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    state.commonPicker = { rowIndex: rowIndex, search: '' };
    openModal({ type: 'common-picker' });
  }

  function normalizeCommonToken(value) {
    return String(value == null ? '' : value).replace(/[\s（）()【】\[\]·・:：]/g, '').toLowerCase();
  }

  function tokenMatchesMit(token, mit) {
    const t = normalizeCommonToken(token);
    if (!t) return false;
    const keys = [mit.name].concat(mit.aliases || []);
    for (let i = 0; i < keys.length; i++) {
      const key = normalizeCommonToken(keys[i]);
      if (!key) continue;
      if (t === key) return true;
      if (t.indexOf(key) === 0 && /^\d+(?:\.\d+)?%?$/.test(t.slice(key.length))) return true;
    }
    return false;
  }

  function setCommonMitSelected(dungeon, row, mit, select) {
    const lib = dungeon.snapshot.commonMits || [];
    const parsed = engine.parseCommonMitText(row.otherMitText, lib, row.damageType);
    let tokens = parsed.tokens.slice();
    if (select) {
      if (!tokens.some(function (token) { return tokenMatchesMit(token, mit); })) {
        tokens.push(mit.name);
      }
    } else {
      tokens = tokens.filter(function (token) { return !tokenMatchesMit(token, mit); });
    }
    row.otherMitText = tokens.join('+');
    dungeon.updatedAt = Date.now();
    if (state.shared) {
      sharedSend('set_other_mit_text', { rowId: row.id, text: row.otherMitText });
    }
  }

  function renderCommonPickerModal() {
    const p = state.commonPicker;
    const dungeon = currentDungeon();
    const row = p && dungeon ? dungeon.rows[p.rowIndex] : null;
    if (!p || !row) {
      setTimeout(closeModal, 0);
      return '';
    }
    const lib = dungeon.snapshot.commonMits || [];
    const parsed = engine.parseCommonMitText(row.otherMitText, lib, row.damageType);
    const selectedIds = new Set(parsed.percent.concat(parsed.shield).map(function (entry) { return entry.id; }).filter(Boolean));

    const body = '<div class="field" style="margin-bottom:10px">' +
        '<label>搜索减伤</label>' +
        '<input class="input" id="common-picker-search" type="text" placeholder="搜索名称 / 别称…" value="' + esc(p.search) + '">' +
      '</div>' +
      '<div class="picker-list" id="common-picker-list">' + renderCommonPickerList() + '</div>' +
      (parsed.unknown.length ? '<div class="banner info" style="margin-top:10px">文本里还有未识别：' + esc(parsed.unknown.join('、')) + '；会原样保留，不参与计算。</div>' : '');

    const footer = '<span class="muted small">点技能切换选中；这里不用选施放时间，按这一行的伤害类型计算。</span>' +
      '<button class="btn primary" type="button" data-action="close-modal">完成</button>';

    return modalShell({
      title: '选择常用减伤',
      sub: '第六栏 · ' + util.formatTime(row.time) + ' · ' + (row.damageType ? esc(row.damageType) : '未填伤害类型') +
        ' · 已选 <span id="common-picker-count">' + selectedIds.size + '</span> 项',
      body: body,
      footer: footer
    });
  }

  function renderCommonPickerList() {
    const p = state.commonPicker;
    const dungeon = currentDungeon();
    const row = p && dungeon ? dungeon.rows[p.rowIndex] : null;
    if (!p || !row) return '';
    const lib = dungeon.snapshot.commonMits || [];
    const active = lib.filter(function (mit) { return !mit.archived; });

    if (!active.length) {
      return '<div class="empty-state" style="padding:30px 14px">' +
        '<h2>常用减伤库没有可用项</h2>' +
        '<p>请联系管理员添加或恢复常用减伤。</p>' +
        (isAdmin() ? '<button class="btn primary" type="button" data-action="goto-mits-library">去常用减伤库</button>' : '') +
      '</div>';
    }

    const parsed = engine.parseCommonMitText(row.otherMitText, lib, row.damageType);
    const selectedIds = new Set(parsed.percent.concat(parsed.shield).map(function (entry) { return entry.id; }).filter(Boolean));
    const query = p.search.trim().toLowerCase();
    const items = active.filter(function (mit) {
      if (!query) return true;
      const hay = (mit.name + ' ' + (mit.aliases || []).join(' ')).toLowerCase();
      return hay.indexOf(query) >= 0;
    });

    if (!items.length) {
      return '<div class="empty-state" style="padding:30px 14px"><p>没有匹配的减伤。</p></div>';
    }

    return items.map(function (mit) {
      const selected = selectedIds.has(mit.id);
      const effective = engine.resolveMitValue(mit, row.damageType);
      const defaultText = mit.type === 'percent' ? mit.value + '%' : util.formatNumber(mit.value);
      const effectiveText = mit.type === 'percent' ? effective + '%' : util.formatNumber(effective);
      const hasTypeValues = mit.damageTypeValues && mit.damageTypeValues.length;
      const meta = data.typeLabel(mit.type) + ' · 默认 ' + defaultText + (hasTypeValues ? ' · 本行 ' + effectiveText : '');
      return '<button class="skill-option ' + (selected ? 'selected' : 'available') + '" type="button" data-action="toggle-common-mit" data-mit="' + esc(mit.id) + '" title="' + esc(mit.note || '') + '">' +
        '<span class="skill-name">' + esc(mit.name) + '</span>' +
        '<span class="skill-meta">' + esc(meta) + '</span>' +
        '<span class="skill-status">' + (selected ? '已选' : '可选') + '</span>' +
      '</button>';
    }).join('');
  }

  function toggleCommonMit(mitId) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const p = state.commonPicker;
    const dungeon = currentDungeon();
    const row = p && dungeon ? dungeon.rows[p.rowIndex] : null;
    if (!row) return;
    const lib = dungeon.snapshot.commonMits || [];
    const mit = lib.find(function (m) { return m.id === mitId; });
    if (!mit) return;

    const parsed = engine.parseCommonMitText(row.otherMitText, lib, row.damageType);
    const selected = parsed.percent.concat(parsed.shield).some(function (entry) { return entry.id === mitId; });
    setCommonMitSelected(dungeon, row, mit, !selected);
    save();
    render();

    const list = document.getElementById('common-picker-list');
    if (list) list.innerHTML = renderCommonPickerList();
    const count = document.getElementById('common-picker-count');
    if (count) {
      const next = engine.parseCommonMitText(row.otherMitText, lib, row.damageType);
      const ids = new Set(next.percent.concat(next.shield).map(function (entry) { return entry.id; }).filter(Boolean));
      count.textContent = String(ids.size);
    }
  }

  function removeCommonMit(rowIndex, mitId) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    const row = dungeon && dungeon.rows[rowIndex];
    if (!row) return;
    const lib = dungeon.snapshot.commonMits || [];
    const mit = lib.find(function (m) { return m.id === mitId; });
    if (!mit) return;
    setCommonMitSelected(dungeon, row, mit, false);
    save();
    render();
    if (state.modal && state.modal.type === 'common-picker') {
      const list = document.getElementById('common-picker-list');
      if (list) list.innerHTML = renderCommonPickerList();
    }
  }

  /* ------------------------------------------------------------------ */
  /* timeline import modal                                              */
  /* ------------------------------------------------------------------ */

  function renderTimelineImportModal() {
    const imp = state.timelineImport;
    if (!imp) {
      setTimeout(closeModal, 0);
      return '';
    }
    const sheet = imp.sheets[imp.sheetIndex];
    if (!sheet) {
      setTimeout(closeModal, 0);
      return '';
    }
    const rows = sheet.rows;
    const headers = imp.headerRow >= 0 ? (rows[imp.headerRow] || []) : [];

    const sheetOptions = imp.sheets.map(function (s, i) {
      return '<option value="' + i + '" ' + (i === imp.sheetIndex ? 'selected' : '') + '>' +
        esc(s.name) + '（' + s.rows.length + ' 行）</option>';
    }).join('');

    let headerOptions = '<option value="-1" ' + (imp.headerRow === -1 ? 'selected' : '') + '>无标题行（第一行就是数据）</option>';
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      headerOptions += '<option value="' + i + '" ' + (imp.headerRow === i ? 'selected' : '') + '>第 ' + (i + 1) + ' 行</option>';
    }

    const body = '<div class="form-grid">' +
        '<div class="field"><label>副本名称</label><input class="input" type="text" data-import-input="timeline" data-field="name" value="' + esc(imp.name) + '"></div>' +
        '<div class="field"><label>工作表</label><select class="select" data-import="timeline" data-field="sheetIndex">' + sheetOptions + '</select></div>' +
        '<div class="field"><label>标题行</label><select class="select" data-import="timeline" data-field="headerRow">' + headerOptions + '</select></div>' +
        '<div class="field"><label>时间解析</label><select class="select" data-import="timeline" data-field="timeMode">' +
          '<option value="auto" ' + (imp.timeMode === 'auto' ? 'selected' : '') + '>自动（推荐）</option>' +
          '<option value="seconds" ' + (imp.timeMode === 'seconds' ? 'selected' : '') + '>数字按秒</option>' +
          '<option value="divide60" ' + (imp.timeMode === 'divide60' ? 'selected' : '') + '>数值 ÷ 60（修正 10:00 → 00:10）</option>' +
          '<option value="multiply60" ' + (imp.timeMode === 'multiply60' ? 'selected' : '') + '>数值 × 60</option>' +
        '</select></div>' +
      '</div>' +
      '<div class="divider"></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label>时间列</label>' + mappingSelect('timeline', 'time', imp.mapping.time, headers, false) + '</div>' +
        '<div class="field"><label>技能名列</label>' + mappingSelect('timeline', 'skill', imp.mapping.skill, headers, false) + '</div>' +
        '<div class="field"><label>技能效果列</label>' + mappingSelect('timeline', 'effect', imp.mapping.effect, headers, true) + '</div>' +
        '<div class="field"><label>伤害类型列</label>' + mappingSelect('timeline', 'damageType', imp.mapping.damageType, headers, true) + '</div>' +
        '<div class="field"><label>伤害量列</label>' + mappingSelect('timeline', 'damage', imp.mapping.damage, headers, false) + '</div>' +
        '<div class="field"><label>常用其他减伤列</label>' + mappingSelect('timeline', 'other', imp.mapping.other, headers, true) + '</div>' +
      '</div>' +
      '<div class="hint" style="margin-top:6px">时间列按上面的方式解析，导入时自动按时间升序排列。如果预览整体大了 60 倍，把“时间解析”改成“数值 ÷ 60”。</div>' +
      '<div class="divider"></div>' +
      renderTimelinePreview(imp) +
      '<div class="form-grid" style="margin-top:12px">' +
        '<div class="field"><label>第七列职业</label><select class="select" data-import="timeline" data-field="job5">' + jobOptions(imp.job5) + '</select></div>' +
        '<div class="field"><label>第八列职业</label><select class="select" data-import="timeline" data-field="job6">' + jobOptions(imp.job6) + '</select></div>' +
      '</div>' +
      '<div class="banner info" style="margin-top:12px">导入时会把这个副本要用的职业技能和常用减伤库复制一份存进去。之后改库不会影响它。' +
        ' 不知道格式？<a href="导入示例.xlsx" download>下载示例 Excel</a>。</div>';

    const built = buildTimelineRows(imp);
    const footer = '<span class="muted small">可导入 ' + built.rows.length + ' 行' +
      (built.skipped ? ' · 跳过 ' + built.skipped + ' 行（时间无法解析）' : '') + '</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="button" data-action="confirm-timeline-import" ' + (built.rows.length ? '' : 'disabled') + '>导入副本</button>' +
      '</div>';

    return modalShell({
      title: '导入副本时间轴',
      sub: esc(imp.fileName) + ' · ' + esc(sheet.name),
      body: body,
      footer: footer,
      size: 'large'
    });
  }

  function mappingSelect(kind, field, selected, headers, allowNone) {
    const max = Math.max(headers.length, Number(selected) + 1, 4);
    let opts = allowNone ? '<option value="-1" ' + (selected === -1 ? 'selected' : '') + '>不使用</option>' : '';
    for (let i = 0; i < max; i++) {
      const h = headers[i] == null ? '' : String(headers[i]).trim();
      const label = colLabel(i) + (h ? ' · ' + h.slice(0, 14) : '');
      opts += '<option value="' + i + '" ' + (selected === i ? 'selected' : '') + '>' + esc(label) + '</option>';
    }
    return '<select class="select" data-import="' + kind + '" data-field="mapping.' + field + '">' + opts + '</select>';
  }

  function renderTimelinePreview(imp) {
    const rows = imp.sheets[imp.sheetIndex].rows;
    const maxCols = Math.min(10, Math.max.apply(null, rows.slice(0, 12).map(function (r) { return r.length; }).concat([4])));
    const start = imp.headerRow >= 0 ? imp.headerRow + 1 : 0;
    const shown = rows.slice(start, start + 8);

    let head = '<tr>';
    for (let i = 0; i < maxCols; i++) {
      const header = imp.headerRow >= 0 ? String((rows[imp.headerRow] || [])[i] || '') : '';
      head += '<th class="' + mappedClass(imp.mapping, i) + '">' + colLabel(i) + (header ? ' · ' + esc(header.slice(0, 14)) : '') + '</th>';
    }
    head += '</tr>';

    const body = shown.map(function (row) {
      let tr = '<tr>';
      for (let i = 0; i < maxCols; i++) {
        const raw = row[i] == null ? '' : row[i];
        let display = String(raw);
        if (imp.mapping.time === i && raw !== '') {
          const parsed = util.parseTime(raw, imp.timeMode);
          if (isFinite(parsed)) display = util.formatTime(parsed);
        }
        tr += '<td title="' + esc(String(raw)) + '">' + esc(display.slice(0, 40)) + '</td>';
      }
      tr += '</tr>';
      return tr;
    }).join('');

    return '<div class="preview-wrap"><table class="preview-table"><thead>' + head + '</thead><tbody>' +
      (body || '<tr><td colspan="' + maxCols + '" class="muted">没有可预览的数据</td></tr>') +
      '</tbody></table></div>';
  }

  function mappedClass(mapping, index) {
    if (mapping.time === index) return 'map-time';
    if (mapping.skill === index) return 'map-skill';
    if (mapping.effect === index) return 'map-effect';
    if (mapping.damageType === index) return 'map-dtype';
    if (mapping.damage === index) return 'map-damage';
    if (mapping.other === index) return 'map-other';
    return '';
  }

  function colLabel(index) {
    let i = Number(index);
    if (!isFinite(i) || i < 0) return '—';
    let out = '';
    do {
      out = String.fromCharCode(65 + (i % 26)) + out;
      i = Math.floor(i / 26) - 1;
    } while (i >= 0);
    return out;
  }

  function detectHeaderRow(rows) {
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const joined = (rows[i] || []).map(function (v) { return String(v || ''); }).join('|');
      if (/(时间|time)/i.test(joined) && /(技能|机制|boss|name)/i.test(joined)) return i;
    }
    return -1;
  }

  function detectTimelineMapping(headers, columnCount) {
    if (!headers || !headers.length) {
      const count = columnCount || 6;
      if (count >= 6) return { time: 0, skill: 1, effect: 2, damageType: 3, damage: 4, other: 5 };
      if (count >= 5) return { time: 0, skill: 1, effect: 2, damageType: -1, damage: 3, other: 4 };
      return { time: 0, skill: 1, effect: -1, damageType: -1, damage: 2, other: 3 };
    }

    const used = new Set();
    function findExact(regexes) {
      for (let i = 0; i < headers.length; i++) {
        if (used.has(i)) continue;
        if (regexes.some(function (re) { return re.test(String(headers[i] || '')); })) {
          used.add(i);
          return i;
        }
      }
      return -1;
    }
    function findWithFallback(regexes, fallback) {
      for (let i = 0; i < headers.length; i++) {
        if (used.has(i)) continue;
        if (regexes.some(function (re) { return re.test(String(headers[i] || '')); })) {
          used.add(i);
          return i;
        }
      }
      for (let i = fallback; i < headers.length; i++) {
        if (!used.has(i)) {
          used.add(i);
          return i;
        }
      }
      return -1;
    }

    // “技能效果”和“伤害类型”都容易和别的列名撞，所以先单独认它们。
    const effect = findExact([/效果|effect|说明|描述/i]);
    const damageType = findExact([/伤害类型|damage.?type|属性类型/i]);
    const time = findWithFallback([/时间|time|秒|分/i], 0);
    const skill = findWithFallback([/技能|机制|名称|name|boss/i], 1);
    const damageFallback = effect >= 0
      ? (damageType >= 0 ? 4 : 3)
      : (damageType >= 0 ? 3 : 2);
    const damage = findWithFallback([/伤害量|伤害|damage/i], damageFallback);
    const otherFallback = effect >= 0
      ? (damageType >= 0 ? 5 : 4)
      : (damageType >= 0 ? 4 : 3);
    const other = findWithFallback([/减伤|其他|mit/i], otherFallback);
    return { time: time, skill: skill, effect: effect, damageType: damageType, damage: damage, other: other };
  }

  function guessTimeMode(imp) {
    if (!imp || imp.mapping.time < 0) return 'auto';
    const sheet = imp.sheets[imp.sheetIndex];
    if (!sheet) return 'auto';
    const rows = sheet.rows;
    const start = imp.headerRow >= 0 ? imp.headerRow + 1 : 0;
    let count = 0;
    let allMultiples = true;
    let max = 0;

    for (let i = start; i < rows.length; i++) {
      const raw = (rows[i] || [])[imp.mapping.time];
      if (raw === '' || raw == null) continue;
      // Only auto-correct columns that are Excel time fractions.
      if (typeof raw !== 'number' || raw < 0 || raw >= 1) return 'auto';
      const seconds = util.parseTime(raw);
      if (!isFinite(seconds)) return 'auto';
      count++;
      if (Math.abs(seconds / 60 - Math.round(seconds / 60)) > 1e-6) allMultiples = false;
      if (seconds > max) max = seconds;
    }

    // 10:00、35:00 这种“整分钟”的 Excel 时钟，很可能是把 00:10、00:35 读成了分。
    if (count >= 3 && allMultiples && max >= 300) return 'divide60';
    return 'auto';
  }

  function autoDetectTimeline(imp) {
    const sheet = imp.sheets[imp.sheetIndex];
    const rows = sheet.rows;
    imp.headerRow = detectHeaderRow(rows);
    const headers = imp.headerRow >= 0 ? (rows[imp.headerRow] || []) : [];
    imp.mapping = detectTimelineMapping(headers, (rows[0] || []).length);
    imp.timeMode = guessTimeMode(imp);
  }

  function buildTimelineRows(imp) {
    const sheet = imp.sheets[imp.sheetIndex];
    const rows = sheet ? sheet.rows : [];
    const start = imp.headerRow >= 0 ? imp.headerRow + 1 : 0;
    const out = [];
    let skipped = 0;
    for (let i = start; i < rows.length; i++) {
      const row = rows[i] || [];
      const bossSkill = imp.mapping.skill >= 0 ? String(row[imp.mapping.skill] == null ? '' : row[imp.mapping.skill]).trim() : '';
      const effect = imp.mapping.effect >= 0 ? String(row[imp.mapping.effect] == null ? '' : row[imp.mapping.effect]).trim() : '';
      const damageType = imp.mapping.damageType >= 0 ? String(row[imp.mapping.damageType] == null ? '' : row[imp.mapping.damageType]).trim() : '';
      const other = imp.mapping.other >= 0 ? String(row[imp.mapping.other] == null ? '' : row[imp.mapping.other]).trim() : '';
      const damage = imp.mapping.damage >= 0 ? util.parseDamage(row[imp.mapping.damage]) : 0;
      if (!bossSkill && !effect && !other && !damage) continue;
      const time = imp.mapping.time >= 0 ? util.parseTime(row[imp.mapping.time], imp.timeMode) : NaN;
      if (!isFinite(time)) {
        skipped++;
        continue;
      }
      out.push({ time: time, bossSkill: bossSkill, skillEffect: effect, damageType: damageType, damage: damage, otherMitText: other });
    }
    out.sort(function (a, b) { return a.time - b.time; });
    return { rows: out, skipped: skipped };
  }

  /* ------------------------------------------------------------------ */
  /* skill import modal                                                 */
  /* ------------------------------------------------------------------ */

  function renderSkillImportModal() {
    const imp = state.skillImport;
    if (!imp) {
      setTimeout(closeModal, 0);
      return '';
    }
    const sheet = imp.sheets[imp.sheetIndex];
    if (!sheet) {
      setTimeout(closeModal, 0);
      return '';
    }
    const rows = sheet.rows;
    const headers = imp.headerRow >= 0 ? (rows[imp.headerRow] || []) : [];
    const sheetOptions = imp.sheets.map(function (s, i) {
      return '<option value="' + i + '" ' + (i === imp.sheetIndex ? 'selected' : '') + '>' + esc(s.name) + '（' + s.rows.length + ' 行）</option>';
    }).join('');
    let headerOptions = '<option value="-1" ' + (imp.headerRow === -1 ? 'selected' : '') + '>无标题行</option>';
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      headerOptions += '<option value="' + i + '" ' + (imp.headerRow === i ? 'selected' : '') + '>第 ' + (i + 1) + ' 行</option>';
    }

    const job = data.jobById(state.db, imp.jobId);
    const body = '<div class="form-grid">' +
        '<div class="field"><label>目标职业</label><div class="input" style="display:flex;align-items:center">' + (job ? esc(job.name) : '—') + '</div></div>' +
        '<div class="field"><label>工作表</label><select class="select" data-import="skills" data-field="sheetIndex">' + sheetOptions + '</select></div>' +
        '<div class="field"><label>标题行</label><select class="select" data-import="skills" data-field="headerRow">' + headerOptions + '</select></div>' +
        '<div class="field"><label>导入方式</label><select class="select" data-import="skills" data-field="mode">' +
          '<option value="replace" ' + (imp.mode === 'replace' ? 'selected' : '') + '>替换现有技能表</option>' +
          '<option value="append" ' + (imp.mode === 'append' ? 'selected' : '') + '>追加 / 更新同名技能</option>' +
        '</select></div>' +
      '</div>' +
      '<div class="divider"></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label>技能名列</label>' + mappingSelect('skills', 'name', imp.mapping.name, headers, false) + '</div>' +
        '<div class="field"><label>CD 列</label>' + mappingSelect('skills', 'cd', imp.mapping.cd, headers, true) + '</div>' +
        '<div class="field"><label>类型列</label>' + mappingSelect('skills', 'type', imp.mapping.type, headers, true) + '</div>' +
        '<div class="field"><label>数值列</label>' + mappingSelect('skills', 'value', imp.mapping.value, headers, false) + '</div>' +
        '<div class="field"><label>持续时间列</label>' + mappingSelect('skills', 'duration', imp.mapping.duration, headers, true) + '</div>' +
        '<div class="field"><label>备注列</label>' + mappingSelect('skills', 'note', imp.mapping.note, headers, true) + '</div>' +
        '<div class="field"><label>类型列为空时默认</label><select class="select" data-import="skills" data-field="defaultType">' +
          '<option value="percent" ' + (imp.defaultType === 'percent' ? 'selected' : '') + '>百分比减伤</option>' +
          '<option value="shield" ' + (imp.defaultType === 'shield' ? 'selected' : '') + '>盾值</option>' +
          '<option value="none" ' + (imp.defaultType === 'none' ? 'selected' : '') + '>不参与计算</option>' +
        '</select></div>' +
      '</div>' +
      '<div class="divider"></div>' +
      renderSkillImportPreview(imp) +
      '<div class="banner info" style="margin-top:12px">替换会清空该职业当前的技能表，但不会影响已经导入的副本（它们用的是导入时的快照）。</div>';

    const skills = buildSkillsFromImport(imp);
    const footer = '<span class="muted small">识别到 ' + skills.length + ' 个技能</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="button" data-action="confirm-skill-import" ' + (skills.length ? '' : 'disabled') + '>导入技能表</button>' +
      '</div>';

    return modalShell({
      title: '导入职业技能表',
      sub: esc(imp.fileName) + ' · ' + esc(sheet.name),
      body: body,
      footer: footer,
      size: 'large'
    });
  }

  function renderSkillImportPreview(imp) {
    const skills = buildSkillsFromImport(imp).slice(0, 8);
    if (!skills.length) {
      return '<div class="empty-state" style="padding:26px 14px"><p>还没有识别到技能，检查列对应。</p></div>';
    }
    const rows = skills.map(function (s) {
      return '<tr>' +
        '<td>' + esc(s.name) + '</td>' +
        '<td>' + data.formatDuration(s.cd) + '</td>' +
        '<td><span class="tag ' + s.type + '">' + data.typeLabel(s.type) + '</span></td>' +
        '<td>' + (s.type === 'percent' ? s.value + '%' : s.type === 'shield' ? util.formatNumber(s.value) : '—') + '</td>' +
        '<td>' + (s.duration ? data.formatDuration(s.duration) : '—') + '</td>' +
        '<td class="muted">' + esc(s.note || '') + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="preview-wrap"><table class="preview-table">' +
      '<thead><tr><th>技能名</th><th>CD</th><th>类型</th><th>数值</th><th>持续</th><th>备注</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function detectHeaderRowSkills(rows) {
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const joined = (rows[i] || []).map(function (v) { return String(v || ''); }).join('|');
      if (/(技能|名称|name)/i.test(joined) && /(cd|冷却|复唱|减伤|数值|持续|类型)/i.test(joined)) return i;
    }
    return -1;
  }

  function detectSkillMapping(headers) {
    if (!headers || !headers.length) return { name: 0, cd: 1, type: 2, value: 3, duration: 4, note: 5 };
    const used = new Set();
    function pick(regexes, fallback) {
      for (let i = 0; i < headers.length; i++) {
        if (used.has(i)) continue;
        if (regexes.some(function (re) { return re.test(String(headers[i] || '')); })) {
          used.add(i);
          return i;
        }
      }
      for (let i = fallback; i < headers.length; i++) {
        if (!used.has(i)) {
          used.add(i);
          return i;
        }
      }
      return -1;
    }
    return {
      name: pick([/技能|名称|name/i], 0),
      cd: pick([/cd|冷却|复唱/i], 1),
      type: pick([/类型|type/i], 2),
      value: pick([/数值|减伤|值|value|%/i], 3),
      duration: pick([/持续|duration/i], 4),
      note: pick([/备注|note/i], 5)
    };
  }

  function autoDetectSkills(imp) {
    const rows = imp.sheets[imp.sheetIndex].rows;
    imp.headerRow = detectHeaderRowSkills(rows);
    const headers = imp.headerRow >= 0 ? (rows[imp.headerRow] || []) : [];
    imp.mapping = detectSkillMapping(headers);
    if (imp.mapping.type < 0) {
      const valueHeader = headers[imp.mapping.value] || '';
      imp.defaultType = /盾/.test(String(valueHeader)) ? 'shield' : 'percent';
    }
  }

  function parseSkillType(raw, fallback) {
    const s = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!s) return fallback || 'percent';
    if (/盾|shield|barrier/.test(s)) return 'shield';
    if (/百分|percent|%|减伤/.test(s)) return 'percent';
    if (/不参与|none|无|治疗/.test(s)) return 'none';
    return fallback || 'percent';
  }

  function buildSkillsFromImport(imp) {
    const sheet = imp.sheets[imp.sheetIndex];
    const rows = sheet ? sheet.rows : [];
    const start = imp.headerRow >= 0 ? imp.headerRow + 1 : 0;
    const out = [];
    for (let i = start; i < rows.length; i++) {
      const row = rows[i] || [];
      const name = imp.mapping.name >= 0 ? String(row[imp.mapping.name] == null ? '' : row[imp.mapping.name]).trim() : '';
      if (!name) continue;
      const cdRaw = imp.mapping.cd >= 0 ? row[imp.mapping.cd] : '';
      const cd = util.parseTime(cdRaw);
      const type = imp.mapping.type >= 0 ? parseSkillType(row[imp.mapping.type], imp.defaultType) : imp.defaultType;
      const value = imp.mapping.value >= 0 ? util.parseValue(row[imp.mapping.value]) : 0;
      const durationRaw = imp.mapping.duration >= 0 ? row[imp.mapping.duration] : '';
      const duration = util.parseTime(durationRaw);
      const note = imp.mapping.note >= 0 ? String(row[imp.mapping.note] == null ? '' : row[imp.mapping.note]).trim() : '';
      out.push({
        name: name,
        cd: isFinite(cd) ? Math.max(0, cd) : 0,
        type: type,
        value: Math.max(0, value),
        duration: isFinite(duration) ? Math.max(0, duration) : 0,
        note: note
      });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* common mitigation import modal                                     */
  /* ------------------------------------------------------------------ */

  function renderMitImportModal() {
    const imp = state.mitImport;
    if (!imp) {
      setTimeout(closeModal, 0);
      return '';
    }
    const sheet = imp.sheets[imp.sheetIndex];
    if (!sheet) {
      setTimeout(closeModal, 0);
      return '';
    }
    const rows = sheet.rows;
    const headers = imp.headerRow >= 0 ? (rows[imp.headerRow] || []) : [];
    const sheetOptions = imp.sheets.map(function (s, i) {
      return '<option value="' + i + '" ' + (i === imp.sheetIndex ? 'selected' : '') + '>' + esc(s.name) + '（' + s.rows.length + ' 行）</option>';
    }).join('');
    let headerOptions = '<option value="-1" ' + (imp.headerRow === -1 ? 'selected' : '') + '>无标题行</option>';
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      headerOptions += '<option value="' + i + '" ' + (imp.headerRow === i ? 'selected' : '') + '>第 ' + (i + 1) + ' 行</option>';
    }

    const body = '<div class="form-grid">' +
        '<div class="field"><label>工作表</label><select class="select" data-import="mits" data-field="sheetIndex">' + sheetOptions + '</select></div>' +
        '<div class="field"><label>标题行</label><select class="select" data-import="mits" data-field="headerRow">' + headerOptions + '</select></div>' +
        '<div class="field"><label>导入方式</label><select class="select" data-import="mits" data-field="mode">' +
          '<option value="replace" ' + (imp.mode === 'replace' ? 'selected' : '') + '>替换现有减伤库</option>' +
          '<option value="append" ' + (imp.mode === 'append' ? 'selected' : '') + '>追加 / 更新同名减伤</option>' +
        '</select></div>' +
        '<div class="field"><label>类型列为空时默认</label><select class="select" data-import="mits" data-field="defaultType">' +
          '<option value="percent" ' + (imp.defaultType === 'percent' ? 'selected' : '') + '>百分比减伤</option>' +
          '<option value="shield" ' + (imp.defaultType === 'shield' ? 'selected' : '') + '>盾值</option>' +
        '</select></div>' +
      '</div>' +
      '<div class="divider"></div>' +
      '<div class="form-grid">' +
        '<div class="field"><label>名称列</label>' + mappingSelect('mits', 'name', imp.mapping.name, headers, false) + '</div>' +
        '<div class="field"><label>别称列</label>' + mappingSelect('mits', 'aliases', imp.mapping.aliases, headers, true) + '</div>' +
        '<div class="field"><label>类型列</label>' + mappingSelect('mits', 'type', imp.mapping.type, headers, true) + '</div>' +
        '<div class="field"><label>数值列</label>' + mappingSelect('mits', 'value', imp.mapping.value, headers, false) + '</div>' +
        '<div class="field"><label>按伤害类型列</label>' + mappingSelect('mits', 'typeValues', imp.mapping.typeValues, headers, true) + '</div>' +
        '<div class="field"><label>备注列</label>' + mappingSelect('mits', 'note', imp.mapping.note, headers, true) + '</div>' +
      '</div>' +
      '<div class="divider"></div>' +
      renderMitImportPreview(imp) +
      '<div class="banner info" style="margin-top:12px">替换会清空当前常用减伤库，但不会影响已经导入的副本（它们用的是导入时的快照）。</div>';

    const mits = buildMitsFromImport(imp);
    const footer = '<span class="muted small">识别到 ' + mits.length + ' 条减伤</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="button" data-action="confirm-mit-import" ' + (mits.length ? '' : 'disabled') + '>导入减伤库</button>' +
      '</div>';

    return modalShell({
      title: '导入常用减伤库',
      sub: esc(imp.fileName) + ' · ' + esc(sheet.name),
      body: body,
      footer: footer,
      size: 'large'
    });
  }

  function renderMitImportPreview(imp) {
    const mits = buildMitsFromImport(imp).slice(0, 8);
    if (!mits.length) {
      return '<div class="empty-state" style="padding:26px 14px"><p>还没有识别到减伤，检查列对应。</p></div>';
    }
    const rows = mits.map(function (m) {
      const typeText = (m.damageTypeValues || []).map(function (item) {
        return item.type + ' ' + (m.type === 'percent' ? item.value + '%' : util.formatNumber(item.value));
      }).join(' · ');
      return '<tr>' +
        '<td>' + esc(m.name) + '</td>' +
        '<td class="muted">' + esc((m.aliases || []).join('、')) + '</td>' +
        '<td><span class="tag ' + m.type + '">' + data.typeLabel(m.type) + '</span></td>' +
        '<td>' + (m.type === 'percent' ? m.value + '%' : util.formatNumber(m.value)) + '</td>' +
        '<td class="muted">' + esc(typeText || '—') + '</td>' +
        '<td class="muted">' + esc(m.note || '') + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="preview-wrap"><table class="preview-table">' +
      '<thead><tr><th>名称</th><th>别称</th><th>类型</th><th>数值</th><th>按伤害类型</th><th>备注</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function detectHeaderRowMits(rows) {
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const joined = (rows[i] || []).map(function (v) { return String(v || ''); }).join('|');
      if (/(名称|技能|name)/i.test(joined) && /(数值|减伤|类型|value)/i.test(joined)) return i;
    }
    return -1;
  }

  function detectMitMapping(headers) {
    if (!headers || !headers.length) return { name: 0, aliases: 1, type: 2, value: 3, note: 4 };
    const used = new Set();
    function pick(regexes, fallback) {
      for (let i = 0; i < headers.length; i++) {
        if (used.has(i)) continue;
        if (regexes.some(function (re) { return re.test(String(headers[i] || '')); })) {
          used.add(i);
          return i;
        }
      }
      for (let i = fallback; i < headers.length; i++) {
        if (!used.has(i)) {
          used.add(i);
          return i;
        }
      }
      return -1;
    }
    const name = pick([/名称|技能|name/i], 0);
    const aliases = pick([/别称|别名|alias/i], 1);
    const typeValues = pick([/按伤害类型|伤害类型|类型数值|type.?values/i], 4);
    const type = pick([/类型|type/i], 2);
    const value = pick([/数值|减伤|值|value|%/i], 3);
    const note = pick([/备注|note/i], 5);
    return { name: name, aliases: aliases, type: type, value: value, typeValues: typeValues, note: note };
  }

  function autoDetectMits(imp) {
    const rows = imp.sheets[imp.sheetIndex].rows;
    imp.headerRow = detectHeaderRowMits(rows);
    const headers = imp.headerRow >= 0 ? (rows[imp.headerRow] || []) : [];
    imp.mapping = detectMitMapping(headers);
    if (imp.mapping.type < 0) {
      const valueHeader = headers[imp.mapping.value] || '';
      imp.defaultType = /盾/.test(String(valueHeader)) ? 'shield' : 'percent';
    }
  }

  function buildMitsFromImport(imp) {
    const sheet = imp.sheets[imp.sheetIndex];
    const rows = sheet ? sheet.rows : [];
    const start = imp.headerRow >= 0 ? imp.headerRow + 1 : 0;
    const out = [];
    for (let i = start; i < rows.length; i++) {
      const row = rows[i] || [];
      const name = imp.mapping.name >= 0 ? String(row[imp.mapping.name] == null ? '' : row[imp.mapping.name]).trim() : '';
      if (!name) continue;
      const aliasesRaw = imp.mapping.aliases >= 0 ? String(row[imp.mapping.aliases] == null ? '' : row[imp.mapping.aliases]) : '';
      const aliases = aliasesRaw.split(/[,，、/;；]/).map(function (s) { return s.trim(); }).filter(Boolean);
      const type = imp.mapping.type >= 0 ? parseSkillType(row[imp.mapping.type], imp.defaultType) : imp.defaultType;
      const value = imp.mapping.value >= 0 ? util.parseValue(row[imp.mapping.value]) : 0;
      const typeValuesRaw = imp.mapping.typeValues >= 0 && row[imp.mapping.typeValues] != null ? row[imp.mapping.typeValues] : '';
      const damageTypeValues = data.parseTypeValueText(String(typeValuesRaw));
      const note = imp.mapping.note >= 0 ? String(row[imp.mapping.note] == null ? '' : row[imp.mapping.note]).trim() : '';
      out.push({
        name: name,
        aliases: aliases,
        type: type === 'none' ? 'percent' : type,
        value: Math.max(0, value),
        damageTypeValues: damageTypeValues,
        note: note
      });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* edit modals                                                        */
  /* ------------------------------------------------------------------ */

  function renderSkillEditModal() {
    const m = state.modal;
    const job = data.jobById(state.db, m.jobId);
    if (!job) {
      setTimeout(closeModal, 0);
      return '';
    }
    const skill = m.skill || { id: '', name: '', cd: 0, type: 'percent', value: 10, duration: 0, note: '' };
    const body = '<form id="skill-edit-form" data-form="skill-edit">' +
      '<input type="hidden" name="jobId" value="' + job.id + '">' +
      '<input type="hidden" name="skillId" value="' + esc(skill.id) + '">' +
      '<div class="form-grid">' +
        '<div class="field full"><label>技能名</label><input class="input" type="text" name="name" required value="' + esc(skill.name) + '" placeholder="例如：节制"></div>' +
        '<div class="field"><label>CD（秒）</label><input class="input" type="number" name="cd" min="0" step="0.1" value="' + skill.cd + '"></div>' +
        '<div class="field"><label>类型</label><select class="select" name="type">' +
          '<option value="percent" ' + (skill.type === 'percent' ? 'selected' : '') + '>百分比减伤</option>' +
          '<option value="shield" ' + (skill.type === 'shield' ? 'selected' : '') + '>盾值</option>' +
          '<option value="none" ' + (skill.type === 'none' ? 'selected' : '') + '>不参与计算</option>' +
        '</select></div>' +
        '<div class="field"><label>数值</label><input class="input" type="number" name="value" min="0" step="0.1" value="' + skill.value + '"><div class="hint">百分比填 10 表示 10%；盾值填实际护盾量。</div></div>' +
        '<div class="field"><label>持续时间（秒）</label><input class="input" type="number" name="duration" min="0" step="0.1" value="' + skill.duration + '"><div class="hint">0 表示只作用于施放所在行。</div></div>' +
        '<div class="field full"><label>备注</label><input class="input" type="text" name="note" value="' + esc(skill.note || '') + '"></div>' +
      '</div>' +
    '</form>';
    const footer = '<span class="muted small">改动只影响之后导入的新副本。</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="submit" form="skill-edit-form">保存</button>' +
      '</div>';
    return modalShell({
      title: skill.id ? '编辑技能' : '添加技能',
      sub: esc(job.name),
      body: body,
      footer: footer,
      size: 'small'
    });
  }

  function renderMitEditModal() {
    const m = state.modal;
    const mit = m.mit || { id: '', name: '', aliases: [], type: 'percent', value: 10, damageTypeValues: [], note: '' };
    const typeValuesText = (mit.damageTypeValues || []).map(function (item) {
      return item.type + '=' + item.value;
    }).join('\n');
    const body = '<form id="mit-edit-form" data-form="mit-edit">' +
      '<input type="hidden" name="mitId" value="' + esc(mit.id) + '">' +
      '<div class="form-grid">' +
        '<div class="field full"><label>名称</label><input class="input" type="text" name="name" required value="' + esc(mit.name) + '" placeholder="例如：血仇"></div>' +
        '<div class="field full"><label>别称（用逗号分隔）</label><input class="input" type="text" name="aliases" value="' + esc((mit.aliases || []).join('，')) + '" placeholder="例如：Reprisal"></div>' +
        '<div class="field"><label>类型</label><select class="select" name="type">' +
          '<option value="percent" ' + (mit.type === 'percent' ? 'selected' : '') + '>百分比减伤</option>' +
          '<option value="shield" ' + (mit.type === 'shield' ? 'selected' : '') + '>盾值</option>' +
        '</select></div>' +
        '<div class="field"><label>默认数值</label><input class="input" type="number" name="value" min="0" step="0.1" value="' + mit.value + '"></div>' +
        '<div class="field full"><label>按伤害类型（每行：类型=数值）</label>' +
          '<textarea class="input" name="typeValues" rows="3" placeholder="魔法=5&#10;物理=10">' + esc(typeValuesText) + '</textarea>' +
          '<div class="hint">没匹配到的伤害类型会用上面的默认数值；留空表示所有类型都用默认值。也支持分号或逗号分隔。</div>' +
        '</div>' +
        '<div class="field full"><label>备注</label><input class="input" type="text" name="note" value="' + esc(mit.note || '') + '"></div>' +
      '</div>' +
    '</form>';
    const footer = '<span class="muted small">改动只影响之后导入的新副本。</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="submit" form="mit-edit-form">保存</button>' +
      '</div>';
    return modalShell({
      title: mit.id ? '编辑常用减伤' : '添加常用减伤',
      body: body,
      footer: footer,
      size: 'small'
    });
  }

  function renderOtherMitModal() {
    const m = state.modal;
    const dungeon = currentDungeon();
    if (!dungeon || !dungeon.rows[m.rowIndex]) {
      setTimeout(closeModal, 0);
      return '';
    }
    const row = dungeon.rows[m.rowIndex];
    const body = '<form id="other-mit-form" data-form="other-mit">' +
      '<input type="hidden" name="rowIndex" value="' + m.rowIndex + '">' +
      '<div class="field"><label>常用其他减伤（' + util.formatTime(row.time) + ' · ' + esc(row.bossSkill || '') + '）</label>' +
        '<input class="input" type="text" name="text" value="' + esc(row.otherMitText) + '" data-preview="other-mit" placeholder="例如：血仇+牵制+昏乱">' +
        '<div class="hint">用 +、,、/ 分隔。会按常用减伤库里的名称/别称识别。</div>' +
      '</div>' +
      '<div class="divider"></div>' +
      '<div id="other-mit-preview">' + renderOtherMitPreview(row.otherMitText, dungeon, row.damageType) + '</div>' +
    '</form>';
    const footer = '<span class="muted small">只改这一行，不影响其他行。</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="submit" form="other-mit-form">保存</button>' +
      '</div>';
    return modalShell({
      title: '编辑其他减伤',
      body: body,
      footer: footer,
      size: 'small'
    });
  }

  function renderOtherMitPreview(text, dungeon, damageType) {
    const parsed = engine.parseCommonMitText(text, dungeon.snapshot.commonMits, damageType);
    const summary = engine.commonMitSummary(parsed);
    if (!summary) return '<div class="muted small">没有识别到减伤。</div>';
    const bits = [];
    if (summary.percent > 0) bits.push('<span class="parse-ok">约 ' + summary.percent.toFixed(1) + '% 减伤</span>');
    if (summary.shield > 0) bits.push('<span class="parse-ok">护盾 ' + util.formatNumber(summary.shield) + '</span>');
    if (summary.unknown.length) bits.push('<span class="parse-warn">未识别：' + esc(summary.unknown.join('、')) + '</span>');
    return '<div class="small">' + bits.join(' · ') + '</div>';
  }

  function openCastTimeEditor(col, rowIndex, skillId) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    const row = dungeon.rows[rowIndex];
    const cast = row && (row.assignments[col] || []).find(function (a) { return a.skillId === skillId; });
    if (!cast) return;
    openModal({ type: 'cast-time', col: col, rowIndex: rowIndex, skillId: skillId });
  }

  function renderCastTimeModal() {
    const m = state.modal;
    const dungeon = currentDungeon();
    const row = dungeon && dungeon.rows[m.rowIndex];
    const cast = row && (row.assignments[m.col] || []).find(function (a) { return a.skillId === m.skillId; });
    if (!row || !cast) {
      setTimeout(closeModal, 0);
      return '';
    }
    const skills = (dungeon.snapshot.jobs[dungeon.bindings[m.col]] || []);
    const skill = skills.find(function (s) { return s.id === m.skillId; });
    if (!skill) {
      setTimeout(closeModal, 0);
      return '';
    }
    const castTime = cast.castTime != null && isFinite(Number(cast.castTime)) ? Number(cast.castTime) : row.time;
    const body = '<form id="cast-time-form" data-form="cast-time">' +
      '<input type="hidden" name="col" value="' + esc(m.col) + '">' +
      '<input type="hidden" name="rowIndex" value="' + m.rowIndex + '">' +
      '<input type="hidden" name="skillId" value="' + esc(m.skillId) + '">' +
      '<div class="field"><label>' + esc(skill.name) + ' 的施放时间</label>' +
        '<input class="input" type="text" name="time" autocomplete="off" value="' + esc(util.formatTime(castTime)) + '">' +
        '<div class="hint">这一行的时间是 ' + util.formatTime(row.time) + '；可填 00:08、8、1:30。</div>' +
      '</div>' +
    '</form>';
    const footer = '<span class="muted small">改时间后 CD 和覆盖范围会重新计算。</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="submit" form="cast-time-form">保存</button>' +
      '</div>';
    return modalShell({
      title: '修改施放时间',
      sub: esc(skill.name),
      body: body,
      footer: footer,
      size: 'small'
    });
  }

  function saveCastTimeForm(fd) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    const col = String(fd.get('col') || '');
    const rowIndex = Number(fd.get('rowIndex'));
    const skillId = String(fd.get('skillId') || '');
    const row = dungeon.rows[rowIndex];
    const cast = row && (row.assignments[col] || []).find(function (a) { return a.skillId === skillId; });
    if (!cast) return;

    const time = util.parseTime(String(fd.get('time') || ''));
    if (!isFinite(time)) {
      toast('时间格式不对，例如 00:08 / 8 / 1:30', 'error');
      return;
    }

    const status = engine.skillStatus(dungeon, col, rowIndex, skillId, time, true);
    if (status.status !== 'available') {
      toast(availabilityText(status), 'error');
      return;
    }

    cast.castTime = time;
    dungeon.updatedAt = Date.now();
    if (state.shared) {
      sharedSend('set_cast', { rowId: row.id, col: col, skillId: skillId, castTime: time });
    }
    save();
    closeModal();
    render();
  }

  function renderTextInputModal() {
    const m = state.modal;
    const body = '<form id="text-input-form" data-form="text-input">' +
      '<input type="hidden" name="context" value="' + esc(m.context || '') + '">' +
      '<input type="hidden" name="id" value="' + esc(m.id || '') + '">' +
      '<div class="field"><label>' + esc(m.label || '名称') + '</label>' +
        '<input class="input" type="text" name="value" required value="' + esc(m.value || '') + '">' +
      '</div>' +
    '</form>';
    const footer = '<div></div><div class="toolbar-group">' +
      '<button class="btn" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn primary" type="submit" form="text-input-form">保存</button>' +
    '</div>';
    return modalShell({
      title: m.title || '输入',
      body: body,
      footer: footer,
      size: 'small'
    });
  }

  function renderConfirmModal() {
    const m = state.modal;
    const footer = '<div></div><div class="toolbar-group">' +
      '<button class="btn" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn ' + (m.danger ? 'danger' : 'primary') + '" type="button" data-action="confirm-dialog">' + esc(m.confirmLabel || '确定') + '</button>' +
    '</div>';
    return modalShell({
      title: m.title || '确认',
      body: '<div style="font-size:13px;line-height:1.7">' + (m.message || '') + '</div>',
      footer: footer,
      size: 'small'
    });
  }

  function shareHostWarning() {
    if (location.protocol === 'file:') {
      return '<div class="banner warn" style="margin-top:8px">当前是 file:// 打开，生成的链接只能在这台电脑上打开。要发给别人，先把网页部署到网址。</div>';
    }
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      return '<div class="banner warn" style="margin-top:8px">当前是本地地址（localhost），链接只能在这台电脑打开。要发给别人，先把网页部署到网址。</div>';
    }
    return '';
  }

  function shareLinkRow(label, value) {
    return '<div class="field">' +
      '<label>' + esc(label) + '</label>' +
      '<div class="share-link-row">' +
        '<input class="input" readonly value="' + esc(value) + '">' +
        '<button class="btn small" type="button" data-action="copy-text" data-copy="' + esc(value) + '">复制</button>' +
      '</div>' +
    '</div>';
  }

  function renderShareCreateModal() {
    const m = state.modal;
    const dungeon = currentDungeon();
    if (!dungeon) {
      setTimeout(closeModal, 0);
      return '';
    }
    const mock = !NZ.cloud.hasSupabaseConfig();
    const body = '<form id="share-create-form" data-form="share-create">' +
      '<div class="form-grid">' +
        '<div class="field"><label>共享名称</label><input class="input" name="name" required maxlength="120" value="' + esc(m.name || dungeon.name) + '"></div>' +
        '<div class="field"><label>你的显示名</label><input class="input" name="displayName" required maxlength="40" value="' + esc(m.displayName || getDisplayName()) + '" placeholder="例如：白魔玩家"></div>' +
        '<div class="field full"><div class="hint">' +
          (mock
            ? '还没有配置 Supabase，这次使用本机模拟共享：只适合同一浏览器的多个标签页测试，不能真正发给别人。'
            : '创建后会生成编辑链接和只读链接。共享的是当前这份轴的快照，不会动本地数据。') +
        '</div></div>' +
      '</div>' +
      shareHostWarning() +
    '</form>';
    const footer = '<span class="muted small">共享轴和本地轴是两份。</span>' +
      '<div class="toolbar-group">' +
        '<button class="btn" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn primary" type="submit" form="share-create-form">创建共享</button>' +
      '</div>';
    return modalShell({ title: '共享这份轴', body: body, footer: footer, size: 'small' });
  }

  function renderShareResultModal() {
    const m = state.modal;
    const mock = m.mode === 'mock';
    const body = '<div class="share-links">' +
      shareLinkRow('编辑链接（可修改）', m.links.edit) +
      shareLinkRow('只读链接（只能看）', m.links.view) +
      '</div>' +
      '<div class="hint" style="margin-top:8px">编辑链接具有管理权限；重置链接后旧链接会立即失效。关闭前请先复制链接，之后可以用编辑链接重新打开。</div>' +
      (mock
        ? '<div class="banner info" style="margin-top:10px">本机模拟模式：链接只对同一浏览器的标签页有效。要真正分享，先在 assets/config.js 配置 Supabase 并执行 supabase/schema.sql。</div>'
        : '') +
      shareHostWarning();
    const footer = '<div></div><div class="toolbar-group">' +
      '<button class="btn" type="button" data-action="close-modal">关闭</button>' +
      '<button class="btn primary" type="button" data-action="enter-shared">进入共享轴</button>' +
    '</div>';
    return modalShell({
      title: m.title || '共享已创建',
      sub: mock ? '本机模拟共享' : 'Supabase 云端共享',
      body: body,
      footer: footer,
      size: 'medium'
    });
  }

  function renderJoinSharedModal() {
    const m = state.modal;
    const body = '<form id="join-shared-form" data-form="join-shared">' +
      '<div class="form-grid">' +
        '<div class="field full"><label>你的显示名</label>' +
          '<input class="input" name="displayName" required maxlength="40" value="' + esc(getDisplayName()) + '" placeholder="例如：学者玩家">' +
        '</div>' +
        '<div class="field full"><div class="hint">加入后你会和链接里的其他人看到同一份轴。编辑链接可以修改，只读链接只能看。</div></div>' +
      '</div>' +
      (m.error ? '<div class="banner warn" style="margin-top:8px">' + esc(m.error) + '</div>' : '') +
      (m.mock ? '<div class="banner info" style="margin-top:8px">这是本机模拟共享，只在同一浏览器的标签页之间同步。</div>' : '') +
    '</form>';
    const footer = '<div></div><div class="toolbar-group">' +
      '<button class="btn" type="button" data-action="cancel-join">返回本地</button>' +
      '<button class="btn primary" type="submit" form="join-shared-form">加入共享轴</button>' +
    '</div>';
    return modalShell({
      title: '加入共享轴',
      sub: m.mock ? '本机模拟共享' : '共享链接',
      body: body,
      footer: footer,
      size: 'small'
    });
  }

  function renderShareManageModal() {
    const mock = state.shared && state.shared.mode === 'mock';
    const readOnly = isReadOnly();
    const savedLinks = state.shared && state.shared.shareLinks;
    const body = '<div class="share-links">' +
      (savedLinks && !readOnly
        ? shareLinkRow('编辑链接（可修改）', savedLinks.edit) + shareLinkRow('只读链接（只能看）', savedLinks.view)
        : shareLinkRow(readOnly ? '当前只读链接' : '当前链接（编辑）', location.href)) +
      '</div>' +
      '<div class="hint" style="margin-top:8px">编辑链接具有管理权限；只读链接只能看。重置链接后旧链接立即失效。</div>' +
      (mock
        ? '<div class="banner info" style="margin-top:10px">本机模拟模式：只在同一浏览器的标签页之间同步；要真正分享请配置 Supabase。</div>'
        : '');
    const footer = '<div class="toolbar-group">' +
      '<button class="btn ghost" type="button" data-action="leave-shared">返回本地</button>' +
      '</div><div class="toolbar-group">' +
      (readOnly ? '' : '<button class="btn" type="button" data-action="reset-shared-links">重置链接</button>') +
      '<button class="btn primary" type="button" data-action="close-modal">关闭</button>' +
    '</div>';
    return modalShell({
      title: '共享管理',
      sub: state.shared ? (state.shared.mode === 'mock' ? '本机模拟共享' : 'Supabase 云端共享') : '',
      body: body,
      footer: footer,
      size: 'medium'
    });
  }

  function historyTimeText(op) {
    const date = new Date(op && op.created_at);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  }

  function historyOpText(op, dungeon) {
    const payload = (op && op.payload) || {};
    const who = payload._by || '成员';
    const rows = (dungeon && dungeon.rows) || [];
    const row = rows.find(function (item) { return item.id === payload.rowId; });
    const time = row ? util.formatTime(row.time) : '';
    const col = payload.col === 'col6' ? '第八列' : '第七列';
    const jobId = dungeon && dungeon.bindings ? dungeon.bindings[payload.col] : '';
    const skills = (dungeon && dungeon.snapshot && dungeon.snapshot.jobs && dungeon.snapshot.jobs[jobId]) || [];
    const skill = skills.find(function (item) { return item.id === payload.skillId; });
    const skillName = skill ? skill.name : (payload.skillId || '技能');

    if (op.op_type === 'set_cast') {
      return who + ' 在 ' + (time || '?') + ' 的' + col + '添加「' + skillName + '」@' + util.formatTime(Number(payload.castTime) || 0);
    }
    if (op.op_type === 'remove_cast') {
      return who + ' 在 ' + (time || '?') + ' 的' + col + '移除「' + skillName + '」';
    }
    if (op.op_type === 'set_other_mit_text') {
      return who + ' 修改 ' + (time || '?') + ' 的常用减伤为「' + (payload.text || '空') + '」';
    }
    if (op.op_type === 'set_name') {
      return who + ' 把共享轴改名为「' + (payload.name || '') + '」';
    }
    if (op.op_type === 'replace_plan') {
      return who + ' 整份替换了共享轴（清空 / 切换职业 / 刷新快照）';
    }
    return who + ' 执行了 ' + (op.op_type || '操作');
  }

  function renderAdminLoginModal() {
    const body = '<form id="admin-login-form" data-form="admin-login">' +
      '<div class="field">' +
        '<label>管理员邮箱</label>' +
        '<input class="input" name="email" type="email" required placeholder="you@example.com">' +
        '<div class="hint">Supabase 会发送一封 magic link 邮件；点邮件里的链接后回到主站，就会以管理员身份登录。</div>' +
        '<div class="banner info" style="margin-top:10px">这个邮箱必须已经加入 Supabase 的 app_admins 表，否则登录后仍然是普通访客。</div>' +
      '</div>' +
    '</form>';
    const footer = '<div></div><div class="toolbar-group">' +
      '<button class="btn" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn primary" type="submit" form="admin-login-form">发送登录邮件</button>' +
    '</div>';
    return modalShell({ title: '管理员登录', body: body, footer: footer, size: 'small' });
  }

  function renderSharedHistoryModal() {
    const m = state.modal;
    const dungeon = currentDungeon() || { rows: [], bindings: {}, snapshot: {} };
    let body = '';
    if (m.loading) {
      body = '<div class="empty-state" style="padding:30px 14px"><p>正在读取操作记录…</p></div>';
    } else if (m.error) {
      body = '<div class="banner warn">' + esc(m.error) + '</div>';
    } else if (!m.ops || !m.ops.length) {
      body = '<div class="empty-state" style="padding:30px 14px"><p>还没有操作记录。</p></div>';
    } else {
      body = '<div class="history-list">' + m.ops.map(function (op) {
        return '<div class="history-item">' +
          '<div class="history-time">' + esc(historyTimeText(op)) + '</div>' +
          '<div class="history-text">' + esc(historyOpText(op, dungeon)) + '</div>' +
        '</div>';
      }).join('') + '</div>';
    }
    const footer = '<span class="muted small">只读记录；最多显示最近 200 条。撤销/版本恢复以后再做。</span>' +
      '<div class="toolbar-group"><button class="btn primary" type="button" data-action="close-modal">关闭</button></div>';
    return modalShell({
      title: '共享操作记录',
      sub: state.shared ? (state.shared.mode === 'mock' ? '本机模拟共享' : 'Supabase 云端共享') : '',
      body: body,
      footer: footer,
      size: 'medium'
    });
  }

  async function openSharedHistory() {
    if (!state.shared) return;
    state.modal = { type: 'shared-history', loading: true, ops: [] };
    state.modalJustOpened = true;
    renderModal();
    try {
      const ops = await state.shared.adapter.loadOps(state.shared.planId);
      if (!state.modal || state.modal.type !== 'shared-history') return;
      state.modal = {
        type: 'shared-history',
        loading: false,
        ops: (ops || []).slice().sort(function (a, b) { return Number(b.seq) - Number(a.seq); }).slice(0, 200)
      };
      renderModal();
    } catch (err) {
      if (!state.modal || state.modal.type !== 'shared-history') return;
      state.modal = {
        type: 'shared-history',
        loading: false,
        ops: [],
        error: err && err.message ? err.message : '读取操作记录失败'
      };
      renderModal();
    }
  }

  /* ------------------------------------------------------------------ */
  /* actions                                                            */
  /* ------------------------------------------------------------------ */

  async function onClick(event) {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');
    const readOnlyActions = [
      'open-picker', 'pick-skill', 'edit-cast-time', 'remove-cast',
      'open-common-picker', 'toggle-common-mit', 'remove-common-mit', 'edit-other-mit',
      'refresh-snapshot', 'clear-plan', 'rename-dungeon', 'delete-dungeon', 'duplicate-dungeon',
      'import-timeline'
    ];
    if (isReadOnly() && readOnlyActions.indexOf(action) >= 0) {
      toast('只读链接不能编辑');
      return;
    }

    try {
      if (action === 'backdrop-close') {
        if (event.target.classList && event.target.classList.contains('modal-backdrop')) closeModal();
        return;
      }
      if (action === 'close-modal') {
        closeModal();
        return;
      }
      if (action === 'tab') {
        setTab(actionEl.getAttribute('data-tab'));
        return;
      }
      if (action === 'import-timeline') {
        await startTimelineImport();
        return;
      }
      if (action === 'open-picker') {
        openPicker(actionEl.getAttribute('data-col'), Number(actionEl.getAttribute('data-row')));
        return;
      }
      if (action === 'open-common-picker') {
        openCommonPicker(Number(actionEl.getAttribute('data-row')));
        return;
      }
      if (action === 'toggle-common-mit') {
        toggleCommonMit(actionEl.getAttribute('data-mit'));
        return;
      }
      if (action === 'remove-common-mit') {
        removeCommonMit(Number(actionEl.getAttribute('data-row')), actionEl.getAttribute('data-mit'));
        return;
      }
      if (action === 'pick-skill') {
        addCast(state.modal.col, state.modal.rowIndex, actionEl.getAttribute('data-skill'), state.pickerTime);
        return;
      }
      if (action === 'edit-cast-time') {
        openCastTimeEditor(actionEl.getAttribute('data-col'), Number(actionEl.getAttribute('data-row')), actionEl.getAttribute('data-skill'));
        return;
      }
      if (action === 'remove-cast') {
        removeCast(actionEl.getAttribute('data-col'), Number(actionEl.getAttribute('data-row')), actionEl.getAttribute('data-skill'));
        return;
      }
      if (action === 'goto-job-library') {
        const jobId = actionEl.getAttribute('data-job');
        if (jobId && data.jobById(state.db, jobId)) state.activeJobId = jobId;
        closeModal();
        state.tab = 'jobs';
        render();
        return;
      }
      if (action === 'goto-mits-library') {
        closeModal();
        state.tab = 'mits';
        render();
        return;
      }
      if (action === 'shared-history') {
        openSharedHistory();
        return;
      }
      if (action === 'admin-login') {
        if (!state.workspace.adapter) {
          toast('工作区还没有准备好', 'error');
          return;
        }
        openModal({ type: 'admin-login' });
        return;
      }
      if (action === 'admin-logout') {
        confirmModal(
          '退出管理员',
          '退出后会回到普通访客身份，仍然可以排轴，但看不到管理按钮。确定退出？',
          function () {
            if (state.shared) closeWorkspacePlan();
            state.workspace.adapter.signOut().then(function () {
              initWorkspace();
            }).catch(function (err) {
              toast('退出失败：' + (err && err.message ? err.message : err), 'error');
            });
          },
          { confirmLabel: '退出' }
        );
        return;
      }
      if (action === 'reload-workspace') {
        initWorkspace();
        return;
      }
      if (action === 'open-plan') {
        openWorkspacePlan(actionEl.getAttribute('data-id')).catch(function (err) {
          toast(err && err.message ? err.message : '打开轴失败', 'error');
        });
        return;
      }
      if (action === 'back-to-plans') {
        closeWorkspacePlan();
        return;
      }
      if (action === 'delete-plan' || action === 'delete-current-plan') {
        const planId = actionEl.getAttribute('data-id') || (state.shared && state.shared.planId);
        if (!planId) return;
        if (!isAdmin()) {
          toast('只有管理员可以删除轴', 'error');
          return;
        }
        confirmModal(
          '删除轴',
          '删除「' + esc((currentDungeon() && currentDungeon().name) || '这份轴') + '」？时间轴和所有排轴都会从云端删除，不能撤销。',
          function () {
            state.workspace.adapter.deletePlan(planId).then(function () {
              if (state.shared && state.shared.planId === planId) closeWorkspacePlan();
              return reloadPlans();
            }).then(function () {
              render();
              toast('轴已删除', 'success');
            }).catch(function (err) {
              toast('删除失败：' + (err && err.message ? err.message : err), 'error');
            });
          },
          { confirmLabel: '删除', danger: true }
        );
        return;
      }
      if (action === 'migrate-local') {
        if (!isAdmin()) return;
        const dungeons = state.db.dungeons || [];
        if (!dungeons.length) {
          toast('没有需要迁移的本地轴');
          return;
        }
        confirmModal(
          '迁移本地轴',
          '把 ' + dungeons.length + ' 份旧本地轴上传到云端？<br><br>上传成功后，本地副本会从本地列表移除（云端保留完整轴）；这个操作不会删除云端数据。',
          function () {
            (async function () {
              for (let i = 0; i < dungeons.length; i++) {
                const d = dungeons[i];
                await state.workspace.adapter.createPlan(d.name, {
                  name: d.name,
                  bindings: d.bindings,
                  rows: d.rows
                });
              }
              state.db.dungeons = [];
              state.db.ui.currentDungeonId = null;
              save();
              await reloadPlans();
              render();
              toast('已迁移 ' + dungeons.length + ' 份本地轴', 'success');
            })().catch(function (err) {
              toast('迁移失败：' + (err && err.message ? err.message : err), 'error');
            });
          },
          { confirmLabel: '开始迁移' }
        );
        return;
      }
      if (action === 'restore-skill') {
        restoreSkill(actionEl.getAttribute('data-job'), actionEl.getAttribute('data-skill'));
        return;
      }
      if (action === 'restore-mit') {
        restoreMit(actionEl.getAttribute('data-mit'));
        return;
      }
      if (action === 'share-plan') {
        if (state.shared) {
          openModal({ type: 'share-manage' });
        } else {
          const dungeon = currentDungeon();
          if (!dungeon) {
            toast('当前没有可共享的轴', 'error');
            return;
          }
          openModal({ type: 'share-create', name: dungeon.name, displayName: getDisplayName() });
        }
        return;
      }
      if (action === 'enter-shared') {
        const m = state.modal;
        if (!m || !m.planId || !m.editToken || !m.links) return;
        const url = m.links.edit;
        const mock = m.mode === 'mock';
        history.replaceState(null, '', url);
        doJoinShared(m.planId, m.editToken, m.displayName, mock).then(function () {
          if (state.shared) state.shared.shareLinks = m.links;
          closeModal();
        }).catch(function (err) {
          toast(err && err.message ? err.message : '进入共享轴失败', 'error');
        });
        return;
      }
      if (action === 'copy-text') {
        copyText(actionEl.getAttribute('data-copy') || '');
        return;
      }
      if (action === 'reset-shared-links') {
        if (!state.shared || isReadOnly()) {
          toast('只有编辑链接可以重置链接');
          return;
        }
        confirmModal(
          '重置共享链接',
          '重置后旧的编辑链接和只读链接会立即失效，已经加入的人不受影响。确定重置？',
          function () {
            resetSharedLinks().catch(function (err) {
              toast(err && err.message ? err.message : '重置链接失败', 'error');
            });
          },
          { confirmLabel: '重置链接', danger: true }
        );
        return;
      }
      if (action === 'leave-shared') {
        confirmModal(
          '返回本地',
          '退出共享轴，回到本地数据？共享轴本身不会被删除，之后还可以用链接重新加入。',
          function () { leaveSharedMode(); },
          { confirmLabel: '返回本地' }
        );
        return;
      }
      if (action === 'cancel-join') {
        closeModal();
        history.replaceState(null, '', location.pathname);
        render();
        return;
      }
      if (action === 'edit-other-mit') {
        openModal({ type: 'other-mit', rowIndex: Number(actionEl.getAttribute('data-row')) });
        return;
      }
      if (action === 'export-csv') {
        exportPlanCsv();
        return;
      }
      if (action === 'refresh-snapshot') {
        confirmRefreshSnapshot();
        return;
      }
      if (action === 'clear-plan') {
        confirmClearPlan();
        return;
      }
      if (action === 'open-dungeon') {
        setDungeon(actionEl.getAttribute('data-id'));
        return;
      }
      if (action === 'rename-dungeon') {
        openRenameDungeon(actionEl.getAttribute('data-id'));
        return;
      }
      if (action === 'duplicate-dungeon') {
        duplicateDungeon(actionEl.getAttribute('data-id'));
        return;
      }
      if (action === 'delete-dungeon') {
        confirmDeleteDungeon(actionEl.getAttribute('data-id'));
        return;
      }
      if (action === 'switch-job') {
        state.activeJobId = actionEl.getAttribute('data-job');
        state.db.ui.activeJobId = state.activeJobId;
        save();
        render();
        return;
      }
      if (action === 'add-skill') {
        openModal({ type: 'skill-edit', jobId: actionEl.getAttribute('data-job') || state.activeJobId, skill: null });
        return;
      }
      if (action === 'edit-skill') {
        const job = data.jobById(state.db, actionEl.getAttribute('data-job'));
        const skill = job && job.skills.find(function (s) { return s.id === actionEl.getAttribute('data-skill'); });
        if (job && skill) openModal({ type: 'skill-edit', jobId: job.id, skill: skill });
        return;
      }
      if (action === 'delete-skill') {
        confirmDeleteSkill(actionEl.getAttribute('data-job'), actionEl.getAttribute('data-skill'));
        return;
      }
      if (action === 'import-skills') {
        await startSkillImport(actionEl.getAttribute('data-job') || state.activeJobId);
        return;
      }
      if (action === 'export-job-csv') {
        exportJobCsv(actionEl.getAttribute('data-job') || state.activeJobId);
        return;
      }
      if (action === 'clear-job') {
        confirmClearJob(actionEl.getAttribute('data-job') || state.activeJobId);
        return;
      }
      if (action === 'add-mit') {
        openModal({ type: 'mit-edit', mit: null });
        return;
      }
      if (action === 'edit-mit') {
        const mit = state.db.commonMits.find(function (m) { return m.id === actionEl.getAttribute('data-mit'); });
        if (mit) openModal({ type: 'mit-edit', mit: mit });
        return;
      }
      if (action === 'delete-mit') {
        confirmDeleteMit(actionEl.getAttribute('data-mit'));
        return;
      }
      if (action === 'import-mits') {
        await startMitImport();
        return;
      }
      if (action === 'export-mit-csv') {
        exportMitCsv();
        return;
      }
      if (action === 'export-backup') {
        exportBackup();
        return;
      }
      if (action === 'import-backup') {
        await importBackup();
        return;
      }
      if (action === 'reset-demo') {
        confirmResetDemo();
        return;
      }
      if (action === 'clear-all') {
        confirmClearAll();
        return;
      }
      if (action === 'confirm-dialog') {
        const fn = state.modal && state.modal.onConfirm;
        closeModal();
        if (typeof fn === 'function') fn();
        return;
      }
      if (action === 'confirm-timeline-import') {
        confirmTimelineImport();
        return;
      }
      if (action === 'confirm-skill-import') {
        confirmSkillImport();
        return;
      }
      if (action === 'confirm-mit-import') {
        confirmMitImport();
        return;
      }
    } catch (err) {
      console.error(err);
      toast(err && err.message ? err.message : '操作失败', 'error');
    }
  }

  function onChange(event) {
    const target = event.target;
    if (!target || !target.matches) return;

    if (target.matches('[data-setting="dungeon"]')) {
      setDungeon(target.value);
      return;
    }
    if (target.matches('[data-setting="col5"]') || target.matches('[data-setting="col6"]')) {
      const col = target.getAttribute('data-setting');
      changeBinding(col, target.value, target);
      return;
    }
    if (target.matches('[data-import]')) {
      handleImportChange(target);
    }
  }

  function onInput(event) {
    const target = event.target;
    if (!target || !target.matches) return;

    if (target.id === 'common-picker-search') {
      if (!state.commonPicker) return;
      state.commonPicker.search = target.value;
      const list = document.getElementById('common-picker-list');
      if (list) list.innerHTML = renderCommonPickerList();
      return;
    }

    if (target.id === 'picker-time') {
      state.pickerTimeRaw = target.value;
      const parsed = util.parseTime(target.value);
      state.pickerTime = isFinite(parsed) ? parsed : null;
      const modal = state.modal;
      const dungeon = currentDungeon();
      const row = modal && modal.type === 'picker' && dungeon ? dungeon.rows[modal.rowIndex] : null;
      const hint = document.getElementById('picker-time-hint');
      if (hint) {
        hint.textContent = isFinite(parsed)
          ? '这一行 ' + util.formatTime(row ? row.time : 0) + ' · 当前 ' + util.formatTime(parsed)
          : '时间格式不对，例如 00:08 / 8 / 1:30';
      }
      const list = document.getElementById('picker-list');
      if (list) list.innerHTML = renderPickerList();
      return;
    }

    if (target.id === 'picker-search') {
      state.pickerSearch = target.value;
      const list = document.getElementById('picker-list');
      if (list) list.innerHTML = renderPickerList();
      return;
    }

    if (target.matches('[data-import-input="timeline"]')) {
      const field = target.getAttribute('data-field');
      if (state.timelineImport) state.timelineImport[field] = target.value;
      return;
    }

    if (target.matches('[data-preview="other-mit"]')) {
      const dungeon = currentDungeon();
      const preview = document.getElementById('other-mit-preview');
      const modal = state.modal;
      const row = modal && modal.type === 'other-mit' && dungeon ? dungeon.rows[modal.rowIndex] : null;
      if (dungeon && preview) preview.innerHTML = renderOtherMitPreview(target.value, dungeon, row ? row.damageType : '');
    }
  }

  function onSubmit(event) {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const type = form.getAttribute('data-form');
    const fd = new FormData(form);

    try {
      if (type === 'skill-edit') {
        saveSkillForm(fd);
        return;
      }
      if (type === 'mit-edit') {
        saveMitForm(fd);
        return;
      }
      if (type === 'other-mit') {
        saveOtherMitForm(fd);
        return;
      }
      if (type === 'cast-time') {
        saveCastTimeForm(fd);
        return;
      }
      if (type === 'text-input') {
        saveTextInputForm(fd);
        return;
      }
      if (type === 'share-create') {
        const name = String(fd.get('name') || '').trim();
        const displayName = String(fd.get('displayName') || '').trim();
        if (!name) {
          toast('共享名称不能为空', 'error');
          return;
        }
        if (!displayName) {
          toast('显示名不能为空', 'error');
          return;
        }
        setDisplayName(displayName);
        createSharedPlan(name, displayName).catch(function (err) {
          toast(err && err.message ? err.message : '创建共享失败', 'error');
        });
        return;
      }
      if (type === 'join-shared') {
        const displayName = String(fd.get('displayName') || '').trim();
        if (!displayName) {
          toast('显示名不能为空', 'error');
          return;
        }
        setDisplayName(displayName);
        const m = state.modal;
        doJoinShared(m.planId, m.token, displayName, m.mock).then(function () {
          closeModal();
        }).catch(function (err) {
          toast(err && err.message ? err.message : '加入共享失败', 'error');
        });
        return;
      }
      if (type === 'admin-login') {
        const email = String(fd.get('email') || '').trim();
        if (!email) {
          toast('邮箱不能为空', 'error');
          return;
        }
        state.workspace.adapter.sendMagicLink(email).then(function () {
          closeModal();
          toast('登录邮件已发送，请去邮箱点 magic link', 'success');
        }).catch(function (err) {
          toast(err && err.message ? err.message : '发送登录邮件失败', 'error');
        });
        return;
      }
    } catch (err) {
      console.error(err);
      toast(err && err.message ? err.message : '保存失败', 'error');
    }
  }

  function onKeydown(event) {
    if (event.key === 'Escape' && state.modal) {
      closeModal();
    }
  }

  /* ------------------------------------------------------------------ */
  /* import change handling                                             */
  /* ------------------------------------------------------------------ */

  function handleImportChange(target) {
    const kind = target.getAttribute('data-import');
    const field = target.getAttribute('data-field');
    const value = target.type === 'checkbox' ? target.checked : target.value;

    if (kind === 'timeline' && state.timelineImport) {
      const imp = state.timelineImport;
      if (field === 'sheetIndex') {
        imp.sheetIndex = Number(value) || 0;
        autoDetectTimeline(imp);
      } else if (field === 'headerRow') {
        imp.headerRow = parseInt(value, 10);
        const sheetRows = imp.sheets[imp.sheetIndex].rows;
        const headers = imp.headerRow >= 0 ? (sheetRows[imp.headerRow] || []) : [];
        imp.mapping = detectTimelineMapping(headers, (sheetRows[0] || []).length);
        imp.timeMode = guessTimeMode(imp);
      } else if (field === 'timeMode') {
        imp.timeMode = value;
      } else if (field.indexOf('mapping.') === 0) {
        imp.mapping[field.split('.')[1]] = parseInt(value, 10);
        if (field === 'mapping.time') imp.timeMode = guessTimeMode(imp);
      } else if (field === 'sort') {
        imp.sort = !!value;
      } else if (field === 'job5' || field === 'job6') {
        imp[field] = value;
      }
      renderModal();
      return;
    }

    if (kind === 'skills' && state.skillImport) {
      const imp = state.skillImport;
      if (field === 'sheetIndex') {
        imp.sheetIndex = Number(value) || 0;
        autoDetectSkills(imp);
      } else if (field === 'headerRow') {
        imp.headerRow = parseInt(value, 10);
        const headers = imp.headerRow >= 0 ? (imp.sheets[imp.sheetIndex].rows[imp.headerRow] || []) : [];
        imp.mapping = detectSkillMapping(headers);
      } else if (field.indexOf('mapping.') === 0) {
        imp.mapping[field.split('.')[1]] = parseInt(value, 10);
      } else if (field === 'defaultType') {
        imp.defaultType = value;
      } else if (field === 'mode') {
        imp.mode = value;
      }
      renderModal();
      return;
    }

    if (kind === 'mits' && state.mitImport) {
      const imp = state.mitImport;
      if (field === 'sheetIndex') {
        imp.sheetIndex = Number(value) || 0;
        autoDetectMits(imp);
      } else if (field === 'headerRow') {
        imp.headerRow = parseInt(value, 10);
        const headers = imp.headerRow >= 0 ? (imp.sheets[imp.sheetIndex].rows[imp.headerRow] || []) : [];
        imp.mapping = detectMitMapping(headers);
      } else if (field.indexOf('mapping.') === 0) {
        imp.mapping[field.split('.')[1]] = parseInt(value, 10);
      } else if (field === 'defaultType') {
        imp.defaultType = value;
      } else if (field === 'mode') {
        imp.mode = value;
      }
      renderModal();
    }
  }

  /* ------------------------------------------------------------------ */
  /* file import starters                                               */
  /* ------------------------------------------------------------------ */

  function pickFile(accept) {
    return new Promise(function (resolve) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.style.display = 'none';
      input.addEventListener('change', function () {
        const file = input.files && input.files[0] ? input.files[0] : null;
        input.remove();
        resolve(file);
      });
      document.body.appendChild(input);
      input.click();
    });
  }

  async function parseFileToSheets(file) {
    if (file.size > 30 * 1024 * 1024) throw new Error('文件太大（超过 30MB），请精简后再导入');
    const name = file.name.toLowerCase();
    if (/\.(xlsx|xlsm)$/.test(name)) {
      const buffer = await util.readFileAsArrayBuffer(file);
      const result = await util.parseXlsx(buffer);
      return result.sheets;
    }
    if (/\.xls$/.test(name)) {
      throw new Error('旧版 .xls 不支持，请在 Excel 里另存为 .xlsx 或 CSV');
    }
    if (/\.(csv|txt|tsv)$/.test(name)) {
      const text = await util.readFileAsText(file);
      return [{ name: 'CSV', rows: util.parseCSV(text) }];
    }
    throw new Error('只支持 .xlsx / .xlsm / .csv / .txt / .tsv');
  }

  async function startTimelineImport() {
    const file = await pickFile('.xlsx,.xlsm,.csv,.txt,.tsv');
    if (!file) return;
    const sheets = await parseFileToSheets(file);
    if (!sheets.length || !sheets[0].rows.length) throw new Error('文件里没有读到数据');

    const current = currentDungeon();
    state.timelineImport = {
      fileName: file.name,
      sheets: sheets,
      sheetIndex: 0,
      headerRow: 0,
      mapping: { time: 0, skill: 1, effect: 2, damageType: 3, damage: 4, other: 5 },
      timeMode: 'auto',
      name: file.name.replace(/\.[^.]+$/, ''),
      job5: current ? current.bindings.col5 : 'whm',
      job6: current ? current.bindings.col6 : 'sch',
      sort: true
    };
    autoDetectTimeline(state.timelineImport);
    openModal({ type: 'timeline-import' });
  }

  async function startSkillImport(jobId) {
    const job = data.jobById(state.db, jobId);
    if (!job) return;
    const file = await pickFile('.xlsx,.xlsm,.csv,.txt,.tsv');
    if (!file) return;
    const sheets = await parseFileToSheets(file);
    if (!sheets.length || !sheets[0].rows.length) throw new Error('文件里没有读到数据');

    state.skillImport = {
      jobId: jobId,
      fileName: file.name,
      sheets: sheets,
      sheetIndex: 0,
      headerRow: 0,
      mapping: { name: 0, cd: 1, type: 2, value: 3, duration: 4, note: 5 },
      defaultType: 'percent',
      mode: 'replace'
    };
    autoDetectSkills(state.skillImport);
    openModal({ type: 'skill-import' });
  }

  async function startMitImport() {
    const file = await pickFile('.xlsx,.xlsm,.csv,.txt,.tsv');
    if (!file) return;
    const sheets = await parseFileToSheets(file);
    if (!sheets.length || !sheets[0].rows.length) throw new Error('文件里没有读到数据');

    state.mitImport = {
      fileName: file.name,
      sheets: sheets,
      sheetIndex: 0,
      headerRow: 0,
      mapping: { name: 0, aliases: 1, type: 2, value: 3, typeValues: 4, note: 5 },
      defaultType: 'percent',
      mode: 'replace'
    };
    autoDetectMits(state.mitImport);
    openModal({ type: 'mit-import' });
  }

  /* ------------------------------------------------------------------ */
  /* import confirm                                                     */
  /* ------------------------------------------------------------------ */

  async function confirmTimelineImport() {
    if (!isAdmin()) {
      toast('只有管理员可以新建/导入轴', 'error');
      return;
    }
    const imp = state.timelineImport;
    if (!imp) return;
    if (imp.mapping.time < 0 || imp.mapping.skill < 0 || imp.mapping.damage < 0) {
      toast('时间、技能名、伤害量三列必须指定', 'error');
      return;
    }
    const built = buildTimelineRows(imp);
    if (!built.rows.length) {
      toast('没有可导入的行，检查标题行和列对应', 'error');
      return;
    }

    const name = (imp.name || '').trim() || '未命名轴';
    const plan = {
      name: name,
      bindings: { col5: imp.job5, col6: imp.job6 },
      rows: built.rows.map(function (r) {
        return {
          id: util.uid('row'),
          time: r.time,
          bossSkill: r.bossSkill,
          skillEffect: r.skillEffect,
          damageType: r.damageType,
          damage: r.damage,
          otherMitText: r.otherMitText,
          assignments: { col5: [], col6: [] }
        };
      })
    };

    try {
      const planId = await state.workspace.adapter.createPlan(name, plan);
      state.timelineImport = null;
      closeModal();
      await reloadPlans();
      await openWorkspacePlan(planId);
      toast('已创建轴：' + name + '（' + built.rows.length + ' 行）', 'success');
    } catch (err) {
      toast('创建轴失败：' + (err && err.message ? err.message : err), 'error');
    }
  }

  function confirmSkillImport() {
    if (!isAdmin()) {
      toast('只有管理员可以编辑技能库', 'error');
      return;
    }
    const imp = state.skillImport;
    if (!imp) return;
    const job = data.jobById(state.db, imp.jobId);
    if (!job) return;
    const skills = buildSkillsFromImport(imp);
    if (!skills.length) {
      toast('没有识别到技能', 'error');
      return;
    }

    if (imp.mode === 'replace') {
      job.skills = skills.map(function (s) { return Object.assign({ id: util.uid('sk') }, s); });
    } else {
      const existing = new Map(job.skills.map(function (s) { return [s.name.trim().toLowerCase(), s]; }));
      skills.forEach(function (s) {
        const key = s.name.trim().toLowerCase();
        if (existing.has(key)) {
          Object.assign(existing.get(key), s, { id: existing.get(key).id });
        } else {
          const created = Object.assign({ id: util.uid('sk') }, s);
          job.skills.push(created);
          existing.set(key, created);
        }
      });
    }

    state.skillImport = null;
    save();
    persistLibrary();
    closeModal();
    state.tab = 'jobs';
    render();
    toast('已导入 ' + skills.length + ' 个技能到' + job.name, 'success');
  }

  function confirmMitImport() {
    if (!isAdmin()) {
      toast('只有管理员可以编辑技能库', 'error');
      return;
    }
    const imp = state.mitImport;
    if (!imp) return;
    const mits = buildMitsFromImport(imp);
    if (!mits.length) {
      toast('没有识别到减伤', 'error');
      return;
    }

    if (imp.mode === 'replace') {
      state.db.commonMits = mits.map(function (m) { return Object.assign({ id: util.uid('mit') }, m); });
    } else {
      const existing = new Map(state.db.commonMits.map(function (m) { return [m.name.trim().toLowerCase(), m]; }));
      mits.forEach(function (m) {
        const key = m.name.trim().toLowerCase();
        if (existing.has(key)) {
          Object.assign(existing.get(key), m, { id: existing.get(key).id });
        } else {
          const created = Object.assign({ id: util.uid('mit') }, m);
          state.db.commonMits.push(created);
          existing.set(key, created);
        }
      });
    }

    state.mitImport = null;
    save();
    persistLibrary();
    closeModal();
    state.tab = 'mits';
    render();
    toast('已导入 ' + mits.length + ' 条常用减伤', 'success');
  }

  /* ------------------------------------------------------------------ */
  /* form saves                                                         */
  /* ------------------------------------------------------------------ */

  function saveSkillForm(fd) {
    if (!isAdmin()) {
      toast('只有管理员可以编辑技能库', 'error');
      return;
    }
    const job = data.jobById(state.db, fd.get('jobId'));
    if (!job) return;
    const name = String(fd.get('name') || '').trim();
    if (!name) {
      toast('技能名不能为空', 'error');
      return;
    }
    const payload = {
      name: name,
      cd: Math.max(0, Number(fd.get('cd')) || 0),
      type: String(fd.get('type') || 'percent'),
      value: Math.max(0, Number(fd.get('value')) || 0),
      duration: Math.max(0, Number(fd.get('duration')) || 0),
      note: String(fd.get('note') || '').trim()
    };
    const skillId = String(fd.get('skillId') || '');
    if (skillId) {
      const existing = job.skills.find(function (s) { return s.id === skillId; });
      if (existing) Object.assign(existing, payload);
    } else {
      job.skills.push(Object.assign({ id: util.uid('sk') }, payload));
    }
    save();
    persistLibrary();
    closeModal();
    render();
    toast('技能已保存', 'success');
  }

  function saveMitForm(fd) {
    if (!isAdmin()) {
      toast('只有管理员可以编辑技能库', 'error');
      return;
    }
    const name = String(fd.get('name') || '').trim();
    if (!name) {
      toast('名称不能为空', 'error');
      return;
    }
    const aliases = String(fd.get('aliases') || '').split(/[,，、/;；]/).map(function (s) { return s.trim(); }).filter(Boolean);
    const payload = {
      name: name,
      aliases: aliases,
      type: String(fd.get('type') || 'percent'),
      value: Math.max(0, Number(fd.get('value')) || 0),
      damageTypeValues: data.parseTypeValueText(String(fd.get('typeValues') || '')),
      note: String(fd.get('note') || '').trim()
    };
    const mitId = String(fd.get('mitId') || '');
    if (mitId) {
      const existing = state.db.commonMits.find(function (m) { return m.id === mitId; });
      if (existing) Object.assign(existing, payload);
    } else {
      state.db.commonMits.push(Object.assign({ id: util.uid('mit') }, payload));
    }
    save();
    persistLibrary();
    closeModal();
    render();
    toast('常用减伤已保存', 'success');
  }

  function saveOtherMitForm(fd) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    const rowIndex = Number(fd.get('rowIndex'));
    const row = dungeon.rows[rowIndex];
    if (!row) return;
    row.otherMitText = String(fd.get('text') || '').trim();
    dungeon.updatedAt = Date.now();
    if (state.shared) {
      sharedSend('set_other_mit_text', { rowId: row.id, text: row.otherMitText });
    }
    save();
    closeModal();
    render();
  }

  function saveTextInputForm(fd) {
    const context = String(fd.get('context') || '');
    const id = String(fd.get('id') || '');
    const value = String(fd.get('value') || '').trim();
    if (!value) {
      toast('名称不能为空', 'error');
      return;
    }
    if (context === 'rename-dungeon') {
      if (state.shared) {
        const sharedDungeon = currentDungeon();
        if (!sharedDungeon) return;
        sharedDungeon.name = value;
        sharedDungeon.updatedAt = Date.now();
        sharedSend('set_name', { name: value });
      } else {
        const dungeon = state.db.dungeons.find(function (d) { return d.id === id; });
        if (!dungeon) return;
        dungeon.name = value;
        dungeon.updatedAt = Date.now();
      }
    }
    save();
    closeModal();
    render();
  }

  /* ------------------------------------------------------------------ */
  /* plan helpers                                                       */
  /* ------------------------------------------------------------------ */

  function addCast(col, rowIndex, skillId, castTime) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    const row = dungeon.rows[rowIndex];
    if (!row) return;
    const time = isFinite(Number(castTime)) && castTime !== null ? Number(castTime) : row.time;
    const status = engine.skillStatus(dungeon, col, rowIndex, skillId, time);
    if (status.status === 'selected') {
      toast('这个技能已经在本格里了');
      return;
    }
    if (status.status !== 'available') {
      toast(availabilityText(status), 'error');
      return;
    }
    row.assignments[col].push({ skillId: skillId, castTime: time });
    dungeon.updatedAt = Date.now();
    if (state.shared) {
      sharedSend('set_cast', { rowId: row.id, col: col, skillId: skillId, castTime: time });
    }
    save();
    render();
    const list = document.getElementById('picker-list');
    if (list && state.modal && state.modal.type === 'picker') {
      const scrollTop = list.scrollTop;
      list.innerHTML = renderPickerList();
      list.scrollTop = scrollTop;
    }
  }

  function removeCast(col, rowIndex, skillId) {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    const row = dungeon.rows[rowIndex];
    if (!row || !Array.isArray(row.assignments[col])) return;
    const before = row.assignments[col].length;
    row.assignments[col] = row.assignments[col].filter(function (a) { return a.skillId !== skillId; });
    if (row.assignments[col].length === before) return;
    dungeon.updatedAt = Date.now();
    if (state.shared) {
      sharedSend('remove_cast', { rowId: row.id, col: col, skillId: skillId });
    }
    save();
    render();
    if (state.modal && state.modal.type === 'picker') {
      const list = document.getElementById('picker-list');
      if (list) {
        const scrollTop = list.scrollTop;
        list.innerHTML = renderPickerList();
        list.scrollTop = scrollTop;
      }
    }
  }

  function availabilityText(status) {
    if (!status) return '不可用';
    if (status.status === 'cooldown') return 'CD 中，还剩 ' + util.formatTime(status.remaining);
    if (status.status === 'future') return '会与 ' + util.formatTime(status.conflictTime) + ' 的施放冲突';
    if (status.status === 'selected') return '已经在本格';
    return status.reason || '不可用';
  }

  function changeBinding(col, newJobId, selectEl) {
    const dungeon = currentDungeon();
    if (!dungeon) return;
    const oldJobId = dungeon.bindings[col];
    if (oldJobId === newJobId) return;
    const hasCasts = dungeon.rows.some(function (r) {
      return (r.assignments[col] || []).length > 0;
    });

    if (hasCasts && !isAdmin()) {
      if (selectEl) selectEl.value = oldJobId;
      toast('该列已有技能，只有管理员可以切换职业', 'error');
      return;
    }

    if (!hasCasts) {
      applyBinding(dungeon, col, newJobId);
      return;
    }

    if (selectEl) selectEl.value = oldJobId;
    confirmModal(
      '切换职业',
      '切换' + (col === 'col5' ? '第七列' : '第八列') + '职业会清空这一列已经选好的技能。<br><br>继续吗？',
      function () { applyBinding(dungeon, col, newJobId); },
      { confirmLabel: '切换并清空', danger: true }
    );
  }

  function applyBinding(dungeon, col, newJobId) {
    dungeon.bindings[col] = newJobId;
    dungeon.rows.forEach(function (row) {
      row.assignments[col] = [];
    });
    if (state.shared) {
      sharedSend('set_binding', { col: col, jobId: newJobId });
    }
    render();
    const job = data.jobById(state.db, newJobId);
    const skills = (state.db.jobs.find(function (j) { return j.id === newJobId; }) || {}).skills || [];
    if (job && !skills.length) {
      toast(job.name + '在云端技能库里还没有技能，请管理员先添加', 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* confirmations & CRUD                                               */
  /* ------------------------------------------------------------------ */

  function confirmModal(title, message, onConfirm, options) {
    openModal({
      type: 'confirm',
      title: title,
      message: message,
      onConfirm: onConfirm,
      confirmLabel: options && options.confirmLabel ? options.confirmLabel : '确定',
      danger: !!(options && options.danger)
    });
  }

  function confirmRefreshSnapshot() {
    if (isReadOnly()) {
      toast('只读链接不能编辑');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    confirmModal(
      '刷新技能快照',
      state.shared
        ? '这会用你本地职业库和常用减伤库替换共享轴的快照，所有成员都会看到新数值。<br><br>如果某个已选技能在新库里被删除了，它会被移除。'
        : '这会用当前职业库和常用减伤库替换这个副本的快照。<br><br>如果某个已选技能在新库里被删除了，它会被移除。这个操作只影响当前副本。',
      function () {
        dungeon.snapshot = data.snapshotFrom(state.db);
        dungeon.rows.forEach(function (row) {
          ['col5', 'col6'].forEach(function (col) {
            const valid = new Set((dungeon.snapshot.jobs[dungeon.bindings[col]] || []).map(function (s) { return s.id; }));
            row.assignments[col] = (row.assignments[col] || []).filter(function (a) { return valid.has(a.skillId); });
          });
        });
        dungeon.updatedAt = Date.now();
        if (state.shared) {
          sharedSend('replace_plan', { plan: NZ.cloud.deepClone(dungeon) }, { clearPending: true });
        }
        save();
        render();
        toast('已用当前库刷新这个副本的快照', 'success');
      },
      { confirmLabel: '刷新快照' }
    );
  }

  function confirmClearPlan() {
    if (!isAdmin()) {
      toast('只有管理员可以清空整轴', 'error');
      return;
    }
    const dungeon = currentDungeon();
    if (!dungeon) return;
    confirmModal(
      '清空本轴',
      '清空这份轴里所有已选技能？会影响所有正在看这份轴的人。',
      function () {
        dungeon.rows.forEach(function (row) {
          row.assignments.col5 = [];
          row.assignments.col6 = [];
        });
        if (state.shared) {
          sharedSend('replace_plan', { plan: NZ.cloud.deepClone(dungeon) }, { clearPending: true });
        }
        render();
        toast('已清空本轴', 'success');
      },
      { confirmLabel: '清空', danger: true }
    );
  }

  function openRenameDungeon(id) {
    const dungeon = state.db.dungeons.find(function (d) { return d.id === id; });
    if (!dungeon) return;
    openModal({
      type: 'text-input',
      title: '重命名副本',
      label: '副本名称',
      value: dungeon.name,
      context: 'rename-dungeon',
      id: dungeon.id
    });
  }

  function duplicateDungeon(id) {
    if (state.shared) {
      toast('共享轴不能在这里复制；请返回本地再操作');
      return;
    }
    const source = state.db.dungeons.find(function (d) { return d.id === id; });
    if (!source) return;
    const copy = util.deepClone(source);
    copy.id = util.uid('dun');
    copy.name = source.name + ' 副本';
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    copy.rows.forEach(function (row) { row.id = util.uid('row'); });
    state.db.dungeons.push(copy);
    save();
    render();
    toast('已复制副本', 'success');
  }

  function confirmDeleteDungeon(id) {
    if (state.shared) {
      toast('共享轴不能在这里删除；请返回本地再操作');
      return;
    }
    const dungeon = state.db.dungeons.find(function (d) { return d.id === id; });
    if (!dungeon) return;
    confirmModal(
      '删除副本',
      '删除「' + esc(dungeon.name) + '」？这个操作不能撤销。',
      function () {
        state.db.dungeons = state.db.dungeons.filter(function (d) { return d.id !== id; });
        if (state.db.ui.currentDungeonId === id) {
          state.db.ui.currentDungeonId = state.db.dungeons.length ? state.db.dungeons[0].id : null;
        }
        save();
        render();
        toast('已删除副本', 'success');
      },
      { confirmLabel: '删除', danger: true }
    );
  }

  function confirmDeleteSkill(jobId, skillId) {
    if (!isAdmin()) {
      toast('只有管理员可以编辑技能库', 'error');
      return;
    }
    const job = data.jobById(state.db, jobId);
    if (!job) return;
    const skill = job.skills.find(function (s) { return s.id === skillId; });
    if (!skill) return;
    confirmModal(
      '归档技能',
      '把「' + esc(skill.name) + '」从' + esc(job.name) + '技能库归档？<br><br>归档后新排轴不再显示它，但已有轴里已经排好的这个技能仍然保留并继续计算。',
      function () {
        skill.archived = true;
        save();
        persistLibrary();
        render();
        toast('技能已归档', 'success');
      },
      { confirmLabel: '归档' }
    );
  }

  function restoreSkill(jobId, skillId) {
    if (!isAdmin()) return;
    const job = data.jobById(state.db, jobId);
    if (!job) return;
    const skill = job.skills.find(function (s) { return s.id === skillId; });
    if (!skill) return;
    skill.archived = false;
    save();
    persistLibrary();
    render();
    toast('技能已恢复', 'success');
  }

  function confirmClearJob(jobId) {
    const job = data.jobById(state.db, jobId);
    if (!job) return;
    confirmModal(
      '清空职业',
      '清空' + esc(job.name) + '的全部技能？已经导入的副本不受影响。',
      function () {
        job.skills = [];
        save();
        persistLibrary();
        render();
      },
      { confirmLabel: '清空', danger: true }
    );
  }

  function confirmDeleteMit(id) {
    if (!isAdmin()) {
      toast('只有管理员可以编辑技能库', 'error');
      return;
    }
    const mit = state.db.commonMits.find(function (m) { return m.id === id; });
    if (!mit) return;
    confirmModal(
      '归档常用减伤',
      '把「' + esc(mit.name) + '」归档？<br><br>归档后新排轴不再显示它，但已有轴里已经写的这个减伤仍然保留并继续计算。',
      function () {
        mit.archived = true;
        save();
        persistLibrary();
        render();
        toast('常用减伤已归档', 'success');
      },
      { confirmLabel: '归档' }
    );
  }

  function restoreMit(id) {
    if (!isAdmin()) return;
    const mit = state.db.commonMits.find(function (m) { return m.id === id; });
    if (!mit) return;
    mit.archived = false;
    save();
    persistLibrary();
    render();
    toast('常用减伤已恢复', 'success');
  }

  function confirmResetDemo() {
    confirmModal(
      '恢复示例数据',
      '这会用示例数据替换当前全部数据，现有副本和修改都会丢失。',
      function () {
        state.db = data.createDefaultDB();
        state.activeJobId = 'whm';
        state.tab = 'plan';
        save();
        render();
        toast('已恢复示例数据', 'success');
      },
      { confirmLabel: '恢复示例', danger: true }
    );
  }

  function confirmClearAll() {
    confirmModal(
      '清空全部数据',
      '清空所有副本、职业技能和常用减伤库？这个操作不能撤销，建议先导出备份。',
      function () {
        state.db.jobs.forEach(function (job) { job.skills = []; });
        state.db.commonMits = [];
        state.db.dungeons = [];
        state.db.ui.currentDungeonId = null;
        state.activeJobId = 'whm';
        state.tab = 'plan';
        save();
        render();
        toast('已清空全部数据', 'success');
      },
      { confirmLabel: '清空全部', danger: true }
    );
  }

  /* ------------------------------------------------------------------ */
  /* exports                                                            */
  /* ------------------------------------------------------------------ */

  function exportPlanCsv() {
    const dungeon = currentDungeon();
    if (!dungeon) {
      toast('没有可导出的副本', 'error');
      return;
    }
    const computed = engine.computeAll(dungeon);
    const job5 = data.jobById(state.db, dungeon.bindings.col5);
    const job6 = data.jobById(state.db, dungeon.bindings.col6);
    const rows = [[
      '时间', '技能名', '技能效果', '伤害类型', '伤害量', '常用其他减伤',
      (job5 ? job5.name : '第七列') + '（第七列）',
      (job6 ? job6.name : '第八列') + '（第八列）',
      '仅奶职减伤后', '奶职+其他减伤后'
    ]];

    dungeon.rows.forEach(function (row, i) {
      const result = computed.results[i];
      rows.push([
        util.formatTime(row.time),
        row.bossSkill,
        row.skillEffect,
        row.damageType,
        Math.round(row.damage),
        row.otherMitText,
        assignmentsText(dungeon, row, 'col5'),
        assignmentsText(dungeon, row, 'col6'),
        Math.round(result.final7),
        Math.round(result.final8)
      ]);
    });

    util.download(safeFileName(dungeon.name) + '-奶轴.csv', '\uFEFF' + util.toCSV(rows), 'text/csv;charset=utf-8');
    toast('已导出 CSV', 'success');
  }

  function assignmentsText(dungeon, row, col) {
    const skills = dungeon.snapshot.jobs[dungeon.bindings[col]] || [];
    return (row.assignments[col] || []).map(function (a) {
      const skill = skills.find(function (s) { return s.id === a.skillId; });
      const name = skill ? skill.name : a.skillId;
      const castTime = a.castTime != null && isFinite(Number(a.castTime)) ? Number(a.castTime) : row.time;
      const custom = Math.abs(castTime - row.time) > 0.001;
      return custom ? name + '@' + util.formatTime(castTime) : name;
    }).join(' + ');
  }

  function exportJobCsv(jobId) {
    const job = data.jobById(state.db, jobId);
    if (!job) return;
    const rows = [['技能名', 'CD', '类型', '数值', '持续时间', '备注']];
    job.skills.forEach(function (s) {
      rows.push([s.name, s.cd, data.typeLabel(s.type), s.value, s.duration, s.note]);
    });
    util.download(safeFileName(job.name) + '-技能表.csv', '\uFEFF' + util.toCSV(rows), 'text/csv;charset=utf-8');
    toast('已导出技能表', 'success');
  }

  function exportMitCsv() {
    const rows = [['名称', '别称', '类型', '默认数值', '按伤害类型', '备注']];
    state.db.commonMits.forEach(function (m) {
      const typeValues = (m.damageTypeValues || []).map(function (item) {
        return item.type + '=' + item.value;
      }).join('; ');
      rows.push([m.name, (m.aliases || []).join('、'), data.typeLabel(m.type), m.value, typeValues, m.note]);
    });
    util.download('常用减伤库.csv', '\uFEFF' + util.toCSV(rows), 'text/csv;charset=utf-8');
    toast('已导出常用减伤库', 'success');
  }

  function exportBackup() {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    util.download('ff14-naizhou-backup-' + stamp + '.json', JSON.stringify(state.db, null, 2), 'application/json;charset=utf-8');
    toast('已导出备份', 'success');
  }

  async function importBackup() {
    const file = await pickFile('.json,application/json');
    if (!file) return;
    const text = await util.readFileAsText(file);
    let obj;
    try {
      obj = JSON.parse(text);
    } catch (err) {
      throw new Error('备份文件不是有效的 JSON');
    }
    if (!obj || !Array.isArray(obj.jobs) || !Array.isArray(obj.dungeons)) {
      throw new Error('备份文件缺少 jobs 或 dungeons');
    }
    confirmModal(
      '导入备份',
      '导入备份会替换当前全部数据。继续吗？',
      function () {
        state.db = data.normalizeDB(obj);
        state.activeJobId = state.db.ui.activeJobId;
        state.tab = 'plan';
        save();
        render();
        toast('备份已导入', 'success');
      },
      { confirmLabel: '导入并替换' }
    );
  }

  function safeFileName(name) {
    return String(name || 'export').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  }

  /* ------------------------------------------------------------------ */
  /* toast                                                              */
  /* ------------------------------------------------------------------ */

  const toastTimers = [];

  function copyText(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('已复制', 'success');
      }).catch(function () {
        fallbackCopy(text);
      });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('已复制', 'success');
    } catch (err) {
      toast('复制失败，请手动选中链接', 'error');
    }
    document.body.removeChild(ta);
  }

  function toast(message, type) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    root.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    const timer = setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 300);
    }, 3400);
    toastTimers.push(timer);
    if (toastTimers.length > 30) toastTimers.shift();
  }

  /* ------------------------------------------------------------------ */
  /* self test                                                          */
  /* ------------------------------------------------------------------ */

  function runSelfTest() {
    const results = [];
    function check(name, condition, detail) {
      results.push({ name: name, ok: !!condition, detail: detail == null ? '' : String(detail) });
    }

    check('parseTime 00:10', util.parseTime('00:10') === 10, util.parseTime('00:10'));
    check('parseTime 1:02:03', util.parseTime('1:02:03') === 3723, util.parseTime('1:02:03'));
    check('parseTime Excel fraction', Math.abs(util.parseTime(0.006944444) - 600) < 1, util.parseTime(0.006944444));
    check('formatTime 65', util.formatTime(65) === '01:05', util.formatTime(65));
    check('parseDamage 12万', util.parseDamage('12万') === 120000, util.parseDamage('12万'));

    const lib = [
      { id: 'a', name: '血仇', type: 'percent', value: 10, aliases: [] },
      { id: 'b', name: '幕帘', type: 'shield', value: 10000, aliases: [] }
    ];
    const parsed = engine.parseCommonMitText('血仇+幕帘+未知', lib);
    check('common mit percent', parsed.percent.length === 1 && parsed.percent[0].value === 10, JSON.stringify(parsed.percent));
    check('common mit shield', parsed.shield.length === 1 && parsed.shield[0].value === 10000, JSON.stringify(parsed.shield));
    check('common mit unknown', parsed.unknown.length === 1 && parsed.unknown[0] === '未知', JSON.stringify(parsed.unknown));
    const embedded = engine.parseCommonMitText('血仇幕帘', lib);
    check('common mit embedded names', embedded.percent.length === 1 && embedded.shield.length === 1, JSON.stringify(embedded));
    const packed = engine.parseCommonMitText('血仇10%幕帘10000', lib);
    check('common mit packed names', packed.percent.length === 1 && packed.shield.length === 1 && packed.unknown.length === 0, JSON.stringify(packed));

    const typedLib = [{ id: 't', name: '牵制', type: 'percent', value: 10, aliases: [], damageTypeValues: [{ type: '魔法', value: 5 }] }];
    const phys = engine.parseCommonMitText('牵制', typedLib, '物理');
    const magic = engine.parseCommonMitText('牵制', typedLib, '魔法');
    check('damage type default value', phys.percent[0] && phys.percent[0].value === 10, JSON.stringify(phys.percent));
    check('damage type matched value', magic.percent[0] && magic.percent[0].value === 5, JSON.stringify(magic.percent));

    const db = data.createDefaultDB();
    const dungeon = db.dungeons[0];
    const computed = engine.computeAll(dungeon);
    check('demo rows', computed.results.length === 8, computed.results.length);
    check('demo totals', computed.totals.original > 0 && computed.totals.final8 <= computed.totals.original, JSON.stringify(computed.totals));
    check('demo no conflicts', computed.conflicts.length === 0, JSON.stringify(computed.conflicts));

    const st = engine.skillStatus(dungeon, 'col5', 1, 'whm_1');
    check('whm_1 cooldown at 00:35', st.status === 'cooldown', st.status);
    const st2 = engine.skillStatus(dungeon, 'col5', 2, 'whm_1');
    check('whm_1 selected at 01:00', st2.status === 'selected' || st2.status === 'available', st2.status);
    const stCustom = engine.skillStatus(dungeon, 'col5', 1, 'whm_1', 185);
    check('custom cast time available', stCustom.status === 'available', stCustom.status);

    const sm = engine.buildShieldMap(dungeon);
    check('shield map exists', sm.col5 instanceof Map && sm.col6 instanceof Map, 'ok');

    const ok = results.every(function (r) { return r.ok; });
    window.__SELFTEST__ = { ok: ok, results: results };
    const pre = document.createElement('pre');
    pre.id = 'selftest';
    pre.style.cssText = 'position:fixed;left:0;bottom:0;max-height:38vh;max-width:100vw;overflow:auto;background:#000;color:#5f5;font-size:10px;z-index:9999;padding:8px;margin:0;';
    pre.textContent = JSON.stringify(window.__SELFTEST__, null, 2);
    document.body.appendChild(pre);
  }

  /* ------------------------------------------------------------------ */

  init();
})();
