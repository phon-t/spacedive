"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SLASH_COMMANDS = void 0;
exports.parseSlashCommand = parseSlashCommand;
exports.filterSlashCommands = filterSlashCommands;
exports.SLASH_COMMANDS = [
    { command: '/teach', usage: '/teach', description: 'Draw & explain, zero clicks', category: 'mode' },
    { command: '/act', usage: '/act', description: 'Full desktop control enabled', category: 'mode' },
    { command: '/reply', usage: '/reply <text|voice>', description: 'Text or spoken replies', category: 'mode' },
    { command: '/clear', usage: '/clear', description: 'Clear all overlay drawings', category: 'overlay' },
    { command: '/spotlight', usage: '/spotlight <target>', description: 'Spotlight a UI control', category: 'overlay' },
    { command: '/note', usage: '/note <amber|mint|sky|coral|slate|paper>', description: 'Set note color', category: 'overlay' },
    { command: '/speed', usage: '/speed <deliberate|balanced|fast>', description: 'Set cursor glide pace', category: 'speed' },
    { command: '/model', usage: '/model <default|fastest>', description: 'Switch reasoning speed tier', category: 'speed' },
    { command: '/remember', usage: '/remember <preference>', description: 'Save a user preference', category: 'session' },
    { command: '/export', usage: '/export', description: 'Export Markdown audit report', category: 'session' },
    { command: '/settings', usage: '/settings', description: 'Open Providers & Settings', category: 'session' },
    { command: '/stop', usage: '/stop', description: 'Interrupt active task', category: 'session' },
];
function parseSlashCommand(input) {
    const trimmed = input.trim();
    if (!trimmed.startsWith('/'))
        return null;
    const spaceIdx = trimmed.indexOf(' ');
    if (spaceIdx === -1) {
        return { command: trimmed.toLowerCase(), arg: '' };
    }
    return {
        command: trimmed.slice(0, spaceIdx).toLowerCase(),
        arg: trimmed.slice(spaceIdx + 1).trim(),
    };
}
function filterSlashCommands(input) {
    const trimmed = input.trimStart();
    if (!trimmed.startsWith('/') || trimmed.includes(' '))
        return [];
    const prefix = trimmed.toLowerCase();
    return exports.SLASH_COMMANDS.filter((c) => c.command.startsWith(prefix));
}
//# sourceMappingURL=slash.js.map