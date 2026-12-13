// SCP — Sociedade em Conta de Participação: cadastro vinculado ao sócio ostensivo, escrituração separada (a SCP é uma empresa
// própria no Contábil, com o CNPJ dela) e distribuição de lucros aos sócios participantes.
//
// Fontes oficiais (conferidas em 13/12/2026):
//  - Decreto nº 9.580/2018 (RIR/2018), art. 160: as SCP são equiparadas às pessoas jurídicas; art. 161: apuração e tributação
//    pelas normas das pessoas jurídicas em geral (por isso a SCP tem regime próprio — Real ou Presumido — e apuração separada).
//  - IN RFB nº 2.119/2022, art. 4º: a SCP é inscrita no CNPJ (antes, IN RFB 1.863/2018, art. 4º, XVII).
//  - IN RFB nº 2.003/2021, art. 3º, § 5º, I: a SCP enquadrada na obrigatoriedade apresenta a ECD como livro próprio; art. 5º:
//    prazo até o último dia útil de junho do ano seguinte.
//  - Manual do leiaute da ECD, registro 0000: TIP_ECD 0 (não é sócio ostensivo), 1 (sócio ostensivo de SCP), 2 (ECD da SCP);
//    na ECD da SCP o campo CNPJ é o do sócio ostensivo e COD_SCP é o CNPJ da SCP (diferente do CNPJ do campo 06); registro 0035
//    (facultativo) lista as SCP na ECD do sócio ostensivo.
//  - ECF, registro 0000: TIP_ECF (0, 1 ou 2) e COD_SCP no mesmo sentido; na ECF da SCP o campo 04 é o CNPJ do sócio ostensivo e
//    o campo 15 o CNPJ da SCP.
//  - Lei nº 9.250/1995, art. 6º-A (Lei 15.270/2025): a partir de 01/2026, lucros e dividendos acima de R$ 50.000,00 no mês, de
//    uma mesma pessoa jurídica para uma mesma pessoa física, têm retenção de 10% (com as exceções do § 3º). Aplicação à SCP:
//    a confirmar com a Receita — o sistema avisa e mostra o valor "se aplicável", nunca desconta sozinho.
// A CONFIRMAR: o NOME do registro 0000 da ECD/ECF da SCP (o sistema usa o nome do sócio ostensivo, igual ao CNPJ do campo).

export const FONTE_SCP = "RIR/2018 (Decreto 9.580/2018), arts. 160 e 161; IN RFB 2.119/2022, art. 4º; IN RFB 2.003/2021, art. 3º, § 5º, I; manuais da ECD e da ECF (registros 0000 e 0035).";
export const LIMITE_DIVIDENDOS_MES_CENTAVOS = 5_000_000; // R$ 50.000,00 (Lei 9.250/1995, art. 6º-A)
export const ALIQUOTA_IRRF_DIVIDENDOS_BP = 1000; // 10%

export interface SocioParticipante { nome: string; documento: string; percentualCentesimos: number } // 10000 = 100%
export interface CadastroScp {
  cnpjScp: string; cnpjOstensivo: string; nome: string;
  nomeOstensivo?: string;
  objeto?: string; dataInicio?: string; regime?: "real" | "presumido" | "";
  /** Participação do sócio ostensivo no resultado (centésimos de %). */
  percentualOstensivoCentesimos: number;
  participantes: SocioParticipante[];
  situacao?: "ativa" | "encerrada";
  criadoEm?: string; criadoPor?: string;
}
export interface DistribuicaoScp { id: string; data: string; competenciaResultado: string; valorCentavos: number; partes: Array<{ nome: string; documento: string; valorCentavos: number; irrfSeAplicavelCentavos: number; aviso?: string }>; registradoPor?: string }

const dig = (v: unknown) => String(v ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
export function validarCadastroScp(x: any): CadastroScp {
  const erros: string[] = [];
  const c: CadastroScp = {
    cnpjScp: dig(x?.cnpjScp), cnpjOstensivo: dig(x?.cnpjOstensivo), nome: String(x?.nome || "").trim().slice(0, 150),
    nomeOstensivo: x?.nomeOstensivo ? String(x.nomeOstensivo).trim().slice(0, 150) : undefined,
    objeto: x?.objeto ? String(x.objeto).trim().slice(0, 300) : undefined, dataInicio: x?.dataInicio ? String(x.dataInicio) : undefined,
    regime: x?.regime === "real" || x?.regime === "presumido" ? x.regime : "",
    percentualOstensivoCentesimos: Number(x?.percentualOstensivoCentesimos ?? 0),
    participantes: (Array.isArray(x?.participantes) ? x.participantes : []).map((p: any) => ({ nome: String(p?.nome || "").trim().slice(0, 150), documento: String(p?.documento || "").replace(/\D/g, ""), percentualCentesimos: Number(p?.percentualCentesimos) })),
    situacao: x?.situacao === "encerrada" ? "encerrada" : "ativa", criadoEm: x?.criadoEm, criadoPor: x?.criadoPor,
  };
  if (!/^[A-Z0-9]{12}\d{2}$/.test(c.cnpjScp)) erros.push("CNPJ da SCP");
  if (!/^[A-Z0-9]{12}\d{2}$/.test(c.cnpjOstensivo)) erros.push("CNPJ do sócio ostensivo");
  if (c.cnpjScp && c.cnpjScp === c.cnpjOstensivo) erros.push("o CNPJ da SCP tem que ser diferente do CNPJ do sócio ostensivo (regra do PGE da ECD)");
  if (!c.nome) erros.push("nome da SCP");
  if (c.dataInicio && !/^\d{4}-\d{2}-\d{2}$/.test(c.dataInicio)) erros.push("data de início (AAAA-MM-DD)");
  if (!Number.isInteger(c.percentualOstensivoCentesimos) || c.percentualOstensivoCentesimos < 0) erros.push("percentual do sócio ostensivo");
  for (const p of c.participantes) if (!p.nome || ![11, 14].includes(p.documento.length) || !Number.isInteger(p.percentualCentesimos) || p.percentualCentesimos <= 0) { erros.push(`sócio participante ${p.nome || "?"} (nome, CPF/CNPJ e percentual)`); break; }
  if (!c.participantes.length) erros.push("ao menos um sócio participante");
  const soma = c.percentualOstensivoCentesimos + c.participantes.reduce((s, p) => s + (p.percentualCentesimos || 0), 0);
  if (c.participantes.length && soma !== 10000) erros.push(`os percentuais (ostensivo + participantes) têm que somar 100,00% — estão em ${(soma / 100).toLocaleString("pt-BR")}%`);
  if (erros.length) throw Object.assign(new Error(`Confira: ${erros.join("; ")}.`), { status: 422 });
  for (const k of Object.keys(c) as Array<keyof CadastroScp>) if (c[k] === undefined) delete c[k];
  return c;
}

/**
 * Divide o lucro a distribuir pelos percentuais, ao centavo: cada parte é truncada e os centavos que sobram vão, um a um, para
 * as maiores frações (o total bate exatamente). O sócio ostensivo entra como uma das partes.
 */
export function dividirLucroScp(valorCentavos: number, c: CadastroScp): Array<{ nome: string; documento: string; percentualCentesimos: number; valorCentavos: number }> {
  const partes = [{ nome: c.nomeOstensivo || "Sócio ostensivo", documento: c.cnpjOstensivo, percentualCentesimos: c.percentualOstensivoCentesimos }, ...c.participantes].filter((p) => p.percentualCentesimos > 0);
  const brutas = partes.map((p) => ({ ...p, exato: valorCentavos * p.percentualCentesimos, valorCentavos: Math.floor((valorCentavos * p.percentualCentesimos) / 10000) }));
  let resto = valorCentavos - brutas.reduce((s, p) => s + p.valorCentavos, 0);
  const ordem = brutas.map((p, i) => ({ i, frac: p.exato % 10000 })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of ordem) { if (resto <= 0) break; brutas[o.i].valorCentavos += 1; resto--; }
  return brutas.map(({ exato: _e, ...p }) => p);
}

/** Aviso da Lei 9.250/1995, art. 6º-A para cada sócio PF que passa de R$ 50 mil no mês (somando as distribuições do mês). */
export function avisoDividendosMes(data: string, documento: string, valorDoMesCentavos: number): { irrfSeAplicavelCentavos: number; aviso?: string } {
  if (data < "2026-01-01" || String(documento).replace(/\D/g, "").length !== 11 || valorDoMesCentavos <= LIMITE_DIVIDENDOS_MES_CENTAVOS) return { irrfSeAplicavelCentavos: 0 };
  const irrf = Math.round((valorDoMesCentavos * ALIQUOTA_IRRF_DIVIDENDOS_BP) / 10000);
  return { irrfSeAplicavelCentavos: irrf, aviso: `Passou de R$ 50.000,00 no mês para esta pessoa física: pela Lei 9.250/1995, art. 6º-A (Lei 15.270/2025), pode haver retenção de 10% sobre o total do mês (R$ ${(irrf / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}), salvo as exceções do § 3º (lucros até 2025 aprovados até 31/12/2025). Aplicação à SCP: a confirmar. O sistema não desconta sozinho.` };
}

/** Parâmetros extras da ECD/ECF quando a empresa é SCP (tipo 2) ou sócio ostensivo de SCP (tipo 1). */
export type VinculoScpEscrituracao = { tipo: 1; scps: Array<{ cnpj: string; nome: string }> } | { tipo: 2; cnpjOstensivo: string; nomeOstensivo?: string };
