// Plano de contas e lançamento de exemplo para os testes da gestão avançada (orçamento, moeda estrangeira e consolidação).
import type { ContaPlano, LancamentoContabil } from '../../../src/types';
const c = (codigo: string, descricao: string, tipo: 'sintetica' | 'analitica', natureza: 'D' | 'C' = 'D'): ContaPlano => ({ codigo, descricao, tipo, natureza, nivel: codigo.split('.').length as ContaPlano['nivel'] });
export const PLANO: ContaPlano[] = [
  c('1', 'Ativo', 'sintetica'), c('1.1', 'Ativo Circulante', 'sintetica'), c('1.1.01', 'Caixa', 'analitica'), c('1.1.02', 'Clientes no exterior', 'analitica'), c('1.1.03', 'Empréstimo a Beta', 'analitica'),
  c('1.2', 'Ativo Não Circulante', 'sintetica'), c('1.2.01', 'Investimentos', 'sintetica'), c('1.2.01.01', 'Participação em Beta', 'analitica'),
  c('2', 'Passivo', 'sintetica', 'C'), c('2.1', 'Passivo Circulante', 'sintetica', 'C'), c('2.1.01', 'Fornecedores no exterior', 'analitica', 'C'), c('2.1.02', 'Empréstimo de Alfa', 'analitica', 'C'),
  c('2.3', 'Patrimônio Líquido', 'sintetica', 'C'), c('2.3.01', 'Capital Social', 'analitica', 'C'), c('2.3.02', 'Lucros Acumulados', 'analitica', 'C'),
  c('3', 'Receitas', 'sintetica', 'C'), c('3.1', 'Receita Bruta', 'sintetica', 'C'), c('3.1.01', 'Vendas de mercadorias', 'analitica', 'C'),
  c('3.2', 'Receitas financeiras', 'sintetica', 'C'), c('3.2.01', 'Variação cambial ativa', 'analitica', 'C'), c('3.3', 'Outras receitas', 'sintetica', 'C'), c('3.3.01', 'Resultado de equivalência patrimonial', 'analitica', 'C'),
  c('4', 'Despesas', 'sintetica'), c('4.1', 'Despesas operacionais', 'sintetica'), c('4.1.01', 'Aluguel', 'analitica'), c('4.2', 'Despesas financeiras', 'sintetica'), c('4.2.01', 'Variação cambial passiva', 'analitica'),
];
const nome = (cod: string) => PLANO.find((x) => x.codigo === cod)!.descricao;
let seq = 0;
export const L = (data: string, d: string, cr: string, valor: number, extra: Partial<LancamentoContabil> = {}): LancamentoContabil => ({ id: `L${++seq}`, data, competencia: data.slice(0, 7), contaDebitoCodigo: d, contaDebitoNome: nome(d), contaCreditoCodigo: cr, contaCreditoNome: nome(cr), valor, historico: 'teste', origem: 'Manual', ...extra });
