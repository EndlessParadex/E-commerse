/**
 * Local test database with 50 dummy accounts and random products, for trying BAM on a PC.
 * Isolated like seed-pc-demo: never touches data/bam.sqlite and refuses an existing file.
 *
 *   npm run seed:pc:uji
 *   $env:BAM_DB_PATH = "data/bam-pc-uji.sqlite"; npm run dev:full
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, hashPassword } from '../server/app.js';
import { loadLocalEnv } from '../server/loadEnv.js';
import { VILLAGES, composeAddress } from '../src/data/belitungRegions.js';

export const defaultUjiPath = join('data', 'bam-pc-uji.sqlite');
export const UJI_PASSWORD = 'BAM-Uji@2026';

// Same input always gives the same data, so a test can be repeated on another PC.
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const wibToday = (now) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now);
const addDays = (iso, n) =>
  new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const nextWeekday = (iso, weekday) => {
  const day = new Date(iso + 'T00:00:00Z').getUTCDay();
  return addDays(iso, (weekday - day + 7) % 7);
};

const FIRST = ['Andi', 'Budi', 'Citra', 'Dewi', 'Eko', 'Fitri', 'Gilang', 'Hana', 'Indra', 'Joko'];
const MORE = ['Kartika', 'Lestari', 'Maya', 'Nanda', 'Oki', 'Putri', 'Rahmat', 'Sari', 'Tono'];
const LAST = ['Saputra', 'Wijaya', 'Pratama', 'Lestari', 'Hidayat', 'Santoso', 'Gunawan'];
const STORE_WORDS = ['Maju', 'Jaya', 'Berkah', 'Sinar', 'Makmur', 'Sentosa', 'Harapan', 'Abadi'];
const STORE_KIND = ['Toko', 'Warung', 'Kios', 'Toko Kelontong'];
const STREETS = [
  'Jl. Sudirman',
  'Jl. Merdeka',
  'Jl. Depati Gegedek',
  'Jl. Sriwijaya',
  'Jl. Pattimura',
];
// Product name parts per demo category (ids from the built-in demo catalog).
const PRODUCT_PARTS = {
  snack: {
    sub: ['keripik', 'cokelat', 'kacang'],
    base: ['Keripik Kentang', 'Keripik Pisang', 'Wafer', 'Biskuit', 'Kacang Atom', 'Permen'],
    taste: ['Pedas', 'Balado', 'Keju', 'Cokelat', 'Jagung Bakar', 'Rumput Laut', 'Original'],
    sizes: [
      ['20', 'g'],
      ['45', 'g'],
      ['90', 'g'],
      ['150', 'g'],
    ],
  },
  beauty: {
    sub: null,
    base: ['Sabun Muka', 'Lip Balm', 'Bedak Tabur', 'Hand Cream', 'Sampo', 'Body Lotion'],
    taste: ['Aloe Vera', 'Lemon', 'Mawar', 'Teh Hijau', 'Susu', 'Madu'],
    sizes: [
      ['30', 'ml'],
      ['60', 'ml'],
      ['100', 'ml'],
      ['250', 'ml'],
    ],
  },
  bumbu: {
    sub: null,
    base: ['Bumbu Nasi Goreng', 'Kecap Manis', 'Saus Sambal', 'Kaldu Bubuk', 'Merica Bubuk'],
    taste: ['Spesial', 'Pedas', 'Asli', 'Ekstra', 'Rumahan'],
    sizes: [
      ['10', 'g'],
      ['50', 'g'],
      ['135', 'ml'],
      ['275', 'ml'],
    ],
  },
  rumah: {
    sub: null,
    base: ['Sabun Cuci Piring', 'Pewangi Pakaian', 'Pembersih Lantai', 'Tisu Wajah'],
    taste: ['Jeruk Nipis', 'Lavender', 'Apel', 'Pinus', 'Bunga Segar'],
    sizes: [
      ['200', 'ml'],
      ['400', 'ml'],
      ['800', 'ml'],
      ['1000', 'ml'], // the catalog stores sizes in g, ml or pcs
    ],
  },
};
const PACKAGING = [
  { packagingType: 'satuan', unitsPerPackage: '1' },
  { packagingType: 'renceng', unitsPerPackage: '10' },
  { packagingType: 'pack', unitsPerPackage: '6' },
  { packagingType: 'dus', unitsPerPackage: '24' },
];
const BRAND_NAMES = [
  'Sumber Rasa',
  'Tunas Jaya',
  'Pelangi',
  'Bintang Laut',
  'Cahaya',
  'Nusa Indah',
];
const SUPPLIERS = [
  { id: 'uji-sumber-pangan', name: 'PT Sumber Pangan Uji', initials: 'SP', color: 'amber' },
  { id: 'uji-rumah-bersih', name: 'CV Rumah Bersih Uji', initials: 'RB', color: 'mint' },
];

export async function seedPcUji({
  dbPath = defaultUjiPath,
  password = UJI_PASSWORD,
  now = new Date(),
  seed = 2026,
} = {}) {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Database uji tidak boleh dibuat di lingkungan production.');
  if (typeof dbPath !== 'string' || !dbPath.trim() || dbPath === ':memory:')
    throw new Error('Lokasi database uji harus berupa path berkas lokal.');
  const filename = isAbsolute(dbPath) ? dbPath : resolve(dbPath);
  if (filename === resolve('data/bam.sqlite'))
    throw new Error('Database utama BAM tidak boleh dipakai untuk data uji.');
  if (existsSync(filename) || existsSync(filename + '-wal') || existsSync(filename + '-shm'))
    throw new Error('Database uji sudah ada. Dibatalkan agar tidak menimpa data: ' + filename);
  if (typeof password !== 'string' || password.length < 8 || password.length > 128)
    throw new Error('Kata sandi uji harus memiliki 8–128 karakter.');

  const rand = random(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const between = (min, max) => min + Math.floor(rand() * (max - min + 1));
  // Fisher–Yates: unlike sort(() => random), the result does not depend on the Node version.
  const shuffled = (list) => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const today = wibToday(now);

  mkdirSync(dirname(filename), { recursive: true });
  const app = createApp({
    dbPath: filename,
    installMode: 'demo',
    b2bCutoff: null,
    now: () => now.getTime(),
    logger: () => {},
  });
  try {
    const { db, b2bStores, sharedCarts, catalog, workflow } = app;
    const passHash = await hashPassword(password);

    // ---- 50 accounts ---------------------------------------------------------------------
    const specs = [
      { key: 'owner', name: 'Owner BAM Uji', role: 'admin', email: 'owner.uji@bam.test' },
      ...[1, 2].map((n) => ({
        key: 'admin' + n,
        name: 'Admin Operasional ' + n,
        role: 'admin',
        email: `admin${n}.uji@bam.test`,
      })),
      ...[1, 2, 3, 4, 5].map((n) => ({
        key: 'sales' + n,
        name: `Sales ${pick(FIRST)} ${n}`,
        role: 'user',
        email: `sales${n}.uji@bam.test`,
      })),
      ...Array.from({ length: 30 }, (_, i) => ({
        key: 'toko' + (i + 1),
        name: `${pick([...FIRST, ...MORE])} ${pick(LAST)}`,
        role: 'user',
        email: `toko${String(i + 1).padStart(2, '0')}.uji@bam.test`,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        key: 'pribadi' + (i + 1),
        name: `${pick([...MORE, ...FIRST])} ${pick(LAST)}`,
        role: 'user',
        email: `pribadi${String(i + 1).padStart(2, '0')}.uji@bam.test`,
      })),
    ];
    const insertUser = db.prepare(
      'INSERT INTO users(id,name,email,address,password_hash,created_at,role) VALUES(?,?,?,?,?,?,?)',
    );
    const verify = db.prepare(
      'INSERT INTO auth_account_state(user_id,verified_at,credential_revision) VALUES(?,?,0)',
    );
    const approve = db.prepare(
      "INSERT INTO account_approvals(user_id,status,revision) VALUES(?,'approved',0)",
    );
    const address = db.prepare(
      'INSERT INTO user_addresses(user_id,street,village_code) VALUES(?,?,?)',
    );
    const phoneLogin = db.prepare('INSERT INTO phone_login_numbers(user_id,phone) VALUES(?,?)');
    const contactPhone = db.prepare(
      'INSERT INTO user_contact_phones(user_id,phone,revision) VALUES(?,?,?)',
    );
    const ids = {};
    const accounts = [];
    specs.forEach((spec, index) => {
      const id = randomUUID();
      ids[spec.key] = id;
      const phone = '+62811' + String(10000000 + index).padStart(8, '0');
      const street = `${pick(STREETS)} No. ${between(1, 120)}`;
      const village = pick(VILLAGES).code;
      insertUser.run(
        id,
        spec.name,
        spec.email,
        composeAddress(street, village),
        passHash,
        now.toISOString(),
        spec.role,
      );
      verify.run(id, now.getTime());
      approve.run(id);
      address.run(id, street, village);
      phoneLogin.run(id, phone);
      contactPhone.run(id, phone, randomUUID());
      accounts.push({ ...spec, id, phone: '0' + phone.slice(3), street, village });
    });
    db.prepare('INSERT INTO store_owners(user_id,granted_at) VALUES(?,?)').run(
      ids.owner,
      now.toISOString(),
    );
    const owner = { id: ids.owner, role: 'admin' };

    // ---- random products ------------------------------------------------------------------
    const current = catalog.snapshot();
    const masters = structuredClone(current.masters);
    for (const supplier of SUPPLIERS) masters.suppliers.push({ ...supplier, logo: '' });
    const brands = BRAND_NAMES.map((name, i) => ({
      id: 'uji-' + name.toLowerCase().replace(/\s+/g, '-'),
      name,
      logo: '',
      supplierIds: [SUPPLIERS[i % SUPPLIERS.length].id],
    }));
    masters.brands.push(...brands);
    const edits = structuredClone(current.edits);
    const used = new Set(edits.map((draft) => draft.baseName));
    const colors = ['coral', 'sky', 'amber', 'mint', 'violet', 'rose'];
    let made = 0;
    for (let attempt = 0; made < 60 && attempt < 500; attempt++) {
      const categoryId = pick(Object.keys(PRODUCT_PARTS));
      const parts = PRODUCT_PARTS[categoryId];
      const category = masters.categories.find((item) => item.id === categoryId);
      if (!category) continue;
      const baseName = `${pick(parts.base)} ${pick(parts.taste)}`;
      if (used.has(baseName)) continue;
      used.add(baseName);
      made++;
      const brand = pick(brands);
      const groupId = 'uji-' + String(made).padStart(3, '0');
      const sizes = shuffled(parts.sizes).slice(0, between(1, 3));
      const variants = sizes.map(([sizeValue, sizeUnit], i) => {
        const pack = i === 0 ? PACKAGING[0] : pick(PACKAGING);
        const unit = Math.round((between(2, 60) * 500) / 500) * 500;
        const price = unit * Number(pack.unitsPerPackage);
        const discounted = rand() < 0.2;
        return {
          id: `${groupId}-${i + 1}`,
          sizeValue,
          sizeUnit,
          ...pack,
          packsPerBox: '',
          price: String(price),
          // The catalog only accepts a struck-through price above the selling price.
          oldPrice: discounted
            ? String(Math.max(price + 500, Math.ceil((price * 1.2) / 500) * 500))
            : '',
        };
      });
      edits.push({
        groupId,
        baseName,
        brandId: brand.id,
        brand: brand.name,
        supplierId: brand.supplierIds[0],
        color: pick(colors),
        categoryId,
        subcategoryId: parts.sub ? pick(parts.sub) : category.children[0]?.id || '',
        description: `Produk uji ${baseName}. Data acak untuk mencoba katalog di komputer lokal.`,
        image: '',
        imageAlt: '',
        gallery: [],
        variants,
      });
    }
    catalog.save({ version: 1, masters, edits, revision: current.revision });

    // Stock: most items available, some deliberately sold out.
    workflow.ensureInventory();
    const stock = workflow.stock().stock || {};
    let soldOut = 0;
    for (const [key, row] of Object.entries(stock)) {
      const empty = rand() < 0.12;
      if (empty) soldOut++;
      workflow.setStock(owner, {
        key,
        available: empty ? 0 : between(20, 600),
        revision: row.revision ?? 0,
      });
    }
    const skus = catalog
      .snapshot()
      .edits.flatMap((draft) => draft.variants.map((v) => ({ id: v.id, price: Number(v.price) })))
      .filter((sku) => (workflow.stock().stock[sku.id]?.available ?? 1) > 0);

    // ---- 5 Sales, 30 stores ----------------------------------------------------------------
    for (let n = 1; n <= 5; n++) b2bStores.appointSales(owner, ids['sales' + n]);
    const stores = [];
    for (let i = 1; i <= 30; i++) {
      const buyer = accounts.find((item) => item.key === 'toko' + i);
      const withSchedule = i % 10 !== 0; // stores 10, 20, 30: no schedule yet
      const weekday = 1 + ((i - 1) % 6); // Monday–Saturday
      const intervalWeeks = i % 4 === 0 ? 2 : 1;
      const anchorDate = nextWeekday(today, weekday);
      const store = b2bStores.create(owner, {
        storeName: `${pick(STORE_KIND)} ${pick(STORE_WORDS)} ${pick(STORE_WORDS)} ${i}`,
        phone: buyer.phone,
        address: composeAddress(buyer.street, buyer.village),
        ownerUserId: buyer.id,
        ...(withSchedule ? { deliverySchedule: { weekday, intervalWeeks, anchorDate } } : {}),
      });
      const salesKey = 'sales' + (1 + ((i - 1) % 5));
      b2bStores.assignSales(owner, store.id, ids[salesKey], { revision: store.revision });
      stores.push({ ...store, buyerId: buyer.id, salesKey, anchorDate, withSchedule });
    }

    // Carts for the next two visit days, so the Sales board shows progress.
    let carts = 0;
    for (const store of stores) {
      if (!store.withSchedule || store.anchorDate > addDays(today, 1) || rand() < 0.4) continue;
      let revision = 0;
      for (const sku of [pick(skus), pick(skus)]) {
        const cart = sharedCarts.mutate({ id: store.buyerId, role: 'user' }, store.id, {
          date: store.anchorDate,
          revision,
          requestId: randomUUID(),
          action: 'add',
          productId: sku.id,
          quantity: between(1, 6),
        });
        revision = cart.revision;
      }
      carts++;
    }

    // A few personal COD orders so Pesanan has content.
    let orders = 0;
    for (let i = 1; i <= 8; i++) {
      const buyer = accounts.find((item) => item.key === 'pribadi' + i);
      const items = [pick(skus), pick(skus)]
        .filter((sku, index, list) => list.findIndex((x) => x.id === sku.id) === index)
        .map((sku) => ({ id: sku.id, quantity: between(1, 3), expectedPrice: sku.price }));
      try {
        workflow.create(
          { id: buyer.id, role: 'user', name: buyer.name },
          {
            requestKey: randomUUID(),
            recipient: buyer.name,
            address: composeAddress(buyer.street, buyer.village),
            street: buyer.street,
            villageCode: buyer.village,
            paymentId: 'cod',
            shippingId: 'regular',
            items,
          },
          '127.0.0.1',
        );
        orders++;
      } catch {
        // An order the rules refuse (for example stock) is simply skipped.
      }
    }

    return {
      path: filename,
      password,
      accounts: accounts.map(({ key, name, email, phone, role }) => ({
        key,
        name,
        email,
        phone,
        role,
      })),
      products: made,
      skus: Object.keys(stock).length,
      soldOut,
      stores: stores.length,
      unscheduled: stores.filter((store) => !store.withSchedule).length,
      carts,
      orders,
    };
  } finally {
    app.db.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadLocalEnv();
  seedPcUji()
    .then((made) => {
      const group = (prefix) => made.accounts.filter((item) => item.key.startsWith(prefix));
      console.log('DATABASE UJI BAM BERHASIL DIBUAT');
      console.log('Lokasi:', made.path);
      console.log(
        `Akun: ${made.accounts.length} | Produk acak: ${made.products} (${made.skus} SKU, ${made.soldOut} habis)`,
      );
      console.log(
        `Toko: ${made.stores} (${made.unscheduled} tanpa jadwal) | Keranjang terisi: ${made.carts} | Pesanan: ${made.orders}`,
      );
      console.log('\nMasuk dengan email ATAU nomor HP. Kata sandi SEMUA akun:', made.password);
      for (const [title, prefix] of [
        ['Owner', 'owner'],
        ['Admin', 'admin'],
        ['Sales', 'sales'],
        ['Pembeli toko (contoh 3 dari 30)', 'toko'],
        ['Pembeli pribadi (contoh 3 dari 12)', 'pribadi'],
      ]) {
        console.log('\n' + title + ':');
        for (const item of group(prefix).slice(0, prefix === 'sales' ? 5 : 3))
          console.log(`  ${item.email}  |  ${item.phone}  |  ${item.name}`);
      }
      console.log('\nPola email: toko01..toko30.uji@bam.test, pribadi01..pribadi12.uji@bam.test');
      console.log('Hanya untuk localhost. Jalankan server dengan database ini:');
      console.log('  $env:BAM_DB_PATH = "data/bam-pc-uji.sqlite"');
      console.log('  npm run dev:full');
    })
    .catch((error) => {
      console.error('Setup database uji gagal:', error.message);
      process.exitCode = 1;
    });
}
