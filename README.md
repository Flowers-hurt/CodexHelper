# codex-image-fix — Codex 生图修复工具集

修复 Codex / ChatGPT 使用 [sub2api](https://github.com/Wei-Shaw/sub2api) 自定义
Provider 时无法生成图片的问题（[sub2api#4438](https://github.com/Wei-Shaw/sub2api/issues/4438)）。

提供两种形态：

| 形态 | 适合谁 | 位置 |
|------|--------|------|
| 命令行脚本 | 自己用、会开终端 | `codex-image-fix.sh` / `codex-image-fix.bat` |
| Electron 桌面应用 | 分发给同事、要图形界面 | `app/`（[下载安装包](https://github.com/Flowers-hurt/codex-image-fix/releases)） |

| 检测到缺失 → 一键修复 | 修复完成 |
|:---:|:---:|
| ![待修复状态](docs/screenshot-before.png) | ![配置完整状态](docs/screenshot-after.png) |

## 问题背景

新版 Codex 的 Responses Lite 请求不再接受服务端注入 hosted `image_generation`，
改由 Codex 客户端本地的 image_gen 执行器处理。若自定义 Provider 配置了
`requires_openai_auth = true`，Codex 不会为 API Key Provider 注册本地图片执行器，
生图时就会提示"当前会话未提供内置图片生成工具"。

修复 = 在 `config.toml` 正在使用的 Provider 段中写入：

```toml
requires_openai_auth = false
http_headers = { "x-openai-actor-authorization" = "local-image-extension" }

[features]
image_generation = true   # 新版已默认开启，写上无害，兼容旧版
```

配置文件位置：

- Windows: `%USERPROFILE%\.codex\config.toml`
- macOS / Linux: `~/.codex/config.toml`
- 均支持 `CODEX_HOME` 环境变量覆盖

**修复后必须做的三件事**（配置写对了仍不生效，多半是漏了这里）：

1. 彻底退出所有 Codex 会话（CLI / ChatGPT 桌面端 / VS Code / JetBrains），
   然后**新建会话**——旧会话不会重新加载工具表
2. sub2api 用户后台：API Key → 使用密钥 → Codex 配置 → 选 **API Key Mode**，
   不要用旧的"兼容模式"
3. `auth.json` 里的 `OPENAI_API_KEY` 保留不动

> ⚠️ 新版 ChatGPT 桌面端已内置 codex（进程名就是 `codex`）。直接
> `pkill codex` / `taskkill codex.exe` 会把桌面端后端杀掉，弹出
> "ChatGPT 已意外停止"。本仓库的脚本和应用都已处理：先优雅退出桌面 App，
> 改完配置再自动重开。

## 命令行脚本

```bash
# macOS / Linux
./codex-image-fix.sh

# Windows（双击运行即可）
codex-image-fix.bat
```

行为：优雅退出 ChatGPT/Codex 桌面端 → 清理残留 codex 进程 → 自动定位
Provider → 缺什么补什么（已有配置跳过，`true` 会改成 `false`，已有其它
http_headers 会合并不覆盖）→ 备份为 `config.toml.bak.时间戳` → 重开桌面端。
重复运行安全（幂等）。

## 桌面应用（`app/`）

界面化的同款能力：配置状态一目了然（已配置 / 将修改 / 待写入），一键修复，
执行日志可见。技术栈：Electron + 原生 HTML/CSS/JS，无前端框架依赖。

### npm 脚本说明

JSON 不支持注释，各脚本的用途和注意事项统一写在这里：

```bash
cd app
npm install        # 首次使用先装依赖（electron + electron-builder，约 2~6 分钟）
```

| 命令 | 作用 | 说明 |
|------|------|------|
| `npm start` | 本地运行 | 等价于 `electron .`，直接弹出应用窗口，改完代码重新运行即可，无需打包。调试渲染进程可在窗口里 `Cmd/Ctrl+Shift+I` 打开 DevTools |
| `npm test` | 单元测试 | 跑 `test/patcher.test.js`，覆盖 config.toml 补丁逻辑的 8 个场景（新增/幂等/改错值/合并 headers/回退/报错等）。纯 Node 运行，不启动 Electron，秒级完成。改过 `lib/patcher.js` 必须跑 |
| `npm run dist:mac` | macOS 打包 | 产出 `dist/*.dmg`（arm64 + x64 双架构）。只能在 macOS 上执行。未配代码签名，收到 dmg 的人首次打开需右键 → 打开 |
| `npm run dist:win` | Windows 打包 | 产出 `dist/` 下的 NSIS 一键安装包 + 免安装 portable exe（x64）。可直接在 macOS 上交叉构建（electron-builder 会自动下载 mac 版 wine 完成 exe 资源处理）。SmartScreen 拦截时点"仍要运行" |
| `npm run dist` | 当前平台打包 | 不带 `--mac/--win` 参数的 electron-builder，按当前操作系统打对应的包 |

关于打包时的下载：**只有第一次打包需要联网**。electron-builder 会下载各平台的
Electron 预编译包（每个约 100MB）和构建工具（nsis/wine 等），之后永久缓存在
`~/Library/Caches/electron{,-builder}/`（Windows 为 `%LOCALAPPDATA%\electron\Cache`），
后续打包全程离线。国内网络下载失败时加镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm run dist:mac
```

开发小技巧：

```bash
# 截图模式：渲染完成 2.5 秒后自动截图并退出，用于快速核对 UI
SCREENSHOT_PATH=/tmp/ui.png npm start

# 用测试配置运行，不碰真实的 ~/.codex/config.toml
CODEX_HOME=/tmp/my-fixture npm start
```

### 目录结构

```
app/
├── main.js            # 主进程：窗口创建 + IPC（状态检测 / 一键修复 / 定位文件）
├── preload.js         # contextBridge 安全桥接（渲染进程无 Node 权限）
├── lib/
│   ├── patcher.js     # config.toml 补丁逻辑（纯函数、无 IO，可单测）
│   └── system.js      # 跨平台：配置路径、进程检测/优雅退出/重启、备份写回
├── renderer/          # 界面（index.html / style.css / app.js）
└── test/              # 单元测试
```
