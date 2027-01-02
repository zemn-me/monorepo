import { useState } from 'react';
import { Link } from '#root/ts/react/router/Link/index.js';
import { Counter } from './count.js';
import { incrementTitle } from './step.js';

export default function Home() {
	const [count, setCount] = useState(0);
	return (
		<main>
			<h1>Hello, world!</h1>
			<button
				onClick={() =>
					setCount(value => new Counter(value).increment())
				}
				title={incrementTitle(count)}
				type="button"
			>
				Count: {count}
			</button>
			<Link href="/about">About</Link>
		</main>
	);
}
export const handle = { metadata: { title: 'Home' } };
