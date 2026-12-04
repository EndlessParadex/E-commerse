import { useEffect } from 'react';
import { useDelivery } from '../../state/useDelivery';
import { canOpenAdmin, isCatalogStaff, setCatalogStaffAdminMode } from '../../state/catalogStaff';

export default function AdminAccess({ children }) {
  const { user, authLoading, authError } = useDelivery();
  const staff = !authLoading && isCatalogStaff(user);
  // Catalog staff: Admin requests are marked (and changes outside the catalog stopped) from the
  // first render, before any page starts loading. Turned off again when Admin closes.
  setCatalogStaffAdminMode(staff);
  useEffect(() => {
    setCatalogStaffAdminMode(staff);
    return () => setCatalogStaffAdminMode(false);
  }, [staff]);
  if (authLoading)
    return (
      <div className="shop-page" role="status">
        Memeriksa akses admin…
      </div>
    );
  if (!canOpenAdmin(user))
    return (
      <div className="shop-page">
        <h1>{user ? 'Akses admin diperlukan' : 'Masuk sebagai admin'}</h1>
        <p>
          {authError ||
            (user
              ? 'Akun ini belum memiliki izin untuk mengelola katalog.'
              : 'Gunakan akun admin untuk mengelola produk dan pemasok.')}
        </p>
        <a className="shop-primary" href="#/login">
          Masuk
        </a>{' '}
        <a href="#/">Kembali ke toko</a>
      </div>
    );
  return children;
}
