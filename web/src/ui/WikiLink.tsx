import type { KeyboardEvent, MouseEvent } from "react";
import type { MdLink } from "./markdown";
import { resolveLink, type Backlink, type PageRef } from "../state/wikilinks";

/**
 * Uma ligação [[…]] no texto da página. O texto que se vê é o do segmento, sem mudar nada; aqui só se decide a classe e o clique.
 * Encontrada: abre a página. Ambígua: diz os candidatos e não abre nenhum. Em falta: oferece abrir um rascunho com esse nome.
 */
export function WikiLink({ text, link, here, pages, onOpen, onCreate }: { text: string; link: MdLink; here: PageRef | null; pages: readonly PageRef[]; onOpen: (id: string) => void; onCreate: (name: string) => void }) {
  const r = resolveLink(link, here, pages);
  const act = (fn: () => void) => ({
    onClick: (e: MouseEvent) => { e.stopPropagation(); fn(); },
    onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); fn(); } },
  });
  if (r.kind === "found") {
    const name = pages.find((p) => p.id === r.id)?.name ?? "";
    const label = `Abrir a página ${name}${r.headingFound === false ? " (o título não foi encontrado)" : ""}`;
    return <span role="link" tabIndex={0} className={`wl ok${r.headingFound === false ? " noheading" : ""}`} aria-label={label} title={label} {...act(() => onOpen(r.id))}>{text}</span>;
  }
  if (r.kind === "ambiguous") {
    const label = `Várias páginas: ${r.names.join(", ")}`;
    return <span role="note" tabIndex={0} className="wl amb" aria-label={label} title={label}>{text}</span>;
  }
  const name = link.target;
  const label = `Página em falta: ${name}. Clica para criar um rascunho com este nome.`;
  return <span role="link" tabIndex={0} className="wl miss" aria-label={label} title="Não existe. Clica para criar um rascunho." {...act(() => onCreate(name))}>{text}</span>;
}

/** «Ligações para esta página»: só aparece se houver. Conta só as páginas da barra lateral. */
export function Backlinks({ items, onOpen }: { items: readonly Backlink[]; onOpen: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <section className="backlinks" aria-label="Ligações para esta página" data-testid="backlinks">
      <h2>Ligações para esta página ({items.length})</h2>
      <ul>
        {items.map((b) => (
          <li key={b.from.id}>
            <button type="button" className="link-btn" onClick={() => onOpen(b.from.id)}>{b.from.name}</button>
            <span className="meta"> · {b.mentions} {b.mentions === 1 ? "menção" : "menções"}</span>
            <div className="bl-ctx">{b.context}</div>
          </li>
        ))}
      </ul>
      <p className="meta">Só entre as páginas da barra lateral.</p>
    </section>
  );
}
