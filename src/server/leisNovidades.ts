// LEIS E NOVIDADES dentro do sistema. IGUAL no Fiscal, no DP e no Contábil: mudou aqui, mude nos outros dois.
// O robô "Vigia de leis e normas" busca no Agente IA (que lê os sites oficiais) e guarda no banco deste sistema. A lista vale para todos os
// escritórios; só o "já li" é de cada pessoa, e quem leu só aparece para o próprio escritório. Nenhum dado de cliente sai daqui.
// Aviso no celular: só para urgente, uma vez por pessoa, das 7h às 21h, respeitando o silêncio e as preferências. Quem usa mais de um
// sistema recebe um aviso só: o sistema reserva a notícia no Agente IA (com o login embaralhado) antes de avisar.
import { createHash } from 'node:crypto';
import type { Express, Request, RequestHandler } from 'express';

export type Consultar = (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;
export type SistemaLeis = 'fiscal' | 'dp' | 'contabil';
export type NivelLeis = 'urgente' | 'importante' | 'comum';
export interface AvisoDeLei {
  chave: string; nivel: NivelLeis; titulo: string; resumo: string | null; desdeQuando: string | null; vigencia: string | null; oQueFazer: string[]; link: string; fonte: string; data: string; semData?: boolean; assunto: string;
  destaqueAte: string | null; situacaoNoSistema: null | 'ajustado' | 'conferindo' | 'nao_conferido'; confirmado?: { por: string; em: string };
}
export interface SessaoLeis { userId: string; login: string; tenantId: string }
export interface PessoaLeis { id: string; login: string }
export type BuscarLeis = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; json: () => Promise<any> }>;
export interface DepsLeis {
  sistema: SistemaLeis; consultar: Consultar; bancoConfigurado: () => boolean; env?: Record<string, string | undefined>; buscar?: BuscarLeis; agora?: () => Date;
  /** Pessoas ativas que já ativaram o aviso no celular neste sistema (todos os escritórios). */
  pessoasComAparelho: () => Promise<PessoaLeis[]>;
  /** Preferências da pessoa: 'enviar', 'depois' (horário silencioso) ou 'nao' (desligou). `minutos` = minutos do dia em Brasília. */
  podeAvisar: (p: PessoaLeis, minutos: number) => Promise<'enviar' | 'depois' | 'nao'>;
  /** Manda pelo aviso que já existe. Devolve em quantos aparelhos chegou. */
  avisar: (p: PessoaLeis, aviso: { titulo: string; corpo: string; url: string; tag: string }) => Promise<number>;
}
export const TIPO_AVISO_LEI = 'LEI_URGENTE';
export const HORAS_SEM_LER = 24;
const DIA = 86_400_000;
const spISO = (d: Date) => d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const somar = (iso: string, n: number) => new Date(Date.parse(iso) + n * DIA).toISOString().slice(0, 10);

export async function prepararLeis(q: Consultar): Promise<void> {
  await q(`
    CREATE TABLE IF NOT EXISTS leis_avisos (chave text PRIMARY KEY, nivel text NOT NULL, data date NOT NULL, dados jsonb NOT NULL, visto_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS leis_avisos_data_idx ON leis_avisos(data DESC);
    CREATE TABLE IF NOT EXISTS leis_lidos (chave text NOT NULL, user_id text NOT NULL, tenant_id text NOT NULL, login text NOT NULL, em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(chave, user_id));
    CREATE INDEX IF NOT EXISTS leis_lidos_tenant_idx ON leis_lidos(tenant_id, chave);
    CREATE TABLE IF NOT EXISTS leis_celular (chave text NOT NULL, user_id text NOT NULL, estado text NOT NULL, tentativas int NOT NULL DEFAULT 1, em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(chave, user_id));
    CREATE TABLE IF NOT EXISTS leis_estado (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), ultimo_ok timestamptz, ultima_tentativa timestamptz, ultimo_erro text, leitura_agente timestamptz, canais jsonb NOT NULL DEFAULT '[]'::jsonb);
  `);
}

const NIVEIS: readonly string[] = ['urgente', 'importante', 'comum'];
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const LINK = /^https:\/\/([a-z0-9-]+\.)*(gov\.br)(\/|$)/i;
const txt = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
/** Nunca confia no formato: só entra o que está certo, e só com link de site do governo (gov.br). */
export function sanearAviso(x: any): AvisoDeLei | null {
  const chave = txt(x?.chave, 60); const titulo = txt(x?.titulo, 300); const link = txt(x?.link, 600);
  if (!/^[a-z0-9-]{4,60}$/.test(chave) || !titulo || !LINK.test(link) || !NIVEIS.includes(x?.nivel) || !DATA.test(String(x?.data))) return null;
  const situacao = ['ajustado', 'conferindo', 'nao_conferido'].includes(x.situacaoNoSistema) ? x.situacaoNoSistema : null;
  const por = txt(x.confirmado?.por, 80); const em = DATA.test(String(x.confirmado?.em)) ? String(x.confirmado.em) : '';
  return { chave, nivel: x.nivel, titulo, resumo: txt(x.resumo, 900) || null, desdeQuando: txt(x.desdeQuando, 300) || null, vigencia: DATA.test(String(x.vigencia)) ? x.vigencia : null, oQueFazer: (Array.isArray(x.oQueFazer) ? x.oQueFazer : []).map((f: unknown) => txt(f, 400)).filter(Boolean).slice(0, 6), link, fonte: txt(x.fonte, 120) || 'Fonte oficial', data: x.data, ...(x.semData === true ? { semData: true } : {}), assunto: txt(x.assunto, 60), destaqueAte: DATA.test(String(x.destaqueAte)) ? x.destaqueAte : null,
    // "Ajustado" sem quem confirmou e quando não vale: volta para "conferindo".
    situacaoNoSistema: situacao === 'ajustado' && !(por && em) ? 'conferindo' : situacao, ...(situacao === 'ajustado' && por && em ? { confirmado: { por, em } } : {}) };
}

function acesso(d: DepsLeis): { url: string; headers: Record<string, string> } | null {
  const env = d.env ?? process.env; const consultor = String(env.MURADE_CONSULTOR_TOKEN ?? '').trim(); const integracao = String(env.MURADE_INTEGRATION_TOKEN ?? '').trim(); if (!consultor && !integracao) return null;
  return { url: String(env.MURADE_CONSULTOR_URL || 'https://murade-agente-ia.onrender.com').trim().replace(/\/+$/, ''), headers: { ...(consultor ? { 'x-murade-consultor-token': consultor } : {}), ...(integracao ? { Authorization: `Bearer ${integracao}` } : {}) } };
}
async function chamar(d: DepsLeis, metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<any> {
  const a = acesso(d); if (!a) throw new Error('falta a chave entre sistemas (MURADE_CONSULTOR_TOKEN) neste servidor'); const buscar: BuscarLeis = d.buscar ?? ((u, i) => fetch(u, i as any) as any);
  let r: Awaited<ReturnType<BuscarLeis>>;
  try { r = await buscar(`${a.url}${caminho}`, { method: metodo, headers: { ...a.headers, ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}), signal: AbortSignal.timeout(60_000) }); }
  catch (e: any) { throw new Error(/abort|timeout/i.test(`${e?.name} ${e?.message}`) ? 'o Agente IA demorou demais para responder' : 'o Agente IA está fora do ar'); }
  const j = await r.json().catch(() => null); if (r.status !== 200 || j?.sucesso !== true) throw new Error(`o Agente IA respondeu com erro (HTTP ${r.status})`); return j;
}

/** Busca e guarda. Se o Agente IA reiniciou e perdeu a leitura da página, o resumo e a data já guardados aqui continuam. */
export async function sincronizarLeis(d: DepsLeis): Promise<{ recebidos: number; novos: number; urgentesNovos: number }> {
  await prepararLeis(d.consultar); const agora = (d.agora ?? (() => new Date()))(); const q = d.consultar;
  try {
    const j = await chamar(d, 'GET', `/api/consultor/leis-novidades?sistema=${d.sistema}&desde=${somar(spISO(agora).slice(0, 10), -366)}`); if (!Array.isArray(j.itens)) throw new Error('o Agente IA respondeu em formato inesperado');
    const itens = j.itens.slice(0, 500).map((x: any) => ({ a: sanearAviso(x), substitui: Array.isArray(x?.substitui) ? x.substitui.filter((k: unknown): k is string => typeof k === 'string' && /^[a-z0-9-]{4,60}$/.test(k)).slice(0, 50) : [] })).filter((x: any) => x.a) as { a: AvisoDeLei; substitui: string[] }[];
    const antes = new Map((await q('SELECT chave, dados FROM leis_avisos')).rows.map((r) => [String(r.chave), r.dados as AvisoDeLei])); let novos = 0; let urgentesNovos = 0;
    for (const { a, substitui } of itens) {
      const v = antes.get(a.chave); if (!v) { novos++; if (a.nivel === 'urgente') urgentesNovos++; }
      const x: AvisoDeLei = v && !a.resumo && v.resumo && !a.vigencia ? { ...a, nivel: v.nivel, resumo: v.resumo, oQueFazer: a.oQueFazer.length ? a.oQueFazer : v.oQueFazer, vigencia: v.vigencia, desdeQuando: v.desdeQuando, destaqueAte: v.destaqueAte, situacaoNoSistema: v.situacaoNoSistema } : a;
      if (!v || JSON.stringify(v) !== JSON.stringify(x)) await q('INSERT INTO leis_avisos(chave, nivel, data, dados) VALUES($1,$2,$3::date,$4::jsonb) ON CONFLICT(chave) DO UPDATE SET nivel=EXCLUDED.nivel, data=EXCLUDED.data, dados=EXCLUDED.dados, atualizado_em=now()', [x.chave, x.nivel, x.data, JSON.stringify(x)]);
      // Notícia repetida que virou uma só: quem já leu ou já foi avisado na antiga não recebe de novo.
      for (const velha of substitui) if (velha !== a.chave && antes.has(velha)) {
        await q('INSERT INTO leis_lidos(chave,user_id,tenant_id,login,em) SELECT $1::text,user_id,tenant_id,login,em FROM leis_lidos WHERE chave=$2 ON CONFLICT DO NOTHING', [a.chave, velha]); await q('INSERT INTO leis_celular(chave,user_id,estado,tentativas,em) SELECT $1::text,user_id,estado,tentativas,em FROM leis_celular WHERE chave=$2 ON CONFLICT DO NOTHING', [a.chave, velha]); await q('DELETE FROM leis_avisos WHERE chave=$1', [velha]);
      }
    }
    const leitura = Number.isFinite(Date.parse(String(j.ultimaLeitura))) ? new Date(j.ultimaLeitura).toISOString() : null;
    const canais = (Array.isArray(j.canais) ? j.canais : []).slice(0, 30).map((c: any) => ({ nome: txt(c?.nome, 80), ok: c?.ok === true ? true : c?.ok === false ? false : null }));
    await q('INSERT INTO leis_estado(id, ultimo_ok, ultima_tentativa, ultimo_erro, leitura_agente, canais) VALUES(1,$1::timestamptz,$1::timestamptz,NULL,$2::timestamptz,$3::jsonb) ON CONFLICT(id) DO UPDATE SET ultimo_ok=EXCLUDED.ultimo_ok, ultima_tentativa=EXCLUDED.ultima_tentativa, ultimo_erro=NULL, leitura_agente=COALESCE(EXCLUDED.leitura_agente, leis_estado.leitura_agente), canais=EXCLUDED.canais', [agora.toISOString(), leitura, JSON.stringify(canais)]);
    return { recebidos: itens.length, novos, urgentesNovos };
  } catch (e: any) {
    const motivo = String(e?.message || e).slice(0, 200);
    await q('INSERT INTO leis_estado(id, ultima_tentativa, ultimo_erro) VALUES(1,$1::timestamptz,$2) ON CONFLICT(id) DO UPDATE SET ultima_tentativa=EXCLUDED.ultima_tentativa, ultimo_erro=EXCLUDED.ultimo_erro', [agora.toISOString(), motivo]).catch(() => undefined); throw new Error(motivo);
  }
}

/** Login embaralhado: serve só para saber se a mesma pessoa já foi avisada por outro sistema. */
export const codigoDaPessoa = (login: string) => createHash('sha256').update(`leis|${login.trim().toLowerCase()}`).digest('hex');
export interface ResultadoCelular { avisados: number; depois: number; desligados: number; outroSistema: number; falhas: number }
export async function avisarNoCelular(d: DepsLeis): Promise<ResultadoCelular> {
  const r: ResultadoCelular = { avisados: 0, depois: 0, desligados: 0, outroSistema: 0, falhas: 0 }; const agora = (d.agora ?? (() => new Date()))(); const sp = spISO(agora); const hoje = sp.slice(0, 10); const minutos = +sp.slice(11, 13) * 60 + +sp.slice(14, 16);
  // Só urgente recente e ainda em destaque: notícia velha nunca toca o celular, nem na primeira vez que o robô roda.
  const urgentes = (await d.consultar("SELECT chave, dados FROM leis_avisos WHERE nivel='urgente' AND data >= $1::date AND data <= $2::date ORDER BY data", [somar(hoje, -7), hoje])).rows.map((x) => x.dados as AvisoDeLei).filter((x) => x.destaqueAte && x.destaqueAte >= hoje); if (!urgentes.length) return r;
  const pessoas = await d.pessoasComAparelho(); if (!pessoas.length) return r; if (minutos < 7 * 60 || minutos >= 21 * 60) { r.depois = pessoas.length; return r; }
  for (const a of urgentes) {
    const feitos = new Set((await d.consultar("SELECT user_id FROM leis_celular WHERE chave=$1 AND (estado <> 'falhou' OR tentativas >= 3) UNION SELECT user_id FROM leis_lidos WHERE chave=$1", [a.chave])).rows.map((x) => String(x.user_id))); const vai: PessoaLeis[] = [];
    for (const p of pessoas) { if (feitos.has(p.id)) continue; const pode = await d.podeAvisar(p, minutos); if (pode === 'depois') r.depois++; else if (pode === 'nao') r.desligados++; else vai.push(p); }
    if (!vai.length) continue; const porCodigo = new Map(vai.map((p) => [codigoDaPessoa(p.login), p]));
    // Sem a resposta do Agente IA não avisa agora: tenta na próxima hora, para não repetir em outro sistema.
    const liberadas = new Set<string>(((await chamar(d, 'POST', '/api/consultor/leis-avisos/reservar', { chave: a.chave, sistema: d.sistema, pessoas: [...porCodigo.keys()] })).liberadas ?? []).map(String)); const devolver: string[] = [];
    const marcar = (p: PessoaLeis, estado: string) => d.consultar('INSERT INTO leis_celular(chave,user_id,estado) VALUES($1,$2,$3) ON CONFLICT(chave,user_id) DO UPDATE SET estado=EXCLUDED.estado, tentativas=leis_celular.tentativas+1, em=now()', [a.chave, p.id, estado]);
    for (const [codigo, p] of porCodigo) {
      if (!liberadas.has(codigo)) { await marcar(p, 'outro_sistema'); r.outroSistema++; continue; }
      const n = await d.avisar(p, { titulo: 'Mudança urgente na lei', corpo: a.titulo.slice(0, 180), url: '/#leis-novidades', tag: `lei-${a.chave}` }).catch(() => 0);
      if (n > 0) { await marcar(p, 'enviado'); r.avisados++; } else { await marcar(p, 'falhou'); devolver.push(codigo); r.falhas++; }
    }
    if (devolver.length) await chamar(d, 'POST', '/api/consultor/leis-avisos/devolver', { chave: a.chave, sistema: d.sistema, pessoas: devolver }).catch(() => undefined);
  }
  return r;
}

/** Robô "Vigia de leis e normas": busca, guarda e avisa. */
export async function rodarVigiaLeis(d: DepsLeis): Promise<string> {
  const s = await sincronizarLeis(d); let texto = `${s.recebidos} aviso(s) lido(s) no Agente IA; ${s.novos} novo(s), ${s.urgentesNovos} urgente(s).`;
  try { const c = await avisarNoCelular(d); texto += ` Celular: ${c.avisados} avisado(s)${c.depois ? `, ${c.depois} para depois (horário de silêncio)` : ''}${c.desligados ? `, ${c.desligados} com o aviso desligado` : ''}${c.outroSistema ? `, ${c.outroSistema} já avisado(s) por outro sistema` : ''}${c.falhas ? `, ${c.falhas} sem chegar` : ''}.`; } catch (e: any) { texto += ` Celular: fica para a próxima rodada (${String(e?.message || e).slice(0, 100)}).`; }
  return texto;
}
export interface EstadoLeis { ultimoOk: string | null; ultimaTentativa: string | null; erro: string | null; leituraAgente: string | null; canaisComFalha: string[]; atrasada: boolean; motivo: string | null }
export async function estadoLeis(q: Consultar, agora = new Date()): Promise<EstadoLeis> {
  await prepararLeis(q); const l = (await q('SELECT * FROM leis_estado WHERE id=1')).rows[0]; const iso = (v: any) => (v ? new Date(v).toISOString() : null); const velho = (v: string | null) => !v || agora.getTime() - Date.parse(v) > HORAS_SEM_LER * 3600_000;
  const ultimoOk = iso(l?.ultimo_ok); const leituraAgente = iso(l?.leitura_agente); const erro = l?.ultimo_erro ? String(l.ultimo_erro) : null;
  const motivo = velho(ultimoOk) ? `${ultimoOk ? 'Faz mais de 24 horas que este sistema não consegue' : 'Este sistema ainda não conseguiu'} buscar as novidades no Agente IA${erro ? `: ${erro}` : ''}.` : velho(leituraAgente) ? `${leituraAgente ? 'Faz mais de 24 horas que o Agente IA não consegue' : 'O Agente IA ainda não conseguiu'} ler os sites oficiais.` : null;
  return { ultimoOk, ultimaTentativa: iso(l?.ultima_tentativa), erro, leituraAgente, canaisComFalha: (Array.isArray(l?.canais) ? l.canais : []).filter((c: any) => c?.ok === false).map((c: any) => String(c.nome)), atrasada: Boolean(motivo), motivo };
}
/** Conferidor: avisa quando faz mais de 24 horas sem conseguir ler, e quando falta algum site. */
export async function conferirLeis(q: Consultar, agora = new Date()): Promise<{ atencao: boolean; resumo: string }> {
  const e = await estadoLeis(q, agora); if (e.motivo) return { atencao: true, resumo: `ATENÇÃO: ${e.motivo}` };
  const n = Number((await q('SELECT count(*)::int AS n FROM leis_avisos')).rows[0]?.n ?? 0); if (!n) return { atencao: true, resumo: 'ATENÇÃO: a leitura funcionou, mas não há nenhum aviso guardado.' };
  return { atencao: false, resumo: `Tudo certo: ${n} aviso(s) guardado(s), leitura em dia.${e.canaisComFalha.length ? ` Sem leitura na última volta: ${e.canaisComFalha.join(', ')}.` : ''}` };
}

const ORDEM = "CASE nivel WHEN 'urgente' THEN 0 WHEN 'importante' THEN 1 ELSE 2 END";
export async function listarLeis(q: Consultar, s: SessaoLeis, o: { dias?: number; hoje: string }) {
  await prepararLeis(q); const l = await q(`SELECT a.dados, EXISTS(SELECT 1 FROM leis_lidos x WHERE x.chave=a.chave AND x.user_id=$1) AS lido, (SELECT COALESCE(json_agg(json_build_object('login', y.login, 'em', y.em) ORDER BY y.em), '[]'::json) FROM leis_lidos y WHERE y.chave=a.chave AND y.tenant_id=$2) AS quem FROM leis_avisos a WHERE a.data >= $3::date ORDER BY a.data DESC, ${ORDEM} LIMIT 300`, [s.userId, s.tenantId, somar(o.hoje, -(o.dias ?? 30))]);
  return l.rows.map((r) => ({ ...(r.dados as AvisoDeLei), lido: r.lido === true, quemLeu: (Array.isArray(r.quem) ? r.quem : []).slice(0, 50).map((x: any) => ({ login: String(x.login), em: new Date(x.em).toISOString() })) }));
}
/** Para a faixa do Início e o número no sino: urgentes em destaque que ESTA pessoa ainda não leu. */
export async function urgentesNaoLidos(q: Consultar, s: SessaoLeis, hoje: string): Promise<{ chave: string; titulo: string; data: string }[]> {
  await prepararLeis(q); return (await q("SELECT a.dados FROM leis_avisos a WHERE a.nivel='urgente' AND a.dados->>'destaqueAte' >= $2 AND NOT EXISTS(SELECT 1 FROM leis_lidos x WHERE x.chave=a.chave AND x.user_id=$1) ORDER BY a.data DESC, a.chave LIMIT 20", [s.userId, hoje])).rows.map((r) => ({ chave: r.dados.chave, titulo: r.dados.titulo, data: r.dados.data }));
}
export async function marcarLido(q: Consultar, s: SessaoLeis, chave: string): Promise<boolean> {
  await prepararLeis(q); if (!(await q('SELECT 1 FROM leis_avisos WHERE chave=$1', [chave])).rows.length) return false;
  await q('INSERT INTO leis_lidos(chave,user_id,tenant_id,login) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [chave, s.userId, s.tenantId, s.login]); return true;
}

/** Rotas da tela (sempre com a sessão da pessoa). Não têm empresa: a lista é a mesma para todos os escritórios. */
export const ROTAS_LEIS = /^(GET \/api\/leis-novidades(\/resumo)?|POST \/api\/leis-novidades\/lido)$/;
export function registrarRotasLeis(app: Express, d: DepsLeis, m: { sessao: (req: Request) => SessaoLeis | null | undefined; leitura?: RequestHandler[]; gravacao?: RequestHandler[] }): void {
  const hoje = () => spISO((d.agora ?? (() => new Date()))()).slice(0, 10);
  const rota = (f: (s: SessaoLeis, req: Request) => Promise<{ http?: number; corpo: any }>): RequestHandler => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); const s = m.sessao(req); if (!s) { res.status(401).json({ sucesso: false, motivo: 'Entre no sistema.' }); return; }
    if (!d.bancoConfigurado()) { res.status(503).json({ sucesso: false, motivo: 'O banco de dados não está ligado neste servidor.' }); return; }
    try { const r = await f(s, req); res.status(r.http ?? 200).json(r.corpo); } catch (e: any) { console.error('[leis] tela:', e?.message || e); res.status(500).json({ sucesso: false, motivo: 'Não consegui carregar as leis e novidades agora. Tente de novo em instantes.' }); }
  };
  app.get('/api/leis-novidades/resumo', ...(m.leitura ?? []), rota(async (s) => ({ corpo: { sucesso: true, urgentes: await urgentesNaoLidos(d.consultar, s, hoje()) } })));
  app.get('/api/leis-novidades', ...(m.leitura ?? []), rota(async (s, req) => { const dias = Math.min(Math.max(parseInt(String(req.query.dias ?? '30'), 10) || 30, 1), 366); return { corpo: { sucesso: true, hoje: hoje(), dias, itens: await listarLeis(d.consultar, s, { dias, hoje: hoje() }), estado: await estadoLeis(d.consultar, (d.agora ?? (() => new Date()))()) } }; }));
  app.post('/api/leis-novidades/lido', ...(m.gravacao ?? []), rota(async (s, req) => { const chave = String(req.body?.chave ?? ''); if (!/^[a-z0-9-]{4,60}$/.test(chave)) return { http: 400, corpo: { sucesso: false, motivo: 'Aviso inválido.' } }; const ok = await marcarLido(d.consultar, s, chave); return ok ? { corpo: { sucesso: true, urgentes: await urgentesNaoLidos(d.consultar, s, hoje()) } } : { http: 404, corpo: { sucesso: false, motivo: 'Este aviso não está mais na lista.' } }; }));
}

/** Resposta da assistente para "o que mudou na lei esta semana?": só o que está guardado, com data e link oficial. */
export function textoParaAssistente(d: { itens: (AvisoDeLei & { lido?: boolean })[]; estado?: { motivo?: string | null } }, dias: number) {
  const br = (x: string) => x.split('-').reverse().join('/'); const uteis = d.itens.filter((x) => x.nivel !== 'comum'); const l = (uteis.length ? uteis : d.itens).slice(0, 8);
  return { periodo: `últimos ${dias} dias`, total: d.itens.length, avisos: l.map((x) => ({ nivel: x.nivel, data: br(x.data), titulo: x.titulo, resumo: x.resumo ?? 'Sem resumo: abra a página oficial.', desdeQuando: x.desdeQuando, oQueFazer: x.oQueFazer, link: x.link, noSistema: x.situacaoNoSistema === 'ajustado' ? 'O sistema já está ajustado.' : x.situacaoNoSistema === 'conferindo' ? 'Estamos conferindo no sistema.' : null })), aviso: d.estado?.motivo ?? null, ondeVer: 'Tela "Leis e novidades" (faixa do Início, sino do topo ou menu)' };
}
