// Trabalho de tela que antes ficava SÓ no navegador (ECD, ECF, ajustes de provisão, fluxo previsto) passa a ficar no servidor, igual
// para todos do escritório (pedido do dono, 04/12/2026: "o que a contadora faz aqui, a Nilva tem que ter o mesmo lá"). O navegador
// continua com uma cópia (abre na hora e funciona sem internet); o servidor manda. O que já estava só num navegador sobe uma vez.
import { useEffect, useRef } from 'react';
import { criarFila, lerResultado } from './filaPreferencias';

export function chaveServidorDe(cnpj: string, chaveLocal: string): string {
  const dig = String(cnpj || '').replace(/\W/g, '');
  return (dig ? chaveLocal.split(dig).join('') : chaveLocal).replace(/[^a-z0-9._-]+/gi, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '').slice(0, 120);
}

async function ler(cnpj: string, chave: string): Promise<{ ok: boolean; valor?: unknown; tem: boolean; semResposta?: boolean }> {
  try {
    const r = await fetch(`/api/empresa/preferencias?cnpj=${encodeURIComponent(cnpj)}&prefixo=${encodeURIComponent(chave)}`, { credentials: 'include', cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso !== true) return { ok: false, tem: false, semResposta: r.status >= 500 };
    const tem = Object.prototype.hasOwnProperty.call(d.valores || {}, chave);
    return { ok: true, tem, valor: tem ? d.valores[chave] : undefined };
  } catch { return { ok: false, tem: false, semResposta: true }; }
}
/** Faixa pequena na tela: avisa quando algo ainda não chegou ao servidor (e some quando chega). */
let faixa: HTMLDivElement | null = null; let faixaGrave = false; let relogio: number | null = null;
function mostrarFaixa(texto: string, grave: boolean): void {
  if (typeof document === 'undefined') return;
  if (faixaGrave && !grave) return; // o aviso vermelho só sai quando a pessoa clica em Entendi
  if (!texto) { faixa?.remove(); faixa = null; return; }
  faixaGrave = grave;
  if (!faixa) { faixa = document.createElement('div'); faixa.id = 'aviso-gravacao-pendente'; document.body.appendChild(faixa); }
  faixa.setAttribute('role', grave ? 'alert' : 'status');
  faixa.className = `fixed left-2 right-2 top-2 z-[390] mx-auto max-w-xl rounded-lg border p-3 text-sm shadow-xl ${grave ? 'border-red-300 bg-red-50 text-red-900' : 'border-amber-300 bg-amber-50 text-amber-950'}`;
  faixa.textContent = texto;
  if (grave) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Entendi'; b.className = 'ml-2 rounded border border-red-300 bg-white px-2 py-1 font-bold'; b.onclick = () => { faixaGrave = false; mostrarFaixa('', false); }; faixa.appendChild(b); }
}
const avisarSaida = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
const tentarDeNovo = () => { void fila.tentarTudo(); };
const fila = criarFila(
  async ({ cnpj, chave, valor }) => {
    const r = await fetch('/api/empresa/preferencias', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cnpj, chave, valor }) });
    return lerResultado(r.status, await r.json().catch(() => ({})));
  },
  ({ pendentes, recusa }) => {
    if (pendentes && relogio === null) { relogio = window.setInterval(tentarDeNovo, 15_000); window.addEventListener('online', tentarDeNovo); window.addEventListener('beforeunload', avisarSaida); }
    if (!pendentes && relogio !== null) { window.clearInterval(relogio); relogio = null; window.removeEventListener('online', tentarDeNovo); window.removeEventListener('beforeunload', avisarSaida); }
    if (recusa) mostrarFaixa(`Não foi gravado no servidor: ${recusa}`, true);
    else mostrarFaixa(pendentes ? 'O que você digitou ainda não foi gravado no servidor. Vou tentar de novo sozinho; não feche esta página.' : '', false);
  },
);
const gravar = (cnpj: string, chave: string, valor: unknown): void => { void fila.gravar(cnpj, chave, valor); };
/** Cópia antiga deste navegador que sobe uma vez ao abrir: sem aviso na tela (quem só consulta não digitou nada). */
const subirUmaVez = (cnpj: string, chave: string, valor: unknown): void => {
  void fetch('/api/empresa/preferencias', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cnpj, chave, valor }) }).catch(() => undefined);
};

/**
 * Liga um estado da tela ao servidor: ao abrir aplica o que está salvo para o escritório (aplicar), e cada mudança de `valor`
 * é gravada (1 s depois de parar de digitar). `chaveLocal` é a chave antiga do navegador (de onde vem a cópia a subir uma vez).
 */
export function useCompartilhadoNoServidor<T>(cnpj: string, chaveLocal: string, valor: T, aplicar: (v: T) => void): void {
  const base = useRef<string | null>(null); // o que o servidor tem (JSON); null = ainda não leu
  const aplicarRef = useRef(aplicar); aplicarRef.current = aplicar;
  const pendente = useRef<{ cnpj: string; chave: string; valor: unknown } | null>(null);
  const chave = chaveServidorDe(cnpj, chaveLocal);
  useEffect(() => {
    base.current = null;
    if (!cnpj || !chave) return;
    let vivo = true;
    void ler(cnpj, chave).then((r) => {
      if (!vivo) return;
      if (r.semResposta) mostrarFaixa('Não consegui ler no servidor o que já estava gravado nesta tela. O que você digitar agora fica só neste aparelho: recarregue a página antes de continuar.', true);
      if (!r.ok) return;
      // Ainda há valor desta tela esperando chegar ao servidor: ele vale mais que o antigo que o servidor devolveu.
      const espera = fila.pendente(cnpj, chave);
      if (espera) { base.current = JSON.stringify(espera.valor); aplicarRef.current(espera.valor as T); return; }
      if (r.tem) { base.current = JSON.stringify(r.valor); aplicarRef.current(r.valor as T); return; }
      // Nada no servidor: sobe o que este navegador já tinha (uma vez), para todos verem.
      let local: unknown;
      try { const s = localStorage.getItem(chaveLocal); local = s === null ? undefined : JSON.parse(s); } catch { local = undefined; }
      if (local !== undefined && local !== null) subirUmaVez(cnpj, chave, local);
      base.current = JSON.stringify(local ?? null);
    });
    return () => { vivo = false; };
  }, [cnpj, chave, chaveLocal]);
  useEffect(() => {
    if (!cnpj || !chave || base.current === null) return;
    const atual = JSON.stringify(valor ?? null);
    if (atual === base.current) return;
    pendente.current = { cnpj, chave, valor: valor ?? null };
    const t = window.setTimeout(() => { pendente.current = null; base.current = atual; gravar(cnpj, chave, valor ?? null); }, 1000);
    return () => window.clearTimeout(t);
  }, [cnpj, chave, valor]);
  // Fechou a tela ou trocou de empresa/ano antes de 1 s: grava na hora o que ficou pendente.
  useEffect(() => () => { const p = pendente.current; pendente.current = null; if (p) gravar(p.cnpj, p.chave, p.valor); }, [cnpj, chave]);
}
