// Murad Gestão → Contábil: financeiro do cliente entra no extrato da conciliação. Banco simulado em memória.
import test from "node:test";
import assert from "node:assert/strict";
import { ARQUIVO_GESTAO, ligarContaGestao, listarContasGestao, receberDoGestao, reiniciarPreparoGestaoParaTeste, tokenGestaoValido, type DepsGestao } from "../../src/server/gestaoFinanceiro";
import { reiniciarPreparoExtratoParaTeste } from "../../src/server/extratoBancarioStore";

const CNPJ = "11222333000181";
function banco() {
  const contas = new Map<string, any>(); const espera = new Map<string, any>(); const extrato = new Map<string, any>();
  const consultar = async (sql: string, p: any[] = []) => {
    if (/^\s*CREATE/.test(sql)) return { rows: [] };
    if (/INSERT INTO contabil_gestao_contas/.test(sql)) { const k = `${p[0]}|${p[1]}`; const c = contas.get(k) || { cnpj: p[0], conta_gestao: p[1], conta_banco: null, recebido_em: new Date() }; c.nome = p[2]; contas.set(k, c); return { rows: [{ conta_banco: c.conta_banco }] }; }
    if (/INSERT INTO contabil_gestao_espera/.test(sql)) { const k = `${p[0]}|${p[1]}|${p[2]}`; if (espera.has(k)) return { rows: [] }; espera.set(k, { cnpj: p[0], conta_gestao: p[1], fitid: p[2], data_iso: p[3], valor_centavos: p[4], memo: p[5] }); return { rows: [{ fitid: p[2] }] }; }
    if (/INSERT INTO contabil_extrato_movimentos/.test(sql)) { const k = `${p[0]}|${p[1]}|${p[2]}`; if (extrato.has(k)) return { rows: [] }; extrato.set(k, { cnpj: p[0], conta_banco: p[1], fitid: p[2], valor: p[4], arquivo: p[6], por: p[7] }); return { rows: [{ fitid: p[2] }] }; }
    if (/SELECT conta_banco FROM contabil_gestao_contas/.test(sql)) { const c = contas.get(`${p[0]}|${p[1]}`); return { rows: c ? [c] : [] }; }
    if (/FROM contabil_extrato_movimentos WHERE cnpj = \$1 AND conta_banco = \$2 AND arquivo IS DISTINCT FROM/.test(sql)) return { rows: [{ n: [...extrato.values()].filter((m) => m.cnpj === p[0] && m.conta_banco === p[1] && m.arquivo !== p[2]).length }] };
    if (/SELECT conta_gestao FROM contabil_gestao_contas WHERE cnpj = \$1 AND conta_banco = \$2/.test(sql)) return { rows: [...contas.values()].filter((c) => c.cnpj === p[0] && c.conta_banco === p[1] && c.conta_gestao !== p[2]) };
    if (/UPDATE contabil_gestao_contas SET conta_banco/.test(sql)) { const c = contas.get(`${p[0]}|${p[1]}`); c.conta_banco = p[2]; c.ligada_por = p[3]; c.ligada_em = new Date(); return { rows: [] }; }
    if (/FROM contabil_gestao_espera WHERE cnpj = \$1 AND conta_gestao = \$2 ORDER/.test(sql)) return { rows: [...espera.values()].filter((e) => e.cnpj === p[0] && e.conta_gestao === p[1]) };
    if (/DELETE FROM contabil_gestao_espera/.test(sql)) { for (const [k, e] of espera) if (e.cnpj === p[0] && e.conta_gestao === p[1]) espera.delete(k); return { rows: [] }; }
    if (/FROM contabil_gestao_contas g/.test(sql)) return { rows: [...contas.values()].filter((c) => c.cnpj === p[0]).map((c) => ({ ...c, esperando: [...espera.values()].filter((e) => e.cnpj === c.cnpj && e.conta_gestao === c.conta_gestao).length })) };
    throw new Error("SQL não esperado: " + sql);
  };
  return { consultar, contas, espera, extrato };
}
function deps(b: ReturnType<typeof banco>, autorizado = true): DepsGestao {
  return { consultar: b.consultar, autorizado: async () => autorizado, analiticas: async () => new Set(["1.1.1.01", "1.1.1.02"]) };
}
const lote = (movs = [{ fitid: "gestao:10", dataISO: "2026-12-18", valorCentavos: 15000, memo: "Recebimento venda 33" }, { fitid: "gestao:11", dataISO: "2026-12-18", valorCentavos: -4000, memo: "Pago fornecedor" }]) =>
  ({ versaoContrato: 1, cnpj: CNPJ, conta: { id: "3", nome: "Caixa da loja" }, movimentos: movs });

test("token próprio do Gestão: curto ou errado não passa", () => {
  const t = "x".repeat(48);
  assert.equal(tokenGestaoValido(`Bearer ${t}`, t), true);
  assert.equal(tokenGestaoValido(`Bearer ${t}y`, t), false);
  assert.equal(tokenGestaoValido("Bearer curto", "curto"), false, "segredo com menos de 40 letras não vale");
  assert.equal(tokenGestaoValido(undefined, t), false);
});

test("sem conta ligada: guarda esperando, sem chutar conta; repetir não duplica", async () => {
  reiniciarPreparoGestaoParaTeste(); reiniciarPreparoExtratoParaTeste();
  const b = banco();
  const r = await receberDoGestao(deps(b), lote());
  assert.equal(r.status, 200); assert.equal(r.corpo.aguardandoConta, true); assert.equal(r.corpo.novos, 2);
  assert.equal(b.extrato.size, 0, "nada entra no extrato sem a contadora escolher a conta");
  const r2 = await receberDoGestao(deps(b), lote());
  assert.equal(r2.corpo.novos, 0); assert.equal(r2.corpo.jaExistiam, 2);
  const [c] = await listarContasGestao(b.consultar, CNPJ);
  assert.equal(c.nome, "Caixa da loja"); assert.equal(c.esperando, 2); assert.equal(c.contaBanco, null);
});

test("ligar a conta leva o que esperava ao extrato; depois os lotes entram direto", async () => {
  reiniciarPreparoGestaoParaTeste(); reiniciarPreparoExtratoParaTeste();
  const b = banco(); const d = deps(b);
  await receberDoGestao(d, lote());
  assert.equal((await ligarContaGestao(d, CNPJ, "3", "9.9.9", "ana")).status, 400, "conta fora do plano recusada");
  const l = await ligarContaGestao(d, CNPJ, "3", "1.1.1.01", "ana");
  assert.equal(l.status, 200); assert.equal(l.corpo.novos, 2); assert.equal(b.espera.size, 0);
  assert.equal(b.extrato.get(`${CNPJ}|1.1.1.01|gestao:10`).valor, 15000);
  assert.equal(b.extrato.get(`${CNPJ}|1.1.1.01|gestao:10`).arquivo, ARQUIVO_GESTAO);
  const r = await receberDoGestao(d, lote([{ fitid: "gestao:12", dataISO: "2026-12-19", valorCentavos: 999, memo: "Pix" }]));
  assert.equal(r.corpo.aguardandoConta, false); assert.equal(r.corpo.contaBanco, "1.1.1.01"); assert.equal(b.extrato.size, 3);
  assert.equal((await ligarContaGestao(d, CNPJ, "3", "1.1.1.02", "ana")).status, 409, "conta já ligada não é trocada");
});

test("conta do plano que já recebe extrato do banco não pode ser ligada (dinheiro contado duas vezes)", async () => {
  reiniciarPreparoGestaoParaTeste(); reiniciarPreparoExtratoParaTeste();
  const b = banco(); const d = deps(b);
  b.extrato.set(`${CNPJ}|1.1.1.02|ofx1`, { cnpj: CNPJ, conta_banco: "1.1.1.02", fitid: "ofx1", valor: 1, arquivo: "extrato.ofx" });
  await receberDoGestao(d, lote());
  const l = await ligarContaGestao(d, CNPJ, "3", "1.1.1.02", "ana");
  assert.equal(l.status, 409); assert.match(l.corpo.motivo, /duas vezes/);
});

test("contrato: versão, CNPJ, conta, identificador gestao: e CNPJ não autorizado", async () => {
  reiniciarPreparoGestaoParaTeste(); reiniciarPreparoExtratoParaTeste();
  const b = banco();
  assert.equal((await receberDoGestao(deps(b), { ...lote(), versaoContrato: 2 })).status, 400);
  assert.equal((await receberDoGestao(deps(b), { ...lote(), cnpj: "123" })).status, 400);
  assert.equal((await receberDoGestao(deps(b), { ...lote(), conta: { id: "3", nome: "" } })).status, 400);
  assert.equal((await receberDoGestao(deps(b), lote([{ fitid: "ofx-1", dataISO: "2026-12-18", valorCentavos: 1, memo: "" }]))).status, 422);
  assert.equal((await receberDoGestao(deps(b), lote([{ fitid: "gestao:1", dataISO: "2026-02-30", valorCentavos: 1, memo: "" }]))).status, 422);
  const r = await receberDoGestao(deps(b, false), lote());
  assert.equal(r.status, 403); assert.equal(b.contas.size, 0, "CNPJ não autorizado não grava nada");
});
