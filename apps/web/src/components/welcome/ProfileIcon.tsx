import { Code, Sparkles, Wrench } from 'lucide-react'
import type { WelcomeProfile } from '@sillage/protocol'

const ICONS = { developer: Code, technical: Wrench, nonTechnical: Sparkles } satisfies Record<WelcomeProfile, unknown>

/** The welcome profile card's icons: wherever the profile is chosen again, it reads as the same choice. */
export function ProfileIcon({ profile, size, className }: { profile: WelcomeProfile; size: number; className?: string }) {
  const Icon = ICONS[profile]
  return <Icon size={size} className={className} />
}
