// Conferidor permanente de botões (pente fino pedido pelo dono em 12/12/2026).
// Falha quando uma tela chama rota /api/ que não existe no servidor, ou quando
// um botão tem onClick vazio / só console.log / href="#", para o erro não voltar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const RAIZ = process.cwd();
const IGNORAR = new Set(['node_modules', 'dist', '.git', 'scripts']);

function listar(dir: string, saida: string[] = []): string[] {
  if (!fs.existsSync(dir)) return saida;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORAR.has(f.name)) continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) listar(p, saida);
    else if (/\.(tsx?|mjs|js|cjs)$/.test(f.name)) saida.push(p);
  }
  return saida;
}

// Chamadas que já se sabe não terem rota no DP, mas com reserva direta no navegador (a tela funciona e avisa).
// Só entra aqui com o motivo; rota nova sem rota no servidor faz o teste falhar.
const CONHECIDAS: Record<string, string> = {
  '/api/anti-multa/push': 'só citado em comentário (é a base do Fiscal e do DP; o Contábil usa /api/avisos-aparelho)',
};

const ehTela = (f: string) => /[\\/]src[\\/]/.test(f) && !/[\\/](server|data)[\\/]/.test(f);
const todos = listar(RAIZ).filter((f) => !f.includes(`${path.sep}public${path.sep}`));

type Rota = { caminho: string; re: RegExp };

function rotasDoServidor(): Rota[] {
  const rotas: Rota[] = [];
  for (const f of todos) {
    if (ehTela(f) && !/server\.ts$/.test(f)) continue;
    let t = fs.readFileSync(f, 'utf8');
    // prefixo guardado em constante: const base = '/api/x'; post(`${base}/y`)
    for (const c of t.matchAll(/\bconst\s+(\w+)\s*=\s*['"`](\/api[^'"`$]*)['"`]/g)) t = t.split('${' + c[1] + '}').join(c[2]);
    // prefixo passado a um montador de rotas: montarRotasBackup(app, '/api/fiscal/backup-agendado', …) / registrarFluxo(raiz…)
    for (const c of t.matchAll(/(?:\w\(\s*\w+\s*,\s*|\bconst\s+\w+\s*=\s*)['"`](\/api\/[^'"`$]+)['"`]/g)) {
      const caminho = c[1].replace(/\/$/, '');
      rotas.push({ caminho: `${caminho}/*`, re: new RegExp(`^${caminho.replace(/[.]/g, '\\.')}(/.*)?$`) });
    }
    // app.post('/x'), router.get('/x'), ajudantes locais post('/x') e rotas montadas com `${rota}` no fim
    for (const m of t.matchAll(/(?:\b\w+\.|[\s;({,])(get|post|put|patch|delete|all|use)\(\s*(['"`])(\/[^'"`$]*)(\$\{[^}]*\})?\2/g)) {
      const caminho = m[3].replace(/\/$/, '');
      if (m[1] === 'use' && (caminho === '' || caminho === '/api')) continue; // prefixo genérico (autenticação etc.) não prova que a rota existe
      const corpo = caminho.replace(/[.]/g, '\\.').replace(/:[A-Za-z_]+\??/g, '[^/]+').replace(/\*/g, '.*');
      const fimLivre = m[1] === 'use' || Boolean(m[4]);
      rotas.push({ caminho, re: new RegExp(`^${corpo}${fimLivre ? '(/?[^/]*)?(/.*)?' : ''}$`) });
    }
  }
  return rotas;
}

function existe(rotas: Rota[], u: string): boolean {
  const semX = u.replace(/X$/, '').replace(/\/$/, '');
  // trecho variável da tela (X) contra trecho fixo da rota: `/guia/${id}/${acao}` vale se existe `/guia/:id/conferir`
  const telaComoPadrao = new RegExp(`^${u.replace(/[.]/g, '\\.').replace(/X/g, '[^/]+')}$`);
  return rotas.some((r) => telaComoPadrao.test(r.caminho) ||
    r.re.test(u) || r.re.test(`${u}/X`) || (u.endsWith('X') && r.re.test(semX))
    // base guardada na tela (const BASE = '/api/x'; fetch(`${BASE}/y`)) ou `/api/x${caminho}`: vale se há rota abaixo dela
    || r.caminho.startsWith(`${semX}/`) || (u.endsWith('X') && r.caminho.startsWith(semX)));
}

test('toda chamada /api/ das telas existe no servidor', () => {
  const rotas = rotasDoServidor();
  assert.ok(rotas.length > 50, 'não achei as rotas do servidor');
  const faltando: string[] = [];
  for (const f of todos.filter(ehTela)) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/(['"`])(\/api\/[^'"`?#\s]*)/g)) {
      // `${x}` vira X; um `${` sem fechar é a consulta opcional (`?a=1`) montada dentro: corta ali
      const u = m[2].replace(/\$\{[^}]*\}/g, 'X').replace(/\$\{.*$/, '').replace(/\/$/, '');
      if (CONHECIDAS[u]) continue;
      if (!existe(rotas, u)) faltando.push(`${path.relative(RAIZ, f)}:${t.slice(0, m.index).split('\n').length} ${u}`);
    }
  }
  assert.deepEqual(faltando, [], `botão chama rota que não existe:\n${faltando.join('\n')}`);
});

test('nenhum botão com ação vazia, só console.log ou href="#"', () => {
  const mortos: string[] = [];
  const padrao = /onClick=\{\s*\(\)\s*=>\s*(\{\s*\}|console\.\w+\([^)]*\)|undefined|null)\s*\}|onClick=\{undefined\}|href=["']#["']/g;
  for (const f of todos.filter((x) => ehTela(x) && x.endsWith('.tsx'))) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(padrao)) mortos.push(`${path.relative(RAIZ, f)}:${t.slice(0, m.index).split('\n').length} ${m[0]}`);
  }
  assert.deepEqual(mortos, [], `botão morto:\n${mortos.join('\n')}`);
});

test('"Já conferi" do aviso de cadastro só some quando o servidor gravou (sem falha calada)', () => {
  const t = fs.readFileSync(path.join(RAIZ, 'src/components/CadastroPorDocumento.tsx'), 'utf8');
  const trecho = t.slice(t.indexOf('const dispensar = async'), t.indexOf('/** Nunca duplicar empresa'));
  assert.ok(!trecho.includes('.catch(() => undefined)'), 'erro do "Já conferi" não pode ser engolido');
  assert.ok(trecho.indexOf('if (!r.ok') < trecho.indexOf('setAvisos((a) => a.filter'), 'só tira o aviso depois de conferir a resposta');
  assert.ok(trecho.includes('{erroDispensar &&'), 'mostra o motivo quando falha');
});
