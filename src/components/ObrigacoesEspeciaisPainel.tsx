// Obrigações & Gestão › Obrigações especiais: LCDPR (produtor rural), Carnê-leão (pessoa física) e SCP.
// Pessoa física fica por escritório e CPF (não depende da empresa do topo). A SCP usa a empresa aberta no topo.
// Telas em cartões (boas no celular). Excluir é um lançamento por vez, com duas confirmações. Nada é transmitido daqui.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { EmpresaDados } from "../types";
import { confirmarNaTela, perguntarNaTela } from "../utils/dialogoNaTela";
import { useExclusaoDuasEtapas } from "./ConfirmaExclusaoDuasEtapas";
import { textoParaCentavos } from "../utils/escrituracaoAvancada";
import { CampoData } from "./CampoData";
import { ROTULO_DESPESA, ROTULO_RENDIMENTO } from "../utils/carneLeao";
import { TIPOS_CONTRAPARTE, TIPOS_DOC, TIPOS_EXPLORACAO, TIPOS_LANC } from "../utils/lcdpr";

type Resp = { ok: boolean; corpo: any };
type Metodo = Parameters<typeof fetch>[1] extends infer I ? (I extends { method?: infer M } ? Exclude<M, undefined> : string) : string;
async function api(metodo: Metodo, url: string, corpo?: unknown): Promise<Resp> {
  try {
    const r = await fetch(url, { method: metodo, credentials: "include", cache: "no-store", headers: { Accept: "application/json", ...(metodo === "POST" ? { "Content-Type": "application/json" } : {}) }, ...(metodo === "POST" ? { body: JSON.stringify(corpo ?? {}) } : {}) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j?.sucesso !== false, corpo: j };
  } catch { return { ok: false, corpo: { motivo: "Sem conexão com o servidor." } }; }
}
const reais = (c: number) => (Number(c || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (d?: string) => (d ? d.split("-").reverse().join("/") : "—");
const campo = "mt-1 w-full rounded border border-slate-300 px-2 py-2 text-xs";
const botao = "rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50";
const baixarTexto = (nome: string, conteudo: string, latin1 = false) => {
  const dados = latin1 ? new Uint8Array([...conteudo].map((ch) => { const c = ch.charCodeAt(0); return c < 256 ? c : 63; })) : conteudo;
  const url = URL.createObjectURL(new Blob([dados], { type: "text/plain;charset=" + (latin1 ? "iso-8859-1" : "utf-8") }));
  const a = document.createElement("a"); a.href = url; a.download = nome; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

type Secao = "carne-leao" | "lcdpr" | "scp";
export const ObrigacoesEspeciaisPainel: React.FC<{ empresa: EmpresaDados }> = ({ empresa }) => {
  const [secao, setSecao] = useState<Secao>("carne-leao");
  const aba = (id: Secao, nome: string) => <button key={id} type="button" data-campo={`especiais-aba-${id}`} onClick={() => setSecao(id)} className={`${botao} ${secao === id ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{nome}</button>;
  return (
    <section data-campo="obrigacoes-especiais" className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xs">
      <h3 className="text-sm font-bold text-slate-900">Obrigações especiais</h3>
      <p className="text-slate-600">Carnê-leão e LCDPR são de clientes pessoa física do escritório (por CPF). A SCP usa a empresa escolhida no topo. Os robôs calculam, trazem as notas e avisam; transmitir e pagar é sempre com você.</p>
      <ProximosVencimentos />
      <div className="flex flex-wrap gap-2">{aba("carne-leao", "Carnê-leão (pessoa física)")}{aba("lcdpr", "LCDPR (produtor rural)")}{aba("scp", "SCP (conta de participação)")}</div>
      {secao === "carne-leao" && <CarneLeao />}
      {secao === "lcdpr" && <Lcdpr />}
      {secao === "scp" && <Scp empresa={empresa} />}
    </section>
  );
};

// ------------------------------------------------------------------------------------------------ Próximos vencimentos
// Agenda do escritório para quem não tem empresa (clientes pessoa física) + SCP: DARF 0190 do carnê-leão, entrega do LCDPR e ECD/ECF
// da SCP. Vencidos sem pagamento sempre aparecem. "Avisar no celular agora" manda o que ainda não foi hoje (uma vez por dia por aviso).
const COR_SITUACAO: Record<string, string> = { vencido: "border-red-300 bg-red-50 text-red-900", hoje: "border-red-300 bg-red-50 text-red-900", semana: "border-amber-300 bg-amber-50 text-amber-950", proximo: "border-slate-200 bg-white", a_confirmar: "border-slate-200 bg-slate-50 text-slate-600" };
const ROTULO_SITUACAO: Record<string, string> = { vencido: "Vencido", hoje: "Vence hoje", semana: "Esta semana", proximo: "Próximo", a_confirmar: "Data a confirmar" };
export const ProximosVencimentos: React.FC = () => {
  const [dias, setDias] = useState(30); const [itens, setItens] = useState<any[] | null>(null); const [celular, setCelular] = useState<any[]>([]); const [msg, setMsg] = useState(""); const [enviando, setEnviando] = useState(false);
  const carregar = useCallback(async () => { const r = await api("GET", `/api/contabil/obrigacoes-especiais/agenda?dias=${dias}`); if (r.ok) { setItens(r.corpo.itens || []); setCelular(r.corpo.avisosCelularHoje || []); } else { setItens([]); setMsg(String(r.corpo?.motivo || "")); } }, [dias]);
  useEffect(() => { void carregar(); }, [carregar]);
  const avisar = async () => { setEnviando(true); const r = await api("POST", "/api/contabil/obrigacoes-especiais/avisar-celular", {}); setEnviando(false); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); await carregar(); };
  const entreguesHoje = celular.filter((c) => c.enviados > 0).length;
  return (
    <div data-campo="especiais-proximos-vencimentos" className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold text-slate-900">Próximos vencimentos (pessoa física e SCP)</h4>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Período" data-campo="especiais-agenda-dias" className="rounded border border-slate-300 px-2 py-2 text-xs" value={dias} onChange={(e) => setDias(Number(e.target.value))}><option value={7}>Próximos 7 dias</option><option value={30}>Próximos 30 dias</option><option value={90}>Próximos 90 dias</option><option value={366}>Próximos 12 meses</option></select>
          <button type="button" data-campo="especiais-avisar-celular" disabled={enviando} onClick={() => void avisar()} className={`${botao} border-blue-700 bg-white text-blue-800`}>{enviando ? "Enviando…" : "Avisar no celular agora"}</button>
        </div>
      </div>
      <p className="text-[11px] text-slate-600">Junta o carnê-leão e o LCDPR dos clientes pessoa física do escritório e a ECD/ECF das SCP. Os DARF vencidos sem pagamento registrado aparecem sempre. O robô avisa sozinho no celular (uma vez por dia por aviso) quem tocou em “Ativar avisos neste aparelho” no Início.{entreguesHoje ? ` Hoje já foram ${entreguesHoje} aviso(s) para o celular.` : ""}</p>
      {itens === null ? <p className="text-slate-500">Carregando…</p> : !itens.length ? <p className="text-slate-600">Nada vence no período.</p> : (
        <ul className="space-y-1">{itens.slice(0, 60).map((i, n) => (
          <li key={`${i.tipo}-${i.documento}-${i.obrigacao}-${n}`} className={`rounded-md border p-2 ${COR_SITUACAO[i.situacao] || ""}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-1"><strong>{i.obrigacao}</strong><span className="text-[11px] font-bold uppercase">{ROTULO_SITUACAO[i.situacao]}{i.vencimento ? ` · ${br(i.vencimento)}` : ""}</span></div>
            <p>{i.quem}{i.valorCentavos ? <> · <strong>{reais(i.valorCentavos)}</strong></> : null}</p>
            <p className="text-[11px] text-slate-600">{i.detalhe} Onde: {i.ondeClicar}. Fonte: {i.fonte}</p>
          </li>))}</ul>
      )}
      {msg && <p role="status" className="text-slate-700">{msg}</p>}
    </div>
  );
};

// ------------------------------------------------------------------------------------------------ clientes PF
function useClientesPF() {
  const [clientes, setClientes] = useState<any[]>([]); const [avisos, setAvisos] = useState<any[]>([]);
  const carregar = useCallback(async () => { const r = await api("GET", "/api/contabil/pf"); if (r.ok) { setClientes(r.corpo.clientes || []); setAvisos(r.corpo.avisos || []); } }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  return { clientes, avisos, carregar };
}
const NovoClientePF: React.FC<{ produtor?: boolean; aoSalvar: (cpf: string) => void }> = ({ produtor, aoSalvar }) => {
  const [f, setF] = useState<Record<string, any>>({}); const [msg, setMsg] = useState("");
  const salvar = async () => { const r = await api("POST", "/api/contabil/pf", { cpf: f.cpf, nome: f.nome, email: f.email, carneLeaoMensal: f.mensal === true, produtorRural: produtor === true || f.produtor === true }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { aoSalvar(String(f.cpf || "").replace(/\D/g, "")); setF({}); } };
  return (
    <details data-campo="especiais-novo-cliente" className="rounded-lg border border-slate-200 p-2"><summary className="cursor-pointer font-bold text-blue-800">+ Novo cliente pessoa física</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label>CPF<input className={campo} inputMode="numeric" value={f.cpf || ""} onChange={(e) => setF({ ...f, cpf: e.target.value })} /></label>
        <label>Nome<input className={campo} value={f.nome || ""} onChange={(e) => setF({ ...f, nome: e.target.value })} /></label>
        <label>E-mail<input className={campo} value={f.email || ""} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      </div>
      {!produtor && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={f.mensal === true} onChange={(e) => setF({ ...f, mensal: e.target.checked })} /> Recebe de pessoa física ou do exterior todo mês (o robô cobra mês sem lançamento)</label>}
      <button type="button" data-campo="especiais-salvar-cliente" onClick={() => void salvar()} className={`${botao} mt-2 border-blue-700 bg-blue-700 text-white`}>Salvar cliente</button>
      {msg && <p className="mt-1 text-slate-700">{msg}</p>}
    </details>
  );
};
const Avisos: React.FC<{ lista: any[]; tipo: string; cpf?: string }> = ({ lista, tipo, cpf }) => {
  const meus = lista.filter((a) => a.tipo === tipo && (!cpf || String(a.chave).startsWith(cpf)));
  if (!meus.length) return null;
  return <ul className="space-y-1">{meus.slice(0, 12).map((a) => <li key={a.chave} className={`rounded-md border p-2 ${a.nivel === "urgente" ? "border-red-300 bg-red-50 text-red-900" : a.nivel === "atencao" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-slate-200 bg-slate-50"}`}>{a.texto}</li>)}</ul>;
};

// ------------------------------------------------------------------------------------------------ Carnê-leão
const CarneLeao: React.FC = () => {
  const { clientes, avisos, carregar } = useClientesPF();
  const { pedir, dialogo } = useExclusaoDuasEtapas();
  const [cpf, setCpf] = useState(""); const [ano, setAno] = useState(new Date().getFullYear());
  const [dados, setDados] = useState<any>(null); const [msg, setMsg] = useState("");
  const [l, setL] = useState<Record<string, string>>({ natureza: "rendimento", tipo: "trabalho_nao_assalariado" });
  const abrir = useCallback(async () => { if (!cpf) return setDados(null); const r = await api("GET", `/api/contabil/pf/${cpf}/carne-leao?ano=${ano}`); setDados(r.ok ? r.corpo : null); if (!r.ok) setMsg(String(r.corpo?.motivo || "")); }, [cpf, ano]);
  useEffect(() => { void abrir(); }, [abrir]);
  const lancar = async () => {
    const v = textoParaCentavos(l.valor); if (!v || v <= 0) return setMsg("Informe o valor (ex.: 1.234,56).");
    const r = await api("POST", `/api/contabil/pf/${cpf}/lancamentos`, { livro: "carne_leao", data: l.data, natureza: l.natureza, tipo: l.tipo, valorCentavos: v, historico: l.historico, participante: l.participante });
    setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { setL({ natureza: l.natureza, tipo: l.tipo }); await abrir(); }
  };
  const mes = async (comp: string, corpo: Record<string, unknown>) => { const r = await api("POST", `/api/contabil/pf/${cpf}/carne-leao/mes`, { competencia: comp, ...corpo }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { await abrir(); await carregar(); } };
  const relatorio = async (comp: string) => { const r = await api("GET", `/api/contabil/pf/${cpf}/carne-leao/relatorio?competencia=${comp}`); if (r.ok) baixarTexto(r.corpo.nomeArquivo, r.corpo.conteudo); else setMsg(String(r.corpo?.motivo || "")); };
  const excluir = async (x: any) => { if (await pedir({ titulo: "Excluir este lançamento?", oQue: `${br(x.data)} — ${x.historico} (${reais(x.valorCentavos)})`, consequencias: ["Só este lançamento sai.", "O cálculo do mês é refeito."], rotuloFinal: "Sim, excluir" })) { const r = await api("DELETE", `/api/contabil/pf/${cpf}/lancamentos/carne_leao/${encodeURIComponent(x.id)}`); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); await abrir(); } };
  const rotulos: Record<string, string> = l.natureza === "despesa" ? ROTULO_DESPESA : ROTULO_RENDIMENTO;
  return (
    <div data-campo="especiais-carne-leao" className="space-y-3">
      <h4 className="font-bold">Carnê-leão (pessoa física)</h4>
      <p className="text-slate-600">Para quem recebe de pessoa física ou do exterior (profissional liberal, aluguel de PF, pensão, exterior). Cálculo mensal exato pela tabela de 2026 com a redução da Lei 15.270/2025; DARF código 0190, vence no último dia útil do mês seguinte. O código de barras sai grátis no Sicalc Web ou no Carnê-Leão Web (e-CAC).</p>
      <Avisos lista={avisos} tipo="carne_leao" />
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-56 flex-1">Cliente<select data-campo="carne-leao-cliente" className={campo} value={cpf} onChange={(e) => setCpf(e.target.value)}><option value="">Escolha…</option>{clientes.map((c) => <option key={c.cpf} value={c.cpf}>{c.nome} — {c.cpf}</option>)}</select></label>
        <label>Ano<input className={campo} type="number" value={ano} onChange={(e) => setAno(Number(e.target.value))} /></label>
      </div>
      <NovoClientePF aoSalvar={(c) => { void carregar(); setCpf(c); }} />
      {dados && (
        <>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left">
            <thead><tr className="border-b text-slate-500"><th>Mês</th><th>Rendimentos</th><th>Deduções</th><th>Base</th><th>Imposto</th><th>DARF 0190</th><th>Vence</th><th></th></tr></thead>
            <tbody>{dados.apuracao.map((m: any) => { const pago = dados.pagos?.[m.competencia]?.pagoEm; return (
              <tr key={m.competencia} className="border-b align-top">
                <td className="font-bold">{m.competencia.slice(5)}/{m.competencia.slice(0, 4)}</td>
                {m.calculado ? <>
                  <td>{reais(m.rendimentosCentavos)}</td><td>{reais(m.livroCaixaDeduzidoCentavos + m.previdenciaCentavos + m.dependentesCentavos + m.pensaoCentavos)}</td><td>{reais(m.baseCentavos)}</td>
                  <td>{reais(m.impostoDevidoCentavos)}{m.reducaoCentavos ? <span className="block text-[10px] text-emerald-700">redução {reais(m.reducaoCentavos)}</span> : null}</td>
                  <td>{m.aPagarCentavos ? <strong>{reais(m.aPagarCentavos)}</strong> : m.vaiParaProximoMesCentavos ? <span className="text-[10px]">abaixo de R$ 10: soma no mês seguinte</span> : "—"}</td>
                  <td>{m.aPagarCentavos ? (pago ? <span className="text-emerald-700">pago {br(pago)}</span> : br(m.vencimento)) : "—"}</td>
                </> : <td colSpan={6} className="text-amber-800">{m.motivo}</td>}
                <td className="space-x-1 whitespace-nowrap">
                  <button type="button" className={`${botao} border-slate-300`} onClick={() => void relatorio(m.competencia)}>Relatório</button>
                  {m.aPagarCentavos > 0 && !pago && <button type="button" className={`${botao} border-emerald-600 text-emerald-800`} onClick={async () => { const d = new Date().toISOString().slice(0, 10); const valorDarf = m.aPagarCentavos; if (await confirmarNaTela(`Registrar que o DARF de ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)} (${reais(valorDarf)}) foi pago hoje (${br(d)})?`)) await mes(m.competencia, { pagoEm: d, pagoValorCentavos: valorDarf }); }}>Paguei</button>}
                  <button type="button" className={`${botao} border-slate-300`} onClick={async () => { const n = await perguntarNaTela(`Quantos dependentes em ${m.competencia.slice(5)}/${m.competencia.slice(0, 4)}? (R$ 189,59 cada; não use se já deduzidos no salário)`, String(dados.pagos?.[m.competencia]?.dependentes ?? 0)); if (n !== null) await mes(m.competencia, { dependentes: Number(n) }); }}>Dependentes</button>
                </td>
              </tr>); })}</tbody>
          </table></div>
          <div className="rounded-lg border border-slate-200 p-2">
            <p className="font-bold">Lançar recebimento ou pagamento</p>
            <div className="mt-1 grid gap-2 sm:grid-cols-3">
              <label>Data<CampoData value={l.data || ""} onChange={(e) => setL({ ...l, data: e.target.value })} className={campo} /></label>
              <label>Natureza<select className={campo} value={l.natureza} onChange={(e) => setL({ ...l, natureza: e.target.value, tipo: e.target.value === "despesa" ? "livro_caixa" : "trabalho_nao_assalariado" })}><option value="rendimento">Recebimento (rendimento)</option><option value="despesa">Pagamento dedutível</option></select></label>
              <label>Tipo<select className={campo} value={l.tipo} onChange={(e) => setL({ ...l, tipo: e.target.value })}>{Object.entries(rotulos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Valor<input className={campo} inputMode="decimal" placeholder="1.234,56" value={l.valor || ""} onChange={(e) => setL({ ...l, valor: e.target.value })} /></label>
              <label>Histórico<input className={campo} value={l.historico || ""} onChange={(e) => setL({ ...l, historico: e.target.value })} /></label>
              <label>CPF/CNPJ de quem pagou (opcional)<input className={campo} value={l.participante || ""} onChange={(e) => setL({ ...l, participante: e.target.value })} /></label>
            </div>
            <button type="button" data-campo="carne-leao-lancar" onClick={() => void lancar()} className={`${botao} mt-2 border-blue-700 bg-blue-700 text-white`}>Lançar</button>
          </div>
          <ul className="space-y-1">{(dados.lancamentos || []).map((x: any) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2"><span>{br(x.data)} · {(x.natureza === "despesa" ? ROTULO_DESPESA : ROTULO_RENDIMENTO)[x.tipo as never]} · {x.historico}</span><span className="flex items-center gap-2"><strong>{x.natureza === "despesa" ? "−" : ""}{reais(x.valorCentavos)}</strong><button type="button" className={`${botao} border-red-300 text-red-700`} onClick={() => void excluir(x)}>Excluir</button></span></li>)}</ul>
          <details className="text-[11px] text-slate-600"><summary>Regras e o que ainda está a confirmar</summary><p className="mt-1">{dados.fonte}</p><ul className="list-disc pl-4">{(dados.aConfirmar || []).map((t: string) => <li key={t}>{t}</li>)}</ul></details>
        </>
      )}
      {msg && <p className="text-slate-700">{msg}</p>}
      {dialogo}
    </div>
  );
};

// ------------------------------------------------------------------------------------------------ LCDPR
const Lcdpr: React.FC = () => {
  const { clientes, avisos, carregar } = useClientesPF();
  const { pedir, dialogo } = useExclusaoDuasEtapas();
  const produtores = useMemo(() => clientes.filter((c) => c.produtorRural), [clientes]);
  const [cpf, setCpf] = useState(""); const [ano, setAno] = useState(new Date().getFullYear() - 1);
  const [dados, setDados] = useState<any>(null); const [msg, setMsg] = useState("");
  const [cad, setCad] = useState<any>(null);
  const [l, setL] = useState<Record<string, string>>({ tipo: "1", tipoDoc: "1", imovel: "001", conta: "000" });
  const abrir = useCallback(async () => { if (!cpf) return setDados(null); const r = await api("GET", `/api/contabil/pf/${cpf}/lcdpr?ano=${ano}`); setDados(r.ok ? r.corpo : null); if (r.ok) setCad({ imoveis: [], contas: [], ...(r.corpo.cliente?.produtor || {}) }); else setMsg(String(r.corpo?.motivo || "")); }, [cpf, ano]);
  useEffect(() => { void abrir(); }, [abrir]);
  const salvarCadastro = async () => { const r = await api("POST", "/api/contabil/pf", { cpf, produtor: cad }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) await abrir(); };
  const importar = async () => { const r = await api("POST", `/api/contabil/pf/${cpf}/lcdpr/importar`, { ano }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); await abrir(); await carregar(); };
  const gravar = async (corpo: Record<string, unknown>) => { const r = await api("POST", `/api/contabil/pf/${cpf}/lancamentos`, { livro: "lcdpr", ...corpo }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) await abrir(); return r.ok; };
  const lancar = async () => { const v = textoParaCentavos(l.valor); if (!v || v <= 0) return setMsg("Informe o valor."); if (await gravar({ data: l.data, tipo: l.tipo, entradaCentavos: l.tipo === "2" ? 0 : v, saidaCentavos: l.tipo === "2" ? v : 0, historico: l.historico, participante: l.participante, imovel: l.imovel, conta: l.conta, tipoDoc: l.tipoDoc, numeroDoc: l.numeroDoc })) setL({ ...l, valor: "", historico: "", numeroDoc: "" }); };
  const confirmar = async (x: any) => { const conta = await perguntarNaTela(`Conta do recebimento/pagamento (000, 999 numerário em trânsito, ou o código da conta cadastrada):`, x.conta || "000"); if (conta === null) return; const data = await perguntarNaTela("Data do efetivo recebimento/pagamento (AAAA-MM-DD):", x.data); if (!data) return; await gravar({ ...x, conta, data, situacao: "confirmado" }); };
  const excluir = async (x: any) => { if (await pedir({ titulo: "Excluir este lançamento do LCDPR?", oQue: `${br(x.data)} — ${x.historico}`, consequencias: ["Só este lançamento sai do livro."], rotuloFinal: "Sim, excluir" })) { const r = await api("DELETE", `/api/contabil/pf/${cpf}/lancamentos/lcdpr/${encodeURIComponent(x.id)}`); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); await abrir(); } };
  const baixar = async () => { const r = await api("GET", `/api/contabil/pf/${cpf}/lcdpr/arquivo?ano=${ano}`); if (r.ok) baixarTexto(r.corpo.nomeArquivo, r.corpo.conteudo, true); else setMsg(String(r.corpo?.motivo || "")); };
  const setI = (i: number, k: string, v: unknown) => setCad({ ...cad, imoveis: cad.imoveis.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
  const setK = (i: number, k: string, v: unknown) => setCad({ ...cad, contas: cad.contas.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
  return (
    <div data-campo="especiais-lcdpr" className="space-y-3">
      <h4 className="font-bold">LCDPR (produtor rural)</h4>
      <p className="text-slate-600">Obrigado: produtor rural pessoa física com receita bruta da atividade rural acima de R$ 4.800.000,00 no ano (IN SRF 83/2001, art. 23-A). Entrega até o prazo final da DIRPF, no e-CAC, com certificado. O robô traz como sugestão as notas do produtor achadas nas empresas do escritório.</p>
      <Avisos lista={avisos} tipo="lcdpr" cpf={cpf || undefined} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-56 flex-1">Produtor<select data-campo="lcdpr-produtor" className={campo} value={cpf} onChange={(e) => setCpf(e.target.value)}><option value="">Escolha…</option>{produtores.map((c) => <option key={c.cpf} value={c.cpf}>{c.nome} — {c.cpf}</option>)}</select></label>
        <label>Ano-calendário<input className={campo} type="number" value={ano} onChange={(e) => setAno(Number(e.target.value))} /></label>
      </div>
      <NovoClientePF produtor aoSalvar={(c) => { void carregar(); setCpf(c); }} />
      {dados && cad && (
        <>
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="rounded-lg border p-2">Receita<br /><strong>{reais(dados.resumo.receitaCentavos)}</strong></div>
            <div className="rounded-lg border p-2">Despesa<br /><strong>{reais(dados.resumo.despesaCentavos)}</strong></div>
            <div className="rounded-lg border p-2">Saldo<br /><strong>{reais(dados.resumo.saldoCentavos)}</strong></div>
            <div className={`rounded-lg border p-2 ${dados.resumo.obrigado ? "border-red-300 bg-red-50" : ""}`}>{dados.resumo.obrigado ? "OBRIGADO a entregar" : "Abaixo do limite (entrega voluntária)"}<br /><span className="text-[10px]">{dados.prazo.texto}</span></div>
          </div>
          <details className="rounded-lg border border-slate-200 p-2"><summary className="cursor-pointer font-bold">Cadastro do produtor (endereço, imóveis rurais e contas)</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-4">
              {[["endereco", "Endereço"], ["numero", "Número"], ["bairro", "Bairro"], ["uf", "UF"], ["codigoMunicipio", "Município (código IBGE)"], ["cep", "CEP"], ["telefone", "Telefone"], ["email", "E-mail"]].map(([k, r]) => <label key={k}>{r}<input className={campo} value={cad[k] || ""} onChange={(e) => setCad({ ...cad, [k]: e.target.value })} /></label>)}
              <label>Apuração<select className={campo} value={cad.formaApuracao || "1"} onChange={(e) => setCad({ ...cad, formaApuracao: e.target.value })}><option value="1">Livro caixa</option><option value="2">20% da receita bruta (Lei 8.023/1990, art. 5º)</option></select></label>
            </div>
            <p className="mt-2 font-bold">Imóveis rurais</p>
            {cad.imoveis.map((i: any, n: number) => (
              <div key={n} className="mt-1 grid gap-2 rounded border border-slate-200 p-2 sm:grid-cols-4">
                {[["codigo", "Código (3 dígitos)"], ["nome", "Nome do imóvel"], ["cadItr", "CIB/NIRF (ITR)"], ["caepf", "CAEPF"], ["inscricaoEstadual", "Inscrição estadual"], ["endereco", "Endereço"], ["bairro", "Bairro/localidade"], ["uf", "UF"], ["codigoMunicipio", "Município (IBGE)"], ["cep", "CEP"]].map(([k, r]) => <label key={k}>{r}<input className={campo} value={i[k] || ""} onChange={(e) => setI(n, k, e.target.value)} /></label>)}
                <label>Exploração<select className={campo} value={i.tipoExploracao || "1"} onChange={(e) => setI(n, "tipoExploracao", e.target.value)}>{Object.entries(TIPOS_EXPLORACAO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label>Participação do produtor (%)<input className={campo} inputMode="decimal" value={i.participacaoCentesimos ? String(i.participacaoCentesimos / 100).replace(".", ",") : ""} onChange={(e) => setI(n, "participacaoCentesimos", Math.round(Number(e.target.value.replace(",", ".")) * 100))} /></label>
                {i.tipoExploracao && i.tipoExploracao !== "1" && <div className="sm:col-span-4"><p className="font-bold">Terceiros (condôminos, arrendadores, parceiros)</p>
                  {(i.terceiros || []).map((t: any, k: number) => <div key={k} className="grid gap-1 sm:grid-cols-4"><select className={campo} value={t.tipo || "1"} onChange={(e) => setI(n, "terceiros", i.terceiros.map((x: any, z: number) => (z === k ? { ...x, tipo: e.target.value } : x)))}>{Object.entries(TIPOS_CONTRAPARTE).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select><input className={campo} placeholder="CPF/CNPJ" value={t.documento || ""} onChange={(e) => setI(n, "terceiros", i.terceiros.map((x: any, z: number) => (z === k ? { ...x, documento: e.target.value } : x)))} /><input className={campo} placeholder="Nome" value={t.nome || ""} onChange={(e) => setI(n, "terceiros", i.terceiros.map((x: any, z: number) => (z === k ? { ...x, nome: e.target.value } : x)))} /><input className={campo} placeholder="%" value={t.percentualCentesimos ? String(t.percentualCentesimos / 100).replace(".", ",") : ""} onChange={(e) => setI(n, "terceiros", i.terceiros.map((x: any, z: number) => (z === k ? { ...x, percentualCentesimos: Math.round(Number(e.target.value.replace(",", ".")) * 100) } : x)))} /></div>)}
                  <button type="button" className={`${botao} mt-1 border-slate-300`} onClick={() => setI(n, "terceiros", [...(i.terceiros || []), { tipo: "1" }])}>+ terceiro</button></div>}
              </div>
            ))}
            <button type="button" className={`${botao} mt-1 border-slate-300`} onClick={() => setCad({ ...cad, imoveis: [...cad.imoveis, { codigo: String(cad.imoveis.length + 1).padStart(3, "0"), tipoExploracao: "1", participacaoCentesimos: 10000 }] })}>+ imóvel rural</button>
            <p className="mt-2 font-bold">Contas bancárias do produtor</p>
            {cad.contas.map((k: any, n: number) => <div key={n} className="mt-1 grid gap-2 sm:grid-cols-5">{[["codigo", "Código"], ["banco", "Banco (nº)"], ["nomeBanco", "Nome do banco"], ["agencia", "Agência"], ["numero", "Conta"]].map(([c, r]) => <label key={c}>{r}<input className={campo} value={k[c] || ""} onChange={(e) => setK(n, c, e.target.value)} /></label>)}</div>)}
            <button type="button" className={`${botao} mt-1 border-slate-300`} onClick={() => setCad({ ...cad, contas: [...cad.contas, { codigo: String(cad.contas.length + 1).padStart(3, "0") }] })}>+ conta</button>
            <p className="mt-2 font-bold">Contador (registro 9999, opcional)</p>
            <div className="grid gap-2 sm:grid-cols-4">{[["nome", "Nome"], ["documento", "CPF/CNPJ"], ["crc", "CRC"], ["email", "E-mail"]].map(([c, r]) => <label key={c}>{r}<input className={campo} value={cad.contador?.[c] || ""} onChange={(e) => setCad({ ...cad, contador: { ...(cad.contador || {}), [c]: e.target.value } })} /></label>)}</div>
            <button type="button" data-campo="lcdpr-salvar-cadastro" onClick={() => void salvarCadastro()} className={`${botao} mt-2 border-blue-700 bg-blue-700 text-white`}>Salvar cadastro do produtor</button>
          </details>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-campo="lcdpr-importar" onClick={() => void importar()} className={`${botao} border-slate-300`}>Buscar notas do produtor nas empresas do escritório</button>
            <button type="button" data-campo="lcdpr-baixar" onClick={() => void baixar()} disabled={!dados.validacao.ok || dados.validacao.conferidor.length > 0} className={`${botao} border-emerald-600 bg-emerald-600 text-white`}>Baixar arquivo LCDPR</button>
          </div>
          {!dados.validacao.ok && <div className="rounded-md border border-amber-300 bg-amber-50 p-2"><p className="font-bold">Falta para o arquivo sair:</p><ul className="list-disc pl-4">{dados.validacao.erros.map((e: string) => <li key={e}>{e}</li>)}</ul></div>}
          {dados.validacao.avisos.map((a: string) => <p key={a} className="text-[11px] text-slate-600">{a}</p>)}
          <div className="rounded-lg border border-slate-200 p-2">
            <p className="font-bold">Lançar no livro (data do efetivo recebimento ou pagamento)</p>
            <div className="mt-1 grid gap-2 sm:grid-cols-4">
              <label>Data<CampoData value={l.data || ""} onChange={(e) => setL({ ...l, data: e.target.value })} className={campo} /></label>
              <label>Tipo<select className={campo} value={l.tipo} onChange={(e) => setL({ ...l, tipo: e.target.value })}>{Object.entries(TIPOS_LANC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Valor<input className={campo} inputMode="decimal" value={l.valor || ""} onChange={(e) => setL({ ...l, valor: e.target.value })} /></label>
              <label>Histórico<input className={campo} value={l.historico || ""} onChange={(e) => setL({ ...l, historico: e.target.value })} /></label>
              <label>CPF/CNPJ do participante<input className={campo} value={l.participante || ""} onChange={(e) => setL({ ...l, participante: e.target.value })} /></label>
              <label>Imóvel<input className={campo} value={l.imovel || ""} onChange={(e) => setL({ ...l, imovel: e.target.value })} /></label>
              <label>Conta (000, 999 ou cadastrada)<input className={campo} value={l.conta || ""} onChange={(e) => setL({ ...l, conta: e.target.value })} /></label>
              <label>Documento<select className={campo} value={l.tipoDoc} onChange={(e) => setL({ ...l, tipoDoc: e.target.value })}>{Object.entries(TIPOS_DOC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
            <button type="button" data-campo="lcdpr-lancar" onClick={() => void lancar()} className={`${botao} mt-2 border-blue-700 bg-blue-700 text-white`}>Lançar</button>
          </div>
          <ul className="space-y-1">{(dados.lancamentos || []).map((x: any) => <li key={x.id} className={`flex flex-wrap items-center justify-between gap-2 rounded border p-2 ${x.situacao === "sugerido" ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}><span>{br(x.data)} · imóvel {x.imovel} · conta {x.conta || "?"} · {x.historico}{x.situacao === "sugerido" ? " · SUGERIDO (nota)" : ""}</span><span className="flex items-center gap-2"><strong>{x.entradaCentavos ? reais(x.entradaCentavos) : `−${reais(x.saidaCentavos)}`}</strong>{x.situacao === "sugerido" && <button type="button" className={`${botao} border-emerald-600 text-emerald-800`} onClick={() => void confirmar(x)}>Confirmar</button>}<button type="button" className={`${botao} border-red-300 text-red-700`} onClick={() => void excluir(x)}>Excluir</button></span></li>)}</ul>
        </>
      )}
      {msg && <p className="text-slate-700">{msg}</p>}
      {dialogo}
    </div>
  );
};

// ------------------------------------------------------------------------------------------------ SCP
const Scp: React.FC<{ empresa: EmpresaDados }> = ({ empresa }) => {
  const cnpj = String(empresa?.cnpj || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  const [dados, setDados] = useState<any>(null); const [dist, setDist] = useState<any[]>([]); const [msg, setMsg] = useState("");
  const [f, setF] = useState<any>({ participantes: [{}] }); const [d, setD] = useState<Record<string, string>>({});
  const abrir = useCallback(async () => { if (cnpj.length !== 14) return; const r = await api("GET", `/api/workspaces/${cnpj}/scp`); setDados(r.ok ? r.corpo : null); if (r.ok && r.corpo.comoScp) { const x = await api("GET", `/api/workspaces/${cnpj}/scp/distribuicoes`); setDist(x.ok ? x.corpo.distribuicoes || [] : []); } }, [cnpj]);
  useEffect(() => { void abrir(); }, [abrir]);
  const pct = (v: string) => Math.round(Number(String(v || "").replace(",", ".")) * 100);
  const abrirScp = async () => {
    const corpo = { cnpjScp: f.cnpjScp, nome: f.nome, nomeOstensivo: empresa.razaoSocial, regime: f.regime || "", objeto: f.objeto, dataInicio: f.dataInicio, percentualOstensivoCentesimos: pct(f.pctOst), participantes: f.participantes.map((p: any) => ({ nome: p.nome, documento: p.documento, percentualCentesimos: pct(p.pct) })) };
    let r = await api("POST", `/api/workspaces/${cnpj}/scp`, corpo);
    if (!r.ok && r.corpo?.precisaCadastrar) {
      if (!(await confirmarNaTela(`A SCP (CNPJ ${String(f.cnpjScp)}) ainda não é empresa do escritório. Cadastrar agora para ela ter escrituração separada?`))) return setMsg(String(r.corpo.motivo));
      const c = await api("POST", "/api/auth/companies", { cnpj: String(f.cnpjScp).replace(/[^0-9A-Za-z]/g, "") });
      if (!c.ok) return setMsg(String(c.corpo?.motivo || "Não foi possível cadastrar a SCP."));
      r = await api("POST", `/api/workspaces/${cnpj}/scp`, corpo);
    }
    setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { setF({ participantes: [{}] }); await abrir(); }
  };
  const distribuir = async () => {
    const v = textoParaCentavos(d.valor); if (!v || v <= 0) return setMsg("Informe o valor a distribuir.");
    if (!(await confirmarNaTela(`Registrar a distribuição de ${reais(v)} aos sócios da SCP pelos percentuais?${d.contaDebito && d.contaCredito ? " O lançamento vai para aprovação." : ""}`))) return;
    const r = await api("POST", `/api/workspaces/${cnpj}/scp/distribuicoes`, { data: d.data, valorCentavos: v, competenciaResultado: d.comp, contaDebito: d.contaDebito, contaCredito: d.contaCredito });
    setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { setD({}); await abrir(); }
  };
  if (cnpj.length !== 14) return <p className="rounded-md border border-amber-300 bg-amber-50 p-2">Escolha a empresa no topo (o sócio ostensivo ou a própria SCP).</p>;
  return (
    <div data-campo="especiais-scp" className="space-y-3">
      <h4 className="font-bold">SCP (conta de participação)</h4>
      <p className="text-slate-600">A SCP é equiparada a pessoa jurídica (RIR/2018, arts. 160 e 161), tem CNPJ próprio e escrituração separada: aqui ela vira uma empresa do escritório, vinculada ao sócio ostensivo. A ECD e a ECF dela saem com o CNPJ do ostensivo e o CNPJ da SCP no COD_SCP (tipo 2); as do ostensivo, com tipo 1 e o registro 0035.</p>
      {(dados?.avisos || []).map((a: any) => <p key={a.chave} className="rounded-md border border-amber-300 bg-amber-50 p-2">{a.texto}</p>)}
      {dados?.comoScp && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-2">
          <p className="font-bold">Esta empresa é a SCP “{dados.comoScp.nome}”</p>
          <p>Sócio ostensivo: {dados.comoScp.nomeOstensivo || ""} ({dados.comoScp.cnpjOstensivo}) — {dados.comoScp.percentualOstensivoCentesimos / 100}% · Regime: {dados.comoScp.regime || "informe"}</p>
          <ul className="list-disc pl-4">{dados.comoScp.participantes.map((p: any) => <li key={p.documento}>{p.nome} ({p.documento}) — {p.percentualCentesimos / 100}%</li>)}</ul>
          <p className="mt-2 font-bold">Distribuir lucros aos sócios</p>
          <div className="grid gap-2 sm:grid-cols-5">
            <label>Data<CampoData value={d.data || ""} onChange={(e) => setD({ ...d, data: e.target.value })} className={campo} /></label>
            <label>Valor<input className={campo} inputMode="decimal" value={d.valor || ""} onChange={(e) => setD({ ...d, valor: e.target.value })} /></label>
            <label>Resultado de (AAAA-MM)<input className={campo} value={d.comp || ""} onChange={(e) => setD({ ...d, comp: e.target.value })} /></label>
            <label>Conta débito (opcional)<input className={campo} placeholder="lucros acumulados" value={d.contaDebito || ""} onChange={(e) => setD({ ...d, contaDebito: e.target.value })} /></label>
            <label>Conta crédito (opcional)<input className={campo} placeholder="lucros a pagar" value={d.contaCredito || ""} onChange={(e) => setD({ ...d, contaCredito: e.target.value })} /></label>
          </div>
          <button type="button" data-campo="scp-distribuir" onClick={() => void distribuir()} className={`${botao} mt-2 border-blue-700 bg-blue-700 text-white`}>Registrar distribuição</button>
          <ul className="mt-2 space-y-1">{dist.map((x) => <li key={x.id} className="rounded border border-slate-200 bg-white p-2">{br(x.data)} — {reais(x.valorCentavos)}: {x.partes.map((p: any) => `${p.nome} ${reais(p.valorCentavos)}`).join("; ")}{x.partes.filter((p: any) => p.aviso).map((p: any) => <span key={p.documento} className="block text-amber-800">{p.aviso}</span>)}</li>)}</ul>
        </div>
      )}
      {!!dados?.comoOstensivo?.length && <div className="rounded-lg border border-slate-200 p-2"><p className="font-bold">SCP deste sócio ostensivo</p><ul className="list-disc pl-4">{dados.comoOstensivo.map((s: any) => <li key={s.cnpjScp}>{s.nome} — CNPJ {s.cnpjScp} ({s.situacao}) · escolha o CNPJ dela no topo para lançar e gerar a ECD/ECF dela.</li>)}</ul></div>}
      {!dados?.comoScp && (
        <details data-campo="scp-abrir" className="rounded-lg border border-slate-200 p-2"><summary className="cursor-pointer font-bold text-blue-800">+ Abrir uma SCP desta empresa (sócio ostensivo)</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <label>CNPJ da SCP<input className={campo} value={f.cnpjScp || ""} onChange={(e) => setF({ ...f, cnpjScp: e.target.value })} /></label>
            <label>Nome da SCP<input className={campo} value={f.nome || ""} onChange={(e) => setF({ ...f, nome: e.target.value })} /></label>
            <label>Regime<select className={campo} value={f.regime || ""} onChange={(e) => setF({ ...f, regime: e.target.value })}><option value="">Escolha…</option><option value="real">Lucro Real</option><option value="presumido">Lucro Presumido</option></select></label>
            <label>Início<CampoData value={f.dataInicio || ""} onChange={(e) => setF({ ...f, dataInicio: e.target.value })} className={campo} /></label>
            <label>% do sócio ostensivo<input className={campo} inputMode="decimal" value={f.pctOst || ""} onChange={(e) => setF({ ...f, pctOst: e.target.value })} /></label>
            <label>Objeto<input className={campo} value={f.objeto || ""} onChange={(e) => setF({ ...f, objeto: e.target.value })} /></label>
          </div>
          <p className="mt-2 font-bold">Sócios participantes</p>
          {f.participantes.map((p: any, i: number) => <div key={i} className="mt-1 grid gap-1 sm:grid-cols-3"><input className={campo} placeholder="Nome" value={p.nome || ""} onChange={(e) => setF({ ...f, participantes: f.participantes.map((x: any, j: number) => (j === i ? { ...x, nome: e.target.value } : x)) })} /><input className={campo} placeholder="CPF/CNPJ" value={p.documento || ""} onChange={(e) => setF({ ...f, participantes: f.participantes.map((x: any, j: number) => (j === i ? { ...x, documento: e.target.value } : x)) })} /><input className={campo} placeholder="%" value={p.pct || ""} onChange={(e) => setF({ ...f, participantes: f.participantes.map((x: any, j: number) => (j === i ? { ...x, pct: e.target.value } : x)) })} /></div>)}
          <button type="button" className={`${botao} mt-1 border-slate-300`} onClick={() => setF({ ...f, participantes: [...f.participantes, {}] })}>+ sócio participante</button>
          <button type="button" data-campo="scp-salvar" onClick={() => void abrirScp()} className={`${botao} ml-2 mt-1 border-blue-700 bg-blue-700 text-white`}>Abrir SCP</button>
        </details>
      )}
      <p className="text-[11px] text-slate-600">{dados?.fonte}</p>
      {msg && <p className="text-slate-700">{msg}</p>}
    </div>
  );
};
