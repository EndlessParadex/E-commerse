import { useEffect, useRef, useState } from 'react';
import { useShop } from '../state/useShop';
import { products } from '../data/products';
import ProductImage from '../components/shop/ProductImage';
import { rupiah } from '../components/shop/shopPresentation';
import {
  fastOrderFilter,
  fastOrderGroups,
  fastOrderPackaging,
  fastOrderTotals,
} from '../data/fastOrder';
import { brands } from '../data/catalogMasters';
import { suppliers } from '../data/suppliers';
import { shortDateLabel, clockLabel } from '../data/sharedCartPresentation';
import { storeCartTarget } from '../data/storeCartTarget';
import SalesVisitBoard from '../components/shop/SalesVisitBoard';
import './FastOrderPage.css';
import { MAX_ITEM_QUANTITY } from '../data/orderLimits';
import { displaySize } from '../data/sizeDisplay.js';

function QuantityEditor({ product, quantity, disabled, onQuantityChange }) {
  const inputRef = useRef(null);
  const commit = () => {
    if (disabled || !inputRef.current) return;
    const input = inputRef.current;
    const raw = input.value.trim();
    if (!/^(?:0|[1-9][0-9]?)$/.test(raw)) {
      input.value = String(quantity);
      return;
    }
    const next = Number(raw);
    if (next === quantity) return;
    void onQuantityChange(product, next).then((saved) => {
      if (!saved && input.isConnected) input.value = String(quantity);
    });
  };
  return (
    <div className="bam-fast-stepper" role="group" aria-label={product.name}>
      <button
        type="button"
        aria-label={'Kurangi ' + product.name}
        disabled={disabled || quantity <= 0}
        onClick={() => onQuantityChange(product, quantity - 1)}
      >
        −
      </button>
      <input
        key={quantity}
        ref={inputRef}
        type="number"
        inputMode="numeric"
        min="0"
        max={MAX_ITEM_QUANTITY}
        step="1"
        aria-label={'Jumlah ' + product.name}
        defaultValue={quantity}
        disabled={disabled}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            event.currentTarget.value = String(quantity);
            event.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        aria-label={'Tambah ' + product.name}
        disabled={disabled || quantity >= MAX_ITEM_QUANTITY}
        onClick={() => onQuantityChange(product, quantity + 1)}
      >
        +
      </button>
    </div>
  );
}

export default function FastOrderPage() {
  const { shared, setCartMode } = useShop();
  const queryFromRoute = () =>
    new URLSearchParams(window.location.hash.split('?')[1] || '').get('q') || '';
  const [search, setSearch] = useState(() => ({ query: queryFromRoute(), limit: 40 }));
  // PT and brand stay chosen while working on one store; another store starts from "Semua PT".
  const [choice, setChoice] = useState({ storeId: '', supplierId: '', brandId: '' });
  const [selecting, setSelecting] = useState(false);
  // The search and PT / brand boxes stick just under the (sticky) site header.
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector('.store-navigation');
    if (!header) return undefined;
    const update = () =>
      setHeaderHeight(
        ['sticky', 'fixed'].includes(getComputedStyle(header).position)
          ? Math.round(header.getBoundingClientRect().height)
          : 0,
      );
    const frame = window.requestAnimationFrame(update);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(header);
    window.addEventListener('resize', update);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);
  const query = search.query;
  useEffect(() => {
    const syncQuery = () => setSearch({ query: queryFromRoute(), limit: 40 });
    window.addEventListener('hashchange', syncQuery);
    return () => window.removeEventListener('hashchange', syncQuery);
  }, []);
  const validRole = ['sales', 'buyer'].includes(shared?.role);
  const cart = shared?.cart;
  const totals = fastOrderTotals(cart, products);
  const current = choice.storeId && choice.storeId === cart?.store?.id ? choice : {};
  const filter = fastOrderFilter(products, brands, suppliers, current);
  const filtered = Boolean(filter.supplierId);
  const matches = fastOrderGroups(filter.catalog, cart?.items, query, Infinity);
  const rows = matches.slice(0, search.limit);
  const editable = Boolean(shared?.canEdit && cart?.status === 'open');
  const isBusy = Boolean(shared?.busy || shared?.reading || shared?.uncertain);
  const choose = (next) =>
    setChoice({ storeId: cart?.store?.id || '', supplierId: '', brandId: '', ...next });

  const change = (product, next) => {
    if (!editable || isBusy || !Number.isSafeInteger(next) || next < 0 || next > MAX_ITEM_QUANTITY)
      return Promise.resolve(false);
    const current = cart?.items.find((item) => item.id === product.id);
    if (next === (current?.quantity || 0)) return Promise.resolve(true);
    const action = next === 0 ? 'remove' : current ? 'set' : 'add';
    return shared.mutate(action, product.id, next);
  };

  // From today's route: open that store's cart for the visit day and stay on Order Cepat.
  const openStore = async (store, visitDate) => {
    if (selecting || shared.busy || shared.uncertain || shared.reading) return;
    setSelecting(true);
    try {
      const target = visitDate
        ? { storeId: store.id, date: visitDate }
        : storeCartTarget(store, shared.selection?.date);
      if (await shared.choose(target)) {
        setCartMode('store');
        window.scrollTo?.(0, 0);
      }
    } finally {
      setSelecting(false);
    }
  };

  if (!validRole || shared?.status !== 'ready') {
    return (
      <div className="shop-page bam-fast-order">
        <h1>Order Cepat</h1>
        <p>
          {shared?.status === 'loading'
            ? 'Memeriksa akun dan penugasan toko…'
            : 'Order Cepat hanya tersedia untuk Sales dan Pembeli Toko yang telah terhubung.'}
        </p>
        <a className="bam-button-secondary" href="#/keranjang">
          Buka keranjang
        </a>
      </div>
    );
  }
  if (!cart) {
    // A Sales starts from today's visits instead of a "choose a store first" dead end.
    if (shared.role === 'sales' && shared.storesOn)
      return (
        <div className="shop-page bam-fast-order bam-fast-start">
          <SalesVisitBoard shared={shared} onChoose={openStore} headingLevel={1} />
        </div>
      );
    return (
      <div className="shop-page bam-fast-order">
        <h1>Order Cepat</h1>
        <p>Pilih toko dan periode pengiriman sebelum mulai memasukkan barang.</p>
        <a className="shop-primary" href="#/keranjang" onClick={() => setCartMode('store')}>
          Pilih toko aktif →
        </a>
      </div>
    );
  }

  const warning = Boolean(shared.uncertain || shared.error);
  const supplierName = filter.suppliers.find((item) => item.id === filter.supplierId)?.name;
  return (
    <div className="shop-page bam-fast-order">
      <div className="bam-fast-head">
        <div>
          <span className="bam-fast-kicker">ORDER CEPAT</span>
          <h1>{cart.store.storeName}</h1>
          <p>Kirim {shortDateLabel(cart.date)}</p>
        </div>
        <a
          href="#/keranjang"
          className="bam-fast-change-store"
          onClick={() => setCartMode('store')}
          aria-label="Ganti toko"
        >
          Ganti
        </a>
      </div>

      <div className="bam-fast-tools" style={{ top: headerHeight }}>
        <label className="bam-fast-search">
          <span className="bam-fast-sr">Cari barang, merek, ukuran, atau SKU</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setSearch({ query: event.target.value, limit: 40 })}
            placeholder="⌕ Cari barang, merek, ukuran…"
            maxLength={100}
          />
        </label>
        <div className="bam-fast-filters">
          <label className={'bam-fast-filter' + (filter.supplierId ? ' is-set' : '')}>
            <span>PT pemasok</span>
            <select
              value={filter.supplierId}
              onChange={(event) => {
                choose({ supplierId: event.target.value });
                setSearch((now) => ({ ...now, limit: 40 }));
              }}
            >
              <option value="">Semua PT</option>
              {filter.suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name} ({supplier.count})
                </option>
              ))}
            </select>
          </label>
          <label className={'bam-fast-filter' + (filter.brandId ? ' is-set' : '')}>
            <span>Merek</span>
            <select
              value={filter.brandId}
              disabled={!filter.supplierId}
              onChange={(event) => {
                choose({ supplierId: filter.supplierId, brandId: event.target.value });
                setSearch((now) => ({ ...now, limit: 40 }));
              }}
            >
              <option value="">{filter.supplierId ? 'Semua merek' : 'Pilih PT dulu'}</option>
              {filter.brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name} ({brand.count})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {!editable && (
        <p className="shop-warning" role="status">
          Keranjang tidak dapat diedit saat dikunci, difinalisasi, atau melewati batas waktu.
        </p>
      )}
      <p className="bam-fast-result-count" role="status">
        {matches.length} barang
        {supplierName ? ' · ' + supplierName : ''}
        {rows.length < matches.length ? ' · tampil ' + rows.length : ''}
      </p>
      <section className="bam-fast-results" aria-label="Daftar produk dan kemasan">
        {rows.map((group) => (
          <article className={'bam-fast-row' + (group.inCart ? ' is-in-cart' : '')} key={group.key}>
            <div className="bam-fast-product">
              <ProductImage product={group.imageProduct} variant="thumbnail" />
              <div>
                {group.imageProduct.brand && (
                  <span className="bam-fast-brand">{group.imageProduct.brand}</span>
                )}
                <h2>
                  {group.name}
                  {group.size && <span> · {displaySize(group.size)}</span>}
                </h2>
                {group.inCart && <small>Sudah dalam keranjang</small>}
              </div>
            </div>
            <div className="bam-fast-packages">
              {group.variants.map((product) => {
                const current = cart.items.find((item) => item.id === product.id);
                const quantity = current?.quantity || 0;
                const packaging = fastOrderPackaging(product);
                const unitPrice = current?.price ?? product.price;
                return (
                  <div className="bam-fast-variant" key={product.id}>
                    <div className="bam-fast-variant-copy">
                      <strong>{packaging.label}</strong>
                      <small>
                        {packaging.units > 1 ? 'Isi ' + packaging.units + ' satuan · ' : ''}
                        {rupiah(unitPrice)}
                      </small>
                    </div>
                    <QuantityEditor
                      product={product}
                      quantity={quantity}
                      disabled={!editable || isBusy}
                      onQuantityChange={change}
                    />
                  </div>
                );
              })}
            </div>
          </article>
        ))}
        {rows.length === 0 && (
          <div className="bam-fast-empty">
            <strong>
              {filtered
                ? (query ? '"' + query + '" tidak ada' : 'Tidak ada barang') +
                  ' di ' +
                  (supplierName || 'PT ini')
                : 'Produk tidak ditemukan. Coba kata kunci lain.'}
            </strong>
            {filtered && (
              <button type="button" className="shop-primary" onClick={() => choose({})}>
                Cari di semua PT
              </button>
            )}
          </div>
        )}
      </section>
      {rows.length < matches.length && (
        <button
          type="button"
          className="bam-button-secondary bam-fast-more"
          onClick={() => setSearch((current) => ({ ...current, limit: current.limit + 40 }))}
        >
          Tampilkan 40 produk berikutnya
        </button>
      )}

      <footer
        className={'bam-fast-actionbar' + (warning ? ' is-warning' : '')}
        aria-label="Aksi order cepat"
      >
        <p className="bam-fast-status" role={warning ? 'alert' : 'status'}>
          <span>
            {warning
              ? '⚠ ' + (shared.error || 'Perubahan belum pasti tersimpan')
              : isBusy
                ? 'Menyimpan…'
                : shared.notice
                  ? '✓ ' + shared.notice
                  : cart.updatedAt
                    ? '✓ Tersimpan ' + clockLabel(cart.updatedAt)
                    : '✓ Tersimpan'}
          </span>
          {warning ? (
            <button
              type="button"
              className="bam-fast-retry"
              onClick={shared.uncertain ? shared.retryPending : shared.refresh}
            >
              {shared.uncertain ? 'Ulangi' : 'Muat terbaru'}
            </button>
          ) : (
            <span>
              {totals.sku
                ? totals.sku + ' SKU · ' + totals.packages + ' kemasan'
                : 'Belum ada barang'}
            </span>
          )}
        </p>
        <a href="#/keranjang" className="bam-fast-cart-link" onClick={() => setCartMode('store')}>
          <span>Lihat keranjang</span>
          <span>
            {rupiah(totals.amount)} <span aria-hidden="true">→</span>
          </span>
        </a>
      </footer>
    </div>
  );
}
