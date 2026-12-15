import { Bio } from './bio.js';
import { resolveText } from '#root/ts/react/lang/index.js';

type Passage = string | { text: string; href: string; rel?: string };
const employer = { text: 'OpenAI', href: 'https://openai.com' };
const contact = {
	text: Bio.email[0]!,
	href: `mailto:?to=${Bio.email[0]} (${encodeURIComponent(Bio.who.fullName.text)})`,
	rel: 'me',
};
export const biographyChinese: Passage[][] = [
	[
		'我是国际公认的计算机安全专家，专长包括网络安全、安全软件开发生命周期（SSDLC）建设和自动化安全分析。',
	],
	['我在', employer, '担任技术团队成员，从事计算机安全工作。'],
	['我有意为法律案件提供咨询。商务联系请发邮件至 ', contact, '。'],
];
export const biography: Passage[][] = [
	[
		'I am an internationally recognised expert on computer security, with specialisms in web security, security program (SSDLC) construction, and automated security analysis.',
	],
	[
		'I am a Member of Technical Staff at ',
		employer,
		', where I work on computer security.',
	],
	[
		'I am interested in consulting on legal cases. For business, email me at ',
		contact,
		'.',
	],
];
const homepageLinkNames = ['CV', 'linkedin', 'github', 'bluesky', 'twitter'];
export const homepageLinks = Bio.links.filter(([caption]) =>
	homepageLinkNames.includes(resolveText(caption).text)
);
