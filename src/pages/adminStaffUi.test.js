import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement } from 'react';

// Catalog staff see only the catalog pages of Admin; pages with customer data are closed.
test('staf katalog: menu Admin tanpa halaman data pelanggan', async () => {
  const dom = new Window({ url: 'http://localhost/#/admin/pesanan' });
  const server = await createServer({
    configFile: false,
    resolve: { preserveSymlinks: true },
    oxc: { jsx: { runtime: 'automatic' } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    ssr: { external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  });
  try {
    const AdminPage = (await server.ssrLoadModule('/src/pages/AdminPage.jsx')).default;
    const { DeliveryContext } = await server.ssrLoadModule('/src/state/useDelivery.js');
    globalThis.window = dom;
    globalThis.document = dom.document;
    Object.defineProperty(globalThis, 'navigator', { value: dom.navigator, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', {
      value: dom.localStorage,
      configurable: true,
    });
    globalThis.HTMLElement = dom.HTMLElement;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    dom.scrollTo = () => {};
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    dom.document.body.append(container);
    const root = createRoot(container);
    const render = async (user, view) => {
      await act(async () => {
        root.render(
          createElement(
            DeliveryContext.Provider,
            { value: { user, authLoading: false } },
            createElement(AdminPage, { view, key: view }),
          ),
        );
      });
    };
    const menu = () =>
      [...container.querySelectorAll('.admin-navigation a')].map((link) => link.textContent.trim());
    const staff = { id: 'u1', role: 'user', adminAccess: 'catalog', name: 'Staf' };

    await render(staff, 'orders');
    assert.ok(container.querySelector('.admin-staff-closed'), 'closed notice shown');
    assert.equal(
      container.querySelector('.admin-staff-closed h2').textContent,
      'Halaman ini khusus Admin',
    );
    for (const hidden of [
      'Pesanan',
      'Piutang',
      'Daftar antar',
      'Stok',
      'Banner beranda',
      'Promo beli gratis',
      'Toko & Sales',
      'Persetujuan akun',
    ])
      assert.equal(
        menu().some((label) => label.startsWith(hidden)),
        false,
        hidden,
      );
    for (const shown of ['Daftar produk', 'PT pemasok', 'Merek', 'Kategori'])
      assert.equal(
        menu().some((label) => label.startsWith(shown)),
        true,
        shown,
      );

    // Brands (and suppliers, categories): staff add and edit, only an Admin deletes.
    await render(staff, 'brands');
    assert.equal(container.querySelector('.admin-staff-closed'), null, 'brands open');
    assert.match(
      container.querySelector('.admin-staff-notice').textContent,
      /menambah dan mengubah/,
    );
    assert.ok(container.querySelector('.admin-master-tile-actions'), 'brand tiles listed');
    assert.ok(
      [...container.querySelectorAll('.admin-master-tile-actions button')].some((button) =>
        button.textContent.includes('Edit'),
      ),
    );
    assert.equal(
      [...container.querySelectorAll('.admin-master-tile-actions button')].some((button) =>
        button.textContent.includes('Hapus'),
      ),
      false,
      'no delete for staff',
    );
    assert.ok(
      [...container.querySelectorAll('button')].some((button) =>
        button.textContent.includes('Tambah merek'),
      ),
      'staff can add a brand',
    );
    // The same page for a full Admin offers Hapus on a brand with no products, so the check above
    // is not empty by accident.
    const { brands } = await server.ssrLoadModule('/src/data/catalogMasters.js');
    brands.push({ id: 'uji-kosong', name: 'Merek Kosong Uji', supplierIds: [] });
    try {
      await render(staff, 'brands');
      assert.equal(
        [...container.querySelectorAll('.admin-master-tile-actions button')].some((button) =>
          button.textContent.includes('Hapus'),
        ),
        false,
        'no delete for staff, even on an unused brand',
      );
      await render({ id: 'a1', role: 'admin', name: 'Admin' }, 'brands');
      assert.ok(
        [...container.querySelectorAll('.admin-master-tile-actions button')].some((button) =>
          button.textContent.includes('Hapus'),
        ),
        'an Admin can delete an unused brand',
      );
    } finally {
      brands.splice(
        brands.findIndex((brand) => brand.id === 'uji-kosong'),
        1,
      );
    }

    await render(staff, 'overview');
    assert.ok(container.querySelector('.admin-staff-closed'), 'dashboard closed too');

    await render(staff, 'banners');
    assert.ok(container.querySelector('.admin-staff-closed'), 'banners closed');
    assert.equal(
      container.querySelector('.admin-staff-closed a').getAttribute('href'),
      '#/admin/produk',
    );

    // Receivables staff: Piutang only.
    const collector = { id: 'u2', role: 'user', adminAccess: 'receivables', name: 'Penagih' };
    await render(collector, 'products');
    assert.ok(container.querySelector('.admin-staff-closed'), 'products closed');
    assert.equal(container.querySelector('.admin-staff-closed a').textContent, 'Buka Piutang');
    assert.deepEqual(
      menu()
        .filter((label) => label !== 'Lihat toko')
        .map((label) => label.replace(/\d+$/, '')),
      ['Piutang'],
    );
    assert.match(container.querySelector('.admin-access-role').textContent, /Staf piutang/);

    // A full Admin keeps every page.
    await render({ id: 'a1', role: 'admin', adminAccess: 'full', name: 'Admin' }, 'orders');
    assert.ok(!container.querySelector('.admin-staff-closed'));
    assert.equal(
      menu().some((label) => label.startsWith('Pesanan')),
      true,
    );
    await act(async () => root.unmount());
  } finally {
    await server.close();
  }
});
