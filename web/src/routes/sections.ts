import { z } from '@/lib/zod-config';
import {
  AudioLines,
  Blocks,
  BookUser,
  ChartColumn,
  Cpu,
  Globe,
  HeartPulse,
  House,
  KeyRound,
  Layers,
  MessageCircle,
  Network,
  PhoneCall,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export const SECTIONS = [
  {
    id: 'account',
    label: 'Account',
    icon: UserRound,
    keywords: [
      'profile',
      'sign in',
      'sign-in',
      'passkeys',
      'devices',
      'QR code',
      'Apple app',
      'password',
      'household',
      'invite',
      'server',
      'origin',
      'address',
      'connection',
      'Tailscale',
      'sign out',
    ],
  },
  {
    id: 'general',
    label: 'General',
    icon: Settings,
    keywords: [
      'appearance',
      'theme',
      'dark mode',
      'light mode',
      'accent',
      'reduce motion',
      'quiet mode',
      'quiet hours',
      'sleep hours',
      'sabbath',
      'Phone calls on iPhone',
      'ring my iPhone',
      'urgent alerts',
      'timezone',
      'time zone',
      'notifications',
      'install',
      'dreaming',
      'Nerd view',
    ],
  },
  {
    id: 'services',
    label: 'Services & technology',
    icon: Network,
    parent: 'general',
    keywords: [
      'DPA',
      'data processing',
      'privacy',
      'third party',
      'processors',
      'vendors',
      'open source',
      'licence',
      'license',
      'built with',
    ],
  },
  {
    id: 'advanced',
    label: 'Advanced',
    icon: SlidersHorizontal,
    parent: 'general',
    keywords: [
      'activity',
      'log',
      'diagnostics',
      'live updates',
      'approval numbers',
      'API token',
      'tokens',
      'script',
    ],
  },
  {
    id: 'about',
    label: 'About you',
    icon: BookUser,
    keywords: ['memory', 'memories', 'personal', 'remember', 'facts', 'me', 'export', 'forget'],
  },
  {
    id: 'people',
    label: 'People',
    icon: Users,
    keywords: ['people', 'contacts', 'family', 'friends', 'colleagues', 'relationships', 'aliases'],
  },
  {
    id: 'models',
    label: 'Models',
    icon: Layers,
    keywords: [
      'ChatGPT',
      'OpenRouter',
      'API key',
      'Ollama',
      'providers',
      'fallback',
      'background',
      'default model',
    ],
  },
  {
    id: 'tools',
    label: 'Tools',
    icon: Blocks,
    keywords: ['integrations', 'connectors', 'keep pages', 'expiry', 'To Do'],
  },
  {
    id: 'app-connections',
    label: 'App connections',
    icon: Blocks,
    parent: 'tools',
    keywords: [
      'connect apps',
      'app permissions',
      'MCP',
      'Gmail',
      'Google',
      'Calendar',
      'Drive',
      'Sheets',
      'Docs',
      'GitHub',
      'Notion',
      'Slack',
      'Linear',
      'Todoist',
      'Outlook',
      'OneDrive',
      'Jira',
      'Confluence',
      'accounts',
      'integrations',
      'Composio',
    ],
  },
  {
    id: 'voice',
    label: 'Voice',
    icon: AudioLines,
    parent: 'tools',
    keywords: [
      'audio',
      'microphone',
      'dictation',
      'live voice calls',
      'speech',
      'read aloud',
      'speak',
      'TTS',
      'STT',
      'Groq',
      'Deepgram',
      'API key',
    ],
  },
  {
    id: 'phone',
    label: 'Phone',
    icon: PhoneCall,
    parent: 'tools',
    keywords: [
      'phone',
      'outbound calls',
      'AgentPhone',
      'Vapi',
      'Twilio',
      'caller ID',
      'takeover',
      'listen',
    ],
  },
  {
    id: 'web-search',
    label: 'Web search',
    icon: Globe,
    parent: 'tools',
    keywords: [
      'search',
      'internet',
      'Tavily',
      'Treg',
      'Reddit',
      'X',
      'Amazon',
      'G2',
      'API key',
      'sources',
      'browse',
      'research',
    ],
  },
  {
    id: 'home-assistant',
    label: 'Home Assistant',
    icon: House,
    parent: 'tools',
    keywords: ['home', 'lights', 'smart home', 'devices', 'token', 'switch'],
  },
  {
    id: 'apple-health',
    label: 'Apple Health',
    icon: HeartPulse,
    parent: 'tools',
    keywords: ['health', 'sleep', 'HRV', 'readiness', 'workouts', 'Apple Watch', 'Fitbit'],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    icon: MessageCircle,
    parent: 'tools',
    keywords: ['whatsapp', 'messages', 'chat', 'phone', 'QR', 'linked devices', 'SIM'],
  },
  {
    id: 'job-search',
    label: 'Job search',
    icon: Search,
    parent: 'tools',
    keywords: ['Firecrawl', 'jobs', 'roles', 'hiring', 'careers', 'API key'],
  },
  {
    id: 'skills',
    label: 'Skills',
    icon: Wrench,
    parent: 'tools',
    keywords: ['instructions', 'import'],
  },
  {
    id: 'computers',
    label: 'Computers',
    icon: Cpu,
    keywords: [
      'coding agents',
      'Codex',
      'Claude Code',
      'pairing',
      'paired',
      'worker',
      'Mac',
      'MacBook',
      'Linux',
      'CLI',
      'local tools',
    ],
  },
  {
    id: 'safety',
    label: 'Safety',
    icon: ShieldCheck,
    keywords: [
      'permissions',
      'trust',
      'rules',
      'approvals',
      'grants',
      'allowed',
      'revoke',
      'audit',
      'allow',
      'auto-review',
      'file access',
    ],
  },
  {
    id: 'secrets',
    label: 'Keys and passwords',
    icon: KeyRound,
    parent: 'safety',
    keywords: ['secrets', 'password', 'API key', 'token', 'credential', 'vault', 'Starling'],
  },
  {
    id: 'usage',
    label: 'Usage & limits',
    icon: ChartColumn,
    keywords: ['usage & costs', 'spending', 'billing', 'cost', 'tokens', 'budgets', 'limits'],
  },
] as const satisfies readonly {
  id: string;
  label: string;
  icon: LucideIcon;
  keywords: readonly string[];
  parent?: string;
}[];

const ALIASES = { permissions: 'safety', trust: 'safety' } as const;

export type SectionId = (typeof SECTIONS)[number]['id'];
export type SettingsParam = SectionId | 'menu';
type Section = (typeof SECTIONS)[number];

const ids = ['menu', ...SECTIONS.map((section) => section.id), ...Object.keys(ALIASES)] as [
  string,
  ...string[],
];
export const settingsParam = z
  .enum(ids)
  .transform((id): SettingsParam =>
    Object.hasOwn(ALIASES, id) ? ALIASES[id as keyof typeof ALIASES] : (id as SettingsParam),
  )
  .optional()
  .catch(undefined);

export const sectionById = (id: SectionId): Section | undefined =>
  SECTIONS.find((section) => section.id === id);

export function sectionLabel(id: SectionId): string {
  return sectionById(id)?.label ?? 'Settings';
}

export function parentOf(id: SectionId): SectionId | null {
  const section = sectionById(id);
  return section && 'parent' in section ? section.parent : null;
}

export function topSection(id: SectionId): SectionId {
  return parentOf(id) ?? id;
}

export const TOP_SECTIONS: readonly Section[] = SECTIONS.filter(
  (section) => !('parent' in section),
);

export function sectionPath(id: SectionId): string {
  const parent = parentOf(id);
  return parent ? `${sectionLabel(parent)} → ${sectionLabel(id)}` : sectionLabel(id);
}
