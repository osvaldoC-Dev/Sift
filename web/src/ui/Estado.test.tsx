import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { StateView as SV } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { StateView } from "./Views";

type Item = SV["items"][number];
const item = (id: string, type: Item["type"], text: string): Item => ({ id, type, text, sourceIds: [], evidence: [] });
const fake = (items: Item[], relations: SV["relations"] = []) => ({ state: { items, relations, headHash: null, canUndo: false }, sources: {} }) as unknown as Sift;
const setup = (s: Sift) => render(<StateView s={s} sidebarOpen onToggleSidebar={() => undefined} />);
const texts = () => within(screen.getByTestId("state-list")).getAllByRole("listitem").map((li) => li.querySelector(".x")!.textContent);

const data = () => fake(
  [item("a", "claim", "Lançamos em março"), item("b", "decision", "Adiar tudo"), item("c", "question", "Que orçamento?")],
  [{ id: "r1", kind: "tensiona", from: "a", to: "b" }, { id: "r2", kind: "responde", from: "c", to: "a" }],
);

describe("Estado: pesquisa e filtro por tipo", () => {
  it("mostra tudo no início, com a contagem", () => {
    setup(data());
    expect(texts()).toEqual(["Lançamos em março", "Adiar tudo", "Que orçamento?"]);
    expect(screen.getByTestId("state-count")).toHaveTextContent("A mostrar 3 de 3 itens");
  });
  it("filtra por tipo; relações com um item filtrado deixam de se mostrar e isso é dito", async () => {
    const user = userEvent.setup();
    setup(data());
    await user.click(screen.getByRole("checkbox", { name: "Decisão" }));
    expect(texts()).toEqual(["Adiar tudo"]);
    expect(screen.getByTestId("state-count")).toHaveTextContent("A mostrar 1 de 3");
    expect(screen.getByTestId("state-rel-hidden")).toHaveTextContent("2 de 2 relações");
  });
  it("pesquisa sem acentos nem maiúsculas; sem resultados diz-o e limpa", async () => {
    const user = userEvent.setup();
    setup(data());
    await user.type(screen.getByRole("searchbox", { name: "Procurar nos itens do estado" }), "LANCAMOS");
    expect(texts()).toEqual(["Lançamos em março"]);
    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "zzzz");
    expect(screen.getByTestId("state-noresults")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));
    expect(texts()).toHaveLength(3);
    expect(screen.queryByTestId("state-rel-hidden")).toBeNull();
  });
  it("sem itens não há controlos, só o vazio honesto", () => {
    setup(fake([]));
    expect(screen.getByTestId("state-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("state-controls")).toBeNull();
  });
});
