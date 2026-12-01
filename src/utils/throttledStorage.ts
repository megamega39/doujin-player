import type { PersistStorage, StorageValue } from 'zustand/middleware';

/**
 * 書き込みを間引く localStorage。
 * 再生位置のように高頻度で変わる状態を、シリアライズも含めて intervalMs に1回へ抑える。
 */
export function createThrottledStorage<S>(intervalMs: number): PersistStorage<S> {
  const pending = new Map<string, StorageValue<S>>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pending.forEach((value, name) => {
      try {
        localStorage.setItem(name, JSON.stringify(value));
      } catch (e) {
        console.error('Failed to persist state:', e);
      }
    });
    pending.clear();
  };

  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });

  return {
    getItem: (name) => {
      const raw = localStorage.getItem(name);
      if (!raw) return null;
      try {
        return JSON.parse(raw) as StorageValue<S>;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      pending.set(name, value);
      if (!timer) timer = setTimeout(flush, intervalMs);
    },
    removeItem: (name) => {
      pending.delete(name);
      localStorage.removeItem(name);
    },
  };
}
