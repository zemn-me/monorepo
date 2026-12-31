import {
	type Identifier,
	isBinaryExpression,
	isBindingElement,
	isCallExpression,
	isElementAccessExpression,
	isIdentifier,
	isInterfaceDeclaration,
	isLiteralTypeNode,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertySignatureDeclaration,
	isShorthandPropertyAssignment,
	isStringLiteral,
	isTypeReferenceNode,
	isUnionTypeNode,
	type Node,
	type SourceFile,
	type StringLiteral,
	SyntaxKind,
} from 'typescript/ast';
import {
	type Checker,
	type Symbol as TsSymbol,
	type Type,
} from 'typescript/sync';

// @mangle is a closed-world assertion on an interface field. The author
// owns all producers and consumers, including code behind generic containers.
// The spelling must not be part of an external or reflective contract.
// Use declaration identity, never a global replacement by property name.
export function typedFields(sources: SourceFile[], checker: Checker) {
	const declarations = new Set<Node>();
	const keys = new Set<string>();
	const occupied = new Set<string>();
	const blocked = new Set<string>();
	const candidates = new Map<Identifier | StringLiteral, string>();
	for (const source of sources) {
		if (!source.text.includes('@mangle')) continue;
		for (const statement of source.statements) {
			if (!isInterfaceDeclaration(statement)) continue;
			for (const member of statement.members) {
				if (
					!isPropertySignatureDeclaration(member) ||
					!isIdentifier(member.name)
				)
					continue;
				if (
					!/\/\*\*[^*]*@mangle\b[^*]*\*\/\s*$/.test(
						source.text.slice(member.pos, member.getStart(source))
					)
				)
					continue;
				declarations.add(member);
				candidates.set(member.name, member.name.text);
				keys.add(member.name.text);
				for (const p of checker.getPropertiesOfType(
					checker.getTypeAtLocation(statement.name)
				))
					occupied.add(p.name);
			}
		}
	}
	const mapping = new Map<string, string>();
	function match(symbol: TsSymbol | undefined) {
		if (!symbol) return false;
		const ds = symbol.declarations;
		if (!ds?.length) return false;
		let found = 0;
		for (const d of ds) {
			const decl = d.resolve();
			if (decl && declarations.has(decl)) found++;
		}
		if (found && found !== ds.length) blocked.add(symbol.name);
		return found > 0;
	}
	function property(type: Type, key: string) {
		const t = checker.getNonNullableType(type);
		const prop = checker.getPropertyOfType(t, key);
		if (prop) return match(prop);
		return (
			t.isUnionType() &&
			t
				.getTypes()
				.some(part => match(checker.getPropertyOfType(part, key)))
		);
	}
	function protect(type: Type, deep = false, seen = new Set<Type>()) {
		if (seen.has(type)) return;
		seen.add(type);
		if (type.isUnionType()) {
			for (const t of type.getTypes()) protect(t, deep, seen);
			return;
		}
		if (
			deep &&
			type.isTypeReference() &&
			(checker.isArrayType(type) || checker.isTupleType(type))
		) {
			for (const item of checker.getTypeArguments(type))
				protect(item, true, seen);
			return;
		}

		for (const key of keys) if (property(type, key)) blocked.add(key);
	}
	function reserve(type: Type) {
		for (const field of checker.getPropertiesOfType(type))
			occupied.add(field.name);
	}
	// Contextual types connect nested literals (including 'as const
	// satisfies') to the interface. Inferred unions reference those literals
	// directly, so collect all definitions before resolving any reads.
	function definitions(node: Node): void {
		if (
			isObjectLiteralExpression(node) &&
			node.properties.some(
				p =>
					'name' in p &&
					p.name &&
					(isIdentifier(p.name) || isStringLiteral(p.name)) &&
					keys.has(p.name.text)
			)
		) {
			const type = checker.getContextualType(node);
			if (type)
				for (const p of node.properties) {
					if (!('name' in p)) continue;
					const k = p.name;
					if (
						!k ||
						!(isIdentifier(k) || isStringLiteral(k)) ||
						!keys.has(k.text) ||
						!property(type, k.text)
					)
						continue;
					if (
						!isPropertyAssignment(p) &&
						!isShorthandPropertyAssignment(p)
					) {
						blocked.add(k.text);
						continue;
					}
					declarations.add(p);
					candidates.set(k, k.text);
					reserve(checker.getTypeAtLocation(node));
				}
		}
		node.forEachChild(definitions);
	}
	function references(node: Node): void {
		// Keep the validation program consistent for mapped property subsets.
		if (
			isTypeReferenceNode(node) &&
			isIdentifier(node.typeName) &&
			(node.typeName.text === 'Pick' || node.typeName.text === 'Omit') &&
			node.typeArguments?.length === 2
		) {
			const [target, index] = node.typeArguments;
			if (target && index)
				for (const part of isUnionTypeNode(index)
					? index.types
					: [index]) {
					if (
						isLiteralTypeNode(part) &&
						isStringLiteral(part.literal) &&
						keys.has(part.literal.text) &&
						property(
							checker.getTypeAtLocation(target),
							part.literal.text
						)
					)
						candidates.set(part.literal, part.literal.text);
				}
		}

		if (
			isPropertyAccessExpression(node) &&
			isIdentifier(node.name) &&
			keys.has(node.name.text)
		) {
			if (match(checker.getSymbolAtLocation(node.name))) {
				candidates.set(node.name, node.name.text);
				reserve(
					checker.getNonNullableType(
						checker.getTypeAtLocation(node.expression)
					)
				);
			}
		}
		if (isBindingElement(node) && isObjectBindingPattern(node.parent)) {
			const name = node.propertyName ?? node.name;
			if (
				name &&
				(isIdentifier(name) || isStringLiteral(name)) &&
				keys.has(name.text) &&
				property(checker.getTypeAtLocation(node.parent), name.text)
			)
				candidates.set(name, name.text);
		}
		if (isElementAccessExpression(node)) {
			const key = node.argumentExpression;
			if (isStringLiteral(key)) {
				if (
					keys.has(key.text) &&
					property(
						checker.getTypeAtLocation(node.expression),
						key.text
					)
				)
					candidates.set(key, key.text);
			} else protect(checker.getTypeAtLocation(node.expression));
		}
		if (
			isBinaryExpression(node) &&
			node.operatorToken.kind === SyntaxKind.InKeyword
		) {
			const key = node.left;
			if (isStringLiteral(key)) {
				if (
					keys.has(key.text) &&
					property(checker.getTypeAtLocation(node.right), key.text)
				)
					candidates.set(key, key.text);
			} else protect(checker.getTypeAtLocation(node.right));
		}
		if (
			isCallExpression(node) &&
			isPropertyAccessExpression(node.expression) &&
			isIdentifier(node.expression.expression) &&
			/^(JSON\.stringify|Object\.(keys|entries|values|getOwnPropertyNames)|Reflect\.ownKeys)$/.test(
				node.expression.expression.text +
					'.' +
					node.expression.name.text
			)
		) {
			const arg = node.arguments[0];
			if (arg) protect(checker.getTypeAtLocation(arg), true);
		}
		node.forEachChild(references);
	}
	if (keys.size) {
		for (const src of sources) src.forEachChild(definitions);
		for (const src of sources) src.forEachChild(references);
		const available = Array.from('abcdefghijklmnopqrstuvwxyz').filter(
			c => !occupied.has(c)
		);
		for (const key of [...keys].sort()) {
			if (blocked.has(key) || key.length < 3) continue;
			const short = available.shift();
			if (short) mapping.set(key, short);
		}
	}
	const names = new Map<Identifier | StringLiteral, string>();
	for (const [id, key] of candidates) {
		const short = mapping.get(key);
		if (short) names.set(id, short);
	}
	return {
		names,
		field: (symbol: TsSymbol) =>
			mapping.has(symbol.name) && match(symbol)
				? mapping.get(symbol.name)
				: undefined,
	};
}
