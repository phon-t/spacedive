export interface SlashCommandDef {
  command: string;
  usage: string;
  description: string;
  category: 'mode' | 'overlay' | 'speed' | 'session';
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  { command: '/teach', usage: '/teach', description: 'Draw & explain, zero clicks', category: 'mode' },
  { command: '/act', usage: '/act', description: 'Full desktop control enabled', category: 'mode' },
  { command: '/reply', usage: '/reply <text|voice>', description: 'Text or spoken replies', category: 'mode' },
  { command: '/clear', usage: '/clear', description: 'Clear all overlay drawings', category: 'overlay' },
  { command: '/spotlight', usage: '/spotlight <target>', description: 'Spotlight a UI control', category: 'overlay' },
  { command: '/note', usage: '/note <paper|graphite|amber|mint|slate|coral>', description: 'Set note color', category: 'overlay' },
  { command: '/speed', usage: '/speed <deliberate|balanced|fast>', description: 'Set cursor glide pace', category: 'speed' },
  { command: '/model', usage: '/model <default|fastest>', description: 'Switch reasoning speed tier', category: 'speed' },
  { command: '/remember', usage: '/remember <preference>', description: 'Save a user preference', category: 'session' },
  { command: '/export', usage: '/export', description: 'Export Markdown audit report', category: 'session' },
  { command: '/settings', usage: '/settings', description: 'Open Providers & Settings', category: 'session' },
  { command: '/new', usage: '/new', description: 'Start a fresh session & clear context', category: 'session' },
  { command: '/stop', usage: '/stop', description: 'Interrupt active task', category: 'session' },
];

export interface ParsedSlashCommand {
  command: string;
  arg: string;
}

export function parseSlashCommand(input: string): ParsedSlashCommand | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;
  const spaceIdx = trimmed.indexOf(' ');
  if (spaceIdx === -1) {
    return { command: trimmed.toLowerCase(), arg: '' };
  }
  return {
    command: trimmed.slice(0, spaceIdx).toLowerCase(),
    arg: trimmed.slice(spaceIdx + 1).trim(),
  };
}

export function filterSlashCommands(input: string): SlashCommandDef[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/') || trimmed.includes(' ')) return [];
  const prefix = trimmed.toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.command.startsWith(prefix));
}
