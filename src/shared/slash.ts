export interface SlashCommandDef {
  command: string;
  usage: string;
  description: string;
  category: 'mode' | 'overlay' | 'speed' | 'session';
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  { command: '/teach', usage: '/teach', description: 'Switch to Teach mode (annotations only, zero OS clicks)', category: 'mode' },
  { command: '/act', usage: '/act', description: 'Switch to Act mode (full desktop control enabled)', category: 'mode' },
  { command: '/clear', usage: '/clear', description: 'Clear all circles, arrows, pointers, spotlights & notes', category: 'overlay' },
  { command: '/spotlight', usage: '/spotlight <target>', description: 'Dim screen & spotlight a specific UI control', category: 'overlay' },
  { command: '/note', usage: '/note <amber|mint|sky|coral|slate|paper>', description: 'Change on-screen note color theme instantly', category: 'overlay' },
  { command: '/speed', usage: '/speed <deliberate|balanced|fast>', description: 'Set cursor glide & typing action speed', category: 'speed' },
  { command: '/model', usage: '/model <default|fastest>', description: 'Switch model thinking speed tier', category: 'speed' },
  { command: '/remember', usage: '/remember <preference>', description: 'Save a durable preference into SpaceDive memory', category: 'session' },
  { command: '/export', usage: '/export', description: 'Download Markdown session audit report (no media saved)', category: 'session' },
  { command: '/settings', usage: '/settings', description: 'Open Providers, Safety, Workflows & Privacy Settings', category: 'session' },
  { command: '/stop', usage: '/stop', description: 'Interrupt active task and clear queued actions', category: 'session' },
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
