// Novedades que la app muestra al tocar la versión (pie de página).
// La primera entrada es la versión actual: debe coincidir con VERSION_APP (app.js) y VERSION (sw.js).
self.BITACORA_NOVEDADES = [
  {
    version: "11",
    fecha: "2026-12-30",
    cambios: [
      "La versión y la fecha de publicación se ven abajo a la derecha; al tocarlas aparecen estas novedades.",
      "Cuando la app se actualiza sola, avisa a qué versión cambió.",
      "Si hay una versión nueva con la página abierta, se actualiza al volver a la pantalla de inicio, sin interrumpir un registro."
    ]
  },
  {
    version: "10",
    fecha: "2026-12-30",
    cambios: [
      "El mapa del salón se acomoda al tamaño de la pantalla: en laptops ya no se enciman los números de las PCs.",
      "La pantalla de inicio reparte mitad registro, mitad mapa."
    ]
  },
  {
    version: "9",
    fecha: "2026-12-30",
    cambios: [
      "Lee el código de barras del frente de la credencial (trae la matrícula), además del QR.",
      "Funciona con lector USB, con la cámara del celular y con la cámara de una PC, también sin internet."
    ]
  },
  {
    version: "8",
    fecha: "2026-12-28",
    cambios: [
      "Mapa del salón como el A-004: pizarrón, entrada con el vigilante, filas 1 a 4 y proyector."
    ]
  },
  {
    version: "7",
    fecha: "2026-11-30",
    cambios: [
      "Cada equipo tiene su propio código para conectarse a Google Sheets; ya no hay claves en la página.",
      "Todos los campos se validan y el PIN del vigilante se guarda protegido."
    ]
  }
];
