import { SERVICE_IDS, type ServiceId } from '@/lib/services'

/**
 * The services shown in the static shell: every one but Clerk, whose
 * mentions only appear while the clerk-tools flag is on.
 */
export const BASE_SERVICE_IDS: readonly ServiceId[] = SERVICE_IDS.filter(
	(id) => id !== 'clerk',
)

/** "A, B and C" from a list of names. */
export function joinNames(names: readonly string[]): string {
	if (names.length < 2) return names.join('')
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
