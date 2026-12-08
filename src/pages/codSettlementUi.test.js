import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement, useState } from 'react';

test('dialog barang sampai: Lunas, Bayar sebagian dan Ngutang menghitung sisa utang', async () => {
  const dom = new Window({ url: 'http://fixture.test/' });
  const previous = Object.fromEntries(
    ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'].map((key) => [
      key,
      globalThis[key],
    ]),
  );
  Object.assign(globalThis, {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const vite = await createServer({
    configFile: false,
    resolve: { preserveSymlinks: true },
    oxc: { jsx: { runtime: 'automatic' } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    ssr: { external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  const root = createRoot(container);
  try {
    const { default: Fields } = await vite.ssrLoadModule(
      '/src/components/admin/CodSettlementFields.jsx',
    );
    const Harness = () => {
      const [value, setValue] = useState({ mode: 'paid', amount: '', note: '' });
      return createElement(Fields, { total: 512400, value, onChange: setValue });
    };
    await act(async () => root.render(createElement(Harness)));
    const text = () => container.textContent.replace(/\s+/g, ' ');
    const press = async (label) => {
      const button = [...container.querySelectorAll('button')].find(
        (node) => node.textContent === label,
      );
      await act(async () => button.click());
      return button;
    };
    const type = async (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value').set;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new dom.Event('input', { bubbles: true }));
      });
    };

    // Lunas: tidak ada utang, tidak ada jatuh tempo.
    assert.match(text(), /Jadi utang\s?Rp\s0/);
    assert.doesNotMatch(text(), /Jatuh tempo/);

    // Bayar sebagian: sisanya utang dan jatuh tempo 14 hari muncul.
    assert.equal((await press('Bayar sebagian')).getAttribute('aria-pressed'), 'true');
    assert.match(text(), /Isi uang yang diterima sopir/);
    await type(container.querySelector('#cod-settle-amount'), '300000');
    assert.equal(container.querySelector('#cod-settle-amount').value, '300.000');
    assert.match(text(), /Dibayar sekarang\s?Rp\s300\.000/);
    assert.match(text(), /Jadi utang\s?Rp\s212\.400/);
    assert.match(text(), /Jatuh tempo.*14 hari/);
    assert.ok(container.querySelector('#cod-settle-note'));

    // Lebih dari total ditolak.
    await type(container.querySelector('#cod-settle-amount'), '600000');
    assert.match(container.querySelector('[role="alert"]').textContent, /melebihi/);

    // Ngutang semua: seluruh total jadi utang.
    await press('Ngutang semua');
    assert.equal(container.querySelector('#cod-settle-amount'), null);
    assert.match(text(), /Jadi utang\s?Rp\s512\.400/);
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, previous);
    await vite.close();
    await dom.happyDOM.close();
  }
});
