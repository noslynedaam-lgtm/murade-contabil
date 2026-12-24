// Rotas e robôs da gestão avançada do Contábil (tela Gestão contábil e Murad), para todos os escritórios:
//  - Orçamento previsto x realizado (por empresa e ano): a Murad monta o orçamento pelo realizado dos últimos 12 meses e o robô
//    compara todo mês e avisa os desvios relevantes; relatório para o cliente (imprimir/PDF/WhatsApp).
//  - Moeda estrangeira: operações convertidas pela PTAX do Banco Central (o robô busca sozinho, todo dia), variação cambial
//    no fechamento de cada mês e na liquidação (CPC 02), controle do regime fiscal (caixa x competência — MP 2.158-35/2001,
//    art. 30). Os lançamentos ficam PENDENTES DE APROVAÇÃO.
//  - Consolidação: balanço e DRE consolidados de um grupo de empresas do escritório, com eliminações (CPC 36 (R3)).
// Robôs: calculam, preparam para aprovação e avisam. Nunca aprovam, nunca transmitem, nunca consultam o Serpro e nunca
// sobrescrevem o que uma pessoa gravou ou aprovou.
import { NOME_ASSISTENTE } from "../utils/marca";
import crypto from "node:crypto";
import type express from "express";
import type { ContaPlano, LancamentoContabil } from "../types";
import { alterarWorkspaceNoServidorContabil, ErroAlteracaoWorkspace, lerWorkspaceInternoContabil, normalizarCnpjAcesso, percorrerWorkspacesContabil, sessaoDaRequisicaoContabil, type SessaoContabil } from "./authContabil";
import { acessoEmpresa, erroHttp, respostaAlteracao } from "./escrituracaoRotas";
import {
  anosComOrcamento, empresasComMoeda, excluirGrupo, excluirOperacaoMoeda, gravarConfigMoeda, gravarCotacoes, gravarGrupo, gravarOperacaoMoeda, gravarOrcamento,
  inserirOrcamentoSeNovo, intervaloCotacoes, lerConfigMoeda, lerCotacoes, lerGrupo, lerOperacaoMoeda, lerOrcamento, listarGrupos, listarOperacoesMoeda, moedasEmUso, todosGrupos,
  type Consultar,
} from "./gestaoAvancadaStore";
import { ajustarOrcamento, baseAtePadrao, compararOrcamento, htmlRelatorioOrcamento, montarOrcamento, nomeMes, realizadoPorContaMes, textoResumoOrcamento, type Orcamento } from "../utils/orcamento";
import {
  A_CONFIRMAR_MOEDA, buscarPtaxPeriodo, converter, cotacaoAte, elevadaOscilacao, fiscalDoMes, FONTE_MOEDA, lancamentoVariacao, ladoPadrao, MOEDAS_COMUNS, preencherTaxas, RE_MOEDA_NO_HISTORICO,
  taxaDeNumero, taxaTexto, ultimoDiaDoMes, validarOperacao, variacaoPorMes, type ConfigMoeda, type CotacaoPtax, type OperacaoMoeda,
} from "../utils/moedaEstrangeira";
import { A_CONFIRMAR_CONSOLIDACAO, consolidarGrupo, FONTE_CONSOLIDACAO, htmlRelatorioConsolidado, sugerirContasIntercompanhia, type DadosEmpresa, type GrupoEmpresas, type MembroGrupo, type ParIntercompanhia } from "../utils/consolidacao";
import { mesAnteriorDe } from "../utils/demonstracoesAvancadas";
import { A_CONFIRMAR_BLOCO_K, FONTE_BLOCO_K, montarBlocoK, sugerirMapeamentoBlocoK, type ConfigBlocoK } from "../utils/blocoKEcd";

type Mw = (req: express.Request, res: express.Response, next: express.NextFunction) => unknown;
const hojeBR = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const tenantDe = (s: SessaoContabil) => String(s.tenantId || s.escritorioDe || s.userId);
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const COMP = /^\d{4}-(0[1-9]|1[0-2])$/;
const erro = (res: express.Response, e: any, padrao: string) => (e?.status && e.status < 500 ? res.status(e.status).json({ sucesso: false, motivo: e.message }) : erroHttp(res, e, padrao));
const somarDias = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
/** "10", "10,5", "-3" (%) → pontos-base. */
export const pctParaBp = (v: unknown): number | null => { if (v === undefined || v === null || v === "") return null; const n = Number(String(v).replace("%", "").replace(",", ".").trim()); return Number.isFinite(n) && n > -100 && n <= 1000 ? Math.round(n * 100) : null; };
const centavosDe = (v: unknown): number | null => { if (typeof v === "number") return Number.isSafeInteger(v) ? v : null; const t = String(v ?? "").replace(/[R$\s]/g, ""); if (!t) return null; const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t); return Number.isFinite(n) ? Math.round(n * 100) : null; };
export function linkWhatsApp(numero: unknown, texto: string): string {
  let d = String(numero ?? "").replace(/\D/g, ""); if (d.length === 10 || d.length === 11) d = `55${d}`;
  return `https://wa.me/${d.length >= 12 && d.length <= 13 ? d : ""}?text=${encodeURIComponent(texto)}`;
}

// ------------------------------------------------------------------------------------------------ acesso aos documentos das empresas
export interface AcessoWorkspaces {
  ler(cnpj: string): Promise<Record<string, any> | null>;
  percorrer(): AsyncGenerator<{ cnpj: string; payload: Record<string, any> }>;
  alterar: typeof alterarWorkspaceNoServidorContabil;
}
export const workspacesPadrao: AcessoWorkspaces = { ler: lerWorkspaceInternoContabil as any, percorrer: () => percorrerWorkspacesContabil(), alterar: alterarWorkspaceNoServidorContabil };
const contasDe = (p: Record<string, any>): ContaPlano[] => (Array.isArray(p?.contas) ? p.contas : []);
const lancDe = (p: Record<string, any>): LancamentoContabil[] => (Array.isArray(p?.lancamentos) ? p.lancamentos : []);
const ajustesDe = (p: Record<string, any>): Record<string, string> | undefined => p?.empresa?.classificacaoDemonstracoes;
const nomeDe = (p: Record<string, any> | null, cnpj: string) => String(p?.empresa?.nomeFantasia || p?.empresa?.razaoSocial || cnpj);

// ------------------------------------------------------------------------------------------------ achados dos robôs
export type AchadoGestao = { chave: string; tipo: "orcamento" | "moeda" | "consolidacao" | "ptax" | "blocok"; cnpj?: string; tenant?: string; nivel: "aviso" | "atencao" | "urgente"; texto: string; verificadoEm: string };
const achados = new Map<string, AchadoGestao>();
export const achadosGestaoAvancada = (filtro: { cnpjs?: string[]; tenant?: string; tipo?: AchadoGestao["tipo"] } = {}) => [...achados.values()].filter((a) =>
  (!filtro.tipo || a.tipo === filtro.tipo) && (a.tipo === "ptax" || (a.cnpj ? (!filtro.cnpjs || filtro.cnpjs.includes(a.cnpj)) : (!filtro.tenant || a.tenant === filtro.tenant))));
export const limparAchadosGestaoParaTeste = () => achados.clear();
const trocarAchados = (tipo: AchadoGestao["tipo"], lista: AchadoGestao[]) => { for (const [k, a] of achados) if (a.tipo === tipo) achados.delete(k); for (const a of lista) achados.set(`${a.tipo}:${a.cnpj || a.tenant || ""}:${a.chave}`, a); };

// ================================================================================================ ORÇAMENTO
/** Compara o orçamento do ano com o realizado até o mês (MM). */
export function compararDaEmpresa(o: Orcamento, payload: Record<string, any>, mes: string) {
  const real = realizadoPorContaMes(contasDe(payload), lancDe(payload), `${o.ano}-01`, `${o.ano}-${mes}`, ajustesDe(payload));
  return compararOrcamento(o, real, mes, contasDe(payload), ajustesDe(payload));
}

export async function roboOrcamento(q: Consultar, agora = new Date(), ws: AcessoWorkspaces = workspacesPadrao): Promise<string> {
  const hoje = hojeBR(agora); const ano = Number(hoje.slice(0, 4)); const mesAnt = mesAnteriorDe(hoje.slice(0, 7));
  const lista: AchadoGestao[] = []; let empresas = 0, criados = 0, comDesvio = 0, falhas = 0;
  for await (const { cnpj, payload } of ws.percorrer()) {
    try {
      const contas = contasDe(payload), lanc = lancDe(payload); if (!contas.length || !lanc.length) continue;
      // monta sozinho o orçamento do ano corrente (se ainda não tem) e, de novembro em diante, o do ano seguinte
      for (const alvo of [ano, ...(Number(hoje.slice(5, 7)) >= 11 ? [ano + 1] : [])]) {
        if (await lerOrcamento(q, cnpj, alvo)) continue;
        const o = montarOrcamento({ cnpj, ano: alvo, contas, lancamentos: lanc, baseAte: baseAtePadrao(alvo, hoje), ajustes: ajustesDe(payload), autor: `${NOME_ASSISTENTE} (robô do orçamento)`, agora });
        if (o.linhas.length && await inserirOrcamentoSeNovo(q, o)) criados++;
      }
      // compara o mês anterior (completo) e o acumulado do ano dele
      const o = await lerOrcamento(q, cnpj, Number(mesAnt.slice(0, 4)));
      if (!o) continue;
      empresas++;
      const c = compararDaEmpresa(o, payload, mesAnt.slice(5));
      if (c.relevantes.length) {
        comDesvio++;
        const pior = c.relevantes.slice(0, 3).map((x) => `${x.descricao} (${x.grupo === "receita" ? "receita" : "despesa"} ${brl(x.realizadoAcum)} x ${brl(x.previstoAcum)} previstos)`).join("; ");
        lista.push({ chave: `${o.ano}-${c.mes}`, tipo: "orcamento", cnpj, nivel: "atencao", texto: `${nomeDe(payload, cnpj)}: ${c.relevantes.length} desvio(s) relevante(s) contra o orçamento até ${nomeMes(c.mes)}/${o.ano} — ${pior}. Resultado acumulado: ${brl(c.totais.resultado.realizadoAcum)} x ${brl(c.totais.resultado.previstoAcum)} previstos.`, verificadoEm: agora.toISOString() });
      }
    } catch (e: any) { falhas++; console.error(`Robô do orçamento falhou para ${cnpj}:`, e?.message || e); }
  }
  trocarAchados("orcamento", lista);
  return `${criados} orçamento(s) montado(s) sozinho(s) pelo realizado; ${empresas} empresa(s) com orçamento comparada(s) até ${nomeMes(mesAnt.slice(5))}/${mesAnt.slice(0, 4)}; ${comDesvio} com desvio relevante; ${falhas} falha(s).`;
}

// ================================================================================================ MOEDA ESTRANGEIRA
/** Garante as cotações PTAX da moeda no intervalo (busca no Banco Central o que falta no banco). */
export async function garantirCotacoes(q: Consultar, moeda: string, de: string, ate: string, buscar: typeof fetch = fetch): Promise<CotacaoPtax[]> {
  const t = await intervaloCotacoes(q, moeda);
  const faixas: Array<[string, string]> = [];
  if (!t.min || !t.max) faixas.push([de, ate]);
  else { if (de < t.min) faixas.push([de, somarDias(t.min, -1)]); if (ate > t.max) faixas.push([somarDias(t.max, 1), ate]); }
  for (const [a, b] of faixas) {
    for (let ini = a; ini <= b; ini = somarDias(ini, 366)) {
      const fim = somarDias(ini, 365) < b ? somarDias(ini, 365) : b;
      await gravarCotacoes(q, await buscarPtaxPeriodo(moeda, ini, fim, buscar));
    }
  }
  return lerCotacoes(q, moeda, de, ate);
}

export async function roboPtax(q: Consultar, buscar: typeof fetch = fetch, agora = new Date()): Promise<string> {
  const hoje = hojeBR(agora); const usadas = await moedasEmUso(q);
  const moedas = new Map<string, string>([["USD", somarDias(hoje, -45)], ["EUR", somarDias(hoje, -45)]]);
  for (const u of usadas) { const desde = somarDias(u.desde, -10); moedas.set(u.moeda, moedas.has(u.moeda) && moedas.get(u.moeda)! < desde ? moedas.get(u.moeda)! : desde); }
  let total = 0; const falhas: string[] = [];
  for (const [moeda, desde] of moedas) {
    try { const de = desde < somarDias(hoje, -3650) ? somarDias(hoje, -3650) : desde; total += (await garantirCotacoes(q, moeda, de, hoje, buscar)).length; }
    catch (e: any) { falhas.push(`${moeda}: ${e?.message || e}`); }
  }
  if (falhas.length) console.warn(`[Robô da PTAX] falha ao buscar no Banco Central: ${falhas.join("; ")}`);
  trocarAchados("ptax", falhas.length ? [{ chave: "bcb", tipo: "ptax", nivel: "atencao", texto: `Não consegui buscar a PTAX no Banco Central (${falhas.join("; ")}). Tento de novo na próxima rodada; enquanto isso, informe a taxa na operação.`, verificadoEm: agora.toISOString() }] : []);
  return `${moedas.size} moeda(s) conferida(s) (${[...moedas.keys()].join(", ")}); ${total} cotação(ões) PTAX guardada(s) no período; ${falhas.length} falha(s).`;
}

/** Contas de variação cambial pela descrição do plano (só sugestão para preencher o que está vazio). */
export function sugerirContasVariacao(contas: ContaPlano[]): { ativa?: string; passiva?: string } {
  const sem = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const an = contas.filter((c) => c.tipo === "analitica" && /variac.*cambia|cambial/.test(sem(c.descricao)));
  return { ativa: an.find((c) => /ativa|receita/.test(sem(c.descricao)))?.codigo, passiva: an.find((c) => /passiva|despesa/.test(sem(c.descricao)))?.codigo };
}

export interface PlanoMoeda { novos: LancamentoContabil[]; trocados: LancamentoContabil[]; avisos: string[]; resumoMeses: Array<{ op: string; competencia: string; contabil: number; fiscalAtiva: number; fiscalPassiva: number }> }
/** Lançamentos de variação a preparar (pura): só meses completos (≤ ateComp) e não fechados; nunca mexe no que foi aprovado. */
export function planejarVariacoes(ops: OperacaoMoeda[], cotacoes: Map<string, CotacaoPtax[]>, cfg: ConfigMoeda, lancamentos: LancamentoContabil[], contas: ContaPlano[], ateComp: string, fechadas: Set<string>): PlanoMoeda {
  const analiticas = new Map(contas.filter((c) => c.tipo === "analitica").map((c) => [c.codigo, c]));
  const existentes = new Map(lancamentos.map((l) => [l.id, l]));
  const plano: PlanoMoeda = { novos: [], trocados: [], avisos: [], resumoMeses: [] };
  for (const op of ops) {
    const v = variacaoPorMes(op, cotacoes.get(op.moeda) || [], ateComp);
    plano.avisos.push(...v.pendencias);
    if (!analiticas.has(op.contaPatrimonial)) { plano.avisos.push(`Operação "${op.descricao}": a conta ${op.contaPatrimonial} não é analítica no plano.`); continue; }
    for (const m of v.meses) {
      const f = fiscalDoMes(m, cfg.regimeFiscal);
      plano.resumoMeses.push({ op: op.id, competencia: m.competencia, contabil: m.contabilCentavos, fiscalAtiva: f.ativa, fiscalPassiva: f.passiva });
      const l = lancamentoVariacao(op, m, cfg);
      const id = `VC-${op.id}-${m.competencia}`.slice(0, 64);
      const ja = existentes.get(id);
      if (!l) { if (ja && ja.statusManual === "pendente_aprovacao") plano.avisos.push(`A variação de ${m.competencia} da operação "${op.descricao}" deu zero agora; rejeite o pré-lançamento ${id} em Aprovar lançamentos.`); continue; }
      if ("erro" in l) { plano.avisos.push(l.erro); continue; }
      if (!analiticas.has(l.debito) || !analiticas.has(l.credito)) { plano.avisos.push(`Conta de variação cambial inválida no plano (${!analiticas.has(l.debito) ? l.debito : l.credito}).`); continue; }
      const novo: LancamentoContabil = { id, data: m.taxaFechamentoData || !m.eventos.length ? ultimoDiaDoMes(m.competencia) : m.eventos[m.eventos.length - 1].data, competencia: m.competencia, contaDebitoCodigo: l.debito, contaDebitoNome: analiticas.get(l.debito)!.descricao, contaCreditoCodigo: l.credito, contaCreditoNome: analiticas.get(l.credito)!.descricao, valor: l.valorCentavos / 100, historico: l.historico, origem: "Manual", documentoRef: `MOEDA:${op.id}:${m.competencia}`.slice(0, 160), statusManual: "pendente_aprovacao" };
      if (!ja) {
        if (fechadas.has(m.competencia)) { plano.avisos.push(`A competência ${m.competencia} está fechada: a variação cambial de "${op.descricao}" (${brl(l.valorCentavos)}) não foi preparada. Reabra o mês ou lance no mês aberto.`); continue; }
        plano.novos.push(novo); continue;
      }
      const igual = Math.round(Number(ja.valor) * 100) === l.valorCentavos && ja.contaDebitoCodigo === l.debito && ja.contaCreditoCodigo === l.credito;
      if (igual) continue;
      if (ja.statusManual === "pendente_aprovacao" && String(ja.documentoRef || "").startsWith("MOEDA:") && !fechadas.has(m.competencia)) plano.trocados.push(novo); // é rascunho do robô: atualiza
      else plano.avisos.push(`A variação cambial de ${m.competencia} de "${op.descricao}" já foi ${ja.statusManual === "rejeitado" ? "rejeitada" : "aprovada"} com ${brl(Math.round(Number(ja.valor) * 100))}; pela taxa de hoje ela dá ${brl(l.valorCentavos)}. Confira a taxa da operação e, se for o caso, faça o ajuste.`);
    }
  }
  return plano;
}

async function fechadasDe(q: Consultar, cnpj: string): Promise<Set<string>> {
  const r = await q("SELECT competencia FROM contabil_period_closures WHERE cnpj=$1", [cnpj]).catch(() => ({ rows: [] as any[] }));
  return new Set(r.rows.map((x) => String(x.competencia)));
}

/** Uma empresa: preenche taxas vazias pela PTAX guardada, prepara a variação dos meses completos e confere. */
export async function processarMoedaEmpresa(q: Consultar, cnpj: string, ateComp: string, ws: AcessoWorkspaces, autor?: { userId: string; login: string }): Promise<{ preparados: number; atualizados: number; avisos: string[]; dados?: any; versao?: number | null; atualizadoEm?: string | null }> {
  const payload = await ws.ler(cnpj); if (!payload) return { preparados: 0, atualizados: 0, avisos: ["Empresa sem escrituração no Contábil."] };
  let cfg = await lerConfigMoeda(q, cnpj);
  const sug = sugerirContasVariacao(contasDe(payload));
  if (!cfg || (!cfg.contaVariacaoAtiva && sug.ativa) || (!cfg.contaVariacaoPassiva && sug.passiva)) {
    cfg = { regimeFiscal: "caixa", ...(cfg || {}), ...(!cfg?.contaVariacaoAtiva && sug.ativa ? { contaVariacaoAtiva: sug.ativa } : {}), ...(!cfg?.contaVariacaoPassiva && sug.passiva ? { contaVariacaoPassiva: sug.passiva } : {}) };
    await gravarConfigMoeda(q, cnpj, cfg); // só preenche o que estava vazio
  }
  const ops = await listarOperacoesMoeda(q, cnpj);
  const cot = new Map<string, CotacaoPtax[]>();
  for (const op of ops) {
    if (!cot.has(op.moeda)) cot.set(op.moeda, await lerCotacoes(q, op.moeda, somarDias(ops.filter((x) => x.moeda === op.moeda).map((x) => x.data).sort()[0], -10), hojeBR()));
    const p = preencherTaxas(op, cot.get(op.moeda)!); if (p.mudou) { await gravarOperacaoMoeda(q, cnpj, p.op); Object.assign(op, p.op); }
  }
  const fechadas = await fechadasDe(q, cnpj);
  const plano = planejarVariacoes(ops, cot, cfg!, lancDe(payload), contasDe(payload), ateComp, fechadas);
  const avisos = [...plano.avisos];
  // conferidor: lançamento do diário com moeda estrangeira no histórico que não veio do controle (últimos 13 meses)
  const desde = (() => { let c = ateComp; for (let i = 0; i < 12; i++) c = mesAnteriorDe(c); return c; })();
  const soltos = lancDe(payload).filter((l) => String(l.data || "").slice(0, 7) >= desde && RE_MOEDA_NO_HISTORICO.test(String(l.historico || "")) && !String(l.documentoRef || "").startsWith("MOEDA:"));
  if (soltos.length) avisos.push(`${soltos.length} lançamento(s) com moeda estrangeira no histórico (ex.: "${String(soltos[0].historico).slice(0, 60)}") fora do controle de moeda estrangeira: cadastre a operação para a variação cambial sair certa.`);
  if (!plano.novos.length && !plano.trocados.length) return { preparados: 0, atualizados: 0, avisos };
  const r = await ws.alterar(cnpj, (p, { fechadas: f }) => {
    const lanc = lancDe(p); const ids = new Set(lanc.map((l) => l.id));
    const novos = plano.novos.filter((l) => !ids.has(l.id) && !f.has(String(l.competencia)));
    const trocar = new Map(plano.trocados.filter((l) => !f.has(String(l.competencia))).map((l) => [l.id, l]));
    const lista = lanc.map((l) => (trocar.has(l.id) && l.statusManual === "pendente_aprovacao" ? trocar.get(l.id)! : l));
    if (!novos.length && !trocar.size) return { payload: null, resultado: { n: 0, t: 0 } };
    return { payload: { ...p, lancamentos: [...lista, ...novos] }, resultado: { n: novos.length, t: trocar.size } };
  }, autor);
  return { preparados: r.resultado.n, atualizados: r.resultado.t, avisos, dados: r.dados, versao: r.versao, atualizadoEm: r.atualizadoEm };
}

export async function roboMoeda(q: Consultar, agora = new Date(), ws: AcessoWorkspaces = workspacesPadrao): Promise<string> {
  const hoje = hojeBR(agora); const ateComp = mesAnteriorDe(hoje.slice(0, 7));
  const lista: AchadoGestao[] = []; let empresas = 0, preparados = 0, atualizados = 0, falhas = 0;
  const usd = await lerCotacoes(q, "USD", `${ateComp}-01`, `${ateComp}-31`).catch(() => [] as CotacaoPtax[]);
  const osc = elevadaOscilacao(usd, ateComp);
  for (const cnpj of await empresasComMoeda(q)) {
    empresas++;
    try {
      const r = await processarMoedaEmpresa(q, cnpj, ateComp, ws);
      preparados += r.preparados; atualizados += r.atualizados;
      r.avisos.slice(0, 8).forEach((t, i) => lista.push({ chave: `a${i}`, tipo: "moeda", cnpj, nivel: /sem taxa|Falta a PTAX|Escolha a conta/.test(t) ? "urgente" : "atencao", texto: t, verificadoEm: agora.toISOString() }));
      if (r.preparados) lista.push({ chave: "prep", tipo: "moeda", cnpj, nivel: "aviso", texto: `${r.preparados} lançamento(s) de variação cambial preparado(s) para aprovação (tela Aprovar lançamentos).`, verificadoEm: agora.toISOString() });
      if (osc.houve) lista.push({ chave: `osc-${ateComp}`, tipo: "moeda", cnpj, nivel: "aviso", texto: `O dólar (venda) variou ${(Math.abs(osc.variacaoBp!) / 100).toFixed(2).replace(".", ",")}% em ${ateComp.slice(5)}/${ateComp.slice(0, 4)} — acima de 10% (Decreto 8.451/2015, art. 1º): a empresa pode mudar o regime da variação cambial (caixa ↔ competência) a partir do mês seguinte (MP 2.158-35/2001, art. 30, § 4º).`, verificadoEm: agora.toISOString() });
    } catch (e: any) { falhas++; console.error(`Robô da moeda estrangeira falhou para ${cnpj}:`, e?.message || e); }
  }
  trocarAchados("moeda", lista);
  return `${empresas} empresa(s) com moeda estrangeira; ${preparados} variação(ões) cambial(is) preparada(s) e ${atualizados} atualizada(s) para aprovação até ${ateComp}; ${lista.filter((a) => a.nivel === "urgente").length} pendência(s) urgente(s); ${falhas} falha(s).`;
}

// ================================================================================================ CONSOLIDAÇÃO
async function dadosDoGrupo(g: GrupoEmpresas, ws: AcessoWorkspaces, permitidos?: string[]): Promise<Map<string, DadosEmpresa>> {
  const m = new Map<string, DadosEmpresa>();
  for (const cnpj of new Set([g.controladora, ...g.membros.map((x) => x.cnpj)])) {
    if (permitidos && !permitidos.includes(cnpj)) continue;
    const p = await ws.ler(cnpj); if (!p) continue;
    m.set(cnpj, { cnpj, nome: nomeDe(p, cnpj), contas: contasDe(p), lancamentos: lancDe(p), ajustes: ajustesDe(p) });
  }
  return m;
}
/** Só os campos conhecidos da configuração do Bloco K (mapeamento das contas, não controladores, lucro não realizado, eventos). */
export function sanitizarConfigBlocoK(b: any): ConfigBlocoK {
  const cnpj = (v: unknown) => normalizarCnpjAcesso(v);
  const txt = (v: unknown, n = 60) => String(v ?? "").trim().slice(0, n);
  const out: ConfigBlocoK = {};
  if (b?.mapa && typeof b.mapa === "object") {
    const mapa: Record<string, Record<string, string>> = {};
    for (const [c, m] of Object.entries(b.mapa as Record<string, any>)) {
      if (!m || typeof m !== "object") continue;
      const lim = Object.fromEntries(Object.entries(m).map(([k, v]) => [txt(k), txt(v)]).filter(([k, v]) => k && v));
      if (Object.keys(lim).length) mapa[cnpj(c)] = lim;
    }
    if (Object.keys(mapa).length) out.mapa = mapa;
  }
  if (b?.manuais && typeof b.manuais === "object") {
    const man = Object.fromEntries(Object.entries(b.manuais as Record<string, any>).map(([c, l]) => [cnpj(c), (Array.isArray(l) ? l : []).map((x) => txt(x)).filter(Boolean)]).filter(([, l]) => (l as string[]).length));
    if (Object.keys(man).length) out.manuais = man;
  }
  if (txt(b?.contaNaoControladores)) out.contaNaoControladores = txt(b.contaNaoControladores);
  if (b?.lnr && cnpj(b.lnr.cnpj) && txt(b.lnr.contaEstoque) && txt(b.lnr.contaCusto)) out.lnr = { cnpj: cnpj(b.lnr.cnpj), contaEstoque: txt(b.lnr.contaEstoque), contaCusto: txt(b.lnr.contaCusto) };
  if (Array.isArray(b?.eventos) && b.eventos.length) out.eventos = b.eventos.slice(0, 50).map((e: any) => ({
    cnpj: cnpj(e?.cnpj), evento: Number(e?.evento), data: txt(e?.data, 10),
    participantes: (Array.isArray(e?.participantes) ? e.participantes : []).slice(0, 20).map((p: any) => ({ cnpj: cnpj(p?.cnpj), condicao: Number(p?.condicao), percentualBp: Number.isInteger(p?.percentualBp) ? p.percentualBp : (pctParaBp(p?.percentual) ?? 10000) })),
  }));
  if (b?.participacaoBp && typeof b.participacaoBp === "object") {
    const pp = Object.fromEntries(Object.entries(b.participacaoBp as Record<string, any>).map(([c, v]) => [cnpj(c), Number(v)]).filter(([, v]) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 10000));
    if (Object.keys(pp).length) out.participacaoBp = pp;
  }
  return out;
}
export function validarGrupo(x: any, permitidos: string[]): GrupoEmpresas {
  const cnpj = (v: unknown) => normalizarCnpjAcesso(v);
  const membros: MembroGrupo[] = (Array.isArray(x?.membros) ? x.membros : []).map((m: any) => ({
    cnpj: cnpj(m?.cnpj), ...(m?.nome ? { nome: String(m.nome).slice(0, 120) } : {}),
    ...(m?.contaInvestimento ? { contaInvestimento: String(m.contaInvestimento).trim(), participacaoBp: Number.isInteger(m?.participacaoBp) ? m.participacaoBp : (pctParaBp(m?.participacao) ?? 10000) } : {}),
    ...(m?.contaEquivalencia ? { contaEquivalencia: String(m.contaEquivalencia).trim() } : {}),
  }));
  const g: GrupoEmpresas = {
    id: String(x?.id || "").slice(0, 80), nome: String(x?.nome || "").trim().slice(0, 120), controladora: cnpj(x?.controladora), membros,
    intercompanhia: (Array.isArray(x?.intercompanhia) ? x.intercompanhia : []).map((p: any, i: number): ParIntercompanhia => ({ id: String(p?.id || `IC-${i + 1}`).slice(0, 60), descricao: String(p?.descricao || "").trim().slice(0, 160), tipo: p?.tipo === "resultado" ? "resultado" : "saldo", a: { cnpj: cnpj(p?.a?.cnpj), conta: String(p?.a?.conta || "").trim() }, b: { cnpj: cnpj(p?.b?.cnpj), conta: String(p?.b?.conta || "").trim() } })),
    ...(Number.isSafeInteger(x?.lucroNaoRealizadoCentavos) && x.lucroNaoRealizadoCentavos > 0 ? { lucroNaoRealizadoCentavos: x.lucroNaoRealizadoCentavos, lucroNaoRealizadoNota: String(x?.lucroNaoRealizadoNota || "").slice(0, 200) } : {}),
    ...(x?.blocoK && typeof x.blocoK === "object" ? { blocoK: sanitizarConfigBlocoK(x.blocoK) } : {}),
  };
  const erros: string[] = [];
  if (!g.id) erros.push("identificação"); if (!g.nome) erros.push("nome do grupo");
  const todos = new Set([g.controladora, ...g.membros.map((m) => m.cnpj)]);
  if (todos.size < 2) erros.push("pelo menos duas empresas");
  for (const c of todos) if (!permitidos.includes(c)) erros.push(`empresa ${c} fora do seu acesso`);
  for (const m of g.membros) if (m.participacaoBp !== undefined && !(m.participacaoBp > 0 && m.participacaoBp <= 10000)) erros.push(`participação em ${m.cnpj}`);
  for (const p of g.intercompanhia) { if (!p.descricao) erros.push("descrição do par intercompanhia"); if (!todos.has(p.a.cnpj) || !todos.has(p.b.cnpj) || p.a.cnpj === p.b.cnpj) erros.push(`empresas do par "${p.descricao}"`); if (!p.a.conta || !p.b.conta) erros.push(`contas do par "${p.descricao}"`); }
  if (erros.length) throw Object.assign(new Error(`Confira: ${[...new Set(erros)].join(", ")}.`), { status: 422 });
  if (!g.membros.some((m) => m.cnpj === g.controladora)) g.membros.unshift({ cnpj: g.controladora });
  return g;
}

export async function roboConsolidacao(q: Consultar, agora = new Date(), ws: AcessoWorkspaces = workspacesPadrao): Promise<string> {
  const hoje = hojeBR(agora); const ate = mesAnteriorDe(hoje.slice(0, 7)); const de = `${ate.slice(0, 4)}-01`;
  const lista: AchadoGestao[] = []; let grupos = 0, falhas = 0;
  for (const { tenant, grupo } of await todosGrupos(q)) {
    grupos++;
    try {
      const dados = await dadosDoGrupo(grupo, ws);
      const c = consolidarGrupo(grupo, dados, de, ate);
      c.avisos.slice(0, 8).forEach((t, i) => lista.push({ chave: `${grupo.id}:${i}`, tipo: "consolidacao", tenant, nivel: /não fecha|não batem|mesmo lado/.test(t) ? "urgente" : "atencao", texto: `Grupo ${grupo.nome} (${ate.slice(5)}/${ate.slice(0, 4)}): ${t}`, verificadoEm: agora.toISOString() }));
      // mesma data-base (CPC 36, B92–B93): mês fechado numa empresa e aberto em outra
      const fech = await Promise.all([...dados.keys()].map(async (cnpj) => ({ cnpj, f: (await fechadasDe(q, cnpj)).has(ate) })));
      if (fech.some((x) => x.f) && fech.some((x) => !x.f)) lista.push({ chave: `${grupo.id}:data`, tipo: "consolidacao", tenant, nivel: "atencao", texto: `Grupo ${grupo.nome}: ${ate.slice(5)}/${ate.slice(0, 4)} está fechado em ${fech.filter((x) => x.f).length} empresa(s) e aberto em ${fech.filter((x) => !x.f).map((x) => dados.get(x.cnpj)?.nome || x.cnpj).join(", ")} — feche o mês em todas para consolidar na mesma data-base (CPC 36 (R3), B92).`, verificadoEm: agora.toISOString() });
    } catch (e: any) { falhas++; console.error(`Robô da consolidação falhou para o grupo ${grupo.id}:`, e?.message || e); }
  }
  trocarAchados("consolidacao", lista);
  return `${grupos} grupo(s) de empresas consolidado(s) até ${ate.slice(5)}/${ate.slice(0, 4)}; ${lista.filter((a) => a.nivel === "urgente").length} divergência(s) urgente(s); ${lista.length} aviso(s); ${falhas} falha(s).`;
}

// ================================================================================================ BLOCO K DA ECD
/** Preenche só o mapeamento que está VAZIO (nunca troca o que existe nem o que a pessoa ajustou à mão). Puro. */
export function mapearAutomaticoBlocoK(g: GrupoEmpresas, dados: Map<string, DadosEmpresa>): { config: ConfigBlocoK; aplicados: number; detalhe: string[] } {
  const ctl = dados.get(g.controladora); const cfg: ConfigBlocoK = JSON.parse(JSON.stringify(g.blocoK || {}));
  if (!ctl) return { config: cfg, aplicados: 0, detalhe: [] };
  let aplicados = 0; const detalhe: string[] = [];
  for (const m of g.membros) {
    if (m.cnpj === g.controladora) continue; const d = dados.get(m.cnpj); if (!d) continue;
    const atual = cfg.mapa?.[m.cnpj] || {}; const manuais = new Set(cfg.manuais?.[m.cnpj] || []);
    const sug = sugerirMapeamentoBlocoK(ctl.contas, d.contas, atual);
    const novos = Object.entries(sug).filter(([conta]) => !manuais.has(conta) && !atual[conta]);
    if (!novos.length) continue;
    cfg.mapa = { ...(cfg.mapa || {}), [m.cnpj]: { ...atual, ...Object.fromEntries(novos.map(([conta, v]) => [conta, v.conta])) } };
    aplicados += novos.length; detalhe.push(`${d.nome}: ${novos.length} conta(s)`);
  }
  return { config: cfg, aplicados, detalhe };
}
const anoPadraoBlocoK = (agora = new Date()) => Number(hojeBR(agora).slice(0, 4)) - 1;
/** Grupo com investimento da controladora em alguma empresa = demonstração consolidada (o Bloco K é dela). */
export const grupoConsolidado = (g: GrupoEmpresas) => g.membros.some((m) => m.cnpj !== g.controladora && m.contaInvestimento);

export async function roboBlocoK(q: Consultar, agora = new Date(), ws: AcessoWorkspaces = workspacesPadrao): Promise<string> {
  const hoje = hojeBR(agora); const anoAtual = Number(hoje.slice(0, 4));
  const anos = [anoAtual - 1, ...(hoje.slice(5, 7) === "12" ? [anoAtual] : [])]; // ECD do ano anterior; em dezembro já confere o fechamento do ano
  const lista: AchadoGestao[] = []; let grupos = 0, prontos = 0, mapeadas = 0, falhas = 0;
  for (const { tenant, grupo } of await todosGrupos(q)) {
    if (!grupoConsolidado(grupo)) continue;
    grupos++;
    try {
      const dados = await dadosDoGrupo(grupo, ws);
      const auto = mapearAutomaticoBlocoK(grupo, dados);
      let g = grupo;
      if (auto.aplicados) {
        const fresco = await lerGrupo(q, tenant, grupo.id); // relê para não perder o que a pessoa acabou de gravar
        if (fresco) {
          const refeito = mapearAutomaticoBlocoK(fresco, dados);
          if (refeito.aplicados) { g = { ...fresco, blocoK: refeito.config, atualizadoPor: `${NOME_ASSISTENTE} (robô do Bloco K)` }; await gravarGrupo(q, tenant, g); mapeadas += refeito.aplicados; }
          else g = fresco;
        }
      }
      for (const ano of anos) {
        const r = montarBlocoK({ grupo: g, dados, ano });
        const rot = `Grupo ${g.nome} — Bloco K ${ano}`;
        if (r.ok) { prontos++; lista.push({ chave: `${g.id}:${ano}:ok`, tipo: "blocok", tenant, nivel: "aviso", texto: `${rot}: pronto (${r.resumo.linhas} linhas, ${r.resumo.empresas} empresas, ${r.resumo.eliminacoes} eliminação(ões)). Entra sozinho na ECD da controladora em Livros Fiscais & ECD › Gerar arquivo ECD.`, verificadoEm: agora.toISOString() }); }
        r.erros.slice(0, 5).forEach((t, i) => lista.push({ chave: `${g.id}:${ano}:e${i}`, tipo: "blocok", tenant, nivel: "urgente", texto: `${rot}: ${t}`, verificadoEm: agora.toISOString() }));
        r.avisos.filter((t) => /não fecha|não foi encerrado/.test(t)).slice(0, 5).forEach((t, i) => lista.push({ chave: `${g.id}:${ano}:a${i}`, tipo: "blocok", tenant, nivel: "atencao", texto: `${rot}: ${t}`, verificadoEm: agora.toISOString() }));
      }
    } catch (e: any) { falhas++; console.error(`Robô do Bloco K falhou para o grupo ${grupo.id}:`, e?.message || e); }
  }
  trocarAchados("blocok", lista);
  return `${grupos} grupo(s) consolidado(s) conferido(s) (ano ${anos.join(" e ")}); ${prontos} Bloco(s) K pronto(s); ${mapeadas} conta(s) mapeada(s) sozinha(s) para o plano consolidado; ${lista.filter((a) => a.nivel === "urgente").length} pendência(s); ${falhas} falha(s).`;
}

// ================================================================================================ ROTAS
export function registrarRotasGestaoAvancada(app: express.Express, deps: { exigirOrigemNavegador: Mw; exigirSessaoContabil: Mw; consultar: Consultar; buscar?: typeof fetch; workspaces?: AcessoWorkspaces }): void {
  const { exigirOrigemNavegador: origem, exigirSessaoContabil: sessaoMw, consultar: q } = deps;
  const ws = deps.workspaces || workspacesPadrao; const buscar = deps.buscar || fetch;
  const payloadDe = async (cnpj: string) => { const p = await ws.ler(cnpj); if (!p) throw Object.assign(new Error("Empresa sem escrituração no Contábil."), { status: 404 }); return p; };
  const anoDe = (v: unknown, padrao: number) => { const n = Number(v); return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : padrao; };

  // ---------- ORÇAMENTO
  app.get("/api/workspaces/:cnpj/orcamento", sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, false); if (!a) return;
    try {
      const hoje = hojeBR(); const ano = anoDe(req.query.ano, Number(hoje.slice(0, 4)));
      const mes = /^(0[1-9]|1[0-2])$/.test(String(req.query.mes || "")) ? String(req.query.mes) : (ano < Number(hoje.slice(0, 4)) ? "12" : mesAnteriorDe(hoje.slice(0, 7)).startsWith(String(ano)) ? mesAnteriorDe(hoje.slice(0, 7)).slice(5) : hoje.slice(5, 7));
      const o = await lerOrcamento(q, a.cnpj, ano);
      const comparacao = o ? compararDaEmpresa(o, await payloadDe(a.cnpj), mes) : null;
      return res.json({ sucesso: true, ano, mes, orcamento: o, comparacao, anos: await anosComOrcamento(q, a.cnpj), baseSugerida: baseAtePadrao(ano, hoje), avisos: achadosGestaoAvancada({ cnpjs: [a.cnpj], tipo: "orcamento" }) });
    } catch (e) { return erro(res, e, "Não foi possível ler o orçamento."); }
  });
  app.post("/api/workspaces/:cnpj/orcamento/montar", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const hoje = hojeBR(); const ano = anoDe(req.body?.ano, Number(hoje.slice(0, 4)) + 1);
      const p = await payloadDe(a.cnpj); const anterior = await lerOrcamento(q, a.cnpj, ano);
      if (anterior && req.body?.refazer !== true) return res.status(409).json({ sucesso: false, existe: true, motivo: `Já existe o orçamento de ${ano}. Para refazer pelo realizado (mantendo o que você digitou), use Refazer pelo realizado.` });
      const baseAte = COMP.test(String(req.body?.baseAte || "")) ? String(req.body.baseAte) : baseAtePadrao(ano, hoje);
      const bp = pctParaBp(req.body?.ajusteGeralPct);
      const o = montarOrcamento({ cnpj: a.cnpj, ano, contas: contasDe(p), lancamentos: lancDe(p), baseAte, ajusteGeralBp: bp ?? undefined, ajustes: ajustesDe(p), autor: a.sessao.login, anterior });
      if (!o.linhas.length) return res.status(422).json({ sucesso: false, motivo: `Não há lançamento aprovado em conta de resultado entre ${o.baseDe} e ${o.baseAte} para montar o orçamento.` });
      await gravarOrcamento(q, o);
      const tot = (g: string) => o.linhas.filter((l) => l.grupo === g).reduce((t, l) => t + Object.values(l.valores).reduce((s, v) => s + v, 0), 0);
      return res.json({ sucesso: true, orcamento: o, mensagem: `Orçamento de ${ano} ${anterior ? "refeito" : "montado"} pelo realizado de ${o.baseDe.slice(5)}/${o.baseDe.slice(0, 4)} a ${o.baseAte.slice(5)}/${o.baseAte.slice(0, 4)}${o.ajusteGeralBp ? ` com ajuste de ${(o.ajusteGeralBp / 100).toString().replace(".", ",")}%` : ""}: receitas ${brl(tot("receita"))}, custos e despesas ${brl(tot("despesa"))}, ${o.linhas.length} conta(s).${anterior ? " O que você tinha digitado foi mantido." : ""}` });
    } catch (e) { return erro(res, e, "Não foi possível montar o orçamento."); }
  });
  app.post("/api/workspaces/:cnpj/orcamento/ajustar", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const ano = anoDe(req.body?.ano, 0); const o = ano ? await lerOrcamento(q, a.cnpj, ano) : null;
      if (!o) return res.status(404).json({ sucesso: false, motivo: "Monte o orçamento do ano primeiro." });
      const b = req.body || {};
      const m: Parameters<typeof ajustarOrcamento>[1] = {};
      if (b.ajusteGeralPct !== undefined) { const v = pctParaBp(b.ajusteGeralPct); if (v === null) return res.status(422).json({ sucesso: false, motivo: "Ajuste geral inválido (ex.: 5 ou -3,5)." }); m.ajusteGeralBp = v; }
      if (b.limiteDesvioPct !== undefined) { const v = pctParaBp(b.limiteDesvioPct); if (v === null || v < 0) return res.status(422).json({ sucesso: false, motivo: "Limite de desvio inválido." }); m.limiteDesvioBp = v; }
      if (b.valorMinimoDesvio !== undefined) { const v = centavosDe(b.valorMinimoDesvio); if (v === null || v < 0) return res.status(422).json({ sucesso: false, motivo: "Valor mínimo inválido." }); m.valorMinimoDesvioCentavos = v; }
      if (b.conta) {
        m.conta = String(b.conta);
        if (b.ajusteContaPct === null || b.ajusteContaPct === "") m.ajusteContaBp = null; else if (b.ajusteContaPct !== undefined) { const v = pctParaBp(b.ajusteContaPct); if (v === null) return res.status(422).json({ sucesso: false, motivo: "Ajuste da conta inválido." }); m.ajusteContaBp = v; }
        if (Array.isArray(b.meses)) m.meses = b.meses.map((x: unknown) => String(x).padStart(2, "0"));
        if (b.valor !== undefined) { const v = centavosDe(b.valor); if (v === null) return res.status(422).json({ sucesso: false, motivo: "Valor inválido (ex.: 12.500,00)." }); m.valorCentavos = v; }
        if (b.limparDigitado === true) m.limparDigitado = true;
      }
      let novo = ajustarOrcamento(o, m, a.sessao.login);
      if (b.aprovar === true) novo = { ...novo, situacao: "aprovado", aprovadoPor: a.sessao.login, aprovadoEm: new Date().toISOString() };
      if (b.aprovar === false) novo = { ...novo, situacao: "proposto" };
      await gravarOrcamento(q, novo);
      return res.json({ sucesso: true, orcamento: novo, mensagem: b.aprovar === true ? `Orçamento de ${ano} aprovado.` : "Orçamento ajustado." });
    } catch (e) { return erro(res, e, "Não foi possível ajustar o orçamento."); }
  });
  app.get("/api/workspaces/:cnpj/orcamento/relatorio", sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, false); if (!a) return;
    try {
      const ano = anoDe(req.query.ano, 0); const mes = String(req.query.mes || "");
      const o = ano ? await lerOrcamento(q, a.cnpj, ano) : null;
      if (!o || !/^(0[1-9]|1[0-2])$/.test(mes)) return res.status(404).json({ sucesso: false, motivo: "Escolha o ano (com orçamento) e o mês." });
      const p = await payloadDe(a.cnpj); const c = compararDaEmpresa(o, p, mes); const nome = nomeDe(p, a.cnpj);
      const texto = textoResumoOrcamento(nome, c);
      return res.json({ sucesso: true, html: htmlRelatorioOrcamento(nome, a.cnpj, o, c), texto, whatsapp: linkWhatsApp(p?.empresa?.whatsapp || p?.empresa?.telefone, texto), numeroCadastrado: Boolean(String(p?.empresa?.whatsapp || "").replace(/\D/g, "")), comparacao: c, nomeArquivo: `orcamento-x-realizado-${a.cnpj}-${ano}-${mes}.html` });
    } catch (e) { return erro(res, e, "Não foi possível montar o relatório."); }
  });

  // ---------- MOEDA ESTRANGEIRA
  app.get("/api/workspaces/:cnpj/moeda", sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, false); if (!a) return;
    try {
      const p = await payloadDe(a.cnpj); const ops = await listarOperacoesMoeda(q, a.cnpj);
      const cfg: ConfigMoeda = (await lerConfigMoeda(q, a.cnpj)) || { regimeFiscal: "caixa", ...(() => { const s = sugerirContasVariacao(contasDe(p)); return { ...(s.ativa ? { contaVariacaoAtiva: s.ativa } : {}), ...(s.passiva ? { contaVariacaoPassiva: s.passiva } : {}) }; })() };
      const hoje = hojeBR(); const ateComp = COMP.test(String(req.query.ate || "")) ? String(req.query.ate) : mesAnteriorDe(hoje.slice(0, 7)); // mês em curso ainda não tem PTAX de fechamento
      const cot = new Map<string, CotacaoPtax[]>();
      for (const m of new Set(ops.map((o) => o.moeda))) cot.set(m, await lerCotacoes(q, m, somarDias(ops.filter((o) => o.moeda === m).map((o) => o.data).sort()[0], -10), hoje));
      const operacoes = ops.map((op) => {
        const v = variacaoPorMes(op, cot.get(op.moeda) || [], ateComp); const ult = v.meses[v.meses.length - 1];
        return { ...op, valorReaisInicial: op.taxa4 ? converter(op.valorMoeda, op.taxa4) : null, saldoMoeda: op.valorMoeda - op.liquidacoes.reduce((t, l) => t + l.valorMoeda, 0), saldoReais: ult?.saldoReaisFim ?? null, pendencias: v.pendencias, meses: v.meses.map((m) => ({ competencia: m.competencia, contabil: m.contabilCentavos, ativa: m.ativaCentavos, passiva: m.passivaCentavos, fiscal: fiscalDoMes(m, cfg.regimeFiscal), taxaFechamento: m.taxaFechamento4 ? taxaTexto(m.taxaFechamento4) : null, taxaData: m.taxaFechamentoData || null })) };
      });
      const ultimas: Record<string, CotacaoPtax | null> = {};
      for (const m of new Set(["USD", "EUR", ...ops.map((o) => o.moeda)])) ultimas[m] = cotacaoAte(cot.get(m) || await lerCotacoes(q, m, somarDias(hoje, -15), hoje), hoje);
      return res.json({ sucesso: true, config: cfg, operacoes, ultimasCotacoes: ultimas, moedas: MOEDAS_COMUNS, avisos: [...achadosGestaoAvancada({ cnpjs: [a.cnpj], tipo: "moeda" }), ...achadosGestaoAvancada({ tipo: "ptax" })], fonte: FONTE_MOEDA, aConfirmar: A_CONFIRMAR_MOEDA });
    } catch (e) { return erro(res, e, "Não foi possível ler a moeda estrangeira."); }
  });
  app.post("/api/workspaces/:cnpj/moeda/config", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const p = await payloadDe(a.cnpj); const analiticas = new Set(contasDe(p).filter((c) => c.tipo === "analitica").map((c) => c.codigo));
      const atual = (await lerConfigMoeda(q, a.cnpj)) || { regimeFiscal: "caixa" as const };
      const novo: ConfigMoeda = { ...atual };
      for (const k of ["contaVariacaoAtiva", "contaVariacaoPassiva"] as const) if (req.body?.[k] !== undefined) { const v = String(req.body[k] || "").trim(); if (v && !analiticas.has(v)) return res.status(422).json({ sucesso: false, motivo: `A conta ${v} não é analítica no plano.` }); if (v) novo[k] = v; else delete novo[k]; }
      if (req.body?.regimeFiscal === "caixa" || req.body?.regimeFiscal === "competencia") { novo.regimeFiscal = req.body.regimeFiscal; novo.regimeDesde = COMP.test(String(req.body?.regimeDesde || "")) ? String(req.body.regimeDesde) : `${hojeBR().slice(0, 4)}-01`; }
      if (req.body?.observacao !== undefined) novo.observacao = String(req.body.observacao).slice(0, 300);
      await gravarConfigMoeda(q, a.cnpj, novo);
      return res.json({ sucesso: true, config: novo, mensagem: "Configuração da moeda estrangeira gravada." });
    } catch (e) { return erro(res, e, "Não foi possível gravar a configuração."); }
  });
  /** Cotação PTAX de uma data (busca no Banco Central se ainda não estiver guardada). */
  app.get("/api/contabil/ptax", sessaoMw, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!sessaoDaRequisicaoContabil(req)) return res.status(401).json({ sucesso: false, motivo: "Entre no sistema." });
    try {
      const moeda = String(req.query.moeda || "USD").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3); const data = String(req.query.data || hojeBR());
      if (moeda.length !== 3 || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(422).json({ sucesso: false, motivo: "Informe a moeda (USD) e a data." });
      const lista = await garantirCotacoes(q, moeda, somarDias(data, -10), data, buscar);
      const c = cotacaoAte(lista, data);
      return c ? res.json({ sucesso: true, cotacao: c, compra: taxaTexto(c.compra4), venda: taxaTexto(c.venda4), observacao: c.data !== data ? `Sem PTAX em ${data.split("-").reverse().join("/")}: usada a de ${c.data.split("-").reverse().join("/")} (última publicada antes).` : "" }) : res.status(404).json({ sucesso: false, motivo: "O Banco Central não publicou PTAX para essa moeda nesse período." });
    } catch (e: any) { return res.status(503).json({ sucesso: false, motivo: `Não consegui falar com o Banco Central agora (${e?.message || e}). Informe a taxa manualmente ou tente de novo.` }); }
  });
  app.post("/api/workspaces/:cnpj/moeda/operacoes", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const p = await payloadDe(a.cnpj); const analiticas = new Set(contasDe(p).filter((c) => c.tipo === "analitica").map((c) => c.codigo));
      const atual = req.body?.id ? await lerOperacaoMoeda(q, a.cnpj, String(req.body.id)) : null;
      const taxaDigitada = req.body?.taxa !== undefined && req.body?.taxa !== "" ? taxaDeNumero(req.body.taxa) : null;
      if (req.body?.taxa !== undefined && req.body?.taxa !== "" && !taxaDigitada) return res.status(422).json({ sucesso: false, motivo: "Taxa inválida (ex.: 5,4321)." });
      const valorMoeda = req.body?.valorMoeda !== undefined ? centavosDe(req.body.valorMoeda) : atual?.valorMoeda;
      let op = validarOperacao({ ...(atual || {}), ...req.body, id: atual?.id || `ME-${crypto.randomUUID()}`, valorMoeda, liquidacoes: atual?.liquidacoes || [], ...(taxaDigitada ? { taxa4: taxaDigitada, taxaFonte: "manual" } : req.body?.taxa === "" ? { taxa4: undefined } : {}) }, analiticas);
      op = { ...op, criadoEm: atual?.criadoEm || new Date().toISOString(), criadoPor: atual?.criadoPor || a.sessao.login, atualizadoPor: a.sessao.login };
      let aviso = "";
      if (!op.taxa4) {
        try { const p2 = preencherTaxas(op, await garantirCotacoes(q, op.moeda, somarDias(op.data, -10), op.data, buscar)); op = p2.op; if (op.taxaDataUsada && op.taxaDataUsada !== op.data) aviso = ` Sem PTAX no dia: usei a de ${op.taxaDataUsada.split("-").reverse().join("/")}.`; }
        catch { aviso = " Não consegui buscar a PTAX agora; o robô busca sozinho e preenche a taxa."; }
      }
      await gravarOperacaoMoeda(q, a.cnpj, op);
      // lançamento inicial (opcional): pela taxa da data, PENDENTE DE APROVAÇÃO
      let r: any = null;
      if (!atual && op.contaContrapartida && op.taxa4) {
        const valor = converter(op.valorMoeda, op.taxa4);
        r = await ws.alterar(a.cnpj, (pl, { fechadas }) => {
          if (fechadas.has(op.data.slice(0, 7))) throw new ErroAlteracaoWorkspace(409, `A competência ${op.data.slice(0, 7)} está fechada: a operação foi gravada, mas o lançamento inicial não.`);
          const contas = contasDe(pl); const nome = (c: string) => contas.find((x) => x.codigo === c)?.descricao || c;
          const deb = op.tipo === "direito" ? op.contaPatrimonial : op.contaContrapartida!, cre = op.tipo === "direito" ? op.contaContrapartida! : op.contaPatrimonial;
          const l: LancamentoContabil = { id: `ME-INI-${op.id}`.slice(0, 64), data: op.data, competencia: op.data.slice(0, 7), contaDebitoCodigo: deb, contaDebitoNome: nome(deb), contaCreditoCodigo: cre, contaCreditoNome: nome(cre), valor: valor / 100, historico: `${op.descricao} — ${(op.valorMoeda / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} ${op.moeda} x ${taxaTexto(op.taxa4)} (${op.taxaFonte === "ptax" ? `PTAX ${ladoPadrao(op)} de ${String(op.taxaDataUsada || op.data).split("-").reverse().join("/")}` : "taxa informada"})`.slice(0, 240), origem: "Manual", documentoRef: `MOEDA:${op.id}:INI`, statusManual: "pendente_aprovacao" };
          if (lancDe(pl).some((x) => x.id === l.id)) return { payload: null, resultado: l };
          return { payload: { ...pl, lancamentos: [...lancDe(pl), l] }, resultado: l };
        }, { userId: a.sessao.userId, login: a.sessao.login });
      }
      const msg = `Operação ${atual ? "atualizada" : "gravada"}: ${(op.valorMoeda / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} ${op.moeda}${op.taxa4 ? ` x ${taxaTexto(op.taxa4)} = ${brl(converter(op.valorMoeda, op.taxa4))}` : " (sem taxa ainda)"}.${aviso}${r ? " O lançamento inicial foi para aprovação." : ""}`;
      return res.json(r ? respostaAlteracao(r, { operacao: op, mensagem: msg }) : { sucesso: true, operacao: op, mensagem: msg });
    } catch (e) { return erro(res, e, "Não foi possível gravar a operação."); }
  });
  app.post("/api/workspaces/:cnpj/moeda/operacoes/:id/liquidacao", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const op = await lerOperacaoMoeda(q, a.cnpj, String(req.params.id));
      if (!op) return res.status(404).json({ sucesso: false, motivo: "Operação não encontrada." });
      const data = String(req.body?.data || ""); const valorMoeda = centavosDe(req.body?.valorMoeda);
      const saldo = op.valorMoeda - op.liquidacoes.reduce((t, l) => t + l.valorMoeda, 0);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || data < op.data || !valorMoeda || valorMoeda <= 0) return res.status(422).json({ sucesso: false, motivo: "Informe a data (depois da operação) e o valor recebido/pago em moeda estrangeira." });
      if (valorMoeda > saldo) return res.status(422).json({ sucesso: false, motivo: `O valor passa do saldo em aberto (${(saldo / 100).toFixed(2).replace(".", ",")} ${op.moeda}).` });
      const taxa = req.body?.taxa ? taxaDeNumero(req.body.taxa) : null;
      let novo: OperacaoMoeda = { ...op, liquidacoes: [...op.liquidacoes, { id: `LQ-${crypto.randomUUID()}`, data, valorMoeda, ...(taxa ? { taxa4: taxa, taxaFonte: "manual" as const } : {}) }], atualizadoPor: a.sessao.login };
      if (!taxa) { try { novo = preencherTaxas(novo, await garantirCotacoes(q, op.moeda, somarDias(data, -10), data, buscar)).op; } catch { /* o robô preenche depois */ } }
      await gravarOperacaoMoeda(q, a.cnpj, novo);
      const l = novo.liquidacoes[novo.liquidacoes.length - 1];
      return res.json({ sucesso: true, operacao: novo, mensagem: `Liquidação registrada: ${(valorMoeda / 100).toFixed(2).replace(".", ",")} ${op.moeda}${l.taxa4 ? ` x ${taxaTexto(l.taxa4)} = ${brl(converter(valorMoeda, l.taxa4))}` : " (taxa: o robô busca a PTAX)"}. A variação cambial dela sai no fechamento do mês, para aprovação.` });
    } catch (e) { return erro(res, e, "Não foi possível registrar a liquidação."); }
  });
  app.delete("/api/workspaces/:cnpj/moeda/operacoes/:id", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const n = await excluirOperacaoMoeda(q, a.cnpj, String(req.params.id));
      return n ? res.json({ sucesso: true, mensagem: "Operação excluída (só esta). Os lançamentos já gravados no Diário continuam; os pendentes você rejeita em Aprovar lançamentos." }) : res.status(404).json({ sucesso: false, motivo: "Operação não encontrada." });
    } catch (e) { return erro(res, e, "Não foi possível excluir."); }
  });
  /** Fechamento da variação cambial agora (o mesmo do robô): prepara os lançamentos dos meses completos para aprovação. */
  app.post("/api/workspaces/:cnpj/moeda/fechamento", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const ultimoCompleto = mesAnteriorDe(hojeBR().slice(0, 7));
      const ate = COMP.test(String(req.body?.competencia || "")) && String(req.body.competencia) <= ultimoCompleto ? String(req.body.competencia) : ultimoCompleto;
      for (const m of new Set((await listarOperacoesMoeda(q, a.cnpj)).map((o) => o.moeda))) await garantirCotacoes(q, m, `${ate}-01`, ultimoDiaDoMes(ate), buscar).catch(() => undefined);
      const r = await processarMoedaEmpresa(q, a.cnpj, ate, ws, { userId: a.sessao.userId, login: a.sessao.login });
      const msg = `${r.preparados ? `${r.preparados} lançamento(s) de variação cambial preparado(s) para aprovação` : "Nenhuma variação nova a preparar"}${r.atualizados ? `; ${r.atualizados} atualizado(s)` : ""} até ${ate.slice(5)}/${ate.slice(0, 4)}.${r.avisos.length ? ` Atenção: ${r.avisos.slice(0, 3).join(" ")}` : ""}`;
      return res.json(r.dados ? respostaAlteracao({ dados: r.dados, versao: r.versao ?? null, atualizadoEm: r.atualizadoEm ?? null }, { mensagem: msg, avisos: r.avisos }) : { sucesso: true, mensagem: msg, avisos: r.avisos });
    } catch (e) { return erro(res, e, "Não foi possível fazer o fechamento da variação cambial."); }
  });

  // ---------- CONSOLIDAÇÃO (grupos por escritório)
  const sessaoGrupo = (req: express.Request, res: express.Response) => {
    res.setHeader("Cache-Control", "no-store");
    const s = sessaoDaRequisicaoContabil(req); if (!s) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema." }); return null; }
    return { sessao: s, tenant: tenantDe(s), cnpjs: s.cnpjs.map(normalizarCnpjAcesso) };
  };
  app.get("/api/contabil/grupos", sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try { return res.json({ sucesso: true, grupos: await listarGrupos(q, a.tenant), avisos: [...achadosGestaoAvancada({ tenant: a.tenant, tipo: "consolidacao" }), ...achadosGestaoAvancada({ tenant: a.tenant, tipo: "blocok" }).filter((x) => x.nivel !== "aviso")], fonte: FONTE_CONSOLIDACAO, aConfirmar: A_CONFIRMAR_CONSOLIDACAO }); }
    catch (e) { return erro(res, e, "Não foi possível ler os grupos."); }
  });
  app.post("/api/contabil/grupos", origem, sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try {
      const atual = req.body?.id ? await lerGrupo(q, a.tenant, String(req.body.id)) : null;
      const g = validarGrupo({ ...(atual || {}), ...req.body, id: atual?.id || `GR-${crypto.randomUUID()}` }, a.cnpjs);
      const salvo: GrupoEmpresas = { ...g, criadoEm: atual?.criadoEm || new Date().toISOString(), criadoPor: atual?.criadoPor || a.sessao.login, atualizadoPor: a.sessao.login };
      await gravarGrupo(q, a.tenant, salvo);
      return res.json({ sucesso: true, grupo: salvo, mensagem: `Grupo ${salvo.nome} ${atual ? "atualizado" : "criado"} com ${new Set([salvo.controladora, ...salvo.membros.map((m) => m.cnpj)]).size} empresa(s) e ${salvo.intercompanhia.length} par(es) de contas intercompanhia.` });
    } catch (e) { return erro(res, e, "Não foi possível gravar o grupo."); }
  });
  app.delete("/api/contabil/grupos/:id", origem, sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try { const n = await excluirGrupo(q, a.tenant, String(req.params.id)); return n ? res.json({ sucesso: true, mensagem: "Grupo excluído (só a configuração da consolidação; as empresas e os lançamentos continuam)." }) : res.status(404).json({ sucesso: false, motivo: "Grupo não encontrado." }); }
    catch (e) { return erro(res, e, "Não foi possível excluir o grupo."); }
  });
  app.get("/api/contabil/grupos/:id/sugestoes", sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try {
      const g = await lerGrupo(q, a.tenant, String(req.params.id)); if (!g) return res.status(404).json({ sucesso: false, motivo: "Grupo não encontrado." });
      const dados = await dadosDoGrupo(g, ws, a.cnpjs);
      return res.json({ sucesso: true, sugestoes: sugerirContasIntercompanhia([...dados.values()]), contas: Object.fromEntries([...dados.values()].map((d) => [d.cnpj, d.contas.filter((c) => c.tipo === "analitica").map((c) => ({ codigo: c.codigo, descricao: c.descricao }))])) });
    } catch (e) { return erro(res, e, "Não foi possível sugerir as contas."); }
  });
  // ---------- BLOCO K DA ECD (escrituração consolidada; vai dentro da ECD da controladora)
  app.get("/api/contabil/grupos/:id/bloco-k", sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try {
      const g = await lerGrupo(q, a.tenant, String(req.params.id)); if (!g) return res.status(404).json({ sucesso: false, motivo: "Grupo não encontrado." });
      const ano = anoDe(req.query.ano, anoPadraoBlocoK());
      let naturezaPorGrupo: Record<string, any> = {};
      try { const n = JSON.parse(String(req.query.naturezas || "{}")); if (n && typeof n === "object" && !Array.isArray(n)) naturezaPorGrupo = Object.fromEntries(Object.entries(n).filter(([, v]) => /^(01|02|03|04|05|09)$/.test(String(v)))); } catch { /* sem naturezas manuais */ }
      const dados = await dadosDoGrupo(g, ws, a.cnpjs);
      const r = montarBlocoK({ grupo: g, dados, ano, naturezaPorGrupo });
      const ctl = dados.get(g.controladora);
      return res.json({ sucesso: true, ano, grupo: { id: g.id, nome: g.nome, controladora: g.controladora, consolidado: grupoConsolidado(g) }, resultado: r,
        contasConsolidadas: (ctl?.contas || []).filter((c) => c.tipo === "analitica").map((c) => ({ codigo: c.codigo, descricao: c.descricao })),
        config: g.blocoK || {}, avisosRobo: achadosGestaoAvancada({ tenant: a.tenant, tipo: "blocok" }).filter((x) => x.chave.startsWith(`${g.id}:`)), nomeArquivo: `bloco-k-${g.id}-${ano}.txt`, fonte: FONTE_BLOCO_K, aConfirmar: A_CONFIRMAR_BLOCO_K });
    } catch (e) { return erro(res, e, "Não foi possível montar o Bloco K."); }
  });
  app.post("/api/contabil/grupos/:id/bloco-k/mapear", origem, sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try {
      const g = await lerGrupo(q, a.tenant, String(req.params.id)); if (!g) return res.status(404).json({ sucesso: false, motivo: "Grupo não encontrado." });
      const b = req.body || {}; let cfg: ConfigBlocoK = JSON.parse(JSON.stringify(g.blocoK || {})); const feitos: string[] = [];
      const dados = await dadosDoGrupo(g, ws, a.cnpjs);
      const ctl = dados.get(g.controladora); const analitica = (c: unknown) => !!ctl?.contas.some((x) => x.codigo === String(c) && x.tipo === "analitica");
      if (b.automatico === true) { const r = mapearAutomaticoBlocoK({ ...g, blocoK: cfg }, dados); cfg = r.config; feitos.push(r.aplicados ? `${r.aplicados} conta(s) mapeada(s) pela sugestão (${r.detalhe.join("; ")})` : "nenhuma conta nova para mapear pela sugestão"); }
      if (b.cnpj && b.conta !== undefined) {
        const cnpj = normalizarCnpjAcesso(b.cnpj); const conta = String(b.conta).trim(); const destino = String(b.destino ?? "").trim();
        if (cnpj === g.controladora || !g.membros.some((m) => m.cnpj === cnpj)) throw Object.assign(new Error("Escolha uma empresa do grupo (a controladora já usa o próprio plano)."), { status: 422 });
        if (!dados.get(cnpj)?.contas.some((x) => x.codigo === conta && x.tipo === "analitica")) throw Object.assign(new Error(`A conta ${conta} não é analítica no plano da empresa.`), { status: 422 });
        if (destino && !analitica(destino)) throw Object.assign(new Error(`A conta ${destino} não é analítica no plano da controladora (plano consolidado).`), { status: 422 });
        const m = { ...(cfg.mapa?.[cnpj] || {}) }; if (destino) m[conta] = destino; else delete m[conta];
        cfg.mapa = { ...(cfg.mapa || {}), [cnpj]: m };
        cfg.manuais = { ...(cfg.manuais || {}), [cnpj]: [...new Set([...(cfg.manuais?.[cnpj] || []), conta])] };
        feitos.push(destino ? `conta ${conta} → ${destino}` : `mapeamento da conta ${conta} retirado`);
      }
      if (b.contaNaoControladores !== undefined) { const c = String(b.contaNaoControladores || "").trim(); if (c && !analitica(c)) throw Object.assign(new Error(`A conta ${c} não é analítica no plano da controladora.`), { status: 422 }); if (c) cfg.contaNaoControladores = c; else delete cfg.contaNaoControladores; feitos.push(c ? `não controladores na conta ${c}` : "conta de não controladores retirada"); }
      if (b.lnr !== undefined) {
        const l = sanitizarConfigBlocoK({ lnr: b.lnr }).lnr;
        if (l && (!analitica(l.contaEstoque) || !analitica(l.contaCusto) || !g.membros.some((m) => m.cnpj === l.cnpj))) throw Object.assign(new Error("Lucro não realizado: escolha uma empresa do grupo e contas analíticas do plano consolidado."), { status: 422 });
        if (l) cfg.lnr = l; else delete cfg.lnr; feitos.push(l ? "lucro não realizado nos estoques configurado" : "configuração do lucro não realizado retirada");
      }
      if (b.eventos !== undefined) { const ev = sanitizarConfigBlocoK({ eventos: b.eventos }).eventos; if (ev?.length) cfg.eventos = ev; else delete cfg.eventos; feitos.push(`${ev?.length || 0} evento(s) societário(s)`); }
      if (!feitos.length) return res.status(422).json({ sucesso: false, motivo: "Nada para gravar." });
      const salvo: GrupoEmpresas = { ...g, blocoK: sanitizarConfigBlocoK(cfg), atualizadoPor: a.sessao.login };
      await gravarGrupo(q, a.tenant, salvo);
      return res.json({ sucesso: true, grupo: salvo, mensagem: `Bloco K do grupo ${g.nome}: ${feitos.join("; ")}.` });
    } catch (e) { return erro(res, e, "Não foi possível gravar o mapeamento do Bloco K."); }
  });
  app.get("/api/contabil/grupos/:id/consolidar", sessaoMw, async (req, res) => {
    const a = sessaoGrupo(req, res); if (!a) return;
    try {
      const g = await lerGrupo(q, a.tenant, String(req.params.id)); if (!g) return res.status(404).json({ sucesso: false, motivo: "Grupo não encontrado." });
      const ate = COMP.test(String(req.query.ate || "")) ? String(req.query.ate) : mesAnteriorDe(hojeBR().slice(0, 7));
      const de = COMP.test(String(req.query.de || "")) && String(req.query.de) <= ate ? String(req.query.de) : `${ate.slice(0, 4)}-01`;
      const c = consolidarGrupo(g, await dadosDoGrupo(g, ws, a.cnpjs), de, ate);
      const texto = `Demonstrações ${c.tipo === "combinada" ? "combinadas" : "consolidadas"} — ${g.nome} — ${ate.slice(5)}/${ate.slice(0, 4)}\nAtivo total: ${brl(c.balanco.ativoTotal)}\nPassivo: ${brl(c.balanco.passivoCirculante + c.balanco.passivoNaoCirculante)}\nPatrimônio líquido: ${brl(c.balanco.plTotal)}${c.balanco.naoControladores ? ` (não controladores ${brl(c.balanco.naoControladores)})` : ""}\nReceita líquida (${de.slice(5)}/${de.slice(0, 4)} a ${ate.slice(5)}/${ate.slice(0, 4)}): ${brl(c.dre.receitaLiquida)}\nLucro líquido: ${brl(c.dre.lucroLiquido)}\nEliminações entre as empresas: ${brl(c.eliminacoes.reduce((t, e) => t + e.valorCentavos, 0))}.`;
      return res.json({ sucesso: true, consolidado: c, html: htmlRelatorioConsolidado(c), texto, whatsapp: linkWhatsApp("", texto), nomeArquivo: `consolidado-${g.id}-${ate}.html` });
    } catch (e) { return erro(res, e, "Não foi possível consolidar o grupo."); }
  });
}
