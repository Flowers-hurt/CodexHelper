'use strict';

const $ = (id) => document.getElementById(id);
const editorEl = $('editor');
const procsEl = $('procs');
const fixBtn = $('fix-btn');
const logEl = $('log');
const brandDot = $('brand-dot');
const pathEl = $('config-path');

let currentStatus = null;

// ---------- 配置微缩视图 ----------
function tokenizeSection(text) {
  return `<span class="tk-section">${esc(text)}</span>`;
}
function tokenizeKV(key, val, isStr) {
  const v = isStr ? `<span class="tk-str">${esc(val)}</span>` : `<span class="tk-val">${esc(val)}</span>`;
  return `<span class="tk-key">${esc(key)}</span> = ${v}`;
}
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function row(num, codeHtml, state) {
  // state: 'ok' | 'wrong' | 'missing' | 'plain'
  const cls = state === 'ok' ? 'row ok' : state === 'wrong' || state === 'missing' ? 'row pending' : 'row';
  const tag = state === 'ok' ? '<span class="row-tag">已配置</span>'
    : state === 'wrong' ? '<span class="row-tag">将修改</span>'
    : state === 'missing' ? '<span class="row-tag">待写入</span>' : '';
  return `<div class="${cls}"><span class="row-num">${num}</span><code class="row-code">${codeHtml}</code>${tag}</div>`;
}

function renderEditor(status) {
  const { exists, analysis, configPath } = status;
  if (!exists) {
    editorEl.innerHTML = `<div class="editor-msg">未找到配置文件 <b>${esc(configPath)}</b><br>请先运行过一次 Codex / ChatGPT，或确认 CODEX_HOME 设置。</div>`;
    return 'error';
  }
  if (!analysis || !analysis.ok) {
    const msg = analysis && analysis.error === 'no-provider'
      ? '配置中没有自定义 Provider（<b>[model_providers.xxx]</b> 段）。<br>请先在 sub2api 后台复制 Codex 配置并写入后再修复。'
      : analysis && analysis.error === 'provider-section-missing'
        ? `顶层指定了 <b>model_provider = "${esc(analysis.provider || '')}"</b>，但找不到对应的 Provider 段。`
        : '配置文件读取失败。';
    editorEl.innerHTML = `<div class="editor-msg">${msg}</div>`;
    return 'error';
  }

  const it = analysis.items;
  const rows = [];
  rows.push(row(1, tokenizeSection(`[model_providers.${analysis.provider}]`), 'plain'));
  rows.push(row(2, tokenizeKV('requires_openai_auth', 'false'), it.auth));
  rows.push(row(3, tokenizeKV('http_headers', '{ "x-openai-actor-authorization" = … }', true), it.header));
  rows.push('<div class="row blank"></div>');
  rows.push(row(4, tokenizeSection('[features]'), 'plain'));
  rows.push(row(5, tokenizeKV('image_generation', 'true'), it.imageGen));
  editorEl.innerHTML = rows.join('');

  const allOk = it.auth === 'ok' && it.header === 'ok' && it.imageGen === 'ok';
  return allOk ? 'ok' : 'warn';
}

function renderProcs(processes) {
  const chips = [];
  const desktopOn = processes.desktopApps.length > 0;
  const desktopName = desktopOn ? `${processes.desktopApps.join(' / ')} 桌面端` : 'ChatGPT 桌面端';
  chips.push(`<span class="chip ${desktopOn ? 'on' : ''}"><span class="chip-dot"></span>${esc(desktopName)} · ${desktopOn ? '运行中，修复时将自动重启' : '未运行'}</span>`);
  chips.push(`<span class="chip ${processes.codexCli ? 'on' : ''}"><span class="chip-dot"></span>codex 进程 · ${processes.codexCli ? '运行中' : '未运行'}</span>`);
  procsEl.innerHTML = chips.join('');
}

// ---------- 日志 ----------
function logLine(msg, em = false) {
  const empty = $('log-empty');
  if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = em ? 'log-line em' : 'log-line';
  div.textContent = msg;
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

// ---------- 状态刷新 ----------
async function refresh() {
  const status = await window.api.getStatus();
  currentStatus = status;
  pathEl.textContent = status.configPath;

  const state = renderEditor(status);
  renderProcs(status.processes);

  brandDot.className = 'brand-dot ' + (state === 'ok' ? 'ok' : state === 'warn' ? 'warn' : 'error');

  fixBtn.classList.remove('busy', 'done');
  if (state === 'error') {
    fixBtn.disabled = true;
    fixBtn.textContent = '无法修复';
  } else if (state === 'ok') {
    fixBtn.disabled = false;
    fixBtn.classList.add('done');
    fixBtn.textContent = '配置完整 · 重新检测';
  } else {
    fixBtn.disabled = false;
    fixBtn.textContent = '一键修复';
  }
  return state;
}

// ---------- 修复 ----------
async function runFix() {
  fixBtn.disabled = true;
  fixBtn.classList.remove('done');
  fixBtn.classList.add('busy');
  fixBtn.textContent = '修复中…';

  const result = await window.api.runFix();

  fixBtn.classList.remove('busy');
  const state = await refresh();
  if (result.ok && state === 'ok') {
    logLine(result.changed ? '修复完成，请新建会话测试生图。' : '配置本已完整，请新建会话测试生图。', true);
  } else if (!result.ok && result.error !== 'busy') {
    logLine('修复未完成，请根据上方提示处理。', true);
  }
}

// ---------- 事件 ----------
window.api.onFixLog((msg) => logLine(msg));

fixBtn.addEventListener('click', async () => {
  if (fixBtn.classList.contains('done')) {
    // 配置完整时按钮用作重新检测
    fixBtn.textContent = '检测中…';
    await refresh();
    return;
  }
  await runFix();
});

$('reveal-btn').addEventListener('click', () => window.api.revealConfig());

refresh();
// 进程状态轮询（仅刷新芯片，不打扰其它区域）
setInterval(async () => {
  if (fixBtn.classList.contains('busy')) return;
  const status = await window.api.getStatus();
  renderProcs(status.processes);
}, 5000);
