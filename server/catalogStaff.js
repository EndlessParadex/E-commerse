// Admin staff: an ordinary buyer account that the store owner lets into one part of Admin.
//  - "Staf katalog" (catalog): adds, edits and deletes products in Daftar produk, and adds and
//    edits (never deletes) PT pemasok, merek and kategori.
//  - "Staf piutang" (receivables): views Piutang and records payments.
// Every other Admin page, and all customer data outside Piutang, stays closed. The server, not
// the page, enforces this: see staffActor() and Catalog.save's keepMasters option.
// The table keeps its first name (catalog_staff); `kind` says which part of Admin it opens.

export const STAFF_KINDS = Object.freeze(['catalog', 'receivables']);

export const catalogStaffSchema = `CREATE TABLE IF NOT EXISTS catalog_staff (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_by TEXT NOT NULL,updated_at INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'catalog' CHECK(kind IN ('catalog','receivables'))
);`;

/** Create the table, or add `kind` to a table from before staff kinds (rows stay catalog staff). */
export function ensureStaffSchema(db) {
  db.exec(catalogStaffSchema);
  const columns = db.prepare('PRAGMA table_info(catalog_staff)').all();
  if (!columns.some((column) => column.name === 'kind'))
    db.exec(
      "ALTER TABLE catalog_staff ADD COLUMN kind TEXT NOT NULL DEFAULT 'catalog' CHECK(kind IN ('catalog','receivables'))",
    );
}

/** 'catalog', 'receivables', or '' for an active, confirmed buyer account with staff access. */
export function staffAccessOf(db, user) {
  if (!user || user.role !== 'user') return '';
  return (
    db
      .prepare(
        `SELECT c.kind FROM catalog_staff c JOIN users u ON u.id=c.user_id
         LEFT JOIN auth_account_state s ON s.user_id=u.id
         LEFT JOIN account_access a ON a.user_id=u.id
         LEFT JOIN user_contact_phones p ON p.user_id=u.id
         WHERE u.id=? AND u.role='user' AND a.disabled_at IS NULL
           AND (s.verified_at IS NOT NULL OR p.verified_at IS NOT NULL)`,
      )
      .get(user.id)?.kind || ''
  );
}

export const isCatalogStaff = (db, user) => staffAccessOf(db, user) === 'catalog';

export const CATALOG_STAFF_MESSAGE =
  'Akun staf katalog hanya bisa mengubah Daftar produk, PT pemasok, merek, dan kategori.';

// What each kind of staff may do in Admin, as an Admin. Nothing else is elevated.
// Catalog: stock levels for the product list (no customer data) and saving the catalog.
// Receivables: the Piutang list, a store's due days, and recording a payment.
const STAFF_REQUESTS = {
  catalog: [
    ['GET', '/api/admin/inventory'],
    ['PUT', '/api/admin/catalog'],
  ],
  receivables: [
    ['GET', '/api/admin/receivables'],
    ['GET', '/api/admin/receivables/terms'],
    ['POST', '/api/admin/receivables/payments'],
  ],
};

/**
 * The actor a request runs as. Staff run their own part of Admin as an Admin (catalog staff with
 * masters locked); everything else runs as the buyer account it is.
 */
export function staffActor(db, user, req, path) {
  const kind = staffAccessOf(db, user);
  if (!kind) return user;
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const allowed = STAFF_REQUESTS[kind].some(([verb, route]) => verb === method && route === path);
  if (!allowed) return user;
  return {
    ...user,
    role: 'admin',
    staffAccess: kind,
    ...(kind === 'catalog' ? { catalogStaff: true } : {}),
  };
}
