import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement, StrictMode } from 'react';

test('navbar: jarak konten mengikuti perubahan tinggi, menu tetap berfungsi, dan jarak dibersihkan saat navbar dilepas', async () => {
  const dom = new Window({ url: 'http://localhost/#/' });
  globalThis.window = dom;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  Object.defineProperty(globalThis, 'navigator', { value: dom.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dom.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const observers = [];
  dom.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(target) {
      this.target = target;
    }
    disconnect() {
      this.target = null;
    }
  };
  let navigationHeight = 128.4;
  const originalRect = dom.HTMLElement.prototype.getBoundingClientRect;
  dom.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('store-navigation')) return { height: navigationHeight };
    return originalRect.call(this);
  };
  const page = dom.document.documentElement;
  page.style.setProperty('--store-navigation-height', '19px', 'important');
  const server = await createServer({
    configFile: false,
    resolve: { preserveSymlinks: true },
    oxc: { jsx: { runtime: 'automatic' } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    ssr: { external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  });
  const [{ default: Navbar }, { ShopContext }, { DeliveryContext }] = await Promise.all(
    ['/src/components/layout/Navbar.jsx', '/src/state/useShop.js', '/src/state/useDelivery.js'].map(
      (path) => server.ssrLoadModule(path),
    ),
  );
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  let root = createRoot(container);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cartModes = [];
  const render = (user = null, shared = null) =>
    act(async () => {
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(
            DeliveryContext.Provider,
            { value: { user } },
            createElement(
              ShopContext.Provider,
              {
                value: {
                  quantity: 0,
                  unreadCount: 0,
                  cart: [],
                  notifications: [],
                  shared,
                  setCartMode: (mode) => cartModes.push(mode),
                },
              },
              createElement(Navbar),
            ),
          ),
        ),
      );
      await settle();
    });
  const click = (element) =>
    act(async () => {
      element.click();
      await settle();
    });
  const height = () => page.style.getPropertyValue('--store-navigation-height');
  try {
    await render();
    assert.equal(height(), '129px');
    const navigation = container.querySelector('.store-navigation');
    assert.ok(navigation.querySelector('.navbar [aria-label="Cari produk"]'));
    const search = navigation.querySelector('.navbar [aria-label="Cari produk"]');
    assert.equal(search.getAttribute('role'), 'combobox');
    await act(async () => {
      search.dispatchEvent(new dom.FocusEvent('focusin', { bubbles: true }));
      search.focus();
      await settle();
    });
    assert.ok(
      !navigation.querySelector('.search-suggestions'),
      'an empty box with no order history opens nothing over the page',
    );
    assert.equal(search.getAttribute('aria-expanded'), 'false');
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value').set;
      setValue.call(search, 'a');
      search.dispatchEvent(new dom.Event('input', { bubbles: true }));
      await settle();
    });
    const options = [...navigation.querySelectorAll('#search-suggestion-list [role="option"]')];
    assert.ok(options.length > 0, 'typing lists suggestions');
    assert.ok(options.length <= 6, 'at most six suggestions, the rest behind "Lihat semua"');
    assert.ok(
      options.every((option) => option.querySelector('.suggestion-thumb .bam-product-media')),
      'each suggestion shows the product photo, not a repeated search icon',
    );
    const seeAll = navigation.querySelector('.search-see-all');
    assert.ok(seeAll, 'a typed search offers all results');
    assert.match(seeAll.getAttribute('href'), /^#\/cari\?q=a$/);
    assert.ok(
      options.every((option) => option.tabIndex === -1),
      'suggestions are not separate Tab stops',
    );
    const key = (name) =>
      act(async () => {
        search.dispatchEvent(new dom.KeyboardEvent('keydown', { key: name, bubbles: true }));
        await settle();
      });
    await key('ArrowDown');
    assert.equal(search.getAttribute('aria-activedescendant'), 'search-suggestion-0');
    assert.equal(options[0].getAttribute('aria-selected'), 'true');
    await key('ArrowUp');
    assert.equal(
      search.getAttribute('aria-activedescendant'),
      'search-suggestion-' + (options.length - 1),
      'ArrowUp from the first suggestion wraps to the last',
    );
    await key('Escape');
    assert.equal(navigation.querySelector('#search-suggestion-list'), null);
    assert.equal(search.hasAttribute('aria-activedescendant'), false);
    await act(async () => {
      dom.location.hash = '#/pesanan';
      dom.dispatchEvent(new dom.HashChangeEvent('hashchange'));
      await settle();
    });
    assert.equal(search.value, '', 'leaving for a non-search page clears the typed word');
    await act(async () => {
      dom.location.hash = '#/cari?q=balado';
      dom.dispatchEvent(new dom.HashChangeEvent('hashchange'));
      await settle();
    });
    assert.equal(search.value, 'balado', 'a search results page shows its own query');
    await act(async () => {
      dom.location.hash = '#/';
      dom.dispatchEvent(new dom.HashChangeEvent('hashchange'));
      await settle();
    });
    assert.ok(navigation.querySelector('.secondary-navbar[aria-label="Navigasi belanja"]'));
    const bottom = navigation.querySelector('.mobile-bottom-navigation');
    assert.ok(bottom, 'mobile navigation is present for responsive CSS');
    assert.deepEqual(
      [...bottom.querySelectorAll('a')].map((link) => link.textContent),
      ['Beranda', 'Katalog', 'Keranjang', 'Akun'],
    );
    assert.equal(bottom.querySelectorAll('[aria-current="page"]').length, 1);
    assert.equal(bottom.querySelector('[aria-current="page"]').textContent, 'Beranda');
    await act(async () => {
      dom.location.hash = '/keranjang';
      dom.dispatchEvent(new dom.HashChangeEvent('hashchange'));
      await settle();
    });
    assert.equal(bottom.querySelector('[aria-current="page"]').textContent, 'Keranjang');
    await act(async () => {
      dom.location.hash = '/akun/keamanan';
      dom.dispatchEvent(new dom.HashChangeEvent('hashchange'));
      await settle();
    });
    assert.ok(navigation.classList.contains('is-account-route'));
    assert.ok(navigation.classList.contains('is-account-detail-route'));
    assert.equal(bottom.querySelector('[aria-current="page"]').textContent, 'Akun');
    await act(async () => {
      dom.location.hash = '/';
      dom.dispatchEvent(new dom.HashChangeEvent('hashchange'));
      await settle();
    });
    for (const route of ['/keranjang', '/notifikasi', '/akun'])
      assert.ok(navigation.querySelector(`a[href="#${route}"]`));
    const guestLogin = navigation.querySelector('a.guest-auth-link[href="#/login"]');
    assert.ok(guestLogin, 'tamu melihat tombol Masuk di header');
    assert.equal(guestLogin.textContent, 'Masuk');
    assert.ok(
      navigation.querySelector('.deliver-to.is-guest'),
      'label alamat tamu bisa disembunyikan di ponsel',
    );
    navigationHeight = 165.5;
    dom.dispatchEvent(new dom.Event('resize'));
    assert.equal(height(), '166px', 'a resized header reserves its new height');
    navigationHeight = 177;
    observers.find((observer) => observer.target === navigation).callback();
    assert.equal(
      height(),
      '177px',
      'content or font changes update the offset without a window resize',
    );

    const category = navigation.querySelector('.bam-category-trigger');
    await click(category);
    assert.ok(navigation.querySelector('.bam-catalog-panel'));
    await act(async () => {
      category.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();
    });
    assert.equal(navigation.querySelector('.bam-catalog-panel'), null);
    assert.equal(dom.document.activeElement, category);
    const delivery = navigation.querySelector('.delivery-trigger');
    await click(delivery);
    assert.equal(navigation.querySelector('.deliver-popup').getAttribute('aria-modal'), 'true');
    assert.equal(dom.document.body.style.overflow, 'hidden');
    await click(navigation.querySelector('.delivery-close'));
    assert.equal(navigation.querySelector('.deliver-popup'), null);
    assert.equal(dom.document.body.style.overflow, '');
    assert.equal(dom.document.activeElement, delivery);
    await render({ id: 'user-1', role: 'user', name: 'Pembeli Uji' });
    assert.equal(
      navigation.querySelector('.guest-auth-link'),
      null,
      'pengguna masuk tidak melihat tombol Masuk',
    );
    assert.equal(navigation.querySelector('.deliver-to.is-guest'), null);
    await render({
      id: 'buyer-one',
      name: 'Nama Pribadi',
      address: 'Jalan Kirim nomor 42 Jakarta',
      storeName: 'Toko Pelanggan',
    });
    assert.match(navigation.querySelector('.deliver-code').textContent, /Toko Pelanggan/);
    assert.doesNotMatch(navigation.querySelector('.deliver-code').textContent, /Nama Pribadi/);
    await click(navigation.querySelector('.delivery-trigger'));
    assert.match(
      navigation.querySelector('.delivery-account-preview').textContent,
      /Penerima: Nama Pribadi/,
    );
    await click(navigation.querySelector('.delivery-close'));
    await render({
      id: 'buyer-two',
      name: 'Penerima Lain',
      address: 'Jalan Rumah nomor 15 Bandung',
      storeName: '',
    });
    assert.match(navigation.querySelector('.deliver-code').textContent, /Alamat saya/);
    assert.doesNotMatch(navigation.querySelector('.deliver-code').textContent, /Penerima Lain/);

    await render(
      { id: 'sales-1', role: 'user', name: 'Sales Uji' },
      {
        status: 'ready',
        role: 'sales',
        canEdit: true,
        cart: {
          store: { storeName: 'Toko Nusantara' },
          date: '2026-11-12',
          items: [{ id: 'snack-pedas', quantity: 2, price: 5000 }],
        },
      },
    );
    assert.ok(navigation.classList.contains('is-b2b-context'));
    assert.equal(bottom.querySelectorAll('a').length, 5);
    assert.ok(navigation.querySelector('.secondary-navbar a[href="#/order-cepat"]'));
    assert.ok(navigation.querySelector('.secondary-navbar a[href="#/pesanan"]'));
    assert.equal(navigation.querySelector('.b2b-header-account'), null);
    assert.match(navigation.querySelector('.b2b-header-cart').textContent, /2 kemasan/);
    await click(bottom.querySelector('a[href="#/order-cepat"]'));
    assert.equal(cartModes.at(-1), 'store');
    await render(
      { id: 'buyer-1', role: 'user', name: 'Toko Uji' },
      { status: 'ready', role: 'buyer', cart: null },
    );
    assert.equal(bottom.querySelectorAll('a').length, 5);
    assert.ok(bottom.querySelector('a[href="#/akun/kalender"]'));
    assert.equal(bottom.querySelector('a[href="#/order-cepat"]'), null);
    await render({ id: 'admin-1', role: 'admin', name: 'Admin Uji' });
    assert.ok(navigation.querySelector('.secondary-navbar a[href="#/admin"]'));
    assert.equal(bottom.querySelector('a[href="#/order-cepat"]'), null);

    await act(async () => root.unmount());
    assert.equal(height(), '19px');
    assert.equal(page.style.getPropertyPriority('--store-navigation-height'), 'important');
    assert.ok(observers.every((observer) => observer.target === null));
    navigationHeight = 210;
    dom.dispatchEvent(new dom.Event('resize'));
    assert.equal(height(), '19px', 'an admin view without this navbar cannot retain its offset');

    dom.ResizeObserver = undefined;
    root = createRoot(container);
    await render();
    assert.equal(height(), '210px');
    navigationHeight = 164;
    dom.dispatchEvent(new dom.Event('resize'));
    assert.equal(height(), '164px', 'window resize remains a fallback without ResizeObserver');
  } finally {
    await act(async () => root.unmount());
    await server.close();
    dom.happyDOM.abort();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.HTMLElement;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
