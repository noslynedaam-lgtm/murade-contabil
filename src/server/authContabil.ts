import { IDS_ORIGEM, ROTULOS_ORIGEM, ROTULO_PARA_ID, origemDaReferencia } from "../utils/origensContabeis";
import { sugerirMapeamentosPadrao, contasDasParaCompletar, ORIGENS_COM_MAPEAMENTO_PADRAO } from "../utils/sugestoesContas";
import { ordenarContasPorSequenciaNumerica } from "../utils/planoContasUtils";
import { montarWorkspaceInicialContabil, empresaInicialDoCadastro } from "../utils/workspaceInicial";
import { baseAberturaConta, LIMITES_DOCUMENTO, PREFIXO_TRANSPORTE, ultimoDiaDaCompetencia } from "../utils/historicoContabil";
import { contasDoRascunhoConferem } from "../utils/contasRascunhoFiscal";
import { lerRegrasIntegracaoFiscal } from "./regrasIntegracaoFiscalStore";
import { contasParaCompletarPlano, podeCompletarSozinho } from "../utils/completarPlanoPadrao";
import { validarHistoricoPadrao, validarLancamentoPadrao } from "../utils/escrituracaoAvancada";
import { validarRegraConciliacao } from "../utils/extratoBancario";
import type { HistoricoPadrao } from "../types";
import crypto from "node:crypto";
import { diaDeHoje } from "./agenteSaudacao";
import type { NextFunction, Request, Response } from "express";
import { Pool, type PoolClient } from "pg";
import { protegerDdlNoPool } from "./ddlProtegido";
import { gerarRelatoriosContabeis, normalizarDataContabil } from "../utils/livrosContabeis";
import { avisarHubFiscal, removerEmpresaCompleta, type BancoTransacional } from './exclusaoEmpresaCascata';
import {
  aparelhoConfiavel, cookieAparelho, criarAparelhoConfiavel, concluirAtivacao2fa, desativar2fa, estaBloqueado, iniciarAtivacao2fa, ler2fa, lerChaveMestra, lerCookie,
  limparFalhasDoAparelho, mensagemDoResumo, NOME_COOKIE_APARELHO, prepararSeguranca, registrarEvento, registrarFalha, resumirSeguranca, tem2faAtivo, verificarSegundoFator, type Consultar,
} from "./segurancaLogin";
import { ativarEmpresa, marcarDisponivelNaChegada, marcasDe, soAtivas } from './empresaAtendimento';
const consultaAtendimento = (sql: string, params?: unknown[]) => obterBanco().query(sql, params as any[]) as any;

const COOKIE = "murade_contabil_session";
const SESSION_SECONDS = 12 * 60 * 60;
const SESSION_LONGA_SECONDS = 90 * 24 * 60 * 60;
/** Celular/tablet: a senha é pedida só no primeiro acesso (sessão de 90 dias), a menos que a pessoa ligue "pedir senha ao abrir". */
export function ehCelularUA(ua: string): boolean { return /Android|iPhone|iPad|iPod|Mobile/i.test(ua || ""); }
function exigeSenhaAoAbrir(req: Request): boolean { return /(?:^|;\s*)murade_exigir_senha=1(?:;|$)/.test(req.header("cookie") || ""); }
export function duracaoSessaoContabil(req: Request): number { return ehCelularUA(req.header("user-agent") || "") && !exigeSenhaAoAbrir(req) ? SESSION_LONGA_SECONDS : SESSION_SECONDS; }
let pool: Pool | null = null;
let schemaPromise: Promise<void> | null = null;
let ultimaLimpezaSessao = 0;
/** Prefixo das tabelas de segurança do login (bloqueio de tentativas, código de segurança, aparelhos confiáveis, eventos). */
export const PREFIXO_SEGURANCA_CONTABIL = "contabil";
const consultarSeguranca: Consultar = (sql, params) => obterBanco().query(sql, params as any[]);
/** Chave que cifra o segredo do código de segurança: a mesma chave-mestra que o sistema já usa nos backups. Sem ela, o recurso fica indisponível (e nada trava). */
function chaveMestra2fa(): Buffer | null { return lerChaveMestra(process.env.MURADE_BACKUP_MASTER_KEY); }
/** O dono do sistema é obrigado a ter o código; MURADE_2FA_OBRIGATORIO_DONO=nao desliga a exigência (saída de emergência). */
function obrigatorio2faDono(): boolean { return Boolean(chaveMestra2fa()) && String(process.env.MURADE_2FA_OBRIGATORIO_DONO || "").trim().toLowerCase() !== "nao"; }

export type SessaoContabil = { userId: string; login: string; cnpjs: string[]; memberships: Array<{ cnpj: string; role: 'admin' | 'operator' | 'viewer' }>; administrador: boolean; escritorioDe?: string; tenantId?: string; donoSistema?: boolean };

function obterBanco(): Pool {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL não configurada no Contábil.");
  if (!pool) {
    // DDL (CREATE/ALTER) passa por ddlProtegido: nunca fica esperando lock de transação longa (ex.: gravação da migração).
    pool = protegerDdlNoPool(new Pool({
      connectionString: url,
      ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: false } : undefined,
      max: 5,
      idleTimeoutMillis: 30_000,
    }), "contabil-auth");
  }
  return pool;
}

/** Mesma URL e mesmo SSL do banco do sistema, para o backup completo abrir a própria conexão (a do pool não serve para uma leitura longa). */
export function opcoesConexaoBancoContabil(): { connectionString: string; ssl?: { rejectUnauthorized: boolean } } {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL não configurada no Contábil.");
  return { connectionString: url, ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: false } : undefined };
}

export function contabilAuthBancoConfigurado(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export async function verificarCnpjAutorizadoContabil(cnpj: string): Promise<boolean> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  if (!cnpjContabilValido(normalizado)) return false;
  await prepararAuthContabil();
  const result = await obterBanco().query("SELECT 1 FROM contabil_auth_company_access WHERE cnpj=$1 LIMIT 1", [normalizado]);
  return Boolean(result.rowCount);
}

export async function prepararAuthContabil(): Promise<void> {
  if (!contabilAuthBancoConfigurado()) throw new Error("DATABASE_URL não configurada no Contábil.");
  schemaPromise ??= obterBanco().query(`
    CREATE TABLE IF NOT EXISTS contabil_auth_users (
      id uuid PRIMARY KEY,
      login text NOT NULL UNIQUE,
      password_salt text NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      disabled boolean NOT NULL DEFAULT false,
      global_admin boolean NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS contabil_auth_company_access (
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id) ON DELETE CASCADE,
      cnpj text NOT NULL,
      role text NOT NULL DEFAULT 'operator' CHECK (role IN ('admin','operator','viewer')),
      PRIMARY KEY (user_id, cnpj)
    );
    CREATE TABLE IF NOT EXISTS contabil_empresas_compartilhadas (
      cnpj text PRIMARY KEY,
      dados jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS contabil_auth_sessions (
      token_hash char(64) PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS contabil_auth_sessions_expiry_idx ON contabil_auth_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS contabil_auth_invites (
      token_hash char(64) PRIMARY KEY, login text NOT NULL, cnpjs text[] NOT NULL,
      role text NOT NULL CHECK (role IN ('admin','operator','viewer')),
      created_by uuid NOT NULL REFERENCES contabil_auth_users(id), expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS contabil_company_workspaces (
      cnpj text PRIMARY KEY CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
      payload jsonb NOT NULL,
      version bigint NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS contabil_accounting_approval_audit (
      cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
      referencia text NOT NULL,
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id),
      login text NOT NULL,
      valor numeric(14,2) NOT NULL CHECK (valor > 0),
      conta_debito text NOT NULL,
      conta_credito text NOT NULL,
      aprovado_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cnpj, referencia)
    );
    CREATE TABLE IF NOT EXISTS contabil_manual_journal_audit (
      cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
      lancamento_id text NOT NULL,
      evento text NOT NULL CHECK (evento IN ('lancamento_manual', 'estorno_manual')),
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id),
      login text NOT NULL,
      lancamento jsonb NOT NULL,
      registrado_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cnpj, lancamento_id)
    );
    CREATE TABLE IF NOT EXISTS contabil_manual_journal_events (
      evento_id bigserial PRIMARY KEY,
      cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
      lancamento_id text NOT NULL,
      evento text NOT NULL CHECK (evento IN ('lancamento_manual_pendente','lancamento_manual_aprovado','lancamento_manual_rejeitado','estorno_manual_pendente','estorno_manual_aprovado','estorno_manual_rejeitado','lancamento_manual','estorno_manual')),
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id),
      login text NOT NULL,
      lancamento jsonb NOT NULL,
      motivo text,
      registrado_em timestamptz NOT NULL DEFAULT now(),
      chave_legada text UNIQUE
    );
    CREATE TABLE IF NOT EXISTS contabil_opening_balance_audit (
      cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
      conta_codigo text NOT NULL,
      evento text NOT NULL CHECK (evento IN ('saldo_inicial_cadastrado', 'saldo_inicial_alterado')),
      saldo_anterior numeric(16,2),
      saldo_novo numeric(16,2) NOT NULL,
      competencia text CHECK (competencia IS NULL OR competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id),
      login text NOT NULL,
      registrado_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (cnpj, conta_codigo, registrado_em)
    );
    CREATE TABLE IF NOT EXISTS contabil_period_closures (
      cnpj text NOT NULL CHECK (cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
      competencia text NOT NULL CHECK (competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      user_id uuid NOT NULL REFERENCES contabil_auth_users(id),
      login text NOT NULL,
      fechado_em timestamptz NOT NULL DEFAULT now(),
      quantidade_lancamentos integer NOT NULL CHECK (quantidade_lancamentos >= 0),
      total_debitos numeric(16,2) NOT NULL CHECK (total_debitos >= 0),
      PRIMARY KEY (cnpj, competencia)
    );
  `).then(async () => {
    await obterBanco().query("ALTER TABLE contabil_auth_users ADD COLUMN IF NOT EXISTS global_admin boolean NOT NULL DEFAULT false");
    await obterBanco().query(`
      ALTER TABLE contabil_auth_users ADD COLUMN IF NOT EXISTS office_owner uuid REFERENCES contabil_auth_users(id) ON DELETE SET NULL;
      ALTER TABLE contabil_auth_invites ADD COLUMN IF NOT EXISTS office_owner uuid;
      ALTER TABLE contabil_auth_users ADD COLUMN IF NOT EXISTS tenant_id uuid;
      ALTER TABLE contabil_auth_users ADD COLUMN IF NOT EXISTS max_usuarios integer CHECK (max_usuarios IS NULL OR max_usuarios BETWEEN 1 AND 1000);
      ALTER TABLE contabil_auth_invites ADD COLUMN IF NOT EXISTS novo_escritorio boolean NOT NULL DEFAULT false;
      ALTER TABLE contabil_auth_users ADD COLUMN IF NOT EXISTS nome_tratamento text;
      ALTER TABLE contabil_auth_users ADD COLUMN IF NOT EXISTS ultima_saudacao date;
      UPDATE contabil_auth_users SET tenant_id=id WHERE tenant_id IS NULL AND global_admin=true;
      UPDATE contabil_auth_users SET tenant_id=office_owner WHERE tenant_id IS NULL AND office_owner IS NOT NULL;
    `);
    await obterBanco().query("ALTER TABLE contabil_company_workspaces ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1");
    await obterBanco().query("ALTER TABLE contabil_opening_balance_audit ADD COLUMN IF NOT EXISTS competencia text");
    await obterBanco().query(`
      INSERT INTO contabil_manual_journal_events(cnpj,lancamento_id,evento,user_id,login,lancamento,registrado_em,chave_legada)
      SELECT cnpj,lancamento_id,evento,user_id,login,lancamento,registrado_em,
        concat(cnpj,':',lancamento_id,':',evento,':',registrado_em::text)
      FROM contabil_manual_journal_audit
      ON CONFLICT (chave_legada) DO NOTHING
    `);
    await obterBanco().query("DELETE FROM contabil_auth_sessions WHERE expires_at <= now()");
  }).then(() => prepararSeguranca(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL)).catch((error) => {
    schemaPromise = null;
    throw error;
  });
  await schemaPromise;
}

export function normalizarCnpjAcesso(valor: unknown): string {
  return String(valor || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function cnpjContabilValido(valor: unknown): boolean {
  const cnpj = normalizarCnpjAcesso(valor);
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj)) return false;
  const calcularDv = (base: string) => {
    let soma = 0;
    let peso = 2;
    for (let indice = base.length - 1; indice >= 0; indice -= 1) {
      soma += (base.charCodeAt(indice) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const primeiro = calcularDv(cnpj.slice(0, 12));
  const segundo = calcularDv(`${cnpj.slice(0, 12)}${primeiro}`);
  return cnpj.slice(12) === `${primeiro}${segundo}`;
}

function senhaHash(senha: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => crypto.scrypt(senha, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}

function cookieDaRequisicao(req: Request): string {
  const item = (req.header("cookie") || "").split(";").map((parte) => parte.trim()).find((parte) => parte.startsWith(`${COOKIE}=`));
  if (!item) return "";
  try { return decodeURIComponent(item.slice(COOKIE.length + 1)); } catch { return ""; }
}

function gravarCookie(res: Response, token: string, segundos: number = SESSION_SECONDS): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${segundos}; HttpOnly; SameSite=Strict${secure}`);
}

function apagarCookie(res: Response): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}`);
}

export async function obterSessaoContabil(req: Request): Promise<SessaoContabil | null> {
  const token = cookieDaRequisicao(req);
  if (!token || token.length > 128 || !contabilAuthBancoConfigurado()) return null;
  await prepararAuthContabil();
  if (Date.now() - ultimaLimpezaSessao > 60_000) {
    ultimaLimpezaSessao = Date.now();
    await obterBanco().query(`
      DELETE FROM contabil_auth_sessions
      WHERE token_hash IN (
        SELECT token_hash FROM contabil_auth_sessions WHERE expires_at <= now() LIMIT 100
      )
    `);
  }
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const user = await obterBanco().query(`
    SELECT u.id, u.login, u.global_admin, u.office_owner, u.tenant_id FROM contabil_auth_sessions s
    JOIN contabil_auth_users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND u.disabled = false
  `, [tokenHash]);
  if (!user.rowCount) return null;
  return montarSessaoContabil(user.rows[0]);
}

/** Todos os usuários "dono do sistema" ativos (mesma regra da sessão): quem recebe os chamados para o supervisor. */
export async function donosDoSistemaContabil(): Promise<Array<{ id: string; login: string }>> {
  await prepararAuthContabil();
  const admins = await obterBanco().query("SELECT id, login FROM contabil_auth_users WHERE global_admin=true AND disabled=false ORDER BY created_at, id");
  const donos: Array<{ id: string; login: string }> = [];
  for (const r of admins.rows) if (await ehDonoDoSistemaContabil(String(r.id), String(r.login).toLowerCase())) donos.push({ id: String(r.id), login: String(r.login) });
  return donos;
}

/** Id do usuário pelo login (para avisar no aparelho quem recebeu a resposta do supervisor). */
export async function idDoLoginContabil(login: string): Promise<string | null> {
  await prepararAuthContabil();
  const r = await obterBanco().query("SELECT id FROM contabil_auth_users WHERE lower(login)=lower($1) AND disabled=false LIMIT 1", [String(login || "")]);
  return r.rows[0] ? String(r.rows[0].id) : null;
}

async function ehDonoDoSistemaContabil(userId: string, login: string): Promise<boolean> {
  const lista = (process.env.MURADE_DONO_SISTEMA || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (lista.length) return lista.includes(login);
  const primeiro = await obterBanco().query("SELECT id FROM contabil_auth_users WHERE global_admin=true ORDER BY created_at, id LIMIT 1");
  return String(primeiro.rows[0]?.id) === String(userId);
}

/** Migração dos três sistemas (DP → Contábil, servidor a servidor): a sessão do DONO do escritório no Contábil, pelo mesmo critério
 *  de importarCnpjsCompartilhados — administrador com o MESMO login do dono do escritório ou, para o dono do sistema, o dono daqui.
 *  Sem esse escritório no Contábil devolve null (nunca usa outro escritório no lugar). */
export async function sessaoDoEscritorioParaIntegracaoContabil(escritorio: string, donoSistema: boolean): Promise<SessaoContabil | null> {
  if (!bancoContabilConfigurado()) return null;
  await prepararAuthContabil();
  const sql = "SELECT id, login, global_admin, office_owner, tenant_id FROM contabil_auth_users WHERE global_admin=true AND disabled=false AND (tenant_id IS NULL OR tenant_id=id)";
  if (donoSistema) {
    const admins = await obterBanco().query(`${sql} ORDER BY created_at, id`);
    for (const u of admins.rows) if (await ehDonoDoSistemaContabil(String(u.id), String(u.login))) return montarSessaoContabil(u);
    return null;
  }
  const login = String(escritorio || "").trim().toLowerCase();
  if (!loginValidoContabil(login)) return null;
  let r = await obterBanco().query(`${sql} AND lower(login)=$1 LIMIT 1`, [login]);
  // Login de alguém da equipe: usa o escritório do dono (a migração grava sempre no escritório, nunca no nome do membro).
  if (!r.rows[0]) { const dono = await loginDoDonoDoEscritorioContabil(login); if (dono) r = await obterBanco().query(`${sql} AND lower(login)=$1 LIMIT 1`, [dono]); }
  return r.rows[0] ? montarSessaoContabil(r.rows[0]) : null;
}

/** Login de outro sistema Murade que é de alguém da EQUIPE: devolve o login do dono do escritório (a empresa é sempre do escritório). */
export async function loginDoDonoDoEscritorioContabil(login: string): Promise<string | null> {
  const r = await obterBanco().query(`SELECT o.login FROM contabil_auth_users m JOIN contabil_auth_users o ON o.id=m.office_owner
    WHERE lower(m.login)=$1 AND m.disabled=false AND m.global_admin=false AND o.disabled=false AND o.global_admin=true LIMIT 1`, [String(login || "").trim().toLowerCase()]);
  return r.rows[0]?.login ? String(r.rows[0].login).toLowerCase() : null;
}

/** Acesso efetivo: empresas próprias + (se for equipe do escritório) todas as empresas do dono do escritório. */
async function montarSessaoContabil(user: { id: string; login: string; global_admin: boolean; office_owner?: string | null; tenant_id?: string | null }): Promise<SessaoContabil> {
  const access = await obterBanco().query("SELECT cnpj,role FROM contabil_auth_company_access WHERE user_id = $1 ORDER BY cnpj", [user.id]);
  const porCnpj = new Map<string, 'admin' | 'operator' | 'viewer'>();
  let escritorioDe: string | undefined;
  if (user.office_owner && user.global_admin !== true) {
    const dono = await obterBanco().query("SELECT 1 FROM contabil_auth_users WHERE id=$1 AND disabled=false AND global_admin=true", [user.office_owner]);
    if (dono.rowCount) {
      escritorioDe = String(user.office_owner);
      const empresas = await obterBanco().query("SELECT cnpj FROM contabil_auth_company_access WHERE user_id=$1", [user.office_owner]);
      for (const row of empresas.rows) porCnpj.set(String(row.cnpj).trim(), "operator");
    }
  }
  for (const row of access.rows) porCnpj.set(String(row.cnpj).trim(), row.role as 'admin' | 'operator' | 'viewer');
  const memberships = [...porCnpj.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([cnpj, role]) => ({ cnpj, role }));
  return {
    userId: user.id,
    login: user.login,
    cnpjs: memberships.map((item) => item.cnpj),
    memberships,
    administrador: user.global_admin === true,
    escritorioDe,
    tenantId: String(user.tenant_id || escritorioDe || user.id),
    donoSistema: user.global_admin === true && await ehDonoDoSistemaContabil(user.id, user.login),
  };
}

// ---- Teste grátis (src/server/testeGratisLocal.ts): o server.ts liga as travas. Sem elas, nada muda.
type TravasTesteContabil = { limiteEmpresas: (escritorioId: string, cnpj: string) => Promise<string | null>; encerrado: (escritorioId: string, metodo: string, caminho: string) => Promise<string | null> };
let travasTesteContabil: TravasTesteContabil | null = null;
export function definirTravasTesteContabil(t: TravasTesteContabil | null): void { travasTesteContabil = t; }

/** Teste grátis: troca o link de entrada de uso único pela sessão (mesmo cookie e mesma duração do login com senha). */
export async function criarSessaoPorIdContabil(req: Request, res: Response, userId: string): Promise<boolean> {
  await prepararAuthContabil();
  const u = await obterBanco().query("SELECT id FROM contabil_auth_users WHERE id::text=$1 AND disabled=false", [userId]);
  if (!u.rowCount) return false;
  const token = crypto.randomBytes(32).toString("base64url"); const duracao = duracaoSessaoContabil(req);
  await obterBanco().query("INSERT INTO contabil_auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now() + ($3 * interval '1 second'))", [crypto.createHash("sha256").update(token).digest("hex"), u.rows[0].id, duracao]);
  gravarCookie(res, token, duracao);
  return true;
}

export async function exigirSessaoContabil(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const sessao = await obterSessaoContabil(req);
    if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre para acessar os dados contábeis." }); return; }
    (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil = sessao;
    // Teste grátis encerrado: vê e baixa tudo, mas não cria, calcula nem transmite (nada é apagado).
    if (travasTesteContabil && !["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) {
      const motivo = await travasTesteContabil.encerrado(String(sessao.tenantId || sessao.escritorioDe || sessao.userId), req.method, `${req.baseUrl}${req.path}`).catch(() => null);
      if (motivo) { res.status(403).json({ sucesso: false, testeEncerrado: true, motivo }); return; }
    }
    // Dono do sistema sem o código de segurança ligado: só liga o código (ou sai); o resto do sistema espera.
    if (sessao.donoSistema === true && obrigatorio2faDono() && !ROTAS_LIVRES_SEM_CODIGO.test(`${req.method} ${req.baseUrl}${req.path}`) && !(await tem2faAtivo(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, sessao.userId))) {
      res.status(403).json({ sucesso: false, precisaAtivar2fa: true, motivo: "Antes de continuar, ligue o código de segurança da sua conta (obrigatório para o dono do sistema)." }); return;
    }
    next();
  } catch (error) {
    console.error("Falha ao validar sessão do Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Autenticação indisponível: confira o PostgreSQL do Contábil." });
  }
}

export function sessaoDaRequisicaoContabil(req: Request): SessaoContabil | undefined {
  return (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
}

export async function statusAuthContabil(_req: Request, res: Response): Promise<void> {
  try {
    await prepararAuthContabil();
    const result = await obterBanco().query("SELECT count(*)::int AS total FROM contabil_auth_users");
    const primeiroAcesso = Number(result.rows[0]?.total) === 0 && Buffer.byteLength(process.env.CONTABIL_AUTH_BOOTSTRAP_TOKEN?.trim() || '', 'utf8') >= 32;
    res.setHeader("Cache-Control", "no-store");
    res.json({ disponivel: true, primeiroAcesso, configuracaoNecessaria: Number(result.rows[0]?.total) === 0 && !primeiroAcesso });
  } catch (error) {
    console.error("Falha ao consultar autenticação do Contábil:", error);
    res.status(503).json({ disponivel: false, motivo: "Não foi possível acessar o banco persistente do Contábil." });
  }
}

export async function bootstrapAuthContabil(req: Request, res: Response): Promise<void> {
  const esperado = process.env.CONTABIL_AUTH_BOOTSTRAP_TOKEN || "";
  const recebido = typeof req.body?.token === "string" ? req.body.token : "";
  const a = Buffer.from(esperado); const b = Buffer.from(recebido);
  if (a.length < 32 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.status(403).json({ sucesso: false, motivo: "Código temporário inválido. Configure um token aleatório com pelo menos 32 caracteres." }); return; }
  const login = String(req.body?.login || "").trim().toLowerCase();
  const senha = String(req.body?.senha || "");
  const cnpjs = Array.isArray(req.body?.cnpjs) ? [...new Set(req.body.cnpjs.map(normalizarCnpjAcesso))] : [];
  if (login.length < 3 || login.length > 80 || !/^[a-z0-9._@+-]+$/.test(login)) { res.status(400).json({ sucesso: false, motivo: "Informe um usuário válido." }); return; }
  if (senha.length < 12 || senha.length > 256) { res.status(400).json({ sucesso: false, motivo: "A senha precisa ter entre 12 e 256 caracteres." }); return; }
  if (!cnpjs.length || cnpjs.length > 500 || cnpjs.some((cnpj) => !cnpjContabilValido(cnpj))) { res.status(400).json({ sucesso: false, motivo: "Informe ao menos um CNPJ com formato e dígitos verificadores válidos." }); return; }
  try {
    await prepararAuthContabil();
    const client = await obterBanco().connect();
    try {
      await client.query("BEGIN");
      await client.query("LOCK TABLE contabil_auth_users IN EXCLUSIVE MODE");
      const total = await client.query("SELECT count(*)::int AS total FROM contabil_auth_users");
      if (Number(total.rows[0]?.total) !== 0) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "O primeiro acesso já foi configurado." }); return; }
      const id = crypto.randomUUID();
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = (await senhaHash(senha, salt)).toString("hex");
      await client.query("INSERT INTO contabil_auth_users(id,login,password_salt,password_hash,global_admin) VALUES($1,$2,$3,$4,true)", [id, login, salt, hash]);
      for (const cnpj of cnpjs) await client.query("INSERT INTO contabil_auth_company_access(user_id,cnpj,role) VALUES($1,$2,'admin')", [id, cnpj]);
      await client.query("COMMIT");
      res.status(201).json({ sucesso: true, usuario: login, empresasAutorizadas: cnpjs.length, aviso: "Acesso criado. Remova CONTABIL_AUTH_BOOTSTRAP_TOKEN das variáveis do Render após entrar." });
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  } catch (error) {
    console.error("Falha ao criar primeiro acesso do Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível concluir o primeiro acesso." });
  }
}

/** Quanto a pessoa precisa saber sobre segurança da própria conta (a tela usa para mostrar o botão e a exigência do dono). */
async function infoSegurancaContabil(sessao: Pick<SessaoContabil, "userId" | "donoSistema">): Promise<{ doisFatores: boolean; doisFatoresDisponivel: boolean; precisaAtivar2fa: boolean }> {
  const disponivel = Boolean(chaveMestra2fa());
  const ativo = await tem2faAtivo(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, String(sessao.userId));
  return { doisFatores: ativo, doisFatoresDisponivel: disponivel, precisaAtivar2fa: sessao.donoSistema === true && obrigatorio2faDono() && !ativo };
}

export async function loginAuthContabil(req: Request, res: Response): Promise<void> {
  const ip = req.ip || "unknown";
  const login = String(req.body?.login || "").trim().toLowerCase();
  const senha = String(req.body?.senha || "");
  try {
    await prepararAuthContabil();
    if (await estaBloqueado(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, login)) { res.status(429).json({ sucesso: false, motivo: "Muitas tentativas. Aguarde 15 minutos." }); return; }
    const result = await obterBanco().query("SELECT id,login,password_salt,password_hash,global_admin,office_owner,tenant_id FROM contabil_auth_users WHERE login=$1 AND disabled=false", [login]);
    const row = result.rows[0];
    const salt = row?.password_salt || "murade-contabil-dummy-salt";
    const calculated = await senhaHash(senha.slice(0, 256), salt);
    const expected = Buffer.from(row?.password_hash || "0".repeat(128), "hex");
    const valid = Boolean(row) && calculated.length === expected.length && crypto.timingSafeEqual(calculated, expected);
    if (!valid) {
      await registrarFalha(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, login);
      res.status(401).json({ sucesso: false, motivo: "Usuário ou senha incorretos." }); return;
    }
    // Segundo fator: só depois de a senha estar certa (assim ninguém descobre quem usa código só tentando usuários).
    let cookieDoAparelho: string | null = null;
    if ((await ler2fa(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, String(row.id)))?.ativo === true) {
      const chave = chaveMestra2fa();
      if (!chave) { res.status(503).json({ sucesso: false, motivo: "O código de segurança está indisponível agora. Fale com o administrador do sistema." }); return; }
      const conhecido = await aparelhoConfiavel(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, String(row.id), lerCookie(req.header("cookie"), NOME_COOKIE_APARELHO));
      if (!conhecido) {
        const codigo = String(req.body?.codigo || "").trim();
        if (!codigo) { res.status(401).json({ sucesso: false, precisaCodigo: true, motivo: "Digite o código de segurança do aplicativo no seu celular." }); return; }
        const conferido = await verificarSegundoFator(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, chave, String(row.id), codigo);
        if (!conferido.ok) {
          const bloqueou = await registrarFalha(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, login, "codigo_falhou");
          res.status(bloqueou ? 429 : 401).json({ sucesso: false, precisaCodigo: !bloqueou, motivo: bloqueou ? "Muitas tentativas. Aguarde 15 minutos." : "Código incorreto ou já usado. Espere o número mudar no aplicativo e digite o novo." }); return;
        }
        if (conferido.via === "emergencia") await registrarEvento(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, "codigo_emergencia_usado", login, ip);
        if (req.body?.confiarAparelho !== false) cookieDoAparelho = cookieAparelho(await criarAparelhoConfiavel(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, String(row.id)), process.env.NODE_ENV === "production");
      }
    }
    await limparFalhasDoAparelho(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip);
    const token = crypto.randomBytes(32).toString("base64url");
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    const duracao = duracaoSessaoContabil(req);
    await obterBanco().query("INSERT INTO contabil_auth_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now() + ($3 * interval '1 second'))", [hash, row.id, duracao]);
    gravarCookie(res, token, duracao);
    if (cookieDoAparelho) res.append("Set-Cookie", cookieDoAparelho);
    res.setHeader("Cache-Control", "no-store");
    const completa = await montarSessaoContabil(row);
    res.json({ sucesso: true, usuario: row.login, cnpjs: completa.cnpjs, memberships: completa.memberships, administrador: row.global_admin === true, escritorio: Boolean(completa.escritorioDe), donoSistema: completa.donoSistema === true, ...(await infoSegurancaContabil(completa)) });
  } catch (error) {
    console.error("Falha no login do Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Autenticação indisponível: confira o PostgreSQL do Contábil." });
  }
}

export async function sessaoAtualContabil(req: Request, res: Response): Promise<void> {
  try {
    const sessao = await obterSessaoContabil(req);
    res.setHeader("Cache-Control", "no-store");
    if (!sessao) { res.json({ autenticado: false }); return; }
    res.json({ autenticado: true, usuario: sessao.login, cnpjs: sessao.cnpjs, memberships: sessao.memberships, administrador: sessao.administrador, escritorio: Boolean(sessao.escritorioDe), donoSistema: sessao.donoSistema === true, ...(await infoSegurancaContabil(sessao)) });
  } catch (error) {
    console.error("Falha ao consultar sessão do Contábil:", error);
    res.status(503).json({ autenticado: false, motivo: "Autenticação indisponível." });
  }
}

export async function adicionarEmpresaAcessoContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.body?.cnpj);
  if (!sessao || (!sessao.administrador && !sessao.escritorioDe)) { res.status(403).json({ sucesso: false, motivo: "Somente o administrador ou a equipe do escritório pode cadastrar uma nova empresa." }); return; }
  if (!cnpjContabilValido(cnpj)) { res.status(400).json({ sucesso: false, motivo: "Informe um CNPJ com formato e dígitos verificadores válidos." }); return; }
  try {
    const outro = await obterBanco().query("SELECT 1 FROM contabil_auth_company_access a JOIN contabil_auth_users u ON u.id=a.user_id WHERE a.cnpj=$1 AND u.tenant_id IS NOT NULL AND u.tenant_id<>$2 LIMIT 1", [cnpj, sessao.tenantId]);
    if (outro.rowCount) { res.status(409).json({ sucesso: false, motivo: "Este CNPJ já está cadastrado em outro escritório. Cada empresa pertence a um único escritório." }); return; }
    if (travasTesteContabil) { const motivo = await travasTesteContabil.limiteEmpresas(String(sessao.escritorioDe || sessao.userId), cnpj); if (motivo) { res.status(409).json({ sucesso: false, testeGratis: true, motivo }); return; } }
    await obterBanco().query("INSERT INTO contabil_auth_company_access(user_id,cnpj,role) VALUES($1,$2,'admin') ON CONFLICT(user_id,cnpj) DO UPDATE SET role='admin'", [sessao.escritorioDe || sessao.userId, cnpj]);
    // A pessoa cadastrou a empresa AQUI = o escritório faz o Contábil dela (se estava "ainda não ativada", passa a ativa).
    await ativarEmpresa(consultaAtendimento, 'contabil', cnpj, { motivo: 'Cadastrada na tela de Empresa do Contábil.', por: sessao.login }).catch(() => undefined);
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({ sucesso: true, cnpj, mensagem: "Empresa cadastrada no escritório. Toda a equipe passa a enxergá-la." });
  } catch (error) {
    console.error("Falha ao autorizar CNPJ no Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível atualizar o acesso à empresa." });
  }
}

function usuarioPodeAdministrarCnpj(sessao: SessaoContabil, cnpj: string): boolean {
  return sessao.memberships.some((item) => item.cnpj === cnpj && item.role === 'admin');
}

export async function criarConviteUsuarioContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const login = String(req.body?.login || '').trim().toLowerCase();
  const role = req.body?.role === 'admin' || req.body?.role === 'viewer' ? req.body.role : 'operator';
  const cnpjs: string[] = Array.isArray(req.body?.cnpjs) ? [...new Set<string>(req.body.cnpjs.map((value: unknown) => normalizarCnpjAcesso(value)))] : [normalizarCnpjAcesso(req.body?.cnpj)];
  if (!sessao || login.length < 3 || login.length > 80 || !/^[a-z0-9._@+-]+$/.test(login)) { res.status(400).json({ sucesso: false, motivo: 'Informe um usuário válido.' }); return; }
  if (!cnpjs.length || cnpjs.length > 100 || cnpjs.some((cnpj) => !cnpjContabilValido(cnpj) || !usuarioPodeAdministrarCnpj(sessao, cnpj))) {
    res.status(403).json({ sucesso: false, motivo: 'Você precisa ser administrador de cada empresa escolhida.' }); return;
  }
  try {
    await liberarLoginSoltoContabil(login, sessao.tenantId ? String(sessao.tenantId) : null);
    const existe = await obterBanco().query('SELECT 1 FROM contabil_auth_users WHERE login=$1', [login]);
    if (existe.rowCount) { res.status(409).json({ sucesso: false, motivo: 'Este usuário já existe. Não alteramos a senha existente; peça que ele entre e vincule a empresa com um administrador.' }); return; }
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    await obterBanco().query("INSERT INTO contabil_auth_invites(token_hash,login,cnpjs,role,created_by,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '30 days')", [tokenHash, login, cnpjs, role, sessao.userId]);
    res.setHeader('Cache-Control', 'no-store');
    const base = process.env.PUBLIC_APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    const conviteUrl = new URL('/', base);
    conviteUrl.hash = new URLSearchParams({ convite: token, login }).toString();
    res.status(201).json({ sucesso: true, convite: token, conviteUrl: conviteUrl.toString(), login, cnpjs, expiraEmHoras: 720, mensagem: 'Convite de uso único. Envie o link em particular; a pessoa escolherá sua própria senha.' });
  } catch (error) { console.error('Falha ao criar convite no Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível criar o convite.' }); }
}

export async function vincularUsuarioExistenteContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.body?.cnpj); const login = String(req.body?.login || '').trim().toLowerCase();
  const role = req.body?.role === 'admin' || req.body?.role === 'viewer' ? req.body.role : 'operator';
  if (!sessao || !cnpjContabilValido(cnpj) || login.length < 3 || login.length > 80 || !/^[a-z0-9._@+-]+$/.test(login) || !usuarioPodeAdministrarCnpj(sessao, cnpj)) {
    res.status(403).json({ sucesso: false, motivo: 'Você precisa administrar esta empresa e informar usuário e CNPJ válidos.' }); return;
  }
  try {
    const user = await obterBanco().query('SELECT id FROM contabil_auth_users WHERE login=$1 AND disabled=false', [login]);
    if (!user.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Usuário não encontrado. Envie um convite para ele criar a conta e a própria senha.' }); return; }
    await obterBanco().query('INSERT INTO contabil_auth_company_access(user_id,cnpj,role) VALUES($1,$2,$3) ON CONFLICT(user_id,cnpj) DO UPDATE SET role=EXCLUDED.role', [user.rows[0].id, cnpj, role]);
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, login, cnpj, role, senhaAlterada: false });
  } catch (error) { console.error('Falha ao vincular usuário existente no Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível atualizar o acesso do usuário.' }); }
}

export async function resgatarConviteUsuarioContabil(req: Request, res: Response): Promise<void> {
  const token = String(req.body?.convite || ''); const login = String(req.body?.login || '').trim().toLowerCase(); const senha = String(req.body?.senha || '');
  if (!token || token.length > 128 || login.length < 3 || login.length > 80 || !/^[a-z0-9._@+-]+$/.test(login) || senha.length < 12 || senha.length > 256) { res.status(400).json({ sucesso: false, motivo: 'Confira o convite, o usuário e a senha (mínimo 12 caracteres).' }); return; }
  let client: PoolClient | undefined;
  try {
    await prepararAuthContabil(); client = await obterBanco().connect(); await client.query('BEGIN');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const convite = await client.query('SELECT login,cnpjs,role,office_owner,novo_escritorio,created_by FROM contabil_auth_invites WHERE token_hash=$1 AND expires_at>now() FOR UPDATE', [tokenHash]);
    if (!convite.rowCount || convite.rows[0].login !== login) { await client.query('ROLLBACK'); res.status(400).json({ sucesso: false, motivo: 'Convite inválido, expirado ou destinado a outro usuário.' }); return; }
    const existente = await client.query('SELECT 1 FROM contabil_auth_users WHERE login=$1', [login]);
    if (existente.rowCount) { await client.query('ROLLBACK'); res.status(409).json({ sucesso: false, motivo: 'Este usuário já está cadastrado.' }); return; }
    const id = crypto.randomUUID(); const salt = crypto.randomBytes(16).toString('hex'); const hash = (await senhaHash(senha, salt)).toString('hex');
    const cv = convite.rows[0]; let tenantId: string = id; const donoDoEscritorio = cv.novo_escritorio === true;
    if (!donoDoEscritorio) {
      if (cv.office_owner) tenantId = String(cv.office_owner);
      else { const criador = await client.query('SELECT tenant_id FROM contabil_auth_users WHERE id=$1', [cv.created_by]); tenantId = String(criador.rows[0]?.tenant_id || cv.created_by); }
    }
    await client.query('INSERT INTO contabil_auth_users(id,login,password_salt,password_hash,office_owner,global_admin,tenant_id,max_usuarios) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [id, login, salt, hash, cv.office_owner || null, donoDoEscritorio, tenantId, donoDoEscritorio ? 3 : null]);
    for (const cnpj of convite.rows[0].cnpjs as string[]) await client.query('INSERT INTO contabil_auth_company_access(user_id,cnpj,role) VALUES($1,$2,$3)', [id, cnpj, convite.rows[0].role]);
    await client.query('DELETE FROM contabil_auth_invites WHERE token_hash=$1', [tokenHash]); await client.query('COMMIT');
    res.status(201).json({ sucesso: true, usuario: login, cnpjs: convite.rows[0].cnpjs });
  } catch (error) { await client?.query('ROLLBACK').catch(() => undefined); console.error('Falha ao ativar convite no Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível ativar esta conta.' }); }
  finally { client?.release(); }
}

export async function listarUsuariosEmpresaContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const cnpj = normalizarCnpjAcesso(req.query.cnpj);
  if (!sessao || !cnpjContabilValido(cnpj) || !usuarioPodeAdministrarCnpj(sessao, cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Somente um administrador desta empresa pode consultar os acessos.' }); return; }
  try {
    const result = await obterBanco().query('SELECT u.login,a.role FROM contabil_auth_company_access a JOIN contabil_auth_users u ON u.id=a.user_id WHERE a.cnpj=$1 AND u.disabled=false ORDER BY u.login', [cnpj]);
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, cnpj, usuarios: result.rows });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível consultar os usuários.' }); }
}

export async function revogarUsuarioEmpresaContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const cnpj = normalizarCnpjAcesso(req.query.cnpj); const login = String(req.params.login || '').trim().toLowerCase();
  if (!sessao || !cnpjContabilValido(cnpj) || !usuarioPodeAdministrarCnpj(sessao, cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Somente um administrador desta empresa pode revogar acessos.' }); return; }
  try {
    const result = await obterBanco().query("DELETE FROM contabil_auth_company_access a USING contabil_auth_users u WHERE a.user_id=u.id AND u.login=$1 AND a.cnpj=$2 AND u.global_admin=false RETURNING a.user_id", [login, cnpj]);
    if (!result.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Usuário ou acesso não encontrado; a conta administradora principal não pode ser removida daqui.' }); return; }
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, cnpj, usuario: login, dadosPreservados: true });
  } catch (error) { console.error('Falha ao revogar acesso no Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível revogar o acesso.' }); }
}

/** Banco do Contábil no formato que a exclusão completa usa (uma transação por empresa). */
export function bancoTransacionalContabil(): BancoTransacional {
  return {
    consultar: (sql, params) => obterBanco().query(sql, params as any[]),
    async transacao(fn) {
      const client = await obterBanco().connect();
      try {
        await client.query("BEGIN");
        const r = await fn((sql, params) => client.query(sql, params as any[]));
        await client.query("COMMIT");
        return r;
      } catch (e) { await client.query("ROLLBACK").catch(() => undefined); throw e; }
      finally { client.release(); }
    },
  };
}

/** DELETE /api/auth/companies/:cnpj — apaga UMA empresa de ponta a ponta (todos os usuários, cadastro compartilhado, workspace e atividade) e avisa o hub do Fiscal. */
export async function removerEmpresaAcessoContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  res.setHeader("Cache-Control", "no-store");
  if (!cnpjContabilValido(cnpj)) { res.status(400).json({ sucesso: false, motivo: "CNPJ inválido." }); return; }
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  if (!sessao.administrador && !sessao.donoSistema && !usuarioPodeAdministrarCnpj(sessao, cnpj)) { res.status(403).json({ sucesso: false, motivo: "Somente o administrador desta empresa pode excluí-la." }); return; }
  try {
    await prepararAuthContabil();
    if (!sessao.donoSistema) {
      const meu = sessao.tenantId || sessao.escritorioDe || sessao.userId;
      const outro = await obterBanco().query("SELECT 1 FROM contabil_auth_company_access a JOIN contabil_auth_users u ON u.id=a.user_id WHERE a.cnpj=$1 AND COALESCE(u.tenant_id,u.id)::text<>$2 LIMIT 1", [cnpj, meu]);
      if (outro.rowCount) { res.status(409).json({ sucesso: false, motivo: "Esta empresa também está liberada para outro escritório. Peça ao dono do sistema para excluí-la." }); return; }
    }
    const local = await removerEmpresaCompleta(bancoTransacionalContabil(), cnpj, { por: sessao.login, origem: "contabil" });
    const hub = await avisarHubFiscal(cnpj, sessao.login);
    res.json({ sucesso: true, cnpj, dadosPreservados: true, apagados: local.apagados, preservados: local.preservados, cascata: hub });
  } catch (error) {
    console.error("Falha ao excluir a empresa no Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível excluir a empresa agora. Nada foi apagado pela metade: tente de novo." });
  }
}

function loginValidoContabil(login: string): boolean { return login.length >= 3 && login.length <= 80 && /^[a-z0-9._@+-]+$/.test(login); }
function hashTokenContabil(token: string): string { return crypto.createHash('sha256').update(token).digest('hex'); }

// ---- Equipe do escritório: vê todas as empresas do escritório (inclusive as futuras) ----
export async function listarEquipeContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  if (!sessao?.administrador) { res.status(403).json({ sucesso: false, motivo: 'Somente o administrador do escritório consulta a equipe.' }); return; }
  try {
    const r = await obterBanco().query('SELECT login FROM contabil_auth_users WHERE office_owner=$1 AND disabled=false ORDER BY login', [sessao.userId]);
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, equipe: r.rows.map((row) => row.login) });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível listar a equipe.' }); }
}

// Limite de usuários contratado pelo escritório (dono + equipe). Sem limite definido, não bloqueia.
async function limiteEquipeAtingidoContabil(donoId: string): Promise<string | null> {
  const r = await obterBanco().query(`SELECT o.max_usuarios,
    (SELECT count(*)::int FROM contabil_auth_users t WHERE t.tenant_id=o.id AND t.id<>o.id AND t.disabled=false)
    + (SELECT count(*)::int FROM contabil_auth_invites i WHERE i.office_owner=o.id AND i.expires_at>now()) AS equipe
    FROM contabil_auth_users o WHERE o.id=$1`, [donoId]);
  const linha = r.rows[0]; if (!linha || linha.max_usuarios == null) return null;
  const usados = 1 + Number(linha.equipe);
  return usados >= Number(linha.max_usuarios) ? `O plano deste escritório permite ${linha.max_usuarios} usuário(s) (dono incluso) e todos já estão em uso. Cada ponto a mais custa R$ 100,00 por mês: fale com o fornecedor para liberar.` : null;
}

export async function definirLimiteEscritorioContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.params.login || '').trim().toLowerCase();
  const bruto = req.body?.limite; const limite = bruto === null ? null : Number(bruto);
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema define o limite de usuários.' }); return; }
  if (limite !== null && (!Number.isInteger(limite) || limite < 1 || limite > 1000)) { res.status(400).json({ sucesso: false, motivo: 'Informe um limite de 1 a 1000 usuários (ou vazio para sem limite).' }); return; }
  try {
    const r = await obterBanco().query('UPDATE contabil_auth_users SET max_usuarios=$1 WHERE login=$2 AND global_admin=true AND tenant_id=id AND id<>$3 RETURNING login', [limite, login, sessao.userId]);
    if (!r.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Escritório não encontrado.' }); return; }
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, login, limite });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível definir o limite.' }); }
}

// Conta solta (tirada da equipe ou excluída/bloqueada por este escritório): apaga de vez para o e-mail poder receber convite novo.
async function liberarLoginSoltoContabil(login: string, donoId: string | null): Promise<void> {
  const r = await obterBanco().query(`SELECT u.id FROM contabil_auth_users u WHERE u.login=$1 AND u.global_admin=false AND ((u.office_owner=$2::uuid AND u.disabled=true) OR (u.office_owner IS NULL AND (u.tenant_id IS NULL OR $2::uuid IS NULL OR u.tenant_id=$2::uuid) AND NOT EXISTS (SELECT 1 FROM contabil_auth_company_access a WHERE a.user_id=u.id)))`, [login, donoId]);
  if (!r.rowCount) return;
  const id = r.rows[0].id;
  await obterBanco().query('DELETE FROM contabil_auth_sessions WHERE user_id=$1', [id]).catch(() => undefined);
  try { await obterBanco().query('DELETE FROM contabil_auth_users WHERE id=$1', [id]); }
  catch { await obterBanco().query("UPDATE contabil_auth_users SET login=left(login,40)||'#removido-'||extract(epoch from now())::bigint::text, disabled=true, office_owner=NULL WHERE id=$1", [id]); }
}

export async function convidarEquipeContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.body?.login || '').trim().toLowerCase();
  if (!sessao?.administrador) { res.status(403).json({ sucesso: false, motivo: 'Somente o administrador do escritório convida a equipe.' }); return; }
  try { const cheio = await limiteEquipeAtingidoContabil(sessao.userId); if (cheio) { res.status(409).json({ sucesso: false, motivo: cheio }); return; } } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível conferir o limite de usuários.' }); return; }
  if (!loginValidoContabil(login)) { res.status(400).json({ sucesso: false, motivo: 'Informe um nome de usuário válido.' }); return; }
  try {
    await liberarLoginSoltoContabil(login, sessao.userId);
    const exists = await obterBanco().query('SELECT 1 FROM contabil_auth_users WHERE login=$1', [login]);
    if (exists.rowCount) { res.status(409).json({ sucesso: false, motivo: 'Este usuário já existe. Se ele já é da sua equipe, use "Nova senha" na lista abaixo; se tem conta em outro lugar, use "Adicionar conta existente".' }); return; }
    const token = crypto.randomBytes(32).toString('base64url');
    await obterBanco().query("INSERT INTO contabil_auth_invites(token_hash,login,cnpjs,role,created_by,expires_at,office_owner) VALUES($1,$2,'{}','operator',$3,now()+interval '30 days',$3)", [hashTokenContabil(token), login, sessao.userId]);
    const base = process.env.PUBLIC_APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    const conviteUrl = new URL('/', base); conviteUrl.hash = new URLSearchParams({ convite: token, login }).toString();
    res.setHeader('Cache-Control', 'no-store'); res.status(201).json({ sucesso: true, conviteUrl: conviteUrl.toString(), login, expiraEmHoras: 720 });
  } catch (error) { console.error('Falha ao convidar equipe Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível criar o convite da equipe.' }); }
}

export async function adicionarEquipeContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.body?.login || '').trim().toLowerCase();
  if (!sessao?.administrador) { res.status(403).json({ sucesso: false, motivo: 'Somente o administrador do escritório altera a equipe.' }); return; }
  try { const cheio = await limiteEquipeAtingidoContabil(sessao.userId); if (cheio) { res.status(409).json({ sucesso: false, motivo: cheio }); return; } } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível conferir o limite de usuários.' }); return; }
  try {
    const r = await obterBanco().query('UPDATE contabil_auth_users SET office_owner=$1, tenant_id=$1 WHERE login=$2 AND disabled=false AND global_admin=false AND office_owner IS NULL AND (tenant_id IS NULL OR tenant_id=$1) RETURNING login', [sessao.userId, login]);
    if (!r.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Usuário não encontrado, já pertence a outro escritório ou é administrador. Gere um convite para ele criar a conta.' }); return; }
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, login });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível adicionar à equipe.' }); }
}

export async function removerEquipeContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.params.login || '').trim().toLowerCase();
  if (!sessao?.administrador) { res.status(403).json({ sucesso: false, motivo: 'Somente o administrador do escritório altera a equipe.' }); return; }
  try {
    const r = await obterBanco().query('UPDATE contabil_auth_users SET office_owner=NULL WHERE login=$1 AND office_owner=$2 RETURNING login', [login, sessao.userId]);
    if (!r.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Esse usuário não é da sua equipe.' }); return; }
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, login, dadosPreservados: true });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível remover da equipe.' }); }
}


// ---- Dono do sistema: contrata/bloqueia escritórios, sem acesso às empresas deles ----
export async function convidarEscritorioContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.body?.login || '').trim().toLowerCase();
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema convida novos escritórios.' }); return; }
  if (!loginValidoContabil(login)) { res.status(400).json({ sucesso: false, motivo: 'Informe um nome de usuário válido.' }); return; }
  try {
    await liberarLoginSoltoContabil(login, null);
    const exists = await obterBanco().query('SELECT 1 FROM contabil_auth_users WHERE login=$1', [login]);
    if (exists.rowCount) { res.status(409).json({ sucesso: false, motivo: 'Este usuário já existe.' }); return; }
    const token = crypto.randomBytes(32).toString('base64url');
    await obterBanco().query("INSERT INTO contabil_auth_invites(token_hash,login,cnpjs,role,created_by,expires_at,novo_escritorio) VALUES($1,$2,'{}','admin',$3,now()+interval '30 days',true)", [hashTokenContabil(token), login, sessao.userId]);
    const base = process.env.PUBLIC_APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    const conviteUrl = new URL('/', base); conviteUrl.hash = new URLSearchParams({ convite: token, login }).toString();
    res.setHeader('Cache-Control', 'no-store'); res.status(201).json({ sucesso: true, conviteUrl: conviteUrl.toString(), login, expiraEmHoras: 720 });
  } catch (error) { console.error('Falha ao convidar escritório Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível criar o convite do escritório.' }); }
}

/** Mandar de novo o acesso de um escritório: se ele ainda não aceitou o convite, gera um link novo (o antigo deixa de valer);
 *  se já tem conta, gera um link de nova senha. Nunca apaga nada; é o botão "Reenviar" da lista de escritórios. */
export async function reenviarAcessoEscritorioContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.params.login || '').trim().toLowerCase();
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema reenvia o acesso de um escritório.' }); return; }
  try {
    const base = process.env.PUBLIC_APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    const linkCom = (token: string) => { const u = new URL('/', base); u.hash = new URLSearchParams({ convite: token, login }).toString(); return u.toString(); };
    const conta = await obterBanco().query('SELECT id, disabled FROM contabil_auth_users WHERE login=$1 AND global_admin=true AND tenant_id=id AND id<>$2', [login, sessao.userId]);
    if (conta.rowCount) {
      if (conta.rows[0].disabled) { res.status(409).json({ sucesso: false, motivo: 'Este escritório está bloqueado. Libere antes de reenviar o acesso.' }); return; }
      await obterBanco().query(`CREATE TABLE IF NOT EXISTS contabil_auth_senha_resets (token_hash char(64) PRIMARY KEY, user_id uuid NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`);
      const token = crypto.randomBytes(32).toString('base64url');
      await obterBanco().query('DELETE FROM contabil_auth_senha_resets WHERE user_id=$1', [conta.rows[0].id]);
      await obterBanco().query(`INSERT INTO contabil_auth_senha_resets(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')`, [hashTokenContabil(token), conta.rows[0].id]);
      res.setHeader('Cache-Control', 'no-store'); res.status(201).json({ sucesso: true, conviteUrl: linkCom(token), login, expiraEmHoras: 24, tipo: 'nova_senha' }); return;
    }
    const pendente = await obterBanco().query("SELECT token_hash FROM contabil_auth_invites WHERE login=$1 AND novo_escritorio=true ORDER BY created_at DESC LIMIT 1", [login]);
    if (!pendente.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Não há escritório nem convite pendente para este usuário. Use "Gerar convite do escritório" para começar um novo.' }); return; }
    const token = crypto.randomBytes(32).toString('base64url');
    await obterBanco().query('UPDATE contabil_auth_invites SET token_hash=$1, expires_at=now()+interval \'30 days\' WHERE token_hash=$2', [hashTokenContabil(token), pendente.rows[0].token_hash]);
    res.setHeader('Cache-Control', 'no-store'); res.status(201).json({ sucesso: true, conviteUrl: linkCom(token), login, expiraEmHoras: 720, tipo: 'convite' });
  } catch (error) { console.error('Falha ao reenviar acesso do escritório Contábil:', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível reenviar o acesso agora.' }); }
}

/** (17/12/2026, dono) Link de nova senha para QUALQUER usuário (administrador de escritório ou alguém da equipe), gerado pelo dono do
 *  sistema. O próprio usuário abre o link e cria a senha dele: o dono nunca fica sabendo a senha. Vale 24 h, uma vez. */
export async function novaSenhaPeloDonoContabil(req: Request, res: Response): Promise<void> {
  const sess = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.params.login || '').trim().toLowerCase();
  if (!sess?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema gera este link.' }); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) || login.length > 120) { res.status(400).json({ sucesso: false, motivo: 'Digite o e-mail (usuário) da pessoa.' }); return; }
  try {
    const conta = await obterBanco().query('SELECT id, disabled FROM contabil_auth_users WHERE login=$1 AND id<>$2', [login, sess.userId]);
    if (!conta.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Não existe usuário com este e-mail no Rumvex Contábil. Confira o e-mail ou gere um convite.' }); return; }
    if (conta.rows[0].disabled) { res.status(409).json({ sucesso: false, motivo: 'Este usuário está bloqueado. Libere antes de gerar o link.' }); return; }
    const base = process.env.PUBLIC_APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    await obterBanco().query(`CREATE TABLE IF NOT EXISTS contabil_auth_senha_resets (token_hash char(64) PRIMARY KEY, user_id uuid NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`);
    const token = crypto.randomBytes(32).toString('base64url');
    await obterBanco().query('DELETE FROM contabil_auth_senha_resets WHERE user_id=$1', [conta.rows[0].id]);
    await obterBanco().query(`INSERT INTO contabil_auth_senha_resets(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')`, [hashTokenContabil(token), conta.rows[0].id]);
    const u = new URL('/', base); u.hash = new URLSearchParams({ convite: token, login }).toString();
    res.setHeader('Cache-Control', 'no-store'); res.status(201).json({ sucesso: true, conviteUrl: u.toString(), login, expiraEmHoras: 24, tipo: 'nova_senha' });
  } catch (error) { console.error('Falha ao gerar link de nova senha (dono):', error); res.status(503).json({ sucesso: false, motivo: 'Não foi possível gerar o link agora.' }); }
}

export async function listarEscritoriosContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema consulta os escritórios.' }); return; }
  try {
    // Só dados de contratação: usuário, situação e quantidades. Nunca nomes de empresas nem documentos.
    const r = await obterBanco().query(`SELECT u.login, u.disabled, u.created_at, u.max_usuarios,
      (SELECT count(*)::int FROM contabil_auth_company_access a WHERE a.user_id=u.id) AS empresas,
      (SELECT count(*)::int FROM contabil_auth_users t WHERE t.tenant_id=u.id AND t.id<>u.id) AS usuarios
      FROM contabil_auth_users u WHERE u.global_admin=true AND u.tenant_id=u.id AND u.id<>$1 ORDER BY u.created_at`, [sessao.userId]);
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, escritorios: r.rows });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível listar os escritórios.' }); }
}

export async function bloquearEscritorioContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; const login = String(req.params.login || '').trim().toLowerCase(); const bloquear = req.body?.bloqueado === true;
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema bloqueia escritórios.' }); return; }
  try {
    const alvo = await obterBanco().query('SELECT id FROM contabil_auth_users WHERE login=$1 AND global_admin=true AND tenant_id=id AND id<>$2', [login, sessao.userId]);
    if (!alvo.rowCount) { res.status(404).json({ sucesso: false, motivo: 'Escritório não encontrado.' }); return; }
    const tenant = alvo.rows[0].id;
    await obterBanco().query('UPDATE contabil_auth_users SET disabled=$1 WHERE tenant_id=$2', [bloquear, tenant]);
    if (bloquear) await obterBanco().query('DELETE FROM contabil_auth_sessions WHERE user_id IN (SELECT id FROM contabil_auth_users WHERE tenant_id=$1)', [tenant]);
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true, login, bloqueado: bloquear, dadosPreservados: true });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível alterar o bloqueio.' }); }
}

const CAMPOS_WORKSPACE = new Set(["empresa", "contas", "centrosCusto", "mapeamentosOrigem", "preLancamentos", "lancamentos", "livros", "lembretes", "bensImobilizado", "historicosPadrao", "lancamentosPadrao", "regrasConciliacao", "historicoArquivado"]);

/**
 * Histórico guardado (exercícios antigos numa tabela própria): o marcador e o saldo transportado são gravados só pelo servidor.
 * Com marcador, nada do documento pode ser de competência até o corte, a não ser o transporte (datado no último dia do corte).
 */
export function historicoDoWorkspaceValido(payload: Record<string, unknown>): boolean {
  const lancamentos = Array.isArray(payload.lancamentos) ? payload.lancamentos as Array<Record<string, unknown>> : [];
  const transportes = lancamentos.filter((l) => l && l.transporteHistorico !== undefined);
  const h = payload.historicoArquivado as Record<string, unknown> | undefined;
  if (h === undefined) return transportes.length === 0;
  if (!h || typeof h !== "object" || Array.isArray(h)) return false;
  const chaves = ["ateCompetencia", "desdeCompetencia", "quantidade", "debitosCentavos", "transportes", "atualizadoEm", "motivo"];
  if (Object.keys(h).some((k) => !chaves.includes(k))) return false;
  const ate = String(h.ateCompetencia || "");
  if (!/^\d{4}-12$/.test(ate) || typeof h.desdeCompetencia !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(h.desdeCompetencia) || h.desdeCompetencia > ate) return false;
  if (!Number.isSafeInteger(h.quantidade) || (h.quantidade as number) < 0 || !Number.isSafeInteger(h.debitosCentavos) || (h.debitosCentavos as number) < 0) return false;
  if (!Number.isSafeInteger(h.transportes) || h.transportes !== transportes.length) return false;
  if (typeof h.atualizadoEm !== "string" || !Number.isFinite(Date.parse(h.atualizadoEm)) || !["migracao", "exercicio"].includes(String(h.motivo))) return false;
  const dia = ultimoDiaDaCompetencia(ate);
  for (const l of lancamentos) {
    if (!l || typeof l !== "object") continue;
    if (l.transporteHistorico !== undefined) {
      if (l.transporteHistorico !== true || !String(l.id || "").startsWith(PREFIXO_TRANSPORTE) || l.data !== dia || l.competencia !== ate || l.origem !== "Cadastro" || l.statusManual !== undefined || l.estornoDe !== undefined) return false;
      continue;
    }
    const comp = competenciaLancamento(l);
    if (comp && comp <= ate) return false;
  }
  for (const p of Array.isArray(payload.preLancamentos) ? payload.preLancamentos as Array<Record<string, unknown>> : []) if (String(p?.competencia || "") <= ate) return false;
  return true;
}
const ORIGENS_MAPEAVEIS = IDS_ORIGEM;
const ORIGENS_PRELANCAMENTO = ROTULOS_ORIGEM;
const CHAVES_CERTIFICADO_INFORMATIVAS = new Set([
  "certificadoativo", "certificadonomearquivo", "certificadovalidade", "certificadotipo",
  "certificadoemissor", "certificadotamanho", "certificadodataupload",
]);

function chaveContemSegredo(chave: string): boolean {
  const normalizada = chave.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (CHAVES_CERTIFICADO_INFORMATIVAS.has(normalizada)) return false;
  return /(senha|password|secret|token|apikey|authorization|privatekey|chaveprivada|certificado|certificate|pkcs12|pfxdata|base64)/i.test(normalizada);
}

/** Histórico padrão, lançamento padrão, regras de conciliação e marcas novas dos lançamentos (lote, encerramento, recorrente). */
export function camposEscrituracaoValidos(payload: Record<string, unknown>): boolean {
  const ids = (lista: Array<Record<string, unknown>>) => new Set(lista.map((x) => x.id)).size === lista.length;
  if (payload.historicosPadrao !== undefined) {
    if (!Array.isArray(payload.historicosPadrao) || payload.historicosPadrao.length > 500 || !payload.historicosPadrao.every(validarHistoricoPadrao) || !ids(payload.historicosPadrao as any)) return false;
    if (new Set((payload.historicosPadrao as HistoricoPadrao[]).map((h) => h.codigo.toUpperCase())).size !== payload.historicosPadrao.length) return false;
  }
  if (payload.lancamentosPadrao !== undefined) {
    if (!Array.isArray(payload.lancamentosPadrao) || payload.lancamentosPadrao.length > 200 || !payload.lancamentosPadrao.every((p) => validarLancamentoPadrao(p)) || !ids(payload.lancamentosPadrao as any)) return false;
  }
  if (payload.regrasConciliacao !== undefined) {
    if (!Array.isArray(payload.regrasConciliacao) || payload.regrasConciliacao.length > 500 || !payload.regrasConciliacao.every(validarRegraConciliacao) || !ids(payload.regrasConciliacao as any)) return false;
  }
  if (Array.isArray(payload.lancamentos)) {
    for (const l of payload.lancamentos as Array<Record<string, unknown>>) {
      if (!l || typeof l !== "object") continue;
      if (l.loteId !== undefined && (typeof l.loteId !== "string" || !l.loteId || l.loteId.length > 160)) return false;
      if (l.tipoEspecial !== undefined && l.tipoEspecial !== "encerramento") return false;
      if (l.recorrenteDe !== undefined && (typeof l.recorrenteDe !== "string" || l.recorrenteDe.length > 64)) return false;
    }
  }
  return true;
}

export function workspaceValido(value: unknown, opcoes: { historicoConferidoDepois?: boolean } = {}): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  if (Object.keys(payload).some((key) => !CAMPOS_WORKSPACE.has(key))) return false;
  const arrays = ["contas", "centrosCusto", "lancamentos", "livros", "lembretes"];
  // Lançamentos: o teto do documento (exercícios em aberto); os antigos ficam no histórico guardado.
  if (arrays.some((key) => !Array.isArray(payload[key]) || (payload[key] as unknown[]).length > (key === "lancamentos" ? LIMITES_DOCUMENTO.lancamentos : 20000))) return false;
  // O navegador não manda o marcador do histórico (é do servidor): o salvar confere depois de juntar o marcador gravado.
  if (!opcoes.historicoConferidoDepois && !historicoDoWorkspaceValido(payload)) return false;
  if (payload.bensImobilizado !== undefined) {
    if (!Array.isArray(payload.bensImobilizado) || payload.bensImobilizado.length > 5000) return false;
    const camposBem = ["id", "descricao", "filial", "custoCentavos", "residualCentavos", "vidaUtilMeses", "inicioDepreciacao", "depreciavel", "baixa", "transferencias", "ajustesQuota", "codigo", "fornecedor", "notaFiscal", "numeroSerie", "dataCompra", "contaBemCodigo", "contaDepreciacaoCodigo"];
    const idsBens = new Set<string>();
    for (const item of payload.bensImobilizado) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const bem = item as Record<string, unknown>;
      if (Object.keys(bem).some((key) => !camposBem.includes(key))) return false;
      if (typeof bem.id !== "string" || !bem.id || bem.id.length > 64 || idsBens.has(bem.id)) return false;
      if (typeof bem.descricao !== "string" || bem.descricao.length > 240) return false;
      if (bem.filial !== undefined && (typeof bem.filial !== "string" || bem.filial.length > 120)) return false;
      for (const k of ["codigo", "fornecedor", "notaFiscal", "numeroSerie", "contaBemCodigo", "contaDepreciacaoCodigo"]) if (bem[k] !== undefined && (typeof bem[k] !== "string" || (bem[k] as string).length > 160)) return false;
      if (bem.dataCompra !== undefined && (typeof bem.dataCompra !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(bem.dataCompra))) return false;
      if (!Number.isSafeInteger(bem.custoCentavos) || (bem.custoCentavos as number) <= 0 || !Number.isSafeInteger(bem.residualCentavos) || (bem.residualCentavos as number) < 0) return false;
      if (!Number.isInteger(bem.vidaUtilMeses) || (bem.vidaUtilMeses as number) < 0 || (bem.vidaUtilMeses as number) > 1200) return false;
      if (typeof bem.inicioDepreciacao !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(bem.inicioDepreciacao) || typeof bem.depreciavel !== "boolean") return false;
      if (bem.baixa !== undefined) {
        const b = bem.baixa as Record<string, unknown>;
        if (!b || typeof b !== "object" || typeof b.competencia !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.competencia) || !Number.isSafeInteger(b.valorVendaCentavos) || (b.valorVendaCentavos as number) < 0 || !["venda", "baixa"].includes(String(b.motivo))) return false;
      }
      if (bem.transferencias !== undefined && (!Array.isArray(bem.transferencias) || bem.transferencias.length > 200 || bem.transferencias.some((t) => !t || typeof t !== "object" || typeof (t as any).competencia !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test((t as any).competencia) || typeof (t as any).para !== "string" || (t as any).para.length > 120))) return false;
      if (bem.ajustesQuota !== undefined) {
        const aj = bem.ajustesQuota as Record<string, unknown>;
        if (!aj || typeof aj !== "object" || Array.isArray(aj) || Object.keys(aj).length > 1200) return false;
        for (const [comp, v] of Object.entries(aj)) if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comp) || !Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > (bem.custoCentavos as number)) return false;
      }
      idsBens.add(bem.id);
    }
  }
  if (!camposEscrituracaoValidos(payload)) return false;
  if (payload.mapeamentosOrigem !== undefined) {
    if (!Array.isArray(payload.mapeamentosOrigem) || payload.mapeamentosOrigem.length > ORIGENS_MAPEAVEIS.size) return false;
    const contasAnaliticas = new Set((payload.contas as Array<Record<string, unknown>>).filter((conta) => conta && conta.tipo === "analitica" && typeof conta.codigo === "string").map((conta) => conta.codigo as string));
    const origensVistas = new Set<string>();
    for (const item of payload.mapeamentosOrigem) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const mapping = item as Record<string, unknown>;
      if (Object.keys(mapping).some((key) => !["origem", "contaDebitoCodigo", "contaCreditoCodigo", "revisadoEm"].includes(key))) return false;
      if (typeof mapping.origem !== "string" || !ORIGENS_MAPEAVEIS.has(mapping.origem) || origensVistas.has(mapping.origem)) return false;
      if (typeof mapping.contaDebitoCodigo !== "string" || mapping.contaDebitoCodigo.length > 64 || typeof mapping.contaCreditoCodigo !== "string" || mapping.contaCreditoCodigo.length > 64 || mapping.contaDebitoCodigo === mapping.contaCreditoCodigo || !contasAnaliticas.has(mapping.contaDebitoCodigo) || !contasAnaliticas.has(mapping.contaCreditoCodigo)) return false;
      if (typeof mapping.revisadoEm !== "string" || !Number.isFinite(Date.parse(mapping.revisadoEm))) return false;
      origensVistas.add(mapping.origem);
    }
  }
  if (payload.preLancamentos !== undefined) {
    if (!Array.isArray(payload.preLancamentos) || payload.preLancamentos.length > 20000) return false;
    const contasAnaliticas = new Set((payload.contas as Array<Record<string, unknown>>).filter((conta) => conta && conta.tipo === "analitica" && typeof conta.codigo === "string").map((conta) => conta.codigo as string));
    const referencias = new Set<string>();
    for (const item of payload.preLancamentos) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const lancamento = item as Record<string, unknown>;
      const camposPermitidos = ["id", "referenciaOrigem", "competencia", "data", "origem", "contaDebitoCodigo", "contaCreditoCodigo", "valor", "historico", "status", "criadoEm", "contabilizadoEm", "geradoAutomaticamente"];
      if (Object.keys(lancamento).some((key) => !camposPermitidos.includes(key))) return false;
      const referencia = typeof lancamento.referenciaOrigem === "string" ? lancamento.referenciaOrigem : "";
      const origemRef = origemDaReferencia(referencia);
      if (!origemRef || referencias.has(referencia) || lancamento.id !== referencia) return false;
      if (typeof lancamento.competencia !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(lancamento.competencia) || (origemRef.competencia !== null && origemRef.competencia !== lancamento.competencia)) return false;
      if (typeof lancamento.data !== "string" || (origemRef.sistema === "DP" && lancamento.data !== `${lancamento.competencia}-01`) || (origemRef.sistema === "FISCAL" && (!/^\d{4}-\d{2}-\d{2}$/.test(lancamento.data) || lancamento.data.slice(0, 7) !== lancamento.competencia))) return false;
      if (typeof lancamento.origem !== "string" || !ORIGENS_PRELANCAMENTO.has(lancamento.origem) || lancamento.origem !== origemRef.rotulo) return false;
      if (typeof lancamento.contaDebitoCodigo !== "string" || typeof lancamento.contaCreditoCodigo !== "string" || lancamento.contaDebitoCodigo === lancamento.contaCreditoCodigo || !contasAnaliticas.has(lancamento.contaDebitoCodigo) || !contasAnaliticas.has(lancamento.contaCreditoCodigo)) return false;
      if (typeof lancamento.valor !== "number" || !Number.isFinite(lancamento.valor) || lancamento.valor <= 0 || lancamento.valor > 999999999999) return false;
      if (typeof lancamento.historico !== "string" || lancamento.historico.length > 240 || !["pendente_conferencia", "contabilizado"].includes(String(lancamento.status))) return false;
      if (typeof lancamento.criadoEm !== "string" || !Number.isFinite(Date.parse(lancamento.criadoEm))) return false;
      if (lancamento.geradoAutomaticamente !== undefined && lancamento.geradoAutomaticamente !== true) return false;
      if (lancamento.status === "contabilizado" && (typeof lancamento.contabilizadoEm !== "string" || !Number.isFinite(Date.parse(lancamento.contabilizadoEm)))) return false;
      if (lancamento.status === "pendente_conferencia" && lancamento.contabilizadoEm !== undefined) return false;
      referencias.add(referencia);
    }
    const lancamentos = payload.lancamentos as Array<Record<string, unknown>>;
    const lancamentosPorReferencia = new Map(lancamentos.filter((item) => item && typeof item === "object" && typeof item.documentoRef === "string").map((item) => [String(item.documentoRef), item]));
    for (const item of payload.preLancamentos as Array<Record<string, unknown>>) {
      const referencia = String(item.referenciaOrigem);
      const lancamento = lancamentosPorReferencia.get(referencia);
      if (item.status === "contabilizado" && (!lancamento || lancamento.id !== referencia || lancamento.valor !== item.valor || lancamento.data !== item.data || lancamento.competencia !== item.competencia || lancamento.contaDebitoCodigo !== item.contaDebitoCodigo || lancamento.contaCreditoCodigo !== item.contaCreditoCodigo || lancamento.origem !== item.origem)) return false;
      if (item.status === "pendente_conferencia" && lancamento) return false;
    }
  }
  if (payload.empresa !== undefined && (!payload.empresa || typeof payload.empresa !== "object" || Array.isArray(payload.empresa))) return false;
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > LIMITES_DOCUMENTO.bytes) return false;
  const inspect = (item: unknown, depth = 0): boolean => {
    if (depth > 20) return false;
    if (Array.isArray(item)) return item.every((child) => inspect(child, depth + 1));
    if (item && typeof item === "object") return Object.entries(item).every(([key, child]) => !chaveContemSegredo(key) && inspect(child, depth + 1));
    return true;
  };
  return inspect(payload);
}

function jsonCanonico(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(jsonCanonico).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${jsonCanonico(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function referenciaIntegrada(value: unknown): boolean {
  const referencia = String(value || "");
  return referencia.startsWith("DP:") || referencia.startsWith("FISCAL:");
}

function competenciaLancamento(item: Record<string, unknown>): string {
  const competencia = String(item.competencia || "");
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) return competencia;
  return normalizarDataContabil(String(item.data || ""))?.slice(0, 7) || "";
}

function dadosCompetencia(payload: Record<string, unknown>, competencia: string): Record<string, unknown> {
  const lancamentos = Array.isArray(payload.lancamentos) ? payload.lancamentos as Array<Record<string, unknown>> : [];
  const preLancamentos = Array.isArray(payload.preLancamentos) ? payload.preLancamentos as Array<Record<string, unknown>> : [];
  const livros = Array.isArray(payload.livros) ? payload.livros as Array<Record<string, unknown>> : [];
  return {
    lancamentos: lancamentos.filter((item) => competenciaLancamento(item) === competencia),
    preLancamentos: preLancamentos.filter((item) => String(item.competencia || "") === competencia),
    livros: livros.filter((item) => String(item.competencia || "") === competencia),
  };
}

function planoContasCompatívelComFechamentos(atual: unknown, proximo: unknown): boolean {
  if (!Array.isArray(atual) || !Array.isArray(proximo)) return false;
  const atuais = new Map(atual.map((item) => [String((item as Record<string, unknown>)?.codigo || ""), item]));
  const novos = new Map(proximo.map((item) => [String((item as Record<string, unknown>)?.codigo || ""), item]));
  for (const [codigo, conta] of atuais) {
    if (!novos.has(codigo) || jsonCanonico(conta) !== jsonCanonico(novos.get(codigo))) return false;
  }
  for (const [codigo, conta] of novos) {
    if (atuais.has(codigo)) continue;
    const dadosConta = conta as Record<string, unknown>;
    const saldo = Number(dadosConta?.saldoInicial ?? 0);
    if (!Number.isFinite(saldo) || saldo !== 0) return false;
    if (Array.from(atuais.keys()).some((existente) => existente.startsWith(`${codigo}.`))) return false;
  }
  return true;
}

function alteracaoIntegradaPermitida(atual: Record<string, unknown>, proximo: Record<string, unknown>, permitirNovosRascunhosServidor: boolean): boolean {
  const antigosRascunhos = new Map((Array.isArray(atual.preLancamentos) ? atual.preLancamentos : [])
    .filter((item: any) => referenciaIntegrada(item?.referenciaOrigem)).map((item: any) => [String(item.referenciaOrigem), item]));
  const novosRascunhos = new Map((Array.isArray(proximo.preLancamentos) ? proximo.preLancamentos : [])
    .filter((item: any) => referenciaIntegrada(item?.referenciaOrigem)).map((item: any) => [String(item.referenciaOrigem), item]));
  for (const [referencia, antigo] of antigosRascunhos) {
    const novo = novosRascunhos.get(referencia);
    if (!novo) return false;
    if ((antigo as any).status === "contabilizado" && jsonCanonico(antigo) !== jsonCanonico(novo)) return false;
    if ((antigo as any).status === "pendente_conferencia" && !permitirNovosRascunhosServidor && jsonCanonico(antigo) !== jsonCanonico(novo)) return false;
    if ((novo as any).status === "contabilizado" && (antigo as any).status !== "contabilizado") return false;
  }
  for (const [referencia, novo] of novosRascunhos) {
    if (!antigosRascunhos.has(referencia) && (!permitirNovosRascunhosServidor || (novo as any).status !== "pendente_conferencia" || (novo as any).geradoAutomaticamente !== true)) return false;
  }

  const antigosLancamentos = new Map((Array.isArray(atual.lancamentos) ? atual.lancamentos : [])
    .filter((item: any) => referenciaIntegrada(item?.documentoRef) || referenciaIntegrada(item?.id))
    .map((item: any) => [String(item.documentoRef || item.id), item]));
  const novosLancamentos = new Map((Array.isArray(proximo.lancamentos) ? proximo.lancamentos : [])
    .filter((item: any) => referenciaIntegrada(item?.documentoRef) || referenciaIntegrada(item?.id))
    .map((item: any) => [String(item.documentoRef || item.id), item]));
  for (const [referencia, antigo] of antigosLancamentos) {
    const novo = novosLancamentos.get(referencia);
    if (!novo || jsonCanonico(antigo) !== jsonCanonico(novo)) return false;
  }
  for (const referencia of novosLancamentos.keys()) if (!antigosLancamentos.has(referencia)) return false;
  return true;
}

export type RascunhoAutomaticoContabil = {
  id: string;
  referenciaOrigem: string;
  competencia: string;
  data: string;
  origem: string;
  contaDebitoCodigo: string;
  contaCreditoCodigo: string;
  valor: number;
  historico: string;
  criadoEm: string;
};

/** Applies the accountant's explicit approval on the server after revalidating current source data. */
export async function contabilizarRascunhosAutomaticosContabil(
  req: Request,
  res: Response,
  candidatosAtuais: RascunhoAutomaticoContabil[],
  referenciasSolicitadas: unknown,
): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  if (!sessao.administrador && sessao.memberships.find((item) => item.cnpj === cnpj)?.role === "viewer") { res.status(403).json({ sucesso: false, motivo: "Seu acesso a esta empresa é somente leitura." }); return; }
  if (!Array.isArray(referenciasSolicitadas) || referenciasSolicitadas.length < 1 || referenciasSolicitadas.length > 500
    || referenciasSolicitadas.some((item) => typeof item !== "string" || !item.startsWith(`DP:${cnpj}:`) && !item.startsWith(`FISCAL:${cnpj}:`))) {
    res.status(400).json({ sucesso: false, motivo: "Informe de 1 a 500 referências válidas desta empresa para aprovação." }); return;
  }
  const referencias = [...new Set(referenciasSolicitadas as string[])];
  if (referencias.length !== referenciasSolicitadas.length) { res.status(400).json({ sucesso: false, motivo: "A lista contém referências duplicadas." }); return; }

  let client: PoolClient | undefined;
  try {
    await prepararAuthContabil();
    client = await obterBanco().connect();
    await client.query("BEGIN");
    const selecionado = await client.query("SELECT payload,version FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [cnpj]);
    if (!selecionado.rowCount) { await client.query("ROLLBACK"); res.status(404).json({ sucesso: false, motivo: "Workspace da empresa não encontrado." }); return; }
    const fechamento = await client.query("SELECT 1 FROM contabil_period_closures WHERE cnpj=$1 AND competencia=ANY($2::text[]) LIMIT 1", [cnpj, referencias.flatMap((referencia) => [origemDaReferencia(referencia)?.competencia, candidatosAtuais.find((c) => c.referenciaOrigem === referencia)?.competencia]).filter((item): item is string => typeof item === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(item))]);
    if (fechamento.rowCount) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "Há referência de competência fechada. Nenhum rascunho foi contabilizado." }); return; }
    const payload = selecionado.rows[0].payload as Record<string, any>;
    const rascunhos = Array.isArray(payload.preLancamentos) ? [...payload.preLancamentos] : [];
    const lancamentos = Array.isArray(payload.lancamentos) ? [...payload.lancamentos] : [];
    const contas = Array.isArray(payload.contas) ? payload.contas : [];
    const mapas = Array.isArray(payload.mapeamentosOrigem) ? payload.mapeamentosOrigem : [];
    const porReferenciaCandidato = new Map(candidatosAtuais.map((item) => [item.referenciaOrigem, item]));
    const agora = new Date().toISOString();
    // De-para do sistema anterior (fornecedor/CFOP → conta): a mesma regra de quem gerou o rascunho.
    const regrasIntegracao = await lerRegrasIntegracaoFiscal((sql, params) => client!.query(sql, params as any[]), cnpj);
    const aprovacoes: Array<{ referencia: string; valor: number; debito: string; credito: string; origem: string; data: string; competencia: string; historico: string }> = [];

    for (const referencia of referencias) {
      const indice = rascunhos.findIndex((item: any) => item.referenciaOrigem === referencia);
      const rascunho = indice < 0 ? null : rascunhos[indice];
      const candidato = porReferenciaCandidato.get(referencia);
      if (!rascunho || rascunho.status !== "pendente_conferencia" || rascunho.geradoAutomaticamente !== true || !candidato) {
        throw Object.assign(new Error("Um ou mais rascunhos já não atendem às regras atuais. Atualize os dados e revise novamente."), { status: 409 });
      }
      const mapping = mapas.find((item: any) => item.origem === ROTULO_PARA_ID[rascunho.origem]);
      const analiticas = new Set(contas.filter((item: any) => item?.tipo === "analitica").map((item: any) => String(item.codigo)));
      const confereAtual = rascunho.referenciaOrigem === candidato.referenciaOrigem
        && rascunho.competencia === candidato.competencia && rascunho.data === candidato.data
        && rascunho.origem === candidato.origem && rascunho.contaDebitoCodigo === candidato.contaDebitoCodigo
        && rascunho.contaCreditoCodigo === candidato.contaCreditoCodigo && rascunho.valor === candidato.valor
        // Mesma regra de contas de quem gera e de quem grava (NFC-e no Caixa, NFS-e na receita de serviços): antes a aprovação recusava essas notas.
        && contasDoRascunhoConferem(candidato, mapping, contas, regrasIntegracao)
        && analiticas.has(candidato.contaDebitoCodigo) && analiticas.has(candidato.contaCreditoCodigo)
        && Number.isFinite(candidato.valor) && candidato.valor > 0 && !lancamentos.some((item: any) => item.documentoRef === referencia || item.id === referencia);
      if (!confereAtual) throw Object.assign(new Error("Os dados de origem, o valor ou o mapeamento mudaram. Atualize e confira o rascunho antes de aprovar."), { status: 409 });
      const contaNome = (codigo: string) => String(contas.find((item: any) => String(item.codigo) === codigo)?.descricao || "Conta sem descrição");
      lancamentos.push({
        id: referencia, data: candidato.data, competencia: candidato.competencia,
        contaDebitoCodigo: candidato.contaDebitoCodigo, contaDebitoNome: contaNome(candidato.contaDebitoCodigo),
        contaCreditoCodigo: candidato.contaCreditoCodigo, contaCreditoNome: contaNome(candidato.contaCreditoCodigo),
        valor: candidato.valor, historico: candidato.historico.replace("pré-lançamento para conferência", "aprovado pelo contador"),
        origem: candidato.origem, documentoRef: referencia,
      });
      rascunhos[indice] = { ...rascunho, status: "contabilizado", contabilizadoEm: agora };
      aprovacoes.push({ referencia, valor: candidato.valor, debito: candidato.contaDebitoCodigo, credito: candidato.contaCreditoCodigo, origem: candidato.origem, data: candidato.data, competencia: candidato.competencia, historico: candidato.historico });
    }

    const novoPayload = { ...payload, lancamentos, preLancamentos: rascunhos };
    if (!workspaceValido(novoPayload)) throw new Error("O workspace resultante não passou na validação; nada foi contabilizado.");
    const atualizado = await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1 RETURNING updated_at,version", [cnpj, JSON.stringify(novoPayload)]);
    for (const item of aprovacoes) {
      await client.query("INSERT INTO contabil_accounting_approval_audit(cnpj,referencia,user_id,login,valor,conta_debito,conta_credito,aprovado_em) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", [cnpj, item.referencia, sessao.userId, sessao.login, item.valor, item.debito, item.credito, agora]);
    }
    await client.query("COMMIT");
    res.setHeader("Cache-Control", "no-store");
    res.json({ sucesso: true, persistencia: "postgresql", cnpj, contabilizados: aprovacoes.length, aprovadosPor: sessao.login, aprovadoEm: agora, atualizadoEm: new Date(atualizado.rows[0].updated_at).toISOString(), versao: Number(atualizado.rows[0].version), dados: novoPayload });
  } catch (error: any) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    console.error("Falha na aprovação server-side dos rascunhos contábeis:", error);
    res.status(error?.status || 503).json({ sucesso: false, motivo: error?.status ? error.message : "Não foi possível confirmar a aprovação no PostgreSQL." });
  } finally { client?.release(); }
}

export async function decidirLancamentoManualContabil(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  const id = String(req.params.id || "").trim();
  const decisao = req.body?.decisao === "aprovar" || req.body?.decisao === "rejeitar" ? req.body.decisao : "";
  const motivo = String(req.body?.motivo || "").trim();
  if (!cnpjContabilValido(cnpj) || !id || id.length > 200) { res.status(400).json({ sucesso: false, motivo: "Empresa ou identificador do lançamento inválido." }); return; }
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  if (!sessao.administrador && sessao.memberships.find((item) => item.cnpj === cnpj)?.role === "viewer") { res.status(403).json({ sucesso: false, motivo: "Seu acesso a esta empresa é somente leitura." }); return; }
  if (!decisao || (decisao === "rejeitar" && (!motivo || motivo.length > 1000))) { res.status(400).json({ sucesso: false, motivo: "Escolha aprovar ou rejeitar; a rejeição exige um motivo de até 1.000 caracteres." }); return; }

  let client: PoolClient | undefined;
  try {
    await prepararAuthContabil();
    client = await obterBanco().connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [cnpj]);
    const row = await client.query("SELECT payload,version FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [cnpj]);
    if (!row.rowCount) { await client.query("ROLLBACK"); res.status(404).json({ sucesso: false, motivo: "Workspace da empresa não encontrado." }); return; }
    const payload = row.rows[0].payload as Record<string, any>;
    const lancamentos: Array<Record<string, any>> = Array.isArray(payload.lancamentos) ? [...payload.lancamentos] : [];
    const indice = lancamentos.findIndex((item) => String(item.id || "") === id);
    const itemPedido = indice >= 0 ? lancamentos[indice] : null;
    const pendenteDecidivel = (item: Record<string, any> | null) => Boolean(item && (item.origem === "Manual" || item.estornoDe || item.saldoInicialContaCodigo) && item.statusManual === "pendente_aprovacao");
    if (!pendenteDecidivel(itemPedido)) {
      await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "O lançamento não está pendente de aprovação ou já recebeu uma decisão." }); return;
    }
    // Lançamento com várias partidas: o lote inteiro é aprovado ou rejeitado junto (nunca metade, para o total continuar fechando).
    const loteId = String(itemPedido!.loteId || "");
    const indicesAlvo = loteId ? lancamentos.map((item, i) => (String(item.loteId || "") === loteId ? i : -1)).filter((i) => i >= 0) : [indice];
    if (loteId && indicesAlvo.some((i) => !pendenteDecidivel(lancamentos[i]))) {
      await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "Parte deste lançamento com várias partidas já recebeu decisão; o lote precisa ser decidido inteiro." }); return;
    }
    const contas = Array.isArray(payload.contas) ? payload.contas : [];
    const analiticas = new Set(contas.filter((conta: any) => conta?.tipo === "analitica").map((conta: any) => String(conta.codigo || "")));
    const statusManual = decisao === "aprovar" ? "aprovado" : "rejeitado";
    const decididos: Array<Record<string, any>> = [];
    for (const indiceAlvo of indicesAlvo) {
    const item = lancamentos[indiceAlvo];
    const itemId = String(item.id || "");
    const data = normalizarDataContabil(String(item.data || ""));
    const valorCentavos = Number.isFinite(Number(item.valor)) ? Math.round(Number(item.valor) * 100) : 0;
    if (!data || valorCentavos <= 0 || !String(item.historico || "").trim()
      || !analiticas.has(String(item.contaDebitoCodigo || "")) || !analiticas.has(String(item.contaCreditoCodigo || ""))
      || item.contaDebitoCodigo === item.contaCreditoCodigo) {
      await client.query("ROLLBACK"); res.status(422).json({ sucesso: false, motivo: "A proposta está incompleta ou suas contas já não são analíticas. Corrija os dados e envie uma nova proposta." }); return;
    }
    const competencia = data.slice(0, 7);
    const fechado = await client.query("SELECT 1 FROM contabil_period_closures WHERE cnpj=$1 AND competencia=$2", [cnpj, competencia]);
    if (fechado.rowCount) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "A competência deste lançamento está fechada. Nenhuma decisão foi aplicada." }); return; }
    if (item.estornoDe) {
      const original = lancamentos.find((lancamento) => String(lancamento.id || "") === String(item.estornoDe));
      // Outro estorno (que não este mesmo e não rejeitado) para o mesmo original = já estornado.
      const jaEstornado = lancamentos.some((lancamento) => String(lancamento.id || "") !== itemId && String(lancamento.estornoDe || "") === String(item.estornoDe) && lancamento.statusManual !== "rejeitado");
      if (!original || original.statusManual === "pendente_aprovacao" || original.statusManual === "rejeitado" || jaEstornado
        || Math.round(Number(original.valor) * 100) !== valorCentavos
        || String(original.contaDebitoCodigo || "") !== String(item.contaCreditoCodigo || "")
        || String(original.contaCreditoCodigo || "") !== String(item.contaDebitoCodigo || "")
        || String(original.origem || "") !== String(item.origem || "")) {
        await client.query("ROLLBACK"); res.status(422).json({ sucesso: false, motivo: "O estorno não corresponde a uma partida vigente, com mesmo valor e contas invertidas." }); return;
      }
    }
    if (decisao === "aprovar" && item.saldoInicialContaCodigo && !item.estornoDe) {
      const contaAbertura = contas.find((conta: any) => String(conta?.codigo || "") === String(item.saldoInicialContaCodigo));
      const contaContrapartidaCodigo = String(item.contaDebitoCodigo) === String(item.saldoInicialContaCodigo)
        ? String(item.contaCreditoCodigo) : String(item.contaDebitoCodigo);
      const contaContrapartida = contas.find((conta: any) => String(conta?.codigo || "") === contaContrapartidaCodigo);
      const contaContrapartidaAtual = payload.empresa?.contaContrapartidaAberturaCodigo;
      const saldoCentavos = Number.isFinite(Number(contaAbertura?.saldoInicial)) ? Math.round(Number(contaAbertura.saldoInicial) * 100) : 0;
      const naturezaEsperada = contaAbertura?.natureza === "D"
        ? String(item.contaDebitoCodigo) === String(contaAbertura.codigo)
        : String(item.contaCreditoCodigo) === String(contaAbertura?.codigo);
      if (item.origem !== "Cadastro" || !contaAbertura || contaAbertura.tipo !== "analitica" || contaAbertura.saldoInicialConvertidoEm
        || !contaContrapartida || contaContrapartida.tipo !== "analitica" || Number(contaContrapartida.saldoInicial || 0) !== 0
        || saldoCentavos !== valorCentavos || String(contaAbertura.saldoInicialCompetencia || "") !== competencia
        || data !== `${competencia}-01` || contaContrapartidaAtual !== contaContrapartidaCodigo || !naturezaEsperada) {
        await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "A proposta de abertura não corresponde mais ao saldo, à competência-base ou à conta de contrapartida configurada. Atualize a proposta antes de aprovar." }); return;
      }
      if (decisao === "aprovar") contaAbertura.saldoInicialConvertidoEm = new Date().toISOString();
    }
    if (item.estornoDe && decisao === "aprovar") {
      const original = lancamentos.find((lancamento) => String(lancamento.id || "") === String(item.estornoDe));
      if (original?.saldoInicialContaCodigo) {
        const contaAbertura = contas.find((conta: any) => String(conta?.codigo || "") === String(original.saldoInicialContaCodigo));
        if (!contaAbertura?.saldoInicialConvertidoEm) {
          await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "O saldo de abertura associado ao lançamento não está convertido. Atualize a empresa antes de aprovar este estorno." }); return;
        }
        delete contaAbertura.saldoInicialConvertidoEm;
      }
    }
    const decidido = { ...item, statusManual };
    lancamentos[indiceAlvo] = decidido;
    decididos.push(decidido);
    const evento = item.estornoDe
      ? (decisao === "aprovar" ? "estorno_manual_aprovado" : "estorno_manual_rejeitado")
      : (decisao === "aprovar" ? "lancamento_manual_aprovado" : "lancamento_manual_rejeitado");
    if (decisao === "aprovar") {
      await client.query(`
        INSERT INTO contabil_manual_journal_audit(cnpj,lancamento_id,evento,user_id,login,lancamento)
        VALUES($1,$2,$3,$4,$5,$6::jsonb)
      `, [cnpj, itemId, item.estornoDe ? "estorno_manual" : "lancamento_manual", sessao.userId, sessao.login, JSON.stringify(decidido)]);
    }
    await client.query(`
      INSERT INTO contabil_manual_journal_events(cnpj,lancamento_id,evento,user_id,login,lancamento,motivo)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)
    `, [cnpj, itemId, evento, sessao.userId, sessao.login, JSON.stringify(decidido), decisao === "rejeitar" ? motivo : null]);
    }
    const novoPayload = { ...payload, lancamentos };
    const atualizado = await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1 RETURNING version,updated_at", [cnpj, JSON.stringify(novoPayload)]);
    await client.query("COMMIT");
    res.json({ sucesso: true, cnpj, decisao, decididos: decididos.length, decididoPor: sessao.login, dados: novoPayload, versao: Number(atualizado.rows[0].version), atualizadoEm: new Date(atualizado.rows[0].updated_at).toISOString(), persistencia: "postgresql" });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    console.error("Falha ao decidir lançamento manual contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível registrar a decisão manual no PostgreSQL." });
  } finally { client?.release(); }
}

export async function listarHistoricoAprovacoesContabil(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  if (!cnpjContabilValido(cnpj)) { res.status(400).json({ sucesso: false, motivo: "CNPJ inválido." }); return; }
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  const limiteSolicitado = req.query.limite == null ? 100 : Number(req.query.limite);
  if (!Number.isInteger(limiteSolicitado) || limiteSolicitado < 1 || limiteSolicitado > 200) {
    res.status(400).json({ sucesso: false, motivo: "O limite deve estar entre 1 e 200 registros." }); return;
  }
  try {
    await prepararAuthContabil();
    const result = await obterBanco().query(`
      SELECT referencia, login, valor::text AS valor, conta_debito AS "contaDebito",
        conta_credito AS "contaCredito", aprovado_em AS "aprovadoEm"
      FROM contabil_accounting_approval_audit
      WHERE cnpj=$1
      ORDER BY aprovado_em DESC, referencia DESC
      LIMIT $2
    `, [cnpj, limiteSolicitado]);
    const auditoriaCompleta = await obterBanco().query(`
      SELECT referencia, valor::text AS valor, conta_debito AS "contaDebito",
        conta_credito AS "contaCredito"
      FROM contabil_accounting_approval_audit WHERE cnpj=$1
    `, [cnpj]);
    const workspace = await obterBanco().query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1", [cnpj]);
    const payload = workspace.rows[0]?.payload as Record<string, unknown> | undefined;
    const lancamentos = Array.isArray(payload?.lancamentos) ? payload.lancamentos as Array<Record<string, unknown>> : [];
    const preLancamentos = Array.isArray(payload?.preLancamentos) ? payload.preLancamentos as Array<Record<string, unknown>> : [];
    const lancamentosIntegrados = lancamentos.filter((item) => {
      const referencia = String(item.documentoRef || item.id || "");
      return (referencia.startsWith(`DP:${cnpj}:`) || referencia.startsWith(`FISCAL:${cnpj}:`)) && item.estornado !== true;
    });
    const auditoriaPorReferencia = new Map(auditoriaCompleta.rows.map((item) => [String(item.referencia), item]));
    const lancamentoPorReferencia = new Map(lancamentosIntegrados.map((item) => [String(item.documentoRef || item.id), item]));
    const aprovacoesSemLancamento = auditoriaCompleta.rows.filter((item) => {
      const lancamento = lancamentoPorReferencia.get(String(item.referencia));
      return !lancamento || Number(lancamento.valor) !== Number(item.valor)
        || String(lancamento.contaDebitoCodigo || "") !== String(item.contaDebito)
        || String(lancamento.contaCreditoCodigo || "") !== String(item.contaCredito);
    }).map((item) => String(item.referencia));
    const lancamentosSemAuditoria = lancamentosIntegrados.filter((item) => !auditoriaPorReferencia.has(String(item.documentoRef || item.id)))
      .map((item) => String(item.documentoRef || item.id));
    const statusContabilizadosSemLancamento = preLancamentos.filter((item) => item.status === "contabilizado"
      && !lancamentoPorReferencia.has(String(item.referenciaOrigem || "")))
      .map((item) => String(item.referenciaOrigem || "")).filter(Boolean);
    const todosLancamentosManuais = lancamentos.filter((item) => item.origem === "Manual" || Boolean(item.estornoDe) || Boolean(item.saldoInicialContaCodigo));
    const lancamentosManuais = todosLancamentosManuais.filter((item) =>
      item.statusManual !== "pendente_aprovacao" && item.statusManual !== "rejeitado");
    const auditoriaManualCompleta = await obterBanco().query(`
      SELECT lancamento_id AS "lancamentoId", evento, login, lancamento, motivo,
        registrado_em AS "registradoEm"
      FROM contabil_manual_journal_events WHERE cnpj=$1
      ORDER BY registrado_em DESC, evento_id DESC LIMIT $2
    `, [cnpj, limiteSolicitado]);
    const auditoriaManualTodas = await obterBanco().query(`
      SELECT lancamento_id AS "lancamentoId", lancamento
      FROM contabil_manual_journal_audit WHERE cnpj=$1
    `, [cnpj]);
    const eventosManuaisTodas = await obterBanco().query(`
      SELECT lancamento_id AS "lancamentoId", evento, lancamento
      FROM contabil_manual_journal_events WHERE cnpj=$1
      ORDER BY registrado_em DESC, evento_id DESC
    `, [cnpj]);
    const auditoriaSaldosAbertura = await obterBanco().query(`
      SELECT conta_codigo AS "contaCodigo", evento, saldo_anterior::text AS "saldoAnterior",
        saldo_novo::text AS "saldoNovo", competencia, login, registrado_em AS "registradoEm"
      FROM contabil_opening_balance_audit WHERE cnpj=$1
      ORDER BY registrado_em DESC LIMIT $2
    `, [cnpj, limiteSolicitado]);
    const lancamentoManualPorId = new Map(todosLancamentosManuais.map((item) => [String(item.id || ""), item]));
    const auditoriaManualPorId = new Map(auditoriaManualTodas.rows.map((item) => [String(item.lancamentoId), item.lancamento]));
    const lancamentosManuaisSemAuditoria = lancamentosManuais
      .filter((item) => !auditoriaManualPorId.has(String(item.id || "")))
      .map((item) => String(item.id || "")).filter(Boolean);
    const auditoriasManuaisSemLancamento = auditoriaManualTodas.rows
      .filter((item) => !lancamentoManualPorId.has(String(item.lancamentoId))
        || jsonCanonico(lancamentoManualPorId.get(String(item.lancamentoId))) !== jsonCanonico(item.lancamento))
      .map((item) => String(item.lancamentoId));
    const eventoMaisRecentePorId = new Map<string, Record<string, any>>();
    for (const evento of eventosManuaisTodas.rows) {
      const id = String(evento.lancamentoId || "");
      if (id && !eventoMaisRecentePorId.has(id)) eventoMaisRecentePorId.set(id, evento);
    }
    const lancamentosComTrilhaInconsistente = todosLancamentosManuais
      .filter((item) => {
        const id = String(item.id || "");
        const evento = eventoMaisRecentePorId.get(id);
        const tipo = item.estornoDe ? "estorno_manual" : "lancamento_manual";
        const sufixo = item.statusManual === "pendente_aprovacao" ? "_pendente"
          : item.statusManual === "aprovado" ? "_aprovado"
            : item.statusManual === "rejeitado" ? "_rejeitado" : "";
        return !evento || evento.evento !== `${tipo}${sufixo}`
          || jsonCanonico(evento.lancamento) !== jsonCanonico(item);
      })
      .map((item) => String(item.id || "")).filter(Boolean);
    const eventosManuaisSemLancamento = [...new Set(eventosManuaisTodas.rows
      .filter((item) => !lancamentoManualPorId.has(String(item.lancamentoId || "")))
      .map((item) => String(item.lancamentoId || "")).filter(Boolean))];
    const conferido = aprovacoesSemLancamento.length === 0 && lancamentosSemAuditoria.length === 0
      && statusContabilizadosSemLancamento.length === 0 && lancamentosManuaisSemAuditoria.length === 0
      && auditoriasManuaisSemLancamento.length === 0 && lancamentosComTrilhaInconsistente.length === 0
      && eventosManuaisSemLancamento.length === 0;
    res.json({ sucesso: true, cnpj, aprovacoes: result.rows, conferenciaIntegridade: {
      status: conferido ? "consistente" : "revisar",
      aprovacoesSemLancamento,
      lancamentosSemAuditoria,
      statusContabilizadosSemLancamento,
      lancamentosManuaisSemAuditoria,
      auditoriasManuaisSemLancamento,
      lancamentosComTrilhaInconsistente,
      eventosManuaisSemLancamento,
    }, lancamentosManuais: auditoriaManualCompleta.rows, lancamentosManuaisSemAuditoria, saldosAbertura: auditoriaSaldosAbertura.rows });
  } catch (error) {
    console.error("Falha ao consultar histórico de aprovações contábeis:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível consultar o histórico persistido." });
  }
}

export async function listarFechamentosContabil(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  if (!cnpjContabilValido(cnpj)) { res.status(400).json({ sucesso: false, motivo: "CNPJ inválido." }); return; }
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  try {
    await prepararAuthContabil();
    const result = await obterBanco().query(`SELECT competencia,login,"fechado_em" AS "fechadoEm",quantidade_lancamentos AS "quantidadeLancamentos",total_debitos::text AS "totalDebitos" FROM contabil_period_closures WHERE cnpj=$1 ORDER BY competencia DESC`, [cnpj]);
    res.json({ sucesso: true, cnpj, fechamentos: result.rows });
  } catch (error) {
    console.error("Falha ao listar fechamentos contábeis:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível consultar os fechamentos persistidos." });
  }
}

export async function fecharCompetenciaContabil(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  const competencia = String(req.body?.competencia || "");
  if (!cnpjContabilValido(cnpj)) { res.status(400).json({ sucesso: false, motivo: "CNPJ inválido." }); return; }
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  if (!sessao.administrador && sessao.memberships.find((item) => item.cnpj === cnpj)?.role === "viewer") { res.status(403).json({ sucesso: false, motivo: "Seu acesso a esta empresa é somente leitura." }); return; }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) { res.status(400).json({ sucesso: false, motivo: "Informe uma competência válida no formato AAAA-MM." }); return; }

  let client: PoolClient | undefined;
  try {
    await prepararAuthContabil();
    client = await obterBanco().connect();
    await client.query("BEGIN");
    const atual = await client.query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [cnpj]);
    if (!atual.rowCount) { await client.query("ROLLBACK"); res.status(404).json({ sucesso: false, motivo: "Workspace da empresa não encontrado no PostgreSQL." }); return; }
    const jaFechado = await client.query("SELECT 1 FROM contabil_period_closures WHERE cnpj=$1 AND competencia=$2", [cnpj, competencia]);
    if (jaFechado.rowCount) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "Esta competência já está fechada." }); return; }
    const payload = atual.rows[0].payload as Record<string, any>;
    const corteHistorico = String(payload.historicoArquivado?.ateCompetencia || "");
    if (corteHistorico && competencia <= corteHistorico) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: `A competência ${competencia} está no histórico guardado (exercícios até ${corteHistorico.slice(0, 4)}), que já fica fechado.` }); return; }
    const contas = Array.isArray(payload.contas) ? payload.contas : [];
    const lancamentos = Array.isArray(payload.lancamentos) ? payload.lancamentos : [];
    const preLancamentos = Array.isArray(payload.preLancamentos) ? payload.preLancamentos : [];
    const pendentes = preLancamentos.filter((item: any) => item?.competencia === competencia && item?.status === "pendente_conferencia");
    const manuaisPendentes = lancamentos.filter((item: any) => item?.statusManual === "pendente_aprovacao"
      && normalizarDataContabil(String(item?.data || ""))?.slice(0, 7) === competencia);
    if (pendentes.length || manuaisPendentes.length) {
      await client.query("ROLLBACK");
      res.status(409).json({ sucesso: false, motivo: `Fechamento bloqueado: ${pendentes.length} pré-lançamento(s) e ${manuaisPendentes.length} lançamento(s) manual(is) aguardam conferência nesta competência.` });
      return;
    }
    const relatorios = gerarRelatoriosContabeis(contas, lancamentos, competencia);
    const invalidosCompetencia = relatorios.invalidos.filter((item: any) => {
      const data = normalizarDataContabil(String(item.data || ""));
      return String(item.competencia || data?.slice(0, 7) || "") === competencia;
    });
    if (invalidosCompetencia.length) {
      await client.query("ROLLBACK");
      res.status(409).json({ sucesso: false, motivo: `Fechamento bloqueado: ${invalidosCompetencia.length} lançamento(s) definitivo(s) desta competência têm inconsistências.` });
      return;
    }
    const saldosSemDataBase = relatorios.saldosIniciaisPendentes;
    if (saldosSemDataBase.length) {
      await client.query("ROLLBACK");
      res.status(409).json({ sucesso: false, motivo: `Fechamento bloqueado: ${saldosSemDataBase.length} saldo(s) inicial(is) têm valor ou competência-base pendente/inconsistente. Confira-os antes de fechar.` });
      return;
    }
    const haDadosNaCompetencia = relatorios.doPeriodo.length > 0
      || relatorios.totalSaldoDevedorCentavos > 0 || relatorios.totalSaldoCredorCentavos > 0;
    if (!haDadosNaCompetencia) {
      await client.query("ROLLBACK");
      res.status(409).json({ sucesso: false, motivo: "Fechamento bloqueado: nenhum movimento ou saldo inicial foi informado para comprovar os dados desta competência." });
      return;
    }
    if (relatorios.totalSaldoDevedorCentavos !== relatorios.totalSaldoCredorCentavos) {
      await client.query("ROLLBACK");
      res.status(409).json({ sucesso: false, motivo: "Fechamento bloqueado: os saldos devedores e credores do balancete não estão iguais. Confira os saldos iniciais e lançamentos antes de fechar." });
      return;
    }
    const totalDebitos = relatorios.totalDebitosCentavos / 100;
    const versao = await client.query("UPDATE contabil_company_workspaces SET version=version+1,updated_at=now() WHERE cnpj=$1 RETURNING version", [cnpj]);
    await client.query("INSERT INTO contabil_period_closures(cnpj,competencia,user_id,login,quantidade_lancamentos,total_debitos) VALUES($1,$2,$3,$4,$5,$6)", [cnpj, competencia, sessao.userId, sessao.login, relatorios.doPeriodo.length, totalDebitos]);
    await client.query("COMMIT");
    res.status(201).json({ sucesso: true, cnpj, competencia, fechadoPor: sessao.login, fechadoEm: new Date().toISOString(), quantidadeLancamentos: relatorios.doPeriodo.length, totalDebitos: totalDebitos.toFixed(2), versao: Number(versao.rows[0].version), persistencia: "postgresql" });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    console.error("Falha ao fechar competência contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível confirmar o fechamento no PostgreSQL." });
  } finally { client?.release(); }
}

export async function lerWorkspaceInternoContabil(cnpj: string): Promise<Record<string, unknown> | null> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  if (!cnpjContabilValido(normalizado)) return null;
  await prepararAuthContabil();
  const row = await obterBanco().query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1", [normalizado]);
  return row.rowCount ? row.rows[0].payload as Record<string, unknown> : null;
}

/**
 * Automático: toda empresa que já está no Contábil (veio do Fiscal, do DP, da migração ou do cadastro manual) e ainda não tem
 * workspace ganha o workspace inicial — plano de contas padrão do Murade + mapeamentos de origem padrão — para o Robô Reconciliador
 * já preparar os pré-lançamentos do Fiscal e do DP. Nunca sobrescreve workspace existente (INSERT ... DO NOTHING).
 * Isolado por escritório: só CNPJ que tem acesso cadastrado (contabil_auth_company_access); o cadastro básico é o do próprio CNPJ.
 * Com `cnpjs`, cria só para esses (ex.: logo depois do robô trazer as empresas do Fiscal).
 */
export async function criarWorkspacesQueFaltamContabil(cnpjs?: string[], agoraIso = new Date().toISOString()): Promise<{ criados: string[]; falhas: string[] }> {
  await prepararAuthContabil();
  const filtro = cnpjs ? [...new Set(cnpjs.map(normalizarCnpjAcesso).filter(cnpjContabilValido))] : null;
  if (filtro && !filtro.length) return { criados: [], falhas: [] };
  const faltando = await obterBanco().query(`
    SELECT DISTINCT a.cnpj, c.dados
    FROM contabil_auth_company_access a
    LEFT JOIN contabil_empresas_compartilhadas c ON c.cnpj=a.cnpj
    WHERE NOT EXISTS (SELECT 1 FROM contabil_company_workspaces w WHERE w.cnpj=a.cnpj)
      AND ($1::text[] IS NULL OR a.cnpj=ANY($1::text[]))
    ORDER BY a.cnpj
  `, [filtro]);
  // Empresa ainda não ativada no Contábil não ganha workspace nem entra na reconciliação (ganha quando for ativada).
  faltando.rows = await soAtivas(consultaAtendimento, 'contabil', faltando.rows);
  const criados: string[] = []; const falhas: string[] = [];
  for (const row of faltando.rows) {
    const cnpj = normalizarCnpjAcesso(row.cnpj);
    if (!cnpjContabilValido(cnpj)) continue;
    try {
      const payload = montarWorkspaceInicialContabil(empresaInicialDoCadastro(cnpj, row.dados as Record<string, unknown> | null), agoraIso);
      if (!workspaceValido(payload)) { falhas.push(cnpj); continue; }
      const r = await obterBanco().query("INSERT INTO contabil_company_workspaces(cnpj,payload,version) VALUES($1,$2::jsonb,1) ON CONFLICT(cnpj) DO NOTHING RETURNING cnpj", [cnpj, JSON.stringify(payload)]);
      if (r.rowCount) criados.push(cnpj);
    } catch (error) {
      falhas.push(cnpj);
      console.error(`[Rumvex Contábil] Falha ao criar o workspace inicial do CNPJ ${cnpj}:`, error);
    }
  }
  return { criados, falhas };
}

/** Painel "prontos para conferir": por empresa do escritório, quantos pré-lançamentos aguardam conferência e se a empresa já tem workspace. Só leitura. */
export async function resumoPreLancamentosPorEmpresaContabil(cnpjs: string[]): Promise<Array<{ cnpj: string; nome: string; temWorkspace: boolean; pendentes: number; contabilizados: number; ultimoPreparo: string | null }>> {
  await prepararAuthContabil();
  const lista = [...new Set(cnpjs.map(normalizarCnpjAcesso).filter(cnpjContabilValido))];
  if (!lista.length) return [];
  const r = await obterBanco().query(`
    SELECT x.cnpj,
      COALESCE(w.payload->'empresa'->>'razaoSocial', c.dados->>'razaoSocial', '') AS nome,
      (w.cnpj IS NOT NULL) AS tem_workspace,
      COALESCE((SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.payload->'preLancamentos')='array' THEN w.payload->'preLancamentos' ELSE '[]'::jsonb END) p WHERE p->>'status'='pendente_conferencia'),0)::int AS pendentes,
      COALESCE((SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.payload->'preLancamentos')='array' THEN w.payload->'preLancamentos' ELSE '[]'::jsonb END) p WHERE p->>'status'='contabilizado'),0)::int AS contabilizados,
      (SELECT max(p->>'criadoEm') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.payload->'preLancamentos')='array' THEN w.payload->'preLancamentos' ELSE '[]'::jsonb END) p) AS ultimo
    FROM unnest($1::text[]) AS x(cnpj)
    LEFT JOIN contabil_company_workspaces w ON w.cnpj=x.cnpj
    LEFT JOIN contabil_empresas_compartilhadas c ON c.cnpj=x.cnpj
    ORDER BY 2, 1
  `, [lista]);
  return r.rows.map((row) => ({ cnpj: String(row.cnpj), nome: String(row.nome || ""), temWorkspace: row.tem_workspace === true, pendentes: Number(row.pendentes) || 0, contabilizados: Number(row.contabilizados) || 0, ultimoPreparo: row.ultimo ? String(row.ultimo) : null }));
}

/** As 7 origens básicas (notas e folha): sem elas a empresa precisa de mapeamento manual (o plano não bate com o padrão). */
export const ORIGENS_BASICAS_CONTABIL = ["fiscal_entrada", "fiscal_saida", "dp_folha_bruta", "dp_descontos_inss", "dp_inss_patronal", "dp_descontos_irrf", "dp_fgts"];

/**
 * Empresas em que falta alguma das origens informadas (comparação por ORIGEM, não por quantidade de mapeamentos).
 * Padrão: as que o robô sabe mapear sozinho, inclusive DAS do Simples e as acrescentadas depois (salário-família, faltas).
 */
export async function listarCnpjsComOrigensSemMapeamentoContabil(origens: readonly string[] = ORIGENS_COM_MAPEAMENTO_PADRAO): Promise<string[]> {
  await prepararAuthContabil();
  const result = await obterBanco().query(`
    SELECT cnpj
    FROM contabil_company_workspaces
    WHERE NOT (CASE WHEN jsonb_typeof(payload->'mapeamentosOrigem')='array'
      THEN (SELECT COALESCE(array_agg(m->>'origem'), '{}'::text[]) FROM jsonb_array_elements(payload->'mapeamentosOrigem') m) @> $1::text[]
      ELSE false END)
    ORDER BY updated_at DESC
  `, [[...origens]]);
  return soAtivas(consultaAtendimento, 'contabil', result.rows.map((row) => String(row.cnpj)));
}

/**
 * Automático: preenche, com as contas do plano padrão, SÓ as origens ainda sem mapeamento, e SÓ quando código e descrição da conta batem com o plano da empresa.
 * Nunca altera mapeamento existente. Os lançamentos continuam como pré-lançamento "pendente de conferência" até a contadora contabilizar.
 */
export async function aplicarMapeamentosPadraoContabil(cnpj: string, agoraIso = new Date().toISOString()): Promise<number> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  if (!cnpjContabilValido(normalizado)) return 0;
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [normalizado]);
    if (!result.rowCount) { await client.query("COMMIT"); return 0; }
    const payload = result.rows[0].payload as Record<string, unknown>;
    const contasAtuais = Array.isArray(payload.contas) ? payload.contas as Array<Record<string, unknown>> : [];
    // Plano antigo do modelo padrão sem as contas do DAS: só ACRESCENTA as que faltam (nunca altera conta existente).
    const contasNovas = contasDasParaCompletar(contasAtuais);
    const contas = contasNovas.length ? ordenarContasPorSequenciaNumerica([...contasAtuais, ...contasNovas] as any) as unknown as Array<Record<string, unknown>> : contasAtuais;
    const mapeamentos = Array.isArray(payload.mapeamentosOrigem) ? payload.mapeamentosOrigem as Array<Record<string, unknown>> : [];
    const novos = sugerirMapeamentosPadrao(contas, mapeamentos, agoraIso);
    if (!novos.length) { await client.query("COMMIT"); return 0; }
    const novoPayload = { ...payload, ...(contasNovas.length ? { contas } : {}), mapeamentosOrigem: [...mapeamentos, ...novos] };
    if (!workspaceValido(novoPayload)) { await client.query("ROLLBACK"); return 0; }
    await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1", [normalizado, JSON.stringify(novoPayload)]);
    await client.query("COMMIT");
    return novos.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listarCnpjsComMapeamentoContabil(): Promise<string[]> {
  await prepararAuthContabil();
  const result = await obterBanco().query(`
    SELECT cnpj
    FROM contabil_company_workspaces
    WHERE CASE WHEN jsonb_typeof(payload->'mapeamentosOrigem')='array'
      THEN jsonb_array_length(payload->'mapeamentosOrigem') > 0 ELSE false END
    ORDER BY updated_at DESC
  `);
  // Empresa ainda não ativada no Contábil: o Robô Reconciliador não prepara pré-lançamento (as notas ficam guardadas para quando ativar).
  return soAtivas(consultaAtendimento, 'contabil', result.rows.map((row) => String(row.cnpj)));
}

export class ErroAlteracaoWorkspace extends Error {
  constructor(public status: number, message: string) { super(message); this.name = "ErroAlteracaoWorkspace"; }
}

/**
 * Altera o workspace de UMA empresa no servidor, numa transação (trava por CNPJ, mesma validação do salvar).
 * Usado pelas rotas novas (lançamento com várias partidas, lançamento padrão, encerramento, livro caixa, conciliação),
 * pela Agente (que chama essas rotas) e pelos robôs. Competência fechada nunca muda. `alterar` devolve payload null quando não há nada a gravar.
 * Com `autor`, cada lançamento manual novo fica registrado na trilha (contabil_manual_journal_events) como "pendente".
 */
export async function alterarWorkspaceNoServidorContabil<T>(
  cnpj: string,
  alterar: (payload: Record<string, any>, ctx: { fechadas: Set<string> }) => { payload: Record<string, any> | null; resultado: T },
  autor?: { userId: string; login: string },
): Promise<{ resultado: T; dados: Record<string, any> | null; versao: number | null; atualizadoEm: string | null }> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  if (!cnpjContabilValido(normalizado)) throw new ErroAlteracaoWorkspace(400, "CNPJ inválido.");
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [normalizado]);
    const atual = await client.query("SELECT payload,version FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [normalizado]);
    if (!atual.rowCount) throw new ErroAlteracaoWorkspace(404, "Esta empresa ainda não tem dados contábeis salvos.");
    const payload = atual.rows[0].payload as Record<string, any>;
    const fechadas = new Set((await client.query("SELECT competencia FROM contabil_period_closures WHERE cnpj=$1", [normalizado])).rows.map((row) => String(row.competencia)));
    const { payload: novo, resultado } = alterar(JSON.parse(JSON.stringify(payload)), { fechadas });
    if (!novo) { await client.query("COMMIT"); return { resultado, dados: null, versao: Number(atual.rows[0].version), atualizadoEm: null }; }
    if (!workspaceValido(novo)) throw new ErroAlteracaoWorkspace(422, "O resultado não passou na validação do workspace; nada foi gravado.");
    for (const competencia of fechadas) {
      if (jsonCanonico(dadosCompetencia(payload, competencia)) !== jsonCanonico(dadosCompetencia(novo, competencia))) {
        throw new ErroAlteracaoWorkspace(409, `A competência ${competencia} está fechada; nada foi gravado.`);
      }
    }
    if (autor) {
      const antigos = new Set((Array.isArray(payload.lancamentos) ? payload.lancamentos : []).map((item: any) => String(item?.id || "")));
      for (const item of (Array.isArray(novo.lancamentos) ? novo.lancamentos : []) as Array<Record<string, any>>) {
        if (antigos.has(String(item.id || "")) || item.statusManual !== "pendente_aprovacao") continue;
        await client.query(`
          INSERT INTO contabil_manual_journal_events(cnpj,lancamento_id,evento,user_id,login,lancamento)
          VALUES($1,$2,$3,$4,$5,$6::jsonb)
        `, [normalizado, String(item.id), item.estornoDe ? "estorno_manual_pendente" : "lancamento_manual_pendente", autor.userId, autor.login, JSON.stringify(item)]);
      }
    }
    const r = await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1 RETURNING version,updated_at", [normalizado, JSON.stringify(novo)]);
    await client.query("COMMIT");
    return { resultado, dados: novo, versao: Number(r.rows[0].version), atualizadoEm: new Date(r.rows[0].updated_at).toISOString() };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Lista CNPJ e workspace de todas as empresas, em lotes (robôs). Só leitura. */
export async function* percorrerWorkspacesContabil(lote = 25): AsyncGenerator<{ cnpj: string; payload: Record<string, any> }> {
  await prepararAuthContabil();
  let deslocamento = 0;
  for (;;) {
    const r = await obterBanco().query("SELECT cnpj, payload FROM contabil_company_workspaces ORDER BY cnpj LIMIT $1 OFFSET $2", [lote, deslocamento]);
    const ativas = new Set(await soAtivas(consultaAtendimento, 'contabil', r.rows.map((row) => String(row.cnpj)))); // não ativada no Contábil: os robôs pulam
    for (const row of r.rows) if (ativas.has(String(row.cnpj))) yield { cnpj: String(row.cnpj), payload: (row.payload || {}) as Record<string, any> };
    if (r.rows.length < lote) break;
    deslocamento += r.rows.length;
  }
}

/** Atomically stores generated drafts while preserving finalized entries and user workspace changes. */
export async function mesclarRascunhosAutomaticosContabil(
  cnpj: string,
  candidatos: RascunhoAutomaticoContabil[],
): Promise<{ criados: number; atualizados: number }> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  if (!cnpjContabilValido(normalizado) || candidatos.length === 0) return { criados: 0, atualizados: 0 };
  if (candidatos.length > 700) throw new Error("Lote automático de rascunhos excede o limite permitido.");
  await prepararAuthContabil();

  const client = await obterBanco().connect();
  let criados = 0;
  let atualizados = 0;
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [normalizado]);
    if (!result.rowCount) { await client.query("COMMIT"); return { criados: 0, atualizados: 0 }; }

    const payload = result.rows[0].payload as Record<string, unknown>;
    const mapeamentos = Array.isArray(payload.mapeamentosOrigem) ? payload.mapeamentosOrigem as Array<Record<string, unknown>> : [];
    const lancamentos = Array.isArray(payload.lancamentos) ? payload.lancamentos as Array<Record<string, unknown>> : [];
    const existentes = Array.isArray(payload.preLancamentos) ? payload.preLancamentos as Array<Record<string, unknown>> : [];
    const atualizadosWorkspace = [...existentes];
    const fechados = new Set((await client.query("SELECT competencia FROM contabil_period_closures WHERE cnpj=$1", [normalizado])).rows.map((row) => String(row.competencia)));
    // De-para do sistema anterior (fornecedor/CFOP → conta): a mesma regra de quem gerou o rascunho.
    const regrasIntegracao = await lerRegrasIntegracaoFiscal((sql, params) => client.query(sql, params as any[]), normalizado);

    for (const candidato of candidatos) {
      const referencia = candidato.referenciaOrigem;
      if (!referencia.startsWith(`DP:${normalizado}:`) && !referencia.startsWith(`FISCAL:${normalizado}:`)) continue;
      if (fechados.has(candidato.competencia)) continue;
      // Exercício guardado no histórico: está encerrado, o robô não prepara rascunho nele.
      const corteHistorico = String((payload.historicoArquivado as Record<string, unknown> | undefined)?.ateCompetencia || "");
      if (corteHistorico && candidato.competencia <= corteHistorico) continue;
      if (lancamentos.some((item) => item.documentoRef === referencia || item.id === referencia)) continue;
      const campoOrigem = origemDaReferencia(referencia)?.id ?? "";
      const mapeamento = mapeamentos.find((item) => item.origem === campoOrigem);
      // Mesma regra de contas de quem gerou (NFC-e no Caixa, NFS-e na receita de serviços): antes só o par do mapeamento passava e a NFC-e sumia.
      if (!contasDoRascunhoConferem(candidato, mapeamento, Array.isArray(payload.contas) ? payload.contas as Array<Record<string, unknown>> : [], regrasIntegracao)) continue;

      const indice = atualizadosWorkspace.findIndex((item) => item.referenciaOrigem === referencia);
      const existente = indice < 0 ? undefined : atualizadosWorkspace[indice];
      if (existente?.status === "contabilizado") continue;
      const draft = {
        ...candidato,
        criadoEm: typeof existente?.criadoEm === "string" ? existente.criadoEm : candidato.criadoEm,
        status: "pendente_conferencia" as const,
        geradoAutomaticamente: true as const,
      };
      if (existente && existente.data === draft.data && existente.competencia === draft.competencia
        && existente.origem === draft.origem && existente.contaDebitoCodigo === draft.contaDebitoCodigo
        && existente.contaCreditoCodigo === draft.contaCreditoCodigo && existente.valor === draft.valor
        && existente.historico === draft.historico) continue;
      if (indice < 0) {
        atualizadosWorkspace.push(draft);
        criados += 1;
      } else {
        atualizadosWorkspace[indice] = draft;
        atualizados += 1;
      }
    }

    if (criados || atualizados) {
      const novoPayload = { ...payload, preLancamentos: atualizadosWorkspace };
      if (!workspaceValido(novoPayload)) throw new Error("Workspace inválido ao salvar os rascunhos automáticos; nenhum lançamento foi criado.");
      await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1", [normalizado, JSON.stringify(novoPayload)]);
    }
    await client.query("COMMIT");
    return { criados, atualizados };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// ===== Nota que deixou de valer depois de virar pré-lançamento (cancelada, substituída, denegada, inutilizada) =====
// Regra do dono (23/11/2026): o pré-lançamento AUTOMÁTICO ainda pendente sai; o que já foi contabilizado NUNCA é estornado sozinho —
// vira alerta vermelho ao contador com o estorno sugerido (contas invertidas, mesmo valor). O alerta some sozinho quando o estorno
// aparece nos lançamentos ou quando o lançamento é retirado; o contador também pode marcar como resolvido.

export type NotaSemValorEntrada = { referencia: string; rotulo: string; numero: string; valor: number; competencia: string; motivo: string; tipo: "Entrada" | "Saída" };
export type AlertaNotaSemValor = {
  cnpj: string; referencia: string; rotulo: string; numero: string; motivo: string; valor: number; competencia: string;
  contaDebito: string; contaCredito: string; historicoOriginal: string; dataLancamento: string; criadoEm: string;
  estornoSugerido: { data: string; contaDebito: string; contaCredito: string; valor: number; historico: string; competenciaFechada: boolean };
};

let tabelaAlertasNotaSemValorPronta = false;
async function prepararTabelaAlertasNotaSemValor(client: { query: (sql: string, params?: unknown[]) => Promise<any> }): Promise<void> {
  if (tabelaAlertasNotaSemValorPronta) return;
  await client.query(`CREATE TABLE IF NOT EXISTS contabil_alertas_nota_sem_valor (
    cnpj text NOT NULL, referencia text NOT NULL, rotulo text NOT NULL DEFAULT '', numero text NOT NULL DEFAULT '', motivo text NOT NULL DEFAULT '',
    valor numeric(16,2) NOT NULL DEFAULT 0, competencia text NOT NULL DEFAULT '', conta_debito text NOT NULL DEFAULT '', conta_credito text NOT NULL DEFAULT '',
    historico_original text NOT NULL DEFAULT '', data_lancamento text NOT NULL DEFAULT '', criado_em timestamptz NOT NULL DEFAULT now(),
    resolvido_em timestamptz, resolvido_por text, resolucao text, PRIMARY KEY (cnpj, referencia))`);
  tabelaAlertasNotaSemValorPronta = true;
}

/** Regra pura: o lançamento já tem estorno? (referência ESTORNO:<ref> ou contas invertidas, mesmo valor e o documento no histórico). */
export function estornoJaFeito(original: { contaDebitoCodigo: string; contaCreditoCodigo: string; valor: number; referencia: string }, lancamentos: Array<Record<string, any>>): boolean {
  const doc = original.referencia.split(":").slice(4).join(":");
  return lancamentos.some((l) => l?.documentoRef === `ESTORNO:${original.referencia}` || l?.id === `ESTORNO:${original.referencia}`
    || (String(l?.contaDebitoCodigo) === original.contaCreditoCodigo && String(l?.contaCreditoCodigo) === original.contaDebitoCodigo
      && Math.round(Number(l?.valor) * 100) === Math.round(original.valor * 100) && !!doc && String(l?.historico || "").includes(doc)));
}

/**
 * Tira do workspace o pré-lançamento automático pendente de nota sem valor e abre/fecha os alertas dos já contabilizados.
 * Só mexe no próprio CNPJ. Nunca cria nem apaga lançamento definitivo.
 */
export async function tratarNotasSemValorContabil(cnpj: string, notas: NotaSemValorEntrada[]): Promise<{ retirados: number; alertasAbertos: number; alertasNovos: number; alertasResolvidos: number }> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  const vazio = { retirados: 0, alertasAbertos: 0, alertasNovos: 0, alertasResolvidos: 0 };
  if (!cnpjContabilValido(normalizado)) return vazio;
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try {
    await prepararTabelaAlertasNotaSemValor(client);
    await client.query("BEGIN");
    const w = await client.query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [normalizado]);
    if (!w.rowCount) { await client.query("COMMIT"); return vazio; }
    const payload = w.rows[0].payload as Record<string, any>;
    const pre = Array.isArray(payload.preLancamentos) ? payload.preLancamentos as Array<Record<string, any>> : [];
    const lancamentos = Array.isArray(payload.lancamentos) ? payload.lancamentos as Array<Record<string, any>> : [];
    const porRef = new Map(notas.filter((n) => n.referencia.startsWith(`FISCAL:${normalizado}:`)).map((n) => [n.referencia, n]));
    let retirados = 0, alertasNovos = 0, alertasResolvidos = 0;

    const restantes = pre.filter((item) => {
      const sai = porRef.has(String(item?.referenciaOrigem)) && item?.status === "pendente_conferencia" && item?.geradoAutomaticamente === true;
      if (sai) retirados += 1;
      return !sai;
    });
    if (retirados) {
      const novoPayload = { ...payload, preLancamentos: restantes };
      if (!workspaceValido(novoPayload)) throw new Error("Workspace inválido ao retirar pré-lançamentos de notas sem valor; nada foi alterado.");
      await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1", [normalizado, JSON.stringify(novoPayload)]);
    }

    // Já contabilizado (lançamento definitivo com a referência da nota): alerta vermelho, sem estornar.
    for (const [referencia, nota] of porRef) {
      const lanc = lancamentos.find((l) => l?.documentoRef === referencia || l?.id === referencia);
      if (!lanc) continue;
      const original = { contaDebitoCodigo: String(lanc.contaDebitoCodigo), contaCreditoCodigo: String(lanc.contaCreditoCodigo), valor: Number(lanc.valor) || 0, referencia };
      if (estornoJaFeito(original, lancamentos)) continue;
      const r = await client.query(`INSERT INTO contabil_alertas_nota_sem_valor (cnpj,referencia,rotulo,numero,motivo,valor,competencia,conta_debito,conta_credito,historico_original,data_lancamento)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (cnpj,referencia) DO UPDATE SET motivo=EXCLUDED.motivo, valor=EXCLUDED.valor, conta_debito=EXCLUDED.conta_debito, conta_credito=EXCLUDED.conta_credito,
          resolvido_em=NULL, resolvido_por=NULL, resolucao=NULL
        WHERE contabil_alertas_nota_sem_valor.resolvido_em IS NOT NULL AND contabil_alertas_nota_sem_valor.resolucao <> 'marcado pelo contador'
        RETURNING (xmax = 0) AS novo`,
        [normalizado, referencia, nota.rotulo, nota.numero, nota.motivo, original.valor, String(lanc.competencia || nota.competencia), original.contaDebitoCodigo, original.contaCreditoCodigo, String(lanc.historico || "").slice(0, 400), String(lanc.data || "")]);
      if (r.rowCount) alertasNovos += 1;
    }

    // Fecha sozinho o alerta cujo estorno já existe ou cujo lançamento saiu.
    const abertos = await client.query("SELECT referencia, conta_debito, conta_credito, valor FROM contabil_alertas_nota_sem_valor WHERE cnpj=$1 AND resolvido_em IS NULL", [normalizado]);
    for (const a of abertos.rows) {
      const ref = String(a.referencia);
      const aindaLancado = lancamentos.some((l) => l?.documentoRef === ref || l?.id === ref);
      const feito = aindaLancado && estornoJaFeito({ contaDebitoCodigo: String(a.conta_debito), contaCreditoCodigo: String(a.conta_credito), valor: Number(a.valor), referencia: ref }, lancamentos);
      if (!aindaLancado || feito) {
        await client.query("UPDATE contabil_alertas_nota_sem_valor SET resolvido_em=now(), resolvido_por='Robô Conferidor das Origens', resolucao=$3 WHERE cnpj=$1 AND referencia=$2",
          [normalizado, ref, feito ? "estorno encontrado nos lançamentos" : "lançamento retirado"]);
        alertasResolvidos += 1;
      }
    }
    const total = await client.query("SELECT count(*)::int AS n FROM contabil_alertas_nota_sem_valor WHERE cnpj=$1 AND resolvido_em IS NULL", [normalizado]);
    await client.query("COMMIT");
    return { retirados, alertasAbertos: Number(total.rows[0]?.n) || 0, alertasNovos, alertasResolvidos };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Completa o plano de contas da empresa com o plano padrão — só acrescenta (utils/completarPlanoPadrao.ts explica as travas).
 * automatico=true (robô): só em plano provisório (menos de 100 contas e nenhum lançamento definitivo). Clique da pessoa: qualquer plano.
 */
export async function completarPlanoPadraoContabil(cnpj: string, automatico: boolean): Promise<{ acrescentadas: number; gruposForaDoPadrao: string[]; motivo?: string }> {
  const normalizado = normalizarCnpjAcesso(cnpj);
  if (!cnpjContabilValido(normalizado)) return { acrescentadas: 0, gruposForaDoPadrao: [], motivo: "CNPJ inválido." };
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try {
    await client.query("BEGIN");
    const w = await client.query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [normalizado]);
    if (!w.rowCount) { await client.query("ROLLBACK"); return { acrescentadas: 0, gruposForaDoPadrao: [], motivo: "A empresa ainda não foi aberta no Contábil." }; }
    const payload = w.rows[0].payload as Record<string, any>;
    const contas = Array.isArray(payload.contas) ? payload.contas : [];
    const lancamentos = Array.isArray(payload.lancamentos) ? payload.lancamentos : [];
    if (automatico && !podeCompletarSozinho(contas.length, lancamentos.length)) { await client.query("ROLLBACK"); return { acrescentadas: 0, gruposForaDoPadrao: [], motivo: "Plano com lançamentos ou já completo: só completo com o clique da contadora." }; }
    const r = contasParaCompletarPlano(contas);
    if (!r.acrescentar.length) { await client.query("ROLLBACK"); return { acrescentadas: 0, gruposForaDoPadrao: r.gruposForaDoPadrao }; }
    const novoPayload = { ...payload, contas: ordenarContasPorSequenciaNumerica([...contas, ...r.acrescentar]) };
    if (!workspaceValido(novoPayload)) throw new Error("O plano completado não passou na validação; nada foi alterado.");
    await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1", [normalizado, JSON.stringify(novoPayload)]);
    await client.query("COMMIT");
    return { acrescentadas: r.acrescentar.length, gruposForaDoPadrao: r.gruposForaDoPadrao };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

/** Alertas abertos das empresas pedidas (a rota passa só as da sessão), com o estorno sugerido. */
export async function listarAlertasNotaSemValorContabil(cnpjs: string[]): Promise<AlertaNotaSemValor[]> {
  if (!cnpjs.length) return [];
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try {
    await prepararTabelaAlertasNotaSemValor(client);
    const r = await client.query(`SELECT a.*, EXISTS (SELECT 1 FROM contabil_period_closures f WHERE f.cnpj=a.cnpj AND f.competencia=a.competencia) AS fechada
      FROM contabil_alertas_nota_sem_valor a WHERE a.cnpj = ANY($1::text[]) AND a.resolvido_em IS NULL ORDER BY a.cnpj, a.competencia, a.referencia LIMIT 2000`, [cnpjs]);
    const hoje = new Date().toISOString().slice(0, 10);
    return r.rows.map((x: any) => {
      const valor = Number(x.valor) || 0;
      const fechada = x.fechada === true;
      const doc = String(x.referencia).split(":").slice(4).join(":");
      return {
        cnpj: String(x.cnpj).trim(), referencia: String(x.referencia), rotulo: String(x.rotulo), numero: String(x.numero), motivo: String(x.motivo), valor,
        competencia: String(x.competencia), contaDebito: String(x.conta_debito), contaCredito: String(x.conta_credito), historicoOriginal: String(x.historico_original),
        dataLancamento: String(x.data_lancamento), criadoEm: new Date(x.criado_em).toISOString(),
        estornoSugerido: {
          // Mês aberto: estorno na mesma data do lançamento. Mês fechado não recebe lançamento: estorno na data de hoje.
          data: fechada || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.data_lancamento)) ? hoje : String(x.data_lancamento),
          contaDebito: String(x.conta_credito), contaCredito: String(x.conta_debito), valor,
          historico: `Estorno — ${x.rotulo || "nota"}${x.numero ? ` nº ${x.numero}` : ""} ${x.motivo} (${doc})`,
          competenciaFechada: fechada,
        },
      };
    });
  } finally { client.release(); }
}

/** O contador marca o alerta como resolvido (ex.: estornou com outro histórico). Só do CNPJ da sessão; nada é lançado. */
export async function resolverAlertaNotaSemValorContabil(cnpj: string, referencia: string, login: string): Promise<boolean> {
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try {
    await prepararTabelaAlertasNotaSemValor(client);
    const r = await client.query("UPDATE contabil_alertas_nota_sem_valor SET resolvido_em=now(), resolvido_por=$3, resolucao='marcado pelo contador' WHERE cnpj=$1 AND referencia=$2 AND resolvido_em IS NULL", [cnpj, referencia, login.slice(0, 120)]);
    return (r.rowCount ?? 0) > 0;
  } finally { client.release(); }
}

/** Exclusão da empresa: some junto (o CNPJ fica livre para novo cadastro). */
export async function apagarAlertasNotaSemValorContabil(cnpj: string): Promise<void> {
  await prepararAuthContabil();
  const client = await obterBanco().connect();
  try { await prepararTabelaAlertasNotaSemValor(client); await client.query("DELETE FROM contabil_alertas_nota_sem_valor WHERE cnpj=$1", [cnpj]); } finally { client.release(); }
}

export async function lerWorkspaceContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  try {
    const row = await obterBanco().query("SELECT payload,updated_at,version FROM contabil_company_workspaces WHERE cnpj=$1", [cnpj]);
    res.setHeader("Cache-Control", "no-store");
    if (!row.rowCount) { res.json({ sucesso: true, cnpj, dados: null, atualizadoEm: null, versao: null }); return; }
    res.json({ sucesso: true, cnpj, dados: row.rows[0].payload, atualizadoEm: new Date(row.rows[0].updated_at).toISOString(), versao: Number(row.rows[0].version) });
  } catch (error) {
    console.error("Falha ao ler dados persistidos da empresa no Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível carregar os dados persistentes desta empresa." });
  }
}

export async function listarWorkspacesContabil(req: Request, res: Response): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  if (!sessao?.cnpjs.length) { res.status(403).json({ sucesso: false, motivo: "Nenhuma empresa está autorizada nesta sessão." }); return; }
  try {
    const result = await obterBanco().query("SELECT cnpj,payload->'empresa' AS empresa,updated_at FROM contabil_company_workspaces WHERE cnpj=ANY($1::text[]) ORDER BY cnpj", [sessao.cnpjs]);
    const comWorkspace = new Set<string>(result.rows.map((row) => String(row.cnpj)));
    const faltando = sessao.cnpjs.filter((c) => !comWorkspace.has(c));
    const compartilhadas = faltando.length ? await obterBanco().query("SELECT cnpj,dados FROM contabil_empresas_compartilhadas WHERE cnpj=ANY($1::text[]) ORDER BY cnpj", [faltando]) : { rows: [] as any[] };
    const itens = [
      ...result.rows.map((row) => ({ ...row.empresa, cnpj: row.cnpj, certificadoAtivo: false, certificadoNomeArquivo: undefined, workspaceAtualizadoEm: new Date(row.updated_at).toISOString() })),
      ...compartilhadas.rows.map((row) => ({ ...(row.dados as Record<string, unknown>), cnpj: row.cnpj, certificadoAtivo: false })),
    ].sort((a: any, b: any) => String(a.razaoSocial || a.cnpj).localeCompare(String(b.razaoSocial || b.cnpj), "pt-BR"));
    // Marca de atendimento (28/11/2026): a tela separa as "ainda não ativadas no Contábil" num bloco recolhido.
    const marcas = await marcasDe(consultaAtendimento, 'contabil', itens.map((e: any) => String(e.cnpj))).catch(() => new Map());
    const comMarca = itens.map((e: any) => ({ ...e, atendimentoContabil: marcas.get(normalizarCnpjAcesso(e.cnpj))?.situacao === 'disponivel' ? 'disponivel' : 'ativa' }));
    const semDados = sessao.cnpjs.filter((c) => !comMarca.some((e: any) => normalizarCnpjAcesso(e.cnpj) === c) && marcas.get(c)?.situacao === 'disponivel');
    res.setHeader("Cache-Control", "no-store");
    res.json({ sucesso: true, empresas: [...comMarca, ...semDados.map((cnpj) => ({ cnpj, atendimentoContabil: 'disponivel' }))] });
  } catch (error) {
    console.error("Falha ao listar empresas autorizadas do Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível carregar a lista de empresas persistida." });
  }
}

/**
 * No salvar do navegador: junta o marcador do histórico gravado (o navegador não manda), confere que o saldo transportado não mudou e
 * que nada novo caiu num exercício guardado. Rascunho automático de exercício guardado (preparado no salvar dos mapeamentos) sai.
 * Devolve o motivo da recusa ou null.
 */
export function conferirHistoricoNoSalvar(atual: Record<string, unknown>, ...novos: Array<Record<string, unknown> | undefined>): string | null {
  const marcador = atual.historicoArquivado as Record<string, unknown> | undefined;
  const transportes = (p: Record<string, unknown>) => (Array.isArray(p.lancamentos) ? p.lancamentos as Array<Record<string, unknown>> : []).filter((l) => l && l.transporteHistorico !== undefined);
  const esperado = jsonCanonico(transportes(atual));
  for (const novo of novos) {
    if (!novo || typeof novo !== "object") continue;
    if (marcador) novo.historicoArquivado = marcador; else delete novo.historicoArquivado;
    if (jsonCanonico(transportes(novo)) !== esperado) return "O saldo transportado do histórico guardado é gravado só pelo sistema e não pode ser alterado. Atualize a empresa e tente de novo.";
    if (!marcador) continue;
    const idsTransporte = new Set(transportes(novo).map((l) => String(l.id)));
    if ((Array.isArray(novo.lancamentos) ? novo.lancamentos as Array<Record<string, unknown>> : []).some((l) => l && l.estornoDe !== undefined && idsTransporte.has(String(l.estornoDe)))) return "O saldo transportado do histórico guardado não se estorna. Para mudar um exercício guardado, traga-o de volta (Exercício consultado › Trazer de volta).";
    const ate = String(marcador.ateCompetencia);
    if (Array.isArray(novo.preLancamentos)) novo.preLancamentos = (novo.preLancamentos as Array<Record<string, unknown>>).filter((p) => !(String(p?.competencia || "") <= ate && p?.geradoAutomaticamente === true && p?.status === "pendente_conferencia"));
    if (!historicoDoWorkspaceValido(novo)) return `Os exercícios até ${ate.slice(0, 4)} estão guardados no histórico e ficam fechados: não dá para lançar nem preparar rascunho com data até 31/12/${ate.slice(0, 4)}. Use uma data dos exercícios em aberto.`;
    // O saldo transportado vale para as contas como estão: conta com saldo transportado continua analítica, e o saldo inicial
    // (competência de abertura) não pode passar a cair dentro do histórico guardado.
    const contasNovas = new Map((Array.isArray(novo.contas) ? novo.contas as Array<Record<string, any>> : []).map((c) => [String(c?.codigo || ""), c]));
    for (const t of transportes(novo)) for (const k of [String(t.contaDebitoCodigo), String(t.contaCreditoCodigo)]) {
      if (contasNovas.get(k)?.tipo !== "analitica") return `A conta ${k} tem saldo transportado do histórico guardado: ela não pode ser excluída nem virar sintética.`;
    }
    const contasAtuais = new Map((Array.isArray(atual.contas) ? atual.contas as Array<Record<string, any>> : []).map((c) => [String(c?.codigo || ""), c]));
    for (const k of new Set([...contasAtuais.keys(), ...contasNovas.keys()])) {
      const a = baseAberturaConta(contasAtuais.get(k)); const b = baseAberturaConta(contasNovas.get(k));
      if (a !== b && ((a && a <= ate) || (b && b <= ate))) return `O saldo inicial da conta ${k} ficaria numa competência dos exercícios guardados no histórico (até ${ate.slice(0, 4)}). Informe o saldo inicial num exercício em aberto.`;
    }
  }
  return null;
}

export async function salvarWorkspaceContabil(req: Request, res: Response, opcoes: { dadosPropostosPeloCliente?: unknown; permitirRascunhosServidor?: boolean } = {}): Promise<void> {
  const sessao = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
  const cnpj = normalizarCnpjAcesso(req.params.cnpj);
  if (!sessao || !sessao.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: "Empresa fora do seu acesso." }); return; }
  if (!sessao.administrador && sessao.memberships.find((item) => item.cnpj === cnpj)?.role === 'viewer') { res.status(403).json({ sucesso: false, motivo: "Seu acesso a esta empresa é somente leitura." }); return; }
  if (!workspaceValido(req.body?.dados, { historicoConferidoDepois: true })) { res.status(422).json({ sucesso: false, motivo: "Workspace inválido, acima do limite ou contendo campos não permitidos." }); return; }
  const cnpjDados = normalizarCnpjAcesso((req.body.dados as any).empresa?.cnpj);
  if (cnpjDados && cnpjDados !== cnpj) { res.status(422).json({ sucesso: false, motivo: "Os dados da empresa não correspondem ao CNPJ autorizado." }); return; }
  if (Array.isArray((req.body.dados as any).preLancamentos) && (req.body.dados as any).preLancamentos.some((item: any) => {
    const referencia = String(item?.referenciaOrigem || "");
    return !referencia.startsWith(`DP:${cnpj}:`) && !referencia.startsWith(`FISCAL:${cnpj}:`);
  })) {
    res.status(422).json({ sucesso: false, motivo: "Um pré-lançamento não pertence ao CNPJ autorizado." }); return;
  }
  const versaoAnterior = req.body?.versaoAnterior;
  if (versaoAnterior !== null && (!Number.isSafeInteger(versaoAnterior) || versaoAnterior < 1)) {
    res.status(400).json({ sucesso: false, motivo: "Informe a versão atual do workspace antes de salvar." }); return;
  }
  let client: PoolClient | null = null;
  try {
    await prepararAuthContabil();
    client = await obterBanco().connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [cnpj]);
    const atual = await client.query("SELECT payload,version FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [cnpj]);
    const payloadAtual = atual.rowCount ? atual.rows[0].payload as Record<string, unknown> : {};
    const versaoAtual = atual.rowCount ? Number(atual.rows[0].version) : null;
    if (versaoAtual !== versaoAnterior) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, conflito: true, motivo: "Os dados desta empresa mudaram em outra sessão. Atualize a empresa antes de salvar." }); return; }
    // Histórico guardado: o marcador e o saldo transportado continuam os do servidor; nada novo entra num exercício guardado.
    {
      const r = conferirHistoricoNoSalvar(payloadAtual, req.body.dados as Record<string, unknown>, opcoes.dadosPropostosPeloCliente as Record<string, unknown> | undefined);
      if (r) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: r }); return; }
    }
    const propostaCliente = opcoes.dadosPropostosPeloCliente ?? req.body.dados;
    const fechamentos = await client.query("SELECT competencia FROM contabil_period_closures WHERE cnpj=$1", [cnpj]);
    const fechadoAtual = fechamentos.rows.map((row) => String(row.competencia));
    const payloadProposto = propostaCliente as Record<string, unknown>;
    const payloadFinal = req.body.dados as Record<string, unknown>;
    const contasAtuaisAbertura = Array.isArray(payloadAtual.contas) ? payloadAtual.contas as Array<Record<string, unknown>> : [];
    const contasNovasAbertura = Array.isArray(payloadFinal.contas) ? payloadFinal.contas as Array<Record<string, unknown>> : [];
    const contasAtuaisAberturaPorCodigo = new Map(contasAtuaisAbertura.map((conta) => [String(conta.codigo || ""), conta]));
    for (const contaNova of contasNovasAbertura.filter((conta) => Boolean(conta.saldoInicialConvertidoEm))) {
      const contaAtual = contasAtuaisAberturaPorCodigo.get(String(contaNova.codigo || ""));
      if (!contaAtual?.saldoInicialConvertidoEm) {
        await client.query("ROLLBACK"); res.status(403).json({ sucesso: false, motivo: "A conversão de saldo inicial só pode ser registrada pela aprovação autenticada da partida correspondente." }); return;
      }
    }
    for (const contaAtual of contasAtuaisAbertura.filter((conta) => Boolean(conta.saldoInicialConvertidoEm))) {
      const contaNova = contasNovasAbertura.find((conta) => String(conta.codigo || "") === String(contaAtual.codigo || ""));
      if (!contaNova || jsonCanonico({ saldoInicial: contaAtual.saldoInicial, competencia: contaAtual.saldoInicialCompetencia, convertidoEm: contaAtual.saldoInicialConvertidoEm })
        !== jsonCanonico({ saldoInicial: contaNova.saldoInicial, competencia: contaNova.saldoInicialCompetencia, convertidoEm: contaNova.saldoInicialConvertidoEm })) {
        await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: `O saldo inicial convertido da conta ${String(contaAtual.codigo || "")} está protegido. Use um estorno aprovado para corrigir a partida.` }); return;
      }
    }
    if (fechadoAtual.length && [payloadProposto, payloadFinal].some((payload) => !planoContasCompatívelComFechamentos(payloadAtual.contas || [], payload.contas || []))) {
      await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "Há competência fechada. Contas usadas no histórico não podem ser alteradas ou removidas; é permitido acrescentar contas sem saldo inicial, desde que não alterem a hierarquia existente." }); return;
    }
    for (const competencia of fechadoAtual) {
      if ([payloadProposto, payloadFinal].some((payload) => jsonCanonico(dadosCompetencia(payloadAtual, competencia)) !== jsonCanonico(dadosCompetencia(payload, competencia)))) {
        await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, competenciaFechada: competencia, motivo: `A competência ${competencia} está fechada. Lançamentos, pré-lançamentos e registros do período permanecem bloqueados.` }); return;
      }
    }
    if (!alteracaoIntegradaPermitida(payloadAtual, propostaCliente as Record<string, unknown>, false)) {
      await client.query("ROLLBACK"); res.status(403).json({ sucesso: false, motivo: "Rascunhos e lançamentos vindos do Fiscal/DP só podem ser alterados pela validação automática ou pela aprovação autenticada do contador." }); return;
    }
    if (opcoes.permitirRascunhosServidor && !alteracaoIntegradaPermitida(payloadAtual, req.body.dados as Record<string, unknown>, true)) {
      await client.query("ROLLBACK"); res.status(403).json({ sucesso: false, motivo: "A preparação automática tentou alterar um lançamento integrado já protegido." }); return;
    }
    const lancamentosAtuais = Array.isArray(payloadAtual.lancamentos) ? payloadAtual.lancamentos as Array<Record<string, unknown>> : [];
    const lancamentosNovos = Array.isArray(payloadFinal.lancamentos) ? payloadFinal.lancamentos as Array<Record<string, unknown>> : [];
    const lancamentosSolicitadosCliente = Array.isArray(payloadProposto.lancamentos) ? payloadProposto.lancamentos as Array<Record<string, unknown>> : [];
    const lancamentosAtuaisPorId = new Map(lancamentosAtuais.map((item) => [String(item.id || ""), item]));
    const lancamentosNovosPorId = new Map(lancamentosNovos.map((item) => [String(item.id || ""), item]));
    const novasPartidasCliente = lancamentosSolicitadosCliente.filter((item) => !lancamentosAtuaisPorId.has(String(item.id || "")));
    if (new Set(novasPartidasCliente.map((item) => String(item.id || ""))).size !== novasPartidasCliente.length) {
      await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, motivo: "A solicitação contém partidas repetidas. Atualize a tela e tente novamente." }); return;
    }
    if (novasPartidasCliente.some((item) => !((item.origem === "Manual" && !item.estornoDe && item.statusManual === "pendente_aprovacao")
      || (item.origem === "Cadastro" && item.saldoInicialContaCodigo && item.statusManual === "pendente_aprovacao" && !item.estornoDe)))) {
      await client.query("ROLLBACK"); res.status(403).json({ sucesso: false, motivo: "Partidas definitivas não podem ser inseridas pelo navegador. Envie lançamentos manuais pendentes ou propostas de abertura para aprovação." }); return;
    }
    // Lançamentos que vieram do sistema anterior (migração pelo backup) também não podem ser alterados nem apagados pelo navegador.
    for (const antigo of lancamentosAtuais.filter((item) => item.origem === "Manual" || item.origem === "Sistema anterior" || Boolean(item.estornoDe) || Boolean(item.saldoInicialContaCodigo))) {
      const novo = lancamentosNovosPorId.get(String(antigo.id || ""));
      if (!novo || jsonCanonico(antigo) !== jsonCanonico(novo)) {
        await client.query("ROLLBACK");
        res.status(409).json({ sucesso: false, motivo: "Lançamentos manuais salvos são preservados no histórico. Para corrigir um lançamento, registre um estorno e crie a partida correta." }); return;
      }
    }
    const adicoesManuais = lancamentosSolicitadosCliente.filter((item) => (item.origem === "Manual" || Boolean(item.saldoInicialContaCodigo)) && !item.estornoDe && !lancamentosAtuaisPorId.has(String(item.id || "")));
    const adicoesEstorno = lancamentosSolicitadosCliente.filter((item) => Boolean(item.estornoDe) && !lancamentosAtuaisPorId.has(String(item.id || "")));
    const contasParaValidacao = Array.isArray(payloadFinal.contas) ? payloadFinal.contas as Array<Record<string, unknown>> : [];
    const analiticasParaValidacao = new Set(contasParaValidacao.filter((conta) => conta.tipo === "analitica").map((conta) => String(conta.codigo || "")));
    for (const item of adicoesManuais) {
      if (!String(item.id || "").trim() || !normalizarDataContabil(String(item.data || ""))
        || !Number.isFinite(Number(item.valor)) || Number(item.valor) <= 0
        || !analiticasParaValidacao.has(String(item.contaDebitoCodigo || "")) || !analiticasParaValidacao.has(String(item.contaCreditoCodigo || ""))
        || item.contaDebitoCodigo === item.contaCreditoCodigo || item.statusManual !== "pendente_aprovacao"
        || !String(item.historico || "").trim()) {
        await client.query("ROLLBACK");
        res.status(422).json({ sucesso: false, motivo: "Lançamento manual inválido: informe data real, valor positivo, duas contas analíticas diferentes e histórico. Lançamentos novos precisam aguardar aprovação." }); return;
      }
    }
    for (const estorno of adicoesEstorno) {
      const original = lancamentosAtuaisPorId.get(String(estorno.estornoDe || ""));
      const centavos = (value: unknown) => Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : NaN;
      const jaEstornado = lancamentosAtuais.some((item) => String(item.estornoDe || "") === String(estorno.estornoDe || ""));
      if (!original || original.statusManual === "pendente_aprovacao" || original.statusManual === "rejeitado" || jaEstornado || estorno.statusManual !== "pendente_aprovacao" || centavos(original.valor) !== centavos(estorno.valor)
        || String(original.contaDebitoCodigo || "") !== String(estorno.contaCreditoCodigo || "")
        || String(original.contaCreditoCodigo || "") !== String(estorno.contaDebitoCodigo || "")
        || String(original.origem || "") !== String(estorno.origem || "")
        || !analiticasParaValidacao.has(String(estorno.contaDebitoCodigo || "")) || !analiticasParaValidacao.has(String(estorno.contaCreditoCodigo || ""))
        || !normalizarDataContabil(String(estorno.data || "")) || !String(estorno.historico || "").trim()) {
        await client.query("ROLLBACK");
        res.status(422).json({ sucesso: false, motivo: "O estorno não corresponde a uma partida existente, não estornada, com mesmo valor e contas invertidas." }); return;
      }
    }
    for (const item of [...adicoesManuais, ...adicoesEstorno]) {
      const salvo = lancamentosNovosPorId.get(String(item.id || ""));
      if (!salvo || jsonCanonico(salvo) !== jsonCanonico(item)) {
        await client.query("ROLLBACK");
        res.status(422).json({ sucesso: false, motivo: "O lançamento pendente não corresponde ao conteúdo que será salvo." }); return;
      }
      await client.query(`
        INSERT INTO contabil_manual_journal_events(cnpj,lancamento_id,evento,user_id,login,lancamento)
        VALUES($1,$2,$3,$4,$5,$6::jsonb)
      `, [cnpj, String(item.id), item.estornoDe ? "estorno_manual_pendente" : "lancamento_manual_pendente", sessao.userId, sessao.login, JSON.stringify(item)]);
    }
    const contasAtuais = Array.isArray(payloadAtual.contas) ? payloadAtual.contas as Array<Record<string, unknown>> : [];
    const contasPropostas = Array.isArray(payloadFinal.contas) ? payloadFinal.contas as Array<Record<string, unknown>> : [];
    const contasAtuaisPorCodigo = new Map(contasAtuais.map((item) => [String(item.codigo || ""), item]));
    for (const conta of contasPropostas) {
      const codigo = String(conta.codigo || "");
      const saldoNovo = Number(conta.saldoInicial ?? 0);
      const competenciaNova = String(conta.saldoInicialCompetencia || "") || null;
      const saldoAnteriorRaw = contasAtuaisPorCodigo.get(codigo)?.saldoInicial;
      const saldoAnterior = saldoAnteriorRaw == null ? null : Number(saldoAnteriorRaw);
      const competenciaAnterior = String(contasAtuaisPorCodigo.get(codigo)?.saldoInicialCompetencia || "") || null;
      if (!Number.isFinite(saldoNovo) || (saldoAnterior !== null && !Number.isFinite(saldoAnterior))) continue;
      if ((saldoAnterior === null ? saldoNovo !== 0 : Math.round(saldoAnterior * 100) !== Math.round(saldoNovo * 100))
        || competenciaAnterior !== competenciaNova) {
        await client.query(`
          INSERT INTO contabil_opening_balance_audit(cnpj,conta_codigo,evento,saldo_anterior,saldo_novo,competencia,user_id,login)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        `, [cnpj, codigo, saldoAnterior === null ? "saldo_inicial_cadastrado" : "saldo_inicial_alterado", saldoAnterior, saldoNovo, competenciaNova, sessao.userId, sessao.login]);
      }
    }
    const result = await client.query(`
      INSERT INTO contabil_company_workspaces(cnpj,payload,version) VALUES($1,$2::jsonb,1)
      ON CONFLICT(cnpj) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now(),version=contabil_company_workspaces.version+1
      WHERE $3::bigint IS NOT NULL AND contabil_company_workspaces.version=$3::bigint
      RETURNING updated_at,version
    `, [cnpj, JSON.stringify(req.body.dados), versaoAnterior]);
    res.setHeader("Cache-Control", "no-store");
    if (!result.rowCount) { await client.query("ROLLBACK"); res.status(409).json({ sucesso: false, conflito: true, motivo: "Os dados desta empresa mudaram em outra sessão. Atualize a empresa antes de salvar para evitar sobrescrever alterações." }); return; }
    await client.query("COMMIT");
    res.json({ sucesso: true, persistencia: "postgresql", cnpj, atualizadoEm: new Date(result.rows[0].updated_at).toISOString(), versao: Number(result.rows[0].version) });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    console.error("Falha ao salvar dados persistidos da empresa no Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível persistir os dados contábeis desta empresa." });
  } finally { client?.release(); }
}

/** Liga/desliga "manter conectado" na sessão atual (celular). Desligado = volta a pedir senha em 12 horas. */
export async function manterConectadoContabil(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  try {
    const token = cookieDaRequisicao(req);
    const sessao = token ? await obterSessaoContabil(req) : null;
    if (!token || !sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema primeiro." }); return; }
    const ativo = req.body?.ativo === true;
    if (ativo && !ehCelularUA(req.header("user-agent") || "")) { res.status(400).json({ sucesso: false, motivo: "Esta opção vale só para celular e tablet." }); return; }
    const segundos = ativo ? SESSION_LONGA_SECONDS : SESSION_SECONDS;
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    await obterBanco().query("UPDATE contabil_auth_sessions SET expires_at=now() + ($2 * interval '1 second') WHERE token_hash=$1", [hash, segundos]);
    gravarCookie(res, token, segundos);
    res.json({ sucesso: true, manterConectado: ativo });
  } catch (error) { console.error("Falha ao ajustar sessão Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível salvar agora." }); }
}

export async function logoutAuthContabil(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  try {
    const token = cookieDaRequisicao(req);
    if (token && contabilAuthBancoConfigurado()) {
      await prepararAuthContabil();
      const hash = crypto.createHash("sha256").update(token).digest("hex");
      await obterBanco().query("DELETE FROM contabil_auth_sessions WHERE token_hash=$1", [hash]);
    }
    apagarCookie(res);
    res.setHeader("Cache-Control", "no-store");
    res.json({ sucesso: true });
  } catch (error) {
    apagarCookie(res);
    console.error("Falha ao encerrar sessão do Contábil:", error);
    res.status(503).json({ sucesso: false, motivo: "Não foi possível encerrar a sessão." });
  }
}

/** Acesso genérico ao banco do Contábil para módulos próprios (protocolo entre agentes, auditoria da Agente IA). */
export function consultaBancoContabil(sql: string, params: unknown[] = []): Promise<{ rows: any[] }> {
  return obterBanco().query(sql, params as any[]);
}
// --- Nome de tratamento e saudação do dia da Agente IA (regra fixa, sem chamar IA) ---------------------------------
export async function lerPerfilSaudacaoContabil(userId: string): Promise<{ nome: string | null; saudadoHoje: boolean }> {
  await prepararAuthContabil();
  const hoje = diaDeHoje();
  const r = await obterBanco().query("SELECT nome_tratamento, ultima_saudacao::text AS ultima FROM contabil_auth_users WHERE id=$1", [userId]);
  const linha = r.rows[0];
  return { nome: linha?.nome_tratamento ? String(linha.nome_tratamento) : null, saudadoHoje: linha?.ultima === hoje };
}
export async function gravarNomeTratamentoContabil(userId: string, nome: string): Promise<void> {
  await prepararAuthContabil();
  await obterBanco().query("UPDATE contabil_auth_users SET nome_tratamento=$2 WHERE id=$1", [userId, nome]);
}
export async function marcarSaudadoHojeContabil(userId: string): Promise<void> {
  await prepararAuthContabil();
  await obterBanco().query("UPDATE contabil_auth_users SET ultima_saudacao=$2::date WHERE id=$1", [userId, diaDeHoje()]);
}
export function bancoContabilConfigurado(): boolean { return Boolean(process.env.DATABASE_URL?.trim()); }
/** Identificador não reversível da sessão atual (para vincular ações pendentes a quem as pediu). */
export function hashSessaoContabil(req: Request): string {
  return crypto.createHash("sha256").update(cookieDaRequisicao(req)).digest("hex").slice(0, 32);
}

let tabelaAgenteIAContabil: Promise<void> | null = null;
function garantirTabelaAgenteIAContabil(): Promise<void> {
  tabelaAgenteIAContabil ??= obterBanco().query(`
    CREATE TABLE IF NOT EXISTS contabil_ai_agent_log (
      id BIGSERIAL PRIMARY KEY, login TEXT NOT NULL, cnpj TEXT, event TEXT NOT NULL, tool TEXT NOT NULL,
      summary TEXT NOT NULL, result TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    ALTER TABLE contabil_ai_agent_log ADD COLUMN IF NOT EXISTS resolved boolean NOT NULL DEFAULT false;
    ALTER TABLE contabil_ai_agent_log ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
  `).then(() => undefined).catch((erro) => { tabelaAgenteIAContabil = null; throw erro; });
  return tabelaAgenteIAContabil;
}
export async function registrarAcaoAgenteIAContabil(login: string, e: { evento: string; ferramenta: string; cnpj: string | null; resumo: string; resultado?: string }): Promise<void> {
  if (!bancoContabilConfigurado()) return;
  await garantirTabelaAgenteIAContabil();
  await obterBanco().query('INSERT INTO contabil_ai_agent_log (login,cnpj,event,tool,summary,result) VALUES ($1,$2,$3,$4,$5,$6)',
    [String(login).slice(0, 120), e.cnpj ? normalizarCnpjAcesso(e.cnpj) : null, e.evento.slice(0, 40), e.ferramenta.slice(0, 60), e.resumo.slice(0, 300), e.resultado ? e.resultado.slice(0, 300) : null]);
}

// ---------------------------------------------------------------------------------------------
// "Dúvidas para o supervisor": perguntas que a Agente IA não conseguiu resolver sozinha, de
// qualquer escritório. Pedido do dono (06/11/2026): quando a IA não souber, ela avisa que vai
// chamar o supervisor (o dono) — isso só é verdade se ele realmente conseguir ver e responder.
// Reaproveita a mesma tabela de log da Agente IA (contabil_ai_agent_log), filtrando pelo evento próprio.
// ---------------------------------------------------------------------------------------------
export async function listarDuvidasSemRespostaDonoSistemaContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req);
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema vê as dúvidas para o supervisor.' }); return; }
  if (!bancoContabilConfigurado()) { res.json({ sucesso: true, duvidas: [] }); return; }
  try {
    await garantirTabelaAgenteIAContabil();
    const somenteAbertas = String(req.query.todas || '') !== '1';
    const r = await obterBanco().query(
      `SELECT id, login, cnpj, summary, resolved, created_at FROM contabil_ai_agent_log
       WHERE event = 'duvida_sem_resposta' ${somenteAbertas ? 'AND resolved = false' : ''}
       ORDER BY id DESC LIMIT 100`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ sucesso: true, duvidas: r.rows.map((row: any) => ({ id: String(row.id), login: row.login, cnpj: row.cnpj, pergunta: row.summary, resolvida: row.resolved === true, em: new Date(row.created_at).toISOString() })) });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível consultar agora.' }); }
}

export async function resolverDuvidaSemRespostaDonoSistemaContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req);
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: 'Somente o dono do sistema marca uma dúvida como resolvida.' }); return; }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ sucesso: false, motivo: 'Id inválido.' }); return; }
  try {
    await garantirTabelaAgenteIAContabil();
    await obterBanco().query(`UPDATE contabil_ai_agent_log SET resolved = true, resolved_at = now() WHERE id = $1 AND event = 'duvida_sem_resposta'`, [id]);
    res.setHeader('Cache-Control', 'no-store'); res.json({ sucesso: true });
  } catch { res.status(503).json({ sucesso: false, motivo: 'Não foi possível salvar agora.' }); }
}

export async function listarRegistroAgenteIAContabil(req: Request, limiteInformado: unknown = 30): Promise<any[]> {
  const sessao = sessaoDaRequisicaoContabil(req);
  if (!sessao) throw new Error("Sessão não autorizada.");
  if (!bancoContabilConfigurado()) return [];
  const limite = Math.max(1, Math.min(100, Number(limiteInformado) || 30));
  try {
  const r = await obterBanco().query(
    "SELECT id, login, cnpj, event, tool, summary, result, created_at FROM contabil_ai_agent_log WHERE (cnpj = ANY($1::text[]) OR (cnpj IS NULL AND login=$2)) ORDER BY id DESC LIMIT $3",
    [sessao.cnpjs, sessao.login, limite]);
  return r.rows.map((x) => ({ id: String(x.id), usuario: x.login, cnpj: x.cnpj, evento: x.event, ferramenta: x.tool, resumo: x.summary, resultado: x.result, em: new Date(x.created_at).toISOString() }));
  } catch { return []; /* tabela ainda não criada: nenhuma ação registrada */ }
}

export function configGestaoEquipeContabil(exigirSessao: (req: Request, res: Response, next: NextFunction) => unknown, origem: (req: Request, res: Response, next: NextFunction) => unknown) {
  return { pool: obterBanco, tabelas: { usuarios: 'contabil_auth_users', sessoes: 'contabil_auth_sessions', convites: 'contabil_auth_invites' }, preparar: prepararAuthContabil, sessao: (req: Request) => { const s = (req as Request & { sessaoContabil?: SessaoContabil }).sessaoContabil; return s ? { userId: s.userId, admin: s.administrador === true, donoSistema: s.donoSistema === true } : undefined; }, colunaEscritorio: 'global_admin' as const, middlewares: [exigirSessao], origem };
}

/** Dá a cada escritório o acesso aos CNPJs dele que vêm do Fiscal e ainda não estão no Contábil: o dono do sistema recebe os dele e os
 *  demais vão para o administrador do Contábil com o MESMO login do dono do escritório no Fiscal. Nunca toma CNPJ já vinculado. */
export async function importarCnpjsCompartilhados(itens: Array<{ cnpj: string; escritorio: string; donoSistema: boolean; dados?: Record<string, unknown> }>): Promise<{ criadas: string[]; jaExistiam: number; semEscritorio: string[]; semDono?: boolean }> {
  await prepararAuthContabil();
  const admins = await obterBanco().query("SELECT id, login FROM contabil_auth_users WHERE global_admin=true AND disabled=false ORDER BY created_at, id");
  let dono: string | null = null;
  const porLogin = new Map<string, string>();
  for (const r of admins.rows) {
    porLogin.set(String(r.login).toLowerCase(), String(r.id));
    if (!dono && await ehDonoDoSistemaContabil(String(r.id), String(r.login))) dono = String(r.id);
  }
  const criadas: string[] = []; const semEscritorio: string[] = []; let jaExistiam = 0;
  for (const item of itens) {
    const cnpj = normalizarCnpjAcesso(item.cnpj);
    if (!cnpjContabilValido(cnpj)) continue;
    let alvo = item.donoSistema ? dono : (porLogin.get(String(item.escritorio).toLowerCase()) ?? null);
    // Login de alguém da equipe: a empresa vai para o escritório do dono (nunca fica no nome do membro).
    if (!alvo && !item.donoSistema && item.escritorio) { const d = await loginDoDonoDoEscritorioContabil(item.escritorio); if (d) alvo = porLogin.get(d) ?? null; }
    if (!alvo) { semEscritorio.push(cnpj); continue; }
    const existe = await obterBanco().query("SELECT user_id FROM contabil_auth_company_access WHERE cnpj=$1 LIMIT 1", [cnpj]);
    let meu = false;
    if (existe.rowCount) { jaExistiam++; meu = String(existe.rows[0].user_id) === alvo; }
    else if (travasTesteContabil && await travasTesteContabil.limiteEmpresas(alvo, cnpj).catch(() => null)) { semEscritorio.push(cnpj); continue; }
    else {
      const r = await obterBanco().query("INSERT INTO contabil_auth_company_access(user_id,cnpj,role) VALUES($1,$2,'admin') ON CONFLICT(user_id,cnpj) DO NOTHING RETURNING cnpj", [alvo, cnpj]);
      if (r.rowCount) {
        criadas.push(cnpj); meu = true;
        // Chegou por cópia (não foi cadastrada aqui pela pessoa): "disponível — ainda não atendida no Contábil" (nenhum robô age nela).
        await marcarDisponivelNaChegada(consultaAtendimento, 'contabil', cnpj, 'Rumvex Fiscal').catch((e) => console.error("[Rumvex Contábil] Falha ao marcar empresa vinda do Fiscal como disponível:", e?.message || e));
      } else jaExistiam++;
    }
    // Guarda o cadastro básico para a empresa aparecer na lista (nome, regime, UF) mesmo antes do primeiro salvamento da escrituração.
    if (meu && item.dados) await obterBanco().query("INSERT INTO contabil_empresas_compartilhadas(cnpj,dados) VALUES($1,$2::jsonb) ON CONFLICT(cnpj) DO NOTHING", [cnpj, JSON.stringify(item.dados)]);
  }
  // A empresa que chegou do Fiscal já começa a trabalhar no Contábil: workspace inicial (plano padrão + mapeamentos) para o reconciliador preparar os pré-lançamentos.
  await criarWorkspacesQueFaltamContabil(itens.map((i) => i.cnpj)).catch((error) => console.error("[Rumvex Contábil] Falha ao criar workspaces das empresas vindas do Fiscal (o Robô Reconciliador tenta de novo):", error));
  // O cadastro continua acompanhando o Fiscal depois de criado: regime (fonte = Fiscal) e campos que estão vazios aqui.
  await sincronizarCadastroDoFiscalContabil(itens).catch((error) => console.error("[Rumvex Contábil] Falha ao sincronizar o cadastro vindo do Fiscal (tenta de novo na próxima importação):", error));
  return { criadas, jaExistiam, semEscritorio, semDono: !dono && itens.some((i) => i.donoSistema) ? true : undefined };
}

/**
 * Regra pura: o que muda no cadastro do Contábil com o que veio do Fiscal.
 *  - Regime: o Fiscal é a fonte (é ele que apura o imposto). Regime válido e diferente → troca e registra de onde veio e quando.
 *    Regime vazio no Fiscal nunca apaga o daqui nem é chutado: vira pendência no conferidor.
 *  - Razão social, nome fantasia, município e UF: só preenchem o que está VAZIO aqui (nunca sobrescreve o que a pessoa digitou).
 */
export function mudancasCadastroDoFiscal(atual: Record<string, unknown> | null | undefined, doFiscal: Record<string, unknown>, agoraIso: string): Record<string, unknown> | null {
  const empresa = { ...(atual || {}) };
  let mudou = false;
  const regime = String(doFiscal.regime ?? "").trim();
  // Entidade imune/isenta e Lucro Arbitrado só existem no Contábil (o Fiscal não manda): escolha da contadora, nunca é trocada daqui.
  const escolhaSoDoContabil = /^(entidade\s+(imune|isenta)|lucro\s+arbitrado)/i.test(String(empresa.regime ?? "").trim());
  if (regime && !escolhaSoDoContabil && String(empresa.regime ?? "").trim() !== regime) {
    if (empresa.regime) empresa.regimeAnterior = empresa.regime;
    empresa.regime = regime; empresa.regimeOrigem = "Rumvex Fiscal"; empresa.regimeAtualizadoEm = agoraIso; mudou = true;
  }
  for (const campo of ["razaoSocial", "nomeFantasia", "municipio", "uf"] as const) {
    const novo = String(doFiscal[campo] ?? "").trim();
    if (novo && !String(empresa[campo] ?? "").trim()) { empresa[campo] = novo; mudou = true; }
  }
  return mudou ? empresa : null;
}

/** Aplica o cadastro do Fiscal no campo "empresa" do workspace e no cadastro compartilhado. Só muda a empresa do próprio CNPJ. */
export async function sincronizarCadastroDoFiscalContabil(itens: Array<{ cnpj: string; dados?: Record<string, unknown> }>, agoraIso = new Date().toISOString()): Promise<{ atualizadas: string[] }> {
  await prepararAuthContabil();
  const atualizadas: string[] = [];
  for (const item of itens) {
    const cnpj = normalizarCnpjAcesso(item.cnpj);
    if (!cnpjContabilValido(cnpj) || !item.dados) continue;
    const client = await obterBanco().connect();
    try {
      await client.query("BEGIN");
      const w = await client.query("SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1 FOR UPDATE", [cnpj]);
      if (w.rowCount) {
        const payload = w.rows[0].payload as Record<string, unknown>;
        const nova = mudancasCadastroDoFiscal(payload.empresa as Record<string, unknown>, item.dados, agoraIso);
        if (nova) {
          const novoPayload = { ...payload, empresa: nova };
          if (workspaceValido(novoPayload)) {
            await client.query("UPDATE contabil_company_workspaces SET payload=$2::jsonb,version=version+1,updated_at=now() WHERE cnpj=$1", [cnpj, JSON.stringify(novoPayload)]);
            atualizadas.push(cnpj);
          }
        }
      }
      const c = await client.query("SELECT dados FROM contabil_empresas_compartilhadas WHERE cnpj=$1 FOR UPDATE", [cnpj]);
      if (c.rowCount) {
        const novaC = mudancasCadastroDoFiscal(c.rows[0].dados as Record<string, unknown>, item.dados, agoraIso);
        if (novaC) await client.query("UPDATE contabil_empresas_compartilhadas SET dados=$2::jsonb,updated_at=now() WHERE cnpj=$1", [cnpj, JSON.stringify(novaC)]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }
  return { atualizadas };
}

// ===== Código de segurança (segundo fator) — telas "Segurança" e "Usuários" =====

const EMISSOR_2FA = "Rumvex Contábil";
const naoColocarEmCache = (res: Response) => res.setHeader("Cache-Control", "no-store");

/** Dono do sistema que ainda não ligou o código só pode ligar o código ou sair; o resto do sistema espera (a pessoa liga na hora, sem ajuda de ninguém). */
export const ROTAS_LIVRES_SEM_CODIGO = /^(GET|POST) \/api\/auth\/(2fa(\/[a-z]+)?|logout|manter-conectado)$/;

/** GET /api/auth/2fa — situação do código de segurança da própria conta. */
export async function auth2faEstadoContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req); if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema primeiro." }); return; }
  try {
    const estado = await ler2fa(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, sessao.userId); naoColocarEmCache(res);
    res.json({ sucesso: true, disponivel: Boolean(chaveMestra2fa()), ativo: estado?.ativo === true, emergenciaRestantes: estado?.ativo ? estado.emergenciaRestantes : 0, obrigatorio: sessao.donoSistema === true && obrigatorio2faDono() });
  } catch (error) { console.error("Falha ao ler código de segurança Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível consultar agora." }); }
}

/** POST /api/auth/2fa/iniciar — gera o segredo e o QR Code para a pessoa apontar o celular. Ainda não liga nada. */
export async function auth2faIniciarContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req); if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema primeiro." }); return; }
  const chave = chaveMestra2fa();
  if (!chave) { res.status(503).json({ sucesso: false, motivo: "O código de segurança ainda não está disponível neste sistema (falta a chave de criptografia no servidor)." }); return; }
  try {
    const inicio = await iniciarAtivacao2fa(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, chave, sessao.userId, sessao.login, EMISSOR_2FA);
    const QR = await import("qrcode"); const qr = await QR.toDataURL(inicio.uri, { margin: 1, width: 240, errorCorrectionLevel: "M" });
    naoColocarEmCache(res); res.json({ sucesso: true, segredo: inicio.segredo, uri: inicio.uri, qr });
  } catch (error) { const msg = error instanceof Error ? error.message : ""; if (/já está ativo/.test(msg)) { res.status(409).json({ sucesso: false, motivo: msg }); return; } console.error("Falha ao iniciar código de segurança Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível preparar agora." }); }
}

/** POST /api/auth/2fa/ativar { codigo } — confere o primeiro número, liga o código e mostra os códigos de emergência (uma vez só). */
export async function auth2faAtivarContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req); if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema primeiro." }); return; }
  const chave = chaveMestra2fa(); if (!chave) { res.status(503).json({ sucesso: false, motivo: "O código de segurança ainda não está disponível neste sistema." }); return; }
  const ip = req.ip || "unknown";
  try {
    if (await estaBloqueado(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, sessao.login)) { res.status(429).json({ sucesso: false, motivo: "Muitas tentativas. Aguarde 15 minutos." }); return; }
    const r = await concluirAtivacao2fa(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, chave, sessao.userId, String(req.body?.codigo || ""));
    if (!r.ok) { await registrarFalha(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, sessao.login, "codigo_falhou"); res.status(400).json({ sucesso: false, motivo: "Código incorreto. Confira o número que aparece agora no aplicativo e digite de novo." }); return; }
    await registrarEvento(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, "2fa_ativado", sessao.login, ip);
    // Este aparelho acabou de provar que tem o celular: não pede o código de novo aqui.
    res.append("Set-Cookie", cookieAparelho(await criarAparelhoConfiavel(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, sessao.userId), process.env.NODE_ENV === "production"));
    naoColocarEmCache(res); res.json({ sucesso: true, codigosEmergencia: r.codigosEmergencia, aviso: "Guarde estes códigos de emergência em lugar seguro. Cada um vale uma vez e não aparecem de novo." });
  } catch (error) { console.error("Falha ao ativar código de segurança Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível ativar agora." }); }
}

/** POST /api/auth/2fa/desativar { senha, codigo } — a própria pessoa desliga (pede senha e um código). O dono do sistema não pode desligar. */
export async function auth2faDesativarContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req); if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema primeiro." }); return; }
  const chave = chaveMestra2fa(); const ip = req.ip || "unknown";
  try {
    if (sessao.donoSistema === true && obrigatorio2faDono()) { res.status(409).json({ sucesso: false, motivo: "O código de segurança é obrigatório para o dono do sistema e não pode ser desligado." }); return; }
    if (!chave || !(await tem2faAtivo(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, sessao.userId))) { res.status(409).json({ sucesso: false, motivo: "O código de segurança não está ligado nesta conta." }); return; }
    if (await estaBloqueado(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, sessao.login)) { res.status(429).json({ sucesso: false, motivo: "Muitas tentativas. Aguarde 15 minutos." }); return; }
    const u = await obterBanco().query("SELECT password_salt, password_hash FROM contabil_auth_users WHERE id=$1 AND disabled=false", [sessao.userId]);
    const calculado = await senhaHash(String(req.body?.senha || "").slice(0, 256), String(u.rows[0]?.password_salt || "murade-contabil-dummy-salt")); const esperado = Buffer.from(String(u.rows[0]?.password_hash || "0".repeat(128)), "hex");
    const senhaOk = Boolean(u.rowCount) && esperado.length === calculado.length && crypto.timingSafeEqual(calculado, esperado);
    const codigoOk = senhaOk && (await verificarSegundoFator(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, chave, sessao.userId, String(req.body?.codigo || ""))).ok;
    if (!senhaOk || !codigoOk) { await registrarFalha(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, ip, sessao.login, senhaOk ? "codigo_falhou" : "login_falhou"); res.status(400).json({ sucesso: false, motivo: "Senha ou código incorretos." }); return; }
    await desativar2fa(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, sessao.userId);
    await registrarEvento(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, "2fa_desativado", sessao.login, ip);
    naoColocarEmCache(res); res.json({ sucesso: true });
  } catch (error) { console.error("Falha ao desativar código de segurança Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível desativar agora." }); }
}

/** Quem pode redefinir o código de outra pessoa (celular perdido): o dono do sistema, ou o administrador do próprio escritório sobre a equipe dele. */
export async function redefinirCodigoDeUsuarioContabil(sessao: SessaoContabil, loginAlvo: string, ip: string): Promise<{ ok: true; login: string } | { ok: false; status: number; motivo: string }> {
  const login = String(loginAlvo || "").trim().toLowerCase();
  if (login.length < 3 || login.length > 80 || !/^[a-z0-9._@+-]+$/.test(login)) return { ok: false, status: 400, motivo: "Informe o usuário." };
  const alvo = await obterBanco().query("SELECT id, login, COALESCE(tenant_id, office_owner, id) AS escritorio FROM contabil_auth_users WHERE login=$1", [login]);
  const linha = alvo.rows[0];
  const permitido = Boolean(linha) && (sessao.donoSistema === true || (sessao.administrador === true && String(linha.escritorio) === String(sessao.tenantId)));
  if (!permitido) return { ok: false, status: 403, motivo: "Você não pode redefinir o código deste usuário." };
  await desativar2fa(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, String(linha.id));
  await obterBanco().query("DELETE FROM contabil_auth_sessions WHERE user_id=$1", [linha.id]);
  await registrarEvento(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, "2fa_redefinido", login, ip);
  return { ok: true, login };
}

/** POST /api/auth/2fa/redefinir { login } */
export async function auth2faRedefinirContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req); if (!sessao) { res.status(401).json({ sucesso: false, motivo: "Entre no sistema primeiro." }); return; }
  try {
    const r = await redefinirCodigoDeUsuarioContabil(sessao, String(req.body?.login || ""), req.ip || "unknown");
    if (r.ok === false) { res.status(r.status).json({ sucesso: false, motivo: r.motivo }); return; }
    naoColocarEmCache(res); res.json({ sucesso: true, aviso: `Código de segurança de ${r.login} redefinido. Na próxima entrada ele entra só com a senha e pode ligar o código de novo.` });
  } catch (error) { console.error("Falha ao redefinir código de segurança Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível redefinir agora." }); }
}

/** Logins do dono do sistema que ainda estão sem código de segurança (só conta quando a exigência está valendo). Mesma regra de "dono" da sessão. */
export async function donosDoSistemaSemCodigoContabil(): Promise<string[]> {
  if (!obrigatorio2faDono()) return [];
  await prepararAuthContabil();
  const lista = (process.env.MURADE_DONO_SISTEMA || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  const donos = lista.length
    ? await obterBanco().query("SELECT id, login FROM contabil_auth_users WHERE lower(login)=ANY($1::text[]) AND disabled=false AND global_admin=true", [lista])
    : await obterBanco().query("SELECT id, login FROM (SELECT id, login, disabled FROM contabil_auth_users WHERE global_admin=true ORDER BY created_at, id LIMIT 1) primeiro WHERE disabled=false");
  const sem: string[] = [];
  for (const d of donos.rows) if (!(await tem2faAtivo(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, String(d.id)))) sem.push(String(d.login));
  return sem;
}

/** Só leitura: o que o robô conferidor e a Agente IA mostram sobre a segurança do login. */
export async function resumoSegurancaContabil(dias = 1): Promise<{ resumo: Awaited<ReturnType<typeof resumirSeguranca>>; donosSemCodigo: string[]; alerta: boolean; texto: string }> {
  await prepararAuthContabil();
  const resumo = await resumirSeguranca(consultarSeguranca, PREFIXO_SEGURANCA_CONTABIL, dias);
  const donosSemCodigo = await donosDoSistemaSemCodigoContabil();
  return { resumo, donosSemCodigo, ...mensagemDoResumo(resumo, donosSemCodigo) };
}

/** GET /api/auth/2fa/resumo — só o dono do sistema. */
export async function auth2faResumoContabil(req: Request, res: Response): Promise<void> {
  const sessao = sessaoDaRequisicaoContabil(req);
  if (!sessao?.donoSistema) { res.status(403).json({ sucesso: false, motivo: "Somente o dono do sistema vê o resumo de segurança." }); return; }
  try { naoColocarEmCache(res); res.json({ sucesso: true, ...(await resumoSegurancaContabil(1)) }); }
  catch (error) { console.error("Falha ao resumir segurança Contábil:", error); res.status(503).json({ sucesso: false, motivo: "Não foi possível consultar agora." }); }
}
