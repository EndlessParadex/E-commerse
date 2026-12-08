// "Beli lagi" and "Mungkin cocok untuk Anda" for a signed-in account.
//
// Only the account's own orders, and the orders of the stores it belongs to (the same orders it
// can already open in Pesanan saya), are read. The answer is a list of product groups: nothing
// about any other customer is returned. Store-wide popularity is used only when the store shows
// sold counts publicly (Pengaturan perusahaan), so it never reveals more than the shop already does.

const RECENT_ORDERS = 200;
const CLOSED = ['cancelled', 'expired'];

export function recommendations({ db, workflow, catalog, company }, user, limit = 8) {
  const drafts = catalog.snapshot().edits;
  const groupOf = new Map();
  for (const draft of drafts)
    for (const variant of draft.variants) groupOf.set(variant.id, draft.groupId);
  const info = new Map(drafts.map((draft, index) => [draft.groupId, { draft, index }]));

  // Popularity: units sold per product group, when the store publishes sold counts.
  const popularity = new Map();
  if (company.snapshot().profile.showSoldCount === true)
    for (const row of db
      .prepare('SELECT stock_key,sold_units FROM inventory_stats WHERE sold_units>0')
      .all()) {
      const group = row.stock_key.slice(0, row.stock_key.indexOf(':'));
      popularity.set(group, (popularity.get(group) || 0) + row.sold_units);
    }

  // What this account (and its stores) bought: in how many orders, and how recently.
  const scope = workflow.b2bOrderScope?.(user) || { sql: 'user_id=?', params: [user.id] };
  const rows = db
    .prepare(
      `SELECT created_at,data FROM orders WHERE (${scope.sql})
       AND status NOT IN (${CLOSED.map(() => '?').join(',')})
       ORDER BY created_at DESC LIMIT ${RECENT_ORDERS}`,
    )
    .all(...scope.params, ...CLOSED);
  const bought = new Map();
  // The size last ordered per group (rows are newest first), so "Beli lagi" can offer that SKU.
  const lastVariant = new Map();
  for (const row of rows) {
    let items = [];
    try {
      items = JSON.parse(row.data).items || [];
    } catch {
      continue;
    }
    for (const item of items) {
      const group = groupOf.get(item.id);
      if (group && !lastVariant.has(group)) lastVariant.set(group, item.id);
    }
    for (const group of new Set(items.map((item) => groupOf.get(item.id)).filter(Boolean))) {
      const entry = bought.get(group) || { orders: 0, last: 0 };
      entry.orders += 1;
      entry.last = Math.max(entry.last, row.created_at);
      bought.set(group, entry);
    }
  }

  const buyAgain = [...bought]
    .sort(([, a], [, b]) => b.orders - a.orders || b.last - a.last)
    .map(([group]) => group)
    .slice(0, limit);

  // Interest per category and brand, from the groups bought (weighted by how often).
  const categoryWeight = new Map();
  const brandWeight = new Map();
  for (const [group, entry] of bought) {
    const draft = info.get(group)?.draft;
    if (!draft) continue;
    categoryWeight.set(
      draft.categoryId,
      (categoryWeight.get(draft.categoryId) || 0) + entry.orders,
    );
    if (draft.brandId)
      brandWeight.set(draft.brandId, (brandWeight.get(draft.brandId) || 0) + entry.orders);
  }
  const total = [...bought.values()].reduce((sum, entry) => sum + entry.orders, 0) || 1;
  const interest = (draft) =>
    (2 * (categoryWeight.get(draft.categoryId) || 0) + (brandWeight.get(draft.brandId) || 0)) /
    total;
  const forYou = drafts
    .filter((draft) => !bought.has(draft.groupId))
    .map((draft) => ({
      group: draft.groupId,
      interest: interest(draft),
      popularity: popularity.get(draft.groupId) || 0,
      index: info.get(draft.groupId).index,
    }))
    .sort((a, b) => b.interest - a.interest || b.popularity - a.popularity || a.index - b.index)
    .map((entry) => entry.group)
    .slice(0, limit);

  return {
    version: 1,
    basis: bought.size ? 'history' : 'catalog',
    buyAgain,
    buyAgainVariants: buyAgain.map((group) => lastVariant.get(group)),
    forYou,
  };
}
