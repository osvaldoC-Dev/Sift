import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createClient } from "../api/client";
import { realTransport } from "../test/realApi";

beforeEach(() => { window.localStorage.clear(); });
async function pagina(user: ReturnType<typeof userEvent.setup>) {
  render(<App client={createClient(realTransport().transport, "local")} apiUrl="http://x" />);
  await user.type(await screen.findByLabelText("Título"), "Ata");
  await user.click(screen.getByLabelText("Texto da página"));
  await user.paste("Decidimos usar Postgres.");
}

describe("botões principais", () => {
  it("B1/B2: «Guardar página» (neutro, sem ícone) e depois só um «Propor» com o painel aberto", async () => {
    const user = userEvent.setup();
    await pagina(user);
    const save = screen.getByRole("button", { name: "Guardar página" });
    expect(save).toHaveClass("main");
    expect(save.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("button", { name: /Capturar|Extrair propostas/ })).toBeNull();
    await user.click(save);
    await screen.findByTestId("source-text");
    const propor = await screen.findAllByRole("button", { name: "Propor" });
    expect(propor).toHaveLength(1); // B3: só o do painel
    expect(propor[0]).toHaveClass("main");
    expect(propor[0]!.querySelector("svg")).toBeNull();
    expect(document.querySelector("aside.panel svg.lucide-sparkles")).toBeNull(); // sem faíscas no painel vazio
  });

  it("B3: com o painel fechado aparece o «Propor» do topo (nunca dois)", async () => {
    const user = userEvent.setup();
    await pagina(user);
    await user.click(screen.getByRole("button", { name: "Guardar página" }));
    await screen.findByTestId("source-text");
    await user.click(screen.getByRole("button", { name: "Propostas" })); // fecha o painel
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Propor" })).toHaveLength(1));
    expect(document.querySelector("aside.panel")).toBeNull();
    expect(screen.getByRole("button", { name: "Propor" }).closest("header")).not.toBeNull();
  });
});
