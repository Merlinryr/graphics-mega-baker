import { defineConfig, presetWind4 } from 'unocss'
import tokens from '../docs/design-rules/tokens.json'

export default defineConfig({
  presets: [presetWind4({ preflights: { reset: true } })],
  theme: tokens,
  // shadcn-vue keeps cva variant classes in .ts files
  content: { pipeline: { include: [/\.(vue|ts)($|\?)/] } },
  // shadcn-vue assumes borders default to the border token
  preflights: [{ getCSS: () => `*,::before,::after{border-color:${tokens.colors.border}}` }],
})
