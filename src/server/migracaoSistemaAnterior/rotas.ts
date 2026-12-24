// Rotas da migração da parte contábil pelo backup do sistema anterior e o Robô Conferidor da Migração.
// Enviar/prévia/gravar: só o administrador ou a equipe do escritório. Consultar o registro de uma empresa: quem tem acesso a ela.
import type express from 'express';
import type { ContaPlano } from '../../types';
import { ORIGEM_SISTEMA_ANTERIOR } from './conversor';
import type { SessaoContabil } from '../authContabil';
import type { BancoTransacional, ConsultaSql } from '../exclusaoEmpresaCascata';
import {
  descartarMigracaoContabil, gerarPreviaContabil, gravarMigracaoContabil, iniciarLimpezaMigracaoContabil, listarEmpresasDoBackupContabil,
  receberArquivoContabil, situacaoMigracaoContabilDoUsuario, configurarRetomadaContabil, bancoInterrompivel, PausaParaAtualizacao,
} from './servico';
import { listarRegrasIntegracaoFiscal } from '../regrasIntegracaoFiscalStore';
import { lerHistoricoDoEscritorio, resumoHistorico } from '../historicoLancamentosStore';
import { conferirRegrasIntegracaoEmpresa, completarEmpresaMigrada, analisarEmpresaMigrada, aplicarAchadoEmpresaMigrada, decidirGrupoEmpresaMigrada, desfazerGrupoEmpresaMigrada, lotesDaAnalise, type AcaoAchado, cnpjsMigrados, conferirCamposEmpresaMigrada, conferirEmpresaMigrada, empresaExcluidaAntes, ErroMigracao, gravarEmpresaMigrada, lerBlocoSistemaAnterior, lerRegistroSistemaAnterior } from './banco';

export interface DependenciasRotasMigracao {
  exigirSessao: express.RequestHandler;
  exigirOrigemNavegador: express.RequestHandler;
  consultar: ConsultaSql;
  banco: () => BancoTransacional;
  preparar: () => Promise<void>;
  bancoConfigurado: () => boolean;
  workspaceValido: (payload: unknown) => boolean;
  cnpjValido: (cnpj: unknown) => boolean;
  modelo: ContaPlano[];
  /** Migração dos três sistemas (o DP repassa a parte contábil). Sem isto, só a tela do Contábil funciona. */
  integracao?: DepsIntegracaoMigracao;
  robos: {
    executarRobo: (id: string, fn: () => Promise<void>) => Promise<unknown>;
    registrarResultadoRobo: (id: string, texto: string) => void;
    definirAlertaRobo: (id: string, alerta: { nivel: 'aviso' | 'critico'; texto: string } | null) => void;
  };
}

export interface DepsIntegracaoMigracao {
  autorizado: (req: express.Request) => boolean;
  configurado: () => boolean;
  sessaoDoEscritorio: (escritorio: string, donoSistema: boolean) => Promise<SessaoContabil | null>;
}

/** Quem é o escritório de uma chamada de integração: token certo + login (na query, para o envio do arquivo, ou no corpo). */
export async function resolverEscritorioIntegracao(req: express.Request, integ: DepsIntegracaoMigracao): Promise<{ ok: true; sessao: SessaoContabil } | { ok: false; http: number; motivo: string; semEscritorio?: boolean }> {
  if (!integ.configurado()) return { ok: false, http: 503, motivo: 'MURADE_INTEGRATION_TOKEN não configurado no Contábil.' };
  if (!integ.autorizado(req)) return { ok: false, http: 401, motivo: 'Credencial de integração inválida.' };
  const escritorio = String((req.query?.escritorio ?? req.body?.escritorio ?? '') as unknown).replace(/[\u0000-\u001f<>]/g, '').trim().toLowerCase().slice(0, 80);
  const dono = String(req.query?.donoSistema ?? '') === '1' || req.body?.donoSistema === true;
  if (!escritorio && !dono) return { ok: false, http: 400, motivo: 'Informe o login do escritório.' };
  try {
    const s = await integ.sessaoDoEscritorio(escritorio, dono);
    if (!s) return { ok: false, http: 409, semEscritorio: true, motivo: `O escritório "${escritorio || 'dono do sistema'}" ainda não tem acesso no Rumvex Contábil. Crie o acesso do escritório no Contábil (mesmo login do DP) e clique em Reenviar.` };
    if (!s.administrador) return { ok: false, http: 403, motivo: 'O login informado não é o administrador do escritório no Contábil.' };
    return { ok: true, sessao: s };
  } catch (e) {
    console.error('Falha ao achar o escritório da migração (três sistemas):', (e as Error)?.message || e);
    return { ok: false, http: 503, motivo: 'Não foi possível consultar o escritório no Contábil agora.' };
  }
}

const sessaoDe = (req: express.Request) => (req as express.Request & { sessaoContabil?: SessaoContabil }).sessaoContabil;
const motivo = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível concluir esta etapa da migração.');
export const competenciaDoBrasil = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 7);
const normalizar = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function registrarRotasMigracaoSistemaAnterior(app: express.Express, dep: DependenciasRotasMigracao): void {
  iniciarLimpezaMigracaoContabil();
  // Gravação que sobrevive a uma publicação: estado no banco, arquivo guardado fora do servidor, pausa no SIGTERM.
  configurarRetomadaContabil(() => (dep.bancoConfigurado() ? (sql: string, params?: unknown[]) => dep.consultar(sql, params as any[]) as any : null));
  const base = '/api/migracao-sistema-anterior';
  const doEscritorio = (req: express.Request, res: express.Response): SessaoContabil | null => {
    const s = sessaoDe(req);
    if (!s || (!s.administrador && !s.escritorioDe)) { res.status(403).json({ sucesso: false, motivo: 'Somente o administrador ou a equipe do escritório pode migrar o backup do sistema anterior.' }); return null; }
    if (!dep.bancoConfigurado()) { res.status(503).json({ sucesso: false, motivo: 'Banco do Contábil não configurado.' }); return null; }
    return s;
  };
  const tenantDe = (s: SessaoContabil) => s.tenantId || s.escritorioDe || s.userId;
  const deOutroEscritorio = async (cnpj: string, s: SessaoContabil) => (await dep.consultar('SELECT 1 FROM contabil_auth_company_access a JOIN contabil_auth_users u ON u.id=a.user_id WHERE a.cnpj=$1 AND COALESCE(u.tenant_id,u.id)::text<>$2 LIMIT 1', [cnpj, tenantDe(s)])).rows.length > 0;
  const excluida = (cnpj: string) => empresaExcluidaAntes(dep.consultar, cnpj);

  // Fluxo da migração (enviar, empresas, prévia, gravar, andamento, descartar). O MESMO código atende a tela do Contábil (sessão do
  // navegador) e o DP (migração dos três sistemas, servidor a servidor): o caminho de integração só põe a sessão do dono do
  // escritório no lugar da sessão do navegador.
  const registrarFluxo = (raiz: string, antes: express.RequestHandler[]) => {
    app.post(`${raiz}/arquivo`, ...antes, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const s = doEscritorio(req, res); if (!s) return;
      try { const r = await receberArquivoContabil(req, s.userId, String(req.query.compactado || '') === 'gzip'); res.json({ sucesso: true, ...r }); }
      catch (e) { res.status(400).json({ sucesso: false, motivo: motivo(e) }); }
    });
    app.post(`${raiz}/empresas`, ...antes, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const s = doEscritorio(req, res); if (!s) return;
      try { res.json({ sucesso: true, ...(await listarEmpresasDoBackupContabil(String(req.body?.token || ''), s.userId)) }); }
      catch (e) { res.status(400).json({ sucesso: false, motivo: motivo(e) }); }
    });
    app.post(`${raiz}/previa`, ...antes, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const s = doEscritorio(req, res); if (!s) return;
      try {
        await dep.preparar();
        const empresas = await gerarPreviaContabil(String(req.body?.token || ''), s.userId, req.body?.cdempresas, req.body?.cnpjs, {
          async lerAtual(cnpj) {
            const ws = await dep.consultar('SELECT payload FROM contabil_company_workspaces WHERE cnpj=$1', [cnpj]);
            const comp = ws.rows.length ? null : (await dep.consultar('SELECT dados FROM contabil_empresas_compartilhadas WHERE cnpj=$1', [cnpj])).rows[0]?.dados ?? null;
            const f = await dep.consultar('SELECT competencia FROM contabil_period_closures WHERE cnpj=$1', [cnpj]);
            const historicoEscritorio = await lerHistoricoDoEscritorio(dep.consultar, cnpj);
            return { payload: ws.rows[0]?.payload ?? null, compartilhado: comp, fechadas: new Set(f.rows.map((r) => String(r.competencia))), historicoEscritorio };
          },
          deOutroEscritorio: (cnpj) => deOutroEscritorio(cnpj, s),
          excluidaAntes: excluida,
          cnpjValido: (c) => dep.cnpjValido(c),
          validarWorkspace: (p) => dep.workspaceValido(p),
          modelo: dep.modelo,
          competenciaAtual: competenciaDoBrasil(),
        }, req.body?.desfazerAjustes);
        res.json({ sucesso: true, empresas });
      } catch (e) { res.status(400).json({ sucesso: false, motivo: motivo(e) }); }
    });
    app.post(`${raiz}/gravar`, ...antes, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const s = doEscritorio(req, res); if (!s) return;
      try {
        await dep.preparar();
        const resultados = await gravarMigracaoContabil(String(req.body?.token || ''), s.userId, req.body?.cdempresas, req.body?.escolhidasUmaAUma === true, async (dados, controle) => {
          try {
            // Publicação no meio: o banco desfaz a empresa da vez (ROLLBACK) se não der tempo de terminar (migracaoRetomada.ts).
            return await gravarEmpresaMigrada(controle ? bancoInterrompivel(dep.banco(), controle.desfazerAgora) : dep.banco(), dados, { userId: s.userId, login: s.login, escritorioId: s.escritorioDe || s.userId, tenantId: tenantDe(s) }, {
              modelo: dep.modelo, validar: (p) => dep.workspaceValido(p), competenciaAtual: competenciaDoBrasil(),
            });
          } catch (e) {
            if (e instanceof ErroMigracao || e instanceof PausaParaAtualizacao) throw e;
            console.error('Falha ao gravar empresa migrada no Contábil:', (e as Error)?.message || e);
            throw new Error('O banco não confirmou a gravação desta empresa; nada ficou pela metade. Tente de novo.');
          }
        }, excluida);
        res.json({ sucesso: true, resultados });
      } catch (e) { res.status(400).json({ sucesso: false, motivo: motivo(e) }); }
    });
    app.post(`${raiz}/descartar`, ...antes, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const s = doEscritorio(req, res); if (!s) return;
      descartarMigracaoContabil(String(req.body?.token || ''));
      res.json({ sucesso: true });
    });
    app.get(`${raiz}/situacao`, ...antes, (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const s = sessaoDe(req); if (!s) { res.status(401).json({ sucesso: false, motivo: 'Entre no sistema.' }); return; }
      res.json({ sucesso: true, ...situacaoMigracaoContabilDoUsuario(s.userId) });
    });
  };
  registrarFluxo(base, [dep.exigirOrigemNavegador, dep.exigirSessao]);

  if (dep.integracao) {
    const integ = dep.integracao;
    const raiz = '/api/integracao/migracao-sistema-anterior';
    const exigirEscritorio: express.RequestHandler = async (req, res, next) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const r = await resolverEscritorioIntegracao(req, integ);
      if (r.ok === false) {
        if (req.path.endsWith('/arquivo')) res.setHeader('Connection', 'close');
        res.status(r.http).json({ sucesso: false, motivo: r.motivo, ...(r.semEscritorio ? { semEscritorio: true } : {}) }); return;
      }
      (req as express.Request & { sessaoContabil?: SessaoContabil }).sessaoContabil = r.sessao; next();
    };
    registrarFluxo(raiz, [exigirEscritorio]);
    app.post(`${raiz}/situacao`, exigirEscritorio, (req, res) => { const s = sessaoDe(req)!; res.json({ sucesso: true, ...situacaoMigracaoContabilDoUsuario(s.userId) }); });
    app.post(`${raiz}/escritorio`, exigirEscritorio, (req, res) => { const s = sessaoDe(req)!; res.json({ sucesso: true, existe: true, login: s.login, empresas: s.cnpjs.length }); });
    // Conferência final (e do robô do DP): para cada CNPJ DESTE escritório, se a migração gravou e se o balancete bate. Só lê.
    app.post(`${raiz}/conferencia`, exigirEscritorio, async (req, res) => {
      const s = sessaoDe(req)!;
      const pedidos = [...new Set((Array.isArray(req.body?.cnpjs) ? req.body.cnpjs : []).map(normalizar).filter(Boolean))].slice(0, 200) as string[];
      try {
        await dep.preparar();
        const out = [];
        for (const cnpj of pedidos) {
          if (!s.cnpjs.includes(cnpj)) { out.push({ cnpj, doEscritorio: false, migrada: false }); continue; }
          const reg = await lerRegistroSistemaAnterior(dep.consultar, cnpj);
          if (!reg.resumo) { out.push({ cnpj, doEscritorio: true, migrada: false }); continue; }
          const c = await conferirEmpresaMigrada(dep.consultar, cnpj);
          const r = reg.resumo as any;
          const ws = await dep.consultar("SELECT count(*)::int AS n FROM contabil_company_workspaces w, jsonb_array_elements(COALESCE(w.payload->'lancamentos','[]'::jsonb)) l WHERE w.cnpj=$1 AND l->>'origem'=$2", [cnpj, ORIGEM_SISTEMA_ANTERIOR]).catch(() => ({ rows: [] as any[] }));
          // Empresa grande: os exercícios antigos estão no histórico guardado (também contam).
          const noHistorico = (await resumoHistorico(dep.consultar, cnpj).catch(() => null))?.anos.reduce((n, a) => n + a.migracao, 0) ?? 0;
          if (ws.rows[0] && noHistorico) ws.rows[0].n = Number(ws.rows[0].n || 0) + noHistorico;
          out.push({ cnpj, doEscritorio: true, migrada: true, bate: Boolean(c?.bate), resumo: String(c?.resumo || '').slice(0, 400),
            lancamentosLidos: Number(r.lancamentosGravados ?? 0), lancamentosNoContabil: ws.rows[0]?.n ?? null, migradoEm: r.migradoEm || null });
        }
        res.json({ sucesso: true, empresas: out });
      } catch (e) { console.error('Falha na conferência da migração (três sistemas):', (e as Error)?.message || e); res.status(503).json({ sucesso: false, motivo: 'Não foi possível conferir agora.' }); }
    });
  }
  app.get(`${base}/registro/:cnpj`, dep.exigirSessao, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const s = sessaoDe(req); const cnpj = normalizar(req.params.cnpj);
    if (!s || !s.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Empresa fora do seu acesso.' }); return; }
    try {
      const reg = await lerRegistroSistemaAnterior(dep.consultar, cnpj);
      const conferencia = reg.resumo ? await conferirEmpresaMigrada(dep.consultar, cnpj) : null;
      const campos = reg.resumo ? await conferirCamposEmpresaMigrada(dep.consultar, cnpj) : null;
      const analise = reg.resumo ? await analisarEmpresaMigrada(dep.consultar, cnpj) : null;
      const lotes = reg.resumo ? await lotesDaAnalise(dep.consultar, cnpj) : [];
      const { esperado: _e, esperadoLancamentos: _l, saldoFinalEsperado: _s, mapaContas: _m, ...resumo } = (reg.resumo || {}) as any;
      res.json({ sucesso: true, cnpj, resumo: reg.resumo ? { ...resumo, naoEntraram: (resumo.naoEntraram || []).slice(0, 50) } : null, blocos: reg.blocos, conferencia,
        campos: campos ? { resumo: campos.resumo, conferidos: campos.conferidos, totalPendencias: campos.pendencias.length, pendencias: campos.pendencias.slice(0, 300), semCadastroNoRegistro: campos.semCadastroNoRegistro } : null,
        analise: analise ? { resumo: analise.resumo, achados: analise.achados.slice(0, 300).map(({ valorVeio: _v, valorCerto: _c, ...a }) => ({ ...a, alvo: a.alvo ? { tipo: a.alvo.tipo, campo: a.alvo.campo, codigo: a.alvo.codigo, quantidade: a.alvo.ids?.length } : undefined })), lotes } : null });
    } catch (e) { console.error('Falha ao ler registro do sistema anterior:', (e as Error)?.message || e); res.status(503).json({ sucesso: false, motivo: 'Não foi possível ler o registro do sistema anterior agora.' }); }
  });
  // Regras de integração Fiscal → Contábil vindas do sistema anterior (fornecedor/CFOP → conta), com a conferência. Só lê.
  app.get(`${base}/integracao-fiscal/:cnpj`, dep.exigirSessao, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const s = sessaoDe(req); const cnpj = normalizar(req.params.cnpj);
    if (!s || !s.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Empresa fora do seu acesso.' }); return; }
    try {
      const lista = await listarRegrasIntegracaoFiscal(dep.consultar as any, cnpj);
      const conferencia = await conferirRegrasIntegracaoEmpresa(dep.consultar, cnpj);
      res.json({ sucesso: true, cnpj, ...lista, regras: lista.regras.slice(0, 1000), total: lista.regras.length, conferencia });
    } catch (e) { console.error('Falha ao ler as regras de integração:', (e as Error)?.message || e); res.status(503).json({ sucesso: false, motivo: 'Não foi possível ler as regras agora.' }); }
  });
  const ACOES: AcaoAchado[] = ['corrigir', 'desfazer', 'aceitar', 'manter', 'lancar_ajuste', 'desfazer_ajuste', 'corrigir_todos'];
  app.post(`${base}/registro/:cnpj/achado`, dep.exigirOrigemNavegador, dep.exigirSessao, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const s = sessaoDe(req); const cnpj = normalizar(req.params.cnpj);
    if (!s || !s.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Empresa fora do seu acesso.' }); return; }
    if (!s.administrador && !s.escritorioDe) { res.status(403).json({ sucesso: false, motivo: 'Só a equipe do escritório decide os itens da migração.' }); return; }
    const acao = String(req.body?.acao || '') as AcaoAchado; const id = String(req.body?.id || '').slice(0, 200);
    if (!ACOES.includes(acao) || (acao !== 'corrigir_todos' && !id)) { res.status(400).json({ sucesso: false, motivo: 'Ação inválida.' }); return; }
    try {
      await dep.preparar();
      const r = await aplicarAchadoEmpresaMigrada(dep.banco(), cnpj, id, acao, s.login, (p) => dep.workspaceValido(p));
      res.json({ sucesso: true, mensagem: r.mensagem, resumo: r.resumo, bate: r.conferencia.bate, conferencia: r.conferencia.resumo });
    } catch (e) {
      if (e instanceof ErroMigracao || (e instanceof Error && !/connect|ECONN|timeout/i.test(e.message))) { res.status(409).json({ sucesso: false, motivo: motivo(e) }); return; }
      console.error('Falha ao aplicar item da análise da migração:', (e as Error)?.message || e);
      res.status(503).json({ sucesso: false, motivo: 'O banco não confirmou; nada foi alterado. Tente de novo.' });
    }
  });
  // "Decidir para todas" de um grupo (aceitar / manter como veio), com segunda confirmação na tela, e "Desfazer do grupo".
  app.post(`${base}/registro/:cnpj/achado-grupo`, dep.exigirOrigemNavegador, dep.exigirSessao, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const s = sessaoDe(req); const cnpj = normalizar(req.params.cnpj);
    if (!s || !s.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Empresa fora do seu acesso.' }); return; }
    if (!s.administrador && !s.escritorioDe) { res.status(403).json({ sucesso: false, motivo: 'Só a equipe do escritório decide os itens da migração.' }); return; }
    const acao = String(req.body?.acao || ''); const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map((x: unknown) => String(x).slice(0, 200)))].slice(0, 5000) as string[];
    const lote = String(req.body?.lote || '');
    try {
      await dep.preparar();
      if (acao === 'desfazer') { const r = await desfazerGrupoEmpresaMigrada(dep.banco(), cnpj, lote, s.login, (p) => dep.workspaceValido(p)); res.json({ sucesso: true, ...r }); return; }
      if (acao !== 'aceitar' && acao !== 'manter') { res.status(400).json({ sucesso: false, motivo: 'Ação inválida.' }); return; }
      if (req.body?.confirmadoDuasVezes !== true) { res.status(400).json({ sucesso: false, motivo: 'Confirme duas vezes na tela antes de decidir para o grupo todo.' }); return; }
      if (!ids.length) { res.status(400).json({ sucesso: false, motivo: 'Grupo vazio.' }); return; }
      const r = await decidirGrupoEmpresaMigrada(dep.banco(), cnpj, ids, acao, s.login, (p) => dep.workspaceValido(p));
      res.json({ sucesso: true, ...r });
    } catch (e) {
      if (e instanceof ErroMigracao || (e instanceof Error && !/connect|ECONN|timeout/i.test(e.message))) { res.status(409).json({ sucesso: false, motivo: motivo(e) }); return; }
      console.error('Falha ao decidir o grupo da análise da migração:', (e as Error)?.message || e);
      res.status(503).json({ sucesso: false, motivo: 'O banco não confirmou; nada foi alterado. Tente de novo.' });
    }
  });
  app.get(`${base}/registro/:cnpj/bloco/:bloco`, dep.exigirSessao, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const s = sessaoDe(req); const cnpj = normalizar(req.params.cnpj);
    if (!s || !s.cnpjs.includes(cnpj)) { res.status(403).json({ sucesso: false, motivo: 'Empresa fora do seu acesso.' }); return; }
    const bloco = String(req.params.bloco || '').toLowerCase().replace(/[^a-z_]/g, '');
    try { res.json({ sucesso: true, cnpj, bloco, ...(await lerBlocoSistemaAnterior(dep.consultar, cnpj, bloco, Number(req.query.desde) || 0, Number(req.query.limite) || 100)) }); }
    catch (e) { console.error('Falha ao ler bloco do sistema anterior:', (e as Error)?.message || e); res.status(503).json({ sucesso: false, motivo: 'Não foi possível ler este bloco agora.' }); }
  });
}

/** Rotina do Robô Conferidor da Migração do Sistema Anterior (registrado no server.ts). Só lê e avisa. */
export function rotinaConferidorMigracao(dep: Pick<DependenciasRotasMigracao, 'consultar' | 'preparar' | 'bancoConfigurado' | 'robos'> & { banco?: () => BancoTransacional; workspaceValido?: (p: unknown) => boolean }, id = 'conferidor_migracao_sistema_anterior'): () => Promise<unknown> | undefined {
  return () => dep.bancoConfigurado() ? dep.robos.executarRobo(id, async () => {
    await dep.preparar();
    const cnpjs = await cnpjsMigrados(dep.consultar);
    // Primeiro completa sozinho os campos que ficaram vazios (empresas migradas antes dos campos novos), sem sobrescrever.
    let completadas = 0; let camposCompletados = 0;
    if (dep.banco && dep.workspaceValido) {
      for (const cnpj of cnpjs) {
        try { const f = await completarEmpresaMigrada(dep.banco(), cnpj, (p) => dep.workspaceValido!(p)); if (f.length) { completadas++; camposCompletados += f.length; } }
        catch (e) { console.error(`Completar campos da migração falhou para ${cnpj}:`, (e as Error)?.message || e); }
      }
    }
    const problemas: string[] = [];
    const camposPendentes: string[] = [];
    let desatualizados = 0; let totalPendencias = 0; let totalConferir = 0; let totalAjustes = 0;
    const analises: string[] = [];
    for (const cnpj of cnpjs) {
      const c = await conferirEmpresaMigrada(dep.consultar, cnpj);
      if (!c) continue;
      if (!c.bate) problemas.push(`${cnpj}: ${c.resumo}`);
      else if (c.saldosAntigosDesatualizadosNoSistemaAnterior) desatualizados++;
      // Campo a campo: o que estava preenchido no sistema anterior e chegou vazio ou diferente no Murade.
      const an = await analisarEmpresaMigrada(dep.consultar, cnpj).catch(() => null);
      if (an) {
        const ajustes = an.achados.filter((a) => a.tipo === 'ajuste' && a.situacao === 'pendente').length;
        const conferir = an.achados.filter((a) => a.tipo === 'conferir' && a.situacao === 'pendente').length;
        if (ajustes || conferir) analises.push(`${cnpj}: ${conferir} item(ns) para o contador conferir${ajustes ? `, ${ajustes} ajuste(s) prontos esperando o "Sim"` : ''}`);
        totalConferir += conferir; totalAjustes += ajustes;
      }
      const f = await conferirCamposEmpresaMigrada(dep.consultar, cnpj).catch((e) => { console.error(`Conferidor campo a campo falhou para ${cnpj}:`, (e as Error)?.message || e); return null; });
      if (f?.pendencias.length) {
        totalPendencias += f.pendencias.length;
        const ex = f.pendencias[0];
        camposPendentes.push(`${cnpj}: ${f.pendencias.length} campo(s) (ex.: ${ex.item} › ${ex.rotulo}: "${ex.noSistemaAnterior.slice(0, 60)}" no sistema anterior, "${ex.noMurade.slice(0, 60)}" no Rumvex)`);
      }
    }
    let texto = !cnpjs.length ? 'Nenhuma empresa migrada pelo backup do sistema anterior ainda.'
      : problemas.length ? `${problemas.length} de ${cnpjs.length} empresa(s) migrada(s) não batem com o sistema anterior. ${problemas.slice(0, 3).join(' | ')}`
        : `${cnpjs.length} empresa(s) migrada(s) conferida(s): o balancete do Rumvex bate com o sistema anterior em todas${desatualizados ? ` (em ${desatualizados}, a tabela de saldos antiga do sistema anterior estava desatualizada e valeram os lançamentos de lá)` : ''}.`;
    if (cnpjs.length) texto += camposPendentes.length
      ? ` Campo a campo: ${totalPendencias} pendência(s) em ${camposPendentes.length} empresa(s) — ${camposPendentes.slice(0, 3).join(' | ')}. Veja na empresa › Migração › "O que veio do sistema anterior".`
      : ' Campo a campo: todos os campos preenchidos no sistema anterior estão iguais no Rumvex.';
    if (completadas) texto += ` Completei sozinho ${camposCompletados} campo(s) vazio(s) em ${completadas} empresa(s) a partir do registro do sistema anterior (nada foi sobrescrito).`;
    // Regras de integração Fiscal → Contábil (de-para) vindas do sistema anterior: batem com o backup e as contas estão no plano?
    let comRegras = 0; let totalRegras = 0; const regrasComProblema: string[] = [];
    for (const cnpj of cnpjs) {
      const ri = await conferirRegrasIntegracaoEmpresa(dep.consultar, cnpj).catch((e) => { console.error(`Conferência das regras de integração falhou para ${cnpj}:`, (e as Error)?.message || e); return null; });
      if (!ri) continue;
      comRegras++; totalRegras += ri.regras;
      if (!ri.bate) regrasComProblema.push(`${cnpj}: ${ri.resumo}`);
    }
    if (comRegras) texto += regrasComProblema.length ? ` Regras de integração Fiscal → Contábil: ${regrasComProblema.length} empresa(s) com diferença — ${regrasComProblema.slice(0, 2).join(' | ')}.` : ` Regras de integração Fiscal → Contábil: ${totalRegras} regra(s) em ${comRegras} empresa(s) batem com o backup.`;
    if (cnpjs.length && analises.length) texto += ` Análise do que veio errado do sistema anterior: ${totalConferir} item(ns) para o contador conferir${totalAjustes ? ` e ${totalAjustes} ajuste(s) prontos` : ''} — ${analises.slice(0, 3).join(' | ')}.`;
    dep.robos.registrarResultadoRobo(id, texto);
    dep.robos.definirAlertaRobo(id, problemas.length || camposPendentes.length || totalAjustes || regrasComProblema.length ? { nivel: 'aviso', texto } : null);
  }).catch((e) => console.error('Falha no Robô Conferidor da Migração do Sistema Anterior:', (e as Error)?.message || e)) : undefined;
}
