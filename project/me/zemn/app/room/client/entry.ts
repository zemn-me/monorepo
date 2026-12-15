export interface CatalogueEntry {
	id: string;
	year: string;
	month: string;
	title: string;
	description: string;
	href?: string;
	manuscript: { paragraphs: string[]; letter: boolean } | null;
}

export interface RoomProfile {
	author: string;
	biography: string[];
	links: { label: string; href: string }[];
	role: string;
	host: string;
	skills: string;
	email: string;
}
