'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'yuketang-list.user.js'), 'utf8');
const helpers = source.slice(source.indexOf('  const ORIGIN ='), source.indexOf('  // Network:'));
const helperContext = {URL, Date};
vm.createContext(helperContext);
vm.runInContext(`${helpers}\nthis.helpers = {parsePreferences, taskFingerprint, autoIgnoreReasons, automaticIgnores};`, helperContext);
const api = helperContext.helpers;
const plain = value => JSON.parse(JSON.stringify(value));
const now = 1800000000000;
const task = (key, values = {}) => ({key, due: null, start: null, completed: null, expired: false, ...values});

test('both rules default on; unknown or invalid states remain visible', () => {
  const preferences = api.parsePreferences(null);
  assert.deepEqual(plain(preferences), {autoIgnoreExpired: true, autoIgnoreCompleted: true, restored: {}});
  const tasks = [
    task('100:1'), task('100:2', {due: 0}), task('100:3', {due: 'yesterday'}),
    task('100:4', {completed: 'true'}), task('100:5', {due: now + 1, completed: false}),
  ];
  assert.deepEqual(plain(api.automaticIgnores(tasks, [], preferences, now)), {keys: [], reasons: {}});
});

test('deadline boundary, official expiration without date and completed history are all ignored', () => {
  const preferences = api.parsePreferences({});
  const tasks = [
    task('100:1', {due: now - 1}), task('100:2', {due: now}),
    task('100:3', {expired: true}), task('100:4', {completed: true}),
    task('100:5', {due: now - 1, completed: true}),
  ];
  const result = plain(api.automaticIgnores(tasks, [], preferences, now));
  assert.deepEqual(result.keys, tasks.map(item => item.key));
  assert.equal(result.reasons['100:3'], '已过期');
  assert.equal(result.reasons['100:4'], '已完成');
  assert.equal(result.reasons['100:5'], '已过期、已完成');
});

test('the switches are independent and automatic results never mutate manual ignores', () => {
  const tasks = [task('100:1', {due: now}), task('100:2', {completed: true}), task('100:3', {completed: true})];
  const manual = ['100:3'];
  const preferences = api.parsePreferences({autoIgnoreExpired: false});
  assert.deepEqual(plain(api.automaticIgnores(tasks, manual, preferences, now).keys), ['100:2']);
  preferences.autoIgnoreExpired = true;
  preferences.autoIgnoreCompleted = false;
  assert.deepEqual(plain(api.automaticIgnores(tasks, manual, preferences, now).keys), ['100:1']);
  preferences.autoIgnoreExpired = false;
  assert.deepEqual(plain(api.automaticIgnores(tasks, manual, preferences, now).keys), []);
  assert.deepEqual(manual, ['100:3']);
});

test('restore exceptions match the exact state and expire when relevant task state changes', () => {
  const original = task('100:1', {due: now - 1000, start: now - 2000, completed: true});
  const preferences = api.parsePreferences({restored: {'100:1': api.taskFingerprint(original)}});
  assert.deepEqual(plain(api.automaticIgnores([original], [], preferences, now).keys), []);
  for (const changes of [{due: now - 500}, {start: now - 3000}, {completed: false}, {expired: true}]) {
    assert.deepEqual(plain(api.automaticIgnores([{...original, ...changes}], [], preferences, now).keys), ['100:1']);
  }
  const changedTitle = {...original, title: 'Renamed task'};
  assert.deepEqual(plain(api.automaticIgnores([changedTitle], [], preferences, now).keys), []);
});

test('saved preference parsing rejects malformed exception records', () => {
  const parsed = api.parsePreferences({autoIgnoreExpired: false, autoIgnoreCompleted: false, restored: {
    '100:1': '[1,null,false,true]', invalid: 'anything', '100:2': {}, '100:3': 'x'.repeat(200),
  }});
  assert.deepEqual(plain(parsed), {autoIgnoreExpired: false, autoIgnoreCompleted: false, restored: {'100:1': '[1,null,false,true]'}});
  assert.deepEqual(plain(api.parsePreferences({restored: []}).restored), {});
});

const storageHubs = new WeakMap();
function runtime({account = '101', store = new Map(), courseIds = [100], heldCourses = [], heldPaths = [], todoItems = []} = {}) {
  let clock = now;
  let completion = false;
  let due = now - 1000;
  let currentAccount = account, holdNetwork = false;
  const pendingRequests = [];
  const heldCourseIds = new Set(heldCourses.map(String));
  const heldPathnames = new Set(heldPaths), responseStatuses = new Map();
  let courseInfo = {free_sku_id: 200, course_sign: 'example', uv_id: 300};
  const activeCourses = new Set(), courseResponses = new Map();
  let maxActiveCourses = 0;
  const inFlightRequests = new Set();
  let maxInFlightRequests = 0;
  const requestCourse = url => url.pathname.match(/^\/v2\/api\/web\/classrooms\/(\d+)$/)?.[1]
    || url.pathname.match(/^\/c27\/online_courseware\/course\/classroom\/(\d+)\//)?.[1] || url.searchParams.get('cid');
  const owner = Symbol('tab');
  if (!storageHubs.has(store)) storageHubs.set(store, {listeners: new Map(), tabs: new Map(), nextId: 1});
  const hub = storageHubs.get(store);
  const cache = new Map([...store].map(([key,value]) => [key,plain(value)]));
  hub.tabs.set(owner, cache);
  const requests = [];
  const writes = [];
  const timers = [];
  const accountKey = `ykt-study-dashboard:ignored:v1:${account}`;
  const preferenceKey = `ykt-study-dashboard:preferences:v1:${account}`;
  const statePrefix = `ykt-study-dashboard:state:v2:${account}:`;
  const fixture = pathname => {
    if (pathname === '/v2/api/web/userinfo') return {errcode: 0, data: [{user_id: currentAccount, name: 'Example student'}]};
    if (pathname === '/v2/api/web/courses/list') return {errcode: 0, data: {list: courseIds.map(classroom_id => ({classroom_id, course: {name: 'Example course', university_name: 'Example university'}}))}};
    if (/^\/v2\/api\/web\/classrooms\/\d+$/.test(pathname)) return {errcode: 0, data: courseInfo};
    if (pathname.endsWith('/chapter')) return {success: true, data: {course_chapter: [{section_leaf_list: [
      {id: 1, name: 'Expired task', leaf_type: 6, score_deadline: due},
      {id: 2, name: 'Completed task', leaf_type: 5},
      {id: 3, name: 'Unknown task', leaf_type: 3},
      {id: 4, name: 'Manual task', leaf_type: 6},
      {id: 5, name: 'Future task', leaf_type: 6, score_deadline: now + 20000},
    ]}]} };
    if (pathname.endsWith('/schedule')) return {success: true, data: {leaf_schedules: {1: completion ? 1 : 0, 2: 1, 4: 0, 5: 0}}};
    if (pathname.endsWith('/todo_list/')) return {success: true, data: {result: todoItems, count: {total: todoItems.length}}};
    if (pathname.endsWith('/study_stat/')) return {success: true, data: {study_progress: 40, unit_progress: {completed: 2, total: 5}}};
    throw new Error(`Unexpected path ${pathname}`);
  };
  const respond = (details, status = 200) => {
    inFlightRequests.delete(details);
    const url = new URL(details.url), courseId = requestCourse(url);
    if (courseId) {
      if (/^\/v2\/api\/web\/classrooms\//.test(url.pathname)) {
        if (status !== 200) activeCourses.delete(courseId);
      } else {
        courseResponses.set(courseId, (courseResponses.get(courseId) || 0) + 1);
        if (courseResponses.get(courseId) === 4) activeCourses.delete(courseId);
      }
    }
    details.onload({status, finalUrl: url.href, responseText: JSON.stringify(status === 200 ? fixture(url.pathname) : {})});
  };
  const context = {
    URL, console,
    Date: class extends Date {static now() {return clock;}},
    document: {getElementById() {return null;}},
    location: {origin: 'https://www.yuketang.cn', pathname: '/v2/web/index'},
    setInterval(callback) {timers.push(callback); return timers.length;},
    __menus: {},
    __visibility: [],
    GM_registerMenuCommand(name, callback) {context.__menus[name] = callback;},
    GM_getValue(key, fallback) {return cache.has(key) ? plain(cache.get(key)) : fallback;},
    GM_listValues() {return [...cache.keys()];},
    GM_setValue(key, value) {
      const oldValue = cache.has(key) ? plain(cache.get(key)) : undefined;
      const data = plain(value);
      cache.set(key, data);
      store.set(key, data);
      writes.push({key, value: data});
      // Native Tampermonkey reads each page's cache. Its own callbacks fire synchronously.
      if (JSON.stringify(oldValue) !== JSON.stringify(data)) {
        for (const listener of hub.listeners.values()) {
          if (listener.owner === owner && listener.key === key) listener.callback(key, oldValue, plain(data), false);
        }
      }
      for (const [remoteOwner, remoteCache] of hub.tabs) {
        if (remoteOwner === owner) continue;
        // All remote values reach that page's cache before its matching key callbacks run.
        // A write before delivery still sees stale values, even if GM_getValue is called again.
        queueMicrotask(() => {
          const previous = remoteCache.has(key) ? plain(remoteCache.get(key)) : undefined;
          remoteCache.set(key, plain(data));
          if (JSON.stringify(previous) === JSON.stringify(data)) return;
          for (const listener of hub.listeners.values()) {
            if (listener.owner === remoteOwner && listener.key === key) listener.callback(key, previous, plain(data), true);
          }
        });
      }
    },
    GM_addValueChangeListener(key, callback) {
      const listenerId = hub.nextId++;
      hub.listeners.set(listenerId, {key, callback, owner});
      return listenerId;
    },
    GM_removeValueChangeListener(listenerId) {hub.listeners.delete(listenerId);},
    GM_xmlhttpRequest(details) {
      requests.push({method: details.method, url: details.url});
      inFlightRequests.add(details);
      maxInFlightRequests = Math.max(maxInFlightRequests, inFlightRequests.size);
      const url = new URL(details.url);
      const courseId = requestCourse(url);
      if (/^\/v2\/api\/web\/classrooms\//.test(url.pathname)) {
        activeCourses.add(courseId);
        courseResponses.set(courseId, 0);
        maxActiveCourses = Math.max(maxActiveCourses, activeCourses.size);
      }
      if (holdNetwork || heldCourseIds.has(courseId) || heldPathnames.has(url.pathname)) {pendingRequests.push(details); return;}
      respond(details, responseStatuses.get(url.pathname) || 200);
    },
    __renders: 0,
  };
  vm.createContext(context);
  const uiStart = source.indexOf('function createDashboardUI(');
  const uiEnd = source.indexOf("\n  if (document.getElementById('ykt-study-dashboard-v1')) return;", uiStart);
  assert.ok(uiStart > 0 && uiEnd > uiStart, 'Production UI boundary is present');
  const stubUI = `function createDashboardUI(actions) {
    globalThis.__actions = actions;
    return {render(model) {globalThis.__model = JSON.parse(JSON.stringify(model)); globalThis.__renders++;}, setVisible(value, fromRoute) {globalThis.__visible = value; globalThis.__visibility.push([value, !!fromRoute]);}};
  }\n`;
  vm.runInContext(source.slice(0, uiStart) + stubUI + source.slice(uiEnd), context);
  return {
    context, store, requests, writes, accountKey, preferenceKey, statePrefix,
    model: () => plain(context.__model),
    actions: context.__actions,
    tick(ms) {clock += ms; for (const callback of timers) callback();},
    changeTask({nextCompletion = completion, nextDue = due}) {completion = nextCompletion; due = nextDue;},
    changeAccount(value) {currentAccount = value;},
    changeCourseInfo(value) {courseInfo = {...courseInfo, ...value};},
    setStatus(pathname, status) {responseStatuses.set(pathname, status);},
    holdPath(pathname) {heldPathnames.add(pathname);},
    releasePath(pathname, status = 200) {
      heldPathnames.delete(pathname);
      for (const details of pendingRequests.filter(details => new URL(details.url).pathname === pathname)) {
        pendingRequests.splice(pendingRequests.indexOf(details), 1);
        respond(details, status);
      }
    },
    holdRequests() {holdNetwork = true;},
    releaseRequests(status = 200) {
      holdNetwork = false;
      for (const details of pendingRequests.splice(0)) respond(details, status);
    },
    releaseCourse(courseId, status = 200) {
      heldCourseIds.delete(String(courseId));
      for (const details of pendingRequests.filter(details => requestCourse(new URL(details.url)) === String(courseId))) {
        pendingRequests.splice(pendingRequests.indexOf(details), 1);
        respond(details, status);
      }
    },
    releaseOneRequest(status = 200) {
      const details = pendingRequests.shift();
      assert.ok(details, 'A held request is available');
      respond(details, status);
    },
    activeCourses: () => [...activeCourses],
    maxActiveCourses: () => maxActiveCourses,
    inFlightRequests: () => inFlightRequests.size,
    maxInFlightRequests: () => maxInFlightRequests,
    listeners() {return [...hub.listeners.values()].filter(listener => listener.owner === owner);},
    async flushStorageEvents() {for (let i = 0; i < 4; i++) await Promise.resolve();},
    async flushRequests() {for (let i = 0; i < 30; i++) await Promise.resolve();},
    async settled() {
      for (let attempt = 0; attempt < 100; attempt++) {
        await Promise.resolve();
        if (context.__model && !context.__model.loading && context.__model.updatedAt) return;
      }
      throw new Error('Mock runtime did not finish loading');
    },
  };
}

test('runtime preserves legacy manual ignores and supports restore/reload/state changes', async () => {
  const store = new Map([['ykt-study-dashboard:ignored:v1:101', ['100:4']]]);
  const app = runtime({store});
  await app.settled();
  assert.deepEqual(app.model().ignored, ['100:4']);
  assert.deepEqual(app.model().autoIgnored, ['100:1', '100:2']);
  assert.equal(app.model().tasks.find(item => item.key === '100:3').completed, null);
  const progress = app.model().courses[0].progress;
  await app.actions.restore('100:1');
  assert.deepEqual(app.model().autoIgnored, ['100:2']);
  assert.deepEqual(store.get(app.accountKey), ['100:4']);
  assert.equal(typeof store.get(`${app.statePrefix}task:100:1`).restored, 'string');
  assert.equal(store.has(app.preferenceKey), false, 'Legacy preferences remain read-only');
  const reloaded = runtime({store});
  await reloaded.settled();
  assert.deepEqual(reloaded.model().autoIgnored, ['100:2']);
  reloaded.actions.setAutoIgnore('autoIgnoreCompleted', false);
  assert.deepEqual(reloaded.model().autoIgnored, []);
  assert.deepEqual(reloaded.model().ignored, ['100:4']);
  reloaded.actions.setAutoIgnore('autoIgnoreCompleted', true);
  await reloaded.actions.restore('100:4');
  assert.deepEqual(reloaded.model().ignored, []);
  assert.deepEqual(store.get(reloaded.accountKey), ['100:4'], 'A per-task override preserves legacy storage');
  assert.deepEqual(store.get(`${app.statePrefix}task:100:4`), {manual:false,restored:null});
  reloaded.changeTask({nextCompletion: true});
  reloaded.tick(6000);
  await reloaded.actions.refresh();
  await reloaded.settled();
  assert.deepEqual(reloaded.model().autoIgnored, ['100:1', '100:2']);
  assert.deepEqual(reloaded.model().courses[0].progress, progress);
  assert.ok(reloaded.requests.every(request => request.method === 'GET'));
  assert.ok(reloaded.requests.every(request => !/submit|check.?in|heartbeat|finish|clear/.test(new URL(request.url).pathname)));
});

test('runtime settings and restoration stay isolated between accounts', async () => {
  const store = new Map();
  const first = runtime({store, account: '101'});
  await first.settled();
  first.actions.setAutoIgnore('autoIgnoreExpired', false);
  await first.actions.restore('100:2');
  const second = runtime({store, account: '102'});
  await second.settled();
  assert.equal(first.model().autoIgnoreExpired, false);
  assert.equal(second.model().autoIgnoreExpired, true);
  assert.deepEqual(second.model().autoIgnored, ['100:1', '100:2']);
  assert.ok(first.writes.every(write => write.key.startsWith(first.statePrefix)));
  assert.ok(second.writes.every(write => write.key.startsWith(second.statePrefix)));
});

test('crossing a deadline updates local visibility without another request', async () => {
  const app = runtime();
  await app.settled();
  const requestCount = app.requests.length;
  assert.ok(!app.model().autoIgnored.includes('100:5'));
  app.tick(20000);
  assert.ok(app.model().autoIgnored.includes('100:5'));
  assert.equal(app.requests.length, requestCount);
  assert.deepEqual(app.model().ignored, []);
});

test('native per-page caches retain different task writes before remote notifications arrive', async () => {
  const store = new Map();
  const first = runtime({store}), second = runtime({store}), otherAccount = runtime({store, account: '102'});
  await Promise.all([first.settled(), second.settled(), otherAccount.settled()]);
  const progress = first.model().courses[0].progress;
  const firstWrite = first.actions.ignore('100:4');
  assert.equal(second.context.GM_getValue(`${first.statePrefix}task:100:4`, null), null, 'Remote cache is still stale before delivery');
  assert.ok(!second.context.GM_listValues().includes(`${first.statePrefix}task:100:4`));
  const secondWrite = second.actions.ignore('100:3');
  await Promise.all([firstWrite, secondWrite]);
  await first.flushStorageEvents();
  assert.deepEqual(store.get(`${first.statePrefix}task:100:4`), {manual:true,restored:null});
  assert.deepEqual(store.get(`${first.statePrefix}task:100:3`), {manual:true,restored:null});
  assert.deepEqual(first.model().ignored.sort(), ['100:3','100:4']);
  assert.deepEqual(second.model().ignored.sort(), ['100:3','100:4']);
  assert.equal(store.has(first.accountKey), false, 'No legacy array is overwritten');
  assert.deepEqual(otherAccount.model().ignored, []);

  const restored = first.actions.restore('100:1');
  second.actions.setAutoIgnore('autoIgnoreCompleted', false);
  await restored;
  await first.flushStorageEvents();
  assert.equal(typeof store.get(`${first.statePrefix}task:100:1`).restored, 'string');
  assert.equal(store.get(`${first.statePrefix}autoIgnoreCompleted`), false);
  assert.equal(store.has(first.preferenceKey), false, 'No legacy preference bundle is overwritten');
  for (const app of [first, second]) {
    assert.equal(app.model().autoIgnoreCompleted, false);
    assert.ok(!app.model().autoIgnored.includes('100:1'));
    assert.deepEqual(app.model().courses[0].progress, progress);
  }
  assert.equal(otherAccount.model().autoIgnoreCompleted, true);
  assert.deepEqual(otherAccount.model().autoIgnored, ['100:1','100:2']);
  first.actions.setAutoIgnore('autoIgnoreExpired', false);
  second.actions.setAutoIgnore('autoIgnoreCompleted', true);
  await first.flushStorageEvents();
  assert.equal(store.get(`${first.statePrefix}autoIgnoreExpired`), false);
  assert.equal(store.get(`${first.statePrefix}autoIgnoreCompleted`), true);
  for (const app of [first,second]) {
    assert.equal(app.model().autoIgnoreExpired, false);
    assert.equal(app.model().autoIgnoreCompleted, true);
    assert.ok(!app.model().autoIgnored.includes('100:1'), 'Changing a rule preserves the other tab restoration');
  }
});

test('new task and rule records overlay legacy settings without rewriting the legacy baseline', async () => {
  const prefix = 'ykt-study-dashboard:state:v2:101:';
  const legacyManual = ['100:4'];
  const legacyPreferences = {autoIgnoreExpired:false,autoIgnoreCompleted:true,restored:{'100:2':'[null,null,false,true]'}};
  const store = new Map([
    ['ykt-study-dashboard:ignored:v1:101', legacyManual],
    ['ykt-study-dashboard:preferences:v1:101', legacyPreferences],
    [`${prefix}autoIgnoreExpired`, true], [`${prefix}autoIgnoreCompleted`, false],
    [`${prefix}task:100:4`, {manual:false,restored:null}],
    [`${prefix}task:100:3`, {manual:true,restored:'discarded because manual wins'}],
    [`${prefix}task:100:2`, {manual:false,restored:null}],
    [`${prefix}task:invalid`, {manual:true}],
    [`${prefix}task:100:5`, {manual:'yes',restored:null}],
  ]);
  const app = runtime({store});
  await app.settled();
  assert.deepEqual(app.model().ignored, ['100:3']);
  assert.equal(app.model().autoIgnoreExpired, true);
  assert.equal(app.model().autoIgnoreCompleted, false);
  assert.deepEqual(app.model().autoIgnored, ['100:1']);
  app.actions.setAutoIgnore('autoIgnoreCompleted', true);
  assert.deepEqual(app.model().autoIgnored, ['100:1','100:2']);
  assert.deepEqual(store.get(app.accountKey), legacyManual);
  assert.deepEqual(store.get(app.preferenceKey), legacyPreferences);
  assert.ok(app.writes.every(write => write.key.startsWith(prefix)));
  const reloaded = runtime({store});
  await reloaded.settled();
  assert.deepEqual(reloaded.model().ignored, ['100:3']);
  assert.deepEqual(reloaded.model().autoIgnored, ['100:1','100:2']);
});

test('pending or failed identity refresh cannot write or receive stale account settings', async () => {
  const oldKey = 'ykt-study-dashboard:ignored:v1:101';
  const store = new Map([[oldKey, ['100:4']]]);
  const app = runtime({store}), oldAccountTab = runtime({store});
  await Promise.all([app.settled(), oldAccountTab.settled()]);
  const oldListeners = app.listeners();
  assert.equal(oldListeners.length, 3);
  app.changeAccount('102');
  app.holdRequests();
  app.tick(6000);
  const refresh = app.actions.refresh();
  assert.equal(app.model().loading, true);
  assert.deepEqual(app.model().ignored, []);
  assert.equal(app.listeners().length, 0);
  const writesBefore = app.writes.length;
  await app.actions.restore('100:4');
  await app.actions.ignore('100:3');
  app.actions.setAutoIgnore('autoIgnoreExpired', false);
  assert.equal(app.writes.length, writesBefore);

  oldAccountTab.actions.setAutoIgnore('autoIgnoreCompleted', false);
  await oldAccountTab.actions.ignore('100:3');
  await app.flushStorageEvents();
  for (const listener of oldListeners) {
    listener.callback(listener.key, undefined, listener.key === oldKey ? ['100:1'] : {autoIgnoreCompleted: false}, true);
  }
  assert.deepEqual(app.model().ignored, []);
  assert.equal(app.model().autoIgnoreCompleted, true);

  app.releaseRequests(403);
  await refresh;
  assert.equal(app.model().loading, false);
  assert.match(app.model().fatal, /HTTP 403/);
  await app.actions.restore('100:4');
  app.actions.setAutoIgnore('autoIgnoreExpired', false);
  assert.equal(app.writes.length, writesBefore);
  assert.deepEqual(store.get(oldKey), ['100:4']);
  assert.deepEqual(store.get(`${oldAccountTab.statePrefix}task:100:3`), {manual:true,restored:null});

  app.tick(6000);
  await app.actions.refresh();
  await app.settled();
  assert.equal(app.listeners().length, 3);
  assert.deepEqual(app.model().ignored, []);
  assert.equal(app.model().autoIgnoreCompleted, true);
  await app.actions.ignore('100:4');
  assert.ok(app.writes.slice(writesBefore).every(write => write.key.startsWith('ykt-study-dashboard:state:v2:102:')));
  assert.deepEqual(store.get(oldKey), ['100:4']);
  oldAccountTab.actions.setAutoIgnore('autoIgnoreExpired', false);
  await app.flushStorageEvents();
  assert.equal(app.model().autoIgnoreExpired, true);
});

test('failed storage reads never overwrite settings with cached state', async () => {
  const app = runtime();
  await app.settled();
  const original = plain(app.model());
  app.context.GM_getValue = () => {throw new Error('Storage unavailable');};
  app.actions.setAutoIgnore('autoIgnoreCompleted', false);
  await app.actions.ignore('100:4');
  assert.equal(app.writes.length, 0);
  assert.equal(app.model().autoIgnoreCompleted, original.autoIgnoreCompleted);
  assert.deepEqual(app.model().ignored, original.ignored);
  assert.ok(app.model().issues.some(issue => issue.includes('无法读取最新')));
});

test('homepage opens automatically and explicit menu display overrides native view selection', async () => {
  const app = runtime();
  await app.settled();
  assert.equal(app.context.__visible, true);
  assert.deepEqual(plain(app.context.__visibility.at(-1)), [true, true]);
  assert.deepEqual(app.model().profile, {name: 'Example student', university: 'Example university'});
  app.context.location.pathname = '/v2/web/cloud';
  app.tick(1000);
  assert.equal(app.context.__visible, false);
  app.context.location.pathname = '/v2/web/index';
  app.tick(6000);
  await app.settled();
  assert.deepEqual(plain(app.context.__visibility.at(-1)), [true, true]);
  app.context.__menus['显示学习仪表盘']();
  assert.deepEqual(plain(app.context.__visibility.at(-1)), [true, false]);
});

const startedCourses = app => app.requests.flatMap(request => {
  const match = new URL(request.url).pathname.match(/^\/v2\/api\/web\/classrooms\/(\d+)$/);
  return match ? [match[1]] : [];
});

test('a completed course frees its slot without waiting for the other courses', async () => {
  const app = runtime({courseIds: [100, 101, 102, 103], heldCourses: [100, 101, 102, 103]});
  await app.flushRequests();
  assert.deepEqual(startedCourses(app), ['100', '101', '102']);
  assert.deepEqual(app.activeCourses(), ['100', '101', '102']);

  app.releaseCourse(101);
  await app.flushRequests();
  assert.deepEqual(startedCourses(app), ['100', '101', '102', '103']);
  assert.deepEqual(app.activeCourses(), ['100', '102', '103']);
  assert.equal(app.model().loading, true);
  assert.equal(app.model().courses.find(course => course.id === '101').progress.percent, 40);
  assert.equal(app.maxActiveCourses(), 3);

  app.releaseCourse(102);
  app.releaseCourse(103);
  await app.flushRequests();
  assert.deepEqual(app.activeCourses(), ['100']);
  app.releaseCourse(100);
  await app.settled();
  assert.equal(app.model().tasks.length, 20);
  assert.equal(app.requests.length, 22);
  assert.equal(new Set(app.requests.map(request => request.url)).size, app.requests.length, 'Each read is issued once per refresh');
  assert.equal(app.maxActiveCourses(), 3);
});

test('a failed course frees its slot and does not prevent the remaining courses from loading', async () => {
  const app = runtime({courseIds: [100, 101, 102, 103], heldCourses: [100, 101, 102, 103]});
  await app.flushRequests();
  app.releaseCourse(101, 503);
  await app.flushRequests();
  assert.deepEqual(startedCourses(app), ['100', '101', '102', '103']);
  assert.deepEqual(app.activeCourses(), ['100', '102', '103']);
  app.releaseCourse(102);
  app.releaseCourse(103);
  app.releaseCourse(100);
  await app.settled();
  assert.equal(app.model().fatal, '');
  assert.ok(app.model().courses.find(course => course.id === '101').warnings.some(warning => warning.includes('HTTP 503')));
  assert.equal(app.model().tasks.length, 15);
  assert.equal(app.requests.length, 18);
  assert.equal(new Set(app.requests.map(request => request.url)).size, app.requests.length);
  assert.equal(app.maxActiveCourses(), 3);
});

test('leaving the homepage stops idle workers from starting queued courses', async () => {
  const app = runtime({courseIds: [100, 101, 102, 103], heldCourses: [100, 101, 102, 103]});
  await app.flushRequests();
  app.context.location.pathname = '/v2/web/cloud';
  app.releaseCourse(101);
  await app.flushRequests();
  assert.deepEqual(startedCourses(app), ['100', '101', '102']);
  assert.deepEqual(app.activeCourses(), ['100', '102']);
  app.releaseCourse(100);
  app.releaseCourse(102);
  await app.settled();
  assert.deepEqual(startedCourses(app), ['100', '101', '102']);
  assert.equal(app.requests.length, 17);
  assert.equal(app.maxActiveCourses(), 3);
});

for (const status of [200, 503]) {
  test(`three courses keep at most twelve reads in flight and finish a course before replacing it after HTTP ${status}`, async () => {
    const app = runtime({courseIds: [100, 101, 102, 103], heldCourses: [100, 101, 102, 103]});
    await app.flushRequests();
    app.holdRequests();
    for (const courseId of [100, 101, 102]) app.releaseCourse(courseId);
    await app.flushRequests();
    assert.equal(app.requests.length, 17, 'Two account reads, three course details and twelve dispatched subreads');
    assert.equal(app.inFlightRequests(), 12);
    assert.equal(app.maxInFlightRequests(), 12);

    app.releaseOneRequest(status);
    await app.flushRequests();
    assert.equal(app.requests.length, 17, 'One finished subread does not start a fourth course');
    assert.equal(app.inFlightRequests(), 11);
    assert.deepEqual(startedCourses(app), ['100', '101', '102']);
    app.releaseCourse(100);
    await app.flushRequests();
    assert.deepEqual(startedCourses(app), ['100', '101', '102', '103']);
    assert.equal(app.requests.length, 18, 'All four subreads finish before the next course starts');
    assert.equal(app.inFlightRequests(), 9, 'Eight remaining subreads and the fourth course detail are in flight');

    app.releaseRequests();
    await app.flushRequests();
    app.releaseCourse(103);
    await app.settled();
    assert.equal(app.model().fatal, '');
    if (status === 503) assert.ok(app.model().courses.some(course => course.warnings.some(warning => warning.includes('HTTP 503'))));
    assert.equal(app.requests.length, 22);
    assert.equal(new Set(app.requests.map(request => request.url)).size, 22, 'No read is retried or duplicated');
    assert.equal(app.inFlightRequests(), 0);
    assert.equal(app.maxInFlightRequests(), 12);
    assert.equal(app.maxActiveCourses(), 3);
  });
}

test('refresh exposes its five-second availability time without issuing reads during cooldown', async () => {
  const app = runtime();
  await app.settled();
  assert.equal(app.model().refreshAvailableAt, now + 5000);
  const count = app.requests.length;
  await app.actions.refresh();
  app.tick(4999);
  await app.actions.refresh();
  assert.equal(app.requests.length, count);
  app.tick(1);
  await app.actions.refresh();
  await app.settled();
  assert.equal(app.requests.length, count * 2 - 1, 'The second refresh reuses only course base information');
  assert.equal(app.model().refreshAvailableAt, now + 10000);
});

const requestCount = (app, pathname) => app.requests.filter(request => new URL(request.url).pathname === pathname).length;
const detailPath = '/v2/api/web/classrooms/100';
const progressPath = '/c27/online_courseware/course/classroom/100/200/study_stat/';

test('same-account refresh reuses only course base information and fetches all learning data again', async () => {
  const app = runtime();
  await app.settled();
  assert.equal(app.requests.length, 7);
  const firstCount = app.requests.length;
  app.changeTask({nextCompletion: true, nextDue: now + 100000});
  app.tick(6000);
  await app.actions.refresh();
  await app.settled();
  assert.equal(app.requests.length - firstCount, 6);
  assert.equal(requestCount(app, detailPath), 1);
  for (const pathname of ['/v2/api/web/userinfo', '/v2/api/web/courses/list',
    '/mooc-api/v1/lms/learn/course/chapter', '/mooc-api/v1/lms/learn/course/schedule',
    '/c27/online_courseware/course/classroom/100/200/todo_list/', progressPath]) {
    assert.equal(requestCount(app, pathname), 2, `${pathname} stays fresh`);
  }
  assert.equal(app.model().tasks.find(item => item.key === '100:1').completed, true);
  assert.equal(app.model().tasks.find(item => item.key === '100:1').due, now + 100000);
  assert.equal(app.writes.length, 0, 'Course base information is never persisted to userscript storage');
});

test('course base information expires at 120 seconds and cache hits do not extend its lifetime', async () => {
  const app = runtime();
  await app.settled();
  app.tick(6000);
  await app.actions.refresh();
  assert.equal(requestCount(app, detailPath), 1);
  app.changeCourseInfo({free_sku_id: 201, course_sign: 'renewed'});
  app.tick(114000);
  await app.actions.refresh();
  await app.settled();
  assert.equal(requestCount(app, detailPath), 2);
  assert.equal(requestCount(app, '/c27/online_courseware/course/classroom/100/201/study_stat/'), 1);
  assert.equal(new URL(app.requests.findLast(request => new URL(request.url).pathname.endsWith('/schedule')).url).searchParams.get('sign'), 'renewed');
});

test('a changed account cannot reuse course base information from the previous account', async () => {
  const app = runtime();
  await app.settled();
  app.changeAccount('102');
  app.changeCourseInfo({free_sku_id: 201, course_sign: 'other-account'});
  app.tick(6000);
  await app.actions.refresh();
  await app.settled();
  assert.equal(requestCount(app, detailPath), 2);
  assert.equal(requestCount(app, '/v2/api/web/userinfo'), 2);
  assert.equal(requestCount(app, '/c27/online_courseware/course/classroom/100/201/study_stat/'), 1);
  assert.equal(new URL(app.requests.findLast(request => new URL(request.url).pathname.endsWith('/schedule')).url).searchParams.get('sign'), 'other-account');
  assert.equal(app.writes.length, 0);
});

test('failed identity clears prior cache and unverified course information is not cached', async () => {
  const app = runtime();
  await app.settled();
  app.setStatus('/v2/api/web/userinfo', 403);
  app.changeCourseInfo({free_sku_id: 201, course_sign: 'unverified'});
  app.tick(6000);
  await app.actions.refresh();
  await app.settled();
  assert.equal(requestCount(app, detailPath), 2);
  assert.ok(app.model().issues.some(issue => issue.includes('未能核对账号')));

  app.setStatus('/v2/api/web/userinfo', 200);
  app.changeCourseInfo({free_sku_id: 202, course_sign: 'verified-again'});
  app.tick(6000);
  await app.actions.refresh();
  await app.settled();
  assert.equal(requestCount(app, detailPath), 3);
  assert.equal(requestCount(app, '/c27/online_courseware/course/classroom/100/202/study_stat/'), 1);
  assert.equal(new URL(app.requests.findLast(request => new URL(request.url).pathname.endsWith('/schedule')).url).searchParams.get('sign'), 'verified-again');
  assert.equal(app.writes.length, 0);
});

for (const pathname of ['/mooc-api/v1/lms/learn/course/chapter', '/mooc-api/v1/lms/learn/course/schedule',
  '/c27/online_courseware/course/classroom/100/200/todo_list/', progressPath]) {
  test(`a failed ${pathname} evicts its course base information without retrying`, async () => {
    const app = runtime();
    await app.settled();
    app.setStatus(pathname, 503);
    app.tick(6000);
    const beforeFailure = app.requests.length;
    await app.actions.refresh();
    await app.settled();
    assert.equal(app.requests.length - beforeFailure, 6);
    assert.equal(requestCount(app, detailPath), 1);
    assert.ok(app.model().courses[0].warnings.some(warning => warning.includes('HTTP 503')));

    app.setStatus(pathname, 200);
    app.tick(6000);
    const beforeRecovery = app.requests.length;
    await app.actions.refresh();
    await app.settled();
    assert.equal(app.requests.length - beforeRecovery, 7);
    assert.equal(requestCount(app, detailPath), 2);
    assert.equal(requestCount(app, pathname), 3);
    assert.equal(app.model().courses[0].warnings.length, 0);
  });
}

test('tasks render before a slow progress response while account settings remain protected', async () => {
  const app = runtime({heldPaths: [progressPath]});
  await app.flushRequests();
  assert.equal(app.model().loading, true);
  assert.equal(app.model().tasks.length, 5);
  assert.equal(app.model().courses[0].progress, null);
  assert.equal(app.model().updatedAt, null);
  assert.equal(requestCount(app, progressPath), 1);
  assert.equal(app.inFlightRequests(), 1);
  await app.actions.ignore('100:3');
  await app.actions.restore('100:1');
  app.actions.setAutoIgnore('autoIgnoreCompleted', false);
  assert.equal(app.writes.length, 0);
  assert.equal(app.model().autoIgnoreCompleted, true);
  app.releasePath(progressPath);
  await app.settled();
  assert.equal(app.model().loading, false);
  assert.equal(app.model().courses[0].progress.percent, 40);
  assert.equal(app.model().tasks.length, 5, 'The final progress update does not duplicate tasks');
  assert.equal(app.inFlightRequests(), 0);
});

test('official todos appear before slow chapter and schedule reads and full tasks replace the preview without duplicates', async () => {
  const chapterPath = '/mooc-api/v1/lms/learn/course/chapter';
  const schedulePath = '/mooc-api/v1/lms/learn/course/schedule';
  const todoPath = '/c27/online_courseware/course/classroom/100/200/todo_list/';
  const app = runtime({heldPaths: [chapterPath, schedulePath], todoItems: [{
    leaf_id: 2, name: 'Official pending task', type: 5, publish_time_ts: now - 2000,
    score_deadline_ts: now + 60000, is_expired: false,
    link_url: 'https://www.yuketang.cn/v2/web/studentLog/100?leaf_id=2',
  }]});
  app.changeTask({nextCompletion: true, nextDue: now + 60000});
  await app.flushRequests();
  assert.equal(app.model().loading, true);
  assert.equal(app.model().tasks.length, 1);
  assert.equal(app.model().tasks[0].key, '100:2');
  assert.equal(app.model().tasks[0].title, 'Official pending task');
  assert.equal(app.model().tasks[0].completed, false);
  assert.deepEqual(app.model().todoKeys, ['100:2']);
  assert.equal(app.model().autoIgnored.includes('100:2'), false);
  await app.actions.ignore('100:2');
  app.actions.setAutoIgnore('autoIgnoreCompleted', false);
  assert.equal(app.writes.length, 0, 'Preview visibility does not enable settings writes before refresh completes');
  assert.equal(app.model().autoIgnoreCompleted, true);

  app.releasePath(chapterPath);
  await app.flushRequests();
  assert.equal(app.model().tasks.length, 1, 'Full tasks wait for completion status');
  assert.equal(app.model().loading, true);
  app.releasePath(schedulePath);
  await app.settled();
  const tasks = app.model().tasks;
  assert.equal(tasks.length, 5);
  assert.equal(new Set(tasks.map(item => item.key)).size, 5);
  assert.equal(tasks.filter(item => item.key === '100:2').length, 1);
  assert.equal(tasks.find(item => item.key === '100:2').title, 'Completed task');
  assert.equal(tasks.find(item => item.key === '100:2').completed, false, 'Fresh official todo overrides older completion status');
  assert.equal(tasks.find(item => item.key === '100:1').completed, true);
  assert.deepEqual(app.model().todoKeys, ['100:2']);
  assert.equal(app.model().loading, false);
  assert.equal(requestCount(app, todoPath), 1);
  assert.equal(app.requests.length, 7, 'Preview and full tasks share the same reads');
});
