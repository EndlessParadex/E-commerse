import { useEffect, useState } from 'react';
import { accountApi } from '../components/account/accountApi';
import ConfirmDialog from '../components/shop/ConfirmDialog';
import { rupiah } from '../components/shop/shopPresentation';
import { shortOrderNumber } from '../data/orderListPresentation';
import { dueLabel } from '../data/codSettlement';
import './AdminReceivablesPage.css';

const PATH = '/api/admin/receivables';
const FILTERS = [
  ['all', 'Semua'],
  ['overdue', 'Lewat tempo'],
  ['week', 'Minggu ini'],
  ['ok', 'Aman'],
];
const digits = (value) => String(value || '').replace(/\D/g, '');

function dueText(debtor) {
  if (debtor.overdue)
    return debtor.overdueDays ? 'Lewat ' + debtor.overdueDays + ' hari' : 'Jatuh tempo hari ini';
  return 'Jatuh tempo ' + dueLabel(debtor.dueAt);
}

/** A WhatsApp chat with the reminder already written; Admin still presses send. */
function reminderLink(debtor) {
  const phone = digits(debtor.phone).replace(/^0/, '62');
  if (!phone) return '';
  const text =
    `Halo ${debtor.name}, ini dari BAM. Sisa tagihan Anda ${rupiah(debtor.balance)}` +
    (debtor.overdue
      ? `, sudah lewat jatuh tempo ${dueLabel(debtor.dueAt)}`
      : `, jatuh tempo ${dueLabel(debtor.dueAt)}`) +
    '. Terima kasih.';
  return 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text);
}

/**
 * Piutang toko: what each store still owes on COD orders delivered as "bayar sebagian" or
 * "ngutang", most urgent first. Admin records payments; only the owner changes a store's period.
 */
export default function AdminReceivablesPage() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [paying, setPaying] = useState(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [terms, setTerms] = useState(null);
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let live = true;
    accountApi(PATH)
      .then((value) => live && setData(value))
      .catch((failure) => live && setLoadError(failure.message));
    return () => {
      live = false;
    };
  }, []);
  const debtors = data?.debtors || [];
  const counts = Object.fromEntries(
    FILTERS.map(([id]) => [
      id,
      id === 'all' ? debtors.length : debtors.filter((row) => row.state === id).length,
    ]),
  );
  const needle = query.trim().toLowerCase();
  const visible = debtors.filter(
    (row) =>
      (filter === 'all' || row.state === filter) &&
      (!needle ||
        row.name.toLowerCase().includes(needle) ||
        row.code.toLowerCase().includes(needle)),
  );
  const paidAmount = Number(digits(amount));
  const payError =
    paying && amount && paidAmount > paying.balance
      ? 'Melebihi sisa utang ' + rupiah(paying.balance) + '.'
      : '';
  const openPay = (debtor) => {
    setPaying(debtor);
    setAmount('');
    setNote('');
    setError('');
  };
  const pay = async () => {
    if (busy || !paidAmount || payError) return;
    setBusy(true);
    setError('');
    try {
      const result = await accountApi(PATH + '/payments', {
        debtor: paying.key,
        amount: paidAmount,
        note: note.trim() || undefined,
      });
      setData(result);
      setNotice(
        `${rupiah(paidAmount)} dari ${paying.name} tercatat. ` +
          (result.remaining
            ? 'Sisa utang ' + rupiah(result.remaining) + '.'
            : 'Semua utang toko ini lunas.'),
      );
      setPaying(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const saveTerms = async () => {
    const value = Number(days);
    if (busy || !Number.isInteger(value)) return;
    setBusy(true);
    setError('');
    try {
      setData(
        await accountApi(PATH + '/terms', { storeId: terms.storeId, days: value }, 15000, 'PUT'),
      );
      setNotice(`Jatuh tempo ${terms.name} sekarang ${value} hari untuk utang berikutnya.`);
      setTerms(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const totals = data?.totals;
  return (
    <section className="receivables" aria-labelledby="receivables-title">
      <div className="bam-hero receivables-hero">
        <div>
          <span className="bam-hero-kicker">
            <span className="bam-live-dot" aria-hidden="true" />
            Tagihan · piutang toko
          </span>
          <h2 id="receivables-title" className="bam-num">
            {totals ? rupiah(totals.balance) + ' belum dibayar' : 'Memuat piutang…'}
          </h2>
          <p>
            {totals
              ? totals.debtors
                ? `Dari ${totals.debtors} toko · diperbarui setiap ada pembayaran`
                : 'Semua pesanan COD sudah lunas.'
              : 'Mengambil data terbaru…'}
          </p>
        </div>
        {totals && totals.debtors > 0 && (
          <div className="receivables-hero-chips">
            <span className="bam-hero-chip">
              <strong className="bam-num">{rupiah(totals.overdueBalance)}</strong>
              <small>lewat jatuh tempo · {totals.overdueDebtors} toko</small>
            </span>
            <span className="bam-hero-chip">
              <strong className="bam-num">{rupiah(totals.weekBalance)}</strong>
              <small>jatuh tempo minggu ini · {totals.weekDebtors} toko</small>
            </span>
          </div>
        )}
      </div>

      {loadError && (
        <p className="shop-warning" role="alert">
          {loadError}
        </p>
      )}
      {notice && (
        <p className="admin-save-notice" role="status">
          ✓ {notice}
        </p>
      )}

      {debtors.length > 0 && (
        <div className="receivables-toolbar">
          <label htmlFor="receivables-search" className="visually-hidden">
            Cari toko
          </label>
          <input
            id="receivables-search"
            type="search"
            className="bam-glass"
            placeholder="Cari nama atau kode toko"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="receivables-filters" role="group" aria-label="Saring piutang">
            {FILTERS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                className={'is-' + id + (filter === id ? ' is-active' : '')}
                onClick={() => setFilter(id)}
              >
                {label} <span className="bam-num">{counts[id]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {data && debtors.length === 0 && (
        <div className="bam-glass receivables-empty">
          <span className="bam-icon-tile" data-tone="ok" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24">
              <path
                d="M5 12l5 5 9-10"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <strong>Tidak ada piutang</strong>
            <p>
              Utang muncul di sini saat Admin memilih &quot;Bayar sebagian&quot; atau &quot;Ngutang
              semua&quot; ketika menyelesaikan pesanan COD.
            </p>
          </div>
        </div>
      )}

      {visible.length > 0 && (
        <ul className="receivables-list">
          {visible.map((debtor) => {
            const wa = reminderLink(debtor);
            return (
              <li key={debtor.key} className="bam-glass receivables-row">
                <div className="receivables-who">
                  <strong>{debtor.name}</strong>
                  {debtor.code && <span className="bam-num">{debtor.code}</span>}
                </div>
                <div className="receivables-amount">
                  <strong className="bam-num">{rupiah(debtor.balance)}</strong>
                  <span>{debtor.orders.length} pesanan</span>
                </div>
                <span className={'receivables-due is-' + debtor.state}>
                  <span aria-hidden="true" />
                  {dueText(debtor)}
                </span>
                <div className="receivables-terms">
                  {debtor.storeId && data.canEditTerms ? (
                    <button
                      type="button"
                      className="receivables-link"
                      onClick={() => {
                        setTerms(debtor);
                        setDays(String(debtor.creditDays));
                        setError('');
                      }}
                    >
                      {debtor.creditDays} hari · ubah
                    </button>
                  ) : (
                    <span>{debtor.creditDays} hari</span>
                  )}
                </div>
                <div className="receivables-actions">
                  {wa && (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noreferrer"
                      className="receivables-wa"
                      aria-label={'Ingatkan ' + debtor.name + ' lewat WhatsApp'}
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M4 20l1.3-3.9A8 8 0 1 1 8 19z"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </a>
                  )}
                  <button
                    type="button"
                    className="bam-future-button"
                    onClick={() => openPay(debtor)}
                  >
                    Catat pembayaran
                  </button>
                </div>
                <details className="receivables-orders">
                  <summary>Lihat pesanan</summary>
                  <ul>
                    {debtor.orders.map((order) => (
                      <li key={order.id}>
                        <span className="bam-num" title={order.id}>
                          {shortOrderNumber(order.id)}
                        </span>
                        <span>
                          sisa <strong className="bam-num">{rupiah(order.balance)}</strong> dari{' '}
                          {rupiah(order.total)}
                        </span>
                        <span>jatuh tempo {dueLabel(order.dueAt)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {debtors.length > 0 && visible.length === 0 && (
        <p className="receivables-none">Tidak ada toko yang cocok dengan pencarian ini.</p>
      )}
      {debtors.length > 0 && (
        <p className="receivables-foot">
          Pembayaran dicatat ke pesanan yang paling dulu jatuh tempo. Toko yang lewat tempo tetap
          bisa memesan.
        </p>
      )}

      {paying && (
        <ConfirmDialog
          busy={busy}
          danger={false}
          error={error}
          title={'Catat pembayaran ' + paying.name}
          confirmLabel={paidAmount ? 'Catat ' + rupiah(paidAmount) : 'Catat pembayaran'}
          confirmDisabled={!paidAmount || Boolean(payError)}
          onConfirm={pay}
          onClose={() => setPaying(null)}
        >
          <p>
            Sisa utang <strong className="bam-num">{rupiah(paying.balance)}</strong> dari{' '}
            {paying.orders.length} pesanan.
          </p>
          <div className="receivables-quick">
            <button type="button" onClick={() => setAmount(paying.balance.toLocaleString('id-ID'))}>
              Lunasi semua
            </button>
          </div>
          <label htmlFor="receivables-amount">
            Uang yang diterima (Rp)
            <input
              id="receivables-amount"
              inputMode="numeric"
              autoComplete="off"
              value={amount}
              disabled={busy}
              aria-invalid={Boolean(payError)}
              onChange={(event) => {
                const value = digits(event.target.value);
                setAmount(value ? Number(value).toLocaleString('id-ID') : '');
                setError('');
              }}
            />
          </label>
          {payError && (
            <p className="shop-warning" role="alert">
              {payError}
            </p>
          )}
          {paidAmount > 0 && !payError && (
            <p>
              Sisa setelah ini:{' '}
              <strong className="bam-num">{rupiah(paying.balance - paidAmount)}</strong>
            </p>
          )}
          <label htmlFor="receivables-note">
            Catatan (opsional)
            <input
              id="receivables-note"
              maxLength={200}
              value={note}
              disabled={busy}
              placeholder="Contoh: dibayar tunai saat kunjungan Sales"
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </ConfirmDialog>
      )}

      {terms && (
        <ConfirmDialog
          busy={busy}
          danger={false}
          error={error}
          title={'Jatuh tempo ' + terms.name}
          confirmLabel="Simpan"
          confirmDisabled={!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 120}
          onConfirm={saveTerms}
          onClose={() => setTerms(null)}
        >
          <p>Berlaku untuk utang berikutnya. Jatuh tempo utang yang sudah ada tidak berubah.</p>
          <label htmlFor="receivables-days">
            Lama waktu bayar (1–120 hari)
            <input
              id="receivables-days"
              inputMode="numeric"
              value={days}
              disabled={busy}
              onChange={(event) => setDays(digits(event.target.value).slice(0, 3))}
            />
          </label>
        </ConfirmDialog>
      )}
    </section>
  );
}
