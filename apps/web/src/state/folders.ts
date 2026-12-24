/** Que pastas estão fechadas na barra lateral. Só caminhos, só neste navegador. */
import { useCallback, useState } from "react";

const KEY = "sift.folders.closed";

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
  } catch { /* tudo aberto */ }
  return [];
}

export function useFolders() {
  const [closed, setClosed] = useState<string[]>(load);
  const toggle = useCallback((path: string) => {
    setClosed((cur) => {
      const next = cur.includes(path) ? cur.filter((x) => x !== path) : [...cur, path];
      try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ok */ }
      return next;
    });
  }, []);
  return { closed, toggle };
}
