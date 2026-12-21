import type { ReactNode } from 'react';
import { AccountsSection } from '@/app-connections';
import type { SectionId } from '@/routes';
import { AppleHealthSection } from '@/settings/apple-health';
import { HomeAssistantSection } from '@/settings/home-assistant';
import { WhatsAppSection } from '@/settings/whatsapp';
import { UsageSection } from '@/settings/usage';
import { AboutYouSection } from './AboutYouSection';
import { AccountSection } from './AccountSection';
import { AdvancedSection } from './AdvancedSection';
import { ComputersSection } from './ComputersSection';
import { GeneralSection } from './GeneralSection';
import { JobSearchSection } from './JobSearchSection';
import { ModelsSection } from './ModelsSection';
import { PeopleSection } from './PeopleSection';
import { PhoneSection } from './PhoneSection';
import { SafetySection } from './SafetySection';
import { SecretsSection } from './SecretsSection';
import { ServicesSection } from './ServicesSection';
import { SkillsEditor } from './SkillsEditor';
import { ToolsSection } from './ToolsSection';
import { VoiceSection } from './voice/VoiceSection';
import { WebSearchSection } from './web-search/WebSearchSection';

type Go = (section: SectionId) => void;

const PAGES: Record<SectionId, (go: Go) => ReactNode> = {
  general: (go) => <GeneralSection go={go} />,
  services: () => <ServicesSection />,
  account: () => <AccountSection />,
  about: () => <AboutYouSection />,
  people: () => <PeopleSection />,
  models: () => <ModelsSection />,
  tools: (go) => <ToolsSection go={go} />,
  'app-connections': (go) => <AccountsSection go={go} />,
  voice: () => <VoiceSection />,
  phone: () => <PhoneSection />,
  'web-search': () => <WebSearchSection />,
  'job-search': () => <JobSearchSection />,
  'home-assistant': () => <HomeAssistantSection />,
  'apple-health': () => <AppleHealthSection />,
  whatsapp: () => <WhatsAppSection />,
  computers: () => <ComputersSection />,
  usage: () => <UsageSection />,
  secrets: () => <SecretsSection />,
  safety: (go) => <SafetySection go={go} />,
  skills: () => <SkillsEditor />,
  advanced: () => <AdvancedSection />,
};

export function SettingsPage({ id, go }: { id: SectionId; go: Go }) {
  return PAGES[id](go);
}
