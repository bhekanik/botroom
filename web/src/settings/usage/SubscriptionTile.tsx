import { formatTokens, type Usage } from '@/data';
import { Delta, Tile } from './UsageTile';

export function SubscriptionTile({ usage }: { usage: Usage }) {
  const plans = usage.plans.filter((plan) => plan.tokens > 0 || plan.unreported > 0);
  return (
    <Tile
      label="Subscription usage"
      value={`${formatTokens(usage.plans.reduce((sum, plan) => sum + plan.tokens, 0))} tokens`}
    >
      <Delta
        current={usage.plans.reduce((s, p) => s + p.tokens, 0)}
        previous={usage.plans.reduce((s, p) => s + p.previousTokens, 0)}
        usage={usage}
      />
      {plans.length > 0 && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {plans.map((plan) => (
            <li key={plan.id} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{plan.label}</span>
              <span className="tabular text-foreground/85">
                {plan.tokens > 0 ? formatTokens(plan.tokens) : 'Not reported'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}
