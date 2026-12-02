# Runtime acceptance for 1.0.3

Run these checks in a new, isolated Obsidian profile and demo vault. Use synthetic notes and empty integration credentials. Install the three assets from the same build. Do not reuse a personal vault, plugin data, or browser authentication state.

Validated on desktop Obsidian 1.15.0. The declared minimum remains 1.8.7; this runtime pass does not establish behavior on every supported desktop version or third-party theme.

| Scenario | Procedure and expected result |
| --- | --- |
| Safe preview and copy | Create a synthetic article with headings, table, code, inline styles, an HTTPS image, script markup, event attributes, and a javascript link. Open the publisher and exercise rich copy, raw HTML copy, and clipboard fallback. Parse copied HTML as inert DOM: styles and ordinary links remain; executable nodes/attributes do not. Escaped literal code is allowed. |
| Publisher refresh | Observe only reads originating from this plugin, excluding Obsidian core reads. Changing preview style must not reread the source. Explicit refresh reads the source once and updates the preview. |
| New-tab rendering | Open a new tab, switch dark → light → dark. The hero retains a single valid SVG in the SVG namespace without duplicate elements. |
| Floating recorder | Open the recorder with no saved position; it docks 48px above the bottom. Drag using pointer events, close, and reopen: the bounded position restores. |
| Recorder owner window | Open an Obsidian popout and the floating recorder in that window. Close the native window. The floating root/host releases and its open state clears; one toggle in the main window opens a fresh recorder. Closing also runs recording/transcription cleanup. |
| Background and settings | Switch from a photo background to aurora: the old inline image variable clears. Open appearance settings: hero/card/subhead grouping remains, with 17px/14.5px/13.5px heading sizes in the default test setup. |
| Undo recovery | On synthetic files, attempt restore from a trimmed or corrupt backup, unknown action, invalid path, and occupied rename target. Every failure retains its record and file contents. An empty-string backup restores an empty file. A valid rename succeeds; only successful operations remove their journal record. |
| Damaged RSS cache | In a dedicated synthetic storage directory, test v1/v2/v3 and unknown versions with valid and invalid articles, histories, metadata, and body entries. Valid members remain usable. Merely loading a damaged source schedules no migration writes and leaves both input files byte-for-byte unchanged. |
| Screenshots | Seed demo notes, cached feeds, and an explicitly synthetic offline conversation. Capture workbench, AI, RSS, and appearance settings. Inspect every image for real credentials, personal paths, private notes, and authentication content before committing. |

`pnpm verify` covers TypeScript, blocking ESLint rules, engineering scripts, build, and release assets. Use `pnpm lint:review` for advisory warnings; a passing quiet gate does not mean zero warnings or replace host checks. Provider payload/stream cancellation checks used synthetic local processes and HTTP responses; live third-party services and microphone hardware were not part of this pass.
