import { DiagramCallout } from '#root/project/me/zemn/components/DiagramCallout/index.js';
import type { Part } from './picking.js';
import { type Axis, dimensionNames, lengthLabel } from './measurement.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import chart from '#root/project/me/zemn/app/experiments/space_junk/style.module.css';
import { SlideRule } from '#root/project/me/zemn/app/experiments/slide_rule/slide_rule.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';
import type { Metadata } from '#root/ts/remix/metadata.js';
import modular from '#root/project/me/zemn/app/experiments/freecad/modular_campaign_bookcase.json';
import traveling from '#root/project/me/zemn/app/experiments/freecad/traveling_bookcase.json';
import {
	type AssemblyMesh,
	type PartAnnotation,
	firstFrame,
	initialViewport,
	openAssembly,
	type Rotation,
} from './scene.js';
import style from './style.module.css';

import { wrapYaw } from './angles.js';

const designs = [
	{
		name: 'Traveling bookcase',
		project: 'traveling_bookcase',
		model: traveling as unknown as AssemblyMesh,
	},
	{
		name: 'Modular campaign bookcase',
		project: 'modular_campaign_bookcase',
		model: modular as unknown as AssemblyMesh,
	},
] as const;

function partDimensions(part: Part) {
	return part.mm.map(lengthLabel).join(' × ');
}

function PartLabel({ part, x, y, width, height }: PartAnnotation) {
	const lines = [
		part.name,
		...(part.group ? [part.group] : []),
		part.material ?? 'Material unspecified',
		...part.mm.map(
			(length, axis) => `${dimensionNames[axis]} ${lengthLabel(length)}`
		),
	];
	return (
		<g className={style.annotation}>
			<DiagramCallout
				x={x}
				y={y}
				width={width}
				height={height}
				label={lines.join(', ')}
				lines={lines}
				background="#f7f6f2"
			/>
		</g>
	);
}

function Assembly({ design }: { design: (typeof designs)[number] }) {
	const svg = useRef<SVGSVGElement>(null);
	const mount = useRef<SVGGElement>(null);
	const highlight = useRef<SVGGElement>(null);
	const [selected, setSelected] = useState<Part>();
	const togglePart = useCallback((part: Part) => {
		setSelected(current => (current === part ? undefined : part));
	}, []);
	const [annotation, setAnnotation] = useState<PartAnnotation>();
	const [viewer, setViewer] = useState<ReturnType<typeof openAssembly>>();
	const [rotation, setRotation] = useState<Rotation>({
		yaw: -24,
		pitch: 17,
		spinning: false,
	});
	const [index, select] = useState(0);
	const [axis, setAxis] = useState<Axis>(0);
	const poses = Object.keys(design.model.poses);
	const pose = poses[index]!;
	const size = design.model.measurements[pose]!;
	// The shared renderer adopts these SVG nodes when the page hydrates.
	const drawing = useMemo(
		() => (
			<g
				className="park-scene"
				aria-hidden="true"
				strokeWidth="0.4"
				strokeLinejoin="round"
			>
				{firstFrame(
					design.model,
					Object.keys(design.model.poses)[0]!
				).map((batch, i) => (
					<g key={i}>
						{batch.map(([d, fill], j) => (
							<path key={j} d={d} fill={fill} stroke={fill} />
						))}
					</g>
				))}
			</g>
		),
		[design]
	);
	useEffect(() => {
		const lifetime = new AbortController();
		setViewer(
			openAssembly(
				svg.current!,
				mount.current!,
				highlight.current!,
				design.model,
				lifetime.signal,
				setRotation,
				setAnnotation,
				togglePart
			)
		);
		return () => lifetime.abort();
	}, [design, togglePart]);
	useEffect(() => {
		viewer?.pose(pose);
	}, [pose, viewer]);
	useEffect(() => {
		viewer?.measure(axis);
	}, [axis, viewer]);

	useEffect(() => {
		viewer?.highlightPart(selected);
	}, [selected, viewer]);
	const parts = useMemo(
		() => (
			<section className={style.parts} aria-label="Parts">
				<h2>
					Parts <span>({design.model.parts.length})</span>
				</h2>
				<ul>
					{design.model.parts.map(part => (
						<li key={part.id}>
							<button
								type="button"
								aria-pressed={selected === part}
								onClick={() => {
									togglePart(part);
									if (selected !== part)
										svg.current?.scrollIntoView({
											block: 'nearest',
										});
								}}
							>
								<strong>
									{part.name}
									{part.group && <small>{part.group}</small>}
								</strong>
								<span>
									{part.material ?? 'Material unspecified'}
								</span>
								<span
									aria-label={`Width, height, depth: ${partDimensions(part)}`}
								>
									{partDimensions(part)}
								</span>
							</button>
						</li>
					))}
				</ul>
			</section>
		),
		[design, selected, togglePart]
	);

	return (
		<>
			<div className={style.stage}>
				<svg
					role="img"
					ref={svg}
					tabIndex={0}
					viewBox={`0 0 ${initialViewport.join(' ')}`}
					aria-label={
						design.name + ' in 3D. Use the arrow keys to rotate.'
					}
				>
					<g ref={mount}>{drawing}</g>
					<g
						ref={highlight}
						className={style.highlight}
						aria-label={
							selected
								? `Highlighted part: ${selected.name}`
								: undefined
						}
					/>
					{annotation && <PartLabel {...annotation} />}
				</svg>
			</div>
			{size && (
				<div
					className={style.measures}
					role="group"
					aria-label="Overall dimensions"
				>
					{dimensionNames.map((name, index) => (
						<button
							key={name}
							aria-pressed={axis === index}
							onClick={() => setAxis(index as Axis)}
						>
							<span>{name}</span>{' '}
							<strong>{lengthLabel(size.mm[index]!)}</strong>
						</button>
					))}
				</div>
			)}
			<div className={style.toolbar}>
				<div
					role="group"
					aria-label="Assembly position"
					className={style.poses}
				>
					{poses.map((item, i) => (
						<button
							key={item}
							aria-pressed={i === index}
							onClick={() => select(i)}
						>
							{item.charAt(0).toUpperCase() + item.slice(1)}
						</button>
					))}
				</div>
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
			<p className={style.hint}>
				Hover to inspect a part. Click or tap to highlight it. Drag
				sideways or use the arrow keys to rotate. Pinch to zoom.
			</p>
			<div className={style.notes}>
				{parts}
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
