// Murad (Agente IA do Contábil): Carnê-leão, LCDPR e SCP. Ler, calcular e explicar é direto; gravar é por cartão de OK.
// Mesmas rotas da tela Obrigações & Gestão › Obrigações especiais. Nunca transmite, nunca paga e nunca consulta o Serpro.
import { erroApi, ok, q, type Ferramenta } from './agenteMotor';
import { textoParaCentavos } from '../utils/escrituracaoAvancada';
import { FONTE_CARNE_LEAO, A_CONFIRMAR_CARNE_LEAO, ROTULO_DESPESA, ROTULO_RENDIMENTO } from '../utils/carneLeao';
import { FONTE_LCDPR, TIPOS_LANC } from '../utils/lcdpr';
import { FONTE_SCP } from '../utils/scp';

const cpfDe = (v: unknown): string | null => { const d = String(v ?? '').replace(/\D/g, ''); return d.length === 11 ? d : null; };
const cnpjDe = (v: unknown): string | null => { const d = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^[A-Z0-9]{12}\d{2}$/.test(d) ? d : null; };
const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (d: string) => String(d || '').split('-').reverse().join('/');
const TELA = 'Obrigações & Gestão › Obrigações especiais';
const MESES: Record<string, string> = { janeiro: '01', fevereiro: '02', marco: '03', março: '03', abril: '04', maio: '05', junho: '06', julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12' };
/** "novembro", "11/2026", "2026-11" → AAAA-MM (ano atual quando só vem o mês). */
export function competenciaDoTexto(v: unknown, hoje = new Date()): string | null {
  const t = String(v ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  let m = t.match(/^(\d{4})-(\d{2})$/); if (m) return `${m[1]}-${m[2]}`;
  m = t.match(/^(\d{1,2})\/(\d{4})$/); if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  const nome = Object.keys(MESES).find((k) => t.startsWith(k.normalize('NFD').replace(/[̀-ͯ]/g, '')));
  if (nome) { const ano = t.match(/(\d{4})/)?.[1] || String(new Date(hoje.getTime() - 3 * 3600_000).getUTCFullYear()); return `${ano}-${MESES[nome]}`; }
  return null;
}

export const REGRAS_OBRIGACOES_ESPECIAIS = {
  lcdpr: `LCDPR (Livro Caixa Digital do Produtor Rural): é obrigado o produtor rural PESSOA FÍSICA com receita bruta total da atividade rural no ano acima de R$ 4.800.000,00 (IN SRF 83/2001, art. 23-A, redação da IN RFB 1.903/2019); abaixo disso pode entregar voluntariamente. Entrega anual até o prazo final da DIRPF do mesmo ano-calendário, pelo e-CAC (Obrigação Acessória), com certificado digital. Leiaute 1.3 (ADE COPES 1/2020). O livro é por regime de caixa: saldo inicial zero no ano e saldo final = receitas − despesas. Fonte: ${FONTE_LCDPR}`,
  carneLeao: `Carnê-leão: paga quem recebe de pessoa física ou do exterior rendimento não tributado na fonte (aluguel de PF, trabalho autônomo/profissional liberal para PF, pensão, exterior) — RIR/2018, art. 118. Base = rendimentos − livro-caixa (só trabalho não assalariado, até a receita do mês, sobra vai até dezembro) − previdência oficial − dependentes (R$ 189,59 cada em 2026) − pensão paga (art. 121). Tabela mensal 2026 com a redução da Lei 15.270/2025. DARF código 0190, vence no último dia útil do mês seguinte ao recebimento (art. 123); abaixo de R$ 10,00 não se paga e soma no mês seguinte (Lei 9.430/1996, art. 68). A confirmar: ${A_CONFIRMAR_CARNE_LEAO.join(' ')} Fonte: ${FONTE_CARNE_LEAO}`,
  scp: `SCP (Sociedade em Conta de Participação): equiparada a pessoa jurídica e apurada pelas normas das PJ em geral, separada do sócio ostensivo (RIR/2018, arts. 160 e 161); tem CNPJ próprio (IN RFB 2.119/2022, art. 4º); quando obrigada, entrega ECD em livro próprio (IN RFB 2.003/2021, art. 3º, § 5º, I) e ECF própria, transmitidas com o CNPJ do sócio ostensivo e o CNPJ da SCP no COD_SCP (TIP_ECD/TIP_ECF = 2); o sócio ostensivo usa TIP = 1 e lista as SCP no registro 0035. Fonte: ${FONTE_SCP}`,
};

export const INSTRUCAO_OBRIGACOES_ESPECIAIS = `
OBRIGAÇÕES ESPECIAIS (${TELA}): LCDPR, carnê-leão (clientes PESSOA FÍSICA do escritório, por CPF) e SCP.
- "explica quem precisa entregar o LCDPR", "o que é carnê-leão", "como funciona a SCP": use regras_obrigacoes_especiais e explique com a fonte, e diga onde clicar (${TELA} › LCDPR / Carnê-leão / SCP).
- Cliente PF: listar_clientes_pf; cadastrar_cliente_pf (cartão). Se pedirem para um nome sem CPF, procure em listar_clientes_pf; se não achar, peça o CPF.
- "calcula o carnê-leão de novembro do cliente X": calcular_carne_leao (cpf + competência). Diga base, imposto, redução, DARF 0190 e vencimento; o código de barras sai grátis no Sicalc Web ou no Carnê-Leão Web (o sistema não emite DARF pelo Serpro). Lançar recebimento/pagamento: lancar_carne_leao (cartão). Pagou: registrar_pagamento_carne_leao (cartão).
- "monta o LCDPR do produtor X": montar_lcdpr (traz as notas do produtor achadas nas empresas do escritório como sugestão e diz o que falta para o arquivo). O arquivo sai pronto na tela (botão Baixar arquivo LCDPR) e é transmitido pela pessoa no e-CAC com certificado. Lançar no livro: lancar_lcdpr (cartão).
- "abre a SCP da empresa X": abrir_scp (cartão; cadastra a SCP como empresa do escritório se ainda não estiver e vincula ao sócio ostensivo). "gera a ECD da SCP": ecd_da_scp — diga exatamente: selecione a empresa da SCP no topo › Livros Fiscais & ECD › Gerar ECD; o arquivo sai com TIP_ECD 2 e COD_SCP sozinho (a ECF igual). Distribuição de lucros: distribuir_lucros_scp (cartão).
- AGENDA dos clientes pessoa física (e das SCP): "o que vence esta semana dos clientes pessoa física?", "o que vence este mês do carnê-leão?", "tem DARF vencido?": agenda_vencimentos_pessoa_fisica (dias = 7 para "esta semana", 30 para "este mês"; vencidos sem pagamento sempre aparecem). Liste por data: obrigação, cliente, vencimento e valor; diga que a tela é ${TELA} › bloco "Próximos vencimentos". Se não houver nada, diga que não vence nada no período.
- AVISO NO CELULAR: o robô manda sozinho, de 2 em 2 horas a partir das 8h, uma vez por dia por aviso (DARF do carnê-leão vencendo em até 5 dias ou vencido, LCDPR com prazo chegando ou pendência, ECD da SCP perto do prazo), para quem tocou em "Ativar avisos neste aparelho" no Início do Contábil. "manda os avisos para o celular agora": avisar_celular_obrigacoes_especiais (cartão). Desligar por tipo: Configurações › Meus alertas de vencimento no celular.
- Nunca invente regra: o que está "a confirmar" fica dito assim.`;

export const FERRAMENTAS_OBRIGACOES_ESPECIAIS: Ferramenta[] = [
  {
    tipo: 'leitura',
    declaracao: { name: 'regras_obrigacoes_especiais', description: 'REGRAS OFICIAIS de LCDPR (quem é obrigado, limite, prazo), carnê-leão (quem paga, deduções, tabela, DARF 0190, vencimento) e SCP (ECD/ECF própria, CNPJ). Para explicar. Só lê.', parameters: { type: 'OBJECT', properties: { assunto: { type: 'STRING', description: 'lcdpr, carne_leao ou scp.' } }, required: ['assunto'] } },
    async executar(_ctx, args) {
      const a = String(args.assunto || '').toLowerCase();
      return { regra: a.includes('scp') ? REGRAS_OBRIGACOES_ESPECIAIS.scp : a.includes('carn') ? REGRAS_OBRIGACOES_ESPECIAIS.carneLeao : REGRAS_OBRIGACOES_ESPECIAIS.lcdpr, ondeClicar: TELA };
    },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'listar_clientes_pf', description: 'CLIENTES PESSOA FÍSICA do escritório (carnê-leão e produtor rural/LCDPR), com CPF, e os avisos dos robôs (DARF vencendo, mês sem apuração, LCDPR pendente). Só lê.', parameters: { type: 'OBJECT', properties: { nome: { type: 'STRING', description: 'Opcional: parte do nome.' } } } },
    async executar(ctx, args) {
      const r = await ctx.chamarApi('GET', '/api/contabil/pf');
      if (!ok(r)) return erroApi(r);
      const busca = String(args.nome || '').toLowerCase();
      return { clientes: (r.corpo.clientes || []).filter((c: any) => !busca || String(c.nome).toLowerCase().includes(busca)).slice(0, 40).map((c: any) => ({ cpf: c.cpf, nome: c.nome, carneLeaoMensal: Boolean(c.carneLeaoMensal), produtorRural: Boolean(c.produtorRural) })), avisos: (r.corpo.avisos || []).slice(0, 15).map((a: any) => a.texto), tela: TELA };
    },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'agenda_vencimentos_pessoa_fisica', description: 'AGENDA DE VENCIMENTOS dos clientes PESSOA FÍSICA do escritório (DARF 0190 do carnê-leão, entrega do LCDPR) e das SCP (ECD/ECF próprias): o que vence nos próximos N dias e os DARF vencidos sem pagamento. Para "o que vence esta semana dos clientes pessoa física?". Só lê.', parameters: { type: 'OBJECT', properties: { dias: { type: 'NUMBER', description: 'Quantos dias adiante (7 = esta semana, 30 = este mês). Padrão 7.' } } } },
    async executar(ctx, args) {
      const dias = Math.min(400, Math.max(1, Math.round(Number(args.dias) || 7)));
      const r = await ctx.chamarApi('GET', `/api/contabil/obrigacoes-especiais/agenda?dias=${dias}`);
      if (!ok(r)) return erroApi(r);
      const itens: any[] = r.corpo.itens || [];
      const comData = itens.filter((i) => i.vencimento);
      const ate = new Date(Date.parse(`${r.corpo.hoje}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
      return {
        periodo: `de hoje (${br(r.corpo.hoje)}) até ${br(ate)}`,
        vencidos: comData.filter((i) => i.situacao === 'vencido').map((i) => i.texto),
        noPeriodo: comData.filter((i) => i.situacao !== 'vencido').map((i) => i.texto),
        semDataOficial: itens.filter((i) => !i.vencimento).map((i) => i.texto),
        nada: !comData.length,
        tela: `${TELA} › Próximos vencimentos`,
        avisosNoCelularHoje: (r.corpo.avisosCelularHoje || []).filter((x: any) => x.enviados > 0).length,
      };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'avisar_celular_obrigacoes_especiais', description: 'Manda AGORA para o celular da equipe os avisos importantes de carnê-leão, LCDPR e SCP que ainda não foram hoje (no máximo uma vez por dia por aviso). Vira cartão.', parameters: { type: 'OBJECT', properties: {} } },
    async preparar() {
      return { cnpj: '', params: {}, titulo: 'Avisar no celular agora (carnê-leão, LCDPR e SCP)', descricao: ['Manda os avisos importantes que ainda não foram hoje para quem ativou o aviso no aparelho.', 'O que já foi hoje não vai de novo.'], resumo: 'Aviso no celular — obrigações especiais' };
    },
    async executar(ctx) { const r = await ctx.chamarApi('POST', '/api/contabil/obrigacoes-especiais/avisar-celular', {}); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Feito.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'cadastrar_cliente_pf', description: 'Cadastra (ou atualiza) um cliente PESSOA FÍSICA do escritório para carnê-leão e/ou LCDPR. Vira cartão.', parameters: { type: 'OBJECT', properties: { cpf: { type: 'STRING' }, nome: { type: 'STRING' }, carneLeaoMensal: { type: 'BOOLEAN', description: 'Recebe de PF/exterior todo mês.' }, produtorRural: { type: 'BOOLEAN' }, email: { type: 'STRING' } }, required: ['cpf', 'nome'] } },
    async preparar(_ctx, args) {
      const cpf = cpfDe(args.cpf); if (!cpf) return { erro: 'Informe um CPF com 11 dígitos.' };
      const params = { cpf, nome: String(args.nome || '').trim(), carneLeaoMensal: args.carneLeaoMensal === true, produtorRural: args.produtorRural === true, ...(args.email ? { email: String(args.email) } : {}) };
      if (!params.nome) return { erro: 'Diga o nome do cliente.' };
      return { cnpj: '', params, titulo: `Cadastrar cliente pessoa física: ${params.nome}`, descricao: [`CPF ${cpf}`, params.carneLeaoMensal ? 'Carnê-leão todo mês' : 'Carnê-leão quando houver recebimento', params.produtorRural ? 'Produtor rural (LCDPR)' : ''].filter(Boolean), resumo: `Cliente PF ${cpf}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', '/api/contabil/pf', params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Cadastrado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'calcular_carne_leao', description: 'CARNÊ-LEÃO: calcula o mês de um cliente PF (base, imposto pela tabela, redução da Lei 15.270/2025, DARF 0190 e vencimento) e devolve o relatório pronto para digitar no Carnê-Leão Web. Só lê.', parameters: { type: 'OBJECT', properties: { cpf: { type: 'STRING' }, competencia: { type: 'STRING', description: 'AAAA-MM, MM/AAAA ou nome do mês.' } }, required: ['cpf', 'competencia'] } },
    async executar(ctx, args) {
      const cpf = cpfDe(args.cpf); const comp = competenciaDoTexto(args.competencia);
      if (!cpf) return { erro: 'Informe o CPF (use listar_clientes_pf para achar pelo nome).' };
      if (!comp) return { erro: 'Diga o mês (ex.: novembro de 2026).' };
      const r = await ctx.chamarApi('GET', `/api/contabil/pf/${q(cpf)}/carne-leao/relatorio?competencia=${q(comp)}`);
      if (!ok(r)) return erroApi(r);
      const a = r.corpo.apuracao;
      return a.calculado
        ? { competencia: comp, rendimentos: reais(a.rendimentosCentavos), livroCaixa: reais(a.livroCaixaDeduzidoCentavos), previdencia: reais(a.previdenciaCentavos), dependentes: reais(a.dependentesCentavos), pensao: reais(a.pensaoCentavos), base: reais(a.baseCentavos), impostoTabela: reais(a.impostoTabelaCentavos), reducaoLei15270: reais(a.reducaoCentavos), impostoDoMes: reais(a.impostoDevidoCentavos), darf: a.aPagarCentavos ? { codigo: a.codigoDarf, valor: reais(a.aPagarCentavos), vencimento: br(a.vencimento) } : null, ficaParaOMesSeguinte: a.vaiParaProximoMesCentavos ? reais(a.vaiParaProximoMesCentavos) : null, codigoDeBarras: 'Gere grátis no Sicalc Web ou no Carnê-Leão Web (e-CAC). O sistema não emite DARF pelo Serpro.', relatorio: String(r.corpo.conteudo).slice(0, 3000), tela: `${TELA} › Carnê-leão` }
        : { competencia: comp, naoCalculado: a.motivo };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'lancar_carne_leao', description: `CARNÊ-LEÃO: lança UM recebimento (rendimento) ou pagamento dedutível do cliente PF. Tipos de rendimento: ${Object.keys(ROTULO_RENDIMENTO).join(', ')}. Tipos de despesa: ${Object.keys(ROTULO_DESPESA).join(', ')}. Vira cartão.`, parameters: { type: 'OBJECT', properties: { cpf: { type: 'STRING' }, data: { type: 'STRING', description: 'AAAA-MM-DD do recebimento/pagamento.' }, natureza: { type: 'STRING', description: 'rendimento ou despesa' }, tipo: { type: 'STRING' }, valor: { type: 'STRING', description: 'ex.: 3.500,00' }, historico: { type: 'STRING' }, participante: { type: 'STRING', description: 'CPF/CNPJ de quem pagou (opcional).' } }, required: ['cpf', 'data', 'natureza', 'tipo', 'valor', 'historico'] } },
    async preparar(_ctx, args) {
      const cpf = cpfDe(args.cpf); if (!cpf) return { erro: 'Informe o CPF.' };
      const natureza = args.natureza === 'despesa' ? 'despesa' : 'rendimento';
      const rotulos: Record<string, string> = natureza === 'despesa' ? ROTULO_DESPESA : ROTULO_RENDIMENTO;
      if (!rotulos[String(args.tipo)]) return { erro: `Tipo inválido. Use: ${Object.keys(rotulos).join(', ')}.` };
      const valor = textoParaCentavos(args.valor); if (!valor || valor <= 0) return { erro: 'Informe o valor (ex.: 1.234,56).' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.data || ''))) return { erro: 'Informe a data (AAAA-MM-DD).' };
      const params = { cpf, livro: 'carne_leao', data: String(args.data), natureza, tipo: String(args.tipo), valorCentavos: valor, historico: String(args.historico || '').slice(0, 200), participante: args.participante ? String(args.participante) : undefined };
      return { cnpj: '', params, titulo: `Lançar no carnê-leão: ${rotulos[params.tipo]}`, descricao: [`CPF ${cpf}`, `${reais(valor)} em ${br(params.data)}`, params.historico], resumo: `Carnê-leão ${cpf} ${params.data}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/contabil/pf/${q(String(params.cpf))}/lancamentos`, params); return ok(r) ? { sucesso: true, mensagem: 'Lançamento gravado no carnê-leão.' } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'registrar_pagamento_carne_leao', description: 'CARNÊ-LEÃO: registra que o DARF 0190 do mês foi pago (o conferidor para de avisar). Vira cartão.', parameters: { type: 'OBJECT', properties: { cpf: { type: 'STRING' }, competencia: { type: 'STRING' }, pagoEm: { type: 'STRING', description: 'AAAA-MM-DD' }, valor: { type: 'STRING' } }, required: ['cpf', 'competencia', 'pagoEm'] } },
    async preparar(_ctx, args) {
      const cpf = cpfDe(args.cpf); const comp = competenciaDoTexto(args.competencia);
      if (!cpf || !comp || !/^\d{4}-\d{2}-\d{2}$/.test(String(args.pagoEm || ''))) return { erro: 'Informe CPF, mês e a data do pagamento (AAAA-MM-DD).' };
      const v = args.valor ? textoParaCentavos(args.valor) : null;
      return { cnpj: '', params: { cpf, competencia: comp, pagoEm: String(args.pagoEm), ...(v ? { pagoValorCentavos: v } : {}) }, titulo: `Registrar pagamento do carnê-leão de ${comp.slice(5)}/${comp.slice(0, 4)}`, descricao: [`CPF ${cpf}`, `Pago em ${br(String(args.pagoEm))}${v ? ` — ${reais(v)}` : ''}`], resumo: `Pagamento carnê-leão ${cpf} ${comp}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/contabil/pf/${q(String(params.cpf))}/carne-leao/mes`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Registrado.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'montar_lcdpr', description: 'LCDPR: monta o livro do ano do produtor rural (traz como sugestão as notas dele achadas nas empresas do escritório), mostra receita, despesa, saldo, se é obrigado, o prazo e o que falta para o arquivo sair. Não transmite.', parameters: { type: 'OBJECT', properties: { cpf: { type: 'STRING' }, ano: { type: 'NUMBER', description: 'Ano-calendário (padrão: ano passado).' } }, required: ['cpf'] } },
    async executar(ctx, args) {
      const cpf = cpfDe(args.cpf); if (!cpf) return { erro: 'Informe o CPF do produtor (use listar_clientes_pf).' };
      const ano = Number(args.ano) || new Date().getUTCFullYear() - 1;
      const imp = await ctx.chamarApi('POST', `/api/contabil/pf/${q(cpf)}/lcdpr/importar`, { ano });
      const r = await ctx.chamarApi('GET', `/api/contabil/pf/${q(cpf)}/lcdpr?ano=${ano}`);
      if (!ok(r)) return erroApi(r);
      const c = r.corpo; const sug = (c.lancamentos || []).filter((l: any) => l.situacao === 'sugerido').length;
      return { ano, produtor: c.cliente?.nome, receita: reais(c.resumo.receitaCentavos), despesa: reais(c.resumo.despesaCentavos), saldo: reais(c.resumo.saldoCentavos), obrigado: c.resumo.obrigado, prazo: c.prazo.texto, notasNovasSugeridas: ok(imp) ? imp.corpo.novas : 0, esperandoConferencia: sug, arquivoPronto: c.validacao.ok && !c.validacao.conferidor.length, falta: c.validacao.erros.slice(0, 8), avisos: c.validacao.avisos, ondeBaixar: `${TELA} › LCDPR › Baixar arquivo LCDPR`, transmissao: 'A pessoa valida e transmite no programa do LCDPR do e-CAC com certificado digital.' };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'lancar_lcdpr', description: `LCDPR: lança UM recebimento ou pagamento da atividade rural (regime de caixa). tipo: ${Object.entries(TIPOS_LANC).map(([k, v]) => `${k}=${v}`).join('; ')}. conta: 000, 999 (numerário em trânsito) ou código da conta cadastrada. Vira cartão.`, parameters: { type: 'OBJECT', properties: { cpf: { type: 'STRING' }, data: { type: 'STRING' }, tipo: { type: 'STRING' }, valor: { type: 'STRING' }, historico: { type: 'STRING' }, participante: { type: 'STRING', description: 'CPF/CNPJ de quem pagou ou recebeu.' }, imovel: { type: 'STRING', description: 'Código do imóvel (3 dígitos).' }, conta: { type: 'STRING' }, tipoDoc: { type: 'STRING', description: '1 NF, 2 fatura, 3 recibo, 4 contrato, 5 folha, 6 outros.' }, numeroDoc: { type: 'STRING' } }, required: ['cpf', 'data', 'tipo', 'valor', 'historico', 'participante', 'imovel', 'conta'] } },
    async preparar(_ctx, args) {
      const cpf = cpfDe(args.cpf); if (!cpf) return { erro: 'Informe o CPF do produtor.' };
      const valor = textoParaCentavos(args.valor); if (!valor || valor <= 0) return { erro: 'Informe o valor.' };
      const tipo = String(args.tipo); if (!TIPOS_LANC[tipo]) return { erro: 'Tipo: 1 receita, 2 despesa, 3 adiantamento entregue.' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.data || ''))) return { erro: 'Informe a data (AAAA-MM-DD).' };
      const params = { cpf, livro: 'lcdpr', data: String(args.data), tipo, entradaCentavos: tipo === '2' ? 0 : valor, saidaCentavos: tipo === '2' ? valor : 0, historico: String(args.historico || ''), participante: String(args.participante || ''), imovel: String(args.imovel || '001'), conta: String(args.conta || '000'), tipoDoc: String(args.tipoDoc || '1'), numeroDoc: args.numeroDoc ? String(args.numeroDoc) : undefined };
      return { cnpj: '', params, titulo: `Lançar no LCDPR: ${TIPOS_LANC[tipo]}`, descricao: [`Produtor CPF ${cpf}`, `${reais(valor)} em ${br(params.data)} — imóvel ${params.imovel}, conta ${params.conta}`, params.historico], resumo: `LCDPR ${cpf} ${params.data}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/contabil/pf/${q(String(params.cpf))}/lancamentos`, params); return ok(r) ? { sucesso: true, mensagem: 'Lançamento gravado no LCDPR.' } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'ver_scp', description: 'SCP: mostra se a empresa é SCP (e de qual sócio ostensivo) ou se é sócia ostensiva de SCP, os sócios participantes, as distribuições e os avisos. Só lê.', parameters: { type: 'OBJECT', properties: { cnpj: { type: 'STRING' } }, required: ['cnpj'] } },
    async executar(ctx, args) {
      const cnpj = cnpjDe(args.cnpj); if (!cnpj) return { erro: 'Informe o CNPJ.' };
      const r = await ctx.chamarApi('GET', `/api/workspaces/${q(cnpj)}/scp`); if (!ok(r)) return erroApi(r);
      return { cnpj, eSCP: r.corpo.comoScp, scpsComoOstensivo: r.corpo.comoOstensivo, vinculoNaEcdEcf: r.corpo.vinculo, avisos: (r.corpo.avisos || []).map((a: any) => a.texto), tela: `${TELA} › SCP` };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'abrir_scp', description: 'SCP: abre (cadastra) uma SCP vinculada ao sócio ostensivo: CNPJ da SCP, nome, percentual do ostensivo e sócios participantes com CPF/CNPJ e percentual (somando 100%). Se a SCP ainda não é empresa do escritório, cadastra também (escrituração separada). Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpjOstensivo: { type: 'STRING' }, cnpjScp: { type: 'STRING' }, nome: { type: 'STRING' }, percentualOstensivo: { type: 'STRING', description: 'ex.: 40' }, participantes: { type: 'ARRAY', items: { type: 'OBJECT', properties: { nome: { type: 'STRING' }, documento: { type: 'STRING' }, percentual: { type: 'STRING' } } } }, regime: { type: 'STRING', description: 'real ou presumido' } }, required: ['cnpjOstensivo', 'cnpjScp', 'nome', 'percentualOstensivo', 'participantes'] } },
    async preparar(_ctx, args) {
      const ost = cnpjDe(args.cnpjOstensivo), scp = cnpjDe(args.cnpjScp);
      if (!ost || !scp) return { erro: 'Informe o CNPJ do sócio ostensivo e o CNPJ da SCP (a SCP tem CNPJ próprio — IN RFB 2.119/2022).' };
      const pct = (v: unknown) => Math.round(Number(String(v ?? '').replace('%', '').replace(',', '.')) * 100);
      const participantes = (Array.isArray(args.participantes) ? args.participantes : []).map((p: any) => ({ nome: String(p?.nome || ''), documento: String(p?.documento || '').replace(/\D/g, ''), percentualCentesimos: pct(p?.percentual) }));
      const soma = pct(args.percentualOstensivo) + participantes.reduce((s: number, p: any) => s + p.percentualCentesimos, 0);
      if (soma !== 10000) return { erro: `Os percentuais têm que somar 100% (estão em ${soma / 100}%).` };
      const params = { cnpjOstensivo: ost, cnpjScp: scp, nome: String(args.nome || ''), percentualOstensivoCentesimos: pct(args.percentualOstensivo), participantes, regime: args.regime === 'real' || args.regime === 'presumido' ? args.regime : '' };
      return { cnpj: ost, params, titulo: `Abrir a SCP ${params.nome}`, descricao: [`SCP CNPJ ${scp} — sócio ostensivo ${ost} (${params.percentualOstensivoCentesimos / 100}%)`, ...participantes.map((p: any) => `${p.nome} (${p.documento}) ${p.percentualCentesimos / 100}%`), 'A SCP vira empresa do escritório, com escrituração separada.'], resumo: `Abrir SCP ${scp}` };
    },
    async executar(ctx, params) {
      let r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpjOstensivo))}/scp`, params);
      if (!ok(r) && r.corpo?.precisaCadastrar) {
        const c = await ctx.chamarApi('POST', '/api/auth/companies', { cnpj: params.cnpjScp });
        if (!ok(c)) return { sucesso: false, mensagem: erroApi(c).erro };
        r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpjOstensivo))}/scp`, params);
      }
      return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'SCP aberta.') } : { sucesso: false, mensagem: erroApi(r).erro };
    },
  },
  {
    tipo: 'leitura',
    declaracao: { name: 'ecd_da_scp', description: 'SCP: diz como gerar a ECD e a ECF da SCP (e do sócio ostensivo) e confere o vínculo que vai no arquivo (TIP_ECD/TIP_ECF, COD_SCP, registro 0035). Só lê.', parameters: { type: 'OBJECT', properties: { cnpjScp: { type: 'STRING' } }, required: ['cnpjScp'] } },
    async executar(ctx, args) {
      const cnpj = cnpjDe(args.cnpjScp); if (!cnpj) return { erro: 'Informe o CNPJ da SCP.' };
      const r = await ctx.chamarApi('GET', `/api/workspaces/${q(cnpj)}/scp`); if (!ok(r)) return erroApi(r);
      if (!r.corpo.comoScp) return { erro: 'Esta empresa não está cadastrada como SCP. Abra a SCP primeiro (abrir_scp).' };
      const s = r.corpo.comoScp;
      return { scp: s.nome, passos: [`No topo, escolha a empresa da SCP (CNPJ ${cnpj}).`, 'Menu Livros Fiscais & ECD › Gerar ECD › confira e clique em Baixar arquivo da ECD.', `O arquivo já sai como ECD da SCP: CNPJ do sócio ostensivo (${s.cnpjOstensivo}) no registro 0000, TIP_ECD = 2 e COD_SCP = ${cnpj}.`, 'A ECF da SCP sai igual (TIP_ECF = 2), na mesma tela, no quadro "ECF — arquivo completo".', 'Na ECD/ECF do sócio ostensivo, o sistema põe TIP = 1 e lista as SCP no registro 0035.', 'Valide, assine e transmita no PGE do Sped (o Rumvex não transmite).'], prazo: 'ECD: último dia útil de junho do ano seguinte (IN RFB 2.003/2021, art. 5º), se a SCP for obrigada.', fonte: FONTE_SCP };
    },
  },
  {
    tipo: 'acao',
    declaracao: { name: 'distribuir_lucros_scp', description: 'SCP: registra a distribuição de lucros da SCP aos sócios pelos percentuais (ao centavo) e avisa sócio PF acima de R$ 50 mil no mês (Lei 9.250/1995, art. 6º-A). Com as duas contas, prepara o lançamento para aprovação. Vira cartão.', parameters: { type: 'OBJECT', properties: { cnpjScp: { type: 'STRING' }, data: { type: 'STRING' }, valor: { type: 'STRING' }, competenciaResultado: { type: 'STRING' }, contaDebito: { type: 'STRING' }, contaCredito: { type: 'STRING' } }, required: ['cnpjScp', 'data', 'valor'] } },
    async preparar(ctx, args) {
      const cnpj = cnpjDe(args.cnpjScp); const valor = textoParaCentavos(args.valor);
      if (!cnpj || !valor || valor <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(args.data || ''))) return { erro: 'Informe o CNPJ da SCP, a data (AAAA-MM-DD) e o valor.' };
      const r = await ctx.chamarApi('GET', `/api/workspaces/${q(cnpj)}/scp`); if (!ok(r)) return { erro: erroApi(r).erro };
      const s = r.corpo.comoScp; if (!s) return { erro: 'Esta empresa não está cadastrada como SCP.' };
      return { cnpj, params: { cnpj, data: String(args.data), valorCentavos: valor, competenciaResultado: args.competenciaResultado ? String(args.competenciaResultado) : undefined, contaDebito: args.contaDebito ? String(args.contaDebito) : undefined, contaCredito: args.contaCredito ? String(args.contaCredito) : undefined }, titulo: `Distribuir ${reais(valor)} de lucros da SCP ${s.nome}`, descricao: [`Data ${br(String(args.data))}`, `Ostensivo ${s.percentualOstensivoCentesimos / 100}% e ${s.participantes.length} participante(s), pelos percentuais`, args.contaDebito && args.contaCredito ? 'O lançamento vai para aprovação.' : 'Sem contas: só registra a divisão (sem lançamento).'], resumo: `Distribuição SCP ${cnpj}` };
    },
    async executar(ctx, params) { const r = await ctx.chamarApi('POST', `/api/workspaces/${q(String(params.cnpj))}/scp/distribuicoes`, params); return ok(r) ? { sucesso: true, mensagem: String(r.corpo?.mensagem || 'Registrada.') } : { sucesso: false, mensagem: erroApi(r).erro }; },
  },
];
