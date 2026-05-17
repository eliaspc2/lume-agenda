import test from 'node:test';
import assert from 'node:assert/strict';

import { shouldProcessInbound } from '../src/assistant/policy.js';

test('private messages are accepted only from admin', () => {
  assert.equal(shouldProcessInbound({
    message: { fromMe: false, chatJid: '351910000000@s.whatsapp.net', participantJid: '351910000000@s.whatsapp.net', text: 'status' },
    adminJid: '351910000000@s.whatsapp.net',
    selfJids: ['351999999999@s.whatsapp.net'],
    nameTags: ['@lume'],
  }).allowed, true);

  assert.equal(shouldProcessInbound({
    message: { fromMe: false, chatJid: '351920000000@s.whatsapp.net', participantJid: '351920000000@s.whatsapp.net', text: 'status' },
    adminJid: '351910000000@s.whatsapp.net',
    selfJids: ['351999999999@s.whatsapp.net'],
    nameTags: ['@lume'],
  }).allowed, false);
});

test('group messages require tag, mention or reply to bot', () => {
  const base = {
    fromMe: false,
    chatJid: '120363@g.us',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    text: 'ola',
  };

  assert.equal(shouldProcessInbound({
    message: base,
    adminJid: '351910000000@s.whatsapp.net',
    selfJids: ['351999999999@s.whatsapp.net'],
    nameTags: ['@lume'],
  }).allowed, false);

  assert.equal(shouldProcessInbound({
    message: { ...base, text: '@lume agenda' },
    adminJid: '351910000000@s.whatsapp.net',
    selfJids: ['351999999999@s.whatsapp.net'],
    nameTags: ['@lume'],
  }).allowed, true);

  assert.equal(shouldProcessInbound({
    message: { ...base, quotedParticipantJid: '351999999999@s.whatsapp.net' },
    adminJid: '351910000000@s.whatsapp.net',
    selfJids: ['351999999999@s.whatsapp.net'],
    nameTags: ['@lume'],
  }).allowed, true);
});
