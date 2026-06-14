/* Copia el worker de pdfjs-dist a /public para servirlo como archivo
   estático (evita que el bundler intente parsear el worker minificado
   y permite que funcione offline). Se ejecuta en predev/prebuild. */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let pkgDir;
try {
  pkgDir = dirname(require.resolve("pdfjs-dist/package.json"));
} catch {
  pkgDir = join(process.cwd(), "node_modules", "pdfjs-dist");
}

const src = ["build/pdf.worker.min.mjs", "build/pdf.worker.mjs"]
  .map((p) => join(pkgDir, p))
  .find(existsSync);

if (!src) {
  console.error("✗ No se encontró el worker de pdfjs-dist. ¿Instalaste las dependencias?");
  process.exit(1);
}

mkdirSync("public", { recursive: true });
copyFileSync(src, "public/pdf.worker.min.mjs");
console.log("✓ Worker de pdfjs copiado a public/pdf.worker.min.mjs");
