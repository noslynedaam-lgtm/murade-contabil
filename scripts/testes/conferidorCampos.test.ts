// Conferidor permanente de campos e botões (pente fino de 17/12/2026). Lê a árvore do código das telas e falha quando:
//  1. um campo de texto se reformata enquanto a pessoa digita (value={reais(x)} com onChange que converte): a digitação trava ou o número
//     gravado sai errado (aconteceu no Bloco Y da ECF e no CIAP). Use CampoReais, ou guarde o TEXTO e converta ao sair do campo.
//  2. uma tela passa uma ação vazia a outro componente (abrir={() => undefined}): os botões dele ficam mortos sem ninguém perceber.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const RAIZ = process.cwd();
const telas = (d: string, o: string[] = []): string[] => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) telas(p, o); else if (p.endsWith('.tsx')) o.push(p); } return o; };

// Ação vazia que não deixa botão morto. Só entra com o motivo.
const ACAO_VAZIA_OK: Record<string, string> = {};

const FORMATA = /\/\s*100\b|\.toFixed\(|\.toLocaleString\(|\b(reais|brl|moeda|dinheiro|formatar\w*|fmt\w*|centavosPara\w*)\(/i;
const CONVERTE = /Number\(|parseFloat\(|[cC]entavos\(/;

export function examinar(arquivo: string, codigo: string): { reformata: string[]; vazias: string[] } {
  const reformata: string[] = []; const vazias: string[] = [];
  const fonte = ts.createSourceFile(arquivo, codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const andar = (n: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const tag = n.tagName.getText(); const onde = `${arquivo}:${fonte.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const a = new Map<string, string>();
      for (const x of n.attributes.properties) if (ts.isJsxAttribute(x)) a.set(x.name.getText(), x.initializer?.getText() ?? 'true');
      const muda = a.get('onChange') ?? ''; const valor = a.get('value') ?? '';
      // Com "??" a tela mostra primeiro o texto guardado da pessoa: não reformata.
      if (/^(input|textarea)$/.test(tag) && muda && !/\?\?/.test(valor) && FORMATA.test(valor) && CONVERTE.test(muda) && !/replace\(\/\\D\/g/.test(muda)) reformata.push(`${onde} ${valor}`);
      if (/^[A-Z]/.test(tag)) for (const [nome, v] of a) if (/^\{\s*(async\s*)?\([^)]*\)\s*=>\s*(undefined|null|void 0|\{\s*\})\s*\}$/.test(v) && !ACAO_VAZIA_OK[`${tag}.${nome}`]) vazias.push(`${onde} <${tag} ${nome}=${v}>`);
    }
    ts.forEachChild(n, andar);
  };
  andar(fonte);
  return { reformata, vazias };
}

test('o conferidor enxerga o campo que se reformata e a ação vazia', () => {
  const r = examinar('x.tsx', 'const A = () => <><input value={reais(s.v)} onChange={(e) => set(centavos(e.target.value))} /><Quadro abrir={() => undefined} /><input value={t} onChange={(e) => setT(e.target.value)} /></>;');
  assert.equal(r.reformata.length, 1); assert.equal(r.vazias.length, 1);
});

test('nenhum campo se reformata durante a digitação; nenhuma tela passa ação vazia', () => {
  const reformata: string[] = []; const vazias: string[] = [];
  for (const f of telas(path.join(RAIZ, 'src'))) { const r = examinar(path.relative(RAIZ, f), fs.readFileSync(f, 'utf8')); reformata.push(...r.reformata); vazias.push(...r.vazias); }
  assert.deepEqual(reformata, [], `campo que se reformata enquanto a pessoa digita:\n${reformata.join('\n')}`);
  assert.deepEqual(vazias, [], `ação vazia passada a um componente:\n${vazias.join('\n')}`);
});

test('dinheiro digitado: 1500, 1.500, 1.500,50 e 1500.50 viram o valor certo; texto sem sentido não grava', async () => {
  const { textoParaCentavos, centavosParaTextoBR } = await import('../../src/utils/valorDigitado');
  for (const [t, c] of [['1500', 150000], ['1.500', 150000], ['1.500,50', 150050], ['1500,5', 150050], ['1500.50', 150050], ['1.234.567,89', 123456789], ['0', 0], ['R$ 10,00', 1000], ['0,29', 29], ['12,', 1200], ['', null], ['abc', null], ['1,234', null], ['1.50,00', null], ['-5', null]] as Array<[string, number | null]>) assert.equal(textoParaCentavos(t), c, t);
  // digitar tecla a tecla chega no valor certo (antes, "1500" virava outro número)
  let v: number | null = null; for (const t of ['1', '15', '150', '1500', '1500,', '1500,2', '1500,25']) v = textoParaCentavos(t) ?? v;
  assert.equal(v, 150025); assert.equal(centavosParaTextoBR(150025), '1.500,25');
});
