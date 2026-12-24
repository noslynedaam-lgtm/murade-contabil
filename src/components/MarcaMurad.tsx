// Marca RUMVEX (igual nos três sistemas; troca de nome em 24/12/2026): símbolo "R" da arte do dono, com uma faixinha na cor do
// módulo; ao lado, "Rumvex" e o nome do módulo. O nome do arquivo e dos componentes continua o antigo (é interno).
// A mesma arte gera o favicon e os ícones do app instalável (public/*.png).
import React from 'react';

export type ModuloMurad = 'dp' | 'fiscal' | 'contabil';
const COR_MODULO: Record<ModuloMurad, string> = { dp: '#10B981', fiscal: '#38BDF8', contabil: '#A78BFA' };
const NOME_MODULO: Record<ModuloMurad, string> = { dp: 'Departamento Pessoal', fiscal: 'Fiscal', contabil: 'Contábil' };
const SIGLA_MODULO: Record<ModuloMurad, string> = { dp: 'DP', fiscal: 'Fiscal', contabil: 'Contábil' };

/** Dourado usado em detalhes de telas antigas (a marca não usa mais). */
export const ESTILO_OURO: React.CSSProperties = {
  backgroundImage: 'linear-gradient(180deg, #E6C65C 0%, #C9A227 100%)',
  WebkitBackgroundClip: 'text', backgroundClip: 'text', color: '#C9A227', WebkitTextFillColor: 'transparent',
};

export const LogoMurad: React.FC<{ modulo: ModuloMurad; tamanho?: number; className?: string; titulo?: string }> = ({ modulo, tamanho = 28, className = '', titulo }) => (
  <span className={`relative inline-block shrink-0 ${className}`} style={{ width: tamanho, height: tamanho }}>
    <img src="/simbolo-rumvex.png" width={tamanho} height={tamanho} alt={titulo || `Rumvex ${NOME_MODULO[modulo]}`} draggable={false} className="block h-full w-full" />
    <span aria-hidden="true" className="absolute left-1/2 -translate-x-1/2 rounded-full" style={{ bottom: '4%', width: '32%', height: '5%', background: COR_MODULO[modulo] }} />
  </span>
);

/** Símbolo + "Rumvex" + módulo. `fundo="escuro"` (azul-marinho) ou `"claro"` (fundo branco/cinza). */
export const MarcaMurad: React.FC<{ modulo: ModuloMurad; tamanho?: number; fundo?: 'escuro' | 'claro'; nomeCompleto?: boolean; className?: string }> = ({ modulo, tamanho = 28, fundo = 'escuro', nomeCompleto = false, className = '' }) => (
  <span className={`inline-flex items-center gap-2 select-none ${className}`}>
    <LogoMurad modulo={modulo} tamanho={tamanho} />
    <span className="flex items-baseline gap-1.5 leading-none whitespace-nowrap">
      <span className="font-bold tracking-tight" style={{ color: fundo === 'escuro' ? '#FFFFFF' : '#0B1E3F', fontSize: Math.round(tamanho * 0.62) }}>Rumvex</span>
      <span className={`font-semibold ${fundo === 'escuro' ? 'text-[#38BDF8]' : 'text-slate-600'}`} style={{ fontSize: Math.round(tamanho * 0.46) }}>
        {nomeCompleto ? NOME_MODULO[modulo] : SIGLA_MODULO[modulo]}
      </span>
    </span>
  </span>
);
