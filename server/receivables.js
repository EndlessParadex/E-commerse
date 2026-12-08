import { CatalogError } from './catalog.js';
import { DAY_MS, DEFAULT_CREDIT_DAYS, orderCredit } from '../src/data/codSettlement.js';

export const receivablesSchema = `
  CREATE TABLE IF NOT EXISTS store_credit_terms (
    store_id TEXT PRIMARY KEY REFERENCES b2b_stores(id) ON DELETE CASCADE,
    days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 120),
    updated_by TEXT NOT NULL REFERENCES users(id),
    updated_at INTEGER NOT NULL);`;

const MAX_TERM_DAYS = 120;
const fail = (message, status = 400, code = 'invalid_input') => {
  throw new CatalogError(message, status, code);
};
const debtorKey = (order, userId) =>
  order.b2b?.storeId ? 'store:' + order.b2b.storeId : 'user:' + userId;

/**
 * Money stores still owe on COD orders delivered as "bayar sebagian" or "ngutang": who owes
 * what and since when, recording later payments (oldest order first), and the owner's credit
 * period per store. Payments are added to order_payments; nothing there is edited or removed.
 */
export class Receivables {
  constructor(db, workflow, { now = Date.now } = {}) {
    Object.assign(this, { db, workflow, now });
    db.exec(receivablesSchema);
    // New credit uses the store's own period; existing due dates are never moved.
    workflow.creditDaysFor = (order) => this.creditDays(order);
  }
  creditDays(order) {
    const storeId = order?.b2b?.storeId;
    if (!storeId) return DEFAULT_CREDIT_DAYS;
    return (
      this.db.prepare('SELECT days FROM store_credit_terms WHERE store_id=?').get(storeId)?.days ??
      DEFAULT_CREDIT_DAYS
    );
  }
  creditOrders() {
    return this.db
      .prepare(
        `SELECT user_id AS userId,data FROM orders
         WHERE status='completed' AND json_extract(data,'$.payment.status')='credit'`,
      )
      .all()
      .map((row) => ({ userId: row.userId, order: JSON.parse(row.data) }));
  }
  phone(order, userId) {
    if (order.b2b?.storeId)
      return (
        this.db.prepare('SELECT phone FROM b2b_stores WHERE id=?').get(order.b2b.storeId)?.phone ||
        ''
      );
    return (
      this.db.prepare('SELECT phone FROM user_contact_phones WHERE user_id=?').get(userId)?.phone ||
      ''
    );
  }
  /** Every debtor with a balance, most urgent first, plus the totals for the page banner. */
  list({ canEditTerms = false } = {}) {
    const now = this.now();
    const weekEnd = now + 7 * DAY_MS;
    const debtors = new Map();
    for (const { userId, order } of this.creditOrders()) {
      const credit = orderCredit(order, now);
      if (!credit) continue;
      const key = debtorKey(order, userId);
      if (!debtors.has(key))
        debtors.set(key, {
          key,
          storeId: order.b2b?.storeId || null,
          name: order.b2b?.storeName || order.recipient,
          code: order.b2b?.storeCode || '',
          phone: this.phone(order, userId),
          creditDays: this.creditDays(order),
          balance: 0,
          orders: [],
        });
      const debtor = debtors.get(key);
      debtor.balance += credit.balance;
      debtor.orders.push({
        id: order.id,
        total: order.total,
        received: credit.received,
        balance: credit.balance,
        dueAt: credit.dueAt,
        deliveredAt: order.shipping?.deliveredAt || null,
      });
    }
    const rows = [...debtors.values()].map((debtor) => {
      debtor.orders.sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
      const dueAt = debtor.orders[0].dueAt;
      const overdueDays = Math.max(0, Math.floor((now - dueAt) / DAY_MS));
      return {
        ...debtor,
        dueAt,
        overdue: now > dueAt,
        overdueDays,
        state: now > dueAt ? 'overdue' : dueAt <= weekEnd ? 'week' : 'ok',
      };
    });
    rows.sort((a, b) => a.dueAt - b.dueAt || b.balance - a.balance);
    const sum = (list) => list.reduce((total, row) => total + row.balance, 0);
    const overdue = rows.filter((row) => row.state === 'overdue');
    const week = rows.filter((row) => row.state === 'week');
    return {
      debtors: rows,
      totals: {
        balance: sum(rows),
        debtors: rows.length,
        overdueBalance: sum(overdue),
        overdueDebtors: overdue.length,
        weekBalance: sum(week),
        weekDebtors: week.length,
      },
      defaultCreditDays: DEFAULT_CREDIT_DAYS,
      canEditTerms,
    };
  }
  /** Record money a store paid towards its debt; applied to its oldest-due orders first. */
  pay(actor, body) {
    const amount = body?.amount;
    if (typeof body?.debtor !== 'string' || !body.debtor)
      fail('Pilih toko yang membayar.', 400, 'debtor_required');
    if (!Number.isSafeInteger(amount) || amount <= 0)
      fail('Isi jumlah yang dibayar dalam rupiah, lebih dari 0.', 422, 'amount_invalid');
    const note =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 200) : null;
    return this.workflow.transaction(() => {
      const time = this.now();
      const orders = this.creditOrders()
        .filter(({ userId, order }) => debtorKey(order, userId) === body.debtor)
        .map(({ order }) => order)
        .sort((a, b) => a.payment.dueAt - b.payment.dueAt || a.id.localeCompare(b.id));
      const owed = orders.reduce((total, order) => total + order.payment.balance, 0);
      if (!owed) fail('Toko ini tidak punya utang lagi.', 409, 'nothing_owed');
      if (amount > owed)
        fail(
          'Jumlah melebihi sisa utang (Rp ' + owed.toLocaleString('id-ID') + ').',
          422,
          'amount_too_much',
        );
      let left = amount;
      const applied = [];
      for (const order of orders) {
        if (!left) break;
        const part = Math.min(left, order.payment.balance);
        left -= part;
        order.payment.balance -= part;
        order.payment.received = (order.payment.received || 0) + part;
        if (order.payment.balance === 0) {
          order.payment.status = 'paid';
          order.payment.paidAt = time;
        }
        order.revision += 1;
        this.workflow.writeOrder(order);
        this.workflow.recordPayment(order.id, 'debt_payment', part, actor.id, time, note);
        applied.push({ id: order.id, amount: part, settled: order.payment.balance === 0 });
      }
      return { applied, remaining: owed - amount };
    });
  }
  /** The owner sets how many days a store gets to pay; only new credit uses it. */
  saveTerms(owner, body) {
    const days = body?.days;
    if (!Number.isInteger(days) || days < 1 || days > MAX_TERM_DAYS)
      fail('Isi jatuh tempo antara 1 dan ' + MAX_TERM_DAYS + ' hari.', 422, 'days_invalid');
    const store = this.db.prepare('SELECT id FROM b2b_stores WHERE id=?').get(body?.storeId);
    if (!store) fail('Toko tidak ditemukan.', 404, 'store_not_found');
    this.db
      .prepare(
        `INSERT INTO store_credit_terms(store_id,days,updated_by,updated_at) VALUES(?,?,?,?)
         ON CONFLICT(store_id) DO UPDATE SET days=excluded.days,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      )
      .run(store.id, days, owner.id, this.now());
    return { storeId: store.id, days };
  }
}
