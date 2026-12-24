import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createClient, type Transport } from "../api/client";
import { realTransport } from "../test/realApi";

const TEXT = "Decidimos lançar o piloto em março. Qual é o orçamento aprovado para o piloto? A escola tem 400 alunos.";

function setup(transport?: Transport) {
  const real = realTransport();
  const tr = transport ?? real.transport;
  render(<App client={createClient(tr, "local")} apiUrl="http://x" />);
  return real;
}
async function capture(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText("Texto da página"));
  await user.paste(TEXT);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
}
async function extract(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(await waitFor(() => { const a = document.querySelector<HTMLElement>("aside.panel"); if (!a) throw new Error("sem painel"); return a; })).getByRole("button", { name: "Propor" }));
  await waitFor(() => expect(document.querySelectorAll(".pcard").length).toBeGreaterThan(0));
}

beforeEach(() => { window.localStorage.clear(); });

describe("a página em branco (como Obsidian/Notion)", () => {
  it("só tem título e texto: nada do Sift até haver texto", async () => {
    setup();
    await screen.findByLabelText("Texto da página");
    expect(screen.queryByRole("button", { name: "Guardar página" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Extrair/ })).toBeNull();
    expect(document.querySelector("aside.panel")).toBeNull();
    expect(screen.getByTestId("page-state")).toHaveTextContent("Página em branco");
  });
  it("o botão Guardar página só aparece depois de escreveres", async () => {
    const user = userEvent.setup();
    setup();
    await user.type(await screen.findByLabelText("Texto da página"), "olá");
    expect(screen.getByRole("button", { name: "Guardar página" })).toBeEnabled();
  });
});

describe("com a API real", () => {
  it("captura, extrai e mostra os dois selos separados, com as citações acesas no texto", async () => {
    const user = userEvent.setup();
    setup();
    await capture(user);
    expect(screen.getByTestId("source-text")).toBeInTheDocument();
    expect(screen.queryByLabelText("Texto da página")).toBeNull(); // só de leitura depois de capturada
    await extract(user);
    const panel = document.querySelector("aside.panel") as HTMLElement;
    expect(panel.querySelectorAll('[data-seal="citation"]').length).toBeGreaterThan(0);
    expect(panel.querySelectorAll('[data-seal="support"]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll("mark.cite").length).toBeGreaterThan(0);
    // com propostas, o botão de extrair some (extrair duas vezes duplicaria as pendentes)
    expect(screen.queryAllByRole("button", { name: "Propor" })).toHaveLength(0);
  });

  it("aceitar passa a proposta ao Estado com a frase que a sustenta", async () => {
    const user = userEvent.setup();
    setup();
    await capture(user);
    await extract(user);
    const card = screen.getByText("Qual é o orçamento aprovado para o piloto?", { selector: ".pcard-main .x" });
    await user.click(card);
    await user.click(await screen.findByRole("button", { name: "Aceitar" }));
    await user.click(await screen.findByRole("tab", { name: /Todas/ }));
    await waitFor(() => expect(document.querySelector(".pcard.accepted")).not.toBeNull());
    await user.click(screen.getByRole("button", { name: /Estado/ }));
    const list = await screen.findByTestId("state-list");
    expect(within(list).getByText("Qual é o orçamento aprovado para o piloto?", { selector: "p" })).toBeInTheDocument();
    expect(list.querySelector("blockquote mark")?.textContent).toBe("Qual é o orçamento aprovado para o piloto?");
  });

  it("desfazer devolve a proposta a «desfeita» e acrescenta ao histórico", async () => {
    const user = userEvent.setup();
    setup();
    await capture(user);
    await extract(user);
    await user.click(screen.getByText("Qual é o orçamento aprovado para o piloto?", { selector: ".pcard-main .x" }));
    await user.click(await screen.findByRole("button", { name: "Aceitar" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Desfazer" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    await user.click(await screen.findByRole("tab", { name: /Todas/ }));
    await waitFor(() => expect(document.querySelector(".pcard.undone")).not.toBeNull());
  });

  it("W6: com canReject falso, «r» não envia nada ao servidor (a UI só lê o contrato)", async () => {
    const user = userEvent.setup();
    const { calls } = setup();
    await capture(user);
    await extract(user);
    await user.click(screen.getByText("Qual é o orçamento aprovado para o piloto?", { selector: ".pcard-main .x" }));
    await user.click(await screen.findByRole("button", { name: "Aceitar" }));
    await user.click(await screen.findByRole("tab", { name: /Todas/ }));
    await waitFor(() => expect(document.querySelector(".pcard.accepted")).not.toBeNull());
    const main = document.querySelector<HTMLElement>(".pcard.accepted .pcard-main")!;
    if (main.getAttribute("aria-expanded") !== "true") await user.click(main);
    expect(document.querySelector(".pcard.accepted.open")).not.toBeNull();
    const before = calls.filter((c) => c.path.endsWith("/decision")).length;
    await user.keyboard("r");
    expect(calls.filter((c) => c.path.endsWith("/decision")).length).toBe(before);
    expect(document.querySelector(".pcard.rejected")).toBeNull();
  });
});

describe("revisão: ordem de leitura e filtros", () => {
  it("os cartões seguem a ordem das frases na página", async () => {
    const user = userEvent.setup();
    setup();
    await capture(user);
    await extract(user);
    const cards = [...document.querySelectorAll<HTMLElement>(".pcard")].map((c) => c.dataset.proposal!);
    const inText: string[] = [];
    for (const m of document.querySelectorAll<HTMLElement>("mark.cite")) if (!inText.includes(m.dataset.proposal!)) inText.push(m.dataset.proposal!);
    const withMark = cards.filter((id) => inText.includes(id));
    expect(withMark.length).toBeGreaterThan(1);
    expect(withMark).toEqual(inText);
  });

  it("a nota de atenção não promete lote quando nenhuma proposta o permite", async () => {
    const user = userEvent.setup();
    setup();
    await capture(user);
    await extract(user);
    const note = screen.queryByTestId("attention");
    const batchable = document.querySelector(".batchbar") !== null;
    if (note) expect(batchable ? /lote/.test(note.textContent ?? "") : /^Nenhuma/.test(note.textContent ?? "")).toBe(true);
  });

  it("por omissão só mostra o que falta rever; «Decididas» mostra as outras", async () => {
    const user = userEvent.setup();
    setup();
    await capture(user);
    await extract(user);
    const total = document.querySelectorAll(".pcard").length;
    await user.click(screen.getByText("Qual é o orçamento aprovado para o piloto?", { selector: ".pcard-main .x" }));
    await user.click(await screen.findByRole("button", { name: "Aceitar" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /Decididas \(1\)/ })).toBeInTheDocument());
    expect(document.querySelectorAll(".pcard").length).toBe(total - 1);
    expect(document.querySelector(".pcard.accepted")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Decididas/ }));
    expect(document.querySelectorAll(".pcard")).toHaveLength(1);
    expect(document.querySelector(".pcard.accepted")).not.toBeNull();
    await user.click(screen.getByRole("tab", { name: /Todas/ }));
    expect(document.querySelectorAll(".pcard")).toHaveLength(total);
  });
});

describe("sem API", () => {
  it("mostra o ecrã de ligação, sem inventar dados", async () => {
    setup(async () => { throw new TypeError("Failed to fetch"); });
    expect(await screen.findByText("Não encontro a API do Sift")).toBeInTheDocument();
    expect(screen.queryByLabelText("Texto da página")).toBeNull();
  });
});
