import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Sales visit board takes every colour from the site theme', async () => {
  const css = await readFile(new URL('./SalesVisitBoard.css', import.meta.url), 'utf8');
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Fixed colours ignore the chosen accent (blue, green, purple, orange) and dark mode.
  assert.deepEqual(withoutComments.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) || [], []);
  assert.match(css, /var\(--color-link\)/);
});
