// AVISO NO CELULAR e AGENDA DE VENCIMENTOS das obrigações especiais do Contábil (Carnê-leão, LCDPR e SCP).
//
// Aviso no celular — mesmo mecanismo do alerta urgente do Contábil (avisoAparelhoContabil.ts: service worker, chaves VAPID e os
// aparelhos ativados em "Ativar avisos neste aparelho"). Só os avisos IMPORTANTES dos robôs (obrigacoesEspeciaisRotas.ts):
//   - Carnê-leão: DARF 0190 vencendo em até 5 dias ou vencido sem pagamento registrado;
//   - LCDPR: prazo de entrega chegando (até 30 dias) ou pendência que impede o arquivo / erro no conferidor (produtor obrigado);
//   - SCP: ECD própria da SCP perto do prazo (até 30 dias).
// No máximo UMA vez por dia por aviso (tabela contabil_especiais_aviso_celular, chave do aviso + dia), a partir das 8h de Brasília.
// Quando há mais de 3 avisos novos para a mesma pessoa na rodada, vai UM aviso com o resumo (sem encher o celular).
// Sem valores em reais na tela bloqueada (mesma regra da Central do Lucro Real). Cliente pessoa física não tem empresa: vai para a
// equipe do escritório dono do cliente; SCP vai para quem enxerga a empresa do sócio ostensivo. Nunca para outro escritório.
// Cada pessoa desliga por tipo em Configurações › Meus alertas de vencimento no celular (CONTABIL_CARNE_LEAO / _LCDPR / _SCP).
// Se ninguém do escritório ativou o aviso no aparelho, nada é marcado como entregue e o robô tenta de novo na rodada seguinte.
//
// Agenda — "Próximos vencimentos" (Obrigações & Gestão › Obrigações especiais) e a Murad ("o que vence esta semana dos clientes
// pessoa física?"): junta o DARF 0190 do carnê-leão (último dia útil do mês seguinte — RIR/2018, art. 123), a entrega do LCDPR
// (prazo final da DIRPF — IN SRF 83/2001, art. 23-A, § 3º) e a ECD/ECF próprias das SCP (último dia útil de junho/julho —
// IN RFB 2.003/2021, art. 5º; IN RFB 2.004/2021, art. 3º). Prazo ainda não publicado fica "data a confirmar", sem data inventada.
import { NOME_ASSISTENTE } from "../utils/marca";
import { apurarAnoCarneLeao, CODIGO_DARF_CARNE_LEAO, type LancamentoCL } from "../utils/carneLeao";
import { LIMITE_OBRIGATORIEDADE_LCDPR_CENTAVOS, prazoLcdpr, resumoLcdpr, type LancamentoLcdpr } from "../utils/lcdpr";
import { ultimoDiaUtilDoMes } from "../utils/prazosFederaisContabil";
import type { CadastroScp } from "../utils/scp";
import type { ClientePF, Consultar } from "./obrigacoesEspeciaisStore";

// ------------------------------------------------------------------------------------------------ comuns
export const TELA_ESPECIAIS = "Obrigações & Gestão › Obrigações especiais";
export const hojeBrasilia = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
export const horaBrasilia = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).getUTCHours();
const diasAte = (de: string, ate: string) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);
const br = (d: string) => d.split("-").reverse().join("/");
const curto = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trim()}…` : t);
export const HORA_INICIO_AVISO_ESPECIAIS = 8;
export const HORA_CONFERIDOR_ESPECIAIS = 10;

// ------------------------------------------------------------------------------------------------ aviso no celular
/** Achado de robô (mesmo formato de obrigacoesEspeciaisRotas.ts). */
export type AchadoParaAviso = { tenant: string; chave: string; tipo: "carne_leao" | "lcdpr" | "scp"; nivel: "aviso" | "atencao" | "urgente"; texto: string };
export type TipoAvisoEspecial = "CONTABIL_CARNE_LEAO" | "CONTABIL_LCDPR" | "CONTABIL_SCP";
export const TIPO_AVISO_ESPECIAL: Record<AchadoParaAviso["tipo"], TipoAvisoEspecial> = { carne_leao: "CONTABIL_CARNE_LEAO", lcdpr: "CONTABIL_LCDPR", scp: "CONTABIL_SCP" };
const NOME_TIPO: Record<AchadoParaAviso["tipo"], string> = { carne_leao: "Carnê-leão", lcdpr: "LCDPR", scp: "SCP" };

/** Só os importantes vão para o celular (o resto fica na tela e na Murad). */
export function avisoImportante(a: AchadoParaAviso): boolean {
  if (a.tipo === "carne_leao") return a.nivel === "urgente" && a.chave.includes(":venc:");
  if (a.tipo === "lcdpr") return a.nivel === "urgente" && /:(prazo|err|conf)$/.test(a.chave);
  return a.nivel === "urgente" && a.chave.endsWith(":ecd");
}
/** Tira valores em reais (tela bloqueada) e espaços que sobram. */
export const semValores = (t: string) => t.replace(/\s*\(\s*R\$\s?[\d.,]+\s*\)/g, "").replace(/R\$\s?[\d.,]+/g, "").replace(/\s{2,}/g, " ").replace(/\s+([.,;:])/g, "$1").trim();

export interface CargaEspecial { titulo: string; corpo: string; tag: string; url: string }
export function cargaDoAviso(a: AchadoParaAviso): CargaEspecial {
  const texto = semValores(a.texto);
  const nome = texto.split(/[:—]/)[0].trim();
  return {
    titulo: curto(`${NOME_TIPO[a.tipo]} — ${nome}`, 90),
    corpo: curto(`${texto} Abra Rumvex Contábil › ${TELA_ESPECIAIS}.`, 400),
    tag: `especiais-${a.chave}`.slice(0, 60), url: "/",
  };
}
export function cargaResumo(lista: AchadoParaAviso[]): CargaEspecial {
  const cont = (t: AchadoParaAviso["tipo"]) => lista.filter((a) => a.tipo === t).length;
  const partes = (["carne_leao", "lcdpr", "scp"] as const).filter((t) => cont(t)).map((t) => `${cont(t)} de ${NOME_TIPO[t]}`);
  return {
    titulo: curto(`Obrigações especiais: ${lista.length} aviso(s) importante(s)`, 90),
    corpo: curto(`${partes.join(", ")}. ${lista.slice(0, 2).map((a) => semValores(a.texto)).join(" · ")}${lista.length > 2 ? ` · +${lista.length - 2}` : ""} Abra Rumvex Contábil › ${TELA_ESPECIAIS} › Próximos vencimentos.`, 400),
    tag: "especiais-resumo", url: "/",
  };
}

let pronta: Promise<void> | null = null;
export function prepararAvisoCelularEspeciais(q: Consultar): Promise<void> {
  pronta ??= q(`CREATE TABLE IF NOT EXISTS contabil_especiais_aviso_celular (tenant text NOT NULL, chave text NOT NULL, dia date NOT NULL, tipo text NOT NULL, titulo text NOT NULL,
      destinatarios int NOT NULL DEFAULT 0, com_aparelho int NOT NULL DEFAULT 0, enviados int NOT NULL DEFAULT 0, manual boolean NOT NULL DEFAULT false,
      em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant, chave, dia))`)
    .then(() => q(`CREATE TABLE IF NOT EXISTS contabil_especiais_aviso_trava (id int PRIMARY KEY, ate timestamptz NOT NULL)`))
    .then(() => undefined).catch((e) => { pronta = null; throw e; });
  return pronta;
}
export function limparCacheAvisoEspeciaisParaTeste(): void { pronta = null; }

export interface DepsAvisoEspecial {
  /** Quem recebe: equipe do escritório (tenant de pessoa física) ou quem enxerga a empresa ("cnpj:XXXX"). */
  destinatarios: (tenant: string) => Promise<Array<{ id: string; login: string }>>;
  /** Manda para os aparelhos da pessoa (avisoAparelhoContabil.enviarAoUsuario). */
  enviarUsuario: (userId: string, carga: CargaEspecial) => Promise<{ enviados: number; aparelhos: number }>;
  /** Logins que desligaram cada tipo (alertaUrgenteContabil.quemDesligou). */
  desligados: () => Promise<Map<string, string[]>>;
}
export interface ResumoAvisoEspecial { emAndamento?: boolean; importantes: number; jaAvisadosHoje: number; novos: number; pessoasAvisadas: number; semAparelho: number; falhas: number; erros: string[] }

/**
 * Robô (e botão "Avisar no celular agora"): manda os avisos importantes ainda não entregues hoje. `manual` só dispensa o horário
 * das 8h — continua no máximo uma vez por dia por aviso.
 */
export async function enviarAvisosCelularEspeciais(q: Consultar, achados: AchadoParaAviso[], deps: DepsAvisoEspecial, hoje: string, horaSP: number, manual = false): Promise<ResumoAvisoEspecial> {
  await prepararAvisoCelularEspeciais(q);
  const imp = achados.filter(avisoImportante);
  const r: ResumoAvisoEspecial = { importantes: imp.length, jaAvisadosHoje: 0, novos: 0, pessoasAvisadas: 0, semAparelho: 0, falhas: 0, erros: [] };
  if (!imp.length || (!manual && horaSP < HORA_INICIO_AVISO_ESPECIAIS)) return r;
  // Trava no banco: com duas instâncias do servidor no ar (troca de versão), só uma manda por vez — nunca aviso em dobro.
  const trava = await q(`INSERT INTO contabil_especiais_aviso_trava (id, ate) VALUES (1, now() + interval '5 minutes')
    ON CONFLICT (id) DO UPDATE SET ate = EXCLUDED.ate WHERE contabil_especiais_aviso_trava.ate < now() RETURNING 1`);
  if (!trava.rows.length) { r.emAndamento = true; return r; }
  try { return await enviarComTrava(q, imp, deps, hoje, manual, r); }
  finally { await q(`UPDATE contabil_especiais_aviso_trava SET ate = now() WHERE id = 1`).catch(() => undefined); }
}
async function enviarComTrava(q: Consultar, imp: AchadoParaAviso[], deps: DepsAvisoEspecial, hoje: string, manual: boolean, r: ResumoAvisoEspecial): Promise<ResumoAvisoEspecial> {
  const desligou = await deps.desligados().catch(() => new Map<string, string[]>());
  const porTenant = new Map<string, AchadoParaAviso[]>();
  for (const a of imp) porTenant.set(a.tenant, [...(porTenant.get(a.tenant) ?? []), a]);
  for (const [tenant, lista] of porTenant) {
    try {
      const jaFoi = new Set((await q(`SELECT chave FROM contabil_especiais_aviso_celular WHERE tenant=$1 AND dia=$2::date AND enviados > 0`, [tenant, hoje])).rows.map((x) => String(x.chave)));
      const pend = lista.filter((a) => !jaFoi.has(a.chave));
      r.jaAvisadosHoje += lista.length - pend.length;
      if (!pend.length) continue;
      const dest = await deps.destinatarios(tenant);
      const porUsuario = new Map<string, AchadoParaAviso[]>();
      const dests = new Map<string, number>(), comAparelho = new Map<string, number>(), enviados = new Map<string, number>();
      for (const a of pend) {
        const off = new Set((desligou.get(TIPO_AVISO_ESPECIAL[a.tipo]) ?? []).map((l) => l.trim().toLowerCase()));
        for (const u of dest) {
          if (off.has(u.login.trim().toLowerCase())) continue;
          porUsuario.set(u.id, [...(porUsuario.get(u.id) ?? []), a]); dests.set(a.chave, (dests.get(a.chave) ?? 0) + 1);
        }
      }
      for (const [userId, itens] of porUsuario) {
        const cargas: Array<{ carga: CargaEspecial; cobre: AchadoParaAviso[] }> = itens.length <= 3 ? itens.map((a) => ({ carga: cargaDoAviso(a), cobre: [a] })) : [{ carga: cargaResumo(itens), cobre: itens }];
        let recebeu = false;
        for (const { carga, cobre } of cargas) {
          const e = await deps.enviarUsuario(userId, carga).catch((err: any) => { r.falhas += 1; if (r.erros.length < 3) r.erros.push(String(err?.message || err).slice(0, 120)); return { enviados: 0, aparelhos: 0 }; });
          for (const a of cobre) { if (e.aparelhos > 0) comAparelho.set(a.chave, (comAparelho.get(a.chave) ?? 0) + 1); if (e.enviados > 0) enviados.set(a.chave, (enviados.get(a.chave) ?? 0) + 1); }
          if (e.enviados > 0) recebeu = true;
        }
        if (recebeu) r.pessoasAvisadas += 1;
      }
      for (const a of pend) {
        const env = enviados.get(a.chave) ?? 0;
        if (env > 0) r.novos += 1; else if (!(comAparelho.get(a.chave) ?? 0)) r.semAparelho += 1;
        await q(`INSERT INTO contabil_especiais_aviso_celular (tenant, chave, dia, tipo, titulo, destinatarios, com_aparelho, enviados, manual) VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9)
          ON CONFLICT (tenant, chave, dia) DO UPDATE SET destinatarios=EXCLUDED.destinatarios, com_aparelho=EXCLUDED.com_aparelho, enviados=EXCLUDED.enviados, manual=EXCLUDED.manual, titulo=EXCLUDED.titulo, em=now()`,
          [tenant, a.chave, hoje, TIPO_AVISO_ESPECIAL[a.tipo], cargaDoAviso(a).titulo, dests.get(a.chave) ?? 0, comAparelho.get(a.chave) ?? 0, env, manual]);
      }
    } catch (e: any) { r.falhas += 1; if (r.erros.length < 3) r.erros.push(String(e?.message || e).slice(0, 120)); }
  }
  return r;
}
export const textoResumoAvisoEspecial = (r: ResumoAvisoEspecial) => r.emAndamento ? "Outro envio dos avisos no celular está em andamento agora; nada foi repetido. Tente de novo em alguns minutos." :
  `${r.importantes} aviso(s) importante(s) de carnê-leão, LCDPR e SCP; ${r.novos} entregue(s) agora no celular; ${r.jaAvisadosHoje} já avisado(s) hoje; ${r.semAparelho} sem aparelho ativado no escritório; ${r.falhas} falha(s).`;

export interface ConferenciaAvisoEspecial { semEnvio: string[]; semAparelho: string[]; falhaEntrega: string[] }
/** Conferidor: depois das 10h, cada aviso importante tem que ter registro de hoje; com aparelho e nada entregue = falha. */
export async function conferirAvisosCelularEspeciais(q: Consultar, achados: AchadoParaAviso[], hoje: string, horaSP: number): Promise<ConferenciaAvisoEspecial> {
  await prepararAvisoCelularEspeciais(q);
  const c: ConferenciaAvisoEspecial = { semEnvio: [], semAparelho: [], falhaEntrega: [] };
  if (horaSP < HORA_CONFERIDOR_ESPECIAIS) return c;
  for (const a of achados.filter(avisoImportante)) {
    const l = (await q(`SELECT destinatarios, com_aparelho, enviados FROM contabil_especiais_aviso_celular WHERE tenant=$1 AND chave=$2 AND dia=$3::date`, [a.tenant, a.chave, hoje])).rows[0];
    const nome = cargaDoAviso(a).titulo;
    if (!l) c.semEnvio.push(nome);
    else if (Number(l.enviados) > 0) continue;
    else if (Number(l.com_aparelho) > 0) c.falhaEntrega.push(nome);
    else if (Number(l.destinatarios) > 0) c.semAparelho.push(nome);
  }
  return c;
}
export const textoConferenciaAvisoEspecial = (c: ConferenciaAvisoEspecial, pushConfigurado: boolean) => {
  const p: string[] = [];
  if (!pushConfigurado) p.push("o Contábil está sem as chaves de aviso (VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY no Render): nenhum aviso sai no celular");
  if (c.semEnvio.length) p.push(`${c.semEnvio.length} aviso(s) importante(s) sem envio hoje (o robô do aviso no celular não rodou): ${c.semEnvio.slice(0, 3).join("; ")}`);
  if (c.falhaEntrega.length) p.push(`${c.falhaEntrega.length} aviso(s) com aparelho ativado e nada entregue: ${c.falhaEntrega.slice(0, 3).join("; ")}`);
  const info = c.semAparelho.length ? ` ${c.semAparelho.length} aviso(s) sem ninguém do escritório com o aviso ativado no aparelho (fica na tela e na ${NOME_ASSISTENTE}).` : "";
  return p.length ? `ATENÇÃO: ${p.join(" · ")}.${info}` : `Avisos no celular de carnê-leão, LCDPR e SCP em dia.${info}`;
};

/** Avisos entregues hoje para o escritório (para a tela). */
export async function avisosCelularHoje(q: Consultar, tenants: string[], hoje: string): Promise<Array<{ chave: string; titulo: string; enviados: number; comAparelho: number; em: string }>> {
  await prepararAvisoCelularEspeciais(q);
  if (!tenants.length) return [];
  const r = await q(`SELECT chave, titulo, enviados, com_aparelho, em FROM contabil_especiais_aviso_celular WHERE tenant = ANY($1::text[]) AND dia=$2::date ORDER BY em DESC LIMIT 100`, [tenants, hoje]);
  return r.rows.map((x) => ({ chave: String(x.chave), titulo: String(x.titulo), enviados: Number(x.enviados), comAparelho: Number(x.com_aparelho), em: new Date(x.em).toISOString() }));
}

/** Equipe do escritório de um cliente pessoa física: dono e equipe (tenant), sem desativados e sem quem só tem acesso de leitura. */
export async function equipeDoEscritorio(q: Consultar, tenant: string): Promise<Array<{ id: string; login: string }>> {
  const r = await q(`SELECT u.id, u.login FROM contabil_auth_users u
      WHERE (u.tenant_id::text=$1 OR u.id::text=$1 OR u.office_owner::text=$1) AND coalesce(u.disabled,false)=false
        AND NOT (EXISTS (SELECT 1 FROM contabil_auth_company_access a WHERE a.user_id=u.id) AND NOT EXISTS (SELECT 1 FROM contabil_auth_company_access a WHERE a.user_id=u.id AND a.role <> 'viewer'))`, [tenant])
    .catch(() => q(`SELECT id, login FROM contabil_auth_users WHERE tenant_id::text=$1 OR id::text=$1`, [tenant])); // banco antigo sem as colunas da equipe
  const vistos = new Set<string>(); const out: Array<{ id: string; login: string }> = [];
  for (const x of r.rows) { const id = String(x.id); if (!vistos.has(id)) { vistos.add(id); out.push({ id, login: String(x.login) }); } }
  return out;
}

// ------------------------------------------------------------------------------------------------ agenda
export type TipoAgenda = "carne_leao" | "lcdpr" | "scp_ecd" | "scp_ecf";
export interface ItemAgenda {
  tipo: TipoAgenda; obrigacao: string; quem: string; documento: string; vencimento: string | null; dias: number | null;
  situacao: "vencido" | "hoje" | "semana" | "proximo" | "a_confirmar"; valorCentavos: number | null; detalhe: string; fonte: string; ondeClicar: string;
}
export interface EntradaAgenda {
  clientes: Array<{ cliente: ClientePF; carneLeao: LancamentoCL[]; lcdpr: Record<number, LancamentoLcdpr[]> }>;
  scps: CadastroScp[];
}
const situacaoDe = (dias: number): ItemAgenda["situacao"] => (dias < 0 ? "vencido" : dias === 0 ? "hoje" : dias <= 7 ? "semana" : "proximo");

/**
 * Agenda pura: vencimentos de hoje até `dias` adiante + os DARF do carnê-leão já vencidos sem pagamento registrado (até 2 anos) +
 * prazos ainda sem data oficial ("a confirmar"). Ordem: vencidos, depois por data.
 */
export function montarAgendaEspeciais(e: EntradaAgenda, hoje: string, dias = 60): ItemAgenda[] {
  const ano = Number(hoje.slice(0, 4)); const out: ItemAgenda[] = [];
  const mesAtual = hoje.slice(0, 7);
  for (const { cliente: c, carneLeao, lcdpr } of e.clientes) {
    // Carnê-leão: DARF 0190 de cada mês com imposto a pagar (o mês em andamento entra como "parcial").
    if (carneLeao.length) {
      for (const a of [ano - 1, ano]) {
        for (const m of apurarAnoCarneLeao(a, carneLeao.filter((l) => l.data.startsWith(String(a))), c.carneLeaoMeses || {})) {
          if (m.competencia > mesAtual || !m.calculado || m.aPagarCentavos <= 0 || c.carneLeaoMeses?.[m.competencia]?.pagoEm) continue;
          const d = diasAte(hoje, m.vencimento);
          if (d > dias) continue;
          const parcial = m.competencia === mesAtual;
          out.push({ tipo: "carne_leao", obrigacao: `Carnê-leão — DARF ${CODIGO_DARF_CARNE_LEAO} de ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)}`, quem: c.nome, documento: c.cpf, vencimento: m.vencimento, dias: d, situacao: situacaoDe(d), valorCentavos: m.aPagarCentavos,
            detalhe: d < 0 ? "Vencido sem pagamento registrado: pague com multa e juros (Sicalc) ou registre o pagamento (botão Paguei)." : parcial ? "Mês em andamento: o valor ainda pode mudar com novos recebimentos." : "Código de barras grátis no Sicalc Web ou no Carnê-Leão Web (e-CAC).",
            fonte: "RIR/2018 (Decreto 9.580/2018), art. 123 — último dia útil do mês seguinte ao recebimento.", ondeClicar: `${TELA_ESPECIAIS} › Carnê-leão (pessoa física)` });
        }
      }
    }
    // LCDPR: a próxima entrega ainda não vencida (ano anterior se o prazo não passou; senão o ano em curso).
    if (c.produtorRural) {
      const anoCal = (() => { const p = prazoLcdpr(ano - 1); return p.data && p.data >= hoje ? ano - 1 : ano; })();
      const p = prazoLcdpr(anoCal); const lanc = lcdpr[anoCal] || [];
      const r = resumoLcdpr(anoCal, lanc);
      const obrig = r.obrigado ? "Obrigado (receita bruta rural acima de R$ 4.800.000,00)." : r.receitaCentavos > LIMITE_OBRIGATORIEDADE_LCDPR_CENTAVOS * 0.8 ? "Perto do limite de R$ 4.800.000,00: confira." : "Só é obrigado acima de R$ 4.800.000,00 de receita bruta rural no ano; abaixo disso a entrega é voluntária.";
      if (!p.data) out.push({ tipo: "lcdpr", obrigacao: `LCDPR ${anoCal}`, quem: c.nome, documento: c.cpf, vencimento: null, dias: null, situacao: "a_confirmar", valorCentavos: null, detalhe: `${p.texto} ${obrig}`, fonte: "IN SRF 83/2001, art. 23-A (IN RFB 1.903/2019).", ondeClicar: `${TELA_ESPECIAIS} › LCDPR (produtor rural)` });
      else { const d = diasAte(hoje, p.data); if (d <= dias) out.push({ tipo: "lcdpr", obrigacao: `LCDPR ${anoCal}`, quem: c.nome, documento: c.cpf, vencimento: p.data, dias: d, situacao: situacaoDe(d), valorCentavos: null, detalhe: `${p.texto} ${obrig}`, fonte: "IN SRF 83/2001, art. 23-A (IN RFB 1.903/2019).", ondeClicar: `${TELA_ESPECIAIS} › LCDPR (produtor rural)` }); }
    }
  }
  // SCP: ECD e ECF próprias (do ano anterior enquanto o prazo não passou; depois, as do ano em curso).
  for (const s of e.scps.filter((x) => x.situacao !== "encerrada")) {
    for (const [tipo, mes, nome, fonte] of [["scp_ecd", 6, "ECD", "IN RFB 2.003/2021, art. 5º (último dia útil de junho); livro próprio da SCP — art. 3º, § 5º, I."], ["scp_ecf", 7, "ECF", "IN RFB 2.004/2021, art. 3º (último dia útil de julho); ECF própria da SCP."]] as const) {
      let anoCal = ano - 1; let venc = ultimoDiaUtilDoMes(anoCal + 1, mes);
      if (venc < hoje) { anoCal = ano; venc = ultimoDiaUtilDoMes(anoCal + 1, mes); }
      const d = diasAte(hoje, venc);
      if (d > dias) continue;
      out.push({ tipo, obrigacao: `${nome} da SCP — ano ${anoCal}`, quem: `SCP ${s.nome}`, documento: s.cnpjScp, vencimento: venc, dias: d, situacao: situacaoDe(d), valorCentavos: null,
        detalhe: `Se a SCP for obrigada. Transmitida com o CNPJ do sócio ostensivo (${s.cnpjOstensivo}) e o da SCP no COD_SCP; gere com a empresa da SCP escolhida no topo › Livros Fiscais & ECD.`, fonte, ondeClicar: "Livros Fiscais & ECD (com a empresa da SCP escolhida no topo)" });
    }
  }
  const ordem = (i: ItemAgenda) => (i.vencimento ? i.vencimento : "9999-12-31");
  return out.sort((a, b) => ordem(a).localeCompare(ordem(b)) || a.quem.localeCompare(b.quem));
}

/** Texto curto de um item (Murad e tela). */
export function textoItemAgenda(i: ItemAgenda): string {
  const quando = i.vencimento ? (i.dias! < 0 ? `venceu em ${br(i.vencimento)} (${-i.dias!} dia(s) atrás)` : i.dias === 0 ? `vence HOJE (${br(i.vencimento)})` : `vence em ${br(i.vencimento)} (${i.dias} dia(s))`) : "data a confirmar";
  const valor = i.valorCentavos ? ` — ${(i.valorCentavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}` : "";
  return `${i.obrigacao} — ${i.quem}: ${quando}${valor}.`;
}
