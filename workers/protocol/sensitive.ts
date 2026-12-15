export function sensitive(value: string): boolean {
  return /(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*\S{6,}|AKIA[A-Z0-9]{16})/i.test(
    value,
  );
}
