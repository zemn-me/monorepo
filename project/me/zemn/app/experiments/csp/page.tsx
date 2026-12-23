import { useState } from 'react';
import styles from '#root/project/me/zemn/app/experiments/csp/page.module.css';
import {
	checkRequest,
	requestTypes,
} from '#root/project/me/zemn/app/experiments/csp/policy.js';
import {
	Editor,
	Syntax,
	useParser,
} from '#root/project/me/zemn/app/experiments/csp/syntax.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';
import {
	effective,
	minify,
	parseHeaders,
	serializeExpandedCSP,
} from '#root/ts/csp-diff/index.js';

export const handle = {
	metadata: {
		title: 'CSP expander',
		description:
			'Expand a Content Security Policy into its explicit directives.',
	},
};

function httpURL(text: string, base?: URL) {
	if (!text.trim()) return undefined;
	try {
		const url = new URL(text, base);
		return ['https:', 'http:'].includes(url.protocol) ? url : undefined;
	} catch {
		return undefined;
	}
}

function Analysis({ headers }: { headers: string }) {
	const [origin, setOrigin] = useState('https://app.example/');
	const [resource, setResource] = useState('https://images.example/logo.svg');
	const [type, setType] = useState('img-src');
	const policies = parseHeaders(headers);
	const documentURL = httpURL(origin);
	const url = httpURL(resource, documentURL);
	const verdicts =
		documentURL &&
		url &&
		policies.map(policy => checkRequest(policy, type, documentURL, url));
	const result = verdicts?.includes('Blocked')
		? 'Blocked'
		: verdicts?.includes('Needs browser check')
			? 'Needs browser check'
			: 'Matches every source list';
	return (
		<details className={styles.tools}>
			<summary>Test a request or minify headers</summary>
			{policies.length === 0 ? (
				<p>No enforced policies.</p>
			) : (
				<>
					<h2>Test a request</h2>
					<p>
						“Matches” and “Blocked” describe the CSP3 source-list
						model for the initial HTTP(S) URL as entered. “Needs
						browser check” marks unsupported inputs or known browser
						differences. The model assumes parser-inserted scripts
						and no nonce, integrity metadata or redirect.
					</p>
					<div className={styles.fields}>
						<label>
							Document URL
							<input
								type="url"
								value={origin}
								onChange={e => setOrigin(e.target.value)}
							/>
						</label>
						<label>
							Resource URL
							<input
								value={resource}
								onChange={e => setResource(e.target.value)}
							/>
						</label>
						<label>
							Resource type
							<select
								value={type}
								onChange={e => setType(e.target.value)}
							>
								{[...requestTypes].map(([key, name]) => (
									<option key={key} value={key}>
										{name}
									</option>
								))}
							</select>
						</label>
					</div>
					<div aria-live="polite">
						{verdicts ? (
							<>
								<h3>{result}</h3>
								<ol>
									{verdicts.map((verdict, i) => (
										<li key={i}>
											{verdict} ·{' '}
											<code>
												{effective(policies[i]!, type)
													?.name ?? 'unrestricted'}
											</code>
										</li>
									))}
								</ol>
							</>
						) : (
							<p>
								Enter an HTTP(S) document URL and a valid
								relative or HTTP(S) resource URL.
							</p>
						)}
					</div>
					<h2>Minified headers</h2>
					<pre className={styles.output}>
						{policies
							.map(
								policy =>
									'Content-Security-Policy: ' + minify(policy)
							)
							.join('\n')}
					</pre>
				</>
			)}
		</details>
	);
}

function Expanded({
	headers,
	parser,
}: {
	headers: string;
	parser: ReturnType<typeof useParser>;
}) {
	const warnings = new Set<string>();
	const [copy, setCopy] = useState<{ value: string; success: boolean }>();
	let value: string;
	try {
		value = serializeExpandedCSP(headers, message => warnings.add(message));
	} catch (error) {
		return (
			<p role="alert">
				{error instanceof Error ? error.message : String(error)}
			</p>
		);
	}

	async function copyValue() {
		try {
			await navigator.clipboard.writeText(value);
			setCopy({ value, success: true });
		} catch {
			setCopy({ value, success: false });
		}
	}

	return (
		<>
			<div className={styles.toolbar}>
				<h2 id="expanded">Expanded CSP</h2>
				<button type="button" disabled={!value} onClick={copyValue}>
					{copy?.value === value && copy.success
						? 'Copied'
						: 'Copy header value'}
				</button>
			</div>
			{copy?.value === value && !copy.success && (
				<p role="status">
					Select the expanded policy and copy it manually.
				</p>
			)}
			{warnings.size > 0 && (
				<p role="status" className={styles.note}>
					{[...warnings].join(' ')}
				</p>
			)}
			{value ? (
				<>
					<pre
						className={styles.expanded}
						aria-labelledby="expanded"
						tabIndex={0}
					>
						<code>
							<Syntax
								text={value.replace(/([;,]) /g, '$1\n')}
								parser={parser}
							/>
						</code>
					</pre>
					{/'strict-dynamic'/i.test(headers) && (
						<p className={styles.note}>
							For inspection only. An explicit worker-src can
							behave differently from a script-src fallback
							containing <code>'strict-dynamic'</code>.
						</p>
					)}
					<Analysis headers={headers} />
				</>
			) : (
				<p className={styles.note}>
					Enter a policy to see its expansion.
				</p>
			)}
		</>
	);
}

export default function Page() {
	const parser = useParser();
	const [input, setInput] = useState(
		"default-src 'none';\nscript-src 'self' https://cdn.example;\nimg-src https: data:"
	);
	// A pasted policy can wrap across lines. A new HTTP field starts a new policy.
	const headers = input.replace(
		/\r?\n(?![ \t]*content-security-policy(?:-report-only)?:)/gi,
		' '
	);
	return (
		<main className={study.page}>
			<h1>CSP expander</h1>
			<p>
				Type a policy to spell out its inherited directives. Explicit
				rules take precedence.
			</p>
			<div className={styles.toolbar}>
				<label htmlFor="policy">Content Security Policy</label>
				<button
					type="button"
					disabled={!input}
					onClick={() => setInput('')}
				>
					Clear
				</button>
			</div>
			<Editor text={input} parser={parser} onChange={setInput} />
			<Expanded headers={headers} parser={parser} />
		</main>
	);
}
