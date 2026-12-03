import { useEffect, useRef, useState } from 'react';
import { nextStoreDelivery } from '../../data/b2bDeliverySchedule';
import './StoreCardsSelector.css';
import { wibToday } from '../../data/storeCartTarget';
import { normalizeWhatsApp } from '../../state/whatsappModel';

const weekdays = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const addDays = (iso, n) =>
  new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const shortDate = (iso) =>
  new Date(iso + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Jakarta',
  });
const dayName = (iso, index) =>
  index === 0
    ? 'Hari ini'
    : index === 1
      ? 'Besok'
      : weekdays[new Date(iso + 'T00:00:00Z').getUTCDay()];
const emptyResult = { stores: [], total: 0, page: 1, pages: 1 };
const whatsAppHref = (phone) => {
  const number = normalizeWhatsApp(phone || '');
  return number ? 'https://wa.me/' + number.slice(1) : '';
};
// State of the store's cart on the visit day, from the server's date-filtered list.
const visitLabel = (visit) =>
  !visit || visit.status === 'empty'
    ? 'Keranjang belum diisi'
    : visit.status === 'open'
      ? `Keranjang: ${visit.packages} kemasan · ${visit.products} produk`
      : visit.status === 'locked'
        ? 'Keranjang dikunci · menunggu Admin'
        : 'Sudah difinalisasi Admin';
const formatted = (iso) =>
  iso
    ? new Date(iso + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      })
    : '';

/**
 * The same server-scoped store cards appear on Sales home and as a cart modal.
 * Access control remains on /api/b2b/stores and shared.choose(), not in this UI.
 */
export default function StoreCardsSelector({
  shared,
  variant = 'page',
  onChoose,
  onClose,
  activeId = shared.selection?.storeId,
  disabled = false,
  visitDays = false,
  readOnly = false,
}) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const rootRef = useRef(null);
  const busy = disabled || loading || shared.busy || shared.reading || shared.uncertain;
  // Sales visit tabs: the next seven days, each listing the stores scheduled that day
  // (read from the server, so biweekly stores appear only on their week), then all stores.
  const visitTabs = visitDays && typeof shared.storesOn === 'function';
  const [today] = useState(wibToday);
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, index));
  const [visitDate, setVisitDate] = useState(visitTabs ? today : '');
  const [dayResult, setDayResult] = useState(null);
  const [dayError, setDayError] = useState('');
  const dayReadId = useRef(0);
  const loadDay = async (date, pageNumber = 1, text = query) => {
    const id = ++dayReadId.current;
    setLoading(true);
    try {
      const result = await shared.storesOn(date, text.trim(), pageNumber);
      if (id !== dayReadId.current) return;
      setDayResult(result || emptyResult);
      setDayError('');
    } catch (failure) {
      if (id !== dayReadId.current) return;
      setDayResult(emptyResult);
      setDayError(failure?.message || 'Daftar kunjungan belum dapat dimuat.');
    } finally {
      if (id === dayReadId.current) setLoading(false);
    }
  };
  useEffect(() => {
    if (visitTabs && visitDate) void loadDay(visitDate);
    // Reload only when the day changes; searching reloads through the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitTabs, visitDate]);
  const assigned = shared.stores || {};
  const {
    stores = [],
    page = 1,
    pages = 1,
    total = 0,
  } = visitDate ? dayResult || emptyResult : assigned;
  useEffect(() => {
    if (variant !== 'modal') return;
    const previouslyFocused = document.activeElement;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    rootRef.current?.querySelector('input[type="search"]')?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const elements = Array.from(
        rootRef.current?.querySelectorAll('input:not(:disabled), button:not(:disabled), a[href]') ||
          [],
      );
      const first = elements[0];
      const last = elements.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = priorOverflow;
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [variant, onClose]);

  const search = async (pageNumber = 1) => {
    if (busy) return;
    if (visitDate) return loadDay(visitDate, pageNumber);
    setLoading(true);
    try {
      await shared.findStores(query.trim(), pageNumber);
    } finally {
      setLoading(false);
    }
  };
  // On the Sales home the schedule is the page itself, so its title is the page heading.
  const Heading = variant === 'home' ? 'h1' : 'h2';
  const filled = stores.filter((store) => store.visit && store.visit.status !== 'empty').length;
  const content = (
    <section
      className={'bam-store-selector is-' + variant}
      aria-labelledby="bam-store-selector-title"
    >
      <header className="bam-store-selector-heading">
        <div>
          <p className="bam-store-selector-kicker">
            {visitTabs ? 'AREA SALES BAM' : 'KERANJANG BERSAMA BAM'}
          </p>
          <Heading id="bam-store-selector-title">
            {variant === 'modal' ? 'Ganti Toko' : visitTabs ? 'Jadwal Kunjungan' : 'Pilih Toko'}
          </Heading>
          <p>
            {visitTabs
              ? 'Pilih hari, lalu buka keranjang toko untuk tanggal pengiriman itu.'
              : 'Pilih toko yang ditugaskan, kemudian buka keranjang toko tersebut.'}
          </p>
        </div>
        {onClose && (
          <button type="button" className="bam-store-selector-close" onClick={onClose}>
            {variant === 'modal' ? '✕ Tutup' : '← Kembali'}
          </button>
        )}
      </header>
      {visitTabs && (
        <div
          className="bam-visit-days"
          role="tablist"
          aria-label="Hari kunjungan"
          onKeyDown={(event) => {
            const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
            if (!keys.includes(event.key)) return;
            event.preventDefault();
            const all = [...days, ''];
            const at = all.indexOf(visitDate);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? all.length - 1
                  : (at + (event.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
            setVisitDate(all[next]);
            event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
          }}
        >
          {days.map((date, index) => (
            <button
              key={date}
              type="button"
              role="tab"
              id={'bam-visit-day-' + index}
              aria-selected={visitDate === date}
              aria-controls="bam-store-selector-grid"
              tabIndex={visitDate === date ? 0 : -1}
              onClick={() => setVisitDate(date)}
            >
              <strong>{dayName(date, index)}</strong>
              <small>{shortDate(date)}</small>
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={!visitDate}
            aria-controls="bam-store-selector-grid"
            tabIndex={visitDate ? -1 : 0}
            onClick={() => setVisitDate('')}
          >
            <strong>Semua toko</strong>
            <small>{assigned.total ?? 0} toko</small>
          </button>
        </div>
      )}
      <form
        className="bam-store-selector-search"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <label htmlFor="bam-store-query">Cari toko berdasarkan nama atau kode</label>
        <div>
          <input
            id="bam-store-query"
            type="search"
            maxLength="200"
            placeholder={
              visitTabs ? 'Cari nama atau kode toko' : 'Contoh: Nusantara atau TKB-000002'
            }
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            disabled={busy}
          />
          <button type="submit" disabled={busy}>
            {loading ? 'Mencari…' : 'Cari Toko'}
          </button>
        </div>
      </form>
      <p className="bam-store-selector-count" role="status">
        {visitDate
          ? `${total} toko · ${filled} keranjang terisi · ${dayName(visitDate, days.indexOf(visitDate))}, ${formatted(visitDate)}`
          : `${total} toko tersedia · Halaman ${page} dari ${pages}`}
      </p>
      <div
        className="bam-store-selector-grid"
        id="bam-store-selector-grid"
        role={visitTabs ? 'tabpanel' : undefined}
      >
        {stores.map((store) => {
          const active = store.id === activeId;
          const schedule = store.deliverySchedule;
          const next = visitDate || nextStoreDelivery(schedule, wibToday());
          const scheduleLabel = schedule
            ? weekdays[schedule.weekday] +
              ' · ' +
              (schedule.intervalWeeks === 2 ? 'Dua mingguan' : 'Mingguan')
            : 'Jadwal belum ditetapkan';
          const copy = (
            <span className="bam-store-card-copy">
              <strong>{store.storeName}</strong>
              <small>{store.storeCode}</small>
              {visitTabs && store.address && (
                <span className="bam-store-card-address">{store.address}</span>
              )}
              <span>{scheduleLabel}</span>
              {next && (
                <small>
                  {visitDate ? 'Pengiriman' : 'Pengiriman berikutnya'}: {formatted(next)}
                </small>
              )}
              {visitDate && (
                <span className={'bam-store-card-visit is-' + (store.visit?.status || 'empty')}>
                  {visitLabel(store.visit)}
                </span>
              )}
            </span>
          );
          if (!visitTabs)
            return (
              <button
                key={store.id}
                type="button"
                className={'bam-store-card' + (active ? ' is-active' : '')}
                aria-label={'Buka keranjang ' + store.storeName + ', ' + store.storeCode}
                disabled={busy}
                onClick={() => void onChoose(store, undefined)}
              >
                <span className="bam-store-card-icon" aria-hidden="true">
                  ▣
                </span>
                {copy}
                <span className="bam-store-card-end">
                  {active && <span className="bam-store-card-active">Aktif</span>}
                  <span aria-hidden="true">→</span>
                </span>
              </button>
            );
          // Visit card: open the cart, or message the store; two actions, never nested.
          const wa = whatsAppHref(store.phone);
          return (
            <article
              key={store.id}
              className={'bam-store-card is-visit' + (active ? ' is-active' : '')}
            >
              <button
                type="button"
                className="bam-store-card-main"
                aria-label={
                  (readOnly ? '' : 'Isi keranjang ') + store.storeName + ', ' + store.storeCode
                }
                // Owner/Admin preview: the same card, but carts are filled by the Sales only.
                disabled={busy || readOnly}
                onClick={() => void onChoose(store, visitDate || undefined)}
              >
                <span className="bam-store-card-icon" aria-hidden="true">
                  ▣
                </span>
                {copy}
              </button>
              <div className="bam-store-card-actions">
                {active && <span className="bam-store-card-active">Aktif</span>}
                {wa && (
                  <a
                    className="bam-store-card-wa"
                    href={wa}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={'WhatsApp ' + store.storeName}
                  >
                    WhatsApp
                  </a>
                )}
                {!readOnly && (
                  <button
                    type="button"
                    className="bam-store-card-open"
                    disabled={busy}
                    tabIndex={-1}
                    aria-hidden="true"
                    onClick={() => void onChoose(store, visitDate || undefined)}
                  >
                    Isi keranjang →
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {!stores.length && (
        <p className="bam-store-selector-empty">
          {loading
            ? 'Memuat daftar toko…'
            : query
              ? 'Tidak ada toko untuk pencarian ini. Coba nama atau kode lain.'
              : visitDate
                ? 'Tidak ada toko terjadwal pada hari ini.'
                : 'Belum ada toko yang ditugaskan. Hubungi Admin atau Owner BAM.'}
        </p>
      )}
      {pages > 1 && (
        <div className="bam-store-selector-pagination">
          <button type="button" disabled={busy || page <= 1} onClick={() => void search(page - 1)}>
            Sebelumnya
          </button>
          <span>
            Halaman {page}/{pages}
          </span>
          <button
            type="button"
            disabled={busy || page >= pages}
            onClick={() => void search(page + 1)}
          >
            Berikutnya
          </button>
        </div>
      )}
      {(dayError || shared.error) && (
        <p className="shop-warning" role="alert">
          {dayError || shared.error}
        </p>
      )}
    </section>
  );
  if (variant !== 'modal') return content;
  return (
    <div
      className="bam-store-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bam-store-selector-title"
        className="bam-store-modal"
      >
        {content}
      </div>
    </div>
  );
}
