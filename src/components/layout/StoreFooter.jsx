import useCompany from '../../state/useCompany';
import { useCallback, useId, useRef, useState } from 'react';
import { creatorProfile } from '../../data/creatorProfile';
import { goToHome } from '../../state/shopNavigation';
import { workflowUsesServer } from '../../data/adminStore';
import CompanyBrand from './CompanyBrand';
import { whatsappHref } from '../../data/whatsappLink';
import CreatorProfileDialog from './CreatorProfileDialog';
import './StoreFooter.css';
const copyrightYear = new Date().getFullYear();

function FooterIcon({ name }) {
  const paths = {
    place: (
      <>
        <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
        <circle cx="12" cy="10" r="2.5" />
      </>
    ),
    time: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    truck: (
      <>
        <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" />
        <circle cx="7" cy="18" r="1.6" />
        <circle cx="17" cy="18" r="1.6" />
      </>
    ),
    mail: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    ),
    chat: <path d="M21 12a9 9 0 0 1-13.5 7.8L3 21l1.2-4.4A9 9 0 1 1 21 12z" />,
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

// workPage: Keranjang and Order Cepat. On a phone those are work screens, so the footer and the
// WhatsApp help band are left out there (StoreFooter.css).
export default function StoreFooter({ workPage = false }) {
  const { profile: companyProfile } = useCompany();
  // The footer follows Pengaturan perusahaan → Tampilan beranda, like the home page.
  const fresh = companyProfile.newHome === true;
  const whatsapp = whatsappHref(companyProfile.phone);
  const summary = String(companyProfile.description || '').split(/(?<=\.)\s/)[0];
  const [profileOpen, setProfileOpen] = useState(false);
  const creditRef = useRef(null);
  const profileId = useId();
  const closeProfile = useCallback(() => setProfileOpen(false), []);
  const openHome = (event) => {
    if (
      event.defaultPrevented ||
      event.button > 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    goToHome();
  };

  return (
    <>
      <footer
        className={
          'store-footer' +
          (fresh ? ' store-footer--new' : '') +
          (workPage ? ' store-footer--work' : '')
        }
      >
        {fresh && whatsapp && (
          <div className="store-footer-help">
            <div>
              <h2>Butuh bantuan pesan atau cek stok?</h2>
              <p>
                Chat {companyProfile.shortName} di WhatsApp
                {companyProfile.openingHours ? ' · ' + companyProfile.openingHours : ''}.
              </p>
            </div>
            <a href={whatsapp} target="_blank" rel="noopener noreferrer">
              <FooterIcon name="chat" />
              Chat WhatsApp
              <span className="store-footer-help-number"> · {companyProfile.phone}</span>
            </a>
          </div>
        )}
        {fresh ? (
          <div className="store-footer-inner store-footer-inner--new">
            <div className="store-footer-identity">
              <a
                className="store-footer-brand"
                href="#/"
                onClick={openHome}
                aria-label={`${companyProfile.shortName}, kembali ke atas beranda`}
              >
                <CompanyBrand />
              </a>
              {summary && <p>{summary}</p>}
            </div>
            <div className="store-footer-reach">
              <h2>Hubungi kami</h2>
              {companyProfile.address && (
                <div className="store-footer-line">
                  <FooterIcon name="place" />
                  <address>{companyProfile.address}</address>
                </div>
              )}
              {companyProfile.openingHours && (
                <div className="store-footer-line">
                  <FooterIcon name="time" />
                  <span>{companyProfile.openingHours}</span>
                </div>
              )}
              {companyProfile.deliveryArea && (
                <div className="store-footer-line">
                  <FooterIcon name="truck" />
                  <span>Antar: {companyProfile.deliveryArea}</span>
                </div>
              )}
              {companyProfile.email && (
                <div className="store-footer-line">
                  <FooterIcon name="mail" />
                  <a href={`mailto:${companyProfile.email}`}>{companyProfile.email}</a>
                </div>
              )}
              {companyProfile.phone && !whatsapp && (
                <div className="store-footer-line">
                  <FooterIcon name="chat" />
                  <span>{companyProfile.phone}</span>
                </div>
              )}
            </div>
            <nav aria-label="Informasi toko">
              <h2>Informasi</h2>
              <a href="#/tentang">Profil {companyProfile.shortName}</a>
              <a href="#/bantuan">Cara pesan &amp; bantuan</a>
              <a href="#/pengiriman">Pengiriman</a>
              <a href="#/pembatalan">Pembatalan dan retur</a>
              <a href="#/privasi">Informasi privasi</a>
            </nav>
            <nav aria-label="Bantuan belanja">
              <h2>Belanja</h2>
              <a href="#/cari?q=">Seluruh katalog</a>
              <a href="#/cari?q=&promo=1">Sedang promo</a>
              <a href="#/keranjang">Keranjang belanja</a>
              <a href="#/pesanan">Pesanan saya</a>
            </nav>
          </div>
        ) : (
          <div className="store-footer-inner">
            <div className="store-footer-identity">
              <a
                className="store-footer-brand"
                href="#/"
                onClick={openHome}
                aria-label={`${companyProfile.shortName}, kembali ke atas beranda`}
              >
                <CompanyBrand />
              </a>
              <p className="store-footer-company">{companyProfile.legalName}</p>
              <p>{companyProfile.description}</p>
              <div className="store-footer-contact">
                {companyProfile.address && <address>{companyProfile.address}</address>}
                {companyProfile.email && (
                  <a href={`mailto:${companyProfile.email}`}>{companyProfile.email}</a>
                )}
                {companyProfile.phone && (
                  <a href={`tel:${companyProfile.phone.replace(/[^+\d]/g, '')}`}>
                    {companyProfile.phone}
                  </a>
                )}
              </div>
            </div>
            <nav aria-label="Informasi toko">
              <h2>Informasi {companyProfile.shortName}</h2>
              <a href="#/tentang">Profil {companyProfile.shortName}</a>
              <a href="#/privasi">Informasi privasi</a>
              <a href="#/pengiriman">Pengiriman</a>
              <a href="#/pembatalan">Pembatalan dan retur</a>
            </nav>
            <nav aria-label="Bantuan belanja">
              <h2>Belanja dengan mudah</h2>
              <a href="#/bantuan">Pusat bantuan</a>
              <a href="#/cari?q=">Seluruh katalog</a>
              <a href="#/keranjang">Keranjang belanja</a>
              <a href="#/pesanan">Pesanan saya</a>
            </nav>
          </div>
        )}
        <div className="store-footer-bottom">
          <div className="store-footer-credit">
            <span>
              © {copyrightYear} {fresh ? companyProfile.legalName : companyProfile.shortName + '.'}
            </span>
            <span className="store-footer-creator">
              Dikembangkan oleh{' '}
              <button
                ref={creditRef}
                type="button"
                aria-label={`Lihat profil ${creatorProfile.name}`}
                aria-haspopup="dialog"
                aria-controls={profileOpen ? profileId : undefined}
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen(true)}
              >
                {creatorProfile.name}
              </button>
            </span>
          </div>
          <span className="store-footer-simulation">
            {fresh && workflowUsesServer
              ? ''
              : workflowUsesServer
                ? 'Pembayaran online belum diaktifkan.'
                : 'Pembelian dan pembayaran masih simulasi.'}
          </span>
        </div>
      </footer>
      {profileOpen && (
        <CreatorProfileDialog id={profileId} onClose={closeProfile} returnFocusRef={creditRef} />
      )}
    </>
  );
}
