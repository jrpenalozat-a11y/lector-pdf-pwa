import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* Traduce textos al idioma destino (por defecto español), detectando el
   idioma de origen automáticamente. Usa DeepL si hay DEEPL_API_KEY; si no,
   un endpoint gratuito (sin clave). Pensado para lotes pequeños de páginas
   para no superar el límite de tiempo de las funciones serverless. */

const MAX = 4500; // tope de caracteres por petición al endpoint gratuito

function splitForApi(text: string): string[] {
  if (text.length <= MAX) return [text];
  const parts: string[] = [];
  let t = text;
  while (t.length > MAX) {
    let cut = t.lastIndexOf(". ", MAX);
    if (cut < MAX * 0.5) cut = t.lastIndexOf(" ", MAX);
    if (cut <= 0) cut = MAX;
    parts.push(t.slice(0, cut + 1));
    t = t.slice(cut + 1);
  }
  if (t) parts.push(t);
  return parts;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Traductor gratuito sin clave (auto-detección de idioma de origen). */
async function googleFree(text: string, target: string): Promise<string> {
  let out = "";
  for (const part of splitForApi(text)) {
    const url =
      "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" +
      encodeURIComponent(target) +
      "&dt=t&q=" +
      encodeURIComponent(part);
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) throw new Error("translate upstream " + r.status);
    const data = (await r.json()) as unknown[];
    const segs = (data?.[0] as unknown[]) || [];
    out += segs.map((s) => (Array.isArray(s) ? s[0] : "")).join("");
    await sleep(120); // pequeño respiro para no saturar el endpoint
  }
  return out;
}

/** DeepL (calidad pro) si se configura DEEPL_API_KEY. */
async function deepl(texts: string[], target: string, key: string): Promise<string[]> {
  const host = key.endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com";
  const body = new URLSearchParams();
  body.set("target_lang", target.toUpperCase());
  texts.forEach((t) => body.append("text", t || " "));
  const r = await fetch(`https://${host}/v2/translate`, {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!r.ok) throw new Error("deepl " + r.status);
  const data = (await r.json()) as { translations: { text: string }[] };
  return data.translations.map((t) => t.text);
}

export async function POST(req: Request) {
  let payload: { texts?: unknown; target?: unknown };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const texts = Array.isArray(payload.texts) ? (payload.texts as string[]) : null;
  const target = typeof payload.target === "string" ? payload.target : "es";
  if (!texts) return NextResponse.json({ error: "Falta 'texts' (array)" }, { status: 400 });

  const key = process.env.DEEPL_API_KEY;
  try {
    let translations: string[];
    if (key) {
      translations = await deepl(texts, target, key);
    } else {
      translations = [];
      for (const t of texts) {
        translations.push(t && t.trim() ? await googleFree(t, target) : "");
      }
    }
    return NextResponse.json({ translations });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "fallo de traducción";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
