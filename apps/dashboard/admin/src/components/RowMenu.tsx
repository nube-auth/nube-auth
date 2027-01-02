import { Button, Icon, IconType, Menu, MenuPopup, MenuTrigger } from "@nube-auth/components";
import type { ReactNode } from "react";

/** The "…" menu at the end of a table row. */
export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
	return (
		<Menu>
			<MenuTrigger
				render={
					<Button variant="plain" size="sm-icon" aria-label={label}>
						<Icon icon={IconType.More} size={18} />
					</Button>
				}
			/>
			<MenuPopup align="end" size="compact" className="min-w-44">
				{children}
			</MenuPopup>
		</Menu>
	);
}
