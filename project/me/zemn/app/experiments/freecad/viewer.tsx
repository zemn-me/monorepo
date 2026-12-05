import * as assets from './documents.js';
import exportedMetadata from './gallery_metadata.json';
import { designs } from './catalog.js';
import { captionLayout, leaderEnd } from './caption_layout.js';
import { DiagramCallout } from '#root/project/me/zemn/components/DiagramCallout/index.js';
import type { Part } from './picking.js';
import { dimensionNames, lengthLabel } from './measurement.js';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import chart from '#root/project/me/zemn/app/experiments/space_junk/style.module.css';
import { SlideRule } from '#root/project/me/zemn/app/experiments/slide_rule/slide_rule.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';
import { useMatch, useNavigate } from 'react-router';
import {
	type AssemblyMesh,
	type ModelNode,
	type PartAnnotation,
	firstFrame,
	initialViewport,
	initialGuides,
	openAssembly,
	type Rotation,
} from './scene.js';
import style from './style.module.css';

import { wrapYaw } from './angles.js';

type Design = (typeof designs)[number];
const metadata: Record<Design['key'], {
	description: string;
	printables: { id: string; title: string; href: string }[];
}> = exportedMetadata;

function partDimensions(part: Part) {
	return part.mm.map(lengthLabel).join(' × ');
}

function PartLabel({
	part,
	x,
	y,
	width,
	height,
	place,
}: PartAnnotation & { place: ReturnType<typeof captionLayout> }) {
	const lines = [
		part.name,
		...(part.group ? [part.group] : []),
		part.material ?? 'Material unspecified',
		...part.mm.map(
			(length, axis) => `${dimensionNames[axis]} ${lengthLabel(length)}`
		),
	];
	const box = place(
		x,
		y - 32,
		Math.max(...lines.map(line => line.length)) * 6.5 + 8,
		lines.length * 12 + 4
	);
	const end = leaderEnd(box, x, y);
	return (
		<g className={style.annotation}>
			<DiagramCallout
				x={x}
				y={y}
				width={width}
				height={height}
				caption={{
					x: box.left + 4,
					y: box.top + 8,
					endX: end.x,
					endY: end.y,
				}}
				label={lines.join(', ')}
				lines={lines}
				background="#f7f6f2"
			/>
		</g>
	);
}

function Assembly({
	design,
	downloadUrl,
}: {
	design: AssemblyMesh;
	downloadUrl: string;
}) {
	const svg = useRef<SVGSVGElement>(null);
	const mount = useRef<SVGGElement>(null);
	const [selected, setSelected] = useState<Part | ModelNode | undefined>(
		design.tree
	);
	const togglePart = useCallback((part: Part | ModelNode) => {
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

	const poses = Object.keys(design.poses);
	const pose = poses[index]!;
	const [frame, setGuides] = useState(() => initialGuides(design, pose));
	// The shared renderer adopts these SVG nodes when the page hydrates.
	const drawing = useMemo(
		() => (
			<g
				className="park-scene"
				aria-hidden="true"
				strokeWidth="0.4"
				strokeLinejoin="round"
			>
				{firstFrame(design, Object.keys(design.poses)[0]!).map(
					(batch, i) => (
						<g key={i}>
							{batch.map(([d, fill], j) => (
								<path key={j} d={d} fill={fill} stroke={fill} />
							))}
						</g>
					)
				)}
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
				design,
				lifetime.signal,
				setRotation,
				setAnnotation,
				togglePart,
				setGuides
			)
		);
		return () => lifetime.abort();
	}, [design, togglePart]);
	useEffect(() => {
		viewer?.pose(pose);
	}, [pose, viewer]);

	useEffect(() => {
		viewer?.selectPart(selected);
	}, [selected, viewer]);
	const ledger = useRef<HTMLElement>(null);
	useEffect(() => {
		let group = ledger.current
			?.querySelector('[aria-pressed="true"]')
			?.closest('details');
		while (group) {
			group.open = true;
			group = group.parentElement?.closest('details') ?? null;
		}
	}, [selected]);
	const parts = useMemo(() => {
		const byId = new Map(design.parts.map(part => [part.id, part]));
		function row(node: ModelNode, root = false): React.ReactNode {
			const part = byId.get(node.id);
			const content = part ? (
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
					<strong>{part.name}</strong>
					<span>{part.material ?? 'Material unspecified'}</span>
					<span
						aria-label={`Width, height, depth: ${partDimensions(part)}`}
					>
						{partDimensions(part)}
					</span>
				</button>
			) : (
				<span className={style.treeLabel}>{node.name}</span>
			);
			return (
				<li key={node.id}>
					{node.children.length ? (
						<details open={root}>
							<summary>
								<button
									type="button"
									className={style.groupSelect}
									aria-pressed={selected === node}
									onClick={event => {
										event.preventDefault();
										togglePart(node);
										if (selected !== node)
											svg.current?.scrollIntoView({
												block: 'nearest',
											});
									}}
								>
									{node.name}
								</button>
							</summary>
							{part && content}
							<ul>
								{node.children.map(child =>
									row(child, node === design.tree)
								)}
							</ul>
						</details>
					) : (
						content
					)}
				</li>
			);
		}
		return (
			<section ref={ledger} className={style.parts} aria-label="Parts">
				<h2>
					Parts <span>({design.parts.length})</span>
				</h2>
				<ul>{row(design.tree, true)}</ul>
			</section>
		);
	}, [design, selected, togglePart]);

	const place = captionLayout(frame.model, frame.width, frame.height);
	const guides = frame.guides.map(g => {
		const box = place(g.x, g.y, g.label.length * 7.2 + 8, 18);
		const end = leaderEnd(box, g.ax, g.ay);
		return {
			...g,
			x: (box.left + box.right) / 2,
			y: (box.top + box.bottom) / 2,
			path: g.path + `M${g.ax} ${g.ay}L${end.x} ${end.y}`,
		};
	});

	return (
		<>
			<div className={style.stage}>
				<svg
					role="img"
					ref={svg}
					tabIndex={0}
					viewBox={`0 0 ${initialViewport.join(' ')}`}
					aria-label={
						design.tree.name +
						' in 3D. Use the arrow keys to rotate.'
					}
				>
					<g ref={mount}>{drawing}</g>
					{guides.map(g => (
						<g
							key={g.label}
							data-measurement=""
							pointerEvents="none"
						>
							<path d={g.path} />
							<text x={g.x} y={g.y}>
								{g.label}
							</text>
						</g>
					))}
					{annotation && <PartLabel {...annotation} place={place} />}
				</svg>
			</div>
			{poses.length > 1 && (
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
								{item}
							</button>
						))}
					</div>
				</div>
			)}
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
				Hover to inspect a part. Click or tap to pin its label. Drag
				sideways or use the arrow keys to rotate.
			</p>
			<div className={style.notes}>
				<a href={downloadUrl} download={design.filename}>
					Download .FCStd
				</a>
				{parts}
			</div>
		</>
	);
}

function Printables({ items, gallery }: { items: readonly Design[]; gallery: boolean }) {
	const links = items.flatMap(item =>
		metadata[item.key].printables.map(file => (
			<li key={`${item.key}/${file.id}`}>
				<a href={file.href}>
					{gallery && `${item.title} — `}{file.title} (PDF)
				</a>
			</li>
		))
	);
	if (!links.length) return null;
	return (
		<section aria-labelledby="printables-heading">
			<h2 id="printables-heading">Printables</h2>
			<ul>{links}</ul>
		</section>
	);
}

export function designRoute(item: Design, mesh: AssemblyMesh) {
	const description = metadata[item.key].description || item.description;
	function Page() {
		const gallery = Boolean(useMatch('/experiments/freecad'));
		const navigate = useNavigate();
		return (
			<main className={study.page}>
				<h1>{gallery ? 'FreeCAD designs' : item.title}</h1>
				{!gallery && <p>{description}</p>}
				<div className={style.design}>
					<label htmlFor="bookcase-design">Design</label>
					<select
						id="bookcase-design"
						value={item.href}
						onChange={event => void navigate(event.target.value)}
					>
						{designs.map(design => (
							<option key={design.key} value={design.href}>
								{design.title}
							</option>
						))}
					</select>
				</div>
				{gallery && (
					<>
						<h2>{item.title}</h2>
						<p>{description}</p>
					</>
				)}
				<Assembly design={mesh} downloadUrl={assets[`${item.key}_document`]} />
				<Printables items={gallery ? designs : [item]} gallery={gallery} />
			</main>
		);
	}
	const { title } = item;
	return {
		Page,
		handle: { metadata: { title, description, openGraph: { title, description } } },
	};
}
