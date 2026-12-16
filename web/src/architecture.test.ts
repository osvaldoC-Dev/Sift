// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";

/**
 * Teste de arquitetura: a interface NUNCA calcula elegibilidade, verificação, hash nem estado.
 *  - Nada em `src/` (exceto a raiz de composição `src/main.tsx`) importa o servidor falso `mock/`.
 *  - Nada em `src/ui` nem `src/state` valida citações, calcula hashes ou corre as invariantes dos servidores.
 *  - Nada em `src/` deriva `canAccept/canReject/canBatchAccept/canUndo` de `support`, `status`, `type` ou `quote.found`:
 *    a UI só LÊ esses campos do contrato (regra feita sobre a árvore sintática do TypeScript, não com expressões regulares).
 *  - Nenhum texto fixo de estado («Saved», «verificado» sozinho) na interface (critério 30).
 */
export interface Violation { file: string; rule: string }

/** O front só importa o contrato; servidor, núcleo, esquemas e IA são do back-end. Também não há servidor falso. */
const IMPORTS_BACKEND = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](?:@sift\/(?:api|core|schemas|ai)\b|[^"']*\bmock\b)[^"']*["']/;
const FORBIDDEN_IN_UI: Array<[RegExp, string]> = [
  [/checkProposalInvariants/, "a UI não corre invariantes (são do servidor)"],
  [/crypto\.subtle|createHash|sha256|sha-256/i, "a UI não calcula hashes"],
  [/locateQuote|findQuote/, "a UI não procura citações"],
  [/\.indexOf\(\s*[\w.]*quote/i, "a UI não procura a citação no texto: usa start/end do servidor"],
  [/\bSaved\b/, "texto fixo de estado «Saved» (o estado de gravação tem de vir do estado real)"],
  [/[">'`]\s*[Vv]erificado\s*["<'`]/, "«verificado» sozinho: as marcas de citação e de suporte têm de ser separadas"],
];

/** Campos de elegibilidade do contrato (a UI só os lê) e campos de regra (a UI não os pode usar para derivar elegibilidade). */
const ELIGIBILITY_FIELDS = new Set(["canAccept", "canReject", "canBatchAccept", "canUndo"]);
const RULE_FIELDS = new Set(["support", "status", "type", "found"]);
const ELIGIBILITY_NAME = /^(can[A-Z]\w*|is\w*[Ee]ligible\w*|eligible\w*|batchable\w*|selectable\w*|acceptable\w*)$/;

function reads(node: ts.Node, out: Set<string>, deep: boolean): void {
  if (!deep && (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node))) return;
  if (ts.isPropertyAccessExpression(node)) out.add(node.name.text);
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) out.add(node.argumentExpression.text);
  ts.forEachChild(node, (c) => reads(c, out, deep));
}
const hasAny = (found: Set<string>, wanted: Set<string>) => [...found].some((x) => wanted.has(x));

function declaredName(node: ts.Node): { name: string; value: ts.Node } | null {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) return { name: node.name.text, value: node.initializer };
  if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))) return { name: node.name.text, value: node.initializer };
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const l = node.left;
    if (ts.isIdentifier(l)) return { name: l.text, value: node.right };
    if (ts.isPropertyAccessExpression(l)) return { name: l.name.text, value: node.right };
  }
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name && ts.isIdentifier(node.name) && node.body) return { name: node.name.text, value: node.body };
  return null;
}

export function findEligibilityDerivations(file: string, source: string): Violation[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = new Map<string, Violation>();
  const add = (rule: string) => out.set(rule, { file, rule });
  const visit = (node: ts.Node): void => {
    // (a) algo com nome de elegibilidade cujo valor lê support/status/type/found
    const d = declaredName(node);
    if (d && ELIGIBILITY_NAME.test(d.name)) {
      const r = new Set<string>();
      reads(d.value, r, true);
      if (hasAny(r, RULE_FIELDS)) add(`«${d.name}» deriva elegibilidade de support/status/type/found`);
    }
    // (b) a mesma expressão (&&, ||, ??, ?:) mistura um campo de elegibilidade com support/status/type/found
    const mixes =
      (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) ||
      ts.isConditionalExpression(node);
    if (mixes) {
      const r = new Set<string>();
      reads(node, r, false);
      if (hasAny(r, ELIGIBILITY_FIELDS) && hasAny(r, RULE_FIELDS)) add("uma expressão mistura canAccept/canReject/canBatchAccept/canUndo com support/status/type/found");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...out.values()];
}

export function findViolations(file: string, source: string): Violation[] {
  const out: Violation[] = [];
  const base = file.split(/[\\/]/).pop() ?? file;
  const isTest = /\.test\.tsx?$/.test(base) || /(^|[\\/])test[\\/]/.test(file);
  if (isTest) return out;
  if (IMPORTS_BACKEND.test(source)) out.push({ file, rule: "importa o back-end (@sift/api|core|schemas|ai) ou um servidor falso" });
  if (/(^|[\\/])(ui|state)[\\/]/.test(file)) for (const [re, rule] of FORBIDDEN_IN_UI) if (re.test(source)) out.push({ file, rule });
  out.push(...findEligibilityDerivations(file, source));
  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("arquitetura: a interface só mostra, nunca calcula", () => {
  const root = fileURLToPath(new URL("./", import.meta.url));
  const files = walk(root).filter((f) => /\.(ts|tsx)$/.test(f));

  it("encontra os ficheiros da aplicação (o teste não passa por estar a olhar para o vazio)", () => {
    expect(files.some((f) => f.endsWith(`api${sep}client.ts`))).toBe(true);
    expect(files.some((f) => f.endsWith(`ui${sep}Proposals.tsx`))).toBe(true);
    expect(files.some((f) => f.endsWith(`state${sep}useSift.ts`))).toBe(true);
  });

  it("nenhum ficheiro de src/ viola as regras", () => {
    const violations = files.flatMap((f) => findViolations(relative(root, f), readFileSync(f, "utf8")));
    expect(violations).toEqual([]);
  });

  it("o detetor falha quando a UI importa o servidor falso (mutação)", () => {
    expect(findViolations("ui/Editor.tsx", `import { MockServer } from "../../mock";`)).toHaveLength(1);
    expect(findViolations("state/useSift.ts", `const m = await import("../../mock/server");`)).toHaveLength(1);
    expect(findViolations("main.tsx", `import { createMockTransport } from "../mock";`)).toHaveLength(1);
    expect(findViolations("ui/X.tsx", `import { buildApp } from "@sift/api";`)).toHaveLength(1);
    expect(findViolations("state/useSift.ts", `import { x } from "@sift/core";`)).toHaveLength(1);
    expect(findViolations("api/client.ts", `import { ResponseSchemas } from "@sift/contract";`)).toEqual([]);
  });

  it("o detetor falha quando a UI calcula verificação ou hash (mutações)", () => {
    expect(findViolations("ui/X.tsx", `import { checkProposalInvariants } from "@sift/contract";`)).toHaveLength(1);
    expect(findViolations("ui/X.tsx", `const h = await crypto.subtle.digest("SHA-256", b);`)).toHaveLength(1);
    expect(findViolations("ui/X.tsx", `const i = source.text.indexOf(p.quote.text);`)).toHaveLength(1);
  });

  it("o detetor falha com texto fixo de estado (critério 30)", () => {
    expect(findViolations("ui/Editor.tsx", `const a = <span>Saved</span>;`)).toHaveLength(1);
    expect(findViolations("ui/X.tsx", `const a = <span className="k">Verificado</span>;`)).toHaveLength(1);
    expect(findViolations("ui/X.tsx", `const a = "não verificado";`)).toEqual([]); // o rótulo de suporte é legítimo
  });

  describe("mutações: a UI não pode derivar elegibilidade (regra nova)", () => {
    const bad = (code: string) => findViolations("ui/X.tsx", code).length;
    it("apanha o lote calculado a partir de support/status (a mutação M7 da v1)", () => {
      expect(bad(`const eligible = proposals.filter((p) => p.support === "full" && p.status === "pending").length;`)).toBe(1);
    });
    it("apanha elegibilidade calculada a partir de type e quote.found", () => {
      expect(bad(`const canBatch = p.type === "question" && p.quote.found === 1;`)).toBe(1);
      expect(bad(`const isEligible = (p) => p.quote.found === 1;`)).toBe(1);
      expect(bad(`function selectableIds(ps) { return ps.filter((p) => p.type !== "decision"); }`)).toBe(1);
    });
    it("apanha uma atribuição e uma propriedade com nome de elegibilidade", () => {
      expect(bad(`x.canAccept = p.status === "pending";`)).toBe(1);
      expect(bad(`const view = { canReject: p.support !== "none" };`)).toBe(1);
    });
    it("apanha a mistura de um campo do contrato com support/status numa só expressão", () => {
      expect(bad(`const off = !(p.canAccept.ok && p.support !== "none");`)).toBe(1);
      expect(bad(`const show = sel.status === "pending" && !sel.canAccept.ok;`)).toBe(1);
      expect(bad(`const t = p.canBatchAccept.ok ? p.type : "x";`)).toBe(1);
    });
    it("NÃO apanha o que é só ler o contrato ou só mostrar support/status", () => {
      expect(bad(`const eligibleCount = proposals.filter((p) => p.canBatchAccept.ok).length;`)).toBe(0);
      expect(bad(`const pending = proposals.filter((p) => p.status === "pending").length;`)).toBe(0);
      expect(bad(`const off = busy || !p.canAccept.ok;`)).toBe(0);
      expect(bad(`const cls = p.support === "full" ? "ok" : p.support === "partial" ? "warn" : "bad";`)).toBe(0);
      expect(bad(`const m = p.canAccept.ok ? (p.canBatchAccept.ok ? "lote" : "só uma") : "bloqueada";`)).toBe(0);
    });
  });
});
