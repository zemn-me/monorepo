import { useEffect, useRef, useState } from 'react';
import { PerspectiveCamera, Scene } from 'three';
import {
	CSS3DObject,
	CSS3DRenderer,
} from 'three/addons/renderers/CSS3DRenderer.js';

import { Metadata } from '#root/ts/remix/metadata.js';

import styles from './page.module.css';

export const metadata: Metadata = { title: "Kate's art" };

interface Work {
	readonly title: string;
	readonly src: string;
	readonly alt: string;
}

const collection: readonly Work[] = [];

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
			image.src = item.src;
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
	const [works, setWorks] = useState(collection);
	useEffect(
		() => () => {
			if (works !== collection)
				works.forEach((item) => URL.revokeObjectURL(item.src));
		},
		[works],
	);
	return (
		<main className={styles.page}>
			<header>
				<h1>Kate Shadwell</h1>
				<span>Paintings</span>
			</header>
			{works.length > 0 ? (
				<Gallery key={works[0]?.src} works={works} />
			) : (
				<div className={styles.empty}>
					<h2>Exhibition in preparation</h2>
					<p>
						Preview your own selection of paintings on this device.
					</p>
				</div>
			)}
			{collection.length === 0 && (
				<footer>
					<label>
						Choose paintings
						<input
							type="file"
							multiple
							accept="image/jpeg,image/png,image/webp"
							onChange={(event) => {
								const files = Array.from(
									event.currentTarget.files ?? [],
								);
								if (files.length)
									setWorks(
										files.map((file) => ({
											src: URL.createObjectURL(file),
											title: file.name.replace(
												/\.[^.]+$/,
												'',
											),
											alt: file.name,
										})),
									);
								event.currentTarget.value = '';
							}}
						/>
					</label>
					<p>Private preview · Images stay on this device</p>
				</footer>
			)}
		</main>
	);
}
export const handle = { metadata };
