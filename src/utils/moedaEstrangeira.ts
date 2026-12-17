// Moeda estrangeira no Contábil: operações (direitos e obrigações) em moeda estrangeira convertidas pela PTAX do Banco Central,
// variação cambial ativa/passiva no fechamento de cada mês e na liquidação, e o controle do regime fiscal (caixa x competência).
//
// FONTES OFICIAIS (conferidas em 13/12/2026):
//  - Taxa: PTAX do Banco Central do Brasil — API pública e gratuita do portal de Dados Abertos (Olinda/PTAX), serviço
//    CotacaoMoedaPeriodo; boletim "Fechamento" (o de "Fechamento Interbancário" não é a PTAX). Datas no formato 'MM-DD-AAAA'.
//    https://dadosabertos.bcb.gov.br/dataset/taxas-de-cambio-todos-os-boletins-diarios
//  - Norma contábil: CPC 02 (R2) / NBC TG 02 — item 21: reconhecimento inicial pela taxa à vista da data da transação;
//    item 23(a): itens monetários convertidos pela taxa de fechamento em cada data de balanço; item 28: a variação cambial
//    (na liquidação ou na conversão) vai para o resultado do período. O sistema faz o fechamento mês a mês (balancete mensal).
//  - Regra fiscal: Lei 9.718/1998, art. 9º (variação cambial de direitos e obrigações é receita ou despesa financeira para
//    IRPJ, CSLL, PIS e COFINS); MP 2.158-35/2001, art. 30: regra = regime de CAIXA (só na liquidação da operação); § 1º opção
//    pelo regime de COMPETÊNCIA para todos esses tributos; § 2º vale para o ano todo; § 4º opção só em janeiro, mudança no ano
//    só com "elevada oscilação" da taxa; Decreto 8.451/2015, art. 1º: elevada oscilação = variação do dólar (venda, BCB) maior
//    que 10% no mês-calendário (primeiro x último dia do mês); a mudança vale a partir do mês seguinte.
//  - Taxa do balanço (IRPJ): Receita Federal, "Taxas de câmbio, incluindo valor do dólar para fins fiscais (IRPJ)": usam-se
//    as taxas de compra e de venda da cotação de fechamento do último dia do mês-calendário para o qual exista cotação
//    publicada pelo BCB (Lei 8.981/1995, arts. 35 a 37; Lei 9.249/1995, art. 8º; RIR/2018, arts. 404 a 409).
// A CONFIRMAR (sem texto oficial achado): usar a taxa de COMPRA para direitos e a de VENDA para obrigações é a prática usual;
// a página da Receita fala das duas sem separar. Fica como padrão editável e a tela diz isso.
// Valores: moeda estrangeira em centésimos (US$ 1.234,56 = 123456); taxa com 4 casas (5,4321 = 54321); reais em centavos.

export const FONTE_MOEDA = "PTAX do Banco Central (Dados Abertos — Olinda/PTAX, boletim de Fechamento); CPC 02 (R2)/NBC TG 02, itens 21, 23 e 28; Lei 9.718/1998, art. 9º; MP 2.158-35/2001, art. 30; Decreto 8.451/2015, art. 1º; Receita Federal — taxas de câmbio para fins fiscais (Lei 8.981/1995, arts. 35 a 37; RIR/2018, arts. 404 a 409).";
export const A_CONFIRMAR_MOEDA = [
  "Compra para direitos e venda para obrigações é a prática usual; a Receita cita as duas taxas sem separar — confirme com o contador (a taxa pode ser trocada na operação).",
  "Como comunicar à Receita a opção pelo regime de competência (MP 2.158-35/2001, art. 30, §§ 6º e 7º): conforme a norma da Receita — a confirmar no e-CAC.",
];

export type LadoTaxa = "compra" | "venda";
export interface CotacaoPtax { moeda: string; data: string; compra4: number; venda4: number }
export interface LiquidacaoMoeda { id: string; data: string; valorMoeda: number; taxa4?: number; taxaFonte?: "ptax" | "manual"; taxaDataUsada?: string }
export interface OperacaoMoeda {
  id: string; tipo: "direito" | "obrigacao"; moeda: string; descricao: string;
  /** Conta analítica do direito (ex.: clientes no exterior) ou da obrigação (ex.: fornecedores no exterior, empréstimo). */
  contaPatrimonial: string;
  data: string; valorMoeda: number; taxa4?: number; taxaFonte?: "ptax" | "manual"; taxaDataUsada?: string;
  lado?: LadoTaxa; liquidacoes: LiquidacaoMoeda[]; contaContrapartida?: string;
  criadoEm?: string; criadoPor?: string; atualizadoPor?: string;
}
export interface ConfigMoeda { contaVariacaoAtiva?: string; contaVariacaoPassiva?: string; regimeFiscal: "caixa" | "competencia"; regimeDesde?: string; observacao?: string }

export const MOEDAS_COMUNS: Record<string, string> = { USD: "Dólar dos EUA", EUR: "Euro", GBP: "Libra esterlina", JPY: "Iene", CHF: "Franco suíço", CAD: "Dólar canadense", AUD: "Dólar australiano", CNY: "Iuan (renminbi)", ARS: "Peso argentino", PYG: "Guarani paraguaio", UYU: "Peso uruguaio" };

/** Moeda estrangeira (centésimos) × taxa (4 casas) → reais (centavos), meio centavo para longe do zero. */
export function converter(valorMoeda: number, taxa4: number): number {
  const p = BigInt(Math.round(valorMoeda)) * BigInt(Math.round(taxa4)); // centésimos × 10^4 → centavos × 10^4
  const neg = p < 0n; const a = neg ? -p : p; const q = a / 10000n, r = a % 10000n;
  const v = Number(r * 2n >= 10000n ? q + 1n : q); return v === 0 ? 0 : neg ? -v : v;
}
export const taxaDeNumero = (v: unknown): number | null => { const n = typeof v === "number" ? v : Number((String(v ?? "").includes(",") ? String(v).replace(/\./g, "") : String(v ?? "")).replace(",", ".")); return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) : null; };
export const taxaTexto = (t4?: number) => (t4 ? (t4 / 10000).toFixed(4).replace(".", ",") : "—");

// ------------------------------------------------------------------------------------------------ PTAX (Banco Central)
const OLINDA = "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata";
const mmddaaaa = (iso: string) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;
export function urlPtaxPeriodo(moeda: string, de: string, ate: string): string {
  return `${OLINDA}/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@moeda='${encodeURIComponent(moeda)}'&@dataInicial='${mmddaaaa(de)}'&@dataFinalCotacao='${mmddaaaa(ate)}'&$top=10000&$format=json`;
}
/** Só o boletim "Fechamento" (a PTAX do dia). */
export function lerRespostaPtax(moeda: string, json: any): CotacaoPtax[] {
  const lista: any[] = Array.isArray(json?.value) ? json.value : [];
  const porDia = new Map<string, CotacaoPtax>();
  for (const x of lista) {
    if (String(x?.tipoBoletim || "").trim() !== "Fechamento") continue;
    const data = String(x?.dataHoraCotacao || "").slice(0, 10); const c = taxaDeNumero(x?.cotacaoCompra), v = taxaDeNumero(x?.cotacaoVenda);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !c || !v) continue;
    porDia.set(data, { moeda, data, compra4: c, venda4: v });
  }
  return [...porDia.values()].sort((a, b) => a.data.localeCompare(b.data));
}
export async function buscarPtaxPeriodo(moeda: string, de: string, ate: string, buscar: typeof fetch = fetch): Promise<CotacaoPtax[]> {
  const r = await buscar(urlPtaxPeriodo(moeda, de, ate), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Banco Central respondeu HTTP ${r.status}.`);
  return lerRespostaPtax(moeda, await r.json());
}

/** Cotação do dia ou, se não houver (fim de semana/feriado), a última publicada antes. `cotacoes` em ordem de data. */
export function cotacaoAte(cotacoes: CotacaoPtax[], data: string): CotacaoPtax | null {
  let achada: CotacaoPtax | null = null;
  for (const c of cotacoes) { if (c.data <= data) achada = c; else break; }
  return achada;
}
export const ladoPadrao = (op: Pick<OperacaoMoeda, "tipo" | "lado">): LadoTaxa => op.lado || (op.tipo === "direito" ? "compra" : "venda");
const taxaDoLado = (c: CotacaoPtax, lado: LadoTaxa) => (lado === "compra" ? c.compra4 : c.venda4);
export const ultimoDiaDoMes = (comp: string) => { const [a, m] = comp.split("-").map(Number); return `${comp}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`; };
const proxMes = (c: string) => { const [a, m] = c.split("-").map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`; };

/** Preenche a taxa que estiver vazia pela PTAX (nunca troca uma taxa que a pessoa digitou). Devolve o que mudou. */
export function preencherTaxas(op: OperacaoMoeda, cotacoes: CotacaoPtax[]): { op: OperacaoMoeda; mudou: boolean } {
  const lado = ladoPadrao(op); let mudou = false; const novo: OperacaoMoeda = { ...op, liquidacoes: op.liquidacoes.map((l) => ({ ...l })) };
  if (!novo.taxa4) { const c = cotacaoAte(cotacoes, novo.data); if (c) { novo.taxa4 = taxaDoLado(c, lado); novo.taxaFonte = "ptax"; novo.taxaDataUsada = c.data; mudou = true; } }
  for (const l of novo.liquidacoes) if (!l.taxa4) { const c = cotacaoAte(cotacoes, l.data); if (c) { l.taxa4 = taxaDoLado(c, lado); l.taxaFonte = "ptax"; l.taxaDataUsada = c.data; mudou = true; } }
  return { op: novo, mudou };
}

// ------------------------------------------------------------------------------------------------ variação cambial
export interface EventoVariacao { competencia: string; data: string; tipo: "fechamento" | "liquidacao"; unidades: number; taxaAntes4: number; taxaDepois4: number; variacaoCentavos: number; natureza: "ativa" | "passiva" | "nenhuma" }
export interface VariacaoMes { competencia: string; contabilCentavos: number; ativaCentavos: number; passivaCentavos: number; fiscalCaixaAtivaCentavos: number; fiscalCaixaPassivaCentavos: number; eventos: EventoVariacao[]; saldoMoedaFim: number; saldoReaisFim: number; taxaFechamento4?: number; taxaFechamentoData?: string }
export interface ResultadoVariacao { ok: boolean; pendencias: string[]; meses: VariacaoMes[] }

/** Natureza da variação: direito que sobe = ativa (receita); obrigação que sobe = passiva (despesa). */
const natureza = (tipo: OperacaoMoeda["tipo"], v: number): EventoVariacao["natureza"] => (v === 0 ? "nenhuma" : (tipo === "direito") === (v > 0) ? "ativa" : "passiva");

/**
 * Variação cambial mês a mês de uma operação, do mês da operação até `ateComp` (inclusive), pela taxa de fechamento do último
 * dia do mês com cotação (CPC 02, item 23; Receita/IRPJ) e pela taxa de cada liquidação (CPC 02, item 28).
 * `contabilCentavos` > 0 aumenta o saldo em reais da conta (direito: ativa; obrigação: passiva).
 * Fiscal pelo regime de caixa (MP 2.158-35/2001, art. 30, caput): só na liquidação, pela diferença entre a taxa da liquidação e a
 * taxa ORIGINAL da operação (toda a variação acumulada da parte liquidada).
 */
export function variacaoPorMes(op: OperacaoMoeda, cotacoes: CotacaoPtax[], ateComp: string): ResultadoVariacao {
  const pendencias: string[] = []; const lado = ladoPadrao(op);
  if (!op.taxa4) pendencias.push(`Operação "${op.descricao}" sem taxa de câmbio da data ${op.data.split("-").reverse().join("/")}.`);
  const liqs = [...op.liquidacoes].sort((a, b) => a.data.localeCompare(b.data));
  for (const l of liqs) if (!l.taxa4) pendencias.push(`Liquidação de ${l.data.split("-").reverse().join("/")} da operação "${op.descricao}" sem taxa.`);
  const totalLiq = liqs.reduce((t, l) => t + l.valorMoeda, 0);
  if (totalLiq > op.valorMoeda) pendencias.push(`As liquidações (${(totalLiq / 100).toFixed(2)}) passam do valor da operação "${op.descricao}" (${(op.valorMoeda / 100).toFixed(2)} ${op.moeda}).`);
  if (pendencias.length || !op.taxa4) return { ok: false, pendencias, meses: [] };
  const meses: VariacaoMes[] = [];
  let unidades = op.valorMoeda, carrega = op.taxa4, saldoReais = converter(op.valorMoeda, op.taxa4);
  for (let comp = op.data.slice(0, 7); comp <= ateComp && meses.length < 600; comp = proxMes(comp)) {
    const mes: VariacaoMes = { competencia: comp, contabilCentavos: 0, ativaCentavos: 0, passivaCentavos: 0, fiscalCaixaAtivaCentavos: 0, fiscalCaixaPassivaCentavos: 0, eventos: [], saldoMoedaFim: 0, saldoReaisFim: 0 };
    const registrar = (e: Omit<EventoVariacao, "natureza">) => {
      const ev: EventoVariacao = { ...e, natureza: natureza(op.tipo, e.variacaoCentavos) }; mes.eventos.push(ev); mes.contabilCentavos += ev.variacaoCentavos;
      if (ev.natureza === "ativa") mes.ativaCentavos += Math.abs(ev.variacaoCentavos); else if (ev.natureza === "passiva") mes.passivaCentavos += Math.abs(ev.variacaoCentavos);
    };
    for (const l of liqs.filter((x) => x.data.slice(0, 7) === comp)) {
      const valorAntes = unidades === l.valorMoeda ? saldoReais : converter(l.valorMoeda, carrega);
      const variacao = converter(l.valorMoeda, l.taxa4!) - valorAntes;
      registrar({ competencia: comp, data: l.data, tipo: "liquidacao", unidades: l.valorMoeda, taxaAntes4: carrega, taxaDepois4: l.taxa4!, variacaoCentavos: variacao });
      const fiscal = converter(l.valorMoeda, l.taxa4!) - converter(l.valorMoeda, op.taxa4); const nf = natureza(op.tipo, fiscal);
      if (nf === "ativa") mes.fiscalCaixaAtivaCentavos += Math.abs(fiscal); else if (nf === "passiva") mes.fiscalCaixaPassivaCentavos += Math.abs(fiscal);
      saldoReais -= valorAntes; unidades -= l.valorMoeda;
    }
    if (unidades > 0) {
      const c = cotacaoAte(cotacoes, ultimoDiaDoMes(comp));
      if (!c || c.data.slice(0, 7) !== comp) { pendencias.push(`Falta a PTAX de fechamento de ${comp.slice(5)}/${comp.slice(0, 4)} (${op.moeda}).`); return { ok: false, pendencias, meses }; }
      const taxa = taxaDoLado(c, lado); const novo = converter(unidades, taxa);
      if (novo !== saldoReais || taxa !== carrega) registrar({ competencia: comp, data: c.data, tipo: "fechamento", unidades, taxaAntes4: carrega, taxaDepois4: taxa, variacaoCentavos: novo - saldoReais });
      saldoReais = novo; carrega = taxa; mes.taxaFechamento4 = taxa; mes.taxaFechamentoData = c.data;
    }
    mes.saldoMoedaFim = unidades; mes.saldoReaisFim = unidades > 0 ? saldoReais : 0;
    meses.push(mes);
    if (unidades <= 0) break;
  }
  return { ok: true, pendencias, meses };
}

/** Quanto entra na base dos tributos no mês pelo regime escolhido (competência = o contábil; caixa = só na liquidação). */
export function fiscalDoMes(m: VariacaoMes, regime: ConfigMoeda["regimeFiscal"]): { ativa: number; passiva: number } {
  return regime === "competencia" ? { ativa: m.ativaCentavos, passiva: m.passivaCentavos } : { ativa: m.fiscalCaixaAtivaCentavos, passiva: m.fiscalCaixaPassivaCentavos };
}

/** Lançamento da variação do mês (pendente de aprovação). Direito: ativa = D conta do direito / C variação ativa. Obrigação: passiva = D variação passiva / C conta da obrigação. */
export function lancamentoVariacao(op: OperacaoMoeda, m: VariacaoMes, cfg: ConfigMoeda): { debito: string; credito: string; valorCentavos: number; historico: string } | { erro: string } | null {
  const v = m.contabilCentavos; if (!v) return null;
  const aumenta = v > 0; const conta = op.contaPatrimonial;
  const ativa = natureza(op.tipo, v) === "ativa";
  const contaVar = ativa ? cfg.contaVariacaoAtiva : cfg.contaVariacaoPassiva;
  if (!contaVar) return { erro: `Escolha a conta de variação cambial ${ativa ? "ATIVA (receita financeira)" : "PASSIVA (despesa financeira)"} em Moeda estrangeira › Contas.` };
  // direito: aumento = D direito; obrigação: aumento = C obrigação
  const debito = (op.tipo === "direito") === aumenta ? conta : contaVar;
  const credito = debito === conta ? contaVar : conta;
  const ref = m.taxaFechamento4 ? ` (PTAX ${taxaTexto(m.taxaFechamento4)} de ${String(m.taxaFechamentoData).split("-").reverse().join("/")})` : "";
  return { debito, credito, valorCentavos: Math.abs(v), historico: `Variação cambial ${ativa ? "ativa" : "passiva"} ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)} — ${op.descricao} (${op.moeda})${ref}`.slice(0, 240) };
}

/** Decreto 8.451/2015, art. 1º: variação do dólar (venda) maior que 10% no mês (primeiro x último dia do mês com cotação). */
export function elevadaOscilacao(cotacoesUsd: CotacaoPtax[], comp: string): { houve: boolean; variacaoBp: number | null; primeiro?: CotacaoPtax; ultimo?: CotacaoPtax } {
  const doMes = cotacoesUsd.filter((c) => c.data.slice(0, 7) === comp);
  if (doMes.length < 2) return { houve: false, variacaoBp: null };
  const p = doMes[0], u = doMes[doMes.length - 1];
  const bp = Math.round(((u.venda4 - p.venda4) * 10000) / p.venda4);
  return { houve: Math.abs(u.venda4 - p.venda4) * 10 > p.venda4, variacaoBp: bp, primeiro: p, ultimo: u };
}

/** Validação do cadastro da operação (tela e Murad). */
export function validarOperacao(x: any, contasAnaliticas: Set<string>): OperacaoMoeda {
  const moeda = String(x?.moeda || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  const op: OperacaoMoeda = {
    id: String(x?.id || "").slice(0, 80), tipo: x?.tipo === "obrigacao" ? "obrigacao" : "direito", moeda, descricao: String(x?.descricao || "").trim().slice(0, 160),
    contaPatrimonial: String(x?.contaPatrimonial || "").trim(), data: String(x?.data || ""), valorMoeda: Number(x?.valorMoeda), liquidacoes: Array.isArray(x?.liquidacoes) ? x.liquidacoes : [],
    ...(x?.taxa4 ? { taxa4: Number(x.taxa4), taxaFonte: x?.taxaFonte === "ptax" ? "ptax" : "manual", ...(x?.taxaDataUsada ? { taxaDataUsada: String(x.taxaDataUsada) } : {}) } : {}),
    ...(x?.lado === "compra" || x?.lado === "venda" ? { lado: x.lado } : {}),
    ...(x?.contaContrapartida ? { contaContrapartida: String(x.contaContrapartida).trim() } : {}),
  };
  const erros: string[] = [];
  if (!op.id) erros.push("identificação");
  if (moeda.length !== 3 || moeda === "BRL") erros.push("moeda (código de 3 letras, ex.: USD)");
  if (!op.descricao) erros.push("descrição");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(op.data)) erros.push("data");
  if (!Number.isSafeInteger(op.valorMoeda) || op.valorMoeda <= 0) erros.push("valor em moeda estrangeira");
  if (op.taxa4 !== undefined && (!Number.isSafeInteger(op.taxa4) || op.taxa4 <= 0)) erros.push("taxa");
  if (!contasAnaliticas.has(op.contaPatrimonial)) erros.push("conta do direito/obrigação (analítica do plano)");
  if (op.contaContrapartida && (!contasAnaliticas.has(op.contaContrapartida) || op.contaContrapartida === op.contaPatrimonial)) erros.push("conta de contrapartida");
  for (const l of op.liquidacoes) if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l?.data)) || !Number.isSafeInteger(l?.valorMoeda) || l.valorMoeda <= 0 || l.data < op.data) erros.push("liquidação (data e valor)");
  if (erros.length) throw Object.assign(new Error(`Confira: ${[...new Set(erros)].join(", ")}.`), { status: 422 });
  return op;
}

/** Lançamento do diário que parece ser em moeda estrangeira (US$, USD, EUR, €, dólar, euro no histórico) e não veio do controle. */
export const RE_MOEDA_NO_HISTORICO = /(US\$|\bUSD\b|\bEUR\b|€|\bd[oó]lar(es)?\b|\beuros?\b|\bGBP\b|\blibras? esterlinas?\b|\bc[aâ]mbio\b|\binvoice\b)/i;
