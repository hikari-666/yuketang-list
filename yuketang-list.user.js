// ==UserScript==
// @name         雨课堂学习仪表盘
// @namespace    local.yuketang.study-dashboard
// @version      1.3.0
// @description  首页学习仪表盘：合并待办与课程任务、作业、考试及官方进度；默认忽略过期和已完成任务，仅只读查询。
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
  let activeReads = 0;
  const waitingReads = [];
  let readsScheduled = false;
  function scheduleReads() {
    if (readsScheduled) return;
    readsScheduled = true;
    Promise.resolve().then(() => {
      readsScheduled = false;
      waitingReads.sort((a, b) => a.priority - b.priority);
      while (activeReads < 12 && waitingReads.length) waitingReads.shift().start();
    });
  }
  async function read(pathname, params = {}, context = {}) {
    if (!isReadPath(pathname)) return Promise.reject(new Error('已拦截非白名单接口'));
    const url = new URL(pathname, ORIGIN);
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    const headers = {Accept: 'application/json', xtbz: 'ykt', 'Xt-Agent': 'web'};
    if (context.id) headers['classroom-id'] = id(context.id);
    if (context.universityId) headers['uv-id'] = headers['university-id'] = id(context.universityId);
    await new Promise(resolve => {
      const start = () => { activeReads++; resolve(); };
      // Put todos ahead of detailed history and progress in the browser's connection queue.
      const priority = pathname.endsWith('/todo_list/') ? 1 : pathname.endsWith('/chapter') ? 2 : pathname.endsWith('/schedule') ? 3 : pathname.endsWith('/study_stat/') ? 4 : 0;
      waitingReads.push({start, priority});
      scheduleReads();
    });
    try {
      return await new Promise((resolve, reject) => {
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
    } finally {
      activeReads--;
      scheduleReads();
    }
  }

  // Dashboard UI is inserted here when building the single userscript.
function createDashboardUI(actions) {
    if (document.getElementById('ykt-study-dashboard-v1')) throw new Error('学习仪表盘已经显示');
    const host = document.createElement('div');
    host.id = 'ykt-study-dashboard-v1';
    host.hidden = true;
    const root = host.attachShadow({mode: 'open'});
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
    const safeUrl = value => {
        if (!value) return '';
        try {
            const url = new URL(value, 'https://www.yuketang.cn');
            return url.protocol === 'https:' && !url.username && !url.password && !url.port && (url.hostname === 'yuketang.cn' || url.hostname.endsWith('.yuketang.cn')) ? esc(url.href) : '';
        } catch { return ''; }
    };
    const time = value => Number.isFinite(Number(value)) && Number(value) > 0 ? new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false}).format(Number(value)) : '未提供';
    let model = {loading: true, fatal: '', courses: [], tasks: [], todoKeys: [], ignored: [], autoIgnored: [], autoIgnoreReasons: {}, autoIgnoreExpired: true, autoIgnoreCompleted: true, profile: {}, updatedAt: null, coverage: '', issues: []};
    let selectedCourse = '', search = '', showIgnored = false, showSettings = false;
    let app = null, view = null, menu = null, entry = null, profileName = null;
    let requestedVisible = false, nativeViewRequested = false;
    const pageStyle = document.createElement('style');
    pageStyle.id = 'ykt-study-dashboard-portal-style-v1';
    pageStyle.textContent = `
      #app.ykt-dashboard-portal-v1{background:#f4f6fa}
      #app.ykt-dashboard-portal-v1>.left__menu{width:220px!important;min-width:220px!important;max-width:220px!important;flex:0 0 220px;background:#535bb0!important;color:#fff;border-radius:0 16px 16px 0}
      #app.ykt-dashboard-portal-v1>.left__menu>.top{width:100%;height:calc(100% - 112px);display:flex;flex-direction:column;overflow:hidden}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>.avatarContainer{width:100%!important;height:190px!important;min-height:190px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;box-sizing:border-box}
      #app.ykt-dashboard-portal-v1>.left__menu .avatarStyle{width:64px!important;height:64px!important;border-radius:50%;overflow:hidden}
      #app.ykt-dashboard-portal-v1>.left__menu .avatarStyle img{width:100%;height:100%}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-profile-name{color:#fff;font:16px/1.4 "Microsoft YaHei",sans-serif;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul{width:100%;padding:0!important;margin:0!important;overflow:auto;flex:1;min-height:0;scrollbar-width:thin}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li{width:100%!important;height:58px!important;min-height:58px;box-sizing:border-box;display:flex!important;flex-direction:row!important;align-items:center;justify-content:flex-start;gap:14px;padding:0 26px!important;color:#f0f1ff!important;font-size:15px!important;border-radius:0}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li>span{width:auto!important;margin:0!important;line-height:1.4!important}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li>.icon,#app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li>i{width:24px;min-width:24px;height:24px;font-size:24px;color:inherit;flex:none;margin:0!important}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li:hover,#app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li.active{background:#ffffff18!important}
      #app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li.active:not(.ykt-dashboard-nav){background:transparent!important}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li.ykt-dashboard-nav{padding:0!important;background:transparent}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-entry{width:100%;height:100%;border:0;display:flex;align-items:center;gap:14px;padding:0 26px;background:transparent;color:#fff;font:600 15px/1.4 "Microsoft YaHei",sans-serif;text-align:left;cursor:pointer;box-sizing:border-box}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-entry:focus-visible{outline:3px solid #c8d1ff;outline-offset:-4px}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-nav.active .ykt-dashboard-native-entry{background:#ffffff19}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-icon{width:24px;min-width:24px;text-align:center;font-size:23px;line-height:1}
      #app.ykt-dashboard-portal-v1>.left__menu>.bottom{width:100%;box-sizing:border-box;padding:0 18px;color:#e3e6ff}
      #app.ykt-dashboard-portal-v1>.left__menu>.bottom>a{color:#e3e6ff!important}
      #app.ykt-dashboard-portal-v1>.viewContainer{flex:1;min-width:0;width:auto!important;height:100%;overflow:auto;overflow-x:hidden}
      #app.ykt-dashboard-portal-v1>.viewContainer.ykt-dashboard-content-active>:not(#ykt-study-dashboard-v1){display:none!important}
      #ykt-study-dashboard-v1{display:block;width:100%;height:100%;min-width:0;box-sizing:border-box}
      #ykt-study-dashboard-v1[hidden]{display:none!important}
      @media(max-width:760px){
        #app.ykt-dashboard-portal-v1>.left__menu{width:70px!important;min-width:70px!important;max-width:70px!important;flex-basis:70px;border-radius:0}
        #app.ykt-dashboard-portal-v1>.left__menu>.top>.avatarContainer{height:100px!important;min-height:100px;gap:0}
        #app.ykt-dashboard-portal-v1>.left__menu .avatarStyle{width:36px!important;height:36px!important}
        #app.ykt-dashboard-portal-v1 .ykt-dashboard-profile-name{display:none}
        #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li{height:72px!important;min-height:72px;flex-direction:column!important;justify-content:center;gap:5px;padding:7px 1px!important;font-size:11px!important}
        #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-entry{flex-direction:column;justify-content:center;gap:5px;padding:7px 1px;font-size:11px}
        #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-label{font-size:10px;white-space:nowrap}
        #app.ykt-dashboard-portal-v1>.left__menu>.bottom{padding:0 3px}
      }`;
    (document.head || document.documentElement).appendChild(pageStyle);
    root.innerHTML = `
      <style>
        :host{all:initial;display:block;width:100%;height:100%;color:#283247;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;color-scheme:light}:host([hidden]){display:none!important}
        *,*::before,*::after{box-sizing:border-box}[hidden]{display:none!important}
        button,input,select{font:inherit}button{cursor:pointer;border:1px solid #dce2ed;border-radius:8px;background:#fff;color:#53617b;padding:7px 11px}button:hover{background:#f2f4fd;border-color:#bdc5e6}button:disabled{cursor:wait;opacity:.55}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #abb9ff;outline-offset:2px}a{color:#5278c9;text-decoration:none}a:hover{text-decoration:underline}
        .shell{min-height:100%;background:#f4f6fa;padding:20px 26px 26px}.school{font-size:13px;font-weight:600;color:#7f8aa0;letter-spacing:.3px;margin:0 0 13px 2px}.hero{display:flex;align-items:center;justify-content:space-between;gap:16px;background:#fff;border-radius:15px;padding:20px 24px;box-shadow:0 3px 15px #23365d04}h1{font-size:25px;line-height:1.35;margin:0;letter-spacing:.3px}.greeting-mark{display:inline-block;margin-right:9px;font-size:24px}.hero-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}.date{font-size:13px;color:#8c95a5;margin-right:7px}.primary{background:#4b7ded;border-color:#4b7ded;color:#fff}.primary:hover{background:#396ce0;color:#fff}.toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:9px;margin:14px 0 8px}.toolbar input,.toolbar select{min-height:34px;border:1px solid #e0e5ef;border-radius:8px;background:#fff;color:#66738b;padding:6px 10px}.toolbar select{max-width:250px}.toolbar input{min-width:130px;max-width:290px;flex:1}.update{margin-left:auto;color:#98a0b0;font-size:11px}.coverage{font-size:11px;line-height:1.5;color:#8a95a9;margin:0 2px 12px}.settings{display:flex;align-items:center;flex-wrap:wrap;gap:12px 20px;background:#fff;border:1px solid #e8ebf4;padding:12px 16px;border-radius:12px;margin-bottom:12px;color:#65728a;font-size:12px}.settings label{display:flex;align-items:center;gap:7px}.settings input{accent-color:#625bb2;width:15px;height:15px}.settings-note{color:#9aa4b4;font-size:11px}
        .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:17px}.card{min-width:0;background:#fff;border-radius:15px;overflow:hidden;box-shadow:0 3px 14px #263c6004;border:1px solid #edf0f6}.card.progress-card{grid-column:span 3}.card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:15px 18px 12px;border-bottom:1px solid #eff1f5}.card h2{display:flex;align-items:center;gap:9px;font-size:17px;line-height:1.4;margin:0}.dot{width:8px;height:8px;flex:none;background:var(--accent);border-radius:50%}.count{color:#98a2b4;font-size:11px;font-weight:500;background:#f5f6fa;padding:1px 6px;border-radius:6px}.card-sub{font-size:10px;color:#9ca5b4;margin:4px 0 0 17px}.refresh-card{padding:4px 7px;font-size:15px;border-color:transparent;color:#9aa7bd}.list{height:210px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#dce2ee transparent}.card:nth-child(n+4) .list{height:260px}.task{padding:12px 17px;border-bottom:1px solid #f0f2f6}.task:last-child{border-bottom:0}.task-title{font-size:13px;font-weight:550;line-height:1.5;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.task-title a{color:#303a50}.task-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:6px 0}.course-name{font-size:11px;color:#95a0b2;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.badge{font-size:10px;border-radius:5px;padding:1px 5px;color:#8291a9;background:#f3f5fa}.badge.done{color:#378163;background:#edf8f2}.badge.pending{color:#b2883c;background:#fff7e4}.badge.unknown{color:#9681a4;background:#f7f0fb}.task-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}.deadline{font-size:10px;color:#a1a9b7}.countdown{font-size:11px;color:#7a90bd;margin-right:5px;display:block}.countdown.expired{color:#cf9284}.ignore{flex:none;font-size:10px;color:#cb8f9c;background:#fffafb;border-color:#f0dfe5;padding:3px 6px}.ignore:hover{background:#fff1f5}.link-label{display:inline-block;font-size:10px;color:#92a4c5;margin-top:3px}.empty{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;text-align:center;color:#a5aebb;padding:24px 17px;font-size:12px}.empty-mark{color:#d8deea;font-size:24px}.subtle{color:#9ba6b8;font-size:11px}.loading-dot{width:23px;height:23px;border:3px solid #e8edf8;border-top-color:#829be0;border-radius:50%;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
        .progress-row{padding:16px 20px;border-bottom:1px solid #f0f2f6}.progress-row:last-child{border:0}.progress-top{display:flex;justify-content:space-between;align-items:center;gap:12px}.progress-title{font-size:14px;font-weight:550;color:#44516b}.percent{font-size:20px;font-weight:700;color:#8b70cc;white-space:nowrap}.meter{display:block;width:100%;height:7px;margin:9px 0 6px;border:0;background:#f0f2f7;border-radius:7px;overflow:hidden}.meter::-webkit-progress-bar{background:#eef1f6}.meter::-webkit-progress-value{background:linear-gradient(90deg,#aaa0de,#8773cb);border-radius:7px}.meter::-moz-progress-bar{background:#9781d4;border-radius:7px}.progress-meta{display:flex;justify-content:space-between;gap:10px;font-size:11px;color:#9ea9ba}.warning{color:#ba9a69;font-size:11px;margin-top:8px}.notice{padding:11px 14px;margin:10px 0;background:#fff6e9;color:#94723f;border:1px solid #f5e4c5;border-radius:10px;font-size:12px}.notice.error{background:#fff1f1;color:#b06d6d;border-color:#f4d5d5}.notice summary{cursor:pointer}.notice ul{margin:7px 0 0;padding-left:18px}.ignored-panel{background:#fff;border:1px solid #e9edf4;border-radius:12px;overflow:hidden;margin:0 0 14px}.ignored-head{background:#fafbfe;padding:12px 17px;font-size:13px;font-weight:600}.ignored-list{max-height:240px;overflow:auto}.ignored-row{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:10px 17px;border-top:1px solid #f0f2f6;font-size:12px}.ignored-row>span{overflow-wrap:anywhere}.ignored-row button{font-size:11px;padding:5px 9px}
        @media(min-width:1600px){.shell{padding:26px 36px 30px}.hero{padding:23px 28px}.grid{gap:20px}.list{height:230px}.card:nth-child(n+4) .list{height:280px}}
        @media(max-width:1100px){.shell{padding:17px}.hero{padding:18px}.hero h1{font-size:22px}.date{width:100%;text-align:right;font-size:11px}.hero-actions{gap:6px}.card-head{padding:14px}.task{padding:11px 13px}.card h2{font-size:15px}}
        @media(max-width:960px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.card.progress-card{grid-column:span 2}.list,.card:nth-child(n+4) .list{height:230px}}
        @media(max-width:760px){.shell{padding:12px}.hero{padding:16px;align-items:flex-start;flex-direction:column;gap:13px}.hero-actions{justify-content:flex-start}.date{width:auto;text-align:left}.school{font-size:11px}.toolbar select{max-width:100%;width:100%}.toolbar input{max-width:none;min-width:100px}.update{margin-left:0;width:100%}.grid{display:block}.card{margin-bottom:13px}.list,.card:nth-child(n+4) .list{height:240px}.coverage{font-size:10px}.card h2{font-size:16px}}
        @media(prefers-reduced-motion:reduce){.loading-dot{animation:none}}
      </style>
      <main class="shell" aria-label="雨课堂学习仪表盘">
        <div class="school" id="school">雨课堂 · 学习仪表盘</div>
        <header class="hero"><h1><span class="greeting-mark" aria-hidden="true">☀</span><span id="greeting">学习仪表盘</span></h1><div class="hero-actions"><span class="date" id="today"></span><button id="ignored-toggle" aria-expanded="false">已忽略 (0)</button><button id="refresh" class="primary">刷新</button><button id="settings-toggle" aria-expanded="false" aria-controls="settings">设置</button></div></header>
        <div class="toolbar"><select id="course-filter" aria-label="按课程筛选"><option value="">全部当前课程</option></select><input id="search" type="search" placeholder="搜索任务或课程" aria-label="搜索任务或课程"><span class="update" id="updated"></span></div>
        <div class="settings" id="settings" hidden><label><input id="auto-ignore-expired" type="checkbox" checked>自动忽略过期任务</label><label><input id="auto-ignore-completed" type="checkbox" checked>自动忽略已完成任务</label><span class="settings-note">只影响本机显示，官方学习记录和进度保持不变。</span></div>
        <div id="coverage" class="coverage"></div><div id="notices" aria-live="polite"></div><div id="ignored-panel"></div><div class="grid" id="cards"></div>
      </main>`;
    const $ = selector => root.querySelector(selector);
    const home = () => location.origin === 'https://www.yuketang.cn' && /^\/v2\/web\/index\/?$/.test(location.pathname);
    function applyMode() {
        const visible = requestedVisible && home() && !!view && !!menu;
        host.hidden = !visible;
        view?.classList.toggle('ykt-dashboard-content-active', visible);
        app?.classList.toggle('ykt-dashboard-showing', visible);
        entry?.classList.toggle('active', visible);
        entry?.querySelector('button')?.setAttribute('aria-current', visible ? 'page' : 'false');
    }
    function onNativeMenuClick(event) {
        const item = event.target.closest('li');
        if (!item || item === entry || !menu?.contains(item)) return;
        nativeViewRequested = item === menu.querySelector('li:not(.ykt-dashboard-nav)');
        requestedVisible = false;
        applyMode();
    }
    function syncNativeMount() {
        const nextApp = document.getElementById('app');
        const nextView = nextApp?.querySelector(':scope > .viewContainer');
        const rail = nextApp?.querySelector(':scope > .left__menu');
        const nextMenu = rail?.querySelector(':scope > .top > ul');
        if (!nextApp || !nextView || !nextMenu) {
            app?.classList.remove('ykt-dashboard-portal-v1', 'ykt-dashboard-showing');
            view?.classList.remove('ykt-dashboard-content-active');
            host.hidden = true;
            return;
        }
        app = nextApp;
        view = nextView;
        app.classList.add('ykt-dashboard-portal-v1');
        if (host.parentElement !== view) view.appendChild(host);
        if (menu !== nextMenu) {
            menu?.removeEventListener('click', onNativeMenuClick, true);
            menu = nextMenu;
            menu.addEventListener('click', onNativeMenuClick, true);
        }
        if (!entry || entry.parentElement !== menu) {
            entry?.remove();
            entry = document.createElement('li');
            entry.id = 'ykt-dashboard-native-nav-v1';
            entry.className = 'ykt-dashboard-nav';
            entry.innerHTML = `<button type="button" class="ykt-dashboard-native-entry" aria-controls="ykt-study-dashboard-v1"><span class="ykt-dashboard-native-icon" aria-hidden="true">▤</span><span class="ykt-dashboard-native-label">学习仪表盘</span></button>`;
            entry.addEventListener('click', () => {
                nativeViewRequested = false;
                if (home()) { requestedVisible = true; applyMode(); }
                else location.href = 'https://www.yuketang.cn/v2/web/index';
            });
            menu.insertBefore(entry, menu.firstChild);
        }
        const avatar = rail.querySelector(':scope > .top > .avatarContainer');
        if (avatar && profileName?.parentElement !== avatar) {
            profileName?.remove();
            profileName = document.createElement('div');
            profileName.className = 'ykt-dashboard-profile-name';
            avatar.appendChild(profileName);
        }
        const name = model.profile?.name || '雨课堂';
        if (profileName && profileName.textContent !== name) profileName.textContent = name;
        applyMode();
    }
    const observer = new MutationObserver(() => {
        const nextMenu = document.querySelector('#app > .left__menu > .top > ul');
        if (!host.isConnected || !entry?.isConnected || menu !== nextMenu || host.parentElement !== view || profileName && !profileName.isConnected) syncNativeMount();
    });
    observer.observe(document.documentElement, {childList: true, subtree: true});
    syncNativeMount();
    const courseName = task => model.courses.find(course => String(course.id) === String(task.courseId))?.name || '课程名称未提供';
    const issues = () => [...(model.issues || []), ...model.courses.flatMap(course => (course.warnings || []).map(warning => `${course.name}：${warning}`))];
    const matches = task => (!selectedCourse || String(task.courseId) === selectedCourse) && (!search || `${task.title} ${courseName(task)}`.toLocaleLowerCase().includes(search));
    const ignoredKeys = () => [...new Set([...model.ignored, ...model.autoIgnored])];
    const deadlineHtml = task => `<span class="deadline"><span class="countdown" data-due="${Number(task.due) || 0}"></span>北京时间截止 ${esc(time(task.due))}</span>`;
    const taskHtml = (task, sourceLabel = '') => {
        const url = safeUrl(task.url);
        const statusClass = task.completed === true ? 'done' : task.completed === false ? 'pending' : 'unknown';
        return `<article class="task"><div class="task-title" title="${esc(task.title)}">${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${esc(task.title)}</a>` : esc(task.title)}</div><div class="task-meta"><span class="course-name">${esc(courseName(task))}</span><span class="badge">${esc(task.typeLabel)}</span>${sourceLabel ? `<span class="badge">${esc(sourceLabel)}</span>` : ''}<span class="badge ${statusClass}">${esc(task.statusLabel || '状态未知')}</span></div><div class="task-foot">${deadlineHtml(task)}<button class="ignore" data-ignore="${esc(task.key)}" aria-label="忽略 ${esc(task.title)}" ${model.loading ? 'disabled' : ''}>忽略</button></div>${url ? `<span class="link-label">${esc(task.linkLabel || '官方详情页')} ↗</span>` : ''}</article>`;
    };
    function emptyHtml(kind) {
        if (model.loading) return '<div class="empty"><span class="loading-dot"></span>正在读取官方数据…</div>';
        if (model.fatal || issues().length) return '<div class="empty"><span class="empty-mark">· · ·</span>当前范围暂未读取到记录。<br>部分数据无法获取，请查看上方提示。</div>';
        const message = search || selectedCourse ? '当前筛选下暂无记录' : kind === 'todo' ? '当前课程暂无待办或课程任务' : '当前课程暂无记录';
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
            return `<article class="progress-row"><div class="progress-top">${title}<span class="percent">${valid ? `${esc(progress.percent)}%` : '—'}</span></div>${valid ? `<progress class="meter" value="${progress.percent}" max="100" aria-label="${esc(course.name)}官方课程进度"></progress>` : course.progressLoading ? '<div class="subtle">正在读取官方课程进度…</div>' : '<div class="warning">官方课程进度暂无法读取</div>'}<div class="progress-meta"><span>${esc(units)}</span>${url ? '<span>课程主页 ↗</span>' : ''}</div></article>`;
        }).join('') : emptyHtml('progress');
    }
    function renderCards() {
        const scrolls = Object.fromEntries([...root.querySelectorAll('.list')].map(list => [list.id, list.scrollTop]));
        const ignored = new Set(ignoredKeys()), todo = new Set(model.todoKeys);
        const tasks = model.tasks.filter(task => !ignored.has(task.key) && matches(task));
        const now = Date.now();
        const taskRank = task => task.completed === true ? 3 : !task.due ? 1 : task.due < now ? 2 : 0;
        const sorted = tasks.slice().sort((a, b) => taskRank(a) - taskRank(b) || (a.completed === true && b.completed === true ? (b.due || 0) - (a.due || 0) : (a.due || Infinity) - (b.due || Infinity)) || String(a.title).localeCompare(String(b.title), 'zh-CN'));
        const panels = [
            ['todo', '待办与课程任务', '#528cf2', '官方待办与其他课程任务 · 按截止时间排序', sorted],
            ['homework', '全部作业', '#efb43d', '含作业与课件（含课件练习）', sorted.filter(task => task.category === 'homework')],
            ['exam', '全部考试', '#e66f75', '含已发布考试与测验', sorted.filter(task => task.category === 'exam')],
            ['progress', '课程进度', '#8965c8', '雨课堂官方进度 · 不受本机忽略影响', null]
        ];
        $('#cards').innerHTML = panels.map(([key, title, color, subtitle, items]) => `<section id="section-${key}" class="card ${key === 'progress' ? 'progress-card' : ''}" style="--accent:${color}"><header class="card-head"><div><h2><span class="dot"></span>${title}${items ? `<span class="count">${items.length}</span>` : ''}</h2><div class="card-sub">${subtitle}</div></div><button class="refresh-card" data-refresh title="刷新官方数据" aria-label="刷新${title}" ${model.loading ? 'disabled' : ''}>↻</button></header><div id="list-${key}" class="list">${items ? items.length ? items.map(task => taskHtml(task, key === 'todo' ? todo.has(task.key) ? '官方待办' : '课程任务' : '')).join('') : emptyHtml(key) : progressHtml()}</div></section>`).join('');
        for (const list of root.querySelectorAll('.list')) list.scrollTop = scrolls[list.id] || 0;
        renderIgnored();
        updateCountdowns();
        updateRefreshControls();
    }
    function renderIgnored() {
        const panel = $('#ignored-panel');
        if (!showIgnored) { panel.innerHTML = ''; return; }
        const allIgnored = ignoredKeys(), tasks = model.tasks.filter(task => allIgnored.includes(task.key));
        const knownKeys = new Set(tasks.map(task => task.key));
        const rows = tasks.map(task => `<div class="ignored-row"><span>${esc(task.title)}<br><span class="subtle">${esc(courseName(task))} · ${model.ignored.includes(task.key) ? '手动忽略' : `自动忽略：${esc(model.autoIgnoreReasons[task.key] || '匹配规则')}`}</span></span><button data-restore="${esc(task.key)}" ${model.loading ? 'disabled' : ''}>恢复</button></div>`);
        for (const key of model.ignored.filter(key => !knownKeys.has(key))) rows.push(`<div class="ignored-row"><span class="subtle">当前未读取到的已忽略任务</span><button data-restore="${esc(key)}" ${model.loading ? 'disabled' : ''}>恢复</button></div>`);
        panel.innerHTML = `<section class="ignored-panel"><div class="ignored-head">已忽略 ${allIgnored.length} 项 · 手动 ${model.ignored.length} · 自动 ${model.autoIgnored.length}<div class="subtle">恢复仅影响本机显示；任务截止或完成状态改变后会重新应用规则。</div></div><div class="ignored-list">${rows.length ? rows.join('') : '<div class="empty">暂无已忽略任务</div>'}</div></section>`;
    }
    function updateCountdowns() {
        for (const node of root.querySelectorAll('[data-due]')) {
            const due = Number(node.dataset.due);
            if (!due) { node.textContent = '未提供截止时间'; continue; }
            const remaining = due - Date.now(), minutes = Math.floor(Math.abs(remaining) / 60000);
            const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), mins = minutes % 60;
            node.textContent = `${remaining < 0 ? '截止已过' : '剩余'} ${days ? `${days}天 ` : ''}${hours}小时 ${mins}分钟`;
            node.classList.toggle('expired', remaining < 0);
            node.title = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'full', timeStyle: 'short', hour12: false}).format(due);
        }
    }
    let cooldownTimer;
    function updateRefreshControls() {
        clearTimeout(cooldownTimer);
        const remaining = Math.max(0, (model.refreshAvailableAt || 0) - Date.now());
        const blocked = model.loading || remaining > 0;
        $('#refresh').disabled = blocked;
        $('#refresh').setAttribute('aria-busy', String(model.loading));
        const tasksReady = model.taskCoursesTotal > 0 && model.taskCoursesLoaded === model.taskCoursesTotal;
        $('#refresh').textContent = model.loading ? tasksReady ? '任务已更新' : '正在读取…' : remaining > 0 ? `${Math.ceil(remaining / 1000)}秒后刷新` : '刷新';
        for (const button of root.querySelectorAll('[data-refresh]')) button.disabled = blocked;
        if (!model.loading && remaining > 0) cooldownTimer = setTimeout(updateRefreshControls, Math.min(remaining, 1000));
    }
    function render(next) {
        model = {...model, ...next};
        if (!model.courses.some(course => String(course.id) === selectedCourse)) selectedCourse = '';
        $('#course-filter').innerHTML = `<option value="">全部当前课程 (${model.courses.length})</option>${model.courses.map(course => `<option value="${esc(course.id)}">${esc(course.name)}</option>`).join('')}`;
        $('#course-filter').value = selectedCourse;
        $('#ignored-toggle').textContent = `已忽略 (${ignoredKeys().length})`;
        $('#auto-ignore-expired').checked = model.autoIgnoreExpired;
        $('#auto-ignore-completed').checked = model.autoIgnoreCompleted;
        $('#auto-ignore-expired').disabled = model.loading;
        $('#auto-ignore-completed').disabled = model.loading;
        $('#ignored-toggle').setAttribute('aria-expanded', String(showIgnored));
        const hour = Number(new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', hour: 'numeric', hour12: false}).formatToParts(new Date()).find(part => part.type === 'hour')?.value || 0) % 24;
        const greeting = hour < 6 ? '凌晨好' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
        $('#greeting').textContent = model.profile?.name ? `${greeting}，${model.profile.name}` : greeting;
        $('#school').textContent = model.profile?.university ? `${model.profile.university} · 学习仪表盘` : '雨课堂 · 学习仪表盘';
        $('#today').textContent = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'full'}).format(new Date());
        $('#updated').textContent = model.loading ? model.taskCoursesTotal > 0 && model.taskCoursesLoaded === model.taskCoursesTotal ? '任务已更新，课程进度继续读取中…' : '正在读取官方数据' : model.updatedAt ? `更新于 ${time(model.updatedAt)}（北京时间）` : '尚未完成读取';
        $('#coverage').textContent = model.coverage || '当前范围：我听的课 · 不含归档课程';
        const warnings = issues();
        $('#notices').innerHTML = `${model.fatal ? `<div class="notice error" role="alert">${esc(model.fatal)}</div>` : ''}${warnings.length ? `<details class="notice" open><summary>部分数据暂不可用 (${warnings.length})</summary><ul>${warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul></details>` : ''}`;
        renderCards();
        syncNativeMount();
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
        else if (button.id === 'ignored-toggle') { showIgnored = !showIgnored; button.setAttribute('aria-expanded', String(showIgnored)); renderIgnored(); }
        else if (button.id === 'settings-toggle') { showSettings = !showSettings; button.setAttribute('aria-expanded', String(showSettings)); $('#settings').hidden = !showSettings; }
    });
    $('#course-filter').addEventListener('change', event => { selectedCourse = event.target.value; renderCards(); });
    $('#search').addEventListener('input', event => { search = event.target.value.trim().toLocaleLowerCase(); renderCards(); });
    $('#auto-ignore-expired').addEventListener('change', event => run(() => actions.setAutoIgnore('autoIgnoreExpired', event.target.checked)));
    $('#auto-ignore-completed').addEventListener('change', event => run(() => actions.setAutoIgnore('autoIgnoreCompleted', event.target.checked)));
    setInterval(() => { if (!host.hidden) updateCountdowns(); }, 30000);
    render(model);
    return {
        render,
        setVisible(visible, fromRoute = false) {
            if (visible && fromRoute && nativeViewRequested) { requestedVisible = false; applyMode(); return; }
            requestedVisible = !!visible;
            if (visible) nativeViewRequested = false;
            syncNativeMount();
        }
    };
}

  if (document.getElementById('ykt-study-dashboard-v1')) return;
  const model = {loading: false, fatal: '', profile: {name: '', university: ''}, courses: [], tasks: [], todoKeys: [], ignored: [], autoIgnored: [], autoIgnoreReasons: {}, autoIgnoreExpired: true, autoIgnoreCompleted: true, updatedAt: null, coverage: '', issues: []};
  let accountKey = null, preferenceKey = null, statePrefix = null, preferences = parsePreferences(null), refreshStarted = 0, initialized = false, lastHome = false;
  const storageListeners = [];
  const courseInfoCache = new Map();
  let cachedAccount = null;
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
    const course = {id: id(entry.classroom_id), name: entry.course?.name || entry.name || '未命名课程', detailUrl: `${ORIGIN}/v2/web/studentLog/${id(entry.classroom_id)}`, progress: null, progressLoading: true, warnings: []};
    model.courses.push(course);
    let info;
    try {
      const cached = courseInfoCache.get(course.id);
      if (cachedAccount && cached && cached.expiresAt > Date.now()) info = cached.value;
      else {
        info = await read(`/v2/api/web/classrooms/${course.id}`, {role: 5}, course);
        if (cachedAccount) courseInfoCache.set(course.id, {value: info, expiresAt: Date.now() + 120000});
      }
    } catch (error) { courseInfoCache.delete(course.id); course.progressLoading = false; course.warnings.push(`课程信息：${error.message}`); return; }
    const context = {id: course.id, universityId: info.uv_id};
    let sku;
    try { sku = id(info.sku_id || info.free_sku_id); }
    catch { courseInfoCache.delete(course.id); course.warnings.push('官网未提供课程资源标识，待办和进度无法读取'); }
    const base = sku ? `/c27/online_courseware/course/classroom/${course.id}/${sku}` : null;
    const jobs = [
      ['章节', () => read('/mooc-api/v1/lms/learn/course/chapter', {cid: course.id}, context)],
      ['完成状态', () => read('/mooc-api/v1/lms/learn/course/schedule', {cid: course.id, classroom_id: course.id, sign: info.course_sign, is_h5: true}, context)],
      ['待办', () => base ? read(`${base}/todo_list/`, {client_type: 'web'}, context) : Promise.reject(new Error('缺少资源标识'))],
      ['进度', () => base ? read(`${base}/study_stat/`, {}, context) : Promise.reject(new Error('缺少资源标识'))],
    ];
    // Three courses share at most twelve in-flight reads. No retries or polling.
    const requests = jobs.map(([, job]) => job());
    let tasksComplete = false;
    async function previewTodos() {
      const [result] = await Promise.allSettled([requests[2]]);
      if (tasksComplete || result.status !== 'fulfilled' || !Array.isArray(result.value.result)) return;
      const seen = new Set();
      for (const item of result.value.result) {
        if (number(item.type) === null || typeof item.name !== 'string') continue;
        let leafId;
        try { leafId = id(item.leaf_id); } catch { continue; }
        if (seen.has(leafId)) continue;
        seen.add(leafId);
        const task = taskFrom({id: leafId, name: String(item.name || '未命名任务'), leaf_type: item.type, start_time: item.publish_time_ts}, course, null, item);
        model.tasks.push(task);
        model.todoKeys.push(task.key);
      }
      if (seen.size) { model.coverage = '官方待办已先显示，其余课程数据继续读取中…'; paint(); }
    }
    async function loadTasks() {
      const results = await Promise.allSettled(requests.slice(0, 3));
      tasksComplete = true;
      if (results.some(result => result.status === 'rejected')) courseInfoCache.delete(course.id);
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
      const todoMap = new Map();
      for (const item of todos) {
        try { todoMap.set(id(item.leaf_id), item); } catch { course.warnings.push('部分待办缺少任务标识，未能展示'); }
      }
      const seen = new Set();
      const tasks = [], todoKeys = [];
      for (const leaf of leaves) {
        if (seen.has(String(leaf.id))) continue;
        seen.add(String(leaf.id));
        tasks.push(taskFrom(leaf, course, schedules, todoMap.get(String(leaf.id))));
      }
      for (const [leafId, item] of todoMap) {
        const key = `${course.id}:${leafId}`;
        todoKeys.push(key);
        if (!seen.has(leafId)) {
          tasks.push(taskFrom({id: leafId, name: String(item.name || '未命名任务'), leaf_type: item.type, start_time: item.publish_time_ts}, course, schedules, item));
          course.warnings.push('部分待办未出现在章节中，已保留；历史栏目可能不完整');
        }
      }
      model.tasks = model.tasks.filter(task => task.courseId !== course.id).concat(tasks);
      model.todoKeys = model.todoKeys.filter(key => !key.startsWith(`${course.id}:`)).concat(todoKeys);
      model.taskCoursesLoaded++;
      paint();
    }
    async function loadProgress() {
      const [result] = await Promise.allSettled([requests[3]]);
      course.progressLoading = false;
      if (result.status === 'fulfilled') {
        course.progress = progressFrom(result.value);
        if (!course.progress) { courseInfoCache.delete(course.id); course.warnings.push('官网未返回有效课程进度，无法读取'); }
      } else {
        courseInfoCache.delete(course.id);
        course.warnings.push(`进度：${result.reason.message}`);
      }
      paint();
    }
    const results = await Promise.allSettled([previewTodos(), loadTasks(), loadProgress()]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) { courseInfoCache.delete(course.id); throw failure.reason; }
  }
  async function refresh() {
    if (model.loading || !home()) return;
    if (Date.now() - refreshStarted < 5000) return;
    refreshStarted = Date.now();
    model.refreshAvailableAt = refreshStarted + 5000;
    stopStorageListeners();
    accountKey = preferenceKey = statePrefix = null;
    preferences = parsePreferences(null);
    Object.assign(model, {loading: true, fatal: '', taskCoursesLoaded: 0, taskCoursesTotal: 0, profile: {name: '', university: ''}, courses: [], tasks: [], todoKeys: [], ignored: [], updatedAt: null, coverage: '正在读取当前我听的课…', issues: []});
    paint();
    try {
      // Identity scopes local settings and supplies the displayed name.
      // Course metadata stays only in this tab for two minutes; learning data is fetched afresh.
      // No Cookies, credentials or course responses are persisted.
      const [userResult, listResult] = await Promise.allSettled([read('/v2/api/web/userinfo'), read('/v2/api/web/courses/list', {identity: 2})]);
      if (listResult.status === 'rejected') throw listResult.reason;
      if (userResult.status === 'fulfilled') {
        const raw = userResult.value, user = Array.isArray(raw) ? raw[0] : raw;
        try {
          accountKey = `ykt-study-dashboard:ignored:v1:${id(user?.user_id)}`;
          preferenceKey = `ykt-study-dashboard:preferences:v1:${id(user?.user_id)}`;
          statePrefix = `ykt-study-dashboard:state:v2:${id(user?.user_id)}:`;
          bindStorage();
          model.profile.name = typeof user.name === 'string' ? user.name : '';
        } catch { stopStorageListeners(); accountKey = preferenceKey = statePrefix = null; preferences = parsePreferences(null); model.ignored = []; model.issues.push('无法读取本机忽略设置，本次仅保存在当前页面'); }
      } else {
        accountKey = preferenceKey = statePrefix = null; preferences = parsePreferences(null); model.ignored = [];
        model.issues.push('未能核对账号，忽略操作仅在当前页面生效');
      }
      if (!accountKey || cachedAccount !== accountKey) courseInfoCache.clear();
      cachedAccount = accountKey;
      const entries = listResult.value.list;
      if (!Array.isArray(entries)) throw new Error('课程列表结构已变化');
      model.taskCoursesTotal = entries.length;
      model.profile.university = entries.map(entry => entry.course?.university_name).find(name => typeof name === 'string' && name) || '';
      let next = 0, loaded = 0;
      async function loadNext() {
        while (next < entries.length && home()) {
          const entry = entries[next++];
          try { await loadCourse(entry); }
          catch (error) { model.issues.push(`部分课程未能读取：${error.message}`); }
          loaded++;
          model.coverage = `正在读取课程 ${loaded}/${entries.length} 门；已取得的数据会先显示。`;
          paint();
        }
      }
      // Reuse a free slot immediately instead of waiting for a whole pair of courses.
      const workers = await Promise.allSettled([loadNext(), loadNext(), loadNext()]);
      workers.forEach(result => { if (result.status === 'rejected') model.issues.push(`部分课程未能读取：${result.reason.message}`); });
      if (next < entries.length) model.issues.push('已离开首页，剩余课程未读取');
      model.coverage = `当前「我听的课」${entries.length} 门；不含归档课程。作业栏含课件及练习；考试含测验。`;
      model.updatedAt = Date.now();
      initialized = true;
    } catch (error) { courseInfoCache.clear(); cachedAccount = null; model.fatal = error.message; }
    finally { model.loading = false; paint(); }
  }
  function checkRoute() {
    const atHome = home();
    if (atHome !== lastHome) {
      lastHome = atHome;
      ui.setVisible(atHome, true);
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
