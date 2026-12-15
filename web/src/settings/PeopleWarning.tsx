function focusWarning(node: HTMLParagraphElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'nearest' });
}

export function PeopleWarning({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      ref={focusWarning}
      tabIndex={-1}
      role="alert"
      className="scroll-my-4 px-1 text-sm text-destructive"
    >
      {message}
    </p>
  );
}
