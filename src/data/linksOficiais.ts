// Base de links OFICIAIS por assunto, usada pela Agente Murad (DP, Fiscal e Contábil — mesmo arquivo nos três).
// Serve quando a pesquisa na web (Gemini + busca do Google, em /api/ai/chat) não achou fonte oficial ou quando a
// pessoa pergunta "qual é o site", "onde emito", "me manda o link". Só endereços de órgãos oficiais (gov.br,
// planalto, SEFAZ-GO, CAIXA). O teste scripts/testes/linksOficiais.test.ts confere que todo link é https e oficial.
// Regras: nunca pôr site comercial; o "passos" diz o caminho dentro do site oficial, sem prometer o que o site faz
// se a pessoa não tiver acesso (certificado digital, procuração ou gov.br prata/ouro).
// Arquivo puro (sem importar nada), para o navegador e o servidor.

export interface LinkOficial {
  id: string;
  assunto: string;
  url: string;
  /** O que a pessoa encontra/faz lá, em 1 frase. */
  oQueTem: string;
  /** Caminho clique a clique dentro do site oficial (quando o sistema não faz por lá). */
  passos?: string;
  /** Palavras (sem acento, minúsculas) que ligam a pergunta a este link. */
  chaves: string[];
}

export const LINKS_OFICIAIS: LinkOficial[] = [
  { id: 'esocial', assunto: 'eSocial (portal e documentação)', url: 'https://www.gov.br/esocial/pt-br', oQueTem: 'Leiautes, manuais, notas técnicas e o acesso ao eSocial Web (empresa).', passos: 'Abra o site, clique em "Acesso ao sistema" e entre com o certificado digital da empresa ou do procurador; o menu "Documentação técnica" tem leiautes e manuais.', chaves: ['esocial', 's-1200', 's-1299', 's-2200', 's-2299', 's-2230', 's-2220', 's-2240', 'evento', 'leiaute', 'mos', 'manual de orientacao'] },
  { id: 'fgts_digital', assunto: 'FGTS Digital (guia do FGTS)', url: 'https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/fgtsdigital', oQueTem: 'Emissão da GFD (guia do FGTS Digital), consulta de débitos e manuais do FGTS Digital.', passos: 'Abra o site, clique em "Acessar o FGTS Digital", entre com gov.br (certificado ou procuração), menu "Gestão de Guias" > "Emissão de Guia Rápida" ou "Emissão de Guia Parametrizada".', chaves: ['fgts digital', 'gfd', 'guia do fgts', 'fgts', 'multa rescisoria', 'guia rapida'] },
  { id: 'lei_8036', assunto: 'Lei do FGTS (Lei 8.036/1990)', url: 'https://www.planalto.gov.br/ccivil_03/leis/l8036consol.htm', oQueTem: 'Texto oficial da Lei 8.036/1990 (depósito de 8%, multa de 40%, saque, prazos).', chaves: ['lei 8036', '8.036', 'lei do fgts', 'deposito do fgts', '40%'] },
  { id: 'clt', assunto: 'CLT (Decreto-Lei 5.452/1943)', url: 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm', oQueTem: 'Texto oficial e atualizado da CLT (jornada, férias, rescisão, aviso prévio, horas extras).', chaves: ['clt', 'consolidacao das leis do trabalho', 'ferias', 'rescisao', 'aviso previo', 'hora extra', 'horas extras', 'jornada', 'experiencia', 'adicional noturno', 'insalubridade', 'periculosidade', 'justa causa', 'art.'] },
  { id: 'lei_8212', assunto: 'Lei 8.212/1991 (custeio da Previdência / INSS)', url: 'https://www.planalto.gov.br/ccivil_03/leis/l8212cons.htm', oQueTem: 'Contribuições ao INSS da empresa e do segurado, salário de contribuição (art. 28), prazos e multas.', chaves: ['lei 8212', '8.212', 'inss', 'contribuicao previdenciaria', 'salario de contribuicao', 'cpp', 'rat', 'terceiros'] },
  { id: 'lei_13467', assunto: 'Reforma Trabalhista (Lei 13.467/2017)', url: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13467.htm', oQueTem: 'Texto da reforma trabalhista (intermitente, banco de horas, acordo x convenção).', chaves: ['reforma trabalhista', '13.467', '13467', 'intermitente', 'banco de horas'] },
  { id: 'mte_normas', assunto: 'Ministério do Trabalho (NRs, convenções, normas)', url: 'https://www.gov.br/trabalho-e-emprego/pt-br', oQueTem: 'Normas regulamentadoras (NR), portarias do MTE e serviços ao empregador.', chaves: ['mte', 'ministerio do trabalho', 'nr ', 'norma regulamentadora', 'portaria', 'seguro-desemprego', 'caged'] },
  { id: 'mediador', assunto: 'Mediador (convenções e acordos coletivos registrados)', url: 'https://mediador.trabalho.gov.br/sistemas/mediador/ConsultarInstColetivo', oQueTem: 'Consulta pública das convenções e acordos coletivos registrados no MTE.', passos: 'Abra o site, escolha "Convenção coletiva", informe a UF, o município e o CNPJ ou nome do sindicato e clique em "Pesquisar".', chaves: ['convencao coletiva', 'cct', 'acordo coletivo', 'mediador', 'sindicato', 'piso', 'data-base'] },
  { id: 'ecac', assunto: 'e-CAC (Receita Federal)', url: 'https://cav.receita.fazenda.gov.br/autenticacao/login', oQueTem: 'Situação fiscal, certidões, parcelamentos, caixa postal, DCTFWeb e procurações eletrônicas.', passos: 'Abra o site, entre com gov.br ou certificado digital; para atuar por um cliente, clique em "Alterar perfil de acesso" e informe o CNPJ (exige procuração eletrônica).', chaves: ['e-cac', 'ecac', 'situacao fiscal', 'procuracao', 'caixa postal', 'pendencia na receita', 'parcelamento'] },
  { id: 'dctfweb', assunto: 'DCTFWeb (Receita Federal)', url: 'https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/dctfweb', oQueTem: 'Manual, prazos e orientação da DCTFWeb; emissão do DARF da DCTFWeb fica no e-CAC.', passos: 'Para transmitir ou emitir o DARF: e-CAC > "Declarações e Demonstrativos" > "DCTFWeb" > escolha a competência > "Emitir guia" ou "Transmitir".', chaves: ['dctfweb', 'dctf web', 'darf da dctfweb', 'mit', 'dctf'] },
  { id: 'reinf', assunto: 'EFD-Reinf (Receita Federal)', url: 'https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/efd-reinf', oQueTem: 'Leiautes, manuais e prazos da EFD-Reinf (retenções, CPRB, R-4000).', chaves: ['reinf', 'efd-reinf', 'r-2010', 'r-4020', 'r-1000', 'cprb'] },
  { id: 'receita_tabelas_irrf', assunto: 'Tabelas do IRRF (Receita Federal)', url: 'https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas', oQueTem: 'Tabelas progressivas do Imposto de Renda na fonte, por ano.', chaves: ['irrf', 'imposto de renda', 'tabela do ir', 'tabela progressiva', 'dependente', 'desconto simplificado'] },
  { id: 'inss_tabela', assunto: 'Tabela de contribuição do INSS (Previdência)', url: 'https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal', oQueTem: 'Faixas e alíquotas de contribuição do segurado empregado no ano.', chaves: ['tabela do inss', 'aliquota do inss', 'faixa do inss', 'teto do inss'] },
  { id: 'simples', assunto: 'Portal do Simples Nacional (PGDAS-D, DAS, DEFIS)', url: 'https://www8.receita.fazenda.gov.br/SimplesNacional/', oQueTem: 'PGDAS-D, emissão do DAS, DEFIS, opção e consulta de optantes do Simples Nacional.', passos: 'Abra o site, clique em "Simples - Serviços" > "Cálculo e Declaração" > "PGDAS-D e DEFIS"; entre com certificado digital ou código de acesso.', chaves: ['simples nacional', 'pgdas', 'pgdas-d', 'das', 'defis', 'anexo do simples', 'fator r', 'optante'] },
  { id: 'lc_123', assunto: 'Lei Complementar 123/2006 (Simples Nacional)', url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm', oQueTem: 'Texto oficial do Estatuto da Microempresa (faixas, anexos, MEI, exclusão).', chaves: ['lc 123', 'lei complementar 123', '123/2006', 'mei', 'microempresa', 'exclusao do simples'] },
  { id: 'mei', assunto: 'Portal do Empreendedor (MEI)', url: 'https://www.gov.br/empresas-e-negocios/pt-br/empreendedor', oQueTem: 'Abertura, DAS-MEI, declaração anual (DASN-SIMEI) e baixa do MEI.', chaves: ['mei', 'das-mei', 'dasn', 'simei', 'microempreendedor'] },
  { id: 'nfe', assunto: 'Portal da NF-e (Nota Fiscal Eletrônica)', url: 'https://www.nfe.fazenda.gov.br/portal/principal.aspx', oQueTem: 'Notas técnicas, consulta de NF-e pela chave e situação dos serviços da SEFAZ.', passos: 'Para consultar uma nota: menu "Consultar NF-e", cole a chave de 44 dígitos e resolva o captcha.', chaves: ['nf-e', 'nfe', 'nota fiscal eletronica', 'chave de acesso', 'nota tecnica', 'nfc-e', 'manifestacao do destinatario'] },
  { id: 'nfse', assunto: 'NFS-e Nacional (nota de serviço)', url: 'https://www.gov.br/nfse/pt-br', oQueTem: 'Emissor nacional da NFS-e, documentação e municípios aderentes.', chaves: ['nfs-e', 'nfse', 'nota de servico', 'iss', 'emissor nacional'] },
  { id: 'sefaz_go', assunto: 'SEFAZ Goiás (ICMS, DARE, certidão, inscrição estadual)', url: 'https://goias.gov.br/economia/', oQueTem: 'Serviços da Secretaria da Economia de Goiás: DARE, certidão negativa estadual, inscrição estadual, legislação do ICMS-GO.', passos: 'Abra o site e use "Serviços" (DARE, certidões, Cadastro de Contribuintes); a legislação do ICMS-GO (RCTE) fica em "Legislação".', chaves: ['sefaz-go', 'sefaz go', 'sefaz', 'goias', 'dare', 'icms', 'inscricao estadual', 'rcte', 'cnd estadual', 'certidao estadual'] },
  { id: 'sped', assunto: 'SPED (ECD, ECF, EFD ICMS/IPI, EFD Contribuições)', url: 'https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/sped-sistema-publico-de-escrituracao-digital', oQueTem: 'Programas validadores (PVA), manuais e prazos da ECD, ECF, EFD ICMS/IPI e EFD Contribuições.', chaves: ['sped', 'ecd', 'ecf', 'efd', 'efd icms', 'efd contribuicoes', 'sped fiscal', 'pva', 'escrituracao'] },
  { id: 'reforma_tributaria', assunto: 'Reforma Tributária do consumo (CBS e IBS — LC 214/2025)', url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm', oQueTem: 'Texto oficial da LC 214/2025 (CBS, IBS, Imposto Seletivo, regras de transição).', chaves: ['reforma tributaria', 'cbs', 'ibs', 'imposto seletivo', 'lc 214', '214/2025', 'split payment'] },
  { id: 'certidao_federal', assunto: 'Certidão negativa federal (CND da Receita/PGFN)', url: 'https://servicos.receitafederal.gov.br/servico/certidoes/', oQueTem: 'Emissão e conferência da certidão de débitos federais (CND/CPEND).', passos: 'Abra o site, escolha "Pessoa Jurídica", informe o CNPJ e clique em "Emitir certidão".', chaves: ['cnd federal', 'certidao negativa', 'certidao federal', 'cpend', 'pgfn'] },
  { id: 'crf_fgts', assunto: 'CRF do FGTS (Certificado de Regularidade — CAIXA)', url: 'https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf', oQueTem: 'Emissão do Certificado de Regularidade do FGTS da empresa.', passos: 'Abra o site, informe o CNPJ e a UF, resolva o captcha e clique em "Consultar"; depois "Obter certificado".', chaves: ['crf', 'regularidade do fgts', 'certificado de regularidade', 'cnd do fgts'] },
  { id: 'cndt', assunto: 'CNDT (Certidão Negativa de Débitos Trabalhistas — TST)', url: 'https://cndt-certidao.tst.jus.br/inicio.faces', oQueTem: 'Emissão da certidão negativa de débitos trabalhistas.', chaves: ['cndt', 'debitos trabalhistas', 'certidao trabalhista'] },
  { id: 'cnpj', assunto: 'Comprovante do CNPJ (Receita Federal)', url: 'https://solucoes.receita.fazenda.gov.br/servicos/cnpjreva/cnpjreva_solicitacao.asp', oQueTem: 'Cartão do CNPJ com situação cadastral, CNAE e endereço.', chaves: ['cartao cnpj', 'comprovante do cnpj', 'situacao cadastral', 'cnae'] },
  { id: 'cfc_normas', assunto: 'Normas contábeis (NBC — Conselho Federal de Contabilidade)', url: 'https://cfc.org.br/tecnica/normas-brasileiras-de-contabilidade/', oQueTem: 'Normas Brasileiras de Contabilidade (NBC TG, ITG 1000, ITG 2000) oficiais do CFC.', chaves: ['nbc', 'itg', 'itg 1000', 'itg 2000', 'cpc', 'norma contabil', 'cfc'] },
  { id: 'lei_6404', assunto: 'Lei das S.A. (Lei 6.404/1976 — demonstrações contábeis)', url: 'https://www.planalto.gov.br/ccivil_03/leis/l6404consol.htm', oQueTem: 'Regras de escrituração e demonstrações (balanço, DRE) que valem também como referência para as limitadas.', chaves: ['6.404', '6404', 'lei das sa', 'balanco', 'dre', 'demonstracoes contabeis'] },
];

const normalizar = (t: unknown) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Links oficiais que combinam com o texto (pergunta ou assunto), do mais para o menos citado. Vazio se nada combina. */
export function linksOficiaisPara(texto: unknown, limite = 4): LinkOficial[] {
  const t = ` ${normalizar(texto)} `;
  if (!t.trim()) return [];
  return LINKS_OFICIAIS
    .map((l) => ({ l, pontos: l.chaves.reduce((s, c) => s + (t.includes(c) ? c.length : 0), 0) }))
    .filter((x) => x.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos)
    .slice(0, Math.max(1, limite))
    .map((x) => x.l);
}

/** Domínio é de órgão oficial? (mesma régua das fontes da pesquisa na web, mais CFC, conselho federal criado por lei). */
export function ehLinkOficial(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'gov.br' || h.endsWith('.gov.br') || h.endsWith('.leg.br') || h.endsWith('.jus.br') || h === 'cfc.org.br';
  } catch { return false; }
}
