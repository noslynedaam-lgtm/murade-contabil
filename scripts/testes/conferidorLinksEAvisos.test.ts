// Conferidor permanente (pente fino de botões, rodada 4 — 16/12/2026). Falha quando:
//  1) uma tela leva a endereço oficial aposentado ou que não existe;
//  2) um botão que grava no servidor some com o aviso sem olhar se o servidor aceitou: fetch(POST...).then(() => ...).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const RAIZ = process.cwd();
function listar(dir: string, saida: string[] = []): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'server'].includes(f.name)) continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) listar(p, saida); else if (/\.tsx?$/.test(f.name)) saida.push(p);
  }
  return saida;
}
const ENDERECOS: Array<[RegExp, string]> = [
  [/https?:\/\/dctfweb\.fazenda\.gov\.br/, 'a DCTFWeb abre pelo e-CAC: https://cav.receita.fazenda.gov.br/autenticacao/login'],
  [/https?:\/\/cnes\.mte\.gov\.br/, 'o MTE unificou o CNES (22/09/2025): https://cnes.trabalho.gov.br/app/publico/consultas'],
  [/https?:\/\/www3\.mte\.gov\.br\/sistemas\/mediador/, 'o Mediador fica em https://mediador.trabalho.gov.br/sistemas/mediador/ConsultarInstColetivo'],
];
export const linksAposentados = (texto: string): string[] => ENDERECOS.filter(([re]) => re.test(texto)).map(([, m]) => m);

// Avisos só de leitura, em que não há o que dizer à pessoa.
const PODE_IGNORAR = /\/visto|\/lido|aula-vista|escola\/demonstracao/;
export function gravacoesSemOlhar(nome: string, texto: string): string[] {
  const s = ts.createSourceFile(nome, texto, ts.ScriptTarget.Latest, true, nome.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const achados: string[] = [];
  const ver = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'then' && ts.isCallExpression(n.expression.expression)) {
      const f = n.expression.expression; const cb = n.arguments[0];
      if (/^(seguro\.)?fetch$/.test(f.expression.getText()) && /method:\s*['"](POST|PUT|PATCH|DELETE)/.test(f.getText()) && cb && ts.isArrowFunction(cb) && !cb.parameters.length && !PODE_IGNORAR.test(f.arguments[0]?.getText() || ''))
        achados.push(`${nome}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${f.arguments[0]?.getText()}`);
    }
    ts.forEachChild(n, ver);
  };
  ver(s); return achados;
}

test('nenhuma tela leva a portal oficial com endereço aposentado', () => {
  const ruins: string[] = [];
  for (const f of listar(path.join(RAIZ, 'src'))) fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { for (const m of linksAposentados(l)) ruins.push(`${path.relative(RAIZ, f)}:${i + 1} → ${m}`); });
  assert.deepEqual(ruins, [], ruins.join('\n'));
});
test('nenhum botão tira o aviso sem olhar se o servidor aceitou', () => {
  const ruins = listar(path.join(RAIZ, 'src')).flatMap((f) => gravacoesSemOlhar(path.relative(RAIZ, f), fs.readFileSync(f, 'utf8')));
  assert.deepEqual(ruins, [], `confira r.ok e mostre o motivo:\n${ruins.join('\n')}`);
});
test('o conferidor pega o errado e aceita o certo', () => {
  assert.equal(linksAposentados('href="http://cnes.mte.gov.br/"').length, 1);
  assert.equal(linksAposentados('href="https://cnes.trabalho.gov.br/app/publico/consultas"').length, 0);
  assert.equal(gravacoesSemOlhar('a.ts', `fetch('/api/x/ciente', { method: 'POST' }).then(() => tirar(id));`).length, 1);
  assert.equal(gravacoesSemOlhar('a.ts', `fetch('/api/x/ciente', { method: 'POST' }).then((r) => { if (r.ok) tirar(id); });`).length, 0);
  assert.equal(gravacoesSemOlhar('a.ts', `fetch('/api/x').then(() => tirar(id));`).length, 0);
});
