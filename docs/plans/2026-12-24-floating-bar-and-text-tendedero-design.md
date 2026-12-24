# Floating macOS-Style Bar & Text Tendedero Design

**Date:** 2026-12-24
**Branch:** `windows`

## 1. Tendedero (Images + Text + Configurable Position)
- `lib/tendedero-manager.js` supports `addImageBuffer(pngBuffer)` and `addText(text)`.
- Deduplicates by SHA-1 hash, keeps 24h history sorted newest-first.
- `tendedero.html` renders image thumbnails and clean text preview cards; click copies back to clipboard (`writeImage` / `writeText`).
- Position configurable from Control Panel (`top`, `bottom`, `left`, `right`).

## 2. Floating macOS-Style Bar (`#/topbar`)
- Borderless transparent `BrowserWindow` (`alwaysOnTop`, `skipTaskbar`) rendered in React + Framer Motion + Canvas particles.
- **Trigger & Visibility**:
  - Configurable trigger key (`Fn` if exposed by keyboard, `RAlt`, `RCtrl`, `Ctrl+Space`) + optional edge-hover reveal + always-visible (taskbar replacement) mode.
  - Configurable screen position (`top`, `bottom`, `left`, `right`).
- **Contents**:
  - Optional Windows Start button (`Win` key via `SendInput`).
  - Favorite apps (configurable from Control Panel using Windows Start Menu apps).
  - Open windows list (`EnumWindows` via `nova-handler.ps1`; click brings window to foreground via `SetForegroundWindow`).
  - Quick Tendedero button with capture count badge.
  - Live system metrics capsules (Network, CPU, RAM, Battery) opening `MonitorPopover.jsx` on click.
  - No System Tray required.
- **Customizable Animations (Control Panel)**:
  - Hover presets: `none`, `levitate`, `shake`, `swirl`, `neon`, `jelly`.
  - Click presets: `none`, `fireworks` (Canvas particles), `ripple`, `fast-swirl`, `flash-shake`, `bounce`.
  - Glassmorphism opacity/blur & accent color controls.
