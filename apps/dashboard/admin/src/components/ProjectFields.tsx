import { Field, FieldDescription, Input, Label, Textarea } from "@nube-auth/components";
import { IconPicker } from "./IconPicker";

export interface ProjectForm {
	name: string;
	slug: string;
	description: string;
	icon: string;
}

/** The fields of a project, for creating one and for its settings. */
export function ProjectFields({ form, onChange }: { form: ProjectForm; onChange: (form: ProjectForm) => void }) {
	return (
		<>
			<Field>
				<Label htmlFor="project-name">Name</Label>
				<Input
					id="project-name"
					required
					value={form.name}
					onChange={(event) => onChange({ ...form, name: event.target.value })}
				/>
			</Field>
			<Field>
				<Label htmlFor="project-slug">Slug</Label>
				<Input
					id="project-slug"
					required
					pattern="[a-z0-9\-]+"
					title="Lowercase letters, numbers and hyphens"
					aria-describedby="project-slug-help"
					value={form.slug}
					onChange={(event) => onChange({ ...form, slug: event.target.value })}
				/>
				<FieldDescription id="project-slug-help">
					A short name of its own. Use lowercase letters, numbers and hyphens.
				</FieldDescription>
			</Field>
			<Field>
				<Label htmlFor="project-description">
					Description <span className="text-muted">(optional)</span>
				</Label>
				<Textarea
					id="project-description"
					rows={3}
					value={form.description}
					onChange={(event) => onChange({ ...form, description: event.target.value })}
				/>
			</Field>
			<IconPicker selectedIconId={form.icon} onSelect={(icon) => onChange({ ...form, icon })} />
		</>
	);
}
