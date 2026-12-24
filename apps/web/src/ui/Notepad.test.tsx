import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createClient } from "../api/client";
import { realTransport } from "../test/realApi";

type U = ReturnType<typeof userEvent.setup>;
beforeEach(() => { window.localStorage.clear(); });
const setup = () => { render(<App client={createClient(realTransport().transport, "local")} apiUrl="http://x" />); };
const box = async () => (await screen.findByLabelText("Texto da página")) as HTMLTextAreaElement;
async function write(user: U, text: string) { const b = await box(); await user.click(b); await user.paste(text); return b; }
const key = (user: U, k: string) => user.keyboard(k);

describe("bloco de notas", () => {
  it("N1: Desfazer e Refazer (Ctrl+Z / Ctrl+Y) — escrever seguido é um passo", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "um dois três");
    b.focus();
    await key(user, "{Control>}z{/Control}");
    expect(b.value).toBe("");
    await key(user, "{Control>}y{/Control}");
    expect(b.value).toBe("um dois três");
  });

  it("N2: Localizar conta resultados, distingue maiúsculas quando pedido e Seguinte seleciona a ocorrência", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "casa Casa CASA");
    await key(user, "{Control>}f{/Control}");
    const panel = await screen.findByRole("search", { name: "Localizar" });
    await user.type(within(panel).getByLabelText("Localizar"), "casa");
    expect(within(panel).getByTestId("np-count")).toHaveTextContent("3 resultados");
    await user.click(within(panel).getByLabelText("Maiúsculas"));
    expect(within(panel).getByTestId("np-count")).toHaveTextContent("1 resultado");
    await user.click(within(panel).getByLabelText("Maiúsculas"));
    await user.click(within(panel).getByRole("button", { name: "Seguinte" }));
    expect([b.selectionStart, b.selectionEnd]).toEqual([0, 4]);
    await user.click(within(panel).getByRole("button", { name: "Seguinte" }));
    expect([b.selectionStart, b.selectionEnd]).toEqual([5, 9]);
    await user.click(within(panel).getByRole("button", { name: "Anterior" }));
    expect([b.selectionStart, b.selectionEnd]).toEqual([0, 4]);
    await user.clear(within(panel).getByLabelText("Localizar"));
    await user.type(within(panel).getByLabelText("Localizar"), "zzz");
    expect(within(panel).getByTestId("np-count")).toHaveTextContent("sem resultados");
  });

  it("N3: Substituir tudo troca todas, diz quantas, e dá para desfazer", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "um dois um três um");
    await key(user, "{Control>}h{/Control}");
    const panel = await screen.findByRole("search", { name: "Localizar e substituir" });
    await user.type(within(panel).getByLabelText("Localizar"), "um");
    await user.type(within(panel).getByLabelText("Substituir por"), "1");
    await user.click(within(panel).getByRole("button", { name: "Substituir tudo" }));
    expect(b.value).toBe("1 dois 1 três 1");
    expect(within(panel).getByRole("status")).toHaveTextContent("Substituídas 3 ocorrências");
    await key(user, "{Control>}z{/Control}");
    expect(b.value).toBe("um dois um três um");
  });

  it("N4: Substituir só troca o que está selecionado; se não, vai à seguinte", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "a b a b");
    await key(user, "{Control>}h{/Control}");
    const panel = await screen.findByRole("search", { name: "Localizar e substituir" });
    await user.type(within(panel).getByLabelText("Localizar"), "a");
    await user.type(within(panel).getByLabelText("Substituir por"), "X");
    await user.click(within(panel).getByRole("button", { name: "Substituir" }));
    expect(b.value).toBe("a b a b");
    expect([b.selectionStart, b.selectionEnd]).toEqual([0, 1]);
    await user.click(within(panel).getByRole("button", { name: "Substituir" }));
    expect(b.value).toBe("X b a b");
    await user.click(within(panel).getByRole("button", { name: "Substituir" }));
    expect([b.selectionStart, b.selectionEnd]).toEqual([4, 5]);
  });

  it("N5: Ir para a linha põe o cursor no início da linha; fora do intervalo avisa", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "um\ndois\ntrês");
    await key(user, "{Control>}g{/Control}");
    const panel = await screen.findByRole("search", { name: "Ir para a linha" });
    await user.type(within(panel).getByLabelText("Número da linha"), "9{Enter}");
    expect(within(panel).getByRole("alert")).toHaveTextContent("entre 1 e 3");
    await user.clear(within(panel).getByLabelText("Número da linha"));
    await user.type(within(panel).getByLabelText("Número da linha"), "3{Enter}");
    expect(b.selectionStart).toBe(8);
    expect(screen.getByTestId("np-pos")).toHaveTextContent("Ln 3, Col 1");
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("N6: F5 insere data e hora no cursor, com passo próprio no histórico", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "reunião: ");
    await key(user, "{F5}");
    expect(b.value).toMatch(/^reunião: \d\d:\d\d \d\d\/\d\d\/\d{4}$/);
    await key(user, "{Control>}z{/Control}");
    expect(b.value).toBe("reunião: ");
  });

  it("N7: a barra de estado mostra linha, coluna, carateres e seleção", async () => {
    const user = userEvent.setup(); setup();
    const b = await write(user, "ab\ncd😀");
    expect(screen.getByTestId("np-pos")).toHaveTextContent("Ln 2, Col 4");
    expect(screen.getByTestId("np-chars")).toHaveTextContent("6 carateres");
    b.setSelectionRange(0, 2);
    fireEvent.keyUp(b, { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByTestId("np-sel")).toHaveTextContent("2 selecionados"));
  });

  it("N8: Guardar cópia descarrega o texto como .txt com o nome do título, sem capturar nada", async () => {
    const user = userEvent.setup(); setup();
    const urls: Blob[] = [];
    const create = vi.fn((b: Blob) => { urls.push(b); return "blob:x"; });
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    await user.type(await screen.findByLabelText("Título"), "Ata: março");
    await write(user, "texto da ata");
    const area = await box(); area.focus();
    await key(user, "{Enter}/guardar");
    await user.click(await screen.findByRole("option", { name: /Guardar cópia/ }));
    expect(create).toHaveBeenCalledTimes(1);
    const body = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsText(urls[0]!); });
    expect(body).toBe("texto da ata\n");
    expect(await screen.findByText(/Ata- março\.txt/)).toBeInTheDocument();
    expect(screen.getByTestId("page-state")).toHaveTextContent("Rascunho");
  });

  it("N9: quebra de linha e tamanho do texto ficam guardados e aplicados", async () => {
    const user = userEvent.setup(); setup();
    const b = await box();
    expect(b.getAttribute("wrap")).toBe("soft");
    await user.click(screen.getByRole("button", { name: /Quebra de linha: sim/ }));
    expect(b.getAttribute("wrap")).toBe("off");
    b.focus();
    await key(user, "{Control>}={/Control}");
    await key(user, "{Control>}={/Control}");
    expect(JSON.parse(window.localStorage.getItem("sift.notepad")!)).toEqual({ wrap: false, zoom: 120 });
    expect(b.style.fontSize).toContain("1.2");
    expect(screen.getByText("120%")).toBeInTheDocument();
  });

  it("N10: depois de editar com estas ferramentas, Guardar página guarda exatamente o texto final", async () => {
    const user = userEvent.setup(); setup();
    await write(user, "decidimos lançar em abril");
    await key(user, "{Control>}h{/Control}");
    const panel = await screen.findByRole("search", { name: "Localizar e substituir" });
    await user.type(within(panel).getByLabelText("Localizar"), "abril");
    await user.type(within(panel).getByLabelText("Substituir por"), "março");
    await user.click(within(panel).getByRole("button", { name: "Substituir tudo" }));
    await user.click(screen.getByRole("button", { name: "Guardar página" }));
    expect(await screen.findByTestId("source-text")).toHaveTextContent("decidimos lançar em março");
  });

  it("N11: Esc fecha o painel de procura", async () => {
    const user = userEvent.setup(); setup();
    await write(user, "abc");
    await key(user, "{Control>}f{/Control}");
    await screen.findByRole("search", { name: "Localizar" });
    await key(user, "{Escape}");
    expect(screen.queryByRole("search")).toBeNull();
  });
});
