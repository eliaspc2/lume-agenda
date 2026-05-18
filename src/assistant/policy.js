export function shouldProcessInbound({ message, adminJid, selfJids, nameTags, authorizedGroupJids = null }) {
  if (message.fromMe) {
    return { allowed: false, reason: 'from_me' };
  }

  if (!message.groupJid) {
    const adminJids = Array.isArray(adminJid) ? adminJid : [adminJid];
    if (adminJids.some((jid) => sameJid(message.participantJid, jid) || sameJid(message.chatJid, jid))) {
      return { allowed: true, reason: 'admin_private' };
    }

    return { allowed: false, reason: 'private_not_admin' };
  }

  if (authorizedGroupJids && !authorizedGroupJids.some((jid) => sameJid(message.groupJid, jid))) {
    return { allowed: false, reason: 'group_not_authorized' };
  }

  const taggedByMention = (message.mentionedJids ?? []).some((jid) => selfJids.some((selfJid) => sameJid(jid, selfJid)));
  const taggedByText = nameTags.some((tag) => containsNameTag(message.text, tag));
  const replyToBot = message.quotedParticipantJid
    ? selfJids.some((selfJid) => sameJid(message.quotedParticipantJid, selfJid))
    : false;

  if (taggedByMention || taggedByText || replyToBot) {
    return { allowed: true, reason: replyToBot ? 'group_reply_to_bot' : 'group_tagged' };
  }

  return { allowed: false, reason: 'group_requires_tag_or_reply' };
}

export function sameJid(left, right) {
  return normalizeJid(left) !== '' && normalizeJid(left) === normalizeJid(right);
}

export function normalizeJid(value) {
  const trimmed = String(value ?? '').trim();
  const at = trimmed.indexOf('@');
  if (at < 0) {
    return trimmed;
  }

  return `${trimmed.slice(0, at).replace(/:\d+$/u, '')}@${trimmed.slice(at + 1).toLowerCase()}`;
}

function containsNameTag(text, tag) {
  const normalizedText = normalizeTextForTag(text);
  const normalizedTag = normalizeTextForTag(tag).replace(/^@/u, '');
  if (!normalizedTag) {
    return false;
  }

  return new RegExp(`(^|\\s)@?${escapeRegExp(normalizedTag)}(\\s|$)`, 'iu').test(normalizedText);
}

function normalizeTextForTag(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}@]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
