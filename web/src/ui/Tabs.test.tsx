import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createClient } from "../api/client";
import { realTransport } from "../test/realApi";

type U = ReturnType<typeof userEvent.setup>;
const mount = () => { const real = realTransport(); render(<App client={createClient(real.transport, "local")} apiUrl="http://x" />); };
async function addPage(user: U, name: string, text: string, first = false) {
  if (!first) await user.click(await screen.findByRole("button", { name: /Nova página/ }));
  await user.type(await screen.findByLabelText("Título"), name);
  await user.click(screen.getByLabelText("Texto da página"));
  await user.paste(text);
  await user.click(screen.getByRole("button", { name: "Guardar página" }));
  await screen.findByTestId("source-text");
}
const crumb = () => document.querySelector(".crumb")?.textContent;
const tabNames = () => screen.queryAllByRole("tab").map((t) => t.textContent);
const tab = (n: string) => screen.getByRole("tab", { name: n });
const closeBtn = (n: string) => screen.getByRole("button", { name: `Fechar o separador ${n}` });
const openFromSide = async (user: U, name: string) => { const all = await screen.findAllByRole("button", { name: new RegExp(`^${name}`) }); await user.click(all[all.length - 1]!); };

beforeEach(() => { window.localStorage.clear(); });

describe("separadores de páginas (API real)", () => {
  it("T1/T2: cada página aberta tem um separador; o ativo está selecionado; reabrir não duplica; clicar troca de página", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Alfa", "texto alfa", true);
    await addPage(user, "Beta", "texto beta");
    await waitFor(() => expect(tabNames()).toEqual(["Alfa", "Beta"]));
    expect(tab("Beta")).toHaveAttribute("aria-selected", "true");
    expect(tab("Alfa")).toHaveAttribute("aria-selected", "false");
    await openFromSide(user, "Alfa");
    await waitFor(() => expect(crumb()).toBe("Alfa"));
    expect(tabNames()).toEqual(["Alfa", "Beta"]); // sem duplicado
    expect(tab("Alfa")).toHaveAttribute("aria-selected", "true");
    await user.click(tab("Beta"));
    await waitFor(() => expect(crumb()).toBe("Beta"));
    expect(screen.getByRole("tablist", { name: "Páginas abertas" })).toBeInTheDocument();
  });

  it("T3: fechar o ativo passa para a direita, senão a esquerda, senão a página nova; fechar outro não muda o ativo", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "A1", "a", true); await addPage(user, "B1", "b"); await addPage(user, "C1", "c");
    await user.click(tab("A1")); await waitFor(() => expect(crumb()).toBe("A1"));
    await user.click(closeBtn("C1")); // não ativo
    expect(crumb()).toBe("A1");
    expect(tab("A1")).toHaveAttribute("aria-selected", "true");
    expect(tabNames()).toEqual(["A1", "B1"]);
    await user.click(closeBtn("A1")); // ativo, direita
    await waitFor(() => expect(crumb()).toBe("B1"));
    expect(tabNames()).toEqual(["B1"]);
    await user.click(closeBtn("B1")); // último → rascunho
    expect(await screen.findByLabelText("Título")).toBeInTheDocument();
    expect(tabNames()).toEqual([]);
  });

  it("T3b: fechar o último da fila ativa o da esquerda", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "P1", "a", true); await addPage(user, "P2", "b");
    await user.click(closeBtn("P2"));
    await waitFor(() => expect(crumb()).toBe("P1"));
  });

  it("T8: clique do meio fecha; fechar não apaga a página (continua na barra lateral e reabre-se)", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Solo", "x", true); await addPage(user, "Duo", "y");
    fireEvent(tab("Solo"), new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await waitFor(() => expect(tabNames()).toEqual(["Duo"]));
    await openFromSide(user, "Solo");
    await waitFor(() => expect(tabNames()).toEqual(["Duo", "Solo"]));
    expect(crumb()).toBe("Solo");
    expect(screen.getByTestId("source-text").textContent).toBe("x");
  });

  it("T1: abrir por uma ligação [[…]] também cria o separador", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Meta", "alvo", true);
    await addPage(user, "Fonte", "ver [[Meta]]");
    await user.click(tab("Meta")); await user.click(closeBtn("Meta"));
    await waitFor(() => expect(crumb()).toBe("Fonte"));
    await user.click(screen.getByRole("link", { name: "Abrir a página Meta" }));
    await waitFor(() => expect(tabNames()).toEqual(["Fonte", "Meta"]));
  });

  it("T4: uma nova versão substitui o separador da anterior", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Plano", "v1 do plano", true);
    await addPage(user, "Outro", "o");
    await user.click(tab("Plano")); await waitFor(() => expect(crumb()).toBe("Plano"));
    await user.click(screen.getByRole("button", { name: /Nova versão/ }));
    const area = await screen.findByLabelText("Texto da página");
    await user.click(area); await user.paste(" mais");
    await user.click(screen.getByRole("button", { name: /Guardar (página|versão)/ }));
    await screen.findByTestId("source-text");
    await waitFor(() => expect(screen.getByTestId("source-text").textContent).toContain("mais"));
    expect(tabNames()).toEqual(["Plano", "Outro"]); // mesma posição, sem repetido
  });

  it("T5: sobrevivem a recarregar (mesma API, app nova)", async () => {
    const user = userEvent.setup();
    const real = realTransport();
    const first = render(<App client={createClient(real.transport, "local")} apiUrl="http://x" />);
    await addPage(user, "Persiste", "p", true); await addPage(user, "Tambem", "q");
    first.unmount();
    window.localStorage.setItem("sift.tabs", JSON.stringify([...(JSON.parse(window.localStorage.getItem("sift.tabs") ?? "[]") as string[]), "id-que-nao-existe"]));
    render(<App client={createClient(real.transport, "local")} apiUrl="http://x" />);
    await waitFor(() => expect(tabNames()).toEqual(["Persiste", "Tambem", "Nova página"])); // depois de recarregar, a app abre na página nova
  });

  it("T5b: lixo guardado não rebenta a app", async () => {
    window.localStorage.setItem("sift.tabs", "{não é json");
    mount();
    expect(await screen.findByLabelText("Título")).toBeInTheDocument();
    expect(tabNames()).toEqual([]);
  });

  it("T6/T7: o rascunho é um separador; fechá-lo não apaga o texto; «+» volta a abri-lo", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Real", "r", true);
    await user.click(screen.getByRole("button", { name: "Novo separador" }));
    const area = await screen.findByLabelText("Texto da página");
    await user.click(area); await user.paste("rascunho importante");
    expect(tabNames()).toEqual(["Real", "Nova página"]);
    await user.click(closeBtn("Nova página"));
    await waitFor(() => expect(crumb()).toBe("Real"));
    await user.click(screen.getByRole("button", { name: "Novo separador" }));
    expect(await screen.findByLabelText("Texto da página")).toHaveTextContent("rascunho importante");
  });

  it("T8: ←/→ movem o foco entre separadores; só o ativo entra na ordem do Tab", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "K1", "a", true); await addPage(user, "K2", "b"); await addPage(user, "K3", "c");
    tab("K3").focus();
    await user.keyboard("{ArrowLeft}");
    expect(tab("K2")).toHaveFocus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(tab("K1")).toHaveFocus(); // dá a volta
    expect(tab("K1")).toHaveAttribute("tabindex", "-1");
    expect(tab("K3")).toHaveAttribute("tabindex", "0");
  });

  it("T9: sem páginas nem texto não há barra; nas Definições também não", async () => {
    const user = userEvent.setup(); mount();
    await screen.findByLabelText("Título");
    expect(screen.queryByRole("tablist")).toBeNull();
    await addPage(user, "Z", "z", true);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    await user.keyboard("{Control>},{/Control}");
    await waitFor(() => expect(screen.queryByRole("tablist")).toBeNull());
  });

  it("T4b: abrir a versão ANTIGA pela barra lateral não cria separador novo nem entra em ciclo", async () => {
    const user = userEvent.setup(); mount();
    await addPage(user, "Doc", "um", true);
    await user.click(screen.getByRole("button", { name: /Nova versão/ }));
    await user.click(await screen.findByLabelText("Texto da página")); await user.paste(" dois");
    await user.click(screen.getByRole("button", { name: /Guardar (página|versão)/ }));
    await waitFor(() => expect(screen.getByTestId("source-text").textContent).toBe("um dois"));
    const rows = await screen.findAllByRole("button", { name: /^Doc/ });
    await user.click(rows[0]!); // a versão antiga
    await waitFor(() => expect(screen.getByTestId("source-text").textContent).toBe("um"));
    expect(tabNames()).toEqual(["Doc"]);
  });
});
