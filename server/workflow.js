import { accountIsActive } from './accountAccess.js';
import { randomUUID, createHash } from 'node:crypto';
import { CatalogError } from './catalog.js';
import { packagingValues, sizeKey, packagingLabel } from '../src/data/productPackaging.js';
import { driverNames } from '../src/data/companyProfile.js';
import { paymentMethod } from '../src/state/paymentMethods.js';
import { shippingOptions } from '../src/data/shippingOptions.js';
import { normalizeWhatsApp } from '../src/state/whatsappModel.js';
import { withNotificationEvent } from '../src/state/orderNotifications.js';
import { normalizeReservationPolicy } from './securityPolicy.js';
import { MAX_ITEM_QUANTITY } from '../src/data/orderLimits.js';
import { freeQuantity, promotionLabel } from '../src/data/promotions.js';
import { receivedError, settleCOD } from '../src/data/codSettlement.js';

const fail = (message, status = 422, code = 'validation_error') => {
  throw new CatalogError(message, status, code);
};
const keyOf = (groupId, variant) => `${groupId}:${sizeKey(variant)}`;
const isCOD = (order) => order.payment.groupId === 'cod';
const text = (value, min, max, label) => {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max)
    fail(`${label} tidak valid.`);
  return value.trim();
};
const copy = (value) => JSON.parse(JSON.stringify(value));
// "Status" stock mode (Pengaturan perusahaan): the store does not count stock. Each product size
// is either available, stored as this many units so orders never run it down, or marked empty
// (0). Reservations and history keep working unchanged underneath.
export const STATUS_STOCK_UNITS = 1_000_000_000;
export const stockModeOf = (profile) => (profile?.stockMode === 'status' ? 'status' : 'count');

export class WorkflowRepository {
  constructor(db, catalog, company, now = () => Date.now(), policy = {}, messages = null) {
    this.db = db;
    this.messages = messages;
    this.catalog = catalog;
    this.company = company;
    this.now = now;
    this.policy = normalizeReservationPolicy(policy);
    db.exec(`CREATE TABLE IF NOT EXISTS inventory (stock_key TEXT PRIMARY KEY, available INTEGER NOT NULL CHECK(available>=0), revision INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_key TEXT NOT NULL, request_hash TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE(user_id,request_key));
      CREATE TABLE IF NOT EXISTS inventory_events (id INTEGER PRIMARY KEY, stock_key TEXT NOT NULL, actor_id TEXT, order_id TEXT, action TEXT NOT NULL, delta INTEGER NOT NULL, available_after INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS orders_owner_date ON orders(user_id,created_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
      CREATE TABLE IF NOT EXISTS workflow_migrations(id INTEGER PRIMARY KEY CHECK(id=1), actor_id TEXT NOT NULL, created_at INTEGER NOT NULL);`);
    db.exec(
      'CREATE TABLE IF NOT EXISTS order_images (hash TEXT PRIMARY KEY, content_type TEXT NOT NULL, bytes BLOB NOT NULL); CREATE TABLE IF NOT EXISTS workflow_meta (id INTEGER PRIMARY KEY CHECK(id=1)); CREATE TABLE IF NOT EXISTS workflow_security_migrations (id INTEGER PRIMARY KEY CHECK(id=1), applied_at INTEGER NOT NULL)',
    );
    db.exec(
      'CREATE TABLE IF NOT EXISTS inventory_stats (stock_key TEXT PRIMARY KEY REFERENCES inventory(stock_key), sold_units INTEGER NOT NULL DEFAULT 0 CHECK(sold_units>=0), reserved_units INTEGER NOT NULL DEFAULT 0 CHECK(reserved_units>=0)); CREATE TABLE IF NOT EXISTS workflow_v30_migrations (id INTEGER PRIMARY KEY CHECK(id=1))',
    );
    // Money actually received for an order. Rows are only ever added: a mistake is fixed with a
    // correction row, so the history of who recorded what, and when, stays intact.
    db.exec(`CREATE TABLE IF NOT EXISTS order_payments (
        id INTEGER PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id),
        kind TEXT NOT NULL CHECK(kind IN ('cod_received','debt_payment','correction')),
        amount INTEGER NOT NULL CHECK(amount<>0),
        note TEXT,
        recorded_by TEXT NOT NULL,
        created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS order_payments_order ON order_payments(order_id,id);
      CREATE TRIGGER IF NOT EXISTS order_payments_no_update BEFORE UPDATE ON order_payments
        BEGIN SELECT RAISE(ABORT,'order_payments is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS order_payments_no_delete BEFORE DELETE ON order_payments
        BEGIN SELECT RAISE(ABORT,'order_payments is append-only'); END;`);
    this.transaction(() => {
      const first = !db.prepare('SELECT id FROM workflow_meta WHERE id=1').get();
      this.ensureInventory(first && company.snapshot().mode === 'demo' ? 120 : 0);
      if (first) db.prepare('INSERT INTO workflow_meta VALUES(1)').run();
      this.migrateCOD();
      this.migrateReservations();
      this.expireInside();
    });
  }
  transaction(callback, readOnly = false) {
    this.db.exec(readOnly ? 'BEGIN DEFERRED' : 'BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  catalogItems() {
    return this.catalog
      .snapshot()
      .edits.flatMap((draft) =>
        draft.variants.map((variant) => ({ draft, variant, key: keyOf(draft.groupId, variant) })),
      );
  }
  stockMode() {
    return stockModeOf(this.company?.snapshot().profile);
  }
  /**
   * Switch between counted stock and "available / empty" only. Switching to status makes every
   * size available (the store said it does not count stock); switching back to counting starts
   * every size at 0 so real counts are entered before anything is sold.
   */
  applyStockMode(mode, actor) {
    this.transaction(() => {
      this.ensureInventory();
      const rows = this.db.prepare('SELECT stock_key,available FROM inventory').all();
      for (const row of rows) {
        const next =
          mode === 'status'
            ? STATUS_STOCK_UNITS
            : row.available >= STATUS_STOCK_UNITS / 2
              ? 0
              : row.available;
        if (next === row.available) continue;
        this.db
          .prepare('UPDATE inventory SET available=?,revision=revision+1 WHERE stock_key=?')
          .run(next, row.stock_key);
        this.event(row.stock_key, next - row.available, 'stock_mode_' + mode, actor?.id || null);
      }
    });
  }
  ensureInventory(initial = 0) {
    if (this.stockMode() === 'status') initial = STATUS_STOCK_UNITS;
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO inventory(stock_key,available) VALUES(?,?)',
    );
    for (const entry of this.catalogItems()) insert.run(entry.key, initial);
    this.db.exec(
      'INSERT OR IGNORE INTO inventory_stats(stock_key) SELECT stock_key FROM inventory',
    );
  }
  event(key, delta, action, actor = null, order = null) {
    const row = this.db.prepare('SELECT available FROM inventory WHERE stock_key=?').get(key);
    this.db
      .prepare(
        'INSERT INTO inventory_events(stock_key,actor_id,order_id,action,delta,available_after,created_at) VALUES(?,?,?,?,?,?,?)',
      )
      .run(key, actor, order, action, delta, row.available, this.now());
  }
  recordPayment(orderId, kind, amount, actor, time, note = null) {
    this.db
      .prepare(
        'INSERT INTO order_payments(order_id,kind,amount,note,recorded_by,created_at) VALUES(?,?,?,?,?,?)',
      )
      .run(orderId, kind, amount, note, actor, time);
  }
  writeOrder(order) {
    this.db
      .prepare('UPDATE orders SET status=?,revision=?,data=? WHERE id=?')
      .run(order.status, order.revision, JSON.stringify(order), order.id);
  }
  release(order, action, actor) {
    if (order.inventoryReleased || order.inventoryReserved === false) return;
    const status = this.stockMode() === 'status';
    for (const row of order.inventory) {
      // In status mode a size the store marked empty stays empty when an order is cancelled.
      const back =
        status &&
        this.db.prepare('SELECT available FROM inventory WHERE stock_key=?').get(row.key)
          ?.available === 0
          ? 0
          : row.units;
      this.db
        .prepare('UPDATE inventory SET available=available+?,revision=revision+1 WHERE stock_key=?')
        .run(back, row.key);
      this.event(row.key, back, action, actor, order.id);
      if (!this.metricsRebuilding) this.adjustStats(row.key, -row.units, 0);
    }
    order.inventoryReleased = true;
    order.inventoryReserved = false;
  }
  migrateCOD() {
    if (this.db.prepare('SELECT id FROM workflow_security_migrations WHERE id=1').get()) return;
    const time = this.now();
    for (const row of this.db.prepare("SELECT data FROM orders WHERE status='processing'").all()) {
      let order = JSON.parse(row.data);
      if (
        !isCOD(order) ||
        order.codConfirmation ||
        order.payment.status === 'paid' ||
        order.shipping.shippedAt
      )
        continue;
      order.status = 'awaiting_confirmation';
      order.revision++;
      order.codConfirmation = {
        expiresAt: time + this.policy.codConfirmationWindowMs,
        legacyReview: true,
      };
      order = withNotificationEvent(order, 'codConfirmationRequired', time);
      this.writeOrder(order);
    }
    this.db.prepare('INSERT INTO workflow_security_migrations VALUES(1,?)').run(time);
  }
  expireInside() {
    for (const row of this.db
      .prepare(
        "SELECT data FROM orders WHERE status IN ('awaiting_payment','awaiting_confirmation','awaiting_review','awaiting_acceptance')",
      )
      .all()) {
      let order = JSON.parse(row.data);
      if (order.payment.status === 'proof_submitted') continue;
      const deadline =
        order.status === 'awaiting_acceptance'
          ? order.quote.expiresAt
          : order.status === 'awaiting_confirmation'
            ? order.codConfirmation?.expiresAt
            : order.status === 'awaiting_review'
              ? order.review?.expiresAt
              : order.payment.expiresAt;
      if (!Number.isSafeInteger(deadline) || deadline > this.now()) continue;
      const kind =
        order.status === 'awaiting_acceptance'
          ? 'quoteExpired'
          : order.status === 'awaiting_confirmation'
            ? 'codConfirmationExpired'
            : order.status === 'awaiting_review'
              ? 'orderReviewExpired'
              : 'paymentExpired';
      this.release(order, 'expire', null);
      order.status = 'expired';
      order.payment.status = 'expired';
      order.revision++;
      order = withNotificationEvent(order, kind, deadline);
      this.writeOrder(order);
      this.messages?.enqueue(order, kind, deadline);
    }
    this.paymentReminders?.();
  }
  checkReservations(user, allocations, names = new Map()) {
    const pending = this.db
      .prepare(
        "SELECT data FROM orders WHERE user_id=? AND status IN ('awaiting_payment','awaiting_confirmation','awaiting_review','awaiting_acceptance','processing','shipped')",
      )
      .all(user.id)
      .map((row) => JSON.parse(row.data))
      .filter(
        (order) =>
          [
            'awaiting_payment',
            'awaiting_confirmation',
            'awaiting_review',
            'awaiting_acceptance',
          ].includes(order.status) ||
          (order.codFixedTotal && order.inventoryReserved === true),
      );
    const held = new Map();
    for (const order of pending)
      for (const allocation of order.inventory)
        held.set(allocation.key, (held.get(allocation.key) || 0) + allocation.units);
    for (const [key, units] of allocations) held.set(key, (held.get(key) || 0) + units);
    const limit = (message) => fail(message, 409, 'reservation_limit');
    if (pending.length >= this.policy.maxOpenOrders)
      limit(
        `Anda masih memiliki ${pending.length} pesanan yang belum selesai, sudah mencapai batas ${this.policy.maxOpenOrders} pesanan. Tunggu pesanan sebelumnya selesai atau batalkan salah satunya.`,
      );
    // Held units include this account's unfinished orders, so name the product that overflows.
    for (const [key, units] of held)
      if (units > this.policy.maxUnitsPerStock)
        limit(
          `Jumlah ${names.get(key) || 'salah satu produk'} menjadi ${units} satuan isi, melebihi batas ${this.policy.maxUnitsPerStock} satuan per produk. Batas ini termasuk pesanan Anda yang belum selesai. Kurangi jumlahnya atau hubungi toko untuk pesanan besar.`,
        );
    const total = [...held.values()].reduce((sum, units) => sum + units, 0);
    if (total > this.policy.maxReservedUnits)
      limit(
        `Total barang menjadi ${total} satuan isi, melebihi batas ${this.policy.maxReservedUnits} satuan untuk semua pesanan yang belum selesai. Kurangi jumlahnya atau hubungi toko untuk pesanan besar.`,
      );
  }
  tick() {
    return this.transaction(() => this.expireInside());
  }
  stock({ publicRead = false } = {}) {
    return this.transaction(() => {
      const result = {},
        skuAvailability = {},
        groups = new Map();
      const rows = new Map(
        this.db
          .prepare(
            'SELECT inventory.stock_key,available,revision,sold_units,reserved_units FROM inventory LEFT JOIN inventory_stats USING(stock_key)',
          )
          .all()
          .map((row) => [row.stock_key, row]),
      );
      const profile = this.company.snapshot().profile;
      const status = stockModeOf(profile) === 'status';
      for (const entry of this.catalogItems()) {
        const row = rows.get(entry.key);
        if (!row) throw new Error('Missing inventory row');
        skuAvailability[entry.variant.id] =
          row.available >= packagingValues(entry.variant).unitsPerPackage;
        result[entry.key] = publicRead
          ? {
              revision: row.revision,
              ...(status || profile.showExactStock === false
                ? { inStock: row.available > 0 }
                : { available: row.available }),
            }
          : {
              ...(status ? { inStock: row.available > 0 } : { available: row.available }),
              revision: row.revision,
              soldUnits: row.sold_units || 0,
              reservedUnits: row.reserved_units || 0,
            };
        groups.set(entry.draft.groupId, 0);
      }
      if (publicRead) {
        const publishedSales = {};
        if (profile.showSoldCount === true) {
          for (const [stockKey, row] of rows) {
            const group = stockKey.slice(0, stockKey.indexOf(':'));
            if (groups.has(group)) groups.set(group, groups.get(group) + (row.sold_units || 0));
          }
          // A low count ("0" or "1+ terjual") reads as "nobody buys this"; publish from 10 up.
          for (const [group, units] of groups)
            if (units >= 10) publishedSales[group] = 10 ** Math.floor(Math.log10(units));
        }
        return {
          version: 1,
          stockMode: status ? 'status' : 'count',
          stock: result,
          skuAvailability,
          publishedSales,
        };
      }
      return {
        version: 1,
        stockMode: status ? 'status' : 'count',
        stock: result,
        ...(status ? { skuAvailability } : {}),
        canImportPreview:
          !status &&
          !this.db.prepare('SELECT id FROM workflow_migrations WHERE id=1').get() &&
          !this.db.prepare('SELECT id FROM orders LIMIT 1').get() &&
          !this.db.prepare('SELECT stock_key FROM inventory WHERE revision>0 LIMIT 1').get(),
      };
    }, true);
  }
  adjustStats(key, reserved, sold) {
    this.db
      .prepare(
        'UPDATE inventory_stats SET reserved_units=reserved_units+?,sold_units=sold_units+? WHERE stock_key=?',
      )
      .run(reserved, sold, key);
  }
  reserve(order, actor) {
    if (order.inventoryReserved) return;
    for (const row of order.inventory) {
      if (
        !this.db
          .prepare(
            'UPDATE inventory SET available=available-?,revision=revision+1 WHERE stock_key=? AND available>=?',
          )
          .run(row.units, row.key, row.units).changes
      )
        fail(
          this.stockMode() === 'status'
            ? 'Ada barang yang ditandai kosong. Ubah pesanan atau tandai barangnya tersedia.'
            : 'Stok tidak cukup untuk menyetujui pesanan. Periksa persediaan dan hubungi pelanggan.',
          409,
          'insufficient_stock',
        );
      this.event(row.key, -row.units, 'reserve', actor, order.id);
      this.adjustStats(row.key, row.units, 0);
    }
    order.inventoryReserved = true;
    order.inventoryReleased = false;
  }
  migrateReservations() {
    if (this.db.prepare('SELECT id FROM workflow_v30_migrations WHERE id=1').get()) return;
    this.metricsRebuilding = true;
    try {
      this.db.exec('UPDATE inventory_stats SET reserved_units=0,sold_units=0');
      for (const row of this.db.prepare('SELECT data FROM orders').all()) {
        const order = JSON.parse(row.data);
        order.inventoryReserved =
          order.inventoryReserved ??
          (!order.inventoryReleased &&
            ['awaiting_payment', 'awaiting_confirmation', 'processing', 'shipped'].includes(
              order.status,
            ));
        if (order.status === 'awaiting_confirmation' && order.inventoryReserved) {
          this.release(order, 'review_release', null);
          order.inventoryReleased = false;
        }
        if (order.status === 'completed')
          for (const allocation of order.inventory)
            this.adjustStats(allocation.key, 0, allocation.units);
        else if (order.inventoryReserved)
          for (const allocation of order.inventory)
            this.adjustStats(allocation.key, allocation.units, 0);
        order.revision++;
        this.writeOrder(order);
      }
      this.db.prepare('INSERT INTO workflow_v30_migrations VALUES(1)').run();
    } finally {
      this.metricsRebuilding = false;
    }
  }
  setStock(user, body) {
    if (user.role !== 'admin') fail('Hanya admin yang dapat mengubah stok.', 403, 'forbidden');
    const status = this.stockMode() === 'status';
    if (status !== (typeof body?.inStock === 'boolean'))
      fail(
        status
          ? 'Stok tidak dihitung. Tandai barang tersedia atau kosong.'
          : 'Stok dihitung. Isi jumlah stok.',
        409,
        'stock_mode_changed',
      );
    if (status) body = { ...body, available: body.inStock ? STATUS_STOCK_UNITS : 0 };
    if (
      typeof body?.key !== 'string' ||
      !Number.isSafeInteger(body.available) ||
      body.available < 0 ||
      body.available > 1_000_000_000 ||
      !Number.isSafeInteger(body.revision)
    )
      fail('Isi jumlah stok dan versi data yang valid.');
    this.transaction(() => {
      if (!accountIsActive(this.db, user.id))
        fail('Akun ini dinonaktifkan. Hubungi pemilik toko.', 403, 'account_disabled');
      this.ensureInventory();
      this.expireInside();
      if (!this.catalogItems().some((entry) => entry.key === body.key))
        fail('Ukuran produk tidak ditemukan.', 404, 'not_found');
      const before = this.db
        .prepare('SELECT available,revision FROM inventory WHERE stock_key=?')
        .get(body.key);
      if (before.revision !== body.revision)
        fail(
          'Stok berubah sejak form dibuka. Muat data terbaru dan periksa jumlahnya kembali.',
          409,
          'revision_conflict',
        );
      this.db
        .prepare('UPDATE inventory SET available=?,revision=revision+1 WHERE stock_key=?')
        .run(body.available, body.key);
      this.event(body.key, body.available - before.available, 'adjust', user.id);
    });
    return this.stock();
  }
  importStock(user, body) {
    if (user.role !== 'admin') fail('Akses admin diperlukan.', 403, 'forbidden');
    if (this.stockMode() === 'status')
      fail('Stok tidak dihitung, jadi tidak ada stok untuk diimpor.', 409, 'stock_mode_changed');
    if (!Array.isArray(body?.rows) || !body.rows.length || body.rows.length > 5000)
      fail('Daftar stok impor tidak valid.');
    this.transaction(() => {
      if (!accountIsActive(this.db, user.id))
        fail('Akun ini dinonaktifkan. Hubungi pemilik toko.', 403, 'account_disabled');
      this.ensureInventory();
      if (
        this.db.prepare('SELECT id FROM workflow_migrations WHERE id=1').get() ||
        this.db.prepare('SELECT id FROM orders LIMIT 1').get() ||
        this.db.prepare('SELECT stock_key FROM inventory WHERE revision>0 LIMIT 1').get()
      )
        fail(
          'Impor awal sudah ditutup karena stok atau pesanan server telah digunakan.',
          409,
          'import_closed',
        );
      const keys = new Set(this.catalogItems().map((entry) => entry.key));
      const seen = new Set();
      for (const row of body.rows) {
        if (
          !keys.has(row?.key) ||
          seen.has(row.key) ||
          !Number.isSafeInteger(row.available) ||
          row.available < 0 ||
          row.available > 1_000_000_000 ||
          row.revision !== 0
        )
          fail('Periksa ukuran produk dan angka stok impor.');
        seen.add(row.key);
        const previous = this.db
          .prepare('SELECT available FROM inventory WHERE stock_key=?')
          .get(row.key).available;
        this.db
          .prepare('UPDATE inventory SET available=?,revision=revision+1 WHERE stock_key=?')
          .run(row.available, row.key);
        this.event(row.key, row.available - previous, 'preview_import', user.id);
      }
      this.db.prepare('INSERT INTO workflow_migrations VALUES(1,?,?)').run(user.id, this.now());
    });
    return this.stock();
  }
  publicOrder(order, viewer = null) {
    const value = copy(order);
    if (!value.requestKey)
      value.requestKey = this.db
        .prepare('SELECT request_key FROM orders WHERE id=?')
        .get(order.id)?.request_key;
    if (value.commerceVersion === 31 && this.messages) {
      const recipient = value.b2b ? viewer?.id : value.userId;
      value.emailUpdates = recipient
        ? this.db
            .prepare(
              'SELECT kind,status,created_at AS createdAt,sent_at AS sentAt FROM order_mail WHERE order_id=? AND recipient_id=? AND admin=0 ORDER BY created_at DESC LIMIT 12',
            )
            .all(value.id, recipient)
        : [];
    }
    value.items.forEach((item, index) => {
      if (item.details.image)
        item.details.image = `/api/orders/${encodeURIComponent(order.id)}/images/${index}`;
    });
    return value;
  }
  owned(user, id) {
    const row = this.db.prepare('SELECT user_id,data FROM orders WHERE id=?').get(id);
    const value = row && JSON.parse(row.data);
    if (
      !row ||
      (user.role !== 'admin' &&
        (value.b2b ? !this.b2bCanRead?.(user, value.b2b.storeId) : row.user_id !== user.id))
    )
      fail('Pesanan tidak ditemukan pada akun Anda.', 404, 'not_found');
    return value;
  }
  get(user, id) {
    this.tick();
    return this.publicOrder(this.owned(user, id), user);
  }
  image(user, id, index) {
    const order = this.owned(user, id);
    const image = order.items[index]?.details.image;
    if (!image) fail('Foto pesanan tidak ditemukan.', 404, 'not_found');
    if (/^[a-f\d]{64}$/.test(image)) {
      const asset = this.db
        .prepare('SELECT content_type,bytes FROM order_images WHERE hash=?')
        .get(image);
      if (!asset) fail('Foto pesanan tidak tersedia.', 404, 'not_found');
      return { contentType: asset.content_type, bytes: Buffer.from(asset.bytes) };
    }
    const match = image.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!match) fail('Foto pesanan tidak tersedia.', 404, 'not_found');
    return { contentType: match[1], bytes: Buffer.from(match[2], 'base64') };
  }
  saveImage(image) {
    if (!image) return '';
    // A catalog photo: copy it so the order keeps its photo even if the catalog changes.
    const stored = /^\/api\/catalog\/photos\/([a-f0-9]{64})\.(?:jpg|png|webp)$/.exec(image);
    if (stored) {
      const asset = this.db
        .prepare('SELECT content_type,bytes FROM catalog_photos WHERE hash=?')
        .get(stored[1]);
      if (!asset) return '';
      this.db
        .prepare('INSERT OR IGNORE INTO order_images VALUES(?,?,?)')
        .run(stored[1], asset.content_type, asset.bytes);
      return stored[1];
    }
    const match = image.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!match) return '';
    const bytes = Buffer.from(match[2], 'base64');
    const hash = createHash('sha256').update(bytes).digest('hex');
    this.db.prepare('INSERT OR IGNORE INTO order_images VALUES(?,?,?)').run(hash, match[1], bytes);
    return hash;
  }
  list(user, { admin = false, before = '', q = '', status = 'all' } = {}) {
    if (admin && user.role !== 'admin') fail('Akses admin diperlukan.', 403, 'forbidden');
    if (
      typeof q !== 'string' ||
      q.length > 200 ||
      typeof before !== 'string' ||
      before.length > 100
    )
      fail('Pencarian atau batas halaman tidak valid.');
    const active = [
      'awaiting_payment',
      'awaiting_confirmation',
      'awaiting_review',
      'awaiting_acceptance',
      'processing',
      'shipped',
    ];
    if (!['all', 'active', ...active, 'completed', 'cancelled', 'expired'].includes(status))
      fail('Status pesanan tidak valid.');
    this.tick();
    const where = [];
    const params = [];
    if (!admin) {
      const scope = this.b2bOrderScope?.(user);
      where.push(scope?.sql || 'user_id=?');
      params.push(...(scope?.params || [user.id]));
    }
    if (status !== 'all') {
      const statuses = status === 'active' ? active : [status];
      where.push('status IN (' + statuses.map(() => '?').join(',') + ')');
      params.push(...statuses);
    }
    if (q.trim()) {
      // Search only the displayed identity fields; SQL wildcard characters remain literal.
      where.push(`instr(lower(id||' '||json_extract(data,'$.recipient')||' '||COALESCE(json_extract(data,'$.b2b.storeCode'),'')||' '||
        COALESCE((SELECT group_concat(json_extract(value,'$.name')||' '||json_extract(value,'$.id'),' ')
          FROM json_each(orders.data,'$.items')),'')),?)>0`);
      params.push(q.trim().toLowerCase());
    }
    const total = this.db
      .prepare(
        'SELECT COUNT(*) AS n FROM orders' + (where.length ? ' WHERE ' + where.join(' AND ') : ''),
      )
      .get(...params).n;
    if (before) {
      const cursor = this.db
        .prepare('SELECT created_at,id,user_id FROM orders WHERE id=?')
        .get(before);
      if (!cursor || (!admin && !this.owned(user, before)))
        fail('Batas halaman tidak ditemukan pada akun Anda.', 404, 'not_found');
      where.push('(created_at<? OR (created_at=? AND id<?))');
      params.push(cursor.created_at, cursor.created_at, cursor.id);
    }
    const rows = this.db
      .prepare(
        `SELECT data FROM orders${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC,id DESC LIMIT 51`,
      )
      .all(...params);
    return {
      version: 1,
      orders: rows.slice(0, 50).map((row) => this.publicOrder(JSON.parse(row.data), user)),
      nextCursor: rows.length > 50 ? JSON.parse(rows[49].data).id : null,
      total,
    };
  }
  /**
   * "Beli X gratis Y": adds `freeQuantity` and `promotion` to each paid line that earns free
   * units, and reserves those units too. Free units are limited by the stock left after the
   * paid units ("selama stok tersedia"). When the cart said how many it expected free and the
   * answer differs (the promotion ended, or stock ran out), the order stops so the buyer sees
   * it before paying. Prices and totals do not change: free units cost Rp 0.
   */
  applyPromotions(items, allocations, requested = []) {
    const running = this.promotions?.running() || [];
    const keys = new Map(
      this.catalogItems().map((entry) => [
        entry.variant.id,
        { key: entry.key, variant: entry.variant },
      ]),
    );
    for (const item of items) {
      const promotion = running.find((entry) => entry.variantId === item.id);
      const found = keys.get(item.id);
      let free = found ? freeQuantity(promotion, item.quantity) : 0;
      if (free) {
        const units = packagingValues(found.variant).unitsPerPackage;
        const available =
          this.db.prepare('SELECT available FROM inventory WHERE stock_key=?').get(found.key)
            ?.available || 0;
        const left = available - (allocations.get(found.key) || 0);
        free = Math.max(0, Math.min(free, Math.floor(left / units)));
        if (free) allocations.set(found.key, (allocations.get(found.key) || 0) + free * units);
      }
      const expected = requested.find((row) => row.id === item.id)?.expectedFree;
      if (expected !== undefined && expected !== free)
        fail(
          free > expected
            ? 'Ada barang gratis promo baru untuk pesanan ini. Periksa keranjang lalu pesan lagi.'
            : 'Promo atau stok barang gratis berubah. Periksa keranjang lalu pesan lagi.',
          409,
          'promotion_changed',
        );
      if (free) {
        item.freeQuantity = free;
        item.promotion = {
          id: promotion.id,
          label: promotionLabel(promotion),
          buy: promotion.buy,
          free: promotion.free,
          maxFree: promotion.maxFree,
        };
      }
    }
    return items;
  }
  snapshotItems(requested) {
    const catalog = this.catalogItems();
    const allocations = new Map();
    const names = new Map();
    const items = requested.map((entry) => {
      const found = catalog.find(({ variant }) => variant.id === entry.id);
      if (!found)
        fail(
          'Barang pada keranjang sudah tidak tersedia. Periksa katalog kembali.',
          409,
          'catalog_changed',
        );
      const { draft, variant, key } = found;
      const price = Number(variant.price);
      if (price !== entry.expectedPrice)
        fail(
          'Harga produk berubah. Periksa keranjang dan gunakan harga terbaru.',
          409,
          'price_changed',
        );
      const pack = packagingValues(variant);
      const sizeLabel = `${Number(variant.sizeValue)}${variant.sizeUnit}`;
      allocations.set(key, (allocations.get(key) || 0) + entry.quantity * pack.unitsPerPackage);
      names.set(key, `${draft.baseName} ${sizeLabel}`);
      const photos = variant.gallery ?? draft.gallery ?? [];
      const image = photos[0]?.src || (variant.gallery ? '' : draft.image) || '';
      return {
        id: variant.id,
        name: `${draft.baseName} ${sizeLabel}${pack.packagingType === 'satuan' ? '' : ' · ' + packagingLabel(variant)}`,
        price,
        quantity: entry.quantity,
        ...(Number(variant.oldPrice) > price ? { oldPrice: Number(variant.oldPrice) } : {}),
        details: {
          name: draft.baseName,
          brand: draft.brand,
          sizeLabel,
          packaging: { ...pack, sizeLabel },
          image: this.saveImage(image),
          imageAlt: photos[0]?.alt || draft.imageAlt || draft.baseName,
          icon: '📦',
          color: draft.color,
        },
      };
    });
    return { items, allocations, names };
  }
  create(user, body, ip = user.id) {
    const requestKey = text(body?.requestKey, 36, 36, 'Nomor permintaan');
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestKey))
      fail('Nomor permintaan tidak valid.');
    const recipient = text(body.recipient, 2, 100, 'Nama penerima');
    // Commerce resolves Belitung addresses; without it (tests, preview) the line is free text.
    const area = this.resolveAddress?.(user, body) ?? {
      address: text(body.address, 10, 500, 'Alamat'),
    };
    const address = area.address;
    const note = text(body.note ?? '', 0, 300, 'Catatan');
    const payment = paymentMethod(body.paymentId);
    const shipping = shippingOptions.find((entry) => entry.id === body.shippingId);
    if (!payment || !shipping) fail('Pilih metode pembayaran dan pengiriman yang tersedia.');
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100)
      fail('Isi keranjang tidak valid.');
    const seen = new Set();
    const requested = body.items
      .map((row) => {
        if (
          !row ||
          typeof row.id !== 'string' ||
          seen.has(row.id.toLowerCase()) ||
          !Number.isSafeInteger(row.quantity) ||
          row.quantity < 1 ||
          row.quantity > MAX_ITEM_QUANTITY ||
          !Number.isSafeInteger(row.expectedPrice) ||
          row.expectedPrice <= 0 ||
          (row.expectedFree !== undefined &&
            (!Number.isSafeInteger(row.expectedFree) || row.expectedFree < 0))
        )
          fail('SKU, harga, atau jumlah barang tidak valid.');
        seen.add(row.id.toLowerCase());
        return {
          id: row.id,
          quantity: row.quantity,
          expectedPrice: row.expectedPrice,
          ...(row.expectedFree !== undefined ? { expectedFree: row.expectedFree } : {}),
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
    const whatsapp = {
      optedIn: body.whatsappOptIn === true,
      number: body.whatsappOptIn === true ? normalizeWhatsApp(body.whatsappNumber) : '',
      simulation: true,
    };
    if (whatsapp.optedIn && !whatsapp.number) fail('Nomor WhatsApp tidak valid.');
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          recipient,
          address,
          note,
          paymentId: payment.id,
          shippingId: shipping.id,
          requested,
          whatsapp,
        }),
      )
      .digest('hex');
    return this.transaction(() => {
      if (!accountIsActive(this.db, user.id))
        fail('Akun ini dinonaktifkan. Hubungi pemilik toko.', 403, 'account_disabled');
      this.ensureInventory();
      this.expireInside();
      const previous = this.db
        .prepare('SELECT request_hash,data FROM orders WHERE user_id=? AND request_key=?')
        .get(user.id, requestKey);
      if (previous) {
        if (previous.request_hash !== requestHash)
          fail('Nomor permintaan sudah digunakan untuk isian berbeda.', 409, 'request_conflict');
        return this.publicOrder(JSON.parse(previous.data));
      }
      this.validateCheckout?.(user, body, payment);
      this.checkCheckoutSource?.(user, ip);
      const { items, allocations, names } = this.snapshotItems(requested);
      this.applyPromotions(items, allocations, requested);
      this.checkReservations(user, allocations, names);
      const id = 'BAM-' + randomUUID().toUpperCase();
      const time = this.now();
      for (const [key, units] of allocations)
        if (
          (this.db.prepare('SELECT available FROM inventory WHERE stock_key=?').get(key)
            ?.available || 0) < units
        )
          fail(
            'Jumlah yang diminta melebihi persediaan saat ini. Kurangi jumlah atau hubungi toko.',
            409,
            'insufficient_stock',
          );
      const subtotal = items.reduce((sum, entry) => sum + entry.price * entry.quantity, 0);
      let order = {
        id,
        requestKey,
        userId: user.id,
        createdAt: time,
        recipient,
        address,
        ...(area.villageCode ? { villageCode: area.villageCode } : {}),
        note,
        items,
        subtotal,
        total: subtotal + shipping.cost,
        revision: 0,
        storage: 'server',
        simulation: false,
        shipping: { id: shipping.id, label: shipping.label, cost: shipping.cost, simulation: true },
        payment: {
          ...payment,
          status: payment.groupId === 'cod' ? 'pay_on_delivery' : 'pending',
          simulation: true,
          ...(payment.groupId !== 'cod' ? { status: 'pending_review' } : {}),
        },
        status: payment.groupId === 'cod' ? 'awaiting_confirmation' : 'awaiting_review',
        ...(payment.groupId !== 'cod'
          ? { review: { expiresAt: time + this.policy.codConfirmationWindowMs } }
          : {}),
        ...(payment.groupId === 'cod'
          ? { codConfirmation: { expiresAt: time + this.policy.codConfirmationWindowMs } }
          : {}),
        whatsapp,
        inventory: [...allocations].map(([key, units]) => ({ key, units })),
        inventoryReleased: false,
        inventoryReserved: false,
      };
      order = this.prepareOrder ? this.prepareOrder(order) : order;
      const delivery = this.deliverySnapshot?.(user);
      if (delivery) order.shipping = { ...order.shipping, ...delivery };
      if (order.codFixedTotal) this.reserve(order, user.id);
      order = withNotificationEvent(order, 'orderCreated', time);
      this.db
        .prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?)')
        .run(
          id,
          user.id,
          requestKey,
          requestHash,
          time,
          order.status,
          order.revision,
          JSON.stringify(order),
        );
      this.messages?.enqueue(order, 'orderCreated', time);
      return this.publicOrder(order);
    });
  }
  update(user, id, body) {
    return this.transaction(() => {
      if (!accountIsActive(this.db, user.id))
        fail('Akun ini dinonaktifkan. Hubungi pemilik toko.', 403, 'account_disabled');
      this.expireInside();
      let order = this.owned(user, id);
      const action = body?.action;
      if (order.b2b && user.role !== 'admin' && action !== 'submit_proof')
        fail(
          'Pesanan toko yang sudah difinalisasi hanya dapat diubah Admin. Hubungi BAM untuk perubahan.',
          403,
          'admin_required',
        );
      if (!Number.isSafeInteger(body?.revision) || body.revision !== order.revision)
        fail('Pesanan berubah. Muat data terbaru sebelum melanjutkan.', 409, 'revision_conflict');
      const time = this.now();
      const special = this.updateCommerce?.(user, order, body, time);
      if (special) {
        order = special.order;
        order.revision++;
        order = withNotificationEvent(order, special.kind, time);
        this.writeOrder(order);
        this.messages?.enqueue(order, special.kind, time);
        return this.publicOrder(order);
      }
      let kind;
      if (action === 'cancel') {
        if (
          ['cancelled', 'expired', 'shipped', 'completed'].includes(order.status) ||
          ['paid', 'proof_submitted'].includes(order.payment.status)
        )
          fail('Pesanan ini tidak dapat dibatalkan.', 409, 'invalid_status');
        order.cancellationReason = text(
          body.reason || 'Berubah pikiran',
          2,
          200,
          'Alasan pembatalan',
        );
        this.release(order, 'cancel', user.id);
        order.status = 'cancelled';
        order.cancelledAt = time;
        order.payment.status = 'cancelled';
        kind = 'orderCancelled';
      } else {
        if (user.role !== 'admin')
          fail('Hanya admin yang dapat mencatat pembayaran dan pengiriman.', 403, 'forbidden');
        if (action === 'confirm_cod') {
          if (
            !isCOD(order) ||
            order.status !== 'awaiting_confirmation' ||
            order.codConfirmation?.expiresAt <= time
          )
            fail('Pesanan COD tidak lagi menunggu konfirmasi.', 409, 'invalid_status');
          this.reserve(order, user.id);
          order.codConfirmation = {
            ...order.codConfirmation,
            confirmedAt: time,
            confirmedBy: user.id,
          };
          order.status = 'processing';
          kind = 'codConfirmed';
        } else if (action === 'approve_payment') {
          if (isCOD(order) || order.status !== 'awaiting_review')
            fail('Pesanan tidak lagi menunggu pemeriksaan toko.', 409, 'invalid_status');
          this.reserve(order, user.id);
          order.status = 'awaiting_payment';
          order.payment.status = 'pending';
          order.payment.expiresAt = time + this.policy.paymentHoldWindowMs;
          order.review = { ...order.review, approvedAt: time, approvedBy: user.id };
          kind = 'orderApproved';
        } else if (action === 'paid') {
          if (
            isCOD(order) ||
            (order.b2b
              ? order.status !== 'processing' || order.payment.status !== 'proof_submitted'
              : order.status !== 'awaiting_payment')
          )
            fail('Transfer belum memiliki bukti yang menunggu verifikasi.', 409, 'invalid_status');
          order.payment.reference = text(body.reference, 3, 100, 'Referensi pembayaran manual');
          order.payment.status = 'paid';
          if (order.payment.proof)
            order.payment.proof = {
              ...order.payment.proof,
              status: 'accepted',
              reviewedAt: time,
              reviewedBy: user.id,
            };
          order.payment.paidAt = time;
          order.payment.recordedBy = user.id;
          order.payment.simulation = false;
          order.status = 'processing';
          kind = 'paymentReceived';
        } else if (action === 'ship') {
          if (order.status !== 'processing' || (!isCOD(order) && order.payment.status !== 'paid'))
            fail('Pesanan belum siap dikirim.', 409, 'invalid_status');
          if ('driverName' in body) {
            if (!driverNames(this.company.snapshot().profile).includes(body.driverName))
              fail('Pilih sopir dari daftar.', 422, 'driver_required');
            order.shipping.driverName = body.driverName;
          } else {
            // Orders handed to an outside courier keep the original receipt record.
            order.shipping.courier = text(body.courier, 2, 100, 'Kurir');
            order.shipping.trackingNumber = text(body.trackingNumber, 2, 100, 'Nomor resi');
          }
          order.shipping.shippedAt = time;
          order.shipping.recordedBy = user.id;
          order.status = 'shipped';
          kind = 'orderShipped';
        } else if (action === 'complete') {
          if (order.status !== 'shipped')
            fail('Pesanan harus dikirim terlebih dahulu.', 409, 'invalid_status');
          for (const row of order.inventory) this.adjustStats(row.key, -row.units, row.units);
          order.inventoryReserved = false;
          // COD is not assumed paid: Admin records the cash the driver received. Anything short
          // of the total stays owed by the store, due after the store's credit period.
          let settlement = null;
          let note = null;
          if (isCOD(order)) {
            const problem = receivedError(order.total, body.received);
            if (problem) fail(problem, 422, 'received_invalid');
            note = body.note ? text(body.note, 2, 200, 'Catatan') : null;
            settlement = settleCOD(order.total, body.received, time, this.creditDaysFor?.(order));
          }
          order.status = 'completed';
          order.shipping.deliveredAt = time;
          if (settlement) {
            order.payment.status = settlement.status;
            order.payment.received = settlement.received;
            order.payment.recordedBy = user.id;
            order.payment.simulation = false;
            if (settlement.status === 'paid') order.payment.paidAt = time;
            else {
              order.payment.balance = settlement.balance;
              order.payment.creditDays = settlement.creditDays;
              order.payment.dueAt = settlement.dueAt;
              if (note) order.payment.creditNote = note;
            }
            if (settlement.received > 0)
              this.recordPayment(
                order.id,
                'cod_received',
                settlement.received,
                user.id,
                time,
                note,
              );
          }
          kind = 'orderCompleted';
        } else fail('Tindakan tidak tersedia.');
      }
      order.revision++;
      if (kind) order = withNotificationEvent(order, kind, time);
      this.writeOrder(order);
      if (kind) this.messages?.enqueue(order, kind, time);
      return this.publicOrder(order);
    });
  }
}
