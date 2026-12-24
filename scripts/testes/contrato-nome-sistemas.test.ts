// Contrato entre os sistemas (24/12/2026): Fiscal, DP e Contábil se conferem pelo nome que cada um responde. Cada sistema é publicado
// numa hora diferente, então o leitor daqui tem de aceitar o nome antigo e o novo, e o que este sistema responde tem de passar no
// leitor que já está no ar nos outros. Este arquivo é igual nos três sistemas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mesmoSistema, NOME_SISTEMA } from '../../src/utils/marca';
import { abrirArquivo, EXTENSAO, nomeArquivo, selarArquivo } from '../../src/server/backupAgendado/formato';

const servidor = fs.readFileSync(path.resolve(import.meta.dirname, '../../server.ts'), 'utf8');

// Leitores que estão no ar desde a etapa 1 (cópia fiel, para o teste não depender de a outra pasta existir).
const leitorDoFiscalNoAr = (nome: unknown, destino: 'contabil' | 'dp'): boolean => {
  if (typeof nome !== 'string') return false;
  const identidade = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (destino === 'contabil') return identidade.includes('contabil');
  return identidade.includes('departamento pessoal') || /(^|\W)dp($|\W)/.test(identidade);
};
const leitorDoContabilNoAr = (recebido: unknown, esperado: string): boolean => {
  const semMarca = (v: unknown) => typeof v === 'string' ? v.replace(/^(Murade?|Rumvex) /, '') : null;
  const r = semMarca(recebido); return r !== null && r !== recebido && r === semMarca(esperado);
};

test('leitor novo aceita quem ainda responde o nome antigo, e recusa sistema errado', () => {
  for (const m of ['Murad', 'Murade', 'Rumvex']) {
    assert.equal(mesmoSistema(`${m} Fiscal`, 'Rumvex Fiscal'), true, m);
    assert.equal(mesmoSistema(`${m} Departamento Pessoal`, 'Rumvex Departamento Pessoal'), true, m);
    assert.equal(leitorDoFiscalNoAr(`${m} Contábil`, 'contabil'), true, m);
    assert.equal(leitorDoFiscalNoAr(`${m} Departamento Pessoal`, 'dp'), true, m);
  }
  for (const x of ['Rumvex Contábil', 'Fiscal', '', null, undefined]) assert.equal(mesmoSistema(x, 'Rumvex Fiscal'), false);
});

test('leitor que já está no ar aceita o nome novo', () => {
  assert.equal(leitorDoContabilNoAr('Rumvex Fiscal', 'Murade Fiscal'), true);
  assert.equal(leitorDoContabilNoAr('Rumvex Departamento Pessoal', 'Murade Departamento Pessoal'), true);
  assert.equal(leitorDoContabilNoAr('Rumvex Contábil', 'Murade Fiscal'), false);
  assert.equal(leitorDoFiscalNoAr('Rumvex Contábil', 'contabil'), true);
  assert.equal(leitorDoFiscalNoAr('Rumvex Departamento Pessoal', 'dp'), true);
});

test('tudo que este servidor responde com o próprio nome passa nos leitores dos outros', () => {
  const nomes = [...servidor.matchAll(/^.*\b(?:sistema|system): (NOME_SISTEMA|(['"])([^'"]+)\2)/gm)].map((m) => m[1] === 'NOME_SISTEMA' ? NOME_SISTEMA : m[3]).filter((n) => /^(Murade?|Rumvex) /i.test(n));
  assert.ok(nomes.length >= 4, `respostas com o nome do sistema: ${nomes.length}`);
  for (const n of nomes) {
    assert.match(n, /^Rumvex /);
    assert.ok(leitorDoContabilNoAr(n, 'Murade Fiscal') || leitorDoContabilNoAr(n, 'Murade Departamento Pessoal') || leitorDoFiscalNoAr(n, 'contabil'), n);
  }
  assert.doesNotMatch(servidor, /\b(?:sistema|system|origem|destino|integracao): ['"]MURADE? /i);
});

test('backup: o arquivo novo sai .rumvex e o .murade antigo (mesmo conteúdo) continua abrindo', () => {
  const env = { MURADE_BACKUP_MASTER_KEY: '11'.repeat(32) } as unknown as NodeJS.ProcessEnv;
  const nome = nomeArquivo('dp', 'completo', new Date('2026-12-24T12:00:00Z'), 'abcdef12-0000');
  assert.equal(EXTENSAO, '.rumvex'); assert.match(nome, /^rumvex-dp-.*\.rumvex$/);
  // Arquivo selado pela versão anterior do sistema (a que gravava .murade), com chave só de teste.
  const antigo = Buffer.from('TVVSQURFQksBAAABJHsiZm9ybWF0byI6Im11cmFkZS1iYWNrdXAtZXNjcml0b3JpbyIsInZlcnNhbyI6MSwic2lzdGVtYSI6ImRwIiwiaWQiOiJhYmNkZWYxMi0wMDAwIiwidGlwbyI6ImNvbXBsZXRvIiwiYmFzZUlkIjpudWxsLCJjcmlhZG9FbSI6IjIwMjYtMTItMjRUMTI6MDA6MDAuMDAwWiIsImVzY3JpdG9yaW8iOiI3OTI1YzAxMjI1NjViMTJlIiwic2hhMjU2Q29udGV1ZG8iOiJmM2ExYjBlMzI3YWU5ZmI4MWQzZjJkNTE4NjFjMDMxNTg3MjI5YzdmMGNiN2IyZGNkNmMwNmFiNGE0ZjhhYTRlIiwidGFtYW5ob0NvbnRldWRvIjoxNX11OarF0LlwYbbqwqttCq/xu1MkFwKQodOO9h5bQNLzgQPs6ByKlWMA5RIT', 'base64');
  assert.equal(abrirArquivo(antigo, 'dp', 'escritorio-teste', env).conteudo.toString(), 'conteudo antigo');
  const novo = selarArquivo(Buffer.from('conteudo novo'), { sistema: 'dp', id: 'abcdef12-0000', tipo: 'completo', baseId: null, criadoEm: '2026-12-24T12:00:00.000Z' }, 'escritorio-teste', env).arquivo;
  assert.equal(abrirArquivo(novo, 'dp', 'escritorio-teste', env).conteudo.toString(), 'conteudo novo');
  const painel = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/components/backupEscritorio/PainelBackupEscritorio.tsx'), 'utf8');
  assert.match(painel, /accept="\.rumvex,\.murade"/);
});
