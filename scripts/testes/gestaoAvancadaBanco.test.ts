// Gestão avançada com Postgres DE VERDADE (pula sem os binários): robôs do orçamento, da PTAX (Banco Central simulado), da moeda
// estrangeira (lançamentos para aprovação no documento da empresa) e conferidor da consolidação.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LancamentoContabil } from '../../src/types';
import { gravarConfigMoeda, gravarCotacoes, gravarGrupo, gravarOperacaoMoeda, lerCotacoes, lerOperacaoMoeda, lerOrcamento, prepararTabelasGestaoAvancada, reiniciarPreparoGestaoAvancadaParaTeste, inserirOrcamentoSeNovo } from '../../src/server/gestaoAvancadaStore';
import { achadosGestaoAvancada, limparAchadosGestaoParaTeste, registrarRotasGestaoAvancada, roboConsolidacao, roboMoeda, roboOrcamento, roboPtax, type AcessoWorkspaces } from '../../src/server/gestaoAvancadaRotas';
import express from 'express';
import { PLANO, L } from './fixtures/gestaoAvancadaFixture';

const BIN = '/usr/lib/postgresql/16/bin';
const temPg = existsSync(`${BIN}/initdb`) && existsSync('/usr/bin/psql') && spawnSync('id', ['postgres']).status === 0;
const lit = (v: unknown): string => v === null || v === undefined ? 'NULL' : Array.isArray(v) ? `ARRAY[${v.map(lit).join(',')}]::text[]` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

function wsFalso(docs: Map<string, Record<string, any>>): AcessoWorkspaces {
  return {
    async ler(cnpj) { return docs.get(cnpj) ?? null; },
    async *percorrer() { for (const [cnpj, payload] of docs) yield { cnpj, payload }; },
    alterar: (async (cnpj: string, fn: any) => {
      const atual = docs.get(cnpj)!; const r = fn(atual, { fechadas: new Set<string>() });
      if (r.payload) docs.set(cnpj, r.payload);
      return { resultado: r.resultado, dados: r.payload, versao: 2, atualizadoEm: new Date().toISOString() };
    }) as any,
  };
}

test('gestão avançada no banco: robôs do orçamento, PTAX, moeda estrangeira e consolidação', { skip: !temPg && 'sem Postgres local' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pggestao-')); chmodSync(dir, 0o777);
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
    reiniciarPreparoGestaoAvancadaParaTeste(); limparAchadosGestaoParaTeste();
    await prepararTabelasGestaoAvancada(q);
    const agora = new Date('2026-12-13T15:00:00Z');
    const mm = (i: number) => String(i).padStart(2, '0');

    // ---------- orçamento: empresa com 2025 e 2026 (novembro de 2026 caiu 30% nas vendas)
    const lanc: LancamentoContabil[] = [];
    for (let m = 1; m <= 12; m++) { lanc.push(L(`2025-${mm(m)}-10`, '1.1.01', '3.1.01', 10000)); lanc.push(L(`2025-${mm(m)}-05`, '4.1.01', '1.1.01', 2000)); }
    for (let m = 1; m <= 11; m++) { lanc.push(L(`2026-${mm(m)}-10`, '1.1.01', '3.1.01', m === 11 ? 7000 : 10000)); lanc.push(L(`2026-${mm(m)}-05`, '4.1.01', '1.1.01', 2000)); }
    const docs = new Map<string, Record<string, any>>([['11111111000191', { empresa: { razaoSocial: 'Alfa Comércio Ltda', whatsapp: '62999998888' }, contas: PLANO, lancamentos: lanc }]]);
    const ws = wsFalso(docs);
    const r1 = await roboOrcamento(q, agora, ws);
    assert.match(r1, /^2 orçamento\(s\) montado\(s\)/);
    const o26 = await lerOrcamento(q, '11111111000191', 2026); const o27 = await lerOrcamento(q, '11111111000191', 2027);
    assert.equal(o26!.baseAte, '2025-12'); assert.equal(o27!.baseAte, '2026-11');
    assert.equal(o27!.linhas.find((l) => l.conta === '3.1.01')!.valores['11'], 700_000); // nov/2027 = nov/2026
    const ach = achadosGestaoAvancada({ cnpjs: ['11111111000191'], tipo: 'orcamento' });
    assert.equal(ach.length, 1); assert.match(ach[0].texto, /Vendas de mercadorias \(receita R\$\s107\.000,00 x R\$\s110\.000,00/);
    // nunca sobrescreve: o robô de novo não troca o que a pessoa ajustou
    await q(`UPDATE contabil_orcamentos SET dados = jsonb_set(dados, '{ajusteGeralBp}', '700') WHERE ano=2027`);
    assert.match(await roboOrcamento(q, agora, ws), /^0 orçamento/);
    assert.equal((await lerOrcamento(q, '11111111000191', 2027))!.ajusteGeralBp, 700);
    assert.equal(await inserirOrcamentoSeNovo(q, o27!), false);

    // ---------- PTAX: Banco Central simulado (só o boletim de Fechamento entra)
    const pedidos: string[] = [];
    const bcb = (async (url: string) => {
      pedidos.push(decodeURIComponent(String(url)));
      const moeda = /@moeda='([A-Z]{3})'/.exec(decodeURIComponent(String(url)))![1];
      const v = moeda === 'USD' ? [
        { cotacaoCompra: 5.1, cotacaoVenda: 5.11, dataHoraCotacao: '2026-10-30 13:05:00.0', tipoBoletim: 'Fechamento' },
        { cotacaoCompra: 4.9, cotacaoVenda: 4.91, dataHoraCotacao: '2026-11-30 13:05:00.0', tipoBoletim: 'Fechamento' },
        { cotacaoCompra: 4.95, cotacaoVenda: 4.96, dataHoraCotacao: '2026-11-30 10:05:00.0', tipoBoletim: 'Abertura' },
        { cotacaoCompra: 5.0, cotacaoVenda: 5.01, dataHoraCotacao: '2026-10-15 13:05:00.0', tipoBoletim: 'Fechamento' },
      ] : [];
      return new Response(JSON.stringify({ value: v }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    // operação sem taxa: o robô preenche pela PTAX
    await gravarOperacaoMoeda(q, '11111111000191', { id: 'ME-1', tipo: 'direito', moeda: 'USD', descricao: 'Exportação NF 10', contaPatrimonial: '1.1.02', data: '2026-10-15', valorMoeda: 1_000_000, liquidacoes: [] });
    const rp = await roboPtax(q, bcb, agora);
    assert.match(rp, /0 falha/);
    assert.ok(pedidos.some((u) => /@moeda='USD'&@dataInicial='10-05-2026'/.test(u))); // desde a operação mais antiga − 10 dias
    assert.deepEqual((await lerCotacoes(q, 'USD', '2026-10-01', '2026-12-31')).map((c) => [c.data, c.compra4]), [['2026-10-15', 50000], ['2026-10-30', 51000], ['2026-11-30', 49000]]);
    const nPedidos = pedidos.length; await roboPtax(q, bcb, agora);
    assert.ok(pedidos.length - nPedidos <= 3); // só busca o que falta (os dias depois da última cotação guardada)

    // ---------- moeda: preenche a taxa, prepara out e nov para aprovação, sem duplicar
    await gravarConfigMoeda(q, '11111111000191', { regimeFiscal: 'caixa' });
    const rm = await roboMoeda(q, agora, ws);
    assert.match(rm, /2 variação\(ões\) cambial\(is\) preparada\(s\)/);
    assert.equal((await lerOperacaoMoeda(q, '11111111000191', 'ME-1'))!.taxa4, 50000);
    const vc = docs.get('11111111000191')!.lancamentos.filter((l: LancamentoContabil) => l.id.startsWith('VC-'));
    assert.deepEqual(vc.map((l: LancamentoContabil) => [l.id, l.contaDebitoCodigo, l.contaCreditoCodigo, l.valor, l.statusManual]), [
      ['VC-ME-1-2026-10', '1.1.02', '3.2.01', 1000, 'pendente_aprovacao'], ['VC-ME-1-2026-11', '4.2.01', '1.1.02', 2000, 'pendente_aprovacao']]);
    assert.match(await roboMoeda(q, agora, ws), /0 variação\(ões\) cambial\(is\) preparada\(s\) e 0 atualizada/);
    assert.equal(docs.get('11111111000191')!.lancamentos.filter((l: LancamentoContabil) => l.id.startsWith('VC-')).length, 2);
    // lançamento com "US$" no histórico fora do controle: conferidor avisa
    docs.get('11111111000191')!.lancamentos.push({ ...L('2026-11-03', '1.1.01', '3.1.01', 100), historico: 'Recebimento invoice US$ 20,00' });
    await roboMoeda(q, agora, ws);
    assert.ok(achadosGestaoAvancada({ cnpjs: ['11111111000191'], tipo: 'moeda' }).some((a) => /fora do controle de moeda estrangeira/.test(a.texto)));

    // ---------- consolidação: par intercompanhia que não bate vira aviso urgente
    docs.set('22222222000191', { empresa: { razaoSocial: 'Beta Serviços Ltda' }, contas: PLANO, lancamentos: [L('2026-01-05', '1.1.01', '2.1.02', 450)] });
    docs.get('11111111000191')!.lancamentos.push(L('2026-01-05', '1.1.03', '1.1.01', 500));
    await gravarGrupo(q, 'esc1', { id: 'G1', nome: 'Grupo Alfa', controladora: '11111111000191', membros: [{ cnpj: '11111111000191' }, { cnpj: '22222222000191' }], intercompanhia: [{ id: 'IC1', descricao: 'Empréstimo Alfa → Beta', tipo: 'saldo', a: { cnpj: '11111111000191', conta: '1.1.03' }, b: { cnpj: '22222222000191', conta: '2.1.02' } }] });
    const rc = await roboConsolidacao(q, agora, ws);
    assert.match(rc, /^1 grupo/);
    const ac = achadosGestaoAvancada({ tenant: 'esc1', tipo: 'consolidacao' });
    assert.ok(ac.some((a) => a.nivel === 'urgente' && /diferença de R\$\s50,00 a conciliar/.test(a.texto)));
    assert.equal(achadosGestaoAvancada({ tenant: 'outro', tipo: 'consolidacao' }).length, 0); // cada escritório vê só os seus

    // ---------- rotas (as mesmas da tela e da Murad), com sessão de um escritório
    const A = '11222333000181', B = '11444777000161';
    docs.set(A, { empresa: { razaoSocial: 'Gama Ltda', whatsapp: '62988887777' }, contas: PLANO, lancamentos: lanc.map((l) => ({ ...l })) });
    docs.set(B, { empresa: { razaoSocial: 'Delta Ltda' }, contas: PLANO, lancamentos: [] });
    const app = express(); app.use(express.json());
    const sessao = { userId: 'u1', login: 'contadora@x', cnpjs: [A, B], memberships: [{ cnpj: A, role: 'admin' }, { cnpj: B, role: 'viewer' }], administrador: false, tenantId: 'esc2' };
    registrarRotasGestaoAvancada(app, { exigirOrigemNavegador: (_q, _r, n) => n(), exigirSessaoContabil: (req: any, _r, n) => { req.sessaoContabil = sessao; n(); }, consultar: q, buscar: bcb, workspaces: ws });
    const srv = app.listen(0); const base = `http://127.0.0.1:${(srv.address() as any).port}`;
    const chamar = async (m: string, u: string, corpo?: unknown) => { const r = await fetch(base + u, { method: m, headers: { 'Content-Type': 'application/json' }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }); return { status: r.status, corpo: await r.json() as any }; };
    try {
      let r = await chamar('POST', `/api/workspaces/${A}/orcamento/montar`, { ano: 2027, ajusteGeralPct: '5' });
      assert.equal(r.status, 200, JSON.stringify(r.corpo)); assert.match(r.corpo.mensagem, /Orçamento de 2027 montado pelo realizado de 12\/2025 a 11\/2026 com ajuste de 5%/);
      r = await chamar('POST', `/api/workspaces/${A}/orcamento/montar`, { ano: 2027 }); assert.equal(r.status, 409); // não refaz sem pedir
      r = await chamar('POST', `/api/workspaces/${A}/orcamento/ajustar`, { ano: 2027, conta: '4.1.01', meses: ['3'], valor: '3.000,00' });
      assert.equal(r.corpo.orcamento.linhas.find((l: any) => l.conta === '4.1.01').valores['03'], 300_000);
      r = await chamar('GET', `/api/workspaces/${A}/orcamento?ano=2026&mes=11`); assert.equal(r.corpo.orcamento, null); // 2026 desta empresa não foi montado (o robô monta)
      r = await chamar('GET', `/api/workspaces/${A}/orcamento/relatorio?ano=2027&mes=01`);
      assert.match(r.corpo.whatsapp, /^https:\/\/wa\.me\/5562988887777\?text=/); assert.match(r.corpo.html, /<title>Orçamento x realizado Gama Ltda jan\/2027<\/title>/);
      r = await chamar('POST', `/api/workspaces/${B}/orcamento/montar`, { ano: 2027 }); assert.equal(r.status, 403); // somente leitura
      r = await chamar('GET', `/api/workspaces/99999999000191/moeda`); assert.equal(r.status, 403); // fora do acesso
      // operação com contrapartida: taxa pela PTAX e lançamento inicial para aprovação
      r = await chamar('POST', `/api/workspaces/${A}/moeda/operacoes`, { tipo: 'direito', moeda: 'USD', descricao: 'Exportação 77', valorMoeda: '2.000,00', data: '2026-10-17', contaPatrimonial: '1.1.02', contaContrapartida: '3.1.01' });
      assert.equal(r.status, 200, JSON.stringify(r.corpo)); assert.match(r.corpo.mensagem, /2\.000,00 USD x 5,0000 = R\$\s10\.000,00\. Sem PTAX no dia: usei a de 15\/10\/2026\. O lançamento inicial foi para aprovação\./);
      const ini = docs.get(A)!.lancamentos.find((l: any) => String(l.id).startsWith('ME-INI-'));
      assert.deepEqual([ini.contaDebitoCodigo, ini.contaCreditoCodigo, ini.valor, ini.statusManual], ['1.1.02', '3.1.01', 10000, 'pendente_aprovacao']);
      r = await chamar('POST', `/api/workspaces/${A}/moeda/config`, { contaVariacaoAtiva: '3.2.01', contaVariacaoPassiva: '4.2.01', regimeFiscal: 'competencia' }); assert.equal(r.corpo.config.regimeFiscal, 'competencia');
      r = await chamar('POST', `/api/workspaces/${A}/moeda/fechamento`, {});
      assert.match(r.corpo.mensagem, /2 lançamento\(s\) de variação cambial preparado\(s\) para aprovação/);
      r = await chamar('GET', `/api/workspaces/${A}/moeda`);
      const op = r.corpo.operacoes[0]; assert.deepEqual(op.meses.map((m: any) => [m.competencia, m.contabil, m.fiscal.ativa, m.fiscal.passiva]), [['2026-10', 20_000, 20_000, 0], ['2026-11', -40_000, 0, 40_000]]);
      r = await chamar('POST', `/api/workspaces/${A}/moeda/operacoes/${op.id}/liquidacao`, { data: '2026-12-02', valorMoeda: '5.000,00' }); assert.equal(r.status, 422); // passa do saldo
      r = await chamar('GET', `/api/contabil/ptax?moeda=USD&data=2026-11-30`); assert.deepEqual([r.corpo.compra, r.corpo.venda], ['4,9000', '4,9100']);
      // grupo: só empresas do acesso; consolida
      r = await chamar('POST', '/api/contabil/grupos', { nome: 'Grupo Gama', controladora: A, membros: [{ cnpj: '99999999000191' }] }); assert.equal(r.status, 422);
      r = await chamar('POST', '/api/contabil/grupos', { nome: 'Grupo Gama', controladora: A, membros: [{ cnpj: B }] }); assert.equal(r.status, 200);
      const gid = r.corpo.grupo.id;
      r = await chamar('GET', `/api/contabil/grupos/${gid}/consolidar?ate=2026-11`); assert.equal(r.corpo.consolidado.tipo, 'combinada'); assert.equal(r.corpo.consolidado.balanco.ativoTotal, r.corpo.consolidado.balanco.passivoMaisPl);
      r = await chamar('GET', '/api/contabil/grupos'); assert.deepEqual(r.corpo.grupos.map((g: any) => g.nome), ['Grupo Gama']); // o grupo do esc1 não aparece
      r = await chamar('DELETE', `/api/contabil/grupos/${gid}`); assert.equal(r.status, 200);
    } finally { srv.close(); }
  } finally {
    try { comoPg(`${BIN}/pg_ctl -D ${dir}/data -m immediate stop >/dev/null`); } catch { /* */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
