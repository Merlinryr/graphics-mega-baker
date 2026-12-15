import { type Component, defineAsyncComponent } from 'vue'

// A module's views are found by convention, so the Rust registry stays the only module list:
// `modules/<crate>/ui/<module-id>/Screen.vue` (center area) and `Report.vue` (inspector "Bake" tab).
const files = import.meta.glob<Component>('../../modules/*/ui/*/*.vue', { import: 'default' })
const cache = new Map<string, Component>()

// shortcut: icons keyed by module id here, move into the module contract once modules ship their own metadata
const icons: Record<string, string> = { 'gltf-report': 'i-ph-file-magnifying-glass', 'ktx2': 'i-ph-file-zip', 'atlas': 'i-ph-squares-four', 'msdf': 'i-ph-text-aa', 'sdf': 'i-ph-circle-half-tilt', 'conemap': 'i-ph-mountains', 'bluenoise': 'i-ph-dots-nine', 'brdf': 'i-ph-sun-horizon', 'lightbaker': 'i-ph-lightbulb-filament', 'directional': 'i-ph-compass', 'lods': 'i-ph-stack', 'meshmaps': 'i-ph-cube-transparent', 'impostor': 'i-ph-cube-focus', 'vat': 'i-ph-film-strip', 'cascades': 'i-ph-sun', 'probes': 'i-ph-circles-three-plus', 'meshlets': 'i-ph-graph', 'ocean': 'i-ph-waves', 'stochastic': 'i-ph-shuffle', 'cloudnoise': 'i-ph-cloud', 'flowmap': 'i-ph-wind', 'texlab': 'i-ph-flask', 'visibility': 'i-ph-eye-slash' }
export const moduleIcon = (id: string) => icons[id] ?? 'i-ph-cube'

export function moduleUi(id: string, view: 'Screen' | 'Report'): Component | undefined {
  const key = Object.keys(files).find(k => k.endsWith(`/ui/${id}/${view}.vue`))
  if (!key) return
  if (!cache.has(key)) cache.set(key, defineAsyncComponent(files[key]))
  return cache.get(key)
}
