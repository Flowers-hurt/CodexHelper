'use strict';

const assert = require('assert');
const { analyze, patch } = require('../lib/patcher');

let passed = 0;
function t(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// 1. 全新配置：三项全缺
t('全新配置补齐三项', () => {
  const input = [
    'model_provider = "sub2api"',
    '',
    '[model_providers.sub2api]',
    'name = "s"',
    'base_url = "https://x/v1"',
    '',
    '[tui]',
    'theme = "dark"',
  ].join('\n');
  const r = patch(input);
  assert.ok(r.changed);
  assert.strictEqual(r.changes.length, 3);
  assert.ok(r.content.includes('requires_openai_auth = false'));
  assert.ok(r.content.includes('x-openai-actor-authorization'));
  assert.ok(r.content.includes('[features]\nimage_generation = true'));
  // 插入位置在 provider 段内容之后、空行之前
  assert.ok(r.content.indexOf('base_url') < r.content.indexOf('requires_openai_auth'));
  assert.ok(r.content.indexOf('requires_openai_auth') < r.content.indexOf('[tui]'));
});

// 2. 幂等：再跑一次不变
t('幂等', () => {
  const once = patch('model_provider = "a"\n[model_providers.a]\nbase_url = "https://x"');
  const twice = patch(once.content);
  assert.strictEqual(twice.changed, false);
  assert.strictEqual(twice.changes.length, 0);
});

// 3. true 改 false / 合并 headers / false 改 true
t('修正已有的错误值并合并 headers', () => {
  const input = [
    'model_provider = "my api"',
    '[model_providers."my api"]',
    'requires_openai_auth = true',
    'http_headers = { "x-custom" = "abc" }',
    '[features]',
    'image_generation = false',
  ].join('\n');
  const r = patch(input);
  assert.ok(r.content.includes('requires_openai_auth = false'));
  assert.ok(!/requires_openai_auth = true/.test(r.content));
  assert.ok(r.content.includes('"x-custom" = "abc" , "x-openai-actor-authorization" = "local-image-extension" }'));
  assert.ok(r.content.includes('image_generation = true'));
});

// 4. 无顶层 model_provider 回退到第一个 provider 段
t('回退到第一个 provider 段', () => {
  const st = analyze('[model_providers.relay]\nbase_url = "https://x"');
  assert.strictEqual(st.provider, 'relay');
  assert.strictEqual(st.providerFallback, true);
});

// 5. 错误场景
t('无 provider 报错', () => {
  assert.strictEqual(analyze('model = "gpt-5"').error, 'no-provider');
  assert.strictEqual(analyze('model_provider = "x"\nmodel = "y"').error, 'provider-section-missing');
});

// 6. [features] 已有其它键时保留
t('保留 features 中已有键', () => {
  const input = [
    'model_provider = "c"',
    '[model_providers.c]',
    'base_url = "https://x"',
    '[features]',
    'js_repl = false',
  ].join('\n');
  const r = patch(input);
  assert.ok(r.content.includes('js_repl = false'));
  assert.ok(r.content.includes('image_generation = true'));
  assert.ok(!/\[features\][\s\S]*\[features\]/.test(r.content));
});

// 7. 空 http_headers
t('空 http_headers 直接替换', () => {
  const r = patch('model_provider = "c"\n[model_providers.c]\nhttp_headers = {}');
  assert.ok(r.content.includes('http_headers = { "x-openai-actor-authorization" = "local-image-extension" }'));
});

// 8. analyze 状态标记
t('analyze 状态标记', () => {
  const st = analyze([
    'model_provider = "c"',
    '[model_providers.c]',
    'requires_openai_auth = true',
    'http_headers = { "x-openai-actor-authorization" = "local-image-extension" }',
  ].join('\n'));
  assert.deepStrictEqual(st.items, { auth: 'wrong', header: 'ok', imageGen: 'missing' });
});

console.log(`\n${passed} 个测试全部通过`);
