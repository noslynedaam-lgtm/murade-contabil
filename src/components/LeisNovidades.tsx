// LEIS E NOVIDADES (tela, faixa do Início e número no sino). IGUAL no Fiscal, no DP e no Contábil: mudou aqui, mude nos outros dois.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, ExternalLink, RefreshCw } from 'lucide-react';

type Nivel = 'urgente' | 'importante' | 'comum';
interface Aviso {
  chave: string; nivel: Nivel; titulo: string; resumo: string | null; desdeQuando: string | null; oQueFazer: string[]; link: string; fonte: string; data: string; semData?: boolean; assunto: string;
  situacaoNoSistema: null | 'ajustado' | 'conferindo' | 'nao_conferido'; confirmado?: { por: string; em: string }; lido: boolean; quemLeu: { login: string; em: string }[];
}
interface Estado { ultimoOk: string | null; leituraAgente: string | null; canaisComFalha: string[]; motivo: string | null }
export interface UrgenteLei { chave: string; titulo: string; data: string }

const EVENTO_LEIS = 'rumvex-leis-mudaram';
/** Endereço que o aviso do celular abre. */
export const HASH_LEIS = /(?:^|[#&])leis-novidades(?:&|$)/;
const br = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

async function chamar(url: string, corpo?: unknown): Promise<any> {
  const r = await fetch(url, { credentials: 'include', cache: 'no-store', ...(corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {}) });
  const d = await r.json().catch(() => null); if (!r.ok || d?.sucesso !== true) throw new Error(d?.motivo || 'Não foi possível concluir. Tente de novo.'); return d;
}
const avisarMudou = (urgentes: UrgenteLei[]) => { try { window.dispatchEvent(new CustomEvent(EVENTO_LEIS, { detail: urgentes })); } catch { /* sem window */ } };

/** Urgentes que a pessoa ainda não leu: ao abrir, de 10 em 10 minutos e quando ela volta para a aba. */
export function useLeisUrgentes(): UrgenteLei[] {
  const [urgentes, setUrgentes] = useState<UrgenteLei[]>([]);
  useEffect(() => {
    let vivo = true; const ler = () => { chamar('/api/leis-novidades/resumo').then((d) => { if (vivo && Array.isArray(d.urgentes)) setUrgentes(d.urgentes); }).catch(() => undefined); };
    ler(); const t = window.setInterval(ler, 10 * 60_000); const voltar = () => { if (document.visibilityState === 'visible') ler(); }; const mudou = (e: Event) => { const l = (e as CustomEvent).detail; if (Array.isArray(l)) setUrgentes(l); };
    document.addEventListener('visibilitychange', voltar); window.addEventListener(EVENTO_LEIS, mudou);
    return () => { vivo = false; window.clearInterval(t); document.removeEventListener('visibilitychange', voltar); window.removeEventListener(EVENTO_LEIS, mudou); };
  }, []);
  return urgentes;
}

/** Faixa do Início: uma linha, "Ler" e "Já li". Some para quem marcou como lido. */
export const FaixaLeis: React.FC<{ onAbrir: () => void }> = ({ onAbrir }) => {
  const urgentes = useLeisUrgentes(); const [ocupado, setOcupado] = useState(false); const [erro, setErro] = useState(''); const u = urgentes[0]; if (!u) return null;
  const jaLi = async () => { setOcupado(true); setErro(''); try { avisarMudou((await chamar('/api/leis-novidades/lido', { chave: u.chave })).urgentes); } catch (e: any) { setErro(e.message); } finally { setOcupado(false); } };
  return (
    <section aria-label="Mudança urgente na lei" data-campo="faixa-leis" className="rounded-lg border border-amber-400 bg-amber-50 px-3 text-sm text-amber-950">
      <div className="flex min-h-11 items-center gap-2">
        <span className="shrink-0 font-bold">Lei{urgentes.length > 1 ? ` (${urgentes.length})` : ''}:</span>
        <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-tight sm:line-clamp-1 sm:text-sm" title={u.titulo}>{u.titulo}</span>
        <button type="button" onClick={onAbrir} className="min-h-10 shrink-0 cursor-pointer rounded-md bg-[#102a4e] px-3 font-semibold text-white hover:bg-[#1b3f70]">Ler</button>
        <button type="button" onClick={() => void jaLi()} disabled={ocupado} className="min-h-10 shrink-0 cursor-pointer px-1 font-semibold underline disabled:opacity-60">Já li</button>
      </div>
      {erro && <p role="alert" className="pb-2 text-xs">{erro}</p>}
    </section>
  );
};

export const NumeroLeis: React.FC<{ total: number }> = ({ total }) => (total > 0 ? <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">{total > 9 ? '9+' : total}</span> : null);
/** Sino do topo, para o sistema que não tinha um. */
export const SinoLeis: React.FC<{ onAbrir: () => void; className?: string }> = ({ onAbrir, className }) => {
  const n = useLeisUrgentes().length; const nome = n ? `Leis e novidades: ${n} urgente${n > 1 ? 's' : ''} para ler` : 'Leis e novidades';
  return <button type="button" id="btn-sino-leis" onClick={onAbrir} title={nome} aria-label={nome} className={`relative flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-white/10 text-white hover:bg-white/20 ${className ?? ''}`}><Bell className="h-3.5 w-3.5" /><NumeroLeis total={n} /></button>;
};

const NOME: Record<Nivel, string> = { urgente: 'Urgente', importante: 'Importante', comum: 'Comum' };
const COR: Record<Nivel, string> = { urgente: 'bg-red-700 text-white', importante: 'bg-amber-200 text-amber-950', comum: 'bg-slate-200 text-slate-800' };
const PERIODOS = [{ d: 7, t: '7 dias' }, { d: 30, t: '30 dias' }, { d: 90, t: '3 meses' }, { d: 366, t: '1 ano' }];
const NIVEIS: { v: '' | Nivel; t: string }[] = [{ v: '', t: 'Nível: todos' }, { v: 'urgente', t: 'Só urgentes' }, { v: 'importante', t: 'Só importantes' }, { v: 'comum', t: 'Só comuns' }];

export const LeisNovidadesView: React.FC<{ onVoltar?: () => void }> = ({ onVoltar }) => {
  const [dias, setDias] = useState(30); const [nivel, setNivel] = useState<'' | Nivel>(''); const [assunto, setAssunto] = useState(''); const [soNaoLidos, setSoNaoLidos] = useState(false);
  const [itens, setItens] = useState<Aviso[]>([]); const [estado, setEstado] = useState<Estado | null>(null); const [fase, setFase] = useState<'carregando' | 'ok' | 'erro'>('carregando'); const [erro, setErro] = useState(''); const [ocupado, setOcupado] = useState(''); const [falhaLido, setFalhaLido] = useState<{ chave: string; motivo: string } | null>(null);
  const carregar = useCallback(async () => { setFase('carregando'); try { const d = await chamar(`/api/leis-novidades?dias=${dias}`); setItens(d.itens); setEstado(d.estado); setFase('ok'); } catch (e: any) { setErro(e.message); setFase('erro'); } }, [dias]);
  useEffect(() => { void carregar(); }, [carregar]);
  const assuntos = useMemo(() => [...new Set(itens.map((x) => x.assunto).filter(Boolean))].sort(), [itens]);
  const lista = itens.filter((x) => (!nivel || x.nivel === nivel) && (!assunto || x.assunto === assunto) && (!soNaoLidos || !x.lido)); const filtrou = Boolean(nivel || assunto || soNaoLidos);
  const jaLi = async (a: Aviso) => {
    setOcupado(a.chave); setFalhaLido(null);
    try { const d = await chamar('/api/leis-novidades/lido', { chave: a.chave }); avisarMudou(d.urgentes); setItens((l) => l.map((x) => (x.chave === a.chave ? { ...x, lido: true, quemLeu: [...x.quemLeu, { login: 'você', em: new Date().toISOString() }] } : x))); }
    catch (e: any) { setFalhaLido({ chave: a.chave, motivo: e.message }); } finally { setOcupado(''); }
  };
  const campo = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 sm:w-auto sm:text-sm';

  return (
    <div data-campo="leis-novidades" className="mx-auto w-full max-w-3xl space-y-4 p-3 text-slate-900 sm:p-4">
      <header>
        {onVoltar && <button type="button" onClick={onVoltar} className="min-h-10 cursor-pointer text-sm font-semibold text-blue-800 underline">Voltar</button>}
        <h1 className="text-xl font-bold">Leis e novidades</h1>
        <p className="mt-1 text-sm text-slate-700">O que mudou nos sites do governo. O link é sempre da página oficial; o resumo é nosso.</p>
      </header>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <select aria-label="Período" value={dias} onChange={(e) => setDias(Number(e.target.value))} className={campo}>{PERIODOS.map((p) => <option key={p.d} value={p.d}>{p.t}</option>)}</select>
        <select aria-label="Nível" value={nivel} onChange={(e) => setNivel(e.target.value as '' | Nivel)} className={campo}>{NIVEIS.map((n) => <option key={n.v} value={n.v}>{n.t}</option>)}</select>
        <select aria-label="Assunto" value={assunto} onChange={(e) => setAssunto(e.target.value)} className={campo}><option value="">Assunto: todos</option>{assuntos.map((a) => <option key={a} value={a}>{a}</option>)}</select>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={soNaoLidos} onChange={(e) => setSoNaoLidos(e.target.checked)} className="h-5 w-5" /> Só o que não li</label>
      </div>

      {estado?.motivo && <p role="status" className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">{estado.motivo} A lista abaixo pode estar desatualizada.</p>}
      {fase === 'carregando' && <p role="status" className="text-sm text-slate-700">Carregando os avisos…</p>}
      {fase === 'erro' && <div role="alert" className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950"><p>{erro}</p><button type="button" onClick={() => void carregar()} className="mt-1 inline-flex min-h-10 cursor-pointer items-center gap-2 font-semibold underline"><RefreshCw className="h-4 w-4" /> Tentar de novo</button></div>}
      {fase === 'ok' && !lista.length && <div className="text-sm text-slate-700"><p>{filtrou ? 'Nenhum aviso com esses filtros.' : 'Nenhum aviso neste período.'}</p>{filtrou && <button type="button" onClick={() => { setNivel(''); setAssunto(''); setSoNaoLidos(false); }} className="min-h-10 cursor-pointer font-semibold text-blue-800 underline">Limpar filtros</button>}</div>}

      {fase === 'ok' && lista.length > 0 && (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {lista.map((a) => (
            <li key={a.chave} data-lei={a.chave} className="p-4">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600"><span className={`rounded px-1.5 py-0.5 font-bold ${COR[a.nivel]}`}>{NOME[a.nivel]}</span><span>{a.semData ? 'visto em ' : ''}{br(a.data)}</span><span>{a.fonte}</span></p>
              <h2 className="mt-1.5 break-words text-base font-bold leading-snug">{a.titulo}</h2>
              {a.resumo && <p className="mt-1 text-sm leading-relaxed text-slate-800">{a.resumo}</p>}
              {a.desdeQuando && <p className="mt-2 text-sm text-slate-800"><strong>Desde quando:</strong> {a.desdeQuando}</p>}
              {a.oQueFazer.length > 0 && <div className="mt-2 text-sm text-slate-800"><strong>O que fazer</strong><ul className="mt-1 list-disc space-y-1 pl-5">{a.oQueFazer.map((f) => <li key={f}>{f}</li>)}</ul></div>}
              {a.situacaoNoSistema === 'ajustado' && a.confirmado && <p className="mt-2 text-sm font-semibold text-emerald-800">O sistema já está ajustado. Conferido por {a.confirmado.por} em {br(a.confirmado.em)}.</p>}
              {a.situacaoNoSistema === 'conferindo' && <p className="mt-2 text-sm font-semibold text-amber-900">Estamos conferindo no sistema.</p>}
              {a.situacaoNoSistema === 'nao_conferido' && <p className="mt-2 text-sm text-slate-700">Achado pelo robô. A nossa equipe ainda não conferiu este aviso: leia a página oficial antes de agir.</p>}
              <div className="mt-2 flex flex-wrap items-center gap-x-5 text-sm">
                <a href={a.link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-blue-800 underline"><ExternalLink className="h-4 w-4" /> Abrir a página oficial</a>
                {a.lido ? <span className="text-slate-700">Você já leu</span> : <button type="button" disabled={ocupado === a.chave} onClick={() => void jaLi(a)} className="min-h-11 cursor-pointer rounded-lg border border-slate-400 px-4 font-semibold hover:bg-slate-100 disabled:opacity-60">Já li</button>}
              </div>
              {falhaLido?.chave === a.chave && <p role="alert" className="mt-1 text-sm text-red-800">{falhaLido.motivo}</p>}
              {a.quemLeu.length > 0 && <details className="mt-1 text-xs text-slate-700"><summary className="min-h-8 cursor-pointer py-1.5">Quem já leu no escritório ({a.quemLeu.length})</summary><ul className="space-y-0.5 pl-4">{a.quemLeu.map((x) => <li key={`${x.login}${x.em}`} className="break-all">{x.login}, {quando(x.em)}</li>)}</ul></details>}
            </li>
          ))}
        </ul>
      )}
      {estado?.ultimoOk && <p className="text-xs text-slate-600">Última busca: {quando(estado.ultimoOk)}.{estado.canaisComFalha.length > 0 ? ` Sites que não abriram na última leitura: ${estado.canaisComFalha.join(', ')}.` : ''}</p>}
    </div>
  );
};
