const RELATIVE_ALERT_PATTERN = /^(\d+)(m|h|d)$/u;

export function buildAlertSendAt(eventAt, token) {
  const match = RELATIVE_ALERT_PATTERN.exec(token.trim());
  if (!match) {
    throw new Error(`Invalid alert token "${token}". Use values like 30m, 2h or 1d.`);
  }

  const amount = Number.parseInt(match[1], 10);
  const unit = match[2];
  const multiplier = unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return new Date(new Date(eventAt).getTime() - amount * multiplier).toISOString();
}

export function parseAlertTokens(value) {
  return String(value ?? '24h,30m')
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
