// Aviso no celular (uma vez por dia por aviso) e agenda "Próximos vencimentos" do carnê-leão, do LCDPR e das SCP.
// Parte pura sempre; parte com Postgres DE VERDADE pula sem os binários.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  avisoImportante, cargaDoAviso, cargaResumo, conferirAvisosCelularEspeciais, enviarAvisosCelularEspeciais, equipeDoEscritorio, limparCacheAvisoEspeciaisParaTeste,
  montarAgendaEspeciais, semValores, textoConferenciaAvisoEspecial, textoItemAgenda, type AchadoParaAviso, type CargaEspecial, type DepsAvisoEspecial,
} from '../../src/server/avisosObrigacoesEspeciais';
import { agendaDoEscritorio } from '../../src/server/obrigacoesEspeciaisRotas';
import { gravarClientePF, gravarLancamentoPF, gravarScp, prepararTabelasObrigacoesEspeciais, reiniciarPreparoObrigacoesEspeciaisParaTeste } from '../../src/server/obrigacoesEspeciaisStore';
import { FERRAMENTAS_OBRIGACOES_ESPECIAIS, INSTRUCAO_OBRIGACOES_ESPECIAIS } from '../../src/server/agenteObrigacoesEspeciais';
import { TIPOS_URGENTE_CONTABIL } from '../../src/server/alertaUrgenteContabil';

const ANA = { cpf: '11144477735', nome: 'Ana', carneLeaoMensal: true };
const ALUGUEL_OUT = { id: 'a', data: '2026-10-05', natureza: 'rendimento', tipo: 'aluguel', valorCentavos: 900000, historico: 'aluguel' } as any;
const SCP = { cnpjScp: '11444777000161', cnpjOstensivo: '11222333000181', nome: 'Obra', percentualOstensivoCentesimos: 5000, participantes: [], situacao: 'ativa' } as any;

const achado = (p: Partial<AchadoParaAviso>): AchadoParaAviso => ({ tenant: 'esc1', chave: '11144477735:venc:2026-10', tipo: 'carne_leao', nivel: 'urgente', texto: 'Ana: DARF 0190 do carnê-leão de 10/2026 (R$ 1.234,56) vence em 3 dia(s) (30/11/2026).', ...p });

test('só os avisos importantes vão para o celular', () => {
  assert.equal(avisoImportante(achado({})), true);
  assert.equal(avisoImportante(achado({ chave: '111:sem:2026-10', nivel: 'atencao' })), false, 'mês sem apuração fica só na tela');
  assert.equal(avisoImportante(achado({ tipo: 'lcdpr', chave: '529:2025:prazo' })), true);
  assert.equal(avisoImportante(achado({ tipo: 'lcdpr', chave: '529:2025:err' })), true);
  assert.equal(avisoImportante(achado({ tipo: 'lcdpr', chave: '529:2025:err', nivel: 'atencao' })), false, 'pendência de quem não é obrigado fica na tela');
  assert.equal(avisoImportante(achado({ tipo: 'lcdpr', chave: '529:2026:sug', nivel: 'aviso' })), false);
  assert.equal(avisoImportante(achado({ tipo: 'scp', chave: '11444777000161:ecd' })), true);
  assert.equal(avisoImportante(achado({ tipo: 'scp', chave: '11444777000161:ws', nivel: 'atencao' })), false);
});

test('sem valores na tela bloqueada; resumo quando são muitos', () => {
  const c = cargaDoAviso(achado({}));
  assert.doesNotMatch(`${c.titulo} ${c.corpo}`, /R\$/);
  assert.match(c.titulo, /^Carnê-leão — Ana/);
  assert.match(c.corpo, /vence em 3 dia\(s\) \(30\/11\/2026\)\. Abra (?:Rumvex )?Contábil › Obrigações & Gestão › Obrigações especiais\./);
  assert.equal(semValores('X (R$ 10,00) e R$ 5,00 fim.'), 'X e fim.');
  const r = cargaResumo([achado({}), achado({ chave: 'b:venc:1' }), achado({ tipo: 'scp', chave: 'x:ecd', texto: 'SCP Obra: a ECD vence' }), achado({ tipo: 'lcdpr', chave: 'y:prazo', texto: 'José — LCDPR 2025: prazo' })]);
  assert.match(r.titulo, /4 aviso/); assert.match(r.corpo, /2 de Carnê-leão, 1 de LCDPR, 1 de SCP/); assert.doesNotMatch(r.corpo, /R\$/);
});

test('os três tipos novos aparecem em "Meus alertas de vencimento no celular"', () => {
  for (const t of ['CONTABIL_CARNE_LEAO', 'CONTABIL_LCDPR', 'CONTABIL_SCP']) assert.ok(TIPOS_URGENTE_CONTABIL.some((x) => x.tipo === t), t);
});

test('agenda: carnê-leão desta semana, vencido sem pagamento, pago some, LCDPR sem data oficial e SCP por prazo', () => {
  const entrada = (pago = false) => ({ clientes: [
    { cliente: { ...ANA, ...(pago ? { carneLeaoMeses: { '2026-10': { dependentes: 0, pagoEm: '2026-11-20' } } } : {}) }, carneLeao: [ALUGUEL_OUT], lcdpr: {} },
    { cliente: { cpf: '52998224725', nome: 'José', produtorRural: true }, carneLeao: [], lcdpr: { 2026: [] } },
  ], scps: [SCP] });
  const semana = montarAgendaEspeciais(entrada() as any, '2026-11-27', 7);
  const cl = semana.find((i) => i.tipo === 'carne_leao')!;
  assert.equal(cl.vencimento, '2026-11-30'); assert.equal(cl.dias, 3); assert.equal(cl.situacao, 'semana'); assert.ok(cl.valorCentavos! > 0);
  assert.match(textoItemAgenda(cl), /DARF 0190 de 10\/2026 — Ana: vence em 30\/11\/2026 \(3 dia\(s\)\)/);
  const l = semana.find((i) => i.tipo === 'lcdpr')!;
  assert.equal(l.vencimento, null); assert.equal(l.situacao, 'a_confirmar'); assert.match(l.detalhe, /a confirmar/i);
  assert.ok(!semana.some((i) => i.tipo.startsWith('scp')), 'ECD da SCP de 2026 vence em 30/06/2027: fora dos 7 dias');
  const ano = montarAgendaEspeciais(entrada() as any, '2026-11-27', 400);
  assert.deepEqual(ano.filter((i) => i.tipo.startsWith('scp')).map((i) => [i.tipo, i.vencimento]), [['scp_ecd', '2027-06-30'], ['scp_ecf', '2027-07-30']]);
  const depois = montarAgendaEspeciais(entrada() as any, '2026-12-10', 7);
  const venc = depois.find((i) => i.tipo === 'carne_leao')!;
  assert.equal(venc.situacao, 'vencido'); assert.equal(venc.dias, -10);
  assert.ok(!montarAgendaEspeciais(entrada(true) as any, '2026-12-10', 7).some((i) => i.tipo === 'carne_leao'), 'pago sai da agenda');
  // Antes do prazo da ECD do ano anterior: entra a de 2025.
  const junho = montarAgendaEspeciais({ clientes: [], scps: [SCP] }, '2026-06-20', 45);
  assert.deepEqual(junho.map((i) => [i.tipo, i.vencimento, i.obrigacao]), [['scp_ecd', '2026-06-30', 'ECD da SCP — ano 2025'], ['scp_ecf', '2026-07-31', 'ECF da SCP — ano 2025']]);
  assert.ok(!montarAgendaEspeciais({ clientes: [], scps: [{ ...SCP, situacao: 'encerrada' }] }, '2026-06-20', 30).length, 'SCP encerrada não entra');
});

test('Murad: agenda "o que vence esta semana" e botão de avisar no celular', async () => {
  assert.match(INSTRUCAO_OBRIGACOES_ESPECIAIS, /o que vence esta semana dos clientes pessoa física/);
  const ag = FERRAMENTAS_OBRIGACOES_ESPECIAIS.find((f) => f.declaracao.name === 'agenda_vencimentos_pessoa_fisica')! as any;
  const chamadas: string[] = [];
  const itens = montarAgendaEspeciais({ clientes: [{ cliente: ANA as any, carneLeao: [ALUGUEL_OUT], lcdpr: {} }], scps: [] }, '2026-11-27', 7).map((i) => ({ ...i, texto: textoItemAgenda(i) }));
  const ctx = { chamarApi: async (m: string, u: string) => { chamadas.push(`${m} ${u}`); return { status: 200, corpo: { sucesso: true, hoje: '2026-11-27', itens, avisosCelularHoje: [] } }; } };
  const r = await ag.executar(ctx, {});
  assert.deepEqual(chamadas, ['GET /api/contabil/obrigacoes-especiais/agenda?dias=7']);
  assert.equal(r.periodo, 'de hoje (27/11/2026) até 04/12/2026'); assert.equal(r.noPeriodo.length, 1); assert.match(r.noPeriodo[0], /Ana/); assert.equal(r.nada, false);
  const av = FERRAMENTAS_OBRIGACOES_ESPECIAIS.find((f) => f.declaracao.name === 'avisar_celular_obrigacoes_especiais')! as any;
  assert.equal(av.tipo, 'acao', 'vira cartão de OK');
  const p = await av.preparar(ctx, {}); assert.ok(p.titulo);
  await av.executar(ctx, p.params);
  assert.equal(chamadas.at(-1), 'POST /api/contabil/obrigacoes-especiais/avisar-celular');
});

// ------------------------------------------------------------------------------------------------ com Postgres
const BIN = '/usr/lib/postgresql/16/bin';
const temPg = existsSync(`${BIN}/initdb`) && existsSync('/usr/bin/psql') && spawnSync('id', ['postgres']).status === 0;
const lit = (v: unknown): string => v === null || v === undefined ? 'NULL' : Array.isArray(v) ? `ARRAY[${v.map(lit).join(',')}]::text[]` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

test('aviso no celular no banco: uma vez por dia por aviso, cada escritório só a sua equipe, conferidor', { skip: !temPg && 'sem Postgres local' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pgavisoesp-')); chmodSync(dir, 0o777);
  const porta = String(59000 + Math.floor(Math.random() * 900));
  const comoPg = (cmd: string) => execFileSync('su', ['postgres', '-s', '/bin/sh', '-c', cmd], { stdio: 'pipe' });
  comoPg(`${BIN}/initdb -D ${dir}/data -A trust -U postgres >/dev/null && ${BIN}/pg_ctl -D ${dir}/data -o '-p ${porta} -k ${dir} -c listen_addresses=' -l ${dir}/log -w start >/dev/null`);
  const psql = (sql: string) => execFileSync('psql', ['-h', dir, '-p', porta, '-U', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const q = async (sql: string, params: unknown[] = []) => {
    let t = sql; for (let i = params.length; i >= 1; i--) t = t.split(`$${i}`).join(lit(params[i - 1]));
    if (/^\s*(insert|delete|update)\b/i.test(t) && !/returning/i.test(t)) t += ' RETURNING 1';
    if (!/^\s*(select|insert|update|delete|with)\b/i.test(t)) { psql(t); return { rows: [] as any[], rowCount: 0 }; }
    const rows = JSON.parse(psql(`WITH _r AS (${t}) SELECT coalesce(json_agg(_r), '[]'::json) FROM _r`).trim() || '[]');
    return { rows, rowCount: rows.length };
  };
  try {
    limparCacheAvisoEspeciaisParaTeste(); reiniciarPreparoObrigacoesEspeciaisParaTeste();
    await prepararTabelasObrigacoesEspeciais(q);
    await q(`CREATE TABLE contabil_auth_users (id text PRIMARY KEY, login text, tenant_id text, office_owner text, disabled boolean NOT NULL DEFAULT false)`);
    await q(`CREATE TABLE contabil_auth_company_access (user_id text, cnpj char(14), role text)`);
    await q(`INSERT INTO contabil_auth_users (id, login, tenant_id) VALUES ('esc1','dono1','esc1'), ('esc2','dono2','esc2')`);
    await q(`INSERT INTO contabil_auth_users (id, login, tenant_id, office_owner) VALUES ('m1','maria','esc1','esc1'), ('m2','leitor','esc1','esc1')`);
    await q(`INSERT INTO contabil_auth_users (id, login, tenant_id, office_owner, disabled) VALUES ('m3','saiu','esc1','esc1',true)`);
    await q(`INSERT INTO contabil_auth_company_access VALUES ('m2','11222333000181','viewer'), ('esc1','11222333000181','admin')`);
    assert.deepEqual((await equipeDoEscritorio(q, 'esc1')).map((u) => u.login).sort(), ['dono1', 'maria'], 'sem desativado e sem quem só tem leitura');
    assert.deepEqual((await equipeDoEscritorio(q, 'esc2')).map((u) => u.login), ['dono2']);

    const enviados: Array<{ userId: string; carga: CargaEspecial }> = [];
    let aparelhos: Record<string, number> = { esc1: 1, m1: 1 };
    const deps: DepsAvisoEspecial = {
      destinatarios: (t) => equipeDoEscritorio(q, t),
      enviarUsuario: async (userId, carga) => { const n = aparelhos[userId] || 0; if (n) enviados.push({ userId, carga }); return { enviados: n, aparelhos: n }; },
      desligados: async () => new Map([['CONTABIL_SCP', ['maria']]]),
    };
    const lista = [achado({}), achado({ tenant: 'esc2', chave: '999:venc:2026-10', texto: 'Beto: DARF vence' }), achado({ tipo: 'scp', chave: 'x:ecd', texto: 'SCP Obra: ECD vence em 10 dia(s)' }), achado({ chave: '1:sem:2026-10', nivel: 'atencao' })];

    // Antes das 8h o robô não manda; o botão manual manda.
    let r = await enviarAvisosCelularEspeciais(q, lista, deps, '2026-11-27', 7);
    assert.equal(r.novos, 0); assert.equal(enviados.length, 0);
    r = await enviarAvisosCelularEspeciais(q, lista, deps, '2026-11-27', 9);
    assert.equal(r.importantes, 3); assert.equal(r.novos, 2, 'esc2 não tem aparelho: fica para a próxima rodada'); assert.equal(r.semAparelho, 1);
    assert.deepEqual(enviados.map((e) => `${e.userId}:${e.carga.titulo.split(' — ')[0]}`).sort(), ['esc1:Carnê-leão', 'esc1:SCP', 'm1:Carnê-leão'], 'maria desligou SCP; esc2 nunca recebe aviso do esc1');
    assert.ok(enviados.every((e) => !/R\$/.test(e.carga.corpo)));

    // Mesma rodada de novo no mesmo dia: nada repete.
    enviados.length = 0;
    r = await enviarAvisosCelularEspeciais(q, lista, deps, '2026-11-27', 11, true);
    assert.equal(enviados.length, 0); assert.equal(r.jaAvisadosHoje, 2);
    // O escritório 2 ativou o aparelho: recebe na rodada seguinte, só o dele.
    aparelhos = { ...aparelhos, esc2: 1 };
    r = await enviarAvisosCelularEspeciais(q, lista, deps, '2026-11-27', 13);
    assert.deepEqual(enviados.map((e) => e.userId), ['esc2']); assert.equal(r.novos, 1);
    // No dia seguinte avisa de novo (uma vez por dia).
    enviados.length = 0;
    await enviarAvisosCelularEspeciais(q, lista, deps, '2026-11-28', 9);
    assert.equal(enviados.length, 4);

    // Mais de 3 avisos para a mesma pessoa: um aviso só, com o resumo.
    enviados.length = 0;
    const muitos = [1, 2, 3, 4].map((n) => achado({ chave: `c${n}:venc:2026-10`, texto: `Cliente ${n}: DARF vence` }));
    await enviarAvisosCelularEspeciais(q, muitos, deps, '2026-11-29', 9);
    assert.deepEqual(enviados.map((e) => e.carga.tag), ['especiais-resumo', 'especiais-resumo']);

    // Outra instância enviando agora: não manda nada (sem aviso em dobro); depois a trava é liberada.
    await q(`UPDATE contabil_especiais_aviso_trava SET ate = now() + interval '1 minute' WHERE id = 1`);
    enviados.length = 0;
    const ocupado = await enviarAvisosCelularEspeciais(q, [achado({ chave: 'tr:venc:2026-10', texto: 'Trava: DARF vence' })], deps, '2026-11-30', 9);
    assert.equal(ocupado.emAndamento, true); assert.equal(enviados.length, 0);
    await q(`UPDATE contabil_especiais_aviso_trava SET ate = now() - interval '1 second' WHERE id = 1`);
    assert.equal((await enviarAvisosCelularEspeciais(q, [achado({ chave: 'tr:venc:2026-10', texto: 'Trava: DARF vence' })], deps, '2026-11-30', 9)).novos, 1);

    // Conferidor: antes das 10h não cobra; aviso sem registro hoje = robô parado; sem aparelho = informação.
    const novo = achado({ chave: 'zz:venc:2026-10', texto: 'Zé: DARF vence' });
    assert.deepEqual(await conferirAvisosCelularEspeciais(q, [novo], '2026-11-27', 9), { semEnvio: [], semAparelho: [], falhaEntrega: [] });
    let c = await conferirAvisosCelularEspeciais(q, [...lista, novo], '2026-11-27', 15);
    assert.equal(c.semEnvio.length, 1); assert.equal(c.falhaEntrega.length, 0);
    assert.match(textoConferenciaAvisoEspecial(c, true), /^ATENÇÃO: 1 aviso\(s\) importante\(s\) sem envio hoje/);
    assert.match(textoConferenciaAvisoEspecial({ semEnvio: [], semAparelho: [], falhaEntrega: [] }, false), /VAPID/);
    // Aparelho que falha na entrega aparece no conferidor.
    const quebra: DepsAvisoEspecial = { ...deps, enviarUsuario: async () => ({ enviados: 0, aparelhos: 1 }) };
    await enviarAvisosCelularEspeciais(q, [novo], quebra, '2026-11-27', 15);
    c = await conferirAvisosCelularEspeciais(q, [novo], '2026-11-27', 15);
    assert.equal(c.falhaEntrega.length, 1);

    // Agenda do escritório pelo banco: clientes do tenant + SCP das empresas que a pessoa enxerga.
    await gravarClientePF(q, 'esc1', ANA as any);
    await gravarLancamentoPF(q, 'esc1', ANA.cpf, 'carne_leao', ALUGUEL_OUT);
    await gravarClientePF(q, 'esc2', { cpf: '52998224725', nome: 'Outro escritório' });
    await gravarLancamentoPF(q, 'esc2', '52998224725', 'carne_leao', { ...ALUGUEL_OUT, id: 'b' });
    await gravarScp(q, SCP);
    const ag = await agendaDoEscritorio(q, 'esc1', ['11222333000181'], '2026-11-27', 400);
    assert.deepEqual(ag.map((i) => `${i.tipo}:${i.quem}`), ['carne_leao:Ana', 'scp_ecd:SCP Obra', 'scp_ecf:SCP Obra']);
    const ag2 = await agendaDoEscritorio(q, 'esc2', [], '2026-11-27', 400);
    assert.deepEqual(ag2.map((i) => i.quem), ['Outro escritório'], 'cada escritório só vê os seus');
  } finally {
    try { comoPg(`${BIN}/pg_ctl -D ${dir}/data -m immediate stop >/dev/null`); } catch { /* parado */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
