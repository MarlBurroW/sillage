import { ResourcesPanel } from '../components/resources/ResourcesPanel'
import { SupervisionHeader } from '../components/supervision/SupervisionHeader'

/** The machine's load and who uses it: a Monitoring tab, full width like Consumption. */
export function ResourcesPage() {
  return (
    <div className="flex h-full min-h-0 flex-col" data-resources-page>
      <SupervisionHeader current="resources" />
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto max-w-5xl">
          <ResourcesPanel />
        </div>
      </div>
    </div>
  )
}
