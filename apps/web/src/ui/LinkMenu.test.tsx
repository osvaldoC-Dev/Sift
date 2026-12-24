import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Em jsdom não há layout: cada linha ocupa 30px, sem quebras, e um ponto do texto cai em (coluna*8, linha*30).
vi.mock("../state/blockGeometry", () => ({
  MAX_BLOCK_LINES: 3000,
  measure: (_el: unknown, text: string, offsets: number[] = []) => {
    const ls = text.split("\n");
    const starts: number[] = []; let p = 0;
    for (const l of ls) { starts.push(p); p += l.length + 1; }
    const at = (o: number) => { let i = 0; while (i + 1 < starts.length && starts[i + 1]! <= o) i++; return { left: (o - starts[i]!) * 8, top: i * 30 }; };
    return { tops: ls.map((_, i) => i * 30), heights: ls.map(() => 30), lh: 30, points: offsets.map(at) };
  },
}));
// O jsdom não tem PointerEvent: sem isto o clientY/pointerId dos eventos de ponteiro perdem-se.
class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
(window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
import { App } from "./App";
import { createClient } from "../api/client";
import { realTransport } from "../test/realApi";

type U = ReturnType<typeof userEvent.setup>;
beforeEach(() => { window.localStorage.clear(); });
const mount = () => { render(<App client={createClient(realTransport().transport, "local")} apiUrl="http://x" />); };
const area = async () => (await screen.findByLabelText("Texto da página")) as HTMLTextAreaElement;
async function addPage(user: U, name: string, text: string, first = false) {
  if (!first) await user.click(await screen.findByRole("button", { name: /Nova página/ }));
  await user.type(await screen.findByLabelText("Título"), name);
  await user.click(await area()); await user.paste(text);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
}
async function newDraft(user: U) { await user.click(await screen.findByRole("button", { name: /Nova página/ })); const b = await area(); await user.click(b); return b; }
// no user-event, «[[» escreve um só «[»: o parser usa [ para códigos de tecla
const kb = (user: U, s: string) => user.keyboard(s.replaceAll("[", "[["));
const options = () => within(screen.getByRole("listbox", { name: "Páginas" })).getAllByRole("option").map((o) => o.textContent);

describe("menu [[ no editor (API real)", () => {
  it("abre com [[, filtra ao escrever, Enter insere [[Nome]] e o cursor fica depois", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Plano", "p", true); await addPage(user, "Equipa", "e");
    const b = await newDraft(user);
    await kb(user, "ver [[");
    expect(await screen.findByRole("listbox", { name: "Páginas" })).toBeInTheDocument();
    expect(options().map((t) => t?.replace(/\s+/g, ""))).toEqual(expect.arrayContaining(["Plano", "Equipa"]));
    await user.keyboard("equ");
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.keyboard("{Enter}");
    expect(b.value).toBe("ver [[Equipa]]");
    expect(b.selectionStart).toBe(b.value.length);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("clicar numa opção insere; as setas movem; não duplica ]] que já exista", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Alfa", "a", true); await addPage(user, "Beta", "b");
    const b = await newDraft(user);
    await user.paste("x [[]] y");
    b.setSelectionRange(4, 4); fireEvent.select(b);
    await screen.findByRole("listbox", { name: "Páginas" });
    await user.keyboard("{ArrowDown}");
    const sel = within(screen.getByRole("listbox", { name: "Páginas" })).getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true");
    expect(sel?.textContent).toContain("Beta");
    await user.click(sel!);
    expect(b.value).toBe("x [[Beta]] y");
  });

  it("Esc fecha e deixa o texto; continua fechado nesse [[; outro [[ reabre", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Plano", "p", true);
    const b = await newDraft(user);
    await kb(user, "[[Pl{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(b.value).toBe("[[Pl");
    await user.keyboard("a");
    expect(screen.queryByRole("listbox")).toBeNull();
    await kb(user, " [[");
    expect(await screen.findByRole("listbox", { name: "Páginas" })).toBeInTheDocument();
  });

  it("sem resultados: avisa, Enter só escreve a quebra de linha e o menu fecha", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Plano", "p", true);
    const b = await newDraft(user);
    await kb(user, "[[zzz");
    expect(await screen.findByText("Sem páginas com esse nome")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(b.value).toBe("[[zzz\n");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("não abre em código nem com | ou # na pesquisa", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Plano", "p", true);
    const b = await newDraft(user);
    await kb(user, "`[[");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(b); await kb(user, "```{Enter}[[");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(b); await kb(user, "[[Plano|");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(b); await kb(user, "[[Plano#");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("nome ambíguo: insere com a pasta; único: só o último segmento", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Metas/Plano", "m", true); await addPage(user, "Vendas/Plano", "v"); await addPage(user, "Rel/Unico", "u");
    const b = await newDraft(user);
    await kb(user, "[[plano");
    await waitFor(() => expect(options()).toHaveLength(2));
    await user.keyboard("{ArrowDown}{Enter}");
    expect(b.value).toBe("[[Vendas/Plano]]");
    await user.clear(b); await kb(user, "[[uni{Enter}");
    expect(b.value).toBe("[[Unico]]");
  });

  it("a página que se está a versionar não aparece; só as versões mais recentes", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Doc", "um", true); await addPage(user, "Outra", "o");
    await user.click((await screen.findAllByRole("button", { name: /^Doc/ }))[0]!);
    await screen.findByTestId("source-text");
    await user.click(screen.getByRole("button", { name: /Nova versão/ }));
    const b = await area(); await user.click(b); await kb(user, " [[");
    await screen.findByRole("listbox", { name: "Páginas" });
    expect(options().join("|")).toContain("Outra");
    expect(options().join("|")).not.toContain("Doc");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Guardar versão/ }));
    await screen.findByTestId("source-text");
    const c = await newDraft(user); await kb(user, "[[doc");
    await waitFor(() => expect(options()).toHaveLength(1)); // uma só (a versão mais recente)
    expect(c.value).toBe("[[doc");
  });

  it("só um menu de cada vez: com [[ aberto o «/» não abre o menu de blocos", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Plano", "p", true);
    await newDraft(user);
    await kb(user, "[[ /de");
    expect(screen.getAllByRole("listbox")).toHaveLength(1);
    expect(screen.getByRole("listbox", { name: "Páginas" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Decisão|Detalhe/ })).toBeNull(); // são páginas, não blocos
    expect(screen.getByText("Sem páginas com esse nome")).toBeInTheDocument();
  });
});
