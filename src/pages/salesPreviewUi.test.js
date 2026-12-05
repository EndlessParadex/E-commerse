import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement } from 'react';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const serverConfig = {
  configFile: false,
  resolve: { preserveSymlinks: true },
  oxc: { jsx: { runtime: 'automatic' } },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom',
  ssr: { external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
};

test('Sales preview: Owner/Admin see one Sales home, read only', async () => {
  const dom = new Window({ url: 'http://localhost/#/admin/pratinjau-sales' });
  globalThis.window = dom;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const reads = [];
  const store = {
    id: 'store-1',
    storeCode: 'TKB-000001',
    storeName: 'Toko Makmur',
    address: 'Jl. Merdeka 5',
    phone: '+6281234567890',
    deliverySchedule: { anchorDate: '2026-10-19', weekday: 1, intervalWeeks: 1 },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (path) => {
    reads.push(String(path));
    const body = String(path).startsWith('/api/b2b/visit-summary')
      ? { days: [] }
      : String(path).startsWith('/api/b2b/sales')
        ? {
            sales: [
              { id: 'sales-1', name: 'Sales Satu', assignedStores: 1 },
              { id: 'sales-2', name: 'Sales Dua', assignedStores: 0 },
            ],
          }
        : {
            stores: String(path).includes('sales=sales-1')
              ? [{ ...store, visit: { status: 'empty', products: 0, packages: 0 } }]
              : [],
            total: String(path).includes('sales=sales-1') ? 1 : 0,
            page: 1,
            pages: 1,
          };
    return { ok: true, status: 200, json: async () => body };
  };
  const server = await createServer(serverConfig);
  const { default: AdminSalesPreviewPage } = await server.ssrLoadModule(
    '/src/pages/AdminSalesPreviewPage.jsx',
  );
  const { wibToday } = await server.ssrLoadModule('/src/data/storeCartTarget.js');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(createElement(AdminSalesPreviewPage));
      await flush();
      await flush();
    });
    await act(async () => {
      await flush();
      await flush();
    });
    const notice = container.querySelector('.sales-preview-notice');
    assert.match(notice.textContent, /Mode pratinjau/);
    assert.match(notice.textContent, /Sales Satu/);
    assert.match(notice.textContent, /hanya lihat/i);
    const select = container.querySelector('#sales-preview-select');
    assert.deepEqual(
      [...select.options].map((option) => option.textContent),
      ['Sales Satu · 1 toko', 'Sales Dua · 0 toko'],
    );
    assert.ok(
      reads.some((url) => url.includes('sales=sales-1') && url.includes('date=' + wibToday())),
      'today is read for the chosen Sales',
    );
    assert.ok(
      reads.some(
        (url) => url.startsWith('/api/b2b/visit-summary') && url.includes('sales=sales-1'),
      ),
      'day-tab counts are for the chosen Sales',
    );
    // Same visit board as the Sales sees, but nothing can be changed from here.
    assert.ok(container.querySelector('.sales-board.is-read-only .sales-board-days'));
    assert.equal(container.querySelector('.sales-board h2').textContent, 'Jadwal Kunjungan');
    const card = container.querySelector('.sales-card');
    assert.ok(card, 'the Sales store is listed');
    assert.equal(card.querySelector('.sales-card-go'), null, 'no cart button here');
    assert.equal(
      container.querySelector('.sales-board-register'),
      null,
      'the preview cannot register stores',
    );
    assert.equal(
      card.querySelector('.sales-card-wa').getAttribute('href'),
      'https://wa.me/6281234567890',
    );
    await act(async () => {
      select.value = 'sales-2';
      select.dispatchEvent(new dom.Event('change', { bubbles: true }));
      await flush();
      await flush();
    });
    assert.ok(
      reads.some((url) => url.includes('sales=sales-2')),
      'switching Sales reloads',
    );
    assert.match(container.querySelector('.sales-preview-notice').textContent, /Sales Dua/);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    globalThis.fetch = originalFetch;
  }
});
