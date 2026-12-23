import { Link } from '@tanstack/react-router';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';
import { Empty, EmptyDescription } from '@/components/ui/empty';

export function GroupUnavailable() {
  return (
    <Empty className="flex-1 gap-3 py-0">
      <h1 className="text-base font-medium">This group isn’t available</h1>
      <EmptyDescription>It may have been left or removed.</EmptyDescription>
      <Link to="/" className={cn(buttonVariants({ size: 'lg' }), 'mt-1')}>
        Go home
      </Link>
    </Empty>
  );
}
