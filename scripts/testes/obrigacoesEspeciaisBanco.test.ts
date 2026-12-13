// Obrigações especiais com Postgres DE VERDADE (pula sem os binários): tabelas, robôs do carnê-leão, do LCDPR (notas do Fiscal
// viram sugestão, sem duplicar e sem sobrescrever) e conferidor das SCP.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gravarClientePF, gravarLancamentoPF, gravarScp, listarLancamentosPF, excluirClientePFSemLancamentos, reiniciarPreparoObrigacoesEspeciaisParaTeste, prepararTabelasObrigacoesEspeciais } from '../../src/server/obrigacoesEspeciaisStore';
import { achadosObrigacoesEspeciais, roboCarneLeao, roboLcdpr, roboScp, vinculoScpDaEmpresa } from '../../src/server/obrigacoesEspeciaisRotas';

const BIN = '/usr/lib/postgresql/16/bin';
const temPg = existsSync(`${BIN}/initdb`) && existsSync('/usr/bin/psql') && spawnSync('id', ['postgres']).status === 0;
const lit = (v: unknown): string => v === null || v === undefined ? 'NULL' : Array.isArray(v) ? `ARRAY[${v.map(lit).join(',')}]::text[]` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

test('obrigações especiais no banco: robôs e conferidores', { skip: !temPg && 'sem Postgres local' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pgespeciais-')); chmodSync(dir, 0o777);
  const porta = String(58000 + Math.floor(Math.random() * 1000));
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
    reiniciarPreparoObrigacoesEspeciaisParaTeste();
    await prepararTabelasObrigacoesEspeciais(q);
    await q(`CREATE TABLE contabil_auth_users (id text PRIMARY KEY, tenant_id text, office_owner text)`);
    await q(`CREATE TABLE contabil_auth_company_access (user_id text, cnpj char(14))`);
    await q(`CREATE TABLE contabil_company_workspaces (cnpj char(14) PRIMARY KEY)`);
    await q(`CREATE TABLE murade_documentos_fiscais_origem (cnpj char(14), chave_documento text, competencia char(7), tipo text, documento jsonb, PRIMARY KEY (cnpj, chave_documento))`);
    await q(`INSERT INTO contabil_auth_users VALUES ('esc1','esc1',NULL)`);
    await q(`INSERT INTO contabil_auth_company_access VALUES ('esc1','11222333000181')`);
    await q(`INSERT INTO murade_documentos_fiscais_origem VALUES ('11222333000181','NFE1','2026-03','Entrada', $1::jsonb)`, [JSON.stringify({ numero: '7', valorTotal: 2500.5, dataEmissao: '2026-03-04', statusSefaz: 'Autorizada', cnpjEmitente: '529.982.247-25' })]);
    await q(`INSERT INTO murade_documentos_fiscais_origem VALUES ('11222333000181','NFE2','2026-03','Entrada', $1::jsonb)`, [JSON.stringify({ numero: '8', valorTotal: 99, dataEmissao: '2026-03-05', statusSefaz: 'Cancelada', cnpjEmitente: '52998224725' })]);

    // Carnê-leão: DARF de outubro vencendo (hoje 27/11/2026) e setembro sem recebimento.
    await gravarClientePF(q, 'esc1', { cpf: '11144477735', nome: 'Ana', carneLeaoMensal: true });
    await gravarLancamentoPF(q, 'esc1', '11144477735', 'carne_leao', { id: 'a', data: '2026-10-05', natureza: 'rendimento', tipo: 'aluguel', valorCentavos: 900000, historico: 'aluguel' } as any);
    const r1 = await roboCarneLeao(q, new Date('2026-11-27T15:00:00Z'));
    assert.match(r1, /1 cliente/);
    const av = achadosObrigacoesEspeciais('esc1');
    assert.ok(av.some((a) => a.tipo === 'carne_leao' && /vence em 3 dia/.test(a.texto)));
    assert.equal(achadosObrigacoesEspeciais('outro').length, 0, 'cada escritório só vê os seus');

    // LCDPR: a nota autorizada vira sugestão; a cancelada não; rodar de novo não duplica nem sobrescreve.
    await gravarClientePF(q, 'esc1', { cpf: '52998224725', nome: 'José', produtorRural: true, produtor: { imoveis: [{ codigo: '002' }] } as any });
    await roboLcdpr(q, new Date('2026-11-27T15:00:00Z'));
    let l = await listarLancamentosPF<any>(q, 'esc1', '52998224725', 'lcdpr', 2026);
    assert.equal(l.length, 1); assert.equal(l[0].entradaCentavos, 250050); assert.equal(l[0].situacao, 'sugerido'); assert.equal(l[0].imovel, '002');
    await gravarLancamentoPF(q, 'esc1', '52998224725', 'lcdpr', { ...l[0], conta: '999', situacao: 'confirmado' });
    await roboLcdpr(q, new Date('2026-11-27T15:00:00Z'));
    l = await listarLancamentosPF<any>(q, 'esc1', '52998224725', 'lcdpr', 2026);
    assert.equal(l.length, 1); assert.equal(l[0].situacao, 'confirmado', 'o robô nunca sobrescreve o que a pessoa conferiu');
    assert.equal(await excluirClientePFSemLancamentos(q, 'esc1', '52998224725'), 'tem_lancamentos');

    // SCP: vínculo para a ECD/ECF e conferidor.
    await gravarScp(q, { cnpjScp: '11444777000161', cnpjOstensivo: '11222333000181', nome: 'SCP Obra', percentualOstensivoCentesimos: 5000, participantes: [{ nome: 'A', documento: '11144477735', percentualCentesimos: 5000 }], situacao: 'ativa' });
    assert.deepEqual(await vinculoScpDaEmpresa(q, '11444777000161'), { tipo: 2, cnpjOstensivo: '11222333000181', nomeOstensivo: undefined });
    assert.deepEqual(await vinculoScpDaEmpresa(q, '11222333000181'), { tipo: 1, scps: [{ cnpj: '11444777000161', nome: 'SCP Obra' }] });
    assert.equal(await vinculoScpDaEmpresa(q, '99999999000191'), null);
    await roboScp(q, new Date('2027-06-10T15:00:00Z'));
    const s = achadosObrigacoesEspeciais('cnpj:11222333000181');
    assert.ok(s.some((a) => /escrituração separada/.test(a.texto)));
    assert.ok(s.some((a) => /regime/.test(a.texto)));
    assert.ok(s.some((a) => /ECD da SCP de 2026/.test(a.texto)));
  } finally {
    try { comoPg(`${BIN}/pg_ctl -D ${dir}/data -m immediate stop >/dev/null`); } catch { /* parado */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
