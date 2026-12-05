// How a cash-on-delivery order was settled when the goods arrived: paid in full, partly paid with
// the rest owed, or owed entirely. Shared by the server (which records it) and the pages (which
// show it), so both read the same order fields the same way.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CREDIT_DAYS = 14;

/** Validate the cash the driver received; returns an error message, or '' when it is usable. */
export function receivedError(total, received) {
  if (!Number.isSafeInteger(received)) return 'Isi uang yang diterima dalam rupiah tanpa koma.';
  if (received < 0) return 'Uang yang diterima tidak boleh minus.';
  if (received > total) return 'Uang yang diterima melebihi total pesanan.';
  return '';
}

/** The settlement a received amount produces: what is owed and when it falls due. */
export function settleCOD(total, received, time, creditDays = DEFAULT_CREDIT_DAYS) {
  const balance = total - received;
  if (balance === 0) return { status: 'paid', received, balance: 0 };
  return {
    status: 'credit',
    received,
    balance,
    creditDays,
    dueAt: time + creditDays * DAY_MS,
  };
}

/** Outstanding credit on an order, or null when nothing is owed. */
export function orderCredit(order, now = Date.now()) {
  const payment = order?.payment;
  if (payment?.status !== 'credit' || !(payment.balance > 0)) return null;
  const overdueDays = Math.floor((now - payment.dueAt) / DAY_MS);
  return {
    received: payment.received || 0,
    balance: payment.balance,
    dueAt: payment.dueAt,
    overdue: now > payment.dueAt,
    overdueDays: Math.max(0, overdueDays),
  };
}

/**
 * Read the Admin's "barang sampai" form: mode 'paid' (lunas), 'part' (bayar sebagian, amount
 * typed) or 'debt' (ngutang semua). Returns the rupiah received, or an error to show.
 */
export function receivedFromForm(total, form) {
  if (form.mode === 'paid') return { received: total, error: '' };
  if (form.mode === 'debt') return { received: 0, error: '' };
  const digits = String(form.amount ?? '').replace(/\D/g, '');
  if (!digits) return { received: null, error: 'Isi uang yang diterima sopir.' };
  const received = Number(digits);
  const error = receivedError(total, received);
  if (error) return { received: null, error };
  return { received, error: '' };
}

/** A due date as a day, e.g. "9 Des" (with the year when it is not this year). */
export function dueLabel(value, now = Date.now()) {
  const date = new Date(value);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}
