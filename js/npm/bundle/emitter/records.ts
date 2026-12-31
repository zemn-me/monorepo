import { resolve } from 'node:path';
import {
	type CallExpression,
	type Identifier,
	isArrayLiteralExpression,
	isArrowFunction,
	isAsExpression,
	isBinaryExpression,
	isBindingElement,
	isCallExpression,
	isConditionalExpression,
	isElementAccessExpression,
	isExportDeclaration,
	isExportSpecifier,
	isExternalModule,
	isForInStatement,
	isForOfStatement,
	isFunctionDeclaration,
	isFunctionExpression,
	isFunctionLikeDeclaration,
	isIdentifier,
	isImportDeclaration,
	isImportSpecifier,
	isInterfaceDeclaration,
	isLiteralTypeNode,
	isNamedImports,
	isNewExpression,
	isNonNullExpression,
	isNumericLiteral,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isParenthesizedExpression,
	isPrefixUnaryExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertySignatureDeclaration,
	isReturnStatement,
	isSatisfiesExpression,
	isShorthandPropertyAssignment,
	isSpreadAssignment,
	isSpreadElement,
	isStringLiteral,
	isVariableDeclaration,
	isVariableDeclarationList,
	isVariableStatement,
	type NewExpression,
	type Node,
	NodeFlags,
	type ObjectLiteralExpression,
	type SourceFile,
	type StringLiteral,
	SyntaxKind,
} from 'typescript/ast';
import { createFileSystemLayer } from 'typescript/fs';
import {
	API,
	type Checker,
	SignatureKind,
	SymbolFlags,
	TypeFlags,
} from 'typescript/sync';

// Each binding, formal parameter, return slot and allocation starts out
// separate. A flow edge requires the same property layout on both ends.
type Key = Identifier | StringLiteral;
class Group {
	private parent?: Group;
	private size = 1;
	open = false;
	keysObserved = false;
	objects: ObjectLiteralExpression[] = [];
	reads: Key[] = [];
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
		a.keysObserved ||= b.keysObserved;
		for (const obj of b.objects) a.objects.push(obj);
		b.objects = [];
		for (const read of b.reads) a.reads.push(read);
		b.reads = [];
	}
}

// Renaming an inferred function/class name, a getter, or __proto__ can
// change observable behavior even when nobody inspects the record itself.
function plainObject(node: ObjectLiteralExpression, remix: boolean) {
	const keys = new Set<string>();
	for (const prop of node.properties) {
		if (remix && isSpreadAssignment(prop)) continue;
		if (
			!(
				isPropertyAssignment(prop) ||
				(remix && isShorthandPropertyAssignment(prop))
			) ||
			!(
				isIdentifier(prop.name) ||
				(remix && isStringLiteral(prop.name))
			) ||
			prop.name.text === '__proto__' ||
			keys.has(prop.name.text)
		)
			return false;
		keys.add(prop.name.text);
		if (isShorthandPropertyAssignment(prop)) continue;
		const value = unwrap(prop.initializer);
		if (
			(!remix && isArrowFunction(value)) ||
			value.kind === SyntaxKind.FunctionExpression ||
			value.kind === SyntaxKind.ClassExpression
		)
			return false;
	}
	return node.properties.length > 0;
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
function receiverOf(expr: Node) {
	while (
		isNonNullExpression(expr.parent) ||
		isParenthesizedExpression(expr.parent)
	)
		expr = expr.parent;
	return expr;
}
// These uses inspect identity or truthiness without reading any keys.
function observesIdentity(expr: Node) {
	const p = expr.parent;
	return (
		(isConditionalExpression(p) && p.condition === expr) ||
		(isPrefixUnaryExpression(p) &&
			p.operator === SyntaxKind.ExclamationToken) ||
		p.kind === SyntaxKind.IfStatement ||
		p.kind === SyntaxKind.WhileStatement ||
		p.kind === SyntaxKind.TypeOfExpression ||
		p.kind === SyntaxKind.VoidExpression ||
		(isBinaryExpression(p) &&
			(p.operatorToken.kind === SyntaxKind.EqualsEqualsEqualsToken ||
				p.operatorToken.kind ===
					SyntaxKind.ExclamationEqualsEqualsToken ||
				(p.left === expr &&
					p.operatorToken.kind ===
						SyntaxKind.AmpersandAmpersandToken)))
	);
}
function fieldRead(use: Node, nested = false) {
	if (nested) use = receiverOf(use);
	const access = use.parent;
	const name =
		isPropertyAccessExpression(access) &&
		access.expression === use &&
		isIdentifier(access.name)
			? access.name
			: nested &&
					isElementAccessExpression(access) &&
					access.expression === use &&
					isStringLiteral(access.argumentExpression)
				? access.argumentExpression
				: undefined;
	if (!name) return;
	if (fieldReadPosition(access, nested)) return name;
}
function fieldReadPosition(access: Node, nested = true) {
	const receiver = nested ? receiverOf(access) : access;
	const p = receiver.parent;
	if (
		(nested &&
			(isElementAccessExpression(p) ||
				isForOfStatement(p) ||
				isSpreadAssignment(p) ||
				p.kind === SyntaxKind.JsxExpression ||
				p.kind === SyntaxKind.SpreadElement ||
				p.kind === SyntaxKind.IfStatement ||
				p.kind === SyntaxKind.SwitchStatement ||
				p.kind === SyntaxKind.TypeOfExpression ||
				p.kind === SyntaxKind.VoidExpression ||
				(isPrefixUnaryExpression(p) &&
					p.operator === SyntaxKind.ExclamationToken))) ||
		isReturnStatement(p) ||
		isVariableDeclaration(p) ||
		isPropertyAccessExpression(p) ||
		p.kind === SyntaxKind.TemplateSpan ||
		p.kind === SyntaxKind.ConditionalExpression ||
		(isBinaryExpression(p) &&
			(p.right === receiver ||
				p.operatorToken.kind < SyntaxKind.FirstAssignment ||
				p.operatorToken.kind > SyntaxKind.LastAssignment)) ||
		p.kind === SyntaxKind.PropertyAssignment ||
		p.kind === SyntaxKind.ArrayLiteralExpression ||
		isArrowFunction(p) ||
		(isCallExpression(p) && p.expression !== receiver)
	)
		return true;
}

// Compare the emitted bytes at every use, including the extra binding
// needed to expand {id} to {a:id}. Type-only references have no cost.
export function shorterName(
	key: string,
	occupied: ReadonlySet<string>,
	sites: Iterable<Node>
) {
	const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_';
	let short = '';
	for (let index = 0; ; index++) {
		let n = index;
		short = '';
		do {
			short = alphabet.charAt(n % alphabet.length) + short;
			n = Math.floor(n / alphabet.length) - 1;
		} while (n >= 0);
		if (!occupied.has(short)) break;
	}
	const bytes = Buffer.byteLength(key);
	let saving = 0;
	for (const site of sites) {
		const p = site.parent;
		if (isPropertySignatureDeclaration(p) || isLiteralTypeNode(p)) continue;
		const shorthand =
			isShorthandPropertyAssignment(p) ||
			(isBindingElement(p) && !p.propertyName);
		// In minified output the local binding typically occupies one
		// byte. Charge for both the colon and that binding when the
		// original could use shorthand, e.g. {longName} becomes {a:b}.
		saving += bytes - short.length - (shorthand ? 2 : 0);
	}
	return saving > 0 ? short : undefined;
}

function layout(g: Group, names: Map<Key, string>, remix: boolean) {
	const fields = new Map<string, Key[]>();
	const inferredNames = new Set<string>();
	for (const obj of g.objects)
		for (const prop of obj.properties) {
			if (
				!(
					isPropertyAssignment(prop) ||
					isShorthandPropertyAssignment(prop)
				) ||
				!(
					isIdentifier(prop.name) ||
					(remix && isStringLiteral(prop.name))
				)
			)
				continue;
			// Arrow functions inherit their runtime name from the key.
			if (
				isPropertyAssignment(prop) &&
				isArrowFunction(unwrap(prop.initializer))
			)
				inferredNames.add(prop.name.text);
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
	const reads = new Map<string, Key[]>();
	for (const read of g.reads) {
		const list = reads.get(read.text) ?? [];
		list.push(read);
		reads.set(read.text, list);
	}
	for (const [key, uses] of reads) {
		const writes = fields.get(key);
		if (!writes || inferredNames.has(key)) continue;
		// All possible shapes share the same occupied set. Missing optional
		// fields remain missing. Never change an inherited lookup.
		if (
			writes.length !== g.objects.length &&
			(!remix || key in Object.prototype)
		)
			continue;
		const short = shorterName(key, occupied, [...writes, ...uses]);
		if (!short) continue;
		occupied.add(short);
		mapping.set(key, short);
		for (const id of writes) names.set(id, short);
	}
	for (const read of g.reads) {
		const short = mapping.get(read.text);
		if (short) names.set(read, short);
	}
	return mapping;
}

type Signature = { params: Group[]; result: Group; defaults: Set<number> };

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

export interface RecordLayout {
	names?: Map<string, string>;
	member(key: string): RecordLayout | undefined;
	element(): RecordLayout | undefined;
}

export function recordNames(
	sources: SourceFile[],
	checker: Checker,
	entries?: Set<string>,
	mode: 'npm' | 'remix' | 'linked' = 'npm',
	fixed?: ReadonlyMap<Node, string>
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
			for (const e of name.elements) {
				const key = (e.propertyName ?? e.name) as Identifier;
				g.reads.push(key);
				if (e.name && isIdentifier(e.name)) {
					bindings.add(e.name.text);
					const value = slot(e);
					value.join(member(g, key.text));
					if (e.initializer) inputs.push([value, e.initializer]);
				}
			}
		return g;
	}
	const slots = new Map<Node, Group>();
	const functions = new Map<Node, Signature>();
	const asynchronous = new Set<Node>();
	const ids: Identifier[] = [];
	const calls: CallExpression[] = [];
	const inputs: [Group, Node | undefined][] = [];
	// Keep collection identity separate from its element layout. In
	// particular, an escaping map result need not expose the source rows.
	const elements = new Map<Group, Group>();
	// Keep field values distinct from their containing object. A public
	// child can escape without exposing either the parent or its siblings.
	const mapValue = Symbol('Map value');
	type MemberKey = string | typeof mapValue;
	const members = new Map<Group, Map<MemberKey, Group>>();
	function member(owner: Group, key: MemberKey) {
		let fields = members.get(owner);
		if (!fields) {
			fields = new Map();
			members.set(owner, fields);
		}
		let field = fields.get(key);
		if (!field) {
			field = new Group();
			fields.set(key, field);
		}
		return field;
	}
	const indexed = new Map<Group, Group>();
	function values(container: Group) {
		let value = indexed.get(container);
		if (!value) {
			value = new Group();
			indexed.set(container, value);
		}
		return value;
	}
	const methods = new Map<CallExpression, Node>();
	const callbacks = new Set<Node>();

	function element(array: Group) {
		let g = elements.get(array);
		if (!g) {
			g = new Group();
			elements.set(array, g);
		}
		return g;
	}
	function collection(expr: Node) {
		const array = new Group();
		inputs.push([array, expr]);
		return array;
	}
	const bindings = new Set<string>();
	const exposed = new Set<Node>();
	const unsafe = new Set<SourceFile>();
	let indirect = false;

	function slot(node: Node) {
		const g = new Group();
		slots.set(node, g);
		return g;
	}
	function isArray(node: Node) {
		const type = checker.getTypeAtLocation(node);
		return checker.isArrayType(type) || checker.isTupleType(type);
	}
	function intrinsic(node: CallExpression | NewExpression, owner: RegExp) {
		const decl = checker.getResolvedSignature(node).declaration?.resolve();
		return (
			decl &&
			isInterfaceDeclaration(decl.parent) &&
			owner.test(decl.parent.name.text) &&
			/lib\..*\.d\.ts$/.test(decl.getSourceFile().fileName)
		);
	}
	function visit(node: Node, source: SourceFile, owner?: Node): void {
		if (isIdentifier(node)) {
			if (remix && node.parent.kind === SyntaxKind.TypeQuery) return;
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
		if (isObjectLiteralExpression(node) && plainObject(node, remix)) {
			const g = slot(node);
			g.objects.push(node);
			for (const prop of node.properties) {
				if (isSpreadAssignment(prop)) inputs.push([g, prop.expression]);
				else if (
					remix &&
					(isPropertyAssignment(prop) ||
						isShorthandPropertyAssignment(prop)) &&
					(isIdentifier(prop.name) || isStringLiteral(prop.name))
				) {
					inputs.push([
						member(g, prop.name.text),
						isPropertyAssignment(prop)
							? prop.initializer
							: prop.name,
					]);
				}
			}
		}
		// Constructor entries introduce additional producers. Only an empty
		// native map has a complete set of inputs through set() below.
		if (
			remix &&
			isNewExpression(node) &&
			!node.arguments?.length &&
			isIdentifier(node.expression) &&
			/^(Weak)?Map$/.test(node.expression.text) &&
			intrinsic(node, /^(Weak)?MapConstructor$/)
		) {
			member(slot(node), mapValue);
		}
		if (remix && isArrayLiteralExpression(node)) {
			const array = slot(node);
			const row = element(array);
			for (const item of node.elements) {
				if (isSpreadElement(item))
					inputs.push([array, item.expression]);
				else inputs.push([row, item]);
			}
		}
		if (
			remix &&
			isForOfStatement(node) &&
			isVariableDeclarationList(node.initializer)
		) {
			const decl = node.initializer.declarations[0];
			if (decl && (isIdentifier(decl.name) || pattern(decl.name))) {
				if (isIdentifier(decl.name)) bindings.add(decl.name.text);
				bind(decl, decl.name).join(
					element(collection(node.expression))
				);
			}
		}
		if (
			remix &&
			isElementAccessExpression(node) &&
			isArray(node.expression) &&
			(isNumericLiteral(node.argumentExpression) ||
				(checker.getTypeAtLocation(node.argumentExpression).flags &
					TypeFlags.NumberLike) !==
					0)
		) {
			slot(node).join(element(collection(node.expression)));
		}
		if (
			remix &&
			isCallExpression(node) &&
			isPropertyAccessExpression(node.expression)
		) {
			const { name, expression } = node.expression;
			const callback = node.arguments[0];
			if (
				/^(get|set|delete|has|clear|values)$/.test(name.text) &&
				intrinsic(node, /^(WeakMap|Map|ReadonlyMap)$/)
			) {
				const map = collection(expression);
				const value = member(map, mapValue);
				if (name.text === 'set') {
					inputs.push([value, node.arguments[1]]);
					if (node.parent.kind !== SyntaxKind.ExpressionStatement)
						slot(node).join(map);
				} else if (name.text === 'get') slot(node).join(value);
				else if (name.text === 'values')
					element(slot(node)).join(value);
			}
			// Native enumeration observes the dictionary, not the keys
			// of objects stored in it. A user-defined keys() may do either.
			if (
				callback &&
				node.arguments.length === 1 &&
				(name.text === 'keys' || name.text === 'values') &&
				isIdentifier(expression) &&
				expression.text === 'Object'
			) {
				if (intrinsic(node, /^ObjectConstructor$/)) {
					const dictionary = collection(callback);
					dictionary.keysObserved = true;
					if (name.text === 'values') {
						element(slot(node)).join(
							isArray(callback)
								? element(dictionary)
								: values(dictionary)
						);
					}
				}
			}
			// Model only intrinsic operations on arrays. Copying the array
			// preserves element identity. Insertion adds producers, and the
			// result of splice is another array of the original elements.
			if (
				/^(slice|push|unshift|splice|pop|shift|at|reverse)$/.test(
					name.text
				) &&
				isArray(expression)
			) {
				const array = collection(expression);
				const row = element(array);
				if (/^(push|unshift|splice)$/.test(name.text)) {
					for (const item of node.arguments.slice(
						name.text === 'splice' ? 2 : 0
					)) {
						if (isSpreadElement(item))
							inputs.push([array, item.expression]);
						else inputs.push([row, item]);
					}
				}
				if (
					!/^(push|unshift)$/.test(name.text) &&
					node.parent.kind !== SyntaxKind.ExpressionStatement
				) {
					const result = slot(node);
					if (name.text === 'reverse') result.join(array);
					else if (name.text === 'slice' || name.text === 'splice')
						element(result).join(row);
					else result.join(row);
				}
			}
			if (
				callback &&
				node.arguments.length === 1 &&
				(isArrowFunction(callback) ||
					(isFunctionExpression(callback) && !callback.name) ||
					isIdentifier(callback)) &&
				/^(map|flatMap|filter|find|findLast|findIndex|findLastIndex|some|every|forEach|sort)$/.test(
					name.text
				) &&
				isArray(expression)
			) {
				methods.set(node, callback);
				callbacks.add(callback);
			}
		}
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
			const asyncFunction = node.modifiers?.some(
				m => m.kind === SyntaxKind.AsyncKeyword
			);
			owner = node;
			const binding =
				(isFunctionDeclaration(node) && node.name) ||
				((isArrowFunction(node) || isFunctionExpression(node)) &&
					callbacks.has(node))
					? node
					: isArrowFunction(node) &&
							isVariableDeclaration(node.parent) &&
							slots.has(node.parent)
						? node.parent
						: undefined;
			if (
				binding &&
				(isArrowFunction(binding) ||
					isFunctionExpression(binding) ||
					(binding.name && isIdentifier(binding.name))) &&
				node.body &&
				!node.asteriskToken &&
				(!asyncFunction || remix) &&
				node.parameters.every(
					p =>
						((isIdentifier(p.name) && p.name.text !== 'this') ||
							pattern(p.name)) &&
						!p.dotDotDotToken &&
						(!p.initializer || remix) &&
						!p.modifiers?.length
				)
			) {
				if (
					!isArrowFunction(binding) &&
					binding.name &&
					isIdentifier(binding.name)
				)
					bindings.add(binding.name.text);
				// The arguments are ordinary values. Do not conflate the
				// returned Promise with the records resolved through it.
				if (asyncFunction) asynchronous.add(node);
				const result = slot(node);
				const params = node.parameters.map(p => {
					if (isIdentifier(p.name)) bindings.add(p.name.text);
					const group = bind(p, p.name);
					if (p.initializer) inputs.push([group, p.initializer]);
					return group;
				});
				const defaults = new Set<number>();
				node.parameters.forEach((p, i) => {
					if (p.initializer) defaults.add(i);
				});
				functions.set(binding, { params, result, defaults });
				if (
					!asyncFunction &&
					isArrowFunction(node) &&
					node.body.kind !== SyntaxKind.Block
				)
					inputs.push([result, node.body]);
			}
		}
		if (owner && !asynchronous.has(owner) && isReturnStatement(node)) {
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
					!callbacks.has(id) &&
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
		if (
			isObjectLiteralExpression(node) ||
			isArrayLiteralExpression(node) ||
			isNewExpression(node) ||
			isCallExpression(node) ||
			isElementAccessExpression(node)
		)
			uses.set(node, g);
		if (unsafe.has(node.getSourceFile()) || exposed.has(node))
			g.root.open = true;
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
			for (const g of params) g.root.open = true;
			result.root.open = true;
		}
	}
	for (const call of calls) {
		const target = targets.get(call.expression as Identifier);
		const fn = target && functions.get(target);
		if (!fn) continue;
		uses.set(call, fn.result);
		if (call.arguments.some(isSpreadElement)) {
			for (const g of fn.params) g.root.open = true;
		} else
			for (const [i, g] of fn.params.entries())
				if (call.arguments[i] || !fn.defaults.has(i))
					inputs.push([g, call.arguments[i]]);
	}
	for (const [call, callback] of methods) {
		if (!isPropertyAccessExpression(call.expression)) continue;
		const fn = functions.get(
			targets.get(callback as Identifier) ?? callback
		);
		if (!fn) continue;
		const method = call.expression.name.text;
		const array = collection(call.expression.expression);
		const row = element(array);
		for (const [i, param] of fn.params.entries()) {
			if (i === 0 || (method === 'sort' && i === 1)) param.join(row);
			else if (i === 2 && method !== 'sort') param.join(array);
			else param.root.open = true;
		}
		if (call.parent.kind === SyntaxKind.ExpressionStatement) continue;
		if (method === 'flatMap') {
			// flatMap can return either a scalar or an array per row.
			// Only propagate through callbacks known to return arrays.
			const t = checker.getTypeAtLocation(callback);
			const signatures = checker.getSignaturesOfType(
				t,
				SignatureKind.Call
			);
			const result =
				signatures.length === 1 &&
				checker.getReturnTypeOfSignature(signatures[0]!);
			if (
				result &&
				(checker.isArrayType(result) || checker.isTupleType(result))
			)
				uses.set(call, fn.result);
			else {
				uses.set(call, fn.result);
				element(fn.result).join(fn.result);
			}
		} else if (method === 'map') {
			const result = new Group();
			element(result).join(fn.result);
			uses.set(call, result);
		} else if (method === 'filter' || method === 'sort')
			uses.set(call, array);
		else if (method === 'find' || method === 'findLast')
			uses.set(call, row);
	}
	// Map.size can grow here: each step follows one strictly enclosing
	// access (box.item.value). These projections must exist before
	// assignments, call arguments and returns consume their values.
	if (remix)
		for (const [expr, container] of uses) {
			const receiver = receiverOf(expr);
			const p = receiver.parent;
			if (observesIdentity(receiver)) {
				uses.delete(expr);
				continue;
			}
			// Assignments into a local binding or array element add a
			// producer. If the result is consumed, it aliases the same value.
			if (
				isBinaryExpression(p) &&
				p.left === expr &&
				p.operatorToken.kind === SyntaxKind.EqualsToken &&
				(isIdentifier(expr) ||
					(isElementAccessExpression(expr) && slots.has(expr)))
			) {
				inputs.push([container, p.right]);
				if (p.parent.kind !== SyntaxKind.ExpressionStatement)
					uses.set(p, container);
				uses.delete(expr);
				continue;
			}
			// A dynamic lookup exposes the keys at this level. Combine all
			// possible results, not the dictionary and every descendant.
			if (
				isElementAccessExpression(p) &&
				p.expression === expr &&
				!isStringLiteral(p.argumentExpression) &&
				!slots.has(p) &&
				fieldReadPosition(p) &&
				!isArray(expr)
			) {
				container.root.keysObserved = true;
				uses.set(p, values(container));
				uses.delete(expr);
				continue;
			}
			if (isForInStatement(p) && p.expression === expr) {
				container.root.keysObserved = true;
				uses.delete(expr);
				continue;
			}
			if (
				isBinaryExpression(expr.parent) &&
				expr.parent.right === expr &&
				expr.parent.operatorToken.kind === SyntaxKind.InKeyword &&
				isStringLiteral(expr.parent.left)
			) {
				container.root.reads.push(expr.parent.left);
				uses.delete(expr);
				continue;
			}
			const name = fieldRead(expr, true);
			if (name) uses.set(receiver.parent, member(container, name.text));
		}
	for (const [to, value] of inputs) {
		const node = value && unwrap(value);
		if (closed && node && isConditionalExpression(node)) {
			inputs.push([to, node.whenTrue], [to, node.whenFalse]);
			continue;
		}
		if (
			remix &&
			node &&
			isBinaryExpression(node) &&
			(node.operatorToken.kind === SyntaxKind.QuestionQuestionToken ||
				node.operatorToken.kind === SyntaxKind.BarBarToken)
		) {
			inputs.push([to, node.left], [to, node.right]);
			continue;
		}
		if (
			remix &&
			node &&
			isBinaryExpression(node) &&
			node.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken
		) {
			// A falsy left operand cannot be an ordinary record.
			inputs.push([to, node.right]);
			continue;
		}
		if (remix && node?.kind === SyntaxKind.NullKeyword) continue;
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
		const read = fieldRead(use, remix);
		if (read) g.root.reads.push(read);
		else g.root.open = true;
	}
	// Aliases can merge arrays after their element slots were created.
	// Iterate for nested arrays, propagating exposure only downwards.
	const byParent = new Map<Group, Map<MemberKey, Group>>();
	const byRoot = new Map<Group, Group>();
	if (elements.size || members.size || indexed.size) {
		let changed = true;
		while (changed) {
			changed = false;
			byParent.clear();
			for (const [parent, fields] of members) {
				const root = parent.root;
				let known = byParent.get(root);
				if (!known) {
					known = new Map();
					byParent.set(root, known);
				}
				for (const [key, child] of fields) {
					const previous = known.get(key);
					if (previous && previous.root !== child.root) {
						previous.join(child);
						changed = true;
					}
					known.set(key, child);
					if (root.open && !child.root.open) {
						child.root.open = true;
						changed = true;
					}
				}
			}
			for (const [dict, value] of indexed) {
				const root = dict.root;
				for (const child of byParent.get(root)?.values() ?? []) {
					if (child.root !== value.root) {
						value.join(child);
						changed = true;
					}
				}
				if ((root.open || !root.objects.length) && !value.root.open) {
					value.root.open = true;
					changed = true;
				}
			}
			byRoot.clear();
			for (const [array, items] of elements) {
				const root = array.root;
				const previous = byRoot.get(root);
				if (previous && previous.root !== items.root) {
					previous.join(items);
					changed = true;
				}
				byRoot.set(root, items);
				// Iteration over a Map yields [key, value] pairs, whereas
				// map.values() has its own independent element slot.
				if (
					(root.objects.length ||
						byParent.get(root)?.has(mapValue)) &&
					!root.open
				) {
					root.open = true;
					changed = true;
				}
				if (root.open && !items.root.open) {
					items.root.open = true;
					changed = true;
				}
			}
		}
	}
	// Never allocate a competing local layout for part of a typed row.
	if (fixed?.size) {
		for (const [node, g] of slots) {
			if (
				isObjectLiteralExpression(node) &&
				node.properties.some(
					prop => 'name' in prop && prop.name && fixed.has(prop.name)
				)
			)
				g.root.open = true;
		}
	}
	const names = new Map<Key, string>();
	const layouts = new Map<Group, Map<string, string>>();
	for (const slot of slots.values()) {
		const g = slot.root;
		if (
			!layouts.has(g) &&
			!g.open &&
			!g.keysObserved &&
			g.objects.length &&
			g.reads.length
		) {
			if (fixed?.size && g.reads.some(id => fixed.has(id))) g.open = true;
			else layouts.set(g, layout(g, names, remix));
		}
	}
	// Resolve lazily so recursive record types need no eager expansion.
	function describe(g: Group | undefined): RecordLayout | undefined {
		if (!g) return;
		const root = g.root;
		return {
			names: layouts.get(root),
			member: key => describe(byParent.get(root)?.get(key)),
			element: () => describe(byRoot.get(root)),
		};
	}
	return { names, fields: (node: Node) => describe(slots.get(node)) };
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
