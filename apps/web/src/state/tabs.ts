/** Separadores de páginas. Só guardam ids (neste navegador); a página continua a ser a mesma, fechar não toca em nada. */
import { useCallback, useEffect, useState } from "react";
import type { PageRef } from "./wikilinks";

const KEY = "sift.tabs";

export function loadTabs(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
  } catch { /* sem separadores guardados */ }
  return [];
}
function saveTabs(ids: string[]) { try { window.localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* ok */ } }

/** Ids realmente visíveis: versão antiga → a mais recente (mesma posição), ids inexistentes fora, sem repetidos. */
export function visibleTabs(stored: readonly string[], pages: readonly PageRef[]): string[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const next = new Map<string, string>();
  for (const p of pages) if (p.previousSourceId) next.set(p.previousSourceId, p.id);
  const out: string[] = [];
  for (const id of stored) {
    let cur = id;
    for (let i = 0; i < 1000 && next.has(cur); i += 1) cur = next.get(cur)!;
    if (byId.has(cur) && !out.includes(cur)) out.push(cur);
  }
  return out;
}

/** Quem fica ativo depois de fechar `id`: o da direita, senão o da esquerda, senão ninguém (null = página nova). */
export function neighborAfterClose(tabs: readonly string[], id: string): string | null {
  const i = tabs.indexOf(id);
  if (i < 0) return null;
  return tabs[i + 1] ?? tabs[i - 1] ?? null;
}

export function useTabs(pages: readonly PageRef[], active: string | null) {
  const [stored, setStored] = useState<string[]>(loadTabs);
  const tabs = visibleTabs(stored, pages);
  // Abrir uma página dá-lhe separador (se ainda não tiver).
  useEffect(() => {
    const eff = active ? visibleTabs([active], pages)[0] : undefined; // uma versão antiga conta como a mais recente
    if (eff && !tabs.includes(eff)) {
      const next = [...tabs, eff];
      setStored(next);
      saveTabs(next);
    }
  }, [active, pages, tabs]);
  const close = useCallback((id: string) => {
    const next = tabs.filter((x) => x !== id);
    setStored(next);
    saveTabs(next);
  }, [tabs]);
  return { tabs, close };
}
