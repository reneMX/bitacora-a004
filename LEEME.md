# Bitácora del laboratorio A-004

Registro de entrada y salida que funciona **con y sin internet**, en **PC y celular**.
Todo se guarda primero en el dispositivo y se sube a **Google Sheets** cuando hay conexión.
No necesita servidor propio: la página vive en **Netlify** (gratis) y los datos en una hoja de Google (gratis).

## Qué hay en el paquete

| Carpeta / archivo | Para qué sirve |
|---|---|
| `site/` | La página web. Esta carpeta completa es la que se sube a Netlify. |
| `site/config.js` | Lo único que tienes que editar: URL de Sheets y acomodo del salón. No lleva claves. |
| `diseno/` | Fuente del diseño (daisyUI + Tailwind). Solo hace falta si quieres cambiar la apariencia. |
| `apps-script/Codigo.gs` | El código que se pega en Apps Script (el "servidor" gratuito de Google). |
| `plantilla_lista_oficial.csv` | Formato de la lista oficial de alumnos. |
| `SEGURIDAD.md` | Qué se blindó, cómo proteger la hoja y el resultado de las 130 pruebas de seguridad. |
| `pruebas/` | Las pruebas automáticas (para volver a correrlas si cambias algo). No se sube a Netlify. |

## Versión y publicación automática

El proyecto vive en GitHub (`reneMX/bitacora-a004`) y Netlify publica solo cada cambio que llega a la rama `main`, en uno o dos minutos. En cada publicación, Netlify ejecuta `scripts/version-publicada.sh`, que anota en `site/version.json` qué cambio de GitHub se publicó y a qué hora.

En la app, abajo a la derecha, se ve **Versión N** y la fecha y hora de publicación. Al tocarla se abren las **Novedades** con lo que cambió en cada versión (se escriben en `site/novedades.js`). Cuando un equipo se actualiza solo, avisa a qué versión cambió. Si la página está abierta todo el día, busca versión nueva cada 15 minutos y se actualiza al volver a la pantalla de inicio, sin cortar un registro.

Al publicar una versión nueva hay que subir el número en tres lugares, que una prueba revisa que coincidan: `VERSION_APP` en `site/app.js`, `VERSION` en `site/sw.js` y la primera entrada de `site/novedades.js`.

## Si ya tenías instalada una versión anterior (actualizar a la versión 7)

La versión 7 cambia la forma de autorizar a los equipos: **ya no hay clave ni PIN en `config.js`**. Cada PC o celular tiene su propio código, generado en la hoja. Pasos:

1. **Apps Script:** pega el `Codigo.gs` nuevo completo, guarda (Ctrl+S) y ejecuta **configurar** una vez (crea la hoja `Dispositivos`; no borra nada). Luego **Implementar > Gestionar implementaciones > ✏️ Editar > Versión: Nueva versión > Implementar**. La URL no cambia.
2. **Recarga la hoja de cálculo**: aparece el menú **Bitácora**. Usa **Bitácora > Agregar equipo…** una vez por cada equipo (`Puerta PC`, `Celular vigilante`…) y anota cada código: solo se muestra una vez.
3. **Netlify:** sube la carpeta `site` nueva (el `config.js` ya trae tu URL).
4. **En cada equipo:** abre la bitácora y entra a **Modo vigilante**.
   - Si pide **Configurar este equipo**, escribe el código, el nombre y un PIN nuevo (de 4 a 8 números, que no sea 1234 ni 1111).
   - Si pide el PIN de antes, entra con él y en **Este dispositivo > Código del equipo** escribe el código nuevo y guarda.
5. Hasta que un equipo tenga su código, muestra **Equipo sin código** y guarda los registros en el propio equipo; los sube en cuanto lo configuras.


---

## Paso 1. Hoja de Google y Apps Script (10 minutos)

1. En Google Drive crea una hoja de cálculo nueva, por ejemplo "Bitácora A-004". Usa una cuenta del laboratorio o la tuya.
2. Menú **Extensiones > Apps Script**. Borra lo que aparezca y pega todo el contenido de `apps-script/Codigo.gs`.
3. En **Configuración del proyecto** (ícono de engrane) revisa que la zona horaria sea **(GMT-06:00) Ciudad de México**.
4. Arriba, elige la función **configurar** y presiona **Ejecutar**. Acepta los permisos que pide Google. Se crean las hojas `Alumnos`, `Registros`, `Altas`, `Vinculos` y `Dispositivos`.
5. **Implementar > Nueva implementación > Tipo: Aplicación web**.
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario** (esto permite *llamar* al script, no abrir la hoja; ver `SEGURIDAD.md`)
6. Copia la **URL de la aplicación web** (termina en `/exec`). Si la abres en el navegador debe decir `"ok":true` y nada más: sin un código de equipo no entrega datos.
7. Recarga la hoja de cálculo. Aparece el menú **Bitácora**:
   - **Agregar equipo…**: genera el código de un equipo nuevo. Anótalo; solo se muestra una vez.
   - **Desactivar equipo…**: bloquea al instante un equipo perdido, robado o que ya no se usa.
   - **Revisar quién tiene acceso a la hoja**: lista a quien puede verla o editarla.
8. En **Compartir**, deja el acceso general en **Restringido**. La bitácora no necesita que compartas la hoja con nadie.

> Si después cambias el código (o pegas una versión nueva de `Codigo.gs`), guarda con Ctrl+S y usa **Implementar > Gestionar implementaciones > ✏️ Editar > Versión: Nueva versión > Implementar**. La URL sigue siendo la misma. Si solo guardas, la aplicación web sigue usando el código anterior.

## Paso 2. Lista oficial de alumnos

En la hoja **Alumnos** pega la lista (una fila por alumno, desde la fila 2):

| matricula | nombre | grupo | estatus |
|---|---|---|---|
| 18-003-0123 | Ana López Pérez | ISW 3A | (vacío o `validado`) |
| 20-003-0789 | Carla Ruiz Soto | ISW 1A | `baja` (no puede entrar) |

La matrícula puede llevar guiones o no: el sistema compara solo letras y números.
La pestaña debe llamarse exactamente **Alumnos** y la matrícula ir en la **columna A**. El sistema tolera que la lista se pegue desde la fila 1 (sin encabezados) o con toda la línea en una sola celda (`18-003-0123,Ana López,ISW 3A`).

Para revisar qué ve el sistema, en un equipo ya configurado entra a *Modo vigilante > Este dispositivo* y toca **Probar conexión**: dice cuántos alumnos encontró en la lista y si falta alguna hoja.
Si la lista se actualiza a mitad de semestre, solo pégala de nuevo. Los equipos la descargan solos.

## Paso 3. Editar `site/config.js`

```js
URL_SHEETS: "https://script.google.com/macros/s/XXXX/exec",   // la URL del paso 1
SALON: { LADOS: 2, FILAS_POR_LADO: 2, EQUIPOS_POR_FILA: 5 },  // acomodo del salón (20 PCs)
PERMITIR_NO_LISTADOS: true,          // alumnos fuera de la lista pueden entrar como "pendiente"
PERMITIR_MATRICULA_TECLEADA: true,   // false = solo con la credencial (código de barras o QR)
VINCULAR_SOLO_VIGILANTE: false,      // true = la primera vinculación de una credencial la hace el vigilante
PERMITIR_CODIGO_BARRAS: true,        // acepta el código de barras del frente de la credencial (trae la matrícula)
```

`config.js` es público (cualquiera puede verlo en la página), por eso **ya no lleva claves ni PIN**. La URL sola no sirve de nada sin un código de equipo.

> **Importante:** si `URL_SHEETS` se queda vacía, cada equipo trabaja aislado: lo que se registra en el celular no aparece en la PC. La app lo avisa con **"Sin conectar a Sheets"** arriba a la derecha y con un recuadro naranja en Modo vigilante.

**No hay PIN de fábrica.** Cada equipo pide su propio PIN la primera vez que se configura (ver paso 5).

## Paso 4. Publicar en Netlify

1. Entra a <https://app.netlify.com> con tu cuenta.
2. **Add new site > Deploy manually** y arrastra la carpeta **`site`** completa.
3. Netlify te da una dirección como `https://bitacora-a004.netlify.app`. Puedes cambiar el nombre en *Site configuration > Change site name*.
4. Cada vez que cambies algo, vuelve a arrastrar la carpeta en *Deploys* y sube el número de `VERSION` en `site/sw.js` (por ejemplo `bitacora-v3`) para que todos los equipos se actualicen. La app se recarga sola una vez al detectar la versión nueva.
5. Arrastra **solo la carpeta `site`** (la que tiene `index.html` adentro). Si subes la carpeta completa del paquete, Netlify muestra "Page not found" y además publica el código de Apps Script.

## Paso 5. PC de la puerta (Windows o Linux)

1. Abre la dirección de Netlify en **Chrome** o **Chromium** con internet (la primera vez debe haber red para que la app se guarde en el equipo).
2. En la hoja: **Bitácora > Agregar equipo…** con el nombre `Puerta PC`. Anota el código.
3. En la PC: **Modo vigilante > Configurar este equipo**. Escribe el código, el nombre (`Puerta PC`) y un PIN (de 4 a 8 números). La app comprueba el código con Sheets, así que la primera vez necesita internet.
4. En *Este dispositivo > Mantener abierto el modo vigilante* deja **5 minutos**, porque ese equipo lo usan los alumnos.
5. Instálala: ícono **Instalar** en la barra de direcciones. Así abre aunque no haya internet.
6. Para que nadie la cierre, usa modo kiosko. Crea un acceso directo con:
   - Windows: `"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk https://bitacora-a004.netlify.app`
   - Linux: `chromium --kiosk https://bitacora-a004.netlify.app` (o `google-chrome --kiosk ...`)
   - Para salir del modo kiosko: `Alt + F4`.
7. Opcional: lector USB de código de barras/QR. Solo se conecta; escribe en el campo de la pantalla como si fuera un teclado. Lee el código de barras del frente de la credencial (trae la matrícula) y también el QR. Que sea un lector **2D** (los de solo código de barras, "1D", no leen el QR).
8. En esa PC **no inicies sesión de Google en Chrome** y bloquea las herramientas de desarrollador con la política de Chrome que viene en `SEGURIDAD.md`.

## Paso 6. Celular (vigilante o alumnos)

1. Abre la dirección en **Chrome** (Android) o **Safari** (iPhone) con internet.
2. Android: menú ⋮ > **Instalar app** / **Agregar a pantalla principal**. iPhone: botón Compartir > **Agregar a inicio**.
3. En la hoja: **Bitácora > Agregar equipo…** con el nombre `Celular vigilante`. En el celular: **Modo vigilante > Configurar este equipo** con ese código, el nombre y un PIN.
4. En *Este dispositivo > Mantener abierto el modo vigilante* elige **8 horas** si el celular es del vigilante. Así no pide el PIN a cada rato.
5. Permite la cámara cuando la pida: con **Usar cámara** se lee el código de barras del frente de la credencial o el QR.
6. Sincronización en el celular: en Android (Chrome) los registros hechos sin internet se suben solos cuando vuelve la red, **aunque la app esté cerrada**. En iPhone se suben en cuanto se vuelve a abrir la app.

---

## Uso diario

**Alumno**
1. Pasa la credencial por el lector, usa la cámara o escribe la matrícula.
2. La primera vez que usa su credencial, escribe su matrícula para vincularla. Después ya no.
3. Si no está en la lista, llena su registro (queda como *pendiente de validar*).
4. Elige su PC (las ocupadas aparecen en gris) y toca **Registrar entrada**. Al salir, pasa la credencial otra vez y toca **Registrar salida**.

**Vigilante (Modo vigilante, con PIN)**
- **Dentro ahora**: quién está, en qué PC y desde qué hora, de todos los equipos.
- **Registrar a mano**: para quien no trae credencial.
- **Registrar salida** junto a cada nombre.
- **Cerrar el día** al cerrar el laboratorio: marca *salida no registrada* a quien siga dentro.
- **Exportar registros (CSV)**: respaldo del equipo (útil si no hubo internet en días).
- **Importar lista oficial (CSV)**: para cargar la lista en un equipo que todavía no ha tenido internet.

**Responsable del laboratorio (en la hoja de Google)**
- `Registros`: toda la bitácora. Se puede filtrar por fecha, matrícula o PC.
- `Altas`: alumnos que se registraron solos. Si son válidos, cópialos a `Alumnos` y escribe "sí" en *revisado*.
- Para dar de baja a alguien: escribe `baja` en la columna *estatus* de `Alumnos`.
- `Vinculos`: qué credencial (huella) corresponde a qué matrícula. Si un alumno vinculó mal su credencial o le reponen la credencial, borra su fila y la vuelve a vincular.
- `Dispositivos`: los equipos autorizados. Para quitarle el acceso a uno usa **Bitácora > Desactivar equipo…** (o escribe `no` en *activo*).

## Si algo no se sincroniza

1. Mira el indicador de arriba a la derecha:
   - **Sin conectar a Sheets**: ese equipo no tiene la URL. Ponla en config.js o en *Este dispositivo*.
   - **Equipo sin código**: falta configurarlo (Modo vigilante > Configurar este equipo).
   - **Equipo no autorizado**: su código fue desactivado o no existe. Genera otro con *Bitácora > Agregar equipo…* y escríbelo en *Este dispositivo > Código del equipo*.
   - **Sin conexión · N por subir**: no hay internet o Sheets no responde. Los registros están a salvo en el equipo.
   - **Al día**: todo subió.
2. En Modo vigilante, el recuadro naranja dice el último error. Los más comunes:
   - *equipo no autorizado*: el código de ese equipo no es válido o está desactivado.
   - *demasiadas peticiones*: espera un minuto; es el límite de seguridad del servidor.
   - *Sheets no devolvió datos*: la implementación de Apps Script no está como **Cualquier usuario**, o la URL no termina en `/exec`.
3. Usa **Probar conexión** en *Este dispositivo*: dice exactamente qué falla.

## Recargar la página

La app recuerda dónde estabas: si recargas en Modo vigilante, sigues ahí sin volver a poner el PIN (mientras dure la sesión configurada en ese equipo). El botón **Salir** cierra la sesión de inmediato.

## Cómo funciona sin internet

- La página queda guardada en el dispositivo (service worker), así que abre sin red.
- Cada registro se guarda en el dispositivo (IndexedDB) con un identificador único.
- El indicador de arriba a la derecha muestra el estado: **Al día**, **N por subir** o **Sin conexión · N por subir**. Al tocarlo se intenta sincronizar.
- Al volver la red, sube lo pendiente y descarga la lista, los vínculos y quién está dentro. Si un envío se corta a la mitad, se reenvía sin duplicar filas.

## Límites que conviene conocer

- **Seguridad:** el detalle de qué se blindó, qué riesgos quedan y cómo proteger la hoja está en `SEGURIDAD.md`.
- **Matrícula tecleada sin vigilante**: alguien podría escribir la matrícula de otro. Cuando la mayoría tenga su credencial vinculada, pon `PERMITIR_MATRICULA_TECLEADA: false`.
- **Vinculación sin vigilante**: un alumno podría vincular su credencial a la matrícula de otro que aún no la tenga. Si te preocupa, pon `VINCULAR_SOLO_VIGILANTE: true`.
- **Código de barras del frente**: trae la matrícula, así que el alumno entra directo, sin vincular nada. Es lo más cómodo, pero es tan seguro como escribir la matrícula: cualquiera puede imprimir un código de barras con la matrícula de otro. El QR es más difícil de falsificar. Si solo quieres el QR, pon `PERMITIR_CODIGO_BARRAS: false`.
- **QR de la credencial**: el sistema no descifra el QR de la UACM; guarda solo una huella (SHA-256) del código para reconocerlo. Si a un alumno le reponen la credencial, solo la vincula otra vez. Prueba el primer día que la misma credencial se reconozca dos veces seguidas.
- Si alguien borra los datos del navegador **antes** de que se sincronice, esos registros se pierden. Por eso: sincroniza seguido y exporta CSV si hubo días sin red.
- Datos personales: coloca en la puerta el aviso de privacidad y conserva la bitácora solo el tiempo necesario (por ejemplo, un semestre).

## Diseño (daisyUI)

La interfaz usa **daisyUI 5** sobre **Tailwind CSS 4**, compilados a un solo archivo local: `site/css/app.css`.
La fuente **Atkinson Hyperlegible Next** (`site/fonts/`, hecha por el Braille Institute para leerse bien de lejos) y los íconos **Lucide** (dentro de `index.html`) también están en la carpeta.
No se carga nada de internet (ningún CDN), así que con o sin conexión se ve exactamente igual.

**Apariencia:** vienen 10 temas de daisyUI. Cada equipo elige el suyo en *Modo vigilante > Este dispositivo > Apariencia*. El tema por defecto se cambia en `config.js` (`TEMA`): `corporate`, `lofi`, `nord`, `winter`, `emerald`, `silk`, `cmyk`, `autumn`, `business` o `dim`.

**Mapa del salón:** la pantalla de inicio muestra las PCs libres y ocupadas, y el alumno elige su lugar en el mismo mapa. Está dibujado como el A-004 visto desde arriba: el pizarrón al frente, la entrada con la silla del vigilante en la esquina derecha, dos bloques de mesas separados por el pasillo y el proyector en el pasillo de atrás. El acomodo se define en `config.js` con `SALON`:

- `LADOS`: bloques de mesas a la izquierda y a la derecha del pasillo (2).
- `FILAS_POR_LADO`: filas de cada bloque, de adelante hacia atrás (2).
- `EQUIPOS_POR_FILA`: PCs en cada fila (5).
- `ENTRADA`: esquina del frente donde está la puerta (`"derecha"` o `"izquierda"`).
- `PROYECTOR`: `true` lo dibuja en el pasillo de la última fila.

Las filas se cuentan de izquierda a derecha y de adelante hacia atrás: Fila 1 (E01–E05) y Fila 2 (E06–E10) al frente, Fila 3 (E11–E15) y Fila 4 (E16–E20) atrás. Dentro de cada fila, la PC más a la izquierda es la primera.

Si quieres cambiar el diseño:

1. Edita `diseno/index.fuente.html` (no `site/index.html`, que se genera) y, si hace falta, `diseno/app.css`.
2. Necesitas Node.js. En la carpeta `diseno` ejecuta una vez `npm install` y después `npm run construir`.
3. Se regeneran `site/index.html`, `site/css/app.css` y la fuente. Sube la carpeta `site` a Netlify y aumenta `VERSION` en `site/sw.js`.

Licencias: daisyUI y Tailwind CSS (MIT), Atkinson Hyperlegible Next (SIL Open Font License), Lucide (ISC), jsQR (Apache 2.0), ZXing para JavaScript (Apache 2.0).

## Siguiente fase

Cuando estén configuradas las PCs, **LabLock** usará la misma hoja (`Alumnos`, `Vinculos` y `Registros`) para registrar el inicio de sesión en cada equipo. No se pierde nada de lo que se capture con esta bitácora.
