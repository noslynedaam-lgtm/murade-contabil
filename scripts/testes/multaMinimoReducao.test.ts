import test from 'node:test';
import assert from 'node:assert/strict';
import { estimarMultaDeclaracao } from '../../src/utils/multaAtrasoDeclaracao';

// A redução à metade (entrega antes de procedimento de ofício) é "observado o disposto no § 2º/§ 3º" = nunca abaixo do mínimo.
// PGDAS-D: LC 123/2006, art. 38-A, §§ 2º e 3º. DCTFWeb: Lei 8.212/1991, art. 32-A, §§ 2º e 3º (Planalto, conferido em 13/12/2026).
test('PGDAS-D: R$ 4.500 de tributos, 1 mês → 2% = R$ 90, metade R$ 45 < mínimo → R$ 50', () => {
  const r = estimarMultaDeclaracao({ tipo: 'pgdasd', prazo: '2026-11-20', entrega: '2026-11-30', baseCentavos: 450_000 });
  if (!r.calculada || r.emDia) return assert.fail();
  assert.equal(r.multaCentavos, 9_000); assert.equal(r.multaEntregandoAgoraCentavos, 5_000); assert.equal(r.minimoNaReducao, true);
});
test('DCTFWeb: R$ 30.000, 1 mês → R$ 600, metade R$ 300 < mínimo R$ 500 → R$ 500; acima do mínimo fica a metade', () => {
  const r = estimarMultaDeclaracao({ tipo: 'dctfweb', prazo: '2026-11-20', entrega: '2026-11-30', baseCentavos: 3_000_000, porte: 'demais' });
  if (!r.calculada || r.emDia) return assert.fail();
  assert.equal((r as any).multaEntregandoAgoraCentavos, 50_000);
  const b = estimarMultaDeclaracao({ tipo: 'dctfweb', prazo: '2026-11-20', entrega: '2026-11-30', baseCentavos: 10_000_000, porte: 'demais' });
  if (!b.calculada || b.emDia) return assert.fail();
  assert.equal((b as any).multaEntregandoAgoraCentavos, 100_000); assert.equal((b as any).minimoNaReducao, false);
});
