import type { SettingsScope } from './settings'
import type { ModelProfile, ModelProvider } from './studio'
export interface SettingsModelsView {
  scope: SettingsScope
  path: string
  revision: string
  models: ModelProfile[]
  selectedModelId: string | null
  selectedModel: string
}
export type SettingsModelMutation = {
  scope: SettingsScope
  revision: string
} & (
  | { action: 'select'; id: string }
  | { action: 'delete'; id: string }
  | {
      action: 'save'
      id: string | null
      group: string
      provider: ModelProvider
      model: string
      label: string
      baseUrl: string
      envKey: string
      apiKey?: string
      clearApiKey?: boolean
      useAsDefault: boolean
    }
)
