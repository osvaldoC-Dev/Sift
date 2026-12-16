import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createClient } from "../api/client";
import { realTransport } from "../test/realApi";

type U = ReturnType<typeof userEvent.setup>;
function setup() {
  const real = realTransport();
  const counting = { getSource: 0 };
  const transport: typeof real.transport = async (req) => { if (req.method === "GET" && /\/sources\/[^/?]+$/.test(req.path)) counting.getSource += 1; return real.transport(req); };
  render(<App client={createClient(transport, "local")} apiUrl="http://x" />);
  return { counting };
}
/** Escreve uma página nova (título e texto) e captura. */
async function addPage(user: U, name: string, text: string, first = false) {
  if (!first) await user.click(await screen.findByRole("button", { name: /Nova página/ }));
  await user.type(await screen.findByLabelText("Título"), name);
  await user.click(screen.getByLabelText("Texto da página"));
  await user.paste(text);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
}
/** Abre a página da barra lateral; se houver várias versões, a última. */
const openPage = async (user: U, name: string) => { const all = await screen.findAllByRole("button", { name: new RegExp(`^${name}`) }); await user.click(all[all.length - 1]!); };
const crumb = () => document.querySelector(".crumb")!.textContent;
const sideCount = () => document.querySelectorAll(".sb-page, .sb-item").length;

beforeEach(() => { window.localStorage.clear(); });

describe("ligações [[…]] e backlinks (API real)", () => {
  it("L1: encontrada abre a página; em falta e ambígua têm aspeto e aviso próprios; o texto fica igual", async () => {
    const user = userEvent.setup();
    setup();
    await addPage(user, "Equipa", "A equipa tem três pessoas.", true);
    await addPage(user, "A/Notas", "notas de A");
    await addPage(user, "B/Notas", "notas de B");
    const text = "# Riscos\nver [[Equipa]], [[equipa|a equipa]], [[Nada]] e [[Notas]].";
    await addPage(user, "Plano", text);
    expect(screen.getByTestId("source-text").textContent).toBe(text); // exatamente o texto guardado, com a mesma quebra de linha
    const ok = screen.getAllByRole("link", { name: "Abrir a página Equipa" });
    expect(ok).toHaveLength(2);
    expect(ok[1]).toHaveTextContent("a equipa");
    expect(screen.getByRole("link", { name: /Página em falta: Nada/ })).toBeInTheDocument();
    expect(screen.getByRole("note", { name: "Várias páginas: A/Notas, B/Notas" })).toBeInTheDocument();
    await user.click(screen.getByRole("note", { name: /Várias páginas/ }));
    expect(crumb()).toBe("Plano"); // ambígua não abre nada
    await user.click(ok[0]!);
    await waitFor(() => expect(crumb()).toBe("Equipa"));
  });

  it("L2: o Enter abre a ligação com o teclado", async () => {
    const user = userEvent.setup();
    setup();
    await addPage(user, "Alvo", "texto do alvo", true);
    await addPage(user, "Origem", "vai para [[Alvo]]");
    screen.getByRole("link", { name: "Abrir a página Alvo" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(crumb()).toBe("Alvo"));
  });

  it("L3: clicar numa em falta abre um rascunho com esse nome e NÃO cria nada; com rascunho por guardar, não o substitui", async () => {
    const user = userEvent.setup();
    const { counting } = setup();
    await addPage(user, "Origem", "falta [[Nova ideia]]", true);
    const before = sideCount();
    await user.click(screen.getByRole("link", { name: /Página em falta: Nova ideia/ }));
    expect(await screen.findByLabelText("Título")).toHaveValue("Nova ideia");
    expect(sideCount()).toBe(before);
    // agora há um rascunho com nome: a ligação seguinte não o substitui
    await openPage(user, "Origem");
    await user.click(screen.getByRole("link", { name: /Página em falta: Nova ideia/ }));
    expect(await screen.findByText(/Tens um rascunho por guardar/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /Nova página/ }));
    expect(screen.getByLabelText("Título")).toHaveValue("Nova ideia");
  });

  it("B1/B2/B7: «Ligações para esta página» com menções e contexto; sem ligações não aparece; a própria página não conta", async () => {
    const user = userEvent.setup();
    setup();
    await addPage(user, "Alvo", "eu sou [[Alvo]] e o alvo", true);
    expect(screen.queryByTestId("backlinks")).toBeNull();
    await addPage(user, "Origem", "uma [[Alvo]]\nduas [[alvo#x]]");
    await addPage(user, "Outra", "```\n[[Alvo]]\n```");
    await openPage(user, "Alvo");
    const bl = await screen.findByTestId("backlinks");
    expect(within(bl).getByRole("heading")).toHaveTextContent("Ligações para esta página (1)");
    expect(within(bl).getByText("Origem")).toBeInTheDocument();
    expect(bl).toHaveTextContent("2 menções");
    expect(bl).toHaveTextContent("uma [[Alvo]]");
    expect(within(bl).queryByText("Outra")).toBeNull(); // código não conta
    await user.click(within(bl).getByRole("button", { name: "Origem" }));
    await waitFor(() => expect(crumb()).toBe("Origem"));
  });

  it("B2/B4: só contam as últimas versões, e os backlinks acompanham uma nova versão", async () => {
    const user = userEvent.setup();
    setup();
    await addPage(user, "Alvo", "texto", true);
    await addPage(user, "Origem", "aponta [[Alvo]]");
    await openPage(user, "Alvo");
    expect(await screen.findByTestId("backlinks")).toBeInTheDocument();
    await openPage(user, "Origem");
    await user.click(screen.getByRole("button", { name: "Nova versão" }));
    const body = screen.getByLabelText("Texto da página");
    await user.click(body);
    await user.keyboard("{Control>}a{/Control}");
    await user.paste("já não aponta para nada");
    await user.click(screen.getByRole("button", { name: "Guardar versão" }));
    await screen.findByTestId("version-info");
    await openPage(user, "Alvo");
    await waitFor(() => expect(screen.queryByTestId("backlinks")).toBeNull());
  });

  it("B3: os backlinks não pedem textos ao servidor", async () => {
    const user = userEvent.setup();
    const { counting } = setup();
    await addPage(user, "Alvo", "texto", true);
    await addPage(user, "Origem", "[[Alvo]]");
    await openPage(user, "Alvo");
    const before = counting.getSource;
    await screen.findByTestId("backlinks");
    await openPage(user, "Origem");
    await openPage(user, "Alvo");
    await screen.findByTestId("backlinks");
    expect(before).toBeGreaterThanOrEqual(0);
    expect(counting.getSource).toBe(before); // abrir páginas e ver backlinks não pede textos ao servidor
  });

  it("B6: no passado não há páginas; ao voltar à página os backlinks estão lá", async () => {
    const user = userEvent.setup();
    setup();
    await addPage(user, "Alvo", "texto", true);
    await addPage(user, "Origem", "[[Alvo]]");
    await user.click(screen.getByRole("button", { name: /^Estado/ }));
    await openPage(user, "Alvo");
    expect(await screen.findByTestId("backlinks")).toBeInTheDocument();
  });
});
