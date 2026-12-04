import test from 'node:test';
import assert from 'node:assert/strict';
import { productsForGroups, similarProducts } from './recommendations.js';

const item = (groupId, categoryId, subcategoryId, brandId, id = groupId) => ({
  id,
  groupId,
  categoryId,
  subcategoryId,
  brandId,
});
const items = [
  item('self', 'snack', 'wafer', 'zippy'),
  item('self', 'snack', 'wafer', 'zippy', 'self-2'),
  item('other-cat', 'rice', 'beras', 'zippy'),
  item('same-cat', 'snack', 'keripik', 'kita'),
  item('same-sub', 'snack', 'wafer', 'kita'),
  item('same-sub-brand', 'snack', 'wafer', 'zippy'),
  item('unrelated', 'rice', 'beras', 'merpati'),
];

test('barang serupa: subkategori dulu, lalu kategori, lalu merek; tanpa produk itu sendiri', () => {
  const ids = similarProducts(items[0], items).map((entry) => entry.groupId);
  assert.deepEqual(ids, ['same-sub-brand', 'same-sub', 'same-cat', 'other-cat']);
  assert.equal(similarProducts(null, items).length, 0);
  assert.equal(similarProducts(items[0], items, { limit: 2 }).length, 2);
});

test('barang serupa: yang tersedia lebih dulu pada skor yang sama', () => {
  const ids = similarProducts(items[0], items, {
    isAvailable: (entry) => entry.groupId !== 'same-sub',
  }).map((entry) => entry.groupId);
  assert.deepEqual(ids.slice(0, 2), ['same-sub-brand', 'same-sub']);
  const soldOutFirst = similarProducts(items[0], items, {
    isAvailable: (entry) => entry.groupId !== 'same-sub-brand',
  }).map((entry) => entry.groupId);
  // A higher score still wins; availability only breaks ties.
  assert.equal(soldOutFirst[0], 'same-sub-brand');
});

test('rekomendasi server: urutan server, grup yang hilang dilewati', () => {
  const cards = productsForGroups(['unrelated', 'gone', 'self'], items);
  assert.deepEqual(
    cards.map((entry) => entry.groupId),
    ['unrelated', 'self'],
  );
  assert.equal(cards[1].id, 'self');
  assert.deepEqual(productsForGroups(null, items), []);
});
