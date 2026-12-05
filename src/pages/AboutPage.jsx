import { useContext } from 'react';
import useCompany from '../state/useCompany';
import { DeliveryContext } from '../state/useDelivery';
import { categories, categoryHref } from '../data/catalog';
import { products, groupProducts } from '../data/products';
import { whatsappHref } from '../data/whatsappLink';
import { orderSteps } from '../data/orderSteps';
import { brands } from '../data/catalogMasters';
import { supplierHref } from '../data/suppliers';
import './AboutPage.css';

const mapsHref = (address) =>
  'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address);

/**
 * New "Tentang" page (Pengaturan perusahaan → beranda baru): who the company is, what it sells,
 * how ordering works and how to reach it. Everything comes from the company profile and the
 * catalog; facts left empty in the profile are simply not shown.
 */
export default function AboutPage() {
  const { profile, commerce } = useCompany();
  const user = useContext(DeliveryContext)?.user;
  const groups = groupProducts(products).length;
  const facts = [
    profile.deliveryArea && { label: 'Wilayah antar', value: profile.deliveryArea },
    profile.openingHours && { label: 'Jam operasional', value: profile.openingHours },
    groups > 0 && {
      label: 'Katalog',
      value: `${groups} produk · ${products.length} ukuran & kemasan`,
    },
  ].filter(Boolean);
  const shelves = categories
    .map((category) => ({
      ...category,
      count: groupProducts(products.filter((item) => item.categoryId === category.id)).length,
    }))
    .filter((category) => category.count > 0);
  const makers = brands
    .map((brand) => ({
      ...brand,
      count: groupProducts(products.filter((item) => item.brandId === brand.id)).length,
    }))
    .filter((brand) => brand.count > 0 && brand.supplierIds.length > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'id'));
  const wa = whatsappHref(profile.phone);
  return (
    <div className="store-info-page about-page">
      <nav className="shop-breadcrumb" aria-label="Breadcrumb">
        <a href="#/">Beranda</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">Tentang {profile.shortName}</span>
      </nav>
      <header className="store-info-heading">
        <span className="section-eyebrow">Informasi {profile.shortName}</span>
        <h1>Tentang {profile.shortName}</h1>
      </header>
      <div className="about-body">
        <section className="about-card about-intro" aria-labelledby="about-name">
          <h2 id="about-name">{profile.legalName}</h2>
          {profile.description && <p>{profile.description}</p>}
          {facts.length > 0 && (
            <dl className="about-facts">
              {facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        {shelves.length > 0 && (
          <section className="about-card" aria-labelledby="about-shelves">
            <div className="about-card-head">
              <h2 id="about-shelves">Yang kami sediakan</h2>
              <a href="#/cari?q=">
                Lihat katalog <span aria-hidden="true">→</span>
              </a>
            </div>
            <ul className="about-shelves">
              {shelves.map((category) => (
                <li key={category.id}>
                  <a href={categoryHref(category.id)}>
                    <strong>{category.name}</strong>
                    <span>{category.count} produk</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {makers.length > 0 && (
          <section className="about-card" aria-labelledby="about-brands">
            <div className="about-card-head">
              <h2 id="about-brands">Merek yang kami jual</h2>
              <span className="about-card-note">{makers.length} merek</span>
            </div>
            <ul className="about-brands">
              {makers.map((brand) => (
                <li key={brand.id}>
                  <a href={supplierHref(brand.supplierIds[0], { brandId: brand.id })}>
                    {brand.name}
                    <span>{brand.count}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="about-pair">
          <section className="about-card" aria-labelledby="about-steps">
            <h2 id="about-steps">Cara pesan</h2>
            <ol className="about-steps">
              {orderSteps(profile, commerce).map((step, index) => (
                <li key={step.title}>
                  <span aria-hidden="true">{index + 1}</span>
                  <div>
                    <strong>{step.title}</strong>
                    <p>{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="about-card about-contact" aria-labelledby="about-contact">
            <h2 id="about-contact">Hubungi kami</h2>
            {wa && (
              <a className="about-wa" href={wa} target="_blank" rel="noopener noreferrer">
                Chat WhatsApp · {profile.phone}
              </a>
            )}
            <dl>
              {profile.address && (
                <div>
                  <dt>Alamat</dt>
                  <dd>
                    <address>{profile.address}</address>
                    <a href={mapsHref(profile.address)} target="_blank" rel="noopener noreferrer">
                      Buka di Google Maps <span aria-hidden="true">→</span>
                    </a>
                  </dd>
                </div>
              )}
              {profile.openingHours && (
                <div>
                  <dt>Jam operasional</dt>
                  <dd>{profile.openingHours}</dd>
                </div>
              )}
              {!wa && profile.phone && (
                <div>
                  <dt>Telepon</dt>
                  <dd>
                    <a href={'tel:' + profile.phone.replace(/[^\d+]/g, '')}>{profile.phone}</a>
                  </dd>
                </div>
              )}
              {profile.email && (
                <div>
                  <dt>Email</dt>
                  <dd>
                    <a href={'mailto:' + profile.email}>{profile.email}</a>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        </div>

        {!user && (
          <section className="about-join" aria-labelledby="about-join">
            <div>
              <h2 id="about-join">Punya toko dan ingin belanja grosir?</h2>
              <p>Daftarkan toko Anda untuk melihat harga grosir dan mulai memesan.</p>
            </div>
            <div className="about-join-actions">
              <a className="about-join-primary" href="#/daftar">
                Daftarkan toko
              </a>
              <a className="about-join-secondary" href="#/cari?q=">
                Lihat katalog
              </a>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
