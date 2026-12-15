import { Link } from '@tanstack/react-router';

export function GroupUnavailable() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-base font-medium">This group isn’t available</h1>
      <p className="text-sm text-muted-foreground">It may have been left or removed.</p>
      <Link
        to="/"
        className="mt-1 inline-flex h-9 items-center rounded-[8px] bg-primary px-4 text-sm font-medium text-primary-foreground"
      >
        Go home
      </Link>
    </div>
  );
}
