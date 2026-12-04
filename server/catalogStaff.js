// "Staf katalog": an ordinary buyer account that the store owner lets into Admin. It may add, edit
// and delete products in Daftar produk, and view Stok, Banner and Promo. Pages with customer data
// are closed to it. The server, not the page, enforces this: see staffActor() and Catalog.save's
// lockMasters option.

export const catalogStaffSchema = `CREATE TABLE IF NOT EXISTS catalog_staff (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_by TEXT NOT NULL,updated_at INTEGER NOT NULL
);`;

export const CATALOG_STAFF_MESSAGE =
  'Akun staf katalog hanya bisa melihat halaman ini. Perubahan hanya bisa dilakukan di Daftar produk.';

/** True when `user` is an active, confirmed buyer account with catalog staff access. */
export function isCatalogStaff(db, user) {
  if (!user || user.role !== 'user') return false;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM catalog_staff c JOIN users u ON u.id=c.user_id
         LEFT JOIN auth_account_state s ON s.user_id=u.id
         LEFT JOIN account_access a ON a.user_id=u.id
         LEFT JOIN user_contact_phones p ON p.user_id=u.id
         WHERE u.id=? AND u.role='user' AND a.disabled_at IS NULL
           AND (s.verified_at IS NOT NULL OR p.verified_at IS NOT NULL)`,
      )
      .get(user.id),
  );
}

// The Admin reads catalog staff need for Daftar produk, Stok, Banner and Promo. Nothing here
// carries customer data: orders, accounts, approvals, receivables, stores, carts, deliveries
// and reviews stay with Admin and the owner (they would otherwise see every buyer's name,
// phone number and address).
export const STAFF_READ_PATHS = Object.freeze([
  '/api/admin/inventory',
  '/api/admin/banners',
  '/api/admin/promotions',
]);

/**
 * The actor a request runs as. Catalog staff read the catalog pages of Admin as an Admin and
 * save the catalog as an Admin (masters locked); everything else runs as the buyer account it is.
 */
export function staffActor(db, user, req, path) {
  if (!isCatalogStaff(db, user)) return user;
  const method = req.method;
  const read = (method === 'GET' || method === 'HEAD') && STAFF_READ_PATHS.includes(path);
  const catalogWrite = method === 'PUT' && path === '/api/admin/catalog';
  if (!read && !catalogWrite) return user;
  return { ...user, role: 'admin', catalogStaff: true };
}
