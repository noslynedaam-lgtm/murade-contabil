// Murad (Agente IA do Contábil): orçamento previsto x realizado, moeda estrangeira (PTAX e variação cambial) e consolidação de
// grupo. Ler, calcular e explicar é direto; gravar é por cartão de OK. Mesmas rotas da tela Gestão contábil.
// Nunca aprova lançamento, nunca transmite e nunca consulta o Serpro (a PTAX é a API pública e gratuita do Banco Central).
import { NOME_ASSISTENTE } from '../utils/marca';
import { cnpjDe, erroApi, ok, q, type Ferramenta } from './agenteMotor';
import { FONTE_MOEDA, A_CONFIRMAR_MOEDA, MOEDAS_COMUNS, taxaTexto } from '../utils/moedaEstrangeira';
import { FONTE_CONSOLIDACAO, A_CONFIRMAR_CONSOLIDACAO } from '../utils/consolidacao';
import { FONTE_BLOCO_K, A_CONFIRMAR_BLOCO_K } from '../utils/blocoKEcd';
import { nomeMes, pctTexto } from '../utils/orcamento';

const reais = (c: number) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const TELA = 'Gestão contábil';
const ONDE = {
  orcamento: `${TELA} › Orçamento (previsto x realizado)`,
  moeda: `${TELA} › Moeda estrangeira e variação cambial`,
  consolidacao: `${TELA} › Consolidação do grupo`,
  blocok: `${TELA} › Consolidação do grupo › escolha o grupo › quadro "Bloco K da ECD"`,
};
const ONDE_ECD = 'Livros Fiscais & ECD › empresa controladora › Gerar arquivo ECD › Baixar arquivo ECD';
const MESES: Record<string, string> = { janeiro: '01', fevereiro: '02', marco: '03', abril: '04', maio: '05', junho: '06', julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12' };
/** "novembro", "11", "11/2026", "2026-11" → { ano?, mes } */
export function mesDoTexto(v: unknown): { ano?: number; mes: string } | null {
  const t = String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim(); if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})$/); if (m) return { ano: Number(m[1]), mes: m[2] };
  m = t.match(/^(\d{1,2})\/(\d{4})$/); if (m) return { ano: Number(m[2]), mes: m[1].padStart(2, '0') };
  m = t.match(/^(\d{1,2})$/); if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { mes: m[1].padStart(2, '0') };
  const nome = Object.keys(MESES).find((k) => t.startsWith(k)); if (nome) { const a = t.match(/(\d{4})/)?.[1]; return { ...(a ? { ano: Number(a) } : {}), mes: MESES[nome] }; }
  return null;
}
const dataISO = (v: unknown): string | null => { const s = String(v ?? '').trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

export const REGRAS_GESTAO_AVANCADA = {
  orcamento: `Orçamento previsto x realizado (${ONDE.orcamento}): a ${NOME_ASSISTENTE} monta o orçamento do ano por empresa a partir do REALIZADO dos últimos 12 meses completos (lançamentos aprovados nas contas de resultado), mês a mês, com ajuste em % no geral, por conta ou digitando o valor de uma conta num mês (o que a pessoa digita nunca é recalculado). O robô monta sozinho o orçamento do ano corrente (se a empresa ainda não tem) e, de novembro em diante, o do ano seguinte, e todo mês compara o previsto com o realizado e avisa os desvios relevantes (padrão: a partir de 10% e R$ 1.000,00 — parâmetro do escritório, não é lei). Relatório para o cliente: Imprimir/PDF e WhatsApp. É ferramenta gerencial, não obrigação legal.`,
  moeda: `Moeda estrangeira (${ONDE.moeda}): cada direito (ex.: cliente no exterior) ou obrigação (ex.: fornecedor/empréstimo no exterior) é convertido pela PTAX do Banco Central da data (CPC 02, item 21); se não houver cotação no dia, usa a última publicada antes. No fim de cada mês o saldo em aberto é convertido pela PTAX de fechamento do último dia do mês com cotação (CPC 02, item 23; Receita: taxa de compra e de venda do último dia do mês) e a diferença vira variação cambial ATIVA (receita financeira) ou PASSIVA (despesa financeira); na liquidação também (CPC 02, item 28). Os lançamentos ficam pendentes de aprovação. Regra fiscal: Lei 9.718/1998, art. 9º (é receita/despesa financeira) e MP 2.158-35/2001, art. 30: regra = regime de CAIXA (tributa só na liquidação); opção pelo regime de COMPETÊNCIA vale para o ano todo, feita em janeiro; mudança no ano só se o dólar variar mais de 10% no mês (Decreto 8.451/2015, art. 1º), valendo do mês seguinte. A confirmar: ${A_CONFIRMAR_MOEDA.join(' ')} Fonte: ${FONTE_MOEDA}`,
  blocok: `Bloco K da ECD (${ONDE.blocok}): é a escrituração consolidada do grupo (conglomerado econômico) que vai DENTRO da ECD da empresa consolidadora (a controladora), com o registro 0000 campo 20 (IND_ESC_CONS) = S. Quem entrega: a controladora obrigada às demonstrações consolidadas (Lei 6.404/1976, arts. 249 e 275; CPC 36 (R3)). Registros: K001/K030 (abertura e período), K100 (empresas do grupo: país, código, raiz do CNPJ, participação e consolidação), K110/K115 (eventos societários: aquisição, alienação, fusão, cisão, incorporação, extinção, constituição), K200/K210 (plano de contas consolidado = plano da controladora, e o mapeamento das contas de cada empresa para ele), K300 (saldo de cada conta: aglutinado, eliminado e consolidado — consolidado = aglutinado − eliminado), K310/K315 (de qual empresa é a parcela eliminada e a contrapartida; somam zero) e K990. O sistema monta tudo pela consolidação cadastrada: soma os saldos de 31/12 de todas as empresas pelo mapeamento, elimina os pares intercompanhia, o investimento contra o PL da controlada (com a equivalência e os não controladores) e o lucro não realizado nos estoques, e confere a estrutura pelas regras do manual. Como fazer: 1) em ${ONDE.consolidacao}, escolha o grupo; 2) no quadro "Bloco K da ECD", clique "Mapear automático" (o robô também faz sozinho) e mapeie à mão só as contas que sobrarem; 3) se a participação for menor que 100%, escolha a conta dos não controladores; 4) com "Pronto", vá em ${ONDE_ECD}: o Bloco K entra sozinho no arquivo. O robô do Bloco K faz o mapeamento seguro e confere de 6 em 6 horas. O Rumvex não transmite a ECD (é pelo PGE do Sped). A confirmar: ${A_CONFIRMAR_BLOCO_K.join(' ')} Fonte: ${FONTE_BLOCO_K}`,
  consolidacao: `Consolidação (${ONDE.consolidacao}): soma balanço e DRE das empresas do grupo (CPC 36 (R3), B86(a)), elimina o investimento da controladora contra a parte dela no PL da controlada (B86(b)) e elimina integralmente os saldos e os resultados entre as empresas — as contas intercompanhia que a pessoa informa (a ${NOME_ASSISTENTE} sugere pela descrição das contas) (B86(c)); mostra a participação dos não controladores separada no PL (item 22) e no lucro (B94). Grupo sem investimento entre as empresas (só mesmo dono) sai como demonstração combinada gerencial. Diferença entre os dois lados de um par intercompanhia e entre investimento e PL viram aviso "a conciliar/a conferir". A confirmar: ${A_CONFIRMAR_CONSOLIDACAO.join(' ')} Fonte: ${FONTE_CONSOLIDACAO}`,
};

export const INSTRUCAO_GESTAO_AVANCADA = `
GESTÃO AVANÇADA (${TELA}): ORÇAMENTO, MOEDA ESTRANGEIRA e CONSOLIDAÇÃO.
- "o que é / como funciona / onde fica" orçamento, variação cambial, PTAX ou consolidação: use regras_gestao_avancada, explique com a fonte e diga onde clicar (${ONDE.orcamento}; ${ONDE.moeda}; ${ONDE.consolidacao}).
- Empresa pelo nome ("empresa X"): ache o CNPJ com listar_empresas antes.
- "monta o orçamento de 2027 da empresa X": montar_orcamento (cartão; se já existir, ofereça refazer pelo realizado mantendo o que foi digitado). Ajuste ("põe 5% a mais", "aluguel de março 3 mil"): ajustar_orcamento (cartão). "como está o realizado x orçado?": ver_orcamento (diga receitas, despesas e resultado do mês e do acumulado e os desvios relevantes). "manda o orçamento x realizado para o cliente": enviar_orcamento_whatsapp (o botão do WhatsApp aparece para a pessoa enviar); PDF: diga para clicar em Imprimir / PDF na tela.
- Moeda: "qual a PTAX do dólar de ontem": cotacao_ptax. "lança a exportação de US$ 10 mil": lancar_moeda_estrangeira (cartão; a taxa vem sozinha da PTAX; com a conta de contrapartida já prepara o lançamento para aprovação). Recebeu/pagou: liquidar_moeda_estrangeira (cartão). "faz a variação cambial de novembro": fechar_variacao_cambial (cartão; prepara os lançamentos para aprovação). Situação, pendências e regime: ver_moeda_estrangeira. Regime caixa/competência e contas de variação: configurar_moeda_estrangeira (cartão).
- "explica o Bloco K" / "o que é o Bloco K da ECD": regras_gestao_avancada com assunto blocok (explique o que é, quem entrega, onde clicar e o passo a passo). "gera o Bloco K do grupo X" / "faz o Bloco K de 2026": gerar_bloco_k (monta e confere; se faltar mapeamento, ofereça mapear_bloco_k com automatico=true e depois gere de novo; diga que o bloco entra sozinho na ECD da controladora em ${ONDE_ECD}). Mapear uma conta ("a conta 1.1.05 da Beta vai na 1.1.02"), escolher a conta dos não controladores: mapear_bloco_k (cartão).
- "consolida o grupo X": consolidar_grupo (balanço e DRE consolidados, eliminações e avisos). Criar/alterar grupo: listar_grupos e criar_grupo_empresas (cartão). Contas intercompanhia: sugerir_contas_intercompanhia e confirme com a pessoa antes de gravar.
- Os lançamentos que estas ferramentas preparam ficam PENDENTES DE APROVAÇÃO; aprovar é com a pessoa (tela Aprovar lançamentos). Nunca invente regra: o que está "a confirmar" fica dito assim.`;

export const FERRAMENTAS_GESTAO_AVANCADA: Ferramenta[] = [
  {
    tipo: 'leitura',
    declaracao: { name: 'regras_gestao_avancada', description: 'REGRAS e COMO FUNCIONA o orçamento previsto x realizado, a moeda estrangeira (PTAX do Banco Central, variação cambial ativa/passiva, regime de caixa ou competência) e a consolidação de grupo de empresas (eliminações, não controladores), com a fonte e onde clicar. Só lê.', parameters: { type: 'OBJECT', properties: { assunto: { type: 'STRING', description: 'orcamento, moeda, consolidacao ou blocok (Bloco K da ECD).' } }, required: ['assunto'] } },
    async executar(_ctx, args) {
      const a = String(args.assunto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const k = /bloco ?k|k100|k200|k300|conglomerad|ecd consolid/.test(a) ? 'blocok' : /consolid|grupo/.test(a) ? 'consolidacao' : /moeda|cambi|ptax|dolar|euro/.test(a) ? 'moeda' : 'orcamento';
      return { regra: REGRAS_GESTAO_AVANCADA[k], ondeClicar: ONDE[k] };
    },
  },
  // ------------------------------------------------------------------ orçamento
  {
    tipo: 'leitura',
    declaracao: { name: 'ver_orcamento', description: 'ORÇAMENTO PREVISTO X REALIZADO (orçado x realizado) da empresa: receitas, despesas e resultado do mês e do acumulado do ano, previsto contra realizado, e os desvios relevantes. Use para "como está o realizado x orçado?". Só lê.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, ano: { type: 'NUMBER' }, mes: { type: 'STRING', description: 'Mês (MM ou nome). Padrão: último mês completo.' } }, required: ['cnpj'] } },
    async executar(ctx, args) {
      const cnpj = cnpjDe(args.cnpj); if (!cnpj) return { erro: 'Informe o CNPJ (use listar_empresas para achar pelo nome).' };
      const m = mesDoTexto(args.mes); const ano = Number(args.ano) || m?.ano || 0;
      const r = await ctx.chamarApi('GET', `/api/workspaces/${q(cnpj)}/orcamento?${ano ? `ano=${ano}&` : ''}${m ? `mes=${m.mes}` : ''}`); if (!ok(r)) return erroApi(r);
      const o = r.corpo.orcamento, c = r.corpo.comparacao;
      if (!o) return { semOrcamento: true, ano: r.corpo.ano, anosComOrcamento: r.corpo.anos, instrucao: `Não há orçamento de ${r.corpo.ano} para esta empresa. Ofereça montar pelo realizado (montar_orcamento).`, tela: ONDE.orcamento };
      const t = c.totais;
      return { ano: c.ano, mes: `${nomeMes(c.mes)}/${c.ano}`, situacao: o.situacao, base: `${o.baseDe} a ${o.baseAte}`, receitas: { previstoMes: reais(t.receitas.previstoMes), realizadoMes: reais(t.receitas.realizadoMes), previstoAcum: reais(t.receitas.previstoAcum), realizadoAcum: reais(t.receitas.realizadoAcum) }, despesas: { previstoMes: reais(t.despesas.previstoMes), realizadoMes: reais(t.despesas.realizadoMes), previstoAcum: reais(t.despesas.previstoAcum), realizadoAcum: reais(t.despesas.realizadoAcum) }, resultado: { previstoMes: reais(t.resultado.previstoMes), realizadoMes: reais(t.resultado.realizadoMes), previstoAcum: reais(t.resultado.previstoAcum), realizadoAcum: reais(t.resultado.realizadoAcum) }, desviosRelevantes: c.relevantes.slice(0, 8).map((x: any) => `${x.descricao} (${x.grupo}): acumulado ${reais(x.realizadoAcum)} x ${reais(x.previstoAcum)} previstos (${pctTexto(x.desvioAcumBp)}); no mês ${reais(x.realizadoMes)} x ${reais(x.previstoMes)}`), tela: ONDE.orcamento };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'montar_orcamento', description: 'MONTA o ORÇAMENTO do ano da empresa a partir do realizado dos últimos 12 meses (lançamentos aprovados), mês a mês, com ajuste geral em % opcional. "refazer" refaz pelo realizado mantendo o que a pessoa digitou. Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, ano: { type: 'NUMBER', description: 'Ano do orçamento (ex.: 2027).' }, ajustePct: { type: 'STRING', description: 'Ajuste geral em % (ex.: 5 ou -3).' }, refazer: { type: 'BOOLEAN' } }, required: ['cnpj', 'ano'] } },
    async preparar(_ctx, args) {
      const cnpj = cnpjDe(args.cnpj); const ano = Number(args.ano);
      if (!cnpj || !Number.isInteger(ano) || ano < 2000 || ano > 2100) return { erro: 'Informe o CNPJ e o ano do orçamento.' };
      const params = { ano, ...(args.ajustePct !== undefined && args.ajustePct !== '' ? { ajusteGeralPct: String(args.ajustePct) } : {}), refazer: args.refazer === true };
      return { cnpj, params: { ...params, cnpj }, titulo: `${params.refazer ? 'Refazer' : 'Montar'} o orçamento de ${ano}`, descricao: ['Pelo realizado dos últimos 12 meses completos (lançamentos aprovados), mês a mês.', params.ajusteGeralPct ? `Ajuste geral: ${params.ajusteGeralPct}%` : 'Sem ajuste (você pode ajustar depois por conta e por mês).', ...(params.refazer ? ['O que você digitou à mão continua como está.'] : [])], resumo: `Orçamento ${ano} ${cnpj}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj || ''))}/orcamento/montar`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Orçamento montado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'ajustar_orcamento', description: 'AJUSTA o ORÇAMENTO: ajuste geral em %, ajuste de uma conta em %, valor de uma conta em um ou mais meses (fica marcado como digitado), limite de desvio relevante, ou aprovar o orçamento. Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, ano: { type: 'NUMBER' }, ajusteGeralPct: { type: 'STRING' }, conta: { type: 'STRING', description: 'Código da conta de resultado.' }, ajusteContaPct: { type: 'STRING' }, meses: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Meses (MM ou nomes).' }, valor: { type: 'STRING', description: 'Valor em reais (ex.: 3.000,00).' }, limiteDesvioPct: { type: 'STRING' }, aprovar: { type: 'BOOLEAN' } }, required: ['cnpj', 'ano'] } },
    async preparar(_ctx, args) {
      const cnpj = cnpjDe(args.cnpj); const ano = Number(args.ano); if (!cnpj || !ano) return { erro: 'Informe o CNPJ e o ano.' };
      const meses = Array.isArray(args.meses) ? args.meses.map((m: unknown) => mesDoTexto(m)?.mes).filter(Boolean) : undefined;
      if (args.valor !== undefined && (!args.conta || !meses?.length)) return { erro: 'Para mudar um valor, diga a conta e o(s) mês(es).' };
      const params: Record<string, unknown> = { ano };
      for (const k of ['ajusteGeralPct', 'conta', 'ajusteContaPct', 'valor', 'limiteDesvioPct'] as const) if (args[k] !== undefined && args[k] !== '') params[k] = String(args[k]);
      if (meses?.length) params.meses = meses; if (args.aprovar === true) params.aprovar = true;
      const d = [params.ajusteGeralPct ? `Ajuste geral ${params.ajusteGeralPct}%` : '', params.conta ? `Conta ${params.conta}${params.ajusteContaPct ? `: ajuste ${params.ajusteContaPct}%` : ''}${params.valor ? `: R$ ${params.valor} em ${(meses || []).map(nomeMes).join(', ')}` : ''}` : '', params.limiteDesvioPct ? `Desvio relevante a partir de ${params.limiteDesvioPct}%` : '', params.aprovar ? 'Aprovar o orçamento' : ''].filter(Boolean);
      if (!d.length) return { erro: 'Diga o que ajustar.' };
      return { cnpj, params: { ...params, cnpj }, titulo: `Ajustar o orçamento de ${ano}`, descricao: d, resumo: `Ajuste orçamento ${ano} ${cnpj}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj || ''))}/orcamento/ajustar`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Ajustado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'mensagem',
    declaracao: { name: 'enviar_orcamento_whatsapp', description: 'Prepara a mensagem de WhatsApp para o CLIENTE com o resumo do ORÇAMENTO X REALIZADO do mês (receitas, despesas, resultado e pontos de atenção). A pessoa clica e envia.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, ano: { type: 'NUMBER' }, mes: { type: 'STRING' } }, required: ['cnpj', 'ano', 'mes'] } },
    async executar(ctx, args) {
      const cnpj = cnpjDe(args.cnpj); const m = mesDoTexto(args.mes); const ano = Number(args.ano) || m?.ano;
      if (!cnpj || !m || !ano) return { erro: 'Informe o CNPJ, o ano e o mês.' };
      const r = await ctx.chamarApi('GET', `/api/workspaces/${q(cnpj)}/orcamento/relatorio?ano=${ano}&mes=${m.mes}`); if (!ok(r)) return erroApi(r);
      const numero = (String(r.corpo.whatsapp).match(/wa\.me\/(\d+)/) || [])[1] || null;
      return { mensagem: { empresa: cnpj, numero, texto: String(r.corpo.texto), link: String(r.corpo.whatsapp) } };
    },
  },
  // ------------------------------------------------------------------ moeda estrangeira
  {
    tipo: 'leitura',
    declaracao: { name: 'cotacao_ptax', description: 'COTAÇÃO PTAX oficial do Banco Central (compra e venda) de uma moeda estrangeira (dólar USD, euro EUR...) numa data; sem cotação no dia, a última publicada antes. API pública e gratuita do BCB. Só lê.', parameters: { type: 'OBJECT', properties: { moeda: { type: 'STRING', description: 'USD, EUR, GBP...' }, data: { type: 'STRING', description: 'AAAA-MM-DD ou DD/MM/AAAA. Padrão: hoje.' } } } },
    async executar(ctx, args) {
      const moeda = String(args.moeda || 'USD').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); const data = dataISO(args.data);
      const r = await ctx.chamarApi('GET', `/api/contabil/ptax?moeda=${q(moeda)}${data ? `&data=${data}` : ''}`); if (!ok(r)) return erroApi(r);
      return { moeda: `${moeda} (${MOEDAS_COMUNS[moeda] || moeda})`, data: String(r.corpo.cotacao.data).split('-').reverse().join('/'), compra: r.corpo.compra, venda: r.corpo.venda, observacao: r.corpo.observacao || '', fonte: 'PTAX — Banco Central do Brasil (boletim de fechamento)' };
    },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'ver_moeda_estrangeira', description: 'MOEDA ESTRANGEIRA da empresa: operações em dólar/euro (direitos e obrigações), saldo em moeda e em reais, variação cambial ativa/passiva por mês, regime fiscal (caixa ou competência), contas de variação e pendências (operação sem taxa, PTAX faltando). Só lê.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' } }, required: ['cnpj'] } },
    async executar(ctx, args) {
      const cnpj = cnpjDe(args.cnpj); if (!cnpj) return { erro: 'Informe o CNPJ.' };
      const r = await ctx.chamarApi('GET', `/api/workspaces/${q(cnpj)}/moeda`); if (!ok(r)) return erroApi(r);
      return { regimeFiscal: r.corpo.config.regimeFiscal, contaVariacaoAtiva: r.corpo.config.contaVariacaoAtiva || 'não escolhida', contaVariacaoPassiva: r.corpo.config.contaVariacaoPassiva || 'não escolhida', operacoes: (r.corpo.operacoes || []).slice(0, 20).map((o: any) => ({ id: o.id, tipo: o.tipo, descricao: o.descricao, moeda: o.moeda, valor: (o.valorMoeda / 100).toFixed(2), data: o.data, taxa: taxaTexto(o.taxa4), saldoMoeda: (o.saldoMoeda / 100).toFixed(2), saldoReais: o.saldoReais === null ? '—' : reais(o.saldoReais), pendencias: o.pendencias, ultimosMeses: (o.meses || []).slice(-3).map((m: any) => `${m.competencia}: variação ${reais(m.contabil)} (fiscal: ativa ${reais(m.fiscal.ativa)}, passiva ${reais(m.fiscal.passiva)})`) })), avisos: (r.corpo.avisos || []).map((a: any) => a.texto).slice(0, 10), aConfirmar: r.corpo.aConfirmar, tela: ONDE.moeda };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'lancar_moeda_estrangeira', description: 'LANÇA uma operação em MOEDA ESTRANGEIRA (direito: venda/exportação, cliente no exterior; obrigação: compra/importação, fornecedor ou empréstimo no exterior), convertida pela PTAX do Banco Central da data (ou taxa informada). Com a conta de contrapartida, prepara o lançamento inicial para aprovação. Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, tipo: { type: 'STRING', description: 'direito ou obrigacao' }, moeda: { type: 'STRING' }, descricao: { type: 'STRING' }, valor: { type: 'STRING', description: 'Valor na moeda estrangeira (ex.: 10.000,00).' }, data: { type: 'STRING' }, contaPatrimonial: { type: 'STRING', description: 'Conta do direito ou da obrigação.' }, contaContrapartida: { type: 'STRING', description: 'Opcional: receita, estoque, despesa ou banco.' }, taxa: { type: 'STRING', description: 'Opcional: taxa (ex.: 5,4321). Vazio = PTAX.' } }, required: ['cnpj', 'tipo', 'moeda', 'descricao', 'valor', 'data', 'contaPatrimonial'] } },
    async preparar(_ctx, args) {
      const cnpj = cnpjDe(args.cnpj); const data = dataISO(args.data); const moeda = String(args.moeda || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
      if (!cnpj || !data || moeda.length !== 3) return { erro: 'Informe o CNPJ, a moeda (USD, EUR...) e a data.' };
      const params = { tipo: args.tipo === 'obrigacao' ? 'obrigacao' : 'direito', moeda, descricao: String(args.descricao || '').trim(), valorMoeda: String(args.valor || ''), data, contaPatrimonial: String(args.contaPatrimonial || '').trim(), ...(args.contaContrapartida ? { contaContrapartida: String(args.contaContrapartida).trim() } : {}), ...(args.taxa ? { taxa: String(args.taxa) } : {}) };
      return { cnpj, params: { ...params, cnpj }, titulo: `Lançar ${params.tipo === 'direito' ? 'direito' : 'obrigação'} em ${moeda}`, descricao: [`${params.descricao}: ${params.valorMoeda} ${moeda} em ${data.split('-').reverse().join('/')}`, params.taxa ? `Taxa informada ${params.taxa}` : 'Taxa: PTAX do Banco Central da data', `Conta ${params.contaPatrimonial}${params.contaContrapartida ? ` x ${params.contaContrapartida} (lançamento inicial para aprovação)` : ''}`], resumo: `Moeda estrangeira ${cnpj} ${data}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj || ''))}/moeda/operacoes`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Gravado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'liquidar_moeda_estrangeira', description: 'REGISTRA o recebimento/pagamento (liquidação, total ou parcial) de uma operação em moeda estrangeira, pela PTAX do dia (ou taxa informada). A variação cambial da liquidação sai no fechamento do mês para aprovação. Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, operacaoId: { type: 'STRING', description: 'id da operação (ver_moeda_estrangeira).' }, data: { type: 'STRING' }, valor: { type: 'STRING', description: 'Valor na moeda estrangeira.' }, taxa: { type: 'STRING' } }, required: ['cnpj', 'operacaoId', 'data', 'valor'] } },
    async preparar(_ctx, args) {
      const cnpj = cnpjDe(args.cnpj); const data = dataISO(args.data); if (!cnpj || !data || !args.operacaoId) return { erro: 'Informe o CNPJ, a operação e a data.' };
      const params = { operacaoId: String(args.operacaoId), data, valorMoeda: String(args.valor || ''), ...(args.taxa ? { taxa: String(args.taxa) } : {}) };
      return { cnpj, params: { ...params, cnpj }, titulo: 'Registrar liquidação em moeda estrangeira', descricao: [`Operação ${params.operacaoId}`, `${params.valorMoeda} em ${data.split('-').reverse().join('/')}${params.taxa ? ` x ${params.taxa}` : ' pela PTAX do dia'}`], resumo: `Liquidação ${cnpj} ${data}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj || ''))}/moeda/operacoes/${q(String(params.operacaoId))}/liquidacao`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Registrado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'fechar_variacao_cambial', description: 'FAZ A VARIAÇÃO CAMBIAL do mês (fechamento): converte os saldos em moeda estrangeira pela PTAX de fechamento e prepara os lançamentos de variação cambial ativa/passiva (e das liquidações) PENDENTES DE APROVAÇÃO. Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, competencia: { type: 'STRING', description: 'Mês (AAAA-MM ou nome). Padrão: último mês completo.' } }, required: ['cnpj'] } },
    async preparar(_ctx, args) {
      const cnpj = cnpjDe(args.cnpj); if (!cnpj) return { erro: 'Informe o CNPJ.' };
      const m = mesDoTexto(args.competencia); const ano = m?.ano || new Date(Date.now() - 3 * 3600_000).getUTCFullYear();
      const params = m ? { competencia: `${ano}-${m.mes}` } : {};
      return { cnpj, params: { ...params, cnpj }, titulo: 'Fazer a variação cambial', descricao: [m ? `Até ${m.mes}/${ano}` : 'Até o último mês completo', 'Os lançamentos ficam pendentes de aprovação.'], resumo: `Variação cambial ${cnpj}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj || ''))}/moeda/fechamento`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Feito.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'configurar_moeda_estrangeira', description: 'CONFIGURA a moeda estrangeira da empresa: regime fiscal da variação cambial (caixa ou competência — MP 2.158-35/2001, art. 30) e as contas de variação cambial ativa (receita financeira) e passiva (despesa financeira). Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, regimeFiscal: { type: 'STRING', description: 'caixa ou competencia' }, contaVariacaoAtiva: { type: 'STRING' }, contaVariacaoPassiva: { type: 'STRING' } }, required: ['cnpj'] } },
    async preparar(_ctx, args) {
      const cnpj = cnpjDe(args.cnpj); if (!cnpj) return { erro: 'Informe o CNPJ.' };
      const params: Record<string, string> = {};
      if (args.regimeFiscal === 'caixa' || args.regimeFiscal === 'competencia') params.regimeFiscal = args.regimeFiscal;
      for (const k of ['contaVariacaoAtiva', 'contaVariacaoPassiva'] as const) if (args[k]) params[k] = String(args[k]);
      if (!Object.keys(params).length) return { erro: 'Diga o regime (caixa ou competência) ou as contas.' };
      return { cnpj, params: { ...params, cnpj }, titulo: 'Configurar moeda estrangeira', descricao: [params.regimeFiscal ? `Regime da variação cambial: ${params.regimeFiscal === 'caixa' ? 'CAIXA (na liquidação)' : 'COMPETÊNCIA (todo mês) — a opção vale o ano todo e é feita em janeiro'}` : '', params.contaVariacaoAtiva ? `Variação ativa: conta ${params.contaVariacaoAtiva}` : '', params.contaVariacaoPassiva ? `Variação passiva: conta ${params.contaVariacaoPassiva}` : ''].filter(Boolean), resumo: `Config moeda ${cnpj}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj || ''))}/moeda/config`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Gravado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  // ------------------------------------------------------------------ consolidação
  {
    tipo: 'leitura',
    declaracao: { name: 'listar_grupos', description: 'GRUPOS DE EMPRESAS do escritório para a CONSOLIDAÇÃO: nome, controladora, empresas, participações e contas intercompanhia, e os avisos do robô. Só lê.', parameters: { type: 'OBJECT', properties: {} } },
    async executar(ctx) {
      const r = await ctx.chamarApi('GET', '/api/contabil/grupos'); if (!ok(r)) return erroApi(r);
      return { grupos: (r.corpo.grupos || []).map((g: any) => ({ id: g.id, nome: g.nome, controladora: g.controladora, empresas: g.membros.map((m: any) => `${m.cnpj}${m.contaInvestimento ? ` (${(Number(m.participacaoBp ?? 10000) / 100).toFixed(2)}%)` : ''}`), paresIntercompanhia: g.intercompanhia.length })), avisos: (r.corpo.avisos || []).map((a: any) => a.texto).slice(0, 10), tela: ONDE.consolidacao };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'criar_grupo_empresas', description: 'CRIA (ou altera) um GRUPO DE EMPRESAS do escritório para CONSOLIDAR: nome, controladora, empresas (com participação e conta de investimento, se a controladora tem investimento nelas) e pares de contas intercompanhia (saldo ou resultado). Vira cartão.', parameters: { type: 'OBJECT', properties: { id: { type: 'STRING', description: 'Só para alterar.' }, nome: { type: 'STRING' }, controladora: { type: 'STRING', description: 'CNPJ.' }, membros: { type: 'ARRAY', items: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' }, participacao: { type: 'STRING', description: '% (ex.: 80)' }, contaInvestimento: { type: 'STRING' }, contaEquivalencia: { type: 'STRING' } } } }, intercompanhia: { type: 'ARRAY', items: { type: 'OBJECT', properties: { descricao: { type: 'STRING' }, tipo: { type: 'STRING', description: 'saldo ou resultado' }, cnpjA: { type: 'STRING' }, contaA: { type: 'STRING' }, cnpjB: { type: 'STRING' }, contaB: { type: 'STRING' } } } } }, required: ['nome', 'controladora', 'membros'] } },
    async preparar(_ctx, args) {
      const controladora = cnpjDe(args.controladora); if (!controladora || !args.nome) return { erro: 'Informe o nome do grupo e o CNPJ da controladora (ou da empresa principal).' };
      const membros = (Array.isArray(args.membros) ? args.membros : []).map((m: any) => ({ cnpj: cnpjDe(m?.cnpj) || '', ...(m?.contaInvestimento ? { contaInvestimento: String(m.contaInvestimento), participacao: String(m?.participacao || '100') } : {}), ...(m?.contaEquivalencia ? { contaEquivalencia: String(m.contaEquivalencia) } : {}) }));
      if (membros.some((m: any) => !m.cnpj)) return { erro: 'Algum CNPJ das empresas está inválido.' };
      const intercompanhia = (Array.isArray(args.intercompanhia) ? args.intercompanhia : []).map((p: any, i: number) => ({ id: `IC-${i + 1}`, descricao: String(p?.descricao || ''), tipo: p?.tipo === 'resultado' ? 'resultado' : 'saldo', a: { cnpj: cnpjDe(p?.cnpjA) || '', conta: String(p?.contaA || '') }, b: { cnpj: cnpjDe(p?.cnpjB) || '', conta: String(p?.contaB || '') } }));
      const params = { ...(args.id ? { id: String(args.id) } : {}), nome: String(args.nome), controladora, membros, intercompanhia };
      return { cnpj: controladora, params, titulo: `${args.id ? 'Alterar' : 'Criar'} o grupo ${params.nome}`, descricao: [`Controladora/principal: ${controladora}`, ...membros.map((m: any) => `${m.cnpj}${m.contaInvestimento ? ` — ${m.participacao}% (investimento na conta ${m.contaInvestimento})` : ' — somada (sem investimento)'}`), ...intercompanhia.map((p: any) => `Intercompanhia (${p.tipo}): ${p.descricao} — ${p.a.cnpj} ${p.a.conta} x ${p.b.cnpj} ${p.b.conta}`)], resumo: `Grupo ${params.nome}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', '/api/contabil/grupos', params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Grupo gravado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'sugerir_contas_intercompanhia', description: 'SUGERE as contas INTERCOMPANHIA de um grupo (contas de uma empresa cuja descrição cita outra empresa do grupo), para a pessoa confirmar os pares. Só lê.', parameters: { type: 'OBJECT', properties: { grupo: { type: 'STRING', description: 'id ou nome do grupo.' } }, required: ['grupo'] } },
    async executar(ctx, args) {
      const l = await ctx.chamarApi('GET', '/api/contabil/grupos'); if (!ok(l)) return erroApi(l);
      const busca = String(args.grupo || '').toLowerCase(); const g = (l.corpo.grupos || []).find((x: any) => x.id === args.grupo || String(x.nome).toLowerCase().includes(busca));
      if (!g) return { erro: 'Grupo não encontrado. Use listar_grupos.' };
      const r = await ctx.chamarApi('GET', `/api/contabil/grupos/${q(g.id)}/sugestoes`); if (!ok(r)) return erroApi(r);
      return { grupo: g.nome, sugestoes: (r.corpo.sugestoes || []).slice(0, 30).map((s: any) => `${s.cnpj} conta ${s.conta} "${s.descricao}" cita ${s.outraNome} (${s.outraCnpj})`), instrucao: 'Mostre as sugestões e pergunte quais pares confirmar (conta da empresa A x conta da empresa B); depois grave com criar_grupo_empresas.' };
    },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'consolidar_grupo', description: 'CONSOLIDA o GRUPO de empresas: balanço e DRE consolidados (ou combinados) com eliminação dos saldos e resultados entre as empresas e do investimento x PL, participação dos não controladores e avisos de divergência. Use para "consolida o grupo X". Só lê.', parameters: { type: 'OBJECT', properties: { grupo: { type: 'STRING', description: 'id ou nome do grupo.' }, ate: { type: 'STRING', description: 'Competência do balanço (AAAA-MM ou mês). Padrão: último mês completo.' } }, required: ['grupo'] } },
    async executar(ctx, args) {
      const l = await ctx.chamarApi('GET', '/api/contabil/grupos'); if (!ok(l)) return erroApi(l);
      const busca = String(args.grupo || '').toLowerCase(); const g = (l.corpo.grupos || []).find((x: any) => x.id === args.grupo || String(x.nome).toLowerCase().includes(busca));
      if (!g) return { erro: 'Grupo não encontrado. Use listar_grupos ou crie o grupo (criar_grupo_empresas).' };
      const m = mesDoTexto(args.ate); const ate = m ? `${m.ano || new Date(Date.now() - 3 * 3600_000).getUTCFullYear()}-${m.mes}` : '';
      const r = await ctx.chamarApi('GET', `/api/contabil/grupos/${q(g.id)}/consolidar${ate ? `?ate=${ate}` : ''}`); if (!ok(r)) return erroApi(r);
      const c = r.corpo.consolidado; const b = c.balanco, d = c.dre;
      return { grupo: g.nome, tipo: c.tipo, competencia: c.competencia, empresas: c.colunas.map((x: any) => x.nome), balanco: { ativoTotal: reais(b.ativoTotal), passivoCirculante: reais(b.passivoCirculante), passivoNaoCirculante: reais(b.passivoNaoCirculante), plControladores: reais(b.plControladores), naoControladores: reais(b.naoControladores), diferencaInvestimentoAConferir: reais(b.diferencaInvestimento) }, dre: { receitaLiquida: reais(d.receitaLiquida), lucroBruto: reais(d.lucroBruto), lucroLiquido: reais(d.lucroLiquido), atribuidoControladores: reais(d.atribuidoControladores), atribuidoNaoControladores: reais(d.atribuidoNaoControladores) }, eliminacoes: c.eliminacoes.map((e: any) => `${e.descricao}: ${reais(e.valorCentavos)}${e.divergenciaCentavos ? ` (diferença a conciliar ${reais(e.divergenciaCentavos)})` : ''}`), avisos: c.avisos, relatorio: `Para imprimir/PDF: ${ONDE.consolidacao} › Consolidar › Imprimir / PDF.`, fonte: c.fonte };
    },
  },
  // ------------------------------------------------------------------ Bloco K da ECD
  {
    tipo: 'leitura',
    declaracao: { name: 'gerar_bloco_k', description: 'GERA e CONFERE o BLOCO K da ECD (escrituração consolidada do grupo/conglomerado) do ano: empresas (K100), plano consolidado e mapeamento (K200/K210), saldos aglutinado/eliminado/consolidado (K300) e eliminações (K310/K315). Diz o que falta (conta sem mapeamento, eliminação que não fecha). Use para "gera o Bloco K do grupo X". Só lê.', parameters: { type: 'OBJECT', properties: { grupo: { type: 'STRING', description: 'id ou nome do grupo.' }, ano: { type: 'NUMBER', description: 'Ano-calendário da ECD. Padrão: ano anterior.' } }, required: ['grupo'] } },
    async executar(ctx, args) {
      const l = await ctx.chamarApi('GET', '/api/contabil/grupos'); if (!ok(l)) return erroApi(l);
      const busca = String(args.grupo || '').toLowerCase(); const g = (l.corpo.grupos || []).find((x: any) => x.id === args.grupo || String(x.nome).toLowerCase().includes(busca));
      if (!g) return { erro: 'Grupo não encontrado. Use listar_grupos ou crie o grupo (criar_grupo_empresas).' };
      const ano = Number(args.ano) || 0;
      const r = await ctx.chamarApi('GET', `/api/contabil/grupos/${q(g.id)}/bloco-k${ano ? `?ano=${ano}` : ''}`); if (!ok(r)) return erroApi(r);
      const x = r.corpo.resultado;
      return {
        grupo: g.nome, ano: r.corpo.ano, pronto: x.ok, linhas: x.resumo.linhas, empresas: x.empresas.map((e: any) => `${e.empCod} ${e.nome} (${(e.perPartBp / 100).toFixed(2)}%)`),
        pendencias: x.erros.slice(0, 10), avisos: x.avisos.slice(0, 10),
        contasSemMapeamento: x.semMapeamento.slice(0, 15).map((c: any) => `${c.nome} conta ${c.conta} "${c.descricao}" (${reais(Math.abs(c.saldo))})${c.sugestao ? ` → sugestão ${c.sugestao.conta} (${c.sugestao.motivo})` : ' → sem sugestão'}`),
        eliminacoes: x.eliminacoes.map((e: any) => e.descricao), totalEliminado: reais(x.resumo.totalEliminado),
        ...(r.corpo.grupo.consolidado ? {} : { observacao: 'Este grupo não tem investimento da controladora nas outras empresas (soma de empresas do mesmo dono): o Bloco K é da controladora obrigada às demonstrações consolidadas (Lei 6.404/1976, arts. 249 e 275).' }),
        instrucao: x.ok ? `Pronto. Diga que o Bloco K entra sozinho na ECD da controladora em ${ONDE_ECD} (o 0000 sai com IND_ESC_CONS = S) e que dá para baixar só o Bloco K para conferir em ${ONDE.blocok} › Baixar só o Bloco K.` : (x.semMapeamento.some((c: any) => c.sugestao) ? 'Ofereça mapear_bloco_k com automatico=true (aplica só as sugestões seguras) e gere de novo; as que ficarem sem sugestão a pessoa escolhe, ou diga qual conta e use mapear_bloco_k com cnpj, conta e destino.' : 'Diga as pendências e onde resolver.'),
        tela: ONDE.blocok, fonte: r.corpo.fonte,
      };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'mapear_bloco_k', description: 'MAPEIA as contas das empresas do grupo para o PLANO CONSOLIDADO do Bloco K (plano da controladora): automático (só as sugestões seguras, sem trocar o que existe) ou uma conta à mão; também escolhe a conta do PL consolidado para os não controladores. Vira cartão.', parameters: { type: 'OBJECT', properties: { grupo: { type: 'STRING' }, automatico: { type: 'BOOLEAN' }, cnpj: { type: 'STRING', description: 'Empresa da conta (para mapear uma conta).' }, conta: { type: 'STRING', description: 'Conta da empresa.' }, destino: { type: 'STRING', description: 'Conta do plano consolidado (vazio tira o mapeamento).' }, contaNaoControladores: { type: 'STRING' } }, required: ['grupo'] } },
    async preparar(ctx, args) {
      const l = await ctx.chamarApi('GET', '/api/contabil/grupos'); if (!ok(l)) return erroApi(l);
      const busca = String(args.grupo || '').toLowerCase(); const g = (l.corpo.grupos || []).find((x: any) => x.id === args.grupo || String(x.nome).toLowerCase().includes(busca));
      if (!g) return { erro: 'Grupo não encontrado. Use listar_grupos.' };
      const cnpj = args.cnpj ? cnpjDe(args.cnpj) : '';
      if (args.cnpj && !cnpj) return { erro: 'CNPJ da empresa inválido (use listar_empresas).' };
      const params: Record<string, unknown> = { id: g.id, ...(args.automatico === true ? { automatico: true } : {}), ...(cnpj && args.conta ? { cnpj, conta: String(args.conta), destino: String(args.destino ?? '') } : {}), ...(args.contaNaoControladores !== undefined ? { contaNaoControladores: String(args.contaNaoControladores) } : {}) };
      if (Object.keys(params).length === 1) return { erro: 'Diga o que fazer: automatico, uma conta (cnpj, conta e destino) ou a conta dos não controladores.' };
      return { cnpj: g.controladora, params, titulo: `Bloco K do grupo ${g.nome}`, descricao: [params.automatico ? 'Mapear automático: só as contas sem mapeamento que têm correspondente certo no plano da controladora (o que já está mapeado não muda).' : '', params.conta ? `Conta ${params.conta} da empresa ${cnpj} → ${params.destino || '(tirar o mapeamento)'} no plano consolidado.` : '', params.contaNaoControladores !== undefined ? `Não controladores na conta ${params.contaNaoControladores || '(nenhuma)'}.` : ''].filter(Boolean), resumo: `Bloco K ${g.nome}` };
    },
    async executar(ctx, params) { const { id, ...corpo } = params as any; const r = await ctx.chamarApi('POST', `/api/contabil/grupos/${q(String(id || ''))}/bloco-k/mapear`, corpo); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Gravado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
];
