export type PreviewKind = 'image' | 'ktx2' | 'model' | 'text' | 'file'

const kinds: Record<string, PreviewKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  ktx2: 'ktx2',
  glb: 'model',
  gltf: 'model',
  json: 'text',
  txt: 'text',
  md: 'text',
}

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path
export const previewKind = (path: string): PreviewKind => kinds[/\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'file'