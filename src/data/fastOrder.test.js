import test from 'node:test';
import assert from 'node:assert/strict';
import { fastOrderGroups, fastOrderPackaging, fastOrderTotals } from './fastOrder.js';

const product = (id, packagingType, unitsPerPackage = 1) => ({
  id,
  groupId: 'balado',
  baseName: 'Keripik Balado',
  sizeLabel: '180g',
  price: unitsPerPackage * 1000,
  packagingType,
  unitsPerPackage,
});

test('fast order groups only matching sizes and retains distinct package SKUs', () => {
  const rows = [
    product('snack-pcs', 'satuan'),
    product('snack-dus', 'dus', 12),
    product('snack-pack', 'pack', 6),
    { ...product('snack-62g', 'satuan'), sizeLabel: '62g' },
  ];
  const groups = fastOrderGroups(rows, [{ id: 'snack-dus', quantity: 2 }]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].size, '180g');
  assert.equal(groups[0].inCart, true);
  assert.deepEqual(
    groups[0].variants.map((v) => v.id),
    ['snack-dus', 'snack-pack', 'snack-pcs'],
  );
  assert.equal(fastOrderGroups(rows, [], 'snack-dus')[0].variants.length, 1);
  assert.equal(fastOrderGroups(rows, [], 'tidak-ada').length, 0);
  assert.deepEqual(fastOrderPackaging(rows[1]), { label: 'Dus', units: 12 });
  assert.deepEqual(fastOrderPackaging(rows[0]), { label: 'Satuan', units: 1 });
});

test('order cepat exposes subsequent groups without silently losing results', () => {
  const many = Array.from({ length: 57 }, (_, index) => ({
    ...product('sku-' + index, 'satuan'),
    groupId: 'group-' + index,
    baseName: 'Produk ' + String(index).padStart(2, '0'),
  }));
  assert.equal(fastOrderGroups(many).length, 40);
  assert.equal(fastOrderGroups(many, [], '', Infinity).length, 57);
  assert.equal(fastOrderGroups(many, [], 'sku-56', Infinity).length, 1);
});

test('fast order totals only count the authoritative cart snapshot', () => {
  assert.deepEqual(fastOrderTotals(null), { sku: 0, packages: 0, amount: 0 });
  assert.deepEqual(
    fastOrderTotals({
      items: [
        { id: 'a', quantity: 2, price: 12000 },
        { id: 'b', quantity: 5, price: 3000 },
      ],
    }),
    { sku: 2, packages: 7, amount: 39000 },
  );
});

test('Order Cepat filter: PT pemasok first, then only that PT’s brands', async () => {
  const { fastOrderFilter } = await import('./fastOrder.js');
  const catalog = [
    { id: 'a1', brandId: 'emas' },
    { id: 'a2', brandId: 'emas' },
    { id: 'b1', brandId: 'nusa' },
    { id: 'c1', brandId: 'ibu' },
    { id: 'x1', brandId: 'lepas' },
  ];
  const brands = [
    { id: 'emas', name: 'Kacang Emas', supplierIds: ['sr'] },
    { id: 'nusa', name: 'Rasa Nusa', supplierIds: ['sr'] },
    { id: 'ibu', name: 'Dapur Ibu', supplierIds: ['bp'] },
    { id: 'lepas', name: 'Tanpa PT', supplierIds: [] },
  ];
  const suppliers = [
    { id: 'sr', name: 'PT Sumber Rasa' },
    { id: 'bp', name: 'PT Bumbu Prima' },
    { id: 'kosong', name: 'PT Kosong' },
  ];
  const all = fastOrderFilter(catalog, brands, suppliers);
  assert.equal(all.catalog.length, 5, 'no choice keeps every product');
  assert.deepEqual(
    all.suppliers.map((s) => [s.name, s.count]),
    [
      ['PT Bumbu Prima', 1],
      ['PT Sumber Rasa', 3],
    ],
    'PTs without products are left out',
  );
  assert.deepEqual(all.brands, [], 'brands wait for a PT');

  const sr = fastOrderFilter(catalog, brands, suppliers, { supplierId: 'sr' });
  assert.deepEqual(
    sr.catalog.map((p) => p.id),
    ['a1', 'a2', 'b1'],
  );
  assert.deepEqual(
    sr.brands.map((b) => [b.name, b.count]),
    [
      ['Kacang Emas', 2],
      ['Rasa Nusa', 1],
    ],
  );

  const emas = fastOrderFilter(catalog, brands, suppliers, { supplierId: 'sr', brandId: 'emas' });
  assert.deepEqual(
    emas.catalog.map((p) => p.id),
    ['a1', 'a2'],
  );
  const stale = fastOrderFilter(catalog, brands, suppliers, { supplierId: 'bp', brandId: 'emas' });
  assert.equal(stale.brandId, '', 'a brand of another PT is dropped');
  assert.deepEqual(
    stale.catalog.map((p) => p.id),
    ['c1'],
  );
  assert.equal(
    fastOrderFilter(catalog, brands, suppliers, { supplierId: 'hilang' }).supplierId,
    '',
  );
});
