import { defineConfig, presetIcons, presetWind4 } from 'unocss'
import tokens from '../docs/design-rules/tokens.json'

export default defineConfig({
  presets: [presetWind4({ preflights: { reset: true } }), presetIcons({ extraProperties: { 'display': 'inline-block', 'flex-shrink': '0' } })],
  theme: tokens,
  // shadcn-vue keeps cva variant classes in .ts files
  content: { pipeline: { include: [/\.(vue|ts)($|\?)/] } },
  shortcuts: {
    'tile': 'w-18 shrink-0 rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-primary',
    'split-handle': 'relative w-px bg-border data-[state=hover]:bg-primary data-[state=drag]:bg-primary after:absolute after:inset-y-0 after:-inset-x-1 after:content-[""] after:z-10',
    'tab': 'flex items-center gap-1.5 h-full px-3 whitespace-nowrap shrink-0 text-xs text-muted-foreground border-r border-border hover:text-foreground hover:bg-muted data-[state=active]:text-foreground data-[state=active]:bg-background disabled:opacity-40 disabled:pointer-events-none outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
  },
  // transparency backdrop for texture previews
  rules: [['bg-checker', { background: `repeating-conic-gradient(${tokens.colors.muted} 0 25%, ${tokens.colors.card} 0 50%) 0 0 / 12px 12px` }]],
  // shadcn-vue assumes borders default to the border token
  preflights: [{ getCSS: () => `*,::before,::after{border-color:${tokens.colors.border};scrollbar-width:none}*::-webkit-scrollbar{display:none}` }],
})
