---
name: bindery-ui
description: The Bindery visual system for this app — palette, theming, type, motion. Use when building or changing any UI, adding a component, picking a colour, or touching src/design/tokens.css.
---

Read [`docs/design-system.md`](../../../docs/design-system.md) before writing UI.

Load-bearing points, in case you read nothing else:

- **Use tokens, never hardcoded colours.** They're in `src/design/tokens.css`.
- **Gilt once per view.** The chapter rule *or* the primary action, never both.
- **All three theme states must resolve.** Define every colour on bare `:root`,
  then redefine under `@media (prefers-color-scheme: dark)` guarded with
  `:root:not([data-theme="light"])`, and again under `:root[data-theme="dark"]`.
  A colour declared *only* inside a media block renders one theme's text on the
  other theme's ground.
- **Type:** Bodoni Moda display, Literata body (`1.125rem/1.7`, `65ch`),
  JetBrains Mono utility. Stay on the `--step-*` scale.
- Space with flex/grid `gap`, not margins. Watch selector specificity.
