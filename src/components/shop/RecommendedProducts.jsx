import { useShop } from '../../state/useShop';
import ProductCard from './ProductCard';

/** A titled row of product cards: "Barang serupa", "Beli lagi", "Mungkin cocok untuk Anda". */
export default function RecommendedProducts({ id, title, eyebrow, caption, items, link }) {
  const { addItem, favoriteIds, toggleFavorite } = useShop();
  if (!items?.length) return null;
  return (
    <section className="store-featured-products store-recommended" aria-labelledby={id}>
      <header className="section-heading">
        <div>
          {eyebrow && <span className="section-eyebrow">{eyebrow}</span>}
          <h2 id={id}>{title}</h2>
          {caption && <p className="store-featured-caption">{caption}</p>}
        </div>
        {link && (
          <a className="view-all-link" href={link.href}>
            {link.label} →
          </a>
        )}
      </header>
      <div className="product-grid">
        {items.map((product) => (
          <ProductCard
            key={product.groupId || product.id}
            product={product}
            imageLoading="lazy"
            onAdd={addItem}
            isFavorite={favoriteIds.includes(product.id)}
            onToggleFavorite={toggleFavorite}
          />
        ))}
      </div>
    </section>
  );
}
