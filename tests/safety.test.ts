import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { assessToolCallRisk, extractAskBeforePhrases } from '../src/shared/safety';

describe('safety review gate', () => {
  it('flags destructive click labels and shell commands', () => {
    const r1 = assessToolCallRisk(
      { id: '1', name: 'click', args: { x: 200, y: 300, label: 'Delete permanently' } },
      DEFAULT_SETTINGS.safety,
    );
    expect(r1.requiresConfirm).toBe(true);
    expect(r1.category).toBe('destructive_file');

    const r2 = assessToolCallRisk(
      { id: '2', name: 'type_text', args: { text: 'rm -rf ./old_builds' } },
      DEFAULT_SETTINGS.safety,
    );
    expect(r2.requiresConfirm).toBe(true);
    expect(r2.category).toBe('destructive_file');
  });

  it('flags outbound send and payment hotkeys/buttons', () => {
    const sendHotkey = assessToolCallRisk(
      { id: '3', name: 'hotkey', args: { keys: ['cmd', 'return'] } },
      DEFAULT_SETTINGS.safety,
    );
    expect(sendHotkey.requiresConfirm).toBe(true);
    expect(sendHotkey.category).toBe('send_message');

    const pay = assessToolCallRisk(
      { id: '4', name: 'click', args: { x: 500, y: 600, label: 'Buy Now' } },
      DEFAULT_SETTINGS.safety,
    );
    expect(pay.requiresConfirm).toBe(true);
    expect(pay.category).toBe('financial');
  });

  it('never blocks overlay annotations or screenshots', () => {
    const note = assessToolCallRisk(
      { id: '5', name: 'show_note', args: { x: 100, y: 100, text: 'Delete button is here' } },
      DEFAULT_SETTINGS.safety,
    );
    expect(note.requiresConfirm).toBe(false);
  });

  it('extracts and enforces natural-language custom rules', () => {
    const instructions = 'I edit in Resolve. Ask before deleting clips. Never export without asking.';
    const phrases = extractAskBeforePhrases(instructions);
    expect(phrases.some((p) => p.includes('export'))).toBe(true);

    const res = assessToolCallRisk(
      { id: '6', name: 'click', args: { x: 800, y: 40, label: 'Export timeline' } },
      DEFAULT_SETTINGS.safety,
      instructions,
    );
    expect(res.requiresConfirm).toBe(true);
    expect(res.category).toBe('custom_rule');
  });

  it('honors session-level category approvals', () => {
    const res = assessToolCallRisk(
      { id: '7', name: 'click', args: { x: 100, y: 100, label: 'Send email' } },
      { ...DEFAULT_SETTINGS.safety, sessionAllowedCategories: ['send_message'] },
    );
    expect(res.requiresConfirm).toBe(false);
  });
});
