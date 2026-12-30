/**
 * Bitácora del laboratorio: el "servidor" gratuito en Google Sheets (versión blindada).
 *
 * Instalación (una vez):
 *  1. En tu hoja de cálculo: Extensiones > Apps Script. Borra todo y pega este archivo.
 *  2. Configuración del proyecto (engrane): zona horaria (GMT-06:00) Ciudad de México.
 *  3. Ejecuta la función "configurar" y acepta los permisos.
 *  4. Implementar > Gestionar implementaciones > Editar > Nueva versión > Implementar
 *     (si es la primera vez: Nueva implementación > Aplicación web,
 *      Ejecutar como: Yo, Quién tiene acceso: Cualquier usuario).
 *  5. Recarga la hoja: aparece el menú "Bitácora". Usa "Agregar equipo…" para obtener
 *     el código de cada PC o celular que va a registrar.
 *
 * Seguridad:
 *  - Solo responden los equipos dados de alta (código secreto, guardado aquí como huella SHA-256).
 *    Un equipo perdido o robado se desactiva con "Desactivar equipo…".
 *  - Todo viaja por POST: nada de datos ni códigos en la URL.
 *  - Cada campo se valida aquí (no se confía en la página) y se guarda como texto,
 *    sin que nada pueda ejecutarse como fórmula.
 *  - Límite de peticiones por minuto, por equipo y para códigos inválidos.
 *  - Una credencial (QR) solo puede vincularse a una matrícula, y una matrícula a una credencial.
 *    Para cambiarla, borra la fila en la hoja "Vinculos".
 */

const ZONA = 'America/Mexico_City';
const FILAS_RECIENTES = 4000;          // registros recientes que se revisan para saber quién está dentro
const MAX_CUERPO = 300000;             // tamaño máximo de una petición (caracteres)
const MAX_REGISTROS = 200;             // registros por envío
const LIMITE_POR_MINUTO = 120;         // peticiones por equipo y minuto
const LIMITE_FALLOS_MINUTO = 30;       // peticiones con código inválido por minuto (en total)

const HOJAS = {
  Alumnos: ['matricula', 'nombre', 'grupo', 'estatus'],
  Registros: ['id', 'tipo', 'matricula', 'nombre', 'estacion', 'fecha_local', 'ts_utc', 'dispositivo', 'modo', 'laboratorio', 'recibido'],
  Altas: ['matricula', 'nombre', 'grupo', 'correo', 'fecha_local', 'dispositivo', 'revisado'],
  Vinculos: ['token_hash', 'matricula', 'nombre', 'fecha_local', 'dispositivo'],
  Dispositivos: ['codigo_hash', 'nombre', 'activo', 'creado', 'ultimo_uso']
};

const RX = {
  id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  matricula: /^[A-Za-z0-9-]{1,13}$/,
  nombre: /^[\p{L}\p{M}' .-]{0,80}$/u,
  grupo: /^[\p{L}\p{M}0-9 ./-]{0,30}$/u,
  estacion: /^$|^Sin PC$|^E\d{2}$/,
  fecha: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
  ts: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$|^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,3}Z$/,
  hash: /^[0-9a-f]{64}$/,
  laboratorio: /^[A-Za-z0-9-]{1,10}$/,
  codigo: /^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/,
  nombreEquipo: /^[\p{L}\p{M}0-9 ._-]{2,40}$/u
};
const TIPOS = ['entrada', 'salida', 'cierre', 'alta', 'vinculo'];
const MODOS = ['autoregistro', 'vigilante'];

// ---------------------------------------------------------------- Menú de la hoja

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Bitácora')
    .addItem('Agregar equipo…', 'menuAgregarEquipo')
    .addItem('Desactivar equipo…', 'menuDesactivarEquipo')
    .addSeparator()
    .addItem('Revisar quién tiene acceso a la hoja', 'menuRevisarAcceso')
    .addToUi();
}

/** Al editar la hoja a mano, los equipos ven el cambio de inmediato. */
function onEdit() {
  try {
    const c = CacheService.getScriptCache();
    c.remove('datos');
    c.remove('dispositivos');
  } catch (err) { /* sin caché */ }
}

function menuAgregarEquipo() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Agregar equipo', 'Nombre del equipo (por ejemplo: Puerta PC, Celular vigilante):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const nombre = limpiarNombreEquipo_(r.getResponseText());
  if (!nombre) {
    ui.alert('Nombre no válido', 'Usa de 2 a 40 letras, números, espacios, puntos o guiones.', ui.ButtonSet.OK);
    return;
  }
  const codigo = crearDispositivo_(nombre);
  ui.alert('Código del equipo «' + nombre + '»',
    'Escríbelo en ese equipo: Modo vigilante > Configurar este equipo.\n\n' + codigo +
    '\n\nAnótalo ahora: por seguridad no se vuelve a mostrar. Si se pierde, desactiva el equipo y crea otro código.',
    ui.ButtonSet.OK);
}

function menuDesactivarEquipo() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Desactivar equipo', 'Nombre exacto del equipo que ya no debe tener acceso:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const n = desactivarDispositivo_(r.getResponseText());
  ui.alert(n ? 'Listo: se desactivaron ' + n + ' código(s) de «' + r.getResponseText().trim() + '».'
             : 'No hay ningún equipo activo con ese nombre. Revisa la hoja Dispositivos.');
}

function menuRevisarAcceso() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const editores = ss.getEditors().map(function (u) { return u.getEmail(); });
  const lectores = ss.getViewers().map(function (u) { return u.getEmail(); })
    .filter(function (e) { return editores.indexOf(e) < 0; });
  SpreadsheetApp.getUi().alert('Acceso a esta hoja',
    'Pueden editar: ' + (editores.join(', ') || 'nadie más') + '\n' +
    'Pueden ver: ' + (lectores.join(', ') || 'nadie más') + '\n\n' +
    'Revisa también Compartir > Acceso general: debe decir «Restringido».\n' +
    'La página de la bitácora no necesita que compartas la hoja con nadie.',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

// ---------------------------------------------------------------- Instalación

/**
 * Ejecútala desde el editor: crea las hojas que falten con sus encabezados.
 * Se puede volver a ejecutar sin riesgo: no borra datos. Si una hoja ya tiene datos
 * desde la fila 1 (sin encabezados), inserta una fila arriba para los encabezados.
 */
function configurar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(ZONA);
  Object.keys(HOJAS).forEach(function (nombre) {
    let h = ss.getSheetByName(nombre);
    if (!h) h = ss.insertSheet(nombre);
    const enc = HOJAS[nombre];
    const a1 = String(h.getRange(1, 1).getValue() || '').trim().toLowerCase();
    if (a1 && a1 !== enc[0]) h.insertRowBefore(1);
    h.getRange(1, 1, h.getMaxRows(), enc.length).setNumberFormat('@');
    h.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold');
    h.setFrozenRows(1);
  });
}

// ---------------------------------------------------------------- Entrada web

/** GET: solo confirma que el servicio existe. No entrega datos. */
function doGet() {
  return salida_({ ok: true, mensaje: 'Bitácora activa' });
}

/** POST: todas las acciones requieren el código de un equipo dado de alta. */
function doPost(e) {
  try {
    const bruto = (e && e.postData && e.postData.contents) || '';
    if (bruto.length > MAX_CUERPO) return salida_({ ok: false, error: 'petición demasiado grande' });
    let c;
    try { c = JSON.parse(bruto); } catch (err) { return salida_({ ok: false, error: 'petición inválida' }); }
    if (!c || typeof c !== 'object' || Array.isArray(c)) return salida_({ ok: false, error: 'petición inválida' });

    const equipo = autenticar_(c.codigo);
    if (!equipo) {
      if (!limitar_('fallos', LIMITE_FALLOS_MINUTO)) return salida_({ ok: false, error: 'demasiados intentos, espera un minuto' });
      return salida_({ ok: false, error: 'equipo no autorizado' });
    }
    if (!limitar_('eq' + equipo.hash.slice(0, 16), LIMITE_POR_MINUTO)) {
      return salida_({ ok: false, error: 'demasiadas peticiones, espera un minuto' });
    }
    marcarUso_(equipo);

    switch (c.accion) {
      case 'ping': return salida_({ ok: true, equipo: equipo.nombre, hora: ahora_() });
      case 'datos': return salida_(datos_());
      case 'buscar': return salida_(buscar_(c.matricula));
      case 'diagnostico': return salida_(diagnostico_());
      case 'registrar': {
        const candado = LockService.getScriptLock();
        if (!candado.tryLock(25000)) return salida_({ ok: false, error: 'ocupado, se reintentará' });
        try { return salida_(recibir_(c, equipo)); } finally { candado.releaseLock(); }
      }
      default: return salida_({ ok: false, error: 'acción no válida' });
    }
  } catch (err) {
    console.error(err);
    return salida_({ ok: false, error: 'error interno' });
  }
}

// ---------------------------------------------------------------- Equipos (dispositivos)

function crearDispositivo_(nombre) {
  const hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toUpperCase();
  const codigo = hex.slice(0, 24).match(/.{4}/g).join('-');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  agregar_(hoja_(ss, 'Dispositivos'), [[sha256_(codigo), nombre, 'SI', ahora_(), '']]);
  CacheService.getScriptCache().remove('dispositivos');
  return codigo;
}

function desactivarDispositivo_(nombre) {
  const buscado = String(nombre || '').trim().toLowerCase();
  if (!buscado) return 0;
  const h = hoja_(SpreadsheetApp.getActiveSpreadsheet(), 'Dispositivos');
  const ultima = h.getLastRow();
  if (ultima < 2) return 0;
  const filas = h.getRange(2, 1, ultima - 1, 3).getValues();
  let n = 0;
  filas.forEach(function (f, i) {
    if (String(f[1]).trim().toLowerCase() === buscado && activo_(f[2])) {
      h.getRange(i + 2, 3).setValue('NO');
      n++;
    }
  });
  CacheService.getScriptCache().remove('dispositivos');
  return n;
}

function dispositivos_() {
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('dispositivos');
  if (guardado) return JSON.parse(guardado);
  const mapa = Object.create(null);
  filas_(hoja_(SpreadsheetApp.getActiveSpreadsheet(), 'Dispositivos')).forEach(function (f, i) {
    if (RX.hash.test(f[0])) mapa[f[0]] = { nombre: f[1], activo: activo_(f[2]), fila: i + 2 };
  });
  try { cache.put('dispositivos', JSON.stringify(mapa), 60); } catch (err) { /* sin caché */ }
  return mapa;
}

function autenticar_(codigo) {
  if (typeof codigo !== 'string' || !RX.codigo.test(codigo)) return null;
  const hash = sha256_(codigo);
  const mapa = dispositivos_();
  if (!Object.prototype.hasOwnProperty.call(mapa, hash)) return null;
  const d = mapa[hash];
  if (!d || !d.activo) return null;
  return { hash: hash, nombre: d.nombre, fila: d.fila };
}

function marcarUso_(equipo) {
  const cache = CacheService.getScriptCache();
  const k = 'uso' + equipo.hash.slice(0, 16);
  if (cache.get(k)) return;
  cache.put(k, '1', 600);
  try {
    hoja_(SpreadsheetApp.getActiveSpreadsheet(), 'Dispositivos').getRange(equipo.fila, 5).setValue(ahora_());
  } catch (err) { /* no es crítico */ }
}

function activo_(v) {
  return /^s[ií]$/i.test(String(v || '').trim());
}

function limitar_(clave, maximo) {
  const cache = CacheService.getScriptCache();
  const k = 'rl' + clave + Math.floor(Date.now() / 60000);
  const n = Number(cache.get(k) || 0) + 1;
  cache.put(k, String(n), 120);
  return n <= maximo;
}

// ---------------------------------------------------------------- Registros

function validar_(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'formato';
  if (!RX.id.test(String(r.id || ''))) return 'id';
  if (TIPOS.indexOf(r.tipo) < 0) return 'tipo';
  const mat = String(r.matricula || '');
  if (!RX.matricula.test(mat) || !norm_(mat)) return 'matrícula';
  const nombre = r.nombre == null ? '' : String(r.nombre);
  if (!RX.nombre.test(nombre)) return 'nombre';
  if (!RX.estacion.test(String(r.estacion || ''))) return 'estación';
  if (!RX.fecha.test(String(r.fecha_local || ''))) return 'fecha';
  if (!RX.ts.test(String(r.ts || ''))) return 'hora';
  const t = Date.parse(r.ts);
  if (isNaN(t) || t > Date.now() + 86400000 || t < Date.now() - 90 * 86400000) return 'hora fuera de rango';
  if (MODOS.indexOf(r.modo) < 0) return 'modo';
  if (r.laboratorio != null && r.laboratorio !== '' && !RX.laboratorio.test(String(r.laboratorio))) return 'laboratorio';
  if (r.tipo === 'alta') {
    if (nombre.trim().length < 3) return 'nombre';
    const grupo = String(r.grupo || '');
    if (!grupo.trim() || !RX.grupo.test(grupo)) return 'grupo';
    if (!correoValido_(String(r.correo || ''))) return 'correo';
  }
  if (r.tipo === 'vinculo' && !RX.hash.test(String(r.token_hash || ''))) return 'credencial';
  return '';
}

function recibir_(c, equipo) {
  const regs = Array.isArray(c.registros) ? c.registros : [];
  if (regs.length > MAX_REGISTROS) return { ok: false, error: 'demasiados registros en un envío' };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hReg = hoja_(ss, 'Registros');
  const hAltas = hoja_(ss, 'Altas');
  const hVinc = hoja_(ss, 'Vinculos');
  const ids = new Set(columna_(hReg, 1));
  const altasExistentes = new Set(columna_(hAltas, 1).map(norm_));
  const vincPorHash = Object.create(null), vincPorMat = Object.create(null);
  filas_(hVinc).forEach(function (f) { if (f[0]) { vincPorHash[f[0]] = norm_(f[1]); vincPorMat[norm_(f[1])] = f[0]; } });
  const recibido = ahora_();
  const filas = [], altas = [], vinculos = [], recibidos = [], rechazados = [];

  regs.forEach(function (r) {
    const motivo = validar_(r);
    const id = r && RX.id.test(String(r.id || '')) ? String(r.id) : null;
    if (motivo) { rechazados.push({ id: id, motivo: motivo }); return; }
    if (ids.has(id)) { recibidos.push(id); return; }   // ya estaba: se confirma para que no se reenvíe

    const mat = norm_(r.matricula);
    if (r.tipo === 'vinculo') {
      const h = String(r.token_hash);
      if (vincPorHash[h] && vincPorHash[h] !== mat) { rechazados.push({ id: id, motivo: 'credencial ya vinculada a otra matrícula' }); return; }
      if (vincPorMat[mat] && vincPorMat[mat] !== h) { rechazados.push({ id: id, motivo: 'la matrícula ya tiene otra credencial' }); return; }
      if (!vincPorHash[h]) {
        vincPorHash[h] = mat; vincPorMat[mat] = h;
        vinculos.push([h, txt_(r.matricula), txt_(r.nombre), txt_(r.fecha_local), txt_(equipo.nombre)]);
      }
    }
    if (r.tipo === 'alta' && !altasExistentes.has(mat)) {
      altasExistentes.add(mat);
      altas.push([txt_(r.matricula), txt_(r.nombre), txt_(r.grupo), txt_(r.correo), txt_(r.fecha_local), txt_(equipo.nombre), '']);
    }
    ids.add(id);
    recibidos.push(id);
    filas.push([id, r.tipo, txt_(r.matricula), txt_(r.nombre), txt_(r.estacion), txt_(r.fecha_local), txt_(r.ts),
      txt_(equipo.nombre), r.modo, txt_(r.laboratorio || ''), recibido]);
  });

  agregar_(hReg, filas);
  agregar_(hAltas, altas);
  agregar_(hVinc, vinculos);
  if (filas.length) CacheService.getScriptCache().remove('datos');
  return { ok: true, recibidos: recibidos, rechazados: rechazados, nuevos: filas.length };
}

// ---------------------------------------------------------------- Consultas

// Lee la hoja Alumnos tolerando errores comunes al pegar (fila 1 sin encabezados,
// toda la línea en una celda) y limpia cada campo.
function listaOficial_(ss) {
  const h = hoja_(ss, 'Alumnos');
  const ultima = h.getLastRow();
  if (ultima < 1) return [];
  const filas = h.getRange(1, 1, ultima, Math.max(4, h.getLastColumn())).getValues()
    .map(function (fila) { return fila.map(val_); });
  const primera = filas[0] || [];
  const esEncabezado = /matr|nombre|alumno/i.test(primera.join(' ')) || !/\d/.test(primera[0] || '');
  return (esEncabezado ? filas.slice(1) : filas)
    .map(function (f) {
      if (!f[1] && /[,;\t]/.test(f[0] || '')) f = String(f[0]).split(/[,;\t]/).concat(['', '', '']);
      return { matricula: limpiarMatricula_(f[0]), nombre: limpiarNombre_(f[1]), grupo: limpiarGrupo_(f[2]),
        estatus: (String(f[3] || '').trim().toLowerCase() === 'baja' ? 'baja' : 'validado'), origen: 'lista' };
    })
    .filter(function (a) { return a.matricula; });
}

function buscar_(matricula) {
  const m = String(matricula || '');
  if (!RX.matricula.test(m)) return { ok: true, alumno: null };
  const clave = norm_(m);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const enLista = listaOficial_(ss).filter(function (a) { return norm_(a.matricula) === clave; })[0];
  if (enLista) return { ok: true, alumno: enLista };
  const alta = filas_(hoja_(ss, 'Altas')).filter(function (f) { return norm_(f[0]) === clave; })[0];
  if (alta) return { ok: true, alumno: { matricula: limpiarMatricula_(alta[0]), nombre: limpiarNombre_(alta[1]), grupo: limpiarGrupo_(alta[2]), estatus: 'pendiente', origen: 'alta' } };
  return { ok: true, alumno: null };
}

/** Diagnóstico sin datos personales: pestañas, filas y cuántos alumnos válidos ve el sistema. */
function diagnostico_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hojas = ss.getSheets().map(function (h) { return { nombre: h.getName(), filas: Math.max(0, h.getLastRow() - 1) }; });
  const faltan = Object.keys(HOJAS).filter(function (n) { return !ss.getSheetByName(n); });
  return { ok: true, hojas: hojas, faltan: faltan, alumnos_en_lista: listaOficial_(ss).length, hora: ahora_() };
}

function datos_() {
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('datos');
  if (guardado) return JSON.parse(guardado);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lista = listaOficial_(ss);
  const enLista = new Set(lista.map(function (a) { return norm_(a.matricula); }));
  const altas = filas_(hoja_(ss, 'Altas'))
    .filter(function (f) { return limpiarMatricula_(f[0]) && !enLista.has(norm_(f[0])); })
    .map(function (f) {
      return { matricula: limpiarMatricula_(f[0]), nombre: limpiarNombre_(f[1]), grupo: limpiarGrupo_(f[2]), estatus: 'pendiente', origen: 'alta' };
    });
  const vinculos = filas_(hoja_(ss, 'Vinculos'))
    .filter(function (f) { return RX.hash.test(f[0]) && limpiarMatricula_(f[1]); })
    .map(function (f) { return { token_hash: f[0], matricula: limpiarMatricula_(f[1]), nombre: limpiarNombre_(f[2]) }; });

  const hoy = Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
  const ultimo = Object.create(null);
  filasRecientes_(hoja_(ss, 'Registros'), FILAS_RECIENTES)
    .filter(function (f) { return f[5].slice(0, 10) === hoy && ['entrada', 'salida', 'cierre'].indexOf(f[1]) >= 0; })
    .sort(function (a, b) { return a[6].localeCompare(b[6]); })
    .forEach(function (f) { ultimo[norm_(f[2])] = f; });
  const abiertos = Object.keys(ultimo)
    .map(function (k) { return ultimo[k]; })
    .filter(function (f) { return f[1] === 'entrada'; })
    .map(function (f) {
      return { id: f[0], matricula: limpiarMatricula_(f[2]), nombre: limpiarNombre_(f[3]), estacion: RX.estacion.test(f[4]) ? f[4] : '',
        fecha_local: f[5], ts: f[6], dispositivo: f[7] };
    });

  const respuesta = { ok: true, dia: hoy, alumnos: lista.concat(altas), vinculos: vinculos, abiertos: abiertos, hora: ahora_() };
  try { cache.put('datos', JSON.stringify(respuesta), 30); } catch (err) { /* demasiado grande para la caché */ }
  return respuesta;
}

// ---------------------------------------------------------------- Utilidades

function hoja_(ss, nombre) {
  let h = ss.getSheetByName(nombre);
  if (!h) { configurar(); h = ss.getSheetByName(nombre); }
  return h;
}

function columna_(h, c) {
  const ultima = h.getLastRow();
  if (ultima < 2) return [];
  return h.getRange(2, c, ultima - 1, 1).getValues().map(function (r) { return val_(r[0]); });
}

function filas_(h) {
  const ultima = h.getLastRow();
  if (ultima < 2) return [];
  return h.getRange(2, 1, ultima - 1, Math.max(1, h.getLastColumn())).getValues()
    .map(function (fila) { return fila.map(val_); });
}

function filasRecientes_(h, n) {
  const ultima = h.getLastRow();
  if (ultima < 2) return [];
  const desde = Math.max(2, ultima - n + 1);
  return h.getRange(desde, 1, ultima - desde + 1, Math.max(1, h.getLastColumn())).getValues()
    .map(function (fila) { return fila.map(val_); });
}

function agregar_(h, filas) {
  if (!filas.length) return;
  const inicio = h.getLastRow() + 1;
  const falta = inicio + filas.length - 1 - h.getMaxRows();
  if (falta > 0) h.insertRowsAfter(h.getMaxRows(), falta);
  const rango = h.getRange(inicio, 1, filas.length, filas[0].length);
  rango.setNumberFormat('@');
  rango.setValues(filas);
}

function val_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, ZONA, 'yyyy-MM-dd HH:mm:ss');
  return v == null ? '' : String(v);
}

// Texto seguro para la hoja: sin caracteres de control ni de dirección,
// y sin que "=", "+", "-" o "@" al inicio se interpreten como fórmula.
function txt_(v) {
  let s = v == null ? '' : String(v);
  s = s.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').slice(0, 300);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function limpiarMatricula_(v) {
  // Solo se quitan espacios; con cualquier otro símbolo la matrícula se descarta.
  const s = String(v == null ? '' : v).replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/g, '').toUpperCase();
  return RX.matricula.test(s) && norm_(s) ? s : '';
}
function limpiarNombre_(v) {
  return String(v || '').replace(/[^\p{L}\p{M}' .-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}
function limpiarGrupo_(v) {
  return String(v || '').replace(/[^\p{L}\p{M}0-9 ./-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}
function limpiarNombreEquipo_(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return RX.nombreEquipo.test(s) ? s : '';
}

// Correo vacío o institucional (termina en uacm.edu.mx). Sin expresiones regulares anidadas.
function correoValido_(s) {
  if (s === '') return true;
  if (s.length > 100) return false;
  const partes = s.split('@');
  if (partes.length !== 2) return false;
  const usuario = partes[0], dominio = partes[1].toLowerCase();
  if (!/^[A-Za-z0-9._%+-]{1,64}$/.test(usuario) || !/^[a-z0-9.-]{1,100}$/.test(dominio)) return false;
  return dominio === 'uacm.edu.mx' || dominio.slice(-12) === '.uacm.edu.mx';
}

function norm_(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function sha256_(texto) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(texto), Utilities.Charset.UTF_8)
    .map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}

function ahora_() {
  return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm:ss');
}

function salida_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
