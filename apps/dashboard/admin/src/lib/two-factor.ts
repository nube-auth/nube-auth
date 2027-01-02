/** Shows the window that asks for a code, or the one that turns codes on. Resolves to whether that worked. */
type Ask = (setUp: boolean) => Promise<boolean>;

let ask: Ask = async () => false;
let open: Promise<boolean> | undefined;

export const answerWith = (next: Ask) => {
	ask = next;
};

/** Two requests that need a code at the same time share one window. */
export function askForCode(setUp: boolean): Promise<boolean> {
	open ??= ask(setUp).finally(() => {
		open = undefined;
	});
	return open;
}
