import { packagingValues } from './productPackaging.js';

/** Group size-matched SKUs so each package type keeps its own price and stock. */
export function fastOrderGroups(catalog, items = [], query = '', limit = 40) {
  const term = String(query).trim().toLocaleLowerCase('id-ID');
  const inCart = new Set(items.map((item) => item.id));
  const groups = new Map();
  for (const product of catalog) {
    const searchable = [
      product.baseName || product.name,
      product.name,
      product.id,
      product.brand,
      product.sizeLabel,
      product.packagingType,
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase('id-ID');
    if (term && !searchable.includes(term)) continue;
    const key = (product.groupId || product.id) + ':' + (product.sizeLabel || '');
    if (!groups.has(key))
      groups.set(key, {
        key,
        name: product.baseName || product.name,
        size: product.sizeLabel || '',
        imageProduct: product,
        variants: [],
      });
    groups.get(key).variants.push(product);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      variants: group.variants.sort((a, b) => {
        const ranks = { dus: 0, box: 1, pack: 2, renceng: 3, satuan: 4 };
        return (
          (ranks[a.packagingType || 'satuan'] ?? 5) - (ranks[b.packagingType || 'satuan'] ?? 5)
        );
      }),
      inCart: group.variants.some((variant) => inCart.has(variant.id)),
    }))
    .sort((a, b) => Number(b.inCart) - Number(a.inCart) || a.name.localeCompare(b.name, 'id'))
    .slice(0, limit);
}

export function fastOrderPackaging(product) {
  const value = packagingValues(product);
  const kind = value.packagingType || 'satuan';
  return {
    label: kind.charAt(0).toUpperCase() + kind.slice(1),
    units: kind === 'satuan' ? 1 : value.unitsPerPackage,
  };
}

// Totals of the lines that still exist in the catalog (removed SKUs are shown but not counted).
export function fastOrderTotals(cart, catalog = null) {
  const all = Array.isArray(cart?.items) ? cart.items : [];
  const ids = catalog ? new Set(catalog.map((product) => product.id)) : null;
  const items = ids ? all.filter((item) => ids.has(item.id)) : all;
  return {
    sku: items.length,
    packages: items.reduce((sum, item) => sum + item.quantity, 0),
    amount: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
  };
}

/**
 * Order Cepat filter: PT pemasok first, then a brand of that PT. A product belongs to a PT
 * through its brand (Admin → Merek links each brand to its PT pemasok).
 * Returns the options with their product counts and the catalog narrowed to the choice.
 */
export function fastOrderFilter(catalog, brandList, supplierList, choice = {}) {
  const brandById = new Map(brandList.map((brand) => [brand.id, brand]));
  const inSupplier = (product, supplierId) =>
    Boolean(brandById.get(product.brandId)?.supplierIds?.includes(supplierId));
  const supplierId = supplierList.some((supplier) => supplier.id === choice.supplierId)
    ? choice.supplierId
    : '';
  const ofSupplier = supplierId
    ? catalog.filter((product) => inSupplier(product, supplierId))
    : catalog;
  const brandOptions = supplierId
    ? brandList
        .filter((brand) => brand.supplierIds?.includes(supplierId))
        .map((brand) => ({
          id: brand.id,
          name: brand.name,
          count: ofSupplier.filter((product) => product.brandId === brand.id).length,
        }))
        .filter((brand) => brand.count > 0)
        .sort((a, b) => a.name.localeCompare(b.name, 'id'))
    : [];
  const brandId = brandOptions.some((brand) => brand.id === choice.brandId) ? choice.brandId : '';
  return {
    supplierId,
    brandId,
    suppliers: supplierList
      .map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        count: catalog.filter((product) => inSupplier(product, supplier.id)).length,
      }))
      .filter((supplier) => supplier.count > 0)
      .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    brands: brandOptions,
    catalog: brandId ? ofSupplier.filter((product) => product.brandId === brandId) : ofSupplier,
  };
}
