import { Field, Input, Label } from "@nube-auth/components";
import { useId } from "react";

export interface Dates {
	from: string;
	to: string;
}

/** Two date inputs for a filter row. Both are empty for "any time". */
export function DateRange({ from, to, onChange }: Dates & { onChange: (dates: Dates) => void }) {
	const id = useId();
	return (
		<>
			<Field className="w-full sm:w-44">
				<Label htmlFor={`${id}-from`}>From</Label>
				<Input
					id={`${id}-from`}
					type="date"
					max={to || undefined}
					value={from}
					onChange={(event) => onChange({ from: event.target.value, to })}
				/>
			</Field>
			<Field className="w-full sm:w-44">
				<Label htmlFor={`${id}-to`}>To</Label>
				<Input
					id={`${id}-to`}
					type="date"
					min={from || undefined}
					value={to}
					onChange={(event) => onChange({ from, to: event.target.value })}
				/>
			</Field>
		</>
	);
}
