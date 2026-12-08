import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { seedSharedCart, sharedRequest } from './sharedCartFixture.js';

const order = (app, actor, id, quantity = 1) => {
  const price = app.catalog
    .snapshot()
    .edits.flatMap((draft) => draft.variants)
    .find((variant) => variant.id === id).price;
  return app.workflow.create(actor, {
    requestKey: randomUUID(),
    recipient: 'Pembeli uji',
    address: 'Alamat pembeli uji yang lengkap',
    shippingId: 'regular',
    paymentId: 'cod',
    items: [{ id, quantity, expectedPrice: Number(price) }],
  });
};

test('rekomendasi: dari pesanan akun sendiri, tanpa data pembeli lain', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  try {
    const { actors } = seedSharedCart(app);
    assert.equal((await sharedRequest(app, 'GET', '/api/recommendations')).status, 401);

    // Nothing bought yet: no "buy again", suggestions follow the catalog.
    const fresh = await sharedRequest(app, 'GET', '/api/recommendations', 'other');
    assert.equal(fresh.status, 200);
    assert.equal(fresh.headers['cache-control'], 'private, no-store');
    assert.equal(fresh.body.basis, 'catalog');
    assert.deepEqual(fresh.body.buyAgain, []);
    assert.deepEqual(fresh.body.buyAgainVariants, []);
    assert.equal(fresh.body.forYou.length, 8);

    // "other" buys a snack twice and a beauty product once.
    order(app, actors.other, 'snack-pedas');
    order(app, actors.other, 'snack-pedas');
    order(app, actors.other, 'skincare-glow');
    const mine = (await sharedRequest(app, 'GET', '/api/recommendations', 'other')).body;
    assert.equal(mine.basis, 'history');
    assert.deepEqual(mine.buyAgain, ['snack-pedas', 'skincare-glow']);
    // The size last ordered, one per "Beli lagi" group.
    assert.deepEqual(mine.buyAgainVariants, ['snack-pedas', 'skincare-glow']);
    // Not bought yet, same categories first (snack is bought most).
    assert.equal(mine.forYou.includes('snack-pedas'), false);
    assert.deepEqual(mine.forYou.slice(0, 2).sort(), ['cokelat-import', 'kacang-almond']);
    assert.ok(mine.forYou.indexOf('parfum-floral') < mine.forYou.indexOf('bumbu-rendang'));

    // Another account sees none of it.
    const someone = (await sharedRequest(app, 'GET', '/api/recommendations', 'buyer2')).body;
    assert.deepEqual(someone.buyAgain, []);
    assert.equal(someone.basis, 'catalog');

    // Cancelled orders do not count.
    app.db.prepare("UPDATE orders SET status='cancelled' WHERE user_id='other'").run();
    assert.deepEqual(
      (await sharedRequest(app, 'GET', '/api/recommendations', 'other')).body.buyAgain,
      [],
    );
  } finally {
    app.db.close();
  }
});

test('rekomendasi: popularitas toko hanya dipakai bila jumlah terjual ditampilkan', async () => {
  const app = createApp({ dbPath: ':memory:', logger: () => {} });
  try {
    seedSharedCart(app);
    app.workflow.ensureInventory();
    app.db
      .prepare("UPDATE inventory_stats SET sold_units=500 WHERE stock_key LIKE 'kacang-almond:%'")
      .run();
    const read = async () =>
      (await sharedRequest(app, 'GET', '/api/recommendations', 'buyer2')).body.forYou[0];
    app.db
      .prepare("UPDATE company_settings SET profile=json_set(profile,'$.showSoldCount',json(?))")
      .run('false');
    assert.equal(await read(), 'snack-pedas');
    app.db
      .prepare("UPDATE company_settings SET profile=json_set(profile,'$.showSoldCount',json(?))")
      .run('true');
    assert.equal(await read(), 'kacang-almond');
  } finally {
    app.db.close();
  }
});
