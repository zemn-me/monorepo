import { basename, resolve } from 'node:path';

import { SourceMapConsumer, SourceMapGenerator } from 'source-map';
import {
	type CallExpression,
	type Identifier,
	isArrayLiteralExpression,
	isArrowFunction,
	isAsExpression,
	isBinaryExpression,
	isCallExpression,
	isConditionalExpression,
	isEmptyStatement,
	isExportDeclaration,
	isFunctionDeclaration,
	isIdentifier,
	isIfStatement,
	isImportDeclaration,
	isImportSpecifier,
	isInterfaceDeclaration,
	isNumericLiteral,
	isObjectLiteralExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isReturnStatement,
	isSpreadElement,
	isStringLiteral,
	isTypeAliasDeclaration,
	isVariableDeclaration,
	isVariableStatement,
	type Node,
	NodeFlags,
	type SourceFile,
	SyntaxKind,
} from 'typescript/ast';
import { createFileSystemLayer } from 'typescript/fs';
import {
	API,
	type Checker,
	type Diagnostic,
	formatDiagnostics,
	type Program,
	type Symbol as TsSymbol,
	SymbolFlags,
	type Type,
	TypeFlags,
} from 'typescript/sync';

function closureType(type: Type) {
	if (type.flags & TypeFlags.NumberLike) return 'number';
	if (type.flags & TypeFlags.StringLike) return 'string';
	if (type.flags & TypeFlags.BooleanLike) return 'boolean';
	if (type.flags & TypeFlags.Void) return 'void';
	return '?';
}

type Edit = [start: number, end: number, replacement: string];

function constBindings(statement: Node) {
	if (!isVariableStatement(statement)) return;
	if (
		statement.modifiers?.some(
			modifier => modifier.kind === SyntaxKind.DeclareKeyword
		)
	)
		return;
	const list = statement.declarationList;
	if (!(list.flags & NodeFlags.Const) || list.flags & NodeFlags.Using) return;
	return list;
}

type Adapter = { arity: number; invoke: boolean };

// A module with only declarations and arrow allocations can be evaluated
// without executing user code. Removing its last value import is safe.
function adapters(source: SourceFile, checker: Checker) {
	const found = new Map<number, Adapter>();
	const functions = new Set<string>();
	const empty = new Map<number, Adapter>();
	for (const statement of source.statements) {
		if (
			isFunctionDeclaration(statement) &&
			statement.body &&
			statement.name
		)
			functions.add(statement.name.text);
		if (
			isTypeAliasDeclaration(statement) ||
			isInterfaceDeclaration(statement) ||
			isFunctionDeclaration(statement) ||
			isEmptyStatement(statement)
		)
			continue;
		if (
			isImportDeclaration(statement) &&
			statement.importClause?.phaseModifier === SyntaxKind.TypeKeyword
		)
			continue;
		if (isExportDeclaration(statement) && !statement.moduleSpecifier)
			continue;
		const list = constBindings(statement);
		if (!list) return empty;
		for (const declaration of list.declarations) {
			const arrow = declaration.initializer;
			if (
				arrow &&
				isIdentifier(arrow) &&
				functions.has(arrow.text) &&
				isIdentifier(declaration.name)
			)
				continue;
			if (
				!arrow ||
				!isArrowFunction(arrow) ||
				!isIdentifier(declaration.name)
			)
				return empty;
			if (arrow.modifiers?.length || !arrow.parameters.length) continue;
			const names = arrow.parameters.flatMap(p =>
				isIdentifier(p.name) && !p.initializer && !p.dotDotDotToken
					? [p.name.text]
					: []
			);
			if (names.length !== arrow.parameters.length) continue;
			const body = arrow.body;
			const identity =
				names.length === 1 &&
				isIdentifier(body) &&
				body.text === names[0];
			const invoke =
				isCallExpression(body) &&
				!body.questionDotToken &&
				isIdentifier(body.expression) &&
				body.expression.text === names[0] &&
				body.arguments.length === names.length - 1 &&
				body.arguments.every(
					(a, i) => isIdentifier(a) && a.text === names[i + 1]
				);
			if (!identity && !invoke) {
				if (
					!isCallExpression(body) ||
					!isIdentifier(body.expression) ||
					body.questionDotToken ||
					body.arguments.length !== names.length ||
					!body.arguments.every(
						(a, i) => isIdentifier(a) && a.text === names[i]
					)
				)
					continue;
				const target = checker.getSymbolAtLocation(body.expression);
				const adapter = target && found.get(target.id);
				const alias = checker.getSymbolAtLocation(declaration.name);
				if (adapter && alias && adapter.arity === names.length)
					found.set(alias.id, adapter);
				continue;
			}
			const binding = checker.getSymbolAtLocation(declaration.name);
			if (binding) found.set(binding.id, { arity: names.length, invoke });
		}
	}
	return found;
}

function inlineAdapters(
	source: SourceFile,
	checker: Checker,
	known: Map<number, Adapter>,
	edits: Edit[]
) {
	if (!known.size) return;
	const calls: CallExpression[] = [];
	function collect(node: Node): void {
		if (
			isCallExpression(node) &&
			isIdentifier(node.expression) &&
			!node.questionDotToken
		)
			calls.push(node);
		node.forEachChild(collect);
	}
	source.forEachChild(collect);
	const symbols = checker.getSymbolAtLocation(
		calls.map(call => call.expression)
	);
	for (const [i, call] of calls.entries()) {
		const symbol = symbols[i];
		if (!symbol) continue;
		let binding = symbol;
		if (symbol.flags & SymbolFlags.Alias) {
			// A re-exporting module may have its own side effects. Only erase
			// a direct import from the module containing the actual binding.
			const target = checker.getAliasedSymbol(symbol);
			if (!known.has(target.id)) continue;
			const spec = symbol.declarations?.[0]?.resolve();
			if (!spec || !isImportSpecifier(spec)) continue;
			const owner = spec.parent.parent.parent;
			if (!isImportDeclaration(owner) || owner.attributes) continue;
			const module = checker.getSymbolAtLocation(owner.moduleSpecifier);
			if (module?.id !== target.getParent()?.id) continue;
			binding = target;
		}
		const adapter = known.get(binding.id);
		if (
			!adapter ||
			call.arguments.length !== adapter.arity ||
			call.arguments.some(isSpreadElement)
		)
			continue;
		const [first, second] = call.arguments;
		if (!first) continue;
		if (!adapter.invoke) {
			if (!valueRead(call)) continue;
			if (!isIdentifier(first) && literal(first) === undefined) continue;
			if (isIdentifier(first) && first.text === 'eval') continue;
			// Preserve parentheses and permit a separate edit on the argument.
			edits.push([call.getStart(source), first.getStart(source), '(']);
			edits.push([first.end, call.end, ')']);
			continue;
		}
		// Only a bare identifier can become the callee without binding this.
		if (!isIdentifier(first) || first.text === 'eval') continue;
		const end = second?.getStart(source) ?? call.end - 1;
		edits.push([call.getStart(source), end, first.text + '(']);
	}
}

function forwardingCalls(
	source: SourceFile,
	checker: Checker,
	edits: Edit[],
	known: Map<number, Adapter>
) {
	// Adjacent const arrows initialize together: no user code can call through
	// the forwarding binding between the two initializations.
	const aliases = new Map<number, { target: TsSymbol; arity: number }>();
	let previous: TsSymbol | undefined;
	for (const statement of source.statements) {
		const target = previous;
		previous = undefined;
		const list = constBindings(statement);
		if (!list) continue;
		const [declaration] = list.declarations;
		if (
			list.declarations.length !== 1 ||
			!declaration ||
			!isIdentifier(declaration.name)
		)
			continue;
		const arrow = declaration.initializer;
		if (!arrow || !isArrowFunction(arrow)) continue;
		previous = checker.getSymbolAtLocation(declaration.name);
		if (
			!previous ||
			known.has(previous.id) ||
			!target ||
			arrow.modifiers?.length
		)
			continue;
		const call = arrow.body;
		if (!isCallExpression(call) || !isIdentifier(call.expression)) continue;
		if (checker.getSymbolAtLocation(call.expression)?.id !== target.id)
			continue;
		if (call.arguments.length !== arrow.parameters.length) continue;
		const forwards = arrow.parameters.every((parameter, index) => {
			const argument = call.arguments[index];
			return (
				!parameter.initializer &&
				!parameter.dotDotDotToken &&
				isIdentifier(parameter.name) &&
				argument &&
				isIdentifier(argument) &&
				argument.text === parameter.name.text
			);
		});
		if (forwards)
			aliases.set(previous.id, { target, arity: call.arguments.length });
	}
	if (!aliases.size) return;
	function visit(node: Node): void {
		node.forEachChild(visit);
		if (!isCallExpression(node) || !isIdentifier(node.expression)) return;
		const callee = node.expression;
		const binding = checker.getSymbolAtLocation(callee);
		const alias = binding && aliases.get(binding.id);
		if (
			!alias ||
			node.arguments.length !== alias.arity ||
			node.arguments.some(isSpreadElement)
		)
			return;
		const { target } = alias;
		if (
			checker.resolveName(target.name, SymbolFlags.Value, callee)?.id !==
			target.id
		)
			return;
		edits.push([callee.getStart(source), callee.end, target.name]);
	}
	source.forEachChild(visit);
}

// Restrict substitution to value positions. In particular, the same syntax
// can denote a write inside a destructuring pattern or an update expression.
function valueRead(node: Node) {
	const p = node.parent;
	if (isArrayLiteralExpression(p)) {
		const array = isAsExpression(p.parent) ? p.parent : p;
		return (
			isVariableDeclaration(array.parent) &&
			array.parent.initializer === array
		);
	}
	if (isBinaryExpression(p)) {
		return (
			p.right === node ||
			p.operatorToken.kind < SyntaxKind.FirstAssignment ||
			p.operatorToken.kind > SyntaxKind.LastAssignment
		);
	}
	return (
		isReturnStatement(p) ||
		isConditionalExpression(p) ||
		(isVariableDeclaration(p) && p.initializer === node) ||
		(isArrowFunction(p) && p.body === node) ||
		(isCallExpression(p) && p.expression !== node) ||
		(isIfStatement(p) && p.expression === node)
	);
}

function literal(node: Node) {
	if (isNumericLiteral(node) && Number.isFinite(Number(node.text)))
		return String(Number(node.text));
	if (node.kind === SyntaxKind.TrueKeyword) return 'true';
	if (node.kind === SyntaxKind.FalseKeyword) return 'false';
	if (isStringLiteral(node)) return JSON.stringify(node.text);
	return undefined;
}

function localValues(source: SourceFile, checker: Checker, edits: Edit[]) {
	type Candidate = {
		name: Identifier;
		end: number;
		value?: string;
		fields: Map<string, string>;
		reads: Edit[];
	};
	const candidates = new Map<string, Candidate>();
	for (const statement of source.statements) {
		const list = constBindings(statement);
		if (!list || !isVariableStatement(statement)) continue;
		for (const decl of list.declarations) {
			const { name, initializer } = decl;
			if (!initializer || !isIdentifier(name)) continue;
			const init = isAsExpression(initializer)
				? initializer.expression
				: initializer;
			const item: Candidate = {
				name,
				end: decl.end,
				fields: new Map(),
				reads: [],
			};
			if (isObjectLiteralExpression(init)) {
				if (statement.modifiers?.length) continue;
				for (const prop of init.properties) {
					if (
						!isPropertyAssignment(prop) ||
						!isIdentifier(prop.name) ||
						prop.name.text === '__proto__'
					)
						break;
					const value = literal(prop.initializer);
					if (value === undefined) break;
					item.fields.set(prop.name.text, value);
				}
				if (
					!item.fields.size ||
					item.fields.size !== init.properties.length
				)
					continue;
			} else {
				const value = literal(init);
				if (
					value === undefined ||
					value.length >= name.text.length ||
					!checker.getTypeAtLocation(name).isLiteralType()
				)
					continue;
				item.value = value;
			}
			candidates.set(name.text, item);
		}
	}
	if (!candidates.size) return;
	// Reject any record whose identity could escape. A shorthand property,
	// export, computed access or mutation invalidates every tentative read.
	function visit(node: Node, hoisted: boolean): void {
		if (isIdentifier(node)) {
			if (node.text === 'eval') {
				candidates.clear();
				return;
			}
			const item = candidates.get(node.text);
			if (!item || node === item.name) return;
			const p = node.parent;
			const record = item.value === undefined;
			const read =
				record && isPropertyAccessExpression(p) && p.expression === node
					? p
					: node;
			const value =
				item.value ??
				(isPropertyAccessExpression(read)
					? item.fields.get(read.name.text)
					: undefined);
			if (
				value === undefined ||
				hoisted ||
				node.pos < item.end ||
				!valueRead(read) ||
				checker.getSymbolAtLocation(node)?.id !==
					checker.getSymbolAtLocation(item.name)?.id
			) {
				if (record) candidates.delete(node.text);
				return;
			}
			item.reads.push([read.getStart(source), read.end, value]);
			return;
		}
		node.forEachChild(child =>
			visit(child, hoisted || isFunctionDeclaration(node))
		);
	}
	visit(source, false);
	for (const item of candidates.values()) {
		for (const edit of item.reads) {
			if (!edits.some(([start, end]) => edit[0] < end && edit[1] > start))
				edits.push(edit);
		}
	}
}

function annotate(
	source: SourceFile,
	checker: Checker,
	known: Map<number, Adapter>
) {
	const edits: Edit[] = [];
	forwardingCalls(source, checker, edits, known);
	inlineAdapters(source, checker, known, edits);
	localValues(source, checker, edits);
	for (const statement of source.statements) {
		if (isFunctionDeclaration(statement) && statement.body) {
			const signature = checker.getSignatureFromDeclaration(statement);
			const tags = [];
			for (const parameter of statement.parameters) {
				if (
					!isIdentifier(parameter.name) ||
					parameter.name.text === 'this'
				)
					continue;
				const type = closureType(
					checker.getTypeAtLocation(parameter.name)
				);
				tags.push(` * @param {${type}} ${parameter.name.text}`);
			}
			tags.push(
				` * @return {${closureType(checker.getReturnTypeOfSignature(signature))}}`
			);
			const start = statement.getStart(source);
			edits.push([start, start, `/**\n${tags.join('\n')}\n */\n`]);
		}
	}
	let text = source.text;
	for (const [start, end, replacement] of edits.sort(([a], [b]) => b - a)) {
		text = text.slice(0, start) + replacement + text.slice(end);
	}
	return { text, edits: edits.reverse() };
}

function check(diagnostics: readonly Diagnostic[], host: Program | API) {
	if (diagnostics.length)
		throw new Error(formatDiagnostics(diagnostics, host));
}

// Undo the source edits in reverse application order so devtools displays
// the original TypeScript, including its unmodified line and column numbers.
async function inlineMap(
	js: string,
	map: string,
	source: SourceFile,
	transformed: SourceFile,
	edits: Edit[]
) {
	const generator = new SourceMapGenerator();
	const filename = basename(source.fileName);
	generator.setSourceContent(filename, source.text);
	await SourceMapConsumer.with(map, null, consumer => {
		consumer.eachMapping(mapping => {
			const generated = {
				line: mapping.generatedLine,
				column: mapping.generatedColumn,
			};
			if (mapping.originalLine === null) return;
			let offset = transformed.getPositionOfLineAndCharacter(
				mapping.originalLine - 1,
				mapping.originalColumn
			);
			for (const [start, end, replacement] of edits) {
				if (offset < start) break;
				offset = Math.max(
					start,
					offset - replacement.length + end - start
				);
			}
			const { line, character } =
				source.getLineAndCharacterOfPosition(offset);
			generator.addMapping({
				generated,
				source: filename,
				original: { line: line + 1, column: character },
			});
		});
	});
	const data = Buffer.from(generator.toString()).toString('base64');
	return (
		js.slice(0, js.lastIndexOf('//# sourceMappingURL=')) +
		'//# sourceMappingURL=data:application/json;base64,' +
		data
	);
}

export async function compile(files: string[], config: string) {
	const api = new API();
	try {
		const parsed = api.parseJsonConfigFileContent(
			{
				extends: resolve(config),
				files,
				include: [],
				compilerOptions: {
					target: 'es2022',
					declaration: false,
					declarationMap: false,
					sourceMap: true,
					noEmit: false,
				},
			},
			{ configDirectory: process.cwd() }
		);
		check(parsed.errors, api);
		const createPrograms = [
			{ rootFiles: parsed.fileNames, compilerOptions: parsed.options },
		] as const;
		const snapshot = api.createSnapshot({ createPrograms });
		const [project] = snapshot.getProjects();
		if (!project) throw new Error('Missing TypeScript project');
		const { program, checker } = project;
		check(program.getProgramDiagnostics(), program);
		check(program.getGlobalDiagnostics(), program);
		check(program.getSyntacticDiagnostics(), program);
		check(program.getSemanticDiagnostics(), program);
		const layer = new Map<string, string>();
		const changes = new Map<string, Edit[]>();
		const known = new Map<number, Adapter>();
		const sources: SourceFile[] = [];
		for (const file of program.getSourceFileNames()) {
			if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) continue;
			const source = program.getSourceFile(file);
			if (!source || source.isDeclarationFile) continue;
			sources.push(source);
			for (const [id, adapter] of adapters(source, checker))
				known.set(id, adapter);
		}
		for (const source of sources) {
			const file = source.fileName;
			const { text, edits } = annotate(source, checker, known);
			if (!edits.length) continue;
			layer.set(file, text);
			changes.set(file, edits);
		}
		const transformed = api.createSnapshot({
			createPrograms,
			fileSystem: createFileSystemLayer([...layer]),
		});
		const [output] = transformed.operation.createdPrograms;
		check(output.getSyntacticDiagnostics(), output);
		const emitted = output.emitToString();
		check(emitted.diagnostics, output);
		if (emitted.emitSkipped) throw new Error('TypeScript skipped emit');
		const filesByName = new Map<string, { text: string }>(
			emitted.outputFiles
		);
		const result = new Map<string, string>();
		for (const [path, file] of emitted.outputFiles) {
			if (!path.endsWith('.js') || !file.sourceFileName) continue;
			const original = program.getSourceFile(file.sourceFileName);
			const updated = output.getSourceFile(file.sourceFileName);
			const map = filesByName.get(path + '.map');
			if (!original || !updated || !map)
				throw new Error(`Missing source map inputs for ${path}`);
			result.set(
				file.sourceFileName,
				await inlineMap(
					file.text,
					map.text,
					original,
					updated,
					changes.get(file.sourceFileName) ?? []
				)
			);
		}
		return result;
	} finally {
		api.close();
	}
}
