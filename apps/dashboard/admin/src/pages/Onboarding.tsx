import { Card, Icon, IconType } from "@nube-auth/components";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/Page";
import { PageLoader } from "../components/PageLoader";
import config from "../config";
import { useProjectApps, useProjects } from "../hooks/api";

export function OnboardingPage() {
	const { data: projects, isPending } = useProjects();
	const project = projects?.[0];
	const { data: apps } = useProjectApps(project?.id ?? "");
	const app = apps?.[0];
	if (isPending) return <PageLoader />;

	const inProject = project && `/projects/${project.id}`;
	const inApp = inProject && app && `${inProject}/apps/${app.id}`;
	const steps = [
		{
			title: "Create a project",
			text: "It holds your apps, your team and your payment accounts.",
			done: !!project,
			to: "/projects/new",
			link: "New project",
		},
		{
			title: "Add an app",
			text: "Give it a name, and the address people come back to after they sign in.",
			done: !!app,
			to: inProject && `${inProject}/apps/new`,
			link: "New app",
		},
		{
			title: "Connect it",
			text: "Copy a few lines into your app. They already have your app ID in them.",
			done: false,
			to: inApp && `${inApp}/developers`,
			link: "Open the integration guide",
		},
	];
	const next = steps.findIndex((step) => !step.done);

	return (
		<>
			<PageHeader title="Get started">Three steps until people can sign in to your app.</PageHeader>
			<Card className="max-w-2xl px-5">
				<ol className="divide-y divide-border">
					{steps.map((step, index) => (
						<li
							key={step.title}
							className="flex gap-4 py-5"
							aria-current={index === next ? "step" : undefined}
						>
							<span
								className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${
									step.done
										? "bg-(--success-bg) text-(--success-text)"
										: "bg-(--info-bg) text-(--info-text)"
								}`}
							>
								{step.done ? <Icon icon={IconType.Check} size={16} /> : index + 1}
							</span>
							<div>
								<h2 className="font-semibold">
									{step.title}
									{step.done && <span className="font-normal text-muted"> (done)</span>}
								</h2>
								<p className="text-muted">{step.text}</p>
								{index === next && step.to && (
									<Link to={step.to} className="mt-2 inline-block font-medium text-primary">
										{step.link}
									</Link>
								)}
							</div>
						</li>
					))}
				</ol>
			</Card>
			<p className="text-muted">
				Want to read first?{" "}
				<a href={config.docsUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
					Open the docs
				</a>
			</p>
		</>
	);
}
