import { effectScope, type EffectScope, inject, type InjectionKey, provide } from 'vue'

interface Tab { id: string, scope: EffectScope, cache: Map<() => unknown, unknown> }

// Every module tab is its own context: state made with perTab() lives in exactly one tab and no tab can reach another's.
const tabs = new Map<string, Tab>()
const KEY: InjectionKey<Tab> = Symbol('tab')

export function provideTab(id: string) {
  if (!tabs.has(id)) tabs.set(id, { id, scope: effectScope(true), cache: new Map() })
  provide(KEY, tabs.get(id)!)
}

function current() {
  const tab = inject(KEY, undefined)
  if (!tab) throw new Error('perTab state used outside a module tab')
  return tab
}

export const useTabId = () => current().id

/** One instance of `create` per tab, made on first use and kept for the tab's lifetime. Call during setup. */
export function perTab<T>(create: () => T): () => T {
  return () => {
    const tab = current()
    if (!tab.cache.has(create)) tab.cache.set(create, tab.scope.run(create))
    return tab.cache.get(create) as T
  }
}
