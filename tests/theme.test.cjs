'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'yuketang-list.user.js'), 'utf8');
const start = source.indexOf('  function resolveTheme('), end = source.indexOf('  function parseSettingsImport(', start);
assert.ok(start > 0 && end > start, 'Production theme helper boundary exists');
const context = {Date};
vm.createContext(context);
vm.runInContext(source.slice(start, end) + '\nthis.resolve = resolveTheme;', context);
const resolve = (mode, dark, at) => JSON.parse(JSON.stringify(context.resolve(mode, dark, at)));

test('system and legacy night resolve the browser preference, not a separate clock schedule', () => {
  for (const at of ['2026-12-07T05:59:59+08:00','2026-12-07T06:00:00+08:00','2026-12-07T22:59:59+08:00','2026-12-07T23:00:00+08:00']) {
    for (const dark of [false,true]) {
      assert.equal(resolve('system',dark,Date.parse(at)),dark?'dark':'light');
      assert.equal(resolve('night',dark,Date.parse(at)),dark?'dark':'light');
    }
  }
});

test('manual legacy themes always follow system changes', () => {
  const at = Date.parse('2026-12-07T23:00:00+08:00');
  for (const dark of [false, true]) {
    assert.deepEqual(resolve('light', dark, at), dark ? 'dark' : 'light');
    assert.deepEqual(resolve('dark', dark, at), dark ? 'dark' : 'light');
    assert.deepEqual(resolve('system', dark, at), dark ? 'dark' : 'light');
  }
});
