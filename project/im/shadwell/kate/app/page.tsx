import { useEffect, useRef, useState } from 'react';
import { PerspectiveCamera, Scene } from 'three';
import {
	CSS3DObject,
	CSS3DRenderer,
} from 'three/addons/renderers/CSS3DRenderer.js';

import { Metadata } from '#root/ts/remix/metadata.js';

import fentonHouse from './paintings/fenton-house.jpg';
import fireStation from './paintings/fire-station.jpg';
import flaskWalk from './paintings/flask-walk.jpg';
import hampsteadHighStreet from './paintings/hampstead-high-street.jpg';
import highgateCat from './paintings/highgate-cat.jpg';
import highgateWood from './paintings/highgate-wood.jpg';
import hollyBush from './paintings/holly-bush.jpg';
import keatsHouse from './paintings/keats-house.jpg';
import kenwood from './paintings/kenwood.jpg';
import styles from './page.module.css';

export const metadata: Metadata = {
	title: 'Kate Shadwell | Hampstead & Highgate',
};

interface Work {
	readonly title: string;
	readonly src: string;
	readonly alt: string;
}

const collection: readonly Work[] = [
	{
		src: highgateCat,
		title: 'Cat in a Bicycle Basket, Highgate',
		alt: 'A tabby curls up in a wicker basket on a turquoise bicycle outside the Prince of Wales.',
	},
	{
		src: flaskWalk,
		title: 'Flask Walk, Hampstead',
		alt: 'Sunlight crosses the pavement in front of a grey shopfront with a black bollard.',
	},
	{
		src: keatsHouse,
		title: 'Front Garden, Keats House',
		alt: 'Pale blue flowers cast long shadows beside a sunlit window.',
	},
	{
		src: hampsteadHighStreet,
		title: 'Hampstead High Street',
		alt: 'A row of red and ochre shopfronts rises against a turquoise sky.',
	},
	{
		src: highgateWood,
		title: 'Highgate Wood Playground',
		alt: 'Children swing and cartwheel under a canopy of green leaves.',
	},
	{
		src: hollyBush,
		title: 'The Holly Bush, Hampstead',
		alt: 'A vintage car faces a white pub with hanging flower baskets.',
	},
	{
		src: fentonHouse,
		title: 'Fenton House',
		alt: 'A red brick house glows amid a circular border of flowers against deep blue.',
	},
	{
		src: fireStation,
		title: 'Hampstead Fire Station',
		alt: 'A clock tower and steep red brick gable stand against a blue-grey sky.',
	},
	{
		src: kenwood,
		title: 'Kenwood Bath House',
		alt: 'Green leaves frame a view over black railings towards brick buildings.',
	},
];

function Gallery({ works }: { readonly works: readonly Work[] }) {
	const wall = useRef<HTMLDivElement>(null);
	const [index, setIndex] = useState(0);
	const [detail, setDetail] = useState(false);
	const target = useRef(0);
	const redraw = useRef<(() => void) | null>(null);
	const work = works[index];

	useEffect(() => {
		const element = wall.current;
		if (!element) return;
		const scene = new Scene();
		const camera = new PerspectiveCamera(45, 1, 1, 5000);
		const renderer = new CSS3DRenderer();
		element.append(renderer.domElement);
		const frames = works.map((item) => {
			const image = document.createElement('img');
			image.className = styles.frame ?? '';
			image.alt = '';
			image.decoding = 'async';
			image.draggable = false;
			const frame = new CSS3DObject(image);
			scene.add(frame);
			return frame;
		});

		// Place nearby works on a curved wall around the visitor.
		let position = target.current;
		let request = 0;
		let last = performance.now();
		function draw(now: number) {
			const delta = target.current - position;
			const elapsed = Math.min(80, now - last);
			last = now;
			if (
				Math.abs(delta) < 0.001 ||
				window.matchMedia('(prefers-reduced-motion: reduce)').matches
			) {
				position = target.current;
			} else {
				position += delta * (1 - Math.exp(-elapsed / 95));
				request = requestAnimationFrame(draw);
			}
			frames.forEach((frame, i) => {
				const angle = (i - position) * 0.98;
				frame.visible = Math.abs(angle) < 1.55;
				if (frame.visible && !frame.element.hasAttribute('src')) {
					const work = works[i];
					if (work) frame.element.setAttribute('src', work.src);
				}
				frame.position.set(
					950 * Math.sin(angle),
					0,
					-950 * Math.cos(angle),
				);
				frame.rotation.y = -angle;
			});
			renderer.render(scene, camera);
		}
		function refresh() {
			cancelAnimationFrame(request);
			last = performance.now();
			draw(last);
		}
		const observer = new ResizeObserver(() => {
			const { clientWidth: w, clientHeight: h } = element;
			if (!w || !h) return;
			camera.aspect = w / h;
			camera.fov =
				(360 / Math.PI) *
				Math.atan(Math.max(375, 440 / camera.aspect) / 950);
			camera.updateProjectionMatrix();
			renderer.setSize(w, h);
			refresh();
		});
		observer.observe(element);
		redraw.current = refresh;
		return () => {
			cancelAnimationFrame(request);
			observer.disconnect();
			redraw.current = null;
			renderer.domElement.remove();
		};
	}, [works]);

	function select(next: number) {
		if (next < 0 || next >= works.length) return;
		target.current = next;
		setIndex(next);
		redraw.current?.();
	}

	if (!work) return null;
	return (
		<section
			aria-label="Paintings"
			onKeyDown={(event) => {
				if (event.key === 'ArrowRight') select(index + 1);
				if (event.key === 'ArrowLeft') select(index - 1);
				if (event.key === 'Escape') setDetail(false);
			}}
		>
			<button
				type="button"
				className={styles.stage}
				aria-label={
					detail ? 'Return to gallery' : 'View painting up close'
				}
				onClick={() => setDetail(!detail)}
			>
				<div ref={wall} aria-hidden="true" hidden={detail} />
				{detail && (
					<img
						className={styles.detail}
						src={work.src}
						alt={work.alt}
					/>
				)}
			</button>
			<nav aria-label="Gallery controls">
				<button
					type="button"
					disabled={index === 0}
					onClick={() => select(index - 1)}
				>
					← Previous
				</button>
				<div aria-live="polite">
					<h2>{work.title}</h2>
					<span>
						{index + 1} / {works.length}
					</span>
					<p className={styles.description}>{work.alt}</p>
				</div>
				<button
					type="button"
					disabled={index === works.length - 1}
					onClick={() => select(index + 1)}
				>
					Next →
				</button>
			</nav>
			<p>
				{detail ? 'Tap to return' : 'Tap the centre for a closer look'}
			</p>
		</section>
	);
}

export default function Main() {
	return (
		<main className={styles.page}>
			<header>
				<h1>Kate Shadwell</h1>
				<span>Hampstead &amp; Highgate</span>
			</header>
			<Gallery works={collection} />
		</main>
	);
}
export const handle = { metadata };
