import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import {
  getToolsForMode,
  norm1000ToUnit,
  parseComputerAction,
  parseOverlayAnnotation,
  toAnthropicTools,
  toGeminiFunctionDeclarations,
  toOpenAITools,
} from '../src/shared/tools';

describe('tools and coordinate normalization', () => {
  it('clamps normalized 0..1000 coordinates into unit 0..1 space', () => {
    expect(norm1000ToUnit(500)).toBe(0.5);
    expect(norm1000ToUnit(-42)).toBe(0);
    expect(norm1000ToUnit(1500)).toBe(1);
    expect(norm1000ToUnit(undefined, 250)).toBe(0.25);
  });

  it('removes mutating computer tools in teach mode', () => {
    const teach = getToolsForMode('teach');
    const act = getToolsForMode('act');
    expect(teach.some((t) => t.name === 'click')).toBe(false);
    expect(teach.some((t) => t.name === 'type_text')).toBe(false);
    expect(teach.some((t) => t.name === 'draw_circle')).toBe(true);
    expect(act.some((t) => t.name === 'click')).toBe(true);
  });

  it('maps tool schemas cleanly to OpenAI, Anthropic, and Gemini formats', () => {
    const tools = getToolsForMode('act');
    expect(toOpenAITools(tools)[0].type).toBe('function');
    expect(toAnthropicTools(tools)[0]).toHaveProperty('input_schema');
    expect(toGeminiFunctionDeclarations(tools)[0]).toHaveProperty('parameters');
  });

  it('parses computer actions and overlay annotations accurately', () => {
    const action = parseComputerAction({
      id: 'a1',
      name: 'drag',
      args: { x: 100, y: 200, endX: 900, endY: 800, label: 'Move clip' },
    });
    expect(action).toEqual({
      type: 'drag',
      x: 0.1,
      y: 0.2,
      endX: 0.9,
      endY: 0.8,
      label: 'Move clip',
    });

    const note = parseOverlayAnnotation(
      { id: 'n1', name: 'show_note', args: { x: 250, y: 300, text: 'Click here' } },
      'ann_1',
      DEFAULT_SETTINGS.overlayStyle,
    );
    expect(note?.kind).toBe('note');
    expect(note?.background).toBe(DEFAULT_SETTINGS.overlayStyle.noteBackground);
    expect(note?.x).toBe(0.25);
  });
});
