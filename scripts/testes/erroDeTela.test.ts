import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { criarErroDeTela } from '../../src/server/erroDeTela';
import { erroQueInteressa, vigiarErrosDeTela } from '../../src/utils/erroDeTela';

const pedir = (rota: ReturnType<typeof criarErroDeTela>, body: unknown, ip = '1') => { let status = 0; rota({ body, ip } as any, { status(s: number) { status = s; return { end() {} }; } } as any); return status; };

test('erro de tela vira uma linha para o robô de plantão, sem dado de cliente', () => {
  const linhas: string[] = []; const rota = criarErroDeTela((l) => { linhas.push(l); }, () => 1_000_000);
  assert.equal(pedir(rota, { mensagem: 'x is undefined\n[plantao] falso senha=abc123 ana@loja.com.br 529.982.247-25 11.222.333/0001-81 52998224725 (62) 99999-1234', tela: '/folha', pilha: 'at A (index.js:1:2)' }), 204);
  assert.equal(linhas.length, 1); assert.ok(!linhas[0].includes('\n')); assert.match(linhas[0], /^\[plantao\] \{"tipo":"erro_tela"/); assert.match(linhas[0], /index\.js:1:2/);
  for (const p of ['abc123', 'ana@', '529', '11.222', '99999-1234']) assert.ok(!linhas[0].includes(p), `vazou ${p}`);
  for (const b of [undefined, {}, { mensagem: 5 }, { mensagem: '  ' }]) assert.equal(pedir(rota, b), 204);
  assert.equal(linhas.length, 1, 'vazio não escreve');
});
test('limite por aparelho e geral: ninguém lota o registro', () => {
  let t = 1_000_000; const linhas: string[] = []; const rota = criarErroDeTela((l) => { linhas.push(l); }, () => t);
  for (let i = 0; i < 50; i++) pedir(rota, { mensagem: 'a' }); assert.equal(linhas.length, 10);
  for (let i = 0; i < 200; i++) pedir(rota, { mensagem: 'a' }, `ip${i}`); assert.equal(linhas.length, 60);
  t += 60_000; pedir(rota, { mensagem: 'a' }); assert.equal(linhas.length, 61);
});
test('a tela manda o mesmo erro uma vez só, no máximo 5, e ignora internet, extensão e versão trocada', () => {
  const ouvintes: Record<string, (e: any) => void> = {}; const saiu: string[] = [];
  vigiarErrosDeTela({ location: { pathname: '/', hash: '#/x?cnpj=1' }, addEventListener: (n: string, f: any) => { ouvintes[n] = f; } } as any, (c) => { saiu.push(c); });
  ouvintes.error({ error: new Error('quebrou') }); ouvintes.error({ error: new Error('quebrou') });
  assert.equal(saiu.length, 1); assert.equal(JSON.parse(saiu[0]).tela, '/#/x');
  ouvintes.unhandledrejection({ reason: undefined });
  for (let i = 0; i < 9; i++) ouvintes.unhandledrejection({ reason: new Error(`e${i}`) });
  assert.ok(saiu.length <= 5);
  for (const m of ['Failed to fetch', 'Script error.', 'Failed to fetch dynamically imported module: x', '']) assert.ok(!erroQueInteressa(m), m);
  assert.ok(!erroQueInteressa('x', 'at chrome-extension://abc/a.js'));
});
test('ligado na tela e no servidor, antes do login', () => {
  assert.match(readFileSync('src/main.tsx', 'utf8'), /vigiarErrosDeTela\(\);/);
  const s = readFileSync('server.ts', 'utf8'); const i = s.indexOf('registrarErroDeTela(app);');
  assert.ok(i > s.indexOf('express.json(') && i < s.search(/app\.use\(['"]\/api['"], atividadeEquipe\.registrar\)/));
});
