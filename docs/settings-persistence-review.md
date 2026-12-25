Settings persistence review, v0.1.4 (`91f7a22`).

1. Medium: a deleted custom provider can return before you leave Settings.

   In the browser preview, open Providers, add a custom provider, edit its display name and click Delete provider within 350 ms. The list dropped from 13 providers to 12, then returned to 13 with the edited name. The deleted provider should stay gone.

   `src/renderer/settings/SettingsApp.tsx:100-105,122-124,143-153`: the pending name edit writes an older copy of the provider list after deletion. Cancel or flush that pending write before removing the provider. Test both sides of the debounce interval.

2. Medium: a deleted built-in provider returns after restart.

   Start with the 12 default profiles. Delete Ollama, then reopen the same profile directory. The desktop store saved 11 entries to disk but loaded 12. Ollama was back without a restore request.

   `src/main/agent/store.ts:49-94`: startup treats every missing preset as newly shipped. Track deliberate removals separately so new presets can still appear without restoring old ones.

3. Medium: a failed settings write is reported as saved.

   For a local fixture, pass a temporary file rather than a directory to `SpaceDiveStore`. Change the theme from `system` to `light`. The update returned `light` without an error. A fresh store at the same path returned `system`.

   `src/main/agent/store.ts:171-194,240-241` catches the filesystem error. `src/renderer/settings/SettingsApp.tsx:94-98` shows the saved notice when the update resolves. Return the write failure and show a retry message instead.

Verification: the first case ran in headless Chromium against the built browser preview. The other two used the compiled desktop store with temporary profiles. All 31 existing tests, typecheck and the build passed on the reviewed commit. Native input, screen capture and live providers were not exercised.
