import useCompany from '../state/useCompany';
import AccountAvatar from '../components/account/AccountAvatar';
import { useContext, useRef, useState } from 'react';
import { DeliveryContext } from '../state/useDelivery';
import AdminEmailPage from './AdminEmailPage';
import AdminAccountsPage from './AdminAccountsPage';
import AdminApprovalsPage from './AdminApprovalsPage';
import AdminReceivablesPage from './AdminReceivablesPage';
import AdminB2BStoresPage from './AdminB2BStoresPage';
import AdminSalesPreviewPage from './AdminSalesPreviewPage';
import AdminReviewsPage from './AdminReviewsPage';
import AdminBannersPage from './AdminBannersPage';
import AdminPromotionsPage from './AdminPromotionsPage';
import AdminDeliveriesPage from './AdminDeliveriesPage';
import SharedCartPage from '../components/shop/SharedCartPage';
import { suppliers } from '../data/suppliers';
import { adminProducts, adminBrands, filterAdminProducts } from '../data/adminCatalog';
import { rupiah } from '../components/shop/shopPresentation';
import ProductImage from '../components/shop/ProductImage';
import AdminIcon from '../components/admin/AdminIcon';
import AdminSectionIcon from '../components/admin/AdminSectionIcon';
import AdminPageGuide from '../components/admin/AdminPageGuide';
import { paginateAdminList } from '../data/adminPagination';
import {
  PRODUCT_SORTS,
  groupAdminProducts,
  scopeProductGroups,
  sortProductGroups,
} from '../data/adminProductGroups';
import { categories as catalogCategories } from '../data/catalog';
import { serverStock, setServerAvailability } from '../state/serverWorkflow';
import AdminPager from '../components/admin/AdminPager';
import AdminProductFilters from '../components/admin/AdminProductFilters';
import AdminProductForm from './AdminProductForm';
import {
  catalogLoadError,
  catalogUsesServer,
  workflowUsesServer,
  pendingLocalImport,
  importLocalCatalog,
  deleteProduct,
  moveProducts,
} from '../data/adminStore';
import { brands as managedBrands } from '../data/catalogMasters';
import AdminMasterPage from './AdminMasterPage';
import useUnsavedChanges from '../state/useUnsavedChanges';
import { packagingLabel } from '../data/productPackaging';
import { supplierColorStyle, avatarColorStyle } from '../data/catalogColors';
import AdminOrdersPage from './AdminOrdersPage';
import AdminCompanyPage from './AdminCompanyPage';
import CompanyBrand from '../components/layout/CompanyBrand';
import AdminStockPage from './AdminStockPage';
import AdminOpsOverview from './AdminOpsOverview';
import useAdminWorkCounts, { useStockCounts } from './useAdminWorkCounts';
import { approveNextRoute } from '../state/routeGuards';
import { adminHome, STAFF_LABELS, STAFF_VIEWS, staffAccess } from '../state/catalogStaff';
// Load the final shared layer after every admin view's styles.
import './AdminPage.css';
import './AdminDesign2.css';
import './AdminUnifiedUI.css';
import './AdminGlass.css';
import { displaySize } from '../data/sizeDisplay.js';

const getMetrics = () => [
  {
    label: 'Produk utama',
    icon: 'products',
    value: new Set(adminProducts.map((product) => product.groupId)).size,
    hint: 'Setiap produk memiliki pilihan ukuran',
  },
  {
    label: 'Varian produk',
    icon: 'stock',
    value: adminProducts.length,
    hint: 'Satu baris untuk setiap SKU',
  },
  {
    label: 'PT pemasok',
    icon: 'suppliers',
    value: suppliers.length,
    hint: 'PT pemasok yang sudah terdaftar',
  },
  {
    label: 'Merek',
    icon: 'brands',
    value: managedBrands.length,
    hint: 'Merek yang sudah terdaftar',
  },
];

const navigationGroups = [
  {
    id: 'daily',
    label: 'Utama',
    items: [
      { view: 'overview', label: 'Dashboard', href: '#/admin' },
      { view: 'orders', label: 'Pesanan', href: '#/admin/pesanan' },
      { view: 'receivables', label: 'Piutang', href: '#/admin/piutang' },
      { view: 'deliveries', label: 'Daftar antar', href: '#/admin/antar' },
      { view: 'stock', label: 'Stok', href: '#/admin/stok' },
    ],
  },
  {
    id: 'catalog',
    label: 'Katalog',
    items: [
      { view: 'products', label: 'Daftar produk', href: '#/admin/produk' },
      { view: 'suppliers', label: 'PT pemasok', href: '#/admin/pemasok' },
      { view: 'brands', label: 'Merek', href: '#/admin/merek' },
      { view: 'categories', label: 'Kategori', href: '#/admin/kategori' },
      { view: 'reviews', label: 'Ulasan pembeli', href: '#/admin/ulasan' },
      { view: 'banners', label: 'Banner beranda', href: '#/admin/banner' },
      { view: 'promotions', label: 'Promo beli gratis', href: '#/admin/promo' },
    ],
  },
  {
    id: 'b2b',
    label: 'B2B',
    items: [
      { view: 'b2bStores', label: 'Toko & Sales', href: '#/admin/toko-sales' },
      { view: 'sharedCarts', label: 'Keranjang bersama', href: '#/admin/keranjang' },
      { view: 'salesPreview', label: 'Pratinjau Sales', href: '#/admin/pratinjau-sales' },
    ],
  },
  {
    id: 'settings',
    label: 'Pengaturan',
    items: [
      { view: 'company', label: 'Pengaturan perusahaan', href: '#/admin/perusahaan' },
      { view: 'approvals', label: 'Persetujuan akun', href: '#/admin/persetujuan' },
      { view: 'accounts', label: 'Kelola akun', href: '#/admin/akun', ownerOnly: true },
      { view: 'email', label: 'Pengaturan email', href: '#/admin/email', ownerOnly: true },
    ],
  },
];

const PRODUCT_VIEWS = [
  { id: 'grid', name: 'Kotak', hint: 'Satu kartu per produk dengan foto besar' },
  { id: 'list', name: 'Daftar', hint: 'Satu baris per produk' },
  { id: 'sku', name: 'Per SKU', hint: 'Satu baris per ukuran dan kemasan' },
];
const MAX_CHIPS = 6;

function priceRange(group) {
  return group.minPrice === group.maxPrice
    ? rupiah(group.minPrice)
    : `${rupiah(group.minPrice)} – ${rupiah(group.maxPrice)}`;
}

/** Stock badge plus a "no photo" shortcut, so the work left on a product is visible in the list. */
function ProductStatus({ group, onAddPhoto }) {
  const empty = group.emptySkus?.length ?? null;
  return (
    <div className="admin-product-status">
      {empty !== null && (
        <span
          className={
            'admin-stock-badge ' +
            (!empty ? 'is-ok' : empty === group.skus.length ? 'is-empty' : 'is-partial')
          }
        >
          {!empty ? 'Tersedia' : empty === group.skus.length ? 'Kosong' : `${empty} kemasan Kosong`}
        </span>
      )}
      {!group.hasPhoto && (
        <button
          type="button"
          className="admin-photo-missing"
          onClick={onAddPhoto}
          aria-label={`Tambah foto ${group.baseName}`}
        >
          + Tambah foto
        </button>
      )}
    </div>
  );
}

function VariantChips({ group }) {
  const shown = group.skus.slice(0, MAX_CHIPS);
  return (
    <ul className="admin-variant-chips" aria-label={`Varian ${group.baseName}`}>
      {shown.map((sku) => (
        <li key={sku.id} title={`${sku.id} · ${rupiah(sku.price)}`}>
          {displaySize(sku.sizeLabel)} · {packagingLabel(sku)}
        </li>
      ))}
      {group.skus.length > MAX_CHIPS && (
        <li className="is-more">+{group.skus.length - MAX_CHIPS} lainnya</li>
      )}
    </ul>
  );
}

function AdminViewIcon({ name }) {
  const paths = {
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    list: 'M4 5h4v4H4zM10 6h10v2H10zM4 11h4v4H4zM10 12h10v2H10zM4 17h4v4H4zM10 18h10v2H10z',
    sku: 'M4 5h16v2H4zM4 9h16v2H4zM4 13h16v2H4zM4 17h16v2H4z',
  };
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="currentColor" />
    </svg>
  );
}

function ProductIdentity({ product }) {
  return (
    <div className="admin-product-identity">
      <div className="admin-product-image">
        <ProductImage product={product} variant="thumbnail" />
      </div>
      <div>
        <strong>{product.baseName}</strong>
        <small>{product.id}</small>
      </div>
    </div>
  );
}

export default function AdminPage({ view = 'overview' }) {
  const delivery = useContext(DeliveryContext);
  // Staff see only their own part of Admin (the server refuses the rest too).
  const staffKind = staffAccess(delivery?.user);
  const staffMode = staffKind === 'catalog';
  const staffViews = staffKind ? STAFF_VIEWS[staffKind] : null;
  const staffClosed = Boolean(staffViews) && !staffViews.includes(view);
  const visibleItem = (item) =>
    (!item.ownerOnly || delivery?.user?.isOwner) && (!staffViews || staffViews.includes(item.view));
  const roleLabel = delivery?.user?.isOwner
    ? 'Pemilik BAM'
    : staffKind
      ? STAFF_LABELS[staffKind]
      : 'Admin operasional';
  const { profile: companyProfile } = useCompany();
  const [query, setQuery] = useState(() => {
    try {
      return window.sessionStorage.getItem('bam.admin.catalog-search') || '';
    } catch {
      return '';
    }
  });
  const [supplierId, setSupplierId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [productScope, setProductScope] = useState('all');
  const [productSort, setProductSort] = useState('catalog');
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [moveTarget, setMoveTarget] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [productPage, setProductPage] = useState(1);
  const [productView, setProductView] = useState(() => {
    try {
      const saved = window.localStorage.getItem('bam.admin.product-view');
      return PRODUCT_VIEWS.some((entry) => entry.id === saved) ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });
  const productsTop = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editor, setEditor] = useState(null);
  const [notice, setNotice] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [deleting, setDeleting] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const deletePending = useRef(false);
  useUnsavedChanges(false, undefined, Boolean(deleting || importing));
  const removeProduct = async (product) => {
    if (deletePending.current) return;
    const count = adminProducts.filter((entry) => entry.groupId === product.groupId).length;
    if (
      !window.confirm(
        `Hapus produk "${product.baseName}" beserta seluruh ${count} SKU? Produk akan hilang dari katalog toko. Riwayat pesanan yang sudah dibuat tetap tersedia.`,
      )
    )
      return;
    deletePending.current = true;
    setDeleting(product.groupId);
    setDeleteError('');
    setNotice('');
    try {
      const result = await deleteProduct(product.groupId);
      if (result.storageError) setDeleteError(result.storageError);
      else setNotice(`Produk ${product.baseName} beserta ${count} SKU berhasil dihapus.`);
    } finally {
      deletePending.current = false;
      setDeleting('');
    }
  };
  const importPreview = async () => {
    if (importing) return;
    setImporting(true);
    setImportError('');
    const result = await importLocalCatalog();
    setImporting(false);
    if (result.storageError) setImportError(result.storageError);
    else setNotice('Data pratinjau berhasil diimpor ke database.');
  };
  const metrics = getMetrics();
  const workCounts = useAdminWorkCounts(view);
  const navBadges = {
    orders: workCounts.orders,
    stock: workCounts.stockEmpty,
    approvals: workCounts.approvals,
  };
  const brands = adminBrands(supplierId);
  const { counts: stockCounts, inventory } = useStockCounts();
  // Bulk Tersedia/Kosong only exists in status mode; counted stock is edited on the Stok page.
  const statusMode = Boolean(stockCounts && inventory?.stockMode === 'status');
  // Stock per packaging is only known from the server; otherwise the "Kosong" view stays hidden.
  const isEmptySku = stockCounts
    ? (sku) => {
        try {
          return serverStock(sku).inStock === false;
        } catch {
          return false;
        }
      }
    : null;
  const baseGroups = groupAdminProducts(
    filterAdminProducts({ query, supplierId, brandId }).filter(
      (product) => !categoryId || product.categoryId === categoryId,
    ),
    { isEmpty: isEmptySku },
  );
  const scopeCounts = {
    all: baseGroups.length,
    nophoto: scopeProductGroups(baseGroups, 'nophoto').length,
    empty: isEmptySku ? scopeProductGroups(baseGroups, 'empty').length : null,
  };
  const groups = sortProductGroups(scopeProductGroups(baseGroups, productScope), productSort);
  const filtered = groups.flatMap((group) =>
    productScope === 'empty' ? group.emptySkus : group.skus,
  );
  const productCount = new Set(adminProducts.map((product) => product.groupId)).size;
  const productPagination = paginateAdminList(
    productView === 'sku' ? filtered : groups,
    productPage,
    24,
  );
  const changeProductView = (value) => {
    setProductView(value);
    setProductPage(1);
    try {
      window.localStorage.setItem('bam.admin.product-view', value);
    } catch {
      /* Private browsing may prevent storage; the choice still applies now. */
    }
  };
  const goToProductPage = (value) => {
    setProductPage(value);
    productsTop.current?.scrollIntoView?.({ block: 'start' });
  };
  const hasFilters = Boolean(
    query || supplierId || brandId || categoryId || productScope !== 'all',
  );
  // From a PT or brand tile: open the product list already narrowed to that PT or brand.
  const showProducts = ({
    supplierId: nextSupplier = '',
    brandId: nextBrand = '',
    scope: nextScope = 'all',
  }) => {
    setQuery('');
    try {
      window.sessionStorage.removeItem('bam.admin.catalog-search');
    } catch {
      /* Private browsing may prevent storage. */
    }
    setSupplierId(nextSupplier);
    setBrandId(nextBrand);
    setCategoryId('');
    setProductScope(nextScope);
    setProductPage(1);
    window.location.hash = '#/admin/produk';
  };
  const reset = () => {
    setProductPage(1);
    setQuery('');
    try {
      window.sessionStorage.removeItem('bam.admin.catalog-search');
    } catch {
      /* Private browsing may prevent storage. */
    }
    setSupplierId('');
    setBrandId('');
    setCategoryId('');
    setProductScope('all');
  };
  const isProducts = view === 'products';
  const masterType = { suppliers: 'suppliers', brands: 'brands', categories: 'categories' }[view];
  const workflowView = view === 'orders' || view === 'stock' || view === 'deliveries';
  const b2bView = ['b2bStores', 'sharedCarts', 'salesPreview'].includes(view);
  const ownerSettingsView = ['company', 'email', 'accounts', 'approvals'].includes(view);
  // Storage notes matter only while data can be lost; database-backed pages go straight to the work.
  const previewStorage = workflowView
    ? !workflowUsesServer
    : !b2bView &&
      !ownerSettingsView &&
      !['banners', 'promotions'].includes(view) &&
      !catalogUsesServer;
  const areaDescription = {
    company: 'Perbarui identitas perusahaan, alamat, dan pengaturan toko.',
    email: 'Atur pengiriman email verifikasi, pemulihan akun, dan pembaruan pesanan.',
    accounts: 'Kelola akses akun pembeli dan admin operasional.',
    approvals: 'Periksa dan putuskan permohonan pendaftaran akun.',
    suppliers: 'Kelola perusahaan pemasok dan relasinya dengan produk.',
    brands: 'Kelola merek dan perusahaan pemasok yang terhubung.',
    categories: 'Susun kategori dan subkategori katalog toko.',
    reviews: 'Baca ulasan pembeli dan sembunyikan ulasan yang tidak pantas.',
    banners: 'Atur banner di bagian atas beranda: teks, tujuan, gambar, dan jadwal tampil.',
    promotions: 'Atur promo beli X gratis Y per SKU, jadwal, dan laporan barang gratis.',
    deliveries: 'Pesanan per sopir per hari, siap dicetak untuk pengantaran.',
    receivables: 'Uang yang masih harus dibayar toko atas pesanan COD, dan jatuh temponya.',
    stock: workflowUsesServer
      ? 'Periksa dan perbarui stok setiap ukuran produk.'
      : 'Kelola stok produk pada pratinjau frontend.',
    orders: workflowUsesServer
      ? 'Proses pesanan pelanggan dari masuk sampai selesai.'
      : 'Kelola pesanan pelanggan pada pratinjau frontend.',
  };
  const pageTitle = {
    overview: 'Dashboard Admin',
    products: 'Daftar produk',
    suppliers: 'PT pemasok',
    brands: 'Merek',
    categories: 'Kategori & subkategori',
    reviews: 'Ulasan pembeli',
    banners: 'Banner beranda',
    promotions: 'Promo beli gratis',
    deliveries: 'Daftar antar sopir',
    orders: 'Pesanan toko',
    receivables: 'Piutang toko',
    stock: 'Stok produk',
    company: 'Pengaturan perusahaan',
    email: 'Pengaturan email',
    accounts: 'Kelola akun',
    approvals: 'Persetujuan akun',
    b2bStores: 'Toko & Sales',
    sharedCarts: 'Keranjang bersama toko',
    salesPreview: 'Pratinjau Sales',
  }[view];
  // The form's capture listener confirms unsaved changes before this handler runs.
  // Close explicitly even when the selected link points to the current hash.
  const leaveEditor = () => {
    setEditor(null);
    setMenuOpen(false);
  };
  const startEdit = (groupId = '') => {
    setEditor({ groupId });
    setNotice('');
    setDeleteError('');
    window.scrollTo(0, 0);
  };
  const finishEdit = (groupId) => {
    approveNextRoute('/admin/produk');
    setEditor(null);
    reset();
    setNotice(
      `Produk berhasil disimpan ${catalogUsesServer ? 'ke database' : 'di browser ini'}. ${adminProducts.find((product) => product.groupId === groupId)?.baseName || ''}`,
    );
    window.location.hash = '/admin/produk';
    window.scrollTo(0, 0);
  };
  const actions = (product) => (
    <div className="admin-row-actions">
      <button
        type="button"
        className="admin-text-button"
        disabled={Boolean(deleting)}
        onClick={() => startEdit(product.groupId)}
        aria-label={`Edit ${product.baseName} ukuran ${displaySize(product.sizeLabel)}${packagingLabel(product) === 'Satuan' ? '' : ` · ${packagingLabel(product)}`}`}
      >
        Edit produk
      </button>
      <button
        type="button"
        className="admin-danger"
        disabled={Boolean(deleting)}
        onClick={() => removeProduct(product)}
        aria-label={`Hapus produk ${product.baseName} beserta semua SKU`}
      >
        {deleting === product.groupId ? 'Menghapus…' : 'Hapus produk'}
      </button>
      <a
        className="admin-view-product"
        href={'#/produk/' + encodeURIComponent(product.id)}
        aria-label={`Lihat ${product.baseName} ukuran ${displaySize(product.sizeLabel)}${packagingLabel(product) === 'Satuan' ? '' : ` · ${packagingLabel(product)}`} di toko`}
      >
        Lihat produk ↗
      </a>
    </div>
  );
  // Only products on the current page count as selected, so nothing hidden is ever changed.
  const selection =
    productView === 'sku'
      ? []
      : productPagination.items.filter((group) => selectedGroups.includes(group.groupId));
  const toggleGroup = (groupId) =>
    setSelectedGroups((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId],
    );
  const allOnPage =
    productPagination.items.length > 0 &&
    productPagination.items.every((group) => selectedGroups.includes(group.groupId));
  const togglePage = () =>
    setSelectedGroups(allOnPage ? [] : productPagination.items.map((group) => group.groupId));
  const bulkAvailability = async (inStock) => {
    if (bulkBusy || !selection.length) return;
    setBulkBusy(true);
    setDeleteError('');
    setNotice('');
    // One request per size: availability is stored per size, shared by its packagings.
    const sizes = [
      ...new Map(
        selection
          .flatMap((group) => group.skus)
          .map((sku) => [`${sku.groupId}:${sku.sizeLabel}`, sku]),
      ).values(),
    ];
    const failed = [];
    for (const sku of sizes) {
      let revision = 0;
      try {
        revision = serverStock(sku).revision;
      } catch {
        /* Unknown stock row: the server answers with the current revision. */
      }
      const result = await setServerAvailability(sku, inStock, revision);
      if (result.error) failed.push(`${sku.baseName} ${sku.sizeLabel}`);
    }
    setBulkBusy(false);
    setSelectedGroups([]);
    if (failed.length) setDeleteError(`Belum berhasil ditandai: ${failed.join(', ')}.`);
    setNotice(
      `${selection.length} produk (${sizes.length - failed.length} ukuran) ditandai ${inStock ? 'tersedia' : 'kosong'}.`,
    );
  };
  const bulkMove = async () => {
    if (bulkBusy || !selection.length || !moveTarget) return;
    const [categoryId, subcategoryId] = moveTarget.split('/');
    setBulkBusy(true);
    setDeleteError('');
    setNotice('');
    const result = await moveProducts(
      selection.map((group) => group.groupId),
      categoryId,
      subcategoryId,
    );
    setBulkBusy(false);
    if (result.storageError) {
      setDeleteError(result.storageError);
      return;
    }
    const category = catalogCategories.find((entry) => entry.id === categoryId);
    const child = category?.children.find((entry) => entry.id === subcategoryId);
    setSelectedGroups([]);
    setMoveTarget('');
    setNotice(`${selection.length} produk dipindah ke ${category?.name} › ${child?.name}.`);
  };
  const groupActions = (group) => (
    <div className="admin-row-actions">
      <button
        type="button"
        className="admin-text-button"
        disabled={Boolean(deleting)}
        onClick={() => startEdit(group.groupId)}
        aria-label={`Edit produk ${group.baseName}`}
      >
        Edit produk
      </button>
      <button
        type="button"
        className="admin-danger"
        disabled={Boolean(deleting)}
        onClick={() => removeProduct(group.first)}
        aria-label={`Hapus produk ${group.baseName} beserta semua SKU`}
      >
        {deleting === group.groupId ? 'Menghapus…' : 'Hapus produk'}
      </button>
      <a
        className="admin-view-product"
        href={'#/produk/' + encodeURIComponent(group.first.id)}
        aria-label={`Lihat ${group.baseName} di toko`}
      >
        Lihat produk ↗
      </a>
    </div>
  );

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <a
          className="admin-logo"
          href="#/admin"
          aria-label={`Dashboard admin ${companyProfile.shortName}`}
          onClick={leaveEditor}
        >
          <CompanyBrand />
          <small>Admin Panel</small>
        </a>
        <button
          className="admin-menu-toggle"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="admin-navigation"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          Menu admin <span aria-hidden="true">{menuOpen ? '−' : '+'}</span>
        </button>
        <nav
          id="admin-navigation"
          className={'admin-navigation' + (menuOpen ? ' is-open' : '')}
          aria-label="Navigasi admin"
        >
          {navigationGroups
            .filter((group) => group.items.some(visibleItem))
            .map((group) => (
              <div
                className="admin-nav-group"
                role="group"
                aria-labelledby={'admin-group-' + group.id}
                key={group.id}
              >
                <p className="admin-nav-heading" id={'admin-group-' + group.id}>
                  {group.label}
                </p>
                {group.items.filter(visibleItem).map((item) => (
                  <a
                    key={item.view}
                    href={item.href}
                    aria-current={view === item.view ? 'page' : undefined}
                    onClick={leaveEditor}
                  >
                    <AdminIcon name={item.view} />
                    <span className="admin-nav-label">{item.label}</span>
                    {navBadges[item.view] > 0 && (
                      <span
                        className="admin-nav-badge"
                        aria-label={navBadges[item.view] + ' perlu ditindak'}
                      >
                        {navBadges[item.view]}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            ))}
          <a className="admin-store-link" href="#/" onClick={leaveEditor}>
            <AdminIcon name="store" />
            Lihat toko
          </a>
        </nav>
        <div className="admin-sidebar-footer">
          <span className="admin-access-role">{roleLabel}</span>
          <p className="admin-sidebar-caption">{companyProfile.legalName}</p>
        </div>
      </aside>
      <div className="admin-content">
        <div className="admin-topbar">
          {/* The product page has its own search, so the shortcut would only duplicate it. */}
          {!isProducts && (
            <form
              className="admin-topbar-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                try {
                  window.sessionStorage.setItem('bam.admin.catalog-search', query);
                } catch {
                  /* Search still works in the current page. */
                }
                if (window.location.hash !== '#/admin/produk')
                  window.location.hash = '#/admin/produk';
              }}
            >
              <AdminIcon name="products" />
              <label htmlFor="admin-global-search" className="admin-visually-hidden">
                Cari produk di katalog
              </label>
              <input
                id="admin-global-search"
                type="search"
                maxLength={200}
                placeholder="Cari nama produk, merek, atau SKU..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <button type="submit">Cari katalog</button>
            </form>
          )}
          <a className="admin-topbar-profile" href="#/akun" title="Buka profil akun">
            <AccountAvatar user={delivery?.user || { name: 'A' }} className="admin-topbar-avatar" />
            <div>
              <strong>{delivery?.user?.name || 'Admin BAM'}</strong>
              <small>{roleLabel}</small>
            </div>
          </a>
        </div>
        <header className="admin-header">
          <div>
            <h1>
              <span className="admin-page-title-icon">
                <AdminIcon
                  name={
                    view === 'approvals' ? 'accounts' : view === 'sharedCarts' ? 'orders' : view
                  }
                />
              </span>
              <span className="admin-page-title-text">{pageTitle}</span>
            </h1>
            <p>
              {b2bView
                ? view === 'sharedCarts'
                  ? 'Kelola keranjang per toko dan periode, edit barang yang masih terbuka, lalu periksa riwayat perubahan.'
                  : view === 'salesPreview'
                    ? 'Lihat beranda Sales persis seperti yang mereka lihat, tanpa masuk ke akun Sales.'
                    : 'Kelola toko pelanggan, akun pembeli, dan penugasan Sales.'
                : areaDescription[view] ||
                  (isProducts
                    ? 'Telusuri produk berdasarkan pemasok, merek, dan ukuran.'
                    : view === 'overview'
                      ? 'Pekerjaan yang perlu ditindak hari ini.'
                      : `Gambaran produk dan pemasok dalam katalog ${companyProfile.shortName}.`)}
            </p>
          </div>
          {previewStorage && (
            <span className="admin-demo-badge">
              {workflowView ? 'Pratinjau · Simulasi' : 'Pratinjau · Data dummy'}
            </span>
          )}
          {/* The guide sits in the header: closed it is one small button beside the title, so
              the page content starts right below the heading. */}
          {!editor && view !== 'b2bStores' && <AdminPageGuide key={view} view={view} />}
        </header>
        {previewStorage && (
          <p className="admin-preview-notice">
            {workflowView
              ? 'Pesanan, stok, pembayaran, dan pengiriman pada halaman ini masih pratinjau frontend. Katalog menggunakan penyimpanan yang sudah tersedia.'
              : 'Pratinjau katalog. Perubahan produk disimpan di browser ini dan terlihat di toko pada browser yang sama. Data belum tersimpan ke server.'}
          </p>
        )}
        {pendingLocalImport && view === 'overview' && !editor && (
          <section className="admin-next">
            <h2>Data pratinjau sebelumnya ditemukan</h2>
            <p>
              Database masih berisi katalog awal. Anda dapat mengimpor katalog dari browser ini,
              termasuk foto dan produk uji. Salinan di browser tetap tersimpan.
            </p>
            <button
              className="admin-primary"
              type="button"
              disabled={importing}
              onClick={importPreview}
            >
              {importing ? 'Mengimpor…' : 'Impor katalog dari browser'}
            </button>
          </section>
        )}
        {staffKind && !staffClosed && (
          <p className="admin-staff-notice" role="note">
            <AdminIcon name={staffMode ? 'products' : 'receivables'} />
            {!staffMode
              ? 'Mode staf piutang: Anda bisa melihat piutang dan mencatat pembayaran. Jatuh tempo toko hanya bisa diubah Pemilik.'
              : view === 'products'
                ? 'Mode staf katalog: Anda bisa menambah, mengubah, dan menghapus produk. PT pemasok, merek, atau kategori yang belum ada bisa Anda tambahkan sendiri.'
                : 'Mode staf katalog: Anda bisa menambah dan mengubah data di halaman ini. Menghapus hanya bisa dilakukan Admin.'}
          </p>
        )}
        {importError && (
          <p className="admin-form-alert" role="alert">
            {importError}
          </p>
        )}
        {deleteError && (
          <p className="admin-form-alert" role="alert">
            {deleteError}
          </p>
        )}
        {catalogLoadError && (
          <p className="admin-form-alert" role="alert">
            {catalogLoadError}
          </p>
        )}
        {notice && (
          <p className="admin-save-notice" role="status">
            ✓ {notice}
          </p>
        )}
        {staffClosed ? (
          <section className="admin-next admin-staff-closed">
            <h2>Halaman ini khusus Admin</h2>
            <p>
              {staffKind === 'receivables'
                ? 'Akun staf piutang hanya bisa membuka Piutang. Data pesanan, pelanggan, toko, dan katalog hanya untuk Admin.'
                : 'Akun staf katalog hanya bisa membuka Daftar produk, PT pemasok, merek, dan kategori. Data pesanan, pelanggan, toko, dan piutang hanya untuk Admin.'}
            </p>
            <a className="admin-primary" href={adminHome(delivery?.user)}>
              {staffKind === 'receivables' ? 'Buka Piutang' : 'Buka Daftar produk'}
            </a>
          </section>
        ) : view === 'receivables' ? (
          <AdminReceivablesPage key={delivery?.user?.id} />
        ) : view === 'deliveries' ? (
          <AdminDeliveriesPage />
        ) : view === 'reviews' ? (
          <AdminReviewsPage />
        ) : view === 'banners' ? (
          <AdminBannersPage />
        ) : view === 'promotions' ? (
          <AdminPromotionsPage />
        ) : view === 'sharedCarts' ? (
          <SharedCartPage key={delivery?.user?.id} adminView />
        ) : view === 'b2bStores' ? (
          <AdminB2BStoresPage key={delivery?.user?.id} />
        ) : view === 'salesPreview' ? (
          <AdminSalesPreviewPage key={delivery?.user?.id} />
        ) : view === 'approvals' ? (
          <AdminApprovalsPage />
        ) : view === 'accounts' ? (
          <AdminAccountsPage />
        ) : view === 'email' ? (
          <AdminEmailPage />
        ) : editor ? (
          <AdminProductForm
            key={editor.groupId || 'new'}
            groupId={editor.groupId}
            onNavigate={leaveEditor}
            onClose={() => {
              leaveEditor();
              window.location.hash = '/admin/produk';
            }}
            onSaved={finishEdit}
          />
        ) : view === 'company' ? (
          <AdminCompanyPage />
        ) : view === 'orders' ? (
          <AdminOrdersPage statusCounts={workCounts.statusCounts} />
        ) : view === 'stock' ? (
          <AdminStockPage />
        ) : masterType ? (
          <AdminMasterPage key={masterType} type={masterType} onShowProducts={showProducts} />
        ) : !isProducts ? (
          <>
            {!adminProducts.length && (
              <section className="admin-next company-onboarding">
                <h2>Siapkan katalog perusahaan Anda</h2>
                <p>Mulai dari identitas toko, lalu tambahkan data milik perusahaan.</p>
                <ol>
                  <li>
                    <a href="#/admin/perusahaan">Isi identitas dan kontak perusahaan</a>
                  </li>
                  <li>
                    <a href="#/admin/pemasok">Tambahkan PT pemasok</a>
                  </li>
                  <li>
                    <a href="#/admin/kategori">Tambahkan kategori dan subkategori</a>
                  </li>
                  <li>
                    <a href="#/admin/merek">Tambahkan merek dan hubungkan ke pemasok</a>
                  </li>
                  <li>
                    <a href="#/admin/produk">Tambahkan produk, foto, ukuran, dan harga</a>
                  </li>
                </ol>
                <p>
                  {workflowUsesServer
                    ? 'Stok awal perusahaan adalah 0. Isi stok sebelum menerima pesanan.'
                    : 'Stok dan pesanan masih simulasi. Stok awal pada instalasi perusahaan adalah 0.'}
                </p>
              </section>
            )}
            <AdminOpsOverview
              counts={{
                ...workCounts,
                noPhoto: scopeProductGroups(groupAdminProducts(adminProducts), 'nophoto').length,
              }}
              onShowNoPhoto={() => showProducts({ scope: 'nophoto' })}
              user={delivery?.user}
              disabled={Boolean(deleting || importing)}
              onProductSaved={finishEdit}
              onLeave={leaveEditor}
            />
            <section className="admin-metrics" aria-label="Ringkasan katalog">
              {metrics.map((metric) => (
                <article className="admin-metric" key={metric.label}>
                  <span className="admin-metric-label">
                    {metric.label}
                    <AdminIcon name={metric.icon} />
                  </span>
                  <strong>{metric.value}</strong>
                  <p>{metric.hint}</p>
                </article>
              ))}
            </section>
            <section className="admin-panel">
              <div className="admin-panel-heading">
                <AdminSectionIcon name="suppliers" />
                <div>
                  <h2>PT pemasok</h2>
                  <p>Sebaran produk utama dan varian pada setiap pemasok.</p>
                </div>
                <a className="admin-primary" href="#/admin/pemasok">
                  Kelola PT pemasok →
                </a>
              </div>
              <div className="admin-suppliers">
                {suppliers.map((supplier) => {
                  const items = adminProducts.filter(
                    (product) => product.supplier?.id === supplier.id,
                  );
                  return (
                    <article
                      className="admin-supplier"
                      key={supplier.id}
                      style={supplierColorStyle(supplier.color)}
                    >
                      <span
                        className="admin-supplier-avatar"
                        style={avatarColorStyle(supplier.color)}
                        aria-hidden="true"
                      >
                        {supplier.initials}
                      </span>
                      <div>
                        <h3>{supplier.name}</h3>
                        <p>
                          {new Set(items.map((product) => product.groupId)).size} produk utama ·{' '}
                          {items.length} varian produk
                        </p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </>
        ) : (
          <section className="admin-panel admin-products-panel">
            <div className="admin-panel-heading">
              <AdminSectionIcon name="products" />
              <div>
                <h2>Katalog produk</h2>
                <p>
                  Satu produk bisa punya banyak SKU (setiap ukuran dan kemasan). Hapus produk
                  menghapus seluruh SKU produk tersebut.
                </p>
              </div>
              <div className="admin-heading-actions">
                <span className="admin-result-pill">
                  {productCount} produk · {adminProducts.length} SKU
                </span>
                <button
                  type="button"
                  className="admin-primary"
                  disabled={Boolean(deleting || importing)}
                  onClick={() => startEdit()}
                >
                  + Tambah produk
                </button>
              </div>
            </div>
            <div className="admin-scope-tabs" role="group" aria-label="Tampilan cepat">
              {[
                { id: 'all', name: 'Semua' },
                { id: 'nophoto', name: 'Tanpa foto' },
                { id: 'empty', name: 'Ada kemasan Kosong' },
              ]
                .filter((entry) => scopeCounts[entry.id] !== null)
                .map((entry) => (
                  <button
                    type="button"
                    key={entry.id}
                    aria-pressed={productScope === entry.id}
                    onClick={() => {
                      setProductScope(entry.id);
                      setProductPage(1);
                    }}
                  >
                    {entry.name} <span className="admin-scope-count">{scopeCounts[entry.id]}</span>
                  </button>
                ))}
            </div>
            <AdminProductFilters
              activeCount={
                Number(Boolean(supplierId)) +
                Number(Boolean(brandId)) +
                Number(Boolean(categoryId)) +
                Number(productSort !== 'catalog')
              }
            >
              <div className="admin-field admin-search">
                <label htmlFor="admin-search">Cari produk</label>
                <input
                  id="admin-search"
                  type="search"
                  maxLength={200}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setProductPage(1);
                  }}
                  placeholder="Nama, merek, ukuran, atau SKU"
                />
              </div>
              <div className="admin-field">
                <label htmlFor="admin-supplier">PT pemasok</label>
                <select
                  id="admin-supplier"
                  value={supplierId}
                  onChange={(event) => {
                    setSupplierId(event.target.value);
                    setBrandId('');
                    setProductPage(1);
                  }}
                >
                  <option value="">Semua pemasok</option>
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="admin-field">
                <label htmlFor="admin-brand">Merek</label>
                <select
                  id="admin-brand"
                  value={brandId}
                  onChange={(event) => {
                    setBrandId(event.target.value);
                    setProductPage(1);
                  }}
                >
                  <option value="">Semua merek</option>
                  {brands.map((brand) => (
                    <option key={brand.id} value={brand.id}>
                      {brand.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="admin-field">
                <label htmlFor="admin-category">Kategori</label>
                <select
                  id="admin-category"
                  value={categoryId}
                  onChange={(event) => {
                    setCategoryId(event.target.value);
                    setProductPage(1);
                  }}
                >
                  <option value="">Semua kategori</option>
                  {catalogCategories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="admin-field">
                <label htmlFor="admin-sort">Urutkan</label>
                <select
                  id="admin-sort"
                  value={productSort}
                  onChange={(event) => {
                    setProductSort(event.target.value);
                    setProductPage(1);
                  }}
                >
                  {PRODUCT_SORTS.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </div>
            </AdminProductFilters>
            <div className="admin-results" ref={productsTop}>
              <p role="status">
                {productView === 'sku' ? (
                  <>
                    <strong>{filtered.length}</strong> SKU dari {groups.length} produk
                  </>
                ) : (
                  <>
                    <strong>{groups.length}</strong> produk ({filtered.length} SKU)
                  </>
                )}
                {hasFilters && ` cocok dengan filter · total ${productCount} produk`}
              </p>
              {hasFilters && (
                <button type="button" className="admin-text-button" onClick={reset}>
                  Reset filter
                </button>
              )}
              <div className="admin-view-switch" role="group" aria-label="Tampilan katalog">
                {PRODUCT_VIEWS.map((entry) => (
                  <button
                    type="button"
                    key={entry.id}
                    title={entry.hint}
                    aria-pressed={productView === entry.id}
                    onClick={() => changeProductView(entry.id)}
                  >
                    <AdminViewIcon name={entry.id} />
                    {entry.name}
                  </button>
                ))}
              </div>
            </div>
            {filtered.length ? (
              <>
                {productView !== 'sku' && (
                  <div className={'admin-bulk-bar' + (selection.length ? ' is-active' : '')}>
                    <label className="admin-bulk-all">
                      <input type="checkbox" checked={allOnPage} onChange={togglePage} />
                      {selection.length
                        ? `${selection.length} produk dipilih`
                        : 'Pilih semua di halaman ini'}
                    </label>
                    {selection.length > 0 && (
                      <div className="admin-bulk-actions">
                        {statusMode && (
                          <>
                            <button
                              type="button"
                              className="admin-secondary"
                              disabled={bulkBusy}
                              onClick={() => bulkAvailability(true)}
                            >
                              Tandai Tersedia
                            </button>
                            <button
                              type="button"
                              className="admin-secondary"
                              disabled={bulkBusy}
                              onClick={() => bulkAvailability(false)}
                            >
                              Tandai Kosong
                            </button>
                          </>
                        )}
                        <label className="visually-hidden" htmlFor="admin-bulk-move">
                          Pindah ke kategori
                        </label>
                        <select
                          id="admin-bulk-move"
                          value={moveTarget}
                          disabled={bulkBusy}
                          onChange={(event) => setMoveTarget(event.target.value)}
                        >
                          <option value="">Pindah ke kategori…</option>
                          {catalogCategories.map((category) => (
                            <optgroup key={category.id} label={category.name}>
                              {category.children.map((child) => (
                                <option key={child.id} value={`${category.id}/${child.id}`}>
                                  {child.name}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="admin-primary"
                          disabled={bulkBusy || !moveTarget}
                          onClick={bulkMove}
                        >
                          {bulkBusy ? 'Menyimpan…' : 'Pindahkan'}
                        </button>
                        <button
                          type="button"
                          className="admin-text-button"
                          disabled={bulkBusy}
                          onClick={() => setSelectedGroups([])}
                        >
                          Batal pilih
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {productView === 'grid' && (
                  <ul className="admin-product-grid">
                    {productPagination.items.map((group) => (
                      <li
                        key={group.groupId}
                        className={
                          'admin-product-tile' +
                          (selectedGroups.includes(group.groupId) ? ' is-selected' : '')
                        }
                      >
                        <input
                          type="checkbox"
                          className="admin-product-select"
                          checked={selectedGroups.includes(group.groupId)}
                          onChange={() => toggleGroup(group.groupId)}
                          aria-label={`Pilih ${group.baseName}`}
                        />
                        <button
                          type="button"
                          className="admin-product-tile-media"
                          disabled={Boolean(deleting)}
                          onClick={() => startEdit(group.groupId)}
                          tabIndex={-1}
                          aria-hidden="true"
                        >
                          <ProductImage product={group.first} variant="card" />
                          <span className="admin-product-tile-count">{group.skus.length} SKU</span>
                        </button>
                        <div className="admin-product-tile-body">
                          <small className="admin-product-tile-meta">
                            {group.brand}
                            {group.suppliers.length ? ` · ${group.suppliers.join(', ')}` : ''}
                          </small>
                          <h3>{group.baseName}</h3>
                          <p className="admin-price">{priceRange(group)}</p>
                          <ProductStatus
                            group={group}
                            onAddPhoto={() => startEdit(group.groupId)}
                          />
                          <VariantChips group={group} />
                        </div>
                        {groupActions(group)}
                      </li>
                    ))}
                  </ul>
                )}
                {productView === 'list' && (
                  <div className="admin-product-rows">
                    <div className="admin-product-rows-head" aria-hidden="true">
                      <span />
                      <span>Produk</span>
                      <span>Merek / PT pemasok</span>
                      <span>Varian</span>
                      <span>Harga</span>
                      <span>Tindakan</span>
                    </div>
                    <ul>
                      {productPagination.items.map((group) => (
                        <li
                          key={group.groupId}
                          className={selectedGroups.includes(group.groupId) ? 'is-selected' : ''}
                        >
                          <input
                            type="checkbox"
                            className="admin-product-select"
                            checked={selectedGroups.includes(group.groupId)}
                            onChange={() => toggleGroup(group.groupId)}
                            aria-label={`Pilih ${group.baseName}`}
                          />
                          <div className="admin-product-identity">
                            <div className="admin-product-image">
                              <ProductImage product={group.first} variant="thumbnail" />
                            </div>
                            <div>
                              <strong>{group.baseName}</strong>
                              <small>{group.skus.length} SKU</small>
                              <ProductStatus
                                group={group}
                                onAddPhoto={() => startEdit(group.groupId)}
                              />
                            </div>
                          </div>
                          <div className="admin-product-rows-meta">
                            <span>{group.brand}</span>
                            <small>{group.suppliers.join(', ') || 'Belum ditentukan'}</small>
                          </div>
                          <VariantChips group={group} />
                          <p className="admin-price">{priceRange(group)}</p>
                          {groupActions(group)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {productView === 'sku' && (
                  <>
                    <div className="admin-table-wrap">
                      <table className="admin-table">
                        <caption className="admin-sr-only">
                          Daftar produk, pemasok, merek, ukuran, dan harga
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col">Produk / SKU</th>
                            <th scope="col">PT pemasok</th>
                            <th scope="col">Merek</th>
                            <th scope="col">Ukuran / kemasan</th>
                            <th scope="col">Harga</th>
                            <th scope="col">Tindakan</th>
                          </tr>
                        </thead>
                        <tbody>
                          {productPagination.items.map((product) => (
                            <tr key={product.id}>
                              <td>
                                <ProductIdentity product={product} />
                              </td>
                              <td>{product.supplier?.name || 'Belum ditentukan'}</td>
                              <td>{product.brand}</td>
                              <td>
                                <span className="admin-size">{displaySize(product.sizeLabel)}</span>
                                <small className="admin-packaging">{packagingLabel(product)}</small>
                              </td>
                              <td className="admin-price">{rupiah(product.price)}</td>
                              <td>{actions(product)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <ul className="admin-mobile-products">
                      {productPagination.items.map((product) => (
                        <li key={product.id}>
                          <ProductIdentity product={product} />
                          <dl>
                            <div>
                              <dt>PT pemasok</dt>
                              <dd>{product.supplier?.name || 'Belum ditentukan'}</dd>
                            </div>
                            <div>
                              <dt>Merek</dt>
                              <dd>{product.brand}</dd>
                            </div>
                            <div>
                              <dt>Ukuran / kemasan</dt>
                              <dd>
                                <span className="admin-size">{displaySize(product.sizeLabel)}</span>
                                <small className="admin-packaging">{packagingLabel(product)}</small>
                              </dd>
                            </div>
                            <div>
                              <dt>Harga</dt>
                              <dd className="admin-price">{rupiah(product.price)}</dd>
                            </div>
                          </dl>
                          {actions(product)}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <AdminPager
                  page={productPagination.page}
                  pages={productPagination.pages}
                  total={productPagination.total}
                  pageSize={24}
                  unit={productView === 'sku' ? 'SKU' : 'produk'}
                  label="Halaman katalog produk"
                  onPage={goToProductPage}
                />
              </>
            ) : (
              <div className="admin-empty">
                <h3>Produk tidak ditemukan</h3>
                <p>Coba kata pencarian lain atau reset filter untuk melihat seluruh produk.</p>
                <button className="admin-primary" type="button" onClick={reset}>
                  Reset filter
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
