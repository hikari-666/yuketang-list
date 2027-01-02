# 作者、来源与第三方说明

本文件说明本项目的作者及参考关系。角色区分为实现作者、界面与交互参考、参考项目的上游、兼容性核查对象和运行平台；这些关系不等于代码继承关系。

## 本项目作者

- **Hikari（hikari-666）**：项目发起者、需求提出者、测试反馈者和仓库维护者。项目仓库为 [hikari-666/yuketang-list](https://github.com/hikari-666/yuketang-list)。
- **OpenAI Codex**：OpenAI 的 AI 编程助手，按 Hikari 的需求编写雨课堂脚本、测试和文档。Codex 是本项目实现使用的 AI 编程助手，不是参考仓库的人类作者。

本仓库原有 [LICENSE](LICENSE) 采用 MIT License，版权行为 `Copyright (c) 2026 Hikari`。该文件保持原样。

## 界面、交互与文档结构参考

### Cooanyh / chaoxing-list

- 项目：[Cooanyh/chaoxing-list](https://github.com/Cooanyh/chaoxing-list)
- 作者或维护者署名：**Cooanyh / Coren**。
- 历史核查版本：2.5.1 / [`d3253fd26a179b79a02a917b0406ed9c0a36c95a`](https://github.com/Cooanyh/chaoxing-list/tree/d3253fd26a179b79a02a917b0406ed9c0a36c95a)。
- 本次核查版本：2.6.0 / [`2d09355ba04aadd6f2856ed3ebb46620d58e24ef`](https://github.com/Cooanyh/chaoxing-list/tree/2d09355ba04aadd6f2856ed3ebb46620d58e24ef)，默认分支 `main`，合并时间为北京时间 2026-12-05 02:47。
- 许可证：原项目的 [AGPL-3.0](https://github.com/Cooanyh/chaoxing-list/blob/2d09355ba04aadd6f2856ed3ebb46620d58e24ef/LICENSE)，其脚本元数据标注 `AGPL-3.0-or-later`。
- 历史参考内容：紫色侧栏与卡片仪表盘、栏目组织、截止排序、忽略恢复及读取状态提示。
- 本次参考内容：紧凑命令栏与统计、主任务区和截止焦点/进度双栏、深浅色和系统主题、快捷搜索、类型筛选、长列表展开、设置分组、课程忽略、配置备份和分层刷新体验。迁移范围与未适配功能见 [2.0.0 对照说明](docs/2.0.0-comparison.md)。

本项目根据雨课堂的真实页面和数据结构独立实现上述体验，没有复制其 JavaScript、CSS、图片或学习通接口。原项目源码、图片和许可证文件没有打包进本仓库。

本次升级也没有引入参考项目使用的 Vue、`unsafeWindow`、跨域主题同步或答题页自动点击逻辑。参考其可见效果不改变本项目原有 MIT 版权声明。

### 甜檸Cirtron / lcandy2 / chaoxing-assignment

- 原作者：**甜檸Cirtron（lcandy2）**。
- 原项目：[lcandy2/user.js 中的 chaoxing-assignment](https://github.com/lcandy2/user.js/tree/main/websites/chaoxing.com/chaoxing-assignment)。
- 原脚本页面：[脚本猫 1845](https://scriptcat.org/zh-CN/script-show-page/1845)。
- 来源关系：`Cooanyh/chaoxing-list` 的 README 明确说明基于该项目修改。本项目沿界面参考项目的来源链保留致谢。

本项目未直接复制或分发该项目代码。其作者、源码和许可证应以原项目为准。

## 共存核查对象

### ZaytsevZY / yuketang-helper-auto

- 项目：[ZaytsevZY/yuketang-helper-auto](https://github.com/ZaytsevZY/yuketang-helper-auto)。
- 作者：**ZaytsevZY**。
- 历史核查版本（2026-12-03）：[`21fff87451358729db6671bea072d8eb78e5c0d5`](https://github.com/ZaytsevZY/yuketang-helper-auto/tree/21fff87451358729db6671bea072d8eb78e5c0d5)，脚本元数据版本为 `1.21.3`；不表示后续安装状态或版本已重新核实。
- 许可证：原项目的 MIT License。
- 核查目的：识别已有助手的界面标识、存储命名与页面钩子，避免新仪表盘覆盖或改动它。

本项目没有复制、嵌入或运行该助手的代码，不依赖它的自动答题、签到或提交功能，也不修改其配置。它不是本项目的代码上游。已安装助手原有行为仍由该助手自身控制。

## 官方平台与数据来源

### 雨课堂 / 学堂在线

- 平台：[雨课堂](https://www.yuketang.cn/)。
- 历史核查对象（2026-12-03）：登录后的雨课堂首页、官方前端 `1.2.374` 及相应的同源只读接口；后续实际版本需随页面验证重新核对。
- 使用范围：核实课程、任务、个人完成记录、官方待办及课程进度的字段和页面路径。

本项目没有把官方前端代码、商标、课程内容或接口响应打包分发。浏览器展示的数据来自用户已经登录的账号；脚本不提供平台账号或课程数据。

### Jan Biniok / Tampermonkey

- 作者：**Jan Biniok**。
- 项目：[Tampermonkey](https://www.tampermonkey.net/)。
- 文档：[Tampermonkey API Documentation](https://www.tampermonkey.net/documentation.php)。
- 使用范围：用户脚本运行环境，网络请求、菜单和本机存储等 GM API。

本仓库调用这些公开 API，没有打包或重新分发 Tampermonkey 扩展本体。

## 图片与依赖

- `assets/dashboard-demo.png` 和 `assets/dashboard-dark.png` 是本项目界面配合合成课程与任务生成的浅色、深色演示截图，不是真实账号截图，也未使用参考项目图片。
- 用户提供的视觉参考只用于确定界面方向，没有随仓库公开。
- 浏览器运行代码没有外部库、CDN 依赖、外部字体、统计服务或第三方数据上传。
- 开发测试使用 Node.js 内置能力，不需要安装第三方运行依赖。

本仓库只对独立编写的本项目代码与文档沿用 MIT 许可，不重新授予上述第三方项目、平台或商标的权利。


## 2.1.0 可选光谱调色台

姿态、色阶及曲线均由本项目构建期工具产生：[Three.js](https://github.com/mrdoob/three.js) 0.188.0（MIT，Euler、Quaternion、Matrix4）、[Culori](https://github.com/danburzo/culori) 4.0.2（MIT，OKLab）、[Motion](https://github.com/motiondivision/motion) 15.1.0（MIT，spring）。运行时只读固定数值，使用 CSS 3D 和 Web Animations，无网络加载、无 WebGL 依赖。凸透镜边缘和切换动效参考 [Glassy Liquid](https://github.com/9und30/glassy-liquid) 与 [React Bits](https://github.com/DavidHDev/react-bits) 的交互方向；未复制二者实现或捆绑运行库。

重建：进入 `tools/prism`，使用 `npm ci --ignore-scripts` 安装锁定的开发依赖，`npm run check` 校验发布物中的数值，或 `npm run generate` 重新生成。普通安装不需要 Node 或依赖。
