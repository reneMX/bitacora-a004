// Configuración de la Bitácora del laboratorio.
// Este archivo es público (cualquiera puede verlo en la página): NO pongas aquí claves ni PIN.
// Cada equipo se autoriza con su propio código, que se genera en la hoja de Google
// (menú Bitácora > Agregar equipo) y se escribe en el equipo (Modo vigilante > Configurar este equipo).
self.BITACORA_CONFIG = {
  // Nombre corto del laboratorio (se muestra en pantalla y se guarda en cada registro).
  LABORATORIO: "A-004",

  // URL de la aplicación web de Apps Script (termina en /exec).
  // Si se deja vacía, la bitácora funciona solo en este equipo (sin subir a Sheets).
  URL_SHEETS: "https://script.google.com/macros/s/AKfycby8Nta9FF3xlQoXss8R-aLJKA7RtLfzwOmU94BXq28Y_rGv9TcpxTf_jApnUyIehfIQ/exec",

  // Acomodo del salón, visto desde arriba con el pizarrón al frente:
  //   LADOS: bloques a la izquierda y derecha del pasillo; FILAS_POR_LADO: filas de cada bloque;
  //   EQUIPOS_POR_FILA: PCs en cada fila; ENTRADA: "derecha" o "izquierda" (esquina del frente);
  //   PROYECTOR: true lo dibuja en el pasillo de la última fila.
  // Las filas se cuentan de izquierda a derecha y de adelante hacia atrás:
  //   Fila 1 = E01–E05, Fila 2 = E06–E10, Fila 3 = E11–E15, Fila 4 = E16–E20.
  SALON: { LADOS: 2, FILAS_POR_LADO: 2, EQUIPOS_POR_FILA: 5, ENTRADA: "derecha", PROYECTOR: true },

  // Tema de daisyUI por defecto. Cada equipo puede cambiarlo en Modo vigilante > Este dispositivo.
  // Opciones: corporate, lofi, nord, winter, emerald, silk, cmyk, autumn, business, dim.
  TEMA: "corporate",

  // true: un alumno que no está en la lista oficial puede registrarse y entrar como "pendiente".
  PERMITIR_NO_LISTADOS: true,

  // true: se permite escribir la matrícula a mano. false: solo con el QR de la credencial
  // (o el vigilante la escribe desde su modo). Recomendado en false cuando no hay nadie vigilando.
  PERMITIR_MATRICULA_TECLEADA: true,

  // true: una credencial nueva solo se vincula a una matrícula desde el Modo vigilante
  // (evita que alguien vincule su credencial a la matrícula de otro alumno).
  // false: el propio alumno la vincula la primera vez (cómodo cuando no hay vigilante).
  VINCULAR_SOLO_VIGILANTE: false,

  // true: se acepta el código de barras del frente de la credencial (trae la matrícula),
  // leído con el lector USB o con la cámara, aunque PERMITIR_MATRICULA_TECLEADA sea false.
  // Ojo: es tan seguro como escribir la matrícula, porque cualquiera puede imprimir un código de barras.
  PERMITIR_CODIGO_BARRAS: true,

  // Segundos que se muestra la confirmación antes de volver a la pantalla inicial.
  SEGUNDOS_REGRESO: 6,

  // Cada cuántos minutos intenta sincronizar con Sheets cuando la app está abierta.
  MINUTOS_SINCRONIZAR: 2
};
