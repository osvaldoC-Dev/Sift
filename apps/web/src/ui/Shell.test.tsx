import { describe, it, expect, beforeEach, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CONTRACT_VERSION, Routes, type StateView } from "@sift/contract";
import { App } from "./App";
import { buildExport } from "./exportState";
import { createClient } from "../api/client";
import { realTransport } from "../test/realApi";

function setup() {
  const real = realTransport();
  const client = createClient(real.transport, "local");
  render(<App client={client} apiUrl="http://api.test:8787" project="local" />);
  return { ...real, client };
}
type User = ReturnType<typeof userEvent.setup>;
/** Abre as Definições como uma pessoa: pelo chip da conta. Opcionalmente salta para uma página das definições. */
const openSettings = async (user: User, page?: string) => {
  await user.click(await screen.findByRole("button", { name: "Menu da conta" }));
  await user.click(await screen.findByRole("menuitem", { name: /Definições/ }));
  const dlg = await screen.findByRole("dialog", { name: "Definições" });
  if (page) await user.click(within(dlg).getByRole("button", { name: page }));
  return dlg;
};
async function capturePage(user: ReturnType<typeof userEvent.setup>, title: string, text: string) {
  await user.type(await screen.findByLabelText("Título"), title);
  await user.click(screen.getByLabelText("Texto da página"));
  await user.paste(text);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("style");
});

describe("definições: aparência", () => {
  it("o tema escolhido aplica-se ao documento e fica guardado; «Sistema» volta ao do computador", async () => {
    const user = userEvent.setup();
    setup();
    await openSettings(user);
    await user.click(screen.getByRole("radio", { name: "Escuro" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("sift.settings")).toContain('"theme":"dark"');
    await user.click(screen.getByRole("radio", { name: "Claro" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(within(screen.getByRole("radiogroup", { name: "Tema" })).getByRole("radio", { name: "Sistema" }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("tamanho do texto e largura da página mudam as variáveis; «Repor» devolve os valores por omissão", async () => {
    const user = userEvent.setup();
    setup();
    await openSettings(user);
    await user.click(screen.getByRole("radio", { name: "Grande" }));
    await user.click(screen.getByRole("radio", { name: "Larga" }));
    expect(document.documentElement.style.getPropertyValue("--body-size")).toBe("18px");
    expect(document.documentElement.style.getPropertyValue("--paper-width")).toBe("980px");
    await user.click(screen.getByRole("button", { name: "Repor aparência" }));
    expect(document.documentElement.style.getPropertyValue("--body-size")).toBe("16px");
    expect(screen.getByRole("radio", { name: "Normal" })).toHaveAttribute("aria-checked", "true");
  });

  it("preferências estragadas no armazenamento não partem a app", async () => {
    window.localStorage.setItem("sift.settings", '{"theme":"neon","textSize":42}');
    const user = userEvent.setup();
    setup();
    await openSettings(user);
    expect(within(screen.getByRole("radiogroup", { name: "Tema" })).getByRole("radio", { name: "Sistema" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("definições: ligação, conta e dados", () => {
  it("mostra a API, o projeto e a versão do contrato", async () => {
    const user = userEvent.setup();
    setup();
    await openSettings(user, "Servidor");
    expect(screen.getByTestId("set-api")).toHaveTextContent("http://api.test:8787");
    expect(screen.getByTestId("set-project")).toHaveTextContent("local");
    expect(screen.getByText(CONTRACT_VERSION)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("set-conn-state")).toHaveTextContent("Ligada"));
  });

  it("não inventa planos nem contas: diz que ainda não existem", async () => {
    const user = userEvent.setup();
    setup();
    const dlg = await openSettings(user, "Plano e uso");
    expect(screen.getByTestId("set-account")).toHaveTextContent("ainda não tem contas nem planos");
    expect(within(dlg.querySelector("main") as HTMLElement).queryByText(/Pro Max|Business|Upgrade/)).toBeNull();
  });

  it("exportar entrega o que o servidor devolveu, sem recalcular", async () => {
    const user = userEvent.setup();
    const created: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { created.push(b); return "blob:x"; }, revokeObjectURL: () => {} }));
    setup();
    await capturePage(user, "Ata", "Decidimos lançar o piloto em março.");
    await openSettings(user, "Exportar");
    await user.click(screen.getByRole("button", { name: "Exportar (JSON)" }));
    expect(created).toHaveLength(1);
    const out = JSON.parse(await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(created[0]!); }));
    expect(out.format).toBe("sift-export");
    expect(out.contractVersion).toBe(CONTRACT_VERSION);
    expect(out.sources).toHaveLength(1);
    expect(out.sources[0].text).toContain("Decidimos lançar o piloto");
    vi.unstubAllGlobals();
  });

  it("buildExport é puro e copia o headHash do servidor (não o recalcula)", () => {
    const state: StateView = { items: [], relations: [], headHash: "f".repeat(64), canUndo: false };
    const out = buildExport({ project: "p", state, log: [], proposals: [], sources: [], now: "2026-11-29T10:00:00Z" });
    expect(out.state?.headHash).toBe("f".repeat(64));
    expect(out.exportedAt).toBe("2026-11-29T10:00:00Z");
  });

  it("«Esquecer» tira as páginas deste navegador e NÃO apaga nada no servidor (pede confirmação)", async () => {
    const user = userEvent.setup();
    const { client } = setup();
    await capturePage(user, "Ata", "Decidimos lançar o piloto em março.");
    const id = (JSON.parse(window.localStorage.getItem("sift.pages") ?? "[]") as string[])[0]!;
    await openSettings(user, "Privacidade e dados");
    await user.click(screen.getByRole("button", { name: "Esquecer…" }));
    expect(JSON.parse(window.localStorage.getItem("sift.pages") ?? "[]")).toHaveLength(1); // ainda não confirmou
    await user.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(JSON.parse(window.localStorage.getItem("sift.pages") ?? "[]")).toEqual([]);
    expect(within(screen.getByRole("navigation")).getByText("Ainda não há páginas.")).toBeInTheDocument();
    await expect(client.getSource(id)).resolves.toMatchObject({ id });
  });
});

describe("pesquisa (Ctrl+K)", () => {
  it("abre com Ctrl+K, filtra sem ligar a acentos e salta para o Estado", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByLabelText("Texto da página");
    await user.keyboard("{Control>}k{/Control}");
    const dlg = await screen.findByRole("dialog", { name: "Procurar" });
    await user.type(within(dlg).getByLabelText("Procurar"), "estado");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Estado", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("encontra uma página por «reuniao» mesmo escrita «Reunião» e abre-a", async () => {
    const user = userEvent.setup();
    setup();
    await capturePage(user, "Reunião", "Decidimos lançar o piloto em março.");
    await openSettings(user);
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog", { name: "Procurar" });
    await user.keyboard("reuniao");
    const opt = await screen.findByRole("option", { name: /Reunião/ });
    await user.click(opt);
    expect(await screen.findByTestId("source-text")).toBeInTheDocument();
  });

  it("Esc fecha sem navegar; sem resultados diz «Nada encontrado»", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByLabelText("Texto da página");
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog", { name: "Procurar" });
    await user.keyboard("zzzzqqq");
    expect(screen.getByText("Nada encontrado.")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("definições: ecrã inteiro, pesquisa e atalhos", () => {
  it("Ctrl+, abre e Esc fecha; por baixo, a página não responde às teclas das propostas", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByLabelText("Texto da página");
    await user.keyboard("{Control>},{/Control}");
    const dlg = await screen.findByRole("dialog", { name: "Definições" });
    expect(within(dlg).getByRole("heading", { name: "Preferências", level: 1 })).toBeInTheDocument();
    expect(screen.queryByLabelText("Texto da página")).toBeNull(); // a página sai de cena enquanto as definições estão abertas
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Definições" })).toBeNull();
    expect(await screen.findByLabelText("Texto da página")).toBeInTheDocument();
  });

  it("Esc na pesquisa (Ctrl+K) fecha só a pesquisa: as Definições continuam abertas", async () => {
    const user = userEvent.setup();
    setup();
    await openSettings(user);
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog", { name: "Procurar" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Procurar" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Definições" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Definições" })).toBeNull();
  });

  it("a pesquisa filtra as secções sem ligar a acentos e diz «Nada encontrado»", async () => {
    const user = userEvent.setup();
    setup();
    const dlg = await openSettings(user);
    const nav = within(dlg).getByRole("group", { name: "Secções das definições" });
    expect(within(nav).getAllByRole("button")).toHaveLength(16);
    await user.type(within(dlg).getByLabelText("Procurar nas definições"), "ligacao");
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["Servidor"]);
    await user.clear(within(dlg).getByLabelText("Procurar nas definições"));
    await user.type(within(dlg).getByLabelText("Procurar nas definições"), "zzzqqq");
    expect(within(nav).getByText("Nada encontrado.")).toBeInTheDocument();
  });

  it("movimento e contraste vão para o documento; «Repor aparência» não apaga o nome", async () => {
    const user = userEvent.setup();
    setup();
    const dlg = await openSettings(user, "Perfil");
    await user.type(within(dlg).getByLabelText("Nome"), "Osvaldo");
    await user.click(within(dlg).getByRole("button", { name: "Preferências" }));
    await user.click(within(dlg).getByRole("radio", { name: "Reduzido" }));
    await user.click(within(dlg).getByRole("radio", { name: "Alto" }));
    expect(document.documentElement.dataset.motion).toBe("reduce");
    expect(document.documentElement.dataset.contrast).toBe("high");
    await user.click(within(dlg).getByRole("button", { name: "Repor aparência" }));
    expect(document.documentElement.dataset.motion).toBeUndefined();
    expect(document.documentElement.dataset.contrast).toBeUndefined();
    expect(JSON.parse(window.localStorage.getItem("sift.settings") ?? "{}").name).toBe("Osvaldo");
  });

  it("o chip da conta mostra o nome escolhido e diz «Sem plano» (não inventa um)", async () => {
    window.localStorage.setItem("sift.settings", JSON.stringify({ name: "Osvaldo" }));
    const user = userEvent.setup();
    setup();
    const chip = await screen.findByRole("button", { name: "Menu da conta" });
    expect(chip).toHaveTextContent("Osvaldo");
    expect(chip).toHaveTextContent("Sem plano");
    await user.click(chip);
    expect(screen.getByRole("menu", { name: "Conta" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("«Provas» só tem garantias bloqueadas: nada que se possa desligar", async () => {
    const user = userEvent.setup();
    setup();
    const dlg = await openSettings(user, "Provas");
    expect(within(dlg).getAllByText("Sempre ativo")).toHaveLength(5);
    expect(within(dlg).queryAllByRole("switch")).toHaveLength(0);
    expect(within(dlg).queryAllByRole("checkbox")).toHaveLength(0);
    expect(within(dlg).getByText("Cada citação é verificada por código")).toBeInTheDocument();
  });

  it("«Integrações» mostra só «Em breve»: nenhum botão finge ligar", async () => {
    const user = userEvent.setup();
    setup();
    const dlg = await openSettings(user, "Integrações");
    expect(within(dlg).getAllByText("Em breve")).toHaveLength(6);
    const main = dlg.querySelector("main") as HTMLElement;
    expect(within(main).queryAllByRole("button")).toHaveLength(0);
  });
});

describe("barra lateral: fixadas", () => {
  it("fixar tira a página de «Páginas», põe-na em «Fixadas» e guarda só o id; desligar «fixadas» devolve-a à lista", async () => {
    const user = userEvent.setup();
    setup();
    await capturePage(user, "Ata", "Decidimos lançar o piloto em março.");
    await user.click(screen.getByRole("button", { name: "Nova página" }));
    await capturePage(user, "Plano", "A equipa entrega o relatório até sexta.");
    const nav = screen.getByRole("navigation");
    await user.click(within(nav).getByRole("button", { name: "Fixar a página Ata" }));
    expect(within(within(nav).getByRole("list", { name: "Páginas fixadas" })).getByText("Ata")).toBeInTheDocument();
    expect(within(within(nav).getByRole("list", { name: "Páginas" })).queryByText("Ata")).toBeNull();
    const ids = JSON.parse(window.localStorage.getItem("sift.pins") ?? "[]") as string[];
    expect(ids).toHaveLength(1);
    const dlg = await openSettings(user, "Barra lateral");
    await user.click(within(dlg).getByRole("switch", { name: "Mostrar páginas fixadas" }));
    await user.keyboard("{Escape}");
    expect(within(screen.getByRole("navigation")).queryByRole("list", { name: "Páginas fixadas" })).toBeNull();
    expect(within(within(screen.getByRole("navigation")).getByRole("list", { name: "Páginas" })).getByText("Ata")).toBeInTheDocument();
  });
});

describe("importar ficheiros", () => {
  it("cada ficheiro de texto vira uma página; o resto é ignorado e a pessoa é avisada", async () => {
    const user = userEvent.setup({ applyAccept: false });
    setup();
    const dlg = await openSettings(user, "Importar");
    const md = new File(["Decidimos lançar o piloto em março."], "Ata.md", { type: "text/markdown" });
    const pdf = new File(["%PDF-1.4"], "relatorio.pdf", { type: "application/pdf" });
    await user.upload(within(dlg).getByLabelText("Ficheiros a importar"), [md, pdf]);
    expect(await screen.findByTestId("source-text")).toHaveTextContent("Decidimos lançar o piloto");
    expect(screen.queryByRole("dialog", { name: "Definições" })).toBeNull();
    expect(await screen.findByText(/Importada 1 página\. Ignorado \(formato sem plugin ligado\): relatorio\.pdf/)).toBeInTheDocument();
    expect(within(within(screen.getByRole("navigation")).getByRole("list", { name: "Páginas" })).getByText("Ata")).toBeInTheDocument();
  });
});

const TEXT2 = "Decidimos lançar o piloto em março. Qual é o orçamento aprovado para o piloto? A escola tem 400 alunos.";
async function captureAndExtract(user: User) {
  await user.type(await screen.findByLabelText("Título"), "Ata");
  await user.click(screen.getByLabelText("Texto da página"));
  await user.paste(TEXT2);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
  const panel = await waitFor(() => { const a = document.querySelector<HTMLElement>("aside.panel"); if (!a) throw new Error("sem painel"); return a; });
  await user.click(within(panel).getByRole("button", { name: "Propor" }));
  await waitFor(() => expect(document.querySelectorAll(".pcard").length).toBeGreaterThan(1));
}

describe("barra lateral: atalhos e upgrade", () => {
  it("«Importar ficheiros» é um atalho direto: abre o seletor, sem passar pelas definições, e leva à página importada", async () => {
    const user = userEvent.setup({ applyAccept: false });
    setup();
    const picker = screen.getByTestId("quick-import") as HTMLInputElement;
    const opened = vi.spyOn(picker, "click");
    await user.click(await screen.findByRole("button", { name: "Importar ficheiros" }));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Definições" })).toBeNull();
    await user.upload(picker, [new File(["Decidimos lançar o piloto em março."], "Ata.md", { type: "text/markdown" }), new File(["x"], "foto.png", { type: "image/png" })]);
    expect(await screen.findByTestId("source-text")).toHaveTextContent("Decidimos lançar o piloto");
    expect(await screen.findByText(/Importada 1 página\. Ignorado \(formato sem plugin ligado\): foto\.png/)).toBeInTheDocument();
  });

  it("a barra mostra só o nome «Sift», sem logótipo; «Integrações» (menu da conta) continua a abrir as definições", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole("button", { name: "Menu da conta" });
    expect(document.querySelector(".wordmark")!.textContent).toBe("Sift");
    expect(document.querySelector(".logo")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Menu da conta" }));
    await user.click(await screen.findByRole("menuitem", { name: "Integrações" }));
    expect(within(await screen.findByRole("dialog", { name: "Definições" })).getByRole("heading", { name: "Integrações", level: 1 })).toBeInTheDocument();
  });

  it("«Grafo» abre pela barra e, sem nada aceite, diz-o em vez de desenhar", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Grafo" }));
    expect(await screen.findByTestId("graph-empty")).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Grafo" })).toBeInTheDocument();
  });

  it("a barra está por secções (Espaço de trabalho, Conhecimento, Fluxo) e não tem atalhos soltos para Integrações", async () => {
    setup();
    const nav = await screen.findByRole("navigation");
    for (const h of ["Espaço de trabalho", "Conhecimento", "Fluxo"]) expect(within(nav).getByText(h)).toBeInTheDocument();
    for (const b of ["Visão geral", "Grafo", "Estado", "Histórico", "Rever"]) expect(within(nav).getByRole("button", { name: new RegExp(`^${b}`) })).toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: "Integrações" })).toBeNull();
  });

  it("«Rever» mostra a fila de todas as páginas, com o total na barra, e abrir uma proposta leva à frase na página", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: /^Rever/ }));
    expect(await screen.findByTestId("review-count")).toHaveTextContent("Nada à espera de decisão.");
    await user.click(screen.getByRole("button", { name: "Nova página" }));
    await captureAndExtract(user);
    const pending = document.querySelectorAll(".pcard").length;
    const btn = within(screen.getByRole("navigation")).getByRole("button", { name: /^Rever/ });
    expect(btn).toHaveTextContent(String(pending));
    await user.click(btn);
    expect(await screen.findByTestId("review-count")).toHaveTextContent(`${pending} propostas à espera`);
    const rows = within(screen.getByRole("region", { name: "Ata" })).getAllByRole("button");
    expect(rows).toHaveLength(pending);
    await user.click(rows[1]!);
    expect(await screen.findByTestId("source-text")).toBeInTheDocument();
    expect(document.querySelector(".pcard.open")).toHaveTextContent(rows[1]!.textContent!.replace(/^[^A-Za-zÀ-ú]*(Afirmação|Pergunta|Decisão|Premissa|Relação)/, "").replace(/provisória$/, "").trim());
  });

  it("«Mostrar contadores» desligado tira os números da barra (Rever, páginas)", async () => {
    const user = userEvent.setup();
    setup();
    await captureAndExtract(user);
    const rever = () => within(screen.getByRole("navigation")).getByRole("button", { name: /^Rever/ });
    expect(rever()).toHaveTextContent(/\d/);
    const dlg = await openSettings(user, "Barra lateral");
    await user.click(within(dlg).getByRole("switch", { name: "Mostrar contadores" }));
    await user.keyboard("{Escape}");
    expect(rever()).not.toHaveTextContent(/\d/);
    expect(rever()).toHaveTextContent("Rever");
  });

  it("«Visão geral» mostra só números do servidor: páginas, por rever, estado e histórico", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Visão geral" }));
    expect(await screen.findByTestId("ov-pages")).toHaveTextContent("0");
    expect(screen.getByTestId("ov-nothing")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nova página" }));
    await captureAndExtract(user);
    const pending = document.querySelectorAll(".pcard").length;
    await user.keyboard("r"); // rejeita uma: entra no histórico
    await waitFor(() => expect(document.querySelectorAll(".pcard").length).toBe(pending - 1));
    await user.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Visão geral" }));
    expect(await screen.findByTestId("ov-pages")).toHaveTextContent("1");
    expect(screen.getByTestId("ov-pending")).toHaveTextContent(String(pending - 1));
    expect(screen.getByTestId("ov-log")).not.toHaveTextContent(/^0/);
    const rowBtn = within(screen.getByTestId("ov-pages-list")).getByRole("button", { name: /Ata/ });
    await user.click(rowBtn);
    expect(await screen.findByTestId("source-text")).toBeInTheDocument();
  });

  it("«Fazer upgrade» (menu da conta e definições) mostra os planos previstos e NÃO deixa comprar nada", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Menu da conta" }));
    await user.click(await screen.findByRole("menuitem", { name: /Fazer upgrade/ }));
    const dlg = await screen.findByRole("dialog", { name: "Definições" });
    expect(within(dlg).getByRole("heading", { name: "Fazer upgrade", level: 1 })).toBeInTheDocument();
    expect(within(dlg).getByTestId("plans-note")).toHaveTextContent("O Sift é grátis");
    expect(within(dlg).getByTestId("plans-note")).toHaveTextContent("ainda não estão à venda");
    for (const n of ["Free", "Pro", "Pro Max"]) {
      const tier = within(dlg).getByTestId(`tier-${n}`);
      expect(within(tier).getByRole("button", { name: n === "Free" ? "O que tens" : "Em breve" })).toBeDisabled();
      expect(tier).toHaveTextContent(n === "Free" ? "Grátis" : "Preço a definir");
    }
    expect(dlg.textContent ?? "").not.toMatch(/[€$]|USD|Kz|\/\s*m[eê]s/);
  });
});

describe("definições: revisão e programador", () => {
  it("«Abrir a seguinte depois de decidir» liga e desliga o avanço; as teclas por baixo também se escondem", async () => {
    const user = userEvent.setup();
    setup();
    await captureAndExtract(user);
    const ensureOpen = async () => { if (!document.querySelector(".pcard.open")) await user.click(document.querySelector<HTMLElement>(".pcard-main") as HTMLElement); };
    await ensureOpen();
    expect(document.querySelector(".pcard.open .keys")).not.toBeNull();
    await user.keyboard("r");
    await waitFor(() => expect(document.querySelector(".pcard.open")).not.toBeNull()); // por omissão avança

    const dlg = await openSettings(user, "Revisão");
    await user.click(within(dlg).getByRole("switch", { name: "Abrir a seguinte depois de decidir" }));
    await user.click(within(dlg).getByRole("switch", { name: "Mostrar as teclas por baixo da proposta" }));
    await user.keyboard("{Escape}");
    await ensureOpen();
    expect(document.querySelector(".pcard.open")).not.toBeNull();
    expect(document.querySelector(".pcard.open .keys")).toBeNull();
    const before = document.querySelectorAll(".pcard").length;
    await user.keyboard("r");
    await waitFor(() => expect(document.querySelector(".pcard.open")).toBeNull()); // já não avança
    expect(before).toBeGreaterThan(0);
  });

  it("«Programador» lista exatamente as rotas do contrato", async () => {
    const user = userEvent.setup();
    setup();
    const dlg = await openSettings(user, "Programador");
    const items = within(within(dlg).getByTestId("routes")).getAllByRole("listitem");
    expect(items).toHaveLength(Object.keys(Routes).length);
    expect(dlg).toHaveTextContent("POST /projects/:projectId/proposals/:proposalId/decision");
    expect(dlg).toHaveTextContent(CONTRACT_VERSION);
  });

  it("pastas na barra: «Pasta/Nome» cria a pasta; fecha e abre; a página continua a abrir", async () => {
    const user = userEvent.setup();
    setup();
    await capturePage(user, "Reuniões/Março/Ata", "Decidimos lançar o piloto em março.");
    const pasta = await screen.findByRole("button", { name: "Pasta Reuniões" });
    expect(pasta).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Pasta Março" })).toBeInTheDocument();
    const ata = screen.getByRole("button", { name: "Ata" });
    expect(ata).toHaveAttribute("aria-current", "page");
    await user.click(pasta);
    expect(pasta).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Ata" })).toBeNull();
    await user.click(pasta);
    expect(screen.getByRole("button", { name: "Ata" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fixar a página Reuniões/Março/Ata" })).toBeInTheDocument();
  });

  it("Plugins: botão na barra abre a página; o que existe diz «Incluído», o resto «Em breve», e a regra está escrita", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Plugins" }));
    const dlg = await screen.findByRole("dialog", { name: "Definições" });
    expect(within(dlg).getByRole("heading", { name: "Plugins", level: 1 })).toBeInTheDocument();
    expect(within(dlg).getByText(/Um plugin só pode propor/)).toBeInTheDocument();
    expect(within(dlg).getAllByText("Incluído").length).toBeGreaterThanOrEqual(3);
    expect(within(dlg).getAllByText("Em breve").length).toBeGreaterThanOrEqual(3);
    expect(within(dlg).getAllByRole("switch")).toHaveLength(5); // os importadores são plugins reais: ligam-se e desligam-se
  });

  it("Plugins: desligar o Word persiste, o seletor deixa de aceitar .docx, e voltar a ligar repõe", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Plugins" }));
    const dlg = await screen.findByRole("dialog", { name: "Definições" });
    const sw = within(dlg).getByRole("switch", { name: "Plugin Word (.docx)" });
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(within(dlg).getByRole("switch", { name: "Plugin Word (.docx)" })).not.toBeChecked();
    expect(window.localStorage.getItem("sift.plugins.off")).toBe('["docx"]');
    expect(document.querySelector<HTMLInputElement>('[data-testid="quick-import"]')!.accept).not.toContain(".docx");
    await user.click(within(dlg).getByRole("switch", { name: "Plugin Word (.docx)" }));
    expect(document.querySelector<HTMLInputElement>('[data-testid="quick-import"]')!.accept).toContain(".docx");
  });

  it("telemóvel: a barra começa fechada, abre como gaveta com fundo e fecha ao escolher uma vista", async () => {
    const user = userEvent.setup();
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("720"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    try {
      setup();
      await screen.findByLabelText("Texto da página");
      expect(screen.queryByRole("navigation")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Mostrar a barra lateral" }));
      expect(screen.getByTestId("sb-backdrop")).toBeInTheDocument();
      await user.click(within(screen.getByRole("navigation")).getByRole("button", { name: /^Estado/ }));
      expect(await screen.findByRole("heading", { name: "Estado", level: 1 })).toBeInTheDocument();
      expect(screen.queryByRole("navigation")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Mostrar a barra lateral" }));
      await user.click(screen.getByTestId("sb-backdrop"));
      expect(screen.queryByRole("navigation")).toBeNull();
    } finally { window.matchMedia = original; }
  });

  it("importar uma pasta: as subpastas viram pastas na barra", async () => {
    const user = userEvent.setup({ applyAccept: false });
    setup();
    const dlg = await openSettings(user, "Importar");
    const f1 = new File(["Decidimos lançar o piloto."], "Ata.md", { type: "text/markdown" });
    const f2 = new File(["Qual é o orçamento?"], "Duvidas.md", { type: "text/markdown" });
    Object.defineProperty(f1, "webkitRelativePath", { value: "Cofre/Reuniões/Ata.md" });
    Object.defineProperty(f2, "webkitRelativePath", { value: "Cofre/Duvidas.md" });
    await user.upload(within(dlg).getByLabelText("Pasta a importar"), [f1, f2]);
    expect(await screen.findByText(/Importadas 2 páginas\./)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Pasta Cofre" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pasta Reuniões" })).toBeInTheDocument();
  });

  it("nova versão: o texto muda, a anterior fica intacta e ligada; sem mudanças não se guarda; cancelar volta à página", async () => {
    const user = userEvent.setup();
    const { client } = setup();
    await capturePage(user, "Ata", "Decidimos lançar o piloto em março.");
    await user.click(screen.getByRole("button", { name: "Nova versão" }));
    expect(screen.getByLabelText("Título")).toBeDisabled();
    expect(screen.getByTestId("version-note")).toHaveTextContent("Nova versão de «Ata»");
    expect(screen.getByRole("button", { name: "Guardar versão" })).toBeDisabled(); // ainda não mudaste nada
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByTestId("source-text")).toHaveTextContent("Decidimos lançar o piloto em março.");

    await user.click(screen.getByRole("button", { name: "Nova versão" }));
    const body = screen.getByLabelText("Texto da página");
    await user.click(body);
    await user.keyboard("{Control>}{End}{/Control}");
    await user.paste(" Orçamento: 5000.");
    await user.click(screen.getByRole("button", { name: "Guardar versão" }));
    expect(await screen.findByText(/Orçamento: 5000\./)).toBeInTheDocument();
    expect(await screen.findByTestId("version-info")).toHaveTextContent("Versão 2");
    const all = await client.listSources();
    expect(all.filter((x) => x.name === "Ata").map((x) => x.version)).toEqual([1, 2]);
    await user.click(screen.getByRole("button", { name: "ver a versão anterior" }));
    expect(await screen.findByTestId("source-text")).toHaveTextContent(/^Decidimos lançar o piloto em março\.$/);
  });

  it("esquecer as páginas e trazê-las de volta do servidor", async () => {
    const user = userEvent.setup();
    setup();
    await capturePage(user, "Ata", "Decidimos lançar o piloto em março.");
    let dlg = await openSettings(user, "Privacidade e dados");
    await user.click(within(dlg).getByRole("button", { name: "Esquecer…" }));
    await user.click(within(dlg).getByRole("button", { name: "Confirmar" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Ata" })).toBeNull();
    dlg = await openSettings(user, "Privacidade e dados");
    await user.click(within(dlg).getByRole("button", { name: "Trazer" }));
    expect(await screen.findByText("Voltou 1 página.")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("button", { name: "Ata" })).toBeInTheDocument();
    await user.click(within(await openSettings(user, "Privacidade e dados")).getByRole("button", { name: "Trazer" }));
    expect(await screen.findByText("Não havia páginas por trazer.")).toBeInTheDocument();
  });

  it("num navegador novo (sem nada guardado) as páginas do servidor aparecem sozinhas", async () => {
    const user = userEvent.setup();
    const { client } = setup();
    await capturePage(user, "Reuniões/Ata", "Decidimos lançar o piloto em março.");
    cleanup();
    window.localStorage.clear();
    render(<App client={client} apiUrl="http://api.test:8787" project="local" />);
    expect(await screen.findByRole("button", { name: "Pasta Reuniões" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ata" })).toBeInTheDocument();
  });
});
