import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Calls `fetcher` now and every `intervalMs`, pausing while the tab is hidden.
 * Keeps the last good data when a request fails, and exposes the error.
 */
export default function usePolling(fetcher, intervalMs) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refresh = useCallback(async () => {
    try {
      const result = await fetcherRef.current();
      setData(result);
      setError(null);
      return result;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let timer;
    let cancelled = false;
    const tick = async () => {
      clearTimeout(timer);
      await refresh();
      // Don't reschedule after unmount, or while the tab is hidden.
      if (!cancelled && document.visibilityState !== 'hidden') timer = setTimeout(tick, intervalMs);
    };
    const onVisible = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') tick();
    };
    tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh, intervalMs]);

  return { data, error, loading, refresh };
}
