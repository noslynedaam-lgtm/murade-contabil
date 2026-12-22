import test from 'node:test';
import assert from 'node:assert/strict';
import { comInscricaoEstadual, consultarEstadual, esquecerInscricoes, lerEstadualCnpjWs, montarInscricoes } from '../../src/server/inscricoesEmpresa';
import { recadoInscricoes, soSeVazio } from '../../src/services/inscricoesEmpresa';
import { montarFicha } from '../../src/server/cadastroPorDocumento';

const ie = (n: string, uf: string, ativo = true) => ({ inscricao_estadual: n, ativo, estado: { sigla: uf } });
const ws = (...l: any[]) => ({ razao_social: 'X', estabelecimento: { estado: { sigla: 'GO' }, inscricoes_estaduais: l } });
const resp = (status: number, d: any) => ({ ok: status === 200, status, json: async () => d });

test('estadual: só a ativa da UF da empresa; duas ativas não são escolhidas', () => {
  assert.deepEqual([lerEstadualCnpjWs(ws(ie('107435284', 'GO'), ie('999999999', 'SP'), ie('101010101', 'GO', false))).ie], ['107435284']);
  assert.equal(lerEstadualCnpjWs(ws(ie('107435284', 'GO'), ie('107435285', 'GO'))).situacao, 'varias');
  assert.equal(lerEstadualCnpjWs(ws(ie('123456789', 'SP'))).situacao, 'nenhuma', 'inscrição de outro estado não serve');
  assert.equal(lerEstadualCnpjWs(null).situacao, 'sem_resposta');
});
test('consulta: guarda o que achou, não guarda falha nem limite', async () => {
  esquecerInscricoes(); let n = 0;
  const b = async () => { n++; return n === 1 ? resp(429, {}) : resp(200, ws(ie('107435284', 'GO'))); };
  assert.equal((await consultarEstadual('31941363000155', b)).situacao, 'sem_resposta');
  assert.equal((await consultarEstadual('31941363000155', b)).ie, '107435284'); await consultarEstadual('31941363000155', b); assert.equal(n, 2);
  assert.equal((await consultarEstadual('1', async () => { throw new Error('rede'); })).situacao, 'sem_resposta');
});
test('municipal: só com prova do escritório ou da nota; sem prova, explica e não inventa', () => {
  const achada = lerEstadualCnpjWs(ws(ie('107435284', 'GO')));
  const r = montarInscricoes(achada, [{ inscricaoMunicipal: 'Não informado' }, { inscricaoMunicipal: '123456-7' }]); assert.deepEqual([r.estadual, r.municipal, r.avisoMunicipal], ['107435284', '123456-7', '']);
  const v = montarInscricoes(lerEstadualCnpjWs(ws()), []); assert.deepEqual([v.estadual, v.municipal], ['', '']); assert.match(v.avisoMunicipal, /prefeitura/); assert.match(v.avisoEstadual, /Isento/);
  assert.equal(montarInscricoes({ situacao: 'sem_resposta', ie: '', opcoes: [] }, [{ inscricaoEstadual: '10.743.528-4' }]).estadual, '10.743.528-4', 'consulta fora do ar: vale a do outro sistema');
  assert.equal(montarInscricoes(achada, [], '7654321').municipal, '7654321');
});
test('tela: nunca troca o digitado', () => {
  assert.equal(soSeVazio('107435284')('ISENTO'), 'ISENTO'); assert.equal(soSeVazio('107435284')(' '), '107435284'); assert.equal(soSeVazio('')(''), '');
  assert.equal(recadoInscricoes({ estadual: '1', municipal: '', avisoEstadual: '', avisoMunicipal: 'M' }, 'ISENTO', '55'), '');
});
test('ficha por foto, arquivo ou voz: a estadual da consulta entra quando o documento não traz', async () => {
  esquecerInscricoes();
  const base = { cnpj: '31941363000155', razao_social: 'GELA', nome_fantasia: '', cnae_fiscal: '', cnae_fiscal_descricao: '', uf: 'GO', municipio: 'GOIANIA', bairro: '', descricao_tipo_de_logradouro: '', logradouro: '', numero: '', cep: '', descricao_situacao_cadastral: 'ATIVA', data_inicio_atividade: '', ddd_telefone_1: '', email: '', opcao_pelo_mei: false, opcao_pelo_simples: true, fonte: 'x' };
  const c = await comInscricaoEstadual(async () => ({ ok: true, dados: base }), async () => resp(200, ws(ie('107435284', 'GO'))))('31941363000155');
  const f = montarFicha({ campos: { cnpj: '31941363000155' }, socios: [], tipoDocumento: 'cartao_cnpj', duvidas: [], mei: false, simples: false, origem: 'documento' } as any, c.dados as any);
  assert.deepEqual([f.campos.inscricaoEstadual.valor, f.campos.inscricaoEstadual.origem], ['107435284', 'receita']);
});
