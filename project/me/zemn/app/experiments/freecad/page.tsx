import { useEffect, useRef, useState } from 'react';
import chart from '#root/project/me/zemn/app/experiments/space_junk/style.module.css';
import { SlideRule } from '#root/project/me/zemn/app/experiments/slide_rule/slide_rule.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';
import type { Metadata } from '#root/ts/remix/metadata.js';
import * as assets from './assets.js';
import type { openAssembly, Rotation } from './scene.js';
import style from './style.module.css';

import { wrapYaw } from './angles.js';

const designs = [
	{
		name: 'Traveling bookcase',
		project: 'traveling_bookcase',
		model: assets.travelingModel,
		description:
			'Two oak cases hinge together like the covers of a book. Each half holds two adjustable shelves above a pair of drawers.',
		dimensions: 'Closed case · 17 × 14 × 27¼ in',
		poses: [
			{ name: 'Open', image: assets.open },
			{ name: 'Closed', image: assets.closed },
		],
	},
	{
		name: 'Modular campaign bookcase',
		project: 'modular_campaign_bookcase',
		model: assets.modularModel,
		description:
			'Two book boxes sit above a drawer box. Each door folds around the side of its box so the modules can stack for shelving or close for travel.',
		dimensions: 'Box footprint · 520 × 300 mm · Stack height · 938 mm',
		poses: [
			{ name: 'Assembled', image: assets.assembled },
			{ name: 'Packed', image: assets.packed },
			{ name: 'Exploded', image: assets.exploded },
		],
	},
] as const;

function Assembly({ design }: { design: (typeof designs)[number] }) {
	const svg = useRef<SVGSVGElement>(null);
	const [viewer, setViewer] =
		useState<Awaited<ReturnType<typeof openAssembly>>>();
	const [rotation, setRotation] = useState<Rotation>({
		yaw: -24,
		pitch: 17,
		spinning: false,
	});
	const [failed, setFailed] = useState(false);
	const [index, select] = useState(0);
	const pose = design.poses[index]!;
	useEffect(() => {
		const lifetime = new AbortController();
		const element = svg.current!;
		void import('./scene.js')
			.then(({ openAssembly }) =>
				openAssembly(
					element,
					design.model,
					lifetime.signal,
					setRotation
				)
			)
			.then(scene => {
				if (!lifetime.signal.aborted) setViewer(scene);
			})
			.catch(() => {
				if (!lifetime.signal.aborted) setFailed(true);
			});
		return () => lifetime.abort();
	}, [design]);
	useEffect(() => {
		viewer?.pose(pose.name.toLowerCase());
	}, [pose, viewer]);

	return (
		<>
			<div className={style.stage}>
				{!viewer && (
					<img
						src={pose.image}
						alt={
							design.name +
							', ' +
							pose.name.toLowerCase() +
							' view'
						}
					/>
				)}
				<svg
					role="img"
					ref={svg}
					tabIndex={viewer ? 0 : -1}
					aria-hidden={!viewer}
					aria-label={
						design.name + ' in 3D. Use the arrow keys to rotate.'
					}
				/>
			</div>
			<div className={style.toolbar}>
				<div
					role="group"
					aria-label="Assembly position"
					className={style.poses}
				>
					{design.poses.map((item, i) => (
						<button
							key={item.name}
							aria-pressed={i === index}
							onClick={() => select(i)}
						>
							{item.name}
						</button>
					))}
				</div>
				{viewer && (
					<div
						role="group"
						aria-label="Camera controls"
						className={style.tools}
					>
						<button
							aria-label="Zoom out"
							title="Zoom out"
							onClick={() => viewer.zoom(1.25)}
						>
							−
						</button>
						<button
							aria-label="Zoom in"
							title="Zoom in"
							onClick={() => viewer.zoom(0.8)}
						>
							+
						</button>
						<button onClick={viewer.reset}>Reset view</button>
					</div>
				)}
			</div>
			{viewer && (
				<div
					className={`${style.rulers} ${chart.viewControls}`}
					aria-label="Model rotation"
					role="group"
				>
					{(['yaw', 'pitch'] as const).map(axis => (
						<SlideRule
							key={axis}
							label={axis[0]!.toUpperCase() + axis.slice(1)}
							readout={`${Math.round(rotation[axis])}°`}
							centre={rotation[axis]}
							min={axis === 'pitch' ? -89 : -Infinity}
							max={axis === 'pitch' ? 89 : Infinity}
							pitch={4}
							tick={5}
							major={30}
							tickLabel={mark =>
								String(axis === 'yaw' ? wrapYaw(mark) : mark)
							}
							readPosition={() => rotation[axis]}
							seek={mark =>
								viewer.setAngle(
									axis,
									axis === 'yaw'
										? wrapYaw(mark)
										: Math.max(-89, Math.min(89, mark))
								)
							}
							inputProps={{
								min: axis === 'yaw' ? -180 : -89,
								max: axis === 'yaw' ? 180 : 89,
								value: Math.round(rotation[axis]),
								'aria-valuetext': `${Math.round(rotation[axis])}°`,
								onChange: e =>
									viewer.setAngle(
										axis,
										e.currentTarget.valueAsNumber
									),
							}}
						>
							{axis === 'yaw' && (
								<label
									className={`${chart.rulerValue} ${chart.switch}`}
								>
									<span>Auto-rotate</span>
									<input
										type="checkbox"
										checked={rotation.spinning}
										onChange={e => {
											const spinning =
												e.currentTarget.checked;
											setRotation(current => ({
												...current,
												spinning,
											}));
											viewer.setSpinning(spinning);
										}}
									/>
								</label>
							)}
						</SlideRule>
					))}
				</div>
			)}
			<p className={style.hint} role="status">
				{viewer
					? 'Drag or use the arrow keys to rotate. Scroll or pinch to zoom.'
					: failed
						? '3D is unavailable. Select a position to see its FreeCAD rendering.'
						: 'Loading 3D view…'}
			</p>
			<div className={style.notes}>
				<p>{design.description}</p>
				<p>{design.dimensions}</p>
				<a
					href={
						'https://github.com/zemn-me/monorepo/tree/main/project/freecad/' +
						design.project
					}
				>
					FreeCAD source and construction notes
				</a>
			</div>
		</>
	);
}

export default function Page() {
	const [index, select] = useState(0);
	const design = designs[index]!;
	return (
		<main className={study.page}>
			<h1>FreeCAD designs.</h1>
			<div className={style.design}>
				<label htmlFor="bookcase-design">Design</label>
				<select
					id="bookcase-design"
					value={index}
					onChange={event => select(Number(event.target.value))}
				>
					{designs.map((item, i) => (
						<option key={item.project} value={i}>
							{item.name}
						</option>
					))}
				</select>
			</div>
			<Assembly key={design.project} design={design} />
		</main>
	);
}

export const metadata = {
	title: 'FreeCAD designs',
	description: 'Explore the traveling and modular campaign bookcases in 3D.',
} satisfies Metadata;
export const handle = { metadata };
