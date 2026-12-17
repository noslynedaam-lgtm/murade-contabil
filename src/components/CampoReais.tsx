import React, { useEffect, useRef, useState } from 'react';
import { centavosParaTextoBR, textoParaCentavos } from '../utils/valorDigitado';

/**
 * Campo de dinheiro que deixa a pessoa DIGITAR: o texto fica como ela escreveu enquanto o campo está em uso e o valor (em centavos) vai
 * para a tela a cada tecla válida. Só formata (1.500,00) ao sair do campo. Nunca use value={reais(x)} com onChange que converte: o texto
 * se reformata no meio da digitação e o número gravado sai errado (pente fino de 17/12/2026).
 */
export const CampoReais: React.FC<{ valor: number | null | undefined; onChange: (centavos: number | null) => void; className?: string; id?: string; rotulo?: string; placeholder?: string; zeroVazio?: boolean; desligado?: boolean }> = ({ valor, onChange, className, id, rotulo, placeholder, zeroVazio, desligado }) => {
  const mostrar = (c: number | null | undefined) => (c === null || c === undefined || (zeroVazio && c === 0) ? '' : centavosParaTextoBR(c));
  const [texto, setTexto] = useState(mostrar(valor));
  const emUso = useRef(false);
  useEffect(() => { if (!emUso.current) setTexto(mostrar(valor)); }, [valor]); // eslint-disable-line react-hooks/exhaustive-deps
  const invalido = texto.trim() !== '' && textoParaCentavos(texto) === null;
  return (
    <input id={id} aria-label={rotulo} placeholder={placeholder} className={className} inputMode="decimal" value={texto} disabled={desligado}
      aria-invalid={invalido || undefined} title={invalido ? 'Valor não entendido. Escreva como 1.500,00.' : undefined}
      onFocus={() => { emUso.current = true; }}
      onChange={(e) => { const t = e.target.value; setTexto(t); if (!t.trim()) onChange(null); else { const c = textoParaCentavos(t); if (c !== null) onChange(c); } }}
      onBlur={() => { emUso.current = false; const c = textoParaCentavos(texto); setTexto(mostrar(texto.trim() ? c ?? valor : null)); }} />
  );
};
