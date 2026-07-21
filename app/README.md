# Codex 生图修复器

跨平台桌面小工具（Electron），一键修复 Codex / ChatGPT 使用 sub2api 自定义
Provider 时无法生成图片的问题。
参考: [Wei-Shaw/sub2api#4438](https://github.com/Wei-Shaw/sub2api/issues/4438)

## 它做什么

1. 读取 `~/.codex/config.toml`（Windows 为 `%USERPROFILE%\.codex\config.toml`，
   支持 `CODEX_HOME` 环境变量），找到正在使用的 Provider
2. 以"配置微缩视图"展示三项关键配置的状态（已配置 / 将修改 / 待写入）：
   - `requires_openai_auth = false`
   - `http_headers = { "x-openai-actor-authorization" = "local-image-extension" }`
   - `[features]` → `image_generation = true`
3. 一键修复：
   - 优雅退出 ChatGPT / Codex 桌面端（新版 ChatGPT 内置 codex，直接杀进程
     会弹"意外停止"，所以走 App 退出），结束残留 codex 进程
   - 备份原配置后写入缺失项（已有其它 http_headers 会合并而不是覆盖）
   - 自动重新打开之前退出的桌面端
4. 已配置的项自动跳过，重复运行安全（幂等）

修复后必须**新建会话 / task** 才会加载图片工具；sub2api 用户后台需选择
**API Key Mode**（不要用旧的兼容模式）；`auth.json` 中的 `OPENAI_API_KEY` 保留不动。

## 开发运行

```bash
npm install
npm start        # 启动应用
npm test         # 补丁逻辑单元测试
```

## 打包分发

```bash
npm run dist:mac   # 在 macOS 上产出 dmg (arm64 + x64)
npm run dist:win   # 在 Windows 上产出 NSIS 安装包 + 免安装 portable exe
```

产物在 `dist/` 目录。未配置代码签名，macOS 首次打开需右键 → 打开；
Windows SmartScreen 需点"仍要运行"。

## 结构

```
main.js            主进程：窗口 + IPC（状态检测 / 一键修复）
preload.js         contextBridge 安全桥接
lib/patcher.js     config.toml 补丁逻辑（纯函数，有单测）
lib/system.js      跨平台进程管理、备份写回
renderer/          界面（原生 HTML/CSS/JS，无框架依赖）
test/              单元测试
```
