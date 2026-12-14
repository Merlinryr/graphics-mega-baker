import { expect, it } from 'vitest'
import { rewriteImports } from './script'

it('rewrites named imports into module lookups', () => {
  expect(rewriteImports(`import { prune, dedup as d } from '@gltf-transform/functions';\nawait x()`))
    .toBe(`const { prune, dedup: d } = __import('@gltf-transform/functions');\nawait x()`)
})

it('handles multi-line braces and double quotes', () => {
  expect(rewriteImports(`import {\n  a,\n  b,\n} from "m"`)).toBe(`const {\n  a,\n  b,\n} = __import('m');`)
})
