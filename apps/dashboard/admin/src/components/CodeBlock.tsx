import { CopyButton } from "./Page";

export function CodeBlock({ label, code }: { label: string; code: string }) {
	return (
		<div className="min-w-0 space-y-2">
			{/* A long line scrolls sideways, so the keyboard has to reach the block. */}
			<section
				aria-label={label}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region
				tabIndex={0}
				className="overflow-x-auto rounded bg-(--code-bg) p-4 text-(--code-text) outline-primary focus-visible:outline-2"
			>
				<pre className="m-0 font-mono text-[13px] leading-relaxed">
					<code>{code}</code>
				</pre>
			</section>
			<CopyButton value={code} label="Copy" />
		</div>
	);
}
