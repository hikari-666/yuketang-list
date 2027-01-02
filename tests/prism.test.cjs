'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('offline optical tokens include finite geometry for all 54 poses and three local palettes',()=>{
 const script=fs.readFileSync(path.join(__dirname,'..','yuketang-list.user.js'),'utf8');
 const match=/\/\* PRISM:TOKENS \*\/ (.*?) \/\* PRISM:END \*\//.exec(script);assert.ok(match);
 const {poses,palettes,ease}=JSON.parse(match[1]);assert.deepEqual(Object.keys(poses),['petal','helix','star']);
 for(const points of Object.values(poses)){assert.equal(points.length,18);for(const [x,y,z,matrix] of points){assert.ok([x,y,z].every(Number.isFinite));const m=matrix.slice(9,-1).split(',').map(Number);assert.equal(m.length,16);assert.ok(m.every(Number.isFinite));}}
 assert.deepEqual(Object.keys(palettes),['glacier','mint','dusk']);for(const c of Object.values(palettes)){assert.equal(Object.keys(c).length,6);assert.ok(Object.values(c).every(v=>/^#[\da-f]{6}$/i.test(v)));}
 assert.match(ease,/^linear\(0,.*1\)$/);
});