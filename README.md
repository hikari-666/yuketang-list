# 雨课堂学习仪表盘

![版本](https://img.shields.io/badge/版本-1.2.0-blue?style=flat-square) ![许可证](https://img.shields.io/badge/许可证-MIT-green?style=flat-square) [![维护者](https://img.shields.io/badge/维护者-Hikari-orange?style=flat-square)](https://github.com/hikari-666)

打开雨课堂首页，集中查看待办、作业、考试、课程任务和官方课程进度。默认自动忽略已过期、已完成的任务，让尚需处理的事项留在面前。

**[安装当前版本](https://raw.githubusercontent.com/hikari-666/yuketang-list/main/yuketang-list.user.js)** · [更新记录](CHANGELOG.md) · [来源与完整致谢](THIRD_PARTY_NOTICES.md) · [问题反馈](https://github.com/hikari-666/yuketang-list/issues)

这是面向雨课堂的独立 Tampermonkey 用户脚本。界面和交互参考 [Cooanyh/chaoxing-list](https://github.com/Cooanyh/chaoxing-list)，数据来自核实后的雨课堂只读接口，没有沿用学习通接口或复制该项目代码。

## 界面预览

![雨课堂学习仪表盘演示](assets/dashboard-demo.png)

上图使用合成课程和任务展示界面，不包含真实账号信息，也不作为真实平台数据的验证证据。

## 功能

| 栏目 | 展示范围 |
| --- | --- |
| 待办任务 | 雨课堂官方待办，按照本机忽略规则筛选 |
| 全部作业 | 当前课程中的官方作业和课件，包含课件内练习 |
| 全部考试 | 当前课程中已发布的考试和测验，包含历史记录 |
| 课程任务 | 当前课程已发布的教学单元 |
| 课程进度 | 官方返回的进度百分比和完成单元数 |

- 截止时间按北京时间显示，倒计时在本机更新。
- 支持按课程筛选、搜索任务、刷新数据，以及忽略和恢复任务。
- 默认自动忽略过期任务、已完成任务，两项规则可分别关闭。
- 显示读取中、读取失败和状态未知，避免把未取得的数据当成空列表。
- 优先使用官方详情链接；未取得可靠详情地址时，明确提供“课程主页”入口。
- 首页默认直接显示五栏；仪表盘接入原生侧栏，不需要点击悬浮打开按钮。
- 左侧保留雨课堂官方课程、资源库、AI 空间等账号可用入口；点击“课程班级”查看原生课程列表，点击“学习仪表盘”直接回到五栏。

“全部”指当前“我听的课”内、接口允许读取的已发布内容。列表条数会受到课程筛选、搜索和本机忽略规则影响；官方课程进度不受这些显示设置影响。

## 安装与更新

1. 安装并启用 [Tampermonkey（篡改猴）](https://www.tampermonkey.net/)。浏览器若提示需要允许用户脚本执行，按扩展提示开启。
2. 打开[当前版本脚本](https://raw.githubusercontent.com/hikari-666/yuketang-list/main/yuketang-list.user.js)，按 Tampermonkey 提示安装。
3. 登录[雨课堂首页](https://www.yuketang.cn/v2/web/index)，刷新一次页面，仪表盘会自动出现。

如果浏览器只显示脚本文本，在 Tampermonkey 中选择“添加新脚本”，全选替换为脚本全文，按 `Ctrl+S` 保存。

已安装本项目本地初版的用户可直接更新。脚本保留原有名称和命名空间，以沿用本机忽略设置；请确认更新的是“雨课堂学习仪表盘（独立只读版）”。

正式安装入口指向仓库中的 `yuketang-list.user.js`，更新检查使用同目录的 `yuketang-list.meta.js`。更新检查频率由 Tampermonkey 设置决定，也可在管理面板手动检查更新。

## 自动忽略与恢复

两个开关默认开启，任意一条规则命中就会隐藏该任务：

| 规则 | 判断方式 |
| --- | --- |
| 自动忽略过期 | 有有效截止时间且已经到期，或官网明确标为逾期；已完成的历史任务同样适用 |
| 自动忽略已完成 | 官网个人完成记录明确表示已完成；不会把“状态未知”视为完成 |

没有截止时间且官网未标明逾期时，不猜测任务是否过期。忽略只影响本机显示，不会删除任务、修改学习记录或改变官方进度。

在“已忽略”中可查看隐藏原因，并逐项恢复。恢复会为当前任务状态保留本机例外；教师调整开始或截止时间，或任务的过期、完成状态改变后，脚本会按新状态重新判断。需要查看历史内容时，也可以分别关闭两个自动忽略开关。

手动忽略与自动忽略分开管理。自动忽略列表依据当前状态计算，只保存开关和逐项恢复的例外；关闭自动规则不会撤销手动忽略，手动忽略项仍需在“已忽略”中恢复。本机设置按雨课堂账号区分，同一账号的多个标签页会同步设置。重新读取账号和数据期间，忽略、恢复和规则开关暂不可操作，避免写入尚未确认的账号。

不同任务和开关分别保存；若两个标签页同时对同一项做相反操作，以最后保存值为准，可刷新核对。

## 数据范围与兼容性

- 目前适配 `https://www.yuketang.cn/v2/web/index`。未适配 `pro.yuketang.cn` 等其他子域。
- 不包括归档课程、教师未发布内容或当前账号无权读取的内容。
- 作业栏包含课件，数字不是狭义的独立作业份数。任务分类沿用官方类型，不按标题中的“作业”“考试”等文字猜测。
- 课程进度直接展示官方值，不按任务数量、已发布状态或忽略记录推算。
- 部分历史任务只能跳转课程主页，需要在官方课程内继续选择。
- 接口失败会提示具体原因；缺失的完成记录显示“状态未知”，缺失的进度不显示为 `0%`。

本脚本可与 [ZaytsevZY/yuketang-helper-auto](https://github.com/ZaytsevZY/yuketang-helper-auto) 共存。它使用独立界面和存储，不改动原助手的代码、配置或开关；原助手的功能仍由原助手控制。

本脚本只读取已经核实的接口路径，不答题、不签到、不提交、不播放学习内容、不标记完成、不清除或修改学习记录，也不代为登录。没有外部依赖、统计服务或第三方数据上传，不读取或保存 Cookie、密码、令牌，也不持久化接口响应。

## 验证与开发

浏览器运行不需要安装构建依赖。开发检查使用 Node.js 内置测试工具：

```sh
npm test
```

也可以直接运行：

```sh
node --test
```

运行 `npm run test:ui` 可生成匿名原生侧栏检查页。用浏览器打开输出的 HTML 文件，标题显示 `PASS 11` 才表示界面检查通过；生成页面本身不等于完成浏览器检查。

测试关注自动忽略与恢复例外、未知数据、真实空列表、完成状态、接口白名单、链接安全和错误响应。真实页面验证应另行核对首页自动显示、五栏数据和与原助手共存，不能由离线测试或演示图片代替。

1.2.0 已在真实登录的 Edge 和 Tampermonkey 5.5.1 中验证：首页无需点击直接显示五栏、原生侧栏入口、课程列表与仪表盘切换，以及真实取数。浏览器界面检查覆盖 11 项；Node 检查保留初版 119 项数据与只读边界断言，并验证自动忽略、多标签存储和首页自动显示。其他账号、其他浏览器和长期运行不由这次验证结果覆盖。

## 问题反馈

请在 [GitHub Issues](https://github.com/hikari-666/yuketang-list/issues) 中提供脚本版本、浏览器、页面地址范围、提示文字和复现步骤。截图或响应片段请先去除姓名、学号、课程标识、Cookie、令牌及带签名参数的链接。

## 作者、参考与致谢

| 人员或项目 | 在本项目中的角色 |
| --- | --- |
| [Hikari（hikari-666）](https://github.com/hikari-666) | 项目发起、需求、测试反馈和仓库维护；仓库原有 MIT 版权声明的权利人 |
| **OpenAI Codex** | OpenAI 的 AI 编程助手；按 Hikari 的需求编写本项目脚本、测试和文档 |
| [Cooanyh（Coren）/ chaoxing-list](https://github.com/Cooanyh/chaoxing-list) | 学习仪表盘布局、功能组织、交互和 README 结构参考；原项目采用 AGPL-3.0 |
| [甜檸Cirtron（lcandy2）/ chaoxing-assignment](https://github.com/lcandy2/user.js/tree/main/websites/chaoxing.com/chaoxing-assignment) | `chaoxing-list` README 注明的原作者及上游项目，沿参考来源链一并致谢 |
| [ZaytsevZY / yuketang-helper-auto](https://github.com/ZaytsevZY/yuketang-helper-auto) | 已安装助手的共存核查对象；不是本项目功能依赖或代码上游 |
| 雨课堂 / 学堂在线 | 平台、官方前端和只读数据来源；其前端仅用于核实接口与字段，没有随本项目分发 |
| [Jan Biniok / Tampermonkey](https://www.tampermonkey.net/) | 用户脚本运行环境及 GM API |

本项目是独立的雨课堂实现，不是 `chaoxing-list` 或 `yuketang-helper-auto` 的代码 Fork。具体参考版本、关系和第三方许可说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可证

本仓库沿用原有的 [MIT License](LICENSE)，保留 `Copyright (c) 2026 Hikari`。参考项目各自的作者和许可证保持独立；本仓库不把参考项目的代码或许可声明改标为自己的成果。
