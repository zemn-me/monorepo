/** A projected object marker and its SVG leader, shared by the experiment diagrams. */
export function DiagramCallout({
	x,
	y,
	width,
	height,
	label,
	lines,
	caption,
	extension = 1,
	background = 'var(--background-color)',
}: {
	x: number;
	y: number;
	width: number;
	height: number;
	label: string;
	lines: readonly string[];
	caption?: { x: number; y: number; endX: number; endY: number };
	extension?: number;
	background?: string;
}) {
	const side = x > width / 2 ? -1 : 1;
	const lineHeight = 12;
	const extraHeight = lineHeight * (lines.length - 1);
	const elbow = y < 31 + extraHeight ? 22 : -22;
	const textY =
		(1 - extension) * (y < height / 2 ? 16 : -20) +
		extension * (elbow < 0 ? elbow - extraHeight : elbow);
	const textX = side * (9 + 26 * extension);
	return (
		<g
			role="img"
			aria-label={label}
			transform={`translate(${x} ${y})`}
			pointerEvents="none"
		>
			<path
				opacity={extension}
				d={
					caption
						? `M0 0L${caption.endX - x} ${caption.endY - y}`
						: `M${side * 4},${Math.sign(elbow) * 4} L${side * 23},${elbow}h${side * 9}`
				}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.25"
			/>
			<circle
				r="5"
				fill={background}
				stroke="currentColor"
				strokeWidth="1.6"
			/>
			<circle r="1.7" fill="currentColor" />
			<text
				y={caption ? caption.y - y : textY}
				textAnchor={caption || side === 1 ? 'start' : 'end'}
				dominantBaseline="middle"
				fill="currentColor"
				stroke={background}
				strokeWidth="3.5"
				paintOrder="stroke"
				strokeLinejoin="round"
				fontSize="11"
			>
				{lines.map((line, i) => (
					<tspan
						key={i}
						x={caption ? caption.x - x : textX}
						dy={i ? lineHeight : 0}
						fontSize={i ? 10 : 11}
					>
						{line}
					</tspan>
				))}
			</text>
		</g>
	);
}
