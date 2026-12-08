import { useEffect, useRef, useState } from 'react';
import { products } from '../data/products';
import {
  availableStock,
  setAvailableStock,
  stockKey,
  initialStock,
  previewStockForImport,
} from '../state/frontendWorkflow';
import { packagingTypes, packagingValues } from '../data/productPackaging';
import {
  serverStock,
  setServerStock,
  setServerAvailability,
  refreshServerWorkflow,
  importServerStock,
} from '../state/serverWorkflow';
import useUnsavedChanges from '../state/useUnsavedChanges';
import useWorkflow from '../state/useWorkflow';
import ConfirmDialog from '../components/shop/ConfirmDialog';
import ProductImage from '../components/shop/ProductImage';
import AdminSectionIcon from '../components/admin/AdminSectionIcon';
import { paginateAdminList } from '../data/adminPagination';
import { savedProductPhotos } from '../data/productPhotos';
import { stockBreakdown } from '../data/stockPresentation';
import {
  stockEditorTypes,
  stockEditorFactors,
  stockEditorCounts,
  stockEditorEmpty,
  previewStockEditor,
} from '../data/stockEditorModel';
import StockPackageEditor from '../components/shop/StockPackageEditor';
import '../styles/workflow.css';
import './AdminStockPage.css';
import { displaySize } from '../data/sizeDisplay.js';

function StockProductIdentity({ product, variants }) {
  // A shared stock row may represent several packs of the same product size.
  const source = savedProductPhotos(product).length
    ? product
    : variants.find((variant) => savedProductPhotos(variant).length) || product;
  const photo = savedProductPhotos(source)[0];
  const preview = {
    ...product,
    image: photo?.src || '',
    imageAlt: photo?.alt || `${product.baseName} ${product.sizeLabel}`,
  };
  return (
    <div className="workflow-stock-identity">
      <div className={'workflow-stock-photo' + (photo ? '' : ' is-placeholder')}>
        <ProductImage product={preview} variant="thumbnail" />
      </div>
      <div className="workflow-stock-name">
        <h3>{product.baseName}</h3>
        <p>
          {product.brand} · {displaySize(product.sizeLabel)} per satuan
        </p>
      </div>
    </div>
  );
}

function StockPackagingRow({ variant, available }) {
  const { packagingType, unitsPerPackage } = packagingValues(variant);
  const name = packagingTypes.find((entry) => entry.id === packagingType)?.name || 'Satuan';
  const label =
    packagingType === 'satuan' ? name : `${name} (${unitsPerPackage.toLocaleString('id-ID')})`;
  return (
    <li>
      <div>
        <strong
          className="workflow-stock-packaging-label"
          title={
            packagingType === 'satuan'
              ? 'Dijual per satuan'
              : `Isi ${unitsPerPackage.toLocaleString('id-ID')} satuan per ${packagingType}`
          }
        >
          {label}
        </strong>
        <small>{variant.id}</small>
      </div>
      <strong className="workflow-stock-package-count">
        {Math.floor(available / unitsPerPackage).toLocaleString('id-ID')} {packagingType}
      </strong>
    </li>
  );
}

function StockOverview({ available, variants, compact = false }) {
  const breakdown = stockBreakdown(available, variants);
  const summary =
    breakdown.items
      .filter((item) => item.quantity > 0)
      .map((item) => `${item.quantity.toLocaleString('id-ID')} ${item.name.toLowerCase()}`)
      .join(' + ') || 'Stok kosong';
  return (
    <section className="workflow-stock-overview" aria-label="Ringkasan pembagian stok">
      {compact ? (
        <div className="workflow-stock-compact-total">
          <span>Total stok</span>
          <strong>
            {available.toLocaleString('id-ID')} <small>satuan</small>
          </strong>
          <p>{summary}</p>
        </div>
      ) : (
        <>
          <div className="workflow-stock-overview-heading">
            <h4>Ringkasan stok</h4>
            <p className="workflow-stock-amount">
              Total <strong>{available.toLocaleString('id-ID')}</strong> satuan
            </p>
          </div>
          <dl className="workflow-stock-summary">
            {breakdown.items.map((item) => (
              <div
                className={
                  'workflow-stock-stat' + (!item.unitsPerPackage ? ' is-unconfigured' : '')
                }
                data-packaging={item.type}
                key={item.type}
              >
                <dt>{item.name}</dt>
                <dd>
                  <strong>{item.quantity.toLocaleString('id-ID')}</strong>
                  <small>
                    {item.type === 'satuan'
                      ? 'Satuan lepas'
                      : item.unitsPerPackage
                        ? `Isi ${item.unitsPerPackage.toLocaleString('id-ID')} satuan`
                        : 'Belum diatur'}
                  </small>
                </dd>
              </div>
            ))}
          </dl>
          <p className="workflow-stock-hint">
            Total stok dibagi menurut isi kemasan yang terdaftar, dari terbesar ke satuan lepas.
          </p>
        </>
      )}
    </section>
  );
}
// Local dialog state avoids re-rendering every inventory card on each keystroke.
function StockEditorSession({
  target,
  busy,
  stockFailed,
  server,
  inputRef,
  error,
  onSave,
  onCancel,
  onReload,
  onDirtyChange,
  onFocusError,
}) {
  const [mode, setMode] = useState('replace');
  const [quantities, setQuantities] = useState(() =>
    stockEditorCounts(target.available, target.variants),
  );
  const [inputError, setInputError] = useState('');
  const factors = stockEditorFactors(target.variants);
  const initial = stockEditorCounts(target.available, target.variants);
  const preview = previewStockEditor({
    mode,
    counts: quantities,
    available: target.available,
    factors,
  });
  const changeMode = (value) => {
    setMode(value);
    setQuantities(value === 'add' ? stockEditorEmpty() : initial);
    onDirtyChange(value !== 'replace');
    setInputError('');
  };
  const changeQuantity = (id, value) => {
    const next = { ...quantities, [id]: value };
    setQuantities(next);
    onDirtyChange(
      mode !== 'replace' || stockEditorTypes.some((item) => next[item.id] !== initial[item.id]),
    );
    setInputError('');
  };
  const submit = (event) => {
    event.preventDefault();
    if (preview.error) {
      setInputError(preview.error);
      onFocusError();
      return;
    }
    onSave(preview.finalStock);
  };
  return (
    <StockPackageEditor
      target={target}
      busy={busy}
      stockFailed={stockFailed}
      server={server}
      mode={mode}
      quantities={quantities}
      factors={factors}
      preview={preview}
      error={inputError || error}
      inputRef={inputRef}
      onSave={submit}
      onCancel={onCancel}
      onReload={onReload}
      onModeChange={changeMode}
      onQuantityChange={changeQuantity}
    />
  );
}

function CountedStockPage() {
  const { orders, failed, loading, server, canImportPreview } = useWorkflow('inventory');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const inputRef = useRef(null);
  const stockDialogRef = useRef(null);
  const [importOpen, setImportOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [layout, setLayout] = useState('compact');
  const [stockPage, setStockPage] = useState(1);
  const [target, setTarget] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useUnsavedChanges(dirty, undefined, busy);
  const editorOpen = Boolean(target);
  useEffect(() => {
    if (!editorOpen) return undefined;
    const dialog = stockDialogRef.current;
    if (!dialog) return undefined;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
    };
  }, [editorOpen]);
  const focusEditor = () =>
    window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  const focusEditButton = (key) =>
    window.requestAnimationFrame(() =>
      document
        .getElementById('stock-edit-' + encodeURIComponent(key))
        ?.focus({ preventScroll: true }),
    );
  const changeList = (change) => {
    if (pending.current) return;
    if (dirty && !window.confirm('Perubahan stok belum disimpan. Tinggalkan isian ini?')) return;
    setTarget(null);
    setDirty(false);
    setError('');
    change();
  };
  const edit = (row) =>
    changeList(() => {
      setTarget(row);
      setDirty(false);
      setNotice('');
      focusEditor();
    });
  const cancel = () => {
    if (pending.current) return;
    if (dirty && !window.confirm('Perubahan stok belum disimpan. Batalkan pengeditan?')) return;
    const key = target?.key;
    setTarget(null);
    setDirty(false);
    setError('');
    if (key) focusEditButton(key);
  };
  let previewRows = [];
  try {
    if (server && canImportPreview) previewRows = previewStockForImport(window.sessionStorage);
  } catch {
    /* An unreadable preview cannot be imported. */
  }
  const importPreview = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const result = await importServerStock(
        previewRows.map(({ key, available, revision }) => ({ key, available, revision })),
      );
      if (result.error) setError(result.error);
      else {
        setImportOpen(false);
        setNotice(
          'Stok simulasi yang diperiksa telah diimpor ke database. Riwayat pesanan percobaan tetap berada di tab lama.',
        );
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  let stockFailed = failed || loading;
  const rows = [...new Map(products.map((product) => [stockKey(product), product])).values()].map(
    (product) => {
      let available = 0;
      try {
        available = availableStock(product, window.sessionStorage, orders);
      } catch {
        stockFailed = true;
      }
      return {
        key: stockKey(product),
        product,
        available,
        revision: server && !stockFailed ? serverStock(product).revision : 0,
        variants: products.filter((entry) => stockKey(entry) === stockKey(product)),
      };
    },
  );
  const visible = rows.filter(
    ({ product, available, variants }) =>
      (filter === 'all' ||
        (filter === 'empty' ? available === 0 : available > 0 && available <= 12)) &&
      `${product.baseName} ${product.brand} ${product.sizeLabel} ${variants.map((variant) => variant.id).join(' ')}`
        .toLocaleLowerCase('id')
        .includes(query.trim().toLocaleLowerCase('id')),
  );
  const stockPagination = paginateAdminList(visible, stockPage, 20);
  const save = async (units) => {
    if (pending.current || !target || stockFailed) return;
    if (!Number.isSafeInteger(units) || units < 0 || units > 1_000_000_000) {
      setError('Jumlah stok tidak valid.');
      focusEditor();
      return;
    }
    const edited = target;
    pending.current = true;
    setBusy(true);
    try {
      const result = server
        ? await setServerStock(edited.product, units, edited.revision)
        : setAvailableStock(edited.product, units, window.sessionStorage);
      if (result.error) {
        setError(result.error);
        return;
      }
      setNotice(
        `Stok ${edited.product.baseName} ${edited.product.sizeLabel} disimpan: ${units.toLocaleString('id-ID')} satuan tersedia.`,
      );
      setTarget(null);
      setDirty(false);
      setError('');
      focusEditButton(edited.key);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const reloadTarget = async () => {
    if (pending.current || !target) return;
    pending.current = true;
    setBusy(true);
    try {
      await refreshServerWorkflow();
      const latest = serverStock(target.product);
      setTarget({ ...target, available: latest.available, revision: latest.revision });
      setDirty(false);
      setError('');
      focusEditor();
    } catch (failure) {
      setError(failure.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const editor = () => (
    <StockEditorSession
      key={target.key + ':' + target.revision}
      target={target}
      busy={busy}
      stockFailed={stockFailed}
      server={server}
      error={error}
      inputRef={inputRef}
      onSave={save}
      onCancel={cancel}
      onReload={reloadTarget}
      onDirtyChange={setDirty}
      onFocusError={focusEditor}
    />
  );
  return (
    <section className="admin-panel workflow-admin-stock">
      <div className="admin-panel-heading">
        <AdminSectionIcon name="stock" />
        <div>
          <h2>Stok per ukuran</h2>
          <p>
            Satuan, Pack, Box, Dus, dan Renceng dengan ukuran yang sama menggunakan stok bersama.
          </p>
        </div>
        <span className="admin-result-pill">{rows.length} ukuran</span>
      </div>
      <p className="workflow-preview">
        {server ? (
          'Stok tersimpan di database. Checkout menahan stok; pembatalan dan batas pembayaran yang berakhir mengembalikannya. Jumlah pada semua perangkat mengikuti server.'
        ) : (
          <>
            Stok simulasi awal {initialStock()} satuan per ukuran. Nilai tersimpan di tab ini dan
            belum terhubung ke gudang. Checkout menahan stok; pembatalan atau pembayaran kedaluwarsa
            melepasnya.
          </>
        )}
      </p>
      {!!previewRows.length && !loading && !failed && (
        <div className="workflow-preview">
          <strong>Stok simulasi lama ditemukan pada tab ini</strong>
          <p>
            Periksa angka sebelum memindahkannya ke database. Impor hanya tersedia sebelum stok atau
            pesanan server digunakan.
          </p>
          <button
            className="admin-secondary"
            type="button"
            disabled={busy}
            onClick={() => changeList(() => setImportOpen(true))}
          >
            Periksa stok lama untuk impor
          </button>
        </div>
      )}
      <div className="workflow-stock-toolbar">
        <div className="workflow-filters">
          <div className="admin-field">
            <label htmlFor="admin-stock-search">Cari produk atau SKU</label>
            <input
              id="admin-stock-search"
              type="search"
              maxLength={200}
              placeholder="Nama produk, merek, ukuran, atau SKU"
              value={query}
              disabled={busy}
              onChange={(event) => {
                const value = event.target.value;
                changeList(() => {
                  setQuery(value);
                  setStockPage(1);
                });
              }}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="admin-stock-status">Ketersediaan</label>
            <select
              id="admin-stock-status"
              value={filter}
              disabled={busy}
              onChange={(event) => {
                const value = event.target.value;
                changeList(() => {
                  setFilter(value);
                  setStockPage(1);
                });
              }}
            >
              <option value="all">Semua stok</option>
              <option value="empty">Stok habis</option>
              <option value="low">Stok menipis (1–12 satuan)</option>
            </select>
          </div>
        </div>
        <div className="workflow-stock-controls">
          <p role="status">
            {stockFailed
              ? 'Memeriksa stok'
              : `${stockPagination.items.length} dari ${visible.length} hasil (${rows.length} ukuran)`}
          </p>
          <fieldset className="workflow-stock-layout">
            <legend>Tampilan</legend>
            {[
              ['compact', 'Ringkas'],
              ['full', 'Kartu lengkap'],
            ].map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="stock-layout"
                  value={value}
                  checked={layout === value}
                  disabled={busy}
                  onChange={() => changeList(() => setLayout(value))}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          {(query || filter !== 'all') && (
            <button
              className="admin-text-button"
              type="button"
              disabled={busy}
              onClick={() =>
                changeList(() => {
                  setQuery('');
                  setFilter('all');
                  setStockPage(1);
                })
              }
            >
              Reset filter
            </button>
          )}
        </div>
      </div>
      {notice && (
        <p className="workflow-notice" role="status">
          {notice}
        </p>
      )}
      {stockFailed ? (
        <div className="admin-empty" role="alert">
          <h3>{loading ? 'Memuat stok…' : 'Stok belum dapat dibuka'}</h3>
          <p>
            {server
              ? 'Periksa koneksi server lalu muat data terbaru.'
              : 'Data penyimpanan browser tidak tersedia atau tidak dapat dibaca. Coba muat ulang halaman.'}
          </p>
          {server && (
            <button
              className="admin-secondary"
              type="button"
              disabled={busy}
              onClick={() => refreshServerWorkflow()}
            >
              Muat stok terbaru
            </button>
          )}
        </div>
      ) : !visible.length ? (
        <div className="admin-empty">
          <h3>Produk tidak ditemukan</h3>
          <button
            className="admin-secondary"
            type="button"
            onClick={() =>
              changeList(() => {
                setQuery('');
                setFilter('all');
                setStockPage(1);
              })
            }
          >
            Reset filter
          </button>
        </div>
      ) : (
        <ul className={'workflow-stock-list is-' + layout}>
          {stockPagination.items.map((row) => {
            return (
              <li className="workflow-stock-card" key={row.key}>
                <header>
                  <StockProductIdentity product={row.product} variants={row.variants} />
                  <span
                    className={
                      'workflow-badge' +
                      (!row.available
                        ? ' status-expired'
                        : row.available <= 12
                          ? ' status-awaiting_payment'
                          : '')
                    }
                  >
                    {row.available ? (row.available <= 12 ? 'Menipis' : 'Tersedia') : 'Habis'}
                  </span>
                </header>
                <StockOverview
                  available={row.available}
                  variants={row.variants}
                  compact={layout === 'compact'}
                />
                <footer className="workflow-stock-footer">
                  <button
                    id={'stock-edit-' + encodeURIComponent(row.key)}
                    type="button"
                    className="admin-secondary"
                    disabled={busy}
                    onClick={() => edit(row)}
                    aria-label={`Ubah stok ${row.product.baseName} ${row.product.sizeLabel}`}
                    aria-haspopup="dialog"
                    aria-controls={target?.key === row.key ? 'stock-editor-dialog' : undefined}
                  >
                    Ubah stok
                  </button>
                </footer>
                <details
                  className="workflow-stock-details"
                  key={layout}
                  open={layout === 'full' ? true : undefined}
                >
                  <summary>
                    Rincian kemasan / SKU <span>{row.variants.length} pilihan</span>
                  </summary>
                  <div className="workflow-stock-packaging-heading">
                    <h4>Kemasan / SKU</h4>
                    <span>Maks. bisa dijual</span>
                  </div>
                  <ul className="workflow-stock-packages">
                    {row.variants.map((variant) => (
                      <StockPackagingRow
                        key={variant.id}
                        variant={variant}
                        available={row.available}
                      />
                    ))}
                  </ul>
                  <p className="workflow-stock-sales-hint">
                    Jumlah per kemasan dihitung dari total stok yang sama.
                  </p>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {!stockFailed && stockPagination.pages > 1 && (
        <nav className="admin-list-pagination" aria-label="Halaman stok produk">
          <button
            type="button"
            className="admin-secondary"
            disabled={busy || stockPagination.page <= 1}
            onClick={() => changeList(() => setStockPage(stockPagination.page - 1))}
          >
            Sebelumnya
          </button>
          <span role="status">
            Halaman {stockPagination.page} dari {stockPagination.pages}
          </span>
          <button
            type="button"
            className="admin-secondary"
            disabled={busy || stockPagination.page >= stockPagination.pages}
            onClick={() => changeList(() => setStockPage(stockPagination.page + 1))}
          >
            Berikutnya
          </button>
        </nav>
      )}
      {target && (
        <dialog
          id="stock-editor-dialog"
          ref={stockDialogRef}
          className="workflow-stock-dialog"
          aria-labelledby="stock-dialog-title"
          aria-describedby="stock-dialog-description"
          onCancel={(event) => {
            event.preventDefault();
            cancel();
          }}
        >
          <div className="workflow-stock-dialog-content">
            <header className="workflow-stock-dialog-header">
              <h2 id="stock-dialog-title">Ubah Stok Produk</h2>
              <button
                type="button"
                className="workflow-stock-dialog-close"
                aria-label="Tutup pop-up ubah stok"
                disabled={busy}
                onClick={cancel}
              >
                ×
              </button>
            </header>
            <div className="workflow-stock-dialog-product" id="stock-dialog-description">
              <StockProductIdentity product={target.product} variants={target.variants} />
              <div className="workflow-stock-dialog-current">
                <small>Stok saat ini</small>
                <strong>{target.available.toLocaleString('id-ID')} satuan</strong>
              </div>
            </div>
            <div className="workflow-stock-dialog-body">
              {stockFailed && (
                <div className="workflow-stock-recovery" role="status">
                  <p>Isian perubahan tetap tersedia. Muat stok terbaru sebelum menyimpan.</p>
                  {server && (
                    <button
                      type="button"
                      className="admin-secondary"
                      disabled={busy}
                      onClick={reloadTarget}
                    >
                      Muat stok terbaru
                    </button>
                  )}
                </div>
              )}
              {editor()}
            </div>
          </div>
        </dialog>
      )}
      {importOpen && (
        <ConfirmDialog
          danger={false}
          busy={busy}
          title="Impor stok simulasi yang telah diperiksa?"
          confirmLabel="Impor angka stok ini"
          onConfirm={importPreview}
          onClose={() => setImportOpen(false)}
          error={error}
        >
          <p>
            Angka berikut adalah sisa stok pada tab ini. Riwayat pesanan simulasi tidak disalin
            sebagai pesanan pelanggan.
          </p>
          <ul>
            {previewRows.map((row) => (
              <li key={row.key}>
                {row.name}: <strong>{row.available.toLocaleString('id-ID')} satuan</strong>
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </section>
  );
}

/** Counting stock, or (Pengaturan perusahaan → stok tidak dihitung) only available / empty. */
export default function AdminStockPage() {
  const { server, stockMode } = useWorkflow('inventory');
  return server && stockMode === 'status' ? <StockStatusPage /> : <CountedStockPage />;
}

function StockStatusPage() {
  const { failed, loading, error: loadError } = useWorkflow('inventory');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  let rows = [];
  let stockFailed = failed || loading;
  if (!stockFailed)
    try {
      rows = [...new Map(products.map((product) => [stockKey(product), product])).values()].map(
        (product) => {
          const stock = serverStock(product);
          return {
            key: stockKey(product),
            product,
            inStock: stock.inStock === true,
            revision: stock.revision,
            variants: products.filter((entry) => stockKey(entry) === stockKey(product)),
          };
        },
      );
    } catch {
      stockFailed = true;
    }
  const needle = query.trim().toLocaleLowerCase('id');
  const visible = rows.filter(
    ({ product, inStock, variants }) =>
      (filter === 'all' || (filter === 'empty' ? !inStock : inStock)) &&
      `${product.baseName} ${product.brand} ${product.sizeLabel} ${variants.map((v) => v.id).join(' ')}`
        .toLocaleLowerCase('id')
        .includes(needle),
  );
  const pagination = paginateAdminList(visible, page, 20);
  const emptyCount = rows.filter((row) => !row.inStock).length;
  const toggle = async (row) => {
    if (busyKey) return;
    setBusyKey(row.key);
    setError('');
    setNotice('');
    try {
      const result = await setServerAvailability(row.product, !row.inStock, row.revision);
      if (result.error) setError(result.error);
      else
        setNotice(
          `${row.product.baseName} ${row.product.sizeLabel} ditandai ${row.inStock ? 'kosong' : 'tersedia'}.`,
        );
    } finally {
      setBusyKey('');
    }
  };
  return (
    <section className="admin-panel workflow-admin-stock">
      <div className="admin-panel-heading">
        <AdminSectionIcon name="stock" />
        <div>
          <h2>Ketersediaan barang</h2>
          <p>Stok tidak dihitung. Tandai ukuran yang sedang kosong agar tidak bisa dipesan.</p>
        </div>
        <span className="admin-result-pill">
          {emptyCount} kosong · {rows.length} ukuran
        </span>
      </div>
      <p className="workflow-preview">
        Semua kemasan dengan ukuran yang sama (satuan, pack, dus, renceng) ikut kosong. Pesanan yang
        sudah masuk tetap ada dan perlu diubah saat diproses. Hitung stok lagi lewat{' '}
        <a href="#/admin/perusahaan">Pengaturan perusahaan</a>.
      </p>
      {notice && (
        <p className="admin-save-notice" role="status">
          ✓ {notice}
        </p>
      )}
      {error && (
        <p className="admin-form-alert" role="alert">
          {error}
        </p>
      )}
      <div className="workflow-stock-toolbar">
        <div className="workflow-filters">
          <div className="admin-field">
            <label htmlFor="admin-stock-status-search">Cari produk atau SKU</label>
            <input
              id="admin-stock-status-search"
              type="search"
              maxLength={200}
              placeholder="Nama produk, merek, ukuran, atau SKU"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="admin-stock-status-filter">Ketersediaan</label>
            <select
              id="admin-stock-status-filter"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">Semua</option>
              <option value="available">Tersedia</option>
              <option value="empty">Kosong</option>
            </select>
          </div>
        </div>
        <div className="workflow-stock-controls">
          <p role="status">
            {stockFailed
              ? 'Memeriksa ketersediaan…'
              : `${pagination.items.length} dari ${visible.length} hasil (${rows.length} ukuran)`}
          </p>
        </div>
      </div>
      {stockFailed ? (
        <div className="admin-empty" role={failed ? 'alert' : 'status'}>
          <h3>{failed ? 'Ketersediaan belum dapat dimuat' : 'Memuat ketersediaan…'}</h3>
          {failed && (
            <>
              <p>{loadError}</p>
              <button
                className="admin-secondary"
                type="button"
                onClick={() => refreshServerWorkflow()}
              >
                Muat ulang
              </button>
            </>
          )}
        </div>
      ) : !visible.length ? (
        <div className="admin-empty">
          <h3>
            {filter === 'empty' && !needle ? 'Tidak ada barang kosong' : 'Produk tidak ditemukan'}
          </h3>
        </div>
      ) : (
        <ul className="workflow-stock-list is-compact workflow-stock-status-list">
          {pagination.items.map((row) => (
            <li className={'workflow-stock-card' + (row.inStock ? '' : ' is-empty')} key={row.key}>
              <StockProductIdentity product={row.product} variants={row.variants} />
              <div className="workflow-stock-status-info">
                <span className={'workflow-badge' + (row.inStock ? '' : ' status-expired')}>
                  {row.inStock ? 'Tersedia' : 'Kosong'}
                </span>
                <ul className="workflow-stock-status-skus" aria-label="Kemasan">
                  {row.variants.map((variant) => {
                    const { packagingType, unitsPerPackage } = packagingValues(variant);
                    return (
                      <li key={variant.id}>
                        {packagingType === 'satuan'
                          ? 'Satuan'
                          : `${packagingType} isi ${unitsPerPackage.toLocaleString('id-ID')}`}
                      </li>
                    );
                  })}
                </ul>
              </div>
              <footer className="workflow-stock-footer">
                <button
                  type="button"
                  className={row.inStock ? 'admin-secondary' : 'admin-primary'}
                  disabled={Boolean(busyKey)}
                  aria-label={`${row.inStock ? 'Tandai kosong' : 'Tandai tersedia'} ${row.product.baseName} ${row.product.sizeLabel}`}
                  onClick={() => toggle(row)}
                >
                  {busyKey === row.key
                    ? 'Menyimpan…'
                    : row.inStock
                      ? 'Tandai kosong'
                      : 'Tandai tersedia'}
                </button>
              </footer>
            </li>
          ))}
        </ul>
      )}
      {pagination.pages > 1 && (
        <nav className="admin-list-pagination" aria-label="Halaman ketersediaan">
          <button
            className="admin-secondary"
            type="button"
            disabled={pagination.page <= 1}
            onClick={() => setPage(pagination.page - 1)}
          >
            Sebelumnya
          </button>
          <span>
            Halaman {pagination.page} dari {pagination.pages}
          </span>
          <button
            className="admin-secondary"
            type="button"
            disabled={pagination.page >= pagination.pages}
            onClick={() => setPage(pagination.page + 1)}
          >
            Berikutnya
          </button>
        </nav>
      )}
    </section>
  );
}
