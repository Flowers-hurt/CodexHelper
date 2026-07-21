# AGENTS.md — 给 AI 编码代理的项目说明

## 项目是什么

修复 Codex/ChatGPT + sub2api 自定义 Provider 无法生图的工具集
（背景见 README 和 sub2api issue #4438）。三个交付物，功能必须保持一致：

1. `codex-image-fix.sh` — macOS/Linux 脚本（bash + awk，兼容 macOS 自带 bash 3.2）
2. `codex-image-fix.bat` — Windows 脚本（batch + PowerShell 混合体，见下方注意事项）
3. `app/` — Electron 桌面应用（原生 HTML/CSS/JS，无前端框架）

## 常用命令

```bash
cd app
npm start          # 本地运行应用
npm test           # patcher 单元测试（纯 Node，秒级），改 lib/patcher.js 后必跑
npm run dist:mac   # macOS 打 dmg；dist:win 也可在 macOS 交叉构建
# 本机网络下 electron-builder 内置下载器易断流，需设
# ELECTRON_MIRROR / ELECTRON_BUILDER_BINARIES_MIRROR 指向 npmmirror；
# Electron 大包实在下不动时用 @electron/get(node_modules 里有)拉取后
# 放平铺到 ~/Library/Caches/electron/electron-v<版本>-<平台>-<架构>.zip
SCREENSHOT_PATH=/tmp/ui.png npm start   # 自动截图后退出，核对 UI 用
CODEX_HOME=/tmp/fixture npm start       # 指向测试配置，避免碰真实 ~/.codex
```

## 关键约束（踩过的坑，勿回退）

### 1. 不要直接杀 codex 进程

新版 ChatGPT 桌面端与 codex 已合并：`/Applications/ChatGPT.app/Contents/Resources/codex`
以 app-server 模式运行，**进程名就是 `codex`**。直接 `pkill -x codex` /
`taskkill /IM codex.exe` 会杀掉桌面端后端，用户看到"ChatGPT 已意外停止"。

正确顺序（三个交付物都已实现，改动时保持）：
先优雅退出桌面 App（macOS `osascript quit`，Windows `CloseMainWindow()`）
→ 等待最多 10 秒 → 强杀残留 → 修改配置 → 自动重开之前退出的 App。

### 2. 补丁逻辑的行为约定

- 幂等：重复运行不产生任何 diff
- `requires_openai_auth = true` → 改为 `false`（不是跳过）
- 已有其它 `http_headers` → 在 inline table 里**合并**新 header，不覆盖；
  空表 `{}` 直接整行替换（避免产生 `{, ...}` 非法 TOML）
- `[features]` 已有其它键（如 `js_repl`）→ 保留，只补 `image_generation`
- Provider 定位：顶层 `model_provider = "x"`（第一个 `[` section 之前）；
  没有则回退到第一个 `[model_providers.*]` 段；支持带引号的段名
  `[model_providers."my api"]`
- 新增行插入在 provider 段内容之后、段尾空行之前（空行缓冲逻辑）
- 写入前必须备份 `config.toml.bak.YYYYMMDD_HHMMSS`

改这套逻辑时三处要同步：`app/lib/patcher.js`（有单测，权威实现）、
sh 里的 awk 程序、bat 里的 PowerShell。

### 3. Windows bat 的特殊性

- 文件是 batch + PowerShell 混合体：首行 `<# :` 让 cmd 当作标签跳过、
  PowerShell 当作注释块开始；batch 部分在 `<# ... #>` 内，PS 部分在其后。
  **batch 部分内不能出现 `#>`**
- 文件必须保持纯 ASCII（消息用英文）：无 BOM 的 UTF-8 中文在
  Windows PowerShell 5.1 下会乱码，带 BOM 又会破坏首行混合体解析
- 读写 config.toml 走 .NET API（`[System.IO.File]::ReadAllLines/WriteAllLines`），
  不用 `Get-Content`/`Set-Content`——后者在 PS 5.1 默认 ANSI 编码，会毁掉中文注释

### 4. Electron 应用

- 安全基线：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`，
  渲染进程只通过 `preload.js` 的 contextBridge 调用能力，保持这个结构
- `lib/patcher.js` 是纯函数（无 IO），这是它可单测的前提，别往里加 fs 调用
- UI 是"仪表面板"风格：深蓝墨底 `#10161F` + 琥珀 `#FFB454`，签名元素是
  config.toml 微缩视图（行号 + 语法着色 + 状态标记：已配置/将修改/待写入）。
  改 UI 时用截图模式自查

### 5. 测试时的隔离

任何会执行"杀进程/退出 App"路径的测试，都要注意用户本机可能正开着
ChatGPT 桌面端。用 `CODEX_HOME` 指向 fixture 只隔离了配置文件，
**没有隔离进程操作**。sh 脚本可用假 `pgrep` 存根
（`printf '#!/bin/sh\nexit 1\n' > stub/pgrep`，前置到 PATH）；
应用端单独用 node 调 `patcher.patch` + `system.backupAndWrite` 验证，
不要在真机上无脑触发完整修复流程。

## 用户环境备忘

- macOS，新版合并形态 ChatGPT.app；旧 `/Applications/Codex.app` 共存；
  JetBrains 里还有 codex-acp（node 进程，不要按名字杀 node）
- 真实配置 `~/.codex/config.toml` 的 provider 名为 `custom`，
  三项修复配置已全部就位；`auth.json` 只有 `OPENAI_API_KEY`
