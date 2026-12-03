import { useState } from 'react';
import styles from '#root/project/me/zemn/app/experiments/csp/page.module.css';
import {
	checkRequest,
	effective,
	effectiveDirectives,
	minify,
	parseHeaders,
	requestTypes,
} from '#root/project/me/zemn/app/experiments/csp/policy.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';

export const handle = {
	metadata: {
		title: 'CSP policy comparison',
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

function Analysis({ headers }: { headers: string }) {
	const [origin, setOrigin] = useState('https://app.example/');
	const [resource, setResource] = useState('https://images.example/logo.svg');
	const [type, setType] = useState('img-src');
	let policies;
	try {
		policies = parseHeaders(headers);
	} catch (error) {
		return (
			<p role="status">
				{error instanceof Error ? error.message : String(error)}
			</p>
		);
	}
	if (!policies.length)
		return <p>Add an enforced policy to compare its directives.</p>;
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
	const directives = new Set([
		...effectiveDirectives,
		...policies.flatMap(policy => [...policy.keys()]),
	]);
	return (
		<>
			<h2>Test a request</h2>
			<p>
				“Matches” and “Blocked” describe the CSP3 source-list model for
				the initial HTTP(S) URL as entered. “Needs browser check” marks
				unsupported inputs or known browser differences. The model
				assumes parser-inserted scripts and no nonce, integrity metadata
				or redirect.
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
										{effective(policies[i]!, type)?.name ??
											'unrestricted'}
									</code>
								</li>
							))}
						</ol>
					</>
				) : (
					<p>
						Enter an HTTP(S) document URL and a valid relative or
						HTTP(S) resource URL.
					</p>
				)}
			</div>
			<h2>Effective directives</h2>
			<div
				className={styles.scroll}
				tabIndex={0}
				role="region"
				aria-label="Effective directives by policy"
			>
				<table>
					<thead>
						<tr>
							<th scope="col">Directive</th>
							{policies.map((_, i) => (
								<th scope="col" key={i}>
									Policy {i + 1}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{[...directives].map(name => (
							<tr key={name}>
								<th scope="row">{name}</th>
								{policies.map((policy, i) => {
									const rule = effective(policy, name);
									return (
										<td key={i}>
											{rule ? (
												<>
													<code>
														{rule.value ||
															'(empty)'}
													</code>
													{rule.name !== name && (
														<small>
															from {rule.name}
														</small>
													)}
												</>
											) : (
												'—'
											)}
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<h2>Minified headers</h2>
			<pre className={styles.output}>
				{policies
					.map(policy => 'Content-Security-Policy: ' + minify(policy))
					.join('\n')}
			</pre>
		</>
	);
}

export default function Page() {
	const [headers, setHeaders] = useState(
		"default-src 'self'; img-src 'self' https://images.example\nimg-src 'self'; font-src https:"
	);
	return (
		<main className={study.page}>
			<h1>CSP policy comparison</h1>
			<label className={styles.fields}>
				Enforced policies, one header per line
				<textarea
					rows={4}
					spellCheck={false}
					value={headers}
					onChange={e => setHeaders(e.target.value)}
				/>
			</label>
			<Analysis headers={headers} />
		</main>
	);
}
