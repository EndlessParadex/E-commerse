import { useContext, useRef, useState } from 'react';
import { DeliveryContext } from '../../state/useDelivery';
import { useShop } from '../../state/useShop';
import useCompany from '../../state/useCompany';
import useRecommendations from '../../state/useRecommendations';
import { products } from '../../data/products';
import { productGallery } from '../../data/productGallery';
import { purchasePackagingLabel } from '../../data/packagingPresentation';
import { displaySize } from '../../data/sizeDisplay.js';
import {
  freeQuantity,
  promotionLabel,
  promotionRunning,
  unitsToNextFree,
} from '../../data/promotions';
import { promotionOf, usePromotions } from '../../data/promotionStore';
import { MAX_ITEM_QUANTITY } from '../../data/orderLimits.js';
import { hasPrice, rupiah } from './shopPresentation';
import ProductImage from './ProductImage';
import CategoryShortcuts from './CategoryShortcuts';
import FeaturedProducts from './FeaturedProducts';
import RecommendedProducts from './RecommendedProducts';
import './NewHome.css';

/**
 * The home switched on in Pengaturan perusahaan ("Gunakan beranda baru"). A signed-in buyer
 * opens on a shopping list of what they usually order, with − / + that write straight to the
 * active cart (the store cart for store buyers). A guest gets who the shop is, how ordering
 * works and how to reach it. Switching the setting off brings the classic home back unchanged.
 */
export default function NewHome() {
  const user = useContext(DeliveryContext)?.user;
  return user ? <ShoppingListHome user={user} /> : <GuestHome />;
}

const whatsappHref = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 8) return '';
  return 'https://wa.me/' + (digits.startsWith('0') ? '62' + digits.slice(1) : digits);
};

function ContactBlock({ profile }) {
  const wa = whatsappHref(profile.phone);
  return (
    <section className="nh-about" aria-labelledby="nh-about-title">
      <div className="nh-about-copy">
        <h2 id="nh-about-title">Tentang {profile.shortName}</h2>
        <p>
          <strong>{profile.legalName}</strong>
          {profile.description ? ' — ' + profile.description : ''}
        </p>
      </div>
      <address className="nh-contact">
        <h3>Hubungi kami</h3>
        {profile.address && (
          <p>
            <span>Alamat</span>
            {profile.address}
          </p>
        )}
        {profile.phone && (
          <p>
            <span>WhatsApp / telepon</span>
            {wa ? (
              <a href={wa} target="_blank" rel="noopener noreferrer">
                {profile.phone}
              </a>
            ) : (
              profile.phone
            )}
          </p>
        )}
        {profile.email && (
          <p>
            <span>Email</span>
            <a href={'mailto:' + profile.email}>{profile.email}</a>
          </p>
        )}
      </address>
    </section>
  );
}

function GuestHome() {
  const { profile, commerce } = useCompany();
  const steps = [
    {
      title: 'Daftarkan toko',
      body: commerce?.verificationRequired
        ? 'Isi nama toko dan alamat antar. Akun diperiksa dulu sebelum bisa memesan.'
        : 'Isi nama toko dan alamat antar untuk mulai memesan.',
    },
    {
      title: 'Pilih barang',
      body: 'Cari di katalog, pilih ukuran dan kemasan, masukkan keranjang.',
    },
    {
      title: 'Terima barang',
      body: profile.codEnabled
        ? 'Barang diantar ke toko. Bayar tunai saat barang sampai.'
        : 'Barang diantar ke toko sesuai jadwal pengiriman.',
    },
  ];
  return (
    <div className="nh-home nh-guest">
      <section className="nh-hero" aria-labelledby="nh-hero-title">
        <div className="nh-hero-copy">
          <span className="nh-pill">Grosir kebutuhan toko · {profile.shortName}</span>
          <h1 id="nh-hero-title">
            Belanja stok toko lebih cepat, langsung dari {profile.shortName}.
          </h1>
          {profile.description && <p>{profile.description}</p>}
          <div className="nh-actions">
            <a className="nh-button nh-button--primary" href="#/daftar">
              Daftarkan toko saya
            </a>
            <a className="nh-button" href="#/cari?q=">
              Lihat katalog
            </a>
          </div>
          <p className="nh-muted">
            Sudah punya akun? <a href="#/login">Masuk</a>
          </p>
        </div>
        <ol className="nh-steps" aria-label="Cara pesan">
          {steps.map((step, index) => (
            <li key={step.title}>
              <span className="nh-step-number" aria-hidden="true">
                {index + 1}
              </span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <CategoryShortcuts compact />
      <FeaturedProducts />
      <ContactBlock profile={profile} />
    </div>
  );
}

const productName = (variant) =>
  variant.baseName
    ? `${variant.baseName} ${displaySize(variant.sizeLabel) || ''}`.trim()
    : variant.name;

function ListRow({ variant, quantity, limit, disabled, onSet, error }) {
  const promotion = promotionOf(variant.id);
  const free = freeQuantity(promotion, quantity);
  // Only suggest "tambah N lagi" when the stock can actually take N more.
  const next = unitsToNextFree(promotion, quantity);
  const more = limit != null && quantity + next > limit ? 0 : next;
  const photo = productGallery(variant)[0];
  const preview = { ...variant, image: photo?.src, imageAlt: photo?.alt };
  const name = productName(variant);
  const unit = (count) => purchasePackagingLabel(variant, count);
  return (
    <li className={'nh-row' + (promotion ? ' is-promo' : '')}>
      <a className="nh-row-image" href={'#/produk/' + variant.id} tabIndex={-1} aria-hidden="true">
        <ProductImage product={preview} loading="lazy" />
      </a>
      <div className="nh-row-copy">
        <a className="nh-row-name" href={'#/produk/' + variant.id}>
          {name}
        </a>
        <span className="nh-row-meta">
          per {unit(1).replace(/^1 /, '')}
          {promotion && <span className="nh-promo-tag">PROMO {promotionLabel(promotion)}</span>}
        </span>
        {promotion && (free > 0 || more > 0) && (
          <span className="nh-row-nudge">
            {free > 0 && `+${unit(free)} gratis. `}
            {more > 0 && `Tambah ${unit(more)} lagi untuk gratis ${promotion.free}.`}
          </span>
        )}
        {limit === 0 && quantity === 0 && <span className="nh-row-stock">Stok sedang habis</span>}
        {limit > 0 && quantity >= limit && (
          <span className="nh-row-stock">Sudah mencapai stok tersedia ({unit(limit)})</span>
        )}
        {error && (
          <span className="nh-row-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <span className="nh-row-price">{hasPrice(variant.price) ? rupiah(variant.price) : '—'}</span>
      <div className="nh-stepper" role="group" aria-label={'Jumlah ' + name}>
        <button
          type="button"
          aria-label={'Kurangi ' + name}
          disabled={disabled || quantity < 1}
          onClick={() => onSet(variant, quantity - 1)}
        >
          −
        </button>
        <output aria-live="polite">{quantity}</output>
        <button
          type="button"
          className="is-add"
          aria-label={'Tambah ' + name}
          disabled={disabled || limit == null || quantity >= limit || !hasPrice(variant.price)}
          onClick={() => onSet(variant, quantity + 1)}
        >
          +
        </button>
      </div>
    </li>
  );
}

function PromoSlides({ exclude }) {
  const state = usePromotions();
  const [index, setIndex] = useState(0);
  const touch = useRef(null);
  const slides = (state.promotions || [])
    .filter((promotion) => promotionRunning(promotion, state.today))
    .map((promotion) => ({
      promotion,
      variant: products.find((item) => item.id === promotion.variantId),
    }))
    .filter(({ variant }) => variant && !exclude.has(variant.groupId || variant.id))
    .slice(0, 6);
  if (!slides.length) return null;
  const current = slides[index % slides.length];
  const go = (step) => setIndex((index + step + slides.length) % slides.length);
  const photo = productGallery(current.variant)[0];
  return (
    <section
      className="nh-promo-card"
      aria-roledescription="carousel"
      aria-label="Promo"
      onTouchStart={(event) => {
        touch.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        const end = event.changedTouches[0]?.clientX;
        touch.current = null;
        if (start != null && end != null && Math.abs(end - start) > 40) go(end < start ? 1 : -1);
      }}
    >
      <div className="nh-promo-head">
        <span>
          PROMO · {(index % slides.length) + 1}/{slides.length}
        </span>
        {slides.length > 1 && (
          <span className="nh-promo-nav">
            <button type="button" aria-label="Promo sebelumnya" onClick={() => go(-1)}>
              ‹
            </button>
            <button type="button" aria-label="Promo berikutnya" onClick={() => go(1)}>
              ›
            </button>
          </span>
        )}
      </div>
      <a className="nh-promo-body" href={'#/produk/' + current.variant.id}>
        <span className="nh-promo-image">
          <ProductImage
            product={{ ...current.variant, image: photo?.src, imageAlt: photo?.alt }}
            loading="lazy"
          />
        </span>
        <span>
          <strong>{productName(current.variant)}</strong>
          <span>{promotionLabel(current.promotion)}</span>
        </span>
      </a>
      <a className="nh-promo-link" href="#/cari?q=&promo=1">
        Lihat semua promo →
      </a>
    </section>
  );
}

function ShoppingListHome({ user }) {
  const { profile } = useCompany();
  const { cart, dispatch, addItem, shared, subtotal, quantity, stockFor } = useShop();
  usePromotions();
  const picks = useRecommendations(user.id, 12);
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState({});
  const storeName = shared?.enabled ? shared.cart?.store?.storeName : '';
  const chooseStore = shared?.enabled && shared.status === 'ready' && !shared.selection?.storeId;
  const locked = shared?.enabled && !chooseStore && !shared.canEdit;
  const rows = picks?.buyAgainItems || [];
  const quantityOf = (id) => cart.find((item) => item.id === id)?.quantity || 0;
  const setQuantity = async (variant, next) => {
    if (busy) return;
    setBusy(variant.id);
    setErrors((value) => ({ ...value, [variant.id]: '' }));
    try {
      const current = quantityOf(variant.id);
      const result =
        next <= 0
          ? await dispatch({ type: 'remove', id: variant.id })
          : current === 0
            ? await addItem(variant, next)
            : await dispatch({ type: 'quantity', id: variant.id, quantity: next });
      if (result === false)
        setErrors((value) => ({
          ...value,
          [variant.id]: 'Belum tersimpan (stok atau keranjang). Periksa keranjang.',
        }));
    } finally {
      setBusy('');
    }
  };
  const bought = new Set((picks?.buyAgain || []).map((item) => item.groupId || item.id));
  return (
    <div className="nh-home nh-member">
      <div className="nh-top">
        <section className="nh-list" aria-labelledby="nh-list-title">
          <p className="nh-muted">
            {storeName ? 'Keranjang toko ' + storeName : 'Keranjang pribadi'}
            {profile.codEnabled ? ' · Bayar di tempat (COD)' : ''}
          </p>
          <h1 id="nh-list-title">Halo, {storeName || user.name || 'Pembeli'}</h1>
          <p className="nh-lead">Barang yang biasa Anda pesan. Atur jumlah, lalu buka keranjang.</p>
          {chooseStore && (
            <p className="nh-note">
              Pilih toko terlebih dahulu di <a href="#/keranjang">Keranjang</a>.
            </p>
          )}
          {locked && (
            <p className="nh-note">
              Keranjang toko sedang diperiksa Admin, jadi jumlah belum bisa diubah.
            </p>
          )}
          {!picks ? (
            <p className="nh-muted" role="status">
              Memuat daftar belanja…
            </p>
          ) : rows.length ? (
            <ul className="nh-rows">
              {rows.map((variant) => (
                <ListRow
                  key={variant.id}
                  variant={variant}
                  quantity={quantityOf(variant.id)}
                  limit={(() => {
                    const stock = stockFor(variant);
                    return stock.failed ? null : Math.min(MAX_ITEM_QUANTITY, stock.maximum);
                  })()}
                  disabled={Boolean(busy) || chooseStore || locked}
                  onSet={setQuantity}
                  error={errors[variant.id]}
                />
              ))}
            </ul>
          ) : (
            <div className="nh-empty">
              <strong>Daftar belanja masih kosong</strong>
              <p>Barang yang pernah Anda pesan akan muncul di sini untuk dipesan ulang.</p>
              <a className="nh-button nh-button--primary" href="#/cari?q=">
                Mulai dari katalog
              </a>
            </div>
          )}
          <div className="nh-list-links">
            <a href="#/cari?q=">+ Tambah dari katalog</a>
            <a href="#/pesanan">Pesanan saya →</a>
          </div>
        </section>
        <aside className="nh-side" aria-label="Ringkasan">
          <section className="nh-cart-card" aria-labelledby="nh-cart-title">
            <h2 id="nh-cart-title">Keranjang</h2>
            <p className="nh-muted">
              {cart.length} jenis · {quantity} kemasan
            </p>
            <p className="nh-cart-total">
              <span>Total</span>
              <strong>{rupiah(subtotal)}</strong>
            </p>
            <a className="nh-button nh-button--primary nh-button--block" href="#/keranjang">
              Buka keranjang
            </a>
          </section>
          <PromoSlides exclude={bought} />
        </aside>
      </div>
      <CategoryShortcuts compact />
      {picks?.forYou?.length ? (
        <RecommendedProducts
          id="nh-for-you-title"
          eyebrow={picks.basis === 'history' ? 'Sesuai belanja Anda' : 'Dari katalog'}
          title="Mungkin cocok untuk Anda"
          items={picks.forYou.slice(0, 8)}
          link={{ href: '#/cari?q=', label: 'Lihat seluruh produk' }}
        />
      ) : (
        <FeaturedProducts />
      )}
      <ContactBlock profile={profile} />
    </div>
  );
}
