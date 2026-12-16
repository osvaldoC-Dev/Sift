import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpCircle, ClipboardCheck, Code2, Cpu, FileDown, FileUp, Gauge, Keyboard, PanelLeft, Plug, Puzzle, Search, Server, ShieldCheck, SlidersHorizontal, User, UserLock, X } from "lucide-react";
import type { ReactElement } from "react";
import type { Sift } from "../state/useSift";
import type { SettingsApi } from "../state/settings";
import * as P from "./SettingsPages";
import type { PageEntry, PageId } from "./SettingsPages";

export type { PageId } from "./SettingsPages";

const ICON: Record<PageId, ReactElement> = {
  profile: <User size={15} />, prefs: <SlidersHorizontal size={15} />, keys: <Keyboard size={15} />,
  server: <Server size={15} />, sidebar: <PanelLeft size={15} />, import: <FileUp size={15} />, export: <FileDown size={15} />,
  models: <Cpu size={15} />, integrations: <Plug size={15} />, plugins: <Puzzle size={15} />, proofs: <ShieldCheck size={15} />,
  plan: <Gauge size={15} />, privacy: <UserLock size={15} />,
  review: <ClipboardCheck size={15} />, developer: <Code2 size={15} />, upgrade: <ArrowUpCircle size={15} />,
};

export const PAGES: readonly PageEntry[] = [
  { id: "profile", group: "Conta", title: "Perfil", subtitle: "Como apareces neste navegador", keywords: "nome conta avatar", render: P.ProfilePage },
  { id: "prefs", group: "Conta", title: "Preferências", subtitle: "Escolhe como o Sift se vê e se comporta", keywords: "aparência tema escuro claro texto largura língua idioma acessibilidade movimento contraste", render: P.PrefsPage },
  { id: "keys", group: "Conta", title: "Atalhos", subtitle: "O teclado serve para tudo o que é frequente", keywords: "teclado atalhos teclas", render: P.KeysPage },
  { id: "server", group: "Espaço de trabalho", title: "Servidor", subtitle: "A API a que esta interface está ligada", keywords: "api projeto ligação contrato versão servidor", render: P.ServerPage },
  { id: "sidebar", group: "Espaço de trabalho", title: "Barra lateral", subtitle: "Escolhe o que aparece e como se comporta", keywords: "barra lateral fixados contadores", render: P.SidebarPage },
  { id: "import", group: "Espaço de trabalho", title: "Importar", subtitle: "Traz ficheiros para o Sift como páginas", keywords: "importar ficheiros markdown texto pdf word csv notion", render: P.ImportPage },
  { id: "export", group: "Espaço de trabalho", title: "Exportar", subtitle: "Leva o teu projeto contigo", keywords: "exportar json dados descarregar", render: P.ExportPage },
  { id: "models", group: "Funcionalidades", title: "Modelos", subtitle: "Quem lê e quem verifica", keywords: "modelos ia kimi verificador extração", render: P.ModelsPage },
  { id: "integrations", group: "Funcionalidades", title: "Integrações", subtitle: "Ligar o Sift a outras ferramentas", keywords: "integrações ligações notion obsidian gmail discord github mcp plugins", render: P.IntegrationsPage },
  { id: "plugins", group: "Funcionalidades", title: "Plugins", subtitle: "Extensões: importadores, esquemas e vistas", keywords: "plugins extensões importadores esquemas vistas modelos", render: P.PluginsPage },
  { id: "proofs", group: "Funcionalidades", title: "Provas", subtitle: "O que o Sift garante e não se pode desligar", keywords: "provas garantias selos citação verificação histórico desfazer", render: P.ProofsPage },
  { id: "review", group: "Funcionalidades", title: "Revisão", subtitle: "Como queres rever as propostas", keywords: "revisão rever propostas seguinte teclas atalhos foco", render: P.ReviewPage },
  { id: "developer", group: "Funcionalidades", title: "Programador", subtitle: "A API por baixo, só para ler", keywords: "programador developer api rotas endpoint contrato copiar", render: P.DeveloperPage },
  { id: "plan", group: "Acesso e plano", title: "Plano e uso", subtitle: "O teu plano e o que já usaste", keywords: "plano uso conta faturação upgrade limites", render: P.PlanPage },
  { id: "privacy", group: "Acesso e plano", title: "Privacidade e dados", subtitle: "O que sai, o que fica e onde", keywords: "privacidade dados modelo esquecer apagar perigo", render: P.PrivacyPage },
  { id: "upgrade", group: "Acesso e plano", title: "Fazer upgrade", subtitle: "Os planos que estão previstos", keywords: "upgrade planos plano preços free pro max business enterprise", render: P.UpgradePage },
];

const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

interface Props { s: Sift; cfg: SettingsApi; apiUrl: string; project: string; page: PageId; onPage: (p: PageId) => void; onClose: () => void; onImported: () => void }

/** Definições em ecrã inteiro: navegação com pesquisa à esquerda, uma página de cada vez à direita. */
export function Settings({ s, cfg, apiUrl, project, page, onPage, onClose, onImported }: Props) {
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement | null>(null);
  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = useMemo(() => {
    const n = norm(q.trim());
    return n ? PAGES.filter((p) => norm(`${p.title} ${p.group} ${p.keywords}`).includes(n)) : PAGES;
  }, [q]);
  const current = PAGES.find((p) => p.id === page) ?? PAGES[0]!;
  const props: P.PageProps = { s, cfg, apiUrl, project, onImported };
  const Body = current.render;

  let lastGroup = "";
  return (
    <div className="settings" role="dialog" aria-modal="true" aria-label="Definições">
      <div className="set-nav">
        <div className="set-search">
          <Search size={15} aria-hidden="true" />
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar nas definições" aria-label="Procurar nas definições" autoComplete="off" />
        </div>
        <div className="set-nav-list" role="group" aria-label="Secções das definições">
          {shown.length === 0 && <div className="set-nav-empty">Nada encontrado.</div>}
          {shown.map((p) => {
            const head = p.group !== lastGroup ? p.group : null;
            lastGroup = p.group;
            return (
              <div key={p.id}>
                {head && <div className="set-group">{head}</div>}
                <button type="button" className={`set-nav-item${p.id === current.id ? " on" : ""}${p.id === "upgrade" ? " upgrade" : ""}`} aria-current={p.id === current.id ? "page" : undefined} onClick={() => onPage(p.id)}>{ICON[p.id]}<span>{p.title}</span></button>
              </div>
            );
          })}
        </div>
      </div>
      <main className="set-main">
        <div className="set-col">
          <h1 className="set-h1">{current.title}</h1>
          <p className="set-sub">{current.subtitle}</p>
          <Body {...props} />
        </div>
      </main>
      <button type="button" className="icon-btn set-close" onClick={onClose} aria-label="Fechar as definições" title="Fechar (Esc)"><X size={17} /></button>
    </div>
  );
}
