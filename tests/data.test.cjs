'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'yuketang-list.user.js'), 'utf8');
const helpers = source.slice(source.indexOf('  const ORIGIN ='), source.indexOf('  // Network:'));
const sandbox = { URL, Date };
vm.createContext(sandbox);
vm.runInContext(`${helpers}\nthis.api = {number,id,officialLink,payload,progressFrom,completion,timestamp,chapterLeaves,taskFrom,isReadPath};`, sandbox);
const api = sandbox.api;
let checks = 0;
function equal(actual, expected, message) { checks++; assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message); }
function rejects(fn, pattern) { checks++; assert.throws(fn, pattern); }

for (const value of [null, undefined, '', '  ', false, true, {}, [], NaN, Infinity]) equal(api.number(value), null, 'Unknown values remain unknown');
equal(api.number('0'), 0);
equal(api.number('82.4'), 82.4);
equal(api.id(123), '123');
for (const value of [0, -1, '1.2', '1e3', '', '1/../../reset']) rejects(() => api.id(value), /有效标识/);

equal(api.officialLink('/v2/web/studentLog/123'), 'https://www.yuketang.cn/v2/web/studentLog/123');
equal(api.officialLink('https://upc.yuketang.cn/path'), 'https://upc.yuketang.cn/path');
for (const value of ['http://www.yuketang.cn/a', 'https://evil-yuketang.cn/a', 'https://www.yuketang.cn.evil.test/a', '//evil.test/', 'javascript:alert(1)', 'data:text/html,test', 'https://u:p@www.yuketang.cn/a', 'https://www.yuketang.cn:8443/a', null, {}]) equal(api.officialLink(value), null, 'Reject external or unsafe links');

equal(api.payload({success:true, data:{result:[]}}), {result:[]});
equal(api.payload({errcode:0, data:[]}), []);
equal(api.payload({code:0, data:{}}), {});
for (const value of [null, {}, {success:true}, {success:true,data:null}, {success:false,data:{}}, {errcode:123,errmsg:'expired',data:{}}]) rejects(() => api.payload(value), /格式|登录|接口|expired/);
equal(api.progressFrom({}), null);
equal(api.progressFrom({study_progress:null}), null);
equal(api.progressFrom({study_progress:''}), null);
equal(api.progressFrom({study_progress:-1}), null);
equal(api.progressFrom({study_progress:101}), null);
equal(api.progressFrom({study_progress:0}), {percent:0, completed:null, total:null});
equal(api.progressFrom({study_progress:82.4,unit_progress:{completed:70,total:85}}), {percent:82.4,completed:70,total:85});
equal(api.progressFrom({study_progress:93.1,unit_progress:{completed:30,total:29}}), {percent:93.1,completed:null,total:null});
equal(api.progressFrom({unit_progress:{completed:27,total:29}}), null, 'Never invent official percent from unit counts');

for (const value of [null, undefined, '', {}, {done:0,total:0}, {done:null,total:4}, {status:null}, {is_assessed:true}]) equal(api.completion(value), null, 'Missing completion cannot become zero or finished');
equal(api.completion(0), false);
equal(api.completion('0.5'), false);
equal(api.completion(1), true);
equal(api.completion('1'), true);
equal(api.completion({status:2}), false);
equal(api.completion({status:3}), true);
equal(api.completion({status:2,done:10,total:10}), false, 'Official status takes priority');
equal(api.completion({done:0,total:4}), false);
equal(api.completion({done:4,total:4}), true);
equal(api.completion({done:'4',total:'4'}), true);
equal(api.timestamp(0), null);
equal(api.timestamp(1796280840), null, 'Do not silently mix seconds with milliseconds');
equal(api.timestamp(1796280840000), 1796280840000);

equal(api.chapterLeaves({course_chapter:[]}), []);
equal(api.chapterLeaves({course_chapter:[{section_leaf_list:[]}]}), []);
const a = {id:1,leaf_type:6,name:'作业',is_assessed:true};
const b = {id:2,leaf_type:5,name:'考试'};
equal(api.chapterLeaves({course_chapter:[{section_leaf_list:[a,{leaf_list:[b,{id:3,is_show:false}]}]}]}), [a,b]);
for (const data of [{}, {course_chapter:[{}]}, {course_chapter:[{section_leaf_list:[{id:1,name:'缺少类型'}]}]}]) rejects(() => api.chapterLeaves(data), /结构/);

const course = {id:'100',detailUrl:'https://www.yuketang.cn/v2/web/studentLog/100'};
const unknown = api.taskFrom(a, course, {}, null);
equal(unknown.completed, null, 'is_assessed does not indicate completion');
equal(unknown.statusLabel, '状态未知');
equal(unknown.url, course.detailUrl);
equal(unknown.linkLabel, '课程主页');
equal(unknown.category, 'homework');
equal(api.taskFrom({...a,leaf_type:7},course,{},null).category, 'homework');
equal(api.taskFrom(b,course,{},null).category, 'exam');
equal(api.taskFrom({...b,leaf_type:9},course,{},null).category, 'exam');
equal(api.taskFrom({...a,leaf_type:8,score_deadline:1801411199000},course,{},null).due, null, 'Do not show class-end as task deadline');
const todo = {is_expired:true,score_deadline_ts:1796655600000,link_url:'https://www.yuketang.cn/v2/web/studentCards/100/200/300'};
const pending = api.taskFrom(a,course,{1:1},todo);
equal(pending.completed, false, 'Todo membership overrides stale completion');
equal(pending.statusLabel, '已逾期 · 未完成');
equal(pending.url, todo.link_url);
equal(pending.due, 1796655600000);
equal(api.taskFrom({...a,score_deadline:1796655600000},course,{}, {...todo,score_deadline_ts:null}).due, null, 'Explicitly missing todo deadline remains missing');
equal(api.taskFrom(a,course,{}, {...todo,link_url:'https://evil.test'}).url, course.detailUrl);

for (const path of ['/v2/api/web/userinfo','/v2/api/web/courses/list','/v2/api/web/classrooms/100','/mooc-api/v1/lms/learn/course/chapter','/mooc-api/v1/lms/learn/course/schedule','/c27/online_courseware/course/classroom/100/200/todo_list/','/c27/online_courseware/course/classroom/100/200/study_stat/']) equal(api.isReadPath(path), true);
for (const path of ['/mooc-api/v1/lms/learn/user_article_finish/1/','/c27/online_courseware/schedule/clear_classroom_study_records/100/','/v2/api/web/quiz/start_quiz','/api/lesson/web_check_in','/v2/api/web/cards/view_record','/v2/api/web/classrooms/100/edit','//evil.test/','https://evil.test','/v2/api/web/classrooms/0','/v2/api/web/classrooms/1/../edit']) equal(api.isReadPath(path), false, 'Read-only whitelist rejects mutation-capable GET paths');

async function networkChecks() {
  const networkStart = source.indexOf('  // Network:'), networkEnd = source.indexOf('  // Dashboard UI');
  assert.ok(networkStart > 0 && networkEnd > networkStart, 'Production network boundary is present');
  const networkSource = source.slice(networkStart, networkEnd);
  let requests = [], response = {status:200,finalUrl:'https://www.yuketang.cn/v2/api/web/userinfo',responseText:JSON.stringify({errcode:0,data:[]})};
  sandbox.GM_xmlhttpRequest = details => { requests.push(details); details.onload(response); };
  vm.runInContext(`${networkSource}\nthis.read = read;`, sandbox);
  const result = await sandbox.read('/v2/api/web/userinfo');
  equal(result, []);
  equal(requests[0].method, 'GET');
  equal(requests[0].headers.xtbz, 'ykt');
  equal(Object.hasOwn(requests[0], 'data'), false);
  await assert.rejects(sandbox.read('/mooc-api/v1/lms/learn/user_article_finish/1/'), /白名单/); checks++;
  equal(requests.length, 1, 'Rejected paths never reach the request API');
  response = {...response,finalUrl:'https://login.example.test/'};
  await assert.rejects(sandbox.read('/v2/api/web/userinfo'), /重定向/); checks++;
  response = {...response,finalUrl:'https://www.yuketang.cn/web'};
  await assert.rejects(sandbox.read('/v2/api/web/userinfo'), /重定向/); checks++;
  response = {...response,finalUrl:'https://www.yuketang.cn/v2/api/web/userinfo',responseText:'<html>登录</html>'};
  await assert.rejects(sandbox.read('/v2/api/web/userinfo'), /非 JSON/); checks++;
  response = {...response,status:403};
  await assert.rejects(sandbox.read('/v2/api/web/userinfo'), /HTTP 403/); checks++;
  response = {...response,status:200,responseText:JSON.stringify({success:false,msg:'XTBZ IS REQUIRED',data:{}})};
  await assert.rejects(sandbox.read('/v2/api/web/userinfo'), /XTBZ IS REQUIRED/); checks++;
  for (const firstStatus of [200, 503]) {
    requests = [];
    const pending = [];
    let active = 0, maximum = 0;
    sandbox.GM_xmlhttpRequest = details => {
      requests.push(details);
      pending.push(details);
      active++;
      maximum = Math.max(maximum, active);
    };
    const resultsPromise = Promise.allSettled(Array.from({length: 13}, (_, index) => sandbox.read('/v2/api/web/userinfo', {probe: index})));
    for (let index = 0; index < 20; index++) await Promise.resolve();
    equal(requests.length, 12, 'The thirteenth read waits for a shared request slot');
    equal(active, 12);
    equal(maximum, 12);
    const reply = (details, status = 200) => {
      active--;
      details.onload({status, finalUrl: details.url, responseText: JSON.stringify({errcode: 0, data: []})});
    };
    reply(pending.shift(), firstStatus);
    for (let index = 0; index < 20; index++) await Promise.resolve();
    equal(requests.length, 13, `HTTP ${firstStatus} frees a slot for the queued read`);
    equal(active, 12);
    equal(maximum, 12, 'Releasing a slot cannot exceed the shared limit');
    for (const details of pending.splice(0)) reply(details);
    const results = await resultsPromise;
    equal(results.filter(result => result.status === 'rejected').length, firstStatus === 503 ? 1 : 0);
    if (firstStatus === 503) {await assert.rejects(Promise.reject(results[0].reason), /HTTP 503/); checks++;}
    equal(active, 0);
    equal(requests.length, 13);
    equal(new Set(requests.map(request => request.url)).size, 13, 'Queued requests are not duplicated or retried');
  }
  requests = [];
  sandbox.GM_xmlhttpRequest = details => {requests.push(details);};
  const reversedPaths = [
    '/c27/online_courseware/course/classroom/100/200/study_stat/',
    '/mooc-api/v1/lms/learn/course/schedule',
    '/mooc-api/v1/lms/learn/course/chapter',
    '/c27/online_courseware/course/classroom/100/200/todo_list/',
  ];
  const orderedResults = Promise.allSettled(reversedPaths.map(pathname => sandbox.read(pathname)));
  for (let index = 0; index < 20; index++) await Promise.resolve();
  equal(requests.map(request => new URL(request.url).pathname), [...reversedPaths].reverse(), 'Todo, chapter and schedule dispatch before progress even when called in reverse order');
  equal(new Set(requests.map(request => request.url)).size, 4, 'Prioritization dispatches each read exactly once');
  for (const details of requests) details.onload({status: 200, finalUrl: details.url, responseText: JSON.stringify({success: true, data: {}})});
  equal((await orderedResults).filter(result => result.status === 'fulfilled').length, 4);
  console.log(`${checks} assertions passed: data parsing, genuine empty results, unknown state, read-only paths, links and login/network errors.`);
}
networkChecks().catch(error => { console.error(error); process.exitCode=1; });
