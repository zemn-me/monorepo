import { gameSvg } from '#root/project/me/zemn/app/experiments/doom/assets.js';
import style from '#root/project/me/zemn/app/experiments/doom/style.module.css';
import { dividerHeadingClass } from '#root/project/me/zemn/components/DividerHeading/index.js';
import type { Metadata } from '#root/ts/remix/metadata.js';

export default function Page() {
	return (
		<section>
			<h1 className={dividerHeadingClass}>
				<span>DOOM in SVG</span>
			</h1>
			<div className={style.player}>
				<iframe
					className={style.game}
					src={gameSvg}
					title="Play DOOM · Freedoom: Phase 1"
					width="640"
					height="600"
				/>
				<a
					className={style.download}
					href={gameSvg}
					download="doom-geometry.svg"
				>
					Download SVG
				</a>
			</div>
		</section>
	);
}
export const metadata = {
	title: 'DOOM in SVG',
	description:
		'Play Freedoom: Phase 1 or download the entire game as one SVG.',
} satisfies Metadata;
export const handle = { metadata };
