import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('header profile: one rule for every role, no store-mode exception', async () => {
  const navbar = await readFile(new URL('../layout/Navbar.css', import.meta.url), 'utf8');
  const avatar = await readFile(new URL('./AccountAvatar.css', import.meta.url), 'utf8');
  assert.doesNotMatch(
    navbar,
    /is-b2b-context \.account-trigger-name/,
    'Sales and store buyers must not lose the name that other roles show',
  );
  assert.match(
    avatar,
    /@media \(min-width: 601px\) and \(max-width: 1199px\) \{\s*\.account-trigger \.account-trigger-name \{\s*display: none;/,
    'between phone and wide desktop every role shows the photo only',
  );
});
