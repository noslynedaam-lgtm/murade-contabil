// Banco da gestão avançada do Contábil: orçamento (por empresa e ano), moeda estrangeira (configuração e operações por empresa,
// cotações PTAX do Banco Central guardadas) e grupos de empresas para a consolidação (por escritório).
// Nada aqui apaga em massa: excluir é uma operação (ou um grupo) por vez. Gravações "se novo" nunca sobrescrevem o que a pessoa fez.
import type { Orcamento } from "../utils/orcamento";
import type { ConfigMoeda, CotacaoPtax, OperacaoMoeda } from "../utils/moedaEstrangeira";
import type { GrupoEmpresas } from "../utils/consolidacao";

export type Consultar = (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;

let preparado: Promise<void> | null = null;
export function prepararTabelasGestaoAvancada(consultar: Consultar): Promise<void> {
  if (!preparado) {
    const cnpj = (col: string) => `${col} char(14) NOT NULL CHECK (${col} ~ '^[A-Z0-9]{12}[0-9]{2}$')`;
    preparado = consultar(`CREATE TABLE IF NOT EXISTS contabil_orcamentos (${cnpj("cnpj")}, ano integer NOT NULL CHECK (ano BETWEEN 2000 AND 2100),
        dados jsonb NOT NULL, atualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (cnpj, ano))`)
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_moeda_config (${cnpj("cnpj")} PRIMARY KEY, dados jsonb NOT NULL, atualizado_em timestamptz NOT NULL DEFAULT now())`))
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_moeda_operacoes (${cnpj("cnpj")}, id varchar(80) NOT NULL, dados jsonb NOT NULL,
        atualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (cnpj, id))`))
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_ptax (moeda char(3) NOT NULL CHECK (moeda ~ '^[A-Z]{3}$'), data date NOT NULL,
        compra4 integer NOT NULL CHECK (compra4 > 0), venda4 integer NOT NULL CHECK (venda4 > 0), buscado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (moeda, data))`))
      .then(() => consultar(`CREATE TABLE IF NOT EXISTS contabil_grupos (tenant_id varchar(80) NOT NULL, id varchar(80) NOT NULL, dados jsonb NOT NULL,
        atualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, id))`))
      .then(() => undefined).catch((e) => { preparado = null; throw e; });
  }
  return preparado;
}
export const reiniciarPreparoGestaoAvancadaParaTeste = () => { preparado = null; };
const existe = async (q: Consultar, tabela: string) => Boolean((await q(`SELECT to_regclass('${tabela}') AS t`, [])).rows[0]?.t);

// ---------------------------------------------------------------- orçamento
export async function lerOrcamento(q: Consultar, cnpj: string, ano: number): Promise<Orcamento | null> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT dados FROM contabil_orcamentos WHERE cnpj=$1 AND ano=$2", [cnpj, ano])).rows[0]?.dados ?? null;
}
export async function anosComOrcamento(q: Consultar, cnpj: string): Promise<number[]> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT ano FROM contabil_orcamentos WHERE cnpj=$1 ORDER BY ano", [cnpj])).rows.map((r) => Number(r.ano));
}
export async function gravarOrcamento(q: Consultar, o: Orcamento): Promise<void> {
  await prepararTabelasGestaoAvancada(q);
  await q(`INSERT INTO contabil_orcamentos(cnpj,ano,dados,atualizado_em) VALUES($1,$2,$3::jsonb,now())
    ON CONFLICT (cnpj,ano) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [o.cnpj, o.ano, JSON.stringify(o)]);
}
/** Robô: grava só se ainda não existe orçamento daquele ano (nunca sobrescreve). */
export async function inserirOrcamentoSeNovo(q: Consultar, o: Orcamento): Promise<boolean> {
  await prepararTabelasGestaoAvancada(q);
  return Number((await q(`INSERT INTO contabil_orcamentos(cnpj,ano,dados) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING`, [o.cnpj, o.ano, JSON.stringify(o)])).rowCount ?? 0) > 0;
}
export async function orcamentosDoAno(q: Consultar, ano: number): Promise<Orcamento[]> {
  if (!(await existe(q, "contabil_orcamentos"))) return [];
  return (await q("SELECT dados FROM contabil_orcamentos WHERE ano=$1 ORDER BY cnpj", [ano])).rows.map((r) => r.dados);
}

// ---------------------------------------------------------------- moeda estrangeira
export async function lerConfigMoeda(q: Consultar, cnpj: string): Promise<ConfigMoeda | null> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT dados FROM contabil_moeda_config WHERE cnpj=$1", [cnpj])).rows[0]?.dados ?? null;
}
export async function gravarConfigMoeda(q: Consultar, cnpj: string, c: ConfigMoeda): Promise<void> {
  await prepararTabelasGestaoAvancada(q);
  await q(`INSERT INTO contabil_moeda_config(cnpj,dados,atualizado_em) VALUES($1,$2::jsonb,now()) ON CONFLICT (cnpj) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [cnpj, JSON.stringify(c)]);
}
export async function listarOperacoesMoeda(q: Consultar, cnpj: string): Promise<OperacaoMoeda[]> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT dados FROM contabil_moeda_operacoes WHERE cnpj=$1 ORDER BY dados->>'data', id", [cnpj])).rows.map((r) => r.dados);
}
export async function lerOperacaoMoeda(q: Consultar, cnpj: string, id: string): Promise<OperacaoMoeda | null> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT dados FROM contabil_moeda_operacoes WHERE cnpj=$1 AND id=$2", [cnpj, id])).rows[0]?.dados ?? null;
}
export async function gravarOperacaoMoeda(q: Consultar, cnpj: string, op: OperacaoMoeda): Promise<void> {
  await prepararTabelasGestaoAvancada(q);
  await q(`INSERT INTO contabil_moeda_operacoes(cnpj,id,dados,atualizado_em) VALUES($1,$2,$3::jsonb,now()) ON CONFLICT (cnpj,id) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [cnpj, op.id, JSON.stringify(op)]);
}
export async function excluirOperacaoMoeda(q: Consultar, cnpj: string, id: string): Promise<number> {
  await prepararTabelasGestaoAvancada(q);
  return Number((await q("DELETE FROM contabil_moeda_operacoes WHERE cnpj=$1 AND id=$2", [cnpj, id])).rowCount ?? 0);
}
/** Para os robôs: empresas com operação em moeda estrangeira. */
export async function empresasComMoeda(q: Consultar): Promise<string[]> {
  if (!(await existe(q, "contabil_moeda_operacoes"))) return [];
  return (await q("SELECT DISTINCT cnpj FROM contabil_moeda_operacoes ORDER BY cnpj", [])).rows.map((r) => String(r.cnpj).trim());
}
export async function moedasEmUso(q: Consultar): Promise<Array<{ moeda: string; desde: string }>> {
  if (!(await existe(q, "contabil_moeda_operacoes"))) return [];
  return (await q("SELECT dados->>'moeda' AS moeda, min(dados->>'data') AS desde FROM contabil_moeda_operacoes GROUP BY 1 ORDER BY 1", [])).rows.map((r) => ({ moeda: String(r.moeda), desde: String(r.desde) }));
}
export async function lerCotacoes(q: Consultar, moeda: string, de: string, ate: string): Promise<CotacaoPtax[]> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT moeda, to_char(data,'YYYY-MM-DD') AS data, compra4, venda4 FROM contabil_ptax WHERE moeda=$1 AND data BETWEEN $2::date AND $3::date ORDER BY data", [moeda, de, ate])).rows
    .map((r) => ({ moeda: String(r.moeda), data: String(r.data), compra4: Number(r.compra4), venda4: Number(r.venda4) }));
}
export async function intervaloCotacoes(q: Consultar, moeda: string): Promise<{ min: string | null; max: string | null }> {
  await prepararTabelasGestaoAvancada(q);
  const r = (await q("SELECT to_char(min(data),'YYYY-MM-DD') AS min, to_char(max(data),'YYYY-MM-DD') AS max FROM contabil_ptax WHERE moeda=$1", [moeda])).rows[0] || {};
  return { min: r.min || null, max: r.max || null };
}
/** Cotação oficial é a mesma para todos: grava ou atualiza (o Banco Central é a fonte). */
export async function gravarCotacoes(q: Consultar, lista: CotacaoPtax[]): Promise<number> {
  await prepararTabelasGestaoAvancada(q);
  let n = 0;
  for (const c of lista) { await q(`INSERT INTO contabil_ptax(moeda,data,compra4,venda4,buscado_em) VALUES($1,$2::date,$3,$4,now()) ON CONFLICT (moeda,data) DO UPDATE SET compra4=EXCLUDED.compra4, venda4=EXCLUDED.venda4, buscado_em=now()`, [c.moeda, c.data, c.compra4, c.venda4]); n++; }
  return n;
}

// ---------------------------------------------------------------- grupos (consolidação)
export async function listarGrupos(q: Consultar, tenant: string): Promise<GrupoEmpresas[]> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT dados FROM contabil_grupos WHERE tenant_id=$1 ORDER BY dados->>'nome'", [tenant])).rows.map((r) => r.dados);
}
export async function lerGrupo(q: Consultar, tenant: string, id: string): Promise<GrupoEmpresas | null> {
  await prepararTabelasGestaoAvancada(q);
  return (await q("SELECT dados FROM contabil_grupos WHERE tenant_id=$1 AND id=$2", [tenant, id])).rows[0]?.dados ?? null;
}
export async function gravarGrupo(q: Consultar, tenant: string, g: GrupoEmpresas): Promise<void> {
  await prepararTabelasGestaoAvancada(q);
  await q(`INSERT INTO contabil_grupos(tenant_id,id,dados,atualizado_em) VALUES($1,$2,$3::jsonb,now()) ON CONFLICT (tenant_id,id) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=now()`, [tenant, g.id, JSON.stringify(g)]);
}
export async function excluirGrupo(q: Consultar, tenant: string, id: string): Promise<number> {
  await prepararTabelasGestaoAvancada(q);
  return Number((await q("DELETE FROM contabil_grupos WHERE tenant_id=$1 AND id=$2", [tenant, id])).rowCount ?? 0);
}
export async function todosGrupos(q: Consultar): Promise<Array<{ tenant: string; grupo: GrupoEmpresas }>> {
  if (!(await existe(q, "contabil_grupos"))) return [];
  return (await q("SELECT tenant_id, dados FROM contabil_grupos ORDER BY tenant_id, id", [])).rows.map((r) => ({ tenant: String(r.tenant_id), grupo: r.dados }));
}
