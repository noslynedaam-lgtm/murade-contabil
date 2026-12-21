// Tela "Contas do Murad Gestão" (Extrato e conciliação): lista as contas que chegaram do Gestão, liga uma conta não ligada
// a uma conta analítica escolhida e não mostra nada para empresa que não usa o Gestão.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://contabil.murade.teste/', pretendToBeVisual: true });
const g = globalThis as any;
for (const chave of Object.getOwnPropertyNames(dom.window)) { if (chave in g) continue; try { g[chave] = (dom.window as any)[chave]; } catch { /* só leitura */ } }
const definir = (chave: string, valor: unknown) => Object.defineProperty(g, chave, { value: valor, configurable: true, writable: true });
definir('window', dom.window); definir('document', dom.window.document); definir('navigator', dom.window.navigator);
g.IS_REACT_ACT_ENVIRONMENT = true;

const analiticas: any[] = [{ codigo: '1.1.1.01', nome: 'Caixa', tipo: 'analitica' }, { codigo: '1.1.1.02', nome: 'Banco X', tipo: 'analitica' }];

test('Contas do Murad Gestão: lista, liga a conta escolhida e recarrega', async () => {
  const React = await import('react');
  const { render, screen, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
  const { ContasGestaoPainel } = await import('../../src/components/ContasGestaoPainel');
  let ligada: string | null = null; const chamadas: any[] = []; let ligou = 0;
  const onRota = async (metodo: string, caminho: string, corpo?: any) => {
    chamadas.push([metodo, caminho, corpo]);
    if (metodo === 'GET') return { ok: true, corpo: { contas: [{ contaGestao: '7', nome: 'Caixa da loja', contaBanco: ligada, ligadaPor: ligada ? 'ana' : null, ligadaEm: ligada ? '2026-12-19T12:00:00Z' : null, recebidoEm: '2026-12-19T11:00:00Z', esperando: ligada ? 0 : 3 }] } };
    ligada = corpo.contaBanco; return { ok: true, corpo: { mensagem: '✓ Ligada. 3 movimento(s) do Gestão entraram no extrato.' } };
  };
  render(React.createElement(ContasGestaoPainel, { analiticas, podeGravar: true, onRota: onRota as any, aoLigar: () => { ligou++; } }));
  await screen.findByText('Caixa da loja');
  assert.ok(screen.getByText(/3 movimento\(s\) esperando/));
  const botao = screen.getByRole('button', { name: 'Ligar' }) as HTMLButtonElement;
  assert.equal(botao.disabled, true, 'sem conta escolhida não liga');
  fireEvent.change(screen.getByLabelText('Conta do plano para Caixa da loja'), { target: { value: '1.1.1.01' } });
  fireEvent.click(botao);
  await screen.findByText(/Ligada a 1.1.1.01 — Caixa/);
  assert.ok(screen.getByText(/✓ Ligada/));
  assert.deepEqual(chamadas.find((c) => c[0] === 'POST'), ['POST', 'gestao/contas', { contaGestao: '7', contaBanco: '1.1.1.01' }]);
  assert.equal(ligou, 1);
  assert.equal(screen.queryByRole('button', { name: 'Ligar' }), null, 'ligada não se troca pela tela');
  await waitFor(() => assert.ok(chamadas.filter((c) => c[0] === 'GET').length <= 3, 'não fica recarregando sem parar'));
  cleanup();
});

test('Contas do Murad Gestão: empresa sem Gestão não mostra nada', async () => {
  const React = await import('react');
  const { render, cleanup, waitFor } = await import('@testing-library/react');
  const { ContasGestaoPainel } = await import('../../src/components/ContasGestaoPainel');
  let lido = false;
  const { container } = render(React.createElement(ContasGestaoPainel, { analiticas, podeGravar: true, onRota: (async () => { lido = true; return { ok: true, corpo: { contas: [] } }; }) as any }));
  await waitFor(() => assert.ok(lido));
  assert.equal(container.innerHTML, '');
  cleanup();
});

test('Contas do Murad Gestão: leitura que falha mostra o motivo e tenta de novo; ligar sem resposta não fica calado', async () => {
  const React = await import('react');
  const { render, screen, fireEvent, cleanup } = await import('@testing-library/react');
  const { ContasGestaoPainel } = await import('../../src/components/ContasGestaoPainel');
  let falhar = true;
  const onRota = async (metodo: string) => {
    if (metodo === 'POST') return { ok: false, corpo: { motivo: 'Sem resposta do servidor.' } };
    return falhar ? { ok: false, corpo: { motivo: 'Banco fora do ar.' } } : { ok: true, corpo: { contas: [{ contaGestao: '7', nome: 'Caixa da loja', contaBanco: null, ligadaPor: null, ligadaEm: null, recebidoEm: '2026-12-19T11:00:00Z', esperando: 1 }] } };
  };
  render(React.createElement(ContasGestaoPainel, { analiticas, podeGravar: true, onRota: onRota as any }));
  await screen.findByText('Banco fora do ar.');
  falhar = false;
  fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
  await screen.findByText('Caixa da loja');
  fireEvent.change(screen.getByLabelText('Conta do plano para Caixa da loja'), { target: { value: '1.1.1.02' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ligar' }));
  await screen.findByText('Sem resposta do servidor.');
  cleanup();
});
