// Tela: busca no servidor se a empresa aberta é SCP (tipo 2) ou sócia ostensiva de SCP (tipo 1), para a ECD e a ECF saírem
// com TIP_ECD/TIP_ECF, COD_SCP e o registro 0035 certos. Sem vínculo (ou sem servidor), nada muda no arquivo.
import { useEffect, useState } from "react";
import type { VinculoScpEscrituracao } from "./scp";

export function useVinculoScp(cnpj: string): VinculoScpEscrituracao | null {
  const [vinculo, setVinculo] = useState<VinculoScpEscrituracao | null>(null);
  const limpo = String(cnpj || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  useEffect(() => {
    let vivo = true; setVinculo(null);
    if (limpo.length !== 14) return;
    fetch(`/api/workspaces/${encodeURIComponent(limpo)}/scp`, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null)).then((j) => { if (vivo) setVinculo(j?.vinculo || null); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [limpo]);
  return vinculo;
}
export const textoVinculoScp = (v: VinculoScpEscrituracao | null): string | null =>
  !v ? null : v.tipo === 2 ? `Esta empresa é uma SCP: o arquivo sai com o CNPJ do sócio ostensivo (${v.cnpjOstensivo}), tipo 2 (escrituração da SCP) e o CNPJ desta SCP no COD_SCP.` : `Esta empresa é sócia ostensiva de ${v.scps.length} SCP: o arquivo sai com tipo 1 e o registro 0035 (${v.scps.map((s) => s.nome).join(", ")}).`;
