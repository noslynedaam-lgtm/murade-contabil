import test from 'node:test';
import assert from 'node:assert/strict';
import { textoDaLeiParaAgente, trechosDaLegislacao } from '../../src/server/legislacaoGuardada';

const env = { MURAD_GESTAO_TOKEN: 'k'.repeat(48) };
const achado = { titulo: 'RCTE-GO', artigo: 'art. 20', trecho: 'As alíquotas do imposto são', link: 'https://appasp.economia.go.gov.br/x.htm', aviso: '' };
test('57 i2: pergunta ao Gestão com o segredo no cabeçalho (nunca no endereço) e devolve os trechos', async () => {
  let visto: any; const r = await trechosDaLegislacao('alíquota interna', env, async (u, i) => { visto = { u, i }; return { status: 200, json: async () => ({ achados: [achado, { titulo: 1 }] }) }; });
  assert.deepEqual(r, [achado]); assert.equal(visto.i.headers.Authorization, `Bearer ${env.MURAD_GESTAO_TOKEN}`); assert.doesNotMatch(visto.u, /kkkk/);
  assert.equal(textoDaLeiParaAgente(r).textoDaLei?.length, 1); assert.deepEqual(textoDaLeiParaAgente([]), {});
});
test('57 i2: sem segredo, endereço estranho, erro ou Gestão fora: vazio, sem quebrar a resposta', async () => {
  const nunca = async () => { throw new Error('não era para chamar'); };
  assert.deepEqual(await trechosDaLegislacao('icms', {}, nunca), []); assert.deepEqual(await trechosDaLegislacao('icms', { ...env, MURAD_GESTAO_URL: 'http://evil.com' }, nunca), []);
  assert.deepEqual(await trechosDaLegislacao('icms', env, nunca), []); assert.deepEqual(await trechosDaLegislacao('icms', env, async () => ({ status: 401, json: async () => ({}) })), []);
});
