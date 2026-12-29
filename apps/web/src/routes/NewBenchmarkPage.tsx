import { NewBenchmarkDesk } from '../components/benchmark/NewBenchmarkDesk'
import { NewBenchmarkPhone } from '../components/benchmark/NewBenchmarkPhone'
import { PageLoading } from '../components/PageLoading'
import { useNewBenchmark } from '../lib/use-new-benchmark'
import { usePhoneLayout } from '../lib/viewport'

/** What is written stays when a tablet's window goes from one layout to the other. */
export function NewBenchmarkPage() {
  const phone = usePhoneLayout()
  const benchmark = useNewBenchmark()
  if (!phone) return <NewBenchmarkDesk benchmark={benchmark} />
  return benchmark ? <NewBenchmarkPhone benchmark={benchmark} /> : <PageLoading />
}
