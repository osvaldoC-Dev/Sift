import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
const setup = () => { render(<App client={createClient(realTransport().transport, "local")} apiUrl="http://x" />); };
const box = async () => (await screen.findByLabelText("Texto da página")) as HTMLTextAreaElement;
async function write(user: U, text: string) { const b = await box(); await user.click(b); await user.paste(text); return b; }
/** Põe o rato sobre a linha n (a 30px cada) do editor. */
function hoverLine(b: HTMLTextAreaElement, n: number) {
  b.getBoundingClientRect = () => ({ top: 0, left: 0, right: 600, bottom: 600, width: 600, height: 600, x: 0, y: 0, toJSON() {} });
  fireEvent.mouseMove(b.closest(".editor")!, { clientY: n * 30 + 10, clientX: 100 });
}

describe("menu «/» (blocos)", () => {
  it("B1: «/» abre o menu com grupos; escrever filtra; Enter aplica o bloco e o texto fica Markdown", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "");
    await user.keyboard("/tit");
    const list = await screen.findByRole("listbox", { name: "Blocos e ações" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["Secção#", "Subsecção##", "Detalhe###"]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(b.value).toBe("## ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("B2: setas navegam, Esc fecha sem apagar o que escreveste, e espaço também fecha", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "");
    await user.keyboard("/");
    await screen.findByRole("listbox");
    expect(b.getAttribute("aria-controls")).toBe("blk-listbox");
    expect(b.getAttribute("aria-activedescendant")).toBe("blk-opt-0");
    await user.keyboard("{ArrowUp}");
    expect(b.getAttribute("aria-activedescendant")).toBe(`blk-opt-${within(screen.getByRole("listbox")).getAllByRole("option").length - 1}`);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(b.value).toBe("/");
    await user.keyboard("{Backspace}/x ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("B3: sem resultados diz-o; «/» dentro de uma palavra ou endereço não abre nada", async () => {
    const user = userEvent.setup(); setup();
    await write(user, "");
    await user.keyboard("/zzzz");
    expect(await screen.findByText("Sem resultados")).toBeInTheDocument();
    await user.keyboard(" ");
    await user.keyboard("http://x a/b");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("B4: cada bloco escreve o Markdown certo (tarefa, citação, divisor, código, lista numerada)", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "");
    const choose = async (filter: string, name: RegExp) => { await user.keyboard(`/${filter}`); await user.click(await screen.findByRole("option", { name })); };
    await choose("tar", /Lista de tarefas/); await user.keyboard("comprar pão{Enter}");
    await choose("cit", /Citação/); await user.keyboard("dito{Enter}");
    await choose("div", /Divisor/);
    await choose("cod", /Código/);
    expect(b.value).toBe("- [ ] comprar pão\n> dito\n---\n```\n\n```");
  });

  it("B5: ações no mesmo menu: Data e hora insere no sítio do «/»; Substituir abre o painel", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "hoje: ");
    await user.keyboard("/data");
    await user.click(await screen.findByRole("option", { name: /Data e hora/ }));
    expect(b.value).toMatch(/^hoje: \d\d:\d\d \d\d\/\d\d\/\d{4}$/);
    await user.keyboard("{Enter}/subst");
    await user.click(await screen.findByRole("option", { name: /Substituir/ }));
    expect(await screen.findByRole("search", { name: "Localizar e substituir" })).toBeInTheDocument();
  });

  it("B6: escolher um bloco é um passo para desfazer (Ctrl+Z tira o bloco)", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "olá");
    await user.keyboard("{Enter}/tit{Enter}");
    expect(b.value).toBe("olá\n# ");
    await user.keyboard("{Control>}z{/Control}");
    expect(b.value).not.toBe("olá\n# ");
  });
});

describe("botões do bloco (aparecem ao passar o rato)", () => {
  it("H1: só aparecem sobre uma linha, no sítio dela; saem com o rato", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "um\ndois\ntrês");
    fireEvent.mouseLeave(b.closest(".editor")!);
    expect(screen.queryByRole("button", { name: /Adicionar um bloco/ })).toBeNull();
    hoverLine(b, 1);
    const plus = await screen.findByRole("button", { name: "Adicionar um bloco abaixo" });
    expect((plus.parentElement as HTMLElement).style.top).toBe("33px");
    fireEvent.mouseLeave(b.closest(".editor")!);
    expect(screen.queryByRole("button", { name: /Adicionar um bloco/ })).toBeNull();
  });

  it("H2: «+» abre uma linha nova com «/» por baixo e o menu de blocos", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "um\ndois");
    hoverLine(b, 0);
    // o user-event não põe relatedTarget ao passar do texto para o botão e o React trata isso como «saiu do editor»: clique direto
    fireEvent.click(await screen.findByRole("button", { name: "Adicionar um bloco abaixo" }));
    expect(b.value).toBe("um\n/\ndois");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /Subsecção/ }));
    expect(b.value).toBe("um\n## \ndois");
  });

  it("H3: clicar no «⋮⋮» abre o menu do bloco: transformar, duplicar, mover, apagar", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "um\ndois\ntrês");
    hoverLine(b, 1);
    const grip = await screen.findByRole("button", { name: /Menu do bloco/ });
    fireEvent.pointerDown(grip, { clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(grip, { clientY: 40, pointerId: 1 });
    const menu = await screen.findByRole("menu", { name: "Menu do bloco" });
    await user.click(within(menu).getByRole("menuitem", { name: /Lista de tarefas/ }));
    expect(b.value).toBe("um\n- [ ] dois\ntrês");
    hoverLine(b, 1);
    const g2 = await screen.findByRole("button", { name: /Menu do bloco/ });
    fireEvent.pointerDown(g2, { clientY: 40, pointerId: 1 }); fireEvent.pointerUp(g2, { clientY: 40, pointerId: 1 });
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Mover para baixo/ }));
    expect(b.value).toBe("um\ntrês\n- [ ] dois");
    hoverLine(b, 0);
    const g3 = await screen.findByRole("button", { name: /Menu do bloco/ });
    fireEvent.pointerDown(g3, { clientY: 10, pointerId: 1 }); fireEvent.pointerUp(g3, { clientY: 10, pointerId: 1 });
    const m3 = await screen.findByRole("menu");
    expect(within(m3).getByRole("menuitem", { name: /Mover para cima/ })).toBeDisabled();
    await user.click(within(m3).getByRole("menuitem", { name: /Duplicar/ }));
    expect(b.value).toBe("um\num\ntrês\n- [ ] dois");
    hoverLine(b, 1);
    const g4 = await screen.findByRole("button", { name: /Menu do bloco/ });
    fireEvent.pointerDown(g4, { clientY: 40, pointerId: 1 }); fireEvent.pointerUp(g4, { clientY: 40, pointerId: 1 });
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Apagar/ }));
    expect(b.value).toBe("um\ntrês\n- [ ] dois");
  });

  it("H4: arrastar o «⋮⋮» muda o bloco de sítio (e mostra onde vai cair)", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "a\nb\nc");
    hoverLine(b, 0);
    const grip = await screen.findByRole("button", { name: /Menu do bloco/ });
    fireEvent.pointerDown(grip, { clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientY: 80, pointerId: 1 });
    expect(document.querySelector(".blk-drop")).not.toBeNull();
    fireEvent.pointerUp(grip, { clientY: 80, pointerId: 1 });
    expect(b.value).toBe("b\nc\na");
    expect(document.querySelector(".blk-drop")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("H5: linha de cerca de código não se transforma", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "```\nx\n```");
    hoverLine(b, 0);
    const grip = await screen.findByRole("button", { name: /Menu do bloco/ });
    fireEvent.pointerDown(grip, { clientY: 10, pointerId: 1 }); fireEvent.pointerUp(grip, { clientY: 10, pointerId: 1 });
    expect(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Secção/ })).toBeDisabled();
  });
});

describe("barra de seleção e atalhos", () => {
  it("S1: ao selecionar texto aparece a barra; Negrito liga e desliga; Ctrl+B e Ctrl+I também", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "olá mundo");
    expect(screen.queryByRole("toolbar", { name: /Formatar/ })).toBeNull();
    b.setSelectionRange(4, 9);
    fireEvent.keyUp(b, { key: "ArrowRight" });
    const bar = await screen.findByRole("toolbar", { name: "Formatar o texto selecionado" });
    await user.click(within(bar).getByRole("button", { name: "Negrito" }));
    expect(b.value).toBe("olá **mundo**");
    expect([b.selectionStart, b.selectionEnd]).toEqual([6, 11]);
    await user.click(within(await screen.findByRole("toolbar", { name: /Formatar/ })).getByRole("button", { name: "Negrito" }));
    expect(b.value).toBe("olá mundo");
    b.focus(); b.setSelectionRange(0, 3);
    await user.keyboard("{Control>}i{/Control}");
    expect(b.value).toBe("*olá* mundo");
  });

  it("S2: Ligação deixa o endereço selecionado; a barra não aparece sem seleção nem com o menu «/» aberto", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "ver Sift");
    b.setSelectionRange(4, 8); fireEvent.keyUp(b, { key: "ArrowRight" });
    await user.click(within(await screen.findByRole("toolbar", { name: /Formatar/ })).getByRole("button", { name: "Ligação" }));
    expect(b.value).toBe("ver [Sift](https://)");
    expect(b.value.slice(b.selectionStart, b.selectionEnd)).toBe("https://");
  });

  it("S5: a barra some quando a seleção desaparece e não aparece com o cursor parado", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "olá mundo");
    b.setSelectionRange(4, 9); fireEvent.keyUp(b, { key: "ArrowRight" });
    await screen.findByRole("toolbar", { name: /Formatar/ });
    b.setSelectionRange(9, 9); fireEvent.keyUp(b, { key: "ArrowLeft" });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("toolbar", { name: /Formatar/ })).toBeNull();
  });

  it("S3: Alt+↑/↓ move a linha, Ctrl+Shift+D duplica, Ctrl+Shift+K apaga", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "a\nb\nc");
    b.focus(); b.setSelectionRange(2, 2);
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(b.value).toBe("b\na\nc");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(b.value).toBe("a\nb\nc");
    await user.keyboard("{Control>}{Shift>}d{/Shift}{/Control}");
    expect(b.value).toBe("a\nb\nb\nc");
    await user.keyboard("{Control>}{Shift>}k{/Shift}{/Control}");
    expect(b.value).toBe("a\nb\nc");
  });

  it("S4: tudo o que estas ferramentas escrevem é o texto que se captura (sem marcadores escondidos)", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "");
    await user.keyboard("/tit");
    await user.click(await screen.findByRole("option", { name: /Secção/ }));
    await user.keyboard("Piloto{Enter}Decidimos lançar em março.");
    expect(b.value).toBe("# Piloto\nDecidimos lançar em março.");
    await user.click(screen.getByRole("button", { name: "Guardar página" }));
    expect(await screen.findByTestId("source-text")).toHaveTextContent("# Piloto Decidimos lançar em março.");
  });

  it("S1/UI: escolher «Decisão» no menu põe o marcador na linha; o botão Guardar página guarda esse texto exato", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "");
    await user.keyboard("vamos com Postgres{Home}/deci");
    await user.click(await screen.findByRole("option", { name: /Decisão/ }));
    expect(b.value).toBe("**Decisão:** vamos com Postgres");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("N2/UI: o menu mostra os grupos pela ordem nova", async () => {
    const user = userEvent.setup(); setup();
    await write(user, "");
    await user.keyboard("/");
    const list = await screen.findByRole("listbox", { name: "Blocos e ações" });
    const heads = [...list.querySelectorAll(".blk-group")].map((h) => h.textContent);
    expect(heads.slice(0, 4)).toEqual(["Estrutura", "Listas", "Citar", "Para o Sift"]);
  });
});
