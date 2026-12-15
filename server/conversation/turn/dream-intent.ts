export function dreamIntent(content: unknown, source: unknown): boolean {
  return (
    source === 'owner' &&
    typeof content === 'string' &&
    /^(?:please\s+)?(?:dream(?:\s+now)?|consolidate (?:your|my|our) (?:private )?(?:learning|conversations))(?:[.!])?$/i.test(
      content.trim(),
    )
  );
}
