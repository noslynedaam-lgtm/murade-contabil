// Fila de gravação das preferências da empresa (ECD, ECF, ajustes, fluxo previsto). Antes, se o servidor não respondesse, a gravação se
// perdia calada e, ao abrir de novo, o valor antigo do servidor passava por cima do que a pessoa digitou (pente fino, rodada 4 — 16/12/2026).
// Aqui o último valor de cada chave fica na fila e é enviado de novo até o servidor confirmar; recusa definitiva aparece com o motivo.
export type ResultadoEnvio = { situacao: 'gravado' } | { situacao: 'tentar' } | { situacao: 'recusado'; motivo: string };
export interface ItemFila { cnpj: string; chave: string; valor: unknown }

/** 400, 403, 404 e 413 são recusa do servidor (repetir não adianta); o resto (sem rede, login expirado, servidor fora) tenta de novo. */
export function lerResultado(status: number, corpo: any): ResultadoEnvio {
  if (status >= 200 && status < 300 && corpo?.sucesso === true) return { situacao: 'gravado' };
  if ([400, 403, 404, 413].includes(status)) return { situacao: 'recusado', motivo: String(corpo?.motivo || 'O servidor não aceitou a gravação.') };
  return { situacao: 'tentar' };
}

export function criarFila(enviar: (i: ItemFila) => Promise<ResultadoEnvio>, aoMudar: (estado: { pendentes: number; recusa?: string }) => void) {
  const fila = new Map<string, ItemFila>(); const enviando = new Set<string>();
  const id = (cnpj: string, chave: string) => `${cnpj}|${chave}`;
  const tentar = async (k: string): Promise<void> => {
    if (enviando.has(k)) return;
    enviando.add(k);
    try {
      for (let item = fila.get(k); item; item = fila.get(k)) {
        const r = await enviar(item).catch((): ResultadoEnvio => ({ situacao: 'tentar' }));
        if (r.situacao === 'tentar') { aoMudar({ pendentes: fila.size }); return; }
        if (fila.get(k) === item) fila.delete(k); // mudou durante o envio: manda também o valor novo
        aoMudar({ pendentes: fila.size, ...(r.situacao === 'recusado' ? { recusa: r.motivo } : {}) });
      }
    } finally { enviando.delete(k); }
  };
  return {
    gravar: (cnpj: string, chave: string, valor: unknown): Promise<void> => { const k = id(cnpj, chave); fila.set(k, { cnpj, chave, valor }); return tentar(k); },
    pendente: (cnpj: string, chave: string): ItemFila | undefined => fila.get(id(cnpj, chave)),
    tentarTudo: (): Promise<void> => Promise.all([...fila.keys()].map(tentar)).then(() => undefined),
    tamanho: (): number => fila.size,
  };
}
