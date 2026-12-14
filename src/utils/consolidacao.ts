// Consolidação de um grupo de empresas do mesmo escritório: balanço e DRE consolidados com eliminação dos saldos e dos
// resultados entre as empresas do grupo e do investimento da controladora contra o patrimônio líquido da controlada.
//
// FONTE: CPC 36 (R3) / NBC TG 36 — Demonstrações Consolidadas:
//  - B86(a): somar itens semelhantes de ativos, passivos, PL, receitas e despesas da controladora e das controladas;
//  - B86(b): eliminar o investimento da controladora em cada controlada contra a parte dela no PL da controlada (ágio: CPC 15);
//  - B86(c): eliminar integralmente saldos e transações entre as empresas do grupo; lucro intragrupo em estoque ou imobilizado
//    é eliminado integralmente;
//  - item 22: participação dos não controladores no PL consolidado, separada do PL dos donos da controladora;
//  - B94: resultado atribuído aos controladores e aos não controladores (ainda que fique deficitário);
//  - item 19 e B87: políticas contábeis uniformes; B92–B93: mesma data-base (diferença máxima de dois meses).
// Grupo SEM investimento entre as empresas (mesmo dono, empresas "irmãs"): o sistema soma e elimina o intragrupo, sem
// participação de não controladores — é uma demonstração COMBINADA (gerencial). A norma própria das demonstrações combinadas
// fica "a confirmar" (não conferida em texto oficial nesta versão).
// A CONFIRMAR / fora do cálculo automático: ágio e mais-valia (CPC 15) — a diferença entre o investimento e a parte no PL
// aparece numa linha "a conferir"; lucro não realizado em estoques depende do valor que a pessoa informar.
import type { ContaPlano, LancamentoContabil } from "../types";
import type { ConfigBlocoK } from "./blocoKEcd";
import { CATEGORIAS_RESULTADO, mapaCategorias, mesAnteriorDe, saldosNoFimDe, type CategoriaDemonstracao } from "./demonstracoesAvancadas";

export const FONTE_CONSOLIDACAO = "CPC 36 (R3) / NBC TG 36 — Demonstrações Consolidadas: itens 19, 22, B86 (a), (b) e (c), B87, B92–B93 e B94.";
export const A_CONFIRMAR_CONSOLIDACAO = [
  "Ágio e mais-valia na aquisição (CPC 15): a diferença entre o investimento e a parte da controladora no PL da controlada fica numa linha \"a conferir\".",
  "Lucro não realizado em estoques/imobilizado vendidos entre as empresas: o sistema elimina o valor que você informar (não estima).",
  "Grupo sem investimento entre as empresas (só mesmo dono): sai como demonstração combinada gerencial; a norma específica fica a confirmar.",
  "O Bloco K da ECD (escrituração consolidada) sai em Consolidação do grupo › Bloco K e entra sozinho na ECD da controladora; o que dele está a confirmar aparece lá.",
];

export interface MembroGrupo {
  cnpj: string; nome?: string;
  /** Participação da controladora (pontos-base: 10000 = 100%). Só vale com contaInvestimento. */
  participacaoBp?: number;
  /** Conta do investimento nesta empresa, no plano da CONTROLADORA. Sem ela, a empresa entra só somada (combinada). */
  contaInvestimento?: string;
  /** Conta de resultado de equivalência patrimonial (na controladora) que vem desta empresa: eliminada da DRE. */
  contaEquivalencia?: string;
}
export interface ParIntercompanhia { id: string; descricao: string; tipo: "saldo" | "resultado"; a: { cnpj: string; conta: string }; b: { cnpj: string; conta: string } }
export interface GrupoEmpresas {
  id: string; nome: string; controladora: string; membros: MembroGrupo[]; intercompanhia: ParIntercompanhia[];
  lucroNaoRealizadoCentavos?: number; lucroNaoRealizadoNota?: string;
  /** Configuração do Bloco K da ECD (mapeamento das contas para o plano consolidado etc.) — utils/blocoKEcd.ts. */
  blocoK?: ConfigBlocoK;
  criadoEm?: string; criadoPor?: string; atualizadoPor?: string;
}
export interface DadosEmpresa { cnpj: string; nome: string; contas: ContaPlano[]; lancamentos: LancamentoContabil[]; ajustes?: Record<string, string> }

type Vetor = Partial<Record<CategoriaDemonstracao, number>>;
const soma = (v: Vetor, c: CategoriaDemonstracao, x: number) => { v[c] = (v[c] ?? 0) + x; };
const semZeroNegativo = <T extends Record<string, number>>(o: T): T => { for (const k of Object.keys(o)) (o as any)[k] = (o as any)[k] || 0; return o; };
const ehResultado = (c: CategoriaDemonstracao) => (CATEGORIAS_RESULTADO as string[]).includes(c);
const PL: CategoriaDemonstracao[] = ["capital", "reservas", "lucros_acumulados", "pl_outros"];

export interface BalancoConsolidado { ativoCirculante: number; disponivel: number; estoques: number; ativoNaoCirculante: number; diferencaInvestimento: number; ativoTotal: number; passivoCirculante: number; passivoNaoCirculante: number; plControladores: number; naoControladores: number; plTotal: number; passivoMaisPl: number; naoClassificado: number }
export interface DreConsolidada { receitaBruta: number; deducoes: number; receitaLiquida: number; custos: number; lucroBruto: number; despesas: number; depreciacao: number; resultadoFinanceiro: number; outrasReceitas: number; resultadoAntesTributos: number; tributosLucro: number; lucroLiquido: number; atribuidoControladores: number; atribuidoNaoControladores: number }
export interface Eliminacao { descricao: string; tipo: "saldo" | "resultado" | "investimento" | "equivalencia" | "estoque"; valorCentavos: number; divergenciaCentavos: number; detalhe: string }
export interface ColunaEmpresa { cnpj: string; nome: string; balanco: Vetor; dre: Vetor }
export interface Consolidado { grupo: string; competencia: string; de: string; tipo: "consolidada" | "combinada" | "mista"; colunas: ColunaEmpresa[]; eliminacoes: Eliminacao[]; balanco: BalancoConsolidado; dre: DreConsolidada; somaSemEliminar: { balanco: BalancoConsolidado; dre: DreConsolidada }; avisos: string[]; fonte: string; aConfirmar: string[] }

/** Saldos assinados por conta (devedor +) no fim da competência e movimento de resultado (credor +) no intervalo, por empresa. */
function numerosDaEmpresa(d: DadosEmpresa, de: string, ate: string) {
  const cats = mapaCategorias(d.contas, d.ajustes);
  const fim = saldosNoFimDe(d.contas, d.lancamentos, ate);
  const semEnc = d.lancamentos.filter((l) => l?.tipoEspecial !== "encerramento");
  const a = saldosNoFimDe(d.contas, semEnc, mesAnteriorDe(de)), b = saldosNoFimDe(d.contas, semEnc, ate);
  const movResultado = new Map<string, number>(); for (const [cod] of cats) movResultado.set(cod, -((b.get(cod) ?? 0) - (a.get(cod) ?? 0)));
  const balanco: Vetor = {}, dre: Vetor = {};
  for (const [cod, cat] of cats) {
    const s = fim.get(cod) ?? 0; if (s) soma(balanco, cat, s);
    if (ehResultado(cat) || cat === "nao_classificada") { const m = movResultado.get(cod) ?? 0; if (m && ehResultado(cat)) soma(dre, cat, m); }
  }
  return { cats, fim, movResultado, balanco, dre };
}

export function montarBalanco(v: Vetor, naoControladores = 0, diferencaInvestimento = 0): BalancoConsolidado {
  const g = (c: CategoriaDemonstracao) => v[c] ?? 0;
  const disponivel = g("caixa"), estoques = g("estoque");
  const ativoCirculante = disponivel + estoques + g("ac_operacional") + g("investimento_cp");
  const ativoNaoCirculante = g("rlp") + g("investimento") + g("imobilizado") + g("depreciacao_acumulada") + diferencaInvestimento;
  const passivoCirculante = -(g("pc_operacional") + g("emprestimo_cp") + g("dividendos_pagar"));
  const passivoNaoCirculante = -(g("pnc_operacional") + g("emprestimo_lp"));
  const resultado = -CATEGORIAS_RESULTADO.reduce((t, c) => t + g(c), 0);
  const plTotalSemNc = -PL.reduce((t, c) => t + g(c), 0) + resultado;
  const plControladores = plTotalSemNc; // o PL das controladas já saiu na eliminação; os não controladores entram separados
  const plTotal = plControladores + naoControladores;
  const ativoTotal = ativoCirculante + ativoNaoCirculante;
  return semZeroNegativo({ ativoCirculante, disponivel, estoques, ativoNaoCirculante, diferencaInvestimento, ativoTotal, passivoCirculante, passivoNaoCirculante, plControladores, naoControladores, plTotal, passivoMaisPl: passivoCirculante + passivoNaoCirculante + plTotal, naoClassificado: g("nao_classificada") });
}
export function montarDre(v: Vetor, naoControladores = 0): DreConsolidada {
  const g = (c: CategoriaDemonstracao) => v[c] ?? 0;
  const receitaBruta = g("receita_bruta"), deducoes = -g("deducao"), receitaLiquida = receitaBruta - deducoes;
  const custos = -g("custo"), lucroBruto = receitaLiquida - custos, despesas = -g("despesa"), depreciacao = -g("depreciacao");
  const resultadoFinanceiro = g("receita_financeira") + g("despesa_financeira"), outrasReceitas = g("outras_receitas");
  const resultadoAntesTributos = lucroBruto - despesas - depreciacao + resultadoFinanceiro + outrasReceitas;
  const tributosLucro = -g("tributos_lucro"); const lucroLiquido = resultadoAntesTributos - tributosLucro;
  return semZeroNegativo({ receitaBruta, deducoes, receitaLiquida, custos, lucroBruto, despesas, depreciacao, resultadoFinanceiro, outrasReceitas, resultadoAntesTributos, tributosLucro, lucroLiquido, atribuidoControladores: lucroLiquido - naoControladores, atribuidoNaoControladores: naoControladores });
}

const mulBp = (v: number, bp: number) => { const p = BigInt(v) * BigInt(bp); const neg = p < 0n; const a = neg ? -p : p; const q = a / 10000n, r = a % 10000n; const x = Number(r * 2n >= 10000n ? q + 1n : q); return x === 0 ? 0 : neg ? -x : x; };
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Consolida o grupo na competência `ate` (balanço no fim dela) e com a DRE de `de` até `ate`.
 * `dados`: plano e lançamentos de cada empresa do grupo (empresa sem dados entra como aviso).
 */
export function consolidarGrupo(grupo: GrupoEmpresas, dados: Map<string, DadosEmpresa>, de: string, ate: string): Consolidado {
  const avisos: string[] = []; const eliminacoes: Eliminacao[] = [];
  const nums = new Map<string, ReturnType<typeof numerosDaEmpresa>>();
  const colunas: ColunaEmpresa[] = [];
  const membros = [grupo.controladora, ...grupo.membros.map((m) => m.cnpj).filter((c) => c !== grupo.controladora)];
  for (const cnpj of membros) {
    const d = dados.get(cnpj); if (!d) { avisos.push(`A empresa ${cnpj} do grupo não tem escrituração no Contábil deste escritório: ficou fora.`); continue; }
    const n = numerosDaEmpresa(d, de, ate); nums.set(cnpj, n); colunas.push({ cnpj, nome: d.nome, balanco: n.balanco, dre: n.dre });
    if (n.balanco.nao_classificada) avisos.push(`${d.nome}: há conta sem classificação nas demonstrações (${reais(n.balanco.nao_classificada)}); classifique em Demonstrações e relatórios.`);
  }
  const bal: Vetor = {}, dre: Vetor = {};
  for (const c of colunas) { for (const [k, v] of Object.entries(c.balanco)) soma(bal, k as CategoriaDemonstracao, v!); for (const [k, v] of Object.entries(c.dre)) soma(dre, k as CategoriaDemonstracao, v!); }
  const somaSemEliminar = { balanco: montarBalanco({ ...bal }), dre: montarDre({ ...dre }) };

  // ---- intercompanhia (B86(c)): elimina o menor dos dois lados; a diferença fica como divergência a conciliar
  for (const p of grupo.intercompanhia) {
    const na = nums.get(p.a.cnpj), nb = nums.get(p.b.cnpj);
    if (!na || !nb) { avisos.push(`Par intercompanhia "${p.descricao}": empresa fora do grupo ou sem escrituração.`); continue; }
    const ca = na.cats.get(p.a.conta), cb = nb.cats.get(p.b.conta);
    if (!ca || !cb) { avisos.push(`Par intercompanhia "${p.descricao}": conta ${!ca ? p.a.conta : p.b.conta} não existe (ou não é analítica) no plano.`); continue; }
    const va = p.tipo === "saldo" ? (na.fim.get(p.a.conta) ?? 0) : (na.movResultado.get(p.a.conta) ?? 0);
    const vb = p.tipo === "saldo" ? (nb.fim.get(p.b.conta) ?? 0) : (nb.movResultado.get(p.b.conta) ?? 0);
    if (!va && !vb) continue;
    if (va && vb && Math.sign(va) === Math.sign(vb)) { avisos.push(`Par intercompanhia "${p.descricao}": os dois lados estão do mesmo lado (${reais(va)} e ${reais(vb)}); confira as contas — nada eliminado.`); eliminacoes.push({ descricao: p.descricao, tipo: p.tipo, valorCentavos: 0, divergenciaCentavos: Math.abs(va) + Math.abs(vb), detalhe: "Contas do mesmo lado: não eliminado." }); continue; }
    const elim = Math.min(Math.abs(va), Math.abs(vb)); const diverg = Math.abs(Math.abs(va) - Math.abs(vb));
    const alvo = p.tipo === "saldo" ? bal : dre;
    if (elim) { soma(alvo, ca, -Math.sign(va) * elim); soma(alvo, cb, -Math.sign(vb) * elim); }
    eliminacoes.push({ descricao: p.descricao, tipo: p.tipo, valorCentavos: elim, divergenciaCentavos: diverg, detalhe: `${p.a.cnpj} conta ${p.a.conta}: ${reais(Math.abs(va))}; ${p.b.cnpj} conta ${p.b.conta}: ${reais(Math.abs(vb))}.` });
    if (diverg) avisos.push(`Par intercompanhia "${p.descricao}": os lados não batem — diferença de ${reais(diverg)} a conciliar (eliminado só ${reais(elim)}).`);
  }

  // ---- investimento x PL (B86(b)) e participação dos não controladores (item 22 e B94)
  let naoControladoresPl = 0, naoControladoresResultado = 0, diferencaInvestimento = 0, comInvestimento = 0, semInvestimento = 0;
  const ctl = nums.get(grupo.controladora);
  for (const m of grupo.membros.filter((x) => x.cnpj !== grupo.controladora)) {
    const n = nums.get(m.cnpj); if (!n) continue;
    if (!m.contaInvestimento) { semInvestimento++; continue; }
    comInvestimento++;
    if (!ctl) { avisos.push("A controladora não tem escrituração: o investimento não pôde ser eliminado."); continue; }
    const catInv = ctl.cats.get(m.contaInvestimento);
    if (!catInv) { avisos.push(`Conta de investimento ${m.contaInvestimento} não existe no plano da controladora.`); continue; }
    const bp = m.participacaoBp ?? 10000;
    if (!(bp > 0 && bp <= 10000)) { avisos.push(`Participação inválida na empresa ${m.cnpj}.`); continue; }
    const inv = ctl.fim.get(m.contaInvestimento) ?? 0; // devedor +
    // PL da controlada (credor +), com o resultado do período ainda não encerrado
    let plInvestida = 0; for (const c of [...PL, ...CATEGORIAS_RESULTADO]) plInvestida += -(n.balanco[c] ?? 0);
    const parte = mulBp(plInvestida, bp); const nc = plInvestida - parte;
    // B86(b): sai o PL inteiro da controlada (capital, reservas, lucros e o resultado ainda não encerrado) e o investimento;
    // entra a participação dos não controladores; a diferença investimento x parte no PL fica na linha "a conferir".
    for (const c of [...PL, ...CATEGORIAS_RESULTADO]) if (n.balanco[c]) soma(bal, c, -(n.balanco[c] ?? 0));
    soma(bal, catInv, -inv);
    const dif = inv - parte; diferencaInvestimento += dif;
    naoControladoresPl += nc;
    let lucroInvestida = 0; for (const c of CATEGORIAS_RESULTADO) lucroInvestida += n.dre[c] ?? 0;
    naoControladoresResultado += lucroInvestida - mulBp(lucroInvestida, bp);
    eliminacoes.push({ descricao: `Investimento em ${n === undefined ? m.cnpj : (dados.get(m.cnpj)?.nome || m.cnpj)} x PL (${(bp / 100).toFixed(2).replace(".", ",")}%)`, tipo: "investimento", valorCentavos: Math.abs(inv), divergenciaCentavos: Math.abs(dif), detalhe: `Investimento ${reais(inv)}; PL da controlada ${reais(plInvestida)}; parte da controladora ${reais(parte)}; não controladores ${reais(nc)}.` });
    if (dif) avisos.push(`Investimento em ${dados.get(m.cnpj)?.nome || m.cnpj}: ${reais(inv)} contra ${reais(parte)} da parte no PL — diferença de ${reais(dif)} (ágio/mais-valia ou equivalência desatualizada) fica na linha "a conferir".`);
    if (m.contaEquivalencia) {
      const ce = ctl.cats.get(m.contaEquivalencia); const mov = ctl.movResultado.get(m.contaEquivalencia) ?? 0;
      if (!ce) avisos.push(`Conta de equivalência ${m.contaEquivalencia} não existe no plano da controladora.`);
      else if (mov) {
        // sai só da DRE: o lucro da controlada já está somado. No balanço a equivalência fica no PL da controladora (é a parte
        // dela no lucro da controlada), e o investimento foi comparado com a parte no PL.
        soma(dre, ce, -mov);
        eliminacoes.push({ descricao: `Equivalência patrimonial de ${dados.get(m.cnpj)?.nome || m.cnpj}`, tipo: "equivalencia", valorCentavos: Math.abs(mov), divergenciaCentavos: 0, detalhe: `Resultado de equivalência ${reais(mov)} eliminado da DRE (o lucro da controlada já está somado).` });
      }
    } else if (ctl) avisos.push(`Informe a conta de equivalência patrimonial da controladora para ${dados.get(m.cnpj)?.nome || m.cnpj} (senão o lucro dela pode sair em dobro na DRE consolidada).`);
  }

  // ---- lucro não realizado em estoques (B86(c)): valor informado pela pessoa
  const lnr = Number(grupo.lucroNaoRealizadoCentavos || 0);
  if (Number.isSafeInteger(lnr) && lnr > 0) {
    soma(bal, "estoque", -lnr); soma(bal, "custo", lnr); soma(dre, "custo", -lnr);
    eliminacoes.push({ descricao: "Lucro não realizado nos estoques (vendas entre as empresas)", tipo: "estoque", valorCentavos: lnr, divergenciaCentavos: 0, detalhe: grupo.lucroNaoRealizadoNota || "Valor informado." });
  }

  const balanco = montarBalanco(bal, naoControladoresPl, diferencaInvestimento);
  const dreC = montarDre(dre, naoControladoresResultado);
  if (balanco.ativoTotal !== balanco.passivoMaisPl) avisos.push(`O balanço consolidado não fecha: ativo ${reais(balanco.ativoTotal)} x passivo + PL ${reais(balanco.passivoMaisPl)} (diferença ${reais(balanco.ativoTotal - balanco.passivoMaisPl)}). Confira as contas sem classificação e os saldos iniciais.`);
  const tipo = comInvestimento && semInvestimento ? "mista" : comInvestimento ? "consolidada" : "combinada";
  return { grupo: grupo.nome, competencia: ate, de, tipo, colunas, eliminacoes, balanco, dre: dreC, somaSemEliminar, avisos, fonte: FONTE_CONSOLIDACAO, aConfirmar: A_CONFIRMAR_CONSOLIDACAO };
}

const sem = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const palavrasDoNome = (nome: string) => sem(nome).replace(/\b(ltda|me|epp|eireli|s\/?a|sa|comercio|servicos|industria|de|da|do|e)\b/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
/**
 * Sugere contas intercompanhia: contas analíticas de uma empresa do grupo cuja descrição cita o nome (ou o CNPJ) de outra empresa
 * do grupo. Só SUGESTÃO: a pessoa confirma o par.
 */
export function sugerirContasIntercompanhia(dados: DadosEmpresa[]): Array<{ cnpj: string; conta: string; descricao: string; outraCnpj: string; outraNome: string; categoria: CategoriaDemonstracao }> {
  const saida: Array<{ cnpj: string; conta: string; descricao: string; outraCnpj: string; outraNome: string; categoria: CategoriaDemonstracao }> = [];
  for (const d of dados) {
    const cats = mapaCategorias(d.contas, d.ajustes);
    for (const c of d.contas.filter((x) => x.tipo === "analitica")) {
      const desc = sem(c.descricao); const dig = String(c.descricao).replace(/\D/g, "");
      for (const o of dados) {
        if (o.cnpj === d.cnpj) continue;
        const pal = palavrasDoNome(o.nome);
        const cita = (dig.length >= 8 && o.cnpj.startsWith(dig.slice(0, 8))) || (pal.length > 0 && pal.slice(0, 2).every((w) => desc.includes(w)));
        if (cita) saida.push({ cnpj: d.cnpj, conta: c.codigo, descricao: c.descricao, outraCnpj: o.cnpj, outraNome: o.nome, categoria: cats.get(c.codigo) || "nao_classificada" });
      }
    }
  }
  return saida;
}

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function htmlRelatorioConsolidado(c: Consolidado, escritorio = ""): string {
  const tr = (r: string, v: number, forte = false) => `<tr${forte ? ' class="forte"' : ""}><td>${r}</td><td class="v">${reais(v)}</td></tr>`;
  const b = c.balanco, d = c.dre;
  const mes = `${c.competencia.slice(5)}/${c.competencia.slice(0, 4)}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Demonstrações ${c.tipo === "combinada" ? "combinadas" : "consolidadas"} ${esc(c.grupo)} ${mes}</title><style>body{font:12px Arial,sans-serif;margin:20px;color:#0f172a}h1{font-size:16px;margin:0}h2{font-size:13px;margin-top:16px}table{width:100%;border-collapse:collapse;margin-top:6px}td,th{border:1px solid #cbd5e1;padding:4px 6px;text-align:left}.v{text-align:right;white-space:nowrap}.forte td{font-weight:bold;background:#f1f5f9}.nota{color:#475569;font-size:11px}</style></head><body>
<h1>Demonstrações ${c.tipo === "combinada" ? "combinadas (gerenciais)" : "consolidadas"} — ${esc(c.grupo)}</h1><p class="nota">Balanço em ${mes} · DRE de ${c.de.slice(5)}/${c.de.slice(0, 4)} a ${mes} · empresas: ${c.colunas.map((x) => esc(x.nome)).join(", ")}${escritorio ? ` · ${esc(escritorio)}` : ""}</p>
<h2>Balanço patrimonial consolidado</h2><table>${tr("Ativo circulante", b.ativoCirculante)}${tr("Ativo não circulante", b.ativoNaoCirculante - b.diferencaInvestimento)}${b.diferencaInvestimento ? tr("Diferença do investimento a conferir (ágio/mais-valia)", b.diferencaInvestimento) : ""}${tr("Total do ativo", b.ativoTotal, true)}${tr("Passivo circulante", b.passivoCirculante)}${tr("Passivo não circulante", b.passivoNaoCirculante)}${tr("Patrimônio líquido dos controladores", b.plControladores)}${b.naoControladores ? tr("Participação dos não controladores", b.naoControladores) : ""}${tr("Total do passivo e PL", b.passivoMaisPl, true)}</table>
<h2>DRE consolidada</h2><table>${tr("Receita bruta", d.receitaBruta)}${tr("(−) Deduções", -d.deducoes)}${tr("Receita líquida", d.receitaLiquida, true)}${tr("(−) Custos", -d.custos)}${tr("Lucro bruto", d.lucroBruto, true)}${tr("(−) Despesas operacionais", -d.despesas)}${tr("(−) Depreciação/amortização", -d.depreciacao)}${tr("Resultado financeiro", d.resultadoFinanceiro)}${tr("Outras receitas", d.outrasReceitas)}${tr("Resultado antes do IRPJ e da CSLL", d.resultadoAntesTributos, true)}${tr("(−) IRPJ e CSLL", -d.tributosLucro)}${tr("Lucro (prejuízo) líquido", d.lucroLiquido, true)}${d.atribuidoNaoControladores ? `${tr("Atribuído aos controladores", d.atribuidoControladores)}${tr("Atribuído aos não controladores", d.atribuidoNaoControladores)}` : ""}</table>
<h2>Eliminações entre as empresas</h2>${c.eliminacoes.length ? `<table><tr><th>Eliminação</th><th class="v">Valor</th><th class="v">Diferença a conciliar</th></tr>${c.eliminacoes.map((e) => `<tr><td>${esc(e.descricao)}<br><span class="nota">${esc(e.detalhe)}</span></td><td class="v">${reais(e.valorCentavos)}</td><td class="v">${e.divergenciaCentavos ? reais(e.divergenciaCentavos) : "—"}</td></tr>`).join("")}</table>` : "<p>Nenhuma conta intercompanhia informada.</p>"}
${c.avisos.length ? `<h2>Avisos</h2><ul>${c.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
<p class="nota">Base: ${esc(c.fonte)} Relatório gerencial calculado dos lançamentos aprovados; revise antes de assinar ou publicar.</p>
<script>window.onload=function(){window.print()}</script></body></html>`;
}
