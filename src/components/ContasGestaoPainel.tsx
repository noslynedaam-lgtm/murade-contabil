// Contas do Murad Gestão (item 11b do Gestão, 19/12/2026): o financeiro do cliente chega do Gestão pela rota
// POST /api/integracao/gestao/financeiro (src/server/gestaoFinanceiro.ts). Cada conta/caixa do Gestão é ligada UMA vez
// pela contadora a uma conta analítica do plano; até lá os movimentos ficam esperando. Depois de ligada não se troca
// (para não misturar movimentos). Conta do plano que já recebe extrato do banco o servidor recusa (dinheiro em dobro).
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { ContaPlano, RotaEscrituracao } from "../types";

type ContaGestao = { contaGestao: string; nome: string; contaBanco: string | null; ligadaPor: string | null; ligadaEm: string | null; recebidoEm: string; esperando: number };

export const ContasGestaoPainel: React.FC<{ analiticas: ContaPlano[]; podeGravar: boolean; onRota: RotaEscrituracao; aoLigar?: () => void }> = ({ analiticas, podeGravar, onRota, aoLigar }) => {
  const [contas, setContas] = useState<ContaGestao[] | null>(null);
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [gravando, setGravando] = useState("");
  const rotaRef = useRef(onRota); rotaRef.current = onRota;
  const carregar = useCallback(async () => {
    const r = await rotaRef.current("GET", "gestao/contas");
    setContas(r.ok ? (r.corpo?.contas || []) : []);
    if (!r.ok) setMsg({ ok: false, texto: String(r.corpo?.motivo || "Não foi possível ler as contas do Murad Gestão agora.") });
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  if (contas && !contas.length && msg && !msg.ok) return ( // a leitura falhou: o quadro diz o motivo em vez de sumir
    <section data-campo="contas-gestao" className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <h3 className="mb-1 text-sm font-bold text-slate-900">Contas do Murad Gestão</h3>
      <p className="mb-2 text-rose-800" role="alert">{msg.texto}</p>
      <button type="button" onClick={() => { setMsg(null); setContas(null); void carregar(); }} className="min-h-10 rounded border border-slate-300 px-3 py-1.5 font-bold">Tentar de novo</button>
    </section>
  );
  if (!contas || !contas.length) return null; // empresa que não usa o Murad Gestão: nada aparece
  const nome = (codigo: string | null) => { const c = analiticas.find((a) => a.codigo === codigo); return c ? `${c.codigo} — ${c.nome}` : String(codigo || ""); };
  const ligar = async (g: ContaGestao) => {
    const contaBanco = escolha[g.contaGestao] || "";
    if (!contaBanco) { setMsg({ ok: false, texto: "Escolha a conta do plano." }); return; }
    setGravando(g.contaGestao); setMsg(null);
    try {
      const r = await onRota("POST", "gestao/contas", { contaGestao: g.contaGestao, contaBanco });
      setMsg({ ok: r.ok, texto: String(r.corpo?.mensagem || r.corpo?.motivo || (r.ok ? "✓ Ligada." : "Não foi possível ligar.")) });
      if (r.ok) { await carregar(); aoLigar?.(); }
    } finally { setGravando(""); }
  };
  return (
    <section data-campo="contas-gestao" className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <h3 className="mb-1 text-sm font-bold text-slate-900">Contas do Murad Gestão ({contas.length})</h3>
      <p className="mb-2 text-slate-600">O financeiro do cliente chega sozinho do Murad Gestão, sem arquivo. Ligue cada conta/caixa dele a uma conta do plano uma vez; os movimentos entram no extrato acima e o Robô da Conciliação prepara as sugestões para você aprovar. Não ligue numa conta que já recebe o extrato do banco (o mesmo dinheiro entraria duas vezes).</p>
      <ul className="space-y-2">{contas.map((g) => <li key={g.contaGestao} className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-100 pb-2">
        <span><strong>{g.nome}</strong>{g.contaBanco
          ? <span className="block text-emerald-800">Ligada a {nome(g.contaBanco)}{g.ligadaPor ? ` por ${g.ligadaPor}` : ""}{g.ligadaEm ? ` em ${new Date(g.ligadaEm).toLocaleDateString("pt-BR")}` : ""}</span>
          : <span className="block text-amber-800">Não ligada: {g.esperando} movimento(s) esperando.</span>}
          <span className="block text-slate-500">Último envio do Gestão: {new Date(g.recebidoEm).toLocaleString("pt-BR")}</span></span>
        {!g.contaBanco && <span className="flex flex-wrap items-end gap-2">
          <select aria-label={`Conta do plano para ${g.nome}`} value={escolha[g.contaGestao] || ""} onChange={(e) => setEscolha((s) => ({ ...s, [g.contaGestao]: e.target.value }))} className="max-w-[260px] rounded border px-2 py-1"><option value="">Escolha a conta do plano…</option>{analiticas.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.nome}</option>)}</select>
          <button type="button" disabled={!podeGravar || gravando === g.contaGestao || !escolha[g.contaGestao]} onClick={() => void ligar(g)} className="min-h-10 rounded bg-blue-700 px-3 py-1.5 font-bold text-white disabled:opacity-50">{gravando === g.contaGestao ? "Ligando…" : "Ligar"}</button>
        </span>}
      </li>)}</ul>
      {msg && <p className={`mt-2 ${msg.ok ? "text-emerald-800" : "text-rose-800"}`} role="status">{msg.texto}</p>}
    </section>
  );
};
