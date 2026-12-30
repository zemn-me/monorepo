import { basename, resolve } from 'node:path';

import { SourceMapConsumer, SourceMapGenerator } from 'source-map';
import {
	isArrayLiteralExpression,
	isArrowFunction,
	isAsExpression,
	isCallExpression,
	isFunctionDeclaration,
	isIdentifier,
	isNumericLiteral,
	isSpreadElement,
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
	type Symbol,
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

function forwardingCalls(source: SourceFile, checker: Checker, edits: Edit[]) {
	// Adjacent const arrows initialize together: no user code can call through
	// the forwarding binding between the two initializations.
	const aliases = new Map<number, { target: Symbol; arity: number }>();
	let previous: Symbol | undefined;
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
		if (!previous || !target || arrow.modifiers?.length) continue;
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

function annotate(source: SourceFile, checker: Checker) {
	const constants = new Map<number, string>();
	const edits: Edit[] = [];
	forwardingCalls(source, checker, edits);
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
		// Only fold eager reads of earlier literal bindings in the same module.
		// Literal types alone cannot prove runtime values or initialization order.
		const list = constBindings(statement);
		if (!list) continue;
		for (const declaration of list.declarations) {
			const { name, initializer } = declaration;
			if (!initializer || !isIdentifier(name)) continue;
			if (isNumericLiteral(initializer)) {
				const type = checker.getTypeAtLocation(name);
				const symbol = checker.getSymbolAtLocation(name);
				if (
					symbol &&
					type.isNumberLiteralType() &&
					Number.isFinite(type.value) &&
					type.value === Number(initializer.text)
				) {
					constants.set(symbol.id, String(type.value));
				}
			}
			if (!constants.size) continue;
			const array = isAsExpression(initializer)
				? initializer.expression
				: initializer;
			if (!isArrayLiteralExpression(array)) continue;
			for (const element of array.elements) {
				if (!isIdentifier(element)) continue;
				const symbol = checker.getSymbolAtLocation(element);
				const value = symbol && constants.get(symbol.id);
				if (value && value.length < element.text.length) {
					edits.push([element.getStart(source), element.end, value]);
				}
			}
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
		for (const file of program.getSourceFileNames()) {
			if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) continue;
			const source = program.getSourceFile(file);
			if (!source || source.isDeclarationFile) continue;
			const { text, edits } = annotate(source, checker);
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
