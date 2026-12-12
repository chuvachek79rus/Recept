import { analysisToRecipe } from "./convert";
import { parseRecipeText } from "./parser";
import type { Recipe } from "./types";

/** Deterministic on-device fallback: no network, account or AI request. */
export function parseTextRecipeLocally(text: string, title?: string, sourceUrl?: string | null): Recipe {
  const result = parseRecipeText(text, {
    ...(title ? { titleHint: title } : {}),
    sourceUrl: sourceUrl ?? null,
  });
  result.warnings.unshift("Сервер недоступен — текст разобран на этом устройстве локальным парсером без ИИ.");
  return analysisToRecipe(result, "text", true);
}