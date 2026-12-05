import { products, groupProducts } from '../../data/products';
import { useShop } from '../../state/useShop';
import ProductCard from './ProductCard';
import RecommendedProducts from './RecommendedProducts';
import useRecommendations from '../../state/useRecommendations';
import { useContext } from 'react';
import { DeliveryContext } from '../../state/useDelivery';

/** Products come from the active catalog. This is not an invented sales ranking. */
export default function FeaturedProducts({ personal = false } = {}) {
  const { addItem, favoriteIds, toggleFavorite } = useShop();
  const user = useContext(DeliveryContext)?.user;
  const picks = useRecommendations(user?.id);
  const featured = groupProducts(products).slice(0, 8);
  // A signed-in buyer gets suggestions from their own orders instead of the catalog's first page.
  if (picks?.forYou.length)
    return (
      <>
        <RecommendedProducts
          id="buy-again-title"
          eyebrow="Dari pesanan Anda"
          title="Beli lagi"
          caption="Barang yang paling sering Anda pesan."
          items={picks.buyAgain}
          link={{ href: '#/pesanan', label: 'Lihat pesanan' }}
        />
        <RecommendedProducts
          id="store-featured-title"
          eyebrow={picks.basis === 'history' ? 'Sesuai belanja Anda' : 'Langsung dari katalog BAM'}
          title="Mungkin cocok untuk Anda"
          caption={
            picks.basis === 'history'
              ? 'Dari kategori dan merek yang sering Anda beli, yang belum pernah Anda pesan.'
              : 'Mulai belanja; pilihan ini akan menyesuaikan pesanan Anda.'
          }
          items={picks.forYou}
          link={{ href: '#/cari?q=', label: 'Lihat seluruh produk' }}
        />
      </>
    );
  return (
    <section className="store-featured-products" aria-labelledby="store-featured-title">
      <header className="section-heading">
        <div>
          <span className="section-eyebrow">Langsung dari katalog BAM</span>
          <h2 id="store-featured-title">
            {personal ? 'Produk pilihan untuk Anda' : 'Produk untuk kebutuhan toko Anda'}
          </h2>
          <p className="store-featured-caption">
            {personal
              ? 'Temukan produk untuk kebutuhan harian Anda dari katalog BAM.'
              : 'Pilih produk dan kemasan yang sesuai kebutuhan belanja Anda.'}
          </p>
        </div>
        <a className="view-all-link" href="#/cari?q=">
          Lihat seluruh produk →
        </a>
      </header>
      {featured.length ? (
        <div className="product-grid">
          {featured.map((product, index) => (
            <ProductCard
              key={product.groupId || product.id}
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
          <h3>Belum ada produk tersedia</h3>
          <p>Produk akan tampil setelah katalog BAM memiliki barang.</p>
        </div>
      )}
    </section>
  );
}
