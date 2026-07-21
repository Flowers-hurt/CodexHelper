#!/usr/bin/env bash
# ============================================================
# Codex 图片生成配置修复脚本 (macOS / Linux)
# 参考: https://github.com/Wei-Shaw/sub2api/issues/4438
#
# 功能:
#   1. 检测 ChatGPT/Codex 桌面端(新版已合并,codex 内置于 ChatGPT.app)
#      及 codex CLI 是否在运行，在运行则退出/结束，改完后自动重开桌面端
#   2. 找到 ~/.codex/config.toml 中正在使用的 model provider
#   3. 在该 provider 段中添加(已存在则跳过):
#        requires_openai_auth = false
#        http_headers = { "x-openai-actor-authorization" = "local-image-extension" }
#   4. 添加(已存在则跳过):
#        [features]
#        image_generation = true
#
# 修改前会自动备份为 config.toml.bak.时间戳
# 支持 CODEX_HOME 环境变量指定 .codex 目录
# ============================================================
set -euo pipefail

CODEX_DIR="${CODEX_HOME:-$HOME/.codex}"
CONFIG="$CODEX_DIR/config.toml"
HEADER_LINE='http_headers = { "x-openai-actor-authorization" = "local-image-extension" }'

# ---------- 1. 检测并结束正在运行的 Codex / ChatGPT ----------
# 新版 ChatGPT 桌面端与 codex 已合并：ChatGPT.app 内置的 codex 以 app-server
# 进程运行，直接 pkill codex 会导致 App 弹出"ChatGPT 已意外停止"。
# 因此对桌面端先走优雅退出(quit)，脚本结束后再自动重新打开。
apps_to_relaunch=""
for app in ChatGPT Codex; do
  if pgrep -xq "$app" 2>/dev/null; then
    echo "[!] 检测到 $app 桌面端正在运行，正在优雅退出..."
    osascript -e "tell application \"$app\" to quit" >/dev/null 2>&1 || true
    apps_to_relaunch="$apps_to_relaunch $app"
  fi
done
if [ -n "$apps_to_relaunch" ]; then
  for i in 1 2 3 4 5 6 7 8 9 10; do
    still=0
    for app in $apps_to_relaunch; do
      if pgrep -xq "$app" 2>/dev/null; then still=1; fi
    done
    if [ "$still" -eq 0 ]; then break; fi
    sleep 1
  done
  for app in $apps_to_relaunch; do
    if pgrep -xq "$app" 2>/dev/null; then pkill -9 -x "$app" 2>/dev/null || true; fi
  done
  echo "[+] 桌面端已退出。"
fi

# 结束残留的 codex 进程(终端里的 codex CLI 等)
if pgrep -x codex >/dev/null 2>&1; then
  echo "[!] 检测到 codex 进程仍在运行，正在结束..."
  pkill -x codex 2>/dev/null || true
  sleep 1
  if pgrep -x codex >/dev/null 2>&1; then
    pkill -9 -x codex 2>/dev/null || true
  fi
  echo "[+] codex 进程已结束。"
else
  echo "[i] 没有残留的 codex 进程。"
fi

# ---------- 2. 检查配置文件 ----------
if [ ! -f "$CONFIG" ]; then
  echo "[x] 错误: 未找到配置文件 $CONFIG" >&2
  exit 1
fi

# ---------- 3. 找到正在使用的 provider ----------
provider=$(awk '
  /^[[:space:]]*\[/ { exit }
  /^[[:space:]]*model_provider[[:space:]]*=/ {
    if (match($0, /"[^"]*"/)) { print substr($0, RSTART + 1, RLENGTH - 2) }
    exit
  }' "$CONFIG")

if [ -z "$provider" ]; then
  provider=$(sed -nE 's/^\[model_providers\."?([^]"]+)"?\][[:space:]]*$/\1/p' "$CONFIG" | head -n 1)
  if [ -n "$provider" ]; then
    echo "[i] 顶层未设置 model_provider，使用配置中的第一个 provider: $provider"
  fi
fi

if [ -z "$provider" ]; then
  echo "[x] 错误: 配置中没有找到任何自定义 provider ([model_providers.xxx] 段)" >&2
  exit 1
fi

if ! grep -qF "[model_providers.$provider]" "$CONFIG" \
   && ! grep -qF "[model_providers.\"$provider\"]" "$CONFIG"; then
  echo "[x] 错误: model_provider = \"$provider\"，但配置中找不到对应的 [model_providers.$provider] 段" >&2
  exit 1
fi
echo "[i] 当前使用的 provider: $provider"

# ---------- 4. 重写配置 ----------
tmp=$(mktemp)
awk -v prov="$provider" -v hdrline="$HEADER_LINE" '
BEGIN {
  h1 = "[model_providers." prov "]"
  h2 = "[model_providers.\"" prov "\"]"
}
function note(msg) { print "    " msg > "/dev/stderr" }
function flush_prov() {
  if (!seen_auth) { print "requires_openai_auth = false"; note("[+] 已添加 requires_openai_auth = false") }
  if (!seen_hdr)  { print hdrline; note("[+] 已添加 x-openai-actor-authorization 请求头") }
}
function flush_feat() {
  if (!seen_img) { print "image_generation = true"; note("[+] 已在 [features] 中添加 image_generation = true") }
}
function emit_blanks() { while (nblank > 0) { print ""; nblank-- } }
{
  line = $0
  t = line
  gsub(/^[[:space:]]+|[[:space:]]+$/, "", t)
  if (t ~ /^\[/) {
    if (in_prov) { flush_prov(); in_prov = 0 }
    if (in_feat) { flush_feat(); in_feat = 0 }
    emit_blanks()
    if (t == h1 || t == h2) in_prov = 1
    else if (t == "[features]") { in_feat = 1; feat_found = 1 }
    print line
    next
  }
  if ((in_prov || in_feat) && t == "") { nblank++; next }
  emit_blanks()
  if (in_prov) {
    if (line ~ /^[[:space:]]*requires_openai_auth[[:space:]]*=/) {
      seen_auth = 1
      if (line ~ /=[[:space:]]*false/) { print line; note("[=] requires_openai_auth = false 已存在，跳过") }
      else { print "requires_openai_auth = false"; note("[~] 已将 requires_openai_auth 改为 false") }
      next
    }
    if (line ~ /^[[:space:]]*http_headers[[:space:]]*=/) {
      seen_hdr = 1
      if (line ~ /x-openai-actor-authorization/) { print line; note("[=] x-openai-actor-authorization 请求头已存在，跳过") }
      else if (line ~ /\{[[:space:]]*\}/) { print hdrline; note("[+] 已添加 x-openai-actor-authorization 请求头") }
      else {
        sub(/\}[^}]*$/, ", \"x-openai-actor-authorization\" = \"local-image-extension\" }", line)
        print line
        note("[~] 已在现有 http_headers 中合并 x-openai-actor-authorization 请求头")
      }
      next
    }
  }
  if (in_feat && line ~ /^[[:space:]]*image_generation[[:space:]]*=/) {
    seen_img = 1
    if (line ~ /=[[:space:]]*true/) { print line; note("[=] image_generation = true 已存在，跳过") }
    else { print "image_generation = true"; note("[~] 已将 image_generation 改为 true") }
    next
  }
  print line
}
END {
  if (in_prov) flush_prov()
  if (in_feat) flush_feat()
  emit_blanks()
  if (!feat_found) {
    print ""
    print "[features]"
    print "image_generation = true"
    note("[+] 已添加 [features] 段并设置 image_generation = true")
  }
}
' "$CONFIG" > "$tmp"

# ---------- 5. 对比并写回 ----------
if cmp -s "$CONFIG" "$tmp"; then
  rm -f "$tmp"
  echo "[✓] 所有配置均已存在，无需修改。"
else
  backup="$CONFIG.bak.$(date +%Y%m%d_%H%M%S)"
  cp "$CONFIG" "$backup"
  mv "$tmp" "$CONFIG"
  echo "[✓] 配置已更新，原文件已备份为: $backup"
fi

# ---------- 6. 重新启动之前退出的桌面端 ----------
if [ -n "$apps_to_relaunch" ]; then
  for app in $apps_to_relaunch; do
    open -a "$app" 2>/dev/null || true
  done
  echo "[✓] 已重新启动:$apps_to_relaunch"
fi
echo "[✓] 完成。注意:"
echo "    - 必须【新建】会话/task 才会加载图片工具，旧会话不会重新加载"
echo "    - 如在 VS Code / JetBrains 中使用 Codex 插件，请手动重启对应会话"
echo "    - sub2api 后台请使用 API Key Mode，不要选旧的兼容模式"
