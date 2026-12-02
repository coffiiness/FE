import { computed, inject } from 'vue'

export const DEMO_WORKSPACE_ID = '16f608ee-c91d-5ff1-a788-da19ef49d81b'
export const DEMO_WORKSPACE_KEY = Symbol('demoWorkspace')
export const isDemoWorkspace = (workspace) =>
  typeof workspace?.workspaceId === 'string' &&
  workspace.workspaceId.trim().toLowerCase() === DEMO_WORKSPACE_ID

// UI hints only. The layout supplies the authenticated membership response.
// A failed/unknown lookup must never disable a normal workspace's actions.
export const useDemoWorkspace = () => inject(DEMO_WORKSPACE_KEY, computed(() => false))
