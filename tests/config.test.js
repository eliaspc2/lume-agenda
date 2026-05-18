import test from 'node:test';
import assert from 'node:assert/strict';

import { normaliseAdminIdentifiers, normalisePhoneToWhatsAppJid } from '../src/config/config.js';

test('admin phone normalizes Portuguese number with country code', () => {
  assert.equal(
    normalisePhoneToWhatsAppJid('+351964947689'),
    '351964947689@s.whatsapp.net',
  );
});

test('admin JID normalization removes device suffix', () => {
  assert.equal(
    normalisePhoneToWhatsAppJid('351964947689:12@s.whatsapp.net'),
    '351964947689@s.whatsapp.net',
  );
});

test('admin config accepts phone and LID aliases', () => {
  assert.deepEqual(
    normaliseAdminIdentifiers(`
      # admin
      +351964947689
      176076613492773@lid
    `),
    [
      '351964947689@s.whatsapp.net',
      '176076613492773@lid',
    ],
  );
});
