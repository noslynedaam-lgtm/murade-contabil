// O que o Contábil ainda NÃO tem ou tem só em parte (levantamento de 27/11/2026, conferido no código). A Murad usa esta lista para
// responder com a verdade a "o sistema tem X?": nunca diz "tem sim" para o que está aqui. Quando uma função ficar pronta, tire daqui.
// Nunca escrever o nome do sistema concorrente.
// 13/12/2026: LCDPR, carnê-leão e SCP ficaram prontos (Obrigações & Gestão › Obrigações especiais) e saíram daqui.
// 13/12/2026: orçamento previsto x realizado e moeda estrangeira/variação cambial ficaram prontos (Gestão contábil) e saíram daqui;
// a consolidação de grupo ficou pronta como demonstração gerencial (Gestão contábil › Consolidação do grupo) — falta o Bloco K da ECD.
import type { FuncaoQueFalta } from './agenteAgil';

export const FUNCOES_QUE_FALTAM: FuncaoQueFalta[] = [
  { id: 'bloco-k', tipo: 'nao_tem', nomes: ['bloco k da ecd', 'bloco k'], texto: 'o Bloco K da ECD (o arquivo oficial da consolidação). O balanço e a DRE consolidados do grupo já saem em Gestão contábil › Consolidação do grupo.' },
  { id: 'diops-ibge', tipo: 'nao_tem', nomes: ['diops', 'pesquisa do ibge', 'ibge'], texto: 'o DIOPS da ANS e as pesquisas do IBGE.' },
  { id: 'patrimonio', tipo: 'parcial', nomes: ['reavaliacao', 'impairment', 'benfeitoria', 'depreciacao acelerada', 'inventario fisico', 'plaqueta'], texto: 'o patrimônio tem depreciação linear, baixa e venda com ganho ou perda, mas ainda não tem benfeitoria, reavaliação, depreciação acelerada nem inventário físico por plaqueta.' },
  { id: 'demonstrativo-proprio', tipo: 'parcial', nomes: ['relatorio gerencial proprio', 'montar meu relatorio', 'demonstrativo personalizado', 'balancete dinamico'], texto: 'as demonstrações saem prontas, mas o contador ainda não monta o próprio relatório gerencial.' },
];
