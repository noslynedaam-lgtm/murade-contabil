// Gestão contábil › Orçamento (previsto x realizado), Moeda estrangeira (PTAX) e Consolidação do grupo.
// Cartões e tabelas com rolagem lateral (bons no celular). Lançamentos que estas telas preparam ficam PENDENTES DE APROVAÇÃO.
// Excluir é uma operação (ou um grupo) por vez, com duas confirmações. A Murad faz tudo isto por voz/texto.
import { NOME_ASSISTENTE } from "../utils/marca";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ContaPlano, EmpresaDados, MetodoRota, RotaEscrituracao } from "../types";
import { useExclusaoDuasEtapas } from "./ConfirmaExclusaoDuasEtapas";
import { MESES, nomeMes, pctTexto } from "../utils/orcamento";
import { MOEDAS_COMUNS, taxaTexto } from "../utils/moedaEstrangeira";

const reais = (c: number | null | undefined) => (c === null || c === undefined ? "—" : (Number(c) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const br = (d?: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const campo = "mt-1 w-full rounded border border-slate-300 px-2 py-2 text-xs";
const botao = "rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50";
const azul = `${botao} border-blue-700 bg-blue-700 text-white`;
const claro = `${botao} border-slate-300 bg-white text-slate-700`;
const mesAtual = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
const mesAnterior = (c: string) => { const [a, m] = c.split("-").map(Number); return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`; };

async function api(metodo: MetodoRota, url: string, corpo?: unknown): Promise<{ ok: boolean; corpo: any }> {
  try {
    const r = await fetch(url, { method: metodo, credentials: "include", cache: "no-store", headers: { Accept: "application/json", ...(metodo === "POST" ? { "Content-Type": "application/json" } : {}) }, ...(metodo === "POST" ? { body: JSON.stringify(corpo ?? {}) } : {}) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok && j?.sucesso !== false, corpo: j };
  } catch { return { ok: false, corpo: { motivo: "Sem conexão com o servidor." } }; }
}
function abrirRelatorio(html: string, nome: string): string {
  const w = window.open("", "_blank");
  if (w) { w.document.write(html); w.document.close(); return ""; }
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = nome; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "O navegador bloqueou a janela; baixei o relatório (.html). Abra e use Imprimir → Salvar como PDF.";
}
const Aviso: React.FC<{ lista?: any[] }> = ({ lista }) => (lista?.length ? (
  <ul className="space-y-1">{lista.slice(0, 12).map((a: any, i: number) => <li key={i} className={`rounded border p-2 ${a.nivel === "urgente" ? "border-rose-300 bg-rose-50 text-rose-900" : a.nivel === "atencao" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-sky-200 bg-sky-50 text-sky-900"}`}>{a.texto}</li>)}</ul>
) : null);
const Msg: React.FC<{ texto: string }> = ({ texto }) => (texto ? <p role="status" className="rounded border border-slate-300 bg-slate-50 p-2 text-slate-800">{texto}</p> : null);

interface Props { empresa: EmpresaDados; contas: ContaPlano[]; onRota: RotaEscrituracao; podeGravar: boolean }

// ================================================================================================ ORÇAMENTO
export const OrcamentoPainel: React.FC<Props> = ({ empresa, contas, onRota, podeGravar }) => {
  const [ano, setAno] = useState(Number(mesAtual().slice(0, 4)));
  const [mes, setMes] = useState(mesAnterior(mesAtual()).slice(5));
  const [d, setD] = useState<any>(null); const [msg, setMsg] = useState(""); const [ajuste, setAjuste] = useState("");
  const [ed, setEd] = useState<{ conta: string; meses: string[]; valor: string; ajusteConta: string }>({ conta: "", meses: [], valor: "", ajusteConta: "" });
  const carregar = useCallback(async () => { const r = await onRota("GET", `orcamento?ano=${ano}&mes=${mes}`); setD(r.ok ? r.corpo : null); if (!r.ok) setMsg(String(r.corpo?.motivo || "")); }, [onRota, ano, mes]);
  useEffect(() => { void carregar(); }, [carregar, empresa.cnpj]);
  const montar = async (refazer: boolean) => { const r = await onRota("POST", "orcamento/montar", { ano, ajusteGeralPct: ajuste, refazer }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) await carregar(); };
  const ajustar = async (corpo: Record<string, unknown>) => { const r = await onRota("POST", "orcamento/ajustar", { ano, ...corpo }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) await carregar(); };
  const relatorio = async (whats: boolean) => {
    const r = await onRota("GET", `orcamento/relatorio?ano=${ano}&mes=${mes}`); if (!r.ok) return setMsg(String(r.corpo?.motivo || ""));
    if (whats) { window.open(r.corpo.whatsapp, "_blank", "noopener"); if (!r.corpo.numeroCadastrado) setMsg("A empresa não tem WhatsApp cadastrado: escolha o contato no WhatsApp (ou cadastre o número em Cadastro de Empresa)."); }
    else setMsg(abrirRelatorio(r.corpo.html, r.corpo.nomeArquivo));
  };
  const o = d?.orcamento; const c = d?.comparacao;
  const linhaTot = (rot: string, t: any) => <tr className="bg-slate-50 font-bold"><td className="p-1">{rot}</td><td className="p-1 text-right">{reais(t.previstoMes)}</td><td className="p-1 text-right">{reais(t.realizadoMes)}</td><td className="p-1 text-right">{reais(t.previstoAcum)}</td><td className="p-1 text-right">{reais(t.realizadoAcum)}</td><td /></tr>;
  return (
    <section data-campo="gestao-orcamento" className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xs">
      <h3 className="text-sm font-bold text-slate-900">Orçamento (previsto x realizado)</h3>
      <p className="text-slate-600">A {NOME_ASSISTENTE} monta o orçamento do ano pelo realizado dos últimos 12 meses (lançamentos aprovados), mês a mês. Você ajusta em % (geral ou por conta) ou digita o valor de uma conta num mês — o que você digitar nunca é recalculado. O robô monta sozinho o orçamento do ano (e, de novembro em diante, o do ano seguinte) e compara todo mês, avisando os desvios relevantes. Ferramenta gerencial (não é obrigação legal).</p>
      <Aviso lista={d?.avisos} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="font-semibold">Ano<input data-campo="orcamento-ano" type="number" className={campo} value={ano} onChange={(e) => setAno(Number(e.target.value) || ano)} /></label>
        <label className="font-semibold">Mês da comparação<select data-campo="orcamento-mes" className={campo} value={mes} onChange={(e) => setMes(e.target.value)}>{MESES.map((m) => <option key={m} value={m}>{nomeMes(m)}</option>)}</select></label>
        <label className="font-semibold">Ajuste geral (%)<input data-campo="orcamento-ajuste" className={campo} placeholder="ex.: 5" value={ajuste} onChange={(e) => setAjuste(e.target.value)} /></label>
        {!o && <button type="button" data-campo="orcamento-montar" className={azul} disabled={!podeGravar} onClick={() => void montar(false)}>Montar orçamento de {ano} ({NOME_ASSISTENTE})</button>}
        {o && <button type="button" data-campo="orcamento-refazer" className={claro} disabled={!podeGravar} onClick={() => void montar(true)}>Refazer pelo realizado</button>}
        {o && ajuste && <button type="button" className={claro} disabled={!podeGravar} onClick={() => void ajustar({ ajusteGeralPct: ajuste })}>Aplicar ajuste geral</button>}
        {o && o.situacao !== "aprovado" && <button type="button" data-campo="orcamento-aprovar" className={claro} disabled={!podeGravar} onClick={() => void ajustar({ aprovar: true })}>Aprovar orçamento</button>}
        {o && <button type="button" data-campo="orcamento-pdf" className={claro} onClick={() => void relatorio(false)}>Imprimir / PDF</button>}
        {o && <button type="button" data-campo="orcamento-whatsapp" className={`${botao} border-emerald-700 bg-emerald-700 text-white`} onClick={() => void relatorio(true)}>Enviar pelo WhatsApp</button>}
      </div>
      <Msg texto={msg} />
      {!o && d && <p className="rounded border border-slate-200 bg-slate-50 p-2">Ainda não há orçamento de {ano}. Base sugerida: os 12 meses até {String(d.baseSugerida || "").split("-").reverse().join("/")}.{d.anos?.length ? ` Anos com orçamento: ${d.anos.join(", ")}.` : ""}</p>}
      {o && c && (
        <>
          <p className="text-slate-600">Orçamento {o.situacao === "aprovado" ? "aprovado" : "proposto"} · base {br(o.baseDe + "-01").slice(3)} a {br(o.baseAte + "-01").slice(3)} · ajuste geral {pctTexto(o.ajusteGeralBp)} · desvio relevante a partir de {pctTexto(o.limiteDesvioBp).replace("+", "")} e {reais(o.valorMinimoDesvioCentavos)}.</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">
            <thead><tr className="border-b text-left"><th className="p-1">Conta</th><th className="p-1 text-right">Previsto {nomeMes(c.mes)}</th><th className="p-1 text-right">Realizado {nomeMes(c.mes)}</th><th className="p-1 text-right">Previsto acum.</th><th className="p-1 text-right">Realizado acum.</th><th className="p-1 text-right">Desvio acum.</th></tr></thead>
            <tbody>
              {linhaTot("Receitas", c.totais.receitas)}{linhaTot("Custos e despesas", c.totais.despesas)}{linhaTot("Resultado", c.totais.resultado)}
              {c.linhas.map((x: any) => <tr key={x.conta} className={`border-b ${x.relevanteAcum && !x.favoravelAcum ? "bg-rose-50" : ""}`}><td className="p-1"><button type="button" className="text-left text-blue-800 underline" onClick={() => setEd({ ...ed, conta: x.conta })}>{x.conta} {x.descricao}</button> <span className="text-slate-500">({x.grupo === "receita" ? "receita" : "despesa"})</span></td><td className="p-1 text-right">{reais(x.previstoMes)}</td><td className="p-1 text-right">{reais(x.realizadoMes)}</td><td className="p-1 text-right">{reais(x.previstoAcum)}</td><td className="p-1 text-right">{reais(x.realizadoAcum)}</td><td className={`p-1 text-right ${x.favoravelAcum ? "text-emerald-700" : "text-rose-700"}`}>{pctTexto(x.desvioAcumBp)}</td></tr>)}
            </tbody>
          </table></div>
          <details data-campo="orcamento-mes-a-mes" className="rounded-lg border border-slate-200 p-2"><summary className="cursor-pointer font-bold text-blue-800">Orçamento mês a mês (previsto)</summary>
            <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[900px] border-collapse"><thead><tr className="border-b text-left"><th className="p-1">Conta</th>{MESES.map((m) => <th key={m} className="p-1 text-right">{nomeMes(m)}</th>)}<th className="p-1 text-right">Ajuste</th></tr></thead>
              <tbody>{o.linhas.map((l: any) => <tr key={l.conta} className="border-b"><td className="p-1">{l.conta} {l.descricao}</td>{MESES.map((m) => <td key={m} className={`p-1 text-right ${l.editados?.[m] ? "font-bold text-blue-800" : ""}`} title={l.editados?.[m] ? "Digitado por você" : `Base: ${reais(l.base?.[m])}`}>{reais(l.valores?.[m])}</td>)}<td className="p-1 text-right">{l.ajusteBp !== undefined ? pctTexto(l.ajusteBp) : "geral"}</td></tr>)}</tbody></table></div>
            <p className="mt-1 text-slate-500">Em azul: valor digitado por você (não é recalculado).</p>
          </details>
          <div data-campo="orcamento-editar" className="grid gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-4">
            <label className="font-semibold sm:col-span-2">Conta<select className={campo} value={ed.conta} onChange={(e) => setEd({ ...ed, conta: e.target.value })}><option value="">Escolha…</option>{o.linhas.map((l: any) => <option key={l.conta} value={l.conta}>{l.conta} {l.descricao}</option>)}</select></label>
            <label className="font-semibold">Ajuste da conta (%)<input className={campo} placeholder="ex.: 10" value={ed.ajusteConta} onChange={(e) => setEd({ ...ed, ajusteConta: e.target.value })} /></label>
            <label className="font-semibold">Valor (R$) nos meses marcados<input className={campo} placeholder="ex.: 3.000,00" value={ed.valor} onChange={(e) => setEd({ ...ed, valor: e.target.value })} /></label>
            <div className="flex flex-wrap gap-1 sm:col-span-4">{MESES.map((m) => <label key={m} className={`cursor-pointer rounded border px-2 py-1 ${ed.meses.includes(m) ? "border-blue-700 bg-blue-50" : "border-slate-300"}`}><input type="checkbox" className="mr-1" checked={ed.meses.includes(m)} onChange={(e) => setEd({ ...ed, meses: e.target.checked ? [...ed.meses, m] : ed.meses.filter((x) => x !== m) })} />{nomeMes(m)}</label>)}</div>
            <div className="flex flex-wrap gap-2 sm:col-span-4">
              <button type="button" className={azul} disabled={!podeGravar || !ed.conta || (!ed.ajusteConta && !(ed.valor && ed.meses.length))} onClick={() => void ajustar({ conta: ed.conta, ...(ed.ajusteConta ? { ajusteContaPct: ed.ajusteConta } : {}), ...(ed.valor && ed.meses.length ? { valor: ed.valor, meses: ed.meses } : {}) })}>Gravar ajuste da conta</button>
              <button type="button" className={claro} disabled={!podeGravar || !ed.conta} onClick={() => void ajustar({ conta: ed.conta, ajusteContaPct: null, limparDigitado: true, meses: ed.meses })}>Voltar ao cálculo da {NOME_ASSISTENTE}</button>
            </div>
          </div>
        </>
      )}
    </section>
  );
};

// ================================================================================================ MOEDA ESTRANGEIRA
export const MoedaEstrangeiraPainel: React.FC<Props> = ({ empresa, contas, onRota, podeGravar }) => {
  const { pedir, dialogo } = useExclusaoDuasEtapas();
  const [d, setD] = useState<any>(null); const [msg, setMsg] = useState("");
  const [f, setF] = useState<Record<string, string>>({ tipo: "direito", moeda: "USD" });
  const [liq, setLiq] = useState<Record<string, Record<string, string>>>({});
  const analiticas = useMemo(() => contas.filter((c) => c.tipo === "analitica"), [contas]);
  const carregar = useCallback(async () => { const r = await onRota("GET", "moeda"); setD(r.ok ? r.corpo : null); if (!r.ok) setMsg(String(r.corpo?.motivo || "")); }, [onRota]);
  useEffect(() => { void carregar(); }, [carregar, empresa.cnpj]);
  const seletorConta = (valor: string, mudar: (v: string) => void, rotulo: string, chave: string) => <label className="font-semibold">{rotulo}<select data-campo={chave} className={campo} value={valor} onChange={(e) => mudar(e.target.value)}><option value="">—</option>{analiticas.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} {c.descricao}</option>)}</select></label>;
  const buscarPtax = async () => { if (!f.data) return setMsg("Informe a data primeiro."); const r = await api("GET", `/api/contabil/ptax?moeda=${f.moeda}&data=${f.data}`); if (!r.ok) return setMsg(String(r.corpo?.motivo || "")); setF({ ...f, taxa: f.tipo === "obrigacao" ? r.corpo.venda : r.corpo.compra }); setMsg(`PTAX ${f.moeda} de ${br(r.corpo.cotacao.data)}: compra ${r.corpo.compra}, venda ${r.corpo.venda}. ${r.corpo.observacao || ""}`); };
  const gravar = async () => { const r = await onRota("POST", "moeda/operacoes", f); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { setF({ tipo: f.tipo, moeda: f.moeda }); await carregar(); } };
  const config = async (corpo: Record<string, unknown>) => { const r = await onRota("POST", "moeda/config", corpo); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) await carregar(); };
  const liquidar = async (id: string) => { const l = liq[id] || {}; const r = await onRota("POST", `moeda/operacoes/${encodeURIComponent(id)}/liquidacao`, { data: l.data, valorMoeda: l.valor, taxa: l.taxa }); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { setLiq({ ...liq, [id]: {} }); await carregar(); } };
  const fechamento = async () => { const r = await onRota("POST", "moeda/fechamento", {}); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); await carregar(); };
  const excluir = async (op: any) => { if (await pedir({ titulo: "Excluir esta operação em moeda estrangeira?", oQue: `${op.descricao} — ${(op.valorMoeda / 100).toFixed(2)} ${op.moeda} em ${br(op.data)}`, consequencias: ["Só esta operação sai do controle.", "Os lançamentos já gravados no Diário continuam; os pendentes você rejeita em Aprovar lançamentos."], rotuloFinal: "Sim, excluir" })) { const r = await onRota("DELETE", `moeda/operacoes/${encodeURIComponent(op.id)}`); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); await carregar(); } };
  const cfg = d?.config || {};
  return (
    <section data-campo="gestao-moeda" className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xs">
      {dialogo}
      <h3 className="text-sm font-bold text-slate-900">Moeda estrangeira (PTAX)</h3>
      <p className="text-slate-600">Direitos (venda/exportação, cliente no exterior) e obrigações (compra/importação, fornecedor ou empréstimo no exterior) convertidos pela PTAX do Banco Central da data — o robô busca a PTAX sozinho, todo dia (API pública e gratuita). No fim de cada mês o saldo em aberto é convertido pela PTAX de fechamento e a diferença vira variação cambial, pronta para aprovar.</p>
      <div className="flex flex-wrap gap-2">{Object.entries(d?.ultimasCotacoes || {}).map(([m, c]: any) => <span key={m} className="rounded border border-slate-200 bg-slate-50 px-2 py-1">{m}: {c ? `compra ${taxaTexto(c.compra4)} · venda ${taxaTexto(c.venda4)} (${br(c.data)})` : "sem PTAX guardada ainda"}</span>)}</div>
      <Aviso lista={d?.avisos} />
      <Msg texto={msg} />
      <h4 className="font-bold">Variação cambial</h4>
      <div data-campo="moeda-config" className="grid gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-3">
        <label className="font-semibold">Regime fiscal da variação cambial<select data-campo="moeda-regime" className={campo} value={cfg.regimeFiscal || "caixa"} disabled={!podeGravar} onChange={(e) => void config({ regimeFiscal: e.target.value })}><option value="caixa">Caixa — tributa na liquidação (regra da lei)</option><option value="competencia">Competência — tributa todo mês (opção)</option></select></label>
        {seletorConta(cfg.contaVariacaoAtiva || "", (v) => void config({ contaVariacaoAtiva: v }), "Conta de variação cambial ATIVA (receita financeira)", "moeda-conta-ativa")}
        {seletorConta(cfg.contaVariacaoPassiva || "", (v) => void config({ contaVariacaoPassiva: v }), "Conta de variação cambial PASSIVA (despesa financeira)", "moeda-conta-passiva")}
        <p className="text-slate-500 sm:col-span-3">A contabilidade reconhece a variação todo mês (CPC 02). Para os tributos, a regra é o regime de caixa (MP 2.158-35/2001, art. 30); a opção pela competência vale o ano todo e é feita em janeiro; mudar no ano só se o dólar variar mais de 10% no mês (Decreto 8.451/2015).</p>
        <button type="button" data-campo="moeda-fechamento" className={`${azul} sm:col-span-3`} disabled={!podeGravar} onClick={() => void fechamento()}>Fazer a variação cambial agora (prepara para aprovação)</button>
      </div>
      <details data-campo="moeda-nova" className="rounded-lg border border-slate-200 p-2" open={!d?.operacoes?.length}><summary className="cursor-pointer font-bold text-blue-800">+ Nova operação em moeda estrangeira</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="font-semibold">Tipo<select className={campo} value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="direito">Direito (a receber)</option><option value="obrigacao">Obrigação (a pagar)</option></select></label>
          <label className="font-semibold">Moeda<select className={campo} value={f.moeda} onChange={(e) => setF({ ...f, moeda: e.target.value })}>{Object.entries(MOEDAS_COMUNS).map(([k, v]) => <option key={k} value={k}>{k} — {v}</option>)}</select></label>
          <label className="font-semibold">Data<input type="date" className={campo} value={f.data || ""} onChange={(e) => setF({ ...f, data: e.target.value })} /></label>
          <label className="font-semibold sm:col-span-2">Descrição<input className={campo} placeholder="ex.: Exportação NF 123 — cliente EUA" value={f.descricao || ""} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></label>
          <label className="font-semibold">Valor em {f.moeda}<input className={campo} placeholder="ex.: 10.000,00" value={f.valorMoeda || ""} onChange={(e) => setF({ ...f, valorMoeda: e.target.value })} /></label>
          {seletorConta(f.contaPatrimonial || "", (v) => setF({ ...f, contaPatrimonial: v }), f.tipo === "direito" ? "Conta do direito (ex.: clientes no exterior)" : "Conta da obrigação (ex.: fornecedores no exterior)", "moeda-conta-patrimonial")}
          {seletorConta(f.contaContrapartida || "", (v) => setF({ ...f, contaContrapartida: v }), "Contrapartida (opcional: já prepara o lançamento)", "moeda-contrapartida")}
          <label className="font-semibold">Taxa (vazio = PTAX)<span className="flex gap-1"><input className={campo} placeholder="ex.: 5,4321" value={f.taxa || ""} onChange={(e) => setF({ ...f, taxa: e.target.value })} /><button type="button" className={`${claro} mt-1`} onClick={() => void buscarPtax()}>PTAX</button></span></label>
          <button type="button" data-campo="moeda-gravar" className={`${azul} sm:col-span-3`} disabled={!podeGravar} onClick={() => void gravar()}>Gravar operação</button>
        </div>
      </details>
      <div className="space-y-2">{(d?.operacoes || []).map((op: any) => (
        <details key={op.id} className="rounded-lg border border-slate-200 p-2">
          <summary className="cursor-pointer"><strong>{op.descricao}</strong> · {op.tipo === "direito" ? "a receber" : "a pagar"} · {(op.valorMoeda / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} {op.moeda} em {br(op.data)} × {taxaTexto(op.taxa4)} = {reais(op.valorReaisInicial)} · saldo {(op.saldoMoeda / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} {op.moeda} ({reais(op.saldoReais)}){op.pendencias?.length ? <span className="ml-1 font-bold text-rose-700">· pendência</span> : null}</summary>
          {op.pendencias?.length ? <ul className="mt-1 list-disc pl-4 text-rose-800">{op.pendencias.map((p: string) => <li key={p}>{p}</li>)}</ul> : null}
          <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[560px] border-collapse"><thead><tr className="border-b text-left"><th className="p-1">Mês</th><th className="p-1 text-right">PTAX fechamento</th><th className="p-1 text-right">Variação (contábil)</th><th className="p-1 text-right">Tributável ativa</th><th className="p-1 text-right">Dedutível passiva</th></tr></thead>
            <tbody>{(op.meses || []).map((m: any) => <tr key={m.competencia} className="border-b"><td className="p-1">{m.competencia.slice(5)}/{m.competencia.slice(0, 4)}</td><td className="p-1 text-right">{m.taxaFechamento || "—"}{m.taxaData ? ` (${br(m.taxaData)})` : ""}</td><td className={`p-1 text-right ${m.contabil >= 0 ? "" : "text-rose-700"}`}>{reais(m.contabil)}</td><td className="p-1 text-right">{reais(m.fiscal.ativa)}</td><td className="p-1 text-right">{reais(m.fiscal.passiva)}</td></tr>)}</tbody></table></div>
          {op.liquidacoes?.length ? <p className="mt-1">Liquidações: {op.liquidacoes.map((l: any) => `${br(l.data)} ${(l.valorMoeda / 100).toFixed(2).replace(".", ",")} × ${taxaTexto(l.taxa4)}`).join("; ")}</p> : null}
          {op.saldoMoeda > 0 && <div className="mt-2 grid gap-2 sm:grid-cols-4">
            <label className="font-semibold">Data do {op.tipo === "direito" ? "recebimento" : "pagamento"}<input type="date" className={campo} value={liq[op.id]?.data || ""} onChange={(e) => setLiq({ ...liq, [op.id]: { ...(liq[op.id] || {}), data: e.target.value } })} /></label>
            <label className="font-semibold">Valor em {op.moeda}<input className={campo} value={liq[op.id]?.valor || ""} onChange={(e) => setLiq({ ...liq, [op.id]: { ...(liq[op.id] || {}), valor: e.target.value } })} /></label>
            <label className="font-semibold">Taxa (vazio = PTAX)<input className={campo} value={liq[op.id]?.taxa || ""} onChange={(e) => setLiq({ ...liq, [op.id]: { ...(liq[op.id] || {}), taxa: e.target.value } })} /></label>
            <button type="button" className={`${azul} mt-4`} disabled={!podeGravar} onClick={() => void liquidar(op.id)}>Registrar {op.tipo === "direito" ? "recebimento" : "pagamento"}</button>
          </div>}
          <button type="button" className={`${botao} mt-2 border-red-300 text-red-700`} disabled={!podeGravar} onClick={() => void excluir(op)}>Excluir esta operação</button>
        </details>
      ))}</div>
      <details className="text-[11px] text-slate-600"><summary>Regras e o que ainda está a confirmar</summary><p className="mt-1">{d?.fonte}</p><ul className="list-disc pl-4">{(d?.aConfirmar || []).map((t: string) => <li key={t}>{t}</li>)}</ul></details>
    </section>
  );
};

// ================================================================================================ BLOCO K DA ECD
const EVENTOS_K: Array<[number, string]> = [[1, "Aquisição"], [2, "Alienação"], [3, "Fusão"], [4, "Cisão parcial"], [5, "Cisão total"], [6, "Incorporação"], [7, "Extinção"], [8, "Constituição"]];
/** Quadro do Bloco K dentro da Consolidação do grupo: monta sozinho ao abrir, mapeia o que é seguro e mostra só o que falta. */
export const BlocoKQuadro: React.FC<{ grupoId: string; podeGravar: boolean; nomeEmp: (c: string) => string; empresasGrupo: string[]; temLnr: boolean; onGravado?: () => void }> = ({ grupoId, podeGravar, nomeEmp, empresasGrupo, temLnr, onGravado }) => {
  const [ano, setAno] = useState(Number(mesAtual().slice(0, 4)) - 1);
  const [d, setD] = useState<any>(null); const [msg, setMsg] = useState(""); const [esc, setEsc] = useState<Record<string, string>>({});
  const [ev, setEv] = useState<any>({ cnpj: "", evento: "1", data: "", participante: "", condicao: "2", percentual: "100" });
  const autoFeito = React.useRef("");
  const gerar = useCallback(async () => {
    const r = await api("GET", `/api/contabil/grupos/${encodeURIComponent(grupoId)}/bloco-k?ano=${ano}`);
    if (!r.ok) { setMsg(String(r.corpo?.motivo || "Não foi possível montar o Bloco K.")); return null; }
    setD(r.corpo); return r.corpo;
  }, [grupoId, ano]);
  const mapear = useCallback(async (corpo: any, silencioso = false) => {
    const r = await api("POST", `/api/contabil/grupos/${encodeURIComponent(grupoId)}/bloco-k/mapear`, corpo);
    if (!silencioso || !r.ok) setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || ""));
    if (r.ok) { onGravado?.(); await gerar(); }
    return r;
  }, [grupoId, gerar, onGravado]);
  useEffect(() => {
    void (async () => {
      const x = await gerar();
      // automático: ao abrir, aplica só as sugestões seguras (nunca troca o que já está mapeado)
      if (x && podeGravar && autoFeito.current !== grupoId && x.resultado?.semMapeamento?.some((c: any) => c.sugestao)) {
        autoFeito.current = grupoId; const r = await mapear({ automatico: true }, true);
        if (r.ok) setMsg(`Mapeei sozinha o que tinha correspondente certo: ${String(r.corpo?.mensagem || "")}`);
      }
    })();
  }, [gerar, mapear, podeGravar, grupoId]);
  const baixar = () => {
    const linhas: string[] | null = d?.resultado?.linhas; if (!linhas) return;
    const url = URL.createObjectURL(new Blob([linhas.join("\r\n") + "\r\n"], { type: "text/plain;charset=utf-8" })); const a = document.createElement("a"); a.href = url; a.download = d.nomeArquivo || "bloco-k.txt"; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const r = d?.resultado; const cons: Array<{ codigo: string; descricao: string }> = d?.contasConsolidadas || []; const cfg = d?.config || {};
  const opcoes = cons.map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} {x.descricao}</option>);
  const precisaNc = r?.erros?.some((e: string) => /não controladores/.test(e)) || !!cfg.contaNaoControladores;
  return (
    <div data-campo="consolidacao-blocok" className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-2">
      <h4 className="font-bold text-indigo-900">Bloco K da ECD (escrituração consolidada)</h4>
      <p className="text-slate-600">Vai dentro da ECD da controladora. O sistema monta sozinho pela consolidação deste grupo: plano consolidado = plano da controladora, contas das outras empresas mapeadas para ele, saldos de 31/12 somados, eliminações e conferência pelas regras do leiaute. Com "Pronto", gere a ECD da controladora em Livros Fiscais &amp; ECD › Gerar arquivo ECD: o Bloco K entra sozinho.</p>
      <Msg texto={msg} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="font-semibold">Ano da ECD<input data-campo="consolidacao-blocok-ano" type="number" min="2000" max="2100" className={campo} value={ano} onChange={(e) => setAno(Number(e.target.value) || ano)} /></label>
        <button type="button" data-campo="consolidacao-blocok-gerar" className={azul} onClick={() => void gerar()}>Gerar Bloco K</button>
        <button type="button" data-campo="consolidacao-blocok-mapear" className={claro} disabled={!podeGravar} onClick={() => void mapear({ automatico: true })}>Mapear automático</button>
        {r?.ok && <button type="button" data-campo="consolidacao-blocok-baixar" className={claro} onClick={baixar}>Baixar só o Bloco K (conferir)</button>}
      </div>
      {d?.grupo && !d.grupo.consolidado && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-950">Este grupo não tem investimento da controladora nas outras empresas (mesmo dono). O Bloco K é da controladora obrigada às demonstrações consolidadas (Lei 6.404/1976, arts. 249 e 275). Se for o caso, informe a conta de investimento de cada empresa acima.</p>}
      {r?.ok && <p role="status" className="rounded bg-emerald-100 p-2 text-emerald-950"><strong>Pronto:</strong> {r.resumo.linhas} linhas · {r.resumo.empresas} empresas · {r.resumo.contasK300} contas com saldo · {r.resumo.eliminacoes} eliminação(ões) · eliminado {reais(r.resumo.totalEliminado)}. Entra sozinho na ECD da controladora.</p>}
      {r && !r.ok && r.erros.length > 0 && <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-2 text-rose-900"><p className="font-bold">Falta para o Bloco K ficar pronto:</p><ul className="list-disc pl-4">{r.erros.slice(0, 12).map((e: string) => <li key={e}>{e}</li>)}</ul></div>}
      {r?.avisos?.length ? <ul className="list-disc pl-4 text-amber-900">{r.avisos.slice(0, 10).map((a: string) => <li key={a}>{a}</li>)}</ul> : null}
      {r?.semMapeamento?.length > 0 && (
        <div className="overflow-x-auto"><p className="font-semibold">Contas com saldo sem lugar no plano consolidado ({r.semMapeamento.length}) — escolha a conta da controladora e clique Usar:</p>
          <table className="w-full border-collapse"><tbody>{r.semMapeamento.slice(0, 40).map((c: any) => { const k = `${c.cnpj}|${c.conta}`; const v = esc[k] ?? c.sugestao?.conta ?? ""; return (
            <tr key={k} className="border-b"><td className="p-1">{c.nome}<br /><strong>{c.conta}</strong> {c.descricao} <span className="text-slate-500">({reais(Math.abs(c.saldo))})</span></td>
              <td className="p-1"><select className={campo} value={v} onChange={(e) => setEsc({ ...esc, [k]: e.target.value })}><option value="">Escolha…</option>{opcoes}</select>{c.sugestao ? <span className="text-[10px] text-slate-500">sugestão: {c.sugestao.motivo}</span> : null}</td>
              <td className="p-1"><button type="button" className={claro} disabled={!podeGravar || !v} onClick={() => void mapear({ cnpj: c.cnpj, conta: c.conta, destino: v })}>Usar</button></td></tr>); })}</tbody></table>
          {r.semMapeamento.length > 40 && <p className="text-slate-500">E mais {r.semMapeamento.length - 40}; resolva estas primeiro.</p>}
        </div>
      )}
      {precisaNc && <label className="block font-semibold">Conta do PL consolidado para os não controladores<select className={campo} value={cfg.contaNaoControladores || ""} disabled={!podeGravar} onChange={(e) => void mapear({ contaNaoControladores: e.target.value })}><option value="">Escolha…</option>{opcoes}</select></label>}
      {temLnr && <div className="grid gap-2 sm:grid-cols-3"><p className="font-semibold sm:col-span-3">Lucro não realizado nos estoques (informado na configuração do grupo)</p>
        <label className="font-semibold">Empresa com o estoque<select className={campo} value={cfg.lnr?.cnpj || ""} onChange={(e) => void mapear({ lnr: { ...(cfg.lnr || {}), cnpj: e.target.value } })} disabled={!podeGravar}><option value="">—</option>{empresasGrupo.map((c) => <option key={c} value={c}>{nomeEmp(c)}</option>)}</select></label>
        <label className="font-semibold">Conta de estoque (consolidada)<select className={campo} value={cfg.lnr?.contaEstoque || ""} onChange={(e) => void mapear({ lnr: { ...(cfg.lnr || {}), contaEstoque: e.target.value } })} disabled={!podeGravar}><option value="">—</option>{opcoes}</select></label>
        <label className="font-semibold">Conta de custo (consolidada)<select className={campo} value={cfg.lnr?.contaCusto || ""} onChange={(e) => void mapear({ lnr: { ...(cfg.lnr || {}), contaCusto: e.target.value } })} disabled={!podeGravar}><option value="">—</option>{opcoes}</select></label>
      </div>}
      <details className="rounded border border-slate-200 bg-white p-2"><summary className="cursor-pointer font-semibold">Eventos societários do ano (K110/K115) — opcional ({(cfg.eventos || []).length})</summary>
        <ul className="list-disc pl-4">{(cfg.eventos || []).map((x: any, i: number) => <li key={i}>{nomeEmp(x.cnpj)}: {EVENTOS_K.find((e) => e[0] === x.evento)?.[1]} em {br(x.data)} — {x.participantes.map((p: any) => `${nomeEmp(p.cnpj)} (${p.condicao === 1 ? "sucessora" : p.condicao === 2 ? "adquirente" : "alienante"}, ${(p.percentualBp / 100).toFixed(2)}%)`).join("; ")} <button type="button" className="text-rose-700 underline" disabled={!podeGravar} onClick={() => void mapear({ eventos: (cfg.eventos || []).filter((_: any, j: number) => j !== i) })}>tirar</button></li>)}</ul>
        <div className="mt-1 grid gap-2 sm:grid-cols-3">
          <label className="font-semibold">Empresa do evento<select className={campo} value={ev.cnpj} onChange={(e) => setEv({ ...ev, cnpj: e.target.value })}><option value="">—</option>{empresasGrupo.map((c) => <option key={c} value={c}>{nomeEmp(c)}</option>)}</select></label>
          <label className="font-semibold">Evento<select className={campo} value={ev.evento} onChange={(e) => setEv({ ...ev, evento: e.target.value })}>{EVENTOS_K.map(([n, t]) => <option key={n} value={n}>{n} – {t}</option>)}</select></label>
          <label className="font-semibold">Data<input type="date" className={campo} value={ev.data} onChange={(e) => setEv({ ...ev, data: e.target.value })} /></label>
          <label className="font-semibold">Empresa participante<select className={campo} value={ev.participante} onChange={(e) => setEv({ ...ev, participante: e.target.value })}><option value="">—</option>{empresasGrupo.map((c) => <option key={c} value={c}>{nomeEmp(c)}</option>)}</select></label>
          <label className="font-semibold">Condição<select className={campo} value={ev.condicao} onChange={(e) => setEv({ ...ev, condicao: e.target.value })}><option value="1">1 – Sucessora</option><option value="2">2 – Adquirente</option><option value="3">3 – Alienante</option></select></label>
          <label className="font-semibold">Percentual (%)<input className={campo} value={ev.percentual} onChange={(e) => setEv({ ...ev, percentual: e.target.value })} /></label>
        </div>
        <button type="button" className={`${claro} mt-1`} disabled={!podeGravar || !ev.cnpj || !ev.data || !ev.participante} onClick={() => void mapear({ eventos: [...(cfg.eventos || []), { cnpj: ev.cnpj, evento: Number(ev.evento), data: ev.data, participantes: [{ cnpj: ev.participante, condicao: Number(ev.condicao), percentual: ev.percentual }] }] })}>+ Evento</button>
      </details>
      {r?.k300?.length > 0 && <details className="overflow-x-auto rounded border border-slate-200 bg-white p-2"><summary className="cursor-pointer font-semibold">Saldos consolidados (K300): aglutinado − eliminado = consolidado</summary>
        <table className="w-full border-collapse"><thead><tr className="border-b text-left"><th className="p-1">Conta</th><th className="p-1 text-right">Aglutinado</th><th className="p-1 text-right">Eliminado</th><th className="p-1 text-right">Consolidado</th></tr></thead>
          <tbody>{r.k300.map((x: any) => <tr key={x.conta} className="border-b"><td className="p-1">{x.conta} {x.descricao}</td><td className="p-1 text-right">{reais(x.ag)}</td><td className="p-1 text-right">{x.el ? reais(x.el) : "—"}</td><td className="p-1 text-right font-semibold">{reais(x.cs)}</td></tr>)}</tbody></table>
        <p className="text-[10px] text-slate-500">Devedor positivo, credor negativo.</p></details>}
      {d && <details className="text-[11px] text-slate-600"><summary>Regras do Bloco K e o que está a confirmar</summary><p className="mt-1">{d.fonte}</p><ul className="list-disc pl-4">{(d.aConfirmar || []).map((t: string) => <li key={t}>{t}</li>)}</ul></details>}
    </div>
  );
};

// ================================================================================================ CONSOLIDAÇÃO
export const ConsolidacaoPainel: React.FC<{ podeGravar: boolean }> = ({ podeGravar }) => {
  const { pedir, dialogo } = useExclusaoDuasEtapas();
  const [grupos, setGrupos] = useState<any[]>([]); const [avisos, setAvisos] = useState<any[]>([]); const [fonte, setFonte] = useState(""); const [aConfirmar, setAConfirmar] = useState<string[]>([]);
  const [empresas, setEmpresas] = useState<Array<{ cnpj: string; nome: string }>>([]);
  const [sel, setSel] = useState(""); const [ate, setAte] = useState(mesAnterior(mesAtual()));
  const [res, setRes] = useState<any>(null); const [msg, setMsg] = useState("");
  const [g, setG] = useState<any>({ nome: "", controladora: "", membros: [], intercompanhia: [] });
  const [contasG, setContasG] = useState<Record<string, Array<{ codigo: string; descricao: string }>>>({}); const [sug, setSug] = useState<any[]>([]);
  const carregar = useCallback(async () => {
    const r = await api("GET", "/api/contabil/grupos"); if (r.ok) { setGrupos(r.corpo.grupos || []); setAvisos(r.corpo.avisos || []); setFonte(String(r.corpo.fonte || "")); setAConfirmar(r.corpo.aConfirmar || []); }
    const e = await api("GET", "/api/workspaces"); if (e.ok) setEmpresas((e.corpo.empresas || []).map((x: any) => ({ cnpj: String(x.cnpj || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase(), nome: String(x.razaoSocial || x.nomeFantasia || x.nome || x.cnpj) })));
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  const nomeEmp = (c: string) => empresas.find((e) => e.cnpj === c)?.nome || c;
  const editar = async (id: string) => {
    const x = grupos.find((y) => y.id === id); if (!x) return;
    setG(JSON.parse(JSON.stringify(x))); setSel(id); setRes(null);
    const r = await api("GET", `/api/contabil/grupos/${encodeURIComponent(id)}/sugestoes`); if (r.ok) { setContasG(r.corpo.contas || {}); setSug(r.corpo.sugestoes || []); }
  };
  const consolidar = async () => { if (!sel) return; const r = await api("GET", `/api/contabil/grupos/${encodeURIComponent(sel)}/consolidar?ate=${ate}`); if (!r.ok) return setMsg(String(r.corpo?.motivo || "")); setRes(r.corpo); setMsg(""); };
  const salvar = async () => {
    // o Bloco K tem gravação própria (quadro "Bloco K da ECD"): não manda a cópia antiga para não desfazer o mapeamento
    const { blocoK: _blocoK, ...semBlocoK } = g;
    const corpo = { ...semBlocoK, membros: g.membros.map((m: any) => ({ ...m, ...(m.participacao ? { participacao: m.participacao } : {}) })) };
    const r = await api("POST", "/api/contabil/grupos", corpo); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); if (r.ok) { await carregar(); setSel(r.corpo.grupo.id); setG(r.corpo.grupo); }
  };
  const excluir = async () => { const x = grupos.find((y) => y.id === sel); if (!x) return; if (await pedir({ titulo: "Excluir este grupo?", oQue: x.nome, consequencias: ["Só a configuração da consolidação sai.", "As empresas e os lançamentos continuam como estão."], rotuloFinal: "Sim, excluir" })) { const r = await api("DELETE", `/api/contabil/grupos/${encodeURIComponent(sel)}`); setMsg(String(r.corpo?.mensagem || r.corpo?.motivo || "")); setSel(""); setG({ nome: "", controladora: "", membros: [], intercompanhia: [] }); setRes(null); await carregar(); } };
  const todos: string[] = [...new Set([g.controladora, ...g.membros.map((m: any) => m.cnpj)].filter(Boolean))];
  const contasDe = (cnpj: string) => contasG[cnpj] || [];
  const membro = (cnpj: string) => g.membros.find((m: any) => m.cnpj === cnpj) || { cnpj };
  const setMembro = (cnpj: string, campoNome: string, v: string) => setG({ ...g, membros: [...g.membros.filter((m: any) => m.cnpj !== cnpj), { ...membro(cnpj), [campoNome]: v }] });
  const tr = (r: string, v: number, forte = false) => <tr className={forte ? "bg-slate-50 font-bold" : ""}><td className="p-1">{r}</td><td className="p-1 text-right">{reais(v)}</td></tr>;
  const c = res?.consolidado;
  return (
    <section data-campo="gestao-consolidacao" className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xs">
      {dialogo}
      <h3 className="text-sm font-bold text-slate-900">Consolidação do grupo</h3>
      <p className="text-slate-600">Balanço e DRE consolidados de um grupo de empresas do escritório (CPC 36 (R3)): soma linha a linha, elimina os saldos e os resultados entre as empresas (contas intercompanhia) e o investimento da controladora contra o patrimônio líquido da controlada, e mostra a parte dos não controladores. Sem investimento entre elas (mesmo dono), sai como demonstração combinada gerencial.</p>
      <Aviso lista={avisos} />
      <Msg texto={msg} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="font-semibold">Grupo<select data-campo="consolidacao-grupo" className={campo} value={sel} onChange={(e) => { if (e.target.value) void editar(e.target.value); else { setSel(""); setG({ nome: "", controladora: "", membros: [], intercompanhia: [] }); setRes(null); } }}><option value="">+ Novo grupo</option>{grupos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label className="font-semibold">Balanço em (mês)<input type="month" className={campo} value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        <button type="button" data-campo="consolidacao-consolidar" className={azul} disabled={!sel} onClick={() => void consolidar()}>Consolidar</button>
        {res && <button type="button" data-campo="consolidacao-pdf" className={claro} onClick={() => setMsg(abrirRelatorio(res.html, res.nomeArquivo))}>Imprimir / PDF</button>}
        {res && <button type="button" className={`${botao} border-emerald-700 bg-emerald-700 text-white`} onClick={() => window.open(res.whatsapp, "_blank", "noopener")}>Enviar pelo WhatsApp</button>}
      </div>
      {c && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="overflow-x-auto"><h4 className="font-bold">Balanço {c.tipo === "combinada" ? "combinado" : "consolidado"} — {c.competencia.slice(5)}/{c.competencia.slice(0, 4)}</h4><table className="w-full border-collapse"><tbody>
            {tr("Ativo circulante", c.balanco.ativoCirculante)}{tr("Ativo não circulante", c.balanco.ativoNaoCirculante - c.balanco.diferencaInvestimento)}{c.balanco.diferencaInvestimento ? tr("Diferença do investimento (a conferir)", c.balanco.diferencaInvestimento) : null}{tr("Total do ativo", c.balanco.ativoTotal, true)}
            {tr("Passivo circulante", c.balanco.passivoCirculante)}{tr("Passivo não circulante", c.balanco.passivoNaoCirculante)}{tr("PL dos controladores", c.balanco.plControladores)}{c.balanco.naoControladores ? tr("Não controladores", c.balanco.naoControladores) : null}{tr("Total do passivo e PL", c.balanco.passivoMaisPl, true)}
          </tbody></table></div>
          <div className="overflow-x-auto"><h4 className="font-bold">DRE {c.tipo === "combinada" ? "combinada" : "consolidada"} — {c.de.slice(5)}/{c.de.slice(0, 4)} a {c.competencia.slice(5)}/{c.competencia.slice(0, 4)}</h4><table className="w-full border-collapse"><tbody>
            {tr("Receita líquida", c.dre.receitaLiquida, true)}{tr("(−) Custos", -c.dre.custos)}{tr("Lucro bruto", c.dre.lucroBruto, true)}{tr("(−) Despesas", -(c.dre.despesas + c.dre.depreciacao))}{tr("Resultado financeiro e outras", c.dre.resultadoFinanceiro + c.dre.outrasReceitas)}{tr("(−) IRPJ e CSLL", -c.dre.tributosLucro)}{tr("Lucro líquido", c.dre.lucroLiquido, true)}{c.dre.atribuidoNaoControladores ? <>{tr("Controladores", c.dre.atribuidoControladores)}{tr("Não controladores", c.dre.atribuidoNaoControladores)}</> : null}
          </tbody></table></div>
          <div className="md:col-span-2"><h4 className="font-bold">Eliminações</h4>{c.eliminacoes.length ? <ul className="list-disc pl-4">{c.eliminacoes.map((e: any, i: number) => <li key={i}>{e.descricao}: {reais(e.valorCentavos)}{e.divergenciaCentavos ? <strong className="text-rose-700"> · diferença a conciliar {reais(e.divergenciaCentavos)}</strong> : null}<br /><span className="text-slate-500">{e.detalhe}</span></li>)}</ul> : <p>Nenhuma conta intercompanhia informada.</p>}
            {c.avisos.length ? <ul className="mt-2 list-disc pl-4 text-amber-900">{c.avisos.map((a: string) => <li key={a}>{a}</li>)}</ul> : null}</div>
        </div>
      )}
      {sel && <BlocoKQuadro key={sel} grupoId={sel} podeGravar={podeGravar} nomeEmp={nomeEmp} empresasGrupo={todos} temLnr={Boolean(grupos.find((y) => y.id === sel)?.lucroNaoRealizadoCentavos)} onGravado={() => void carregar()} />}
      <details data-campo="consolidacao-config" className="rounded-lg border border-slate-200 p-2" open={!sel}><summary className="cursor-pointer font-bold text-blue-800">{sel ? "Empresas e contas intercompanhia do grupo" : "Criar grupo"}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="font-semibold">Nome do grupo<input className={campo} value={g.nome} onChange={(e) => setG({ ...g, nome: e.target.value })} /></label>
          <label className="font-semibold">Controladora (ou empresa principal)<select className={campo} value={g.controladora} onChange={(e) => setG({ ...g, controladora: e.target.value })}><option value="">Escolha…</option>{empresas.map((e) => <option key={e.cnpj} value={e.cnpj}>{e.nome} ({e.cnpj})</option>)}</select></label>
        </div>
        <p className="mt-2 font-semibold">Empresas do grupo</p>
        <div className="flex flex-wrap gap-1">{empresas.filter((e) => e.cnpj !== g.controladora).map((e) => { const dentro = g.membros.some((m: any) => m.cnpj === e.cnpj); return <label key={e.cnpj} className={`cursor-pointer rounded border px-2 py-1 ${dentro ? "border-blue-700 bg-blue-50" : "border-slate-300"}`}><input type="checkbox" className="mr-1" checked={dentro} onChange={(ev) => setG({ ...g, membros: ev.target.checked ? [...g.membros, { cnpj: e.cnpj }] : g.membros.filter((m: any) => m.cnpj !== e.cnpj) })} />{e.nome}</label>; })}</div>
        {g.membros.filter((m: any) => m.cnpj !== g.controladora).map((m: any) => (
          <div key={m.cnpj} className="mt-2 grid gap-2 rounded border border-slate-200 p-2 sm:grid-cols-4">
            <strong className="sm:col-span-4">{nomeEmp(m.cnpj)}</strong>
            <label className="font-semibold">Investimento nela (conta da controladora)<select className={campo} value={m.contaInvestimento || ""} onChange={(e) => setMembro(m.cnpj, "contaInvestimento", e.target.value)}><option value="">Sem investimento (só somar)</option>{contasDe(g.controladora).map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} {x.descricao}</option>)}</select></label>
            <label className="font-semibold">Participação (%)<input className={campo} placeholder="100" value={m.participacao ?? (m.participacaoBp ? String(m.participacaoBp / 100) : "")} onChange={(e) => setMembro(m.cnpj, "participacao", e.target.value)} /></label>
            <label className="font-semibold sm:col-span-2">Equivalência patrimonial (conta de resultado da controladora)<select className={campo} value={m.contaEquivalencia || ""} onChange={(e) => setMembro(m.cnpj, "contaEquivalencia", e.target.value)}><option value="">—</option>{contasDe(g.controladora).map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} {x.descricao}</option>)}</select></label>
          </div>
        ))}
        {sel && <p className="mt-2 text-slate-500">{Object.keys(contasG).length ? "" : "Grave o grupo para carregar os planos de contas das empresas."}</p>}
        <p className="mt-2 font-semibold">Contas intercompanhia (o que uma empresa tem a receber/pagar ou vendeu/comprou da outra)</p>
        {sug.length ? <p className="text-slate-600">Sugestões da {NOME_ASSISTENTE} (pela descrição das contas): {sug.slice(0, 8).map((s: any) => `${nomeEmp(s.cnpj)} ${s.conta} "${s.descricao}"`).join("; ")}.</p> : null}
        {g.intercompanhia.map((p: any, i: number) => (
          <div key={i} className="mt-2 grid gap-2 rounded border border-slate-200 p-2 sm:grid-cols-6">
            <label className="font-semibold sm:col-span-2">Descrição<input className={campo} value={p.descricao} onChange={(e) => { const l = [...g.intercompanhia]; l[i] = { ...p, descricao: e.target.value }; setG({ ...g, intercompanhia: l }); }} /></label>
            <label className="font-semibold">Tipo<select className={campo} value={p.tipo} onChange={(e) => { const l = [...g.intercompanhia]; l[i] = { ...p, tipo: e.target.value }; setG({ ...g, intercompanhia: l }); }}><option value="saldo">Saldo (balanço)</option><option value="resultado">Resultado (DRE)</option></select></label>
            {(["a", "b"] as const).map((lado) => <React.Fragment key={lado}>
              <label className="font-semibold">Empresa {lado.toUpperCase()}<select className={campo} value={p[lado]?.cnpj || ""} onChange={(e) => { const l = [...g.intercompanhia]; l[i] = { ...p, [lado]: { cnpj: e.target.value, conta: "" } }; setG({ ...g, intercompanhia: l }); }}><option value="">—</option>{todos.map((c2) => <option key={c2} value={c2}>{nomeEmp(c2)}</option>)}</select></label>
              <label className="font-semibold">Conta {lado.toUpperCase()}<select className={campo} value={p[lado]?.conta || ""} onChange={(e) => { const l = [...g.intercompanhia]; l[i] = { ...p, [lado]: { ...p[lado], conta: e.target.value } }; setG({ ...g, intercompanhia: l }); }}><option value="">—</option>{contasDe(p[lado]?.cnpj).map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} {x.descricao}</option>)}</select></label>
            </React.Fragment>)}
            <button type="button" className={`${botao} border-red-300 text-red-700`} onClick={() => setG({ ...g, intercompanhia: g.intercompanhia.filter((_: any, j: number) => j !== i) })}>Tirar este par</button>
          </div>
        ))}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={claro} onClick={() => setG({ ...g, intercompanhia: [...g.intercompanhia, { id: `IC-${Date.now()}`, descricao: "", tipo: "saldo", a: { cnpj: "", conta: "" }, b: { cnpj: "", conta: "" } }] })}>+ Par intercompanhia</button>
          <label className="font-semibold">Lucro não realizado nos estoques (R$, opcional)<input className={campo} placeholder="ex.: 1.500,00" value={g.lucroNaoRealizadoTexto ?? (g.lucroNaoRealizadoCentavos ? (g.lucroNaoRealizadoCentavos / 100).toFixed(2).replace(".", ",") : "")} onChange={(e) => { const t = e.target.value; const n = Math.round(Number(t.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")) * 100); setG({ ...g, lucroNaoRealizadoTexto: t, lucroNaoRealizadoCentavos: Number.isSafeInteger(n) && n > 0 ? n : undefined }); }} /></label>
          <button type="button" data-campo="consolidacao-salvar" className={azul} disabled={!podeGravar || !g.nome || !g.controladora} onClick={() => void salvar()}>Gravar grupo</button>
          {sel && <button type="button" className={`${botao} border-red-300 text-red-700`} disabled={!podeGravar} onClick={() => void excluir()}>Excluir este grupo</button>}
        </div>
      </details>
      <details className="text-[11px] text-slate-600"><summary>Regras e o que ainda está a confirmar</summary><p className="mt-1">{fonte}</p><ul className="list-disc pl-4">{aConfirmar.map((t) => <li key={t}>{t}</li>)}</ul></details>
    </section>
  );
};
