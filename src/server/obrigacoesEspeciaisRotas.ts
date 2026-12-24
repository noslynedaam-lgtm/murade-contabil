// Rotas e robôs das obrigações especiais do Contábil: Carnê-leão e LCDPR (clientes pessoa física do escritório) e SCP
// (sociedade em conta de participação, vinculada ao sócio ostensivo). A tela Obrigações & Gestão e a Murad usam estas rotas.
// Robôs: só calculam, importam como SUGESTÃO e avisam; nunca transmitem, nunca pagam, nunca consultam o Serpro e nunca
// sobrescrevem o que uma pessoa gravou.
import crypto from "node:crypto";
import type express from "express";
import { alterarWorkspaceNoServidorContabil, ErroAlteracaoWorkspace, sessaoDaRequisicaoContabil, type SessaoContabil } from "./authContabil";
import { acessoEmpresa, erroHttp, respostaAlteracao } from "./escrituracaoRotas";
import {
  cnpjsDoEscritorio, excluirClientePFSemLancamentos, excluirLancamentoPF, gravarClientePF, gravarDistribuicaoScp, gravarLancamentoPF, gravarScp, inserirLancamentoPFSeNovo,
  lerClientePF, lerScp, listarClientesPF, listarDistribuicoesScp, listarLancamentosPF, notasDoProdutor, scpsDoOstensivo, todasScp, todosClientesPF,
  type ClientePF, type Consultar, type LivroPF,
} from "./obrigacoesEspeciaisStore";
import {
  A_CONFIRMAR_CARNE_LEAO, apurarAnoCarneLeao, FONTE_CARNE_LEAO, relatorioParaCarneLeaoWeb, tabelaDoMes, validarLancamentoCL, type LancamentoCL,
} from "../utils/carneLeao";
import { conferirArquivoLcdpr, cpfValidoLcdpr, FONTE_LCDPR, gerarArquivoLcdpr, LIMITE_OBRIGATORIEDADE_LCDPR_CENTAVOS, prazoLcdpr, resumoLcdpr, TIPOS_DOC, TIPOS_LANC, type LancamentoLcdpr, type ProdutorLcdpr } from "../utils/lcdpr";
import { avisoDividendosMes, dividirLucroScp, FONTE_SCP, validarCadastroScp, type CadastroScp, type DistribuicaoScp, type VinculoScpEscrituracao } from "../utils/scp";
import { ultimoDiaUtilDoMes } from "../utils/prazosFederaisContabil";
import {
  avisosCelularHoje, enviarAvisosCelularEspeciais, equipeDoEscritorio, horaBrasilia, montarAgendaEspeciais, textoItemAgenda, textoResumoAvisoEspecial,
  type DepsAvisoEspecial, type EntradaAgenda, type ItemAgenda,
} from "./avisosObrigacoesEspeciais";
import { destinatariosDaEmpresa, enviarAoUsuario } from "./avisoAparelhoContabil";
import { quemDesligou } from "./alertaUrgenteContabil";

type Mw = (req: express.Request, res: express.Response, next: express.NextFunction) => unknown;
const hojeBR = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
const tenantDe = (s: SessaoContabil) => String(s.tenantId || s.escritorioDe || s.userId);
const cpfDe = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const erro = (res: express.Response, e: any, padrao: string) => (e?.status && e.status < 500 ? res.status(e.status).json({ sucesso: false, motivo: e.message }) : erroHttp(res, e, padrao));
const diasAte = (de: string, ate: string) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

function sessaoPF(req: express.Request, res: express.Response, escrever: boolean): { sessao: SessaoContabil; tenant: string } | null {
  res.setHeader("Cache-Control", "no-store");
  const sessao = sessaoDaRequisicaoContabil(req);
  if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema." }); return null; }
  // Quem só tem acesso de leitura em todas as empresas não grava clientes pessoa física.
  if (escrever && !sessao.administrador && !sessao.escritorioDe && sessao.memberships.length && sessao.memberships.every((m) => m.role === "viewer")) { res.status(403).json({ sucesso: false, motivo: "Seu acesso é somente leitura." }); return null; }
  return { sessao, tenant: tenantDe(sessao) };
}

// ------------------------------------------------------------------------------------------------ conversões (puras)
/** Nota guardada (vinda do Fiscal) → lançamento SUGERIDO do LCDPR (a pessoa confere a data do recebimento/pagamento e a conta). */
export function sugestaoDeNota(n: { cnpj: string; chave: string; tipo: string; documento: any }, imovelPadrao: string): LancamentoLcdpr | null {
  const d = n.documento || {};
  if (/cancel|denegad|inutiliz/i.test(String(d.statusSefaz || ""))) return null;
  const valor = Math.round(Number(d.valorTotal) * 100);
  if (!Number.isSafeInteger(valor) || valor <= 0) return null;
  const bruto = String(d.dataEmissao || "");
  const data = /^\d{4}-\d{2}-\d{2}/.test(bruto) ? bruto.slice(0, 10) : /^\d{2}\/\d{2}\/\d{4}/.test(bruto) ? `${bruto.slice(6, 10)}-${bruto.slice(3, 5)}-${bruto.slice(0, 2)}` : "";
  if (!data) return null;
  const venda = n.tipo === "Entrada"; // a empresa cliente comprou do produtor = receita do produtor
  return {
    id: `NF-${n.chave}`.slice(0, 120), data, imovel: imovelPadrao, conta: "", numeroDoc: String(d.numero || "").slice(0, 60), tipoDoc: "1",
    historico: `${venda ? "Venda" : "Compra"} — NF ${d.numero || ""} ${venda ? "para" : "de"} ${String(venda ? (d.destinatario && d.destinatario !== "Empresa consultada" ? d.destinatario : n.cnpj) : n.cnpj)}`.replace(/\s+/g, " ").slice(0, 200),
    participante: n.cnpj, tipo: venda ? "1" : "2", entradaCentavos: venda ? valor : 0, saidaCentavos: venda ? 0 : valor,
    origem: "importado", situacao: "sugerido", chaveNota: n.chave,
  };
}
export function validarLancamentoLcdpr(x: any): LancamentoLcdpr {
  const l: LancamentoLcdpr = {
    id: String(x?.id || "").slice(0, 120), data: String(x?.data || ""), imovel: cpfDe(x?.imovel).padStart(3, "0").slice(-3), conta: cpfDe(x?.conta).padStart(3, "0").slice(-3),
    numeroDoc: x?.numeroDoc ? String(x.numeroDoc).slice(0, 60) : undefined, tipoDoc: String(x?.tipoDoc || ""), historico: String(x?.historico || "").trim().slice(0, 200), participante: cpfDe(x?.participante),
    tipo: String(x?.tipo) as LancamentoLcdpr["tipo"], entradaCentavos: Number(x?.entradaCentavos || 0), saidaCentavos: Number(x?.saidaCentavos || 0),
    origem: x?.origem === "importado" ? "importado" : "murade", situacao: x?.situacao === "sugerido" ? "sugerido" : "confirmado", chaveNota: x?.chaveNota ? String(x.chaveNota).slice(0, 128) : undefined,
  };
  const erros: string[] = [];
  if (!l.id) erros.push("identificação");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.data)) erros.push("data");
  if (!TIPOS_DOC[l.tipoDoc]) erros.push("tipo do documento");
  if (!TIPOS_LANC[l.tipo]) erros.push("tipo do lançamento");
  if (!l.historico) erros.push("histórico");
  if (![11, 14].includes(l.participante.length)) erros.push("CPF/CNPJ do participante");
  if (!Number.isSafeInteger(l.entradaCentavos) || !Number.isSafeInteger(l.saidaCentavos) || l.entradaCentavos < 0 || l.saidaCentavos < 0 || l.entradaCentavos + l.saidaCentavos <= 0) erros.push("valor");
  if (erros.length) throw Object.assign(new Error(`Confira: ${erros.join(", ")}.`), { status: 422 });
  for (const k of Object.keys(l) as Array<keyof LancamentoLcdpr>) if (l[k] === undefined) delete l[k];
  return l;
}
const produtorCompleto = (c: ClientePF): ProdutorLcdpr => ({ cpf: c.cpf, nome: c.nome, ...(c.produtor as any), imoveis: c.produtor?.imoveis || [], contas: c.produtor?.contas || [] });

/** Vínculo de SCP para a ECD/ECF da empresa (tipo 2 se ela é a SCP; tipo 1 se é sócia ostensiva de SCP ativa). */
export async function vinculoScpDaEmpresa(q: Consultar, cnpj: string): Promise<VinculoScpEscrituracao | null> {
  const propria = await lerScp(q, cnpj);
  if (propria) return { tipo: 2, cnpjOstensivo: propria.cnpjOstensivo, nomeOstensivo: propria.nomeOstensivo };
  const scps = (await scpsDoOstensivo(q, cnpj)).filter((s) => s.situacao !== "encerrada");
  return scps.length ? { tipo: 1, scps: scps.map((s) => ({ cnpj: s.cnpjScp, nome: s.nome })) } : null;
}

// ------------------------------------------------------------------------------------------------ achados dos robôs
export type AchadoEspecial = { tenant: string; chave: string; tipo: "carne_leao" | "lcdpr" | "scp"; nivel: "aviso" | "atencao" | "urgente"; texto: string };
const achados = new Map<string, AchadoEspecial>();
export const achadosObrigacoesEspeciais = (tenant?: string, cnpjs?: string[]) => [...achados.values()].filter((a) => (!tenant || a.tenant === tenant || (cnpjs && a.tenant.startsWith("cnpj:") && cnpjs.includes(a.tenant.slice(5)))));
const trocarAchados = (lista: AchadoEspecial[], tipo: AchadoEspecial["tipo"]) => { for (const [k, a] of achados) if (a.tipo === tipo) achados.delete(k); for (const a of lista) achados.set(`${a.tipo}:${a.tenant}:${a.chave}`, a); };

/** Conferidor do carnê-leão de um cliente (puro): mês sem apuração, DARF vencendo/vencido sem pagamento registrado. */
export function conferirCarneLeaoCliente(c: ClientePF, lancamentos: LancamentoCL[], hoje: string): Array<{ chave: string; nivel: AchadoEspecial["nivel"]; texto: string }> {
  const ano = Number(hoje.slice(0, 4)); const saida: Array<{ chave: string; nivel: AchadoEspecial["nivel"]; texto: string }> = [];
  const mesAnterior = (() => { const [a, m] = hoje.slice(0, 7).split("-").map(Number); return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`; })();
  for (const a of [ano - 1, ano]) {
    const ap = apurarAnoCarneLeao(a, lancamentos.filter((l) => l.data.startsWith(String(a))), c.carneLeaoMeses || {});
    for (const m of ap) {
      if (m.competencia > mesAnterior) continue;
      const temMov = lancamentos.some((l) => l.data.slice(0, 7) === m.competencia);
      if (!temMov && c.carneLeaoMensal && m.competencia.startsWith(String(ano))) saida.push({ chave: `sem:${m.competencia}`, nivel: "atencao", texto: `${c.nome}: carnê-leão de ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)} sem nenhum recebimento lançado (cliente marcado como mensal). Lance os recebimentos ou desmarque "recebe todo mês".` });
      if (!m.calculado && temMov) saida.push({ chave: `tab:${m.competencia}`, nivel: "atencao", texto: `${c.nome}: ${m.motivo}` });
      if (m.aPagarCentavos > 0 && !c.carneLeaoMeses?.[m.competencia]?.pagoEm) {
        const d = diasAte(hoje, m.vencimento);
        if (d < 0) saida.push({ chave: `venc:${m.competencia}`, nivel: "urgente", texto: `${c.nome}: DARF 0190 do carnê-leão de ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)} (${brl(m.aPagarCentavos)}) venceu em ${m.vencimento.split("-").reverse().join("/")} e não tem pagamento registrado. Pague com multa e juros (calcule no Sicalc) ou registre o pagamento.` });
        else if (d <= 5) saida.push({ chave: `venc:${m.competencia}`, nivel: "urgente", texto: `${c.nome}: DARF 0190 do carnê-leão de ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)} (${brl(m.aPagarCentavos)}) vence em ${d === 0 ? "HOJE" : `${d} dia(s)`} (${m.vencimento.split("-").reverse().join("/")}).` });
      }
    }
  }
  return saida;
}

export async function roboCarneLeao(q: Consultar, agora = new Date()): Promise<string> {
  const hoje = hojeBR(agora); const lista: AchadoEspecial[] = []; let clientes = 0, falhas = 0;
  for (const { tenant, cliente } of await todosClientesPF(q)) {
    const lanc = await listarLancamentosPF<LancamentoCL>(q, tenant, cliente.cpf, "carne_leao").catch(() => { falhas++; return null; });
    if (!lanc) continue;
    if (!lanc.length && !cliente.carneLeaoMensal) continue;
    clientes++;
    for (const a of conferirCarneLeaoCliente(cliente, lanc, hoje)) lista.push({ tenant, tipo: "carne_leao", ...a, chave: `${cliente.cpf}:${a.chave}` });
  }
  trocarAchados(lista, "carne_leao");
  return `${clientes} cliente(s) com carnê-leão; ${lista.filter((a) => a.nivel === "urgente").length} DARF vencendo ou vencido; ${lista.filter((a) => a.chave.includes(":sem:")).length} mês(es) sem apuração; ${falhas} falha(s).`;
}

/** Importa como SUGESTÃO as notas do produtor achadas nas empresas do escritório (idempotente; nunca sobrescreve). */
export async function importarNotasProdutor(q: Consultar, tenant: string, c: ClientePF, ano: number, cnpjs?: string[]): Promise<number> {
  const imovel = String(c.produtor?.imoveis?.[0]?.codigo || "001").replace(/\D/g, "").padStart(3, "0");
  const notas = await notasDoProdutor(q, cnpjs || await cnpjsDoEscritorio(q, tenant), c.cpf, ano);
  let novas = 0;
  for (const n of notas) { const s = sugestaoDeNota(n, imovel); if (s && await inserirLancamentoPFSeNovo(q, tenant, c.cpf, "lcdpr", s)) novas++; }
  return novas;
}

export async function roboLcdpr(q: Consultar, agora = new Date()): Promise<string> {
  const hoje = hojeBR(agora); const ano = Number(hoje.slice(0, 4)); const lista: AchadoEspecial[] = []; let produtores = 0, importadas = 0, falhas = 0;
  for (const { tenant, cliente } of (await todosClientesPF(q)).filter((x) => x.cliente.produtorRural)) {
    produtores++;
    try {
      for (const a of [ano - 1, ano]) {
        importadas += await importarNotasProdutor(q, tenant, cliente, a);
        const lanc = await listarLancamentosPF<LancamentoLcdpr>(q, tenant, cliente.cpf, "lcdpr", a);
        const r = resumoLcdpr(a, lanc); const sug = lanc.filter((l) => l.situacao === "sugerido").length;
        const base = `${cliente.nome} — LCDPR ${a}`;
        if (sug) lista.push({ tenant, tipo: "lcdpr", chave: `${cliente.cpf}:${a}:sug`, nivel: "aviso", texto: `${base}: ${sug} nota(s) achada(s) nas empresas do escritório esperando conferência (data do recebimento/pagamento e conta).` });
        if (r.receitaCentavos > LIMITE_OBRIGATORIEDADE_LCDPR_CENTAVOS * 0.8) lista.push({ tenant, tipo: "lcdpr", chave: `${cliente.cpf}:${a}:obr`, nivel: r.obrigado ? "atencao" : "aviso", texto: `${base}: receita bruta rural ${brl(r.receitaCentavos)} — ${r.obrigado ? "OBRIGADO a entregar o LCDPR (acima de R$ 4.800.000,00, IN SRF 83/2001, art. 23-A)" : "perto do limite de R$ 4.800.000,00 do LCDPR"}.` });
        if (a === ano - 1 && (r.obrigado || lanc.length)) {
          const prazo = prazoLcdpr(a);
          const arq = gerarArquivoLcdpr(a, produtorCompleto(cliente), lanc);
          if (!arq.ok) lista.push({ tenant, tipo: "lcdpr", chave: `${cliente.cpf}:${a}:err`, nivel: r.obrigado ? "urgente" : "atencao", texto: `${base}: falta para o arquivo ficar pronto — ${arq.erros.slice(0, 3).join(" ")}${arq.erros.length > 3 ? ` (+${arq.erros.length - 3})` : ""}` });
          else { const conf = conferirArquivoLcdpr(arq.conteudo); if (conf.length) lista.push({ tenant, tipo: "lcdpr", chave: `${cliente.cpf}:${a}:conf`, nivel: "urgente", texto: `${base}: o conferidor achou erro no arquivo gerado — ${conf[0]}` }); }
          if (prazo.data && r.obrigado) { const d = diasAte(hoje, prazo.data); if (d <= 30) lista.push({ tenant, tipo: "lcdpr", chave: `${cliente.cpf}:${a}:prazo`, nivel: "urgente", texto: `${base}: ${d < 0 ? `prazo venceu em ${prazo.data.split("-").reverse().join("/")}` : `entrega em ${d} dia(s) (${prazo.data.split("-").reverse().join("/")})`}.` }); }
        }
      }
    } catch (e: any) { falhas++; console.error(`Robô do LCDPR falhou para ${tenant}/${cliente.cpf}:`, e?.message || e); }
  }
  trocarAchados(lista, "lcdpr");
  return `${produtores} produtor(es) rural(is); ${importadas} nota(s) nova(s) sugerida(s); ${lista.filter((a) => a.nivel === "urgente").length} pendência(s) urgente(s); ${falhas} falha(s).`;
}

export async function roboScp(q: Consultar, agora = new Date()): Promise<string> {
  const hoje = hojeBR(agora); const ano = Number(hoje.slice(0, 4)); const lista: AchadoEspecial[] = []; let total = 0;
  for (const s of (await todasScp(q)).filter((x) => x.situacao !== "encerrada")) {
    total++; const t = `cnpj:${s.cnpjOstensivo}`; const base = `SCP ${s.nome}`;
    const ws = await q("SELECT 1 FROM contabil_company_workspaces WHERE cnpj=$1", [s.cnpjScp]).catch(() => ({ rows: [1] as any[] }));
    if (!ws.rows.length) lista.push({ tenant: t, tipo: "scp", chave: `${s.cnpjScp}:ws`, nivel: "atencao", texto: `${base}: ainda não tem escrituração separada aberta no Contábil (cadastre a empresa ${s.cnpjScp} para lançar nela).` });
    if (!s.regime) lista.push({ tenant: t, tipo: "scp", chave: `${s.cnpjScp}:reg`, nivel: "aviso", texto: `${base}: informe o regime (Real ou Presumido) — a SCP apura separado do sócio ostensivo (RIR/2018, arts. 160 e 161).` });
    const prazoEcd = ultimoDiaUtilDoMes(ano, 6); const d = diasAte(hoje, prazoEcd);
    if (d >= 0 && d <= 30) lista.push({ tenant: t, tipo: "scp", chave: `${s.cnpjScp}:ecd`, nivel: "urgente", texto: `${base}: a ECD da SCP de ${ano - 1} (livro próprio, IN RFB 2.003/2021, art. 3º, § 5º, I) vence em ${d} dia(s), ${prazoEcd.split("-").reverse().join("/")}, se a SCP for obrigada.` });
    const dist = await listarDistribuicoesScp(q, s.cnpjScp).catch(() => []);
    for (const di of dist) for (const p of di.partes) if (p.aviso && diasAte(di.data, hoje) <= 60) lista.push({ tenant: t, tipo: "scp", chave: `${s.cnpjScp}:div:${di.id}:${p.documento}`, nivel: "atencao", texto: `${base}: ${p.nome} — ${p.aviso}` });
  }
  trocarAchados(lista, "scp");
  return `${total} SCP ativa(s); ${lista.length} aviso(s).`;
}

// ------------------------------------------------------------------------------------------------ aviso no celular e agenda
/** Transporte real do aviso no celular: aparelhos ativados no próprio Contábil (VAPID), cada escritório só a sua equipe. */
export function depsAvisoEspeciaisReais(q: Consultar): DepsAvisoEspecial {
  return {
    destinatarios: (tenant) => (tenant.startsWith("cnpj:") ? destinatariosDaEmpresa(q, tenant.slice(5)) : equipeDoEscritorio(q, tenant)),
    enviarUsuario: (userId, carga) => enviarAoUsuario(q, userId, carga),
    desligados: () => quemDesligou(q),
  };
}
/** Robô do aviso no celular das obrigações especiais (usa os achados dos robôs do carnê-leão, do LCDPR e das SCP). */
export async function roboAvisoCelularEspeciais(q: Consultar, deps: DepsAvisoEspecial = depsAvisoEspeciaisReais(q), agora = new Date()): Promise<string> {
  return textoResumoAvisoEspecial(await enviarAvisosCelularEspeciais(q, achadosObrigacoesEspeciais(), deps, hojeBR(agora), horaBrasilia(agora)));
}
/** Dados da agenda do escritório: clientes PF do tenant e SCP das empresas que a pessoa enxerga. */
export async function entradaAgendaDoEscritorio(q: Consultar, tenant: string, cnpjs: string[], hoje: string): Promise<EntradaAgenda> {
  const ano = Number(hoje.slice(0, 4)); const clientes: EntradaAgenda["clientes"] = [];
  for (const c of await listarClientesPF(q, tenant)) {
    const carneLeao = (await listarLancamentosPF<LancamentoCL>(q, tenant, c.cpf, "carne_leao")).filter((l) => Number(l.data.slice(0, 4)) >= ano - 1);
    const lcdpr: Record<number, LancamentoLcdpr[]> = {};
    if (c.produtorRural) for (const a of [ano - 1, ano]) lcdpr[a] = await listarLancamentosPF<LancamentoLcdpr>(q, tenant, c.cpf, "lcdpr", a);
    clientes.push({ cliente: c, carneLeao, lcdpr });
  }
  const meus = new Set(cnpjs.map((x) => String(x).trim().toUpperCase()));
  const scps = (await todasScp(q)).filter((s) => meus.has(String(s.cnpjOstensivo).trim().toUpperCase()) || meus.has(String(s.cnpjScp).trim().toUpperCase()));
  return { clientes, scps };
}
export async function agendaDoEscritorio(q: Consultar, tenant: string, cnpjs: string[], hoje: string, dias: number): Promise<ItemAgenda[]> {
  return montarAgendaEspeciais(await entradaAgendaDoEscritorio(q, tenant, cnpjs, hoje), hoje, dias);
}
const tenantsDaSessao = (s: SessaoContabil) => [tenantDe(s), ...s.cnpjs.map((c) => `cnpj:${String(c).trim()}`)];

// ------------------------------------------------------------------------------------------------ rotas
export function registrarRotasObrigacoesEspeciais(app: express.Express, deps: { exigirOrigemNavegador: Mw; exigirSessaoContabil: Mw; consultar: Consultar; avisoCelular?: DepsAvisoEspecial }): void {
  const { exigirOrigemNavegador: origem, exigirSessaoContabil: sessaoMw, consultar: q } = deps;

  // ---------- agenda de vencimentos (carnê-leão, LCDPR e SCP do escritório) e aviso no celular
  app.get("/api/contabil/obrigacoes-especiais/agenda", sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try {
      const hoje = hojeBR(); const dias = Math.min(400, Math.max(1, Number(req.query.dias) || 60));
      const itens = await agendaDoEscritorio(q, a.tenant, a.sessao.cnpjs, hoje, dias);
      const celular = await avisosCelularHoje(q, tenantsDaSessao(a.sessao), hoje).catch(() => []);
      return res.json({ sucesso: true, hoje, dias, itens: itens.map((i) => ({ ...i, texto: textoItemAgenda(i) })), avisosCelularHoje: celular });
    } catch (e) { return erro(res, e, "Não foi possível montar a agenda de vencimentos."); }
  });
  app.post("/api/contabil/obrigacoes-especiais/avisar-celular", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try {
      const meus = new Set(tenantsDaSessao(a.sessao));
      const r = await enviarAvisosCelularEspeciais(q, achadosObrigacoesEspeciais().filter((x) => meus.has(x.tenant)), deps.avisoCelular || depsAvisoEspeciaisReais(q), hojeBR(), horaBrasilia(), true);
      const msg = !r.importantes ? "Nenhum aviso importante agora (DARF do carnê-leão vencendo, LCDPR com prazo ou pendência, ECD da SCP perto do prazo)."
        : `${textoResumoAvisoEspecial(r)}${r.semAparelho ? " Para receber, toque em \"Ativar avisos neste aparelho\" no Início do Rumvex Contábil, no celular." : ""}`;
      return res.json({ sucesso: true, resumo: r, mensagem: msg });
    } catch (e) { return erro(res, e, "Não foi possível mandar os avisos agora."); }
  });

  // ---------- clientes pessoa física
  app.get("/api/contabil/pf", sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try { return res.json({ sucesso: true, clientes: await listarClientesPF(q, a.tenant), avisos: achadosObrigacoesEspeciais(a.tenant, a.sessao.cnpjs), fontes: { carneLeao: FONTE_CARNE_LEAO, lcdpr: FONTE_LCDPR } }); }
    catch (e) { return erro(res, e, "Não foi possível ler os clientes pessoa física."); }
  });
  app.post("/api/contabil/pf", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, true); if (!a) return;
    try {
      const cpf = cpfDe(req.body?.cpf);
      if (!cpfValidoLcdpr(cpf)) return res.status(422).json({ sucesso: false, motivo: "CPF inválido." });
      const atual = await lerClientePF(q, a.tenant, cpf);
      const nome = String(req.body?.nome ?? atual?.nome ?? "").trim().slice(0, 150);
      if (!nome) return res.status(422).json({ sucesso: false, motivo: "Informe o nome." });
      // Só troca o que veio no pedido; o resto fica como a pessoa gravou.
      const c: ClientePF = { ...(atual || { cpf, nome, criadoEm: new Date().toISOString(), criadoPor: a.sessao.login }), cpf, nome, atualizadoPor: a.sessao.login };
      for (const k of ["email", "telefone"] as const) if (req.body?.[k] !== undefined) c[k] = String(req.body[k]).slice(0, 120);
      for (const k of ["carneLeaoMensal", "produtorRural"] as const) if (req.body?.[k] !== undefined) c[k] = req.body[k] === true;
      if (req.body?.produtor && typeof req.body.produtor === "object") c.produtor = { ...(c.produtor || {}), ...req.body.produtor } as any;
      await gravarClientePF(q, a.tenant, c);
      return res.json({ sucesso: true, cliente: c, mensagem: atual ? "Cliente atualizado." : "Cliente pessoa física cadastrado." });
    } catch (e) { return erro(res, e, "Não foi possível gravar o cliente."); }
  });
  app.delete("/api/contabil/pf/:cpf", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, true); if (!a) return;
    try {
      const r = await excluirClientePFSemLancamentos(q, a.tenant, cpfDe(req.params.cpf));
      if (r === "tem_lancamentos") return res.status(409).json({ sucesso: false, motivo: "Este cliente tem lançamentos. Exclua os lançamentos um por um antes (nada é apagado em massa)." });
      if (r === "nao_achou") return res.status(404).json({ sucesso: false, motivo: "Cliente não encontrado." });
      return res.json({ sucesso: true, mensagem: "Cliente excluído (só este; o CPF pode ser cadastrado de novo)." });
    } catch (e) { return erro(res, e, "Não foi possível excluir."); }
  });
  app.post("/api/contabil/pf/:cpf/lancamentos", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, true); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const livro: LivroPF = req.body?.livro === "lcdpr" ? "lcdpr" : "carne_leao";
      if (!(await lerClientePF(q, a.tenant, cpf))) return res.status(404).json({ sucesso: false, motivo: "Cadastre o cliente primeiro." });
      const id = String(req.body?.id || `${livro === "lcdpr" ? "LR" : "CL"}-${crypto.randomUUID()}`);
      const l = livro === "lcdpr" ? validarLancamentoLcdpr({ ...req.body, id, situacao: req.body?.situacao === "sugerido" ? "sugerido" : "confirmado" }) : validarLancamentoCL({ ...req.body, id });
      await gravarLancamentoPF(q, a.tenant, cpf, livro, l);
      return res.json({ sucesso: true, lancamento: l, mensagem: "Lançamento gravado." });
    } catch (e) { return erro(res, e, "Não foi possível gravar o lançamento."); }
  });
  app.delete("/api/contabil/pf/:cpf/lancamentos/:livro/:id", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, true); if (!a) return;
    try {
      const livro: LivroPF = req.params.livro === "lcdpr" ? "lcdpr" : "carne_leao";
      const n = await excluirLancamentoPF(q, a.tenant, cpfDe(req.params.cpf), livro, String(req.params.id));
      return n ? res.json({ sucesso: true, mensagem: "Lançamento excluído (só este)." }) : res.status(404).json({ sucesso: false, motivo: "Lançamento não encontrado." });
    } catch (e) { return erro(res, e, "Não foi possível excluir."); }
  });

  // ---------- carnê-leão
  app.get("/api/contabil/pf/:cpf/carne-leao", sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const c = await lerClientePF(q, a.tenant, cpf);
      if (!c) return res.status(404).json({ sucesso: false, motivo: "Cliente não encontrado." });
      const ano = Number(req.query.ano) || Number(hojeBR().slice(0, 4));
      const lanc = await listarLancamentosPF<LancamentoCL>(q, a.tenant, cpf, "carne_leao", ano);
      const apuracao = apurarAnoCarneLeao(ano, lanc, c.carneLeaoMeses || {});
      return res.json({ sucesso: true, cliente: c, ano, lancamentos: lanc, apuracao, pagos: c.carneLeaoMeses || {}, aConfirmar: A_CONFIRMAR_CARNE_LEAO, fonte: FONTE_CARNE_LEAO, tabelaVigente: Boolean(tabelaDoMes(`${ano}-01`)) });
    } catch (e) { return erro(res, e, "Não foi possível calcular o carnê-leão."); }
  });
  app.post("/api/contabil/pf/:cpf/carne-leao/mes", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, true); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const c = await lerClientePF(q, a.tenant, cpf);
      if (!c) return res.status(404).json({ sucesso: false, motivo: "Cliente não encontrado." });
      const comp = String(req.body?.competencia || "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comp)) return res.status(422).json({ sucesso: false, motivo: "Informe a competência (AAAA-MM)." });
      const atual = c.carneLeaoMeses?.[comp] || { dependentes: 0 };
      const novo = { ...atual };
      if (req.body?.dependentes !== undefined) { const n = Number(req.body.dependentes); if (!Number.isInteger(n) || n < 0 || n > 30) return res.status(422).json({ sucesso: false, motivo: "Número de dependentes inválido." }); novo.dependentes = n; }
      for (const k of ["dependentesUsadosNaFonte", "pensaoUsadaNaFonte"] as const) if (req.body?.[k] !== undefined) novo[k] = req.body[k] === true;
      if (req.body?.pagoEm !== undefined) { if (req.body.pagoEm && !/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.pagoEm))) return res.status(422).json({ sucesso: false, motivo: "Data do pagamento (AAAA-MM-DD)." }); novo.pagoEm = req.body.pagoEm || undefined; novo.pagoValorCentavos = Number.isSafeInteger(req.body?.pagoValorCentavos) ? req.body.pagoValorCentavos : novo.pagoValorCentavos; }
      await gravarClientePF(q, a.tenant, { ...c, carneLeaoMeses: { ...(c.carneLeaoMeses || {}), [comp]: novo }, atualizadoPor: a.sessao.login });
      return res.json({ sucesso: true, mensagem: novo.pagoEm ? `Pagamento de ${comp.slice(5)}/${comp.slice(0, 4)} registrado.` : "Mês atualizado." });
    } catch (e) { return erro(res, e, "Não foi possível gravar o mês."); }
  });
  app.get("/api/contabil/pf/:cpf/carne-leao/relatorio", sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const c = await lerClientePF(q, a.tenant, cpf);
      const comp = String(req.query.competencia || "");
      if (!c || !/^\d{4}-\d{2}$/.test(comp)) return res.status(404).json({ sucesso: false, motivo: "Cliente ou competência inválida." });
      const lanc = await listarLancamentosPF<LancamentoCL>(q, a.tenant, cpf, "carne_leao", Number(comp.slice(0, 4)));
      const ap = apurarAnoCarneLeao(Number(comp.slice(0, 4)), lanc, c.carneLeaoMeses || {}).find((m) => m.competencia === comp)!;
      return res.json({ sucesso: true, nomeArquivo: `carne-leao-${cpf}-${comp}.txt`, conteudo: relatorioParaCarneLeaoWeb(c.nome, cpf, comp, lanc, ap), apuracao: ap });
    } catch (e) { return erro(res, e, "Não foi possível montar o relatório."); }
  });

  // ---------- LCDPR
  app.get("/api/contabil/pf/:cpf/lcdpr", sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const c = await lerClientePF(q, a.tenant, cpf);
      if (!c) return res.status(404).json({ sucesso: false, motivo: "Cliente não encontrado." });
      const ano = Number(req.query.ano) || Number(hojeBR().slice(0, 4)) - 1;
      const lanc = await listarLancamentosPF<LancamentoLcdpr>(q, a.tenant, cpf, "lcdpr", ano);
      const arq = gerarArquivoLcdpr(ano, produtorCompleto(c), lanc);
      return res.json({ sucesso: true, cliente: c, ano, lancamentos: lanc, resumo: resumoLcdpr(ano, lanc), prazo: prazoLcdpr(ano), validacao: { ok: arq.ok, erros: arq.erros, avisos: arq.avisos, conferidor: arq.ok ? conferirArquivoLcdpr(arq.conteudo) : [] }, fonte: FONTE_LCDPR });
    } catch (e) { return erro(res, e, "Não foi possível montar o LCDPR."); }
  });
  app.get("/api/contabil/pf/:cpf/lcdpr/arquivo", sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, false); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const c = await lerClientePF(q, a.tenant, cpf);
      if (!c) return res.status(404).json({ sucesso: false, motivo: "Cliente não encontrado." });
      const ano = Number(req.query.ano);
      const arq = gerarArquivoLcdpr(ano, produtorCompleto(c), await listarLancamentosPF<LancamentoLcdpr>(q, a.tenant, cpf, "lcdpr", ano));
      if (!arq.ok) return res.status(422).json({ sucesso: false, motivo: `Ainda falta: ${arq.erros.join(" ")}`, erros: arq.erros });
      const conf = conferirArquivoLcdpr(arq.conteudo);
      if (conf.length) return res.status(422).json({ sucesso: false, motivo: `O conferidor achou erro: ${conf.join(" ")}` });
      return res.json({ sucesso: true, nomeArquivo: `LCDPR-${cpf}-${ano}.txt`, conteudo: arq.conteudo, linhas: arq.linhas, avisos: arq.avisos });
    } catch (e) { return erro(res, e, "Não foi possível gerar o arquivo."); }
  });
  app.post("/api/contabil/pf/:cpf/lcdpr/importar", origem, sessaoMw, async (req, res) => {
    const a = sessaoPF(req, res, true); if (!a) return;
    try {
      const cpf = cpfDe(req.params.cpf); const c = await lerClientePF(q, a.tenant, cpf);
      if (!c) return res.status(404).json({ sucesso: false, motivo: "Cliente não encontrado." });
      const ano = Number(req.body?.ano) || Number(hojeBR().slice(0, 4));
      const n = await importarNotasProdutor(q, a.tenant, c, ano, a.sessao.cnpjs);
      return res.json({ sucesso: true, novas: n, mensagem: n ? `${n} nota(s) nova(s) entraram como sugestão. Confira a data do recebimento/pagamento e a conta e clique em Confirmar.` : "Nenhuma nota nova do produtor nas empresas do escritório." });
    } catch (e) { return erro(res, e, "Não foi possível importar as notas."); }
  });

  // ---------- SCP (por empresa; :cnpj é a empresa aberta na tela)
  app.get("/api/workspaces/:cnpj/scp", sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, false); if (!a) return;
    try {
      const propria = await lerScp(q, a.cnpj);
      return res.json({ sucesso: true, comoScp: propria, comoOstensivo: await scpsDoOstensivo(q, a.cnpj), vinculo: await vinculoScpDaEmpresa(q, a.cnpj), avisos: achadosObrigacoesEspeciais(`cnpj:${a.cnpj}`).concat(propria ? achadosObrigacoesEspeciais(`cnpj:${propria.cnpjOstensivo}`).filter((x) => x.chave.startsWith(a.cnpj)) : []), fonte: FONTE_SCP });
    } catch (e) { return erro(res, e, "Não foi possível ler a SCP."); }
  });
  app.post("/api/workspaces/:cnpj/scp", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const atual = req.body?.cnpjScp ? await lerScp(q, String(req.body.cnpjScp).replace(/[^0-9A-Za-z]/g, "").toUpperCase()) : null;
      if (atual && atual.cnpjOstensivo !== a.cnpj) return res.status(409).json({ sucesso: false, motivo: "Esta SCP já está vinculada a outro sócio ostensivo." });
      const c = validarCadastroScp({ ...(atual || {}), ...req.body, cnpjOstensivo: a.cnpj, criadoEm: atual?.criadoEm || new Date().toISOString(), criadoPor: atual?.criadoPor || a.sessao.login });
      if (!a.sessao.cnpjs.includes(c.cnpjScp)) return res.status(409).json({ sucesso: false, precisaCadastrar: true, motivo: `Cadastre antes a SCP (CNPJ ${c.cnpjScp}) como empresa do escritório: ela tem escrituração própria.` });
      await gravarScp(q, c);
      return res.json({ sucesso: true, scp: c, mensagem: atual ? "SCP atualizada." : "SCP aberta e vinculada ao sócio ostensivo. A escrituração dela é feita na empresa da SCP (selecione o CNPJ dela no topo)." });
    } catch (e) { return erro(res, e, "Não foi possível gravar a SCP."); }
  });
  app.get("/api/workspaces/:cnpj/scp/distribuicoes", sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, false); if (!a) return;
    try { return res.json({ sucesso: true, distribuicoes: await listarDistribuicoesScp(q, a.cnpj) }); }
    catch (e) { return erro(res, e, "Não foi possível ler as distribuições."); }
  });
  /** Distribuição de lucros da SCP (:cnpj = a SCP). Divide pelos percentuais e, se vierem as duas contas, prepara o lançamento PENDENTE DE APROVAÇÃO. */
  app.post("/api/workspaces/:cnpj/scp/distribuicoes", origem, sessaoMw, async (req, res) => {
    const a = acessoEmpresa(req, res, true); if (!a) return;
    try {
      const s = await lerScp(q, a.cnpj);
      if (!s) return res.status(404).json({ sucesso: false, motivo: "Esta empresa não está cadastrada como SCP." });
      const data = String(req.body?.data || ""); const valor = Number(req.body?.valorCentavos); const compRes = String(req.body?.competenciaResultado || data.slice(0, 7));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !Number.isSafeInteger(valor) || valor <= 0) return res.status(422).json({ sucesso: false, motivo: "Informe a data e o valor a distribuir." });
      const anteriores = await listarDistribuicoesScp(q, a.cnpj);
      const partes = dividirLucroScp(valor, s).map((p) => {
        const doMes = anteriores.filter((d) => d.data.slice(0, 7) === data.slice(0, 7)).flatMap((d) => d.partes).filter((x) => x.documento === p.documento).reduce((t, x) => t + x.valorCentavos, 0);
        return { nome: p.nome, documento: p.documento, valorCentavos: p.valorCentavos, ...avisoDividendosMes(data, p.documento, doMes + p.valorCentavos) };
      });
      const d: DistribuicaoScp = { id: `DIST-${crypto.randomUUID()}`, data, competenciaResultado: compRes, valorCentavos: valor, partes, registradoPor: a.sessao.login };
      let r: any = null;
      const cd = String(req.body?.contaDebito || ""), cc = String(req.body?.contaCredito || "");
      if (cd && cc) {
        r = await alterarWorkspaceNoServidorContabil(a.cnpj, (payload, { fechadas }) => {
          if (fechadas.has(data.slice(0, 7))) throw new ErroAlteracaoWorkspace(409, `A competência ${data.slice(0, 7)} está fechada.`);
          const contas: any[] = Array.isArray(payload.contas) ? payload.contas : [];
          const deb = contas.find((x) => x.codigo === cd && x.tipo === "analitica"), cre = contas.find((x) => x.codigo === cc && x.tipo === "analitica");
          if (!deb || !cre || cd === cc) throw new ErroAlteracaoWorkspace(422, "Escolha duas contas analíticas diferentes (ex.: lucros acumulados e lucros a distribuir).");
          const l = { id: `SCP-DIST-${d.id}`.slice(0, 64), data, competencia: data.slice(0, 7), contaDebitoCodigo: deb.codigo, contaDebitoNome: deb.descricao, contaCreditoCodigo: cre.codigo, contaCreditoNome: cre.descricao, valor: valor / 100, historico: `Distribuição de lucros da SCP ${s.nome} aos sócios (resultado ${compRes})`.slice(0, 240), origem: "Manual", documentoRef: `SCP:${a.cnpj}:DIST:${d.id}`.slice(0, 160), statusManual: "pendente_aprovacao" };
          return { payload: { ...payload, lancamentos: [...(payload.lancamentos || []), l] }, resultado: l };
        }, { userId: a.sessao.userId, login: a.sessao.login });
      }
      await gravarDistribuicaoScp(q, a.cnpj, d);
      const msg = `Distribuição de ${brl(valor)} registrada: ${partes.map((p) => `${p.nome} ${brl(p.valorCentavos)}`).join("; ")}.${r ? " O lançamento foi para aprovação." : ""}${partes.some((p) => p.aviso) ? " Atenção: há sócio PF acima de R$ 50 mil no mês (veja o aviso)." : ""}`;
      return res.json(r ? respostaAlteracao(r, { distribuicao: d, mensagem: msg }) : { sucesso: true, distribuicao: d, mensagem: msg });
    } catch (e) { return erro(res, e, "Não foi possível registrar a distribuição."); }
  });
}
