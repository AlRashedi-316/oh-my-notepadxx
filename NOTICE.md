# Notice & Derivation Statement

## Oh My NotepadXX

This software, **Oh My NotepadXX**, is created and maintained by **Ali AlRashedi** (2026) as a personal productivity-focused variant derived from **NotepadXX** by **Ali Almahdi** ([https://github.com/almahdi/notepadxx](https://github.com/almahdi/notepadxx), upstream commit snapshot `2c6d357`).

### Primary Author & Maintainer (Ali AlRashedi, 2026)
- **Project:** Oh My NotepadXX
- **Primary Author & Maintainer:** Ali AlRashedi ([https://alrashedi.cc](https://alrashedi.cc))
- **Repository:** [https://github.com/AlRashedi-316/oh-my-notepadxx](https://github.com/AlRashedi-316/oh-my-notepadxx)
- **License:** MIT License (see `LICENSE`)

Modifications, enhancements, and architectural additions authored by **Ali AlRashedi** in 2026 include:
1. **True Offline Monaco Bundling:** Bundled Monaco editor workers with local worker routing and Workbox PWA precaching up to 15 MiB, eliminating external CDN dependencies.
2. **Dual-Pane Split Editing:** Implementation of horizontal (side-by-side) and vertical (stacked) split pane editing using `ResizablePanelGroup`, with independent word wrap, focus tracking, and pane swapping.
3. **Model Lifecycle & Memory Management:** Dedicated Monaco text model per file URI (`file:///${id}`) preserving scroll position, cursor state, and undo history across tab switches, with automated disposal on tab closure.
4. **Starter Templates & Language Registry:** Expanded 20-language registry (including C#), extension autodetection, and 22 starter templates (and current multi-language registry).
5. **Dirty State Tracking:** 32-bit FNV-1a hashing algorithm tracking modifications since last download, indicated via bullet markers (`●`).
6. **Command Bar & Manual Pages:** Integrated `/help` and `man` topic documentation viewer with keyboard shortcut registry and conflict detection engine.
7. **File System Integration:** Direct local file opening (Ctrl+O) with extension detection.

### Upstream Base Information (Ali Almahdi — NotepadXX, commit `2c6d357`)
- **Original Project:** NotepadXX
- **Original Author:** Ali Almahdi ([https://ali.ac](https://ali.ac))
- **Upstream Repository:** [https://github.com/almahdi/notepadxx](https://github.com/almahdi/notepadxx)
- **Upstream License Claim:** MIT License (as advertised in original repository documentation)
- **Base Commit:** `2c6d357e6ae9606d39366dfcf68735df2a98f7be`

The modifications authored by Ali AlRashedi are licensed under the MIT License detailed in `LICENSE`. Upstream portions remain subject to their respective permissions.
