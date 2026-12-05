import CategoryIcon from '../components/shop/CategoryIcon';
import { useShop } from '../state/useShop';
import {
  availableBrands,
  categories,
  categoryBy,
  catalogHref,
  filterCatalogProducts,
  searchHref,
} from '../data/catalog';
import ProductCard from '../components/shop/ProductCard';
import PromoCarousel from '../components/shop/PromoCarousel';
import VerticalPromoPanel from '../components/shop/VerticalPromoPanel';
import PromotionSection from '../components/shop/PromotionSection';
import SupplierSection from '../components/shop/SupplierSection';
import CategoryShortcuts from '../components/shop/CategoryShortcuts';
import FeaturedProducts from '../components/shop/FeaturedProducts';
import B2BHomeExperience from '../components/shop/B2BHomeExperience';
import NewHome from '../components/shop/NewHome';
import useCompany from '../state/useCompany';
import { productVariants } from '../data/products';
import { promotionOf, usePromotions } from '../data/promotionStore';
import CatalogSearchDropdown from '../components/shop/CatalogSearchDropdown';
import SupplierBrandsPage from './SupplierBrandsPage';
import { brandsForSupplier } from '../data/catalogMasters';
import { suppliers, supplierBy } from '../data/suppliers';
import './Home.css';
import './StorefrontDesign2.css';
import './StorefrontFeatureRail.css';
import './HomeMobile.css';
import './StorefrontHomeRefresh.css';

export default function Home({ catalog = null }) {
  const { addItem, favoriteIds, toggleFavorite, shared, setCartMode } = useShop();
  // Pengaturan perusahaan → Tampilan beranda. Off (the default) keeps the classic home.
  const newHome = useCompany().profile.newHome === true;
  const promotions = usePromotions();
  const b2bHome =
    !catalog && shared?.status === 'ready' && ['sales', 'buyer', 'owner'].includes(shared.role);
  const buyerDashboard = b2bHome && ['buyer', 'owner'].includes(shared.role);
  // Store roles get their own home: buyers a storefront dashboard, Sales the visit schedule.
  const salesHome = b2bHome && shared.role === 'sales';
  const personalHome = !catalog && !b2bHome;
  if (!catalog && shared?.enabled && shared.status === 'loading')
    return (
      <div className="home-container" role="status">
        Memuat pilihan belanja akun…
      </div>
    );
  if (!catalog && shared?.enabled && shared.status === 'error')
    return (
      <div className="home-container" role="alert">
        <h1>Data toko belum dapat dimuat</h1>
        <p>{shared.error || 'Periksa koneksi server dan coba lagi.'}</p>
        <button type="button" className="shop-primary" onClick={shared.retry}>
          Coba lagi
        </button>
      </div>
    );
  if (catalog?.kind === 'category-directory' || catalog?.kind === 'supplier-directory') {
    const categoryDirectory = catalog.kind === 'category-directory';
    const records = categoryDirectory ? categories.length : suppliers.length;
    const pageSize = 12;
    const pageCount = Math.max(1, Math.ceil(records / pageSize));
    const page = Math.min(catalog.page, pageCount);
    const label = categoryDirectory ? 'Kategori produk' : 'Mitra pemasok';
    const base = categoryDirectory ? '#/kategori' : '#/pemasok';
    return (
      <div className="home-container home-landing bam-discovery-directory">
        <nav className="shop-breadcrumb" aria-label="Breadcrumb">
          <a href="#/">Beranda</a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{label}</span>
        </nav>
        <div className="bam-directory-heading">
          <h1>{label}</h1>
          <p>Telusuri {categoryDirectory ? 'kategori' : 'pemasok'} yang tersedia di katalog BAM.</p>
        </div>
        {categoryDirectory ? (
          <CategoryShortcuts page={page} pageSize={pageSize} directory />
        ) : (
          <SupplierSection page={page} pageSize={pageSize} directory />
        )}
        {pageCount > 1 && (
          <nav className="bam-directory-pagination" aria-label={'Halaman ' + label}>
            {page > 1 && <a href={base + '?halaman=' + (page - 1)}>← Sebelumnya</a>}
            <span>
              Halaman {page} dari {pageCount}
            </span>
            {page < pageCount && <a href={base + '?halaman=' + (page + 1)}>Berikutnya →</a>}
          </nav>
        )}
      </div>
    );
  }
  if (!catalog)
    return (
      <div
        className={
          'home-container home-landing' +
          (b2bHome ? ' home-landing--role' : '') +
          (buyerDashboard ? ' home-landing--buyer-dashboard' : '') +
          (salesHome ? ' home-landing--sales' : '') +
          (personalHome ? ' home-landing--personal' : '')
        }
      >
        {newHome && !salesHome ? (
          <NewHome />
        ) : buyerDashboard || salesHome ? (
          <B2BHomeExperience shared={shared} onCartMode={setCartMode} />
        ) : (
          <>
            <div className="home-feature-rail" aria-label="Banner dan pilihan promo BAM">
              <PromoCarousel />
              <VerticalPromoPanel personal={personalHome} />
            </div>
            <div
              className="home-discovery-row bam-compact-discovery"
              aria-label="Kategori dan mitra pemasok BAM"
            >
              <CategoryShortcuts compact />
              <SupplierSection compact />
            </div>
            <PromotionSection />
            <FeaturedProducts personal={personalHome} />
          </>
        )}
      </div>
    );
  const category = categoryBy(catalog.categoryId);
  const sub = category?.children.find((item) => item.id === catalog.subcategoryId);
  const query = catalog.query || '';
  const supplier = supplierBy(catalog.supplierId);
  if (supplier && !catalog.brandId)
    return <SupplierBrandsPage supplier={supplier} catalog={catalog} />;
  const brands = supplier ? brandsForSupplier(supplier.id) : availableBrands('');
  const brand = brands.find((item) => item.id === catalog.brandId);
  const scopes = {
    query,
    supplierId: supplier?.id || '',
    brandId: catalog.brandId || '',
    categoryId: category?.id || '',
    subcategoryId: sub?.id || '',
    // No price sorting on the storefront (owner's request); old ?urut= links still open.
    sort: 'popular',
    promo: newHome && catalog.promo === true,
  };
  const href = (next = {}) => catalogHref({ ...scopes, ...next });
  const setFilter = (next) => {
    window.location.assign(href(next));
  };
  const resetHref = catalogHref({ query, sort: scopes.sort });
  const promoActive = scopes.promo;
  // "Sedang promo": products with a running promotion on any of their sizes.
  const onPromo = (product) =>
    productVariants(product.id).some((variant) => promotionOf(variant.id, promotions));
  const filtered = (options) =>
    options.promo ? filterCatalogProducts(options).filter(onPromo) : filterCatalogProducts(options);
  const visible = filtered(scopes);
  const title = query
    ? `Hasil pencarian “${query}”`
    : brand?.name || supplier?.name || sub?.name || category?.name || 'Semua produk';
  const count = (next) => filtered({ ...scopes, ...next }).length;
  // Category and subcategory already show in the Kategori dropdown and the pills; chips are
  // only for supplier and brand, which come from links and have no control on this page.
  const chips = [
    ...(supplier ? [{ id: 'supplier', name: supplier.name, next: { supplierId: '' } }] : []),
    ...(brand ? [{ id: 'brand', name: brand.name, next: { brandId: '' } }] : []),
  ];
  return (
    <div className="home-container category-page">
      <nav className="shop-breadcrumb" aria-label="Breadcrumb">
        <a href="#/">Beranda</a>
        <span aria-hidden="true">/</span>
        {supplier && catalog.brandId && (
          <>
            <a href={href({ brandId: '' })}>{supplier.name}</a>
            <span aria-hidden="true">/</span>
          </>
        )}
        <span aria-current="page">{title}</span>
      </nav>
      <section className="catalog-section" id="catalog" aria-labelledby="catalog-title">
        {supplier && catalog.brandId && (
          <a className="supplier-back-to-brands" href={href({ brandId: '' })}>
            ← Kembali ke merek {supplier.name}
          </a>
        )}
        <div className="store-category-intro">
          <div className="store-category-intro-copy">
            <span className="section-eyebrow">Katalog BAM / Belanja sesuai kebutuhan</span>
            <h1 id="catalog-title">{title}</h1>
            <p>
              {visible.length
                ? 'Temukan pilihan produk, ukuran, dan kemasan dari katalog BAM.'
                : 'Coba pilih kategori atau hapus filter untuk menemukan produk lainnya.'}
            </p>
            <span className="store-category-intro-count">{visible.length} produk ditampilkan</span>
          </div>
          <div className="store-category-intro-symbol" aria-hidden="true">
            <CategoryIcon category={category} />
            <span>BAM.</span>
          </div>
        </div>
        {category && category.children.length > 0 && (
          <nav className="store-subcategory-nav" aria-label={'Subkategori ' + category.name}>
            <a
              className={!sub ? 'is-current' : ''}
              aria-current={!sub ? 'page' : undefined}
              href={href({ subcategoryId: '' })}
            >
              Semua {category.name}
            </a>
            {category.children.map((item) => (
              <a
                key={item.id}
                className={sub?.id === item.id ? 'is-current' : ''}
                aria-current={sub?.id === item.id ? 'page' : undefined}
                href={href({ subcategoryId: item.id })}
              >
                {item.name}
              </a>
            ))}
          </nav>
        )}
        <div className="category-layout">
          <div className="category-results">
            <div className="catalog-toolbar">
              <p role="status">
                <strong>{visible.length}</strong> produk ditemukan
              </p>
              {newHome && (
                <a
                  className="nh-promo-filter"
                  href={href({ promo: !promoActive })}
                  aria-current={promoActive ? 'true' : undefined}
                >
                  Sedang promo{promoActive ? ' ×' : ''}
                </a>
              )}
              {/* One simple choice instead of a filter panel and price sorting. */}
              <CatalogSearchDropdown
                label="Kategori"
                value={category?.id || ''}
                compact
                searchable={false}
                options={[
                  {
                    id: '',
                    name: 'Semua kategori',
                    icon: '▦',
                    count: count({ categoryId: '', subcategoryId: '' }),
                  },
                  ...categories.map((item) => ({
                    id: item.id,
                    name: item.name,
                    icon: <CategoryIcon category={item} />,
                    count: count({ categoryId: item.id, subcategoryId: '' }),
                  })),
                ]}
                onChange={(categoryId) => setFilter({ categoryId, subcategoryId: '' })}
              />
            </div>
            {!!chips.length && (
              <div className="catalog-filter-chips" aria-label="Filter aktif">
                {chips.map((chip) => (
                  <a key={chip.id} href={href(chip.next)} aria-label={'Hapus filter ' + chip.name}>
                    {chip.name}
                    <span aria-hidden="true">×</span>
                  </a>
                ))}
              </div>
            )}
            {visible.length ? (
              <div className="product-grid">
                {visible.map((product, index) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    imageLoading={index < 2 ? 'eager' : 'lazy'}
                    onAdd={addItem}
                    isFavorite={favoriteIds.includes(product.id)}
                    onToggleFavorite={toggleFavorite}
                  />
                ))}
              </div>
            ) : (
              <div className="catalog-empty">
                <span aria-hidden="true">🔎</span>
                <h2>Produk tidak ditemukan</h2>
                <p>Coba kata kunci lain atau hapus filter yang sedang dipilih.</p>
                <a className="view-all-link" href={resetHref}>
                  Hapus filter →
                </a>
                <a className="catalog-empty-all" href={searchHref('')}>
                  Lihat seluruh katalog
                </a>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
