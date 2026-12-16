import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');

test('connector panel paints a spinner while its catalog or installed list loads', () => {
  assert.match(html, /\.loading-spinner\s*\{/);
  assert.match(html, /<main id="main"><div class="empty loading" role="status">/);
  assert.match(html, /function loadingViewHtml\(\)/);
  assert.equal(html.match(/main\.innerHTML = loadingViewHtml\(\);/g)?.length, 2);
});

test('connector panel inline script still compiles', () => {
  const script = html.match(/<script>([\s\S]*?)<\/script>/u)?.[1];
  assert.equal(typeof script, 'string');
  assert.doesNotThrow(() => new vm.Script(script));
});
