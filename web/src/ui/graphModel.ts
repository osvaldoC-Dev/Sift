import type { StateView } from "@sift/contract";

/** Modelo puro do grafo (G15–G24). `(StateView, config) → GraphModel`. Sem DOM, sem aleatoriedade, sem relógio.
 *  Três camadas: `analyse` (estrutura, independente de filtros) → `project` (o que se vê) → estado de interação (fica na UI). */

export const GRAPH_LIMIT = 200;
export const NO_TYPE = "(sem tipo)";
export const KNOWN_TYPES = ["claim", "assumption", "question", "decision", "relation"] as const;
export const COLUMN_W = 160;
export const ROW_H = 36;
export const COLS_PER_BAND = 6;

export type Item = StateView["items"][number];
export type Relation = StateView["relations"][number];
export type View = "circle" | "type";
export interface Config { types: string[]; query: string; view: View; focusId: string | null }
export const DEFAULT_CONFIG: Config = { types: [], query: "", view: "circle", focusId: null };

export type RelStatus = "ok" | "dangling" | "ambiguous";
export interface Anomaly { index: number; reason: "invalid_id" | "duplicate_id"; text: string }
export interface Structure {
  total: number; // itens do StateView, válidos ou não
  valid: Item[]; // ordem do array; ids únicos
  byId: Map<string, Item>;
  anomalies: Anomaly[];
  rels: { rel: Relation; status: RelStatus }[];
}

/** Normaliza para pesquisa: NFD, sem marcas combinantes, minúsculas, espaços colapsados. Não-string → null. */
export function normalize(v: unknown): string | null {
  if (typeof v !== "string") return null;
  return v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}
/** Tipo para agrupar/filtrar. Tipo inválido não é convertido: fica «(sem tipo)». */
export function typeKey(it: Item): string {
  const t = (it as { type?: unknown }).type;
  return typeof t === "string" && t !== "" ? t : NO_TYPE;
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Ordem fixa dos tipos conhecidos; desconhecidos por ordem alfabética (código, sem locale); «(sem tipo)» no fim. */
export function sortTypes(keys: Iterable<string>): string[] {
  const set = new Set(keys);
  const known = KNOWN_TYPES.filter((t) => set.has(t));
  const other = [...set].filter((t) => !(KNOWN_TYPES as readonly string[]).includes(t) && t !== NO_TYPE).sort(cmp);
  return [...known, ...other, ...(set.has(NO_TYPE) ? [NO_TYPE] : [])];
}

/** Camada 1: só depende do StateView. Ids repetidos/inválidos = anomalia; a relação que os toca = ambígua (nunca «sem item»). */
export function analyse(items: readonly Item[], relations: readonly Relation[]): Structure {
  const count = new Map<string, number>();
  items.forEach((it) => { const id = (it as { id?: unknown }).id; if (typeof id === "string" && id !== "") count.set(id, (count.get(id) ?? 0) + 1); });
  const anomalies: Anomaly[] = [];
  const valid: Item[] = [];
  items.forEach((it, index) => {
    const id = (it as { id?: unknown }).id;
    const text = typeof it.text === "string" ? it.text : "";
    if (typeof id !== "string" || id === "") anomalies.push({ index, reason: "invalid_id", text });
    else if ((count.get(id) ?? 0) > 1) anomalies.push({ index, reason: "duplicate_id", text });
    else valid.push(it);
  });
  const byId = new Map(valid.map((i) => [i.id, i]));
  const dup = new Set([...count].filter(([, n]) => n > 1).map(([id]) => id));
  const rels = relations.map((rel) => ({
    rel,
    status: (dup.has(rel.from) || dup.has(rel.to) ? "ambiguous" : byId.has(rel.from) && byId.has(rel.to) ? "ok" : "dangling") as RelStatus,
  }));
  return { total: items.length, valid, byId, anomalies, rels };
}

export type NotShownCause = "filter" | "neighborhood" | "limit";
export interface EdgeGroup { key: string; relationIds: string[]; kind: string; from: string; to: string; count: number; self: boolean }
export interface Pos { x: number; y: number }
export interface GraphModel {
  nodes: Item[]; // desenhados
  candidates: Item[]; // passaram o âmbito/filtros (desenhados + fora do limite), pela ordem do array
  edges: EdgeGroup[];
  pos: Map<string, Pos>;
  size: { w: number; h: number };
  columns: string[]; // vista «por tipo»
  focusLost: boolean;
  focusId: string | null; // foco efetivo
  counts: {
    totalItems: number; shown: number; hidden: number; outsideLimit: number; anomalous: number;
    totalRelations: number; relShown: number; relNotShown: number; relNotShownBy: Record<NotShownCause, number>; relDangling: number; relAmbiguous: number;
  };
  notShown: { rel: Relation; cause: NotShownCause }[];
  dangling: Relation[];
  ambiguous: Relation[];
  reasonOf: (id: string) => "hidden" | "limit" | "shown" | "missing";
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function layoutCircle(ids: string[]): { pos: Map<string, Pos>; size: { w: number; h: number } } {
  const n = ids.length;
  const r = n <= 1 ? 0 : Math.max(110, n * 13);
  const size = r * 2 + 120;
  const c = size / 2;
  const pos = new Map<string, Pos>();
  ids.forEach((id, i) => pos.set(id, n <= 1 ? { x: r2(c), y: r2(c) } : { x: r2(c + r * Math.cos((2 * Math.PI * i) / n - Math.PI / 2)), y: r2(c + r * Math.sin((2 * Math.PI * i) / n - Math.PI / 2)) }));
  return { pos, size: { w: r2(size), h: r2(size) } };
}

/** Uma coluna por tipo, 6 colunas por faixa; a 7.ª coluna abre uma faixa nova. Espaçamento fixo. */
export function layoutByType(nodes: Item[]): { pos: Map<string, Pos>; size: { w: number; h: number }; columns: string[] } {
  const columns = sortTypes(nodes.map(typeKey));
  const groups = new Map<string, Item[]>(columns.map((c) => [c, []]));
  nodes.forEach((n) => groups.get(typeKey(n))!.push(n));
  const pos = new Map<string, Pos>();
  let y0 = 40, maxW = 0;
  for (let b = 0; b < columns.length; b += COLS_PER_BAND) {
    const band = columns.slice(b, b + COLS_PER_BAND);
    const rows = Math.max(...band.map((c) => groups.get(c)!.length));
    band.forEach((c, ci) => groups.get(c)!.forEach((n, ri) => pos.set(n.id, { x: 80 + ci * COLUMN_W, y: y0 + ri * ROW_H })));
    maxW = Math.max(maxW, 80 + (band.length - 1) * COLUMN_W + 80);
    y0 += rows * ROW_H + 60;
  }
  return { pos, size: { w: maxW || 160, h: Math.max(y0, 100) }, columns };
}

/** Camada 2. Ordem: âmbito de vizinhança → tipo → pesquisa → limite → layout. */
export function project(st: Structure, cfg: Config): GraphModel {
  const focus = cfg.focusId !== null && st.byId.has(cfg.focusId) ? cfg.focusId : null;
  const focusLost = cfg.focusId !== null && focus === null;
  const okRels = st.rels.filter((x) => x.status === "ok").map((x) => x.rel);

  let candidates: Item[];
  let nodes: Item[];
  if (focus !== null) {
    const nb = new Set<string>();
    okRels.forEach((r) => { if (r.from === focus) nb.add(r.to); if (r.to === focus) nb.add(r.from); });
    nb.delete(focus);
    const neighbours = st.valid.filter((i) => nb.has(i.id));
    candidates = st.valid.filter((i) => i.id === focus || nb.has(i.id));
    const kept = new Set(neighbours.slice(0, GRAPH_LIMIT - 1).map((i) => i.id)); // o foco entra sempre
    nodes = candidates.filter((i) => i.id === focus || kept.has(i.id));
  } else {
    const q = normalize(cfg.query) ?? "";
    const tset = new Set(cfg.types);
    candidates = st.valid.filter((i) => (tset.size === 0 || tset.has(typeKey(i))) && (q === "" || (normalize(i.text) ?? "").includes(q)));
    nodes = candidates.slice(-GRAPH_LIMIT);
  }
  const candSet = new Set(candidates.map((i) => i.id));
  const shownSet = new Set(nodes.map((i) => i.id));

  const notShown: GraphModel["notShown"] = [];
  const drawn: Relation[] = [];
  okRels.forEach((r) => {
    if (shownSet.has(r.from) && shownSet.has(r.to)) drawn.push(r);
    else notShown.push({ rel: r, cause: candSet.has(r.from) && candSet.has(r.to) ? "limit" : focus !== null ? "neighborhood" : "filter" });
  });
  const groups = new Map<string, EdgeGroup>();
  drawn.forEach((r) => {
    const key = `${r.from}|${r.kind}|${r.to}`;
    const g = groups.get(key);
    if (g) { g.relationIds.push(r.id); g.count++; } else groups.set(key, { key, relationIds: [r.id], kind: r.kind, from: r.from, to: r.to, count: 1, self: r.from === r.to });
  });

  const lay = cfg.view === "type" ? layoutByType(nodes) : { ...layoutCircle(nodes.map((n) => n.id)), columns: [] as string[] };
  const by: Record<NotShownCause, number> = { filter: 0, neighborhood: 0, limit: 0 };
  notShown.forEach((x) => by[x.cause]++);
  const dangling = st.rels.filter((x) => x.status === "dangling").map((x) => x.rel);
  const ambiguous = st.rels.filter((x) => x.status === "ambiguous").map((x) => x.rel);

  return {
    nodes, candidates, edges: [...groups.values()], pos: lay.pos, size: lay.size, columns: lay.columns, focusLost, focusId: focus,
    counts: {
      totalItems: st.total, shown: nodes.length, hidden: st.valid.length - candidates.length, outsideLimit: candidates.length - nodes.length, anomalous: st.anomalies.length,
      totalRelations: st.rels.length, relShown: drawn.length, relNotShown: notShown.length, relNotShownBy: by, relDangling: dangling.length, relAmbiguous: ambiguous.length,
    },
    notShown, dangling, ambiguous,
    reasonOf: (id) => (shownSet.has(id) ? "shown" : candSet.has(id) ? "limit" : st.byId.has(id) ? "hidden" : "missing"),
  };
}
