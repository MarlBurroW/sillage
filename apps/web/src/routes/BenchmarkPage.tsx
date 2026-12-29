import { useParams } from 'react-router-dom'
import { BenchmarkDesk } from '../components/benchmark/BenchmarkDesk'
import { BenchmarkPhone } from '../components/benchmark/BenchmarkPhone'
import { BenchmarkWindows } from '../components/benchmark/BenchmarkWindows'
import { useBenchmarkPage } from '../lib/benchmark-page'
import { usePhoneLayout } from '../lib/viewport'

export function BenchmarkPage() {
  const { id } = useParams<{ id: string }>()
  // Keyed: what is sorted, picked or open belongs to one benchmark.
  return id ? <Benchmark key={id} id={id} /> : null
}

function Benchmark({ id }: { id: string }) {
  const phone = usePhoneLayout()
  const page = useBenchmarkPage(id)
  return <>
    {phone ? <BenchmarkPhone page={page} /> : <BenchmarkDesk page={page} />}
    {page.benchmark ? <BenchmarkWindows page={{ ...page, benchmark: page.benchmark }} /> : null}
  </>
}
