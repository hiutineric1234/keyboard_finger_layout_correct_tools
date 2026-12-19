/**
 * Integration bridge for embedding FingerSense inside "Improve Training V2 Project"
 * (or reading live stats via window.FingerSenseBridge / iframe postMessage).
 */

export function initBridge({ getStats, resetStats, getMode }) {
  const subscribers = new Set();

  const api = {
    version: '1.0',
    getStats: () => getStats(),
    resetStats: () => resetStats(),
    getMode: () => getMode(),
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    exportJSON() {
      return JSON.stringify(getStats(), null, 2);
    },
  };

  if (typeof window !== 'undefined') {
    window.FingerSenseBridge = api;
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('message', (ev) => {
        if (!ev?.data || typeof ev.data !== 'object') return;
        if (ev.data.type === 'fingersense:get-stats') {
          try {
            ev.source?.postMessage(
              { type: 'fingersense:stats', data: getStats() },
              '*'
            );
          } catch {
            // ignore cross-origin postMessage failures
          }
        }
      });
    }
  }

  return function notifyKeypress(eventData) {
    for (const fn of subscribers) {
      try {
        fn(eventData);
      } catch {
        // isolate subscriber errors
      }
    }
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      try {
        window.parent.postMessage(
          { type: 'fingersense:keypress', data: eventData },
          '*'
        );
      } catch {
        // ignore cross-origin postMessage failures
      }
    }
  };
}
