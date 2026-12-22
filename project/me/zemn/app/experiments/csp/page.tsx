import { useMemo, useState } from 'react';
import styles from '#root/project/me/zemn/app/experiments/csp/page.module.css';
import {
	checkRequest,
	requestTypes,
} from '#root/project/me/zemn/app/experiments/csp/policy.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';
import {
	diffCSP,
	effective,
	expandCSP,
	minify,
	parseHeaders,
	type Rule,
} from '#root/ts/csp-diff/index.js';

export const handle = {
	metadata: {
		title: 'CSP diff',
		description:
			'Compare Content Security Policy headers and test request sources.',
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

function Analysis({ before, after }: { before: string; after: string }) {
	const [side, setSide] = useState('After');
	const [origin, setOrigin] = useState('https://app.example/');
	const [resource, setResource] = useState('https://images.example/logo.svg');
	const [type, setType] = useState('img-src');
	const policies = parseHeaders(side === 'After' ? after : before);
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
			<label className={styles.fields}>
				Policies to test
				<select value={side} onChange={e => setSide(e.target.value)}>
					<option>Before</option>
					<option>After</option>
				</select>
			</label>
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

function Rules({
	rules,
	directive,
}: {
	rules: readonly Rule[];
	directive: string;
}) {
	if (!rules.length) return <em>Unrestricted</em>;
	return rules.map(({ name, value }, i) => (
		<div key={i}>
			<code>{value || '(empty)'}</code>
			{name !== directive && <small>from {name}</small>}
		</div>
	));
}

function expand(headers: string) {
	try {
		return { rules: expandCSP(headers) };
	} catch (error) {
		return {
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

function Editor({
	label,
	value,
	onChange,
	error,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	error?: string;
}) {
	return (
		<div>
			<label className={styles.fields}>
				{label}
				<textarea
					rows={4}
					spellCheck={false}
					value={value}
					onChange={e => onChange(e.target.value)}
					aria-invalid={!!error}
					aria-describedby={error ? label + '-error' : undefined}
				/>
			</label>
			{error && (
				<p id={label + '-error'} role="alert">
					{error}
				</p>
			)}
		</div>
	);
}

const example = "default-src 'none'; script-src 'self'; img-src https:";

export default function Page() {
	const [before, setBefore] = useState(example);
	const [after, setAfter] = useState(
		example + '; child-src https://embed.example'
	);
	const [changesOnly, setChangesOnly] = useState(false);
	const previous = useMemo(() => expand(before), [before]);
	const next = useMemo(() => expand(after), [after]);
	const valid = !!previous.rules && !!next.rules;
	const changed = new Set(
		valid ? diffCSP(before, after).changes.map(row => row.directive) : []
	);
	const directives = new Set([
		...changed,
		...(previous.rules?.keys() ?? []),
		...(next.rules?.keys() ?? []),
	]);
	const filtered = valid && changesOnly;
	const rows = filtered ? changed : directives;
	return (
		<main className={study.page}>
			<h1>CSP diff</h1>
			<p>
				Compare Content Security Policies after applying CSP3 fallbacks.
				Enter one enforced header per line. Leave a side blank for no
				policy.
			</p>
			<div className={styles.editors}>
				<Editor
					label="Before"
					value={before}
					onChange={setBefore}
					error={previous.error}
				/>
				<Editor
					label="After"
					value={after}
					onChange={setAfter}
					error={next.error}
				/>
			</div>
			<div className={styles.toolbar}>
				<h2>Expanded directives</h2>
				<label>
					<input
						type="checkbox"
						checked={filtered}
						disabled={!valid}
						onChange={e => setChangesOnly(e.target.checked)}
					/>
					Changes only
				</label>
			</div>
			<p className={styles.status} role="status">
				{!valid
					? 'Fix the highlighted input to compare policies.'
					: changed.size === 0
						? 'No effective directive changes'
						: changed.size +
							(changed.size === 1
								? ' directive changed'
								: ' directives changed')}
			</p>
			{rows.size > 0 && (
				<table
					className={styles.comparison}
					aria-label="Expanded directives"
				>
					<thead>
						<tr>
							<th scope="col">Directive</th>
							<th scope="col">Before</th>
							<th scope="col">After</th>
						</tr>
					</thead>
					<tbody>
						{[...rows].map(directive => (
							<tr
								key={directive}
								className={
									changed.has(directive)
										? styles.changed
										: undefined
								}
							>
								<th scope="row">
									<code>{directive}</code>
									{changed.has(directive) && (
										<small>Changed</small>
									)}
									{directive === 'child-src' && (
										<small>Fallback</small>
									)}
									{(directive === 'script-src' ||
										directive === 'style-src') && (
										<small>Evaluation</small>
									)}
								</th>
								{[previous, next].map((side, i) => (
									<td key={i}>
										{side.rules ? (
											<Rules
												rules={
													side.rules.get(directive) ??
													[]
												}
												directive={directive}
											/>
										) : (
											'—'
										)}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			)}
			{valid && <Analysis before={before} after={after} />}
			<p className={styles.note}>
				<a href="https://github.com/zemn-me/monorepo/tree/main/ts/csp-diff">
					@zemnmez/csp-diff
				</a>{' '}
				compares effective lists. Different lists can still allow the
				same requests. Reporting and unknown directives are ignored.
			</p>
		</main>
	);
}
