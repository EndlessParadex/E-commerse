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

    // Only what Daftar produk needs: stock levels (no customer data).
    assert.equal((await call(app, 'GET', '/api/admin/inventory', 'other')).status, 200);

    // Customer data stays closed, also when an Admin page marks the request.
    for (const path of [
      '/api/admin/banners',
      '/api/admin/promotions',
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
    const promotions = (await call(app, 'GET', '/api/admin/promotions', 'operator')).body;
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
    // Suppliers, brands and categories: staff add and edit them, so a product with a new brand
    // needs no Admin. Deleting stays with Admin.
    let masters = structuredClone(catalog.masters);
    masters.brands[0] = { ...masters.brands[0], name: masters.brands[0].name + ' X' };
    masters.brands.push({ ...masters.brands[0], id: 'merek-staf', name: 'Merek Staf Baru' });
    const added = await call(app, 'PUT', '/api/admin/catalog', 'other', { ...catalog, masters });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.ok(added.body.masters.brands.some((brand) => brand.name === 'Merek Staf Baru'));
    assert.equal(added.body.masters.brands[0].name, masters.brands[0].name);
    catalog = added.body;
    masters = structuredClone(catalog.masters);
    masters.brands = masters.brands.filter((brand) => brand.name !== 'Merek Staf Baru');
    const removed = await call(app, 'PUT', '/api/admin/catalog', 'other', { ...catalog, masters });
    assert.equal(removed.status, 403);
    assert.match(removed.body.errors.form, /tidak bisa menghapusnya/);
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

test('staf piutang: hanya Piutang, lihat dan catat pembayaran', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  try {
    const { actors } = seedSharedCart(app);
    const target = app.accounts.get('other', actors.owner);
    const result = app.accounts.change(actors.owner, 'other', {
      action: 'customer-access',
      revision: target.revision,
      reason: 'Mengurus tagihan toko',
      customerRole: '',
      staffAccess: 'receivables',
    });
    assert.equal(result.user.staffAccess, 'receivables');
    assert.equal(result.user.catalogStaff, false);
    assert.match(result.message, /hanya Piutang/);
    const me = (await call(app, 'GET', '/api/auth/me', 'other')).body.user;
    assert.equal(me.role, 'user');
    assert.equal(me.adminAccess, 'receivables');

    assert.equal((await call(app, 'GET', '/api/admin/receivables', 'other')).status, 200);
    assert.equal(
      (await call(app, 'GET', '/api/admin/receivables/terms?storeId=x', 'other')).status,
      200,
    );
    // Recording a payment runs as Admin: a store with no debt is refused for that reason,
    // not because the account lacks access.
    const payment = await call(app, 'POST', '/api/admin/receivables/payments', 'other', {
      debtor: 'store:none',
      amount: 1000,
    });
    assert.equal(payment.body.error, 'nothing_owed', JSON.stringify(payment.body));
    // Due days stay with the owner.
    assert.equal(
      (await call(app, 'PUT', '/api/admin/receivables/terms', 'other', { storeId: 'x', days: 7 }))
        .status,
      403,
    );
    for (const path of [
      '/api/admin/orders',
      '/api/admin/inventory',
      '/api/admin/approvals',
      '/api/admin/readiness',
      '/api/admin/b2b/carts',
      '/api/admin/accounts',
    ])
      assert.equal((await call(app, 'GET', path, 'other', undefined, true)).status, 403, path);
    assert.equal(
      (await call(app, 'PUT', '/api/admin/catalog', 'other', { version: 1 })).status,
      403,
    );

    // One kind at a time: switching to catalog staff closes Piutang.
    app.accounts.change(actors.owner, 'other', {
      action: 'customer-access',
      revision: app.accounts.get('other', actors.owner).revision,
      reason: 'Pindah ke katalog',
      customerRole: '',
      staffAccess: 'catalog',
    });
    assert.equal((await call(app, 'GET', '/api/admin/receivables', 'other')).status, 403);
    assert.equal(
      (await call(app, 'GET', '/api/auth/me', 'other')).body.user.adminAccess,
      'catalog',
    );
    assert.throws(
      () =>
        app.accounts.change(actors.owner, 'other', {
          action: 'customer-access',
          revision: app.accounts.get('other', actors.owner).revision,
          reason: 'Salah pilih',
          customerRole: '',
          staffAccess: 'gudang',
        }),
      /Staf piutang/,
    );
  } finally {
    app.db.close();
  }
});

test('staf: tabel lama tanpa kolom jenis tetap staf katalog', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { ensureStaffSchema } = await import('./catalogStaff.js');
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE catalog_staff (user_id TEXT PRIMARY KEY, granted_by TEXT NOT NULL,updated_at INTEGER NOT NULL)',
  );
  db.prepare('INSERT INTO catalog_staff VALUES(?,?,?)').run('u1', 'owner', 1);
  ensureStaffSchema(db);
  ensureStaffSchema(db);
  assert.equal(db.prepare('SELECT kind FROM catalog_staff').get().kind, 'catalog');
  assert.throws(() =>
    db.prepare("INSERT INTO catalog_staff VALUES('u2','owner',1,'gudang')").run(),
  );
  db.close();
});
