# Appearance Settings

## Goal

Provide one Appearance settings section for application theme, UI font size, interface zoom (desktop only), and code presentation preferences across desktop, Web, and mobile Web.

## Settings

- App theme: System, Light, or Dark, using the existing theme preference and cross-window synchronization.
- UI font size (Chinese label: `界面字号`): a numeric input from 12px through 20px, default 14px. The preference drives the dedicated `text-ui-*` scale through `--ui-font-size` without changing the root `html` font size.
- Interface zoom (Chinese label: `界面缩放`, desktop only): a row in the interface settings card after UI font size. It shows the current zoom percentage and zoom out / zoom in / reset buttons. The buttons execute the existing desktop zoom commands (`DesktopCommandIds.ZoomOut` / `ZoomIn` / `ResetZoom`) and read/subscribe to the current window zoom level through `IPlatformService` (`getDesktopZoomLevel` / `onDesktopZoomLevelChanged`); desktop main's persisted `AppSettings.desktopZoomLevel` remains the single source of truth, shared with the title bar View menu and `Cmd/Ctrl + = / - / 0` shortcuts. Disabled states match the View menu: level `+5` disables zoom in, level `-3` disables zoom out, level `0` disables reset. The displayed percentage is `round(1.1 ^ level × 100)`. Web and mobile Web do not render this row.
- Code presentation: light and dark syntax themes, line numbers, long-line wrapping, and an independent numeric code font-size input from 12px through 20px.
- The light code theme selector only lists light syntax themes; the dark code theme selector only lists dark syntax themes. A stored theme that does not match its mode falls back to that mode's default (`github-light` / `github-dark`), so a light theme can never be used as the dark code theme (and vice versa).
- Code settings and code preview are stacked vertically. Inside code preview, the light and dark preview cards use a side-by-side layout on `sm` screens and fall back to one card per row below that breakpoint.

## Boundaries

- UI font size and code font size are persisted independently.
- Code and diff rendering continues to consume `codePreviewSettings.fontSizePx`; it does not inherit the root UI `rem` size.
- The integrated terminal retains its own font configuration and is not controlled by either Appearance font-size setting.
- UI font-size changes are applied through `--ui-font-size`, persisted, and synchronized between application windows without mutating `document.documentElement.style.fontSize`.
- The former Code Preview navigation target is replaced by Appearance. A stored legacy `codePreview` target resolves to Appearance.
- Interface zoom does not add a second persisted preference or localStorage key; it only drives the existing desktop zoom commands and platform state. The settings search index exposes `settings.uiZoom` in Appearance with desktop visibility.

## Copy

- The interface subsection title is `界面设置` in Chinese and `Interface Setting` in English.
- Describe visible outcomes instead of implementation details such as `rem`, root font size, or UI scaling.
- Interface font-size copy states that icons and layout dimensions do not change with text size.
- Code preference copy covers code blocks, file previews, and diff views rather than only the preview cards on this settings page.
- The light and dark preview cards are displayed together below the controls; copy must not describe them as a single viewer on the right.

## Verification

- Verify Appearance is listed after General and the separate Code Preview navigation item is removed.
- Verify General retains language and system behavior settings but no longer duplicates app theme.
- Verify theme, UI font size, and code presentation controls render together under Appearance.
- Verify both font sizes use numeric inputs rather than drag sliders, and commit on Enter or blur.
- Verify the light code theme selector does not offer dark themes and the dark selector does not offer light themes; a stored mismatched theme is normalized to the mode default.
- Verify Code settings stays above Code preview, while the light / dark preview cards sit side by side at `sm` layouts and render one card per row below that breakpoint.
- Verify UI font size persistence, clamping, and cross-window synchronization without root DOM font-size mutation.
- Verify interface zoom appears only on desktop, shows the current percentage, disables zoom in / zoom out / reset at the same bounds as the View menu, and stays in sync when zoom changes from the View menu or shortcuts.
- Verify the settings search locates `settings.uiZoom` on desktop and does not list it on Web.
- Browser acceptance candidate: `packages/ui/test/browser/manual-review/pending/settings-appearance-zoom.test.mjs` (real `AppearanceSectionContent` and `WorkspaceSidebarFooter` with a fake desktop zoom platform; not an Electron host run). Formal Electron coverage: `settings-ui-polish.test.ts` UP-01 and `settings-navigation-search.test.ts` SS02.
- Run `pnpm typecheck`, `pnpm lint`, and relevant UI tests.
