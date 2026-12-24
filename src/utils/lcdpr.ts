// LCDPR — Livro Caixa Digital do Produtor Rural: cadastro, validação e arquivo no leiaute oficial (versão 1.3).
//
// Fontes oficiais (conferidas em 13/12/2026):
//  - IN SRF nº 83/2001, art. 23-A (redação da IN RFB nº 1.903/2019): obrigado o produtor rural PF com receita bruta total da
//    atividade rural no ano acima de R$ 4.800.000,00; entrega até o prazo final da DIRPF do mesmo ano-calendário.
//  - ADE COPES nº 1/2020: aprova o leiaute 1.3 e o manual do LCDPR.
//  - Receita Federal, "Perguntas e Respostas LCDPR": modelo de arquivo (pergunta 12) — linhas SEM "|" no começo, código de
//    versão 0013, datas DDMMAAAA, mês MMAAAA, país "BR", moeda "BRL", valores e percentuais sem separador (2 casas: 10000 =
//    100,00%; 000 = 0,00); saldo inicial zero em cada ano e saldo final = receitas − despesas (pergunta 20); conta 000 e 999
//    (numerário em trânsito, pergunta 30); retificadora substitui tudo.
//  - Receita Federal, "Pontos de atenção no preenchimento": CPF do próprio produtor; COD_IMOVEL do 0045 e do Q100 cadastrado
//    no 0040; participações somando 100%; COD_CONTA do Q100 = 000, 999 ou do 0050; QTD_LIN = total de linhas; Q100 bate com o
//    Q200 mês a mês e no ano.
//  - Lei nº 8.023/1990, art. 5º: opção pelo resultado de 20% da receita bruta (FORMA_APUR = 2).
// O arquivo precisa ser validado e transmitido pelo programa do LCDPR no e-CAC, com certificado digital. O Murad não transmite.

export const FONTE_LCDPR = "IN SRF 83/2001, art. 23-A (IN RFB 1.903/2019); ADE COPES 1/2020 (leiaute 1.3); Perguntas e Respostas e Pontos de Atenção do LCDPR (Receita Federal).";
export const LIMITE_OBRIGATORIEDADE_LCDPR_CENTAVOS = 480_000_000; // R$ 4.800.000,00
export const COD_VER_LCDPR = "0013";
/** Prazo final da DIRPF conferido em fonte oficial, por ano de ENTREGA. Ano sem data aqui: "a confirmar quando a Receita publicar". */
export const PRAZO_DIRPF_POR_ANO_ENTREGA: Record<number, { data: string; fonte: string }> = {
  2026: { data: "2026-05-29", fonte: "Receita Federal: DIRPF 2026 de 23/03/2026 a 29/05/2026." },
};
export function prazoLcdpr(anoCalendario: number): { data: string | null; texto: string } {
  const p = PRAZO_DIRPF_POR_ANO_ENTREGA[anoCalendario + 1];
  return p ? { data: p.data, texto: `Entrega até ${p.data.split("-").reverse().join("/")} (prazo final da DIRPF ${anoCalendario + 1}; ${p.fonte})` } : { data: null, texto: `Entrega até o prazo final da DIRPF ${anoCalendario + 1} (IN SRF 83/2001, art. 23-A, § 3º). Data a confirmar: a Receita ainda não publicou.` };
}

export const TIPOS_EXPLORACAO: Record<string, string> = { "1": "Exploração individual", "2": "Condomínio", "3": "Imóvel arrendado", "4": "Parceria", "5": "Comodato", "6": "Outros" };
export const TIPOS_CONTRAPARTE: Record<string, string> = { "1": "Condômino", "2": "Arrendador", "3": "Parceiro", "4": "Comodante", "5": "Outros" };
export const TIPOS_DOC: Record<string, string> = { "1": "Nota fiscal", "2": "Fatura", "3": "Recibo", "4": "Contrato", "5": "Folha de pagamento", "6": "Outros" };
export const TIPOS_LANC: Record<string, string> = { "1": "Receita da atividade rural", "2": "Despesa de custeio e investimento", "3": "Receita de produto entregue no ano referente a adiantamento" };

export interface ImovelLcdpr {
  codigo: string; // 3 dígitos
  nome: string; cadItr?: string; caepf?: string; inscricaoEstadual?: string;
  endereco: string; numero?: string; complemento?: string; bairro: string; uf: string; codigoMunicipio: string; cep: string;
  tipoExploracao: string; participacaoCentesimos: number; // 10000 = 100,00%
  terceiros?: Array<{ tipo: string; documento: string; nome: string; percentualCentesimos: number }>;
}
export interface ContaLcdpr { codigo: string; banco: string; nomeBanco: string; agencia: string; numero: string }
export interface ProdutorLcdpr {
  cpf: string; nome: string;
  endereco: string; numero: string; complemento?: string; bairro: string; uf: string; codigoMunicipio: string; cep: string; telefone?: string; email: string;
  situacaoInicio?: "0" | "1" | "2"; situacaoEspecial?: "0" | "1" | "2" | "3"; dataSituacaoEspecial?: string;
  formaApuracao?: "1" | "2";
  imoveis: ImovelLcdpr[]; contas: ContaLcdpr[];
  contador?: { nome: string; documento: string; crc?: string; email?: string; fone?: string };
}
export interface LancamentoLcdpr {
  id: string; data: string; // AAAA-MM-DD
  imovel: string; conta: string; // "000", "999" ou código do 0050
  numeroDoc?: string; tipoDoc: string; historico: string; participante: string; // CPF/CNPJ
  tipo: "1" | "2" | "3"; entradaCentavos: number; saidaCentavos: number;
  origem?: "murade" | "importado"; situacao?: "confirmado" | "sugerido"; chaveNota?: string;
}

const dig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const txt = (v: unknown, max: number) => String(v ?? "").replace(/[|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const valor = (c: number) => String(Math.max(0, Math.round(c))).padStart(3, "0");
const dataLcdpr = (iso: string) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`;
export function cpfValidoLcdpr(v: string): boolean {
  const c = dig(v); if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
export function cnpjValidoLcdpr(v: string): boolean {
  const c = dig(v); if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const calc = (n: number) => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = pesos.reduce((t, p, i) => t + Number(c[i]) * p, 0); const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return calc(12) === Number(c[12]) && calc(13) === Number(c[13]);
}
const docValido = (v: string) => (dig(v).length === 11 ? cpfValidoLcdpr(v) : cnpjValidoLcdpr(v));

export interface ResumoLcdpr { receitaCentavos: number; despesaCentavos: number; saldoCentavos: number; obrigado: boolean; resultado20Centavos: number; meses: Array<{ mes: string; entrada: number; saida: number; saldoAcumulado: number }> }
export function resumoLcdpr(ano: number, lancamentos: LancamentoLcdpr[]): ResumoLcdpr {
  const doAno = lancamentos.filter((l) => l.situacao !== "sugerido" && l.data.slice(0, 4) === String(ano)).sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id));
  let acum = 0; const meses: ResumoLcdpr["meses"] = [];
  for (let m = 1; m <= 12; m++) {
    const mes = `${ano}-${String(m).padStart(2, "0")}`;
    const d = doAno.filter((l) => l.data.slice(0, 7) === mes);
    const e = d.reduce((s, l) => s + l.entradaCentavos, 0), s = d.reduce((t, l) => t + l.saidaCentavos, 0);
    acum += e - s; meses.push({ mes, entrada: e, saida: s, saldoAcumulado: acum });
  }
  // Receita bruta: entradas de receita (tipos 1 e 3).
  const receita = doAno.filter((l) => l.tipo !== "2").reduce((s, l) => s + l.entradaCentavos, 0);
  const despesa = doAno.reduce((s, l) => s + l.saidaCentavos, 0);
  return { receitaCentavos: receita, despesaCentavos: despesa, saldoCentavos: acum, obrigado: receita > LIMITE_OBRIGATORIEDADE_LCDPR_CENTAVOS, resultado20Centavos: Math.round(receita * 0.2), meses };
}

export interface ResultadoArquivoLcdpr { ok: boolean; erros: string[]; avisos: string[]; conteudo: string; linhas: number }
/** Monta o arquivo do LCDPR do ano. Só gera com zero erro; os lançamentos "sugeridos" (importados e não conferidos) não entram. */
export function gerarArquivoLcdpr(ano: number, p: ProdutorLcdpr, lancamentos: LancamentoLcdpr[]): ResultadoArquivoLcdpr {
  const erros: string[] = []; const avisos: string[] = [];
  const cpf = dig(p.cpf);
  if (!cpfValidoLcdpr(cpf)) erros.push("CPF do produtor inválido (tem que ser o CPF do próprio produtor, não o do contador).");
  if (!txt(p.nome, 999)) erros.push("Nome do produtor.");
  if (!txt(p.endereco, 150) || !txt(p.bairro, 50) || !/^[A-Z]{2}$/.test(String(p.uf || "").toUpperCase()) || dig(p.codigoMunicipio).length !== 7 || dig(p.cep).length !== 8) erros.push("Endereço do produtor completo (rua, bairro, UF, código IBGE do município com 7 dígitos e CEP com 8).");
  if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(String(p.email || ""))) erros.push("E-mail do produtor.");
  if (!p.imoveis?.length) erros.push("Cadastre ao menos um imóvel rural.");
  const codImoveis = new Set<string>(); const codContas = new Set<string>(["000", "999"]);
  for (const i of p.imoveis || []) {
    const c = dig(i.codigo).padStart(3, "0");
    if (!/^\d{3}$/.test(c) || codImoveis.has(c)) erros.push(`Imóvel ${i.nome || c}: código de 3 dígitos e sem repetir.`);
    codImoveis.add(c);
    if (!txt(i.nome, 50) || !txt(i.endereco, 150) || !txt(i.bairro, 50) || dig(i.codigoMunicipio).length !== 7 || dig(i.cep).length !== 8) erros.push(`Imóvel ${c}: nome, endereço, bairro, município (IBGE) e CEP.`);
    if (!TIPOS_EXPLORACAO[i.tipoExploracao]) erros.push(`Imóvel ${c}: tipo de exploração.`);
    if (!Number.isInteger(i.participacaoCentesimos) || i.participacaoCentesimos <= 0 || i.participacaoCentesimos > 10000) erros.push(`Imóvel ${c}: participação do produtor (até 100,00%).`);
    const soma = i.participacaoCentesimos + (i.terceiros || []).reduce((s, t) => s + (Number(t.percentualCentesimos) || 0), 0);
    if (i.tipoExploracao !== "1" && soma !== 10000) erros.push(`Imóvel ${c}: a participação do produtor mais a dos terceiros tem que somar 100,00% (está ${(soma / 100).toLocaleString("pt-BR")}%).`);
    for (const t of i.terceiros || []) if (!TIPOS_CONTRAPARTE[t.tipo] || !docValido(t.documento) || !txt(t.nome, 50)) erros.push(`Imóvel ${c}: terceiro ${t.nome || "?"} com tipo, CPF/CNPJ ou nome inválido.`);
  }
  for (const k of p.contas || []) {
    const c = dig(k.codigo).padStart(3, "0");
    if (!/^\d{3}$/.test(c) || c === "000" || c === "999" || codContas.has(c)) erros.push(`Conta ${k.nomeBanco || c}: código de 3 dígitos (não pode ser 000 nem 999) e sem repetir.`);
    codContas.add(c);
    if (dig(k.banco).length < 1 || dig(k.banco).length > 3 || !txt(k.nomeBanco, 30) || dig(k.agencia).length < 1 || dig(k.agencia).length > 4 || dig(k.numero).length < 1 || dig(k.numero).length > 16) erros.push(`Conta ${c}: banco (até 3 dígitos), nome do banco, agência (até 4) e número (até 16).`);
  }
  const doAno = lancamentos.filter((l) => l.data.slice(0, 4) === String(ano));
  const sugeridos = doAno.filter((l) => l.situacao === "sugerido");
  if (sugeridos.length) avisos.push(`${sugeridos.length} lançamento(s) importado(s) ainda não conferido(s) ficaram de fora. Confira a data do recebimento/pagamento, o imóvel e a conta e confirme.`);
  const validos = doAno.filter((l) => l.situacao !== "sugerido").sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id));
  if (!validos.length) avisos.push("Nenhum lançamento no ano: o arquivo sai sem movimento.");
  for (const l of validos) {
    const r = `Lançamento de ${l.data.split("-").reverse().join("/")} (${txt(l.historico, 40)})`;
    if (!codImoveis.has(dig(l.imovel).padStart(3, "0")) && dig(l.imovel).padStart(3, "0") !== "000") erros.push(`${r}: imóvel não cadastrado.`);
    if (!codContas.has(dig(l.conta).padStart(3, "0"))) erros.push(`${r}: conta tem que ser 000, 999 ou uma conta cadastrada.`);
    if (!TIPOS_DOC[l.tipoDoc]) erros.push(`${r}: tipo do documento.`);
    if (!TIPOS_LANC[l.tipo]) erros.push(`${r}: tipo do lançamento.`);
    if (!txt(l.historico, 999)) erros.push(`${r}: histórico.`);
    if (!docValido(l.participante)) erros.push(`${r}: CPF/CNPJ do participante inválido.`);
    if (!Number.isSafeInteger(l.entradaCentavos) || !Number.isSafeInteger(l.saidaCentavos) || l.entradaCentavos < 0 || l.saidaCentavos < 0 || (l.entradaCentavos === 0 && l.saidaCentavos === 0)) erros.push(`${r}: valor de entrada ou de saída.`);
    if (l.tipo === "2" && l.entradaCentavos > 0) erros.push(`${r}: despesa (tipo 2) não tem valor de entrada.`);
    if (l.tipo !== "2" && l.saidaCentavos > 0) erros.push(`${r}: receita não tem valor de saída.`);
  }
  if (p.situacaoEspecial && p.situacaoEspecial !== "0" && !/^\d{4}-\d{2}-\d{2}$/.test(String(p.dataSituacaoEspecial || ""))) erros.push("Data da situação especial (falecimento, espólio ou saída do país).");
  if (p.contador?.documento && !docValido(p.contador.documento)) erros.push("CPF/CNPJ do contador inválido.");
  if (erros.length) return { ok: false, erros: [...new Set(erros)], avisos, conteudo: "", linhas: 0 };

  const L: string[] = [];
  const fim = p.situacaoEspecial && p.situacaoEspecial !== "0" && p.dataSituacaoEspecial ? p.dataSituacaoEspecial : `${ano}-12-31`;
  L.push(["0000", "LCDPR", COD_VER_LCDPR, cpf, txt(p.nome, 999), p.situacaoInicio || "0", p.situacaoEspecial || "0", p.situacaoEspecial && p.situacaoEspecial !== "0" ? dataLcdpr(p.dataSituacaoEspecial!) : "", `0101${ano}`, dataLcdpr(fim)].join("|"));
  L.push(["0010", p.formaApuracao || "1"].join("|"));
  L.push(["0030", txt(p.endereco, 150), txt(p.numero, 6), txt(p.complemento, 50), txt(p.bairro, 50), String(p.uf).toUpperCase(), dig(p.codigoMunicipio), dig(p.cep), dig(p.telefone).slice(0, 15), txt(p.email, 115)].join("|"));
  for (const i of p.imoveis) {
    const c = dig(i.codigo).padStart(3, "0");
    L.push(["0040", c, "BR", "BRL", dig(i.cadItr).slice(0, 8), dig(i.caepf).slice(0, 14), dig(i.inscricaoEstadual).slice(0, 14), txt(i.nome, 50), txt(i.endereco, 150), txt(i.numero, 6), txt(i.complemento, 50), txt(i.bairro, 50), String(i.uf).toUpperCase(), dig(i.codigoMunicipio), dig(i.cep), i.tipoExploracao, String(i.participacaoCentesimos)].join("|"));
    for (const t of i.terceiros || []) L.push(["0045", c, t.tipo, dig(t.documento), txt(t.nome, 50), String(t.percentualCentesimos)].join("|"));
  }
  for (const k of p.contas || []) L.push(["0050", dig(k.codigo).padStart(3, "0"), "BR", dig(k.banco).padStart(3, "0"), txt(k.nomeBanco, 30), dig(k.agencia), dig(k.numero).padStart(16, "0")].join("|"));
  let saldo = 0;
  for (const l of validos) {
    saldo += l.entradaCentavos - l.saidaCentavos;
    L.push(["Q100", dataLcdpr(l.data), dig(l.imovel).padStart(3, "0"), dig(l.conta).padStart(3, "0"), txt(l.numeroDoc, 999), l.tipoDoc, txt(l.historico, 999), dig(l.participante), l.tipo, valor(l.entradaCentavos), valor(l.saidaCentavos), valor(Math.abs(saldo)), saldo < 0 ? "N" : "P"].join("|"));
  }
  const r = resumoLcdpr(ano, validos);
  for (const m of r.meses) if (validos.some((l) => l.data.slice(0, 7) === m.mes)) L.push(["Q200", `${m.mes.slice(5, 7)}${m.mes.slice(0, 4)}`, valor(m.entrada), valor(m.saida), valor(Math.abs(m.saldoAcumulado)), m.saldoAcumulado < 0 ? "N" : "P"].join("|"));
  const ct = p.contador;
  const total = L.length + 1;
  L.push(["9999", txt(ct?.nome, 999), dig(ct?.documento), txt(ct?.crc, 20), txt(ct?.email, 115), dig(ct?.fone).slice(0, 15), String(total)].join("|"));
  if (!ct?.nome) avisos.push("Contador não informado no registro 9999 (campo opcional).");
  avisos.push("Antes de transmitir, valide e assine no programa do LCDPR (e-CAC › Cobrança e fiscalização › Obrigação Acessória), com o certificado digital do produtor ou do procurador. O Rumvex não transmite.");
  return { ok: true, erros: [], avisos, conteudo: L.join("\r\n") + "\r\n", linhas: total };
}

/** Confere um arquivo pronto: as mesmas regras dos "pontos de atenção" da Receita (contagem, Q100 × Q200, códigos). */
export function conferirArquivoLcdpr(conteudo: string): string[] {
  const linhas = conteudo.split(/\r?\n/).filter(Boolean); const erros: string[] = [];
  const campos = linhas.map((l) => l.split("|"));
  const ultima = campos[campos.length - 1];
  if (ultima?.[0] !== "9999" || Number(ultima[6]) !== linhas.length) erros.push("QTD_LIN do 9999 diferente do total de linhas.");
  const imoveis = new Set(campos.filter((c) => c[0] === "0040").map((c) => c[1]));
  const contas = new Set(["000", "999", ...campos.filter((c) => c[0] === "0050").map((c) => c[1])]);
  const porMes = new Map<string, [number, number]>();
  for (const c of campos.filter((x) => x[0] === "Q100")) {
    if (c[2] !== "000" && !imoveis.has(c[2])) erros.push(`Q100 de ${c[1]}: imóvel ${c[2]} não está no 0040.`);
    if (!contas.has(c[3])) erros.push(`Q100 de ${c[1]}: conta ${c[3]} não está no 0050.`);
    const mes = `${c[1].slice(2, 4)}${c[1].slice(4, 8)}`; const a = porMes.get(mes) || [0, 0]; porMes.set(mes, [a[0] + Number(c[9]), a[1] + Number(c[10])]);
  }
  for (const c of campos.filter((x) => x[0] === "Q200")) { const a = porMes.get(c[1]) || [0, 0]; if (a[0] !== Number(c[2]) || a[1] !== Number(c[3])) erros.push(`Q200 ${c[1]}: entradas/saídas não batem com os Q100 do mês.`); porMes.delete(c[1]); }
  for (const m of porMes.keys()) erros.push(`Mês ${m} tem Q100 sem Q200.`);
  for (const c of campos.filter((x) => x[0] === "0045")) if (!imoveis.has(c[1])) erros.push(`0045: imóvel ${c[1]} não está no 0040.`);
  return erros;
}
