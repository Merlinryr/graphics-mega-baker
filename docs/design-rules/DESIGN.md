# Design

Placeholder set during M1; refine before M2.

## Style
- Dense technical tool (node-tool meets design-tool). The viewport is the hero; chrome stays flat and low-contrast.
- One loud colour, `primary`, for the main action, the active tab and progress only. `destructive` for errors.
- Text: `sans` at `text-xs` for UI, `text-2xs` uppercase tracking-wider for section titles, `mono` for paths, numbers and reports.
- Panels are flat and separated by `border` hairlines, no radius. Radius `sm`/`md` for controls and tiles. No gradients, no shadows.
- Texture previews sit on `bg-checker` (built from tokens in `uno.config.ts`).

## Layout
- Top bar: app mark, then the glTF Report tab (default, a viewer) and one tab per bake module (reka-ui Tabs, bound to `moduleId`; locked while baking); then the frame HUD (last 120 frame intervals, the 8.33 ms line of 120 Hz, p95, refresh rate, missed vsyncs) and the `Ctrl K` command palette hint; panel toggles on the right. `Alt+1…9` jumps to a tab. The tab strip scrolls horizontally; labels never wrap.
- Editor screens (`editor: true`, e.g. the light baker): the 3D view fills the centre, view modes and exposure sit in the title strip, stat tiles below it, gizmos (the sun dial) float bottom-left over the view. Gizmos write module options, never their own state.
- Body: a reka-ui Splitter (layout saved under `layout`). Left panel: Source, plus Parameters/Output/Bake for bake modules. Centre: viewport with a title strip and a stats bar. Right: inspector tabs (Textures, Metadata, Validation, Script, Bake). Side panels resize by dragging the hairline and collapse from the top-bar toggles.
- Panels are stacks of `PanelSection` (icon + title, sticky header). Parameters are label/control rows.

## Icons
- Phosphor only, through UnoCSS `presetIcons` (`i-ph-*` classes, `-fill` for status). No icon components.
- Icon names must be literal strings in `.vue`/`.ts` files so UnoCSS can find them.

## Components
- Atoms (`src/components/atoms/<name>/`) are shadcn-vue components (new-york-v4 registry), added with the shadcn-vue CLI and owned in-repo. They build on reka-ui and merge classes with `cn`.
- To add one: create a temporary root `components.json` (ui alias `@/components/atoms`, utils `@/lib/utils`), drop `packageManager` from `package.json` for the run, `pnpm dlx shadcn-vue@latest add <name>`, then delete the temporary file and restore the field.
- Buttons: `default` (primary fill) for one action per panel, `outline` for the rest.
- Forms are generated from each module's options JSON Schema; labels are the schema keys, help text is the schema description.

## Tokens
`tokens.json` is the source of truth and uses shadcn's semantic names (`background`, `foreground`, `card`, `muted`, `muted-foreground`, `primary`, `destructive`, `border`, `input`, `ring`, ...), so the components work unchanged. `config/uno.config.ts` imports it; never copy values. The theme is dark only, so shadcn's `dark:` variants stay inactive.
