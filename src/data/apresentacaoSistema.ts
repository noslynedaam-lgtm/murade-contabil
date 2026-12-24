// Apresentação falada do Murade Contábil ("Quer que eu te conte tudo o que o Contábil faz?").
// TEXTO FIXO, sem IA e sem custo, igual para todos os escritórios. Cada fato abaixo vem de uma fonte real do código e é conferido:
//  - módulos: o menu (src/data/mapaTelasContabil.ts) e o jeito padrão (src/data/jeitoPadraoContabil.ts);
//  - robôs: os registrarRobo() do server.ts (id, nome e intervalo precisam ser iguais);
//  - integrações: as rotas /api/integracao/* do server.ts (toda rota existente precisa estar listada, e toda rota listada precisa existir);
//  - sistemas que conversam: SISTEMAS de src/server/agentesEntreSistemas.ts.
// O teste scripts/testes/apresentacao.test.ts e o Robô Conferidor da Apresentação falham/avisam se algo novo não tiver bloco ou se um bloco citar algo que não existe.
// Regra do dono: nada de promessa que o código não cumpra. Se um robô, tela ou integração mudar, mude o bloco junto.
import { NOME_ASSISTENTE } from '../utils/marca';
import { FUNCOES_QUE_FALTAM } from './funcoesQueFaltam';
import { MODULOS_JEITO_PADRAO } from './jeitoPadraoContabil';

export type SecaoApresentacao = 'abertura' | 'modulos' | 'automatico' | 'depende' | 'integracoes' | 'limites';
export type BlocoApresentacao = {
  id: string; secao: SecaoApresentacao; titulo: string;
  /** O que a Agente fala (e aparece na legenda). Curto: uma a três frases. */
  falar: string;
  /** Tela do menu para "me mostra onde" (piloto visível). */
  tela?: string;
  /** Só o dono do sistema vê (funções de administração não aparecem para escritórios clientes). */
  soDono?: boolean;
};

export type RoboApresentacao = { id: string; nome: string; intervaloMs: number | null; quando?: string; faz: string; soDono?: boolean };
/** Um item por registrarRobo() do server.ts. `intervaloMs` precisa ser igual ao do servidor (o teste confere). */
export const ROBOS_APRESENTACAO: RoboApresentacao[] = [
  { id: 'envio_cadastro_fiscal', nome: 'Robô de Envio do Cadastro de Empresas ao Fiscal (e ao DP)', intervaloMs: 10 * 60_000, faz: 'manda ao Fiscal, na hora e de 10 em 10 minutos para o que não chegou, o cadastro da empresa salvo ou alterado aqui; o Fiscal completa só o vazio e repassa ao DP. Nunca troca o que foi digitado lá.' },
  { id: 'conferidor_cadastro_fiscal', nome: 'Robô Conferidor do Cadastro de Empresas Contábil × Fiscal', intervaloMs: 2 * 60 * 60_000, faz: 'confere de 2 em 2 horas se o Fiscal tem o cadastro atual de cada empresa do Contábil e reenvia o que faltar.' },
  { id: 'reconciliador', nome: 'Robô Reconciliador', intervaloMs: 60_000, faz: 'traz do Fiscal e do DP os dados novos e prepara pré-lançamentos para você conferir. Ele nunca aprova nada.' },
  { id: 'contabilizador', nome: 'Robô Contabilizador', intervaloMs: null, quando: 'não roda sozinho, de propósito', faz: 'transforma pré-lançamentos em lançamentos definitivos só depois da aprovação de uma pessoa; por regra, ele nunca decide sozinho.' },
  { id: 'mensageiro', nome: 'Robô Mensageiro', intervaloMs: 60_000, faz: 'reenvia os pedidos entre as Agentes dos sistemas Rumvex que não chegaram ao destino.' },
  { id: 'conferidor_origens', nome: 'Robô Conferidor das Origens (Fiscal × DP × Contábil)', intervaloMs: 60 * 60_000, faz: 'confere de hora em hora, mês a mês e ao centavo, se toda nota do Fiscal e toda folha do DP entraram no Contábil, e diz por que cada uma de fora ficou de fora. Nota cancelada nunca entra: a que estava para conferir sai, e a já lançada vira alerta vermelho com o estorno sugerido. Corrige sozinho só o seguro.' },
  { id: 'conferidor', nome: 'Robô Conferidor', intervaloMs: 30 * 60_000, faz: 'confere todas as empresas: o que falta para fechar o mês, como aprovações, rascunhos do Fiscal e do DP, depreciação e partidas, e se a ECD do ano anterior já está pronta para você.' },
  { id: 'empresas_fiscal', nome: 'Robô de Empresas do Fiscal', intervaloMs: 10 * 60_000, faz: 'traz do Fiscal as empresas que ainda não estão no Contábil, para a equipe não cadastrar duas vezes; elas chegam como "ainda não ativadas no Contábil" e nenhum robô age nelas até você ativar. Não altera o que já existe e não leva certificado nem senha.' },
  { id: 'empresas_disponiveis', nome: 'Robô da Empresa Disponível (ainda não atendida no Contábil)', intervaloMs: 10 * 60_000, faz: 'em lotes, deixa como "ainda não ativada no Contábil" a empresa que veio do Fiscal sem nenhum dado próprio aqui (lançamento, plano próprio, fechamento, migração) e ativa sozinho a que ganhar dados; guarda o estado anterior e nada é apagado.' },
  { id: 'conferidor_empresas_nao_ativadas', nome: 'Robô Conferidor de Empresas Não Ativadas', intervaloMs: 60 * 60_000, faz: 'confere se algum robô agiu numa empresa ainda não ativada no Contábil e acusa qual; só lê.' },
  { id: 'sincronia_entidades', nome: 'Robô de Sincronia de Entidades (Fiscal, DP e Contábil)', intervaloMs: 60 * 60_000, faz: 'traz do Fiscal e do DP a marca de entidade imune ou isenta, a certificação e a validade só onde está em branco aqui, manda ao Fiscal o que foi marcado no Contábil e guarda como aviso o que estiver diferente; com a marca vêm o plano de contas da entidade e a Demonstração do Superávit ou Déficit.' },
  { id: 'vigencia_obrigacoes', nome: 'Robô de Vigência das Obrigações', intervaloMs: 24 * 60 * 60_000, faz: 'confere uma vez por dia o que acaba e o que começa (provisão de PIS/Cofins depois de fev/2027, CPRB depois de dez/2027, CBS e IBS em mar/2027), com a fonte oficial, e avisa 30 dias antes; o que acaba não vira provisão nova e os períodos antigos ficam em Obrigações encerradas.' },
  { id: 'vigia_leis', nome: 'Vigia de leis e normas', intervaloMs: 60 * 60_000, faz: 'busca no Agente IA o que mudou nos sites oficiais do governo e avisa no Início, no sino e, se for urgente, no celular.' },
  { id: 'conferidor_leis', nome: 'Robô Conferidor das Leis e Novidades', intervaloMs: 2 * 60 * 60_000, faz: 'avisa quando faz mais de 24 horas sem conseguir ler as novidades.' },
  { id: 'conferidor_vigencia', nome: 'Robô Conferidor de Vigência', intervaloMs: 6 * 60 * 60_000, faz: 'confere se o gerador de provisões, as apurações recebidas ou os pré-lançamentos ainda trazem obrigação encerrada nos períodos novos.' },
  { id: 'agente_007', nome: 'Agente Auditor — conferidor do backup', intervaloMs: 24 * 60 * 60_000, faz: 'quando uma empresa termina de gravar na migração pelo backup, completa por trás dos panos os campos que ficaram vazios pelo registro do sistema anterior (sem sobrescrever), confere o balancete e o campo a campo e encadeia os robôs da migração. Sem campo no Contábil, o dado fica cifrado no cofre do backup. Nunca transmite nem aprova lançamento.' },
  { id: 'cifra_sistema_anterior', nome: 'Robô da Cifra do Sistema Anterior', intervaloMs: 15 * 60_000, faz: 'cifra aos poucos, sem travar o sistema, o registro do sistema anterior que a migração pelo backup já tinha gravado aberto (o que entra agora já grava cifrado). Não roda com migração gravando, confere cada bloco antes de apagar o texto aberto e não muda nenhum dado.' },
  { id: 'dados_backup_fiscal', nome: 'Robô de Aproveitamento do Backup pelo Fiscal (Contábil)', intervaloMs: 6 * 60 * 60_000, faz: 'traz do Fiscal o que veio do backup do sistema anterior (regime, receita, CNAE, inscrições e endereço), preenche só o que está vazio, marcado para conferir, e guarda o histórico do regime para o DAS só ser cobrado nos meses do Simples.' },
  { id: 'conferidor_sincronia_entidades', nome: 'Robô Conferidor da Sincronia de Entidades', intervaloMs: 2 * 60 * 60_000, faz: 'confere se a sincronia de entidades rodou nas últimas 3 horas e se alguma empresa está com a marca diferente entre os sistemas.' },
  { id: 'conferidor_migracao_sistema_anterior', nome: 'Robô Conferidor da Migração do Sistema Anterior', intervaloMs: 6 * 60 * 60_000, faz: 'confere, de 6 em 6 horas e só em leitura, cada empresa que veio do sistema anterior: o balancete conta por conta e mês a mês, e campo a campo (cadastro, contas, históricos, lançamentos, bens), mostrando o que ficou vazio ou diferente; confere também as regras de integração das notas do Fiscal (fornecedor e CFOP para conta) que vieram de lá.' },
  { id: 'conferidor_historico_guardado', nome: 'Robô Conferidor do Histórico Guardado', intervaloMs: 6 * 60 * 60_000, faz: 'confere cada empresa grande com exercícios antigos guardados no histórico: o saldo transportado tem de ser a soma exata do histórico, conta por conta. Refaz esse saldo sozinho quando o histórico está inteiro e, perto do limite do documento, guarda os exercícios de dois anos atrás. Nunca apaga nada.' },
  { id: 'conferidor_empresa_repetida', nome: 'Robô Conferidor de Empresa Repetida', intervaloMs: 2 * 60 * 60_000, soDono: true, faz: 'confere, só em leitura, se alguma empresa aparece duas vezes (o mesmo CNPJ em dois escritórios ou gravado com e sem pontuação) e avisa o dono. Ele nunca apaga nem junta empresa sozinho.' },
  { id: 'empresas_excluidas', nome: 'Robô Conferidor de Empresas Excluídas', intervaloMs: 60 * 60_000, soDono: true, faz: 'confere, só em leitura, se alguma empresa excluída no Fiscal ainda sobrou aqui no Contábil e avisa o dono. Ele nunca apaga nada sozinho: a exclusão é uma empresa por vez, com a sua confirmação.' },
  { id: 'acessos', nome: 'Robô Conferidor de Acessos', intervaloMs: 60 * 60_000, soDono: true, faz: 'confere se contas e escritórios excluídos ou bloqueados não deixaram acesso nem sessão aberta, mantendo os e-mails livres para novo cadastro.' },
  { id: 'seguranca_login', nome: 'Robô Conferidor de Segurança do Login', intervaloMs: 2 * 60 * 60_000, soDono: true, faz: 'confere, só em leitura, as últimas 24 horas do login e avisa quando algo foge do normal. Nunca bloqueia nem altera conta.' },
  { id: 'tarefas_equipe', nome: 'Robô de Tarefas da Equipe', intervaloMs: 15 * 60_000, faz: 'confere os pedidos feitos à equipe: refaz o aviso que não chegou, lembra quem não abriu o pedido em mais de 2 horas úteis e avisa quando o prazo vence. Nunca conclui nem apaga uma tarefa.' },
  { id: 'backups', nome: 'Robô de Backups Mensais', intervaloMs: 60 * 60_000, faz: 'confere se o seu escritório já tem o backup cifrado do mês, gera de novo sozinho quando falta ou falhou, e avisa por e-mail quando fica pronto. Fica só o backup do mês corrente.' },
  { id: 'backup_agendado', nome: 'Robô de Backup Agendado', intervaloMs: 5 * 60_000, faz: 'faz os backups que o seu escritório agendou na tela Backup (todo dia, semana ou mês, completo ou só as alterações), confere cada arquivo e manda para a nuvem do escritório, se houver.' },
  { id: 'conferidor_backup_agendado', nome: 'Robô Conferidor do Backup Agendado', intervaloMs: 2 * 60 * 60_000, faz: 'confere se o backup de cada horário agendado foi feito, conferido e chegou na nuvem, e refaz ou reenvia sozinho o que faltou.' },
  { id: 'backup_banco', nome: 'Robô de Backup do Banco', intervaloMs: 10 * 60_000, quando: 'todo dia, a partir das 3 horas da manhã', soDono: true, faz: 'faz o backup completo do banco, cifrado e fora do Render. Fica desligado até o dono configurar o destino.' },
  { id: 'piloto', nome: 'Robô Conferidor do Piloto Visível', intervaloMs: 24 * 60 * 60_000, soDono: true, faz: 'confere se cada tela, campo e botão que a Agente usa para mostrar e preencher na tela ainda existe no código.' },
  { id: 'servico_feito', nome: 'Robô Conferidor de Serviço Feito', intervaloMs: 15 * 60_000, faz: 'evita retrabalho entre quem trabalha na mesma empresa: libera os "estou fazendo" esquecidos depois de 15 minutos e apaga registros com mais de 120 dias.' },
  { id: 'conferidor_chamados_supervisor', nome: 'Robô Conferidor dos Chamados para o Supervisor', intervaloMs: 60 * 60_000, soDono: true, faz: `confere os chamados que a ${NOME_ASSISTENTE} levou ao supervisor; chamado aberto há mais de 2 horas que o dono ainda não viu recebe o aviso no aparelho de novo, e conta as respostas que esperam a pessoa abrir o sistema. Nunca apaga chamado.` },
  { id: 'presenca_dono', nome: 'Robô Conferidor do Online/Offline (dono do sistema)', intervaloMs: 30 * 60_000, faz: 'só para o dono do sistema: apaga os sinais de online/offline antigos e de usuários excluídos (guarda só usuário, escritório, tela e horário) e confere se o DP e o Fiscal respondem o deles. Escritórios clientes não veem isso.' },
  { id: 'meu_jeito', nome: 'Robô Conferidor do Meu Jeito', intervaloMs: 24 * 60 * 60_000, faz: 'confere se as regras que a Agente aprendeu de cada pessoa ainda existem no sistema (se não, pausa a regra e avisa na próxima abertura), se o nome pelo qual ela te chama está certo e igual em todo lugar, e limpa o que ficou velho. Nunca apaga o seu jeito.' },
  { id: 'apresentacao', nome: 'Robô Conferidor da Apresentação', intervaloMs: 24 * 60 * 60_000, soDono: true, faz: 'confere se esta apresentação ainda bate com o código e avisa o dono se algo novo ainda não tem bloco.' },
  { id: 'lancamentos_padrao', nome: 'Robô dos Lançamentos Padrão', intervaloMs: 60 * 60_000, faz: 'prepara todo mês os lançamentos padrão que você cadastrou, como aluguel e honorários, como pré-lançamento para você aprovar. Nunca prepara duas vezes o mesmo mês e nunca mexe em mês fechado.' },
  { id: 'plano_entidade', nome: 'Robô do Plano da Entidade (imunes e isentas)', intervaloMs: 6 * 60 * 60_000, faz: 'nas entidades imunes e isentas, ajusta sozinho o plano de contas à ITG 2002: Patrimônio Social, superávit ou déficit, doações, subvenções, gratuidades e trabalho voluntário; só acrescenta contas, nunca apaga.' },
  { id: 'livro_caixa', nome: 'Robô do Livro Caixa (Simples)', intervaloMs: 2 * 60 * 60_000, faz: 'confere as empresas do Simples no mês anterior: quem tem Diário e Razão está dispensado do Livro Caixa; sem lançamento no mês, ele emite sozinho o Livro Caixa sem movimento e avisa quando falta marcar as contas de caixa ou o saldo inicial.' },
  { id: 'titulos', nome: 'Robô dos Títulos a Pagar e Receber', intervaloMs: 2 * 60 * 60_000, faz: 'põe os vencimentos dos títulos na Agenda, avisa vencidos e os que vencem em até 3 dias, e prepara a provisão para aprovação quando o título já tem as contas. Nunca aprova nada.' },
  { id: 'carne_leao', nome: 'Robô do Carnê-leão', intervaloMs: 2 * 60 * 60_000, faz: 'calcula o carnê-leão de cada cliente pessoa física mês a mês pela tabela oficial de 2026 com a redução da Lei 15.270, e avisa o DARF 0190 vencendo em até 5 dias ou vencido sem pagamento e o mês sem recebimento lançado de quem recebe todo mês. Nunca paga nem emite DARF pelo Serpro.' },
  { id: 'lcdpr', nome: 'Robô do LCDPR (produtor rural)', intervaloMs: 6 * 60 * 60_000, faz: 'traz como sugestão as notas do produtor rural achadas nas empresas do escritório, monta o livro do ano, confere o arquivo pelas regras da Receita e avisa o que falta, quem passou de 4 milhões e 800 mil e o prazo. Nunca confirma sugestão nem transmite.' },
  { id: 'conferidor_scp', nome: 'Robô Conferidor das SCP', intervaloMs: 6 * 60 * 60_000, faz: 'confere cada SCP: se já tem escrituração separada, se o regime foi informado, o prazo da ECD própria e a distribuição a sócio pessoa física acima de 50 mil reais no mês. Só lê e avisa.' },
  { id: 'aviso_celular_especiais', nome: 'Robô do Aviso no Celular (carnê-leão, LCDPR e SCP)', intervaloMs: 2 * 60 * 60_000, faz: 'a partir das 8 horas, manda para o celular da equipe do escritório o DARF do carnê-leão vencendo em até 5 dias ou vencido, o LCDPR com prazo chegando ou pendência e a ECD da SCP perto do prazo, no máximo uma vez por dia por aviso e sem valores na tela bloqueada. Vai para quem ativou o aviso no aparelho no Contábil.' },
  { id: 'conferidor_aviso_celular_especiais', nome: 'Robô Conferidor do Aviso no Celular (carnê-leão, LCDPR e SCP)', intervaloMs: 2 * 60 * 60_000, faz: 'depois das 10 horas, confere se cada aviso importante do carnê-leão, do LCDPR e das SCP foi mandado hoje para o celular e se chegou, e avisa quando o robô não rodou, quando a entrega falhou ou quando faltam as chaves de aviso. Só lê.' },
  { id: 'orcamento', nome: 'Robô do Orçamento (previsto x realizado)', intervaloMs: 6 * 60 * 60_000, faz: 'monta sozinho o orçamento do ano de cada empresa (e, de novembro em diante, o do ano seguinte) pelo realizado dos últimos 12 meses, sem sobrescrever o que existe, e compara todo mês o previsto com o realizado, avisando os desvios relevantes.' },
  { id: 'ptax', nome: 'Robô da PTAX (Banco Central)', intervaloMs: 6 * 60 * 60_000, faz: 'busca todo dia, na API pública e gratuita do Banco Central, a PTAX de fechamento do dólar, do euro e das moedas usadas pelas empresas, e guarda no banco. Não é o Serpro e não tem custo.' },
  { id: 'moeda_estrangeira', nome: 'Robô da Moeda Estrangeira (variação cambial)', intervaloMs: 6 * 60 * 60_000, faz: 'preenche pela PTAX a taxa que estiver vazia, calcula a variação cambial ativa e passiva de cada mês completo e de cada liquidação e prepara os lançamentos para aprovação; avisa operação sem taxa, contas não escolhidas e o dólar acima de 10% no mês para a troca de regime. Nunca aprova.' },
  { id: 'bloco_k_ecd', nome: 'Robô do Bloco K da ECD (consolidação)', intervaloMs: 6 * 60 * 60_000, faz: 'nos grupos com investimento da controladora, mapeia sozinho as contas que têm correspondente certo no plano da controladora, monta o Bloco K da ECD do ano anterior e avisa conta sem mapeamento e eliminação que não fecha. O bloco entra sozinho na ECD da controladora. Nunca troca o que você mapeou.' },
  { id: 'conferidor_consolidacao', nome: 'Robô Conferidor da Consolidação', intervaloMs: 6 * 60 * 60_000, faz: 'consolida cada grupo de empresas no último mês completo e avisa contas intercompanhia que não batem, investimento diferente da parte no patrimônio líquido, balanço que não fecha e mês fechado numa empresa e aberto em outra. Só lê e avisa.' },
  { id: 'ajustes_fechamento', nome: 'Robô Conferidor do Fechamento (ajustes)', intervaloMs: 2 * 60 * 60_000, faz: 'confere, de 2 em 2 horas, se Diário, Razão, balancete e Balanço/DRE fecham; quando algo não fecha, acha a causa e deixa o ajuste pronto para o contador dizer "Sim". Nunca lança sozinho.' },
  { id: 'encerramento', nome: 'Robô do Encerramento do Resultado', intervaloMs: 6 * 60 * 60_000, faz: 'confere se o resultado do ano anterior foi encerrado no sistema e se o encerramento ainda bate com as contas; quando janeiro a novembro estão fechados, prepara o encerramento para você aprovar.' },
  { id: 'conferidor_extratos_pdf', nome: 'Robô Conferidor dos Extratos em PDF', intervaloMs: 6 * 60 * 60_000, faz: 'confere os extratos bancários importados em PDF: se os movimentos guardados ainda somam o saldo de cada extrato e se falta extrato entre um mês e outro. O PDF só entra quando saldo inicial + movimentos = saldo final; PDF escaneado não entra (use o OFX).' },
  { id: 'conferidor_documentos_lidos', nome: 'Robô Conferidor dos Documentos Lidos', intervaloMs: 2 * 60 * 60_000, faz: 'confere os documentos lidos por foto ou PDF (recibo, boleto pago, nota de despesa, comprovante): leitura parada sem gravar, lançamento gravado que sumiu ou foi rejeitado e duplicidade (o mesmo arquivo lançado duas vezes ou outro lançamento igual). Só lê; nunca grava nem aprova.' },
  { id: 'conferidor_fiscoia', nome: 'Robô Conferidor do Fisco IA → Contábil', intervaloMs: 2 * 60 * 60_000, faz: 'confere as guias, a dívida ativa e os parcelamentos que chegaram do Fisco IA (consultados por clique no Integra Contador): o que virou pré-lançamento, o que espera o mapeamento de contas e o que ficou de fora porque o Fiscal já tinha mandado o mesmo. Só lê; não consulta o Serpro.' },
  { id: 'conferidor_pago_a_maior', nome: 'Robô Conferidor do Recolhimento a Maior', intervaloMs: 6 * 60 * 60_000, faz: 'confere os pagamentos de DAS e DARF que chegaram do Fiscal: principal pago acima do apurado no mesmo período e guia paga mais de uma vez. Mostra o valor e como pedir de volta (Minhas Restituições de DAS ou PER/DCOMP, IN RFB nº 2.055/2021). O que pode ser multa e juros fica a conferir. Só lê.' },
  { id: 'conferidor_dva', nome: 'Robô Conferidor da DVA', intervaloMs: 6 * 60 * 60_000, faz: 'monta a DVA do ano anterior (CPC 09 (R1)) pelas contas, pelo plano referencial e pela DRE e confere se o valor distribuído é igual ao valor gerado; aponta as contas sem linha da DVA. Só lê.' },
  { id: 'baixa_guias_extrato', nome: 'Robô da Baixa das Guias pelo Extrato', intervaloMs: 60 * 60_000, faz: 'manda ao Fiscal, de hora em hora e logo após importar o extrato, os movimentos do banco. A guia do cliente é dada como paga quando o débito tem o mesmo valor e data ou o código dela, e o honorário quando o crédito cai no banco do escritório. O que serve para duas guias fica para você.' },
  { id: 'conciliacao', nome: 'Robô da Conciliação Bancária', intervaloMs: 60 * 60_000, faz: 'olha o extrato guardado de cada empresa e sugere o lançamento que casa ou a conta pela regra do escritório. Só sugere: conciliar e lançar é sempre você.' },
  { id: 'servico_completo', nome: 'Robô Conferidor dos Serviços da Agente', intervaloMs: 2 * 60 * 60_000, faz: 'confere os serviços completos que eu fiz para você, como o fechamento do mês e a ECD: avisa o que ficou parado sem a sua confirmação do preparo, lembra o que espera a sua conferência há mais de 3 dias e dá como concluído o fechamento quando você fecha a competência. Confere também o cadastro do escritório feito no DP. Nunca aprova, fecha nem lança nada.' },
  { id: 'demonstracoes', nome: 'Robô Conferidor das Demonstrações', intervaloMs: 6 * 60 * 60_000, faz: 'confere as demonstrações do ano anterior de cada empresa: se a DFC fecha com o caixa, se a DMPL bate com o balanço, se falta classificar conta, se as notas explicativas existem e se a Parte B da ECF levou o saldo para o ano seguinte. Põe tudo no painel do escritório. Só lê; nunca altera nada.' },
  { id: 'revisor', nome: 'Robô do Revisor (revisão geral semanal)', intervaloMs: 6 * 60 * 60_000, quando: 'uma vez por semana', faz: 'revisa cada empresa no mês anterior (fechamento, lançamento repetido, Caixa com saldo credor, extrato sem conciliação, folha do DP sem partida) e põe o que achou em Corrigir, na tela Revisor. Antes de gravar, lançar pela conciliação ou fechar o mês, eu confiro e aviso o que falta ou está errado. Nunca aprovo nem fecho nada.' },
  { id: 'prazo_guarda', nome: 'Robô do Prazo de Guarda', intervaloMs: 24 * 60 * 60_000, faz: 'confiro uma vez por dia o prazo legal de guarda dos documentos das empresas excluídas, que ficam num arquivo escondido e cifrado do seu escritório: aviso o administrador 60 dias antes de vencer e só apago de vez depois do prazo e do aviso, menos o que você marcar para manter (processo ou parcelamento). Nunca abro nem mostro o conteúdo.' },
  { id: 'central_lucro_real', nome: 'Robô Conferidor da Central do Lucro Real', intervaloMs: 2 * 60 * 60_000, faz: 'junto as obrigações do Lucro Real com vencimento, confiro o balancete com as notas do Fiscal e a folha do DP, e refaço o IRPJ/CSLL por um segundo caminho. Diferença bloqueia a guia até você decidir. Aviso aos 10, 5, 3 e 1 dia, no dia e todo dia de atraso, com multa e juros. Nunca pago nem transmito.' },
  { id: 'aviso_celular_lucro_real', nome: 'Robô do Aviso no Celular do Lucro Real', intervaloMs: 2 * 60 * 60_000, faz: 'mando para o seu celular, uma vez por dia por empresa e a partir das 8h, os avisos da Central do Lucro Real (sem valores na tela bloqueada), pelo aviso do Fiscal. Se ninguém ativou o aviso no aparelho, eu aviso aqui. Nunca pago nem transmito.' },
  { id: 'alerta_urgente_contabil', nome: 'Robô do Alerta Urgente de Vencimento do Contábil', intervaloMs: 30 * 60_000, faz: 'aviso a equipe no celular (pelo aviso do Fiscal) da ECD, ECF, IRPJ/CSLL do Lucro Real e IRRF sobre JCP: 7, 3 e 1 dia antes, no dia às 7h, 12h e 16h30, e todo dia no atraso, com o passo a passo e a multa se não resolver hoje. Faixa vermelha no Início com "Resolvido". Nunca pago nem transmito.' },
  { id: 'retencoes_lucro_real', nome: 'Robô das Retenções do Lucro Real', intervaloMs: 2 * 60 * 60_000, faz: 'busco no Fiscal o IRRF e a CSLL/COFINS/PIS retidos das NFS-e tomadas e ponho na Central do Lucro Real com o vencimento oficial. Nunca pago nem transmito.' },
  { id: 'conferidor_darf_serpro_lr', nome: 'Robô Conferidor do DARF pelo Serpro (Lucro Real)', intervaloMs: 2 * 60 * 60_000, faz: 'confiro se cada DARF do IRPJ/CSLL que você gerou pelo Serpro ainda bate com a apuração confirmada e aviso o vencido sem pagamento registrado. O DARF pelo Serpro só sai pelo seu clique, com o cartão das 2 consultas pagas. Nunca gero DARF nem consulto o Serpro.' },
  { id: 'lucro_real', nome: 'Robô do Lucro Real', intervaloMs: 6 * 60 * 60_000, faz: 'apura sozinho o IRPJ e a CSLL do Lucro Real pela contabilidade e pelo e-Lalur/e-Lacs (trimestral ou estimativa pela receita ou pelo balancete, ficando o menor), com prejuízo compensado até 30%. Deixa cada período pronto para você confirmar, com o DARF. Nunca pago nem transmito.' },
  { id: 'conferidor_escola', nome: 'Robô Conferidor da Escola Rumvex', intervaloMs: 6 * 60 * 60_000, faz: 'confere, só em leitura, se toda aula da Escola Rumvex tem fonte oficial e data, exemplo calculado pelo sistema e "Me mostra" que existe, e avisa o administrador do escritório quando alguém com trilha atribuída fica 7 dias sem estudar. A Escola é um adicional e nunca grava nos lançamentos nem nos livros.' },
];

export function falarIntervalo(ms: number | null): string {
  if (ms === null) return 'não roda sozinho';
  const min = Math.round(ms / 60_000);
  if (min <= 1) return 'roda a cada minuto';
  if (min === 60) return 'roda a cada hora';
  if (min === 24 * 60) return 'roda uma vez por dia';
  if (min % 60 === 0) return `roda a cada ${min / 60} horas`;
  return `roda a cada ${min} minutos`;
}

export type IntegracaoApresentacao = { id: string; titulo: string; falar: string; /** "METHOD /api/integracao/..." */ rotas: string[]; tela?: string; soDono?: boolean };
/** Toda rota /api/integracao/* do server.ts precisa estar em UMA destas listas (o teste confere nos dois sentidos). */
export const INTEGRACOES_APRESENTACAO: IntegracaoApresentacao[] = [
  {
    id: 'sincronia-cadastro-empresas', titulo: 'Cadastro da empresa igual nos três sistemas', tela: 'empresa',
    falar: 'Empresa cadastrada ou alterada no Contábil vai sozinha ao Fiscal e, de lá, ao DP do mesmo escritório. Só preenche campo vazio da empresa que já existe; criar lá, só empresa nova cadastrada pela pessoa. O diferente vira o aviso Conferir. Antes de um cadastro novo, o sistema pergunta aos outros se o CNPJ já está no escritório e abre a ficha de lá: nunca duplica.',
    rotas: ['POST /api/integracao/empresas/receber', 'GET /api/integracao/empresas/existe'],
  },
  {
    id: 'presenca-dono', titulo: 'Online/offline para o dono do sistema',
    falar: 'Para o dono do sistema ver quem está online, cada sistema Rumvex guarda só o último sinal de cada usuário (usuário, escritório, tela e horário) e mostra aos outros dois por uma rota autenticada. Assim, em Usuários e licenças, a bolinha de cada escritório junta DP, Fiscal e Contábil. Escritórios clientes não veem isso.',
    rotas: ['GET /api/integracao/presenca-dono'],
  },
  {
    id: 'teste-gratis', titulo: 'Teste grátis vindo do site', soDono: true,
    falar: 'Quem se cadastra no teste grátis pelo site entra direto. O DP cria o escritório em teste e, por uma rota autenticada, o Contábil cria o mesmo escritório com a mesma senha. No teste vale o limite de empresas, a faixa com os dias que faltam e, quando o teste acaba, o escritório só vê e baixa os dados; nada é apagado.',
    rotas: ['POST /api/integracao/teste-gratis/escritorio'],
  },
  {
    id: 'fiscal-notas', titulo: 'Do Fiscal: notas fiscais', tela: 'revisao-origens',
    falar: 'O Fiscal envia ao Contábil as notas fiscais e os XMLs autorizados de cada empresa, por uma fila autenticada que repete se falhar. O Contábil só guarda e usa para preparar rascunhos; quem consulta a SEFAZ é o Fiscal, o Contábil não.',
    rotas: ['POST /api/integracao/fiscal/documentos', 'GET /api/integracao/fiscal/documentos', 'GET /api/integracao/fiscal/documentos/versoes'],
  },
  {
    id: 'fiscal-apuracoes', titulo: 'Do Fiscal: apurações de tributo', tela: 'revisao-origens',
    falar: 'O Fiscal também envia as apurações de tributo que a contadora já confirmou, como o DIFAL do ICMS, o IRPJ, a CSLL, o PIS e a COFINS do Lucro Presumido e o DAS do Simples (provisão e pagamento), e os parcelamentos cadastrados lá: a consolidação no dia da adesão e cada parcela paga, com os juros à parte. O Contábil grava por empresa, tributo e competência e prepara os pré-lançamentos para você aprovar.',
    rotas: ['POST /api/integracao/fiscal/apuracoes', 'GET /api/integracao/fiscal/apuracoes'],
  },
  {
    id: 'fiscoia-apuracoes', titulo: 'Do Fisco IA: guias, dívida ativa e parcelamentos', tela: 'revisao-origens',
    falar: 'Quando alguém consulta por clique, no Fisco IA, a guia do DAS do MEI, a dívida ativa ou um parcelamento no Integra Contador, o Fisco IA manda ao Contábil só os valores lidos da resposta oficial: o débito, a multa e os juros, a consolidação do parcelamento e as parcelas pagas. Viram pré-lançamentos para você conferir, e o que o Fiscal já tinha mandado igual não entra de novo. Nenhum robô consulta o Serpro.',
    rotas: ['POST /api/integracao/fiscoia/apuracoes'],
  },
  {
    id: 'empresa-excluida', titulo: 'Exclusão de empresa entre os sistemas',
    falar: 'Quando uma empresa é excluída em um sistema Rumvex, a exclusão chega aos outros por uma rota autenticada, uma empresa por vez. No Contábil sai o acesso de todos os usuários, o cadastro compartilhado, a área de trabalho e o registro de atividade da empresa. Fechamentos de período, trilhas de auditoria e uma cópia da escrituração ficam guardados, e o CNPJ continua livre para cadastrar de novo.',
    rotas: ['DELETE /api/integracao/empresa/:cnpj'],
  },
  {
    id: 'dp-folha', titulo: 'Do DP: folha de pagamento', tela: 'revisao-origens',
    falar: 'O DP calcula a folha e manda ao Contábil só os totais da competência, sem nomes, CPF nem dados bancários. Com o mapeamento de contas revisado, o Contábil monta a prévia dos lançamentos da folha para você conferir.',
    rotas: ['POST /api/integracao/dp/folhas', 'GET /api/integracao/dp/folhas'],
  },
  {
    id: 'dp-prolabore', titulo: 'Do DP: pró-labore', tela: 'revisao-origens',
    falar: 'O pró-labore dos sócios, com o INSS e o IRRF retidos, chega do DP e vira rascunho de lançamento. Ele não é lançado sozinho: só vira lançamento definitivo quando você aprova, e só se o mapeamento de contas da empresa estiver revisado.',
    rotas: ['POST /api/integracao/dp/prolabore'],
  },
  {
    id: 'dp-eventos', titulo: 'Do DP: eventos como férias e rescisão', tela: 'revisao-origens',
    falar: 'O DP também envia eventos calculados, como férias e rescisão com a multa do FGTS. Entram como rascunhos para você conferir, nos casos que as regras atuais cobrem; o que não tem regra confiável fica como pendência.',
    rotas: ['POST /api/integracao/dp/eventos', 'GET /api/integracao/dp/eventos'],
  },
  {
    id: 'status', titulo: 'Estado das integrações', tela: 'integracao',
    falar: 'Na tela Integrações você vê o estado real do recebimento do Fiscal e do DP, e pode pedir para reprocessar a recepção de uma empresa. O Contábil nunca diz que está atualizado quando a origem falhou.',
    rotas: ['GET /api/integracao/status', 'GET /api/integracao/fiscal/status', 'GET /api/integracao/dp/status'],
  },
  {
    id: 'agentes', titulo: 'Conversa entre as Agentes', tela: 'inicio',
    falar: 'A Agente do Contábil conversa com as Agentes do Fiscal, do DP e do Fisco IA: pergunta, faz pedidos e responde pedidos. Isso é conversa entre Agentes; os dados do Fisco IA que viram pré-lançamento chegam só pela rota própria das guias e parcelamentos.',
    rotas: ['POST /api/integracao/agente/mensagem'],
  },
  {
    id: 'conexoes-nao-configuradas', titulo: 'Conexões diretas ainda não configuradas', tela: 'conexoes',
    falar: 'Os botões antigos de conexão direta com o Fiscal e com o DP ainda não estão configurados e respondem que nada foi sincronizado. O que funciona de verdade é o recebimento pelas filas autenticadas, que eu acabei de contar.',
    rotas: ['GET /api/integracao/fiscal/empresas', 'GET /api/integracao/fiscal/empresa-ativa', 'POST /api/integracao/fiscal/conectar', 'GET /api/integracao/dp/dados', 'POST /api/integracao/dp/conectar', 'POST /api/integracao/empresas'],
  },
];
/** Sistemas com quem as Agentes conversam: precisam ser os de SISTEMAS (agentesEntreSistemas.ts), menos o próprio Contábil. */
export const SISTEMAS_QUE_CONVERSAM = ['dp', 'fiscal', 'fiscoia'];

type Fixo = { id: string; titulo: string; falar: string; tela?: string; soDono?: boolean };
export const ABERTURA: Fixo[] = [
  { id: 'abertura', titulo: 'Começando', falar: 'Vou contar em blocos curtos o que o Contábil faz: os módulos, o que é automático, o que depende de você, o que é integrado e o que ele ainda não faz. A qualquer momento você pode dizer para, continua ou pula esse bloco.' },
  { id: 'detalhe-escola-tour', titulo: 'Escola Rumvex e tour guiado', falar: `Em Aprender, a Escola Rumvex tem aulas curtas com a fonte de cada regra, perguntas e prática numa empresa de treino. Diga "${NOME_ASSISTENTE}, me mostra o sistema", ou toque em Fazer tour na Escola, e eu passo tela por tela do menu, só abrindo e destacando, sem clicar em nada; dá para pausar, pular e sair. Na primeira semana do escritório, ao abrir uma tela com aula, eu ofereço uma aula rápida, uma vez por tela.` },
];
/** Como funciona, em detalhe (recursos novos): o que é, onde fica, o que é automático e o limite. Entram na seção dos módulos,
 *  logo depois deles, e também quando a pessoa pede um módulo só (a `tela` é a do módulo). */
export const DETALHES_DO_SISTEMA: Array<Fixo & { tela: string }> = [
  { id: 'detalhe-gestao-avancada', titulo: 'Orçamento, moeda estrangeira e consolidação', tela: 'gestao-contabil', falar: `Em Gestão contábil: o Orçamento a ${NOME_ASSISTENTE} monta pelo realizado dos últimos 12 meses e o robô compara todo mês com o realizado, com relatório em PDF e WhatsApp. A Moeda estrangeira converte pela PTAX do Banco Central, que o robô busca sozinho, e deixa a variação cambial pronta para aprovar. A Consolidação soma as empresas do grupo e elimina o que é entre elas.` },
  { id: 'detalhe-obrigacoes-especiais', titulo: 'Carnê-leão, LCDPR e SCP', tela: 'modulos-finais', falar: 'Em Obrigações e Gestão, no quadro Obrigações especiais: o carnê-leão dos clientes pessoa física, com o cálculo exato do mês, o DARF 0190 e o relatório para digitar no Carnê-Leão Web; o LCDPR do produtor rural, com as notas dele trazidas das empresas do escritório e o arquivo no leiaute oficial; e a SCP, com escrituração separada e a ECD e a ECF saindo como SCP. Transmitir e pagar é sempre com você.' },
  { id: 'detalhe-proximos-vencimentos-pf', titulo: 'Agenda e aviso no celular dos clientes pessoa física', tela: 'modulos-finais', falar: `No alto do quadro Obrigações especiais, Próximos vencimentos junta o DARF do carnê-leão, a entrega do LCDPR e a ECD e a ECF das SCP do escritório. O robô avisa no celular, uma vez por dia por aviso, o DARF vencendo ou vencido, o LCDPR com prazo ou pendência e a ECD da SCP perto do prazo. Pergunte à ${NOME_ASSISTENTE}: o que vence esta semana dos clientes pessoa física?` },
  { id: 'detalhe-empresa-nao-ativada', titulo: 'Empresa ainda não ativada no Contábil', tela: 'empresa', falar: 'Empresa que vem do Fiscal sozinha fica no bloco Empresas do escritório ainda não ativadas aqui, no Cadastro de Empresa: não conta no painel nem nos avisos e nenhum robô age nela; as notas ficam guardadas. Para atender, clique em Ativar aqui. Fazer um lançamento nela ou migrar pelo backup também ativa. Nada é apagado.' },
  { id: 'detalhe-cadastro-por-foto', titulo: 'Cadastro de empresa por foto', tela: 'empresa', falar: `No Cadastro de Empresa, Tirar foto ou Foto, PDF ou XML lê o cartão CNPJ, a inscrição, o contrato social, o CCMEI ou o XML de uma nota, confere na consulta pública gratuita da Receita e mostra a ficha para conferir; só grava no Salvar. Pela ${NOME_ASSISTENTE}: cadastra essa empresa com o anexo, ou cadastra o CNPJ tal como MEI. A empresa vai sozinha ao Fiscal e ao DP do mesmo escritório; lá só preenche o vazio.` },
  { id: 'detalhe-migracao-backup', titulo: 'Migração pelo backup: a parte do Contábil', tela: 'migracao', falar: 'Na migração pelo backup, a empresa grande vem inteira, ano a ano, sem bloqueio por tamanho: os exercícios antigos vão para o histórico guardado e a prévia avisa até que ano. A prévia e a gravação usam menos memória, com o mesmo resultado, e o arquivo enviado fica guardado 2 horas a contar do último uso. Cliente ativo no escritório vem no sentido certo, decidido pelo movimento contábil.' },
  { id: 'detalhe-regras-integracao', titulo: 'Regras de integração do sistema anterior', tela: 'revisao-origens', falar: 'As regras de integração do sistema anterior, de fornecedor e de CFOP para a conta, vêm na migração e o reconciliador usa desde o primeiro dia nas notas do Fiscal. Só conta que existe no plano da empresa vira regra; o resto fica registrado com aviso. Você vê o quadro em Revisar dados recebidos, só para leitura.' },
  { id: 'detalhe-exercicio-consultado', titulo: 'Empresa grande: histórico guardado por exercício', tela: 'balancete', falar: 'Empresa grande fica com os exercícios em aberto no documento da empresa e os antigos guardados no histórico, por exercício, com o saldo transportado. No topo do Balancete, dos Livros e das Demonstrações, escolha o ano em Exercício consultado para ver um ano guardado, só para leitura. Os números dos exercícios em aberto não mudam, e os robôs da ECD, das demonstrações e da DVA usam o ano guardado.' },
  { id: 'detalhe-guardar-exercicio', titulo: 'Guardar e trazer exercício de volta', tela: 'balancete', falar: 'No mesmo lugar ficam Guardar no histórico, até o ano escolhido, e Trazer o último ano de volta, cada um com segunda confirmação; pela Agente, com cartão. Nada é apagado: só muda de lugar. Para alterar um ano guardado, traga-o de volta. O robô do histórico confere o saldo transportado de 6 em 6 horas.' },
  { id: 'detalhe-dva', titulo: 'DVA', tela: 'demonstracoes', falar: 'Em Demonstrações e relatórios, DVA: a Demonstração do Valor Adicionado pelo CPC 09 e pela Lei 6.404, montada das contas de resultado, do plano referencial e da DRE, com PDF e Excel. Conta que o sistema não classifica com certeza fica pendente até você escolher a linha e clicar em Salvar linhas da DVA. O robô confere de 6 em 6 horas; na companhia aberta, onde a DVA é obrigatória, o aviso é mais forte.' },
  { id: 'detalhe-extrato-pdf', titulo: 'Extrato em PDF', tela: 'gestao-contabil', falar: 'Na conciliação bancária, em Gestão contábil, o extrato em PDF dos principais bancos é lido no servidor: primeiro mostra a conferência e só guarda, em Guardar extrato, se o saldo inicial mais as entradas menos as saídas der o saldo final, sem duplicar.' },
  { id: 'detalhe-baixa-guias', titulo: 'Baixa das guias pelo extrato', tela: 'gestao-contabil', falar: 'O extrato importado, em OFX, CSV, Excel ou PDF, vai ao Fiscal na hora e de hora em hora para dar baixa só nas guias do aplicativo do cliente que casam com o débito pelo valor e pela data ou pelo código da guia. Não mexe na conciliação nem consulta o Serpro.' },
  { id: 'detalhe-migracao-retomada', titulo: 'Migração que pausa e continua', tela: 'migracao', falar: 'A gravação da migração pelo backup vai empresa por empresa, com o andamento na tela. Se o sistema for atualizado no meio, a empresa da vez termina ou é desfeita inteira, a gravação pausa e a tela mostra Continuando: as empresas que faltaram são pedidas de novo sozinhas, e o que já gravou não grava de novo. Deixe a tela aberta até o resultado.' },
  { id: 'detalhe-empresa-topo', titulo: 'Empresa do topo', tela: 'empresa', falar: 'Todas as telas trabalham na empresa escolhida no topo. Em Cadastro de Empresa, o formulário é sempre o dela: Editar Empresa põe aquela empresa no topo, e trocar no topo carrega a nova no formulário. Se o CNPJ do formulário for diferente do topo, o sistema avisa e não grava.' },
];

export const DEPENDE_DO_CONTADOR: Fixo[] = [
  { id: 'depende-ativar-empresa', titulo: 'Ativar empresa que veio do Fiscal', tela: 'empresa', falar: `Quem decide que o escritório faz o Contábil de uma empresa que veio do Fiscal é você: Ativar aqui, no bloco das empresas ainda não ativadas, ou pela ${NOME_ASSISTENTE}, ativa a empresa tal no Contábil, com cartão de OK.` },
  { id: 'depende-aprovar', titulo: 'Aprovar lançamentos', tela: 'aprovacoes', falar: 'Lançamento manual só entra nos livros depois de aprovado por uma pessoa, e a rejeição pede o motivo, que fica no histórico.' },
  { id: 'depende-contabilizar', titulo: 'Contabilizar os rascunhos', tela: 'revisao-origens', falar: 'Os pré-lançamentos que vêm do Fiscal e do DP só viram lançamento definitivo quando você contabiliza. O servidor revisa cada um com os dados atuais e recusa o que não bater.' },
  { id: 'depende-documento', titulo: 'Ler documento por foto ou PDF', tela: 'lancamentos', falar: 'Em Lançamentos, Ler documento, você manda a foto ou o PDF de um recibo, boleto pago, nota ou comprovante. Eu leio data, valor, favorecido, histórico e forma de pagamento, sugiro débito e crédito pelas regras do escritório e mostro o pré-lançamento. O que não leio com segurança fica em branco, e pagamento já conciliado no extrato não entra de novo. Só grava quando você confirma, e vai para aprovação.' },
  { id: 'depende-regimes', titulo: 'Comparação de regimes e pago a maior', tela: 'gestao-contabil', falar: 'Em Gestão contábil, Regimes e pago a maior, você vê quanto a empresa apurou e pagou nos últimos 12 meses no regime atual, uma estimativa do Lucro Presumido e do Lucro Real com os números da contabilidade e a base legal, e o recolhimento a maior com a orientação de restituição ou compensação. A simulação do Simples fica no Fiscal, na Tabela Tributária, e o botão leva até lá. É estimativa: quem decide o regime é você.' },
  { id: 'depende-mapeamento', titulo: 'Mapear as contas', tela: 'revisao-origens', falar: 'Para os rascunhos saírem, você revisa o mapeamento de contas de cada empresa. Sem mapeamento revisado, nada é lançado.' },
  { id: 'depende-fechar', titulo: 'Fechar o período', tela: 'gestao-contabil', falar: 'Fechar a competência é você que decide, e não dá para desfazer. O sistema recusa se houver pendências.' },
  { id: 'depende-cartao', titulo: 'Ações da Agente', falar: 'Tudo o que eu proponho e altera dados vira um cartão na tela, e só vale depois do seu sim. Quando o pedido é para excluir ou remover algo, o cartão pede duas confirmações: Continuar e, depois, Sim, excluir. Eu nunca digo que fiz antes de você confirmar.' },
  { id: 'depende-exclusao', titulo: 'Excluir com segurança', falar: 'Em todo o sistema, excluir ou remover qualquer coisa pede duas confirmações: primeiro eu mostro o que será excluído e o que acontece; depois vem a última confirmação, com o botão vermelho Sim, excluir. Cancelar, Esc ou tocar fora desistem. Excluir empresa ou usuário não trava o CNPJ nem o e-mail. Nada apaga tudo de uma vez.' },
  { id: 'depende-servico-completo', titulo: 'Serviço completo pela Agente', tela: 'aprovacoes', falar: `Com o adicional Consultor ${NOME_ASSISTENTE} completo, peça "fecha o mês da empresa X", "faz a ECD", "encerra o resultado" ou "balancete para o cliente": eu faço o serviço inteiro com a tela aberta, e você pode seguir usando o sistema que eu continuo em segundo plano. Deixo tudo pendente de aprovação e aviso quando está em A conferir. Aprovar e fechar é seu clique; se decidir diferente da norma, explico e faço do seu jeito.` },
  { id: 'depende-vigencia', titulo: 'Vigência das obrigações', tela: 'vigencia-obrigacoes', falar: 'Em Vigência das obrigações você vê o que acaba e o que começa, com a fonte. PIS e Cofins depois de fevereiro de 2027 e CPRB depois de dezembro de 2027 não viram provisão nova; os períodos antigos continuam. O Rodar agora, ou o pedido à Agente com cartão, roda o robô na hora.' },
  { id: 'depende-leis', titulo: 'Leis e novidades', tela: 'leis-novidades', falar: 'Em Leis e novidades você vê o que mudou nos sites oficiais, desde quando vale, o que fazer e o link. O urgente fica numa faixa do Início e no sino do topo até você tocar em Já li, e vai uma vez para o celular de quem ativou os avisos.' },
  { id: 'depende-ecd', titulo: 'ECD e ECF', tela: 'livros', falar: 'O Rumvex monta os arquivos da ECD e da ECF e confere antes; a validação, a assinatura e a transmissão são suas, no programa da Receita. Ele não transmite SPED, ECD nem ECF.' },
  { id: 'depende-cadastro-escritorio', titulo: 'Cadastro do escritório', falar: 'O cadastro do escritório, com o CNPJ, os dados, o certificado do escritório e a lista das procurações de cada empresa, é feito uma vez no DP e vale para todos os sistemas. O CNPJ chega aqui sozinho, sem trocar o que você digitou. Pergunte qual a situação do cadastro do escritório.' },
  { id: 'depende-opcoes', titulo: 'O que você liga e desliga', falar: 'Você pode ligar o código de segurança do login, ligar ou desligar a minha voz e a chamada por voz, e no Meu jeito escolher como eu te chamo e como eu trabalho com você, uma regra por vez.' },
];
export const LIMITES: Fixo[] = [
  { id: 'limite-orgaos', titulo: 'O que não faz: órgãos', falar: 'O Contábil não consulta a SEFAZ e não transmite SPED, ECD nem ECF. Receber notas é com o Fiscal, e a folha é calculada no DP.' },
  { id: 'limite-rascunhos', titulo: 'O que não faz: rascunhos', falar: 'Os rascunhos automáticos cobrem só os casos das regras atuais. Classificação sem regra confiável fica pendente, e eu não invento valor.' },
  { id: 'limite-gerencial', titulo: 'O que não faz: relatórios', falar: 'Diário, Razão, Balancete, DRE e Balanço são relatórios internos gerenciais, com numeração interna; não são os livros oficiais. A DRE e o Balanço classificam as contas pela descrição, então confira o plano de contas.' },
  { id: 'limite-robos', titulo: 'O que não faz: horários dos robôs', falar: 'Os robôs rodam em temporizadores do próprio servidor. Se a hospedagem suspender o sistema, eles pausam até ele voltar, e eu não afirmo que está atualizado quando uma origem falhou.' },
  { id: 'limite-fiscoia', titulo: 'O que não é integrado', falar: 'Do Fisco IA chegam só as guias, a dívida ativa e os parcelamentos que uma pessoa consultou por clique; o resto do Fisco IA conversa com a minha Agente, mas não vira lançamento. As consultas pagas ao SERPRO nunca são feitas por robô: só quando uma pessoa clica.' },
];
/** Nome falado antes da frase do que tem em parte (a frase do catálogo nem sempre diz o assunto). */
const ROTULO_DO_QUE_FALTA: Record<string, string> = { patrimonio: 'Patrimônio', 'demonstrativo-proprio': 'Relatório próprio' };
/** O que ainda NÃO tem e o que tem só EM PARTE: o mesmo catálogo que a Murad usa para responder "o sistema tem X?". */
export function limitesDoQueFalta(): Fixo[] {
  const frase = (t: string) => t.replace(/\.$/, '');
  const naoTem = FUNCOES_QUE_FALTAM.filter((f) => f.tipo === 'nao_tem');
  const parcial = FUNCOES_QUE_FALTAM.filter((f) => f.tipo === 'parcial');
  const blocos: Fixo[] = [];
  for (let i = 0; i < naoTem.length; i += 4) blocos.push({ id: `limite-nao-tem-${i / 4 + 1}`, titulo: 'Ainda não tem', falar: `Ainda não tem: ${naoTem.slice(i, i + 4).map((f) => frase(f.texto)).join('; ')}. Está na lista de melhorias.` });
  const comNome = (f: { id: string; texto: string }) => (ROTULO_DO_QUE_FALTA[f.id] ? `${ROTULO_DO_QUE_FALTA[f.id]}: ${frase(f.texto)}` : frase(f.texto));
  for (let i = 0; i < parcial.length; i += 2) blocos.push({ id: `limite-em-parte-${i / 2 + 1}`, titulo: 'Tem em parte', falar: `Tem em parte. ${parcial.slice(i, i + 2).map(comNome).join('. ')}. Está na lista de melhorias.` });
  return blocos;
}
export const LEMBRETE_PROCURACOES: Fixo = { id: 'lembrete-procuracoes', titulo: 'Procurações', falar: 'Para o sistema trabalhar sozinho, o contador precisa ter a procuração eletrônica de todas as empresas: e-CAC, eSocial e FGTS Digital. No cadastro do escritório tem a lista do que falta e o passo a passo.' };
export const ENCERRAMENTO: Fixo = { id: 'fim', titulo: 'Fim', falar: 'Era isso. Quando quiser ouvir de novo, é só pedir: o que o sistema faz, o que é automático ou o que é integrado. E se quiser que eu te mostre onde fica algo, é só dizer.' };

/** A apresentação completa, em ordem. `ehDono` filtra o que é só do dono do sistema. */
export function montarApresentacao(ehDono = false): BlocoApresentacao[] {
  const b: BlocoApresentacao[] = [];
  for (const a of ABERTURA) b.push({ ...a, secao: 'abertura' });
  for (const m of MODULOS_JEITO_PADRAO) b.push({ id: `modulo-${m.id}`, secao: 'modulos', titulo: m.rotulo, falar: `${m.rotulo}. ${m.resumo}`, tela: m.id });
  for (const d of DETALHES_DO_SISTEMA) b.push({ ...d, secao: 'modulos' });
  for (const r of ROBOS_APRESENTACAO) b.push({ id: `robo-${r.id}`, secao: 'automatico', titulo: r.nome, tela: 'agente', soDono: r.soDono, falar: `${r.nome}: ${r.quando ?? falarIntervalo(r.intervaloMs)}. ${r.faz.charAt(0).toUpperCase()}${r.faz.slice(1)}` });
  for (const d of DEPENDE_DO_CONTADOR) b.push({ ...d, secao: 'depende' });
  for (const i of INTEGRACOES_APRESENTACAO) b.push({ id: `integracao-${i.id}`, secao: 'integracoes', titulo: i.titulo, falar: i.falar, tela: i.tela, soDono: i.soDono });
  for (const l of LIMITES) b.push({ ...l, secao: 'limites' });
  for (const l of limitesDoQueFalta()) b.push({ ...l, secao: 'limites' });
  b.push({ ...LEMBRETE_PROCURACOES, secao: 'limites' });
  b.push({ ...ENCERRAMENTO, secao: 'limites' });
  return b.filter((x) => ehDono || !x.soDono);
}

/** Blocos pedidos por assunto ("o que é automático?", "o que é integrado?", ou um módulo). */
export function blocosDoAssunto(assunto: { secao?: SecaoApresentacao; modulo?: string }, ehDono = false): BlocoApresentacao[] {
  const todos = montarApresentacao(ehDono);
  if (assunto.modulo) return todos.filter((b) => b.secao === 'modulos' && b.tela === assunto.modulo);
  if (assunto.secao) return todos.filter((b) => b.secao === assunto.secao);
  return todos;
}

/** A pergunta única da oferta (depois das boas-vindas). */
export const PERGUNTA_APRESENTACAO = 'Quer que eu te conte tudo o que o Contábil faz?';
