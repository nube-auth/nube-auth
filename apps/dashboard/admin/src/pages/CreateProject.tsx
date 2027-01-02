import { Alert, Button, Card } from "@nube-auth/components";
import { DEFAULT_PROJECT_ICON_ID } from "@nube-auth/shared";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/Page";
import { ProjectFields, type ProjectForm } from "../components/ProjectFields";
import { useToast } from "../components/Toast";
import { useCreateProject } from "../hooks/api";

// The same as slugify() on the server.
const slugOf = (name: string) =>
	name
		.toLowerCase()
		.trim()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.substring(0, 50);

export function CreateProjectPage() {
	const navigate = useNavigate();
	const { showToast } = useToast();
	const { mutate: create, isPending, error } = useCreateProject();
	const [form, setForm] = useState<ProjectForm>({
		name: "",
		slug: "",
		description: "",
		icon: DEFAULT_PROJECT_ICON_ID,
	});

	// The slug follows the name until someone types their own.
	const change = (next: ProjectForm) =>
		setForm(
			next.name !== form.name && form.slug === slugOf(form.name) ? { ...next, slug: slugOf(next.name) } : next,
		);

	const submit = (event: FormEvent) => {
		event.preventDefault();
		create(form, {
			onSuccess: (project) => {
				showToast("Project created", "success");
				navigate(`/projects/${project.id}`);
			},
		});
	};

	return (
		<>
			<PageHeader title="New project">You can change all of this later.</PageHeader>
			<Card className="max-w-xl p-5">
				<form onSubmit={submit} className="flex flex-col gap-5">
					<ProjectFields form={form} onChange={change} />
					{error && (
						<Alert variant="danger" role="alert">
							{error.message}
						</Alert>
					)}
					<div className="flex gap-2">
						<Button type="submit" disabled={isPending}>
							{isPending ? "Creating…" : "Create project"}
						</Button>
						<Button type="button" variant="outline" onClick={() => navigate("/projects")}>
							Cancel
						</Button>
					</div>
				</form>
			</Card>
		</>
	);
}
