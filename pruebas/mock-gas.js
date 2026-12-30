// Ejecuta el Codigo.gs real con una imitación mínima de SpreadsheetApp para probar la app.
const fs = require("fs");
const http = require("http");
const vm = require("vm");

class Rango {
  constructor(h, r, c, nr, nc) { Object.assign(this, { h, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const fila = this.h.data[this.r - 1 + i] || [];
      const o = [];
      for (let j = 0; j < this.nc; j++) o.push(fila[this.c - 1 + j] ?? "");
      out.push(o);
    }
    return out;
  }
  setValues(v) {
    if (this.r + this.nr - 1 > this.h.maxRows) throw new Error("Rango fuera de la hoja");
    v.forEach((fila, i) => {
      const idx = this.r - 1 + i;
      this.h.data[idx] = this.h.data[idx] || [];
      fila.forEach((x, j) => {
        const s = typeof x === "string" && x.startsWith("'") ? x.slice(1) : x;
        this.h.data[idx][this.c - 1 + j] = s;
      });
    });
    return this;
  }
  setNumberFormat() { return this; }
  setValue(x) { return this.setValues([[x]]); }
  getValue() { return this.getValues()[0][0]; }
  setFontWeight() { return this; }
}

class Hoja {
  constructor(nombre) { this.nombre = nombre; this.data = []; this.maxRows = 1000; }
  getRange(r, c, nr = 1, nc = 1) { return new Rango(this, r, c, nr, nc); }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some((x) => x !== "" && x != null)) return i + 1;
    return 0;
  }
  getLastColumn() { return Math.max(0, ...this.data.map((f) => (f || []).length)); }
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(_, n) { this.maxRows += n; }
  insertRowBefore(r) { this.data.splice(r - 1, 0, []); this.maxRows += 1; }
  setFrozenRows() {}
  getName() { return this.nombre; }
}

const hojas = {};
const ss = {
  getSheetByName: (n) => hojas[n] || null,
  getSheets: () => Object.values(hojas),
  insertSheet: (n) => (hojas[n] = new Hoja(n)),
  setSpreadsheetTimeZone() {}
};
const cache = new Map();

function formatDate(d, tz, patron) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const base = `${p.year}-${p.month}-${p.day}`;
  return patron === "yyyy-MM-dd" ? base : `${base} ${p.hour === "24" ? "00" : p.hour}:${p.minute}:${p.second}`;
}

const contexto = {
  SpreadsheetApp: { getActiveSpreadsheet: () => ss },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
  ContentService: { createTextOutput: (s) => ({ s, setMimeType() { return this; } }), MimeType: { JSON: "json" } },
  Utilities: {
    formatDate,
    getUuid: () => require("crypto").randomUUID(),
    DigestAlgorithm: { SHA_256: "sha256" },
    Charset: { UTF_8: "utf8" },
    computeDigest: (alg, texto) => Array.from(require("crypto").createHash("sha256").update(String(texto), "utf8").digest()).map((b) => (b > 127 ? b - 256 : b))
  },
  console
};
vm.createContext(contexto);
vm.runInContext(fs.readFileSync(process.argv[2], "utf8"), contexto);
contexto.configurar();
// Prueba de reinstalación: volver a ejecutar configurar no borra datos.
if (process.env.PRUEBA_CONFIGURAR) {
  hojas.Alumnos.data = [["18-003-0123", "Ana López Pérez", "ISW 3A", ""], ["19-003-0456", "Bruno Díaz", "ISW 5B", ""]];
  hojas.Registros.data.push(["x", "entrada"]);
  contexto.configurar(); contexto.configurar();
  console.log(JSON.stringify({ alumnos: hojas.Alumnos.data, registros: hojas.Registros.data }));
  process.exit(0);
}

let peticiones = 0;
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
  if (url.pathname === "/__dump") { res.writeHead(200, cors); res.end(JSON.stringify({ peticiones, hojas: Object.fromEntries(Object.entries(hojas).map(([k, h]) => [k, h.data])) })); return; }
  if (url.pathname === "/__equipo") {
    const codigo = contexto.crearDispositivo_(url.searchParams.get("nombre") || "Equipo prueba");
    res.writeHead(200, cors); res.end(JSON.stringify({ codigo })); return;
  }
  if (url.pathname === "/__desactivar") {
    const n = contexto.desactivarDispositivo_(url.searchParams.get("nombre") || "");
    res.writeHead(200, cors); res.end(JSON.stringify({ n })); return;
  }
  if (url.pathname === "/__cache") { cache.clear(); res.writeHead(200, cors); res.end("{}"); return; }
  if (url.pathname === "/__raw") {
    let cuerpo = ""; req.on("data", (c) => (cuerpo += c)); req.on("end", () => {
      const { hoja, desde, filas } = JSON.parse(cuerpo);
      const h = hojas[hoja] || (hojas[hoja] = new Hoja(hoja));
      h.data = h.data.slice(0, desde - 1);
      h.getRange(desde, 1, filas.length, Math.max(...filas.map(f => f.length))).setValues(filas.map(f => { const o = f.slice(); while (o.length < Math.max(...filas.map(x => x.length))) o.push(""); return o; }));
      res.writeHead(200, cors); res.end("{}");
    }); return;
  }
  if (url.pathname === "/__seed") {
    let cuerpo = ""; req.on("data", (c) => (cuerpo += c)); req.on("end", () => {
      const filas = JSON.parse(cuerpo);
      hojas.Alumnos.getRange(2, 1, filas.length, filas[0].length).setValues(filas);
      cache.clear(); res.writeHead(200, cors); res.end("{}");
    }); return;
  }
  peticiones++;
  if (req.method === "GET") {
    const out = contexto.doGet({ parameter: Object.fromEntries(url.searchParams) });
    res.writeHead(200, cors); res.end(out.s); return;
  }
  if (req.method === "POST") {
    let cuerpo = ""; req.on("data", (c) => (cuerpo += c)); req.on("end", () => {
      try {
        const out = contexto.doPost({ postData: { contents: cuerpo } });
        res.writeHead(200, cors); res.end(out.s);
      } catch (e) { console.error(e); res.writeHead(500, cors); res.end(JSON.stringify({ ok: false, error: String(e) })); }
    }); return;
  }
  res.writeHead(204, cors); res.end();
}).listen(8090, () => console.log("mock GAS en 8090"));
