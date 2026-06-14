"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import PdfView from "./PdfView";

/* ============================================================
   Tipos y constantes
   ============================================================ */
type Status = "idle" | "parsing" | "ready" | "playing" | "paused";
type Chunk = { page: number; text: string };

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5] as const;

/* ============================================================
   Utilidades
   ============================================================ */

/**
 * WAV silencioso (muestras a volumen ínfimo, inaudible) como data URL.
 * Se reproduce en bucle para "sostener" la sesión multimedia del SO y
 * mantener los controles de pantalla de bloqueo / Bluetooth.
 */
function silentWavDataUrl(seconds = 2): string {
  const sr = 8000;
  const n = sr * seconds;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  dv.setUint32(4, 36 + n * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  w(36, "data");
  dv.setUint32(40, n * 2, true);
  // muestras tenues (≈ -63 dB): un audio totalmente mudo NO agarra la sesión multimedia en Chrome
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, i % 2 ? 24 : -24, true);
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return "data:audio/wav;base64," + btoa(bin);
}

/** Elige la mejor voz en español, PRIORIZANDO acento latinoamericano
   (es-MX, es-419, es-US, es-AR…) sobre es-ES, y la mayor calidad disponible. */
function pickBestSpanishVoice(vs: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const es = vs.filter((v) => /^es/i.test(v.lang));
  if (!es.length) return vs[0] || null;
  const score = (v: SpeechSynthesisVoice) => {
    const n = v.name.toLowerCase();
    const lang = v.lang.toLowerCase();
    let s = 0;
    // región: latinoamericana primero
    if (lang === "es-419") s += 35;
    else if (
      /^es-(mx|us|co|ar|cl|pe|ve|gt|cr|do|ec|bo|py|uy|sv|hn|ni|pa|pr|la)/.test(lang)
    )
      s += 30;
    else if (/^es-es/.test(lang)) s += 4; // España: válida, menor prioridad
    else s += 15; // es genérico
    // pistas de acento LatAm en el nombre de la voz
    if (/latin|am[eé]rica|m[eé]xico|mexican|estados unidos|sabina|paulina|jorge/.test(n))
      s += 12;
    // calidad
    if (/natural|neural|premium|enhanced|wavenet/.test(n)) s += 50;
    if (/google|microsoft/.test(n)) s += 20;
    if (v.localService === false) s += 10; // online suele sonar mejor
    if (/compact|espeak|eloquence/.test(n)) s -= 40;
    return s;
  };
  return es.slice().sort((a, b) => score(b) - score(a))[0];
}

/** Evita que la voz DELETREE títulos en MAYÚSCULAS: convierte palabras de 4+
   letras todas en mayúscula a Capitalizada (las siglas de 2–3 letras se respetan). */
function humanizeCase(s: string): string {
  return s.replace(/[A-ZÁÉÍÓÚÜÑ]{4,}/g, (w) => w.charAt(0) + w.slice(1).toLowerCase());
}

/** Pausa (ms) antes del siguiente fragmento. Se expande en velocidades lentas
   (más tiempo para asimilar) y es mayor en fin de frase y cambio de página. */
function pauseFor(chunks: { page: number; text: string }[], nextIdx: number, rate: number): number {
  const prev = chunks[nextIdx - 1];
  const next = chunks[nextIdx];
  if (!prev || !next) return 0;
  const slow = 1 / Math.max(rate, 0.1); // 0.5x → 2, 1.5x → 0.67
  let base = 90; // dentro de una frase (fragmento largo partido)
  if (/[.!?…]["»)]?$/.test(prev.text)) base = 320; // fin de frase
  if (prev.page !== next.page) base = 650; // cambio de página / párrafo
  return Math.round(base * slow);
}

/** Parte el texto de cada página en frases cortas (evita el corte de ~15 s de la voz). */
function buildChunks(pages: string[]): Chunk[] {
  const chunks: Chunk[] = [];
  pages.forEach((raw, p) => {
    const clean = humanizeCase(raw.replace(/\s+/g, " ").trim());
    if (!clean) return;
    const sentences = clean.match(/[^.!?…]+[.!?…]+|\S[^.!?…]*$/g) || [clean];
    sentences.forEach((s) => {
      let t = s.trim();
      while (t.length > 220) {
        const cut = t.lastIndexOf(" ", 220);
        const at = cut > 40 ? cut : 220;
        chunks.push({ page: p, text: t.slice(0, at).trim() });
        t = t.slice(at).trim();
      }
      if (t) chunks.push({ page: p, text: t });
    });
  });
  return chunks;
}

/* ============================================================
   Componente
   ============================================================ */
export default function PdfReader() {
  const [status, setStatus] = useState<Status>("idle");
  const [fileName, setFileName] = useState("");
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(0);
  const [rate, setRate] = useState(1);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [showPdf, setShowPdf] = useState(true);
  const [translate, setTranslate] = useState(false);
  const [translating, setTranslating] = useState(false);

  // refs de la lectura (evitan closures obsoletas en el bucle de voz)
  const chunksRef = useRef<Chunk[]>([]);
  const idxRef = useRef(0);
  const rateRef = useRef(1);
  const activeRef = useRef(false);
  const pausedRef = useRef(false);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const silentRef = useRef<HTMLAudioElement | null>(null);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const kaRef = useRef<number | null>(null);
  const gapRef = useRef<number | null>(null);
  const speakRef = useRef<() => void>(() => {});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const pagesRef = useRef<string[]>([]); // texto original por página
  const translatedRef = useRef<string[] | null>(null); // caché de la traducción

  // visor del PDF (render de páginas)
  const pdfDocRef = useRef<any>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<any>(null);
  const renderedPageRef = useRef(0);

  /* ---------- voces ---------- */
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => {
      voiceRef.current = pickBestSpanishVoice(window.speechSynthesis.getVoices());
    };
    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  /* ---------- audio silencioso de soporte ---------- */
  useEffect(() => {
    const a = new Audio(silentWavDataUrl(2));
    a.loop = true;
    silentRef.current = a;
    return () => {
      a.pause();
      silentRef.current = null;
    };
  }, []);

  /* ---------- Wake Lock (pantalla encendida mientras lee) ---------- */
  const wakeOn = useCallback(async () => {
    try {
      if ("wakeLock" in navigator) {
        wakeRef.current = await (navigator as Navigator & {
          wakeLock: { request: (t: "screen") => Promise<WakeLockSentinel> };
        }).wakeLock.request("screen");
      }
    } catch {
      /* ignore */
    }
  }, []);
  const wakeOff = useCallback(() => {
    try {
      wakeRef.current?.release();
      wakeRef.current = null;
    } catch {
      /* ignore */
    }
  }, []);

  /* ---------- keepalive: reanuda la voz si el navegador la duerme ---------- */
  const keepAliveStop = useCallback(() => {
    if (kaRef.current) {
      clearInterval(kaRef.current);
      kaRef.current = null;
    }
  }, []);
  const keepAliveStart = useCallback(() => {
    keepAliveStop();
    kaRef.current = window.setInterval(() => {
      if (activeRef.current && !pausedRef.current && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }, 3000);
  }, [keepAliveStop]);

  /* ---------- núcleo de reproducción ---------- */
  const speakCurrent = useCallback(() => {
    if (!activeRef.current) return;
    const chunks = chunksRef.current;
    if (idxRef.current >= chunks.length) {
      finish();
      return;
    }
    const cur = chunks[idxRef.current];
    setCurrentPage(cur.page + 1);
    setProgress(Math.round((idxRef.current / chunks.length) * 100));
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";

    const u = new SpeechSynthesisUtterance(cur.text);
    if (voiceRef.current) {
      u.voice = voiceRef.current;
      u.lang = voiceRef.current.lang;
    }
    // entonación: si parece un TÍTULO (1ª línea corta de la página), tono un poco
    // más alto y asertivo. Pitch ~1 en el resto para conservar el timbre humano
    // (y, clave: bajar la velocidad NO baja el pitch en speechSynthesis → sin efecto grave).
    const isFirstOfPage =
      idxRef.current === 0 || chunks[idxRef.current - 1].page !== cur.page;
    const looksHeading =
      isFirstOfPage && cur.text.length <= 70 && !/[.!?…:]$/.test(cur.text);
    u.pitch = looksHeading ? 1.06 : 1;
    u.rate = rateRef.current * (looksHeading ? 0.97 : 1);
    // pausas naturales: esperamos un poco antes del siguiente fragmento (se expande en lento)
    u.onend = () => {
      if (!activeRef.current || pausedRef.current || document.hidden) return;
      idxRef.current += 1;
      const gap = pauseFor(chunksRef.current, idxRef.current, rateRef.current);
      if (gap > 0) {
        gapRef.current = window.setTimeout(() => {
          if (activeRef.current && !pausedRef.current && !document.hidden) speakCurrent();
        }, gap);
      } else {
        speakCurrent();
      }
    };
    u.onerror = () => {
      if (activeRef.current && !pausedRef.current && !document.hidden) {
        idxRef.current += 1;
        speakCurrent();
      }
    };
    window.speechSynthesis.speak(u);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  speakRef.current = speakCurrent;

  const setupMediaSession = useCallback(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: fileName || "Documento PDF",
        artist: "Lector PDF",
        album: "Lectura en voz alta",
        artwork: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      });
    } catch {
      /* ignore */
    }
    ms.setActionHandler("play", () => resume());
    ms.setActionHandler("pause", () => pause());
    try {
      ms.setActionHandler("stop", () => stop());
    } catch {
      /* algunos navegadores no soportan "stop" */
    }
    ms.setActionHandler("previoustrack", () => jumpPage(-1));
    ms.setActionHandler("nexttrack", () => jumpPage(1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName]);

  const startPlaying = useCallback(() => {
    if (!chunksRef.current.length) return;
    activeRef.current = true;
    pausedRef.current = false;
    setStatus("playing");
    silentRef.current?.play().catch(() => {});
    setupMediaSession();
    wakeOn();
    keepAliveStart();
    speakCurrent();
  }, [keepAliveStart, setupMediaSession, speakCurrent, wakeOn]);

  const play = useCallback(() => {
    if (pausedRef.current) {
      resume();
      return;
    }
    if (!chunksRef.current.length) return;
    if (idxRef.current >= chunksRef.current.length) idxRef.current = 0;
    window.speechSynthesis.cancel();
    startPlaying();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startPlaying]);

  const pause = useCallback(() => {
    if (!activeRef.current) return;
    if (gapRef.current) {
      clearTimeout(gapRef.current);
      gapRef.current = null;
    }
    pausedRef.current = true;
    window.speechSynthesis.pause();
    silentRef.current?.pause();
    setStatus("paused");
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
  }, []);

  const resume = useCallback(() => {
    if (!activeRef.current) return;
    pausedRef.current = false;
    silentRef.current?.play().catch(() => {});
    setStatus("playing");
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.resume();
    } else {
      speakRef.current(); // se pausó durante una micro-pausa entre frases
    }
  }, []);

  const stop = useCallback(() => {
    activeRef.current = false;
    pausedRef.current = false;
    if (gapRef.current) {
      clearTimeout(gapRef.current);
      gapRef.current = null;
    }
    keepAliveStop();
    wakeOff();
    window.speechSynthesis.cancel();
    silentRef.current?.pause();
    idxRef.current = 0;
    setProgress(0);
    setCurrentPage(chunksRef.current.length ? 1 : 0);
    setStatus(chunksRef.current.length ? "ready" : "idle");
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
  }, [keepAliveStop, wakeOff]);

  function finish() {
    activeRef.current = false;
    keepAliveStop();
    wakeOff();
    silentRef.current?.pause();
    idxRef.current = 0;
    setProgress(100);
    setStatus("ready");
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none";
  }

  const changeRate = useCallback((r: number) => {
    rateRef.current = r;
    setRate(r);
    if (gapRef.current) {
      clearTimeout(gapRef.current);
      gapRef.current = null;
    }
    if (activeRef.current && !pausedRef.current) {
      window.speechSynthesis.cancel();
      speakRef.current(); // re-dice el fragmento actual a la nueva velocidad
    }
  }, []);

  function jumpPage(delta: number) {
    const chunks = chunksRef.current;
    if (!chunks.length) return;
    const curPage = chunks[Math.min(idxRef.current, chunks.length - 1)].page;
    goToPage(curPage + delta, false);
  }

  // Ir a una página concreta (0-based). Si autoplay, empieza a leer desde ahí.
  function goToPage(page0: number, autoplay: boolean) {
    const chunks = chunksRef.current;
    if (!chunks.length) return;
    if (gapRef.current) {
      clearTimeout(gapRef.current);
      gapRef.current = null;
    }
    const target = Math.max(0, Math.min(totalPages - 1, page0));
    let i = chunks.findIndex((c) => c.page === target);
    if (i < 0) i = 0;
    idxRef.current = i;
    setCurrentPage(target + 1);
    if (activeRef.current) {
      pausedRef.current = false;
      window.speechSynthesis.cancel();
      setStatus("playing");
      speakRef.current();
    } else if (autoplay) {
      play();
    }
  }

  /* ---------- pausa/reanuda al ocultar la página (bloqueo / cambio de app) ---------- */
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        if (activeRef.current && !pausedRef.current) {
          if (gapRef.current) {
            clearTimeout(gapRef.current);
            gapRef.current = null;
          }
          pausedRef.current = true;
          try {
            window.speechSynthesis.pause();
          } catch {
            /* ignore */
          }
          silentRef.current?.pause();
          setStatus("paused");
          if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
        }
      } else if (activeRef.current && pausedRef.current) {
        pausedRef.current = false;
        try {
          window.speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
        silentRef.current?.play().catch(() => {});
        wakeOn();
        setStatus("playing");
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
        speakRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [wakeOn]);

  /* limpieza al desmontar */
  useEffect(() => {
    return () => {
      activeRef.current = false;
      keepAliveStop();
      wakeOff();
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    };
  }, [keepAliveStop, wakeOff]);

  /* ---------- carga y extracción del PDF ---------- */
  const handleFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      const isPdf =
        file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (!isPdf) {
        setError("Selecciona un archivo PDF.");
        return;
      }
      stop();
      try {
        docRef.current?.destroy();
      } catch {
        /* ignore */
      }
      docRef.current = null;
      setDoc(null);
      setError("");
      setFileName(file.name);
      setTotalPages(0);
      setCurrentPage(0);
      setProgress(0);
      setStatus("parsing");
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        const pdfjs = await import("pdfjs-dist");
        // worker servido como archivo estático desde /public (lo copia
        // scripts/copy-pdf-worker.mjs en predev/prebuild). El SW lo cachea → offline.
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const doc = await pdfjs.getDocument({ data }).promise;
        const pages: string[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const content = await page.getTextContent();
          const text = content.items
            .map((it) => ("str" in it ? (it as { str: string }).str : ""))
            .join(" ");
          pages.push(text);
          setProgress(Math.round((i / doc.numPages) * 100));
        }

        const chunks = buildChunks(pages);
        if (!chunks.length) {
          setError(
            "No se encontró texto. ¿Es un PDF escaneado (imagen)? Esos necesitan OCR."
          );
          setStatus("idle");
          return;
        }
        chunksRef.current = chunks;
        idxRef.current = 0;
        pagesRef.current = pages; // original, para traducir bajo demanda
        translatedRef.current = null;
        setTranslate(false);
        docRef.current = doc;
        setDoc(doc);
        setTotalPages(doc.numPages);
        setCurrentPage(1);
        setProgress(0);
        setStatus("ready");
      } catch (e) {
        console.error(e);
        setError("No se pudo leer el PDF. Prueba con otro archivo.");
        setStatus("idle");
      }
    },
    [stop]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      handleFile(e.dataTransfer.files?.[0]);
    },
    [handleFile]
  );

  /* ---------- traducción al español (auto-detección de idioma) ---------- */
  const toggleTranslate = useCallback(async () => {
    if (!pagesRef.current.length) return;

    // volver al texto original
    if (translate) {
      stop();
      chunksRef.current = buildChunks(pagesRef.current);
      idxRef.current = 0;
      setCurrentPage(1);
      setProgress(0);
      setTranslate(false);
      return;
    }

    // activar traducción
    if (!translatedRef.current && typeof navigator !== "undefined" && !navigator.onLine) {
      setError("La traducción necesita conexión a internet.");
      return;
    }
    stop();
    setError("");

    if (!translatedRef.current) {
      setTranslating(true);
      setProgress(0);
      try {
        const pages = pagesRef.current;
        const out: string[] = [];
        const BATCH = 3; // lotes pequeños → cada petición serverless es corta
        for (let i = 0; i < pages.length; i += BATCH) {
          const slice = pages.slice(i, i + BATCH);
          const res = await fetch("/api/translate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ texts: slice, target: "es" }),
          });
          if (!res.ok) throw new Error("HTTP " + res.status);
          const data = (await res.json()) as { translations: string[] };
          out.push(...data.translations);
          setProgress(Math.round((out.length / pages.length) * 100));
        }
        translatedRef.current = out;
      } catch (e) {
        console.error(e);
        setError("No se pudo traducir (servicio no disponible o sin conexión).");
        setTranslating(false);
        setProgress(0);
        return;
      }
      setTranslating(false);
    }

    chunksRef.current = buildChunks(translatedRef.current);
    idxRef.current = 0;
    setCurrentPage(1);
    setProgress(0);
    setTranslate(true);
  }, [translate, stop]);

  /* ============================================================
     UI
     ============================================================ */
  const hasDoc = status === "ready" || status === "playing" || status === "paused";
  const isPlaying = status === "playing";

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-5 pb-40 pt-[calc(env(safe-area-inset-top)+2rem)]">
      <header className="mb-8 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">🔊 Lector PDF</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Sube un PDF y escúchalo en voz alta.
        </p>
      </header>

      {/* Zona de carga */}
      {!hasDoc && (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          disabled={status === "parsing"}
          className={`flex aspect-square w-full flex-col items-center justify-center gap-4 rounded-3xl border-2 border-dashed transition-colors ${
            dragOver
              ? "border-accent bg-accent/10"
              : "border-neutral-700 bg-neutral-900/60 hover:border-neutral-500"
          } disabled:opacity-60`}
        >
          {status === "parsing" ? (
            <>
              <div className="h-12 w-12 animate-spin rounded-full border-4 border-neutral-700 border-t-accent" />
              <span className="text-sm text-neutral-300">
                Extrayendo texto… {progress}%
              </span>
            </>
          ) : (
            <>
              <span className="text-6xl">📄</span>
              <span className="text-lg font-medium">Subir PDF</span>
              <span className="text-xs text-neutral-500">o arrastra el archivo aquí</span>
            </>
          )}
        </button>
      )}

      {error && (
        <p className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-center text-sm text-red-300">
          {error}
        </p>
      )}

      {/* Documento cargado */}
      {hasDoc && (
        <section className="flex flex-1 flex-col">
          <div className="rounded-3xl border border-neutral-800 bg-neutral-900/60 p-6 text-center">
            <span className="text-5xl">📕</span>
            <p className="mt-3 truncate text-sm font-medium" title={fileName}>
              {fileName}
            </p>
            <p className="mt-6 text-4xl font-semibold tabular-nums">
              {currentPage}
              <span className="text-xl text-neutral-500"> / {totalPages}</span>
            </p>
            <p className="text-xs uppercase tracking-wide text-neutral-500">página</p>

            <div className="mt-5 h-2 w-full overflow-hidden rounded-full bg-neutral-800">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              {status === "playing"
                ? "Leyendo…"
                : status === "paused"
                ? "En pausa"
                : "Listo para reproducir"}
            </p>
          </div>

          <button
            type="button"
            onClick={toggleTranslate}
            disabled={translating}
            className={`mt-5 w-full rounded-2xl px-4 py-3 text-sm font-semibold transition-colors disabled:opacity-70 ${
              translate
                ? "bg-accent text-white"
                : "border border-neutral-700 bg-neutral-900 hover:border-neutral-500"
            }`}
          >
            {translating
              ? `🌐 Traduciendo… ${progress}%`
              : translate
              ? "🌐 Español (traducido) · toca para volver al original"
              : "🌐 Traducir → Español"}
          </button>

          <div className="mt-3 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowPdf((v) => !v)}
              className="rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-sm font-medium hover:border-neutral-500"
            >
              {showPdf ? "🙈 Ocultar PDF" : "📄 Ver PDF"}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-sm text-neutral-400 underline-offset-4 hover:underline"
            >
              Cambiar PDF
            </button>
          </div>

          {showPdf && (
            <PdfView
              doc={doc}
              numPages={totalPages}
              currentPage={currentPage}
              onSelectPage={(p) => goToPage(p, true)}
            />
          )}
        </section>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {/* Controles multimedia flotantes */}
      {hasDoc && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-800 bg-neutral-950/90 px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 backdrop-blur">
          <div className="mx-auto flex max-w-md flex-col items-center gap-4">
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                aria-label="Página anterior"
                onClick={() => jumpPage(-1)}
                className="grid h-12 w-12 place-items-center rounded-full bg-neutral-800 text-xl active:scale-95"
              >
                ⏮️
              </button>

              <button
                type="button"
                aria-label={isPlaying ? "Pausar" : "Reproducir"}
                onClick={() => (isPlaying ? pause() : play())}
                className="grid h-16 w-16 place-items-center rounded-full bg-accent text-2xl text-white shadow-lg shadow-accent/30 active:scale-95"
              >
                {isPlaying ? "⏸️" : "▶️"}
              </button>

              <button
                type="button"
                aria-label="Detener"
                onClick={() => stop()}
                className="grid h-12 w-12 place-items-center rounded-full bg-neutral-800 text-xl active:scale-95"
              >
                ⏹️
              </button>

              <button
                type="button"
                aria-label="Página siguiente"
                onClick={() => jumpPage(1)}
                className="grid h-12 w-12 place-items-center rounded-full bg-neutral-800 text-xl active:scale-95"
              >
                ⏭️
              </button>
            </div>

            {/* Selector de velocidad */}
            <div className="flex items-center gap-1 rounded-full bg-neutral-900 p-1">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => changeRate(s)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                    rate === s ? "bg-accent text-white" : "text-neutral-400"
                  }`}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
