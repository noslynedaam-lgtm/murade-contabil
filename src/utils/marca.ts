// Marca dos sistemas (24/12/2026, dono): os sistemas passaram de "Murad" para "Rumvex". A assistente continua se chamando Murad.
// Textos novos usam estas constantes; o que já foi gravado com o nome antigo é mostrado com o nome novo por `comMarcaNova`.
export const MARCA = 'Rumvex';
export const NOME_SISTEMA = `${MARCA} Contábil`;

/** Mostra com o nome novo um texto gravado antes da troca ("Origem: MURAD FISCAL" → "Origem: RUMVEX FISCAL"). Não mexe em "Murad" sozinho (a assistente). */
export const comMarcaNova = (texto: string): string => texto
  .replace(/\bMurade? (?=Fiscal\b|DP\b|Contábil|Departamento Pessoal\b|Fisco IA\b)/g, `${MARCA} `)
  .replace(/\bMURADE? (?=FISCAL\b|DP\b|CONTÁBIL|Contábil|DEPARTAMENTO PESSOAL\b)/g, `${MARCA.toUpperCase()} `);

/** Resposta de outro sistema ("sistema": "Murade Fiscal"): vale o nome antigo e o novo, em qualquer ordem de publicação. */
export const mesmoSistema = (recebido: unknown, esperado: string): boolean => {
  const semMarca = (v: unknown) => typeof v === 'string' ? v.replace(/^(Murade?|Rumvex) /, '') : null;
  const r = semMarca(recebido);
  return r !== null && r !== recebido && r === semMarca(esperado);
};
