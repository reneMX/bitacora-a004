// Comunicación con Google Sheets (Apps Script). La usan la página y el service worker
// (este último sube datos en segundo plano cuando vuelve el internet, en Chrome y Edge).
// Todas las peticiones van por POST con el código del equipo: nada viaja en la URL.
(function () {
  function base() {
    return Object.assign({ URL_SHEETS: "", LABORATORIO: "A-004" }, self.BITACORA_CONFIG || {});
  }

  // URL permitida: solo la aplicación web de Apps Script (o localhost para pruebas).
  const RX_GOOGLE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{10,200}\/exec$/;
  const RX_LOCAL = /^http:\/\/localhost:\d{2,5}\/exec$/;
  const RX_URL = { test: (u) => typeof u === "string" && u.length <= 260 && (RX_GOOGLE.test(u) || RX_LOCAL.test(u)) };
  const RX_CODIGO = /^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/;

  // Acepta el código con o sin guiones, en mayúsculas o minúsculas, y lo deja como XXXX-XXXX-...
  function normalizarCodigo(s) {
    const limpio = String(s || "").toUpperCase().replace(/[^A-F0-9]/g, "");
    if (limpio.length !== 24) return "";
    return limpio.match(/.{4}/g).join("-");
  }

  async function ajustes() {
    const cfg = (await self.DB.getMeta("cfg", {})) || {};
    const c = base();
    const url = String(cfg.url || c.URL_SHEETS || "").trim();
    return {
      url: RX_URL.test(url) ? url : "",
      urlInvalida: !!url && !RX_URL.test(url),
      codigo: RX_CODIGO.test(cfg.codigo || "") ? cfg.codigo : "",
      dispositivo: cfg.nombre || "Sin nombre",
      laboratorio: c.LABORATORIO
    };
  }

  async function pedirJSON(url, opciones) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), (opciones && opciones.timeoutMs) || 25000);
    try {
      const extra = Object.assign({}, opciones || {});
      delete extra.timeoutMs;
      const resp = await fetch(url, Object.assign({ signal: ctrl.signal, redirect: "follow", cache: "no-store", credentials: "omit" }, extra));
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const texto = await resp.text();
      if (texto.length > 5000000) throw new Error("respuesta demasiado grande");
      try {
        return JSON.parse(texto);
      } catch (e) {
        throw new Error("Sheets no devolvió datos (¿la implementación está como 'Cualquier usuario'?)");
      }
    } finally {
      clearTimeout(t);
    }
  }

  // Llama a una acción del Apps Script con el código de este equipo (o con uno dado, al configurarlo).
  async function api(accion, datos, opciones) {
    const a = await ajustes();
    const url = (opciones && opciones.url) || a.url;
    const codigo = (opciones && opciones.codigo) || a.codigo;
    if (!url) throw new Error("sin URL de Sheets");
    if (!codigo) throw new Error("equipo sin código");
    const r = await pedirJSON(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({}, datos || {}, { accion, codigo })),
      timeoutMs: opciones && opciones.timeoutMs
    });
    if (!r || typeof r !== "object") throw new Error("respuesta inválida");
    return r;
  }

  function paraEnviar(r) {
    const copia = {};
    ["id", "tipo", "matricula", "nombre", "estacion", "fecha_local", "ts", "modo", "laboratorio", "grupo", "correo", "token_hash"]
      .forEach((k) => { if (r[k] !== undefined && r[k] !== "") copia[k] = r[k]; });
    return copia;
  }

  let enCurso = null;

  // Sube todo lo pendiente. Lanza error si no hay red, para que el navegador reintente.
  function subirPendientes() {
    if (enCurso) return enCurso;
    enCurso = (async () => {
      const a = await ajustes();
      if (!a.url || !a.codigo) return { enviados: 0, sinConfigurar: true };
      const pendientes = (await self.DB.porIndice("registros", "sync", 0)).sort((x, y) => x.ts.localeCompare(y.ts));
      let enviados = 0, rechazados = 0;
      for (let i = 0; i < pendientes.length; i += 100) {
        const lote = pendientes.slice(i, i + 100);
        const resp = await api("registrar", { registros: lote.map(paraEnviar) });
        if (!resp.ok) throw new Error(resp.error || "respuesta inválida");
        const recibidos = new Set(Array.isArray(resp.recibidos) ? resp.recibidos : []);
        const motivos = new Map((Array.isArray(resp.rechazados) ? resp.rechazados : []).filter((x) => x && x.id).map((x) => [x.id, String(x.motivo || "inválido").slice(0, 80)]));
        const enviado = new Date().toISOString();
        const marcados = lote
          .filter((r) => recibidos.has(r.id) || motivos.has(r.id))
          .map((r) => Object.assign({}, r, { sync: 1, enviado }, motivos.has(r.id) ? { rechazado: motivos.get(r.id) } : {}));
        await self.DB.putMany("registros", marcados);
        enviados += marcados.length;
        rechazados += motivos.size;
      }
      if (enviados) await self.DB.setMeta("ultimoEnvio", new Date().toISOString());
      return { enviados, rechazados };
    })().finally(() => { enCurso = null; });
    return enCurso;
  }

  self.SyncCore = { ajustes, pedirJSON, api, subirPendientes, normalizarCodigo, RX_URL, RX_CODIGO };
})();
