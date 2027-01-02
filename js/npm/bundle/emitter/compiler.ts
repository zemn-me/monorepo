import { spawn } from 'node:child_process';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import {
	type CallExpression,
	type ElementAccessExpression,
	type Expression,
	getNameOfDeclaration,
	getTokenAtPosition,
	type Identifier,
	isArrayBindingPattern,
	isArrayLiteralExpression,
	isArrayTypeNode,
	isArrowFunction,
	isAsExpression,
	isAssertionExpression,
	isBinaryExpression,
	isBindingElement,
	isBlock,
	isCallExpression,
	isCallSignatureDeclaration,
	isClassDeclaration,
	isComputedPropertyName,
	isConditionalExpression,
	isConstructorDeclaration,
	isConstructorTypeNode,
	isConstructSignatureDeclaration,
	isElementAccessExpression,
	isEmptyStatement,
	isExportDeclaration,
	isForInStatement,
	isForOfStatement,
	isForStatement,
	isFunctionDeclaration,
	isFunctionExpression,
	isFunctionLike,
	isFunctionTypeNode,
	isGetAccessorDeclaration,
	isIdentifier,
	isIfStatement,
	isImportDeclaration,
	isImportSpecifier,
	isInterfaceDeclaration,
	isJsxAttribute,
	isJsxExpression,
	isLiteralTypeNode,
	isMethodDeclaration,
	isMethodSignatureDeclaration,
	isNamedImports,
	isNamedTupleMember,
	isNewExpression,
	isNonNullExpression,
	isNumericLiteral,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isParameterPropertyDeclaration,
	isParenthesizedExpression,
	isParenthesizedTypeNode,
	isPrefixUnaryExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertyDeclaration,
	isPropertySignatureDeclaration,
	isReturnStatement,
	isSatisfiesExpression,
	isSetAccessorDeclaration,
	isShorthandPropertyAssignment,
	isSignatureDeclaration,
	isSourceFile,
	isSpreadAssignment,
	isSpreadElement,
	isStringLiteral,
	isTupleTypeNode,
	isTypeAliasDeclaration,
	isTypeLiteralNode,
	isTypeOperatorNode,
	isTypeReferenceNode,
	isUnionTypeNode,
	isVariableDeclaration,
	isVariableDeclarationList,
	isVariableStatement,
	isWhileStatement,
	type Node,
	NodeFlags,
	type PropertyAccessExpression,
	type SetAccessorDeclaration,
	type SourceFile,
	type StringLiteral,
	SyntaxKind,
} from 'typescript/ast';
import { createFileSystemLayer } from 'typescript/fs';
import {
	API,
	type Checker,
	type Diagnostic,
	ElementFlags,
	formatDiagnostics,
	IndexKind,
	ObjectFlags,
	type Program,
	type Signature,
	SignatureKind,
	SymbolFlags,
	type Symbol as TsSymbol,
	type Type,
	TypeFlags,
} from 'typescript/sync';

import {
	arrayElementMember,
	conditionalMember,
	expandingRecord,
	importedMembers,
	type RecordLayout,
	recordGraph,
	recordInput,
	variadicSteps,
	wrapperFields,
} from './records.js';
import {
	classMember,
	expandingArrayEdge,
	typedFields,
	variadicWitnesses,
} from './typed_fields.js';

type IndexedMember = {
	owner: number;
	input?: boolean;
	field: string;
	signature: number;
	position: number;
};
type MemberSlot =
	| string
	| number
	| IndexedMember
	| { field: string; element: number }
	| {
			iterator: string;
			id: number;
			positions: number[];
			via?: readonly string[];
	  }
	| { nonNull: number; id: number };

type CallSite = [
	owner: number[],
	argumentsBySlot: [formal: number, actual: number][],
	local: number[],
];
type Wrappers = Map<number, number[]>;
type CallRow = {
	type: Type;
	names: string[];
	position: number;
	owner: number;
	syntax: Node;
	used?: Set<number>;
};
type CallCuts = {
	calls: Map<Node, Set<number>>;
	fields: Set<Node>;
	rows: Map<Node, Map<number, CallRow>>;
};
// Collect edges from the written declarations. Never enumerate the
// instantiations of a recursive signature, whose ids need not repeat.
async function callCuts(
	native: ReturnType<typeof nativeEmitter>,
	sources: readonly SourceFile[],
	checker: Checker
) {
	const applications: CallSite[] = [];
	const wrappers: Wrappers = new Map();
	// Report checker identities once. Fixed rows and tuples retain all of
	// their inputs. A variadic spread may merge or collapse so it needs the
	// stronger single-input proof from recordInput.
	function collect(root: Type) {
		const aliases = new Map<number, Type>();
		const pending: (Type | { leave: number; prior?: Type })[] = [root];
		while (pending.length) {
			const type = pending.pop()!;
			if ('leave' in type) {
				if (type.prior) aliases.set(type.leave, type.prior);
				else aliases.delete(type.leave);
				continue;
			}
			if (
				wrappers.has(type.id) ||
				type.isTypeParameter() ||
				variadicSteps.has(type)
			)
				continue;
			const owner = type.getAliasSymbol();
			if (owner) {
				// Repeated uses of a named alias can generate fresh checker
				// identities forever. Only descend again through a written
				// argument, as in Pair<Pair<T,U>,V>.
				const prior = aliases.get(owner.id);
				if (
					prior &&
					!prior
						.getAliasTypeArguments()
						.some(arg => arg.id === type.id)
				)
					continue;
				aliases.set(owner.id, type);
				pending.push({ leave: owner.id, prior });
			}
			const children: number[] = [];
			wrappers.set(type.id, children);
			if (
				type.isTupleType() &&
				type
					.getTarget()
					.elementFlags.some(
						f => f & (ElementFlags.Variadic | ElementFlags.Rest)
					)
			) {
				const input = recordInput(type, checker);
				if (input) children.push(input.input.id);
				continue;
			}
			const members =
				type.isTypeReference() && checker.isArrayType(type)
					? checker.getTypeArguments(type)
					: wrapperFields(type, checker);
			if (members)
				for (const child of members) {
					children.push(child.id);
					pending.push(child);
				}
		}
	}
	const sites: {
		node: Node;
		position: number;
		field?: Node;
		row?: CallRow;
	}[] = [];
	function owner(node: Node) {
		const decl =
			isCallSignatureDeclaration(node) &&
			node.parent.kind === SyntaxKind.TypeLiteral
				? node.parent.parent
				: node.parent;
		if (
			(isInterfaceDeclaration(decl) || isTypeAliasDeclaration(decl)) &&
			decl.typeParameters?.length
		)
			return decl;
	}
	function visit(node: Node): void {
		if (!(isCallSignatureDeclaration(node) || isFunctionTypeNode(node)))
			return;
		const decl = owner(node);
		if (!decl?.typeParameters) return;
		const params = decl.typeParameters.map(
			p => checker.getTypeAtLocation(p.name).id
		);
		const sig = checker.getSignatureFromDeclaration(node);
		if (!sig) return;
		const parameters = checker.getTypeOfSymbol(sig.getParameters());
		// An explicit this parameter has syntax but no positional slot.
		const offset = node.parameters.length - parameters.length;
		// The row binds both the owner and the signature's own templates.
		// A constrained local supplies its bound until a call fixes its value.
		const enclosing = decl.typeParameters.map(t => t.name.text);
		const local = node.typeParameters?.map(t => t.name.text) ?? [];
		const names = [...enclosing, ...local];
		const rowFor = (
			position: number,
			type: Type,
			syntax: Node
		): CallRow | undefined => {
			if (
				position &&
				node.parameters[position + offset - 1]?.dotDotDotToken
			)
				return;
			const symbol = checker.getSymbolAtLocation(decl.name);
			if (symbol)
				return { type, names, position, owner: symbol.id, syntax };
		};
		const slots: {
			type: Type;
			syntax?: Node;
			field?: Node;
			row?: CallRow;
		}[] = [
			{ type: checker.getReturnTypeOfSignature(sig), syntax: node.type },
			...parameters.map((type, i) => ({
				type,
				syntax: node.parameters[i + offset]?.type,
			})),
		];
		for (const [position, slot] of slots.entries()) {
			const { type, field, row } = slot;
			const callable = checker.getNonNullableType(type);
			let syntax = slot.syntax;
			if (
				syntax &&
				isUnionTypeNode(syntax) &&
				type.isUnionType() &&
				callable.isObjectType()
			)
				syntax = syntax.types.find(
					part => checker.getTypeAtLocation(part).id === callable.id
				);
			// A recursive edge inside a nested record belongs to the entire
			// input or result slot. Preserve all its sibling fields.
			if (syntax && isTypeLiteralNode(syntax)) {
				const root =
					row ??
					(!field &&
					callable.isObjectType() &&
					syntax.members.every(isPropertySignatureDeclaration)
						? rowFor(position, type, syntax)
						: undefined);
				for (const member of syntax.members)
					if (isPropertySignatureDeclaration(member) && member.type)
						slots.push({
							type: checker.getTypeAtLocation(member.type),
							syntax: member.type,
							field: member,
							row: root,
						});
			}
			if (row && type.isUnionType() && !callable.isObjectType()) {
				// Inspect alternatives only for graph edges. The entire field
				// is still printed from the checker, including scalar arms.
				for (const part of type.getTypes())
					if (part.isObjectType()) slots.push({ type: part, row });
				continue;
			}
			if (!callable.isObjectType()) continue;
			const args = callable.isTypeReference()
				? checker.getTypeArguments(callable)
				: callable.getAliasTypeArguments();
			if (!args.length) continue;
			const calls = checker.getSignaturesOfType(
				callable,
				SignatureKind.Call
			);
			// A named wrapper can also be used as an ordinary record.
			// Attach its recursive specialization to this signature slot,
			// never to the shared property declaration.
			if (
				!calls.length &&
				!field &&
				!row &&
				syntax &&
				isTypeReferenceNode(syntax)
			) {
				const named = rowFor(position, type, syntax);
				if (!named) continue;
				const symbol = callable.isTypeReference()
					? callable.getTarget().getSymbol()
					: callable.getAliasSymbol();
				const declaration =
					symbol?.declarations?.length === 1 &&
					symbol.declarations[0]!.resolve();
				const shape =
					declaration &&
					(isInterfaceDeclaration(declaration)
						? !declaration.heritageClauses?.length && declaration
						: isTypeAliasDeclaration(declaration) &&
							isTypeLiteralNode(declaration.type) &&
							declaration.type);
				if (
					shape &&
					shape.members.every(isPropertySignatureDeclaration)
				) {
					for (const member of checker.getTypeOfSymbol(
						checker.getPropertiesOfType(callable)
					))
						slots.push({ type: member, row: named });
				}
				continue;
			}
			const target =
				calls.length === 1
					? calls[0]!.declaration?.resolve()
					: undefined;
			if (
				!target ||
				!(
					isCallSignatureDeclaration(target) ||
					isFunctionTypeNode(target)
				)
			)
				continue;
			const next = owner(target);
			if (
				!next?.typeParameters ||
				next.typeParameters.length !== args.length ||
				checker.getSymbolAtLocation(next.name)?.id !==
					(callable.getAliasSymbol() ?? callable.getSymbol())?.id
			)
				continue;
			const argumentsBySlot: CallSite[1] = [];
			for (const [i, arg] of args.entries()) {
				collect(arg);
				argumentsBySlot.push([
					checker.getTypeAtLocation(next.typeParameters[i]!.name).id,
					arg.id,
				]);
			}
			applications.push([
				params,
				argumentsBySlot,
				sig.getTypeParameters().map(t => t.id),
			]);
			sites.push({ node, position, field, row });
		}
	}
	// Only the declarations themselves can own the slots. Skip the
	// implementation of each interface or type alias after finding its calls.
	for (const source of sources) {
		const stack: Node[] = [source];
		while (stack.length) {
			const node = stack.pop()!;
			if (isTypeAliasDeclaration(node)) {
				if (!node.typeParameters?.length) continue;
				if (isFunctionTypeNode(node.type)) visit(node.type);
				else if (isTypeLiteralNode(node.type))
					for (const member of node.type.members)
						if (isCallSignatureDeclaration(member)) visit(member);
			} else if (isInterfaceDeclaration(node)) {
				if (node.typeParameters?.length)
					for (const member of node.members)
						if (isCallSignatureDeclaration(member)) visit(member);
			} else if (
				!source.isDeclarationFile ||
				isSourceFile(node) ||
				node.kind === SyntaxKind.ModuleDeclaration ||
				node.kind === SyntaxKind.ModuleBlock
			) {
				node.forEachChild(child => {
					stack.push(child);
				});
			}
		}
	}
	const calls = new Map<Node, Set<number>>(),
		fields = new Set<Node>(),
		rows = new Map<Node, Map<number, CallRow>>();
	for (const [i, cut] of applications.length
		? await native.calls(applications, wrappers)
		: []) {
		const { node, position, field, row } = sites[i]!;
		const cuts = calls.get(node) ?? new Set<number>();
		// Only wrapping edges need a cut. Keep unwrapped signatures concrete.
		if (cut) {
			if (row) {
				if (!rows.has(node)) rows.set(node, new Map());
				rows.get(node)!.set(row.position, row);
			} else if (field) fields.add(field);
			else cuts.add(position);
		}
		calls.set(node, cuts);
	}
	return { calls, fields, rows };
}

function typeRegistry(
	{ calls, fields: callFields, rows }: CallCuts,
	program: Program
) {
	return {
		program,
		calls,
		callFields,
		rows,
		rowNames: new Map<CallRow, string>(),
		shapes: new Map<number, string>(),
		projections: new Map<number, Map<MemberSlot, string>>(),
		instanceCalls: new WeakMap<Node, boolean>(),
		ambient: new Map<number, string>(),
		structural: new Map<string, string>(),
	};
}

// TS7 can instantiate a second type for the same parameter inside
// a conditional. Its symbol identifies the original lexical binding.
function ownerKey(t: Type) {
	return t.getSymbol()?.id ?? -t.id;
}

// Closure strips null and undefined before validating a cast. A value
// narrowed entirely to those types has no cast target.
function nullishOnly(type: Type) {
	const parts = type.isUnionType() ? type.getTypes() : [type];
	return parts.every(t => t.flags & (TypeFlags.Nullable | TypeFlags.Void));
}

function scalar(type: Type) {
	if (type.flags & TypeFlags.NumberLike) return 'number';
	if (type.flags & TypeFlags.StringLike) return 'string';
	if (type.flags & TypeFlags.BooleanLike) return 'boolean';
	if (type.flags & TypeFlags.Void) return 'void';
	if (type.flags & TypeFlags.Undefined) return 'undefined';
	if (type.flags & TypeFlags.Null) return 'null';
	if (type.flags & TypeFlags.BigIntLike) return 'bigint';
	if (type.flags & TypeFlags.ESSymbolLike) return 'symbol';
}

// T & {} and NonNullable<T> may have distinct ids but identical members.
function sameIntersection(type: Type, parts: readonly Type[]) {
	return (
		type.isIntersectionType() &&
		type.getTypes().length === parts.length &&
		type.getTypes().every(p => parts.some(q => q.id === p.id))
	);
}

// Closure models a generic NonNullable<T> as !Object. Keep that declaration
// intact and select only calls where TS resolved T and every value to
// the same non-nullish primitive.
function primitiveInstance(
	checker: Checker,
	call: CallExpression,
	signature: Signature
) {
	if (
		!(
			isIdentifier(call.expression) ||
			isPropertyAccessExpression(call.expression) ||
			isElementAccessExpression(call.expression)
		) ||
		!call.arguments.length ||
		signature.getTypeParameters().length !== 1 ||
		signature.hasRestParameter ||
		signature.getThisParameter() ||
		signature.getParameters().length !== call.arguments.length
	)
		return;
	const param = signature.getTypeParameters()[0]!;
	const formals = checker.getTypeOfSymbol(signature.getParameters());
	if (!formals.some(t => t.isIntersectionType())) return;
	const filtered = checker.getNonNullableType(param);
	if (!filtered.isIntersectionType()) return;
	const parts = filtered.getTypes();
	if (!formals.every(t => t.id === param.id || sameIntersection(t, parts)))
		return;
	const resolved = checker.getResolvedSignature(call);
	if (resolved?.getTarget()?.id !== signature.id) return;
	const result = checker.getReturnTypeOfSignature(resolved);
	const values = result.isUnionType() ? result.getTypes() : [result];
	const name = scalar(values[0]!);
	if (
		!name ||
		name === 'null' ||
		name === 'undefined' ||
		name === 'void' ||
		!values.every(t => scalar(t) === name)
	)
		return;
	if (
		!checker
			.getTypeOfSymbol(resolved.getParameters())
			.every(t => t.id === result.id || scalar(t) === name)
	)
		return;
	return 'function(' + formals.map(() => name).join(',') + '): ' + name;
}

// An overload omitting a trailing template argument is the same
// optional signature only if substituting undefined for that argument
// reproduces the shorter overload's entire result union.
function optionalOverload(checker: Checker, calls: readonly Signature[]) {
	if (calls.length !== 2) return;
	const [short, long] =
		calls[0]!.getParameters().length < calls[1]!.getParameters().length
			? [calls[0]!, calls[1]!]
			: [calls[1]!, calls[0]!];
	const prefix = short.getParameters(),
		full = long.getParameters();
	if (
		full.length !== prefix.length + 1 ||
		short.hasRestParameter ||
		long.hasRestParameter ||
		short.getThisParameter() ||
		long.getThisParameter() ||
		short.getTypeParameters().length
	)
		return;
	const params = long.getTypeParameters();
	if (params.length !== 1) return;
	const local = params[0]!;
	if (
		checker.getTypeOfSymbol(full[prefix.length]!).id !== local.id ||
		checker.getBaseConstraintOfType(local)
	)
		return;
	for (const [i, p] of prefix.entries()) {
		const other = full[i]!;
		if (
			checker.getTypeOfSymbol(p).id !==
				checker.getTypeOfSymbol(other).id ||
			(p.flags | other.flags) & SymbolFlags.Optional
		)
			return;
	}
	const result = checker.getReturnTypeOfSignature(long);
	const omitted = checker.getReturnTypeOfSignature(short);
	const types = result.isUnionType() ? result.getTypes() : [result];
	const expected = omitted.isUnionType() ? omitted.getTypes() : [omitted];
	if (
		!types.some(t => t.id === local.id) ||
		!expected.some(t => t.flags & TypeFlags.Undefined)
	)
		return;
	const actual = new Set(
		types
			.filter(t => t.id !== local.id && !(t.flags & TypeFlags.Undefined))
			.map(t => t.id)
	);
	const rest = expected.filter(t => !(t.flags & TypeFlags.Undefined));
	if (actual.size === rest.length && rest.every(t => actual.has(t.id)))
		return long;
}

// A transparent alias can add, reorder or repeat type arguments.
// Compare actual checker ids after substitution. Mutual assignability
// would confuse a concrete type with any, including inside a record.
function expandsTo(checker: Checker, type: Type, target: Type) {
	const decl = type.getAliasSymbol()?.declarations?.[0]?.resolve();
	if (
		!decl ||
		!isTypeAliasDeclaration(decl) ||
		!isTypeReferenceNode(decl.type)
	)
		return false;
	let symbol = checker.getSymbolAtLocation(decl.type.typeName);
	if (symbol && symbol.flags & SymbolFlags.Alias)
		symbol = checker.getAliasedSymbol(symbol);
	if (!symbol || symbol.id !== target.getAliasSymbol()?.id) return false;
	const actual = type.getAliasTypeArguments() ?? [];
	const expected = target.getAliasTypeArguments() ?? [];
	const params = decl.typeParameters ?? [];
	const args = decl.type.typeArguments ?? [];
	if (actual.length !== params.length || args.length !== expected.length)
		return false;
	return args.every((arg, i) => {
		const value = checker.getTypeAtLocation(arg);
		if (value.isTypeParameter()) {
			const j = params.findIndex(
				p =>
					ownerKey(checker.getTypeAtLocation(p.name)) ===
					ownerKey(value)
			);
			return j >= 0 && actual[j]!.id === expected[i]!.id;
		}
		// Composite expressions may still contain unsubstituted parameters.
		return !!scalar(value) && value.id === expected[i]!.id;
	});
}

function sameCallback(checker: Checker, type: Type, formal: Type) {
	return (
		type.id === formal.id ||
		expandsTo(checker, type, formal) ||
		expandsTo(checker, formal, type)
	);
}

// A readonly callback array can use the same specialization as a scalar
// when its only use is a synchronous loop over an immutable local.
function loopBinding(checker: Checker, binding: Identifier, element: Type) {
	const root = binding.parent.parent;
	const id = checker.getSymbolAtLocation(binding)?.id;
	if (id === undefined) return;
	let item: Identifier | undefined;
	const pending: Node[] = [root];
	while (pending.length) {
		const node = pending.pop()!;
		if (node === binding) continue;
		if (isIdentifier(node) && node.text === binding.text) {
			const loop = node.parent;
			if (
				item ||
				!isForOfStatement(loop) ||
				loop.expression !== node ||
				loop.awaitModifier ||
				!isVariableDeclarationList(loop.initializer) ||
				!(loop.initializer.flags & NodeFlags.Const) ||
				loop.initializer.flags & NodeFlags.Using ||
				checker.getSymbolAtLocation(node)?.id !== id
			) {
				return;
			}
			const decl = loop.initializer.declarations[0];
			if (
				!decl ||
				!isIdentifier(decl.name) ||
				checker.getTypeAtLocation(decl.name).id !== element.id
			) {
				return;
			}
			item = decl.name;
		}
		node.forEachChild(child => {
			pending.push(child);
		});
	}
	return item;
}

// Analyze each alias body once per supplied argument count. A default can
// expose an earlier parameter for Row<T> but not for Row<T, string>. Sharing
// the two applications would incorrectly mark that parameter as reachable.
// Explicit arguments use the caller's bindings. Defaults use the alias's.
function arrayProjects(checker: Checker, root: Node, output: Type) {
	type Slot = [Node, Bindings];
	type Bindings = Map<Node, Slot[]>;
	const aliases = new Map<Node, Map<number, Bindings>>();
	const slots: Slot[] = [[root, new Map()]];
	for (const [node, bindings] of slots) {
		let slot = node;
		if (isNamedTupleMember(slot)) slot = slot.type;
		if (
			isTypeOperatorNode(slot) &&
			slot.operator === SyntaxKind.ReadonlyKeyword
		)
			slot = slot.type;
		if (isParenthesizedTypeNode(slot)) {
			slots.push([slot.type, bindings]);
			continue;
		}
		if (isArrayTypeNode(slot)) {
			slots.push([slot.elementType, bindings]);
			continue;
		}
		if (isTupleTypeNode(slot)) {
			for (const child of slot.elements) slots.push([child, bindings]);
			continue;
		}
		if (!isTypeReferenceNode(slot)) continue;
		let symbol = checker.getSymbolAtLocation(slot.typeName);
		if (symbol && symbol.flags & SymbolFlags.Alias)
			symbol = checker.getAliasedSymbol(symbol);
		const decl = symbol?.declarations?.[0]?.resolve();
		if (!decl) continue;
		if (isTypeAliasDeclaration(decl)) {
			const arity = slot.typeArguments?.length ?? 0;
			const bodies = aliases.get(decl) ?? new Map<number, Bindings>();
			let body = bodies.get(arity);
			const params = decl.typeParameters ?? [];
			if (!body) {
				aliases.set(decl, bodies);
				body = new Map();
				bodies.set(arity, body);
				slots.push([decl.type, body]);
				for (const [i, param] of params.entries()) {
					const value = i >= arity && param.defaultType;
					body.set(param, value ? [[value, body]] : []);
				}
			}
			for (const [i, arg] of (slot.typeArguments ?? []).entries()) {
				const param = params[i];
				if (!param) continue;
				// A consumed parameter forwards later arguments immediately.
				(body.get(param) ?? slots).push([arg, bindings]);
			}
		} else if (
			isInterfaceDeclaration(decl) &&
			slot.typeArguments?.length === 1 &&
			checker.isArrayType(checker.getTypeAtLocation(slot))
		) {
			slots.push([slot.typeArguments[0]!, bindings]);
		} else if (symbol && symbol.flags & SymbolFlags.TypeParameter) {
			if (checker.getTypeAtLocation(slot).id === output.id) return true;
			for (const arg of bindings.get(decl) ?? []) slots.push(arg);
			bindings.delete(decl);
		}
	}
	return false;
}

// Closure infers Array<?> from a literal and a single element union
// from a tuple. Both lose the selected result of a generic projection.
function arrayProjection(
	checker: Checker,
	sig: Signature,
	call: CallExpression
) {
	const params = sig.getParameters();
	if (params.length !== 1 || sig.hasRestParameter || sig.getThisParameter())
		return false;
	const output = checker.getReturnTypeOfSignature(sig);
	if (
		!output.isTypeParameter() ||
		!sig.getTypeParameters().some(t => t.id === output.id)
	)
		return false;
	const input = checker.getTypeOfSymbol(params[0]!);
	if (
		!input.isTypeReference() ||
		!(input.isTupleType() || checker.isArrayType(input))
	)
		return false;
	if (!checker.getTypeArguments(input).some(t => t.id === output.id)) {
		const decl = params[0]!.declarations?.[0]?.resolve();
		if (
			!decl ||
			!isParameterDeclaration(decl) ||
			!decl.type ||
			!arrayProjects(checker, decl.type, output)
		)
			return false;
	}
	const actual = checker.getTypeAtLocation(call);
	return (
		!(
			actual.flags &
			(TypeFlags.AnyOrUnknown | TypeFlags.Instantiable | TypeFlags.Never)
		) &&
		!checker
			.getSignaturesOfType(actual, SignatureKind.Call)
			.some(sig => sig.getTypeParameters().length)
	);
}

// A polymorphic callback can be described by one of its instances only
// at a parameter where all its uses are calls at that same instance. Never
// use this rule on return values, escaping callbacks or shadowed bindings.
function directInstance(
	checker: Checker,
	binding: Identifier,
	type: Type,
	substitutions: Map<number, Type>,
	seen = new Set<Node>(),
	parameter = binding.parent
): Signature | undefined {
	if (
		!isParameterDeclaration(parameter) ||
		isParameterPropertyDeclaration(parameter, parameter.parent) ||
		parameter.dotDotDotToken ||
		parameter.initializer
	)
		return;
	if (seen.has(parameter.parent)) return;
	seen.add(parameter.parent);
	const calls = checker.getSignaturesOfType(type, SignatureKind.Call);
	if (calls.length !== 1 || !calls[0]!.getTypeParameters().length) return;
	const symbol = checker.getSymbolAtLocation(binding)?.id;
	if (symbol === undefined) return;
	let instance: Signature | undefined;
	let forwarded = false;
	let failed = false;
	function visit(node: Node) {
		if (failed || node === binding) return;
		if (
			isIdentifier(node) &&
			(node.text === 'arguments' || node.text === 'eval')
		) {
			failed = true;
			return;
		}
		if (isIdentifier(node) && node.text === binding.text) {
			const call = node.parent;
			if (
				!isCallExpression(call) ||
				forwarded ||
				checker.getSymbolAtLocation(node)?.id !== symbol
			) {
				failed = true;
				return;
			}
			// A nested function can introduce its own template parameters.
			let owner = call.parent;
			while (owner !== parameter.parent && !isFunctionLike(owner))
				owner = owner.parent;
			const resolved = checker.getResolvedSignature(call);
			if (owner !== parameter.parent || !resolved) {
				failed = true;
				return;
			}
			if (call.expression === node) {
				if (
					resolved.getTarget()?.id !== calls[0]!.id ||
					(instance && instance.id !== resolved.id)
				) {
					failed = true;
					return;
				}
				instance = resolved;
			} else {
				// Follow a single forwarding edge only through an immutable, directly
				// resolved arrow. TS must instantiate its formal to an equivalent type.
				const target = resolved.getTarget();
				const arrow = target?.declaration?.resolve();
				const index = call.arguments.findIndex(arg => arg === node);
				const formal = resolved.getParameters()[index];
				let callee = isIdentifier(call.expression)
					? checker.getSymbolAtLocation(call.expression)
					: undefined;
				if (callee && callee.flags & SymbolFlags.Alias)
					callee = checker.getAliasedSymbol(callee);
				const decl = arrow?.parent;
				if (
					instance ||
					call.arguments.some(isSpreadElement) ||
					!target ||
					!arrow ||
					!isArrowFunction(arrow) ||
					!decl ||
					!isVariableDeclaration(decl) ||
					decl.initializer !== arrow ||
					!constBindings(decl.parent.parent) ||
					!isSourceFile(decl.parent.parent.parent) ||
					callee?.declarations?.[0]?.resolve() !== decl ||
					!formal ||
					!sameCallback(
						checker,
						type,
						checker.getTypeOfSymbol(formal)
					)
				) {
					failed = true;
					return;
				}
				const name = arrow.parameters[index]?.name;
				const inner = target.getParameters()[index];
				const args = resolved.getTypeArguments();
				const params = target.getTypeParameters();
				if (
					!name ||
					!isIdentifier(name) ||
					!inner ||
					args.length !== params.length ||
					!args.length
				) {
					failed = true;
					return;
				}
				for (const [i, p] of params.entries())
					substitutions.set(ownerKey(p), args[i]!);
				forwarded = true;
				instance = directInstance(
					checker,
					name,
					checker.getTypeOfSymbol(inner),
					substitutions,
					seen
				);
				if (!instance) {
					failed = true;
					return;
				}
			}
		}
		node.forEachChild(visit);
	}
	parameter.parent.forEachChild(visit);
	return !failed ? instance : undefined;
}

// TypeScript can describe a cyclic graph even after inference has finished.
// Only an edge back to a type already being printed needs a forward reference.
type Method = [
	names: string[],
	params: string[],
	returns: string,
	receiver: string | null,
];
type CallablePlan = [Method, [string, string][]];
type RecordPlan = [
	readonly string[],
	[string, string, Method | null][],
	string[],
];

type DeclarationPlan =
	| [string, string, null, null]
	| [string, null, RecordPlan, null]
	| [string, null, null, CallablePlan];
function typePrinter(
	checker: Checker,
	source: SourceFile,
	typed: ReturnType<typeof typedFields> | undefined,
	moduleId: number,
	registry: ReturnType<typeof typeRegistry>,
	records: ReturnType<ReturnType<typeof recordGraph>['allocate']> | undefined
) {
	type RecursiveEdge = {
		id: number;
		name: string;
		// A single signature can use different nullish alternatives at each edge.
		bindings: Map<string, string>;
		path: Map<number, Type[]>;
	};
	const methods = new Map<string, Method>();
	function recursiveUnion(edge: RecursiveEdge, parts: readonly Type[]) {
		if (!parts.some(p => p.id === edge.id)) return;
		const alternatives = new Set<string>();
		for (const p of parts) {
			if (p.id === edge.id) continue;
			if (p.flags & TypeFlags.Null) alternatives.add('"null"');
			else if (p.flags & TypeFlags.Undefined)
				alternatives.add('"undefined"');
			else return;
		}
		if (!alternatives.size) return;
		const key = [...alternatives].sort().join(',');
		let name = edge.bindings.get(key);
		if (!name) {
			name = edge.name + '_'.repeat(edge.bindings.size);
			edge.bindings.set(key, name);
		}
		return name;
	}
	function methodKey(type: Type, templates: readonly string[]) {
		return (
			type.id +
			'|' +
			templates.join(',') +
			(memberBindings ? context : '')
		);
	}
	function growingCall(sig: Signature) {
		const decl = sig.declaration?.resolve();
		return decl && registry.calls.has(decl);
	}
	// A growing argument may be invisible to the call signature. In
	// particular all steps in a nullary self-call have the same shape.
	let nullaryLoop: string | undefined;
	let bindingCallRow = false;
	function opaqueCallable(type: Type) {
		if (!type.isUnionType()) return '!Function';
		return union([
			'!Function',
			...type
				.getTypes()
				.filter(t => t.flags & TypeFlags.Nullable)
				.map(t => scalar(t)!),
		]);
	}
	// A field cut must retain the surrounding row and sibling types.
	function fieldCut(field: TsSymbol, type: Type) {
		if (!registry.callFields.size) return;
		const decl =
			field.declarations?.length === 1 &&
			field.declarations[0]!.resolve();
		if (decl && registry.callFields.has(decl)) return opaqueCallable(type);
	}
	// Bind the whole argument row to the callable's own templates.
	// Rendering the row uses its open type and can refer back to this
	// same declaration at a different instantiation.
	function* callRow(
		type: Type,
		sig: Signature,
		pos: number,
		templates: readonly string[],
		enclosingNames: Map<number, string>
	): Render<string | undefined> {
		if (!registry.rows.size) return;
		const decl = sig.declaration?.resolve();
		const row = decl && registry.rows.get(decl)?.get(pos);
		if (!row) return;
		const symbol = type.isTypeReference()
			? type.getTarget().getSymbol()
			: type.getAliasSymbol();
		// A transparent alias may hide, reorder or wrap the owner arguments.
		// Render the instantiated wrapper normally in that case. Its recursive
		// member still names the original callable with concrete arguments.
		if (symbol?.id !== row.owner) return;
		const actual = type.isTypeReference()
			? checker.getTypeArguments(type)
			: type.getAliasTypeArguments();
		// An invocation supplies concrete arguments in place of the
		// declaration's local type parameters.
		let local: readonly Type[] = sig.getTypeParameters();
		if (!local.length && actual.length < row.names.length)
			local = sig.getTypeArguments();
		if (actual.length + local.length !== row.names.length) return;
		// Phantom slots would incorrectly distinguish structurally identical
		// instantiations. Keep only templates mentioned by the written slot.
		if (!row.used) {
			// Local parameters follow owner parameters. When names overlap,
			// the signature sees only the innermost binding. The recursive
			// method will get its own fresh name when its signature renders.
			const indices = new Map(row.names.map((n, i) => [n, i]));
			row.used = new Set();
			const pending = [row.syntax];
			while (pending.length) {
				const n = pending.pop()!;
				if (isIdentifier(n)) {
					const i = indices.get(n.text);
					if (i !== undefined) row.used.add(i);
				}
				n.forEachChild(c => {
					pending.push(c);
				});
			}
		}
		const used = row.used;
		let id = registry.rowNames.get(row);
		if (!id) {
			const name = alias();
			registry.rowNames.set(row, name);
			pending.push(() => {
				// Closure only substitutes T through named nested records.
				const previous = context;
				context += '|call-row:' + name;
				bindingCallRow = true;
				const slots = row.names.filter((_, i) => used.has(i));
				record(
					name,
					slots,
					members(checker.getNonNullableType(row.type), slots)
				);
				bindingCallRow = false;
				context = previous;
			});
			id = name;
		}
		const args: string[] = [];
		// In A<T> with <U>(p:{next:A<[T,U]>}), the U in [T,U] belongs
		// to this row, while next introduces its own fresh U.
		const names = localNames;
		localNames = enclosingNames;
		for (const [i, arg] of actual.entries())
			if (used.has(i)) args.push(yield [arg, templates]);
		localNames = names;
		for (const [i, arg] of local.entries())
			if (used.has(actual.length + i)) args.push(yield [arg, templates]);
		const value =
			'!' + id + (args.length ? '<' + args.join(', ') + '>' : '');
		return row.type.isUnionType()
			? union([
					...row.type
						.getTypes()
						.filter(t => t.flags & TypeFlags.Nullable)
						.map(t => scalar(t)!),
					value,
				])
			: value;
	}
	function callEdge(sig: Signature, position = 0, parameter?: Type) {
		const decl = sig.declaration?.resolve();
		if (!decl || !registry.calls.get(decl)?.has(position)) return;
		const result = parameter ?? checker.getReturnTypeOfSignature(sig);
		if (position || result.isUnionType()) return opaqueCallable(result);
		const next = checker.getSignaturesOfType(result, SignatureKind.Call);
		if (
			!sig.getParameters().length &&
			!sig.getThisParameter() &&
			!sig.getTypeParameters().length &&
			next.length === 1 &&
			next[0]!.declaration?.resolve() === sig.declaration?.resolve()
		) {
			if (!nullaryLoop) {
				nullaryLoop = alias();
				typedef(nullaryLoop, 'function(): ' + nullaryLoop);
			}
			return nullaryLoop;
		}
		// A changing argument has no fixed recursive function type.
		// The actual signature is reinstated at each invocation.
		return '!Function';
	}
	// A template may wrap itself in a fresh argument at each step.
	// Distinct argument declarations (or a finite descent through the
	// same generic wrapper) still have their own concrete fields.
	const expandingMapped = new Map<string, Type>();
	function mappedKey(target: Type, type: Type) {
		return [
			target.id,
			...type
				.getAliasTypeArguments()
				.map(t => (t.getAliasSymbol() ?? t.getSymbol())?.id ?? t.flags),
		].join(':');
	}
	const recovering = new Set<number>();
	const active = new Map<
		number | Node,
		{ alias?: string; bind?: () => string }
	>();
	const declarations = new Map<string, DeclarationPlan>();
	function typedef(id: string, body: string) {
		declarations.set(id, [id, body, null, null]);
	}
	const pending: Array<() => void> = [];
	const memo = new Map<string, string>();
	const lostTemplates = new Set<string>();
	const specialized = new Set<number>();
	const capturedTypes = new Set<number>();
	const callScopes = new WeakMap<
		readonly string[],
		readonly string[] | null
	>();
	function enter(
		child: readonly string[],
		parent: readonly string[],
		shadows: boolean
	) {
		callScopes.set(
			child,
			shadows || callScopes.get(parent) === null ? null : parent
		);
	}
	let substitutions: Map<number, Type> | undefined;
	let context = '';
	let memberBindings: Map<number, string> | undefined;
	const indexedMembers = new Map<number, string>();
	const indexedInputs = new Map<number, string>();
	let localNames = new Map<number, string>();
	// A fresh signature and the row it captures can share the same
	// declaration symbol. Its bound may still refer to the captured type.
	function localKey(type: Type) {
		return bindingCallRow ? type.id : ownerKey(type);
	}
	function templateName(type: Type) {
		return localNames.get(localKey(type)) ?? type.getSymbol()?.name;
	}
	function bindMethodTemplates(
		params: readonly Type[],
		enclosing: readonly string[]
	) {
		const assigned = new Set([
			...enclosing,
			...params.map(t => t.getSymbol()?.name),
		]);
		const prior = localNames;
		for (const p of params) {
			let name = p.getSymbol()?.name;
			if (!name || !enclosing.includes(name)) continue;
			while (assigned.has(name)) name += '_';
			assigned.add(name);
			if (localNames === prior) localNames = new Map(prior);
			localNames.set(localKey(p), name);
		}
		return () => {
			localNames = prior;
		};
	}
	const { shapes, ambient, structural, projections } = registry;

	// Repeated leaves can stay inline. A shared branch, however, can
	// duplicate the entire remaining graph at every level. Notice shared
	// children across different unions before rendering the first sibling.
	const sharedChildren = new Set<number>();
	const branches = new Set<number>();
	// Only follow references to completed data rows. Recapturing callback
	// or projection graphs can make Closure expand recursive signatures.
	const dataRows = new Set<string>();
	function noteBranches(parent: Type, types: readonly Type[]) {
		if (types.length < 2) return;
		const seen = new Set<number>();
		for (const t of types)
			for (const part of alternatives(t)) {
				if (!part.isObjectType()) continue;
				if (seen.has(part.id)) {
					sharedChildren.add(part.id);
					branches.add(parent.id);
				} else seen.add(part.id);
			}
	}
	const localClasses = new Set<string>();
	function canShare(value: string, templates: readonly string[]) {
		const words = value.match(/[\p{ID_Continue}$\p{Join_Control}]+/gu);
		return !words?.some(
			w =>
				templates.includes(w) ||
				localClasses.has(w) ||
				w.startsWith('__ccProjection$') ||
				w.startsWith('__ccChild')
		);
	}
	function closedMember(value: string, templates: readonly string[]) {
		// Generic record references may still receive projections at finish().
		return (
			!/!__ccType\$\d+\$\d+</.test(value) && canShare(value, templates)
		);
	}
	// A callback can occur in several positions of the enclosing signature.
	// Inline expansion doubles at each such edge. Reuse only identical
	// rendered types, after field layouts and type arguments are known.
	function shareCallbacks(
		params: string[],
		result: string,
		templates: readonly string[]
	) {
		if (!params.some(t => t.startsWith('function('))) return result;
		const siblings = new Map<string, string>();
		for (const value of [...params, result]) {
			if (!value.startsWith('function(')) continue;
			const prior = siblings.get(value);
			if (!prior) {
				siblings.set(value, value);
				continue;
			}
			if (prior !== value) continue;
			// Shared definitions have neither local class names nor the
			// enclosing signature's templates in scope.
			if (!canShare(value, templates)) continue;
			let id = structural.get(value);
			if (!id) {
				id = alias();
				structural.set(value, id);
				typedef(id, value);
			}
			siblings.set(value, id);
		}
		for (const [i, t] of params.entries()) params[i] = siblings.get(t) ?? t;
		return siblings.get(result) ?? result;
	}
	const projecting = new Map<string, Type>();
	const templateWrappers = new Set<number>();
	let defining = false;
	let detached = false;
	let extracting = false;
	let serial = 0;
	function alias() {
		let name: string;
		do {
			name = '__ccType$' + moduleId + '$' + serial++;
		} while (source.text.includes(name));
		return name;
	}
	function union(types: string[]) {
		const unique = [...new Set(types)];
		return unique.includes('?') || !unique.length
			? '?'
			: unique.length === 1
				? unique[0]!
				: '(' + unique.join('|') + ')';
	}
	// Closure's type transformation language can project a property of a
	// template argument at the call site. Register transformations on the
	// function that owns the parameter, even when a nested callback uses it.
	const owners = new Map<number, Map<string, string>>();
	// Closure transformations read emitted property names on the template
	// input. A function's return layout describes the selected value instead.
	const templateRows = new Map<number, RecordLayout>();
	const projectedFields = new Map<Map<string, string>, Set<string>>();
	let projectionId = 0;
	// Assignability alone permits {value:any} where {value:string} is
	// required. A concrete instantiation can still contain a number.
	// Check the parts tested by the guard, ignoring unrelated any fields.
	function provesGuard(
		source: Type,
		guard: Type,
		active = new Set<number>()
	): boolean {
		if (source.id === guard.id || guard.flags & TypeFlags.AnyOrUnknown)
			return true;
		if (source.isTypeParameter()) {
			const constraint = checker.getBaseConstraintOfType(source);
			if (!constraint || constraint.id === source.id) return false;
			return provesGuard(constraint, guard, active);
		}
		if (
			source.flags & TypeFlags.AnyOrUnknown ||
			!checker.isTypeAssignableTo(source, guard)
		)
			return false;
		if (source.isUnionType())
			return source.getTypes().every(t => provesGuard(t, guard, active));
		if (guard.isUnionType())
			return guard.getTypes().some(t => provesGuard(source, t, active));
		if (guard.isIntersectionType())
			return guard.getTypes().every(t => provesGuard(source, t, active));
		if (guard.flags & TypeFlags.Primitive)
			return !!(source.flags & TypeFlags.Primitive);
		if (!guard.isObjectType()) return false;
		// A recursive interface can produce a new type ID at each step.
		const declaration = guard.getAliasSymbol() ?? guard.getSymbol();
		const key = declaration ? -declaration.id : guard.id;
		if (active.has(key)) return false;
		const nested = new Set(active).add(key);
		if (checker.isArrayType(guard) && checker.isArrayType(source)) {
			const from = checker.getIndexTypeOfType(source, IndexKind.Number);
			const to = checker.getIndexTypeOfType(guard, IndexKind.Number);
			return !!from && !!to && provesGuard(from, to, nested);
		}
		if (
			checker.getIndexInfosOfType(guard).length ||
			checker.getSignaturesOfType(guard, SignatureKind.Call).length ||
			checker.getSignaturesOfType(guard, SignatureKind.Construct).length
		)
			return false;
		const fields = checker.getPropertiesOfType(guard);
		const expected = checker.getTypeOfSymbol(fields);
		return fields.every((field, i) => {
			const actual = checker.getTypeOfPropertyOfType(source, field.name);
			return actual && provesGuard(actual, expected[i]!, nested);
		});
	}
	// A distributed conditional tests each member independently. Only
	// translate guards with the same meaning after erasing TS literals.
	function requiredPublic(field: TsSymbol | undefined) {
		if (!field || field.flags & SymbolFlags.Optional) return false;
		return !field.declarations?.some(d => {
			const node = d.resolve();
			return (
				node &&
				(classMember(node) || isParameterDeclaration(node)) &&
				node.modifiers?.some(
					m =>
						m.kind === SyntaxKind.PrivateKeyword ||
						m.kind === SyntaxKind.ProtectedKeyword
				)
			);
		});
	}
	function conditional(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout
	): string | undefined {
		if (!type.isConditionalType() || defining || !owners.size) return;
		const check = type.getCheckType();
		if (!check.isTypeParameter()) return;
		const tags = owners.get(ownerKey(check));
		const name = templateName(check);
		if (!tags || !name || !templates.includes(name)) return;
		const guard = type.getExtendsType();
		const root = type.getRoot();
		if (root.inferTypeParameters.length) return;
		const assignable = checker.isTypeAssignableTo(check, guard);
		if (assignable && provesGuard(check, guard)) {
			const selected = type.getTrueType();
			// TS7 can know a tighter constraint for the entire conditional
			// than it exposes for an inner, still deferred conditional.
			const value = print(
				selected.isSubstitutionType()
					? selected.getBaseType()
					: selected,
				templates,
				layout
			);
			return value === '?' ? undefined : value;
		}
		if (!root.isDistributive) return;
		let variable = 'Member';
		while (templates.includes(variable)) variable += '_';
		const leaves = new Set<string>();
		const activeGuards = new Set<Node>();
		// Keep a wide guard shallow in Closure's expression parser.
		function either(tests: string[]) {
			while (tests.length > 1) {
				const next: string[] = [];
				for (let i = 0; i < tests.length; i += 2)
					next.push(
						i + 1 === tests.length
							? tests[i]!
							: `(${tests[i]} || ${tests[i + 1]})`
					);
				tests = next;
			}
			return tests[0]!;
		}
		function branch(t: Type, outcomes: Set<string>): string | undefined {
			function leaf(value: string) {
				outcomes.add(value);
				return value;
			}
			if (t.isSubstitutionType()) t = t.getBaseType();
			if (t.isTypeParameter()) {
				if (ownerKey(t) === ownerKey(check)) return leaf(variable);
				const other = templateName(t);
				if (other && owners.get(ownerKey(t)) === tags)
					return leaf(other);
			}
			if (t.flags & TypeFlags.Never) return leaf('none()');
			if (t.isIndexedAccessType()) {
				const expression = projection(t, templates, {
					check,
					variable,
				});
				if (expression) return leaf(expression);
				return;
			}
			if (t.isConditionalType()) {
				const input = t.getCheckType();
				if (
					!input.isTypeParameter() ||
					ownerKey(input) !== ownerKey(check)
				)
					return;
				// Every required property must match. A known mismatch is
				// decisive even when another path has an unknown value.
				let primitive: string | undefined;
				const mismatches: string[] = [],
					unknowns: string[] = [];
				const paths = [
					{
						test: t.getExtendsType(),
						source: input as Type,
						row: templateRows.get(ownerKey(input)),
						subject: variable,
						seen: new Set<number>(),
					},
				];
				for (const { test, source, subject, seen, row } of paths) {
					if (!test.isObjectType()) {
						if (
							!(
								test.flags &
								(TypeFlags.Number |
									TypeFlags.String |
									TypeFlags.Boolean |
									TypeFlags.BigInt |
									TypeFlags.ESSymbol |
									TypeFlags.Null |
									TypeFlags.Undefined)
							)
						)
							return;
						const target = JSON.stringify(print(test, templates));
						const match = `sub(${subject}, ${target})`;
						if (subject === variable) primitive = match;
						else {
							const unknown = `isUnknown(${subject})`;
							unknowns.push(unknown);
							mismatches.push(`(!${unknown} && !${match})`);
						}
						continue;
					}
					const symbol = test.getAliasSymbol() ?? test.getSymbol();
					const id = symbol ? -symbol.id : test.id;
					if (
						seen.has(id) ||
						checker.getIndexInfosOfType(test).length ||
						checker.getSignaturesOfType(test, SignatureKind.Call)
							.length ||
						checker.getSignaturesOfType(
							test,
							SignatureKind.Construct
						).length
					)
						return;
					const nested = new Set(seen).add(id);
					const fields = checker.getPropertiesOfType(test);
					if (!fields.length) return;
					for (const field of fields) {
						if (
							!requiredPublic(field) ||
							!requiredPublic(
								checker.getPropertyOfType(source, field.name)
							) ||
							!stringKey(test, field) ||
							field.name.includes('*/')
						)
							return;
						const actual = checker.getTypeOfPropertyOfType(
							source,
							field.name
						);
						if (!actual) return;
						paths.push({
							source: actual,
							row: row?.member(field.name),
							subject: `propType(${JSON.stringify(projectedName(source, field.name, row))}, ${subject})`,
							test: checker.getTypeOfSymbol(field),
							seen: nested,
						});
					}
				}
				const root = t.getRoot();
				const node = root.node.resolve();
				if (
					!node ||
					!root.isDistributive ||
					root.inferTypeParameters.length ||
					activeGuards.has(node)
				)
					return;
				activeGuards.add(node);
				const alternatives = new Set<string>();
				const yes = branch(t.getTrueType(), alternatives),
					no = branch(t.getFalseType(), alternatives);
				activeGuards.delete(node);
				if (!yes || !no) return;
				for (const choice of alternatives) outcomes.add(choice);
				if (primitive) return `cond(${primitive}, ${yes}, ${no})`;
				// Do not inline both subtrees again for every unknown path.
				if (alternatives.size === 1) return yes;
				const fallback = `union(${[...alternatives].join(', ')})`;
				return `cond(${either(mismatches)}, ${no}, cond(${either(unknowns)}, ${fallback}, ${yes}))`;
			}
			// typeExpr parses a closed Closure type. A template name in its
			// string would be resolved as a global, losing the outer binding.
			const value = print(t, templates, layout);
			if (
				value === '?' ||
				value.includes('__ccProjection$') ||
				templates.some(n =>
					value
						.match(/[\p{ID_Continue}$\p{Join_Control}]+/gu)
						?.includes(n)
				)
			)
				return;
			return leaf('typeExpr(' + JSON.stringify(value) + ')');
		}
		const expression = branch(type, leaves);
		if (!expression || leaves.size < 2) {
			if (!assignable) return;
			// Do not fall through to a base constraint computed using the
			// same permissive assignability check. Retain both alternatives.
			return union(
				[type.getTrueType(), type.getFalseType()]
					.filter(t => !(t.flags & TypeFlags.Never))
					.map(t => print(t, templates, layout))
			);
		}
		const fallback = `union(${[...leaves].join(', ')})`;
		return transform(
			tags,
			`mapunion(${name}, (${variable}) => cond(isUnknown(${variable}), ${fallback}, ${expression}))`
		);
	}
	function projectedName(source: Type, key: string, row?: RecordLayout) {
		if (row?.names?.has(key)) {
			const keys = projectedFields.get(row.names) ?? new Set<string>();
			keys.add(key);
			projectedFields.set(row.names, keys);
		}
		const field = checker.getPropertyOfType(source, key);
		return (field && typed?.field(field)) ?? row?.names?.get(key) ?? key;
	}
	function projection(
		current: Type,
		templates: readonly string[],
		member?: { check: Type; variable: string }
	) {
		if (defining || !templates.length || !owners.size) return;
		const path: { keys: string[] | null; source: Type }[] = [];
		while (current.isIndexedAccessType()) {
			const key = current.getIndexType();
			const obj = current.getObjectType();
			if (key.flags & TypeFlags.Number) {
				const bound = checker.getBaseConstraintOfType(obj);
				if (
					!bound ||
					!alternatives(bound).every(
						t => checker.isArrayType(t) || t.isTupleType()
					)
				)
					return;
				path.push({ keys: null, source: obj });
			} else {
				const names: string[] = [];
				for (const part of alternatives(key)) {
					if (
						!part.isStringLiteralType() ||
						part.value.includes('*/')
					)
						return;
					names.push(part.value);
				}
				if (!names.length) return;
				path.push({ keys: names, source: obj });
			}
			current = obj;
		}
		if (current.isSubstitutionType()) current = current.getBaseType();
		if (!current.isTypeParameter()) return;
		const tags = owners.get(ownerKey(current));
		const name = templateName(current);
		if (!path.length || !tags || !name || !templates.includes(name)) return;
		if (member && ownerKey(current) !== ownerKey(member.check)) return;
		let expression = member?.variable ?? name;
		// Bind the result of each union step once, so a path made of
		// several key unions does not duplicate the preceding expression.
		if (path.some(({ keys }) => !keys || keys.length > 1)) {
			// A second input may carry a wider indexed type than an
			// initializer would imply. Never constrain it from the first.
			const owner = current
				.getSymbol()
				?.declarations?.[0]?.resolve()?.parent;
			if (
				!owner ||
				!isSignatureDeclaration(owner) ||
				owner.parameters.some(p =>
					active.has(checker.getTypeAtLocation(p.name).id)
				)
			)
				return;
		}
		let row = templateRows.get(ownerKey(current));
		for (const [i, { keys, source }] of path.reverse().entries()) {
			let slot = 'Part' + i;
			while (templates.includes(slot) || slot === member?.variable)
				slot += '_';
			if (!keys) {
				row = row?.element();
				// Only built-in arrays bind their element at template position zero.
				expression = `mapunion(${expression},(${slot})=>cond(isTemplatized(${slot}),cond(eq(rawTypeOf(${slot}),'Array') || eq(rawTypeOf(${slot}),'ReadonlyArray'),templateTypeOf(${slot},0),unknown()),unknown()))`;
				continue;
			}
			// propType accepts a single receiver. Even one key can have
			// several receivers when T is inferred from multiple arguments.
			const distribute = !member || i > 0;
			const receiver = distribute ? slot : expression;
			const fields = keys.map(
				key =>
					'propType(' +
					JSON.stringify(projectedName(source, key, row)) +
					', ' +
					receiver +
					')'
			);
			const selected =
				fields.length === 1
					? fields[0]!
					: 'union(' + fields.join(', ') + ')';
			row = keys.length === 1 ? row?.member(keys[0]!) : undefined;
			expression = distribute
				? `mapunion(${expression}, (${slot}) => ${selected})`
				: selected;
		}
		return member ? expression : transform(tags, expression);
	}
	// Optional fields of completely unknown type impose no useful field
	// type on a structural parameter, but the receiver is still inferable.
	function inferredReceiver(type: Type, templates: readonly string[]) {
		const parts = type.isIntersectionType() ? type.getTypes() : [type];
		const param = parts.find(t => t.isTypeParameter());
		if (!param) return;
		for (const t of parts) {
			if (t === param) continue;
			if (!t.isObjectType()) return;
			const properties = checker.getPropertiesOfType(t);
			if (
				checker.getIndexInfosOfType(t).length ||
				checker.getSignaturesOfType(t, SignatureKind.Call).length ||
				checker.getSignaturesOfType(t, SignatureKind.Construct)
					.length ||
				!properties.length ||
				!properties.every(
					p =>
						p.flags & SymbolFlags.Optional &&
						checker.getTypeOfSymbol(p).flags &
							TypeFlags.AnyOrUnknown
				)
			)
				return;
		}
		const tags = owners.get(ownerKey(param));
		const name = templateName(param);
		if (name && tags && templates.includes(name)) return { name, tags };
	}
	// Closure can project the remaining fields of an inferred record at
	// the call site. Distribute over unions before asking for each record.
	// A primitive or unknown input cannot supply a record to maprecord.
	function omit(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout
	) {
		const [target, keys] = type.getAliasTypeArguments();
		if (!target || !keys) return;
		const binding = inferredReceiver(target, templates);
		if (!binding) return;
		const parts = keys.isUnionType() ? keys.getTypes() : [keys];
		const local = (base: string) => {
			while (templates.includes(base)) base += '_';
			return base;
		};
		const item = local('Item'),
			key = local('Key'),
			value = local('Value');
		let condition = `record({[${key}]:${value}})`;
		for (const part of parts) {
			if (!part.isStringLiteralType() && !part.isNumberLiteralType())
				return;
			const property = String(part.value);
			const field = checker.getPropertyOfType(target, property);
			const name =
				(field && typed?.field(field)) ??
				layout?.names?.get(property) ??
				property;
			// Type transformations live inside a JavaScript comment.
			if (name.includes('*/')) return;
			const literal = JSON.stringify(name);
			condition = `cond(streq(${key},${literal}),none(),${condition})`;
		}
		const name = binding.name;
		const mapped = `maprecord(record(${item}),(${key},${value})=>${condition})`;
		const project = `cond(sub(${item},'Object'),${mapped},'Object')`;
		return transform(
			binding.tags,
			`cond(isUnknown(${name}),'Object',mapunion(${name},(${item})=>${project}))`
		);
	}
	// An extracted record can refer to itself before the printer reaches a
	// projected field. Forward the projection through every record referring
	// to it, including mutually recursive records and cached union references.
	const generatedProjections = new Map<
		string,
		{ tags: Map<string, string>; expression: string }
	>();
	const projectedRecords = new Set<string>();
	function transform(tags: Map<string, string>, expression: string) {
		let symbol = tags.get(expression);
		if (!symbol) {
			do {
				symbol = '__ccProjection$' + projectionId++;
			} while (source.text.includes(symbol));
			tags.set(expression, symbol);
			generatedProjections.set(symbol, { tags, expression });
		}
		return symbol;
	}
	// A parameterless method returning a homogeneous array or dictionary
	// can bind the dependent element rather than the whole function. Other
	// methods may return records over that very same TS projection.
	function resultElement(type: Type) {
		const calls = checker.getSignaturesOfType(type, SignatureKind.Call);
		const call = calls[0];
		if (
			!call ||
			calls.length !== 1 ||
			call.getThisParameter() ||
			call.getTypeParameters().length ||
			call.getParameters().length
		)
			return;
		return projectedElement(call);
	}
	function projectedElement(call: Signature) {
		const result = checker.getReturnTypeOfSignature(call);
		if (
			!checker.isArrayType(result) &&
			!(
				result.isMappedType() &&
				!checker.getPropertiesOfType(result).length
			)
		)
			return;
		const indices = checker.getIndexInfosOfType(result);
		const first = indices[0]?.valueType;
		if (first && indices.every(i => i.valueType.id === first.id))
			return first;
	}
	// A method-local K extends keyof T can range over every key of T.
	// At an instantiated receiver, TS can provide the value union for T[K].
	function indexedOwner(type: Type) {
		if (!type.isIndexedAccessType()) return;
		const key = type.getIndexType();
		const bound = key.isTypeParameter() ? key.getConstraint() : undefined;
		if (!bound?.isIndexType()) return;
		// An enclosing K may select one particular key, independently of
		// the method's key parameter on the same record.
		const parent = key.getSymbol()?.declarations?.[0]?.resolve()?.parent;
		if (
			!parent ||
			(!isMethodSignatureDeclaration(parent) &&
				!isMethodDeclaration(parent))
		)
			return;
		const owner = type.getObjectType();
		if (owner.isTypeParameter() && bound.getTarget().id === owner.id)
			return owner.id;
	}
	function alternatives(type: Type) {
		return type.isUnionType() ? type.getTypes() : [type];
	}
	function indexedInput(
		type: Type,
		sig?: Signature,
		render?: (type: Type, layout?: RecordLayout) => string,
		row?: RecordLayout
	): string | undefined {
		if (!indexedInputs.size) return;
		if (render && type.isUnionType()) {
			const parts = type.getTypes();
			if (!parts.some(t => indexedInput(t, sig))) return;
			return union(
				parts.map(t => indexedInput(t, sig) ?? render(t, row))
			);
		}
		if (!type.isIndexedAccessType()) return;
		const key = type.getIndexType();
		if (sig?.getTypeParameters().some(p => p.id === key.id)) return;
		const owner = indexedOwner(type);
		return owner === undefined ? undefined : indexedInputs.get(owner);
	}
	// Closure compares record arguments invariantly. Infer a callback's
	// conditional member from its parameter instead of forcing every
	// instantiation to supply the union of all branches.
	function callbackMembers(
		sig: Signature,
		names: string[],
		outer: readonly string[],
		collisions: Map<number, string>
	) {
		const local = new Set<number>();
		for (const t of sig.getTypeParameters()) {
			const name = collisions.get(localKey(t)) ?? templateName(t);
			if (name && names.includes(name)) local.add(t.id);
		}
		let bindings = memberBindings;
		for (const row of checker.getTypeOfSymbol(sig.getParameters())) {
			if (
				!row.isTypeReference() ||
				!row.getTarget().isClassOrInterface() ||
				libraryName(row) ||
				!checker.getTypeArguments(row).some(t => local.has(t.id))
			)
				continue;
			for (const field of checker.getTypeOfSymbol(
				checker.getPropertiesOfType(row)
			)) {
				if (
					!field.isConditionalType() ||
					!local.has(field.getCheckType().id) ||
					bindings?.has(field.id) ||
					!checker.getBaseConstraintOfType(field)?.isUnionType()
				)
					continue;
				if (bindings === memberBindings)
					bindings = new Map(memberBindings);
				let name = '__ccSlot$' + names.length;
				while (names.includes(name) || outer.includes(name))
					name += '_';
				names.push(name);
				bindings!.set(field.id, name);
			}
		}
		return bindings;
	}
	// A record reached while rendering a formal parameter carries
	// the caller's non-nullable argument. Keep its binding on the result
	// even when the input was nested inside a callback or another record.
	function inferredSlot(
		type: Type,
		param: Type,
		slot: string,
		templates: readonly string[],
		element?: Type
	) {
		if (defining || !templates.includes(templateName(param) ?? '')) return;
		const tags = owners.get(ownerKey(param));
		if (!tags) return;
		// An outer wrapper and its returned iterator share the instantiated
		// yield type but have different record ids and slot numbers.
		const key = element
			? 'slot:member:' + element.id
			: 'slot:' + type.id + ':' + slot;
		if (tags.has(key)) return tags.get(key);
		const owner = param.getSymbol()?.declarations?.[0]?.resolve()?.parent;
		if (
			owner &&
			isSignatureDeclaration(owner) &&
			owner.parameters.some(p =>
				active.has(checker.getTypeAtLocation(p.name).id)
			)
		)
			return transform(tags, key);
	}
	function readMember(type: Type, key: MemberSlot) {
		if (typeof key === 'string')
			return checker.getTypeOfPropertyOfType(type, key);
		if (typeof key === 'number')
			return checker.getIndexInfosOfType(type)[key]?.valueType;
		if ('iterator' in key) {
			let receiver = type;
			for (const name of key.via ?? []) {
				const child = iteratorReceiver(
					checker.getTypeOfPropertyOfType(receiver, name)
				);
				if (!child) return;
				receiver = child;
			}
			return iterators(checker.getPropertiesOfType(receiver)).find(
				base => base.name === key.iterator
			)?.args[0];
		}
		if ('nonNull' in key) {
			const args = type.isTypeReference()
				? checker.getTypeArguments(type)
				: type.getAliasTypeArguments();
			const arg = args[key.nonNull];
			return arg && checker.getNonNullableType(arg);
		}
		const field = checker.getTypeOfPropertyOfType(type, key.field);
		if (!field) return;
		if ('element' in key) return resultElement(field);
		const signature = checker.getSignaturesOfType(
			field,
			SignatureKind.Call
		)[key.signature];
		if (!signature) return;
		const param = signature.getParameters()[key.position];
		const value =
			key.position === -1
				? checker.getReturnTypeOfSignature(signature)
				: param && checker.getTypeOfSymbol(param);
		if (!key.input || !value?.isIndexedAccessType()) return value;
		const owner = value.getObjectType();
		if (owner.isTypeParameter())
			return indexedInput(value) ? value : undefined;
		// A union is safe for reading any key, but a callback selected for
		// one key need not accept every other key's value.
		const fields = checker.getTypeOfSymbol(
			checker.getPropertiesOfType(owner)
		);
		const indices = checker.getIndexInfosOfType(owner);
		const first = fields[0] ?? indices[0]?.valueType;
		if (
			first &&
			fields.every(t => t.id === first.id) &&
			indices.every(i => i.valueType.id === first.id)
		)
			return value;
	}
	// A checker type graph can be much deeper than the source syntax. Suspend
	// each parent until its child has rendered, retaining the active aliases,
	// template bindings and field layouts of ordinary depth-first traversal.
	type Request = [
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout,
	];
	type Render<T> = Generator<Request, T, string>;
	function render<T>(root: Render<T>): T {
		const stack: Render<string>[] = [];
		let result = root.next();
		while (!result.done) {
			stack.push(printStep(...result.value));
			let value = '';
			while (stack.length) {
				const child = stack[stack.length - 1]!.next(value);
				if (child.done) {
					stack.pop();
					value = child.value;
				} else {
					stack.push(printStep(...child.value));
				}
			}
			result = root.next(value);
		}
		return result.value;
	}
	function print(...args: Request): string {
		return render(printStep(...args));
	}
	function* printStep(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout
	): Render<string> {
		// A conditional member can also be the result of a generic
		// forwarder. Reuse the slot inferred from its receiver.
		if (!defining && type.isConditionalType()) {
			const input = type.getCheckType();
			if (
				input.isTypeParameter() &&
				templates.includes(templateName(input) ?? '')
			) {
				const capture = owners
					.get(ownerKey(input))
					?.get('slot:member:' + type.id);
				if (capture) return capture;
			}
		}
		const valueType = scalar(type);
		if (valueType) return valueType;
		if (type.flags & TypeFlags.NonPrimitive) return '!Object';
		if (type.flags & (TypeFlags.AnyOrUnknown | TypeFlags.Never)) return '?';
		if (substitutions?.size && type.isTypeParameter()) {
			const replacement = substitutions.get(ownerKey(type));
			if (replacement) return print(replacement, templates, layout);
		}
		const boundMember = memberBindings?.get(type.id);
		if (boundMember && templates.includes(boundMember)) return boundMember;
		if (indexedMembers.size && type.isIndexedAccessType()) {
			const owner = indexedOwner(type);
			const slot = owner && indexedMembers.get(owner);
			if (slot && templates.includes(slot)) return slot;
		}
		const contextFree = !layout;
		const key =
			type.id +
			(extracting
				? '|extracted|'
				: defining || detached
					? '|shared|'
					: '|') +
			templates.join(',') +
			context +
			(localNames.size ? '|' + [...localNames.entries()].join(';') : '');
		const cached = contextFree
			? (memo.get(key) ??
				(!context && !templates.length
					? ambient.get(type.id)
					: undefined))
			: undefined;
		if (cached) return cached;
		// Polymorphic methods can yield a fresh instantiation of themselves
		// through a conditional or mapped return type. Their declaration stays
		// stable even when each instantiation has a different checker id.
		const declaration =
			type.isObjectType() && !type.isTypeReference()
				? type.getSymbol()?.declarations?.[0]?.resolve()
				: undefined;
		const identity =
			declaration &&
			(isMethodSignatureDeclaration(declaration) ||
				isMethodDeclaration(declaration)) &&
			declaration.typeParameters?.length
				? declaration
				: type.id;
		const seen = active.get(identity);
		if (seen?.bind) return seen.bind();
		// A method returning a structural record may occur again in the
		// record itself. Tie that cycle through the return record so Closure
		// can check the second call instead of erasing a cyclic typedef.
		if (
			seen &&
			memberBindings?.size &&
			!recovering.has(type.id) &&
			(type.getSymbol()?.flags ?? 0) & SymbolFlags.Method
		) {
			const calls = checker.getSignaturesOfType(type, SignatureKind.Call);
			const sig = calls[0];
			if (
				sig &&
				calls.length === 1 &&
				!sig.getTypeParameters().length &&
				active.get(checker.getReturnTypeOfSignature(sig).id)?.bind
			) {
				recovering.add(type.id);
				const method = describe(type, templates, layout);
				recovering.delete(type.id);
				return method;
			}
		}
		if (seen) return (seen.alias ??= alias());
		const entry: { alias?: string } = {};
		active.set(identity, entry);
		let value = yield* describeStep(type, templates, layout);
		active.delete(identity);

		// Keep a shared graph for ambient records. Schema libraries often have
		// thousands of paths to the same shape, including through unions.
		const free = templates.length
			? [
					...new Set(
						value.match(/[\p{ID_Continue}$\p{Join_Control}]+/gu)
					),
				].filter(
					name =>
						templates.includes(name) ||
						/^__ccProjection\$\d+$/.test(name)
				)
			: [];
		if (entry.alias && free.length) {
			const id = entry.alias;
			// @typedef cannot bind a template. Recursive structural types can
			// instead tie the knot with an explicitly parameterized record.
			if (value.startsWith('{')) {
				const ref = '!' + id + '<' + free.join(', ') + '>';
				active.set(identity, { alias: id });
				const fields = members(type, templates, layout);
				active.delete(identity);
				record(
					id,
					free,
					fields.map(
						([name, t]) =>
							[
								name,
								t.replace(/__ccType\$\d+\$\d+/g, key =>
									key === id ? ref : key
								),
							] as const
					)
				);
				value = ref;
			} else {
				// Keep the instantiated signature inline. Only its recursive
				// edge needs a standalone definition with the type bounds.
				pending.push(() => {
					typedef(id, print(type, [], layout));
				});
			}
			entry.alias = undefined;
		}
		const reusable =
			(value.startsWith('{') ||
				value.startsWith('(') ||
				value.startsWith('function(')) &&
			(defining ||
				(type.getAliasSymbol() ?? type.getSymbol())?.declarations?.some(
					d => d.resolve()?.getSourceFile().isDeclarationFile
				)) &&
			!free.length;
		const sharedBranch =
			sharedChildren.has(type.id) &&
			branches.has(type.id) &&
			!free.length &&
			(value.startsWith('{') || value.startsWith('(')) &&
			canShare(value, templates);
		if ((reusable || sharedBranch) && !entry.alias) {
			const prior = structural.get(value);
			if (prior) value = prior;
			else {
				entry.alias = alias();
				structural.set(value, entry.alias);
			}
		}
		if (entry.alias) {
			typedef(entry.alias, value);
			value = entry.alias;
		}
		if (contextFree) memo.set(key, value);
		if (reusable && contextFree && !templates.length && !context)
			ambient.set(type.id, value);
		return value;
	}
	function* restElement(
		type: Type,
		templates: readonly string[],
		row?: RecordLayout
	): Render<string> {
		const element = checker.getIndexTypeOfType(type, IndexKind.Number);
		return element ? yield [element, templates, row] : '?';
	}
	function rest(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout
	) {
		return '...' + render(restElement(type, templates, layout?.element()));
	}
	function tupleUnionLength(type: Type) {
		if (!type.isUnionType()) return;
		let arity: number | undefined;
		for (const member of type.getTypes()) {
			if (!member.isTupleType()) return;
			const flags = member.getTarget().elementFlags;
			arity ??= flags.length;
			if (
				flags.length !== arity ||
				flags.some(flag => flag !== ElementFlags.Required)
			)
				return;
		}
		return arity;
	}
	// A callback type has no JavaScript rest binding to preserve. Closure
	// can therefore check its fixed tuple positions individually. Only a
	// variable-length suffix has to share one variadic element type.
	function* callbackRest(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout
	): Render<string[]> {
		// Closure cannot correlate alternatives across arguments. With fixed,
		// equal arity, each position can still exclude unrelated element types.
		const arity = tupleUnionLength(type);
		const params: string[] = [];
		const row = layout?.element();
		if (arity !== undefined) {
			for (let i = 0; i < arity; i++) {
				const element = checker.getTypeOfPropertyOfType(
					type,
					String(i)
				);
				params.push(element ? yield [element, templates, row] : '?');
			}
			return params;
		}
		if (!type.isTypeReference() || !type.isTupleType())
			return ['...' + (yield* restElement(type, templates, row))];
		const flags = type.getTarget().elementFlags;
		const args = checker.getTypeArguments(type);

		for (const [i, flag] of flags.entries()) {
			if (flag & ElementFlags.Variable) {
				const tail: string[] = [];
				for (let j = i; j < args.length; j++) {
					const t = args[j]!;
					tail.push(
						flags[j]! & ElementFlags.Variadic
							? yield* restElement(t, templates, row)
							: yield [t, templates, row]
					);
				}
				params.push('...' + union(tail));
				break;
			}
			params.push(
				(yield [args[i]!, templates, row]) +
					(flag & ElementFlags.Optional ? '=' : '')
			);
		}
		return params;
	}
	// TS uses T & {} to remove nullish values. Checking only undefined
	// distributes T & ({} | null) into (T & {}) | (T & null).
	// An unconstrained T can still be a primitive in both cases.
	function narrowedTemplate(type: Type, templates: readonly string[]) {
		if (!owners.size) return;
		if (type.isUnionType()) {
			if (
				type.getTypes().length !== 2 ||
				!type.getTypes().every(t => t.isIntersectionType())
			)
				return;
			const origin = type.getOrigin();
			if (!origin) return;
			type = origin;
		}
		if (!type.isIntersectionType()) return;
		const parts = type.getTypes();
		if (parts.length !== 2) return;
		const param = parts.find(t => t.isTypeParameter());
		if (!param || checker.getBaseConstraintOfType(param)) return;
		const tags = owners.get(ownerKey(param));
		if (!tags) return;
		const name = templateName(param);
		if (!name || !templates.includes(name)) return;
		const filter = parts.find(t => t !== param)!;
		const values = filter.isUnionType() ? filter.getTypes() : [filter];
		const remaining = values.filter(t => !(t.flags & TypeFlags.Nullable));
		const empty = remaining[0];
		if (
			remaining.length !== 1 ||
			!empty?.isObjectType() ||
			!(empty.objectFlags & ObjectFlags.Anonymous) ||
			checker.getPropertiesOfType(empty).length ||
			checker.getIndexInfosOfType(empty).length ||
			checker.getSignaturesOfType(empty, SignatureKind.Call).length ||
			checker.getSignaturesOfType(empty, SignatureKind.Construct).length
		)
			return;
		// A parameter printed as !Object (including NonNullable<T>) cannot
		// bind T. Only project from a direct input or a callback result.
		const owner = param.getSymbol()?.declarations?.[0]?.resolve()?.parent;
		if (!owner || !isSignatureDeclaration(owner)) return;
		const binds = (input: Type) =>
			(input.isUnionType() ? input.getTypes() : [input]).some(
				t => t.isTypeParameter() && ownerKey(t) === ownerKey(param)
			);
		if (
			!owner.parameters.some(p => {
				const input = checker.getTypeAtLocation(p.name);
				if (binds(input)) return true;
				const calls = checker.getSignaturesOfType(
					input,
					SignatureKind.Call
				);
				return (
					calls.length === 1 &&
					binds(checker.getReturnTypeOfSignature(calls[0]!))
				);
			})
		)
			return;
		let item = 'Member';
		while (templates.includes(item)) item += '_';
		const drop = [];
		if (!values.some(t => t.flags & TypeFlags.Null))
			drop.push(`eq(${item}, 'null')`);
		if (!values.some(t => t.flags & TypeFlags.Undefined))
			drop.push(`eq(${item}, 'undefined')`);
		if (!drop.length) return;
		return transform(
			tags,
			`mapunion(${name}, (${item}) => cond(${drop.join(' || ')}, none(), ${item}))`
		);
	}
	// Named tuple aliases can be arbitrarily deep without nesting the source
	// syntax. Traverse their array spine without growing the JS call stack.
	function arrayShape(type: Type) {
		if (!type.isTypeReference()) return;
		if (type.isTupleType())
			return {
				readonly: type.getTarget().readonly,
				// The numeric index includes optional and rest elements and
				// deduplicates homogeneous tuples.
				element: checker.getIndexTypeOfType(type, IndexKind.Number),
			};
		const name = libraryName(type);
		if (name === 'Array' || name === 'ReadonlyArray')
			return {
				readonly: name === 'ReadonlyArray',
				element: checker.getTypeArguments(type)[0],
			};
	}
	// Closure erases a recursive field inside an inline record literal.
	function recursiveLink(value: string, templates: readonly string[]) {
		if (!canShare(value, templates)) return value;
		const link = alias();
		typedef(link, value);
		return link;
	}
	// For L<T> = [T, L<T[]>], represent even steps by P = Array<T | Array<P>>
	// and odd steps by Array<P>. Check the declared element union: a concrete
	// input could hide extra alternatives. With readonly R and growth G,
	// bind the odd step P = R<G<T> | R<P>>. This keeps both alternatives
	// visible to callbacks that receive the child as an array element.
	function* growingLink(
		type: Type,
		part: Type,
		templates: readonly string[],
		layout?: RecordLayout
	): Render<string | undefined> {
		const symbol = type.getAliasSymbol();
		if (!symbol || symbol.id !== part.getAliasSymbol()?.id) return;
		const base = checker.getDeclaredTypeOfSymbol(symbol);
		const [param, ...rest] = base.getAliasTypeArguments();
		if (!param?.isTypeParameter()) return;
		const shape = arrayShape(base);
		if (!shape?.element?.isUnionType()) return;
		const members = shape.element.getTypes();
		if (members.length !== 2 || !members.some(t => t.id === param.id))
			return;
		const next = members.find(t => t.getAliasSymbol()?.id === symbol.id);
		const args = next?.getAliasTypeArguments();
		const arg = args?.[0];
		if (!arg || rest.some((p, i) => p.id !== args?.[i + 1]?.id)) return;
		const prefix = shape.readonly ? '!ReadonlyArray<' : '!Array<';
		// A field of the form T | U retains U at every step and adds
		// the preceding record. Keep that recurrence on a structural
		// record: Closure erases a typedef's self-reference inside a field.
		// ReadonlyArray callbacks require the exact next head rather than
		// the union of all subsequent heads.
		if (
			!shape.readonly &&
			!arg.isTypeReference() &&
			wrapperFields(arg, checker)
		) {
			const fields = checker.getPropertiesOfType(arg);
			const field = fields[0];
			if (
				fields.length !== 1 ||
				!field ||
				field.flags & SymbolFlags.Optional
			)
				return;
			const value = checker.getTypeOfSymbol(field);
			if (
				!value.isUnionType() ||
				!value.getTypes().some(t => t.id === param.id) ||
				!value
					.getTypes()
					.every(
						t =>
							t.id === param.id ||
							rest.some(p => p.id === t.id) ||
							!!scalar(t)
					)
			)
				return;
			const actual = part.getAliasTypeArguments()[0];
			const property =
				actual && checker.getPropertyOfType(actual, field.name);
			if (!property) return;
			const row = layout?.element();
			const key =
				typed?.field(property) ??
				row?.names?.get(property.name) ??
				literalName(property) ??
				recordName(property);
			const payload = yield [
				checker.getTypeOfSymbol(property),
				templates,
				row?.member(property.name),
			];
			if (payload === '?' || !canShare(payload, templates)) return;
			const cache = 'record-link:' + JSON.stringify([key, payload]);
			let item = structural.get(cache);
			if (!item) {
				const id = alias();
				record(id, [], [[key, union([payload, '!' + id])]]);
				// The element union is recursive. A direct typedef for the
				// array itself erases both alternatives in Closure.
				item = alias();
				structural.set(cache, item);
				typedef(item, '(!' + id + '|' + prefix + item + '>)');
			}
			return prefix + item + '>';
		}
		if (rest.length) return;
		const growth = arg && libraryName(arg);
		if (
			!arg?.isTypeReference() ||
			!(
				growth === 'Array' ||
				(shape.readonly && growth === 'ReadonlyArray')
			) ||
			checker.getTypeArguments(arg)[0]?.id !== param.id
		)
			return;
		const item = yield [
			type.getAliasTypeArguments()[0]!,
			templates,
			layout,
		];
		if (item === '?' || !canShare(item, templates)) return;
		const head = shape.readonly ? '!' + growth + '<' + item + '>' : item;
		const key = 'alternating:' + prefix + head;
		let id = structural.get(key);
		if (!id) {
			id = alias();
			structural.set(key, id);
			typedef(id, prefix + '(' + head + '|' + prefix + id + '>)>');
		}
		return shape.readonly ? id : prefix + id + '>';
	}
	const cuts = new Map<number, () => string>();
	function* arrayType(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout
	): Render<string | undefined> {
		let shape = arrayShape(type);
		if (!shape) return;
		const wrappers: string[] = [];
		const path = new Set<number>();
		let value = '?';
		while (shape) {
			if (cuts.has(type.id)) {
				value = cuts.get(type.id)!();
				break;
			}
			path.add(type.id);
			wrappers.push(shape.readonly ? '!ReadonlyArray<' : '!Array<');
			if (!shape.element) break;
			const graph = expandingArrayEdge(type, checker);
			const nodes = graph?.nodes;
			if (nodes) {
				// Compute field layouts from the root, then print children
				// before their parents. Only growing back edges need a wildcard.
				const rows = new Map([[nodes[0]!, layout?.element()]]);
				for (const node of nodes)
					for (const child of node.edges.values())
						if (child !== null)
							rows.set(nodes[child]!, rows.get(node)?.element());
				const rendered: string[] = [];
				for (let i = nodes.length - 1; i >= 0; i--) {
					const node = nodes[i]!;
					const current = arrayShape(node.type)!;
					const element = current.element!;
					const parts = element.isUnionType()
						? element.getTypes()
						: [element];
					const values: string[] = [];
					for (const part of parts) {
						const child = node.edges.get(part.id);
						if (child === undefined)
							values.push(
								yield [part, templates, rows.get(node)]
							);
						else if (child !== null) values.push(rendered[child]!);
						else if (graph?.cuts) {
							let id: string | undefined;
							// The link carries the branch. Each added slot can also
							// carry the previous payload, which excludes the link.
							const step = variadicSteps.get(node.type);
							const prior = Array.from(graph.prior ?? []);
							const closes =
								step &&
								(!step.input ||
									(!templates.length &&
										prior.length &&
										prior.every(
											t =>
												t.isTupleType() &&
												!cuts.has(t.id) &&
												!graph.payloads.has(t)
										)));
							const fallback = current.readonly
								? '!ReadonlyArray<?>'
								: '!Array<?>';
							const back = () =>
								closes ? (id ??= alias()) : fallback;
							for (const t of graph.cuts) cuts.set(t.id, back);
							try {
								const wrapper = yield [
									part,
									templates,
									rows.get(node),
								];
								values.push(wrapper);
								if (id) {
									const members: string[] = [];
									// Bind the payload only while computing the recursive
									// union. Individual reads retain their exact tuple type.
									const saved = context;
									const input = prior.length
										? alias()
										: undefined;
									if (input) {
										context += '|' + input;
										for (const t of prior)
											cuts.set(t.id, () => input);
									}
									try {
										for (const payload of graph.payloads) {
											const member = yield [
												payload,
												templates,
												rows.get(node),
											];
											members.push(
												input && member.includes(input)
													? recursiveLink(
															member,
															templates
														)
													: member
											);
										}
									} finally {
										for (const t of prior)
											cuts.delete(t.id);
										context = saved;
									}
									if (input) {
										const payloads = union(members);
										const readonly = prior.some(
											t =>
												t.isTupleType() &&
												t.getTarget().readonly
										);
										typedef(
											input,
											(readonly
												? '!ReadonlyArray<'
												: '!Array<') +
												(canShare(payloads, templates)
													? payloads
													: '?') +
												'>'
										);
									}
									members.push(
										wrapper.startsWith('{')
											? recursiveLink(wrapper, templates)
											: wrapper
									);
									const elements = union(members);
									const body = canShare(elements, templates)
										? (current.readonly
												? '!ReadonlyArray<'
												: '!Array<') +
											elements +
											'>'
										: fallback;
									typedef(id, body);
								}
							} finally {
								for (const t of graph.cuts) cuts.delete(t.id);
							}
						} else
							values.push(
								(yield* growingLink(
									node.type,
									part,
									templates,
									rows.get(node)
								)) ??
									(arrayShape(part)!.readonly
										? '!ReadonlyArray<?>'
										: '!Array<?>')
							);
					}
					value = union(values);
					rendered[i] =
						(current.readonly ? '!ReadonlyArray<' : '!Array<') +
						value +
						'>';
				}
				break;
			}
			type = shape.element;
			layout = layout?.element();
			// Return to print for cycles, template bindings, and generic
			// aliases with their own instantiation and memoization context.
			shape =
				path.has(type.id) ||
				type.getAliasTypeArguments().length ||
				active.has(type.id) ||
				memberBindings?.has(type.id)
					? undefined
					: arrayShape(type);
			if (!shape) value = yield [type, templates, layout];
		}
		return wrappers.join('') + value + '>'.repeat(wrappers.length);
	}
	function describe(...args: Parameters<typeof describeStep>): string {
		return render(describeStep(...args));
	}
	// When an array is tested against a primitive, every further array
	// layer selects the same false branch. Bind that row to its changing
	// payload so recursive reads retain their type at every step.
	const growingRows = new Map<string, string>();
	type Links = [
		id: string,
		edges: [
			field: string,
			layers: boolean[],
			destination: number,
			nullish: string[],
		][],
	];
	const changingSiblings = new Set<Node>();
	const arrayGraphs = new Map<string, Links[]>();
	const cycles: [owner: string | null, chain: Links[]][] = [];
	// With an array argument a primitive guard always selects the
	// same branch. The declared owners form a finite graph even
	// when each application wraps the input in another array.
	// Collect outermost first. recordInput checks for recursive aliases
	// before we walk the finite path to the parameter.
	function arrayLayers(arg: Type | undefined, input: Type) {
		if (!arg) return;
		const leaf = recordInput(arg, checker, true)?.input;
		if (!leaf || ownerKey(leaf) !== ownerKey(input)) return;
		const layers: boolean[] = [];
		let type = arg;
		while (type.id !== leaf.id) {
			const shape = !type.isTupleType() && arrayShape(type);
			if (!shape || !shape.element) return;
			layers.push(shape.readonly);
			type = shape.element;
		}
		return layers.length ? layers : undefined;
	}
	function arrayLink(value: Type, input: Type) {
		const nullish = new Set<string>();
		function single(type: Type) {
			let selected: Type | undefined;
			for (const t of type.isUnionType() ? type.getTypes() : [type]) {
				if (t.flags & TypeFlags.Undefined) nullish.add('undefined');
				else if (t.flags & TypeFlags.Null) nullish.add('null');
				else if (selected) return;
				else selected = t;
			}
			return selected;
		}
		const test = single(value);
		if (
			!test?.isConditionalType() ||
			!test.getCheckType().isTypeParameter() ||
			ownerKey(test.getCheckType()) !== ownerKey(input) ||
			!scalar(test.getExtendsType())
		)
			return;
		const result = single(test.getFalseType());
		if (!result) return;
		const args = result.isTypeReference()
			? checker.getTypeArguments(result)
			: result.getAliasTypeArguments();
		const layers = args.length === 1 && arrayLayers(args[0], input);
		if (!layers) return;
		const symbol = result.getAliasSymbol();
		const next = result.isTypeReference()
			? result.getTarget()
			: symbol && checker.getDeclaredTypeOfSymbol(symbol);
		if (next?.isObjectType()) return { next, layers, nullish };
	}
	function arrayCycle(
		target: Type,
		key: string,
		owner: string,
		rendered: string,
		layout?: RecordLayout
	) {
		const ids = new Map<number, number>();
		const todo: [Type, RecordLayout | undefined][] = [];
		function enqueue(type: Type, row?: RecordLayout) {
			const index = ids.get(type.id);
			if (index !== undefined) return index;
			ids.set(type.id, todo.length);
			return todo.push([type, row]) - 1;
		}
		enqueue(target, layout);
		const siblings: Node[] = [];
		const readonlyInputs = new Set<number>();
		const writableInputs = new Set<number>();
		const nodes: {
			declare: (id: string) => void;
			edges: Links[1];
			element: boolean;
			mixed: () => boolean;
		}[] = [];
		let entry: Links[1][number] | undefined;
		for (const [current, row] of todo) {
			const params = current.isClassOrInterface()
				? current.getTypeParameters()
				: current.getAliasTypeArguments();
			const input = params[0];
			const parameter = input?.getSymbol()?.name;
			if (
				params.length !== 1 ||
				!input?.isTypeParameter() ||
				!parameter ||
				checker.getIndexInfosOfType(current).length ||
				checker.getSignaturesOfType(current, SignatureKind.Call)
					.length ||
				checker.getSignaturesOfType(current, SignatureKind.Construct)
					.length
			)
				return;
			const fields = checker.getPropertiesOfType(current);
			// On entry the current argument is an array. A second template
			// carries its element independently of the number of new layers.
			const slots = new Map<MemberSlot, string>();
			const mutable: string[] = [];
			const rowIndex = nodes.length;
			const element =
				parameter === '__ccElement' ? '__ccElement_' : '__ccElement';
			const other: TsSymbol[] = [];
			const edges: Links[1] = [];
			const types = checker.getTypeOfSymbol(fields);
			for (const [i, prop] of fields.entries()) {
				const link = arrayLink(types[i]!, input);
				if (!link) {
					const kind = arrayElementMember(
						types[i]!,
						ownerKey(input),
						checker
					);
					if (kind === 'mutable') mutable.push(prop.name);
					if (kind)
						slots.set(
							prop.name,
							kind === 'constrained' ? '?' : element
						);
					const test = conditionalMember(types[i]!);
					if (
						kind === 'constrained' ||
						kind === 'mutable' ||
						(test &&
							scalar(test.getTrueType()) &&
							scalar(test.getFalseType()))
					)
						for (const decl of prop.declarations ?? []) {
							const field = decl.resolve();
							if (field) siblings.push(field);
						}
					other.push(prop);
					continue;
				}
				if (!stringKey(current, prop)) return;
				if (prop.flags & SymbolFlags.Optional)
					link.nullish.add('undefined');
				const name =
					typed?.field(prop) ??
					row?.names?.get(prop.name) ??
					literalName(prop) ??
					recordName(prop);
				const edge: Links[1][number] = [
					recordKey(name),
					link.layers,
					enqueue(link.next, row?.member(prop.name)),
					[...link.nullish],
				];
				(link.layers[0] ? readonlyInputs : writableInputs).add(edge[2]);
				if (current === target && prop.name === key) entry = edge;
				edges.push(edge);
			}
			if (!edges.length) return;
			nodes.push({
				edges,
				element: !!slots.size,
				mixed() {
					return (
						!!mutable.length &&
						readonlyInputs.has(rowIndex) &&
						writableInputs.has(rowIndex)
					);
				},
				declare(id) {
					// Keep a separate binding only when both kinds of edge
					// enter this row. A readonly edge cannot match a mutable pattern.
					const names = slots.size
						? [parameter, element]
						: [parameter];
					if (readonlyInputs.has(rowIndex) && mutable.length) {
						const slot = writableInputs.has(rowIndex)
							? parameter === '__ccMutable'
								? '__ccMutable_'
								: '__ccMutable'
							: '?';
						if (slot !== '?') names.push(slot);
						for (const name of mutable) slots.set(name, slot);
					}
					record(
						id,
						names,
						members(current, names, row, other, slots)
					);
				},
			});
		}
		if (!entry) return;
		for (const field of siblings) changingSiblings.add(field);
		const cache = JSON.stringify([owner, nodes.map(n => n.edges)]);
		let links = arrayGraphs.get(cache);
		if (!links) {
			links = nodes.map(({ declare, edges }): Links => {
				const id = alias();
				pending.push(() => declare(id));
				return [id, edges];
			});
			cycles.push([null, links]);
			arrayGraphs.set(cache, links);
		}
		const [, layers, to, nullish] = entry;
		function wrap(layers: boolean[]) {
			const prefix = layers
				.map(ro => (ro ? '!ReadonlyArray<' : '!Array<'))
				.join('');
			return prefix + rendered + '>'.repeat(layers.length);
		}
		let element = nodes[to]!.element ? ', ' + wrap(layers.slice(1)) : '';
		if (nodes[to]!.mixed()) element += layers[0] ? ', ?' : element;
		return union([
			...nullish,
			'!' + links[to]![0] + '<' + wrap(layers) + element + '>',
		]);
	}
	function arrayBranch(
		target: Type,
		key: MemberSlot,
		owner: string,
		arg: Type,
		rendered: string,
		layout?: RecordLayout
	) {
		if (typeof key !== 'string' || !arrayShape(arg)) return;
		const cycle = arrayCycle(target, key, owner, rendered, layout);
		if (cycle) return cycle;
		const conditional = readMember(target, key);
		if (
			!conditional?.isConditionalType() ||
			!scalar(conditional.getExtendsType())
		)
			return;
		const param = conditional.getCheckType();
		const parameters = target.isClassOrInterface()
			? target.getTypeParameters()
			: target.getAliasTypeArguments();
		if (
			!param.isTypeParameter() ||
			!parameters[0] ||
			ownerKey(param) !== ownerKey(parameters[0])
		)
			return;
		layout = layout?.member(key);
		const branch = conditional.getFalseType();
		if (
			!branch.isObjectType() ||
			!((branch.getSymbol()?.flags ?? 0) & SymbolFlags.TypeLiteral) ||
			checker.getIndexInfosOfType(branch).length
		)
			return;
		const props = checker.getPropertiesOfType(branch);
		const types = checker.getTypeOfSymbol(props);
		const rows: [string, string][] = [];
		const next: Links[1] = [];
		for (const [index, prop] of props.entries()) {
			if (prop.flags & SymbolFlags.Optional || !stringKey(branch, prop))
				return;
			const name =
				typed?.field(prop) ??
				layout?.names?.get(prop.name) ??
				literalName(prop) ??
				recordName(prop);
			const value = types[index]!;
			if (value.id === param.id) {
				rows.push([name, 'T']);
				continue;
			}
			const simple = scalar(value);
			if (simple) {
				rows.push([name, simple]);
				continue;
			}
			const ref = value.isTypeReference()
				? value.getTarget().id === target.id
				: !!target.getAliasSymbol() &&
					value.getAliasSymbol()?.id === target.getAliasSymbol()?.id;
			if (!ref) return;
			const [input] = value.isTypeReference()
				? checker.getTypeArguments(value)
				: value.getAliasTypeArguments();
			const layers = arrayLayers(input, param);
			if (!layers) return;
			next.push([recordKey(name), layers, 0, []]);
		}
		if (!next.length) return;
		const cache = JSON.stringify([owner, rows, next]);
		let id = growingRows.get(cache);
		if (!id) {
			id = alias();
			growingRows.set(cache, id);
			record(id, ['T'], rows);
			cycles.push([owner, [[id, next]]]);
		}
		return '!' + id + '<' + rendered + '>';
	}
	function* describeStep(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout,
		instance?: Signature | { construct: Signature },
		child?: RecursiveEdge,
		callResult?: string,
		callArgs?: ReadonlyMap<number, Type>
	): Render<string> {
		if (type.isTypeParameter()) {
			const name = templateName(type);
			if (name && templates.includes(name)) {
				if (
					layout &&
					owners.has(ownerKey(type)) &&
					!templateRows.has(ownerKey(type))
				)
					templateRows.set(ownerKey(type), layout);
				return name;
			}
		}
		if (type.isUnionType()) {
			const parts: string[] = [];
			for (const t of type.getTypes())
				if (!(t.flags & TypeFlags.Never))
					parts.push(yield [t, templates, layout]);
			return union(parts);
		}
		// NoInfer<T> restricts TypeScript inference at call sites. Its
		// underlying value still has type T, even when T has no bound.
		if (
			type.isSubstitutionType() &&
			type.getConstraint().flags & TypeFlags.Unknown
		)
			return yield [type.getBaseType(), templates, layout];
		if (type.isIndexedAccessType() || type.isConditionalType()) {
			const projected = type.isConditionalType()
				? conditional(type, templates, layout)
				: projection(type, templates);
			if (projected) return projected;
		}
		if (type.flags & TypeFlags.Instantiable) {
			const bound = checker.getBaseConstraintOfType(type);
			if (bound && bound.id !== type.id)
				return yield [bound, templates, layout];
			const param = filteredTemplate(type);
			if (param) return yield [param, templates, layout];
			return '?';
		}
		if (type.isTypeReference()) {
			const array = yield* arrayType(type, templates, layout);
			if (array) return array;
			const ref = libraryName(type);
			if (
				ref &&
				/^(?:(?:Uint|Int|Float|BigInt|BigUint)(?:8|16|32|64)(?:Clamped)?Array|DataView)$/.test(
					ref
				)
			)
				return '!' + ref;
			const name =
				ref === 'IteratorObject' ||
				ref === 'ArrayIterator' ||
				ref === 'MapIterator' ||
				ref === 'SetIterator' ||
				ref === 'StringIterator'
					? 'Iterator'
					: ref === 'AsyncIteratorObject'
						? 'AsyncIterator'
						: ref;
			if (
				name &&
				[
					'Promise',
					'Set',
					'ReadonlySet',
					'Map',
					'ReadonlyMap',
					'WeakMap',
					'WeakSet',
					'Iterable',
					'Iterator',
					'Generator',
					'AsyncIterable',
					'AsyncIterator',
					'AsyncGenerator',
					'ArrayLike',
					'PromiseLike',
				].includes(name)
			) {
				const args: string[] = [];
				for (const [index, t] of checker
					.getTypeArguments(type)
					.entries()) {
					const row = [
						'Set',
						'ReadonlySet',
						'WeakSet',
						'Iterable',
						'ArrayLike',
					].includes(name)
						? layout?.element()
						: name === 'Promise' || name === 'PromiseLike'
							? layout?.fulfilled()
							: layout?.mapArgument(index);
					args.push(yield [t, templates, row]);
				}
				const target =
					name === 'PromiseLike'
						? 'IThenable'
						: name === 'ArrayLike'
							? 'IArrayLike'
							: name;
				return (
					'!' +
					target +
					(args.length ? '<' + args.join(', ') + '>' : '')
				);
			}
		}
		if (type.isIntersectionType()) {
			const primitive = type
				.getTypes()
				.find(
					t =>
						t.flags & TypeFlags.Primitive ||
						checker.isArrayType(t) ||
						checker.isTupleType(t)
				);
			if (primitive) return yield [primitive, templates, layout];
			// An intersection can repeat a base already implemented by the
			// derived type. Expanding both creates a second, structurally
			// recursive copy of the same methods in Closure's subtype checker.
			const inferred = inferredReceiver(type, templates);
			if (inferred) return inferred.name;
			const parts = type.getTypes();
			const exact = parts.find(
				part =>
					part.isTypeReference() &&
					part.getTarget().isClassOrInterface() &&
					parts.every(
						other =>
							other.id === part.id ||
							checker.isTypeAssignableTo(part, other)
					)
			);
			if (exact) return yield [exact, templates, layout];
		}
		if (type.isObjectType() || type.isIntersectionType()) {
			const symbol = type.getSymbol();
			const declaration = symbol?.declarations?.[0]?.resolve();
			if (
				declaration &&
				isClassDeclaration(declaration) &&
				declaration.parent === source &&
				!defining &&
				!detached &&
				declaration.name &&
				type.isTypeReference()
			) {
				localClasses.add(declaration.name.text);
				const args: string[] = [];
				for (const arg of checker.getTypeArguments(type))
					args.push(yield [arg, templates]);
				return (
					'!' +
					declaration.name.text +
					(args.length ? '<' + args.join(', ') + '>' : '')
				);
			}
			if (
				declaration &&
				symbol &&
				/[/\\]lib\.[^/\\]+\.d\.ts$/.test(
					declaration.getSourceFile().fileName
				) &&
				isInterfaceDeclaration(declaration) &&
				declaration.parent.kind === SyntaxKind.SourceFile &&
				!declaration.typeParameters?.length &&
				/^[A-Z]\w*$/.test(symbol.name)
			) {
				// TypeScript's lib declares constructor interfaces separately. Closure
				// describes the value through typeof and only exposes named instances
				// for globals. Pure interfaces are translated structurally below.
				if (
					symbol.name.endsWith('Constructor') &&
					checker.getSignaturesOfType(type, SignatureKind.Construct)
						.length
				)
					return (
						'typeof ' + symbol.name.slice(0, -'Constructor'.length)
					);
				if (symbol.flags & SymbolFlags.Value) return '!' + symbol.name;
			}
			const calls =
				instance && 'construct' in instance
					? []
					: instance
						? [instance]
						: checker.getSignaturesOfType(type, SignatureKind.Call);
			const signatures =
				instance && 'construct' in instance
					? [instance.construct]
					: calls.length
						? calls
						: checker.getSignaturesOfType(
								type,
								SignatureKind.Construct
							);
			if (signatures.length) {
				const optional = defining
					? optionalOverload(checker, calls)
					: undefined;
				const steps = signatures.map(
					// Suspend each signature while its parameter or return types render.
					function* (sig): Render<string> {
						const parameters = sig.getParameters();
						const collisions = new Map<number, string>();
						// A constructor can bind its own T under an unrelated Outer<T>.
						// Keep its unbound slots local, just as for callbacks.
						const names = sig.getTypeParameters().length
							? sig.getTypeParameters().flatMap(t => {
									let name = t.getSymbol()?.name;
									// Do not bind a callback-local parameter to an unrelated ambient
									// template of the same spelling, even after TS alias substitution.
									if (name && templates.includes(name)) {
										const taken = new Set([
											...templates,
											...sig
												.getTypeParameters()
												.map(v => v.getSymbol()?.name),
											...collisions.values(),
										]);
										while (taken.has(name)) name += '_';
										collisions.set(localKey(t), name);
									}
									const bound =
										checker.getBaseConstraintOfType(t);
									return name &&
										(!bound ||
											bound.flags &
												TypeFlags.AnyOrUnknown)
										? [name]
										: [];
								})
							: [];
						// Closure drops required arguments following optional ones. A
						// required tuple element makes every earlier slot positional.
						const last =
							sig.hasRestParameter &&
							parameters.length > 1 &&
							parameters.at(-1);
						const tail = last && checker.getTypeOfSymbol(last);
						const required =
							tail &&
							(tail.isTupleType()
								? tail.getTarget().elementFlags[0] ===
									ElementFlags.Required
								: !!tupleUnionLength(tail));
						type Parts = {
							params: string[];
							returns: string;
							self: string | undefined;
						};
						const render = function* (
							scope: readonly string[],
							parent?: RecursiveEdge
						): Render<Parts> {
							const saved = localNames;
							if (collisions.size)
								localNames = new Map([...saved, ...collisions]);
							const nested = (
								t: Type,
								row?: RecordLayout
							): string => {
								const self = child ?? parent;
								if (self && t.isUnionType()) {
									const name = recursiveUnion(
										self,
										t.getTypes()
									);
									if (name) return name;
								}
								if (self && t.isObjectType()) {
									const symbol =
										t.getAliasSymbol() ?? t.getSymbol();
									const edge = symbol ? -symbol.id : t.id;
									const ancestors = self.path.get(edge) ?? [];
									const prior = ancestors.at(-1);
									// Permit nested uses of a wrapper while its arguments shrink.
									// Check the whole active path too: descends also accepts equal arguments.
									if (
										prior &&
										(ancestors.some(n => n.id === t.id) ||
											!descends(t, prior))
									)
										return print(t, scope, row);
									const calls = checker.getSignaturesOfType(
										t,
										SignatureKind.Call
									);
									if (
										calls.length === 1 &&
										!calls[0]!.getTypeParameters().length
									) {
										ancestors.push(t);
										self.path.set(edge, ancestors);
										const result = describe(
											t,
											scope,
											row,
											calls[0],
											self
										);
										ancestors.pop();
										return result;
									}
								}
								return print(t, scope, row);
							};

							function* next(
								t: Type,
								row?: RecordLayout
							): Render<string> {
								return child || parent
									? nested(t, row)
									: yield [t, scope, row];
							}
							const params: string[] = [];
							for (const [i, p] of parameters.entries()) {
								const parameter =
									callArgs?.get(i) ??
									checker.getTypeOfSymbol(p);
								const node = p.declarations?.[0]?.resolve();
								const row =
									(node &&
									isParameterDeclaration(node) &&
									isMethodDeclaration(node.parent)
										? records?.fields(node)
										: undefined) ?? layout?.argument(i);
								if (
									sig.hasRestParameter &&
									i === parameters.length - 1
								) {
									params.push(
										...(yield* callbackRest(
											parameter,
											scope,
											row
										))
									);
									continue;
								}
								const t =
									(yield* callRow(
										type,
										sig,
										i + 1,
										scope,
										saved
									)) ??
									(callResult
										? undefined
										: callEdge(sig, i + 1, parameter)) ??
									indexedInput(parameter, sig, nested, row) ??
									(yield* next(parameter, row));
								// A positional default also accepts explicit undefined when
								// a resolved signature replaces the declaration at a call.
								const initialized =
									node &&
									isParameterDeclaration(node) &&
									node.initializer;
								if (
									required ||
									(initialized &&
										!checker.isOptionalParameter(node))
								) {
									params.push(
										initialized
											? union(['undefined', t])
											: t
									);
									continue;
								}
								const optional =
									p.flags & SymbolFlags.Optional ||
									(node &&
										isParameterDeclaration(node) &&
										(node.questionToken ||
											(node.initializer &&
												checker.isOptionalParameter(
													node
												))));
								params.push(optional ? t + '=' : t);
							}
							const receiver = sig.getThisParameter();
							const self = receiver
								? (yield* next(
										checker.getTypeOfSymbol(receiver)
									)).replace(/^!/, '')
								: undefined;
							const returns =
								callResult ??
								(yield* callRow(type, sig, 0, scope, saved)) ??
								callEdge(sig) ??
								(yield* next(
									checker.getReturnTypeOfSignature(sig),
									layout?.result()
								));
							localNames = saved;
							return { params, returns, self };
						};
						// Closure's function type syntax has no place to bind a local
						// template. A reference to a named signature retains the
						// relationship between generic inputs and outputs.
						if (calls.length && names.length) {
							// Rolldown can rename module-local classes. A shared
							// declaration must carry their structural shape.
							const previous = detached;
							detached = true;
							const priorMembers = memberBindings;
							memberBindings = callbackMembers(
								sig,
								names,
								templates,
								collisions
							);
							const scope = [...names, ...templates];
							let { params, returns, self } =
								yield* render(scope);
							const tokens = (fields: Parts) =>
								new Set(
									[
										...fields.params,
										fields.returns,
										fields.self ?? '',
									]
										.join(' ')
										.match(
											/[\p{ID_Continue}$\p{Join_Control}]+/gu
										)
								);
							let words = tokens({ params, returns, self });
							const cyclic = () =>
								Array.from(active.values()).some(
									entry =>
										entry.alias && words.has(entry.alias)
								);
							// A direct recursive typeof overflows Closure's TypeValidator.
							// Resolve a nullable edge lazily, including inside a continuation.
							let recursive: Map<string, string> | undefined;
							if (calls.length === 1 && cyclic()) {
								let name = '__ccChild';
								while (
									[...scope, ...words].some(n =>
										n.startsWith(name)
									) ||
									source.text.includes(name)
								)
									name += '_';
								const bindings = new Map<string, string>();
								const candidate = yield* render(scope, {
									path: new Map(),
									bindings,
									id: type.id,
									name,
								});
								const retry = tokens(candidate);
								if (
									bindings.size &&
									[...bindings.values()].every(n =>
										retry.has(n)
									)
								) {
									({ params, returns, self } = candidate);
									words = retry;
									recursive = bindings;
								}
							}
							memberBindings = priorMembers;
							detached = previous;
							const fields = [
								...params,
								returns,
								self ?? '',
							].join(' ');
							const captured = templates.some(
								t => !names.includes(t) && words.has(t)
							);
							if (
								(!captured ||
									((defining || extracting) &&
										(calls.length === 1 ||
											sig === optional))) &&
								!fields.includes('__ccProjection$') &&
								!(recursive && captured) &&
								!cyclic()
							) {
								if (
									sig === optional &&
									!params.at(-1)!.endsWith('=')
								)
									params[params.length - 1] += '=';
								const method: Method = [
									names,
									params,
									returns,
									self ?? null,
								];
								if (captured || sig === optional) {
									// Keep the surrounding record's template arguments in scope.
									methods.set(
										methodKey(type, templates),
										method
									);
								} else {
									// Include the ordered recursive alternatives in the interning key.
									const plan: CallablePlan = [
										method,
										recursive ? [...recursive] : [],
									];
									const key =
										'callable:' + JSON.stringify(plan);
									const prior = structural.get(key);
									if (prior) return 'typeof ' + prior;
									const id = alias();
									structural.set(key, id);
									declarations.set(id, [
										id,
										null,
										null,
										plan,
									]);
									return 'typeof ' + id;
								}
							}
							if (names.some(n => words.has(n))) {
								capturedTypes.add(type.id);
								lostTemplates.add(methodKey(type, templates));
							}
						}
						const {
							params,
							returns: result,
							self,
						} = yield* render(templates);
						const returns = shareCallbacks(
							params,
							result,
							templates
						);
						if (self) params.unshift('this:' + self);
						if (!calls.length)
							params.unshift('new:' + returns.replace(/^!/, ''));
						return (
							'function(' +
							params.join(',') +
							')' +
							(calls.length ? ': ' + returns : '')
						);
					}
				);
				const rendered: string[] = [];
				for (const step of steps) rendered.push(yield* step);
				return union(rendered);
			}
			// A generic method can instantiate a fresh receiver on every visit.
			// Describe the declaration once with its own template parameters so that
			// these references stay finite without erasing distinct type arguments.
			const aliasSymbol = type.getAliasSymbol();
			const aliasDeclaration = aliasSymbol?.declarations
				?.map(d => d.resolve())
				.find(d => d && isTypeAliasDeclaration(d));
			const genericAlias =
				(type.isIntersectionType() ||
					(aliasSymbol && expandingRecord(type, checker))) &&
				aliasDeclaration &&
				isTypeAliasDeclaration(aliasDeclaration) &&
				aliasDeclaration.typeParameters?.length;
			const target = genericAlias
				? checker.getDeclaredTypeOfSymbol(aliasSymbol!)
				: type.isTypeReference() &&
						type.getTarget().isClassOrInterface()
					? type.getTarget()
					: undefined;
			// A mapped intersection may lose the declaration's index signature
			// and gain named fields only after substitution. Use the closed row
			// until a recursive wrapper stops descending.
			const key =
				genericAlias &&
				type.isIntersectionType() &&
				target &&
				type.getTypes().some(part => part.isMappedType())
					? mappedKey(target, type)
					: undefined;
			const prior = key ? expandingMapped.get(key) : undefined;
			const mapped =
				key &&
				type.isIntersectionType() &&
				target &&
				(!prior || descends(type, prior, true)) &&
				checker.getIndexInfosOfType(target).length &&
				!checker.getIndexInfosOfType(type).length &&
				!checker
					.getPropertiesOfType(type)
					.some(p => p.flags & SymbolFlags.Method) &&
				checker
					.getPropertiesOfType(type)
					.some(p => !checker.getTypeOfPropertyOfType(target, p.name))
					? key
					: undefined;
			if (target && !mapped) {
				const names = genericAlias
					? aliasDeclaration.typeParameters!.map(t => t.name.text)
					: target.isClassOrInterface()
						? target
								.getTypeParameters()
								.map(t => t.getSymbol()!.name)
						: [];
				const ambientInterface =
					target.isClassOrInterface() &&
					declaration &&
					isInterfaceDeclaration(declaration) &&
					declaration.getSourceFile().isDeclarationFile;
				if (
					(names.length ||
						declaration?.getSourceFile().isDeclarationFile) &&
					(shapes.has(target.id) ||
						(ambientInterface &&
							declaration.heritageClauses?.length) ||
						checker.getPropertiesOfType(target).length ||
						expandingRecord(type, checker))
				) {
					const slots = memberTemplates(
						target,
						names,
						!!ambientInterface
					);
					let id = shapes.get(target.id);
					if (!id) {
						id = alias();
						shapes.set(target.id, id);

						pending.push(() => {
							// Use Closure record inheritance when all bases are themselves
							// representable as records. Expanding inherited fields separately in
							// every subtype can make the checker walk a quadratic number of edges.
							const bases = ambientInterface
								? checker.getBaseTypes(target)
								: [];
							const inherited = [
								...new Set(
									bases.map(base => print(base, names))
								),
							];
							const extend =
								inherited.length &&
								inherited.every(name =>
									name.startsWith('!__ccType$')
								);
							const own = extend ? ownMembers(target) : undefined;
							const scope = [
								...names,
								...new Set(slots.values()),
							];
							const fields = members(
								target,
								scope,
								undefined,
								own,
								slots
							);
							record(id!, scope, fields, [
								...(extend ? inherited : []),
								...iterationParents(
									iterators(
										own ??
											checker.getPropertiesOfType(target)
									),
									scope,
									undefined,
									slots
								),
								...indexParent(target, scope, undefined, slots),
							]);
						});
					}
					const actual = type.isTypeReference()
						? checker.getTypeArguments(type)
						: type.getAliasTypeArguments();
					const args: string[] = [];
					for (const t of actual) {
						// Closure leaves T unbound inside an inline {entry:T}
						// argument. A named generic record substitutes it at reads.
						if (templates.length) {
							const origin = recordInput(t, checker);
							if (origin)
								for (const id of origin.rows)
									templateWrappers.add(id);
						}
						args.push(yield [t, templates]);
					}
					const emitted = slots.size ? new Set<string>() : undefined;
					for (const [key, slot] of slots) {
						if (emitted?.has(slot)) continue;
						emitted?.add(slot);
						// A branching cycle would otherwise unroll every ordering of
						// its slots before the same member is seen twice.
						if (
							slots.size > 1 &&
							actual.length === 1 &&
							typeof key === 'string' &&
							arrayShape(actual[0]!)
						) {
							const branch = arrayCycle(
								target,
								key,
								id!,
								args[0]!,
								layout
							);
							if (branch) {
								args.push(branch);
								continue;
							}
						}
						const field = readMember(type, key);
						if (!field || active.has(field.id)) {
							args.push('?');
							continue;
						}
						if (
							field.isConditionalType() &&
							checker
								.getBaseConstraintOfType(field)
								?.isUnionType()
						) {
							const param = field.getCheckType();
							if (param.isTypeParameter()) {
								const projected = inferredSlot(
									type,
									param,
									slot,
									templates,
									field
								);
								if (projected) {
									args.push(projected);
									continue;
								}
							}
						}
						if (typeof key === 'object' && 'iterator' in key) {
							const param = key.positions
								.map(i => actual[i])
								.find(t => t?.isTypeParameter());
							const projection =
								param?.isTypeParameter() &&
								inferredSlot(
									type,
									param,
									slot,
									templates,
									field
								);
							if (projection) {
								args.push(projection);
								continue;
							}
						}
						// An open NonNullable<T> still has no concrete
						// instantiation. Printing !Object there would reject
						// forwarding a record with a primitive member.
						if (typeof key === 'object' && 'nonNull' in key) {
							const arg = actual[key.nonNull];
							// NonNullable of an indexed or conditional projection still
							// depends on the call's inferred types. Compose its source
							// expression rather than referring to another TTL variable.
							const projected = generatedProjections.get(
								args[key.nonNull]!
							);
							if (
								projected &&
								!projected.expression.startsWith('slot:')
							) {
								let item = 'Member';
								while (templates.includes(item)) item += '_';
								args.push(
									transform(
										projected.tags,
										`mapunion(${projected.expression}, (${item}) => cond(eq(${item}, 'null') || eq(${item}, 'undefined'), none(), ${item}))`
									)
								);
								continue;
							}
							if (arg?.isTypeParameter()) {
								const own = memberBindings?.get(field.id);
								const ref =
									own && templates.includes(own)
										? own
										: undefined;
								args.push(
									ref ??
										inferredSlot(
											type,
											arg,
											slot,
											templates
										) ??
										narrowedTemplate(field, templates) ??
										(yield [arg, templates])
								);
								continue;
							}
						}
						// Fresh type IDs can recur through the same member. A
						// strictly smaller argument is a finite descent. A transition to
						// canonical primitive types is finite too, even when a
						// conditional swaps string and number on alternate steps.
						// Exclude literal types, which can grow at each step.
						const edge = target.id + ':' + slot;
						const prior = projecting.get(edge);
						if (
							prior &&
							!descends(type, prior) &&
							!actual.every(
								t =>
									t.flags &
									(TypeFlags.String |
										TypeFlags.Number |
										TypeFlags.Boolean |
										TypeFlags.BigInt |
										TypeFlags.Null |
										TypeFlags.Undefined)
							)
						) {
							const row =
								actual.length === 1 && slots.size === 1
									? arrayBranch(
											target,
											key,
											id!,
											actual[0]!,
											args[0]!,
											layout
										)
									: undefined;
							args.push(row ?? '?');
							continue;
						}
						projecting.set(edge, type);
						const input =
							typeof key === 'object' &&
							'input' in key &&
							indexedInput(field);
						args.push(input || (yield [field, templates]));
						if (prior) projecting.set(edge, prior);
						else projecting.delete(edge);
					}
					return (
						'!' +
						id +
						(args.length ? '<' + args.join(', ') + '>' : '')
					);
				}
			}
			// Quoted names that cannot occur inside a Closure record type need
			// a standalone declaration. Bind the recursive reference before
			// rendering members so a nested union cannot cache a bare alias.
			const symbols = checker.getPropertiesOfType(type);
			const indexed =
				symbols.length && checker.getIndexInfosOfType(type).length;
			const protocol = iterators(symbols);
			const quoted =
				(bindingCallRow && symbols.length > 0) ||
				templateWrappers.has(type.id) ||
				protocol.length > 0 ||
				indexed ||
				symbols.some(
					field =>
						stringKey(type, field) &&
						!/^[\p{ID_Continue}$\p{Join_Control}.-]+$/u.test(
							field.name
						)
				);
			let name: string | undefined;
			const entry = active.get(type.id);
			const bind = () =>
				'!' +
				(name ??= alias()) +
				(templates.length ? '<' + templates.join(', ') + '>' : '');
			if (entry && (quoted || templates.length)) entry.bind = bind;
			const previous = detached,
				saved = extracting;
			if (quoted) extracting = detached = true;
			if (mapped) expandingMapped.set(mapped, type);
			const fields = yield* memberSteps(type, templates, layout, symbols);
			if (mapped) {
				if (prior) expandingMapped.set(mapped, prior);
				else expandingMapped.delete(mapped);
			}
			const parent = [
				...(indexed ? indexParent(type, templates, layout) : []),
				...iterationParents(protocol, templates, layout),
			];
			detached = previous;
			extracting = saved;
			if (entry) delete entry.bind;
			// Array-like interfaces reuse their element in every inherited
			// method. Share open intersections without capturing unrelated method
			// templates or changing how their children are printed.
			if (
				defining &&
				!quoted &&
				!name &&
				templates.length &&
				(type.isIntersectionType() ||
					// Leave an anonymous one-field projection wrapper inline at
					// the owner. Named or nested data rows can still share leaves.
					((!memberBindings?.size ||
						type.getAliasSymbol() ||
						active.size > 1 ||
						fields.length > 1) &&
						fields.every(
							([, v]) =>
								!v.includes('function(') &&
								!v.includes('{') &&
								!v.includes('?') &&
								(v.match(/__cc[\w$]+/g) ?? []).every(
									id =>
										dataRows.has(id) ||
										templates.includes(id)
								)
						))) &&
				fields.length &&
				fields.every(([, , method]) => !method)
			) {
				const words = new Set(
					fields.flatMap(
						([, value]) =>
							value.match(
								/[\p{ID_Continue}$\p{Join_Control}]+/gu
							) ?? []
					)
				);
				const names = templates.filter(t => words.has(t));
				if (names.length) {
					const key =
						'open-record:' + JSON.stringify([names, fields]);
					let id = structural.get(key);
					if (!id) {
						id = alias();
						structural.set(key, id);
						record(id, names, fields);
					}
					if (!type.isIntersectionType()) dataRows.add(id);
					return '!' + id + '<' + names.join(', ') + '>';
				}
			}
			if (quoted || name) {
				// A concrete record can occur inside a generic callback. Attaching
				// unused outer templates would force the callback to capture them,
				// erasing its local template. A recursive bind already fixed its arity.
				if (
					!name &&
					templates.length &&
					parent.every(base => closedMember(base, templates)) &&
					fields.every(
						([, value, method]) =>
							!method && closedMember(value, templates)
					)
				) {
					const key =
						'closed-record:' + JSON.stringify([parent, fields]);
					let id = structural.get(key);
					if (!id) {
						id = alias();
						structural.set(key, id);
						record(id, [], fields, parent);
					}
					return '!' + id;
				}
				const ref = bind();
				const id = name!;
				if (!templates.length || !owners.size) {
					record(id, templates, fields, parent);
					return ref;
				}
				projectedRecords.add(id);
				pending.push(() => record(id, templates, fields, parent));
				return ref;
			}
			if (fields.length)
				return (
					'{' +
					fields
						.map(([key, value]) => key + ': ' + value)
						.join(', ') +
					'}'
				);
			const indices = checker.getIndexInfosOfType(type);
			// A union of Object types loses bracket-read precision in Closure.
			// A dictionary with identical value types has one index contract.
			if (
				indices.length > 1 &&
				indices.every(i => i.valueType.id === indices[0]!.valueType.id)
			) {
				const keys: string[] = [];
				for (const index of indices)
					keys.push(yield [index.keyType, templates]);
				const value = yield [
					indices[0]!.valueType,
					templates,
					layout?.element(),
				];
				return '!Object<' + union(keys) + ', ' + value + '>';
			}
			if (indices.length) {
				const dictionaries: string[] = [];
				if (indices.length > 1)
					noteBranches(
						type,
						indices.map(i => i.valueType)
					);
				for (const index of indices) {
					const key = yield [index.keyType, templates];
					const value = yield [
						index.valueType,
						templates,
						layout?.element(),
					];
					dictionaries.push('!Object<' + key + ', ' + value + '>');
				}
				return union(dictionaries);
			}
			if (
				aliasSymbol?.name === 'Omit' &&
				aliasDeclaration &&
				/[/\\]lib\.es5\.d\.ts$/.test(
					aliasDeclaration.getSourceFile().fileName
				)
			) {
				const projected = omit(type, templates, layout);
				if (projected) return projected;
			}
			return '!Object';
		}
		return '?';
	}
	function libraryName(type: Type) {
		const symbol = type.getSymbol();
		return symbol?.declarations?.some(h =>
			/[/\\]lib\.[^/\\]+\.d\.ts$/.test(
				h.resolve()?.getSourceFile().fileName ?? ''
			)
		)
			? symbol.name
			: undefined;
	}
	// Symbol keys are absent from Closure records. Preserve the iterable
	// contract alongside ordinary members, including a typed next method.
	function iterators(fields: readonly TsSymbol[]) {
		const bases: { name: string; args: readonly Type[] }[] = [];
		for (const field of fields) {
			if (
				!field.name.startsWith('__@') ||
				field.flags & SymbolFlags.Optional
			)
				continue;
			const decl = field.declarations?.[0]?.resolve();
			const key = decl && getNameOfDeclaration(decl);
			if (!key || !isComputedPropertyName(key)) continue;
			const name = libraryName(checker.getTypeAtLocation(key.expression));
			if (name !== 'iterator' && name !== 'asyncIterator') continue;
			const calls = checker.getSignaturesOfType(
				checker.getTypeOfSymbol(field),
				SignatureKind.Call
			);
			if (
				calls.length !== 1 ||
				calls[0]!.getTypeParameters().length ||
				calls[0]!.getParameters().some(p => {
					const node = p.declarations?.[0]?.resolve();
					return (
						!node ||
						!isParameterDeclaration(node) ||
						!checker.isOptionalParameter(node)
					);
				})
			)
				continue;
			const result = checker.getReturnTypeOfSignature(calls[0]!);
			if (!result.isTypeReference()) continue;
			const iterator = libraryName(result);
			const asynchronous = name === 'asyncIterator';
			const supported = asynchronous
				? /^(AsyncIterator(Object)?|AsyncIterableIterator|AsyncGenerator)$/
				: /^(Iterator(Object)?|IterableIterator|Generator|ArrayIterator|MapIterator|SetIterator|StringIterator)$/;
			if (!iterator || !supported.test(iterator)) continue;
			bases.push({
				name: asynchronous ? 'AsyncIterable' : 'Iterable',
				args: checker.getTypeArguments(result),
			});
		}
		return bases;
	}
	function iterationParents(
		bases: ReturnType<typeof iterators>,
		templates: readonly string[],
		layout?: RecordLayout,
		slots?: ReadonlyMap<MemberSlot, string>
	) {
		return bases.map(({ name, args }) => {
			const bound =
				slots &&
				[...slots].find(
					([key]) =>
						typeof key === 'object' &&
						'iterator' in key &&
						!key.via &&
						key.iterator === name
				)?.[1];
			const parameters = args.map((t, i) =>
				i === 0 && bound
					? bound
					: print(
							t,
							templates,
							i === 0 ? layout?.element() : undefined
						)
			);
			return name + '<' + parameters.join(', ') + '>';
		});
	}
	// An inline record has no syntax for an index signature. IObject adds
	// bracket access without dropping the stronger named properties.
	function indexParent(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout,
		slots?: ReadonlyMap<MemberSlot, string>
	) {
		const indices = checker.getIndexInfosOfType(type);
		if (!indices.length) return [];
		// Closure has one index slot even when TS has distinct numeric and
		// string keys. Only a union is sound for a dynamically chosen key.
		const keys = union(indices.map(i => print(i.keyType, templates)));
		const values = union(
			indices.map(
				(i, n) =>
					slots?.get(n) ??
					print(i.valueType, templates, layout?.element())
			)
		);
		return ['IObject<' + keys + ', ' + values + '>'];
	}
	function recordKey(key: string) {
		// Use the runtime's identifier table. Quoting before UTF-8
		// transport also preserves lone surrogate code units.
		const identifier =
			/^[\p{ID_Start}$_][\p{ID_Continue}$\p{Join_Control}]*$/u.test(key);
		return identifier ? key : JSON.stringify(key);
	}
	function record(
		id: string,
		names: readonly string[],
		fields: readonly (readonly [string, string, Method?])[],
		parents: string[] = []
	) {
		declarations.set(id, [
			id,
			null,
			[
				names,
				fields.map(([key, value, method]) => [
					recordKey(key),
					value,
					method ?? null,
				]),
				parents,
			],
			null,
		]);
	}

	function descends(type: Type, prior: Type, mapped = false) {
		const args = (t: Type) =>
			t.isTypeReference() && !(mapped && t.getAliasSymbol())
				? checker.getTypeArguments(t)
				: t.getAliasTypeArguments();
		const queue = [...args(prior)];
		const seen = new Set<number>();
		for (const t of queue) {
			if (seen.has(t.id)) continue;
			seen.add(t.id);
			// An expanding tuple or array can create fresh IDs forever.
			// Its recursive edge is not a smaller argument. Keep the
			// other slots and descend normally through finite types.
			const links =
				t.isTupleType() || (t.isTypeReference() && t.getAliasSymbol())
					? expandingArrayEdge(t, checker)?.nodes[0]?.edges
					: undefined;
			for (const child of args(t))
				if (!links?.has(child.id)) queue.push(child);
			if (!mapped || t.getAliasSymbol()) continue;
			if (t.isUnionType()) queue.push(...t.getTypes());
			// Follow only written property types of literal wrappers. Expanding
			// instantiated properties can generate fresh types indefinitely.
			const symbol = t.getSymbol();
			if (symbol && symbol.flags & SymbolFlags.TypeLiteral) {
				for (const ref of symbol.declarations ?? []) {
					const literal = ref.resolve();
					if (literal?.kind !== SyntaxKind.TypeLiteral) continue;
					literal.forEachChild(member => {
						if (
							isPropertySignatureDeclaration(member) &&
							member.type
						)
							queue.push(checker.getTypeAtLocation(member.type));
					});
				}
			}
		}
		return args(type).every(t => seen.has(t.id));
	}
	function filteredTemplate(type: Type) {
		// A filter may discard some members of a template without ever
		// producing values outside it. Keep the template on records too,
		// where Closure disallows call-site type transformations.
		if (type.isConditionalType() && type.getCheckType().isTypeParameter()) {
			const yes = type.getTrueType();
			const no = type.getFalseType();
			const kept =
				yes.flags & TypeFlags.Never
					? no
					: no.flags & TypeFlags.Never
						? yes
						: undefined;
			const param = kept?.isSubstitutionType()
				? kept.getBaseType()
				: kept;
			if (
				param?.isTypeParameter() &&
				ownerKey(param) === ownerKey(type.getCheckType())
			)
				return param;
		}
	}
	function needsSpecialization(
		type: Type,
		project: (p: Type, t: Type) => void,
		follow: (type: Type, args: readonly Type[]) => void
	) {
		const seen = new Set<number>();
		const todo: [Type, number[]][] = [[type, []]];
		for (const [t, path] of todo) {
			if (seen.has(t.id)) continue;
			seen.add(t.id);
			if (dependentProjection(t)) return true;
			// The generic form of NonNullable<T> prints as !Object, which
			// rejects primitives. Let the member slot carry its instantiated
			// type, including recursive methods that return the same record.
			if (t.isIntersectionType()) {
				const param = t.getTypes().find(p => p.isTypeParameter());
				if (
					param &&
					sameIntersection(
						checker.getNonNullableType(param),
						t.getTypes()
					)
				)
					project(param, t);
			}
			if (t.isUnionType()) {
				for (const part of t.getTypes()) todo.push([part, path]);
			} else if (t.isTypeReference()) {
				// A tuple alias can expand into fresh checker IDs forever. Its
				// finite dependency graph already includes every payload.
				const graph = expandingArrayEdge(t, checker);
				if (graph) {
					for (const payload of graph.payloads)
						todo.push([payload, path]);
					continue;
				}
				const args = checker.getTypeArguments(t);
				if (
					args.some(arg => arg.isTypeParameter()) &&
					t.getTarget().isClassOrInterface() &&
					!libraryName(t)
				)
					follow(t, args);
				for (const arg of args) todo.push([arg, path]);
			} else if (t.isObjectType()) {
				const symbol = t.getSymbol();
				// Recursive aliases can produce fresh IDs. Limit expansion to
				// once per path, not once across differently instantiated siblings.
				if (
					!symbol ||
					!(
						symbol.flags &
						(SymbolFlags.TypeLiteral | SymbolFlags.Method)
					) ||
					path.includes(symbol.id)
				)
					continue;
				const next = [...path, symbol.id];
				const calls = checker.getSignaturesOfType(
					t,
					SignatureKind.Call
				);
				const call =
					calls[0] ??
					checker.getSignaturesOfType(t, SignatureKind.Construct)[0];
				if (call) {
					if (calls.length > 1 || call.getTypeParameters().length) {
						for (const arg of t.getAliasTypeArguments())
							todo.push([arg, next]);
						continue;
					}
					todo.push([checker.getReturnTypeOfSignature(call), next]);
					for (const arg of checker.getTypeOfSymbol(
						call.getParameters()
					))
						todo.push([arg, next]);
				} else {
					for (const info of checker.getIndexInfosOfType(t))
						todo.push([info.valueType, next]);
					if (!t.isMappedType()) {
						const fields = checker.getPropertiesOfType(t);
						for (const field of checker.getTypeOfSymbol(fields))
							todo.push([field, next]);
					}
				}
			}
		}
		return false;
	}
	function dependentProjection(type: Type) {
		if (!type.isConditionalType() && !type.isIndexedAccessType())
			return false;
		const bound = checker.getBaseConstraintOfType(type);
		return (
			(!bound || !!(bound.flags & TypeFlags.AnyOrUnknown)) &&
			!filteredTemplate(type)
		);
	}
	function stringKey(type: Type, field: TsSymbol) {
		// TS uses internal names for unique symbols and private fields. A string
		// literal with the same prefix still represents an ordinary property.
		if (
			!field.name.startsWith('#') &&
			!field.name.startsWith('__@') &&
			!field.name.startsWith('__#')
		)
			return true;
		// Mapped keys may have no declaration. A string lookup resolves
		// their real names, never a symbol's internal display name.
		const decl = field.declarations?.[0]?.resolve();
		if (!decl || field.flags & SymbolFlags.Transient)
			return checker.getPropertyOfType(type, field.name)?.id === field.id;
		const name = getNameOfDeclaration(decl);
		return (
			!!name &&
			(isStringLiteral(name) ||
				(isComputedPropertyName(name) &&
					checker
						.getTypeAtLocation(name.expression)
						.isStringLiteralType()))
		);
	}
	function iteratorReceiver(type: Type | undefined) {
		if (!type || type.isTypeReference()) return type;
		if (!type.isObjectType()) return;
		const calls = checker.getSignaturesOfType(type, SignatureKind.Call);
		const sig = calls[0];
		if (!sig || calls.length !== 1 || sig.getTypeParameters().length)
			return;
		return checker.getReturnTypeOfSignature(sig);
	}
	// A Closure record cannot project a property from another template.
	// Bind the instantiated member as an extra argument instead. Its
	// constraint may be much wider than the actual field in this use.
	function memberTemplates(
		target: Type,
		names: readonly string[],
		ambient: boolean
	) {
		const known = projections.get(target.id);
		if (known) return known;
		// Strings name explicit fields. Numbers select an index signature
		// by position, so the property "0" cannot collide with the first index.
		const slots = new Map<MemberSlot, string>();
		projections.set(target.id, slots);
		if (!names.length) return slots;
		const fields = ambient
			? ownMembers(target)
			: checker.getPropertiesOfType(target);
		const types = checker.getTypeOfSymbol(fields);
		const existing = new Map<number, string>();
		const ownerParams = target.isClassOrInterface()
			? target.getTypeParameters()
			: target.getAliasTypeArguments();
		// A member's Parser<T> may itself have a NonNullable<T> slot.
		// Follow only unchanged owner parameters. A growing sibling argument
		// cannot create a new forwarding edge for the same target and position.
		const refs = new Map<string, Type>();
		function follow(t: Type, args: readonly Type[]) {
			for (const [i, arg] of args.entries()) {
				if (!ownerParams.some(p => p.id === arg.id)) continue;
				const key =
					(t.isTypeReference() ? t.getTarget().id : t.id) +
					':' +
					i +
					':' +
					arg.id;
				if (!refs.has(key)) refs.set(key, t);
			}
		}
		function project(p: Type, t: Type) {
			const index = ownerParams.findIndex(q => p.id === q.id);
			if (index >= 0) {
				const value = checker.getNonNullableType(p);
				bind({ nonNull: index, id: t.id }, value);
				if (t.id !== value.id)
					bind({ nonNull: index, id: value.id }, value);
			}
		}
		// A constrained element or link may have a concrete upper bound
		// while still changing at every step. Both need an instantiated slot.
		let hasLink: boolean | undefined;
		let hasElement: boolean | undefined;
		function elementProjection(test: Type) {
			const param = ownerParams[0];
			if (ownerParams.length !== 1 || !param) return false;
			if (arrayElementMember(test, ownerKey(param), checker))
				return (hasLink ??= types.some(t => !!arrayLink(t, param)));
			if (!arrayLink(test, param)) return false;
			return (hasElement ??= types.some(
				t => !!arrayElementMember(t, ownerKey(param), checker)
			));
		}
		function bind(key: MemberSlot, type: Type) {
			// Inspect an optional conditional without dropping nullish
			// alternatives from the instantiated slot itself.
			const test = conditionalMember(type);
			if (
				typeof key !== 'object' &&
				// A bounded conditional can still choose disjoint record shapes.
				!(
					test &&
					(checker.getBaseConstraintOfType(test)?.isUnionType() ||
						elementProjection(test))
				) &&
				!needsSpecialization(type, project, follow)
			)
				return;
			if (
				typeof key === 'string' &&
				(type.getSymbol()?.flags ?? 0) & SymbolFlags.Method
			) {
				const element = resultElement(type);
				if (element && dependentProjection(element)) {
					key = { field: key, element: element.id };
					type = element;
				}
			}
			let slot = existing.get(type.id);
			if (!slot) {
				slot = '__ccMember$' + existing.size;
				while (names.includes(slot)) slot += '_';
				existing.set(type.id, slot);
			}
			slots.set(key, slot);
		}
		for (const [i, field] of fields.entries())
			if (stringKey(target, field)) bind(field.name, types[i]!);
		for (const [i, info] of checker.getIndexInfosOfType(target).entries())
			bind(i, info.valueType);
		// Iteration yields a value of T[keyof T] or a tuple containing it.
		// Carry the instantiated element through the Iterable parent.
		// Closure uses the asynchronous element even for a synchronous
		// loop if the record has both protocols. Leave that pair unchanged.
		function bindIterator(
			fields: readonly TsSymbol[],
			via?: readonly string[]
		) {
			const [protocol, second] = iterators(fields);
			const element = protocol?.args[0];
			if (protocol && !second && element) {
				const name = protocol.name;
				const parts = element.isTupleType()
					? checker.getTypeArguments(element)
					: [element];
				const positions: number[] = [];
				for (const part of parts) {
					if (!part.isIndexedAccessType()) continue;
					const key = part.getIndexType(),
						owner = part.getObjectType();
					if (!key.isIndexType() || key.getTarget().id !== owner.id)
						continue;
					const position = ownerParams.findIndex(
						p => p.id === owner.id
					);
					if (position >= 0) positions.push(position);
				}
				if (positions.length)
					bind(
						{ iterator: name, id: element.id, positions, via },
						element
					);
			}
		}
		bindIterator(fields);
		// A wrapper may expose a dependent iterator through a property
		// or method result. Keep one path per reachable record and replay
		// it on the concrete owner to obtain the instantiated element.
		const rows = new Map([[target.id, { fields, types }]]);
		let hasIterator = false;
		for (const record of refs.values()) {
			if (rows.has(record.id)) continue;
			const fields = checker.getPropertiesOfType(record);
			const types = checker.getTypeOfSymbol(fields);
			rows.set(record.id, { fields, types });
			if (!hasIterator && iterators(fields).length === 1)
				hasIterator = true;
			for (const field of types)
				needsSpecialization(field, project, follow);
			for (const info of checker.getIndexInfosOfType(record))
				needsSpecialization(info.valueType, project, follow);
		}
		if (hasIterator) {
			const paths = new Map<number, string[]>([[target.id, []]]);
			for (const [id, path] of paths) {
				const row = rows.get(id)!;
				if (path.length) bindIterator(row.fields, path);
				for (const [i, field] of row.fields.entries()) {
					if (
						field.name.startsWith('__@') ||
						field.name.startsWith('#')
					)
						continue;
					const ref = iteratorReceiver(row.types[i]);
					if (ref && rows.has(ref.id) && !paths.has(ref.id))
						paths.set(ref.id, [...path, field.name]);
				}
			}
		}
		if (target.isClassOrInterface() || target.isIntersectionType()) {
			// Generic intersections inherit keyed methods from their constituents.
			// On the declared alias, its arguments are the owning type parameters.
			const parameters = new Set(ownerParams.map(t => t.id));
			const projected = new Map<number, IndexedMember>();
			const inputs = new Set<number>();
			for (const [i, member] of fields.entries()) {
				if (
					!(member.flags & SymbolFlags.Method) ||
					!stringKey(target, member)
				)
					continue;
				const calls = checker.getSignaturesOfType(
					types[i]!,
					SignatureKind.Call
				);
				for (const [signature, sig] of calls.entries()) {
					if (
						!sig.getTypeParameters().some(p => {
							const bound = p.getConstraint();
							return (
								bound?.isIndexType() &&
								parameters.has(bound.getTarget().id)
							);
						})
					)
						continue;
					const parts = [
						checker.getReturnTypeOfSignature(sig),
						...checker.getTypeOfSymbol(sig.getParameters()),
					];
					for (const param of parts.slice(1).flatMap(alternatives)) {
						if (
							!param.isObjectType() &&
							!param.isIntersectionType()
						)
							continue;
						for (const callback of checker.getSignaturesOfType(
							param,
							SignatureKind.Call
						)) {
							for (const arg of checker
								.getTypeOfSymbol(callback.getParameters())
								.flatMap(alternatives)) {
								const owner = indexedOwner(arg);
								if (owner !== undefined) inputs.add(owner);
							}
						}
					}
					for (const [n, part] of parts.entries()) {
						const owner = indexedOwner(part);
						if (
							owner === undefined ||
							!parameters.has(owner) ||
							projected.has(owner)
						)
							continue;
						const slot = {
							owner,
							field: member.name,
							signature,
							position: n - 1,
						};
						projected.set(owner, slot);
						bind(slot, part);
					}
				}
			}
			for (const owner of inputs) {
				const key = projected.get(owner);
				if (!key) continue;
				let slot = slots.get(key) + 'Input';
				while (names.includes(slot)) slot += '_';
				slots.set({ ...key, input: true }, slot);
			}
		}
		return slots;
	}
	function ownMembers(target: Type) {
		const fields: TsSymbol[] = [];
		for (const handle of target.getSymbol()?.declarations ?? []) {
			const node = handle.resolve();
			if (!node || !isInterfaceDeclaration(node)) continue;
			for (const field of node.members) {
				if (
					!isPropertySignatureDeclaration(field) &&
					!isMethodSignatureDeclaration(field)
				)
					continue;
				const symbol = checker.getSymbolAtLocation(field.name);
				if (symbol) fields.push(symbol);
			}
		}
		return [...new Set(fields)];
	}
	// Inferred tuple and yield types can refer directly to literal fields
	// even when no element layout flows through the container.
	function literalName(field: TsSymbol) {
		if (!records || field.declarations?.length !== 1) return;
		const decl = field.declarations[0]!.resolve();
		if (
			decl &&
			(isPropertyAssignment(decl) ||
				isShorthandPropertyAssignment(decl) ||
				isGetAccessorDeclaration(decl) ||
				isSetAccessorDeclaration(decl) ||
				isMethodDeclaration(decl)) &&
			(isIdentifier(decl.name) || isStringLiteral(decl.name))
		)
			return typed?.names.get(decl.name) ?? records.names.get(decl.name);
	}
	function members(...args: Parameters<typeof memberSteps>) {
		return render(memberSteps(...args));
	}
	function recordName(field: TsSymbol) {
		// TS7 decodes an unpaired surrogate in a symbol as three replacement
		// characters. The declaration still has the original UTF-16 text.
		const key = field.name;
		if (!key.includes('\uFFFD\uFFFD\uFFFD')) return key;
		const decl = field.declarations?.[0]?.resolve();
		const name = decl && getNameOfDeclaration(decl);
		const literal =
			name && isComputedPropertyName(name) ? name.expression : name;
		if (
			literal &&
			isStringLiteral(literal) &&
			literal.text.replace(/[\ud800-\udfff]/gu, '\uFFFD\uFFFD\uFFFD') ===
				key
		)
			return literal.text;
		return key;
	}
	function* memberSteps(
		type: Type,
		templates: readonly string[],
		layout?: RecordLayout,
		own?: readonly TsSymbol[],
		slots?: ReadonlyMap<MemberSlot, string>
	): Render<Array<readonly [string, string, Method | undefined]>> {
		const fields = (own ?? checker.getPropertiesOfType(type)).filter(
			field => stringKey(type, field)
		);
		const types = checker.getTypeOfSymbol(fields);
		// Keep projections in scope inside generic callbacks and methods.
		// Use TS type identity rather than an inferred bound: another
		// instantiation of the same record can have a narrower member.
		const before = context;
		if (slots?.size) {
			memberBindings = new Map();
			context += '|record:' + type.id;
			for (const [key, slot] of slots) {
				if (typeof key === 'object') {
					if ('iterator' in key || 'nonNull' in key)
						memberBindings.set(key.id, slot);
					else if ('element' in key)
						memberBindings.set(key.element, slot);
					else if (key.input) indexedInputs.set(key.owner, slot);
					else indexedMembers.set(key.owner, slot);
				}
				if (typeof key !== 'number') continue;
				const index = checker.getIndexInfosOfType(type)[key];
				if (index) memberBindings.set(index.valueType.id, slot);
			}
			for (const [i, field] of fields.entries()) {
				const slot = slots.get(field.name);
				if (slot) memberBindings.set(types[i]!.id, slot);
			}
		}
		const entries = [];
		noteBranches(type, types);
		for (const [i, field] of fields.entries()) {
			const key =
				typed?.field(field) ??
				layout?.names?.get(field.name) ??
				literalName(field) ??
				recordName(field);
			entries.push([
				key,
				slots?.get(field.name) ??
					fieldCut(field, types[i]!) ??
					(yield [types[i]!, templates, layout?.member(field.name)]),
				defining || extracting
					? methods.get(methodKey(types[i]!, templates))
					: undefined,
			] as const);
		}
		if (slots?.size) {
			indexedInputs.clear();
			indexedMembers.clear();
			memberBindings = undefined;
			context = before;
		}
		return entries;
	}
	// Check the declared rest type. Inferring a tuple for an unrestricted
	// generic rest parameter would add a redundant cast at every invocation.
	const tupleSignatures = new Map<number, boolean>();
	function tupleRest(sig: Signature) {
		if (!sig.hasRestParameter) return false;
		// Looking up a rest parameter's type crosses the TS7 API boundary.
		const prior = tupleSignatures.get(sig.id);
		if (prior !== undefined) return prior;
		const last = sig.getParameters().at(-1);
		if (!last) return false;
		const type = checker.getTypeOfSymbol(last);
		const positional =
			type.isTupleType() || tupleUnionLength(type) !== undefined;
		tupleSignatures.set(sig.id, positional);
		return positional;
	}
	function needsInstance(
		expr: Node,
		type: Type,
		templates: readonly string[]
	) {
		if (callScopes.get(templates) === null) return false;
		let scope: readonly string[] | undefined = templates;
		while (scope && !lostTemplates.has(methodKey(type, scope)))
			scope = callScopes.get(scope) ?? undefined;
		if (!scope || methods.has(methodKey(type, scope))) return false;
		if (!isIdentifier(expr)) return true;
		const symbol = checker.getSymbolAtLocation(expr);
		return !symbol || !specialized.has(symbol.id);
	}
	// Closure uses one iterator element for all positions. Put
	// IArrayLike<E> first so numeric indexing remains exact, then
	// require the full readonly array surface with an opaque iterator.
	// values() checks the element type at calls without making it
	// invariant. pop() excludes readonly inputs for mutable patterns.
	const patterns = new Map<boolean, string>();
	function patternType(type: string, readonly: boolean) {
		let id = patterns.get(readonly);
		if (!id) {
			id = alias();
			patterns.set(readonly, id);
			const fields: [string, string][] = [
				['values', 'function(): !Iterator<E>'],
				['at', 'function(number): (E|undefined)'],
			];
			if (!readonly) fields.push(['pop', 'function(): (E|undefined)']);
			record(id, ['E'], fields, ['IArrayLike<E>', 'ReadonlyArray<?>']);
		}
		return type.replace(/^!(?:Readonly)?Array</, '!' + id + '<');
	}
	return {
		print,
		patternType,
		narrowedTemplate,
		templateName,
		bindMethodTemplates,
		enter,
		needsInstance,
		dualProtocol(
			node: Node,
			asynchronous: boolean,
			templates: readonly string[]
		) {
			const type = checker.getTypeAtLocation(node);
			if (!type.isTypeReference() || libraryName(type)) return;
			const protocols = iterators(checker.getPropertiesOfType(type));
			if (protocols.length !== 2) return;
			const name = asynchronous ? 'AsyncIterable' : 'Iterable';
			const element = protocols.find(protocol => protocol.name === name)
				?.args[0];
			if (!element) return;
			const text = print(
				element,
				templates,
				records?.fields(node)?.element()
			);
			if (text !== '?') return '!' + name + '<' + text + '>';
		},
		constructType(
			expr: Node,
			sig: Signature,
			templates: readonly string[]
		) {
			return describe(
				checker.getTypeAtLocation(expr),
				templates,
				records?.fields(expr),
				{ construct: sig }
			);
		},
		libraryName,
		pathCall(
			call: CallExpression,
			templates: readonly string[],
			result: string,
			adapter?: { member: Expression; signature: Signature },
			callArgs?: ReadonlyMap<number, Type>
		) {
			const sig =
				adapter?.signature ?? checker.getResolvedSignature(call);
			const expr = adapter?.member ?? call.expression;
			if (!sig) return;
			const type = checker.getNonNullableType(
				checker.getTypeAtLocation(expr)
			);
			const view = describe(
				type,
				templates,
				records?.fields(expr),
				sig,
				undefined,
				result,
				callArgs
			);
			return view.startsWith('function(') ? view : undefined;
		},
		// An unresolved conditional in a member's result cannot be inferred
		// from an earlier input. Another argument can widen the same template.
		// Preserve TS's resolved element only at the concrete method call.
		resolvedMember(call: CallExpression, signatures: readonly Signature[]) {
			if (
				call.arguments.length ||
				signatures.length !== 1 ||
				!isPropertyAccessExpression(call.expression)
			)
				return false;
			const sig = signatures[0]!;
			const target = sig.getTarget();
			if (
				!target ||
				target.getParameters().length ||
				target.getTypeParameters().length ||
				target.getThisParameter()
			)
				return false;
			if (!projectedElement(target)?.isConditionalType()) return false;
			const actual = projectedElement(sig);
			return (
				actual &&
				!(
					actual.flags &
					(TypeFlags.Instantiable |
						TypeFlags.AnyOrUnknown |
						TypeFlags.Never)
				)
			);
		},
		callType(
			call: CallExpression,
			type: Type,
			instantiate: boolean,
			signatures: readonly Signature[],
			templates: readonly string[]
		) {
			// A rest binding is an array inside its implementation. Assigning the
			// positional signature to the declaration makes Closure interpret the
			// array as its first element. Restore positions only at the call.
			const captured =
				capturedTypes.has(type.id) && signatures.length === 1;
			// A zero-argument generic factory has no values from which
			// Closure can infer a projected record's type arguments.
			if (
				call.typeArguments?.length &&
				!call.arguments.length &&
				signatures.length === 1 &&
				signatures[0]!.getTypeParameters().length &&
				!signatures[0]!.getParameters().length &&
				!signatures[0]!.getThisParameter() &&
				isIdentifier(call.expression)
			) {
				const result = checker.getTypeAtLocation(call);
				if (
					result.isTypeReference() &&
					result.getTarget().isClassOrInterface() &&
					checker
						.getTypeArguments(result)
						.every(t => !(t.flags & TypeFlags.Instantiable))
				) {
					print(result, templates, records?.fields(call));
					const slots = projections.get(result.getTarget().id);
					if (
						slots &&
						[...slots.keys()].some(
							key => typeof key === 'object' && 'nonNull' in key
						)
					)
						instantiate = true;
				}
			}
			if (!instantiate && !captured && !signatures.some(tupleRest))
				return;

			const sig = checker.getResolvedSignature(call);
			if (!sig) return;
			// A receiver can already have specialized the class signature.
			const target = signatures.find(
				s => s.id === sig.id || s.id === sig.getTarget()?.id
			);
			if (!target) return;
			// Closure treats a cast with an explicit this type as a detached call.
			if (!isIdentifier(call.expression) && sig.getThisParameter())
				return;
			if (!instantiate && !tupleRest(target)) {
				// A captured callback may be read through an alias, an object member,
				// or a generic factory result. The type identity survives those reads.
				if (
					!captured ||
					!target.getTypeParameters().length ||
					!needsInstance(call.expression, type, templates)
				)
					return;
			}
			return describe(
				type,
				templates,
				records?.fields(call.expression),
				sig
			);
		},
		specialize(
			type: Type,
			binding: Identifier,
			templates: readonly string[],
			layout?: RecordLayout
		) {
			const parameter = binding.parent;
			const array = arrayShape(type);
			const element =
				array?.readonly && !type.isTupleType()
					? array.element
					: undefined;
			if (!lostTemplates.has(methodKey(element ?? type, templates)))
				return;
			if (element) {
				type = element;
				const item = loopBinding(checker, binding, type);
				if (!item) return;
				binding = item;
				layout = layout?.element();
			}
			const bindings = new Map<number, Type>();
			const resolved = directInstance(
				checker,
				binding,
				type,
				bindings,
				undefined,
				parameter
			);
			if (!resolved) return;
			const symbol = checker.getSymbolAtLocation(binding);
			if (symbol) specialized.add(symbol.id);
			if (bindings.size) {
				substitutions = bindings;
				context = '|forward:' + binding.pos + '|';
			}
			const result = describe(type, templates, layout, resolved);
			substitutions = undefined;
			context = '';
			return element ? '!ReadonlyArray<' + result + '>' : result;
		},
		alias,
		projectedFields,
		changingSiblings,
		growingCall,
		templateRows,
		owners,
		rest,
		finish() {
			defining = true;
			for (const build of pending) build();
			return {
				declarations: [...declarations.values()],
				cycles,
				records: [...projectedRecords],
				projections: [...generatedProjections.keys()],
			};
		},
	};
}
// Uncompiled callers, JSON and structural types observe property spellings.
// TypeScript-private class members are internal unless also exposed elsewhere.
function reserveProperties(
	node: Node,
	checker: Checker,
	properties: Set<string>,
	privateNames?: Set<string>
) {
	// A quoted lookup (including a key stored in a constant) must agree
	// with the spelling used by the declaration, even in a different chunk.
	if (isStringLiteral(node) && /^[A-Za-z_$][\w$]*$/.test(node.text))
		properties.add(node.text);
	if (isPropertyAccessExpression(node)) {
		const declaration = checker
			.getSymbolAtLocation(node.name)
			?.declarations?.[0]?.resolve();
		if (
			declaration &&
			classMember(declaration) &&
			declaration.modifiers?.some(
				m => m.kind === SyntaxKind.PrivateKeyword
			)
		)
			return;
		properties.add(node.name.text);
	}
	if (
		isBindingElement(node) ||
		isPropertyAssignment(node) ||
		isShorthandPropertyAssignment(node) ||
		isPropertySignatureDeclaration(node) ||
		isMethodSignatureDeclaration(node) ||
		classMember(node)
	) {
		if (
			classMember(node) &&
			node.modifiers?.some(m => m.kind === SyntaxKind.PrivateKeyword)
		) {
			if (node.name && isIdentifier(node.name))
				privateNames?.add(node.name.text);
			return;
		}
		const name = isBindingElement(node)
			? (node.propertyName ?? node.name)
			: node.name;
		if (name && (isIdentifier(name) || isStringLiteral(name)))
			properties.add(name.text);
	}
}

type ViewKind = 'field' | 'group' | 'cast' | 'nullish';
type View = [index: number, kind: ViewKind, type: string];
type Edit = [start: number, end: number, replacement: string];
type Doc = [
	style:
		| 'class'
		| 'declaration'
		| 'member'
		| 'inline'
		| 'wrapped'
		| 'positional'
		| 'callback'
		| `typeof ${string}`,
	templates: string[],
	parameters: [name: string, type: string, optional: boolean][],
	result: string | null,
	projections: [expression: string, name: string][],
];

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
		if (!list) return;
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
				return;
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
	const invocations = new Map<CallExpression, Edit>();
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
		const edit: Edit = [call.getStart(source), end, first.text + '('];
		edits.push(edit);
		invocations.set(call, edit);
	}
	return invocations;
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

function identifyField(
	statement: Identifier | StringLiteral,
	slot: string,
	source: SourceFile
): Edit {
	const p = statement.parent;
	const shorthand =
		isShorthandPropertyAssignment(p) ||
		(isBindingElement(p) && !p.propertyName);
	return [
		statement.getStart(source),
		statement.end,
		isStringLiteral(statement)
			? JSON.stringify(slot)
			: shorthand
				? slot + ': ' + statement.text
				: slot,
	];
}

// A method name and its inserted JSDoc can start at the same byte.
// Replace the original name first so the edit cannot cut into the comment.
// Keep one process per checker session. A request finishes before the next
// source is visited, including during speculative layout validation.
function nativeEmitter(directory: string, remix: boolean) {
	const executable = fileURLToPath(
		new URL(
			process.platform === 'win32'
				? './native/emit.exe'
				: './native/emit',
			import.meta.url
		)
	);
	const child = spawn(executable, [directory, remix ? 'remix' : 'npm'], {
		stdio: ['pipe', 'pipe', 'inherit'],
	});
	const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
	const responses = lines[Symbol.asyncIterator]();
	let failure: Error | undefined;
	const failed = (error: Error) => {
		failure = error;
		lines.close();
	};
	child.on('error', failed);
	child.stdin.on('error', failed);
	const closed = new Promise<void>(resolve =>
		child.once('close', (code, signal) => {
			if (code !== 0)
				failure ??= new Error(
					'Rust emitter exited with ' + (signal ?? code)
				);
			resolve();
		})
	);
	async function request(prefix: string, data: unknown): Promise<unknown> {
		if (failure) throw failure;
		child.stdin.write(prefix + JSON.stringify(data) + '\n');
		const response = await responses.next();
		if (response.done) {
			await closed;
			throw (
				failure ??
				new Error('Rust emitter closed before returning annotations')
			);
		}
		return JSON.parse(response.value);
	}
	return {
		async position(offset: number, source: SourceFile) {
			return (await request('position ', [
				source.fileName,
				offset,
			])) as number;
		},
		async writeModule(
			sourceName: string,
			name: string,
			map: string,
			source: SourceFile,
			transformed: SourceFile,
			js: string
		) {
			const input = JSON.parse(map) as { mappings: string };
			await request('module ', [
				source.fileName,
				sourceName,
				name,
				[input.mappings, source.text, transformed.text, js],
			]);
		},
		async manifest(
			properties: Iterable<string>,
			slots: string[],
			identities: Map<string, string>,
			privateNames?: Set<string>,
			boundary?: { eligible: Set<string>; blocked: Set<string> }
		) {
			// Preserve lone UTF-16 surrogates in names across the UTF-8 pipe.
			const quote = (value: string) => JSON.stringify(value);
			await request('manifest ', [
				Array.from(properties, quote),
				slots,
				Array.from(identities, ([key, slot]) => [quote(key), slot]),
				privateNames && Array.from(privateNames, quote),
				boundary && [
					Array.from(boundary.eligible, quote),
					Array.from(boundary.blocked, quote),
				],
			]);
		},
		async calls(applications: CallSite[], wrappers: Wrappers) {
			return (await request('calls ', [applications, [...wrappers]])) as [
				number,
				boolean,
			][];
		},
		async emit(
			source: SourceFile,
			edits: Edit[],
			plan: ReturnType<ReturnType<typeof typePrinter>['finish']> = {
				records: [],
				projections: [],
				declarations: [],
				cycles: [],
			},
			docs: Map<Edit, Doc> = new Map(),
			fields: Map<number, { name: string; type: string }> = new Map(),
			views: Map<Edit, [ViewKind, string]> = new Map()
		) {
			// Tuple cast simplification can splice earlier edits during traversal.
			// Assign indices only after the insertion order is final.
			const signatures: [number, Doc][] = [];
			const casts: View[] = [];
			for (const [index, edit] of edits.entries()) {
				const view = views.get(edit);
				if (view) casts.push([index, ...view]);
				const doc = docs.get(edit);
				if (doc) signatures.push([index, doc]);
			}
			const text = (await request('', [
				source.fileName,
				[
					source.text,
					edits,
					plan.records,
					plan.projections,
					plan.declarations,
					plan.cycles,
					signatures,
					casts,
					Array.from(fields, ([offset, { name, type }]) => [
						offset,
						name,
						type,
					]),
				],
			])) as string;
			return text;
		},
		async close() {
			child.stdin.end();
			await closed;
			if (failure) throw failure;
		},
	};
}

// Test the proposed layout with TypeScript before composing it with the
// ordinary untyped minimizations. A structural assignment may carry a row
// between two unrelated symbols, even without an explicit property read.
async function validationLayer(
	native: ReturnType<typeof nativeEmitter>,
	typed: ReturnType<typeof typedFields>
) {
	const byFile = new Map<SourceFile, Edit[]>();
	for (const [src, list] of typed.edits) byFile.set(src, [...list]);
	for (const [node, name] of typed.names) {
		const source = node.getSourceFile();
		const edits = byFile.get(source) ?? [];
		edits.push(identifyField(node, name, source));
		byFile.set(source, edits);
	}
	const layer: [string, string][] = [];
	for (const [source, edits] of byFile) {
		layer.push([source.fileName, await native.emit(source, edits)]);
	}
	return { layer, byFile: new Set(byFile.keys()) };
}

// A fallback returning [] often infers never[], even when its call produces
// T[] | never[] in a context expecting readonly T[]. Closure has no never
// element type. Use T[] when the context agrees or the union alone determines
// the type of an inferred const. In the latter case never[] adds no
// element types and widening to the other branch preserves the union.
function emptyFallback(checker: Checker, fn: Node, result: Type) {
	if (
		!isArrowFunction(fn) ||
		fn.type ||
		!isArrayLiteralExpression(fn.body) ||
		fn.body.elements.length ||
		!isCallExpression(fn.parent) ||
		!result.isTypeReference() ||
		!checker.isArrayType(result) ||
		!(checker.getTypeArguments(result)[0]!.flags & TypeFlags.Never)
	)
		return;
	const call = fn.parent;
	if (call.typeArguments?.length || call.arguments.some(isSpreadElement))
		return;
	const resultType = checker.getTypeAtLocation(call);
	if (!resultType.isUnionType()) return;
	const types = resultType.getTypes();
	if (types.length !== 2 || !types.some(t => t.id === result.id)) return;
	const other = types.find(t => t.id !== result.id);
	if (
		!other?.isTypeReference() ||
		other.getTarget().id !== result.getTarget().id
	)
		return;
	const context = checker.getContextualType(call);
	if (context) {
		if (
			!context.isTypeReference() ||
			!checker.isArrayType(context) ||
			checker.getTypeArguments(context)[0]!.id !==
				checker.getTypeArguments(other)[0]!.id
		)
			return;
	} else {
		const decl = call.parent;
		if (
			!isVariableDeclaration(decl) ||
			decl.initializer !== call ||
			decl.type ||
			!isIdentifier(decl.name) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			checker.getTypeAtLocation(decl.name).id !== resultType.id
		)
			return;
	}
	if (independentBranch(checker, fn)) return other;
}

// A throw-only callback has no observable return. Use the successful
// sibling's signature only when the checker sees exactly that result
// at the union, and this branch cannot affect another parameter.
function throwingFallback(checker: Checker, fn: Node) {
	if (!isArrowFunction(fn)) return;
	const inner = isArrowFunction(fn.body) ? fn.body : fn;
	const outer = inner.parent;
	if (
		!isArrowFunction(outer) ||
		outer.body !== inner ||
		outer.type ||
		inner.type ||
		!isBlock(inner.body) ||
		inner.body.statements.length !== 1 ||
		inner.body.statements[0]?.kind !== SyntaxKind.ThrowStatement ||
		!isCallExpression(outer.parent)
	)
		return;
	const call = outer.parent;
	const branch = checker.getTypeAtLocation(inner);
	const combined = checker.getTypeAtLocation(call);
	if (
		!combined.isUnionType() ||
		!combined.getTypes().some(t => t.id === branch.id)
	)
		return;
	function signature(t: Type) {
		const calls = checker.getSignaturesOfType(t, SignatureKind.Call);
		const sig = calls[0];
		if (
			sig &&
			calls.length === 1 &&
			!sig.getTypeParameters().length &&
			!sig.getThisParameter() &&
			!sig.hasRestParameter
		)
			return sig;
	}
	const own = signature(branch),
		merged = signature(combined);
	if (
		!own ||
		!merged ||
		!(checker.getReturnTypeOfSignature(own).flags & TypeFlags.Never)
	)
		return;
	const output = checker.getReturnTypeOfSignature(merged);
	if (output.flags & (TypeFlags.AnyOrUnknown | TypeFlags.Never)) return;
	const parameters = own.getParameters();
	const peer = combined.getTypes().find(t => {
		const sig = signature(t);
		return (
			sig &&
			checker.getReturnTypeOfSignature(sig).id === output.id &&
			sig.getParameters().length === parameters.length &&
			sig
				.getParameters()
				.every(
					(p, i) =>
						checker.getTypeOfSymbol(p).id ===
						checker.getTypeOfSymbol(parameters[i]!).id
				) &&
			checker.isTypeAssignableTo(branch, t)
		);
	});
	if (peer && independentBranch(checker, outer))
		return fn === inner ? output : peer;
}

// The callback result must be an independent type parameter returned
// directly as a union arm. Other occurrences may constrain the result.
function independentBranch(checker: Checker, fn: Node) {
	if (!isArrowFunction(fn) || !isCallExpression(fn.parent)) return false;
	const call = fn.parent;
	if (call.typeArguments?.length || call.arguments.some(isSpreadElement))
		return false;
	const signatures = checker.getSignaturesOfType(
		checker.getTypeAtLocation(call.expression),
		SignatureKind.Call
	);
	const sig = signatures[0];
	if (!sig || signatures.length !== 1 || sig.hasRestParameter) return;
	const decl = sig.declaration?.resolve();
	if (
		!decl ||
		!isSignatureDeclaration(decl) ||
		sig.getThisParameter() ||
		decl.parameters.some(p => !p.type) ||
		!decl.type ||
		!isUnionTypeNode(decl.type)
	)
		return;
	const callback = decl.parameters[call.arguments.indexOf(fn)]?.type;
	if (
		!callback ||
		!isFunctionTypeNode(callback) ||
		!isTypeReferenceNode(callback.type) ||
		!isIdentifier(callback.type.typeName)
	)
		return;
	const name = callback.type.typeName.text;
	const variable = decl.typeParameters?.find(t => t.name.text === name);
	const arm = decl.type.types.find(
		t =>
			isTypeReferenceNode(t) &&
			isIdentifier(t.typeName) &&
			t.typeName.text === name
	);
	if (!variable || variable.constraint || variable.defaultType || !arm)
		return;
	// A second parameter can consume this callback's result, constraining
	// its type independently of the surrounding array context.
	const output = callback.type,
		binding = variable.name;
	let shared = false;
	function visit(node: Node) {
		if (shared || node === binding || node === output || node === arm)
			return;
		// A type query such as ReturnType<typeof callback> can refer
		// to this result without mentioning its type parameter.
		if (
			node.kind === SyntaxKind.TypeQuery ||
			(isIdentifier(node) && node.text === name)
		)
			shared = true;
		node.forEachChild(visit);
	}
	decl.typeParameters?.forEach(visit);
	decl.parameters.forEach(visit);
	visit(decl.type);
	return !shared;
}

// Closure retains every source element after a type-predicate filter
// or find. Only transfer a verified library overload's narrower union.
function narrowedSelection(checker: Checker, call: CallExpression) {
	const fn = call.expression;
	if (
		!isPropertyAccessExpression(fn) ||
		!['filter', 'find', 'findLast'].includes(fn.name.text)
	)
		return false;
	const decl = checker.getResolvedSignature(call)?.declaration?.resolve();
	if (
		!decl ||
		!isMethodSignatureDeclaration(decl) ||
		!decl.typeParameters?.length ||
		!/[/\\]lib\.es(?:5|2015\.core|2023\.array)\.d\.ts$/.test(
			decl.getSourceFile().fileName
		)
	)
		return false;
	const source = checker.getNonNullableType(
		checker.getTypeAtLocation(fn.expression)
	);
	if (
		!(source.isUnionType() ? source.getTypes() : [source]).every(
			t => t.isTupleType() || checker.isArrayType(t)
		)
	)
		return false;
	const input = checker.getIndexTypeOfType(source, IndexKind.Number);
	if (!input?.isUnionType()) return false;
	const type = checker.getTypeAtLocation(call);
	const filter = fn.name.text === 'filter';
	const output = filter
		? checker.getIndexTypeOfType(
				checker.getNonNullableType(type),
				IndexKind.Number
			)
		: type;
	if (!output || output.id === input.id) return false;
	const remaining = new Set(input.getTypes().map(t => t.id));
	for (const item of output.isUnionType() ? output.getTypes() : [output]) {
		if (
			!remaining.delete(item.id) &&
			(filter || !(item.flags & TypeFlags.Undefined))
		)
			return false;
	}
	return remaining.size > 0;
}

// A flatMap callback can infer [] or never[] as one alternative.
// Only the flattened elements survive the call. Use the result array
// if every branch is assignable, preserving tuple positions elsewhere.
function flatMapReturn(checker: Checker, node: Node, result: Type) {
	const call = node.parent;
	if (
		!result.isUnionType() ||
		!isArrowFunction(node) ||
		node.type ||
		!isCallExpression(call) ||
		call.arguments[0] !== node ||
		call.typeArguments?.length ||
		!isPropertyAccessExpression(call.expression) ||
		call.expression.name.text !== 'flatMap'
	)
		return;
	const declaration = checker
		.getResolvedSignature(call)
		?.declaration?.resolve();
	if (
		!declaration ||
		!/[/\\]lib\.es2019\.array\.d\.ts$/.test(
			declaration.getSourceFile().fileName
		)
	)
		return;
	const empty = result
		.getTypes()
		.some(t =>
			t.isTupleType()
				? !t.getTarget().elementFlags.length
				: checker.isArrayType(t) &&
					(checker.getIndexTypeOfType(t, IndexKind.Number)?.flags ??
						0) & TypeFlags.Never
		);
	if (!empty) return;
	const array = checker.getTypeAtLocation(call);
	return checker.isArrayType(array) &&
		checker.isTypeAssignableTo(result, array)
		? array
		: undefined;
}

async function annotate(
	native: ReturnType<typeof nativeEmitter>,
	moduleId: number,
	registry: ReturnType<typeof typeRegistry>,
	source: SourceFile,
	checker: Checker,
	known: Map<number, Adapter>,
	records: ReturnType<ReturnType<typeof recordGraph>['allocate']> | undefined,
	typed: ReturnType<typeof typedFields> | undefined,
	properties?: Set<string>,
	privateNames?: Set<string>,
	boundary?: { eligible: Set<string>; blocked: Set<string> }
) {
	const {
		print,
		patternType,
		narrowedTemplate,
		templateName,
		bindMethodTemplates,
		enter,
		specialize,
		needsInstance,
		dualProtocol,
		constructType,
		callType,
		libraryName,
		resolvedMember,
		pathCall,
		alias,
		projectedFields,
		changingSiblings,
		growingCall,
		templateRows,
		owners,
		rest,
		finish,
	} = typePrinter(checker, source, typed, moduleId, registry, records);
	const fields = new Map<number, { name: string; type: string }>();
	const edits: Edit[] = [];
	// Keep the boundaries visible to overlap checks. Only surviving edits
	// are assigned indices when we send the module to the native emitter.
	const views = new Map<Edit, [ViewKind, string]>();
	function annotationAt(
		pos: number,
		type: string,
		kind: ViewKind = 'field'
	): Edit {
		const marker: Edit = [pos, pos, ''];
		views.set(marker, [kind, type]);
		return marker;
	}
	function castAt(
		start: number,
		end: number,
		type: string,
		kind: Exclude<ViewKind, 'field'> = 'group'
	): [Edit, Edit] {
		return [annotationAt(start, type, kind), [end, end, '']];
	}
	const docs = new Map<Edit, Doc>();
	function document(start: number, doc: Doc) {
		const edit: Edit = [start, start, ''];
		edits.push(edit);
		docs.set(edit, doc);
	}
	edits.push(...(typed?.edits.get(source) ?? []));
	forwardingCalls(source, checker, edits, known);
	const invocations = inlineAdapters(source, checker, known, edits);
	localValues(source, checker, edits);
	const tupleRests = new Map<number, string>();
	const tupleNames = new Set<string>();
	const positions = new Map<number, RecordLayout | undefined>();
	// A fresh object has no record template arguments for Closure to
	// infer. Instantiate the callee so both the literal and its selected
	// field's result retain the checker's concrete types.
	function literalMember(call: CallExpression, sig: Signature) {
		const [arg] = call.arguments;
		if (
			call.arguments.length !== 1 ||
			!arg ||
			!isObjectLiteralExpression(arg) ||
			!arg.properties.every(
				p =>
					isSpreadAssignment(p) ||
					isShorthandPropertyAssignment(p) ||
					(isPropertyAssignment(p) && !isComputedPropertyName(p.name))
			) ||
			sig.getParameters().length !== 1 ||
			sig.hasRestParameter ||
			sig.getThisParameter()
		)
			return false;
		const result = checker.getReturnTypeOfSignature(sig);
		if (!result.isConditionalType()) return false;
		const actual = checker.getNonNullableType(
			checker.getTypeAtLocation(call)
		);
		if (!scalar(actual)) {
			// A result cast alone cannot check a fresh literal's field types.
			// Bind concrete data rows here; keep tuple and callable projections
			// on their specialized paths.
			if (
				!actual.isObjectType() ||
				!(actual.objectFlags & ObjectFlags.Anonymous)
			)
				return false;
			const fields = checker.getPropertiesOfType(actual);
			if (
				!fields.length ||
				!checker.getTypeOfSymbol(fields).every(t => scalar(t))
			)
				return false;
		}
		const row = checker.getTypeOfSymbol(sig.getParameters()[0]!);
		return (
			row.isTypeReference() &&
			!libraryName(row) &&
			checker
				.getTypeOfSymbol(checker.getPropertiesOfType(row))
				.some(t => t.id === result.id)
		);
	}
	// Closure infers a record's template from the argument even if none of
	// its fields use that parameter. TS can explicitly select an unrelated
	// result. Specialize the callee because a disjoint result cast is invalid.
	function explicitRecordResult(call: CallExpression, sig: Signature) {
		if (
			!call.typeArguments?.length ||
			sig.hasRestParameter ||
			call.arguments.some(isSpreadElement)
		)
			return;
		const output = checker.getReturnTypeOfSignature(sig);
		if (!output.isTypeParameter()) return;
		const index = sig
			.getTypeParameters()
			.findIndex(t => t.id === output.id);
		const selected = call.typeArguments[index];
		if (!selected) return;
		const resolved = checker.getResolvedSignature(call);
		if (!resolved) return;
		const result = checker.getTypeAtLocation(selected);
		const unknown =
			TypeFlags.Instantiable | TypeFlags.AnyOrUnknown | TypeFlags.Never;
		if (result.flags & unknown) return;
		// Reuse the actual record only if all other type arguments and
		// sibling tuple slots keep the resolved parameter's exact types.
		function matches(input: Type, actual: Type) {
			if (input.id === actual.id) return true;
			if (
				!input.isTypeReference() ||
				!actual.isTypeReference() ||
				input.getTarget().id !== actual.getTarget().id ||
				!input.getTarget().isClassOrInterface() ||
				libraryName(input)
			)
				return false;
			const values = checker.getTypeArguments(actual);
			let changed = false;
			for (const [i, t] of checker.getTypeArguments(input).entries()) {
				const value = values[i];
				if (t.id === value?.id) continue;
				if (!value || t.id !== result.id || value.flags & unknown)
					return false;
				changed = true;
			}
			if (
				!changed ||
				checker.getIndexInfosOfType(input).length ||
				checker.getSignaturesOfType(input, SignatureKind.Call).length ||
				checker.getSignaturesOfType(input, SignatureKind.Construct)
					.length
			)
				return false;
			const fields = checker.getPropertiesOfType(input);
			const members = checker.getPropertiesOfType(actual);
			if (fields.length !== members.length) return false;
			const a = checker.getTypeOfSymbol(fields);
			const b = checker.getTypeOfSymbol(members);
			return fields.every(
				(p, i) => p.name === members[i]!.name && a[i]!.id === b[i]!.id
			);
		}
		const args = new Map<number, Type>();
		resolved.getParameters().forEach((param, i) => {
			const arg = call.arguments[i];
			if (!arg) return;
			const input = checker.getTypeOfSymbol(param);
			const actual = checker.getTypeAtLocation(arg);
			if (input.id === actual.id) return;
			if (
				input.isTupleType() &&
				actual.isTupleType() &&
				input.getTarget().id === actual.getTarget().id
			) {
				const items = checker.getTypeArguments(actual);
				const fields = checker.getTypeArguments(input);
				if (
					fields.some((t, j) => t.id !== items[j]?.id) &&
					fields.every((t, j) => !!items[j] && matches(t, items[j]!))
				)
					args.set(i, actual);
			} else if (matches(input, actual)) args.set(i, actual);
		});
		return args.size ? args : undefined;
	}

	// Following a recursive conditional through successive calls can
	// leave Closure with the union of all phases. The checker may have
	// already selected a single record for this invocation.
	function conditionalResult(call: CallExpression, signature: Signature) {
		const result = checker.getReturnTypeOfSignature(signature);
		if (
			!(result.isUnionType() || result.isConditionalType()) ||
			!checker.getTypeAtLocation(call).isObjectType()
		)
			return false;
		return signature.getParameters().some(param => {
			const type = checker.getTypeOfSymbol(param);
			return (
				type.isTypeReference() &&
				!libraryName(type) &&
				checker.getTypeArguments(type).some(t => t.isTypeParameter()) &&
				checker
					.getTypeOfSymbol(checker.getPropertiesOfType(type))
					.some(t => t.isConditionalType())
			);
		});
	}
	// An extern accepting (Event) => void rejects a narrower listener.
	// TS can select its input from the same key passed to the outer
	// method. Cache this shape on the generic signature, never its result.
	const indexedCallbacks = new Map<number, boolean>();
	function indexedCallback(target: Signature) {
		const known = indexedCallbacks.get(target.id);
		if (known !== undefined) return known;
		const keys = target.getTypeParameters();
		const keyed = (input: Type) =>
			input.isIndexedAccessType() &&
			keys.some(p => p.id === input.getIndexType().id);
		const inputs = checker.getTypeOfSymbol(target.getParameters());
		const result = inputs.some(input =>
			checker
				.getSignaturesOfType(input, SignatureKind.Call)
				.some(cb =>
					checker.getTypeOfSymbol(cb.getParameters()).some(keyed)
				)
		);
		indexedCallbacks.set(target.id, result);
		return result;
	}
	// A structural record stores overloads as a union of functions.
	// Project the selected method on the receiver so Closure can check
	// its arguments without detaching this or breaking optional access.
	function overloadedCallback(
		call: CallExpression,
		signatures: readonly Signature[],
		callee: Type
	) {
		const expr = call.expression;
		if (signatures.length < 2 || !isPropertyAccessExpression(expr))
			return false;
		const receiver = checker.getNonNullableType(
			checker.getTypeAtLocation(expr.expression)
		);
		// A union of tuple receivers has no single library symbol.
		// Resolve the declaration first so native filters retain the
		// narrowed result, even alongside user-defined augmentations.
		const sig = checker.getResolvedSignature(call);
		const decl = sig?.declaration?.resolve();
		const builtin = libraryName(receiver);
		const standard =
			decl &&
			registry.program.isSourceFileDefaultLibrary(decl.getSourceFile());
		if (!standard) {
			if (decl && (builtin || libraryName(callee))) return true;
			if (!builtin && !libraryName(callee)) {
				return (
					!!(call.flags & NodeFlags.OptionalChain) ||
					!optionalOverload(checker, signatures)
				);
			}
		} else if (!builtin && !libraryName(callee)) return false;
		if (builtin) {
			// The extern may expose only the common base of an overloaded
			// lookup. TS instantiates Map[K] (or List<Map[K]>) for this
			// key. Preserve that selection, including nullable returns.
			const target = sig?.getTarget();
			// A dynamic key can select a non-generic fallback whose
			// declared base is still more specific than Closure's extern.
			if (
				sig &&
				!target &&
				!sig.getTypeParameters().length &&
				checker.getReturnTypeOfSignature(sig).isClassOrInterface() &&
				signatures.some(
					s =>
						s.getTypeParameters().length &&
						checker
							.getReturnTypeOfSignature(s)
							.isIndexedAccessType()
				)
			)
				return 'result';
			if (!target || !target.getTypeParameters().length) return false;
			if (indexedCallback(target)) return true;
			const returned = checker.getNonNullableType(
				checker.getReturnTypeOfSignature(target)
			);
			const slots = returned.isTypeReference()
				? checker.getTypeArguments(returned)
				: [returned];
			const lookup = slots.some(slot => {
				const indexed = slot.isIndexedAccessType();
				const key = indexed ? slot.getIndexType() : slot;
				if (
					!key.isTypeParameter() ||
					!target.getTypeParameters().some(p => p.id === key.id)
				)
					return false;
				// An explicit type argument can also select a subtype
				// directly on an overload returning a bounded template.
				return (
					indexed ||
					(!!call.typeArguments?.length &&
						!!key.getConstraint()?.isObjectType())
				);
			});
			if (!lookup) return false;
			// Preserve the extern's argument checks on direct calls. Project
			// the receiver when a cast would break short-circuiting or
			// Closure would retain the extern's original numeric index.
			if (
				call.flags & NodeFlags.OptionalChain ||
				(isElementAccessExpression(call.parent) &&
					call.parent.expression === call)
			)
				return true;
			return 'result';
		}

		if (
			!receiver.isTypeReference() ||
			!receiver.getTarget().isClassOrInterface() ||
			!signatures.some(s => s.getTypeParameters().length) ||
			!checker.getTypeArguments(receiver).length
		)
			return false;
		if (!sig?.getTarget()?.getTypeParameters().length) return false;
		return checker
			.getTypeOfSymbol(sig.getParameters())
			.some(
				type =>
					checker.getSignaturesOfType(type, SignatureKind.Call)
						.length > 0
			);
	}
	// In an inherited ambient record, Closure interprets a method returning
	// this as the declaring base. Keep its parameter checks and recover
	// the instantiated subtype only on the completed call.
	function inheritedThis(expr: Expression, signatures: readonly Signature[]) {
		if (
			signatures.length !== 1 ||
			!(
				isPropertyAccessExpression(expr) ||
				isElementAccessExpression(expr)
			)
		)
			return false;
		const sig = signatures[0]!;
		const decl = sig.declaration?.resolve();
		if (
			!decl ||
			!isMethodSignatureDeclaration(decl) ||
			decl.type?.kind !== SyntaxKind.ThisType ||
			!decl.getSourceFile().isDeclarationFile
		)
			return false;
		const result = checker.getReturnTypeOfSignature(sig);
		const owner = result.getSymbol()?.declarations?.[0]?.resolve();
		return (
			!!owner &&
			owner !== decl.parent &&
			isInterfaceDeclaration(owner) &&
			!!owner.heritageClauses?.length &&
			owner.getSourceFile().isDeclarationFile &&
			!libraryName(result)
		);
	}
	// When a method is invoked via Function.call, apply or bind during
	// an optional chain, specialize the original method at the root.
	// A cast on the extracted member itself would end short-circuiting.
	function optionalAdapter(call: CallExpression) {
		const expr = call.expression;
		const bound = isCallExpression(expr);
		const adapter = bound ? expr.expression : expr;
		if (
			!isPropertyAccessExpression(adapter) ||
			!(bound
				? adapter.name.text === 'bind'
				: adapter.name.text === 'apply' || adapter.name.text === 'call')
		)
			return;
		const member = adapter.expression;
		if (
			!isPropertyAccessExpression(member) ||
			!(member.flags & NodeFlags.OptionalChain)
		)
			return;
		const decl = checker
			.getResolvedSignature(bound ? expr : call)
			?.declaration?.resolve();
		if (
			!decl ||
			!isMethodSignatureDeclaration(decl) ||
			!isInterfaceDeclaration(decl.parent) ||
			decl.parent.name.text !== 'CallableFunction' ||
			!decl.getSourceFile().fileName.endsWith('lib.es5.d.ts')
		)
			return;
		const type = checker.getNonNullableType(
			checker.getTypeAtLocation(member)
		);
		const signatures = checker.getSignaturesOfType(
			type,
			SignatureKind.Call
		);
		if (!inheritedThis(member, signatures)) return;
		const signature = signatures[0]!;
		if (
			signature.getTypeParameters().length ||
			signature.getThisParameter() ||
			checker.getNonNullableType(checker.getTypeAtLocation(call)).id !==
				checker.getReturnTypeOfSignature(signature).id
		)
			return;
		const next = call.parent;
		// Leave a subsequent fluent call to its own path projection.
		// Including the entire derived result here makes Closure compare
		// both recursive records before checking the next call.
		if (
			isPropertyAccessExpression(next) &&
			isCallExpression(next.parent) &&
			next.parent.expression === next &&
			inheritedThis(
				next,
				checker.getSignaturesOfType(
					checker.getNonNullableType(checker.getTypeAtLocation(next)),
					SignatureKind.Call
				)
			)
		)
			return;
		return { member, signature };
	}
	// A homomorphic map over a generic array has structural members until
	// TS instantiates it as an array or tuple. Closure cannot apply that
	// transformation to a nested type argument at a method call.
	function mappedArrayResult(signatures: readonly Signature[]) {
		if (signatures.length !== 1) return false;
		const sig = signatures[0]!;
		const target = sig.getTarget();
		if (
			!target ||
			target.getParameters().length ||
			target.getTypeParameters().length ||
			target.getThisParameter()
		)
			return false;
		const declared = checker.getReturnTypeOfSignature(target);
		if (!declared.isTypeReference()) return false;
		const args = checker.getTypeArguments(declared);
		if (!args.some(t => t.isMappedType())) return false;
		const actual = checker.getReturnTypeOfSignature(sig);
		if (
			!actual.isTypeReference() ||
			actual.getTarget().id !== declared.getTarget().id
		)
			return false;
		return checker
			.getTypeArguments(actual)
			.some(
				(arg, i) =>
					args[i]?.isMappedType() &&
					(arg.isTupleType() ||
						checker.isArrayType(arg) ||
						(arg.isMappedType() && checker.isArrayLikeType(arg)))
			);
	}
	// An inherited property declared as T[K] can retain just its constraint.
	// Carry the specialized type to the property read, never to an assignment.
	function projectedRead(node: Node) {
		const key = isPropertyAccessExpression(node)
			? node.name
			: isElementAccessExpression(node) &&
					isStringLiteral(node.argumentExpression)
				? node.argumentExpression
				: undefined;
		if (!key) return false;
		const parent = node.parent;
		if (
			!valueRead(node) &&
			!(
				(isPropertyAccessExpression(parent) ||
					isElementAccessExpression(parent)) &&
				parent.expression === node
			)
		)
			return false;
		return checker.getSymbolAtLocation(key)?.declarations?.some(ref => {
			const field = ref.resolve();
			return (
				field &&
				isPropertySignatureDeclaration(field) &&
				field.type?.kind === SyntaxKind.IndexedAccessType
			);
		});
	}
	// TS can widen a projection through explicit type arguments, a
	// wider local binding or an instantiation expression. Closure infers
	// from the initializer alone and may even select the opposite arm.
	const indexedReturns = new Map<number, boolean>();
	// Closure cannot infer an input of the form T[K] from a separate
	// object and key. Restore it only when the call resolved a concrete type.
	function resolvedIndexInput(
		call: CallExpression,
		signatures: readonly Signature[]
	) {
		if (
			signatures.length !== 1 ||
			!signatures[0]!.getTypeParameters().length
		)
			return false;
		return signatures[0]!.getParameters().some((p, i) => {
			if (!checker.getTypeOfSymbol(p).isIndexedAccessType()) return false;
			const actual = checker.getResolvedSignature(call)?.getParameters()[
				i
			];
			return (
				!!actual &&
				!(
					checker.getTypeOfSymbol(actual).flags &
					(TypeFlags.Instantiable |
						TypeFlags.AnyOrUnknown |
						TypeFlags.Never)
				)
			);
		});
	}
	function indexedReturn(signatures: readonly Signature[]) {
		if (signatures.length !== 1) return false;
		const sig = signatures[0]!;
		const declared = sig.getTarget() ?? sig;
		if (!declared.getTypeParameters().length) return false;
		const cached = indexedReturns.get(declared.id);
		if (cached !== undefined) return cached;
		const result = containsIndex(
			checker.getReturnTypeOfSignature(declared),
			new Set(declared.getTypeParameters().map(ownerKey))
		);
		indexedReturns.set(declared.id, result);
		return result;
	}
	function containsIndex(result: Type, params: ReadonlySet<number>) {
		// Two sibling instantiations of a wrapper can project different
		// fields. Stop only when its declaration recurs on the active path;
		// a growing argument can create fresh type ids indefinitely.
		const types: (Type | { leave: number | Node })[] = [result];
		const active = new Set<number | Node>();
		const visited = new Set<number>();
		function enter(id: number | Node) {
			if (active.has(id)) return false;
			active.add(id);
			types.push({ leave: id });
			return true;
		}
		while (types.length) {
			let type = types.pop()!;
			if ('leave' in type) {
				active.delete(type.leave);
				continue;
			}
			if (visited.has(type.id)) continue;
			visited.add(type.id);
			// A variadic spread can erase its alias and instantiate a fresh
			// tuple on each step. Follow its payloads and sibling fields but
			// omit the proved back edges.
			if (variadicSteps.has(type)) {
				const edge = expandingArrayEdge(type, checker);
				if (edge?.cuts) {
					for (const child of edge.cuts) visited.add(child.id);
					for (const payload of edge.payloads) types.push(payload);
				}
			}
			const alias = type.getAliasSymbol();
			if (alias) {
				for (const arg of type.getAliasTypeArguments()) types.push(arg);
				if (!enter(alias.id)) continue;
			}
			if (type.isUnionType() || type.isIntersectionType()) {
				for (const child of type.getTypes()) types.push(child);
			} else if (type.isObjectType()) {
				if (type.isTypeReference()) {
					const args = checker.getTypeArguments(type);
					for (const arg of args) types.push(arg);
					if (
						!type.getTarget().isClassOrInterface() ||
						!args.some(
							t => t.isTypeParameter() && params.has(ownerKey(t))
						) ||
						libraryName(type)
					)
						continue;
				} else if (!(type.objectFlags & ObjectFlags.Anonymous))
					continue;
				const owner = !alias && type.getSymbol();
				if (owner && !enter(owner.id)) continue;
				for (const sig of checker.getSignaturesOfType(
					type,
					SignatureKind.Call
				)) {
					types.push(checker.getReturnTypeOfSignature(sig));
					for (const param of sig.getParameters())
						types.push(checker.getTypeOfSymbol(param));
				}
				for (const field of checker.getPropertiesOfType(type))
					types.push(checker.getTypeOfSymbol(field));
				for (const info of checker.getIndexInfosOfType(type))
					types.push(info.valueType);
			}
			if (type.isConditionalType()) {
				const root = type.getRoot();
				const node = root.node.resolve();
				if (!node || root.inferTypeParameters.length || !enter(node))
					continue;
				types.push(type.getTrueType(), type.getFalseType());
			}
			// A method returned by a factory can bind its own template.
			// Only specialize the factory for projections of its own inputs.
			let projected = false;
			while (type.isIndexedAccessType()) {
				const key = type.getIndexType();
				projected ||=
					!!(key.flags & TypeFlags.Number) ||
					(key.isUnionType() &&
						key.getTypes().every(t => t.isStringLiteralType()));
				type = type.getObjectType();
			}
			if (type.isSubstitutionType()) type = type.getBaseType();
			if (
				projected &&
				type.isTypeParameter() &&
				params.has(ownerKey(type))
			)
				return true;
		}
		return false;
	}
	// Parenthesizing the first token of an expression statement can attach
	// it to the preceding line when its author relied on semicolon insertion.
	const boundaries = new Set<number>();
	function canCast(call: Node, separate = false) {
		let current: Node = call;
		while (current.parent && current.pos === current.parent.pos) {
			current = current.parent;
			if (current.kind === SyntaxKind.ExpressionStatement) {
				if (
					current.pos === 0 ||
					source.text[current.pos - 1] === ';' ||
					source.text[current.pos - 1] === '{'
				)
					return true;
				const parent = current.parent;
				if (
					separate &&
					(isIfStatement(parent) ||
						((isForOfStatement(parent) ||
							isForInStatement(parent) ||
							isForStatement(parent) ||
							isWhileStatement(parent)) &&
							parent.statement === current))
				)
					return true;
				if (!separate || !(isBlock(parent) || isSourceFile(parent)))
					return false;
				// A completed control-flow block already separates statements.
				// Object literals and arrow bodies can still take a call suffix.
				if (source.text[current.pos - 1] === '}') {
					const prev = parent.statements.find(
						s => s.end === current.pos
					);
					if (
						prev &&
						(isBlock(prev) ||
							(isIfStatement(prev) &&
								isBlock(
									prev.elseStatement ?? prev.thenStatement
								)) ||
							((isForOfStatement(prev) ||
								isForInStatement(prev) ||
								isForStatement(prev) ||
								isWhileStatement(prev)) &&
								isBlock(prev.statement)))
					)
						return true;
				}
				// Insert one separator before every cast at this position,
				// including nested receivers such as x[1][0].
				boundaries.add(current.getStart(source));
				return true;
			}
		}
		return true;
	}
	// A destructured rest binding is itself a tuple, but Closure infers
	// one element union for the entire tail.
	function tupleTail(receiver: Node) {
		if (!isIdentifier(receiver)) return false;
		const binding = checker
			.getSymbolAtLocation(receiver)
			?.declarations?.[0]?.resolve();
		return (
			binding &&
			isBindingElement(binding) &&
			binding.dotDotDotToken &&
			isArrayBindingPattern(binding.parent)
		);
	}
	// Closure sees one array element union regardless of how the tuple was
	// obtained. A named alias may hide all evidence of a recursive child.
	function heterogeneous(tuple: Type) {
		return checker
			.getIndexTypeOfType(tuple, IndexKind.Number)
			?.isUnionType();
	}
	// Keep each field's optionality while projecting a fixed tuple slot
	// back to the base. Wrapping an intermediate link breaks short-circuiting.
	function optionalTuplePath(expression: Node) {
		const fields = [];
		// For obj.method?.(), project onto obj to preserve the method receiver.
		while (
			expression.flags & NodeFlags.OptionalChain ||
			(isCallExpression(expression.parent) &&
				expression.parent.expression === expression &&
				(isElementAccessExpression(expression) ||
					isPropertyAccessExpression(expression)))
		) {
			// The member reference can be grouped, but super itself cannot.
			if (
				(isPropertyAccessExpression(expression) ||
					isElementAccessExpression(expression)) &&
				expression.expression.kind === SyntaxKind.SuperKeyword
			)
				break;
			let field:
				| { name: Identifier }
				| { key: Expression }
				| { call: CallExpression };
			if (
				isPropertyAccessExpression(expression) &&
				isIdentifier(expression.name)
			)
				field = { name: expression.name };
			else if (isElementAccessExpression(expression))
				field = { key: expression.argumentExpression };
			else if (isCallExpression(expression)) field = { call: expression };
			else return;
			fields.push({
				field,
				base: expression.expression,
				optional: expression.questionDotToken,
			});
			expression = expression.expression;
		}
		if (expression.kind === SyntaxKind.SuperKeyword) return;
		return { expression, fields };
	}
	// Casting the optional receiver hides the narrowing of later
	// references to it, such as x?.get.call(x). Require TS to confirm
	// the narrowing at each argument, in case an earlier one reassigns x.
	function narrowArguments(
		path: NonNullable<ReturnType<typeof optionalTuplePath>>,
		receiver: Identifier,
		templates: readonly string[],
		call?: CallExpression
	) {
		const root = checker.getTypeAtLocation(receiver);
		const narrowed = checker.getNonNullableType(root);
		if (root.id === narrowed.id) return;
		const args = Array.from(call?.arguments ?? []);
		for (const { field } of path.fields)
			if ('call' in field) args.push(...field.call.arguments);
		for (const arg of args)
			if (isCallExpression(arg)) args.push(...arg.arguments);
			else if (
				isIdentifier(arg) &&
				arg.text === receiver.text &&
				!typedReads.has(arg) &&
				checker.getTypeAtLocation(arg).id === narrowed.id
			) {
				typedReads.add(arg);
				castGuard(arg, narrowed, arg, templates);
			}
	}
	function receiverView(
		optionalPath: ReturnType<typeof optionalTuplePath>,
		view: string,
		input: Type | undefined,
		templates: readonly string[]
	) {
		const nullable = (input: Type, view: string): string =>
			input.isUnionType()
				? '(' +
					[
						view,
						...input
							.getTypes()
							.filter(t => t.flags & TypeFlags.Nullable)
							.map(t => print(t, templates)),
					].join('|') +
					')'
				: view;
		let cast = input ? nullable(input, view) : view;
		if (optionalPath)
			for (const { field, base, optional } of optionalPath.fields) {
				if ('call' in field) {
					const view = pathCall(field.call, templates, cast);
					if (!view) {
						cast = '';
						break;
					}
					cast = view;
				} else if ('key' in field)
					cast =
						'!IObject<' +
						indexKey(field.key, templates) +
						', ' +
						cast +
						'>';
				else {
					const { name } = field;
					const key =
						typed?.names.get(name) ??
						records?.names.get(name) ??
						name.text;
					cast = '{' + key + ': ' + cast + '}';
				}
				if (optional)
					cast = nullable(checker.getTypeAtLocation(base), cast);
			}
		return cast;
	}
	// A key may narrow from string | number to one literal in TS. Closure
	// still checks the declared union on the original index expression.
	function indexKey(arg: Expression, templates: readonly string[]) {
		if (isStringLiteral(arg)) return 'string';
		if (isNumericLiteral(arg)) return 'number';
		const symbol =
			(isIdentifier(arg) || isPropertyAccessExpression(arg)) &&
			checker.getSymbolAtLocation(arg);
		const type = symbol
			? checker.getTypeOfSymbol(symbol)
			: checker.getTypeAtLocation(arg);
		return print(type, templates);
	}
	function restoreBinding(id: Identifier, binding: Node) {
		const symbol = checker.getSymbolAtLocation(id);
		if (symbol) {
			tupleNames.add(id.text);
			positions.set(symbol.id, records?.fields(binding));
		}
	}
	function returnedShorthand(id: Identifier) {
		const p = id.parent;
		if (!isShorthandPropertyAssignment(p) || id.text === '__proto__')
			return false;
		let obj: Node = p.parent;
		while (
			isParenthesizedExpression(obj.parent) ||
			isAssertionExpression(obj.parent) ||
			isSatisfiesExpression(obj.parent)
		)
			obj = obj.parent;
		return valueRead(obj);
	}
	function tupleRead(id: Identifier) {
		const p = id.parent;
		// Parenthesized identifiers remain references for prefix and
		// postfix updates. Leave assignment patterns unchanged.
		if (
			p.kind === SyntaxKind.PostfixUnaryExpression ||
			(isPrefixUnaryExpression(p) &&
				(p.operator === SyntaxKind.PlusPlusToken ||
					p.operator === SyntaxKind.MinusMinusToken))
		)
			return true;
		if (
			valueRead(id) ||
			isCallExpression(p) ||
			(isPropertyAssignment(p) && p.initializer === id)
		)
			return true;
		if (isElementAccessExpression(p)) return p.expression === id;
		if (!isPropertyAccessExpression(p) || p.expression !== id) return false;
		return canWrapAccess(p);
	}
	// A JSX tag such as <parts.Header/> cannot contain a cast.
	function canWrapAccess(access: Node) {
		while (isPropertyAccessExpression(access.parent))
			access = access.parent;
		return (
			access.parent.kind !== SyntaxKind.JsxOpeningElement &&
			access.parent.kind !== SyntaxKind.JsxSelfClosingElement &&
			access.parent.kind !== SyntaxKind.JsxClosingElement
		);
	}
	// Closure supplies the same element union to every position. In a
	// nested pattern this can demand an iterator on an unrelated scalar.
	// Local declarations can type each bound name while keeping the view
	// local to the initializer. Parameters need a separate input type.
	const annotated = new Set<Node>();
	const parameters = new Set<Node>();
	function nestedBindings(pattern: Node) {
		if (!isArrayBindingPattern(pattern)) return;
		const bindings = [];
		const arrays = [pattern];
		let mixed = false;
		for (const row of arrays) {
			const before = arrays.length;
			for (const entry of row.elements) {
				if (!isBindingElement(entry) || !entry.name) continue;
				if (isIdentifier(entry.name)) bindings.push(entry);
				else if (isArrayBindingPattern(entry.name))
					arrays.push(entry.name);
				else return;
			}
			if (!mixed && arrays.length > before) {
				const tuple = checker.getTypeAtLocation(row);
				const elements = tuple.isTupleType()
					? checker.getIndexTypeOfType(tuple, IndexKind.Number)
					: undefined;
				if (
					elements?.isUnionType() &&
					elements
						.getTypes()
						.some(t => !t.isTupleType() && !checker.isArrayType(t))
				)
					mixed = true;
			}
		}
		if (mixed) return bindings;
	}
	// A literal array is inferred as Array<?> by Closure. Type just the
	// indexed read so flow refinements and writes through wider aliases
	// elsewhere do not inherit a narrower type for the whole binding.
	function literalArrayRead(access: ElementAccessExpression, type: Type) {
		const use = access.parent;
		if (
			!isPropertyAccessExpression(use) ||
			use.expression !== access ||
			// The setter may accept a wider type than its getter.
			!(
				valueRead(use) ||
				(isPropertyAccessExpression(use.parent) &&
					use.parent.expression === use)
			) ||
			!isIdentifier(use.name) ||
			(!isIdentifier(access.expression) &&
				!isArrayLiteralExpression(access.expression)) ||
			!(
				isNumericLiteral(access.argumentExpression) ||
				(isIdentifier(access.argumentExpression) &&
					checker.getTypeAtLocation(access.argumentExpression).flags &
						TypeFlags.NumberLike)
			) ||
			!checker.isArrayType(type)
		)
			return false;
		let array: Node = access.expression;
		if (isIdentifier(array)) {
			const decl = checker
				.getSymbolAtLocation(array)
				?.declarations?.[0]?.resolve();
			if (
				!decl ||
				!isVariableDeclaration(decl) ||
				!isIdentifier(decl.name) ||
				!decl.initializer ||
				!constBindings(decl.parent.parent)
			)
				return false;
			array = decl.initializer;
		}

		if (!isArrayLiteralExpression(array) || !array.elements.length)
			return false;
		const item = checker.getTypeAtLocation(access);
		const slot =
			item.isObjectType() &&
			checker.getTypeOfPropertyOfType(item, use.name.text);
		return !!(slot && slot.flags & TypeFlags.Primitive);
	}
	function emittedExpression(input: Node) {
		// TypeScript strips parentheses around erasable assertions. Place
		// the Closure cast directly around the surviving expression.
		while (
			isAssertionExpression(input) ||
			isSatisfiesExpression(input) ||
			isNonNullExpression(input) ||
			isParenthesizedExpression(input)
		)
			input = input.expression;
		return input;
	}
	function unpack(pattern: Node, input: Node, templates: readonly string[]) {
		const bindings = nestedBindings(pattern);
		if (!bindings) return;

		input = emittedExpression(input);
		const start = input.getStart(source);
		if (
			edits.some(
				([a, b]) =>
					(a < start && start < b) || (a < input.end && input.end < b)
			)
		)
			return;
		const local: Edit[] = [];
		for (const entry of bindings) {
			const name = entry.name!;
			const type = print(
				checker.getTypeAtLocation(name),
				templates,
				records?.fields(entry)
			);
			const pos = name.getStart(source);
			local.push(annotationAt(pos, type));
			annotated.add(entry);
		}
		local.push(...castAt(start, input.end, '!Iterable<?>'));
		return local;
	}
	// An in-check narrows the receiver in TS, but Closure can still
	// see members that do not declare the checked property. Recover a
	// concrete surviving union member, without inventing a structural field.
	const guardedReceivers = new Set<number>();
	const typedReads = new Set<Node>();
	// A closed polymorphic callback can be typed directly at its call.
	// Keep its tuple view only if the enclosing call cannot take that cast.
	const tupleCallees = new Map<Node, { type: string; start: number }>();
	function guarded(receiver: Node, input: Type, key?: string) {
		if (
			!guardedReceivers.size ||
			typedReads.has(receiver) ||
			!(
				input.isObjectType() ||
				(key !== undefined && input.isUnionType())
			) ||
			!(isIdentifier(receiver) || isPropertyAccessExpression(receiver))
		)
			return false;
		const symbol = checker.getSymbolAtLocation(receiver);
		if (
			!symbol ||
			!guardedReceivers.has(symbol.id) ||
			(key !== undefined && !checker.getPropertyOfType(input, key))
		)
			return false;
		const declared = checker.getTypeOfSymbol(symbol);
		if (!declared.isUnionType() || declared.id === input.id) return false;
		const parts = declared.getTypes();
		return (
			// An in-check may retain more than one row. Require the
			// narrowed alternatives to come from the original union.
			(input.isUnionType() ? input.getTypes() : [input]).every(
				row => row.isObjectType() && parts.some(t => t.id === row.id)
			) &&
			parts.some(
				t =>
					!(t.flags & TypeFlags.Nullable) &&
					(key === undefined
						? t.id !== input.id
						: !checker.getPropertyOfType(t, key))
			)
		);
	}
	// A typed object or binding pattern can also erase a generic callback.
	// Specialize its reads via the same method path as a direct call.
	const fixedMembers = new Set<number>();
	function fixedProjection(
		actual: Type | undefined,
		fixed: Type | undefined
	) {
		if (
			!actual ||
			!fixed ||
			actual.id === fixed.id ||
			!indexedReturn(
				checker.getSignaturesOfType(actual, SignatureKind.Call)
			)
		)
			return false;
		const calls = checker.getSignaturesOfType(fixed, SignatureKind.Call);
		return (
			calls.length === 1 &&
			!calls[0]!.getTypeParameters().length &&
			checker.isTypeAssignableTo(actual, fixed)
		);
	}
	function projectedBindings(value: Node, binding: Node) {
		const members = isObjectBindingPattern(binding)
			? binding.elements
			: isObjectLiteralExpression(value)
				? value.properties
				: undefined;
		if (!members) return;
		const actual = checker.getTypeAtLocation(value),
			fixed = checker.getTypeAtLocation(binding);
		for (const element of members) {
			const name = isBindingElement(element)
				? (element.propertyName ?? element.name)
				: 'name' in element
					? element.name
					: undefined;
			if (
				!name ||
				!isIdentifier(name) ||
				!fixedProjection(
					checker.getTypeOfPropertyOfType(actual, name.text),
					checker.getTypeOfPropertyOfType(fixed, name.text)
				)
			)
				continue;
			const symbol =
				isBindingElement(element) && element.name
					? checker.getSymbolAtLocation(element.name)
					: checker.getPropertyOfType(fixed, name.text);
			if (symbol) fixedMembers.add(symbol.id);
		}
	}
	function fixedAlias(
		value: Node,
		binding: Node,
		templates: readonly string[]
	) {
		const input = emittedExpression(value);
		if (
			!(
				isIdentifier(input) ||
				isPropertyAccessExpression(input) ||
				isElementAccessExpression(input) ||
				isConditionalExpression(input) ||
				input.kind === SyntaxKind.ExpressionWithTypeArguments
			)
		)
			return;
		const fixed = checker.getTypeAtLocation(binding);
		if (fixedProjection(checker.getTypeAtLocation(input), fixed))
			castGuard(input, fixed, input, templates);
	}
	function castGuard(
		receiver: Node,
		input: Type,
		access: Node,
		templates: readonly string[]
	) {
		const start = receiver.getStart(source);
		if (
			!edits.some(
				([a, b]) =>
					(a <= start && start < b) ||
					(a < access.end && receiver.end < b)
			) &&
			canCast(access, true)
		) {
			const view = print(input, templates, records?.fields(receiver));
			if (view !== '?') edits.push(...castAt(start, receiver.end, view));
		}
	}
	// An explicitly typed parser declares the shape of its JSON result.
	// Only transfer that contract at one direct return site. An assertion,
	// a mixed body or an overload might hide a different value.
	function declaredJsonResult(
		node: Node,
		candidates: readonly Signature[],
		templates: readonly string[]
	) {
		if (
			!(isArrowFunction(node) || isFunctionExpression(node)) ||
			node.type ||
			candidates.length !== 1 ||
			!isVariableDeclaration(node.parent) ||
			!node.parent.type ||
			node.parent.initializer !== node
		)
			return;
		const result = checker.getReturnTypeOfSignature(candidates[0]!);
		if (
			result.flags &
			(TypeFlags.AnyOrUnknown |
				TypeFlags.Never |
				TypeFlags.Void |
				TypeFlags.Instantiable)
		)
			return;
		let call = node.body;
		if (isBlock(call)) {
			const last = call.statements.at(-1);
			if (
				!last ||
				!isReturnStatement(last) ||
				!last.expression ||
				!call.statements.every(
					s =>
						s === last ||
						isVariableStatement(s) ||
						s.kind === SyntaxKind.ExpressionStatement
				)
			)
				return;
			call = last.expression;
		}
		// Other APIs declared as any by TypeScript can have precise Closure
		// externs. Check both the standard parse signature and its receiver.
		if (
			!isCallExpression(call) ||
			!isPropertyAccessExpression(call.expression) ||
			call.expression.name.text !== 'parse' ||
			!isIdentifier(call.expression.expression) ||
			call.expression.expression.text !== 'JSON'
		)
			return;
		const lib = checker
			.getResolvedSignature(call)
			.declaration?.resolve()
			?.getSourceFile();
		if (
			!lib ||
			!/[/\\]lib\.es(5|[0-9]+\.json)\.d\.ts$/.test(lib.fileName) ||
			!checker
				.getSymbolAtLocation(call.expression.expression)
				?.declarations?.some(d => d.resolve()?.getSourceFile() === lib)
		)
			return;
		const start = call.getStart(source);
		if (edits.some(([a, b]) => a <= start && start < b)) return;
		const type = print(result, templates, records?.fields(node));
		if (type === '?') return;
		// JSON.parse returns Closure's top type (*).
		// The cast carries the same declared contract into the function body.
		edits.push(...castAt(start, call.end, type));
		return type;
	}

	const literalTemplates = new Map<Node, readonly string[]>();
	let enclosing: readonly string[] = [];
	// Keep a named signature only when the call forwards every template
	// unchanged, without constraints or explicit substitutions.
	function forwardsTemplates(call: CallExpression, sig: Signature) {
		const params = sig.getTypeParameters();
		if (
			!params.length ||
			call.typeArguments?.length ||
			call.arguments.length !== sig.getParameters().length ||
			call.arguments.some(isSpreadElement) ||
			params.some(p => p.getConstraint())
		)
			return false;
		const args = checker.getResolvedSignature(call)?.getTypeArguments();
		if (
			args?.length !== params.length ||
			!args.every(t => t.isTypeParameter() && !t.getConstraint())
		)
			return false;
		// A tuple or index can erase the parameter's position even when
		// TypeScript infers a bare template at the call. Require a direct
		// occurrence in a parameter or a non-generic callback signature.
		const unseen = new Set(params.map(t => t.id));
		for (const input of checker.getTypeOfSymbol(sig.getParameters())) {
			unseen.delete(input.id);
			const calls = checker.getSignaturesOfType(
				input,
				SignatureKind.Call
			);
			if (calls.length === 1) {
				const f = calls[0]!;
				if (f.getTypeParameters().length) continue;
				for (const p of checker.getTypeOfSymbol(f.getParameters()))
					unseen.delete(p.id);
				unseen.delete(checker.getReturnTypeOfSignature(f).id);
			}
		}
		return !unseen.size;
	}
	function callbackSource(expr: Node): Node | undefined {
		const seen = new Set<number>();

		while (isIdentifier(expr)) {
			const sym = checker.getSymbolAtLocation(expr);
			if (!sym || seen.has(sym.id)) return;
			seen.add(sym.id);
			const decl = sym.declarations?.[0]?.resolve();
			if (!decl) return;
			if (isBindingElement(decl)) return decl;
			if (
				!isVariableDeclaration(decl) ||
				!(decl.parent.flags & NodeFlags.Const) ||
				!decl.initializer
			)
				return;
			expr = emittedExpression(decl.initializer);
		}
		return expr;
	}
	// A callback returned as function(Bound): Bound has no template
	// binder in Closure. Use the instantiated signature at the invocation.
	function returnedCallback(expr: Node, signatures: readonly Signature[]) {
		// A returned overload set becomes a union of function types.
		// Select the resolved signature for load()(x) just as for f(x).
		if (isCallExpression(expr) && signatures.length > 1) return true;
		if (
			signatures.length !== 1 ||
			!(isIdentifier(expr) || isCallExpression(expr)) ||
			!signatures[0]!.getTypeParameters().length
		)
			return false;
		if (signatures[0]!.getTypeParameters().some(t => t.getConstraint())) {
			if (isCallExpression(expr)) return true;
			// A parameter or local alias can carry just the callback's
			// bound. Use the signature at this read, even after reassignment.
			const decl = checker
				.getSymbolAtLocation(expr)
				?.declarations?.[0]?.resolve();
			return (
				!!decl &&
				(isParameterDeclaration(decl) ||
					(isVariableDeclaration(decl) &&
						decl.initializer !==
							signatures[0]!.declaration?.resolve()))
			);
		}
		const source = callbackSource(expr);
		if (!source || !isCallExpression(source)) return false;
		// Even an unconstrained binder can disappear when the outer
		// call substitutes a callback for its own return template.
		const factory = checker.getResolvedSignature(source)?.getTarget();
		return (
			!!factory &&
			checker.getReturnTypeOfSignature(factory).isTypeParameter()
		);
	}
	// Object members can lose generic information when extracted.
	function extractedMember(
		call: CallExpression,
		type: Type,
		signatures: readonly Signature[]
	) {
		const expr = callbackSource(call.expression);
		if (!expr) return false;
		if (isBindingElement(expr))
			return (
				isObjectBindingPattern(expr.parent) &&
				isVariableDeclaration(expr.parent.parent) &&
				!!(expr.parent.parent.parent.flags & NodeFlags.Const)
			);
		// A namespace lookup preserves the exported function declaration.
		// Its templates are already bound, just as for a named import.
		if (
			signatures.length === 1 &&
			isPropertyAccessExpression(expr) &&
			isIdentifier(expr.expression)
		) {
			const decl = signatures[0]!.declaration?.resolve();
			if (
				decl &&
				isFunctionDeclaration(decl) &&
				decl.body &&
				decl.name &&
				!decl.getSourceFile().isDeclarationFile &&
				checker
					.getSymbolAtLocation(expr.expression)
					?.declarations?.[0]?.resolve()?.kind ===
					SyntaxKind.NamespaceImport &&
				checker.getTypeAtLocation(decl.name).id === type.id &&
				forwardsTemplates(call, signatures[0]!)
			)
				return false;
		}
		return (
			isElementAccessExpression(expr) || isPropertyAccessExpression(expr)
		);
	}
	// Closure checks quoted properties at record construction, but an
	// indexed access loses the member type. Type the receiver of this use
	// to preserve writes, method binding and short-circuit evaluation.
	function quotedAccess(
		statement: ElementAccessExpression,
		optionalPath: ReturnType<typeof optionalTuplePath>,
		templates: readonly string[]
	) {
		if (
			typedReads.has(statement) ||
			!canWrapAccess(statement) ||
			statement.expression.kind === SyntaxKind.SuperKeyword ||
			(!optionalPath &&
				statement.expression.flags & NodeFlags.OptionalChain)
		)
			return;
		const key = checker.getTypeAtLocation(statement.argumentExpression);
		const keys = key.isUnionType() ? key.getTypes() : [key];
		if (!keys.every(k => k.isStringLiteralType())) return;
		const input = checker.getTypeAtLocation(statement.expression);
		const record = checker.getNonNullableType(input);
		// Use the existing positional receiver for quoted array indices.
		// Closure rejects string keys on arrays, even for a homogeneous
		// tuple or a numeric library index such as Uint8Array.
		const parts = record.isUnionType() ? record.getTypes() : [record];
		if (
			key.isStringLiteralType() &&
			/^(0|[1-9][0-9]*)$/.test(key.value) &&
			parts.every(t => t.isObjectType()) &&
			checker.getIndexTypeOfType(record, IndexKind.Number)
		)
			return true;
		if (!keys.every(k => checker.getPropertyOfType(record, k.value)))
			return;
		const base = emittedExpression(
			optionalPath?.expression ?? statement.expression
		);
		const start = base.getStart(source);
		if (
			edits.some(([a, b]) => a !== b && a < base.end && start < b) ||
			!canCast(statement, true)
		)
			return;
		// The unspecialized constraint of a keyed method can widen a
		// callback input to every possible field. Use this invocation's
		// resolved signature, leaving the method attached to its receiver.
		const call = statement.parent;
		const member = checker.getTypeAtLocation(statement);
		let value: string | undefined;
		if (isCallExpression(call) && call.expression === statement) {
			const signatures = checker.getSignaturesOfType(
				checker.getNonNullableType(member),
				SignatureKind.Call
			);
			if (
				signatures.length === 1 &&
				!(call.flags & NodeFlags.OptionalChain) &&
				primitiveInstance(checker, call, signatures[0]!)
			)
				return;
			if (
				signatures.length > 1 ||
				signatures.some(sig => sig.getTypeParameters().length)
			) {
				value = pathCall(
					call,
					templates,
					print(
						checker.getTypeAtLocation(call),
						templates,
						records?.fields(call)
					)
				);
				if (value && call.questionDotToken && member.isUnionType())
					value =
						'(' +
						[
							value,
							...member
								.getTypes()
								.filter(t => t.flags & TypeFlags.Nullable)
								.map(t => print(t, templates)),
						].join('|') +
						')';
			}
		}
		if (!value) {
			value = print(member, templates, records?.fields(statement));
			// An extracted generic method can be instantiated at several
			// keys. A monomorphic view would forbid valid narrower callbacks.
			if (
				!value.startsWith('typeof ') &&
				checker
					.getSignaturesOfType(
						checker.getNonNullableType(member),
						SignatureKind.Call
					)
					.some(sig => sig.getTypeParameters().length)
			)
				return;
		}
		if (value === '?') return;
		const view = receiverView(
			optionalPath,
			'!IObject<' +
				indexKey(statement.argumentExpression, templates) +
				', ' +
				value +
				'>',
			statement.questionDotToken || !optionalPath ? input : undefined,
			templates
		);
		if (!view) return;
		edits.push(...castAt(start, base.end, view));
		typedReads.add(statement);
		if (isIdentifier(base) && statement.flags & NodeFlags.OptionalChain) {
			// Include calls *after* the lookup: x?.["f"](x) narrows the
			// argument even when there was no optional receiver prefix.
			let end: Node = statement;
			while (
				end.parent.flags & NodeFlags.OptionalChain &&
				(isCallExpression(end.parent) ||
					isPropertyAccessExpression(end.parent) ||
					isElementAccessExpression(end.parent)) &&
				end.parent.expression === end
			)
				end = end.parent;
			const path =
				end === statement ? optionalPath : optionalTuplePath(end);
			if (path) narrowArguments(path, base, templates);
		}
	}
	function growingCallable(type: Type) {
		const calls = checker.getSignaturesOfType(type, SignatureKind.Call);
		return (
			calls.some(growingCall) ||
			(calls.length > 0 && !!expandingRecord(type, checker, true))
		);
	}
	// Closure takes the type of both accessors from the first declaration.
	// Keep the getter annotation. Restore the setter parameter only at its
	// reads, via the union of both legal types for disjoint or narrowed uses.
	function setterReads(
		setter: SetAccessorDeclaration,
		param: Identifier,
		input: Type,
		write: string,
		templates: readonly string[],
		row: RecordLayout | undefined
	) {
		const prop = checker.getSymbolAtLocation(setter.name);
		if (
			templates.length ||
			!setter.body ||
			!prop ||
			!(prop.flags & SymbolFlags.GetAccessor) ||
			write === '?' ||
			!prop.declarations?.some(d => {
				const getter = d.resolve();
				return (
					getter &&
					isGetAccessorDeclaration(getter) &&
					getter.parent === setter.parent &&
					getter.pos < setter.pos
				);
			})
		)
			return false;
		const output = checker.getTypeOfSymbol(prop);
		if (output.id === input.id) return false;
		const read = print(output, templates);
		if (read === '?') return false;
		const pending: Edit[] = [];
		const nodes: Node[] = [setter.body];
		for (const node of nodes) {
			node.forEachChild(child => {
				nodes.push(child);
			});
			if (!isIdentifier(node) || node.text !== param.text) continue;
			if (
				(!tupleRead(node) &&
					node.parent.kind !== SyntaxKind.TypeOfExpression) ||
				!canCast(node, true)
			)
				return false;
			const start = node.getStart(source);
			if (edits.some(([a, b]) => a < node.end && start < b)) return false;
			if (
				checker.getSymbolAtLocation(node)?.id !==
				checker.getSymbolAtLocation(param)?.id
			)
				return false;
			const actual = checker.getTypeAtLocation(node);
			const type = print(actual, templates, row);
			if (type === '?') return false;
			if (!checker.isTypeAssignableTo(output, actual))
				pending.push(
					...castAt(start, node.end, '(' + read + '|' + write + ')')
				);
			pending.push(...castAt(start, node.end, type));
		}
		edits.push(...pending);
		return true;
	}
	// Closure externs can mark a library collection nullable even when
	// the readonly field itself is non-null (e.g. TouchEvent.touches).
	// Check the declaration too: flow narrowing alone is insufficient.
	function libraryCollection(access: PropertyAccessExpression, type: Type) {
		const parent = access.parent;
		if (
			!(
				isReturnStatement(parent) ||
				isArrowFunction(parent) ||
				isVariableDeclaration(parent) ||
				(isCallExpression(parent) && parent.expression !== access)
			)
		)
			return;
		const value =
			access.flags & NodeFlags.OptionalChain
				? checker.getNonNullableType(type)
				: type;
		if (
			!value.isClassOrInterface() ||
			!checker.getIndexTypeOfType(value, IndexKind.Number)
		)
			return;
		const symbol = checker.getSymbolAtLocation(access.name);
		if (
			!symbol ||
			symbol.declarations?.length !== 1 ||
			checker.getTypeOfSymbol(symbol).id !== value.id
		)
			return;
		const decl = symbol.declarations[0]!.resolve();
		if (
			decl &&
			isPropertySignatureDeclaration(decl) &&
			decl.modifiers?.some(m => m.kind === SyntaxKind.ReadonlyKeyword) &&
			registry.program.isSourceFileDefaultLibrary(decl.getSourceFile())
		)
			return value;
	}
	function asymmetricWrite(access: PropertyAccessExpression) {
		const prop = checker.getSymbolAtLocation(access.name);
		return (
			prop &&
			prop.flags & SymbolFlags.SetAccessor &&
			prop.flags & SymbolFlags.GetAccessor &&
			checker.getTypeOfSymbol(prop).id !==
				checker.getTypeAtLocation(access).id
		);
	}
	function visit(statement: Node): void {
		if (
			isBinaryExpression(statement) &&
			statement.operatorToken.kind === SyntaxKind.InKeyword
		) {
			const symbol = checker.getSymbolAtLocation(statement.right);
			if (symbol) guardedReceivers.add(symbol.id);
		}
		let templates = enclosing;
		if (
			boundary &&
			templates.length &&
			isObjectLiteralExpression(statement)
		)
			literalTemplates.set(statement, templates);
		let projections: Map<string, string> | undefined;
		let params: readonly Type[] | undefined;
		let restoreMethod: (() => void) | undefined;
		let annotation: Doc | undefined;
		let callbackBody: Doc | undefined;
		if (
			records &&
			(isIdentifier(statement) || isStringLiteral(statement))
		) {
			const slot =
				typed?.names.get(statement) ?? records.names.get(statement);
			if (
				boundary &&
				!slot &&
				isIdentifier(statement) &&
				boundary.eligible.has(statement.text)
			) {
				// Only the unquoted uses belong to the compiler. Quote public
				// data at the exact use site, including shorthand bindings.
				const p = statement.parent;
				const start = statement.getStart(source);
				const key = JSON.stringify(statement.text);
				let edit: Edit | undefined;
				if (isPropertyAccessExpression(p) && p.name === statement) {
					if (p.questionDotToken)
						edit = [start, statement.end, '[' + key + ']'];
					else if (source.text[start - 1] === '.')
						edit = [start - 1, statement.end, '[' + key + ']'];
					else boundary.blocked.add(statement.text);
				} else if (isPropertyAssignment(p) && p.name === statement) {
					edit = [start, statement.end, key];
				} else if (
					(isShorthandPropertyAssignment(p) &&
						p.name === statement) ||
					(isBindingElement(p) &&
						!p.dotDotDotToken &&
						isObjectBindingPattern(p.parent) &&
						!p.propertyName &&
						p.name === statement)
				) {
					edit = [start, statement.end, key + ': ' + statement.text];
				} else if (
					isBindingElement(p) &&
					p.propertyName === statement
				) {
					edit = [start, statement.end, key];
				} else if (
					(classMember(p) || isJsxAttribute(p)) &&
					p.name === statement
				) {
					boundary.blocked.add(statement.text);
				}
				if (edit) {
					if (
						edits.some(
							([a, b]) => a < statement.end && edit![0] < b
						)
					)
						boundary.blocked.add(statement.text);
					else edits.push(edit);
				}
			} else if (slot && !boundary) {
				const start = statement.getStart(source);
				if (!edits.some(([a, b]) => a <= start && start < b)) {
					edits.push(identifyField(statement, slot, source));
				}
			}
		}
		if (properties)
			reserveProperties(statement, checker, properties, privateNames);
		if (
			properties &&
			isPropertyDeclaration(statement) &&
			isIdentifier(statement.name)
		) {
			const start = statement.getStart(source);
			const value = print(
				checker.getTypeAtLocation(statement.name),
				templates,
				records?.fields(statement)
			);
			edits.push(annotationAt(start, value));
		}
		if (isClassDeclaration(statement) && statement.typeParameters?.length) {
			const start = statement.getStart(source);
			const names = statement.typeParameters.map(t => t.name.text);
			templates = [...new Set([...names, ...enclosing])];
			enter(
				templates,
				enclosing,
				names.some(n => enclosing.includes(n))
			);
			document(start, ['class', names, [], null, []]);
		}
		if (
			(isFunctionDeclaration(statement) ||
				(properties &&
					(isMethodDeclaration(statement) ||
						isFunctionExpression(statement) ||
						isGetAccessorDeclaration(statement) ||
						isSetAccessorDeclaration(statement) ||
						isConstructorDeclaration(statement) ||
						isArrowFunction(statement)))) &&
			statement.body
		) {
			const signature = checker.getSignatureFromDeclaration(statement);
			const contextual =
				(isFunctionExpression(statement) ||
					isArrowFunction(statement)) &&
				!statement.typeParameters?.length
					? checker.getContextualType(statement)
					: undefined;
			const candidates = contextual
				? checker.getSignaturesOfType(
						checker.getNonNullableType(contextual),
						SignatureKind.Call
					)
				: [];
			const callbackParameters =
				isCallExpression(statement.parent) ||
				(isVariableDeclaration(statement.parent) &&
					statement.parent.type)
					? candidates.map(c => c.getParameters())
					: [];
			const generic =
				candidates.length === 1 &&
				candidates[0]!.getTypeParameters().length
					? candidates[0]
					: undefined;
			let own: string[] = [];
			const formals: Doc[2] = [];
			let returns: string | null = null;
			// Closure cannot express literal refinements of a primitive. A
			// template for such a parameter also causes Closure to substitute
			// through a returned polymorphic function and erase its own binder.
			if (generic || statement.typeParameters?.length) {
				const declared = (generic ?? signature).getTypeParameters();
				const shadowed = new Set(
					declared.map(t => t.getSymbol()?.name)
				);
				params = declared.filter(t => {
					const bound = checker.getBaseConstraintOfType(t);
					return !bound || !scalar(bound);
				});
				// Closure resolves shadowed class templates before method templates.
				if (
					isMethodDeclaration(statement) &&
					isClassDeclaration(statement.parent) &&
					enclosing.some(t => shadowed.has(t))
				)
					restoreMethod = bindMethodTemplates(params, enclosing);
				const hidden = new Set(shadowed);
				if (restoreMethod)
					for (const p of params) hidden.delete(p.getSymbol()?.name);
				own = params.flatMap(t => templateName(t) ?? []);
				templates = [...own, ...enclosing.filter(t => !hidden.has(t))];
				// An inherited callback is safe to reprint only while all of its
				// original template names still refer to the same bindings.
				enter(
					templates,
					enclosing,
					enclosing.some(t => shadowed.has(t))
				);
				if (own.length) {
					projections = new Map();
					for (const parameter of params)
						owners.set(ownerKey(parameter), projections);
				}
			}
			for (const [index, parameter] of statement.parameters.entries()) {
				const name = isIdentifier(parameter.name)
					? parameter.name.text
					: 'arg' + index;
				const formal = generic?.getParameters()[index];
				const sourceType = formal
					? checker.getTypeOfSymbol(formal)
					: checker.getTypeAtLocation(parameter.name);
				const row = records?.fields(parameter);
				let type = (parameter.dotDotDotToken ? rest : print)(
					sourceType,
					templates,
					row
				);
				if (
					isSetAccessorDeclaration(statement) &&
					isIdentifier(parameter.name) &&
					setterReads(
						statement,
						parameter.name,
						sourceType,
						type,
						templates,
						row
					)
				)
					continue;
				if (
					!parameter.dotDotDotToken &&
					sourceType.isTupleType() &&
					isArrayBindingPattern(parameter.name)
				) {
					const bindings = nestedBindings(parameter.name);
					if (bindings) {
						// The array arm lets Closure infer T for callers without a resolved signature.
						const view = patternType(
							type,
							sourceType.getTarget().readonly
						);
						type =
							templates.length && view !== type
								? '(' + type + '|' + view + ')'
								: view;
						for (const entry of bindings) parameters.add(entry);
					}
				}
				if (
					(type.startsWith('function(') ||
						type.startsWith('!ReadonlyArray<function(')) &&
					isIdentifier(parameter.name)
				) {
					type =
						specialize(
							sourceType,
							parameter.name,
							templates,
							row
						) ?? type;
				}
				if (
					isParameterPropertyDeclaration(parameter, statement) &&
					isIdentifier(parameter.name)
				)
					fields.set(parameter.name.getStart(source), { name, type });
				if (
					parameter.dotDotDotToken &&
					isIdentifier(parameter.name) &&
					(sourceType.isTupleType() ||
						(sourceType.isUnionType() &&
							sourceType.getTypes().every(t => t.isTupleType())))
				) {
					const binding = checker.getSymbolAtLocation(parameter.name);
					if (binding) tupleRests.set(binding.id, type);
				}
				// Contextual callbacks can omit a trailing argument even though
				// the implementation has no question token. A required union with
				// undefined still needs the argument.
				const position = index - (formals[0]?.[0] === 'this' ? 1 : 0);
				const optional =
					!parameter.dotDotDotToken &&
					callbackParameters.some(params => {
						const slot =
							params[position]?.declarations?.[0]?.resolve();
						return (
							slot &&
							isParameterDeclaration(slot) &&
							checker.isOptionalParameter(slot)
						);
					});
				formals.push([
					name,
					type,
					!!(
						parameter.questionToken ||
						parameter.initializer ||
						optional
					),
				]);
			}
			if (
				!isConstructorDeclaration(statement) &&
				!isSetAccessorDeclaration(statement)
			) {
				const result = checker.getReturnTypeOfSignature(
					generic ?? signature
				);
				const declared =
					result.flags & TypeFlags.Any &&
					!templates.length &&
					!generic &&
					contextual &&
					!contextual.isUnionType()
						? declaredJsonResult(statement, candidates, templates)
						: undefined;
				returns =
					declared ??
					narrowedTemplate(result, templates) ??
					print(
						throwingFallback(checker, statement) ??
							emptyFallback(checker, statement, result) ??
							flatMapReturn(checker, statement, result) ??
							result,
						templates,
						records?.fields(statement)
					);
			}
			const start = statement.getStart(source);
			if (!edits.some(([a, b]) => a <= start && start < b)) {
				if (!own.length && !formals.length && returns === null) {
					if (properties) statement.forEachChild(visit);
					return;
				}
				const arrow = isArrowFunction(statement);
				const parameter = statement.parameters[0];
				// TS7 can print the same leading JSDoc on both an inline
				// arrow and its unparenthesized parameter. Separate their
				// starts so Closure sees exactly one signature.
				const wrap =
					arrow &&
					parameter &&
					isIdentifier(parameter.name) &&
					parameter.name.getStart(source) === start;
				if (wrap)
					edits.push([parameter.name.end, parameter.name.end, ')']);
				annotation = [
					wrap
						? 'wrapped'
						: arrow || isFunctionExpression(statement)
							? 'inline'
							: isFunctionDeclaration(statement)
								? 'declaration'
								: 'member',
					own,
					formals,
					returns,
					[],
				];
				// Closure treats a default in @param syntax as omittable even
				// when a later argument is required. Attach a full signature
				// to the binding so callers must pass this position.
				let location = start;
				let lastRequired = formals.length - 1;
				while (
					lastRequired >= 0 &&
					(formals[lastRequired]![2] ||
						formals[lastRequired]![1].startsWith('...'))
				)
					lastRequired--;
				const inlineArgument =
					(arrow || isFunctionExpression(statement)) &&
					isCallExpression(statement.parent) &&
					statement.parent.expression !== statement;
				if (
					(templates.length === own.length ||
						(inlineArgument && !own.length)) &&
					returns !== null &&
					formals.some(
						([, , optional], i) => optional && i < lastRequired
					)
				) {
					const binding = statement.parent;
					if (isFunctionDeclaration(statement))
						annotation[0] = 'positional';
					else if (
						(arrow || isFunctionExpression(statement)) &&
						isVariableDeclaration(binding) &&
						binding.initializer === statement &&
						isIdentifier(binding.name)
					) {
						location = binding.name.getStart(source);
						annotation[0] = 'positional';
					} else if (inlineArgument) {
						// An inline signature has no binding to annotate. Give the caller
						// the exact positional contract. Closure treats defaults as optional
						// in the implementation, so restore each subsequent required slot at
						// its reads instead of exposing an optional argument to the caller.
						const first = formals.findIndex(
							([, , optional]) => optional
						);
						const body = formals.slice();
						for (let i = first + 1; i <= lastRequired; i++) {
							const [name, , optional] = formals[i]!;
							if (optional) continue;
							const param = statement.parameters[i]!;
							if (isArrayBindingPattern(param.name)) {
								// An optional array is not iterable in Closure. Keep the
								// caller contract and type each implementation binding.
								body[i] = [name, '?', false];
								const patterns: Node[] = [param.name];
								for (const pattern of patterns) {
									pattern.forEachChild(entry => {
										if (
											!isBindingElement(entry) ||
											!entry.name
										)
											return;
										if (!isIdentifier(entry.name)) {
											patterns.push(entry.name);
											return;
										}
										// TypeScript can discard comments after an object key.
										// Closure also infers defaults and rest bindings itself.
										if (
											entry.propertyName ||
											entry.initializer ||
											entry.dotDotDotToken
										) {
											restoreBinding(entry.name, entry);
											return;
										}
										const type = print(
											checker.getTypeAtLocation(
												entry.name
											),
											templates,
											records?.fields(entry)
										);
										edits.push(
											annotationAt(
												entry.name.getStart(source),
												type
											)
										);
										annotated.add(entry);
									});
								}
							} else if (isIdentifier(param.name)) {
								restoreBinding(param.name, param);
							}
						}
						callbackBody = ['callback', own, body, returns, []];
						document(start, callbackBody);
						edits.push(
							[start, start, '('],
							[statement.end, statement.end, '))']
						);
						annotation[0] = 'positional';
					}
				}
				// Closure resolves typeof when it sees the binding, before
				// trailing definitions are available. Put the signature in
				// front of the enclosing statement, after module directives.
				if (own.length && annotation[0] === 'positional') {
					annotation[0] = `typeof ${alias()}`;
					edits.push(annotationAt(location, annotation[0]));
					let parent: Node = statement;
					while (parent.parent && !isSourceFile(parent.parent))
						parent = parent.parent;
					location = parent.getStart(source);
				}
				document(location, annotation);
				if (callbackBody) edits.push([start, start, '(']);
			}
		}
		const local =
			isVariableDeclaration(statement) &&
			statement.initializer &&
			unpack(statement.name, statement.initializer, templates);
		if (properties) {
			const previous = enclosing;
			enclosing = templates;
			statement.forEachChild(visit);
			enclosing = previous;
		}
		// Preserve a narrowed value copied to a local before a callback
		// captures it. Closure otherwise infers the original union.
		if (
			guardedReceivers.size &&
			isVariableDeclaration(statement) &&
			isIdentifier(statement.name) &&
			statement.initializer &&
			(isIdentifier(statement.initializer) ||
				isPropertyAccessExpression(statement.initializer))
		) {
			const source = statement.initializer;
			const input = checker.getTypeAtLocation(source);
			if (guarded(source, input))
				castGuard(source, input, source, templates);
		}
		if (
			isVariableDeclaration(statement) &&
			statement.type &&
			statement.initializer
		)
			projectedBindings(statement.initializer, statement.name);
		// TypeScript erases postfix !, but Closure still sees the optional
		// field's nullish alternatives. Cast only completed values so writes,
		// method receivers and control-flow tests keep their normal behavior.
		if (
			isNonNullExpression(statement) &&
			(isReturnStatement(statement.parent) ||
				(isArrowFunction(statement.parent) &&
					statement.parent.body === statement) ||
				(isVariableDeclaration(statement.parent) &&
					statement.parent.initializer === statement) ||
				(isCallExpression(statement.parent) &&
					statement.parent.expression !== statement)) &&
			(isPropertyAccessExpression(statement.expression) ||
				isElementAccessExpression(statement.expression))
		) {
			const input = statement.expression;
			const raw = checker.getTypeAtLocation(input);
			if (
				raw.isUnionType() &&
				raw.getTypes().some(t => t.flags & TypeFlags.Nullable)
			) {
				const type = scalar(checker.getTypeAtLocation(statement));
				const start = input.getStart(source);
				if (
					type &&
					!edits.some(
						([a, b]) => a !== b && a < statement.end && start < b
					) &&
					canCast(statement, true)
				)
					edits.push(...castAt(start, input.end, type));
			}
		}
		// An assignment or compatible assertion can erase a generic target
		// before the call. Preserve the declared signature on the alias.
		if (
			isVariableDeclaration(statement) &&
			statement.type &&
			isIdentifier(statement.name) &&
			statement.initializer
		)
			fixedAlias(statement.initializer, statement.name, templates);
		else if (
			isAssertionExpression(statement) &&
			!isAssertionExpression(statement.parent) &&
			!(isVariableDeclaration(statement.parent) && statement.parent.type)
		)
			fixedAlias(statement.expression, statement, templates);
		if (local) edits.push(...local);
		// Closure selects the asynchronous element type for both protocols.
		// Select only the one the loop actually uses, keeping the original value.
		if (isForOfStatement(statement)) {
			const expr = statement.expression;
			const view = dualProtocol(
				expr,
				!!statement.awaitModifier,
				templates
			);
			const start = expr.getStart(source);
			if (view && !edits.some(([a, b]) => a < expr.end && start < b))
				edits.push(...castAt(start, expr.end, view));
		}
		// Closure infers one union for every position in a destructuring
		// pattern. Keep the actual pattern and iterator semantics intact,
		// and recover the positional type only where the binding is read.
		if (
			isBindingElement(statement) &&
			!annotated.has(statement) &&
			isArrayBindingPattern(statement.parent) &&
			statement.name &&
			isIdentifier(statement.name)
		) {
			const tuple = checker.getTypeAtLocation(statement.parent);
			if (
				parameters.has(statement) ||
				(tuple.isTupleType() &&
					checker
						.getIndexTypeOfType(tuple, IndexKind.Number)
						?.isUnionType())
			) {
				restoreBinding(statement.name, statement);
			}
		}
		if (
			isIdentifier(statement) &&
			tupleNames.has(statement.text) &&
			(tupleRead(statement) || returnedShorthand(statement))
		) {
			const shorthand = isShorthandPropertyAssignment(statement.parent);
			const symbol = shorthand
				? checker.getShorthandAssignmentValueSymbol(statement.parent)
				: checker.getSymbolAtLocation(statement);
			const start = statement.getStart(source);
			if (
				symbol &&
				positions.has(symbol.id) &&
				!edits.some(([a, b]) => a < statement.end && start < b)
			) {
				const read = checker.getTypeAtLocation(statement);
				const type = print(
					read,
					templates,
					positions.get(symbol.id) ?? records?.fields(statement)
				);
				if (type !== '?' && canCast(statement, true)) {
					// Closure removes null and undefined when validating casts.
					// For an entirely nullish position, first widen the inferred
					// element union to the top type, then restore the exact type.
					const nullish = nullishOnly(read);
					typedReads.add(statement);
					edits.push(
						...castAt(
							start,
							statement.end,
							type,
							nullish ? 'nullish' : 'group'
						)
					);
					if (shorthand)
						edits.push([start, start, statement.text + ': ']);
				}
			}
		}
		// A sibling can change from a scalar union or an unresolved
		// constrained inference to a concrete type. Recover the branch only
		// for completed reads, never at assignment targets or mid-chain.
		if (
			changingSiblings.size &&
			isPropertyAccessExpression(statement) &&
			!(statement.flags & NodeFlags.OptionalChain) &&
			(valueRead(statement) ||
				((isPropertyAccessExpression(statement.parent) ||
					isElementAccessExpression(statement.parent)) &&
					statement.parent.expression === statement &&
					canWrapAccess(statement))) &&
			checker
				.getSymbolAtLocation(statement.name)
				?.declarations?.some(ref => {
					const decl = ref.resolve();
					return decl && changingSiblings.has(decl);
				})
		) {
			const actual = checker.getTypeAtLocation(statement);
			const type = print(actual, templates, records?.fields(statement));
			if (
				type !== '?' &&
				!nullishOnly(actual) &&
				canCast(statement, true)
			)
				edits.push(
					...castAt(statement.getStart(source), statement.end, type)
				);
		}
		let collection: Type | undefined;
		// An extracted method sees the subtype from its original receiver,
		// even when later invoked through Function.call/apply/bind.
		if (
			isPropertyAccessExpression(statement) &&
			isIdentifier(statement.name) &&
			!(
				statement.flags & NodeFlags.OptionalChain &&
				statement.parent.flags & NodeFlags.OptionalChain
			) &&
			(valueRead(statement) ||
				(isPropertyAccessExpression(statement.parent) &&
					statement.parent.expression === statement &&
					['call', 'apply', 'bind'].includes(
						statement.parent.name.text
					)))
		) {
			const type = checker.getTypeAtLocation(statement);
			if ((type.getSymbol()?.flags ?? 0) & SymbolFlags.Method) {
				const sigs = checker.getSignaturesOfType(
					type,
					SignatureKind.Call
				);
				if (inheritedThis(statement, sigs)) {
					// An inline function cannot bind a method-local template. Keep
					// its original declaration unless we can print a named signature.
					if (
						!sigs[0]!.getTypeParameters().length ||
						print(
							type,
							templates,
							records?.fields(statement)
						).startsWith('typeof ')
					)
						castGuard(statement, type, statement, templates);
				}
			} else collection = libraryCollection(statement, type);
		}
		// A callable's signature does not declare its properties. For
		// indexed reads and members after ?.(), project the whole path
		// onto the root so the call keeps its receiver and short-circuit.
		if (
			(isElementAccessExpression(statement) ||
				(isPropertyAccessExpression(statement) &&
					(collection ||
						statement.expression.flags &
							NodeFlags.OptionalChain))) &&
			canWrapAccess(statement)
		) {
			const base = statement.expression;
			const type = checker.getNonNullableType(
				checker.getTypeAtLocation(base)
			);
			const field = isElementAccessExpression(statement)
				? { key: statement.argumentExpression }
				: isIdentifier(statement.name)
					? { name: statement.name }
					: undefined;
			if (field && (collection || growingCallable(type))) {
				const path = optionalTuplePath(base);
				if (path && canCast(statement, true)) {
					path.fields.unshift({
						base,
						field,
						optional: statement.questionDotToken,
					});
					const receiver = emittedExpression(path.expression);
					const start = receiver.getStart(source);
					const value = print(
						collection || checker.getTypeAtLocation(statement),
						templates,
						records?.fields(statement)
					);
					const view = receiverView(
						path,
						value,
						undefined,
						templates
					);
					if (
						view &&
						!edits.some(
							([a, b]) => a !== b && a < receiver.end && start < b
						)
					) {
						edits.push(...castAt(start, receiver.end, view));
						typedReads.add(statement);
						if (isIdentifier(receiver))
							narrowArguments(path, receiver, templates);
					}
				}
			}
		}
		// IObject checks bracket indexing but does not declare arbitrary
		// dotted keys. Give the receiver a view for this one property,
		// preserving the flow type at the use and the original reference.
		if (
			isPropertyAccessExpression(statement) &&
			isIdentifier(statement.name) &&
			!(statement.expression.flags & NodeFlags.OptionalChain) &&
			statement.expression.kind !== SyntaxKind.SuperKeyword &&
			canWrapAccess(statement)
		) {
			const receiver = statement.expression;
			const input = checker.getTypeAtLocation(receiver);
			const members = input.isUnionType() ? input.getTypes() : [input];
			if (guarded(receiver, input, statement.name.text)) {
				castGuard(receiver, input, statement, templates);
			} else if (
				(isBinaryExpression(statement.parent) &&
					statement.parent.left === statement &&
					statement.parent.operatorToken.kind ===
						SyntaxKind.EqualsToken &&
					asymmetricWrite(statement)) ||
				members.some(t => t.isObjectType() && growingCallable(t)) ||
				members.some(
					t =>
						t.isObjectType() &&
						checker.getIndexTypeOfType(t, IndexKind.String) &&
						!checker.getPropertyOfType(t, statement.name.text)
				)
			) {
				const start = receiver.getStart(source);
				const key =
					typed?.names.get(statement.name) ??
					records?.names.get(statement.name) ??
					statement.name.text;
				if (
					!edits.some(
						([a, b]) =>
							(a <= start && start < b) ||
							(a < statement.end && receiver.end < b)
					) &&
					canCast(statement, true)
				) {
					const value = print(
						checker.getTypeAtLocation(statement),
						templates,
						records?.fields(statement)
					);
					const view = '{' + key + ': ' + value + '}';
					const cast = statement.questionDotToken
						? '(' +
							[
								view,
								...members
									.filter(t => t.flags & TypeFlags.Nullable)
									.map(t => print(t, templates)),
							].join('|') +
							')'
						: view;

					typedReads.add(statement);
					edits.push(...castAt(start, receiver.end, cast));
				}
			}
		}
		// Closure only sees the union of tuple positions. Cast the receiver
		// for this one access so calls retain their this value, assignments
		// remain valid targets, and side effects still run exactly once.
		// Keep the optional chain intact by casting the object before ?.field.
		const optionalPath =
			isElementAccessExpression(statement) &&
			statement.expression.flags & NodeFlags.OptionalChain
				? optionalTuplePath(statement.expression)
				: undefined;
		const quotedPosition =
			isElementAccessExpression(statement) &&
			quotedAccess(statement, optionalPath, templates);

		if (
			isElementAccessExpression(statement) &&
			(quotedPosition ||
				optionalPath ||
				statement.questionDotToken ||
				isNumericLiteral(statement.argumentExpression) ||
				isStringLiteral(statement.argumentExpression) ||
				isIdentifier(statement.argumentExpression)) &&
			(optionalPath ||
				!(statement.expression.flags & NodeFlags.OptionalChain)) &&
			statement.expression.kind !== SyntaxKind.SuperKeyword
		) {
			const receiver = optionalPath?.expression ?? statement.expression;
			const input = checker.getTypeAtLocation(statement.expression);
			const tuple =
				optionalPath || statement.questionDotToken
					? checker.getNonNullableType(input)
					: input;
			// Closure keeps the declared union after a write or a type guard.
			// Narrow this receiver only, preserving the reference for updates
			// and calls and keeping the original index type for writes.
			if (
				!(statement.flags & NodeFlags.OptionalChain) &&
				statement.parent.kind !== SyntaxKind.DeleteExpression &&
				tuple.isObjectType() &&
				!tuple.isTupleType() &&
				(tuple.getAliasTypeArguments().length ||
					(tuple.isTypeReference() && !checker.isArrayType(tuple)))
			) {
				const [index] = checker.getIndexInfosOfType(tuple);
				if (
					index?.valueType.isUnionType() &&
					expandingRecord(tuple, checker)
				) {
					const item = checker.getTypeAtLocation(statement);
					const start = receiver.getStart(source);
					if (
						item.id !== index.valueType.id &&
						checker.isTypeAssignableTo(item, index.valueType) &&
						!edits.some(([a, b]) => a < receiver.end && start < b)
					) {
						const name = print(
							item,
							templates,
							records?.fields(statement)
						);
						if (name !== '?' && canCast(statement, true)) {
							const view =
								'!IObject<' +
								print(index.keyType, templates) +
								', ' +
								name +
								'>';
							edits.push(...castAt(start, receiver.end, view));
						}
					}
				}
			}
			const literalArray =
				!optionalPath &&
				!statement.questionDotToken &&
				literalArrayRead(statement, tuple);
			const optionalTuple = optionalPath || statement.questionDotToken;
			const variants =
				tuple.isUnionType() &&
				tuple.getTypes().every(t => t.isTupleType());
			// Rest parameters have their own value casts below.
			const restBinding =
				!optionalTuple &&
				tupleRests.size &&
				isIdentifier(receiver) &&
				tupleRests.has(checker.getSymbolAtLocation(receiver)?.id ?? -1);
			if (
				quotedPosition ||
				literalArray ||
				(!restBinding &&
					(variants ||
						(tuple.isTupleType() &&
							(heterogeneous(tuple) ||
								tupleTail(receiver) ||
								expandingArrayEdge(tuple, checker)))))
			) {
				const start = receiver.getStart(source);
				const key = checker.getTypeAtLocation(
					statement.argumentExpression
				);
				const index = key.isNumberLiteralType()
					? key.value
					: key.isStringLiteralType() &&
							/^(0|[1-9][0-9]*)$/.test(key.value)
						? Number(key.value)
						: -1;
				// After a rest position the syntactic index no longer
				// identifies a fixed slot. Use the checked access instead.
				const rest = tuple.isTupleType()
					? tuple
							.getTarget()
							.elementFlags.findIndex(
								flag =>
									flag &
									(ElementFlags.Rest | ElementFlags.Variadic)
							)
					: -1;
				// For a union of possible tuples or keys, the checked result already
				// accounts for every reachable position and any short-circuit.
				const slot =
					tuple.isTupleType() &&
					index >= 0 &&
					(rest < 0 || index < rest)
						? checker.getTypeArguments(tuple)[index]
						: undefined;
				// Preserve flow narrowing after a write or a guard. Optional reads
				// already account for short-circuiting at the receiver.
				const item =
					slot && (optionalTuple || !slot.isUnionType())
						? slot
						: literalArray || optionalTuple || index >= 0
							? checker.getTypeAtLocation(statement)
							: undefined;
				if (
					item &&
					!edits.some(
						([a, b]) =>
							(a <= start && start < b) ||
							(a < receiver.end && receiver.end < b)
					)
				) {
					const type = print(
						item,
						templates,
						records?.fields(statement)
					);
					if (
						(type !== '?' || quotedPosition) &&
						canCast(statement, true)
					) {
						// Closure requires numeric array keys even for a quoted
						// position. IObject types the same access with its string key.
						const indexType =
							optionalTuple || literalArray
								? indexKey(
										statement.argumentExpression,
										templates
									)
								: key.isStringLiteralType()
									? 'string'
									: 'number';
						const mutable = tuple.isTupleType()
							? !tuple.getTarget().readonly
							: !optionalTuple &&
								tuple.isUnionType() &&
								tuple
									.getTypes()
									.every(
										t =>
											t.isTupleType() &&
											!t.getTarget().readonly
									);
						const prefix =
							indexType !== 'number'
								? '!IObject<' + indexType + ', '
								: mutable
									? '!Array<'
									: '!ReadonlyArray<';
						const cast = receiverView(
							optionalPath,
							prefix + type + '>',
							statement.questionDotToken || !optionalPath
								? input
								: undefined,
							templates
						);
						if (cast) {
							if (
								type.startsWith('typeof ') &&
								indexType === 'number' &&
								!optionalTuple &&
								isCallExpression(statement.parent) &&
								statement.parent.expression === statement
							)
								tupleCallees.set(statement, {
									type,
									start: edits.length,
								});
							edits.push(...castAt(start, receiver.end, cast));
						}
					}
				}
			}
		}
		// A cast inside a longer optional chain would break short-circuiting.
		// Only a terminal value read can be typed as a whole.
		if (
			isElementAccessExpression(statement) &&
			!optionalPath &&
			statement.expression.flags & NodeFlags.OptionalChain &&
			isNumericLiteral(statement.argumentExpression) &&
			valueRead(statement)
		) {
			const receiver = statement.expression;
			const tuple = checker.getNonNullableType(
				checker.getTypeAtLocation(receiver)
			);
			if (tuple.isTupleType() && heterogeneous(tuple)) {
				const start = statement.getStart(source);
				if (
					!edits.some(
						([a, b]) => a !== b && a < statement.end && start < b
					) &&
					canCast(statement, true)
				) {
					const result = print(
						checker.getTypeAtLocation(statement),
						templates,
						records?.fields(statement)
					);
					if (result !== '?')
						edits.push(...castAt(start, statement.end, result));
				}
			}
		}
		// A rest binding has a single Closure element type. Recover the
		// known position only where parentheses cannot start a new call,
		// change a receiver, or wrap an assignment target.
		if (
			tupleRests.size &&
			isElementAccessExpression(statement) &&
			!(statement.flags & NodeFlags.OptionalChain) &&
			isIdentifier(statement.expression) &&
			isNumericLiteral(statement.argumentExpression) &&
			valueRead(statement) &&
			!isBinaryExpression(statement.parent) &&
			!isConditionalExpression(statement.parent)
		) {
			const symbol = checker.getSymbolAtLocation(statement.expression);
			const variadic = symbol && tupleRests.get(symbol.id);
			const start = statement.getStart(source);
			if (
				variadic &&
				!edits.some(([a, b]) => a < statement.end && start < b)
			) {
				const read = checker.getTypeAtLocation(statement);
				if (nullishOnly(read)) return;
				const t = print(read, templates, records?.fields(statement));
				if (t !== '?' && '...' + t !== variadic)
					edits.push(...castAt(start, statement.end, t, 'cast'));
			}
		}
		// Closure's function(new:...) cannot bind constructor-local templates.
		// Instantiate the declared construct signature at this new expression.
		if (isNewExpression(statement)) {
			const sig = checker.getResolvedSignature(statement);
			const decl = sig?.declaration?.resolve();
			if (
				decl &&
				(isConstructorTypeNode(decl) ||
					isConstructSignatureDeclaration(decl)) &&
				decl.typeParameters?.length &&
				checker.getReturnTypeOfSignature(sig).isObjectType() &&
				!/[/\\]lib\.[^/\\]+\.d\.ts$/.test(decl.getSourceFile().fileName)
			) {
				const expr = statement.expression;
				const start = expr.getStart(source);
				const type = constructType(expr, sig, templates);
				if (
					type.startsWith('function(new:') &&
					!edits.some(
						([a, b]) => a !== b && a < expr.end && start < b
					)
				) {
					edits.push(...castAt(start, expr.end, type));
				}
			}
		}
		// Casting an intermediate result would stop optional chaining.
		// Closure also removes null and undefined when validating a cast.
		// In either case give the receiver its resolved method instead.
		const narrowed =
			isCallExpression(statement) &&
			narrowedSelection(checker, statement);
		if (
			narrowed &&
			((statement.flags & NodeFlags.OptionalChain &&
				statement.parent.flags & NodeFlags.OptionalChain) ||
				nullishOnly(checker.getTypeAtLocation(statement))) &&
			isPropertyAccessExpression(statement.expression) &&
			canCast(statement, true)
		) {
			const expr = statement.expression;
			const chained = expr.expression.flags & NodeFlags.OptionalChain;
			const path = chained
				? optionalTuplePath(expr.expression)
				: undefined;
			const receiver = emittedExpression(
				path?.expression ?? expr.expression
			);
			const sourceType = checker.getTypeAtLocation(expr.expression);
			const resultType = checker.getTypeAtLocation(statement);
			const method = pathCall(
				statement,
				templates,
				print(
					expr.name.text === 'filter'
						? checker.getNonNullableType(resultType)
						: resultType,
					templates,
					records?.fields(statement)
				)
			);
			const start = receiver.getStart(source);
			if (
				(!chained || path) &&
				method?.startsWith('function(') &&
				!edits.some(
					([a, b]) => a !== b && a < receiver.end && start < b
				)
			) {
				const view = '{' + expr.name.text + ': ' + method + '}';
				const result = receiverView(
					path,
					view,
					expr.questionDotToken || !path ? sourceType : undefined,
					templates
				);
				if (result) {
					edits.push(...castAt(start, receiver.end, result));
					if (path && isIdentifier(receiver))
						narrowArguments(path, receiver, templates);
				}
			}
		}
		if (isCallExpression(statement)) {
			const expr = statement.expression;
			const original = checker.getTypeAtLocation(expr);
			// An optional invocation contributes undefined to the result. Only
			// its non-nullable constituent has the signature we are selecting.
			const callee =
				statement.flags & NodeFlags.OptionalChain
					? checker.getNonNullableType(original)
					: original;
			const signatures = checker.getSignaturesOfType(
				callee,
				SignatureKind.Call
			);
			// Specialize the entire invocation, keeping the receiver and any
			// optional links intact even if the two possible returns are disjoint.
			const adapter =
				statement.flags & NodeFlags.OptionalChain
					? optionalAdapter(statement)
					: undefined;
			const fluent = !!adapter || inheritedThis(expr, signatures);
			const explicitArgs =
				signatures.length === 1
					? explicitRecordResult(statement, signatures[0]!)
					: undefined;
			const selectedMember =
				signatures.length === 1 &&
				!!signatures[0]!.getTypeParameters().length &&
				literalMember(statement, signatures[0]!);
			const spreadMember =
				selectedMember &&
				statement.arguments.some(
					arg =>
						isObjectLiteralExpression(arg) &&
						arg.properties.some(isSpreadAssignment)
				);
			const indirect = returnedCallback(expr, signatures);
			const overloaded =
				isIdentifier(expr) &&
				signatures.length > 1 &&
				!libraryName(callee);
			const overload = overloadedCallback(statement, signatures, callee);
			const overloadReceiver = overload === true;
			const specializePath =
				indirect ||
				overloadReceiver ||
				signatures.some(growingCall) ||
				!!(
					fluent &&
					statement.flags & NodeFlags.OptionalChain &&
					statement.parent.flags & NodeFlags.OptionalChain
				);
			const mapped =
				!statement.arguments.length &&
				(isPropertyAccessExpression(expr) ||
					isElementAccessExpression(expr)) &&
				mappedArrayResult(signatures);
			if (
				// Preserve the original receiver for optional calls and
				// check spread arguments using their inferred fields.
				(selectedMember &&
					(spreadMember ||
						statement.flags & NodeFlags.OptionalChain) &&
					(isIdentifier(expr) ||
						(isPropertyAccessExpression(expr) &&
							isIdentifier(expr.name)))) ||
				explicitArgs ||
				indexedReturn(signatures) ||
				// The implementation can admit calls that match none of its
				// overloads. Preserve the selected signature on direct calls too.
				overloaded ||
				(isIdentifier(expr) &&
					resolvedIndexInput(statement, signatures)) ||
				(isIdentifier(expr) &&
					(signatures.length > 1 ||
						signatures.some(
							sig => sig.getTypeParameters().length
						)) &&
					extractedMember(statement, callee, signatures) &&
					// Captured callable aliases keep their own template unless
					// a keyof parameter selects the concrete input and result.
					(!callee.getAliasTypeArguments().length ||
						signatures.some(s =>
							(s.getTarget() ?? s)
								.getTypeParameters()
								.some(p => p.getConstraint()?.isIndexType())
						))) ||
				mapped ||
				specializePath ||
				(fixedMembers.size &&
					signatures.length === 1 &&
					fixedMembers.has(
						checker.getSymbolAtLocation(
							isPropertyAccessExpression(expr) ? expr.name : expr
						)?.id ?? -1
					))
			) {
				const path = optionalTuplePath(adapter?.member ?? expr);
				if (path && canCast(statement, true)) {
					const receiver = emittedExpression(path.expression);
					const start = receiver.getStart(source);
					// A property read after ?.() must keep the whole chain intact.
					// Return the view of the selected member from this call.
					const parent = statement.parent;
					let result: string;
					if (
						(isPropertyAccessExpression(parent) ||
							isElementAccessExpression(parent)) &&
						((specializePath &&
							(statement.flags & NodeFlags.OptionalChain ||
								isElementAccessExpression(parent))) ||
							(mapped && projectedRead(parent))) &&
						parent.expression === statement
					) {
						const member = print(
							checker.getTypeAtLocation(parent),
							templates,
							records?.fields(parent)
						);
						if (isElementAccessExpression(parent))
							result =
								'!IObject<' +
								indexKey(parent.argumentExpression, templates) +
								', ' +
								member +
								'>';
						else if (isIdentifier(parent.name)) {
							const key =
								typed?.names.get(parent.name) ??
								records?.names.get(parent.name) ??
								parent.name.text;
							result = '{' + key + ': ' + member + '}';
						} else return;
					} else
						result = print(
							checker.getTypeAtLocation(statement),
							templates,
							records?.fields(statement)
						);
					const method = pathCall(
						statement,
						templates,
						result,
						adapter,
						explicitArgs
					);
					const view =
						method &&
						receiverView(
							path,
							method,
							statement.questionDotToken ? original : undefined,
							templates
						);
					if (
						view &&
						!edits.some(
							([a, b]) => a !== b && a < receiver.end && start < b
						)
					) {
						edits.push(...castAt(start, receiver.end, view));
						// Closure sees a spread literal as Object. Keep its
						// inferred fields when checking the specialized callback.
						if (
							indirect ||
							overloaded ||
							spreadMember ||
							overloadReceiver
						)
							for (const arg of statement.arguments) {
								const value = emittedExpression(arg);
								const init = callbackSource(value);
								if (
									init &&
									isObjectLiteralExpression(init) &&
									init.properties.some(isSpreadAssignment)
								) {
									castGuard(
										value,
										checker.getTypeAtLocation(value),
										value,
										templates
									);
								}
							}
						if (isIdentifier(receiver))
							narrowArguments(
								path,
								receiver,
								templates,
								overloadReceiver ? statement : undefined
							);
					}
				}
				return;
			}
			if (
				statement.arguments.some(isSpreadElement) ||
				(statement.flags & NodeFlags.OptionalChain &&
					statement.parent.flags & NodeFlags.OptionalChain)
			)
				return;
			// A method may be called before its receiver appears in any
			// emitted type. Consult the declaration, independent of file order.
			const instantiate = signatures.some(s => {
				if (!s.getTypeParameters().length) return false;
				if (selectedMember) return true;
				const decl = s.declaration?.resolve();
				if (!decl || !isFunctionLike(decl)) return false;
				const known = registry.instanceCalls.get(decl);
				if (known !== undefined) return known;
				// Closure can drop a returned callback's own binder through
				// the enclosing generic call, or infer an entire element union
				// for a template in one tuple slot.
				const result =
					((isArrowFunction(decl) || isFunctionExpression(decl)) &&
						isCallExpression(decl.parent) &&
						decl.parent.expression !== decl) ||
					decl.parameters.some(
						p =>
							isParameterDeclaration(p) &&
							!p.dotDotDotToken &&
							isArrayBindingPattern(p.name) &&
							nestedBindings(p.name)
					) ||
					((isMethodSignatureDeclaration(decl) ||
						isMethodDeclaration(decl)) &&
						(checker
							.getSignatureFromDeclaration(decl)
							?.getTypeParameters()
							.some(p => {
								const bound = p.getConstraint();
								return (
									bound?.isIndexType() &&
									bound.getTarget().isTypeParameter()
								);
							}) ??
							false));
				registry.instanceCalls.set(decl, result);
				return result;
			});
			// A callback read from a container can have a fresh checker id.
			// Print it in the current scope to discover captures. A closed
			// callback retains its own template, while a captured one needs
			// the resolved signature of this specific invocation.
			function callbackBinding(
				type: Type,
				node: Node,
				calls: readonly Signature[]
			) {
				if (
					calls.length !== 1 ||
					!calls[0]!.getTypeParameters().length ||
					calls[0]!.hasRestParameter ||
					!type.getAliasTypeArguments().length
				)
					return;
				const binding = print(type, templates, records?.fields(node));
				if (binding.startsWith('typeof ')) return { alias: binding };
				if (needsInstance(node, type, templates))
					return { alias: undefined };
			}
			// Direct factory calls already have a cast on the factory result.
			const binding =
				!instantiate &&
				(!isCallExpression(expr) || statement.questionDotToken)
					? callbackBinding(callee, expr, signatures)
					: undefined;
			const alias = binding?.alias;
			// Casting the method itself can detach an explicit receiver or
			// interrupt an optional chain. Keep the original invocation intact.
			const castInstanceResult =
				(instantiate || binding) &&
				(!!(statement.flags & NodeFlags.OptionalChain) ||
					(!isIdentifier(expr) &&
						signatures.some(s => s.getThisParameter())));
			if (
				!castInstanceResult &&
				(isIdentifier(expr) ||
					(!(
						(expr.flags | statement.flags) &
						NodeFlags.OptionalChain
					) &&
						(isCallExpression(expr) ||
							isPropertyAccessExpression(expr) ||
							isElementAccessExpression(expr))))
			) {
				// A callback can be instantiated differently at each invocation.
				// Give Closure each resolved signature without constraining other calls.
				const primitive =
					signatures.length === 1 && callee === original
						? primitiveInstance(checker, statement, signatures[0]!)
						: undefined;
				const t =
					primitive ??
					alias ??
					callType(
						statement,
						callee,
						instantiate,
						signatures,
						templates
					);
				const start = expr.getStart(source);
				if (
					t &&
					(alias || t.startsWith('function(')) &&
					canCast(statement, !!primitive) &&
					// Casts on a chained receiver insert text without replacing the callee.
					!edits.some(
						([a, b]) =>
							// Field renames wholly inside the callee survive the enclosing cast.
							!(binding && start < a && b <= expr.end) &&
							(!instantiate || a !== b) &&
							a < expr.end &&
							start < b
					)
				) {
					const inner = tupleCallees.get(expr);
					if (inner && inner.type === t) edits.splice(inner.start, 2);
					edits.push(
						...castAt(
							start,
							expr.end,
							t,
							primitive ? 'group' : 'cast'
						)
					);
				}
			}
			const signature = optionalOverload(checker, signatures);
			const omitted =
				signature &&
				statement.arguments.length + 1 ===
					signature.getParameters().length;
			// Closure substitutes every nested template, including callback-local
			// parameters, when instantiating the outer function. At a concrete
			// invocation TS can instead describe the returned callback on its own.
			const outer = signatures.length === 1 ? signatures[0] : undefined;
			const callback =
				!omitted &&
				outer?.getTypeParameters().length &&
				checker
					.getSignaturesOfType(
						checker.getReturnTypeOfSignature(outer),
						SignatureKind.Call
					)
					.some(s => s.getTypeParameters().length);
			// Inlining fold(value, ...) replaces a typed adapter with a callback
			// whose local template Closure erased. Restore just this call's result.
			const edit = invocations?.get(statement);
			const first = statement.arguments[0];
			let invocation: Edit | undefined;
			if (edit && first) {
				const type = checker.getTypeAtLocation(first);
				if (
					needsInstance(first, type, templates) ||
					callbackBinding(
						type,
						first,
						checker.getSignaturesOfType(type, SignatureKind.Call)
					)
				)
					invocation = edit;
			}

			const selected =
				overload === 'result' ||
				(statement.arguments.length === 1 &&
					!!outer?.getTypeParameters().length &&
					(arrayProjection(checker, outer, statement) ||
						(!selectedMember &&
							conditionalResult(statement, outer))));
			const castResult =
				selected ||
				fluent ||
				omitted ||
				castInstanceResult ||
				invocation ||
				narrowed ||
				resolvedMember(statement, signatures);
			if (
				(castResult || callback) &&
				canCast(statement, narrowed || fluent || selected)
			) {
				const start = statement.getStart(source),
					end = statement.end;
				if (
					!edits.some(other => {
						const [a, b] = other;
						return (
							other !== invocation &&
							((a <= start && start < b) || (a < end && end <= b))
						);
					})
				) {
					const type = checker.getTypeAtLocation(statement);
					if (nullishOnly(type)) return;
					const result = print(
						type,
						templates,
						records?.fields(statement)
					);
					if (
						castResult
							? result !== '?'
							: result.startsWith('typeof ')
					) {
						// Group the whole cast before ?. so Closure attaches its
						// JSDoc to the call rather than the optional chain.
						const group =
							selected ||
							fluent ||
							narrowed ||
							statement.parent.flags & NodeFlags.OptionalChain;
						edits.push(
							...castAt(
								start,
								end,
								result,
								group ? 'group' : 'cast'
							)
						);
					}
				}
			}
		}
		restoreMethod?.();
		if (params)
			for (const parameter of params) {
				owners.delete(ownerKey(parameter));
				templateRows.delete(ownerKey(parameter));
			}
		if (annotation && projections?.size) {
			annotation[4] = [...projections];
			if (callbackBody) callbackBody[4] = annotation[4];
			// Close the group opened by Rust for multiline inline comments,
			// after all edits to the function body at the same offset.
			if (
				(callbackBody || !annotation[0].startsWith('typeof ')) &&
				projections.size > 1 &&
				(isArrowFunction(statement) || isFunctionExpression(statement))
			)
				edits.push([statement.end, statement.end, ')']);
		}
	}
	source.forEachChild(visit);
	for (const start of boundaries) edits.push([start, start, ';']);

	if (records && boundary) {
		for (const { start, end, name } of records.nominal(
			source,
			n => edits.some(([a, b]) => a < n.end && b > n.getStart(source)),
			{
				keys: projectedFields,
				type(node, key) {
					const value = checker.getTypeOfPropertyOfType(
						checker.getTypeAtLocation(node),
						key
					);
					return value
						? print(
								value,
								literalTemplates.get(node) ?? [],
								records.fields(node)?.member(key)
							)
						: '?';
				},
			}
		))
			edits.push([start, end, name]);
	}
	const plan = finish();
	const text = await native.emit(source, edits, plan, docs, fields, views);
	return edits.length ? text : undefined;
}

function check(diagnostics: readonly Diagnostic[], host: Program | API) {
	if (diagnostics.length)
		throw new Error(formatDiagnostics(diagnostics, host));
}

// The npm ESM bridge materialises immutable bindings. Check imports in
// transitive modules too, before a peer read can become a stale snapshot.
function checkBinding(
	item: TsSymbol,
	checker: Checker,
	kind: 'import' | 'export'
) {
	const symbol =
		item.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item;
	for (const handle of symbol.declarations ?? []) {
		let decl: Node | undefined = handle.resolve();
		while (decl && isBindingElement(decl)) decl = decl.parent.parent;
		if (
			decl &&
			isVariableDeclaration(decl) &&
			!(decl.parent.flags & NodeFlags.Const)
		)
			throw new Error(
				'Closure cannot snapshot mutable ' + kind + ' ' + item.name
			);
	}
}

function checkBindings(source: SourceFile, checker: Checker, entry: boolean) {
	if (entry) {
		const module = checker.getSymbolAtLocation(source);
		if (module)
			for (const item of checker.getExportsOfModule(module))
				checkBinding(item, checker, 'export');
	}
	for (const statement of source.statements) {
		if (!isImportDeclaration(statement)) continue;
		const clause = statement.importClause;
		if (!clause || clause.phaseModifier === SyntaxKind.TypeKeyword)
			continue;
		const names = clause.name ? [clause.name] : [];
		if (clause.namedBindings && isNamedImports(clause.namedBindings)) {
			for (const spec of clause.namedBindings.elements)
				if (!spec.isTypeOnly) names.push(spec.name);
		}
		for (const name of names) {
			const symbol = checker.getSymbolAtLocation(name);
			if (symbol) checkBinding(symbol, checker, 'import');
		}
	}
}

// Amortize TS7 API round trips for small modules. A large input gets
// its own batch, so it never shares an emit response with other files.
function* emitBatches(sources: SourceFile[]) {
	let files: string[] = [];
	let size = 0;
	for (const source of sources) {
		const length = source.text.length;
		if (files.length && size + length > 1024 * 1024) {
			yield files;
			files = [];
			size = 0;
		}
		files.push(source.fileName);
		size += length;
	}
	if (files.length) yield files;
}

export async function compile(
	files: string[],
	config: string,
	directory: string,
	mode?: 'npm' | 'remix'
) {
	const properties = mode ? new Set<string>() : undefined;
	const remix = mode === 'remix';
	const privateNames = remix ? new Set<string>() : undefined;
	const api = new API();
	const native = nativeEmitter(directory, remix);
	try {
		const parsed = api.parseJsonConfigFileContent(
			{
				extends: resolve(config),
				files,
				include: [],
				compilerOptions: {
					target: 'es2022',
					...(remix
						? {
								rootDir: dirname(resolve(config)),
								outDir: '.typed-emit',
							}
						: {}),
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

		const known = new Map<number, Adapter>();
		const sources: SourceFile[] = [];
		const entries = new Set(files.map(file => resolve(file)));
		for (const file of program.getSourceFileNames()) {
			if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) continue;
			const source = program.getSourceFile(file);
			if (!source || source.isDeclarationFile) continue;
			if (mode === 'npm')
				checkBindings(source, checker, entries.has(file));
			sources.push(source);
			const matches = adapters(source, checker);
			if (!matches) continue;
			for (const [id, adapter] of matches) known.set(id, adapter);
		}
		variadicWitnesses(sources, checker);
		const consumed = remix
			? importedMembers(sources, checker, parsed.options)
			: undefined;
		const identities = new Map<string, string>();
		const typed = consumed
			? typedFields(sources, checker, consumed, identities)
			: undefined;
		const graph =
			typed?.graph ??
			(mode
				? recordGraph(sources, checker, entries, mode, consumed)
				: undefined);
		if (graph && typed) typed.verifyWrites(graph.permitsRename);
		while (typed?.names.size) {
			const { layer: validationFiles, byFile } = await validationLayer(
				native,
				typed
			);
			const validation = api.createSnapshot({
				createPrograms,
				fileSystem: createFileSystemLayer(validationFiles),
			});
			const [candidate] = validation.operation.createdPrograms;
			const errors = [
				...candidate.getSyntacticDiagnostics(),
				...candidate.getSemanticDiagnostics(),
			];
			const files = new Set(errors.map(d => d.fileName ?? ''));
			validation.dispose();
			if (!errors.length) break;
			// A repair may expose another mismatch. Recheck after each
			// successful rollback, which always removes at least one slot.
			const expressions: Expression[] = [];
			for (const error of errors) {
				const source = sources.find(s => s.fileName === error.fileName);
				if (!source) continue;
				const position = byFile.has(source)
					? await native.position(error.pos, source)
					: error.pos;
				for (
					let n = getTokenAtPosition(source, position);
					n.parent;
					n = n.parent
				) {
					if (
						isJsxAttribute(n) &&
						n.initializer &&
						isJsxExpression(n.initializer) &&
						n.initializer.expression
					) {
						expressions.push(n.initializer.expression);
						break;
					}
					if (
						(isVariableDeclaration(n) || isPropertyAssignment(n)) &&
						n.initializer
					) {
						expressions.push(n.initializer);
						break;
					}
					if (isReturnStatement(n) && n.expression) {
						expressions.push(n.expression);
						break;
					}
					if (isCallExpression(n.parent)) {
						const arg = n.parent.arguments.find(a => a === n);
						if (arg) {
							expressions.push(arg);
							break;
						}
					}
				}
			}
			if (typed.rejectMismatches(expressions)) continue;
			if (typed.reject(files, false, false)) continue;
			if (typed.reject(files, true, false)) continue;
			if (typed.reject(files, true, true)) continue;
			// Diagnostics can be remote from the inferred layout. Follow
			// imports to a fixed point before considering unrelated modules.
			if (typed.rejectDependencies(files)) continue;
			typed.names.clear();
			typed.edits.clear();
			typed.field = () => undefined;
			break;
		}
		// Type-only keys participate in validation but generate no runtime
		// edits, source-map shifts or reserved JavaScript property names.
		if (typed)
			for (const node of typed.names.keys()) {
				if (
					isPropertySignatureDeclaration(node.parent) ||
					isMethodSignatureDeclaration(node.parent) ||
					isLiteralTypeNode(node.parent)
				)
					typed.names.delete(node);
			}
		const records = graph?.allocate(typed?.names);
		const boundary =
			mode === 'npm' && records
				? {
						eligible: new Set(
							[...records.names.keys()].map(k => k.text)
						),
						blocked: new Set<string>(),
					}
				: undefined;

		let moduleId = 0;
		const callSources = [...sources];
		for (const file of program.getSourceFileNames()) {
			if (!/\.d\.[cm]?ts$/.test(file)) continue;
			const declaration = program.getSourceFile(file);
			if (declaration && !program.isSourceFileDefaultLibrary(declaration))
				callSources.push(declaration);
		}
		const calls = await callCuts(native, callSources, checker);
		const registry = typeRegistry(calls, program);
		for (const source of sources) {
			const file = source.fileName;
			const text = await annotate(
				native,
				moduleId++,
				remix ? registry : typeRegistry(calls, program),
				source,
				checker,
				known,
				records,
				typed,
				properties,
				privateNames,
				boundary
			);
			if (text !== undefined) layer.set(file, text);
		}
		const transformed = api.createSnapshot({
			createPrograms,
			fileSystem: createFileSystemLayer([...layer]),
		});
		const [output] = transformed.operation.createdPrograms;
		check(output.getSyntacticDiagnostics(), output);
		// Keep a single checker for cross-file types, but never collect the
		// entire program's JS, raw maps and base64 copies in the same heap.
		const root = dirname(resolve(config));

		for (const batch of emitBatches(sources)) {
			const emitted = output.getJavaScriptEmit(batch);
			check(emitted.diagnostics, output);
			if (emitted.emitSkipped) throw new Error('TypeScript skipped emit');
			for (const [path, js] of emitted.outputFiles) {
				if (!path.endsWith('.js') || !js.sourceFileName) continue;
				const file = js.sourceFileName;
				const source = relative(root, file);
				if (source.startsWith('..' + sep) || isAbsolute(source))
					throw new Error('Source outside project: ' + file);
				const name = source.replace(/\.tsx?$/, '.js');

				const original = program.getSourceFile(file);
				const updated = output.getSourceFile(file);
				const map = emitted.outputFiles.get(
					(path + '.map') as typeof path
				);
				if (!original || !updated || !map)
					throw new Error('Missing emit for ' + source);

				// Maps travel separately to Closure. Consumers load JS under
				// the original TS path and cannot resolve a relative map URL.
				await native.writeModule(
					source,
					name,
					map.text,
					original,
					updated,
					js.text
				);
			}
		}
		await native.manifest(
			properties ?? [],
			[
				...(typed?.names.values() ?? []),
				...(records?.names.values() ?? []),
			],
			identities,
			privateNames,
			boundary
		);
	} finally {
		api.close();
		await native.close();
	}
}
