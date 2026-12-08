import PDFDocument from 'pdfkit';
import { b2bPackingList, packingColumns } from '../src/data/b2bPackingList.js';
import { displaySize } from '../src/data/sizeDisplay.js';

// Store (B2B) orders: the emailed and WhatsApp document is the same "Faktur barang" the store
// prints from its order page. It names the goods and their amounts and carries no money at all;
// prices stay on the order page and in Admin's Piutang.

// Built-in PDF fonts cover Latin-1 only. Replace the rest so emoji cannot corrupt a line.
const safe = (value) => String(value ?? '').replace(/[^\t\n\r\x20-\x7e\xa0-\xff]/g, '?');
const dateTime = (value) =>
  new Date(value).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const longDate = (iso) =>
  new Date(iso + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

export const goodsFilename = (order) =>
  'Faktur-barang-' + String(order.id).replace(/[^A-Za-z0-9-]/g, '-') + '.pdf';

/** "9 jenis barang (316 satuan)": what the WhatsApp template's total slot says for a store. */
export function goodsSummary(order) {
  const document = b2bPackingList(order);
  return `${document.productCount} jenis barang (${document.totalUnits} satuan)`;
}

/** Payment state in words, without any amount. */
export function goodsPaymentStatus(order) {
  const status = order.payment?.status;
  if (status === 'paid') return 'Lunas';
  if (status === 'credit') return 'Belum lunas';
  return order.payment?.groupId === 'cod' ? 'Bayar saat barang diterima' : 'Menunggu pembayaran';
}

const left = 48,
  right = 547,
  width = right - left;
const columns = [
  { label: 'No.', x: left, width: 24 },
  { label: 'Barang', x: left + 28, width: 225 },
  { label: 'Kemasan', x: left + 257, width: 88 },
  { label: 'Jumlah', x: left + 349, width: 72 },
  { label: 'Isi total', x: left + 425, width: 74 },
];

function tableHeader(doc) {
  doc.font('Helvetica-Bold').fontSize(9);
  const y = doc.y;
  for (const column of columns) doc.text(column.label, column.x, y, { width: column.width });
  doc
    .moveTo(left, y + 15)
    .lineTo(right, y + 15)
    .stroke();
  doc.y = y + 21;
}

function itemRow(doc, row, index) {
  const brand = row.brand ? safe(row.brand.toUpperCase()) : '';
  const name = safe(row.name + (row.size ? ' · ' + displaySize(row.size) : ''));
  const free = row.free > 0 ? `Termasuk ${row.free} gratis promo` : '';
  const pack =
    row.unitsPerPackage > 1 ? `${row.packaging} isi ${row.unitsPerPackage}` : row.packaging;
  doc.font('Helvetica-Bold').fontSize(9);
  const height =
    doc.heightOfString(name, { width: columns[1].width }) + (brand ? 11 : 0) + (free ? 11 : 0);
  if (doc.y + height > 770) {
    doc.addPage();
    tableHeader(doc);
  }
  const y = doc.y;
  doc
    .font('Helvetica')
    .fontSize(9)
    .text(String(index + 1), columns[0].x, y, {
      width: columns[0].width,
    });
  let line = y;
  if (brand) {
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .text(brand, columns[1].x, line, { width: columns[1].width });
    line += 11;
  }
  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .text(name, columns[1].x, line, { width: columns[1].width });
  if (free)
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .text(free, columns[1].x, doc.y, { width: columns[1].width });
  doc.font('Helvetica').fontSize(9).text(pack, columns[2].x, y, { width: columns[2].width });
  doc
    .font('Helvetica-Bold')
    .text(`${row.quantity} ${row.packaging.toLowerCase()}`, columns[3].x, y, {
      width: columns[3].width,
    });
  doc.font('Helvetica').text(`${row.totalUnits} satuan`, columns[4].x, y, {
    width: columns[4].width,
  });
  doc.y = y + height + 7;
  doc
    .moveTo(left, doc.y - 3)
    .lineTo(right, doc.y - 3)
    .lineWidth(0.4)
    .stroke()
    .lineWidth(0.75);
}

function totalRow(doc, label, value) {
  const y = doc.y;
  doc
    .font('Helvetica')
    .fontSize(9.5)
    .text(label, left + 189, y, { width: 90 });
  doc.font('Helvetica-Bold').text(value, left + 279, y, { width: 220, align: 'right' });
  doc.y = Math.max(doc.y, y + 15);
}

export function renderGoodsPdf(order) {
  const document = b2bPackingList(order);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: left,
      info: {
        Title: 'Faktur barang ' + safe(document.orderNumber),
        Author: safe(order.seller?.shortName),
      },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc
      .font('Helvetica-Bold')
      .fontSize(20)
      .text(safe(order.seller?.shortName || 'BAM'), left, 48);
    doc.font('Helvetica-Bold').fontSize(10).text(safe(document.seller.name), { width: 280 });
    doc.font('Helvetica').fontSize(9);
    if (document.seller.address) doc.text(safe(document.seller.address), { width: 280 });
    if (document.seller.phone) doc.text(safe(document.seller.phone), { width: 280 });
    const sellerEnd = doc.y;
    doc.font('Helvetica-Bold').fontSize(7.5).text('DAFTAR BARANG DIKIRIM', left, 48, {
      width,
      align: 'right',
    });
    doc.font('Helvetica-Bold').fontSize(16).text('Faktur barang', { width, align: 'right' });
    doc
      .font('Helvetica')
      .fontSize(9)
      .text('No. ' + safe(document.orderNumber), { width, align: 'right' });
    doc.text(dateTime(document.finalizedAt || order.createdAt), { width, align: 'right' });

    doc.y = Math.max(sellerEnd, doc.y) + 12;
    doc.moveTo(left, doc.y).lineTo(right, doc.y).lineWidth(1.5).stroke().lineWidth(0.75);
    doc.y += 10;

    const top = doc.y;
    doc.font('Helvetica-Bold').fontSize(7.5).text('DIKIRIM KEPADA', left, top, { width: 240 });
    doc.font('Helvetica-Bold').fontSize(11).text(safe(document.storeName), { width: 240 });
    doc.font('Helvetica').fontSize(9);
    if (document.storeCode) doc.text(safe(document.storeCode), { width: 240 });
    if (document.address) doc.text(safe(document.address), { width: 240 });
    const storeEnd = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .text('PENGIRIMAN', left + 260, top, { width: 239 });
    doc.font('Helvetica').fontSize(9);
    if (document.plannedDate)
      doc.text('Rencana kirim: ' + longDate(document.plannedDate), { width: 239 });
    doc.text('Sales: ' + safe(document.salesNames), { width: 239 });

    doc.x = left;
    doc.y = Math.max(storeEnd, doc.y) + 16;
    tableHeader(doc);
    document.rows.forEach((row, index) => itemRow(doc, row, index));
    doc.y += 6;
    if (doc.y > 720) doc.addPage();
    totalRow(
      doc,
      'Total kemasan',
      packingColumns
        .filter(([key]) => document.totals[key] > 0)
        .map(([key, label]) => `${document.totals[key]} ${label.toLowerCase()}`)
        .join(' · '),
    );
    totalRow(doc, 'Jenis barang', String(document.productCount));
    totalRow(doc, 'Isi total', `${document.totalUnits} satuan`);

    if (document.note) {
      doc.y += 10;
      doc.font('Helvetica-Bold').fontSize(9).text('Catatan', left, doc.y, { width });
      doc.font('Helvetica').text(safe(document.note), { width });
    }
    doc.end();
  });
}
