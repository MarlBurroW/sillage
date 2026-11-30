import './prototype.css'
import { ChevronDown, RefreshCw, Server } from 'lucide-react'
import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Badge, IconButton, Segmented, Tabs, cx } from '../../../apps/web/src/components/ui'
import { TooltipProvider } from '../../../apps/web/src/components/ui/Tooltip'
import { useMediaQuery } from '../../../apps/web/src/lib/viewport'
import { SCENARIOS, desktopVariant, type Edition, type Role, type Scenario } from './data'
import { Resources } from './Resources'

type Screen = 'desktop' | 'phone'
type Theme = 'dark' | 'dark-contrast' | 'light'
type View = 'processes' | 'browsers' | 'resources'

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

function App() {
  const [scenario, setScenario] = useStored<Scenario>('resources.scenario', 'now')
  const [role, setRole] = useStored<Role>('resources.role', 'admin')
  const [edition, setEdition] = useStored<Edition>('resources.edition', 'server')
  const [screen, setScreen] = useStored<Screen>('resources.screen', 'desktop')
  const [theme, setTheme] = useStored<Theme>('resources.theme', 'dark')
  const narrow = useMediaQuery('(max-width: 639px)')

  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])

  const page = <Page scenario={scenario} role={role} edition={edition} narrow={narrow} />
  if (embedded) return page

  const study = <Study {...{ scenario, setScenario, role, setRole, edition, setEdition, screen, setScreen, theme, setTheme, phone: narrow }} />
  if (narrow) {
    return (
      <div className="flex h-full flex-col">
        <PhoneStudy>{study}</PhoneStudy>
        <div className="min-h-0 flex-1">{page}</div>
      </div>
    )
  }
  return (
    <div className="flex h-full">
      <aside className="w-72 shrink-0 overflow-y-auto border-r border-dashed border-line-strong bg-sunken">{study}</aside>
      <div className="min-w-0 flex-1">{screen === 'desktop' ? page : <PhoneFrame />}</div>
    </div>
  )
}

/** Static copy of the Services page frame (header, intro, tabs) around the new tab. */
function Page({ scenario, role, edition, narrow }: { scenario: Scenario; role: Role; edition: Edition; narrow: boolean }) {
  const [view, setView] = useState<View>('resources')
  const base = edition === 'server' ? SCENARIOS[scenario].snapshot : desktopVariant(SCENARIOS[scenario].snapshot)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-6">
        <Server size={19} className="shrink-0 text-ink-faint" />
        <h1 className="text-base font-semibold">Services</h1>
        <Badge>22</Badge>
        <div className="ml-auto"><IconButton label="Actualiser"><RefreshCw size={17} /></IconButton></div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto flex max-w-5xl flex-col gap-6">
          <p className="max-w-xl text-sm text-ink-soft">Ce qui tourne sur la machine pour tes projets, et ce que ça lui coûte.</p>
          <Tabs label="Vues des services" value={view} onChange={setView} pinned={false}
            tabs={[{ value: 'processes', label: 'Processus' }, { value: 'browsers', label: 'Navigateurs · 2' }, { value: 'resources', label: 'Ressources' }]}>
            {view === 'resources' ? <Resources base={base} role={role} edition={edition} narrow={narrow} />
              : <p className="rounded-lg border border-dashed border-line-strong p-6 text-center text-sm text-ink-faint">Onglet existant, non reproduit dans la maquette.</p>}
          </Tabs>
        </div>
      </div>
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
        <iframe title="Téléphone" src="?embed=1" style={{ width: 390, height: 844, transform: `scale(${scale})`, transformOrigin: 'top left' }}
          className="rounded-[2.2rem] border-0 bg-canvas" />
      </div>
    </div>
  )
}

function PhoneStudy({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="shrink-0 border-b border-dashed border-line-strong bg-sunken">
      <button type="button" onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-1.5 px-3 text-xs text-ink-soft">
        Étude de l’onglet Ressources<ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      {open ? <div className="max-h-[60dvh] overflow-y-auto border-t border-dashed border-line-strong">{children}</div> : null}
    </div>
  )
}

function Study(props: {
  scenario: Scenario; setScenario: (value: Scenario) => void
  role: Role; setRole: (value: Role) => void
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
        <h1 className="text-sm font-semibold">Onglet Ressources · maquette</h1>
        <p className="mt-1 text-xs leading-relaxed text-ink-faint">
          « Maintenant » reprend un vrai relevé de marldev. Les autres scénarios et l’édition Desktop sont inventés. Ce panneau en pointillés sert à l’étude ; il n’existe pas dans l’app.
        </p>
      </div>
      <Group title="Scénario">
        {(Object.keys(SCENARIOS) as Scenario[]).map((key) => (
          <button key={key} type="button" onClick={() => props.setScenario(key)} className={choice(props.scenario === key)}>
            {SCENARIOS[key].label}
            <span className="text-xs text-ink-faint">{SCENARIOS[key].hint}</span>
          </button>
        ))}
      </Group>
      <Group title="Compte">
        <Segmented label="Compte" value={props.role} onChange={props.setRole}
          options={[{ value: 'admin', label: 'Admin', text: 'Admin' }, { value: 'member', label: 'Membre', text: 'Membre' }]} />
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
          <li>Survoler les courbes, les barres et la marge du disque.</li>
          <li>« Détail » sur le disque : ce qui l’occupe vraiment.</li>
          <li>« Mémoire sous pression » : l’alerte du plafond et la session gourmande.</li>
          <li>Passer en Membre : seules ses sessions restent détaillées.</li>
          <li>Desktop : pas de plafond Sillage, le reste de la machine tient en une ligne.</li>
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
