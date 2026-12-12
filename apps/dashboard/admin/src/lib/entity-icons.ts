declare const __ENTITY_ICON_PATH__: string;

export const ENTITY_ICON_PATH = __ENTITY_ICON_PATH__;

export function iconLabel(id: string) {
	return id.replace(
		/(^|-)([a-z0-9])/g,
		(_, separator: string, letter: string) => `${separator ? " " : ""}${letter.toUpperCase()}`,
	);
}
