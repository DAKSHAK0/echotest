// Local-only snapshots. IndexedDB transactions preserve the last good save on quota errors.
export async function openStorage() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("echotest", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("local");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return {
    read: () =>
      new Promise((resolve, reject) => {
        const req = db
          .transaction("local")
          .objectStore("local")
          .get("workspace");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
    write: (data) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("local", "readwrite");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.objectStore("local").put(data, "workspace");
      }),
  };
}
