export interface LetterDraft { subject: string; body: string }

export class VisitorLetterDraft extends EventTarget implements LetterDraft {
	subject = '';
	body = '';
	private visitor: string | undefined;

	setVisitor(visitor: string | undefined) {
		if (this.visitor === visitor) return;
		this.visitor = visitor;
		this.subject = this.body = '';
		this.dispatchEvent(new Event('change'));
	}
}
