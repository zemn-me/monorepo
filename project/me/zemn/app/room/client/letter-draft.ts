export interface LetterDraft { subject: string; body: string | undefined }

export class VisitorLetterDraft extends EventTarget implements LetterDraft {
	subject = '';
	body: string | undefined;
	private visitor: string | undefined;

	setVisitor(visitor: string | undefined) {
		if (this.visitor === visitor) return;
		this.visitor = visitor;
		this.subject = '';
		this.body = undefined;
		this.dispatchEvent(new Event('change'));
	}
}
