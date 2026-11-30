import './prototype.css'
import { ChevronDown } from 'lucide-react'
import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Segmented, cx } from '../../../apps/web/src/components/ui'
import { TooltipProvider } from '../../../apps/web/src/components/ui/Tooltip'
import { useMediaQuery } from '../../../apps/web/src/lib/viewport'
import { SCENARIOS, desktopVariant, type Edition, type Scenario } from './data'
import { Storage } from './Storage'

type Screen = 'desktop' | 'phone'
type Theme = 'dark' | 'dark-contrast' | 'light'

const embedded = new URLSearchParams(location.search).has('embed')

/** Study state shared with the phone frame (same origin): storage events keep both in step. */
function useStored<T>(key: string, initial: T): [T, (value: T) => void] {
  const read = (raw: string | null) => (raw === null ? initial : JSON.parse(raw) as T)
  const [value, setValue] = useState<T>(() => read(localStorage.getItem(key)))
  useEffect(() => {
    const listen = (event: StorageEvent) => { if (event.key === key) setValue(read(event.newValue)) }
    addEventListener('storage', listen)
    return () => removeEventListener('storage', listen)
  })
  return [value, (next: T) => { setValue(next); localStorage.setItem(key, JSON.stringify(next)) }]
}

/** Admin sections around the new one, so it reads in place. */
const SECTIONS = ['Compte', 'Apparence', 'Notifications', 'CLI', 'Serveurs MCP', 'Skills', 'Secrets', 'Archivage', 'Stockage', 'Accès distant', 'Sessions', 'Comptes', 'À propos']

function App() {
  const [scenario, setScenario] = useStored<Scenario>('storage.scenario', 'today')
  const [edition, setEdition] = useStored<Edition>('storage.edition', 'server')
  const [screen, setScreen] = useStored<Screen>('storage.screen', 'desktop')
  const [theme, setTheme] = useStored<Theme>('storage.theme', 'dark')
  const narrow = useMediaQuery('(max-width: 767px)')
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])

  const page = <Page scenario={scenario} edition={edition} narrow={narrow} />
  if (embedded) return page
  const study = <Study {...{ scenario, setScenario, edition, setEdition, screen, setScreen, theme, setTheme, phone: narrow }} />
  if (narrow) return <div className="flex h-full flex-col"><PhoneStudy>{study}</PhoneStudy><div className="min-h-0 flex-1">{page}</div></div>
  return (
    <div className="flex h-full">
      <aside className="w-72 shrink-0 overflow-y-auto border-r border-dashed border-line-strong bg-sunken">{study}</aside>
      <div className="min-w-0 flex-1">{screen === 'desktop' ? page : <PhoneFrame />}</div>
    </div>
  )
}

/** Static copy of the settings frame: section list on wide screens, the section alone on phones. */
function Page({ scenario, edition, narrow }: { scenario: Scenario; edition: Edition; narrow: boolean }) {
  const data = edition === 'server' ? SCENARIOS[scenario].snapshot : desktopVariant(SCENARIOS[scenario].snapshot)
  return (
    <div className="flex h-full min-h-0">
      {narrow ? null : (
        <nav className="w-56 shrink-0 overflow-y-auto border-r border-line px-3 py-5">
          <h2 className="mb-3 px-2 text-sm font-semibold">Réglages</h2>
          <ul className="flex flex-col gap-0.5">
            {SECTIONS.filter((name) => edition === 'server' || !['Accès distant', 'Comptes'].includes(name)).map((name) => (
              <li key={name}>
                <span className={cx('block rounded-md px-2 py-1.5 text-sm', name === 'Stockage' ? 'bg-accent-wash font-medium text-ink' : 'text-ink-soft')}>{name}</span>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 md:px-8">
        <div className="mx-auto max-w-3xl"><Storage data={data} edition={edition} /></div>
      </main>
    </div>
  )
}

/** A 390 × 844 frame loading the page itself, so media queries see a phone. */
function PhoneFrame() {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setScale(Math.min(1, (entry!.contentRect.height - 48) / 844)))
    if (box.current) observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={box} className="flex h-full items-center justify-center bg-canvas">
      <div style={{ width: 390 * scale + 20, height: 844 * scale + 20 }} className="rounded-[2.75rem] border border-line-strong bg-black p-2.5 shadow-pop">
        <iframe title="Téléphone" src="?embed=1" style={{ width: 390, height: 844, transform: `scale(${scale})`, transformOrigin: 'top left' }} className="rounded-[2.2rem] border-0 bg-canvas" />
      </div>
    </div>
  )
}

function PhoneStudy({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="shrink-0 border-b border-dashed border-line-strong bg-sunken">
      <button type="button" onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-1.5 px-3 text-xs text-ink-soft">
        Étude des réglages Stockage<ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      {open ? <div className="max-h-[60dvh] overflow-y-auto border-t border-dashed border-line-strong">{children}</div> : null}
    </div>
  )
}

function Study(props: {
  scenario: Scenario; setScenario: (value: Scenario) => void
  edition: Edition; setEdition: (value: Edition) => void
  screen: Screen; setScreen: (value: Screen) => void
  theme: Theme; setTheme: (value: Theme) => void
  phone: boolean
}) {
  const choice = (active: boolean) => cx('flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left text-sm',
    active ? 'bg-accent-wash text-ink' : 'text-ink-soft hover:bg-surface-high hover:text-ink')
  return (
    <div className="flex flex-col gap-5 p-4">
      <div>
        <h1 className="text-sm font-semibold">Réglages › Stockage · maquette</h1>
        <p className="mt-1 text-xs leading-relaxed text-ink-faint">
          Le premier scénario reprend les vrais chiffres de marldev ; les suivants montrent la page aux étapes d'après. Ce panneau en pointillés n'existe pas dans l'app.
        </p>
      </div>
      <Group title="Étape">
        {(Object.keys(SCENARIOS) as Scenario[]).map((key) => (
          <button key={key} type="button" onClick={() => props.setScenario(key)} className={choice(props.scenario === key)}>
            {SCENARIOS[key].label}<span className="text-xs text-ink-faint">{SCENARIOS[key].hint}</span>
          </button>
        ))}
      </Group>
      <Group title="Édition">
        <Segmented label="Édition" value={props.edition} onChange={props.setEdition}
          options={[{ value: 'server', label: 'Server', text: 'Server' }, { value: 'desktop', label: 'Desktop', text: 'Desktop' }]} />
      </Group>
      {props.phone ? null : (
        <Group title="Écran">
          <Segmented label="Écran" value={props.screen} onChange={props.setScreen}
            options={[{ value: 'desktop', label: 'Grand écran', text: 'Grand écran' }, { value: 'phone', label: 'Téléphone', text: 'Téléphone' }]} />
        </Group>
      )}
      <Group title="Thème">
        <Segmented label="Thème" value={props.theme} onChange={props.setTheme}
          options={[{ value: 'dark', label: 'Sombre', text: 'Sombre' }, { value: 'dark-contrast', label: 'Contraste', text: 'Contraste' }, { value: 'light', label: 'Clair', text: 'Clair' }]} />
      </Group>
      <Group title="À essayer">
        <ul className="flex list-disc flex-col gap-1 pl-4 text-xs leading-relaxed text-ink-soft">
          <li>Survoler la barre du contenu et les chiffres soulignés.</li>
          <li>Changer le délai de la rétention : le gain estimé suit.</li>
          <li>« Planifier la conversion… » : où écrire la copie, et quand.</li>
          <li>Passer d'une étape à l'autre pour voir la page évoluer.</li>
        </ul>
      </Group>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="mb-1 text-[0.6875rem] font-semibold tracking-wide text-ink-faint uppercase">{title}</h2>
      {children}
    </section>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><TooltipProvider delayDuration={120}><App /></TooltipProvider></StrictMode>)
