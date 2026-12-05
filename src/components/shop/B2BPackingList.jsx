import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { b2bPackingList, packingColumns } from '../../data/b2bPackingList';
import { PACKING_PAPER, printPageCss } from '../../data/printPaper';
import './Commerce.css';
import './B2BPackingList.css';
import { displaySize } from '../../data/sizeDisplay.js';
import { dateLabel } from './shopPresentation';

const plannedLabel = (iso) =>
  new Date(iso + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });

const formats = PACKING_PAPER;
export default function B2BPackingList({ order }) {
  const [format, setFormat] = useState('a4');
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState('');
  const printPending = useRef(false);
  useEffect(() => {
    if (!printing || printPending.current) return;
    printPending.current = true;
    const done = () => {
      printPending.current = false;
      setPrinting(false);
    };
    window.addEventListener('afterprint', done);
    const frame = window.requestAnimationFrame(() => {
      try {
        window.print();
      } catch {
        setPrintError('Jendela cetak belum dapat dibuka. Coba lagi.');
        done();
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);
  let document;
  try {
    document = b2bPackingList(order);
  } catch (error) {
    return (
      <p className="shop-warning" role="status">
        {error.message}
      </p>
    );
  }
  const paper = formats[format];
  const content = (
    <article
      className={'b2b-packing-list' + (format === 'a4' ? '' : ' is-dot-matrix')}
      aria-label="Faktur barang pesanan toko"
    >
      <header className="b2b-doc-head">
        <div className="b2b-doc-seller">
          <div className="b2b-doc-brand">
            BAM<span>.</span>
          </div>
          {document.seller.name && <strong>{document.seller.name}</strong>}
          {document.seller.address && <p>{document.seller.address}</p>}
          {document.seller.phone && <p>{document.seller.phone}</p>}
        </div>
        <div className="b2b-doc-title">
          <span>DAFTAR BARANG DIKIRIM</span>
          <h2>Faktur barang</h2>
          {document.orderNumber && (
            <p>
              No. <strong>{document.orderNumber}</strong>
            </p>
          )}
          {document.finalizedAt && <p>{dateLabel(document.finalizedAt)}</p>}
        </div>
      </header>
      <div className="b2b-doc-parties">
        <section aria-label="Dikirim kepada">
          <h3>Dikirim kepada</h3>
          <strong className="b2b-doc-store">{document.storeName}</strong>
          {document.storeCode && <p>{document.storeCode}</p>}
          {document.address && <p>{document.address}</p>}
        </section>
        <section aria-label="Pengiriman">
          <h3>Pengiriman</h3>
          {document.plannedDate && <p>Rencana kirim: {plannedLabel(document.plannedDate)}</p>}
          <p>Sales: {document.salesNames}</p>
        </section>
      </div>
      <table className="b2b-doc-items">
        <colgroup>
          <col className="b2b-col-number" />
          <col />
          <col className="b2b-col-pack" />
          <col className="b2b-col-qty" />
          <col className="b2b-col-units" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">No.</th>
            <th scope="col">Barang</th>
            <th scope="col">Kemasan</th>
            <th scope="col">Jumlah</th>
            <th scope="col">Isi total</th>
          </tr>
        </thead>
        <tbody>
          {document.rows.map((row, index) => (
            <tr key={index}>
              <td className="b2b-doc-number">{index + 1}</td>
              <td className="b2b-doc-product">
                {row.brand && <small className="b2b-doc-maker">{row.brand}</small>}
                <strong>
                  {row.name}
                  {row.size && ' · ' + displaySize(row.size)}
                </strong>
                {row.free > 0 && <small>Termasuk {row.free} gratis promo</small>}
              </td>
              <td data-label="Kemasan">
                {row.unitsPerPackage > 1
                  ? `${row.packaging} isi ${row.unitsPerPackage}`
                  : row.packaging}
              </td>
              <td data-label="Jumlah" className="b2b-doc-qty">
                {row.quantity} {row.packaging.toLowerCase()}
              </td>
              <td data-label="Isi total">{row.totalUnits} satuan</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="b2b-doc-total" aria-label="Jumlah barang">
        <p>
          <span>Total kemasan</span>
          <strong>
            {packingColumns
              .filter(([key]) => document.totals[key] > 0)
              .map(([key, label]) => `${document.totals[key]} ${label.toLowerCase()}`)
              .join(' · ')}
          </strong>
        </p>
        <p>
          <span>Jenis barang</span>
          <strong>{document.productCount}</strong>
        </p>
        <p>
          <span>Isi total</span>
          <strong>{document.totalUnits} satuan</strong>
        </p>
      </section>
      {document.note && (
        <section className="b2b-doc-note">
          <strong>Catatan</strong>
          <p>{document.note}</p>
        </section>
      )}
      <section className="b2b-doc-sign" aria-label="Tanda tangan">
        {['Disiapkan gudang', 'Sopir', 'Diterima toko'].map((label) => (
          <div key={label}>
            <span>{label}</span>
            <small>Nama, tanda tangan{label === 'Diterima toko' ? ' & cap' : ''}</small>
          </div>
        ))}
      </section>
      <footer className="b2b-doc-foot">
        Periksa jumlah barang saat diterima. Catat selisih atau kerusakan di dokumen ini, lalu
        laporkan ke Admin.
      </footer>
    </article>
  );
  return (
    <details className="confirmation-card b2b-packing-disclosure">
      <summary>Faktur barang · tanpa harga</summary>
      <div className="b2b-print-controls">
        <label>
          Format kertas
          <select
            aria-label="Format kertas dokumen B2B"
            value={format}
            onChange={(event) => setFormat(event.target.value)}
          >
            {Object.entries(formats).map(([key, value]) => (
              <option value={key} key={key}>
                {value.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="shop-primary b2b-print-button"
          disabled={printing}
          onClick={() => {
            setPrintError('');
            setPrinting(true);
          }}
        >
          Cetak / simpan PDF
        </button>
      </div>
      <p className="b2b-print-hint">
        Samakan ukuran kertas pada pengaturan printer. Untuk dot matrix, gunakan continuous form
        yang sesuai dan skala 100%. Matikan header/footer browser agar alamat halaman tidak ikut
        tercetak.
      </p>
      {printError && (
        <p role="alert" className="shop-warning">
          {printError}
        </p>
      )}
      <div className="b2b-packing-preview">{content}</div>
      {printing &&
        createPortal(
          <div className="invoice-print-root b2b-print-root">
            <style>{printPageCss(paper)}</style>
            {content}
          </div>,
          window.document.body,
        )}
    </details>
  );
}
