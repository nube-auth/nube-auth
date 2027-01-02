import { Alert, Button, Card, formatDate } from "@nube-auth/components";
import { DEFAULT_PROJECT_ICON_ID } from "@nube-auth/shared";
import { type FormEvent, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ConfirmModal } from "../components/ConfirmModal";
import { LoadFailed, PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import { ProjectFields, type ProjectForm } from "../components/ProjectFields";
import { useToast } from "../components/Toast";
import { useDeleteProject, useProject, useProjectRole, useUpdateProject } from "../hooks/api";
import type { Project } from "../types/admin";

export function ProjectSettingsPage() {
	const { projectId = "" } = useParams<{ projectId: string }>();
	const { data: project, isPending, refetch } = useProject(projectId);

	return (
		<>
			<PageHeader title="Project settings" />
			{isPending ? (
				<PageLoader />
			) : !project ? (
				<LoadFailed onRetry={refetch}>This project did not load.</LoadFailed>
			) : (
				// The form keeps what was typed, so another project needs a form of its own.
				<Settings key={project.id} project={project} />
			)}
		</>
	);
}

function Settings({ project }: { project: Project }) {
	const navigate = useNavigate();
	const { showToast } = useToast();
	const { mutate: update, isPending: isSaving, error } = useUpdateProject(project.id);
	const deleteProject = useDeleteProject(project.id);
	const role = useProjectRole(project.id);
	const [deleting, setDeleting] = useState(false);
	const [form, setForm] = useState<ProjectForm>({
		name: project.name,
		slug: project.slug,
		description: project.description ?? "",
		icon: project.icon || DEFAULT_PROJECT_ICON_ID,
	});
	// Until the role is known the form stays open: the API checks it again.
	const readOnly = role === "member";

	const save = (event: FormEvent) => {
		event.preventDefault();
		update(form, { onSuccess: () => showToast("Project saved", "success") });
	};

	return (
		<div className="flex max-w-xl flex-col gap-6">
			<Card className="p-5">
				<form onSubmit={save}>
					<fieldset disabled={readOnly} className="flex flex-col gap-5">
						<ProjectFields form={form} onChange={setForm} />
						{error && (
							<Alert variant="danger" role="alert">
								{error.message}
							</Alert>
						)}
						{readOnly ? (
							<p className="text-sm text-muted">Only the owner and admins can change these.</p>
						) : (
							<Button type="submit" disabled={isSaving} className="self-start">
								{isSaving ? "Saving…" : "Save changes"}
							</Button>
						)}
					</fieldset>
				</form>
				<dl className="mt-5 divide-y divide-border border-t border-border text-sm">
					<div className="flex flex-wrap justify-between gap-x-4 py-3.5">
						<dt className="text-muted">Project ID</dt>
						<dd className="font-mono">{project.id}</dd>
					</div>
					{project.createdAt && (
						<div className="flex flex-wrap justify-between gap-x-4 pt-3.5">
							<dt className="text-muted">Created</dt>
							<dd>{formatDate(project.createdAt)}</dd>
						</div>
					)}
				</dl>
			</Card>

			<Card className="p-5">
				<h2 className="font-semibold">Delete this project</h2>
				<p className="mt-1 text-sm text-muted">
					Nobody can sign in to its apps any more, and the team loses access. Subscriptions at Stripe or Dodo
					keep running and charging, so end those first.
				</p>
				{role && role !== "owner" ? (
					<p className="mt-3 text-sm">Only the owner can delete it.</p>
				) : (
					<Button variant="danger" className="mt-4" onClick={() => setDeleting(true)}>
						Delete project
					</Button>
				)}
			</Card>

			<ConfirmModal
				isOpen={deleting}
				onClose={() => setDeleting(false)}
				onConfirm={async () => {
					try {
						await deleteProject.mutateAsync();
						showToast("Project deleted", "success");
						navigate("/projects");
					} catch (failure) {
						showToast(failure instanceof Error ? failure.message : "The project was not deleted", "error");
					}
				}}
				title={`Delete ${project.name}?`}
				message="Sign-in to all its apps stops at once. You cannot undo this. Subscriptions at Stripe or Dodo keep running until you end them."
				confirmText="Delete project"
				variant="danger"
				requireCaptcha
			/>
		</div>
	);
}
