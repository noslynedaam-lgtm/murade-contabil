// Item 57 i2 do plano do Murad Gestão (dono, 20/12/2026): a Murad consulta a legislação guardada (Goiás completo da SEFAZ-GO de 15/12/2026 e as
// leis federais do Simples, PIS/Cofins e Reforma) antes de responder. A busca fica num lugar só, no Murad Gestão; aqui só se pergunta, servidor
// com servidor, com o segredo que já liga os sistemas. Só leitura, sem custo de IA. Se o Gestão estiver fora, a resposta segue como antes.
export interface TrechoDeLei { titulo: string; artigo: string; trecho: string; link: string; aviso: string }
const URL_PADRAO = 'https://murade-supermercado-pdv-api.onrender.com';
type Buscar = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; json: () => Promise<any> }>;

export async function trechosDaLegislacao(pergunta: string, env: Record<string, string | undefined> = process.env, buscar: Buscar = fetch as any): Promise<TrechoDeLei[]> {
  const token = String(env.MURAD_GESTAO_TOKEN || '').trim(); const base = String(env.MURAD_GESTAO_URL || URL_PADRAO).trim().replace(/\/$/, '');
  const q = pergunta.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (token.length < 40 || q.length < 3 || !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(base)) return [];
  try {
    const r = await buscar(`${base}/api/integracao/legislacao?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6_000) });
    if (r.status !== 200) return [];
    const c = await r.json();
    return (Array.isArray(c?.achados) ? c.achados : []).filter((a: any) => typeof a?.trecho === 'string' && typeof a?.titulo === 'string').slice(0, 4)
      .map((a: any) => ({ titulo: a.titulo.slice(0, 200), artigo: String(a.artigo || ''), trecho: a.trecho.slice(0, 1600), link: /^https?:\/\//.test(String(a.link)) ? a.link : '', aviso: String(a.aviso || '') }));
  } catch { return []; }
}
/** O que vai para a Murad junto da resposta. Vazio = nada (não diz que procurou). */
export function textoDaLeiParaAgente(t: TrechoDeLei[]) {
  return t.length ? { textoDaLei: t, comoUsarTextoDaLei: 'Trechos do texto oficial guardado, achados por busca de palavras: use só o que responde à pergunta, cite a lei, o artigo e o link. Se um trecho contrariar a resposta, diga isso e mande conferir na página oficial. Trecho que não tem a ver, ignore. Nunca complete com o que não está escrito.' } : {};
}
