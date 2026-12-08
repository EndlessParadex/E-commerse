import { groupProducts } from './products.js';

/**
 * "Barang serupa": other products from the same subcategory first, then the same category,
 * then the same brand. Products that are available come before sold-out ones; within a score
 * the catalog order (photographed products first) is kept.
 */
export function similarProducts(product, items, { limit = 8, isAvailable = () => true } = {}) {
  if (!product) return [];
  const group = product.groupId || product.id;
  const score = (item) =>
    (item.subcategoryId && item.subcategoryId === product.subcategoryId ? 4 : 0) +
    (item.categoryId && item.categoryId === product.categoryId ? 2 : 0) +
    (item.brandId && item.brandId === product.brandId ? 1 : 0);
  return groupProducts(items)
    .filter((item) => (item.groupId || item.id) !== group)
    .map((item, index) => ({ item, index, score: score(item), available: isAvailable(item) }))
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) => b.score - a.score || Number(b.available) - Number(a.available) || a.index - b.index,
    )
    .slice(0, limit)
    .map((entry) => entry.item);
}

/**
 * Turn the server's recommended product groups into catalog cards, in the server's order.
 * Groups no longer in the catalog are skipped.
 */
export function productsForGroups(groupIds, items, limit = 8) {
  const byGroup = new Map(groupProducts(items).map((item) => [item.groupId || item.id, item]));
  return (Array.isArray(groupIds) ? groupIds : [])
    .map((id) => byGroup.get(id))
    .filter(Boolean)
    .slice(0, limit);
}
