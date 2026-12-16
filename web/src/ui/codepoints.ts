/**
 * Apresentação das citações sobre o texto da fonte. `start` e `end` vêm do servidor e são posições em PONTOS DE CÓDIGO
 * Unicode (como o núcleo conta), não em unidades UTF-16. A interface NÃO procura citações nem decide se existem:
 * só desenha os intervalos que o servidor já confirmou.
 */
export interface Range { id: string; start: number; end: number }
export interface Segment { text: string; ids: string[] }

/** Parte o texto em troços; cada troço sabe que citações o cobrem (pode haver sobreposição). */
export function segmentText(text: string, ranges: readonly Range[]): Segment[] {
  const cps = Array.from(text);
  const valid = ranges.filter((r) => Number.isInteger(r.start) && Number.isInteger(r.end) && r.start >= 0 && r.end > r.start && r.end <= cps.length);
  const cuts = new Set<number>([0, cps.length]);
  for (const r of valid) { cuts.add(r.start); cuts.add(r.end); }
  const points = [...cuts].sort((a, b) => a - b);
  const out: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (b <= a) continue;
    out.push({ text: cps.slice(a, b).join(""), ids: valid.filter((r) => r.start <= a && r.end >= b).map((r) => r.id) });
  }
  return out;
}

/** Corta o texto à volta de uma citação (usado nos cartões do estado). */
export function splitAtQuote(text: string, start: number, end: number): { before: string; mark: string; after: string } {
  const cps = Array.from(text);
  return { before: cps.slice(0, start).join(""), mark: cps.slice(start, end).join(""), after: cps.slice(end).join("") };
}
