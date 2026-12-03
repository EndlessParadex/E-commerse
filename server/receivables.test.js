import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { seedSharedCart, sharedRequest } from './sharedCartFixture.js';
import { DAY_MS } from '../src/data/codSettlement.js';

test('piutang toko: jatuh tempo per toko, daftar per toko, bayar ke pesanan tertua dulu', async () => {
  let time = Date.UTC(2026, 11, 3, 3);
  const app = createApp({ dbPath: ':memory:', logger: () => {}, now: () => time });
  try {
    const { actors, first } = seedSharedCart(app);
    const call = (method, path, actor, body) => sharedRequest(app, method, path, actor, body);
    // A delivered COD order; `store` marks it as the store's order like a finalized B2B cart.
    const delivered = (buyer, quantity, store) => {
      const created = app.workflow.create(actors[buyer], {
        requestKey: randomUUID(),
        recipient: 'Penerima ' + buyer,
        address: 'Alamat lengkap penerima piutang',
        paymentId: 'cod',
        shippingId: 'regular',
        items: [{ id: 'snack-pedas', quantity, expectedPrice: 18000 }],
      });
      if (store) {
        const order = app.workflow.get(actors.owner, created.id);
        order.b2b = { storeId: store.id, storeName: store.storeName, storeCode: store.storeCode };
        app.workflow.writeOrder(order);
      }
      const current = app.workflow.get(actors.owner, created.id);
      return app.workflow.update(actors.owner, current.id, {
        action: 'ship',
        revision: current.revision,
        courier: 'Armada BAM',
        trackingNumber: 'SJ-' + current.id.slice(-6),
      });
    };
    const complete = (order, received) =>
      app.workflow.update(actors.operator, order.id, {
        action: 'complete',
        revision: order.revision,
        received,
      });

    // Only the owner sets a store's period, within 1..120 days.
    assert.equal(
      (
        await call('PUT', '/api/admin/receivables/terms', 'operator', {
          storeId: first.id,
          days: 7,
        })
      ).status,
      403,
    );
    for (const days of [0, 121, 7.5])
      assert.equal(
        (await call('PUT', '/api/admin/receivables/terms', 'owner', { storeId: first.id, days }))
          .status,
        422,
      );
    assert.equal(
      (await call('PUT', '/api/admin/receivables/terms', 'owner', { storeId: first.id, days: 7 }))
        .status,
      200,
    );

    const terms = await call('GET', '/api/admin/receivables/terms?storeId=' + first.id, 'operator');
    assert.deepEqual(terms.body, { days: 7 });
    // Store orders use the store's 7 days; a personal buyer keeps the default 14.
    const a = complete(delivered('buyer', 3, first), 0);
    assert.equal(a.payment.dueAt, time + 7 * DAY_MS);
    time += DAY_MS;
    const b = complete(delivered('buyer', 5, first), 40000);
    const c = complete(delivered('buyer2', 2), 0);
    assert.equal(c.payment.dueAt, time + 14 * DAY_MS);

    // Buyers cannot read it; Admin sees one row per store, most urgent first.
    assert.equal((await call('GET', '/api/admin/receivables', 'buyer')).status, 403);
    let list = (await call('GET', '/api/admin/receivables', 'operator')).body;
    assert.equal(list.canEditTerms, false);
    assert.equal(list.debtors.length, 2);
    const store = list.debtors[0];
    assert.equal(store.name, first.storeName);
    assert.equal(store.creditDays, 7);
    assert.equal(store.balance, a.total + b.total - 40000);
    assert.deepEqual(
      store.orders.map((order) => order.id),
      [a.id, b.id],
    );
    assert.equal(store.phone, '+6281234567890');
    assert.equal(list.totals.balance, store.balance + c.total);
    assert.equal(list.totals.overdueDebtors, 0);
    assert.equal(list.totals.weekDebtors, 1);

    // Eight days later the store is overdue.
    time += 8 * DAY_MS;
    list = (await call('GET', '/api/admin/receivables', 'owner')).body;
    assert.equal(list.canEditTerms, true);
    assert.equal(list.debtors[0].state, 'overdue');
    assert.equal(list.debtors[0].overdueDays, 2);
    assert.equal(list.totals.overdueBalance, store.balance);

    // More than owed is refused; a payment settles the oldest order first, then part of the next.
    const tooMuch = await call('POST', '/api/admin/receivables/payments', 'operator', {
      debtor: store.key,
      amount: store.balance + 1,
    });
    assert.equal(tooMuch.status, 422);
    const paid = await call('POST', '/api/admin/receivables/payments', 'operator', {
      debtor: store.key,
      amount: a.total + 10000,
      note: 'Dibayar saat kunjungan',
    });
    assert.equal(paid.status, 200);
    assert.deepEqual(paid.body.applied, [
      { id: a.id, amount: a.total, settled: true },
      { id: b.id, amount: 10000, settled: false },
    ]);
    assert.equal(paid.body.remaining, store.balance - a.total - 10000);
    assert.equal(app.workflow.get(actors.owner, a.id).payment.status, 'paid');
    const rest = app.workflow.get(actors.owner, b.id).payment;
    assert.equal(rest.status, 'credit');
    assert.equal(rest.received, 50000);
    assert.deepEqual(
      app.db
        .prepare(
          "SELECT order_id AS orderId,amount,note FROM order_payments WHERE kind='debt_payment' ORDER BY id",
        )
        .all()
        .map((row) => ({ ...row })),
      [
        { orderId: a.id, amount: a.total, note: 'Dibayar saat kunjungan' },
        { orderId: b.id, amount: 10000, note: 'Dibayar saat kunjungan' },
      ],
    );
    // Changing the period later does not move existing due dates.
    await call('PUT', '/api/admin/receivables/terms', 'owner', { storeId: first.id, days: 30 });
    assert.equal(app.workflow.get(actors.owner, b.id).payment.dueAt, rest.dueAt);
  } finally {
    app.db.close();
  }
});
