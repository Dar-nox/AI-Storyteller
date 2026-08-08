# Bindery — cloth & gilt

The visual world is a publisher's binding: cloth-covered boards, oxblood spine,
brass gilt stamping, ink on bone paper. Deliberately **not** the warm-cream +
serif + terracotta look that reads as generic AI output.

Tokens live in `src/design/tokens.css`. Use them; never hardcode a colour.

## Palette

| Token | Dark (default) | Light ("paper") | Use |
|---|---|---|---|
| `--ground` | `#14120F` | `#F1EEE6` | Window ground |
| `--surface` | `#1C1916` | `#E7E2D6` | Bars, rails, cards |
| `--surface-raised` | `#242019` | `#FBF9F4` | Popovers, menus |
| `--rule` / `--rule-strong` | `#322C24` / `#4A4238` | `#CFC7B6` / `#B0A596` | Hairlines, borders |
| `--text` / `--text-dim` / `--text-faint` | `#E8E2D4` / `#9A9184` / `#6B6357` | `#1C1916` / `#5A5349` / `#8A8073` | Prose, secondary, labels |
| `--cloth` | `#1F3A2E` | `#2C4C3E` | Book spines, structural fills |
| `--spine` | `#6B2432` | `#7A2E37` | Second cloth colour |
| `--gilt` / `--gilt-soft` | `#C9A227` / `#8A6F1D` | `#9A7A18` / `#C2A34D` | **Accent** |

Semantic colours (`--ok`, `--warn`, `--crit`) are separate from the accent and
never substitute for it.

### The gilt rule

**Gilt is spent once per view.** The chapter rule *or* the primary action, never
both. If a screen has two gilt elements, one of them is wrong. This is what keeps
the accent feeling like stamped metal rather than a highlighter.

## Theming

Three states must all resolve, because "system" stamps nothing on the root:

1. **bare `:root`** → light — viewer chose light, *or* chose nothing on a light OS
2. **`@media (prefers-color-scheme: dark)`**, guarded `:root:not([data-theme="light"])` → dark by OS, but an explicit light choice still wins
3. **`:root[data-theme="dark"]`** → dark by in-app toggle, wins over a light OS

**Never declare a colour only inside a media or `[data-theme]` block.** It won't
apply in the un-stamped state, and you get one theme's text on the other theme's
ground. Define every token on bare `:root` first, then redefine in 2 and 3.

`body` sets an explicit `background: var(--ground)` — the host paints its own
ground behind the window, and a transparent body borrows the wrong theme.

## Type

| Role | Face | Notes |
|---|---|---|
| Display | **Bodoni Moda** | Chapter openers, drop caps, page titles. High contrast, real ink traps. |
| Body | **Literata Variable** | Designed for long-form reading. Prose at `1.125rem / 1.7`, measure `65ch`. |
| Utility | **JetBrains Mono Variable** | Metadata, token counts, provider labels, eyebrows. |

All bundled via `@fontsource*` — local app, strict CSP, no CDN and no silent
fallback. Scale is `--step--1` … `--step-5` (1.2 ratio); stay on it.

Uppercase micro-labels use `.eyebrow` (mono, `0.14em` tracking). Columns of
digits use `.tabular`.

## Layout

Space with flex/grid `gap`, not per-element margins — they collapse and double
unpredictably. Wide content (tables, code, diagrams) gets its own
`overflow-x: auto` container so the window body never scrolls sideways.

Watch selector specificity: it's easy to write a `.section` rule that silently
cancels a `.card` rule over padding. Structure the cascade so it doesn't undo
itself.

## Motion

Restrained. Micro-interactions on hover/press, a considered page-load sequence,
nothing ambient. `prefers-reduced-motion` is honoured globally in `tokens.css`.
Excess animation is itself a tell of generated design.

## Avoid

Purple/blue gradient heroes · Inter or Space Grotesk as a "safe" face · emoji as
section markers · `rounded-lg` everywhere · accent rails on rounded cards ·
numbered `01 / 02 / 03` markers unless the content genuinely is a sequence ·
everything centred.
