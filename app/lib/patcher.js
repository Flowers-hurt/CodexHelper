'use strict';

// config.toml 补丁逻辑（纯函数，不碰文件系统，便于测试）
// 参考: https://github.com/Wei-Shaw/sub2api/issues/4438

const HEADER_LINE =
  'http_headers = { "x-openai-actor-authorization" = "local-image-extension" }';
const AUTH_LINE = 'requires_openai_auth = false';
const IMG_LINE = 'image_generation = true';

function findProvider(lines) {
  // 顶层 model_provider = "xxx"（第一个 section 之前）
  for (const line of lines) {
    if (/^\s*\[/.test(line)) break;
    const m = line.match(/^\s*model_provider\s*=\s*"([^"]*)"/);
    if (m) return { name: m[1], fallback: false };
  }
  // 回退：第一个 [model_providers.xxx] 段
  for (const line of lines) {
    const m = line.trim().match(/^\[model_providers\.("?)([^\]"]+)\1\]$/);
    if (m) return { name: m[2], fallback: true };
  }
  return null;
}

function providerHeaders(name) {
  return [`[model_providers.${name}]`, `[model_providers."${name}"]`];
}

// 分析当前配置状态。返回:
// { ok, error?, provider?, providerFallback?, items: { auth, header, imageGen } }
// 每项状态: 'ok' | 'wrong' | 'missing'
function analyze(content) {
  const lines = content.split(/\r?\n/);
  const prov = findProvider(lines);
  if (!prov) {
    return { ok: false, error: 'no-provider' };
  }
  const [h1, h2] = providerHeaders(prov.name);
  let inProv = false;
  let inFeat = false;
  let provFound = false;
  const items = { auth: 'missing', header: 'missing', imageGen: 'missing' };

  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('[')) {
      inProv = t === h1 || t === h2;
      if (inProv) provFound = true;
      inFeat = t === '[features]';
      continue;
    }
    if (inProv) {
      if (/^\s*requires_openai_auth\s*=/.test(line)) {
        items.auth = /=\s*false/.test(line) ? 'ok' : 'wrong';
      } else if (/^\s*http_headers\s*=/.test(line)) {
        items.header = line.includes('x-openai-actor-authorization') ? 'ok' : 'wrong';
      }
    }
    if (inFeat && /^\s*image_generation\s*=/.test(line)) {
      items.imageGen = /=\s*true/.test(line) ? 'ok' : 'wrong';
    }
  }
  if (!provFound) {
    return { ok: false, error: 'provider-section-missing', provider: prov.name };
  }
  return { ok: true, provider: prov.name, providerFallback: prov.fallback, items };
}

// 打补丁。返回 { content, changed, changes: [说明], error? }
function patch(content) {
  const st = analyze(content);
  if (!st.ok) return { content, changed: false, changes: [], error: st.error, provider: st.provider };

  const [h1, h2] = providerHeaders(st.provider);
  const lines = content.split(/\r?\n/);
  const out = [];
  const changes = [];
  let inProv = false;
  let inFeat = false;
  let featFound = false;
  let seenAuth = false;
  let seenHdr = false;
  let seenImg = false;
  let blanks = 0;

  const emitBlanks = () => { while (blanks > 0) { out.push(''); blanks--; } };
  const flushProv = () => {
    if (!seenAuth) { out.push(AUTH_LINE); changes.push('已添加 requires_openai_auth = false'); }
    if (!seenHdr) { out.push(HEADER_LINE); changes.push('已添加 x-openai-actor-authorization 请求头'); }
  };
  const flushFeat = () => {
    if (!seenImg) { out.push(IMG_LINE); changes.push('已在 [features] 中添加 image_generation = true'); }
  };

  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('[')) {
      if (inProv) { flushProv(); inProv = false; }
      if (inFeat) { flushFeat(); inFeat = false; }
      emitBlanks();
      if (t === h1 || t === h2) inProv = true;
      else if (t === '[features]') { inFeat = true; featFound = true; }
      out.push(line);
      continue;
    }
    if ((inProv || inFeat) && t === '') { blanks++; continue; }
    emitBlanks();
    if (inProv) {
      if (/^\s*requires_openai_auth\s*=/.test(line)) {
        seenAuth = true;
        if (/=\s*false/.test(line)) out.push(line);
        else { out.push(AUTH_LINE); changes.push('已将 requires_openai_auth 改为 false'); }
        continue;
      }
      if (/^\s*http_headers\s*=/.test(line)) {
        seenHdr = true;
        if (line.includes('x-openai-actor-authorization')) out.push(line);
        else if (/\{\s*\}/.test(line)) { out.push(HEADER_LINE); changes.push('已添加 x-openai-actor-authorization 请求头'); }
        else {
          out.push(line.replace(/\}[^}]*$/, ', "x-openai-actor-authorization" = "local-image-extension" }'));
          changes.push('已在现有 http_headers 中合并 x-openai-actor-authorization');
        }
        continue;
      }
    }
    if (inFeat && /^\s*image_generation\s*=/.test(line)) {
      seenImg = true;
      if (/=\s*true/.test(line)) out.push(line);
      else { out.push(IMG_LINE); changes.push('已将 image_generation 改为 true'); }
      continue;
    }
    out.push(line);
  }
  if (inProv) flushProv();
  if (inFeat) flushFeat();
  emitBlanks();
  if (!featFound) {
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push('[features]');
    out.push(IMG_LINE);
    changes.push('已添加 [features] 段并设置 image_generation = true');
  }

  const result = out.join('\n');
  return {
    content: result,
    changed: result !== content,
    changes,
    provider: st.provider,
  };
}

module.exports = { analyze, patch, HEADER_LINE, AUTH_LINE, IMG_LINE };
