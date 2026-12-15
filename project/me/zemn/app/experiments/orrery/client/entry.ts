export interface CatalogueEntry {
	id: string;
	year: string;
	month: string;
	title: string;
	description: string;
	href?: string;
	manuscript: { paragraphs: string[]; letter: boolean } | null;
}
