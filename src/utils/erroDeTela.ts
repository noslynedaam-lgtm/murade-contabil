/**
 * Erro de tela vira uma linha no registro do servidor, para o robô de plantão achar a causa e consertar.
 * Não mostra nada para a pessoa, não manda o que ela digitou, o login nem a empresa.
 * O mesmo erro sai uma vez só por carregamento, e no máximo 5.
 */
const IGNORAR = /^Script error\.?$|ResizeObserver loop|dynamically imported module|Importing a module script failed|Failed to fetch|NetworkError|Load failed|AbortError|signal is aborted|chrome-extension:|moz-extension:|safari-web-extension:/i;
export const erroQueInteressa = (mensagem: string, pilha = '') => !!mensagem.trim() && !IGNORAR.test(mensagem) && !/(chrome|moz|safari-web)-extension:/i.test(pilha);

export function vigiarErrosDeTela(alvo: Window = window, mandar: (corpo: string) => void = (corpo) => {
  void fetch('/api/erro-de-tela', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo, keepalive: true }).catch(() => undefined);
}) {
  const vistos = new Set<string>();
  const avisar = (erro: unknown, texto?: string) => {
    const e = erro as { message?: unknown; stack?: unknown } | null | undefined;
    const mensagem = String(e?.message ?? texto ?? erro ?? '').slice(0, 300);
    const pilha = String(e?.stack ?? '').slice(0, 1200);
    if (!erroQueInteressa(mensagem, pilha) || vistos.has(mensagem) || vistos.size >= 5) return;
    vistos.add(mensagem);
    try { mandar(JSON.stringify({ mensagem, pilha, tela: `${alvo.location.pathname}${alvo.location.hash}`.split('?')[0].slice(0, 160) })); } catch { /* nunca atrapalha a pessoa */ }
  };
  alvo.addEventListener('error', (ev) => avisar((ev as ErrorEvent).error, (ev as ErrorEvent).message));
  alvo.addEventListener('unhandledrejection', (ev) => avisar((ev as PromiseRejectionEvent).reason));
}
