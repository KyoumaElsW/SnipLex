# SnipLex 分阶段实施计划

本计划严格对照 [docs/SPEC.md](./SPEC.md) 的产品规格、核心架构与两大测试接缝制定。每一阶段均以**可独立验证的外部行为**收尾，优先建立高价值测试接缝，避免脱离运行环境的盲写。

---

## 关键技术选型说明

| 层级 | 选型 | 选型理由 |
| --- | --- | --- |
| 桌面框架与构建 | Electron + `electron-vite` + React 19 + TypeScript | 原生支持主进程 / Preload / 渲染进程独立构建与热更新，跨 Windows / macOS |
| 渲染样式 | Tailwind CSS v4 (`@tailwindcss/vite`) | 轻量化样式开发，便于精细控制悬浮卡与遮罩 UI |
| 本地数据库 | Node.js 内置 `node:sqlite` (`DatabaseSync`, WAL + FTS5) | Electron 与 Node 测试环境共用内置 SQLite，免除 Windows/macOS 原生 C++ (`node-gyp`) 编译与 ABI 重建痛点，真实 SQLite 实例直接跑进 Vitest |
| 测试框架 | Vitest + React Testing Library (`jsdom`) + Playwright (Electron 冒烟) | 统一主/渲染测试运行器；真实 SQLite + 真实文件系统零 mock，仅在最外层 IO 与 Preload 桥接处注入假边界 |

---

## 架构目录与两大测试接缝

```text
src/
├── shared/                      # 主/渲染共享领域类型、IPC 通道与契约
│   ├── types.ts                 # 词条、截图记录、模型预设、流式事件等核心模型
│   └── ipc.ts                   # IPC_CHANNELS 与 window.sniplex (SnipLexApi) 契约
├── main/                        # Electron 主进程
│   ├── ports/
│   │   ├── desktop-platform.ts  # 【测试接缝 1a】OS 桌面对接薄接口（截屏/多屏/快捷键/safeStorage/代理/自启）
│   │   └── http-transport.ts    # 【测试接缝 1b】出站 HTTP/SSE 传输薄接口（支持代理策略）
│   ├── adapters/                # 生产环境实现（Electron DesktopPlatform & Node/Proxy HttpTransport）
│   ├── storage/                 # 真实 SQLite (WAL + FTS5)、原图文件管理、目录迁移、MD/JSON 导出
│   ├── ai/                      # Gemini / OpenAI 兼容 / Claude 适配器、流式分段解析器、SVG 净化器
│   ├── orchestrator/            # SnipAnalysisOrchestrator 核心业务编排器
│   ├── windows/                 # 三类窗口管理（overlay / floating / main）与定位策略
│   ├── tray/                    # 系统托盘 (Windows) / 菜单栏 (macOS)
│   ├── ipc/                     # 薄 IPC 路由层（桥接 orchestrator 与渲染进程）
│   └── index.ts                 # Electron 主入口
├── preload/
│   └── index.ts                 # contextIsolation 隔离层，向渲染进程暴露 window.sniplex
└── renderer/                    # 单一 React 应用，按 ?view=overlay|floating|main 渲染三类窗口角色
    ├── api/sniplex-client.ts    # 【测试接缝 2】封装 window.sniplex 访问入口
    ├── views/
    │   ├── overlay/             # PixPin 风格选区遮罩视图
    │   ├── floating/            # 流式悬浮结果卡视图
    │   └── main/                # 历史记录、个人词条库、设置主窗口视图
    └── App.tsx
tests/
├── fakes/                       # 两个主进程边界假实现 + 一个渲染进程 Preload 假桥接
├── main/                        # 主流程编排器集成测试（真实 SQLite + 真实文件系统）
├── renderer/                    # 渲染进程用户交互集成测试（React Testing Library）
└── e2e/                         # 轻量 Electron 打包/拉起冒烟测试
```

---

## 分阶段实施路线图

### Phase 0：工程初始化与测试接缝骨架（当前阶段）
- **目标**：搭建可编译、可测试、可启动的 Electron + React + TypeScript 工程与双测试接缝骨架。
- **核心交付**：
  - `package.json`、`electron.vite.config.ts`、`tsconfig*.json`、`vitest.config.ts` 配置。
  - `src/shared/types.ts` 与 `src/shared/ipc.ts` 完整覆盖 Spec 中的领域实体、流式事件与 `SnipLexApi` 契约。
  - `DesktopPlatformPort`、`HttpTransportPort` 接口及最小 Electron 生产适配器骨架。
  - 主进程三类窗口路由、Preload 安全桥接、渲染进程 `main / floating / overlay` 三个占位视图。
  - 接缝 #1 与接缝 #2 的基础 Fake 实现与首组冒烟测试。
- **验收标准**：`npm run typecheck`、`npm test`、`npm run build` 全部通过。

### Phase 1：本地 SQLite 持久化层、原图管理、目录迁移与导出
- **目标**：打通完全脱离网络的本地数据底座（不 mock SQLite 与文件系统）。
- **核心交付**：
  - `node:sqlite` WAL 模式初始化与 schema 迁移：`capture_records`、`lexicon_entries`、`record_lexicon_links`、`app_meta` 及 FTS5 全文检索虚拟表与触发器。
  - 截图原图按年月/记录 ID 持久化存储与删除清理。
  - 词条规范化去重键（`normalized_key`）合并、遇词次数统计、收藏/已掌握状态更新、历史倒序分页与全文检索、个人词条库多维筛选。
  - 引导配置文件读写 `dataDir`，支持安全关闭数据库 → 迁移 SQLite 与原图目录 → 重新打开新目录。
  - 全量/筛选导出结构化 Markdown 与完整 JSON。
- **验收标准**：在临时目录跑真实 SQLite 与真实文件的集成测试，覆盖建表、去重复用、FTS 检索、收藏/忽略过滤、目录迁移与 MD/JSON 导出内容断言。

### Phase 2：多模态 AI 网关、流式协议、SVG 净化与主流程编排器
- **目标**：完整实现核心解析业务链路，覆盖三套模型协议与全部流式/缓存/降级行为。
- **核心交付**：
  - `AiProviderGateway` 及三套适配器：Gemini Native、OpenAI-Compatible、Anthropic Claude。
  - 核心意象系统提示词与结构化增量流式协议解析器（顺序输出 `translation` → `source_text` + 高亮定位 → 逐条 `lexicon_item`），支持中途断流保留已产出内容并返回可重试错误。
  - 统一出站传输层实现：跟随系统代理 / 直连 / 手动 HTTP & SOCKS5 代理 + `testConnection()` 诊断。
  - 按需 SVG 意象图生成与严格白名单 SVG 安全净化器（剥离 `<script>`、`on*` 事件属性、`foreignObject` 与外部 URI）。
  - `SnipAnalysisOrchestrator` 全流程编排：忽略词表注入、本地词库核心意象/SVG 复用与新原句关联、原文点词补查（`lookupWordInRecord`）、原子落库、清晰错误分类（代理失效 / 401 / 429 / 无英文内容 / 超时）。
- **验收标准**：通过测试接缝 #1（Fake HTTP/SSE + Fake DesktopPlatform + 真实 SQLite）跑通三套协议正常流、断流降级、重复词复用、已掌握跳过、点词补查与 SVG 净化入库测试。

### Phase 3：桌面平台适配、多屏/DPI 截屏与 PixPin 风格区域选区
- **目标**：补全 Windows + macOS 平台能力与高顺手度的区域框选体验。
- **核心交付**：
  - 完善 `ElectronDesktopPlatform`：光标所在屏幕解析、按物理像素与 `scaleFactor` 对齐捕获、逻辑→物理像素精确裁剪、全局快捷键注册与冲突检测（默认 `Alt+1` / `Alt+Shift+1`）、`safeStorage` 密钥加密存储、开机自启与 macOS 屏幕录制权限检测引导。
  - 系统托盘（Windows）/ 菜单栏（macOS）与三窗口定位逻辑（区域截图紧邻选区、全屏截图居当前屏右侧偏上）。
  - PixPin 风格区域选区状态机与全屏冻结遮罩 UI：`idle → dragging → adjusting → confirmed / cancelled`，支持四边八角微调柄、内部拖拽平移、实时尺寸提示、双击/`Enter`/`✓` 确认、`Esc`/右键/`✕` 取消。
- **验收标准**：主进程多屏 DPI 裁剪坐标与快捷键冲突单元测试通过；通过测试接缝 #2 跑通区域选区状态机全套鼠标/键盘交互集成测试。

### Phase 4：流式悬浮结果卡 UI（核心阅读心流）
- **目标**：打造高可读、低打扰、默认全部展开的悬浮阅读卡片体验。
- **核心交付**：
  - 无边框圆角悬浮卡与顶部工具栏（图钉置顶、复制中文译文、复制英文原文、重新解析、关闭；流式期间防误触失焦关闭，完成后未置顶失焦/`Esc` 隐藏）。
  - 流式优先渲染：先显示自然中文意译 + 分色高亮英文原文（区分 `polysemy` / `phrase` / `advanced`，点击高亮词定位到下方卡片；悬停/点击任意未高亮英文词触发 `lookupWordInRecord` 并原地流式插入新卡）。
  - 默认全部展开的核心意象词条卡：一秒脑海画面、一句话大白话词源锚点、3~5 条演化脉络（高亮当前语境义项）、短语字面→引申拆解。
  - 一键「画意象图」内嵌渲染净化 SVG、系统离线 Web Speech API 美/英音发音、一键「收藏」与「已掌握 / 以后跳过」、清晰错误提示与「重试 / 模型设置」快捷按钮。
- **验收标准**：通过测试接缝 #2 跑通流式增量显示、词条默认全展开、原文点词补查、SVG 生成展示、收藏/已掌握/置顶及异常重试等交互测试。

### Phase 5：主窗口（截图历史、个人词条库与设置页）
- **目标**：补全本地沉淀回看、词库检索与系统配置管理。
- **核心交付**：
  - **截图历史视图**：时间倒序卡片流（缩略图、识别原文、中文译文、关联词条）、全文搜索、详情查看与删除单条记录。
  - **个人词条库视图**：去重词条列表，按分类（多义词/短语/进阶词）、收藏、已掌握筛选与搜索，展示核心画面、演化脉络、缓存 SVG 图以及历史遇到过的全部原句。
  - **设置页**：多模型预设管理（Gemini/OpenAI 兼容/Claude、加密 API Key）、网络代理模式与「测试连接」、全局快捷键自定义（含冲突告警与 `Alt+X` 建议）、自定义数据目录 + 一键迁移与同步盘并发提示、一键导出 Markdown/JSON、开机自启开关、macOS 屏幕录制权限引导卡片。
- **验收标准**：通过测试接缝 #2 跑通历史全文检索、词库多维筛选、模型预设保存与连接测试、导出与目录迁移 UI 流程测试。

### Phase 6：Prompt 精调、Electron 端到端冒烟测试与跨平台打包
- **目标**：确保真实 Electron 打包产物可稳定运行，完成跨平台交付准备。
- **核心交付**：
  - 1~2 条 Playwright（Electron 模式）端到端冒烟测试：验证真实应用启动、托盘/主窗口无报错打开、Preload `window.sniplex` 注入成功、设置页可交互渲染。
  - 多模态与核心意象 Prompt 迭代校准（确保物理画面感、大白话词源、演化隐喻桥梁质量）。
  - `electron-builder` 配置（Windows NSIS / macOS DMG、应用图标、`NSScreenCaptureUsageDescription` 权限说明）。
- **验收标准**：全量单元 + 集成 + E2E 冒烟测试通过，构建产物可正常启动运行。
