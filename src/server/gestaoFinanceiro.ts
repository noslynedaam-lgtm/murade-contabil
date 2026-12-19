// Murad Gestão → Contábil (item 11b do Gestão, 19/12/2026): o financeiro do cliente (recebimentos e pagamentos de cada conta/caixa
// do Gestão) chega aqui SEM arquivo e entra no MESMO extrato da conciliação (contabil_extrato_movimentos). Dali o Robô da
// Conciliação prepara as sugestões pelo plano de contas e a contadora aprova — nada vira lançamento sozinho.
// - Autenticação servidor a servidor: Bearer com MURAD_GESTAO_TOKEN (segredo próprio do Gestão; pode ser trocado sem mexer no
//   token do Fiscal/DP). Só CNPJ autorizado no cadastro seguro do Contábil.
// - Cada conta do Gestão precisa ser ligada UMA vez a uma conta analítica do plano (pela contadora). Até lá os movimentos ficam
//   esperando aqui, sem chutar conta. Conta do plano que já recebe extrato do banco (OFX/PDF) não pode ser ligada: o mesmo
//   dinheiro entraria duas vezes.
// - Idempotente: o identificador vem do Gestão ("gestao:<id>"); repetir o envio não duplica.
import type express from "express";
import { timingSafeEqual } from "node:crypto";
import { gravarMovimentosExtrato, prepararTabelaExtrato, validarMovimentosRecebidos, ErroExtrato } from "./extratoBancarioStore";

type Consultar = (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
export const ARQUIVO_GESTAO = "Murad Gestão";
const CONTA_GESTAO = /^[A-Za-z0-9_.:-]{1,64}$/;

export function tokenGestaoValido(cabecalho: string | undefined, esperado = process.env.MURAD_GESTAO_TOKEN): boolean {
  const e = String(esperado || "").trim();
  if (e.length < 40) return false;
  const enviado = (cabecalho || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
  const a = Buffer.from(e); const b = Buffer.from(enviado);
  return a.length === b.length && timingSafeEqual(a, b);
}

let preparado: Promise<void> | null = null;
export const reiniciarPreparoGestaoParaTeste = () => { preparado = null; };
export function prepararGestao(consultar: Consultar): Promise<void> {
  preparado ??= prepararTabelaExtrato(consultar).then(() => consultar(`
    CREATE TABLE IF NOT EXISTS contabil_gestao_contas (
      cnpj char(14) NOT NULL, conta_gestao varchar(64) NOT NULL, nome varchar(120) NOT NULL DEFAULT '',
      conta_banco varchar(64), ligada_por text, ligada_em timestamptz, recebido_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cnpj, conta_gestao));
    CREATE TABLE IF NOT EXISTS contabil_gestao_espera (
      cnpj char(14) NOT NULL, conta_gestao varchar(64) NOT NULL, fitid varchar(160) NOT NULL, data date NOT NULL,
      valor_centavos bigint NOT NULL, memo varchar(240) NOT NULL DEFAULT '', recebido_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cnpj, conta_gestao, fitid));`)).then(() => undefined).catch((e) => { preparado = null; throw e; });
  return preparado;
}

export interface DepsGestao {
  consultar: Consultar;
  /** CNPJ cadastrado e autorizado no Contábil. */
  autorizado: (cnpj: string) => Promise<boolean>;
  /** Contas analíticas do plano da empresa (null = empresa sem plano). */
  analiticas: (cnpj: string) => Promise<Set<string> | null>;
  aoGravar?: (cnpj: string) => void;
}

/** Recebe um lote do Gestão. Devolve status HTTP e corpo. */
export async function receberDoGestao(d: DepsGestao, corpo: any): Promise<{ status: number; corpo: any }> {
  if (corpo?.versaoContrato !== 1) return { status: 400, corpo: { sucesso: false, motivo: "Versão de contrato não suportada." } };
  const cnpj = String(corpo?.cnpj || "").replace(/\D/g, "");
  if (!/^\d{14}$/.test(cnpj)) return { status: 400, corpo: { sucesso: false, motivo: "CNPJ inválido." } };
  const contaGestao = String(corpo?.conta?.id ?? "");
  const nome = String(corpo?.conta?.nome || "").trim().slice(0, 120);
  if (!CONTA_GESTAO.test(contaGestao) || !nome) return { status: 400, corpo: { sucesso: false, motivo: "Conta do Gestão inválida (id e nome)." } };
  let movimentos;
  try { movimentos = validarMovimentosRecebidos(corpo?.movimentos); }
  catch (e) { if (e instanceof ErroExtrato) return { status: e.status, corpo: { sucesso: false, motivo: e.message } }; throw e; }
  if (movimentos.some((m) => !m.fitid.startsWith("gestao:"))) return { status: 422, corpo: { sucesso: false, motivo: "Identificador do Gestão deve começar com gestao:." } };
  if (!(await d.autorizado(cnpj))) return { status: 403, corpo: { sucesso: false, motivo: "CNPJ não autorizado no cadastro seguro do Contábil.", cnpj } };
  await prepararGestao(d.consultar);
  const { rows: [c] } = await d.consultar(
    `INSERT INTO contabil_gestao_contas (cnpj, conta_gestao, nome) VALUES ($1,$2,$3)
     ON CONFLICT (cnpj, conta_gestao) DO UPDATE SET nome = EXCLUDED.nome, recebido_em = now() RETURNING conta_banco`, [cnpj, contaGestao, nome]);
  const contaBanco: string | null = c?.conta_banco || null;
  const analiticas = contaBanco ? await d.analiticas(cnpj) : null;
  if (contaBanco && analiticas?.has(contaBanco)) {
    const r = await gravarMovimentosExtrato(d.consultar, cnpj, contaBanco, movimentos, ARQUIVO_GESTAO, ARQUIVO_GESTAO);
    if (r.novos && d.aoGravar) { try { d.aoGravar(cnpj); } catch { /* nunca atrapalha */ } }
    return { status: 200, corpo: { sucesso: true, ...r, contaBanco, aguardandoConta: false } };
  }
  let novos = 0;
  for (const m of movimentos) {
    const r = await d.consultar(`INSERT INTO contabil_gestao_espera (cnpj, conta_gestao, fitid, data, valor_centavos, memo) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (cnpj, conta_gestao, fitid) DO NOTHING RETURNING fitid`, [cnpj, contaGestao, m.fitid, m.dataISO, m.valorCentavos, m.memo]);
    if (r.rows.length) novos++;
  }
  return { status: 200, corpo: { sucesso: true, recebidos: movimentos.length, novos, jaExistiam: movimentos.length - novos, aguardandoConta: true,
    mensagem: "Guardado. A contadora precisa ligar esta conta do Gestão a uma conta do plano no Contábil (Extrato → Contas do Murad Gestão)." } };
}

export async function listarContasGestao(consultar: Consultar, cnpj: string) {
  await prepararGestao(consultar);
  const { rows } = await consultar(`SELECT g.conta_gestao, g.nome, g.conta_banco, g.ligada_por, g.ligada_em, g.recebido_em,
      (SELECT count(*)::int FROM contabil_gestao_espera e WHERE e.cnpj = g.cnpj AND e.conta_gestao = g.conta_gestao) AS esperando
    FROM contabil_gestao_contas g WHERE g.cnpj = $1 ORDER BY g.nome`, [cnpj]);
  return rows.map((r) => ({ contaGestao: r.conta_gestao, nome: r.nome, contaBanco: r.conta_banco || null, ligadaPor: r.ligada_por || null,
    ligadaEm: r.ligada_em ? new Date(r.ligada_em).toISOString() : null, recebidoEm: new Date(r.recebido_em).toISOString(), esperando: Number(r.esperando) || 0 }));
}

/** A contadora liga a conta do Gestão a uma conta analítica do plano; o que estava esperando entra no extrato. */
export async function ligarContaGestao(d: DepsGestao, cnpj: string, contaGestao: string, contaBanco: string, quem: string): Promise<{ status: number; corpo: any }> {
  await prepararGestao(d.consultar);
  const analiticas = await d.analiticas(cnpj);
  if (!analiticas?.has(contaBanco)) return { status: 400, corpo: { sucesso: false, motivo: "Escolha uma conta analítica do plano de contas." } };
  const { rows: [g] } = await d.consultar("SELECT conta_banco FROM contabil_gestao_contas WHERE cnpj = $1 AND conta_gestao = $2", [cnpj, contaGestao]);
  if (!g) return { status: 404, corpo: { sucesso: false, motivo: "Conta do Gestão não encontrada para esta empresa." } };
  if (g.conta_banco && g.conta_banco !== contaBanco) return { status: 409, corpo: { sucesso: false, motivo: `Esta conta do Gestão já está ligada à conta ${g.conta_banco}. Para não misturar movimentos, ela não é trocada.` } };
  const { rows: [ofx] } = await d.consultar("SELECT count(*)::int AS n FROM contabil_extrato_movimentos WHERE cnpj = $1 AND conta_banco = $2 AND arquivo IS DISTINCT FROM $3", [cnpj, contaBanco, ARQUIVO_GESTAO]);
  if (Number(ofx?.n) > 0) return { status: 409, corpo: { sucesso: false, motivo: "Esta conta do plano já recebe o extrato do banco (arquivo). Ligar o Gestão nela contaria o mesmo dinheiro duas vezes; escolha outra conta (ex.: o Caixa)." } };
  const { rows: [outra] } = await d.consultar("SELECT conta_gestao FROM contabil_gestao_contas WHERE cnpj = $1 AND conta_banco = $2 AND conta_gestao <> $3", [cnpj, contaBanco, contaGestao]);
  if (outra) return { status: 409, corpo: { sucesso: false, motivo: "Esta conta do plano já está ligada a outra conta do Gestão." } };
  await d.consultar("UPDATE contabil_gestao_contas SET conta_banco = $3, ligada_por = $4, ligada_em = now() WHERE cnpj = $1 AND conta_gestao = $2", [cnpj, contaGestao, contaBanco, quem]);
  const { rows: espera } = await d.consultar("SELECT fitid, to_char(data,'YYYY-MM-DD') AS data_iso, valor_centavos, memo FROM contabil_gestao_espera WHERE cnpj = $1 AND conta_gestao = $2 ORDER BY data, fitid", [cnpj, contaGestao]);
  let r = { recebidos: 0, novos: 0, jaExistiam: 0 };
  if (espera.length) {
    r = await gravarMovimentosExtrato(d.consultar, cnpj, contaBanco, espera.map((e) => ({ fitid: e.fitid, dataISO: e.data_iso, valorCentavos: Number(e.valor_centavos), memo: e.memo })), quem, ARQUIVO_GESTAO);
    await d.consultar("DELETE FROM contabil_gestao_espera WHERE cnpj = $1 AND conta_gestao = $2", [cnpj, contaGestao]);
    if (r.novos && d.aoGravar) { try { d.aoGravar(cnpj); } catch { /* nunca atrapalha */ } }
  }
  return { status: 200, corpo: { sucesso: true, ...r, mensagem: `✓ Ligada. ${r.novos} movimento(s) do Gestão entraram no extrato; o Robô da Conciliação prepara as sugestões e você aprova.` } };
}

type Mw = express.RequestHandler;
export function registrarRotasGestao(app: express.Express, d: DepsGestao & {
  exigirOrigemNavegador: Mw; exigirSessaoContabil: Mw;
  acesso: (req: express.Request, res: express.Response, escrever: boolean) => { cnpj: string; login: string } | null;
}) {
  app.post("/api/integracao/gestao/financeiro", async (req, res) => {
    res.setHeader("Cache-Control", "no-store"); res.setHeader("Vary", "Authorization");
    if (!process.env.MURAD_GESTAO_TOKEN) return res.status(503).json({ sucesso: false, motivo: "MURAD_GESTAO_TOKEN não configurado no Contábil." });
    if (!tokenGestaoValido(req.header("authorization"))) return res.status(401).json({ sucesso: false, motivo: "Credencial do Murad Gestão inválida." });
    try { const r = await receberDoGestao(d, req.body); return res.status(r.status).json(r.corpo); }
    catch (e: any) { console.error("Falha ao receber o financeiro do Gestão:", e?.message || e); return res.status(503).json({ sucesso: false, motivo: "O Contábil não conseguiu guardar agora; tente de novo." }); }
  });
  app.get("/api/workspaces/:cnpj/gestao/contas", d.exigirSessaoContabil, async (req, res) => {
    const a = d.acesso(req, res, false); if (!a) return;
    try { return res.json({ sucesso: true, contas: await listarContasGestao(d.consultar, a.cnpj) }); }
    catch { return res.status(503).json({ sucesso: false, motivo: "Não foi possível ler as contas do Murad Gestão agora." }); }
  });
  app.post("/api/workspaces/:cnpj/gestao/contas", d.exigirOrigemNavegador, d.exigirSessaoContabil, async (req, res) => {
    const a = d.acesso(req, res, true); if (!a) return;
    try { const r = await ligarContaGestao(d, a.cnpj, String(req.body?.contaGestao || ""), String(req.body?.contaBanco || ""), a.login); return res.status(r.status).json(r.corpo); }
    catch { return res.status(503).json({ sucesso: false, motivo: "Não foi possível ligar a conta agora." }); }
  });
}
