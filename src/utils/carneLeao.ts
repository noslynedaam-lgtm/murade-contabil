// Carnê-leão (recolhimento mensal obrigatório do IRPF) — cálculo exato, em centavos, sem IA.
//
// Fontes oficiais (conferidas em 13/12/2026):
//  - Decreto nº 9.580/2018 (RIR/2018, Planalto): art. 118 (quem recolhe: rendimentos recebidos de pessoa física ou do exterior
//    não tributados na fonte — aluguéis de PF, trabalho não assalariado, pensões etc.); art. 119 (exterior: conversão pelo dólar
//    de compra do BCB do último dia útil da 1ª quinzena do mês anterior ao recebimento); art. 121 (base = rendimentos − deduções
//    dos arts. 67, I [previdência oficial], 68 [livro-caixa, só trabalho não assalariado], 71 [dependentes] e 72 [pensão];
//    § 1º dependentes e pensão só se não usados em rendimento tributado na fonte); art. 123 (vencimento: último dia útil do mês
//    seguinte ao do recebimento); art. 42 (aluguel: não entram impostos/taxas/emolumentos do bem, aluguel de imóvel sublocado,
//    despesas de cobrança e condomínio); art. 69 (livro-caixa não passa da receita do mês; o excesso vai para os meses seguintes,
//    só até dezembro).
//  - Tabela progressiva mensal 2026 e dedução por dependente (R$ 189,59): Receita Federal, divulgada pela Agência Gov em 01/2026.
//  - Redução mensal a partir de 01/2026: Lei nº 9.250/1995, art. 3º-A, incluído pela Lei nº 15.270/2025 (Planalto): até
//    R$ 5.000,00 de rendimentos tributáveis, redução de até R$ 312,89; de R$ 5.000,01 a R$ 7.350,00, R$ 978,62 − 0,133145 ×
//    rendimentos; nunca maior que o imposto da tabela. Nos exemplos oficiais a redução usa o rendimento tributável do mês ANTES
//    das deduções (é o que fazemos aqui).
//  - DARF código 0190 (Carnê-Leão). Lei nº 9.430/1996, art. 68: DARF abaixo de R$ 10,00 não se paga; o valor soma com o do
//    mesmo código nos meses seguintes até chegar a R$ 10,00.
// A CONFIRMAR (não entra no cálculo): desconto simplificado mensal no carnê-leão; compensação do imposto pago no exterior;
// leiaute oficial de importação no Carnê-Leão Web; tabelas de outros anos.
import { ultimoDiaUtilDoMes } from "./prazosFederaisContabil";

export const FONTE_CARNE_LEAO = "Decreto 9.580/2018 (RIR/2018), arts. 42, 68, 69, 71, 72, 118, 119, 121 e 123; Lei 9.250/1995, art. 3º-A (Lei 15.270/2025); Lei 9.430/1996, art. 68; tabela mensal 2026 da Receita Federal.";
export const CODIGO_DARF_CARNE_LEAO = "0190";
export const MINIMO_DARF_CENTAVOS = 1000;
export const A_CONFIRMAR_CARNE_LEAO = [
  "Desconto simplificado mensal (R$ 607,20) no carnê-leão: a confirmar na Receita — o cálculo usa só as deduções do RIR/2018, art. 121.",
  "Compensação do imposto pago no exterior: a confirmar — não entra no cálculo.",
  "Arquivo para importar no Carnê-Leão Web: leiaute oficial não encontrado — o sistema entrega o relatório pronto para digitar.",
];

type Faixa = { ate: number | null; aliquotaBp: number; deduzir: number };
export interface TabelaMensalIrpf { inicio: string; fim: string; faixas: Faixa[]; dependenteCentavos: number; reducao: { ate: number; maximo: number; limite: number; constante: number; fatorMilionesimos: number } | null; fonte: string }

/** Só as tabelas conferidas na fonte oficial. Mês fora delas: o sistema NÃO calcula (diz "tabela a confirmar"). */
export const TABELAS_MENSAIS_IRPF: TabelaMensalIrpf[] = [
  {
    inicio: "2026-01", fim: "2026-12",
    faixas: [
      { ate: 242880, aliquotaBp: 0, deduzir: 0 },
      { ate: 282665, aliquotaBp: 750, deduzir: 18216 },
      { ate: 375105, aliquotaBp: 1500, deduzir: 39416 },
      { ate: 466468, aliquotaBp: 2250, deduzir: 67549 },
      { ate: null, aliquotaBp: 2750, deduzir: 90873 },
    ],
    dependenteCentavos: 18959,
    reducao: { ate: 500000, maximo: 31289, limite: 735000, constante: 97862, fatorMilionesimos: 133145 },
    fonte: "Tabela progressiva mensal 2026 (Receita Federal) e redução da Lei 9.250/1995, art. 3º-A (Lei 15.270/2025).",
  },
];
export const tabelaDoMes = (competencia: string): TabelaMensalIrpf | null => TABELAS_MENSAIS_IRPF.find((t) => competencia >= t.inicio && competencia <= t.fim) || null;

export type TipoRendimentoCL = "trabalho_nao_assalariado" | "aluguel" | "exterior" | "pensao_recebida" | "outros";
export type TipoDespesaCL = "livro_caixa" | "previdencia_oficial" | "pensao_paga" | "aluguel_exclusao";
export const ROTULO_RENDIMENTO: Record<TipoRendimentoCL, string> = { trabalho_nao_assalariado: "Trabalho não assalariado (profissional liberal/autônomo)", aluguel: "Aluguel recebido de pessoa física", exterior: "Rendimento do exterior", pensao_recebida: "Pensão alimentícia recebida", outros: "Outros recebidos de pessoa física" };
export const ROTULO_DESPESA: Record<TipoDespesaCL, string> = { livro_caixa: "Despesa do livro-caixa (RIR, art. 68)", previdencia_oficial: "Previdência oficial (INSS) paga", pensao_paga: "Pensão alimentícia paga (judicial ou escritura)", aluguel_exclusao: "Aluguel: IPTU/taxas, condomínio, cobrança ou aluguel do sublocado (RIR, art. 42)" };

export interface LancamentoCL {
  id: string;
  data: string; // AAAA-MM-DD (data do recebimento ou pagamento)
  natureza: "rendimento" | "despesa";
  tipo: TipoRendimentoCL | TipoDespesaCL;
  valorCentavos: number;
  historico: string;
  /** CPF/CNPJ de quem pagou ou recebeu (opcional). */
  participante?: string;
  origem?: "murade" | "importado";
}
export interface ConfigMesCL {
  dependentes: number;
  /** Dependentes ou pensão já deduzidos em rendimento tributado na fonte (salário) no mês: não deduz de novo (RIR, art. 121, § 1º). */
  dependentesUsadosNaFonte?: boolean;
  pensaoUsadaNaFonte?: boolean;
}

export interface ApuracaoMesCL {
  competencia: string;
  calculado: boolean;
  motivo?: string;
  rendimentosCentavos: number;
  porTipo: Partial<Record<TipoRendimentoCL, number>>;
  exclusoesAluguelCentavos: number;
  livroCaixaDeduzidoCentavos: number;
  livroCaixaSobraCentavos: number; // excesso levado para o mês seguinte (até dezembro)
  previdenciaCentavos: number;
  dependentesCentavos: number;
  pensaoCentavos: number;
  baseCentavos: number;
  aliquotaBp: number;
  impostoTabelaCentavos: number;
  reducaoCentavos: number;
  impostoDevidoCentavos: number;
  acumuladoAnteriorCentavos: number; // menos de R$ 10 de meses anteriores (Lei 9.430/1996, art. 68)
  aPagarCentavos: number; // 0 quando fica para o mês seguinte
  vaiParaProximoMesCentavos: number;
  vencimento: string; // AAAA-MM-DD
  codigoDarf: string;
}

const so = (n: number) => (Number.isFinite(n) ? Math.round(n) : 0);
/** Imposto pela tabela: base × alíquota − parcela, arredondado ao centavo. */
export function impostoPelaTabela(baseCentavos: number, t: TabelaMensalIrpf): { aliquotaBp: number; imposto: number } {
  const faixa = t.faixas.find((f) => f.ate === null || baseCentavos <= f.ate)!;
  if (!faixa.aliquotaBp || baseCentavos <= 0) return { aliquotaBp: 0, imposto: 0 };
  return { aliquotaBp: faixa.aliquotaBp, imposto: Math.max(0, Math.round((baseCentavos * faixa.aliquotaBp) / 10000) - faixa.deduzir) };
}
/** Redução da Lei 15.270/2025 sobre o rendimento tributável do mês (antes das deduções), limitada ao imposto. */
export function reducaoMensal(rendimentoCentavos: number, imposto: number, t: TabelaMensalIrpf): number {
  const r = t.reducao; if (!r || imposto <= 0) return 0;
  if (rendimentoCentavos <= r.ate) return Math.min(r.maximo, imposto);
  if (rendimentoCentavos > r.limite) return 0;
  const valor = r.constante - Math.round((r.fatorMilionesimos * rendimentoCentavos) / 1_000_000);
  return Math.max(0, Math.min(valor, imposto));
}
export const vencimentoCarneLeao = (competencia: string): string => {
  const [a, m] = competencia.split("-").map(Number);
  return m === 12 ? ultimoDiaUtilDoMes(a + 1, 1) : ultimoDiaUtilDoMes(a, m + 1);
};

/** Apura os 12 meses do ano em sequência (sobra do livro-caixa e DARF abaixo de R$ 10 passam de um mês para o outro). */
export function apurarAnoCarneLeao(ano: number, lancamentos: LancamentoCL[], configPorMes: Record<string, ConfigMesCL> = {}, ateCompetencia?: string): ApuracaoMesCL[] {
  const saida: ApuracaoMesCL[] = [];
  let sobraLivroCaixa = 0; let acumulado = 0;
  for (let m = 1; m <= 12; m++) {
    const comp = `${ano}-${String(m).padStart(2, "0")}`;
    if (ateCompetencia && comp > ateCompetencia) break;
    const doMes = lancamentos.filter((l) => l.data.slice(0, 7) === comp);
    const porTipo: Partial<Record<TipoRendimentoCL, number>> = {};
    let rend = 0, exclAluguel = 0, livro = 0, prev = 0, pensao = 0;
    for (const l of doMes) {
      const v = so(l.valorCentavos);
      if (l.natureza === "rendimento") { rend += v; porTipo[l.tipo as TipoRendimentoCL] = (porTipo[l.tipo as TipoRendimentoCL] || 0) + v; }
      else if (l.tipo === "aluguel_exclusao") exclAluguel += v;
      else if (l.tipo === "livro_caixa") livro += v;
      else if (l.tipo === "previdencia_oficial") prev += v;
      else if (l.tipo === "pensao_paga") pensao += v;
    }
    const aluguel = porTipo.aluguel || 0;
    const exclusoes = Math.min(exclAluguel, aluguel); // a exclusão do art. 42 só abate o próprio aluguel
    const rendimentos = rend - exclusoes;
    // Livro-caixa (art. 68/69): só contra a receita do trabalho não assalariado do mês; o excesso vai até dezembro.
    const receitaTrabalho = porTipo.trabalho_nao_assalariado || 0;
    const disponivelLivro = livro + sobraLivroCaixa;
    const livroDeduzido = Math.min(disponivelLivro, receitaTrabalho);
    sobraLivroCaixa = m === 12 ? 0 : disponivelLivro - livroDeduzido;
    const cfg = configPorMes[comp] || { dependentes: 0 };
    const t = tabelaDoMes(comp);
    const vencimento = vencimentoCarneLeao(comp);
    const base0 = { competencia: comp, rendimentosCentavos: rendimentos, porTipo, exclusoesAluguelCentavos: exclusoes, livroCaixaDeduzidoCentavos: livroDeduzido, livroCaixaSobraCentavos: sobraLivroCaixa, previdenciaCentavos: prev, vencimento, codigoDarf: CODIGO_DARF_CARNE_LEAO };
    if (!t) {
      saida.push({ ...base0, calculado: false, motivo: `Tabela mensal de ${comp.slice(0, 4)} ainda não conferida na fonte oficial: a confirmar. O sistema não calcula sem a tabela oficial.`, dependentesCentavos: 0, pensaoCentavos: 0, baseCentavos: 0, aliquotaBp: 0, impostoTabelaCentavos: 0, reducaoCentavos: 0, impostoDevidoCentavos: 0, acumuladoAnteriorCentavos: acumulado, aPagarCentavos: 0, vaiParaProximoMesCentavos: acumulado });
      continue;
    }
    const dependentes = cfg.dependentesUsadosNaFonte ? 0 : Math.max(0, Math.floor(Number(cfg.dependentes) || 0)) * t.dependenteCentavos;
    const pensaoDed = cfg.pensaoUsadaNaFonte ? 0 : pensao;
    const base = Math.max(0, rendimentos - livroDeduzido - prev - dependentes - pensaoDed);
    const { aliquotaBp, imposto } = impostoPelaTabela(base, t);
    const reducao = reducaoMensal(rendimentos, imposto, t);
    const devido = imposto - reducao;
    const total = devido + acumulado;
    const paga = total >= MINIMO_DARF_CENTAVOS;
    saida.push({ ...base0, calculado: true, dependentesCentavos: dependentes, pensaoCentavos: pensaoDed, baseCentavos: base, aliquotaBp, impostoTabelaCentavos: imposto, reducaoCentavos: reducao, impostoDevidoCentavos: devido, acumuladoAnteriorCentavos: acumulado, aPagarCentavos: paga ? total : 0, vaiParaProximoMesCentavos: paga ? 0 : total });
    acumulado = paga ? 0 : total;
  }
  return saida;
}

export function validarLancamentoCL(x: any): LancamentoCL {
  const erros: string[] = [];
  const natureza = x?.natureza === "despesa" ? "despesa" : "rendimento";
  const tiposOk = natureza === "rendimento" ? Object.keys(ROTULO_RENDIMENTO) : Object.keys(ROTULO_DESPESA);
  const l: LancamentoCL = { id: String(x?.id || "").slice(0, 80), data: String(x?.data || ""), natureza, tipo: x?.tipo, valorCentavos: Number(x?.valorCentavos), historico: String(x?.historico || "").trim().slice(0, 200), participante: x?.participante ? String(x.participante).replace(/\D/g, "").slice(0, 14) : undefined, origem: x?.origem === "importado" ? "importado" : "murade" };
  if (!l.id) erros.push("identificação");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.data)) erros.push("data (AAAA-MM-DD)");
  if (!tiposOk.includes(String(l.tipo))) erros.push("tipo");
  if (!Number.isSafeInteger(l.valorCentavos) || l.valorCentavos <= 0) erros.push("valor maior que zero");
  if (!l.historico) erros.push("histórico");
  if (erros.length) throw Object.assign(new Error(`Confira: ${erros.join(", ")}.`), { status: 422 });
  if (!l.participante) delete l.participante;
  return l;
}

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brData = (d: string) => d.split("-").reverse().join("/");
/** Relatório pronto para digitar no Carnê-Leão Web (e-CAC), mês a mês: cada recebimento e cada pagamento, com o resumo. */
export function relatorioParaCarneLeaoWeb(nome: string, cpf: string, competencia: string, lancamentos: LancamentoCL[], ap: ApuracaoMesCL): string {
  const linhas = [`CARNÊ-LEÃO — ${nome} — CPF ${cpf} — ${competencia.slice(5, 7)}/${competencia.slice(0, 4)}`, "Para digitar no Carnê-Leão Web (e-CAC › Meu Imposto de Renda › Carnê-Leão).", "", "RENDIMENTOS (Escrituração › Rendimentos):"];
  for (const l of lancamentos.filter((x) => x.natureza === "rendimento" && x.data.slice(0, 7) === competencia)) linhas.push(`  ${brData(l.data)}  ${ROTULO_RENDIMENTO[l.tipo as TipoRendimentoCL]}  R$ ${brl(l.valorCentavos)}  ${l.participante ? `pagador ${l.participante}  ` : ""}${l.historico}`);
  linhas.push("", "PAGAMENTOS / DEDUÇÕES (Escrituração › Pagamentos):");
  for (const l of lancamentos.filter((x) => x.natureza === "despesa" && x.data.slice(0, 7) === competencia)) linhas.push(`  ${brData(l.data)}  ${ROTULO_DESPESA[l.tipo as TipoDespesaCL]}  R$ ${brl(l.valorCentavos)}  ${l.historico}`);
  linhas.push("", "RESUMO DO MÊS:");
  if (!ap.calculado) linhas.push(`  ${ap.motivo}`);
  else {
    linhas.push(`  Rendimentos tributáveis: R$ ${brl(ap.rendimentosCentavos)}`, `  Livro-caixa deduzido: R$ ${brl(ap.livroCaixaDeduzidoCentavos)}${ap.livroCaixaSobraCentavos ? ` (sobra de R$ ${brl(ap.livroCaixaSobraCentavos)} para o mês seguinte)` : ""}`, `  Previdência oficial: R$ ${brl(ap.previdenciaCentavos)}`, `  Dependentes: R$ ${brl(ap.dependentesCentavos)}`, `  Pensão alimentícia: R$ ${brl(ap.pensaoCentavos)}`, `  Base de cálculo: R$ ${brl(ap.baseCentavos)}`, `  Imposto pela tabela (${(ap.aliquotaBp / 100).toLocaleString("pt-BR")}%): R$ ${brl(ap.impostoTabelaCentavos)}`, `  Redução Lei 15.270/2025: R$ ${brl(ap.reducaoCentavos)}`, `  Imposto do mês: R$ ${brl(ap.impostoDevidoCentavos)}`);
    if (ap.acumuladoAnteriorCentavos) linhas.push(`  Somado de meses anteriores (abaixo de R$ 10,00): R$ ${brl(ap.acumuladoAnteriorCentavos)}`);
    linhas.push(ap.aPagarCentavos ? `  DARF código ${ap.codigoDarf}: R$ ${brl(ap.aPagarCentavos)} — vence em ${brData(ap.vencimento)}` : `  Sem DARF neste mês${ap.vaiParaProximoMesCentavos ? ` (R$ ${brl(ap.vaiParaProximoMesCentavos)} fica para o mês seguinte — Lei 9.430/1996, art. 68)` : ""}.`);
  }
  linhas.push("", `Fonte: ${FONTE_CARNE_LEAO}`, "Código de barras do DARF: gere grátis no Sicalc Web da Receita Federal ou no próprio Carnê-Leão Web.");
  return linhas.join("\r\n") + "\r\n";
}
