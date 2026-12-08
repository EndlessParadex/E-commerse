import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { seedPcUji } from './seed-pc-uji.mjs';
import { sharedRequest } from '../server/sharedCartFixture.js';

test('PC test seed: 50 login-ready accounts, random products, stores per Sales, never overwrites', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bam-pc-uji-'));
  const dbPath = join(dir, 'uji.sqlite');
  const password = 'OnlyForFixture!2026';
  try {
    const seeded = await seedPcUji({
      dbPath,
      password,
      now: new Date('2026-12-03T09:00:00+07:00'),
    });
    const count = (prefix) => seeded.accounts.filter((item) => item.key.startsWith(prefix)).length;
    assert.equal(seeded.accounts.length, 50);
    assert.deepEqual(['owner', 'admin', 'sales', 'toko', 'pribadi'].map(count), [1, 2, 5, 30, 12]);
    assert.equal(seeded.products, 60);
    assert.ok(seeded.soldOut > 0, 'some items are sold out on purpose');
    assert.equal(seeded.stores, 30);
    assert.equal(seeded.unscheduled, 3);
    await assert.rejects(() => seedPcUji({ dbPath, password }), /sudah ada/);
    await assert.rejects(
      () => seedPcUji({ dbPath: join(process.cwd(), 'data', 'bam.sqlite'), password }),
      /utama/,
      'the real BAM database is refused',
    );

    const app = createApp({ dbPath });
    try {
      const { db, b2bStores } = app;
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 50);
      // Every account logs in, by email and (a sample) by phone number.
      for (const account of seeded.accounts) {
        const login = await sharedRequest(app, 'POST', '/api/auth/login', null, {
          identifier: account.email,
          password,
        });
        assert.equal(login.status, 200, account.email);
      }
      for (const account of seeded.accounts.slice(0, 5)) {
        const login = await sharedRequest(app, 'POST', '/api/auth/login', null, {
          identifier: account.phone,
          password,
        });
        assert.equal(login.status, 200, account.phone);
      }
      // Each Sales has six stores; each store buyer owns exactly one store.
      for (let n = 1; n <= 5; n++) {
        const sales = db
          .prepare('SELECT id,role FROM users WHERE email=?')
          .get(`sales${n}.uji@bam.test`);
        assert.equal(b2bStores.list(sales).length, 6, 'sales' + n);
      }
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM b2b_store_owners').get().n, 30);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM b2b_delivery_schedules').get().n, 27);
    } finally {
      app.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PC test seed: random prices are always valid, whatever the random seed', async () => {
  // Seeds 1, 5 and 8 used to produce a struck-through price equal to the price, which the
  // catalog refuses ("Harga produk tidak valid.").
  for (const seed of [1, 5, 8]) {
    const dir = mkdtempSync(join(tmpdir(), 'bam-pc-uji-seed-'));
    try {
      const made = await seedPcUji({ dbPath: join(dir, 'uji.sqlite'), seed });
      assert.equal(made.products, 60, 'seed ' + seed);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
