import { Badge } from '@/components/ui/badge';
export function TierLabel({ tier }: { tier: string }) {
  const label = tier === 'fast' ? 'Fast' : tier === 'strongest' ? 'Strongest' : null;
  if (!label) return null;
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {label}
    </Badge>
  );
}
