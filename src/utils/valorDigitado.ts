// Valor em reais digitado pela pessoa -> centavos (inteiro), e de volta. Uma só regra para os campos de dinheiro das telas.
/** "1500", "1.500", "1.500,5", "1500,50" e "1500.50" valem. Vazio, letras, sinal ou mais de 2 casas: null (a tela não grava). */
export function textoParaCentavos(texto: string): number | null {
  let s = String(texto ?? '').replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) { if (!/^(\d+|\d{1,3}(\.\d{3})+)?,\d{0,2}$/.test(s) || s === ',') return null; s = s.replace(/\./g, '').replace(',', '.'); }
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  else if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const c = Number(i || '0') * 100 + Number(f.padEnd(2, '0'));
  return Number.isSafeInteger(c) ? c : null;
}
export const centavosParaTextoBR = (c: number): string => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
