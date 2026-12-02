import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('order card buttons keep the label and its arrow on one line', async () => {
  const css = await readFile(new URL('./OrdersPage.css', import.meta.url), 'utf8');
  const rule = css.match(/\.orders-card-actions :is\(a, button\) \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /display: inline-flex;/, 'a grid stacks "Lihat detail" over "→"');
  assert.match(rule, /white-space: nowrap;/);
});
