/**
 * Preferências. Vivem só neste navegador (conveniência por pessoa); o servidor não sabe delas.
 * Se o armazenamento falhar, a app funciona com os valores por omissão.
 */
import { useCallback, useEffect, useState } from "react";

export type Theme = "system" | "light" | "dark";
export type TextSize = "small" | "normal" | "large";
export type PageWidth = "narrow" | "wide";
export type Motion = "system" | "reduce";
export type Contrast = "system" | "high";
export interface Settings {
  theme: Theme; textSize: TextSize; width: PageWidth; motion: Motion; contrast: Contrast;
  /** Nome mostrado no rodapé da barra lateral. Fica só neste navegador. */
  name: string;
  showPinned: boolean; showCounts: boolean;
  /** Depois de decidir uma proposta, abrir a seguinte por rever. */
  autoAdvance: boolean;
  /** Mostrar a linha de teclas por baixo da proposta aberta. */
  keyHints: boolean;
}

export const DEFAULT_SETTINGS: Settings = { theme: "system", textSize: "normal", width: "narrow", motion: "system", contrast: "system", name: "", showPinned: true, showCounts: true, autoAdvance: true, keyHints: true };
/** Só a aparência (o que «Repor aparência» devolve ao original). */
export const DEFAULT_LOOK = { theme: DEFAULT_SETTINGS.theme, textSize: DEFAULT_SETTINGS.textSize, width: DEFAULT_SETTINGS.width, motion: DEFAULT_SETTINGS.motion, contrast: DEFAULT_SETTINGS.contrast } as const;
export const NAME_MAX = 40;

const KEY = "sift.settings";
const SIZE: Record<TextSize, string> = { small: "14.5px", normal: "16px", large: "18px" };
const WIDTH: Record<PageWidth, string> = { narrow: "740px", wide: "980px" };

const isOneOf = <T extends string>(v: unknown, all: readonly T[]): v is T => typeof v === "string" && (all as readonly string[]).includes(v);

export function loadSettings(): Settings {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object") {
      const r = raw as Record<string, unknown>;
      const d = DEFAULT_SETTINGS;
      return {
        theme: isOneOf(r.theme, ["system", "light", "dark"] as const) ? r.theme : d.theme,
        textSize: isOneOf(r.textSize, ["small", "normal", "large"] as const) ? r.textSize : d.textSize,
        width: isOneOf(r.width, ["narrow", "wide"] as const) ? r.width : d.width,
        motion: isOneOf(r.motion, ["system", "reduce"] as const) ? r.motion : d.motion,
        contrast: isOneOf(r.contrast, ["system", "high"] as const) ? r.contrast : d.contrast,
        name: typeof r.name === "string" ? r.name.slice(0, NAME_MAX) : d.name,
        showPinned: typeof r.showPinned === "boolean" ? r.showPinned : d.showPinned,
        showCounts: typeof r.showCounts === "boolean" ? r.showCounts : d.showCounts,
        autoAdvance: typeof r.autoAdvance === "boolean" ? r.autoAdvance : d.autoAdvance,
        keyHints: typeof r.keyHints === "boolean" ? r.keyHints : d.keyHints,
      };
    }
  } catch { /* sem preferências guardadas */ }
  return DEFAULT_SETTINGS;
}

/** Aplica as preferências ao documento: o tema, o movimento e o contraste por atributo, o resto por variáveis CSS. */
export function applySettings(s: Settings): void {
  const root = document.documentElement;
  if (s.theme === "system") delete root.dataset.theme; else root.dataset.theme = s.theme;
  if (s.motion === "system") delete root.dataset.motion; else root.dataset.motion = s.motion;
  if (s.contrast === "system") delete root.dataset.contrast; else root.dataset.contrast = s.contrast;
  root.style.setProperty("--body-size", SIZE[s.textSize]);
  root.style.setProperty("--paper-width", WIDTH[s.width]);
}

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  useEffect(() => {
    applySettings(settings);
    try { window.localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* ok */ }
  }, [settings]);
  const update = useCallback((patch: Partial<Settings>) => setSettings((cur) => ({ ...cur, ...patch })), []);
  /** Repõe só a aparência: o nome e a barra lateral ficam como estão. */
  const reset = useCallback(() => setSettings((cur) => ({ ...cur, ...DEFAULT_LOOK })), []);
  return { settings, update, reset };
}
export type SettingsApi = ReturnType<typeof useSettings>;
