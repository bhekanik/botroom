import { SectionTitle } from '@/forms';
import { DefaultModels } from './DefaultModels';
import { PickerModels } from './PickerModels';
import { ProvidersList } from './ProvidersList';

export function ModelsSection() {
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Models</SectionTitle>
      <ProvidersList />
      <PickerModels />
      <DefaultModels />
    </div>
  );
}
