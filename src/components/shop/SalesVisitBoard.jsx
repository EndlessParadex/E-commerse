import { useEffect, useRef, useState } from 'react';
import { nextStoreDelivery } from '../../data/b2bDeliverySchedule';
import { wibToday } from '../../data/storeCartTarget';
import { normalizeWhatsApp } from '../../state/whatsappModel';
import useCompany from '../../state/useCompany';
import './SalesVisitBoard.css';

const weekdays = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const addDays = (iso, n) =>
  new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const weekdayOf = (iso) => weekdays[new Date(iso + 'T00:00:00Z').getUTCDay()];
const dateLabel = (iso, options) =>
  new Date(iso + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    ...options,
  });
const shortDate = (iso) => dateLabel(iso, { day: 'numeric', month: 'short' });
const longDate = (iso) => dateLabel(iso, { day: 'numeric', month: 'long', year: 'numeric' });
const dayName = (iso, index) => (index === 0 ? 'Hari ini' : index === 1 ? 'Besok' : weekdayOf(iso));
const emptyResult = { stores: [], total: 0, page: 1, pages: 1 };
const whatsAppHref = (phone) => {
  const number = normalizeWhatsApp(phone || '');
  return number ? 'https://wa.me/' + number.slice(1) : '';
};

// One place for what each cart state means on a visit card.
const STATES = {
  empty: {
    badge: 'Belum diisi',
    action: 'Isi keranjang',
    primary: true,
    cart: () => 'Keranjang masih kosong',
  },
  open: {
    badge: 'Sedang diisi',
    action: 'Lanjutkan keranjang',
    cart: (visit) => `Keranjang: ${visit.packages} kemasan · ${visit.products} produk`,
  },
  locked: {
    badge: 'Dikunci · menunggu Admin',
    action: 'Lihat keranjang',
    cart: (visit) =>
      `Keranjang: ${visit.packages} kemasan · ${visit.products} produk · menunggu Admin`,
  },
  finalized: {
    badge: 'Selesai',
    action: 'Lihat keranjang',
    cart: () => 'Sudah difinalisasi Admin',
  },
};
const ORDER = ['empty', 'open', 'locked', 'finalized'];
// New look (Pengaturan perusahaan → beranda baru): carts already started come first, then the
// ones still empty; locked and finalized carts are done for the day and sink to the bottom.
const ROUTE_ORDER = ['open', 'empty', 'locked', 'finalized'];
const isDone = (state) => state === 'locked' || state === 'finalized';
const stateOf = (store) => (STATES[store.visit?.status] ? store.visit.status : 'empty');
const FILTERS = [
  { id: 'all', label: 'Semua' },
  { id: 'empty', label: 'Belum diisi' },
  { id: 'open', label: 'Sedang diisi' },
  { id: 'locked', label: 'Dikunci' },
  { id: 'finalized', label: 'Selesai', hideWhenEmpty: true },
];

function PinIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none">
      <path
        d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <circle cx="12" cy="9.5" r="2.5" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}
function ChatIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
      <path
        d="M4 20l1.3-3.9A8 8 0 1 1 8 19l-4 1Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function scheduleText(schedule) {
  return schedule
    ? weekdays[schedule.weekday] +
        ' · ' +
        (schedule.intervalWeeks === 2 ? 'Dua mingguan' : 'Mingguan')
    : 'Jadwal belum ditetapkan';
}

/**
 * New look of a visit day: a numbered route (done carts ticked) beside one focus panel for the
 * picked store. On phones the panel sits above the route and every stop carries its own action.
 */
function VisitRoute({ stores, visitDate, readOnly, loading, onChoose }) {
  const [picked, setPicked] = useState('');
  const current = stores.find((store) => !isDone(stateOf(store)));
  const focus = stores.find((store) => store.id === picked) || current || stores[0];
  if (!focus) return null;
  const go = (store) => {
    const state = STATES[stateOf(store)];
    return (
      !readOnly && (
        <button
          type="button"
          className={
            'sales-route-go' + (state.primary || stateOf(store) === 'open' ? ' is-primary' : '')
          }
          disabled={loading}
          aria-label={state.action + ' ' + store.storeName}
          onClick={() => void onChoose?.(store, visitDate)}
        >
          {state.action} <span aria-hidden="true">→</span>
        </button>
      )
    );
  };
  const focusState = stateOf(focus);
  const focusLabel = isDone(focusState)
    ? STATES[focusState].badge
    : focus === current
      ? 'Sekarang'
      : STATES[focusState].badge;
  const wa = whatsAppHref(focus.phone);
  return (
    <div className="sales-route-layout">
      <ol className="sales-route" aria-label="Urutan kunjungan">
        {stores.map((store, index) => {
          const state = stateOf(store);
          const done = isDone(state);
          const now = store === current;
          const badge = done ? 'Selesai' : now ? 'Sekarang' : STATES[state].badge;
          return (
            <li
              key={store.id}
              className={
                'sales-stop is-' + state + (done ? ' is-done' : '') + (now ? ' is-current' : '')
              }
            >
              <span className="sales-stop-mark" aria-hidden="true">
                {done ? '✓' : index + 1}
              </span>
              <div className="sales-stop-card">
                <button
                  type="button"
                  className="sales-stop-pick"
                  aria-pressed={store === focus}
                  onClick={() => setPicked(store.id)}
                >
                  <span className="sales-stop-head">
                    <strong>{store.storeName}</strong>
                    <small>{store.storeCode}</small>
                  </span>
                  {store.address && (
                    <span className="sales-stop-line sales-stop-address">{store.address}</span>
                  )}
                  <span className="sales-stop-line">{STATES[state].cart(store.visit)}</span>
                  <span className="sales-stop-badge">{badge}</span>
                </button>
                {!done && <div className="sales-stop-actions">{go(store)}</div>}
              </div>
            </li>
          );
        })}
      </ol>
      <aside className="sales-focus" aria-label={'Toko dipilih: ' + focus.storeName}>
        <p className={'sales-focus-label is-' + (focus === current ? 'current' : focusState)}>
          {focusLabel}
        </p>
        <h3>{focus.storeName}</h3>
        <p className="sales-focus-meta">
          {focus.storeCode}
          {focus.address ? ' · ' + focus.address : ''}
        </p>
        <div className="sales-focus-facts">
          <span>
            <small>Jadwal</small>
            {scheduleText(focus.deliverySchedule)}
          </span>
          <span>
            <small>Dikirim</small>
            {weekdayOf(visitDate)}, {dateLabel(visitDate, { day: 'numeric', month: 'long' })}
          </span>
        </div>
        <p className={'sales-focus-cart is-' + focusState}>
          {STATES[focusState].cart(focus.visit)}
        </p>
        {go(focus)}
        {wa && (
          <a
            className="sales-focus-wa"
            href={wa}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={'WhatsApp ' + focus.storeName}
          >
            <ChatIcon />
            <span>Chat toko di WhatsApp</span>
          </a>
        )}
      </aside>
    </div>
  );
}

/**
 * Sales visit board: day tabs with counts, today's progress, status filters and one card
 * per store with the next step for its cart. Used on the Sales home and, read only, in the
 * Owner/Admin preview. Stores and counts come from the server, already scoped to the Sales.
 */
export default function SalesVisitBoard({
  shared,
  onChoose,
  onRegister,
  readOnly = false,
  headingLevel = 1,
}) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const fresh = useCompany().profile.newHome === true;
  const [today] = useState(wibToday);
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, index));
  const [visitDate, setVisitDate] = useState(today);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [result, setResult] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const readId = useRef(0);
  const assigned = shared.stores || emptyResult;

  // Depend on the function, not on `shared`: that object is new on every parent render.
  const readSummary = shared.visitSummary;
  useEffect(() => {
    if (!readSummary) return;
    let alive = true;
    readSummary(today).then(
      (data) => alive && setSummary(Array.isArray(data?.days) ? data.days : null),
      () => alive && setSummary(null),
    );
    return () => {
      alive = false;
    };
  }, [readSummary, today]);

  const load = async (date, page = 1, text = query) => {
    const id = ++readId.current;
    setLoading(true);
    try {
      const data = date
        ? await shared.storesOn(date, text.trim(), page)
        : await shared.findStores(text.trim(), page);
      if (id !== readId.current) return;
      setResult(data || emptyResult);
      setError('');
    } catch (failure) {
      if (id !== readId.current) return;
      setResult(emptyResult);
      setError(failure?.message || 'Daftar kunjungan belum dapat dimuat.');
    } finally {
      if (id === readId.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(visitDate);
    // Reload when the day changes; searching reloads through the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitDate]);

  const choose = (date) => {
    setFilter('all');
    setVisitDate(date);
  };
  const view = (visitDate ? result : result || assigned) || emptyResult;
  const order = fresh ? ROUTE_ORDER : ORDER;
  const stores = visitDate
    ? [...view.stores].sort((a, b) => order.indexOf(stateOf(a)) - order.indexOf(stateOf(b)))
    : view.stores;
  const counts = Object.fromEntries(
    FILTERS.map(({ id }) => [
      id,
      id === 'all' ? stores.length : stores.filter((store) => stateOf(store) === id).length,
    ]),
  );
  const shown = filter === 'all' ? stores : stores.filter((store) => stateOf(store) === filter);
  const daySummary = summary?.find((item) => item.date === visitDate);
  const total = daySummary?.total ?? view.total;
  const filled = daySummary?.filled ?? stores.filter((store) => stateOf(store) !== 'empty').length;
  const tabs = [...days, ''];
  // New look only: with no store assigned at all, eight tabs of "0 toko" say nothing.
  const unassigned =
    fresh && shared.stores?.total === 0 && !query && !summary?.some((day) => day.total > 0);
  const nextDay =
    fresh && visitDate && summary
      ? summary.find((day) => day.date > visitDate && day.total > 0)
      : null;

  return (
    <section
      className={
        'sales-board' + (fresh ? ' sales-board--glass' : '') + (readOnly ? ' is-read-only' : '')
      }
      aria-labelledby="sales-board-title"
    >
      <header className="sales-board-hero">
        <div className="sales-board-intro">
          <p className="sales-board-kicker">AREA SALES BAM</p>
          <Heading id="sales-board-title">Jadwal Kunjungan</Heading>
          <p>Pilih hari, lalu isi keranjang toko untuk tanggal pengiriman itu.</p>
          {!readOnly && onRegister && (
            <button type="button" className="sales-board-register" onClick={onRegister}>
              <span aria-hidden="true">+</span> {fresh ? 'Daftarkan toko baru' : 'Daftar toko'}
            </button>
          )}
        </div>
        {visitDate && !unassigned && (
          <div className="sales-board-progress">
            <p>
              <strong>
                {filled}/{total}
              </strong>{' '}
              keranjang sudah diisi
            </p>
            <div
              className="sales-board-progress-bar"
              role="progressbar"
              aria-label="Keranjang sudah diisi"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={filled}
            >
              <span style={{ width: total ? (filled / total) * 100 + '%' : 0 }} />
            </div>
          </div>
        )}
        <div
          className="sales-board-days"
          hidden={unassigned}
          role="tablist"
          aria-label="Hari kunjungan"
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const at = tabs.indexOf(visitDate);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : (at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            choose(tabs[next]);
            event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
          }}
        >
          {days.map((date, index) => {
            const day = summary?.find((item) => item.date === date);
            return (
              <button
                key={date}
                type="button"
                role="tab"
                aria-selected={visitDate === date}
                aria-controls="sales-board-panel"
                tabIndex={visitDate === date ? 0 : -1}
                className={fresh && day?.total === 0 ? 'is-quiet' : undefined}
                onClick={() => choose(date)}
              >
                <strong>{dayName(date, index)}</strong>
                <small>
                  {shortDate(date)}
                  {day ? ' · ' + (fresh && !day.total ? 'kosong' : day.total + ' toko') : ''}
                </small>
                {day && day.total > 0 && (
                  <span className="sales-board-dots" aria-hidden="true">
                    {Array.from({ length: Math.min(day.total, 6) }, (_, dot) => (
                      <i key={dot} className={dot < day.filled ? 'is-filled' : ''} />
                    ))}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={!visitDate}
            aria-controls="sales-board-panel"
            tabIndex={visitDate ? -1 : 0}
            onClick={() => choose('')}
          >
            <strong>Semua toko</strong>
            <small>{assigned.total ?? 0} toko</small>
          </button>
        </div>
      </header>

      <div className="sales-board-body" id="sales-board-panel" role="tabpanel">
        {unassigned && (
          <div className="sales-board-start">
            <h3>Belum ada toko yang ditugaskan ke Anda</h3>
            <p>
              Toko dan jadwal kunjungan diatur oleh Admin atau Owner BAM. Setelah ditugaskan, toko
              muncul di sini sesuai hari pengirimannya.
            </p>
            {!readOnly && onRegister && (
              <button type="button" className="sales-route-go is-primary" onClick={onRegister}>
                <span aria-hidden="true">+</span> Daftarkan toko baru
              </button>
            )}
          </div>
        )}
        <div className="sales-board-tools" hidden={unassigned}>
          <form
            className="sales-board-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              void load(visitDate, 1);
            }}
          >
            <input
              type="search"
              aria-label="Cari nama atau kode toko"
              placeholder="Cari nama atau kode toko"
              maxLength="200"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </form>
          {visitDate && (
            <div className="sales-board-filters" role="group" aria-label="Saring status keranjang">
              {FILTERS.filter((item) => !item.hideWhenEmpty || counts[item.id] > 0).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={filter === item.id}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label} <span>{counts[item.id]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <p className="sales-board-meta" role="status" hidden={unassigned}>
          {visitDate
            ? `${weekdayOf(visitDate)}, ${longDate(visitDate)} · ${total} toko · ${counts.empty} belum diisi`
            : `${view.total} toko ditugaskan · Halaman ${view.page} dari ${view.pages}`}
        </p>

        {fresh && visitDate && shown.length > 0 && (
          <VisitRoute
            // A new day or filter starts on that list's current store again.
            key={visitDate + filter}
            stores={shown}
            visitDate={visitDate}
            readOnly={readOnly}
            loading={loading}
            onChoose={onChoose}
          />
        )}
        <div className="sales-board-grid" hidden={fresh && Boolean(visitDate)}>
          {(fresh && visitDate ? [] : shown).map((store) => {
            const state = visitDate ? STATES[stateOf(store)] : null;
            const schedule = store.deliverySchedule;
            const delivery = visitDate || nextStoreDelivery(schedule, today);
            const wa = whatsAppHref(store.phone);
            return (
              <article
                key={store.id}
                className={'sales-card' + (visitDate ? ' is-' + stateOf(store) : '')}
              >
                <div className="sales-card-top">
                  <small>{store.storeCode}</small>
                  {state && <span className="sales-card-badge">{state.badge}</span>}
                </div>
                <h3>{store.storeName}</h3>
                {store.address && (
                  <p className="sales-card-address">
                    <PinIcon />
                    <span>{store.address}</span>
                  </p>
                )}
                <div className="sales-card-chips">
                  <span>
                    {schedule
                      ? weekdays[schedule.weekday] +
                        ' · ' +
                        (schedule.intervalWeeks === 2 ? 'Dua mingguan' : 'Mingguan')
                      : 'Jadwal belum ditetapkan'}
                  </span>
                  {delivery && (
                    <span>
                      Kirim {weekdayOf(delivery)},{' '}
                      {dateLabel(delivery, { day: 'numeric', month: 'long' })}
                    </span>
                  )}
                </div>
                {state && <p className="sales-card-cart">{state.cart(store.visit)}</p>}
                <div className="sales-card-actions">
                  {wa && (
                    <a
                      className="sales-card-wa"
                      href={wa}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={'WhatsApp ' + store.storeName}
                    >
                      <ChatIcon />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      className={'sales-card-go' + (!state || state.primary ? ' is-primary' : '')}
                      disabled={loading}
                      aria-label={(state ? state.action : 'Buka keranjang') + ' ' + store.storeName}
                      onClick={() => void onChoose?.(store, visitDate || undefined)}
                    >
                      {state ? state.action : 'Buka keranjang'} <span aria-hidden="true">→</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        {!shown.length && !unassigned && (
          <p className="sales-board-empty">
            {loading
              ? 'Memuat daftar toko…'
              : query
                ? 'Tidak ada toko untuk pencarian ini. Coba nama atau kode lain.'
                : filter !== 'all'
                  ? 'Tidak ada toko dengan status ini.'
                  : visitDate
                    ? 'Tidak ada toko terjadwal pada hari ini.'
                    : 'Belum ada toko yang ditugaskan. Hubungi Admin atau Owner BAM.'}
            {nextDay && !loading && !query && filter === 'all' && (
              <button
                type="button"
                className="sales-board-next"
                onClick={() => choose(nextDay.date)}
              >
                Berikutnya: {dayName(nextDay.date, days.indexOf(nextDay.date))},{' '}
                {shortDate(nextDay.date)} · {nextDay.total} toko <span aria-hidden="true">→</span>
              </button>
            )}
          </p>
        )}
        {view.pages > 1 && (
          <div className="sales-board-pagination">
            <button
              type="button"
              disabled={loading || view.page <= 1}
              onClick={() => void load(visitDate, view.page - 1)}
            >
              Sebelumnya
            </button>
            <span>
              Halaman {view.page}/{view.pages}
            </span>
            <button
              type="button"
              disabled={loading || view.page >= view.pages}
              onClick={() => void load(visitDate, view.page + 1)}
            >
              Berikutnya
            </button>
          </div>
        )}
        {(error || shared.error) && (
          <p className="shop-warning" role="alert">
            {error || shared.error}
          </p>
        )}
      </div>
    </section>
  );
}
