// ==UserScript==
// @name         雨课堂学习仪表盘（独立只读版）
// @namespace    local.yuketang.study-dashboard
// @version      1.1.0
// @description  首页学习仪表盘：待办、作业、考试、课程任务及官方进度；默认忽略过期和已完成任务，仅只读查询。
// @author       Hikari (hikari-666, 需求与维护); OpenAI Codex (实现)
// @homepageURL  https://github.com/hikari-666/yuketang-list
// @supportURL   https://github.com/hikari-666/yuketang-list/issues
// @match        https://www.yuketang.cn/v2/web/*
// @run-at       document-idle
// @sandbox      DOM
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_registerMenuCommand
// @connect      www.yuketang.cn
// @updateURL    https://raw.githubusercontent.com/hikari-666/yuketang-list/main/yuketang-list.meta.js
// @downloadURL  https://raw.githubusercontent.com/hikari-666/yuketang-list/main/yuketang-list.user.js
// @license      MIT
// ==/UserScript==

(() => {
  'use strict';

  // Independent implementation by OpenAI Codex for Hikari.
  // UI inspiration: Cooanyh/chaoxing-list (Coren); its upstream: lcandy2 (甜檸Cirtron).
  // ZaytsevZY/yuketang-helper-auto was inspected only for coexistence; no code is bundled.
  // Sources, authors and separate licenses: THIRD_PARTY_NOTICES.md in this repository.
  // Pure data helpers. No requests, storage or page changes.
  const ORIGIN = 'https://www.yuketang.cn';
  const TYPE_NAMES = {1: '视频', 2: '音频', 3: '图文', 4: '讨论', 5: '考试', 6: '作业', 7: '课件', 8: '课堂', 9: '测验', 10: '公告'};
  function number(value) {
    return (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value)) ? Number(value) : null;
  }
  function id(value) {
    const text = String(value ?? '');
    if (!/^[1-9]\d*$/.test(text)) throw new Error('接口缺少有效标识');
    return text;
  }
  function officialLink(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
      const url = new URL(value, ORIGIN);
      return url.protocol === 'https:' && (url.hostname === 'yuketang.cn' || url.hostname.endsWith('.yuketang.cn')) && !url.username && !url.password && !url.port ? url.href : null;
    } catch { return null; }
  }
  function payload(json) {
    if (!json || typeof json !== 'object') throw new Error('返回数据格式错误');
    if (json.success === false || json.errcode !== undefined && json.errcode !== 0 || json.code !== undefined && json.code !== 0) {
      throw new Error(String(json.msg || json.errmsg || '接口拒绝访问').slice(0,160));
    }
    if (json.success !== true && json.errcode !== 0 && json.code !== 0 || !json.data || typeof json.data !== 'object') {
      throw new Error('未返回有效数据，请确认登录状态');
    }
    return json.data;
  }
  function progressFrom(data) {
    const value = number(data.study_progress);
    if (value === null || value < 0 || value > 100) return null;
    const completed = number(data.unit_progress?.completed);
    const total = number(data.unit_progress?.total);
    const validUnits = completed !== null && total !== null && completed >= 0 && total >= completed && Number.isInteger(completed) && Number.isInteger(total);
    return {percent: value, completed: validUnits ? completed : null, total: validUnits ? total : null};
  }
  function completion(value) {
    const numeric = number(value);
    if (numeric !== null) return numeric >= 1;
    if (!value || typeof value !== 'object') return null;
    const status = number(value.status);
    if (status !== null) return status > 2;
    const total = number(value.total), done = number(value.done);
    return total !== null && total > 0 && done !== null && done >= 0 ? done >= total : null;
  }
  function timestamp(value) {
    const n = number(value);
    // Official endpoints currently return epoch milliseconds. Zero means no date.
    return n !== null && n >= 1e12 && n < 1e14 ? n : null;
  }
  function chapterLeaves(data) {
    if (!Array.isArray(data.course_chapter)) throw new Error('章节列表结构已变化');
    const leaves = [];
    for (const chapter of data.course_chapter) {
      if (!Array.isArray(chapter.section_leaf_list)) throw new Error('章节内容结构已变化');
      for (const section of chapter.section_leaf_list) {
        for (const leaf of Array.isArray(section.leaf_list) ? section.leaf_list : [section]) {
          if (leaf.is_show === false) continue;
          id(leaf.id);
          if (number(leaf.leaf_type) === null || typeof leaf.name !== 'string') throw new Error('课程任务结构已变化');
          leaves.push(leaf);
        }
      }
    }
    return leaves;
  }
  function taskFrom(leaf, course, schedules, todo) {
    const type = Number(leaf.leaf_type), key = `${course.id}:${id(leaf.id)}`;
    let completed = completion(schedules?.[leaf.id]);
    // Official todo membership is stronger evidence than a stale leaf schedule.
    if (todo) completed = false;
    const start = timestamp(leaf.start_time);
    const statusLabel = completed === true ? '已完成' : todo?.is_expired === true ? '已逾期 · 未完成' : start && start > Date.now() ? '未开始' : completed === false ? '未完成' : '状态未知';
    return {
      key, courseId: course.id, title: leaf.name, typeLabel: TYPE_NAMES[type] || `类型 ${type}`,
      category: [6,7].includes(type) ? 'homework' : [5,9].includes(type) ? 'exam' : 'course',
      due: todo ? timestamp(todo.score_deadline_ts) : [8,10].includes(type) ? null : timestamp(leaf.score_deadline),
      start, completed, statusLabel, expired: todo?.is_expired === true,
      url: officialLink(todo?.link_url) || course.detailUrl,
      linkLabel: officialLink(todo?.link_url) ? '官方详情' : '课程主页',
    };
  }
  function isReadPath(pathname) {
    return ['/v2/api/web/userinfo', '/v2/api/web/courses/list', '/mooc-api/v1/lms/learn/course/chapter', '/mooc-api/v1/lms/learn/course/schedule'].includes(pathname)
      || /^\/v2\/api\/web\/classrooms\/[1-9]\d*$/.test(pathname)
      || /^\/c27\/online_courseware\/course\/classroom\/[1-9]\d*\/[1-9]\d*\/(todo_list|study_stat)\/$/.test(pathname);
  }
  function parsePreferences(value) {
    const raw = value && typeof value === 'object' ? value : {};
    const restored = {};
    if (raw.restored && typeof raw.restored === 'object' && !Array.isArray(raw.restored)) {
      for (const [key, fingerprint] of Object.entries(raw.restored)) {
        if (/^\d+:\d+$/.test(key) && typeof fingerprint === 'string' && fingerprint.length < 200) restored[key] = fingerprint;
      }
    }
    return {autoIgnoreExpired: raw.autoIgnoreExpired !== false, autoIgnoreCompleted: raw.autoIgnoreCompleted !== false, restored};
  }
  function manualIgnores(value) {
    return Array.isArray(value) ? [...new Set(value.filter(key => typeof key === 'string' && /^\d+:\d+$/.test(key)))] : [];
  }
  function taskFingerprint(task) {
    // A changed deadline, release time or completion state invalidates a local exception.
    return JSON.stringify([task.due ?? null, task.start ?? null, task.expired === true, task.completed ?? null]);
  }
  function autoIgnoreReasons(task, preferences, now) {
    const reasons = [];
    const due = timestamp(task.due);
    if (preferences.autoIgnoreExpired && (task.expired === true || due !== null && due <= now)) reasons.push('已过期');
    if (preferences.autoIgnoreCompleted && task.completed === true) reasons.push('已完成');
    return reasons;
  }
  function automaticIgnores(tasks, manualKeys, preferences, now) {
    const manual = new Set(manualKeys), keys = [], reasons = {};
    for (const task of tasks) {
      const matched = autoIgnoreReasons(task, preferences, now);
      if (!manual.has(task.key) && matched.length && preferences.restored[task.key] !== taskFingerprint(task)) {
        keys.push(task.key);
        reasons[task.key] = matched.join('、');
      }
    }
    return {keys, reasons};
  }
  // Network: the only request entry point. GET alone does not imply read-only.
  function read(pathname, params = {}, context = {}) {
    if (!isReadPath(pathname)) return Promise.reject(new Error('已拦截非白名单接口'));
    const url = new URL(pathname, ORIGIN);
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    const headers = {Accept: 'application/json', xtbz: 'ykt', 'Xt-Agent': 'web'};
    if (context.id) headers['classroom-id'] = id(context.id);
    if (context.universityId) headers['uv-id'] = headers['university-id'] = id(context.universityId);
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET', url: url.href, headers, timeout: 18000,
        onload(response) {
          try {
            const finalUrl = new URL(response.finalUrl || url.href);
            if (finalUrl.origin !== ORIGIN || finalUrl.pathname !== pathname) throw new Error('登录已过期或请求被重定向，请在官网重新登录');
            if (response.status < 200 || response.status >= 300) throw new Error(`接口 HTTP ${response.status}`);
            let json;
            try { json = JSON.parse(response.responseText); } catch { throw new Error('返回了非 JSON 页面，请确认雨课堂已登录'); }
            resolve(payload(json));
          } catch (error) { reject(error); }
        },
        onerror: () => reject(new Error('网络请求失败，请稍后刷新')),
        ontimeout: () => reject(new Error('接口超时，请稍后刷新')),
        onabort: () => reject(new Error('请求已取消')),
      });
    });
  }

  // Dashboard UI is inserted here when building the single userscript.
function createDashboardUI(actions) {
    const existing = document.getElementById('ykt-study-dashboard-v1');
    if (existing) throw new Error('学习仪表盘已经显示');
    const host = document.createElement('div');
    host.id = 'ykt-study-dashboard-v1';
    host.style.cssText = 'position:fixed;inset:0;z-index:999999;pointer-events:none;';
    host.hidden = true;
    const root = host.attachShadow({ mode: 'open' });
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const safeUrl = value => {
        if (!value) return '';
        try {
            const url = new URL(value, 'https://www.yuketang.cn');
            return url.protocol === 'https:' && !url.username && !url.password && !url.port && (url.hostname === 'yuketang.cn' || url.hostname.endsWith('.yuketang.cn')) ? esc(url.href) : '';
        } catch { return ''; }
    };
    const time = value => Number.isFinite(Number(value)) && Number(value) > 0 ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(Number(value)) : '未提供';
    let model = { loading: true, fatal: '', courses: [], tasks: [], todoKeys: [], ignored: [], autoIgnored: [], autoIgnoreReasons: {}, autoIgnoreExpired: true, autoIgnoreCompleted: true, updatedAt: null, coverage: '', issues: [] };
    let selectedCourse = '', search = '', showIgnored = false;
    root.innerHTML = `
    <style>
      :host{all:initial;color:#253047;font:14px/1.55 "Segoe UI","Microsoft YaHei",sans-serif;color-scheme:light}:host([hidden]){display:none!important}
      *,*::before,*::after{box-sizing:border-box} [hidden]{display:none!important}
      button,input,select{font:inherit} button,a,input,select{-webkit-tap-highlight-color:transparent}
      button{cursor:pointer;border:1px solid #dce2ed;border-radius:9px;background:#fff;color:#40526e;padding:8px 12px}
      button:hover{background:#f0f3fb;border-color:#b2bde5}button:disabled{cursor:wait;opacity:.55}
      button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #a9b6ff;outline-offset:2px}
      a{color:#4d63c2;text-decoration:none}a:hover{text-decoration:underline}
      .shell{pointer-events:auto;position:absolute;inset:0;display:grid;grid-template-columns:205px minmax(0,1fr);background:#f5f7fb;overflow:hidden}
      .rail{background:#535db0;color:#fff;padding:30px 18px;display:flex;flex-direction:column;gap:30px;overflow:auto}
      .brand{display:flex;align-items:center;gap:11px;font-size:19px;font-weight:750;letter-spacing:.5px}.logo{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:#ffffff23;font-size:22px}
      .rail-sub{font-size:12px;color:#e1e4ff;margin-top:7px}.nav{display:grid;gap:8px}.nav button{border:0;background:transparent;color:#e4e7ff;text-align:left;padding:12px 14px;border-radius:10px}.nav button:hover,.nav button.active{background:#ffffff20;color:#fff}
      .rail-foot{margin-top:auto;font-size:12px;color:#e0e4ff;border-top:1px solid #ffffff2b;padding-top:18px}
      .main{padding:24px 28px 35px;overflow:auto;scroll-behavior:smooth}.hero{display:flex;align-items:center;justify-content:space-between;gap:14px;background:#fff;border-radius:18px;padding:22px 26px;box-shadow:0 3px 15px #23365d05}
      h1{font-size:25px;margin:0 0 5px;letter-spacing:.2px}.subtle{color:#8390a5;font-size:12px}.hero-actions{display:flex;gap:9px;flex-wrap:wrap;justify-content:flex-end}.primary{background:#4e78ef;border-color:#4e78ef;color:#fff}.primary:hover{background:#3d68df;color:#fff}.toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:18px 0 12px}.toolbar input,.toolbar select{background:#fff;border:1px solid #dfe5ef;border-radius:9px;padding:9px 12px;color:#40526e;min-height:39px}.toolbar input{flex:1;min-width:130px;max-width:340px}.toolbar select{max-width:270px}.update{margin-left:auto;color:#8994a6;font-size:12px}.coverage{color:#7d899f;font-size:12px;margin-bottom:15px}.notice{background:#fff5e6;color:#8c5b1a;border:1px solid #fae2b7;border-radius:11px;padding:11px 14px;margin:12px 0;font-size:13px}.notice.error{background:#fff0f0;border-color:#ffd4d4;color:#a53f3f}.notice summary{cursor:pointer}.notice ul{padding-left:18px;margin:7px 0 2px}
      .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.card{min-width:0;background:#fff;border-radius:17px;box-shadow:0 4px 17px #29385905;overflow:hidden;border:1px solid #eff2f7;scroll-margin-top:16px}.card.progress-card{grid-column:span 2}.card-head{padding:19px 20px 15px;border-bottom:1px solid #f0f2f6;display:flex;align-items:start;justify-content:space-between;gap:10px}.card h2{font-size:17px;line-height:1.4;margin:0;display:flex;gap:9px;align-items:center}.dot{width:8px;height:8px;border-radius:50%;background:var(--accent);flex:none}.count{font-size:12px;font-weight:500;color:#95a0b1;background:#f4f6fa;border-radius:6px;padding:1px 6px}.card-sub{font-size:11px;color:#98a1b2;margin:5px 0 0 17px}.list{height:340px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#dce2ee transparent}.card:nth-child(n+4) .list{height:350px}.task{padding:15px 19px;border-bottom:1px solid #f0f3f8}.task:last-child{border:0}.task-title{font-weight:550;font-size:14px;overflow-wrap:anywhere;line-height:1.6}.task-title a{color:#29364d}.task-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:7px 0 8px}.course-name{color:#8692a6;font-size:12px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.badge{font-size:11px;border-radius:6px;padding:2px 6px;background:#f1f4fa;color:#718199}.badge.done{color:#348161;background:#edf8f2}.badge.pending{color:#af7d20;background:#fff6de}.badge.unknown{color:#8b7c9c;background:#f6f0fa}.task-foot{display:flex;justify-content:space-between;align-items:center;gap:9px}.deadline{font-size:11px;color:#99a3b4}.countdown{display:block;color:#6c83b9;font-size:12px;font-weight:500}.countdown.expired{color:#ce7b67}.ignore{padding:4px 7px;font-size:11px;color:#c5818f;border-color:#f0dce2;background:#fffafb;white-space:nowrap}.ignore:hover{background:#fff0f4}.empty{min-height:230px;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:9px;text-align:center;color:#9aa4b6;padding:32px 24px;font-size:13px}.empty-mark{font-size:27px;color:#d1d8e8}.loading-dot{width:24px;height:24px;border:3px solid #e6ecf8;border-top-color:#7893df;border-radius:50%;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
      .progress-row{padding:20px 22px;border-bottom:1px solid #f0f2f6}.progress-top{display:flex;justify-content:space-between;align-items:center;gap:12px}.progress-title{font-size:15px;color:#334058;font-weight:550}.percent{font-size:21px;font-weight:750;color:#7560be;white-space:nowrap}.meter{width:100%;height:8px;border:0;background:#edf0f7;border-radius:7px;overflow:hidden;display:block;margin:12px 0 8px}.meter::-webkit-progress-bar{background:#edf0f7}.meter::-webkit-progress-value{background:linear-gradient(90deg,#9986da,#7663c4);border-radius:7px}.meter::-moz-progress-bar{background:#8871cf;border-radius:7px}.progress-meta{display:flex;justify-content:space-between;gap:12px;color:#91a0b5;font-size:12px}.warning{font-size:12px;color:#b18b52;margin-top:8px}.link-label{font-size:11px;color:#7c90bd}.ignored-panel{background:#fff;border:1px solid #eef1f7;border-radius:16px;margin:0 0 18px;overflow:hidden}.ignored-head{padding:14px 20px;background:#fafbfe;font-size:15px;font-weight:650}.ignored-list{max-height:290px;overflow:auto}.ignored-row{padding:12px 20px;border-top:1px solid #f0f2f6;display:flex;justify-content:space-between;gap:14px;align-items:center}.ignored-row span{overflow-wrap:anywhere}.reopen{pointer-events:auto;position:fixed;top:16px;right:24px;box-shadow:0 4px 18px #31477822;border-color:#dddff4;color:#535db0;background:#fff;padding:10px 16px}.mobile-heading{display:none}
      .ignore-option{display:flex;align-items:center;gap:7px;color:#66738d;font-size:12px;white-space:nowrap}.toolbar .ignore-option input{flex:none;min-width:0;min-height:0;max-width:none;width:15px;height:15px;margin:0;padding:0;accent-color:#6659b7}
      @media(min-width:1700px){.main{padding:30px 38px}.hero{padding:27px 30px}.grid{gap:22px}.list{height:390px}.card:nth-child(n+4) .list{height:390px}}
      @media(max-width:1120px){.shell{grid-template-columns:165px minmax(0,1fr)}.rail{padding:24px 13px}.brand{font-size:16px}.main{padding:18px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.card.progress-card{grid-column:span 2}.hero{padding:18px}.hero h1{font-size:22px}.list{height:320px}}
      @media(max-width:760px){.shell{display:block}.rail{display:none}.main{height:100%;padding:12px}.hero{align-items:flex-start;padding:17px;flex-wrap:wrap;border-radius:14px}.hero-actions{justify-content:flex-start}.hero h1{font-size:21px}.toolbar{gap:8px}.toolbar select{max-width:100%;width:100%}.toolbar input{max-width:none}.update{margin-left:0;width:100%}.grid{display:block}.card{margin-bottom:14px}.card.progress-card{grid-column:auto}.list,.card:nth-child(n+4) .list{height:320px}.reopen{top:12px;right:12px}.card-head{padding:17px 18px}.coverage{line-height:1.7}}
      @media(prefers-reduced-motion:reduce){.main{scroll-behavior:auto}.loading-dot{animation:none}}
    </style>
    <section class="shell" aria-label="雨课堂学习仪表盘">
      <aside class="rail"><div><div class="brand"><span class="logo">雨</span>学习仪表盘</div><div class="rail-sub">雨课堂 · 学习概览</div></div><nav class="nav" aria-label="仪表盘导航"><button data-nav="todo" class="active">学习仪表盘</button><button data-nav="homework">全部作业</button><button data-nav="exam">全部考试</button><button data-nav="course">课程任务</button><button data-nav="progress">课程进度</button></nav><div class="rail-foot">集中查看 · 手动前往<br>数据来自雨课堂官方页面<br>忽略仅保存在本机</div></aside>
      <main class="main"><header class="hero"><div><h1>学习仪表盘</h1><div class="subtle" id="today"></div></div><div class="hero-actions"><button id="ignored-toggle">已忽略 (0)</button><button id="refresh" class="primary">刷新数据</button><button id="original">查看原页面</button></div></header>
      <div class="toolbar"><select id="course-filter" aria-label="按课程筛选"><option value="">全部当前课程</option></select><input id="search" type="search" placeholder="搜索任务或课程" aria-label="搜索任务或课程"><label class="ignore-option"><input id="auto-ignore-expired" type="checkbox" checked>自动忽略过期</label><label class="ignore-option"><input id="auto-ignore-completed" type="checkbox" checked>自动忽略已完成</label><span class="update" id="updated"></span></div><div id="coverage" class="coverage"></div><div id="notices" aria-live="polite"></div><div id="ignored-panel"></div><div class="grid" id="cards"></div></main>
    </section><button class="reopen" id="reopen" hidden>打开学习仪表盘</button>`;
    document.documentElement.appendChild(host);
    const $ = selector => root.querySelector(selector);
    const courseName = task => model.courses.find(course => String(course.id) === String(task.courseId))?.name || '课程名称未提供';
    const issues = () => [...(model.issues || []), ...model.courses.flatMap(course => (course.warnings || []).map(warning => `${course.name}：${warning}`))];
    const matches = task => (!selectedCourse || String(task.courseId) === selectedCourse) && (!search || `${task.title} ${courseName(task)}`.toLocaleLowerCase().includes(search));
    const ignoredKeys = () => [...new Set([...model.ignored, ...model.autoIgnored])];
    const deadlineHtml = task => `<span class="deadline">北京时间截止 ${esc(time(task.due))}<span class="countdown" data-due="${Number(task.due) || 0}"></span></span>`;
    const taskHtml = task => {
        const url = safeUrl(task.url);
        const statusClass = task.completed === true ? 'done' : task.completed === false ? 'pending' : 'unknown';
        return `<article class="task"><div class="task-title">${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${esc(task.title)}</a>` : esc(task.title)}</div><div class="task-meta"><span class="course-name">${esc(courseName(task))}</span><span class="badge">${esc(task.typeLabel)}</span><span class="badge ${statusClass}">${esc(task.statusLabel || '状态未知')}</span></div><div class="task-foot">${deadlineHtml(task)}<button class="ignore" data-ignore="${esc(task.key)}" aria-label="忽略 ${esc(task.title)}" ${model.loading ? 'disabled' : ''}>忽略</button></div>${url ? `<div class="link-label">${esc(task.linkLabel || '官方详情页')} ↗</div>` : ''}</article>`;
    };
    function emptyHtml(kind) {
        if (model.loading) return '<div class="empty"><span class="loading-dot"></span>正在读取官方数据…</div>';
        if (model.fatal || issues().length) return '<div class="empty"><span class="empty-mark">· · ·</span>当前范围暂未读取到记录。<br>部分数据无法获取，请查看上方提示。</div>';
        const message = search || selectedCourse ? '当前筛选下暂无记录' : kind === 'todo' ? '当前课程暂无待办任务' : '当前课程暂无记录';
        return `<div class="empty"><span class="empty-mark">✓</span>${message}${ignoredKeys().length ? '<span class="subtle">部分任务已被忽略，可在“已忽略”中恢复。</span>' : ''}</div>`;
    }
    function progressHtml() {
        const courses = model.courses.filter(course => (!selectedCourse || String(course.id) === selectedCourse) && (!search || course.name.toLocaleLowerCase().includes(search)));
        return courses.length ? courses.map(course => {
            const progress = course.progress;
            const valid = progress && typeof progress.percent === 'number' && Number.isFinite(progress.percent) && progress.percent >= 0 && progress.percent <= 100;
            const url = safeUrl(course.detailUrl);
            const title = url ? `<a class="progress-title" href="${url}" target="_blank" rel="noopener noreferrer">${esc(course.name)}</a>` : `<span class="progress-title">${esc(course.name)}</span>`;
            const units = progress && Number.isFinite(progress.completed) && Number.isFinite(progress.total) ? `${progress.completed}/${progress.total} 个官方学习单元` : '完成单元数未提供';
            return `<article class="progress-row"><div class="progress-top">${title}<span class="percent">${valid ? `${esc(progress.percent)}%` : '—'}</span></div>${valid ? `<progress class="meter" value="${progress.percent}" max="100" aria-label="${esc(course.name)}官方课程进度"></progress>` : '<div class="warning">官方课程进度暂无法读取</div>'}<div class="progress-meta"><span>${esc(units)}</span>${url ? '<span>课程主页 ↗</span>' : ''}</div></article>`;
        }).join('') : emptyHtml('progress');
    }
    function renderCards() {
        const scrolls = Object.fromEntries([...root.querySelectorAll('.list')].map(list => [list.id, list.scrollTop]));
        const ignored = new Set(ignoredKeys());
        const todo = new Set(model.todoKeys);
        const tasks = model.tasks.filter(task => !ignored.has(task.key) && matches(task));
        const now = Date.now();
        const taskRank = task => task.completed === true ? 3 : !task.due ? 1 : task.due < now ? 2 : 0;
        const sorted = tasks.slice().sort((a, b) => taskRank(a) - taskRank(b) || (a.completed === true && b.completed === true ? (b.due || 0) - (a.due || 0) : (a.due || Infinity) - (b.due || Infinity)) || String(a.title).localeCompare(String(b.title), 'zh-CN'));
        const panels = [
            ['todo', '待办任务', '#5b8ff4', '官方待办，含已逾期未完成项', sorted.filter(task => todo.has(task.key))],
            ['homework', '全部作业', '#efb43d', '含作业与课件（含课件练习）', sorted.filter(task => task.category === 'homework')],
            ['exam', '全部考试', '#e76b70', '含已发布考试与测验', sorted.filter(task => task.category === 'exam')],
            ['course', '课程任务', '#77bf51', '当前课程已发布教学单元', sorted],
            ['progress', '课程进度', '#8663ca', '雨课堂官方进度 · 不受本机忽略影响', null]
        ];
        $('#cards').innerHTML = panels.map(([key, title, color, subtitle, items]) => `<section id="section-${key}" class="card ${key === 'progress' ? 'progress-card' : ''}" style="--accent:${color}"><header class="card-head"><div><h2><span class="dot"></span>${title}${items ? `<span class="count">${items.length}</span>` : ''}</h2><div class="card-sub">${subtitle}</div></div><button data-refresh title="刷新官方数据" aria-label="刷新${title}" ${model.loading ? 'disabled' : ''}>↻</button></header><div id="list-${key}" class="list">${items ? items.length ? items.map(taskHtml).join('') : emptyHtml(key) : progressHtml()}</div></section>`).join('');
        for (const list of root.querySelectorAll('.list')) list.scrollTop = scrolls[list.id] || 0;
        renderIgnored();
        updateCountdowns();
    }
    function renderIgnored() {
        const panel = $('#ignored-panel');
        if (!showIgnored) { panel.innerHTML = ''; return; }
        const allIgnored = ignoredKeys();
        const tasks = model.tasks.filter(task => allIgnored.includes(task.key));
        const knownKeys = new Set(tasks.map(task => task.key));
        const rows = tasks.map(task => `<div class="ignored-row"><span>${esc(task.title)}<br><span class="subtle">${esc(courseName(task))} · ${model.ignored.includes(task.key) ? '手动忽略' : `自动忽略：${esc(model.autoIgnoreReasons[task.key] || '匹配规则')}`}</span></span><button data-restore="${esc(task.key)}" ${model.loading ? 'disabled' : ''}>恢复</button></div>`);
        for (const key of model.ignored.filter(key => !knownKeys.has(key))) rows.push(`<div class="ignored-row"><span class="subtle">当前未读取到的已忽略任务</span><button data-restore="${esc(key)}" ${model.loading ? 'disabled' : ''}>恢复</button></div>`);
        panel.innerHTML = `<section class="ignored-panel"><div class="ignored-head">已忽略 ${allIgnored.length} 项 · 手动 ${model.ignored.length} · 自动 ${model.autoIgnored.length}<div class="subtle">恢复仅影响本机显示；任务截止或完成状态改变后会重新应用规则。</div></div><div class="ignored-list">${rows.length ? rows.join('') : '<div class="empty">暂无已忽略任务</div>'}</div></section>`;
    }
    function updateCountdowns() {
        const now = Date.now();
        for (const node of root.querySelectorAll('[data-due]')) {
            const due = Number(node.dataset.due);
            if (!due) { node.textContent = '未提供截止时间'; continue; }
            const remaining = due - now;
            const minutes = Math.floor(Math.abs(remaining) / 60000);
            const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), mins = minutes % 60;
            node.textContent = `${remaining < 0 ? '截止已过' : '剩余'} ${days ? `${days}天 ` : ''}${hours}小时 ${mins}分钟`;
            node.classList.toggle('expired', remaining < 0);
            node.title = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'full', timeStyle: 'short', hour12: false }).format(due);
        }
    }
    function render(next) {
        model = { ...model, ...next };
        if (!model.courses.some(course => String(course.id) === selectedCourse)) selectedCourse = '';
        $('#course-filter').innerHTML = `<option value="">全部当前课程 (${model.courses.length})</option>${model.courses.map(course => `<option value="${esc(course.id)}">${esc(course.name)}</option>`).join('')}`;
        $('#course-filter').value = selectedCourse;
        $('#refresh').disabled = model.loading;
        $('#refresh').textContent = model.loading ? '正在读取…' : '刷新数据';
        $('#ignored-toggle').textContent = `已忽略 (${ignoredKeys().length})`;
        $('#auto-ignore-expired').checked = model.autoIgnoreExpired;
        $('#auto-ignore-completed').checked = model.autoIgnoreCompleted;
        $('#auto-ignore-expired').disabled = model.loading;
        $('#auto-ignore-completed').disabled = model.loading;
        $('#ignored-toggle').setAttribute('aria-expanded', String(showIgnored));
        $('#today').textContent = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'full' }).format(new Date());
        $('#updated').textContent = model.loading ? '正在读取官方数据' : model.updatedAt ? `更新于 ${time(model.updatedAt)}（北京时间）` : '尚未完成读取';
        $('#coverage').textContent = model.coverage || '当前范围：我听的课 · 不含归档课程';
        const warnings = issues();
        $('#notices').innerHTML = `${model.fatal ? `<div class="notice error" role="alert">${esc(model.fatal)}</div>` : ''}${warnings.length ? `<details class="notice" open><summary>部分数据暂不可用 (${warnings.length})</summary><ul>${warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul></details>` : ''}`;
        renderCards();
    }
    const reportActionError = error => {
        const notice = document.createElement('div');
        notice.className = 'notice error';
        notice.setAttribute('role', 'alert');
        notice.textContent = `操作未完成：${error?.message || String(error)}`;
        $('#notices').appendChild(notice);
    };
    const run = action => { try { Promise.resolve(action()).catch(reportActionError); } catch (error) { reportActionError(error); } };
    root.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.id === 'refresh' || button.hasAttribute('data-refresh')) run(actions.refresh);
        else if (button.hasAttribute('data-ignore')) run(() => actions.ignore(button.dataset.ignore));
        else if (button.hasAttribute('data-restore')) run(() => actions.restore(button.dataset.restore));
        else if (button.id === 'ignored-toggle') { showIgnored = !showIgnored; $('#ignored-toggle').setAttribute('aria-expanded', String(showIgnored)); renderIgnored(); }
        else if (button.id === 'original') { $('.shell').hidden = true; $('#reopen').hidden = false; actions.openOriginal(); }
        else if (button.id === 'reopen') { $('.shell').hidden = false; $('#reopen').hidden = true; }
        else if (button.dataset.nav) { $(`#section-${button.dataset.nav}`)?.scrollIntoView({ block: 'start' }); root.querySelectorAll('[data-nav]').forEach(node => node.classList.toggle('active', node === button)); }
    });
    $('#course-filter').addEventListener('change', event => { selectedCourse = event.target.value; renderCards(); });
    $('#search').addEventListener('input', event => { search = event.target.value.trim().toLocaleLowerCase(); renderCards(); });
    $('#auto-ignore-expired').addEventListener('change', event => run(() => actions.setAutoIgnore('autoIgnoreExpired', event.target.checked)));
    $('#auto-ignore-completed').addEventListener('change', event => run(() => actions.setAutoIgnore('autoIgnoreCompleted', event.target.checked)));
    setInterval(() => { if (!host.hidden && !$('.shell').hidden) updateCountdowns(); }, 30000);
    render(model);
    return {
        render,
        setVisible(visible) { host.hidden = !visible; if (visible) { $('.shell').hidden = false; $('#reopen').hidden = true; } }
    };
}


  if (document.getElementById('ykt-study-dashboard-v1')) return;
  const model = {loading: false, fatal: '', courses: [], tasks: [], todoKeys: [], ignored: [], autoIgnored: [], autoIgnoreReasons: {}, autoIgnoreExpired: true, autoIgnoreCompleted: true, updatedAt: null, coverage: '', issues: []};
  let accountKey = null, preferenceKey = null, statePrefix = null, preferences = parsePreferences(null), refreshStarted = 0, initialized = false, lastHome = false;
  const storageListeners = [];
  const home = () => location.origin === ORIGIN && /^\/v2\/web\/index\/?$/.test(location.pathname);
  const ui = createDashboardUI({refresh, ignore: key => saveIgnore(key, true), restore: key => saveIgnore(key, false), setAutoIgnore, openOriginal: () => {}});
  ui.setVisible(false);
  function updateAutomaticIgnores() {
    const next = automaticIgnores(model.tasks, model.ignored, preferences, Date.now());
    const changed = JSON.stringify(model.autoIgnored) !== JSON.stringify(next.keys) || JSON.stringify(model.autoIgnoreReasons) !== JSON.stringify(next.reasons);
    model.autoIgnored = next.keys;
    model.autoIgnoreReasons = next.reasons;
    model.autoIgnoreExpired = preferences.autoIgnoreExpired;
    model.autoIgnoreCompleted = preferences.autoIgnoreCompleted;
    return changed;
  }
  const paint = () => { updateAutomaticIgnores(); ui.render(model); };
  function stopStorageListeners() {
    for (const listener of storageListeners.splice(0)) GM_removeValueChangeListener(listener);
  }
  function readStorageState() {
    const ignored = new Set(manualIgnores(GM_getValue(accountKey, [])));
    const next = parsePreferences(GM_getValue(preferenceKey, {}));
    for (const rule of ['autoIgnoreExpired', 'autoIgnoreCompleted']) {
      const saved = GM_getValue(`${statePrefix}${rule}`, undefined);
      if (typeof saved === 'boolean') next[rule] = saved;
    }
    const taskPrefix = `${statePrefix}task:`;
    for (const key of GM_listValues()) {
      if (!key.startsWith(taskPrefix)) continue;
      const taskKey = key.slice(taskPrefix.length);
      if (!/^\d+:\d+$/.test(taskKey)) continue;
      const saved = GM_getValue(key, null);
      if (!saved || typeof saved !== 'object' || typeof saved.manual !== 'boolean') continue;
      saved.manual ? ignored.add(taskKey) : ignored.delete(taskKey);
      if (!saved.manual && typeof saved.restored === 'string' && saved.restored.length < 200) next.restored[taskKey] = saved.restored;
      else delete next.restored[taskKey];
    }
    model.ignored = [...ignored];
    preferences = next;
  }
  function bindStorage() {
    for (const watchedKey of [accountKey, preferenceKey, `${statePrefix}changed`]) {
      storageListeners.push(GM_addValueChangeListener(watchedKey, key => {
        if (key !== accountKey && key !== preferenceKey && key !== `${statePrefix}changed`) return;
        try { readStorageState(); }
        catch { model.issues.push('无法同步标签页设置，请刷新重试'); }
        paint();
      }));
    }
    readStorageState();
  }
  function saveState(suffix, value) {
    if (statePrefix) {
      try {
        // Separate records prevent different tasks or switches from overwriting each other.
        GM_setValue(`${statePrefix}${suffix}`, value);
        GM_setValue(`${statePrefix}changed`, `${Date.now()}:${Math.random()}`);
      } catch { model.issues.push('设置保存或同步失败，请刷新后核对'); }
    }
  }
  function setAutoIgnore(rule, enabled) {
    if (model.loading || !['autoIgnoreExpired','autoIgnoreCompleted'].includes(rule) || typeof enabled !== 'boolean') return;
    try { if (statePrefix) readStorageState(); }
    catch { model.issues.push('无法读取最新设置，本次操作未保存'); paint(); return; }
    preferences[rule] = enabled;
    saveState(rule, enabled);
    paint();
  }
  async function saveIgnore(key, ignored) {
    if (model.loading) return;
    const task = model.tasks.find(task => task.key === key);
    if (ignored && !task || !ignored && !model.ignored.includes(key) && !model.autoIgnored.includes(key)) return;
    let keys;
    try {
      if (statePrefix) readStorageState();
      keys = new Set(model.ignored);
    } catch { model.issues.push('无法读取最新忽略设置，本次操作未保存'); paint(); return; }
    ignored ? keys.add(key) : keys.delete(key);
    const next = [...keys];
    model.ignored = next;
    if (!ignored && task && autoIgnoreReasons(task, preferences, Date.now()).length) preferences.restored[key] = taskFingerprint(task);
    else delete preferences.restored[key];
    saveState(`task:${key}`, {manual: ignored, restored: preferences.restored[key] || null});
    paint();
  }
  async function loadCourse(entry) {
    const course = {id: id(entry.classroom_id), name: entry.course?.name || entry.name || '未命名课程', detailUrl: `${ORIGIN}/v2/web/studentLog/${id(entry.classroom_id)}`, progress: null, warnings: []};
    model.courses.push(course);
    let info;
    try { info = await read(`/v2/api/web/classrooms/${course.id}`, {role: 5}, course); }
    catch (error) { course.warnings.push(`课程信息：${error.message}`); paint(); return; }
    const context = {id: course.id, universityId: info.uv_id};
    let sku;
    try { sku = id(info.sku_id || info.free_sku_id); }
    catch { course.warnings.push('官网未提供课程资源标识，待办和进度无法读取'); }
    const base = sku ? `/c27/online_courseware/course/classroom/${course.id}/${sku}` : null;
    const jobs = [
      ['章节', () => read('/mooc-api/v1/lms/learn/course/chapter', {cid: course.id}, context)],
      ['完成状态', () => read('/mooc-api/v1/lms/learn/course/schedule', {cid: course.id, classroom_id: course.id, sign: info.course_sign, is_h5: true}, context)],
      ['待办', () => base ? read(`${base}/todo_list/`, {client_type: 'web'}, context) : Promise.reject(new Error('缺少资源标识'))],
      ['进度', () => base ? read(`${base}/study_stat/`, {}, context) : Promise.reject(new Error('缺少资源标识'))],
    ];
    // Two courses at a time, four independent reads each. No retries or polling.
    const results = await Promise.allSettled(jobs.map(([, job]) => job()));
    results.forEach((result, index) => { if (result.status === 'rejected') course.warnings.push(`${jobs[index][0]}：${result.reason.message}`); });
    const value = index => results[index].status === 'fulfilled' ? results[index].value : null;
    let leaves = [], schedules = null, todos = [];
    try { if (value(0)) leaves = chapterLeaves(value(0)); } catch (error) { course.warnings.push(error.message); }
    if (value(1)) {
      if (value(1).leaf_schedules && typeof value(1).leaf_schedules === 'object' && !Array.isArray(value(1).leaf_schedules)) schedules = value(1).leaf_schedules;
      else course.warnings.push('完成状态结构已变化');
    }
    if (value(2)) {
      if (Array.isArray(value(2).result)) {
        todos = value(2).result;
        const expected = number(value(2).count?.total);
        if (expected !== null && expected !== todos.length) course.warnings.push('待办条数不一致，可能未完整返回');
      } else course.warnings.push('待办列表结构已变化');
    }
    if (value(3)) {
      course.progress = progressFrom(value(3));
      if (!course.progress) course.warnings.push('官网未返回有效课程进度，无法读取');
    }
    const todoMap = new Map();
    for (const item of todos) {
      try { todoMap.set(id(item.leaf_id), item); } catch { course.warnings.push('部分待办缺少任务标识，未能展示'); }
    }
    const seen = new Set();
    for (const leaf of leaves) {
      if (seen.has(String(leaf.id))) continue;
      seen.add(String(leaf.id));
      model.tasks.push(taskFrom(leaf, course, schedules, todoMap.get(String(leaf.id))));
    }
    for (const [leafId, item] of todoMap) {
      const key = `${course.id}:${leafId}`;
      model.todoKeys.push(key);
      if (!seen.has(leafId)) {
        model.tasks.push(taskFrom({id: leafId, name: String(item.name || '未命名任务'), leaf_type: item.type, start_time: item.publish_time_ts}, course, schedules, item));
        course.warnings.push('部分待办未出现在章节中，已保留；历史栏目可能不完整');
      }
    }
    paint();
  }
  async function refresh() {
    if (model.loading || !home()) return;
    if (Date.now() - refreshStarted < 5000) return;
    refreshStarted = Date.now();
    stopStorageListeners();
    accountKey = preferenceKey = statePrefix = null;
    preferences = parsePreferences(null);
    Object.assign(model, {loading: true, fatal: '', courses: [], tasks: [], todoKeys: [], ignored: [], updatedAt: null, coverage: '正在读取当前我听的课…', issues: []});
    paint();
    try {
      // Identity is used only to separate local ignore settings between accounts.
      // No Cookies, credentials, course signs or response caches are stored.
      const [userResult, listResult] = await Promise.allSettled([read('/v2/api/web/userinfo'), read('/v2/api/web/courses/list', {identity: 2})]);
      if (listResult.status === 'rejected') throw listResult.reason;
      if (userResult.status === 'fulfilled') {
        const raw = userResult.value, user = Array.isArray(raw) ? raw[0] : raw;
        try {
          accountKey = `ykt-study-dashboard:ignored:v1:${id(user?.user_id)}`;
          preferenceKey = `ykt-study-dashboard:preferences:v1:${id(user?.user_id)}`;
          statePrefix = `ykt-study-dashboard:state:v2:${id(user?.user_id)}:`;
          bindStorage();
        } catch { stopStorageListeners(); accountKey = preferenceKey = statePrefix = null; preferences = parsePreferences(null); model.ignored = []; model.issues.push('无法读取本机忽略设置，本次仅保存在当前页面'); }
      } else {
        accountKey = preferenceKey = statePrefix = null; preferences = parsePreferences(null); model.ignored = [];
        model.issues.push('未能核对账号，忽略操作仅在当前页面生效');
      }
      const entries = listResult.value.list;
      if (!Array.isArray(entries)) throw new Error('课程列表结构已变化');
      for (let index = 0; index < entries.length; index += 2) {
        if (!home()) { model.issues.push('已离开首页，剩余课程未读取'); break; }
        const loaded = await Promise.allSettled(entries.slice(index,index+2).map(loadCourse));
        loaded.forEach(result => { if (result.status === 'rejected') model.issues.push(`部分课程未能读取：${result.reason.message}`); });
      }
      model.coverage = `当前「我听的课」${entries.length} 门；不含归档课程。作业栏含课件及练习；考试含测验。`;
      model.updatedAt = Date.now();
      initialized = true;
    } catch (error) { model.fatal = error.message; }
    finally { model.loading = false; paint(); }
  }
  function checkRoute() {
    const atHome = home();
    if (atHome !== lastHome) {
      lastHome = atHome;
      ui.setVisible(atHome);
      if (atHome && !model.loading) refresh();
    }
  }
  GM_registerMenuCommand('显示学习仪表盘', () => {
    if (home()) { ui.setVisible(true); if (!initialized) refresh(); }
    else location.href = `${ORIGIN}/v2/web/index`;
  });
  GM_registerMenuCommand('刷新仪表盘数据', refresh);
  checkRoute();
  setInterval(() => {
    checkRoute();
    // Crossing a deadline updates only local visibility; no network request is sent.
    if (home() && !model.loading && updateAutomaticIgnores()) ui.render(model);
  }, 1000);
})();
