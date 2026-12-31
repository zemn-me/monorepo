import {
	type Identifier,
	isArrowFunction,
	isAsExpression,
	isBinaryExpression,
	isBindingElement,
	isCallExpression,
	isElementAccessExpression,
	isForInStatement,
	isFunctionDeclaration,
	isIdentifier,
	isImportDeclaration,
	isIndexedAccessTypeNode,
	isInterfaceDeclaration,
	isJsxAttribute,
	isLiteralTypeNode,
	isNewExpression,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertySignatureDeclaration,
	isReturnStatement,
	isShorthandPropertyAssignment,
	isSpreadAssignment,
	isStringLiteral,
	isTypeAliasDeclaration,
	isTypeLiteralNode,
	isTypeReferenceNode,
	isUnionTypeNode,
	isVariableDeclaration,
	type Node,
	type SourceFile,
	type StringLiteral,
	SyntaxKind,
} from 'typescript/ast';
import {
	type Checker,
	isObjectType,
	type Symbol as TsSymbol,
	type Type,
	TypeFlags,
} from 'typescript/sync';

type Key = Identifier | StringLiteral;
type Field = {
	key: string;
	sites: Set<Key>;
	occupied: Set<string>;
	writes: number;
	blocked: boolean;
	short?: string;
};
type Edit = [number, number, string];

// Attach inferred object literals to the same property identity as their
// contextual type. Unrelated records can expose the same spelling publicly.
export function typedFields(sources: SourceFile[], checker: Checker) {
	const fields = new Set<Field>();
	const declarations = new Map<Node, Field>();
	const keys = new Set<string>();
	const pinned = new Set<string>();
	const local = new Set(sources);
	const owners = new Set<Type>();
	function optOut(n: Node, src: SourceFile) {
		return /@noMangle\b/.test(src.text.slice(n.pos, n.getStart(src)));
	}
	for (const source of sources) {
		for (const statement of source.statements) {
			if (
				!isInterfaceDeclaration(statement) &&
				!isTypeAliasDeclaration(statement)
			)
				continue;
			const shape = isInterfaceDeclaration(statement)
				? statement
				: statement.type;
			if (!isInterfaceDeclaration(shape) && !isTypeLiteralNode(shape))
				continue;
			const occupied = new Set<string>();
			const skip = optOut(statement, source);
			for (const m of shape.members) {
				if (!isPropertySignatureDeclaration(m) || !isIdentifier(m.name))
					continue;
				const key = m.name.text;
				if (skip || optOut(m, source)) {
					pinned.add(key);
					continue;
				}
				if (key.length < 3 || key in Object.prototype) continue;
				const f: Field = {
					key,
					sites: new Set([m.name]),
					occupied,
					writes: 0,
					blocked: false,
				};
				declarations.set(m, f);
				keys.add(key);
				fields.add(f);
			}
			const owner = checker.getTypeAtLocation(statement.name);
			owners.add(owner);
			for (const p of checker.getPropertiesOfType(owner))
				occupied.add(p.name);
		}
	}
	function identify(symbol: TsSymbol | undefined) {
		if (!symbol || !keys.has(symbol.name)) return;
		const ds = symbol.declarations;
		if (!ds?.length) return;
		const matches = new Set<Field>();
		let mixed = false;
		for (const d of ds) {
			const n = d.resolve();
			const f = n && declarations.get(n);
			if (f) matches.add(f);
			else mixed = true;
		}
		if (mixed || matches.size > 1) {
			for (const f of matches) f.blocked = true;
			return;
		}
		return matches.values().next().value;
	}
	function property(type: Type, key: string) {
		const t = checker.getNonNullableType(type);
		const symbol = checker.getPropertyOfType(t, key);
		if (symbol) return identify(symbol);
		if (!t.isUnionType()) return;
		const matches = new Set<Field>();
		for (const part of t.getTypes()) {
			const f = identify(checker.getPropertyOfType(part, key));
			if (f) matches.add(f);
		}
		if (matches.size > 1) {
			for (const f of matches) f.blocked = true;
			return;
		}
		return matches.values().next().value;
	}
	function reserve(f: Field, t: Type) {
		for (const p of checker.getPropertiesOfType(t)) f.occupied.add(p.name);
	}
	// Inherited fields share one object with members introduced later.
	// Reserve both the original names and all short names within that object.
	const neighbours = new Map<Field, Set<Set<string>>>();
	function connect(t: Type) {
		const props = checker.getPropertiesOfType(t);
		const siblings = new Set<Set<string>>();
		const members: Field[] = [];
		for (const p of props) {
			const f = identify(p);
			if (!f) continue;
			siblings.add(f.occupied);
			members.push(f);
		}
		for (const f of members) {
			const related = neighbours.get(f) ?? new Set<Set<string>>();
			for (const set of siblings) related.add(set);
			neighbours.set(f, related);
			for (const p of props) f.occupied.add(p.name);
		}
	}
	for (const t of owners) {
		connect(t);
		if (checker.getIndexInfosOfType(t).length) protect(t);
	}
	const spreads = new Map<Node, Field[]>();
	function definitions(node: Node): void {
		if (
			isObjectLiteralExpression(node) &&
			node.properties.some(
				p =>
					isSpreadAssignment(p) ||
					('name' in p &&
						p.name &&
						isIdentifier(p.name) &&
						keys.has(p.name.text))
			)
		) {
			const t = checker.getContextualType(node);
			if (t?.isIntersectionType()) connect(t);
			if (t)
				for (const p of node.properties) {
					if (isSpreadAssignment(p)) {
						const list = checker
							.getPropertiesOfType(t)
							.map(identify)
							.filter((f): f is Field => !!f);
						if (list.length) spreads.set(p.expression, list);
						continue;
					}
					const k = p.name;
					if (!k || !(isIdentifier(k) || isStringLiteral(k))) {
						protect(t);
						continue;
					}
					if (!keys.has(k.text)) continue;
					const f = property(t, k.text);
					if (!f) continue;
					if (
						!isPropertyAssignment(p) &&
						!isShorthandPropertyAssignment(p)
					) {
						f.blocked = true;
						continue;
					}
					declarations.set(p, f);
					f.sites.add(k);
					f.writes++;
					reserve(f, checker.getTypeAtLocation(node));
				}
		}
		node.forEachChild(definitions);
	}
	const seen = new Set<Type>();
	function protect(type: Type, deep = false) {
		if (deep) {
			if (seen.has(type)) return;
			seen.add(type);
		}
		if (type.isUnionType() || type.isIntersectionType()) {
			for (const t of type.getTypes()) protect(t, deep);
			return;
		}
		if (!isObjectType(type)) return;
		if (type.isTypeReference()) {
			if (deep)
				for (const t of checker.getTypeArguments(type))
					protect(t, true);
			if (checker.isTupleType(type) || checker.isArrayType(type)) return;
		}
		// Record<string, T> has no named properties. The values behind
		// its index signature are still part of any external contract.
		const indices = checker.getIndexInfosOfType(type);
		if (deep) for (const index of indices) protect(index.valueType, true);
		for (const p of checker.getPropertiesOfType(type)) {
			const f = identify(p);
			if (f) f.blocked = true;
			if (
				deep &&
				p.declarations?.some(d => {
					const n = d.resolve();
					return (
						n &&
						local.has(n.getSourceFile()) &&
						(isPropertyAssignment(n) ||
							isPropertySignatureDeclaration(n) ||
							isShorthandPropertyAssignment(n))
					);
				})
			)
				protect(checker.getTypeOfSymbol(p), true);
		}
	}
	function use(type: Type, k: Key) {
		if (!keys.has(k.text)) return;
		const f = property(type, k.text);
		if (f) {
			f.sites.add(k);
			reserve(f, type);
		}
	}
	function subset(target: Node, index: Node) {
		for (const part of isUnionTypeNode(index) ? index.types : [index]) {
			if (
				isLiteralTypeNode(part) &&
				isStringLiteral(part.literal) &&
				keys.has(part.literal.text)
			)
				use(checker.getTypeAtLocation(target), part.literal);
		}
	}
	function route(n: Node) {
		return (
			(isFunctionDeclaration(n) || isVariableDeclaration(n)) &&
			n.name &&
			isIdentifier(n.name) &&
			/^(loader|action|clientLoader|clientAction)$/.test(n.name.text)
		);
	}
	function references(node: Node): void {
		if (
			isTypeReferenceNode(node) &&
			isIdentifier(node.typeName) &&
			/^(Pick|Omit)$/.test(node.typeName.text)
		) {
			const [target, index] = node.typeArguments ?? [];
			if (target && index) subset(target, index);
		}
		if (isIndexedAccessTypeNode(node))
			subset(node.objectType, node.indexType);
		if (
			isPropertyAccessExpression(node) &&
			isIdentifier(node.name) &&
			keys.has(node.name.text)
		) {
			const f = identify(checker.getSymbolAtLocation(node.name));
			if (f) {
				f.sites.add(node.name);
				reserve(
					f,
					checker.getNonNullableType(
						checker.getTypeAtLocation(node.expression)
					)
				);
			}
		}
		if (isBindingElement(node) && isObjectBindingPattern(node.parent)) {
			const k = node.propertyName ?? node.name;
			if (k && (isIdentifier(k) || isStringLiteral(k)))
				use(checker.getTypeAtLocation(node.parent), k);
			else protect(checker.getTypeAtLocation(node.parent));
		}
		if (
			isElementAccessExpression(node) ||
			(isBinaryExpression(node) &&
				node.operatorToken.kind === SyntaxKind.InKeyword)
		) {
			const key = isElementAccessExpression(node)
				? node.argumentExpression
				: node.left;
			const t = checker.getTypeAtLocation(
				isElementAccessExpression(node) ? node.expression : node.right
			);
			if (isStringLiteral(key)) use(t, key);
			else protect(t);
		}
		// Assigning into an erased type disconnects subsequent reflection
		// from the original declaration. Keep the incoming layout intact.
		if (
			isVariableDeclaration(node) &&
			node.type &&
			node.initializer &&
			checker.getTypeAtLocation(node.type).flags &
				(TypeFlags.Any | TypeFlags.Unknown)
		) {
			protect(checker.getTypeAtLocation(node.initializer), true);
		}
		if (isForInStatement(node))
			protect(checker.getTypeAtLocation(node.expression));
		if (
			isJsxAttribute(node) &&
			isIdentifier(node.name) &&
			keys.has(node.name.text)
		) {
			const t = checker.getTypeAtLocation(node.parent);
			if (t) protect(t);
		}
		if (
			isAsExpression(node) &&
			!(
				isTypeReferenceNode(node.type) &&
				isIdentifier(node.type.typeName) &&
				node.type.typeName.text === 'const'
			)
		) {
			protect(checker.getTypeAtLocation(node.expression), true);
			protect(checker.getTypeAtLocation(node), true);
		}
		if (isReturnStatement(node) && node.expression) {
			for (let p: Node = node.parent; p; p = p.parent) {
				if (isFunctionDeclaration(p) || isArrowFunction(p)) {
					if (route(p) || route(p.parent))
						protect(
							checker.getTypeAtLocation(node.expression),
							true
						);
					break;
				}
			}
		}
		if (isArrowFunction(node) && route(node.parent))
			protect(checker.getTypeAtLocation(node.body), true);
		if (isCallExpression(node) || isNewExpression(node)) {
			if (
				isPropertyAccessExpression(node.expression) &&
				/^(hasOwnProperty|propertyIsEnumerable)$/.test(
					node.expression.name.text
				)
			)
				protect(checker.getTypeAtLocation(node.expression.expression));
			const decl = checker
				.getResolvedSignature(node)
				.declaration?.resolve();
			if (
				!decl ||
				!local.has(decl.getSourceFile()) ||
				!('body' in decl && decl.body)
			) {
				const path = decl?.getSourceFile().fileName ?? '';
				const collection =
					(/[/\\]immutable[/\\]/.test(path) &&
						/^(List|Map|OrderedMap|Set|Seq|Iterable|Collection|concat|push|set|get|groupBy|filter|map|sort|toList)$/.test(
							node.expression
								.getText(node.getSourceFile())
								.split('.')
								.at(-1) ?? ''
						)) ||
					(/lib\..*\.d\.ts$/.test(path) &&
						decl &&
						isInterfaceDeclaration(decl.parent) &&
						/^(Readonly)?(Array|Map|Set|WeakMap|WeakSet)(Constructor)?$/.test(
							decl.parent.name.text
						));
				if (!collection) {
					for (const arg of node.arguments ?? [])
						protect(checker.getTypeAtLocation(arg), true);
					const target = checker.getContextualType(node);
					if (target && !spreads.has(node)) protect(target, true);
				}
			} else {
				for (const arg of node.arguments ?? []) {
					const context = checker.getContextualType(arg);
					if (
						context &&
						context.flags & (TypeFlags.Any | TypeFlags.Unknown)
					)
						protect(checker.getTypeAtLocation(arg), true);
				}
			}
		}
		node.forEachChild(references);
	}
	for (const src of sources) src.forEachChild(definitions);
	// A spread from a differently typed producer needs a conversion at the
	// copy, while spreads within one layout are already consistent.
	for (const [expr, list] of spreads) {
		const input = checker.getTypeAtLocation(expr);
		for (const f of list) {
			const source = property(input, f.key);
			if (source && source !== f) {
				source.blocked = true;
				f.blocked = true;
			}
			if (!source) reserve(f, input);
		}
	}
	for (const src of sources) src.forEachChild(references);
	for (const f of fields) {
		if (f.blocked || !f.writes) continue;
		const short = Array.from(
			'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
		).find(k => !f.occupied.has(k));
		if (short) {
			f.occupied.add(short);
			for (const set of neighbours.get(f) ?? []) set.add(short);
			f.short = short;
		}
	}
	const names = new Map<Key, string>();
	const edits = new Map<SourceFile, Edit[]>();
	function rebuild() {
		names.clear();
		edits.clear();
		for (const f of fields)
			if (f.short) for (const k of f.sites) names.set(k, f.short);
		for (const [expr, list] of spreads) {
			const t = checker.getTypeAtLocation(expr);
			const changes = list.filter(
				f =>
					f.short &&
					(t.flags & TypeFlags.Any ||
						checker.getPropertyOfType(t, f.key)) &&
					!property(t, f.key)
			);
			if (!changes.length) continue;
			const src = expr.getSourceFile();
			const out = edits.get(src) ?? [];
			// Copy before moving keys so getters run once in spread order. Preserve
			// missing optionals, enumerable symbols and the producer's original keys.
			// Remap the inferred result type too. Returning any here could
			// hide unrelated mistakes from the second type check.
			const body = changes
				.map(
					({ key, short }) =>
						`if(Object.prototype.hasOwnProperty.call(o,"${key}")){o.${short}=o.${key};delete o.${key}}`
				)
				.join('');
			const mapping = changes
				.map(({ key, short }) => `K extends "${key}"?"${short}":`)
				.join('');
			out.push(
				[
					expr.getStart(src),
					expr.getStart(src),
					`(<T extends object,>(input:T)=>{const o=input as any;${body}return input as unknown as {[K in keyof T as ${mapping}K]:T[K]}})({...(`,
				],
				[expr.end, expr.end, ')})']
			);
			edits.set(src, out);
		}
	}
	rebuild();
	return {
		names,
		edits,
		pinned,
		field: (s: TsSymbol) => identify(s)?.short,
		// A structural incompatibility can originate in an imported
		// definition. Drop local definitions first so unrelated reads in
		// a component don't veto a model used throughout the site.
		reject(files: Set<string>, dependencies: boolean, reads: boolean) {
			if (dependencies)
				for (const src of sources.filter(s => files.has(s.fileName))) {
					for (const imp of src.statements)
						if (isImportDeclaration(imp)) {
							for (const d of checker.getSymbolAtLocation(
								imp.moduleSpecifier
							)?.declarations ?? []) {
								const file = d.resolve()?.getSourceFile();
								if (file) files.add(file.fileName);
							}
						}
				}
			for (const f of fields)
				if (
					f.short &&
					[...f.sites].some(
						n =>
							(reads || declarations.has(n.parent)) &&
							files.has(n.getSourceFile().fileName)
					)
				)
					f.short = undefined;
			rebuild();
		},
	};
}
