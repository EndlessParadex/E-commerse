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

test('Sales store signup: owner types their own password, Sales confirms with theirs', async () => {
  const dom = new Window({ url: 'http://localhost/#/' });
  globalThis.window = dom;
  globalThis.document = dom.document;
  globalThis.HTMLElement = dom.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const sent = [];
  let reply = {
    status: 422,
    body: { error: 'validation_error', errors: { phone: 'Nomor HP tidak dapat digunakan.' } },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (path, options) => {
    sent.push({ path: String(path), body: JSON.parse(options.body) });
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
  };
  const server = await createServer(serverConfig);
  const { default: SalesStoreSignup } = await server.ssrLoadModule(
    '/src/components/shop/SalesStoreSignup.jsx',
  );
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  const root = createRoot(container);
  const done = [];
  const type = async (selector, value) =>
    act(async () => {
      const input = container.querySelector(selector);
      const proto = input.tagName === 'SELECT' ? dom.HTMLSelectElement : dom.HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(input, value);
      input.dispatchEvent(
        new dom.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
      );
      await flush();
    });
  const submit = () =>
    act(async () => {
      container
        .querySelector('form')
        .dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true }));
      await flush();
      await flush();
    });
  try {
    await act(async () => {
      root.render(createElement(SalesStoreSignup, { onDone: (store) => done.push(store) }));
      await flush();
    });
    assert.match(container.querySelector('h1, h2').textContent, /Daftar toko baru/);
    await type('#signup-store-name', 'Toko Baru Sejahtera');
    await type('#signup-owner-name', 'Ibu Sari');
    await type('#signup-phone', '081298765432');
    await type('#signup-jalan', 'Jl. Sudirman No. 12');
    await type('#signup-desa', '19.02.01.1001');
    await type('#signup-password', 'pemilik-toko-1');
    await type('#signup-password-again', 'beda-sandi-1');
    await type('#signup-sales-password', 'Sales-Rahasia-1');
    await submit();
    assert.equal(sent.length, 0, 'mismatched owner passwords never leave the phone');
    assert.match(container.textContent, /Kata sandi tidak sama/);

    await type('#signup-password-again', 'pemilik-toko-1');
    await submit();
    assert.equal(sent[0].path, '/api/b2b/sales/stores');
    assert.deepEqual(sent[0].body, {
      storeName: 'Toko Baru Sejahtera',
      ownerName: 'Ibu Sari',
      phone: '081298765432',
      street: 'Jl. Sudirman No. 12',
      villageCode: '19.02.01.1001',
      password: 'pemilik-toko-1',
      currentPassword: 'Sales-Rahasia-1',
    });
    assert.match(
      container.querySelector('#signup-phone-error').textContent,
      /tidak dapat digunakan/,
      'a server field error shows next to its field',
    );
    assert.equal(
      dom.document.activeElement?.id,
      'signup-phone',
      'the first field with an error is brought into view and focused',
    );
    assert.equal(
      container.querySelector('#signup-sales-password').value,
      '',
      'the Sales password is cleared after every attempt',
    );

    // The hourly store limit is a general message, not a wrong Sales password.
    reply = {
      status: 429,
      body: { error: 'too_many_stores', errors: { form: 'Terlalu banyak pendaftaran toko.' } },
    };
    await type('#signup-sales-password', 'Sales-Rahasia-1');
    await submit();
    assert.match(container.querySelector('.signup-error.is-form').textContent, /Terlalu banyak/);
    assert.equal(container.querySelector('#signup-sales-password-error'), null);

    reply = {
      status: 201,
      body: { store: { id: 's1', storeCode: 'TKB-000009', storeName: 'Toko Baru Sejahtera' } },
    };
    await type('#signup-sales-password', 'Sales-Rahasia-1');
    await submit();
    assert.equal(done[0].storeCode, 'TKB-000009');
    assert.match(container.textContent, /TKB-000009/);
    assert.match(container.textContent, /jadwal.*Owner/i, 'tells the Sales who sets the day');
  } finally {
    await act(async () => root.unmount());
    await server.close();
    globalThis.fetch = originalFetch;
  }
});
