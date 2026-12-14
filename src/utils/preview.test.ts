import { expect, it } from 'vitest'
import { baseName, previewKind } from './preview'

it('picks a preview kind by extension', () => {
  expect(['a/b.PNG', 'c\\d.ktx2', 'e.glb', 'ktx2.report.json', 'x.exr', 'folder'].map(previewKind)).toEqual(['image', 'ktx2', 'model', 'text', 'file', 'file'])
  expect(baseName('C:\\in\\tex.png')).toBe('tex.png')
})
