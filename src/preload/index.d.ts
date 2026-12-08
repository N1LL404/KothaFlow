import type { KothaFlowBridge } from '../shared/types'

declare global {
  interface Window {
    kothaflow: KothaFlowBridge
  }
}

export {}
