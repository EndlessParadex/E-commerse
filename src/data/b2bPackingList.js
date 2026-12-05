import { orderItemPresentation } from './orderItemPresentation.js';
import { MAX_ITEM_QUANTITY } from './orderLimits.js';
import { freeOf } from './orderFree.js';
import { shortOrderNumber } from './orderListPresentation.js';

export const packingColumns = [
  ['satuan', 'Satuan'],
  ['pack', 'Pack'],
  ['box', 'Box'],
  ['dus', 'Dus'],
  ['renceng', 'Renceng'],
];

const packingLabel = Object.fromEntries(packingColumns);
const clean = (value, limit = 300) =>
  typeof value === 'string' ? value.trim().slice(0, limit) : '';

// Whitelist print fields from the immutable order snapshot. Never use today's catalog.
// The store's goods document carries no money at all: prices and totals stay with Admin
// (Piutang). It does carry who sends, who receives and where, so it can travel with the goods.
export function b2bPackingList(order) {
  if (!order?.b2b?.storeName || !Array.isArray(order.items) || !order.items.length)
    throw new Error('Dokumen memerlukan pesanan toko yang sudah difinalisasi.');
  const totals = Object.fromEntries(packingColumns.map(([key]) => [key, 0]));
  const types = new Set();
  const rows = order.items.map((item) => {
    if (!item || typeof item.name !== 'string')
      throw new Error('Snapshot barang pesanan ini belum lengkap. Dokumen tidak dapat dicetak.');
    const shown = orderItemPresentation(item);
    if (
      !shown.packaging ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_ITEM_QUANTITY
    )
      throw new Error(
        'Snapshot kemasan pesanan ini belum lengkap. Dokumen tidak dapat dicetak dengan konversi perkiraan.',
      );
    const { packagingType, unitsPerPackage } = shown.packaging;
    if (!Object.hasOwn(totals, packagingType))
      throw new Error('Jenis kemasan pesanan belum dikenali.');
    // Free promotion units are picked and delivered with the paid ones.
    const free = freeOf(item);
    const units = item.quantity + free;
    totals[packagingType] += units;
    types.add(`${shown.brand}\u0000${shown.name}\u0000${shown.sizeLabel}`);
    return {
      brand: shown.brand,
      name: shown.name,
      size: shown.sizeLabel,
      packaging: packingLabel[packagingType],
      unitsPerPackage: packagingType === 'satuan' ? 1 : unitsPerPackage,
      quantity: units,
      free,
      totalUnits: units * (packagingType === 'satuan' ? 1 : unitsPerPackage),
      contents: [
        packagingType === 'satuan' ? '' : `1 ${packagingType} = ${unitsPerPackage} satuan`,
        free ? `termasuk ${free} gratis promo` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      quantities: { [packagingType]: units },
    };
  });
  const seller = order.seller || {};
  return {
    orderNumber: order.id ? shortOrderNumber(order.id) : '',
    plannedDate: clean(order.b2b.date, 10),
    finalizedAt: Number.isSafeInteger(order.b2b.finalizedAt) ? order.b2b.finalizedAt : null,
    seller: {
      name: clean(seller.legalName) || clean(seller.shortName),
      address: clean(seller.address),
      phone: clean(seller.phone, 40),
    },
    storeCode: clean(order.b2b.storeCode, 40),
    address: clean(order.address, 500),
    note: clean(order.note, 500),
    storeName: order.b2b.storeName,
    salesNames:
      [...new Set((order.b2b.sales || []).map((person) => person.name).filter(Boolean))].join(
        ', ',
      ) || '—',
    rows,
    totals,
    totalUnits: rows.reduce((sum, row) => sum + row.totalUnits, 0),
    productCount: types.size,
  };
}
