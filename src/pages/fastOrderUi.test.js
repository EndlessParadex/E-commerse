import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement } from 'react';

test('Sales fast order retains the right store, SKU and package-specific controls', async () => {
  const dom = new Window({ url: 'http://fixture.test/#/order-cepat' });
  Object.assign(globalThis, {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    ResizeObserver: dom.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.navigator,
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
  let root;
  try {
    const [{ default: FastOrderPage }, { ShopContext }] = await Promise.all(
      ['/src/pages/FastOrderPage.jsx', '/src/state/useShop.js'].map((path) =>
        vite.ssrLoadModule(path),
      ),
    );
    const { createRoot } = await import('react-dom/client');
    const host = dom.document.createElement('div');
    dom.document.body.append(host);
    root = createRoot(host);
    const mutations = [];
    const cart = {
      status: 'open',
      store: { id: 's1', storeName: 'Toko Nusantara', phone: '+6281234567890' },
      date: '2026-10-29',
      items: [
        {
          id: 'snack-pedas-23g',
          name: 'Keripik Singkong Balado 23g',
          price: 3500,
          quantity: 2,
          packaging: { packagingType: 'satuan', unitsPerPackage: 1 },
        },
      ],
    };
    const shared = {
      status: 'ready',
      role: 'sales',
      canEdit: true,
      cart,
      mutate: async (action, id, quantity) => {
        mutations.push({ action, id, quantity });
        return true;
      },
    };
    const render = async (value) =>
      act(async () =>
        root.render(
          createElement(
            ShopContext.Provider,
            { value: { shared: value, setCartMode: () => {} } },
            createElement(FastOrderPage),
          ),
        ),
      );
    await render(shared);
    assert.match(host.textContent, /Toko Nusantara/);
    assert.match(host.querySelector('h1').textContent, /Toko Nusantara/);
    assert.match(host.querySelector('.bam-fast-head').textContent, /Kirim Kamis, 29 Okt/);
    assert.match(host.querySelector('.bam-fast-status').textContent, /✓ Tersimpan/);
    const [ptBox, brandBox] = host.querySelectorAll('.bam-fast-filter select');
    assert.equal(ptBox.value, '', 'all PTs to start with');
    assert.equal(brandBox.disabled, true, 'brand waits for a PT');
    assert.ok(ptBox.options.length > 1, 'PT options come from the catalog');
    const allCount = Number(
      host.querySelector('.bam-fast-result-count').textContent.match(/\d+/)[0],
    );
    await act(async () => {
      ptBox.value = ptBox.options[1].value;
      ptBox.dispatchEvent(new dom.Event('change', { bubbles: true }));
    });
    const ptCount = Number(
      host.querySelector('.bam-fast-result-count').textContent.match(/\d+/)[0],
    );
    assert.ok(ptCount > 0 && ptCount < allCount, 'choosing a PT narrows the list');
    assert.equal(host.querySelectorAll('.bam-fast-filter select')[1].disabled, false);
    await act(async () => {
      const box = host.querySelectorAll('.bam-fast-filter select')[0];
      box.value = '';
      box.dispatchEvent(new dom.Event('change', { bubbles: true }));
    });
    assert.match(host.querySelector('.bam-fast-cart-link').textContent, /Rp/);
    const quantityInput = host.querySelector(
      'input[aria-label="Jumlah Keripik Singkong Balado 23g"]',
    );
    assert.ok(quantityInput, 'jumlah dapat diisi langsung');
    assert.equal(quantityInput.min, '0');
    assert.equal(quantityInput.max, '999');
    const add = host.querySelector('button[aria-label="Tambah Keripik Singkong Balado 23g"]');
    assert.ok(add && !add.disabled);
    await act(async () => add.click());
    assert.deepEqual(mutations[0], { action: 'set', id: 'snack-pedas-23g', quantity: 3 });
    const addOther = host.querySelector('button[aria-label="Tambah Bumbu Rendang Premium 23g"]');
    assert.ok(addOther && !addOther.disabled);
    await act(async () => addOther.click());
    assert.deepEqual(mutations[1], { action: 'add', id: 'bumbu-rendang', quantity: 1 });
    await act(async () => {
      quantityInput.focus();
      quantityInput.value = '12';
      quantityInput.blur();
    });
    assert.deepEqual(mutations[2], { action: 'set', id: 'snack-pedas-23g', quantity: 12 });
    await render({ ...shared, canEdit: false });
    assert.equal(
      host.querySelector('button[aria-label="Tambah Keripik Singkong Balado 23g"]').disabled,
      true,
    );
  } finally {
    if (root) await act(async () => root.unmount());
    await vite.close();
    dom.close();
  }
});
