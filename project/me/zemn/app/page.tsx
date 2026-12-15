import {
	imageProps as profilePhoto,
	averageColor as profilePhotoAverageColor,
	pictureSources as profilePhotoSources,
} from '#root/jpeg/2026/05/25/profile_photo.js';
import { Room } from '#root/project/me/zemn/app/room/Room.js';
import { Eeg } from '#root/project/me/zemn/app/eeg.js';
import {
	type LinksetLabel,
	LinksetLink,
	type LinksetText,
} from '#root/project/me/zemn/app/linkset_link.js';
import { ProfilePageSchema } from '#root/project/me/zemn/app/schema.js';
import style from '#root/project/me/zemn/app/style.module.css';
import * as bio from '#root/project/me/zemn/bio/index.js';
import Link from '#root/project/me/zemn/components/Link/index.js';
import { Prose } from '#root/project/me/zemn/components/Prose/prose.js';
import Timeline from '#root/project/me/zemn/components/timeline/index.js';
import {
	biography,
	homepageLinks,
} from '#root/project/me/zemn/bio/homepage.js';
import * as lang from '#root/ts/react/lang/index.js';
import { Metadata } from '#root/ts/remix/metadata.js';
import { Schema } from '#root/ts/schema.org/schema.js';

function linksetText(text: lang.Text): LinksetText {
	return {
		language: lang.get(text),
		text: lang.text(text),
	};
}

function linksetLabel(caption: bio.LinkCaption): LinksetLabel {
	if (caption instanceof lang.TextType) return linksetText(caption);

	return {
		choices: caption.choices.map(linksetText),
		defaultText: linksetText(caption.defaultText),
	};
}

export default function Main() {
	return (
		<>
			<Eeg />
			<Room />
			<header>
				<picture
					className={style.profilePhotoFrame}
					style={{ backgroundColor: profilePhotoAverageColor }}
				>
					{profilePhotoSources.map(source => (
						<source key={source.type} {...source} />
					))}
					<img
						alt={lang.text(bio.Bio.who.fullName)}
						className={style.profilePhoto}
						{...profilePhoto}
					/>
				</picture>
				<Prose>
					<>
						{biography.map((paragraph, i) => (
							<p key={i}>
								{paragraph.map(run =>
									typeof run === 'string' ? (
										run
									) : (
										<Link
											key={run.href}
											href={run.href}
											rel={run.rel}
										>
											{run.text}
										</Link>
									)
								)}
							</p>
						))}
						<p>
							A selection of my work over the years can be found
							below.
						</p>
					</>
				</Prose>
				<nav className={style.links}>
					{homepageLinks.map(([caption, url]) => (
						<LinksetLink
							href={url.toString()}
							key={url.toString()}
							label={linksetLabel(caption)}
							rel={
								url.origin === bio.Bio.officialWebsite.origin
									? undefined
									: 'me'
							}
						/>
					))}
				</nav>
			</header>
			<section>
				<Timeline />
			</section>

			<Schema>{ProfilePageSchema}</Schema>
		</>
	);
}

const title = `${lang.text(bio.Bio.who.firstName)} ${lang.text(bio.Bio.who.lastName)} | ${lang.text(bio.Bio.who.handle)}`;
const description = `Personal website and profile of ${lang.text(bio.Bio.who.fullName)}, also known as ${lang.text(bio.Bio.who.handle)}.`;
export const metadata: Metadata = {
	title,
	description,
	openGraph: {
		title,
		description,
		type: 'profile',
		emails: 'thomas@shadwell.im',
		firstName: lang.text(bio.Bio.who.firstName),
		lastName: lang.text(bio.Bio.who.lastName),
		username: lang.text(bio.Bio.who.handle),
	},
	twitter: {
		title,
		description,
	},
};

export const handle = { metadata };
