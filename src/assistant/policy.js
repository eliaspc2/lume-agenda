export function shouldProcessInbound({ message, adminJid, selfJids, nameTags }) {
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

  const taggedByMention = (message.mentionedJids ?? []).some((jid) => selfJids.some((selfJid) => sameJid(jid, selfJid)));
  const taggedByText = nameTags.some((tag) => message.text.toLowerCase().includes(tag.toLowerCase()));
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
