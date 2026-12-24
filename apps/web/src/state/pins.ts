/** Páginas fixadas no topo da barra lateral. Só ids, só neste navegador. */
import { useCallback, useState } from "react";

const KEY = "sift.pins";

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
  } catch { /* sem fixados guardados */ }
  return [];
}

export function usePins() {
  const [pins, setPins] = useState<string[]>(load);
  const toggle = useCallback((id: string) => {
    setPins((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ok */ }
      return next;
    });
  }, []);
  return { pins, toggle };
}
export type PinsApi = ReturnType<typeof usePins>;
