import { useOpenDecision } from '../lib/decisions'
import { lazyWindow } from './LazyPage'
import type { ToolbarSettings as AnyToolbarSettings } from './toolbar/ToolbarSettings'

/**
 * The windows of the first screens that one opens now and then, each in a chunk of its own: the app
 * starts without them, and has them all once at rest. What a page of its own chunk opens it imports
 * itself.
 */
export const ActionDialog = lazyWindow(() => import('./actions/ActionDialog').then((module) => ({ default: module.ActionDialog })))
export const DirectoryPicker = lazyWindow(() => import('./DirectoryPicker').then((module) => ({ default: module.DirectoryPicker })))
export const ImageViewer = lazyWindow(() => import('./chat/ImageViewer').then((module) => ({ default: module.ImageViewer })))
export const InstallBrowserDialog = lazyWindow(() => import('./user-browser/InstallBrowserDialog').then((module) => ({ default: module.InstallBrowserDialog })))
export const PreviewShareDialog = lazyWindow(() => import('./preview/PreviewShareDialog').then((module) => ({ default: module.PreviewShareDialog })))
export const ProjectsDialog = lazyWindow(() => import('./nav/ProjectsDialog').then((module) => ({ default: module.ProjectsDialog })))
export const ThreadGoalDialog = lazyWindow(() => import('./chat/ThreadGoalDialog').then((module) => ({ default: module.ThreadGoalDialog })))
export const SideQuestionPanel = lazyWindow(() => import('./chat/SideQuestionPanel').then((module) => ({ default: module.SideQuestionPanel })))
export const StatusBarSettings = lazyWindow(() => import('./chat/status-bar/StatusBarSettings').then((module) => ({ default: module.StatusBarSettings })))
export const ToolbarSettings = lazyWindow(() => import('./toolbar/ToolbarSettings').then((module) => ({ default: module.ToolbarSettings }))) as typeof AnyToolbarSettings
export const WatchDialog = lazyWindow(() => import('./pull-requests/WatchDialog').then((module) => ({ default: module.WatchDialog })))
export const WorktreeCleanupDialog = lazyWindow(() => import('./WorktreeCleanupDialog').then((module) => ({ default: module.WorktreeCleanupDialog })))
export const WorktreeLeftoversDialog = lazyWindow(() => import('./WorktreeLeftoversDialog').then((module) => ({ default: module.WorktreeLeftoversDialog })))

const Decision = lazyWindow(() => import('./decisions/DecisionDialog').then((module) => ({ default: module.DecisionDialog })))
/** Opened from anywhere (`openDecision`), it knows by itself which one. */
export function DecisionDialog() {
  return <Decision open={useOpenDecision() !== null} />
}
