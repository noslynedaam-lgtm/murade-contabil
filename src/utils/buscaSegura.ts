// Chamada ao servidor que nunca deixa o botão mudo (pente fino de botões, rodada 3 — 15/12/2026).
// O fetch comum dispara erro quando a internet cai ou o servidor não responde; em telas sem tratamento o botão ficava
// travado ou simplesmente não dizia nada. Aqui a falta de resposta vira uma resposta 503 com o motivo, e cada tela mostra
// esse motivo pelo mesmo caminho em que já mostra as recusas do servidor.
export const MOTIVO_SEM_RESPOSTA = 'Sem resposta do servidor. Confira a internet e veja se a ação já foi feita antes de repetir.';

export const seguro = {
  async fetch(url: string, opcoes?: RequestInit): Promise<Response> {
    try { return await fetch(url, opcoes); } catch {
      return new Response(JSON.stringify({ sucesso: false, semResposta: true, motivo: MOTIVO_SEM_RESPOSTA }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    }
  },
};
