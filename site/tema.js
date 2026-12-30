// Aplica el tema guardado antes de pintar la página (evita el parpadeo).
// Va en un archivo aparte porque la política de seguridad (CSP) no permite scripts en línea.
(function () {
  var permitidos = ["corporate", "lofi", "nord", "winter", "emerald", "silk", "cmyk", "autumn", "business", "dim"];
  try {
    var tema = localStorage.getItem("bitacora.tema") || (self.BITACORA_CONFIG && self.BITACORA_CONFIG.TEMA);
    if (permitidos.indexOf(tema) >= 0) document.documentElement.setAttribute("data-theme", tema);
  } catch (e) { /* sin almacenamiento */ }
})();
