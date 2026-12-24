/** Pastas a partir do nome da página, como no Obsidian: «Reuniões/Ata de março» fica na pasta «Reuniões».
 *  Não muda nada no servidor: a fonte guarda o nome tal como está; a árvore é só apresentação. */
export interface PageNode { kind: "page"; id: string; label: string }
export interface FolderNode { kind: "folder"; path: string; name: string; children: TreeNode[]; pages: number }
export type TreeNode = PageNode | FolderNode;

/** Segmentos do nome: separa por «/», apara espaços e ignora vazios. Um nome sem segmentos válidos usa o nome inteiro. */
export function segmentsOf(name: string): string[] {
  const segs = name.split("/").map((x) => x.trim()).filter((x) => x !== "");
  return segs.length > 0 ? segs : [name.trim() || "Sem título"];
}

/** Ordem: a de chegada (a mesma da barra). Pastas e páginas ficam pela ordem em que apareceram. */
export function buildTree(entries: readonly { id: string; name: string }[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const e of entries) {
    const segs = segmentsOf(e.name);
    let level = root;
    let path = "";
    for (let i = 0; i < segs.length - 1; i++) {
      path = path === "" ? segs[i]! : `${path}/${segs[i]}`;
      let f = level.find((n): n is FolderNode => n.kind === "folder" && n.path === path);
      if (!f) { f = { kind: "folder", path, name: segs[i]!, children: [], pages: 0 }; level.push(f); }
      f.pages += 1;
      level = f.children;
    }
    level.push({ kind: "page", id: e.id, label: segs[segs.length - 1]! });
  }
  return root;
}

/** Todos os ids de páginas dentro de uma pasta (para somar contadores). */
export function pageIds(n: TreeNode): string[] {
  return n.kind === "page" ? [n.id] : n.children.flatMap(pageIds);
}
