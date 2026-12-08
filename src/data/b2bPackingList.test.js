import test from 'node:test';
import assert from 'node:assert/strict';
import { b2bPackingList } from './b2bPackingList.js';
import { stockBreakdown } from './stockPresentation.js';
import { stockEditorFactors, stockEditorCounts, previewStockEditor } from './stockEditorModel.js';
const item = (type, units, quantity = 2) => ({
  id: type,
  name: 'Nama lama',
  price: 987654321,
  quantity,
  details: {
    name: 'Barang snapshot',
    brand: 'Merek',
    sizeLabel: '100g',
    packaging: { packagingType: type, unitsPerPackage: units, sizeLabel: '100g' },
  },
});
test('store goods document prints snapshots, quantities, sender and receiver, but never money', () => {
  const order = {
    id: 'BAM-ABCDEF12-0000-0000-0000-000000000000',
    b2b: {
      storeName: 'Toko contoh',
      storeCode: 'TKB-000001',
      date: '2026-12-08',
      sales: [{ name: 'Sales snapshot' }],
    },
    address: 'Alamat toko',
    total: 999888777,
    payment: { groupId: 'cod' },
    seller: { phone: '081234567890' },
    items: [
      item('satuan', 1),
      item('pack', 6),
      item('box', 24),
      item('dus', 120),
      item('renceng', 12),
    ],
  };
  const printed = b2bPackingList(order);
  assert.equal(printed.storeName, 'Toko contoh');
  assert.deepEqual(printed.totals, { satuan: 2, pack: 2, box: 2, dus: 2, renceng: 2 });
  assert.equal(printed.rows[2].contents, '1 box = 24 satuan');
  assert.equal(printed.productCount, 1);
  assert.doesNotMatch(JSON.stringify(printed), /987654321|999888777|payment|price|discount|Rp/);
  // Where the goods go and who sends them travel with the goods.
  assert.equal(printed.orderNumber, 'BAM-ABCDEF12');
  assert.equal(printed.address, 'Alamat toko');
  assert.equal(printed.storeCode, 'TKB-000001');
  assert.equal(printed.plannedDate, '2026-12-08');
  assert.equal(printed.seller.phone, '081234567890');
  assert.deepEqual(
    printed.rows.map((row) => [row.brand, row.packaging, row.quantity, row.totalUnits]),
    [
      ['Merek', 'Satuan', 2, 2],
      ['Merek', 'Pack', 2, 12],
      ['Merek', 'Box', 2, 48],
      ['Merek', 'Dus', 2, 240],
      ['Merek', 'Renceng', 2, 24],
    ],
  );
  assert.equal(printed.totalUnits, 326);
  assert.throws(
    () => b2bPackingList({ ...order, items: [{ id: 'legacy', name: 'Old', quantity: 1 }] }),
    /Snapshot kemasan/,
  );
  assert.throws(() => b2bPackingList({ ...order, b2b: null }), /difinalisasi/);
});
test('Box and Renceng share unit inventory without double counting or guessed factors', () => {
  const variants = [
    item('satuan', 1),
    item('pack', 6),
    item('box', 24),
    item('dus', 120),
    item('renceng', 12),
  ].map((row) => row.details.packaging);
  const factors = stockEditorFactors(variants);
  assert.equal(factors.box, 24);
  assert.equal(factors.renceng, 12);
  for (const available of [0, 1, 119, 157, 1000000000]) {
    const counts = stockEditorCounts(available, variants);
    assert.equal(
      previewStockEditor({ mode: 'replace', counts, factors, available }).finalStock,
      available,
    );
    assert.equal(
      stockBreakdown(available, variants).items.reduce(
        (sum, row) => sum + row.quantity * row.unitsPerPackage,
        0,
      ),
      available,
    );
  }
});
test('packing list picks free promotion units together with the paid ones', () => {
  const order = {
    b2b: { storeName: 'Toko contoh', sales: [] },
    items: [
      {
        ...item('dus', 120, 4),
        freeQuantity: 2,
        promotion: { id: 'p', label: 'Beli 2 gratis 1', buy: 2, free: 1, maxFree: 0 },
      },
      item('pack', 6, 3),
    ],
  };
  const printed = b2bPackingList(order);
  assert.equal(printed.totals.dus, 6, '4 paid + 2 free');
  assert.equal(printed.totals.pack, 3);
  assert.deepEqual(printed.rows[0].quantities, { dus: 6 });
  assert.equal(printed.rows[0].free, 2);
  assert.equal(printed.rows[0].totalUnits, 720);
  assert.equal(printed.rows[0].contents, '1 dus = 120 satuan · termasuk 2 gratis promo');
});
