import test from 'node:test';
import assert from 'node:assert/strict';
import { criarFila, lerResultado, type ResultadoEnvio } from '../../src/utils/filaPreferencias';

test('sem resposta do servidor: o valor fica na fila e vai na tentativa seguinte', async () => {
  let ligado = false; const gravados: unknown[] = []; const estados: number[] = [];
  const f = criarFila(async (i) => { if (!ligado) throw new TypeError('Failed to fetch'); gravados.push(i.valor); return { situacao: 'gravado' }; }, (e) => estados.push(e.pendentes));
  await f.gravar('1', 'ecf', { a: 1 }); await f.gravar('1', 'ecf', { a: 2 });
  assert.equal(f.tamanho(), 1); assert.deepEqual(f.pendente('1', 'ecf')?.valor, { a: 2 }); assert.equal(estados.at(-1), 1);
  ligado = true; await f.tentarTudo();
  assert.deepEqual(gravados, [{ a: 2 }]); assert.equal(f.tamanho(), 0); assert.equal(estados.at(-1), 0);
});
test('valor mudado durante o envio também é gravado, por último', async () => {
  const gravados: unknown[] = []; const soltar: Array<(r: ResultadoEnvio) => void> = [];
  const f = criarFila((i) => { gravados.push(i.valor); return new Promise((r) => { soltar.push(r); }); }, () => undefined);
  const p = f.gravar('1', 'k', 'velho'); void f.gravar('1', 'k', 'novo');
  soltar[0]({ situacao: 'gravado' }); await new Promise((r) => setImmediate(r)); soltar[1]({ situacao: 'gravado' }); await p;
  assert.deepEqual(gravados, ['velho', 'novo']); assert.equal(f.tamanho(), 0);
});
test('recusa do servidor não é repetida e mostra o motivo', async () => {
  let vezes = 0; let recusa = '';
  const f = criarFila(async () => { vezes += 1; return lerResultado(403, { sucesso: false, motivo: 'Só leitura.' }); }, (e) => { recusa = e.recusa || recusa; });
  await f.gravar('1', 'k', 1); await f.tentarTudo();
  assert.equal(vezes, 1); assert.equal(recusa, 'Só leitura.'); assert.equal(f.tamanho(), 0);
  assert.equal(lerResultado(401, {}).situacao, 'tentar'); assert.equal(lerResultado(503, {}).situacao, 'tentar'); assert.equal(lerResultado(200, { sucesso: true }).situacao, 'gravado');
});
