# Copilot Button — Timing-Based Detection Fix

**Date:** 2026-04-21  
**Status:** Approved and implemented

## Problem

The physical Copilot button was not opening VLC, while pressing `Command + Tab` manually DID open VLC. The root cause was that the previous detection rule (`isCopilotCombo`) matched `keyCode 48 + COMMAND flag`, which is exactly what `Cmd + Tab` sends. The physical Copilot button sends a different signal: `system-event { subtype:0, data1:0, data2:1 }`.

Separately, the `system-event` approach introduced a new problem: these events are too generic and fire whenever any system-level event occurs (including after modifier key presses), causing false positives when closing windows or switching apps.

## Solution: Timing Gate

The key insight from the logs is:

- **Physical Copilot button:** sends `system-event { data2:1 }` with NO preceding `key-down` of a modifier key.
- **Manual `Cmd + Tab`:** always sends `key-down keyCode:55 (Command)` BEFORE the `system-event`.

We use this temporal relationship as a gate:

> A `system-event { data2:1 }` is treated as a Copilot press **only if** no modifier key was pressed in the last **80ms**.

## Implementation

### Variables added (main.js)

```js
let lastModifierDownTime = 0;
const COPILOT_MODIFIER_GATE_MS = 80;
```

### Logic (main.js event loop)

```js
// Track modifier key presses
const isModifierKeyDown = SYSTEM_MODIFIER_KEYS.includes(event.keyCode) && event.type === 'key-down';
if (isModifierKeyDown) {
  lastModifierDownTime = Date.now();
}

// Copilot detection with timing gate
const timeSinceModifier = Date.now() - lastModifierDownTime;
const isSystemCopilot = event.type === 'system-event'
  && event.data2 === 1
  && timeSinceModifier > COPILOT_MODIFIER_GATE_MS;

if (isF23 || isSystemCopilot) {
  buttonId = 'copilot-button';
}
```

## Expected Behaviour

| Action | Result |
|--------|--------|
| Physical Copilot button | Opens VLC (instant) |
| `Cmd + Tab` | App Switcher in macOS (no VLC) |
| `Cmd + W` | Close window (no VLC) |
| Any modifier alone | Ignored |

## Trade-offs

- The 80ms window is configurable via `COPILOT_MODIFIER_GATE_MS`.
- If a user presses a modifier key and then the Copilot button within 80ms, the button press will be missed. In practice this is not a concern since the button is hardware-only.
