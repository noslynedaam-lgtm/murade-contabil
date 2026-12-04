// Escolhas da empresa que valem para TODOS do escritório (pedido do dono, 04/12/2026: "o que a contadora faz aqui, a Nilva tem que ter
// o mesmo lá, para todos os clientes"). Ex.: pró-labore do sócio em "salários mínimos" ou "valor em reais". Antes ficavam só no navegador.
type Consultar = (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;

const preparado = new WeakMap<Consultar, Promise<void>>();
function preparar(c: Consultar): Promise<void> {
  if (!preparado.has(c)) preparado.set(c, c(`CREATE TABLE IF NOT EXISTS contabil_preferencias_empresa (
    cnpj text NOT NULL, chave text NOT NULL, valor jsonb NOT NULL, atualizado_por text NOT NULL DEFAULT '', atualizado_em timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (cnpj, chave))`).then(() => undefined).catch((e) => { preparado.delete(c); throw e; }));
  return preparado.get(c)!;
}
const chaveOk = (k: string) => /^[a-z0-9._-]{1,120}$/i.test(k);

export async function lerPreferenciasEmpresa(c: Consultar, cnpj: string, prefixo: string): Promise<Record<string, unknown>> {
  if (prefixo && !chaveOk(prefixo)) throw new Error('Prefixo inválido.');
  await preparar(c);
  const r = await c(`SELECT chave, valor FROM contabil_preferencias_empresa WHERE cnpj = $1`, [cnpj]);
  return Object.fromEntries(r.rows.filter((x: any) => String(x.chave).startsWith(prefixo)).map((x: any) => [String(x.chave), typeof x.valor === 'string' ? JSON.parse(x.valor) : x.valor]));
}

export async function gravarPreferenciaEmpresa(c: Consultar, cnpj: string, chave: string, valor: unknown, por: string): Promise<void> {
  if (!chaveOk(chave)) throw new Error('Chave inválida.');
  const texto = JSON.stringify(valor ?? null);
  if (texto.length > 4000) throw new Error('Valor grande demais.');
  await preparar(c);
  await c(`INSERT INTO contabil_preferencias_empresa (cnpj, chave, valor, atualizado_por, atualizado_em) VALUES ($1, $2, $3::jsonb, $4, now())
    ON CONFLICT (cnpj, chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()`, [cnpj, chave, texto, String(por || '').slice(0, 120)]);
}
