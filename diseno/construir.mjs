// Construye la interfaz sin depender de internet:
//  1. Inserta los íconos (Lucide) dentro de index.html.
//  2. Copia la fuente Atkinson Hyperlegible Next a site/fonts.
//  3. Compila Tailwind + daisyUI a site/css/app.css (solo las clases que se usan).
// Uso: npm run construir
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const site = join(aqui, "..", "site");

// 1. Íconos: {{icono nombre clases}} -> <svg ...>
const plantilla = readFileSync(join(aqui, "index.fuente.html"), "utf8");
const html = plantilla.replace(/\{\{icono ([a-z0-9-]+)(?: ([^}]+))?\}\}/g, (_, nombre, clases = "size-5") => {
  const svg = readFileSync(join(aqui, "node_modules/lucide-static/icons", nombre + ".svg"), "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/class="[^"]*"/, `class="${clases} shrink-0" aria-hidden="true"`)
    .replace(/ width="24" height="24"/, "")
    .trim();
  return svg;
});
writeFileSync(join(site, "index.html"), html);
console.log("index.html generado");

// 2. Fuente
mkdirSync(join(site, "fonts"), { recursive: true });
copyFileSync(
  join(aqui, "node_modules/@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2"),
  join(site, "fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2")
);
console.log("fuente copiada");

// 3. CSS
mkdirSync(join(site, "css"), { recursive: true });
execSync(`npx @tailwindcss/cli -i "${join(aqui, "app.css")}" -o "${join(site, "css/app.css")}" --minify`, { stdio: "inherit", cwd: aqui });
console.log("css/app.css compilado");
