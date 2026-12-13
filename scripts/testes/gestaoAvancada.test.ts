// Gestão avançada do Contábil: orçamento previsto x realizado, moeda estrangeira (PTAX e variação cambial) e consolidação.
// Exemplos numéricos conferidos à mão (centavos exatos).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LancamentoContabil } from '../../src/types';
import { ajustarOrcamento, compararOrcamento, montarOrcamento, mulDivArred, realizadoPorContaMes, textoResumoOrcamento, baseAtePadrao, htmlRelatorioOrcamento } from '../../src/utils/orcamento';
import { converter, cotacaoAte, elevadaOscilacao, fiscalDoMes, lancamentoVariacao, lerRespostaPtax, preencherTaxas, taxaDeNumero, urlPtaxPeriodo, validarOperacao, variacaoPorMes, type CotacaoPtax, type OperacaoMoeda } from '../../src/utils/moedaEstrangeira';
import { consolidarGrupo, sugerirContasIntercompanhia, htmlRelatorioConsolidado, type GrupoEmpresas, type DadosEmpresa } from '../../src/utils/consolidacao';
import { linkWhatsApp, pctParaBp, planejarVariacoes, sugerirContasVariacao, validarGrupo } from '../../src/server/gestaoAvancadaRotas';
import { mesDoTexto } from '../../src/server/agenteGestaoAvancada';

import { PLANO, L } from './fixtures/gestaoAvancadaFixture';
const mm = (i: number) => String(i).padStart(2, '0');

// =============================================================================================== ORÇAMENTO
test('arredondamento exato: (a×b)/c com meio centavo para longe do zero, sem estouro', () => {
  assert.equal(mulDivArred(33333, 10500, 10000), 35000); // 333,33 × 1,05 = 349,9965 → 350,00
  assert.equal(mulDivArred(-33333, 10500, 10000), -35000);
  assert.equal(mulDivArred(1, 5000, 10000), 1); // 0,5 centavo → 1
  assert.equal(mulDivArred(900_000_000_000_000, 10500, 10000), 945_000_000_000_000);
  assert.equal(pctParaBp('5'), 500); assert.equal(pctParaBp('-3,5'), -350); assert.equal(pctParaBp('abc'), null);
});

test('orçamento 2027 montado pelo realizado dez/2025–nov/2026, mês a mês, com ajuste de 5%', () => {
  const lanc: LancamentoContabil[] = [L('2025-12-10', '1.1.01', '3.1.01', 9000)];
  for (let m = 1; m <= 11; m++) { lanc.push(L(`2026-${mm(m)}-10`, '1.1.01', '3.1.01', 10000)); lanc.push(L(`2026-${mm(m)}-05`, '4.1.01', '1.1.01', 2000)); }
  lanc.push(L('2026-03-20', '1.1.01', '3.1.01', 333.33)); // março: 10.333,33
  lanc.push(L('2026-04-01', '1.1.01', '3.1.01', 777, { statusManual: 'pendente_aprovacao' })); // pendente não entra
  assert.equal(baseAtePadrao(2027, '2026-12-13'), '2026-11');
  assert.equal(baseAtePadrao(2026, '2026-12-13'), '2025-12');
  const o = montarOrcamento({ cnpj: '11222333000181', ano: 2027, contas: PLANO, lancamentos: lanc, baseAte: '2026-11', ajusteGeralBp: 500, autor: 'teste' });
  assert.equal(o.baseDe, '2025-12'); assert.equal(o.baseAte, '2026-11');
  const vendas = o.linhas.find((l) => l.conta === '3.1.01')!; const aluguel = o.linhas.find((l) => l.conta === '4.1.01')!;
  assert.equal(vendas.grupo, 'receita'); assert.equal(aluguel.grupo, 'despesa');
  assert.equal(vendas.valores['01'], 1_050_000); // 10.000 × 1,05
  assert.equal(vendas.valores['03'], 1_085_000); // 10.333,33 × 1,05 = 10.849,9965 → 10.850,00
  assert.equal(vendas.valores['04'], 1_050_000); // o pendente de aprovação não entrou
  assert.equal(vendas.valores['12'], 945_000); // dez/2025 = 9.000 × 1,05
  assert.equal(aluguel.valores['12'], 0); assert.equal(aluguel.valores['06'], 210_000);
  // a pessoa digita março do aluguel e põe 10% só nas vendas
  let o2 = ajustarOrcamento(o, { conta: '4.1.01', meses: ['03'], valorCentavos: 300_000 }, 'contadora');
  o2 = ajustarOrcamento(o2, { conta: '3.1.01', ajusteContaBp: 1000 }, 'contadora');
  assert.equal(o2.linhas.find((l) => l.conta === '4.1.01')!.valores['03'], 300_000);
  assert.equal(o2.linhas.find((l) => l.conta === '3.1.01')!.valores['01'], 1_100_000);
  // refazer pelo realizado mantém o digitado e o ajuste da conta
  const o3 = montarOrcamento({ cnpj: o.cnpj, ano: 2027, contas: PLANO, lancamentos: lanc, baseAte: '2026-11', autor: 'robô', anterior: o2 });
  assert.equal(o3.linhas.find((l) => l.conta === '4.1.01')!.valores['03'], 300_000);
  assert.equal(o3.linhas.find((l) => l.conta === '4.1.01')!.valores['04'], 210_000);
  assert.equal(o3.linhas.find((l) => l.conta === '3.1.01')!.valores['01'], 1_100_000);
  assert.equal(o3.criadoPor, 'teste');
  // ajuste geral muda o que não foi digitado
  const o4 = ajustarOrcamento(o3, { ajusteGeralBp: 0 }, 'x');
  assert.equal(o4.linhas.find((l) => l.conta === '4.1.01')!.valores['04'], 200_000);
  assert.equal(o4.linhas.find((l) => l.conta === '4.1.01')!.valores['03'], 300_000);
});

test('previsto x realizado: desvio relevante (≥10% e ≥ R$ 1.000) e favorável/desfavorável', () => {
  const lanc: LancamentoContabil[] = [];
  for (let m = 1; m <= 12; m++) { lanc.push(L(`2025-${mm(m)}-10`, '1.1.01', '3.1.01', 10000)); lanc.push(L(`2025-${mm(m)}-05`, '4.1.01', '1.1.01', 2000)); }
  const o = montarOrcamento({ cnpj: '11222333000181', ano: 2026, contas: PLANO, lancamentos: lanc, baseAte: '2025-12', autor: 't' });
  lanc.push(L('2026-01-10', '1.1.01', '3.1.01', 8000)); lanc.push(L('2026-01-05', '4.1.01', '1.1.01', 2050));
  lanc.push(L('2026-01-15', '4.2.01', '1.1.01', 1500)); // despesa nova, sem previsto
  const real = realizadoPorContaMes(PLANO, lanc, '2026-01', '2026-01');
  const cmp = compararOrcamento(o, real, '01', PLANO);
  const v = cmp.linhas.find((x) => x.conta === '3.1.01')!;
  assert.equal(v.previstoMes, 1_000_000); assert.equal(v.realizadoMes, 800_000); assert.equal(v.desvioMes, -200_000); assert.equal(v.desvioMesBp, -2000);
  assert.equal(v.relevanteMes, true); assert.equal(v.favoravelMes, false);
  const a = cmp.linhas.find((x) => x.conta === '4.1.01')!;
  assert.equal(a.desvioMesBp, 250); assert.equal(a.relevanteMes, false); // 2,5% e R$ 50: não é relevante
  const nova = cmp.linhas.find((x) => x.conta === '4.2.01')!;
  assert.equal(nova.previstoMes, 0); assert.equal(nova.realizadoMes, 150_000); assert.equal(nova.relevanteMes, true);
  assert.deepEqual(cmp.totais.resultado, { previstoMes: 800_000, realizadoMes: 445_000, previstoAcum: 800_000, realizadoAcum: 445_000 });
  assert.deepEqual(cmp.relevantes.map((x) => x.conta), ['3.1.01', '4.2.01']);
  const texto = textoResumoOrcamento('Alfa', cmp);
  assert.match(texto, /Resultado do mês: previsto R\$\s8\.000,00, realizado R\$\s4\.450,00/);
  assert.match(htmlRelatorioOrcamento('Alfa', '11222333000181', o, cmp), /Orçamento x realizado — Alfa/);
  assert.match(linkWhatsApp('(62) 99999-8888', 'oi'), /^https:\/\/wa\.me\/5562999998888\?text=oi$/);
});

// =============================================================================================== MOEDA ESTRANGEIRA
const ptax = (data: string, compra: number, venda: number): CotacaoPtax => ({ moeda: 'USD', data, compra4: Math.round(compra * 10000), venda4: Math.round(venda * 10000) });

test('PTAX: só o boletim de Fechamento, URL no formato do Banco Central, fim de semana usa a última publicada', () => {
  const json = { value: [
    { paridadeCompra: 1, paridadeVenda: 1, cotacaoCompra: 5.4, cotacaoVenda: 5.41, dataHoraCotacao: '2026-11-27 10:08:00.0', tipoBoletim: 'Abertura' },
    { paridadeCompra: 1, paridadeVenda: 1, cotacaoCompra: 5.3381, cotacaoVenda: 5.3387, dataHoraCotacao: '2026-11-27 13:09:29.123', tipoBoletim: 'Fechamento' },
    { paridadeCompra: 1, paridadeVenda: 1, cotacaoCompra: 5.39, cotacaoVenda: 5.395, dataHoraCotacao: '2026-11-27 13:10:00.0', tipoBoletim: 'Fechamento Interbancário' },
  ] };
  const l = lerRespostaPtax('USD', json);
  assert.deepEqual(l, [{ moeda: 'USD', data: '2026-11-27', compra4: 53381, venda4: 53387 }]);
  assert.match(urlPtaxPeriodo('USD', '2026-11-01', '2026-11-30'), /CotacaoMoedaPeriodo\(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao\)\?@moeda='USD'&@dataInicial='11-01-2026'&@dataFinalCotacao='11-30-2026'/);
  assert.equal(cotacaoAte([ptax('2026-11-27', 5, 5.1)], '2026-11-29')?.data, '2026-11-27'); // domingo → sexta
  assert.equal(cotacaoAte([ptax('2026-11-27', 5, 5.1)], '2026-11-26'), null);
  assert.equal(taxaDeNumero('5,4321'), 54321);
  assert.equal(converter(1_000_000, 54321), 5_432_100); // US$ 10.000,00 × 5,4321 = R$ 54.321,00
  assert.equal(converter(1, 54321), 5); // US$ 0,01 × 5,4321 = R$ 0,054321 → 0,05
  assert.equal(converter(10, 54321), 54); // US$ 0,10 → R$ 0,54321 → 0,54
});

const OP: OperacaoMoeda = { id: 'ME-1', tipo: 'direito', moeda: 'USD', descricao: 'Exportação NF 10', contaPatrimonial: '1.1.02', data: '2026-10-15', valorMoeda: 1_000_000, taxa4: 50000, taxaFonte: 'manual', liquidacoes: [{ id: 'LQ1', data: '2026-12-10', valorMoeda: 1_000_000, taxa4: 52000 }] };
const COT = [ptax('2026-10-30', 5.1, 5.11), ptax('2026-11-30', 4.9, 4.91)];

test('variação cambial: fechamento mês a mês (CPC 02) e na liquidação; regime de caixa tributa só a liquidação', () => {
  const v = variacaoPorMes(OP, COT, '2026-12');
  assert.equal(v.ok, true);
  assert.deepEqual(v.meses.map((m) => [m.competencia, m.contabilCentavos, m.ativaCentavos, m.passivaCentavos]), [
    ['2026-10', 100_000, 100_000, 0], // 10.000 × (5,10 − 5,00) = +1.000 ativa
    ['2026-11', -200_000, 0, 200_000], // 10.000 × (4,90 − 5,10) = −2.000 passiva
    ['2026-12', 300_000, 300_000, 0], // liquidação 10.000 × (5,20 − 4,90) = +3.000 ativa
  ]);
  assert.deepEqual(v.meses.map((m) => fiscalDoMes(m, 'caixa')), [{ ativa: 0, passiva: 0 }, { ativa: 0, passiva: 0 }, { ativa: 200_000, passiva: 0 }]); // 10.000 × (5,20 − 5,00)
  assert.deepEqual(fiscalDoMes(v.meses[1], 'competencia'), { ativa: 0, passiva: 200_000 });
  // o total contábil e o total pelo caixa batem no fim da operação (R$ 2.000)
  assert.equal(v.meses.reduce((t, m) => t + m.contabilCentavos, 0), 200_000);
  assert.equal(v.meses[2].saldoReaisFim, 0); assert.equal(v.meses[1].saldoReaisFim, 4_900_000);
  const cfg = { regimeFiscal: 'caixa' as const, contaVariacaoAtiva: '3.2.01', contaVariacaoPassiva: '4.2.01' };
  assert.deepEqual(lancamentoVariacao(OP, v.meses[0], cfg), { debito: '1.1.02', credito: '3.2.01', valorCentavos: 100_000, historico: 'Variação cambial ativa 10/2026 — Exportação NF 10 (USD) (PTAX 5,1000 de 30/10/2026)' });
  assert.deepEqual({ ...(lancamentoVariacao(OP, v.meses[1], cfg) as any), historico: undefined }, { debito: '4.2.01', credito: '1.1.02', valorCentavos: 200_000, historico: undefined });
  assert.deepEqual(lancamentoVariacao(OP, v.meses[0], { regimeFiscal: 'caixa' }), { erro: 'Escolha a conta de variação cambial ATIVA (receita financeira) em Moeda estrangeira › Contas.' });
  // obrigação: dólar sobe = variação PASSIVA (D variação passiva / C fornecedor)
  const ob: OperacaoMoeda = { id: 'ME-2', tipo: 'obrigacao', moeda: 'USD', descricao: 'Importação', contaPatrimonial: '2.1.01', data: '2026-11-03', valorMoeda: 100_000, taxa4: 50000, liquidacoes: [] };
  const vo = variacaoPorMes(ob, [ptax('2026-11-30', 5.45, 5.5)], '2026-11');
  assert.equal(vo.meses[0].contabilCentavos, 50_000); assert.equal(vo.meses[0].passivaCentavos, 50_000); // US$ 1.000 × (5,50 − 5,00): taxa de VENDA para obrigação
  assert.deepEqual({ ...(lancamentoVariacao(ob, vo.meses[0], cfg) as any), historico: undefined }, { debito: '4.2.01', credito: '2.1.01', valorCentavos: 50_000, historico: undefined });
  // falta PTAX de fechamento → pendência, nada inventado
  const sem = variacaoPorMes(OP, [ptax('2026-10-30', 5.1, 5.11)], '2026-11');
  assert.equal(sem.ok, false); assert.match(sem.pendencias[0], /Falta a PTAX de fechamento de 11\/2026/);
  // liquidação parcial: 4.000 em 20/11 a 5,00 (carrega 5,10) → −400 passiva; resto 6.000 fecha a 4,90 → −1.200
  const parc = variacaoPorMes({ ...OP, liquidacoes: [{ id: 'p', data: '2026-11-20', valorMoeda: 400_000, taxa4: 50000 }] }, COT, '2026-11');
  assert.deepEqual(parc.meses[1].eventos.map((e) => [e.tipo, e.variacaoCentavos]), [['liquidacao', -40_000], ['fechamento', -120_000]]);
  assert.equal(parc.meses[1].fiscalCaixaAtivaCentavos + parc.meses[1].fiscalCaixaPassivaCentavos, 0); // 4.000 × (5,00 − 5,00) = 0
});

test('PTAX preenche só a taxa vazia (nunca troca a digitada); elevada oscilação do Decreto 8.451/2015', () => {
  const op: OperacaoMoeda = { ...OP, taxa4: undefined, liquidacoes: [{ id: 'a', data: '2026-11-01', valorMoeda: 1, taxa4: 49999 }] };
  const p = preencherTaxas(op, [ptax('2026-10-15', 5.0123, 5.0129)]);
  assert.equal(p.mudou, true); assert.equal(p.op.taxa4, 50123); assert.equal(p.op.taxaFonte, 'ptax'); // direito: compra
  assert.equal(p.op.liquidacoes[0].taxa4, 49999);
  const usd = [ptax('2026-03-02', 5, 5.0), ptax('2026-03-15', 5, 5.3), ptax('2026-03-31', 5, 5.6)];
  assert.deepEqual({ houve: elevadaOscilacao(usd, '2026-03').houve, bp: elevadaOscilacao(usd, '2026-03').variacaoBp }, { houve: true, bp: 1200 });
  assert.equal(elevadaOscilacao([ptax('2026-04-01', 5, 5), ptax('2026-04-30', 5, 5.5)], '2026-04').houve, false); // exatamente 10%: não é "maior que"
  assert.throws(() => validarOperacao({ id: 'x', moeda: 'BRL', descricao: 'a', data: '2026-01-01', valorMoeda: 1, contaPatrimonial: '1.1.02' }, new Set(['1.1.02'])), /moeda/);
  assert.deepEqual(sugerirContasVariacao(PLANO), { ativa: '3.2.01', passiva: '4.2.01' });
});

test('robô da moeda (planejar): prepara pendente, não mexe no aprovado, atualiza rascunho próprio e respeita mês fechado', () => {
  const cfg = { regimeFiscal: 'caixa' as const, contaVariacaoAtiva: '3.2.01', contaVariacaoPassiva: '4.2.01' };
  const cot = new Map([['USD', COT]]);
  const p1 = planejarVariacoes([OP], cot, cfg, [], PLANO, '2026-11', new Set());
  assert.deepEqual(p1.novos.map((l) => [l.id, l.data, l.contaDebitoCodigo, l.contaCreditoCodigo, l.valor, l.statusManual]), [
    ['VC-ME-1-2026-10', '2026-10-31', '1.1.02', '3.2.01', 1000, 'pendente_aprovacao'],
    ['VC-ME-1-2026-11', '2026-11-30', '4.2.01', '1.1.02', 2000, 'pendente_aprovacao'],
  ]);
  // outubro aprovado com valor diferente: não troca, avisa; novembro rascunho do robô com valor velho: atualiza
  const aprovado = { ...p1.novos[0], valor: 999, statusManual: 'aprovado' as const };
  const rascunho = { ...p1.novos[1], valor: 1, statusManual: 'pendente_aprovacao' as const };
  const p2 = planejarVariacoes([OP], cot, cfg, [aprovado, rascunho], PLANO, '2026-11', new Set());
  assert.equal(p2.novos.length, 0); assert.deepEqual(p2.trocados.map((l) => [l.id, l.valor]), [['VC-ME-1-2026-11', 2000]]);
  assert.ok(p2.avisos.some((a) => /já foi aprovada com R\$\s999,00; pela taxa de hoje ela dá R\$\s1\.000,00/.test(a)));
  const p3 = planejarVariacoes([OP], cot, cfg, [], PLANO, '2026-11', new Set(['2026-10']));
  assert.deepEqual(p3.novos.map((l) => l.id), ['VC-ME-1-2026-11']); assert.ok(p3.avisos.some((a) => /2026-10 está fechada/.test(a)));
});

// =============================================================================================== CONSOLIDAÇÃO
function grupoExemplo(emprestimoB = 500) {
  // Beta: capital 1.000, pega 500 emprestado da Alfa (ou outro valor), vende 2.000, gasta 1.500 → lucro 500, PL 1.500
  const beta = [L('2026-01-02', '1.1.01', '2.3.01', 1000), L('2026-01-05', '1.1.01', '2.1.02', emprestimoB), L('2026-02-10', '1.1.01', '3.1.01', 2000), L('2026-02-20', '4.1.01', '1.1.01', 1500)];
  // Alfa: capital 5.000, empresta 500, compra 80% da Beta por 800, equivalência 400 (80% de 500), vende 3.000, gasta 1.000
  const alfa = [L('2026-01-02', '1.1.01', '2.3.01', 5000), L('2026-01-05', '1.1.03', '1.1.01', 500), L('2026-01-02', '1.2.01.01', '1.1.01', 800), L('2026-03-31', '1.2.01.01', '3.3.01', 400), L('2026-02-10', '1.1.01', '3.1.01', 3000), L('2026-02-20', '4.1.01', '1.1.01', 1000)];
  const dados = new Map<string, DadosEmpresa>([['11111111000191', { cnpj: '11111111000191', nome: 'Alfa Comércio Ltda', contas: PLANO, lancamentos: alfa }], ['22222222000191', { cnpj: '22222222000191', nome: 'Beta Serviços Ltda', contas: PLANO, lancamentos: beta }]]);
  const g: GrupoEmpresas = { id: 'G1', nome: 'Grupo Alfa', controladora: '11111111000191', membros: [{ cnpj: '11111111000191' }, { cnpj: '22222222000191', participacaoBp: 8000, contaInvestimento: '1.2.01.01', contaEquivalencia: '3.3.01' }],
    intercompanhia: [{ id: 'IC1', descricao: 'Empréstimo Alfa → Beta', tipo: 'saldo', a: { cnpj: '11111111000191', conta: '1.1.03' }, b: { cnpj: '22222222000191', conta: '2.1.02' } }] };
  return { g, dados };
}

test('consolidação (CPC 36): elimina intercompanhia e investimento x PL, não controladores no PL e no lucro, balanço fecha', () => {
  const { g, dados } = grupoExemplo();
  const r = consolidarGrupo(g, dados, '2026-01', '2026-03');
  assert.equal(r.tipo, 'consolidada');
  assert.equal(r.somaSemEliminar.balanco.ativoTotal, 940_000); // 7.400 + 2.000
  const b = r.balanco;
  assert.deepEqual([b.ativoCirculante, b.ativoNaoCirculante, b.ativoTotal], [770_000, 0, 770_000]); // caixa 5.700 + 2.000; empréstimo e investimento eliminados
  assert.deepEqual([b.passivoCirculante, b.plControladores, b.naoControladores, b.passivoMaisPl], [0, 740_000, 30_000, 770_000]); // NC = 20% × 1.500
  assert.equal(b.diferencaInvestimento, 0); // 1.200 = 80% × 1.500
  const d = r.dre;
  assert.deepEqual([d.receitaBruta, d.despesas, d.outrasReceitas, d.lucroLiquido, d.atribuidoNaoControladores, d.atribuidoControladores], [500_000, 250_000, 0, 250_000, 10_000, 240_000]); // equivalência 400 eliminada; NC = 20% × 500
  assert.deepEqual(r.eliminacoes.map((e) => [e.tipo, e.valorCentavos, e.divergenciaCentavos]), [['saldo', 50_000, 0], ['investimento', 120_000, 0], ['equivalencia', 40_000, 0]]);
  assert.deepEqual(r.avisos, []);
  assert.match(htmlRelatorioConsolidado(r), /Participação dos não controladores/);
});

test('consolidação: lados intercompanhia que não batem viram divergência a conciliar; grupo sem investimento sai combinado', () => {
  const { g, dados } = grupoExemplo(450);
  const r = consolidarGrupo(g, dados, '2026-01', '2026-03');
  assert.deepEqual(r.eliminacoes[0], { descricao: 'Empréstimo Alfa → Beta', tipo: 'saldo', valorCentavos: 45_000, divergenciaCentavos: 5_000, detalhe: '11111111000191 conta 1.1.03: R$ 500,00; 22222222000191 conta 2.1.02: R$ 450,00.' });
  assert.ok(r.avisos.some((a) => /diferença de R\$\s50,00 a conciliar/.test(a)));
  assert.equal(r.balanco.ativoTotal, r.balanco.passivoMaisPl); // continua fechando (só o menor lado é eliminado)
  const semInv: GrupoEmpresas = { ...g, membros: [{ cnpj: '11111111000191' }, { cnpj: '22222222000191' }], intercompanhia: [] };
  const r2 = consolidarGrupo(semInv, dados, '2026-01', '2026-03');
  assert.equal(r2.tipo, 'combinada'); assert.equal(r2.balanco.naoControladores, 0); assert.equal(r2.balanco.ativoTotal, r2.somaSemEliminar.balanco.ativoTotal);
  const sug = sugerirContasIntercompanhia([...dados.values()]);
  assert.deepEqual(sug.map((s) => [s.cnpj, s.conta]).sort(), [['11111111000191', '1.1.03'], ['11111111000191', '1.2.01.01'], ['22222222000191', '2.1.02']]);
  assert.throws(() => validarGrupo({ id: 'G', nome: 'X', controladora: '11111111000191', membros: [{ cnpj: '33333333000191' }] }, ['11111111000191']), /fora do seu acesso/);
  assert.equal(validarGrupo({ id: 'G', nome: 'X', controladora: '11111111000191', membros: [{ cnpj: '22222222000191', contaInvestimento: '1.2.01.01', participacao: '80' }] }, ['11111111000191', '22222222000191']).membros[1].participacaoBp, 8000);
});

test('Murad: mês falado vira competência', () => {
  assert.deepEqual(mesDoTexto('novembro'), { mes: '11' });
  assert.deepEqual(mesDoTexto('março de 2027'), { ano: 2027, mes: '03' });
  assert.deepEqual(mesDoTexto('11/2026'), { ano: 2026, mes: '11' });
});
