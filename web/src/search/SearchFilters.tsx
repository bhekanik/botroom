import { ArtifactFilter } from './filters/ArtifactFilter';
import { BotFilter } from './filters/BotFilter';
import { DateFilter } from './filters/DateFilter';
import type { FilterProps } from './filters/filter-props';
import { KindFilter } from './filters/KindFilter';
import { PersonFilter } from './filters/PersonFilter';

export function SearchFilters(props: FilterProps) {
  return (
    <div
      role="group"
      aria-label="Filters"
      className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
    >
      <BotFilter {...props} />
      <KindFilter {...props} />
      <DateFilter {...props} />
      <PersonFilter {...props} />
      <ArtifactFilter {...props} />
    </div>
  );
}
