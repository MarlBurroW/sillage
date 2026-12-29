import { BenchmarksDesk } from '../components/benchmark/BenchmarksDesk'
import { BenchmarksScreen } from '../components/phone/BenchmarksScreen'
import { usePhoneLayout } from '../lib/viewport'

export function BenchmarksPage() {
  return usePhoneLayout() ? <BenchmarksScreen /> : <BenchmarksDesk />
}
