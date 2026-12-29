import { useQueryClient } from '@tanstack/react-query'
import { ResourcesDesk } from '../components/resources/ResourcesDesk'
import { ResourcesPanel } from '../components/resources/ResourcesPanel'
import { SupervisionPage } from '../components/supervision/SupervisionPage'
import { usePhoneLayout } from '../lib/viewport'

/** The machine's load and who uses it: a Monitoring tab, full width like Consumption. */
export function ResourcesPage() {
  return usePhoneLayout() ? <PhoneResources /> : <ResourcesDesk />
}

function PhoneResources() {
  const client = useQueryClient()
  return (
    <SupervisionPage current="resources" data-resources-page="" onRefresh={() => client.refetchQueries({ queryKey: ['resources'], type: 'active' })}>
      <div className="mx-auto max-w-5xl">
        <ResourcesPanel />
      </div>
    </SupervisionPage>
  )
}
