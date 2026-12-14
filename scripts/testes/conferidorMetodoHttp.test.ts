// Conferidor permanente do método HTTP (pente fino de botões, rodada 2 — 14/12/2026).
// Falha quando uma tela chama uma rota /api/ que existe no servidor, mas com outro método
// (ex.: a tela manda POST e o servidor só tem GET): o botão daria 404 e não faria nada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const RAIZ = process.cwd();
const IGNORAR = new Set(['node_modules', 'dist', '.git', 'scripts', 'public']);
function listar(dir: string, saida: string[] = []): string[] {
  if (!fs.existsSync(dir)) return saida;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORAR.has(f.name)) continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) listar(p, saida); else if (/\.(tsx?|mjs|js)$/.test(f.name)) saida.push(p);
  }
  return saida;
}
const ehTela = (f: string) => /[\\/]src[\\/]/.test(f) && !/[\\/](server|data)[\\/]/.test(f);
const todos = listar(RAIZ);

type Rota = { metodo: string; re: RegExp };
function rotas(): Rota[] {
  const r: Rota[] = [];
  for (const f of todos) {
    if (ehTela(f) && !/server\.ts$/.test(f)) continue;
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/\b\w+\.(get|post|put|patch|delete|all)\(\s*(['"`])(\/api\/[^'"`$]*)\2/g)) {
      const corpo = m[3].replace(/\/$/, '').replace(/[.]/g, '\\.').replace(/:[A-Za-z_]+\??/g, '[^/]+').replace(/\*/g, '.*');
      r.push({ metodo: m[1], re: new RegExp(`^${corpo}$`) });
    }
  }
  return r;
}

test('toda chamada das telas usa o método HTTP que o servidor tem', () => {
  const rs = rotas();
  assert.ok(rs.length > 50, 'não achei as rotas do servidor');
  const errados: string[] = [];
  let conferidas = 0;
  for (const f of todos.filter(ehTela)) {
    const t = fs.readFileSync(f, 'utf8');
    const conferir = (bruto: string, metodo: string, pos: number) => {
      if (/\}\$\{/.test(bruto)) return; // `${a}${b}`: caminho montado em partes, não dá para saber o fim
      const u = bruto.replace(/\$\{[^}]*\}/g, 'X').split('?')[0].replace(/\/$/, '');
      const ms = new Set(rs.filter((r) => r.re.test(u)).map((r) => r.metodo));
      if (!ms.size) return; // rota inexistente é com o conferidorBotoes
      conferidas++;
      if (!ms.has(metodo) && !ms.has('all')) errados.push(`${path.relative(RAIZ, f)}:${t.slice(0, pos).split('\n').length} ${metodo.toUpperCase()} ${u} (servidor: ${[...ms].join(', ')})`);
    };
    for (const m of t.matchAll(/fetch\(\s*(['"`])(\/api\/[^'"`]*)\1\s*,\s*\{([^}]{0,300})/g)) {
      const mm = m[3].match(/method\s*:\s*['"](\w+)/);
      if (!mm && /method/.test(m[3])) continue; // método em variável
      conferir(m[2], (mm?.[1] ?? 'get').toLowerCase(), m.index ?? 0);
    }
    for (const m of t.matchAll(/fetch\(\s*(['"`])(\/api\/[^'"`]*)\1\s*\)/g)) conferir(m[2], 'get', m.index ?? 0);
  }
  assert.ok(conferidas > 30, `poucas chamadas conferidas (${conferidas})`);
  assert.deepEqual(errados, [], `Tela chamando com método diferente do servidor:\n${errados.join('\n')}`);
});
