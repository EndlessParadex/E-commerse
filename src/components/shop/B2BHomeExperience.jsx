import { useState } from 'react';
import SalesVisitBoard from './SalesVisitBoard';
import SalesStoreSignup from './SalesStoreSignup';
import { storeCartTarget } from '../../data/storeCartTarget';
import StoreBuyerDashboard from './StoreBuyerDashboard';
import './B2BHomeExperience.css';

/**
 * Store roles' home. Buyers and store owners get their storefront dashboard; a Sales opens
 * straight on the visit schedule (stores per day, from server-filtered assignments), because
 * that is the first thing they need at the start of a working day.
 */
export default function B2BHomeExperience({ shared, onCartMode }) {
  const sales = shared.role === 'sales';
  const [selecting, setSelecting] = useState(false);
  const [registering, setRegistering] = useState(false);
  // From a visit-day tab the cart opens for that day; otherwise for the next delivery.
  const selectStore = async (store, visitDate) => {
    if (selecting || shared.busy || shared.uncertain || shared.reading) return;
    setSelecting(true);
    try {
      const target = visitDate
        ? { storeId: store.id, date: visitDate }
        : storeCartTarget(store, shared.selection?.date);
      const chosen = await shared.choose(target);
      if (!chosen) return;
      onCartMode?.('store');
      window.location.hash = '/keranjang';
    } finally {
      setSelecting(false);
    }
  };
  if (!sales) return <StoreBuyerDashboard shared={shared} onCartMode={onCartMode} />;
  const activeCart = shared.cart?.store && shared.canEdit && shared.cart.status === 'open';
  return (
    <div className="bam-sales-home">
      {activeCart && (
        <a
          className="bam-role-home-quick"
          href="#/order-cepat"
          onClick={() => onCartMode?.('store')}
        >
          Lanjutkan Order Cepat · {shared.cart.store.storeName}
          <span aria-hidden="true">→</span>
        </a>
      )}
      {registering ? (
        <SalesStoreSignup
          // The new store must appear under "Semua toko" when the Sales comes back.
          onDone={() => void shared.findStores?.()}
          onCancel={() => setRegistering(false)}
        />
      ) : (
        <SalesVisitBoard
          shared={shared}
          onChoose={selectStore}
          onRegister={() => {
            setRegistering(true);
            window.scrollTo?.(0, 0);
          }}
        />
      )}
      <nav className="bam-sales-home-links" aria-label="Akses lain Sales">
        <a href="#/cari?q=" onClick={() => onCartMode?.('personal')}>
          Belanja pribadi <span aria-hidden="true">→</span>
        </a>
        <span>Keranjang toko difinalisasi oleh Admin BAM.</span>
      </nav>
    </div>
  );
}
