import { useEffect, useState } from 'react';
import { accountApi } from '../components/account/accountApi';
import { workflowUsesServer } from '../data/adminStore';
import { products } from '../data/products';
import { productsForGroups } from '../data/recommendations';

/**
 * "Beli lagi" and "Mungkin cocok untuk Anda" for the signed-in account, from its own and its
 * stores' orders (server/recommendations.js). Null while loading, for guests, without the
 * server, or when the request fails: callers then keep their usual catalog selection.
 */
export default function useRecommendations(userId, limit = 8) {
  const [data, setData] = useState(null);
  const enabled = Boolean(userId) && workflowUsesServer;
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    accountApi('/api/recommendations')
      .then((value) => {
        if (active) setData({ ...value, userId });
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, [enabled, userId]);
  if (!enabled || !data || data.userId !== userId) return null;
  return {
    basis: data.basis,
    buyAgain: productsForGroups(data.buyAgain, products, limit),
    forYou: productsForGroups(data.forYou, products, limit),
  };
}
