import React, { createContext, useContext } from 'react';
import { healthCheck } from '../services/api';
import usePolling from '../hooks/usePolling';

const HealthContext = createContext(null);

/**
 * Polls GET /api/health once for the whole app shell, so the top bar, the
 * overview page and the sidebar agree on what is connected.
 */
export const HealthProvider = ({ children, intervalMs = 15000 }) => {
  const { data, error, loading, refresh } = usePolling(async () => (await healthCheck()).data, intervalMs);
  return (
    <HealthContext.Provider value={{ health: data, error, loading, refresh, reachable: !error && Boolean(data) }}>
      {children}
    </HealthContext.Provider>
  );
};

export const useHealth = () => useContext(HealthContext) || { health: null, error: null, loading: false, reachable: false, refresh: () => {} };
