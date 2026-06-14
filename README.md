# 🔊 Lector PDF en voz alta (PWA)

PWA minimalista de una sola página para **leer PDFs en voz alta** (Text-to-Speech).
Next.js (App Router) + Tailwind CSS. Extracción de texto 100% en el cliente con
`pdfjs-dist` y voz con `window.speechSynthesis`. Instalable y funciona offline.

## Características

- 📄 Subir PDF con botón central y **arrastrar y soltar**.
- ⏯️ Controles flotantes: reproducir, pausa, detener, **página anterior/siguiente**.
- 🏃 Selector de **velocidad** (0.5× · 1× · 1.5× · 2×).
- 📊 Progreso de lectura (página actual / total) y barra de avance.
- 🌐 **Traducir → Español**: detecta el idioma (inglés, alemán, chino, etc.) y lee el PDF en español.
- 🎧 **Media Session API**: controles en la pantalla de bloqueo y audífonos Bluetooth.
- 📱 PWA instalable (`manifest`) + **Service Worker** (offline).

## Ejecutar en local

```bash
npm install
npm run icons   # genera los iconos 192/512 (ya incluidos; re-genéralos si quieres)
npm run dev     # http://localhost:3000
```

> El Service Worker solo se registra en **producción** (`npm run build && npm start`)
> para no interferir con el hot-reload en desarrollo.

## Desplegar en Vercel

1. Sube el repo a GitHub.
2. En [vercel.com/new](https://vercel.com/new) importa el repositorio.
3. Framework: **Next.js** (autodetectado) → **Deploy**. Listo.

## Estructura

```
app/
  layout.tsx        Metadatos, viewport, registro del SW
  page.tsx          Página única
  manifest.ts       → /manifest.webmanifest
  globals.css       Tailwind
components/
  PdfReader.tsx          UI + lógica (PDF + TTS + Media Session)
  ServiceWorkerRegister.tsx
public/
  sw.js             Service Worker (offline)
  icon-192.png / icon-512.png
scripts/
  gen-icons.mjs     Generador de iconos PNG (sin dependencias)
```

## ⚠️ Sobre la lectura con la pantalla bloqueada

Se implementa lo pedido para segundo plano: `mediaSession` con todos sus handlers,
un `<audio>` silencioso en bucle para sostener la sesión multimedia, Wake Lock y
pausa/reanudación automática al ocultar la app.

**Limitación real del navegador:** `window.speechSynthesis` **no es audio real**, sino
el motor de voz del sistema. En **Android/Chrome** suele continuar (sobre todo con la
pantalla encendida por el Wake Lock). En **iOS/Safari**, el sistema casi siempre
**suspende la voz al bloquear** la pantalla; los controles aparecen, pero el sonido
puede cortarse. La única forma de garantizar audio con pantalla 100% bloqueada (como
Spotify) es generar **audio real** con un servicio TTS en la nube y reproducirlo con un
elemento `<audio>` — eso requiere backend/coste y conexión.

## 🌐 Traducción (opcional)

El botón **“Traducir → Español”** traduce el texto del PDF y lo lee en español
(con la misma voz LatAm, pausas y velocidades). Detecta el idioma de origen
automáticamente (inglés, alemán, chino, francés…). Se traduce por **lotes de
páginas** vía la API route `app/api/translate` (función serverless en Vercel).

- **Por defecto** usa un servicio gratuito sin clave (necesita conexión; al ser
  no-oficial puede limitar peticiones en documentos muy grandes).
- **Para calidad/volumen profesional**, configura una clave de **DeepL**: añade
  la variable de entorno `DEEPL_API_KEY` (en Vercel → Project → Settings →
  Environment Variables). Si está presente, la app la usa automáticamente.
  - Clave gratuita de DeepL (plan Free) termina en `:fx` y la app apunta sola a
    `api-free.deepl.com`.

> La traducción requiere internet; la lectura del PDF **en su idioma original**
> sigue funcionando offline.

## Notas técnicas

- `pdfjs-dist` se importa de forma dinámica solo en el cliente; el worker se empaqueta
  con `new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)` (funciona offline).
- Solo extrae **texto**: los PDFs escaneados (imágenes) necesitarían OCR.
