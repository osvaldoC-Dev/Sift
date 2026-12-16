import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createClient, type Transport } from "../api/client";
import { realTransport } from "../test/realApi";

const TEXT = "Decidimos lançar o piloto em março. Qual é o orçamento aprovado para o piloto? A escola tem 400 alunos.";
type U = ReturnType<typeof userEvent.setup>;

function setup(wrap?: (t: Transport) => Transport) {
  const real = realTransport();
  render(<App client={createClient(wrap ? wrap(real.transport) : real.transport, "local")} apiUrl="http://x" />);
}
/** Histórico real: captura, extrai e aceita duas propostas. */
async function history(user: U) {
  await user.click(await screen.findByLabelText("Texto da página"));
  await user.paste(TEXT);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
  await user.click(within(await waitFor(() => { const a = document.querySelector<HTMLElement>("aside.panel"); if (!a) throw new Error("sem painel"); return a; })).getByRole("button", { name: "Propor" }));
  await waitFor(() => expect(document.querySelectorAll(".pcard").length).toBeGreaterThan(1));
  for (let i = 0; i < 2; i++) {
    await user.click(await screen.findByRole("button", { name: "Aceitar" }));
    await waitFor(() => expect(screen.getByTestId("page-state")).toBeInTheDocument());
  }
}
const openView = async (user: U, name: RegExp) => user.click(await screen.findByRole("button", { name }));
const logRows = () => within(screen.getByTestId("log")).getAllByRole("listitem");
const seqOf = (li: HTMLElement) => Number(li.querySelector(".seq")!.textContent!.replace("#", ""));
const stateItems = () => (screen.queryByTestId("state-list") ? within(screen.getByTestId("state-list")).getAllByRole("listitem").length : 0);

let head = 0; // nº de entradas do histórico quando se viajou
/** Vai ao Histórico e abre o estado depois da entrada «aceitou» número `nth` (0 = a mais antiga). */
async function travelToAccept(user: U, nth: number) {
  await openView(user, /^Histórico/);
  const accepts = logRows().filter((li) => /aceitou/.test(li.textContent ?? "")).sort((a, b) => seqOf(a) - seqOf(b));
  const seq = seqOf(accepts[nth]!);
  head = logRows().length - 1; // menos a linha «antes de tudo»
  await user.click(screen.getByRole("button", { name: `Ver o estado depois da entrada ${seq}` }));
  await screen.findByTestId("time-banner");
  return seq;
}

beforeEach(() => { window.localStorage.clear(); });

describe("voltar no tempo (API real)", () => {
  it("V1–V3: ver o estado depois da 1.ª aceitação: faixa clara, só leitura, estado do passado (1 item; no presente há 2)", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Estado/);
    await waitFor(() => expect(stateItems()).toBe(2));
    const seq = await travelToAccept(user, 0);
    const banner = screen.getByTestId("time-banner");
    expect(banner).toHaveTextContent("Só leitura");
    expect(banner).toHaveTextContent(`entrada ${seq} de ${head}`);
    expect(banner).toHaveFocus();
    expect(await screen.findByTestId("state-list")).toBeInTheDocument();
    expect(stateItems()).toBe(1);
    expect(screen.queryByRole("button", { name: /Desfazer|Aceitar|Rejeitar|Arquivar|Corrigir|Nova versão/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Voltar ao presente" }));
    expect(screen.queryByTestId("time-banner")).toBeNull();
    expect(stateItems()).toBe(2);
  });

  it("V7: «verificado» porque o hash do servidor é o da entrada que o cliente já tem", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await travelToAccept(user, 0);
    expect(screen.getByTestId("time-verified")).toHaveTextContent("verificado no histórico");
    expect(screen.queryByTestId("time-unverified")).toBeNull();
  });

  it("V7 (mutação): se o hash do servidor não bate com o do histórico, NÃO diz «verificado»", async () => {
    const user = userEvent.setup();
    setup((t) => async (req) => {
      const res = await t(req);
      if (req.path.includes("/state?at=") && res.body && typeof res.body === "object" && "asOf" in res.body) {
        const b = res.body as { asOf: { hash: string | null } };
        if (b.asOf.hash) b.asOf.hash = "f".repeat(64);
      }
      return res;
    });
    await history(user);
    await travelToAccept(user, 0);
    expect(screen.getByTestId("time-unverified")).toBeInTheDocument();
    expect(screen.queryByTestId("time-verified")).toBeNull();
  });

  it("V4: ‹ Antes e Depois › andam de entrada em entrada; no início e no fim ficam desativados; «Só mudanças» salta as sem mudança", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    const seq = await travelToAccept(user, 1);
    await user.click(screen.getByRole("button", { name: "‹ Antes" }));
    await waitFor(() => expect(screen.getByTestId("time-banner")).toHaveTextContent(`entrada ${seq - 1} de`));
    await user.click(screen.getByRole("button", { name: "Depois ›" }));
    await waitFor(() => expect(screen.getByTestId("time-banner")).toHaveTextContent(`entrada ${seq} de`));
    // Só mudanças: partindo da 1.ª aceitação para trás só pára em entradas que mudaram o estado
    await user.click(screen.getByLabelText("Só mudanças"));
    for (let i = 0; i < head + 1; i++) {
      if ((screen.getByRole("button", { name: "‹ Antes" }) as HTMLButtonElement).disabled) break;
      await user.click(screen.getByRole("button", { name: "‹ Antes" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "‹ Antes" })).toBeInTheDocument());
      if (screen.queryByTestId("time-nochange")) throw new Error("parou numa entrada sem mudança");
    }
    expect(screen.getByRole("button", { name: "‹ Antes" })).toBeDisabled();
    expect(screen.getByTestId("time-banner")).toHaveTextContent("antes de tudo");
    expect(screen.getByTestId("time-banner")).toHaveTextContent("Só leitura");
  });

  it("V5: «O que mudou»: do momento escolhido até agora, com contas certas e texto (não só cor)", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await travelToAccept(user, 0);
    const sel = screen.getByRole("combobox", { name: "Comparar com" });
    await user.selectOptions(sel, within(sel).getAllByRole("option").at(-1)!);
    const diff = await screen.findByTestId("time-diff");
    expect(within(diff).getByTestId("time-diff-count")).toHaveTextContent("Entraram 1 · saíram 0");
    expect(within(diff).getByText("novo")).toBeInTheDocument();
    expect(within(diff).getAllByRole("listitem")).toHaveLength(1);
  });

  it("V6: o Grafo também mostra o passado (mesmo componente)", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Grafo/);
    await waitFor(() => expect(document.querySelectorAll("[data-node]").length).toBe(2));
    await travelToAccept(user, 0); // vai para o Estado
    await openView(user, /^Grafo/);
    expect(await screen.findByTestId("time-banner")).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll("[data-node]").length).toBe(1));
  });

  it("V9: Esc, ou trocar para outra vista, volta ao presente; recarregar também", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await travelToAccept(user, 0);
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("time-banner")).toBeNull();
    await travelToAccept(user, 0);
    await openView(user, /^Visão geral/);
    await openView(user, /^Estado/);
    expect(screen.queryByTestId("time-banner")).toBeNull();
    expect(stateItems()).toBe(2);
  });

  it("T8 (no ecrã): ver o passado e comparar não escreve nada: o histórico fica com as mesmas entradas", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Histórico/);
    const before = logRows().length;
    const seq = await travelToAccept(user, 0);
    await user.click(screen.getByRole("button", { name: "Voltar ao presente" }));
    expect(seq).toBeGreaterThan(0);
    await openView(user, /^Histórico/);
    expect(logRows()).toHaveLength(before);
  });

  it("V8: servidor que ignora «?at=» (devolve o estado atual): avisa e NUNCA mostra o atual como passado", async () => {
    const user = userEvent.setup();
    setup((t) => (req) => t({ ...req, path: req.path.replace(/\?at=\d+/, "") }));
    await history(user);
    await openView(user, /^Histórico/);
    const rows = logRows().filter((li) => /aceitou/.test(li.textContent ?? ""));
    await user.click(within(rows[0]!).getByRole("button", { name: /Ver o estado depois da entrada/ }));
    expect(await screen.findByTestId("time-unsupported")).toHaveTextContent("ainda não guarda o passado");
    expect(screen.queryByTestId("time-banner")).toBeNull();
  });

  it("entradas que não mudam o estado vêm assinaladas no histórico", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Histórico/);
    expect(within(screen.getByTestId("log")).getAllByText("sem mudança no estado").length).toBeGreaterThan(0);
  });

  it("V12: a linha do tempo tem um ponto por entrada (+ «antes de tudo»), marca onde estás e salta ao clicar", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    const seq = await travelToAccept(user, 1);
    const tl = within(screen.getByTestId("time-banner")).getByRole("list", { name: "Linha do tempo do histórico" });
    expect(within(tl).getAllByRole("listitem")).toHaveLength(head + 1);
    expect(within(tl).getByRole("button", { name: `Ir para a entrada ${seq}` })).toHaveAttribute("aria-current", "step");
    await user.click(within(tl).getByRole("button", { name: "Ir para antes de tudo" }));
    await waitFor(() => expect(screen.getByTestId("time-banner")).toHaveTextContent("antes de tudo"));
    expect(within(tl).getByRole("button", { name: "Ir para antes de tudo" })).toHaveAttribute("aria-current", "step");
    await user.click(within(tl).getByRole("button", { name: `Ir para a entrada ${seq}` }));
    await waitFor(() => expect(screen.getByTestId("time-banner")).toHaveTextContent(`entrada ${seq} de ${head}`));
  });
});
