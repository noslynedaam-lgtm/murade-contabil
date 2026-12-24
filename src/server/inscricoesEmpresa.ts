// Inscrição estadual e municipal ao buscar o CNPJ (pedido do dono, 22/12/2026). Igual nos três sistemas (Fiscal, DP e Contábil).
//  - ESTADUAL: a base da Receita (BrasilAPI, ReceitaWS) não traz. A consulta pública gratuita do CNPJ.ws republica o cadastro de contribuintes
//    dos estados: usamos a inscrição ATIVA da UF da empresa. Mais de uma ativa na UF: não escolhe, mostra as opções.
//  - MUNICIPAL: é da prefeitura e NÃO existe consulta pública nacional por CNPJ (o CNC da NFS-e só abre para municípios). O sistema só
//    traz o que já tem prova: o cadastro da mesma empresa no mesmo escritório (outro sistema) ou a NFS-e emitida por ela.
//  - Nunca inventa, nunca marca "ISENTO" sozinho e nunca troca o que a pessoa digitou. Nada de Serpro (consulta paga).
type Buscar = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
export interface InscricaoAchada { ie: string; uf: string; ativa: boolean }
export type SituacaoEstadual = 'achada' | 'varias' | 'nenhuma' | 'sem_resposta';
export interface EstadualDaEmpresa { situacao: SituacaoEstadual; ie: string; opcoes: InscricaoAchada[] }
export interface InscricoesEmpresa { estadual: string; situacaoEstadual: SituacaoEstadual; opcoesEstaduais: string[]; municipal: string; avisoEstadual: string; avisoMunicipal: string }

const so = (v: unknown) => String(v ?? '').trim();

/** Pura: escolhe a inscrição da resposta do CNPJ.ws. Só a ativa da UF do estabelecimento. */
export function lerEstadualCnpjWs(d: any): EstadualDaEmpresa {
  const e = d?.estabelecimento; if (!e) return { situacao: 'sem_resposta', ie: '', opcoes: [] };
  const uf = so(e.estado?.sigla).toUpperCase();
  const lista: InscricaoAchada[] = (Array.isArray(e.inscricoes_estaduais) ? e.inscricoes_estaduais : [])
    .map((i: any) => ({ ie: so(i?.inscricao_estadual).replace(/[^0-9A-Za-z]/g, '').toUpperCase(), uf: so(i?.estado?.sigla).toUpperCase(), ativa: i?.ativo === true })).filter((i: InscricaoAchada) => i.ie.length >= 5);
  const ativas = [...new Map(lista.filter((i) => i.ativa && i.uf === uf).map((i) => [i.ie, i])).values()];
  return ativas.length === 1 ? { situacao: 'achada', ie: ativas[0].ie, opcoes: ativas } : { situacao: ativas.length ? 'varias' : 'nenhuma', ie: '', opcoes: ativas };
}

// O serviço gratuito aceita 3 consultas por minuto: guarda o resultado por 1 dia (só na memória) para não repetir.
const guardadas = new Map<string, { em: number; r: EstadualDaEmpresa }>(); const DIA = 86_400_000;
export async function consultarEstadual(cnpj: string, buscar: Buscar = fetch as any, tempoMs = 7000, agora = Date.now()): Promise<EstadualDaEmpresa> {
  const g = guardadas.get(cnpj); if (g && agora - g.em < DIA) return g.r;
  try {
    const r = await buscar(`https://publica.cnpj.ws/cnpj/${encodeURIComponent(cnpj)}`, { signal: AbortSignal.timeout(tempoMs), headers: { Accept: 'application/json', 'User-Agent': 'Rumvex/1.0 (consulta cadastral)' } });
    if (!r.ok) return { situacao: 'sem_resposta', ie: '', opcoes: [] };
    const lido = lerEstadualCnpjWs(await r.json().catch(() => null));
    if (lido.situacao !== 'sem_resposta') { if (guardadas.size > 5000) guardadas.clear(); guardadas.set(cnpj, { em: agora, r: lido }); }
    return lido;
  } catch { return { situacao: 'sem_resposta', ie: '', opcoes: [] }; }
}
export function esquecerInscricoes(): void { guardadas.clear(); }

const preenchida = (v: unknown) => { const t = so(v); return /\d{3,}/.test(t.replace(/[.\-/\s]/g, '')) ? t : ''; };
/** Pura: junta a consulta pública com o que o escritório já tem e escreve os avisos em português simples. */
export function montarInscricoes(e: EstadualDaEmpresa, conhecidos: Array<{ inscricaoEstadual?: string; inscricaoMunicipal?: string }>, municipalDaNota = ''): InscricoesEmpresa {
  const doEscritorio = conhecidos.map((c) => preenchida(c.inscricaoEstadual)).find(Boolean) || '';
  const municipal = conhecidos.map((c) => preenchida(c.inscricaoMunicipal)).find(Boolean) || preenchida(municipalDaNota);
  const estadual = e.ie || (e.situacao === 'sem_resposta' ? doEscritorio : '');
  const avisoEstadual = estadual ? '' : e.situacao === 'varias' ? `Esta empresa tem mais de uma inscrição estadual ativa (${e.opcoes.map((o) => o.ie).join(', ')}): escolha a certa e digite.`
    : e.situacao === 'nenhuma' ? 'A consulta pública não mostra inscrição estadual ativa. Se a empresa não for contribuinte do ICMS, marque Isento; se for, digite a inscrição.'
    : 'A consulta da inscrição estadual não respondeu agora (o serviço gratuito aceita 3 por minuto). Espere um minuto e busque de novo, ou digite.';
  const avisoMunicipal = municipal ? '' : 'A inscrição municipal é da prefeitura e não vem na consulta do CNPJ: digite, ou use "Cadastrar por foto ou arquivo" com o comprovante. Quando chegar uma nota de serviço emitida pela empresa, o sistema completa sozinho.';
  return { estadual, situacaoEstadual: estadual ? 'achada' : e.situacao, opcoesEstaduais: e.opcoes.map((o) => o.ie), municipal, avisoEstadual, avisoMunicipal };
}

/** Embrulha a consulta do cartão CNPJ para a ficha (foto, arquivo, Murad por voz): traz a estadual junto, sem atrasar quando ela não responde. */
export function comInscricaoEstadual<D extends object, R extends { ok: boolean; dados?: D }>(consultar: (cnpj: string) => Promise<R>, buscar?: Buscar) {
  return async (cnpj: string): Promise<R> => {
    const [r, e] = await Promise.all([consultar(cnpj), consultarEstadual(cnpj, buscar)]);
    return r.ok && r.dados && e.ie ? { ...r, dados: { ...r.dados, inscricao_estadual: e.ie } } : r;
  };
}
