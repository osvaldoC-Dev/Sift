import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import { App } from "./ui/App";
import { createClient, fetchTransport } from "./api/client";
import "./styles.css";

// Não há servidor falso no produto: a interface fala sempre com a API do Sift.
const apiUrl = (import.meta.env.VITE_SIFT_API as string | undefined) ?? "http://127.0.0.1:8787";
const project = (import.meta.env.VITE_SIFT_PROJECT as string | undefined) ?? "local";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App client={createClient(fetchTransport(apiUrl), project)} apiUrl={apiUrl} project={project} />
  </StrictMode>,
);
