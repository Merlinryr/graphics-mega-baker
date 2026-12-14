# Design

Placeholder set during M1; refine before M2.

## Style
- Dark, quiet tool UI. The viewport is the hero; chrome stays flat and low-contrast.
- One loud colour, `primary`, for the main action and progress only. `destructive` for errors.
- Text: `sans` at 13–14px for UI, `mono` for paths, numbers and reports.
- Radius `md` for controls, `lg` for panels. No gradients.

## Components
- Atoms (`src/components/atoms/<name>/`) are shadcn-vue components (new-york-v4 registry), added with the shadcn-vue CLI and owned in-repo. They build on reka-ui and merge classes with `cn`.
- To add one: create a temporary root `components.json` (ui alias `@/components/atoms`, utils `@/lib/utils`), drop `packageManager` from `package.json` for the run, `pnpm dlx shadcn-vue@latest add <name>`, then delete the temporary file and restore the field.
- Buttons: `default` (primary fill) for one action per panel, `outline` for the rest.
- Forms are generated from each module's options JSON Schema; labels are the schema keys, help text is the schema description.

## Tokens
`tokens.json` is the source of truth and uses shadcn's semantic names (`background`, `foreground`, `card`, `muted`, `muted-foreground`, `primary`, `destructive`, `border`, `input`, `ring`, ...), so the components work unchanged. `config/uno.config.ts` imports it; never copy values. The theme is dark only, so shadcn's `dark:` variants stay inactive.
