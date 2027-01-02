import { ENTITY_ICON_PATH } from "../lib/entity-icons";

interface EntityIconProps {
	id?: string | null;
	fallbackId?: string;
	size: number;
	className?: string;
}

export function EntityIcon({ id, fallbackId, size, className }: EntityIconProps) {
	// "application" is the database's default for an app, and is not in the icon set.
	const iconId = id && id !== "application" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? id : fallbackId;
	if (!iconId) return null;

	const mask = `url("${ENTITY_ICON_PATH}/${iconId}.svg") center / contain no-repeat`;

	return (
		<span
			aria-hidden="true"
			className={`inline-block shrink-0 bg-current ${className ?? ""}`}
			style={{ width: size, height: size, mask, WebkitMask: mask }}
		/>
	);
}
