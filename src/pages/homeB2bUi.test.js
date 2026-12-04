import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement } from 'react';
import { readFile } from 'node:fs/promises';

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

test('role home: Sales sees only assigned stores, buyer sees its store and server schedule', async () => {
  const dom = new Window({ url: 'http://localhost/#/' });
  globalThis.window = dom;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const server = await createServer(serverConfig);
  const { default: B2BHomeExperience } = await server.ssrLoadModule(
    '/src/components/shop/B2BHomeExperience.jsx',
  );
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  const root = createRoot(container);
  const store = {
    id: 'store-1',
    storeCode: 'TKB-000001',
    storeName: 'Toko Makmur',
    address: 'Jl. Merdeka 5, Tanjungpandan',
    phone: '+6281234567890',
    deliverySchedule: { anchorDate: '2026-10-19', weekday: 1, intervalWeeks: 1 },
  };
  const shared = (role, list, selection = {}) => ({
    role,
    status: 'ready',
    stores: { stores: list, total: list.length, page: 1, pages: 1 },
    selection,
    choose: async (target) => {
      chosen.push(target);
      return true;
    },
    findStores: async () => null,
    storesOn: async (date) => {
      visitReads.push(date);
      return date === emptyDay
        ? { stores: [], total: 0, page: 1, pages: 1 }
        : {
            // One empty cart and one being filled: empty first, then by status.
            stores: [
              { ...list[0], visit: { status: 'open', products: 2, packages: 5 } },
              ...list.slice(1).map((item) => ({
                ...item,
                visit: { status: 'empty', products: 0, packages: 0 },
              })),
            ],
            total: list.length,
            page: 1,
            pages: 1,
          };
    },
    visitSummary: async (from) => ({
      days: Array.from({ length: 7 }, (_, index) => ({
        date: addDays(from, index),
        total: index === 2 ? 0 : 2,
        filled: index === 2 ? 0 : 1,
      })),
    }),
  });
  const visitReads = [];
  const { wibToday } = await server.ssrLoadModule('/src/data/storeCartTarget.js');
  const addDays = (iso, n) =>
    new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const today = wibToday();
  const emptyDay = addDays(today, 2);
  const modes = [];
  const chosen = [];
  const render = async (state) => {
    await act(async () => {
      root.render(
        createElement(B2BHomeExperience, {
          shared: state,
          onCartMode: (mode) => modes.push(mode),
        }),
      );
      await flush();
    });
  };
  try {
    const warung = {
      ...store,
      id: 'store-2',
      storeCode: 'TKB-000002',
      storeName: 'Warung Harapan',
      phone: '',
    };
    await render(shared('sales', [store, warung]));
    // The Sales home is the visit board: no banner, promos or category rails.
    assert.match(container.querySelector('h1').textContent, /Jadwal Kunjungan/);
    assert.ok(container.querySelector('.bam-sales-home .sales-board'));
    assert.equal(container.querySelector('.bam-role-home-hero'), null);
    assert.doesNotMatch(container.textContent, /Lengkapi kebutuhan|Toko Saya/);
    const tabs = () => [...container.querySelectorAll('.sales-board-days [role="tab"]')];
    assert.equal(tabs().length, 8);
    assert.match(tabs()[0].textContent, /Hari ini/);
    assert.match(tabs()[0].textContent, /2 toko/, 'each day tab shows its store count');
    assert.match(tabs()[1].textContent, /Besok/);
    assert.match(tabs().at(-1).textContent, /Semua toko/);
    assert.equal(tabs()[0].getAttribute('aria-selected'), 'true', 'today is open first');
    assert.equal(visitReads.at(-1), today, 'the list is read for today on the server');
    assert.match(
      container.querySelector('.sales-board-progress').textContent,
      /1\/2 keranjang sudah diisi/,
    );
    // Not filled yet comes first; each card offers the next step for its cart.
    const cards = () => [...container.querySelectorAll('.sales-card')];
    assert.deepEqual(
      cards().map((card) => card.querySelector('h3').textContent),
      ['Warung Harapan', 'Toko Makmur'],
    );
    assert.match(cards()[0].querySelector('.sales-card-badge').textContent, /Belum diisi/);
    assert.match(cards()[0].querySelector('.sales-card-go').textContent, /Isi keranjang/);
    assert.ok(cards()[0].querySelector('.sales-card-go.is-primary'));
    assert.match(cards()[1].querySelector('.sales-card-badge').textContent, /Sedang diisi/);
    assert.match(cards()[1].querySelector('.sales-card-go').textContent, /Lanjutkan keranjang/);
    assert.match(cards()[1].querySelector('.sales-card-cart').textContent, /5 kemasan · 2 produk/);
    assert.equal(
      cards()[1].querySelector('.sales-card-address').textContent,
      'Jl. Merdeka 5, Tanjungpandan',
    );
    assert.equal(
      cards()[1].querySelector('.sales-card-wa').getAttribute('href'),
      'https://wa.me/6281234567890',
    );
    assert.equal(cards()[0].querySelector('.sales-card-wa'), null, 'no number, no WhatsApp');
    // Status filters narrow the list.
    const filterButton = (label) =>
      [...container.querySelectorAll('.sales-board-filters button')].find((button) =>
        button.textContent.startsWith(label),
      );
    assert.match(filterButton('Belum diisi').textContent, /1/);
    await act(async () => {
      filterButton('Sedang diisi').click();
      await flush();
    });
    assert.deepEqual(
      cards().map((card) => card.querySelector('h3').textContent),
      ['Toko Makmur'],
    );
    await act(async () => {
      tabs()[2].click();
      await flush();
    });
    assert.equal(visitReads.at(-1), emptyDay);
    assert.equal(cards().length, 0);
    assert.match(
      container.querySelector('.sales-board-empty').textContent,
      /Tidak ada toko terjadwal/,
      'changing day resets the filter',
    );
    await act(async () => {
      tabs()[1].click();
      await flush();
    });
    assert.equal(tabs()[1].getAttribute('aria-selected'), 'true');
    await act(async () => {
      cards()[1].querySelector('.sales-card-go').click();
      await flush();
    });
    assert.equal(chosen[0].storeId, store.id);
    assert.equal(chosen[0].date, addDays(today, 1), 'the cart opens for the visit day picked');
    assert.equal(modes.at(-1), 'store');
    assert.equal(dom.location.hash, '#/keranjang');
    // "Daftar toko" opens the signup form in place of the board, and back again.
    const register = container.querySelector('.sales-board-register');
    assert.match(register.textContent, /Daftar toko/);
    await act(async () => {
      register.click();
      await flush();
    });
    assert.ok(container.querySelector('.sales-signup'), 'the signup form replaces the board');
    assert.equal(container.querySelector('.sales-board'), null);
    await act(async () => {
      container.querySelector('.sales-signup-secondary').click();
      await flush();
    });
    assert.ok(container.querySelector('.sales-board'), 'Kembali returns to the schedule');
    const personal = container.querySelector('.bam-sales-home-links a[href="#/cari?q="]');
    assert.match(personal.textContent, /Belanja pribadi/);
    await act(async () => {
      personal.dispatchEvent(new dom.MouseEvent('click', { bubbles: true, cancelable: true }));
      await flush();
    });
    assert.equal(modes.at(-1), 'personal');

    await render({
      ...shared('buyer', [store], { storeId: store.id, date: '2026-10-26' }),
      cart: {
        store,
        date: '2026-10-26',
        status: 'open',
        items: [
          { id: 'snack-pedas', quantity: 2 },
          { id: 'skincare-glow', quantity: 3 },
        ],
      },
    });
    const buyerStorefront = container.querySelector('.bam-buyer-storefront');
    assert.ok(buyerStorefront, 'Pembeli Toko memakai split storefront');
    assert.ok(buyerStorefront.querySelector('.bam-buyer-storefront-sidebar'));
    assert.ok(buyerStorefront.querySelector('.bam-buyer-storefront-main'));
    assert.equal(container.querySelector('h1').textContent, 'Toko Makmur');
    assert.match(container.querySelector('.bam-buyer-store-profile').textContent, /TKB-000001/);
    assert.match(container.querySelector('.bam-buyer-cart-card').textContent, /5 kemasan/);
    assert.match(container.querySelector('.bam-buyer-cart-card').textContent, /2 SKU/);
    assert.match(container.querySelector('.bam-buyer-cart-card').textContent, /Draft terbuka/);
    assert.match(container.querySelector('.bam-buyer-side-facts').textContent, /26 Oktober 2026/);
    assert.ok(container.querySelector('.bam-buyer-side-menu'));
    assert.equal(
      container.querySelectorAll('.bam-buyer-promo-products .bam-buyer-product-card').length,
      2,
    );
    assert.equal(
      container.querySelectorAll('.bam-buyer-recommendations .bam-buyer-product-card').length,
      6,
    );
    assert.equal(
      container.querySelectorAll('.bam-compact-discovery .home-category-card').length,
      4,
    );
    assert.equal(container.querySelectorAll('.bam-compact-discovery .bam-supplier-card').length, 4);
    assert.ok(container.querySelector('.bam-buyer-discovery-row'));
    assert.equal(
      container
        .querySelector('.bam-compact-discovery .home-categories .view-all-link')
        .getAttribute('href'),
      '#/kategori',
    );
    assert.equal(
      container
        .querySelector('.bam-compact-discovery .bam-suppliers .view-all-link')
        .getAttribute('href'),
      '#/pemasok',
    );
    const promoHeading = container.querySelector('.bam-buyer-promo-products');
    const recommendationsHeading = container.querySelector('.bam-buyer-recommendations');
    assert.ok(
      promoHeading.compareDocumentPosition(recommendationsHeading) & 4,
      'promos precede recommendations',
    );
    const promoLinks = [...promoHeading.querySelectorAll('.bam-buyer-product-photo')].map(
      (a) => a.href,
    );
    const recommendationLinks = [
      ...recommendationsHeading.querySelectorAll('.bam-buyer-product-photo'),
    ].map((a) => a.href);
    assert.equal(new Set([...promoLinks, ...recommendationLinks]).size, 8);
    assert.ok(promoHeading.querySelector('.bam-buyer-discount'), 'promos show actual savings');
    assert.ok(
      promoHeading.querySelector('.bam-buyer-product-bottom del'),
      'original price is visible',
    );
    assert.ok(container.querySelector('.bam-buyer-promo-hero'));
    assert.match(
      container.querySelector('.bam-buyer-promo-eyebrow').textContent,
      /PENAWARAN UNTUK TOKO/,
      'the promo wording only appears because this catalog has discounted products',
    );
    assert.equal(
      [...container.querySelectorAll('.bam-buyer-promo-copy a')].some((link) =>
        /promo/i.test(link.textContent),
      ),
      false,
      'the catalog link does not promise a promo list',
    );
    assert.equal(container.querySelectorAll('.bam-buyer-store-summary').length, 0);
    assert.equal(container.querySelectorAll('.bam-buyer-primary-card').length, 0);
    assert.equal(
      container
        .querySelector('.bam-buyer-side-menu a[href="#/akun/kalender"]')
        .textContent.includes('Jadwal pengiriman'),
      true,
    );
    assert.doesNotMatch(container.textContent, /List Toko|Belanja mudah untuk tokomu/);
    await act(async () => {
      container.querySelector('.bam-buyer-cart-open').click();
      await flush();
    });
    assert.equal(modes.at(-1), 'store');

    await render({
      ...shared('sales', [store], { storeId: store.id, date: '2026-10-26' }),
      canEdit: true,
      cart: { status: 'open', store, date: '2026-10-26' },
    });
    const quickOrder = container.querySelector('.bam-role-home-quick');
    assert.equal(quickOrder.getAttribute('href'), '#/order-cepat');
    assert.match(quickOrder.textContent, /Toko Makmur/);
    await act(async () => {
      quickOrder.click();
      await flush();
    });
    assert.equal(modes.at(-1), 'store');

    await render(shared('owner', [store], { storeId: store.id, date: '2026-10-26' }));
    assert.ok(
      container.querySelector('.bam-buyer-storefront'),
      'pemilik toko mendapat storefront sama',
    );
    assert.match(container.querySelector('.bam-buyer-store-profile').textContent, /Toko Makmur/);

    const secondStore = {
      ...store,
      id: 'store-2',
      storeName: 'Toko Kedua',
      storeCode: 'TKB-000002',
    };
    await render(shared('buyer', [store, secondStore]));
    assert.ok(container.querySelector('.bam-buyer-storefront'));
    assert.equal(
      container.querySelector('.bam-buyer-cart-open').getAttribute('href'),
      '#/keranjang',
    );
    assert.match(container.querySelector('.bam-buyer-cart-open').textContent, /Pilih toko/);

    await render(shared('buyer', []));
    assert.match(container.textContent, /Toko belum terhubung/);
    assert.match(container.textContent, /Belum tersedia/);
    assert.match(container.textContent, /Belum ditetapkan/);
    assert.equal(container.querySelector('.bam-buyer-cart-open').getAttribute('href'), '#/akun');

    const { default: VerticalPromoPanel } = await server.ssrLoadModule(
      '/src/components/shop/VerticalPromoPanel.jsx',
    );
    await act(async () => {
      root.render(createElement(VerticalPromoPanel, { storefront: true }));
      await flush();
    });
    assert.equal(container.querySelectorAll('.bam-vertical-promos.is-storefront').length, 1);
    assert.equal(container.querySelectorAll('.bam-vertical-promo-item').length, 3);
    assert.equal(
      container.querySelectorAll('.bam-vertical-promo-photo[href^="#/produk/"]').length,
      3,
    );
    assert.ok(
      container.querySelector('.bam-vertical-promo-prices strong').textContent.includes('Rp'),
    );

    const salesCss = await readFile(
      new URL('../components/shop/B2BHomeExperience.css', import.meta.url),
      'utf8',
    );
    const buyerCss = await readFile(
      new URL('../components/shop/StoreBuyerDashboard.css', import.meta.url),
      'utf8',
    );
    const home = await readFile(new URL('./Home.jsx', import.meta.url), 'utf8');
    const shopProvider = await readFile(
      new URL('../state/ShopProvider.jsx', import.meta.url),
      'utf8',
    );
    assert.match(home, /\['sales', 'buyer', 'owner'\]/);
    assert.match(home, /\['buyer', 'owner'\]/);
    assert.match(shopProvider, /\['sales', 'buyer', 'owner'\]/);
    assert.match(salesCss, /@media \(max-width: 700px\)/);
    assert.match(salesCss, /prefers-reduced-motion/);
    assert.match(buyerCss, /@media \(max-width: 550px\)/);
    assert.match(
      buyerCss,
      /\.bam-buyer-side-facts \{\s*display: grid;\s*gap: 4px;\s*padding: 8px;/,
    );
    assert.match(buyerCss, /\.bam-buyer-side-fact \{[\s\S]*?border-radius: 10px;/);
    assert.match(buyerCss, /\.bam-buyer-side-menu > a \{[\s\S]*?border-radius: 10px;/);
    assert.match(buyerCss, /\.bam-buyer-side-fact:focus-visible/);
    assert.match(buyerCss, /\.bam-buyer-side-menu > a:focus-visible/);
    assert.match(buyerCss, /prefers-reduced-motion: reduce/);
    assert.doesNotMatch(buyerCss, /\.bam-buyer-side-fact \+ \.bam-buyer-side-fact/);
    assert.doesNotMatch(buyerCss, /\.bam-buyer-side-menu > a \+ a/);
    assert.match(home, /buyerDashboard \|\| salesHome \? \(/, 'store roles skip the promo home');
    assert.match(home, /<B2BHomeExperience shared=\{shared\} onCartMode=\{setCartMode\} \/>/);
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.happyDOM.abort();
    for (const key of ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'])
      delete globalThis[key];
  }
});
