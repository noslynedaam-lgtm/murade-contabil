// Tela do cadastro: traz a inscrição estadual (consulta pública) e a municipal (se o escritório já tiver). Igual nos três sistemas.
export interface InscricoesDaTela { estadual: string; municipal: string; avisoEstadual: string; avisoMunicipal: string }
export async function buscarInscricoes(cnpj: string): Promise<InscricoesDaTela | null> {
  try {
    const r = await fetch(`/api/empresas/inscricoes?cnpj=${encodeURIComponent(cnpj)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => null);
    return r.ok && j?.sucesso ? { estadual: String(j.estadual || ''), municipal: String(j.municipal || ''), avisoEstadual: String(j.avisoEstadual || ''), avisoMunicipal: String(j.avisoMunicipal || '') } : null;
  } catch { return null; }
}
/** Só completa o vazio: o que a pessoa digitou (inclusive ISENTO) fica. */
export const soSeVazio = (novo: string) => (atual: string) => (String(atual || '').trim() ? atual : novo || atual);
/** O que dizer depois da busca, olhando o que já estava digitado. */
export function recadoInscricoes(i: InscricoesDaTela | null, ieAtual: string, imAtual: string): string {
  if (!i) return ieAtual.trim() && imAtual.trim() ? '' : 'Não consegui buscar as inscrições agora: confira a estadual e a municipal.';
  return [i.estadual && !ieAtual.trim() ? `Inscrição estadual: ${i.estadual}.` : '', !ieAtual.trim() ? i.avisoEstadual : '', i.municipal && !imAtual.trim() ? `Inscrição municipal: ${i.municipal}.` : '', !imAtual.trim() ? i.avisoMunicipal : ''].filter(Boolean).join(' ');
}
