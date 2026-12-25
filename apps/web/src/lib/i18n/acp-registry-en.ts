import type { AcpRegistryErrorCode } from '@sillage/protocol'

/** The ACP registry, and what installs from it. */
export const acpRegistryEn = {
  'error.agent_registry_unavailable': 'The agent registry cannot be reached. Check the server’s connection, then try again.',
  'error.agent_registry_entry_unknown': 'This agent, or this version of it, is no longer in the registry.',
  'error.agent_consent_required': 'The registry gives no checksum for this download, so Sillage cannot verify it. Confirm that you accept it before installing.',
  'error.agent_digest_mismatch': 'The download does not match the checksum the registry gives. Nothing was installed.',
  'error.agent_digest_changed': 'This version now downloads as another file than last time (checksum {current}, formerly {previous}). Nothing was installed.',
  'error.agent_archive_refused': 'Sillage refused this download, and installed nothing. {reason}',
  'error.agent_package_refused': 'Sillage refused this package, and installed nothing. {reason}',
  'error.agent_build_required': 'Installing this version means building {packages}, which runs their code. Nothing was installed.',
  'error.agent_disk_full': 'Not enough free space on the disk to install this agent.',
  'error.agent_update_refused': 'Version {version} did not do as well as the current one, which stays in place. {reason}',
  'error.agent_no_previous_version': 'There is no earlier version to go back to.',
} satisfies Record<`error.${AcpRegistryErrorCode}`, string>
