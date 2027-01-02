/** The browser and system behind a user agent, in words people know. */
export function describeDevice(ua: string | null | undefined): { name: string; mobile: boolean } {
	const has = (text: string) => Boolean(ua?.includes(text));
	// Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
	const browser = has("Edg/")
		? "Edge"
		: has("OPR/")
			? "Opera"
			: has("Firefox/") || has("FxiOS/")
				? "Firefox"
				: has("Chrome/") || has("CriOS/")
					? "Chrome"
					: has("Safari/")
						? "Safari"
						: null;
	const ios = has("iPhone") || has("iPad");
	const system = ios
		? "iOS"
		: has("Android")
			? "Android"
			: has("Windows")
				? "Windows"
				: has("Mac OS")
					? "macOS"
					: has("Linux")
						? "Linux"
						: null;
	return { name: [browser, system].filter(Boolean).join(" on ") || "Unknown device", mobile: ios || has("Android") };
}

const countries = new Intl.DisplayNames(["en"], { type: "region" });

export function countryName(code: string | null | undefined): string | null {
	try {
		return code ? (countries.of(code.toUpperCase()) ?? null) : null;
	} catch {
		return null;
	}
}
