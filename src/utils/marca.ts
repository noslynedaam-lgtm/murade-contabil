// ===== Marca do sistema (dono, 24/12/2026: "Murad" → "Rumvex"). Este arquivo é igual nos três sistemas; só NOME_SISTEMA muda. =====
export const MARCA = 'Rumvex';
export const NOME_SISTEMA = `${MARCA} Contábil`;

/** Mostra com o nome novo um texto gravado antes da troca ("Origem: MURAD FISCAL" → "Origem: RUMVEX FISCAL"). Não mexe em "Murad" sozinho nem em "Murad Contabilidade" e "Murad Gestão". */
export const comMarcaNova = (texto: string): string => texto
  .replace(/\bMurade? (?=Fiscal\b|DP\b|Contábil|Departamento Pessoal\b|Fisco IA\b)/g, `${MARCA} `)
  .replace(/\bMURADE? (?=FISCAL\b|DP\b|CONTÁBIL|Contábil|DEPARTAMENTO PESSOAL\b)/g, `${MARCA.toUpperCase()} `);

/** Resposta de outro sistema ("sistema": "Murade Fiscal"): vale o nome antigo e o novo, em qualquer ordem de publicação. */
export const mesmoSistema = (recebido: unknown, esperado: string): boolean => {
  const semMarca = (v: unknown) => typeof v === 'string' ? v.replace(/^(Murade?|Rumvex) /, '') : null;
  const r = semMarca(recebido);
  return r !== null && r !== recebido && r === semMarca(esperado);
};

// ===== Nome da assistente (dono, 24/12/2026: "Vex", nunca "Rex") =====
// PARA TROCAR O NOME: mude as cinco linhas abaixo (nos três sistemas, na mesma publicação). Telas, falas, ajuda, Escola, instruções da
// IA e a palavra de chamada por voz saem daqui. As chamadas antigas continuam entendidas.
export const NOME_ASSISTENTE = 'Vex';
/** Grafia só para a voz falar o nome certo ("Vécs", com V claro). Nunca aparece na tela. */
export const FALA_ASSISTENTE = 'Vécs';
/** Como o reconhecimento de voz escreve o nome (minúsculas, sem acento). Valem em qualquer ponto da frase. */
export const VARIACOES_ASSISTENTE: string[] = ['vex', 'vexs', 'vecs', 'vecks', 'veks', 'veques', 'vequis', 'vekis'];
/** Transcrições erradas que são também nome de gente, loja ou marca ("Rex", "Becks"): só valem no começo da frase. */
export const VARIACOES_SO_NO_COMECO: string[] = ['rex', 'recs', 'reks', 'becks', 'beks', 'bex'];
/** Palavras comuns ("vez", "vês"): só valem no começo da frase e seguidas de um pedido ("vez, abre a folha"). */
export const VARIACOES_SO_COM_PEDIDO: string[] = ['vez', 'ves'];
/** Nomes que a assistente já teve: quem chamar por eles continua sendo atendido. Só acrescente, nunca tire. */
const CHAMADAS_ANTIGAS = ['murad', 'murade', 'muradi', 'mourad', 'murat'];

/** Texto que chega do Agente IA ("Orientação do Consultor Murade...", "A Escola Murade..."): mostra com os nomes de hoje, qualquer que seja a versão dele. */
export const comNomesAtuais = (texto: string): string => comMarcaNova(texto).replace(/\bConsultor Murade?\b/g, `Consultor ${NOME_ASSISTENTE}`).replace(/\bEscola Murade?\b/g, `Escola ${MARCA}`);

const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const emRegex = (l: string[]) => [...l].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const EM_QUALQUER_PONTO = [...new Set([semAcento(NOME_ASSISTENTE), ...VARIACOES_ASSISTENTE, ...CHAMADAS_ANTIGAS])];
/** Todos os nomes que valem como chamada no começo do pedido: o atual, as variações e os antigos (minúsculas, sem acento). */
export const NOMES_CHAMADA_ASSISTENTE: string[] = [...EM_QUALQUER_PONTO, ...VARIACOES_SO_NO_COMECO];
/** Os mesmos nomes prontos para entrar numa expressão regular: "murade|murad|vex|...". */
export const RE_NOMES_ASSISTENTE = emRegex(NOMES_CHAMADA_ASSISTENTE);
/** Palavras soltas do nome, para as listas que comparam palavra por palavra. */
export const PALAVRAS_DO_NOME: string[] = NOMES_CHAMADA_ASSISTENTE.flatMap((n) => n.split(' '));
/** Vocativos antes de "para"/"continua" ("Vex, para"): aqui "vez" também vale, porque o que vem depois já é o pedido. */
export const VOCATIVOS_DO_NOME: string[] = [...PALAVRAS_DO_NOME, ...VARIACOES_SO_COM_PEDIDO];
/** Expressão regular escrita com a palavra ASSISTENTE no lugar do nome: troca pelos nomes que valem como chamada. */
export const reComAssistente = (re: RegExp): RegExp => new RegExp(re.source.replace(/ASSISTENTE/g, `(?:${RE_NOMES_ASSISTENTE})`), re.flags);

// Jeitos de o reconhecimento de voz escrever "Murad" (Muradi, Mourad, Murat, "mu rad"...), mais os nomes que valem em qualquer ponto.
const QUALQUER_PONTO = `m[ou]u?rr?a(?:d|de|di|dy|t|te|ti|ch|j)|mu rade|mu rad|mo rad|${emRegex(EM_QUALQUER_PONTO)}`;
const CUMPRIMENTO = '(?:(?:ei|oi|ola|o|ow|ok|e ai)[\\s,]+)?';
const PEDIDO = '(?:me|nos|abre|abra|abrir|mostra|mostre|leva|leve|faz|faca|fecha|feche|calcula|calcule|gera|gere|emite|emita|envia|envie|manda|mande|confere|confira|cadastra|cadastre|lanca|lance|procura|procure|busca|busque|consulta|consulte|lista|liste|ajuda|ajude|explica|explique|fala|fale|diz|diga|para|pare|continua|continue|cancela|cancele|quero|preciso|quanto|quantos|quantas|quais|qual|onde|como|quem|tem|bom dia|boa tarde|boa noite)';
const COM_PEDIDO = `(?:${emRegex(VARIACOES_SO_COM_PEDIDO)})(?=\\s*[,:!]|\\s+${PEDIDO}(?![a-z0-9]))`;
const RE_CHAMOU = new RegExp(`(?<![a-z0-9])(?:${QUALQUER_PONTO})(?![a-z0-9])`);
const RE_CHAMADA_NO_COMECO = new RegExp(`^[\\s,.!?]*${CUMPRIMENTO}(?:(?:${QUALQUER_PONTO}|${emRegex(VARIACOES_SO_NO_COMECO)})(?![a-z0-9])|${COM_PEDIDO})[\\s,.!?:;-]*`);
/** A pessoa chamou a assistente pelo nome (atual ou antigo)? */
export const chamouAssistente = (texto: string): boolean => { const t = semAcento(String(texto || '')); return RE_CHAMOU.test(t) || RE_CHAMADA_NO_COMECO.test(t); };
/** Tira o nome do começo do pedido: "Vex, me leva até a folha" → "me leva até a folha". */
export const semNomeDaAssistente = (bruto: string): string => {
  const t = String(bruto || '').normalize('NFC');
  const base = Array.from(t, (c) => { const b = semAcento(c); return b.length === c.length ? b : c; }).join(''); // mesma quantidade de letras do texto original
  return t.slice(RE_CHAMADA_NO_COMECO.exec(base)?.[0].length ?? 0).trim();
};
/** Frases de busca com o nome da assistente: acrescenta a mesma frase com o nome atual (e mantém a antiga). */
export const frasesComAssistente = (frases: string[]): string[] => [...new Set(frases.flatMap((f) => [f, f.replace(/\bmurade?\b/g, semAcento(NOME_ASSISTENTE))]))];
/** Código-fonte de uma tela com o nome no lugar da constante: os conferidores procuram "Perguntas da Vex", e no código está escrito {NOME_ASSISTENTE}. */
export const fonteComNomes = (fonte: string): string => fonte.replace(/\$?\{NOME_ASSISTENTE\}/g, NOME_ASSISTENTE);
