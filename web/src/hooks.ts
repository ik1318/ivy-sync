import { useSyncExternalStore } from 'react'
import { store } from './store'

/** Re-render when the data changes. Read store.maps inside the component afterwards. */
export function useStore() {
  useSyncExternalStore(store.subscribe, store.getVersion)
  return store
}
