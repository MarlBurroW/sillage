import { usePhoneLayout } from '../lib/viewport'
import { DeskNewProject } from './new-project/DeskNewProject'
import { PhoneNewProject } from './new-project/PhoneNewProject'
import { useNewProject } from './new-project/use-new-project'

/** A project to create: an empty folder, one that is there, a repository to clone, or a trial one. */
export function NewProjectPage() {
  const page = useNewProject()
  return usePhoneLayout() ? <PhoneNewProject page={page} /> : <DeskNewProject page={page} />
}
