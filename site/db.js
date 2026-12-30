// Almacenamiento local con IndexedDB: funciona sin internet y sobrevive a reinicios.
(function () {
  const NOMBRE = "bitacora-lab";
  const VERSION = 1;
  let conexion = null;

  function abrir() {
    if (conexion) return Promise.resolve(conexion);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(NOMBRE, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("registros")) {
          const s = db.createObjectStore("registros", { keyPath: "id" });
          s.createIndex("sync", "sync");
          s.createIndex("dia", "dia");
        }
        if (!db.objectStoreNames.contains("alumnos")) db.createObjectStore("alumnos", { keyPath: "clave" });
        if (!db.objectStoreNames.contains("vinculos")) db.createObjectStore("vinculos", { keyPath: "token_hash" });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "k" });
      };
      req.onsuccess = () => { conexion = req.result; resolve(conexion); };
      req.onerror = () => reject(req.error);
    });
  }

  function tx(store, modo, fn) {
    return abrir().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(store, modo);
      const s = t.objectStore(store);
      let resultado;
      Promise.resolve(fn(s)).then(r => { resultado = r; });
      t.oncomplete = () => resolve(resultado);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  function pedir(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  self.DB = {
    put: (store, valor) => tx(store, "readwrite", s => { s.put(valor); }),
    putMany: (store, valores) => tx(store, "readwrite", s => { valores.forEach(v => s.put(v)); }),
    get: (store, clave) => abrir().then(db => pedir(db.transaction(store).objectStore(store).get(clave))),
    all: (store) => abrir().then(db => pedir(db.transaction(store).objectStore(store).getAll())),
    porIndice: (store, indice, valor) =>
      abrir().then(db => pedir(db.transaction(store).objectStore(store).index(indice).getAll(valor))),
    borrar: (store, clave) => tx(store, "readwrite", s => { s.delete(clave); }),
    reemplazar: (store, valores) => tx(store, "readwrite", s => { s.clear(); valores.forEach(v => s.put(v)); }),
    getMeta: (k, porDefecto) => self.DB.get("meta", k).then(r => (r ? r.v : porDefecto)),
    setMeta: (k, v) => self.DB.put("meta", { k, v })
  };
})();
