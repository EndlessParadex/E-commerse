import { useCallback, useEffect, useMemo, useState } from 'react';
import { accountApi } from '../components/account/accountApi';
import SalesVisitBoard from '../components/shop/SalesVisitBoard';
import './AdminSalesPreviewPage.css';

const storesPath = (salesId, { date = '', query = '', page = 1 } = {}) =>
  '/api/b2b/stores?page=' +
  page +
  '&q=' +
  encodeURIComponent(query) +
  '&sales=' +
  encodeURIComponent(salesId) +
  (date ? '&date=' + encodeURIComponent(date) : '');

/**
 * Owner/Admin see a Sales home exactly as that Sales does: visit days, assigned stores
 * and cart state. Read only: no login as the Sales, and no cart changes from here.
 * Access is enforced by the server (staff only, appointed Sales only).
 */
export default function AdminSalesPreviewPage() {
  const [sales, setSales] = useState(null);
  const [salesId, setSalesId] = useState('');
  const [assigned, setAssigned] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    accountApi('/api/b2b/sales').then(
      (data) => {
        if (!alive) return;
        const list = Array.isArray(data.sales) ? data.sales : [];
        setSales(list);
        setSalesId((current) => current || list[0]?.id || '');
      },
      (failure) => alive && setError(failure.message),
    );
    return () => {
      alive = false;
    };
  }, []);
  const findStores = useCallback(
    async (query = '', page = 1) => {
      if (!salesId) return null;
      try {
        const data = await accountApi(storesPath(salesId, { query, page }));
        setAssigned(data);
        return data;
      } catch (failure) {
        setError(failure.message);
        return null;
      }
    },
    [salesId],
  );
  useEffect(() => {
    if (!salesId) return;
    let alive = true;
    accountApi(storesPath(salesId)).then(
      (data) => alive && setAssigned(data),
      (failure) => alive && setError(failure.message),
    );
    return () => {
      alive = false;
    };
  }, [salesId]);
  const storesOn = useCallback(
    (date, query = '', page = 1) => accountApi(storesPath(salesId, { date, query, page })),
    [salesId],
  );
  const visitSummary = useCallback(
    (from) =>
      accountApi(
        '/api/b2b/visit-summary?from=' +
          encodeURIComponent(from) +
          '&sales=' +
          encodeURIComponent(salesId),
      ),
    [salesId],
  );
  const preview = useMemo(
    () => ({
      role: 'sales',
      stores: assigned || { stores: [], total: 0, page: 1, pages: 1 },
      selection: {},
      storesOn,
      visitSummary,
      findStores,
      busy: false,
      reading: false,
      uncertain: false,
      error: '',
    }),
    [assigned, storesOn, visitSummary, findStores],
  );
  const chosen = sales?.find((item) => item.id === salesId);

  if (error && !sales)
    return (
      <p className="shop-warning" role="alert">
        {error}
      </p>
    );
  if (!sales) return <p role="status">Memuat daftar Sales…</p>;
  if (!sales.length)
    return (
      <div className="sales-preview-empty">
        <p>Belum ada Sales yang ditunjuk.</p>
        <a href="#/admin/toko-sales">Tunjuk Sales di Toko &amp; Sales →</a>
      </div>
    );
  return (
    <section className="sales-preview" aria-label="Pratinjau tampilan Sales">
      <div className="sales-preview-toolbar">
        <label htmlFor="sales-preview-select">Lihat tampilan Sales</label>
        <select
          id="sales-preview-select"
          value={salesId}
          onChange={(event) => {
            // The previous Sales list must not show under the new name while loading.
            setAssigned(null);
            setSalesId(event.target.value);
          }}
        >
          {sales.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.assignedStores} toko
            </option>
          ))}
        </select>
      </div>
      <p className="sales-preview-notice" role="status">
        <strong>Mode pratinjau</strong> · tampilan {chosen?.name || 'Sales'} · hanya lihat.
        Keranjang hanya dapat diisi oleh Sales itu sendiri.
      </p>
      {error && (
        <p className="shop-warning" role="alert">
          {error}
        </p>
      )}
      <div className="sales-preview-frame">
        <SalesVisitBoard key={salesId} shared={preview} readOnly headingLevel={2} />
      </div>
    </section>
  );
}
