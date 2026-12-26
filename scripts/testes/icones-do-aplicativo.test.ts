// Pedido do dono (26/12/2026): os ícones do celular e do computador são os antigos e não mudam. O "R" fica só dentro das telas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ICONES: Record<string, string> = {
  'public/apple-touch-icon.png': '99cbc6888a31ae5f49b46069da4beb3fd3a7bace8c0a26b00529d17a2a6697b6',
  'public/favicon-48.png': '7f89b89b94870354e7b164185af49634e221e1828d1b792d7e1d8457160c4b1c',
  'public/icone-app-192.png': '6533955c03dbaf5b82a1b2ff32a50519d32f8ad9ddc48d85e6ad0001c4308c3f',
  'public/icone-app-512.png': '3ae894f1c090b00bb6c9640651bb3ce2dbb6f78505f3280600dd3abb0b0ac32f',
};
test('os ícones do aplicativo são os originais, não o R', () => {
  for (const [arq, soma] of Object.entries(ICONES)) assert.equal(createHash('sha256').update(fs.readFileSync(path.join(RAIZ, arq))).digest('hex'), soma, `${arq} mudou: só com ordem do dono`);
});
