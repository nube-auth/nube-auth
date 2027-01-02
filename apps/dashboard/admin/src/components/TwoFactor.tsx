import {
	Alert,
	Button,
	Dialog,
	DialogBody,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogPopup,
	DialogTitle,
	Field,
	Input,
	Label,
} from "@nube-auth/components";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { fetchAPI } from "../hooks/api";
import { ME_KEY, queryClient } from "../lib/session";
import { answerWith } from "../lib/two-factor";
import { CopyButton } from "./Page";
import { PageLoader } from "./PageLoader";

/** Drawn here in the browser: the key in it must not reach another site. */
const QrCode = lazy(() => import("qrcode.react").then((module) => ({ default: module.QRCodeSVG })));

const PATH = "/v1/admin/me/two-factor";
const post = <T,>(action: string, body?: object) =>
	fetchAPI<T>(`${PATH}/${action}`, { method: "POST", ...(body && { body: JSON.stringify(body) }) });

/** Opens when a request needs a code. The request goes on once the code is right. */
export function TwoFactorGate() {
	const [asked, setAsked] = useState<{ setUp: boolean; done: (ok: boolean) => void } | null>(null);
	useEffect(() => answerWith((setUp) => new Promise((done) => setAsked({ setUp, done }))), []);
	if (!asked) return null;
	const done = (ok: boolean) => {
		asked.done(ok);
		setAsked(null);
	};
	return asked.setUp ? <SetUpTwoFactor onDone={done} /> : <EnterCode onDone={done} />;
}

function CodeForm({
	title,
	text,
	label,
	hint,
	submit,
	children,
	onCode,
	onCancel,
}: {
	title: string;
	text: string;
	label: string;
	hint?: string;
	submit: string;
	children?: ReactNode;
	onCode: (code: string) => Promise<unknown>;
	onCancel: () => void;
}) {
	const [code, setCode] = useState("");
	const check = useMutation({ mutationFn: onCode, onError: () => setCode("") });
	return (
		<Dialog open onOpenChange={(open) => !open && onCancel()}>
			<DialogPopup className="flex max-h-[calc(100dvh-2rem)] flex-col">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
				</DialogHeader>
				<form
					className="flex min-h-0 flex-col"
					onSubmit={(event: FormEvent) => {
						event.preventDefault();
						check.mutate(code.replace(/\s/g, ""));
					}}
				>
					<DialogBody className="min-h-0 space-y-5 overflow-y-auto">
						<DialogDescription>{text}</DialogDescription>
						{children}
						<Field>
							<Label htmlFor="two-factor-code">{label}</Label>
							<Input
								id="two-factor-code"
								autoComplete="one-time-code"
								autoCapitalize="none"
								spellCheck={false}
								// With steps before it, people start at those.
								autoFocus={!children}
								required
								maxLength={40}
								className="font-mono"
								value={code}
								onChange={(event) => setCode(event.target.value)}
							/>
							{hint && <p className="text-sm text-muted">{hint}</p>}
						</Field>
						{check.error && (
							<Alert variant="danger" role="alert">
								{check.error.message}
							</Alert>
						)}
					</DialogBody>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={onCancel}>
							Cancel
						</Button>
						<Button type="submit" disabled={check.isPending || !code.trim()}>
							{check.isPending ? "Checking…" : submit}
						</Button>
					</DialogFooter>
				</form>
			</DialogPopup>
		</Dialog>
	);
}

function EnterCode({ onDone }: { onDone: (ok: boolean) => void }) {
	return (
		<CodeForm
			title="Enter your code"
			text="This step needs a code from your authenticator app. You will not be asked again for 10 minutes."
			label="Code"
			hint="No phone at hand? Enter one of your recovery codes."
			submit="Continue"
			onCode={(code) => post("verify", { code }).then(() => onDone(true))}
			onCancel={() => onDone(false)}
		/>
	);
}

/** Two steps: add the key to an app and prove it with a code, then keep the recovery codes. */
export function SetUpTwoFactor({ onDone }: { onDone: (ok: boolean) => void }) {
	const [recovery, setRecovery] = useState<string[] | null>(null);
	const key = useQuery({
		queryKey: ["two-factor-setup"],
		queryFn: () => post<{ secret: string; uri: string }>("setup"),
		// A key is for this window only: the next one starts with a new key.
		gcTime: 0,
		staleTime: Number.POSITIVE_INFINITY,
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});

	if (recovery) {
		const text = recovery.join("\n");
		const close = () => {
			queryClient.invalidateQueries({ queryKey: ME_KEY });
			onDone(true);
		};
		return (
			<Dialog open onOpenChange={(open) => !open && close()} disablePointerDismissal>
				<DialogPopup>
					<DialogHeader>
						<DialogTitle>Keep your recovery codes</DialogTitle>
					</DialogHeader>
					<DialogBody className="space-y-5">
						<DialogDescription>
							Two-factor codes are on. If you lose your phone, each of these works once in place of a
							code. This is the only time you can see them, so save them somewhere safe.
						</DialogDescription>
						<pre className="rounded bg-(--surface-secondary) p-4 text-center font-mono text-sm leading-7 sm:columns-2">
							{text}
						</pre>
						<CopyButton value={text} label="Copy all" />
					</DialogBody>
					<DialogFooter>
						<Button onClick={close}>I saved them</Button>
					</DialogFooter>
				</DialogPopup>
			</Dialog>
		);
	}

	return (
		<CodeForm
			title="Turn on two-factor codes"
			text="They protect secrets, refunds and payment accounts. You do not need them to sign in. You need an authenticator app, such as Google Authenticator, 1Password or Apple Passwords."
			label="2. Enter the 6-digit code the app shows"
			submit="Turn on"
			onCode={async (code) =>
				setRecovery((await post<{ recoveryCodes: string[] }>("confirm", { code })).recoveryCodes)
			}
			onCancel={() => onDone(false)}
		>
			<div className="space-y-2">
				<h3 className="text-sm font-medium">1. Scan this with your app</h3>
				{key.data ? (
					<>
						<div className="mx-auto size-44 overflow-hidden rounded">
							<Suspense>
								<QrCode
									value={key.data.uri}
									title="QR code with the key for your authenticator app"
									marginSize={4}
									className="size-full"
								/>
							</Suspense>
						</div>
						<p className="text-sm text-muted">
							Cannot scan it? Type this key in, or{" "}
							<a href={key.data.uri} className="font-medium text-primary underline">
								open it in an app on this device
							</a>
							.
						</p>
						<code className="block rounded bg-(--surface-secondary) p-3 font-mono text-sm break-all">
							{key.data.secret.match(/.{4}/g)?.join(" ")}
						</code>
						<CopyButton value={key.data.secret} label="Copy key" />
					</>
				) : key.error ? (
					<Alert variant="danger" role="alert">
						{key.error.message}
					</Alert>
				) : (
					<PageLoader />
				)}
			</div>
		</CodeForm>
	);
}
