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
function runtime({account = '101', store = new Map()} = {}) {
  let clock = now;
  let completion = false;
  let due = now - 1000;
  let currentAccount = account, holdNetwork = false;
  const pendingRequests = [];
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
    if (pathname === '/v2/api/web/courses/list') return {errcode: 0, data: {list: [{classroom_id: 100, course: {name: 'Example course', university_name: 'Example university'}}]}};
    if (pathname === '/v2/api/web/classrooms/100') return {errcode: 0, data: {free_sku_id: 200, course_sign: 'example', uv_id: 300}};
    if (pathname.endsWith('/chapter')) return {success: true, data: {course_chapter: [{section_leaf_list: [
      {id: 1, name: 'Expired task', leaf_type: 6, score_deadline: due},
      {id: 2, name: 'Completed task', leaf_type: 5},
      {id: 3, name: 'Unknown task', leaf_type: 3},
      {id: 4, name: 'Manual task', leaf_type: 6},
      {id: 5, name: 'Future task', leaf_type: 6, score_deadline: now + 20000},
    ]}]} };
    if (pathname.endsWith('/schedule')) return {success: true, data: {leaf_schedules: {1: completion ? 1 : 0, 2: 1, 4: 0, 5: 0}}};
    if (pathname.endsWith('/todo_list/')) return {success: true, data: {result: [], count: {total: 0}}};
    if (pathname.endsWith('/study_stat/')) return {success: true, data: {study_progress: 40, unit_progress: {completed: 2, total: 5}}};
    throw new Error(`Unexpected path ${pathname}`);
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
      if (holdNetwork) {pendingRequests.push(details); return;}
      const url = new URL(details.url);
      details.onload({status: 200, finalUrl: url.href, responseText: JSON.stringify(fixture(url.pathname))});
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
    holdRequests() {holdNetwork = true;},
    releaseRequests(status = 200) {
      holdNetwork = false;
      for (const details of pendingRequests.splice(0)) {
        const url = new URL(details.url);
        details.onload({status, finalUrl: url.href, responseText: JSON.stringify(status === 200 ? fixture(url.pathname) : {})});
      }
    },
    listeners() {return [...hub.listeners.values()].filter(listener => listener.owner === owner);},
    async flushStorageEvents() {for (let i = 0; i < 4; i++) await Promise.resolve();},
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
