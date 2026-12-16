import { useRef, useState, type DragEvent, type ReactElement } from "react";
import { Check, FileUp, Lock } from "lucide-react";
import { CONTRACT_VERSION, Routes } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { NAME_MAX, type SettingsApi } from "../state/settings";
import { buildExport, download } from "./exportState";
import { importFiles } from "../state/importFiles";
import { IMPORTERS, useAcceptList, disabledImporters, enabledImporters, setImporterEnabled, type ImporterId } from "../plugins/importers";
import { Row, Section, Seg, Switch } from "./controls";

export interface PageProps { s: Sift; cfg: SettingsApi; apiUrl: string; project: string; onImported: () => void }

export const SHORTCUTS: readonly (readonly [string, string])[] = [
  ["Ctrl + K", "Procurar e saltar"],
  ["Ctrl + ,", "Abrir as Definições"],
  ["Ctrl + Enter", "Capturar a página (numa página nova)"],
  ["j / k", "Proposta seguinte / anterior"],
  ["a", "Aceitar a proposta aberta"],
  ["e", "Editar e aceitar"],
  ["r", "Rejeitar"],
  ["u", "Desfazer a última decisão"],
  ["Esc", "Fechar a proposta, a edição, a pesquisa ou as Definições"],
];

/* ───────── Conta ───────── */

export function ProfilePage({ cfg }: PageProps) {
  const { settings, update } = cfg;
  return (
    <>
      <Section title="Perfil">
        <Row title="Nome" hint="Aparece no rodapé da barra lateral. Fica só neste navegador.">
          <input className="field" aria-label="Nome" value={settings.name} maxLength={NAME_MAX} placeholder="O teu nome" onChange={(e) => update({ name: e.target.value })} />
        </Row>
      </Section>
      <Section title="Conta">
        <p className="muted" data-testid="profile-account">Ainda não há contas: o Sift corre num único projeto e o nome acima não sai deste navegador.</p>
      </Section>
    </>
  );
}

export function PrefsPage({ cfg }: PageProps) {
  const { settings, update, reset } = cfg;
  return (
    <>
      <Section title="Aparência">
        <Row title="Tema" hint="«Sistema» segue o do teu computador.">
          <Seg label="Tema" value={settings.theme} onChange={(theme) => update({ theme })} options={[["system", "Sistema"], ["light", "Claro"], ["dark", "Escuro"]] as const} />
        </Row>
        <Row title="Tamanho do texto" hint="Aplica-se ao texto das páginas.">
          <Seg label="Tamanho do texto" value={settings.textSize} onChange={(textSize) => update({ textSize })} options={[["small", "Pequeno"], ["normal", "Normal"], ["large", "Grande"]] as const} />
        </Row>
        <Row title="Largura da página">
          <Seg label="Largura da página" value={settings.width} onChange={(width) => update({ width })} options={[["narrow", "Estreita"], ["wide", "Larga"]] as const} />
        </Row>
      </Section>
      <Section title="Língua">
        <Row title="Língua da interface" hint="Outras línguas ainda não existem."><span data-testid="set-lang">Português (Portugal)</span></Row>
      </Section>
      <Section title="Acessibilidade">
        <Row title="Movimento" hint="«Reduzido» tira animações e transições.">
          <Seg label="Movimento" value={settings.motion} onChange={(motion) => update({ motion })} options={[["system", "Sistema"], ["reduce", "Reduzido"]] as const} />
        </Row>
        <Row title="Contraste" hint="«Alto» reforça o texto secundário e as linhas.">
          <Seg label="Contraste" value={settings.contrast} onChange={(contrast) => update({ contrast })} options={[["system", "Sistema"], ["high", "Alto"]] as const} />
        </Row>
      </Section>
      <div className="set-actions"><button type="button" className="btn" onClick={reset}>Repor aparência</button></div>
    </>
  );
}

export function KeysPage(_: PageProps) {
  return (
    <Section title="Teclado">
      <dl className="keys-list">
        {SHORTCUTS.map(([k, d]) => (<div key={k} className="keys-row"><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>))}
      </dl>
    </Section>
  );
}

/* ───────── Espaço de trabalho ───────── */

export function ServerPage({ s, apiUrl, project }: PageProps) {
  return (
    <Section title="Ligação ao servidor">
      <Row title="API"><code className="mono" data-testid="set-api">{apiUrl}</code></Row>
      <Row title="Projeto"><code className="mono" data-testid="set-project">{project}</code></Row>
      <Row title="Estado"><span data-testid="set-conn-state">{s.connection === "online" ? "Ligada" : s.connection === "connecting" ? "A ligar…" : "Sem ligação"}</span></Row>
      <Row title="Contrato" hint="A versão das regras partilhadas entre a interface e o servidor."><code className="mono">{CONTRACT_VERSION}</code></Row>
      <div className="set-actions"><button type="button" className="btn" onClick={() => void s.connect()}>Testar a ligação</button></div>
    </Section>
  );
}

export function SidebarPage({ cfg }: PageProps) {
  const { settings, update } = cfg;
  return (
    <Section title="O que aparece">
      <Row title="Mostrar páginas fixadas" hint="Fixa uma página com o alfinete que aparece ao passares o rato por cima dela."><Switch label="Mostrar páginas fixadas" checked={settings.showPinned} onChange={(showPinned) => update({ showPinned })} /></Row>
      <Row title="Mostrar contadores" hint="Propostas por rever em cada página e o total de itens e de registos."><Switch label="Mostrar contadores" checked={settings.showCounts} onChange={(showCounts) => update({ showCounts })} /></Row>
    </Section>
  );
}

export function ImportPage({ s, onImported }: PageProps) {
  const accept = useAcceptList();
  const input = useRef<HTMLInputElement | null>(null);
  const folder = useRef<HTMLInputElement | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (files: File[]) => {
    if (files.length === 0 || busy) return;
    setBusy(true);
    let ok = 0;
    try { ok = await importFiles(s, files); } finally { setBusy(false); }
    if (ok > 0) onImported();
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); void run([...e.dataTransfer.files]); };

  return (
    <>
      <Section title="Importar ficheiros" hint="Cada ficheiro vira uma página; as pastas viram pastas na barra («Pasta/Nome»). Serve para uma pasta do Obsidian ou um ZIP exportado do Notion. Nada é enviado ao modelo: só pedes propostas quando abrires a página.">
        <div className={`dropzone${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <FileUp size={26} aria-hidden="true" />
          <div>Larga aqui ficheiros ({enabledImporters().flatMap((i) => i.extensions).map((e) => `.${e}`).join(" ")})</div>
          <span className="inline-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>Escolher ficheiros</button>
            <button type="button" className="btn" disabled={busy} onClick={() => folder.current?.click()}>Escolher pasta</button>
          </span>
          <input ref={folder} type="file" multiple className="sr-only" aria-label="Pasta a importar" tabIndex={-1} {...{ webkitdirectory: "", directory: "" }} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void run(files); }} />
          <input ref={input} type="file" multiple accept={accept} className="sr-only" aria-label="Ficheiros a importar" tabIndex={-1} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void run(files); }} />
        </div>
      </Section>
      <Section title="Outros formatos" hint="Os formatos vêm de plugins que podes ligar e desligar em Plugins.">
        <div className="cards-grid">
          <div className="card-soft"><div className="card-title">PDF<span className="pill">Em breve</span></div><div className="set-hint">Extrair o texto de documentos.</div></div>
        </div>
      </Section>
    </>
  );
}

export function ExportPage({ s, project }: PageProps) {
  const exportNow = () => {
    const out = buildExport({ project, state: s.state, log: s.log, proposals: s.proposals, sources: s.sourceOrder.map((id) => s.sources[id]).filter((x) => x !== undefined), now: new Date().toISOString() });
    download(`sift-${project}-${out.exportedAt.slice(0, 10)}.json`, out);
    s.notify("Exportado: o ficheiro tem o estado, o histórico, as propostas e os textos das páginas.");
  };
  return (
    <Section title="Exportar o projeto">
      <Row title="Tudo, em JSON" hint="O estado, o histórico em cadeia, as propostas e os textos. Não recalcula nada: quem o recebe pode verificar a cadeia.">
        <button type="button" className="btn" onClick={exportNow}>Exportar (JSON)</button>
      </Row>
    </Section>
  );
}

/* ───────── Funcionalidades ───────── */

export function ModelsPage(_: PageProps) {
  return (
    <>
      <Section title="Modelos">
        <p className="muted">A interface não escolhe modelos: quem decide qual corre em cada tarefa é o servidor. O que vês em cada proposta é a prova, não a marca do modelo.</p>
        <Row title="Extração de propostas" hint="Define o servidor."><span className="locked"><Lock size={13} aria-hidden="true" /> Definido pelo servidor</span></Row>
        <Row title="Verificação do suporte" hint="Define o servidor. É sempre opinião de um modelo e aparece com selo tracejado."><span className="locked"><Lock size={13} aria-hidden="true" /> Definido pelo servidor</span></Row>
      </Section>
    </>
  );
}

const INTEGRATIONS: readonly (readonly [string, string])[] = [
  ["Notion", "Trazer páginas e devolver a prova do que decidiste"],
  ["Obsidian", "Ligação direta ao cofre (por agora importa a pasta, em Importar)"],
  ["Gmail e Calendário", "Capturar mensagens e datas como páginas"],
  ["Discord", "Capturar uma conversa para revisão"],
  ["GitHub", "Ler decisões em pedidos e issues"],
  ["Servidor MCP (só leitura)", "Deixar outros assistentes consultar o estado, sem poder escrever"],
];

export function IntegrationsPage(_: PageProps) {
  return (
    <Section title="Integrações" hint="Nenhuma está ligada. Quando existirem, só propõem: quem decide és tu.">
      <div className="cards-grid">
        {INTEGRATIONS.map(([n, d]) => (
          <div key={n} className="card-soft"><div className="card-title">{n}<span className="pill">Em breve</span></div><div className="set-hint">{d}</div></div>
        ))}
      </div>
    </Section>
  );
}

const PLUGIN_KINDS: readonly { title: string; hint: string; items: readonly (readonly [string, string, boolean])[] }[] = [
  { title: "Esquemas e modelos", hint: "O que o Sift procura numa página e quem o procura.", items: [
    ["Esquema base", "Afirmações, premissas, perguntas, decisões e relações.", true],
    ["Esquemas por projeto", "Tipos de relação à tua medida.", false],
    ["Modelos extra", "Outros modelos para ler e para verificar.", false],
  ] },
  { title: "Vistas", hint: "Maneiras de ver o que já está no estado. Só leem.", items: [
    ["Grafo", "Círculo e por tipo, com filtros e vizinhança.", true],
    ["Markdown nas páginas", "Estilo sem mudar o texto.", true],
    ["Voltar no tempo", "Ver o estado em qualquer entrada do histórico e compará-lo.", true],
  ] },
];

function ImporterSwitches() {
  const [off, setOff] = useState(() => disabledImporters());
  const toggle = (id: ImporterId, on: boolean) => { setImporterEnabled(id, on); setOff(disabledImporters()); };
  return (
    <Section title="Importadores" hint="Convertem um formato em texto. Só trazem páginas; não decidem nada. Desligado, o Sift recusa esses ficheiros e diz porquê.">
      {IMPORTERS.map((i) => (
        <Row key={i.id} title={i.name} hint={`${i.description} (${i.extensions.map((e) => `.${e}`).join(" ")})`}>
          <Switch label={`Plugin ${i.name}`} checked={!off.has(i.id)} onChange={(on) => toggle(i.id, on)} />
        </Row>
      ))}
      <div className="cards-grid">
        <div className="card-soft"><div className="card-title">PDF<span className="pill">Em breve</span></div><div className="set-hint">Precisa de uma biblioteca de leitura que ainda não está no Sift.</div></div>
      </div>
    </Section>
  );
}

export function PluginsPage(_: PageProps) {
  return (
    <>
      <Section title="Regra dos plugins" hint="Um plugin só pode propor. Nunca aceita, nunca verifica citações e nunca escreve no estado: a verificação fica sempre no código do Sift e quem decide és tu.">
        <div className="set-hint">Ainda não há plugins de terceiros. O que está marcado como incluído já faz parte do Sift.</div>
      </Section>
      <ImporterSwitches />
      {PLUGIN_KINDS.map((k) => (
        <Section key={k.title} title={k.title} hint={k.hint}>
          <div className="cards-grid">
            {k.items.map(([n, d, on]) => (
              <div key={n} className="card-soft"><div className="card-title">{n}<span className="pill">{on ? "Incluído" : "Em breve"}</span></div><div className="set-hint">{d}</div></div>
            ))}
          </div>
        </Section>
      ))}
    </>
  );
}

const PROOFS: readonly (readonly [string, string])[] = [
  ["Cada citação é verificada por código", "O código confere que a frase existe no texto da página. Não depende da opinião do modelo."],
  ["Só uma pessoa aceita", "O modelo propõe. Nada entra no estado sem uma decisão tua."],
  ["Tudo fica no histórico em cadeia", "Cada decisão fica registada numa cadeia que qualquer pessoa pode verificar."],
  ["Podes desfazer", "A última decisão pode ser desfeita enquanto o servidor o permitir."],
  ["Em lote, só o que o servidor permite", "A interface nunca decide sozinha o que pode ser aceite em conjunto."],
];

export function ProofsPage(_: PageProps) {
  return (
    <>
      <Section title="Garantias" hint="Isto não se desliga, nem com um plano nem por um administrador. Está aqui para saberes o que não podes mudar, e porquê.">
        {PROOFS.map(([t, d]) => (
          <Row key={t} title={t} hint={d}><span className="locked"><Lock size={13} aria-hidden="true" /> Sempre ativo</span></Row>
        ))}
      </Section>
      <Section title="Como ler os selos">
        <div className="seal-legend">
          <span className="seal code ok" data-seal="legend-code">Citação (código)</span>
          <span className="set-hint">Traço contínuo: confirmado por código.</span>
          <span className="seal model warn" data-seal="legend-model">Suporte (modelo)</span>
          <span className="set-hint">Traço tracejado: opinião do modelo.</span>
        </div>
      </Section>
    </>
  );
}

/* ───────── Acesso ───────── */

export function PlanPage(_: PageProps) {
  return (
    <>
      <Section title="Plano">
        <p className="muted" data-testid="set-account">O Sift ainda não tem contas nem planos: corre num único projeto. Quando existirem, aparecem aqui.</p>
      </Section>
      <Section title="O que nunca fica atrás de um plano">
        <p className="muted">Os selos, o histórico em cadeia e o desfazer fazem parte da confiança no Sift. Serão sempre iguais para toda a gente.</p>
      </Section>
    </>
  );
}

export function PrivacyPage({ s }: PageProps) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Section title="O que sai daqui">
        <p className="muted">O texto de uma página só é enviado ao modelo quando pedes «Propor» (e à verificação, se o servidor tiver uma). Guardar, ler, aceitar e exportar não falam com nenhum modelo.</p>
      </Section>
      <Section title="Onde ficam as coisas">
        <Row title="No servidor" hint="As páginas, o estado e o histórico."><span className="muted">Projeto</span></Row>
        <Row title="Neste navegador" hint="As preferências, o rascunho por capturar, a lista de páginas (só os ids) e os fixados."><span className="muted">Local</span></Row>
      </Section>
      <Section title="Recuperar">
        <Row title="Trazer as páginas do servidor" hint="Mostra de novo, neste navegador, as páginas que o servidor guardou (por exemplo, depois de esquecer ou de abrir noutro navegador).">
          <button type="button" className="btn" onClick={() => void s.recoverPages().then((n) => s.notify(n === 0 ? "Não havia páginas por trazer." : n === 1 ? "Voltou 1 página." : `Voltaram ${n} páginas.`))}>Trazer</button>
        </Row>
      </Section>
      <Section title="Zona de perigo">
        <Row title="Esquecer as páginas deste navegador" hint="Tira as páginas da barra lateral deste navegador. Não apaga nada no servidor.">
          {confirm ? (
            <span className="inline-actions">
              <button type="button" className="btn danger" onClick={() => { s.forgetPages(); setConfirm(false); s.notify("As páginas foram esquecidas neste navegador."); }}>Confirmar</button>
              <button type="button" className="btn" onClick={() => setConfirm(false)}>Cancelar</button>
            </span>
          ) : <button type="button" className="btn danger" onClick={() => setConfirm(true)}>Esquecer…</button>}
        </Row>
      </Section>
    </>
  );
}

export function ReviewPage({ cfg }: PageProps) {
  const { settings, update } = cfg;
  return (
    <Section title="Ao rever propostas" hint="Só muda o que vês e para onde vai o foco. Nunca muda o que pode ser aceite: isso decide o servidor.">
      <Row title="Abrir a seguinte depois de decidir" hint="Depois de aceitar, editar ou rejeitar, abre a próxima proposta por rever."><Switch label="Abrir a seguinte depois de decidir" checked={settings.autoAdvance} onChange={(autoAdvance) => update({ autoAdvance })} /></Row>
      <Row title="Mostrar as teclas por baixo da proposta" hint="A linha com j, k, a, e, r e u."><Switch label="Mostrar as teclas por baixo da proposta" checked={settings.keyHints} onChange={(keyHints) => update({ keyHints })} /></Row>
    </Section>
  );
}

export function DeveloperPage({ apiUrl, project, s }: PageProps) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(apiUrl); setCopied(true); } catch { s.notify("Não consegui copiar. Seleciona o endereço e copia à mão."); }
  };
  return (
    <>
      <Section title="Ligação" hint="Para quem constrói em cima do Sift. Só leitura.">
        <Row title="Endereço da API"><span className="inline-actions"><code className="mono">{apiUrl}</code><button type="button" className="btn" onClick={() => void copy()}>{copied ? "Copiado" : "Copiar"}</button></span></Row>
        <Row title="Projeto"><code className="mono">{project}</code></Row>
        <Row title="Versão do contrato"><code className="mono">{CONTRACT_VERSION}</code></Row>
      </Section>
      <Section title="Rotas" hint="As que o contrato define nesta versão.">
        <ul className="routes" data-testid="routes">
          {Object.entries(Routes).map(([name, route]) => (<li key={name}><span className="routes-name">{name}</span><code className="mono">{route}</code></li>))}
        </ul>
      </Section>
    </>
  );
}

const TIERS: readonly { name: string; blurb: string; items: readonly string[] }[] = [
  { name: "Free", blurb: "O Sift é grátis. Tudo o que é preciso para provar e decidir.", items: ["Capturar páginas, rever e aceitar propostas", "Selos, histórico em cadeia e desfazer", "Uma amostra diária das funcionalidades pagas (a decidir)"] },
  { name: "Pro", blurb: "Acrescenta funcionalidades ao que já é grátis.", items: ["Tudo do Free", "Funcionalidades extra (a decidir quais)", "Mais leituras e análises por dia", "Mais integrações"] },
  { name: "Pro Max", blurb: "Para quem vive dentro do Sift: ainda mais funcionalidades.", items: ["Tudo do Pro", "Limites muito mais altos", "Dependências, impacto e contradições quando algo muda"] },
];

export function UpgradePage(_: PageProps) {
  return (
    <>
      <p className="alert warn" data-testid="plans-note">O Sift é grátis. Os planos pagos acrescentam funcionalidades, mas ainda não estão à venda: os nomes e o conteúdo podem mudar, e os preços ainda não estão definidos.</p>
      <div className="tiers">
        {TIERS.map((t) => (
          <div key={t.name} className="tier" data-testid={`tier-${t.name}`}>
            <div className="tier-name">{t.name}</div>
            <div className="set-hint">{t.blurb}</div>
            <div className="tier-price">{t.name === "Free" ? "Grátis" : "Preço a definir"}</div>
            <button type="button" className="btn" disabled>{t.name === "Free" ? "O que tens" : "Em breve"}</button>
            <ul className="tier-list">{t.items.map((i) => (<li key={i}><Check size={14} aria-hidden="true" />{i}</li>))}</ul>
          </div>
        ))}
      </div>
      <Section title="Sempre igual, em qualquer plano">
        <p className="muted">Os selos, o histórico em cadeia e o desfazer não ficam atrás de um plano.</p>
      </Section>
      <Section title="Mais tarde">
        <p className="muted">Business (por pessoa) e Enterprise (por contacto) só chegam depois do lançamento.</p>
      </Section>
    </>
  );
}

export type PageEntry = { id: PageId; group: string; title: string; subtitle: string; keywords: string; render: (p: PageProps) => ReactElement };
export type PageId = "review" | "developer" | "upgrade" | "profile" | "prefs" | "keys" | "server" | "sidebar" | "import" | "export" | "models" | "integrations" | "plugins" | "proofs" | "plan" | "privacy";
