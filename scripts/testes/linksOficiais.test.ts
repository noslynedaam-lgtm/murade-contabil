// Base de links oficiais da Murad: todo link é https e de órgão oficial, sem id repetido, e a Murad usa a base
// (ferramenta links_oficiais, links junto de consultar_legislacao e a regra LINKS E SITES OFICIAIS na instrução).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { LINKS_OFICIAIS, linksOficiaisPara, ehLinkOficial } from '../../src/data/linksOficiais';

const AGENTE = ['src/server/agenteIA.ts', 'src/server/agenteFiscal.ts', 'src/server/agenteContabil.ts']
  .map((p) => path.resolve(p)).find((p) => fs.existsSync(p))!;

test('todo link da base é https e oficial, ids únicos, com chaves sem acento', () => {
  const ids = new Set<string>();
  for (const l of LINKS_OFICIAIS) {
    assert.ok(ehLinkOficial(l.url), `link não oficial: ${l.id} ${l.url}`);
    assert.ok(!ids.has(l.id), `id repetido: ${l.id}`); ids.add(l.id);
    assert.ok(l.chaves.length > 0 && l.oQueTem.trim(), l.id);
    for (const c of l.chaves) assert.equal(c, c.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''), `chave com acento/maiúscula: ${c}`);
  }
});

test('assuntos pedidos pelo dono têm link: eSocial, FGTS Digital, e-CAC, DCTFWeb, SEFAZ-GO, Simples, CLT, Lei 8.212, Lei 8.036', () => {
  const esperado: Record<string, string> = { 'como envio o S-1200 no eSocial': 'esocial', 'emitir guia no FGTS Digital': 'fgts_digital', 'entrar no e-CAC': 'ecac', 'transmitir a DCTFWeb': 'dctfweb', 'DARE da SEFAZ-GO': 'sefaz_go', 'PGDAS-D do Simples Nacional': 'simples', 'artigo da CLT sobre férias': 'clt', 'Lei 8.212 salário de contribuição': 'lei_8212', 'Lei 8.036 depósito': 'lei_8036' };
  for (const [pergunta, id] of Object.entries(esperado)) assert.ok(linksOficiaisPara(pergunta).some((l) => l.id === id), `${pergunta} -> ${id}`);
  assert.deepEqual(linksOficiaisPara('bom dia'), []);
});

test('ehLinkOficial recusa site comercial e http', () => {
  assert.equal(ehLinkOficial('https://www.contabeis.com.br/x'), false);
  assert.equal(ehLinkOficial('http://www.gov.br/esocial'), false);
  assert.equal(ehLinkOficial('https://www.gov.br/esocial'), true);
});

test('a Murad usa a base de links oficiais', () => {
  const src = fs.readFileSync(AGENTE, 'utf8');
  assert.match(src, /name: 'links_oficiais'/);
  assert.match(src, /linksOficiaisPara\(/);
  assert.match(src, /LINKS E SITES OFICIAIS/);
  assert.match(src, /ENTREGAR O SERVIÇO PRONTO/);
});
