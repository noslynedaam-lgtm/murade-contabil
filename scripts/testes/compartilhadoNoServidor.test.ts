import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chaveServidorDe } from '../../src/utils/compartilhadoNoServidor';

test('chave do servidor sem o CNPJ e só com caracteres permitidos', () => {
  assert.equal(chaveServidorDe('12.345.678/0001-90', 'murade_ecf_real_12345678000190_2025'), 'murade_ecf_real__2025');
  assert.equal(chaveServidorDe('12345678000190', 'murade_ecd_form_12345678000190_naturezas'), 'murade_ecd_form__naturezas');
});
