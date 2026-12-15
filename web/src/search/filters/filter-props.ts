import type { SearchPageParams } from '../search-params';

export type FilterProps = {
  params: SearchPageParams;
  onChange: (next: Partial<SearchPageParams>) => void;
};

export const ANY = '';
