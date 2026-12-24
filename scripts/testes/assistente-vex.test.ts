// A assistente se chama Vex (dono, 24/12/2026: "Vex, para a pessoa não ficar chamando de Rex"). Este arquivo é igual nos sistemas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chamouAssistente, comNomesAtuais, frasesComAssistente, NOME_ASSISTENTE, semNomeDaAssistente } from '../../src/utils/marca';
import { prepararTextoParaFala } from '../../src/utils/vozNaturalPtBr';
import { ehComandoParar } from '../../src/utils/agenteParar';

test('o nome na tela é Vex; na fala é "Vécs", e o nome do escritório não muda', () => {
  assert.equal(NOME_ASSISTENTE, 'Vex');
  assert.match(prepararTextoParaFala('Oi, eu sou a Vex. Diga "Vex, abre a folha".'), /sou a Vécs\..*Vécs, abre/);
  assert.doesNotMatch(prepararTextoParaFala('Convexo e vexame não mudam.'), /Vécs|vécs/);
  assert.doesNotMatch(prepararTextoParaFala('A Vex responde.'), /rex/i);
  assert.match(prepararTextoParaFala('Murad Contabilidade'), /Murád Contabilidade/);
});

test('chamada por voz: Vex, os erros de transcrição e o nome antigo', () => {
  for (const n of ['Vex', 'vex', 'VEX', 'véx', 'Vecs', 'vequis', 'Rex', 'becks', 'Becks', 'Murad', 'Murade', 'Mourad', 'Murat', 'mu rad']) {
    assert.equal(chamouAssistente(`${n}, abre a folha`), true, n);
    assert.equal(chamouAssistente(`ei ${n} abre a folha`), true, `ei ${n}`);
    assert.equal(semNomeDaAssistente(`Ei ${n}, abre as férias`), 'abre as férias', n);
  }
  for (const f of ['vex', 'oi Vex', 'por favor vex me ajuda']) assert.equal(chamouAssistente(f), true, f);
  for (const f of ['vez, abre a folha', 'Vez me mostra as guias', 'vez abre a folha', 'vês, me ajuda']) assert.equal(chamouAssistente(f), true, f);
  assert.equal(semNomeDaAssistente('Vez me mostra as guias'), 'me mostra as guias');
});

test('conversa comum não ativa', () => {
  for (const f of ['uma vez', 'às vezes', 'talvez', 'era uma vez', 'de vez em quando', 'em vez de abrir a folha', 'mais uma vez me mostra', 'vez ou outra eu erro', 'vez', 'cada vez que abre a folha',
    'talvez, abre a folha', 'às vezes me ajuda', 'o cliente Rex Pet Shop ligou', 'comprei uma becks ontem', 'você vê isso', 'convexo', 'vexame', 'anexo', 'reflexo', 'a nota da empresa três', 'tem vezes que não abre']) {
    assert.equal(chamouAssistente(f), false, f);
    assert.equal(semNomeDaAssistente(f), f, f);
  }
});

test('"Vex, para" interrompe, também quando a voz escreve "vez, para"', () => {
  for (const f of ['Vex, para', 'rex para', 'vez para', 'murad para']) assert.equal(ehComandoParar(f), true, f);
  assert.equal(ehComandoParar('uma vez para cada empresa'), false);
});

test('texto que chega do Agente IA com o nome antigo aparece com o novo', () => {
  assert.equal(comNomesAtuais('Orientação do Consultor Murade com base na lei. A Escola Murade é um adicional.'), 'Orientação do Consultor Vex com base na lei. A Escola Rumvex é um adicional.');
  for (const t of ['Murad Contabilidade', 'Murad Gestão']) assert.equal(comNomesAtuais(t), t);
  assert.deepEqual(frasesComAssistente(['perguntas da murad']), ['perguntas da murad', 'perguntas da vex']);
});
