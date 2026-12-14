// Bloco K da ECD (conglomerados econômicos): exemplo numérico conferido à mão e estrutura dos registros pelo leiaute 9.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ContaPlano } from '../../src/types';
import type { DadosEmpresa, GrupoEmpresas } from '../../src/utils/consolidacao';
import { montarBlocoK, percentualK, sugerirMapeamentoBlocoK, validarEstruturaBlocoK, valorK, type ConfigBlocoK } from '../../src/utils/blocoKEcd';
import { gerarArquivoECD, type ParametrosECD } from '../../src/services/ecdService';
import { gerarRelatoriosContabeis } from '../../src/utils/livrosContabeis';
import { validarGrupo } from '../../src/server/gestaoAvancadaRotas';
import { PLANO, L } from './fixtures/gestaoAvancadaFixture';

const ALFA = '11222333000181', BETA = '22222222000191';
const NC: ContaPlano = { codigo: '2.3.03', descricao: 'Participação de não controladores', tipo: 'analitica', natureza: 'C', nivel: 3 };
const PLANO_ALFA = [...PLANO, NC];

function exemplo(emprestimoB = 500) {
  // Beta: capital 1.000, pega 500 emprestado da Alfa, vende 2.000, gasta 1.500 → lucro 500
  const beta = [L('2026-01-02', '1.1.01', '2.3.01', 1000), L('2026-01-05', '1.1.01', '2.1.02', emprestimoB), L('2026-02-10', '1.1.01', '3.1.01', 2000), L('2026-02-20', '4.1.01', '1.1.01', 1500)];
  // Alfa: capital 5.000, empresta 500, compra 80% da Beta por 800, equivalência 400 (80% de 500), vende 3.000, gasta 1.000
  const alfa = [L('2026-01-02', '1.1.01', '2.3.01', 5000), L('2026-01-05', '1.1.03', '1.1.01', 500), L('2026-01-02', '1.2.01.01', '1.1.01', 800), L('2026-12-31', '1.2.01.01', '3.3.01', 400), L('2026-02-10', '1.1.01', '3.1.01', 3000), L('2026-02-20', '4.1.01', '1.1.01', 1000)];
  const dados = new Map<string, DadosEmpresa>([[ALFA, { cnpj: ALFA, nome: 'Alfa Comércio Ltda', contas: PLANO_ALFA, lancamentos: alfa }], [BETA, { cnpj: BETA, nome: 'Beta Serviços Ltda', contas: PLANO, lancamentos: beta }]]);
  const grupo: GrupoEmpresas = { id: 'G1', nome: 'Grupo Alfa', controladora: ALFA, membros: [{ cnpj: ALFA }, { cnpj: BETA, participacaoBp: 8000, contaInvestimento: '1.2.01.01', contaEquivalencia: '3.3.01' }],
    intercompanhia: [{ id: 'IC1', descricao: 'Empréstimo Alfa → Beta', tipo: 'saldo', a: { cnpj: ALFA, conta: '1.1.03' }, b: { cnpj: BETA, conta: '2.1.02' } }] };
  return { grupo, dados };
}
const mapaAuto = () => Object.fromEntries(Object.entries(sugerirMapeamentoBlocoK(PLANO_ALFA, PLANO)).map(([k, v]) => [k, v.conta]));

test('Bloco K: formatos do leiaute (valor N 19,2 e percentual N 8,4)', () => {
  assert.equal(valorK(-150_050), '1500,50'); assert.equal(valorK(5), '0,05');
  assert.equal(percentualK(10000), '100,0000'); assert.equal(percentualK(8000), '80,0000'); assert.equal(percentualK(3333), '33,3300');
});

test('Bloco K: sem mapeamento não gera — conferidor lista as contas com saldo e a sugestão', () => {
  const { grupo, dados } = exemplo();
  const r = montarBlocoK({ grupo, dados, ano: 2026 });
  assert.equal(r.ok, false); assert.equal(r.linhas, null);
  assert.equal(r.semMapeamento.length, 5); // Beta: caixa, empréstimo, capital, vendas, aluguel
  assert.ok(r.semMapeamento.every((x) => x.cnpj === BETA && x.sugestao?.conta === x.conta && /mesmo código e mesma descrição/.test(x.sugestao.motivo)));
  assert.ok(r.erros.some((e) => /sem mapeamento para o plano consolidado/.test(e)));
});

test('Bloco K: exemplo numérico — agregado, eliminações (intercompanhia, investimento x PL, equivalência, não controladores) e consolidado', () => {
  const { grupo, dados } = exemplo();
  grupo.blocoK = { mapa: { [BETA]: mapaAuto() }, contaNaoControladores: '2.3.03' };
  const r = montarBlocoK({ grupo, dados, ano: 2026 });
  assert.deepEqual(r.erros, []); assert.equal(r.ok, true);
  const k = Object.fromEntries(r.k300.map((x) => [x.conta, [x.ag, x.el, x.cs]]));
  assert.deepEqual(k, {
    '1.1.01': [770_000, 0, 770_000],            // 5.700 + 2.000
    '1.1.03': [50_000, 50_000, 0],              // empréstimo eliminado
    '1.2.01.01': [120_000, 120_000, 0],         // investimento 800 + 400 = 80% × 1.000 + equivalência 400
    '2.1.02': [-50_000, -50_000, 0],
    '2.3.01': [-600_000, -100_000, -500_000],   // capital da Beta sai inteiro
    '2.3.03': [0, 20_000, -20_000],             // não controladores: 20% × 1.000
    '3.1.01': [-500_000, 0, -500_000],
    '3.3.01': [-40_000, -40_000, 0],            // equivalência eliminada
    '4.1.01': [250_000, 0, 250_000],
  });
  assert.equal(r.k300.reduce((t, x) => t + x.cs, 0), 0); // consolidado fecha: 7.700 = 5.000 + 200 + (5.000 − 2.500)
  assert.equal(r.resumo.totalEliminado, 190_000);
  const L = r.linhas!;
  assert.deepEqual(validarEstruturaBlocoK(L), []);
  assert.equal(L[0], '|K001|0|'); assert.equal(L[1], '|K030|01012026|31122026|');
  assert.equal(L[2], '|K100|01058|0001|11222333|Alfa Comércio Ltda|100,0000|N|100,0000|01012026|31122026|');
  assert.equal(L[3], '|K100|01058|0002|22222222|Beta Serviços Ltda|80,0000|N|100,0000|01012026|31122026|');
  const i = L.indexOf('|K300|1.1.03|500,00|D|500,00|D|0,00|D|');
  assert.deepEqual(L.slice(i, i + 3), ['|K300|1.1.03|500,00|D|500,00|D|0,00|D|', '|K310|0001|500,00|D|', '|K315|0002|2.1.02|500,00|C|']);
  const j = L.indexOf('|K300|1.2.01.01|1200,00|D|1200,00|D|0,00|D|');
  assert.deepEqual(L.slice(j, j + 4), ['|K300|1.2.01.01|1200,00|D|1200,00|D|0,00|D|', '|K310|0001|1200,00|D|', '|K315|0001|3.3.01|200,00|C|', '|K315|0002|2.3.01|1000,00|C|']);
  const n = L.indexOf('|K300|2.3.03|0,00|D|200,00|D|200,00|C|');
  assert.deepEqual(L.slice(n, n + 3), ['|K300|2.3.03|0,00|D|200,00|D|200,00|C|', '|K310|0002|200,00|D|', '|K315|0001|3.3.01|200,00|C|']);
  // K200 = plano da controladora, com K210 das duas empresas debaixo de cada conta analítica
  const c = L.indexOf('|K200|01|A|3|1.1.01||Caixa|'.replace('||', '|1.1|'));
  assert.deepEqual(L.slice(c, c + 3), ['|K200|01|A|3|1.1.01|1.1|Caixa|', '|K210|0001|1.1.01|', '|K210|0002|1.1.01|']);
  assert.ok(L.includes('|K200|01|S|1|1||Ativo|'));
  assert.ok(L.includes('|K200|03|A|3|2.3.03|2.3|Participação de não controladores|'));
  assert.equal(L.at(-1), `|K990|${L.length}|`);
});

test('Bloco K: eliminação que não fecha e não controladores sem conta viram aviso/pendência', () => {
  const { grupo, dados } = exemplo(450);
  grupo.blocoK = { mapa: { [BETA]: mapaAuto() } };
  const r = montarBlocoK({ grupo, dados, ano: 2026 });
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => /não controladores/.test(e)));
  assert.ok(r.avisos.some((a) => /Eliminação que não fecha — par "Empréstimo Alfa → Beta".*diferença de R\$\s50,00/.test(a)));
  grupo.blocoK.contaNaoControladores = '2.3.03';
  const r2 = montarBlocoK({ grupo, dados, ano: 2026 });
  assert.equal(r2.ok, true); assert.deepEqual(validarEstruturaBlocoK(r2.linhas!), []);
  assert.deepEqual(r2.k300.find((x) => x.conta === '1.1.03'), { conta: '1.1.03', descricao: 'Empréstimo a Beta', ag: 50_000, el: 45_000, cs: 5_000, detentoras: [{ cnpj: ALFA, valor: 45_000, contras: [{ cnpj: BETA, conta: '2.1.02', valor: -45_000 }] }] });
});

test('Bloco K: evento societário (K110/K115) e participação de empresa sem investimento', () => {
  const { grupo, dados } = exemplo();
  grupo.blocoK = { mapa: { [BETA]: mapaAuto() }, contaNaoControladores: '2.3.03', eventos: [{ cnpj: BETA, evento: 1, data: '2026-01-02', participantes: [{ cnpj: ALFA, condicao: 2, percentualBp: 8000 }] }] };
  const r = montarBlocoK({ grupo, dados, ano: 2026 });
  assert.equal(r.ok, true, r.erros.join('\n'));
  const L = r.linhas!; const b = L.findIndex((l) => l.startsWith('|K100|01058|0002|'));
  assert.deepEqual(L.slice(b, b + 3), ['|K100|01058|0002|22222222|Beta Serviços Ltda|80,0000|S|100,0000|02012026|31122026|', '|K110|1|02012026|', '|K115|0001|2|80,0000|']);
  assert.deepEqual(validarEstruturaBlocoK(L), []);
});

test('validador do Bloco K pega VAL_CS errado, K310+K315 ≠ 0, COD_CONTRA inexistente, EMP_COD fora do K100 e K990 errado', () => {
  const base = ['|K001|0|', '|K030|01012026|31122026|', '|K100|01058|0001|11222333|A|100,0000|N|100,0000|01012026|31122026|', '|K200|01|S|1|1||Ativo|', '|K200|01|A|2|1.1|1|Caixa|', '|K210|0001|1.1|', '|K200|01|A|2|1.2|1|Bancos|'];
  const ok = [...base, '|K300|1.1|100,00|D|100,00|D|0,00|D|', '|K310|0001|100,00|D|', '|K315|0001|1.2|100,00|C|', '|K300|1.2|50,00|D|100,00|C|150,00|D|', '|K310|0001|100,00|C|', '|K315|0001|1.1|100,00|D|'];
  assert.deepEqual(validarEstruturaBlocoK([...ok, `|K990|${ok.length + 1}|`]), []);
  const ruim = [...base, '|K300|1.1|100,00|D|100,00|D|10,00|D|', '|K310|0009|100,00|D|', '|K315|0001|9.9|90,00|C|', '|K990|99|'];
  const e = validarEstruturaBlocoK(ruim).join('\n');
  assert.match(e, /VAL_CS diferente/); assert.match(e, /EMP_COD_PARTE fora do K100/); assert.match(e, /COD_CONTRA 9\.9 não existe/); assert.match(e, /soma com os K315 não é zero/); assert.match(e, /QTD_LIN_K/);
});

test('ECD da controladora com o Bloco K: 0000 campo 20 = S, bloco entre J990 e o Bloco 9 e contagens do 9900', () => {
  const { grupo, dados } = exemplo();
  grupo.blocoK = { mapa: { [BETA]: mapaAuto() }, contaNaoControladores: '2.3.03' };
  const k = montarBlocoK({ grupo, dados, ano: 2026 });
  const alfa = dados.get(ALFA)!;
  const param: ParametrosECD = {
    ano: 2026, nomeEmpresarial: 'ALFA COMERCIO LTDA', cnpj: '11.222.333/0001-81', uf: 'MG', possuiNire: true, nire: '31123456789', dataArquivamentoAtos: '2015-01-01', municipio: 'BELO HORIZONTE', numeroLivro: 1, naturezaLivro: 'DIARIO GERAL',
    signatarios: [
      { nome: 'FULANO', documento: '529.982.247-25', qualificacao: 'Administrador', codigo: '205', responsavelLegal: true },
      { nome: 'BELTRANO', documento: '111.444.777-35', qualificacao: 'Contador', codigo: '900', crc: 'MG-12345', email: 'a@b.com', fone: '31999999999', ufCrc: 'MG', certidaoCrc: 'MG/2026/1', dataCrc: '2026-01-02', responsavelLegal: false },
    ],
  };
  const validos = gerarRelatoriosContabeis(alfa.contas, alfa.lancamentos, 'todos').validos;
  const sem = gerarArquivoECD({ parametros: param, contas: alfa.contas, lancamentos: validos });
  assert.equal(sem.ok, true, sem.erros.join('\n'));
  assert.equal(sem.conteudo!.split('\r\n')[0].split('|')[20], 'N');
  const com = gerarArquivoECD({ parametros: param, contas: alfa.contas, lancamentos: validos, blocoK: k.linhas! });
  assert.equal(com.ok, true, com.erros.join('\n'));
  const linhas = com.conteudo!.split('\r\n'); linhas.pop();
  assert.equal(linhas[0].split('|')[20], 'S');
  const j990 = linhas.findIndex((l) => l.startsWith('|J990|'));
  assert.equal(linhas[j990 + 1], '|K001|0|');
  assert.equal(linhas[j990 + k.linhas!.length], `|K990|${k.linhas!.length}|`);
  assert.equal(linhas[j990 + k.linhas!.length + 1], '|9001|0|');
  assert.equal(linhas.find((l) => l.startsWith('|9900|K300|')), `|9900|K300|${k.linhas!.filter((l) => l.startsWith('|K300|')).length}|`);
  assert.equal(linhas.at(-1), `|9999|${linhas.length}|`);
  assert.equal(linhas.find((l) => l.startsWith('|I030|'))!.split('|')[5], String(linhas.length)); // termo de abertura com o total
  // Bloco K de outro ano é recusado
  assert.ok(gerarArquivoECD({ parametros: { ...param, ano: 2027 }, contas: alfa.contas, lancamentos: validos, blocoK: k.linhas! }).erros.some((e) => /outro ano/.test(e)));
});

test('grupo guarda a configuração do Bloco K (mapeamento, não controladores, eventos) ao gravar', () => {
  const g = validarGrupo({ id: 'G', nome: 'X', controladora: ALFA, membros: [{ cnpj: BETA, contaInvestimento: '1.2.01.01', participacao: '80' }],
    blocoK: { mapa: { [BETA]: { '1.1.01': '1.1.01', '': 'x' } }, manuais: { [BETA]: ['1.1.01'] }, contaNaoControladores: '2.3.03', eventos: [{ cnpj: BETA, evento: 1, data: '2026-01-02', participantes: [{ cnpj: ALFA, condicao: 2, percentual: '80' }] }], lixo: 1 } }, [ALFA, BETA]) as any;
  assert.deepEqual(g.blocoK, { mapa: { [BETA]: { '1.1.01': '1.1.01' } }, manuais: { [BETA]: ['1.1.01'] }, contaNaoControladores: '2.3.03', eventos: [{ cnpj: BETA, evento: 1, data: '2026-01-02', participantes: [{ cnpj: ALFA, condicao: 2, percentualBp: 8000 }] }] });
});

test('robô do Bloco K (mapear automático): preenche só o vazio, nunca troca o mapeado nem o ajustado à mão', async () => {
  const { mapearAutomaticoBlocoK, grupoConsolidado } = await import('../../src/server/gestaoAvancadaRotas');
  const { grupo, dados } = exemplo();
  assert.equal(grupoConsolidado(grupo), true);
  grupo.blocoK = { mapa: { [BETA]: { '1.1.01': '1.1.02' } }, manuais: { [BETA]: ['4.1.01'] } };
  const r = mapearAutomaticoBlocoK(grupo, dados);
  assert.equal(r.config.mapa![BETA]['1.1.01'], '1.1.02'); // o que existia fica
  assert.equal(r.config.mapa![BETA]['4.1.01'], undefined); // ajustado à mão: o robô não mexe
  assert.equal(r.config.mapa![BETA]['3.1.01'], '3.1.01');
  assert.equal(r.aplicados, PLANO.filter((c) => c.tipo === 'analitica').length - 2);
  assert.equal(mapearAutomaticoBlocoK({ ...grupo, blocoK: r.config }, dados).aplicados, 0);
});

test('Murad: "gera o Bloco K do grupo Alfa" e "explica o Bloco K"', async () => {
  const { FERRAMENTAS_GESTAO_AVANCADA } = await import('../../src/server/agenteGestaoAvancada');
  const f = (n: string) => FERRAMENTAS_GESTAO_AVANCADA.find((x) => x.declaracao.name === n) as any;
  const regra = await f('regras_gestao_avancada').executar({}, { assunto: 'bloco k' });
  assert.match(regra.regra, /IND_ESC_CONS\) = S/); assert.match(regra.ondeClicar, /Bloco K da ECD/);
  const { grupo, dados } = exemplo(); grupo.blocoK = { mapa: { [BETA]: mapaAuto() }, contaNaoControladores: '2.3.03' };
  const r = montarBlocoK({ grupo, dados, ano: 2026 });
  const chamarApi = async (_m: string, url: string) => (url === '/api/contabil/grupos' ? { status: 200, corpo: { sucesso: true, grupos: [grupo] } } : { status: 200, corpo: { sucesso: true, ano: 2026, grupo: { consolidado: true }, resultado: r, fonte: 'x' } });
  const g = await f('gerar_bloco_k').executar({ chamarApi }, { grupo: 'alfa', ano: 2026 });
  assert.equal(g.pronto, true); assert.equal(g.linhas, r.linhas!.length); assert.match(g.instrucao, /entra sozinho na ECD da controladora/);
  const p = await f('mapear_bloco_k').preparar({ chamarApi }, { grupo: 'alfa', automatico: true });
  assert.deepEqual(p.params, { id: 'G1', automatico: true });
});
