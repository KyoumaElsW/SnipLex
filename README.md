# SnipLex

面向个人高频自用的 **Windows + macOS 跨平台桌面截图阅读辅助与核心意象词典**（Electron + React + TypeScript + `node:sqlite`）。

详细产品规格见 [docs/SPEC.md](./docs/SPEC.md)，分阶段实施记录见 [docs/PLAN.md](./docs/PLAN.md)。

## 核心特性

- **三组全局快捷键（可自定义）**：
  - **`Alt + 1`（全屏截词）**：自动定位光标所在显示器，智能聚焦主体阅读/对话内容区，忽略任务栏、浏览器标签与菜单杂音；
  - **`Alt + 2`（PixPin 风格区域截词）**：冻结当前屏幕帧、拖框松手停留、支持四边八角微调边界与内部平移，双击 / `Enter` / `✓` 确认，`Esc` / 右键 / `✕` 取消；
  - **`Alt + 3`（复原 / 隐藏悬浮卡）**：关闭悬浮卡后一键在记忆位置复原上次解析结果。
- **Windows HDR / OLED 原生色调映射截屏**：
  - 内置轻量级 Direct3D 11 + DXGI FP16 HDR 抓帧源码（`native/win/hdr-capture.cs`），在 Windows 11 开启 HDR / 自动 HDR 时自动按系统 `SDRWhiteLevel` 做 HDR→SDR 平滑色调映射，彻底避免截图发白过曝。
- **流式悬浮结果卡与核心意象法**：
  - 先秒出自然中文意译 + 三色分类高亮原文（点击任意未高亮单词即时补查）+ 词条速览胶囊；
  - 下方词条卡**默认全部展开**，以「起源根画面 → 树状分岔多义演变」呈现，支持一键生成安全净化 **SVG 起源分岔意象图解**、系统离线 TTS 美/英音发音、收藏、标记「已掌握」动态过滤、图钉置顶、以及**悬浮卡位置与大小自动记忆**。
- **日间 / 夜间 / 跟随系统三模式**：悬浮卡、主窗口与原生标题栏实时联动切换。
- **多模态 AI 网关与安全**：内置 **Gemini 原生**、**OpenAI 及兼容中转**、**Anthropic Claude** 三套协议，支持多预设一键切换、系统代理 / 直连 / HTTP & SOCKS5 手动代理与一键测试连接；API Key 通过 Electron `safeStorage` 本机加密保存。
- **本地沉淀与同步**：基于 SQLite（WAL + FTS5 全文检索）与原图目录本地持久化，支持主窗口历史检索、去重个人词条库、自定义数据目录一键迁移（适配 OneDrive / iCloud / Dropbox）及导出 Markdown / JSON。

## 快速开始

```bash
npm install            # 安装依赖
npm run build:win-hdr  # (仅 Windows HDR 用户) 编译原生 DXGI HDR 抓帧器到 build/win-hdr-capture.exe
npm run dev            # 启动本地开发模式
npm run typecheck      # 主进程 + 渲染进程 TypeScript 严格类型检查
npm test               # 运行全部 Vitest 单元与双接缝集成测试（含真实 SQLite）
npm run build          # 生产构建（out/main, out/preload, out/renderer）
npm run test:smoke     # 真实 Electron 产物拉起冒烟测试
npm run package:win    # 打包 Windows NSIS 安装包
npm run package:mac    # 打包 macOS DMG 安装包
```
