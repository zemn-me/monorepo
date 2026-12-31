import { resolve } from 'node:path';
import {
	type CallExpression,
	type Identifier,
	isArrowFunction,
	isAsExpression,
	isBinaryExpression,
	isCallExpression,
	isConditionalExpression,
	isExportDeclaration,
	isExportSpecifier,
	isExternalModule,
	isFunctionDeclaration,
	isFunctionLikeDeclaration,
	isIdentifier,
	isImportDeclaration,
	isImportSpecifier,
	isNamedImports,
	isNonNullExpression,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isParenthesizedExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isReturnStatement,
	isSatisfiesExpression,
	isShorthandPropertyAssignment,
	isSpreadElement,
	isStringLiteral,
	isVariableDeclaration,
	isVariableStatement,
	type Node,
	NodeFlags,
	type ObjectLiteralExpression,
	type SourceFile,
	SyntaxKind,
} from 'typescript/ast';
import { createFileSystemLayer } from 'typescript/fs';
import { API, type Checker, SymbolFlags } from 'typescript/sync';

// Each binding, formal parameter, return slot and allocation starts out
// separate. A flow edge requires the same property layout on both ends.
class Group {
	private parent?: Group;
	private size = 1;
	open = false;
	objects: ObjectLiteralExpression[] = [];
	reads: Identifier[] = [];
	get root(): Group {
		if (this.parent) this.parent = this.parent.root;
		return this.parent ?? this;
	}
	join(other: Group) {
		let a = this.root,
			b = other.root;
		if (a === b) return;
		if (a.size < b.size) [a, b] = [b, a];
		b.parent = a;
		a.size += b.size;
		a.open ||= b.open;
		for (const obj of b.objects) a.objects.push(obj);
		b.objects = [];
		for (const read of b.reads) a.reads.push(read);
		b.reads = [];
	}
}

// Renaming an inferred function/class name, a getter, or __proto__ can
// change observable behavior even when nobody inspects the record itself.
function plainObject(node: ObjectLiteralExpression, shorthand: boolean) {
	const keys = new Set<string>();
	for (const prop of node.properties) {
		if (
			!(
				isPropertyAssignment(prop) ||
				(shorthand && isShorthandPropertyAssignment(prop))
			) ||
			!isIdentifier(prop.name) ||
			prop.name.text === '__proto__' ||
			keys.has(prop.name.text)
		)
			return false;
		keys.add(prop.name.text);
		if (isShorthandPropertyAssignment(prop)) continue;
		const value = unwrap(prop.initializer);
		if (
			isArrowFunction(value) ||
			value.kind === SyntaxKind.FunctionExpression ||
			value.kind === SyntaxKind.ClassExpression
		)
			return false;
	}
	return keys.size > 0;
}

function unwrap(node: Node): Node {
	while (
		isAsExpression(node) ||
		isNonNullExpression(node) ||
		isParenthesizedExpression(node) ||
		isSatisfiesExpression(node)
	)
		node = node.expression;
	return node;
}

// Only consume a field as a value. Method calls and tagged templates
// would expose the receiver as 'this'.
function fieldRead(use: Node) {
	const access = use.parent;
	if (
		!isPropertyAccessExpression(access) ||
		access.expression !== use ||
		!isIdentifier(access.name)
	)
		return;
	const p = access.parent;
	if (
		isReturnStatement(p) ||
		isVariableDeclaration(p) ||
		isPropertyAccessExpression(p) ||
		p.kind === SyntaxKind.TemplateSpan ||
		p.kind === SyntaxKind.ConditionalExpression ||
		(isBinaryExpression(p) &&
			(p.right === access ||
				p.operatorToken.kind < SyntaxKind.FirstAssignment ||
				p.operatorToken.kind > SyntaxKind.LastAssignment)) ||
		p.kind === SyntaxKind.PropertyAssignment ||
		p.kind === SyntaxKind.ArrayLiteralExpression ||
		isArrowFunction(p) ||
		(isCallExpression(p) && p.expression !== access)
	)
		return access.name;
}

function layout(g: Group, names: Map<Identifier, string>) {
	const fields = new Map<string, Identifier[]>();
	for (const obj of g.objects)
		for (const prop of obj.properties) {
			if (
				!(
					isPropertyAssignment(prop) ||
					isShorthandPropertyAssignment(prop)
				) ||
				!isIdentifier(prop.name)
			)
				continue;
			const list = fields.get(prop.name.text) ?? [];
			list.push(prop.name);
			fields.set(prop.name.text, list);
		}
	const mapping = new Map<string, string>();
	// Include reads of absent optional fields so they still yield undefined.
	const occupied = new Set([
		...fields.keys(),
		...g.reads.map(read => read.text),
	]);
	const available = Array.from('abcdefghijklmnopqrstuvwxyz').filter(
		key => !occupied.has(key)
	);
	for (const read of g.reads) {
		const key = read.text;
		if (key.length < 3 || mapping.has(key)) continue;
		const writes = fields.get(key);
		if (writes?.length !== g.objects.length) continue;
		const short = available.shift();
		if (!short) break;
		mapping.set(key, short);
		for (const id of writes) names.set(id, short);
	}
	for (const read of g.reads) {
		const short = mapping.get(read.text);
		if (short) names.set(read, short);
	}
	return mapping;
}

type Signature = { params: Group[]; result: Group };

// React Router calls these by convention, even without a source import.
const routeExports = new Set([
	'default',
	'loader',
	'action',
	'clientLoader',
	'clientAction',
	'meta',
	'links',
	'headers',
	'handle',
	'shouldRevalidate',
	'middleware',
	'clientMiddleware',
	'HydrateFallback',
	'ErrorBoundary',
	'Layout',
]);

export function recordNames(
	sources: SourceFile[],
	checker: Checker,
	entries?: Set<string>,
	mode: 'npm' | 'remix' | 'linked' = 'npm'
) {
	const remix = mode === 'remix';
	const closed = mode !== 'npm';
	// Only internalize exports reached by a static import. Namespace access,
	// lazy routes and re-exports can introduce consumers outside the call graph.
	const imported = new Set<Node>();
	const opaque = new Set<SourceFile>();
	function boundary(specifier: Node | undefined) {
		if (!remix || !specifier || !isStringLiteral(specifier)) return;
		for (const declaration of checker.getSymbolAtLocation(specifier)
			?.declarations ?? []) {
			const source = declaration.resolve()?.getSourceFile();
			if (source) opaque.add(source);
		}
	}
	function pattern(node: Node) {
		return (
			remix &&
			isObjectBindingPattern(node) &&
			node.elements.every(
				e =>
					!e.dotDotDotToken &&
					!!e.name &&
					isIdentifier(e.name) &&
					(!e.propertyName || isIdentifier(e.propertyName))
			)
		);
	}
	function bind(node: Node, name: Node) {
		const g = slot(node);
		if (isObjectBindingPattern(name))
			for (const e of name.elements)
				g.reads.push((e.propertyName ?? e.name) as Identifier);
		return g;
	}
	const slots = new Map<Node, Group>();
	const functions = new Map<Node, Signature>();
	const ids: Identifier[] = [];
	const calls: CallExpression[] = [];
	const inputs: [Group, Node | undefined][] = [];
	const bindings = new Set<string>();
	const exposed = new Set<Node>();
	const unsafe = new Set<SourceFile>();
	let indirect = false;

	function slot(node: Node) {
		const g = new Group();
		slots.set(node, g);
		return g;
	}
	function visit(node: Node, source: SourceFile, owner?: Node): void {
		if (isIdentifier(node)) {
			if (node.text === 'eval') unsafe.add(source);
			if (node.text === 'arguments') {
				let scope: Node = node.parent;
				while (
					scope.parent &&
					(!isFunctionLikeDeclaration(scope) ||
						isArrowFunction(scope))
				)
					scope = scope.parent;
				exposed.add(scope);
			}
			ids.push(node);
		}
		if (isImportDeclaration(node)) {
			const imports = node.importClause?.namedBindings;
			if (imports && !isNamedImports(imports)) {
				indirect = true;
				boundary(node.moduleSpecifier);
			}
			if (imports && isNamedImports(imports))
				for (const spec of imports.elements)
					bindings.add(spec.name.text);
			if (node.importClause?.name)
				bindings.add(node.importClause.name.text);
		}
		if (
			(isExportDeclaration(node) && node.moduleSpecifier) ||
			node.kind === SyntaxKind.ImportEqualsDeclaration
		)
			indirect = true;
		if (isExportDeclaration(node)) boundary(node.moduleSpecifier);
		if (isCallExpression(node)) {
			if (
				node.expression.kind === SyntaxKind.ImportKeyword ||
				(isIdentifier(node.expression) &&
					node.expression.text === 'require')
			) {
				boundary(node.arguments[0]);
				indirect = true;
			}
			if (isIdentifier(node.expression)) calls.push(node);
		}
		if (isObjectLiteralExpression(node) && plainObject(node, remix))
			slot(node).objects.push(node);
		if (
			isVariableDeclaration(node) &&
			(isIdentifier(node.name) || pattern(node.name)) &&
			node.initializer &&
			isVariableStatement(node.parent.parent) &&
			(!node.parent.parent.modifiers?.length ||
				(remix && !!(node.parent.flags & NodeFlags.Const))) &&
			!(node.parent.flags & NodeFlags.Using)
		) {
			if (isIdentifier(node.name)) bindings.add(node.name.text);
			inputs.push([bind(node, node.name), node.initializer]);
		}
		if (isFunctionLikeDeclaration(node)) {
			owner = node;
			const binding =
				isFunctionDeclaration(node) && node.name
					? node
					: isArrowFunction(node) &&
							isVariableDeclaration(node.parent) &&
							slots.has(node.parent)
						? node.parent
						: undefined;
			if (
				binding &&
				binding.name &&
				isIdentifier(binding.name) &&
				node.body &&
				!node.asteriskToken &&
				!node.modifiers?.some(
					m => m.kind === SyntaxKind.AsyncKeyword
				) &&
				node.parameters.every(
					p =>
						((isIdentifier(p.name) && p.name.text !== 'this') ||
							pattern(p.name)) &&
						!p.dotDotDotToken &&
						!p.initializer &&
						!p.modifiers?.length
				)
			) {
				bindings.add(binding.name.text);
				const result = slot(node);
				const params = node.parameters.map(p => {
					if (isIdentifier(p.name)) bindings.add(p.name.text);
					return bind(p, p.name);
				});
				functions.set(binding, { params, result });
				if (
					isArrowFunction(node) &&
					node.body.kind !== SyntaxKind.Block
				)
					inputs.push([result, node.body]);
			}
		}
		if (owner && isReturnStatement(node)) {
			const result = slots.get(owner);
			if (result) inputs.push([result, node.expression]);
		}
		node.forEachChild(child => visit(child, source, owner));
	}
	for (const source of sources) {
		if (!isExternalModule(source)) {
			indirect = true;
			continue;
		}
		visit(source, source);
	}

	const references = ids.filter(
		id =>
			bindings.has(id.text) &&
			!(isPropertyAccessExpression(id.parent) && id.parent.name === id)
	);
	const targets = new Map<Identifier, Node>();
	// Batch TS7 lookups. Shadowed names never join solely by spelling.
	for (let start = 0; start < references.length; start += 4096) {
		const batch = references.slice(start, start + 4096);
		const symbols = checker.getSymbolAtLocation(batch);
		for (const [i, id] of batch.entries()) {
			let symbol = symbols[i];
			const p = id.parent;
			if (isShorthandPropertyAssignment(p) && p.name === id)
				symbol = checker.getShorthandAssignmentValueSymbol(p);
			if (isExportSpecifier(p))
				symbol = checker.getExportSpecifierLocalTargetSymbol(p);
			if (!symbol) continue;
			if (symbol.flags & SymbolFlags.Alias)
				symbol = checker.getAliasedSymbol(symbol);
			const declarations = symbol.declarations;
			if (!declarations) continue;
			for (const handle of declarations) {
				const decl = handle.resolve();
				if (!decl || !slots.has(decl)) continue;
				if (declarations.length !== 1 || unsafe.has(id.getSourceFile()))
					exposed.add(decl);
				if ('name' in decl && decl.name === id) continue;
				if (
					isImportSpecifier(p) ||
					(remix && p.kind === SyntaxKind.ImportClause)
				) {
					if (remix) imported.add(decl);
					continue;
				}
				targets.set(id, decl);
				if (
					functions.has(decl) &&
					!(isCallExpression(p) && p.expression === id)
				)
					exposed.add(decl);
			}
		}
	}
	// The package graph supplies npm entry points. For Remix the whole
	// project is an input, but only framework hooks and opaque imports
	// need a stable ABI in addition to unreferenced exports. After linking,
	// protect every remaining chunk export from a second independent rename.
	for (const source of sources) {
		if (
			!isExternalModule(source) ||
			(mode === 'npm' && entries && !entries.has(source.fileName))
		)
			continue;
		const module = checker.getSymbolAtLocation(source);
		if (!module) continue;
		for (const exported of checker.getExportsOfModule(module)) {
			const symbol =
				exported.flags & SymbolFlags.Alias
					? checker.getAliasedSymbol(exported)
					: exported;
			for (const handle of symbol.declarations ?? []) {
				const decl = handle.resolve();
				if (!decl || !slots.has(decl)) continue;
				if (
					!remix ||
					!imported.has(decl) ||
					opaque.has(source) ||
					decl.getSourceFile() !== source ||
					routeExports.has(exported.name)
				)
					exposed.add(decl);
			}
		}
	}
	const uses = new Map<Node, Group>();
	for (const [id, decl] of targets) {
		if (!functions.has(decl)) uses.set(id, slots.get(decl)!);
	}
	for (const [node, g] of slots) {
		if (isObjectLiteralExpression(node)) uses.set(node, g);
		if (unsafe.has(node.getSourceFile()) || exposed.has(node))
			g.open = true;
	}
	for (const [fn, { params, result }] of functions) {
		if (
			exposed.has(fn) ||
			unsafe.has(fn.getSourceFile()) ||
			(!remix &&
				indirect &&
				isFunctionDeclaration(fn) &&
				fn.modifiers?.length)
		) {
			for (const g of params) g.open = true;
			result.open = true;
		}
	}
	for (const call of calls) {
		const target = targets.get(call.expression as Identifier);
		const fn = target && functions.get(target);
		if (!fn) continue;
		uses.set(call, fn.result);
		if (call.arguments.some(isSpreadElement)) {
			for (const g of fn.params) g.open = true;
		} else
			for (const [i, g] of fn.params.entries())
				inputs.push([g, call.arguments[i]]);
	}
	for (const [to, value] of inputs) {
		const node = value && unwrap(value);
		if (closed && node && isConditionalExpression(node)) {
			inputs.push([to, node.whenTrue], [to, node.whenFalse]);
			continue;
		}
		const from = node && uses.get(node);
		if (!node || !from) to.root.open = true;
		else {
			to.join(from);
			uses.delete(node);
		}
	}
	// Anything except a proven flow edge or a plain field read escapes:
	// this includes JSON, reflection, arbitrary keys and unknown callees.
	for (const [use, g] of uses) {
		const read = fieldRead(use);
		if (read) g.root.reads.push(read);
		else g.root.open = true;
	}
	const names = new Map<Identifier, string>();
	const layouts = new Map<Group, Map<string, string>>();
	for (const g of slots.values()) {
		if (g === g.root && !g.open && g.objects.length && g.reads.length)
			layouts.set(g, layout(g, names));
	}
	return {
		names,
		fields: (node: Node) => {
			const g = slots.get(node);
			return g && layouts.get(g.root);
		},
	};
}

// Once Vite links a chunk we also have implementations for bundled
// dependencies. Analyze this actual JS, never a package's declaration stubs.
// Cross-chunk calls stay opaque here. Their names were fixed before linking.
export function linkedRecords(code: string) {
	const api = new API();
	try {
		const file = resolve('__linked__.js');
		const config = api.parseJsonConfigFileContent(
			{
				files: [file],
				compilerOptions: {
					allowJs: true,
					noLib: true,
					noResolve: true,
					types: [],
					target: 'esnext',
					module: 'preserve',
				},
			},
			{ configDirectory: process.cwd() }
		);
		const snapshot = api.createSnapshot({
			createPrograms: [
				{
					rootFiles: config.fileNames,
					compilerOptions: config.options,
				},
			],
			fileSystem: createFileSystemLayer([[file, code]]),
		});
		const [project] = snapshot.getProjects();
		const source = project?.program.getSourceFile(file);
		if (
			!source ||
			!project ||
			project.program.getSyntacticDiagnostics().length
		)
			return [];
		const { names } = recordNames(
			[source],
			project.checker,
			undefined,
			'linked'
		);
		return Array.from(names, ([node, name]) => ({
			start: node.getStart(source),
			end: node.end,
			name,
		}));
	} finally {
		api.close();
	}
}
