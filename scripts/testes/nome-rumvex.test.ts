// Troca de nome Murad → Rumvex (dono, 24/12/2026): nenhum texto visível pode voltar a chamar o SISTEMA de Murad(e).
// A assistente continua "Murad"; "Murad Contabilidade" é o escritório; "Murad Gestão" é outro sistema.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { ehPedidoDeTour } from "../../src/data/tourMurad";
import { ehPerguntaSeTem } from "../../src/data/agenteAgil";
import { comMarcaNova, mesmoSistema, NOME_SISTEMA } from "../../src/utils/marca";

const RAIZ = fileURLToPath(new URL("../..", import.meta.url));
const NOME_ANTIGO = /\bMurade? (Fiscal|DP|Cont[áa]bil(?!idade)|Departamento Pessoal|Fisco)|\b(sistemas?|arquivo|pacote|Escola) Murade?\b|(?<![\wÀ-ú])(o|do|no|ao|pelo) Murade?\b(?! Gest[ãa]o| Contabilidade| Assessoria)/i;

/** Exceções: trecho exato da linha e por que fica. Nada aqui é texto de tela. */
const EXCECOES: Array<{ arquivo: string; trecho: RegExp; motivo: string }> = [
  { arquivo: "server.ts", trecho: /sistemaEsperado: "Murade Fiscal"|consultarOrigemRemota\(/, motivo: "nome que os outros sistemas respondem no aperto de mão (aceita também o novo)" },
  { arquivo: "server.ts", trecho: /^\s*(res\.json\(\{ )?(return res\.json\(\{ sucesso: true, )?(sistema|system|integracao|origem): "MURADE? |sistema: "Murad Contábil", \.\.\.m/i, motivo: "campo de API lido por outros sistemas" },
  { arquivo: "src/server/apuracoesFiscaisStore.ts", trecho: /DEFAULT 'Murad Fiscal'|sistema === "fiscoia"/, motivo: "valor gravado no banco" },
  { arquivo: "src/server/documentosFiscaisStore.ts", trecho: /DEFAULT 'Murad Fiscal'/, motivo: "valor gravado no banco" },
  { arquivo: "src/server/dadosDpStore.ts", trecho: /DEFAULT 'Murad Departamento Pessoal'/, motivo: "valor gravado no banco" },
  { arquivo: "src/server/authContabil.ts", trecho: /marcarDisponivelNaChegada\(|empresa\.regimeOrigem = /, motivo: "valor gravado no banco" },
];

function arquivos(pasta: string): string[] {
  return readdirSync(pasta).flatMap((n) => {
    const f = join(pasta, n);
    return statSync(f).isDirectory() ? arquivos(f) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [f] : [];
  });
}

/** Textos do arquivo (strings, modelos e texto de JSX), sem comentários, com a linha onde aparecem. */
function textos(caminho: string): Array<{ linha: number; texto: string }> {
  const fonte = ts.createSourceFile(caminho, readFileSync(caminho, "utf8"), ts.ScriptTarget.Latest, true, caminho.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const saida: Array<{ linha: number; texto: string }> = [];
  const ver = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) {
      const inicio = fonte.getLineAndCharacterOfPosition(ts.isJsxText(n) ? n.pos : n.getStart(fonte)).line;
      n.getText(fonte) && fonte.text.slice(ts.isJsxText(n) ? n.pos : n.getStart(fonte), n.end).split("\n").forEach((texto, i) => saida.push({ linha: inicio + i, texto }));
    }
    ts.forEachChild(n, ver);
  };
  ver(fonte);
  return saida;
}

test("nenhum texto visível chama o sistema de Murad(e)", () => {
  const usadas = new Set<number>(); const sobrou: string[] = [];
  for (const f of [join(RAIZ, "server.ts"), ...arquivos(join(RAIZ, "src"))]) {
    const nome = relative(RAIZ, f).replace(/\\/g, "/"); const linhas = readFileSync(f, "utf8").split("\n");
    for (const { linha, texto } of textos(f)) {
      if (!NOME_ANTIGO.test(texto)) continue;
      const i = EXCECOES.findIndex((e) => e.arquivo === nome && e.trecho.test(linhas[linha]));
      if (i >= 0) usadas.add(i); else sobrou.push(`${nome}:${linha + 1} ${texto.trim().slice(0, 120)}`);
    }
  }
  assert.deepEqual(sobrou, []);
  assert.deepEqual(EXCECOES.filter((_, i) => !usadas.has(i)).map((e) => `${e.arquivo} ${e.trecho}`), [], "exceção que não é mais usada: tire da lista");
});

test("página, manifesto, service worker e páginas soltas usam o nome novo", () => {
  for (const f of ["index.html", "metadata.json", ...readdirSync(join(RAIZ, "public")).filter((n) => /\.(html|js|webmanifest)$/.test(n)).map((n) => `public/${n}`)]) {
    assert.doesNotMatch(readFileSync(join(RAIZ, f), "utf8"), NOME_ANTIGO, f);
  }
  const m = JSON.parse(readFileSync(join(RAIZ, "public/manifest.webmanifest"), "utf8"));
  assert.equal(m.name, NOME_SISTEMA); assert.equal(m.short_name, NOME_SISTEMA);
  assert.equal(m.start_url, "/"); assert.equal(m.scope, "/"); assert.equal(m.id, undefined, "não mudar o id: o aplicativo já instalado viraria outro");
  for (const i of m.icons) assert.ok(existsSync(join(RAIZ, "public", i.src.split("?")[0])), i.src);
  for (const n of ["simbolo-rumvex.png", "logo-rumvex-fundo-escuro.png", "apple-touch-icon.png", "favicon-48.png"]) assert.ok(existsSync(join(RAIZ, "public", n)), n);
});

test("texto gravado com o nome antigo aparece com o novo; assistente, escritório e Gestão não mudam", () => {
  assert.equal(comMarcaNova("📕 Origem: MURAD FISCAL"), "📕 Origem: RUMVEX FISCAL");
  assert.equal(comMarcaNova("📙 Origem: MURAD Contábil"), "📙 Origem: RUMVEX Contábil");
  assert.equal(comMarcaNova("Murade Departamento Pessoal"), "Rumvex Departamento Pessoal");
  for (const t of ["Murad", "Murad Contabilidade", "Murad Gestão", "a Murad respondeu"]) assert.equal(comMarcaNova(t), t);
});

test("aperto de mão entre sistemas aceita o nome antigo e o novo, e recusa outro sistema", () => {
  assert.equal(mesmoSistema("Murade Fiscal", "Murade Fiscal"), true);
  assert.equal(mesmoSistema("Rumvex Fiscal", "Murade Fiscal"), true);
  assert.equal(mesmoSistema("Rumvex Departamento Pessoal", "Murade Departamento Pessoal"), true);
  for (const x of ["Rumvex Contábil", "Fiscal", "", null, undefined, 1]) assert.equal(mesmoSistema(x, "Murade Fiscal"), false);
});

test("quem fala ou digita o nome novo é entendido (e o antigo continua valendo)", () => {
  for (const f of ["me mostra o rumvex", "me mostra o murad", "Murad, me mostra todas as telas do rumvex"]) assert.equal(ehPedidoDeTour(f), true, f);
  for (const f of ["o rumvex faz SPED?", "o murad faz SPED?"]) assert.equal(ehPerguntaSeTem(f), true, f);
});
