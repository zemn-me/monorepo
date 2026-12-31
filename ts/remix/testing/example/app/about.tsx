import { onlineManager } from '@tanstack/query-core';
import { useState } from 'react';
import { Link } from '#root/ts/react/router/Link/index.js';
import { nextCount } from './step.js';
export function loader() {
	return { message: 'Prerendered loader data' };
}
export default function About({
	loaderData,
}: {
	loaderData: ReturnType<typeof loader>;
}) {
	const [count, setCount] = useState(0);
	return (
		<main>
			<h1>About this site</h1>
			<p>{loaderData.message}</p>
			<output>{onlineManager.isOnline() ? 'Online' : 'Offline'}</output>
			<button
				type="button"
				title={`Increment to ${nextCount(count)}`}
				onClick={async () => {
					const { default: url } =
						await import('./counter-worker.js?worker&url');
					const worker = new Worker(url, { type: 'module' });
					worker.onmessage = ({ data }) => {
						setCount(data);
						worker.terminate();
					};
					worker.postMessage(count);
				}}
			>
				Worker count: {count}
			</button>
			<Link href="/">Home</Link>
		</main>
	);
}
export const handle = { metadata: { title: 'About' } };
