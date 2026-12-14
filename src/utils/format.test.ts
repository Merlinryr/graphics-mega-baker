import { expect, it } from 'vitest'
import { bytes } from './format'

it('formats bytes', () => {
  expect([0, 512, 1536, 5 * 1024 ** 2, null].map(bytes)).toEqual(['0 B', '512 B', '1.5 KB', '5.0 MB', '–'])
})
