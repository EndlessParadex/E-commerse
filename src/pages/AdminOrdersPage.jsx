import B2BPackingList from '../components/shop/B2BPackingList';
import useCompany from '../state/useCompany';
import { useRef, useState } from 'react';
import { changeServerOrder } from '../state/serverWorkflow';
import useUnsavedChanges from '../state/useUnsavedChanges';
import useOrderSearch from '../state/useOrderSearch';
import { cancellationReason, orderStatusLabel } from '../state/orderModel';
import { isCOD, updatePreviewOrder } from '../state/frontendWorkflow';
import { paymentMethod } from '../state/paymentMethods';
import { dateLabel, rupiah } from '../components/shop/shopPresentation';
import { orderItemPresentation } from '../data/orderItemPresentation';
import ProductImage from '../components/shop/ProductImage';
import AdminSectionIcon from '../components/admin/AdminSectionIcon';
import PackagingSummary from '../components/shop/PackagingSummary';
import ConfirmDialog from '../components/shop/ConfirmDialog';
import CancelOrderDialog from '../components/shop/CancelOrderDialog';
import { driverNames } from '../data/companyProfile';
import { shortOrderNumber } from '../data/orderListPresentation';
import { FOCUS_DRIVERS_KEY } from './AdminCompanyPage';
import '../styles/workflow.css';
import OrderFree from '../components/shop/OrderFree';
import { orderUnits } from '../data/orderFree';
import { displaySize } from '../data/sizeDisplay.js';
import CodSettlementFields from '../components/admin/CodSettlementFields';
import { DEFAULT_CREDIT_DAYS, orderCredit, receivedFromForm } from '../data/codSettlement';
import { accountApi } from '../components/account/accountApi';

// Store delivery dates are plain YYYY-MM-DD days; show them like other dates ("2 Nov 2026").
const deliveryDay = (value) => {
  const date = new Date(value + 'T00:00:00+07:00');
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      });
};

// Tabs in the order work moves through; `act` marks statuses that wait on the shop.
const ORDER_FILTERS = [
  { id: 'all', label: 'Semua' },
  {
    id: 'awaiting_acceptance',
    label: 'Persetujuan',
    title: 'Menunggu pembeli menyetujui total baru',
    act: true,
  },
  { id: 'awaiting_payment', label: 'Belum bayar', title: 'Menunggu pembayaran' },
  {
    id: 'awaiting_confirmation',
    label: 'Cek COD',
    title: 'Menunggu konfirmasi COD',
    act: true,
  },
  {
    id: 'awaiting_review',
    label: 'Cek toko',
    title: 'Menunggu pemeriksaan toko',
    act: true,
  },
  { id: 'processing', label: 'Perlu dikirim', title: 'Diproses, belum dikirim', act: true },
  { id: 'shipped', label: 'Dikirim' },
  { id: 'completed', label: 'Selesai' },
  { id: 'cancelled', label: 'Dibatalkan' },
  { id: 'expired', label: 'Kedaluwarsa' },
];

export default function AdminOrdersPage({ initialFilter = 'all', statusCounts = null }) {
  const company = useCompany();
  const [shippingCost, setShippingCost] = useState(''),
    [rejectionReason, setRejectionReason] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [reference, setReference] = useState('');
  useUnsavedChanges(false, undefined, busy);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(initialFilter);
  const {
    orders,
    failed,
    loading,
    server,
    nextCursor,
    total,
    loadMore,
    moreBusy,
    pageError,
    error: loadError,
    retry,
  } = useOrderSearch('admin', query, filter);
  const [target, setTarget] = useState(null);
  // "Barang sampai" for COD: lunas, bayar sebagian or ngutang. Nothing is assumed paid.
  const [settle, setSettle] = useState({ mode: 'paid', amount: '', note: '' });
  const [creditDays, setCreditDays] = useState(DEFAULT_CREDIT_DAYS);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [courier, setCourier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const visible = orders;
  // Bulk actions: record delivery for several orders at once, or complete them.
  const canShip = (order) =>
    (order.status || 'processing') === 'processing' &&
    (isCOD(order) || order.payment.status === 'paid');
  const canComplete = (order) => order.status === 'shipped';
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulk, setBulk] = useState(null);
  const [bulkDriver, setBulkDriver] = useState('');
  const selected = visible.filter((order) => selectedIds.includes(order.id));
  const shipSelection = selected.filter(canShip);
  const completeSelection = selected.filter(canComplete);
  const toggleSelected = (id) =>
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  const runBulk = async () => {
    if (pending.current || !bulk) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const list = bulk === 'ship' ? shipSelection : completeSelection;
    const failedOrders = [];
    let done = 0;
    for (const order of list) {
      const result = await changeServerOrder(
        order.id,
        bulk,
        bulk === 'ship'
          ? { driverName: bulkDriver }
          : isCOD(order)
            ? { received: order.total }
            : {},
        order.revision,
      );
      if (result.error) failedOrders.push(shortOrderNumber(order.id) + ' (' + result.error + ')');
      else done += 1;
    }
    pending.current = false;
    setBusy(false);
    setBulk(null);
    setSelectedIds([]);
    setNotice(
      (bulk === 'ship'
        ? done + ' pesanan dicatat dikirim oleh ' + bulkDriver + '.'
        : done + ' pesanan diselesaikan.') +
        (failedOrders.length ? ' Belum berhasil: ' + failedOrders.join(', ') + '.' : ''),
    );
  };
  const openAction = (order, action) => {
    setTarget({ order, action });
    setCourier(order.shipping.courier || '');
    setShippingCost('');
    setRejectionReason('');
    setTrackingNumber('');
    setReference('');
    setError('');
    setDriverName('');
    setSettle({ mode: 'paid', amount: '', note: '' });
    setCreditDays(DEFAULT_CREDIT_DAYS);
    // A store may have its own payment period, set by the owner on the Piutang page.
    if (server && action === 'complete' && isCOD(order) && order.b2b?.storeId)
      accountApi('/api/admin/receivables/terms?storeId=' + encodeURIComponent(order.b2b.storeId))
        .then((terms) => setCreditDays(terms.days))
        .catch(() => {});
  };
  const codComplete = server && target?.action === 'complete' && isCOD(target.order);
  const settlement = codComplete ? receivedFromForm(target.order.total, settle) : null;
  // Short enough to fit the dialog button on one line; the summary above shows both amounts.
  const settleLabel = !settlement
    ? ''
    : settlement.received === null
      ? 'Simpan'
      : settlement.received === target.order.total
        ? 'Tandai lunas'
        : 'Simpan · utang ' + rupiah(target.order.total - settlement.received);
  const confirm = async () => {
    if (pending.current) return;
    if (settlement?.error) {
      setError(settlement.error);
      return;
    }
    pending.current = true;
    setBusy(true);
    const result = server
      ? await changeServerOrder(
          target.order.id,
          target.action,
          target.action === 'ship'
            ? { driverName }
            : codComplete
              ? { received: settlement.received, note: settle.note.trim() || undefined }
              : {
                  courier,
                  reference,
                  shippingCost: shippingCost === '' ? null : Number(shippingCost),
                  reason: rejectionReason,
                },
          target.order.revision,
        )
      : updatePreviewOrder(target.order.id, target.action, window.sessionStorage, {
          courier,
          trackingNumber,
        });
    pending.current = false;
    setBusy(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setNotice(
      `Pesanan ${result.order.id}: ${orderStatusLabel(result.order)}. ${server ? 'Perubahan tersimpan di server.' : 'Perubahan simulasi tersimpan.'}`,
    );
    setTarget(null);
  };
  return (
    <section className="admin-panel workflow-admin-orders">
      <div className="admin-panel-heading">
        <AdminSectionIcon name="orders" />
        <div>
          <h2>Daftar pesanan</h2>
          {!server && <p>Kelola status pesanan, pembayaran, dan resi pada pratinjau frontend.</p>}
        </div>
        <span className="admin-result-pill">
          {loading ? 'Memuat…' : `${total ?? orders.length} pesanan`}
        </span>
      </div>
      <div className="admin-order-tabs" role="group" aria-label="Status pesanan">
        {ORDER_FILTERS.map((item) => {
          const count = !statusCounts
            ? null
            : item.id === 'all'
              ? Object.values(statusCounts).reduce((sum, value) => sum + value, 0)
              : statusCounts[item.id] || 0;
          return (
            <button
              type="button"
              key={item.id}
              title={item.title}
              aria-pressed={filter === item.id}
              onClick={() => {
                setFilter(item.id);
                setSelectedIds([]);
              }}
            >
              {item.label}
              {count !== null && (
                <span className={'admin-order-tab-count' + (item.act && count ? ' is-due' : '')}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <details className="admin-order-help">
        <summary>Informasi pembayaran dan pengiriman</summary>
        <p>
          {server
            ? 'Pesanan tersimpan di database dan terhubung ke akun pelanggan. Pembayaran dicatat admin setelah diperiksa, dan pengiriman dicatat dengan memilih sopir BAM. Pembayaran online belum terhubung.'
            : 'Simulasi di tab browser ini. Pesanan belum tersimpan ke server. Perubahan di sini langsung terlihat pada detail pesanan pembeli di tab yang sama.'}
        </p>
      </details>
      <div className="workflow-filters">
        <div className="admin-field">
          <label htmlFor="admin-order-search">Cari pesanan</label>
          <input
            id="admin-order-search"
            type="search"
            maxLength={200}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nomor pesanan, penerima, produk, atau SKU"
          />
        </div>
      </div>
      {!loading && !failed && (
        <p className="admin-order-results" role="status">
          Menampilkan {orders.length} dari {total ?? orders.length} pesanan
          {query.trim() || filter !== 'all' ? ' yang sesuai filter' : ''}.
        </p>
      )}
      {notice && (
        <p className="workflow-notice" role="status">
          {notice}
        </p>
      )}
      {failed || loading ? (
        <div className="admin-empty" role="alert">
          <h3>{loading ? 'Memuat pesanan…' : 'Pesanan belum dapat dibuka'}</h3>
          <p>
            {server
              ? loadError || 'Periksa koneksi server dan coba lagi.'
              : 'Penyimpanan browser tidak tersedia. Coba muat ulang halaman.'}
          </p>
          {!loading && server && (
            <button type="button" className="admin-secondary" onClick={retry}>
              Coba lagi
            </button>
          )}
        </div>
      ) : !visible.length ? (
        <div className="admin-empty">
          <h3>
            {query.trim() || filter !== 'all' ? 'Pesanan tidak ditemukan' : 'Belum ada pesanan'}
          </h3>
          <p>
            {query.trim() || filter !== 'all'
              ? 'Ubah kata pencarian atau status pesanan.'
              : 'Pesanan dari pembeli akan muncul di sini begitu ada yang checkout.'}
          </p>
          {query.trim() || filter !== 'all' ? (
            <button
              className="admin-secondary"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Reset filter
            </button>
          ) : (
            <a className="admin-primary" href="#/cari?q=">
              Buka katalog toko
            </a>
          )}
        </div>
      ) : (
        <>
          {server && selected.length > 0 && (
            <div
              className="workflow-bulk-bar"
              role="region"
              aria-label="Tindakan untuk pesanan terpilih"
            >
              <strong>{selected.length} pesanan dipilih</strong>
              {shipSelection.length > 0 && (
                <button type="button" className="admin-primary" onClick={() => setBulk('ship')}>
                  Catat pengiriman ({shipSelection.length})
                </button>
              )}
              {completeSelection.length > 0 && (
                <button type="button" className="admin-primary" onClick={() => setBulk('complete')}>
                  Selesaikan ({completeSelection.length})
                </button>
              )}
              <button type="button" className="admin-secondary" onClick={() => setSelectedIds([])}>
                Batal pilih
              </button>
            </div>
          )}
          <ul className="workflow-order-list">
            {visible.map((order) => (
              <li key={order.id} className="workflow-order-card">
                <header>
                  {server && (canShip(order) || canComplete(order)) && (
                    <label className="workflow-order-select">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(order.id)}
                        onChange={() => toggleSelected(order.id)}
                      />
                      <span className="visually-hidden">Pilih pesanan {order.id}</span>
                    </label>
                  )}
                  <div>
                    <h3 title={order.id}>{shortOrderNumber(order.id)}</h3>
                    <p>
                      {dateLabel(order.createdAt)} · {order.recipient}
                    </p>
                  </div>
                  <span className={'workflow-badge status-' + order.status}>
                    {orderStatusLabel(order)}
                  </span>
                </header>
                <div className="workflow-order-summary">
                  <span>
                    {orderUnits(order)} kemasan · {order.payment.label}
                  </span>
                  <strong>{rupiah(order.total)}</strong>
                </div>
                {orderCredit(order) && (
                  <p
                    className={
                      'workflow-credit' + (orderCredit(order).overdue ? ' is-overdue' : '')
                    }
                  >
                    Belum lunas · sisa <strong>{rupiah(orderCredit(order).balance)}</strong> ·{' '}
                    {orderCredit(order).overdue
                      ? 'lewat jatuh tempo ' + orderCredit(order).overdueDays + ' hari'
                      : 'jatuh tempo ' + dateLabel(orderCredit(order).dueAt)}
                  </p>
                )}
                {order.codFixedTotal && order.status === 'processing' && (
                  <p className="workflow-preview">
                    {order.b2b
                      ? 'Harga final setelah pemeriksaan Admin'
                      : 'Harga final sejak checkout'}{' '}
                    · Gratis ongkir · COD saat diterima. Stok sudah dicadangkan.
                  </p>
                )}
                {order.b2b && (
                  <p className="workflow-preview">
                    {order.b2b.storeCode} · Rencana pengiriman {deliveryDay(order.b2b.date)} ·
                    Difinalisasi {order.b2b.finalizedBy.name}
                  </p>
                )}
                {order.status === 'awaiting_confirmation' && (
                  <p className="workflow-preview">
                    {order.codConfirmation?.legacyReview
                      ? 'Pesanan COD lama perlu diperiksa kembali. '
                      : 'Periksa alamat dan kesiapan pesanan sebelum konfirmasi. '}
                    Batas konfirmasi: <strong>{dateLabel(order.codConfirmation.expiresAt)}</strong>.
                    Stok belum ditahan. Stok diperiksa dan ditahan ketika pesanan dikonfirmasi.
                  </p>
                )}
                <details className="workflow-order-details">
                  <summary>Lihat barang dan pengiriman</summary>
                  <ul>
                    {order.items.map((item) => {
                      const display = orderItemPresentation(item);
                      return (
                        <li key={item.id}>
                          <ProductImage product={display.product} variant="thumbnail" />
                          <div>
                            <strong>{display.name}</strong>
                            <small>
                              {item.id} ·{' '}
                              {displaySize(display.sizeLabel) || 'Ukuran belum tercatat'}
                            </small>
                            <PackagingSummary
                              packaging={display.packaging}
                              quantity={item.quantity}
                            />
                            <span>
                              {item.quantity} × {rupiah(item.price)}
                            </span>
                            <OrderFree item={item} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <p>
                    <strong>Penerima:</strong> {order.recipient}
                    <br />
                    <strong>Alamat:</strong> {order.address}
                    <br />
                    <strong>Pengiriman:</strong> {order.shipping.label}
                  </p>
                  {order.note && (
                    <p>
                      <strong>Catatan:</strong> {order.note}
                    </p>
                  )}
                  {order.shipping.driverName && (
                    <p>
                      <strong>Sopir:</strong> {order.shipping.driverName}
                    </p>
                  )}
                  {order.shipping.trackingNumber && (
                    <p>
                      <strong>Kurir:</strong> {order.shipping.courier}
                      <br />
                      <strong>Resi:</strong> {order.shipping.trackingNumber}
                    </p>
                  )}
                  {order.cancellationReason && (
                    <p>
                      <strong>Alasan pembatalan:</strong> {order.cancellationReason}
                    </p>
                  )}
                </details>
                {order.status === 'awaiting_review' && (
                  <p className="workflow-preview">
                    Stok belum ditahan. Periksa permintaan pelanggan sebelum menyetujui dan
                    memberikan instruksi pembayaran. Batas pemeriksaan:{' '}
                    {dateLabel(order.review.expiresAt)}.
                  </p>
                )}
                {server && order.b2b && <B2BPackingList key={order.id} order={order} />}
                <div className="workflow-actions">
                  <a className="admin-secondary" href={'#/pesanan/' + encodeURIComponent(order.id)}>
                    Detail di toko
                  </a>
                  {server && order.status === 'awaiting_confirmation' && (
                    <button
                      className="admin-primary"
                      onClick={() => openAction(order, 'confirm_cod')}
                    >
                      Konfirmasi COD
                    </button>
                  )}
                  {server && order.status === 'awaiting_review' && (
                    <button
                      className="admin-primary"
                      onClick={() => openAction(order, 'approve_payment')}
                    >
                      Setujui untuk pembayaran
                    </button>
                  )}
                  {order.whatsapp?.optedIn && (
                    <a
                      className="admin-secondary"
                      href={
                        'https://wa.me/' +
                        order.whatsapp.number.replace(/\D/g, '') +
                        '?text=' +
                        encodeURIComponent(
                          'Informasi pesanan ' +
                            order.id +
                            ': silakan periksa detail pesanan dan email dari ' +
                            company.profile.shortName,
                        )
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Hubungi pembeli via WhatsApp
                    </a>
                  )}
                  {order.payment.proof && (
                    <a
                      className="admin-secondary"
                      href={order.payment.proof.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Periksa bukti transfer
                    </a>
                  )}
                  {order.payment.status === 'proof_submitted' && (
                    <button
                      className="bam-button-danger"
                      onClick={() => openAction(order, 'reject_proof')}
                    >
                      Minta perbaikan bukti
                    </button>
                  )}
                  {(order.status === 'awaiting_payment' ||
                    (order.b2b &&
                      order.status === 'processing' &&
                      order.payment.status === 'proof_submitted')) &&
                    paymentMethod(order.payment.id) && (
                      <button className="admin-primary" onClick={() => openAction(order, 'paid')}>
                        {server ? 'Catat pembayaran manual' : 'Catat pembayaran simulasi'}
                      </button>
                    )}
                  {(order.status || 'processing') === 'processing' &&
                    (isCOD(order) || order.payment.status === 'paid') && (
                      <button className="admin-primary" onClick={() => openAction(order, 'ship')}>
                        {server ? 'Catat pengiriman' : 'Kirim pesanan simulasi'}
                      </button>
                    )}
                  {order.status === 'shipped' && (
                    <button className="admin-primary" onClick={() => openAction(order, 'complete')}>
                      {server ? 'Selesaikan pesanan' : 'Selesaikan pesanan simulasi'}
                    </button>
                  )}
                  {!cancellationReason(order) && (
                    <button className="bam-button-danger" onClick={() => setCancelTarget(order)}>
                      Batalkan pesanan
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {bulk && (
        <ConfirmDialog
          busy={busy}
          danger={false}
          error={error}
          title={
            bulk === 'ship'
              ? 'Catat pengiriman ' + shipSelection.length + ' pesanan?'
              : 'Selesaikan ' + completeSelection.length + ' pesanan?'
          }
          confirmLabel={bulk === 'ship' ? 'Catat pengiriman' : 'Selesaikan pesanan'}
          confirmDisabled={bulk === 'ship' && !bulkDriver}
          onConfirm={runBulk}
          onClose={() => setBulk(null)}
        >
          <p>
            {(bulk === 'ship' ? shipSelection : completeSelection)
              .map(
                (order) =>
                  shortOrderNumber(order.id) + ' · ' + (order.b2b?.storeName || order.recipient),
              )
              .join(', ')}
          </p>
          {bulk === 'complete' && completeSelection.some(isCOD) && (
            <p className="workflow-preview">
              Pesanan COD di sini dicatat <strong>lunas penuh</strong>. Untuk bayar sebagian atau
              ngutang, selesaikan pesanan itu satu per satu.
            </p>
          )}
          {bulk === 'ship' && (
            <div className="admin-field">
              <label htmlFor="bulk-driver">Sopir</label>
              <select
                id="bulk-driver"
                value={bulkDriver}
                disabled={busy || !driverNames(company.profile).length}
                onChange={(event) => setBulkDriver(event.target.value)}
              >
                <option value="">Pilih sopir</option>
                {driverNames(company.profile).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              {!driverNames(company.profile).length && (
                <p className="shop-warning">
                  Isi daftar sopir di Pengaturan perusahaan terlebih dahulu.
                </p>
              )}
            </div>
          )}
        </ConfirmDialog>
      )}
      {pageError && (
        <p className="shop-warning" role="alert">
          {pageError}
        </p>
      )}
      {nextCursor && (
        <button
          type="button"
          className="admin-secondary"
          disabled={moreBusy || loading}
          onClick={loadMore}
        >
          {moreBusy ? 'Memuat…' : 'Muat pesanan lebih lama'}
        </button>
      )}
      {target && (
        <ConfirmDialog
          busy={busy}
          danger={false}
          title={
            target.order.commerceVersion === 31 &&
            ['approve_payment', 'confirm_cod'].includes(target.action)
              ? 'Tetapkan total dan kirim penawaran?'
              : target.action === 'reject_proof'
                ? 'Minta perbaikan bukti pembayaran?'
                : target.action === 'approve_payment'
                  ? 'Setujui dan tahan stok untuk pembayaran?'
                  : target.action === 'confirm_cod'
                    ? 'Konfirmasi pesanan COD?'
                    : target.action === 'ship'
                      ? server
                        ? 'Catat pengiriman'
                        : 'Catat pengiriman simulasi'
                      : codComplete
                        ? 'Barang sampai: berapa yang dibayar?'
                        : target.action === 'complete'
                          ? 'Selesaikan pesanan?'
                          : server
                            ? 'Catat pembayaran manual?'
                            : 'Catat pembayaran simulasi?'
          }
          confirmLabel={
            codComplete ? settleLabel : server ? 'Simpan perubahan' : 'Simpan status simulasi'
          }
          // Without drivers the shipment cannot be recorded; say so instead of failing on save.
          confirmDisabled={
            (server && target.action === 'ship' && !driverNames(company.profile).length) ||
            Boolean(settlement?.error)
          }
          onConfirm={confirm}
          onClose={() => setTarget(null)}
          error={error}
        >
          <p>
            Pesanan <span title={target.order.id}>{shortOrderNumber(target.order.id)}</span>.{' '}
            {target.action === 'approve_payment'
              ? 'Periksa alamat, stok, ongkir dan rekening toko. Pelanggan akan menerima total akhir untuk disetujui sebelum pembayaran dimulai.'
              : target.action === 'confirm_cod'
                ? 'Pastikan alamat dan pesanan sudah diperiksa. Setelah dikonfirmasi, toko bertanggung jawab menyiapkan atau membatalkan pesanan. Pembayaran tetap dilakukan saat barang diterima.'
                : codComplete
                  ? (target.order.b2b?.storeName || target.order.recipient) +
                    '. Isi uang yang benar-benar diterima sopir; kekurangannya tercatat sebagai utang toko.'
                  : server
                    ? 'Pastikan informasi pembayaran atau pengiriman telah diperiksa sebelum mencatatnya.'
                    : 'Perubahan ini hanya untuk pratinjau, tanpa pembayaran atau pengiriman nyata.'}
          </p>
          {codComplete && (
            <CodSettlementFields
              total={target.order.total}
              creditDays={creditDays}
              value={settle}
              disabled={busy}
              onChange={(next) => {
                setSettle(next);
                setError('');
              }}
            />
          )}
          {target.order.commerceVersion === 31 &&
            ['approve_payment', 'confirm_cod'].includes(target.action) && (
              <>
                <label htmlFor="quote-shipping-cost">
                  Ongkir akhir (Rp)
                  <input
                    id="quote-shipping-cost"
                    type="number"
                    min="0"
                    max="1000000000"
                    step="1"
                    value={shippingCost}
                    onChange={(event) => setShippingCost(event.target.value)}
                  />
                </label>
                <label htmlFor="quote-courier">
                  Kurir atau metode penyerahan
                  <input
                    id="quote-courier"
                    maxLength={100}
                    value={courier}
                    onChange={(event) => setCourier(event.target.value)}
                  />
                </label>
                <p>
                  Pelanggan menyetujui total akhir sebelum pembayaran. Reservasi penawaran awal
                  berlaku paling lama 24 jam.
                </p>
              </>
            )}
          {target.action === 'reject_proof' && (
            <label htmlFor="proof-rejection-reason">
              Alasan dan petunjuk perbaikan
              <input
                id="proof-rejection-reason"
                maxLength={200}
                value={rejectionReason}
                onChange={(event) => setRejectionReason(event.target.value)}
              />
            </label>
          )}
          {server && target.action === 'paid' && (
            <label htmlFor="payment-reference">
              Referensi pembayaran yang sudah diperiksa
              <input
                id="payment-reference"
                maxLength={100}
                value={reference}
                disabled={busy}
                onChange={(event) => {
                  setReference(event.target.value);
                  setError('');
                }}
              />
            </label>
          )}
          {server && target.action === 'ship' && (
            <>
              <label htmlFor="shipment-driver">
                Sopir
                <select
                  id="shipment-driver"
                  value={driverName}
                  disabled={busy || !driverNames(company.profile).length}
                  aria-invalid={Boolean(error) && !driverName}
                  onChange={(event) => {
                    setDriverName(event.target.value);
                    setError('');
                  }}
                >
                  <option value="">Pilih sopir</option>
                  {driverNames(company.profile).map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {!driverNames(company.profile).length && (
                <p className="shop-warning" role="status">
                  Pengiriman belum bisa dicatat karena daftar sopir masih kosong. Tambahkan nama
                  sopir di{' '}
                  <a
                    href="#/admin/perusahaan"
                    onClick={() => {
                      try {
                        window.sessionStorage.setItem(FOCUS_DRIVERS_KEY, '1');
                      } catch {
                        // The link still opens the settings page without the focus hint.
                      }
                    }}
                  >
                    Pengaturan perusahaan → Sopir
                  </a>
                  , lalu buka lagi pesanan ini.
                </p>
              )}
            </>
          )}
          {!server && target.action === 'ship' && (
            <>
              <label htmlFor="shipment-courier">
                Nama kurir
                <input
                  id="shipment-courier"
                  maxLength={100}
                  value={courier}
                  aria-invalid={Boolean(error) && !courier.trim()}
                  onChange={(event) => {
                    setCourier(event.target.value);
                    setError('');
                  }}
                />
              </label>
              <label htmlFor="shipment-tracking">
                Nomor resi
                <input
                  id="shipment-tracking"
                  maxLength={100}
                  value={trackingNumber}
                  aria-invalid={Boolean(error) && !trackingNumber.trim()}
                  onChange={(event) => {
                    setTrackingNumber(event.target.value);
                    setError('');
                  }}
                />
              </label>
            </>
          )}
        </ConfirmDialog>
      )}
      {cancelTarget && (
        <CancelOrderDialog
          order={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onCancelled={() =>
            setNotice(
              server
                ? 'Pesanan dibatalkan. Stok dikembalikan di server.'
                : 'Pesanan dibatalkan. Stok simulasi telah dilepas.',
            )
          }
        />
      )}
    </section>
  );
}
