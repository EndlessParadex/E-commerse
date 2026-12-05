import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createServer } from 'vite';
import { act, createElement } from 'react';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('halaman Tentang baru ikut saklar beranda baru: fakta, kontak, kategori, ajakan tamu', async () => {
  const server = await createServer({
    configFile: false,
    resolve: { preserveSymlinks: true },
    oxc: { jsx: { runtime: 'automatic' } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    ssr: { external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  });
  const dom = new Window({ url: 'http://localhost/#/tentang' });
  globalThis.window = dom;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { default: StoreInfoPage } = await server.ssrLoadModule('/src/pages/StoreInfoPage.jsx');
  const { DeliveryContext } = await server.ssrLoadModule('/src/state/useDelivery.js');
  const { applyCompany } = await server.ssrLoadModule('/src/data/companyStore.js');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  const root = createRoot(container);
  const company = (revision, extra) =>
    act(() => {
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
          ...extra,
        },
      });
    });
  const render = async (user) => {
    await act(async () => {
      root.render(
        createElement(
          DeliveryContext.Provider,
          { value: { user } },
          createElement(StoreInfoPage, { page: 'tentang' }),
        ),
      );
      await flush();
    });
  };
  try {
    // Switch off: the old page, untouched.
    await company(1, { newHome: false });
    await render(null);
    assert.equal(container.querySelector('.about-body'), null);
    assert.ok(container.querySelector('.store-info-nav'));
    assert.equal(container.querySelector('.about-brands'), null);

    // Switch on, facts not filled in: only the catalog fact is shown.
    await company(2, { newHome: true });
    await render(null);
    assert.ok(container.querySelector('.about-body'));
    assert.equal(container.querySelector('.store-info-nav'), null, 'no side menu on the new page');
    const brand = container.querySelector('.about-brands a');
    assert.ok(brand, 'brands sold are listed');
    assert.match(brand.getAttribute('href'), /^#\/pemasok\/.+merek=/);
    assert.equal(container.querySelectorAll('h1').length, 1);
    const facts = () =>
      [...container.querySelectorAll('.about-facts dt')].map((n) => n.textContent);
    assert.deepEqual(facts(), ['Katalog']);
    assert.ok(container.querySelectorAll('.about-shelves a').length > 0);
    assert.match(container.querySelector('.about-shelves a').getAttribute('href'), /^#\//);
    assert.equal(
      container.querySelector('.about-wa').getAttribute('href').split('?')[0],
      'https://wa.me/6281234567890',
    );
    assert.equal(
      container.querySelector('.about-contact a[href*="maps"]').getAttribute('href'),
      'https://www.google.com/maps/search/?api=1&query=Jl.%20Contoh%201%2C%20Tanjung%20Pandan',
    );
    assert.equal(container.querySelectorAll('.about-steps li').length, 3);
    assert.ok(container.querySelector('.about-join a[href="#/daftar"]'), 'guests are invited');

    // Filled in and signed in: facts appear, the invitation does not.
    await company(3, {
      newHome: true,
      deliveryArea: 'Tanjung Pandan',
      openingHours: 'Senin–Sabtu',
    });
    await render({ id: 'u1' });
    assert.deepEqual(facts(), ['Wilayah antar', 'Jam operasional', 'Katalog']);
    assert.equal(container.querySelector('.about-join'), null);
    await act(async () => root.unmount());
  } finally {
    await company(4, { newHome: false });
    await server.close();
    dom.happyDOM.abort();
    for (const key of ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'])
      delete globalThis[key];
  }
});
