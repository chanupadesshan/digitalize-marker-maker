// Small helpers used by more than one file.
export const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Where the screenshots of the open job are kept: too big for sessionStorage.
export const openDb = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const request = indexedDB.open('markerMaking', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('screens');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
