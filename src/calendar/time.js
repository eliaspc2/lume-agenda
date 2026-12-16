const RELATIVE_ALERT_PATTERN = /^(\d+)(m|h|d)$/u;
export const SHORT_REMINDER_MINUTES = 15;

export function buildAlertSendAt(eventAt, token) {
  const match = RELATIVE_ALERT_PATTERN.exec(token.trim());
  if (!match) {
    throw new Error(`Invalid alert token "${token}". Use values like ${SHORT_REMINDER_MINUTES}m, 2h or 1d.`);
  }

  const amount = Number.parseInt(match[1], 10);
  const unit = match[2];
  const multiplier = unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return new Date(new Date(eventAt).getTime() - amount * multiplier).toISOString();
}

export function buildPolicyAlertSendAt(eventAt, policy) {
  const eventDate = ensureValidDate(eventAt, 'eventAt');
  const [hours, minutes] = String(policy.time ?? '09:00').split(':').map((part) => Number.parseInt(part, 10));
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) {
    throw new Error(`Invalid alert policy time: ${policy.time}`);
  }

  const sendAt = new Date(eventDate);
  sendAt.setHours(hours, minutes, 0, 0);

  if (policy.kind === 'previous_day_time') {
    sendAt.setDate(sendAt.getDate() - 1);
  }

  return sendAt.toISOString();
}

export function parseAlertTokens(value) {
  return String(value ?? `24h,${SHORT_REMINDER_MINUTES}m`)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ensureValidDate(value, label) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${label} is not a valid date: ${value}`);
  }

  return date;
}
