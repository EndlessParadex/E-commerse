import { createHash } from 'node:crypto';
import { products } from '../src/data/products.js';
import { productDraft, slug } from '../src/data/adminEditor.js';
import { masterSnapshot } from '../src/data/catalogMasters.js';
import { validCatalogColor } from '../src/data/catalogColors.js';
import { isCategoryIcon } from '../src/data/categoryIcons.js';
import { packagingValues, packagingErrors, variantKey } from '../src/data/productPackaging.js';
import { MAX_PRODUCT_PHOTOS } from '../src/data/productPhotos.js';

export const CATALOG_PHOTO_PATH = /^\/api\/catalog\/photos\/([a-f0-9]{64})\.(jpg|png|webp)$/;

/** Every supplier, brand, category and subcategory the catalog has, as stable keys. */
const masterKeys = (masters = {}) => [
  ...(masters.suppliers || []).map((entry) => 'supplier:' + entry.id),
  ...(masters.brands || []).map((entry) => 'brand:' + entry.id),
  ...(masters.categories || []).flatMap((entry) => [
    'category:' + entry.id,
    ...(entry.children || []).map((child) => `category:${entry.id}/${child.id}`),
  ]),
];

export class CatalogError extends Error {
  constructor(message, status = 422, code = 'validation_error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (message) => {
  throw new CatalogError(message);
};
const id = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,100}$/.test(value);
const nameKey = (value) => value.trim().toLocaleLowerCase('id').replace(/\s+/g, ' ');
const text = (value, limit, label, optional = false) => {
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim()))
    fail(`${label} tidak valid.`);
  return value.trim();
};
export function photo(value) {
  if (value === '') return '';
  // A photo already stored by the catalog (checked against catalog_photos when saving).
  if (typeof value === 'string' && CATALOG_PHOTO_PATH.test(value)) return value;
  if (typeof value !== 'string' || value.length > 1400000) fail('Foto maksimal 1 MB.');
  const match = value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) fail('Foto harus JPG, PNG, atau WebP.');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 1048576 || bytes.length < 12 || bytes.toString('base64') !== match[2])
    fail('Data foto tidak valid.');
  const valid =
    match[1] === 'png'
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : match[1] === 'jpeg'
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!valid) fail('Format foto tidak sesuai dengan isi file.');
  return value;
}
function gallery(value) {
  if (!Array.isArray(value) || value.length > MAX_PRODUCT_PHOTOS)
    fail(`Maksimal ${MAX_PRODUCT_PHOTOS} foto per produk.`);
  return value.map((entry) => {
    if (!entry || !entry.src) fail('Data foto tidak valid.');
    return { src: photo(entry.src), alt: text(entry.alt || '', 160, 'Keterangan foto', true) };
  });
}
function entries(value, maximum, label, allowEmpty = false) {
  if (!Array.isArray(value) || (!allowEmpty && !value.length) || value.length > maximum)
    fail(`${label} tidak valid.`);
  const ids = new Set();
  const names = new Set();
  value.forEach((entry) => {
    if (!entry || !id(entry.id) || ids.has(entry.id.toLowerCase()))
      fail(`ID ${label} tidak unik atau tidak valid.`);
    const name = text(entry.name, 100, `Nama ${label}`);
    if (names.has(nameKey(name))) fail(`Nama ${label} sudah digunakan.`);
    ids.add(entry.id.toLowerCase());
    names.add(nameKey(name));
  });
  return value;
}
// Photos are stored once each in catalog_photos (keyed by the SHA-256 of their bytes). The
// catalog rows keep only the photo's URL, so reading the catalog never loads photo bytes and
// browsers download each photo once and cache it. Admin saves send new photos as data URLs;
// the server stores them and keeps the URL.
const PHOTO_DATA = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const PHOTO_EXTENSION = { png: 'png', jpeg: 'jpg', webp: 'webp' };

// Apply `map` to every photo field of a catalog snapshot or admin save payload.
export function mapCatalogPhotos(value, map) {
  if (!value || typeof value !== 'object') return value;
  const each = (entry, fields) =>
    entry && typeof entry === 'object'
      ? Object.fromEntries(
          Object.entries(entry).map(([key, item]) => [key, fields[key] ? fields[key](item) : item]),
        )
      : entry;
  const one = (item) => (typeof item === 'string' && item ? map(item) : item);
  const gallery = (items) =>
    Array.isArray(items) ? items.map((entry) => each(entry, { src: one })) : items;
  const result = { ...value };
  if (value.masters && typeof value.masters === 'object')
    result.masters = {
      ...value.masters,
      suppliers: Array.isArray(value.masters.suppliers)
        ? value.masters.suppliers.map((entry) => each(entry, { logo: one }))
        : value.masters.suppliers,
      brands: Array.isArray(value.masters.brands)
        ? value.masters.brands.map((entry) => each(entry, { logo: one }))
        : value.masters.brands,
    };
  if (Array.isArray(value.edits))
    result.edits = value.edits.map((draft) =>
      each(draft, {
        image: one,
        gallery,
        variants: (variants) =>
          Array.isArray(variants)
            ? variants.map((variant) => each(variant, { gallery }))
            : variants,
      }),
    );
  return result;
}

function photoAsset(dataUrl) {
  const match = PHOTO_DATA.exec(dataUrl);
  if (!match) return null;
  const bytes = Buffer.from(match[3], 'base64');
  const hash = createHash('sha256').update(bytes).digest('hex');
  return {
    hash,
    contentType: match[1],
    bytes,
    dataUrl,
    path: `/api/catalog/photos/${hash}.${PHOTO_EXTENSION[match[2]]}`,
  };
}
/** True when any catalog row still holds an inline data URL (databases from before 0025). */
const INLINE_PHOTO = '%data:image/%';

export function normalizeCatalog(input, current = null) {
  try {
    if (input?.version !== 1 || !input.masters) fail('Format katalog tidak valid.');
    const suppliers = entries(input.masters.suppliers, 500, 'pemasok', true).map((entry) => ({
      id: entry.id,
      name: text(entry.name, 100, 'Nama PT'),
      initials: text(entry.initials, 4, 'Singkatan').toUpperCase(),
      color: validCatalogColor(entry.color) ? entry.color : fail('Warna PT tidak valid.'),
      logo: photo(entry.logo || ''),
    }));
    const supplierIds = new Set(suppliers.map((entry) => entry.id));
    const brands = entries(input.masters.brands, 2000, 'merek', true).map((entry) => {
      const name = text(entry.name, 80, 'Nama merek');
      if (
        !slug(name) ||
        !Array.isArray(entry.supplierIds) ||
        !entry.supplierIds.length ||
        new Set(entry.supplierIds).size !== entry.supplierIds.length ||
        entry.supplierIds.some((key) => !supplierIds.has(key))
      )
        fail('PT pemasok merek tidak valid.');
      const previous = current?.masters.brands.find((brand) => brand.id === entry.id);
      return {
        id: entry.id,
        name,
        supplierIds: [...entry.supplierIds],
        logo: photo(entry.logo ?? previous?.logo ?? ''),
      };
    });
    const categories = entries(input.masters.categories, 500, 'kategori', true).map((entry) => ({
      id: entry.id,
      name: text(entry.name, 100, 'Nama kategori'),
      icon: isCategoryIcon(entry.icon) ? entry.icon : fail('Ikon kategori tidak valid.'),
      children: entries(entry.children, 30, 'subkategori').map((child) => ({
        id: child.id,
        name: text(child.name, 80, 'Nama subkategori'),
      })),
    }));
    if (!Array.isArray(input.edits) || input.edits.length > 5000)
      fail('Daftar produk tidak valid.');
    const groups = new Set();
    const skus = new Map();
    const edits = input.edits.map((draft) => {
      if (
        !draft ||
        typeof draft.groupId !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(draft.groupId) ||
        groups.has(draft.groupId.toLowerCase())
      )
        fail('ID produk tidak valid atau duplikat.');
      groups.add(draft.groupId.toLowerCase());
      const brandId = draft.brandId || slug(draft.brand || '');
      const brand = brands.find((entry) => entry.id === brandId);
      const category = categories.find((entry) => entry.id === draft.categoryId);
      if (!supplierIds.has(draft.supplierId) || !brand?.supplierIds.includes(draft.supplierId))
        fail('Hubungan PT dan merek produk tidak valid.');
      if (!category?.children.some((child) => child.id === draft.subcategoryId))
        fail('Kategori/subkategori produk tidak valid.');
      if (!Array.isArray(draft.variants) || !draft.variants.length || draft.variants.length > 20)
        fail('Produk harus memiliki 1–20 varian.');
      const previousDraft = current?.edits.find((entry) => entry.groupId === draft.groupId);
      const image = photo(draft.image || '');
      // An older client can still edit prices without erasing saved photos.
      const nextGallery = gallery(
        draft.gallery ??
          (image === (previousDraft?.image || '') ? previousDraft?.gallery || [] : []),
      );
      const samePhotos =
        image === (previousDraft?.image || '') &&
        JSON.stringify(nextGallery) === JSON.stringify(previousDraft?.gallery || []);
      const sizes = new Set();
      const variants = draft.variants.map((variant) => {
        if (
          !variant ||
          typeof variant.id !== 'string' ||
          !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(variant.id) ||
          skus.has(variant.id.toLowerCase())
        )
          fail('SKU tidak valid atau sudah digunakan.');
        skus.set(variant.id.toLowerCase(), { groupId: draft.groupId, id: variant.id });
        const sizeValue = Number(variant.sizeValue);
        const price = Number(variant.price);
        const oldPrice = Number(variant.oldPrice || 0);
        if (
          !Number.isFinite(sizeValue) ||
          sizeValue <= 0 ||
          sizeValue > 1000000 ||
          !['g', 'ml', 'pcs'].includes(variant.sizeUnit)
        )
          fail('Ukuran produk tidak valid.');
        // Older clients omit packaging fields. Preserve already saved contents
        // rather than converting an existing pack/dus back into a single unit.
        const previous = previousDraft?.variants.find((entry) => entry.id === variant.id);
        const ownGallery =
          variant.gallery === null
            ? undefined
            : (variant.gallery ?? (samePhotos ? previous?.gallery : undefined));
        const packageInput = {
          packagingType: variant.packagingType ?? previous?.packagingType,
          unitsPerPackage: variant.unitsPerPackage ?? previous?.unitsPerPackage,
          packsPerBox: variant.packsPerBox ?? previous?.packsPerBox,
        };
        const packaging = packagingValues(packageInput);
        const errors = packagingErrors(packageInput);
        if (Object.keys(errors).length) fail(Object.values(errors)[0]);
        const combination = variantKey({ ...variant, ...packaging });
        if (sizes.has(combination)) fail('Kombinasi ukuran dan kemasan produk duplikat.');
        sizes.add(combination);
        // A packaging can come from another PT than the product (e.g. renceng from a
        // distributor, dus from the maker). Empty = the product's PT.
        // Older clients omit the field: keep what was saved rather than dropping it.
        const variantSupplier =
          variant.supplierId === undefined ? previous?.supplierId : variant.supplierId;
        const ownSupplier =
          variantSupplier && variantSupplier !== draft.supplierId ? variantSupplier : '';
        if (
          ownSupplier &&
          (!supplierIds.has(ownSupplier) || !brand.supplierIds.includes(ownSupplier))
        )
          fail('PT pemasok kemasan harus terhubung dengan merek produk.');
        if (
          !Number.isSafeInteger(price) ||
          price <= 0 ||
          price > 1000000000 ||
          !Number.isSafeInteger(oldPrice) ||
          oldPrice < 0 ||
          oldPrice > 1000000000 ||
          (oldPrice && oldPrice <= price)
        )
          fail('Harga produk tidak valid.');
        return {
          id: variant.id,
          sizeValue: String(sizeValue),
          sizeUnit: variant.sizeUnit,
          ...packaging,
          unitsPerPackage: String(packaging.unitsPerPackage),
          packsPerBox: packaging.packsPerBox ? String(packaging.packsPerBox) : '',
          price: String(price),
          oldPrice: oldPrice ? String(oldPrice) : '',
          ...(ownSupplier ? { supplierId: ownSupplier } : {}),
          ...(ownGallery !== undefined ? { gallery: gallery(ownGallery) } : {}),
        };
      });
      const color =
        draft.color ||
        current?.edits.find((entry) => entry.groupId === draft.groupId)?.color ||
        products.find((entry) => entry.groupId === draft.groupId)?.color ||
        'sky';
      if (!validCatalogColor(color)) fail('Warna kartu produk tidak valid.');
      return {
        groupId: draft.groupId,
        baseName: text(draft.baseName, 120, 'Nama produk'),
        brandId,
        brand: brand.name,
        supplierId: draft.supplierId,
        color,
        categoryId: draft.categoryId,
        subcategoryId: draft.subcategoryId,
        description: text(draft.description, 3000, 'Deskripsi'),
        image,
        imageAlt: text(draft.imageAlt || '', 160, 'Keterangan foto', true),
        gallery: nextGallery,
        variants,
      };
    });
    if (current) {
      for (const draft of current.edits) {
        if (!edits.some((entry) => entry.groupId === draft.groupId)) {
          if (draft.variants.some((variant) => skus.has(variant.id.toLowerCase())))
            fail('SKU lama tidak boleh dipindahkan ke produk lain.');
          continue;
        }
        for (const variant of draft.variants) {
          const next = skus.get(variant.id.toLowerCase());
          if (!next || next.groupId !== draft.groupId || next.id !== variant.id)
            fail('SKU lama harus dipertahankan pada produk yang sama.');
        }
      }
    }
    return { version: 1, masters: { suppliers, brands, categories }, edits };
  } catch (error) {
    if (error instanceof CatalogError) throw error;
    throw new CatalogError('Isian katalog tidak valid.');
  }
}

export class CatalogRepository {
  constructor(db, { seedDemo = true, companySnapshot } = {}) {
    this.db = db;
    this.companySnapshot = companySnapshot;
    db.exec(`CREATE TABLE IF NOT EXISTS catalog_meta (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS catalog_suppliers (id TEXT PRIMARY KEY, data TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS catalog_brands (id TEXT PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS catalog_brand_suppliers (brand_id TEXT REFERENCES catalog_brands(id), supplier_id TEXT REFERENCES catalog_suppliers(id), PRIMARY KEY(brand_id,supplier_id));
      CREATE TABLE IF NOT EXISTS catalog_categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS catalog_subcategories (category_id TEXT REFERENCES catalog_categories(id), id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(category_id,id));
      CREATE TABLE IF NOT EXISTS catalog_products (id TEXT PRIMARY KEY, supplier_id TEXT REFERENCES catalog_suppliers(id), brand_id TEXT REFERENCES catalog_brands(id), category_id TEXT, subcategory_id TEXT, data TEXT NOT NULL, position INTEGER NOT NULL, FOREIGN KEY(category_id,subcategory_id) REFERENCES catalog_subcategories(category_id,id));
      CREATE TABLE IF NOT EXISTS catalog_variants (id TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT REFERENCES catalog_products(id), size_value REAL NOT NULL, size_unit TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), old_price INTEGER NOT NULL CHECK(old_price>=0), position INTEGER NOT NULL, UNIQUE(product_id,size_value,size_unit));`);
    if (
      !db
        .prepare('PRAGMA table_info(catalog_brands)')
        .all()
        .some((column) => column.name === 'logo')
    )
      db.exec("ALTER TABLE catalog_brands ADD COLUMN logo TEXT NOT NULL DEFAULT ''");
    // Rebuild the legacy size-only constraint transactionally. Existing IDs, prices,
    // order and catalog revision are retained; their packaging defaults to Satuan.
    if (
      !db
        .prepare('PRAGMA table_info(catalog_variants)')
        .all()
        .some((column) => column.name === 'packaging_type')
    ) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(`CREATE TABLE catalog_variants_packaging (
          id TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT REFERENCES catalog_products(id),
          size_value REAL NOT NULL, size_unit TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0),
          old_price INTEGER NOT NULL CHECK(old_price>=0), position INTEGER NOT NULL,
          packaging_type TEXT NOT NULL CHECK(packaging_type IN ('satuan','pack','box','dus','renceng')),
          units_per_package INTEGER NOT NULL CHECK(units_per_package BETWEEN 1 AND 1000000 AND (packaging_type!='satuan' OR units_per_package=1) AND (packaging_type='satuan' OR units_per_package>=2)),
          packs_per_box INTEGER NOT NULL CHECK(packs_per_box>=0 AND (packs_per_box=0 OR (packaging_type='dus' AND packs_per_box>=2 AND units_per_package%packs_per_box=0 AND units_per_package/packs_per_box>=2))),
          UNIQUE(product_id,size_value,size_unit,packaging_type,units_per_package));
          INSERT INTO catalog_variants_packaging SELECT id,product_id,size_value,size_unit,price,old_price,position,'satuan',1,0 FROM catalog_variants;
          DROP TABLE catalog_variants;
          ALTER TABLE catalog_variants_packaging RENAME TO catalog_variants;`);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    // Upgrade existing packaging catalogs without rewriting SKUs, photos, prices or stock.
    const variantSchema = db
      .prepare("SELECT sql FROM sqlite_master WHERE name='catalog_variants'")
      .get().sql;
    if (!variantSchema.includes("'renceng'")) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(`CREATE TABLE catalog_variants_extended (
          id TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT REFERENCES catalog_products(id),
          size_value REAL NOT NULL, size_unit TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0),
          old_price INTEGER NOT NULL CHECK(old_price>=0), position INTEGER NOT NULL,
          packaging_type TEXT NOT NULL CHECK(packaging_type IN ('satuan','pack','box','dus','renceng')),
          units_per_package INTEGER NOT NULL CHECK(units_per_package BETWEEN 1 AND 1000000 AND (packaging_type!='satuan' OR units_per_package=1) AND (packaging_type='satuan' OR units_per_package>=2)),
          packs_per_box INTEGER NOT NULL CHECK(packs_per_box>=0 AND (packs_per_box=0 OR (packaging_type='dus' AND packs_per_box>=2 AND units_per_package%packs_per_box=0 AND units_per_package/packs_per_box>=2))),
          UNIQUE(product_id,size_value,size_unit,packaging_type,units_per_package));
          INSERT INTO catalog_variants_extended SELECT * FROM catalog_variants;
          DROP TABLE catalog_variants;
          ALTER TABLE catalog_variants_extended RENAME TO catalog_variants;`);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    if (!db.prepare('SELECT id FROM catalog_meta WHERE id=1').get()) {
      const seed = normalizeCatalog(
        seedDemo
          ? {
              version: 1,
              masters: masterSnapshot(),
              edits: [...new Set(products.map((product) => product.groupId))].map((groupId) =>
                productDraft(groupId),
              ),
            }
          : { version: 1, masters: { suppliers: [], brands: [], categories: [] }, edits: [] },
      );
      db.exec('BEGIN IMMEDIATE');
      try {
        this.write(seed);
        db.prepare('INSERT INTO catalog_meta VALUES(1,0)').run();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    db.exec(`CREATE TABLE IF NOT EXISTS catalog_photos (
      hash TEXT PRIMARY KEY, content_type TEXT NOT NULL, bytes BLOB NOT NULL, created_at INTEGER NOT NULL)`);
    this.moveInlinePhotos();
  }
  /** Store data-URL photos in catalog_photos; returns `value` with photo URLs only. */
  storePhotos(value) {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO catalog_photos(hash,content_type,bytes,created_at) VALUES(?,?,?,?)',
    );
    const store = (src) => {
      const asset = photoAsset(src);
      if (!asset) return src;
      insert.run(asset.hash, asset.contentType, asset.bytes, Date.now());
      return asset.path;
    };
    return mapCatalogPhotos(value, store);
  }
  /**
   * Databases from before photos had their own table keep every photo inline in the catalog
   * rows. Move them once, in place: IDs, order, prices and the catalog revision stay the same,
   * and the public photo URLs do not change (they were already derived from the same hash).
   */
  moveInlinePhotos() {
    const db = this.db;
    const inline = db
      .prepare(
        `SELECT 1 FROM catalog_products WHERE data LIKE ?1 UNION ALL
         SELECT 1 FROM catalog_suppliers WHERE data LIKE ?1 UNION ALL
         SELECT 1 FROM catalog_brands WHERE logo LIKE ?1 LIMIT 1`,
      )
      .get(INLINE_PHOTO);
    if (!inline) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      const store = (src) => this.storePhotos({ edits: [{ image: src }] }).edits[0].image;
      const gallery = (items) =>
        Array.isArray(items)
          ? items.map((entry) => (entry?.src ? { ...entry, src: store(entry.src) } : entry))
          : items;
      for (const row of db.prepare('SELECT id,data FROM catalog_products').all()) {
        const data = JSON.parse(row.data);
        if (data.image) data.image = store(data.image);
        data.gallery = gallery(data.gallery);
        if (data.variantPhotos)
          data.variantPhotos = Object.fromEntries(
            Object.entries(data.variantPhotos).map(([key, items]) => [key, gallery(items)]),
          );
        db.prepare('UPDATE catalog_products SET data=? WHERE id=?').run(
          JSON.stringify(data),
          row.id,
        );
      }
      for (const row of db.prepare('SELECT id,data FROM catalog_suppliers').all()) {
        const data = JSON.parse(row.data);
        if (data.logo) data.logo = store(data.logo);
        db.prepare('UPDATE catalog_suppliers SET data=? WHERE id=?').run(
          JSON.stringify(data),
          row.id,
        );
      }
      for (const row of db.prepare("SELECT id,logo FROM catalog_brands WHERE logo!=''").all())
        db.prepare('UPDATE catalog_brands SET logo=? WHERE id=?').run(store(row.logo), row.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  snapshot() {
    const db = this.db;
    const suppliers = db
      .prepare('SELECT data FROM catalog_suppliers ORDER BY position')
      .all()
      .map((entry) => JSON.parse(entry.data));
    const brands = db
      .prepare('SELECT id,name,logo FROM catalog_brands ORDER BY position')
      .all()
      .map((entry) => ({
        ...entry,
        supplierIds: db
          .prepare(
            'SELECT supplier_id FROM catalog_brand_suppliers WHERE brand_id=? ORDER BY supplier_id',
          )
          .all(entry.id)
          .map((row) => row.supplier_id),
      }));
    const categories = db
      .prepare('SELECT id,name,icon FROM catalog_categories ORDER BY position')
      .all()
      .map((entry) => ({
        ...entry,
        children: db
          .prepare(
            'SELECT id,name FROM catalog_subcategories WHERE category_id=? ORDER BY position',
          )
          .all(entry.id)
          .map((child) => ({ ...child })),
      }));
    const edits = db
      .prepare('SELECT data FROM catalog_products ORDER BY position')
      .all()
      .map((row) => {
        const { variantPhotos = {}, variantSuppliers = {}, ...draft } = JSON.parse(row.data);
        const brand = brands.find((entry) => entry.id === draft.brandId);
        return {
          ...draft,
          color:
            draft.color ||
            products.find((entry) => entry.groupId === draft.groupId)?.color ||
            'sky',
          brand: brand.name,
          variants: db
            .prepare('SELECT * FROM catalog_variants WHERE product_id=? ORDER BY position')
            .all(draft.groupId)
            .map((variant) => ({
              id: variant.id,
              sizeValue: String(variant.size_value),
              sizeUnit: variant.size_unit,
              packagingType: variant.packaging_type,
              unitsPerPackage: String(variant.units_per_package),
              packsPerBox: variant.packs_per_box ? String(variant.packs_per_box) : '',
              price: String(variant.price),
              oldPrice: variant.old_price ? String(variant.old_price) : '',
              ...(variantSuppliers[variant.id] ? { supplierId: variantSuppliers[variant.id] } : {}),
              ...(Array.isArray(variantPhotos[variant.id])
                ? { gallery: variantPhotos[variant.id] }
                : {}),
            })),
        };
      });
    return {
      version: 1,
      capabilities: {
        packaging: true,
        gallery: true,
        brandPhotos: true,
        variantSuppliers: true,
        sharedCarts: this.workflowEnabled === true,
        orderSearch: this.workflowEnabled === true,
        b2bStoreMaintenance: this.workflowEnabled === true,
        b2bFinalization: this.workflowEnabled === true,
        workflow: this.workflowEnabled === true,
      },
      ...(this.companySnapshot ? { company: this.companySnapshot() } : {}),
      revision: db.prepare('SELECT revision FROM catalog_meta WHERE id=1').get().revision,
      masters: { suppliers, brands, categories },
      edits,
    };
  }
  write(value) {
    const db = this.db;
    for (const table of [
      'catalog_variants',
      'catalog_products',
      'catalog_brand_suppliers',
      'catalog_subcategories',
      'catalog_brands',
      'catalog_categories',
      'catalog_suppliers',
    ])
      db.exec(`DELETE FROM ${table}`);
    value.masters.suppliers.forEach((entry, index) =>
      db
        .prepare('INSERT INTO catalog_suppliers VALUES(?,?,?)')
        .run(entry.id, JSON.stringify(entry), index),
    );
    value.masters.brands.forEach((entry, index) => {
      db.prepare('INSERT INTO catalog_brands(id,name,position,logo) VALUES(?,?,?,?)').run(
        entry.id,
        entry.name,
        index,
        entry.logo || '',
      );
      entry.supplierIds.forEach((supplierId) =>
        db.prepare('INSERT INTO catalog_brand_suppliers VALUES(?,?)').run(entry.id, supplierId),
      );
    });
    value.masters.categories.forEach((entry, index) => {
      db.prepare('INSERT INTO catalog_categories VALUES(?,?,?,?)').run(
        entry.id,
        entry.name,
        entry.icon,
        index,
      );
      entry.children.forEach((child, position) =>
        db
          .prepare('INSERT INTO catalog_subcategories VALUES(?,?,?,?)')
          .run(entry.id, child.id, child.name, position),
      );
    });
    value.edits.forEach((draft, index) => {
      const { variants, ...data } = draft;
      data.variantPhotos = Object.fromEntries(
        variants
          .filter((variant) => Array.isArray(variant.gallery))
          .map((variant) => [variant.id, variant.gallery]),
      );
      data.variantSuppliers = Object.fromEntries(
        variants
          .filter((variant) => variant.supplierId)
          .map((variant) => [variant.id, variant.supplierId]),
      );
      db.prepare('INSERT INTO catalog_products VALUES(?,?,?,?,?,?,?)').run(
        draft.groupId,
        draft.supplierId,
        draft.brandId,
        draft.categoryId,
        draft.subcategoryId,
        JSON.stringify(data),
        index,
      );
      variants.forEach((variant, position) => {
        const pack = packagingValues(variant);
        db.prepare('INSERT INTO catalog_variants VALUES(?,?,?,?,?,?,?,?,?,?)').run(
          variant.id,
          draft.groupId,
          Number(variant.sizeValue),
          variant.sizeUnit,
          Number(variant.price),
          Number(variant.oldPrice || 0),
          position,
          pack.packagingType,
          pack.unitsPerPackage,
          pack.packsPerBox,
        );
      });
    });
  }
  /** The catalog for browsers. Photos are already URLs; kept as a seam for the routes. */
  publicSnapshot(snapshot = this.snapshot()) {
    return snapshot;
  }
  /** `value` with stored photo URLs replaced by data URLs (exports and tests). */
  withInlinePhotos(value) {
    return mapCatalogPhotos(value, (src) => {
      const match = CATALOG_PHOTO_PATH.exec(src);
      const file = match && this.photoFile(match[1]);
      return file ? `data:${file.contentType};base64,${file.bytes.toString('base64')}` : src;
    });
  }
  photoFile(hash) {
    const row = this.db
      .prepare('SELECT hash,content_type,bytes FROM catalog_photos WHERE hash=?')
      .get(hash);
    return row
      ? { hash: row.hash, contentType: row.content_type, bytes: Buffer.from(row.bytes) }
      : null;
  }
  /**
   * keepMasters: catalog staff may add and edit suppliers, brands and categories (so a product with
   * a new brand needs no Admin), but may not remove any that already exist. Products they may add,
   * edit and delete freely.
   */
  save(input, { keepMasters = false } = {}) {
    const db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.snapshot();
      if (!Number.isSafeInteger(input?.revision) || input.revision !== current.revision)
        throw new CatalogError(
          'Katalog telah berubah. Muat ulang halaman sebelum menyimpan lagi.',
          409,
          'catalog_conflict',
        );
      // The admin form sends back the photo URLs it received; each must be a stored photo.
      const known = this.db.prepare('SELECT 1 FROM catalog_photos WHERE hash=?');
      mapCatalogPhotos(input, (value) => {
        const match = CATALOG_PHOTO_PATH.exec(value);
        if (match && !known.get(match[1]))
          throw new CatalogError(
            'Foto lama tidak ditemukan di katalog. Muat ulang halaman lalu simpan lagi.',
            409,
            'photo_missing',
          );
        return value;
      });
      const next = this.storePhotos(normalizeCatalog(input, current));
      if (keepMasters) {
        const kept = new Set(masterKeys(next.masters));
        if (masterKeys(current.masters).some((key) => !kept.has(key)))
          throw new CatalogError(
            'Akun staf katalog bisa menambah dan mengubah PT pemasok, merek, dan kategori, tetapi tidak bisa menghapusnya. Hubungi Admin untuk menghapus.',
            403,
            'forbidden',
          );
      }
      this.write(next);
      this.afterWrite?.();
      db.prepare('UPDATE catalog_meta SET revision=revision+1 WHERE id=1').run();
      db.exec('COMMIT');
      return this.snapshot();
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
