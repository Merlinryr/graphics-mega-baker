const IMPORT = /^[ \t]*import\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2[ \t]*;?/gm

/** Turns `import { a, b as c } from 'm'` into `const { a, b: c } = __import('m')`, so a script runs inside an AsyncFunction. */
export function rewriteImports(code: string) {
  return code.replace(IMPORT, (_, names: string, __, mod: string) => `const {${names.replace(/\s+as\s+/g, ': ')}} = __import('${mod}');`)
}
