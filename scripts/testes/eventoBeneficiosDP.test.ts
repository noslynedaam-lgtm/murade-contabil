import test from "node:test";
import assert from "node:assert/strict";
import { origemDaReferencia, IDS_ORIGEM } from "../../src/utils/origensContabeis";
import { normalizarEventoDPContrato } from "../../src/server/dadosDpEventosStore";
import { ErroValidacaoResumoDP } from "../../src/server/dadosDpStore";
import { gerarRascunhosEventosDP } from "../../src/server/prepararRascunhosContabeis";

// Pedido de benefícios marcado como COMPRADO no DP: só os totais do mês (VT 231,60 e VR 420,00), sem funcionário.
const cnpj = "11497078000180";
const agora = "2026-12-20T12:00:00.000Z";
const referencia = "a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4";
const processamentoId = "2b9c6f3a-50f1-4e52-8e3b-6a6a6a6a6a6a";
const env = (r: Record<string, unknown> = { valeTransporte: 231.6, valeAlimentacao: 420 }) => ({ versaoContrato: 1, cnpj, tipo: "beneficios", referencia, competencia: "2027-01", processamentoId, calculadoEm: agora, resumo: r });
const contas = ["5.3.1", "5.3.2", "2.1.9"].map((codigo) => ({ codigo, descricao: codigo, tipo: "analitica", nivel: 5, natureza: "D" }));
const mapa = (origem: string, d: string, c: string) => ({ origem, contaDebitoCodigo: d, contaCreditoCodigo: c, revisadoEm: agora });

test("contrato aceita o evento de benefícios só com os dois totais", () => {
  const ok = normalizarEventoDPContrato(cnpj, env());
  assert.equal(ok.tipo, "beneficios"); assert.equal(ok.resumo.valeTransporte, 231.6); assert.equal(ok.resumo.valeAlimentacao, 420);
  assert.throws(() => normalizarEventoDPContrato(cnpj, env({ valeTransporte: 231.6 })), ErroValidacaoResumoDP);
  assert.throws(() => normalizarEventoDPContrato(cnpj, env({ valeTransporte: 231.6, valeAlimentacao: 420, bruto: 1 })), ErroValidacaoResumoDP);
});

test("rascunhos: VT e VR nas contas mapeadas; sem conta mapeada nada é inventado", () => {
  assert.ok(IDS_ORIGEM.has("dp_beneficio_vt") && IDS_ORIGEM.has("dp_beneficio_va"));
  const ev = { ...normalizarEventoDPContrato(cnpj, env()), atualizadoEm: agora } as any;
  const r = gerarRascunhosEventosDP(cnpj, [ev], contas, [mapa("dp_beneficio_vt", "5.3.1", "2.1.9"), mapa("dp_beneficio_va", "5.3.2", "2.1.9")], agora);
  assert.equal(r.length, 2);
  const vt = r.find((x) => x.origem === "DP — Vale-transporte comprado")!;
  assert.equal(vt.valor, 231.6); assert.equal(vt.contaDebitoCodigo, "5.3.1"); assert.equal(origemDaReferencia(vt.referenciaOrigem)?.id, "dp_beneficio_vt");
  assert.equal(r.find((x) => x.origem === "DP — Vale-refeição/alimentação comprado")!.valor, 420);
  assert.equal(gerarRascunhosEventosDP(cnpj, [ev], contas, [], agora).length, 0);
});
