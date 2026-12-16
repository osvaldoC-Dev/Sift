import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { StateView } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { GraphView, GRAPH_LIMIT } from "./Graph";

type Item = StateView["items"][number];
type Rel = StateView["relations"][number];

const SRC = { id: "s1", name: "Ata", text: "Decidimos lançar o piloto em março. A escola tem 400 alunos.", contentHash: "h" };
const item = (id: string, type: Item["type"], text: string, evidence: Item["evidence"] = []): Item => ({ id, type, text, sourceIds: evidence.map((e) => e.sourceId), evidence });
const rel = (id: string, kind: string, from: string, to: string): Rel => ({ id, kind, from, to });

/** Só o que a vista lê; o resto da app não entra aqui. */
function fake(items: Item[], relations: Rel[], sources: Record<string, typeof SRC> = { s1: SRC }) {
  return { state: { items, relations, headHash: null, canUndo: false }, sources } as unknown as Sift;
}
function setup(s: Sift, onOpenSource = vi.fn()) {
  const r = render(<GraphView s={s} sidebarOpen onToggleSidebar={() => undefined} onOpenSource={onOpenSource} />);
  return { ...r, onOpenSource };
}
const ev = { sourceId: "s1", quote: "Decidimos lançar o piloto em março.", start: 0, end: 35 };

describe("Grafo «Tudo» (G1–G14)", () => {
  it("G1/G3 os nós são os itens e as arestas são as relações, com o `kind` em bruto", () => {
    const { container } = setup(fake([item("a", "claim", "A"), item("b", "decision", "B"), item("c", "question", "C")], [rel("r1", "tensiona", "a", "b"), rel("r2", "bloqueia", "b", "c")]));
    expect(container.querySelectorAll("[data-node]")).toHaveLength(3);
    expect(container.querySelectorAll("[data-edge]")).toHaveLength(2);
    const list = within(screen.getByTestId("graph-relations"));
    expect(list.getByText("tensiona")).toBeInTheDocument();
    expect(list.getByText("bloqueia")).toBeInTheDocument();
  });

  it("G2 uma relação para um item que não existe NÃO se desenha e aparece em «Relações sem item»", () => {
    const { container } = setup(fake([item("a", "claim", "A")], [rel("r1", "tensiona", "a", "fantasma")]));
    expect(container.querySelectorAll("[data-edge]")).toHaveLength(0);
    expect(within(screen.getByTestId("graph-dangling")).getByText(/a → fantasma/)).toBeInTheDocument();
  });

  it("G4/G12 o tipo manda no nó (atributo, cor e letra) e nada mais", () => {
    const { container } = setup(fake([item("a", "decision", "A"), item("b", "question", "B")], []));
    const a = container.querySelector("[data-node='a']")!;
    expect(a.getAttribute("data-type")).toBe("decision");
    expect(a.classList.contains("t-decision")).toBe(true);
    expect(a.textContent).toContain("D");
    expect(container.querySelector("[data-node='b']")!.textContent).toContain("?");
  });

  it("G5/G6 escolher um nó mostra o texto, a evidência com a fonte e as relações dos dois lados", async () => {
    const user = userEvent.setup();
    const { container } = setup(fake([item("a", "claim", "Lançamos em março", [ev]), item("b", "decision", "Adiar tudo"), item("c", "question", "Que orçamento?")], [rel("r1", "tensiona", "a", "b"), rel("r2", "responde", "c", "a")]));
    await user.click(container.querySelector("[data-node='a']")!);
    const panel = within(screen.getByTestId("graph-panel"));
    expect(panel.getByText("Lançamos em março")).toBeInTheDocument();
    expect(panel.getByText("Decidimos lançar o piloto em março.")).toBeInTheDocument(); // a frase marcada
    expect(panel.getByText("Ata")).toBeInTheDocument();
    const rels = panel.getByRole("list", { name: "Relações deste item" });
    expect(within(rels).getByText(/→ Adiar tudo/)).toBeInTheDocument();
    expect(within(rels).getByText(/← Que orçamento\?/)).toBeInTheDocument();
  });

  it("G7 «Abrir na página» leva à fonte; se a fonte não está carregada, diz-o", async () => {
    const user = userEvent.setup();
    const { container, onOpenSource } = setup(fake([item("a", "claim", "A", [ev]), item("b", "claim", "B", [{ ...ev, sourceId: "s9" }])], []));
    await user.click(container.querySelector("[data-node='a']")!);
    await user.click(screen.getByRole("button", { name: "Abrir «Ata» na página" }));
    expect(onOpenSource).toHaveBeenCalledWith("s1");
    await user.click(container.querySelector("[data-node='b']")!);
    expect(screen.getByText("A fonte não está carregada neste navegador.")).toBeInTheDocument();
  });

  it("G8 sem itens: mensagem honesta e nenhum desenho; um item sem relações é só um nó", () => {
    const r = setup(fake([], []));
    expect(screen.getByTestId("graph-empty")).toBeInTheDocument();
    expect(r.container.querySelector("svg")).toBeNull();
    r.unmount();
    const solo = setup(fake([item("a", "claim", "A")], []));
    expect(solo.container.querySelectorAll("[data-node]")).toHaveLength(1);
    expect(screen.queryByTestId("graph-empty")).toBeNull();
  });

  it("G9 acima do limite desenha os mais recentes e diz quantos ficaram de fora; a lista mostra todos", () => {
    const many = Array.from({ length: GRAPH_LIMIT + 30 }, (_, i) => item(`i${i}`, "claim", `Item ${i}`));
    const { container } = setup(fake(many, []));
    expect(container.querySelectorAll("[data-node]")).toHaveLength(GRAPH_LIMIT);
    expect(container.querySelector("[data-node='i229']")).not.toBeNull(); // o mais recente
    expect(container.querySelector("[data-node='i0']")).toBeNull(); // o mais antigo ficou de fora
    expect(screen.getByTestId("graph-cut")).toHaveTextContent(`${GRAPH_LIMIT} itens mais recentes de ${GRAPH_LIMIT + 30}`);
    expect(within(screen.getByTestId("graph-items")).getAllByRole("listitem")).toHaveLength(GRAPH_LIMIT + 30);
  });

  it("G10 os mesmos dados dão exatamente o mesmo desenho", () => {
    const data = () => fake([item("a", "claim", "A"), item("b", "decision", "B"), item("c", "question", "C")], [rel("r1", "x", "a", "b")]);
    const one = setup(data()).container.querySelector("svg")!.innerHTML;
    document.body.innerHTML = "";
    const two = setup(data()).container.querySelector("svg")!.innerHTML;
    expect(two).toBe(one);
  });

  it("G11 tudo o que está no desenho existe também como lista, navegável por teclado", async () => {
    const user = userEvent.setup();
    const { container } = setup(fake([item("a", "claim", "A", [ev]), item("b", "decision", "B")], [rel("r1", "x", "a", "b")]));
    expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true"); // o desenho não é a única via
    const items = within(screen.getByTestId("graph-items")).getAllByRole("button");
    expect(items).toHaveLength(2);
    expect(within(screen.getByTestId("graph-relations")).getAllByRole("listitem")).toHaveLength(1);
    items[1]!.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("graph-panel")).toBeInTheDocument();
  });
});

describe("Grafo G15–G24 (interface)", () => {
  const trio = () => fake([item("a", "claim", "Lançamos em março"), item("b", "decision", "Adiar tudo"), item("c", "question", "Que orçamento?")], [rel("r1", "tensiona", "a", "b"), rel("r2", "responde", "c", "a")]);
  const nodes = (c: HTMLElement) => [...c.querySelectorAll("[data-node]")].map((n) => n.getAttribute("data-node"));

  it("G15 filtrar por tipo esconde nós e arestas e diz quantos ficaram ocultos", async () => {
    const user = userEvent.setup();
    const { container } = setup(trio());
    await user.click(screen.getByRole("checkbox", { name: "Decisão" }));
    expect(nodes(container)).toEqual(["b"]);
    expect(container.querySelectorAll("[data-edge]")).toHaveLength(0);
    expect(screen.getByTestId("graph-status")).toHaveTextContent("ocultos por filtro ou vizinhança 2");
    expect(within(screen.getByTestId("graph-notshown")).getAllByRole("listitem")).toHaveLength(1 + 1);
  });

  it("G16 pesquisa sem acentos nem maiúsculas; sem resultados diz-o e limpa", async () => {
    const user = userEvent.setup();
    const { container } = setup(trio());
    await user.type(screen.getByRole("searchbox", { name: "Procurar nos itens" }), "LANCAMOS");
    expect(nodes(container)).toEqual(["a"]);
    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "zzzz");
    expect(screen.getByTestId("graph-noresults")).toBeInTheDocument();
    await user.click(within(screen.getByTestId("graph-noresults")).getByRole("button", { name: "Limpar filtros" }));
    expect(nodes(container)).toHaveLength(3);
  });

  it("G17 «Relações sem item» continua visível com filtro", async () => {
    const user = userEvent.setup();
    setup(fake([item("a", "claim", "A"), item("b", "decision", "B")], [rel("r1", "x", "a", "fantasma")]));
    await user.click(screen.getByRole("checkbox", { name: "Decisão" }));
    expect(within(screen.getByTestId("graph-dangling")).getByText(/a → fantasma/)).toBeInTheDocument();
  });

  it("G18 «Por tipo» é uma vista alternativa, por teclado, e mantém a seleção", async () => {
    const user = userEvent.setup();
    const { container } = setup(trio());
    await user.click(container.querySelector("[data-node='a']")!);
    const circle = screen.getByRole("radio", { name: "Círculo" });
    circle.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Por tipo" })).toBeChecked();
    expect(container.querySelector("svg")!.getAttribute("data-view")).toBe("type");
    expect(container.querySelectorAll("[data-col]")).toHaveLength(3);
    expect(screen.getByTestId("graph-panel")).toHaveTextContent("Lançamos em março");
  });

  it("G20 vizinhança: só vizinhos diretos; filtros em pausa; sair devolve tudo como estava", async () => {
    const user = userEvent.setup();
    const d = fake([item("a", "claim", "A"), item("b", "decision", "B"), item("c", "question", "C"), item("d", "claim", "D")], [rel("r1", "x", "a", "b"), rel("r2", "x", "b", "c"), rel("r3", "x", "c", "d")]);
    const { container } = setup(d);
    await user.click(screen.getByRole("checkbox", { name: "Afirmação" }));
    expect(nodes(container)).toEqual(["a", "d"]);
    await user.click(screen.getAllByRole("button", { name: /^Afirmação/ })[0]!); // item d na lista (mais recente primeiro)
    await user.click(screen.getByRole("button", { name: "Ver só a vizinhança" }));
    expect(nodes(container)).toEqual(["c", "d"]);
    expect(screen.getByTestId("graph-focus")).toHaveTextContent("em pausa");
    expect(screen.getByRole("button", { name: "Sair da vizinhança" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Sair da vizinhança" }));
    expect(nodes(container)).toEqual(["a", "d"]); // o filtro continuava lá
    expect(screen.getByRole("checkbox", { name: "Afirmação" })).toBeChecked();
    expect(document.querySelector("[data-list-node='d']")).toHaveFocus();
  });

  it("G21 nó isolado diz «Sem relações»; com relações ocultas diz quantas", async () => {
    const user = userEvent.setup();
    const { container } = setup(fake([item("a", "claim", "A"), item("b", "decision", "B"), item("z", "claim", "Z")], [rel("r1", "x", "a", "b")]));
    await user.click(container.querySelector("[data-node='z']")!);
    expect(screen.getByTestId("graph-isolated")).toHaveTextContent("Sem relações");
    await user.click(container.querySelector("[data-node='a']")!);
    await user.click(screen.getByRole("checkbox", { name: "Afirmação" }));
    expect(screen.getByTestId("graph-around-hidden")).toHaveTextContent("1 de 1");
    expect(screen.queryByTestId("graph-isolated")).toBeNull();
  });

  it("G22 o limite aplica-se depois do filtro", async () => {
    const user = userEvent.setup();
    const many = [...Array.from({ length: 150 }, (_, i) => item(`c${i}`, "claim", `c${i}`)), ...Array.from({ length: 100 }, (_, i) => item(`d${i}`, "decision", `d${i}`))];
    const { container } = setup(fake(many, []));
    expect(container.querySelectorAll("[data-node]")).toHaveLength(GRAPH_LIMIT);
    await user.click(screen.getByRole("checkbox", { name: "Afirmação" }));
    expect(container.querySelectorAll("[data-node]")).toHaveLength(150);
    expect(screen.queryByTestId("graph-cut")).toBeNull();
  });

  it("G23/G24 duplicadas «×n», auto-referência, ids repetidos como anomalia e relação ambígua", () => {
    const { container } = setup(fake([item("a", "claim", "A"), item("A", "claim", "Um"), item("A", "claim", "Outro"), item("b", "claim", "B")], [rel("r1", "x", "a", "b"), rel("r2", "x", "a", "b"), rel("r3", "x", "b", "b"), rel("r4", "x", "A", "b")]));
    expect(container.querySelectorAll("[data-node]")).toHaveLength(2);
    expect(container.querySelector("[data-count='2']")).not.toBeNull();
    expect(within(screen.getByTestId("graph-anomalies")).getAllByRole("listitem")).toHaveLength(2);
    expect(within(screen.getByTestId("graph-ambiguous")).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("graph-status")).toHaveTextContent("Relações: 3 mostradas, 0 não mostradas, 0 sem item, 1 ambíguas");
    expect(within(screen.getByTestId("graph-relations")).getByText(/aponta para si/)).toBeInTheDocument();
  });

  it("selecionar um nó escondido pelo filtro mantém a seleção e explica", async () => {
    const user = userEvent.setup();
    const { container } = setup(trio());
    await user.click(container.querySelector("[data-node='a']")!);
    await user.click(screen.getByRole("checkbox", { name: "Decisão" }));
    expect(screen.getByTestId("graph-sel-hidden")).toHaveTextContent("filtro ou pesquisa");
    expect(screen.getByTestId("graph-panel")).toHaveTextContent("Lançamos em março");
  });
});
