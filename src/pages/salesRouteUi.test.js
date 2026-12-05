import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement } from 'react';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('jadwal sales tampilan baru: urutan kunjungan, panel toko, hari kosong, belum ditugaskan', async () => {
  const server = await createServer({
    configFile: false,
    resolve: { preserveSymlinks: true },
    oxc: { jsx: { runtime: 'automatic' } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    ssr: { external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  });
  const dom = new Window({ url: 'http://localhost/#/' });
  globalThis.window = dom;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { default: B2BHomeExperience } = await server.ssrLoadModule(
    '/src/components/shop/B2BHomeExperience.jsx',
  );
  const { applyCompany } = await server.ssrLoadModule('/src/data/companyStore.js');
  const { wibToday } = await server.ssrLoadModule('/src/data/storeCartTarget.js');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  const root = createRoot(container);
  const addDays = (iso, n) =>
    new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const today = wibToday();
  const company = (newHome, revision) =>
    applyCompany({
      version: 1,
      instanceId: '16bf6754-833c-41e7-8114-4e5b75bf0006',
      mode: 'demo',
      revision,
      profile: {
        shortName: 'BAM',
        legalName: 'CV. Belitung Artha Mandiri',
        description: 'Distributor grosir kebutuhan toko di Belitung.',
        address: 'Jl. Contoh 1, Tanjung Pandan',
        email: 'toko@contoh.id',
        phone: '0812-3456-7890',
        logo: '',
        newHome,
      },
    });
  const schedule = { anchorDate: '2026-10-19', weekday: 1, intervalWeeks: 1 };
  const store = (id, name, status, phone = '') => ({
    id,
    storeCode: 'TKB-00000' + id,
    storeName: name,
    address: 'Jl. ' + name,
    phone,
    deliverySchedule: schedule,
    visit: { status, products: status === 'empty' ? 0 : 3, packages: status === 'empty' ? 0 : 7 },
  });
  const day = [
    store('1', 'Kios Selesai', 'locked'),
    store('2', 'Warung Kosong', 'empty', '+6281111111111'),
    store('3', 'Toko Berjalan', 'open', '+6282222222222'),
  ];
  const chosen = [];
  // Today has stores, tomorrow is empty, the day after has two.
  const shared = (assigned) => ({
    role: 'sales',
    status: 'ready',
    stores: { stores: assigned ? day : [], total: assigned ? day.length : 0, page: 1, pages: 1 },
    selection: {},
    choose: async (target) => {
      chosen.push(target);
      return true;
    },
    findStores: async () => null,
    storesOn: async (date) =>
      assigned && date !== addDays(today, 1)
        ? { stores: day, total: day.length, page: 1, pages: 1 }
        : { stores: [], total: 0, page: 1, pages: 1 },
    visitSummary: async (from) => ({
      days: Array.from({ length: 7 }, (_, index) => ({
        date: addDays(from, index),
        total: !assigned || index === 1 ? 0 : 3,
        filled: !assigned || index === 1 ? 0 : 2,
      })),
    }),
  });
  const render = async (state) => {
    await act(async () => {
      root.render(createElement(B2BHomeExperience, { shared: state, onCartMode: () => {} }));
      await flush();
    });
  };
  const click = async (element) => {
    await act(async () => {
      element.click();
      await flush();
    });
  };
  try {
    // Switch off: the classic cards stay exactly as before.
    company(false, 1);
    await render(shared(true));
    assert.equal(container.querySelector('.sales-board--glass'), null);
    assert.equal(container.querySelector('.sales-route'), null);
    assert.equal(container.querySelectorAll('.sales-card').length, 3);
    assert.match(container.querySelector('.sales-board-register').textContent, /Daftar toko$/);

    company(true, 2);
    await render(shared(true));
    assert.ok(container.querySelector('.sales-board.sales-board--glass'));
    assert.match(
      container.querySelector('.sales-board-register').textContent,
      /Daftarkan toko baru/,
    );
    assert.equal(container.querySelectorAll('.sales-card').length, 0, 'no classic cards');
    // Started carts first, then empty ones; locked is done and ticked at the bottom.
    const stops = () => [...container.querySelectorAll('.sales-stop')];
    assert.deepEqual(
      stops().map((stop) => stop.querySelector('strong').textContent),
      ['Toko Berjalan', 'Warung Kosong', 'Kios Selesai'],
    );
    assert.deepEqual(
      stops().map((stop) => stop.querySelector('.sales-stop-mark').textContent),
      ['1', '2', '✓'],
    );
    assert.ok(stops()[0].classList.contains('is-current'));
    assert.match(stops()[0].querySelector('.sales-stop-badge').textContent, /Sekarang/);
    assert.match(stops()[1].querySelector('.sales-stop-badge').textContent, /Belum diisi/);
    assert.match(stops()[2].querySelector('.sales-stop-badge').textContent, /Selesai/);
    assert.match(stops()[0].textContent, /7 kemasan · 3 produk/);
    assert.equal(stops()[2].querySelector('.sales-route-go'), null, 'a done stop has no action');

    // The focus panel starts on the current store and follows the picked stop.
    const focus = () => container.querySelector('.sales-focus');
    assert.equal(focus().querySelector('h3').textContent, 'Toko Berjalan');
    assert.match(focus().querySelector('.sales-focus-label').textContent, /Sekarang/);
    assert.equal(
      focus().querySelector('.sales-focus-wa').getAttribute('href'),
      'https://wa.me/6282222222222',
    );
    await click(stops()[1].querySelector('.sales-stop-pick'));
    assert.equal(focus().querySelector('h3').textContent, 'Warung Kosong');
    assert.equal(stops()[1].querySelector('.sales-stop-pick').getAttribute('aria-pressed'), 'true');
    const go = focus().querySelector('.sales-route-go');
    assert.match(go.textContent, /Isi keranjang/);
    await click(go);
    assert.deepEqual(chosen.at(-1), { storeId: '2', date: today });

    // An empty day says so and jumps to the next day with visits.
    const tabs = () => [...container.querySelectorAll('.sales-board-days [role="tab"]')];
    assert.match(tabs()[1].textContent, /kosong/);
    assert.ok(tabs()[1].classList.contains('is-quiet'));
    await click(tabs()[1]);
    assert.equal(container.querySelector('.sales-route'), null);
    const next = container.querySelector('.sales-board-next');
    assert.match(next.textContent, /3 toko/);
    await click(next);
    assert.equal(tabs()[2].getAttribute('aria-selected'), 'true');
    assert.equal(stops().length, 3);

    // No store assigned at all: one clear message instead of tabs, filters and 0/0.
    await act(async () => root.unmount());
    const fresh = createRoot(container);
    await act(async () => {
      fresh.render(
        createElement(B2BHomeExperience, { shared: shared(false), onCartMode: () => {} }),
      );
      await flush();
    });
    assert.match(container.querySelector('.sales-board-start').textContent, /Belum ada toko/);
    assert.equal(container.querySelector('.sales-board-days').hidden, true);
    assert.equal(container.querySelector('.sales-board-tools').hidden, true);
    assert.equal(container.querySelector('.sales-board-progress'), null);
    assert.equal(container.querySelector('.sales-board-empty'), null);
    await act(async () => fresh.unmount());
  } finally {
    company(false, 3);
    await server.close();
    dom.happyDOM.abort();
    for (const key of ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'])
      delete globalThis[key];
  }
});
