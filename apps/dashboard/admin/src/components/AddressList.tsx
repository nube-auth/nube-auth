import { Button, Icon, IconType, Input } from "@nube-auth/components";

/** A list of addresses to add to and take from, such as the redirect URIs of an app. */
export function AddressList({
	legend,
	help,
	placeholder,
	type = "text",
	values,
	onChange,
}: {
	legend: string;
	help: string;
	placeholder: string;
	type?: "text" | "url";
	values: string[];
	onChange: (values: string[]) => void;
}) {
	return (
		<fieldset className="flex flex-col items-start gap-2">
			<legend className="font-medium">{legend}</legend>
			<p className="text-sm text-muted">{help}</p>
			{values.map((value, index) => (
				<div key={index} className="flex w-full gap-2">
					<Input
						type={type}
						aria-label={`${legend}, ${index + 1}`}
						placeholder={placeholder}
						value={value}
						onChange={(event) =>
							onChange(values.map((old, other) => (other === index ? event.target.value : old)))
						}
					/>
					<Button
						type="button"
						variant="plain"
						size="icon"
						className="shrink-0"
						aria-label={`Remove ${value || "this row"}`}
						onClick={() => onChange(values.filter((_, other) => other !== index))}
					>
						<Icon icon={IconType.Close} size={16} />
					</Button>
				</div>
			))}
			<Button type="button" variant="outline" size="sm" onClick={() => onChange([...values, ""])}>
				<Icon icon={IconType.Add} size={16} />
				Add one
			</Button>
		</fieldset>
	);
}

export const filled = (values: string[]) => values.map((value) => value.trim()).filter(Boolean);
