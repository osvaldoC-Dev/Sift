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


beforeEach(() => { window.localStorage.clear(); });

describe("arquivar e corrigir (API real)", () => {
  it("A1: Arquivar tira o item do estado, aparece em «Arquivados» e o Desfazer devolve-o", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Estado/);
    await waitFor(() => expect(stateItems()).toBe(2));
    await user.click(screen.getAllByRole("button", { name: /^Arquivar:/ })[0]!);
    await waitFor(() => expect(stateItems()).toBe(1));
    const retired = await screen.findByTestId("retired");
    expect(retired).toHaveTextContent("Arquivados e substituídos (1)");
    await user.click(within(retired).getByText(/Arquivados e substituídos/));
    expect(within(retired).getByText("arquivado")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Desfazer a última mudança" }));
    await waitFor(() => expect(stateItems()).toBe(2));
    expect(screen.queryByTestId("retired")).toBeNull();
  });

  it("A2: Corrigir cria um item novo, o antigo fica «substituído» e avisa que o texto novo não é verificado", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Estado/);
    await waitFor(() => expect(stateItems()).toBe(2));
    await user.click(screen.getAllByRole("button", { name: /^Corrigir:/ })[0]!);
    expect(screen.getByText(/não é verificado contra a fonte/)).toBeInTheDocument();
    const box = screen.getByLabelText("Texto corrigido");
    await user.clear(box);
    await user.type(box, "Texto corrigido pela pessoa.");
    await user.click(screen.getByRole("button", { name: "Guardar correção" }));
    await waitFor(() => expect(screen.getByText("Texto corrigido pela pessoa.")).toBeInTheDocument());
    expect(stateItems()).toBe(2);
    const retired = screen.getByTestId("retired");
    await user.click(within(retired).getByText(/Arquivados e substituídos/));
    expect(within(retired).getByText("substituído")).toBeInTheDocument();
    expect(retired).toHaveTextContent("agora: «Texto corrigido pela pessoa.»");
  });

  it("A3: texto igual ao atual → o servidor recusa e a interface mostra o motivo, sem alterar o estado", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Estado/);
    await waitFor(() => expect(stateItems()).toBe(2));
    await user.click(screen.getAllByRole("button", { name: /^Corrigir:/ })[0]!);
    await user.click(screen.getByRole("button", { name: "Guardar correção" }));
    await waitFor(() => expect(document.body).toHaveTextContent(/igual ao atual/));
    expect(stateItems()).toBe(2);
    expect(screen.queryByTestId("retired")).toBeNull();
  });

  it("A4: no passado não há botões de arquivar/corrigir", async () => {
    const user = userEvent.setup();
    setup();
    await history(user);
    await openView(user, /^Histórico/);
    await user.click(screen.getAllByRole("button", { name: /Ver o estado depois da entrada/ })[1]!);
    await screen.findByTestId("time-banner");
    expect(screen.queryByRole("button", { name: /^(Arquivar|Corrigir):/ })).toBeNull();
  });

  it("A5: se o servidor diz que não pode (canCorrect/canArchive bloqueados), o botão fica desativado e mostra o motivo", async () => {
    const user = userEvent.setup();
    setup((t) => async (req) => {
      const res = await t(req);
      if (req.method === "GET" && /\/state$/.test(req.path) && res.body && typeof res.body === "object" && "items" in res.body) {
        for (const it of (res.body as { items: Array<Record<string, unknown>> }).items) { it.canCorrect = { ok: false, code: "core_refused" }; it.canArchive = { ok: false, code: "already_archived" }; }
      }
      return res;
    });
    await history(user);
    await openView(user, /^Estado/);
    await waitFor(() => expect(stateItems()).toBe(2));
    for (const b of screen.getAllByRole("button", { name: /^(Arquivar|Corrigir):/ })) expect(b).toBeDisabled();
    expect(screen.getAllByTestId("item-blocked")[0]).toHaveTextContent("Este item já está arquivado.");
  });
});
