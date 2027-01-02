'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'yuketang-list.user.js'), 'utf8');
const start = source.indexOf('  const ORIGIN ='), end = source.indexOf('  // Network:');
assert.ok(start > 0 && end > start, 'Production settings helper boundary is present');
const context = {URL, Date};
vm.createContext(context);
vm.runInContext(`${source.slice(start, end)}\nthis.parseSettings = typeof parseSettingsImport === 'function' ? parseSettingsImport : null;`, context);
const plain = value => JSON.parse(JSON.stringify(value));
const settings = () => ({
  autoIgnoreExpired: true,
  autoIgnoreCompleted: false,
  theme: 'dark',
  ignoredTasks: ['100:4'],
  restored: {'100:1': '[1799999999000,null,false,false]'},
  ignoredCourses: ['101'],
});
const documentFor = changes => ({format: 'yuketang-study-dashboard', version: 1, account: '101', settings: settings(), ...changes});
const parse = value => {
  assert.equal(typeof context.parseSettings, 'function', 'Production import validator exists');
  return plain(context.parseSettings(typeof value === 'string' ? value : JSON.stringify(value), '101'));
};

test('configuration import accepts only its own display settings and round-trips without course content', () => {
  const data = documentFor();
  assert.deepEqual(parse(data), {...data.settings, theme:'system'});
  assert.deepEqual(parse({...data, settings: {...data.settings, theme: 'system'}}).theme, 'system');
  assert.deepEqual(parse({...data, settings: {...data.settings, theme: 'light'}}).theme, 'system');
  assert.deepEqual(parse({...data, settings: {...data.settings, theme: 'night'}}).theme, 'system');
});

test('configuration import rejects another account, unsupported schema and malformed JSON', () => {
  for (const value of [
    '', '{', 'null', '[]',
    documentFor({format: 'another-userscript'}),
    documentFor({version: 2}),
    documentFor({account: '102'}),
    documentFor({account: 101}),
    documentFor({settings: null}),
    documentFor({settings: []}),
    documentFor({credentials: 'not-an-export-field'}),
  ]) assert.throws(() => parse(value), undefined, JSON.stringify(value));
});

test('configuration import rejects malformed display records before anything can be written', () => {
  const cases = [
    {autoIgnoreExpired: 'false'},
    {autoIgnoreCompleted: 0},
    {theme: 'external-theme'},
    {ignoredTasks: '100:4'},
    {ignoredTasks: ['100:4', '../other-script']},
    {ignoredTasks: ['0:4']},
    {ignoredTasks: [{key: '100:4'}]},
    {ignoredCourses: [101]},
    {ignoredCourses: ['0']},
    {ignoredCourses: ['101/../102']},
    {restored: []},
    {restored: {'other-key': '[null,null,false,true]'}},
    {restored: {'100:1': {completed: true}}},
    {restored: {'100:1': 'x'.repeat(200)}},
    {token: 'must-not-be-an-import-setting'},
  ];
  for (const changes of cases) {
    assert.throws(() => parse(documentFor({settings: {...settings(), ...changes}})), undefined, JSON.stringify(changes));
  }
  const missing = documentFor();
  delete missing.settings.autoIgnoreExpired;
  assert.throws(() => parse(missing));
});

test('configuration import rejects oversized files instead of parsing unbounded input', () => {
  const valid = JSON.stringify(documentFor());
  assert.throws(() => parse(valid + ' '.repeat(1024 * 1024)));
});
