// Bloco K da ECD (Conglomerados Econômicos): a escrituração consolidada que vai DENTRO da ECD da empresa consolidadora.
//
// FONTE (leiaute): Manual de Orientação do Leiaute 9 da ECD (Receita Federal — Portal Sped), Bloco K:
//  K001 abertura (IND_DAD) · K030 período da escrituração consolidada (DT_INI, DT_FIN) · K100 empresas consolidadas (COD_PAIS,
//  EMP_COD, CNPJ, NOME, PER_PART, EVENTO, PER_CONS, DATA_INI_EMP, DATA_FIN_EMP) · K110 eventos societários (EVENTO 1–8, DT_EVENTO) ·
//  K115 empresas do evento (EMP_COD_PART, COND_PART 1–3, PER_EVT) · K200 plano de contas consolidado (COD_NAT, IND_CTA, NIVEL,
//  COD_CTA, COD_CTA_SUP, CTA) · K210 mapeamento das contas das empresas (COD_EMP, COD_CTA_EMP) · K300 saldos consolidados (COD_CTA,
//  VAL_AG/IND, VAL_EL/IND, VAL_CS/IND; VAL_CS = VAL_AG − VAL_EL) · K310 empresas detentoras das parcelas eliminadas (EMP_COD_PARTE,
//  VALOR, IND_VALOR) · K315 contrapartes (EMP_COD_CONTRA, COD_CONTRA, VALOR, IND_VALOR; a soma do K310 com os K315 dele é zero;
//  EMP_COD_CONTRA consta no K100; COD_CONTRA existe em algum K300 e é diferente da conta do K300; VALOR > 0) · K990 (QTD_LIN_K).
//  Registro 0000, campo 20 (IND_ESC_CONS) = "S" quando há escrituração consolidada.
// QUEM ENTREGA: a controladora obrigada a elaborar demonstrações consolidadas — Lei 6.404/1976, art. 249 (companhia aberta com
//  mais de 30% do PL em controladas) e art. 275 (grupo de sociedades); CPC 36 (R3). A IN RFB 2.003/2021 (arts. 3º e 5º) diz quem
//  entrega a ECD e o prazo (último dia útil de junho), mas não detalha o Bloco K.
// O que não foi conferido em texto oficial nesta versão fica em A_CONFIRMAR_BLOCO_K e aparece na tela.
import type { ContaPlano, LancamentoContabil } from "../types";
import { CATEGORIAS_RESULTADO, mapaCategorias, saldosNoFimDe, type CategoriaDemonstracao } from "./demonstracoesAvancadas";
import type { DadosEmpresa, GrupoEmpresas } from "./consolidacao";
import { contaPai, naturezasDasContas, textoECD, type CodigoNaturezaConta } from "../services/ecdService";

export const FONTE_BLOCO_K = "Manual de Orientação do Leiaute 9 da ECD (Receita Federal / Portal Sped) — Bloco K (K001, K030, K100, K110, K115, K200, K210, K300, K310, K315, K990) e registro 0000, campo 20 (IND_ESC_CONS = S). Quem entrega: controladora obrigada às demonstrações consolidadas (Lei 6.404/1976, arts. 249 e 275; CPC 36 (R3)). Entrega e prazo da ECD: IN RFB 2.003/2021, arts. 3º e 5º.";
export const A_CONFIRMAR_BLOCO_K = [
  "Saldos do K300: o sistema informa os saldos de 31/12 ANTES do encerramento do resultado (contas de resultado com o movimento do ano), para a soma consolidada zerar. Confirme no manual vigente.",
  "COD_PAIS do K100: 01058 (Brasil na tabela de países do Banco Central, com 5 dígitos). Empresas no exterior não são geradas.",
  "CNPJ do K100 (campo numérico de 8 posições): o sistema usa a raiz (8 primeiras posições). Com o CNPJ alfanumérico, confira no PGE.",
  "PER_CONS = 100% (consolidação integral). Consolidação proporcional (controle compartilhado) não é feita.",
  "Empresa do grupo sem investimento da controladora (controle comum): entra com a participação informada (ou 100%).",
  "Ágio/mais-valia (CPC 15): a diferença entre o investimento e a parte no PL fica na própria conta de investimento consolidada, com aviso.",
  "Ano a partir do qual o Bloco K passou a ser exigido: não conferido em texto oficial.",
];
/** Tabela de países do Banco Central: Brasil = 1058 (campo de 5 posições). A confirmar o zero à esquerda. */
export const COD_PAIS_BRASIL = "01058";
export const EVENTOS_K110: Record<number, string> = { 1: "Aquisição", 2: "Alienação", 3: "Fusão", 4: "Cisão parcial", 5: "Cisão total", 6: "Incorporação", 7: "Extinção", 8: "Constituição" };
export const CONDICOES_K115: Record<number, string> = { 1: "Sucessora", 2: "Adquirente", 3: "Alienante" };

export interface EventoBlocoK { cnpj: string; evento: number; data: string; participantes: Array<{ cnpj: string; condicao: number; percentualBp: number }> }
export interface ConfigBlocoK {
  /** cnpj → conta da empresa → conta do plano consolidado (plano da controladora). A controladora mapeia para ela mesma. */
  mapa?: Record<string, Record<string, string>>;
  /** Contas mapeadas à mão (o robô nunca troca): cnpj → contas. */
  manuais?: Record<string, string[]>;
  /** Conta do PL consolidado para a participação dos não controladores (quando a participação é menor que 100%). */
  contaNaoControladores?: string;
  /** Lucro não realizado nos estoques: empresa que tem o estoque e contas consolidadas de estoque e de custo. */
  lnr?: { cnpj: string; contaEstoque: string; contaCusto: string };
  eventos?: EventoBlocoK[];
  /** Participação total do conglomerado na empresa (pontos-base), quando não há conta de investimento. */
  participacaoBp?: Record<string, number>;
}

export interface Perna { cnpj: string; conta: string; /** lançamento de eliminação: débito +, crédito − (centavos) */ valor: number }
export interface LancEliminacao { descricao: string; pernas: Perna[] }
export interface LinhaK300 { conta: string; descricao: string; ag: number; el: number; cs: number; detentoras: Array<{ cnpj: string; valor: number; contras: Array<{ cnpj: string; conta: string; valor: number }> }> }
export interface ContaSemMapa { cnpj: string; nome: string; conta: string; descricao: string; saldo: number; sugestao?: { conta: string; motivo: string } }
export interface ResultadoBlocoK {
  ok: boolean; ano: number; erros: string[]; avisos: string[]; semMapeamento: ContaSemMapa[];
  linhas: string[] | null; empresas: Array<{ empCod: string; cnpj: string; nome: string; perPartBp: number }>;
  k300: LinhaK300[]; eliminacoes: LancEliminacao[];
  resumo: { empresas: number; contasK200: number; contasK300: number; eliminacoes: number; totalEliminado: number; linhas: number };
  fonte: string; aConfirmar: string[];
}

const sem = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const PL: CategoriaDemonstracao[] = ["capital", "reservas", "lucros_acumulados", "pl_outros"];
const ordenar = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });
const mulBp = (v: number, bp: number) => { const p = BigInt(v) * BigInt(bp); const neg = p < 0n; const a = neg ? -p : p; const q = a / 10000n, r = a % 10000n; const x = Number(r * 2n >= 10000n ? q + 1n : q); return x === 0 ? 0 : neg ? -x : x; };
/** Valor do leiaute: absoluto, vírgula decimal (N 19,2). */
export const valorK = (c: number) => { const a = Math.abs(Math.round(c)); return `${Math.floor(a / 100)},${String(a % 100).padStart(2, "0")}`; };
const dc = (c: number) => (c < 0 ? "C" : "D");
/** Percentual em pontos-base → "100,0000" (N 8, 4 decimais). */
export const percentualK = (bp: number) => { const v = Math.round(bp * 100); return `${Math.floor(v / 10000)},${String(v % 10000).padStart(4, "0")}`; };
const dataK = (iso: string) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Sugestão de mapeamento das contas de uma empresa do grupo para o plano consolidado (plano da controladora), só onde está vazio:
 * mesmo código e descrição → mesma descrição (única) → mesmo código com a mesma natureza. Sem certeza, fica sem sugestão.
 */
export function sugerirMapeamentoBlocoK(planoCons: ContaPlano[], contasEmp: ContaPlano[], atual: Record<string, string> = {}): Record<string, { conta: string; motivo: string }> {
  const an = planoCons.filter((c) => c.tipo === "analitica");
  const porCodigo = new Map(an.map((c) => [c.codigo, c]));
  const porDesc = new Map<string, ContaPlano[]>(); for (const c of an) { const k = sem(c.descricao); porDesc.set(k, [...(porDesc.get(k) || []), c]); }
  const natCons = naturezasDasContas(planoCons), natEmp = naturezasDasContas(contasEmp);
  const saida: Record<string, { conta: string; motivo: string }> = {};
  for (const c of contasEmp.filter((x) => x.tipo === "analitica")) {
    if (atual[c.codigo]) continue;
    const mesmo = porCodigo.get(c.codigo);
    if (mesmo && sem(mesmo.descricao) === sem(c.descricao)) { saida[c.codigo] = { conta: mesmo.codigo, motivo: "mesmo código e mesma descrição" }; continue; }
    const iguais = porDesc.get(sem(c.descricao)) || [];
    if (iguais.length === 1 && natCons.get(iguais[0].codigo) === natEmp.get(c.codigo)) { saida[c.codigo] = { conta: iguais[0].codigo, motivo: "mesma descrição" }; continue; }
    if (mesmo && natEmp.get(c.codigo) && natCons.get(mesmo.codigo) === natEmp.get(c.codigo)) saida[c.codigo] = { conta: mesmo.codigo, motivo: "mesmo código (descrição diferente — confira)" };
  }
  return saida;
}

/** Saldos de 31/12 do ano ANTES do encerramento do resultado do próprio ano (devedor +), por conta analítica. */
export function saldosAntesDoEncerramento(contas: ContaPlano[], lancamentos: LancamentoContabil[], ano: number): Map<string, number> {
  const semEnc = lancamentos.filter((l) => !(l?.tipoEspecial === "encerramento" && String(l.data || "").slice(0, 4) === String(ano)));
  return saldosNoFimDe(contas, semEnc, `${ano}-12`);
}

/** Lançamento de eliminação → pares (débito x crédito) com valores inteiros, sem rateio. */
function emPares(l: LancEliminacao): Array<{ d: Perna; c: Perna; v: number }> {
  const deb = l.pernas.filter((p) => p.valor > 0).map((p) => ({ ...p, r: p.valor }));
  const cre = l.pernas.filter((p) => p.valor < 0).map((p) => ({ ...p, r: -p.valor }));
  const out: Array<{ d: Perna; c: Perna; v: number }> = [];
  let i = 0, j = 0;
  while (i < deb.length && j < cre.length) {
    const v = Math.min(deb[i].r, cre[j].r);
    if (v > 0) out.push({ d: deb[i], c: cre[j], v });
    deb[i].r -= v; cre[j].r -= v;
    if (!deb[i].r) i++; if (!cre[j].r) j++;
  }
  return out;
}

export interface EntradaBlocoK { grupo: GrupoEmpresas; dados: Map<string, DadosEmpresa>; ano: number; naturezaPorGrupo?: Record<string, CodigoNaturezaConta> }

export function montarBlocoK({ grupo, dados, ano, naturezaPorGrupo = {} }: EntradaBlocoK): ResultadoBlocoK {
  const erros: string[] = [], avisos: string[] = [];
  const cfg: ConfigBlocoK = grupo.blocoK || {};
  const semMapeamento: ContaSemMapa[] = [];
  const base = { ano, erros, avisos, semMapeamento, fonte: FONTE_BLOCO_K, aConfirmar: A_CONFIRMAR_BLOCO_K };
  const falha = (): ResultadoBlocoK => ({ ...base, ok: false, linhas: null, empresas: [], k300: [], eliminacoes: [], resumo: { empresas: 0, contasK200: 0, contasK300: 0, eliminacoes: 0, totalEliminado: 0, linhas: 0 } });
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) { erros.push("Ano inválido."); return falha(); }
  const ctl = dados.get(grupo.controladora);
  if (!ctl) { erros.push(`A controladora (${grupo.controladora}) não tem escrituração no Contábil deste escritório: o Bloco K vai na ECD dela.`); return falha(); }
  const cnpjs = [grupo.controladora, ...grupo.membros.map((m) => m.cnpj).filter((c) => c !== grupo.controladora)].filter((c, i, a) => a.indexOf(c) === i);
  for (const c of cnpjs) if (!dados.has(c)) erros.push(`A empresa ${c} do grupo não tem escrituração no Contábil deste escritório (precisa dos saldos dela para consolidar).`);
  if (cnpjs.length < 2) erros.push("O grupo precisa de pelo menos duas empresas.");
  if (cnpjs.length > 9999) erros.push("Mais de 9.999 empresas no grupo (EMP_COD tem 4 posições).");
  const empCod = new Map(cnpjs.map((c, i) => [c, String(i + 1).padStart(4, "0")]));
  const nomeDe = (c: string) => dados.get(c)?.nome || c;

  // ---------- plano consolidado (K200) = plano da controladora
  const plano = ctl.contas.slice().sort((a, b) => ordenar(a.codigo, b.codigo));
  const porCodigo = new Map(plano.map((c) => [c.codigo, c]));
  const sinteticas = plano.filter((c) => c.tipo === "sintetica");
  const pais = new Map(plano.map((c) => [c.codigo, c.nivel > 1 ? contaPai(c, sinteticas) : null]));
  for (const c of plano) if (c.nivel > 1 && !pais.get(c.codigo)) erros.push(`Plano consolidado: conta ${c.codigo} sem conta superior (sintética) identificável pelo código.`);
  if (porCodigo.size !== plano.length) erros.push("Plano consolidado com código de conta repetido.");
  const natureza = naturezasDasContas(plano, naturezaPorGrupo);
  const semNat = [...new Set(plano.filter((c) => !natureza.get(c.codigo)).map((c) => { let t = c; while (pais.get(t.codigo)) t = pais.get(t.codigo)!; return t.codigo; }))];
  if (semNat.length) erros.push(`Plano consolidado: defina a natureza (Ativo, Passivo, PL, Resultado…) dos grupos ${semNat.join(", ")} na tela da ECD da controladora.`);
  const analiticaCons = (cod: string | undefined) => !!cod && porCodigo.get(cod)?.tipo === "analitica";

  // ---------- saldos por empresa e mapeamento (K210)
  const saldos = new Map<string, Map<string, number>>();
  const cats = new Map<string, Map<string, CategoriaDemonstracao>>();
  const mapaDe = (cnpj: string): Record<string, string> => (cnpj === grupo.controladora ? Object.fromEntries(plano.filter((c) => c.tipo === "analitica").map((c) => [c.codigo, c.codigo])) : (cfg.mapa?.[cnpj] || {}));
  const consDe = (cnpj: string, conta: string): string | null => { const d = mapaDe(cnpj)[conta]; return analiticaCons(d) ? d : null; };
  const AG = new Map<string, number>();
  for (const cnpj of cnpjs) {
    const d = dados.get(cnpj); if (!d) continue;
    const s = saldosAntesDoEncerramento(d.contas, d.lancamentos, ano); saldos.set(cnpj, s);
    cats.set(cnpj, mapaCategorias(d.contas, d.ajustes));
    // resultado de anos anteriores que ficou nas contas de resultado (sem encerramento): avisa
    const ant = saldosNoFimDe(d.contas, d.lancamentos, `${ano - 1}-12`); const catsE = cats.get(cnpj)!;
    const restoAnt = [...catsE].filter(([, ct]) => (CATEGORIAS_RESULTADO as string[]).includes(ct)).reduce((t, [cod]) => t + (ant.get(cod) ?? 0), 0);
    if (restoAnt) avisos.push(`${nomeDe(cnpj)}: o resultado de ${ano - 1} não foi encerrado (${reais(Math.abs(restoAnt))} ainda nas contas de resultado) — ele entra no resultado de ${ano} no Bloco K. Faça o encerramento de ${ano - 1}.`);
    const sug = cnpj === grupo.controladora ? {} : sugerirMapeamentoBlocoK(plano, d.contas, mapaDe(cnpj));
    for (const c of d.contas.filter((x) => x.tipo === "analitica")) {
      const v = s.get(c.codigo) ?? 0;
      const destino = consDe(cnpj, c.codigo);
      if (!destino) { if (v) semMapeamento.push({ cnpj, nome: nomeDe(cnpj), conta: c.codigo, descricao: c.descricao, saldo: v, ...(sug[c.codigo] ? { sugestao: sug[c.codigo] } : {}) }); continue; }
      if (v) AG.set(destino, (AG.get(destino) ?? 0) + v);
    }
    const invalidas = Object.entries(mapaDe(cnpj)).filter(([, dest]) => !analiticaCons(dest));
    if (cnpj !== grupo.controladora && invalidas.length) avisos.push(`${nomeDe(cnpj)}: ${invalidas.length} mapeamento(s) apontam para conta que não é analítica no plano da controladora (ex.: ${invalidas[0][0]} → ${invalidas[0][1]}); mapeie de novo.`);
  }
  if (semMapeamento.length) erros.push(`${semMapeamento.length} conta(s) com saldo sem mapeamento para o plano consolidado (ex.: ${semMapeamento.slice(0, 3).map((x) => `${x.nome} ${x.conta}`).join("; ")}). Use "Mapear automático" e confira o resto em Consolidação do grupo › Bloco K.`);

  // ---------- eliminações (lançamentos balanceados, em contas consolidadas)
  const elim: LancEliminacao[] = [];
  const s = (cnpj: string, conta: string) => saldos.get(cnpj)?.get(conta) ?? 0;
  for (const p of grupo.intercompanhia) {
    if (!saldos.has(p.a.cnpj) || !saldos.has(p.b.cnpj)) continue;
    const va = s(p.a.cnpj, p.a.conta), vb = s(p.b.cnpj, p.b.conta);
    if (!va && !vb) continue;
    const ka = consDe(p.a.cnpj, p.a.conta), kb = consDe(p.b.cnpj, p.b.conta);
    if (!ka || !kb) { erros.push(`Par intercompanhia "${p.descricao}": conta ${!ka ? `${p.a.conta} de ${nomeDe(p.a.cnpj)}` : `${p.b.conta} de ${nomeDe(p.b.cnpj)}`} sem mapeamento para o plano consolidado.`); continue; }
    if (va && vb && Math.sign(va) === Math.sign(vb)) { avisos.push(`Eliminação que não fecha — par "${p.descricao}": os dois lados estão do mesmo lado (${reais(va)} e ${reais(vb)}); nada eliminado.`); continue; }
    const v = Math.min(Math.abs(va), Math.abs(vb)); const diverg = Math.abs(Math.abs(va) - Math.abs(vb));
    if (diverg) avisos.push(`Eliminação que não fecha — par "${p.descricao}": ${nomeDe(p.a.cnpj)} ${reais(Math.abs(va))} x ${nomeDe(p.b.cnpj)} ${reais(Math.abs(vb))}; eliminado só ${reais(v)}, diferença de ${reais(diverg)} a conciliar.`);
    if (!v) continue;
    if (ka === kb) { avisos.push(`Par "${p.descricao}": as duas contas caem na mesma conta consolidada (${ka}); a eliminação se anula nela e não entra no K300.`); continue; }
    elim.push({ descricao: p.descricao, pernas: [{ cnpj: p.a.cnpj, conta: ka, valor: -Math.sign(va) * v }, { cnpj: p.b.cnpj, conta: kb, valor: -Math.sign(vb) * v }] });
  }
  for (const m of grupo.membros.filter((x) => x.cnpj !== grupo.controladora && x.contaInvestimento)) {
    if (!saldos.has(m.cnpj)) continue;
    const bp = m.participacaoBp ?? 10000;
    const kInv = consDe(grupo.controladora, m.contaInvestimento!);
    if (!kInv) { erros.push(`Conta de investimento ${m.contaInvestimento} não é analítica no plano da controladora.`); continue; }
    const inv = s(grupo.controladora, m.contaInvestimento!);
    const catsE = cats.get(m.cnpj)!;
    const pernas: Perna[] = []; let parte = 0, nc = 0, faltou = false;
    for (const [cod, ct] of catsE) {
      if (!PL.includes(ct)) continue;
      const credito = -(s(m.cnpj, cod)); if (!credito) continue;
      const k = consDe(m.cnpj, cod); if (!k) { faltou = true; continue; }
      pernas.push({ cnpj: m.cnpj, conta: k, valor: credito }); // débito no PL da controlada (sai inteiro)
      const p = mulBp(credito, bp); parte += p; nc += credito - p;
    }
    if (faltou) { erros.push(`Investimento em ${nomeDe(m.cnpj)}: há conta do PL dela sem mapeamento para o plano consolidado.`); continue; }
    let eq = 0;
    if (m.contaEquivalencia) {
      const kEq = consDe(grupo.controladora, m.contaEquivalencia);
      eq = -(s(grupo.controladora, m.contaEquivalencia));
      if (!kEq) { erros.push(`Conta de equivalência ${m.contaEquivalencia} não é analítica no plano da controladora.`); continue; }
      if (eq) pernas.push({ cnpj: grupo.controladora, conta: kEq, valor: eq });
    } else {
      const lucro = [...catsE].filter(([, ct]) => (CATEGORIAS_RESULTADO as string[]).includes(ct)).reduce((t, [cod]) => t - s(m.cnpj, cod), 0);
      if (lucro) avisos.push(`Investimento em ${nomeDe(m.cnpj)}: informe a conta de equivalência patrimonial da controladora (senão o lucro da controlada sai em dobro e o investimento não fecha).`);
    }
    const elimInv = parte + eq;
    if (elimInv) pernas.push({ cnpj: grupo.controladora, conta: kInv, valor: -elimInv });
    if (nc) {
      if (!analiticaCons(cfg.contaNaoControladores)) { erros.push(`Participação de ${(bp / 100).toFixed(2).replace(".", ",")}% em ${nomeDe(m.cnpj)}: escolha a conta do PL consolidado para a participação dos não controladores (Consolidação do grupo › Bloco K).`); continue; }
      pernas.push({ cnpj: m.cnpj, conta: cfg.contaNaoControladores!, valor: -nc });
    }
    const dif = inv - elimInv;
    if (dif) avisos.push(`Eliminação que não fecha — investimento em ${nomeDe(m.cnpj)}: ${reais(inv)} na controladora x ${reais(elimInv)} (parte no PL${eq ? " + equivalência do ano" : ""}); a diferença de ${reais(dif)} fica na conta de investimento consolidada (ágio/mais-valia ou equivalência desatualizada — a conferir).`);
    if (pernas.some((x) => x.valor)) elim.push({ descricao: `Investimento em ${nomeDe(m.cnpj)} x PL (${(bp / 100).toFixed(2).replace(".", ",")}%)`, pernas: pernas.filter((x) => x.valor) });
  }
  const lnr = Number(grupo.lucroNaoRealizadoCentavos || 0);
  if (Number.isSafeInteger(lnr) && lnr > 0) {
    const l = cfg.lnr;
    if (!l || !cnpjs.includes(l.cnpj) || !analiticaCons(l.contaEstoque) || !analiticaCons(l.contaCusto)) erros.push(`Lucro não realizado nos estoques (${reais(lnr)}): escolha a empresa que tem o estoque e as contas consolidadas de estoque e de custo (Consolidação do grupo › Bloco K).`);
    else elim.push({ descricao: "Lucro não realizado nos estoques", pernas: [{ cnpj: l.cnpj, conta: l.contaCusto, valor: lnr }, { cnpj: l.cnpj, conta: l.contaEstoque, valor: -lnr }] });
  }
  for (const l of elim) if (l.pernas.reduce((t, p) => t + p.valor, 0) !== 0) erros.push(`Eliminação "${l.descricao}" não fecha (débitos diferentes dos créditos).`);

  // ---------- K300 / K310 / K315
  const EL = new Map<string, Map<string, Map<string, number>>>(); // conta → detentora → "cnpj|conta" contra → valor (contra)
  const addEl = (conta: string, det: string, contraCnpj: string, contraConta: string, valorDet: number) => {
    if (!EL.has(conta)) EL.set(conta, new Map()); const m = EL.get(conta)!;
    if (!m.has(det)) m.set(det, new Map()); const k = `${contraCnpj}|${contraConta}`; const x = m.get(det)!;
    x.set(k, (x.get(k) ?? 0) - valorDet); // K315 = −K310
  };
  for (const l of elim) for (const { d, c, v } of emPares(l)) {
    if (d.conta === c.conta) continue; // mesmo efeito nos dois lados da mesma conta: não altera o saldo
    addEl(d.conta, d.cnpj, c.cnpj, c.conta, -v); // débito de eliminação = valor eliminado credor
    addEl(c.conta, c.cnpj, d.cnpj, d.conta, v);
  }
  const k300: LinhaK300[] = [];
  for (const conta of [...new Set([...AG.keys(), ...EL.keys()])].sort(ordenar)) {
    const ag = AG.get(conta) ?? 0;
    const detentoras = [...(EL.get(conta) || new Map())].map(([cnpj, contras]) => ({ cnpj, contras: [...contras].map(([k, v]) => ({ cnpj: k.split("|")[0], conta: k.split("|")[1], valor: v })).filter((x) => x.valor).sort((a, b) => ordenar(empCod.get(a.cnpj)! + a.conta, empCod.get(b.cnpj)! + b.conta)) }))
      .map((x) => ({ ...x, valor: -x.contras.reduce((t, y) => t + y.valor, 0) })).filter((x) => x.valor).sort((a, b) => ordenar(empCod.get(a.cnpj)!, empCod.get(b.cnpj)!));
    const el = detentoras.reduce((t, x) => t + x.valor, 0);
    if (!ag && !el) continue;
    k300.push({ conta, descricao: porCodigo.get(conta)?.descricao || conta, ag, el, cs: ag - el, detentoras });
  }
  const somaCs = k300.reduce((t, x) => t + x.cs, 0);
  if (somaCs) erros.push(`Os saldos consolidados não zeram (diferença ${reais(somaCs)}): confira saldos iniciais e contas de compensação das empresas.`);

  // ---------- K100 (participação, eventos)
  const eventos = (cfg.eventos || []).filter((e) => cnpjs.includes(e.cnpj) && String(e.data || "").startsWith(String(ano)));
  for (const e of eventos) {
    if (!EVENTOS_K110[e.evento]) erros.push(`Evento societário de ${nomeDe(e.cnpj)}: tipo ${e.evento} não existe (1 a 8).`);
    if (!ISO.test(e.data)) erros.push(`Evento societário de ${nomeDe(e.cnpj)}: data inválida.`);
    if (!e.participantes?.length) erros.push(`Evento societário de ${nomeDe(e.cnpj)}: informe as empresas participantes (K115).`);
    for (const p of e.participantes || []) {
      if (!empCod.has(p.cnpj)) erros.push(`Evento de ${nomeDe(e.cnpj)}: participante ${p.cnpj} não está no grupo.`);
      if (!CONDICOES_K115[p.condicao]) erros.push(`Evento de ${nomeDe(e.cnpj)}: condição do participante inválida (1 sucessora, 2 adquirente, 3 alienante).`);
      if (!(p.percentualBp >= 0 && p.percentualBp <= 10000)) erros.push(`Evento de ${nomeDe(e.cnpj)}: percentual do participante inválido.`);
    }
  }
  const empresas = cnpjs.map((cnpj) => {
    const m = grupo.membros.find((x) => x.cnpj === cnpj);
    const perPartBp = cnpj === grupo.controladora ? 10000 : m?.contaInvestimento ? (m.participacaoBp ?? 10000) : (cfg.participacaoBp?.[cnpj] ?? 10000);
    if (cnpj !== grupo.controladora && !m?.contaInvestimento && cfg.participacaoBp?.[cnpj] === undefined) avisos.push(`${nomeDe(cnpj)} entra no K100 com participação de 100% (sem conta de investimento na controladora — controle comum). Confira.`);
    return { empCod: empCod.get(cnpj)!, cnpj, nome: nomeDe(cnpj), perPartBp };
  });

  if (erros.length) return { ...falha(), empresas, k300, eliminacoes: elim };

  // ---------- linhas
  const reg = (...c: Array<string | number>) => `|${c.map(String).join("|")}|`;
  const L: string[] = [reg("K001", 0), reg("K030", `0101${ano}`, `3112${ano}`)];
  for (const e of empresas) {
    const evs = eventos.filter((x) => x.cnpj === e.cnpj).sort((a, b) => a.data.localeCompare(b.data));
    let ini = `${ano}-01-01`, fim = `${ano}-12-31`;
    for (const ev of evs) { if (ev.evento === 1 || ev.evento === 8) ini = ev.data; if ([2, 5, 6, 7].includes(ev.evento)) fim = ev.data; }
    const raiz = e.cnpj.replace(/[^0-9A-Za-z]/g, "").toUpperCase().slice(0, 8);
    L.push(reg("K100", COD_PAIS_BRASIL, e.empCod, raiz, textoECD(e.nome), percentualK(e.perPartBp), evs.length ? "S" : "N", percentualK(10000), dataK(ini), dataK(fim)));
    for (const ev of evs) {
      L.push(reg("K110", ev.evento, dataK(ev.data)));
      for (const p of ev.participantes) L.push(reg("K115", empCod.get(p.cnpj)!, p.condicao, percentualK(p.percentualBp)));
    }
  }
  const k210 = new Map<string, Array<{ emp: string; conta: string }>>();
  for (const cnpj of cnpjs) for (const [contaEmp, dest] of Object.entries(mapaDe(cnpj))) {
    if (!analiticaCons(dest) || !dados.get(cnpj)?.contas.some((c) => c.codigo === contaEmp && c.tipo === "analitica")) continue;
    k210.set(dest, [...(k210.get(dest) || []), { emp: empCod.get(cnpj)!, conta: contaEmp }]);
  }
  for (const c of plano) {
    L.push(reg("K200", natureza.get(c.codigo)!, c.tipo === "analitica" ? "A" : "S", c.nivel, c.codigo, pais.get(c.codigo)?.codigo || "", textoECD(c.descricao)));
    if (c.tipo === "analitica") for (const x of (k210.get(c.codigo) || []).sort((a, b) => ordenar(a.emp + a.conta, b.emp + b.conta))) L.push(reg("K210", x.emp, x.conta));
  }
  for (const x of k300) {
    L.push(reg("K300", x.conta, valorK(x.ag), dc(x.ag), valorK(x.el), dc(x.el), valorK(x.cs), dc(x.cs)));
    for (const d of x.detentoras) {
      L.push(reg("K310", empCod.get(d.cnpj)!, valorK(d.valor), dc(d.valor)));
      for (const k of d.contras) L.push(reg("K315", empCod.get(k.cnpj)!, k.conta, valorK(k.valor), dc(k.valor)));
    }
  }
  L.push(reg("K990", L.length + 1));
  const estrutura = validarEstruturaBlocoK(L);
  if (estrutura.length) { erros.push(...estrutura.map((e) => `Estrutura do Bloco K: ${e}`)); return { ...falha(), empresas, k300, eliminacoes: elim }; }
  const totalEliminado = k300.reduce((t, x) => t + x.detentoras.reduce((u, d) => u + (d.valor > 0 ? d.valor : 0), 0), 0);
  return { ...base, ok: true, linhas: L, empresas, k300, eliminacoes: elim, resumo: { empresas: empresas.length, contasK200: plano.length, contasK300: k300.length, eliminacoes: elim.length, totalEliminado, linhas: L.length } };
}

/**
 * Confere a estrutura do Bloco K pronto, pelas regras do leiaute: ordem e ocorrência dos registros, campos obrigatórios, D/C,
 * VAL_CS = VAL_AG − VAL_EL, soma dos K310 = VAL_EL, K310 + K315 = 0, EMP_COD no K100, COD_CONTRA em algum K300 e diferente da
 * conta do K300, VALOR > 0, contas do K300 analíticas no K200, conta superior sintética e K990 com o total de linhas.
 */
export function validarEstruturaBlocoK(linhas: string[]): string[] {
  const e: string[] = [];
  const f = linhas.map((l) => l.split("|").slice(1, -1));
  const num = (v: string, d: string) => { if (!/^\d+,\d{2}$/.test(v) || !/^[DC]$/.test(d)) return NaN; const [a, b] = v.split(","); return (Number(a) * 100 + Number(b)) * (d === "C" ? -1 : 1); };
  const pct = /^\d{1,3},\d{4}$/, data = /^(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])\d{4}$/;
  if (f[0]?.[0] !== "K001" || !["0", "1"].includes(f[0]?.[1])) e.push("K001 tem que ser a primeira linha (IND_DAD 0 ou 1).");
  if (f[1]?.[0] !== "K030" || !data.test(f[1]?.[1] || "") || !data.test(f[1]?.[2] || "")) e.push("K030 com DT_INI e DT_FIN (DDMMAAAA) tem que vir logo depois do K001.");
  const ult = f[f.length - 1];
  if (ult?.[0] !== "K990" || Number(ult?.[1]) !== linhas.length) e.push(`K990 tem que fechar o bloco com QTD_LIN_K = ${linhas.length}.`);
  if (f.filter((x) => x[0] === "K001").length !== 1 || f.filter((x) => x[0] === "K030").length !== 1 || f.filter((x) => x[0] === "K990").length !== 1) e.push("K001, K030 e K990 aparecem uma vez só.");
  const ordem = ["K001", "K030", "K100", "K110", "K115", "K200", "K210", "K300", "K310", "K315", "K990"];
  const fase = (r: string) => (["K100", "K110", "K115"].includes(r) ? 2 : ["K200", "K210"].includes(r) ? 3 : ["K300", "K310", "K315"].includes(r) ? 4 : ordem.indexOf(r) < 0 ? -1 : r === "K001" ? 0 : r === "K030" ? 1 : 5);
  let faseAtual = 0, pai = "";
  const empCods = new Set<string>(), k200 = new Map<string, string[]>(), k300Contas = new Set<string>();
  for (const x of f) if (x[0] === "K300") k300Contas.add(x[1]);
  let atualK300: { conta: string; el: number; somaK310: number } | null = null; let atualK310: { v: number; soma: number; emp: string } | null = null;
  const fecharK310 = () => { if (atualK310 && atualK310.v + atualK310.soma !== 0) e.push(`K310 da empresa ${atualK310.emp} na conta ${atualK300?.conta}: a soma com os K315 não é zero.`); atualK310 = null; };
  const fecharK300 = () => { fecharK310(); if (atualK300 && atualK300.somaK310 !== atualK300.el) e.push(`K300 ${atualK300.conta}: a soma dos K310 é diferente do VAL_EL.`); atualK300 = null; };
  f.forEach((x, i) => {
    const r = x[0]; const fz = fase(r);
    if (fz < 0) { e.push(`Linha ${i + 1}: registro ${r} não é do Bloco K.`); return; }
    if (fz < faseAtual) e.push(`Linha ${i + 1}: ${r} fora da ordem do bloco.`); faseAtual = Math.max(faseAtual, fz);
    if (r !== "K310" && r !== "K315") fecharK310(); if (!["K300", "K310", "K315"].includes(r)) fecharK300();
    switch (r) {
      case "K100":
        if (x.length !== 10) { e.push(`Linha ${i + 1}: K100 com ${x.length - 1} campos (esperado 9).`); break; }
        if (!/^\d{5}$/.test(x[1])) e.push(`Linha ${i + 1}: K100 COD_PAIS inválido.`);
        if (!/^\d{4}$/.test(x[2]) || empCods.has(x[2])) e.push(`Linha ${i + 1}: K100 EMP_COD inválido ou repetido.`); empCods.add(x[2]);
        if (x[3] && !/^[0-9A-Z]{8}$/.test(x[3])) e.push(`Linha ${i + 1}: K100 CNPJ (raiz, 8 posições) inválido.`);
        if (!x[4]) e.push(`Linha ${i + 1}: K100 sem NOME.`);
        if (!pct.test(x[5]) || !pct.test(x[7])) e.push(`Linha ${i + 1}: K100 PER_PART/PER_CONS fora do formato (ex.: 100,0000).`);
        if (!["S", "N"].includes(x[6])) e.push(`Linha ${i + 1}: K100 EVENTO tem que ser S ou N.`);
        if (!data.test(x[8]) || !data.test(x[9])) e.push(`Linha ${i + 1}: K100 datas DDMMAAAA inválidas.`);
        pai = x[6] === "S" ? "K100S" : "K100N"; break;
      case "K110":
        if (pai !== "K100S" && pai !== "K110") e.push(`Linha ${i + 1}: K110 só depois de K100 com EVENTO = S.`);
        if (!/^[1-8]$/.test(x[1]) || !data.test(x[2] || "")) e.push(`Linha ${i + 1}: K110 EVENTO (1 a 8) ou DT_EVENTO inválido.`); pai = "K110"; break;
      case "K115":
        if (pai !== "K110") e.push(`Linha ${i + 1}: K115 só depois de K110.`);
        if (!/^\d{4}$/.test(x[1]) || !/^[123]$/.test(x[2]) || !pct.test(x[3] || "")) e.push(`Linha ${i + 1}: K115 campos inválidos.`); break;
      case "K200":
        if (x.length !== 7) { e.push(`Linha ${i + 1}: K200 com ${x.length - 1} campos (esperado 6).`); break; }
        if (!["01", "02", "03", "04", "05", "09"].includes(x[1])) e.push(`Linha ${i + 1}: K200 COD_NAT inválido.`);
        if (!["S", "A"].includes(x[2]) || !/^\d+$/.test(x[3]) || !x[4] || !x[6]) e.push(`Linha ${i + 1}: K200 campos inválidos.`);
        if (k200.has(x[4])) e.push(`Linha ${i + 1}: K200 conta ${x[4]} repetida.`);
        if (x[5]) { const sup = k200.get(x[5]); if (!sup) e.push(`Linha ${i + 1}: K200 conta superior ${x[5]} não informada antes.`); else if (sup[0] !== "S") e.push(`Linha ${i + 1}: K200 conta superior ${x[5]} não é sintética.`); else if (Number(sup[1]) >= Number(x[3])) e.push(`Linha ${i + 1}: K200 nível da conta tem que ser maior que o da superior.`); }
        else if (x[3] !== "1") e.push(`Linha ${i + 1}: K200 conta ${x[4]} de nível ${x[3]} sem conta superior.`);
        k200.set(x[4], [x[2], x[3]]); pai = x[2] === "A" ? "K200A" : "K200S"; break;
      case "K210":
        if (pai !== "K200A") e.push(`Linha ${i + 1}: K210 só debaixo de K200 analítica.`);
        if (!empCods.has(x[1]) || !x[2]) e.push(`Linha ${i + 1}: K210 COD_EMP fora do K100 ou conta vazia.`); break;
      case "K300": {
        fecharK300();
        const ag = num(x[2], x[3]), el = num(x[4], x[5]), cs = num(x[6], x[7]);
        if ([ag, el, cs].some(Number.isNaN)) { e.push(`Linha ${i + 1}: K300 valores/indicadores D/C inválidos.`); break; }
        if (k200.get(x[1])?.[0] !== "A") e.push(`Linha ${i + 1}: K300 conta ${x[1]} não é analítica no K200.`);
        if (cs !== ag - el) e.push(`Linha ${i + 1}: K300 ${x[1]}: VAL_CS diferente de VAL_AG − VAL_EL.`);
        atualK300 = { conta: x[1], el, somaK310: 0 }; break;
      }
      case "K310": {
        fecharK310();
        if (!atualK300) { e.push(`Linha ${i + 1}: K310 sem K300.`); break; }
        const v = num(x[2], x[3]);
        if (Number.isNaN(v) || !v) e.push(`Linha ${i + 1}: K310 VALOR inválido.`);
        if (!empCods.has(x[1])) e.push(`Linha ${i + 1}: K310 EMP_COD_PARTE fora do K100.`);
        atualK300.somaK310 += v || 0; atualK310 = { v: v || 0, soma: 0, emp: x[1] }; break;
      }
      case "K315": {
        if (!atualK310 || !atualK300) { e.push(`Linha ${i + 1}: K315 sem K310.`); break; }
        const v = num(x[3], x[4]);
        if (Number.isNaN(v) || !v) e.push(`Linha ${i + 1}: K315 VALOR tem que ser maior que zero.`);
        if (!empCods.has(x[1])) e.push(`Linha ${i + 1}: K315 EMP_COD_CONTRA fora do K100.`);
        if (!k300Contas.has(x[2])) e.push(`Linha ${i + 1}: K315 COD_CONTRA ${x[2]} não existe em nenhum K300.`);
        if (x[2] === atualK300.conta) e.push(`Linha ${i + 1}: K315 COD_CONTRA igual à conta do K300.`);
        atualK310.soma += v || 0; break;
      }
    }
  });
  fecharK300();
  if (!empCods.size) e.push("Nenhuma empresa no K100.");
  return e;
}
