import {
	type CallExpression,
	type Expression,
	type Identifier,
	isArrayBindingPattern,
	isArrayLiteralExpression,
	isArrayTypeNode,
	isArrowFunction,
	isAsExpression,
	isBinaryExpression,
	isBindingElement,
	isBlock,
	isCallExpression,
	isCallSignatureDeclaration,
	isClassDeclaration,
	isClassExpression,
	isConditionalExpression,
	isConstructorDeclaration,
	isElementAccessExpression,
	isExportDeclaration,
	isExpressionStatement,
	isForInStatement,
	isForOfStatement,
	isFunctionDeclaration,
	isFunctionExpression,
	isFunctionLikeDeclaration,
	isFunctionTypeNode,
	isGetAccessorDeclaration,
	isIdentifier,
	isImportDeclaration,
	isImportSpecifier,
	isImportTypeNode,
	isIndexedAccessTypeNode,
	isInterfaceDeclaration,
	isIntersectionTypeNode,
	isJsxAttribute,
	isJsxClosingElement,
	isJsxElement,
	isJsxExpression,
	isJsxOpeningElement,
	isJsxSelfClosingElement,
	isJsxSpreadAttribute,
	isLiteralExpression,
	isLiteralTypeNode,
	isMethodDeclaration,
	isMethodSignatureDeclaration,
	isNamedImports,
	isNamedTupleMember,
	isNewExpression,
	isNonNullExpression,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isParameterPropertyDeclaration,
	isParenthesizedExpression,
	isPrefixUnaryExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertyDeclaration,
	isPropertySignatureDeclaration,
	isRestTypeNode,
	isReturnStatement,
	isSatisfiesExpression,
	isSetAccessorDeclaration,
	isShorthandPropertyAssignment,
	isSignatureDeclaration,
	isSpreadAssignment,
	isSpreadElement,
	isStringLiteral,
	isTupleTypeNode,
	isTypeAliasDeclaration,
	isTypeLiteralNode,
	isTypeNode,
	isTypeOperatorNode,
	isTypeParameterDeclaration,
	isTypeQueryNode,
	isTypeReferenceNode,
	isUnionTypeNode,
	isVariableDeclaration,
	isVariableDeclarationList,
	isVariableStatement,
	isYieldExpression,
	type NewExpression,
	type Node,
	NodeFlags,
	type ObjectLiteralExpression,
	type SourceFile,
	type StringLiteral,
	SyntaxKind,
} from 'typescript/ast';
import {
	type Checker,
	ElementFlags,
	isObjectType,
	isStringLiteralType,
	SignatureKind,
	SymbolFlags,
	type Symbol as TsSymbol,
	type Type,
	TypeFlags,
} from 'typescript/sync';

import {
	emptyArrayConstruction,
	expandingRecord,
	type importedMembers,
	lazyMembers,
	propertySlot,
	reactHooks,
	recordGraph,
	routeExport,
	standardConstructor,
	type VariadicStep,
	variadicSteps as witnesses,
	wrapperFields,
	recordInput as wrapperInput,
} from './records.js';

type Key = Identifier | StringLiteral;
type Field = {
	key: string;
	sites: Set<Key>;
	occupied: Set<string>;
	writes: number;
	blocked: boolean;
	slot?: string;
};
type Edit = [number, number, string];

export function classMember(node: Node) {
	return (
		isPropertyDeclaration(node) ||
		isMethodDeclaration(node) ||
		isGetAccessorDeclaration(node) ||
		isSetAccessorDeclaration(node) ||
		isParameterPropertyDeclaration(node, node.parent)
	);
}

function spreadType(node: Node) {
	return isRestTypeNode(node) ||
		(isNamedTupleMember(node) && node.dotDotDotToken)
		? node.type
		: undefined;
}

// Every nested T in a newly added slot denotes the same prior payload.
// Locate one such occurrence relative to the fixed end of the successor.
// An empty path marks a bare T, whose unguarded recursive union Closure erases.
function payloadPath(
	slot: Node,
	arg: import('typescript/ast').TupleTypeNode,
	front: boolean
) {
	const path: (string | number | null)[] = [];
	while (slot.parent !== arg) {
		const parent: Node = slot.parent;
		if (isNamedTupleMember(parent)) slot = parent;
		else if (isArrayTypeNode(parent)) {
			path.push(null);
			slot = parent;
		} else if (
			isPropertySignatureDeclaration(parent) &&
			isIdentifier(parent.name)
		) {
			path.push(parent.name.text);
			slot = parent.parent;
		} else return [];
	}
	if (!path.length) return [];
	const index = arg.elements.findIndex(item => item === slot);
	const spread = arg.elements.findIndex(spreadType);
	if (index < 0 || spread < 0) return [];
	path.push(
		index < spread
			? index + (front ? 1 : 0)
			: index - arg.elements.length - (front ? 0 : 1)
	);
	return path.reverse();
}

// TS instantiates a variadic tuple by erasing its alias. Keep an explicit
// witness for the recursive step when no intervening alias survives.
export function variadicWitnesses(sources: SourceFile[], checker: Checker) {
	const aliases = new Map<Node, VariadicStep>();
	function inspect(decl: import('typescript/ast').TypeAliasDeclaration) {
		if (!decl.typeParameters?.length) return;
		const tuple =
			isTypeOperatorNode(decl.type) &&
			decl.type.operator === SyntaxKind.ReadonlyKeyword
				? decl.type.type
				: decl.type;
		if (!isTupleTypeNode(tuple) || tuple.elements.length !== 2) return;
		const front = !!spreadType(tuple.elements[1]!);
		const rest = spreadType(tuple.elements[front ? 1 : 0]!);
		if (!rest) return;
		const param = checker.getTypeAtLocation(rest);
		const params = decl.typeParameters.map(p =>
			checker.getTypeAtLocation(p.name)
		);
		const index = params.findIndex(t => t.id === param.id);
		if (index < 0) return;
		const symbol = checker.getSymbolAtLocation(decl.name);
		if (!symbol) return;
		const path: (string | null)[] = [];
		let branch = tuple.elements[front ? 0 : 1]!;
		if (isNamedTupleMember(branch)) branch = branch.type;
		for (;;) {
			if (isTypeLiteralNode(branch)) {
				const prop = branch.members[0];
				if (
					branch.members.length !== 1 ||
					!prop ||
					!isPropertySignatureDeclaration(prop) ||
					!isIdentifier(prop.name) ||
					!prop.type
				)
					return;
				path.push(prop.name.text);
				branch = prop.type;
			} else if (isArrayTypeNode(branch)) {
				path.push(null);
				branch = branch.elementType;
			} else if (
				isTypeOperatorNode(branch) &&
				branch.operator === SyntaxKind.ReadonlyKeyword
			)
				branch = branch.type;
			else if (
				isTypeReferenceNode(branch) &&
				branch.typeArguments?.length
			) {
				const args = branch.typeArguments;
				if (
					checker.getSymbolAtLocation(branch.typeName)?.id ===
					symbol.id
				) {
					// Map auxiliary parameters through direct forwards and plain
					// arrays. Every such path ends in a repeated parameter.
					if (args.length !== params.length) return;
					const moves = new Map<
						number,
						{ from: number; wrapped: boolean }
					>();
					for (const [i, arg] of args.entries()) {
						if (i === index) continue;
						let value = checker.getTypeAtLocation(arg);
						const seen = new Set<number>();
						while (
							value.isTypeReference() &&
							checker.isArrayType(value) &&
							!value.getAliasSymbol()
						) {
							if (seen.has(value.id)) return;
							seen.add(value.id);
							value = checker.getTypeArguments(value)[0]!;
						}
						const from = params.findIndex(p => p.id === value.id);
						if (from < 0 || from === index) return;
						moves.set(i, { from, wrapped: !!seen.size });
					}
					const used = new Set<number>();
					const arg = args[index]!;
					if (
						!path.length ||
						!isTupleTypeNode(arg) ||
						arg.elements.length < 2
					)
						return;
					let input: VariadicStep['input'];
					let spreads = 0;
					const slots: Node[] = [];
					for (const slot of arg.elements) {
						const spread = spreadType(slot);
						if (spread) {
							if (
								checker.getTypeAtLocation(spread).id !==
								param.id
							)
								return;
							spreads++;
						} else
							slots.push(
								isNamedTupleMember(slot) ? slot.type : slot
							);
					}
					// Each added position must be fully described by the old
					// payload, primitive constants and fixed rows or arrays.
					for (const slot of slots) {
						if (isTypeLiteralNode(slot)) {
							for (const field of slot.members) {
								if (
									!isPropertySignatureDeclaration(field) ||
									!field.type ||
									!isIdentifier(field.name)
								)
									return;
								slots.push(field.type);
							}
						} else if (isArrayTypeNode(slot))
							slots.push(slot.elementType);
						else {
							const value = checker.getTypeAtLocation(slot);
							const source = params.findIndex(
								p => p.id === value.id
							);
							if (source >= 0 && source !== index)
								used.add(source);
							if (
								value.id === param.id &&
								(!input ||
									slot.parent === arg ||
									isNamedTupleMember(slot.parent))
							)
								input = payloadPath(slot, arg, front);
							if (
								source < 0 &&
								!(value.flags & TypeFlags.Primitive)
							)
								return;
						}
					}
					const wrapper = checker.getTypeAtLocation(arg);
					if (
						spreads !== 1 ||
						!wrapper.isTupleType() ||
						!wrapper
							.getTarget()
							.elementFlags.includes(ElementFlags.Required)
					)
						return;
					// Several added fields can rotate at different rates. Stop
					// when all their source positions repeat together, keeping
					// every reachable combination rather than a cross product.
					const states = new Set<string>();
					let positions = Array.from(used);
					for (;;) {
						const key = positions.join(',');
						if (states.has(key)) break;
						states.add(key);
						positions = positions.map(index => {
							const move = moves.get(index)!;
							if (move.wrapped) input = [];
							return move.from;
						});
					}
					const period = states.size;
					if (period > 1 && input) input = [];
					aliases.set(decl, { front, path, input, period });
					return;
				}
				if (args.length !== 1) return;
				const arg = args[0]!;
				const array = checker.getTypeAtLocation(branch);
				if (
					!array.isTypeReference() ||
					!checker.isArrayType(array) ||
					checker.getTypeArguments(array)[0]?.id !==
						checker.getTypeAtLocation(arg).id
				)
					return;
				path.push(null);
				branch = arg;
			} else return;
		}
	}
	function referenced(node: Node) {
		const name = isTypeReferenceNode(node)
			? node.typeName
			: isImportTypeNode(node) && !node.isTypeOf
				? node.qualifier
				: undefined;
		if (!name) return;
		let symbol = checker.getSymbolAtLocation(name);
		if (symbol && symbol.flags & SymbolFlags.Alias)
			symbol = checker.getAliasedSymbol(symbol);
		return symbol?.declarations?.[0]?.resolve();
	}
	// An inline import or global declaration may have no local binding.
	// Follow only directly referenced aliases and their forwards, never
	// scanning a declaration file or matching by name.
	const external = new Set<Node>();
	function inspectExternal(decl: Node) {
		const forwarding: Node[] = [];
		while (
			isTypeAliasDeclaration(decl) &&
			decl.getSourceFile().isDeclarationFile &&
			!external.has(decl)
		) {
			external.add(decl);
			inspect(decl);
			const target = referenced(decl.type);
			if (!target) break;
			forwarding.push(decl);
			decl = target;
		}
		const step = aliases.get(decl);
		if (step) for (const alias of forwarding) aliases.set(alias, step);
	}
	// Index uses by declaration, including local and shadowed aliases.
	const calls: (CallExpression | NewExpression)[] = [];
	const uses = new Map<Node, Node[]>();
	const indexed: Node[] = [];
	const todo: Node[] = [...sources];
	while (todo.length) {
		const node = todo.pop()!;
		if (isCallExpression(node) || isNewExpression(node)) calls.push(node);
		if (isArrayBindingPattern(node)) indexed.push(node);
		if (isSpreadElement(node) || isForOfStatement(node))
			indexed.push(node.expression);
		if (isTypeAliasDeclaration(node)) inspect(node);
		const decl = referenced(node);
		if (decl) {
			const list = uses.get(decl) ?? [];
			list.push(node);
			uses.set(decl, list);
		}
		if (isElementAccessExpression(node)) indexed.push(node.expression);
		else if (isIndexedAccessTypeNode(node)) indexed.push(node.objectType);
		node.forEachChild(child => {
			todo.push(child);
		});
	}
	for (const decl of uses.keys()) inspectExternal(decl);
	if (!aliases.size) return;
	// A collection method, Array.from, or a constructor such as Set can
	// project the element union without a written indexed access.
	for (const call of calls) {
		if (isPropertyAccessExpression(call.expression))
			indexed.push(call.expression.expression);
		for (const arg of call.arguments ?? [])
			if (!isSpreadElement(arg) && !isLiteralExpression(arg))
				indexed.push(arg);
	}
	function tuples(type: Type | undefined) {
		if (!type) return [];
		return type.isUnionType()
			? type.getTypes().filter(t => t.isTupleType())
			: type.isTupleType()
				? [type]
				: [];
	}
	const pending = new Set<Type>();
	for (const node of indexed) {
		const value = checker.getNonNullableType(
			checker.getTypeAtLocation(node)
		);
		for (const tuple of tuples(value)) pending.add(tuple);
	}
	// A reference inside a generic holder has a different checker type
	// for each instantiation. Follow the written field and array path
	// out to each use, visiting each declaration once on a path.
	type Binding = {
		decl: Node;
		step: VariadicStep;
		path: (string | number | null)[];
		seen: Set<Node>;
	};
	const returns = new Map<Node, Pick<Binding, 'step' | 'path'>[]>();
	const bindings: Binding[] = Array.from(aliases, ([decl, step]) => ({
		decl,
		step,
		path: [],
		seen: new Set([decl]),
	}));
	for (const { decl, step, path, seen } of bindings) {
		for (const use of uses.get(decl) ?? []) {
			const value = project(
				checker.getTypeAtLocation(use),
				path,
				checker
			);
			for (const tuple of tuples(value)) witnesses.set(tuple, step);
			let current = use;
			const outer = path.slice();
			for (;;) {
				const parent = current.parent;
				if (
					isTypeAliasDeclaration(parent) ||
					isInterfaceDeclaration(current)
				) {
					const enclosing = isInterfaceDeclaration(current)
						? current
						: parent;
					if (!seen.has(enclosing))
						bindings.push({
							decl: enclosing,
							step,
							path: outer,
							seen: new Set([...seen, enclosing]),
						});
					break;
				}
				if (
					isPropertySignatureDeclaration(parent) &&
					parent.type === current &&
					isIdentifier(parent.name)
				) {
					outer.unshift(parent.name.text);
					current = parent.parent;
					continue;
				}
				if (
					isNamedTupleMember(parent) &&
					parent.type === current &&
					!parent.dotDotDotToken
				) {
					current = parent;
					continue;
				}
				if (
					isTupleTypeNode(parent) &&
					!parent.elements.some(spreadType)
				) {
					const index = parent.elements.findIndex(
						elem => elem === current
					);
					if (index < 0) break;
					outer.unshift(index);
					current = parent;
					continue;
				}
				if (isSignatureDeclaration(parent) && parent.type === current) {
					const list = returns.get(parent) ?? [];
					list.push({ step, path: outer });
					returns.set(parent, list);
					break;
				}
				if (isArrayTypeNode(parent)) {
					outer.unshift(null);
					current = parent;
					continue;
				}
				if (
					isTypeOperatorNode(parent) &&
					parent.operator === SyntaxKind.ReadonlyKeyword
				) {
					current = parent;
					continue;
				}
				if (
					isTypeReferenceNode(parent) &&
					parent.typeArguments?.[0] === current
				) {
					const ref = checker.getTypeAtLocation(parent);
					if (
						ref.isTypeReference() &&
						checker.isArrayType(ref) &&
						checker.getTypeArguments(ref)[0]?.id ===
							checker.getTypeAtLocation(current).id
					) {
						outer.unshift(null);
						current = parent;
						continue;
					}
				}
				break;
			}
		}
	}
	// Instantiating a generic return type can produce an anonymous
	// tuple that no type reference in the caller names.
	if (returns.size)
		for (const call of calls) {
			const decl = checker
				.getResolvedSignature(call)
				?.declaration?.resolve();
			const matches = decl && returns.get(decl);
			if (!matches) continue;
			for (const { step, path } of matches) {
				const value = project(
					checker.getNonNullableType(checker.getTypeAtLocation(call)),
					path,
					checker
				);
				for (const tuple of tuples(value)) witnesses.set(tuple, step);
			}
		}
	// Return annotations are printed before their expressions. Trace
	// recursive steps only through the actual array consumers.
	const receivers = [...pending].filter(t => witnesses.has(t));
	for (const current of receivers) {
		if (!pending.delete(current)) continue;
		const edge = anonymousEdge(current, checker);
		if (edge)
			for (const child of edge.cuts)
				if (pending.has(child)) receivers.push(child);
	}
}
function project(
	child: Type,
	path: (string | number | null)[],
	checker: Checker,
	records?: Type[]
) {
	let next: Type = child;
	for (const key of path) {
		if (typeof key === 'number') {
			if (!next.isTupleType()) return;
			const item = checker.getTypeArguments(next).at(key);
			if (!item) return;
			next = item;
		} else if (key === null) {
			if (!next.isTypeReference() || !checker.isArrayType(next)) return;
			next = checker.getTypeArguments(next)[0]!;
		} else {
			records?.push(next);
			const field = checker.getTypeOfPropertyOfType(next, key);
			if (!field) return;
			next = checker.getNonNullableType(field);
		}
	}
	return next;
}
function anonymousEdge(type: Type, checker: Checker) {
	const step = witnesses.get(type);
	if (!step || !type.isTupleType()) return;
	const args = checker.getTypeArguments(type);
	const child = args[step.front ? 0 : args.length - 1];
	if (!child) return;
	const records: Type[] = [];
	const next = project(child, step.path, checker, records);
	if (!next) return;
	// A union in the spread argument distributes the tuple, but its
	// recursive field can still refer to all instantiated alternatives.
	const cuts = next.isUnionType() ? next.getTypes() : [next];
	if (cuts.some(t => !t.isTupleType() || t.id === type.id)) return;
	const payloads = new Set<Type>();
	let layer: readonly Type[] = cuts;
	// Follow only the distinct parameter positions proved by the declaration.
	for (let i = 0; i < step.period; i++) {
		const successors = new Set<Type>();
		for (const t of layer) {
			if (!t.isTupleType()) return;
			witnesses.set(t, step);
			const slots = checker.getTypeArguments(t);
			for (const value of step.front
				? slots.slice(1)
				: slots.slice(0, -1))
				payloads.add(value);
			if (i + 1 === step.period) continue;
			const row = slots[step.front ? 0 : slots.length - 1];
			const projected = row && project(row, step.path, checker, records);
			if (!projected) return;
			for (const member of projected.isUnionType()
				? projected.getTypes()
				: [projected])
				successors.add(member);
		}
		layer = Array.from(successors);
	}
	// A distributed spread can carry either one tuple or the full input
	// union in an added slot. Bind every such tuple to the same payload.
	const prior = new Set<Type>();
	if (step.input?.length) {
		for (const child of cuts) {
			const input = project(child, step.input, checker);
			if (!input) {
				prior.clear();
				break;
			}
			for (const t of input.isUnionType() ? input.getTypes() : [input])
				prior.add(t);
		}
	}
	return {
		prior,
		records,
		cuts,
		nodes: [{ type, edges: new Map([[child.id, null]]) }],
		payloads,
	};
}
// In T | Tree<T[]>[] the array is anonymous. The union, rather than
// the array itself, carries the recursive alias. Prove the same edge
// on the open declaration to exclude finite conditional recurrences.
function growingUnionArray(type: Type, checker: Checker) {
	function element(t: Type | undefined) {
		if (t?.isTypeReference() && checker.isArrayType(t))
			return checker.getTypeArguments(t)[0];
	}
	const union = element(type);
	if (!union?.isUnionType()) return;
	const owner = union.getAliasSymbol();
	if (!owner || union.getAliasTypeArguments().length !== 1) return;
	function link(t: Type) {
		if (!t.isUnionType() || t.getTypes().length !== 2) return;
		const arg = t.getAliasTypeArguments()[0];
		if (!arg || !t.getTypes().some(x => x.id === arg.id)) return;
		const item = t.getTypes().find(x => x.id !== arg.id);
		if (!item) return;
		const child = element(item);
		if (
			child &&
			child.getAliasSymbol()?.id === owner?.id &&
			element(child.getAliasTypeArguments()[0])?.id === arg.id
		)
			return { item, arg };
	}
	if (!link(checker.getDeclaredTypeOfSymbol(owner))?.arg.isTypeParameter())
		return;
	const row = link(union);
	if (row)
		return {
			nodes: [{ type, edges: new Map([[row.item.id, null]]) }],
			payloads: new Set([row.arg]),
		};
}
// Inspect the declared graph before substitution so concrete arguments and
// finite conditional recurrences cannot be mistaken for unbounded growth.
// Follow parameters through arrays, singleton tuples and record wrappers.
// A dependency cycle grows when a wrapper occurs on a cycle edge.
export function expandingArrayEdge(
	type: Type,
	checker: Checker
):
	| {
			nodes: { type: Type; edges: Map<number, number | null> }[];
			cuts?: readonly Type[];
			prior?: Set<Type>;
			records?: Type[];
			payloads: Set<Type>;
	  }
	| undefined {
	if (witnesses.has(type)) return anonymousEdge(type, checker);
	if (!type.isTypeReference()) return;
	if (!type.getAliasTypeArguments().length)
		return growingUnionArray(type, checker);
	if (!(type.isTupleType() || checker.isArrayType(type))) return;
	if (!type.getAliasSymbol()) return;
	function parts(t: Type) {
		return t.isUnionType() ? t.getTypes() : [t];
	}
	// One destination parameter can depend on several source positions.
	// Merge parallel paths by position and retain any wrapping step.
	type Dependency = Map<number, boolean>;
	type Step = {
		type: Type;
		parent?: Step;
		inline?: {
			remaining: Set<number>;
			base: Type;
			params: readonly Type[];
			inputs: readonly Type[];
		};
		args: Dependency[];
		edges: Map<number, number | null>;
	};
	const payloads = new Set(type.getAliasTypeArguments());
	const nodes: Step[] = [{ type, args: [], edges: new Map() }];
	let expands = false;
	// Each branch has its own parameter mapping. The same declaration
	// can occur in sibling branches with different concrete payloads.
	for (const node of nodes) {
		const type = node.type;
		const alias = type.getAliasSymbol();
		if (!type.isTypeReference()) return;
		const base =
			node.inline?.base ??
			(alias && checker.getDeclaredTypeOfSymbol(alias));
		if (
			!base?.isTypeReference() ||
			(!node.inline && base.getAliasSymbol()?.id !== alias?.id) ||
			!(base.isTupleType() || checker.isArrayType(base))
		)
			return;
		const flags = base.isTupleType() ? base.getTarget().elementFlags : [];
		const first = flags.indexOf(ElementFlags.Variadic);
		const last = flags.lastIndexOf(ElementFlags.Variadic);
		if (first >= 0 && !node.inline) return;
		const params = node.inline?.params ?? base.getAliasTypeArguments();
		const inputs = node.inline?.inputs ?? type.getAliasTypeArguments();
		if (params.length !== inputs.length) return;
		function parameter(t: Type) {
			const origin = wrapperInput(t, checker);
			if (!origin) return;
			const index = params.findIndex(p => p.id === origin.input.id);
			if (index >= 0 && origin.accepts(inputs[index]!))
				return { index, grows: t.id !== origin.input.id };
		}
		// A named wrapper keeps its actual type arguments in its identity,
		// including a parameter unused in its fields. Follow these arguments
		// rather than recursively expanding instantiated alias bodies.
		function retained(field: Type) {
			if (
				!field.getAliasSymbol() ||
				!field.isObjectType() ||
				(field.isTupleType() &&
					field
						.getTarget()
						.elementFlags.includes(ElementFlags.Variadic))
			)
				return;
			const args = field.getAliasTypeArguments();
			if (
				!args.length ||
				(!field.isTupleType() &&
					!checker.isArrayType(field) &&
					!wrapperFields(field, checker))
			)
				return;
			return args;
		}
		function dependency(
			t: Type,
			variable?: number
		): Dependency | undefined {
			const arg = !retained(t) && parameter(t);
			if (arg) return new Map([[arg.index, arg.grows]]);
			// Every path below a fixed row, array, or tuple adds a wrapper.
			// A repeated alias is safe only for an explicit nested use such
			// as Pair<Pair<T,U>,U>, never for a fresh recursive substitution.
			if (t.isUnionType()) return;
			const links: Dependency = new Map();
			const stack: (Type | number)[] = [t];
			const seen = new Set<number>();
			const active = new Set<number>();
			while (stack.length) {
				const field = stack.pop()!;
				if (typeof field === 'number') {
					active.delete(field);
					continue;
				}
				if (seen.has(field.id) || field.flags & TypeFlags.Primitive)
					continue;
				seen.add(field.id);
				if (field.isTypeParameter()) {
					const index = params.findIndex(p => p.id === field.id);
					if (index < 0) return;
					links.set(index, true);
					continue;
				}
				if (field.isUnionType()) {
					const required = field
						.getTypes()
						.filter(p => !(p.flags & TypeFlags.Nullable));
					// Outside a container a union can simply stabilize. Inside
					// one, primitive alternatives cannot absorb the growing
					// object if all the other parameters stay primitive.
					if (
						required.length > 1 &&
						(variable === undefined ||
							inputs.some(
								(input, i) =>
									i !== variable &&
									parts(input).some(
										p => !(p.flags & TypeFlags.Primitive)
									)
							))
					)
						return;
					for (const part of required) stack.push(part);
					continue;
				}
				if (witnesses.has(field)) return;
				const args = retained(field);
				if (args) {
					for (const arg of args) stack.push(arg);
					continue;
				}
				const owner =
					field.getAliasSymbol() ??
					(!field.isTypeReference() && field.getSymbol());
				// Tuple and array instantiation can erase the alias altogether.
				// A fresh anonymous node must correspond to a written type.
				if (!owner && !writtenType(field.id)) return;
				if (owner) {
					if (active.has(owner.id)) {
						if (!writtenType(field.id)) return;
					} else {
						active.add(owner.id);
						stack.push(owner.id);
					}
				}
				if (
					field.isTupleType() &&
					field
						.getTarget()
						.elementFlags.includes(ElementFlags.Variadic)
				)
					return;
				const children =
					field.isTypeReference() &&
					(field.isTupleType() || checker.isArrayType(field))
						? checker.getTypeArguments(field)
						: wrapperFields(field, checker);
				if (!children) return;
				for (const child of children) stack.push(child);
			}
			return links.size ? links : undefined;
		}
		let written = node.inline?.remaining;
		function writtenType(id: number) {
			if (!written) {
				const decl = alias?.declarations?.[0]?.resolve();
				if (!decl || !isTypeAliasDeclaration(decl)) return;
				written = new Set<number>();
				const todo: Node[] = [decl.type];
				for (const n of todo) {
					if (isTypeNode(n))
						written.add(checker.getTypeAtLocation(n).id);
					n.forEachChild(child => {
						todo.push(child);
					});
				}
			}
			return written.has(id);
		}

		for (const [i, element] of checker.getTypeArguments(base).entries()) {
			for (const member of parts(element)) {
				if (
					member.flags & TypeFlags.Primitive ||
					(member.isObjectType() && !member.isTypeReference()
						? dependency(member)
						: parameter(member))
				)
					continue;
				// Fixed slots after an open spread are measured from the end.
				if (first >= 0 && i >= first && i <= last) return;
				const slots = checker.getTypeArguments(type);
				const actual =
					slots[
						last >= 0 && i > last
							? slots.length - (flags.length - i)
							: i
					];
				if (!actual) return;
				// TS can erase an alias when instantiating a variadic tuple.
				// Follow anonymous containers only through types written in
				// the enclosing declaration. Consume one per step so fresh
				// instantiations cannot generate an infinite anonymous path.
				if (
					element.id === member.id &&
					!member.getAliasSymbol() &&
					!actual.getAliasSymbol() &&
					member.isTypeReference() &&
					actual.isTypeReference() &&
					((member.isTupleType() && actual.isTupleType()) ||
						(checker.isArrayType(member) &&
							checker.isArrayType(actual)))
				) {
					if (!writtenType(member.id)) return;

					const remaining = new Set(written);
					remaining.delete(member.id);
					if (node.edges.has(actual.id)) continue;
					node.edges.set(actual.id, nodes.length);
					nodes.push({
						type: actual,
						parent: node,
						args: params.map(
							(_, index) => new Map([[index, false]])
						),
						edges: new Map(),
						inline: { base: member, params, inputs, remaining },
					});
					continue;
				}
				const target = member.getAliasSymbol();
				if (!target || !member.isTypeReference()) return;
				const mapped: Dependency[] = [];
				const actualArgs = member.getAliasTypeArguments();
				// Fixed primitive arguments carry no dependencies. Match them
				// exactly so distinct branches of the same alias stay separate.
				const fixed = actualArgs.map(t =>
					parts(t).every(
						p =>
							!!(p.flags & TypeFlags.Primitive) &&
							!(p.flags & TypeFlags.Instantiable)
					)
				);
				const changes = actualArgs.flatMap((t, i) =>
					fixed[i] || t.id === params[i]?.id ? [] : [i]
				);
				const variable =
					target.id === alias?.id && changes.length === 1
						? changes[0]
						: undefined;
				for (const [i, argument] of actualArgs.entries()) {
					const arg = fixed[i]
						? new Map<number, boolean>()
						: dependency(argument, variable);
					if (!arg) return;
					mapped.push(arg);
				}
				if (!mapped.length) return;

				// The same union can contain both A<T> and A<T[]>.
				// Match unchanged arguments by identity before widening.
				const matches = parts(actual).filter(
					part =>
						part.getAliasSymbol()?.id === target.id &&
						mapped.every((links, i) => {
							const value = part.getAliasTypeArguments()[i];
							if (!value) return false;
							if (fixed[i]) return value.id === actualArgs[i]!.id;
							for (const [index, grows] of links)
								if ((value.id !== inputs[index]!.id) !== grows)
									return false;
							return true;
						}) &&
						!inputs.some(arg =>
							parts(arg).some(input => input.id === part.id)
						)
				);
				if (!matches.length) return;
				// Compose dependencies back to the nearest occurrence on
				// this path. Only a wrapper on a dependency cycle grows.
				let ancestor: Step | undefined = node;
				let links = mapped;
				while (
					ancestor &&
					ancestor.type.getAliasSymbol()?.id !== target.id
				) {
					if (!ancestor.parent) {
						ancestor = undefined;
						break;
					}
					const args = ancestor.args;
					links = links.map(link => {
						const combined: Dependency = new Map();
						for (const [source, grows] of link)
							for (const [index, prior] of args[source]!)
								combined.set(
									index,
									grows ||
										prior ||
										combined.get(index) === true
								);
						return combined;
					});
					ancestor = ancestor.parent;
				}
				const repeats = ancestor && growing(links);
				for (const match of matches) {
					if (node.edges.has(match.id)) continue;
					if (repeats) {
						expands = true;
						node.edges.set(match.id, null);
					} else if (!ancestor) {
						node.edges.set(match.id, nodes.length);
						nodes.push({
							type: match,
							parent: node,
							args: mapped,
							edges: new Map(),
						});
					}
					for (const arg of match.getAliasTypeArguments())
						payloads.add(arg);
				}
			}
		}
		for (const element of checker.getTypeArguments(type))
			for (const part of parts(element))
				if (!node.edges.has(part.id)) payloads.add(part);
	}
	if (expands) return { nodes, payloads };
	function growing(mapped: Dependency[]) {
		for (const [start, links] of mapped.entries()) {
			const reachable = new Set<number>();
			for (const [index, grows] of links) if (grows) reachable.add(index);
			for (const next of reachable) {
				if (next === start) return true;
				for (const index of mapped[next]!.keys()) reachable.add(index);
			}
		}
		return false;
	}
}

// Attach inferred object literals to the same property identity as their
// contextual type. Unrelated records can expose the same spelling publicly.
export function typedFields(
	sources: SourceFile[],
	checker: Checker,
	consumed: ReturnType<typeof importedMembers>,
	identities: Map<string, string>
) {
	const fields = new Set<Field>();
	const declarations = new Map<Node, Field>();
	const keys = new Set<string>();
	const local = new Set(sources);
	const owners = new Set<Type>();
	const observedKeys = new Set<Type>();
	// In a locally constructed array the row type can be inline, or
	// extend an imported record with fields owned only by this array.
	function localRow(node: Node) {
		let t = node;
		while (
			t.parent.kind === SyntaxKind.IntersectionType ||
			t.parent.kind === SyntaxKind.ParenthesizedType
		)
			t = t.parent;
		if (t.parent.kind !== SyntaxKind.ArrayType) return false;
		// A nested anonymous element has a stable declaration even
		// when readonly vectors or an optional outer array surround it.
		let container = t.parent.parent;
		while (
			container.kind === SyntaxKind.TypeOperator ||
			container.kind === SyntaxKind.ParenthesizedType ||
			container.kind === SyntaxKind.ArrayType
		)
			container = container.parent;
		if (
			isPropertySignatureDeclaration(container) &&
			(isInterfaceDeclaration(container.parent) ||
				isTypeLiteralNode(container.parent))
		)
			return true;
		const decl = container;
		if (decl.kind === SyntaxKind.Parameter) return true;
		return (
			isVariableDeclaration(decl) &&
			decl.type === t.parent &&
			!!decl.initializer &&
			isArrayLiteralExpression(decl.initializer) &&
			!decl.initializer.elements.length &&
			!!(decl.parent.flags & NodeFlags.Const)
		);
	}
	// Resolve a callback argument at every direct call of its owner.
	// Each implementation must have a local body with the exact input
	// type, or be a state setter returning that type to the component.
	const setters = new Map<Node, Type>();
	const stateBindings = new Set<Node>();
	const reactHook = reactHooks(sources, checker, true, true);
	const hookCalls = new Map<CallExpression, string>();
	const identityInputs = new Set<Node>();
	const stateCalls = new Set<Node>();
	const stateRows = new Map<Node, Type>();
	const boundaries: Node[] = [];
	const namedLazy = new Map<Node, Map<Node, Node>>();
	const lazyBindings = new Map<Node, Node>();
	const lazyNames = new Map<Node, Set<string>>();
	const refs = new Map<string, Identifier[]>();
	const candidateNames = new Set<string>();
	let opaqueSources: Set<SourceFile> | undefined;
	let mutationObserver = false;
	function stateHook(node: Node) {
		if (
			!mutationObserver &&
			(isIdentifier(node) || isStringLiteral(node))
		) {
			const key = node.text;
			if (
				/^(useMutationState|useIsMutating|MutationCache|setMutationDefaults|shouldDehydrateMutation|mutationCache|setDefaultOptions)$/.test(
					key
				) ||
				(key === 'mutations' &&
					(isShorthandPropertyAssignment(node.parent) ||
						(isPropertyAssignment(node.parent) &&
							node.parent.name === node &&
							(!isObjectLiteralExpression(
								node.parent.initializer
							) ||
								node.parent.initializer.properties.some(
									p =>
										!isPropertyAssignment(p) ||
										!isIdentifier(p.name) ||
										/^(retry|scope|mutationFn|onSettled|onError|onSuccess|onMutate|networkMode|__proto__)$/.test(
											p.name.text
										)
								)))))
			)
				mutationObserver = true;
			if (key === 'getMutationCache') {
				// Clearing the cache observes no variables. Any other use
				// may enumerate entries, even without a mutation key.
				const member = node.parent,
					get = member.parent,
					dest = get.parent;
				if (
					!isPropertyAccessExpression(member) ||
					member.name !== node ||
					!isCallExpression(get) ||
					get.expression !== member ||
					!isPropertyAccessExpression(dest) ||
					dest.expression !== get ||
					dest.name.text !== 'clear' ||
					!isCallExpression(dest.parent) ||
					dest.parent.expression !== dest
				)
					mutationObserver = true;
			}
		}
		if (isCallExpression(node)) {
			const hook = reactHook(node.expression);
			if (hook) hookCalls.set(node, hook);
		}
		if (isImportDeclaration(node)) {
			const list = node.importClause?.namedBindings;
			if (!list || !isNamedImports(list))
				boundaries.push(node.moduleSpecifier);
		}
		if (isExportDeclaration(node) && node.moduleSpecifier)
			boundaries.push(node.moduleSpecifier);
		if (
			isCallExpression(node) &&
			(node.expression.kind === SyntaxKind.ImportKeyword ||
				(isIdentifier(node.expression) &&
					node.expression.text === 'require')) &&
			node.arguments[0]
		)
			if (!namedLazy.has(node)) boundaries.push(node.arguments[0]);
		if (isIdentifier(node) && candidateNames.has(node.text)) {
			const list = refs.get(node.text) ?? [];
			list.push(node);
			refs.set(node.text, list);
		}
	}
	function single(node: Node) {
		const ds = checker.getSymbolAtLocation(node)?.declarations;
		return ds?.length === 1 ? ds[0]?.resolve() : undefined;
	}
	// A union can hide a callable constituent even when the union
	// itself has no common call signature (React treats it as an updater).
	function recordInput(t: Type): boolean {
		if (t.isUnionType()) return t.getTypes().every(recordInput);
		return (
			(isObjectType(t) || t.isIntersectionType()) &&
			!checker.getSignaturesOfType(t, SignatureKind.Call).length
		);
	}
	// Check the value at the call and the state sink against the same
	// layout. Nullish alternatives have no keys. Delay adoption until
	// references are visited so that every producer has been collected.
	function callbackValue(arg: Expression, target: Type, commit: boolean) {
		if (!recordInput(target)) return false;
		const actual = checker.getNonNullableType(
			checker.getTypeAtLocation(arg)
		);
		if (commit && isObjectLiteralExpression(arg)) {
			const context = checker.getContextualType(arg);
			if (
				context &&
				checker.getNonNullableType(context) === target &&
				owners.has(target)
			)
				return true;
		}
		if (actual === target) return true;
		if (!owners.has(target) || !isIdentifier(arg) || !recordInput(actual))
			return false;
		const binding = single(arg);
		if (
			!binding ||
			!isVariableDeclaration(binding) ||
			binding.type ||
			!(binding.parent.flags & NodeFlags.Const) ||
			!binding.initializer ||
			!isObjectLiteralExpression(binding.initializer)
		)
			return false;
		const source = binding.initializer;
		if (
			!source.properties.every(
				p =>
					(isPropertyAssignment(p) ||
						isShorthandPropertyAssignment(p)) &&
					isIdentifier(p.name) &&
					!!property(target, p.name.text)
			)
		)
			return false;
		if (commit) adopt(actual, target);
		return true;
	}
	const consumers = new Map<Node, Type | undefined>();
	function opaqueModule(source: SourceFile) {
		if (!opaqueSources) {
			opaqueSources = new Set();
			for (const path of boundaries) {
				if (!isStringLiteral(path)) continue;
				for (const d of checker.getSymbolAtLocation(path)
					?.declarations ?? []) {
					const src = d.resolve()?.getSourceFile();
					if (src) opaqueSources.add(src);
				}
			}
		}
		return opaqueSources.has(source);
	}
	// A route can re-export a different component from the same
	// module. Only a path selecting this binding adds another caller.
	function opaqueExport(source: SourceFile, name: string) {
		if (!opaqueModule(source)) return false;
		return boundaries.some(path => {
			if (!isStringLiteral(path)) return false;
			const p = path.parent;
			if (isExportDeclaration(p)) {
				if (p.isTypeOnly) return false;
				if (
					p.exportClause?.kind === SyntaxKind.NamedExports &&
					!p.exportClause.elements.some(
						e =>
							!e.isTypeOnly &&
							(e.propertyName ?? e.name).text === name
					)
				)
					return false;
			}
			return checker
				.getSymbolAtLocation(path)
				?.declarations?.some(
					d => d.resolve()?.getSourceFile() === source
				);
		});
	}
	const localVisitors = new Set<CallExpression>();
	const callableArgs = new Map<Expression, Node>();
	const visitorResults = new Set<CallExpression>();
	const methodInputs = new Map<Expression, CallExpression>();
	const contextualCalls = new Map<CallExpression, Type>();
	// The contextual type of an immediately awaited call may also
	// include PromiseLike. Check the actual Promise, each implementation
	// and the array after await against one element declaration.
	const awaitedRows = new Map<CallExpression, Type>();
	function promiseRow(type: Type) {
		if (
			!type.isTypeReference() ||
			type.getSymbol()?.name !== 'Promise' ||
			!type
				.getSymbol()
				?.declarations?.some(d =>
					/lib\..*\.d\.ts$/.test(
						d.resolve()?.getSourceFile().fileName ?? ''
					)
				)
		)
			return;
		const [result] = checker.getTypeArguments(type);
		if (result && result.isTypeReference() && checker.isArrayType(result))
			return checker.getTypeArguments(result)[0];
	}

	// A factory can capture records in a returned visitor. Follow the
	// returned function through const aliases and local formal parameters.
	// Each invocation must supply an inline callback with the original
	// element type. An opaque callback can inspect all captured records.
	function visitorInputs(call: CallExpression) {
		const arrow = call.parent;
		if (
			!isArrowFunction(arrow) ||
			arrow.body !== call ||
			arrow.parameters.length !== 1 ||
			!isIdentifier(call.expression) ||
			single(call.expression) !== arrow.parameters[0] ||
			!isReturnStatement(arrow.parent) ||
			call.arguments.some(isSpreadElement)
		)
			return;
		const factory = arrow.parent.parent.parent;
		if (
			!isFunctionDeclaration(factory) ||
			!factory.name ||
			!factory.type ||
			factory.body !== arrow.parent.parent ||
			factory.modifiers?.some(
				m => m.kind === SyntaxKind.DefaultKeyword
			) ||
			route(factory) ||
			lazyNames.has(factory)
		)
			return;
		const arrays = new Map<number, Type>();
		for (const [i, arg] of call.arguments.entries()) {
			const t = checker.getTypeAtLocation(arg);
			if (t.isTypeReference() && checker.isArrayType(t))
				arrays.set(i, checker.getTypeArguments(t)[0]!);
		}
		if (!arrays.size) return;
		if (factory.modifiers?.length && opaqueModule(factory.getSourceFile()))
			return;
		const pending = new Set<Identifier>([factory.name]);
		const visits = new Set<CallExpression>();
		function follow(value: Expression): boolean {
			const p = value.parent;
			if (
				isVariableDeclaration(p) &&
				isIdentifier(p.name) &&
				!p.type &&
				p.initializer === value &&
				p.parent.flags & NodeFlags.Const &&
				isVariableStatement(p.parent.parent) &&
				!p.parent.parent.modifiers?.length
			) {
				pending.add(p.name);
				return true;
			}
			if (!isCallExpression(p) || p.arguments.some(isSpreadElement))
				return false;
			if (p.expression === value) {
				const cb = p.arguments[0];
				if (
					p.arguments.length !== 1 ||
					!cb ||
					!isArrowFunction(cb) ||
					cb.parameters.some(
						t => t.dotDotDotToken || t.initializer || t.type
					)
				)
					return false;
				visits.add(p);
				for (const [i, element] of arrays) {
					const input = cb.parameters[i];
					if (!input) continue;
					const t = checker.getTypeAtLocation(input);
					if (
						!t.isTypeReference() ||
						!checker.isArrayType(t) ||
						checker.getTypeArguments(t)[0] !== element
					)
						return false;
				}
				return true;
			}
			const target = checker
				.getResolvedSignature(p)
				.declaration?.resolve();
			if (
				!target ||
				!local.has(target.getSourceFile()) ||
				!(isArrowFunction(target) || isFunctionDeclaration(target)) ||
				!target.body ||
				/\barguments\b/.test(
					target.body.getText(target.getSourceFile())
				)
			)
				return false;
			const param = target.parameters[p.arguments.indexOf(value)];
			if (
				!param ||
				!isIdentifier(param.name) ||
				param.dotDotDotToken ||
				!param.type ||
				checker.getTypeAtLocation(param) !==
					checker.getTypeAtLocation(value)
			)
				return false;
			pending.add(param.name);
			return true;
		}
		for (const key of pending) {
			const names = new Set([key.text]);
			for (const name of names) {
				const ids = refs.get(name);
				if (!ids) return;
				const symbols = checker.getSymbolAtLocation(ids);
				for (const [i, id] of ids.entries()) {
					if (id === key) continue;
					const p = id.parent;
					let s = isShorthandPropertyAssignment(p)
						? checker.getShorthandAssignmentValueSymbol(p)
						: symbols[i];
					if (s && s.flags & SymbolFlags.Alias)
						s = checker.getAliasedSymbol(s);
					if (!s?.declarations?.some(d => d.resolve() === key.parent))
						continue;
					if (isImportSpecifier(p)) {
						names.add(p.name.text);
						continue;
					}
					if (key === factory.name) {
						if (
							!isCallExpression(p) ||
							p.expression !== id ||
							!follow(p)
						)
							return;
					} else if (!follow(id)) return;
				}
			}
		}
		if (!visits.size) return;
		// Only forward a return layout when the implementation directly
		// returns the visitor result and the callback has that exact type.
		for (const visit of visits) {
			localVisitors.add(visit);
			const cb = visit.arguments[0]!;
			const sig = checker.getSignaturesOfType(
				checker.getTypeAtLocation(cb),
				SignatureKind.Call
			);
			const output = checker.getTypeAtLocation(visit);
			if (
				sig.length === 1 &&
				checker.getReturnTypeOfSignature(sig[0]!) === output &&
				checker.isArrayType(output) &&
				output.isTypeReference() &&
				[...arrays.values()].includes(
					checker.getTypeArguments(output)[0]!
				)
			)
				visitorResults.add(visit);
		}
		for (const index of arrays.keys())
			identityInputs.add(call.arguments[index]!);
	}
	// A destructured callback can have several JSX producers, including
	// named imports. Check the actual bindings, never just the signature.
	function jsxInput(id: Identifier, decl: Node, target: Type) {
		const binding = single(id);
		if (
			!binding ||
			!isBindingElement(binding) ||
			binding.initializer ||
			binding.dotDotDotToken ||
			!isObjectBindingPattern(binding.parent)
		)
			return false;
		const key = binding.propertyName ?? binding.name;
		if (
			!key ||
			!isIdentifier(key) ||
			!isPropertySignatureDeclaration(decl.parent) ||
			!isIdentifier(decl.parent.name) ||
			decl.parent.name.text !== key.text
		)
			return false;
		const fn = binding.parent.parent.parent;
		if (
			!isFunctionDeclaration(fn) ||
			!fn.name ||
			!fn.body ||
			fn.parameters.length !== 1 ||
			fn.parameters[0]?.type !== decl.parent.parent ||
			fn.parameters[0]?.initializer ||
			fn.typeParameters?.length ||
			fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
			opaqueModule(fn.getSourceFile()) ||
			single(fn.name) !== fn ||
			!recordInput(target)
		)
			return false;
		// Destructured parameters are writable. Every other use must
		// also be a direct call, ruling out reassignment and aliases.
		for (const ref of refs.get(id.text) ?? []) {
			if (ref === binding.name || single(ref) !== binding) continue;
			if (!isCallExpression(ref.parent) || ref.parent.expression !== ref)
				return false;
		}
		if (/^(children|key|ref|__self|__source)$/.test(key.text)) return false;
		const names = new Set([fn.name.text]);
		let count = 0;
		for (const name of names)
			for (const tag of refs.get(name) ?? []) {
				if (tag === fn.name) continue;
				const p = tag.parent;
				let ref = isShorthandPropertyAssignment(p)
					? checker.getShorthandAssignmentValueSymbol(p)
					: p.kind === SyntaxKind.ExportSpecifier
						? checker.getExportSpecifierLocalTargetSymbol(p)
						: checker.getSymbolAtLocation(tag);
				if (ref && ref.flags & SymbolFlags.Alias)
					ref = checker.getAliasedSymbol(ref);
				if (ref !== checker.getSymbolAtLocation(fn.name)) continue;
				if (isImportSpecifier(p)) {
					names.add(p.name.text);
					continue;
				}
				if (isJsxClosingElement(p)) continue;
				if (
					!(isJsxOpeningElement(p) || isJsxSelfClosingElement(p)) ||
					p.tagName !== tag
				)
					return false;
				let found = false;
				for (const a of p.attributes.properties) {
					if (!isJsxAttribute(a) || !isIdentifier(a.name))
						return false;
					if (a.name.text !== key.text) continue;
					if (
						found ||
						!a.initializer ||
						!isJsxExpression(a.initializer)
					)
						return false;
					const arg = a.initializer.expression;
					if (!arg) return false;
					const d = isIdentifier(arg) ? single(arg) : undefined;
					const init = isArrowFunction(arg)
						? arg
						: d &&
								isVariableDeclaration(d) &&
								d.parent.flags & NodeFlags.Const
							? d.initializer
							: undefined;
					if (!init) return false;
					const impl =
						isCallExpression(init) &&
						hookCalls.get(init) === 'useCallback'
							? init.arguments[0]
							: init;
					if (
						!impl ||
						!isArrowFunction(impl) ||
						impl.parameters.length !== 1 ||
						impl.typeParameters?.length
					)
						return false;
					const input = impl.parameters[0]!;
					if (
						(!input.type && impl !== arg) ||
						input.initializer ||
						input.dotDotDotToken ||
						checker.getTypeAtLocation(input.type ?? input) !==
							target
					)
						return false;
					found = true;
				}
				if (!found) return false;
				count++;
			}
		return count > 0;
	}
	function callbackInput(decl: Node | undefined): Type | undefined {
		if (
			decl?.kind !== SyntaxKind.FunctionType ||
			decl.parent.kind !== SyntaxKind.Parameter
		)
			return;
		const param = decl.parent;
		if (consumers.has(param)) return consumers.get(param);
		consumers.set(param, undefined);
		const fn = param.parent;
		if (
			!isFunctionDeclaration(fn) ||
			!fn.body ||
			!fn.name ||
			!local.has(fn.getSourceFile())
		)
			return;
		const index = fn.parameters.findIndex(p => p === param);
		if (
			index < 0 ||
			fn.parameters[index]?.initializer ||
			fn.name.text === 'loader' ||
			fn.name.text === 'action'
		)
			return;
		if (fn.modifiers?.length) {
			if (
				opaqueModule(fn.getSourceFile()) ||
				fn.modifiers.some(m => m.kind === SyntaxKind.DefaultKeyword)
			)
				return;
		}
		// Resolve all callers recursively, including an omitted optional
		// parameter. A reassignment, rest binding or access via arguments
		// can replace the implementation after it entered the wrapper.
		const input = fn.parameters[index]!;
		if (
			input.dotDotDotToken ||
			!isIdentifier(input.name) ||
			/\barguments\b/.test(fn.body.getText(fn.getSourceFile())) ||
			!onlyUses(input.name, id => {
				const use = id.parent;
				return (
					isCallExpression(use) ||
					(isConditionalExpression(use) && use.condition === id) ||
					use.kind === SyntaxKind.IfStatement ||
					use.kind === SyntaxKind.TypeQuery
				);
			})
		)
			return;
		const names = new Set([fn.name.text, ...(lazyNames.get(fn) ?? [])]);
		let state: Type | undefined;
		for (const name of names) {
			const ids = refs.get(name) ?? [];
			const symbols = checker.getSymbolAtLocation(ids);
			for (const [i, id] of ids.entries()) {
				const parent = id.parent;
				let sym = isShorthandPropertyAssignment(parent)
					? checker.getShorthandAssignmentValueSymbol(parent)
					: symbols[i];
				if (sym && sym.flags & SymbolFlags.Alias)
					sym = checker.getAliasedSymbol(sym);
				if (
					!sym?.declarations?.some(d => {
						const n = d.resolve();
						return n === fn || (!!n && lazyBindings.get(n) === fn);
					}) ||
					(isBindingElement(parent) &&
						lazyBindings.get(parent) === fn) ||
					id === fn.name ||
					parent.kind === SyntaxKind.TypeQuery
				)
					continue;
				if (isImportSpecifier(parent)) {
					names.add(parent.name.text);
					continue;
				}
				if (
					!isCallExpression(parent) ||
					parent.expression !== id ||
					parent.arguments.some(isSpreadElement)
				)
					return;
				const arg = parent.arguments[index];
				if (!arg && fn.parameters[index]?.questionToken) continue;
				if (
					!arg ||
					!(
						isIdentifier(arg) ||
						isPropertyAccessExpression(arg) ||
						isArrowFunction(arg)
					)
				)
					return;
				const binding = isIdentifier(arg) && single(arg);
				let type = binding ? setters.get(binding) : undefined;
				if (binding && isParameterDeclaration(binding)) {
					if (!binding.type) return;
					type = callbackInput(binding.type);
					if (!type) return;
				}
				if (isArrowFunction(arg)) {
					const input = arg.parameters[0];
					if (
						!input ||
						arg.parameters.length !== 1 ||
						input.dotDotDotToken ||
						input.initializer ||
						arg.typeParameters?.length
					)
						return;
					type = checker.getTypeAtLocation(input);
				}
				if (!type) {
					const signatures = checker.getSignaturesOfType(
						checker.getTypeAtLocation(arg),
						SignatureKind.Call
					);
					const impl =
						signatures.length === 1 &&
						signatures[0]?.declaration?.resolve();
					if (
						!impl ||
						!isFunctionLikeDeclaration(impl) ||
						!('body' in impl && impl.body) ||
						!local.has(impl.getSourceFile()) ||
						impl.typeParameters?.length ||
						impl.parameters.length !== 1
					)
						return;
					const input = impl.parameters[0];
					if (!input?.type || input.dotDotDotToken) return;
					type = checker.getTypeAtLocation(input.type);
				}
				if (!type || (state && state !== type)) return;
				state = type;
			}
		}
		consumers.set(param, state);
		return state;
	}
	// Anonymous records in parameter and return types
	// have the same stable declaration identities as named interfaces.
	// A nested optional object can be spelled with an explicit
	// undefined constituent under exactOptionalPropertyTypes.
	// An anonymous payload in a local callable return type has the
	// same identity as a named row. Other generic containers may own
	// their values externally, so leave those declarations alone.
	function callablePayload(node: Node) {
		const ref = node.parent;
		if (
			!isTypeReferenceNode(ref) ||
			!isFunctionDeclaration(ref.parent) ||
			ref.parent.type !== ref ||
			!ref.parent.body
		)
			return false;
		const alias = checker
			.getTypeAtLocation(ref)
			.getAliasSymbol()
			?.declarations?.[0]?.resolve();
		return (
			!!alias &&
			isTypeAliasDeclaration(alias) &&
			alias.type.kind === SyntaxKind.FunctionType &&
			local.has(alias.getSourceFile())
		);
	}
	function inlineMember(n: Node) {
		const owner = isUnionTypeNode(n.parent) ? n.parent.parent : n.parent;
		return (
			isPropertySignatureDeclaration(owner) &&
			isInterfaceDeclaration(owner.parent)
		);
	}
	const components = new Set<Identifier>();
	const metadataUses: Node[] = [];
	// Literal alternatives in a discriminated union occupy one namespace.
	// A read before narrowing must use the same spelling in every branch.
	const mixedRecords = new Map<Type, Type>();
	const variants = new Map<Type, string | null>();
	const variantFields = new Map<
		Node,
		{
			fields: Map<string, Field>;
			occupied: Set<string>;
			primitive?: boolean;
		}
	>();
	function tagged(shape: Node) {
		if (
			!isUnionTypeNode(shape) ||
			!isTypeAliasDeclaration(shape.parent) ||
			shape.parent.typeParameters?.length
		)
			return;
		const parts = shape.types;
		// A primitive has no object-literal producers. Follow the sole
		// record branch and preserve properties shared with boxed values.
		const objects = parts.filter(isTypeLiteralNode);
		// An untagged union can separate records by the presence of a
		// required key. Primitive alternatives cannot supply a literal,
		// but their boxed members still reserve names across all branches.
		if (
			objects.length >= 2 &&
			parts.length > objects.length &&
			parts.every(
				t =>
					isTypeLiteralNode(t) ||
					t.kind === SyntaxKind.StringKeyword ||
					t.kind === SyntaxKind.NumberKeyword ||
					t.kind === SyntaxKind.BooleanKeyword
			)
		) {
			const names = new Set<string>();
			for (const part of objects) {
				if (!part.members.length) return;
				for (const p of part.members) {
					if (
						!isPropertySignatureDeclaration(p) ||
						!isIdentifier(p.name) ||
						p.postfixToken ||
						names.has(p.name.text)
					)
						return;
					names.add(p.name.text);
				}
			}
			const type = checker.getTypeAtLocation(shape.parent.name);
			if (!type.isUnionType()) return;
			const occupied = new Set<string>();
			for (const t of type.getTypes())
				if (!isObjectType(t))
					for (const key of checker.getPropertiesOfType(t))
						occupied.add(key.name);
			const group = {
				fields: new Map<string, Field>(),
				occupied,
				primitive: true,
			};
			for (const part of objects) variantFields.set(part, group);
			variants.set(type, null);
			owners.add(type);
			return;
		}
		const row = objects[0];
		if (
			objects.length === 1 &&
			row &&
			parts.every(
				p =>
					p === row ||
					p.kind === SyntaxKind.StringKeyword ||
					p.kind === SyntaxKind.NumberKeyword ||
					p.kind === SyntaxKind.BooleanKeyword
			)
		) {
			const type = checker.getTypeAtLocation(shape.parent.name);
			if (!type.isUnionType()) return;
			const member = checker.getTypeAtLocation(row);
			const occupied = new Set<string>();
			for (const part of type.getTypes())
				if (part !== member)
					for (const key of checker.getPropertiesOfType(part))
						occupied.add(key.name);
			mixedRecords.set(type, member);
			variantFields.set(row, {
				fields: new Map(),
				occupied,
				primitive: true,
			});
			owners.add(type);
			return;
		}

		if (
			!parts.every(
				p =>
					isTypeLiteralNode(p) &&
					p.members.every(
						m =>
							isPropertySignatureDeclaration(m) &&
							isIdentifier(m.name)
					)
			)
		)
			return;
		const first = parts[0];
		if (!first || !isTypeLiteralNode(first)) return;
		for (const member of first.members) {
			if (
				!isPropertySignatureDeclaration(member) ||
				!isIdentifier(member.name) ||
				!member.type ||
				!isLiteralTypeNode(member.type)
			)
				continue;
			const key = member.name.text;
			const labels = new Set<string>();
			for (const part of parts) {
				if (!isTypeLiteralNode(part)) return;
				for (const m of part.members)
					if (
						isPropertySignatureDeclaration(m) &&
						isIdentifier(m.name) &&
						m.name.text === key &&
						!m.postfixToken &&
						m.type &&
						isLiteralTypeNode(m.type) &&
						isStringLiteral(m.type.literal)
					)
						labels.add(m.type.literal.text);
			}
			if (labels.size !== parts.length) continue;
			const type = checker.getTypeAtLocation(shape.parent.name);
			if (!type.isUnionType()) return;
			variants.set(type, key);
			owners.add(type);
			const group = {
				fields: new Map<string, Field>(),
				occupied: new Set<string>(),
			};
			for (const part of parts) variantFields.set(part, group);
			return;
		}
		// Exclusive alternatives can express absence with an optional
		// never rather than a shared string tag. Require the same keys
		// in all arms and exactly one owning arm per field.
		const counts = new Map<string, number>();
		for (const part of parts) {
			if (
				!isTypeLiteralNode(part) ||
				part.members.length !== first.members.length
			)
				return;
			for (const member of part.members) {
				if (
					!isPropertySignatureDeclaration(member) ||
					!isIdentifier(member.name) ||
					!member.type
				)
					return;
				if (
					!!member.postfixToken !==
					(member.type.kind === SyntaxKind.NeverKeyword)
				)
					return;
				const name = member.name.text;
				counts.set(
					name,
					(counts.get(name) ?? 0) + (member.postfixToken ? 0 : 1)
				);
			}
		}
		if (
			counts.size !== first.members.length ||
			[...counts.values()].some(n => n !== 1)
		)
			return;
		const type = checker.getTypeAtLocation(shape.parent.name);
		if (!type.isUnionType()) return;
		variants.set(type, null);
		owners.add(type);
		const group = {
			fields: new Map<string, Field>(),
			occupied: new Set<string>(),
		};
		for (const part of parts) variantFields.set(part, group);
	}
	function declare(shape: Node): void {
		if (
			isBindingElement(shape) &&
			shape.name &&
			isIdentifier(shape.name) &&
			isObjectBindingPattern(shape.parent) &&
			shape.parent.parent.kind === SyntaxKind.Parameter
		)
			candidateNames.add(shape.name.text);
		tagged(shape);
		if (
			isCallExpression(shape) &&
			shape.expression.kind === SyntaxKind.ImportKeyword
		) {
			const members = lazyMembers(shape, checker);
			if (
				members &&
				[...members.values()].every(fn => local.has(fn.getSourceFile()))
			) {
				namedLazy.set(shape, members);
				for (const [binding, fn] of members) {
					if (
						!isBindingElement(binding) ||
						!binding.name ||
						!isIdentifier(binding.name)
					)
						continue;
					lazyBindings.set(binding, fn);
					const names = lazyNames.get(fn) ?? new Set<string>();
					names.add(binding.name.text);
					candidateNames.add(binding.name.text);
					lazyNames.set(fn, names);
				}
			}
		}

		if (
			(isPropertyAccessExpression(shape) &&
				(shape.name.text === 'userData' ||
					shape.name.text === 'toJSON')) ||
			(isElementAccessExpression(shape) &&
				(!isStringLiteral(shape.argumentExpression) ||
					shape.argumentExpression.text === 'userData')) ||
			(isBindingElement(shape) &&
				isObjectBindingPattern(shape.parent) &&
				(shape.dotDotDotToken ||
					(shape.propertyName ?? shape.name)?.getText(
						shape.getSourceFile()
					) === 'userData')) ||
			(isCallExpression(shape) &&
				isPropertyAccessExpression(shape.expression) &&
				shape.expression.name.text === 'stringify')
		)
			metadataUses.push(shape);

		// Resolve generic calls before asking TS7 for contextual types inside
		// their callbacks. Querying an evolving array at its initializer
		// first can cache any[] for the entire call, even though every
		// return path has a concrete element type.
		if (
			isCallExpression(shape) &&
			shape.arguments.some(
				a => isArrowFunction(a) || isFunctionExpression(a)
			)
		)
			checker.getTypeAtLocation(shape);

		if (
			isFunctionDeclaration(shape) &&
			shape.name &&
			/^[A-Z]/.test(shape.name.text) &&
			!shape.modifiers?.length &&
			!shape.typeParameters?.length &&
			shape.body &&
			shape.parameters.length === 1
		) {
			const props = shape.parameters[0]!;
			if (
				props.type &&
				isTypeLiteralNode(props.type) &&
				props.type.members.every(
					m =>
						isPropertySignatureDeclaration(m) &&
						isIdentifier(m.name)
				) &&
				isObjectBindingPattern(props.name) &&
				!props.initializer &&
				!props.name.elements.some(e => e.dotDotDotToken) &&
				!/\barguments\b/.test(shape.body.getText(shape.getSourceFile()))
			) {
				components.add(shape.name);
				candidateNames.add(shape.name.text);
			}
		}
		if (isFunctionDeclaration(shape) || isArrowFunction(shape)) {
			if (isFunctionDeclaration(shape) && shape.name)
				candidateNames.add(shape.name.text);
			for (const p of shape.parameters)
				if (p.type && isIdentifier(p.name))
					candidateNames.add(p.name.text);
		}
		if (
			isVariableDeclaration(shape) &&
			isIdentifier(shape.name) &&
			shape.initializer &&
			(isCallExpression(shape.initializer) ||
				isIdentifier(shape.initializer))
		)
			candidateNames.add(shape.name.text);
		if (isImportSpecifier(shape)) candidateNames.add(shape.name.text);
		if (
			isArrayBindingPattern(shape) &&
			isVariableDeclaration(shape.parent) &&
			shape.parent.initializer &&
			isCallExpression(shape.parent.initializer)
		) {
			const setter = shape.elements[1];
			if (
				setter &&
				isBindingElement(setter) &&
				setter.name &&
				isIdentifier(setter.name)
			)
				candidateNames.add(setter.name.text);
		}
		const row = isTypeLiteralNode(shape) && localRow(shape);
		const extension =
			isTypeLiteralNode(shape) &&
			isIntersectionTypeNode(shape.parent) &&
			shape.parent.types.length === 2 &&
			shape.parent.types.some(
				t =>
					isTypeReferenceNode(t) &&
					isObjectType(checker.getTypeAtLocation(t))
			) &&
			shape.members.every(
				p =>
					isPropertySignatureDeclaration(p) &&
					p.postfixToken &&
					isIdentifier(p.name)
			);
		const tuplePart =
			isTypeLiteralNode(shape) &&
			isIntersectionTypeNode(shape.parent) &&
			isTypeAliasDeclaration(shape.parent.parent) &&
			shape.parent.types.some(t =>
				checker.isTupleType(checker.getTypeAtLocation(t))
			);
		if (
			row ||
			(variantFields.has(shape) && isTypeLiteralNode(shape)) ||
			extension ||
			tuplePart ||
			isInterfaceDeclaration(shape) ||
			(isTypeLiteralNode(shape) &&
				(isTypeAliasDeclaration(shape.parent) ||
					inlineMember(shape) ||
					callablePayload(shape) ||
					shape.parent.kind === SyntaxKind.Parameter ||
					isFunctionDeclaration(shape.parent) ||
					isArrowFunction(shape.parent)))
		) {
			const variant = variantFields.get(shape);
			const occupied = variant?.occupied ?? new Set<string>();
			for (const m of shape.members) {
				if (
					!(
						isPropertySignatureDeclaration(m) ||
						isMethodSignatureDeclaration(m)
					) ||
					!isIdentifier(m.name)
				)
					continue;
				const key = m.name.text;
				if (key in Object.prototype) continue;
				const f: Field = variant?.fields.get(key) ?? {
					key,
					sites: new Set([m.name]),
					occupied,
					writes: 0,
					blocked: false,
				};
				if (variant?.primitive && occupied.has(key)) f.blocked = true;
				variant?.fields.set(key, f);
				f.sites.add(m.name);
				declarations.set(m, f);
				keys.add(key);
				fields.add(f);
			}
			const owner = checker.getTypeAtLocation(
				isInterfaceDeclaration(shape)
					? shape.name
					: isTypeAliasDeclaration(shape.parent)
						? shape.parent.name
						: shape
			);
			owners.add(owner);
			if (tuplePart || extension) {
				if (extension)
					owners.add(checker.getTypeAtLocation(shape.parent));
				const tuple = checker.getTypeAtLocation(shape.parent);
				for (const p of checker.getPropertiesOfType(tuple))
					occupied.add(p.name);
			}
			for (const p of checker.getPropertiesOfType(owner))
				occupied.add(p.name);
		}
		shape.forEachChild(declare);
	}
	for (const source of sources) source.forEachChild(declare);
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
	// Reserve both the original names and all slot names within that object.
	const neighbours = new Map<Field, Set<Set<string>>>();
	function connect(t: Type, probe?: string) {
		// A presence test observes the absence of a property on the other
		// variants too. The common surface of the union omits those keys.
		const props = t.isUnionType()
			? t
					.getTypes()
					.flatMap(part => [...checker.getPropertiesOfType(part)])
			: checker.getPropertiesOfType(t);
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
		}
		for (const set of siblings) {
			for (const p of props) set.add(p.name);
			if (probe !== undefined) set.add(probe);
		}
	}
	for (const t of owners) {
		connect(t);
		if (checker.getIndexInfosOfType(t).length) protect(t);
	}
	// A table may have no named element type. Seed one layout for the
	// literal rows, indexed by their actual property declarations. The
	// outer dictionary retains its keys, including dynamic selectors.

	const inferred = new Set<Field>();
	const privateProjections = new Set<Field>();
	const lookups: Expression[] = [];
	const copies: ObjectLiteralExpression[] = [];
	function tableRows(node: Node) {
		if (
			!isVariableDeclaration(node) ||
			!node.initializer ||
			node.type ||
			!isVariableDeclarationList(node.parent) ||
			!(node.parent.flags & NodeFlags.Const)
		)
			return;
		let init = node.initializer;
		if (
			isAsExpression(init) &&
			isTypeReferenceNode(init.type) &&
			isIdentifier(init.type.typeName) &&
			init.type.typeName.text === 'const'
		)
			init = init.expression;
		const rows = isArrayLiteralExpression(init)
			? [...init.elements]
			: isObjectLiteralExpression(init)
				? init.properties.map(p =>
						isPropertyAssignment(p) ? p.initializer : undefined
					)
				: [];
		if (
			rows.length &&
			rows.every(
				(v): v is ObjectLiteralExpression =>
					!!v &&
					isObjectLiteralExpression(v) &&
					v.properties.every(
						p =>
							isPropertyAssignment(p) &&
							(isIdentifier(p.name) || isStringLiteral(p.name)) &&
							!isArrowFunction(p.initializer) &&
							!isFunctionExpression(p.initializer) &&
							!isClassExpression(p.initializer)
					)
			)
		)
			return rows;
	}
	function seed(rows: Iterable<ObjectLiteralExpression>) {
		const shape = new Map<string, Field>();
		const occupied = new Set<string>();
		for (const row of rows) {
			for (const p of row.properties) {
				if (
					(!isPropertyAssignment(p) &&
						!isMethodDeclaration(p) &&
						!isShorthandPropertyAssignment(p)) ||
					!(isIdentifier(p.name) || isStringLiteral(p.name))
				)
					continue;
				const key = p.name.text;
				occupied.add(key);
				if (key in Object.prototype || !/^[$A-Z_a-z][$\w]*$/.test(key))
					continue;
				let f = shape.get(key);
				if (!f) {
					f = {
						key,
						sites: new Set(),
						occupied,
						writes: 0,
						blocked: false,
					};
					shape.set(key, f);
					inferred.add(f);
					fields.add(f);
					keys.add(key);
				}
				f.sites.add(p.name);
				f.writes++;
				declarations.set(p, f);
			}
		}
	}
	// A local context stores its provider value by identity. The provider
	// spelling is public. Follow the payload only if every other reference
	// reads it through React's own hook with the same declared record type.
	function localProvider(tag: Node, value: Expression) {
		if (
			!isPropertyAccessExpression(tag) ||
			tag.name.text !== 'Provider' ||
			!isIdentifier(tag.expression)
		)
			return false;
		const ctx = single(tag.expression);
		if (
			!ctx ||
			!isVariableDeclaration(ctx) ||
			!isIdentifier(ctx.name) ||
			!ctx.initializer ||
			!isCallExpression(ctx.initializer) ||
			reactHook(ctx.initializer.expression) !== 'createContext' ||
			!(ctx.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(ctx.parent.parent) ||
			ctx.parent.parent.modifiers?.length ||
			ctx.initializer.arguments[0]?.kind !== SyntaxKind.NullKeyword
		)
			return false;
		const t = checker.getTypeAtLocation(value);
		const reads: Expression[] = [];
		const closed =
			owners.has(t) &&
			onlyUses(ctx.name, id => {
				const p = id.parent;
				if (
					isPropertyAccessExpression(p) &&
					p.expression === id &&
					p.name.text === 'Provider'
				)
					return (
						isJsxOpeningElement(p.parent) ||
						isJsxSelfClosingElement(p.parent) ||
						isJsxClosingElement(p.parent)
					);
				reads.push(id);
				return (
					isCallExpression(p) &&
					p.arguments[0] === id &&
					reactHook(p.expression) === 'useContext' &&
					checker.getNonNullableType(checker.getTypeAtLocation(p)) ===
						t
				);
			});
		// React reads the stored value by identity. The Context<T> type
		// argument alone does not mean that React inspects the fields of T.
		if (closed) for (const ref of reads) identityInputs.add(ref);
		return closed;
	}
	function memoComponent(call: CallExpression) {
		if (reactHook(call.expression) !== 'memo') return false;
		const [view, compare] = call.arguments;
		if (
			!view ||
			call.arguments.length > 2 ||
			(compare &&
				(!isArrowFunction(compare) ||
					compare.parameters.some(p => p.type)))
		)
			return false;
		const target = isIdentifier(view) ? single(view) : view;
		return (
			!!target &&
			local.has(target.getSourceFile()) &&
			((isFunctionDeclaration(target) && !!target.body) ||
				isArrowFunction(target))
		);
	}
	const externalProps = new Set<Expression>();
	// Only a concrete component in the program can adopt a structural
	// layout. Foreign components can inspect props by their public names.
	function componentProp(node: Node) {
		if (
			!isJsxExpression(node) ||
			!node.expression ||
			!isJsxAttribute(node.parent)
		)
			return;
		const opening = node.parent.parent.parent;
		if (!(isJsxSelfClosingElement(opening) || isJsxOpeningElement(opening)))
			return;
		const tag = opening.tagName;
		if (
			isIdentifier(node.parent.name) &&
			node.parent.name.text === 'value' &&
			localProvider(tag, node.expression)
		)
			return;
		let symbol = checker.getSymbolAtLocation(tag);
		if (symbol && symbol.flags & SymbolFlags.Alias)
			symbol = checker.getAliasedSymbol(symbol);
		const sites = symbol?.declarations;
		const decl = sites?.length === 1 && sites[0]?.resolve();
		if (
			decl &&
			local.has(decl.getSourceFile()) &&
			((isFunctionDeclaration(decl) && decl.body) ||
				(isVariableDeclaration(decl) &&
					decl.initializer &&
					(isArrowFunction(decl.initializer) ||
						(isCallExpression(decl.initializer) &&
							memoComponent(decl.initializer)))))
		)
			lookups.push(node.expression);
		else externalProps.add(node.expression);
	}
	const propSpreads: Identifier[] = [];
	const literalTags = new Set<Identifier>();
	const tables: ObjectLiteralExpression[] = [];
	function discover(node: Node): void {
		if (isJsxSpreadAttribute(node) && isIdentifier(node.expression))
			propSpreads.push(node.expression);
		if (
			isJsxSpreadAttribute(node) &&
			isObjectLiteralExpression(node.expression)
		) {
			const opening = node.parent.parent;
			if (
				(isJsxOpeningElement(opening) ||
					isJsxSelfClosingElement(opening)) &&
				isIdentifier(opening.tagName)
			)
				literalTags.add(opening.tagName);
		}
		stateHook(node);
		if (isJsxExpression(node)) componentProp(node);
		// Contextual typing at the use can be more precise than the
		// initializer, e.g. a const placed in a typed array in another file.
		if (
			(isArrayLiteralExpression(node) &&
				node.elements.some(isSpreadElement)) ||
			isElementAccessExpression(node) ||
			((isIdentifier(node) ||
				isConditionalExpression(node) ||
				isNewExpression(node) ||
				isCallExpression(node) ||
				isPropertyAccessExpression(node)) &&
				(isArrayLiteralExpression(node.parent) ||
					isReturnStatement(node.parent) ||
					(isVariableDeclaration(node.parent) &&
						node.parent.initializer === node &&
						node.parent.type) ||
					(isPropertyAssignment(node.parent) &&
						node.parent.initializer === node) ||
					(isCallExpression(node.parent) &&
						node.parent.expression !== node)))
		)
			lookups.push(node);
		if (
			isObjectLiteralExpression(node) &&
			node.properties.some(isSpreadAssignment)
		)
			copies.push(node);
		if (
			isObjectLiteralExpression(node) &&
			isReturnStatement(node.parent) &&
			node.properties.some(isMethodDeclaration)
		)
			tables.push(node);
		const rows = tableRows(node);
		if (rows) seed(rows);
		node.forEachChild(discover);
	}
	for (const source of sources) source.forEachChild(discover);
	// A literal spread has exactly the columns written at that JSX site.
	// Check every named import of the component before tying the literal
	// keys to the props type. Reject a component passed around as a value.
	const literalProps = new Set<Node>();
	const checkedTags = new Set<TsSymbol>();
	function literalComponent(tag: Identifier) {
		let sym = checker.getSymbolAtLocation(tag);
		if (sym && sym.flags & SymbolFlags.Alias)
			sym = checker.getAliasedSymbol(sym);
		if (!sym || checkedTags.has(sym)) return;
		checkedTags.add(sym);
		const fn =
			sym.declarations?.length === 1 && sym.declarations[0]?.resolve();
		if (
			!fn ||
			!isFunctionDeclaration(fn) ||
			!fn.name ||
			!fn.body ||
			!local.has(fn.getSourceFile()) ||
			fn.parameters.length !== 1 ||
			fn.typeParameters?.length ||
			fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
			(fn.modifiers?.length && opaqueModule(fn.getSourceFile())) ||
			/\barguments\b/.test(fn.body.getText(fn.getSourceFile()))
		)
			return;
		const input = fn.parameters[0]!;
		if (!input.type || input.initializer || !isIdentifier(input.name))
			return;
		const row = checker.getTypeAtLocation(input.type);
		if (!owners.has(row) || checker.getIndexInfosOfType(row).length) return;
		const seen = new Set<Node>();
		const names = new Set([fn.name.text]);
		for (const name of names)
			for (const id of refs.get(name) ?? []) {
				if (id === fn.name) continue;
				const p = id.parent;
				let ref = isShorthandPropertyAssignment(p)
					? checker.getShorthandAssignmentValueSymbol(p)
					: p.kind === SyntaxKind.ExportSpecifier
						? checker.getExportSpecifierLocalTargetSymbol(p)
						: checker.getSymbolAtLocation(id);
				if (ref && ref.flags & SymbolFlags.Alias)
					ref = checker.getAliasedSymbol(ref);
				if (ref !== sym) continue;
				if (isImportSpecifier(p)) {
					names.add(p.name.text);
					continue;
				}
				if (isJsxClosingElement(p)) continue;
				if (
					!(isJsxOpeningElement(p) || isJsxSelfClosingElement(p)) ||
					p.tagName !== id
				)
					return;
				for (const a of p.attributes.properties) {
					if (
						!isJsxSpreadAttribute(a) ||
						!isObjectLiteralExpression(a.expression)
					)
						return;
					for (const column of a.expression.properties) {
						if (
							!(
								isPropertyAssignment(column) ||
								isShorthandPropertyAssignment(column)
							) ||
							!isIdentifier(column.name) ||
							/^(children|key|ref|__self|__source|__proto__)$/.test(
								column.name.text
							) ||
							!property(row, column.name.text) ||
							declarations.get(column) !==
								property(row, column.name.text)
						)
							return;
					}
					seen.add(a);
				}
			}
		// JSX children can supply a prop without an explicit attribute.
		if (seen.size) {
			const children = property(row, 'children');
			if (children) children.blocked = true;
		}
		for (const a of seen) literalProps.add(a);
	}
	// Outlet forwards its context object verbatim. Accept one checked
	// literal and a single local spread consumer with the same declaration
	// for each property. Any alternative router entry point cancels the proof.
	const outletSpreads = new Set<Node>();
	const outletConsumers = new Set<Node>();
	function connectOutlet() {
		const api = /^(react-router|react-router-dom|@remix-run\/react)$/;
		if (
			boundaries.some(
				path => isStringLiteral(path) && api.test(path.text)
			)
		)
			return;
		let value: Expression | undefined, consumer: Identifier | undefined;
		function provider(id: Identifier) {
			const tag = id.parent;
			if (!isJsxSelfClosingElement(tag) || tag.tagName !== id)
				return false;
			const attrs = tag.attributes.properties;
			if (!attrs.length) return true;
			const a = attrs[0];
			if (
				value ||
				attrs.length !== 1 ||
				!a ||
				!isJsxAttribute(a) ||
				!isIdentifier(a.name) ||
				a.name.text !== 'context' ||
				!a.initializer ||
				!isJsxExpression(a.initializer) ||
				!a.initializer.expression
			)
				return false;
			value = a.initializer.expression;
			return true;
		}
		function reader(id: Identifier) {
			const call = id.parent;
			if (
				!isCallExpression(call) ||
				call.expression !== id ||
				call.arguments.length ||
				call.typeArguments?.length !== 1
			)
				return false;
			const d = call.parent;
			if (
				!isVariableDeclaration(d) ||
				!isIdentifier(d.name) ||
				d.initializer !== call ||
				d.type ||
				!(d.parent.flags & NodeFlags.Const) ||
				d.parent.parent.parent.kind !== SyntaxKind.Block
			)
				return false;
			return onlyUses(d.name, ref => {
				if (consumer || !isJsxSpreadAttribute(ref.parent)) return false;
				consumer = ref;
				return true;
			});
		}
		for (const source of sources)
			for (const stmt of source.statements) {
				if (
					!isImportDeclaration(stmt) ||
					!isStringLiteral(stmt.moduleSpecifier) ||
					!api.test(stmt.moduleSpecifier.text)
				)
					continue;
				const imports = stmt.importClause?.namedBindings;
				if (!imports || !isNamedImports(imports)) continue;
				for (const item of imports.elements) {
					if (item.isTypeOnly) continue;
					const name = (item.propertyName ?? item.name).text;
					if (name === 'useOutlet') return;
					if (name === 'Outlet' && !onlyUses(item.name, provider))
						return;
					if (
						name === 'useOutletContext' &&
						!onlyUses(item.name, reader)
					)
						return;
				}
			}
		if (
			!value ||
			!consumer ||
			!isSatisfiesExpression(value) ||
			!isObjectLiteralExpression(value.expression)
		)
			return;
		const row = checker.getTypeAtLocation(consumer);
		if (
			row !== checker.getTypeAtLocation(value.type) ||
			!localSpread(consumer, row)
		)
			return;
		const spread = consumer.parent;
		if (
			!isJsxSpreadAttribute(spread) ||
			!isJsxSelfClosingElement(spread.parent.parent)
		)
			return;
		const tag = spread.parent.parent;
		if (!isIdentifier(tag.tagName)) return;
		const fn = single(tag.tagName);
		if (
			!fn ||
			!isFunctionDeclaration(fn) ||
			!fn.name ||
			!components.has(fn.name) ||
			!fn.parameters[0]?.type
		)
			return;
		const props = checker.getTypeAtLocation(fn.parameters[0].type);
		const literal = value.expression;
		if (
			literal.properties.length !==
			checker.getPropertiesOfType(row).length
		)
			return;
		for (const prop of literal.properties) {
			if (
				!isPropertyAssignment(prop) ||
				!isIdentifier(prop.name) ||
				/^(children|key|ref|__self|__source|__proto__)$/.test(
					prop.name.text
				)
			)
				return;
			const field = property(row, prop.name.text);
			if (!field || field !== property(props, prop.name.text)) return;
		}
		externalProps.delete(value);
		outletSpreads.add(spread);
		outletConsumers.add(fn);
	}
	connectOutlet();
	// A private component with an inline destructured parameter has
	// a closed set of prop producers when every reference is a JSX tag.
	// Reject spreads, exports, aliases and components passed as values.
	const localAttributes = new Set<Node>();
	function registerComponent(name: Identifier) {
		const fn = name.parent;
		if (!isFunctionDeclaration(fn) || single(name) !== fn) return;
		const props = checker.getTypeAtLocation(fn.parameters[0]!.type!);
		const attributes: Identifier[] = [];
		const ids = (refs.get(name.text) ?? []).filter(
			id => id !== name && id.getSourceFile() === name.getSourceFile()
		);
		if (
			!ids.some(
				id =>
					isJsxOpeningElement(id.parent) ||
					isJsxSelfClosingElement(id.parent)
			)
		)
			return;
		// A direct call can independently seed the same parameter.
		// In that case opaque JSX sites must still veto its renaming.
		const reject = () => protect(props);
		for (const id of ids) {
			const tag = id.parent;
			if (
				isJsxClosingElement(tag) ||
				(tag.kind === SyntaxKind.TypeQuery && outletConsumers.has(fn))
			)
				continue;
			if (
				!(isJsxOpeningElement(tag) || isJsxSelfClosingElement(tag)) ||
				tag.tagName !== id ||
				single(id) !== fn
			)
				return reject();
			for (const a of tag.attributes.properties) {
				if (outletSpreads.has(a)) continue;
				if (!isJsxAttribute(a) || !isIdentifier(a.name))
					return reject();
				attributes.push(a.name);
			}
		}
		const occupied = new Set(attributes.map(a => a.text));
		for (const id of attributes) {
			if (/^(children|key|ref|__self|__source)$/.test(id.text)) continue;
			const f = property(props, id.text);
			if (!f) continue;
			for (const key of occupied) f.occupied.add(key);
			f.sites.add(id);
			f.writes++;
			localAttributes.add(id);
		}
	}
	for (const name of components) registerComponent(name);
	// React retains the initial object unchanged. Require the ref itself to
	// stay local and every use to select the same typed current slot. An
	// escape of the value through current is checked by references below.
	function localRef(call: CallExpression) {
		const decl = call.parent;
		const first = call.arguments[0];
		if (
			!first ||
			call.arguments.length !== 1 ||
			isSpreadElement(first) ||
			!isVariableDeclaration(decl) ||
			!isIdentifier(decl.name) ||
			decl.type ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(decl.parent.parent) ||
			decl.parent.parent.modifiers?.length
		)
			return false;
		const initial = checker.getTypeAtLocation(first);
		// A fresh snapshot widens the outer object. Compare each selected
		// value separately rather than treating all its siblings as public.
		// Whole reads and getters can expose the collection of keys.
		if (
			!owners.has(initial) &&
			isObjectLiteralExpression(first) &&
			!call.typeArguments?.length
		) {
			function simple(n: Node) {
				return (
					isObjectLiteralExpression(n) &&
					n.properties.every(
						p =>
							(isPropertyAssignment(p) ||
								isShorthandPropertyAssignment(p)) &&
							isIdentifier(p.name) &&
							p.name.text !== '__proto__'
					)
				);
			}
			if (!simple(first)) return false;
			return onlyUses(decl.name, id => {
				const access = id.parent,
					use = access.parent;
				if (
					!isPropertyAccessExpression(access) ||
					access.expression !== id ||
					access.name.text !== 'current'
				)
					return false;
				if (
					isBinaryExpression(use) &&
					use.left === access &&
					use.operatorToken.kind === SyntaxKind.EqualsToken &&
					use.parent.kind === SyntaxKind.ExpressionStatement &&
					simple(use.right)
				) {
					const row = checker.getTypeAtLocation(use.right);
					return checker.getPropertiesOfType(initial).every(prop => {
						const next = checker.getPropertyOfType(row, prop.name);
						return (
							!!next &&
							checker.getTypeOfSymbol(next) ===
								checker.getTypeOfSymbol(prop)
						);
					});
				}
				if (
					!isPropertyAccessExpression(use) ||
					use.expression !== access ||
					// A method can inspect sibling values through its receiver.
					(isCallExpression(use.parent) &&
						use.parent.expression === use) ||
					use.parent.kind === SyntaxKind.TaggedTemplateExpression ||
					isParenthesizedExpression(use.parent) ||
					(isBinaryExpression(use.parent) &&
						use.parent.left === use &&
						// A strict comparison cannot write the slot or invoke a
						// conversion hook on any other member of the snapshot.
						use.parent.operatorToken.kind !==
							SyntaxKind.EqualsEqualsEqualsToken &&
						use.parent.operatorToken.kind !==
							SyntaxKind.ExclamationEqualsEqualsToken)
				)
					return false;
				const prop = checker.getPropertyOfType(initial, use.name.text);
				return (
					!!prop &&
					checker.getTypeOfSymbol(prop) ===
						checker.getTypeAtLocation(use)
				);
			});
		}
		if (!owners.has(initial)) return false;
		let used = false;
		for (const id of refs.get(decl.name.text) ?? []) {
			if (id === decl.name || id.getSourceFile() !== decl.getSourceFile())
				continue;
			const read = id.parent;
			if (isShorthandPropertyAssignment(read)) return false;
			if (single(id) !== decl) continue;
			if (
				!isPropertyAccessExpression(read) ||
				read.expression !== id ||
				read.name.text !== 'current' ||
				checker.getTypeAtLocation(read) !== initial
			)
				return false;
			used = true;
		}
		return used;
	}
	// An inferred lazy initializer can forward a factory result through
	// another local function. Use the property declarations, which still
	// identify the original literal after TypeScript widens its values.
	function stateFactory(initial: Expression | undefined, state: Type) {
		if (
			!initial ||
			!isArrowFunction(initial) ||
			initial.parameters.length ||
			!isCallExpression(initial.body) ||
			checker.getTypeAtLocation(initial.body) !== state
		)
			return;
		const decl = checker
			.getResolvedSignature(initial.body)
			.declaration?.resolve();
		if (
			!decl ||
			!local.has(decl.getSourceFile()) ||
			!isFunctionDeclaration(decl) ||
			!decl.body
		)
			return;
		const sites = checker
			.getPropertiesOfType(state)
			.map(prop => prop.declarations?.[0]?.resolve()?.parent);
		const row = sites[0];
		if (
			!row ||
			!isObjectLiteralExpression(row) ||
			!local.has(row.getSourceFile()) ||
			!isReturnStatement(row.parent) ||
			checker.getContextualType(row) ||
			!sites.every(p => p === row) ||
			row.properties.length !== sites.length ||
			!row.properties.every(
				p =>
					(isPropertyAssignment(p) ||
						isShorthandPropertyAssignment(p)) &&
					isIdentifier(p.name) &&
					!declarations.has(p)
			)
		)
			return;
		return row;
	}
	for (const [call, hook] of hookCalls) {
		if (hook === 'useRef' && localRef(call)) {
			identityInputs.add(call.arguments[0]!);
			continue;
		}
		if (hook !== 'useState') {
			const slot = hook === 'useImperativeHandle' ? 2 : 1;
			const deps = call.arguments[slot];
			if (
				/^use(Memo|Callback|Effect|LayoutEffect|InsertionEffect|ImperativeHandle)$/.test(
					hook
				) &&
				deps &&
				isArrayLiteralExpression(deps) &&
				call.arguments.length === slot + 1 &&
				!call.arguments.some(isSpreadElement)
			)
				identityInputs.add(deps);
			continue;
		}
		const decl = call.parent;
		if (
			!isVariableDeclaration(decl) ||
			!isArrayBindingPattern(decl.name) ||
			!(decl.parent.flags & NodeFlags.Const)
		)
			continue;
		const [value, set] = decl.name.elements;
		if (
			value &&
			isBindingElement(value) &&
			value.name &&
			set &&
			isBindingElement(set) &&
			!set.initializer &&
			!set.dotDotDotToken
		) {
			const initialType = checker.getTypeAtLocation(value.name);
			setters.set(set, initialType);
			const state = checker.getNonNullableType(initialType);
			const inferredState = !owners.has(state)
				? stateFactory(call.arguments[0], state)
				: undefined;
			// React stores a non-callable object as supplied. Resolve all
			// setter uses before assigning the same layout to replacements.
			const first = call.arguments[0];
			if (
				!set.name ||
				!isIdentifier(set.name) ||
				!isVariableStatement(decl.parent.parent) ||
				decl.parent.parent.modifiers?.length ||
				!isIdentifier(value.name) ||
				value.initializer ||
				(!inferredState && !owners.has(state)) ||
				!recordInput(state) ||
				call.arguments.length > 1
			)
				continue;
			// A null placeholder supplies no keys. A concrete local factory
			// returning exactly the state type already uses its layout.
			const rows: Node[] = [];
			// React invokes a functional updater with the current state.
			// Follow conditional returns and local higher-order helpers only
			// when every caller supplies a checked replacement.
			const updaterCalls = new Set<CallExpression>();
			function replacement(node: Node, indirect: boolean): boolean {
				if (isParenthesizedExpression(node))
					return replacement(node.expression, indirect);
				if (isConditionalExpression(node))
					return (
						replacement(node.whenTrue, indirect) &&
						replacement(node.whenFalse, indirect)
					);
				if (node.kind === SyntaxKind.NullKeyword) return true;
				if (isIdentifier(node)) {
					const t = checker.getTypeAtLocation(node);
					return (
						t === state ||
						t === initialType ||
						!!(t.flags & (TypeFlags.Null | TypeFlags.Undefined))
					);
				}
				if (isObjectLiteralExpression(node)) {
					if (
						!node.properties.every(p =>
							isSpreadAssignment(p)
								? checker.getTypeAtLocation(p.expression) ===
									state
								: (isPropertyAssignment(p) ||
										isShorthandPropertyAssignment(p)) &&
									isIdentifier(p.name) &&
									!!checker.getPropertyOfType(
										state,
										p.name.text
									)
						)
					)
						return false;
					rows.push(node);
					return true;
				}
				if (
					indirect ||
					!isCallExpression(node) ||
					!isIdentifier(node.expression) ||
					node.arguments.length !== 1 ||
					!node.arguments[0] ||
					checker.getTypeAtLocation(node.arguments[0]) !== state ||
					checker.getTypeAtLocation(node) !== state
				)
					return false;
				const param = single(node.expression);
				if (
					!param ||
					param.kind !== SyntaxKind.Parameter ||
					!isFunctionDeclaration(param.parent)
				)
					return false;
				const helper = param.parent;
				if (
					!helper.name ||
					helper.modifiers?.length ||
					helper.parameters.length !== 1 ||
					helper.parameters[0]?.initializer ||
					helper.parameters[0]?.dotDotDotToken
				)
					return false;
				const valid = onlyUses(helper.name, ref => {
					const call = ref.parent;
					if (
						!isCallExpression(call) ||
						call.expression !== ref ||
						call.arguments.length !== 1
					)
						return false;
					const fn = call.arguments[0];
					return (
						!!fn &&
						isArrowFunction(fn) &&
						fn.parameters.length === 1 &&
						!!fn.parameters[0] &&
						checker.getTypeAtLocation(fn.parameters[0].name) ===
							state &&
						replacement(fn.body, true)
					);
				});
				if (valid) updaterCalls.add(node);
				return valid;
			}
			const accepts = (input: Node): boolean => {
				if (isIdentifier(input)) {
					const t = checker.getTypeAtLocation(input);
					if (t.flags & TypeFlags.Undefined) return true;
					if (
						t === initialType &&
						single(input)?.kind === SyntaxKind.Parameter
					) {
						rows.push(input);
						return true;
					}
				}
				if (input.kind === SyntaxKind.NullKeyword) return true;
				// A const alias may be an imported seed or a local copy with
				// overrides. Only adopt a copy based on the identical state layout.
				if (isIdentifier(input)) {
					let sym = checker.getSymbolAtLocation(input);
					if (sym && sym.flags & SymbolFlags.Alias)
						sym = checker.getAliasedSymbol(sym);
					const ds = sym?.declarations;
					const binding = ds?.length === 1 && ds[0]?.resolve();
					if (
						!binding ||
						!local.has(binding.getSourceFile()) ||
						!isVariableDeclaration(binding) ||
						!binding.initializer ||
						!(binding.parent.flags & NodeFlags.Const)
					)
						return false;
					const init = binding.initializer;
					if (isObjectLiteralExpression(init) && !binding.type) {
						const [base, ...rest] = init.properties;
						if (
							!base ||
							!isSpreadAssignment(base) ||
							checker.getTypeAtLocation(base.expression) !==
								state ||
							!rest.every(
								p =>
									(isPropertyAssignment(p) ||
										isShorthandPropertyAssignment(p)) &&
									isIdentifier(p.name) &&
									property(state, p.name.text)
							)
						)
							return false;
						rows.push(init);
					} else if (
						checker.getTypeAtLocation(input) !== state ||
						!(
							isObjectLiteralExpression(init) ||
							(isCallExpression(init) && accepts(init))
						)
					)
						return false;
				} else if (isObjectLiteralExpression(input)) {
					if (
						!input.properties.every(
							p =>
								isPropertyAssignment(p) ||
								isShorthandPropertyAssignment(p)
						)
					)
						return false;
				} else if (isCallExpression(input)) {
					const fn = checker
						.getResolvedSignature(input)
						.declaration?.resolve();
					if (
						!fn ||
						!local.has(fn.getSourceFile()) ||
						!('body' in fn && fn.body) ||
						checker.getTypeAtLocation(input) !== state
					)
						return false;
				} else return false;
				rows.push(input);
				return true;
			};
			if (first && inferredState) rows.push(first);
			else if (first && !accepts(first)) continue;
			const ids = refs.get(set.name.text) ?? [];
			const symbols = checker.getSymbolAtLocation(ids);
			const closed = ids.every((ref, i) => {
				const parent = ref.parent;
				if (parent === set) return true;
				const sym = isShorthandPropertyAssignment(parent)
					? checker.getShorthandAssignmentValueSymbol(parent)
					: parent.kind === SyntaxKind.ExportSpecifier
						? checker.getExportSpecifierLocalTargetSymbol(parent)
						: symbols[i];
				if (!sym?.declarations?.some(d => d.resolve() === set))
					return true;
				// Resolve a setter passed to a local helper only if every use
				// invokes that parameter. A stored or returned setter could
				// receive values from an unrelated layout.
				if (
					isCallExpression(parent) &&
					parent.expression !== ref &&
					isIdentifier(parent.expression) &&
					!parent.arguments.some(isSpreadElement)
				) {
					const owner = checker
						.getResolvedSignature(parent)
						.declaration?.resolve();
					if (
						!owner ||
						!isFunctionDeclaration(owner) ||
						!owner.body ||
						owner.typeParameters?.length
					)
						return false;
					const param =
						owner.parameters[parent.arguments.indexOf(ref)];
					if (
						!param ||
						!isIdentifier(param.name) ||
						param.dotDotDotToken ||
						param.initializer ||
						param.type?.kind !== SyntaxKind.FunctionType ||
						callbackInput(param.type) !== initialType
					)
						return false;
					const calls = refs.get(param.name.text) ?? [];
					const handles = checker.getSymbolAtLocation(calls);
					return calls.every((id, j) => {
						if (id === param.name) return true;
						const p = id.parent;
						const symbol = isShorthandPropertyAssignment(p)
							? checker.getShorthandAssignmentValueSymbol(p)
							: handles[j];
						if (
							!symbol?.declarations?.some(
								d => d.resolve() === param
							)
						)
							return true;
						return (
							isCallExpression(p) &&
							p.expression === id &&
							p.arguments.length === 1 &&
							checker
								.getResolvedSignature(p)
								.declaration?.resolve() === param.type &&
							callbackValue(p.arguments[0]!, state, false)
						);
					});
				}
				if (
					!isCallExpression(parent) ||
					parent.expression !== ref ||
					parent.arguments.length !== 1
				)
					return false;
				const arg = parent.arguments[0]!;
				if (isArrowFunction(arg)) {
					if (
						arg.parameters.length !== 1 ||
						!arg.parameters[0] ||
						checker.getTypeAtLocation(arg.parameters[0].name) !==
							initialType ||
						!replacement(arg.body, false)
					)
						return false;
					rows.push(arg);
					return true;
				}
				return accepts(arg);
			});
			if (closed) {
				if (inferredState) {
					if (rows.length !== 1 || updaterCalls.size) continue;
					seed([inferredState]);
					owners.add(state);
				}
				for (const row of rows) stateRows.set(row, state);
				stateBindings.add(value);
				for (const c of updaterCalls) stateCalls.add(c);
			}
		}
	}
	// Follow a spread of a locally implemented function result through
	// destructured function references and forwarded returns. The inferred
	// return type may have collapsed identical literal types, so visit all
	// return statements, including the branches supplying the original rows.
	const inferredReturns = new Map<Node, Set<ObjectLiteralExpression>>();
	// A ReturnType query preserves the original method declarations even
	// through optional getters. Seed a single implementation, and let the
	// ordinary alias checks reject alternate producers and name inspection.
	function methods(row: ObjectLiteralExpression) {
		const ret = row.parent,
			fn = ret.parent.parent;
		if (
			!isReturnStatement(ret) ||
			!isFunctionDeclaration(fn) ||
			!fn.name ||
			fn.type ||
			fn.body !== ret.parent ||
			fn.asteriskToken ||
			fn.typeParameters?.length ||
			fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
			!row.properties.length ||
			!row.properties.every(
				p => isMethodDeclaration(p) && isIdentifier(p.name) && !!p.body
			)
		)
			return;
		const src = fn.getSourceFile();
		if (
			opaqueExport(src, fn.name.text) ||
			routeExport(fn.name.text, checker, fn) ||
			(fn.modifiers?.length && !consumed.get(src)?.has(fn.name.text))
		)
			return;
		function unsafe(n: Node): boolean {
			if (
				n.kind === SyntaxKind.ThisKeyword ||
				n.kind === SyntaxKind.SuperKeyword ||
				(isIdentifier(n) && n.text === 'eval')
			)
				return true;
			return !!n.forEachChild(c => unsafe(c) || undefined);
		}
		function alternate(n: Node): boolean {
			if (isFunctionLikeDeclaration(n)) return false;
			if (isReturnStatement(n)) return n !== ret;
			return !!n.forEachChild(c => alternate(c) || undefined);
		}
		if (unsafe(row) || alternate(fn.body)) return;
		let query = false,
			called = false;
		for (const id of refs.get(fn.name.text) ?? []) {
			let sym = checker.getSymbolAtLocation(id);
			if (sym && sym.flags & SymbolFlags.Alias)
				sym = checker.getAliasedSymbol(sym);
			if (
				id === fn.name ||
				!sym?.declarations?.some(d => d.resolve() === fn)
			)
				continue;
			const use = id.parent;
			if (isImportSpecifier(use) && !use.propertyName) continue;
			if (use.kind === SyntaxKind.TypeQuery) query = true;
			else if (isCallExpression(use) && use.expression === id)
				called = true;
			else return;
		}
		if (!query || !called) return;
		seed([row]);
		owners.add(checker.getTypeAtLocation(row));
		inferredReturns.set(fn, new Set([row]));
	}

	for (const row of tables) methods(row);
	function returnedRows(
		root: Node,
		projection?: ObjectLiteralExpression,
		lazy = false
	) {
		const seen = new Set<Node>();
		const rows = new Set<ObjectLiteralExpression>();
		const producers = new Set<Node>();
		function follow(value: Node): boolean {
			// Nullish arms supply no keys. A local binding named undefined
			// may itself be a producer, so check its type before skipping it.
			if (
				value.kind === SyntaxKind.NullKeyword ||
				(isIdentifier(value) &&
					value.text === 'undefined' &&
					checker.getTypeAtLocation(value).flags &
						TypeFlags.Undefined)
			)
				return true;
			if (isConditionalExpression(value))
				return follow(value.whenTrue) && follow(value.whenFalse);
			if (seen.has(value)) return true;
			seen.add(value);
			if (isParenthesizedExpression(value) || isNonNullExpression(value))
				return follow(value.expression);
			if (
				isAsExpression(value) &&
				isTypeReferenceNode(value.type) &&
				isIdentifier(value.type.typeName) &&
				value.type.typeName.text === 'const'
			)
				return follow(value.expression);
			if (isIdentifier(value)) {
				const ds = checker.getSymbolAtLocation(value)?.declarations;
				const decl = ds?.length === 1 && ds[0]?.resolve();
				return (
					!!decl &&
					isVariableDeclaration(decl) &&
					!decl.type &&
					!!decl.initializer &&
					!!(decl.parent.flags & NodeFlags.Const) &&
					follow(decl.initializer)
				);
			}
			if (isCallExpression(value)) {
				const fn = checker
					.getResolvedSignature(value)
					.declaration?.resolve();
				return !!fn && collect(fn);
			}
			if (
				!isObjectLiteralExpression(value) ||
				checker.getContextualType(value)
			)
				return false;
			rows.add(value);
			return value.properties.every(p =>
				isSpreadAssignment(p)
					? follow(p.expression)
					: isShorthandPropertyAssignment(p) ||
						(isPropertyAssignment(p) &&
							isIdentifier(p.name) &&
							!isArrowFunction(p.initializer) &&
							!isFunctionExpression(p.initializer) &&
							!isClassExpression(p.initializer))
			);
		}
		function collect(fn: Node): boolean {
			if (producers.has(fn)) return true;
			if (
				!isFunctionDeclaration(fn) ||
				!fn.body ||
				fn.type ||
				(fn.modifiers?.length &&
					!(
						lazy &&
						fn === root &&
						fn.modifiers.every(
							m => m.kind === SyntaxKind.ExportKeyword
						)
					)) ||
				fn.asteriskToken ||
				fn.typeParameters?.length ||
				!local.has(fn.getSourceFile())
			)
				return false;
			producers.add(fn);
			let valid = true;
			function visit(node: Node) {
				if (!valid || isFunctionLikeDeclaration(node)) return;
				if (isReturnStatement(node) && node.expression)
					valid = follow(node.expression);
				else node.forEachChild(visit);
			}
			visit(fn.body);
			return valid;
		}
		if (!collect(root) || !rows.size) return;
		if (
			lazy &&
			[...rows].some(row =>
				row.properties.some(p => !isShorthandPropertyAssignment(p))
			)
		)
			return;
		if (projection) {
			// A trailing spread can replace an earlier field. Only use this
			// layout when every possible producer is a fresh literal and
			// none defines the key or can collide with its new spelling.
			const occupied = new Set<string>();
			for (const row of rows)
				for (const prop of row.properties)
					if (
						!isSpreadAssignment(prop) &&
						prop.name &&
						isIdentifier(prop.name)
					)
						occupied.add(prop.name.text);
			const own = projection.properties.slice(0, -1);
			if (
				!own.length ||
				!own.every(
					p =>
						(isShorthandPropertyAssignment(p) ||
							(isPropertyAssignment(p) &&
								!isArrowFunction(p.initializer) &&
								!isFunctionExpression(p.initializer) &&
								!isClassExpression(p.initializer))) &&
						isIdentifier(p.name) &&
						!occupied.has(p.name.text)
				)
			)
				return;
			seed([projection]);
			for (const p of own) {
				const f = declarations.get(p);
				if (f) for (const name of occupied) f.occupied.add(name);
			}
			return;
		}
		for (const row of rows)
			if (row.properties.some(p => declarations.has(p))) return;
		seed(rows);
		for (const fn of producers) inferredReturns.set(fn, rows);
	}
	for (const copy of copies) {
		let parent: Node = copy.parent;
		if (!isReturnStatement(parent)) continue;
		while (parent.parent && !isFunctionLikeDeclaration(parent))
			parent = parent.parent;
		returnedRows(parent);
	}
	// A spread can also consume a local factory from a typed
	// initializer. Identify its returned rows before considering a
	// runtime conversion between public and private spellings.
	const factorySpreads = new Set<Node>();
	for (const copy of copies) {
		const context = checker.getContextualType(copy);
		if (!context || !owners.has(checker.getNonNullableType(context)))
			continue;
		for (const p of copy.properties) {
			if (!isSpreadAssignment(p)) continue;
			let value = p.expression;
			if (isIdentifier(value)) {
				const d = single(value);
				if (
					!d ||
					!isVariableDeclaration(d) ||
					d.type ||
					!(d.parent.flags & NodeFlags.Const) ||
					!d.initializer
				)
					continue;
				value = d.initializer;
			}
			if (!isCallExpression(value) || !isIdentifier(value.expression))
				continue;
			const fn = checker
				.getResolvedSignature(value)
				.declaration?.resolve();
			if (!fn || factorySpreads.has(fn)) continue;
			factorySpreads.add(fn);
			returnedRows(fn);
		}
	}
	// A fresh spread copy can add a private field even when the spread
	// source is foreign. For locally iterated projections, verify every
	// use of both bindings before assigning a new name to that field.
	function iteratedProjection(copy: ObjectLiteralExpression) {
		let body: Node = copy;
		while (isParenthesizedExpression(body.parent)) body = body.parent;
		const fn = body.parent;
		if (
			!isArrowFunction(fn) ||
			fn.body !== body ||
			fn.type ||
			fn.modifiers?.length
		)
			return;
		const call = fn.parent;
		if (
			!isCallExpression(call) ||
			!isPropertyAccessExpression(call.expression) ||
			call.expression.name.text !== 'map' ||
			call.arguments[0] !== fn
		)
			return;
		let init: Node = call;
		if (isConditionalExpression(call.parent)) {
			const other =
				call.parent.whenTrue === call
					? call.parent.whenFalse
					: call.parent.whenTrue;
			if (!isArrayLiteralExpression(other) || other.elements.length)
				return;
			init = call.parent;
		}
		const decl = init.parent;
		if (
			!isVariableDeclaration(decl) ||
			decl.initializer !== init ||
			!isIdentifier(decl.name) ||
			decl.type ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(decl.parent.parent) ||
			decl.parent.parent.modifiers?.length ||
			!checker.isArrayType(checker.getTypeAtLocation(call))
		)
			return;
		const signature = checker
			.getResolvedSignature(call)
			.declaration?.resolve();
		if (
			!signature ||
			!isInterfaceDeclaration(signature.parent) ||
			!/^(Readonly)?Array$/.test(signature.parent.name.text) ||
			!/lib\..*\.d\.ts$/.test(signature.getSourceFile().fileName)
		)
			return;
		const last = copy.properties.at(-1);
		if (
			last &&
			isSpreadAssignment(last) &&
			isCallExpression(last.expression) &&
			decl.parent.parent.parent.kind === SyntaxKind.Block
		) {
			const producer = checker
				.getResolvedSignature(last.expression)
				.declaration?.resolve();
			if (producer) returnedRows(producer, copy);
			return;
		}
		const [spread, ...extras] = copy.properties;
		if (!spread || !isSpreadAssignment(spread) || !extras.length) return;
		const source = checker.getTypeAtLocation(spread.expression);
		if (
			!isObjectType(source) ||
			checker.getIndexInfosOfType(source).length ||
			!extras.every(
				p =>
					isPropertyAssignment(p) &&
					isIdentifier(p.name) &&
					!checker.getPropertyOfType(source, p.name.text) &&
					!isArrowFunction(p.initializer) &&
					!isFunctionExpression(p.initializer) &&
					!isClassExpression(p.initializer)
			)
		)
			return;
		const scope = decl.parent.parent.parent;
		if (scope.kind !== SyntaxKind.Block) return;
		let safe = true;
		const used = new Set<string>();
		function scan(node: Node, name: Identifier, row: boolean) {
			if (!safe) return;
			if (isIdentifier(node) && node.text === 'eval') safe = false;
			if (
				isIdentifier(node) &&
				node !== name &&
				node.text === name.text
			) {
				const parent = node.parent;
				if (isShorthandPropertyAssignment(parent)) {
					safe = false;
					return;
				}
				if (
					checker.getSymbolAtLocation(node) ===
					checker.getSymbolAtLocation(name)
				) {
					if (
						!row &&
						isForOfStatement(parent) &&
						parent.expression === node &&
						isVariableDeclarationList(parent.initializer) &&
						parent.initializer.flags & NodeFlags.Const
					) {
						const item = parent.initializer.declarations[0];
						if (!item || !isIdentifier(item.name) || item.type)
							safe = false;
						else scan(parent.statement, item.name, true);
					} else if (
						row &&
						isPropertyAccessExpression(parent) &&
						parent.expression === node &&
						!(
							isCallExpression(parent.parent) &&
							parent.parent.expression === parent
						)
					)
						used.add(parent.name.text);
					else safe = false;
				}
			}
			node.forEachChild(child => scan(child, name, row));
		}
		scan(scope, decl.name, false);
		if (!safe || !used.size) return;
		seed([copy]);
		for (const extra of extras) {
			const field = declarations.get(extra);
			if (field) {
				// Only the local iteration can see this new column. The
				// original rows can escape without observing it.
				privateProjections.add(field);
				for (const name of used) field.occupied.add(name);
			}
		}
	}
	for (const copy of copies) iteratedProjection(copy);
	// A mapped row may have no named element type. Index explicit new
	// columns by declaration so generic selectors can recover the same
	// symbol, reserving all names of the source record.
	const mapped = new Set<Field>();
	const publicOutputs = new Set<Type>();
	// At a local generic call, the body can inspect a type parameter
	// without mentioning any concrete field. Recover actual types from
	// the instantiated signature. Keep observations on a callback input
	// separate when the caller supplied the complete inline selector.
	const instantiations = new Map<Node, CallExpression[]>();
	const selectorInputs = new Map<Node, Set<Type>>();
	// An identity closure does not inspect any field of its input.
	// Keep the proof tied to this exact factory call and argument site.
	const identitySelectors = new Set<Node>();
	function checkProjections() {
		const edges = new Map<Type, Set<Type>>();
		const pending = new Set<Type>(publicOutputs);
		for (const [fn, sites] of instantiations) {
			if (!isFunctionDeclaration(fn) || !fn.typeParameters) continue;
			const params = fn.typeParameters.map(p =>
				checker.getTypeAtLocation(p)
			);
			for (const call of sites) {
				const args = checker.getTypeArgumentsForResolvedSignature(
					checker.getResolvedSignature(call)
				);
				for (const [i, formal] of params.entries()) {
					const actual = args[i];
					if (!actual) continue;
					const values = edges.get(formal) ?? new Set<Type>();
					values.add(actual);
					edges.set(formal, values);
					for (const [j, param] of fn.parameters.entries()) {
						if (!selectorInputs.get(param)?.has(formal)) continue;
						const arg = call.arguments[j];
						if (
							!arg ||
							(!identitySelectors.has(arg) &&
								(!isArrowFunction(arg) ||
									arg.parameters.some(
										p => p.type || p.dotDotDotToken
									))) ||
							call.arguments.some(isSpreadElement)
						)
							pending.add(actual);
					}
				}
			}
		}
		for (const [formal, values] of edges)
			if (seen.has(formal) || observedKeys.has(formal))
				for (const v of values) pending.add(v);
		for (const t of pending) {
			for (const a of edges.get(t) ?? []) pending.add(a);
			if (t.isTypeReference())
				for (const v of checker.getTypeArguments(t)) pending.add(v);
			if (t.isUnionType() || t.isIntersectionType())
				for (const part of t.getTypes()) pending.add(part);
			if (!(t.flags & TypeFlags.Object)) continue;
			for (const p of checker.getPropertiesOfType(t)) {
				for (const d of p.declarations ?? []) {
					const n = d.resolve();
					if (
						!n ||
						!local.has(n.getSourceFile()) ||
						!(
							isShorthandPropertyAssignment(n) ||
							isPropertyAssignment(n)
						)
					)
						continue;
					const f = declarations.get(n);
					if (f && mapped.has(f)) f.blocked = true;
					pending.add(checker.getTypeOfSymbol(p));
				}
			}
		}
	}

	function mappedFields(row: ObjectLiteralExpression) {
		let body: Node = row;
		while (isParenthesizedExpression(body.parent)) body = body.parent;
		if (isReturnStatement(body.parent)) body = body.parent.parent;
		const fn = body.parent;
		if (
			!isArrowFunction(fn) ||
			fn.body !== body ||
			fn.type ||
			fn.modifiers?.length ||
			fn.parameters.length !== 1
		)
			return;
		const call = fn.parent;
		if (
			!isCallExpression(call) ||
			call.arguments[0] !== fn ||
			!isPropertyAccessExpression(call.expression) ||
			call.expression.name.text !== 'map'
		)
			return;
		const list = call.expression.expression;
		if (
			!isCallExpression(list) ||
			!isPropertyAccessExpression(list.expression) ||
			list.expression.name.text !== 'List' ||
			!isIdentifier(list.expression.expression)
		)
			return;
		const binding = single(list.expression.expression);
		if (
			!binding ||
			binding.kind !== SyntaxKind.NamespaceImport ||
			!isImportDeclaration(binding.parent.parent) ||
			!isStringLiteral(binding.parent.parent.moduleSpecifier) ||
			binding.parent.parent.moduleSpecifier.text !== 'immutable'
		)
			return;
		const factory = checker
			.getResolvedSignature(list)
			.declaration?.resolve();
		const method = checker
			.getResolvedSignature(call)
			.declaration?.resolve();
		if (
			!factory ||
			!method ||
			!factory.getSourceFile().isDeclarationFile ||
			factory.getSourceFile() !== method.getSourceFile() ||
			!/(?:^|[/\\])immutable[/\\]/.test(factory.getSourceFile().fileName)
		)
			return;
		const [spread, ...extras] = row.properties;
		if (
			!spread ||
			!isSpreadAssignment(spread) ||
			!isIdentifier(spread.expression) ||
			single(spread.expression) !== fn.parameters[0] ||
			!extras.length
		)
			return;
		const base = checker.getTypeAtLocation(spread.expression);
		if (
			!isObjectType(base) ||
			checker.getIndexInfosOfType(base).length ||
			!extras.every(
				p =>
					isShorthandPropertyAssignment(p) &&
					isIdentifier(p.name) &&
					!declarations.has(p) &&
					!checker.getPropertyOfType(base, p.name.text)
			)
		)
			return;
		seed([row]);
		for (const extra of extras) {
			const f = declarations.get(extra);
			if (f) mapped.add(f);
		}
		connect(checker.getTypeAtLocation(row));
	}
	// A callback can extend an anonymous element and send it through
	// generic iterator adapters. Check the implementations as well as the
	// inferred types. Only admit local, expression-only forwarding and a
	// terminal projection whose parameters have direct field reads.
	function wrappedProjection(row: ObjectLiteralExpression) {
		const decl = row.parent;
		if (
			!isVariableDeclaration(decl) ||
			decl.type ||
			!isIdentifier(decl.name) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(decl.parent.parent)
		)
			return;
		const block = decl.parent.parent.parent;
		if (
			!isBlock(block) ||
			!isArrowFunction(block.parent) ||
			block.parent.body !== block ||
			block.parent.type ||
			block.parent.modifiers?.length
		)
			return;
		const start = block.parent.parent;
		if (
			!isCallExpression(start) ||
			!isPropertyAccessExpression(start.expression) ||
			start.arguments.length !== 1 ||
			start.arguments[0] !== block.parent
		)
			return;
		const first = checker
			.getResolvedSignature(start)
			.declaration?.resolve();
		if (
			!first ||
			!isMethodDeclaration(first) ||
			!isClassDeclaration(first.parent) ||
			!local.has(first.getSourceFile()) ||
			!first.body
		)
			return;
		const container = first.parent;
		const props = new Set<string>();
		const fieldsToKeep = new Set<string>();
		for (const prop of row.properties) {
			if (isSpreadAssignment(prop)) {
				const base = checker.getTypeAtLocation(prop.expression);
				if (
					!isObjectType(base) ||
					checker.getIndexInfosOfType(base).length
				)
					return;
				for (const key of checker.getPropertiesOfType(base))
					fieldsToKeep.add(key.name);
				continue;
			}
			if (
				!(
					isShorthandPropertyAssignment(prop) ||
					isPropertyAssignment(prop)
				) ||
				!isIdentifier(prop.name) ||
				declarations.has(prop) ||
				props.has(prop.name.text) ||
				prop.name.text in Object.prototype
			)
				return;
			if (
				isPropertyAssignment(prop) &&
				(isArrowFunction(prop.initializer) ||
					isFunctionExpression(prop.initializer) ||
					isClassExpression(prop.initializer))
			)
				return;
			props.add(prop.name.text);
		}
		if (!props.size || [...props].some(k => fieldsToKeep.has(k))) return;
		const checked = new Set<Node>();
		const resolving = new Set<Node>();
		let remaining = 128;
		function forward(fn: Node): boolean {
			if (checked.has(fn)) return true;
			if (
				--remaining < 0 ||
				!local.has(fn.getSourceFile()) ||
				!(
					isMethodDeclaration(fn) ||
					isFunctionDeclaration(fn) ||
					isArrowFunction(fn)
				) ||
				!fn.body ||
				fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
				fn.parameters.some(
					p =>
						p.initializer ||
						!isIdentifier(p.name) ||
						p.dotDotDotToken
				)
			)
				return false;
			checked.add(fn);
			function safe(n: Node): boolean {
				if (isBlock(n))
					return n.statements.length === 1 && safe(n.statements[0]!);
				if (isReturnStatement(n))
					return !!n.expression && safe(n.expression);
				if (isArrowFunction(n)) return forward(n);
				if (isIdentifier(n)) {
					if (n.text === 'eval' || n.text === 'arguments')
						return false;
					// A constant and a same-named type share a symbol.
					// Only a unique runtime declaration can supply a value.
					const runtime = checker
						.getSymbolAtLocation(n)
						?.declarations?.map(d => d.resolve())
						.filter(
							d =>
								!d ||
								(!isTypeAliasDeclaration(d) &&
									!isInterfaceDeclaration(d))
						);
					const d = runtime?.length === 1 ? runtime[0] : undefined;
					if (d && isParameterDeclaration(d))
						return checked.has(d.parent);
					if (
						d &&
						isVariableDeclaration(d) &&
						isVariableDeclarationList(d.parent) &&
						isForOfStatement(d.parent.parent)
					)
						return true;
					// A shared callable sentinel may be the result of a local
					// factory. Check both the factory and the returned closure.
					if (
						d &&
						isVariableDeclaration(d) &&
						isIdentifier(d.name) &&
						isVariableDeclarationList(d.parent) &&
						d.parent.flags & NodeFlags.Const &&
						d.initializer &&
						isCallExpression(d.initializer) &&
						local.has(d.getSourceFile()) &&
						checker.getSignaturesOfType(
							checker.getTypeAtLocation(n),
							SignatureKind.Call
						).length
					) {
						if (resolving.has(d)) return false;
						resolving.add(d);
						const verified = safe(d.initializer);
						resolving.delete(d);
						if (
							verified &&
							isIdentifier(d.initializer.expression)
						) {
							const factory = single(d.initializer.expression);
							const ret =
								factory &&
								isFunctionDeclaration(factory) &&
								factory.body?.statements[0];
							const closure =
								ret && isReturnStatement(ret) && ret.expression;
							if (
								closure &&
								isArrowFunction(closure) &&
								closure.parameters.length === 1 &&
								isIdentifier(closure.body) &&
								single(closure.body) === closure.parameters[0]
							)
								identitySelectors.add(n);
						}
						return verified;
					}
					// Never forward an unverified callback into an adapter.
					return !checker.getSignaturesOfType(
						checker.getTypeAtLocation(n),
						SignatureKind.Call
					).length;
				}
				if (
					n.kind === SyntaxKind.ThisKeyword ||
					n.kind === SyntaxKind.NullKeyword
				)
					return true;
				if (isForOfStatement(n))
					return (
						isVariableDeclarationList(n.initializer) &&
						n.initializer.declarations.every(
							d => isIdentifier(d.name) && !d.initializer
						) &&
						safe(n.expression) &&
						safe(n.statement)
					);
				if (isExpressionStatement(n) || isYieldExpression(n))
					return !!n.expression && safe(n.expression);
				if (isArrayLiteralExpression(n)) return n.elements.every(safe);
				if (isSpreadElement(n)) return safe(n.expression);
				if (isPropertyAccessExpression(n)) {
					const d = single(n.name);
					return (
						!!d &&
						isParameterDeclaration(d) &&
						isParameterPropertyDeclaration(d, d.parent) &&
						safe(n.expression)
					);
				}
				if (isNewExpression(n)) {
					const box = single(n.expression);
					if (
						!box ||
						!isClassDeclaration(box) ||
						!local.has(box.getSourceFile()) ||
						n.arguments?.length !== 1 ||
						!safe(n.arguments[0]!)
					)
						return false;
					if (
						box.members.some(
							m =>
								!isMethodDeclaration(m) &&
								m.kind !== SyntaxKind.Constructor
						)
					)
						return false;
					const ctor = checker
						.getResolvedSignature(n)
						.declaration?.resolve();
					return (
						!!ctor &&
						isConstructorDeclaration(ctor) &&
						local.has(ctor.getSourceFile()) &&
						ctor.parameters.length === 1 &&
						isParameterPropertyDeclaration(
							ctor.parameters[0]!,
							ctor
						) &&
						!ctor.parameters[0]!.initializer &&
						ctor.body?.statements.length === 0 &&
						isClassDeclaration(ctor.parent) &&
						ctor.parent.members.every(
							m => m === ctor || isMethodDeclaration(m)
						) &&
						!ctor.parent.heritageClauses?.length
					);
				}
				if (
					!isCallExpression(n) ||
					n.arguments.some(isSpreadElement) ||
					!n.arguments.every(safe)
				)
					return false;
				const fn = checker
					.getResolvedSignature(n)
					.declaration?.resolve();
				if (!fn) return false;
				const callee = n.expression;
				if (isIdentifier(callee)) {
					const d = single(callee);
					if (d && isParameterDeclaration(d))
						return checked.has(d.parent);
				} else if (isPropertyAccessExpression(callee)) {
					if (
						isArrayLiteralExpression(callee.expression) &&
						callee.name.text === 'sort' &&
						fn.getSourceFile().isDeclarationFile
					)
						return safe(callee.expression);
					if (isMethodDeclaration(fn)) {
						if (
							fn.parent !== container ||
							callee.expression.kind !== SyntaxKind.ThisKeyword
						)
							return false;
					} else if (
						!isIdentifier(callee.expression) ||
						single(callee.expression)?.kind !==
							SyntaxKind.NamespaceImport
					)
						return false;
				} else return false;
				return forward(fn);
			}
			return safe(fn.body);
		}
		// Reusing a method name does not imply it maps each element. The
		// final projection must replace its input by the selector result.
		let receiver: Node = start.expression.expression;
		while (
			isCallExpression(receiver) &&
			isPropertyAccessExpression(receiver.expression)
		) {
			const d = checker
				.getResolvedSignature(receiver)
				.declaration?.resolve();
			if (
				!d ||
				!isMethodDeclaration(d) ||
				d.parent !== container ||
				!forward(d)
			)
				return;
			receiver = receiver.expression.expression;
		}
		if (isNewExpression(receiver)) {
			if (single(receiver.expression) !== container) return;
		} else if (
			isCallExpression(receiver) &&
			isIdentifier(receiver.expression)
		) {
			const init = checker
				.getResolvedSignature(receiver)
				.declaration?.resolve();
			if (
				!init ||
				!isFunctionDeclaration(init) ||
				!init.body ||
				!forward(init)
			)
				return;
			const ret = init.body.statements[0];
			if (
				!ret ||
				!isReturnStatement(ret) ||
				!ret.expression ||
				!isNewExpression(ret.expression) ||
				single(ret.expression.expression) !== container
			)
				return;
		} else return;
		if (!forward(first) || first.body.statements.length !== 1) return;
		const ret = first.body.statements[0]!;
		if (
			!isReturnStatement(ret) ||
			!ret.expression ||
			!isNewExpression(ret.expression) ||
			single(ret.expression.expression) !== container
		)
			return;
		const step = ret.expression.arguments?.[0],
			selector = first.parameters.at(-1);
		if (
			!step ||
			!isCallExpression(step) ||
			step.arguments.length !== 2 ||
			!selector ||
			single(step.arguments[1]!) !== selector
		)
			return;
		const mapper = checker
			.getResolvedSignature(step)
			.declaration?.resolve();
		if (
			!mapper ||
			!isFunctionDeclaration(mapper) ||
			!mapper.asteriskToken ||
			mapper.parameters.length !== 2 ||
			!mapper.body
		)
			return;
		const loop = mapper.body.statements[0];
		if (
			!loop ||
			!isForOfStatement(loop) ||
			single(loop.expression) !== mapper.parameters[0] ||
			!isVariableDeclarationList(loop.initializer)
		)
			return;
		const stmt = loop.statement;
		if (
			!isExpressionStatement(stmt) ||
			!isYieldExpression(stmt.expression) ||
			stmt.expression.asteriskToken
		)
			return;
		const replace = stmt.expression.expression;
		if (
			!replace ||
			!isCallExpression(replace) ||
			single(replace.expression) !== mapper.parameters[1] ||
			replace.arguments.length !== 1 ||
			single(replace.arguments[0]!) !== loop.initializer.declarations[0]
		)
			return;
		let returned = false;
		if (
			!onlyUses(decl.name, id => {
				const p = id.parent;
				if (isPropertyAccessExpression(p) && p.expression === id)
					return true;
				if (
					!isCallExpression(p) ||
					p.arguments.length !== 1 ||
					p.arguments[0] !== id ||
					!isIdentifier(p.expression) ||
					!isReturnStatement(p.parent) ||
					p.parent.parent !== block
				)
					return false;
				const f = checker
					.getResolvedSignature(p)
					.declaration?.resolve();
				if (!f || !forward(f)) return false;
				returned = true;
				return true;
			}) ||
			!returned
		)
			return;
		let current: Node = start;
		for (;;) {
			const access: Node = current.parent;
			if (
				!isPropertyAccessExpression(access) ||
				access.expression !== current ||
				!isCallExpression(access.parent) ||
				access.parent.expression !== access
			)
				return;
			const call = access.parent,
				method = checker
					.getResolvedSignature(call)
					.declaration?.resolve();
			if (
				!method ||
				!isMethodDeclaration(method) ||
				method.parent !== container ||
				!forward(method)
			)
				return;
			for (const arg of call.arguments) {
				if (
					!isArrowFunction(arg) ||
					arg.modifiers?.length ||
					!arg.parameters.length
				)
					return;
				for (const p of arg.parameters) {
					if (
						!isIdentifier(p.name) ||
						p.type ||
						p.initializer ||
						p.dotDotDotToken ||
						!onlyUses(p.name, n => {
							const use = n.parent;
							if (
								!isPropertyAccessExpression(use) ||
								use.expression !== n ||
								(isCallExpression(use.parent) &&
									use.parent.expression === use)
							)
								return false;
							if (!props.has(use.name.text))
								fieldsToKeep.add(use.name.text);
							return true;
						})
					)
						return;
				}
			}
			if (method === first && call.arguments.length === 1) break;
			current = call;
		}
		seed([row]);
		for (const p of row.properties) {
			const f = declarations.get(p);
			if (!f) continue;
			// This invocation creates the row and every downstream
			// callback projects known fields. Another invocation of the
			// same generic helper can serialize a different result.
			privateProjections.add(f);
			mapped.add(f);
			for (const key of fieldsToKeep) f.occupied.add(key);
		}
		connect(checker.getTypeAtLocation(row));
	}
	for (const copy of copies) wrappedProjection(copy);
	for (const copy of copies) mappedFields(copy);

	// Connect uncontextualized declarations to the consuming type.
	// Only local literal definitions can adopt a new layout. A declaration
	// from a native API, class or a conflicting model is not interchangeable.
	// An inferred property can become a layout owner after earlier
	// callers have been visited. Keep the reverse edge until that declaration
	// gets a field, then revisit only the dependent producer types.
	const pending = new Map<Node, [Type, Type][]>();
	function defer(symbol: TsSymbol | undefined, actual: Type, target: Type) {
		for (const handle of symbol?.declarations ?? []) {
			const site = handle.resolve();
			if (
				!site ||
				!isPropertyAssignment(site) ||
				declarations.has(site) ||
				!local.has(site.getSourceFile())
			)
				continue;
			const queue = pending.get(site) ?? [];
			queue.push([actual, target]);
			pending.set(site, queue);
		}
	}
	// An evolving array initially contextually types push arguments as
	// any. Recover every literal before TS collapses identical row shapes.
	// No intermediate alias or foreign insertion can supply another layout.
	const localBatches = new Map<
		ObjectLiteralExpression,
		Set<ObjectLiteralExpression>
	>();
	function pushedRows(site: ObjectLiteralExpression) {
		if (localBatches.has(site)) return localBatches.get(site);
		const call = site.parent;
		if (
			!isCallExpression(call) ||
			!isPropertyAccessExpression(call.expression) ||
			!isIdentifier(call.expression.expression)
		)
			return;
		const d = single(call.expression.expression);
		if (
			!d ||
			!isVariableDeclaration(d) ||
			d.type ||
			!isIdentifier(d.name) ||
			!(d.parent.flags & NodeFlags.Const) ||
			!d.initializer ||
			!isArrayLiteralExpression(d.initializer) ||
			d.initializer.elements.length ||
			!isVariableStatement(d.parent.parent) ||
			d.parent.parent.modifiers?.length ||
			d.parent.parent.parent.kind === SyntaxKind.SourceFile
		)
			return;
		const rows = new Set<ObjectLiteralExpression>();
		let returns = 0;
		if (
			!onlyUses(d.name, id => {
				const p = id.parent;
				if (isReturnStatement(p)) {
					returns++;
					return true;
				}
				if (
					!isPropertyAccessExpression(p) ||
					p.expression !== id ||
					p.name.text !== 'push' ||
					!isCallExpression(p.parent) ||
					p.parent.expression !== p
				)
					return false;
				const method = checker
					.getResolvedSignature(p.parent)
					.declaration?.resolve();
				if (
					!method ||
					!isInterfaceDeclaration(method.parent) ||
					method.parent.name.text !== 'Array' ||
					!/lib\..*\.d\.ts$/.test(method.getSourceFile().fileName)
				)
					return false;
				for (const arg of p.parent.arguments) {
					if (
						!isObjectLiteralExpression(arg) ||
						!arg.properties.every(
							prop =>
								isShorthandPropertyAssignment(prop) ||
								(isPropertyAssignment(prop) &&
									isIdentifier(prop.name) &&
									!infersName(prop.name))
						)
					)
						return false;
					rows.add(arg);
				}
				return true;
			}) ||
			returns !== 1 ||
			!rows.has(site)
		)
			return;
		for (const row of rows) localBatches.set(row, rows);
		return rows;
	}
	function compatible(site: ObjectLiteralExpression, field: Field) {
		const context = checker.getContextualType(site);
		if (!context || property(context, field.key) === field) return true;
		if (context.flags & TypeFlags.Any) return !!pushedRows(site);
		// In a generic callback the checker can infer the contextual
		// property from the literal itself. That is the same producer.
		const ds = checker.getPropertyOfType(
			checker.getNonNullableType(context),
			field.key
		)?.declarations;
		return !!ds?.length && ds.every(d => d.resolve()?.parent === site);
	}
	const producersByType = new Map<Type, Set<Type>>();
	// A record may flow unchanged between two structurally
	// compatible declarations. Both must use a single spelling, including
	// when one of the consumers observes the key.
	function singleMember(prop: TsSymbol) {
		const node = prop.declarations?.[0]?.resolve();
		if (!node || !isPropertySignatureDeclaration(node) || !node.type)
			return;
		const t = node.type;
		const member = checker.getNonNullableType(
			checker.getTypeOfSymbol(prop)
		);
		if (owners.has(member)) return member;
		// The outer callback can return an inferred local array via
		// shorthand. The declared field still determines its row layout.
		if (member.isTypeReference() && checker.isArrayType(member)) {
			let current: Type = member;
			const visited = new Set<Type>();
			while (
				current.isTypeReference() &&
				checker.isArrayType(current) &&
				!visited.has(current)
			) {
				visited.add(current);
				const row: Type | undefined =
					checker.getTypeArguments(current)[0];
				if (!row) break;
				if (owners.has(row)) return member;
				current = row;
			}
		}
		if (
			!(
				isTypeLiteralNode(t) ||
				(isUnionTypeNode(t) && t.types.some(isTypeLiteralNode))
			)
		)
			return;
		if (isObjectType(member)) return member;
	}
	const linked = new Map<Field, Set<Field>>();
	function link(a: Field, b: Field) {
		const group = linked.get(a) ?? new Set([a]);
		for (const f of linked.get(b) ?? [b]) {
			group.add(f);
			linked.set(f, group);
		}
		linked.set(a, group);
	}
	function adopt(actual: Type, target: Type) {
		const member = mixedRecords.get(target);
		if (member && actual !== target) {
			adopt(actual, member);
			return;
		}
		if (actual !== target && target.isUnionType() && variants.has(target)) {
			if (actual.isUnionType()) {
				for (const t of actual.getTypes()) adopt(t, target);
				return;
			}
			const key = variants.get(target);
			if (key == null) {
				if (actual.flags & (TypeFlags.Null | TypeFlags.Undefined))
					return;
				const matches = target
					.getTypes()
					.filter(t => checker.isTypeAssignableTo(actual, t));
				if (matches.length === 1) adopt(actual, matches[0]!);
				else protect(target, true);
				return;
			}
			const incoming = checker.getPropertyOfType(actual, key);
			const match =
				incoming &&
				target.getTypes().find(t => {
					const field = checker.getPropertyOfType(t, key);
					return (
						field &&
						checker.getTypeOfSymbol(field) ===
							checker.getTypeOfSymbol(incoming)
					);
				});
			if (match) adopt(actual, match);
			else if (!(actual.flags & (TypeFlags.Null | TypeFlags.Undefined)))
				protect(target, true);
			return;
		}
		if (
			actual === target ||
			(!isObjectType(target) && !target.isIntersectionType())
		)
			return;
		// A value from an erased source can carry external property names
		// into an otherwise local structural type without declaring them.
		if (actual.flags & (TypeFlags.Any | TypeFlags.Unknown)) {
			protect(target, true);
			return;
		}
		let inputs = producersByType.get(target);
		if (!inputs) {
			inputs = new Set();
			producersByType.set(target, inputs);
		}
		if (inputs.has(actual)) return;
		inputs.add(actual);
		// A union of arrays is not itself an array type. Distribute before
		// peeling the array or looking up optional keys on a shared surface.
		// Resolve every producer before adopting a shared field identity.
		if (actual.isUnionType()) {
			for (const part of actual.getTypes()) adopt(part, target);
			return;
		}
		if (checker.isArrayType(target) && target.isTypeReference()) {
			const [element] = checker.getTypeArguments(target);
			if (
				element &&
				actual.isTypeReference() &&
				(checker.isArrayType(actual) || checker.isTupleType(actual))
			) {
				for (const item of checker.getTypeArguments(actual))
					adopt(item, element);
			}
			return;
		}
		if (!isObjectType(actual)) return;
		for (const prop of checker.getPropertiesOfType(target)) {
			const dest = identify(prop);
			if (!dest) {
				if (keys.has(prop.name)) defer(prop, actual, target);
				continue;
			}
			if (inferred.has(dest) || dest.blocked) continue;
			// A structural input may have extra keys, even when it omits
			// this optional field. Never alias one of those keys.
			reserve(dest, actual);
			const source = checker.getPropertyOfType(actual, prop.name);
			if (!source?.declarations?.length) continue;
			const member = singleMember(prop);
			if (member) adopt(checker.getTypeOfSymbol(source), member);
			for (const handle of source.declarations) {
				const site = handle.resolve();
				if (!site) continue;
				// Class members and external producers keep their spelling. A missing
				// optional key still type-checks after a one-sided rename.
				if (classMember(site) || !local.has(site.getSourceFile())) {
					dest.blocked = true;
					continue;
				}
				const from = declarations.get(site);
				if (from === dest) continue;
				if (from && !inferred.has(from)) {
					link(from, dest);
					continue;
				}
				if (from && inferred.has(from)) {
					for (const n of from.sites) {
						declarations.set(n.parent, dest);
						dest.sites.add(n);
					}
					dest.blocked ||= from.blocked;
					dest.writes += from.writes;
					for (const key of from.occupied) dest.occupied.add(key);
					const peers =
						neighbours.get(dest) ?? new Set<Set<string>>();
					peers.add(from.occupied);
					neighbours.set(dest, peers);
					fields.delete(from);
				} else if (
					!from &&
					(isShorthandPropertyAssignment(site) ||
						(isPropertyAssignment(site) &&
							!isArrowFunction(site.initializer) &&
							!isClassExpression(site.initializer) &&
							!isFunctionExpression(site.initializer))) &&
					isObjectLiteralExpression(site.parent) &&
					local.has(site.getSourceFile()) &&
					(isIdentifier(site.name) || isStringLiteral(site.name)) &&
					compatible(site.parent, dest)
				) {
					declarations.set(site, dest);
					dest.sites.add(site.name);
					dest.writes++;
					reserve(dest, checker.getTypeAtLocation(site.parent));
					for (const row of localBatches.get(site.parent) ?? [])
						adopt(checker.getTypeAtLocation(row), target);
					// A later override hides the original declaration from
					// the checker. Both keys must still collide at runtime,
					// otherwise the spread retains a stale, observable key.
					for (const part of site.parent.properties) {
						if (!isSpreadAssignment(part)) continue;
						const input = checker.getTypeAtLocation(
							part.expression
						);
						if (checker.getPropertyOfType(input, prop.name))
							adopt(input, target);
					}
				}
			}
		}
	}
	const spreads = new Map<Node, Field[]>();
	// The generic U in Array.map may contextually type the arrow with
	// its own fresh literal. Use the consumer's row for an unannotated
	// inline callback when the outer array has a declared layout.
	function mappedRow(row: ObjectLiteralExpression) {
		let body: Node = row;
		while (isParenthesizedExpression(body.parent)) body = body.parent;
		const fn = body.parent;
		if (
			!isArrowFunction(fn) ||
			fn.body !== body ||
			fn.type ||
			fn.modifiers?.length
		)
			return;
		const call = fn.parent;
		if (
			!isCallExpression(call) ||
			call.typeArguments?.length ||
			call.arguments[0] !== fn ||
			!isPropertyAccessExpression(call.expression) ||
			call.expression.name.text !== 'map'
		)
			return;
		const target = checker.getContextualType(call);
		if (!target?.isTypeReference() || !checker.isArrayType(target)) return;
		const decl = checker.getResolvedSignature(call).declaration?.resolve();
		if (
			!decl ||
			!isInterfaceDeclaration(decl.parent) ||
			!/^(Readonly)?Array$/.test(decl.parent.name.text) ||
			!/lib\..*\.d\.ts$/.test(decl.getSourceFile().fileName)
		)
			return;
		const item = checker.getTypeArguments(target)[0];
		if (item && checker.getPropertiesOfType(item).some(p => identify(p)))
			return item;
	}
	// The contextual return of an async function can include PromiseLike<T>.
	// Recover the record branch only when it uniquely supplies this member.
	function memberType(type: Type, key: string) {
		const field = checker.getPropertyOfType(type, key);
		if (field) return singleMember(field);
		if (!type.isUnionType()) return;
		const matches = type.getTypes().flatMap(part => {
			const prop = checker.getPropertyOfType(part, key);
			return prop ? [prop] : [];
		});
		if (matches.length === 1) return singleMember(matches[0]!);
	}
	const replacedNames: Identifier[] = [];
	const mutatedReceivers: Node[] = [];
	let changedTypes: Set<Type> | undefined;
	const stable = new Set<Node>();
	function definitions(node: Node): void {
		if (
			isBinaryExpression(node) &&
			node.operatorToken.kind === SyntaxKind.EqualsToken
		) {
			if (isPropertyAccessExpression(node.left))
				mutatedReceivers.push(node.left.expression);
			if (isElementAccessExpression(node.left))
				mutatedReceivers.push(node.left.expression);
			if (isIdentifier(node.left)) replacedNames.push(node.left);
		}
		if (
			isCallExpression(node) &&
			isPropertyAccessExpression(node.expression) &&
			/^(assign|defineProperty|defineProperties|set)$/.test(
				node.expression.name.text
			) &&
			node.arguments[0]
		)
			mutatedReceivers.push(node.arguments[0]);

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
			const context =
				stateRows.get(node) ??
				mappedRow(node) ??
				checker.getContextualType(node);
			const t = context && checker.getNonNullableType(context);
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
					// A renamed member has the same producer as its shorthand
					// counterpart, even through a generic projection.
					if (
						isShorthandPropertyAssignment(p) ||
						(isPropertyAssignment(p) && isIdentifier(p.initializer))
					) {
						const member = memberType(t, k.text);
						if (member)
							adopt(
								checker.getTypeAtLocation(
									isPropertyAssignment(p)
										? p.initializer
										: p.name
								),
								member
							);
					}
					// map can infer a wider object than the declared output
					// row. Inspect both branches before TypeScript collapses
					// structurally identical alternatives into one type.
					if (
						isPropertyAssignment(p) &&
						isConditionalExpression(p.initializer)
					) {
						const member = memberType(t, k.text);
						if (member)
							for (const branch of [
								p.initializer.whenTrue,
								p.initializer.whenFalse,
							])
								adopt(
									checker.getTypeAtLocation(branch),
									member
								);
					}
					const f = property(t, k.text);
					if (!f) {
						if (isPropertyAssignment(p))
							defer(
								checker.getPropertyOfType(t, k.text),
								checker.getTypeAtLocation(node),
								t
							);
						continue;
					}
					if (
						!isPropertyAssignment(p) &&
						!isShorthandPropertyAssignment(p)
					) {
						f.blocked = true;
						continue;
					}
					declarations.set(p, f);
					if (!f.sites.has(k)) f.writes++;
					f.sites.add(k);
					reserve(f, checker.getTypeAtLocation(node));
				}
		}
		node.forEachChild(definitions);
	}
	// A loader exposes a deferred object's keys, but not the return
	// values of factories whose only consumers are verified local calls.
	const privateFactories = new Set<Node>();
	const calledFactoryFields = new Map<Node, Node>();
	const seen = new Set<Type>();

	// Pair an imperative callback factory with the only JSX caller.
	// A ref read is private only when its current slot is invoked directly.
	// The returned record still follows ordinary call-site escape analysis.
	const handleCalls = new Set<CallExpression>();
	function privateHandle(call: CallExpression) {
		const [prop, make] = call.arguments;
		if (
			!prop ||
			!isIdentifier(prop) ||
			!make ||
			!isArrowFunction(make) ||
			make.parameters.length ||
			!isArrowFunction(make.body) ||
			make.modifiers?.length ||
			make.body.modifiers?.length
		)
			return false;
		const part = single(prop);
		if (
			!part ||
			!isBindingElement(part) ||
			!part.name ||
			!isIdentifier(part.name) ||
			part.initializer ||
			part.dotDotDotToken ||
			!isObjectBindingPattern(part.parent) ||
			!onlyUses(part.name, id => id === prop)
		)
			return false;
		const key = part.propertyName ?? part.name;
		const layer = part.parent.parent.parent;
		if (
			!isIdentifier(key) ||
			!isFunctionDeclaration(layer) ||
			!layer.name ||
			layer.parameters.length !== 1 ||
			layer.parameters[0] !== part.parent.parent ||
			layer.parameters[0]!.initializer ||
			routeExport(layer.name.text, checker, layer) ||
			layer.parameters[0]!.dotDotDotToken
		)
			return false;
		const src = layer.getSourceFile();
		if (layer.modifiers?.length && !consumed.get(src)?.has(layer.name.text))
			return false;
		const output = checker.getSignaturesOfType(
			checker.getTypeAtLocation(make.body),
			SignatureKind.Call
		)[0];
		if (!output) return false;
		const result = checker.getNonNullableType(
			checker.getReturnTypeOfSignature(output)
		);
		for (const [hook, kind] of hookCalls) {
			if (
				kind !== 'useRef' ||
				hook.arguments.length !== 1 ||
				hook.arguments[0]?.kind !== SyntaxKind.NullKeyword
			)
				continue;
			const decl = hook.parent;
			if (
				!isVariableDeclaration(decl) ||
				!isIdentifier(decl.name) ||
				decl.type ||
				!(decl.parent.flags & NodeFlags.Const) ||
				!isVariableStatement(decl.parent.parent) ||
				decl.parent.parent.modifiers?.length ||
				decl.parent.parent.parent === hook.getSourceFile()
			)
				continue;
			const calls: CallExpression[] = [];
			let paired = false;
			if (
				!onlyUses(decl.name, id => {
					const access = id.parent;
					if (
						isPropertyAccessExpression(access) &&
						access.name.text === 'current' &&
						access.expression === id
					) {
						const use = access.parent;
						if (
							!isCallExpression(use) ||
							use.expression !== access ||
							checker.getNonNullableType(
								checker.getTypeAtLocation(use)
							) !== result
						)
							return false;
						calls.push(use);
						return true;
					}
					if (
						paired ||
						!isJsxExpression(access) ||
						access.expression !== id ||
						!isJsxAttribute(access.parent) ||
						!isIdentifier(access.parent.name) ||
						access.parent.name.text !== key.text
					)
						return false;
					const tag = access.parent.parent.parent;
					if (
						!isJsxSelfClosingElement(tag) ||
						!isIdentifier(tag.tagName) ||
						tag.attributes.properties.some(isJsxSpreadAttribute)
					)
						return false;
					let sym = checker.getSymbolAtLocation(tag.tagName);
					if (sym && sym.flags & SymbolFlags.Alias)
						sym = checker.getAliasedSymbol(sym);
					if (
						!sym ||
						sym !== checker.getSymbolAtLocation(layer.name!) ||
						!soleComponentUse(layer, tag.tagName)
					)
						return false;
					paired = true;
					return true;
				}) ||
				!paired ||
				!calls.length
			)
				continue;
			for (const use of calls) handleCalls.add(use);
			identityInputs.add(prop);
			identityInputs.add(make);
			return true;
		}
		return false;
	}
	// The ref receives the factory result. React compares dependency
	// entries by identity, but the result can be inspected by the caller
	// even when its declared interface hides the object literal.
	for (const [call, hook] of hookCalls) {
		if (hook !== 'useImperativeHandle' || privateHandle(call)) continue;
		const create = call.arguments[1];
		if (!create) continue;
		for (const signature of checker.getSignaturesOfType(
			checker.getTypeAtLocation(create),
			SignatureKind.Call
		))
			protect(checker.getReturnTypeOfSignature(signature), true);
	}
	// Importing a scalar record fixes its declared keys. No value travels
	// from other local producers back into the external call. An actual
	// outbound use still visits the producer edges in protect().
	function scalarResult(node: Node, decl: Node | undefined, target: Type) {
		if (
			!decl?.getSourceFile().isDeclarationFile ||
			!isCallExpression(node) ||
			!isObjectType(target) ||
			!owners.has(target) ||
			checker.getIndexInfosOfType(target).length ||
			checker.getSignaturesOfType(target, SignatureKind.Call).length
		)
			return false;
		const actual = checker.getTypeAtLocation(node);
		if (!isObjectType(actual)) return false;
		const props = checker.getPropertiesOfType(target);
		if (
			!props.length ||
			!props.every(p => {
				const q = checker.getPropertyOfType(actual, p.name);
				return (
					!!q &&
					q.declarations?.every(
						d => d.resolve()?.getSourceFile().isDeclarationFile
					) &&
					!!(
						checker.getTypeOfSymbol(p).flags &
						(TypeFlags.NumberLike |
							TypeFlags.BooleanLike |
							TypeFlags.StringLike)
					)
				);
			})
		)
			return false;
		for (const p of props) {
			const f = identify(p);
			if (f) f.blocked = true;
		}
		return true;
	}
	function protect(root: Type, deep = false) {
		const pending = [{ type: root, deep }];
		while (pending.length) {
			const next = pending.pop()!;
			visit(next.type, next.deep);
		}
		function enqueue(type: Type, deep: boolean) {
			pending.push({ type, deep });
		}
		function visit(type: Type, deep: boolean) {
			if (!deep) observedKeys.add(type);
			if (deep) {
				if (seen.has(type)) return;
				seen.add(type);
				const growth = expandingRecord(type, checker, true);
				if (growth) {
					for (const record of growth.records)
						for (const p of checker.getPropertiesOfType(record)) {
							const f = identify(p);
							if (f) f.blocked = true;
						}
					for (const arg of growth.payloads) enqueue(arg, true);
					return;
				}
				const cycle = expandingArrayEdge(type, checker);
				if (cycle) {
					for (const row of cycle.records ?? []) {
						for (const p of checker.getPropertiesOfType(row)) {
							const f = identify(p);
							if (f) f.blocked = true;
						}
					}
					for (const arg of cycle.payloads) enqueue(arg, true);
					return;
				}
			}
			if (type.isUnionType() || type.isIntersectionType()) {
				for (const t of type.getTypes()) enqueue(t, deep);
				return;
			}
			if (!isObjectType(type)) return;
			if (type.isTypeReference()) {
				if (deep)
					for (const t of checker.getTypeArguments(type))
						enqueue(t, true);
				if (checker.isTupleType(type) || checker.isArrayType(type))
					return;
			}
			// A function handed to an opaque consumer exposes the records
			// it can return, even when no call expression appears at that site.
			if (deep)
				for (const sig of checker.getSignaturesOfType(
					type,
					SignatureKind.Call
				)) {
					const fn = sig.declaration?.resolve();
					if (
						fn &&
						isArrowFunction(fn) &&
						isPropertyAssignment(fn.parent) &&
						local.has(fn.getSourceFile())
					) {
						enqueue(checker.getReturnTypeOfSignature(sig), true);
						for (const param of fn.parameters)
							enqueue(checker.getTypeAtLocation(param), true);
					}
					if (fn && inferredReturns.has(fn)) {
						for (const row of inferredReturns.get(fn)!)
							enqueue(checker.getTypeAtLocation(row), true);
					}
				}
			// Record<string, T> has no named properties. The values behind
			// its index signature are still part of any external contract.
			const indices = checker.getIndexInfosOfType(type);
			if (deep)
				for (const index of indices) enqueue(index.valueType, true);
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
				) {
					const site =
						p.declarations?.length === 1 &&
						p.declarations[0]?.resolve();
					const factory = site && calledFactoryFields.get(site);
					enqueue(
						checker.getTypeOfSymbol(p),
						!(factory && privateFactories.has(factory))
					);
				}
			}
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
	// A literal key loop is a finite set of reads and writes. Rewrite
	// each literal once only when the loop variable is used exclusively
	// to index the same field identity across all receivers.
	const loopIndices = new Set<Node>();
	// A finite selector can observe only its constituent names. Reserve
	// even absent keys, because an 'in' probe must remain false.
	// Contextual typing preserves a tuple column's literal union in a
	// destructured callback. Verify the values and every use of the table,
	// including the callback's array argument, before trusting that union.
	function constantColumn(binding: Node) {
		if (
			!isBindingElement(binding) ||
			binding.initializer ||
			binding.dotDotDotToken ||
			!isArrayBindingPattern(binding.parent)
		)
			return false;
		const param = binding.parent.parent;
		if (
			!isParameterDeclaration(param) ||
			param.type ||
			param.initializer ||
			param.dotDotDotToken ||
			!isArrowFunction(param.parent) ||
			param.parent.parameters.length !== 1
		)
			return false;
		const call = param.parent.parent;
		if (
			!isCallExpression(call) ||
			call.arguments.length !== 1 ||
			call.arguments[0] !== param.parent ||
			!isPropertyAccessExpression(call.expression) ||
			call.expression.name.text !== 'map' ||
			!isIdentifier(call.expression.expression)
		)
			return false;
		const ref = call.expression.expression,
			table = single(ref);
		if (
			!table ||
			!isVariableDeclaration(table) ||
			!isIdentifier(table.name) ||
			table.type ||
			!isVariableDeclarationList(table.parent) ||
			!(table.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(table.parent.parent) ||
			table.parent.parent.modifiers?.length ||
			!table.initializer ||
			!isAsExpression(table.initializer) ||
			!isTypeReferenceNode(table.initializer.type) ||
			!isIdentifier(table.initializer.type.typeName) ||
			table.initializer.type.typeName.text !== 'const' ||
			!isArrayLiteralExpression(table.initializer.expression) ||
			!onlyUses(table.name, id => id === ref)
		)
			return false;
		const i = binding.parent.elements.indexOf(binding);
		return (
			i >= 0 &&
			table.initializer.expression.elements.every(item => {
				if (
					!isArrayLiteralExpression(item) ||
					item.elements.some(isSpreadElement)
				)
					return false;
				const cell = item.elements[i];
				return !!cell && isStringLiteral(cell);
			})
		);
	}
	function finiteIndex(key: Node, row: Type) {
		if (!isIdentifier(key)) return false;
		const decl = single(key);
		if (!decl) return false;
		if (isVariableDeclaration(decl)) {
			if (
				!(decl.parent.flags & NodeFlags.Const) ||
				!decl.initializer ||
				isAsExpression(decl.initializer)
			)
				return false;
		} else if (decl.kind !== SyntaxKind.Parameter && !constantColumn(decl))
			return false;
		const t = checker.getTypeAtLocation(key);
		const choices = t.isUnionType() ? t.getTypes() : [t];
		if (!choices.length || !choices.every(isStringLiteralType))
			return false;
		for (const choice of choices) {
			connect(row, choice.value);
			for (const part of row.isUnionType() ? row.getTypes() : [row]) {
				const f = property(part, choice.value);
				if (f) f.blocked = true;
			}
		}
		return true;
	}
	function keyLoop(node: Node) {
		if (
			!isForOfStatement(node) ||
			!isVariableDeclarationList(node.initializer) ||
			!(node.initializer.flags & NodeFlags.Const) ||
			!isAsExpression(node.expression) ||
			!isTypeReferenceNode(node.expression.type) ||
			!isIdentifier(node.expression.type.typeName) ||
			node.expression.type.typeName.text !== 'const'
		)
			return;
		const binding = node.initializer.declarations[0];
		const list = node.expression.expression;
		if (
			!binding ||
			binding.type ||
			!isIdentifier(binding.name) ||
			!isArrayLiteralExpression(list) ||
			!list.elements.every(isStringLiteral)
		)
			return;
		const name = binding.name;
		const symbol = checker.getSymbolAtLocation(name);
		if (!symbol) return;
		const sites = new Map<Node, Type>();
		let observable = false;
		function inspect(n: Node) {
			if (isIdentifier(n)) {
				if (n.text === 'eval') observable = true;
				if (n.text === name.text) {
					const parent = n.parent;
					if (isShorthandPropertyAssignment(parent))
						observable = true;
					else if (checker.getSymbolAtLocation(n) === symbol) {
						if (
							isElementAccessExpression(parent) &&
							parent.argumentExpression === n
						)
							sites.set(
								parent,
								checker.getTypeAtLocation(parent.expression)
							);
						else observable = true;
					}
				}
			}
			n.forEachChild(inspect);
		}
		inspect(node.statement);
		if (!sites.size) return;
		for (const key of list.elements) {
			const group = new Set(
				[...sites.values()].map(t => property(t, key.text))
			);
			for (const f of group) {
				if (!f) continue;
				if (observable || group.size !== 1) f.blocked = true;
				else {
					f.sites.add(key);
					for (const t of sites.values()) reserve(f, t);
				}
			}
		}
		for (const site of sites.keys()) loopIndices.add(site);
	}
	// JSON encodes a vector by index. Its elements have no named
	// properties whose spelling could vary between snapshots.
	function comparisonValue(type: Type): boolean {
		function scalar(t: Type) {
			return !!(
				t.flags &
				(TypeFlags.NumberLike |
					TypeFlags.StringLike |
					TypeFlags.BooleanLike)
			);
		}
		if (scalar(type)) return true;
		if (
			!type.isTypeReference() ||
			(!checker.isTupleType(type) && !checker.isArrayType(type))
		)
			return false;
		return checker.getTypeArguments(type).every(scalar);
	}
	// Follow the serialized value through local bindings in both directions.
	// Equality is invariant under a consistent key permutation if the only
	// producers are this call and sentinels outside the JSON output range.
	function comparisonOnly(call: Node) {
		const src = call.getSourceFile();
		const bindings = new Set<Identifier>();
		let compared = false;
		function track(node: Node): boolean {
			if (
				node === call ||
				node.kind === SyntaxKind.NullKeyword ||
				(isStringLiteral(node) && !node.text)
			)
				return true;
			if (!isIdentifier(node)) return false;
			const decl = single(node);
			if (
				!decl ||
				!isVariableDeclaration(decl) ||
				!isIdentifier(decl.name) ||
				decl.getSourceFile() !== src ||
				!isVariableDeclarationList(decl.parent) ||
				!(decl.parent.flags & (NodeFlags.Const | NodeFlags.Let)) ||
				!isVariableStatement(decl.parent.parent) ||
				decl.parent.parent.parent.kind !== SyntaxKind.Block
			)
				return false;
			bindings.add(decl.name);
			return true;
		}
		function accepts(use: Node) {
			const p = use.parent;
			if (isVariableDeclaration(p) && p.initializer === use)
				return track(p.name);
			if (!isBinaryExpression(p)) return false;
			const other = p.left === use ? p.right : p.left;
			switch (p.operatorToken.kind) {
				case SyntaxKind.EqualsEqualsEqualsToken:
				case SyntaxKind.ExclamationEqualsEqualsToken:
					compared = true;
					return track(other);
				case SyntaxKind.EqualsToken:
					return (
						p.parent.kind === SyntaxKind.ExpressionStatement &&
						track(other)
					);
				default:
					return false;
			}
		}
		if (!accepts(call)) return false;
		// Iterating a Set visits new aliases, including cycles, exactly once.
		for (const id of bindings) {
			const decl = id.parent;
			if (
				!isVariableDeclaration(decl) ||
				(decl.initializer && !track(decl.initializer))
			)
				return false;
			function invalid(n: Node): boolean {
				if (isIdentifier(n) && n.text === 'eval') return true;
				if (isIdentifier(n) && n !== id && n.text === id.text) {
					const binding = isShorthandPropertyAssignment(n.parent)
						? checker
								.getShorthandAssignmentValueSymbol(n.parent)
								?.declarations?.[0]?.resolve()
						: single(n);
					if (!binding || (binding === decl && !accepts(n)))
						return true;
				}
				return !!n.forEachChild(c => invalid(c) || undefined);
			}
			if (invalid(src)) return false;
		}
		return compared;
	}
	// An array literal with checked local rows has no prior identity or
	// outside producer. An assertion over an existing value can hide one.
	function literalArrayAssertion(expr: Expression, type: Type) {
		if (
			!isArrayLiteralExpression(expr) ||
			!checker.isArrayType(type) ||
			!type.isTypeReference()
		)
			return false;
		const row = checker.getTypeArguments(type)[0];
		if (!row || !owners.has(row)) return false;
		return expr.elements.every(
			item =>
				isObjectLiteralExpression(item) &&
				checker.getContextualType(item) === row &&
				item.properties.every(
					p =>
						(isPropertyAssignment(p) ||
							isShorthandPropertyAssignment(p)) &&
						isIdentifier(p.name) &&
						!!checker.getPropertyOfType(row, p.name.text)
				) &&
				checker.isTypeAssignableTo(checker.getTypeAtLocation(item), row)
		);
	}
	// Follow a deferred client loader through the router's identity-preserving
	// Await resolution. Never change the loader keys or the component props.
	// Only the arguments at the component's direct calls are private.
	function onlyUses(
		key: Identifier,
		test: (id: Identifier) => boolean,
		scope: Node = key.getSourceFile()
	) {
		let count = 0,
			valid = true;
		function scan(n: Node) {
			if (!valid) return;
			if (isIdentifier(n) && n !== key && n.text === key.text) {
				const p = n.parent;
				const sym = isShorthandPropertyAssignment(p)
					? checker.getShorthandAssignmentValueSymbol(p)
					: p.kind === SyntaxKind.ExportSpecifier
						? checker.getExportSpecifierLocalTargetSymbol(p)
						: checker.getSymbolAtLocation(n);
				if (sym?.declarations?.some(d => d.resolve() === key.parent)) {
					count++;
					valid = test(n);
				}
			}
			n.forEachChild(scan);
		}
		scan(scope);
		return valid && count > 0;
	}
	function routerBinding(id: Identifier, api: string) {
		const item = single(id);
		if (
			!item ||
			!isImportSpecifier(item) ||
			(item.propertyName ?? item.name).text !== api
		)
			return false;
		const stmt = item.parent.parent.parent;
		return (
			isImportDeclaration(stmt) &&
			isStringLiteral(stmt.moduleSpecifier) &&
			/^(react-router|react-router-dom|@remix-run\/react)$/.test(
				stmt.moduleSpecifier.text
			)
		);
	}
	const deferred = new Map<Node, Set<Identifier>>();
	function soleComponentUse(
		target: Node,
		tagName: Identifier,
		others?: ReadonlySet<Identifier>,
		explicit?: Set<string>
	) {
		if (!isFunctionDeclaration(target)) return false;
		// Another tag or an indirect invocation may supply a different
		// implementation even when its declared signature is identical.
		if (
			!target.name ||
			opaqueExport(target.getSourceFile(), target.name.text) ||
			target.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
			single(target.name) !== target
		)
			return false;
		const aliases = new Set([target.name.text]);
		const symbol = checker.getSymbolAtLocation(target.name);
		for (const alias of aliases)
			for (const use of refs.get(alias) ?? []) {
				if (use === target.name || use === tagName || others?.has(use))
					continue;
				const parent = use.parent;
				let ref = isShorthandPropertyAssignment(parent)
					? checker.getShorthandAssignmentValueSymbol(parent)
					: parent.kind === SyntaxKind.ExportSpecifier
						? checker.getExportSpecifierLocalTargetSymbol(parent)
						: checker.getSymbolAtLocation(use);
				if (ref && ref.flags & SymbolFlags.Alias)
					ref = checker.getAliasedSymbol(ref);
				if (ref !== symbol) continue;
				// Other JSX callers with explicit attributes cannot populate
				// the remaining columns. Reserve every supplied key, including
				// overrides, and reject a spread from an independent producer.
				if (
					explicit &&
					isJsxClosingElement(parent) &&
					parent.tagName === use
				)
					continue;
				if (
					explicit &&
					(isJsxSelfClosingElement(parent) ||
						isJsxOpeningElement(parent)) &&
					parent.tagName === use
				) {
					for (const attr of parent.attributes.properties) {
						if (!isJsxAttribute(attr) || !isIdentifier(attr.name))
							return false;
						explicit.add(attr.name.text);
					}
					continue;
				}
				if (!isImportSpecifier(parent)) return false;
				aliases.add(parent.name.text);
			}
		return true;
	}
	// The loader envelope and the resolved object occupy separate
	// namespaces. Accumulate sites tentatively until every consumer of
	// the factory and every Await child agrees about the projection.
	type LazyLayout = {
		valid: boolean;
		fields: Set<Key>;
		envelopes: Map<Identifier, Set<Key>>;
	};
	const lazyLayouts = new Map<Key, LazyLayout>();
	function componentCalls(
		id: Identifier,
		member: string,
		fn: Node,
		plan: LazyLayout
	) {
		const spread = id.parent;
		if (
			!isJsxSpreadAttribute(spread) ||
			!isJsxSelfClosingElement(spread.parent.parent) ||
			spread.parent.parent.attributes.properties.length !== 1
		)
			return false;
		const tag = spread.parent.parent;
		if (!isIdentifier(tag.tagName)) return false;
		let sym = checker.getSymbolAtLocation(tag.tagName);
		if (sym && sym.flags & SymbolFlags.Alias)
			sym = checker.getAliasedSymbol(sym);
		const target = sym?.declarations?.[0]?.resolve();
		if (
			!target ||
			!isFunctionDeclaration(target) ||
			!target.body ||
			!local.has(target.getSourceFile()) ||
			/\barguments\b/.test(target.body.getText(target.getSourceFile()))
		)
			return false;
		if (!soleComponentUse(target, tag.tagName)) return false;
		const props = target.parameters[0]?.name;
		if (
			!props ||
			!isObjectBindingPattern(props) ||
			props.elements.some(p => p.dotDotDotToken)
		)
			return false;
		const binding = props.elements.find(p => {
			const key = p.propertyName ?? p.name;
			return key && isIdentifier(key) && key.text === member;
		});
		if (
			!binding?.name ||
			!isIdentifier(binding.name) ||
			binding.initializer
		)
			return false;
		const sites = new Set<Identifier>();
		const safe = onlyUses(binding.name, ref => {
			const p = ref.parent;
			if (p.kind === SyntaxKind.TypeQuery || identityInputs.has(p))
				return true;
			if (
				!isCallExpression(p) ||
				p.expression !== ref ||
				checker.getResolvedSignature(p).declaration?.resolve() !== fn
			)
				return false;
			sites.add(ref);
			return true;
		});
		if (!safe || !sites.size) return false;
		const type = target.parameters[0]?.type;
		const key = binding.propertyName ?? binding.name;
		if (
			!consumed.automatic.has(id.getSourceFile()) ||
			!type ||
			!isTypeLiteralNode(type) ||
			!isIdentifier(key) ||
			target.parameters.length !== 1 ||
			target.parameters[0]?.initializer
		)
			plan.valid = false;
		else {
			const declaration = type.members.find(
				n =>
					isPropertySignatureDeclaration(n) &&
					isIdentifier(n.name) &&
					n.name.text === member
			);
			if (
				!declaration ||
				!isPropertySignatureDeclaration(declaration) ||
				!isIdentifier(declaration.name)
			)
				plan.valid = false;
			else {
				plan.fields.add(declaration.name);
				plan.fields.add(key);
			}
		}
		const uses = deferred.get(fn) ?? new Set<Identifier>();
		for (const ref of sites) uses.add(ref);
		deferred.set(fn, uses);
		return true;
	}
	function resolvedByAwait(
		id: Identifier,
		member: string,
		fn: Node,
		plan: LazyLayout
	) {
		const attr = id.parent.parent;
		if (
			!isJsxExpression(id.parent) ||
			!isJsxAttribute(attr) ||
			!isIdentifier(attr.name) ||
			attr.name.text !== 'resolve'
		)
			return false;
		const tag = attr.parent.parent;
		if (
			!isJsxOpeningElement(tag) ||
			!isIdentifier(tag.tagName) ||
			!routerBinding(tag.tagName, 'Await') ||
			!isJsxElement(tag.parent) ||
			tag.attributes.properties.length !== 1
		)
			return false;
		const children = tag.parent.children.filter(
			n => n.kind !== SyntaxKind.JsxText
		);
		const child = children[0];
		if (
			children.length !== 1 ||
			!child ||
			!isJsxExpression(child) ||
			!child.expression ||
			!isArrowFunction(child.expression)
		)
			return false;
		const input = child.expression.parameters[0];
		return (
			!!input &&
			isIdentifier(input.name) &&
			!input.initializer &&
			!input.dotDotDotToken &&
			onlyUses(input.name, ref => componentCalls(ref, member, fn, plan))
		);
	}
	function fromClientLoader(
		id: Identifier,
		member: string,
		fn: Node,
		plan: LazyLayout
	) {
		const prop = id.parent.parent;
		if (
			!isCallExpression(id.parent) ||
			id.parent.expression !== id ||
			!isPropertyAssignment(prop) ||
			!isIdentifier(prop.name) ||
			!isObjectLiteralExpression(prop.parent) ||
			prop.parent.properties.length !== 1 ||
			!isReturnStatement(prop.parent.parent)
		)
			return false;
		const loader = prop.parent.parent.parent.parent;
		return closedLoaderReads(loader, name => {
			if (!isObjectBindingPattern(name) || name.elements.length !== 1)
				return false;
			const slot = name.elements[0];
			if (
				!slot ||
				!slot.name ||
				!isIdentifier(slot.name) ||
				slot.initializer ||
				slot.dotDotDotToken
			)
				return false;
			const key = slot.propertyName ?? slot.name;
			if (
				!isIdentifier(key) ||
				!isIdentifier(prop.name) ||
				key.text !== prop.name.text
			)
				return false;

			const sites =
				plan.envelopes.get(prop.name) ?? new Set<Key>([prop.name]);
			sites.add(key);
			plan.envelopes.set(prop.name, sites);
			return onlyUses(
				slot.name,
				use =>
					use.parent.kind === SyntaxKind.TypeQuery ||
					resolvedByAwait(use, member, fn, plan)
			);
		});
	}
	// Client-only data can be passed straight to a local component. Keep
	// React prop names stable, and verify each payload slot reaches the
	// same declared type in the component before closing the nested rows.
	function localSpread(
		use: Identifier,
		row: Type,
		shared?: Set<Node>,
		siblingTags?: Set<Identifier>
	) {
		const spread = use.parent;
		if (
			!isJsxSpreadAttribute(spread) ||
			!isJsxSelfClosingElement(spread.parent.parent)
		)
			return false;
		const tag = spread.parent.parent;
		if (
			!isIdentifier(tag.tagName) ||
			tag.attributes.properties.some(
				p => p !== spread && !isJsxAttribute(p)
			)
		)
			return false;
		let symbol = checker.getSymbolAtLocation(tag.tagName);
		if (symbol && symbol.flags & SymbolFlags.Alias)
			symbol = checker.getAliasedSymbol(symbol);
		const fn =
			symbol?.declarations?.length === 1 &&
			symbol.declarations[0]?.resolve();
		if (
			!fn ||
			!isFunctionDeclaration(fn) ||
			!fn.body ||
			!local.has(fn.getSourceFile()) ||
			/\barguments\b/.test(fn.body.getText(fn.getSourceFile()))
		)
			return false;
		const param = fn.parameters[0];
		if (
			!param ||
			!param.type ||
			!isObjectBindingPattern(param.name) ||
			param.name.elements.some(e => e.dotDotDotToken)
		)
			return false;
		const view = checker.getTypeAtLocation(param.type);
		const keys = checker.getPropertiesOfType(row);
		const compatible =
			!!keys.length &&
			keys.every(prop => {
				const field = checker.getPropertyOfType(view, prop.name);
				return (
					!!field &&
					!/^(key|ref|children|__self|__source)$/.test(prop.name) &&
					checker.getTypeOfSymbol(field) ===
						checker.getTypeOfSymbol(prop) &&
					!tag.attributes.properties.some(
						p =>
							isJsxAttribute(p) &&
							isIdentifier(p.name) &&
							p.name.text === prop.name
					)
				);
			});
		if (
			compatible &&
			shared &&
			soleComponentUse(fn, tag.tagName, siblingTags) &&
			!param.initializer &&
			!fn.typeParameters?.length &&
			fn.parameters.length === 1
		) {
			// Intersection props may add attributes outside the payload.
			// The reader and writer must share actual field declarations,
			// not just two structurally compatible property types.
			for (const prop of keys) {
				const f = property(row, prop.name);
				if (!f || property(view, prop.name) !== f) return true;
				reserve(f, view);
				for (const a of tag.attributes.properties)
					if (isJsxAttribute(a) && isIdentifier(a.name))
						f.occupied.add(a.name.text);
			}
			shared.add(spread);
		}
		return compatible;
	}
	// Two routes may pass the exact same local payload to one
	// component. Collect only tags backed by the same loader factory
	// and row declaration. Other callers must still veto the rewrite.
	const relatedViews = new Map<Node, Map<Type, Set<Identifier>>>();
	function loaderViews(factory: Node, row: Type) {
		const byType =
			relatedViews.get(factory) ?? new Map<Type, Set<Identifier>>();
		relatedViews.set(factory, byType);
		const prior = byType.get(row);
		if (prior) return prior;
		const tags = new Set<Identifier>();
		byType.set(row, tags);
		for (const source of sources)
			for (const loader of source.statements) {
				if (
					!isFunctionDeclaration(loader) ||
					loader.name?.text !== 'clientLoader' ||
					!loader.body
				)
					continue;
				const ret = loader.body.statements[0];
				if (
					!ret ||
					!isReturnStatement(ret) ||
					!ret.expression ||
					!isCallExpression(ret.expression) ||
					checker
						.getResolvedSignature(ret.expression)
						.declaration?.resolve() !== factory
				)
					continue;
				const localTags = new Set<Identifier>();
				if (
					closedLoaderReads(
						loader,
						(binding, call) =>
							isIdentifier(binding) &&
							checker.getTypeAtLocation(call) === row &&
							onlyUses(binding, ref => {
								const attr = ref.parent;
								if (
									!isJsxSpreadAttribute(attr) ||
									!isJsxSelfClosingElement(
										attr.parent.parent
									) ||
									!isIdentifier(attr.parent.parent.tagName) ||
									!localSpread(ref, row)
								)
									return false;
								localTags.add(attr.parent.parent.tagName);
								return true;
							})
					)
				)
					for (const tag of localTags) tags.add(tag);
			}
		return tags;
	}
	function privatePayload(loader: Node, value: Expression) {
		if (
			!isFunctionDeclaration(loader) ||
			loader.name?.text !== 'clientLoader' ||
			!isCallExpression(value)
		)
			return false;
		const fn = checker.getResolvedSignature(value).declaration?.resolve();
		if (
			!fn ||
			!isFunctionDeclaration(fn) ||
			!fn.body ||
			!local.has(fn.getSourceFile())
		)
			return false;
		const result = checker.getTypeAtLocation(value);
		if (!result.isTypeReference() || result.getSymbol()?.name !== 'Promise')
			return false;
		const row = checker.getTypeArguments(result)[0];
		const shared = new Set<Node>();
		let complete = true;
		if (
			!row ||
			!closedLoaderReads(
				loader,
				(name, call) =>
					isIdentifier(name) &&
					checker.getTypeAtLocation(call) === row &&
					onlyUses(name, id => {
						if (!localSpread(id, row, shared, loaderViews(fn, row)))
							return false;
						if (!shared.has(id.parent)) complete = false;
						return true;
					})
			)
		)
			return false;
		if (complete && shared.size) {
			for (const spread of shared) literalProps.add(spread);
		} else protect(row);
		return true;
	}
	function closedLoaderReads(
		loader: Node,
		accept: (name: Node, call: CallExpression) => boolean
	) {
		if (
			!isFunctionDeclaration(loader) ||
			!closedMatches ||
			loader.name?.text !== 'clientLoader' ||
			!onlyUses(
				loader.name,
				ref => ref.parent.kind === SyntaxKind.TypeQuery
			) ||
			!loader.body ||
			loader.body.statements.length !== 1
		)
			return false;
		const src = loader.getSourceFile();
		// A cross-route reader has to explicitly select a different loader.
		for (const source of sources)
			for (const stmt of source.statements) {
				if (
					!isImportDeclaration(stmt) ||
					!isStringLiteral(stmt.moduleSpecifier) ||
					!/^(react-router|react-router-dom|@remix-run\/react)$/.test(
						stmt.moduleSpecifier.text
					)
				)
					continue;
				const imports = stmt.importClause?.namedBindings;
				if (!imports || !isNamedImports(imports)) return false;
				for (const item of imports.elements)
					if (
						!item.isTypeOnly &&
						(item.propertyName ?? item.name).text ===
							'useRouteLoaderData' &&
						!onlyUses(item.name, ref => {
							const call = ref.parent;
							if (
								!isCallExpression(call) ||
								call.expression !== ref ||
								!call.arguments[0] ||
								!isStringLiteral(call.arguments[0])
							)
								return false;
							const arg = call.typeArguments?.[0];
							if (!arg) return false;
							const signatures = checker.getSignaturesOfType(
								checker.getTypeAtLocation(arg),
								SignatureKind.Call
							);
							const other =
								signatures.length === 1 &&
								signatures[0]?.declaration?.resolve();
							return (
								!!other &&
								isFunctionDeclaration(other) &&
								other.name?.text === 'loader' &&
								other.getSourceFile() !== src
							);
						})
					)
						return false;
			}
		let matched = false;
		for (const stmt of src.statements) {
			if (!isImportDeclaration(stmt)) continue;
			const bindings = stmt.importClause?.namedBindings;
			if (!bindings || !isNamedImports(bindings)) continue;
			for (const entry of bindings.elements) {
				if (!routerBinding(entry.name, 'useLoaderData')) continue;
				if (
					!onlyUses(entry.name, ref => {
						const call = ref.parent;
						if (!isCallExpression(call) || call.expression !== ref)
							return false;
						const data = call.parent;
						if (
							!isVariableDeclaration(data) ||
							!(data.parent.flags & NodeFlags.Const) ||
							data.initializer !== call ||
							!isVariableStatement(data.parent.parent) ||
							data.parent.parent.modifiers?.length
						)
							return false;
						matched = true;
						return accept(data.name, call);
					})
				)
					return false;
			}
		}
		return matched;
	}
	function lazyParameterCalls(binding: Node, fn: Node) {
		if (
			!isBindingElement(binding) ||
			!binding.name ||
			!isIdentifier(binding.name)
		)
			return false;
		return onlyUses(binding.name, id => {
			const p = id.parent;
			if (isCallExpression(p) && p.expression === id)
				return (
					checker.getResolvedSignature(p).declaration?.resolve() ===
					fn
				);
			if (
				!isShorthandPropertyAssignment(p) ||
				!isObjectLiteralExpression(p.parent) ||
				!isReturnStatement(p.parent.parent)
			)
				return false;
			const prepare = p.parent.parent.parent.parent;
			if (
				!isFunctionDeclaration(prepare) ||
				!prepare.name ||
				prepare.modifiers?.some(
					m => m.kind === SyntaxKind.ExportKeyword
				)
			)
				return false;
			const plan: LazyLayout = {
				valid: true,
				fields: new Set([id]),
				envelopes: new Map(),
			};
			const closed = onlyUses(prepare.name, ref =>
				fromClientLoader(ref, id.text, fn, plan)
			);
			if (closed) {
				calledFactoryFields.set(p, fn);
				function another(n: Node): boolean {
					if (isFunctionLikeDeclaration(n)) return false;
					if (isReturnStatement(n)) return n !== p.parent.parent;
					return !!n.forEachChild(
						child => another(child) || undefined
					);
				}
				if (
					prepare.body &&
					!prepare.type &&
					!another(prepare.body) &&
					plan.valid &&
					plan.fields.size > 1 &&
					plan.envelopes.size
				)
					lazyLayouts.set(id, plan);
			}
			return closed;
		});
	}
	// For a Church-encoded product the callback result can be a private
	// record. A generic result signature alone does not rule out inspection
	// inside the product. Validate the implementations before forwarding.
	const selectors = new Map<Node, Set<CallExpression>>();
	const selectorSources: Expression[] = [];
	function selectorResult(call: CallExpression, decl: Node, target: Type) {
		const cb = call.arguments[0];
		if (
			!isFunctionTypeNode(decl) ||
			!isTypeAliasDeclaration(decl.parent) ||
			!local.has(decl.getSourceFile()) ||
			decl.parent.typeParameters?.length ||
			decl.typeParameters?.length !== 1 ||
			decl.parameters.length !== 1 ||
			!isIdentifier(call.expression) ||
			!cb ||
			call.arguments.length !== 1 ||
			!isArrowFunction(cb) ||
			!owners.has(target)
		)
			return false;
		const result = decl.typeParameters[0]!,
			param = decl.parameters[0]!.type;
		if (
			!param ||
			!isFunctionTypeNode(param) ||
			!isTypeReferenceNode(decl.type) ||
			single(decl.type.typeName) !== result ||
			!isTypeReferenceNode(param.type) ||
			single(param.type.typeName) !== result
		)
			return false;
		const calls = selectors.get(decl.parent) ?? new Set<CallExpression>();
		calls.add(call);
		selectors.set(decl.parent, calls);
		return true;
	}
	function verifySelectors(external: Iterable<Node>) {
		if (!selectors.size) return;
		const valid = new Set<Node>(),
			invalid = new Set<Node>();
		function underlying(t: Type): Type {
			if (checker.isArrayType(t) && t.isTypeReference()) {
				const [element] = checker.getTypeArguments(t);
				if (element && element !== t) return element;
			}
			return t;
		}
		function kind(type: Type) {
			return underlying(type)
				.getAliasSymbol()
				?.declarations?.[0]?.resolve();
		}
		// Reading a checked index can add undefined before a non-null
		// assertion. An empty tuple contributes no callback implementation.
		function compatibleSource(type: Type, alias: Node): boolean {
			if (type.isUnionType())
				return type.getTypes().every(t => compatibleSource(t, alias));
			if (
				checker.isTupleType(type) &&
				type.isTypeReference() &&
				checker.getTypeArguments(type).length === 0
			)
				return true;
			return (
				!!(underlying(type).flags & TypeFlags.Never) ||
				kind(type) === alias
			);
		}
		for (const param of external) {
			const alias = kind(checker.getTypeAtLocation(param));
			if (alias) invalid.add(alias);
		}
		for (const expr of new Set([...lookups, ...selectorSources])) {
			const inferred = checker.getContextualType(expr);
			const type = isAsExpression(expr)
				? checker.getTypeAtLocation(expr)
				: inferred;
			if (!type) continue;
			const alias = kind(type);
			if (!alias || !selectors.has(alias)) continue;
			if (isCallExpression(expr)) {
				const fn = checker
					.getResolvedSignature(expr)
					.declaration?.resolve();
				if (
					!fn ||
					(!local.has(fn.getSourceFile()) &&
						!(
							checker.isArrayType(type) &&
							/lib\..*\.d\.ts$/.test(fn.getSourceFile().fileName)
						))
				)
					invalid.add(alias);
			}
			if (isArrowFunction(expr)) {
				const reader = expr.parameters[0];
				if (
					expr.parameters.length === 1 &&
					reader &&
					isIdentifier(reader.name) &&
					!reader.initializer &&
					!reader.dotDotDotToken &&
					isCallExpression(expr.body) &&
					isIdentifier(expr.body.expression) &&
					single(expr.body.expression) === reader &&
					onlyUses(
						reader.name,
						id =>
							isCallExpression(expr.body) &&
							id === expr.body.expression
					)
				)
					valid.add(alias);
				else invalid.add(alias);
			} else if (
				isFunctionExpression(expr) ||
				isAsExpression(expr) ||
				!compatibleSource(
					isNonNullExpression(expr.parent)
						? checker.getNonNullableType(
								checker.getTypeAtLocation(expr)
							)
						: checker.getTypeAtLocation(expr),
					alias
				)
			)
				invalid.add(alias);
		}
		for (const [alias, calls] of selectors) {
			if (!valid.has(alias) || invalid.has(alias)) continue;
			for (const visit of calls) {
				const cb = visit.arguments[0]!;
				const sig = checker.getSignaturesOfType(
					checker.getTypeAtLocation(cb),
					SignatureKind.Call
				);
				if (sig.length !== 1) continue;
				const actual = checker.getReturnTypeOfSignature(sig[0]!),
					target = contextualCalls.get(visit)!;
				if (actual !== checker.getTypeAtLocation(visit)) continue;
				adopt(actual, target);
				contextualCalls.delete(visit);
			}
		}
	}
	// Resolving a native promise with a non-thenable forwards the same
	// object to await. A captured resolver is safe only when every use
	// directly supplies a value of the declared local record type.
	const settlementCalls = new Set<Node>();
	function localResolution(node: Expression, decl: Node) {
		if (
			!isNewExpression(node) ||
			!isIdentifier(node.expression) ||
			node.expression.text !== 'Promise' ||
			!isInterfaceDeclaration(decl.parent) ||
			decl.parent.name.text !== 'PromiseConstructor' ||
			!/lib\..*\.d\.ts$/.test(decl.getSourceFile().fileName) ||
			node.arguments?.length !== 1 ||
			!isReturnStatement(node.parent)
		)
			return false;
		const executor = node.arguments[0]!;
		if (
			!isArrowFunction(executor) ||
			executor.parameters.some(p => p.initializer || p.dotDotDotToken)
		)
			return false;
		const resolve = executor.parameters[0]?.name;
		if (!resolve || !isIdentifier(resolve)) return false;
		const type = checker.getTypeAtLocation(node);
		if (
			!type.isTypeReference() ||
			type.getSymbol()?.name !== 'Promise' ||
			checker.getContextualType(node) !== type
		)
			return false;
		const [row] = checker.getTypeArguments(type);
		if (
			!row ||
			!owners.has(row) ||
			checker.getPropertyOfType(row, 'then') ||
			checker.getIndexInfosOfType(row).length
		)
			return false;
		const settlements: Node[] = [];
		if (
			!onlyUses(resolve, id => {
				const call = id.parent;
				if (
					!isCallExpression(call) ||
					call.expression !== id ||
					call.arguments.length !== 1 ||
					isSpreadElement(call.arguments[0]!) ||
					checker.getTypeAtLocation(call.arguments[0]!) !== row
				)
					return false;
				settlements.push(call);
				return true;
			})
		)
			return false;
		for (const call of settlements) settlementCalls.add(call);
		return true;
	}
	function references(node: Node): void {
		if (
			isArrowFunction(node) ||
			isFunctionExpression(node) ||
			isAsExpression(node)
		)
			selectorSources.push(node);
		if (
			isBinaryExpression(node) &&
			node.operatorToken.kind === SyntaxKind.EqualsToken
		)
			selectorSources.push(node.right);
		if (isArrowFunction(node) && !isBlock(node.body))
			selectorSources.push(node.body);
		if (stateCalls.has(node) || settlementCalls.has(node)) {
			node.forEachChild(references);
			return;
		}
		// An implements clause is a structural input even without a
		// construction site. Class fields have their own runtime layout.
		if (isClassDeclaration(node) && node.name)
			for (const clause of node.heritageClauses ?? [])
				if (clause.token === SyntaxKind.ImplementsKeyword)
					for (const base of clause.types)
						adopt(
							checker.getTypeAtLocation(node.name),
							checker.getTypeAtLocation(base)
						);
		if (isForOfStatement(node)) keyLoop(node);
		// Preserve signatures reachable through a module boundary, even
		// when other callers of the same function are statically resolved.
		const reexport =
			isExportDeclaration(node) && !node.isTypeOnly ? node : undefined;
		const path =
			isCallExpression(node) &&
			node.expression.kind === SyntaxKind.ImportKeyword
				? node.arguments[0]
				: undefined;
		if (reexport || path) {
			const clause = reexport?.exportClause;
			const selected =
				clause?.kind === SyntaxKind.NamedExports
					? new Set(
							clause.elements
								.filter(e => !e.isTypeOnly)
								.map(e => e.name.text)
						)
					: undefined;
			const target = selected
				? node.getSourceFile()
				: (reexport?.moduleSpecifier ?? path);
			const module =
				target &&
				(selected || isStringLiteral(target)) &&
				checker.getSymbolAtLocation(target);
			if (module)
				for (const symbol of checker.getExportsOfModule(module)) {
					if (selected && !selected.has(symbol.name)) continue;
					const exported =
						symbol.flags & SymbolFlags.Alias
							? checker.getAliasedSymbol(symbol)
							: symbol;
					const hook = () =>
						routeExport(
							symbol.name,
							checker,
							exported.declarations?.[0]?.resolve()
						);
					if (
						selected &&
						!hook() &&
						consumed.get(node.getSourceFile())?.has(symbol.name)
					)
						continue;
					// A static star forwards bindings without materializing a
					// namespace. Only framework hooks acquire new implicit callers.
					// A dynamic import of the barrel is handled at the import site.
					if (
						reexport &&
						!clause &&
						(symbol.name === 'default' || !hook())
					)
						continue;

					if (
						reexport &&
						!exported.declarations?.some(d => {
							const source = d.resolve()?.getSourceFile();
							return source && local.has(source);
						})
					)
						continue;
					if (
						reexport &&
						symbol.name === 'handle' &&
						handleExports.has(exported)
					)
						continue;
					const selectedFunctions = path && namedLazy.get(node);
					const privateInput =
						selectedFunctions &&
						[...selectedFunctions].every(
							([binding, target]) =>
								!exported.declarations?.some(
									d => d.resolve() === target
								) || directLazy.has(binding)
						);
					if (
						privateInput &&
						exported.declarations?.some(d => {
							const fn = d.resolve();
							return (
								fn &&
								privateFactories.has(fn) &&
								inferredReturns.has(fn)
							);
						})
					)
						continue;
					const type = checker.getTypeOfSymbol(exported);
					protect(type, true);
					for (const sig of checker.getSignaturesOfType(
						type,
						SignatureKind.Call
					)) {
						if (!privateInput)
							for (const param of sig.getParameters())
								protect(checker.getTypeOfSymbol(param), true);
						protect(checker.getReturnTypeOfSignature(sig), true);
					}
				}
		}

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
			if (isStringLiteral(key)) {
				if (isBinaryExpression(node)) connect(t, key.text);
				use(t, key);
			} else if (
				!loopIndices.has(node) &&
				!finiteIndex(key, t) &&
				!(
					key.kind === SyntaxKind.NumericLiteral &&
					t.isIntersectionType() &&
					t.getTypes().some(part => checker.isTupleType(part))
				)
			)
				protect(t);
		}
		if (
			isBinaryExpression(node) &&
			node.operatorToken.kind === SyntaxKind.EqualsToken &&
			(isPropertyAccessExpression(node.left) ||
				isElementAccessExpression(node.left)) &&
			!slotWrites.has(node) &&
			checker.getTypeAtLocation(node.left).flags &
				(TypeFlags.Any | TypeFlags.Unknown)
		) {
			protect(checker.getTypeAtLocation(node.right), true);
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
		if (
			isJsxSpreadAttribute(node) &&
			!outletSpreads.has(node) &&
			!literalProps.has(node)
		) {
			const row = checker.getTypeAtLocation(node.expression);
			// A verified state setter can feed the same declared fields
			// directly to an intersection props type. Reserve every explicit
			// sibling before allocating names for the state.
			const binding =
				isIdentifier(node.expression) && single(node.expression);
			const shared =
				binding && stateBindings.has(binding)
					? new Set<Node>()
					: undefined;
			const compatible =
				isIdentifier(node.expression) &&
				localSpread(node.expression, row, shared);
			if (!shared?.has(node)) protect(row, !compatible);
		}
		if (isForInStatement(node))
			protect(checker.getTypeAtLocation(node.expression));
		if (
			isJsxAttribute(node) &&
			!localAttributes.has(node.name) &&
			isIdentifier(node.name) &&
			keys.has(node.name.text)
		) {
			const t = checker.getTypeAtLocation(node.parent);
			if (t) protect(t);
		}
		if (
			isAsExpression(node) &&
			!handleViews.has(node) &&
			// An identity assertion cannot introduce a different property layout.
			checker.getTypeAtLocation(node.expression) !==
				checker.getTypeAtLocation(node) &&
			!literalArrayAssertion(
				node.expression,
				checker.getTypeAtLocation(node)
			) &&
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
					if (
						mapped.size &&
						isFunctionDeclaration(p) &&
						p.modifiers?.some(
							m => m.kind === SyntaxKind.ExportKeyword
						)
					)
						publicOutputs.add(
							checker.getTypeAtLocation(node.expression)
						);
					if (
						(route(p) || route(p.parent)) &&
						!privatePayload(p, node.expression)
					)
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
			// An overload selects a call signature, not a second runtime
			// implementation. Follow the actual local body only when its
			// parameter type retains each supplied object as an exact arm.
			let decl = checker
				.getResolvedSignature(node)
				.declaration?.resolve();
			if (
				decl &&
				isCallExpression(node) &&
				isFunctionDeclaration(decl) &&
				!decl.body &&
				decl.name &&
				local.has(decl.getSourceFile()) &&
				!node.arguments.some(isSpreadElement)
			) {
				const refs = checker.getSymbolAtLocation(
					decl.name
				)?.declarations;
				const bodies = refs
					?.map(d => d.resolve())
					.filter(d => d && isFunctionDeclaration(d) && d.body);
				const body = bodies?.length === 1 && bodies[0];
				if (
					body &&
					isFunctionDeclaration(body) &&
					local.has(body.getSourceFile()) &&
					(consumed.namespaceCalls.get(node) === body ||
						isIdentifier(node.expression)) &&
					node.arguments.every((arg, i) => {
						const p = body.parameters[i];
						if (
							!p ||
							p.dotDotDotToken ||
							!isIdentifier(p.name) ||
							p.name.text === 'this'
						)
							return false;
						const input = checker.getTypeAtLocation(arg);
						const t = checker.getTypeAtLocation(p);
						return (
							t === input ||
							(t.isUnionType() &&
								(input.isUnionType()
									? input.getTypes()
									: [input]
								).every(part =>
									t.getTypes().some(arm => {
										if (arm === part) return true;
										// Type arguments can specialize a shared declaration.
										// Structural compatibility alone does not identify
										// the implementing fields.
										if (
											!part.isTypeReference() ||
											!arm.isTypeReference() ||
											!part.getSymbol() ||
											part.getSymbol() !==
												arm.getSymbol() ||
											!checker.isTypeAssignableTo(
												part,
												arm
											)
										)
											return false;
										return !!part
											.getSymbol()
											?.declarations?.every(d => {
												const decl = d.resolve();
												return (
													!!decl &&
													local.has(
														decl.getSourceFile()
													) &&
													(isInterfaceDeclaration(
														decl
													) ||
														isClassDeclaration(
															decl
														))
												);
											});
									})
								))
						);
					})
				)
					decl = body;
				else if (body && isFunctionDeclaration(body)) {
					// An erased argument can select the scalar overload even
					// when the implementation will receive a JSON record.
					// Its shape is absent from the selected signature.
					for (const [i, arg] of node.arguments.entries()) {
						const param = body.parameters[i];
						if (!param) continue;
						const raw = checker.getTypeAtLocation(arg);
						if (raw.flags & (TypeFlags.Any | TypeFlags.Unknown))
							protect(checker.getTypeAtLocation(param), true);
					}
				}
			}
			if (
				mapped.size &&
				decl &&
				isCallExpression(node) &&
				local.has(decl.getSourceFile())
			) {
				if (
					isFunctionDeclaration(decl) &&
					decl.typeParameters?.length &&
					decl.body
				) {
					const sites = instantiations.get(decl) ?? [];
					sites.push(node);
					instantiations.set(decl, sites);
				}
				if (
					isFunctionTypeNode(decl) &&
					isParameterDeclaration(decl.parent) &&
					isFunctionDeclaration(decl.parent.parent) &&
					decl.parent.parent.typeParameters?.length &&
					isIdentifier(node.expression) &&
					single(node.expression) === decl.parent
				) {
					const set =
						selectorInputs.get(decl.parent) ?? new Set<Type>();
					for (const a of node.arguments)
						set.add(checker.getTypeAtLocation(a));
					selectorInputs.set(decl.parent, set);
				}
			}
			if (
				!decl ||
				!local.has(decl.getSourceFile()) ||
				!('body' in decl && decl.body)
			) {
				const path = decl?.getSourceFile().fileName ?? '';
				if (
					decl &&
					isNewExpression(node) &&
					localResolution(node, decl)
				) {
					node.forEachChild(references);
					return;
				}
				// Built-in primitive conversion can call Symbol.toPrimitive, valueOf
				// and toString. The mangler reserves those protocol names. No other
				// user key is read by the intrinsic.
				if (
					decl &&
					/lib\..*\.d\.ts$/.test(path) &&
					isInterfaceDeclaration(decl.parent) &&
					isCallExpression(node) &&
					isIdentifier(node.expression) &&
					/^(String|Boolean|Number)$/.test(node.expression.text) &&
					decl.parent.name.text ===
						node.expression.text + 'Constructor' &&
					checker
						.getSymbolAtLocation(node.expression)
						?.declarations?.every(
							d => d.resolve()?.getSourceFile().isDeclarationFile
						)
				) {
					node.forEachChild(references);
					return;
				}

				if (
					decl &&
					/lib\..*\.d\.ts$/.test(path) &&
					isInterfaceDeclaration(decl.parent) &&
					decl.parent.name.text === 'JSON' &&
					isCallExpression(node) &&
					isPropertyAccessExpression(node.expression) &&
					node.expression.name.text === 'stringify' &&
					node.arguments.length === 1 &&
					!isSpreadElement(node.arguments[0]!) &&
					comparisonOnly(node)
				) {
					// Keep heterogeneous or open slots opaque. A fixed record
					// with primitive values has a stable layout per array slot.
					const input = node.arguments[0]!;
					const items =
						isArrayLiteralExpression(input) &&
						!input.elements.some(isSpreadElement)
							? input.elements
							: [input];
					for (const item of items) {
						const type = checker.getTypeAtLocation(item);
						if (
							!isObjectType(type) ||
							checker.getIndexInfosOfType(type).length ||
							checker
								.getPropertiesOfType(type)
								.some(
									p =>
										!identify(p) ||
										!comparisonValue(
											checker.getTypeOfSymbol(p)
										)
								)
						)
							protect(type, true);
					}
					node.forEachChild(references);
					return;
				}
				if (
					isCallExpression(node) &&
					isIdentifier(node.expression) &&
					node.arguments.length === 1 &&
					decl?.kind === SyntaxKind.FunctionType
				) {
					if (
						isPropertySignatureDeclaration(decl.parent) &&
						jsxInput(
							node.expression,
							decl,
							checker.getTypeAtLocation(node.arguments[0]!)
						)
					) {
						node.forEachChild(references);
						return;
					}
					const state = callbackInput(decl);
					if (
						state &&
						callbackValue(
							node.arguments[0]!,
							checker.getNonNullableType(state),
							true
						)
					) {
						node.forEachChild(references);
						return;
					}
				}
				if (
					isCallExpression(node) &&
					decl?.kind === SyntaxKind.FunctionType
				)
					visitorInputs(node);
				const assign =
					decl &&
					/lib\..*\.d\.ts$/.test(path) &&
					isInterfaceDeclaration(decl.parent) &&
					decl.parent.name.text === 'ObjectConstructor' &&
					isCallExpression(node) &&
					isPropertyAccessExpression(node.expression) &&
					node.expression.name.text === 'assign' &&
					!node.arguments.some(isSpreadElement);
				// A tuple can carry named fields. When a factory returns it
				// directly, check the source and the declared result refer to
				// the same property declarations (including through Pick).
				if (
					assign &&
					isReturnStatement(node.parent) &&
					node.arguments.length === 2
				) {
					const dest = checker.getTypeAtLocation(node.arguments[0]!);
					const result = checker.getContextualType(node);
					if (
						checker.isTupleType(dest) &&
						result?.isIntersectionType() &&
						result.getTypes().includes(dest)
					) {
						const patch = checker.getTypeAtLocation(
							node.arguments[1]!
						);
						const props = checker.getPropertiesOfType(patch);
						if (
							props.length &&
							!checker.getIndexInfosOfType(patch).length &&
							props.every(p => {
								const f = identify(p);
								return (
									!!f &&
									!inferred.has(f) &&
									!checker.getPropertyOfType(dest, p.name) &&
									property(result, p.name) === f
								);
							})
						) {
							connect(result);
							node.forEachChild(references);
							return;
						}
					}
				}
				// Object.assign copies the same property names between rows.
				// A statement cannot leak the intersection result to a new reader.
				// Match complete rows by identity and link each literal patch
				// to those same declared fields, including optional overrides.
				if (
					assign &&
					node.parent.kind === SyntaxKind.ExpressionStatement &&
					node.arguments.length > 1
				) {
					const dest = checker.getTypeAtLocation(node.arguments[0]!);
					// Scalar copies can have a declared layout on one side
					// and a fresh anonymous layout on the other. Validate the
					// same keys, then propagate later observers in both directions.
					if (node.arguments.length === 2 && isObjectType(dest)) {
						const from = checker.getNonNullableType(
							checker.getTypeAtLocation(node.arguments[1]!)
						);
						const keys = checker.getPropertiesOfType(dest);
						const literal = (t: Type) => {
							const decl = t
								.getSymbol()
								?.declarations?.[0]?.resolve();
							return (
								!!decl &&
								isObjectLiteralExpression(decl) &&
								local.has(decl.getSourceFile()) &&
								decl.properties.every(m => {
									if (isSpreadAssignment(m))
										return (
											checker.getTypeAtLocation(
												m.expression
											) === (t === dest ? from : dest)
										);
									if (
										!isPropertyAssignment(m) &&
										!isShorthandPropertyAssignment(m)
									)
										return false;
									if (isIdentifier(m.name))
										return m.name.text !== '__proto__';
									if (
										m.name.kind !==
											SyntaxKind.ComputedPropertyName ||
										!('expression' in m.name)
									)
										return false;
									const key = m.name.expression;
									if (!isIdentifier(key)) return false;
									const binding = single(key);
									return (
										!!binding &&
										constantColumn(binding) &&
										finiteIndex(key, t)
									);
								})
							);
						};
						const declared = (t: Type) =>
							!checker.getIndexInfosOfType(t).length &&
							checker.getPropertiesOfType(t).every(p => {
								const d = p.declarations?.[0]?.resolve();
								return (
									d &&
									isPropertySignatureDeclaration(d) &&
									local.has(d.getSourceFile())
								);
							});
						if (
							isObjectType(from) &&
							keys.length &&
							keys.length ===
								checker.getPropertiesOfType(from).length &&
							((declared(from) &&
								(from === dest || literal(dest))) ||
								(declared(dest) && literal(from))) &&
							keys.every(k => {
								const input = checker.getPropertyOfType(
									from,
									k.name
								);
								return (
									input &&
									checker.getTypeOfSymbol(input) ===
										checker.getTypeOfSymbol(k) &&
									!!(
										checker.getTypeOfSymbol(k).flags &
										(TypeFlags.NumberLike |
											TypeFlags.BooleanLike |
											TypeFlags.StringLike)
									)
								);
							})
						) {
							if (from !== dest) {
								adopt(from, dest);
								adopt(dest, from);
							}
							node.forEachChild(references);
							return;
						}
					}
					if (
						owners.has(dest) &&
						!checker.getIndexInfosOfType(dest).length
					) {
						const patches: Type[] = [];
						const aligned = node.arguments.slice(1).every(arg => {
							const src = checker.getTypeAtLocation(arg);
							if (checker.getNonNullableType(src) === dest)
								return true;
							if (
								!isObjectLiteralExpression(arg) ||
								!arg.properties.every(p => {
									if (
										!isPropertyAssignment(p) ||
										!isIdentifier(p.name) ||
										p.name.text === '__proto__'
									)
										return false;
									const prop = checker.getPropertyOfType(
										dest,
										p.name.text
									);
									const value = checker.getTypeAtLocation(
										p.initializer
									);
									return (
										!!prop &&
										!!identify(prop) &&
										!!(
											value.flags &
											(TypeFlags.StringLike |
												TypeFlags.NumberLike |
												TypeFlags.BooleanLike |
												TypeFlags.Null |
												TypeFlags.Undefined)
										) &&
										checker.isTypeAssignableTo(
											value,
											checker.getTypeOfSymbol(prop)
										)
									);
								})
							)
								return false;
							patches.push(src);
							return true;
						});
						if (aligned) {
							for (const patch of patches) adopt(patch, dest);
							node.forEachChild(references);
							return;
						}
					}
				}

				// Promise.all on an array of native promises preserves the
				// fulfilled records. Check both sides of Awaited<T> so that
				// thenables and erased results stay opaque.
				if (
					decl &&
					/lib\..*\.d\.ts$/.test(path) &&
					isInterfaceDeclaration(decl.parent) &&
					decl.parent.name.text === 'PromiseConstructor' &&
					isCallExpression(node) &&
					isPropertyAccessExpression(node.expression) &&
					node.expression.name.text === 'all' &&
					node.arguments.length === 1 &&
					(isReturnStatement(node.parent) ||
						node.parent.kind === SyntaxKind.AwaitExpression)
				) {
					const arrayItem = (type: Type | undefined) =>
						type?.isTypeReference() && checker.isArrayType(type)
							? checker.getTypeArguments(type)[0]
							: undefined;
					const promised = (type: Type | undefined) =>
						type?.isTypeReference() &&
						type.getSymbol()?.name === 'Promise'
							? checker.getTypeArguments(type)[0]
							: undefined;
					const matches = (
						item: Type | undefined,
						result: Type | undefined
					) => {
						const input = promised(item);
						return (
							input &&
							isObjectType(input) &&
							input === result &&
							!checker.getPropertyOfType(input, 'then')
						);
					};
					const arg = node.arguments[0]!;
					const output = promised(checker.getTypeAtLocation(node));
					// A heterogeneous batch preserves each slot separately.
					// One opaque input must not expose unrelated siblings.
					if (
						isArrayLiteralExpression(arg) &&
						output?.isTypeReference() &&
						checker.isTupleType(output) &&
						!arg.elements.some(isSpreadElement)
					) {
						const items = checker.getTypeArguments(output);
						if (items.length === arg.elements.length) {
							for (const [i, element] of arg.elements.entries()) {
								const type = checker.getTypeAtLocation(element);
								if (!matches(type, items[i]))
									protect(type, true);
							}
							node.forEachChild(references);
							return;
						}
					}
					if (
						matches(
							arrayItem(checker.getTypeAtLocation(arg)),
							arrayItem(output)
						)
					) {
						node.forEachChild(references);
						return;
					}
				}
				// Enumerating a dictionary observes its own keys, not the
				// properties on its rows. For values(), require the inferred
				// array to retain every row's exact type so later consumers
				// still see the layout (the any[] overload loses that link).
				if (
					decl &&
					/lib\..*\.d\.ts$/.test(path) &&
					isInterfaceDeclaration(decl.parent) &&
					decl.parent.name.text === 'ObjectConstructor' &&
					isCallExpression(node) &&
					isPropertyAccessExpression(node.expression) &&
					node.arguments.length === 1 &&
					/^(keys|values)$/.test(node.expression.name.text)
				) {
					const arg = checker.getTypeAtLocation(node.arguments[0]!);
					const out = checker.getTypeAtLocation(node);
					const row =
						out.isTypeReference() &&
						checker.isArrayType(out) &&
						checker.getTypeArguments(out)[0];
					if (
						node.expression.name.text === 'keys' ||
						(row &&
							isObjectType(row) &&
							!arg.isUnionType() &&
							checker
								.getPropertiesOfType(arg)
								.every(
									p => checker.getTypeOfSymbol(p) === row
								) &&
							checker
								.getIndexInfosOfType(arg)
								.every(i => i.valueType === row))
					) {
						protect(arg);
						node.forEachChild(references);
						return;
					}
				}
				// A parameter can be typed as MapConstructor yet observe the
				// input rows. The group selector is the second argument.
				if (
					decl &&
					isInterfaceDeclaration(decl.parent) &&
					decl.parent.name.text === 'MapConstructor' &&
					isPropertyAccessExpression(node.expression) &&
					node.expression.name.text === 'groupBy'
				) {
					const binding = node.expression.expression,
						items = node.arguments?.[0],
						selector = node.arguments?.[1];
					if (
						items &&
						(!standardConstructor(binding, 'Map', checker) ||
							!selector ||
							!isArrowFunction(selector))
					)
						protectArgument(items);
				}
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
				// The Array overloads also accept an arbitrary list of
				// elements. A declaration alone cannot prove that the
				// supplied rows use the private layout of later writes.
				if (
					collection &&
					decl &&
					isInterfaceDeclaration(decl.parent) &&
					decl.parent.name.text === 'ArrayConstructor' &&
					(!isMethodSignatureDeclaration(decl) ||
						(isIdentifier(decl.name) && decl.name.text === 'of')) &&
					!emptyArrayConstruction(node, checker)
				) {
					protect(checker.getTypeAtLocation(node), true);
					for (const input of node.arguments ?? [])
						protectArgument(input);
				}
				// Collection methods can hand each row to a callback whose
				// implementation is outside this program, including Object.keys.
				const callback = node.arguments?.[0];
				if (
					collection &&
					callback &&
					isPropertyAccessExpression(node.expression) &&
					/^(map|flatMap|filter|forEach|find|findLast|findIndex|findLastIndex|some|every|sort|reduce|reduceRight|groupBy)$/.test(
						node.expression.name.text
					) &&
					!isArrowFunction(callback) &&
					!isFunctionExpression(callback)
				) {
					const signatures = checker.getSignaturesOfType(
						checker.getTypeAtLocation(callback),
						SignatureKind.Call
					);
					if (
						!signatures.length ||
						signatures.some(s => {
							const fn = s.declaration?.resolve();
							return (
								!fn ||
								!local.has(fn.getSourceFile()) ||
								!('body' in fn && fn.body)
							);
						})
					)
						protect(
							checker.getTypeAtLocation(
								node.expression.expression
							),
							true
						);
				}
				if (!collection) {
					// React forwards the exact props supplied by the local
					// component callers. Neither wrapper invents argument records.
					const wrapper =
						isCallExpression(node) &&
						(hookCalls.get(node) === 'useCallback' ||
							(hookCalls.get(node) === 'memo' &&
								memoComponent(node)));
					for (const arg of node.arguments ?? [])
						if (!identityInputs.has(arg) && !stateRows.has(arg)) {
							// Object.assign decorates its target without invoking it.
							// A subsequent escape of the result still exposes its signature.
							if (
								assign &&
								arg !== node.arguments?.[0] &&
								privateDecoration(node)
							) {
								// Copying a closed method table observes its keys. Only
								// the verified callers receive its return values.
								protect(checker.getTypeAtLocation(arg));
								continue;
							}
							if (
								!wrapper &&
								(!assign || arg !== node.arguments?.[0])
							)
								callableArgs.set(arg, node);
							if (
								isCallExpression(node) &&
								decl &&
								(isMethodSignatureDeclaration(decl) ||
									decl.kind === SyntaxKind.FunctionType) &&
								isPropertyAccessExpression(node.expression) &&
								(owners.has(checker.getTypeAtLocation(arg)) ||
									isObjectLiteralExpression(arg)) &&
								!node.arguments.some(isSpreadElement)
							)
								methodInputs.set(arg, node);
							else if (
								!(
									mapped.size &&
									decl &&
									isFunctionTypeNode(decl) &&
									selectorInputs
										.get(decl.parent)
										?.has(checker.getTypeAtLocation(arg)) &&
									checker.getTypeAtLocation(arg).flags &
										TypeFlags.TypeParameter
								)
							)
								protectArgument(arg);
						}
					const target = checker.getContextualType(node);
					// Contextual typing can widen a scalar call to the entire
					// element union. A primitive result cannot supply a record
					// or its keys. Continue checking the arguments separately.
					const scalar =
						TypeFlags.StringLike |
						TypeFlags.NumberLike |
						TypeFlags.BooleanLike;
					const primitiveArm =
						target?.isUnionType() &&
						target.getTypes().some(t => !!(t.flags & scalar)) &&
						!!(checker.getTypeAtLocation(node).flags & scalar);
					if (target && !primitiveArm && !spreads.has(node)) {
						if (
							isCallExpression(node) &&
							node.parent.kind === SyntaxKind.AwaitExpression &&
							isPropertyAccessExpression(node.expression) &&
							decl &&
							isMethodSignatureDeclaration(decl)
						) {
							const row = promiseRow(
								checker.getTypeAtLocation(node)
							);
							const out = checker.getTypeAtLocation(node.parent);
							if (
								row &&
								owners.has(row) &&
								out.isTypeReference() &&
								checker.isArrayType(out) &&
								checker.getTypeArguments(out)[0] === row
							)
								awaitedRows.set(node, row);
						}
						if (
							isCallExpression(node) &&
							decl?.kind === SyntaxKind.FunctionType &&
							(selectorResult(node, decl, target) ||
								checker.isArrayType(target) ||
								(isPropertyAccessExpression(node.expression) &&
									owners.has(
										checker.getNonNullableType(target)
									)))
						)
							contextualCalls.set(
								node,
								checker.getNonNullableType(target)
							);
						else if (
							(!isCallExpression(node) ||
								!awaitedRows.has(node)) &&
							!scalarResult(node, decl, target)
						)
							protect(target, true);
					}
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
	for (const opening of literalTags) {
		literalComponent(opening);
	}

	// Object3D.userData is an application-owned metadata dictionary. A
	// dynamic slot can hold an envelope with typed arrays. Keep the slot
	// and envelope keys stable. Link rows only when every observed write
	// has the exact destination array type and every load is accounted for.
	const recoveredLoads = new Set<Node>();
	const slotWrites = new Map<Node, Node>();
	const slotReads = new Map<Node, Node>();
	const metadataCopies = new Map<Node, string>();
	function isMetadataBag(declaration: Node | undefined) {
		return !(
			!declaration ||
			!isPropertyDeclaration(declaration) ||
			!declaration.getSourceFile().isDeclarationFile ||
			!isClassDeclaration(declaration.parent) ||
			declaration.parent.name?.text !== 'Object3D' ||
			!/[\\/]three[\\/]src[\\/]core[\\/]Object3D\.d\.ts$/.test(
				declaration.getSourceFile().fileName
			)
		);
	}
	function traceMetadata(load: Expression, target: Type) {
		if (
			!isPropertyAccessExpression(load) ||
			!isPropertyAccessExpression(load.expression)
		)
			return;
		const entry = load.expression,
			bag = entry.expression;
		if (!isPropertyAccessExpression(bag) || bag.name.text !== 'userData')
			return;
		const bagName = bag.name.text;
		const declaration = single(bag.name);
		if (!declaration || !isMetadataBag(declaration)) return;
		const slot = entry.name.text,
			column = load.name.text;
		const writes = new Set<Node>(),
			receivers = new Set<Node>();

		const copies = new Set<Node>(),
			reads = new Set<Node>(),
			inputs = new Set<Type>();
		const active = new Set<Node>();
		function store(type: Type): boolean {
			if (type.isUnionType()) return type.getTypes().every(store);
			if (!isObjectType(type)) return false;
			const prop = checker.getPropertyOfType(type, column);
			if (!prop || checker.getTypeOfSymbol(prop) !== target) return false;
			inputs.add(type);
			return true;
		}
		function alias(
			binding: Node,
			name: Identifier,
			depth: number
		): boolean {
			if (active.has(binding)) return true;
			active.add(binding);
			function invalid(n: Node): boolean {
				if (isIdentifier(n) && n.text === name.text && n !== name) {
					if (
						isShorthandPropertyAssignment(n.parent) ||
						n.parent.kind === SyntaxKind.ExportSpecifier
					)
						return true;
					if (single(n) === binding && !follow(n, depth)) return true;
				}
				return !!n.forEachChild(c => invalid(c) || undefined);
			}
			let scope = binding;
			while (scope.parent && scope.kind !== SyntaxKind.Block)
				scope = scope.parent;
			return !invalid(scope);
		}
		function follow(n: Node, depth: number): boolean {
			const p = n.parent;
			if (
				isVariableDeclaration(p) &&
				p.initializer === n &&
				p.parent.flags & NodeFlags.Const &&
				isVariableStatement(p.parent.parent) &&
				!p.parent.parent.modifiers?.length
			) {
				if (isIdentifier(p.name)) return alias(p, p.name, depth);
				if (depth || !isObjectBindingPattern(p.name)) return false;
				return p.name.elements.every(el => {
					if (
						!isBindingElement(el) ||
						!el.name ||
						!isIdentifier(el.name) ||
						el.dotDotDotToken ||
						el.initializer
					)
						return false;
					const key = el.propertyName ?? el.name;
					return (
						(isIdentifier(key) || isStringLiteral(key)) &&
						(key.text !== slot || alias(el, el.name, 1))
					);
				});
			}
			if (isPropertyAccessExpression(p) && p.expression === n) {
				if (!depth) return p.name.text !== slot || follow(p, 1);
				receivers.add(n);
				if (p.name.text !== column) return true;
				if (checker.getContextualType(p) !== target) return false;
				reads.add(p);
				return true;
			}
			if (depth) {
				// Removing a slot cannot introduce an alternate producer.
				if (p.kind === SyntaxKind.DeleteExpression) return true;
				if (
					isPrefixUnaryExpression(p) &&
					p.operator === SyntaxKind.ExclamationToken
				)
					return true;
				if (
					isBinaryExpression(p) &&
					p.left === n &&
					p.operatorToken.kind === SyntaxKind.EqualsToken &&
					p.parent.kind === SyntaxKind.ExpressionStatement &&
					store(checker.getTypeAtLocation(p.right))
				) {
					writes.add(p);
					return true;
				}
				return false;
			}
			if (
				!isCallExpression(p) ||
				p.arguments[0] !== n ||
				!isPropertyAccessExpression(p.expression)
			)
				return false;
			const decl = checker.getResolvedSignature(p).declaration?.resolve();
			if (
				!decl ||
				!isInterfaceDeclaration(decl.parent) ||
				decl.parent.name.text !== 'ObjectConstructor' ||
				!/lib\..*\.d\.ts$/.test(decl.getSourceFile().fileName)
			)
				return false;
			if (p.expression.name.text === 'keys') return true;
			if (
				p.expression.name.text !== 'assign' ||
				p.parent.kind !== SyntaxKind.ExpressionStatement ||
				p.arguments.length !== 2
			)
				return false;
			const source = p.arguments[1]!;
			if (!isObjectLiteralExpression(source)) return false;
			for (const prop of source.properties) {
				if (
					!(
						isPropertyAssignment(prop) ||
						isShorthandPropertyAssignment(prop)
					) ||
					!isIdentifier(prop.name)
				)
					return false;
				if (prop.name.text !== slot) continue;
				if (
					!store(
						checker.getTypeAtLocation(
							isPropertyAssignment(prop)
								? prop.initializer
								: prop.name
						)
					)
				)
					return false;
				writes.add(prop);
				copies.add(source);
			}
			return true;
		}
		function hasBag(n: Node) {
			const type = checker.getTypeAtLocation(n);
			return checker
				.getPropertyOfType(type, bagName)
				?.declarations?.some(d => d.resolve() === declaration);
		}
		// A computed read, destructuring bypass, or serialization of the
		// owning object can expose slots without a dot access to the bag.
		for (const use of metadataUses) {
			if (isPropertyAccessExpression(use)) {
				if (use.name.text === bagName) {
					if (single(use.name) === declaration && !follow(use, 0))
						return;
				} else if (hasBag(use.expression)) return;
			} else if (isElementAccessExpression(use)) {
				if (hasBag(use.expression)) return;
			} else if (isBindingElement(use)) {
				if (hasBag(use.parent)) return;
			} else if (
				isCallExpression(use) &&
				use.arguments[0] &&
				hasBag(use.arguments[0])
			)
				return;
		}
		if (!inputs.size || !reads.has(load)) return;
		// Stores are direct assignments or a fresh Object.assign
		// literal. Connect their values to the same interior
		// reads, including accesses through aliases.
		if (writes.size) {
			for (const prop of writes) slotWrites.set(prop, load);
			for (const receiver of receivers) slotReads.set(receiver, load);
		}
		// Only the checked array column has a proven typed consumer.
		// Siblings loaded through the erased slot still use the value graph.
		for (const input of inputs) {
			protect(input);
			for (const child of checker.getPropertiesOfType(input))
				if (child.name !== column)
					protect(checker.getTypeOfSymbol(child), true);
		}
		for (const n of reads) recoveredLoads.add(n);
		for (const n of copies) metadataCopies.set(n, slot);
	}

	// External callers can supply objects using the original property
	// names. Include local signatures retained by callable intersections.
	const callableInputs = new Set<Type>();
	// Object.assign copies methods without calling them. Prove that the
	// target has no prior aliases or setters, then follow its factory and
	// any forwarding factories to direct invocations on local constants.
	function privateDecoration(call: CallExpression) {
		const [dest, patch] = call.arguments;
		if (
			!dest ||
			!isIdentifier(dest) ||
			!patch ||
			!isObjectLiteralExpression(patch) ||
			call.arguments.length !== 2 ||
			!isReturnStatement(call.parent) ||
			call.parent.parent.kind !== SyntaxKind.Block ||
			!patch.properties.every(
				p =>
					(isMethodDeclaration(p) ||
						(isPropertyAssignment(p) &&
							isArrowFunction(p.initializer))) &&
					isIdentifier(p.name) &&
					p.name.text !== '__proto__'
			)
		)
			return false;
		const target = single(dest);
		if (
			!target ||
			!isFunctionDeclaration(target) ||
			target.parent !== call.parent.parent ||
			!target.body ||
			target.modifiers?.length
		)
			return false;
		const factory = target.parent.parent;
		if (
			!isFunctionDeclaration(factory) ||
			!factory.body ||
			/\b(?:this|arguments|eval)\b/.test(
				patch.getText(patch.getSourceFile())
			)
		)
			return false;
		const pending = new Set([factory]);
		function direct(id: Identifier) {
			return isCallExpression(id.parent) && id.parent.expression === id;
		}
		function binding(id: Identifier) {
			const p = id.parent;
			let sym = isShorthandPropertyAssignment(p)
				? checker.getShorthandAssignmentValueSymbol(p)
				: p.kind === SyntaxKind.ExportSpecifier
					? checker.getExportSpecifierLocalTargetSymbol(p)
					: checker.getSymbolAtLocation(id);
			if (sym && sym.flags & SymbolFlags.Alias)
				sym = checker.getAliasedSymbol(sym);
			return sym?.declarations?.[0]?.resolve();
		}
		const uses = refs.get(dest.text);
		if (
			!uses?.includes(dest) ||
			uses.some(
				id =>
					id !== target.name &&
					id !== dest &&
					binding(id) === target &&
					!direct(id)
			)
		)
			return false;
		let invoked = false;
		for (const fn of pending) {
			if (
				!fn.name ||
				fn.type ||
				!fn.body ||
				fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
				(fn.modifiers?.length && opaqueModule(fn.getSourceFile()))
			)
				return false;
			const names = new Set([fn.name.text]);
			for (const name of names)
				for (const id of refs.get(name) ?? []) {
					if (id === fn.name) continue;
					if (binding(id) !== fn) continue;
					const use = id.parent;
					if (isImportSpecifier(use)) {
						names.add(use.name.text);
						continue;
					}
					if (!isCallExpression(use) || use.expression !== id)
						return false;
					const holder = use.parent;
					if (
						isReturnStatement(holder) &&
						holder.parent.kind === SyntaxKind.Block &&
						isFunctionDeclaration(holder.parent.parent)
					) {
						pending.add(holder.parent.parent);
						continue;
					}
					if (
						!isVariableDeclaration(holder) ||
						holder.initializer !== use ||
						!isIdentifier(holder.name) ||
						holder.type ||
						!(holder.parent.flags & NodeFlags.Const) ||
						!isVariableStatement(holder.parent.parent) ||
						holder.parent.parent.modifiers?.length
					)
						return false;
					const ids = refs.get(holder.name.text);
					if (!ids?.includes(holder.name)) return false;
					for (const ref of ids) {
						if (ref === holder.name || binding(ref) !== holder)
							continue;
						if (direct(ref)) continue;
						const member = ref.parent;
						if (
							!isPropertyAccessExpression(member) ||
							member.expression !== ref ||
							!isCallExpression(member.parent) ||
							member.parent.expression !== member ||
							!patch.properties.some(
								p =>
									'name' in p &&
									p.name &&
									isIdentifier(p.name) &&
									p.name.text === member.name.text
							)
						)
							return false;
						invoked = true;
					}
				}
		}
		return invoked;
	}
	// A parameter can name a different record on every call, even if the
	// recursive field always grows in the same way. Walk written declarations
	// once, including both alternatives of a conditional. The growing record
	// graph accounts separately for substitutions of the owner's parameters.
	const inputDeclarations = new Set<Node>();
	function protectInputDeclarations(root: Node) {
		const pending = [root];
		while (pending.length) {
			const node = pending.pop()!;
			if (inputDeclarations.has(node)) continue;
			inputDeclarations.add(node);
			const field = declarations.get(node);
			if (field) field.blocked = true;
			if (isIdentifier(node)) {
				let symbol = checker.getSymbolAtLocation(node);
				if (symbol && symbol.flags & SymbolFlags.Alias)
					symbol = checker.getAliasedSymbol(symbol);
				for (const ref of symbol?.declarations ?? []) {
					const decl = ref.resolve();
					if (
						decl &&
						local.has(decl.getSourceFile()) &&
						(isInterfaceDeclaration(decl) ||
							isTypeAliasDeclaration(decl) ||
							isTypeParameterDeclaration(decl))
					)
						pending.push(decl);
				}
			}
			if (isTypeQueryNode(node))
				protect(checker.getTypeAtLocation(node), true);
			node.forEachChild(child => {
				pending.push(child);
			});
		}
	}
	function protectCallable(root: Type) {
		const pending = [root];
		for (const item of pending) visit(item);
		function visit(type: Type) {
			if (callableInputs.has(type)) return;
			callableInputs.add(type);
			if (type.isUnionType()) {
				for (const part of type.getTypes()) pending.push(part);
				return;
			}
			if (!isObjectType(type) && !type.isIntersectionType()) return;
			// A callback can be carried inside a tuple, an array or a local
			// record. Limit traversal to local data, avoiding library prototypes.
			if (
				type.isTypeReference() &&
				(checker.isArrayType(type) || checker.isTupleType(type))
			) {
				// Visit the payloads of a growing cycle once.
				const items =
					expandingArrayEdge(type, checker)?.payloads ??
					checker.getTypeArguments(type);
				for (const item of items) pending.push(item);
				return;
			}
			const growth = expandingRecord(type, checker, true);
			if (growth) {
				// Keep concrete parameter types as well as syntax that only
				// becomes visible after an argument changes.
				for (const row of growth.records) protectParameters(row, true);
				// A method such as set(x:T) can receive every nested
				// instantiation of the payload from an external caller.
				for (const arg of growth.payloads) {
					if (growth.methodInputs) protect(arg, true);
					pending.push(arg);
				}
				return;
			}
			for (const prop of checker.getPropertiesOfType(type)) {
				if (
					prop.declarations?.some(d => {
						const n = d.resolve();
						return (
							!!n &&
							local.has(n.getSourceFile()) &&
							(isPropertyAssignment(n) ||
								isShorthandPropertyAssignment(n) ||
								isPropertySignatureDeclaration(n) ||
								isMethodDeclaration(n) ||
								isMethodSignatureDeclaration(n))
						);
					})
				)
					pending.push(checker.getTypeOfSymbol(prop));
			}
			protectParameters(type);
		}
		function protectParameters(type: Type, growing = false) {
			for (const sig of checker.getSignaturesOfType(
				type,
				SignatureKind.Call
			)) {
				const decl = sig.declaration?.resolve();
				if (!decl || !local.has(decl.getSourceFile())) continue;
				if (growing && isCallSignatureDeclaration(decl))
					for (const parameter of decl.parameters)
						if (parameter.type)
							protectInputDeclarations(parameter.type);
				for (const parameter of sig.getParameters())
					protect(checker.getTypeOfSymbol(parameter), true);
			}
		}
	}
	// An external call receives the value of a property. If every store
	// creates a fresh scalar record, it cannot also receive a wider object
	// just because another caller used that same structural base type.
	function protectFreshMember(arg: Expression, type: Type) {
		if (
			!isPropertyAccessExpression(arg) ||
			!isIdentifier(arg.name) ||
			!isObjectType(type) ||
			!producersByType.has(type)
		)
			return false;
		const owner = checker.getTypeAtLocation(arg.expression);
		if (!isObjectType(owner)) return false;
		const field = property(owner, arg.name.text);
		if (
			!field ||
			field.blocked ||
			field.writes !== 1 ||
			linked.get(field)?.size
		)
			return false;
		let value: ObjectLiteralExpression | undefined;
		for (const site of field.sites) {
			const p = site.parent;
			if (isPropertyAccessExpression(p)) {
				const use = p.parent;
				if (
					p.name !== site ||
					!isCallExpression(use) ||
					!use.arguments.some(a => a === p)
				)
					return false;
				continue;
			}
			if (isPropertySignatureDeclaration(p)) continue;
			if (
				value ||
				!isShorthandPropertyAssignment(p) ||
				p.objectAssignmentInitializer ||
				!isObjectLiteralExpression(p.parent) ||
				checker.getContextualType(p.parent) !== owner
			)
				return false;
			const symbol = checker.getShorthandAssignmentValueSymbol(p);
			const decl = symbol?.declarations?.[0]?.resolve();
			if (
				!decl ||
				!isVariableDeclaration(decl) ||
				decl.type ||
				!isVariableDeclarationList(decl.parent) ||
				!(decl.parent.flags & NodeFlags.Const) ||
				!decl.initializer ||
				!isObjectLiteralExpression(decl.initializer)
			)
				return false;
			for (const other of p.parent.properties) {
				if (other === p) continue;
				if (isSpreadAssignment(other)) {
					// A declared base return type can hide additional keys.
					const call = other.expression;
					if (
						!isCallExpression(call) ||
						!isIdentifier(call.expression)
					)
						return false;
					const fn = single(call.expression);
					if (
						!fn ||
						!isFunctionDeclaration(fn) ||
						!fn.body ||
						fn.body.statements.length !== 1
					)
						return false;
					const ret = fn.body.statements[0];
					if (
						!ret ||
						!isReturnStatement(ret) ||
						!ret.expression ||
						!isObjectLiteralExpression(ret.expression) ||
						!ret.expression.properties.every(
							m =>
								!isSpreadAssignment(m) &&
								m.name &&
								isIdentifier(m.name) &&
								m.name.text !== arg.name.text
						)
					)
						return false;
				} else if (
					!other.name ||
					!isIdentifier(other.name) ||
					other.name.text === arg.name.text
				)
					return false;
			}
			value = decl.initializer;
		}
		if (
			!value ||
			!value.properties.every(
				p =>
					(isPropertyAssignment(p) ||
						isShorthandPropertyAssignment(p)) &&
					isIdentifier(p.name) &&
					!!(
						checker.getTypeAtLocation(
							isPropertyAssignment(p) ? p.initializer : p.name
						).flags &
						(TypeFlags.NumberLike |
							TypeFlags.BooleanLike |
							TypeFlags.StringLike)
					)
			)
		)
			return false;
		protect(checker.getTypeAtLocation(value), true);
		for (const p of checker.getPropertiesOfType(type)) {
			const key = identify(p);
			if (key) key.blocked = true;
		}
		return true;
	}
	function protectArgument(arg: Expression) {
		const copy = metadataCopies.get(arg),
			type = checker.getTypeAtLocation(arg);
		if (!copy && protectFreshMember(arg, type)) return;
		if (!copy) return protect(type, true);
		protect(type);
		for (const prop of checker.getPropertiesOfType(type)) {
			const member = checker.getTypeOfSymbol(prop);
			if (prop.name !== copy) protect(member, true);
		}
	}
	// A callback can construct the payload of a local generic function
	// type. TypeScript infers a fresh record in the actual type argument,
	// even when the surrounding return annotation names that record.
	// Match the concrete callback result before joining those layouts.
	const payloads = new Map<Type, Set<Type>>();
	// Follow the callback result only into constructors of the form
	// value => (...branches) => branch(value). An arbitrary wrapper
	// could serialize the value before forwarding it.
	// Check that a selector helper returns the chosen callback's result
	// verbatim. Follow only local argument forwarding, rejecting side
	// effects, additional uses and recursive forwarding cycles.
	function expressionBody(fn: Node) {
		if (!isFunctionDeclaration(fn) && !isArrowFunction(fn)) return;
		if (
			!fn.body ||
			fn.parameters.some(
				p => p.dotDotDotToken || p.initializer || !isIdentifier(p.name)
			)
		)
			return;
		if (!isBlock(fn.body)) return fn.body;
		const [stmt] = fn.body.statements;
		if (fn.body.statements.length === 1 && stmt && isReturnStatement(stmt))
			return stmt.expression;
	}
	function selection(call: CallExpression) {
		let args = [...call.arguments];
		const visited = new Set<Node>();
		for (;;) {
			const fn = checker
				.getResolvedSignature(call)
				.declaration?.resolve();
			if (
				!fn ||
				!local.has(fn.getSourceFile()) ||
				visited.has(fn) ||
				!isIdentifier(call.expression)
			)
				return;
			visited.add(fn);
			if (isFunctionTypeNode(fn)) {
				const input = single(call.expression);
				if (
					!input ||
					!isParameterDeclaration(input) ||
					!isTypeAliasDeclaration(fn.parent)
				)
					return;
				return args;
			}
			if (!isFunctionDeclaration(fn) && !isArrowFunction(fn)) return;
			const next = expressionBody(fn);
			if (
				!next ||
				!isCallExpression(next) ||
				!isIdentifier(next.expression) ||
				args.length !== fn.parameters.length
			)
				return;
			const receiver = single(next.expression);
			const values: Expression[] = [];
			const used = new Set<Node>();
			if (receiver && isParameterDeclaration(receiver))
				used.add(receiver);
			for (const arg of next.arguments) {
				if (!isIdentifier(arg)) return;
				const param = single(arg);
				if (
					!param ||
					!isParameterDeclaration(param) ||
					used.has(param) ||
					param.parent !== fn
				)
					return;
				const value = args[fn.parameters.indexOf(param)];
				if (!value) return;
				values.push(value);
				used.add(param);
			}
			if (used.size !== args.length) return;
			args = values;
			call = next;
		}
	}
	function returnedPack(pack: CallExpression, owner: Node) {
		const branch = isReturnStatement(pack.parent)
			? pack.parent.parent.parent
			: pack.parent;
		if (branch === owner) return expressionBody(owner) === pack;
		if (
			!isArrowFunction(branch) ||
			expressionBody(branch) !== pack ||
			!isCallExpression(branch.parent) ||
			expressionBody(owner) !== branch.parent
		)
			return false;
		return !!selection(branch.parent)?.includes(branch);
	}
	function packsResult(id: Identifier, owner: Node) {
		const result = id.parent,
			pack = result.parent;
		if (
			!isCallExpression(result) ||
			result.expression !== id ||
			!isCallExpression(pack) ||
			pack.arguments.length !== 1 ||
			pack.arguments[0] !== result ||
			!returnedPack(pack, owner) ||
			!isIdentifier(pack.expression)
		)
			return false;
		return packedArm(pack) !== undefined;
	}
	function packedArm(pack: CallExpression) {
		if (
			pack.arguments.length !== 1 ||
			isSpreadElement(pack.arguments[0]!) ||
			!isIdentifier(pack.expression)
		)
			return;
		// A constructor can share its name with a type alias. Follow
		// the runtime binding and still validate the actual constructor.
		let symbol = checker.getSymbolAtLocation(pack.expression);
		if (symbol && symbol.flags & SymbolFlags.Alias)
			symbol = checker.getAliasedSymbol(symbol);
		const decl = symbol?.valueDeclaration?.resolve();
		if (
			!decl ||
			!isVariableDeclaration(decl) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!decl.initializer ||
			!isArrowFunction(decl.initializer) ||
			!local.has(decl.getSourceFile())
		)
			return;
		const ctor = decl.initializer,
			branch = ctor.body,
			arg = ctor.parameters[0];
		if (
			ctor.parameters.length !== 1 ||
			!arg ||
			arg.dotDotDotToken ||
			arg.initializer ||
			!isIdentifier(arg.name) ||
			!isArrowFunction(branch) ||
			branch.parameters.some(
				p =>
					!!p.initializer ||
					!!p.dotDotDotToken ||
					!isIdentifier(p.name)
			)
		)
			return;
		const body = branch.body;
		if (
			!isCallExpression(body) ||
			!isIdentifier(body.expression) ||
			body.arguments.length !== 1 ||
			!isIdentifier(body.arguments[0]!) ||
			single(body.arguments[0]!) !== arg
		)
			return;
		const selected = single(body.expression);
		const index = branch.parameters.findIndex(p => p === selected);
		return index < 0 ? undefined : index;
	}
	// A collector may return a selector from several exit points. Trace the
	// invoked arm back to a fresh array. Every write must append exactly the
	// corresponding argument supplied by an input selector. An assertion, an
	// unrelated producer or an observer of the accumulator breaks the proof.
	function collectedInput(call: CallExpression, arg: Expression) {
		if (
			!isArrowFunction(arg) ||
			arg.parameters.length !== 1 ||
			!isIdentifier(call.expression)
		)
			return false;
		const parameter = arg.parameters[0]!;
		if (parameter.initializer || parameter.type || parameter.dotDotDotToken)
			return false;
		const type = checker.getTypeAtLocation(parameter);
		if (!checker.isArrayType(type) || !type.isTypeReference()) return false;
		const element = checker.getTypeArguments(type)[0];
		if (!element) return false;
		const binding = single(call.expression);
		if (
			!binding ||
			!isVariableDeclaration(binding) ||
			binding.type ||
			!(binding.parent.flags & NodeFlags.Const) ||
			!binding.initializer ||
			!isCallExpression(binding.initializer)
		)
			return false;
		const init = binding.initializer;
		const factory = checker
			.getResolvedSignature(init)
			.declaration?.resolve();
		if (
			!factory ||
			!isFunctionDeclaration(factory) ||
			!factory.body ||
			!local.has(factory.getSourceFile()) ||
			!isIdentifier(init.expression) ||
			init.arguments.length !== 1 ||
			factory.parameters.length !== 1
		)
			return false;
		const input = factory.parameters[0]!;
		if (
			input.initializer ||
			input.dotDotDotToken ||
			!isIdentifier(input.name) ||
			/\barguments\b/.test(
				factory.body.getText(factory.getSourceFile())
			) ||
			!onlyUses(
				input.name,
				id => isForOfStatement(id.parent) && id.parent.expression === id
			)
		)
			return false;
		const source = init.arguments[0]!;
		if (
			!isCallExpression(source) ||
			!isPropertyAccessExpression(source.expression) ||
			source.expression.name.text !== 'map' ||
			source.arguments.length !== 1 ||
			!checker.isArrayType(
				checker.getTypeAtLocation(source.expression.expression)
			)
		)
			return false;
		const map = source.arguments[0]!;
		if (!isArrowFunction(map) || !isCallExpression(map.body)) return false;
		const index = call.arguments.indexOf(arg);
		if (!producesArm(map.body, index, element)) return false;
		const outputs = new Set<Expression>();
		let valid = true;
		function scan(node: Node) {
			if (isFunctionLikeDeclaration(node)) return;
			if (isReturnStatement(node)) {
				const exit = node.expression;
				if (!exit || !isCallExpression(exit)) {
					valid = false;
					return;
				}
				const arm = packedArm(exit);
				if (arm === undefined) valid = false;
				if (arm === index) outputs.add(exit.arguments[0]!);
			}
			node.forEachChild(scan);
		}
		scan(factory.body);
		if (!valid || !outputs.size) return false;
		for (const value of outputs) {
			if (!isIdentifier(value)) return false;
			const array = single(value);
			if (
				!array ||
				!isVariableDeclaration(array) ||
				!(array.parent.flags & NodeFlags.Const) ||
				!isIdentifier(array.name) ||
				!array.initializer ||
				!isArrayLiteralExpression(array.initializer) ||
				array.initializer.elements.length ||
				array.parent.parent.parent !== factory.body
			)
				return false;
			let appended = false;
			if (
				!onlyUses(array.name, id => {
					if (outputs.has(id)) return true;
					const access = id.parent;
					if (
						!isPropertyAccessExpression(access) ||
						access.expression !== id
					)
						return false;
					if (access.name.text === 'length')
						return (
							isBinaryExpression(access.parent) &&
							access.parent.operatorToken.kind ===
								SyntaxKind.GreaterThanToken
						);
					const push = access.parent,
						cb = push.parent,
						invoke = cb.parent;
					if (
						access.name.text !== 'push' ||
						!isCallExpression(push) ||
						push.expression !== access ||
						push.arguments.length !== 1 ||
						!isIdentifier(push.arguments[0]!) ||
						!isArrowFunction(cb) ||
						cb.body !== push ||
						cb.parameters.length !== 1 ||
						cb.parameters[0]!.initializer ||
						cb.parameters[0]!.dotDotDotToken ||
						single(push.arguments[0]!) !== cb.parameters[0] ||
						!isCallExpression(invoke) ||
						invoke.arguments[index] !== cb ||
						!isIdentifier(invoke.expression)
					)
						return false;
					const item = single(invoke.expression);
					if (
						!item ||
						!isVariableDeclaration(item) ||
						!(item.parent.flags & NodeFlags.Const) ||
						!isIdentifier(item.name) ||
						!onlyUses(item.name, ref => ref === invoke.expression)
					)
						return false;
					const loop = item.parent.parent;
					if (
						!isForOfStatement(loop) ||
						!isIdentifier(loop.expression) ||
						single(loop.expression) !== factory.parameters[0]
					)
						return false;
					appended = true;
					return true;
				}) ||
				!appended
			)
				return false;
		}
		return true;
	}
	// Accept a direct constructor or a local mapper that places the
	// exact result of its callback in the same arm.
	function producesArm(call: CallExpression, index: number, element: Type) {
		function produced(expr: Expression) {
			if (!isCallExpression(expr) || packedArm(expr) !== index)
				return false;
			const payload = expr.arguments[0]!;
			return checker.getTypeAtLocation(payload) === element;
		}
		if (produced(call)) return true;
		const fn = checker.getResolvedSignature(call).declaration?.resolve();
		if (
			!fn ||
			!local.has(fn.getSourceFile()) ||
			!isIdentifier(call.expression) ||
			(!isArrowFunction(fn) && !isFunctionDeclaration(fn))
		)
			return false;
		const body = expressionBody(fn);
		if (!body || !isCallExpression(body)) return false;
		const arms = selection(body);
		if (!arms || !arms.length) return false;
		let seen = false;
		for (const arm of arms) {
			if (!isArrowFunction(arm) || !isCallExpression(arm.body))
				return false;
			const branch = packedArm(arm.body);
			if (branch === undefined) return false;
			if (branch !== index) continue;
			const value = arm.body.arguments[0]!;
			if (!isCallExpression(value) || !isIdentifier(value.expression))
				return false;
			const target = single(value.expression);
			if (
				!target ||
				!isParameterDeclaration(target) ||
				target.parent !== fn
			)
				return false;
			const mapper = call.arguments[fn.parameters.indexOf(target)];
			if (!mapper || !isIdentifier(mapper)) return false;
			const signatures = checker.getSignaturesOfType(
				checker.getTypeAtLocation(mapper),
				SignatureKind.Call
			);
			const impl = signatures[0]?.declaration?.resolve();
			if (
				signatures.length !== 1 ||
				!impl ||
				!local.has(impl.getSourceFile()) ||
				!isFunctionDeclaration(impl) ||
				!impl.body ||
				checker.getReturnTypeOfSignature(signatures[0]!) !== element
			)
				return false;
			seen = true;
		}
		return seen;
	}
	// A local bind implementation can flatten the value produced by a
	// mapping helper. Follow only a direct return with a verified identity
	// arm. A wrapper which inspects or stores its result breaks the chain.
	function forwardsPayload(owner: Node, callback: Identifier) {
		const flat = expressionBody(owner);
		if (
			!flat ||
			!isCallExpression(flat) ||
			flat.arguments.length !== 1 ||
			!isIdentifier(flat.expression)
		)
			return false;
		const map = flat.arguments[0]!;
		if (
			!isCallExpression(map) ||
			!isIdentifier(map.expression) ||
			map.arguments.some(a => !isIdentifier(a))
		)
			return false;
		const transform = checker
			.getResolvedSignature(map)
			.declaration?.resolve();
		const unwrap = checker
			.getResolvedSignature(flat)
			.declaration?.resolve();
		if (
			!transform ||
			!isFunctionDeclaration(transform) ||
			!unwrap ||
			!isFunctionDeclaration(unwrap) ||
			!local.has(transform.getSourceFile()) ||
			!local.has(unwrap.getSourceFile())
		)
			return false;
		const index = map.arguments.findIndex(
			a => single(a) === callback.parent
		);
		const param = transform.parameters[index];
		if (
			!param ||
			!isIdentifier(param.name) ||
			!onlyUses(callback, id => id === map.arguments[index]) ||
			!onlyUses(param.name, id => packsResult(id, transform))
		)
			return false;
		const body = expressionBody(unwrap);
		if (!body || !isCallExpression(body) || unwrap.parameters.length !== 1)
			return false;
		const arms = selection(body);
		if (!arms) return false;
		// Match the constructor's continuation index to the corresponding
		// arm of the eliminator. Other arms receive no mapped payload.
		return onlyUses(param.name, id => {
			const pack = id.parent.parent;
			if (!isCallExpression(pack)) return false;
			let symbol = checker.getSymbolAtLocation(pack.expression);
			if (symbol && symbol.flags & SymbolFlags.Alias)
				symbol = checker.getAliasedSymbol(symbol);
			const decl = symbol?.valueDeclaration?.resolve();
			if (
				!decl ||
				!isVariableDeclaration(decl) ||
				!decl.initializer ||
				!isArrowFunction(decl.initializer) ||
				!isArrowFunction(decl.initializer.body)
			)
				return false;
			const branch = decl.initializer.body;
			if (!isCallExpression(branch.body)) return false;
			const chosen = single(branch.body.expression);
			const arm = arms[branch.parameters.findIndex(p => p === chosen)];
			if (!arm || !isArrowFunction(arm) || arm.parameters.length !== 1)
				return false;
			let output = expressionBody(arm);
			while (output && isAsExpression(output)) output = output.expression;
			return (
				!!output &&
				isIdentifier(output) &&
				single(output) === arm.parameters[0]
			);
		});
	}
	function adoptPayload(
		call: CallExpression,
		actual: Type,
		target: Type,
		slot?: number
	): boolean | undefined {
		if (actual === target || !call.arguments.some(isArrowFunction)) return;
		const alias = target.getAliasSymbol();
		if (!alias || actual.getAliasSymbol() !== alias) return;
		const decl = alias.declarations?.[0]?.resolve();
		if (
			!decl ||
			!isTypeAliasDeclaration(decl) ||
			decl.type.kind !== SyntaxKind.FunctionType ||
			!local.has(decl.getSourceFile())
		)
			return;
		const impl = checker.getResolvedSignature(call).declaration?.resolve();
		if (
			!impl ||
			!isFunctionDeclaration(impl) ||
			!impl.body ||
			!local.has(impl.getSourceFile())
		)
			return;
		const inputs = actual.getAliasTypeArguments();
		for (const [i, out] of target.getAliasTypeArguments().entries()) {
			if (slot !== undefined && slot !== i) continue;
			const input = inputs[i],
				row = checker.getNonNullableType(out);
			if (!input || input === out || !owners.has(row)) continue;
			for (const cb of call.arguments) {
				if (!isArrowFunction(cb)) continue;
				const sig = checker.getSignaturesOfType(
					checker.getTypeAtLocation(cb),
					SignatureKind.Call
				);
				if (sig.length !== 1) continue;
				const output = checker.getReturnTypeOfSignature(sig[0]!);
				const parameter = impl.parameters[call.arguments.indexOf(cb)];
				if (
					!parameter ||
					!isIdentifier(parameter.name) ||
					parameter.initializer ||
					parameter.dotDotDotToken
				)
					continue;
				if (output !== input) {
					if (
						!isCallExpression(cb.body) ||
						output.getAliasSymbol() !== alias ||
						output.getAliasTypeArguments()[i] !== input ||
						!forwardsPayload(impl, parameter.name)
					)
						continue;
					if (!adoptPayload(cb.body, output, target, i)) continue;
				} else if (
					!onlyUses(parameter.name, id => packsResult(id, impl))
				)
					continue;
				adopt(input, row);
				for (const wrapper of [actual, target]) {
					const rows = payloads.get(wrapper) ?? new Set<Type>();
					rows.add(row);
					payloads.set(wrapper, rows);
				}
				if (slot !== undefined) return true;
				break;
			}
		}
	}
	// A base type can be serialized elsewhere. Keep the inherited keys
	// paired, but do not send the extra fields of every subtype to every
	// observer when this particular call only projects the base fields.
	// Resolve a method table selected out of a returned object. ReturnType
	// alone is structural, so check the actual JSX supplier too.
	function factoryReceiver(receiver: Identifier) {
		const binding = single(receiver);
		if (!binding || !isBindingElement(binding)) return binding;
		if (
			!isObjectBindingPattern(binding.parent) ||
			binding.initializer ||
			binding.dotDotDotToken
		)
			return;
		const holder = binding.parent.parent;
		const name = binding.propertyName ?? binding.name;
		if (
			!name ||
			!isIdentifier(name) ||
			!isVariableDeclaration(holder) ||
			holder.type ||
			!(holder.parent.flags & NodeFlags.Const) ||
			!holder.initializer ||
			!isIdentifier(holder.initializer)
		)
			return;
		const source = single(holder.initializer);
		if (!source) return;
		let init: Node | undefined;
		if (
			isVariableDeclaration(source) &&
			!source.type &&
			source.parent.flags & NodeFlags.Const
		)
			init = source.initializer;
		else if (
			isBindingElement(source) &&
			!source.initializer &&
			!source.dotDotDotToken &&
			isObjectBindingPattern(source.parent)
		) {
			const prop = source.propertyName ?? source.name;
			const fn = source.parent.parent.parent;
			if (
				!prop ||
				!isIdentifier(prop) ||
				!isFunctionDeclaration(fn) ||
				!fn.name ||
				fn.parameters.length !== 1 ||
				fn.parameters[0]?.initializer ||
				replacedNames.some(
					id =>
						id.text ===
							holder.initializer?.getText(
								holder.getSourceFile()
							) && single(id) === source
				)
			)
				return;
			for (const ref of refs.get(fn.name.text) ?? []) {
				const jsx = ref.parent;
				if (!isJsxSelfClosingElement(jsx) || jsx.tagName !== ref)
					continue;
				let sym = checker.getSymbolAtLocation(ref);
				if (sym && sym.flags & SymbolFlags.Alias)
					sym = checker.getAliasedSymbol(sym);
				if (sym !== checker.getSymbolAtLocation(fn.name)) continue;
				if (
					!soleComponentUse(fn, ref) ||
					jsx.attributes.properties.some(isJsxSpreadAttribute)
				)
					return;
				for (const attr of jsx.attributes.properties) {
					if (
						!isJsxAttribute(attr) ||
						!isIdentifier(attr.name) ||
						attr.name.text !== prop.text
					)
						continue;
					if (
						init ||
						!attr.initializer ||
						!isJsxExpression(attr.initializer)
					)
						return;
					const value = attr.initializer.expression;
					if (!value) return;
					if (isIdentifier(value)) {
						const d = single(value);
						if (
							!d ||
							!isVariableDeclaration(d) ||
							d.type ||
							!(d.parent.flags & NodeFlags.Const)
						)
							return;
						init = d.initializer;
					} else init = value;
				}
			}
		}
		if (!init || !isCallExpression(init)) return;
		if (hookCalls.get(init) === 'useMemo') {
			const cb = init.arguments[0];
			if (!cb || !isArrowFunction(cb) || !isCallExpression(cb.body))
				return;
			init = cb.body;
		}
		if (!isCallExpression(init) || !isIdentifier(init.expression)) return;
		const creator = checker
			.getResolvedSignature(init)
			.declaration?.resolve();
		const field = checker.getPropertyOfType(
			checker.getTypeAtLocation(init),
			name.text
		);
		const site =
			field?.declarations?.length === 1 &&
			field.declarations[0]?.resolve();
		if (
			!creator ||
			!isFunctionDeclaration(creator) ||
			!creator.body ||
			creator.type ||
			!site ||
			!isShorthandPropertyAssignment(site) ||
			site.parent.parent.parent !== creator.body ||
			!isReturnStatement(site.parent.parent) ||
			creator.body.statements.at(-1) !== site.parent.parent
		)
			return;
		changedTypes ??= new Set(checker.getTypeAtLocation(mutatedReceivers));
		if (
			[...changedTypes].some(t =>
				checker
					.getPropertyOfType(t, name.text)
					?.declarations?.some(d => d.resolve() === site)
			)
		)
			return;
		return checker
			.getShorthandAssignmentValueSymbol(site)
			?.declarations?.[0]?.resolve();
	}
	function narrowView(value: Node, actual: Type, target: Type) {
		if (
			!isIdentifier(value) ||
			!isCallExpression(value.parent) ||
			actual === target ||
			!isObjectType(actual) ||
			!isObjectType(target) ||
			checker.getIndexInfosOfType(target).length
		)
			return false;
		const keys = checker.getPropertiesOfType(target);
		if (
			!keys.length ||
			checker.getPropertiesOfType(actual).length <= keys.length ||
			!keys.every(p => {
				const q = checker.getPropertyOfType(actual, p.name);
				return (
					p.declarations?.length === 1 &&
					q?.declarations?.length === 1 &&
					p.declarations[0]!.resolve() ===
						q.declarations[0]!.resolve() &&
					!!(
						checker.getTypeOfSymbol(p).flags &
						(TypeFlags.NumberLike |
							TypeFlags.BooleanLike |
							TypeFlags.StringLike)
					)
				);
			})
		)
			return false;
		// Every edge is checked against the same projected keys. Reuse
		// call sites reached through multiple paths or recursive calls,
		// but inspect every other use before accepting a closed projection.
		const pending = new Set<Node>([value]);
		function pass(arg: Node): boolean {
			const call = arg.parent;
			if (!isCallExpression(call) || call.arguments.some(isSpreadElement))
				return false;
			const fn = checker
				.getResolvedSignature(call)
				.declaration?.resolve();
			if (!fn || !(isFunctionDeclaration(fn) || isArrowFunction(fn)))
				return false;
			const source = isArrowFunction(fn) ? fn.parent : fn;
			if (isArrowFunction(fn)) {
				if (
					!isVariableDeclaration(source) ||
					source.initializer !== fn ||
					!isIdentifier(source.name) ||
					!isVariableDeclarationList(source.parent) ||
					!(source.parent.flags & NodeFlags.Const) ||
					!isIdentifier(call.expression)
				)
					return false;
			} else if (
				!fn.name ||
				replacedNames.some(
					n => n.text === fn.name?.text && single(n) === fn
				)
			)
				return false;
			if (
				!local.has(fn.getSourceFile()) ||
				!fn.body ||
				(isFunctionDeclaration(fn) && fn.asteriskToken) ||
				fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword) ||
				fn.parameters.some(p => p.initializer || p.dotDotDotToken) ||
				/\b(?:arguments|eval)\b/.test(fn.getText(fn.getSourceFile()))
			)
				return false;
			if (isPropertyAccessExpression(call.expression)) {
				const receiver = call.expression.expression;
				const key = call.expression.name.text;
				if (!isIdentifier(receiver)) return false;
				const instance = factoryReceiver(receiver);
				const binding = single(call.expression.name);
				if (
					!binding ||
					!isShorthandPropertyAssignment(binding) ||
					checker
						.getShorthandAssignmentValueSymbol(binding)
						?.declarations?.[0]?.resolve() !== fn ||
					!instance ||
					!isVariableDeclaration(instance) ||
					instance.type ||
					!(instance.parent.flags & NodeFlags.Const) ||
					!instance.initializer ||
					!isCallExpression(instance.initializer)
				)
					return false;
				changedTypes ??= new Set(
					checker.getTypeAtLocation(mutatedReceivers)
				);
				if (
					!stable.has(binding) &&
					[...changedTypes].some(t =>
						checker
							.getPropertyOfType(t, key)
							?.declarations?.some(d => d.resolve() === binding)
					)
				)
					return false;
				stable.add(binding);
				const factory = checker
					.getResolvedSignature(instance.initializer)
					.declaration?.resolve();
				if (
					!factory ||
					!isFunctionDeclaration(factory) ||
					factory.type ||
					!factory.body ||
					binding.parent.parent.parent !== factory.body
				)
					return false;
			} else if (
				!isIdentifier(call.expression) ||
				single(call.expression) !== source
			)
				return false;
			const parameter =
				fn.parameters[call.arguments.findIndex(a => a === arg)];
			if (!parameter || !isIdentifier(parameter.name)) return false;
			return onlyUses(
				parameter.name,
				id => {
					const use = id.parent;
					if (
						isPropertyAccessExpression(use) &&
						use.expression === id &&
						keys.some(k => k.name === use.name.text)
					)
						return !(
							isCallExpression(use.parent) &&
							use.parent.expression === use
						);
					if (
						isReturnStatement(use) &&
						use.expression === id &&
						(use.parent === fn.body ||
							(use.parent.kind === SyntaxKind.IfStatement &&
								use.parent.parent === fn.body))
					)
						pending.add(call);
					else if (isCallExpression(use)) pending.add(id);
					else return false;
					return true;
				},
				fn
			);
		}
		for (const arg of pending) if (!pass(arg)) return false;
		return true;
	}
	const projectedArgs = new Map<Expression, Type>();
	// In [...rows.map(...), ...other.map(...)] a structurally wider
	// value can disappear from the best common element type. Recover
	// the projected member from each producer before widening happens.
	function entryMembers(id: Identifier, target: Type) {
		const binding = single(id);
		if (
			!binding ||
			!isBindingElement(binding) ||
			binding.initializer ||
			binding.dotDotDotToken ||
			!isObjectBindingPattern(binding.parent)
		)
			return;
		const key = binding.propertyName ?? binding.name;
		const pair = binding.parent.parent;
		if (
			!key ||
			!isIdentifier(key) ||
			!isBindingElement(pair) ||
			pair.initializer ||
			pair.dotDotDotToken ||
			!isArrayBindingPattern(pair.parent) ||
			pair.parent.elements[1] !== pair
		)
			return;
		const decl = pair.parent.parent;
		if (
			!isVariableDeclaration(decl) ||
			!isVariableDeclarationList(decl.parent) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!isForOfStatement(decl.parent.parent)
		)
			return;
		const entries = decl.parent.parent.expression;
		if (
			!isCallExpression(entries) ||
			entries.arguments.length ||
			!isPropertyAccessExpression(entries.expression) ||
			entries.expression.name.text !== 'entries' ||
			!isIdentifier(entries.expression.expression) ||
			!checker
				.getResolvedSignature(entries)
				.declaration?.resolve()
				?.getSourceFile().isDeclarationFile
		)
			return;
		const list = single(entries.expression.expression);
		if (
			!list ||
			!isVariableDeclaration(list) ||
			list.type ||
			!(list.parent.flags & NodeFlags.Const) ||
			!list.initializer ||
			!isArrayLiteralExpression(list.initializer)
		)
			return;
		for (const element of list.initializer.elements) {
			let row: Type | undefined;
			if (isSpreadElement(element)) {
				const a = checker.getTypeAtLocation(element.expression);
				if (a.isTypeReference() && checker.isArrayType(a))
					row = checker.getTypeArguments(a)[0];
			} else row = checker.getTypeAtLocation(element);
			if (!row) {
				protect(target, true);
				return;
			}
			for (const part of row.isUnionType() ? row.getTypes() : [row]) {
				const prop = checker.getPropertyOfType(part, key.text);
				if (!prop) {
					protect(target, true);
					return;
				}
				adopt(checker.getTypeOfSymbol(prop), target);
			}
		}
	}
	const tracedArrays = new Map<Type, Set<Node>>();
	for (const lookup of lookups) {
		const context = checker.getContextualType(lookup);
		if (!context) continue;
		// An omitted optional input supplies no additional row layout.
		let target =
			context.isUnionType() || isConditionalExpression(lookup)
				? checker.getNonNullableType(context)
				: context;
		// A value pulled out of an array can carry extra keys even when
		// a call accepts either a record or a callback. Filter the signature
		// only when every incoming branch is data and fits one record arm.
		if (
			target.isUnionType() &&
			isCallExpression(lookup.parent) &&
			isIdentifier(lookup) &&
			target
				.getTypes()
				.some(
					t =>
						checker.getSignaturesOfType(t, SignatureKind.Call)
							.length
				)
		) {
			const branches = target.getTypes().filter(recordInput);
			const input = checker.getTypeAtLocation(lookup);
			if (
				branches.length === 1 &&
				branches[0]?.isIntersectionType() &&
				recordInput(input) &&
				checker.isTypeAssignableTo(input, branches[0]) &&
				target
					.getTypes()
					.every(
						t =>
							t === branches[0] ||
							checker.getSignaturesOfType(t, SignatureKind.Call)
								.length
					)
			)
				target = branches[0];
		}
		if (
			!isObjectType(target) &&
			!target.isIntersectionType() &&
			!mixedRecords.has(target)
		)
			continue;
		if (target.isIntersectionType()) {
			connect(target);
			if (isIdentifier(lookup)) entryMembers(lookup, target);
		}
		const actual = checker.getTypeAtLocation(lookup);
		if (isCallExpression(lookup)) adoptPayload(lookup, actual, target);
		if (
			!recoveredLoads.has(lookup) &&
			actual.flags & TypeFlags.Any &&
			checker.isArrayType(target)
		)
			traceMetadata(lookup, target);
		// A declaration-only parameter is not another producer of the
		// structural type. Wait until all member writes have been visited
		// before deciding whether the argument has a narrower origin.
		if (!recoveredLoads.has(lookup)) {
			if (
				isPropertyAccessExpression(lookup) &&
				isCallExpression(lookup.parent) &&
				lookup.parent.arguments.some(a => a === lookup) &&
				actual !== target &&
				actual.getSymbol()?.declarations?.some(d => {
					const n = d.resolve();
					return !!n && local.has(n.getSourceFile());
				}) &&
				isObjectType(actual) &&
				isObjectType(target) &&
				checker
					.getResolvedSignature(lookup.parent)
					.declaration?.resolve()
					?.getSourceFile().isDeclarationFile &&
				target
					.getSymbol()
					?.declarations?.every(
						d => d.resolve()?.getSourceFile().isDeclarationFile
					)
			) {
				projectedArgs.set(lookup, target);
			} else if (!narrowView(lookup, actual, target))
				adopt(actual, target);
		}
		// Array inference can coalesce structurally identical elements, losing
		// their individual declaration sites. Follow row-preserving operations
		// back to the literal, and visit each producer using the contextual row.
		if (!checker.isArrayType(target) || !target.isTypeReference()) continue;
		const [row] = checker.getTypeArguments(target);
		if (!row) continue;
		const producers = new Set<Node>([lookup]);
		let traced = tracedArrays.get(target);
		if (!traced) tracedArrays.set(target, (traced = new Set()));
		// Conditional inference can keep only the declared branch when
		// a fresh literal also satisfies that declaration. Visit the
		// initializer even when the inferred type already equals target.
		for (const source of producers) {
			if (traced.has(source)) continue;
			traced.add(source);
			if (isIdentifier(source)) {
				const decl = single(source);
				if (
					decl &&
					isVariableDeclaration(decl) &&
					decl.parent.flags & NodeFlags.Const &&
					decl.initializer &&
					!decl.type &&
					local.has(decl.getSourceFile())
				)
					producers.add(decl.initializer);
			} else if (isParenthesizedExpression(source)) {
				producers.add(source.expression);
			} else if (isConditionalExpression(source)) {
				producers.add(source.whenTrue);
				producers.add(source.whenFalse);
			} else if (
				isCallExpression(source) &&
				isPropertyAccessExpression(source.expression) &&
				/^(sort|reverse|slice|filter|toSorted|toReversed)$/.test(
					source.expression.name.text
				) &&
				checker.isArrayType(
					checker.getTypeAtLocation(source.expression.expression)
				)
			)
				producers.add(source.expression.expression);
			else if (isArrayLiteralExpression(source)) {
				for (const item of source.elements) {
					if (isSpreadElement(item)) {
						adopt(
							checker.getTypeAtLocation(item.expression),
							target
						);
						producers.add(item.expression);
					} else if (
						isObjectLiteralExpression(item) ||
						isIdentifier(item) ||
						isPropertyAccessExpression(item)
					)
						adopt(checker.getTypeAtLocation(item), row);
				}
			}
		}
	}
	// React Router forwards each module's handle unchanged to useMatches.
	// Reconstruct this edge only when the imported hook, the matches array,
	// and the mapped handle all have a single verified consumer contract.
	let closedMatches = false;
	const handleViews = new Set<Node>();
	const handleExports = new Set<TsSymbol>();
	function routeHandleFlow() {
		const hooks = new Set<Node>();
		const router = /^(react-router|react-router-dom|@remix-run\/react)$/;
		// Dynamic imports, namespaces and forwarded router APIs can
		// introduce additional consumers outside our named bindings.
		if (
			boundaries.some(
				path => isStringLiteral(path) && router.test(path.text)
			)
		)
			return;
		for (const src of sources)
			for (const stmt of src.statements) {
				if (
					!isImportDeclaration(stmt) ||
					!isStringLiteral(stmt.moduleSpecifier) ||
					!router.test(stmt.moduleSpecifier.text)
				)
					continue;
				const list = stmt.importClause?.namedBindings;
				if (!list || !isNamedImports(list) || stmt.importClause?.name)
					return;
				for (const spec of list.elements) {
					if (spec.isTypeOnly) continue;
					const name = (spec.propertyName ?? spec.name).text;
					// Meta calls route meta functions with every match, including
					// its handle. Raw router contexts expose the same records.
					if (
						name === 'Meta' ||
						name.startsWith('UNSAFE_') ||
						name === 'useRoute' ||
						name === 'matchRoutes'
					)
						return;
					if (name === 'useMatches') hooks.add(spec);
				}
			}
		if (!hooks.size) {
			closedMatches = true;
			return;
		}
		const views = new Set<Node>();
		let view: Type | undefined;
		function calls(id: Identifier) {
			const call = id.parent;
			if (
				!isCallExpression(call) ||
				call.expression !== id ||
				call.arguments.length
			)
				return false;
			const decl = call.parent;
			if (
				!isVariableDeclaration(decl) ||
				!isIdentifier(decl.name) ||
				decl.initializer !== call ||
				!(decl.parent.flags & NodeFlags.Const) ||
				decl.parent.parent.parent.kind !== SyntaxKind.Block
			)
				return false;
			const binding = decl.name;
			let count = 0;
			function invalid(n: Node): boolean {
				if (
					isIdentifier(n) &&
					n !== binding &&
					n.text === binding.text
				) {
					if (isShorthandPropertyAssignment(n.parent)) return true;
					if (single(n) === decl) {
						const access = n.parent;
						if (
							!isPropertyAccessExpression(access) ||
							access.expression !== n ||
							access.name.text !== 'map'
						)
							return true;
						const map = access.parent;
						if (
							!isCallExpression(map) ||
							map.expression !== access ||
							map.arguments.length !== 1
						)
							return true;
						const fn = map.arguments[0]!;
						if (
							!isArrowFunction(fn) ||
							fn.parameters.length !== 1 ||
							fn.modifiers?.length
						)
							return true;
						const row = fn.parameters[0]!;
						if (
							!isIdentifier(row.name) ||
							row.initializer ||
							row.dotDotDotToken ||
							!isAsExpression(fn.body)
						)
							return true;
						let value = fn.body.expression;
						while (isParenthesizedExpression(value))
							value = value.expression;
						if (
							isBinaryExpression(value) &&
							value.operatorToken.kind ===
								SyntaxKind.QuestionQuestionToken &&
							isObjectLiteralExpression(value.right) &&
							!value.right.properties.length
						)
							value = value.left;
						if (
							!isPropertyAccessExpression(value) ||
							value.name.text !== 'handle' ||
							!isIdentifier(value.expression) ||
							single(value.expression) !== row
						)
							return true;
						const t = checker.getTypeAtLocation(fn.body);
						if (!owners.has(t) || (view && view !== t)) return true;
						view = t;
						views.add(fn.body);
						count++;
					}
				}
				return !!n.forEachChild(c => invalid(c) || undefined);
			}
			return !invalid(decl.parent.parent.parent) && count > 0;
		}
		for (const hook of hooks) {
			if (!isImportSpecifier(hook)) return;
			for (const id of refs.get(hook.name.text) ?? []) {
				if (
					id.parent === hook ||
					id.getSourceFile() !== hook.getSourceFile()
				)
					continue;
				if (
					isShorthandPropertyAssignment(id.parent) ||
					id.parent.kind === SyntaxKind.ExportSpecifier
				)
					return;
				if (single(id) === hook && !calls(id)) return;
			}
		}
		closedMatches = true;
		if (!view) return;
		const exports = new Set<TsSymbol>();
		for (const src of sources) {
			const mod = checker.getSymbolAtLocation(src);
			if (!mod) continue;
			for (const symbol of checker.getExportsOfModule(mod)) {
				if (symbol.name !== 'handle') continue;
				const target =
					symbol.flags & SymbolFlags.Alias
						? checker.getAliasedSymbol(symbol)
						: symbol;
				const actual = checker.getTypeOfSymbol(target);
				if (
					!isObjectType(actual) ||
					!checker.isTypeAssignableTo(actual, view) ||
					checker.getIndexInfosOfType(actual).length
				)
					return;
				for (const prop of checker.getPropertiesOfType(actual)) {
					if (
						!prop.declarations?.length ||
						!prop.declarations.every(d => {
							const n = d.resolve();
							return (
								n &&
								local.has(n.getSourceFile()) &&
								(isPropertyAssignment(n) ||
									isShorthandPropertyAssignment(n))
							);
						})
					)
						return;
				}
				exports.add(target);
			}
		}
		if (!exports.size) return;
		for (const symbol of exports) {
			const actual = checker.getTypeOfSymbol(symbol);
			adopt(actual, view);
			for (const prop of checker.getPropertiesOfType(view)) {
				const input = checker.getPropertyOfType(actual, prop.name);
				if (!input) continue;
				const target = checker.getNonNullableType(
					checker.getTypeOfSymbol(prop)
				);
				if (owners.has(target))
					adopt(checker.getTypeOfSymbol(input), target);
			}
			handleExports.add(symbol);
		}
		for (const v of views) handleViews.add(v);
	}
	routeHandleFlow();
	// A selected lazy factory can return an object of existing functions.
	// Shorthand keys may change without changing the functions' own names.
	const directLazy = new Set<Node>();
	const publicFactories = new Set<Node>();
	for (const [binding, fn] of lazyBindings) {
		if (lazyParameterCalls(binding, fn)) directLazy.add(binding);
		if (!isFunctionDeclaration(fn) || !fn.name || fn.type) continue;
		if (
			opaqueModule(fn.getSourceFile()) ||
			consumed.get(fn.getSourceFile())?.has(fn.name.text) ||
			!directLazy.has(binding)
		)
			publicFactories.add(fn);
		else privateFactories.add(fn);
	}
	for (const fn of publicFactories) privateFactories.delete(fn);
	for (const fn of privateFactories) returnedRows(fn, undefined, true);
	const calls = new Map<Identifier, Node>();
	for (const [fn, sites] of deferred)
		if (privateFactories.has(fn))
			for (const site of sites) calls.set(site, fn);
	const metadataFields = metadataLayout();
	// The index signature erases the type between a store and a later
	// destructuring. Join the actual values when all producers are fresh
	// records and all consumers project known keys. The normal value graph
	// still follows every nested value and reserves observed spellings.
	function literalSlot(f: Field) {
		if (f.blocked || !f.writes || f.writes === f.sites.size) return;
		// A const binding to a fresh record is still the same object.
		// Keep the alias in the graph so an independent escape can veto it.
		function fresh(value: Node) {
			if (isObjectLiteralExpression(value)) return true;
			const decl = isIdentifier(value) && single(value);
			return (
				!!decl &&
				isVariableDeclaration(decl) &&
				!!(decl.parent.flags & NodeFlags.Const) &&
				isIdentifier(decl.name) &&
				!!decl.initializer &&
				isObjectLiteralExpression(decl.initializer)
			);
		}
		const writes: Node[] = [],
			reads: Node[] = [];
		for (const site of f.sites) {
			const access = site.parent;
			if (!isPropertyAccessExpression(access) || slotReads.has(access))
				return;
			const p = access.parent;
			if (
				isBinaryExpression(p) &&
				p.left === access &&
				p.operatorToken.kind === SyntaxKind.EqualsToken &&
				p.parent.kind === SyntaxKind.ExpressionStatement &&
				fresh(p.right) &&
				!slotWrites.has(p)
			) {
				writes.push(p);
			} else if (
				(isPropertyAccessExpression(p) && p.expression === access) ||
				p.kind === SyntaxKind.IfStatement ||
				(isConditionalExpression(p) && p.condition === access) ||
				(isBinaryExpression(p) &&
					(p.operatorToken.kind === SyntaxKind.BarBarToken ||
						p.operatorToken.kind ===
							SyntaxKind.AmpersandAmpersandToken))
			) {
				// The value graph follows projections, assignments and any
				// short-circuit expression that can pass the record onward.
				reads.push(access);
			} else if (
				isVariableDeclaration(p) &&
				p.initializer === access &&
				!p.type &&
				p.parent.flags & NodeFlags.Const &&
				isObjectBindingPattern(p.name) &&
				p.name.elements.every(
					el =>
						isBindingElement(el) &&
						!el.dotDotDotToken &&
						!el.initializer &&
						!!el.name &&
						isIdentifier(el.name) &&
						(!el.propertyName || isIdentifier(el.propertyName))
				)
			) {
				reads.push(access);
			} else return;
		}
		const anchor = reads[0];
		if (!anchor || writes.length !== f.writes) return;
		for (const store of writes) slotWrites.set(store, anchor);
		for (const load of reads) slotReads.set(load, anchor);
	}
	// Recover a numeric subscript erased by a metadata index signature.
	// Record every possible store before connecting any indexed row.
	const numericIndices = new Set<Node>();
	function numericSlot(field: Field) {
		if (field.blocked || !field.writes) return;
		let writes = 0;
		const indices: Node[] = [];
		for (const site of field.sites) {
			const access = site.parent;
			if (!isPropertyAccessExpression(access)) return;
			const p = access.parent;
			if (
				isBinaryExpression(p) &&
				p.left === access &&
				p.operatorToken.kind === SyntaxKind.EqualsToken
			) {
				if (
					!(
						checker.getTypeAtLocation(p.right).flags &
						TypeFlags.NumberLike
					)
				)
					return;
				writes++;
			} else if (
				isElementAccessExpression(p) &&
				p.argumentExpression === access
			)
				indices.push(access);
			else if (
				p.kind !== SyntaxKind.DeleteExpression &&
				!(
					isBinaryExpression(p) &&
					(p.operatorToken.kind ===
						SyntaxKind.EqualsEqualsEqualsToken ||
						p.operatorToken.kind ===
							SyntaxKind.ExclamationEqualsEqualsToken)
				) &&
				!(
					isCallExpression(p) &&
					p.arguments.some(arg => arg === access)
				)
			)
				return;
		}
		if (writes === field.writes)
			for (const index of indices) numericIndices.add(index);
	}
	for (const field of metadataFields ?? []) {
		literalSlot(field);
		numericSlot(field);
	}
	// Only a closed metadata bag whose slot has no reads can discard
	// the payload without exposing it through its erased index signature.
	// Give each discarded store a private destination in the value
	// graph, too. This prevents unrelated metadata accesses on the same
	// object from reopening the payload through an erased index.
	for (const f of metadataFields ?? [])
		if (!f.blocked && f.sites.size === f.writes)
			for (const site of f.sites) {
				const a = site.parent.parent;
				if (
					isBinaryExpression(a) &&
					a.left === site.parent &&
					a.operatorToken.kind === SyntaxKind.EqualsToken &&
					a.parent.kind === SyntaxKind.ExpressionStatement
				)
					slotWrites.set(a, a);
			}
	const graph = recordGraph(
		sources,
		checker,
		undefined,
		'remix',
		consumed,
		calls,
		calledFactoryFields,
		slotWrites,
		slotReads,
		privateAlias,
		numericIndices,
		identities
	);
	// A local producer can share a layout with external entry point inputs.
	for (const parameter of graph.externalInputs) {
		const type = checker.getTypeAtLocation(parameter);
		// A parameter accessed exclusively through static projections
		// only imports those keys. A forwarded value imports its full shape.
		if (
			isParameterDeclaration(parameter) &&
			isIdentifier(parameter.name) &&
			onlyUses(parameter.name, ref => {
				const p = ref.parent;
				if (!isPropertyAccessExpression(p) || p.expression !== ref)
					return false;
				const field = property(
					checker.getTypeAtLocation(ref),
					p.name.text
				);
				if (field) field.blocked = true;
				protect(checker.getTypeAtLocation(p), true);
				return true;
			})
		)
			continue;
		protect(type, true);
	}

	// Map iteration visits newly linked declarations. Every waiting
	// list is consumed at most once, including on recursive type graphs.
	for (const site of declarations.keys()) {
		const queue = pending.get(site);
		if (!queue) continue;
		pending.delete(site);
		for (const [actual, target] of queue) {
			producersByType.get(target)?.delete(actual);
			adopt(actual, target);
		}
	}
	// A spread with an override is a new declaration of the same key.
	// Follow chains of copies regardless of the ordering of source files.
	let changed = true;
	while (changed) {
		changed = false;
		for (const copy of copies) {
			const inputs = copy.properties
				.filter(isSpreadAssignment)
				.map(p => checker.getTypeAtLocation(p.expression));
			for (const p of copy.properties) {
				if (
					!isPropertyAssignment(p) &&
					!isShorthandPropertyAssignment(p)
				)
					continue;
				if (!isIdentifier(p.name) && !isStringLiteral(p.name)) continue;
				const key = p.name.text;
				if (!keys.has(key)) continue;
				for (const input of inputs) {
					const f = property(input, key);
					if (!f) continue;
					const other = declarations.get(p);
					if (other) {
						if (f !== other) link(f, other);
						continue;
					}
					declarations.set(p, f);
					f.sites.add(p.name);
					f.writes++;
					reserve(f, checker.getTypeAtLocation(copy));
					changed = true;
				}
			}
		}
	}
	// Independently inferred layouts can coexist after object spread.
	// A colliding slot name would silently overwrite a field even when
	// the original properties happen to have identical types.
	for (const copy of copies) connect(checker.getTypeAtLocation(copy));
	// A spread from a differently typed producer needs a conversion at the
	// copy, while spreads within one layout are already consistent.
	for (const [expr, list] of spreads) {
		const input = checker.getTypeAtLocation(expr);
		for (const f of list) {
			const source = property(input, f.key);
			if (source && source !== f) {
				// The spread cannot change a key. Price both layouts
				// together and propagate escapes in either direction.
				link(source, f);
			}
			if (!source) reserve(f, input);
		}
	}
	for (const expr of externalProps)
		protect(checker.getTypeAtLocation(expr), true);
	for (const src of sources) src.forEachChild(references);
	verifySelectors(graph.externalInputs);

	// Factory definitions may follow uses. A verified visitor receives
	// exactly the local arrays recorded above, never foreign rows.
	// TanStack Query v5 stores paused mutations. A scope can queue a
	// mutation even when online. Without scope or retries, networkMode
	// always never pauses it. Check every observer before treating the
	// variables as a private argument to the local implementation.
	const privateMutations = new Map<Node, Type>();
	function privateMutation(call: CallExpression, options: Node) {
		if (
			!isIdentifier(call.expression) ||
			call.arguments.length !== 1 ||
			!isObjectLiteralExpression(options) ||
			!isReturnStatement(call.parent) ||
			call.parent.parent.kind !== SyntaxKind.Block
		)
			return false;
		const spec = single(call.expression);
		if (
			!spec ||
			!isImportSpecifier(spec) ||
			(spec.propertyName ?? spec.name).text !== 'useMutation'
		)
			return false;
		const imp = spec.parent.parent.parent;
		if (
			!isImportDeclaration(imp) ||
			!isStringLiteral(imp.moduleSpecifier) ||
			imp.moduleSpecifier.text !== '@tanstack/react-query'
		)
			return false;
		const factory = call.parent.parent.parent;
		if (
			!isFunctionDeclaration(factory) ||
			!factory.name ||
			!factory.body ||
			factory.type ||
			!consumed.get(factory.getSourceFile())?.has(factory.name.text) ||
			opaqueModule(factory.getSourceFile()) ||
			factory.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword)
		)
			return false;
		if (mutationObserver) return false;
		const properties = new Map<string, Expression>();
		for (const prop of options.properties) {
			if (
				!isPropertyAssignment(prop) ||
				!isIdentifier(prop.name) ||
				properties.has(prop.name.text) ||
				!/^(networkMode|mutationKey|mutationFn|onSettled)$/.test(
					prop.name.text
				)
			)
				return false;
			properties.set(prop.name.text, prop.initializer);
		}
		const mode = properties.get('networkMode'),
			implementation = properties.get('mutationFn'),
			settled = properties.get('onSettled');
		if (
			!mode ||
			!isStringLiteral(mode) ||
			mode.text !== 'always' ||
			!implementation
		)
			return false;
		if (settled) {
			const signatures = checker.getSignaturesOfType(
				checker.getTypeAtLocation(settled),
				SignatureKind.Call
			);
			const fn =
				signatures.length === 1 &&
				signatures[0]!.declaration?.resolve();
			if (
				!fn ||
				!isArrowFunction(fn) ||
				fn.parameters.length ||
				!local.has(fn.getSourceFile()) ||
				/\barguments\b/.test(fn.getText(fn.getSourceFile()))
			)
				return false;
		}
		let row: Type | undefined;
		const check = (type: Type): boolean => {
			if (type.isUnionType()) return type.getTypes().every(check);
			const signatures = checker.getSignaturesOfType(
				type,
				SignatureKind.Call
			);
			const fn =
				signatures.length === 1 &&
				signatures[0]!.declaration?.resolve();
			if (
				!fn ||
				!isArrowFunction(fn) ||
				!local.has(fn.getSourceFile()) ||
				fn.parameters.length > 1
			)
				return false;
			const param = fn.parameters[0];
			if (!param) return true;
			if (
				!param.type ||
				!isIdentifier(param.name) ||
				param.dotDotDotToken ||
				param.initializer
			)
				return false;
			const t = checker.getTypeAtLocation(param);
			if (!isObjectType(t) || (row && row !== t)) return false;
			row = t;
			return true;
		};
		if (!check(checker.getTypeAtLocation(implementation)) || !row)
			return false;
		const type: Type = row;
		const handlers = new Set<Node>();
		const binding = (id: Identifier) => {
			const p = id.parent;
			let symbol = isShorthandPropertyAssignment(p)
				? checker.getShorthandAssignmentValueSymbol(p)
				: p.kind === SyntaxKind.ExportSpecifier
					? checker.getExportSpecifierLocalTargetSymbol(p)
					: checker.getSymbolAtLocation(id);
			if (symbol && symbol.flags & SymbolFlags.Alias)
				symbol = checker.getAliasedSymbol(symbol);
			return (
				symbol?.declarations?.length === 1 &&
				symbol.declarations[0]?.resolve()
			);
		};
		function constant(node: Node) {
			if (
				isVariableDeclaration(node) &&
				isIdentifier(node.name) &&
				!node.type &&
				node.parent.flags & NodeFlags.Const &&
				isVariableStatement(node.parent.parent) &&
				!node.parent.parent.modifiers?.length
			)
				return node.name;
		}
		const names = new Set([factory.name.text]);
		for (const name of names) {
			for (const ref of refs.get(name) ?? []) {
				if (ref === factory.name || binding(ref) !== factory) continue;
				const invoke = ref.parent;
				if (isImportSpecifier(invoke)) {
					names.add(invoke.name.text);
					continue;
				}
				if (!isCallExpression(invoke) || invoke.expression !== ref)
					return false;
				const client = constant(invoke.parent);
				if (
					!client ||
					!onlyUses(client, id => {
						const access = id.parent;
						if (
							!isPropertyAccessExpression(access) ||
							access.expression !== id
						)
							return false;
						if (access.name.text === 'reset') return true;
						if (access.name.text !== 'mutateAsync') return false;
						const handler = constant(access.parent);
						if (
							!handler ||
							!onlyUses(handler, use => {
								const assignment = use.parent;
								if (
									!isPropertyAssignment(assignment) ||
									assignment.initializer !== use ||
									!isIdentifier(assignment.name)
								)
									return false;
								const field = identify(
									checker.getSymbolAtLocation(assignment.name)
								);
								if (
									!isObjectLiteralExpression(
										assignment.parent
									)
								)
									return false;
								const owner = checker.getContextualType(
									assignment.parent
								);
								const f =
									owner &&
									property(owner, assignment.name.text);
								if (
									!f ||
									f.blocked ||
									f.writes !== 1 ||
									!f.sites.has(assignment.name) ||
									(field && field !== f)
								)
									return false;
								let found = false;
								for (const site of f.sites) {
									if (
										site === assignment.name ||
										isPropertySignatureDeclaration(
											site.parent
										)
									)
										continue;
									const member = site.parent,
										invoke = member.parent;
									if (
										!isPropertyAccessExpression(member) ||
										!isCallExpression(invoke) ||
										invoke.expression !== member ||
										invoke.arguments.length !== 1 ||
										!isObjectLiteralExpression(
											invoke.arguments[0]!
										) ||
										checker.getContextualType(
											invoke.arguments[0]!
										) !== type
									)
										return false;
									found = true;
								}
								return found;
							})
						)
							return false;
						handlers.add(handler.parent);
						return true;
					})
				)
					return false;
			}
		}
		if (!handlers.size) return false;
		for (const handler of handlers) privateMutations.set(handler, type);
		return true;
	}
	for (const [arg, call] of callableArgs)
		if (
			!isCallExpression(call) ||
			(!localVisitors.has(call) &&
				!collectedInput(call, arg) &&
				!privateMutation(call, arg))
		)
			protectCallable(checker.getTypeAtLocation(arg));
	// A callback signature alone does not prove the implementation
	// returns that layout. Check each initializer, including shorthand,
	// and reject later writes, spread aliases and structural lookalikes.
	function localMethod(call: CallExpression, target: Type, index = -1) {
		const access = call.expression;
		if (
			!isPropertyAccessExpression(access) ||
			(index < 0 && call.arguments.length && !awaitedRows.has(call))
		)
			return false;
		const field = identify(checker.getSymbolAtLocation(access.name));
		if (!field || field.blocked || !field.writes || linked.has(field))
			return false;
		let producers = 0;
		for (const site of field.sites) {
			const parent = site.parent;
			if (
				isPropertySignatureDeclaration(parent) ||
				isMethodSignatureDeclaration(parent)
			)
				continue;
			if (
				isPropertyAccessExpression(parent) &&
				isCallExpression(parent.parent) &&
				parent.parent.expression === parent
			)
				continue;
			let value;
			if (isShorthandPropertyAssignment(parent)) {
				const defs =
					checker.getShorthandAssignmentValueSymbol(
						parent
					)?.declarations;
				const decl = defs?.length === 1 && defs[0]?.resolve();
				if (
					!decl ||
					!isVariableDeclaration(decl) ||
					!(decl.parent.flags & NodeFlags.Const)
				)
					return false;
				value = decl.initializer;
			} else if (isPropertyAssignment(parent)) value = parent.initializer;
			if (
				value &&
				index === 0 &&
				isIdentifier(value) &&
				privateMutations.get(single(value)!) === target
			) {
				producers++;
				continue;
			}
			if (!value || !isArrowFunction(value)) return false;
			if (index >= 0) {
				const parameter = value.parameters[index];
				if (
					!parameter ||
					parameter.dotDotDotToken ||
					parameter.initializer ||
					checker.getTypeAtLocation(parameter.name) !== target
				)
					return false;
				producers++;
				continue;
			}
			const sig = checker.getSignaturesOfType(
				checker.getTypeAtLocation(value),
				SignatureKind.Call
			);
			if (sig.length !== 1) return false;
			const returned = checker.getReturnTypeOfSignature(sig[0]!);
			if (awaitedRows.has(call)) {
				if (
					!value.modifiers?.some(
						m => m.kind === SyntaxKind.AsyncKeyword
					) ||
					promiseRow(returned) !== target
				)
					return false;
			} else if (returned !== target) return false;
			producers++;
		}
		return producers === field.writes;
	}
	// Check callback parameters separately. Serializing one argument
	// inside a local implementation need not expose its siblings.
	for (const [arg, call] of methodInputs) {
		const context =
			isObjectLiteralExpression(arg) && checker.getContextualType(arg);
		if (
			!localMethod(
				call,
				context || checker.getTypeAtLocation(arg),
				call.arguments.indexOf(arg)
			)
		)
			protectArgument(arg);
	}
	for (const [call, row] of awaitedRows)
		if (!localMethod(call, row)) protect(row, true);
	// A factory can occur after its callers in source order.
	for (const [call, target] of contextualCalls)
		if (
			handleCalls.has(call) &&
			checker.getNonNullableType(checker.getTypeAtLocation(call)) ===
				target
		)
			continue;
		else if (
			(!visitorResults.has(call) && !localMethod(call, target)) ||
			checker.getTypeAtLocation(call) !== target
		)
			protect(target, true);
	for (const [arg, target] of projectedArgs) {
		const actual = checker.getTypeAtLocation(arg);
		if (!protectFreshMember(arg, actual)) adopt(actual, target);
	}
	// Structural assignment keeps the whole object. JSON serialization of
	// a narrower view also observes the producer's additional fields.
	// Iterate after collecting all edges. Set iteration includes newly
	// discovered producers, so chains and cycles require no recursive walk.
	for (const target of seen) {
		for (const source of producersByType.get(target) ?? [])
			protect(source, true);
		for (const row of payloads.get(target) ?? []) protect(row, true);
	}
	// Object.keys observes extra keys too, but leaves their contents private.
	for (const target of observedKeys)
		for (const source of producersByType.get(target) ?? [])
			if (!observedKeys.has(source) && !seen.has(source)) protect(source);
	if (mapped.size) checkProjections();
	// Anonymous functions acquire the property's name at runtime. Calls,
	// identity comparisons and React dependency lists don't expose it.
	// An extracted function can be inspected through name or bind.
	// The result of && or || can carry the function out of the
	// expression. Follow it until it is consumed as a truth value.
	function truthTest(ref: Node): boolean {
		const use = ref.parent;
		if (
			isPrefixUnaryExpression(use) &&
			use.operator === SyntaxKind.ExclamationToken
		)
			return true;
		if (isConditionalExpression(use)) return use.condition === ref;
		if (
			use.kind === SyntaxKind.IfStatement ||
			use.kind === SyntaxKind.WhileStatement ||
			use.kind === SyntaxKind.DoStatement
		)
			return 'expression' in use && use.expression === ref;
		if (
			isParenthesizedExpression(use) ||
			(isBinaryExpression(use) &&
				(use.operatorToken.kind ===
					SyntaxKind.AmpersandAmpersandToken ||
					use.operatorToken.kind === SyntaxKind.BarBarToken))
		)
			return truthTest(use);
		return false;
	}
	function unobserved(ref: Node) {
		const use = ref.parent;
		return (
			truthTest(ref) ||
			consumed.listener(ref) ||
			(isCallExpression(use) && use.expression === ref) ||
			identityInputs.has(use) ||
			(isBinaryExpression(use) &&
				(use.operatorToken.kind ===
					SyntaxKind.EqualsEqualsEqualsToken ||
					use.operatorToken.kind ===
						SyntaxKind.ExclamationEqualsEqualsToken))
		);
	}
	function privateAlias(binding: Node) {
		let decl = binding;
		while (isBindingElement(decl)) decl = decl.parent.parent;
		if (
			!isVariableDeclaration(decl) ||
			!isVariableStatement(decl.parent.parent) ||
			decl.parent.parent.modifiers?.length
		)
			return false;
		return (
			(isBindingElement(binding) || isVariableDeclaration(binding)) &&
			!!binding.name &&
			isIdentifier(binding.name) &&
			onlyUses(binding.name, ref => {
				const op = ref.parent;
				// A plain assignment replaces the old value without inspecting it.
				return (
					(isBinaryExpression(op) &&
						op.left === ref &&
						op.operatorToken.kind === SyntaxKind.EqualsToken) ||
					unobserved(ref)
				);
			})
		);
	}
	function canReadName(site: Key) {
		const p = site.parent;
		// A key in an indexed access or utility type is erased. It cannot inspect Function.name.
		if (isLiteralTypeNode(p)) return false;
		if (
			isMethodDeclaration(p) ||
			isMethodSignatureDeclaration(p) ||
			isPropertySignatureDeclaration(p) ||
			isPropertyAssignment(p) ||
			isShorthandPropertyAssignment(p)
		)
			return false;
		if (isBindingElement(p)) return !privateAlias(p);
		if (!isPropertyAccessExpression(p) && !isElementAccessExpression(p))
			return true;
		if (
			isVariableDeclaration(p.parent) &&
			p.parent.initializer === p &&
			privateAlias(p.parent)
		)
			return false;
		return !unobserved(p);
	}
	function infersName(site: Key) {
		const p = site.parent;
		if (isMethodDeclaration(p)) return true;
		if (!isPropertyAssignment(p)) return false;
		let v = p.initializer;
		while (
			isAsExpression(v) ||
			isParenthesizedExpression(v) ||
			isNonNullExpression(v)
		)
			v = v.expression;
		return (
			isArrowFunction(v) ||
			isFunctionExpression(v) ||
			isClassExpression(v)
		);
	}
	// A callback can outlive the record and expose its inferred name.
	// Preserve its own name descriptor when enough actual runtime reads
	// pay for the definition. A fresh arrow already has a configurable,
	// non-enumerable, non-writable name, so only its value changes.
	const namedCallbacks = new Map<Field, Expression>();
	function preserveCallbackName(field: Field, sites: Set<Key>) {
		let callback: Expression | undefined;
		let gain = 0;
		for (const site of sites) {
			const p = site.parent;
			if (
				isPropertySignatureDeclaration(p) ||
				isLiteralTypeNode(p) ||
				isMethodSignatureDeclaration(p)
			)
				continue;
			if (
				isPropertyAssignment(p) &&
				p.name === site &&
				isArrowFunction(p.initializer)
			) {
				if (
					callback ||
					p.initializer.parameters.length ||
					/\bObject\b|\\u/.test(p.getSourceFile().text)
				)
					return false;
				callback = p.initializer;
			} else if (!isPropertyAccessExpression(p) || p.name !== site)
				return false;
			gain += Buffer.byteLength(field.key) - 1;
		}
		if (
			!callback ||
			gain <=
				Buffer.byteLength(
					'Object.defineProperty(,"name",{value:' +
						JSON.stringify(field.key) +
						'})'
				)
		)
			return false;
		namedCallbacks.set(field, callback);
		return true;
	}
	const families = new Set(linked.values());
	for (const f of fields) {
		const group = linked.get(f);
		if (group && group.values().next().value !== f) continue;
		const members = group ? [...group] : [f];
		// A column can cost bytes in every row even if there is no dot
		// access. Keep observable names blocked and preserve initializer
		// effects. Price the remaining writes like any other site.
		if (members.some(g => g.blocked) || !members.some(g => g.writes))
			continue;
		const occupied = group
			? new Set(members.flatMap(g => [...g.occupied]))
			: f.occupied;
		const sites = group
			? new Set(members.flatMap(g => [...g.sites]))
			: f.sites;

		const slot = propertySlot(f.key, occupied, sites, true, identities);
		if (!slot) continue;
		if (
			[...sites].some(infersName) &&
			[...sites].some(canReadName) &&
			!preserveCallbackName(f, sites)
		)
			continue;
		for (const g of members) {
			g.occupied.add(slot);
			for (const set of neighbours.get(g) ?? []) set.add(slot);
			g.slot = slot;
		}
	}
	// Three reserves userData for application keys. Join writes and reads
	// across all instances of the declared bag, including aliases. Keep
	// its public name fixed, and reject enumeration or replacement.
	function metadataLayout() {
		const occupied = new Set<string>(
			Object.getOwnPropertyNames(Object.prototype)
		);
		const slots = new Map<string, Field>();
		function add(site: Key, write = false) {
			const key = site.text;
			occupied.add(key);
			let f = slots.get(key);
			if (!f) {
				f = {
					key,
					occupied,
					writes: 0,
					blocked: false,
					sites: new Set<Key>(),
				};
				slots.set(key, f);
			}
			if (write) f.writes++;
			if (key in Object.prototype || key === 'toJSON') f.blocked = true;
			f.sites.add(site);
			return f;
		}
		function access(n: Node): boolean {
			const p = n.parent;
			if (
				isPropertyAccessExpression(p) &&
				p.expression === n &&
				isIdentifier(p.name)
			) {
				const a = p.parent;
				const write =
					isBinaryExpression(a) &&
					a.left === p &&
					a.operatorToken.kind === SyntaxKind.EqualsToken;
				add(p.name, write);
				return true;
			}
			if (
				isVariableDeclaration(p) &&
				p.initializer === n &&
				p.parent.flags & NodeFlags.Const &&
				isVariableStatement(p.parent.parent) &&
				!p.parent.parent.modifiers?.length
			) {
				if (isIdentifier(p.name)) return onlyUses(p.name, access);
				if (!isObjectBindingPattern(p.name)) return false;
				for (const el of p.name.elements) {
					if (!isBindingElement(el) || el.dotDotDotToken)
						return false;
					const site = el.propertyName ?? el.name;
					if (!site || !isIdentifier(site)) return false;
					add(site);
				}
				return true;
			}
			if (
				!isCallExpression(p) ||
				p.arguments[0] !== n ||
				!isPropertyAccessExpression(p.expression)
			)
				return false;
			const decl = checker.getResolvedSignature(p).declaration?.resolve();
			if (
				!decl ||
				!isInterfaceDeclaration(decl.parent) ||
				decl.parent.name.text !== 'ObjectConstructor' ||
				!/lib\..*\.d\.ts$/.test(decl.getSourceFile().fileName)
			)
				return false;
			if (p.expression.name.text === 'keys')
				return (
					isPropertyAccessExpression(p.parent) &&
					p.parent.name.text === 'length'
				);
			if (
				p.expression.name.text !== 'assign' ||
				p.parent.kind !== SyntaxKind.ExpressionStatement ||
				p.arguments.length !== 2
			)
				return false;
			const source = p.arguments[1]!;
			if (!isObjectLiteralExpression(source)) return false;
			for (const prop of source.properties) {
				if (
					!(
						isShorthandPropertyAssignment(prop) ||
						isPropertyAssignment(prop)
					) ||
					!isIdentifier(prop.name)
				)
					return false;
				const f = add(prop.name, true);
				if (isPropertyAssignment(prop)) {
					const value = prop.initializer;
					if (
						isArrowFunction(value) ||
						isFunctionExpression(value) ||
						isClassExpression(value)
					)
						f.blocked = true;
				}
			}
			return true;
		}
		function objectBag(n: Node) {
			const d = checker.getPropertyOfType(
				checker.getTypeAtLocation(n),
				'userData'
			)?.declarations;
			return d?.some(h => isMetadataBag(h.resolve()));
		}
		for (const use of metadataUses) {
			if (isPropertyAccessExpression(use)) {
				if (use.name.text === 'userData') {
					const d = single(use.name);
					if (!d || (isMetadataBag(d) && !access(use))) return;
				} else if (objectBag(use.expression)) return;
			} else if (isElementAccessExpression(use)) {
				if (objectBag(use.expression)) return;
			} else if (isBindingElement(use)) {
				if (objectBag(use.parent)) return;
			} else if (
				isCallExpression(use) &&
				use.arguments[0] &&
				objectBag(use.arguments[0])
			)
				return;
		}
		return [...slots.values()];
	}
	for (const f of metadataFields ?? []) {
		if (
			!f.writes ||
			f.blocked ||
			[...f.sites].some(k => declarations.has(k.parent))
		)
			continue;
		const slot = propertySlot(f.key, f.occupied, f.sites, true, identities);
		if (!slot) continue;
		f.occupied.add(slot);
		f.slot = slot;
		fields.add(f);
	}
	// A private factory result can be spread into a destructured
	// component alongside unrelated explicit attributes. Check both
	// functions' callers and reserve every destination prop, including
	// optional keys with no value in the producer.
	const visitedProps = new Set<Node>();
	function factoryProps(id: Identifier) {
		const spread = id.parent;
		if (
			!isJsxSpreadAttribute(spread) ||
			!(
				isJsxSelfClosingElement(spread.parent.parent) ||
				isJsxOpeningElement(spread.parent.parent)
			)
		)
			return;
		const tag = spread.parent.parent;
		if (!isIdentifier(tag.tagName)) return;
		const resolve = (id: Identifier) => {
			let s = checker.getSymbolAtLocation(id);
			if (s && s.flags & SymbolFlags.Alias)
				s = checker.getAliasedSymbol(s);
			return s?.declarations?.length === 1
				? s.declarations[0]?.resolve()
				: undefined;
		};
		const view = resolve(tag.tagName),
			binding = single(id);
		if (
			!view ||
			!isFunctionDeclaration(view) ||
			!view.body ||
			view.parameters.length !== 1 ||
			view.typeParameters?.length ||
			!local.has(view.getSourceFile()) ||
			/\b(arguments|eval)\b/.test(
				view.body.getText(view.getSourceFile())
			) ||
			!binding ||
			!isVariableDeclaration(binding) ||
			!isIdentifier(binding.name) ||
			binding.type ||
			!(binding.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(binding.parent.parent) ||
			binding.parent.parent.parent.kind !== SyntaxKind.Block
		)
			return;
		const param = view.parameters[0]!,
			call = binding.initializer;
		if (
			!param.type ||
			!isTypeLiteralNode(param.type) ||
			!isObjectBindingPattern(param.name) ||
			param.initializer ||
			!call ||
			visitedProps.has(binding)
		)
			return;
		visitedProps.add(binding);
		function producer(value: Expression) {
			if (isObjectLiteralExpression(value)) return value;
			if (!isCallExpression(value) || !isIdentifier(value.expression))
				return;
			const fn = resolve(value.expression);
			if (
				!fn ||
				!isFunctionDeclaration(fn) ||
				!fn.body ||
				!fn.name ||
				fn.type ||
				fn.asteriskToken ||
				fn.typeParameters?.length ||
				!local.has(fn.getSourceFile()) ||
				routeExport(fn.name.text, checker, fn) ||
				!soleComponentUse(fn, value.expression)
			)
				return;
			const ret = fn.body.statements.at(-1);
			if (
				!ret ||
				!isReturnStatement(ret) ||
				!ret.expression ||
				!isObjectLiteralExpression(ret.expression)
			)
				return;
			function extra(n: Node): boolean {
				if (n === ret || isFunctionLikeDeclaration(n)) return false;
				return (
					isReturnStatement(n) ||
					!!n.forEachChild(c => extra(c) || undefined)
				);
			}
			if (extra(fn.body)) return;
			return ret.expression;
		}
		const literal = producer(call);
		if (!literal) return;
		const reserved = new Set<string>([
			'key',
			'ref',
			'children',
			'__source',
			'__self',
			'__proto__',
			'constructor',
			'then',
		]);
		const tags = new Set<Identifier>();
		const projections: Identifier[] = [];
		if (
			!onlyUses(binding.name, ref => {
				const p = ref.parent;
				if (
					isJsxSpreadAttribute(p) &&
					(isJsxSelfClosingElement(p.parent.parent) ||
						isJsxOpeningElement(p.parent.parent))
				) {
					const site = p.parent.parent;
					if (
						!isIdentifier(site.tagName) ||
						resolve(site.tagName) !== view
					)
						return false;
					tags.add(site.tagName);
					for (const attr of site.attributes.properties) {
						if (attr === p) continue;
						if (!isJsxAttribute(attr) || !isIdentifier(attr.name))
							return false;
						reserved.add(attr.name.text);
					}
					return true;
				}
				if (
					!isPropertyAccessExpression(p) ||
					p.expression !== ref ||
					!isIdentifier(p.name) ||
					(isCallExpression(p.parent) && p.parent.expression === p)
				)
					return false;
				projections.push(p.name);
				return true;
			}) ||
			!soleComponentUse(view, tag.tagName, tags, reserved)
		)
			return;
		const columns = new Map<string, Key[]>();
		for (const m of param.type.members) {
			if (!isPropertySignatureDeclaration(m) || !isIdentifier(m.name))
				return;
			if (!reserved.has(m.name.text)) columns.set(m.name.text, [m.name]);
			reserved.add(m.name.text);
		}
		for (const el of param.name.elements) {
			if (!isBindingElement(el) || el.dotDotDotToken) return;
			const k = el.propertyName ?? el.name;
			if (!k || !isIdentifier(k)) return;
			columns.get(k.text)?.push(k);
		}
		const producers = new Set<string>();
		for (const prop of literal.properties) {
			if (
				!(
					isPropertyAssignment(prop) ||
					isShorthandPropertyAssignment(prop)
				) ||
				!isIdentifier(prop.name)
			)
				return;
			const key = prop.name.text;
			reserved.add(key);
			if (
				isPropertyAssignment(prop) &&
				(isArrowFunction(prop.initializer) ||
					isClassExpression(prop.initializer) ||
					isFunctionExpression(prop.initializer))
			)
				continue;
			columns.get(key)?.push(prop.name);
			producers.add(key);
		}
		for (const name of projections) {
			reserved.add(name.text);
			columns.get(name.text)?.push(name);
		}
		for (const [key, sites] of columns) {
			if (
				!producers.has(key) ||
				key in Object.prototype ||
				sites.some(site => declarations.get(site.parent)?.slot)
			)
				continue;
			const slot = propertySlot(key, reserved, sites, true, identities);
			if (!slot) continue;
			reserved.add(slot);
			fields.add({
				key,
				occupied: reserved,
				sites: new Set(sites),
				blocked: false,
				writes: 1,
				slot,
			});
		}
	}
	for (const id of propSpreads) factoryProps(id);

	function lazyColumn(
		key: Identifier,
		sites: Set<Key>,
		reserved: Set<string>,
		labels?: Set<string>
	) {
		if (
			reserved.has(key.text) ||
			key.text in Object.prototype ||
			[...sites].some(site => declarations.get(site.parent)?.slot)
		)
			return;
		const slot = propertySlot(
			key.text,
			new Set([...reserved, ...(labels ?? [])]),
			[...sites],
			true,
			identities
		);
		if (!slot) return;
		reserved.add(slot);
		fields.add({
			key: key.text,
			occupied: reserved,
			sites,
			blocked: false,
			writes: 1,
			slot,
		});
	}
	const seenRows = new Set<Node>();
	for (const key of lazyLayouts.keys()) {
		const row = key.parent.parent;
		if (!isObjectLiteralExpression(row) || seenRows.has(row)) continue;
		seenRows.add(row);
		const columns = new Map<Identifier, LazyLayout>();
		for (const p of row.properties) {
			if (!isShorthandPropertyAssignment(p) || !isIdentifier(p.name))
				break;
			const plan = lazyLayouts.get(p.name);
			if (!plan) break;
			columns.set(p.name, plan);
		}
		if (columns.size !== row.properties.length) continue;
		const reserved = new Set([
			'then',
			'ref',
			'key',
			'children',
			'__self',
			'__source',
			'__proto__',
		]);
		const labels = new Set([...columns.keys()].map(k => k.text));
		if (
			labels.size !== columns.size ||
			[...labels].some(k => reserved.has(k) || k in Object.prototype)
		)
			continue;
		let exact = true;
		for (const plan of columns.values())
			for (const site of plan.fields) {
				const type = site.parent.parent;
				if (
					isTypeLiteralNode(type) &&
					!type.members.every(
						m =>
							isPropertySignatureDeclaration(m) &&
							isIdentifier(m.name) &&
							labels.has(m.name.text)
					)
				)
					exact = false;
			}
		if (!exact) continue;
		for (const [outer, sites] of lazyLayouts.get(key)!.envelopes)
			lazyColumn(outer, sites, new Set(reserved));
		for (const [name, plan] of columns)
			lazyColumn(name, plan.fields, reserved, labels);
	}
	const names = new Map<Key, string>();
	const edits = new Map<SourceFile, Edit[]>();
	// A private Zod transform can produce the destination layout directly.
	// The schema keys and the callback input are still public. Only accept
	// one immediate parse spread so another consumer cannot see changed keys.
	function transformedSpread(expr: Node, changes: Field[]) {
		if (
			!isCallExpression(expr) ||
			!isPropertyAccessExpression(expr.expression) ||
			expr.expression.name.text !== 'parse' ||
			!isIdentifier(expr.expression.expression)
		)
			return false;
		const ref = expr.expression.expression;
		const d = single(ref);
		if (
			!d ||
			!isVariableDeclaration(d) ||
			!isIdentifier(d.name) ||
			d.type ||
			!(d.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(d.parent.parent) ||
			d.parent.parent.modifiers?.length ||
			!d.initializer ||
			!isCallExpression(d.initializer)
		)
			return false;
		const transform = d.initializer,
			prop = transform.expression,
			cb = transform.arguments[0];
		if (
			!isPropertyAccessExpression(prop) ||
			prop.name.text !== 'transform' ||
			!isCallExpression(prop.expression) ||
			transform.arguments.length !== 1 ||
			!cb ||
			!isArrowFunction(cb) ||
			cb.modifiers?.length ||
			cb.type ||
			cb.parameters.length !== 1
		)
			return false;
		const create = prop.expression.expression;
		if (
			!isPropertyAccessExpression(create) ||
			create.name.text !== 'object' ||
			!isIdentifier(create.expression)
		)
			return false;
		const imported = single(create.expression);
		if (
			!imported ||
			!isImportSpecifier(imported) ||
			(imported.propertyName ?? imported.name).text !== 'z'
		)
			return false;
		const stmt = imported.parent.parent.parent;
		if (
			!isImportDeclaration(stmt) ||
			!isStringLiteral(stmt.moduleSpecifier) ||
			stmt.moduleSpecifier.text !== 'zod' ||
			!onlyUses(d.name, id => id === ref)
		)
			return false;
		let row = cb.body;
		while (isParenthesizedExpression(row)) row = row.expression;
		if (!isObjectLiteralExpression(row)) return false;
		const overrides = new Map<string, Identifier>();
		let input: Identifier | undefined;
		for (const p of row.properties) {
			if (
				isSpreadAssignment(p) &&
				p === row.properties[0] &&
				isIdentifier(p.expression) &&
				single(p.expression) === cb.parameters[0]
			) {
				input = p.expression;
				continue;
			}
			if (
				!isPropertyAssignment(p) ||
				!isIdentifier(p.name) ||
				overrides.has(p.name.text) ||
				p.name.text === '__proto__' ||
				infersName(p.name)
			)
				return false;
			overrides.set(p.name.text, p.name);
		}
		if (
			changes.some(
				f =>
					f.key === 'then' ||
					!overrides.has(f.key) ||
					overrides.has(f.slot!) ||
					names.has(overrides.get(f.key)!)
			)
		)
			return false;
		if (input) {
			// Exclude overwritten input fields from the spread. Object rest keeps
			// optional presence, unmodified keys and enumerable symbols intact.
			const src = input.getSourceFile(),
				out = edits.get(src) ?? [];
			const omit = changes.map(({ key }, i) => key + ':_' + i).join(',');
			const v = input.getText(src);
			out.push([
				input.getStart(src),
				input.end,
				'(({' + omit + ',...rest}:typeof ' + v + ')=>rest)(' + v + ')',
			]);
			edits.set(src, out);
		}
		for (const f of changes) names.set(overrides.get(f.key)!, f.slot!);
		return true;
	}

	function rebuild() {
		for (const group of families)
			if ([...group].some(f => !f.slot))
				for (const f of group) f.slot = undefined;
		names.clear();
		edits.clear();
		for (const [field, callback] of namedCallbacks) {
			if (!field.slot) continue;
			const src = callback.getSourceFile(),
				out = edits.get(src) ?? [];
			const start = callback.getStart(src);
			out.push(
				[start, start, 'Object.defineProperty('],
				[
					callback.end,
					callback.end,
					',"name",{value:' + JSON.stringify(field.key) + '})',
				]
			);
			edits.set(src, out);
		}
		for (const f of fields)
			if (f.slot) for (const k of f.sites) names.set(k, f.slot);
		for (const [expr, list] of spreads) {
			const t = checker.getTypeAtLocation(expr);
			const changes = list.filter(
				f =>
					f.slot &&
					(t.flags & TypeFlags.Any ||
						checker.getPropertyOfType(t, f.key)) &&
					!property(t, f.key)
			);
			if (!changes.length || transformedSpread(expr, changes)) continue;
			const src = expr.getSourceFile();
			const out = edits.get(src) ?? [];
			// Copy before moving keys so getters run once in spread order. Preserve
			// missing optionals, enumerable symbols and the producer's original keys.
			// Remap the inferred result type too. Returning any here could
			// hide unrelated mistakes from the second type check.
			const body = changes
				.map(
					({ key, slot }) =>
						`if(Object.prototype.hasOwnProperty.call(o,"${key}")){o.${slot}=o.${key};delete o.${key}}`
				)
				.join('');
			const mapping = changes
				.map(({ key, slot }) => `K extends "${key}"?"${slot}":`)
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
		graph,
		edits,
		field: (s: TsSymbol) => identify(s)?.slot,
		verifyWrites(closed: (site: Key, unread: boolean) => boolean) {
			let changed = false;
			for (const f of inferred) {
				if (!f.slot || privateProjections.has(f)) continue;
				// The read can be on the declared destination of a spread.
				// A signature alone gives no evidence of a runtime read.
				const unread =
					f.writes === f.sites.size &&
					![...(linked.get(f) ?? [])].some(peer =>
						[...peer.sites].some(
							site =>
								isPropertyAccessExpression(site.parent) ||
								isElementAccessExpression(site.parent) ||
								isBindingElement(site.parent)
						)
					);
				for (const site of f.sites)
					if (!closed(site, unread)) {
						f.slot = undefined;
						changed = true;
						break;
					}
			}
			if (changed) rebuild();
		},
		rejectMismatches(nodes: Expression[]) {
			let changed = false;
			for (const node of nodes) {
				const context = checker.getContextualType(node);
				if (!context) continue;
				let target: Type = checker.getNonNullableType(context);
				let actual = checker.getNonNullableType(
					checker.getTypeAtLocation(node)
				);
				// An array argument can be a projection of a wider row.
				// Roll back only the keys whose two spellings disagree,
				// leaving sibling fields and other imported models intact.
				const seen = new Set<Type>();
				while (
					target.isTypeReference() &&
					actual.isTypeReference() &&
					checker.isArrayType(target) &&
					checker.isArrayType(actual) &&
					!seen.has(target)
				) {
					seen.add(target);
					const row: Type | undefined =
						checker.getTypeArguments(target)[0];
					const input = checker.getTypeArguments(actual)[0];
					if (!row || !input) break;
					target = row;
					actual = input;
				}
				for (const p of checker.getPropertiesOfType(
					checker.getNonNullableType(target)
				)) {
					const field = identify(p);
					const source = property(actual, p.name);
					if (source?.slot === field?.slot) continue;
					for (const f of [source, field]) {
						if (!f?.slot) continue;
						f.slot = undefined;
						changed = true;
					}
				}
			}
			if (changed) rebuild();
			return changed;
		},
		// A structural incompatibility can originate in an imported
		// definition. Drop local definitions first so unrelated reads in
		// a component don't veto a model used throughout the site.
		rejectDependencies(files: Set<string>) {
			const byName = new Map<string, SourceFile>(
				sources.map(source => [source.fileName, source])
			);
			for (const name of files) {
				const src = byName.get(name);
				if (!src) continue;
				for (const statement of src.statements) {
					if (
						!isImportDeclaration(statement) &&
						!isExportDeclaration(statement)
					)
						continue;
					const spec = statement.moduleSpecifier;
					if (!spec) continue;
					for (const d of checker.getSymbolAtLocation(spec)
						?.declarations ?? []) {
						const dep = d.resolve()?.getSourceFile();
						if (dep) files.add(dep.fileName);
					}
				}
			}
			return this.reject(files, true, true);
		},
		reject(files: Set<string>, dependencies: boolean, reads: boolean) {
			let changed = false;
			for (const f of fields)
				if (
					f.slot &&
					// An incompatible declared type can share a file with a
					// locally inferred producer. Retry the declared layouts first.
					(dependencies || !inferred.has(f)) &&
					[...f.sites].some(
						n =>
							// Contextual object writes adopt imported declarations.
							// A write in the failing module does not make it
							// the owner of that layout.
							(reads ||
								isPropertySignatureDeclaration(n.parent) ||
								(dependencies && declarations.has(n.parent))) &&
							files.has(n.getSourceFile().fileName)
					)
				) {
					f.slot = undefined;
					changed = true;
				}
			if (changed) rebuild();
			return changed;
		},
	};
}
