// Admin staff (see server/catalogStaff.js): a buyer account the owner lets into one part of Admin.
// "Staf katalog" works on Daftar produk and adds or edits PT pemasok, merek and kategori;
// "Staf piutang" works on Piutang. On Admin pages their
// requests are marked as Admin reads, and changes outside their part are stopped here with a
// clear message. The server enforces the same rules.

export const CATALOG_STAFF_MESSAGE =
  'Akun staf hanya bisa membuka bagian Admin yang diizinkan Pemilik.';

const STAFF_KINDS = ['catalog', 'receivables'];

/** 'catalog', 'receivables', or '' (not staff; full Admins are not staff). */
export const staffAccess = (user) =>
  user?.role !== 'admin' && STAFF_KINDS.includes(user?.adminAccess) ? user.adminAccess : '';

/** May this account open Admin? Full Admin, or staff. */
export const canOpenAdmin = (user) => user?.role === 'admin' || Boolean(staffAccess(user));
export const isCatalogStaff = (user) => staffAccess(user) === 'catalog';

export const STAFF_LABELS = Object.freeze({ catalog: 'Staf katalog', receivables: 'Staf piutang' });

/**
 * Admin pages each kind of staff can open, the first one being its start page. The others hold
 * customer data or settings, and the server refuses them to staff.
 */
export const STAFF_VIEWS = Object.freeze({
  catalog: Object.freeze(['products', 'suppliers', 'brands', 'categories']),
  receivables: Object.freeze(['receivables']),
});
const STAFF_HOME = { catalog: '#/admin/produk', receivables: '#/admin/piutang' };

/** Where the Admin link takes this account. */
export const adminHome = (user) => STAFF_HOME[staffAccess(user)] || '#/admin';

/** Whether staff of this kind may send this request from an Admin page. */
export function staffMayRequest(method, path, kind = 'catalog') {
  const verb = String(method || 'GET').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  if (path.startsWith('/api/auth/')) return true; // sign out, change password
  if (kind === 'receivables') return verb === 'POST' && path === '/api/admin/receivables/payments';
  return verb === 'PUT' && path === '/api/admin/catalog';
}

// The staff kind while an Admin page is open for staff (AdminAccess), '' otherwise. The fetch
// wrapper below is installed once at start-up and does nothing while this is ''.
let adminMode = '';
export function setCatalogStaffAdminMode(kind) {
  adminMode = kind === true ? 'catalog' : STAFF_KINDS.includes(kind) ? kind : '';
}
export const catalogStaffAdminMode = () => adminMode;

let installedOn = null;
/** Wrap fetch once (main.jsx). Requests pass through unchanged unless adminMode is on. */
export function installCatalogStaffFetch(target = globalThis) {
  if (installedOn === target || typeof target.fetch !== 'function') return;
  installedOn = target;
  const base = target.fetch.bind(target);
  target.fetch = (input, init = {}) => {
    if (!adminMode) return base(input, init);
    const href = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    const url = new URL(href, target.location?.href || 'http://bam.local/');
    const sameOrigin = !target.location || url.origin === target.location.origin;
    if (!sameOrigin || !url.pathname.startsWith('/api/')) return base(input, init);
    const method = init.method || (typeof input === 'object' && input.method) || 'GET';
    if (!staffMayRequest(method, url.pathname, adminMode))
      return Promise.resolve(
        new Response(
          JSON.stringify({ error: 'forbidden', errors: { form: CATALOG_STAFF_MESSAGE } }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
      );
    const headers = new Headers(
      init.headers || (typeof input === 'object' && input.headers) || undefined,
    );
    headers.set('x-bam-admin-view', '1');
    return base(input, { ...init, headers });
  };
}
