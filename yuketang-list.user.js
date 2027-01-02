// ==UserScript==
// @name         雨课堂学习仪表盘
// @namespace    local.yuketang.study-dashboard
// @version      2.1.0
// @description  双栏学习工作台：统计、任务筛选、24小时截止焦点与官方进度；主题、批量忽略和分栏只读刷新。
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
  function resolveTheme(mode, systemDark) {
    return mode === 'light' || mode === 'dark' ? mode : systemDark ? 'dark' : 'light';
  }
  function parseSettingsImport(text, account) {
    if (typeof text !== 'string' || text.length > 1048576) throw new Error('配置文件过大或不是文本');
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('配置不是有效的 JSON'); }
    if (!data || Array.isArray(data) || data.format !== 'yuketang-study-dashboard' || data.version !== 1) throw new Error('不是受支持的雨课堂仪表盘配置');
    if (Object.keys(data).some(key => !['format', 'version', 'account', 'settings'].includes(key))) throw new Error('配置包含未知字段');
    if (typeof data.account !== 'string' || id(data.account) !== id(account)) throw new Error('配置属于其他账号，不能导入');
    const raw = data.settings;
    if (!raw || Array.isArray(raw) || typeof raw !== 'object') throw new Error('配置缺少设置内容');
    const fields = ['autoIgnoreExpired', 'autoIgnoreCompleted', 'theme', 'ignoredTasks', 'restored', 'ignoredCourses'];
    if (Object.keys(raw).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(raw, key))) throw new Error('配置字段不完整或包含未知字段');
    if (typeof raw.autoIgnoreExpired !== 'boolean' || typeof raw.autoIgnoreCompleted !== 'boolean' || !['system', 'light', 'dark', 'night'].includes(raw.theme)) throw new Error('配置开关或主题无效');
    const list = (value, pattern) => {
      if (!Array.isArray(value) || value.length > 10000 || value.some(key => typeof key !== 'string' || !pattern.test(key))) throw new Error('配置中的忽略记录无效');
      return [...new Set(value)];
    };
    const ignoredTasks = list(raw.ignoredTasks, /^[1-9]\d*:[1-9]\d*$/);
    const ignoredCourses = list(raw.ignoredCourses, /^[1-9]\d*$/);
    if (!raw.restored || Array.isArray(raw.restored) || typeof raw.restored !== 'object' || Object.keys(raw.restored).length > 10000) throw new Error('配置中的恢复记录无效');
    const restored = {};
    for (const [key, value] of Object.entries(raw.restored)) {
      if (!/^[1-9]\d*:[1-9]\d*$/.test(key) || typeof value !== 'string' || value.length >= 200) throw new Error('配置中的恢复记录无效');
      if (!ignoredTasks.includes(key)) restored[key] = value;
    }
    return {autoIgnoreExpired: raw.autoIgnoreExpired, autoIgnoreCompleted: raw.autoIgnoreCompleted, theme: raw.theme === 'night' ? 'system' : raw.theme, ignoredTasks, restored, ignoredCourses};
  }

  function todoItems(data) {
    if (!data || !Array.isArray(data.result)) throw new Error('待办列表结构已变化');
    const expected = number(data.count?.total);
    if (expected !== null && expected !== data.result.length) throw new Error('待办条数不一致，可能未完整返回');
    for (const item of data.result) {
      try { id(item?.leaf_id); } catch { throw new Error('部分待办缺少任务标识，未能完整读取'); }
    }
    return data.result;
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
/* LG3:BEGIN ENGINE */
function installLiquidOptics(scope, selector, key) {
  if (!scope || scope.querySelector('[data-lg3-def="' + key + '"]')) return;
  const doc=scope.ownerDocument || scope, win=doc.defaultView;
  if(!win?.matchMedia || !win.CSS?.supports('background','color-mix(in srgb, white 50%, transparent)'))return;
  const make=(name,attrs,parent)=>{
    const el=doc.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [a,b] of Object.entries(attrs))el.setAttribute(a,b);
    parent?.appendChild(el);return el;
  };
  const svg=make('svg',{'data-lg3-def':key,'aria-hidden':'true',focusable:'false',width:0,height:0});
  svg.style.cssText='position:absolute;width:0;height:0;pointer-events:none;overflow:hidden';
  const id='hikari-optics-'+key;
  const f=make('filter',{id,x:'0%',y:'0%',width:'100%',height:'100%','color-interpolation-filters':'sRGB'},make('defs',{},svg));
  // Opposed half-wave fields: neutral .5 throughout the interior, up to +-8 CSS px at the rim.
  make('feFlood',{'flood-color':'white',result:'plate'},f);
  for(const [name,dx,dy] of [['left',7,0],['right',-7,0],['top',0,7],['bottom',0,-7]]){
    make('feOffset',{in:'plate',dx,dy,result:'a'+name},f);
    const row=(dx<0||dy<0)?'0 0 0 -1 1 ':'0 0 0 1 0 ';
    make('feColorMatrix',{in:'a'+name,type:'matrix',values:row.repeat(3)+'0 0 0 0 1',result:name},f);
  }
  for(const [axis,lo,hi] of [['x','left','right'],['y','top','bottom']]){
    make('feComposite',{in:lo,in2:hi,operator:'arithmetic',k2:'.5',k3:'.5',result:'d'+axis},f);
    make('feColorMatrix',{in:'d'+axis,type:'matrix',values:axis==='x'?
      '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1':'0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 0 1',result:axis},f);
  }
  make('feBlend',{in:'x',in2:'y',mode:'screen',result:'field'},f);
  make('feGaussianBlur',{in:'field',stdDeviation:'2.2',edgeMode:'duplicate',result:'rounded'},f);
  make('feDisplacementMap',{in:'SourceGraphic',in2:'rounded',scale:'17',xChannelSelector:'R',yChannelSelector:'G',result:'bent'},f);
  // Explicitly return the unfiltered centre: 8-bit neutral rounding must not resample small text behind glass.
  make('feOffset',{in:'plate',dx:14,dy:14,result:'start'},f);
  make('feOffset',{in:'plate',dx:-14,dy:-14,result:'end'},f);
  make('feComposite',{in:'start',in2:'end',operator:'in',result:'core'},f);
  make('feComposite',{in:'bent',in2:'core',operator:'out',result:'rim'},f);
  make('feComposite',{in:'SourceGraphic',in2:'core',operator:'in',result:'clear'},f);
  const merge=make('feMerge',{},f);
  make('feMergeNode',{in:'rim'},merge);make('feMergeNode',{in:'clear'},merge);
  (scope.nodeType===9?(doc.body||doc.documentElement):scope).appendChild(svg);
  const hover=win.matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference) and (not (prefers-reduced-transparency:reduce)) and (not (forced-colors:active)) and (not (prefers-contrast:more))');
  let frame=0,target=null,lit=null,x=0,y=0;
  const clear=()=>{if(lit){lit.style.removeProperty('--lg3-spec');lit=null;}};
  const reset=()=>{target=null;if(frame)win.cancelAnimationFrame(frame);frame=0;clear();};
  const paint=()=>{frame=0;if(lit!==target)clear();if(!target?.isConnected||!hover.matches){clear();return;}
    const b=target.getBoundingClientRect(),u=Math.round(x-b.left),v=Math.round(y-b.top);
    // Project a small highlight onto each rim. The nearest rim is brightest; the centre never receives a wash.
    /* LG4:BEGIN POINTER */
    const rail=key==='rain-rail'||(key==='study-host'&&(target.id==='spaceLeftContainer'||target.hasAttribute('data-cx-host-sidebar')));
    /* LG4:END POINTER */
    const spec=(edge,horizontal,coord,dist)=>{
      const amount=(.92/(1+Math.max(0,dist)/48)).toFixed(3);
      const at=horizontal?coord+'px '+(edge==='top'?'0%':'100%'):(edge==='left'?'0%':'100%')+' '+coord+'px';
      /* LG4:BEGIN POINTER */
      if(rail){
        const strength=(.97/(1+Math.max(0,dist)/115)).toFixed(3);
        const axis=horizontal?'114px 12px':'12px 114px',box=horizontal?'100% 12px':'12px 100%';
        return 'radial-gradient(ellipse '+axis+' at '+at+',rgba(255,255,255,'+strength+') 0%,rgba(186,241,255,'+(strength*.73).toFixed(3)+') 19%,rgba(166,194,255,'+(strength*.26).toFixed(3)+') 49%,transparent 100%) '+edge+' / '+box+' no-repeat';
      }
      /* LG4:END POINTER */
      return 'radial-gradient(ellipse '+(horizontal?'105px 3px':'3px 105px')+' at '+at+',rgba(255,255,255,'+amount+') 0%,rgba(211,242,255,'+(amount*.64).toFixed(3)+') 40%,transparent 99%) '+edge+' / '+(horizontal?'100% 3px':'3px 100%')+' no-repeat';
    };
    target.style.setProperty('--lg3-spec',[spec('top',true,u,v),spec('right',false,v,b.width-u),spec('bottom',true,u,b.height-v),spec('left',false,v,u)].join(','));
    lit=target;
  };
  scope.addEventListener('pointermove',e=>{
    if(!hover.matches||e.pointerType==='touch'){if(lit||target)reset();return;}
    const found=e.composedPath().find(n=>n?.nodeType===1&&n.matches(selector))||null;
    if(!found&&!target&&!lit)return;target=found;x=e.clientX;y=e.clientY;if(!frame)frame=win.requestAnimationFrame(paint);
  },{passive:true});
  scope.addEventListener('pointerout',e=>{if((target||lit)&&!(target||lit).contains(e.relatedTarget?.nodeType?e.relatedTarget:null))reset();},{passive:true});
  scope.addEventListener('pointercancel',reset,{passive:true});
  win.addEventListener('blur',reset,{passive:true});
  win.addEventListener('scroll',()=>{if(target||lit)reset();},{capture:true,passive:true});
  hover.addEventListener?.('change',reset);
}
/* LG3:END ENGINE */


    if (document.getElementById('ykt-study-dashboard-v1')) throw new Error('学习仪表盘已经显示');
    const host = document.createElement('div');
    host.id = 'ykt-study-dashboard-v1';
    host.hidden = true;
    const root = host.attachShadow({mode: 'open'});
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
    const safeUrl = value => {
        try {
            const url = new URL(value, 'https://www.yuketang.cn');
            return value && url.protocol === 'https:' && !url.username && !url.password && !url.port && (url.hostname === 'yuketang.cn' || url.hostname.endsWith('.yuketang.cn')) ? esc(url.href) : '';
        } catch { return ''; }
    };
    const stampFormat = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false});
    const dateFormat = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'full'});
    const hourFormat = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', hour: 'numeric', hour12: false});
    const fullFormat = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'full', timeStyle: 'short', hour12: false});
    const validDate = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
    const time = value => validDate(value) ? stampFormat.format(value) : '未提供';
    let model = {loading: true, fatal: '', profile: {}, courses: [], availableCourses: [], tasks: [], todoKeys: [], ignored: [], autoIgnored: [], autoIgnoreReasons: {}, ignoredCourses: [], autoIgnoreExpired: true, autoIgnoreCompleted: true, theme: 'system', accountVerified: false, refreshScope: 'all', issues: []};
    let selectedCourse = '', search = '', stateFilter = 'all', selectedType = '', tab = 'all', limit = 60;
    let settingsPage = 'appearance', actionError = '', courseSignature = '', typeSignature = '', lastSelected = null, lastRestored = null, importReport = null;
    let ignoredLimit = 60, cooldownTimer;
    const selected = new Set(), selectedIgnored = new Set();
    let app = null, view = null, menu = null, entry = null, profileName = null;
    let requestedVisible = false, nativeViewRequested = false;
    const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : {matches: false};
    const pageStyle = document.createElement('style');
    pageStyle.id = 'ykt-study-dashboard-portal-style-v1';
    pageStyle.textContent = `
      @property --ykt-pr-lens{syntax:"<color>";inherits:true;initial-value:#8dbfe8}
      @property --ykt-pr-glint{syntax:"<color>";inherits:true;initial-value:#e6f5ff}
      @property --ykt-pr-low{syntax:"<color>";inherits:true;initial-value:#526faf}
      @property --ykt-pr-soft{syntax:"<color>";inherits:true;initial-value:#c4d7ed}
      :root:active-view-transition-type(ykt-optical-theme)::view-transition-old(root),:root:active-view-transition-type(ykt-optical-theme)::view-transition-new(root){animation:none;mix-blend-mode:normal}
      #app.ykt-dashboard-portal-v1{--ykt-rail:#535bb0;--ykt-rail-text:#f3f4ff;--ykt-page:#f4f6fa;background:var(--ykt-page)}
      #app.ykt-dashboard-portal-v1[data-ykt-dashboard-theme=dark]{--ykt-rail:#20253b;--ykt-rail-text:#dce3ff;--ykt-page:#111522}
      #app.ykt-dashboard-portal-v1>.left__menu{width:220px!important;min-width:220px!important;max-width:220px!important;flex:0 0 220px;background:var(--ykt-rail)!important;color:var(--ykt-rail-text);border-radius:0 16px 16px 0}
      #app.ykt-dashboard-portal-v1>.left__menu>.top{width:100%;height:calc(100% - 112px);display:flex;flex-direction:column;overflow:hidden}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>.avatarContainer{width:100%!important;height:180px!important;min-height:180px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;box-sizing:border-box}
      #app.ykt-dashboard-portal-v1>.left__menu .avatarStyle{width:60px!important;height:60px!important;border-radius:50%;overflow:hidden}
      #app.ykt-dashboard-portal-v1>.left__menu .avatarStyle img{width:100%;height:100%}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-profile-name{color:var(--ykt-rail-text);font:16px/1.4 "Microsoft YaHei",sans-serif;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul{width:100%;padding:0!important;margin:0!important;overflow:auto;flex:1;min-height:0;scrollbar-width:thin}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li{width:100%!important;height:58px!important;min-height:58px;box-sizing:border-box;display:flex!important;flex-direction:row!important;align-items:center;justify-content:flex-start;gap:14px;padding:0 26px!important;color:var(--ykt-rail-text)!important;font-size:15px!important;border-radius:0}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li>span{width:auto!important;margin:0!important;line-height:1.4!important}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li>.icon,#app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li>i{width:24px;min-width:24px;height:24px;font-size:24px;color:inherit;flex:none;margin:0!important}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li:hover,#app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li.active{background:#ffffff18!important}
      #app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li.active:not(.ykt-dashboard-nav){background:transparent!important}
      #app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li.ykt-dashboard-nav{padding:0!important;background:transparent}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-entry{width:100%;height:100%;border:0;display:flex;align-items:center;gap:14px;padding:0 26px;background:transparent;color:var(--ykt-rail-text);font:600 15px/1.4 "Microsoft YaHei",sans-serif;text-align:left;cursor:pointer;box-sizing:border-box}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-entry:focus-visible{outline:3px solid #b8c4ff;outline-offset:-4px}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-nav.active .ykt-dashboard-native-entry{background:#ffffff19}
      #app.ykt-dashboard-portal-v1 .ykt-dashboard-native-icon{width:24px;min-width:24px;text-align:center;font-size:23px;line-height:1}
      #app.ykt-dashboard-portal-v1>.left__menu>.bottom{width:100%;box-sizing:border-box;padding:0 18px;color:var(--ykt-rail-text)}
      #app.ykt-dashboard-portal-v1>.left__menu>.bottom>a{color:var(--ykt-rail-text)!important}
      #app.ykt-dashboard-portal-v1>.viewContainer{flex:1;min-width:0;width:auto!important;height:100%;overflow:auto;overflow-x:hidden}
      #app.ykt-dashboard-portal-v1>.viewContainer.ykt-dashboard-content-active>:not(#ykt-study-dashboard-v1){display:none!important}
      #ykt-study-dashboard-v1{display:block;width:100%;height:100%;min-width:0;box-sizing:border-box}#ykt-study-dashboard-v1[hidden]{display:none!important}
      @media(max-width:850px){#app.ykt-dashboard-portal-v1>.left__menu{width:70px!important;min-width:70px!important;max-width:70px!important;flex-basis:70px;border-radius:0}#app.ykt-dashboard-portal-v1>.left__menu>.top>.avatarContainer{height:100px!important;min-height:100px;gap:0}#app.ykt-dashboard-portal-v1>.left__menu .avatarStyle{width:36px!important;height:36px!important}#app.ykt-dashboard-portal-v1 .ykt-dashboard-profile-name{display:none}#app.ykt-dashboard-portal-v1>.left__menu>.top>ul>li{height:72px!important;min-height:72px;flex-direction:column!important;justify-content:center;gap:5px;padding:7px 1px!important;font-size:11px!important}#app.ykt-dashboard-portal-v1 .ykt-dashboard-native-entry{flex-direction:column;justify-content:center;gap:5px;padding:7px 1px;font-size:11px}#app.ykt-dashboard-portal-v1 .ykt-dashboard-native-label{font-size:10px;white-space:nowrap}#app.ykt-dashboard-portal-v1>.left__menu>.bottom{padding:0 3px}}
/* HGL:BEGIN RAIN-ENTRY | 2026-12-25 | presentation only */
@media screen and (not (forced-colors: active)) and (not (prefers-contrast: more)) and (not (prefers-reduced-transparency: reduce)) {

#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu {
  background:radial-gradient(ellipse 210% 58% at -90% 5%,transparent 76%,rgba(218,245,255,.22) 76.5%,transparent 77.4%),
    linear-gradient(154deg,rgba(130,224,242,.19),transparent 36%,rgba(33,30,88,.13) 69%,rgba(195,179,255,.14)),var(--ykt-rail)!important;
  box-shadow:inset -1px 0 0 rgba(232,247,255,.50),inset -3px 0 5px rgba(163,227,255,.14);}

}
/* HGL:END RAIN-ENTRY */
/* HG2:BEGIN RAIN-RAIL | portal chrome only */
@media screen and (not (forced-colors: active)) and (not (prefers-contrast: more)) and (not (prefers-reduced-transparency: reduce)) {
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu {--nav-ink:#253e59;--nav-strong:#143653;--nav-accent:#255a92;--nav-flat:#dcebf4;--nav-top:rgba(239,250,254,.97);--nav-core:rgba(207,229,241,.94);--nav-base:rgba(218,222,247,.96);--nav-ray:rgba(255,255,255,.78);--nav-rim:rgba(119,157,188,.56);--nav-depth:rgba(42,71,108,.27);--nav-hover:rgba(255,255,255,.58);--nav-selected:rgba(249,253,255,.77); --nav-glass-sheet:radial-gradient(ellipse 112% 35% at 4% -15%,transparent 68%,var(--nav-ray) 69%,transparent 71%),radial-gradient(ellipse 130% 55% at 133% 40%,transparent 67%,var(--nav-ray) 68.2%,transparent 69.4%),linear-gradient(157deg,var(--nav-top) 0%,var(--nav-core) 53%,var(--nav-base) 100%);
--nav-glass-edge:inset 0 1px 0 var(--nav-ray),inset 1px 0 1px var(--nav-ray),inset -1px 0 0 var(--nav-rim),0 4px 18px -10px var(--nav-depth);
 --ykt-rail-text:var(--nav-ink);background:var(--nav-glass-sheet),var(--nav-flat)!important;
 color:var(--nav-ink)!important;box-shadow:var(--nav-glass-edge);}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing[data-ykt-dashboard-theme=dark]>.left__menu {--nav-ink:#d8e9f6;--nav-strong:#f0f9ff;--nav-accent:#acd6ff;--nav-flat:#223246;--nav-top:rgba(32,57,73,.97);--nav-core:rgba(28,44,67,.96);--nav-base:rgba(40,42,68,.98);--nav-ray:rgba(204,239,255,.19);--nav-rim:rgba(118,170,198,.42);--nav-depth:rgba(3,12,23,.6);--nav-hover:rgba(163,214,236,.13);--nav-selected:rgba(151,211,246,.20);}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>.avatarContainer .ykt-dashboard-profile-name {color:var(--nav-strong)!important;}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li,#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li>span,#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.bottom>a {color:var(--nav-ink)!important;}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li:not(.ykt-dashboard-nav):hover,
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu .ykt-dashboard-native-entry:hover {background-color:var(--nav-hover)!important;}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu .ykt-dashboard-nav.active .ykt-dashboard-native-entry {background:linear-gradient(105deg,var(--nav-selected),var(--nav-hover))!important;
 color:var(--nav-strong)!important;box-shadow:inset 3px 0 0 var(--nav-accent),inset 0 1px 0 var(--nav-ray);}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu .ykt-dashboard-native-entry:focus-visible {outline-color:var(--nav-accent);}
/* Color the two native monochrome SVG menu symbols even when their <use> has a literal white fill. */
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li>svg.icon {color:var(--nav-ink)!important;filter:brightness(0) saturate(100%) invert(25%) sepia(23%) saturate(894%) hue-rotate(166deg) brightness(94%) contrast(91%);}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing[data-ykt-dashboard-theme=dark]>.left__menu>.top>ul>li>svg.icon {filter:brightness(0) invert(.9);}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.top>ul>li>i.iconfont,#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu>.bottom .downloadbtn {color:var(--nav-ink)!important;}
}
/* HG2:END RAIN-RAIL */
/* LG3:BEGIN MATERIAL */
@media screen and (not (forced-colors:active)) and (not (prefers-contrast:more)) and (not (prefers-reduced-transparency:reduce)) {
@supports (background:color-mix(in srgb,white 50%,transparent)){
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu{
  --lg3-spec:linear-gradient(transparent,transparent);
  background:var(--lg3-spec),linear-gradient(142deg,color-mix(in srgb,var(--nav-top) 88%,transparent),color-mix(in srgb,var(--nav-core) 82%,transparent) 54%,color-mix(in srgb,var(--nav-base) 88%,transparent))!important;
  -webkit-backdrop-filter:none!important;backdrop-filter:none!important;
  background-clip:padding-box!important;
}
@media (prefers-reduced-motion:no-preference){ @supports (backdrop-filter:url(#lg3-test)){
:is(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu):not(:has(dialog[open],[popover]:popover-open,.confirm-overlay,.deadline-reminder-overlay,.cx-progress-popover,.cx-tour-card,.cx-tour-backdrop,.cx-tour-spotlight,.progress-tooltip-portal,.course-ignore-onboarding,.settings-toast,[style*="position: fixed"],[style*="position:fixed"],[role="menu"])){backdrop-filter:url(#hikari-optics-rain-rail)!important;}
} }
}
}
/* LG3:END MATERIAL */
/* LG4:BEGIN SIDEBAR | static reference + clear Fresnel edge; no layout, hit testing or blur */
@media screen and (not (forced-colors:active)) and (not (prefers-contrast:more)) and (not (prefers-reduced-transparency:reduce)) {
@supports (background:color-mix(in srgb,white 50%,transparent)){
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu {
  --lg4-core:rgba(225,242,253,.79);--lg4-foot:rgba(210,222,248,.80);
  --lg4-sky:rgba(138,217,241,.42);--lg4-lilac:rgba(178,160,220,.29);
  --lg4-key:rgba(255,255,255,.92);--lg4-bright:rgba(202,249,255,.85);--lg4-shade:rgba(95,149,179,.38);
  --lg4-glint:rgba(247,254,255,.87);--lg4-band:rgba(102,182,207,.30);
  background:var(--lg3-spec,linear-gradient(transparent,transparent)),
    url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20240%20900%22%20preserveAspectRatio%3D%22none%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22a%22%20x1%3D%220%25%22%20y1%3D%220%25%22%20x2%3D%220%25%22%20y2%3D%22100%25%22%3E%3Cstop%20stop-color%3D%22%23a4efff%22%20stop-opacity%3D%22.08%22%2F%3E%3Cstop%20offset%3D%22.23%22%20stop-color%3D%22%23c9fbff%22%20stop-opacity%3D%22.68%22%2F%3E%3Cstop%20offset%3D%22.53%22%20stop-color%3D%22%23a3caed%22%20stop-opacity%3D%22.06%22%2F%3E%3Cstop%20offset%3D%22.79%22%20stop-color%3D%22%23bcb0ff%22%20stop-opacity%3D%22.54%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23eae9ff%22%20stop-opacity%3D%22.08%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22b%22%3E%3Cstop%20stop-color%3D%22%23acd9f6%22%20stop-opacity%3D%220%22%2F%3E%3Cstop%20offset%3D%22.68%22%20stop-color%3D%22%23b7daff%22%20stop-opacity%3D%22.10%22%2F%3E%3Cstop%20offset%3D%22.91%22%20stop-color%3D%22%23e5f8ff%22%20stop-opacity%3D%22.38%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23adc4ff%22%20stop-opacity%3D%22.06%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Cpath%20fill%3D%22url%28%23b%29%22%20d%3D%22M240%200H219C250%2084%20198%20120%20210%20185C225%20256%20242%20294%20238%20382C246%20283%20236%20235%20220%20184C211%20144%20240%2096%20240%2054Z%22%2F%3E%3Cpath%20fill%3D%22url%28%23a%29%22%20d%3D%22M237%200C247%2075%20207%20115%20212%20165C213%20198%20230%20229%20233%20256C231%20212%20214%20190%20215%20161C214%20117%20249%2074%20239%200Z%22%2F%3E%3Cpath%20fill%3D%22url%28%23a%29%22%20opacity%3D%22.45%22%20d%3D%22M0%20509C2%20568%2023%20621%2020%20670C18%20711%206%20745%200%20788C0%20740%2015%20700%2016%20666C19%20624%200%20570%200%20543Z%22%2F%3E%3Cpath%20fill%3D%22url%28%23b%29%22%20opacity%3D%22.48%22%20d%3D%22M240%20633C216%20692%20213%20730%20222%20783C230%20838%20239%20865%20233%20900H240C247%20843%20230%20804%20227%20769C222%20717%20230%20675%20240%20653Z%22%2F%3E%3C%2Fsvg%3E") center / 100% 100% no-repeat,
    radial-gradient(ellipse 11px 32% at 99% 22%,var(--lg4-glint),transparent 98%),
    radial-gradient(ellipse 8px 26% at 0% 76%,var(--lg4-bright),transparent 99%),
    linear-gradient(90deg,var(--lg4-key),var(--lg4-shade) 1px,var(--lg4-band) 3px,transparent 8px,transparent calc(100% - 12px),var(--lg4-band) calc(100% - 7px),var(--lg4-shade) calc(100% - 3px),var(--lg4-bright) calc(100% - 1px),var(--lg4-key)),
    radial-gradient(ellipse 98% 38% at 0% 6%,var(--lg4-sky),transparent 95%),
    radial-gradient(ellipse 80% 36% at 102% 84%,var(--lg4-lilac),transparent 94%),
    linear-gradient(158deg,var(--lg4-core),var(--lg4-foot))!important;
  box-shadow:inset 0 1px 0 var(--lg4-key),inset 0 -1px 0 var(--lg4-shade),inset 0 -3px 6px -4px var(--lg4-bright)!important;
}
#app.ykt-dashboard-portal-v1.ykt-dashboard-showing[data-ykt-dashboard-theme=dark]>.left__menu {
  --lg4-core:rgba(32,54,74,.61);--lg4-foot:rgba(37,41,65,.71);
  --lg4-sky:rgba(83,170,185,.25);--lg4-lilac:rgba(132,116,194,.21);
  --lg4-key:rgba(221,250,255,.65);--lg4-bright:rgba(164,230,253,.72);--lg4-shade:rgba(68,112,139,.48);
  --lg4-glint:rgba(191,244,255,.74);--lg4-band:rgba(111,170,201,.23);
}

}
}
/* LG4:END SIDEBAR */
/* LG5:BEGIN GUTTER */
@media screen and (not (forced-colors:active)) and (not (prefers-contrast:more)) and (not (prefers-reduced-transparency:reduce)) {
@supports selector(html:has(body)) {
html:has(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu) {
  --lg5-floor:#eaf3f9;--lg5-upper:rgba(80,186,214,.28);--lg5-violet:rgba(155,141,225,.24);
  background-color:var(--lg5-floor)!important;
  background-image:radial-gradient(ellipse 60% 38% at 8% 0%,var(--lg5-upper),transparent 95%),
    radial-gradient(ellipse 67% 49% at 96% 7%,var(--lg5-violet),transparent 91%),
    radial-gradient(ellipse 49% 47% at 59% 106%,var(--lg5-upper),transparent 96%)!important;
  background-position:center top!important;background-size:100vw 100vh!important;background-repeat:no-repeat!important;
}
html:has(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing[data-ykt-dashboard-theme=dark]>.left__menu) {--lg5-floor:#111b2a;--lg5-upper:rgba(44,139,159,.36);--lg5-violet:rgba(106,94,169,.27);}
html:has(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu) body,
html:has(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu) body :where(div,section,main):has(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu),
html:has(#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu) #app.ykt-dashboard-portal-v1.ykt-dashboard-showing {
  background:transparent!important;box-shadow:none!important;
}
}
}
/* LG5:END GUTTER */
    `;
    (document.head || document.documentElement).appendChild(pageStyle);
    root.innerHTML = `
      <style>
        :host{all:initial;--bg:#f4f6fa;--surface:#fff;--surface-2:#f8f9fc;--text:#273247;--muted:#8994a8;--border:#e7ebf3;--accent:#6575d6;--accent-soft:#eef0fc;--green:#358568;--amber:#b78132;--red:#c66b75;--shadow:0 4px 22px #283a6105;display:block;width:100%;height:100%;font:13px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;color:var(--text);color-scheme:light}
        :host([data-theme=dark]){--bg:#111522;--surface:#1a2030;--surface-2:#20283a;--text:#e4e9f5;--muted:#91a0b9;--border:#2d374d;--accent:#a6b1ff;--accent-soft:#2c3655;--green:#85c7a9;--amber:#e3ba77;--red:#ed9da6;--shadow:none;color-scheme:dark}
        *,*::before,*::after{box-sizing:border-box}[hidden]{display:none!important}button,input,select,textarea{font:inherit}button,a,input,select,textarea{-webkit-tap-highlight-color:transparent}button{cursor:pointer;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text);padding:6px 10px}button:hover{background:var(--accent-soft);border-color:var(--accent)}button:disabled{cursor:not-allowed;opacity:.48}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid var(--accent);outline-offset:2px}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}input,select,textarea{border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text);padding:7px 9px}input[type=checkbox]{accent-color:var(--accent);width:15px;height:15px;padding:0;flex:none}select{max-width:100%}.shell{min-height:100%;background:var(--bg);padding:18px 24px 26px;transition:background .16s,color .16s}.command{height:54px;display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--border);margin-bottom:18px}.brand{display:flex;align-items:center;gap:9px;white-space:nowrap;font-weight:700;font-size:16px}.brand-mark{width:29px;height:29px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent);border-radius:8px}.version{font-size:10px;font-weight:500;color:var(--muted);border:1px solid var(--border);border-radius:5px;padding:1px 5px}.search-wrap{position:relative;margin-left:auto;min-width:140px;max-width:330px;flex:1}.search-wrap input{width:100%;padding:7px 58px 7px 11px;background:var(--surface)}kbd{position:absolute;right:8px;top:8px;font:10px/1.4 inherit;color:var(--muted);border:1px solid var(--border);border-radius:4px;padding:0 4px;pointer-events:none}.command-actions{display:flex;gap:6px;align-items:center}.command-actions select{width:84px;font-size:11px;padding:6px}.primary{background:var(--accent);border-color:var(--accent);color:var(--surface)}.primary:hover{background:var(--accent);filter:brightness(.95);color:var(--surface)}.intro{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:15px}.intro h1{font-size:19px;line-height:1.4;margin:0 0 3px}.subtle{font-size:11px;color:var(--muted)}.intro-side{text-align:right;max-width:48%}.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}.kpi{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:13px 15px;box-shadow:var(--shadow)}.kpi-label{font-size:11px;color:var(--muted);margin-bottom:4px}.kpi-value{font-size:24px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums}.kpi-value.partial{font-size:18px}.kpi-icon{font-size:21px;color:var(--accent);opacity:.72}.workspace{display:grid;grid-template-columns:minmax(0,1.85fr) minmax(270px,1fr);gap:16px;align-items:start}.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow:hidden;box-shadow:var(--shadow);min-width:0}.panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:14px 17px;border-bottom:1px solid var(--border)}.panel-title{font-size:14px;line-height:1.4;font-weight:700;margin:0}.panel-title .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);margin-right:8px}.panel-note{font-size:10px;color:var(--muted);margin-top:3px}.icon-button{font-size:17px;line-height:1;padding:5px 7px;border-color:transparent;color:var(--muted)}.tabs{display:flex;gap:3px;align-items:center;padding:10px 14px 0;border-bottom:1px solid var(--border)}.tab{display:flex;align-items:center;gap:7px;border:0;border-bottom:2px solid transparent;border-radius:0;padding:9px 11px;background:transparent;color:var(--muted);font-weight:600;white-space:nowrap}.tab.active{color:var(--accent);border-bottom-color:var(--accent)}.count{font-size:10px;line-height:1.5;border-radius:5px;padding:0 5px;background:var(--surface-2);color:var(--muted)}.filters{display:flex;flex-wrap:wrap;gap:7px;padding:12px 16px 7px}.filters select{font-size:11px;max-width:54%}.types{display:flex;gap:6px;flex-wrap:wrap;padding:0 16px 11px}.chip{font-size:10px;padding:3px 8px;border-radius:15px;color:var(--muted);background:var(--surface-2)}.chip.active{background:var(--accent-soft);border-color:var(--accent);color:var(--accent)}.bulkbar{display:flex;align-items:center;gap:9px;padding:8px 17px;background:var(--surface-2);border-top:1px solid var(--border);border-bottom:1px solid var(--border);font-size:11px;color:var(--muted)}.bulkbar label{display:flex;align-items:center;gap:6px}.bulkbar button{font-size:11px;padding:4px 8px;margin-left:auto}.task-list{height:486px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--border) transparent}.task{display:flex;align-items:center;gap:10px;padding:13px 17px;border-bottom:1px solid var(--border);min-height:82px}.task:last-child{border-bottom:0}.task-main{min-width:0;flex:1}.task-title{font-size:13px;font-weight:600;line-height:1.5;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.task-title a{color:var(--text)}.task-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:5px;min-width:0}.course-name{font-size:10px;color:var(--muted);max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.badge{display:inline-block;font-size:10px;line-height:1.6;border-radius:4px;padding:0 5px;background:var(--surface-2);color:var(--muted);white-space:nowrap}.badge.pending{color:var(--amber)}.badge.done{color:var(--green)}.badge.unknown,.badge.stale{color:var(--red)}.task-due{width:118px;flex:none;text-align:right;font-size:10px;color:var(--muted);font-variant-numeric:tabular-nums}.countdown{display:block;font-size:11px;color:var(--accent);white-space:nowrap}.countdown.expired{color:var(--red)}.task-actions{display:flex;gap:5px;align-items:center;flex:none}.task-actions a,.task-actions button{font-size:10px;border-radius:5px;padding:4px 6px}.task-actions .ignore{color:var(--red);border-color:transparent;background:transparent}.load-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 17px;border-top:1px solid var(--border);font-size:10px;color:var(--muted)}.load-row button{font-size:11px;padding:4px 10px}.side{display:grid;gap:16px}.focus-list{max-height:330px;overflow:auto}.focus-item{padding:12px 16px;border-bottom:1px solid var(--border)}.focus-item:last-child{border:0}.focus-title{font-size:12px;font-weight:600;line-height:1.5}.focus-meta{display:flex;justify-content:space-between;gap:8px;margin-top:6px;font-size:10px;color:var(--muted)}.focus-meta .countdown{font-size:10px;color:var(--red)}.progress-list{max-height:340px;overflow:auto;scrollbar-width:thin}.progress-row{padding:12px 16px;border-bottom:1px solid var(--border)}.progress-row:last-child{border:0}.progress-top{display:flex;align-items:center;justify-content:space-between;gap:9px}.progress-title{color:var(--text);font-size:12px;font-weight:600;overflow-wrap:anywhere}.percent{font-size:16px;color:var(--accent);font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}.meter{display:block;width:100%;height:5px;background:var(--border);border:0;border-radius:5px;margin:7px 0;overflow:hidden}.meter::-webkit-progress-bar{background:var(--border)}.meter::-webkit-progress-value{background:var(--accent);border-radius:5px}.meter::-moz-progress-bar{background:var(--accent);border-radius:5px}.progress-meta{display:flex;justify-content:space-between;align-items:center;gap:6px;color:var(--muted);font-size:10px}.progress-state{margin:6px 0;font-size:11px;color:var(--muted)}.progress-state.error{color:var(--red)}.empty{min-height:145px;padding:26px 18px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;text-align:center;color:var(--muted);font-size:12px}.empty-mark{font-size:23px;color:var(--border)}.notice{font-size:11px;line-height:1.7;padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--amber);margin:0 0 12px}.notice.error{color:var(--red)}.notice summary{cursor:pointer}.notice ul{margin:5px 0 0;padding-left:18px}.notice button{float:right;padding:0 5px;margin-left:8px;font-size:12px}.footnote{font-size:10px;color:var(--muted);margin-top:13px}.warning{color:var(--red)}
        dialog{width:min(850px,calc(100vw - 34px));max-height:min(720px,calc(100vh - 46px));padding:0;border:1px solid var(--border);border-radius:13px;background:var(--surface);color:var(--text);box-shadow:0 20px 100px #0005}dialog::backdrop{background:#10152499}.dialog-head{display:flex;justify-content:space-between;align-items:center;padding:15px 19px;border-bottom:1px solid var(--border)}.dialog-head h2{font-size:16px;margin:0}.dialog-layout{display:grid;grid-template-columns:145px minmax(0,1fr);min-height:340px;max-height:580px}.settings-nav{padding:13px 9px;border-right:1px solid var(--border);background:var(--surface-2);display:flex;flex-direction:column;gap:5px}.settings-nav button{text-align:left;border-color:transparent;background:transparent;font-size:12px;padding:9px}.settings-nav button.active{background:var(--accent-soft);color:var(--accent)}.settings-body{padding:20px 22px;overflow:auto}.settings-body h3{font-size:14px;margin:0 0 9px}.settings-body p{font-size:11px;color:var(--muted);margin:0 0 15px}.setting-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--border);font-size:12px}.setting-row small{display:block;font-size:10px;color:var(--muted);margin-top:4px}.setting-row input{flex:none}.settings-body select{min-width:125px}.course-setting{display:flex;align-items:center;gap:9px;padding:10px 0;border-bottom:1px solid var(--border);font-size:12px}.course-setting span{min-width:0;overflow-wrap:anywhere}.course-setting small{font-size:10px;color:var(--muted)}.ignored-tools{display:flex;gap:7px;align-items:center;margin-bottom:10px;font-size:11px;color:var(--muted)}.ignored-tools button{margin-left:auto;font-size:11px}.ignored-row{display:flex;align-items:center;gap:9px;padding:10px 0;border-bottom:1px solid var(--border);font-size:11px}.ignored-row .ignored-label{flex:1;min-width:0;overflow-wrap:anywhere}.ignored-row button{font-size:10px;padding:4px 7px}.ignored-note{font-size:10px;color:var(--muted);margin-top:3px}.config-actions{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:12px}.config-actions button{font-size:11px}.import-text{display:block;width:100%;height:150px;resize:vertical;font:11px/1.6 monospace;margin:10px 0}.import-summary{font-size:11px;color:var(--muted);min-height:23px}.dialog-error{font-size:11px;color:var(--red);margin-top:10px}.loading-dot{display:inline-block;width:15px;height:15px;border:2px solid var(--border);border-top-color:var(--accent);border-radius:50%;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
        @media(min-width:1600px){.shell{padding:20px 34px 30px}.task-list{height:550px}.task-due{width:135px}.task-title{font-size:14px}.focus-list{max-height:360px}.progress-list{max-height:380px}}
        @media(max-width:1150px){.shell{padding:13px 16px 22px}.command{gap:8px}.brand{font-size:14px}.command .version{display:none}.command-actions button{font-size:11px;padding:6px 8px}.command-actions select{width:70px}.workspace{grid-template-columns:minmax(0,1.75fr) minmax(235px,1fr);gap:12px}.task{gap:7px;padding:12px}.task-due{width:102px}.task-actions{flex-direction:column;gap:2px}.task-title{font-size:12px}.course-name{max-width:180px}.kpi{padding:12px}.kpi-value{font-size:21px}}
        @media(max-width:1000px){.workspace{grid-template-columns:minmax(0,1fr)}.side{grid-template-columns:1fr 1fr;gap:12px}.task-list{height:420px}.search-wrap{max-width:none}.brand .brand-name{display:none}.intro-side{max-width:55%}.focus-list,.progress-list{max-height:280px}}
        @media(max-width:620px){.shell{padding:10px}.command{height:auto;min-height:54px;flex-wrap:wrap;padding-bottom:9px;gap:7px}.brand .brand-name{display:inline;font-size:13px}.search-wrap{order:3;flex-basis:100%;max-width:none}.command-actions{margin-left:auto}.command-actions select{width:67px}.command-actions #ignored-toggle{font-size:0;padding:7px}.command-actions #ignored-toggle::after{content:'已忽略';font-size:10px}.intro{align-items:flex-start;flex-direction:column}.intro h1{font-size:17px}.intro-side{text-align:left;max-width:100%}.kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.kpi{padding:11px}.kpi-value{font-size:22px}.side{grid-template-columns:1fr}.tabs{padding:7px 7px 0;gap:0}.tab{font-size:11px;padding:9px 7px;gap:4px}.filters{padding:10px 12px 7px}.types{padding:0 12px 10px}.task{align-items:flex-start;flex-wrap:wrap;padding:12px;gap:8px}.task>input{margin:4px 0 0;width:15px;height:15px;flex:0 0 15px}.task-main{width:calc(100% - 28px);flex-basis:calc(100% - 28px)}.task-due{width:auto;text-align:left;margin-left:24px;flex:1}.task-actions{flex-direction:row}.task-list{height:430px}.task-title{font-size:12px}.bulkbar{padding:8px 12px;flex-wrap:wrap}.bulkbar .hint{display:none}.dialog-layout{grid-template-columns:1fr;max-height:calc(100vh - 125px)}.settings-nav{flex-direction:row;overflow:auto;border-right:0;border-bottom:1px solid var(--border);padding:7px;gap:3px}.settings-nav button{white-space:nowrap;padding:7px;font-size:11px}.settings-body{padding:16px}.dialog-layout{min-height:280px}.dialog-head{padding:12px 15px}}
        @media(prefers-reduced-motion:reduce){.shell{transition:none}.loading-dot{animation:none}}
/* HGL:BEGIN RAIN | 2026-12-25 | presentation only */
@media screen and (not (forced-colors: active)) and (not (prefers-contrast: more)) and (not (prefers-reduced-transparency: reduce)) {

:host {--hgl-edge: rgba(137,171,194,.54);
--hgl-peak: rgba(255,255,255,.98);
--hgl-side: rgba(163,206,228,.62);
--hgl-tint: rgba(200,192,242,.34);
--hgl-i: rgba(255,255,255,.88);
--hgl-m: rgba(248,253,255,.65);
--hgl-o: rgba(230,244,254,.77);
--hgl-spark: rgba(255,255,255,.50);
--hgl-depth: rgba(36,70,105,.12);
--hgl-floor: #eaf3f9;
--hgl-pool-a: rgba(80,186,214,.28);
--hgl-pool-b: rgba(155,141,225,.24);
--hgl-arc: rgba(255,255,255,.58);
--hgl-cove: rgba(59,159,182,.09);
--hgl-caustic: url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20420%20110%22%20preserveAspectRatio%3D%22none%22%3E%3Cdefs%3E%3Cfilter%20id%3D%22bend%22%20x%3D%22-6%25%22%20y%3D%22-20%25%22%20width%3D%22112%25%22%20height%3D%22140%25%22%20color-interpolation-filters%3D%22sRGB%22%3E%3CfeTurbulence%20type%3D%22fractalNoise%22%20baseFrequency%3D%22.009%20.024%22%20numOctaves%3D%221%22%20seed%3D%225%22%20result%3D%22ripples%22%2F%3E%3CfeDisplacementMap%20in%3D%22SourceGraphic%22%20in2%3D%22ripples%22%20scale%3D%224%22%20xChannelSelector%3D%22R%22%20yChannelSelector%3D%22G%22%2F%3E%3C%2Ffilter%3E%3ClinearGradient%20id%3D%22ray%22%20x2%3D%221%22%20y2%3D%220%22%3E%3Cstop%20stop-color%3D%22%23d8fbff%22%20stop-opacity%3D%220%22%2F%3E%3Cstop%20offset%3D%22.27%22%20stop-color%3D%22%23ffffff%22%20stop-opacity%3D%22.81%22%2F%3E%3Cstop%20offset%3D%22.63%22%20stop-color%3D%22%23a3e5fa%22%20stop-opacity%3D%22.36%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23ffffff%22%20stop-opacity%3D%220%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Cg%20fill%3D%22none%22%20filter%3D%22url(%23bend)%22%20stroke%3D%22url(%23ray)%22%20stroke-linecap%3D%22round%22%3E%3Cpath%20d%3D%22M-9%2014%20Q28%203%2075%204%20T181%201%22%20stroke-width%3D%222.2%22%2F%3E%3Cpath%20d%3D%22M260%20110%20C304%20106%20342%20107%20374%2096%20S407%2086%20428%2084%22%20stroke-width%3D%221.8%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E") no-repeat center / 100% 100%;
--hgl-scene: radial-gradient(ellipse 80% 86% at 2% -37%,transparent 77%,var(--hgl-arc) 77.3%,transparent 77.8%),
  radial-gradient(ellipse 66% 45% at 108% 1%,transparent 63%,var(--hgl-arc) 63.5%,var(--hgl-cove) 64.4%,transparent 66%),
  radial-gradient(ellipse 59% 38% at 8% 0%,var(--hgl-pool-a),transparent 95%),
  radial-gradient(ellipse 67% 49% at 96% 7%,var(--hgl-pool-b),transparent 91%),
  radial-gradient(ellipse 49% 47% at 59% 106%,var(--hgl-pool-a),transparent 96%);
--hgl-lens: radial-gradient(ellipse 78% 165% at 101% 160%,transparent 49%,var(--hgl-tint) 51%,transparent 54%),
  radial-gradient(ellipse 103% 174% at 9% -131%,transparent 74%,var(--hgl-spark) 75.4%,transparent 78%),
  linear-gradient(149deg,var(--hgl-i),var(--hgl-m) 53%,var(--hgl-o));
--hgl-pane: linear-gradient(140deg,var(--hgl-i),var(--hgl-m) 49%,var(--hgl-o));
--hgl-rim: inset 0 1px 0 var(--hgl-peak), inset 1px 0 0 var(--hgl-spark), inset 0 -2px 2px var(--hgl-side), inset -2px 0 3px var(--hgl-tint), 0 2px 4px var(--hgl-depth), 0 9px 24px -11px var(--hgl-depth);
  --muted:#53647c;--accent:#465eaa;}
:host([data-theme=dark]) {--hgl-edge: rgba(147,192,218,.38);
--hgl-peak: rgba(207,239,252,.50);
--hgl-side: rgba(96,183,204,.28);
--hgl-tint: rgba(154,139,218,.19);
--hgl-i: rgba(43,62,82,.89);
--hgl-m: rgba(24,36,54,.78);
--hgl-o: rgba(29,45,66,.89);
--hgl-spark: rgba(179,221,254,.12);
--hgl-depth: rgba(4,12,23,.40);
--hgl-floor: #111b2a;
--hgl-pool-a: rgba(44,139,159,.36);
--hgl-pool-b: rgba(106,94,169,.27);
--hgl-arc: rgba(193,226,251,.16);
--hgl-cove: rgba(62,168,180,.11);
  --muted:#b2c4da;--accent:#b2c4ff;}
.shell {background-color:var(--hgl-floor);background-image:var(--hgl-scene);}
.card, .kpi, .command, dialog#settings {
  border-color:var(--hgl-edge);
  background-color:var(--surface);background:var(--hgl-pane);
  box-shadow:var(--hgl-rim);}
.kpi, .command {background:var(--hgl-caustic),var(--hgl-lens);}
.card, dialog#settings {border-radius:17px;}
.kpi, .command {border-radius:13px;}
.command {box-shadow:inset 0 1px 0 var(--hgl-peak),inset 0 -1px 0 var(--hgl-side),0 5px 18px -12px var(--hgl-depth);}
.brand-mark {background-image:linear-gradient(145deg,var(--hgl-peak),transparent 57%);box-shadow:inset 0 1px 0 var(--hgl-peak),inset 0 -1px 2px var(--hgl-side);}
.panel-head, .dialog-head {background:linear-gradient(108deg,var(--hgl-spark),transparent 54%,var(--hgl-tint));}
.search-wrap input, .command-actions :is(select,button:not(.primary)):not(:hover) {
  background:var(--hgl-pane);box-shadow:inset 0 1px 1px var(--hgl-peak),0 1px 2px var(--hgl-depth);}
#settings {background-color:color-mix(in srgb,var(--surface) 52%,transparent);}
#settings::backdrop {background-color:rgba(14,27,45,.55);}
@supports ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))) {
  .kpi, dialog#settings {-webkit-backdrop-filter:saturate(126%) blur(3px);backdrop-filter:saturate(126%) blur(3px);}
}

}
/* HGL:END RAIN */
/* HG2:BEGIN RAIN-BRAND | retain native rain glyph */
.command {padding-inline:clamp(10px,1.1vw,17px);}
.brand .brand-mark {box-sizing:border-box;flex:0 0 32px;min-width:32px;width:32px;height:32px;
 display:inline-grid;place-items:center;padding:0;font:700 16px/1 "Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;letter-spacing:0;text-indent:0;text-align:center;}
@media screen and (not (forced-colors: active)) and (not (prefers-contrast: more)) and (not (prefers-reduced-transparency: reduce)) {
.brand .brand-mark {color:#205077;border:1px solid #a2c2da;border-radius:10px;
 background:linear-gradient(145deg,#f7fdff 3%,#d9f0f9 42%,#c8d7f1 100%);
 box-shadow:inset 0 1px 0 #fff,inset 0 -1px 1px #a9c4d9,0 1px 3px #35587722;}
:host([data-theme=dark]) .brand .brand-mark {color:#e5f6ff;border-color:#6d8ca9;
 background:linear-gradient(150deg,#3c6379,#294459 48%,#36435f);box-shadow:inset 0 1px 0 #8fb5c766,inset 0 -1px 1px #183449;}
}
@media (max-width:620px) {.command{padding-inline:9px;}.brand .brand-mark{flex-basis:29px;min-width:29px;width:29px;height:29px;}}
/* HG2:END RAIN-BRAND */
/* LG3:BEGIN MATERIAL */
@media screen and (not (forced-colors:active)) and (not (prefers-contrast:more)) and (not (prefers-reduced-transparency:reduce)) {
@supports (background:color-mix(in srgb,white 50%,transparent)){
.card,.kpi,.command,dialog#settings{
  --lg3-spec:linear-gradient(transparent,transparent);
  background:var(--lg3-spec),linear-gradient(142deg,color-mix(in srgb,var(--hgl-i) 83%,transparent),color-mix(in srgb,var(--hgl-m) 76%,transparent) 54%,color-mix(in srgb,var(--hgl-o) 86%,transparent))!important;
  -webkit-backdrop-filter:none!important;backdrop-filter:none!important;
  background-clip:padding-box!important;
}
@media (prefers-reduced-motion:no-preference){ @supports (backdrop-filter:url(#lg3-test)){
:is(.card,.kpi,.command,dialog#settings):not(:has(dialog[open],[popover]:popover-open,.confirm-overlay,.deadline-reminder-overlay,.cx-progress-popover,.cx-tour-card,.cx-tour-backdrop,.cx-tour-spotlight,.progress-tooltip-portal,.course-ignore-onboarding,.settings-toast,[style*="position: fixed"],[style*="position:fixed"],[role="menu"])){backdrop-filter:url(#hikari-optics-rain)!important;}
} }
}
}
/* LG3:END MATERIAL */
/* Optical studio: the controls never overlay task links. */
@media(prefers-reduced-motion:no-preference){:host{transition:--ykt-pr-lens .26s ease-out,--ykt-pr-glint .26s ease-out,--ykt-pr-low .26s ease-out,--ykt-pr-soft .26s ease-out}.prism-pills button{transition:border-color .18s,color .18s,background-color .18s}}
:host{--ykt-pr-ink:#365d84;--ykt-pr-ink-dark:#b4d9ff;--ykt-pr-lens:#8dbfe8;--ykt-pr-glint:#e6f5ff;--ykt-pr-low:#526faf;--ykt-pr-soft:#c4d7ed}
:host([data-prism-palette=mint]){--ykt-pr-ink:#17695a;--ykt-pr-ink-dark:#99e4d1}
:host([data-prism-palette=dusk]){--ykt-pr-ink:#704099;--ykt-pr-ink-dark:#dbbaff}
@media screen and (not (forced-colors:active)) and (not (prefers-contrast:more)){
 :host([data-prism-palette]){--accent:var(--ykt-pr-ink);--accent-soft:color-mix(in oklab,var(--ykt-pr-soft) 38%,white);--hgl-pool-a:color-mix(in oklab,var(--ykt-pr-lens) 38%,transparent);--hgl-pool-b:color-mix(in oklab,var(--ykt-pr-low) 20%,transparent);--hgl-tint:color-mix(in oklab,var(--ykt-pr-low) 20%,transparent)}
 :host([data-theme=dark][data-prism-palette]){--accent:var(--ykt-pr-ink-dark);--accent-soft:color-mix(in oklab,var(--ykt-pr-low) 34%,#121e2b)}
}
.prism{margin:0 0 14px;border:1px solid var(--border);border-radius:15px;background:var(--surface);color:var(--text);overflow:hidden}
.prism summary{min-height:43px;display:flex;align-items:center;gap:10px;cursor:pointer;padding:7px 15px;list-style:none;user-select:none}.prism summary::-webkit-details-marker{display:none}.prism summary:focus-visible{outline:2px solid var(--accent);outline-offset:-3px;border-radius:14px}.prism summary strong{font-size:13px;letter-spacing:.03em}.prism summary small{color:var(--muted);font-variant-numeric:tabular-nums}.prism-caret{margin-left:auto;font-size:19px;line-height:1;transition:transform .2s}.prism[open] .prism-caret{transform:rotate(180deg)}
.prism-glyph{position:relative;width:24px;height:24px;transform:rotate(-20deg)}.prism-glyph i{position:absolute;inset:6px 2px;border-radius:3px;border:1px solid var(--accent);background:linear-gradient(130deg,var(--ykt-pr-glint),var(--ykt-pr-lens));transform:skewY(-12deg)}.prism-glyph i:first-child{translate:-2px 4px}.prism-glyph i:last-child{translate:2px -4px}
.prism-body{border-top:1px solid var(--border);display:grid;grid-template-columns:minmax(0,1fr) minmax(270px,.96fr);gap:clamp(14px,2.8vw,38px);padding:14px}.prism-tools{min-width:0;display:grid;align-content:center;gap:8px}
.prism-frame{position:relative;isolation:isolate;min-height:210px;overflow:hidden;border-radius:12px;display:grid;place-items:center;background:radial-gradient(ellipse at 18% 13%,color-mix(in srgb,var(--ykt-pr-lens) 39%,transparent),transparent 62%),radial-gradient(ellipse at 95% 105%,color-mix(in srgb,var(--ykt-pr-low) 42%,transparent),transparent 63%),#121b2c;color:#edf6ff}
.prism-frame:after{position:absolute;content:"";inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px #ffffff28;pointer-events:none}.prism-edition,.prism-legend{z-index:1;position:absolute;left:13px;pointer-events:none;font:600 9px/1.1 "Segoe UI",sans-serif;letter-spacing:.15em}.prism-edition{top:12px}.prism-edition b{padding:0 4px;color:#a7bbcc}.prism-legend{bottom:10px;font:500 12px/1.3 "Segoe UI",sans-serif;letter-spacing:.04em}.prism-legend em{font:10px sans-serif;color:#c4d3e0}
.prism-viewport{width:100%;height:178px;display:grid;place-items:center;perspective:620px;pointer-events:none}.prism-turn,.prism-axis{width:0;height:0;position:relative;transform-style:preserve-3d}.prism-axis{transform:rotateX(-11deg) rotateZ(-8deg)}.prism-pane{position:absolute;width:25px;height:39px;left:-12.5px;top:-19.5px;border:1px solid #e8feffb5;border-radius:39% 52% 27% 48% / 20% 46% 23% 62%;background:linear-gradient(116deg,#fffc 0%,color-mix(in srgb,var(--ykt-pr-glint) 62%,transparent) 14%,color-mix(in srgb,var(--ykt-pr-lens) 48%,transparent) 45%,color-mix(in srgb,var(--ykt-pr-low) 40%,transparent) 72%,#eefaffac);box-shadow:inset 1px 1px 2px #fffb,inset -2px -1px 2px #c2efff88;transition:transform .5s var(--ykt-pr-ease,cubic-bezier(.2,.8,.2,1))}@media (prefers-reduced-transparency:reduce){.prism .prism-pane{background:var(--ykt-pr-soft);border:1px solid var(--accent);box-shadow:none}.prism .prism-frame{background:var(--surface-2);color:var(--text)}.prism .prism-legend em{color:var(--text)}}
.prism-pane:after{content:"";position:absolute;inset:3px;border-top:1px solid #ffffffe0;border-radius:inherit}
.prism-tools fieldset{padding:0;border:0;min-width:0;margin:0;display:flex;gap:8px;align-items:center}.prism-tools legend,.prism-slider{font:600 11px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;color:var(--text)}.prism-tools legend{float:left;min-width:48px}.prism-pills{display:flex;flex-wrap:wrap;gap:4px}.prism-pills button,.prism-foot button{border:1px solid var(--border);border-radius:99px;background:var(--surface-2);color:var(--text);min-height:30px;padding:4px 10px;font-size:11px;display:inline-flex;gap:5px;align-items:center}.prism-pills button[aria-pressed=true]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent);font-weight:700}.prism-pills i{width:9px;height:9px;border-radius:50%;background:#638fc6;border:1px solid #0002}.prism-pills [data-prism-palette=mint] i{background:#55ad96}.prism-pills [data-prism-palette=dusk] i{background:#ad83c9}.prism-slider{display:grid;grid-template-columns:48px minmax(72px,1fr) 42px;align-items:center;gap:6px}.prism-slider input{width:100%;min-width:0;min-height:27px;accent-color:var(--accent);padding:0;border:none;background:transparent;cursor:pointer;touch-action:pan-y}.prism-slider output{text-align:right;font-variant-numeric:tabular-nums;color:var(--muted)}.prism-foot{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:var(--muted)}
@media (max-width:780px){.prism-body{grid-template-columns:minmax(0,1fr)}.prism-frame{min-height:165px}.prism-viewport{height:150px;transform:scale(.84)}.prism summary{padding:7px 11px}.prism-tools fieldset{align-items:flex-start}}
@media (pointer:coarse){.prism-pills button,.prism-foot button{min-height:38px}.prism-slider input{min-height:36px}}
@media (prefers-reduced-motion:reduce){.prism-pane,.prism-caret{transition:none}}
@media (forced-colors:active){.prism-pane{background:Canvas;border-color:CanvasText}.prism-pills button[aria-pressed=true]{outline:2px solid Highlight}.prism-frame{color:CanvasText;border:1px solid CanvasText}.prism-legend em{color:CanvasText}}
      </style>
      <main class="shell" aria-label="雨课堂学习仪表盘">
        <header class="command"><div class="brand"><span class="brand-mark" aria-hidden="true">雨</span><span class="brand-name">学习仪表盘</span><span id="version" class="version">v2.1.0</span></div><div class="search-wrap"><input id="search" type="search" placeholder="搜索任务或课程" aria-label="搜索任务或课程"><kbd>Ctrl K</kbd></div><div class="command-actions"><select id="theme-select" aria-label="选择主题"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select><button id="ignored-toggle" title="管理已忽略任务">已忽略</button><button id="refresh" class="primary" data-refresh="all">刷新</button><button id="settings-toggle" aria-haspopup="dialog" aria-controls="settings">设置</button></div></header>
        <section class="intro"><div><h1 id="greeting">学习工作台</h1><div id="school" class="subtle">雨课堂 · 当前我听的课</div></div><div class="intro-side"><div id="today" class="subtle"></div><div id="updated" class="subtle"></div></div></section>
        <details id="prism" class="prism">
  <summary><span class="prism-glyph" aria-hidden="true"><i></i><i></i><i></i></span><strong>光谱调色台</strong><small id="prism-line">冰川 · 花瓣</small><span class="prism-caret" aria-hidden="true">⌄</span></summary>
  <div class="prism-body">
    <div class="prism-frame" aria-hidden="true"><span class="prism-edition">OPTICAL STUDIES <b>/</b> 01</span><div class="prism-viewport"><div class="prism-turn" id="prism-turn"><div class="prism-axis" id="prism-panes"></div></div></div><span class="prism-legend">18 <em>片玻璃</em></span></div>
    <div class="prism-tools">
      <fieldset><legend>主题色</legend><div class="prism-pills"><button type="button" data-prism-palette="glacier"><i aria-hidden="true"></i>冰川</button><button type="button" data-prism-palette="mint"><i aria-hidden="true"></i>薄荷</button><button type="button" data-prism-palette="dusk"><i aria-hidden="true"></i>暮紫</button></div></fieldset>
      <fieldset><legend>玻璃形态</legend><div class="prism-pills"><button type="button" data-prism-pose="petal">花瓣</button><button type="button" data-prism-pose="helix">螺旋</button><button type="button" data-prism-pose="star">星环</button></div></fieldset>
      <label class="prism-slider">间距 <input id="prism-spread" type="range" min="65" max="140" step="1" value="100" aria-label="玻璃间距"><output for="prism-spread" id="prism-spread-val">100%</output></label>
      <label class="prism-slider">转速 <input id="prism-speed" type="range" min="0" max="200" step="5" value="65" aria-label="旋转速度"><output for="prism-speed" id="prism-speed-val">0.65×</output></label>
      <div class="prism-foot"><span>转速设为 0 即暂停</span><button type="button" id="prism-mode">切换深色</button></div>
    </div>
  </div>
</details>
        <section class="kpis" aria-label="当前任务统计"><div class="kpi"><div><div class="kpi-label">可见任务</div><div id="kpi-tasks" class="kpi-value">读取中</div></div><span class="kpi-icon" aria-hidden="true">▤</span></div><div class="kpi"><div><div class="kpi-label">作业与课件</div><div id="kpi-homework" class="kpi-value">读取中</div></div><span class="kpi-icon" aria-hidden="true">✎</span></div><div class="kpi"><div><div class="kpi-label">已发布考试</div><div id="kpi-exams" class="kpi-value">读取中</div></div><span class="kpi-icon" aria-hidden="true">▣</span></div><div class="kpi"><div><div class="kpi-label">24 小时内截止</div><div id="kpi-urgent" class="kpi-value">读取中</div></div><span class="kpi-icon" aria-hidden="true">◷</span></div></section>
        <div id="notices" aria-live="polite"></div><div id="coverage" class="subtle" style="margin:0 0 11px"></div>
        <div class="workspace"><section id="section-todo" class="card workbench"><div class="panel-head"><div><h2 class="panel-title"><span class="dot"></span>任务工作台</h2><div id="tasks-updated" class="panel-note">待办与课程任务已合并 · 重复任务只显示一次</div></div><button class="icon-button" data-refresh="tasks" aria-label="刷新任务" title="只刷新任务">↻</button></div><div class="tabs" role="tablist" aria-label="任务类别"><button class="tab active" data-tab="all" role="tab" aria-selected="true">待办与课程任务<span class="count" id="count-all"></span></button><button class="tab" data-tab="homework" role="tab" aria-selected="false">全部作业<span class="count" id="count-homework"></span></button><button class="tab" data-tab="exam" role="tab" aria-selected="false">全部考试<span class="count" id="count-exam"></span></button></div><div class="filters"><select id="course-filter" aria-label="按课程筛选"><option value="">全部课程</option></select><select id="state-filter" aria-label="按任务状态筛选"><option value="all">全部状态</option><option value="pending">未完成</option><option value="completed">已完成</option><option value="unknown">状态未知</option></select><button id="clear-filters" class="chip">清除筛选</button></div><div id="type-filters" class="types" aria-label="按任务类型筛选"></div><div class="bulkbar"><label><input id="select-all" type="checkbox" aria-label="选择本页任务">本页</label><span id="selection-count">未选择</span><span class="hint">Shift 连选</span><button id="ignore-selected" disabled>忽略选中</button></div><div id="list-todo" class="task-list" role="tabpanel" aria-label="合并任务列表"></div><div class="load-row"><span id="list-summary"></span><button id="load-more" hidden>加载更多 60 条</button></div></section><aside class="side"><section id="section-focus" class="card"><div class="panel-head"><div><h2 class="panel-title"><span class="dot" style="background:var(--red)"></span>24 小时紧急焦点 <span id="focus-count" class="count"></span></h2><div class="panel-note">仅含有明确截止时间的未完成任务</div></div></div><div id="list-focus" class="focus-list"></div></section><section id="section-progress" class="card"><div class="panel-head"><div><h2 class="panel-title"><span class="dot" style="background:var(--green)"></span>课程进度</h2><div id="progress-updated" class="panel-note">官方进度 · 不受任务忽略影响</div></div><button class="icon-button" data-refresh="progress" aria-label="刷新课程进度" title="只刷新官方课程进度">↻</button></div><div id="list-progress" class="progress-list"></div></section></aside></div><div class="footnote">只读查询 · 不答题、不签到、不提交、不修改官方学习记录</div>
      </main>
      <dialog id="settings" aria-labelledby="settings-title"><header class="dialog-head"><h2 id="settings-title">仪表盘设置</h2><button id="settings-close" aria-label="关闭设置">×</button></header><div class="dialog-layout"><nav class="settings-nav" aria-label="设置分类"><button data-setting-page="appearance" class="active">显示与主题</button><button data-setting-page="rules">忽略规则</button><button data-setting-page="courses">课程管理</button><button data-setting-page="ignored">已忽略任务</button><button data-setting-page="backup">配置备份</button></nav><div class="settings-body"><section data-settings-section="appearance"><h3>显示与主题</h3><p>主题同步应用于仪表盘和原生侧栏。课程、任务与账号数据不会上传到第三方。</p><label class="setting-row"><span>界面主题<small>跟随浏览器的系统配色偏好；夜间定时在系统侧统一控制，页面不重复计时</small></span><select id="theme-setting"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label><div class="setting-row"><span>任务显示<small>每页 60 条，使用“加载更多”展开下一页；支持 Shift 连选。</small></span></div></section><section data-settings-section="rules" hidden><h3>自动忽略</h3><p>只改变本机显示。状态未知不会被当作已完成；无截止时间不会被猜测为过期。</p><label class="setting-row"><span>自动忽略过期任务<small>根据明确截止时间或官网逾期标记判断</small></span><input id="auto-ignore-expired" type="checkbox"></label><label class="setting-row"><span>自动忽略已完成任务<small>仅在官网完成状态明确时隐藏</small></span><input id="auto-ignore-completed" type="checkbox"></label></section><section data-settings-section="courses" hidden><h3>课程管理</h3><p>取消勾选后忽略该课程并跳过读取。随时可在此恢复，不会退出课程或修改官网记录。</p><div id="course-settings"></div></section><section data-settings-section="ignored" hidden><h3>已忽略任务</h3><p>恢复只影响本机显示；任务截止或完成状态改变后，自动规则会重新判断。</p><div class="ignored-tools"><label><input id="restore-all" type="checkbox">本页</label><span id="restore-count">未选择</span><button id="restore-selected" disabled>恢复选中</button></div><div id="ignored-list"></div><button id="ignored-more" hidden style="margin-top:10px">加载更多 60 条</button></section><section data-settings-section="backup" hidden><h3>配置导入与导出</h3><p>仅备份本脚本的本机配置，不包含登录凭证、课程响应或官方学习记录。导入前先检查内容。</p><div class="config-actions"><button id="export-settings">导出 JSON</button><button id="choose-import">选择 JSON 文件</button><input id="import-file" type="file" accept="application/json,.json" hidden></div><textarea id="import-text" class="import-text" placeholder="在此粘贴 JSON 配置" aria-label="待导入的 JSON 配置"></textarea><div class="config-actions"><button id="inspect-import">检查配置</button><button id="import-settings" class="primary" disabled>确认导入</button></div><div id="import-summary" class="import-summary">尚未检查配置</div></section><div id="account-note" class="subtle" hidden>完成账号核验后，才可管理课程或导入导出配置。</div><div id="settings-error" class="dialog-error" role="alert"></div></div></div></dialog>
    `;
/* LG3:BEGIN MOUNT */
    installLiquidOptics(root,".card,.kpi,.command,dialog#settings",'rain');
    installLiquidOptics(document,"#app.ykt-dashboard-portal-v1.ykt-dashboard-showing>.left__menu",'rain-rail');
/* LG3:END MOUNT */
/* Presentation-only: build-time tokens, no remote modules or WebGL context. */
    const prismTokens = /* PRISM:TOKENS */ {"poses":{"petal":[[0,-38,9,"matrix3d(0.9394,0.2261,-0.2578,0,0,0.7518,0.6594,0,0.3429,-0.6194,0.7062,0,0,0,0,1)"],[12.9968,-35.7083,4.5,"matrix3d(0.7055,0.5454,-0.4525,0,-0.2934,0.806,0.5141,0,0.6451,-0.23,0.7287,0,0,0,0,1)"],[24.4259,-29.1097,-4.5,"matrix3d(0.5317,0.5904,-0.6072,0,-0.6324,0.7537,0.179,0,0.5633,0.2888,0.7741,0,0,0,0,1)"],[32.909,-19,-9,"matrix3d(0.4049,0.7012,-0.5868,0,-0.866,0.5,0,0,0.2934,0.5082,0.8097,0,0,0,0,1)"],[37.4227,-6.5986,-4.5,"matrix3d(0.0775,0.8965,-0.4363,0,-0.9689,0.1708,0.179,0,0.235,0.4089,0.8818,0,0,0,0,1)"],[37.4227,6.5986,4.5,"matrix3d(-0.2893,0.9352,-0.2043,0,-0.8447,-0.1489,0.5141,0,0.4504,0.3213,0.833,0,0,0,0,1)"],[32.909,19,9,"matrix3d(-0.5402,0.8397,-0.0547,0,-0.6511,-0.3759,0.6594,0,0.5331,0.3919,0.7498,0,0,0,0,1)"],[24.4259,29.1097,4.5,"matrix3d(-0.7771,0.6287,-0.0299,0,-0.5513,-0.657,0.5141,0,0.3036,0.416,0.8572,0,0,0,0,1)"],[12.9968,35.7083,-4.5,"matrix3d(-0.9387,0.3143,-0.1415,0,-0.3365,-0.9245,0.179,0,-0.0745,0.2157,0.9736,0,0,0,0,1)"],[0,38,-9,"matrix3d(-0.9394,0,-0.3429,0,0,-1,0,0,-0.3429,0,0.9394,0,0,0,0,1)"],[-12.9968,35.7083,-4.5,"matrix3d(-0.766,-0.3793,-0.519,0,0.3365,-0.9245,0.179,0,-0.5477,-0.0375,0.8358,0,0,0,0,1)"],[-24.4259,29.1097,4.5,"matrix3d(-0.3988,-0.7488,-0.5294,0,0.5513,-0.657,0.5141,0,-0.7328,-0.0868,0.6749,0,0,0,0,1)"],[-32.909,19,9,"matrix3d(-0.0698,-0.8947,-0.4412,0,0.6511,-0.3759,0.6594,0,-0.7558,-0.2412,0.6087,0,0,0,0,1)"],[-37.4227,6.5986,4.5,"matrix3d(0.0689,-0.9223,-0.3804,0,0.8447,-0.1489,0.5141,0,-0.5308,-0.3567,0.7688,0,0,0,0,1)"],[-37.4227,-6.5986,-4.5,"matrix3d(0.2107,-0.949,-0.2344,0,0.9689,0.1708,0.179,0,-0.1299,-0.2648,0.9555,0,0,0,0,1)"],[-32.909,-19,-9,"matrix3d(0.4987,-0.8637,-0.0728,0,0.866,0.5,0,0,0.0364,-0.0631,0.9973,0,0,0,0,1)"],[-24.4259,-29.1097,-4.5,"matrix3d(0.7696,-0.6376,-0.0343,0,0.6324,0.7537,0.179,0,-0.0883,-0.1595,0.9832,0,0,0,0,1)"],[-12.9968,-35.7083,4.5,"matrix3d(0.9552,-0.269,-0.1233,0,0.2934,0.806,0.5141,0,-0.0389,-0.5273,0.8488,0,0,0,0,1)"]],"helix":[[45,-48.45,0,"matrix3d(0.9394,0.3429,0,0,-0.3404,0.9326,0.1197,0,0.041,-0.1125,0.9928,0,0,0,0,1)"],[33.5147,-42.75,30.0293,"matrix3d(0.727,0.1803,0.6625,0,-0.3404,0.9326,0.1197,0,-0.5963,-0.3126,0.7394,0,0,0,0,1)"],[4.9217,-37.05,44.73,"matrix3d(0.1435,-0.0743,0.9869,0,-0.3404,0.9326,0.1197,0,-0.9292,-0.3531,0.1086,0,0,0,0,1)"],[-26.1837,-31.35,36.598,"matrix3d(-0.5132,-0.291,0.8074,0,-0.3404,0.9326,0.1197,0,-0.7879,-0.2134,-0.5777,0,0,0,0,1)"],[-43.9234,-25.65,9.7844,"matrix3d(-0.908,-0.3591,0.2159,0,-0.3404,0.9326,0.1197,0,-0.2443,0.0352,-0.9691,0,0,0,0,1)"],[-39.2422,-19.95,-22.0238,"matrix3d(-0.8393,-0.244,-0.4859,0,-0.3404,0.9326,0.1197,0,0.4239,0.2659,-0.8658,0,0,0,0,1)"],[-14.5296,-14.25,-42.5898,"matrix3d(-0.3422,-0.0043,-0.9396,0,-0.3404,0.9326,0.1197,0,0.8758,0.3608,-0.3206,0,0,0,0,1)"],[17.5997,-8.55,-41.4156,"matrix3d(0.3296,0.2376,-0.9137,0,-0.3404,0.9326,0.1197,0,0.8806,0.2716,0.3883,0,0,0,0,1)"],[40.7452,-2.85,-19.1006,"matrix3d(0.8331,0.3582,-0.4214,0,-0.3404,0.9326,0.1197,0,0.4359,0.0437,0.8989,0,0,0,0,1)"],[43.092,2.85,12.9645,"matrix3d(0.9114,0.296,0.286,0,-0.3404,0.9326,0.1197,0,-0.2313,-0.2065,0.9507,0,0,0,0,1)"],[23.4423,8.55,38.4117,"matrix3d(0.5244,0.0826,0.8475,0,-0.3404,0.9326,0.1197,0,-0.7805,-0.3513,0.5172,0,0,0,0,1)"],[-8.1737,14.25,44.2515,"matrix3d(-0.1303,-0.1729,0.9763,0,-0.3404,0.9326,0.1197,0,-0.9312,-0.3168,-0.1803,0,0,0,0,1)"],[-35.6173,19.95,27.5028,"matrix3d(-0.7184,-0.3401,0.6068,0,-0.3404,0.9326,0.1197,0,-0.6066,-0.1206,-0.7858,0,0,0,0,1)"],[-44.88,25.65,-3.2848,"matrix3d(-0.9399,-0.3338,-0.0725,0,-0.3404,0.9326,0.1197,0,0.0276,0.1372,-0.9902,0,0,0,0,1)"],[-31.2333,31.35,-32.3957,"matrix3d(-0.6815,-0.157,-0.7147,0,-0.3404,0.9326,0.1197,0,0.6478,0.3249,-0.6891,0,0,0,0,1)"],[-1.6435,37.05,-44.97,"matrix3d(-0.0753,0.0999,-0.9921,0,-0.3404,0.9326,0.1197,0,0.9372,0.3468,-0.0363,0,0,0,0,1)"],[28.7853,42.75,-34.5891,"matrix3d(0.5693,0.3058,-0.7631,0,-0.3404,0.9326,0.1197,0,0.7483,0.1916,0.6351,0,0,0,0,1)"],[44.5205,48.45,-6.5521,"matrix3d(0.9234,0.3556,-0.1446,0,-0.3404,0.9326,0.1197,0,0.1774,-0.0613,0.9822,0,0,0,0,1)"]],"star":[[0,-56,8,"matrix3d(0.9224,-0.0778,-0.3784,0,0.2072,0.9264,0.3146,0,0.326,-0.3685,0.8706,0,0,0,0,1)"],[11.9707,-32.8892,6.1284,"matrix3d(0.5883,0.7731,0.2372,0,-0.6996,0.3394,0.6288,0,0.4056,-0.5359,0.7405,0,0,0,0,1)"],[35.9961,-42.8985,1.3892,"matrix3d(0.7566,0.5333,-0.3784,0,-0.4368,0.8428,0.3146,0,0.4867,-0.0727,0.8706,0,0,0,0,1)"],[30.3109,-17.5,-4,"matrix3d(-0.0463,0.9704,0.2372,0,-0.7541,-0.1897,0.6288,0,0.6551,-0.1498,0.7405,0,0,0,0,1)"],[55.1492,-9.7243,-7.5175,"matrix3d(0.2368,0.8949,-0.3784,0,-0.8763,0.3649,0.3146,0,0.4195,0.2571,0.8706,0,0,0,0,1)"],[34.4683,6.0777,-7.5175,"matrix3d(-0.6592,0.7136,0.2372,0,-0.4558,-0.63,0.6288,0,0.5981,0.3064,0.7405,0,0,0,0,1)"],[48.4974,28,-4,"matrix3d(-0.3938,0.8377,-0.3784,0,-0.9058,-0.2838,0.3146,0,0.1561,0.4666,0.8706,0,0,0,0,1)"],[22.4976,26.8116,1.3892,"matrix3d(-0.9636,0.1229,0.2372,0,0.0558,-0.7756,0.6288,0,0.2613,0.6192,0.7405,0,0,0,0,1)"],[19.1531,52.6228,6.1284,"matrix3d(-0.8402,0.3886,-0.3784,0,-0.5115,-0.7996,0.3146,0,-0.1803,0.4578,0.8706,0,0,0,0,1)"],[0,35,8,"matrix3d(-0.8172,-0.5252,0.2372,0,0.5413,-0.5582,0.6288,0,-0.1979,0.6423,0.7405,0,0,0,0,1)"],[-19.1531,52.6228,6.1284,"matrix3d(-0.8934,-0.2424,-0.3784,0,0.1222,-0.9413,0.3146,0,-0.4324,0.2348,0.8706,0,0,0,0,1)"],[-22.4976,26.8116,1.3892,"matrix3d(-0.2884,-0.9277,0.2372,0,0.7735,-0.0797,0.6288,0,-0.5644,0.3648,0.7405,0,0,0,0,1)"],[-48.4974,28,-4,"matrix3d(-0.5285,-0.7599,-0.3784,0,0.6987,-0.6426,0.3146,0,-0.4822,-0.0981,0.8706,0,0,0,0,1)"],[-34.4683,6.0777,-7.5175,"matrix3d(0.3754,-0.896,0.2372,0,0.6437,0.4361,0.6288,0,-0.6669,-0.0833,0.7405,0,0,0,0,1)"],[-55.1492,-9.7243,-7.5175,"matrix3d(0.0836,-0.9219,-0.3784,0,0.9483,-0.0431,0.3146,0,-0.3063,-0.3851,0.8706,0,0,0,0,1)"],[-30.3109,-17.5,-4,"matrix3d(0.8635,-0.4451,0.2372,0,0.2128,0.7479,0.6288,0,-0.4573,-0.4925,0.7405,0,0,0,0,1)"],[-35.9961,-42.8985,1.3892,"matrix3d(0.6566,-0.6525,-0.3784,0,0.7541,0.5765,0.3146,0,0.0129,-0.4919,0.8706,0,0,0,0,1)"],[-11.9707,-32.8892,6.1284,"matrix3d(0.9476,0.2141,0.2372,0,-0.3177,0.7097,0.6288,0,-0.0337,-0.6712,0.7405,0,0,0,0,1)"]]},"palettes":{"glacier":{"accent":"#5153c8","edge":"#cfe6fa","soft":"#a6d1f7","shadow":"#1b2d44","haze":"#5388de","bright":"#9ecdf5"},"mint":{"accent":"#08756c","edge":"#d0efe3","soft":"#a7dfd4","shadow":"#1a323a","haze":"#30a68d","bright":"#9fdfc8"},"dusk":{"accent":"#8247ac","edge":"#e6defd","soft":"#cdc4fa","shadow":"#272945","haze":"#9d71d6","bright":"#cebcf9"}},"ease":"linear(0,0.0925,0.2909,0.5104,0.7042,0.8525,0.9529,1.0121,1.0404,1.0481,1.044,1.0346,1.0241,1.0146,1.0074,1.0025,0.9995,0.9981,1)"} /* PRISM:END */;
    const lab = root.querySelector('#prism'), stage = root.querySelector('#prism-panes'), turn = root.querySelector('#prism-turn');
    const modes = {glacier:'冰川',mint:'薄荷',dusk:'暮紫',petal:'花瓣',helix:'螺旋',star:'星环'};
    const preferenceKey = 'hikari.ykt.visual-studio.v1';
    let optical = {palette:'glacier',pose:'petal',spread:100,speed:65};
    try {
      const obj = JSON.parse(localStorage.getItem(preferenceKey) || '{}');
      if (Object.hasOwn(prismTokens.palettes,obj.palette)) optical.palette=obj.palette;
      if (Object.hasOwn(prismTokens.poses,obj.pose)) optical.pose=obj.pose;
      for (const [key,min,max] of [['spread',65,140],['speed',0,200]]) if (Number.isFinite(obj[key])) optical[key]=Math.min(max,Math.max(min,Math.round(obj[key])));
    } catch { /* Storage is optional. */ }
    const saveOptical = () => {try{localStorage.setItem(preferenceKey,JSON.stringify(optical));}catch{}};
    const lessMotion = window.matchMedia('(prefers-reduced-motion:reduce)');
    const moreContrast = window.matchMedia('(forced-colors:active)');
    let spin, inView=true;
    const syncSpin=()=>{
      const visible=lab.open && !host.hidden && !document.hidden && inView && optical.speed>0 && !lessMotion.matches && !moreContrast.matches;
      if(!visible){spin?.pause();return;}
      if(!turn.animate) return;
      if(!spin)spin=turn.animate([{transform:'rotateY(0deg)'},{transform:'rotateY(360deg)'}],{duration:12000,iterations:Infinity});
      if(spin.updatePlaybackRate)spin.updatePlaybackRate(optical.speed/100);else spin.playbackRate=optical.speed/100;
      if(spin.playState!=='running')spin.play();
    };
    function applyOptical() {
      const c=prismTokens.palettes[optical.palette];
      host.dataset.prismPalette=optical.palette;
      for(const [name,value] of Object.entries({'--ykt-pr-lens':c.bright,'--ykt-pr-soft':c.soft,'--ykt-pr-low':c.haze,'--ykt-pr-glint':c.edge,'--ykt-pr-ease':prismTokens.ease}))host.style.setProperty(name,value);
      for(const b of lab.querySelectorAll('[data-prism-palette]'))b.setAttribute('aria-pressed',String(b.dataset.prismPalette===optical.palette));
      for(const b of lab.querySelectorAll('[data-prism-pose]'))b.setAttribute('aria-pressed',String(b.dataset.prismPose===optical.pose));
      lab.querySelector('#prism-line').textContent=modes[optical.palette]+' · '+modes[optical.pose];
      for(const k of ['speed','spread']){
        const text=k==='speed'?(optical.speed/100).toFixed(2)+'×':optical.spread+'%';
        const el=lab.querySelector('#prism-'+k);
        el.value=optical[k];el.setAttribute('aria-valuetext',text);
        lab.querySelector('#prism-'+k+'-val').textContent=text;
      }
      if(lab.open){
        if(!stage.childElementCount){const frag=document.createDocumentFragment();for(let i=0;i<18;i++){const pane=document.createElement('i');pane.className='prism-pane';frag.appendChild(pane);}stage.appendChild(frag);}
        const factor=optical.spread/100;
        prismTokens.poses[optical.pose].forEach(([x,y,z,m],i)=>{stage.children[i].style.transform='translate3d('+x*factor+'px,'+y*factor+'px,'+z*factor+'px) '+m;});
      }
      syncSpin();
    }
    lab.addEventListener('toggle',()=>{if(lab.open)applyOptical();else syncSpin();});
    lab.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
      if(b.dataset.prismPalette){optical.palette=b.dataset.prismPalette;}else if(b.dataset.prismPose){optical.pose=b.dataset.prismPose;}else return;
      applyOptical();saveOptical();
    });
    let opticalFrame=0;
    lab.addEventListener('input',e=>{
      if(!['prism-speed','prism-spread'].includes(e.target.id))return;
      optical[e.target.id.slice(6)]=Number(e.target.value);
      if(!opticalFrame)opticalFrame=requestAnimationFrame(()=>{opticalFrame=0;applyOptical();});
    });
    lab.addEventListener('change',e=>{if(e.target.type==='range')saveOptical();});
    if(typeof IntersectionObserver==='function')new IntersectionObserver(entries=>{inView=entries[0].isIntersecting;syncSpin();}).observe(lab);
    lessMotion.addEventListener?.('change',syncSpin);moreContrast.addEventListener?.('change',syncSpin);
    document.addEventListener('visibilitychange',syncSpin);
    applyOptical();
    let activeReveal=null;
    function switchTheme(value,origin,event){
      const apply=()=>run(()=>actions.setTheme(value));
      if(!event.isTrusted || !document.startViewTransition || lessMotion.matches || moreContrast.matches || document.hidden || document.activeViewTransition || activeReveal || host.dataset.theme===resolveTheme(value,media.matches))return apply();
      const rect=origin.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      const radius=Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y));
      let changed=false;const applyOnce=()=>{if(!changed){changed=true;return apply();}};
      let transition;
      try{transition=document.startViewTransition({update:applyOnce,types:['ykt-optical-theme']});}
      catch{return applyOnce();}
      activeReveal=transition;
      transition.ready.then(()=>{
        document.documentElement.animate([{clipPath:'circle(0px at '+x+'px '+y+'px)'},{clipPath:'circle('+radius+'px at '+x+'px '+y+'px)'}],
          {duration:350,easing:'cubic-bezier(.2,.75,.24,1)',pseudoElement:'::view-transition-new(root)'});
      }).catch(()=>{});
      transition.finished.catch(()=>{}).finally(()=>{activeReveal=null;});
      transition.updateCallbackDone.catch(applyOnce);
    }
    lab.querySelector('#prism-mode').addEventListener('click',e=>switchTheme(host.dataset.theme==='dark'?'light':'dark',e.currentTarget,e));
    const $ = selector => root.querySelector(selector);
    const home = () => location.origin === 'https://www.yuketang.cn' && /^\/v2\/web\/index\/?$/.test(location.pathname);
    const allCourses = () => model.availableCourses?.length ? model.availableCourses : model.courses;
    const ignoredKeys = () => new Set([...(model.ignored || []), ...(model.autoIgnored || [])]);
    const courseName = task => allCourses().find(course => String(course.id) === String(task.courseId))?.name || model.courses.find(course => String(course.id) === String(task.courseId))?.name || '课程名称未提供';
    const tasksLoading = () => model.loading && (model.identityPending || model.refreshScope !== 'progress');
    const progressLoading = () => model.loading && (model.identityPending || model.refreshScope !== 'tasks');
    const warnings = () => [...new Set([...(model.issues || []), ...model.courses.flatMap(course => (course.warnings || []).map(warning => `${course.name}：${warning}`))])];
    const urgent = task => task.completed === false && validDate(task.due) && task.due >= Date.now() && task.due <= Date.now() + 86400000;
    function applyTheme() {
        const mode = ['light', 'dark', 'system'].includes(model.theme) ? model.theme : 'system';
        const theme = resolveTheme(mode, media.matches);
        host.dataset.theme = theme;
        $('#prism-mode').textContent = theme==='dark' ? '切换浅色' : '切换深色';
        $('#prism-mode').disabled = !!model.loading;
        if (app) app.dataset.yktDashboardTheme = theme;
        $('#theme-select').value = mode;
        $('#theme-setting').value = mode;
    }
    media.addEventListener?.('change', () => { if (model.theme === 'system' || model.theme === 'night') applyTheme(); });
    function applyMode() {
        const visible = requestedVisible && home() && !!view && !!menu;
        host.hidden = !visible;
        syncSpin();
        view?.classList.toggle('ykt-dashboard-content-active', visible);
        app?.classList.toggle('ykt-dashboard-showing', visible);
        entry?.classList.toggle('active', visible);
        entry?.querySelector('button')?.setAttribute('aria-current', visible ? 'page' : 'false');
        if (!visible && $('#settings').open) $('#settings').close();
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
        app = nextApp; view = nextView;
        app.classList.add('ykt-dashboard-portal-v1');
        if (host.parentElement !== view) view.appendChild(host);
        if (menu !== nextMenu) {
            menu?.removeEventListener('click', onNativeMenuClick, true);
            menu = nextMenu;
            menu.addEventListener('click', onNativeMenuClick, true);
        }
        if (!entry || entry.parentElement !== menu) {
            entry?.remove(); entry = document.createElement('li');
            entry.id = 'ykt-dashboard-native-nav-v1'; entry.className = 'ykt-dashboard-nav';
            entry.innerHTML = '<button type="button" class="ykt-dashboard-native-entry" aria-controls="ykt-study-dashboard-v1"><span class="ykt-dashboard-native-icon" aria-hidden="true">▤</span><span class="ykt-dashboard-native-label">学习仪表盘</span></button>';
            entry.addEventListener('click', () => {
                nativeViewRequested = false;
                if (home()) { requestedVisible = true; applyMode(); }
                else location.href = 'https://www.yuketang.cn/v2/web/index';
            });
            menu.insertBefore(entry, menu.firstChild);
        }
        const avatar = rail.querySelector(':scope > .top > .avatarContainer');
        if (avatar && profileName?.parentElement !== avatar) {
            profileName?.remove(); profileName = document.createElement('div');
            profileName.className = 'ykt-dashboard-profile-name'; avatar.appendChild(profileName);
        }
        if (profileName) profileName.textContent = model.profile?.name || '雨课堂';
        applyTheme(); applyMode();
    }
    const observer = new MutationObserver(() => {
        const nextMenu = document.querySelector('#app > .left__menu > .top > ul');
        if (!host.isConnected || !entry?.isConnected || menu !== nextMenu || host.parentElement !== view || profileName && !profileName.isConnected) syncNativeMount();
    });
    observer.observe(document.documentElement, {childList: true, subtree: true});
    function visibleTasks(includeType = true) {
        const hidden = ignoredKeys(), hiddenCourses = new Set((model.ignoredCourses || []).map(String));
        return model.tasks.filter(task => !hidden.has(task.key) && !hiddenCourses.has(String(task.courseId)) && (!selectedCourse || String(task.courseId) === selectedCourse) && (!search || `${task.title} ${courseName(task)} ${task.typeLabel}`.toLocaleLowerCase().includes(search)) && (stateFilter === 'all' || stateFilter === 'pending' && task.completed === false || stateFilter === 'completed' && task.completed === true || stateFilter === 'unknown' && task.completed !== true && task.completed !== false) && (!includeType || !selectedType || task.typeLabel === selectedType));
    }
    function sortedTasks(tasks) {
        const now = Date.now();
        const rank = task => task.completed === true ? 3 : !validDate(task.due) ? 1 : task.due < now ? 2 : 0;
        return tasks.slice().sort((a, b) => rank(a) - rank(b) || (a.completed === true && b.completed === true ? (b.due || 0) - (a.due || 0) : (a.due || Infinity) - (b.due || Infinity)) || String(a.title).localeCompare(String(b.title), 'zh-CN'));
    }
    function emptyHtml(message, loading = false) {
        return `<div class="empty">${loading ? '<span class="loading-dot" aria-hidden="true"></span>' : '<span class="empty-mark" aria-hidden="true">◇</span>'}<span>${esc(message)}</span></div>`;
    }
    function renderNotices() {
        const problems = warnings();
        $('#notices').innerHTML = `${actionError ? `<div class="notice error" role="alert"><button id="dismiss-error" aria-label="关闭操作错误">×</button>${esc(actionError)}</div>` : ''}${model.fatal ? `<div class="notice error" role="alert">${esc(model.fatal)}</div>` : ''}${problems.length ? `<details class="notice" open><summary>部分数据需要注意 (${problems.length})</summary><ul>${problems.map(value => `<li>${esc(value)}</li>`).join('')}</ul></details>` : ''}`;
        $('#settings-error').textContent = actionError;
    }
    function renderFilters() {
        const hiddenCourses = new Set((model.ignoredCourses || []).map(String));
        const courses = allCourses().filter(course => !hiddenCourses.has(String(course.id)));
        if (!model.loading && selectedCourse && !courses.some(course => String(course.id) === selectedCourse)) selectedCourse = '';
        const signature = JSON.stringify([courses.map(course => [String(course.id), course.name]), selectedCourse, model.loading]);
        if (signature !== courseSignature) {
            $('#course-filter').innerHTML = `<option value="">全部课程 (${courses.length})</option>${courses.map(course => `<option value="${esc(course.id)}">${esc(course.name)}</option>`).join('')}${selectedCourse && !courses.some(course => String(course.id) === selectedCourse) ? `<option value="${esc(selectedCourse)}">当前课程（读取中）</option>` : ''}`;
            $('#course-filter').value = selectedCourse; courseSignature = signature;
        }
        $('#state-filter').value = stateFilter;
        const types = [...new Set(visibleTasks(false).filter(task => tab === 'all' || task.category === tab).map(task => task.typeLabel).filter(Boolean))];
        if (!model.loading && selectedType && !types.includes(selectedType)) selectedType = '';
        const nextTypes = JSON.stringify([types, selectedType]);
        if (typeSignature !== nextTypes) {
            $('#type-filters').innerHTML = `<button class="chip ${!selectedType ? 'active' : ''}" data-type="" aria-pressed="${!selectedType}">全部类型</button>${types.map(type => `<button class="chip ${selectedType === type ? 'active' : ''}" data-type="${esc(type)}" aria-pressed="${selectedType === type}">${esc(type)}</button>`).join('')}`;
            typeSignature = nextTypes;
        }
    }
    function taskHtml(task) {
        const link = safeUrl(task.url), isTodo = model.todoKeys.includes(task.key);
        const state = task.completed === true ? 'done' : task.completed === false ? 'pending' : 'unknown';
        const lastRead = model.courses.find(course => String(course.id) === String(task.courseId))?.tasksUpdatedAt || model.tasksUpdatedAt;
        return `<article class="task" data-task-key="${esc(task.key)}"><input type="checkbox" data-task-select="${esc(task.key)}" aria-label="选择 ${esc(task.title)}" ${selected.has(task.key) ? 'checked' : ''} ${model.loading ? 'disabled' : ''}><div class="task-main"><div class="task-title" title="${esc(task.title)}">${link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${esc(task.title)}</a>` : esc(task.title)}</div><div class="task-meta"><span class="course-name" title="${esc(courseName(task))}">${esc(courseName(task))}</span><span class="badge">${esc(task.typeLabel)}</span><span class="badge ${state}">${esc(task.statusLabel || '状态未知')}</span><span class="badge">${isTodo ? '官方待办' : '课程任务'}</span>${task.stale ? `<span class="badge stale">上次数据${validDate(lastRead) ? ` · ${esc(time(lastRead))}` : ''}</span>` : ''}</div></div><div class="task-due"><span class="countdown" data-due="${validDate(task.due) ? task.due : 0}"></span><span>${validDate(task.due) ? `${esc(time(task.due))} 截止` : '官网未提供截止时间'}</span></div><div class="task-actions">${link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${esc(task.linkLabel || '官方详情')} ↗</a>` : '<span class="subtle">无可靠详情入口</span>'}<button class="ignore" data-ignore="${esc(task.key)}" ${model.loading ? 'disabled' : ''}>忽略</button></div></article>`;
    }
    function currentRows() {
        return sortedTasks(visibleTasks()).filter(task => tab === 'all' || task.category === tab).slice(0, limit);
    }
    function renderMain(resetScroll = false) {
        renderFilters();
        const base = visibleTasks(), sorted = sortedTasks(base);
        const counts = {all: base.length, homework: base.filter(task => task.category === 'homework').length, exam: base.filter(task => task.category === 'exam').length};
        const focus = sorted.filter(urgent);
        const partial = tasksLoading() || !!model.fatal || model.courses.some(course => course.tasksStatus === 'error' || course.tasksStatus === 'stale');
        for (const [selector, count] of [['#kpi-tasks', counts.all], ['#kpi-homework', counts.homework], ['#kpi-exams', counts.exam], ['#kpi-urgent', focus.length]]) {
            const node = $(selector);
            node.textContent = partial ? count ? `已读 ${count}` : tasksLoading() ? '读取中' : '不可用' : String(count);
            node.classList.toggle('partial', partial);
        }
        for (const button of root.querySelectorAll('[data-tab]')) {
            const active = button.dataset.tab === tab;
            button.classList.toggle('active', active); button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
        }
        for (const key of ['all', 'homework', 'exam']) $(`#count-${key}`).textContent = tasksLoading() && !counts[key] ? '…' : String(counts[key]);
        const filtered = sorted.filter(task => tab === 'all' || task.category === tab), rows = filtered.slice(0, limit);
        const visibleKeys = new Set(rows.map(task => task.key));
        for (const key of selected) if (!visibleKeys.has(key)) selected.delete(key);
        const list = $('#list-todo'), scroll = resetScroll ? 0 : list.scrollTop;
        list.innerHTML = rows.length ? rows.map(taskHtml).join('') : emptyHtml(tasksLoading() ? '正在读取官方任务数据…' : model.fatal || warnings().length ? '当前未取得可展示记录，请查看上方提示。' : ignoredKeys().size || (model.ignoredCourses || []).length ? '当前筛选下暂无任务；部分任务或课程已被忽略。' : '当前筛选下暂无任务。', tasksLoading());
        list.scrollTop = scroll;
        $('#selection-count').textContent = selected.size ? `已选 ${selected.size} 项` : '未选择';
        $('#select-all').checked = rows.length > 0 && selected.size === rows.length;
        $('#select-all').indeterminate = selected.size > 0 && selected.size < rows.length;
        $('#select-all').disabled = model.loading || !rows.length;
        $('#ignore-selected').disabled = model.loading || !selected.size;
        $('#list-summary').textContent = `显示 ${rows.length} / ${filtered.length} 项${tasksLoading() ? ' · 读取中' : ''}`;
        $('#load-more').hidden = rows.length >= filtered.length;
        $('#focus-count').textContent = tasksLoading() && !focus.length ? '…' : String(focus.length);
        $('#list-focus').innerHTML = focus.length ? focus.slice(0, 6).map(task => {
            const link = safeUrl(task.url);
            return `<article class="focus-item"><div class="focus-title">${link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${esc(task.title)}</a>` : esc(task.title)}${task.stale ? ' <span class="badge stale">上次数据</span>' : ''}</div><div class="focus-meta"><span>${esc(courseName(task))}</span><span class="countdown" data-due="${task.due}"></span></div></article>`;
        }).join('') + (focus.length > 6 ? `<div class="panel-note" style="padding:9px 16px">另有 ${focus.length - 6} 项，可在任务工作台查看。</div>` : '') : emptyHtml(tasksLoading() ? '正在读取截止信息…' : '没有已确认的 24 小时内截止任务。', tasksLoading());
        renderProgress(); updateCountdowns(); updateRefreshControls();
    }
    function renderProgress() {
        const hidden = new Set((model.ignoredCourses || []).map(String));
        const courses = model.courses.filter(course => !hidden.has(String(course.id)) && (!selectedCourse || String(course.id) === selectedCourse) && (!search || course.name.toLocaleLowerCase().includes(search) || model.tasks.some(task => String(task.courseId) === String(course.id) && String(task.title).toLocaleLowerCase().includes(search))));
        $('#list-progress').innerHTML = courses.length ? courses.map(course => {
            const value = course.progress, status = course.progressStatus;
            const valid = value && typeof value.percent === 'number' && Number.isFinite(value.percent) && value.percent >= 0 && value.percent <= 100;
            const reading = status === 'loading' || course.progressLoading;
            const stale = valid && (course.progressStale || ['stale', 'error'].includes(status) || reading);
            const link = safeUrl(course.detailUrl), title = link ? `<a class="progress-title" href="${link}" target="_blank" rel="noopener noreferrer">${esc(course.name)}</a>` : `<span class="progress-title">${esc(course.name)}</span>`;
            const units = value && Number.isFinite(value.completed) && Number.isFinite(value.total) ? `${value.completed}/${value.total} 个官方学习单元` : '完成单元数未提供';
            const text = reading ? '正在读取官方课程进度…' : status === 'not-loaded' ? '尚未读取课程进度' : status === 'error' ? '官方课程进度读取失败' : '官方课程进度暂不可用';
            const updated = course.progressUpdatedAt || model.progressUpdatedAt;
            return `<article class="progress-row"><div class="progress-top">${title}<span class="percent">${valid ? `${esc(value.percent)}%` : '—'}</span></div>${valid ? `<progress class="meter" value="${value.percent}" max="100" aria-label="${esc(course.name)}官方课程进度"></progress>` : `<div class="progress-state ${status === 'error' ? 'error' : ''}" ${reading ? 'aria-busy="true"' : ''}>${esc(text)}</div>`}<div class="progress-meta"><span>${esc(units)}</span>${stale ? `<span class="badge stale">上次数据${validDate(updated) ? ` · ${esc(time(updated))}` : ''}${reading ? ' · 更新中' : ''}</span>` : valid && validDate(updated) ? `<span>${esc(time(updated))}</span>` : ''}</div></article>`;
        }).join('') : emptyHtml(progressLoading() ? '正在读取官方课程进度…' : (model.ignoredCourses || []).length ? '当前范围没有可展示课程，可在设置中恢复已忽略课程。' : '当前筛选下没有可展示课程。', progressLoading());
    }
    function ignoredRows() {
        const hidden = ignoredKeys(), rows = model.tasks.filter(task => hidden.has(task.key)).map(task => ({key: task.key, title: task.title, note: `${courseName(task)} · ${model.ignored.includes(task.key) ? '手动忽略' : `自动忽略：${model.autoIgnoreReasons?.[task.key] || '匹配规则'}`}`}));
        const known = new Set(rows.map(row => row.key));
        for (const key of model.ignored) if (!known.has(key)) rows.push({key, title: '当前未取得详情的已忽略任务', note: '手动忽略记录仍保留'});
        return rows;
    }
    function renderSettings() {
        for (const button of root.querySelectorAll('[data-setting-page]')) button.classList.toggle('active', button.dataset.settingPage === settingsPage);
        for (const section of root.querySelectorAll('[data-settings-section]')) section.hidden = section.dataset.settingsSection !== settingsPage;
        $('#auto-ignore-expired').checked = model.autoIgnoreExpired;
        $('#auto-ignore-completed').checked = model.autoIgnoreCompleted;
        for (const control of root.querySelectorAll('#settings input, #settings select, #settings textarea')) control.disabled = model.loading;
        const locked = model.loading || !model.accountVerified;
        $('#account-note').hidden = model.accountVerified;
        const hiddenCourses = new Set((model.ignoredCourses || []).map(String));
        $('#course-settings').innerHTML = allCourses().length ? allCourses().map(course => `<label class="course-setting"><input type="checkbox" data-course-visible="${esc(course.id)}" ${hiddenCourses.has(String(course.id)) ? '' : 'checked'} ${locked ? 'disabled' : ''}><span>${esc(course.name)}<small> · ${hiddenCourses.has(String(course.id)) ? '已忽略，可恢复' : '正常显示'}</small></span></label>`).join('') : '<div class="subtle">尚未取得课程列表。</div>';
        const rows = ignoredRows().slice(0, ignoredLimit), keys = new Set(rows.map(row => row.key));
        for (const key of selectedIgnored) if (!keys.has(key)) selectedIgnored.delete(key);
        $('#ignored-list').innerHTML = rows.length ? rows.map(row => `<div class="ignored-row"><input type="checkbox" data-restore-select="${esc(row.key)}" aria-label="选择恢复 ${esc(row.title)}" ${selectedIgnored.has(row.key) ? 'checked' : ''} ${model.loading ? 'disabled' : ''}><div class="ignored-label">${esc(row.title)}<div class="ignored-note">${esc(row.note)}</div></div><button data-restore="${esc(row.key)}" ${model.loading ? 'disabled' : ''}>恢复</button></div>`).join('') : '<div class="subtle">当前没有可恢复的已忽略任务。</div>';
        $('#restore-count').textContent = selectedIgnored.size ? `已选 ${selectedIgnored.size} 项` : '未选择';
        $('#restore-all').checked = rows.length > 0 && selectedIgnored.size === rows.length;
        $('#restore-all').indeterminate = selectedIgnored.size > 0 && selectedIgnored.size < rows.length;
        $('#restore-all').disabled = model.loading || !rows.length;
        $('#restore-selected').disabled = model.loading || !selectedIgnored.size;
        $('#ignored-more').hidden = ignoredLimit >= ignoredRows().length;
        $('#ignored-more').disabled = model.loading;
        $('#export-settings').disabled = locked;
        $('#choose-import').disabled = locked;
        $('#inspect-import').disabled = locked || !$('#import-text').value.trim();
        $('#import-settings').disabled = locked || !importReport;
        $('#import-file').disabled = locked;
    }
    function updateCountdowns() {
        const now = Date.now();
        for (const node of root.querySelectorAll('[data-due]')) {
            const due = Number(node.dataset.due);
            if (!validDate(due)) { node.textContent = '无明确截止时间'; continue; }
            const remaining = due - now, minutes = Math.floor(Math.abs(remaining) / 60000);
            const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), mins = minutes % 60;
            node.textContent = `${remaining < 0 ? '已过期' : '剩余'} ${days ? `${days}天 ` : ''}${hours}时 ${mins}分`;
            node.classList.toggle('expired', remaining < 0);
            node.title = `${fullFormat.format(due)}（北京时间）`;
        }
    }
    function updateRefreshControls() {
        clearTimeout(cooldownTimer);
        const remaining = Math.max(0, (model.refreshAvailableAt || 0) - Date.now()), blocked = model.loading || remaining > 0;
        const tasksReady = model.taskCoursesTotal > 0 && model.taskCoursesLoaded === model.taskCoursesTotal;
        $('#refresh').textContent = model.loading ? tasksReady && model.refreshScope === 'all' ? '任务已更新' : '正在读取…' : remaining ? `${Math.ceil(remaining / 1000)}秒后刷新` : '刷新';
        $('#refresh').setAttribute('aria-busy', String(model.loading));
        for (const button of root.querySelectorAll('[data-refresh]')) button.disabled = blocked;
        $('#theme-select').disabled = model.loading;
        if (!model.loading && remaining > 0) cooldownTimer = setTimeout(updateRefreshControls, Math.min(remaining, 1000));
    }
    function render(next) {
        model = {...model, ...next};
        applyTheme();
        const hour = Number(hourFormat.formatToParts(new Date()).find(part => part.type === 'hour')?.value || 0) % 24;
        const greeting = hour < 6 ? '凌晨好' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
        $('#greeting').textContent = model.profile?.name ? `${greeting}，${model.profile.name}` : `${greeting}，开始今天的学习`;
        $('#school').textContent = model.profile?.university ? `${model.profile.university} · 学习工作台` : '雨课堂 · 当前我听的课';
        $('#today').textContent = dateFormat.format(new Date());
        $('#version').textContent = `v${model.version || '2.1.0'}`;
        $('#updated').textContent = model.loading ? model.identityPending ? '正在核对账号与当前课程…' : model.refreshScope === 'progress' ? '正在更新官方课程进度…' : '正在读取最新任务，已取得的记录先显示…' : validDate(model.updatedAt) ? `更新于 ${time(model.updatedAt)}（北京时间）` : '尚未完成读取';
        $('#tasks-updated').textContent = tasksLoading() ? '正在更新 · 上次数据会明确标注' : validDate(model.tasksUpdatedAt) ? `任务更新于 ${time(model.tasksUpdatedAt)} · 待办与课程任务已合并` : '待办与课程任务已合并 · 重复任务只显示一次';
        $('#progress-updated').textContent = progressLoading() ? '正在更新官方进度…' : validDate(model.progressUpdatedAt) ? `进度更新于 ${time(model.progressUpdatedAt)}` : '官方进度 · 不受任务忽略影响';
        $('#coverage').textContent = model.coverage || '当前范围：我听的课 · 不含归档课程';
        $('#ignored-toggle').textContent = `已忽略 (${ignoredKeys().size})`;
        renderNotices(); renderMain(); if ($('#settings').open) renderSettings(); syncNativeMount();
    }
    function reportError(error) {
        actionError = `操作未完成：${error?.message || String(error)}`;
        renderNotices();
    }
    const run = action => { actionError = ''; renderNotices(); try { return Promise.resolve(action()).catch(reportError); } catch (error) { reportError(error); return Promise.resolve(); } };
    function resetSelection() { selected.clear(); lastSelected = null; limit = 60; }
    function showSettings(page = 'appearance') {
        settingsPage = page; renderSettings();
        if (!$('#settings').open) $('#settings').showModal();
    }
    function selectRange(keys, set, key, checked, shift, previous) {
        const index = keys.indexOf(key), anchor = keys.indexOf(previous);
        if (index < 0) return key;
        const range = shift && anchor >= 0 ? keys.slice(Math.min(anchor, index), Math.max(anchor, index) + 1) : [key];
        for (const item of range) checked ? set.add(item) : set.delete(item);
        return key;
    }
    root.addEventListener('click', event => {
        const target = event.target;
        if (target.matches('[data-task-select]') && !model.loading) {
            lastSelected = selectRange(currentRows().map(task => task.key), selected, target.dataset.taskSelect, target.checked, event.shiftKey, lastSelected); renderMain(); return;
        }
        if (target.matches('[data-restore-select]') && !model.loading) {
            lastRestored = selectRange(ignoredRows().slice(0, ignoredLimit).map(row => row.key), selectedIgnored, target.dataset.restoreSelect, target.checked, event.shiftKey, lastRestored); renderSettings(); return;
        }
        const button = target.closest('button');
        if (!button || button.disabled) return;
        if (button.hasAttribute('data-refresh')) run(() => actions.refresh(button.dataset.refresh));
        else if (button.hasAttribute('data-ignore')) run(() => actions.ignore(button.dataset.ignore));
        else if (button.hasAttribute('data-restore')) run(() => actions.restore(button.dataset.restore));
        else if (button.dataset.tab) { tab = button.dataset.tab; resetSelection(); renderMain(true); }
        else if (button.hasAttribute('data-type')) { selectedType = button.dataset.type; resetSelection(); renderMain(true); }
        else if (button.dataset.settingPage) { settingsPage = button.dataset.settingPage; renderSettings(); }
        else if (button.id === 'settings-toggle') showSettings();
        else if (button.id === 'ignored-toggle') showSettings('ignored');
        else if (button.id === 'settings-close') $('#settings').close();
        else if (button.id === 'dismiss-error') { actionError = ''; renderNotices(); }
        else if (button.id === 'load-more') { limit += 60; renderMain(); }
        else if (button.id === 'ignored-more') { ignoredLimit += 60; renderSettings(); }
        else if (button.id === 'clear-filters') { selectedCourse = search = selectedType = ''; stateFilter = 'all'; $('#search').value = ''; resetSelection(); renderMain(true); }
        else if (button.id === 'ignore-selected') run(() => actions.ignoreMany([...selected]));
        else if (button.id === 'restore-selected') run(() => actions.restoreMany([...selectedIgnored]));
        else if (button.id === 'choose-import') $('#import-file').click();
        else if (button.id === 'export-settings') run(async () => {
            const result = await actions.exportSettings();
            if (!result || !result.data || typeof result.data !== 'object') throw new Error('没有可导出的配置');
            const url = URL.createObjectURL(new Blob([JSON.stringify(result.data, null, 2)], {type: 'application/json;charset=utf-8'}));
            const anchor = document.createElement('a');
            anchor.href = url; anchor.download = String(result.fileName || 'yuketang-settings.json').replace(/[\\/:*?"<>|]/g, '_');
            root.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
        else if (button.id === 'inspect-import') run(async () => {
            importReport = await actions.inspectImport($('#import-text').value);
            if (!importReport || typeof importReport !== 'object') throw new Error('配置检查未返回有效结果');
            $('#import-summary').textContent = `已检查：手动忽略 ${importReport.manualCount || 0} 项，恢复例外 ${importReport.restoredCount || 0} 项，忽略课程 ${importReport.courseCount || 0} 门，主题 ${importReport.theme || 'system'}。`;
            renderSettings();
        });
        else if (button.id === 'import-settings' && importReport && model.accountVerified && !model.loading) {
            if (window.confirm('确定用已检查的 JSON 覆盖本账号的仪表盘配置吗？官网学习记录不会改变。')) run(async () => { const saved = await actions.importSettings($('#import-text').value); if (saved === false) throw new Error('配置未完整导入，请核对设置及上方提示'); importReport = null; $('#import-summary').textContent = '配置已导入。'; renderSettings(); });
        }
    });
    $('#select-all').addEventListener('change', event => {
        if (model.loading) return;
        for (const task of currentRows()) event.target.checked ? selected.add(task.key) : selected.delete(task.key);
        lastSelected = null; renderMain();
    });
    $('#restore-all').addEventListener('change', event => {
        if (model.loading) return;
        for (const row of ignoredRows().slice(0, ignoredLimit)) event.target.checked ? selectedIgnored.add(row.key) : selectedIgnored.delete(row.key);
        lastRestored = null; renderSettings();
    });
    $('#course-filter').addEventListener('change', event => { selectedCourse = event.target.value; resetSelection(); renderMain(true); });
    $('#state-filter').addEventListener('change', event => { stateFilter = event.target.value; resetSelection(); renderMain(true); });
    $('#search').addEventListener('input', event => { search = event.target.value.trim().toLocaleLowerCase(); resetSelection(); renderMain(true); });
    for (const selector of ['#theme-select', '#theme-setting']) $(selector).addEventListener('change', event => switchTheme(event.target.value,event.target,event));
    $('#auto-ignore-expired').addEventListener('change', event => run(() => actions.setAutoIgnore('autoIgnoreExpired', event.target.checked)));
    $('#auto-ignore-completed').addEventListener('change', event => run(() => actions.setAutoIgnore('autoIgnoreCompleted', event.target.checked)));
    root.addEventListener('change', event => { if (event.target.matches('[data-course-visible]')) run(() => actions.setCourseIgnored(event.target.dataset.courseVisible, !event.target.checked)); });
    $('#import-text').addEventListener('input', () => { importReport = null; $('#import-summary').textContent = '内容已修改，请重新检查。'; renderSettings(); });
    $('#import-file').addEventListener('change', event => run(async () => {
        const file = event.target.files?.[0]; if (!file) return;
        if (file.size > 1024 * 1024) throw new Error('配置文件超过 1 MB，请检查文件是否正确');
        $('#import-text').value = await file.text(); importReport = null; $('#import-summary').textContent = '文件已读取，请检查配置。'; renderSettings();
    }));
    $('#settings').addEventListener('cancel', event => { event.preventDefault(); $('#settings').close(); });
    root.addEventListener('keydown', event => {
        const button = event.target.closest?.('[data-tab]');
        if (!button || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const tabs = [...root.querySelectorAll('[data-tab]')], index = tabs.indexOf(button);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault(); tabs[next].click(); root.querySelectorAll('[data-tab]')[next].focus();
    });
    document.addEventListener('keydown', event => {
        if (!host.hidden && !$('#settings').open && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#search').focus(); $('#search').select(); }
    });
    setInterval(() => { if (!host.hidden) renderMain(); }, 30000);
    render(model);
    return {render, setVisible(visible, fromRoute = false) {
        if (visible && fromRoute && nativeViewRequested) { requestedVisible = false; applyMode(); return; }
        requestedVisible = !!visible;
        if (visible) nativeViewRequested = false;
        syncNativeMount();
    }};
}


  if (document.getElementById('ykt-study-dashboard-v1')) return;
  const model = {loading: false, fatal: '', accountVerified: false, theme: 'system', profile: {name: '', university: ''}, courses: [], availableCourses: [], ignoredCourses: [], tasks: [], todoKeys: [], ignored: [], autoIgnored: [], autoIgnoreReasons: {}, autoIgnoreExpired: true, autoIgnoreCompleted: true, tasksUpdatedAt: null, progressUpdatedAt: null, updatedAt: null, refreshScope: 'all', coverage: '', issues: []};
  let accountKey = null, preferenceKey = null, statePrefix = null, preferences = parsePreferences(null), refreshStarted = 0, initialized = false, lastHome = false;
  const storageListeners = [];
  const courseInfoCache = new Map();
  let cachedAccount = null;
  const home = () => location.origin === ORIGIN && /^\/v2\/web\/index\/?$/.test(location.pathname);
  const ui = createDashboardUI({refresh, ignore: key => saveIgnore(key, true), restore: key => saveIgnore(key, false), ignoreMany: keys => saveMany(keys, true), restoreMany: keys => saveMany(keys, false), setAutoIgnore, setTheme, setCourseIgnored, exportSettings, inspectImport, importSettings});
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
    const theme = GM_getValue(`${statePrefix}theme`, 'system');
    const ignoredCourses = new Set();
    const taskPrefix = `${statePrefix}task:`, coursePrefix = `${statePrefix}course:`;
    for (const key of GM_listValues()) {
      if (key.startsWith(coursePrefix)) {
        const courseId = key.slice(coursePrefix.length);
        if (/^[1-9]\d*$/.test(courseId) && GM_getValue(key, false) === true) ignoredCourses.add(courseId);
        continue;
      }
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
    model.ignoredCourses = [...ignoredCourses];
    model.theme = ['system', 'light', 'dark'].includes(theme) ? theme : 'system';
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
  function writeRecords(records) {
    if (!statePrefix) return true;
    try {
      // Separate records prevent different tasks or switches from overwriting each other.
      for (const [suffix, value] of records) GM_setValue(`${statePrefix}${suffix}`, value);
      GM_setValue(`${statePrefix}changed`, `${Date.now()}:${Math.random()}`);
      return true;
    } catch {
      try { readStorageState(); } catch { /* Keep the visible warning if storage cannot be read either. */ }
      model.issues.push('部分设置可能未保存，请核对；可重新导入备份恢复');
      return false;
    }
  }
  function saveState(suffix, value) { return writeRecords([[suffix, value]]); }
  function latestSettings() {
    try { if (statePrefix) readStorageState(); return true; }
    catch { model.issues.push('无法读取最新设置，本次操作未保存'); paint(); return false; }
  }
  function setAutoIgnore(rule, enabled) {
    if (model.loading || !['autoIgnoreExpired', 'autoIgnoreCompleted'].includes(rule) || typeof enabled !== 'boolean' || !latestSettings()) return false;
    preferences[rule] = enabled;
    const saved = saveState(rule, enabled);
    paint();
    return saved;
  }
  function setTheme(theme) {
    if (theme === 'night') theme = 'system';
    if (model.loading || !['system', 'light', 'dark'].includes(theme) || !latestSettings()) return false;
    model.theme = theme;
    const saved = saveState('theme', theme);
    paint();
    return saved;
  }
  async function saveIgnore(key, ignored) { return saveMany([key], ignored); }
  async function saveMany(keys, ignored) {
    if (model.loading || !Array.isArray(keys) || keys.length > 10000 || !latestSettings()) return false;
    const tasks = new Map(model.tasks.map(task => [task.key, task]));
    const eligible = [...new Set(keys)].filter(key => typeof key === 'string' && /^\d+:\d+$/.test(key) && (ignored ? tasks.has(key) : model.ignored.includes(key) || model.autoIgnored.includes(key)));
    const manual = new Set(model.ignored), records = [];
    for (const key of eligible) {
      const task = tasks.get(key);
      ignored ? manual.add(key) : manual.delete(key);
      if (!ignored && task && autoIgnoreReasons(task, preferences, Date.now()).length) preferences.restored[key] = taskFingerprint(task);
      else delete preferences.restored[key];
      records.push([`task:${key}`, {manual: ignored, restored: preferences.restored[key] || null}]);
    }
    if (!records.length) return false;
    model.ignored = [...manual];
    const saved = writeRecords(records);
    paint();
    return saved;
  }
  async function setCourseIgnored(courseId, ignored) {
    courseId = id(courseId);
    if (model.loading || !statePrefix || typeof ignored !== 'boolean' || !latestSettings()) return false;
    if (ignored && !model.availableCourses.some(course => course.id === courseId)) return false;
    const courses = new Set(model.ignoredCourses);
    ignored ? courses.add(courseId) : courses.delete(courseId);
    model.ignoredCourses = [...courses];
    if (!saveState(`course:${courseId}`, ignored)) { paint(); return false; }
    if (ignored) {
      model.courses = model.courses.filter(course => course.id !== courseId);
      model.tasks = model.tasks.filter(task => task.courseId !== courseId);
      model.todoKeys = model.todoKeys.filter(key => !key.startsWith(`${courseId}:`));
      paint();
    } else await refresh('all', true);
    return true;
  }
  function settingsAccount() {
    if (model.loading || !statePrefix || !model.accountVerified) throw new Error('请等待账号与数据读取完成后再管理配置');
    if (!latestSettings()) throw new Error('无法读取本机设置');
    return id(accountKey.split(':').at(-1));
  }
  function exportSettings() {
    const account = settingsAccount();
    const day = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'}).format(Date.now());
    return {fileName: `yuketang-settings-${day}.json`, data: {format: 'yuketang-study-dashboard', version: 1, account, settings: {autoIgnoreExpired: preferences.autoIgnoreExpired, autoIgnoreCompleted: preferences.autoIgnoreCompleted, theme: model.theme, ignoredTasks: [...model.ignored], restored: {...preferences.restored}, ignoredCourses: [...model.ignoredCourses]}}};
  }
  function inspectImport(text) {
    const settings = parseSettingsImport(text, settingsAccount());
    return {manualCount: settings.ignoredTasks.length, restoredCount: Object.keys(settings.restored).length, courseCount: settings.ignoredCourses.length, theme: settings.theme};
  }
  async function importSettings(text) {
    const settings = parseSettingsImport(text, settingsAccount());
    const taskPrefix = `${statePrefix}task:`, coursePrefix = `${statePrefix}course:`;
    const taskKeys = new Set([...model.ignored, ...Object.keys(preferences.restored), ...settings.ignoredTasks, ...Object.keys(settings.restored)]);
    const courseKeys = new Set([...model.ignoredCourses, ...settings.ignoredCourses]);
    for (const key of GM_listValues()) {
      if (key.startsWith(taskPrefix) && /^\d+:\d+$/.test(key.slice(taskPrefix.length))) taskKeys.add(key.slice(taskPrefix.length));
      if (key.startsWith(coursePrefix) && /^[1-9]\d*$/.test(key.slice(coursePrefix.length))) courseKeys.add(key.slice(coursePrefix.length));
    }
    const manual = new Set(settings.ignoredTasks), courses = new Set(settings.ignoredCourses);
    const records = [['autoIgnoreExpired', settings.autoIgnoreExpired], ['autoIgnoreCompleted', settings.autoIgnoreCompleted], ['theme', settings.theme]];
    for (const key of taskKeys) records.push([`task:${key}`, {manual: manual.has(key), restored: manual.has(key) ? null : settings.restored[key] || null}]);
    for (const key of courseKeys) records.push([`course:${key}`, courses.has(key)]);
    const saved = writeRecords(records);
    if (saved) { readStorageState(); paint(); await refresh('all', true); }
    else paint();
    return saved;
  }
  function courseBase(entry) {
    const courseId = id(entry.classroom_id);
    const name = typeof entry.course?.name === 'string' ? entry.course.name : typeof entry.name === 'string' ? entry.name : '未命名课程';
    return {id: courseId, name, detailUrl: `${ORIGIN}/v2/web/studentLog/${courseId}`};
  }
  async function loadCourse(entry, scope, previous) {
    const baseCourse = courseBase(entry), old = previous?.courses.find(course => course.id === baseCourse.id);
    const readTasks = scope !== 'progress', readProgress = scope !== 'tasks';
    const progressWarning = warning => /^(进度[:：]|官网未返回有效课程进度)/.test(warning);
    const warnings = old ? old.warnings.filter(warning => scope === 'tasks' ? progressWarning(warning) : scope === 'progress' ? !progressWarning(warning) : false) : [];
    const course = {...baseCourse, progress: old?.progress || null, progressLoading: readProgress, progressStale: readProgress ? !!old?.progress : old?.progressStale || false, tasksStatus: readTasks ? 'loading' : old?.tasksStatus || 'not-loaded', progressStatus: readProgress ? 'loading' : old?.progressStatus || 'not-loaded', tasksUpdatedAt: old?.tasksUpdatedAt || previous?.tasksUpdatedAt || null, progressUpdatedAt: old?.progressUpdatedAt || previous?.progressUpdatedAt || null, warnings};
    model.courses.push(course);
    if (previous) paint();
    let info;
    try {
      const cached = courseInfoCache.get(course.id);
      if (cachedAccount && cached && cached.expiresAt > Date.now()) info = cached.value;
      else {
        info = await read(`/v2/api/web/classrooms/${course.id}`, {role: 5}, course);
        if (cachedAccount) courseInfoCache.set(course.id, {value: info, expiresAt: Date.now() + 120000});
      }
    } catch (error) {
      courseInfoCache.delete(course.id);
      course.progressLoading = false;
      if (readTasks) course.tasksStatus = old ? 'stale' : 'error';
      if (readProgress) course.progressStatus = old?.progress ? 'stale' : 'error';
      course.warnings.push(`课程信息：${error.message}${old ? '；保留上次读取结果' : ''}`);
      return;
    }
    if (model.ignoredCourses.includes(course.id)) {
      model.courses = model.courses.filter(item => item.id !== course.id);
      return;
    }
    const context = {id: course.id, universityId: info.uv_id};
    let sku;
    try { sku = id(info.sku_id || info.free_sku_id); }
    catch { courseInfoCache.delete(course.id); course.warnings.push('官网未提供课程资源标识，待办和进度无法读取'); }
    const base = sku ? `/c27/online_courseware/course/classroom/${course.id}/${sku}` : null;
    const jobs = [
      ['章节', () => read('/mooc-api/v1/lms/learn/course/chapter', {cid: course.id}, context)],
      ['完成状态', () => read('/mooc-api/v1/lms/learn/course/schedule', {cid: course.id, classroom_id: course.id, sign: info.course_sign, is_h5: true}, context)],
      ['待办', () => base ? read(`${base}/todo_list/`, {client_type: 'web'}, context) : Promise.reject(new Error('缺少资源标识'))],
    ];
    // Three courses share at most twelve in-flight reads. No retries or polling.
    const requests = readTasks ? jobs.map(([, job]) => job()) : [];
    const progressRequest = readProgress ? base ? read(`${base}/study_stat/`, {}, context) : Promise.reject(new Error('缺少资源标识')) : null;
    let tasksComplete = false;
    async function previewTodos() {
      const [result] = await Promise.allSettled([requests[2]]);
      if (tasksComplete || result.status !== 'fulfilled') return;
      let todos;
      try { todos = todoItems(result.value); } catch { return; }
      if (todos.some(item => number(item.type) === null || typeof item.name !== 'string')) return;
      const tasks = new Map(model.tasks.map(task => [task.key, task])), keys = new Set(model.todoKeys.filter(key => !key.startsWith(`${course.id}:`)));
      for (const item of todos) {
        if (number(item.type) === null || typeof item.name !== 'string') continue;
        let leafId;
        try { leafId = id(item.leaf_id); } catch { continue; }
        const task = {...taskFrom({id: leafId, name: String(item.name || '未命名任务'), leaf_type: item.type, start_time: item.publish_time_ts}, course, null, item), stale: false};
        tasks.set(task.key, task);
        keys.add(task.key);
      }
      model.tasks = [...tasks.values()];
      model.todoKeys = [...keys];
      model.coverage = '官方待办已先显示，其余课程数据继续读取中…';
      paint();
    }
    async function loadTasks() {
      const results = await Promise.allSettled(requests);
      tasksComplete = true;
      let failed = results.some(result => result.status === 'rejected');
      results.forEach((result, index) => { if (result.status === 'rejected') course.warnings.push(`${jobs[index][0]}：${result.reason.message}`); });
      const value = index => results[index].status === 'fulfilled' ? results[index].value : null;
      let leaves = [], schedules = null, todos = [], todoReliable = false;
      try { if (value(0)) leaves = chapterLeaves(value(0)); } catch (error) { failed = true; course.warnings.push(error.message); }
      if (value(1)) {
        if (value(1).leaf_schedules && typeof value(1).leaf_schedules === 'object' && !Array.isArray(value(1).leaf_schedules)) schedules = value(1).leaf_schedules;
        else { failed = true; course.warnings.push('完成状态结构已变化'); }
      }
      if (value(2)) {
        try { todos = todoItems(value(2)); todoReliable = true; }
        catch (error) { failed = true; course.warnings.push(error.message); }
      }
      if (failed) courseInfoCache.delete(course.id);
      const oldTasks = previous?.tasks.filter(task => task.courseId === course.id) || [];
      if (failed && oldTasks.length) {
        if (!todoReliable) model.todoKeys = model.todoKeys.filter(key => !key.startsWith(`${course.id}:`)).concat(previous.todoKeys.filter(key => key.startsWith(`${course.id}:`)));
        course.tasksStatus = 'stale';
        course.warnings.push('部分任务来源读取失败，保留带时间标记的上次结果');
      } else {
        const todoMap = new Map();
        for (const item of todos) {
          try { todoMap.set(id(item.leaf_id), item); } catch { course.warnings.push('部分待办缺少任务标识，未能展示'); }
        }
        const seen = new Set(), tasks = [], todoKeys = [];
        for (const leaf of leaves) {
          if (seen.has(String(leaf.id))) continue;
          seen.add(String(leaf.id));
          tasks.push({...taskFrom(leaf, course, schedules, todoMap.get(String(leaf.id))), stale: failed});
        }
        for (const [leafId, item] of todoMap) {
          const key = `${course.id}:${leafId}`;
          todoKeys.push(key);
          if (!seen.has(leafId)) {
            tasks.push({...taskFrom({id: leafId, name: String(item.name || '未命名任务'), leaf_type: item.type, start_time: item.publish_time_ts}, course, schedules, item), stale: failed});
            course.warnings.push('部分待办未出现在章节中，已保留；历史栏目可能不完整');
          }
        }
        model.tasks = model.tasks.filter(task => task.courseId !== course.id).concat(tasks);
        model.todoKeys = model.todoKeys.filter(key => !key.startsWith(`${course.id}:`)).concat(todoKeys);
        course.tasksStatus = failed ? 'error' : 'ready';
        if (!failed) course.tasksUpdatedAt = Date.now();
      }
      model.taskCoursesLoaded++;
      paint();
    }
    async function loadProgress() {
      const [result] = await Promise.allSettled([progressRequest]);
      course.progressLoading = false;
      const progress = result.status === 'fulfilled' ? progressFrom(result.value) : null;
      if (progress) {
        course.progress = progress;
        course.progressStale = false;
        course.progressStatus = 'ready';
        course.progressUpdatedAt = Date.now();
      } else {
        courseInfoCache.delete(course.id);
        course.progressStatus = old?.progress ? 'stale' : 'error';
        course.warnings.push(`进度：${result.status === 'rejected' ? result.reason.message : '官网未返回有效课程进度'}${old?.progress ? '；保留上次读取结果' : ''}`);
      }
      paint();
    }
    const branches = [];
    if (readTasks) branches.push(previewTodos(), loadTasks());
    if (readProgress) branches.push(loadProgress());
    const results = await Promise.allSettled(branches), failure = results.find(result => result.status === 'rejected');
    if (failure) {
      courseInfoCache.delete(course.id);
      if (course.tasksStatus === 'loading') course.tasksStatus = old ? 'stale' : 'error';
      if (course.progressStatus === 'loading') { course.progressLoading = false; course.progressStatus = old?.progress ? 'stale' : 'error'; }
      throw failure.reason;
    }
  }
  function snapshot() {
    if (!accountKey || !initialized) return null;
    return {account: accountKey, profile: {...model.profile}, courses: model.courses.map(course => ({...course, warnings: [...course.warnings], progress: course.progress ? {...course.progress} : null})), availableCourses: model.availableCourses.map(course => ({...course})), tasks: model.tasks.map(task => ({...task})), todoKeys: [...model.todoKeys], updatedAt: model.updatedAt, tasksUpdatedAt: model.tasksUpdatedAt, progressUpdatedAt: model.progressUpdatedAt};
  }
  async function refresh(scope = 'all', force = false) {
    if (model.loading || !home()) return;
    if (!force && Date.now() - refreshStarted < 5000) return;
    if (!['all', 'tasks', 'progress'].includes(scope)) scope = 'all';
    const previous = snapshot();
    refreshStarted = Date.now();
    model.refreshAvailableAt = refreshStarted + 5000;
    stopStorageListeners();
    accountKey = preferenceKey = statePrefix = null;
    preferences = parsePreferences(null);
    Object.assign(model, {loading: true, identityPending: true, fatal: '', accountVerified: false, refreshScope: scope, taskCoursesLoaded: 0, taskCoursesTotal: 0, profile: {name: '', university: ''}, courses: [], availableCourses: [], ignoredCourses: [], tasks: [], todoKeys: [], ignored: [], updatedAt: null, tasksUpdatedAt: null, progressUpdatedAt: null, coverage: '正在核对账号与当前课程…', issues: []});
    paint();
    let sameAccount = false;
    try {
      // Identity scopes local settings and supplies the displayed name.
      // Course metadata stays only in this tab for two minutes; learning data is fetched afresh.
      // No Cookies, credentials or course responses are persisted.
      const [userResult, listResult] = await Promise.allSettled([read('/v2/api/web/userinfo'), read('/v2/api/web/courses/list', {identity: 2})]);
      if (userResult.status === 'fulfilled') {
        const raw = userResult.value, user = Array.isArray(raw) ? raw[0] : raw;
        try {
          accountKey = `ykt-study-dashboard:ignored:v1:${id(user?.user_id)}`;
          preferenceKey = `ykt-study-dashboard:preferences:v1:${id(user?.user_id)}`;
          statePrefix = `ykt-study-dashboard:state:v2:${id(user?.user_id)}:`;
          bindStorage();
          model.accountVerified = true;
          model.profile.name = typeof user.name === 'string' ? user.name : '';
        } catch { stopStorageListeners(); accountKey = preferenceKey = statePrefix = null; preferences = parsePreferences(null); model.ignored = []; model.issues.push('无法读取本机忽略设置，本次仅保存在当前页面'); }
      } else model.issues.push('未能核对账号，忽略操作仅在当前页面生效');
      if (!accountKey || cachedAccount !== accountKey) courseInfoCache.clear();
      cachedAccount = accountKey;
      model.identityPending = false;
      sameAccount = !!accountKey && previous?.account === accountKey;
      if (!sameAccount) scope = 'all';
      model.refreshScope = scope;
      if (sameAccount) {
        model.profile = {...previous.profile, name: model.profile.name || previous.profile.name};
        model.tasks = previous.tasks.map(task => ({...task, stale: scope !== 'progress' || task.stale}));
        model.todoKeys = [...previous.todoKeys];
        model.updatedAt = previous.updatedAt;
        model.tasksUpdatedAt = previous.tasksUpdatedAt;
        model.progressUpdatedAt = previous.progressUpdatedAt;
      }
      if (listResult.status === 'rejected') throw listResult.reason;
      const entries = listResult.value.list;
      if (!Array.isArray(entries)) throw new Error('课程列表结构已变化');
      const validEntries = [];
      for (const entry of entries) {
        try { model.availableCourses.push(courseBase(entry)); validEntries.push(entry); }
        catch { model.issues.push('部分课程标识异常，无法读取'); }
      }
      const activeEntries = validEntries.filter(entry => !model.ignoredCourses.includes(String(entry.classroom_id)));
      const activeIds = new Set(activeEntries.map(entry => String(entry.classroom_id)));
      model.tasks = model.tasks.filter(task => activeIds.has(task.courseId));
      model.todoKeys = model.todoKeys.filter(key => activeIds.has(key.split(':')[0]));
      model.taskCoursesTotal = scope === 'progress' ? 0 : activeEntries.length;
      model.profile.university = entries.map(entry => entry.course?.university_name).find(name => typeof name === 'string' && name) || model.profile.university;
      let next = 0, loaded = 0;
      async function loadNext() {
        while (next < activeEntries.length && home()) {
          const entry = activeEntries[next++];
          if (model.ignoredCourses.includes(String(entry.classroom_id))) {
            if (scope !== 'progress') model.taskCoursesTotal--;
            continue;
          }
          try { await loadCourse(entry, scope, sameAccount ? previous : null); }
          catch (error) { model.issues.push(`部分课程未能读取：${error.message}`); }
          loaded++;
          model.coverage = `正在读取课程 ${loaded}/${activeEntries.length} 门；已取得的数据会先显示。`;
          paint();
        }
      }
      // Reuse a free slot immediately instead of waiting for a whole pair of courses.
      const workers = await Promise.allSettled([loadNext(), loadNext(), loadNext()]);
      workers.forEach(result => { if (result.status === 'rejected') model.issues.push(`部分课程未能读取：${result.reason.message}`); });
      if (next < activeEntries.length) model.issues.push('已离开首页，剩余课程未读取');
      if (scope !== 'progress' && model.courses.every(course => course.tasksStatus === 'ready')) model.tasksUpdatedAt = Date.now();
      if (scope !== 'tasks' && model.courses.every(course => course.progressStatus === 'ready')) model.progressUpdatedAt = Date.now();
      model.coverage = `当前「我听的课」${entries.length} 门；本机忽略课程 ${validEntries.filter(entry => model.ignoredCourses.includes(String(entry.classroom_id))).length} 门；不含归档课程。`;
      if (model.courses.some(course => course.tasksStatus === 'ready' || course.progressStatus === 'ready') || !activeEntries.length) model.updatedAt = Date.now();
      initialized = true;
    } catch (error) {
      courseInfoCache.clear(); cachedAccount = null;
      model.fatal = error.message;
      if (sameAccount && previous) {
        model.courses = previous.courses.map(course => ({...course, tasksStatus: scope !== 'progress' ? 'stale' : course.tasksStatus, progressStatus: scope !== 'tasks' ? 'stale' : course.progressStatus, progressLoading: false, progressStale: scope !== 'tasks' || course.progressStale}));
        model.availableCourses = previous.availableCourses;
        model.tasks = previous.tasks.map(task => ({...task, stale: scope !== 'progress' || task.stale}));
        model.todoKeys = previous.todoKeys;
        model.issues.push('刷新失败；以下为同账号上次读取结果，时间保持原值');
      }
    } finally { model.loading = false; model.identityPending = false; paint(); }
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
  GM_registerMenuCommand('刷新仪表盘数据', () => refresh('all'));
  checkRoute();
  setInterval(() => {
    checkRoute();
    // Crossing a deadline updates only local visibility; no network request is sent.
    if (home() && !model.loading && updateAutomaticIgnores()) ui.render(model);
  }, 1000);
})();
