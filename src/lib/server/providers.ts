/**
 * Server-side AI providers for Cloudflare Workers.
 * Text parsing uses the Workers AI binding when configured.
 * Video analysis remains disabled until a safe audio/video extraction pipeline exists.
 */
import { env } from "cloudflare:workers";
import { parseRecipeText } from "@/lib/recipes/parser";
import { analysisResultSchema, type AnalysisResult } from "@/lib/recipes/types";

export interface TextProvider { name: string; demo: boolean; parse(text: string, sourceUrl?: string | null, title?: string): Promise<AnalysisResult> }
export interface VideoProvider { name: string; analyze(file: File, sourceUrl?: string | null): Promise<AnalysisResult> }

type WorkersAI = {
  run(model: string, input: { messages: Array<{ role: "system" | "user"; content: string }>; max_tokens?: number; temperature?: number }): Promise<unknown>;
};

function workersAI(): WorkersAI | null {
  const binding = (env as unknown as { AI?: WorkersAI }).AI;
  return binding && typeof binding.run === "function" ? binding : null;
}

export const demoTextProvider: TextProvider = {
  name: "demo-parser", demo: true,
  parse: async (text, sourceUrl, title) => parseRecipeText(text, { sourceUrl, titleHint: title }),
};

function responseText(value: unknown, depth = 0): string | null {
  if (typeof value === "string") return value;
  if (depth > 5 || value == null) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = responseText(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["response", "choices", "message", "delta", "output", "output_text", "generated_text", "text", "content"]) {
      if (key in record) {
        const found = responseText(record[key], depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

function normalizeAnalysisPayload(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const data = { ...(value as Record<string, unknown>) };
  if (data.servings == null || typeof data.servings !== "number" || !Number.isFinite(data.servings) || data.servings < 1) {
    data.servings = 1;
    const warnings = Array.isArray(data.warnings) ? [...data.warnings] : [];
    warnings.push("Количество порций не указано в источнике; временно установлено 1. Проверьте значение.");
    data.warnings = warnings;
  }
  return data;
}

function extractJson(raw: unknown): unknown {
  const text = responseText(raw);
  if (!text) {
    const shape = raw && typeof raw === "object"
      ? Object.keys(raw as Record<string, unknown>).join(", ")
      : typeof raw;
    throw new Error("Workers AI вернул ответ без текстового поля (тип: " + (shape || "unknown") + ")");
  }

  // Models may append commentary or another fragment after the JSON.
  // Parse the first complete balanced object and ignore trailing characters.
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  for (let start = cleaned.indexOf("{"); start >= 0; start = cleaned.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(cleaned.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new Error("Модель не вернула полный валидный JSON");
}

const workersAITextProvider: TextProvider = {
  name: "cloudflare-workers-ai", demo: false,
  async parse(text, sourceUrl, title) {
    const ai = workersAI();
    if (!ai) return demoTextProvider.parse(text, sourceUrl, title);
    const prompt = `Преобразуй текст рецепта в JSON. Не выдумывай количества, граммовки, температуру или время. Если значение неизвестно, используй null. Ответь только валидным JSON без Markdown.
Схема:
{"title":"строка","description":"строка","category":"строка","servings":2,"prep_time_minutes":null,"cook_time_minutes":null,"ingredients":[{"name":"строка","amount":null,"unit":"","grams":null,"confidence":"high","is_estimated":false}],"steps":[{"instruction":"строка","duration_minutes":null,"temperature_c":null}],"nutrition":null,"source_url":null,"transcript":"исходный текст","warnings":[]}
Правила: отделяй ингредиенты от шагов; сохраняй указанные количества и единицы; граммы заполняй только если они прямо указаны или однозначно пересчитываются из кг; не рассчитывай КБЖУ без достоверной базы. Если граммовка не указана, оставляй amount и grams равными null, is_estimated=true и добавь предупреждение. Категорию выбери из: Завтраки, Салаты, Супы, Мясо, Рыба, Гарниры, Выпечка, Десерты, Напитки, ПП, Другое.
Название подсказки: ${title ?? "нет"}.
Ссылка источника: ${sourceUrl ?? "нет"}.
Текст рецепта:
${text}`;
    try {
      const result = await ai.run("@cf/meta/llama-3.2-3b-instruct", {
        messages: [
          { role: "system", content: "Ты аккуратный парсер кулинарных рецептов. Возвращай только JSON, соответствующий заданной схеме." },
          { role: "user", content: prompt },
        ],
        max_tokens: 2200,
        temperature: 0.1,
      });
      const parsed = analysisResultSchema.parse(normalizeAnalysisPayload(extractJson(result)));
      return { ...parsed, source_url: sourceUrl ?? parsed.source_url, transcript: text };
    } catch (error) {
      const fallback = await demoTextProvider.parse(text, sourceUrl, title);
      const detail = error instanceof Error ? error.message : String(error);
      console.error("Workers AI recipe parsing failed:", detail);
      fallback.warnings.unshift(`Workers AI не смог обработать текст — использован локальный демо-парсер. Причина: ${detail.slice(0, 240)}`);
      return fallback;
    }
  },
};

export function getTextProvider(): TextProvider {
  return workersAI() ? workersAITextProvider : demoTextProvider;
}

export function getVideoProvider(): VideoProvider | null {
  // Do not claim video support until audio extraction and frame sampling are implemented.
  return null;
}

export function isTextAIConfigured() { return !!workersAI(); }
export function isVideoAIConfigured() { return false; }

/** Reject non-http(s) and private/loopback hosts (SSRF guard). */
export function validatePublicUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^\[/.test(h)) return null;
  if (/^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return null;
  if (!h.includes(".")) return null;
  return u;
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
