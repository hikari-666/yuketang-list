'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'yuketang-list.user.js'), 'utf8').replace(/\r\n/g, '\n');
const end = source.indexOf('// ==/UserScript==');
if (!source.startsWith('// ==UserScript==') || end < 0) throw new Error('Missing userscript metadata');
fs.writeFileSync(path.join(root, 'yuketang-list.meta.js'), source.slice(0, end + '// ==/UserScript=='.length) + '\n');
