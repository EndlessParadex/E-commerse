import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createApp } from './app.js';
import { seedSharedCart } from './sharedCartFixture.js';

// Like sharedRequest, but can mark the request as coming from an Admin page.
async function call(app, method, path, actor, body, adminView = false) {
  const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  Object.assign(req, {
    method,
    url: path,
    socket: { remoteAddress: '192.0.2.1' },
    headers: {
      host: 'fixture.test',
      origin: 'http://fixture.test',
      'content-type': 'application/json',
      ...(adminView ? { 'x-bam-admin-view': '1' } : {}),
      ...(actor ? { cookie: 'bam_session=' + actor.padEnd(43, 'x') } : {}),
    },
  });
  let result;
  await app.handler(req, {
    writeHead(status, headers) {
      result = { status, headers };
    },
    end(value) {
      result.body = value ? JSON.parse(String(value)) : undefined;
    },
    setHeader() {},
    getHeader() {},
  });
  return result;
}

test('staf katalog: buka Admin, ubah produk saja, tanpa akses data pelanggan', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  try {
    const { actors } = seedSharedCart(app);
    const grant = (id, catalogStaff, customerRole = '') => {
      const target = app.accounts.get(id, actors.owner);
      return app.accounts.change(actors.owner, id, {
        action: 'customer-access',
        revision: target.revision,
        reason: 'Mengatur staf katalog',
        customerRole,
        catalogStaff,
      });
    };

    // A buyer cannot open Admin.
    assert.equal((await call(app, 'GET', '/api/admin/orders', 'other')).status, 403);
    assert.equal((await call(app, 'GET', '/api/auth/me', 'other')).body.user.adminAccess, '');

    // Only buyer accounts can be catalog staff; the owner grants it.
    assert.throws(() => grant('operator', true), /hanya untuk akun pembeli/);
    assert.throws(
      () =>
        app.accounts.change(actors.operator, 'other', {
          action: 'customer-access',
          revision: 0,
          reason: 'Bukan pemilik',
          customerRole: '',
          catalogStaff: true,
        }),
      (error) => error.status === 403,
    );
    const granted = grant('other', true, 'trusted');
    assert.equal(granted.user.catalogStaff, true);
    assert.equal(granted.user.customerRole, 'trusted');
    const me = (await call(app, 'GET', '/api/auth/me', 'other')).body.user;
    assert.equal(me.role, 'user');
    assert.equal(me.adminAccess, 'catalog');

    // Catalog pages of Admin open: stock, banners, promotions.
    for (const path of ['/api/admin/inventory', '/api/admin/banners', '/api/admin/promotions'])
      assert.equal((await call(app, 'GET', path, 'other')).status, 200, path);

    // Customer data stays closed, also when an Admin page marks the request.
    for (const path of [
      '/api/admin/orders',
      '/api/admin/receivables',
      '/api/admin/approvals',
      '/api/admin/readiness',
      '/api/admin/reviews',
      '/api/admin/b2b/carts',
      '/api/admin/delivery/accounts',
      '/api/admin/registration-settings',
      '/api/admin/accounts',
      '/api/admin/users',
    ])
      assert.equal((await call(app, 'GET', path, 'other', undefined, true)).status, 403, path);
    // Shop reads keep the buyer view, marked or not: no other stores, no all-store lists.
    const own = await call(app, 'GET', '/api/b2b/stores', 'other');
    const marked = await call(app, 'GET', '/api/b2b/stores', 'other', undefined, true);
    assert.equal(own.status, 200);
    assert.deepEqual(marked.body, own.body);
    const all = await call(app, 'GET', '/api/b2b/stores', 'operator');
    assert.equal(all.status, 200);
    assert.notDeepEqual(all.body, own.body);

    // Changes outside the catalog are refused, even when marked as Admin.
    const promotions = (await call(app, 'GET', '/api/admin/promotions', 'other')).body;
    assert.equal(
      (await call(app, 'PUT', '/api/admin/promotions', 'other', promotions, true)).status,
      403,
    );

    // Products: add, edit and delete. Suppliers, brands and categories stay as they are.
    let catalog = (await call(app, 'GET', '/api/catalog', 'other')).body;
    const [first, second] = catalog.edits;
    const edited = await call(app, 'PUT', '/api/admin/catalog', 'other', {
      ...catalog,
      edits: [{ ...first, baseName: first.baseName + ' Baru' }, ...catalog.edits.slice(2)],
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.edits[0].baseName, first.baseName + ' Baru');
    assert.equal(
      edited.body.edits.some((draft) => draft.groupId === second.groupId),
      false,
    );
    catalog = edited.body;
    const masters = structuredClone(catalog.masters);
    masters.brands[0] = { ...masters.brands[0], name: masters.brands[0].name + ' X' };
    const locked = await call(app, 'PUT', '/api/admin/catalog', 'other', { ...catalog, masters });
    assert.equal(locked.status, 403);
    assert.match(locked.body.errors.form, /PT pemasok, merek, dan kategori/);
    // A full Admin still can.
    assert.equal(
      (await call(app, 'PUT', '/api/admin/catalog', 'operator', { ...catalog, masters })).status,
      200,
    );

    // Taking the access away closes Admin again; the account keeps shopping.
    grant('other', false, 'trusted');
    assert.equal((await call(app, 'GET', '/api/admin/orders', 'other')).status, 403);
    assert.equal((await call(app, 'GET', '/api/auth/me', 'other')).body.user.adminAccess, '');
  } finally {
    app.db.close();
  }
});
