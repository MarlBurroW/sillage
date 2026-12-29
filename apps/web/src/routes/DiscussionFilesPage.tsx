import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { DiscussionFolder } from '../components/discussions/DiscussionFolder'
import { DiscussionFolders } from '../components/discussions/DiscussionFolders'
import { DiscussionFilesScreen } from '../components/phone/DiscussionFilesScreen'
import { discussionFolderPath } from '../lib/discussions'
import { usePhoneLayout } from '../lib/viewport'

/**
 * The folders of the discussions, or one of them, at `/discussions/files/:folderId`. On a phone the
 * folder is a parameter of the list's address, which its own way back reads: each leads to the other.
 */
export function DiscussionFilesPage() {
  const phone = usePhoneLayout()
  const { folderId } = useParams()
  const [params] = useSearchParams()
  const asked = params.get('folder')
  if (phone) return folderId ? <Navigate replace to={`/discussions/files?folder=${encodeURIComponent(folderId)}`} /> : <DiscussionFilesScreen />
  if (asked) return <Navigate replace to={discussionFolderPath(asked)} />
  return folderId ? <DiscussionFolder id={folderId} /> : <DiscussionFolders />
}
