"use client";

import { useEffect, useRef } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

type Props = {
  doc: PDFDocumentProxy | null;
  numPages: number;
  currentPage: number; // 1-based: página que se está leyendo
  onSelectPage?: (pageIndex0: number) => void;
};

/**
 * Visor del PDF. Renderiza cada página en un <canvas> de forma perezosa
 * (IntersectionObserver) para soportar documentos grandes, resalta la
 * página en lectura y se desplaza a ella automáticamente.
 */
export default function PdfView({ doc, numPages, currentPage, onSelectPage }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const renderedRef = useRef<Set<number>>(new Set());

  // render perezoso de las páginas visibles
  useEffect(() => {
    renderedRef.current = new Set();
    if (!doc) return;

    const renderPage = async (n: number) => {
      if (renderedRef.current.has(n)) return;
      renderedRef.current.add(n);
      try {
        const holder = pageRefs.current[n - 1];
        const canvas = holder?.querySelector("canvas") as HTMLCanvasElement | null;
        if (!holder || !canvas) return;
        const page = await doc.getPage(n);
        const cssWidth = holder.clientWidth || 320;
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (cssWidth / base.width) * dpr });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch {
        renderedRef.current.delete(n); // permite reintentar si falló
      }
    };

    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) renderPage(Number((e.target as HTMLElement).dataset.page));
        });
      },
      { root: containerRef.current, rootMargin: "400px 0px" }
    );
    pageRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [doc, numPages]);

  // desplazar a la página en lectura (sin mover la ventana completa)
  useEffect(() => {
    const c = containerRef.current;
    const el = pageRefs.current[currentPage - 1];
    if (!c || !el) return;
    const cRect = c.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    c.scrollTop += eRect.top - cRect.top - (c.clientHeight / 2 - el.clientHeight / 2);
  }, [currentPage]);

  if (!doc) return null;

  return (
    <div
      ref={containerRef}
      className="mt-4 max-h-[58vh] overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900/40 p-2"
    >
      {Array.from({ length: numPages }, (_, i) => i + 1).map((n) => (
        <div
          key={n}
          data-page={n}
          ref={(el) => {
            pageRefs.current[n - 1] = el;
          }}
          onClick={() => onSelectPage?.(n - 1)}
          className={`relative mx-auto mb-3 w-full cursor-pointer overflow-hidden rounded-lg bg-white ring-2 transition-shadow ${
            n === currentPage ? "ring-accent" : "ring-transparent"
          }`}
          style={{ minHeight: 140 }}
        >
          <canvas className="block w-full" />
          <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {n}
          </span>
        </div>
      ))}
    </div>
  );
}
