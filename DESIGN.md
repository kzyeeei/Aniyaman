# AniYaman design system

**Direction:** grounded agricultural fintech. Cool-neutral field, white cards, deep forest, sage tints, hairline borders. One signature motif: terrace contour lines (rice-paddy rows) on the sidebar and the payment guide.

## Tokens (src/index.css `@theme`)
| Role | Token | Value |
|---|---|---|
| Field | `canvas` | #F7F8F5 |
| Card | `surface` | #FFFFFF |
| Paper (inset panels) | `paper` | #F0F3EC |
| Hairline | `line` / `line-strong` | #E1E6DB / #C9D2C0 |
| Primary | `forest` / `forest-dark` | #1B4D2B / #123820 |
| Working green | `crop` / `crop-deep` | #2F7D45 / #256B3B |
| Sage tint | `forest-soft` / `crop-soft` | #EBF1E7 / #DEEADA |
| Harvest accent (pending only) | `gold` / `gold-soft` | #D9A62E / #FAF2DB |

Type: Fraunces for headings and KPI figures, Plus Jakarta Sans for UI. Every money figure uses `tabular-nums` (`.peso` adds lining numerals).

## Selection language
`.select-tile` is shared by payment amount cards, payment channel and provider tiles. Selected = forest border + sage tint + soft elevation + check badge. Radio tiles react through `:has(input:checked)`, buttons through `aria-pressed`.
Sidebar nav: the active item is a solid sage pill with forest text.

## Business rules untouched
PaymentNew (two amount cards, manual amount, guide + copy feedback, PIN confirm), ApplicationForm (6 to 24 month term tied to product, estimator, drafts), PIN keypad (3x4, touch + keyboard), sign-out guard (`isSigningOut` in `RequireAuth`).

## PWA
`public/manifest.webmanifest` + 192/512/maskable icons, theme color #1B4D2B.
