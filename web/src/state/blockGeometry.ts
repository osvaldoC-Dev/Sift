/**
 * Onde fica cada linha (bloco) dentro do campo de texto, e onde fica um ponto do texto. Um campo de texto não diz isto, por isso
 * desenha-se uma cópia invisível com o mesmo tipo de letra e largura e medem-se marcadores. É só para posicionar os botões e menus;
 * nunca altera o texto.
 */
export interface Geo { tops: number[]; heights: number[]; lh: number; points: { left: number; top: number }[] }

const COPY = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "textIndent", "tabSize", "whiteSpace", "wordBreak", "overflowWrap", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "textTransform"] as const;
export const MAX_BLOCK_LINES = 3000;

export function measure(el: HTMLTextAreaElement, text: string, offsets: readonly number[] = []): Geo {
  const cs = window.getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const k of COPY) (mirror.style as unknown as Record<string, string>)[k] = cs[k];
  Object.assign(mirror.style, { position: "absolute", visibility: "hidden", pointerEvents: "none", top: "0", left: "0", boxSizing: "border-box", width: `${el.clientWidth}px`, height: "auto", border: "0" });
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  const at = [...new Set([...starts, ...offsets.map((o) => Math.max(0, Math.min(o, text.length))), text.length])].sort((a, b) => a - b);
  const marks = new Map<number, HTMLSpanElement>();
  let prev = 0;
  for (const p of at) {
    if (p > prev) mirror.appendChild(document.createTextNode(text.slice(prev, p)));
    const sp = document.createElement("span");
    sp.textContent = "​";
    mirror.appendChild(sp);
    marks.set(p, sp);
    prev = p;
  }
  (el.parentElement ?? document.body).appendChild(mirror);
  const fs = parseFloat(cs.fontSize) || 16;
  const lh = Number.isFinite(parseFloat(cs.lineHeight)) ? parseFloat(cs.lineHeight) : fs * 1.75;
  const top = (p: number) => marks.get(p)!.offsetTop;
  const tops = starts.map((s) => top(s));
  const endTop = top(text.length);
  const heights = starts.map((_, i) => (i + 1 < starts.length ? tops[i + 1]! : endTop + lh) - tops[i]!);
  const points = offsets.map((o) => { const sp = marks.get(Math.max(0, Math.min(o, text.length)))!; return { left: sp.offsetLeft, top: sp.offsetTop }; });
  mirror.remove();
  return { tops, heights, lh, points };
}
