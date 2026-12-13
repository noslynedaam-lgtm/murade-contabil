// Orçamento previsto x realizado (gestão do Contábil, todos os escritórios).
// A Murad monta o orçamento do ano por empresa a partir do REALIZADO dos últimos 12 meses (lançamentos aprovados das contas de
// resultado), mês a mês, com um ajuste em % que a pessoa pode mudar no geral, por conta ou célula a célula (conta × mês).
// O robô compara todo mês o previsto com o realizado e avisa os desvios relevantes.
// NÃO é obrigação legal: é ferramenta gerencial. O limite de desvio "relevante" é parâmetro do escritório (padrão 10% e
// R$ 1.000,00), não regra de lei — a pessoa muda na tela.
// Tudo em centavos inteiros; percentuais em pontos-base (10000 = 100%). Arredondamento: meio centavo para longe do zero.
import type { ContaPlano, LancamentoContabil } from "../types";
import { gerarRelatoriosContabeis, ehTransporteHistorico } from "./livrosContabeis";
import { mapaCategorias, mesAnteriorDe, ROTULO_CATEGORIA, type CategoriaDemonstracao } from "./demonstracoesAvancadas";

export const MESES = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"] as const;
export type Mes = typeof MESES[number];
const NOME_MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const nomeMes = (mm: string) => NOME_MES[Number(mm) - 1] || mm;

/** (a × b) ÷ c com inteiros grandes e arredondamento de meio para longe do zero. */
export function mulDivArred(a: number, b: number, c: number): number {
  if (!c) throw new Error("divisão por zero");
  const A = BigInt(Math.round(a)), B = BigInt(Math.round(b)), C = BigInt(Math.round(c));
  const p = A * B; const neg = (p < 0n) !== (C < 0n);
  const ap = p < 0n ? -p : p, ac = C < 0n ? -C : C;
  const qd = ap / ac, r = ap % ac;
  const q = r * 2n >= ac ? qd + 1n : qd;
  const v = Number(neg ? -q : q);
  return v === 0 ? 0 : v;
}

export const GRUPO_RECEITA: CategoriaDemonstracao[] = ["receita_bruta", "receita_financeira", "outras_receitas"];
export const GRUPO_DESPESA: CategoriaDemonstracao[] = ["deducao", "custo", "despesa", "depreciacao", "despesa_financeira", "tributos_lucro"];
export type GrupoOrcamento = "receita" | "despesa";
export const grupoDaCategoria = (c: CategoriaDemonstracao | undefined): GrupoOrcamento | null => (c && GRUPO_RECEITA.includes(c) ? "receita" : c && GRUPO_DESPESA.includes(c) ? "despesa" : null);

export interface LinhaOrcamento {
  conta: string; descricao: string; grupo: GrupoOrcamento; categoria: CategoriaDemonstracao;
  /** Realizado do mês equivalente na base (12 meses), em centavos (receita: crédito − débito; despesa: débito − crédito). */
  base: Record<string, number>;
  /** Ajuste desta conta em pontos-base (sobrepõe o geral). */
  ajusteBp?: number;
  /** Valor previsto de cada mês do ano do orçamento. */
  valores: Record<string, number>;
  /** Células que a pessoa digitou: nunca são recalculadas pelo robô nem pela Murad. */
  editados?: Record<string, true>;
}
export interface Orcamento {
  cnpj: string; ano: number; situacao: "proposto" | "aprovado";
  baseDe: string; baseAte: string; ajusteGeralBp: number;
  /** Desvio relevante: |realizado − previsto| ≥ valor mínimo E ≥ limite % do previsto (parâmetros do escritório). */
  limiteDesvioBp: number; valorMinimoDesvioCentavos: number;
  linhas: LinhaOrcamento[];
  criadoEm: string; criadoPor: string; atualizadoEm?: string; atualizadoPor?: string; aprovadoPor?: string; aprovadoEm?: string;
}
export const LIMITE_DESVIO_PADRAO_BP = 1000; // 10% — parâmetro gerencial padrão, a pessoa muda
export const VALOR_MINIMO_DESVIO_PADRAO = 100_000; // R$ 1.000,00 — idem

const semEnc = (ls: LancamentoContabil[]) => ls.filter((l) => l?.tipoEspecial !== "encerramento" && !ehTransporteHistorico(l));

/** Realizado por conta de resultado e competência (AAAA-MM), só lançamentos aprovados e válidos, fora o encerramento do resultado. */
export function realizadoPorContaMes(contas: ContaPlano[], lancamentos: LancamentoContabil[], de: string, ate: string, ajustes?: Record<string, string>): Map<string, Map<string, number>> {
  const cats = mapaCategorias(contas, ajustes);
  const saida = new Map<string, Map<string, number>>();
  const somar = (conta: string, comp: string, v: number) => { if (!saida.has(conta)) saida.set(conta, new Map()); const m = saida.get(conta)!; m.set(comp, (m.get(comp) ?? 0) + v); };
  for (const v of gerarRelatoriosContabeis(contas, semEnc(lancamentos), "todos").validos) {
    const comp = v.dataISO.slice(0, 7); if (comp < de || comp > ate) continue;
    for (const [conta, lado] of [[v.debito, "D"], [v.credito, "C"]] as const) {
      const g = grupoDaCategoria(cats.get(conta.codigo)); if (!g) continue;
      // receita cresce no crédito; despesa cresce no débito
      somar(conta.codigo, comp, (g === "receita") === (lado === "C") ? v.valorCentavos : -v.valorCentavos);
    }
  }
  return saida;
}

/** Os 12 meses que terminam em `ate` (AAAA-MM), do mais antigo ao mais novo. */
export function dozeMesesAte(ate: string): string[] { const m: string[] = []; let c = ate; for (let i = 0; i < 12; i++) { m.unshift(c); c = mesAnteriorDe(c); } return m; }

/** Base padrão para o orçamento do `ano`: os 12 meses completos que terminam no mês anterior a `hoje` (nunca depois de dez do ano anterior). */
export function baseAtePadrao(ano: number, hoje: string): string {
  const anterior = mesAnteriorDe(hoje.slice(0, 7)); const limite = `${ano - 1}-12`;
  return anterior < limite ? anterior : limite;
}

const aplicar = (base: number, bp: number) => mulDivArred(base, 10000 + bp, 10000);

/** Recalcula os valores de uma linha pelo ajuste (o da conta ou o geral), sem mexer nas células digitadas pela pessoa. */
export function recalcularLinha(l: LinhaOrcamento, ajusteGeralBp: number): LinhaOrcamento {
  const bp = l.ajusteBp ?? ajusteGeralBp; const valores: Record<string, number> = {};
  for (const mm of MESES) valores[mm] = l.editados?.[mm] ? (l.valores?.[mm] ?? 0) : aplicar(l.base[mm] ?? 0, bp);
  return { ...l, valores };
}

/**
 * Monta o orçamento do `ano` a partir do realizado dos 12 meses que terminam em `baseAte`: cada mês do orçamento recebe o
 * realizado do mesmo mês na base (ex.: base dez/2025–nov/2026 → janeiro/2027 = janeiro/2026), mais o ajuste.
 * `anterior`: orçamento que já existe — as células digitadas pela pessoa e os ajustes por conta ficam como estão.
 */
export function montarOrcamento(entrada: {
  cnpj: string; ano: number; contas: ContaPlano[]; lancamentos: LancamentoContabil[]; baseAte: string; ajusteGeralBp?: number; ajustes?: Record<string, string>;
  autor: string; agora?: Date; anterior?: Orcamento | null;
}): Orcamento {
  const meses = dozeMesesAte(entrada.baseAte);
  const real = realizadoPorContaMes(entrada.contas, entrada.lancamentos, meses[0], meses[11], entrada.ajustes);
  const cats = mapaCategorias(entrada.contas, entrada.ajustes);
  const porCodigo = new Map(entrada.contas.map((c) => [c.codigo, c]));
  const ajusteGeralBp = entrada.ajusteGeralBp ?? entrada.anterior?.ajusteGeralBp ?? 0;
  const anteriores = new Map((entrada.anterior?.linhas || []).map((l) => [l.conta, l]));
  const codigos = new Set<string>([...real.keys(), ...anteriores.keys()]);
  const linhas: LinhaOrcamento[] = [];
  for (const cod of [...codigos].sort()) {
    const conta = porCodigo.get(cod); const categoria = cats.get(cod); const grupo = grupoDaCategoria(categoria);
    if (!conta || !grupo || !categoria) continue;
    const base: Record<string, number> = {};
    for (const comp of meses) base[comp.slice(5)] = real.get(cod)?.get(comp) ?? 0;
    const ant = anteriores.get(cod);
    const temAlgo = Object.values(base).some((v) => v !== 0) || Object.keys(ant?.editados || {}).length > 0;
    if (!temAlgo) continue;
    linhas.push(recalcularLinha({ conta: cod, descricao: conta.descricao, grupo, categoria, base, ...(ant?.ajusteBp !== undefined ? { ajusteBp: ant.ajusteBp } : {}), valores: { ...(ant?.valores || {}) }, ...(ant?.editados ? { editados: { ...ant.editados } } : {}) }, ajusteGeralBp));
  }
  const agora = (entrada.agora || new Date()).toISOString();
  return {
    cnpj: entrada.cnpj, ano: entrada.ano, situacao: entrada.anterior?.situacao || "proposto", baseDe: meses[0], baseAte: meses[11], ajusteGeralBp,
    limiteDesvioBp: entrada.anterior?.limiteDesvioBp ?? LIMITE_DESVIO_PADRAO_BP, valorMinimoDesvioCentavos: entrada.anterior?.valorMinimoDesvioCentavos ?? VALOR_MINIMO_DESVIO_PADRAO,
    linhas, criadoEm: entrada.anterior?.criadoEm || agora, criadoPor: entrada.anterior?.criadoPor || entrada.autor,
    ...(entrada.anterior ? { atualizadoEm: agora, atualizadoPor: entrada.autor } : {}),
  };
}

/** Muda o ajuste geral, o de uma conta ou o valor de células (a pessoa). Devolve o orçamento novo (não grava). */
export function ajustarOrcamento(o: Orcamento, mudanca: { ajusteGeralBp?: number; conta?: string; ajusteContaBp?: number | null; meses?: string[]; valorCentavos?: number; limparDigitado?: boolean; limiteDesvioBp?: number; valorMinimoDesvioCentavos?: number }, autor: string, agora = new Date()): Orcamento {
  const novo: Orcamento = { ...o, linhas: o.linhas.map((l) => ({ ...l, valores: { ...l.valores }, ...(l.editados ? { editados: { ...l.editados } } : {}) })), atualizadoEm: agora.toISOString(), atualizadoPor: autor };
  if (mudanca.ajusteGeralBp !== undefined) novo.ajusteGeralBp = mudanca.ajusteGeralBp;
  if (mudanca.limiteDesvioBp !== undefined) novo.limiteDesvioBp = mudanca.limiteDesvioBp;
  if (mudanca.valorMinimoDesvioCentavos !== undefined) novo.valorMinimoDesvioCentavos = mudanca.valorMinimoDesvioCentavos;
  if (mudanca.conta) {
    const l = novo.linhas.find((x) => x.conta === mudanca.conta);
    if (!l) throw Object.assign(new Error(`A conta ${mudanca.conta} não está no orçamento.`), { status: 404 });
    if (mudanca.ajusteContaBp === null) delete l.ajusteBp; else if (mudanca.ajusteContaBp !== undefined) l.ajusteBp = mudanca.ajusteContaBp;
    const meses = (mudanca.meses?.length ? mudanca.meses : []).filter((m) => (MESES as readonly string[]).includes(m));
    if (mudanca.valorCentavos !== undefined) {
      if (!meses.length) throw Object.assign(new Error("Diga o(s) mês(es) do valor."), { status: 422 });
      for (const mm of meses) { l.valores[mm] = mudanca.valorCentavos; l.editados = { ...(l.editados || {}), [mm]: true }; }
    }
    if (mudanca.limparDigitado && l.editados) { for (const mm of meses.length ? meses : MESES) delete l.editados[mm]; if (!Object.keys(l.editados).length) delete l.editados; }
  }
  novo.linhas = novo.linhas.map((l) => recalcularLinha(l, novo.ajusteGeralBp));
  return novo;
}

// ------------------------------------------------------------------------------------------------ previsto x realizado
export interface LinhaComparacao {
  conta: string; descricao: string; grupo: GrupoOrcamento;
  previstoMes: number; realizadoMes: number; desvioMes: number; desvioMesBp: number | null;
  previstoAcum: number; realizadoAcum: number; desvioAcum: number; desvioAcumBp: number | null;
  /** Desvio a favor (receita acima ou despesa abaixo do previsto). */
  favoravelMes: boolean; favoravelAcum: boolean; relevanteMes: boolean; relevanteAcum: boolean;
}
export interface Comparacao {
  ano: number; mes: string; linhas: LinhaComparacao[];
  totais: Record<"receitas" | "despesas" | "resultado", { previstoMes: number; realizadoMes: number; previstoAcum: number; realizadoAcum: number }>;
  relevantes: LinhaComparacao[];
}
const bpDe = (desvio: number, previsto: number): number | null => (previsto === 0 ? null : mulDivArred(desvio, 10000, Math.abs(previsto)));
export const pctTexto = (bp: number | null) => (bp === null ? "—" : `${bp > 0 ? "+" : ""}${(bp / 100).toFixed(1).replace(".", ",")}%`);

/** Compara o orçamento com o realizado do ano até o mês `mes` (MM) — o mês e o acumulado de janeiro até ele. */
export function compararOrcamento(o: Orcamento, realizado: Map<string, Map<string, number>>, mes: string, contas: ContaPlano[] = [], ajustes?: Record<string, string>): Comparacao {
  const ate = MESES.filter((m) => m <= mes);
  const relevante = (desvio: number, previsto: number) => Math.abs(desvio) >= o.valorMinimoDesvioCentavos && (previsto === 0 || BigInt(Math.abs(desvio)) * 10000n >= BigInt(Math.abs(previsto)) * BigInt(o.limiteDesvioBp));
  const linhasOrc = new Map(o.linhas.map((l) => [l.conta, l]));
  // conta com realizado e sem previsto (conta nova) entra com previsto zero
  const cats = mapaCategorias(contas, ajustes); const porCodigo = new Map(contas.map((c) => [c.codigo, c]));
  for (const cod of realizado.keys()) if (!linhasOrc.has(cod)) {
    const g = grupoDaCategoria(cats.get(cod)); const temNoAno = ate.some((mm) => (realizado.get(cod)?.get(`${o.ano}-${mm}`) ?? 0) !== 0);
    if (g && temNoAno) linhasOrc.set(cod, { conta: cod, descricao: porCodigo.get(cod)?.descricao || cod, grupo: g, categoria: cats.get(cod)!, base: {}, valores: {} });
  }
  const linhas: LinhaComparacao[] = [];
  for (const l of linhasOrc.values()) {
    const r = (mm: string) => realizado.get(l.conta)?.get(`${o.ano}-${mm}`) ?? 0;
    const previstoMes = l.valores[mes] ?? 0, realizadoMes = r(mes);
    const previstoAcum = ate.reduce((s, mm) => s + (l.valores[mm] ?? 0), 0), realizadoAcum = ate.reduce((s, mm) => s + r(mm), 0);
    const desvioMes = realizadoMes - previstoMes, desvioAcum = realizadoAcum - previstoAcum;
    const fav = (d: number) => (l.grupo === "receita" ? d >= 0 : d <= 0);
    linhas.push({ conta: l.conta, descricao: l.descricao, grupo: l.grupo, previstoMes, realizadoMes, desvioMes, desvioMesBp: bpDe(desvioMes, previstoMes), previstoAcum, realizadoAcum, desvioAcum, desvioAcumBp: bpDe(desvioAcum, previstoAcum), favoravelMes: fav(desvioMes), favoravelAcum: fav(desvioAcum), relevanteMes: relevante(desvioMes, previstoMes), relevanteAcum: relevante(desvioAcum, previstoAcum) });
  }
  linhas.sort((a, b) => (a.grupo === b.grupo ? a.conta.localeCompare(b.conta) : a.grupo === "receita" ? -1 : 1));
  const soma = (g: GrupoOrcamento) => linhas.filter((x) => x.grupo === g).reduce((t, x) => ({ previstoMes: t.previstoMes + x.previstoMes, realizadoMes: t.realizadoMes + x.realizadoMes, previstoAcum: t.previstoAcum + x.previstoAcum, realizadoAcum: t.realizadoAcum + x.realizadoAcum }), { previstoMes: 0, realizadoMes: 0, previstoAcum: 0, realizadoAcum: 0 });
  const rec = soma("receita"), desp = soma("despesa");
  const resultado = { previstoMes: rec.previstoMes - desp.previstoMes, realizadoMes: rec.realizadoMes - desp.realizadoMes, previstoAcum: rec.previstoAcum - desp.previstoAcum, realizadoAcum: rec.realizadoAcum - desp.realizadoAcum };
  const relevantes = linhas.filter((x) => (x.relevanteMes || x.relevanteAcum) && !(x.favoravelMes && x.favoravelAcum)).sort((a, b) => Math.abs(b.desvioAcum) - Math.abs(a.desvioAcum));
  return { ano: o.ano, mes, linhas, totais: { receitas: rec, despesas: desp, resultado }, relevantes };
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Texto curto (WhatsApp / Murad) do previsto x realizado. */
export function textoResumoOrcamento(nomeEmpresa: string, c: Comparacao): string {
  const t = c.totais; const m = `${nomeMes(c.mes)}/${c.ano}`;
  const linhas = [
    `Orçamento x realizado — ${nomeEmpresa} — ${m}`,
    `Receitas no mês: previsto ${reais(t.receitas.previstoMes)}, realizado ${reais(t.receitas.realizadoMes)}.`,
    `Despesas no mês: previsto ${reais(t.despesas.previstoMes)}, realizado ${reais(t.despesas.realizadoMes)}.`,
    `Resultado do mês: previsto ${reais(t.resultado.previstoMes)}, realizado ${reais(t.resultado.realizadoMes)}.`,
    `Acumulado jan–${nomeMes(c.mes)}: resultado previsto ${reais(t.resultado.previstoAcum)}, realizado ${reais(t.resultado.realizadoAcum)}.`,
  ];
  if (c.relevantes.length) { linhas.push("Pontos de atenção:"); for (const x of c.relevantes.slice(0, 5)) linhas.push(`• ${x.descricao}: ${x.grupo === "receita" ? "receita" : "despesa"} acumulada ${reais(x.realizadoAcum)} contra ${reais(x.previstoAcum)} previstos (${pctTexto(x.desvioAcumBp)}).`); }
  else linhas.push("Nenhum desvio relevante contra o orçamento.");
  linhas.push("Relatório gerencial calculado dos lançamentos aprovados pela contabilidade.");
  return linhas.join("\n");
}

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Relatório para o cliente (HTML pronto para imprimir ou salvar em PDF). */
export function htmlRelatorioOrcamento(nomeEmpresa: string, cnpj: string, o: Orcamento, c: Comparacao, escritorio = ""): string {
  const linha = (x: LinhaComparacao) => `<tr${x.relevanteAcum && !x.favoravelAcum ? ' class="alerta"' : ""}><td>${esc(x.conta)} ${esc(x.descricao)}</td><td class="v">${reais(x.previstoMes)}</td><td class="v">${reais(x.realizadoMes)}</td><td class="v">${pctTexto(x.desvioMesBp)}</td><td class="v">${reais(x.previstoAcum)}</td><td class="v">${reais(x.realizadoAcum)}</td><td class="v">${pctTexto(x.desvioAcumBp)}</td></tr>`;
  const tot = (rot: string, t: Comparacao["totais"]["receitas"]) => `<tr class="forte"><td>${rot}</td><td class="v">${reais(t.previstoMes)}</td><td class="v">${reais(t.realizadoMes)}</td><td class="v">${pctTexto(bpDe(t.realizadoMes - t.previstoMes, t.previstoMes))}</td><td class="v">${reais(t.previstoAcum)}</td><td class="v">${reais(t.realizadoAcum)}</td><td class="v">${pctTexto(bpDe(t.realizadoAcum - t.previstoAcum, t.previstoAcum))}</td></tr>`;
  const cab = `<tr><th>Conta</th><th class="v">Previsto ${nomeMes(c.mes)}</th><th class="v">Realizado ${nomeMes(c.mes)}</th><th class="v">Desvio</th><th class="v">Previsto acum.</th><th class="v">Realizado acum.</th><th class="v">Desvio acum.</th></tr>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orçamento x realizado ${esc(nomeEmpresa)} ${nomeMes(c.mes)}/${c.ano}</title><style>body{font:12px Arial,sans-serif;margin:20px;color:#0f172a}h1{font-size:16px;margin:0}h2{font-size:13px;margin-top:16px}table{width:100%;border-collapse:collapse;margin-top:6px}td,th{border:1px solid #cbd5e1;padding:4px 6px;text-align:left}.v{text-align:right;white-space:nowrap}.forte td{font-weight:bold;background:#f1f5f9}.alerta td{background:#fff1f2}.nota{color:#475569;font-size:11px}@media(max-width:600px){td,th{padding:3px;font-size:10px}}</style></head><body>
<h1>Orçamento x realizado — ${esc(nomeEmpresa)}</h1><p class="nota">CNPJ ${esc(cnpj)} · ${nomeMes(c.mes)}/${c.ano} · orçamento ${o.situacao === "aprovado" ? "aprovado" : "proposto"} (base: realizado de ${nomeMes(o.baseDe.slice(5))}/${o.baseDe.slice(0, 4)} a ${nomeMes(o.baseAte.slice(5))}/${o.baseAte.slice(0, 4)}${o.ajusteGeralBp ? `, ajuste geral ${pctTexto(o.ajusteGeralBp)}` : ""})${escritorio ? ` · ${esc(escritorio)}` : ""}</p>
<h2>Resumo</h2><table>${cab}${tot("Receitas", c.totais.receitas)}${tot("Despesas", c.totais.despesas)}${tot("Resultado", c.totais.resultado)}</table>
<h2>Receitas</h2><table>${cab}${c.linhas.filter((x) => x.grupo === "receita").map(linha).join("")}</table>
<h2>Custos e despesas</h2><table>${cab}${c.linhas.filter((x) => x.grupo === "despesa").map(linha).join("")}</table>
<h2>Pontos de atenção</h2>${c.relevantes.length ? `<ul>${c.relevantes.slice(0, 10).map((x) => `<li>${esc(x.descricao)}: realizado acumulado ${reais(x.realizadoAcum)} contra ${reais(x.previstoAcum)} previstos (${pctTexto(x.desvioAcumBp)}).</li>`).join("")}</ul>` : "<p>Nenhum desvio relevante.</p>"}
<p class="nota">Relatório gerencial calculado dos lançamentos aprovados pela contabilidade. Desvio relevante: a partir de ${pctTexto(o.limiteDesvioBp).replace("+", "")} e ${reais(o.valorMinimoDesvioCentavos)} (parâmetros do escritório). Linhas em destaque: desvio desfavorável relevante no acumulado.</p>
<script>window.onload=function(){window.print()}</script></body></html>`;
}

export const ROTULO_GRUPO_CATEGORIA = (c: CategoriaDemonstracao) => ROTULO_CATEGORIA[c];
