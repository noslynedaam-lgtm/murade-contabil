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
  { arquivo: "src/server/apuracoesFiscaisStore.ts", trecho: /DEFAULT 'Murad Fiscal'/, motivo: "valor gravado no banco" },
  { arquivo: "src/server/documentosFiscaisStore.ts", trecho: /DEFAULT 'Murad Fiscal'/, motivo: "valor gravado no banco" },
  { arquivo: "src/server/dadosDpStore.ts", trecho: /DEFAULT 'Murad Departamento Pessoal'/, motivo: "valor gravado no banco" },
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
  assert.equal(m.name, NOME_SISTEMA); assert.equal(m.short_name, "Contábil");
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

// ===== Etapa 2 (dono, 24/12/2026: "não pode ter vestígio nenhum do Murad") =====
/** Onde a palavra Murad ainda pode aparecer num texto do código, e por quê. Lista curta de propósito. */
const PODE_FICAR: Array<{ re: RegExp; motivo: string }> = [
  { re: /^"Murad Gestão"$/, motivo: 'valor gravado no extrato (ARQUIVO_GESTAO) que separa o Gestão do extrato do banco; não aparece em tela' },
  { re: /(?:chamar você de|sistema se chamava|antes se chamava|chamar o sistema de|sistema) Murad\b|"Murad (?:Fiscal|DP|Contábil)"/, motivo: 'instrução para a assistente entender quem usa o nome antigo' },
  { re: /DEFAULT 'Murad (?:Fiscal|Departamento Pessoal)'/, motivo: 'valor padrão de coluna que já existe no banco (não aparece em tela)' },
];
const ARQUIVOS_DO_NOME = /src\/utils\/(marca|vozNaturalPtBr)\.ts$/; // o nome da assistente mora em marca.ts; vozNaturalPtBr ensina a pronúncia

test('a palavra Murad não sobra solta: o nome da assistente vem só de NOME_ASSISTENTE', async () => {
  const { default: tsc } = await import('typescript');
  const { execFileSync: rodar } = await import('node:child_process');
  const { readFileSync: lerArq } = await import('node:fs');
  const { fileURLToPath: caminho } = await import('node:url');
  const raiz = caminho(new URL('../..', import.meta.url));
  const lista = rodar('git', ['ls-files', 'server.ts', 'src', 'server'], { cwd: raiz, encoding: 'utf8' }).trim().split('\n').filter((a) => /\.tsx?$/.test(a) && !/\.test\./.test(a) && !ARQUIVOS_DO_NOME.test(a));
  const sobras: string[] = []; const usadas = new Set<number>();
  for (const a of lista) {
    const fonte = lerArq(raiz + a, 'utf8'); if (!/Murad|MURAD/.test(fonte)) continue;
    const sf = tsc.createSourceFile(a, fonte, tsc.ScriptTarget.Latest, true, a.endsWith('x') ? tsc.ScriptKind.TSX : tsc.ScriptKind.TS);
    const ver = (n: any): void => {
      const K = tsc.SyntaxKind;
      if (tsc.isStringLiteralLike(n) || tsc.isJsxText(n) || [K.TemplateHead, K.TemplateMiddle, K.TemplateTail].includes(n.kind)) {
        let t = fonte.slice(n.getStart(sf), n.end);
        PODE_FICAR.forEach((e, i) => { const r = new RegExp(e.re.source, e.re.flags.includes('i') ? 'gi' : 'g'); if (r.test(t)) { usadas.add(i); t = t.replace(r, ''); } });
        const m = /(?<![\wÀ-ú/_.@-])(?:Murade?|MURADE?)(?![\wÀ-ú_-])/.exec(t);
        if (m) sobras.push(`${a}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${t.slice(Math.max(0, m.index - 40), m.index + 40)}`);
      }
      tsc.forEachChild(n, ver);
    };
    ver(sf);
  }
  assert.deepEqual(sobras, []);
  assert.deepEqual(PODE_FICAR.filter((_, i) => !usadas.has(i)).map((e) => e.motivo), [], 'exceção que não serve mais: tire da lista');
});

test('Gestão pelo nome curto e arquivos baixados com o nome novo (dono, 24/12/2026: "não ficar nada para trás")', () => {
  const semComentario = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  assert.match(semComentario("src/components/ContasGestaoPainel.tsx"), /Contas do Gestão/);
  assert.doesNotMatch(semComentario("src/components/ContasGestaoPainel.tsx"), /murade? gestão/i);
  // Só fica o valor gravado no extrato (ARQUIVO_GESTAO), que separa o Gestão do extrato do banco: trocar perderia o que já está gravado.
  assert.equal((semComentario("src/server/gestaoFinanceiro.ts").match(/murade? gestão/gi) || []).length, 1);
});
