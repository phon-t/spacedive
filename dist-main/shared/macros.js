"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BUILTIN_MACROS = void 0;
exports.BUILTIN_MACROS = [
    {
        id: 'macro_teach_masks',
        title: 'Teach Layer Masks',
        description: 'Spotlight the Mask control and walk through non-destructive masking.',
        prompt: 'Teach me how to add a layer mask on the active layer without clicking anything.',
        mode: 'teach',
        category: 'teach',
        shortcut: '⌘1',
    },
    {
        id: 'macro_grade_warm',
        title: 'Warm Golden Grade',
        description: 'Balance exposure, lift contrast, and warm up the studio image.',
        prompt: 'Apply a warm golden-hour color grade by adjusting Exposure, Contrast, and Saturation.',
        mode: 'act',
        category: 'creative',
        shortcut: '⌘2',
    },
    {
        id: 'macro_export_safe',
        title: 'Export Final (Guarded)',
        description: 'Run the export flow — pauses at the Safety Gate before committing.',
        prompt: 'Click Export final to open export options and verify settings.',
        mode: 'act',
        category: 'creative',
        shortcut: '⌘3',
    },
    {
        id: 'macro_summarize_ui',
        title: 'Explain This Screen',
        description: 'Identify key controls and annotate the layout with concise notes.',
        prompt: 'Scan this screen and place brief notes explaining the main panels and primary action.',
        mode: 'teach',
        category: 'teach',
    },
    {
        id: 'macro_clean_overlays',
        title: 'Clear & Reset View',
        description: 'Remove all pointers, spotlight circles, arrows, and sticky notes.',
        prompt: '/clear',
        mode: 'teach',
        category: 'system',
    },
];
//# sourceMappingURL=macros.js.map