import { companyStorageKey } from '../data/companyStore.js';
import { sizeKey, packagingValues } from '../data/productPackaging.js';
import { validOrder } from './orderModel.js';

const listeners = new Set();
const empty = () => ({
  owner: '',
  role: '',
  orders: [],
  adminOrders: [],
  details: {},
  stock: {},
  skuAvailability: {},
  publishedSales: {},
  canImportPreview: false,
  // 'status' when the store does not count stock (only available / empty per size).
  stockMode: 'count',
  loading: true,
  failed: false,
  error: '',
  inventoryLoading: true,
  inventoryFailed: false,
  inventoryError: '',
  ordersFailed: false,
  ordersError: '',
  adminOrdersFailed: false,
  adminOrdersError: '',
  nextCursor: null,
  adminCursor: null,
});
let state = empty();
let generation = 0;
let inFlight = null;
const publish = (value) => {
  state = { ...state, ...value };
  listeners.forEach((listener) => listener());
};
export const serverWorkflowSnapshot = () => state;
export const subscribeServerWorkflow = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'include',
    cache: 'no-store',
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(
      response.status === 401
        ? 'Sesi berakhir. Masuk kembali ke akun Anda.'
        : payload.errors?.form || 'Server belum dapat memuat atau menyimpan data.',
    );
    error.status = response.status;
    throw error;
  }
  return payload;
}
function inventory(payload) {
  if (
    payload?.version !== 1 ||
    !payload.stock ||
    Array.isArray(payload.stock) ||
    Object.values(payload.stock).some(
      (row) =>
        (row.available === undefined
          ? typeof row.inStock !== 'boolean'
          : !Number.isSafeInteger(row.available) || row.available < 0) ||
        !Number.isSafeInteger(row.revision) ||
        row.revision < 0 ||
        ['soldUnits', 'reservedUnits'].some(
          (key) => row[key] !== undefined && (!Number.isSafeInteger(row[key]) || row[key] < 0),
        ),
    )
  )
    throw new Error('Data stok server tidak valid.');
  if (
    payload.skuAvailability !== undefined &&
    (!payload.skuAvailability ||
      Array.isArray(payload.skuAvailability) ||
      Object.values(payload.skuAvailability).some((x) => typeof x !== 'boolean'))
  )
    throw new Error('Data ketersediaan tidak valid.');
  if (
    payload.publishedSales !== undefined &&
    (!payload.publishedSales ||
      Array.isArray(payload.publishedSales) ||
      Object.values(payload.publishedSales).some((x) => !Number.isSafeInteger(x) || x < 0))
  )
    throw new Error('Data penjualan publik tidak valid.');
  if (
    Object.values(payload.stock).some((x) => x.available === undefined) &&
    !payload.skuAvailability
  )
    throw new Error('Data ketersediaan SKU belum tersedia.');
  return payload.stock;
}
function order(value) {
  if (
    !validOrder(value) ||
    value.storage !== 'server' ||
    typeof value.userId !== 'string' ||
    !Number.isSafeInteger(value.revision)
  )
    throw new Error('Data pesanan server tidak valid.');
  return value;
}
function listing(payload, owned = false) {
  if (
    payload?.version !== 1 ||
    !Array.isArray(payload.orders) ||
    !(payload.nextCursor === null || typeof payload.nextCursor === 'string')
  )
    throw new Error('Daftar pesanan server tidak valid.');
  const orders = payload.orders.map(order);
  if (owned && orders.some((entry) => entry.userId !== state.owner && !entry.b2b))
    throw new Error('Pesanan tidak sesuai dengan akun aktif.');
  return orders;
}
const merge = (existing, incoming) =>
  [...new Map([...existing, ...incoming].map((entry) => [entry.id, entry])).values()].sort(
    (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
  );
export function configureWorkflowSession(user, authLoading = false) {
  generation++;
  inFlight = null;
  state = { ...empty(), owner: user?.id || 'guest', role: user?.role || '', loading: true };
  publish({});
  if (!authLoading) return refreshServerWorkflow();
  return Promise.resolve();
}
export async function refreshServerWorkflow() {
  if (inFlight) return inFlight;
  const token = generation;
  const owner = state.owner;
  const role = state.role;
  const fetchInventory = async () => {
    try {
      const payload = await api(
        role === 'admin' || role === 'catalog' ? '/api/admin/inventory' : '/api/inventory',
      );
      if (token !== generation) return;
      publish({
        stock: inventory(payload),
        skuAvailability: payload.skuAvailability || {},
        publishedSales: payload.publishedSales || {},
        canImportPreview: payload.canImportPreview === true,
        stockMode: payload.stockMode === 'status' ? 'status' : 'count',
        inventoryLoading: false,
        inventoryFailed: false,
        inventoryError: '',
        failed: false,
        error: '',
      });
    } catch (error) {
      if (token === generation)
        publish({
          stock: {},
          skuAvailability: {},
          publishedSales: {},
          canImportPreview: false,
          inventoryLoading: false,
          inventoryFailed: true,
          inventoryError: error.message,
          failed: true,
          error: error.message,
        });
    }
  };
  const fetchOrders = async (admin) => {
    const key = admin ? 'adminOrders' : 'orders';
    try {
      const payload =
        owner !== 'guest' && (!admin || role === 'admin')
          ? await api(admin ? '/api/admin/orders' : '/api/orders')
          : { version: 1, orders: [], nextCursor: null };
      if (token !== generation) return;
      const incoming = listing(payload, !admin);
      const details = { ...state.details };
      for (const next of incoming)
        if (details[next.id] && details[next.id].revision <= next.revision) details[next.id] = next;
      publish({
        [key]: merge(state[key], incoming),
        details,
        [key + 'Failed']: false,
        [key + 'Error']: '',
        [admin ? 'adminCursor' : 'nextCursor']:
          state[key].length > 50 ? state[admin ? 'adminCursor' : 'nextCursor'] : payload.nextCursor,
      });
    } catch (error) {
      if (token === generation)
        publish({ [key]: [], [key + 'Failed']: true, [key + 'Error']: error.message });
    }
  };
  inFlight = Promise.all([fetchInventory(), fetchOrders(false), fetchOrders(true)]).finally(() => {
    if (token === generation) {
      inFlight = null;
      publish({ loading: false });
    }
  });
  return inFlight;
}
export function serverStock(product) {
  if (state.inventoryFailed || state.inventoryLoading)
    throw new Error(state.inventoryError || 'Stok sedang dimuat dari server.');
  const row = state.stock[`${product.groupId || product.id}:${sizeKey(product)}`] || {
    available: 0,
    revision: 0,
  };
  return {
    ...row,
    available: row.available ?? null,
    inStock:
      row.available === undefined
        ? state.skuAvailability[product.id] === true
        : row.available >= packagingValues(product).unitsPerPackage,
    publishedSoldMinimum: state.publishedSales[product.groupId || product.id] ?? null,
  };
}
export async function searchServerOrders({
  admin = false,
  q = '',
  status = 'all',
  before = '',
  signal,
} = {}) {
  const token = generation;
  const payload = await api(
    (admin ? '/api/admin/orders?' : '/api/orders?') +
      new URLSearchParams({ q, status, ...(before ? { before } : {}) }),
    signal ? { signal } : {},
  );
  if (token !== generation) throw new Error('Akun berubah. Muat ulang pesanan.');
  return { orders: listing(payload, !admin), nextCursor: payload.nextCursor, total: payload.total };
}
export async function loadMoreOrders(admin = false) {
  const cursor = admin ? state.adminCursor : state.nextCursor;
  if (!cursor) return { saved: true };
  const token = generation;
  try {
    const payload = await api(
      `${admin ? '/api/admin/orders' : '/api/orders'}?before=${encodeURIComponent(cursor)}`,
    );
    if (token !== generation) return { error: 'Akun berubah. Muat ulang data.' };
    if (admin)
      publish({
        adminOrders: merge(state.adminOrders, listing(payload)),
        adminCursor: payload.nextCursor,
      });
    else
      publish({
        orders: merge(state.orders, listing(payload, true)),
        nextCursor: payload.nextCursor,
      });
    return { saved: true };
  } catch (error) {
    return { error: error.message };
  }
}
function acceptOrder(value) {
  const next = order(value);
  if (state.role !== 'admin' && next.userId !== state.owner && !next.b2b)
    throw new Error('Pesanan tidak sesuai dengan akun aktif.');
  if (next.userId === state.owner) {
    try {
      const key = requestStorageKey();
      const metadata = JSON.parse(window.sessionStorage.getItem(key));
      if (metadata?.key === next.requestKey)
        window.sessionStorage.setItem(key, JSON.stringify({ ...metadata, completed: true }));
    } catch {
      /* Reading an order must work even if request metadata is unavailable. */
    }
  }
  publish({
    orders: (next.b2b ? state.role !== 'admin' : next.userId === state.owner)
      ? merge(state.orders, [next])
      : state.orders,
    adminOrders: state.role === 'admin' ? merge(state.adminOrders, [next]) : [],
    details: { ...state.details, [next.id]: next },
  });
  return next;
}
export async function fetchServerOrder(id) {
  const token = generation;
  try {
    const payload = await api('/api/orders/' + encodeURIComponent(id));
    if (token !== generation) return { error: 'Akun berubah.' };
    return { order: acceptOrder(payload.order) };
  } catch (error) {
    if (token === generation && [401, 403, 404].includes(error.status)) {
      const details = { ...state.details };
      delete details[id];
      publish({
        details,
        orders: state.orders.filter((order) => order.id !== id),
        adminOrders: state.adminOrders.filter((order) => order.id !== id),
      });
    }
    return { error: error.message };
  }
}
/** Status mode: mark a product size available or empty. */
export const setServerAvailability = (product, inStock, revision) =>
  setServerStock(product, null, revision, inStock);
export async function setServerStock(product, amount, revision, inStock) {
  const token = generation;
  try {
    const payload = await api('/api/admin/inventory', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        key: `${product.groupId || product.id}:${sizeKey(product)}`,
        ...(typeof inStock === 'boolean' ? { inStock } : { available: amount }),
        revision,
      }),
    });
    if (token !== generation) return { error: 'Akun berubah. Muat ulang data.' };
    publish({
      stock: inventory(payload),
      skuAvailability: payload.skuAvailability || {},
      stockMode: payload.stockMode === 'status' ? 'status' : 'count',
      canImportPreview: payload.canImportPreview === true,
      failed: false,
      error: '',
      inventoryFailed: false,
      inventoryLoading: false,
      inventoryError: '',
    });
    return { saved: true };
  } catch (error) {
    await refreshServerWorkflow();
    return { error: error.message };
  }
}
export async function importServerStock(rows) {
  const token = generation;
  try {
    const payload = await api('/api/admin/inventory/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rows }),
    });
    if (token !== generation) return { error: 'Akun berubah. Muat ulang data.' };
    publish({
      stock: inventory(payload),
      canImportPreview: false,
      failed: false,
      error: '',
      inventoryFailed: false,
      inventoryLoading: false,
      inventoryError: '',
    });
    return { saved: true };
  } catch (error) {
    await refreshServerWorkflow();
    return { error: error.message };
  }
}
export async function changeServerOrder(id, action, details = {}, revision) {
  const token = generation;
  const current =
    state.details[id] || [...state.orders, ...state.adminOrders].find((entry) => entry.id === id);
  try {
    const payload = await api('/api/orders/' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...details, action, revision: revision ?? current?.revision }),
    });
    if (token !== generation) return { error: 'Akun berubah. Muat ulang data.' };
    const saved = acceptOrder(payload.order);
    await refreshServerWorkflow();
    return { order: saved };
  } catch (error) {
    await refreshServerWorkflow();
    await fetchServerOrder(id);
    return { error: error.message };
  }
}
const requestStorageKey = () => companyStorageKey('bam.checkout.request.v1.' + state.owner);
export function clearCompletedCheckoutRequest() {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(requestStorageKey()));
    if (raw?.completed) window.sessionStorage.removeItem(requestStorageKey());
  } catch {
    /* Metadata is optional for editing the cart. */
  }
}
export async function createServerOrder(input) {
  if (!state.owner || state.owner === 'guest')
    throw new Error('Masuk ke akun sebelum membuat pesanan.');
  const token = generation;
  const owner = state.owner;
  const body = {
    recipient: input.recipient,
    address: input.address,
    ...(input.villageCode ? { street: input.street, villageCode: input.villageCode } : {}),
    shippingId: input.shipping.id,
    paymentId: input.payment.id,
    note: input.note || '',
    whatsappNumber: input.whatsappNumber || '',
    whatsappOptIn: input.whatsappOptIn === true,
    items: input.cart
      .map((item) => ({
        id: item.id,
        quantity: item.quantity,
        expectedPrice: item.price,
        // What the cart showed as free; the server stops if it would give something else.
        ...(Number.isSafeInteger(item.expectedFree) ? { expectedFree: item.expectedFree } : {}),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(body)),
  );
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  if (token !== generation) throw new Error('Akun berubah. Masuk kembali sebelum checkout.');
  const storageKey = requestStorageKey();
  let metadata;
  try {
    metadata = JSON.parse(window.sessionStorage.getItem(storageKey));
    if (
      !/^[a-f\d-]{36}$/i.test(metadata?.key || '') ||
      (metadata.completed && metadata.hash !== hash)
    )
      metadata = { hash, key: crypto.randomUUID(), completed: false };
    window.sessionStorage.setItem(storageKey, JSON.stringify(metadata));
  } catch {
    throw new Error(
      'Nomor permintaan belum dapat disimpan. Izinkan penyimpanan browser sebelum checkout agar pengulangan tidak membuat pesanan ganda.',
    );
  }
  let payload;
  try {
    payload = await api('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, requestKey: metadata.key }),
    });
  } catch (error) {
    await refreshServerWorkflow();
    throw new Error(error.message + ' Periksa Pesanan saya sebelum mencoba kembali.');
  }
  if (token !== generation || owner !== state.owner)
    throw new Error(
      'Pesanan mungkin sudah tersimpan pada akun sebelumnya. Masuk kembali ke akun itu untuk memeriksa riwayat.',
    );
  const saved = acceptOrder(payload.order);
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify({ ...metadata, completed: true }));
  } catch {
    /* The original idempotency key remains available. */
  }
  await refreshServerWorkflow();
  return saved;
}

export async function uploadServerProof(id, image, revision) {
  const token = generation;
  try {
    const payload = await api('/api/orders/' + encodeURIComponent(id) + '/proof', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image, revision }),
    });
    if (token !== generation) return { error: 'Akun berubah. Muat ulang data.' };
    const saved = acceptOrder(payload.order);
    await refreshServerWorkflow();
    return { order: saved };
  } catch (error) {
    await refreshServerWorkflow();
    await fetchServerOrder(id);
    return { error: error.message };
  }
}
