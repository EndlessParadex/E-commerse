import { useState } from 'react';
import { rupiah } from '../shop/shopPresentation';
import { DAY_MS, DEFAULT_CREDIT_DAYS, dueLabel, receivedFromForm } from '../../data/codSettlement';
import './CodSettlementFields.css';

const MODES = [
  ['paid', 'Lunas'],
  ['part', 'Bayar sebagian'],
  ['debt', 'Ngutang semua'],
];

/**
 * "Barang sampai" for a COD order: how much the driver actually received. The rest becomes the
 * store's debt, due after the credit period.
 */
export default function CodSettlementFields({
  total,
  value,
  onChange,
  disabled,
  creditDays = DEFAULT_CREDIT_DAYS,
}) {
  // The due date shown is counted from when the dialog opened, like the server counts it on save.
  const [now] = useState(() => Date.now());
  const { received, error } = receivedFromForm(total, value);
  const debt = received === null ? null : total - received;
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="cod-settle">
      <div className="cod-settle-total">
        <span>Total tagihan</span>
        <strong className="bam-num">{rupiah(total)}</strong>
      </div>
      <div className="cod-settle-modes" role="group" aria-label="Cara bayar saat barang sampai">
        {MODES.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value.mode === mode}
            className={value.mode === mode ? 'is-active' : ''}
            disabled={disabled}
            onClick={() => set({ mode })}
          >
            {label}
          </button>
        ))}
      </div>
      {value.mode === 'part' && (
        <label htmlFor="cod-settle-amount" className="cod-settle-amount">
          Uang yang diterima sopir
          <span>
            <span aria-hidden="true">Rp</span>
            <input
              id="cod-settle-amount"
              inputMode="numeric"
              autoComplete="off"
              value={value.amount}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'cod-settle-error' : undefined}
              onChange={(event) => {
                const digits = event.target.value.replace(/\D/g, '');
                set({ amount: digits ? Number(digits).toLocaleString('id-ID') : '' });
              }}
            />
          </span>
        </label>
      )}
      {error && (
        <p id="cod-settle-error" className="shop-warning" role="alert">
          {error}
        </p>
      )}
      {debt !== null && (
        <dl className="cod-settle-summary">
          <div>
            <dt>Dibayar sekarang</dt>
            <dd className="bam-num">{rupiah(received)}</dd>
          </div>
          <div>
            <dt>Jadi utang</dt>
            <dd className={'bam-num ' + (debt > 0 ? 'is-debt' : 'is-clear')}>{rupiah(debt)}</dd>
          </div>
          {debt > 0 && (
            <div>
              <dt>Jatuh tempo</dt>
              <dd>
                {dueLabel(now + creditDays * DAY_MS)} · {creditDays} hari
              </dd>
            </div>
          )}
        </dl>
      )}
      {debt > 0 && (
        <label htmlFor="cod-settle-note">
          Catatan (opsional)
          <input
            id="cod-settle-note"
            maxLength={200}
            value={value.note}
            disabled={disabled}
            placeholder="Contoh: sisanya dibayar saat kunjungan Sales berikutnya"
            onChange={(event) => set({ note: event.target.value })}
          />
        </label>
      )}
    </div>
  );
}
