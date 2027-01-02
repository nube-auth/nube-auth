import { ENTITY_ICON_PATH } from "../lib/entity-icons";

interface EntityIconProps {
	id?: string | null;
	fallbackId?: string;
	size: number;
	className?: string;
}

export function EntityIcon({ id, fallbackId, size, className }: EntityIconProps) {
	const iconId = id && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? id : fallbackId;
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
