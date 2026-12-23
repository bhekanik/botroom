import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Group, Help, InlineError, Row, SectionTitle, StatusDot, type Tone } from '@/forms';
import {
  httpsOnly,
  matchesFilter,
  useOutsideServices,
  type OutsideService,
  type ServiceReference,
  type Technology,
} from './outside-services-data';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const STATES: Record<OutsideService['state'], { label: string; tone: Tone }> = {
  on: { label: 'On for you', tone: 'online' },
  off: { label: 'Off', tone: 'off' },
  ready: { label: 'Ready, no setup', tone: 'online' },
  host: { label: 'Part of hosting', tone: 'off' },
  computer: { label: 'Runs on your computer', tone: 'off' },
  unknown: { label: 'Can’t tell right now', tone: 'attention' },
};
const KINDS: Record<Technology['kind'], string> = {
  'open-source': 'Open source',
  'self-hosted': 'Self-hosted',
};

export function ServicesSection() {
  const { data, isPending, isError, refetch } = useOutsideServices();
  const [query, setQuery] = useState('');
  if (isPending)
    return (
      <div className="flex flex-col gap-7">
        <SectionTitle>Services & technology</SectionTitle>
        <p role="status" className="px-1 text-sm text-muted-foreground">
          Loading…
        </p>
      </div>
    );
  if (isError && !data) {
    return (
      <div className="flex flex-col gap-7">
        <SectionTitle>Services & technology</SectionTitle>
        <InlineError message="Couldn’t load this list." />
        <Button onClick={() => void refetch()} variant="outline" className="w-fit">
          Try again
        </Button>
      </div>
    );
  }
  const groupLabel = (id: string) => data.groups.find((group) => group.id === id)?.label ?? '';
  const runsOnLabel = (id: string) => data.runsOn.find((place) => place.id === id)?.label ?? '';
  const services = data.services.filter((service) =>
    matchesFilter(
      query,
      service.name,
      service.purpose,
      service.receives,
      groupLabel(service.group),
    ),
  );
  const technologies = data.technologies.filter((item) =>
    matchesFilter(
      query,
      item.name,
      item.what,
      item.license,
      KINDS[item.kind],
      runsOnLabel(item.runsOn),
    ),
  );
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Services & technology</SectionTitle>
      <div className="flex flex-col gap-2">
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Filter services and technology"
          placeholder="Filter services and technology"
        />
        <Help>
          Links checked on {data.checked}. Terms can change, so read the current version before you
          rely on it.
        </Help>
      </div>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h3 className="px-1 text-base font-medium">Services that receive data</h3>
          <Help>
            A service receives nothing until it is in use. Bots can also open public web pages, and
            those sites see that visit.
          </Help>
        </div>
        {data.groups.map((group) => {
          const rows = services.filter((service) => service.group === group.id);
          return (
            rows.length > 0 && (
              <Group key={group.id} title={group.label}>
                {rows.map((service) => (
                  <ServiceRow key={service.id} service={service} />
                ))}
              </Group>
            )
          );
        })}
        {services.length === 0 && (
          <p role="status" className="break-words px-1 text-sm text-muted-foreground">
            No service matches “{query}”.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h3 className="px-1 text-base font-medium">Built with</h3>
          <Help>
            The main open-source and self-hosted software, with its licence and the version in use.
          </Help>
        </div>
        {data.runsOn.map((place) => {
          const rows = technologies.filter((item) => item.runsOn === place.id);
          return (
            rows.length > 0 && (
              <Group key={place.id} title={place.label}>
                {rows.map((item) => (
                  <TechnologyRow key={item.name} technology={item} />
                ))}
              </Group>
            )
          );
        })}
        {technologies.length === 0 && (
          <p role="status" className="break-words px-1 text-sm text-muted-foreground">
            No technology matches “{query}”.
          </p>
        )}
      </div>
    </div>
  );
}

function ServiceRow({ service }: { service: OutsideService }) {
  const state = STATES[service.state];
  return (
    <article aria-label={service.name} className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <h4 className="min-w-0 text-base">{service.name}</h4>
        <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground">
          <StatusDot tone={state.tone} />
          {state.label}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{service.purpose}</p>
      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">Receives</dt>
        <dd className="break-words">{service.receives}</dd>
        {service.accounts === 'owner' && (
          <>
            <dt className="text-muted-foreground">Used by</dt>
            <dd>{service.allowed ? 'Only you, as workspace owner' : 'Only the workspace owner'}</dd>
          </>
        )}
        <dt className="text-muted-foreground">DPA</dt>
        <dd className="break-words">
          <Reference reference={service.dpa} label="Data processing terms" />
        </dd>
        <dt className="text-muted-foreground">Privacy</dt>
        <dd className="break-words">
          <Reference reference={service.privacy} label="Privacy policy" />
        </dd>
      </dl>
    </article>
  );
}

function Reference({ reference, label }: { reference: ServiceReference; label: string }) {
  const url = httpsOnly(reference.url),
    infoUrl = httpsOnly(reference.infoUrl);
  if (url) return <OutsideLink url={url}>{label}</OutsideLink>;
  return (
    <span className="flex flex-col gap-0.5">
      <span>{reference.note}</span>
      {infoUrl && <OutsideLink url={infoUrl}>Where to ask</OutsideLink>}
    </span>
  );
}

function OutsideLink({ url, children }: { url: string; children: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex w-fit items-center gap-1 rounded-[4px] underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground"
    >
      {children}
      <ExternalLink aria-hidden className="size-3" strokeWidth={1.75} />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function TechnologyRow({ technology }: { technology: Technology }) {
  const url = httpsOnly(technology.url);
  const details = [
    technology.license,
    technology.version && `v${technology.version}`,
    KINDS[technology.kind],
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Row
      label={url ? <OutsideLink url={url}>{technology.name}</OutsideLink> : technology.name}
      help={
        <>
          <span className="block">{technology.what}</span>
          <span className="block tabular">{details}</span>
        </>
      }
    />
  );
}
