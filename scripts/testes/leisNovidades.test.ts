// Leis e novidades: busca no Agente IA, guarda, "já li" por pessoa e escritório, aviso no celular uma vez só, conferidor de 24 horas.
// IGUAL no Fiscal, no DP e no Contábil. Os testes que gravam só rodam com LEIS_TESTE_PG (um PostgreSQL de teste vazio).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import express from 'express';
import pg from 'pg';
import type { AddressInfo } from 'node:net';
import { avisarNoCelular, codigoDaPessoa, conferirLeis, estadoLeis, listarLeis, marcarLido, prepararLeis, registrarRotasLeis, rodarVigiaLeis, ROTAS_LEIS, sanearAviso, sincronizarLeis, textoParaAssistente, urgentesNaoLidos, type DepsLeis } from '../../src/server/leisNovidades';

const url = process.env.LEIS_TESTE_PG; const comBanco = { skip: url ? false : 'defina LEIS_TESTE_PG (PostgreSQL de teste, nunca o de produção)' };
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null; const q = async (sql: string, p?: unknown[]) => pool!.query(sql, p as any[]); test.after(() => pool?.end());
const limpar = async () => { await prepararLeis(q); await q('TRUNCATE leis_avisos, leis_lidos, leis_celular, leis_estado'); };
const aviso = (chave: string, nivel = 'urgente', extra: any = {}) => ({ chave, nivel, titulo: `Título ${chave}`, resumo: 'Resumo próprio do aviso.', desdeQuando: 'A partir de 1º/3/2027.', vigencia: '2027-03-01', oQueFazer: ['Faça isto.'], link: 'https://www.gov.br/receitafederal/x', fonte: 'Receita Federal', data: '2026-12-24', assunto: 'Reforma tributária', destaqueAte: '2027-02-22', situacaoNoSistema: null, ...extra });
const A = { userId: 'u1', login: 'ana@a.com', tenantId: 'esc1' }; const B = { userId: 'u2', login: 'bia@a.com', tenantId: 'esc1' }; const C = { userId: 'u3', login: 'caio@b.com', tenantId: 'esc2' };
function montar(itens: () => any[], o: Partial<DepsLeis> & { hora?: string; liberar?: (p: string[]) => string[]; fora?: () => boolean; leitura?: () => string } = {}) {
  const pedidos: { url: string; init: any }[] = []; const enviados: { id: string; aviso: any }[] = []; const relogio = { t: o.hora ?? '2026-12-24T15:00:00Z' };
  const d: DepsLeis = { sistema: 'fiscal', consultar: q, bancoConfigurado: () => true, env: { MURADE_CONSULTOR_TOKEN: 'segredo-c' }, agora: () => new Date(relogio.t),
    buscar: async (u, init) => { pedidos.push({ url: u, init }); if (o.fora?.()) throw new Error('ECONNREFUSED'); if (u.endsWith('/reservar')) { const p = JSON.parse(init.body!).pessoas; return { status: 200, json: async () => ({ sucesso: true, liberadas: o.liberar ? o.liberar(p) : p }) }; } if (u.endsWith('/devolver')) return { status: 200, json: async () => ({ sucesso: true }) }; return { status: 200, json: async () => ({ sucesso: true, ultimaLeitura: o.leitura?.() ?? relogio.t, canais: [{ nome: 'INSS', ok: false }], itens: itens() }) }; },
    pessoasComAparelho: async () => [A, B, C].map((x) => ({ id: x.userId, login: x.login })), podeAvisar: async () => 'enviar', avisar: async (p, a) => { enviados.push({ id: p.id, aviso: a }); return 1; }, ...o };
  return { d, pedidos, enviados, relogio };
}

test('só entra aviso certo e com link do governo; "ajustado" exige quem confirmou e quando', () => {
  assert.ok(sanearAviso(aviso('reforma-1'))); for (const ruim of [aviso('x'), aviso('bom-1', 'critico'), aviso('bom-1', 'urgente', { link: 'https://gov.br.golpe.com/x' }), aviso('bom-1', 'urgente', { link: 'javascript:alert(1)' }), aviso('bom-1', 'urgente', { data: 'ontem' }), null, {}]) assert.equal(sanearAviso(ruim), null);
  assert.equal(sanearAviso(aviso('bom-1', 'urgente', { situacaoNoSistema: 'ajustado' }))!.situacaoNoSistema, 'conferindo'); assert.equal(sanearAviso(aviso('bom-1', 'urgente', { situacaoNoSistema: 'ajustado', confirmado: { por: 'Equipe', em: '2026-12-30' } }))!.situacaoNoSistema, 'ajustado');
  assert.ok(sanearAviso(aviso('bom-1', 'urgente', { link: 'https://www.cgibs.gov.br/noticia' })));
});
test('rotas liberadas sem empresa: só as três da tela', () => { for (const ok of ['GET /api/leis-novidades', 'GET /api/leis-novidades/resumo', 'POST /api/leis-novidades/lido']) assert.match(ok, ROTAS_LEIS); for (const nao of ['DELETE /api/leis-novidades', 'POST /api/leis-novidades', 'GET /api/leis-novidades/lido/x']) assert.doesNotMatch(nao, ROTAS_LEIS); });
test('texto para a assistente: data, link e "ajustado" só quando confirmado', () => {
  const t = textoParaAssistente({ itens: [aviso('a-01', 'urgente', { situacaoNoSistema: 'conferindo' }), aviso('b-01', 'comum')] as any }, 7); assert.equal(t.avisos.length, 1); assert.equal(t.avisos[0].noSistema, 'Estamos conferindo no sistema.'); assert.equal(t.avisos[0].data, '24/12/2026'); assert.match(t.avisos[0].link, /^https:\/\/www\.gov\.br/);
});
test('busca com a chave no cabeçalho, sem dado de pessoa no pedido, e guarda; falha do Agente não apaga nada', comBanco, async () => {
  await limpar(); let fora = false; const m = montar(() => [aviso('reforma-1'), aviso('mei-1', 'importante'), { lixo: true }], { fora: () => fora }); assert.deepEqual(await sincronizarLeis(m.d), { recebidos: 2, novos: 2, urgentesNovos: 1 }); assert.equal((await sincronizarLeis(m.d)).novos, 0);
  assert.match(m.pedidos[0].url, /leis-novidades\?sistema=fiscal&desde=2025-12-23$/); assert.equal(m.pedidos[0].init.headers['x-murade-consultor-token'], 'segredo-c'); assert.doesNotMatch(m.pedidos[0].url, /@|segredo/);
  fora = true; await assert.rejects(sincronizarLeis(m.d), /fora do ar/); assert.equal((await listarLeis(q, A, { dias: 30, hoje: '2026-12-24' })).length, 2);
  await assert.rejects(sincronizarLeis({ ...m.d, env: {} }), /falta a chave/);
});
test('Agente IA reiniciou e perdeu o resumo: o que já estava guardado aqui continua', comBanco, async () => {
  await limpar(); let item: any = aviso('auto-1'); const m = montar(() => [item]); await sincronizarLeis(m.d); item = aviso('auto-1', 'importante', { resumo: null, vigencia: null, desdeQuando: null, destaqueAte: null, oQueFazer: [] }); await sincronizarLeis(m.d);
  const x = (await listarLeis(q, A, { dias: 30, hoje: '2026-12-24' }))[0]; assert.equal(x.nivel, 'urgente'); assert.equal(x.resumo, 'Resumo próprio do aviso.'); assert.deepEqual(x.oQueFazer, ['Faça isto.']);
});
test('"Já li" é de cada pessoa; quem leu só aparece no próprio escritório', comBanco, async () => {
  await limpar(); const m = montar(() => [aviso('reforma-1')]); await sincronizarLeis(m.d); for (const s of [A, B, C]) assert.equal((await urgentesNaoLidos(q, s, '2026-12-24')).length, 1);
  assert.equal(await marcarLido(q, A, 'reforma-1'), true); assert.equal(await marcarLido(q, A, 'reforma-1'), true); assert.equal(await marcarLido(q, A, 'nao-existe'), false); assert.equal((await urgentesNaoLidos(q, A, '2026-12-24')).length, 0); assert.equal((await urgentesNaoLidos(q, B, '2026-12-24')).length, 1);
  const [vb] = await listarLeis(q, B, { hoje: '2026-12-24' }); assert.equal(vb.lido, false); assert.deepEqual(vb.quemLeu.map((x) => x.login), ['ana@a.com']); const [vc] = await listarLeis(q, C, { hoje: '2026-12-24' }); assert.deepEqual(vc.quemLeu, []);
  assert.equal((await urgentesNaoLidos(q, B, '2027-02-23')).length, 0); // passou do destaque: sai da faixa, fica na tela
});
test('celular: só urgente, uma vez por pessoa, login embaralhado, e quem já foi avisado por outro sistema não recebe', comBanco, async () => {
  await limpar(); const m = montar(() => [aviso('reforma-1'), aviso('mei-1', 'importante'), aviso('velha-1', 'urgente', { data: '2026-12-10' })], { liberar: (p) => p.filter((x) => x !== codigoDaPessoa('BIA@a.com ')) }); await sincronizarLeis(m.d);
  const r = await avisarNoCelular(m.d); assert.deepEqual([r.avisados, r.outroSistema], [2, 1]); assert.deepEqual(m.enviados.map((x) => x.id), ['u1', 'u3']); assert.equal(m.enviados[0].aviso.url, '/#leis-novidades'); const corpo = m.pedidos.find((x) => x.url.endsWith('/reservar'))!.init.body; assert.doesNotMatch(corpo, /@|ana/); assert.match(corpo, /"chave":"reforma-1"/);
  await avisarNoCelular(m.d); assert.equal(m.enviados.length, 2);
});
test('celular: madrugada e silêncio esperam; desligado e quem já leu não recebem; sem o Agente, tenta depois; não chegou, devolve a vez e para em 3', comBanco, async () => {
  await limpar(); let m = montar(() => [aviso('reforma-1')], { hora: '2026-12-25T06:40:00Z' }); await sincronizarLeis(m.d); assert.equal((await avisarNoCelular(m.d)).depois, 3); assert.equal(m.enviados.length, 0);
  await marcarLido(q, C, 'reforma-1'); m = montar(() => [], { podeAvisar: async (p) => (p.id === 'u1' ? 'depois' : 'nao') }); const r = await avisarNoCelular(m.d); assert.deepEqual([r.depois, r.desligados, r.avisados], [1, 1, 0]);
  m = montar(() => [], { fora: () => true }); await assert.rejects(avisarNoCelular(m.d), /fora do ar/); assert.equal(m.enviados.length, 0);
  let n = 0; m = montar(() => [], { avisar: async () => { n++; return 0; } }); for (let i = 0; i < 5; i++) await avisarNoCelular(m.d); assert.equal(n, 6); assert.ok(m.pedidos.some((x) => x.url.endsWith('/devolver')));
});
test('notícia repetida que virou uma só: quem já leu ou já foi avisado não recebe de novo', comBanco, async () => {
  await limpar(); let itens: any[] = [aviso('auto-1')]; const m = montar(() => itens); await rodarVigiaLeis(m.d); await marcarLido(q, A, 'auto-1'); assert.equal(m.enviados.length, 3); itens = [aviso('curada-1', 'urgente', { substitui: ['auto-1'] })]; await rodarVigiaLeis(m.d);
  assert.equal(m.enviados.length, 3); assert.deepEqual((await listarLeis(q, A, { hoje: '2026-12-24' })).map((x) => [x.chave, x.lido]), [['curada-1', true]]);
});
test('conferidor: avisa depois de 24 horas sem buscar, e também quando o Agente é que parou de ler os sites', comBanco, async () => {
  await limpar(); assert.match((await conferirLeis(q)).resumo, /ainda não conseguiu/); let fora = false; let leitura = '2026-12-24T15:00:00Z'; const m = montar(() => [aviso('reforma-1')], { fora: () => fora, leitura: () => leitura }); await sincronizarLeis(m.d); assert.equal((await conferirLeis(q, new Date('2026-12-25T14:00:00Z'))).atencao, false); assert.match((await conferirLeis(q, new Date('2026-12-25T14:00:00Z'))).resumo, /INSS/);
  fora = true; m.relogio.t = '2026-12-25T16:00:00Z'; await assert.rejects(sincronizarLeis(m.d)); const c = await conferirLeis(q, new Date('2026-12-25T16:00:00Z')); assert.equal(c.atencao, true); assert.match(c.resumo, /mais de 24 horas.*fora do ar/);
  fora = false; m.relogio.t = '2026-12-26T16:00:00Z'; await sincronizarLeis(m.d); assert.match((await estadoLeis(q, new Date('2026-12-26T16:00:00Z'))).motivo!, /Agente IA não consegue/); leitura = '2026-12-26T15:00:00Z'; await sincronizarLeis(m.d); assert.equal((await estadoLeis(q, new Date('2026-12-26T16:00:00Z'))).atrasada, false);
});
test('rotas da tela: sem sessão 401; lista, resumo e "Já li" funcionam', comBanco, async () => {
  await limpar(); const m = montar(() => [aviso('reforma-1')]); await sincronizarLeis(m.d); const app = express(); app.use(express.json()); let s: any = null; registrarRotasLeis(app, m.d, { sessao: () => s }); const srv = app.listen(0); const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/leis-novidades`;
  try {
    assert.equal((await fetch(base)).status, 401); s = A; const l: any = await (await fetch(`${base}?dias=7`)).json(); assert.equal(l.itens.length, 1); assert.equal(l.estado.motivo, null); assert.equal(((await (await fetch(`${base}/resumo`)).json()) as any).urgentes.length, 1);
    const lido = (chave: unknown) => fetch(`${base}/lido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chave }) }); assert.equal((await lido("x'; drop table")).status, 400); assert.equal((await lido('nao-existe')).status, 404); assert.deepEqual(((await (await lido('reforma-1')).json()) as any).urgentes, []);
  } finally { srv.close(); }
});
test('fiação deste sistema: robô, conferidor, "Rodar agora", tela, menu, faixa, sino, celular e assistente', () => {
  const ler = (f: string) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'); const s = ler('server.ts'); for (const id of ['vigia_leis', 'conferidor_leis']) { assert.match(s, new RegExp(`registrarRobo\\(\\{ id: ['"]${id}['"]`)); assert.match(s, new RegExp(`registrarRotinaManual\\(['"]${id}['"]`)); } assert.match(s, /registrarRotasLeis\(app, depsLeis/);
  const app = ler('src/App.tsx'); assert.match(app, /<FaixaLeis onAbrir/); assert.match(app, /<LeisNovidadesView/); assert.match(app, /HASH_LEIS\.test/); const tela = ler('src/components/LeisNovidades.tsx'); assert.match(tela, /Já li/); assert.match(tela, /Abrir a página oficial/); assert.doesNotMatch(tela, /Murad/);
});
