// Banco das obrigações especiais do Contábil: clientes pessoa física do escritório (carnê-leão e LCDPR) e SCP.
// Pessoa física não tem workspace (CNPJ): fica por ESCRITÓRIO (tenant) e CPF. Cada escritório só vê os seus.
// Nada aqui apaga em massa: excluir é um lançamento por vez (ou o cliente sem nenhum lançamento).
import type { LancamentoCL, ConfigMesCL } from "../utils/carneLeao";
import type { LancamentoLcdpr, ProdutorLcdpr } from "../utils/lcdpr";
import type { CadastroScp, DistribuicaoScp } from "../utils/scp";

export type Consultar = (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;

export interface ClientePF {
  cpf: string; nome: string; email?: string; telefone?: string;
  /** Recebe de pessoa física ou do exterior todo mês (o conferidor cobra mês sem apuração). */
  carneLeaoMensal?: boolean;
  /** Configuração por mês do carnê-leão (dependentes etc.) e pagamentos registrados. */
  carneLeaoMeses?: Record<string, ConfigMesCL & { pagoEm?: string; pagoValorCentavos?: number }>;
  produtorRural?: boolean;
  produtor?: Omit<ProdutorLcdpr, "cpf" | "nome">;
  criadoEm?: string; criadoPor?: string; atualizadoPor?: string;
}
export type LivroPF = "carne_leao" | "lcdpr";

let preparado: Promise<void> | null = null;
export function prepararTabelasObrigacoesEspeciais(consultar: Consultar): Promise<void> {
  if (!preparado) {
    preparado = consultar(`CREATE TABLE IF NOT EXISTS contabil_pf_clientes (tenant_id varchar(80) NOT NULL, cpf char(11) NOT NULL CHECK (cpf ~ '^[0-9]{11}$'),
        dados jsonb NOT NULL, atualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, cpf))`)
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_pf_lancamentos (tenant_id varchar(80) NOT NULL, cpf char(11) NOT NULL, livro varchar(12) NOT NULL CHECK (livro IN ('carne_leao','lcdpr')),
        id varchar(120) NOT NULL, dados jsonb NOT NULL, atualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, cpf, livro, id))`))
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_scp (cnpj_scp char(14) PRIMARY KEY CHECK (cnpj_scp ~ '^[A-Z0-9]{12}[0-9]{2}$'), cnpj_ostensivo char(14) NOT NULL,
        dados jsonb NOT NULL, atualizado_em timestamptz NOT NULL DEFAULT now())`))
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_scp_distribuicoes (cnpj_scp char(14) NOT NULL, id varchar(80) NOT NULL, dados jsonb NOT NULL,
        atualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (cnpj_scp, id))`))
      .then(() => undefined).catch((e) => { preparado = null; throw e; });
  }
  return preparado;
}
export const reiniciarPreparoObrigacoesEspeciaisParaTeste = () => { preparado = null; };

// ---------------------------------------------------------------- clientes PF
export async function listarClientesPF(q: Consultar, tenant: string): Promise<ClientePF[]> {
  await prepararTabelasObrigacoesEspeciais(q);
  return (await q("SELECT dados FROM contabil_pf_clientes WHERE tenant_id=$1 ORDER BY dados->>'nome'", [tenant])).rows.map((r) => r.dados);
}
export async function lerClientePF(q: Consultar, tenant: string, cpf: string): Promise<ClientePF | null> {
  await prepararTabelasObrigacoesEspeciais(q);
  return (await q("SELECT dados FROM contabil_pf_clientes WHERE tenant_id=$1 AND cpf=$2", [tenant, cpf])).rows[0]?.dados ?? null;
}
export async function gravarClientePF(q: Consultar, tenant: string, c: ClientePF): Promise<void> {
  await prepararTabelasObrigacoesEspeciais(q);
  await q(`INSERT INTO contabil_pf_clientes(tenant_id,cpf,dados,atualizado_em) VALUES($1,$2,$3::jsonb,now())
    ON CONFLICT (tenant_id,cpf) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [tenant, c.cpf, JSON.stringify(c)]);
}
export async function excluirClientePFSemLancamentos(q: Consultar, tenant: string, cpf: string): Promise<"ok" | "tem_lancamentos" | "nao_achou"> {
  await prepararTabelasObrigacoesEspeciais(q);
  const n = Number((await q("SELECT count(*)::int AS n FROM contabil_pf_lancamentos WHERE tenant_id=$1 AND cpf=$2", [tenant, cpf])).rows[0]?.n || 0);
  if (n) return "tem_lancamentos";
  return Number((await q("DELETE FROM contabil_pf_clientes WHERE tenant_id=$1 AND cpf=$2", [tenant, cpf])).rowCount ?? 0) ? "ok" : "nao_achou";
}
/** Para os robôs: todos os escritórios e CPFs (cada achado fica no escritório dono). */
export async function todosClientesPF(q: Consultar): Promise<Array<{ tenant: string; cliente: ClientePF }>> {
  const existe = await q("SELECT to_regclass('contabil_pf_clientes') AS t", []);
  if (!existe.rows[0]?.t) return [];
  return (await q("SELECT tenant_id, dados FROM contabil_pf_clientes ORDER BY tenant_id, cpf", [])).rows.map((r) => ({ tenant: String(r.tenant_id), cliente: r.dados }));
}

// ---------------------------------------------------------------- lançamentos PF
export async function listarLancamentosPF<T = LancamentoCL | LancamentoLcdpr>(q: Consultar, tenant: string, cpf: string, livro: LivroPF, ano?: number): Promise<T[]> {
  await prepararTabelasObrigacoesEspeciais(q);
  const r = await q(`SELECT dados FROM contabil_pf_lancamentos WHERE tenant_id=$1 AND cpf=$2 AND livro=$3 ${ano ? "AND left(dados->>'data',4)=$4" : ""} ORDER BY dados->>'data', id`, ano ? [tenant, cpf, livro, String(ano)] : [tenant, cpf, livro]);
  return r.rows.map((x) => x.dados as T);
}
export async function gravarLancamentoPF(q: Consultar, tenant: string, cpf: string, livro: LivroPF, l: { id: string }): Promise<void> {
  await prepararTabelasObrigacoesEspeciais(q);
  await q(`INSERT INTO contabil_pf_lancamentos(tenant_id,cpf,livro,id,dados,atualizado_em) VALUES($1,$2,$3,$4,$5::jsonb,now())
    ON CONFLICT (tenant_id,cpf,livro,id) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [tenant, cpf, livro, l.id, JSON.stringify(l)]);
}
/** Grava só se ainda não existe (importação: nunca sobrescreve o que a pessoa conferiu). */
export async function inserirLancamentoPFSeNovo(q: Consultar, tenant: string, cpf: string, livro: LivroPF, l: { id: string }): Promise<boolean> {
  await prepararTabelasObrigacoesEspeciais(q);
  return Number((await q(`INSERT INTO contabil_pf_lancamentos(tenant_id,cpf,livro,id,dados) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING`, [tenant, cpf, livro, l.id, JSON.stringify(l)])).rowCount ?? 0) > 0;
}
export async function excluirLancamentoPF(q: Consultar, tenant: string, cpf: string, livro: LivroPF, id: string): Promise<number> {
  await prepararTabelasObrigacoesEspeciais(q);
  return Number((await q("DELETE FROM contabil_pf_lancamentos WHERE tenant_id=$1 AND cpf=$2 AND livro=$3 AND id=$4", [tenant, cpf, livro, id])).rowCount ?? 0);
}

// ---------------------------------------------------------------- SCP
export async function lerScp(q: Consultar, cnpjScp: string): Promise<CadastroScp | null> {
  await prepararTabelasObrigacoesEspeciais(q);
  return (await q("SELECT dados FROM contabil_scp WHERE cnpj_scp=$1", [cnpjScp])).rows[0]?.dados ?? null;
}
export async function scpsDoOstensivo(q: Consultar, cnpjOstensivo: string): Promise<CadastroScp[]> {
  await prepararTabelasObrigacoesEspeciais(q);
  return (await q("SELECT dados FROM contabil_scp WHERE cnpj_ostensivo=$1 ORDER BY dados->>'nome'", [cnpjOstensivo])).rows.map((r) => r.dados);
}
export async function gravarScp(q: Consultar, c: CadastroScp): Promise<void> {
  await prepararTabelasObrigacoesEspeciais(q);
  await q(`INSERT INTO contabil_scp(cnpj_scp,cnpj_ostensivo,dados,atualizado_em) VALUES($1,$2,$3::jsonb,now())
    ON CONFLICT (cnpj_scp) DO UPDATE SET cnpj_ostensivo=EXCLUDED.cnpj_ostensivo, dados=EXCLUDED.dados, atualizado_em=now()`, [c.cnpjScp, c.cnpjOstensivo, JSON.stringify(c)]);
}
export async function todasScp(q: Consultar): Promise<CadastroScp[]> {
  const existe = await q("SELECT to_regclass('contabil_scp') AS t", []);
  if (!existe.rows[0]?.t) return [];
  return (await q("SELECT dados FROM contabil_scp ORDER BY cnpj_ostensivo, cnpj_scp", [])).rows.map((r) => r.dados);
}
export async function listarDistribuicoesScp(q: Consultar, cnpjScp: string): Promise<DistribuicaoScp[]> {
  await prepararTabelasObrigacoesEspeciais(q);
  return (await q("SELECT dados FROM contabil_scp_distribuicoes WHERE cnpj_scp=$1 ORDER BY dados->>'data', id", [cnpjScp])).rows.map((r) => r.dados);
}
export async function gravarDistribuicaoScp(q: Consultar, cnpjScp: string, d: DistribuicaoScp): Promise<void> {
  await prepararTabelasObrigacoesEspeciais(q);
  await q(`INSERT INTO contabil_scp_distribuicoes(cnpj_scp,id,dados) VALUES($1,$2,$3::jsonb) ON CONFLICT (cnpj_scp,id) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [cnpjScp, d.id, JSON.stringify(d)]);
}

/** CNPJs das empresas do escritório (para o robô do LCDPR achar as notas do produtor nas empresas clientes). */
export async function cnpjsDoEscritorio(q: Consultar, tenant: string): Promise<string[]> {
  const r = await q(`SELECT DISTINCT a.cnpj FROM contabil_auth_company_access a JOIN contabil_auth_users u ON u.id=a.user_id
    WHERE u.tenant_id::text=$1 OR u.id::text=$1 OR u.office_owner::text=$1`, [tenant]).catch(() => ({ rows: [] as any[] }));
  return r.rows.map((x) => String(x.cnpj).trim());
}
/** Notas guardadas (vindas do Fiscal) em que o produtor (CPF) vendeu para uma empresa do escritório (Entrada lá) ou comprou dela (Saída lá). */
export async function notasDoProdutor(q: Consultar, cnpjs: string[], cpf: string, ano: number): Promise<Array<{ cnpj: string; chave: string; tipo: string; documento: any }>> {
  if (!cnpjs.length) return [];
  const existe = await q("SELECT to_regclass('murade_documentos_fiscais_origem') AS t", []);
  if (!existe.rows[0]?.t) return [];
  const r = await q(`SELECT cnpj, chave_documento, tipo, documento FROM murade_documentos_fiscais_origem
    WHERE cnpj = ANY($1::text[]) AND left(competencia,4)=$3 AND (
      (tipo='Entrada' AND regexp_replace(coalesce(documento->>'cnpjEmitente',''),'[^0-9]','','g')=$2) OR
      (tipo='Saída' AND regexp_replace(coalesce(documento->>'cnpjDestinatario',''),'[^0-9]','','g')=$2))
    ORDER BY competencia, chave_documento LIMIT 5000`, [cnpjs, cpf, String(ano)]);
  return r.rows.map((x) => ({ cnpj: String(x.cnpj).trim(), chave: String(x.chave_documento), tipo: String(x.tipo), documento: x.documento }));
}
