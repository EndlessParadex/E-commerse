import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('gaya futuristik: font sendiri, warna ikut aksen, gerak bisa dimatikan', async () => {
  const [css, fonts, main] = await Promise.all([
    read('./future.css'),
    read('./fonts.css'),
    read('../main.jsx'),
  ]);
  // Self-hosted like Inter: no Google Fonts request and the CSP can stay 'self'.
  assert.match(fonts, /font-family: 'Space Grotesk';[\s\S]*space-grotesk-latin-wght-normal\.woff2/);
  assert.doesNotMatch(fonts + css, /fonts\.googleapis/);
  await readFile(new URL('../assets/fonts/space-grotesk/OFL.txt', import.meta.url));
  // Colours derive from the chosen accent rather than a fixed blue.
  assert.match(css, /--future-gradient:[\s\S]*var\(--color-action\)/);
  // Dark mode gets its own glass.
  assert.match(css, /:root\[data-theme='dark'\] \{[\s\S]*--future-glass:/);
  // "Latar bergerak" off and reduced motion both stop the bubbles and the live dot.
  for (const guard of [
    /data-appearance-bg-motion='off'\] \.bam-hero::before/,
    /prefers-reduced-motion/,
  ])
    assert.match(css, guard);
  // Blur has a solid fallback.
  assert.match(css, /@supports not \(\(backdrop-filter/);
  assert.match(main, /import '\.\/styles\/future\.css';/);
});

test('sidebar Admin kaca: dimuat terakhir, gerak bisa dimatikan, cetak tetap polos', async () => {
  const [css, page] = await Promise.all([
    read('../pages/AdminGlass.css'),
    read('../pages/AdminPage.jsx'),
  ]);
  // After the older admin layers, so its rules win without !important.
  assert.match(page, /import '\.\/AdminUnifiedUI\.css';\nimport '\.\/AdminGlass\.css';/);
  assert.match(css, /\.admin-shell \.admin-sidebar \{[\s\S]*backdrop-filter: blur/);
  assert.match(css, /data-appearance-bg-motion='off'\] \.admin-shell::before/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /@media print \{[\s\S]*\.admin-shell::before/);
  // The sidebar still scrolls, but its scrollbar stays hidden.
  assert.match(css, /\.admin-sidebar \{\s*scrollbar-width: none;/);
  assert.match(css, /\.admin-sidebar::-webkit-scrollbar \{\s*display: none;/);
  // Panels inside the content use the same glass as the sidebar.
  assert.match(css, /\.admin-content[\s\S]*\.admin-panel[\s\S]*background: var\(--future-glass\)/);
});
