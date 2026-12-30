// Bitácora de laboratorio: registro offline-first que se sincroniza con Google Sheets.
// Seguridad: todo lo que escribe el usuario se valida aquí y otra vez en el Apps Script;
// nada se inserta como HTML; no hay secretos en el código público.
(function () {
  "use strict";

  const CFG = Object.assign({
    LABORATORIO: "A-004", URL_SHEETS: "", SALON: { LADOS: 2, FILAS_POR_LADO: 2, EQUIPOS_POR_FILA: 5 }, TEMA: "corporate",
    PERMITIR_NO_LISTADOS: true, PERMITIR_MATRICULA_TECLEADA: true, VINCULAR_SOLO_VIGILANTE: false, PERMITIR_CODIGO_BARRAS: true, SEGUNDOS_REGRESO: 6, MINUTOS_SINCRONIZAR: 2
  }, self.BITACORA_CONFIG || {});
  const VERSION_APP = "11";
  const TEMAS = ["corporate", "lofi", "nord", "winter", "emerald", "silk", "cmyk", "autumn", "business", "dim"];

  // Acomodo del salón (con límites razonables por si config.js trae valores raros).
  const entero = (v, min, max, def) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
  const SALON = {
    lados: entero(CFG.SALON && CFG.SALON.LADOS, 1, 4, 2),
    filas: entero(CFG.SALON && CFG.SALON.FILAS_POR_LADO, 1, 10, 2),
    porFila: entero(CFG.SALON && CFG.SALON.EQUIPOS_POR_FILA, 1, 12, 5),
    entrada: CFG.SALON && CFG.SALON.ENTRADA === "izquierda" ? "izquierda" : "derecha",
    proyector: !(CFG.SALON && CFG.SALON.PROYECTOR === false)
  };
  const ESTACIONES = Math.min(99, SALON.lados * SALON.filas * SALON.porFila);

  const $ = (id) => document.getElementById(id);
  const estado = {
    pantalla: "inicio", persona: null, entradaActual: null, modo: "autoregistro",
    estacionSel: null, tokenPendiente: null, sincronizando: false, pausado: false, cfg: {},
    ultimoMovimiento: Date.now(), regreso: null, stream: null, escaneando: false
  };

  // ---------------- Validación (las mismas reglas que el Apps Script) ----------------
  const RX = {
    matricula: /^[A-Z0-9-]{1,13}$/,
    nombre: /^[\p{L}\p{M}' .-]{3,80}$/u,
    grupo: /^[\p{L}\p{M}0-9 ./-]{1,30}$/u,
    pin: /^\d{4,8}$/,
    nombreEquipo: /^[\p{L}\p{M}0-9 ._-]{2,40}$/u,
    hash: /^[0-9a-f]{64}$/,
    estacion: /^$|^Sin PC$|^E\d{2}$/
  };
  const LIMITE_ENTRADA = 13;          // caracteres que acepta el campo de matrícula
  const LIMITE_LECTOR = 400;          // un QR leído por lector o cámara no puede ser más largo

  const colapsar = (s) => String(s == null ? "" : s).replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  // Solo se quitan espacios; si trae cualquier otro símbolo (=, ', <, ;…) la matrícula se descarta, no se "arregla".
  const limpiarMatricula = (v) => { const s = colapsar(v).replace(/\s+/g, "").toUpperCase(); return RX.matricula.test(s) && normClave(s) ? s : ""; };
  const limpiarNombre = (v) => colapsar(v).replace(/[^\p{L}\p{M}' .-]/gu, "").slice(0, 80);
  const limpiarGrupo = (v) => colapsar(v).replace(/[^\p{L}\p{M}0-9 ./-]/gu, "").slice(0, 30);
  const limpiarEquipo = (v) => colapsar(v).replace(/[^\p{L}\p{M}0-9 ._-]/gu, "").slice(0, 40);

  // Correo institucional (termina en uacm.edu.mx). Sin expresiones regulares anidadas.
  function correoValido(s) {
    if (!s || s.length > 100) return false;
    const partes = s.split("@");
    if (partes.length !== 2) return false;
    const usuario = partes[0], dominio = partes[1].toLowerCase();
    if (!/^[A-Za-z0-9._%+-]{1,64}$/.test(usuario) || !/^[a-z0-9.-]{1,100}$/.test(dominio)) return false;
    return dominio === "uacm.edu.mx" || dominio.endsWith(".uacm.edu.mx");
  }

  // Devuelve la matrícula limpia o "" si no es válida (solo letras, números y guiones; máximo 13).
  function validarMatricula(texto) {
    const s = colapsar(texto).replace(/\s+/g, "").toUpperCase();
    if (!s || s.length > LIMITE_ENTRADA) return "";
    return RX.matricula.test(s) && normClave(s) ? s : "";
  }

  // ---------------- Utilidades ----------------
  const pad = (n) => String(n).padStart(2, "0");
  function fechaLocal(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  const diaLocal = (d = new Date()) => fechaLocal(d).slice(0, 10);
  const hora = (fl) => (fl || "").slice(11, 16);
  function horaDeIso(iso) { const d = new Date(iso); return iso && !isNaN(d) ? fechaLocal(d).slice(11, 16) : "—"; }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function normClave(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }
  const normEncabezado = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const aHex = (buf) => Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, "0")).join("");

  async function sha256(texto) {
    if (window.crypto && crypto.subtle && window.isSecureContext) {
      return aHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
    }
    return sha256js(texto);
  }

  // Respaldo para equipos sin crypto.subtle.
  function sha256js(str) {
    const msg = new TextEncoder().encode(str);
    const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
      0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
      0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb,
      0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f,
      0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const l = msg.length;
    const total = Math.ceil((l + 9) / 64) * 64;
    const buf = new Uint8Array(total);
    buf.set(msg); buf[l] = 0x80;
    const dv = new DataView(buf.buffer);
    const bits = l * 8;
    dv.setUint32(total - 4, bits >>> 0);
    dv.setUint32(total - 8, Math.floor(bits / 0x100000000));
    const W = new Uint32Array(64);
    const rot = (x, n) => (x >>> n) | (x << (32 - n));
    for (let i = 0; i < total; i += 64) {
      for (let t = 0; t < 16; t++) W[t] = dv.getUint32(i + t * 4);
      for (let t = 16; t < 64; t++) {
        const s0 = rot(W[t - 15], 7) ^ rot(W[t - 15], 18) ^ (W[t - 15] >>> 3);
        const s1 = rot(W[t - 2], 17) ^ rot(W[t - 2], 19) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let t = 0; t < 64; t++) {
        const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + W[t]) >>> 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
  }

  // ---------------- PIN del vigilante (por equipo, nunca en el código público) ----------------
  const PBKDF2_ITER = 150000;

  async function derivarPin(pin, saltHex, iter) {
    if (window.crypto && crypto.subtle && window.isSecureContext) {
      const salt = new Uint8Array(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
      const clave = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
      return aHex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, clave, 256));
    }
    let h = saltHex + pin;
    for (let i = 0; i < 20000; i++) h = sha256js(h + pin);
    return h;
  }

  async function crearPin(pin) {
    const salt = aHex(crypto.getRandomValues(new Uint8Array(16)));
    return { salt, iter: PBKDF2_ITER, hash: await derivarPin(pin, salt, PBKDF2_ITER) };
  }

  function comparar(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    let r = 0;
    for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return r === 0;
  }

  const pinConfigurado = () => !!(estado.cfg.pin && estado.cfg.pin.hash) || !!estado.cfg.pinHash;

  // Bloqueo por intentos fallidos: 5 fallos = 5 min; luego se duplica (máximo 1 hora).
  function bloqueoRestante() {
    const f = estado.cfg.pinFallos || {};
    return Math.max(0, (f.hasta || 0) - Date.now());
  }

  async function registrarFallo() {
    const f = Object.assign({ n: 0, hasta: 0 }, estado.cfg.pinFallos || {});
    f.n += 1;
    if (f.n % 5 === 0) f.hasta = Date.now() + Math.min(60, 5 * Math.pow(2, f.n / 5 - 1)) * 60000;
    estado.cfg = Object.assign({}, estado.cfg, { pinFallos: f });
    await DB.setMeta("cfg", estado.cfg);
    return f;
  }

  async function verificarPin(pin) {
    if (!RX.pin.test(pin)) return false;
    const p = estado.cfg.pin;
    if (p && p.hash) return comparar(await derivarPin(pin, p.salt, p.iter || PBKDF2_ITER), p.hash);
    // Equipos de la versión anterior: PIN guardado como SHA-256; se mejora a PBKDF2 al entrar.
    if (estado.cfg.pinHash && comparar(await sha256(pin), estado.cfg.pinHash)) {
      estado.cfg = Object.assign({}, estado.cfg, { pin: await crearPin(pin) });
      delete estado.cfg.pinHash;
      await DB.setMeta("cfg", estado.cfg);
      return true;
    }
    return false;
  }

  // ---------------- Interpretar lo escaneado o tecleado ----------------
  // Un QR de credencial (URL con "datos=") o una matrícula. El lector USB puede alterar
  // símbolos según la distribución del teclado: del QR solo se usan letras y números.
  function interpretar(raw) {
    const s = String(raw || "").trim();
    if (!s || s.length > LIMITE_LECTOR) return null;
    const m = s.match(/datos(.*)$/i);
    if (m) {
      const tok = m[1].replace(/[^A-Za-z0-9]/g, "");
      if (tok.length >= 8 && tok.length <= 256) return { tipo: "qr", token: tok };
    }
    if (/uacm|https?|www/i.test(s) || s.length > LIMITE_ENTRADA) {
      const tok = s.replace(/[^A-Za-z0-9]/g, "");
      if (tok.length >= 8 && tok.length <= 256) return { tipo: "qr", token: tok };
      return null;
    }
    const mat = validarMatricula(s);
    return mat ? { tipo: "matricula", clave: normClave(mat), texto: mat } : { tipo: "invalida" };
  }

  // ---------------- Configuración efectiva ----------------
  const urlSheets = () => {
    const u = String(estado.cfg.url || CFG.URL_SHEETS || "").trim();
    return SyncCore.RX_URL.test(u) ? u : "";
  };
  const codigoEquipo = () => (SyncCore.RX_CODIGO.test(estado.cfg.codigo || "") ? estado.cfg.codigo : "");
  const dispositivo = () => estado.cfg.nombre || "Sin nombre";

  function temaActual() {
    const t = document.documentElement.getAttribute("data-theme");
    return TEMAS.includes(t) ? t : CFG.TEMA;
  }
  function aplicarTema(tema) {
    const t = TEMAS.includes(tema) ? tema : (TEMAS.includes(CFG.TEMA) ? CFG.TEMA : "corporate");
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("bitacora.tema", t); } catch (e) { /* sin almacenamiento */ }
  }

  // ---------------- Sesión: recordar pantalla y modo vigilante ----------------
  const SS_PANTALLA = "bitacora.pantalla";
  const LS_VIGILANTE = "bitacora.vigilanteHasta";
  const minutosVigilante = () => ([5, 30, 480].includes(Number(estado.cfg.minutosVigilante)) ? Number(estado.cfg.minutosVigilante) : 30);

  function vigilanteVigente() {
    try { const h = Number(localStorage.getItem(LS_VIGILANTE) || 0); return h > Date.now() && h < Date.now() + 481 * 60000; } catch (e) { return false; }
  }
  function extenderVigilante() {
    try { localStorage.setItem(LS_VIGILANTE, String(Date.now() + minutosVigilante() * 60000)); } catch (e) { /* sin almacenamiento */ }
  }
  function cerrarVigilante() {
    try { localStorage.removeItem(LS_VIGILANTE); } catch (e) { /* sin almacenamiento */ }
  }
  function entrarVigilante() {
    estado.modo = "vigilante";
    extenderVigilante();
    mostrar("vigilante");
    llenarConfig();
    pintarVigilante();
  }

  function guardarPantalla() {
    let p = estado.pantalla;
    if (p === "ok") p = estado.modo === "vigilante" ? "vigilante" : "inicio";
    if (p === "pin") p = "inicio";
    try {
      sessionStorage.setItem(SS_PANTALLA, JSON.stringify({
        pantalla: p, modo: estado.modo, t: Date.now(),
        clave: p === "persona" && estado.persona ? estado.persona.clave : "",
        token: RX.hash.test(estado.tokenPendiente || "") ? estado.tokenPendiente : "",
        alta: p === "alta" ? validarMatricula($("alta-matricula").value) : ""
      }));
    } catch (e) { /* sin almacenamiento */ }
  }

  async function restaurar() {
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem(SS_PANTALLA) || "null"); } catch (e) { s = null; }
    if (!s || typeof s !== "object") return mostrar("inicio");
    const vig = vigilanteVigente() && pinConfigurado();
    if (Date.now() - Number(s.t || 0) > 15 * 60000) {
      if (s.modo === "vigilante" && vig) return entrarVigilante();
      return mostrar("inicio");
    }
    if (s.modo === "vigilante") {
      if (!vig) return mostrar("inicio");
      estado.modo = "vigilante";
      extenderVigilante();
    }
    if (s.pantalla === "persona" && typeof s.clave === "string" && s.clave) {
      const al = await DB.get("alumnos", normClave(s.clave));
      if (al) return abrirPersona(al);
    }
    if (s.pantalla === "alta") {
      estado.tokenPendiente = RX.hash.test(s.token || "") && (CFG.VINCULAR_SOLO_VIGILANTE !== true || estado.modo === "vigilante") ? s.token : null;
      return mostrarAlta(validarMatricula(s.alta), "");
    }
    if (s.pantalla === "vincular" && RX.hash.test(s.token || "") && (CFG.VINCULAR_SOLO_VIGILANTE !== true || estado.modo === "vigilante")) {
      estado.tokenPendiente = s.token;
      return mostrar("vincular");
    }
    if (estado.modo === "vigilante") return entrarVigilante();
    mostrar("inicio");
  }

  // Pone el cursor en un campo, salvo que la persona ya esté escribiendo en otro.
  function enfocar(id) {
    setTimeout(() => {
      const a = document.activeElement;
      if (a && a !== document.body && a.matches("input, textarea, select") && !a.closest("[hidden]")) return;
      const el = $(id);
      if (el) el.focus();
    }, 50);
  }

  // ---------------- Pantallas ----------------
  function mostrar(nombre) {
    document.querySelectorAll(".pantalla").forEach((p) => { p.hidden = p.id !== "p-" + nombre; });
    estado.pantalla = nombre;
    estado.ultimoMovimiento = Date.now();
    clearTimeout(estado.regreso);
    if (nombre === "inicio") {
      estado.persona = null; estado.tokenPendiente = null; estado.modo = "autoregistro";
      $("entrada").value = "";
      enfocar("entrada");
      pintarResumen();
    }
    guardarPantalla();
    window.scrollTo(0, 0);
  }

  function volver() {
    if (estado.modo === "vigilante" && vigilanteVigente()) { mostrar("vigilante"); pintarVigilante(); }
    else mostrar("inicio");
  }

  function mensaje(id, texto, tipo) {
    const el = $(id);
    el.textContent = texto || "";
    el.classList.remove("text-error", "text-success");
    if (tipo === "error") el.classList.add("text-error");
    if (tipo === "bien") el.classList.add("text-success");
  }


  // ---------------- Registros ----------------
  async function crearRegistro(tipo, persona, extra = {}) {
    const ahora = new Date();
    const matricula = limpiarMatricula(persona.matricula || persona.clave);
    if (!matricula) throw new Error("matrícula inválida");
    const r = {
      id: uuid(), tipo,
      clave: normClave(matricula), matricula, nombre: limpiarNombre(persona.nombre),
      estacion: RX.estacion.test(extra.estacion || "") ? (extra.estacion || "") : "",
      fecha_local: fechaLocal(ahora), ts: ahora.toISOString(), dia: diaLocal(ahora),
      dispositivo: dispositivo(), modo: estado.modo === "vigilante" ? "vigilante" : "autoregistro",
      laboratorio: String(CFG.LABORATORIO || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 10), sync: 0
    };
    if (tipo === "alta") { r.grupo = limpiarGrupo(extra.grupo); if (extra.correo) r.correo = String(extra.correo).slice(0, 100); }
    if (tipo === "vinculo" && RX.hash.test(extra.token_hash || "")) r.token_hash = extra.token_hash;
    await DB.put("registros", r);
    programarSync(1200);
    pedirSyncFondo();
    actualizarEstado();
    return r;
  }

  // Quién está dentro hoy: lo último que bajó de Sheets + lo que pasó en este equipo después.
  async function calcularDentro() {
    const hoy = diaLocal();
    const locales = await DB.porIndice("registros", "dia", hoy);
    const pull = await DB.getMeta("pull", null);
    const mapa = new Map();
    let corte = "";
    if (pull && pull.dia === hoy) {
      corte = pull.ts;
      (pull.abiertos || []).forEach((a) => mapa.set(a.clave, Object.assign({}, a, { tipo: "entrada" })));
    }
    locales
      .filter((r) => !r.rechazado && (r.tipo === "entrada" || r.tipo === "salida" || r.tipo === "cierre") && (r.sync === 0 || !corte || r.ts > corte))
      .sort((a, b) => a.ts.localeCompare(b.ts))
      .forEach((r) => mapa.set(r.clave, r));
    return [...mapa.values()].filter((r) => r.tipo === "entrada").sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  }

  // ---------------- Mapa del salón ----------------
  function mapaOcupadas(dentro, claveExcluir) {
    const m = new Map();
    dentro.forEach((d) => { if (d.estacion && d.estacion !== "Sin PC" && d.clave !== claveExcluir) m.set(d.estacion, d.nombre || d.matricula); });
    return m;
  }

  // Dibuja el salón visto desde el frente: filas de adelante hacia atrás y, en cada una,
  // los lados separados por el pasillo. E01 es la primera PC de la fila del frente, lado izquierdo.
  // Mapa del salón visto desde arriba, como el dibujo del A-004:
  // pizarrón al frente, la entrada con la silla del vigilante en una esquina,
  // filas numeradas de izquierda a derecha y de adelante hacia atrás,
  // y el proyector en el pasillo de la última fila.
  // Se adapta al ancho del recuadro donde se dibuja (consultas de contenedor de 26rem y @2xl):
  // si es angosto, las filas van una debajo de otra; si cabe, se ven como en el salón.
  function dibujarSalon(cont, { ocupadas, alElegir }) {
    cont.textContent = "";
    const conPasillo = SALON.lados === 2;
    const raiz = document.createElement("div");
    raiz.className = "@container";

    // Frente: pizarrón y entrada
    const frente = document.createElement("div");
    frente.className = "mb-4 flex items-start gap-3" + (SALON.entrada === "izquierda" ? " flex-row-reverse" : "");
    const pizarron = document.createElement("div");
    pizarron.className = "flex-1";
    const barra = document.createElement("div");
    barra.className = "mx-auto w-full rounded-field border-2 border-base-content/35 bg-base-200 py-1 text-center text-sm text-base-content/70 sm:w-3/5";
    barra.textContent = "Pizarrón";
    pizarron.appendChild(barra);
    const entrada = document.createElement("div");
    entrada.className = "shrink-0 rounded-field border border-dashed border-base-content/40 px-2 py-0.5 text-xs leading-tight text-base-content/70 " + (SALON.entrada === "izquierda" ? "text-left" : "text-right");
    const t1 = document.createElement("span");
    t1.className = "block font-semibold text-base-content/80";
    t1.textContent = "Entrada";
    const t2 = document.createElement("span");
    t2.className = "block";
    t2.textContent = "Vigilante";
    entrada.append(t1, t2);
    frente.append(pizarron, entrada);
    raiz.appendChild(frente);

    const filas = document.createElement("div");
    filas.className = "flex flex-col gap-4";
    for (let f = 0; f < SALON.filas; f++) {
      const renglon = document.createElement("div");
      renglon.className = "grid grid-cols-1 gap-3 " + (conPasillo
        ? "@min-[26rem]:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] @min-[26rem]:gap-0 @2xl:grid-cols-[minmax(0,1fr)_6.5rem_minmax(0,1fr)]"
        : ({ 1: "", 3: "@2xl:grid-cols-3 @2xl:gap-6", 4: "@3xl:grid-cols-4 @3xl:gap-6" }[SALON.lados] || ""));
      for (let l = 0; l < SALON.lados; l++) {
        // Pasillo entre los dos bloques; en la última fila lleva el proyector.
        if (conPasillo && l === 1) {
          const pasillo = document.createElement("div");
          pasillo.className = "hidden @min-[26rem]:flex @min-[26rem]:items-end @min-[26rem]:justify-center @min-[26rem]:pb-1";
          if (SALON.proyector && f === SALON.filas - 1) {
            // Con pasillo angosto solo cabe el ícono; con pasillo ancho, también la palabra.
            const pro = document.createElement("span");
            pro.className = "flex items-center gap-1 rounded-field border border-base-content/40 bg-base-200 px-1 py-1.5 text-xs text-base-content/70 @2xl:px-1.5 @2xl:py-2";
            pro.title = "Proyector";
            pro.setAttribute("aria-label", "Proyector");
            pro.appendChild($("tpl-icono-proyector").content.cloneNode(true));
            const txt = document.createElement("span");
            txt.className = "hidden @2xl:inline";
            txt.textContent = "Proyector";
            pro.appendChild(txt);
            pasillo.appendChild(pro);
          }
          renglon.appendChild(pasillo);
        }
        const bloque = document.createElement("div");
        bloque.className = "flex flex-col gap-1";
        const numFila = f * SALON.lados + l + 1;
        const etq = document.createElement("span");
        etq.className = "text-sm text-base-content/60";
        etq.textContent = "Fila " + numFila;
        bloque.appendChild(etq);
        // La línea de arriba es la mesa; los alumnos miran hacia el pizarrón.
        const lugares = document.createElement("div");
        lugares.className = "grid gap-1.5 border-t-2 border-base-content/30 pt-2 @2xl:gap-2";
        lugares.style.gridTemplateColumns = `repeat(${SALON.porFila}, minmax(0, 1fr))`;
        for (let k = 0; k < SALON.porFila; k++) {
          const n = (numFila - 1) * SALON.porFila + k + 1;
          if (n > ESTACIONES) break;
          const e = "E" + pad(n);
          const ocupada = ocupadas.has(e);
          let el;
          if (alElegir) {
            el = document.createElement("button");
            el.type = "button";
            el.className = "estacion btn btn-outline btn-lg h-14 px-0 text-base @2xl:text-lg" + (ocupada ? " !border-transparent !bg-base-content/70 !text-base-100" : "");
            el.disabled = ocupada;
            el.addEventListener("click", () => alElegir(e, el));
          } else {
            el = document.createElement("div");
            el.className = "flex h-9 items-center justify-center rounded-field border text-sm " +
              (ocupada ? "border-transparent bg-base-content/70 text-base-100" : "border-base-content/30 text-base-content/70");
          }
          el.textContent = e;
          // Los nombres solo se muestran al vigilante; en la pantalla pública solo dice "ocupada".
          el.title = ocupada ? (estado.modo === "vigilante" ? `${e}: ${ocupadas.get(e)}` : `${e}: ocupada`) : `${e}: libre`;
          if (ocupada) el.classList.add("ocupada");
          lugares.appendChild(el);
        }
        bloque.appendChild(lugares);
        renglon.appendChild(bloque);
      }
      filas.appendChild(renglon);
    }
    raiz.appendChild(filas);
    cont.appendChild(raiz);
  }

  async function pintarResumen() {
    const dentro = await calcularDentro();
    const ocupadas = mapaOcupadas(dentro, null);
    $("resumen-dentro").textContent = `${ocupadas.size} de ${ESTACIONES} ocupadas`;
    dibujarSalon($("mapa-inicio"), { ocupadas });
  }

  // ---------------- Flujo principal ----------------
  // origen: "teclado" (alguien escribió), "lector" (lector USB) o "camara".
  async function procesarEntrada(raw, origen) {
    const idMsg = estado.modo === "vigilante" ? "msg-manual" : "msg-inicio";
    const leidoDeCredencial = origen === "lector" || origen === "camara";
    // Algunos lectores de Code 39 incluyen los asteriscos de inicio y fin: se quitan.
    if (leidoDeCredencial) raw = String(raw || "").trim().replace(/^\*+|\*+$/g, "");
    const r = interpretar(raw);
    if (!r) { mensaje(idMsg, "No se pudo leer. Intenta de nuevo.", "error"); return; }
    if (r.tipo === "invalida") {
      mensaje(idMsg, "La matrícula solo puede tener letras, números y guiones, con un máximo de 13 caracteres.", "error");
      return;
    }

    if (r.tipo === "qr") {
      const h = await sha256(r.token);
      const v = await DB.get("vinculos", h);
      if (v) {
        const al = (await DB.get("alumnos", v.clave)) || { clave: v.clave, matricula: v.matricula, nombre: v.nombre || "", estatus: "pendiente" };
        return abrirPersona(al);
      }
      if (CFG.VINCULAR_SOLO_VIGILANTE === true && estado.modo !== "vigilante") {
        estado.tokenPendiente = null;
        mensaje(idMsg, "Tu credencial todavía no está vinculada. Pide al vigilante que la vincule (solo se hace una vez)."
          + (CFG.PERMITIR_MATRICULA_TECLEADA ? " Mientras, puedes escribir tu matrícula." : ""), "error");
        return;
      }
      estado.tokenPendiente = h;
      $("vin-matricula").value = "";
      mensaje("msg-vincular", "");
      mostrar("vincular");
      enfocar("vin-matricula");
      return;
    }

    // Matrícula: escrita a mano o leída del código de barras de la credencial.
    const porCodigoBarras = leidoDeCredencial && CFG.PERMITIR_CODIGO_BARRAS !== false;
    if (!porCodigoBarras && !CFG.PERMITIR_MATRICULA_TECLEADA && estado.modo !== "vigilante") {
      mensaje(idMsg, "Pasa tu credencial (código de barras o QR) por el lector o usa la cámara.", "error");
      return;
    }
    const al = (await DB.get("alumnos", r.clave)) || (await buscarEnServidor(r.clave, r.texto, idMsg));
    if (al) return abrirPersona(al);
    if (CFG.PERMITIR_NO_LISTADOS || estado.modo === "vigilante") {
      return mostrarAlta(r.texto, "No encontramos esa matrícula en la lista. Llena tus datos para continuar.");
    }
    mensaje(idMsg, "Tu matrícula no está en la lista oficial. Acude con el responsable del laboratorio.", "error");
  }

  // Si la matrícula no está en este equipo, pregunta directo a Sheets (por si la lista se acaba de pegar).
  async function buscarEnServidor(clave, texto, idMsg) {
    if (!urlSheets() || !codigoEquipo() || !navigator.onLine) return null;
    if (idMsg) mensaje(idMsg, "Buscando en la lista…");
    try {
      const r = await SyncCore.api("buscar", { matricula: texto }, { timeoutMs: 8000 });
      if (!r.ok || !r.alumno) return null;
      const al = alumnoDesdeServidor(r.alumno);
      if (!al || al.clave !== clave) return null;
      await DB.put("alumnos", al);
      return al;
    } catch (e) {
      return null;
    } finally {
      if (idMsg) mensaje(idMsg, "");
    }
  }

  function alumnoDesdeServidor(a) {
    if (!a || typeof a !== "object") return null;
    const matricula = limpiarMatricula(a.matricula);
    if (!matricula) return null;
    const est = String(a.estatus || "").toLowerCase();
    return {
      clave: normClave(matricula), matricula, nombre: limpiarNombre(a.nombre), grupo: limpiarGrupo(a.grupo),
      estatus: ["baja", "pendiente"].includes(est) ? est : "validado", origen: a.origen === "alta" ? "alta" : "lista"
    };
  }

  async function abrirPersona(al) {
    if (al.estatus === "baja" && estado.modo !== "vigilante") {
      mostrar("inicio");
      mensaje("msg-inicio", "Tu matrícula aparece dada de baja. Acude con el responsable del laboratorio.", "error");
      return;
    }
    estado.persona = al;
    estado.estacionSel = null;
    const dentro = await calcularDentro();
    const mio = dentro.find((d) => d.clave === al.clave) || null;
    estado.entradaActual = mio;

    $("per-nombre").textContent = al.nombre || al.matricula;
    const datos = $("per-datos");
    datos.textContent = "";
    [["Matrícula", al.matricula], ["Grupo", al.grupo]].forEach(([etq, val]) => {
      if (!val) return;
      const s = document.createElement("span");
      s.textContent = `${etq} ${val}`;
      datos.appendChild(s);
    });
    const ins = $("per-insignia");
    const pendiente = al.estatus === "pendiente";
    ins.textContent = al.estatus === "baja" ? "Dada de baja" : pendiente ? "Pendiente de validar" : "En la lista oficial";
    ins.className = "badge badge-lg whitespace-nowrap " + (al.estatus === "baja" ? "badge-error" : pendiente ? "badge-warning" : "badge-success");

    if (mio) {
      $("per-estado").textContent = `Dentro desde las ${hora(mio.fecha_local) || horaDeIso(mio.ts)}` +
        (mio.estacion && mio.estacion !== "Sin PC" ? ` en la ${mio.estacion}.` : ".");
      $("bloque-salida").hidden = false;
      $("bloque-entrada").hidden = true;
    } else {
      $("per-estado").textContent = "Fuera del laboratorio.";
      $("bloque-salida").hidden = true;
      mostrarEstaciones(dentro);
    }
    mostrar("persona");
  }

  function mostrarEstaciones(dentro) {
    const cont = $("estaciones");
    const elegir = (e, el) => {
      cont.querySelectorAll(".estacion.sel").forEach((x) => { x.classList.remove("sel", "btn-primary"); x.classList.add("btn-outline"); });
      el.classList.remove("btn-outline");
      el.classList.add("sel", "btn-primary");
      estado.estacionSel = e;
      $("texto-btn-entrada").textContent = e === "Sin PC" ? "Registrar entrada sin PC" : `Registrar entrada en la ${e}`;
      $("btn-entrada").disabled = false;
    };
    dibujarSalon(cont, { ocupadas: mapaOcupadas(dentro, estado.persona && estado.persona.clave), alElegir: elegir });
    const sinPc = document.createElement("button");
    sinPc.type = "button";
    sinPc.className = "estacion btn btn-outline mt-3";
    sinPc.textContent = "Sin PC";
    sinPc.addEventListener("click", () => elegir("Sin PC", sinPc));
    cont.appendChild(sinPc);
    $("texto-btn-entrada").textContent = "Registrar entrada";
    $("btn-entrada").disabled = true;
    $("bloque-entrada").hidden = false;
  }

  function mostrarOk(titulo, detalle) {
    $("ok-titulo").textContent = titulo;
    $("ok-detalle").textContent = detalle;
    $("ok-sync").textContent = !urlSheets() || !codigoEquipo()
      ? "Guardado en este equipo."
      : navigator.onLine ? "Guardado. Se sube a Sheets en unos segundos." : "Guardado en este equipo. Se subirá cuando haya internet.";
    mostrar("ok");
    estado.regreso = setTimeout(volver, Math.max(2, Number(CFG.SEGUNDOS_REGRESO) || 6) * 1000);
  }

  function mostrarAlta(matricula, nota) {
    $("form-alta").reset();
    $("alta-matricula").value = validarMatricula(matricula);
    $("alta-nota").textContent = nota || "Llena tus datos una sola vez. Después solo pasas tu credencial.";
    mensaje("msg-alta", "");
    mostrar("alta");
    enfocar($("alta-matricula").value ? "alta-nombre" : "alta-matricula");
  }

  // Una credencial por matrícula y una matrícula por credencial (el Apps Script lo vuelve a revisar).
  async function vinculoPermitido(al) {
    const h = estado.tokenPendiente;
    if (!RX.hash.test(h || "")) return true;
    const todos = await DB.all("vinculos");
    const deEsta = todos.find((v) => v.clave === al.clave && v.token_hash !== h);
    return !deEsta;
  }

  async function vincularToken(al) {
    const h = estado.tokenPendiente;
    if (!RX.hash.test(h || "")) return;
    if (CFG.VINCULAR_SOLO_VIGILANTE === true && estado.modo !== "vigilante") { estado.tokenPendiente = null; return; }
    await DB.put("vinculos", { token_hash: h, clave: al.clave, matricula: al.matricula, nombre: al.nombre || "" });
    await crearRegistro("vinculo", al, { token_hash: h });
    estado.tokenPendiente = null;
  }

  // ---------------- Vigilante ----------------
  async function pintarVigilante() {
    const alerta = $("vig-alerta");
    const errorSync = await DB.getMeta("ultimoError", "");
    if (!urlSheets()) {
      alerta.textContent = "Este equipo NO está conectado a Google Sheets. Lo que se registre aquí no se ve en otros equipos ni se respalda.";
      alerta.hidden = false;
    } else if (!codigoEquipo()) {
      alerta.textContent = "Este equipo no tiene código: no puede subir ni descargar datos. Configúralo con el código que da el menú Bitácora > Agregar equipo.";
      alerta.hidden = false;
    } else if (errorSync) {
      alerta.textContent = `No se ha podido sincronizar: ${errorSync}. Los registros siguen guardados en este equipo y se subirán al resolverse.`;
      alerta.hidden = false;
    } else {
      alerta.hidden = true;
    }
    const dentro = await calcularDentro();
    $("vig-cuantos").textContent = dentro.length;
    const cont = $("vig-dentro");
    cont.textContent = "";
    const celda = (texto, clase) => { const td = document.createElement("td"); td.textContent = texto; if (clase) td.className = clase; return td; };
    if (!dentro.length) {
      const tr = document.createElement("tr");
      const td = celda("No hay nadie registrado dentro.", "text-base-content/60");
      td.colSpan = 6;
      tr.appendChild(td);
      cont.appendChild(tr);
    }
    dentro.forEach((d) => {
      const tr = document.createElement("tr");
      tr.className = "fila-dentro";
      const b = document.createElement("button"); b.type = "button"; b.className = "btn btn-outline btn-sm whitespace-nowrap";
      b.title = "Registrar salida"; b.setAttribute("aria-label", "Registrar salida de " + (d.nombre || d.matricula));
      b.appendChild($("tpl-icono-salida").content.cloneNode(true));
      const etq = document.createElement("span"); etq.className = "hidden sm:inline"; etq.textContent = "Registrar salida";
      b.appendChild(etq);
      b.addEventListener("click", async () => {
        await crearRegistro("salida", d, { estacion: d.estacion || "" });
        pintarVigilante();
      });
      const tdB = document.createElement("td"); tdB.className = "text-right"; tdB.appendChild(b);
      tr.append(
        celda(d.nombre || d.matricula, "font-semibold"),
        celda(d.matricula, "hidden sm:table-cell"),
        celda(d.estacion || "Sin PC"),
        celda(hora(d.fecha_local) || horaDeIso(d.ts)),
        celda(limpiarEquipo(d.dispositivo), "hidden md:table-cell text-base-content/70"),
        tdB
      );
      cont.appendChild(tr);
    });

    const pendientes = await DB.porIndice("registros", "sync", 0);
    const envio = await DB.getMeta("ultimoEnvio", "");
    const descarga = await DB.getMeta("ultimaDescarga", "");
    const partes = [];
    partes.push(urlSheets() && codigoEquipo() ? "Conectado a Google Sheets." : "Sin conexión configurada: los datos solo se guardan en este equipo.");
    partes.push(`Pendientes de subir: ${pendientes.length}.`);
    partes.push(`Último envío: ${envio ? fechaLocal(new Date(envio)) : "nunca"}.`);
    partes.push(`Última descarga de la lista: ${descarga ? fechaLocal(new Date(descarga)) : "nunca"}.`);
    if (errorSync) partes.push(`Último error: ${errorSync}.`);
    $("vig-sync").textContent = partes.join(" ");

    const rechazados = (await DB.all("registros")).filter((r) => r.rechazado);
    $("vig-rechazados").hidden = !rechazados.length;
    $("vig-rechazados").textContent = rechazados.length
      ? `Sheets rechazó ${rechazados.length} registro(s) por datos no válidos (por ejemplo: ${rechazados[0].rechazado}). Quedan en el respaldo CSV de este equipo.`
      : "";

    const alumnos = await DB.all("alumnos");
    const pend = alumnos.filter((a) => a.estatus === "pendiente").length;
    $("vig-altas").textContent = `Alumnos en este equipo: ${alumnos.length} (${pend} ${pend === 1 ? "pendiente" : "pendientes"} de validar).`;
  }

  // Llena el formulario del dispositivo solo al entrar (no en cada repintado, para no borrar lo que se escribe).
  function llenarConfig() {
    $("cfg-nombre").value = estado.cfg.nombre || "";
    $("cfg-url").value = estado.cfg.url || "";
    $("cfg-codigo").value = "";
    const c = codigoEquipo();
    $("cfg-codigo-actual").textContent = c ? `Código configurado (termina en ${c.slice(-4)}).` : "Este equipo no tiene código.";
    $("cfg-vigilante").value = String(minutosVigilante());
    $("cfg-tema").value = temaActual();
    $("cfg-pin").value = "";
  }

  function mostrarPin() {
    const sinPin = !pinConfigurado();
    $("bloque-pin").hidden = sinPin;
    $("bloque-equipo").hidden = !sinPin;
    mensaje("msg-pin", ""); mensaje("msg-equipo", "");
    $("pin").value = "";
    ["eq-codigo", "eq-pin", "eq-pin2"].forEach((id) => { $(id).value = ""; });
    $("eq-nombre").value = estado.cfg.nombre || "";
    $("eq-url-campo").hidden = !!CFG.URL_SHEETS;
    $("eq-url").value = estado.cfg.url || "";
    mostrar("pin");
    enfocar(sinPin ? "eq-codigo" : "pin");
    const resta = bloqueoRestante();
    if (!sinPin && resta) mensaje("msg-pin", `Demasiados intentos. Espera ${Math.ceil(resta / 60000)} minuto(s).`, "error");
  }

  // ---------------- Sincronización ----------------
  let temporizadorSync = null;
  function programarSync(ms) {
    clearTimeout(temporizadorSync);
    temporizadorSync = setTimeout(() => sincronizar(), ms);
  }

  function pedirSyncFondo() {
    if (!("serviceWorker" in navigator) || !("SyncManager" in window)) return;
    navigator.serviceWorker.ready.then((reg) => reg.sync.register("subir-registros")).catch(() => {});
  }

  async function sincronizar() {
    if (!urlSheets() || !codigoEquipo() || estado.sincronizando || estado.pausado) { actualizarEstado(); return; }
    estado.sincronizando = true;
    actualizarEstado();
    try {
      await SyncCore.subirPendientes();
      const antes = new Date().toISOString();
      const datos = await SyncCore.api("datos");
      if (!datos.ok) throw new Error(datos.error || "respuesta inválida");
      await aplicarDatos(datos, antes);
      await DB.setMeta("ultimoError", "");
    } catch (e) {
      const texto = e.name === "AbortError" ? "sin respuesta (tiempo agotado)" : String(e.message || e).slice(0, 120);
      await DB.setMeta("ultimoError", texto);
    } finally {
      estado.sincronizando = false;
      await actualizarEstado();
      if (estado.pantalla === "vigilante") pintarVigilante();
      if (estado.pantalla === "inicio") pintarResumen();
      const quedan = (await DB.porIndice("registros", "sync", 0)).length;
      if (quedan) { programarSync(30000); pedirSyncFondo(); }
    }
  }

  // Todo lo que llega de Sheets se limpia otra vez antes de guardarlo (defensa en profundidad).
  async function aplicarDatos(d, antes) {
    const servidor = (Array.isArray(d.alumnos) ? d.alumnos : []).slice(0, 20000).map(alumnoDesdeServidor).filter(Boolean);
    if (servidor.length) {
      const enServidor = new Set(servidor.map((a) => a.clave));
      const locales = await DB.all("alumnos");
      const conservar = locales.filter((a) => a.origen === "alta" && !enServidor.has(a.clave));
      await DB.reemplazar("alumnos", servidor.concat(conservar));
    }
    const vinculos = (Array.isArray(d.vinculos) ? d.vinculos : []).slice(0, 20000)
      .filter((v) => v && RX.hash.test(String(v.token_hash || "")) && limpiarMatricula(v.matricula))
      .map((v) => { const m = limpiarMatricula(v.matricula); return { token_hash: v.token_hash, clave: normClave(m), matricula: m, nombre: limpiarNombre(v.nombre) }; });
    if (vinculos.length) await DB.putMany("vinculos", vinculos);
    const abiertos = (Array.isArray(d.abiertos) ? d.abiertos : []).slice(0, 500)
      .filter((a) => a && limpiarMatricula(a.matricula))
      .map((a) => {
        const m = limpiarMatricula(a.matricula);
        return {
          id: String(a.id || "").slice(0, 36), clave: normClave(m), matricula: m, nombre: limpiarNombre(a.nombre),
          estacion: RX.estacion.test(String(a.estacion || "")) ? String(a.estacion || "") : "",
          fecha_local: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(a.fecha_local || "") ? a.fecha_local : "",
          ts: String(a.ts || "").slice(0, 30), dispositivo: limpiarEquipo(a.dispositivo)
        };
      });
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(d.dia || "") ? d.dia : diaLocal();
    await DB.setMeta("pull", { dia, ts: antes, abiertos });
    await DB.setMeta("ultimaDescarga", new Date().toISOString());
  }

  async function actualizarEstado() {
    const pill = $("estado-sync");
    const pendientes = (await DB.porIndice("registros", "sync", 0)).length;
    const error = await DB.getMeta("ultimoError", "");
    const descarga = await DB.getMeta("ultimaDescarga", "");
    const BASE = "badge badge-lg whitespace-nowrap cursor-pointer ";
    pill.className = BASE + "badge-ghost";
    pill.title = error ? "Último error: " + error : "";
    if (!urlSheets()) {
      pill.className = BASE + "badge-error";
      pill.textContent = pendientes ? `Sin conectar a Sheets: ${pendientes} sin subir` : "Sin conectar a Sheets";
    } else if (!codigoEquipo()) {
      pill.className = BASE + "badge-error";
      pill.textContent = pendientes ? `Equipo sin código: ${pendientes} sin subir` : "Equipo sin código";
    } else if (estado.sincronizando) {
      pill.textContent = "Sincronizando…";
    } else if (/no autorizado/i.test(error)) {
      pill.className = BASE + "badge-error";
      pill.textContent = pendientes ? `Equipo no autorizado: ${pendientes} sin subir` : "Equipo no autorizado";
    } else if (!navigator.onLine || error) {
      pill.className = BASE + "badge-warning";
      pill.textContent = pendientes ? `Sin conexión: ${pendientes} por subir` : "Sin conexión";
    } else if (pendientes) {
      pill.className = BASE + "badge-warning";
      pill.textContent = `${pendientes} por subir`;
    } else {
      pill.className = BASE + "badge-success";
      pill.textContent = descarga ? `Al día (${horaDeIso(descarga)})` : "Al día";
    }
  }

  async function probarConexion() {
    const url = $("cfg-url").value.trim() || CFG.URL_SHEETS;
    const nuevo = $("cfg-codigo").value.trim();
    const codigo = nuevo ? SyncCore.normalizarCodigo(nuevo) : codigoEquipo();
    if (!SyncCore.RX_URL.test(url)) { mensaje("msg-config", "La URL debe empezar con https://script.google.com/macros/s/ y terminar en /exec.", "error"); return; }
    if (!codigo) { mensaje("msg-config", "Falta un código de equipo válido (6 grupos de 4 letras o números).", "error"); return; }
    mensaje("msg-config", "Probando conexión…");
    try {
      const r = await SyncCore.api("ping", {}, { url, codigo, timeoutMs: 12000 });
      if (r.ok) {
        // Diagnóstico breve: cuántos alumnos ve Sheets en la lista oficial y si falta alguna hoja.
        let extra = "";
        try {
          const d = await SyncCore.api("diagnostico", {}, { url, codigo, timeoutMs: 12000 });
          if (d && d.ok) {
            const n = Math.max(0, Math.floor(Number(d.alumnos_en_lista) || 0));
            const faltan = Array.isArray(d.faltan) ? d.faltan.map((x) => String(x).replace(/[^A-Za-z]/g, "").slice(0, 20)).filter(Boolean).join(", ") : "";
            extra = ` La lista oficial tiene ${n} alumno(s).` + (faltan ? ` Faltan las hojas: ${faltan} (ejecuta «configurar» en Apps Script).` : "");
          }
        } catch (e) { /* el diagnóstico es opcional */ }
        mensaje("msg-config", `Conexión correcta. Sheets reconoce este equipo como «${limpiarEquipo(r.equipo)}».${extra}`, "bien");
      } else mensaje("msg-config", `Sheets respondió: ${String(r.error || "error").slice(0, 80)}.`, "error");
    } catch (e) {
      mensaje("msg-config", "No hubo respuesta de Sheets. Revisa el internet, la URL y que la implementación diga «Cualquier usuario».", "error");
    }
  }

  // ---------------- Exportar e importar ----------------
  // Un CSV abierto en Excel puede ejecutar fórmulas: se neutralizan con un apóstrofo.
  function csvCampo(v) {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  async function exportar() {
    const regs = (await DB.all("registros")).sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    const cols = ["id", "tipo", "matricula", "nombre", "estacion", "fecha_local", "dispositivo", "modo", "laboratorio", "sincronizado", "rechazado"];
    const filas = [cols.join(",")].concat(regs.map((r) =>
      [r.id, r.tipo, r.matricula, r.nombre, r.estacion, r.fecha_local, r.dispositivo, r.modo, r.laboratorio, r.sync ? "si" : "no", r.rechazado || ""].map(csvCampo).join(",")));
    const blob = new Blob(["﻿" + filas.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bitacora-${String(CFG.LABORATORIO).replace(/[^A-Za-z0-9-]/g, "")}-${dispositivo().replace(/[^A-Za-z0-9-]+/g, "_")}-${diaLocal()}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    mensaje("msg-datos", `Se exportaron ${regs.length} registros.`, "bien");
  }

  function parseCSV(texto) {
    texto = texto.replace(/^﻿/, "");
    const primera = texto.split(/\r?\n/)[0] || "";
    const sep = primera.split(";").length > primera.split(",").length ? ";" : ",";
    const filas = []; let fila = [], campo = "", comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comillas) {
        if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false; } else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) { fila.push(campo); campo = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && texto[i + 1] === "\n") i++;
        fila.push(campo); filas.push(fila); fila = []; campo = "";
      } else campo += c;
    }
    if (campo !== "" || fila.length) { fila.push(campo); filas.push(fila); }
    return filas.filter((f) => f.some((x) => x.trim() !== ""));
  }

  async function importarLista(archivo) {
    if (archivo.size > 1024 * 1024) { mensaje("msg-datos", "El archivo es demasiado grande (máximo 1 MB).", "error"); return; }
    if (!/\.csv$/i.test(archivo.name)) { mensaje("msg-datos", "Elige un archivo .csv.", "error"); return; }
    const filas = parseCSV(await archivo.text());
    if (!filas.length) { mensaje("msg-datos", "El archivo está vacío.", "error"); return; }
    if (filas.length > 5001) { mensaje("msg-datos", "El archivo tiene demasiadas filas (máximo 5000 alumnos).", "error"); return; }
    const enc = filas[0].map(normEncabezado);
    let iMat = enc.findIndex((h) => h.includes("matricula"));
    let iNom = enc.findIndex((h) => h.includes("nombre"));
    let iGru = enc.findIndex((h) => h.includes("grupo") || h.includes("carrera"));
    let iEst = enc.findIndex((h) => h.includes("estatus") || h.includes("status"));
    let datos = filas.slice(1);
    if (iMat < 0) { iMat = 0; iNom = 1; iGru = 2; iEst = -1; datos = filas; }
    let omitidos = 0;
    const alumnos = [];
    datos.forEach((f) => {
      const matricula = limpiarMatricula(f[iMat]);
      if (!matricula) { omitidos++; return; }
      alumnos.push({
        clave: normClave(matricula), matricula, nombre: iNom >= 0 ? limpiarNombre(f[iNom]) : "", grupo: iGru >= 0 ? limpiarGrupo(f[iGru]) : "",
        estatus: iEst >= 0 && String(f[iEst] || "").trim().toLowerCase() === "baja" ? "baja" : "validado", origen: "lista"
      });
    });
    await DB.putMany("alumnos", alumnos);
    mensaje("msg-datos", `Se importaron ${alumnos.length} alumnos de la lista oficial` + (omitidos ? ` (${omitidos} fila(s) omitidas por matrícula inválida).` : "."), "bien");
    pintarVigilante();
  }

  // ---------------- Cámara ----------------
  async function abrirCamara() {
    const idMsg = estado.modo === "vigilante" ? "msg-manual" : "msg-inicio";
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      mensaje(idMsg, "Este equipo no permite usar la cámara aquí. Usa el lector o escribe la matrícula.", "error");
      return;
    }
    try {
      estado.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch (e) {
      mensaje(idMsg, "No se pudo abrir la cámara. Revisa el permiso del navegador.", "error");
      return;
    }
    const video = $("video");
    video.srcObject = estado.stream;
    await video.play().catch(() => {});
    if (!$("camara").open) $("camara").showModal();
    await prepararDetector();
    estado.escaneando = true;
    escanear();
  }

  function cerrarCamara() {
    estado.escaneando = false;
    if ($("camara").open) $("camara").close();
    if (estado.stream) { estado.stream.getTracks().forEach((t) => t.stop()); estado.stream = null; }
  }

  // Lee QR y códigos de barras. En Android usa el detector del propio navegador (BarcodeDetector);
  // donde no existe (Chrome en Windows o Linux) usa jsQR para el QR y ZXing para el código de barras.
  // Ambas bibliotecas van dentro de la app, así que funciona sin internet.
  const FORMATOS_BARRAS = ["code_128", "code_39", "code_93", "codabar", "itf", "ean_13", "ean_8", "upc_a", "upc_e"];
  const detector = { listo: false, nativo: null, lector1d: null, pista: null };

  function cargarScript(src) {
    return new Promise((ok) => {
      const s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = ok;
      document.head.appendChild(s);
    });
  }

  async function prepararDetector() {
    if (detector.listo) return;
    if ("BarcodeDetector" in window) {
      try {
        const soportados = await window.BarcodeDetector.getSupportedFormats();
        const formatos = ["qr_code"].concat(FORMATOS_BARRAS).filter((f) => soportados.includes(f));
        if (formatos.includes("qr_code") && formatos.length > 1) {
          detector.nativo = new window.BarcodeDetector({ formats: formatos });
        }
      } catch (e) { detector.nativo = null; }
    }
    if (!detector.nativo) {
      if (!window.ZXing) await cargarScript("vendor/zxing.min.js");
      const Z = window.ZXing;
      if (Z && Z.MultiFormatOneDReader) {
        const F = Z.BarcodeFormat;
        detector.pista = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS,
          [F.CODE_128, F.CODE_39, F.CODE_93, F.CODABAR, F.ITF, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E]]]);
        detector.lector1d = new Z.MultiFormatOneDReader(detector.pista);
      }
    }
    detector.listo = true;
  }

  // Devuelve el texto leído en este cuadro del video, o null.
  async function leerCuadro(video) {
    if (detector.nativo) {
      const res = await detector.nativo.detect(video);
      const c = (res || []).find((x) => x && typeof x.rawValue === "string" && x.rawValue);
      return c ? c.rawValue : null;
    }
    const escala = Math.min(1, 640 / video.videoWidth);
    const w = Math.round(video.videoWidth * escala), h = Math.round(video.videoHeight * escala);
    const lienzo = $("lienzo");
    lienzo.width = w; lienzo.height = h;
    const ctx = lienzo.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const qr = window.jsQR ? window.jsQR(img.data, w, h, { inversionAttempts: "dontInvert" }) : null;
    if (qr && qr.data) return qr.data;
    if (detector.lector1d) {
      const Z = window.ZXing;
      const gris = new Uint8ClampedArray(w * h);
      for (let i = 0, j = 0; i < gris.length; i++, j += 4) {
        gris[i] = (img.data[j] * 299 + img.data[j + 1] * 587 + img.data[j + 2] * 114) / 1000;
      }
      try {
        const mapa = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(gris, w, h)));
        const r = detector.lector1d.decode(mapa, detector.pista);
        return r ? r.getText() : null;
      } catch (e) {
        return null; // no hay código de barras en este cuadro
      } finally {
        detector.lector1d.reset();
      }
    }
    return null;
  }

  async function escanear() {
    if (!estado.escaneando) return;
    const video = $("video");
    if (video.readyState >= 2 && video.videoWidth) {
      let texto = null;
      try { texto = await leerCuadro(video); } catch (e) { texto = null; }
      if (!estado.escaneando) return;
      if (texto) {
        cerrarCamara();
        procesarEntrada(String(texto).slice(0, LIMITE_LECTOR + 1), "camara");
        return;
      }
    }
    setTimeout(() => requestAnimationFrame(escanear), 120);
  }

  // ---------------- Lector USB ----------------
  // El campo de matrícula acepta como máximo 13 caracteres. Un lector USB "teclea" el QR completo
  // (más de 100 caracteres) muy rápido: esas pulsaciones se capturan aquí, sin pasar por el campo.
  const lector = { buf: "", ultimo: 0, rapidas: 0, activo: false };
  function reiniciarLector() { lector.buf = ""; lector.rapidas = 0; lector.activo = false; }

  function escucharLector() {
    document.addEventListener("keydown", (e) => {
      if (estado.pantalla !== "inicio" || $("camara").open) return;
      const enCampo = document.activeElement === $("entrada") || document.activeElement === document.body;
      if (!enCampo) return;
      const ahora = performance.now();
      const dt = ahora - lector.ultimo;
      lector.ultimo = ahora;
      if (e.key === "Enter") {
        if (lector.activo) {
          // Lectura del lector USB: QR (largo) o código de barras con la matrícula (corto).
          e.preventDefault();
          const leido = lector.buf;
          reiniciarLector();
          $("entrada").value = "";
          procesarEntrada(leido, "lector");
        } else {
          reiniciarLector();
        }
        return;
      }
      if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
      if (dt < 35) lector.rapidas++; else { lector.buf = ""; lector.rapidas = 0; lector.activo = false; }
      lector.buf += e.key;
      if (lector.buf.length > LIMITE_LECTOR) { reiniciarLector(); e.preventDefault(); return; }
      if (lector.rapidas >= 3) lector.activo = true;
      if (lector.activo) e.preventDefault();
    }, true);
    // Lo que se pegue o escriba en el campo nunca pasa de 13 caracteres.
    $("entrada").addEventListener("input", () => {
      const v = $("entrada").value;
      if (v.length > LIMITE_ENTRADA) $("entrada").value = v.slice(0, LIMITE_ENTRADA);
    });
  }

  // ---------------- Eventos ----------------
  function conectar() {
    escucharLector();
    $("form-entrada").addEventListener("submit", (e) => {
      e.preventDefault();
      mensaje("msg-inicio", "");
      const v = $("entrada").value;
      $("entrada").value = "";
      if (v.length > LIMITE_ENTRADA) { mensaje("msg-inicio", "La matrícula tiene como máximo 13 caracteres.", "error"); return; }
      procesarEntrada(v);
    });
    $("btn-camara").addEventListener("click", abrirCamara);
    $("btn-cerrar-camara").addEventListener("click", cerrarCamara);
    $("camara").addEventListener("close", () => { if (estado.escaneando) cerrarCamara(); });
    $("btn-nuevo").addEventListener("click", () => mostrarAlta("", ""));
    $("btn-vigilante").addEventListener("click", () => {
      if (vigilanteVigente() && pinConfigurado()) return entrarVigilante();
      mostrarPin();
    });
    $("btn-reconfigurar").addEventListener("click", () => {
      $("bloque-pin").hidden = true; $("bloque-equipo").hidden = false;
      $("eq-url-campo").hidden = !!CFG.URL_SHEETS;
      enfocar("eq-codigo");
    });
    document.querySelectorAll(".js-inicio").forEach((b) => b.addEventListener("click", volver));
    $("btn-cancelar-persona").addEventListener("click", volver);
    $("estado-sync").addEventListener("click", () => sincronizar());

    $("btn-entrada").addEventListener("click", async () => {
      if (!estado.estacionSel || !estado.persona) return;
      const p = estado.persona;
      const r = await crearRegistro("entrada", p, { estacion: estado.estacionSel });
      mostrarOk("Entrada registrada", `${p.nombre || p.matricula} entró a las ${hora(r.fecha_local)}` +
        (r.estacion && r.estacion !== "Sin PC" ? ` a la ${r.estacion}.` : " sin PC."));
    });
    $("btn-salida").addEventListener("click", async () => {
      const p = estado.persona;
      if (!p) return;
      const r = await crearRegistro("salida", p, { estacion: (estado.entradaActual && estado.entradaActual.estacion) || "" });
      mostrarOk("Salida registrada", `${p.nombre || p.matricula} salió a las ${hora(r.fecha_local)}.`);
    });
    $("btn-cambiar-pc").addEventListener("click", async () => {
      $("bloque-salida").hidden = true;
      mostrarEstaciones(await calcularDentro());
    });

    $("form-vincular").addEventListener("submit", async (e) => {
      e.preventDefault();
      const mat = validarMatricula($("vin-matricula").value);
      if (!mat) { mensaje("msg-vincular", "Escribe una matrícula válida: letras, números y guiones, máximo 13.", "error"); return; }
      const clave = normClave(mat);
      const al = (await DB.get("alumnos", clave)) || (await buscarEnServidor(clave, mat, "msg-vincular"));
      if (al) {
        if (!(await vinculoPermitido(al))) {
          mensaje("msg-vincular", "Esa matrícula ya tiene otra credencial vinculada. Pide al responsable que la cambie.", "error");
          return;
        }
        await vincularToken(al);
        return abrirPersona(al);
      }
      if (CFG.PERMITIR_NO_LISTADOS || estado.modo === "vigilante") {
        return mostrarAlta(mat, "Tu matrícula no está en la lista. Llena tus datos y tu credencial quedará vinculada.");
      }
      mensaje("msg-vincular", "Tu matrícula no está en la lista oficial. Acude con el responsable.", "error");
    });

    $("form-alta").addEventListener("submit", async (e) => {
      e.preventDefault();
      const matricula = validarMatricula($("alta-matricula").value);
      const nombre = colapsar($("alta-nombre").value);
      const grupo = colapsar($("alta-grupo").value);
      const correo = colapsar($("alta-correo").value);
      if (!matricula) { mensaje("msg-alta", "Matrícula no válida: solo letras, números y guiones, máximo 13.", "error"); return; }
      if (!RX.nombre.test(nombre)) { mensaje("msg-alta", "Escribe tu nombre completo solo con letras (de 3 a 80).", "error"); return; }
      if (!RX.grupo.test(grupo)) { mensaje("msg-alta", "Grupo o carrera no válido: letras, números, espacios, punto, guion o diagonal (máximo 30).", "error"); return; }
      if (correo && !correoValido(correo)) { mensaje("msg-alta", "El correo debe ser institucional (termina en uacm.edu.mx) o déjalo vacío.", "error"); return; }
      if (!$("alta-aviso").checked) { mensaje("msg-alta", "Para registrarte acepta el aviso de uso de datos.", "error"); return; }
      const clave = normClave(matricula);
      const existente = await DB.get("alumnos", clave);
      if (existente && existente.origen === "lista") {
        if (!(await vinculoPermitido(existente))) { mensaje("msg-alta", "Esa matrícula ya tiene otra credencial vinculada. Pide al responsable que la cambie.", "error"); return; }
        await vincularToken(existente);
        return abrirPersona(existente);
      }
      const al = { clave, matricula, nombre, grupo, estatus: "pendiente", origen: "alta" };
      if (!(await vinculoPermitido(al))) { mensaje("msg-alta", "Esa matrícula ya tiene otra credencial vinculada. Pide al responsable que la cambie.", "error"); return; }
      await DB.put("alumnos", al);
      await crearRegistro("alta", al, { grupo, correo });
      await vincularToken(al);
      abrirPersona(al);
    });

    $("form-pin").addEventListener("submit", async (e) => {
      e.preventDefault();
      const resta = bloqueoRestante();
      if (resta) { mensaje("msg-pin", `Demasiados intentos. Espera ${Math.ceil(resta / 60000)} minuto(s).`, "error"); $("pin").value = ""; return; }
      const pin = $("pin").value.trim();
      $("pin").value = "";
      if (await verificarPin(pin)) {
        estado.cfg = Object.assign({}, estado.cfg, { pinFallos: { n: 0, hasta: 0 } });
        await DB.setMeta("cfg", estado.cfg);
        entrarVigilante();
      } else {
        const f = await registrarFallo();
        const r = bloqueoRestante();
        mensaje("msg-pin", r ? `PIN incorrecto. Demasiados intentos: espera ${Math.ceil(r / 60000)} minuto(s).` : `PIN incorrecto (intento ${f.n % 5 || 5} de 5).`, "error");
      }
    });

    $("form-equipo").addEventListener("submit", async (e) => {
      e.preventDefault();
      const codigo = SyncCore.normalizarCodigo($("eq-codigo").value);
      const nombre = colapsar($("eq-nombre").value);
      const pin = $("eq-pin").value.trim(), pin2 = $("eq-pin2").value.trim();
      const url = CFG.URL_SHEETS ? "" : $("eq-url").value.trim();
      const urlFinal = url || CFG.URL_SHEETS;
      if (!codigo) { mensaje("msg-equipo", "El código tiene 6 grupos de 4 letras o números (A-F, 0-9).", "error"); return; }
      if (!RX.nombreEquipo.test(nombre)) { mensaje("msg-equipo", "Nombre del equipo: de 2 a 40 letras, números, espacios, punto o guion.", "error"); return; }
      if (!RX.pin.test(pin)) { mensaje("msg-equipo", "El PIN debe tener de 4 a 8 números.", "error"); return; }
      if (pin !== pin2) { mensaje("msg-equipo", "Los dos PIN no coinciden.", "error"); return; }
      if (/^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) { mensaje("msg-equipo", "Elige un PIN menos obvio (no repetido ni consecutivo).", "error"); return; }
      if (!SyncCore.RX_URL.test(urlFinal)) { mensaje("msg-equipo", "Falta la URL de Apps Script (https://script.google.com/macros/s/…/exec).", "error"); return; }
      mensaje("msg-equipo", "Comprobando el código con Google Sheets…");
      try {
        const r = await SyncCore.api("ping", {}, { url: urlFinal, codigo, timeoutMs: 15000 });
        if (!r.ok) { mensaje("msg-equipo", r.error === "equipo no autorizado" ? "Ese código no es válido o el equipo está desactivado." : `Sheets respondió: ${String(r.error).slice(0, 80)}.`, "error"); return; }
      } catch (err) {
        mensaje("msg-equipo", "No se pudo comprobar el código. Se necesita internet para configurar el equipo.", "error");
        return;
      }
      estado.cfg = Object.assign({}, estado.cfg, { codigo, nombre, pin: await crearPin(pin), pinFallos: { n: 0, hasta: 0 } });
      delete estado.cfg.pinHash;
      delete estado.cfg.clave;
      if (url) estado.cfg.url = url;
      await DB.setMeta("cfg", estado.cfg);
      $("nombre-dispositivo").textContent = dispositivo();
      mensaje("msg-inicio", "");
      entrarVigilante();
      mensaje("msg-config", "Equipo configurado. Ya puede subir y descargar datos.", "bien");
      sincronizar();
    });

    $("btn-salir-vig").addEventListener("click", () => { cerrarVigilante(); mostrar("inicio"); });
    $("form-manual").addEventListener("submit", (e) => {
      e.preventDefault();
      mensaje("msg-manual", "");
      const v = $("manual-matricula").value;
      $("manual-matricula").value = "";
      if (v.length > LIMITE_ENTRADA) { mensaje("msg-manual", "La matrícula tiene como máximo 13 caracteres.", "error"); return; }
      procesarEntrada(v);
    });
    $("btn-sync").addEventListener("click", () => sincronizar());
    $("btn-cierre").addEventListener("click", async () => {
      const dentro = await calcularDentro();
      if (!dentro.length) { alert("No hay nadie registrado dentro."); return; }
      if (!confirm(`Se marcará "salida no registrada" a ${dentro.length} persona(s). ¿Continuar?`)) return;
      for (const d of dentro) await crearRegistro("cierre", d, { estacion: d.estacion || "" });
      pintarVigilante();
    });
    $("btn-exportar").addEventListener("click", exportar);
    $("archivo-lista").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) importarLista(f); e.target.value = ""; });
    $("btn-probar").addEventListener("click", probarConexion);
    $("form-alta").addEventListener("input", guardarPantalla);

    $("form-config").addEventListener("submit", async (e) => {
      e.preventDefault();
      const nombre = colapsar($("cfg-nombre").value);
      const url = $("cfg-url").value.trim();
      const codigoTexto = $("cfg-codigo").value.trim();
      const pin = $("cfg-pin").value.trim();
      const tema = $("cfg-tema").value;
      if (!RX.nombreEquipo.test(nombre)) { mensaje("msg-config", "Nombre del equipo: de 2 a 40 letras, números, espacios, punto o guion.", "error"); return; }
      if (url && !SyncCore.RX_URL.test(url)) { mensaje("msg-config", "La URL debe empezar con https://script.google.com/macros/s/ y terminar en /exec.", "error"); return; }
      if (pin && !RX.pin.test(pin)) { mensaje("msg-config", "El PIN debe tener de 4 a 8 números.", "error"); return; }
      if (!TEMAS.includes(tema)) { mensaje("msg-config", "Elige una apariencia de la lista.", "error"); return; }
      const nuevo = Object.assign({}, estado.cfg, { nombre, url, tema, minutosVigilante: Number($("cfg-vigilante").value) || 30 });
      if (codigoTexto) {
        const codigo = SyncCore.normalizarCodigo(codigoTexto);
        if (!codigo) { mensaje("msg-config", "El código tiene 6 grupos de 4 letras o números (A-F, 0-9).", "error"); return; }
        try {
          const r = await SyncCore.api("ping", {}, { url: url || CFG.URL_SHEETS, codigo, timeoutMs: 12000 });
          if (!r.ok) { mensaje("msg-config", "Ese código no es válido o el equipo está desactivado.", "error"); return; }
        } catch (err) { mensaje("msg-config", "No se pudo comprobar el código: se necesita internet.", "error"); return; }
        nuevo.codigo = codigo;
      }
      if (pin) nuevo.pin = await crearPin(pin);
      delete nuevo.clave;
      estado.cfg = nuevo;
      await DB.setMeta("cfg", nuevo);
      extenderVigilante();
      $("nombre-dispositivo").textContent = dispositivo();
      aplicarTema(nuevo.tema);
      llenarConfig();
      mensaje("msg-inicio", "");
      mensaje("msg-config", "Configuración guardada en este dispositivo.", "bien");
      sincronizar();
    });

    // Actividad: reinicia los temporizadores y mantiene viva la sesión del vigilante.
    let ultimaExtension = 0;
    ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => {
      estado.ultimoMovimiento = Date.now();
      if (estado.modo === "vigilante" && vigilanteVigente() && Date.now() - ultimaExtension > 20000) { ultimaExtension = Date.now(); extenderVigilante(); }
    }, true));
    setInterval(() => {
      const quieto = Date.now() - estado.ultimoMovimiento;
      if (estado.modo === "vigilante" && !vigilanteVigente()) { mostrar("inicio"); return; }
      if (["persona", "alta", "vincular", "pin"].includes(estado.pantalla) && quieto > 60000) {
        if (estado.modo === "vigilante") { mostrar("vigilante"); pintarVigilante(); } else mostrar("inicio");
      }
    }, 5000);

    // En la pantalla inicial el cursor siempre vuelve al campo, para que el lector USB escriba ahí.
    document.addEventListener("click", (e) => {
      if (estado.pantalla === "inicio" && !e.target.closest("button, input, label, a, dialog")) $("entrada").focus();
    });

    $("btn-version").addEventListener("click", abrirNovedades);
    $("btn-cerrar-novedades").addEventListener("click", () => $("dlg-novedades").close());
    $("btn-aviso-novedades").addEventListener("click", () => { $("aviso-version").hidden = true; abrirNovedades(); });

    window.addEventListener("online", () => { actualizarEstado(); programarSync(300); });
    window.addEventListener("offline", actualizarEstado);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") programarSync(300); });
    window.addEventListener("focus", () => programarSync(300));
    window.addEventListener("pageshow", () => programarSync(300));
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", (e) => {
        if (e.data && e.data.tipo === "sincronizado") {
          actualizarEstado();
          if (estado.pantalla === "vigilante") pintarVigilante();
        }
      });
      // Versión nueva: se recarga en cuanto la pantalla de inicio esté libre, para no cortar un registro.
      const habiaControlador = !!navigator.serviceWorker.controller;
      let hayVersionNueva = false, recargado = false;
      const recargarSiSePuede = () => {
        if (!hayVersionNueva || recargado) return;
        if (estado.pantalla !== "inicio" || $("entrada").value || document.querySelector("dialog[open]")) return;
        recargado = true;
        location.reload();
      };
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!habiaControlador) return;
        hayVersionNueva = true;
        recargarSiSePuede();
      });
      setInterval(recargarSiSePuede, 5000);
      // Con la página abierta todo el día, busca versión nueva cada 15 minutos.
      setInterval(() => {
        navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
      }, 15 * 60000);
    }
    setInterval(() => sincronizar(), Math.max(1, Number(CFG.MINUTOS_SINCRONIZAR) || 2) * 60000);
    setInterval(() => { $("reloj").textContent = fechaLocal().slice(11, 16); }, 1000);
  }

  // ---------------- Versión y novedades ----------------
  // La versión sale del programa; la fecha y el cambio de GitHub, de version.json,
  // que Netlify escribe en cada publicación (scripts/version-publicada.sh).
  const NOVEDADES = (Array.isArray(self.BITACORA_NOVEDADES) ? self.BITACORA_NOVEDADES : []).slice(0, 20);
  const publicacion = { commit: "", fecha: null };
  const FMT_CORTA = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const FMT_LARGA = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const FMT_DIA = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric" });

  async function cargarPublicacion() {
    try {
      const r = await fetch("version.json", { cache: "no-store", credentials: "omit" });
      if (r.ok) {
        const t = await r.text();
        const d = t.length <= 500 ? JSON.parse(t) : null;
        if (d && typeof d === "object") {
          publicacion.commit = typeof d.commit === "string" && /^[0-9a-f]{7,40}$/.test(d.commit) ? d.commit.slice(0, 7) : "";
          const f = typeof d.publicado === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(d.publicado) ? new Date(d.publicado) : null;
          publicacion.fecha = f && !isNaN(f.getTime()) ? f : null;
        }
      }
    } catch (e) { /* sin internet y sin copia: solo se muestra el número de versión */ }
    pintarVersion();
  }

  function pintarVersion() {
    $("version-app").textContent = "Versión " + VERSION_APP;
    $("version-fecha").textContent = publicacion.fecha ? "publicada " + FMT_CORTA.format(publicacion.fecha) : "";
  }

  function fechaDia(texto) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(texto || ""));
    return m ? FMT_DIA.format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : "";
  }

  function abrirNovedades() {
    $("nov-publicada").textContent = `Versión ${VERSION_APP}`
      + (publicacion.fecha ? `, publicada el ${FMT_LARGA.format(publicacion.fecha)}` : "")
      + (publicacion.commit ? ` (cambio ${publicacion.commit} en GitHub)` : "") + ".";
    const lista = $("nov-lista");
    lista.textContent = "";
    NOVEDADES.slice(0, 8).forEach((n) => {
      if (!n || typeof n !== "object") return;
      const bloque = document.createElement("section");
      const h = document.createElement("h4");
      h.className = "font-semibold";
      const dia = fechaDia(n.fecha);
      h.textContent = `Versión ${String(n.version || "").slice(0, 10)}` + (dia ? `, ${dia}` : "");
      const ul = document.createElement("ul");
      ul.className = "mt-1 list-disc pl-5 text-sm";
      (Array.isArray(n.cambios) ? n.cambios : []).slice(0, 10).forEach((c) => {
        const li = document.createElement("li");
        li.textContent = String(c).slice(0, 300);
        ul.appendChild(li);
      });
      bloque.append(h, ul);
      lista.appendChild(bloque);
    });
    $("dlg-novedades").showModal();
  }

  // Si desde la última vez que se abrió en este equipo cambió la versión, lo avisa unos segundos.
  function avisarActualizacion() {
    let anterior = null;
    try {
      anterior = localStorage.getItem("bitacora.versionVista");
      localStorage.setItem("bitacora.versionVista", VERSION_APP);
    } catch (e) { return; }
    if (!anterior || anterior === VERSION_APP) return;
    $("aviso-version-texto").textContent = `La app se actualizó a la versión ${VERSION_APP}.`;
    $("aviso-version").hidden = false;
    setTimeout(() => { $("aviso-version").hidden = true; }, 12000);
  }

  async function iniciar() {
    $("nombre-lab").textContent = String(CFG.LABORATORIO || "").slice(0, 10);
    document.title = `Bitácora ${String(CFG.LABORATORIO || "").slice(0, 10)}`;
    $("reloj").textContent = fechaLocal().slice(11, 16);
    if (!CFG.PERMITIR_MATRICULA_TECLEADA) $("texto-entrada").textContent = "Pasa tu credencial por el lector";
    const cfg = await DB.getMeta("cfg", {});
    estado.cfg = cfg && typeof cfg === "object" ? cfg : {};
    $("nombre-dispositivo").textContent = dispositivo();
    pintarVersion();
    cargarPublicacion();
    avisarActualizacion();
    if (estado.cfg.tema) aplicarTema(estado.cfg.tema);
    conectar();
    await restaurar();
    actualizarEstado();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
    sincronizar();
    if (!codigoEquipo() && urlSheets()) mensaje("msg-inicio", "Este equipo aún no está configurado: entra a Modo vigilante para darlo de alta.", "");
  }

  // Ganchos para pruebas automáticas (no exponen datos que la página no tenga ya).
  window.__bitacora = { interpretar, normClave, sha256, calcularDentro, sincronizar, validarMatricula, pausar: (v) => { estado.pausado = !!v; } };
  window.__sha256js = sha256js;
  iniciar();
})();
