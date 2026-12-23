import { Search, X } from 'lucide-react';
import { searchFieldRef } from './field-focus';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';

export function SearchField({
  value,
  onType,
  onClear,
}: {
  value: string;
  onType: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <InputGroup className="h-11">
      <InputGroupAddon className="pl-3.5">
        <Search aria-hidden strokeWidth={1.75} />
      </InputGroupAddon>
      <InputGroupInput
        ref={searchFieldRef}
        type="search"
        value={value}
        onChange={(event) => onType(event.target.value)}
        aria-label="Search what you and your bots have said and made"
        placeholder="Search conversations, decisions, work and memory"
        autoComplete="off"
        spellCheck={false}
        maxLength={500}
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={onClear}>
            <X aria-hidden strokeWidth={1.75} />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
