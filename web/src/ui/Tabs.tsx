import { Plus, X } from "lucide-react";
import { neighborAfterClose } from "../state/tabs";

export interface TabItem { id: string; name: string }
interface Props {
  tabs: TabItem[];
  /** id da página ativa; null = rascunho. */
  active: string | null;
  draftName: string;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onDraft: () => void;
}

/** Barra de separadores: um por página aberta, como num navegador. Fechar nunca toca na página. */
export function Tabs({ tabs, active, draftName, onOpen, onClose, onDraft }: Props) {
  const ids = tabs.map((t) => t.id);
  const close = (id: string) => {
    if (id === active) { const n = neighborAfterClose(ids, id); if (n) onOpen(n); else onDraft(); }
    onClose(id);
  };
  const move = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const all = [...(e.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const i = all.indexOf(e.currentTarget);
    all[(i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length]?.focus();
  };
  const draftOn = active === null;
  return (
    <div className="tabs-bar">
      <div className="tabs" role="tablist" aria-label="Páginas abertas">
        {tabs.map((t) => (
          <div key={t.id} className={`tab${t.id === active ? " on" : ""}`}>
            <button type="button" role="tab" aria-selected={t.id === active} tabIndex={t.id === active ? 0 : -1} className="tab-main" title={t.name}
              onClick={() => onOpen(t.id)} onKeyDown={move} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); close(t.id); } }}>
              <span className="tab-name">{t.name}</span>
            </button>
            <button type="button" className="tab-x" aria-label={`Fechar o separador ${t.name}`} onClick={() => close(t.id)}><X size={13} /></button>
          </div>
        ))}
        {draftOn && (
          <div className="tab on">
            <button type="button" role="tab" aria-selected tabIndex={0} className="tab-main" onKeyDown={move}><span className="tab-name">{draftName || "Nova página"}</span></button>
            {tabs.length > 0 && <button type="button" className="tab-x" aria-label="Fechar o separador Nova página" onClick={() => onOpen(tabs[tabs.length - 1]!.id)}><X size={13} /></button>}
          </div>
        )}
      </div>
      <button type="button" className="icon-btn tab-plus" aria-label="Novo separador" title="Nova página" onClick={onDraft}><Plus size={15} /></button>
    </div>
  );
}
