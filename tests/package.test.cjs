'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('install metadata, update URLs and version stay aligned', () => {
  const source = read('yuketang-list.user.js').replace(/\r\n/g, '\n');
  const metadata = source.slice(0, source.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length) + '\n';
  assert.equal(read('yuketang-list.meta.js').replace(/\r\n/g, '\n'), metadata);
  assert.match(metadata, /@name\s+雨课堂学习仪表盘（独立只读版）/);
  assert.match(metadata, /@namespace\s+local\.yuketang\.study-dashboard/);
  assert.equal(metadata.match(/@version\s+(\S+)/)[1], JSON.parse(read('package.json')).version);
  assert.match(metadata, /@author\s+.*Hikari.*OpenAI Codex/);
  assert.match(metadata, /@updateURL\s+https:\/\/raw\.githubusercontent\.com\/hikari-666\/yuketang-list\/main\/yuketang-list\.meta\.js/);
  assert.match(metadata, /@downloadURL\s+https:\/\/raw\.githubusercontent\.com\/hikari-666\/yuketang-list\/main\/yuketang-list\.user\.js/);
  assert.doesNotMatch(metadata, /@require|@resource|@grant\s+(unsafeWindow|GM_cookie)/);
});

test('credits identify implementation, inspiration and reference upstream', () => {
  const notices = read('THIRD_PARTY_NOTICES.md');
  for (const credit of ['Hikari', 'OpenAI Codex', 'Cooanyh', 'Coren', 'lcandy2', '甜檸Cirtron', 'ZaytsevZY', 'Jan Biniok', '雨课堂', '学堂在线']) {
    assert.ok(notices.includes(credit), `Missing credit: ${credit}`);
  }
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 Hikari/);
  const preview = fs.readFileSync(path.join(root, 'assets/dashboard-demo.png'));
  assert.equal(preview.subarray(1,4).toString(), 'PNG');
});
