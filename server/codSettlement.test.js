import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp, hashPassword } from './app.js';
import { DAY_MS, orderCredit, receivedError, settleCOD } from '../src/data/codSettlement.js';

async function fixture() {
  let time = Date.UTC(2026, 11, 3, 3);
  const app = createApp({ dbPath: ':memory:', logger: () => {}, now: () => time });
  const passwordHash = await hashPassword('fixture-password-2026');
  for (const [id, role] of [
    ['settle-buyer', 'user'],
    ['settle-admin', 'admin'],
  ]) {
    app.db
      .prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?)')
      .run(
        id,
        id,
        id + '@fixture.test',
        'Alamat lengkap fixture',
        passwordHash,
        '2026-01-01',
        role,
      );
    app.db
      .prepare(
        'INSERT INTO auth_account_state(user_id,verified_at,credential_revision) VALUES(?,?,0)',
      )
      .run(id, time);
  }
  const buyer = { id: 'settle-buyer', role: 'user' };
  const admin = { id: 'settle-admin', role: 'admin' };
  // A COD order already handed to the driver.
  const shippedOrder = () => {
    const order = app.workflow.create(buyer, {
      requestKey: randomUUID(),
      recipient: 'Penerima COD',
      address: 'Alamat lengkap penerima COD',
      paymentId: 'cod',
      shippingId: 'regular',
      items: [{ id: 'snack-pedas', quantity: 3, expectedPrice: 18000 }],
    });
    return app.workflow.update(admin, order.id, {
      action: 'ship',
      revision: order.revision,
      courier: 'Kurir toko',
      trackingNumber: 'RESI-' + order.id.slice(-6),
    });
  };
  const payments = (orderId) =>
    app.db
      .prepare(
        'SELECT kind,amount,note,recorded_by FROM order_payments WHERE order_id=? ORDER BY id',
      )
      .all(orderId)
      .map((row) => ({ ...row }));
  return { app, admin, shippedOrder, payments, advance: (ms) => (time += ms), now: () => time };
}

test('hitungan COD: lunas, sebagian, utang penuh, dan masukan yang ditolak', () => {
  assert.equal(receivedError(54000, 54000), '');
  assert.equal(receivedError(54000, 0), '');
  assert.match(receivedError(54000, 54001), /melebihi/);
  assert.match(receivedError(54000, -1), /minus/);
  assert.match(receivedError(54000, 1.5), /rupiah/);
  assert.match(receivedError(54000, undefined), /rupiah/);
  assert.deepEqual(settleCOD(54000, 54000, 0), { status: 'paid', received: 54000, balance: 0 });
  assert.deepEqual(settleCOD(54000, 20000, 0), {
    status: 'credit',
    received: 20000,
    balance: 34000,
    creditDays: 14,
    dueAt: 14 * DAY_MS,
  });
  const order = { payment: { status: 'credit', received: 0, balance: 54000, dueAt: 10 * DAY_MS } };
  assert.equal(orderCredit(order, 9 * DAY_MS).overdue, false);
  assert.deepEqual(orderCredit(order, 13 * DAY_MS + 1), {
    received: 0,
    balance: 54000,
    dueAt: 10 * DAY_MS,
    overdue: true,
    overdueDays: 3,
  });
  assert.equal(orderCredit({ payment: { status: 'paid' } }), null);
});

test('COD sampai: Admin memilih lunas, bayar sebagian, atau ngutang; uang masuk tercatat', async () => {
  const { app, admin, shippedOrder, payments, now } = await fixture();
  try {
    // Lunas penuh.
    const full = shippedOrder();
    const paid = app.workflow.update(admin, full.id, {
      action: 'complete',
      revision: full.revision,
      received: full.total,
    });
    assert.equal(paid.status, 'completed');
    assert.equal(paid.payment.status, 'paid');
    assert.equal(paid.payment.received, full.total);
    assert.equal(paid.payment.balance, undefined);
    assert.deepEqual(payments(full.id), [
      { kind: 'cod_received', amount: full.total, note: null, recorded_by: admin.id },
    ]);

    // Bayar sebagian: sisanya jadi utang dengan jatuh tempo 14 hari.
    const part = shippedOrder();
    const partial = app.workflow.update(admin, part.id, {
      action: 'complete',
      revision: part.revision,
      received: 20000,
      note: 'Sisanya dibayar Senin',
    });
    assert.equal(partial.status, 'completed');
    assert.equal(partial.payment.status, 'credit');
    assert.equal(partial.payment.received, 20000);
    assert.equal(partial.payment.balance, part.total - 20000);
    assert.equal(partial.payment.dueAt, now() + 14 * DAY_MS);
    assert.equal(partial.payment.creditNote, 'Sisanya dibayar Senin');
    assert.equal(partial.payment.paidAt, undefined);
    assert.deepEqual(payments(part.id), [
      { kind: 'cod_received', amount: 20000, note: 'Sisanya dibayar Senin', recorded_by: admin.id },
    ]);

    // Ngutang semua: tidak ada uang masuk, jadi tidak ada baris pembayaran.
    const debt = shippedOrder();
    const owed = app.workflow.update(admin, debt.id, {
      action: 'complete',
      revision: debt.revision,
      received: 0,
    });
    assert.equal(owed.payment.status, 'credit');
    assert.equal(owed.payment.balance, debt.total);
    assert.deepEqual(payments(debt.id), []);

    // Tanpa jumlah, atau melebihi total: ditolak dan pesanan tetap "dikirim".
    const missing = shippedOrder();
    for (const received of [undefined, missing.total + 1, -5, 100.5]) {
      assert.throws(
        () =>
          app.workflow.update(admin, missing.id, {
            action: 'complete',
            revision: missing.revision,
            received,
          }),
        { code: 'received_invalid' },
      );
    }
    assert.equal(app.workflow.get(admin, missing.id).status, 'shipped');

    // Catatan pembayaran tidak bisa diubah atau dihapus.
    assert.throws(() => app.db.prepare('UPDATE order_payments SET amount=1').run(), /append-only/);
    assert.throws(() => app.db.prepare('DELETE FROM order_payments').run(), /append-only/);
  } finally {
    app.db.close();
  }
});
