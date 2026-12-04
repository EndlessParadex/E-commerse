import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canOpenAdmin,
  installCatalogStaffFetch,
  adminHome,
  isCatalogStaff,
  staffAccess,
  setCatalogStaffAdminMode,
  staffMayRequest,
} from './catalogStaff.js';

test('staf katalog: siapa boleh membuka Admin', () => {
  assert.equal(canOpenAdmin({ role: 'admin', adminAccess: 'full' }), true);
  assert.equal(canOpenAdmin({ role: 'user', adminAccess: 'catalog' }), true);
  assert.equal(canOpenAdmin({ role: 'user', adminAccess: '' }), false);
  assert.equal(canOpenAdmin(null), false);
  assert.equal(isCatalogStaff({ role: 'admin', adminAccess: 'full' }), false);
  assert.equal(isCatalogStaff({ role: 'user', adminAccess: 'catalog' }), true);
  assert.equal(canOpenAdmin({ role: 'user', adminAccess: 'receivables' }), true);
  assert.equal(isCatalogStaff({ role: 'user', adminAccess: 'receivables' }), false);
  assert.equal(staffAccess({ role: 'user', adminAccess: 'receivables' }), 'receivables');
  assert.equal(staffAccess({ role: 'user', adminAccess: 'gudang' }), '');
  assert.equal(adminHome({ role: 'user', adminAccess: 'receivables' }), '#/admin/piutang');
  assert.equal(adminHome({ role: 'user', adminAccess: 'catalog' }), '#/admin/produk');
  assert.equal(adminHome({ role: 'admin', adminAccess: 'full' }), '#/admin');
});

test('staf katalog: hanya membaca, kecuali menyimpan katalog', () => {
  assert.equal(staffMayRequest('GET', '/api/admin/orders'), true); // the server refuses it
  assert.equal(staffMayRequest('put', '/api/admin/catalog'), true);
  assert.equal(staffMayRequest('POST', '/api/auth/logout'), true);
  assert.equal(staffMayRequest('PUT', '/api/admin/inventory'), false);
  assert.equal(staffMayRequest('POST', '/api/admin/receivables/payments'), false);
  assert.equal(staffMayRequest('DELETE', '/api/admin/reviews/1'), false);
  // Receivables staff: recording a payment only.
  assert.equal(staffMayRequest('POST', '/api/admin/receivables/payments', 'receivables'), true);
  assert.equal(staffMayRequest('PUT', '/api/admin/receivables/terms', 'receivables'), false);
  assert.equal(staffMayRequest('PUT', '/api/admin/catalog', 'receivables'), false);
});

test('staf katalog: fetch ditandai di Admin, dihentikan untuk perubahan lain', async () => {
  const seen = [];
  const target = {
    location: { href: 'https://toko.test/#/admin', origin: 'https://toko.test' },
    fetch: async (input, init = {}) => {
      seen.push({ input, header: new Headers(init.headers).get('x-bam-admin-view') });
      return new Response('{}');
    },
  };
  installCatalogStaffFetch(target);
  await target.fetch('/api/admin/orders');
  assert.equal(seen.at(-1).header, null); // off outside Admin
  setCatalogStaffAdminMode(true);
  try {
    await target.fetch('/api/b2b/stores', { headers: { accept: 'application/json' } });
    assert.equal(seen.at(-1).header, '1');
    await target.fetch('https://cdn.example/x.js');
    assert.equal(seen.at(-1).header, null); // other sites untouched
    const count = seen.length;
    const refused = await target.fetch('/api/admin/inventory', { method: 'PUT', body: '{}' });
    assert.equal(refused.status, 403);
    assert.match((await refused.json()).errors.form, /bagian Admin yang diizinkan/);
    assert.equal(seen.length, count); // never sent
    await target.fetch('/api/admin/catalog', { method: 'PUT', body: '{}' });
    assert.equal(seen.at(-1).header, '1');
  } finally {
    setCatalogStaffAdminMode('');
  }
});
