import { Bio } from './bio.js';
import { resolveText } from '#root/ts/react/lang/index.js';

type Passage = string | { text: string; href: string; rel?: string };
export const biography: Passage[][] = [
	[
		'I am an internationally recognised expert on computer security, with specialisms in web security, security program (SSDLC) construction, and automated security analysis.',
	],
	[
		'I am a Member of Technical Staff at ',
		{ text: 'OpenAI', href: 'https://openai.com' },
		', where I work on computer security.',
	],
	[
		'I am interested in consulting on legal cases. For business, email me at ',
		{
			text: Bio.email[0]!,
			href: `mailto:?to=${Bio.email[0]} (${encodeURIComponent(Bio.who.fullName.text)})`,
			rel: 'me',
		},
		'.',
	],
];
const homepageLinkNames = ['CV', 'linkedin', 'github', 'bluesky', 'twitter'];
export const homepageLinks = Bio.links.filter(([caption]) =>
	homepageLinkNames.includes(resolveText(caption).text)
);
