// Carnê-leão, LCDPR e SCP: cálculos exatos (exemplos oficiais quando há), arquivo no leiaute do LCDPR, ECD/ECF da SCP,
// conferidores e Murad.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apurarAnoCarneLeao, impostoPelaTabela, reducaoMensal, tabelaDoMes, vencimentoCarneLeao, type LancamentoCL } from '../../src/utils/carneLeao';
import { conferirArquivoLcdpr, gerarArquivoLcdpr, prazoLcdpr, resumoLcdpr, type LancamentoLcdpr, type ProdutorLcdpr } from '../../src/utils/lcdpr';
import { avisoDividendosMes, dividirLucroScp, validarCadastroScp } from '../../src/utils/scp';
import { conferirCarneLeaoCliente, sugestaoDeNota, validarLancamentoLcdpr } from '../../src/server/obrigacoesEspeciaisRotas';
import { competenciaDoTexto, FERRAMENTAS_OBRIGACOES_ESPECIAIS } from '../../src/server/agenteObrigacoesEspeciais';
import { kitContabil } from '../../src/server/agenteContabil';
import { gerarArquivoEcf } from '../../src/services/ecfArquivoService';
import { FUNCOES_QUE_FALTAM } from '../../src/data/funcoesQueFaltam';

const t26 = tabelaDoMes('2026-11')!;

test('carnê-leão: tabela e redução de 2026 batem com os exemplos oficiais da Receita', () => {
  // R$ 6.000,00 com o desconto simplificado (base 5.392,80): imposto 574,29; redução 978,62 − 0,133145 × 6.000 = 179,75 → 394,54.
  const r6000 = impostoPelaTabela(539280, t26);
  assert.equal(r6000.imposto, 57429);
  assert.equal(reducaoMensal(600000, r6000.imposto, t26), 17975);
  assert.equal(r6000.imposto - reducaoMensal(600000, r6000.imposto, t26), 39454);
  // R$ 5.250,00: redução 978,62 − 699,01 = 279,61.
  assert.equal(reducaoMensal(525000, 100000, t26), 27961);
  // Até R$ 5.000: até R$ 312,89 e nunca maior que o imposto; acima de R$ 7.350: zero.
  assert.equal(reducaoMensal(450000, 20039, t26), 20039);
  assert.equal(reducaoMensal(500000, 46627, t26), 31289);
  assert.equal(reducaoMensal(735001, 100000, t26), 0);
  // Faixas: isento até 2.428,80; 7,5% logo acima.
  assert.equal(impostoPelaTabela(242880, t26).imposto, 0);
  assert.equal(impostoPelaTabela(282665, t26).imposto, Math.round(282665 * 0.075) - 18216);
  assert.equal(tabelaDoMes('2027-01'), null);
});

test('carnê-leão: vencimento no último dia útil do mês seguinte (RIR/2018, art. 123)', () => {
  assert.equal(vencimentoCarneLeao('2026-11'), '2026-12-31');
  assert.equal(vencimentoCarneLeao('2026-12'), '2027-01-29');
  assert.equal(vencimentoCarneLeao('2026-04'), '2026-05-29');
});

test('carnê-leão: livro-caixa limitado à receita do mês com sobra até dezembro, aluguel com exclusões, DARF abaixo de R$ 10 soma no mês seguinte', () => {
  const l = (id: string, data: string, natureza: 'rendimento' | 'despesa', tipo: any, v: number): LancamentoCL => ({ id, data, natureza, tipo, valorCentavos: v, historico: id });
  const lanc = [
    l('r1', '2026-01-10', 'rendimento', 'trabalho_nao_assalariado', 800000),
    l('d1', '2026-01-15', 'despesa', 'livro_caixa', 1000000), // passa da receita: sobra 2.000 para fevereiro
    l('r2', '2026-02-10', 'rendimento', 'trabalho_nao_assalariado', 1000000),
    l('a3', '2026-03-05', 'rendimento', 'aluguel', 300000),
    l('e3', '2026-03-05', 'despesa', 'aluguel_exclusao', 20000), // condomínio
    l('r4', '2026-04-05', 'rendimento', 'outros', 243000), // base 2.430,00 → 7,5% − 182,16 = 0,09 (abaixo de R$ 10)
  ];
  const ap = apurarAnoCarneLeao(2026, lanc, { '2026-02': { dependentes: 1 } });
  const [jan, fev, mar, abr] = ap;
  assert.equal(jan.livroCaixaDeduzidoCentavos, 800000); assert.equal(jan.livroCaixaSobraCentavos, 200000); assert.equal(jan.impostoDevidoCentavos, 0);
  assert.equal(fev.livroCaixaDeduzidoCentavos, 200000);
  assert.equal(fev.baseCentavos, 1000000 - 200000 - 18959);
  const impFev = Math.round(781041 * 0.275) - 90873;
  assert.equal(fev.impostoTabelaCentavos, impFev); assert.equal(fev.reducaoCentavos, 0); assert.equal(fev.aPagarCentavos, impFev);
  assert.equal(fev.codigoDarf, '0190'); assert.equal(fev.vencimento, '2026-03-31');
  assert.equal(mar.rendimentosCentavos, 280000); assert.equal(mar.exclusoesAluguelCentavos, 20000);
  // 2.800,00: 7,5% − 182,16 = 27,84 e a redução de 2026 (rendimento até 5.000) zera.
  assert.equal(mar.impostoTabelaCentavos, 2784); assert.equal(mar.reducaoCentavos, 2784); assert.equal(mar.aPagarCentavos, 0);
  assert.equal(abr.impostoTabelaCentavos, Math.round(243000 * 0.075) - 18216);
  assert.ok(abr.impostoDevidoCentavos === 0); // a redução zera; nada a pagar
});

test('carnê-leão: valor abaixo de R$ 10 vai para o mês seguinte (Lei 9.430/1996, art. 68) — conta direta', () => {
  // Simula um mês com imposto devido de R$ 5,00 sem redução (acima de 7.350 não há redução: monta base pequena com dedução grande).
  const lanc: LancamentoCL[] = [
    { id: 'a', data: '2026-05-02', natureza: 'rendimento', tipo: 'trabalho_nao_assalariado', valorCentavos: 800000, historico: 'x' },
    { id: 'b', data: '2026-05-03', natureza: 'despesa', tipo: 'livro_caixa', valorCentavos: 800000 - 249000, historico: 'y' },
    { id: 'c', data: '2026-06-02', natureza: 'rendimento', tipo: 'trabalho_nao_assalariado', valorCentavos: 800000, historico: 'x' },
    { id: 'd', data: '2026-06-03', natureza: 'despesa', tipo: 'livro_caixa', valorCentavos: 800000 - 249000, historico: 'y' },
  ];
  const ap = apurarAnoCarneLeao(2026, lanc);
  const mai = ap[4], jun = ap[5];
  // base 2.490,00 → 7,5% = 186,75 − 182,16 = 4,59; rendimento 8.000 > 7.350: sem redução.
  assert.equal(mai.impostoDevidoCentavos, 459); assert.equal(mai.aPagarCentavos, 0); assert.equal(mai.vaiParaProximoMesCentavos, 459);
  assert.equal(jun.acumuladoAnteriorCentavos, 459); assert.equal(jun.aPagarCentavos, 0); // 9,18 ainda abaixo de 10
  assert.equal(jun.vaiParaProximoMesCentavos, 918);
  assert.equal(ap[6].acumuladoAnteriorCentavos, 918); assert.equal(ap[6].aPagarCentavos, 0);
});

test('conferidor do carnê-leão: DARF vencendo, vencido sem pagamento e mês sem recebimento', () => {
  const c: any = { cpf: '52998224725', nome: 'Ana', carneLeaoMensal: true, carneLeaoMeses: {} };
  const lanc: LancamentoCL[] = [{ id: 'a', data: '2026-10-05', natureza: 'rendimento', tipo: 'aluguel', valorCentavos: 900000, historico: 'aluguel' }];
  const ach = conferirCarneLeaoCliente(c, lanc, '2026-11-27');
  assert.ok(ach.some((a) => a.chave === 'venc:2026-10' && /vence em 3 dia/.test(a.texto)));
  assert.ok(ach.some((a) => a.chave === 'sem:2026-09'));
  const pago = conferirCarneLeaoCliente({ ...c, carneLeaoMeses: { '2026-10': { dependentes: 0, pagoEm: '2026-11-20' } } }, lanc, '2026-12-02');
  assert.ok(!pago.some((a) => a.chave === 'venc:2026-10'));
  assert.ok(conferirCarneLeaoCliente(c, lanc, '2026-12-02').some((a) => a.chave === 'venc:2026-10' && /venceu/.test(a.texto)));
});

const produtor: ProdutorLcdpr = {
  cpf: '529.982.247-25', nome: 'José da Silva', endereco: 'Rua A', numero: '10', bairro: 'Centro', uf: 'GO', codigoMunicipio: '5208707', cep: '74000000', email: 'jose@exemplo.com.br',
  imoveis: [{ codigo: '001', nome: 'Fazenda Boa Vista', endereco: 'Rod. GO-060 km 10', bairro: 'Zona rural', uf: 'GO', codigoMunicipio: '5208707', cep: '74000000', tipoExploracao: '2', participacaoCentesimos: 6000, terceiros: [{ tipo: '1', documento: '11144477735', nome: 'Maria', percentualCentesimos: 4000 }] }],
  contas: [{ codigo: '001', banco: '1', nomeBanco: 'Banco do Brasil', agencia: '1234', numero: '56789' }],
  contador: { nome: 'Contador', documento: '11144477735', crc: 'GO-1', email: 'c@c.com.br' },
};
const lancLcdpr: LancamentoLcdpr[] = [
  { id: 'a', data: '2025-01-10', imovel: '001', conta: '001', tipoDoc: '1', numeroDoc: '12', historico: 'Venda de soja', participante: '11222333000181', tipo: '1', entradaCentavos: 500000, saidaCentavos: 0 },
  { id: 'b', data: '2025-01-20', imovel: '001', conta: '999', tipoDoc: '1', historico: 'Adubo pago direto', participante: '11222333000181', tipo: '2', entradaCentavos: 0, saidaCentavos: 700000 },
  { id: 'c', data: '2025-03-01', imovel: '001', conta: '001', tipoDoc: '3', historico: 'Venda de milho', participante: '11144477735', tipo: '1', entradaCentavos: 300050, saidaCentavos: 0 },
  { id: 'd', data: '2025-04-01', imovel: '001', conta: '001', tipoDoc: '1', historico: 'nota sugerida', participante: '11222333000181', tipo: '1', entradaCentavos: 999999, saidaCentavos: 0, situacao: 'sugerido' },
];

test('LCDPR: arquivo no formato do modelo oficial (sem "|" no começo, 0013, DDMMAAAA, valores sem separador, Q200 e QTD_LIN)', () => {
  const r = gerarArquivoLcdpr(2025, produtor, lancLcdpr);
  assert.ok(r.ok, r.erros.join(' '));
  const linhas = r.conteudo.trim().split('\r\n');
  assert.deepEqual(linhas[0], '0000|LCDPR|0013|52998224725|José da Silva|0|0||01012025|31122025');
  assert.equal(linhas[1], '0010|1');
  assert.ok(linhas.includes('0040|001|BR|BRL||||Fazenda Boa Vista|Rod. GO-060 km 10|||Zona rural|GO|5208707|74000000|2|6000'));
  assert.ok(linhas.includes('0045|001|1|11144477735|Maria|4000'));
  assert.ok(linhas.includes('0050|001|BR|001|Banco do Brasil|1234|0000000000056789'));
  assert.ok(linhas.includes('Q100|10012025|001|001|12|1|Venda de soja|11222333000181|1|500000|000|500000|P'));
  assert.ok(linhas.includes('Q100|20012025|001|999||1|Adubo pago direto|11222333000181|2|000|700000|200000|N'));
  assert.ok(linhas.includes('Q200|012025|500000|700000|200000|N'));
  assert.ok(linhas.includes('Q200|032025|300050|000|100050|P'));
  assert.ok(!linhas.some((l) => l.includes('nota sugerida')), 'sugerido não entra');
  assert.equal(linhas[linhas.length - 1], `9999|Contador|11144477735|GO-1|c@c.com.br||${linhas.length}`);
  assert.ok(linhas.every((l) => !l.startsWith('|')));
  assert.deepEqual(conferirArquivoLcdpr(r.conteudo), []);
  assert.ok(r.avisos.some((a) => /1 lançamento\(s\) importado/.test(a)));
});

test('LCDPR: validações dos pontos de atenção e obrigatoriedade', () => {
  const ruim = gerarArquivoLcdpr(2025, { ...produtor, cpf: '11111111111', imoveis: [{ ...produtor.imoveis[0], terceiros: [] }] }, [{ ...lancLcdpr[0], imovel: '009', conta: '777' }]);
  assert.equal(ruim.ok, false);
  assert.ok(ruim.erros.some((e) => /CPF do produtor/.test(e)));
  assert.ok(ruim.erros.some((e) => /somar 100,00%/.test(e)));
  assert.ok(ruim.erros.some((e) => /imóvel não cadastrado/.test(e)));
  assert.ok(ruim.erros.some((e) => /conta tem que ser 000, 999/.test(e)));
  const r = resumoLcdpr(2025, lancLcdpr);
  assert.equal(r.receitaCentavos, 800050); assert.equal(r.despesaCentavos, 700000); assert.equal(r.saldoCentavos, 100050); assert.equal(r.obrigado, false);
  assert.equal(resumoLcdpr(2025, [{ ...lancLcdpr[0], entradaCentavos: 480_000_001 }]).obrigado, true);
  assert.equal(resumoLcdpr(2025, [{ ...lancLcdpr[0], entradaCentavos: 480_000_000 }]).obrigado, false);
  assert.equal(prazoLcdpr(2025).data, '2026-05-29');
  assert.equal(prazoLcdpr(2026).data, null);
  assert.match(prazoLcdpr(2026).texto, /a confirmar/);
  // conferidor acha arquivo adulterado
  const ok = gerarArquivoLcdpr(2025, produtor, lancLcdpr).conteudo;
  assert.ok(conferirArquivoLcdpr(ok.replace('Q200|012025|500000', 'Q200|012025|500001')).length > 0);
});

test('LCDPR: nota do Fiscal vira SUGESTÃO (venda = receita, compra = despesa); cancelada fica de fora', () => {
  const venda = sugestaoDeNota({ cnpj: '11222333000181', chave: 'K1', tipo: 'Entrada', documento: { numero: '55', valorTotal: 1234.56, dataEmissao: '2025-02-03T10:00:00', statusSefaz: 'Autorizada', destinatario: 'Empresa consultada' } }, '001')!;
  assert.equal(venda.tipo, '1'); assert.equal(venda.entradaCentavos, 123456); assert.equal(venda.situacao, 'sugerido'); assert.equal(venda.data, '2025-02-03'); assert.equal(venda.participante, '11222333000181');
  const compra = sugestaoDeNota({ cnpj: '11222333000181', chave: 'K2', tipo: 'Saída', documento: { numero: '9', valorTotal: 10, dataEmissao: '05/03/2025', statusSefaz: 'Autorizada' } }, '001')!;
  assert.equal(compra.tipo, '2'); assert.equal(compra.saidaCentavos, 1000); assert.equal(compra.data, '2025-03-05');
  assert.equal(sugestaoDeNota({ cnpj: 'x', chave: 'K3', tipo: 'Entrada', documento: { valorTotal: 1, dataEmissao: '2025-01-01', statusSefaz: 'Cancelada' } }, '001'), null);
  assert.throws(() => validarLancamentoLcdpr({ id: 'x', data: '2025-01-01', tipoDoc: '1', tipo: '1', historico: 'a', participante: '123', entradaCentavos: 1 }), /participante/);
});

test('SCP: cadastro, divisão do lucro ao centavo e aviso dos dividendos acima de R$ 50 mil', () => {
  const s = validarCadastroScp({ cnpjScp: '11.222.333/0001-81', cnpjOstensivo: '11444777000161', nome: 'SCP Obra 1', percentualOstensivoCentesimos: 3333, participantes: [{ nome: 'A', documento: '529.982.247-25', percentualCentesimos: 3333 }, { nome: 'B', documento: '11144477735', percentualCentesimos: 3334 }] });
  const partes = dividirLucroScp(100, s);
  assert.equal(partes.reduce((t, p) => t + p.valorCentavos, 0), 100);
  assert.deepEqual(partes.map((p) => p.valorCentavos), [33, 33, 34]);
  const grande = dividirLucroScp(10_000_001, s);
  assert.equal(grande.reduce((t, p) => t + p.valorCentavos, 0), 10_000_001);
  assert.throws(() => validarCadastroScp({ ...s, participantes: [{ nome: 'A', documento: '52998224725', percentualCentesimos: 5000 }] }), /100,00%/);
  assert.throws(() => validarCadastroScp({ ...s, cnpjScp: s.cnpjOstensivo }), /diferente/);
  assert.equal(avisoDividendosMes('2026-03-10', '52998224725', 5_000_000).irrfSeAplicavelCentavos, 0);
  const a = avisoDividendosMes('2026-03-10', '52998224725', 6_000_000);
  assert.equal(a.irrfSeAplicavelCentavos, 600_000); assert.match(a.aviso!, /a confirmar/);
  assert.equal(avisoDividendosMes('2025-12-10', '52998224725', 9_000_000).irrfSeAplicavelCentavos, 0);
  assert.equal(avisoDividendosMes('2026-03-10', '11222333000181', 9_000_000).irrfSeAplicavelCentavos, 0); // PJ não
});

test('ECF da SCP: CNPJ do ostensivo no campo 04, TIP_ECF 2 e COD_SCP; ostensivo com TIP 1 e registro 0035', () => {
  const base: any = { ano: 2025, cnpj: '11222333000181', nome: 'SCP Obra 1', formaTrib: '5', formaApur: 'T', tipEscPre: 'C', aliqCsll: '1', flags: {}, flagsConfirmados: true,
    cadastro: { naturezaJuridica: '2232', cnae: '4120400', endereco: 'Rua', numero: '1', bairro: 'B', uf: 'GO', codigoMunicipio: '5208707', cep: '74000000', email: 'a@b.com.br' },
    signatarios: [{ nome: 'Resp', documento: '52998224725', qualificacao: '205', email: 'a@b.com.br', fone: '62999999999' }, { nome: 'Cont', documento: '11144477735', qualificacao: '900', crc: 'GO1', email: 'c@b.com.br', fone: '62988888888' }] };
  const scp = gerarArquivoEcf({ ...base, scp: { tipo: 2, cnpjOstensivo: '11444777000161' } });
  assert.ok(scp.ok, scp.erros.join(' '));
  const z = scp.linhas[0].split('|');
  assert.equal(z[4], '11444777000161'); assert.equal(z[14], '2'); assert.equal(z[15], '11222333000181');
  const ost = gerarArquivoEcf({ ...base, cnpj: '11444777000161', scp: { tipo: 1, scps: [{ cnpj: '11222333000181', nome: 'SCP Obra 1' }] } });
  assert.equal(ost.linhas[0].split('|')[14], '1'); assert.equal(ost.linhas[0].split('|')[15], '');
  assert.ok(ost.linhas.includes('|0035|11222333000181|SCP Obra 1|'));
  assert.ok(ost.linhas.includes('|9900|0035|1|'));
  const sem = gerarArquivoEcf(base);
  assert.equal(sem.linhas[0].split('|')[14], '0');
});

test('Murad: ferramentas no kit, competência falada e honestidade do que tem', () => {
  const nomes = kitContabil.ferramentas.map((f) => f.declaracao.name);
  for (const f of FERRAMENTAS_OBRIGACOES_ESPECIAIS) assert.ok(nomes.includes(f.declaracao.name), f.declaracao.name);
  for (const n of ['calcular_carne_leao', 'montar_lcdpr', 'abrir_scp', 'ecd_da_scp', 'regras_obrigacoes_especiais']) assert.ok(nomes.includes(n), n);
  assert.equal(competenciaDoTexto('novembro de 2026'), '2026-11');
  assert.equal(competenciaDoTexto('11/2026'), '2026-11');
  assert.equal(competenciaDoTexto('março', new Date('2026-12-13T12:00:00Z')), '2026-03');
  assert.ok(!FUNCOES_QUE_FALTAM.some((f) => ['lcdpr', 'carne-leao', 'scp'].includes(f.id)));
});
