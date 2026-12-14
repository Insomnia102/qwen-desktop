export interface WorkflowInput {
  key: string
  label: string
  defaultValue: string
}

export interface WorkflowStep {
  id: string
  title: string
  prompt: string
  sources: string[]
  x: number
  y: number
}

export interface WorkflowGraph {
  version: 1
  name: string
  description: string
  inputs: WorkflowInput[]
  steps: WorkflowStep[]
  outputs: string[]
}

export interface WorkflowFile {
  name: string
  revision: string
  source: string
  graph: WorkflowGraph | null
}

export interface WorkflowCatalog {
  cwd: string | null
  userSettings: string
  projectSettings: string | null
  files: { name: string }[]
}

export interface WorkflowRun {
  name?: string
  status: 'starting' | 'running' | 'paused' | 'pausing' | 'completed' | 'failed' | 'cancelled'
  steps: { id: string; status: string; error?: string }[]
  approvals: { id: string; title: string; description: string; options: { id: string; name: string }[] }[]
  logs: string[]
  output?: string
  error?: string
}
