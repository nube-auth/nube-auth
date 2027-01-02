"use client";

import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

export const chipVariants = cva("inline-flex items-center rounded-full ring font-medium whitespace-nowrap", {
	variants: {
		variant: {
			default: "bg-chip ring-chip-border text-foreground",
			primary: "bg-(--info-bg) ring-transparent text-(--info-text)",
			success: "bg-(--success-bg) ring-transparent text-success",
			warning: "bg-(--warning-bg) ring-transparent text-warning",
			info: "bg-(--info-bg) ring-transparent text-(--info-text)",
			danger: "bg-(--danger-bg) ring-transparent text-danger",
			outline: "ring-chip-border text-foreground",
			plain: "bg-transparent ring-transparent text-foreground",
		},
		size: {
			sm: "text-[13px] px-2 h-5.5 [&_svg:not([class*=size-])]:size-3.5 gap-1",
			md: "text-sm px-2.5 h-6.5 [&_svg:not([class*=size-])]:size-4 gap-2",
			lg: "px-3 h-7.5 [&_svg:not([class*=size-])]:size-4.5 gap-3",
		},
		pill: {
			true: "rounded-full",
		},
	},
	defaultVariants: {
		variant: "default",
		size: "md",
	},
});

export function Chip({
	render,
	variant,
	size,
	pill,
	className,
	...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof chipVariants>) {
	return useRender({
		defaultTagName: "div",
		render,
		props: {
			"data-slot": "chip",
			className: cn(chipVariants({ variant, size, pill, className })),
			...props,
		},
	});
}

export function ChipButton({ ...props }: useRender.ComponentProps<"button">) {
	return (
		<button
			data-slot="chip-button"
			className="opacity-60 hover:opacity-100 transition-opacity cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
			{...props}
		/>
	);
}
