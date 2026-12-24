/**
 * Recebe o erro de tela e escreve uma linha "[plantao]" no registro do servidor, que é onde o robô de plantão lê.
 * Não grava em banco, não guarda login, empresa nem IP. Documento, e-mail, telefone e segredo saem do texto.
 * Fica antes do login (a tela de entrada também pode quebrar), por isso tem limite por aparelho e limite geral.
 */
import type { Express, Request, Response } from 'express';

export function limparErro(texto: unknown, limite: number): string {
  return (typeof texto === 'string' ? texto : '')
    .replace(/("?(?:senha|password|secret|segredo|token|authorization|csc|pfx|api_?key)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi, '$1[oculto]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [oculto]')
    .replace(/[A-Za-z0-9+/]{120,}={0,2}/g, '[arquivo]')
    .replace(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[e-mail]')
    .replace(/\d{2,3}\.\d{3}\.\d{3}(?:\/\d{4})?-\d{2}/g, '[documento]')
    .replace(/\(?\d{2}\)?\s?9?\d{4}-\d{4}/g, '[telefone]')
    .replace(/\d{8,}/g, '[número]')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .trim().slice(0, limite);
}

export function criarErroDeTela(escrever: (linha: string) => void = console.error, agora: () => number = Date.now) {
  let janela = 0; let total = 0; const porAparelho = new Map<string, number>();
  return (req: Request, res: Response) => {
    res.status(204).end();
    if (agora() - janela >= 60_000) { janela = agora(); total = 0; porAparelho.clear(); }
    const quem = String(req.ip || 'x'); const n = porAparelho.get(quem) ?? 0;
    if (total >= 60 || n >= 10) return;
    const mensagem = limparErro(req.body?.mensagem, 300);
    if (!mensagem) return;
    total += 1; porAparelho.set(quem, n + 1);
    escrever(`[plantao] ${JSON.stringify({ tipo: 'erro_tela', tela: limparErro(req.body?.tela, 160), mensagem, pilha: limparErro(req.body?.pilha, 900) })}`);
  };
}
export function registrarErroDeTela(app: Express) { app.post('/api/erro-de-tela', criarErroDeTela()); }
