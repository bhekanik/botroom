import {
  Blocks,
  BookOpen,
  Calendar,
  CheckSquare,
  Cloud,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GitBranch,
  HardDrive,
  Kanban,
  Layers,
  Mail,
  MessageSquare,
  PenTool,
  type LucideIcon,
} from 'lucide-react';

export const LEGACY_GOOGLE = new Set([
  'gmail',
  'googlecalendar',
  'googledrive',
  'googlesheets',
  'googledocs',
]);

export function isConnectableApp(id: string): boolean {
  return !LEGACY_GOOGLE.has(id);
}

export type AppMeta = {
  description: string;
  keywords: string;
  icon: LucideIcon;
};

const APP_META: Record<string, AppMeta> = {
  googlesuper: {
    description: 'Gmail, Calendar, Drive, Docs and Sheets in one sign-in.',
    keywords: 'google gmail mail email calendar drive docs sheets workspace',
    icon: Mail,
  },
  github: {
    description:
      'Read repositories, issues, pull requests, code and Actions runs; open issues and PRs.',
    keywords: 'github code git repo pull request pr issues actions workflows ci checks jobs status',
    icon: GitBranch,
  },
  notion: {
    description: 'Search pages and databases, read markdown and create notes.',
    keywords: 'notion wiki docs pages database notes',
    icon: BookOpen,
  },
  slack: {
    description: 'List channels, search messages and send replies.',
    keywords: 'slack chat messages channels team',
    icon: MessageSquare,
  },
  linear: {
    description: 'Search and list issues, inspect projects and create tickets.',
    keywords: 'linear issues tickets sprints engineering',
    icon: Kanban,
  },
  todoist: {
    description: 'Read tasks and projects, add new tasks and complete them.',
    keywords: 'todoist tasks todo checklist reminders',
    icon: CheckSquare,
  },
  outlook: {
    description: 'Search and read Outlook mail, check calendar events and send email.',
    keywords: 'outlook microsoft mail email calendar office 365',
    icon: Mail,
  },
  one_drive: {
    description: 'Search and read files stored in Microsoft OneDrive.',
    keywords: 'onedrive microsoft files cloud storage',
    icon: Cloud,
  },
  jira: {
    description: 'Search Jira issues with JQL, inspect tickets and add comments.',
    keywords: 'jira atlassian issues tickets sprint',
    icon: Layers,
  },
  confluence: {
    description: 'Search Confluence spaces and pages, read docs and draft pages.',
    keywords: 'confluence atlassian wiki docs pages',
    icon: FileText,
  },
  figma: {
    description: 'Inspect Figma files, projects and design comments.',
    keywords: 'figma design ui mockups comments',
    icon: PenTool,
  },
  dropbox: {
    description: 'Search and browse files in Dropbox.',
    keywords: 'dropbox files storage cloud',
    icon: HardDrive,
  },
  gmail: {
    description: 'Earlier Gmail connection.',
    keywords: 'gmail mail email',
    icon: Mail,
  },
  googlecalendar: {
    description: 'Earlier Google Calendar connection.',
    keywords: 'calendar events schedule',
    icon: Calendar,
  },
  googledrive: {
    description: 'Earlier Google Drive connection.',
    keywords: 'drive files',
    icon: FolderOpen,
  },
  googlesheets: {
    description: 'Earlier Google Sheets connection.',
    keywords: 'sheets spreadsheets',
    icon: FileSpreadsheet,
  },
  googledocs: {
    description: 'Earlier Google Docs connection.',
    keywords: 'docs documents',
    icon: FileText,
  },
};

export function appMeta(id: string): AppMeta {
  return (
    APP_META[id] ?? {
      description: 'Connect this app so your own bots can use it.',
      keywords: id,
      icon: Blocks,
    }
  );
}
