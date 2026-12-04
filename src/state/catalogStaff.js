// "Staf katalog" (see server/catalogStaff.js): a buyer account the owner lets into Admin to work
// on Daftar produk. On Admin pages its requests are marked as Admin reads, and changes other than
// saving the catalog are stopped here with a clear message. The server enforces the same rules.

export const CATALOG_STAFF_MESSAGE =
  'Akun staf katalog hanya bisa melihat halaman ini. Perubahan hanya bisa dilakukan di Daftar produk.';

/** May this account open Admin? Full Admin, or catalog staff. */
export const canOpenAdmin = (user) => user?.role === 'admin' || user?.adminAccess === 'catalog';
export const isCatalogStaff = (user) => user?.role !== 'admin' && user?.adminAccess === 'catalog';

/**
 * Admin pages catalog staff can open. The others hold customer data (orders, accounts,
 * receivables, stores and carts) and the server refuses them to catalog staff.
 */
export const STAFF_VIEWS = Object.freeze([
  'products',
  'suppliers',
  'brands',
  'categories',
  'stock',
  'banners',
  'promotions',
]);

/** Whether catalog staff may send this request from an Admin page. */
export function staffMayRequest(method, path) {
  const verb = String(method || 'GET').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  if (path.startsWith('/api/auth/')) return true; // sign out, change password
  return verb === 'PUT' && path === '/api/admin/catalog';
}

// Set while an Admin page is open for catalog staff (AdminAccess). The fetch wrapper below is
// installed once at start-up and does nothing while this is off.
let adminMode = false;
export function setCatalogStaffAdminMode(on) {
  adminMode = Boolean(on);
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
    if (!staffMayRequest(method, url.pathname))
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
