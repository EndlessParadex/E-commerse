import { useEffect, useRef, useState } from 'react';
import BelitungAddressFields from '../account/BelitungAddressFields';
import './SalesStoreSignup.css';

const emptyValues = {
  storeName: '',
  ownerName: '',
  phone: '',
  jalan: '',
  desa: '',
  password: '',
  passwordAgain: '',
  salesPassword: '',
};
// Form fields in page order → their input ids, to bring the first error into view.
const fieldIds = {
  storeName: 'store-name',
  ownerName: 'owner-name',
  phone: 'phone',
  jalan: 'jalan',
  desa: 'desa',
  password: 'password',
  passwordAgain: 'password-again',
  salesPassword: 'sales-password',
};
// On a phone the submit button is far below most fields: show the first error, not nothing.
const firstErrorId = (next) => {
  const first = Object.keys(fieldIds).find((key) => next[key]);
  return first ? 'signup-' + fieldIds[first] : null;
};
// Server field names → the inputs that show them.
const serverField = {
  storeName: 'storeName',
  name: 'ownerName',
  phone: 'phone',
  password: 'password',
  street: 'jalan',
  villageCode: 'desa',
};

/**
 * A Sales registers a new store with its owner on the spot. The owner types their own
 * password (the Sales never needs it); the Sales confirms with their own password so that
 * nobody holding an unlocked phone can add stores. The Owner sets the visit day later.
 */
export default function SalesStoreSignup({ onDone, onCancel }) {
  const [values, setValues] = useState(emptyValues);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  // Focus waits until the form is enabled again (a disabled input cannot take focus).
  const focusAfter = useRef(null);
  useEffect(() => {
    if (busy || !focusAfter.current) return;
    const input = document.getElementById(focusAfter.current);
    focusAfter.current = null;
    input?.focus();
    input?.scrollIntoView?.({ block: 'center' });
  });
  const showFirstError = (next) => {
    focusAfter.current = firstErrorId(next);
  };
  const update = (field, value) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };
  const input = (name, label, props = {}) => (
    <div className="signup-field">
      <label htmlFor={'signup-' + props.id}>{label}</label>
      <input
        id={'signup-' + props.id}
        value={values[name]}
        disabled={busy}
        onChange={(event) => update(name, event.target.value)}
        aria-invalid={Boolean(errors[name])}
        aria-describedby={
          [
            props.hint ? `signup-${props.id}-hint` : '',
            errors[name] ? `signup-${props.id}-error` : '',
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
        {...props.attrs}
      />
      {props.hint && (
        <p className="signup-hint" id={`signup-${props.id}-hint`}>
          {props.hint}
        </p>
      )}
      {errors[name] && (
        <p className="signup-error" id={`signup-${props.id}-error`}>
          {errors[name]}
        </p>
      )}
    </div>
  );

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (values.password !== values.passwordAgain) {
      const next = { passwordAgain: 'Kata sandi tidak sama. Minta pemilik toko mengetik ulang.' };
      setErrors(next);
      showFirstError(next);
      return;
    }
    if (!values.salesPassword) {
      const next = { salesPassword: 'Masukkan kata sandi akun Sales Anda.' };
      setErrors(next);
      showFirstError(next);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/b2b/sales/stores', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          storeName: values.storeName.trim(),
          ownerName: values.ownerName.trim(),
          phone: values.phone.trim(),
          street: values.jalan,
          villageCode: values.desa,
          password: values.password,
          currentPassword: values.salesPassword,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const next = {};
        for (const [key, message] of Object.entries(payload?.errors || {}))
          next[serverField[key] || (key === 'form' ? 'form' : key)] = message;
        // 401/429 from the password check belong to the Sales password field; the hourly
        // store limit (too_many_stores) is a general message.
        if (
          payload?.error !== 'too_many_stores' &&
          (response.status === 401 || response.status === 429)
        )
          next.salesPassword = next.form || 'Kata sandi Sales tidak sesuai.';
        else if (!Object.keys(next).length)
          next.form = 'Toko belum dapat didaftarkan. Periksa koneksi lalu coba lagi.';
        if (next.salesPassword) delete next.form;
        setErrors(next);
        showFirstError(next);
        return;
      }
      setCreated(payload.store);
      onDone?.(payload.store);
    } catch {
      setErrors({ form: 'Toko belum dapat didaftarkan. Periksa koneksi lalu coba lagi.' });
    } finally {
      // The Sales password is never kept between attempts.
      setValues((current) => ({ ...current, salesPassword: '' }));
      setBusy(false);
    }
  };

  if (created)
    return (
      <section className="sales-signup is-done" aria-labelledby="sales-signup-title">
        <h2 id="sales-signup-title">Toko berhasil didaftarkan</h2>
        <p>
          <strong>{created.storeName}</strong> · {created.storeCode}
        </p>
        <p>
          Pemilik toko sudah bisa masuk dengan nomor HP dan kata sandi yang tadi diketik. Toko ini
          muncul di tab <strong>Semua toko</strong>; jadwal kunjungannya diatur oleh Owner.
        </p>
        <div className="sales-signup-actions">
          <button
            type="button"
            className="sales-signup-secondary"
            onClick={() => {
              setCreated(null);
              setValues(emptyValues);
            }}
          >
            Daftar toko lain
          </button>
          <button type="button" className="sales-signup-primary" onClick={onCancel}>
            Kembali ke jadwal
          </button>
        </div>
      </section>
    );

  return (
    <section className="sales-signup" aria-labelledby="sales-signup-title">
      <header className="sales-signup-heading">
        <div>
          <p className="sales-signup-kicker">AREA SALES BAM</p>
          <h2 id="sales-signup-title">Daftar toko baru</h2>
          <p>Toko dan akun pemiliknya langsung aktif dan ditugaskan kepada Anda.</p>
        </div>
        {onCancel && (
          <button type="button" className="sales-signup-secondary" onClick={onCancel}>
            ← Kembali
          </button>
        )}
      </header>
      <form onSubmit={submit} noValidate>
        <fieldset>
          <legend>1. Toko</legend>
          {input('storeName', 'Nama toko', {
            id: 'store-name',
            attrs: { maxLength: 100, autoComplete: 'organization', placeholder: 'Toko Sinar Jaya' },
          })}
        </fieldset>
        <fieldset>
          <legend>2. Pemilik toko</legend>
          {input('ownerName', 'Nama pemilik', {
            id: 'owner-name',
            attrs: { maxLength: 100, autoComplete: 'off' },
          })}
          {input('phone', 'Nomor HP / WhatsApp pemilik', {
            id: 'phone',
            hint: 'Dipakai pemilik untuk masuk, dan sebagai nomor WhatsApp toko.',
            attrs: { type: 'tel', inputMode: 'tel', maxLength: 20, placeholder: '0812xxxxxxxx' },
          })}
        </fieldset>
        <fieldset>
          <legend>3. Alamat toko</legend>
          <BelitungAddressFields
            idPrefix="signup"
            value={values}
            errors={errors}
            disabled={busy}
            onChange={update}
            classes={{ field: 'signup-field', error: 'signup-error', hint: 'signup-hint' }}
          />
        </fieldset>
        <fieldset className="is-owner-password">
          <legend>4. Kata sandi pemilik</legend>
          <p className="signup-hint">
            Serahkan HP kepada pemilik toko untuk mengetik kata sandinya sendiri.
          </p>
          {input('password', 'Kata sandi', {
            id: 'password',
            hint: 'Minimal 8 karakter.',
            attrs: { type: 'password', autoComplete: 'new-password', maxLength: 128 },
          })}
          {input('passwordAgain', 'Ulangi kata sandi', {
            id: 'password-again',
            attrs: { type: 'password', autoComplete: 'new-password', maxLength: 128 },
          })}
        </fieldset>
        <fieldset className="is-sales-confirm">
          <legend>5. Konfirmasi Sales</legend>
          {input('salesPassword', 'Kata sandi akun Sales Anda', {
            id: 'sales-password',
            hint: 'Agar orang lain tidak bisa menambahkan toko dari HP Anda.',
            attrs: { type: 'password', autoComplete: 'current-password', maxLength: 128 },
          })}
        </fieldset>
        {errors.form && (
          <p className="signup-error is-form" role="alert">
            {errors.form}
          </p>
        )}
        <button type="submit" className="sales-signup-primary" disabled={busy}>
          {busy ? 'Mendaftarkan…' : 'Daftarkan toko'}
        </button>
      </form>
    </section>
  );
}
