import {
	SelectItem,
	SelectList,
	SelectPopup,
	SelectTrigger,
	SelectValue,
	Select as SeliaSelect,
} from "@nube-auth/components";
import type React from "react";

interface SelectOption {
	value: string;
	label: string;
}

interface SelectProps {
	value: string;
	onChange: (value: string) => void;
	options: SelectOption[];
	disabled?: boolean;
	placeholder?: string;
	className?: string;
	/** Its name for screen readers, where no visible label belongs to it. */
	label?: string;
}

export const Select: React.FC<SelectProps> = ({
	value,
	onChange,
	options,
	disabled = false,
	placeholder = "Select...",
	className,
	label,
}) => {
	const handleValueChange = (newValue: unknown) => {
		if (typeof newValue === "string") {
			onChange(newValue);
		}
	};

	return (
		<SeliaSelect
			// Items are held as { value, label }: giving the whole option shows its label, not its value.
			value={options.find((option) => option.value === value) ?? null}
			isItemEqualToValue={(item, selected) => (item as SelectOption)?.value === (selected as SelectOption)?.value}
			onValueChange={handleValueChange}
			disabled={disabled}
		>
			<SelectTrigger className={className} aria-label={label}>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectPopup>
				<SelectList>
					{options.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.label}
						</SelectItem>
					))}
				</SelectList>
			</SelectPopup>
		</SeliaSelect>
	);
};
