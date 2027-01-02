"use client";

import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../../lib/cn";

export const headingVariants = cva("font-semibold text-foreground", {
	variants: {
		size: {
			sm: "text-base",
			md: "text-xl tracking-tight",
			lg: "text-2xl tracking-tight",
		},
	},
	defaultVariants: {
		size: "lg",
	},
});

export function Heading({
	level,
	size,
	className,
	render,
	...props
}: useRender.ComponentProps<"h1"> &
	VariantProps<typeof headingVariants> & {
		level?: 1 | 2 | 3 | 4 | 5 | 6;
	}) {
	const levelMap = {
		lg: 1,
		md: 2,
		sm: 3,
	};

	const selectedLevel = level ?? levelMap[size || "lg"];

	return useRender({
		defaultTagName: `h${selectedLevel}` as keyof React.JSX.IntrinsicElements,
		render,
		props: {
			"data-slot": "heading",
			className: cn(headingVariants({ size, className })),
			...props,
		},
	});
}
