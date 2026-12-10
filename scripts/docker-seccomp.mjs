/**
 * Writes deploy/sillage-seccomp.json, the seccomp profile a container needs for the agents' browsers
 * (card 254): Docker's default one, which forbids user namespaces, plus the few calls Chromium's
 * sandbox makes to build its own.
 *
 * To follow Docker's own profile, change COMMIT and run `node scripts/docker-seccomp.mjs`.
 * `--check` only tells whether the file is what this writes.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Of moby/profiles, 10 November 2026. */
const COMMIT = '9ee3204f0d0c'
const file = fileURLToPath(new URL('../deploy/sillage-seccomp.json', import.meta.url))

// Of the namespaces a process may ask for, all but the three the sandbox uses: user, PID and network.
const CLONE_NEWTIME = 0x80
const OTHERS = 0x20000 /* mounts */ | 0x2000000 /* cgroups */ | 0x4000000 /* host name */ | 0x8000000 /* IPC */
const without = (flags) => [{ index: 0, value: flags, valueTwo: 0, op: 'SCMP_CMP_MASKED_EQ' }]

const added = [
  {
    names: ['clone'],
    action: 'SCMP_ACT_ALLOW',
    args: without(OTHERS),
    comment: 'Sillage: user, PID and network namespaces, for the sandbox of Chromium. No other kind.',
    excludes: { arches: ['s390', 's390x'] },
  },
  {
    names: ['unshare'],
    action: 'SCMP_ACT_ALLOW',
    args: without(OTHERS | CLONE_NEWTIME),
    comment: 'Sillage: the same, for a process of the sandbox that moves itself to a new one.',
  },
  {
    names: ['chroot'],
    action: 'SCMP_ACT_ALLOW',
    comment: 'Sillage: the sandbox shuts its processes in an empty directory. The kernel only lets it do so in its own namespace.',
  },
]

const response = await fetch(`https://raw.githubusercontent.com/moby/profiles/${COMMIT}/seccomp/default.json`)
if (!response.ok) throw new Error(`moby/profiles ${COMMIT}: HTTP ${response.status}`)
const docker = await response.json()
const profile = {
  comment: `Docker's default seccomp profile (github.com/moby/profiles, commit ${COMMIT}, Apache License 2.0), modified for Sillage by scripts/docker-seccomp.mjs: its last ${added.length} rules are added.`,
  ...docker,
  syscalls: [...docker.syscalls, ...added],
}
const text = `${JSON.stringify(profile, null, 2)}\n`

if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) throw new Error('deploy/sillage-seccomp.json is not what scripts/docker-seccomp.mjs writes.')
  console.log('deploy/sillage-seccomp.json is up to date')
} else {
  writeFileSync(file, text)
  console.log(`${file}: ${docker.syscalls.length} rules of Docker's, ${added.length} added`)
}
