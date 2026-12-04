import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.js';

function seed(app) {
  for (const [id, role] of [
    ['owner', 'admin'],
    ['operator', 'admin'],
    ['buyer', 'user'],
    ['sales', 'user'],
    ['other', 'user'],
    ['disabled', 'user'],
    ['pending', 'user'],
  ]) {
    app.db
      .prepare(
        'INSERT INTO users(id,name,email,address,password_hash,created_at,role) VALUES(?,?,?,?,?,?,?)',
      )
      .run(
        id,
        'Akun ' + id,
        id + '@fixture.test',
        'Alamat lengkap pengujian',
        'unused',
        '2026-10-17',
        role,
      );
    const token = id.padEnd(43, 'x');
    app.db
      .prepare('INSERT INTO sessions VALUES(?,?,?)')
      .run(createHash('sha256').update(token).digest('hex'), id, Date.now() + 60000);
  }
  app.db
    .prepare('INSERT INTO store_owners(user_id,granted_at) VALUES(?,?)')
    .run('owner', '2026-10-17');
  app.db.prepare('INSERT INTO account_access(user_id,disabled_at) VALUES(?,?)').run('disabled', 1);
  app.db
    .prepare('INSERT INTO account_approvals(user_id,status) VALUES(?,?)')
    .run('pending', 'pending');
}
async function request(app, method, url, actor, body, origin = 'http://fixture.test') {
  const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  Object.assign(req, {
    method,
    url,
    socket: { remoteAddress: '192.0.2.1' },
    headers: {
      host: 'fixture.test',
      origin,
      'content-type': 'application/json',
      ...(actor ? { cookie: 'bam_session=' + actor.padEnd(43, 'x') } : {}),
    },
  });
  let result;
  await app.handler(req, {
    writeHead(status) {
      result = { status };
    },
    end(value) {
      result.body = JSON.parse(value);
    },
  });
  return result;
}
const newStore = (storeName = 'Toko Nusantara') => ({
  storeName,
  phone: '081234567890',
  address: 'Jalan Nusantara Nomor 15',
});

test('owner can edit stores, replace and revoke Sales atomically; stale changes fail and revoked users lose only that store', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  seed(app);
  const owner = { id: 'owner', role: 'admin' };
  try {
    const first = app.b2bStores.create(owner, newStore());
    const second = app.b2bStores.create(owner, newStore('Toko Kedua'));
    for (const id of ['sales', 'other']) app.b2bStores.appointSales(owner, id);
    app.b2bStores.assignSales(owner, first.id, 'sales');
    app.b2bStores.assignSales(owner, second.id, 'sales');
    app.b2bStores.addMember(owner, first.id, 'buyer');
    const base = '/api/b2b/stores/' + first.id;
    const revision = () => app.b2bStores.store(first.id).revision;
    let rev = revision();
    for (const actor of ['operator', 'sales', 'buyer']) {
      assert.equal(
        (
          await request(app, 'POST', base + '/sales/remove', actor, {
            userId: 'sales',
            revision: rev,
          })
        ).status,
        403,
      );
      assert.equal(
        (await request(app, 'PUT', base, actor, { ...newStore('Toko Baru'), revision: rev }))
          .status,
        403,
      );
    }
    const saved = await request(app, 'PUT', base, 'owner', {
      ...newStore('Toko Baru'),
      revision: rev,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.store.storeCode, first.storeCode);
    assert.equal(saved.body.store.revision, rev + 1);
    assert.equal(
      (await request(app, 'PUT', base, 'owner', { ...newStore('Timpa'), revision: rev })).status,
      409,
    );
    rev = revision();
    const cart = app.sharedCarts.mutate({ id: 'sales', role: 'user' }, first.id, {
      action: 'add',
      productId: 'snack-pedas',
      quantity: 1,
      date: '2026-10-21',
      revision: 0,
      requestId: 'fixture-request-0001',
    });
    const replaced = await request(app, 'POST', base + '/sales', 'owner', {
      userId: 'other',
      replaceUserId: 'sales',
      revision: rev,
    });
    assert.equal(replaced.status, 200);
    assert.deepEqual(
      app.b2bStores.details(owner, first.id).sales.map((row) => row.id),
      ['other'],
    );
    assert.equal(
      (
        await request(app, 'POST', base + '/sales/remove', 'owner', {
          userId: 'other',
          revision: rev,
        })
      ).status,
      409,
    );
    assert.equal((await request(app, 'GET', base + '/cart?date=2026-10-21', 'sales')).status, 404);
    assert.equal(
      (
        await request(app, 'POST', base + '/cart', 'sales', {
          action: 'clear',
          date: '2026-10-21',
          revision: cart.revision,
          requestId: 'fixture-request-0002',
        })
      ).status,
      404,
    );
    assert.equal(app.b2bStores.list({ id: 'sales', role: 'user' })[0].id, second.id);
    assert.equal(
      app.sharedCarts.read({ id: 'other', role: 'user' }, first.id, '2026-10-21').items.length,
      1,
    );
    rev = revision();
    assert.equal(
      (
        await request(app, 'POST', base + '/sales', 'owner', {
          userId: 'missing',
          replaceUserId: 'other',
          revision: rev,
        })
      ).status,
      422,
    );
    assert.equal(revision(), rev, 'failed replacement does not remove the previous assignment');
    assert.equal(
      (
        await request(app, 'POST', base + '/sales/remove', 'owner', {
          userId: 'other',
          revision: rev,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request(app, 'POST', base + '/members/remove', 'owner', {
          userId: 'buyer',
          revision: revision(),
        })
      ).status,
      200,
    );
    assert.equal((await request(app, 'GET', base + '/cart?date=2026-10-21', 'buyer')).status, 404);
    assert.equal(
      app.sharedCarts.context({ id: 'buyer', role: 'user' }).enabled,
      true,
      'removing the last link must not re-enable legacy checkout',
    );
    const invalidPrivateOrder = await request(app, 'POST', '/api/orders', 'buyer', {});
    assert.notEqual(invalidPrivateOrder.body.error, 'shared_cart_required');
    assert.notEqual(invalidPrivateOrder.status, 201);
    assert.equal(app.sharedCarts.read(owner, first.id, '2026-10-21').items.length, 1);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM cart_events').get().n, 1);
    const actions = app.db
      .prepare('SELECT action FROM b2b_store_audit WHERE store_id=?')
      .all(first.id)
      .map((row) => row.action);
    assert.ok(actions.includes('store_updated'));
    assert.equal(actions.filter((action) => action === 'sales_unassigned').length, 2);
    assert.ok(actions.includes('buyer_unlinked'));
  } finally {
    app.db.close();
  }
});

test('B2B management API: owner creates, links and appoints; admin reads; buyer cannot read account details or mutate', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  try {
    seed(app);
    for (const path of [
      '/api/b2b/stores?page=1',
      '/api/b2b/accounts',
      '/api/b2b/sales',
      '/api/b2b/stores/missing',
    ])
      assert.equal((await request(app, 'GET', path)).status, 401);
    const created = await request(app, 'POST', '/api/b2b/stores/create', 'owner', {
      ...newStore(),
      deliverySchedule: { weekday: 1, intervalWeeks: 1, anchorDate: '2026-10-26' },
    });
    assert.equal(created.status, 201);
    const store = created.body.store;
    const path = '/api/b2b/stores/' + store.id;
    assert.equal(store.phone, '+6281234567890');
    assert.equal((await request(app, 'GET', path, 'buyer')).status, 403);
    assert.equal((await request(app, 'GET', '/api/b2b/accounts', 'operator')).status, 403);
    assert.equal((await request(app, 'GET', '/api/b2b/accounts', 'buyer')).status, 403);
    assert.equal(
      (await request(app, 'POST', '/api/b2b/stores/create', 'operator', newStore())).status,
      403,
    );
    assert.equal(
      (await request(app, 'POST', path + '/members', 'buyer', { userId: 'buyer' })).status,
      403,
    );
    assert.equal(
      (await request(app, 'POST', path + '/members', 'owner', { userId: 'buyer' })).status,
      200,
    );
    assert.equal(
      (await request(app, 'POST', '/api/b2b/sales/appoint', 'owner', { userId: 'sales' })).status,
      200,
    );
    assert.equal(
      (await request(app, 'POST', path + '/sales', 'operator', { userId: 'sales' })).status,
      403,
    );
    assert.equal(
      (await request(app, 'POST', path + '/sales', 'owner', { userId: 'sales' })).status,
      200,
    );
    const detail = await request(app, 'GET', path, 'operator');
    assert.equal(detail.status, 200);
    assert.deepEqual(
      detail.body.members.map((row) => row.id),
      ['buyer'],
    );
    assert.deepEqual(
      detail.body.sales.map((row) => row.id),
      ['sales'],
    );
    assert.equal(detail.body.members[0].password_hash, undefined);
    assert.equal((await request(app, 'GET', '/api/b2b/stores/missing', 'operator')).status, 404);
    assert.equal(
      (
        await request(
          app,
          'POST',
          path + '/members',
          'owner',
          { userId: 'buyer' },
          'https://foreign.test',
        )
      ).status,
      403,
    );
    assert.equal((await request(app, 'GET', path, 'disabled')).status, 401);
    assert.equal((await request(app, 'GET', path, 'pending')).status, 401);
    const candidates = await request(app, 'GET', '/api/b2b/accounts?page=1', 'owner');
    assert.equal(candidates.status, 200);
    assert.deepEqual(
      candidates.body.users.map((row) => row.id),
      ['buyer', 'other'],
    );
    assert.equal(candidates.body.users[0].memberStores, 1);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM b2b_store_audit').get().n, 5);
  } finally {
    app.db.close();
  }
});

test('B2B management search spans all pages, treats wildcard text literally and keeps buyer/sales scope', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  try {
    seed(app);
    const owner = { id: 'owner', role: 'admin' };
    for (let i = 0; i < 30; i++)
      app.b2bStores.create(owner, newStore('Toko ' + String(i).padStart(2, '0')));
    const target = app.b2bStores.create(owner, newStore('Zebra %_ Nusantara'));
    app.b2bStores.addMember(owner, target.id, 'buyer');
    app.b2bStores.appointSales(owner, 'sales');
    app.b2bStores.assignSales(owner, target.id, 'sales');
    for (const actor of ['owner', 'operator']) {
      const first = (await request(app, 'GET', '/api/b2b/stores?page=1', actor)).body;
      const second = (await request(app, 'GET', '/api/b2b/stores?page=2', actor)).body;
      assert.equal(first.total, 31);
      assert.equal(first.stores.length, 25);
      assert.equal(second.stores.length, 6);
      assert.equal(new Set([...first.stores, ...second.stores].map((store) => store.id)).size, 31);
      const filtered = (await request(app, 'GET', '/api/b2b/stores?page=1&q=%25_', actor)).body;
      assert.deepEqual(
        filtered.stores.map((store) => store.id),
        [target.id],
      );
    }
    for (const actor of ['buyer', 'sales']) {
      const result = (await request(app, 'GET', '/api/b2b/stores?page=1', actor)).body;
      assert.equal(result.total, 1);
      assert.deepEqual(
        result.stores.map((store) => store.id),
        [target.id],
      );
    }
    assert.equal((await request(app, 'GET', '/api/b2b/stores?page=1', 'other')).body.total, 0);
    assert.equal((await request(app, 'GET', '/api/b2b/stores', 'buyer')).body.stores.length, 1);
    for (let i = 0; i < 30; i++)
      app.db
        .prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?)')
        .run(
          'candidate-' + i,
          'Candidate ' + i,
          `candidate-${i}@fixture.test`,
          'Alamat pengujian',
          'unused',
          '2026-10-17',
          'user',
        );
    const accounts = (await request(app, 'GET', '/api/b2b/accounts?page=2&q=Candidate', 'owner'))
      .body;
    assert.equal(accounts.total, 30);
    assert.equal(accounts.users.length, 5);
    assert.equal((await request(app, 'GET', '/api/b2b/stores?page=99', 'owner')).body.page, 2);
    assert.equal(
      (await request(app, 'GET', '/api/b2b/accounts?page=99&q=Candidate', 'owner')).body.page,
      2,
    );
    assert.equal(
      (await request(app, 'GET', '/api/b2b/accounts?page=1&q=%25', 'owner')).body.total,
      0,
    );
    for (const query of [
      'page=0',
      'page=-1',
      'page=1.5',
      'page=100001',
      'page=1&q=' + 'a'.repeat(201),
    ]) {
      assert.equal((await request(app, 'GET', '/api/b2b/stores?' + query, 'owner')).status, 422);
      assert.equal((await request(app, 'GET', '/api/b2b/accounts?' + query, 'owner')).status, 422);
    }
  } finally {
    app.db.close();
  }
});

test('B2B management keeps stores, members and sales after the database is reopened', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bam-b2b-management-'));
  let app;
  try {
    const options = { dbPath: join(folder, 'test.sqlite'), logger: () => {} };
    app = createApp(options);
    seed(app);
    const owner = { id: 'owner', role: 'admin' };
    const store = app.b2bStores.create(owner, newStore());
    app.b2bStores.addMember(owner, store.id, 'buyer');
    app.b2bStores.appointSales(owner, 'sales');
    app.b2bStores.assignSales(owner, store.id, 'sales');
    // Simulate a pre-update database; startup must add the revision without losing links.
    app.db.exec('ALTER TABLE b2b_stores DROP COLUMN revision');
    app.db.close();
    app = createApp(options);
    const details = app.b2bStores.details(owner, store.id);
    assert.equal(details.store.storeCode, store.storeCode);
    assert.equal(details.store.revision, 0);
    assert.deepEqual(
      details.members.map((row) => row.id),
      ['buyer'],
    );
    assert.deepEqual(
      details.sales.map((row) => row.id),
      ['sales'],
    );
  } finally {
    app?.db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('B2B account ownership API: create, protect, transfer and show account-store links', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  seed(app);
  try {
    const created = await request(app, 'POST', '/api/b2b/stores/create', 'owner', {
      ...newStore('Toko Akun Pertama'),
      ownerUserId: 'buyer',
      deliverySchedule: { weekday: 1, intervalWeeks: 1, anchorDate: '2026-10-26' },
    });
    assert.equal(created.status, 201);
    const store = created.body.store;
    assert.equal(store.owner.id, 'buyer');
    const target = '/api/b2b/stores/' + store.id;
    assert.equal(
      (
        await request(app, 'POST', target + '/members/remove', 'owner', {
          userId: 'buyer',
          revision: store.revision,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await request(app, 'PUT', target + '/owner', 'operator', {
          userId: 'other',
          revision: store.revision,
        })
      ).status,
      403,
    );
    assert.equal(
      (await request(app, 'PUT', target + '/owner', 'owner', { userId: 'other', revision: -1 }))
        .status,
      409,
    );
    const changed = await request(app, 'PUT', target + '/owner', 'owner', {
      userId: 'other',
      revision: store.revision,
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.store.owner.id, 'other');
    assert.equal((await request(app, 'GET', '/api/b2b/stores?page=1', 'buyer')).body.total, 0);
    assert.equal((await request(app, 'GET', '/api/b2b/stores?page=1', 'other')).body.total, 1);
    const accounts = await request(app, 'GET', '/api/admin/accounts?q=other', 'owner');
    assert.equal(accounts.status, 200);
    const account = accounts.body.users.find((row) => row.id === 'other');
    assert.equal(account.linkedStoreCount, 1);
    assert.equal(account.linkedStores[0].storeRole, 'owner');
    assert.equal(account.linkedStores[0].storeCode, store.storeCode);
    assert.equal(account.canDelete, false);
  } finally {
    app.db.close();
  }
});

test('B2B delivery schedule route is reachable for Owner and rejects unauthorized updates', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  seed(app);
  try {
    const owner = { id: 'owner', role: 'admin' };
    const store = app.b2bStores.create(owner, newStore('Jadwal Fixture'));
    const path = '/api/b2b/stores/' + store.id + '/schedule';
    const schedule = {
      weekday: 1,
      intervalWeeks: 1,
      anchorDate: '2026-10-26',
      revision: store.revision,
    };
    assert.equal((await request(app, 'POST', path, 'buyer', schedule)).status, 403);
    assert.equal((await request(app, 'POST', path, 'operator', schedule)).status, 403);
    const result = await request(app, 'POST', path, 'owner', schedule);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.store.deliverySchedule.weekday, 1);
    assert.equal(result.body.store.deliverySchedule.intervalWeeks, 1);
    assert.equal(
      (
        await request(app, 'POST', path, 'owner', {
          ...schedule,
          revision: result.body.store.revision,
        })
      ).status,
      409,
      'fixed schedule cannot be silently changed later',
    );
  } finally {
    app.db.close();
  }
});

test('Sales visit list: stores due on a date, biweekly only on their week, other Sales excluded', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  seed(app);
  try {
    const owner = { id: 'owner', role: 'admin' };
    app.b2bStores.appointSales(owner, 'sales');
    const make = (name, schedule, assign = true) => {
      let store = app.b2bStores.create(owner, newStore(name));
      if (schedule)
        store = app.b2bStores.setSchedule(owner, store.id, {
          ...schedule,
          revision: store.revision,
        });
      if (assign) app.b2bStores.assignSales(owner, store.id, 'sales');
      return store.id;
    };
    // 2026-10-26 is a Monday.
    const weekly = make('Toko Senin', { weekday: 1, intervalWeeks: 1, anchorDate: '2026-10-26' });
    const biweekly = make('Toko Dua Mingguan', {
      weekday: 1,
      intervalWeeks: 2,
      anchorDate: '2026-10-26',
    });
    const tuesday = make('Toko Selasa', { weekday: 2, intervalWeeks: 1, anchorDate: '2026-10-27' });
    make('Toko Tanpa Jadwal', null);
    make('Toko Sales Lain', { weekday: 1, intervalWeeks: 1, anchorDate: '2026-10-26' }, false);
    const ids = async (date) =>
      (await request(app, 'GET', '/api/b2b/stores?page=1&date=' + date, 'sales')).body.stores.map(
        (store) => store.id,
      );
    assert.deepEqual(await ids('2026-11-02'), [weekly], 'biweekly store is off this Monday');
    assert.deepEqual((await ids('2026-11-09')).sort(), [biweekly, weekly].sort());
    assert.deepEqual(await ids('2026-11-03'), [tuesday]);
    assert.deepEqual(await ids('2026-10-19'), [], 'nothing before the first scheduled day');
    // Each store on a visit day carries the state of its cart for that date.
    const cartId = 'cart-fixture';
    app.db
      .prepare(
        "INSERT INTO cart_cycles(id,store_id,delivery_date,status,created_at,updated_at) VALUES(?,?,?,'open',1,1)",
      )
      .run(cartId, weekly, '2026-11-09');
    for (const [product, quantity] of [
      ['saus-mayo', 3],
      ['kaldu-jamur', 2],
    ])
      app.db
        .prepare('INSERT INTO cart_items(cart_id,product_id,quantity,snapshot) VALUES(?,?,?,?)')
        .run(cartId, product, quantity, '{}');
    const visits = Object.fromEntries(
      (
        await request(app, 'GET', '/api/b2b/stores?page=1&date=2026-11-09', 'sales')
      ).body.stores.map((store) => [store.id, store.visit]),
    );
    assert.deepEqual(visits[weekly], { status: 'open', products: 2, packages: 5 });
    assert.deepEqual(visits[biweekly], { status: 'empty', products: 0, packages: 0 });
    const all = (await request(app, 'GET', '/api/b2b/stores?page=1', 'sales')).body;
    assert.equal(all.total, 4, 'without a date the Sales still sees every assigned store');
    assert.ok(
      all.stores.every((store) => !('visit' in store)),
      'no cart state without a day',
    );
    for (const bad of ['2026-13-01', '02-11-2026', 'x'])
      assert.equal(
        (await request(app, 'GET', '/api/b2b/stores?page=1&date=' + bad, 'sales')).status,
        422,
      );
  } finally {
    app.db.close();
  }
});

test('Sales preview: Owner/Admin read one Sales visit list; Sales and buyers cannot', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  seed(app);
  try {
    const owner = { id: 'owner', role: 'admin' };
    app.b2bStores.appointSales(owner, 'sales');
    app.b2bStores.appointSales(owner, 'other');
    const make = (name, salesId) => {
      let store = app.b2bStores.create(owner, newStore(name));
      store = app.b2bStores.setSchedule(owner, store.id, {
        weekday: 1,
        intervalWeeks: 1,
        anchorDate: '2026-10-26',
        revision: store.revision,
      });
      app.b2bStores.assignSales(owner, store.id, salesId);
      return store.id;
    };
    const mine = make('Toko Sales Satu', 'sales');
    make('Toko Sales Dua', 'other');
    for (const actor of ['owner', 'operator']) {
      const day = (
        await request(app, 'GET', '/api/b2b/stores?page=1&sales=sales&date=2026-11-02', actor)
      ).body;
      assert.deepEqual(
        day.stores.map((store) => store.id),
        [mine],
        actor + ' sees only the chosen Sales stores',
      );
      assert.ok(day.stores[0].visit, 'with cart state, as the Sales sees it');
      const all = (await request(app, 'GET', '/api/b2b/stores?page=1&sales=sales', actor)).body;
      assert.equal(all.total, 1);
    }
    for (const actor of ['sales', 'buyer'])
      assert.equal(
        (await request(app, 'GET', '/api/b2b/stores?page=1&sales=other', actor)).status,
        403,
        actor + ' cannot read another Sales list',
      );
    assert.equal(
      (await request(app, 'GET', '/api/b2b/stores?page=1&sales=buyer', 'owner')).status,
      404,
      'only appointed Sales can be previewed',
    );
  } finally {
    app.db.close();
  }
});

test('Visit summary: stores and filled carts for seven days, scoped like the store list', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  seed(app);
  try {
    const owner = { id: 'owner', role: 'admin' };
    app.b2bStores.appointSales(owner, 'sales');
    app.b2bStores.appointSales(owner, 'other');
    const make = (name, weekday, anchorDate, salesId, intervalWeeks = 1) => {
      let store = app.b2bStores.create(owner, newStore(name));
      store = app.b2bStores.setSchedule(owner, store.id, {
        weekday,
        intervalWeeks,
        anchorDate,
        revision: store.revision,
      });
      app.b2bStores.assignSales(owner, store.id, salesId);
      return store.id;
    };
    // 2026-11-02 is a Monday.
    const filled = make('Toko Senin A', 1, '2026-10-26', 'sales');
    make('Toko Senin B', 1, '2026-10-26', 'sales');
    make('Toko Selasa', 2, '2026-10-27', 'sales');
    make('Toko Dua Mingguan', 1, '2026-11-09', 'sales', 2);
    make('Toko Sales Lain', 1, '2026-10-26', 'other');
    app.db
      .prepare(
        "INSERT INTO cart_cycles(id,store_id,delivery_date,status,created_at,updated_at) VALUES('c1',?,'2026-11-02','open',1,1)",
      )
      .run(filled);
    app.db
      .prepare(
        "INSERT INTO cart_items(cart_id,product_id,quantity,snapshot) VALUES('c1','p',2,'{}')",
      )
      .run();
    const summary = async (query, actor) =>
      request(app, 'GET', '/api/b2b/visit-summary?from=2026-11-02' + query, actor);
    const mine = (await summary('', 'sales')).body.days;
    assert.equal(mine.length, 7);
    assert.deepEqual(mine[0], { date: '2026-11-02', total: 2, filled: 1 });
    assert.deepEqual(mine[1], { date: '2026-11-03', total: 1, filled: 0 });
    assert.deepEqual(mine[6], { date: '2026-11-08', total: 0, filled: 0 });
    // Owner previewing that Sales gets the same numbers; without it, every store.
    assert.deepEqual((await summary('&sales=sales', 'owner')).body.days, mine);
    assert.equal((await summary('', 'owner')).body.days[0].total, 3);
    assert.equal((await summary('&sales=sales', 'sales')).status, 403);
    assert.equal((await summary('', 'buyer')).body.days[0].total, 0);
    assert.equal(
      (await request(app, 'GET', '/api/b2b/visit-summary?from=2026-02-30', 'sales')).status,
      422,
    );
  } finally {
    app.db.close();
  }
});

test('Sales registers a store and its owner account after re-entering the Sales password', async () => {
  const app = createApp({
    dbPath: ':memory:',
    logger: () => {},
    // Fixture accounts have no real hashes: only this password counts as the Sales password.
    passwordCheck: async (value) => value === 'Sales-Rahasia-1',
  });
  seed(app);
  try {
    const owner = { id: 'owner', role: 'admin' };
    app.b2bStores.appointSales(owner, 'sales');
    const path = '/api/b2b/sales/stores';
    const body = (overrides = {}) => ({
      currentPassword: 'Sales-Rahasia-1',
      storeName: 'Toko Baru Sejahtera',
      ownerName: 'Ibu Sari',
      phone: '081298765432',
      password: 'pemilik-toko-1',
      street: 'Jl. Sudirman No. 12',
      villageCode: '19.02.01.1001',
      ...overrides,
    });
    const count = () => app.db.prepare('SELECT COUNT(*) AS n FROM b2b_stores').get().n;
    const before = count();

    assert.equal((await request(app, 'POST', path, 'buyer', body())).status, 403, 'buyers cannot');
    assert.equal((await request(app, 'POST', path, 'owner', body())).status, 403, 'only a Sales');
    const wrong = await request(app, 'POST', path, 'sales', body({ currentPassword: 'salah' }));
    assert.equal(wrong.status, 401, 'a wrong Sales password stops it');
    const invalid = await request(
      app,
      'POST',
      path,
      'sales',
      body({ storeName: 'A', phone: '12' }),
    );
    assert.equal(invalid.status, 422);
    assert.equal(count(), before, 'nothing is created on any refusal');

    const created = await request(app, 'POST', path, 'sales', body());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const store = created.body.store;
    assert.equal(store.storeName, 'Toko Baru Sejahtera');
    assert.equal(store.phone, '+6281298765432');
    assert.match(store.address, /Jl\. Sudirman No\. 12/);
    assert.equal(store.deliverySchedule, null, 'the Owner sets the schedule later');
    const ownerId = store.owner.id;
    const account = app.db.prepare('SELECT name,role FROM users WHERE id=?').get(ownerId);
    assert.deepEqual({ ...account }, { name: 'Ibu Sari', role: 'user' });
    // The owner's own password (typed by them) is what is stored, with the real hash.
    const { verifyPassword } = await import('./authSecurity.js');
    const hash = app.db.prepare('SELECT password_hash FROM users WHERE id=?').get(ownerId);
    assert.equal(await verifyPassword('pemilik-toko-1', hash.password_hash), true);
    assert.equal(
      app.db.prepare('SELECT user_id FROM phone_login_numbers WHERE phone=?').get('+6281298765432')
        ?.user_id,
      ownerId,
      'the owner logs in with the phone number given',
    );
    assert.deepEqual(
      {
        ...app.db
          .prepare('SELECT status,decided_by AS by FROM account_approvals WHERE user_id=?')
          .get(ownerId),
      },
      { status: 'approved', by: 'sales' },
      'active at once, approved by that Sales',
    );
    assert.ok(
      app.db
        .prepare('SELECT 1 FROM b2b_sales_assignments WHERE store_id=? AND sales_user_id=?')
        .get(store.id, 'sales'),
      'assigned to the Sales who registered it',
    );
    assert.ok(
      app.db
        .prepare(
          "SELECT 1 FROM b2b_store_audit WHERE store_id=? AND actor_id='sales' AND action='store_registered_by_sales'",
        )
        .get(store.id),
    );
    const list = (await request(app, 'GET', '/api/b2b/stores?page=1', 'sales')).body;
    assert.ok(
      list.stores.some((item) => item.id === store.id),
      'it shows in the Sales list',
    );

    const again = await request(
      app,
      'POST',
      path,
      'sales',
      body({ storeName: 'Toko Lain', ownerName: 'Pak Budi' }),
    );
    assert.equal(again.status, 409, 'a phone already used for login is refused');
    assert.equal(count(), before + 1, 'the refused second store was rolled back');
    const ownerHint = /sudah terdaftar di BAM.*Minta Owner menautkan/;
    assert.match(again.body.errors.phone, ownerHint, 'shown at the phone field, with what to do');

    // A phone kept only as another account's WhatsApp contact (older email accounts).
    app.db
      .prepare('INSERT INTO user_contact_phones(user_id,phone,revision) VALUES(?,?,?)')
      .run('other', '+6281311112222', 'r1');
    const contact = await request(
      app,
      'POST',
      path,
      'sales',
      body({ storeName: 'Toko Kontak', ownerName: 'Pak Kontak', phone: '081311112222' }),
    );
    assert.equal(contact.status, 409);
    assert.match(contact.body.errors.phone, ownerHint);
    assert.doesNotMatch(JSON.stringify(contact.body), /Akun other/, 'no other customer is named');

    // A phone already on an existing store (whose owner logs in with another number).
    app.b2bStores.create(owner, { ...newStore('Toko Lama'), phone: '081355556666' });
    const storePhone = await request(
      app,
      'POST',
      path,
      'sales',
      body({ storeName: 'Toko Lama Lagi', ownerName: 'Bu Lama', phone: '081355556666' }),
    );
    assert.equal(storePhone.status, 409);
    assert.match(storePhone.body.errors.phone, ownerHint);
    assert.doesNotMatch(JSON.stringify(storePhone.body), /Toko Lama"/);
    assert.equal(
      count(),
      before + 2,
      'only the Owner-made store was added; both refusals saved nothing',
    );
    assert.equal(
      app.db.prepare("SELECT COUNT(*) AS n FROM users WHERE name IN ('Pak Kontak','Bu Lama')").get()
        .n,
      0,
    );
  } finally {
    app.db.close();
  }
});
