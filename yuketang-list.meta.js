// ==UserScript==
// @name         雨课堂学习仪表盘（独立只读版）
// @namespace    local.yuketang.study-dashboard
// @version      1.1.0
// @description  首页学习仪表盘：待办、作业、考试、课程任务及官方进度；默认忽略过期和已完成任务，仅只读查询。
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
