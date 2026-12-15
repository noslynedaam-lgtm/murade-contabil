// Conferidor permanente do botão mudo (pente fino de botões, rodada 3 — 15/12/2026).
// Falha quando um botão/campo chama o servidor sem tratar a falta de resposta: se a internet cair no clique, o botão trava
// ou não diz nada. Conserto: usar `seguro.fetch` (src/utils/buscaSegura.ts) ou try/catch mostrando o motivo na tela.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { seguro, MOTIVO_SEM_RESPOSTA } from '../../src/utils/buscaSegura';

const RAIZ = process.cwd();
const IGNORAR = new Set(['node_modules', 'dist', 'server', 'data']);
function listar(dir: string, saida: string[] = []): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORAR.has(f.name)) continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) listar(p, saida); else if (f.name.endsWith('.tsx')) saida.push(p);
  }
  return saida;
}
type Fn = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
const ehFn = (n: ts.Node | undefined): n is Fn => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));

export function botoesMudos(nome: string, texto: string): { acoes: number; mudos: string[] } {
  const s = ts.createSourceFile(nome, texto, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const linha = (n: ts.Node) => s.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const fns = new Map<string, Fn>();
  const colher = (n: ts.Node): void => {
    if (ts.isFunctionDeclaration(n) && n.name) fns.set(n.name.text, n);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      let i: ts.Node = n.initializer;
      if (ts.isCallExpression(i) && /useCallback$/.test(i.expression.getText())) i = i.arguments[0];
      if (ehFn(i)) fns.set(n.name.text, i);
    }
    ts.forEachChild(n, colher);
  };
  colher(s);
  /** A chamada está dentro de um try com catch, ou a própria promessa tem .catch()? */
  const protegida = (x: ts.Node, limite: ts.Node): boolean => {
    let c: ts.Node = x; let p: ts.Node | undefined = x.parent; let esperou = false;
    while (p && c !== limite) {
      if (ts.isAwaitExpression(c)) esperou = true; // depois do await, um .catch() adiante já não pega esta falha
      if (ts.isTryStatement(p) && p.tryBlock === c && p.catchClause) return true;
      if (!esperou && ts.isPropertyAccessExpression(p) && p.expression === c && p.name.text === 'catch') return true;
      if (!esperou && ts.isCallExpression(p) && p.expression === c && ts.isPropertyAccessExpression(c) && c.name.text === 'then' && p.arguments.length > 1) return true;
      c = p; p = p.parent;
    }
    return false;
  };
  const chamaParametro = (g: Fn, nomeP: string): boolean => {
    let achou = false;
    const ver = (x: ts.Node): void => { if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === nomeP && !protegida(x, g)) achou = true; if (!achou) ts.forEachChild(x, ver); };
    ver(g); return achou;
  };
  const memo = new Map<Fn, number>();
  /** Linha do fetch sem tratamento que esta função deixa escapar (0 = nenhum). */
  const escapa = (fn: Fn, pilha: Fn[] = []): number => {
    const ja = memo.get(fn); if (ja !== undefined) return ja;
    if (pilha.includes(fn)) return 0;
    const cadeia = [...pilha, fn]; let r = 0;
    const ver = (x: ts.Node): void => {
      if (r || (x !== fn && ehFn(x))) return;
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && !protegida(x, fn)) {
        const nomeF = x.expression.text; const g = fns.get(nomeF);
        if (nomeF === 'fetch') r = linha(x);
        else if (g && g !== fn) {
          r = escapa(g, cadeia);
          x.arguments.forEach((a, i) => { const p = g.parameters[i]?.name.getText(); if (!r && ehFn(a) && p && chamaParametro(g, p)) r = escapa(a, cadeia); });
        }
      }
      ts.forEachChild(x, ver);
    };
    ver(fn); memo.set(fn, r); return r;
  };
  let acoes = 0; const mudos: string[] = [];
  const telas = (n: ts.Node): void => {
    if (ts.isJsxAttribute(n) && /^on(Click|Submit|Change)$/.test(n.name.getText()) && n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression) {
      acoes++;
      const e = n.initializer.expression; const g = ehFn(e) ? e : ts.isIdentifier(e) ? fns.get(e.text) : undefined;
      const l = g ? escapa(g) : 0;
      if (l) mudos.push(`${nome}:${linha(n)} (${n.name.getText()}) → chamada sem tratamento na linha ${l}`);
    }
    ts.forEachChild(n, telas);
  };
  telas(s);
  return { acoes, mudos };
}

test('nenhum botão fica mudo quando o servidor não responde', () => {
  let acoes = 0; const mudos: string[] = [];
  for (const f of listar(path.join(RAIZ, 'src'))) {
    const r = botoesMudos(path.relative(RAIZ, f), fs.readFileSync(f, 'utf8'));
    acoes += r.acoes; mudos.push(...r.mudos);
  }
  assert.ok(acoes > 500, `poucas ações conferidas (${acoes})`);
  assert.deepEqual(mudos, [], `botão mudo se a internet cair (use seguro.fetch ou mostre o erro):\n${mudos.join('\n')}`);
});

test('o conferidor pega o botão mudo e aceita o tratado', () => {
  const tela = (corpo: string) => `const T = () => { const salvar = async () => { ${corpo} }; return <button onClick={() => void salvar()}>Salvar</button>; };`;
  assert.equal(botoesMudos('a.tsx', tela(`const r = await fetch('/api/x'); setMsg(r.ok ? 'ok' : 'erro');`)).mudos.length, 1);
  assert.equal(botoesMudos('a.tsx', tela(`const d = (await fetch('/api/x')).json().catch(() => ({}));`)).mudos.length, 1);
  assert.equal(botoesMudos('a.tsx', tela(`try { await fetch('/api/x'); } finally { setOcupado(false); }`)).mudos.length, 1);
  assert.equal(botoesMudos('a.tsx', tela(`try { await fetch('/api/x'); } catch { setErro('Sem conexão.'); }`)).mudos.length, 0);
  assert.equal(botoesMudos('a.tsx', tela(`const r = await seguro.fetch('/api/x'); setMsg(r.ok ? 'ok' : 'erro');`)).mudos.length, 0);
});

test('seguro.fetch devolve o motivo quando a rede cai e não mexe na resposta normal', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    const r = await seguro.fetch('/api/x', { method: 'POST' }); const d = await r.json();
    assert.equal(r.ok, false); assert.equal(d.sucesso, false); assert.equal(d.motivo, MOTIVO_SEM_RESPOSTA);
    const normal = new Response('{"sucesso":true}', { status: 200 });
    globalThis.fetch = (async () => normal) as typeof fetch;
    assert.equal(await seguro.fetch('/api/x'), normal);
  } finally { globalThis.fetch = original; }
});

// Ajudante que devolve { sucesso, motivo } sem disparar erro: se a tela ignora a devolução, a recusa do servidor some
// ("Apagar" que não apaga, "Resolver" que não resolve) e a pessoa não fica sabendo.
// Avisos de leitura e consulta de apoio, onde não há o que avisar à pessoa:
const PODE_IGNORAR = /visto|lidos?\b|concluida|retornos\/consultar/;
test('nenhuma tela ignora a recusa do servidor ao salvar/apagar', () => {
  const ignorados: string[] = [];
  for (const f of listar(path.join(RAIZ, 'src'))) {
    const s = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const ajudantes = new Set<string>();
    const colher = (n: ts.Node): void => {
      if ((ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name && ts.isIdentifier(n.name)) {
        const t = n.getText();
        if (t.length < 1500 && /fetch\(/.test(t) && !/throw |\bset[A-Z]\w*\(|aviso\(/.test(t)) ajudantes.add(n.name.text);
      }
      ts.forEachChild(n, colher);
    };
    colher(s);
    const ver = (n: ts.Node): void => {
      if (ts.isExpressionStatement(n)) {
        const e = ts.isAwaitExpression(n.expression) || ts.isVoidExpression(n.expression) ? n.expression.expression : n.expression;
        if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && ajudantes.has(e.expression.text) && e.arguments.length > 1 && /^['"`]/.test(e.arguments[0].getText()) && /\//.test(e.getText()) && !PODE_IGNORAR.test(e.getText()))
          ignorados.push(`${path.relative(RAIZ, f)}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${e.getText().slice(0, 120)}`);
      }
      ts.forEachChild(n, ver);
    };
    ver(s);
  }
  assert.deepEqual(ignorados, [], `a tela ignora se o servidor gravou ou não:\n${ignorados.join('\n')}`);
});
