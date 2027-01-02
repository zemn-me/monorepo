import { resolve } from 'node:path';
import {
	type CallExpression,
	type Identifier,
	isArrayBindingPattern,
	isArrayLiteralExpression,
	isArrowFunction,
	isAsExpression,
	isBinaryExpression,
	isBindingElement,
	isBlock,
	isCallExpression,
	isCallSignatureDeclaration,
	isClassDeclaration,
	isClassExpression,
	isComputedPropertyName,
	isConditionalExpression,
	isConditionalTypeNode,
	isElementAccessExpression,
	isExportDeclaration,
	isExportSpecifier,
	isExpressionStatement,
	isExternalModule,
	isForInStatement,
	isForOfStatement,
	isFunctionDeclaration,
	isFunctionExpression,
	isFunctionLikeDeclaration,
	isFunctionTypeNode,
	isGetAccessorDeclaration,
	isIdentifier,
	isIfStatement,
	isImportDeclaration,
	isImportSpecifier,
	isIndexSignatureDeclaration,
	isInterfaceDeclaration,
	isIntersectionTypeNode,
	isJSDocOptionalType,
	isJSDocParameterTag,
	isJSDocReturnTag,
	isJSDocTypeExpression,
	isJsxAttribute,
	isJsxClosingElement,
	isJsxElement,
	isJsxExpression,
	isJsxFragment,
	isJsxOpeningElement,
	isJsxSelfClosingElement,
	isJsxSpreadAttribute,
	isLiteralTypeNode,
	isMappedTypeNode,
	isMethodDeclaration,
	isMethodSignatureDeclaration,
	isNamedImports,
	isNewExpression,
	isNonNullExpression,
	isNumericLiteral,
	isObjectBindingPattern,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isParenthesizedExpression,
	isPostfixUnaryExpression,
	isPrefixUnaryExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertySignatureDeclaration,
	isReturnStatement,
	isSatisfiesExpression,
	isSetAccessorDeclaration,
	isShorthandPropertyAssignment,
	isSpreadAssignment,
	isSpreadElement,
	isStringLiteral,
	isTypeAliasDeclaration,
	isTypeLiteralNode,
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
import { createFileSystemLayer } from 'typescript/fs';
import {
	API,
	type Checker,
	ElementFlags,
	isNumberLiteralType,
	isStringLiteralType,
	JsxEmit,
	SignatureKind,
	SymbolFlags,
	type Type,
	TypeFlags,
} from 'typescript/sync';

// Nonconstant elements of a tuple or structural row.
export function wrapperFields(type: Type, checker: Checker) {
	let members: readonly Type[];
	if (type.isTupleType()) {
		const flags = type.getTarget().elementFlags;
		members = checker.getTypeArguments(type).flatMap((arg, i) => {
			// Optional slots include undefined. Rest slots carry their element.
			const parts =
				flags[i] === ElementFlags.Optional && arg.isUnionType()
					? arg.getTypes()
					: [arg];
			return parts.map(t => {
				// Plain array layers do not introduce fields. Leave named
				// aliases for the guarded descent in recordInput.
				while (
					t.isTypeReference() &&
					!t.getAliasSymbol() &&
					checker.isArrayType(t)
				)
					t = checker.getTypeArguments(t)[0]!;
				return t;
			});
		});
	} else {
		if (!type.isObjectType() || type.isTypeReference()) return;
		const row = type.getSymbol()?.declarations?.[0]?.resolve();
		if (
			!row ||
			!isTypeLiteralNode(row) ||
			!row.members.every(isPropertySignatureDeclaration)
		)
			return;
		members = checker.getTypeOfSymbol(checker.getPropertiesOfType(type));
	}
	return members.filter(field => !(field.flags & TypeFlags.Primitive));
}
// A tuple or row maps to one parameter when every nonconstant
// position carries that same input.
function wrappedInput(type: Type, checker: Checker) {
	const fields = wrapperFields(type, checker);
	if (fields?.length && fields.every(field => field.id === fields[0]!.id))
		return fields[0];
}

export type VariadicStep = {
	period: number;
	input?: (string | number | null)[];
	front: boolean;
	path: (string | null)[];
};
export const variadicSteps = new WeakMap<Type, VariadicStep>();
// Descend through written type arguments only. Expanding an alias body
// here can generate a fresh recursive instantiation indefinitely.
function containsArgument(owner: Type, nested: Type, checker: Checker) {
	const seen = new Set<number>();
	const todo = [...owner.getAliasTypeArguments()];
	for (const t of todo) {
		if (t.id === nested.id) return true;
		if (seen.has(t.id)) continue;
		seen.add(t.id);
		if (t.getAliasSymbol()) todo.push(...t.getAliasTypeArguments());
		else if (
			t.isTypeReference() &&
			(t.isTupleType() || checker.isArrayType(t))
		)
			todo.push(...checker.getTypeArguments(t));
	}
	return false;
}
// Trace the single input through a chain of fixed rows, arrays and tuples.
// A recursive alias can produce a fresh type on every step.
export function recordInput(t: Type, checker: Checker, arraysOnly = false) {
	let fixedSpread = false,
		nonempty = false;
	const seen = new Set<number>();
	const last = new Map<number, Type>(),
		rows: number[] = [];
	while (!t.isTypeParameter()) {
		// The true arm of a conditional can narrow an array element to
		// a substitution. Its base still identifies the growing input.
		if (
			arraysOnly &&
			t.isSubstitutionType() &&
			t.getBaseType().isTypeParameter()
		) {
			t = t.getBaseType();
			break;
		}
		if (variadicSteps.has(t) || seen.has(t.id)) return;
		seen.add(t.id);
		const owner = t.getAliasSymbol();
		if (owner) {
			const prev = last.get(owner.id);
			// Box<Box<T>> descends into a written argument. A fresh
			// recursive instantiation of Box does not.
			if (
				prev &&
				(prev.id === t.id || !containsArgument(prev, t, checker))
			)
				return;
			last.set(owner.id, t);
		}
		if (t.isTypeReference() && checker.isArrayType(t)) {
			t = checker.getTypeArguments(t)[0]!;
			continue;
		}
		if (arraysOnly) return;
		const row = wrappedInput(t, checker);
		if (!row) return;
		if (!t.isTupleType()) rows.push(t.id);
		else {
			const flags = t.getTarget().elementFlags;
			const first = flags.indexOf(ElementFlags.Variadic);
			if (first >= 0) {
				const last = flags.lastIndexOf(ElementFlags.Variadic);
				const head = flags.slice(0, first),
					tail = flags.slice(last + 1);
				// When spreads merge, a required prefix on the first spread
				// or suffix on the last still adds a position every cycle.
				const grows = (side: typeof head) =>
					side.includes(ElementFlags.Required) &&
					!side.includes(ElementFlags.Rest);
				if (!grows(head) && !grows(tail)) {
					if (flags.includes(ElementFlags.Rest)) return;
					if (
						!flags.some(
							f =>
								f &
								(ElementFlags.Required | ElementFlags.Optional)
						)
					) {
						if (first === last) return;
						nonempty = true;
					}
					fixedSpread = true;
				}
			}
		}
		t = row;
	}
	return {
		input: t,
		rows,
		accepts(value: Type) {
			// Interior positions and optional suffixes can fold into
			// open arrays. Duplicating an empty tuple is an identity.
			return (
				!fixedSpread ||
				(value.isTupleType() &&
					(!nonempty || value.getTarget().elementFlags.length > 0) &&
					!value
						.getTarget()
						.elementFlags.some(
							f => f & (ElementFlags.Rest | ElementFlags.Variadic)
						))
			);
		},
	};
}

// getNonNullableType can turn a nullable conditional into an intersection.
// Strip only explicit null and undefined alternatives around the test.
export function conditionalMember(type: Type) {
	if (type.isUnionType()) {
		const parts = type
			.getTypes()
			.filter(t => !(t.flags & TypeFlags.Nullable));
		if (parts.length !== 1) return;
		type = parts[0]!;
	}
	return type.isConditionalType() ? type : undefined;
}

// An array element adds no fields beyond the input's protected payload.
// Check the binding identity, including infer variables introduced in aliases.
export function arrayElementMember(
	type: Type,
	owner: number,
	checker: Checker
) {
	const input = (t: Type) =>
		t.isTypeParameter() && t.getSymbol()?.id === owner;
	if (type.isIndexedAccessType())
		return input(type.getObjectType()) &&
			type.getIndexType().flags & TypeFlags.Number
			? 'element'
			: undefined;
	if (!type.isConditionalType() || !input(type.getCheckType())) return false;
	const pattern = type.getExtendsType();
	if (
		!pattern.isTypeReference() ||
		!checker.isArrayType(pattern) ||
		!(type.getFalseType().flags & TypeFlags.Never)
	)
		return false;
	const [element] = checker.getTypeArguments(pattern);
	const [variable, extra] = type.getRoot().inferTypeParameters;
	const result = type.getTrueType();
	if (
		!variable ||
		extra ||
		element?.id !== variable.id ||
		result.id !== variable.id
	)
		return;
	// The previous payload is an array or tuple at every recursive edge.
	// A readonly array of unknown elements therefore always matches.
	const constraint = variable.getConstraint();
	if (
		constraint &&
		!(
			constraint.flags &
			(TypeFlags.AnyOrUnknown | TypeFlags.NonPrimitive)
		) &&
		!(
			constraint.isTypeReference() &&
			checker.isArrayType(constraint) &&
			constraint.getSymbol()?.name === 'ReadonlyArray' &&
			checker.getTypeArguments(constraint)[0]!.flags &
				TypeFlags.AnyOrUnknown
		)
	)
		return 'constrained';
	return pattern.getSymbol()?.name === 'ReadonlyArray'
		? 'element'
		: 'mutable';
}

function recordSymbol(type: Type) {
	return type.isTypeReference()
		? type.getTarget().getSymbol()
		: type.getAliasSymbol();
}
function recordArguments(type: Type, checker: Checker) {
	return type.isTypeReference()
		? checker.getTypeArguments(type)
		: type.getAliasTypeArguments();
}
type RecordLink =
	| { from: number; grows: boolean }
	| { from: undefined; grows: false; constant: number };
// Each branch can rearrange arguments or add arrays or fixed rows.
// Prove this on the declaration before substituting concrete inputs.
function recordBranches(type: Type, checker: Checker, callableFields: boolean) {
	if (!type.isObjectType() && !type.isIntersectionType()) return;
	const target = type.isTypeReference() ? type.getTarget() : undefined;
	if (
		target
			? !target.isClassOrInterface() || !target.getTypeParameters().length
			: !type.getAliasTypeArguments().length
	)
		return;
	const payloads = recordArguments(type, checker);
	const symbol = recordSymbol(type);
	if (!symbol || symbol.declarations?.length !== 1) return;
	const decl = symbol.declarations[0]!.resolve();
	if (
		!decl ||
		!(isInterfaceDeclaration(decl) || isTypeAliasDeclaration(decl)) ||
		decl.typeParameters?.length !== payloads.length
	)
		return;
	const parameters = decl.typeParameters;
	let params: number[] | undefined;
	function parameter(t: Type) {
		params ??= parameters.map(p => checker.getTypeAtLocation(p.name).id);
		return params.indexOf(t.id);
	}
	let shape = isInterfaceDeclaration(decl)
		? !decl.heritageClauses?.length && decl
		: isTypeLiteralNode(decl.type) && decl.type;
	// A primitive mapping contributes no recursive edges. A direct
	// T[K] over keyof T only exposes values already protected by walking
	// the payload and each of its checked wrappers.
	if (isTypeAliasDeclaration(decl) && isIntersectionTypeNode(decl.type)) {
		for (const part of decl.type.types) {
			if (!shape && isTypeLiteralNode(part)) {
				shape = part;
				continue;
			}
			if (!isMappedTypeNode(part)) {
				// The payload itself or arrays of it expose only tracked fields.
				const partInput = recordInput(
					checker.getTypeAtLocation(part),
					checker,
					true
				);
				if (!partInput || parameter(partInput.input) < 0) return;
				continue;
			}
			if (part.nameType || !part.type) return;
			const value = checker.getTypeAtLocation(part.type);
			if (value.flags & TypeFlags.Primitive) continue;
			const key = checker.getTypeAtLocation(part.typeParameter.name);
			const domain = key.isTypeParameter()
				? key.getConstraint()
				: undefined;
			if (
				!domain?.isIndexType() ||
				parameter(domain.getTarget()) < 0 ||
				!value.isIndexedAccessType() ||
				value.getObjectType().id !== domain.getTarget().id ||
				value.getIndexType().id !== key.id
			)
				return;
		}
	}
	if (
		!shape ||
		!shape.members.every(
			field =>
				(callableFields && isCallSignatureDeclaration(field)) ||
				isMethodSignatureDeclaration(field) ||
				isPropertySignatureDeclaration(field) ||
				isIndexSignatureDeclaration(field)
		)
	)
		return;
	function link(t: Type): RecordLink | undefined {
		const origin = recordInput(t, checker);
		if (!origin) return;
		const from = parameter(origin.input);
		if (from >= 0 && origin.accepts(payloads[from]!))
			return { from, grows: origin.input.id !== t.id };
	}
	// Array layers around payloads and scalars introduce no property
	// names. Treating Array<T> as an opaque sibling instead would require
	// the protected payload to stay fixed on every cycle.
	function payloadArray(type: Type) {
		if (!type.isTypeReference()) return false;
		const elements: Type[] = [type];
		const seen = new Set<number>();
		for (const t of elements) {
			if (seen.has(t.id)) continue;
			seen.add(t.id);
			if (t.flags & TypeFlags.Primitive || parameter(t) >= 0) continue;
			if (t.getAliasSymbol()) {
				// An expanding alias can allocate fresh IDs forever.
				const origin = recordInput(t, checker, true);
				if (!origin || parameter(origin.input) < 0) return false;
			} else if (t.isUnionType()) elements.push(...t.getTypes());
			else if (t.isTypeReference() && checker.isArrayType(t))
				elements.push(...checker.getTypeArguments(t));
			else return false;
		}
		return true;
	}
	function key(t: Type) {
		return t.isIndexType() && parameter(t.getTarget()) >= 0;
	}
	function resultPart(t: Type, local?: Set<number>): boolean {
		if (
			t.flags & (TypeFlags.Primitive | TypeFlags.Void) ||
			local?.has(t.id) ||
			parameter(t) >= 0 ||
			key(t)
		)
			return true;
		if (!t.isIndexedAccessType() || parameter(t.getObjectType()) < 0)
			return false;
		const index = t.getIndexType();
		return key(index) || !!local?.has(index.id);
	}
	let methodInputs = false;
	let index: Type | undefined;
	const inputs = payloads.flatMap(t =>
		t.isUnionType() ? t.getTypes() : [t]
	);
	const edges: { next: Type; id: number; links: RecordLink[] }[] = [];
	const rows: Type[] = [];
	for (const field of shape.members) {
		// Calls do not add property edges. Their parameters can expose
		// any payload; protectCallable also follows the finite set of
		// declaration sites named by the signature.
		if (isCallSignatureDeclaration(field)) {
			methodInputs ||= field.parameters.length > 0;
			continue;
		}
		if (isMethodSignatureDeclaration(field)) {
			if (!field.type) return;
			const result = checker.getTypeAtLocation(field.type);
			// Symbols can carry an iterator protocol that yields only
			// already-protected payloads, their keys or their values.
			if (isComputedPropertyName(field.name)) {
				if (
					field.parameters.length ||
					field.typeParameters?.length ||
					!(
						checker.getTypeAtLocation(field.name.expression).flags &
						TypeFlags.UniqueESSymbol
					) ||
					!result.isTypeReference()
				)
					return;
				const symbol = result.getTarget().getSymbol();
				if (
					!symbol ||
					!/^(Async)?(Iterable)?Iterator$/.test(symbol.name) ||
					!symbol.declarations?.every(d =>
						/[/\\]lib\.[^/\\]+\.d\.ts$/.test(
							d.resolve()?.getSourceFile().fileName ?? ''
						)
					)
				)
					return;
				const [yielded, ...rest] = checker.getTypeArguments(result);
				if (
					!yielded ||
					!rest.every(
						t =>
							t.flags &
							(TypeFlags.Any | TypeFlags.Unknown | TypeFlags.Void)
					)
				)
					return;
				const parts = yielded.isTupleType()
					? checker.getTypeArguments(yielded)
					: [yielded];
				if (!parts.every(t => resultPart(t))) return;
				continue;
			}
			// An unconstrained method-local argument or a payload key
			// introduces no additional declared record slots.
			if (!isIdentifier(field.name)) return;
			const local = new Set<number>();
			for (const p of field.typeParameters ?? []) {
				if (
					p.defaultType ||
					(p.constraint &&
						!key(checker.getTypeAtLocation(p.constraint)))
				)
					return;
				local.add(checker.getTypeAtLocation(p.name).id);
			}
			for (const p of field.parameters) {
				let input = p.type;
				if (!input) return;
				if (isFunctionTypeNode(input)) {
					// A callback receives the same protected values that
					// a method may return. Its result flows into the method.
					if (
						input.typeParameters?.length ||
						!input.parameters.every(
							arg =>
								arg.type &&
								resultPart(
									checker.getTypeAtLocation(arg.type),
									local
								)
						)
					)
						return;
					input = input.type;
				}
				const arg = checker.getTypeAtLocation(input);
				if (parameter(arg) >= 0) {
					methodInputs = true;
					continue;
				}
				if (
					!(arg.flags & (TypeFlags.Primitive | TypeFlags.Void)) &&
					!local.has(arg.id) &&
					!key(arg)
				)
					return;
			}
			// map<U>(f:(x:T)=>U): Chain<U> reuses the same row.
			// Substitution may only forward an owner or method parameter.
			if (resultPart(result, local)) continue;
			if (
				recordSymbol(result)?.id !== symbol.id ||
				!recordArguments(result, checker).every(
					arg => parameter(arg) >= 0 || local.has(arg.id)
				)
			)
				return;
			continue;
		}
		let name: string | undefined;
		if (isPropertySignatureDeclaration(field) && isIdentifier(field.name))
			name = field.name.text;
		else if (isIndexSignatureDeclaration(field) && !index) {
			const indices = checker.getIndexInfosOfType(type);
			const info = indices[0];
			if (
				indices.length !== 1 ||
				!info ||
				!(info.keyType.flags & (TypeFlags.String | TypeFlags.Number))
			)
				return;
			index = info.valueType;
		} else return;
		if (!field.type) return;
		// A conditional may select a different inline record at the next
		// step. Inspect both written layouts before following the selected
		// edge. Array layers alone cannot introduce new property names.
		const value = checker.getTypeAtLocation(field.type);
		// A named conditional can hide the recursive edge. Use the checked
		// substitution so its parameter belongs to the consuming declaration.
		// Null and undefined alternatives expose no additional properties.
		if (
			parameters.length === 1 &&
			(value.isConditionalType() || value.isIndexedAccessType()) &&
			(payloads[0]!.isTupleType() || checker.isArrayType(payloads[0]!))
		) {
			const source = checker.getSymbolAtLocation(parameters[0]!.name);
			if (source && arrayElementMember(value, source.id, checker))
				continue;
		}
		const test = conditionalMember(value);
		// A computed scalar can change on each step without exposing
		// additional object fields to a caller.
		if (
			test &&
			test.getTrueType().flags & TypeFlags.Primitive &&
			test.getFalseType().flags & TypeFlags.Primitive
		)
			continue;
		if (
			parameters.length === 1 &&
			(test || isConditionalTypeNode(field.type))
		) {
			const source = checker.getSymbolAtLocation(parameters[0]!.name);
			if (!source) return;
			// The true branch can substitute the parameter with its narrowed
			// view. Both views retain the declaration symbol.
			const input = (t: Type) => {
				const base = t.isSubstitutionType() ? t.getBaseType() : t;
				return (
					base.isTypeParameter() && base.getSymbol()?.id === source.id
				);
			};
			const growsFromInput = (arg: Type) => {
				const leaf = recordInput(arg, checker, true)?.input;
				return leaf && input(leaf);
			};
			// A primitive guard on an array input stays false as the same
			// record wraps that input in more arrays. Keep the fixed branch
			// in the graph too, so a sibling can still see its constant.
			if (
				test &&
				(!isConditionalTypeNode(field.type) ||
					!isTypeLiteralNode(field.type.falseType)) &&
				(payloads[0]!.isTupleType() ||
					checker.isArrayType(payloads[0]!)) &&
				input(test.getCheckType()) &&
				test.getExtendsType().flags & TypeFlags.Primitive
			) {
				const fixed = checker.getNonNullableType(test.getTrueType());
				const next = checker.getNonNullableType(test.getFalseType());
				const [array, extra] = recordArguments(next, checker);
				const destination = recordSymbol(next)?.id;
				if (
					destination === undefined ||
					extra ||
					!array?.isTypeReference() ||
					!checker.isArrayType(array) ||
					!growsFromInput(array)
				)
					return;
				// Follow the selected array branch before the fixed one. The
				// next declaration can be a different owner in a mutual cycle.
				let actual = next;
				if (destination !== symbol.id) {
					const selected =
						name === undefined
							? index
							: checker.getTypeOfPropertyOfType(type, name);
					if (!selected) return;
					actual = checker.getNonNullableType(selected);
					if (recordSymbol(actual)?.id !== destination) return;
				}
				edges.push({
					next: actual,
					id: destination,
					links: [{ from: 0, grows: true }],
				});
				if (fixed.flags & (TypeFlags.Primitive | TypeFlags.Never))
					continue;
				const [constant] = recordArguments(fixed, checker);
				const fixedOwner = recordSymbol(fixed)?.id;
				if (
					(fixedOwner !== destination && fixedOwner !== symbol.id) ||
					!constant ||
					!(constant.flags & TypeFlags.Primitive) ||
					constant.flags &
						(TypeFlags.TemplateLiteral | TypeFlags.StringMapping)
				)
					return;
				edges.push({
					next: fixed,
					id: fixedOwner,
					links: [
						{
							from: undefined,
							grows: false,
							constant: constant.id,
						},
					],
				});
				continue;
			}
			if (!isConditionalTypeNode(field.type)) return;
			for (const branch of [field.type.trueType, field.type.falseType]) {
				if (!isTypeLiteralNode(branch)) return;
				rows.push(checker.getTypeAtLocation(branch));
				let grows = false;
				for (const prop of branch.members) {
					if (
						!isPropertySignatureDeclaration(prop) ||
						!prop.type ||
						!isIdentifier(prop.name)
					)
						return;
					const part = checker.getTypeAtLocation(prop.type);
					if (part.flags & TypeFlags.Primitive || input(part))
						continue;
					if (recordSymbol(part)?.id !== symbol.id) return;
					const [arg] = recordArguments(part, checker);
					if (
						!arg?.isTypeReference() ||
						!checker.isArrayType(arg) ||
						!growsFromInput(arg)
					)
						return;
					grows = true;
					edges.push({
						next: part,
						id: symbol.id,
						links: [{ from: 0, grows: true }],
					});
				}
				if (!grows) return;
			}
			continue;
		}
		const declared = (
			value.isUnionType() ? value.getTypes() : [value]
		).filter(t => parameter(t) < 0 && !(t.flags & TypeFlags.Primitive));
		if (declared.every(payloadArray)) continue;
		const values =
			name === undefined
				? index
				: checker.getTypeOfPropertyOfType(type, name);
		if (!values) return;
		// The payload can itself be a record with the same alias. Match each
		// remaining branch once, independently of union ordering.
		const actual = (
			values.isUnionType() ? values.getTypes() : [values]
		).filter(
			t =>
				(t.isObjectType() || t.isIntersectionType()) &&
				!inputs.some(input => input.id === t.id)
		);
		if (actual.length !== declared.length) return;
		for (const member of declared) {
			if (!member.isObjectType() && !member.isIntersectionType()) return;
			const id = recordSymbol(member)?.id;
			if (id === undefined) return;
			const links: RecordLink[] = [];
			for (const arg of recordArguments(member, checker)) {
				// A fixed scalar adds no record fields and does not carry a
				// parameter to the next row. Check its identity after substitution.
				if (callableFields && arg.flags & TypeFlags.Primitive) {
					links.push({
						from: undefined,
						grows: false,
						constant: arg.id,
					});
					continue;
				}
				const dep = link(arg);
				if (!dep) return;
				links.push(dep);
			}
			if (!links.length) return;
			const match = actual.findIndex(t => {
				if (recordSymbol(t)?.id !== id) return false;
				const args = recordArguments(t, checker);
				return (
					args.length === links.length &&
					links.every((link, i) =>
						link.from === undefined
							? args[i]!.id === link.constant
							: (args[i]!.id !== payloads[link.from]!.id) ===
								link.grows
					)
				);
			});
			if (match < 0) return;
			const next = actual.splice(match, 1)[0]!;
			edges.push({ next, id, links });
		}
	}
	return { id: symbol.id, payloads, edges, methodInputs, rows };
}

// Inspect each declaration once. Every reachable record has the same
// field names on subsequent visits, but each growing edge can introduce
// its own payload fields, including two branches to the same declaration.
export function expandingRecord(
	type: Type,
	checker: Checker,
	callableFields = false
) {
	const root = recordBranches(type, checker, callableFields);
	if (!root?.edges.length) return;
	const records = [type, ...root.rows],
		payloads = [...root.payloads];
	let methodInputs = root.methodInputs;
	const graph = new Map([[root.id, root.edges]]);
	const origins = new Map<RecordLink, number>();
	let fixed = false;
	for (const edges of graph.values()) {
		for (const { id, next, links } of edges) {
			const args = recordArguments(next, checker);
			for (const [i, link] of links.entries()) {
				if (link.grows) payloads.push(args[i]!);
				else if (link.from === undefined) fixed = true;
			}
			if (graph.has(id)) continue;
			const child = recordBranches(next, checker, callableFields);
			if (!child) {
				// A sibling such as Values<T> beside Loop<T, U[]> can
				// contain methods or computed members. Protect it once
				// if all of its inputs remain fixed across every cycle.
				for (const link of links) origins.set(link, -1);
				payloads.push(next);
				continue;
			}
			methodInputs ||= child.methodInputs;
			graph.set(id, child.edges);
			records.push(next, ...child.rows);
		}
	}
	let expanding = false;
	// A wrapper can be discarded on the next step. Only a path back to
	// the same argument position after growth proves unbounded nesting.
	for (const start of root.payloads.keys()) {
		const queue = [{ id: root.id, index: start, grew: false }];
		const seen = new Set<string>();
		for (const { id, index, grew } of queue) {
			const key = id + ':' + index + ':' + grew;
			if (seen.has(key)) continue;
			seen.add(key);
			for (const edge of graph.get(id)!) {
				for (const [to, link] of edge.links.entries()) {
					if (link.from !== index) continue;
					// Each opaque input must always come from a single
					// unchanged root slot. Mutual cycles may permute
					// parameters along the way.
					const origin = origins.get(link);
					if (origin !== undefined) {
						if (grew || (origin !== -1 && origin !== start)) return;
						origins.set(link, start);
						continue;
					}
					const growth = grew || link.grows;
					if (growth && edge.id === root.id && start === to) {
						if (!origins.size)
							return {
								records,
								payloads,
								methodInputs,
							};
						expanding = true;
					}
					queue.push({ id: edge.id, index: to, grew: growth });
				}
			}
		}
	}
	if (!expanding) return;
	if (fixed && origins.size) {
		// A constant can change an opaque sibling's layout, for example
		// F<T,U> -> F<T[],string> alongside a conditional Values<U>.
		// Trace only positions that feed an opaque argument. They may be
		// copied or replaced by fixed scalars, never grown on an inner edge.
		const used = new Map<number, Set<number>>();
		let changed = true;
		while (changed) {
			changed = false;
			for (const [owner, edges] of graph)
				for (const { id, links } of edges) {
					for (const [i, link] of links.entries()) {
						if (link.from === undefined) continue;
						if (graph.has(id)) {
							if (!used.get(id)?.has(i)) continue;
							if (link.grows) return;
						}
						if (used.get(owner)?.has(link.from)) continue;
						if (!used.has(owner)) used.set(owner, new Set());
						used.get(owner)!.add(link.from);
						changed = true;
					}
				}
		}
		// The key ranges over root arguments and written constants only.
		const pending = [type],
			visited = new Set<string>(),
			included = new Set(payloads);
		for (const row of pending) {
			const id = recordSymbol(row)!.id;
			const args = recordArguments(row, checker);
			const key = [
				id,
				...Array.from(used.get(id) ?? [], i => args[i]!.id),
			].join(':');
			if (visited.has(key)) continue;
			visited.add(key);
			const branches = recordBranches(row, checker, callableFields);
			if (!branches) return;
			for (const edge of branches.edges) {
				if (graph.has(edge.id)) pending.push(edge.next);
				else if (!included.has(edge.next)) {
					included.add(edge.next);
					payloads.push(edge.next);
				}
			}
		}
	}
	return { records, payloads, methodInputs };
}

// Each binding, formal parameter, return slot and allocation starts out
// separate. A flow edge requires the same property layout on both ends.
type Key = Identifier | StringLiteral;
class Group {
	private parent?: Group;
	private size = 1;
	open = false;
	keysObserved = false;
	valuesObserved = false;
	reactRef = false;
	arrayLiteral = false;
	flattenedRow = false;
	consumedElements = false;
	// A mixed array can contain both records and literal primitives.
	// Leave lookups on boxed primitives (including string.length) intact.
	primitives = 0;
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
		a.valuesObserved ||= b.valuesObserved;
		a.reactRef ||= b.reactRef;
		a.arrayLiteral ||= b.arrayLiteral;
		a.flattenedRow ||= b.flattenedRow;
		a.consumedElements ||= b.consumedElements;
		a.primitives |= b.primitives;
		for (const obj of b.objects) a.objects.push(obj);
		b.objects = [];
		for (const read of b.reads) a.reads.push(read);
		b.reads = [];
	}
}

// Object.assign can run an accessor during a copy. On an array it can
// also overwrite an element, resize the array or replace a built-in method.
function unsafeCopy(obj: ObjectLiteralExpression, array: boolean) {
	return obj.properties.some(prop => {
		if (isSetAccessorDeclaration(prop) || isGetAccessorDeclaration(prop))
			return true;
		if (!array) return false;
		if (
			!('name' in prop) ||
			!prop.name ||
			!(isIdentifier(prop.name) || isStringLiteral(prop.name))
		)
			return true;
		const key = prop.name.text;
		return key in Array.prototype || /^(0|[1-9][0-9]*)$/.test(key);
	});
}

// A method can pass its receiver to arbitrary code. An arrow captures
// the surrounding this, so invoking it cannot expose its containing record.
function inspectsReceiver(node: Node): boolean {
	if (
		node.kind === SyntaxKind.ThisKeyword ||
		node.kind === SyntaxKind.SuperKeyword ||
		(isIdentifier(node) && node.text === 'eval')
	)
		return true;
	return !!node.forEachChild(child => inspectsReceiver(child) || undefined);
}
function plainObject(
	node: ObjectLiteralExpression,
	remix: boolean,
	linked = false
) {
	const keys = new Set<string>();
	for (const prop of node.properties) {
		if (remix && isSpreadAssignment(prop)) continue;
		if (
			!('name' in prop) ||
			!prop.name ||
			!(
				isIdentifier(prop.name) ||
				(remix &&
					(isStringLiteral(prop.name) || isNumericLiteral(prop.name)))
			) ||
			prop.name.text === '__proto__' ||
			keys.has(prop.name.text)
		)
			return false;
		keys.add(prop.name.text);
		// Tree shaking can remove the only caller that extracted a method.
		// Linked edits replace identifier spans only, never shorthand syntax.
		if (
			linked &&
			((isMethodDeclaration(prop) && !inspectsReceiver(prop)) ||
				(isPropertyAssignment(prop) &&
					isArrowFunction(unwrap(prop.initializer))))
		)
			continue;
		if (isPropertyAssignment(prop)) {
			const value = unwrap(prop.initializer);
			if (
				!remix &&
				(isArrowFunction(value) ||
					isFunctionExpression(value) ||
					value.kind === SyntaxKind.ClassExpression)
			)
				return false;
		} else if (
			!remix ||
			!(
				isShorthandPropertyAssignment(prop) ||
				isMethodDeclaration(prop) ||
				isGetAccessorDeclaration(prop) ||
				isSetAccessorDeclaration(prop)
			)
		)
			return false;
	}
	return remix || node.properties.length > 0;
}

function accessKey(receiver: Node, brackets: boolean) {
	const access = receiver.parent;
	const name =
		isPropertyAccessExpression(access) &&
		access.expression === receiver &&
		isIdentifier(access.name)
			? access.name
			: brackets &&
					isElementAccessExpression(access) &&
					access.expression === receiver &&
					isStringLiteral(access.argumentExpression)
				? access.argumentExpression
				: undefined;
	return name;
}
function invokedName(node: Node) {
	const receiver = receiverOf(node);
	const name = accessKey(receiver, true);
	if (!name) return;
	const callee = receiverOf(receiver.parent);
	if (isCallExpression(callee.parent) && callee.parent.expression === callee)
		return name;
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
		isAsExpression(expr.parent) ||
		isSatisfiesExpression(expr.parent) ||
		isNonNullExpression(expr.parent) ||
		isParenthesizedExpression(expr.parent)
	)
		expr = expr.parent;
	return expr;
}
// These uses inspect identity or truthiness without reading any keys.
function observesIdentity(expr: Node) {
	// The result of a short-circuit expression can carry the record.
	// Follow it to its consumer before deciding whether any key escapes.
	let p = expr.parent;
	while (
		isBinaryExpression(p) &&
		(p.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken ||
			p.operatorToken.kind === SyntaxKind.BarBarToken ||
			p.operatorToken.kind === SyntaxKind.QuestionQuestionToken)
	) {
		if (
			p.left === expr &&
			p.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken
		)
			return true;
		expr = receiverOf(p);
		p = expr.parent;
	}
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
					SyntaxKind.ExclamationEqualsEqualsToken))
	);
}
function assignsValue(kind: SyntaxKind) {
	return (
		kind === SyntaxKind.EqualsToken ||
		kind === SyntaxKind.QuestionQuestionEqualsToken ||
		kind === SyntaxKind.BarBarEqualsToken ||
		kind === SyntaxKind.AmpersandAmpersandEqualsToken
	);
}
function fieldRead(use: Node, nested = false) {
	if (nested) use = receiverOf(use);
	const access = use.parent;
	const name = accessKey(use, nested);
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
				isNewExpression(p) ||
				isSpreadAssignment(p) ||
				// bind() and parameter setup connect default values to their
				// destination. Only the selected field flows into the binding.
				p.kind === SyntaxKind.Parameter ||
				(isBindingElement(p) && p.initializer === receiver) ||
				p.kind === SyntaxKind.JsxExpression ||
				p.kind === SyntaxKind.SpreadElement ||
				p.kind === SyntaxKind.IfStatement ||
				p.kind === SyntaxKind.SwitchStatement ||
				p.kind === SyntaxKind.TypeOfExpression ||
				p.kind === SyntaxKind.VoidExpression ||
				// Numeric coercion acts on the value, not the containing
				// object. Leave the projected value in the escape analysis.
				(isPrefixUnaryExpression(p) &&
					p.operator !== SyntaxKind.PlusPlusToken &&
					p.operator !== SyntaxKind.MinusMinusToken))) ||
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

export function standardConstructor(
	node: Node,
	name: string,
	checker: Checker
) {
	if (!isIdentifier(node) || node.text !== name) return false;
	const ds = checker.getSymbolAtLocation(node)?.declarations;
	return (
		!!ds?.length &&
		ds.every(d =>
			/lib\..*\.d\.ts$/.test(d.resolve()?.getSourceFile().fileName ?? '')
		)
	);
}

// Only a native zero-argument or numeric-length construction starts
// without element producers. An alias can implement ArrayConstructor.
export function emptyArrayConstruction(
	node: CallExpression | NewExpression,
	checker: Checker
) {
	const args = node.arguments;
	if (args?.length && (args.length !== 1 || !isNumericLiteral(args[0]!)))
		return false;
	return standardConstructor(node.expression, 'Array', checker);
}

// Give unrelated shapes reusable symbolic identities, never output names.
// A public key and a private key may have exactly the same TS spelling.
// Only Closure assigns production spellings to these slots.
export function propertySlot(
	key: string,
	occupied: ReadonlySet<string>,
	sites: Iterable<Node>,
	minifiedBindings: boolean,
	identities?: Map<string, string>
) {
	if (key.startsWith('__tscc$')) return;
	let index = 0;
	while (occupied.has('__tscc$' + index)) index++;
	// A one-byte spelling is the optimistic bound. Type-only references
	// cannot pay for expanding a shorthand.
	const bytes = Buffer.byteLength(key);
	let saving = 0;
	for (const site of sites) {
		const p = site.parent;
		if (isPropertySignatureDeclaration(p) || isLiteralTypeNode(p)) continue;
		const shorthand =
			isShorthandPropertyAssignment(p) ||
			(isBindingElement(p) && !p.propertyName);
		// Remix also minifies local bindings. In {width:w}, both
		// versions already pay for ":w". Charge for expanding a
		// shorthand only when the binding keeps its original name.
		saving += bytes - 1 - (shorthand && !minifiedBindings ? 2 : 0);
	}
	if (saving <= 0) return;
	if (!identities) return '__tscc$' + index;
	// Carry the original spelling through Rolldown without confusing it
	// with unrelated public keys. The linker restores the unquoted name.
	if (!identities.has(key)) identities.set(key, '__tscc$' + identities.size);
	return identities.get(key);
}

const primitivePrototypes = [
	[TypeFlags.StringLike, String.prototype],
	[TypeFlags.NumberLike, Number.prototype],
	[TypeFlags.BooleanLike, Boolean.prototype],
] as const;
function layout(
	g: Group,
	names: Map<Key, string>,
	remix: boolean,
	callOnly: (site: Key) => boolean,
	reserved: ReadonlySet<string> | undefined,
	privateWrites: boolean,
	identities?: Map<string, string>
) {
	const fields = new Map<string, Key[]>();
	const inferredNames = new Set<string>();
	const initializers = new Set<string>();
	for (const obj of g.objects)
		for (const prop of obj.properties) {
			if (
				!(
					isPropertyAssignment(prop) ||
					isShorthandPropertyAssignment(prop) ||
					isMethodDeclaration(prop) ||
					isGetAccessorDeclaration(prop) ||
					isSetAccessorDeclaration(prop)
				) ||
				!(
					isIdentifier(prop.name) ||
					(remix && isStringLiteral(prop.name))
				)
			)
				continue;
			// A method or anonymous function inherits its runtime name
			// from the key. Keep that name if the function can be extracted.
			if (
				isMethodDeclaration(prop) ||
				(isPropertyAssignment(prop) &&
					(isArrowFunction(unwrap(prop.initializer)) ||
						isFunctionExpression(unwrap(prop.initializer)) ||
						unwrap(prop.initializer).kind ===
							SyntaxKind.ClassExpression))
			)
				inferredNames.add(prop.name.text);
			// Unlike a method, a class can read its own inferred name in
			// a static initializer even when no one reads the field.
			if (
				isPropertyAssignment(prop) &&
				unwrap(prop.initializer).kind === SyntaxKind.ClassExpression
			)
				initializers.add(prop.name.text);
			const list = fields.get(prop.name.text) ?? [];
			list.push(prop.name);
			fields.set(prop.name.text, list);
		}
	const mapping = new Map<string, string>();
	// Include reads of absent optional fields so they still yield undefined.
	const occupied = new Set([
		...fields.keys(),
		...(g.arrayLiteral ? Object.getOwnPropertyNames(Array.prototype) : []),
		...(reserved ?? []),
		...g.reads.map(read => read.text),
	]);
	for (const [flag, prototype] of primitivePrototypes)
		if (g.primitives & flag) {
			for (const name of Object.getOwnPropertyNames(prototype))
				occupied.add(name);
		}
	const reads = new Map<string, Key[]>();
	for (const read of g.reads) {
		const list = reads.get(read.text) ?? [];
		list.push(read);
		reads.set(read.text, list);
	}
	// Price unused columns last so they never take a shorter name from a
	// live column. Only closed, unobserved records can change these keys.
	if (privateWrites)
		for (const key of fields.keys())
			if (
				!reads.has(key) &&
				!initializers.has(key) &&
				!(key in Object.prototype)
			)
				reads.set(key, []);
	for (const [key, uses] of reads) {
		if (reserved?.has(key) || (g.arrayLiteral && key in Array.prototype))
			continue;
		// Object.values exposes numeric index order and may extract a
		// function with an inferred name. Ordinary string keys stay in
		// insertion order when replaced by another non-index string.
		if (
			g.valuesObserved &&
			(inferredNames.has(key) ||
				(/^(0|[1-9][0-9]*)$/.test(key) && Number(key) < 0xffffffff))
		)
			continue;
		if (
			g.primitives &&
			(key in Object.prototype ||
				primitivePrototypes.some(
					([flag, prototype]) =>
						g.primitives & flag && key in prototype
				))
		)
			continue;
		const writes = fields.get(key);
		if (!writes || (inferredNames.has(key) && !uses.every(callOnly)))
			continue;
		// All possible shapes share the same occupied set. Missing optional
		// fields remain missing. Never change an inherited lookup.
		if (
			writes.length !== g.objects.length &&
			(!remix || key in Object.prototype)
		)
			continue;
		const slot = propertySlot(
			key,
			occupied,
			[...writes, ...uses],
			remix,
			identities
		);
		if (!slot) continue;
		occupied.add(slot);
		mapping.set(key, slot);
		for (const id of writes) names.set(id, slot);
	}
	for (const read of g.reads) {
		const slot = mapping.get(read.text);
		if (slot) names.set(read, slot);
	}
	return mapping;
}

// Both layout passes must agree on the identity of imported hooks.
// Resolve the binding before trusting either a named import or a method
// on a React namespace. A parameter may shadow the imported name.
export function reactHooks(
	sources: SourceFile[],
	checker: Checker,
	includeMemo = false,
	includeContext = false
) {
	const hooks = new Map<Node, string>();
	const namespaces = new Set<Node>();
	const names = new Set<string>();
	function supported(method: string) {
		return (
			(includeMemo && method === 'memo') ||
			(includeContext &&
				(method === 'useContext' || method === 'createContext')) ||
			/^use(State|Ref|Memo|Callback|Effect|LayoutEffect|InsertionEffect|ImperativeHandle|DeferredValue)$/.test(
				method
			)
		);
	}
	for (const src of sources)
		for (const statement of src.statements) {
			if (
				!isImportDeclaration(statement) ||
				!isStringLiteral(statement.moduleSpecifier) ||
				statement.moduleSpecifier.text !== 'react'
			)
				continue;
			const clause = statement.importClause;
			if (!clause || clause.phaseModifier === SyntaxKind.TypeKeyword)
				continue;
			if (clause.name) {
				namespaces.add(clause);
				names.add(clause.name.text);
			}
			const list = clause.namedBindings;
			if (!list) continue;
			if (!isNamedImports(list)) {
				namespaces.add(list);
				names.add(list.name.text);
				continue;
			}
			for (const spec of list.elements) {
				if (spec.isTypeOnly) continue;
				const method = (spec.propertyName ?? spec.name).text;
				if (supported(method) || method === 'default') {
					if (method === 'default') namespaces.add(spec);
					else hooks.set(spec, method);
					names.add(spec.name.text);
				}
			}
		}
	return (expr: Node) => {
		const access = isPropertyAccessExpression(expr) ? expr : undefined;
		const id = access?.expression ?? expr;
		if (
			!isIdentifier(id) ||
			!names.has(id.text) ||
			(access && !supported(access.name.text))
		)
			return;
		const ds = checker.getSymbolAtLocation(id)?.declarations;
		const decl = ds?.length === 1 && ds[0]?.resolve();
		if (!decl) return;
		return access
			? namespaces.has(decl)
				? access.name.text
				: undefined
			: hooks.get(decl);
	};
}

type Signature = { params: Group[]; result: Group };

// React Router calls these by convention, even without a source import.
const routeExports: ReadonlySet<string> = new Set([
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

// Remix calls these hooks. An eagerly constructed data collection with
// the same export name cannot implement a hook. Keep opaque constructors
// (including unions and callable objects) and non-function contracts.
export function routeExport(
	name: string,
	checker: Checker,
	decl: Node | undefined
) {
	if (!routeExports.has(name)) return false;
	if (
		!/^(links|loader|action|clientLoader|clientAction|meta|headers|shouldRevalidate)$/.test(
			name
		) ||
		!decl ||
		!isVariableDeclaration(decl) ||
		!(decl.parent.flags & NodeFlags.Const) ||
		!decl.initializer ||
		!isNewExpression(decl.initializer)
	)
		return true;
	const t = checker.getTypeAtLocation(decl.initializer);
	return (
		!(t.flags & TypeFlags.Object) ||
		!!checker.getSignaturesOfType(t, SignatureKind.Call).length
	);
}

// A named re-export and a namespace have different consumers. Only
// attribute a static import to the exact source and public spelling
// it selects, including both sides of an alias. Dynamic imports are
// protected separately at the import site.
export function importedMembers(
	sources: SourceFile[],
	checker: Checker,
	options?: {
		jsx?: JsxEmit;
		jsxImportSource?: string;
		jsxFactory?: string;
		jsxFragmentFactory?: string;
		reactNamespace?: string;
	}
) {
	// Classic JSX lowering inserts reads that have no identifier in
	// the input tree. Include configured factories and local pragmas.
	const automatic = new Set<SourceFile>();
	const factories = new Map<SourceFile, Set<string>>();
	for (const source of sources) {
		if (!source.fileName.endsWith('.tsx')) continue;
		if (
			options?.jsx === JsxEmit.ReactJSX &&
			(!options.jsxImportSource || options.jsxImportSource === 'react') &&
			!/@jsx(?:ImportSource|Runtime)?\s/.test(source.text)
		)
			automatic.add(source);
		const roots = new Set<string>();
		for (const name of [
			options?.jsxFactory ?? options?.reactNamespace ?? 'React',
			options?.jsxFragmentFactory,
		])
			if (name) roots.add(name.split('.')[0]!);
		for (const match of source.text.matchAll(/@jsx(?:Frag)?\s+([^\s.*]+)/g))
			roots.add(match[1]!);
		factories.set(source, roots);
	}
	const consumed = new Map<SourceFile, Set<string>>();
	const defaultImports = new Set<SourceFile>();
	const namespaces = new Map<SourceFile, Identifier[]>();
	for (const source of sources)
		for (const stmt of source.statements) {
			if (
				!isImportDeclaration(stmt) ||
				stmt.importClause?.phaseModifier === SyntaxKind.TypeKeyword
			)
				continue;
			const list = stmt.importClause?.namedBindings;
			if (!list && !stmt.importClause?.name) continue;
			const ds = checker.getSymbolAtLocation(
				stmt.moduleSpecifier
			)?.declarations;
			const target =
				ds?.length === 1 && ds[0]?.resolve()?.getSourceFile();
			if (!target || target.isDeclarationFile) continue;
			if (stmt.importClause?.name) defaultImports.add(target);
			if (!list) continue;
			if (!isNamedImports(list)) {
				const listForTarget = namespaces.get(target) ?? [];
				listForTarget.push(list.name);
				namespaces.set(target, listForTarget);
				continue;
			}
			const names = consumed.get(target) ?? new Set<string>();
			for (const spec of list.elements)
				if (!spec.isTypeOnly)
					names.add((spec.propertyName ?? spec.name).text);
			consumed.set(target, names);
		}
	// A static namespace read observes only the selected export. Do not
	// release that member itself. A method call could expose the whole
	// namespace as its receiver, as could a dynamic key or a forwarded alias.
	function namespaceBody(name: Node) {
		let sym = checker.getSymbolAtLocation(name);
		if (sym && sym.flags & SymbolFlags.Alias)
			sym = checker.getAliasedSymbol(sym);
		const defs = sym?.declarations;
		if (!defs) return;
		// The checker may resolve the call to a bodyless overload. Only
		// the implementation receives the namespace at runtime. An arrow
		// stored in a const binding instead uses its lexical receiver.
		let impl: Node | undefined;
		for (const handle of defs) {
			const d = handle.resolve();
			if (!d || !sources.includes(d.getSourceFile())) return;
			if (
				d.kind === SyntaxKind.TypeAliasDeclaration ||
				isInterfaceDeclaration(d)
			)
				continue;
			if (
				isVariableDeclaration(d) &&
				defs.length === 1 &&
				d.parent.flags & NodeFlags.Const &&
				d.initializer &&
				isArrowFunction(d.initializer)
			)
				return d;
			if (!isFunctionDeclaration(d)) return;
			if (!d.body) continue;
			if (impl || inspectsReceiver(d)) return;
			impl = d;
		}
		return impl;
	}
	const selections = new Map<SourceFile, Set<string>>();
	// Preserve an invocation through a namespace as a real call edge.
	// Only a direct receiver-independent function can use this path.
	const namespaceCalls = new Map<CallExpression, Node>();
	const namespaceCopies = new Map<SourceFile, Identifier[]>();
	for (const [target, imports] of namespaces) {
		// A namespace can be the sole import of a dependency. Its
		// direct calls still supply positional inputs to local functions.
		const names = consumed.get(target) ?? new Set<string>();
		const used = new Set<string>();
		const direct = new Map<CallExpression, Node>();
		const spreads: Identifier[] = [];
		let open = false;
		for (const id of imports) {
			function inspect(n: Node) {
				if (open) return;
				if (isIdentifier(n) && n !== id && n.text === id.text) {
					const p = n.parent;
					if (isPropertyAccessExpression(p) && p.name === n) return;
					if (isJsxAttribute(p) && p.name === n) return;
					if (p.kind === SyntaxKind.QualifiedName) return;
					// A finite dispatch table can select only the named exports.
					// All candidates must ignore their namespace receiver. A method
					// using this could inspect any sibling, even outside the key union.
					if (
						isElementAccessExpression(p) &&
						p.expression === n &&
						isCallExpression(p.parent) &&
						p.parent.expression === p &&
						checker.getSymbolAtLocation(n) ===
							checker.getSymbolAtLocation(id) &&
						(isIdentifier(p.argumentExpression) ||
							isElementAccessExpression(p.argumentExpression) ||
							isStringLiteral(p.argumentExpression))
					) {
						const type = checker.getTypeAtLocation(
							p.argumentExpression
						);
						const arms = type.isUnionType()
							? type.getTypes()
							: [type];
						const mod = checker.getSymbolAtLocation(target);
						if (
							mod &&
							arms.length &&
							arms.every(isStringLiteralType)
						) {
							const exports = checker.getExportsOfModule(mod);
							if (
								arms.every(arm => {
									const defs = exports.find(
										sym => sym.name === arm.value
									)?.declarations;
									const fn =
										defs?.length === 1 &&
										defs[0]?.resolve();
									return (
										!!fn &&
										isFunctionDeclaration(fn) &&
										!!fn.name &&
										namespaceBody(fn.name)
									);
								})
							) {
								for (const arm of arms) used.add(arm.value);
								return;
							}
						}
					}
					if (
						isSpreadAssignment(p) &&
						p.expression === n &&
						isObjectLiteralExpression(p.parent) &&
						plainObject(p.parent, true) &&
						checker.getSymbolAtLocation(n) ===
							checker.getSymbolAtLocation(id)
					) {
						spreads.push(n);
						return;
					}
					if (
						isPropertyAccessExpression(p) &&
						p.expression === n &&
						receiverOf(p) === p &&
						p.parent.kind !== SyntaxKind.TaggedTemplateExpression &&
						!(
							isCallExpression(p.parent) &&
							p.parent.expression === p &&
							!namespaceBody(p.name)
						)
					) {
						if (
							isCallExpression(p.parent) &&
							p.parent.expression === p &&
							checker.getSymbolAtLocation(n) ===
								checker.getSymbolAtLocation(id)
						) {
							const decl = namespaceBody(p.name);
							if (decl) {
								direct.set(p.parent, decl);
								return;
							}
						}
						used.add(p.name.text);
					} else open = true;
				}
				n.forEachChild(inspect);
			}
			inspect(id.getSourceFile());
			if (open) break;
		}
		if (spreads.length && !open) {
			const mod = checker.getSymbolAtLocation(target);
			// An exported function can inspect siblings via its receiver.
			open =
				!mod ||
				!checker.getExportsOfModule(mod).every(exp => {
					const symbol =
						exp.flags & SymbolFlags.Alias
							? checker.getAliasedSymbol(exp)
							: exp;
					const d =
						symbol.declarations?.length === 1 &&
						symbol.declarations[0]!.resolve();
					return (
						!!d &&
						sources.includes(d.getSourceFile()) &&
						((isFunctionDeclaration(d) &&
							!!d.body &&
							!inspectsReceiver(d.body) &&
							!d.parameters.some(inspectsReceiver)) ||
							(isVariableDeclaration(d) &&
								!!(d.parent.flags & NodeFlags.Const) &&
								!!d.initializer &&
								isObjectLiteralExpression(
									unwrap(d.initializer)
								)))
					);
				});
			if (!open) namespaceCopies.set(target, spreads);
		}
		if (open) consumed.delete(target);
		else {
			for (const name of used) names.delete(name);
			selections.set(target, used);
			for (const [call, decl] of direct) {
				namespaceCalls.set(call, decl);
				if (
					isPropertyAccessExpression(call.expression) &&
					!used.has(call.expression.name.text)
				)
					names.add(call.expression.name.text);
			}
			consumed.set(target, names);
		}
	}
	// React DOM dispatch invokes event listeners without inspecting
	// Function.name. A component or custom JSX factory can read it.
	function listener(value: Node) {
		const expr = value.parent;
		if (
			!isJsxExpression(expr) ||
			expr.expression !== value ||
			!automatic.has(value.getSourceFile())
		)
			return false;
		const attr = expr.parent;
		if (
			!isJsxAttribute(attr) ||
			!isIdentifier(attr.name) ||
			!/^on(?:Click|DoubleClick|KeyDown|KeyUp|Input|Change|Blur|Focus|Submit|PointerDown|PointerUp|PointerMove|MouseDown|MouseUp|MouseMove|Scroll|Wheel)(?:Capture)?$/.test(
				attr.name.text
			)
		)
			return false;
		const tag = attr.parent.parent;
		if (
			!(isJsxOpeningElement(tag) || isJsxSelfClosingElement(tag)) ||
			!isIdentifier(tag.tagName) ||
			!/^([a-z][a-zA-Z0-9]*)$/.test(tag.tagName.text)
		)
			return false;
		if (
			tag.attributes.properties.some(
				a =>
					isJsxAttribute(a) &&
					isIdentifier(a.name) &&
					a.name.text === 'is'
			)
		)
			return false;
		return returnedElement(isJsxOpeningElement(tag) ? tag.parent : tag);
	}
	function returnedElement(element: Node) {
		if (!automatic.has(element.getSourceFile())) return false;
		let node = element;
		for (;;) {
			const parent: Node = node.parent;
			if (
				isReturnStatement(parent) ||
				(isArrowFunction(parent) && parent.body === node)
			)
				return true;
			if (isJsxElement(parent)) {
				const name = parent.openingElement.tagName;
				if (
					!isIdentifier(name) ||
					!/^[a-z][a-zA-Z0-9]*$/.test(name.text)
				)
					return false;
			} else if (
				!(
					isJsxFragment(parent) ||
					isParenthesizedExpression(parent) ||
					isJsxExpression(parent) ||
					(isConditionalExpression(parent) &&
						parent.condition !== node) ||
					(isBinaryExpression(parent) &&
						parent.right === node &&
						(parent.operatorToken.kind ===
							SyntaxKind.AmpersandAmpersandToken ||
							parent.operatorToken.kind ===
								SyntaxKind.BarBarToken ||
							parent.operatorToken.kind ===
								SyntaxKind.QuestionQuestionToken))
				)
			)
				return false;
			node = parent;
		}
	}
	return Object.assign(consumed, {
		defaultImports,
		automatic,
		namespaceCopies,
		returnedElement,
		namespaceCalls,
		selections,
		factories,
		listener,
	});
}

export interface RecordLayout {
	names?: Map<string, string>;
	member(key: string): RecordLayout | undefined;
	element(): RecordLayout | undefined;
	fulfilled(): RecordLayout | undefined;
	mapArgument(index: number): RecordLayout | undefined;
	argument(index: number): RecordLayout | undefined;
	result(): RecordLayout | undefined;
}

// A direct const destructure consumes the namespace locally. Resolve
// every member before accepting the import. An exported "then" would
// change what await produces through Promise assimilation.
export function lazyMembers(call: CallExpression, checker: Checker) {
	const path = call.arguments[0];
	let awaited = call.parent;
	let index: number | undefined;
	if (isArrayLiteralExpression(awaited)) {
		const all = awaited.parent;
		if (
			!isCallExpression(all) ||
			all.arguments.length !== 1 ||
			all.arguments[0] !== awaited ||
			!isPropertyAccessExpression(all.expression) ||
			all.expression.name.text !== 'all' ||
			!isIdentifier(all.expression.expression) ||
			all.expression.expression.text !== 'Promise' ||
			awaited.elements.some(isSpreadElement)
		)
			return;
		const decl = checker.getResolvedSignature(all).declaration?.resolve();
		if (
			!decl ||
			!/lib\..*\.d\.ts$/.test(decl.getSourceFile().fileName) ||
			!isInterfaceDeclaration(decl.parent) ||
			decl.parent.name.text !== 'PromiseConstructor' ||
			!checker
				.getSymbolAtLocation(all.expression.expression)
				?.declarations?.every(
					d => d.resolve()?.getSourceFile().isDeclarationFile
				)
		)
			return;
		index = awaited.elements.indexOf(call);
		awaited = all.parent;
	}
	const decl = awaited.parent;
	if (
		!path ||
		!isStringLiteral(path) ||
		awaited.kind !== SyntaxKind.AwaitExpression ||
		!isVariableDeclaration(decl) ||
		decl.initializer !== awaited ||
		!(decl.parent.flags & NodeFlags.Const) ||
		!isVariableStatement(decl.parent.parent) ||
		decl.parent.parent.modifiers?.length
	)
		return;
	let pattern = decl.name;
	if (index !== undefined) {
		if (!isArrayBindingPattern(pattern)) return;
		const item = pattern.elements[index];
		if (
			!item ||
			!isBindingElement(item) ||
			item.dotDotDotToken ||
			item.initializer ||
			!item.name
		)
			return;
		pattern = item.name;
	}
	if (!isObjectBindingPattern(pattern)) return;
	const mod = checker.getSymbolAtLocation(path);
	if (!mod) return;
	const members = new Map(
		checker.getExportsOfModule(mod).map(s => [s.name, s])
	);
	if (members.has('then')) return;
	const resolved = new Map<Node, Node>();
	for (const el of pattern.elements) {
		if (
			!isBindingElement(el) ||
			!el.name ||
			!isIdentifier(el.name) ||
			el.initializer ||
			el.dotDotDotToken
		)
			return;
		const key = el.propertyName ?? el.name;
		if (!isIdentifier(key) && !isStringLiteral(key)) return;
		const ds = members.get(key.text)?.declarations;
		const fn = ds?.length === 1 && ds[0]?.resolve();
		if (!fn || !isFunctionDeclaration(fn)) return;
		resolved.set(el, fn);
	}
	return resolved;
}

export function recordGraph(
	sources: SourceFile[],
	checker: Checker,
	entries?: Set<string>,
	mode: 'npm' | 'remix' | 'linked' = 'npm',
	consumed?: ReturnType<typeof importedMembers>,
	deferred?: ReadonlyMap<Identifier, Node>,
	deferredFields?: ReadonlyMap<Node, Node>,
	slotWrites?: ReadonlyMap<Node, Node>,
	slotReads?: ReadonlyMap<Node, Node>,
	privateAlias?: (binding: Node) => boolean,
	numericIndices?: ReadonlySet<Node>,
	identities?: Map<string, string>
) {
	const metadata = new Map<Node, Group>();
	function metadataValue(site: Node) {
		let value = metadata.get(site);
		if (!value) metadata.set(site, (value = new Group()));
		return value;
	}
	const remix = mode === 'remix';
	const closed = mode !== 'npm';
	// Only internalize exports reached by a static import. Namespace access,
	// lazy routes and re-exports can introduce consumers outside the call graph.
	const imported = new Set<Node>();
	const opaque = new Set<SourceFile>();
	const namespaceValues = new Map<Identifier, Group>();
	const lazyImports: CallExpression[] = [];
	const lazyBindings = new Map<Node, Node>();
	function boundary(specifier: Node | undefined) {
		if (!remix || !specifier || !isStringLiteral(specifier)) return;
		for (const declaration of checker.getSymbolAtLocation(specifier)
			?.declarations ?? []) {
			const source = declaration.resolve()?.getSourceFile();
			if (
				source &&
				!(
					isImportDeclaration(specifier.parent) &&
					consumed?.selections.has(source)
				)
			)
				opaque.add(source);
		}
	}
	function pattern(node: Node): boolean {
		return (
			remix &&
			(isArrayBindingPattern(node) || isObjectBindingPattern(node)) &&
			node.elements.every(
				e =>
					(isArrayBindingPattern(node) &&
						isBindingElement(e) &&
						!e.name) ||
					(isBindingElement(e) &&
						!!e.name &&
						(isIdentifier(e.name) || pattern(e.name)) &&
						(!e.dotDotDotToken || isObjectBindingPattern(node)) &&
						(!e.propertyName ||
							isIdentifier(e.propertyName) ||
							isStringLiteral(e.propertyName)))
			)
		);
	}
	function bind(node: Node, name: Node) {
		const g = slot(node);
		if (isIdentifier(name)) bindings.add(name.text);
		if (isArrayBindingPattern(name) || isObjectBindingPattern(name)) {
			for (const [index, e] of name.elements.entries()) {
				if (!isBindingElement(e) || !e.name) continue;
				const value = bind(e, e.name);
				// Object rest copies all remaining keys. Their names must
				// agree with the source even if the copy escapes separately.
				if (e.dotDotDotToken) value.join(g);
				else if (isArrayBindingPattern(name))
					value.join(member(g, index));
				else {
					const key = e.propertyName ?? e.name;
					if (!isIdentifier(key) && !isStringLiteral(key)) continue;
					g.reads.push(key);
					value.join(member(g, key.text));
				}
				if (e.initializer) inputs.push([value, e.initializer]);
			}
		}
		return g;
	}
	const slots = new Map<Node, Group>();
	const functions = new Map<Node, Signature>();
	const yielded = new Map<Node, Node[]>();
	const loopItems = new Map<Node, Group>();
	const stored = new Map<Node, Group>();
	const asynchronous = new Map<Node, Node[]>();
	const fulfillment = new Map<Node, Node[]>();
	const quoted = new Set<string>();
	const ids: Identifier[] = [];
	const calls: CallExpression[] = [];
	const reactHook = remix
		? reactHooks(sources, checker, true, true)
		: undefined;
	const hookCalls = new Map<CallExpression, string>();
	const dependencies = new Set<Node>();
	const inputs: [Group, Node | undefined][] = [];
	// Keep collection identity separate from its element layout. In
	// particular, an escaping map result need not expose the source rows.
	const elements = new Map<Group, Group>();
	// Keep field values distinct from their containing object. A public
	// child can escape without exposing either the parent or its siblings.
	const computedValue = Symbol('Computed value');
	const mapValue = Symbol('Map value');
	const mapKey = Symbol('Map key');
	type MemberKey =
		| typeof computedValue
		| string
		| number
		| typeof mapValue
		| typeof mapKey;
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
	const copies: Group[][] = [];
	const attached = new Set<ObjectLiteralExpression>();
	const methods = new Map<CallExpression, Node>();
	const flattened = new Set<Group>();
	const shallow = new Map<Group, Group[]>();
	const callbacks = new Set<Node>();
	const inline = new Set<Node>();
	const immediate = new Map<CallExpression, Node>();

	// Allocating or filling an array does not invoke Symbol.iterator on
	// other members of a mixed collection. Keep iteration guards on
	// actual consumers even if an alias also contributes a producer.
	function element(array: Group, producer = false) {
		if (!producer) array.root.consumedElements = true;
		let g = elements.get(array);
		if (!g) {
			g = new Group();
			elements.set(array, g);
		}
		return g;
	}
	function nativeMap(source: Node) {
		const symbol = checker.getTypeAtLocation(source).getSymbol();
		return (
			symbol &&
			/^(Readonly)?Map$/.test(symbol.name) &&
			symbol.declarations?.some(d =>
				/lib\..*\.d\.ts$/.test(
					d.resolve()?.getSourceFile().fileName ?? ''
				)
			)
		);
	}
	// These native iterators already carry the corresponding element
	// layout. A user-defined values method may substitute arbitrary rows.
	function projectedIterator(value: Node) {
		if (
			!isCallExpression(value) ||
			!isPropertyAccessExpression(value.expression) ||
			value.arguments.length
		)
			return false;
		const name = value.expression.name.text;
		return (
			(name === 'entries' && intrinsic(value, /^(Readonly)?Map$/)) ||
			((name === 'keys' || name === 'values') &&
				intrinsic(value, /^(Readonly)?(Map|Set)$/))
		);
	}
	function mapEntry(pair: Group, map: Group) {
		member(pair, 0).join(member(map, mapKey));
		member(pair, 1).join(member(map, mapValue));
	}
	function generatorCall(call: CallExpression) {
		const decl = checker.getResolvedSignature(call).declaration?.resolve();
		return (
			!!decl &&
			isFunctionDeclaration(decl) &&
			!!decl.asteriskToken &&
			!!decl.body &&
			!decl.modifiers?.some(m => m.kind === SyntaxKind.AsyncKeyword) &&
			sources.includes(decl.getSourceFile())
		);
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
	// Object.assign returns an intersection. The tuple constituent still
	// owns numeric positions even when the other constituent adds fields.
	function hasArrayStorage(node: Node) {
		// Optional chaining adds undefined to the receiver. Only a present
		// receiver can supply a row to the numeric access.
		const receiver = checker.getNonNullableType(
			checker.getTypeAtLocation(node)
		);
		const type = receiver.isTypeParameter()
			? (checker.getBaseConstraintOfType(receiver) ?? receiver)
			: receiver;
		return (
			checker.isArrayType(type) ||
			checker.isTupleType(type) ||
			(type.isIntersectionType() &&
				type
					.getTypes()
					.some(
						t => checker.isArrayType(t) || checker.isTupleType(t)
					))
		);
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
	// TanStack Query v5 returns the combine result through structural
	// sharing. It caches the individual query responses separately. Join
	// only the result of a dedicated callback, never its external inputs
	// or an arbitrary queryFn. Check the import even for local aliases.
	const combinations = new Map<CallExpression, Node>();

	const observerNames = new Map<Node, string>();
	const queryImports = new Set<Node>();
	const queryNames = new Set<string>();
	if (remix)
		for (const src of sources)
			for (const stmt of src.statements) {
				if (
					!isImportDeclaration(stmt) ||
					!isStringLiteral(stmt.moduleSpecifier) ||
					stmt.moduleSpecifier.text !== '@tanstack/react-query' ||
					stmt.importClause?.phaseModifier === SyntaxKind.TypeKeyword
				)
					continue;
				const list = stmt.importClause?.namedBindings;
				if (!list || !isNamedImports(list)) continue;
				for (const spec of list.elements)
					if (!spec.isTypeOnly)
						observerNames.set(
							spec,
							(spec.propertyName ?? spec.name).text
						);
				for (const spec of list.elements)
					if (
						!spec.isTypeOnly &&
						(spec.propertyName ?? spec.name).text === 'useQueries'
					) {
						queryImports.add(spec);
						queryNames.add(spec.name.text);
					}
			}
	function queryCombination(call: CallExpression) {
		const id = call.expression,
			options = call.arguments[0];
		if (
			!isIdentifier(id) ||
			!queryNames.has(id.text) ||
			!options ||
			!isObjectLiteralExpression(options) ||
			!options.properties.every(
				p => isPropertyAssignment(p) && isIdentifier(p.name)
			)
		)
			return;
		const ds = checker.getSymbolAtLocation(id)?.declarations;
		const decl = ds?.length === 1 && ds[0]?.resolve();
		if (!decl || !queryImports.has(decl)) return;
		const props = options.properties.filter(
			p =>
				isPropertyAssignment(p) &&
				isIdentifier(p.name) &&
				p.name.text === 'combine'
		);
		const prop = props[0];
		if (props.length !== 1 || !prop || !isPropertyAssignment(prop)) return;
		const value = prop.initializer;
		if (isArrowFunction(value)) inline.add(value);
		combinations.set(call, value);
	}
	// A name used only for debugging does not give the function a
	// second caller. A self-reference could bypass the callback contract.
	function privateName(fn: Node, name: Identifier) {
		function referencesName(n: Node): boolean {
			if (isIdentifier(n) && n !== name && n.text === name.text)
				return true;
			return !!n.forEachChild(
				child => referencesName(child) || undefined
			);
		}
		return !referencesName(fn);
	}
	function visit(node: Node, source: SourceFile, owner?: Node): void {
		if (mode === 'linked' && isStringLiteral(node)) quoted.add(node.text);
		if (
			remix &&
			(node.kind === SyntaxKind.TypeQuery ||
				node.kind === SyntaxKind.ImportType)
		)
			return;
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
		// Named re-exports are resolved individually by getExportsOfModule
		// below. Star re-exports are also resolved there, including any opaque
		// consumers of the barrel. Only namespace exports create an object.
		if (
			isExportDeclaration(node) &&
			!node.isTypeOnly &&
			node.exportClause?.kind === SyntaxKind.NamespaceExport
		)
			boundary(node.moduleSpecifier);
		if (isCallExpression(node)) {
			if (
				node.expression.kind === SyntaxKind.ImportKeyword ||
				(isIdentifier(node.expression) &&
					node.expression.text === 'require')
			) {
				if (remix && node.expression.kind === SyntaxKind.ImportKeyword)
					lazyImports.push(node);
				else boundary(node.arguments[0]);
				indirect = true;
			}
			if (isIdentifier(node.expression)) {
				calls.push(node);
				if (queryNames.has(node.expression.text))
					queryCombination(node);
			}
			// A synchronous arrow in callee position has exactly this
			// invocation. Connect its result even without a named binding.
			if (remix && isParenthesizedExpression(node.expression)) {
				const impl = unwrap(node.expression);
				if (
					isArrowFunction(impl) &&
					!impl.modifiers?.some(
						m => m.kind === SyntaxKind.AsyncKeyword
					)
				) {
					callbacks.add(impl);
					immediate.set(node, impl);
				}
			}
			const hook = reactHook?.(node.expression);
			if (hook) {
				hookCalls.set(node, hook);
				// React compares dependencies by position and identity. Keep
				// fresh, unaliased dependency slots distinct like a tuple.
				const index = hook === 'useImperativeHandle' ? 2 : 1;
				const deps = node.arguments[index];
				if (
					deps &&
					node.arguments.length === index + 1 &&
					!node.arguments.some(isSpreadElement) &&
					isArrayLiteralExpression(deps) &&
					/^use(Memo|Callback|Effect|LayoutEffect|InsertionEffect|ImperativeHandle)$/.test(
						hook
					)
				)
					dependencies.add(deps);
			}
			if (remix)
				for (const argument of node.arguments)
					if (
						isArrowFunction(argument) ||
						(isFunctionExpression(argument) &&
							(!argument.name ||
								privateName(argument, argument.name)))
					)
						inline.add(argument);
		}
		// Computed keys stay unchanged. Every indexed or direct lookup
		// may return any of the stored objects, including after aliasing.
		if (
			remix &&
			isObjectLiteralExpression(node) &&
			node.properties.length &&
			node.properties.every(
				p =>
					isPropertyAssignment(p) &&
					p.name.kind === SyntaxKind.ComputedPropertyName
			)
		) {
			const table = slot(node);
			table.keysObserved = true;
			table.objects.push(node);
			const row = member(table, computedValue);
			values(table).join(row);
			for (const p of node.properties)
				if (isPropertyAssignment(p)) inputs.push([row, p.initializer]);
		}
		if (
			isObjectLiteralExpression(node) &&
			plainObject(node, remix, mode === 'linked')
		) {
			const g = slot(node);
			g.objects.push(node);
			for (const prop of node.properties) {
				if (isSpreadAssignment(prop)) inputs.push([g, prop.expression]);
				else if (
					(isGetAccessorDeclaration(prop) ||
						isSetAccessorDeclaration(prop)) &&
					inspectsReceiver(prop)
				)
					g.open = true;
				// Reading a getter yields its return value. Keep the getter
				// itself intact and connect each return to the same member
				// as a data property, so escapes flow back into every path.
				else if (
					remix &&
					isGetAccessorDeclaration(prop) &&
					(isIdentifier(prop.name) || isStringLiteral(prop.name))
				)
					slot(prop).join(member(g, prop.name.text));
				else if (
					remix &&
					(isPropertyAssignment(prop) ||
						isShorthandPropertyAssignment(prop)) &&
					(isIdentifier(prop.name) || isStringLiteral(prop.name))
				) {
					const storage = slotWrites?.get(prop);
					inputs.push([
						storage
							? metadataValue(storage)
							: member(g, prop.name.text),
						isPropertyAssignment(prop)
							? prop.initializer
							: prop.name,
					]);
				}
			}
		}
		if (
			remix &&
			(isNewExpression(node) || isCallExpression(node)) &&
			emptyArrayConstruction(node, checker) &&
			intrinsic(node, /^ArrayConstructor$/)
		) {
			const array = slot(node);
			array.root.arrayLiteral = true;
			element(array);
		}
		// Native collections preserve identity. A Map constructor takes
		// entries, whereas Set iteration exposes the elements directly.
		if (
			remix &&
			isNewExpression(node) &&
			isIdentifier(node.expression) &&
			/^(Weak)?(Map|Set)$/.test(node.expression.text) &&
			intrinsic(node, /^(Weak)?(Map|Set)Constructor$/)
		) {
			const source = node.arguments?.[0];
			if (
				source &&
				node.arguments?.length === 1 &&
				node.expression.text.endsWith('Map') &&
				nativeMap(source)
			) {
				// A copy has its own container, but both maps contain the same
				// key and value references. Never merge those two positions.
				const container = slot(node);
				const input = collection(source);
				for (const key of [mapKey, mapValue] as const)
					member(container, key).join(member(input, key));
			} else if (!source || isArray(source)) {
				const container = slot(node);
				if (node.expression.text.endsWith('Map')) {
					const value = member(container, mapValue);
					if (source) {
						const pair = element(collection(source));
						value.join(member(pair, 1));
						member(pair, 0).join(member(container, mapKey));
					}
				} else if (source)
					element(container).join(element(collection(source)));
			}
		}
		if (remix && isArrayLiteralExpression(node)) {
			const array = slot(node);
			array.root.arrayLiteral = true;
			// Tuples carry one layout per position. Generic iteration or
			// a mutation merges these positions into the element slot below.
			const tuple =
				!node.elements.some(isSpreadElement) &&
				(dependencies.has(node) ||
					checker.isTupleType(checker.getTypeAtLocation(node)));
			if (!tuple) element(array, true);
			for (const [index, item] of node.elements.entries()) {
				if (isSpreadElement(item))
					inputs.push([array, item.expression]);
				else
					inputs.push([
						tuple ? member(array, index) : element(array, true),
						item,
					]);
			}
		}
		if (
			remix &&
			isForOfStatement(node) &&
			isVariableDeclarationList(node.initializer)
		) {
			const decl = node.initializer.declarations[0];
			if (decl && (isIdentifier(decl.name) || pattern(decl.name))) {
				const item = bind(decl, decl.name);
				if (!node.awaitModifier && isCallExpression(node.expression))
					loopItems.set(node.expression, item);
				const source = collection(node.expression);
				// Direct Map iteration yields [key,value], not a homogeneous
				// array. Keep both element layouts distinct through destructuring.
				if (nativeMap(node.expression)) mapEntry(item, source);
				else item.join(element(source));
			}
		}
		if (
			remix &&
			isElementAccessExpression(node) &&
			hasArrayStorage(node.expression) &&
			(numericIndices?.has(node.argumentExpression) ||
				isNumericLiteral(node.argumentExpression) ||
				(checker.getTypeAtLocation(node.argumentExpression).flags &
					TypeFlags.NumberLike) !==
					0)
		) {
			const array = collection(node.expression);
			const key = node.argumentExpression;
			slot(node).join(
				isNumericLiteral(key)
					? member(array, Number(key.text))
					: element(array)
			);
		}
		if (
			remix &&
			isCallExpression(node) &&
			isPropertyAccessExpression(node.expression)
		) {
			const { name, expression } = node.expression;
			const callback = node.arguments[0];
			if (
				/^(get|set|delete|has|clear|values|keys|entries)$/.test(
					name.text
				) &&
				intrinsic(node, /^(WeakMap|Map|ReadonlyMap)$/)
			) {
				// The native operation compares object identity. A lookup
				// never inserts its argument into the iterated key set.
				if (
					callback &&
					!isSpreadElement(callback) &&
					/^(get|has|delete)$/.test(name.text)
				)
					collection(callback);
				const map = collection(expression);
				const value = member(map, mapValue);
				if (name.text === 'set') {
					inputs.push(
						[value, node.arguments[1]],
						[member(map, mapKey), node.arguments[0]]
					);
					if (node.parent.kind !== SyntaxKind.ExpressionStatement)
						slot(node).join(map);
				} else if (name.text === 'get') slot(node).join(value);
				else if (name.text === 'values')
					element(slot(node)).join(value);
				else if (name.text === 'keys')
					element(slot(node)).join(member(map, mapKey));
				else if (name.text === 'entries')
					mapEntry(element(slot(node)), map);
			}
			if (
				/^(add|has|delete|clear|keys|values)$/.test(name.text) &&
				intrinsic(node, /^(Set|ReadonlySet|WeakSet)$/)
			) {
				if (
					callback &&
					!isSpreadElement(callback) &&
					/^(has|delete)$/.test(name.text)
				)
					collection(callback);
				const set = collection(expression);
				if (name.text === 'add') {
					inputs.push([element(set), callback]);
					if (node.parent.kind !== SyntaxKind.ExpressionStatement)
						slot(node).join(set);
				} else if (name.text === 'keys' || name.text === 'values')
					element(slot(node)).join(element(set));
			}
			if (
				name.text === 'assign' &&
				callback &&
				node.arguments.length > 1 &&
				!node.arguments.some(isSpreadElement) &&
				intrinsic(node, /^ObjectConstructor$/)
			) {
				const groups = node.arguments.map(collection);
				copies.push(groups);
				if (node.parent.kind !== SyntaxKind.ExpressionStatement)
					slot(node).join(groups[0]!);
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
					dictionary.keysObserved = name.text === 'keys';
					dictionary.valuesObserved = name.text === 'values';
					if (name.text === 'values') {
						element(slot(node)).join(
							isArray(callback)
								? element(dictionary)
								: values(dictionary)
						);
					}
				}
			}
			// Native array searches compare object identity without reading
			// any fields. Keep the receiver and needle separate, and leave
			// fromIndex alone because numeric coercion can run user code.
			if (
				callback &&
				!isSpreadElement(callback) &&
				/^(indexOf|lastIndexOf|includes)$/.test(name.text) &&
				intrinsic(node, /^(Readonly)?Array$/) &&
				isArray(expression)
			) {
				collection(expression);
				collection(callback);
			}
			// Group keys are callback results, while each bucket contains
			// references to the original rows. The callback receives no map.
			if (
				name.text === 'groupBy' &&
				callback &&
				(isArray(callback) ||
					(isCallExpression(callback) &&
						isIdentifier(callback.expression) &&
						generatorCall(callback))) &&
				node.arguments.length === 2 &&
				isArrowFunction(node.arguments[1]!) &&
				intrinsic(node, /^MapConstructor$/) &&
				standardConstructor(expression, 'Map', checker)
			) {
				const key = node.arguments[1]!;
				methods.set(node, key);
				callbacks.add(key);
			}
			// Array.from either copies references or supplies a row and
			// index to its mapper. An iterable can have unknown producers
			// even when the mapped result is a closed local literal.
			if (
				callback &&
				name.text === 'from' &&
				!node.arguments.some(isSpreadElement) &&
				intrinsic(node, /^ArrayConstructor$/)
			) {
				const mapper = node.arguments[1];
				if (
					!mapper &&
					(isArray(callback) || projectedIterator(callback))
				)
					element(slot(node)).join(element(collection(callback)));
				else if (
					mapper &&
					(isArrowFunction(mapper) ||
						(isFunctionExpression(mapper) && !mapper.name) ||
						isIdentifier(mapper))
				) {
					methods.set(node, mapper);
					callbacks.add(mapper);
				}
			}
			if (
				name.text === 'concat' &&
				isArray(expression) &&
				node.arguments.every(
					arg => !isSpreadElement(arg) && isArray(arg)
				)
			) {
				const result = element(slot(node));
				result.join(element(collection(expression)));
				for (const input of node.arguments)
					result.join(element(collection(input)));
			}
			// Array.entries yields [index, item]. Connecting just slot 1
			// avoids conflating the numeric index with the row or its keys.
			if (
				name.text === 'entries' &&
				!node.arguments.length &&
				intrinsic(node, /^(Readonly)?Array$/) &&
				isArray(expression)
			)
				member(element(slot(node)), 1).join(
					element(collection(expression))
				);
			// flat copies references. Mixed inputs can contribute a row at
			// any level up to the requested depth. Join all such rows even
			// if an assertion hid the scalar alternative from the checker.
			if (
				remix &&
				name.text === 'flat' &&
				node.arguments.length <= 1 &&
				(!callback || isNumericLiteral(callback)) &&
				intrinsic(node, /^(Readonly)?Array$/) &&
				isArray(expression)
			) {
				const depth = callback ? Number(callback.text) : 1;
				const result = element(slot(node));
				const row = element(collection(expression));
				if (depth === 1) {
					// Keep the nested array independent from its elements. Other
					// consumers can iterate that same array before or after flat().
					const projections = shallow.get(row) ?? [];
					projections.push(result);
					shallow.set(row, projections);
				} else result.join(row);
				// An element can be either a scalar record or another
				// array. Follow only existing array and tuple edges.
				if (depth > 1) {
					row.root.arrayLiteral = true;
					row.root.flattenedRow = true;
					flattened.add(row);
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
				(isArrowFunction(callback) ||
					(isFunctionExpression(callback) && !callback.name) ||
					isIdentifier(callback)) &&
				((node.arguments.length === 1 &&
					/^(map|flatMap|filter|find|findLast|findIndex|findLastIndex|some|every|forEach|sort)$/.test(
						name.text
					)) ||
					(node.arguments.length <= 2 &&
						/^(reduce|reduceRight)$/.test(name.text) &&
						!node.arguments.some(isSpreadElement) &&
						intrinsic(node, /^(Readonly)?Array$/))) &&
				isArray(expression)
			) {
				methods.set(node, callback);
				callbacks.add(callback);
			}
		}
		if (
			isVariableDeclaration(node) &&
			(isIdentifier(node.name) || pattern(node.name)) &&
			(node.initializer ||
				(remix &&
					isIdentifier(node.name) &&
					!!(node.parent.flags & NodeFlags.Let))) &&
			isVariableStatement(node.parent.parent) &&
			(!node.parent.parent.modifiers?.length ||
				(remix && !!(node.parent.flags & NodeFlags.Const))) &&
			!(node.parent.flags & NodeFlags.Using)
		) {
			if (
				isIdentifier(node.name) &&
				consumed?.factories.get(source)?.has(node.name.text)
			)
				exposed.add(node);
			inputs.push([bind(node, node.name), node.initializer]);
		}
		if (isFunctionLikeDeclaration(node)) {
			const asyncFunction = node.modifiers?.some(
				m => m.kind === SyntaxKind.AsyncKeyword
			);
			owner = node;
			if (
				remix &&
				!asyncFunction &&
				isFunctionDeclaration(node) &&
				node.name &&
				node.asteriskToken &&
				node.body
			) {
				slot(node);
				bindings.add(node.name.text);
				yielded.set(node, []);
			}
			if (
				remix &&
				isArrowFunction(node) &&
				!asyncFunction &&
				isReturnStatement(node.parent) &&
				isFunctionDeclaration(node.parent.parent.parent)
			)
				inline.add(node);
			const literalArrow =
				remix &&
				!inline.has(node) &&
				!callbacks.has(node) &&
				!asyncFunction &&
				isArrowFunction(node) &&
				isPropertyAssignment(node.parent) &&
				node.parent.initializer === node &&
				isIdentifier(node.parent.name) &&
				slots.has(node.parent.parent);
			// A concise object method has the same dispatch proof as an
			// installed arrow only when it does not depend on its receiver.
			const localMethod =
				remix &&
				!asyncFunction &&
				isMethodDeclaration(node) &&
				isObjectLiteralExpression(node.parent) &&
				isIdentifier(node.name) &&
				slots.has(node.parent) &&
				!inspectsReceiver(node);
			const binding =
				literalArrow || localMethod
					? node
					: (isFunctionDeclaration(node) && node.name) ||
							((isArrowFunction(node) ||
								isFunctionExpression(node)) &&
								(callbacks.has(node) || inline.has(node)))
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
						(!p.dotDotDotToken ||
							(remix && isIdentifier(p.name))) &&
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
				if (asyncFunction) {
					const results: Node[] = [];
					asynchronous.set(node, results);
					fulfillment.set(binding, results);
					if (
						isArrowFunction(node) &&
						node.body.kind !== SyntaxKind.Block
					)
						results.push(node.body);
				}
				const result = slot(node);
				const params = node.parameters.map(p => {
					const group = bind(p, p.name);
					// Rest positions and successive payloads of a growing record
					// cannot share a single allocation-specific layout.
					if (
						p.dotDotDotToken ||
						(p.type &&
							isTypeReferenceNode(p.type) &&
							p.type.typeArguments?.length &&
							expandingRecord(
								checker.getTypeAtLocation(p.type),
								checker
							))
					)
						group.root.open = true;
					if (p.initializer) inputs.push([group, p.initializer]);
					return group;
				});
				functions.set(binding, { params, result });
				if (literalArrow) stored.set(node, new Group());
				if (localMethod)
					stored.set(
						node,
						member(slots.get(node.parent)!, node.name.text)
					);
				if (
					!asyncFunction &&
					isArrowFunction(node) &&
					node.body.kind !== SyntaxKind.Block
				)
					inputs.push([result, node.body]);
			} else if (remix && node.body) {
				// Parameters to opaque callbacks (including JSX components
				// and assigned methods) are incoming, externally owned data.
				for (const p of node.parameters)
					if (isIdentifier(p.name) || pattern(p.name)) {
						bind(p, p.name);
						exposed.add(p);
					}
			}
		}
		if (owner && isYieldExpression(node)) {
			if (node.asteriskToken && yielded.has(owner)) exposed.add(owner);
			else if (node.expression) yielded.get(owner)?.push(node.expression);
		}
		if (owner && !yielded.has(owner) && isReturnStatement(node)) {
			const results = asynchronous.get(owner);
			if (results) {
				if (node.expression) results.push(node.expression);
			} else {
				const result = slots.get(owner);
				if (result) inputs.push([result, node.expression]);
			}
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

	for (const call of lazyImports) {
		const members = lazyMembers(call, checker);
		if (
			!members ||
			[...members].some(
				([el, fn]) => !slots.has(el) || !functions.has(fn)
			)
		)
			boundary(call.arguments[0]);
		else
			for (const [binding, fn] of members) {
				lazyBindings.set(binding, fn);
				imported.add(fn);
			}
	}

	// React retains the initial value in a stable mutable cell. Its
	// "current" key is public, but the value only escapes if the ref or
	// a read of the cell escapes. Resolve the import, including aliases,
	// so unrelated functions and shadowed bindings stay opaque.

	const states = new Map<Node, CallExpression>();
	const memoized = new Map<Node, CallExpression>();
	if (remix) {
		for (const [call, hook] of hookCalls) {
			if (
				call.arguments.length > 2 ||
				call.arguments.some(isSpreadElement)
			)
				continue;
			// During a transition React may return the previous render's
			// value or the optional initial value. Both come from this call.
			if (hook === 'useDeferredValue' && call.arguments.length) {
				const output = slot(call);
				for (const input of call.arguments)
					inputs.push([output, input]);
				continue;
			}
			if (hook === 'useState') {
				const decl = call.parent;
				if (
					call.arguments.length <= 1 &&
					isVariableDeclaration(decl) &&
					isArrayBindingPattern(decl.name) &&
					decl.initializer === call &&
					decl.parent.flags & NodeFlags.Const &&
					isVariableStatement(decl.parent.parent) &&
					!decl.parent.parent.modifiers?.length &&
					decl.name.elements.length === 2 &&
					decl.name.elements.every(
						e =>
							isBindingElement(e) &&
							e.name &&
							isIdentifier(e.name) &&
							!e.initializer &&
							!e.dotDotDotToken &&
							slots.has(e)
					)
				)
					states.set(decl.name.elements[1]!, call);
				continue;
			}
			if (hook === 'memo') {
				const binding = call.parent;
				if (
					isVariableDeclaration(binding) &&
					binding.initializer === call &&
					binding.parent.flags & NodeFlags.Const &&
					isIdentifier(binding.name) &&
					slots.has(binding)
				)
					memoized.set(binding, call);
				continue;
			}
			if (hook !== 'useRef') {
				const [compute] = call.arguments;
				// React can return a previous render's closure from the
				// same allocation site. The const binding and the callback
				// therefore have one parameter and result layout.
				const binding = call.parent;
				if (
					hook === 'useCallback' &&
					compute &&
					inline.has(compute) &&
					isVariableDeclaration(binding) &&
					binding.initializer === call &&
					binding.parent.flags & NodeFlags.Const &&
					isIdentifier(binding.name) &&
					slots.has(binding)
				) {
					const fn = functions.get(compute);
					if (fn) {
						functions.set(binding, fn);
						callbacks.add(compute);
					}
				}
				if (
					hook === 'useMemo' &&
					compute &&
					inline.has(compute) &&
					!asynchronous.has(compute)
				) {
					const fn = functions.get(compute);
					if (fn && !fn.params.length) {
						callbacks.add(compute);
						slot(call).join(fn.result);
					}
				}
				continue;
			}
			if (call.arguments.length > 1) continue;
			const cell = slot(call);
			cell.reactRef = true;
			cell.keysObserved = true;
			inputs.push([member(cell, 'current'), call.arguments[0]]);
		}
	}
	for (const [call, value] of combinations) {
		const body =
			isCallExpression(value) && hookCalls.get(value) === 'useCallback'
				? value.arguments[0]
				: value;
		if (
			!body ||
			!isArrowFunction(body) ||
			asynchronous.has(body) ||
			body.parameters.length > 1
		)
			continue;
		const fn = functions.get(body);
		if (!fn) continue;
		for (const param of fn.params) param.root.open = true;
		callbacks.add(body);
		slot(call).join(fn.result);
	}
	// A JSX tag supplies one props object. React owns its shape and
	// observes the result. Link ordinary prop values independently so
	// serializing one does not expose its siblings. A spread or indirect
	// use still exposes every input via the ordinary escape path.
	const componentUses = new Set<Node>();
	const jsxNames: [Group, string[]][] = [];
	function componentCall(id: Identifier, decl: Node, privateMemo = false) {
		const tag = id.parent;
		if (isJsxClosingElement(tag)) return tag.tagName === id;
		if (
			!(isJsxSelfClosingElement(tag) || isJsxOpeningElement(tag)) ||
			tag.tagName !== id ||
			!/^[A-Z]/.test(id.text)
		)
			return false;
		const fn = functions.get(decl);
		if (!fn || fn.params.length !== 1) return false;
		const props = fn.params[0]!;
		// The automatic runtime copies ordinary props into a fresh object.
		// Reserve framework keys and, for memo, all explicit overrides.
		// A rest parameter forwards the unconsumed fields by name. Keep
		// explicit attributes in the same layout as their spread overrides.
		// An exposed component, foreign spread or reflected rest still opens
		// the entire props group through the normal alias edges.
		const first = isFunctionDeclaration(decl) && decl.parameters[0];
		const rest =
			first &&
			isObjectBindingPattern(first.name) &&
			first.name.elements.some(e => e.dotDotDotToken);
		if (
			(privateMemo || rest) &&
			consumed?.automatic.has(tag.getSourceFile())
		) {
			const keep = [
				'children',
				'key',
				'ref',
				'__self',
				'__source',
				'__proto__',
			];
			for (const attr of tag.attributes.properties)
				if (isJsxAttribute(attr) && isIdentifier(attr.name))
					if (rest && !keep.includes(attr.name.text))
						props.root.reads.push(attr.name);
					else keep.push(attr.name.text);
			componentUses.add(decl);
			jsxNames.push([props, keep]);
		} else props.root.keysObserved = true;
		fn.result.root.open = true;
		if (isJsxOpeningElement(tag)) {
			const children = member(props, 'children');
			children.root.open = true;
		}
		for (const attr of tag.attributes.properties) {
			// JSX copies the props while preserving each nested value by
			// identity. Merge projected values and explicit overrides into
			// the same slots. Opaque inputs expose the corresponding shape.
			if (isJsxSpreadAttribute(attr)) {
				if (
					!isIdentifier(attr.expression) &&
					!isObjectLiteralExpression(attr.expression)
				)
					return false;
				inputs.push([props, attr.expression]);
				continue;
			}
			if (!isJsxAttribute(attr) || !isIdentifier(attr.name)) return false;
			const name = attr.name.text;
			if (/^(key|ref|__self|__source|__proto__)$/.test(name)) continue;
			const value = member(props, name);
			const init = attr.initializer;
			if (!init) value.root.primitives |= TypeFlags.BooleanLike;
			else if (isStringLiteral(init))
				value.root.primitives |= TypeFlags.StringLike;
			else if (isJsxExpression(init) && init.expression)
				inputs.push([value, init.expression]);
			else return false;
		}
		return true;
	}
	const references = ids.filter(
		id =>
			bindings.has(id.text) &&
			!(isPropertyAccessExpression(id.parent) && id.parent.name === id)
	);
	// Query v5 runs select in the observer. Its output isn't the cached
	// value. Check each call of a local options factory independently,
	// including indexed results supplied to a combine callback.
	const selectedReads = new Map<Node, Group>();
	if (remix && observerNames.size) {
		function binding(id: Identifier) {
			const parent = id.parent;
			const symbol = isShorthandPropertyAssignment(parent)
				? checker.getShorthandAssignmentValueSymbol(parent)
				: isExportSpecifier(parent)
					? checker.getExportSpecifierLocalTargetSymbol(parent)
					: checker.getSymbolAtLocation(id);
			const defs = symbol?.declarations;
			return defs?.length === 1 ? defs[0]?.resolve() : undefined;
		}
		function api(n: Node, key: string) {
			if (
				!isCallExpression(n) ||
				n.arguments.length !== 1 ||
				!isIdentifier(n.expression)
			)
				return false;
			const spec = binding(n.expression);
			return !!spec && observerNames.get(spec) === key;
		}
		function privateConstant(d: Node) {
			return (
				isVariableDeclaration(d) &&
				isIdentifier(d.name) &&
				!d.type &&
				d.parent.flags & NodeFlags.Const &&
				isVariableStatement(d.parent.parent) &&
				!d.parent.parent.modifiers?.length
			);
		}
		function all(name: Identifier, test: (n: Identifier) => boolean) {
			let count = 0;
			for (const n of references) {
				if (
					n === name ||
					n.text !== name.text ||
					binding(n) !== name.parent
				)
					continue;
				if (!test(n)) return false;
				count++;
			}
			return count > 0;
		}
		function discarded(node: Node) {
			const call = node.parent;
			return (
				isCallExpression(call) &&
				call.expression === node &&
				!call.arguments.length &&
				(call.parent.kind === SyntaxKind.VoidExpression ||
					isExpressionStatement(call.parent))
			);
		}
		function retryList(
			selector: Node,
			hook: CallExpression,
			combine: Node
		) {
			if (
				!isArrowFunction(selector) ||
				selector.body.kind !== SyntaxKind.PropertyAccessExpression
			)
				return false;
			const map = selector.parent,
				prop = map.parent;
			if (
				!isCallExpression(map) ||
				!isPropertyAccessExpression(map.expression) ||
				map.expression.name.text !== 'map' ||
				!isPropertyAssignment(prop) ||
				!isIdentifier(prop.name) ||
				!isReturnStatement(prop.parent.parent) ||
				prop.parent.parent.parent.parent !== combine ||
				!privateConstant(hook.parent) ||
				!isVariableDeclaration(hook.parent) ||
				!isIdentifier(hook.parent.name)
			)
				return false;
			const key = prop.name.text;
			return all(hook.parent.name, n => {
				const access = n.parent;
				if (
					!isPropertyAccessExpression(access) ||
					access.expression !== n
				)
					return false;
				if (access.name.text !== key) return true;
				const loop = access.parent;
				if (
					isPropertyAccessExpression(loop) &&
					loop.expression === access &&
					loop.name.text === 'length' &&
					fieldReadPosition(loop)
				)
					return true;
				if (
					!isForOfStatement(loop) ||
					loop.expression !== access ||
					loop.initializer.kind !==
						SyntaxKind.VariableDeclarationList ||
					!('declarations' in loop.initializer)
				)
					return false;
				const item = loop.initializer.declarations[0];
				return (
					!!item &&
					isIdentifier(item.name) &&
					!!(loop.initializer.flags & NodeFlags.Const) &&
					all(item.name, discarded)
				);
			});
		}
		function analyze(
			factory: Identifier,
			selected: Identifier,
			output: Group
		) {
			if (unsafe.has(factory.getSourceFile())) return;
			const reads: Node[] = [];
			function data(
				n: Identifier,
				hook?: CallExpression,
				combine?: Node
			) {
				const access = n.parent;
				if (
					!isPropertyAccessExpression(access) ||
					access.expression !== n
				)
					return false;
				const key = access.name.text;
				if (key === 'data') {
					reads.push(access);
					return true;
				}
				if (key === 'refetch')
					return (
						discarded(access) ||
						!!(
							hook &&
							combine &&
							isArrowFunction(access.parent) &&
							access.parent.body === access &&
							retryList(access.parent, hook, combine)
						)
					);
				return /^is(Pending|Fetching|Error|Success)$/.test(key);
			}
			function batch(hook: CallExpression) {
				const value = combinations.get(hook);
				if (!value) return false;
				const cb =
					isCallExpression(value) &&
					hookCalls.get(value) === 'useCallback'
						? value.arguments[0]
						: value;
				if (
					!cb ||
					!isArrowFunction(cb) ||
					!callbacks.has(cb) ||
					cb.parameters.length !== 1
				)
					return false;
				const arg = cb.parameters[0]!;
				const visited = new Set<Node>();
				function check(id: Identifier | CallExpression): boolean {
					const access = id.parent,
						map = access.parent;
					if (
						!isPropertyAccessExpression(access) ||
						access.expression !== id ||
						!isCallExpression(map) ||
						map.expression !== access ||
						!/^(filter|map|flatMap|some|every)$/.test(
							access.name.text
						) ||
						map.arguments.length !== 1
					)
						return false;
					const row = map.arguments[0]!;
					if (
						!isArrowFunction(row) ||
						row.parameters.length > 2 ||
						!row.parameters.length ||
						!methods.has(map)
					)
						return false;
					const param = row.parameters[0]!;
					if (
						!isIdentifier(param.name) ||
						param.initializer ||
						param.dotDotDotToken
					)
						return false;
					for (const n of references)
						if (
							n !== param.name &&
							n.text === param.name.text &&
							binding(n) === param &&
							!data(n, hook, cb)
						)
							return false;
					if (access.name.text !== 'filter') return true;
					const dest = map.parent;
					if (
						isPropertyAccessExpression(dest) &&
						dest.expression === map
					)
						return check(map);
					if (
						!privateConstant(dest) ||
						!isVariableDeclaration(dest) ||
						!isIdentifier(dest.name) ||
						visited.has(dest)
					)
						return false;
					visited.add(dest);
					return all(dest.name, check);
				}
				return (
					isIdentifier(arg.name) &&
					!arg.initializer &&
					!arg.dotDotDotToken &&
					all(arg.name, check)
				);
			}
			if (
				!all(factory, n => {
					const make = n.parent,
						p = make.parent;
					if (!isCallExpression(make) || make.expression !== n)
						return false;
					if (
						api(p, 'useQuery') &&
						privateConstant(p.parent) &&
						isVariableDeclaration(p.parent) &&
						isIdentifier(p.parent.name)
					)
						return all(p.parent.name, n => data(n));
					if (
						!isArrowFunction(p) ||
						p.body !== make ||
						!isCallExpression(p.parent) ||
						methods.get(p.parent) !== p ||
						!isPropertyAccessExpression(p.parent.expression) ||
						p.parent.expression.name.text !== 'map'
					)
						return false;
					const prop = p.parent.parent;
					if (
						!isPropertyAssignment(prop) ||
						!isIdentifier(prop.name) ||
						prop.name.text !== 'queries' ||
						!isObjectLiteralExpression(prop.parent)
					)
						return false;
					const hook = prop.parent.parent;
					return (
						isCallExpression(hook) &&
						api(hook, 'useQueries') &&
						batch(hook)
					);
				}) ||
				!reads.length
			)
				return;
			callbacks.add(selected);
			for (const access of reads) selectedReads.set(access, output);
		}
		for (const call of calls) {
			if (!api(call, 'queryOptions') || !isReturnStatement(call.parent))
				continue;
			const factory = call.parent.parent.parent;
			if (
				!isFunctionDeclaration(factory) ||
				factory.modifiers?.length ||
				!factory.name ||
				factory.body !== call.parent.parent ||
				factory.body.statements.length !== 1 ||
				factory.asteriskToken
			)
				continue;
			const options = call.arguments[0]!;
			if (
				!isObjectLiteralExpression(options) ||
				!options.properties.every(
					p =>
						(isPropertyAssignment(p) ||
							isShorthandPropertyAssignment(p)) &&
						isIdentifier(p.name) &&
						/^(queryKey|queryFn|select|enabled|retry|meta|staleTime|gcTime)$/.test(
							p.name.text
						)
				)
			)
				continue;
			const select = options.properties.filter(
				p =>
					'name' in p &&
					p.name &&
					isIdentifier(p.name) &&
					p.name.text === 'select'
			);
			const prop = select[0];
			if (
				select.length !== 1 ||
				!prop ||
				!isPropertyAssignment(prop) ||
				!isIdentifier(prop.initializer)
			)
				continue;
			const target = binding(prop.initializer),
				sig = target && functions.get(target);
			if (
				!target ||
				!sig ||
				!isFunctionDeclaration(target) ||
				target.modifiers?.length ||
				target.asteriskToken ||
				sig.params.length !== 1 ||
				!(
					checker.getTypeAtLocation(target.parameters[0]!).flags &
					TypeFlags.StringLike
				)
			)
				continue;
			analyze(factory.name, prop.initializer, sig.result);
		}
	}
	const contextCallbacks = new Map<Identifier, Node>();
	const targets = new Map<Identifier, Node>();
	const indirectSelectors = new Set<Node>();
	// Delay just the argument references until closed callback slots
	// have been identified. A single unaccounted use still escapes.
	// Keep a callable's identity separate from the records it returns.
	const lazyTargets = new Set(deferred?.values());

	const pendingCallbacks = new Map<Node, Node>();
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
				const binding = handle.resolve();
				if (!binding || !slots.has(binding)) continue;
				const decl =
					deferred?.get(id) ?? lazyBindings.get(binding) ?? binding;
				if (lazyTargets.has(decl) && deferredFields?.get(p) === decl)
					continue;
				if (declarations.length !== 1 || unsafe.has(id.getSourceFile()))
					exposed.add(decl);
				if ('name' in binding && binding.name === id) continue;
				// In { transform: apply }, the imported name is not an
				// additional reference to the function.
				if (
					isBindingElement(p) &&
					p.propertyName === id &&
					(lazyBindings.get(p) === decl ||
						(remix &&
							isObjectBindingPattern(p.parent) &&
							slots.has(p) &&
							!functions.has(decl) &&
							!stored.has(decl) &&
							!p.initializer &&
							!p.dotDotDotToken &&
							!!p.name &&
							isIdentifier(p.name)) ||
						(remix &&
							isMethodDeclaration(decl) &&
							stored.has(decl) &&
							!p.initializer &&
							!!p.name &&
							isIdentifier(p.name)))
				)
					continue;

				if (
					isImportSpecifier(p) ||
					(remix && p.kind === SyntaxKind.ImportClause)
				) {
					if (remix) imported.add(decl);
					continue;
				}
				if (
					isExportSpecifier(p) &&
					consumed?.get(id.getSourceFile())?.has(p.name.text) &&
					!routeExport(p.name.text, checker, decl)
				)
					continue;
				if (
					remix &&
					p.kind === SyntaxKind.ExportAssignment &&
					decl.getSourceFile() === id.getSourceFile() &&
					isFunctionDeclaration(decl) &&
					consumed?.defaultImports.has(id.getSourceFile())
				)
					continue;
				if (remix && componentCall(id, decl)) {
					indirectSelectors.add(decl);
					continue;
				}
				if (functions.has(decl) && dependencies.has(p)) continue;
				targets.set(id, decl);
				if (
					functions.has(decl) &&
					!callbacks.has(id) &&
					!(isCallExpression(p) && p.expression === id)
				) {
					if (
						remix &&
						isShorthandPropertyAssignment(p) &&
						slots.has(p.parent) &&
						(isFunctionDeclaration(decl) ||
							(isVariableDeclaration(decl) &&
								decl.parent.flags & NodeFlags.Const))
					) {
						if (!stored.has(decl)) stored.set(decl, new Group());
					} else if (
						remix &&
						isCallExpression(p) &&
						p.arguments.includes(id) &&
						(isFunctionDeclaration(decl) ||
							(isVariableDeclaration(decl) &&
								decl.parent.flags & NodeFlags.Const))
					)
						pendingCallbacks.set(id, decl);
					else if (
						remix &&
						isJsxExpression(p) &&
						p.expression === id &&
						isJsxAttribute(p.parent) &&
						isVariableDeclaration(decl) &&
						decl.initializer &&
						isCallExpression(decl.initializer) &&
						hookCalls.get(decl.initializer) === 'useCallback'
					)
						contextCallbacks.set(id, decl);
					else exposed.add(decl);
				}
			}
		}
	}
	// A private context stores values by identity. The default and
	// every provider must agree with each useContext call. Reject JSX
	// spreads, custom factories and references that expose the context.
	for (const [call, hook] of hookCalls) {
		const callbackContext =
			call.arguments[0]?.kind === SyntaxKind.NullKeyword;
		if (
			hook !== 'createContext' ||
			call.arguments.length !== 1 ||
			(!callbackContext && !isObjectLiteralExpression(call.arguments[0]!))
		)
			continue;
		const decl = call.parent;
		if (
			!isVariableDeclaration(decl) ||
			decl.initializer !== call ||
			!isIdentifier(decl.name) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(decl.parent.parent) ||
			decl.parent.parent.modifiers?.length ||
			exposed.has(decl) ||
			unsafe.has(call.getSourceFile())
		)
			continue;
		const writes: Node[] = [call.arguments[0]!],
			reads: CallExpression[] = [];
		let closed = true;
		for (const [id, binding] of targets) {
			if (binding !== decl) continue;
			const p = id.parent;
			if (
				isCallExpression(p) &&
				p.arguments.length === 1 &&
				p.arguments[0] === id &&
				hookCalls.get(p) === 'useContext'
			) {
				reads.push(p);
				continue;
			}
			if (
				!isPropertyAccessExpression(p) ||
				p.expression !== id ||
				p.name.text !== 'Provider'
			) {
				closed = false;
				break;
			}
			const tag = p.parent;
			if (isJsxClosingElement(tag)) continue;
			if (
				!(isJsxSelfClosingElement(tag) || isJsxOpeningElement(tag)) ||
				tag.tagName !== p ||
				!consumed?.returnedElement(
					isJsxOpeningElement(tag) ? tag.parent : tag
				) ||
				tag.attributes.properties.length !== 1
			) {
				closed = false;
				break;
			}
			const attr = tag.attributes.properties[0]!;
			if (
				!isJsxAttribute(attr) ||
				!isIdentifier(attr.name) ||
				attr.name.text !== 'value' ||
				!attr.initializer ||
				!isJsxExpression(attr.initializer) ||
				!attr.initializer.expression ||
				(!callbackContext &&
					!isObjectLiteralExpression(attr.initializer.expression))
			) {
				closed = false;
				break;
			}
			writes.push(attr.initializer.expression);
		}
		if (!closed || !reads.length) continue;
		if (callbackContext) {
			// React forwards the provider callback by identity. Prove a
			// single implementation and direct calls at every consumer.
			const provider = writes[1];
			if (!provider || writes.length !== 2 || !isIdentifier(provider))
				continue;
			const binding = contextCallbacks.get(provider);
			if (!binding || exposed.has(binding)) continue;
			const fn = functions.get(binding);
			if (!fn) continue;
			const aliases = new Set<Node>();
			for (const read of reads) {
				const alias = read.parent;
				if (
					!isVariableDeclaration(alias) ||
					alias.initializer !== read ||
					!(alias.parent.flags & NodeFlags.Const) ||
					!isIdentifier(alias.name) ||
					!isVariableStatement(alias.parent.parent) ||
					alias.parent.parent.modifiers?.length ||
					exposed.has(alias) ||
					!slots.has(alias)
				) {
					closed = false;
					break;
				}
				aliases.add(alias);
			}
			if (!closed) continue;
			for (const [ref, target] of targets) {
				if (!aliases.has(target)) continue;
				const use = ref.parent;
				if (dependencies.has(use)) continue;
				if (
					!isCallExpression(use) ||
					use.expression !== ref ||
					use.arguments.some(isSpreadElement)
				) {
					closed = false;
					break;
				}
			}
			if (!closed) continue;
			contextCallbacks.delete(provider);
			for (const alias of aliases) functions.set(alias, fn);
			continue;
		}
		const cell = new Group();
		for (const write of writes) inputs.push([cell, write]);
		for (const read of reads) slot(read).join(cell);
	}
	for (const decl of contextCallbacks.values()) exposed.add(decl);
	// nuqs uses a parser key as the URL parameter unless urlKeys
	// explicitly replaces it. The parser, alias table, returned state
	// and setter payloads must agree, including partial updates.
	const urlAliases = new Map<Group, Set<string>>();
	if (remix) {
		const hooks = new Set<Node>(),
			names = new Set<string>();
		for (const source of sources)
			for (const s of source.statements) {
				if (
					!isImportDeclaration(s) ||
					!isStringLiteral(s.moduleSpecifier) ||
					s.moduleSpecifier.text !== 'nuqs'
				)
					continue;
				const imports = s.importClause?.namedBindings;
				if (imports && isNamedImports(imports))
					for (const item of imports.elements)
						if (
							(item.propertyName ?? item.name).text ===
							'useQueryStates'
						) {
							hooks.add(item);
							names.add(item.name.text);
						}
			}
		for (const call of calls) {
			const fn = call.expression;
			if (
				!isIdentifier(fn) ||
				!names.has(fn.text) ||
				call.arguments.length !== 2
			)
				continue;
			const d = checker.getSymbolAtLocation(fn)?.declarations;
			if (d?.length !== 1 || !hooks.has(d[0]!.resolve()!)) continue;
			const decl = call.parent;
			if (
				!isVariableDeclaration(decl) ||
				decl.initializer !== call ||
				!(decl.parent.flags & NodeFlags.Const) ||
				!isArrayBindingPattern(decl.name) ||
				decl.name.elements.length !== 2 ||
				!decl.name.elements.every(
					e =>
						isBindingElement(e) &&
						e.name &&
						isIdentifier(e.name) &&
						slots.has(e) &&
						!e.initializer &&
						!e.dotDotDotToken
				)
			)
				continue;
			const [schema, opts] = call.arguments;
			if (
				!schema ||
				!opts ||
				!isObjectLiteralExpression(opts) ||
				opts.properties.length !== 1
			)
				continue;
			const prop = opts.properties[0]!;
			if (
				!isPropertyAssignment(prop) ||
				!isIdentifier(prop.name) ||
				prop.name.text !== 'urlKeys' ||
				!isObjectLiteralExpression(prop.initializer)
			)
				continue;
			const aliases = prop.initializer;
			const parser = isIdentifier(schema) ? targets.get(schema) : schema;
			const row =
				parser &&
				isVariableDeclaration(parser) &&
				parser.parent.flags & NodeFlags.Const
					? parser.initializer
					: parser;
			if (
				!row ||
				!isObjectLiteralExpression(row) ||
				!slots.has(row) ||
				!slots.has(aliases)
			)
				continue;
			const keys = new Set<string>();
			for (const p of row.properties) {
				if (isPropertyAssignment(p) && isIdentifier(p.name))
					keys.add(p.name.text);
			}
			if (keys.size !== row.properties.length) continue;
			const eligible = new Set<string>();
			if (
				!aliases.properties.every(p => {
					if (
						!isPropertyAssignment(p) ||
						!isIdentifier(p.name) ||
						!isStringLiteral(p.initializer) ||
						!p.initializer.text ||
						!keys.has(p.name.text)
					)
						return false;
					eligible.add(p.name.text);
					return true;
				}) ||
				!eligible.size
			)
				continue;
			const setter = decl.name.elements[1]!;
			if (exposed.has(setter) || unsafe.has(call.getSourceFile()))
				continue;
			const updates: Node[] = [];
			let ok = true;
			for (const [id, target] of targets) {
				if (target !== setter || dependencies.has(id.parent)) continue;
				const use = id.parent;
				if (
					!isCallExpression(use) ||
					use.expression !== id ||
					use.arguments.length !== 1 ||
					isSpreadElement(use.arguments[0]!)
				) {
					ok = false;
					break;
				}
				const update = use.arguments[0]!;
				const t = checker.getNonNullableType(
					checker.getTypeAtLocation(update)
				);
				if (
					!(t.flags & TypeFlags.Object) ||
					checker.getSignaturesOfType(t, SignatureKind.Call).length
				) {
					ok = false;
					break;
				}
				updates.push(update);
			}
			if (!ok) continue;
			const cell = member(slot(call), 0);
			// Redirect just the inner alias map. The options object and
			// parser values themselves remain library-owned.
			const edge = inputs.findIndex(([, value]) => value === aliases);
			if (edge < 0) continue;
			inputs.splice(edge, 1);
			inputs.push([cell, schema], [cell, aliases]);
			for (const value of updates) inputs.push([cell, value]);
			for (const key of keys) member(cell, key).root.open = true;
			urlAliases.set(cell, eligible);
		}
	}

	// A React setter writes the next render's value. Only connect the
	// cell after checking all setter references. An inline functional
	// update consumes that same cell and returns its replacement.
	if (states.size) {
		const writes = new Map<Node, Node[]>();
		for (const [id, decl] of targets) {
			const hook = states.get(decl);
			if (!hook) continue;
			const parent = id.parent;
			if (dependencies.has(parent)) continue;
			if (
				!isCallExpression(parent) ||
				parent.expression !== id ||
				parent.arguments.length !== 1 ||
				isSpreadElement(parent.arguments[0]!)
			) {
				states.delete(decl);
				continue;
			}
			const list = writes.get(decl) ?? [];
			list.push(parent.arguments[0]!);
			writes.set(decl, list);
		}
		for (const [setter, hook] of states) {
			if (exposed.has(setter) || unsafe.has(hook.getSourceFile()))
				continue;
			const initial = hook.arguments[0];
			const values = [...(writes.get(setter) ?? [])];
			if (initial) values.push(initial);
			if (
				!values.length ||
				!values.every(v => {
					if (isArrowFunction(v)) {
						const fn = functions.get(v);
						return (
							fn &&
							inline.has(v) &&
							!asynchronous.has(v) &&
							fn.params.length <= (v === initial ? 0 : 1)
						);
					}
					if (isObjectLiteralExpression(v) || placeholder(v))
						return true;
					if (
						!isCallExpression(v) &&
						!isIdentifier(v) &&
						!isPropertyAccessExpression(v)
					)
						return false;
					const type = checker.getNonNullableType(
						checker.getTypeAtLocation(v)
					);
					return (
						!!(type.flags & TypeFlags.Object) &&
						!checker.getSignaturesOfType(type, SignatureKind.Call)
							.length
					);
				})
			)
				continue;
			const cell = member(slot(hook), 0);
			for (const value of values) {
				if (isArrowFunction(value)) {
					const fn = functions.get(value)!;
					callbacks.add(value);
					cell.join(fn.result);
					if (fn.params[0]) cell.join(fn.params[0]);
				} else inputs.push([cell, value]);
			}
		}
	}
	for (const decl of consumed?.namespaceCalls.values() ?? []) {
		if (!functions.has(decl)) continue;
		imported.add(decl);
	}
	// Same-module calls can reach exports without a static import.
	// Framework exports and opaque modules retain their public contract.
	const localCalls = new Set<Node>();
	if (consumed)
		for (const call of calls) {
			const decl = targets.get(call.expression as Identifier);
			if (
				decl &&
				functions.has(decl) &&
				decl.getSourceFile() === call.getSourceFile()
			)
				localCalls.add(decl);
		}
	// A named callback passed to a local helper is a possible local
	// invocation too. Delay its export decision until every forwarding
	// slot is resolved. Framework and namespace exposure still wins.
	const callbackCandidates = new Set(pendingCallbacks.values());
	const callbackExports = new Set<Node>();
	const externalInputs = new Set<Node>();
	// The package graph supplies npm entry points. For Remix the whole
	// project is an input, but only framework hooks and opaque imports
	// need a stable ABI in addition to unreferenced exports. After linking,
	// protect every remaining chunk export from a second independent rename.
	// Resolve star re-exports before testing their source declarations.
	// The namespace itself has fixed keys, and a spread copies each value
	// by identity. Track the nested objects independently of their names.
	for (const [source, refs] of consumed?.namespaceCopies ?? []) {
		const mod = checker.getSymbolAtLocation(source);
		if (!mod) continue;
		const namespace = new Group();
		namespace.keysObserved = true;
		for (const ref of refs) namespaceValues.set(ref, namespace);
		for (const exp of checker.getExportsOfModule(mod)) {
			const sym =
				exp.flags & SymbolFlags.Alias
					? checker.getAliasedSymbol(exp)
					: exp;
			const decl = sym.declarations?.[0]?.resolve();
			if (!decl || !isVariableDeclaration(decl) || !slots.has(decl))
				continue;
			imported.add(decl);
			member(namespace, exp.name).join(slots.get(decl)!);
		}
	}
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
				// A named import closes the dependency module, except for
				// exported entry points, re-exports and opaque consumers.
				// An unused sibling function contributes no external input.
				const unused =
					decl.getSourceFile() === source &&
					isFunctionDeclaration(decl) &&
					consumed?.get(source)?.size &&
					!consumed.get(source)?.has(exported.name) &&
					!exposed.has(decl) &&
					!unsafe.has(source);
				if (
					!remix ||
					(!unused &&
						!imported.has(decl) &&
						!localCalls.has(decl) &&
						!callbackCandidates.has(decl)) ||
					opaque.has(source) ||
					consumed?.selections.get(source)?.has(exported.name) ||
					// A star forwards the original symbol. Its static callers
					// already contribute inputs at the declaration. Explicit
					// aliases can introduce an independent public spelling.
					(decl.getSourceFile() !== source &&
						!!(exported.flags & SymbolFlags.Alias) &&
						!consumed?.get(source)?.has(exported.name)) ||
					(routeExport(exported.name, checker, decl) &&
						!(
							exported.name === 'default' &&
							decl.getSourceFile() === source &&
							isFunctionDeclaration(decl) &&
							imported.has(decl) &&
							componentUses.has(decl) &&
							consumed?.defaultImports.has(source) &&
							!unsafe.has(source) &&
							!exposed.has(decl)
						))
				) {
					exposed.add(decl);
					// An exported alias can be the only public reference to an
					// otherwise local function. Its callers supply the original
					// parameter layout even when direct calls also occur here.
					let fn: Node | undefined = decl;
					const aliases = new Set<Node>();
					while (
						remix &&
						fn &&
						isVariableDeclaration(fn) &&
						!aliases.has(fn)
					) {
						aliases.add(fn);
						const init: Node | undefined =
							fn.initializer && unwrap(fn.initializer);
						fn =
							init && isIdentifier(init)
								? targets.get(init)
								: init;
					}
					if (remix && fn && isFunctionLikeDeclaration(fn))
						for (const p of fn.parameters) externalInputs.add(p);
				} else if (exported.name === 'default') {
					// React Router's withComponentProps supplies these four
					// values independently of the local JSX callers. Protect
					// their names and every nested field of those inputs.
					const props = functions.get(decl)!.params[0]!;
					const inputs = [
						'params',
						'loaderData',
						'actionData',
						'matches',
					];
					jsxNames.push([props, inputs]);
					for (const name of inputs)
						member(props, name).root.open = true;
				} else if (
					callbackCandidates.has(decl) &&
					!imported.has(decl) &&
					!localCalls.has(decl)
				)
					callbackExports.add(decl);
			}
		}
	}
	// An inline record belongs to this render. Other calls can supply a
	// public record with the same type. Only specialize literal fields that
	// neither the render function nor the comparator can observe here.
	const inactiveArrows = new Map<ObjectLiteralExpression, Node>();
	// A private provider can outlive every reader after the module graph
	// is closed. Prove that each context read is confined to an unused
	// function before considering any value to be write-only.
	const inactiveRows = new Map<ObjectLiteralExpression, Node>();
	function inactiveProvider(context: CallExpression) {
		const decl = context.parent,
			src = context.getSourceFile();
		if (
			!isVariableDeclaration(decl) ||
			!isIdentifier(decl.name) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(decl.parent.parent) ||
			decl.parent.parent.modifiers?.length ||
			unsafe.has(src) ||
			opaque.has(src) ||
			!consumed?.get(src)?.size
		)
			return;
		function binding(id: Identifier) {
			const p = id.parent;
			let sym = isShorthandPropertyAssignment(p)
				? checker.getShorthandAssignmentValueSymbol(p)
				: isExportSpecifier(p)
					? checker.getExportSpecifierLocalTargetSymbol(p)
					: checker.getSymbolAtLocation(id);
			if (sym && sym.flags & SymbolFlags.Alias)
				sym = checker.getAliasedSymbol(sym);
			const ds = sym?.declarations
				?.map(d => d.resolve())
				.filter(
					d =>
						d &&
						d.kind !== SyntaxKind.TypeAliasDeclaration &&
						d.kind !== SyntaxKind.InterfaceDeclaration
				);
			return ds?.length === 1 ? ds[0] : undefined;
		}
		function only(name: Identifier, test: (id: Identifier) => boolean) {
			const def = binding(name);
			if (!def) return false;
			for (const id of ids)
				if (
					id !== name &&
					id.text === name.text &&
					id.getSourceFile() === src &&
					binding(id) === def &&
					!test(id)
				)
					return false;
			return true;
		}
		const checking = new Set<Node>();
		function unused(n: Node): boolean {
			let owner = n;
			while (owner.parent && !isFunctionLikeDeclaration(owner))
				owner = owner.parent;
			const def = isArrowFunction(owner) ? owner.parent : owner;
			if (checking.has(def) || consumed?.selections.get(src)?.size)
				return false;
			if (
				isFunctionDeclaration(def) &&
				def.modifiers?.some(m => m.kind === SyntaxKind.DefaultKeyword)
			)
				return false;
			let name: Identifier;
			if (isFunctionDeclaration(def) && def.name && def.parent === src)
				name = def.name;
			else if (
				isVariableDeclaration(def) &&
				isIdentifier(def.name) &&
				def.initializer === owner &&
				def.parent.flags & NodeFlags.Const &&
				def.parent.parent.parent === src
			)
				name = def.name;
			else return false;
			if (
				consumed?.get(src)?.has(name.text) ||
				routeExport(name.text, checker, def)
			)
				return false;
			checking.add(def);
			const ok = only(
				name,
				ref =>
					isCallExpression(ref.parent) &&
					ref.parent.expression === ref &&
					unused(ref)
			);
			checking.delete(def);
			return ok;
		}
		const values: Node[] = [];
		if (
			!only(decl.name, id => {
				const use = id.parent;
				if (
					isCallExpression(use) &&
					hookCalls.get(use) === 'useContext' &&
					use.arguments[0] === id
				)
					return unused(use);
				if (
					!isPropertyAccessExpression(use) ||
					use.expression !== id ||
					use.name.text !== 'Provider'
				)
					return false;
				const tag = use.parent;
				if (isJsxClosingElement(tag)) return true;
				if (
					!(
						isJsxOpeningElement(tag) || isJsxSelfClosingElement(tag)
					) ||
					tag.tagName !== use ||
					tag.attributes.properties.length !== 1 ||
					!consumed?.returnedElement(
						isJsxOpeningElement(tag) ? tag.parent : tag
					)
				)
					return false;
				const attr = tag.attributes.properties[0]!;
				if (
					!isJsxAttribute(attr) ||
					!isIdentifier(attr.name) ||
					attr.name.text !== 'value' ||
					!attr.initializer ||
					!isJsxExpression(attr.initializer) ||
					!attr.initializer.expression
				)
					return false;
				// A direct component call can expose the React element and
				// therefore its props. Require a statically imported JSX tag.
				const ret = receiverOf(
					isJsxOpeningElement(tag) ? tag.parent : tag
				).parent;
				if (!isReturnStatement(ret) || !isBlock(ret.parent))
					return false;
				const owner = ret.parent.parent;
				if (
					!isFunctionDeclaration(owner) ||
					!owner.name ||
					owner.parent !== src ||
					!consumed?.get(src)?.has(owner.name.text) ||
					consumed.selections.get(src)?.size
				)
					return false;
				for (const ref of ids) {
					if (
						ref === owner.name ||
						ref.text !== owner.name.text ||
						binding(ref) !== owner
					)
						continue;
					const p = ref.parent;
					if (isImportSpecifier(p) && !p.propertyName) continue;
					if (
						!(
							(isJsxOpeningElement(p) ||
								isJsxClosingElement(p) ||
								isJsxSelfClosingElement(p)) &&
							p.tagName === ref
						)
					)
						return false;
				}
				values.push(attr.initializer.expression);
				return true;
			})
		)
			return;
		for (const source of values) {
			let root = source;
			if (isIdentifier(root)) {
				const d = binding(root);
				if (
					!d ||
					d.getSourceFile() !== src ||
					!isVariableDeclaration(d) ||
					!isIdentifier(d.name) ||
					!d.initializer ||
					!(d.parent.flags & NodeFlags.Const) ||
					!isVariableStatement(d.parent.parent) ||
					d.parent.parent.modifiers?.length ||
					!only(d.name, n => n === source)
				)
					continue;
				root = d.initializer;
			}
			// Evaluate only the flow through expression-bodied local wrappers.
			// An opaque function, property read, spread or recursion aborts
			// the proof. No user code is run. A closure captures its own
			// bindings, so a second application never inherits the first.
			type Closure = { fn: Node; env: Map<Node, Values> };
			type Values = (Closure | null)[];
			const rows = new Map<ObjectLiteralExpression, Node>();
			// Suspend each call on a heap stack. A repeated expression on
			// the active path means recursive control flow. Sibling uses
			// of the same wrapper are independent after the frame exits.
			type Frame = Generator<[Node, Frame], Values | undefined, Values>;
			function trace(n: Node) {
				const active = new Set<Node>([n]);
				const stack: [Node, Frame][] = [[n, evaluate(n, new Map())]];
				let result: Values = [];
				while (stack.length) {
					const [node, frame] = stack.at(-1)!;
					const step = frame.next(result);
					if (!step.done) {
						const [child] = step.value;
						if (active.has(child)) return false;
						active.add(child);
						stack.push(step.value);
						continue;
					}
					if (!step.value) return false;
					result = step.value;
					active.delete(node);
					stack.pop();
				}
				return true;
			}
			function* invoke(fn: Closure, args: Values[], site: Node): Frame {
				const f = fn.fn;
				if (
					!(isArrowFunction(f) || isFunctionDeclaration(f)) ||
					!f.body ||
					f.asteriskToken ||
					f.modifiers?.some(
						m => m.kind !== SyntaxKind.ExportKeyword
					) ||
					unsafe.has(f.getSourceFile())
				)
					return;
				const env = new Map(fn.env);
				for (const [i, param] of f.parameters.entries()) {
					if (
						!isIdentifier(param.name) ||
						param.initializer ||
						param.dotDotDotToken
					)
						return;
					env.set(param, args[i] ?? [null]);
				}
				if (!isBlock(f.body))
					return yield [f.body, evaluate(f.body, env)];
				const last = f.body.statements.at(-1);
				if (!last || !isReturnStatement(last) || !last.expression)
					return;
				const row = last.expression;
				if (
					isObjectLiteralExpression(row) &&
					isFunctionDeclaration(f) &&
					f.parent === src &&
					f.name &&
					f.getSourceFile() === src &&
					!f.modifiers?.length &&
					site.getSourceFile() === src &&
					site.getStart(src) >= root.getStart(src) &&
					site.end <= root.end &&
					only(
						f.name,
						id =>
							id.parent === site &&
							isCallExpression(site) &&
							site.expression === id
					) &&
					slots.has(row) &&
					row.properties.every(
						p =>
							(isMethodDeclaration(p) ||
								isGetAccessorDeclaration(p)) &&
							!inspectsReceiver(p)
					)
				) {
					rows.set(row, f);
					if (
						isArrowFunction(site.parent) &&
						site.parent.body === site
					)
						inactiveArrows.set(row, site.parent);
					return [null];
				}
				if (f.body.statements.length !== 1) return;
				return yield [row, evaluate(row, env)];
			}
			function* evaluate(n: Node, env: Map<Node, Values>): Frame {
				if (isArrowFunction(n)) return [{ fn: n, env }];
				if (
					n.kind === SyntaxKind.NullKeyword ||
					isStringLiteral(n) ||
					isNumericLiteral(n)
				)
					return [null];
				if (isIdentifier(n)) {
					const d = binding(n);
					// Globals may have merged declarations. Retain them as opaque
					// inputs. Invoking an opaque value always aborts the proof.
					if (!d || d.getSourceFile().isDeclarationFile)
						return [null];
					if (env.has(d)) return env.get(d);
					if (isFunctionDeclaration(d))
						return [{ fn: d, env: new Map() }];
					if (
						isVariableDeclaration(d) &&
						d.initializer &&
						d.parent.flags & NodeFlags.Const &&
						d.parent.parent.parent === d.getSourceFile()
					)
						return yield [
							d.initializer,
							evaluate(d.initializer, new Map()),
						];
					if (
						d.getSourceFile() !== src ||
						!isBindingElement(d) ||
						!isArrayBindingPattern(d.parent) ||
						d.parent.elements[0] !== d ||
						d.initializer ||
						d.dotDotDotToken
					)
						return;
					const state = d.parent.parent,
						set = d.parent.elements[1];
					if (
						!isVariableDeclaration(state) ||
						!(state.parent.flags & NodeFlags.Const) ||
						!state.initializer ||
						!isCallExpression(state.initializer) ||
						hookCalls.get(state.initializer) !== 'useState' ||
						!set ||
						!isBindingElement(set) ||
						!set.name ||
						!isIdentifier(set.name) ||
						set.initializer ||
						set.dotDotDotToken
					)
						return;
					const pending = [state.initializer];
					if (
						!only(set.name, id => {
							if (
								!isCallExpression(id.parent) ||
								id.parent.expression !== id
							)
								return false;
							pending.push(id.parent);
							return true;
						})
					)
						return;
					const out: Values = [];
					for (const call of pending) {
						const cb = call.arguments[0];
						if (
							!cb ||
							call.arguments.length !== 1 ||
							!isArrowFunction(cb) ||
							cb.parameters.length
						)
							return;
						const vals = yield* invoke(
							{ fn: cb, env: new Map() },
							[],
							call
						);
						if (!vals) return;
						for (const value of vals) out.push(value);
					}
					return out;
				}
				if (!isCallExpression(n) || !isIdentifier(n.expression)) return;
				const fns = yield [n.expression, evaluate(n.expression, env)];
				const args: Values[] = [];
				for (const arg of n.arguments) {
					const input = yield [arg, evaluate(arg, env)];
					args.push(input);
				}
				const out: Values = [];
				for (const fn of fns) {
					if (!fn) return;
					const vals = yield* invoke(fn, args, n);
					if (!vals) return;
					for (const value of vals) out.push(value);
				}
				return out;
			}
			if (trace(root))
				for (const [row, fn] of rows) inactiveRows.set(row, fn);
		}
	}
	if (remix)
		for (const [call, hook] of hookCalls)
			if (hook === 'createContext') inactiveProvider(call);
	const unreadRows = new Map<ObjectLiteralExpression, Set<string>>();
	// React Hook Form retains default/reset values verbatim, but
	// standardSchemaResolver returns the parsed data. Zod object schemas
	// strip unknown keys. Only specialize fresh records when no raw-value
	// observer, dynamic registration, custom validator or other use exists.
	const formResults = new Map<ObjectLiteralExpression, Group>();
	function formDefaults(call: CallExpression) {
		if (
			!remix ||
			!isIdentifier(call.expression) ||
			call.arguments.length !== 1 ||
			unsafe.has(call.getSourceFile())
		)
			return;
		function binding(id: Identifier) {
			const parent = id.parent;
			const symbol = isShorthandPropertyAssignment(parent)
				? checker.getShorthandAssignmentValueSymbol(parent)
				: isExportSpecifier(parent)
					? checker.getExportSpecifierLocalTargetSymbol(parent)
					: checker.getSymbolAtLocation(id);
			const defs = symbol?.declarations;
			return defs?.length === 1 ? defs[0]?.resolve() : undefined;
		}
		function imported(n: Node, mod: string, name: string) {
			if (!isIdentifier(n)) return false;
			const spec = binding(n);
			if (
				!spec ||
				!isImportSpecifier(spec) ||
				(spec.propertyName ?? spec.name).text !== name
			)
				return false;
			const source = spec.parent.parent.parent;
			return (
				isImportDeclaration(source) &&
				isStringLiteral(source.moduleSpecifier) &&
				source.moduleSpecifier.text === mod
			);
		}
		if (!imported(call.expression, 'react-hook-form', 'useForm')) return;
		function only(name: Identifier, test: (ref: Identifier) => boolean) {
			function scan(n: Node): boolean {
				if (
					n !== name &&
					isIdentifier(n) &&
					n.text === name.text &&
					binding(n) === name.parent &&
					!test(n)
				)
					return true;
				return !!n.forEachChild(child => scan(child) || undefined);
			}
			return !scan(name.getSourceFile());
		}
		const holder = call.parent,
			options = call.arguments[0]!;
		if (
			!isVariableDeclaration(holder) ||
			!isObjectBindingPattern(holder.name) ||
			!(holder.parent.flags & NodeFlags.Const) ||
			!isVariableStatement(holder.parent.parent) ||
			holder.parent.parent.modifiers?.length ||
			!isObjectLiteralExpression(options) ||
			options.properties.length !== 2
		)
			return;
		let defaults: Node | undefined, resolver: Node | undefined;
		for (const p of options.properties) {
			if (!isPropertyAssignment(p) || !isIdentifier(p.name)) return;
			if (p.name.text === 'defaultValues') defaults = p.initializer;
			if (p.name.text === 'resolver') resolver = p.initializer;
		}
		if (
			!defaults ||
			!resolver ||
			!isCallExpression(resolver) ||
			resolver.arguments.length !== 1 ||
			!imported(
				resolver.expression,
				'@hookform/resolvers/standard-schema',
				'standardSchemaResolver'
			)
		)
			return;
		const input = resolver.arguments[0]!;
		let schema: Node = input;
		if (isIdentifier(input)) {
			const d = binding(input);
			if (
				!d ||
				!isVariableDeclaration(d) ||
				!d.initializer ||
				!isIdentifier(d.name) ||
				!(d.parent.flags & NodeFlags.Const) ||
				!isVariableStatement(d.parent.parent) ||
				d.parent.parent.modifiers?.length ||
				!only(d.name, id => id === input)
			)
				return;
			schema = d.initializer;
		}
		if (
			!isCallExpression(schema) ||
			!isPropertyAccessExpression(schema.expression) ||
			schema.expression.name.text !== 'object' ||
			!imported(schema.expression.expression, 'zod', 'z') ||
			schema.arguments.length !== 1
		)
			return;
		const fields = schema.arguments[0]!,
			used = new Set<string>();
		if (!isObjectLiteralExpression(fields)) return;
		for (const p of fields.properties) {
			if (
				!isPropertyAssignment(p) ||
				!isIdentifier(p.name) ||
				p.name.text === '__proto__'
			)
				return;
			used.add(p.name.text);
		}
		const seeds = new Set<Node>([defaults]);
		for (const el of holder.name.elements) {
			if (
				!isBindingElement(el) ||
				!el.name ||
				!isIdentifier(el.name) ||
				el.dotDotDotToken ||
				el.initializer
			)
				return;
			const key = el.propertyName ?? el.name;
			if (
				!isIdentifier(key) ||
				!/^(register|reset|handleSubmit)$/.test(key.text) ||
				!only(el.name, id => {
					const invoke = id.parent;
					if (
						!isCallExpression(invoke) ||
						invoke.expression !== id ||
						invoke.arguments.some(isSpreadElement)
					)
						return false;
					const [arg, opts] = invoke.arguments;
					if (key.text === 'handleSubmit') return true;
					if (key.text === 'reset') {
						if (invoke.arguments.length > 1) return false;
						if (arg) seeds.add(arg);
						return true;
					}
					if (
						key.text !== 'register' ||
						!arg ||
						!isStringLiteral(arg) ||
						!/^[a-zA-Z_$][\w$]*$/.test(arg.text) ||
						invoke.arguments.length > 2
					)
						return false;
					if (
						opts &&
						(!isObjectLiteralExpression(opts) ||
							!opts.properties.every(
								p =>
									isPropertyAssignment(p) &&
									isIdentifier(p.name) &&
									/^(valueAsNumber|valueAsDate|required)$/.test(
										p.name.text
									)
							))
					)
						return false;
					used.add(arg.text);
					return true;
				})
			)
				return;
		}
		for (const seed of seeds) {
			let row: Node | undefined = seed;
			if (isCallExpression(seed) && isIdentifier(seed.expression)) {
				const fn = binding(seed.expression);
				if (
					!fn ||
					!isFunctionDeclaration(fn) ||
					!fn.name ||
					fn.modifiers?.length ||
					fn.parameters.length ||
					fn.asteriskToken ||
					fn.body?.statements.length !== 1 ||
					fn.getSourceFile() !== call.getSourceFile() ||
					!only(
						fn.name,
						id =>
							isCallExpression(id.parent) &&
							id.parent.expression === id &&
							seeds.has(id.parent)
					)
				)
					continue;
				const stmt = fn.body.statements[0]!;
				if (!isReturnStatement(stmt)) continue;
				row = stmt.expression;
				const output = functions.get(fn)?.result;
				if (!output || !row || !isObjectLiteralExpression(row))
					continue;
				formResults.set(row, output);
			}
			if (!row || !isObjectLiteralExpression(row) || !slots.has(row))
				continue;
			// Zod ignores additional input keys but defaults can still
			// retain references. Restrict edits to primitive defaults.
			const keep = new Set(used);
			for (const p of row.properties)
				if (
					isPropertyAssignment(p) &&
					isIdentifier(p.name) &&
					!(
						checker.getTypeAtLocation(p.initializer).flags &
						(TypeFlags.StringLike |
							TypeFlags.NumberLike |
							TypeFlags.BooleanLike)
					)
				)
					keep.add(p.name.text);
			unreadRows.set(row, keep);
		}
	}
	if (remix)
		for (const c of calls)
			if (
				isVariableDeclaration(c.parent) &&
				isObjectBindingPattern(c.parent.name)
			)
				formDefaults(c);
	function privateRow(id: Identifier, view: Node, compare: Node | undefined) {
		const tag = id.parent;
		if (
			!isJsxSelfClosingElement(tag) ||
			!consumed?.returnedElement(tag) ||
			unsafe.has(id.getSourceFile()) ||
			!isFunctionDeclaration(view) ||
			!view.body ||
			exposed.has(view) ||
			unsafe.has(view.getSourceFile()) ||
			view.parameters.length !== 1
		)
			return;
		const param = view.parameters[0]!;
		if (
			!isObjectBindingPattern(param.name) ||
			param.initializer ||
			param.name.elements.some(
				e =>
					e.dotDotDotToken ||
					e.propertyName ||
					!e.name ||
					!isIdentifier(e.name) ||
					!slots.has(e)
			)
		)
			return;
		const props = new Map<string, Node>();
		for (const attr of tag.attributes.properties) {
			if (
				!isJsxAttribute(attr) ||
				!isIdentifier(attr.name) ||
				props.has(attr.name.text)
			)
				return;
			props.set(
				attr.name.text,
				(attr.initializer &&
					isJsxExpression(attr.initializer) &&
					attr.initializer.expression) ||
					attr
			);
		}
		const refs = new Map<Identifier, Node>();
		function gather(n: Node) {
			if (isIdentifier(n)) {
				const d = targets.get(n);
				if (d) refs.set(n, d);
			}
			n.forEachChild(gather);
		}
		gather(view);
		if (compare) gather(compare);
		const flags = new Set<Node>();
		for (const e of param.name.elements) {
			if (!e.name || !isIdentifier(e.name) || exposed.has(e)) return;
			if (props.get(e.name.text)?.kind === SyntaxKind.FalseKeyword)
				flags.add(e);
		}
		for (const [ref, d] of refs)
			if (
				flags.has(d) &&
				!observesIdentity(ref) &&
				!(
					isBinaryExpression(ref.parent) &&
					ref.parent.left === ref &&
					ref.parent.operatorToken.kind === SyntaxKind.BarBarToken
				)
			)
				flags.delete(d);
		function skipped(n: Node) {
			for (let x = n; x !== view && x.parent; x = x.parent) {
				const p = x.parent;
				if (
					isBinaryExpression(p) &&
					p.right === x &&
					p.operatorToken.kind ===
						SyntaxKind.AmpersandAmpersandToken &&
					isIdentifier(p.left) &&
					flags.has(targets.get(p.left)!)
				)
					return true;
			}
			return false;
		}
		const comparands = new Set<Node>();
		if (compare) {
			if (
				!isArrowFunction(compare) ||
				compare.parameters.some(
					p =>
						!isIdentifier(p.name) ||
						p.dotDotDotToken ||
						p.initializer ||
						!slots.has(p) ||
						exposed.has(p)
				)
			)
				return;
			for (const p of compare.parameters) comparands.add(p);
		}
		for (const e of param.name.elements) {
			if (!e.name || !isIdentifier(e.name)) continue;
			const key = e.name.text,
				value = props.get(key);
			if (
				!value ||
				!isObjectLiteralExpression(value) ||
				['key', 'ref', '__proto__', '__self', '__source'].includes(key)
			)
				continue;
			const used = new Set<string>();
			let safe = true;
			for (const [ref, d] of refs) {
				let row: Node = ref;
				if (comparands.has(d)) {
					const access = ref.parent;
					if (
						!isPropertyAccessExpression(access) ||
						access.expression !== ref ||
						!fieldReadPosition(access)
					) {
						safe = false;
						break;
					}
					if (access.name.text !== key) continue;
					row = access;
				} else if (d !== e || skipped(ref)) continue;
				if (observesIdentity(row)) continue;
				const read = fieldRead(row, true);
				if (!read) {
					safe = false;
					break;
				}
				used.add(read.text);
			}
			if (safe) unreadRows.set(value, used);
		}
	}

	// A private JSON round trip may end in a projection. Immutable.Record
	// retains only keys present in its defaults. A property of the input
	// type is not sufficient evidence that the constructor copies it.
	function parsedProjection(call: CallExpression) {
		const input = call.arguments[0];
		if (
			!input ||
			!isIdentifier(input) ||
			call.arguments.length !== 1 ||
			!intrinsic(call, /^JSON$/) ||
			!isCallExpression(call.parent) ||
			call.parent.arguments.length !== 1
		)
			return;
		const parse = call.parent;
		const consumer = parse.parent;
		if (
			!isCallExpression(consumer) ||
			consumer.arguments.length !== 1 ||
			consumer.arguments[0] !== parse
		)
			return;
		function declaration(n: Node) {
			let s = checker.getSymbolAtLocation(n);
			if (s && s.flags & SymbolFlags.Alias)
				s = checker.getAliasedSymbol(s);
			const ds = s?.declarations;
			return ds?.length === 1 ? ds[0]?.resolve() : undefined;
		}
		function namespace(n: Node): boolean {
			if (isIdentifier(n)) return !!declarationOfNamespace(n);
			if (!isPropertyAccessExpression(n) || !namespace(n.expression))
				return false;
			const ds = checker.getSymbolAtLocation(n)?.declarations;
			return (
				ds?.length === 1 &&
				ds[0]?.resolve()?.kind === SyntaxKind.NamespaceExport
			);
		}
		function local(n: Node) {
			if (
				!isIdentifier(n) &&
				!(isPropertyAccessExpression(n) && namespace(n.expression))
			)
				return;
			const d = declaration(n);
			if (
				!d ||
				!sources.includes(d.getSourceFile()) ||
				unsafe.has(d.getSourceFile())
			)
				return;
			if (
				isFunctionDeclaration(d) &&
				d.body &&
				!d.asteriskToken &&
				!asynchronous.has(d)
			)
				return d;
			if (
				isVariableDeclaration(d) &&
				d.parent.flags & NodeFlags.Const &&
				d.initializer &&
				isArrowFunction(d.initializer) &&
				!d.initializer.modifiers?.length
			)
				return d.initializer;
		}
		function declarationOfNamespace(n: Identifier) {
			const ds = checker.getSymbolAtLocation(n)?.declarations;
			const d = ds?.length === 1 && ds[0]?.resolve();
			return d &&
				d.kind === SyntaxKind.NamespaceImport &&
				isImportDeclaration(d.parent.parent)
				? d.parent.parent
				: undefined;
		}
		function body(n: Node) {
			const fn = local(n);
			if (
				!fn ||
				!fn.body ||
				fn.parameters.some(
					p =>
						p.initializer ||
						p.dotDotDotToken ||
						!isIdentifier(p.name)
				)
			)
				return;
			if (!isBlock(fn.body)) return fn.body;
			const [stmt] = fn.body.statements;
			return fn.body.statements.length === 1 &&
				stmt &&
				isReturnStatement(stmt)
				? stmt.expression
				: undefined;
		}
		function matches(n: Node | undefined, param: Node | undefined) {
			return (
				!!n && !!param && isIdentifier(n) && declaration(n) === param
			);
		}
		function native(c: Node, owner: RegExp, key: string) {
			return (
				isCallExpression(c) &&
				isPropertyAccessExpression(c.expression) &&
				c.expression.name.text === key &&
				ambient(c.expression.expression) &&
				c.arguments.length === 1 &&
				intrinsic(c, owner)
			);
		}
		const reserved = new Set<string>();
		if (
			!isPropertyAccessExpression(call.expression) ||
			!ambient(call.expression.expression)
		)
			return;
		function ambient(n: Node) {
			if (!isIdentifier(n)) return false;
			const ds = checker.getSymbolAtLocation(n)?.declarations;
			return (
				!!ds?.length &&
				ds.every(d => d.resolve()?.getSourceFile().isDeclarationFile)
			);
		}
		if (!native(parse, /^JSON$/, 'parse')) {
			const fn = local(parse.expression);
			if (
				!fn ||
				fn.parameters.length !== 1 ||
				fn.parameters[0]?.initializer ||
				!fn.body ||
				!isBlock(fn.body)
			)
				return;
			const stmts = fn.body.statements;
			const end = stmts.at(-1);
			if (
				!end ||
				!isReturnStatement(end) ||
				!end.expression ||
				!isCallExpression(end.expression) ||
				!native(end.expression, /^JSON$/, 'parse') ||
				!matches(end.expression.arguments[0], fn.parameters[0])
			)
				return;
			// Word-to-word normalization cannot change JSON syntax. Reserve
			// both tokens so an edit never creates or removes a match.
			for (const stmt of stmts.slice(0, -1)) {
				if (
					!isExpressionStatement(stmt) ||
					!isBinaryExpression(stmt.expression) ||
					stmt.expression.operatorToken.kind !==
						SyntaxKind.EqualsToken ||
					!matches(stmt.expression.left, fn.parameters[0])
				)
					return;
				const c = stmt.expression.right;
				if (
					!isCallExpression(c) ||
					!isPropertyAccessExpression(c.expression) ||
					!matches(c.expression.expression, fn.parameters[0]) ||
					c.expression.name.text !== 'replace' ||
					!intrinsic(c, /^String$/) ||
					c.arguments.length !== 2
				)
					return;
				const [pattern, next] = c.arguments;
				if (
					!pattern ||
					pattern.kind !== SyntaxKind.RegularExpressionLiteral ||
					!next ||
					!isStringLiteral(next) ||
					!/^\w+$/.test(next.text)
				)
					return;
				const token = /^\/\\b(\w+)\\b\/g$/.exec(
					pattern.getText(pattern.getSourceFile())
				)?.[1];
				if (!token) return;
				reserved.add(token);
				reserved.add(next.text);
			}
		}
		const data = declaration(input);
		if (
			!data ||
			!isVariableDeclaration(data) ||
			!(data.parent.flags & NodeFlags.Const) ||
			!data.initializer ||
			!isObjectLiteralExpression(data.initializer) ||
			!isIdentifier(data.name) ||
			!sources.includes(data.getSourceFile()) ||
			opaque.has(data.getSourceFile()) ||
			unsafe.has(data.getSourceFile())
		)
			return;
		// Only the selected import may consume this literal. Namespace access,
		// re-exports, mutations and a second stringify all invalidate the proof.
		if (
			unsafe.has(input.getSourceFile()) ||
			consumed?.selections.has(data.getSourceFile())
		)
			return;
		for (const [id, d] of targets)
			if (
				d === data &&
				id !== input &&
				!(
					id.parent.kind === SyntaxKind.ExportAssignment &&
					id.getSourceFile() === data.getSourceFile()
				)
			)
				return;
		if (
			data.getSourceFile() === input.getSourceFile() &&
			(exposed.has(data) ||
				!isVariableStatement(data.parent.parent) ||
				data.parent.parent.modifiers?.length)
		)
			return;
		if (targets.get(input) !== data) return;
		// A namespace or a second barrel export can observe the original
		// object even if it never mentions the local identifier.
		for (const src of sources)
			for (const stmt of src.statements) {
				if (!isExportDeclaration(stmt) && !isImportDeclaration(stmt))
					continue;
				if (
					!stmt.moduleSpecifier ||
					declaration(stmt.moduleSpecifier)?.getSourceFile() !==
						data.getSourceFile()
				)
					continue;
				if (
					isExportDeclaration(stmt) ||
					stmt.importClause?.namedBindings?.kind ===
						SyntaxKind.NamespaceImport
				)
					return;
			}
		if (
			data.getSourceFile() !== input.getSourceFile() &&
			!imported.has(data)
		)
			return;
		function plain(v: Node): boolean {
			const n = unwrap(v);
			if (isObjectLiteralExpression(n)) {
				const keys = new Set<string>();
				for (const p of n.properties) {
					if (
						!isPropertyAssignment(p) ||
						!(
							isIdentifier(p.name) ||
							isStringLiteral(p.name) ||
							isNumericLiteral(p.name)
						) ||
						p.name.text === '__proto__' ||
						p.name.text
							.split(/\W+/)
							.some(part => reserved.has(part)) ||
						keys.has(p.name.text) ||
						!plain(p.initializer)
					)
						return false;
					keys.add(p.name.text);
				}
				return true;
			}
			if (isArrayLiteralExpression(n)) return n.elements.every(plain);
			return (
				isStringLiteral(n) ||
				isNumericLiteral(n) ||
				n.kind === SyntaxKind.TrueKeyword ||
				n.kind === SyntaxKind.FalseKeyword ||
				n.kind === SyntaxKind.NullKeyword
			);
		}
		if (!plain(data.initializer)) return;
		function record(n: Node) {
			if (
				!isIdentifier(n) &&
				!(isPropertyAccessExpression(n) && namespace(n.expression))
			)
				return;
			const d = declaration(n);
			if (
				!d ||
				!sources.includes(d.getSourceFile()) ||
				!isVariableDeclaration(d) ||
				!(d.parent.flags & NodeFlags.Const) ||
				!d.initializer ||
				!isCallExpression(d.initializer)
			)
				return;
			const init = d.initializer;
			if (
				!isPropertyAccessExpression(init.expression) ||
				init.expression.name.text !== 'Record' ||
				!isIdentifier(init.expression.expression)
			)
				return;
			const spec = declarationOfNamespace(
				init.expression.expression
			)?.moduleSpecifier;
			const defaults = init.arguments[0];
			if (
				!spec ||
				!isStringLiteral(spec) ||
				spec.text !== 'immutable' ||
				!defaults ||
				!isObjectLiteralExpression(defaults)
			)
				return;
			const used = new Set(reserved);
			for (const p of defaults.properties) {
				if (
					!isPropertyAssignment(p) ||
					!(isStringLiteral(p.name) || isIdentifier(p.name)) ||
					p.name.text === '__proto__'
				)
					return;
				used.add(p.name.text);
			}
			return used;
		}
		function usesArguments(n: Node): boolean {
			return (
				(isIdentifier(n) && n.text === 'arguments') ||
				!!n.forEachChild(child => usesArguments(child) || undefined)
			);
		}
		function project(obj: ObjectLiteralExpression, callee: Node) {
			const fn = local(callee),
				ret = body(callee);
			if (fn && usesArguments(fn)) return;
			if (
				!fn ||
				fn.parameters.length !== 1 ||
				!ret ||
				!isCallExpression(ret) ||
				ret.arguments.length !== 1
			)
				return;
			const used = record(ret.expression);
			const arg = ret.arguments[0];
			if (!used || !arg || !isObjectLiteralExpression(arg)) return;
			const [spread, ...fields] = arg.properties;
			const param = fn.parameters[0];
			if (
				!spread ||
				!isSpreadAssignment(spread) ||
				!matches(spread.expression, param)
			)
				return;
			const nested = new Map<string, CallExpression>();
			const seen = new Set<string>();
			for (const p of fields) {
				if (
					!isPropertyAssignment(p) ||
					!isIdentifier(p.name) ||
					!isCallExpression(p.initializer)
				)
					return;
				const c = p.initializer;
				for (const a of c.arguments) {
					if (
						isPropertyAccessExpression(a) &&
						matches(a.expression, param)
					) {
						const key = a.name.text;
						used.add(key);
						if (
							key === p.name.text &&
							!seen.has(key) &&
							c.arguments[0] === a
						)
							nested.set(key, c);
						else nested.delete(key);
						seen.add(key);
					} else if (!isIdentifier(a) || matches(a, param)) return;
				}
				if (
					!(
						isIdentifier(c.expression) &&
						!matches(c.expression, param)
					) &&
					!(
						isPropertyAccessExpression(c.expression) &&
						namespace(c.expression.expression)
					) &&
					!(
						isCallExpression(c.expression) &&
						local(c.expression.expression) &&
						c.expression.arguments.every(
							a => isIdentifier(a) && !matches(a, param)
						)
					)
				)
					return;
			}
			unreadRows.set(obj, used);
			for (const p of obj.properties) {
				if (
					!isPropertyAssignment(p) ||
					!isIdentifier(p.name) ||
					!isObjectLiteralExpression(p.initializer)
				)
					continue;
				const next = nested.get(p.name.text);
				if (!next) continue;
				if (next.arguments.length === 1)
					project(p.initializer, next.expression);
				else projectEntries(p.initializer, next);
			}
		}
		// Unwrap a local optional adapter only when it forwards the argument
		// and rest tuple unchanged. A second statement that logs even part of
		// the payload invalidates this edge.
		function adapter(c: CallExpression) {
			if (!isCallExpression(c.expression)) return c.expression;
			const outer = c.expression,
				wrapper = local(outer.expression),
				arrow = body(outer.expression);
			if (
				!wrapper ||
				wrapper.parameters.length !== 1 ||
				outer.arguments.length !== 1 ||
				!arrow ||
				!isArrowFunction(arrow) ||
				!isBlock(arrow.body) ||
				arrow.body.statements.length !== 2 ||
				arrow.parameters.length !== 2
			)
				return;
			const [arg, rest] = arrow.parameters;
			const [guard, ret] = arrow.body.statements;
			if (
				!arg ||
				arg.initializer ||
				!rest?.dotDotDotToken ||
				!guard ||
				!isIfStatement(guard) ||
				guard.elseStatement ||
				!isReturnStatement(guard.thenStatement) ||
				!isBinaryExpression(guard.expression) ||
				guard.expression.operatorToken.kind !==
					SyntaxKind.EqualsEqualsEqualsToken ||
				!matches(guard.expression.left, arg)
			)
				return;
			const missing = guard.expression.right;
			if (
				!isIdentifier(missing) ||
				missing.text !== 'undefined' ||
				(guard.thenStatement.expression &&
					(!isIdentifier(guard.thenStatement.expression) ||
						guard.thenStatement.expression.text !== 'undefined'))
			)
				return;
			if (
				!ret ||
				!isReturnStatement(ret) ||
				!ret.expression ||
				!isCallExpression(ret.expression) ||
				!matches(ret.expression.expression, wrapper.parameters[0])
			)
				return;
			const a = ret.expression.arguments;
			if (
				a.length === 2 &&
				matches(a[0], arg) &&
				a[1] &&
				isSpreadElement(a[1]) &&
				matches(a[1].expression, rest)
			)
				return outer.arguments[0];
		}
		function projectEntries(
			obj: ObjectLiteralExpression,
			next: CallExpression
		) {
			const callee = adapter(next);
			if (!callee || next.arguments.length !== 2 || !next.arguments[1])
				return;
			const fn = local(callee),
				ret = body(callee);
			if (fn && usesArguments(fn)) return;
			if (
				!fn ||
				fn.parameters.length !== 2 ||
				!ret ||
				!(isCallExpression(ret) || isNewExpression(ret)) ||
				ret.arguments?.length !== 1
			)
				return;
			const map = ret.arguments[0];
			if (
				matches(ret.expression, fn.parameters[0]) ||
				matches(ret.expression, fn.parameters[1])
			)
				return;
			if (
				!isIdentifier(ret.expression) &&
				!(
					isPropertyAccessExpression(ret.expression) &&
					namespace(ret.expression.expression)
				)
			)
				return;
			if (
				!map ||
				!isCallExpression(map) ||
				map.arguments.length !== 1 ||
				!isPropertyAccessExpression(map.expression) ||
				map.expression.name.text !== 'map' ||
				!intrinsic(map, /^Array$/)
			)
				return;
			const entries = map.expression.expression;
			if (
				!isCallExpression(entries) ||
				entries.arguments.length !== 1 ||
				!matches(entries.arguments[0], fn.parameters[0])
			)
				return;
			if (!native(entries, /^ObjectConstructor$/, 'entries')) {
				const getter = local(entries.expression),
					out = body(entries.expression);
				if (
					!getter ||
					getter.parameters.length !== 1 ||
					!out ||
					!isCallExpression(out) ||
					!native(out, /^ObjectConstructor$/, 'entries') ||
					!matches(out.arguments[0], getter.parameters[0])
				)
					return;
			}
			const cb = map.arguments[0];
			if (!cb || !isArrowFunction(cb) || cb.parameters.length !== 1)
				return;
			const pair = cb.parameters[0]!;
			if (
				pair.initializer ||
				!isArrayBindingPattern(pair.name) ||
				pair.name.elements.length !== 2
			)
				return;
			const [key, value] = pair.name.elements;
			if (
				!key ||
				!value ||
				!isBindingElement(key) ||
				!isBindingElement(value) ||
				key.initializer ||
				value.initializer ||
				value.dotDotDotToken ||
				!key.name ||
				!value.name ||
				!isIdentifier(key.name) ||
				!isIdentifier(value.name)
			)
				return;
			const row = unwrap(cb.body);
			if (
				!isArrayLiteralExpression(row) ||
				row.elements.length !== 2 ||
				!matches(row.elements[0], key)
			)
				return;
			const result = row.elements[1];
			if (
				!result ||
				!isCallExpression(result) ||
				!matches(result.expression, fn.parameters[1]) ||
				result.arguments.length !== 1 ||
				!matches(result.arguments[0], value)
			)
				return;
			for (const p of obj.properties)
				if (
					isPropertyAssignment(p) &&
					isObjectLiteralExpression(p.initializer)
				)
					project(p.initializer, next.arguments[1]);
		}
		project(data.initializer, consumer.expression);
	}
	if (remix)
		for (const id of ids)
			if (
				id.text === 'stringify' &&
				isPropertyAccessExpression(id.parent) &&
				id.parent.name === id &&
				isCallExpression(id.parent.parent)
			)
				parsedProjection(id.parent.parent);
	// React.memo forwards props to the component and both inputs of
	// its comparator. An escaped wrapper exposes both callbacks, so
	// require every reference to supply an understood JSX invocation.
	if (memoized.size) {
		const tags = new Map<Node, Identifier[]>();
		for (const [id, decl] of targets)
			if (memoized.has(decl)) {
				const refs = tags.get(decl) ?? [];
				refs.push(id);
				tags.set(decl, refs);
			}
		for (const [binding, refs] of tags) {
			if (exposed.has(binding)) continue;
			const call = memoized.get(binding)!;
			const [render, compare] = call.arguments;
			if (!render) continue;
			const component = pendingCallbacks.get(render) ?? render;
			const fn = functions.get(component);
			const comparator =
				compare &&
				functions.get(pendingCallbacks.get(compare) ?? compare);
			if (
				!fn ||
				fn.params.length !== 1 ||
				(compare && (!comparator || comparator.params.length > 2)) ||
				!refs.every(id =>
					componentCall(
						id,
						component,
						isVariableDeclaration(binding) &&
							isVariableStatement(binding.parent.parent) &&
							!binding.parent.parent.modifiers?.length &&
							!compare &&
							(isArrowFunction(render) ||
								isFunctionExpression(render))
					)
				)
			)
				continue;
			if (remix)
				for (const id of refs) privateRow(id, component, compare);
			if (comparator) {
				for (const param of comparator.params)
					param.join(fn.params[0]!);
			}
			for (const arg of call.arguments) {
				pendingCallbacks.delete(arg);
				callbacks.add(arg);
			}
		}
	}
	// A generic wrapper can return the result of an inline producer
	// verbatim, even across try/finally. Keep each instantiation separate.
	// Do not assume that a generic signature alone promises this behavior.
	const forwarded = new Map<CallExpression, Group>();
	// Keep producer results separate until receiver unification can
	// confirm the method dispatched at every call site.
	const pendingProducers = new Map<Node, Map<Key, Group>>();
	if (remix) {
		const wrappers = new Map<Node, number>();
		function producerIndex(fn: Node) {
			if (
				!isFunctionDeclaration(fn) ||
				!fn.body ||
				!fn.typeParameters?.length ||
				!functions.has(fn) ||
				asynchronous.has(fn) ||
				unsafe.has(fn.getSourceFile())
			)
				return -1;
			const params = fn.parameters;
			let index = -1;
			let valid = true;
			const returned = new Set<Identifier>();
			const references = new Set<Identifier>();
			function check(n: Node, nested = false) {
				if (isIdentifier(n)) {
					if (n.text === 'arguments') valid = false;
					if (targets.has(n)) references.add(n);
				}
				if (!nested && isReturnStatement(n)) {
					const call = n.expression;
					if (
						!call ||
						!isCallExpression(call) ||
						call.arguments.length ||
						!isIdentifier(call.expression)
					) {
						valid = false;
						return;
					}
					const decl = targets.get(call.expression as Identifier);
					const i = params.findIndex(p => p === decl);
					if (i < 0 || (index >= 0 && i !== index)) valid = false;
					index = i;
					returned.add(call.expression);
				}
				n.forEachChild(child =>
					check(child, nested || isFunctionLikeDeclaration(n))
				);
			}
			// Defaults and nested closures may also capture the producer.
			for (const p of params) check(p);
			check(fn.body);
			const param = params[index];
			if (
				!valid ||
				!param ||
				param.initializer ||
				!isIdentifier(param.name)
			)
				return -1;
			for (const id of references) {
				if (targets.get(id) === param && !returned.has(id)) return -1;
			}
			return index;
		}
		for (const arg of inline) {
			const call = arg.parent;
			if (
				!isCallExpression(call) ||
				!isPropertyAccessExpression(call.expression) ||
				!isIdentifier(call.expression.name) ||
				call.arguments.some(isSpreadElement) ||
				asynchronous.has(arg)
			)
				continue;
			const fn = checker
				.getResolvedSignature(call)
				.declaration?.resolve();
			if (
				!fn ||
				!stored.has(fn) ||
				exposed.has(fn) ||
				inspectsReceiver(fn) ||
				unsafe.has(call.getSourceFile())
			)
				continue;
			const index = producerIndex(fn);
			const handler = functions.get(arg);
			if (
				index < 0 ||
				call.arguments[index] !== arg ||
				!handler ||
				handler.params.length
			)
				continue;
			const sites = pendingProducers.get(fn) ?? new Map<Key, Group>();
			sites.set(call.expression.name, handler.result);
			pendingProducers.set(fn, sites);
			callbacks.add(arg);
		}
		for (const call of calls) {
			if (
				!call.arguments.some(a => inline.has(a)) ||
				call.arguments.some(isSpreadElement)
			)
				continue;
			const target = targets.get(call.expression as Identifier);
			if (!target) continue;
			let fn = target;
			if (isBindingElement(target)) {
				// Require an inferred shorthand referring to the implementation.
				// A parameter typed as typeof record can hold a different function.
				const binding = target.parent.parent;
				const key = target.propertyName ?? target.name;
				if (
					!isVariableDeclaration(binding) ||
					!binding.initializer ||
					!(binding.parent.flags & NodeFlags.Const) ||
					target.initializer ||
					!key ||
					!isIdentifier(key)
				)
					continue;
				const ds = checker.getPropertyOfType(
					checker.getTypeAtLocation(binding.initializer),
					key.text
				)?.declarations;
				const alias = ds?.length === 1 && ds[0]?.resolve();
				if (
					!alias ||
					!isShorthandPropertyAssignment(alias) ||
					!isIdentifier(alias.name)
				)
					continue;
				const impl = targets.get(alias.name);
				if (
					!impl ||
					checker
						.getResolvedSignature(call)
						.declaration?.resolve() !== impl
				)
					continue;
				fn = impl;
			}
			let i = wrappers.get(fn);
			if (i === undefined) {
				i = producerIndex(fn);
				wrappers.set(fn, i);
			}
			const arg = call.arguments[i];
			if (!arg || !inline.has(arg) || asynchronous.has(arg)) continue;
			const handler = functions.get(arg);
			if (!handler || handler.params.length) continue;
			callbacks.add(arg);
			forwarded.set(call, handler.result);
			// A destructured shorthand must resolve to the same stored
			// function as direct calls. Keep the result provisional until
			// dispatch has ruled out replacements and alternative receivers.
			if (
				isBindingElement(target) &&
				isIdentifier(call.expression) &&
				stored.has(fn)
			) {
				const sites = pendingProducers.get(fn) ?? new Map<Key, Group>();
				sites.set(call.expression, handler.result);
				pendingProducers.set(fn, sites);
			}
		}
	}
	// A callback is closed only when we can enumerate every
	// caller of the receiving function and every use of its parameter.
	// Store one merged signature per parameter, including its return.
	const storedHelpers: (() => void)[] = [];
	const helperTables: Map<string, Identifier[]>[] = [];
	const attachedCalls = new Set<Node>();
	const calledBindings = new Set<Node>();
	const projectedCalls = new Set<Node>();
	const qualified = new Map<Node, Set<Identifier>>();
	const qualifiedCallbacks = new Map<Node, Set<Group>>();
	const decorated = new Map<CallExpression, Signature>();
	const returnedCallbacks = new Map<Group, Signature>();
	if (remix) {
		const incoming = new Map<Node, CallExpression[]>();
		const direct = new Set<Node>(),
			indirectUses = new Set<Node>();
		for (const [id, decl] of targets) {
			if (isCallExpression(id.parent) && id.parent.expression === id)
				direct.add(decl);
			else indirectUses.add(decl);
		}
		// Destructuring does not itself observe a method's inferred
		// name. Prove that every reference to the binding calls it.
		for (const decl of direct)
			if (
				isBindingElement(decl) &&
				decl.name &&
				isIdentifier(decl.name) &&
				!indirectUses.has(decl) &&
				!exposed.has(decl) &&
				!unsafe.has(decl.getSourceFile())
			)
				calledBindings.add(decl);
		for (const call of calls) {
			const target = targets.get(call.expression as Identifier);
			if (!target || !functions.has(target)) continue;
			const list = incoming.get(target) ?? [];
			list.push(call);
			incoming.set(target, list);
		}
		// These edges are provisional until dispatch verifies every
		// receiving object and invocation of the stored method.
		for (const [ref, decl] of targets) {
			const call = ref.parent;
			if (
				!(
					pendingCallbacks.has(ref) ||
					decl.kind === SyntaxKind.Parameter
				) ||
				!isCallExpression(call) ||
				call.expression === ref ||
				call.arguments.some(isSpreadElement)
			)
				continue;
			const expr = call.expression;
			const binding = isIdentifier(expr) && targets.get(expr);
			const key =
				isPropertyAccessExpression(expr) && isIdentifier(expr.name)
					? expr.name
					: binding &&
							calledBindings.has(binding) &&
							isIdentifier(expr)
						? expr
						: undefined;
			if (!key) continue;
			const target = checker
				.getResolvedSignature(call)
				.declaration?.resolve();
			if (
				!target ||
				!stored.has(target) ||
				!functions.has(target) ||
				direct.has(target) ||
				!(
					isFunctionDeclaration(target) || isMethodDeclaration(target)
				) ||
				inspectsReceiver(target)
			)
				continue;
			const sites = qualified.get(target) ?? new Set<Identifier>();
			if (sites.has(key)) continue;
			sites.add(key);
			qualified.set(target, sites);
			const list = incoming.get(target) ?? [];
			list.push(call);
			incoming.set(target, list);
		}
		// A callback may pass through several helpers, including recursion.
		// Connect parameter slots in both directions so an opaque caller or
		// an escaping use disqualifies the entire connected component.
		const sources = new Map<Node, (Node | undefined)[]>();
		for (const [target, list] of incoming) {
			if (
				(indirectUses.has(target) && !qualified.has(target)) ||
				exposed.has(target) ||
				unsafe.has(target.getSourceFile()) ||
				list.some(c => c.arguments.some(isSpreadElement))
			)
				continue;
			const fn = isVariableDeclaration(target)
				? target.initializer
				: target;
			if (!fn || !isFunctionLikeDeclaration(fn)) continue;
			for (const [index, param] of fn.parameters.entries()) {
				if (
					param.initializer ||
					!isIdentifier(param.name) ||
					!slots.has(param)
				)
					continue;
				// A qualified call can enter this list solely because another
				// argument is a parameter. Its verified producer already has
				// a distinct return group per invocation, just like a bare call.
				if (
					pendingProducers.has(target) ||
					list.some(c => forwarded.has(c))
				)
					continue;
				sources.set(
					param,
					list.map(c => c.arguments[index])
				);
			}
		}
		const edges = new Map<Node, Set<Node>>();
		const transfers = new Set<Node>();
		for (const [param, args] of sources) {
			for (const arg of args) {
				if (!arg || !isIdentifier(arg)) continue;
				const from = targets.get(arg);
				if (!from || !sources.has(from)) continue;
				transfers.add(arg);
				for (const [a, b] of [
					[from, param],
					[param, from],
				] as const) {
					const adjacent = edges.get(a) ?? new Set<Node>();
					adjacent.add(b);
					edges.set(a, adjacent);
				}
			}
		}
		// Array methods invoke a forwarded handler without exposing its
		// identity. The method pass below consumes this merged signature
		// and links element, index, collection and result positions.
		const arrayHandlers = new Set<Node>();
		for (const [call, callback] of methods) {
			if (!isIdentifier(callback)) continue;
			const param = targets.get(callback);
			if (
				!param ||
				!sources.has(param) ||
				!intrinsic(call, /^(Readonly)?Array$|^ArrayConstructor$/)
			)
				continue;
			arrayHandlers.add(param);
			transfers.add(callback);
		}
		const escapes = new Set<Node>();
		for (const [ref, param] of targets) {
			if (
				sources.has(param) &&
				!transfers.has(ref) &&
				!(isCallExpression(ref.parent) && ref.parent.expression === ref)
			)
				escapes.add(param);
		}
		// A destructured function may also flow into a closed helper.
		// Validate every use before letting dispatch check the implementation
		// on the unified argument slot. This says nothing about whether a
		// function's inferred name is observable.
		const transfersToHelpers = new Set<Node>();
		for (const [param, args] of sources) {
			if (
				!direct.has(param) ||
				escapes.has(param) ||
				exposed.has(param) ||
				!isFunctionDeclaration(param.parent) ||
				param.parent.modifiers?.length
			)
				continue;
			projectedCalls.add(param);
			for (const arg of args) {
				if (!arg || !isIdentifier(arg)) continue;
				const binding = targets.get(arg);
				if (
					!binding ||
					!isBindingElement(binding) ||
					binding.initializer ||
					binding.dotDotDotToken ||
					!binding.name ||
					!isIdentifier(binding.name) ||
					!slots.has(binding) ||
					exposed.has(binding) ||
					unsafe.has(binding.getSourceFile())
				)
					continue;
				transfersToHelpers.add(arg);
				projectedCalls.add(binding);
			}
		}
		for (const [ref, decl] of targets)
			if (
				isBindingElement(decl) &&
				!transfersToHelpers.has(ref) &&
				!(isCallExpression(ref.parent) && ref.parent.expression === ref)
			)
				projectedCalls.delete(decl);
		const visited = new Set<Node>();
		for (const first of sources.keys()) {
			if (visited.has(first)) continue;
			const component = new Set([first]);
			const handlers = new Map<Node, Node>();
			let closed = true,
				invoked = false;
			for (const param of component) {
				visited.add(param);
				if (escapes.has(param) || exposed.has(param)) closed = false;
				if (direct.has(param) || arrayHandlers.has(param))
					invoked = true;
				for (const other of edges.get(param) ?? [])
					component.add(other);
				for (const arg of sources.get(param)!) {
					if (arg && transfers.has(arg)) continue;
					const handler =
						arg &&
						(inline.has(arg) ? arg : pendingCallbacks.get(arg));
					if (!arg || !handler || !functions.has(handler))
						closed = false;
					else handlers.set(arg, handler);
				}
			}
			if (!closed || !invoked || !handlers.size) continue;
			const merged = functions.get(handlers.values().next().value!)!;
			if (
				[...handlers.values()].some(
					h =>
						functions.get(h)!.params.length !== merged.params.length
				)
			)
				continue;
			for (const [arg, h] of handlers) {
				pendingCallbacks.delete(arg);
				const handler = functions.get(h)!;
				callbacks.add(h);
				merged.result.join(handler.result);
				handler.params.forEach((g, i) => merged.params[i]!.join(g));
			}
			for (const param of component) {
				functions.set(param, merged);
				if (!qualified.has(param.parent)) continue;
				const parts =
					qualifiedCallbacks.get(param.parent) ?? new Set<Group>();
				parts.add(merged.result);
				for (const g of merged.params) parts.add(g);
				qualifiedCallbacks.set(param.parent, parts);
			}
		}
		// Object.assign can add a private method table to a local function.
		// Trace forwarding returns to the final bindings. Unlike an ordinary
		// record, the target also has own and inherited function properties.
		function attachedMethods(ref: Node, impl: Node) {
			const assign = ref.parent;
			if (
				!isCallExpression(assign) ||
				assign.arguments[0] !== ref ||
				assign.arguments.length !== 2 ||
				!isPropertyAccessExpression(assign.expression) ||
				assign.expression.name.text !== 'assign' ||
				!intrinsic(assign, /^ObjectConstructor$/) ||
				!isReturnStatement(assign.parent)
			)
				return;
			const props = assign.arguments[1],
				factory = assign.parent.parent.parent;
			if (
				!props ||
				!isObjectLiteralExpression(props) ||
				!isFunctionDeclaration(factory) ||
				!factory.body ||
				!(
					(isFunctionDeclaration(impl) &&
						impl.parent === factory.body &&
						impl.body) ||
					(isVariableDeclaration(impl) &&
						impl.initializer &&
						isArrowFunction(impl.initializer) &&
						!!(impl.parent.flags & NodeFlags.Const) &&
						impl.parent.parent.parent === factory.body)
				) ||
				exposed.has(impl) ||
				inspectsReceiver(impl)
			)
				return;
			const methods = new Map<string, Identifier[]>();
			for (const p of props.properties) {
				if (
					!(
						(isMethodDeclaration(p) && !inspectsReceiver(p)) ||
						(isPropertyAssignment(p) &&
							isArrowFunction(p.initializer))
					) ||
					!isIdentifier(p.name) ||
					p.name.text in Function.prototype ||
					p.name.text === 'prototype' ||
					methods.has(p.name.text)
				)
					return;
				methods.set(p.name.text, [p.name]);
			}
			const visited = new Set<Node>();
			const owners: Identifier[] = [];
			function follow(ret: Node): boolean {
				const fn = ret.parent.parent;
				if (
					!isFunctionDeclaration(fn) ||
					!fn.body ||
					fn.body !== ret.parent ||
					fn.type ||
					exposed.has(fn) ||
					indirectUses.has(fn) ||
					asynchronous.has(fn) ||
					fn.asteriskToken ||
					visited.has(fn) ||
					unsafe.has(fn.getSourceFile())
				)
					return false;
				visited.add(fn);
				function other(n: Node): boolean {
					if (isFunctionLikeDeclaration(n)) return false;
					if (isReturnStatement(n)) return n !== ret;
					return !!n.forEachChild(c => other(c) || undefined);
				}
				if (other(fn.body)) return false;
				const consumers = incoming.get(fn);
				if (!consumers?.length) return false;
				for (const call of consumers) {
					const v = call.parent;
					if (
						isPropertyAssignment(v) &&
						v.initializer === call &&
						isIdentifier(v.name) &&
						slots.has(v.parent)
					) {
						owners.push(v.name);
						continue;
					}
					if (isReturnStatement(v) && follow(v)) continue;
					if (
						!slots.has(v) ||
						!isVariableDeclaration(v) ||
						!isIdentifier(v.name) ||
						v.initializer !== call ||
						v.type ||
						!(v.parent.flags & NodeFlags.Const) ||
						!isVariableStatement(v.parent.parent) ||
						v.parent.parent.modifiers?.length ||
						unsafe.has(v.getSourceFile()) ||
						exposed.has(v)
					)
						return false;
					for (const [id, d] of targets) {
						if (d !== v) continue;
						const p = id.parent;
						if (isCallExpression(p) && p.expression === id)
							continue;
						if (
							!isPropertyAccessExpression(p) ||
							p.expression !== id ||
							!isIdentifier(p.name) ||
							!(
								(isCallExpression(p.parent) &&
									p.parent.expression === p) ||
								(isPropertyAssignment(p.parent) &&
									p.parent.initializer === p)
							)
						)
							return false;
						const sites = methods.get(p.name.text);
						if (!sites) return false;
						sites.push(p.name);
					}
				}
				return true;
			}
			for (const [id, d] of targets)
				if (
					d === impl &&
					id !== ref &&
					(!isCallExpression(id.parent) ||
						id.parent.expression !== id)
				)
					return;
			if (!follow(assign.parent)) return;
			if (owners.length) {
				// Wait for receiver aliases, assignments and escaping copies to settle.
				// Each receiver must own this precise factory result, and every read
				// must call it or project a known helper. Never infer argument flow
				// from these projections alone.
				storedHelpers.push(() => {
					for (const key of owners) {
						const group = slots.get(key.parent.parent)!.root;
						if (
							group.open ||
							group.keysObserved ||
							group.valuesObserved ||
							observed.has(group) ||
							reserved.get(group)?.has(key.text) ||
							group.objects.length !== 1 ||
							group.objects[0] !== key.parent.parent ||
							group.objects[0].properties.some(
								p =>
									p !== key.parent &&
									(!('name' in p) ||
										!p.name ||
										!isIdentifier(p.name) ||
										p.name.text === key.text)
							)
						)
							return;
						for (const read of group.reads) {
							if (read.text !== key.text) continue;
							if (
								fixedReads.has(read) ||
								assigned.has(read) ||
								!isPropertyAccessExpression(read.parent)
							)
								return;
							const access = receiverOf(read.parent);
							const p = access.parent;
							if (isCallExpression(p) && p.expression === access)
								continue;
							if (
								!isPropertyAccessExpression(p) ||
								p.expression !== access ||
								!isIdentifier(p.name) ||
								(!fieldReadPosition(p) && !invokedName(access))
							)
								return;
							const sites = methods.get(p.name.text);
							if (!sites) return;
							sites.push(p.name);
						}
					}
					helperTables.push(methods);
				});
				return;
			}
			helperTables.push(methods);
			// The ordinary record graph cannot model a callable assignment
			// target. Reuse the verified factory chain only for methods with
			// exclusively direct invocations. An extracted alias can have
			// observers that do not appear on the original function object.
			for (const sites of methods.values()) {
				const method = sites[0]?.parent;
				if (
					!method ||
					!isMethodDeclaration(method) ||
					!functions.has(method) ||
					!stored.has(method) ||
					exposed.has(method) ||
					sites.length < 2 ||
					pendingProducers.has(method) ||
					qualifiedCallbacks.has(method)
				)
					continue;
				const calls: CallExpression[] = [];
				for (const name of sites.slice(1)) {
					const access = name.parent;
					const call = access.parent;
					if (
						!isCallExpression(call) ||
						call.expression !== access ||
						checker
							.getResolvedSignature(call)
							.declaration?.resolve() !== method
					)
						break;
					calls.push(call);
				}
				if (calls.length !== sites.length - 1) continue;
				attachedCalls.add(method);
				for (const call of calls) immediate.set(call, method);
			}
		}
		for (const [ref, impl] of pendingCallbacks) attachedMethods(ref, impl);
		// Object.assign returns the original callable. Prove every factory
		// return and every use of the resulting binding before linking the
		// inner parameters. An attached property is not the call target.
		for (const [ref, impl] of pendingCallbacks) {
			const assign = ref.parent;
			if (
				!isCallExpression(assign) ||
				assign.arguments[0] !== ref ||
				assign.arguments.length !== 2 ||
				!isPropertyAccessExpression(assign.expression) ||
				assign.expression.name.text !== 'assign' ||
				!intrinsic(assign, /^ObjectConstructor$/) ||
				!isReturnStatement(assign.parent)
			)
				continue;
			const props = assign.arguments[1];
			const factory = assign.parent.parent.parent;
			if (
				!props ||
				!isObjectLiteralExpression(props) ||
				!isFunctionDeclaration(factory) ||
				!factory.body ||
				factory.body !== assign.parent.parent ||
				asynchronous.has(factory) ||
				exposed.has(factory) ||
				exposed.has(impl) ||
				indirectUses.has(factory) ||
				unsafe.has(factory.getSourceFile()) ||
				!isVariableDeclaration(impl) ||
				!impl.initializer ||
				!isArrowFunction(impl.initializer) ||
				impl.parent.parent.parent !== factory.body
			)
				continue;
			const helpers = new Set<string>();
			for (const p of props.properties)
				if (
					isPropertyAssignment(p) &&
					isIdentifier(p.name) &&
					isArrowFunction(p.initializer) &&
					p.name.text !== '__proto__'
				)
					helpers.add(p.name.text);
			if (helpers.size !== props.properties.length) continue;
			if (linkClosure(factory, assign.parent, impl, helpers))
				pendingCallbacks.delete(ref);
		}
		// The factory can return a bare arrow too. Resolve it only after
		// all calls have been collected so a second escaping instance
		// protects every invocation of this closure.
		for (const arrow of inline) {
			if (
				!isArrowFunction(arrow) ||
				!isReturnStatement(arrow.parent) ||
				!functions.has(arrow) ||
				asynchronous.has(arrow)
			)
				continue;
			const owner = arrow.parent.parent.parent;
			if (
				!isFunctionDeclaration(owner) ||
				owner.body !== arrow.parent.parent ||
				exposed.has(owner) ||
				indirectUses.has(owner) ||
				asynchronous.has(owner) ||
				unsafe.has(owner.getSourceFile())
			)
				continue;
			if (linkClosure(owner, arrow.parent, arrow, new Set()))
				callbacks.add(arrow);
		}
		function linkClosure(
			factory: Node,
			ret: Node,
			impl: Node,
			helpers: Set<string>
		) {
			if (!isFunctionDeclaration(factory) || !factory.body) return false;
			function anotherReturn(n: Node): boolean {
				if (isFunctionLikeDeclaration(n)) return false;
				if (isReturnStatement(n)) return n !== ret;
				return !!n.forEachChild(
					child => anotherReturn(child) || undefined
				);
			}
			if (anotherReturn(factory.body)) return false;
			const bindings = new Set<Node>();
			const arrivals = [...(incoming.get(factory) ?? [])];
			for (const [call, decl] of consumed?.namespaceCalls ?? [])
				if (decl === factory) arrivals.push(call);
			// A lazy cache may only accept this factory or a nullish reset.
			// An exported cache or a second producer invalidates every call.
			function cacheTarget(expr: Node) {
				if (
					!isBinaryExpression(expr) ||
					expr.operatorToken.kind !==
						SyntaxKind.QuestionQuestionEqualsToken ||
					!isIdentifier(expr.left)
				)
					return false;
				const target = targets.get(expr.left);
				if (
					!target ||
					!isVariableDeclaration(target) ||
					!(target.parent.flags & NodeFlags.Let) ||
					!isVariableStatement(target.parent.parent) ||
					target.parent.parent.modifiers?.length ||
					(target.initializer && !placeholder(target.initializer)) ||
					exposed.has(target)
				)
					return false;
				for (const [ref, decl] of targets) {
					if (decl !== target || ref === expr.left) continue;
					const op = ref.parent;
					if (
						!isBinaryExpression(op) ||
						op.left !== ref ||
						op.operatorToken.kind !== SyntaxKind.EqualsToken ||
						!placeholder(op.right) ||
						op.parent.kind !== SyntaxKind.ExpressionStatement
					)
						return false;
				}
				return true;
			}

			if (
				!arrivals?.length ||
				!arrivals.every(call => {
					const init = cacheTarget(call.parent) ? call.parent : call;
					const v = init.parent;
					if (
						!isVariableDeclaration(v) ||
						!isIdentifier(v.name) ||
						v.initializer !== init ||
						!(v.parent.flags & NodeFlags.Const) ||
						!isVariableStatement(v.parent.parent) ||
						v.parent.parent.modifiers?.length ||
						unsafe.has(v.getSourceFile()) ||
						exposed.has(v)
					)
						return false;
					bindings.add(v);
					return true;
				})
			)
				return false;
			const invocations: CallExpression[] = [];
			let closed = true;
			for (const [id, target] of targets) {
				if (!bindings.has(target)) continue;
				const p = id.parent;
				if (isCallExpression(p) && p.expression === id)
					invocations.push(p);
				else if (
					!isPropertyAccessExpression(p) ||
					p.expression !== id ||
					!helpers.has(p.name.text)
				) {
					closed = false;
					break;
				}
			}
			if (!closed || !invocations.length) return false;
			const output = functions.get(factory)?.result;
			if (output) returnedCallbacks.set(output, functions.get(impl)!);
			for (const call of invocations)
				decorated.set(call, functions.get(impl)!);
			return true;
		}
		for (const decl of pendingCallbacks.values()) exposed.add(decl);
		for (const decl of callbackExports) {
			if (callbacks.has(decl) && !exposed.has(decl)) continue;
			exposed.add(decl);
			const fn = isVariableDeclaration(decl) ? decl.initializer : decl;
			if (fn && isFunctionLikeDeclaration(fn))
				for (const p of fn.parameters) externalInputs.add(p);
		}
		for (const node of inline) if (!callbacks.has(node)) exposed.add(node);
	}
	// A synchronous for-of consumes only yielded values. A terminal
	// return belongs to next().value and must never join the row shape.
	// Reject delegation, external callers, and any untracked iterator use.
	if (yielded.size) {
		// Connect synchronous iterator consumers to the same element
		// group as a direct loop. Passing the iterator to an arbitrary helper
		// remains opaque, since next() also reveals the terminal return.
		const loops = new Set<Node>(),
			other = new Set<Node>();
		for (const [id, decl] of targets)
			if (decl.kind === SyntaxKind.Parameter) {
				const p = id.parent;
				if (
					isForOfStatement(p) &&
					!p.awaitModifier &&
					p.expression === id
				)
					loops.add(decl);
				else other.add(decl);
			}
		function additionalConsumer(call: CallExpression) {
			const parent = call.parent;
			if (
				!isCallExpression(parent) ||
				parent.arguments.some(isSpreadElement)
			)
				return false;
			if (
				methods.has(parent) &&
				isPropertyAccessExpression(parent.expression) &&
				parent.expression.name.text === 'groupBy' &&
				parent.arguments[0] === call
			)
				return true;
			if (!isIdentifier(parent.expression)) return false;
			const fn = targets.get(parent.expression);
			if (
				!fn ||
				!isFunctionDeclaration(fn) ||
				!functions.has(fn) ||
				exposed.has(fn)
			)
				return false;
			const param = fn.parameters[parent.arguments.indexOf(call)];
			return (
				!!param &&
				!param.dotDotDotToken &&
				!param.initializer &&
				isIdentifier(param.name) &&
				loops.has(param) &&
				!other.has(param)
			);
		}
		const consumers = new Map<Node, Group>();
		for (const [ref, target] of targets) {
			if (!yielded.has(target)) continue;
			const call = ref.parent;
			const item =
				isCallExpression(call) &&
				call.expression === ref &&
				(loopItems.get(call) ??
					(additionalConsumer(call)
						? element(slot(call))
						: undefined));
			if (!item) {
				exposed.add(target);
				continue;
			}
			if (!slots.has(call)) slot(call);
			const prior = consumers.get(target);
			if (prior) prior.join(item);
			else consumers.set(target, item);
		}
		for (const [fn, rows] of yielded) {
			const consumer = consumers.get(fn);
			if (!consumer) continue;
			// An opaque iterator shares its row shape with every other
			// producer feeding that loop or collection, including plain arrays.
			if (exposed.has(fn) || unsafe.has(fn.getSourceFile())) {
				consumer.root.open = true;
				continue;
			}
			for (const row of rows) inputs.push([consumer, row]);
		}
	}
	const uses = new Map<Node, Group>(namespaceValues);
	for (const [fn, cell] of stored)
		if (isArrowFunction(fn)) uses.set(fn, cell);
	for (const [id, decl] of targets) {
		if (!functions.has(decl)) uses.set(id, slots.get(decl)!);
		else if (isShorthandPropertyAssignment(id.parent) && stored.has(decl))
			uses.set(id, stored.get(decl)!);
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
	// Minifiers reuse parameter slots for fresh records. A leading
	// unconditional assignment in an arrow dominates later reads. Keep
	// the incoming argument separate, including on the RHS itself.
	if (mode === 'linked')
		for (const id of ids) {
			const expr = id.parent;
			if (
				!isBinaryExpression(expr) ||
				expr.left !== id ||
				expr.operatorToken.kind !== SyntaxKind.EqualsToken ||
				!isCallExpression(expr.right) ||
				!isExpressionStatement(expr.parent)
			)
				continue;
			const body = expr.parent.parent;
			if (
				!isBlock(body) ||
				body.statements[0] !== expr.parent ||
				!isArrowFunction(body.parent) ||
				unsafe.has(id.getSourceFile())
			)
				continue;
			const fn = body.parent;
			const param = fn.parameters.find(
				p => isIdentifier(p.name) && p.name.text === id.text
			);
			if (
				!param ||
				fn.parameters.some(
					p => p.initializer || !isIdentifier(p.name)
				) ||
				exposed.has(param)
			)
				continue;
			const binding = checker.getSymbolAtLocation(id);
			if (
				!binding ||
				binding.declarations?.length !== 1 ||
				binding.declarations[0]?.resolve() !== param
			)
				continue;
			const sites: Identifier[] = [];
			const producer = expr.right;
			function invalid(n: Node): boolean {
				if (n !== id && isIdentifier(n) && n.text === id.text) {
					if (
						isPropertyAccessExpression(n.parent) &&
						n.parent.name === n
					)
						return false;
					if (checker.getSymbolAtLocation(n) !== binding) return true;
					let p: Node = n;
					while (p !== body) {
						if (
							isFunctionLikeDeclaration(p) ||
							p.kind === SyntaxKind.ClassExpression ||
							p.kind === SyntaxKind.ClassDeclaration
						)
							return true;
						p = p.parent;
					}
					if (n.end <= expr.end)
						return (
							n.parent !== producer ||
							!producer.arguments.includes(n)
						);
					if (
						!isPropertyAccessExpression(n.parent) ||
						n.parent.expression !== n
					)
						return true;
					sites.push(n);
				}
				return !!n.forEachChild(child => invalid(child) || undefined);
			}
			if (invalid(body) || !sites.length) continue;
			const fresh = new Group();
			for (const site of sites) uses.set(site, fresh);
			uses.delete(id);
			inputs.push([fresh, producer]);
		}
	for (const deps of dependencies) uses.delete(deps);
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
	// JavaScript resolves thenables before exposing a fulfillment value.
	// Link fresh records only when resolution cannot call user code and
	// every call immediately awaits its promise. A promise handed to any
	// other consumer may expose the record independently.
	const bounded: [Group, string[]][] = jsxNames;
	const awaited = new Map<Node, Node[]>();
	// Keep the Promise object distinct from its fulfillment layout.
	// JSDoc for the producing function must describe the emitted rows.
	const fulfilled = new Map<Group, Group>();
	// A directly destructured native Promise.all result has one value
	// per input in source order. Escaping or foreign siblings do not
	// expose an independent, locally constructed fulfillment.
	const tuples = new Map<Node, Map<number, Group>>();
	function tupleSite(call: CallExpression) {
		const array = call.parent;
		if (
			!remix ||
			!isArrayLiteralExpression(array) ||
			array.elements.some(isSpreadElement)
		)
			return;
		const all = array.parent;
		if (
			!isCallExpression(all) ||
			all.arguments.length !== 1 ||
			all.arguments[0] !== array ||
			!isPropertyAccessExpression(all.expression) ||
			all.expression.name.text !== 'all' ||
			!standardConstructor(
				all.expression.expression,
				'Promise',
				checker
			) ||
			!intrinsic(all, /^PromiseConstructor$/) ||
			all.parent.kind !== SyntaxKind.AwaitExpression
		)
			return;
		const binding = all.parent.parent;
		if (
			!isVariableDeclaration(binding) ||
			binding.initializer !== all.parent ||
			!isArrayBindingPattern(binding.name) ||
			!slots.has(binding) ||
			binding.type ||
			!(binding.parent.flags & NodeFlags.Const) ||
			!binding.name.elements.every(
				e => isBindingElement(e) && !e.initializer && !e.dotDotDotToken
			)
		)
			return;
		return array;
	}
	// Query v5 only exposes a queryFn result through the cache and its
	// observers. Prove the persistence predicate at the provider instead of
	// assuming a particular metadata flag has built-in semantics.
	function mappedResponses() {
		const policies: Node[] = [];
		const producers = new Map<CallExpression, Node[]>();
		if (!queryImports.size) return producers;
		// A cache-wide observer can inspect matching data without
		// mentioning a key. An observer on an explicitly constructed
		// server cache has no access to the active client's cache.
		for (const src of sources)
			if (
				/\b(getQueryCache|getQueriesData|getQueryData|getQueryState|setQueriesData|QueryCache|persistQueryClient|queryKeyHashFn|structuralSharing)\b/.test(
					src.text
				)
			)
				return producers;
		function field(n: Node | undefined, name: string) {
			if (
				!n ||
				!isObjectLiteralExpression(n) ||
				!n.properties.every(
					p =>
						(isShorthandPropertyAssignment(p) ||
							isPropertyAssignment(p)) &&
						isIdentifier(p.name)
				)
			)
				return;
			const matches = n.properties.filter(
				p =>
					'name' in p &&
					p.name &&
					isIdentifier(p.name) &&
					p.name.text === name
			);
			const p = matches[0];
			return matches.length === 1 && p && isPropertyAssignment(p)
				? p.initializer
				: undefined;
		}
		const providers = new Set<Node>();
		for (const source of sources) {
			for (const stmt of source.statements) {
				if (
					!isImportDeclaration(stmt) ||
					!isStringLiteral(stmt.moduleSpecifier) ||
					stmt.importClause?.phaseModifier === SyntaxKind.TypeKeyword
				)
					continue;
				const list = stmt.importClause?.namedBindings;
				const pkg = stmt.moduleSpecifier.text;
				if (pkg === '@tanstack/react-query-persist-client') {
					if (!list || !isNamedImports(list)) return producers;
					for (const item of list.elements) {
						if (item.isTypeOnly) continue;
						if (
							(item.propertyName ?? item.name).text !==
							'PersistQueryClientProvider'
						)
							return producers;
						providers.add(item);
					}
				}
			}
		}
		function symbol(id: Identifier) {
			const ds = checker.getSymbolAtLocation(id)?.declarations;
			return ds?.length === 1 ? ds[0]?.resolve() : undefined;
		}
		for (const id of references) {
			const p = id.parent;
			if (
				!providers.size ||
				![...providers].some(
					d => isImportSpecifier(d) && d.name.text === id.text
				)
			)
				continue;
			const decl = symbol(id);
			if (
				!decl ||
				!providers.has(decl) ||
				isImportSpecifier(p) ||
				isJsxClosingElement(p)
			)
				continue;
			if (
				!(isJsxOpeningElement(p) || isJsxSelfClosingElement(p)) ||
				p.tagName !== id ||
				p.attributes.properties.some(isJsxSpreadAttribute)
			)
				return producers;
			const attrs = p.attributes.properties.filter(
				a =>
					isJsxAttribute(a) &&
					isIdentifier(a.name) &&
					a.name.text === 'persistOptions'
			);
			const attr = attrs[0];
			if (
				attrs.length !== 1 ||
				!attr ||
				!isJsxAttribute(attr) ||
				!attr.initializer ||
				!isJsxExpression(attr.initializer)
			)
				return producers;
			const predicate = field(
				field(attr.initializer.expression, 'dehydrateOptions'),
				'shouldDehydrateQuery'
			);
			if (!predicate) return producers;
			policies.push(predicate);
		}
		if (!policies.length) return producers;
		function excluded(meta: Node, filter: Node) {
			if (
				!isArrowFunction(filter) ||
				filter.parameters.length !== 1 ||
				filter.modifiers?.length
			)
				return false;
			const param = filter.parameters[0]!;
			function excludes(n: Node): boolean {
				if (!isBinaryExpression(n)) return false;
				if (n.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken)
					return excludes(n.left) || excludes(n.right);
				if (
					n.operatorToken.kind !==
						SyntaxKind.ExclamationEqualsEqualsToken ||
					n.right.kind !== SyntaxKind.FalseKeyword
				)
					return false;
				const access = n.left;
				const key =
					isElementAccessExpression(access) &&
					isStringLiteral(access.argumentExpression)
						? access.argumentExpression.text
						: isPropertyAccessExpression(access)
							? access.name.text
							: undefined;
				if (
					!key ||
					field(meta, key)?.kind !== SyntaxKind.FalseKeyword ||
					!(
						isElementAccessExpression(access) ||
						isPropertyAccessExpression(access)
					)
				)
					return false;
				const obj = access.expression;
				return (
					isPropertyAccessExpression(obj) &&
					obj.name.text === 'meta' &&
					isIdentifier(obj.expression) &&
					symbol(obj.expression) === param
				);
			}
			return excludes(filter.body);
		}
		for (const hook of calls) {
			if (
				!isIdentifier(hook.expression) ||
				!queryNames.has(hook.expression.text) ||
				!queryImports.has(symbol(hook.expression)!) ||
				hook.arguments.length !== 1
			)
				continue;
			const options = hook.arguments[0]!;
			const map = field(options, 'queries');
			if (
				!isObjectLiteralExpression(options) ||
				options.properties.length !== 1 ||
				!map ||
				!isCallExpression(map) ||
				!isPropertyAccessExpression(map.expression) ||
				map.expression.name.text !== 'map' ||
				!isArray(map.expression.expression) ||
				map.arguments.length !== 1
			)
				continue;
			const cb = map.arguments[0]!;
			if (
				!isArrowFunction(cb) ||
				cb.modifiers?.length ||
				methods.get(map) !== cb
			)
				continue;
			const entry = unwrap(cb.body);
			const key = field(entry, 'queryKey'),
				meta = field(entry, 'meta'),
				fn = field(entry, 'queryFn');
			if (
				!meta ||
				!policies.every(p => excluded(meta, p)) ||
				!key ||
				!isArrayLiteralExpression(key) ||
				!fn ||
				!isArrowFunction(fn) ||
				!isCallExpression(fn.body) ||
				!isIdentifier(fn.body.expression) ||
				!isObjectLiteralExpression(entry) ||
				!entry.properties.every(
					p =>
						isPropertyAssignment(p) &&
						isIdentifier(p.name) &&
						/^(queryKey|queryFn|meta|retry|gcTime|staleTime)$/.test(
							p.name.text
						)
				)
			)
				continue;
			const prefix = key.elements[0];
			if (!prefix || !isStringLiteral(prefix) || !prefix.text) continue;
			let duplicates = false;
			const spelling = prefix.text;
			function inspect(n: Node): void {
				if (
					n !== prefix &&
					(isStringLiteral(n) ||
						n.kind === SyntaxKind.NoSubstitutionTemplateLiteral) &&
					'text' in n &&
					n.text === spelling
				)
					duplicates = true;
				if (!duplicates) n.forEachChild(inspect);
			}
			for (const src of sources)
				if (src.text.includes(prefix.text) || /\\[ux]/.test(src.text))
					inspect(src);
			if (duplicates) continue;
			const decl = hook.parent;
			if (
				!isVariableDeclaration(decl) ||
				!isIdentifier(decl.name) ||
				decl.initializer !== hook ||
				!isVariableStatement(decl.parent.parent) ||
				decl.parent.parent.modifiers?.length ||
				!(decl.parent.flags & NodeFlags.Const) ||
				exposed.has(decl) ||
				unsafe.has(decl.getSourceFile())
			)
				continue;
			const sites: Node[] = [];
			let safe = true;
			for (const [ref, d] of targets) {
				if (d !== decl) continue;
				const access = ref.parent,
					p = access.parent;
				if (
					isElementAccessExpression(access) &&
					access.expression === ref &&
					isPropertyAccessExpression(p) &&
					p.expression === access &&
					p.name.text === 'data'
				) {
					sites.push(p);
					continue;
				}
				if (
					isPropertyAccessExpression(access) &&
					access.expression === ref &&
					/^(every|some)$/.test(access.name.text) &&
					isCallExpression(p) &&
					p.expression === access &&
					p.arguments.length === 1
				) {
					const test = p.arguments[0]!;
					if (
						isArrowFunction(test) &&
						test.parameters.length === 1 &&
						isPropertyAccessExpression(test.body) &&
						/^is(Pending|Fetching|Error|Success)$/.test(
							test.body.name.text
						) &&
						isIdentifier(test.body.expression) &&
						symbol(test.body.expression) === test.parameters[0] &&
						isIdentifier(test.parameters[0]!.name) &&
						!test.parameters[0]!.initializer
					)
						continue;
				}
				safe = false;
				break;
			}
			if (safe && sites.length) producers.set(fn.body, sites);
		}
		return producers;
	}
	const querySites = mappedResponses();
	const queryData = new Set([...querySites.values()].flat());
	for (const [site, output] of selectedReads) {
		queryData.add(site);
		uses.set(site, output);
	}
	for (const [id, decl] of targets) {
		if (!fulfillment.has(decl)) continue;
		const call = id.parent;
		if (
			!isCallExpression(call) ||
			call.expression !== id ||
			(receiverOf(call).parent.kind !== SyntaxKind.AwaitExpression &&
				!tupleSite(call) &&
				!querySites.has(call))
		) {
			fulfillment.delete(decl);
			continue;
		}
		const sites = awaited.get(decl) ?? [];
		sites.push(
			...(querySites.get(call) ?? [
				tupleSite(call) ? call : receiverOf(call).parent,
			])
		);
		awaited.set(decl, sites);
	}
	// Promise.all preserves the row order of a native map. Only a
	// fresh array and inline async producer have no second observer of
	// the individual promises. Apply the same thenable check to each row.
	function mappedRows(all: Node) {
		if (
			!isCallExpression(all) ||
			all.arguments.length !== 1 ||
			!isPropertyAccessExpression(all.expression) ||
			all.expression.name.text !== 'all' ||
			!standardConstructor(
				all.expression.expression,
				'Promise',
				checker
			) ||
			!intrinsic(all, /^PromiseConstructor$/)
		)
			return;
		const map = all.arguments[0]!;
		if (
			!isCallExpression(map) ||
			map.arguments.length !== 1 ||
			!isPropertyAccessExpression(map.expression) ||
			map.expression.name.text !== 'map' ||
			!isArrayLiteralExpression(unwrap(map.expression.expression))
		)
			return;
		const callback = methods.get(map);
		if (
			!callback ||
			!isArrowFunction(callback) ||
			callback !== map.arguments[0]
		)
			return;
		const rows = asynchronous.get(callback);
		if (rows) return { callback, rows: rows.map(unwrap) };
	}
	for (const [decl, sites] of awaited) {
		const results = fulfillment.get(decl);
		if (!results?.length || functions.get(decl)!.result.root.open) continue;
		const returns = results.map(unwrap);
		const mapped =
			returns.length === 1 ? mappedRows(returns[0]!) : undefined;
		const literals = mapped?.rows ?? returns;
		if (!literals.length) continue;
		if (
			!literals.every(
				obj =>
					isObjectLiteralExpression(obj) &&
					slots.has(obj) &&
					obj.properties.every(
						prop =>
							!isSpreadAssignment(prop) &&
							'name' in prop &&
							prop.name &&
							(isIdentifier(prop.name) ||
								isStringLiteral(prop.name) ||
								isNumericLiteral(prop.name)) &&
							prop.name.text !== 'then'
					)
			)
		)
			continue;
		const value = new Group();
		const row = mapped ? element(value, true) : value;
		fulfilled.set(functions.get(decl)!.result, value);
		for (const [call, data] of querySites)
			if (data.some(site => sites.includes(site))) {
				const factory = functions.get(call.parent);
				if (factory) fulfilled.set(factory.result, value);
			}
		if (mapped) fulfilled.set(functions.get(mapped.callback)!.result, row);
		bounded.push([row, ['then']]);
		for (const literal of literals) inputs.push([row, literal]);
		for (const site of sites) {
			if (
				!isCallExpression(site) ||
				!isArrayLiteralExpression(site.parent)
			) {
				uses.set(site, value);
				continue;
			}
			const array = site.parent;
			const positions = tuples.get(array) ?? new Map<number, Group>();
			positions.set(array.elements.indexOf(site), value);
			tuples.set(array, positions);
		}
	}
	for (const [array, positions] of tuples) {
		if (!isArrayLiteralExpression(array)) continue;
		const tuple = new Group();
		uses.set(array.parent.parent, tuple);
		for (const [index] of array.elements.entries()) {
			const result = positions.get(index),
				cell = member(tuple, index);
			if (result) cell.join(result);
			else cell.root.open = true;
		}
	}
	// The signature nominates a possible implementation. Validate the
	// actual value flow after destructuring, spreads and aliases settle.
	const dispatch: [Group, Node, Node][] = [];
	const aliasTargets = new Map<Node, Node>();
	// The signature of a const projection is only a candidate. Keep
	// the physical alias chain in the graph and validate each invocation
	// after all assignments and observers have been joined.
	function storedAlias(binding: Node) {
		const seen = new Set<Node>();
		let cursor: Node | undefined = binding;
		while (cursor && !seen.has(cursor) && !exposed.has(cursor)) {
			seen.add(cursor);
			if (isBindingElement(cursor))
				return (
					!cursor.dotDotDotToken &&
					!cursor.initializer &&
					isVariableDeclaration(cursor.parent.parent) &&
					!!(cursor.parent.parent.parent.flags & NodeFlags.Const)
				);
			if (
				!isVariableDeclaration(cursor) ||
				!cursor.initializer ||
				!(cursor.parent.flags & NodeFlags.Const)
			)
				return false;
			const source: Node = unwrap(cursor.initializer);
			if (isPropertyAccessExpression(source)) return true;
			if (!isIdentifier(source)) return false;
			cursor = targets.get(source);
		}
		return false;
	}
	// Resolve through exactly the hook calls whose callback and binding
	// were joined above. A lookalike returning a different function must
	// not inherit the callback's parameter or result layouts.
	function implementation(call: CallExpression) {
		const body = checker.getResolvedSignature(call).declaration?.resolve();
		if (!body || !isArrowFunction(body)) return body;
		if (stored.has(body)) return body;
		const owner = body.parent;
		if (
			isCallExpression(owner) &&
			hookCalls.get(owner) === 'useCallback' &&
			owner.arguments[0] === body &&
			functions.has(body) &&
			functions.get(owner.parent) === functions.get(body)
		)
			return owner.parent;
		return owner;
	}
	for (const call of calls) {
		const target = targets.get(call.expression as Identifier);
		let fn = decorated.get(call) ?? (target && functions.get(target));
		if (decorated.has(call)) uses.delete(call.expression);
		if (
			!fn &&
			target &&
			(calledBindings.has(target) ||
				projectedCalls.has(target) ||
				storedAlias(target)) &&
			stored.size
		) {
			const impl = implementation(call);
			if (impl && stored.has(impl)) {
				const group = slots.get(target)!;
				dispatch.push([group, impl, call.expression]);
				aliasTargets.set(call.expression, impl);
				uses.delete(call.expression);
				fn = functions.get(impl);
			}
		}
		const result = forwarded.get(call);
		if (result) uses.set(call, result);
		if (!fn) continue;
		if (!result) uses.set(call, fn.result);
		linkArguments(call, fn);
	}
	for (const [call, impl] of immediate) {
		const fn = functions.get(impl);
		if (!fn) continue;
		uses.set(call, fn.result);
		linkArguments(call, fn);
	}
	for (const [call, decl] of consumed?.namespaceCalls ?? []) {
		const fn = functions.get(decl);
		if (!fn) continue;
		uses.set(call, fn.result);
		linkArguments(call, fn);
	}
	function linkArguments(call: CallExpression, fn: Signature) {
		// A fixed tuple occupies a known interval of parameters. Keep
		// ordinary arguments before and after it independent. A variadic
		// or optional tuple only makes the remaining positions uncertain.
		let index = 0;
		for (const arg of call.arguments) {
			if (index >= fn.params.length) break;
			if (!isSpreadElement(arg)) {
				inputs.push([fn.params[index++]!, arg]);
				continue;
			}
			const t = checker.getTypeAtLocation(arg.expression);
			const length =
				checker.isTupleType(t) &&
				checker.getPropertyOfType(t, 'length');
			const size = length && checker.getTypeOfSymbol(length);
			const end =
				size && isNumberLiteralType(size)
					? Math.min(fn.params.length, index + size.value)
					: fn.params.length;
			for (const g of fn.params.slice(index, end)) g.root.open = true;
			index = end;
		}
	}
	for (const [call, callback] of methods) {
		if (!isPropertyAccessExpression(call.expression)) continue;
		const fn = functions.get(
			targets.get(callback as Identifier) ?? callback
		);
		if (!fn) continue;
		const method = call.expression.name.text;
		const source =
			method === 'from' || method === 'groupBy'
				? call.arguments[0]!
				: call.expression.expression;
		const array =
			method !== 'from' || isArray(source) || projectedIterator(source)
				? collection(source)
				: undefined;
		let row = array && element(array);
		if (
			method === 'from' &&
			!row &&
			nativeMap(source) &&
			standardConstructor(call.expression.expression, 'Array', checker)
		) {
			row = new Group();
			mapEntry(row, collection(source));
		}
		if (method === 'groupBy' && row) {
			fn.params[0]?.join(row);
			for (const extra of fn.params.slice(1)) extra.root.open = true;
			const map = new Group();
			member(map, mapKey).join(fn.result);
			element(member(map, mapValue), true).join(row);
			uses.set(call, map);
			continue;
		}
		if (array && row && (method === 'reduce' || method === 'reduceRight')) {
			// Every return feeds the next accumulator. With no seed,
			// even a one-element input can be the entire result.
			const seed = call.arguments[1];
			if (seed) inputs.push([fn.result, seed]);
			else fn.result.join(row);
			fn.params[0]?.join(fn.result);
			fn.params[1]?.join(row);
			fn.params[3]?.join(array);
			uses.set(call, fn.result);
			continue;
		}
		for (const [i, param] of fn.params.entries()) {
			if (row && (i === 0 || (method === 'sort' && i === 1)))
				param.join(row);
			else if (array && i === 2 && method !== 'sort' && method !== 'from')
				param.join(array);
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
		} else if (method === 'map' || method === 'from') {
			const result = new Group();
			element(result, true).join(fn.result);
			uses.set(call, result);
		} else if (array && (method === 'filter' || method === 'sort'))
			uses.set(call, array);
		else if (row && (method === 'find' || method === 'findLast'))
			uses.set(call, row);
	}
	// Bound the runtime alternatives from their producers. A string
	// literal union by itself may be narrowed by an unchecked assertion.
	// A parameter used solely to select one field can follow the layout
	// of that dictionary. Rewrite only literal producers at direct calls.
	// Equality guards are observable too, including guards against a
	// spelling that the allocator might otherwise introduce.
	const selectors = new Map<
		Node,
		{ sites: StringLiteral[]; guards: string[] }
	>();
	if (remix) {
		const refs = new Map<Node, Identifier[]>();
		for (const [id, decl] of targets) {
			if (
				decl.kind !== SyntaxKind.Parameter &&
				!isFunctionDeclaration(decl)
			)
				continue;
			const list = refs.get(decl) ?? [];
			list.push(id);
			refs.set(decl, list);
		}
		candidate: for (const [param, uses] of refs) {
			const fn = param.parent;
			if (
				param.kind !== SyntaxKind.Parameter ||
				!isFunctionDeclaration(fn) ||
				!functions.has(fn) ||
				exposed.has(fn) ||
				exposed.has(param) ||
				unsafe.has(fn.getSourceFile()) ||
				lazyTargets.has(fn) ||
				indirectSelectors.has(fn)
			)
				continue;
			const index = fn.parameters.findIndex(p => p === param);
			if (index < 0 || fn.parameters[index]!.initializer) continue;
			let key: Identifier | undefined;
			const guards: string[] = [];
			for (const id of uses) {
				const p = id.parent;
				if (
					!key &&
					isElementAccessExpression(p) &&
					p.argumentExpression === id
				)
					key = id;
				else if (
					isBinaryExpression(p) &&
					(p.operatorToken.kind ===
						SyntaxKind.EqualsEqualsEqualsToken ||
						p.operatorToken.kind ===
							SyntaxKind.ExclamationEqualsEqualsToken)
				) {
					const other = p.left === id ? p.right : p.left;
					if (!isStringLiteral(other)) continue candidate;
					guards.push(other.text);
				} else continue candidate;
			}
			if (!key) continue;
			const sites: StringLiteral[] = [];
			for (const ref of refs.get(fn) ?? []) {
				const call = ref.parent;
				if (
					!isCallExpression(call) ||
					call.expression !== ref ||
					call.arguments.some(isSpreadElement)
				)
					continue candidate;
				const literal = call.arguments[index];
				if (!literal || !isStringLiteral(literal)) continue candidate;
				sites.push(literal);
			}
			if (sites.length) selectors.set(key, { sites, guards });
		}
	}
	const literalKeys = new Map<Node, string[]>();
	if (remix) {
		for (const [call, callback] of methods) {
			if (
				!isArrowFunction(callback) ||
				callback.parameters.length !== 1 ||
				!isPropertyAccessExpression(call.expression) ||
				!/^(map|flatMap|filter|find|findLast|findIndex|findLastIndex|some|every|forEach)$/.test(
					call.expression.name.text
				)
			)
				continue;
			const source = unwrap(call.expression.expression);
			const param = callback.parameters[0]!;
			if (!isArrayLiteralExpression(source)) continue;
			const keys = [...source.elements];
			if (
				keys.length &&
				keys.every(isStringLiteral) &&
				isIdentifier(param.name) &&
				!param.dotDotDotToken &&
				!param.initializer
			)
				literalKeys.set(
					param,
					keys.map(key => key.text)
				);
		}
		// Any use besides an index might reassign the parameter.
		for (const [id, decl] of targets)
			if (
				literalKeys.has(decl) &&
				!(
					isElementAccessExpression(id.parent) &&
					id.parent.argumentExpression === id
				)
			)
				literalKeys.delete(decl);
	}
	// A single finite key loop can index more than one dictionary. Each
	// table needs the same mapping, including string comparisons inside
	// the loop. Do not rewrite a selector until every access is connected.
	type LoopKeys = {
		sites: StringLiteral[];
		accesses: Set<Node>;
		owners: Group[];
	};
	const loops = new Map<Node, LoopKeys>();
	if (remix) {
		const refs = new Map<Node, Identifier[]>();
		for (const [id, target] of targets) {
			if (
				!isVariableDeclaration(target) ||
				!isForOfStatement(target.parent.parent)
			)
				continue;
			const list = refs.get(target) ?? [];
			list.push(id);
			refs.set(target, list);
		}
		candidate: for (const [target, ids] of refs) {
			const loop = target.parent.parent;
			if (
				!isForOfStatement(loop) ||
				!isVariableDeclaration(target) ||
				!isIdentifier(target.name) ||
				!(target.parent.flags & NodeFlags.Const) ||
				unsafe.has(target.getSourceFile()) ||
				exposed.has(target)
			)
				continue;
			const list = unwrap(loop.expression);
			if (
				!isArrayLiteralExpression(list) ||
				!list.elements.length ||
				!list.elements.every(isStringLiteral)
			)
				continue;
			const sites: StringLiteral[] = [...list.elements];
			const keys = sites.map(k => k.text);
			const accesses = new Set<Node>();
			literalKeys.set(target, keys);
			for (const ref of ids) {
				const p = ref.parent;
				if (
					isElementAccessExpression(p) &&
					p.argumentExpression === ref &&
					fieldReadPosition(p)
				) {
					accesses.add(ref);
					continue;
				}
				if (
					isBinaryExpression(p) &&
					(p.operatorToken.kind ===
						SyntaxKind.EqualsEqualsEqualsToken ||
						p.operatorToken.kind ===
							SyntaxKind.ExclamationEqualsEqualsToken)
				) {
					const other = p.left === ref ? p.right : p.left;
					if (isStringLiteral(other) && keys.includes(other.text)) {
						sites.push(other);
						continue;
					}
				}
				continue candidate;
			}
			const plan: LoopKeys = { sites, accesses, owners: [] };
			for (const ref of accesses) loops.set(ref, plan);
		}
	}
	function choices(node: Node): string[] | undefined {
		if (isStringLiteral(node)) return [node.text];
		if (isIdentifier(node)) {
			const decl = targets.get(node);
			return decl && literalKeys.get(decl);
		}
		if (isConditionalExpression(node)) {
			const a = choices(node.whenTrue),
				b = choices(node.whenFalse);
			if (a && b) return [...a, ...b];
		}
		return undefined;
	}
	// A dot call can reach the same implementation as a destructured
	// binding. Resolve candidate signatures once and confirm their receiver
	// after aliases and property writes converge.
	const directMethods = new Map<Key, Node>();
	const storedKeys = new Set<string>();
	for (const fn of stored.keys())
		if (
			isArrowFunction(fn) &&
			isPropertyAssignment(fn.parent) &&
			isIdentifier(fn.parent.name)
		)
			storedKeys.add(fn.parent.name.text);
		else if (isMethodDeclaration(fn) && isIdentifier(fn.name))
			storedKeys.add(fn.name.text);
	for (const [id, decl] of targets)
		if (stored.has(decl) && isShorthandPropertyAssignment(id.parent))
			storedKeys.add(id.text);
	const assigned = new Set<Key>();
	const replacements = new Map<Key, Node>();
	const transfers = new Map<Node, Group>();
	for (const [prop, site] of slotWrites ?? [])
		if (isBinaryExpression(prop))
			inputs.push([metadataValue(site), prop.right]);
		else if (!slots.has(prop.parent)) metadataValue(site).root.open = true;
	for (const [receiver, site] of slotReads ?? [])
		uses.set(receiver, metadataValue(site));
	// Map.size can grow here: each step follows one strictly enclosing
	// access (box.item.value). These projections must exist before
	// assignments, call arguments and returns consume their values.
	if (remix)
		for (const [expr, container] of uses) {
			const receiver = receiverOf(expr);
			const p = receiver.parent;
			if (
				isPropertyAccessExpression(p) &&
				p.expression === receiver &&
				p.name.text === 'length' &&
				isBinaryExpression(p.parent) &&
				p.parent.left === p &&
				isArray(receiver)
			) {
				// Truncation changes which rows survive, never their layout.
				uses.delete(expr);
				continue;
			}
			// The RHS becomes a producer of this field, even when
			// a short-circuit assignment sometimes retains its old value.
			const key = accessKey(receiver, true);
			const assignment = p.parent;
			// A finite assignment can reach each of the named members.
			// Keep their spellings and follow the RHS through every member,
			// leaving fields outside the index set independent.
			if (
				!key &&
				isElementAccessExpression(p) &&
				p.expression === receiver &&
				isBinaryExpression(assignment) &&
				assignment.left === p &&
				assignment.operatorToken.kind === SyntaxKind.EqualsToken &&
				assignment.parent.kind === SyntaxKind.ExpressionStatement &&
				!isArray(receiver) &&
				!slots.has(p)
			) {
				const keys = choices(p.argumentExpression);
				if (keys?.length && keys.every(k => !(k in Object.prototype))) {
					bounded.push([container, keys]);
					const destination = member(container, keys[0]!);
					for (const k of keys.slice(1))
						destination.join(member(container, k));
					inputs.push([destination, assignment.right]);
					uses.delete(expr);
					continue;
				}
			}

			if (
				key &&
				!(key.text in Object.prototype) &&
				isBinaryExpression(assignment) &&
				assignment.left === p &&
				!slotWrites?.has(assignment) &&
				assignsValue(assignment.operatorToken.kind) &&
				!isArray(receiver)
			) {
				const field = member(container, key.text);
				assigned.add(key);
				replacements.set(key, assignment.right);
				if (
					assignment.operatorToken.kind === SyntaxKind.EqualsToken &&
					assignment.parent.kind === SyntaxKind.ExpressionStatement &&
					isPropertyAccessExpression(p)
				)
					transfers.set(assignment, container);
				container.root.reads.push(key);
				inputs.push([field, assignment.right]);
				if (assignment.parent.kind !== SyntaxKind.ExpressionStatement)
					uses.set(assignment, field);
				uses.delete(expr);
				continue;
			}
			// Arithmetic and bitwise updates always store primitives. Keep
			// the operation intact, including postfix result semantics. The
			// logical assignments above can store references and must still
			// propagate the right operand to every consumer of this field.
			if (
				key &&
				!(key.text in Object.prototype) &&
				((isBinaryExpression(assignment) &&
					assignment.left === p &&
					assignment.operatorToken.kind >=
						SyntaxKind.FirstCompoundAssignment &&
					assignment.operatorToken.kind <=
						SyntaxKind.LastCompoundAssignment) ||
					isPostfixUnaryExpression(assignment) ||
					(isPrefixUnaryExpression(assignment) &&
						(assignment.operator === SyntaxKind.PlusPlusToken ||
							assignment.operator ===
								SyntaxKind.MinusMinusToken))) &&
				!isArray(receiver)
			) {
				assigned.add(key);
				container.root.reads.push(key);
				uses.delete(expr);
				continue;
			}
			// Boolean performs ToBoolean without reading properties or
			// calling conversion hooks. A parameter of type BooleanConstructor
			// can still be a user function, so check the binding itself.
			if (
				observesIdentity(receiver) ||
				(isCallExpression(p) &&
					p.arguments[0] === receiver &&
					intrinsic(p, /^BooleanConstructor$/) &&
					standardConstructor(p.expression, 'Boolean', checker))
			) {
				uses.delete(expr);
				continue;
			}
			// Assignments into a local binding or array element add a
			// producer. If the result is consumed, it aliases the same value.
			if (
				isBinaryExpression(p) &&
				p.left === expr &&
				assignsValue(p.operatorToken.kind) &&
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
				const selector = selectors.get(p.argumentExpression);
				const keys = selector
					? selector.sites.map(site => site.text)
					: choices(p.argumentExpression);
				if (keys) {
					// Keep even missing keys unavailable to the allocator, but
					// propagate exposure only into the values this lookup can see.
					if (selector) {
						container.root.reads.push(...selector.sites);
						bounded.push([container, selector.guards]);
					} else {
						const plan = loops.get(p.argumentExpression);
						if (plan) {
							plan.accesses.delete(p.argumentExpression);
							plan.owners.push(container);
						} else bounded.push([container, keys]);
					}
					const selected = new Group();
					for (const key of keys)
						selected.join(member(container, key));
					uses.set(p, selected);
				} else {
					container.root.keysObserved = true;
					uses.set(p, values(container));
				}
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
			const invoked = invokedName(expr);
			if (invoked && storedKeys.has(invoked.text)) {
				const call = receiverOf(invoked.parent).parent;
				if (
					isCallExpression(call) &&
					!methods.has(call) &&
					!uses.has(call)
				) {
					const impl = implementation(call);
					if (
						impl &&
						stored.has(impl) &&
						(isArrowFunction(impl) ||
							isVariableDeclaration(impl) ||
							!inspectsReceiver(impl))
					) {
						const fn = functions.get(impl)!;
						directMethods.set(invoked, impl);
						uses.set(
							call,
							pendingProducers.get(impl)?.get(invoked) ??
								fn.result
						);
						linkArguments(call, fn);
					}
				}
			}
			const name = fieldRead(expr, true);
			if (
				name &&
				!slotReads?.has(receiver.parent) &&
				!queryData.has(receiver.parent)
			) {
				const index =
					/^(0|[1-9][0-9]*)$/.test(name.text) &&
					hasArrayStorage(receiver);
				uses.set(
					receiver.parent,
					member(container, index ? Number(name.text) : name.text)
				);
			}
		}
	for (const { sites, accesses, owners } of new Set(loops.values())) {
		const first = owners[0];
		if (!first) continue;
		if (accesses.size) {
			for (const owner of owners)
				bounded.push([owner, sites.map(k => k.text)]);
			continue;
		}
		for (const owner of owners) first.join(owner);
		first.root.reads.push(...sites);
	}
	// A local flag such as "const busy = request || queue.length"
	// can carry a reference, but a consumer that only tests its identity
	// cannot observe its fields. Keep the alternatives independent.
	const identityOnly = new Set<Group>();
	// A fallback can use an external value as a view of a local record.
	// Only the projected names are shared. Keep each child connected so
	// later serialization of the projected value still reaches both arms.
	const externalReads = new Map<Group, Set<Key>>();
	const fixedReads = new Set<Key>();
	const externalValuesForProjection = new Set<Group>();
	if (remix) {
		for (const [decl, group] of slots) {
			if (
				!isVariableDeclaration(decl) ||
				!decl.initializer ||
				!isIdentifier(decl.name) ||
				!(decl.parent.flags & NodeFlags.Const) ||
				!isVariableStatement(decl.parent.parent) ||
				decl.parent.parent.modifiers?.length ||
				unsafe.has(decl.getSourceFile()) ||
				exposed.has(decl)
			)
				continue;
			const value = unwrap(decl.initializer);
			if (
				isBinaryExpression(value) &&
				(value.operatorToken.kind === SyntaxKind.BarBarToken ||
					value.operatorToken.kind ===
						SyntaxKind.QuestionQuestionToken)
			)
				identityOnly.add(group);
		}
		for (const [ref, decl] of targets) {
			const g = slots.get(decl);
			if (!g || !identityOnly.has(g) || observesIdentity(receiverOf(ref)))
				continue;
			const read = fieldRead(ref, true);
			if (
				!read ||
				!isPropertyAccessExpression(read.parent) ||
				!checker
					.getSymbolAtLocation(read)
					?.declarations?.some(
						d => d.resolve()?.getSourceFile().isDeclarationFile
					)
			) {
				identityOnly.delete(g);
				continue;
			}
			const names = externalReads.get(g) ?? new Set<Key>();
			names.add(read);
			externalReads.set(g, names);
		}
	}
	// A helper that reads only already-minimal keys does not impose
	// a common layout on unrelated columns of every caller. Follow
	// forwarding edges to a fixed point, including recursion. A single
	// observer anywhere downstream invalidates every upstream projection.
	if (remix) {
		const formals = new Map<Node, Group>();
		const columns = new Map<Group, Set<Key>>();
		for (const [fn, signature] of functions) {
			if (
				!isFunctionDeclaration(fn) ||
				!fn.body ||
				exposed.has(fn) ||
				unsafe.has(fn.getSourceFile())
			)
				continue;
			for (const [i, param] of fn.parameters.entries()) {
				const group = signature.params[i];
				if (
					!group ||
					group.root.open ||
					param.initializer ||
					param.dotDotDotToken ||
					!isIdentifier(param.name) ||
					exposed.has(param)
				)
					continue;
				formals.set(param, group);
				columns.set(group, new Set());
			}
		}
		const argumentsTo = new Map<Node, Group>();
		for (const [to, value] of inputs)
			if (
				value &&
				columns.has(to) &&
				isCallExpression(value.parent) &&
				value.parent.arguments.some(arg => arg === value) &&
				isIdentifier(value.parent.expression) &&
				functions
					.get(targets.get(value.parent.expression)!)
					?.params.includes(to)
			)
				argumentsTo.set(value, to);
		const forwards: [Group, Group][] = [];
		for (const [ref, decl] of targets) {
			const g = formals.get(decl);
			if (!g || !columns.has(g) || observesIdentity(receiverOf(ref)))
				continue;
			const dest = argumentsTo.get(ref);
			if (dest) {
				forwards.push([g, dest]);
				continue;
			}
			const key = fieldRead(ref, true);
			if (
				!key ||
				!isIdentifier(key) ||
				key.text.length !== 1 ||
				!isPropertyAccessExpression(key.parent)
			)
				columns.delete(g);
			else columns.get(g)!.add(key);
		}
		let changed = true;
		while (changed) {
			changed = false;
			for (const [from, to] of forwards) {
				const out = columns.get(from),
					next = columns.get(to);
				if (!out) continue;
				if (!next) {
					columns.delete(from);
					changed = true;
					continue;
				}
				const prior = out.size;
				for (const key of next) out.add(key);
				if (prior !== out.size) changed = true;
			}
		}
		for (const [group, reads] of columns)
			if (reads.size) {
				identityOnly.add(group);
				externalReads.set(group, reads);
			}
	}
	const missing: [Group, Node][] = [];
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
		if (node && identityOnly.has(to)) {
			const source = uses.get(node);
			const reads = externalReads.get(to);
			if (reads) {
				const keys = new Set<string>();
				for (const read of reads) {
					fixedReads.add(read);
					keys.add(read.text);
				}
				for (const key of keys) {
					const child = member(to, key);
					if (source) child.join(member(source, key));
					else externalValuesForProjection.add(child);
				}
				if (source) bounded.push([source, [...keys]]);
			}
			uses.delete(node);
			continue;
		}
		const from = node && uses.get(node);
		if (node && from) {
			to.join(from);
			uses.delete(node);
		} else if (!remix) to.root.open = true;
		else if (node) missing.push([to, node]);
	}
	// Query types in batches. A missing argument, a nullish alternative
	// or a primitive result cannot supply an object literal. Reserve the
	// prototype names of all possible primitives for mixed collections.
	for (let start = 0; start < missing.length; start += 4096) {
		const batch = missing.slice(start, start + 4096);
		const types = checker.getTypeAtLocation(batch.map(([, node]) => node));
		for (const [i, [to]] of batch.entries()) {
			const type = types[i]!;
			for (const part of type.isUnionType() ? type.getTypes() : [type]) {
				if (part.flags & (TypeFlags.Null | TypeFlags.Undefined))
					continue;
				const primitive = primitivePrototypes.find(
					([flag]) => flag & part.flags
				);
				if (primitive) to.root.primitives |= primitive[0];
				else to.root.open = true;
			}
		}
	}
	// Resolve dispatch after alias unification. A property signature alone
	// cannot establish whether an implementation reads its receiver.
	const invocations = new Map<Key, Group>();
	// A rest parameter prevents positional argument tracking, but it
	// does not hide whether the function body reads its receiver. The
	// same holds for a concrete method forwarded from another literal.
	const writtenKeys = new Set([...assigned].map(key => key.text));
	// A callback stored on a second object can receive that object as
	// its receiver. Prove its source method is closed and every actual
	// argument ignores the receiver before releasing the second layout.
	function methodParameter(prop: Node, param: Node): boolean {
		const method = param.parent;
		if (
			!isMethodDeclaration(method) ||
			!method.body ||
			!isIdentifier(method.name) ||
			!isObjectLiteralExpression(method.parent) ||
			exposed.has(method) ||
			unsafe.has(method.getSourceFile()) ||
			inspectsReceiver(method)
		)
			return false;
		const index = method.parameters.findIndex(p => p === param);
		if (
			index < 0 ||
			method.parameters[index]!.initializer ||
			method.parameters.some(
				p =>
					p.dotDotDotToken ||
					(isIdentifier(p.name) && p.name.text === 'this')
			)
		)
			return false;
		for (const [ref, binding] of targets) {
			if (binding !== param || ref.parent === prop) continue;
			if (!isCallExpression(ref.parent) || ref.parent.expression !== ref)
				return false;
		}
		const group = slots.get(method.parent)?.root;
		if (
			!group ||
			group.open ||
			group.keysObserved ||
			group.valuesObserved ||
			group.objects.length !== 1
		)
			return false;
		let count = 0;
		for (const read of group.reads) {
			if (read.text !== method.name.text) continue;
			const call = receiverOf(read.parent).parent;
			if (
				!isCallExpression(call) ||
				invocations.get(read)?.root !== group ||
				call.arguments.some(isSpreadElement)
			)
				return false;
			const arg = call.arguments[index];
			if (!arg) return false;
			const fn = unwrap(arg);
			if (
				!isArrowFunction(fn) &&
				!(isFunctionExpression(fn) && !inspectsReceiver(fn))
			)
				return false;
			count++;
		}
		return count > 0;
	}
	function forwardedMethod(
		prop: Node,
		value: Node,
		visited = new Set<Node>()
	): boolean {
		if (!remix || visited.has(value)) return false;
		visited.add(value);
		if (isConditionalExpression(value)) {
			// A shared declaration can appear in both arms. Keep cycle
			// detection local to each path, and require a real callable.
			const arms = [
				unwrap(value.whenTrue),
				unwrap(value.whenFalse),
			].filter(arm => !placeholder(arm));
			return (
				arms.length > 0 &&
				arms.every(arm => forwardedMethod(prop, arm, new Set(visited)))
			);
		}
		if (isArrowFunction(value)) return true;
		if (isFunctionExpression(value)) return !inspectsReceiver(value);
		if (isCallExpression(value)) {
			// Only a concrete returned function proves the receiver
			// behavior. A function type on a factory declaration cannot.
			const factory = checker
				.getResolvedSignature(value)
				.declaration?.resolve();
			if (
				!factory ||
				!isFunctionLikeDeclaration(factory) ||
				!('body' in factory && factory.body) ||
				!sources.includes(factory.getSourceFile())
			)
				return false;
			// TypeScript may collapse identical call signatures even
			// though only one branch reads this. Check every return.
			let found = false;
			function closed(result: Node): boolean {
				found = true;
				const impl = unwrap(result);
				// Object.assign decorates a callable without changing its
				// implementation. Inspect the target rather than its helpers.
				if (
					isCallExpression(impl) &&
					isPropertyAccessExpression(impl.expression) &&
					impl.expression.name.text === 'assign' &&
					impl.arguments[0] &&
					intrinsic(impl, /^ObjectConstructor$/)
				)
					return closed(impl.arguments[0]);
				if (isIdentifier(impl)) {
					const fn = targets.get(impl);
					// A local declaration with no other references cannot
					// have been rebound to a receiver-dependent function.
					if (
						!fn ||
						!isFunctionDeclaration(fn) ||
						!fn.body ||
						fn.parent !== body ||
						inspectsReceiver(fn)
					)
						return false;
					for (const [ref, decl] of targets)
						if (decl === fn && ref !== impl) return false;
					return true;
				}
				return (
					isArrowFunction(impl) ||
					(isFunctionExpression(impl) && !inspectsReceiver(impl))
				);
			}
			function escapes(n: Node): boolean {
				if (isFunctionLikeDeclaration(n)) return false;
				if (isReturnStatement(n))
					return !n.expression || !closed(n.expression);
				return !!n.forEachChild(c => escapes(c) || undefined);
			}
			const body = factory.body;
			return body.kind === SyntaxKind.Block
				? !escapes(body) && found
				: closed(body);
		}
		const symbol = isShorthandPropertyAssignment(prop)
			? checker.getShorthandAssignmentValueSymbol(prop)
			: isIdentifier(value) || isPropertyAccessExpression(value)
				? checker.getSymbolAtLocation(value)
				: undefined;
		const ds = symbol?.declarations;
		const body = ds?.length === 1 && ds[0]?.resolve();
		if (!body || !sources.includes(body.getSourceFile())) return false;
		if (
			body.kind === SyntaxKind.Parameter &&
			isShorthandPropertyAssignment(prop) &&
			isObjectLiteralExpression(prop.parent)
		)
			return methodParameter(prop, body);
		if (
			isPropertyAccessExpression(value) &&
			writtenKeys.has(value.name.text)
		) {
			// A write to the destination need not mutate the method that was
			// copied. Prove the source is closed and has this sole producer.
			const source = uses.get(unwrap(value.expression))?.root;
			if (
				!source ||
				source.open ||
				source.objects.length !== 1 ||
				source.objects[0] !== body.parent ||
				source.reads.some(
					n => assigned.has(n) && n.text === value.name.text
				)
			)
				return false;
		}
		if (
			isShorthandPropertyAssignment(body) &&
			isObjectLiteralExpression(body.parent)
		)
			return forwardedMethod(body, body.name, visited);
		if (
			(isVariableDeclaration(body) &&
				body.parent.flags & NodeFlags.Const &&
				!body.type &&
				body.initializer) ||
			(isPropertyAssignment(body) &&
				isObjectLiteralExpression(body.parent))
		)
			return forwardedMethod(body, body.initializer!, visited);
		return (
			(isFunctionDeclaration(body) ||
				(isMethodDeclaration(body) &&
					isObjectLiteralExpression(body.parent))) &&
			!!body.body &&
			!inspectsReceiver(body)
		);
	}
	function placeholder(n: Node) {
		return (
			n.kind === SyntaxKind.NullKeyword ||
			(isIdentifier(n) &&
				n.text === 'undefined' &&
				!!(checker.getTypeAtLocation(n).flags & TypeFlags.Undefined))
		);
	}
	function independent(obj: ObjectLiteralExpression, key: string) {
		for (const prop of obj.properties) {
			if (
				!('name' in prop) ||
				!prop.name ||
				!(isIdentifier(prop.name) || isStringLiteral(prop.name)) ||
				prop.name.text !== key
			)
				continue;
			if (isMethodDeclaration(prop)) return !inspectsReceiver(prop);
			const value = isPropertyAssignment(prop)
				? unwrap(prop.initializer)
				: prop.name;
			if (isPropertyAssignment(prop) && placeholder(value))
				return undefined;
			if (isArrowFunction(value)) return true;
			if (isFunctionExpression(value)) return !inspectsReceiver(value);
			if (isIdentifier(value)) {
				const decl = targets.get(value);
				if (decl && functions.has(decl))
					return (
						isVariableDeclaration(decl) || !inspectsReceiver(decl)
					);
			}
			return forwardedMethod(prop, value);
		}
		return undefined;
	}
	// Anything except a proven flow edge or a plain field read escapes:
	// this includes JSON, reflection, arbitrary keys and unknown callees.
	const externalValues = new Set<Group>();
	// A local handler can be used indirectly through a callback parameter
	// or an immediately iterated array produced by Array.map. Resolve the
	// implementations before treating their arguments as scalar reads.
	let aliasesByDecl: Map<Node, Identifier[]> | undefined;
	function referencesOf(decl: Node) {
		if (!aliasesByDecl) {
			aliasesByDecl = new Map();
			for (const [id, d] of targets) {
				const list = aliasesByDecl.get(d) ?? [];
				list.push(id);
				aliasesByDecl.set(d, list);
			}
		}
		return aliasesByDecl.get(decl) ?? [];
	}
	function handlerReads(call: CallExpression, value: Node) {
		if (
			!isIdentifier(call.expression) ||
			call.arguments.some(isSpreadElement) ||
			call.parent.kind !== SyntaxKind.ExpressionStatement
		)
			return;
		const pos = call.arguments.findIndex(arg => arg === value);
		const decl = targets.get(call.expression);
		if (pos < 0 || !decl || unsafe.has(decl.getSourceFile())) return;
		const keys = new Set<string>();
		function check(fn: Node | undefined) {
			if (
				!fn ||
				!(isArrowFunction(fn) || isFunctionDeclaration(fn)) ||
				!fn.body ||
				unsafe.has(fn.getSourceFile()) ||
				fn.parameters.some(p => p.dotDotDotToken || p.initializer) ||
				/\barguments\b/.test(fn.getText(fn.getSourceFile()))
			)
				return false;
			const param = fn.parameters[pos];
			if (!param || !isIdentifier(param.name) || !slots.has(param))
				return false;
			const ids = referencesOf(param);
			if (!ids.length) return false;
			for (const ref of ids) {
				const access = ref.parent;
				if (
					!isPropertyAccessExpression(access) ||
					access.expression !== ref ||
					!fieldReadPosition(access)
				)
					return false;
				const type = checker.getTypeAtLocation(access);
				const primitive =
					TypeFlags.StringLike |
					TypeFlags.BooleanLike |
					TypeFlags.NumberLike |
					TypeFlags.Null |
					TypeFlags.Undefined;
				if (
					!(type.isUnionType() ? type.getTypes() : [type]).every(
						t => t.flags & primitive
					)
				)
					return false;
				keys.add(access.name.text);
			}
			return true;
		}
		if (
			isVariableDeclaration(decl) &&
			isVariableDeclarationList(decl.parent) &&
			decl.parent.flags & NodeFlags.Const &&
			isForOfStatement(decl.parent.parent)
		) {
			const list = decl.parent.parent.expression;
			if (
				!isIdentifier(list) ||
				referencesOf(decl).some(
					id =>
						!isCallExpression(id.parent) ||
						id.parent.expression !== id
				)
			)
				return;
			const array = targets.get(list);
			if (
				!array ||
				!isVariableDeclaration(array) ||
				array.type ||
				!(array.parent.flags & NodeFlags.Const) ||
				!array.initializer ||
				!isCallExpression(array.initializer) ||
				referencesOf(array).some(n => n !== list) ||
				exposed.has(array)
			)
				return;
			const map = array.initializer;
			if (
				!isPropertyAccessExpression(map.expression) ||
				map.expression.name.text !== 'map' ||
				map.arguments.length !== 1 ||
				!intrinsic(map, /^(Readonly)?Array$/)
			)
				return;
			const cb = map.arguments[0]!;
			const factory = isIdentifier(cb) ? targets.get(cb) : cb;
			const arrow = checker
				.getResolvedSignature(call)
				.declaration?.resolve();
			if (
				!factory ||
				!isFunctionDeclaration(factory) ||
				!factory.body ||
				factory.type ||
				!arrow ||
				!isArrowFunction(arrow) ||
				!isReturnStatement(arrow.parent) ||
				arrow.parent.parent !== factory.body ||
				factory.body.statements.at(-1) !== arrow.parent ||
				!check(arrow)
			)
				return;
			let extra = false;
			function scan(n: Node) {
				if (isReturnStatement(n) && n !== arrow!.parent) extra = true;
				if (!isArrowFunction(n) && !isFunctionDeclaration(n))
					n.forEachChild(scan);
			}
			scan(factory.body);
			if (extra) return;
		} else if (
			decl.kind === SyntaxKind.Parameter &&
			isFunctionDeclaration(decl.parent)
		) {
			const owner = decl.parent;
			const index = owner.parameters.findIndex(p => p === decl);
			if (
				index < 0 ||
				exposed.has(owner) ||
				opaque.has(owner.getSourceFile()) ||
				referencesOf(decl).some(
					id =>
						!isCallExpression(id.parent) ||
						id.parent.expression !== id
				)
			)
				return;
			const refs = referencesOf(owner);
			if (!refs.length) return;
			for (const ref of refs) {
				const site = ref.parent;
				if (
					!isCallExpression(site) ||
					site.expression !== ref ||
					site.arguments.some(isSpreadElement)
				)
					return;
				const arg = site.arguments[index];
				if (!arg) return;
				if (isPropertyAccessExpression(arg)) {
					const prop = checker
						.getSymbolAtLocation(arg.name)
						?.declarations?.[0]?.resolve();
					if (
						!prop ||
						!isShorthandPropertyAssignment(prop) ||
						!isIdentifier(arg.expression)
					)
						return;
					const instance = targets.get(arg.expression);
					if (
						!instance ||
						!isVariableDeclaration(instance) ||
						instance.type ||
						!(instance.parent.flags & NodeFlags.Const) ||
						!instance.initializer ||
						!isCallExpression(instance.initializer)
					)
						return;
					const factory = checker
						.getResolvedSignature(instance.initializer)
						.declaration?.resolve();
					if (
						!factory ||
						!isFunctionDeclaration(factory) ||
						factory.type ||
						!factory.body ||
						prop.parent.parent.parent !== factory.body
					)
						return;
					if (
						exposed.has(instance) ||
						referencesOf(instance).some(id => {
							const read = id.parent;
							if (read === arg) return false;
							if (
								!isPropertyAccessExpression(read) ||
								!isCallExpression(read.parent) ||
								read.parent.expression !== read
							)
								return true;
							const body = checker
								.getResolvedSignature(read.parent)
								.declaration?.resolve();
							return (
								!body ||
								!(
									isArrowFunction(body) ||
									isMethodDeclaration(body) ||
									isFunctionDeclaration(body)
								) ||
								!body.body ||
								/\bthis\b/.test(
									body.getText(body.getSourceFile())
								)
							);
						})
					)
						return;
					if (
						!check(
							checker
								.getShorthandAssignmentValueSymbol(prop)
								?.declarations?.[0]?.resolve()
						)
					)
						return;
				} else if (!check(isIdentifier(arg) ? targets.get(arg) : arg))
					return;
			}
		} else return;
		return [...keys];
	}
	for (const value of externalValuesForProjection) value.root.open = true;
	for (const [use, g] of uses) {
		const value = receiverOf(use);
		const parent = value.parent;
		// Module evaluation discards a standalone call result. The call
		// still executes and its arguments retain their own escape edges.
		if (
			remix &&
			isCallExpression(use) &&
			parent.kind === SyntaxKind.ExpressionStatement
		)
			continue;
		if (
			remix &&
			(parent.kind === SyntaxKind.ExportAssignment ||
				(isCallExpression(parent) &&
					parent.arguments[0] === value &&
					isPropertyAccessExpression(parent.expression) &&
					parent.expression.name.text === 'stringify' &&
					intrinsic(parent, /^JSON$/)))
		)
			externalValues.add(g);
		// A getter or nested alias can join the literal only after this pass.
		// Record the callback reads now and reserve them on the final root.
		if (
			remix &&
			isCallExpression(parent) &&
			(g.root.objects.length || isIdentifier(value))
		) {
			const keys = handlerReads(parent, value);
			if (keys?.length) {
				bounded.push([g, keys]);
				continue;
			}
		}
		const read = fieldRead(use, remix);
		if (read) g.root.reads.push(read);
		else {
			const name = closed && invokedName(use);
			if (name && (remix || isIdentifier(name))) {
				invocations.set(name, g);
				g.root.reads.push(name);
			} else g.root.open = true;
		}
	}
	// Aliases can merge arrays after their element slots were created.
	// Iterate for nested arrays, propagating exposure only downwards.
	const byParent = new Map<Group, Map<MemberKey, Group>>();
	const byRoot = new Map<Group, Group>();
	if (
		elements.size ||
		members.size ||
		indexed.size ||
		invocations.size ||
		copies.length
	) {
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
					// Tuple positions and their string spellings select the same row.
					const name = typeof key === 'number' ? String(key) : key;
					const previous = known.get(name);
					if (previous && previous.root !== child.root) {
						previous.join(child);
						changed = true;
					}
					known.set(name, child);
					if (typeof key === 'number') known.set(key, child);
					if (root.open && !child.root.open) {
						child.root.open = true;
						changed = true;
					}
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
				for (const [index, position] of byParent.get(root) ?? []) {
					if (
						(typeof index === 'number' ||
							(typeof index === 'string' &&
								/^(0|[1-9][0-9]*)$/.test(index))) &&
						items.root !== position.root
					) {
						items.join(position);
						changed = true;
					}
				}
				// Iteration over a Map yields [key, value] pairs, whereas
				// map.values() has its own independent element slot.
				if (
					(((!root.flattenedRow || root.consumedElements) &&
						root.objects.some(obj => !attached.has(obj))) ||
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
			for (const [dict, value] of indexed) {
				const root = dict.root;
				// A dictionary lookup may be indexing an array through a
				// type parameter or a union. Its producers still carry the
				// element layout even if the receiver type hides it.
				const rows = byRoot.get(root);
				if (rows && rows.root !== value.root) {
					value.join(rows);
					changed = true;
				}
				for (const child of byParent.get(root)?.values() ?? []) {
					if (child.root !== value.root) {
						value.join(child);
						changed = true;
					}
				}
				if (root.open && !value.root.open) {
					value.root.open = true;
					changed = true;
				}
			}
			// A mixed array can supply both scalar records and nested
			// rows even if a type assertion obscures the scalar alternative.
			// Revisit projections when new producers or aliases appear.
			for (const [row, results] of shallow) {
				const root = row.root;
				const sources: Group[] = [];
				if (root.objects.length || root.open) sources.push(row);
				const nested = byRoot.get(root);
				if (nested) sources.push(nested);
				for (const [index, item] of byParent.get(root) ?? [])
					if (typeof index === 'number') sources.push(item);
				for (const result of results)
					for (const source of sources)
						if (result.root !== source.root) {
							result.join(source);
							changed = true;
						}
			}
			// After alias unification, include nested rows in the result.
			// Repeating to convergence safely covers arbitrary depths
			// without ever treating a scalar record as an iterable.
			for (const row of flattened) {
				const root = row.root;
				const nested = byRoot.get(root);
				if (nested && nested.root !== root) {
					row.join(nested);
					changed = true;
				}
				for (const [index, item] of byParent.get(root) ?? []) {
					if (typeof index === 'number' && row.root !== item.root) {
						row.join(item);
						changed = true;
					}
				}
			}
			if (!changed)
				for (const [dict, value] of indexed) {
					if (!dict.root.objects.length && !value.root.open) {
						value.root.open = true;
						changed = true;
					}
				}
			// Object.assign overwrites the target in place. Resolve aliases
			// first so joining a literal source cannot make a foreign receiver
			// appear local. Accessors can consume the values during the copy.
			if (!changed)
				for (const groups of copies) {
					const target = groups[0]!;
					// An array can carry named properties independently of indexed
					// elements. Reject copies affecting slots, length or built-in methods.
					const array = target.root.arrayLiteral;
					if (
						groups.some(
							(g, index) =>
								(!g.root.objects.length &&
									!(array && index === 0)) ||
								(index > 0 &&
									g.root.arrayLiteral &&
									g.root !== target.root) ||
								g.root.open ||
								g.root.objects.some(obj =>
									unsafeCopy(obj, array)
								)
						)
					) {
						for (const g of groups)
							if (!g.root.open) {
								g.root.open = true;
								changed = true;
							}
					} else {
						for (const source of groups.slice(1)) {
							if (array)
								for (const obj of source.root.objects)
									attached.add(obj);
							if (target.root !== source.root) {
								target.join(source);
								changed = true;
							}
						}
					}
				}
			// A write to an accessor can execute arbitrary code. If
			// no local object supplies the receiver, the value can also
			// escape through an external setter or a proxy.
			if (!changed)
				for (const [root, fields] of byParent) {
					if (root.open) continue;
					for (const write of root.reads) {
						if (!assigned.has(write)) continue;
						if (
							(!root.objects.length &&
								!(root.reactRef && write.text === 'current')) ||
							root.objects.some(obj =>
								obj.properties.some(
									p =>
										isSetAccessorDeclaration(p) &&
										(isIdentifier(p.name) ||
											isStringLiteral(p.name)) &&
										p.name.text === write.text
								)
							)
						) {
							const value = fields.get(write.text);
							if (value && !value.root.open) {
								value.root.open = true;
								changed = true;
							}
						}
					}
				}
			// A shared type alone does not prove that a call reaches the
			// stored function. Reject foreign, overwritten or ambiguous slots
			// and expose both sides of any unverified call.
			if (!changed && stored.size) {
				const unique = new Map<Group, Node | null>();
				for (const [fn, value] of stored)
					unique.set(value.root, unique.has(value.root) ? null : fn);
				const linked = new Set<Node>();
				const rejected = new Set<Node>();
				// Every possible receiver must supply the same function.
				// A writable slot or structurally compatible alternative
				// can instead call a foreign implementation.
				for (const [key, owner] of invocations) {
					const field = byParent.get(owner.root)?.get(key.text);
					const fn = field && unique.get(field.root);
					const candidate = directMethods.get(key);
					const root = owner.root;
					if (
						candidate &&
						candidate === fn &&
						!root.open &&
						!field?.root.open &&
						root.objects.length &&
						!root.reads.some(
							read => read.text === key.text && assigned.has(read)
						) &&
						root.objects.every(obj =>
							obj.properties.some(
								prop =>
									(isMethodDeclaration(prop) &&
										prop === fn &&
										isIdentifier(prop.name) &&
										prop.name.text === key.text) ||
									(isPropertyAssignment(prop) &&
										prop.initializer === fn &&
										isIdentifier(prop.name) &&
										prop.name.text === key.text) ||
									(isShorthandPropertyAssignment(prop) &&
										isIdentifier(prop.name) &&
										prop.name.text === key.text &&
										targets.get(prop.name) === fn)
							)
						)
					) {
						linked.add(candidate);
					} else {
						if (candidate) rejected.add(candidate);
						if (fn) rejected.add(fn);
					}
				}
				for (const [value, fn] of dispatch) {
					if (unique.get(value.root) === fn && !value.root.open)
						linked.add(fn);
					else {
						rejected.add(fn);
						const other = unique.get(value.root);
						if (other) rejected.add(other);
					}
				}
				// A second caller could supply a callback that observes
				// the original field names, even on a closed receiver.
				for (const [fn, sites] of qualified) {
					if (!qualifiedCallbacks.has(fn)) continue;
					for (const key of sites)
						if (
							aliasTargets.get(key) !== fn &&
							(directMethods.get(key) !== fn ||
								!invocations.has(key))
						)
							rejected.add(fn);
				}
				for (const [key, impl] of directMethods)
					if (
						qualifiedCallbacks.has(impl) &&
						(!isIdentifier(key) || !qualified.get(impl)?.has(key))
					)
						rejected.add(impl);
				for (const [, impl, key] of dispatch)
					if (
						qualifiedCallbacks.has(impl) &&
						(!isIdentifier(key) || !qualified.get(impl)?.has(key))
					)
						rejected.add(impl);
				for (const [fn, value] of stored) {
					if (attachedCalls.has(fn)) continue;
					const results = pendingProducers.get(fn);
					if (
						linked.has(fn) &&
						!rejected.has(fn) &&
						!value.root.open &&
						(!results ||
							[...results.keys()].every(
								key =>
									aliasTargets.get(key) === fn ||
									(directMethods.get(key) === fn &&
										invocations.has(key))
							))
					)
						continue;
					const sig = functions.get(fn)!;
					for (const part of [
						...sig.params,
						sig.result,
						...(results?.values() ?? []),
						...(qualifiedCallbacks.get(fn) ?? []),
					])
						if (!part.root.open) {
							part.root.open = true;
							changed = true;
						}
				}
			}
			// Wait for nested receiver aliases to settle before checking
			// dispatch. A missing implementation earlier can be temporary.
			if (!changed)
				for (const [key, g] of invocations) {
					const root = g.root;
					if (root.open) continue;
					const implementations = root.objects.map(obj =>
						independent(obj, key.text)
					);
					// Nullish slots can suppress a call, but cannot observe this.
					// Every other write must satisfy the same rule as an initializer.
					for (const write of root.reads) {
						if (!assigned.has(write) || write.text !== key.text)
							continue;
						const rhs = replacements.get(write);
						const value = rhs && unwrap(rhs);
						if (value && placeholder(value)) continue;
						implementations.push(
							!!value && forwardedMethod(write, value)
						);
					}
					if (
						!implementations.includes(true) ||
						implementations.includes(false) ||
						key.text in Object.prototype
					) {
						root.open = true;
						changed = true;
					}
				}
		}
	}
	const reserved = new Map<Group, Set<string>>();
	for (const [cell, eligible] of urlAliases) {
		const g = cell.root;
		const keep = reserved.get(g) ?? new Set<string>();
		for (const obj of g.objects)
			for (const p of obj.properties)
				if (
					!isSpreadAssignment(p) &&
					p.name &&
					(isIdentifier(p.name) || isStringLiteral(p.name)) &&
					!eligible.has(p.name.text)
				)
					keep.add(p.name.text);
		reserved.set(g, keep);
	}
	for (const [owner, keys] of bounded) {
		const names = reserved.get(owner.root) ?? new Set<string>();
		for (const key of keys) names.add(key);
		reserved.set(owner.root, names);
	}
	// Check unreferenced columns before typed rows reserve their layouts.
	// A read through an alias or an observed key rules out a write-only
	// transformation even if the type checker lost the original symbol.
	// An exported value or JSON input exposes nested objects even after
	// structural conversion has erased their original types. Follow aliases
	// only after the last merge so cycles are visited once.
	const observed = new Set<Group>();
	for (const value of externalValues) observed.add(value.root);
	for (const root of observed) {
		for (const child of byParent.get(root)?.values() ?? [])
			observed.add(child.root);
		const items = byRoot.get(root);
		if (items) observed.add(items.root);
	}
	for (const validate of storedHelpers) validate();
	function permitsRename(site: Key, unread: boolean) {
		if (fixedReads.has(site)) return false;
		if (
			!isPropertyAssignment(site.parent) &&
			!isShorthandPropertyAssignment(site.parent)
		)
			return !unread;
		const group = slots.get(site.parent.parent)?.root;
		if (group && observed.has(group)) return false;
		if (!unread) return true;
		return (
			!!group &&
			!group.open &&
			!group.keysObserved &&
			!group.reads.some(r => r.text === site.text) &&
			!reserved.get(group)?.has(site.text)
		);
	}
	// Passing a method to a closed helper does not itself inspect the
	// inferred name. Walk the formal's references in the same worklist as
	// the original reads, including any method saved for a later retry.
	let argumentUses: Map<Node, Identifier[]> | undefined;
	function localArgument(call: CallExpression, value: Node) {
		if (
			!remix ||
			!isIdentifier(call.expression) ||
			call.arguments.some(isSpreadElement)
		)
			return;
		const decl = targets.get(call.expression);
		if (
			!decl ||
			!isVariableDeclaration(decl) ||
			!(decl.parent.flags & NodeFlags.Const) ||
			!decl.initializer ||
			!isArrowFunction(decl.initializer) ||
			unsafe.has(decl.getSourceFile())
		)
			return;
		const index = call.arguments.findIndex(a => a === value);
		const param = decl.initializer.parameters[index];
		if (
			!param ||
			!isIdentifier(param.name) ||
			param.initializer ||
			param.dotDotDotToken ||
			!slots.has(param) ||
			exposed.has(param)
		)
			return;
		if (!argumentUses) {
			argumentUses = new Map();
			for (const [id, target] of targets) {
				if (target.kind !== SyntaxKind.Parameter) continue;
				const uses = argumentUses.get(target) ?? [];
				uses.push(id);
				argumentUses.set(target, uses);
			}
		}
		return argumentUses.get(param);
	}
	// Extracting a method into another literal keeps the original
	// function's inferred name. Follow the destination key to every
	// consumer before letting the source method change that name.
	// Work only in linked JavaScript. Require a local constructor and
	// concrete prototype implementation. Check every occurrence of the
	// destination name, including saved callbacks invoked with .call.
	// Keep receiver uses local. A collection can inspect a callback name
	// even if no code mentions its destination key (Object.values).
	function invokedSlot(value: Node) {
		const store = value.parent;
		if (
			mode !== 'linked' ||
			!isBinaryExpression(store) ||
			store.right !== value ||
			store.operatorToken.kind !== SyntaxKind.EqualsToken ||
			!isExpressionStatement(store.parent) ||
			!isPropertyAccessExpression(store.left) ||
			!isIdentifier(store.left.expression)
		)
			return false;
		const receiver = store.left.expression;
		const key = store.left.name.text;
		const file = store.getSourceFile();
		if (
			unsafe.has(file) ||
			quoted.has(key) ||
			key in Object.prototype ||
			key === 'then'
		)
			return false;
		function declaration(id: Identifier) {
			const parent = id.parent;
			const symbol = isShorthandPropertyAssignment(parent)
				? checker.getShorthandAssignmentValueSymbol(parent)
				: isExportSpecifier(parent)
					? checker.getExportSpecifierLocalTargetSymbol(parent)
					: checker.getSymbolAtLocation(id);
			const ds = symbol?.declarations;
			return ds?.length === 1 ? ds[0]?.resolve() : undefined;
		}
		const instance = declaration(receiver);
		if (
			!instance ||
			!isVariableDeclaration(instance) ||
			!instance.initializer ||
			!isNewExpression(instance.initializer) ||
			!isIdentifier(instance.initializer.expression) ||
			!isVariableStatement(instance.parent.parent) ||
			instance.parent.parent.modifiers?.length
		)
			return false;
		const def = declaration(instance.initializer.expression);
		const ctor = def && isVariableDeclaration(def) ? def.initializer : def;
		if (
			!ctor ||
			!def ||
			('modifiers' in def && !!def.modifiers) ||
			(isVariableDeclaration(def) &&
				(!isVariableStatement(def.parent.parent) ||
					!!def.parent.parent.modifiers?.length)) ||
			(!isClassDeclaration(ctor) && !isClassExpression(ctor)) ||
			ctor.getSourceFile() !== file
		)
			return false;
		if (
			ctor.heritageClauses ||
			ctor.members.some(
				m =>
					!isMethodDeclaration(m) ||
					!isIdentifier(m.name) ||
					m.modifiers?.length
			) ||
			/\b(?:this|eval)\b/.test(ctor.getText(file))
		)
			return false;
		let defined = false,
			called = false;
		for (const id of ids) {
			const p = id.parent;
			if (
				id.text === receiver.text &&
				id !== instance.name &&
				!(
					isPropertyAccessExpression(p) &&
					p.expression === id &&
					p.name.text === key
				) &&
				declaration(id) === instance
			)
				return false;
			if (
				id.text === instance.initializer.expression.text &&
				p !== def &&
				!(isNewExpression(p) && p.expression === id) &&
				declaration(id) === def
			)
				return false;
			if (id.text !== key) continue;
			if (isMethodDeclaration(p) && p.name === id) {
				if (p.parent === ctor && !p.modifiers?.length) defined = true;
				continue;
			}
			if (!isPropertyAccessExpression(p) || p.name !== id) return false;
			const use = p.parent;
			if (isCallExpression(use) && use.expression === p) {
				called = true;
				continue;
			}
			if (
				isBinaryExpression(use) &&
				use.left === p &&
				use.operatorToken.kind === SyntaxKind.EqualsToken &&
				isExpressionStatement(use.parent)
			)
				continue;
			if (
				!isVariableDeclaration(use) ||
				use.initializer !== p ||
				!isIdentifier(use.name) ||
				!isVariableStatement(use.parent.parent) ||
				use.parent.parent.modifiers?.length
			)
				return false;
			let used = false;
			for (const alias of ids) {
				if (
					alias === use.name ||
					alias.text !== use.name.text ||
					declaration(alias) !== use
				)
					continue;
				const access = alias.parent;
				if (
					!isPropertyAccessExpression(access) ||
					access.expression !== alias ||
					access.name.text !== 'call' ||
					!isCallExpression(access.parent) ||
					access.parent.expression !== access
				)
					return false;
				used = true;
			}
			if (!used) return false;
		}
		return defined && called;
	}
	function callOnly(site: Key) {
		const todo = new Set<Node>([site.parent]);
		for (const read of todo) {
			if (calledBindings.has(read) || consumed?.listener(read)) continue;
			const value = receiverOf(read);
			const use = value.parent;
			if (isCallExpression(use)) {
				if (use.expression === value) continue;
				const aliases = localArgument(use, value);
				if (!aliases?.length) return false;
				for (const ref of aliases) todo.add(ref);
				continue;
			}
			if (
				isVariableDeclaration(use) &&
				use.initializer === value &&
				isIdentifier(use.name) &&
				privateAlias?.(use)
			)
				continue;
			if (invokedSlot(value)) continue;
			if (!remix) return false;
			// A local reassignment can outlive the originating call. Only
			// discard plain writes whose expression result is unused.
			if (
				isBinaryExpression(use) &&
				use.right === value &&
				use.operatorToken.kind === SyntaxKind.EqualsToken &&
				use.parent.kind === SyntaxKind.ExpressionStatement &&
				isIdentifier(use.left)
			) {
				const decl = targets.get(use.left);
				if (
					!decl ||
					!isVariableDeclaration(decl) ||
					!(decl.parent.flags & NodeFlags.Let) ||
					!slots.has(decl) ||
					exposed.has(decl) ||
					unsafe.has(decl.getSourceFile()) ||
					!isVariableStatement(decl.parent.parent) ||
					decl.parent.parent.modifiers?.length
				)
					return false;
				for (const [id, d] of targets) {
					if (d !== decl) continue;
					const p = id.parent;
					if (
						isBinaryExpression(p) &&
						p.left === id &&
						p.operatorToken.kind === SyntaxKind.EqualsToken &&
						p.parent.kind === SyntaxKind.ExpressionStatement
					)
						continue;
					if (!isCallExpression(p) || p.expression !== id)
						return false;
				}
				continue;
			}
			if (observesIdentity(value)) continue;
			// Assigning a function preserves its inferred name. Follow every
			// subsequent use of the target property, ignoring plain writes.
			let destination: Group | undefined;
			let key: string;
			if (
				isPropertyAssignment(use) &&
				use.initializer === value &&
				isIdentifier(use.name) &&
				use.name.text !== '__proto__'
			) {
				destination = slots.get(use.parent)?.root;
				key = use.name.text;
			} else if (
				isBinaryExpression(use) &&
				use.right === value &&
				isPropertyAccessExpression(use.left)
			) {
				destination = transfers.get(use)?.root;
				key = use.left.name.text;
				if (
					!destination?.objects.length ||
					!destination.objects.every(obj =>
						obj.properties.some(
							p =>
								isPropertyAssignment(p) &&
								isIdentifier(p.name) &&
								p.name.text === key
						)
					)
				)
					return false;
			} else return false;
			if (
				!destination ||
				destination.open ||
				destination.keysObserved ||
				destination.valuesObserved ||
				observed.has(destination) ||
				reserved.get(destination)?.has(key)
			)
				return false;
			for (const next of destination.reads)
				if (next.text === key) {
					const parent = next.parent.parent;
					if (
						isBinaryExpression(parent) &&
						parent.left === next.parent &&
						transfers.has(parent)
					)
						continue;
					todo.add(next.parent);
				}
		}
		for (const read of todo) calledBindings.add(read);
		return true;
	}
	// The type checker may reject a proposed spelling. Reserve only the
	// names left after validation so local aliases can still be optimized.
	function allocate(fixed?: ReadonlyMap<Node, string>) {
		// Closure shares one record declaration across all instantiations.
		// The typed pass can rename a field consistently across that declaration.
		// A local group cannot pick a different spelling for just one signature.
		if (remix)
			for (const [node, slot] of slots) {
				if (
					!(
						isParameterDeclaration(node) ||
						isFunctionLikeDeclaration(node)
					) ||
					!node.type ||
					!isTypeReferenceNode(node.type)
				)
					continue;
				const group = slot.root;
				if (group.open || group.keysObserved || !group.objects.length)
					continue;
				const type = checker.getTypeAtLocation(node.type);
				if (!type.isTypeReference()) continue;
				const target = type.getTarget();
				if (
					!target.isClassOrInterface() ||
					!target.getTypeParameters().length
				)
					continue;
				const keys = reserved.get(group) ?? new Set<string>();
				for (const field of checker.getPropertiesOfType(target))
					keys.add(field.name);
				reserved.set(group, keys);
			}
		// Respect every validated spelling on both sides of the typed
		// rewrite. Other columns can still use the closed group layout.
		function occupied(g: Group) {
			const prior = reserved.get(g);
			if (!fixed?.size) return prior;
			const keep = new Set(prior);
			function reserve(id: Key) {
				const slot = fixed?.get(id);
				if (slot) {
					keep.add(slot);
					keep.add(id.text);
				}
			}
			for (const obj of g.objects)
				for (const prop of obj.properties)
					if (
						'name' in prop &&
						prop.name &&
						(isIdentifier(prop.name) || isStringLiteral(prop.name))
					)
						reserve(prop.name);
			for (const read of g.reads) reserve(read);
			return keep;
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
				(g.reads.length || (remix && !observed.has(g)))
			) {
				layouts.set(
					g,
					layout(
						g,
						names,
						remix,
						callOnly,
						occupied(g),
						remix && !observed.has(g),
						identities
					)
				);
			}
		}
		// A computed key may resolve to a projected element without a
		// separate allocation slot. The following field read still identifies
		// its producer, including every other renamed field in the same row.
		const readRows = new Map<Node, Group>();
		for (const row of layouts.keys())
			for (const key of row.reads) {
				const access = key.parent;
				if (
					isPropertyAccessExpression(access) &&
					access.name === key &&
					isElementAccessExpression(access.expression)
				)
					readRows.set(access.expression, row);
			}
		const resultNames = new Map<Group, Map<string, string>>();
		const wrapperSlots = new Map<Node, Group>();
		for (const [row, fn] of inactiveRows) {
			const output = functions.get(fn)?.result;
			if (
				!output ||
				!row.properties.every(
					p =>
						(isMethodDeclaration(p) ||
							isGetAccessorDeclaration(p)) &&
						isIdentifier(p.name) &&
						!fixed?.has(p.name) &&
						!names.has(p.name)
				)
			)
				continue;
			const occupied = new Set<string>();
			for (const p of row.properties)
				if (
					(isMethodDeclaration(p) || isGetAccessorDeclaration(p)) &&
					isIdentifier(p.name)
				)
					occupied.add(p.name.text);
			const edits = new Map<string, string>();
			for (const p of row.properties) {
				if (
					!(isMethodDeclaration(p) || isGetAccessorDeclaration(p)) ||
					!isIdentifier(p.name) ||
					p.name.text in Object.prototype ||
					p.name.text === 'then'
				)
					continue;
				const slot = propertySlot(
					p.name.text,
					occupied,
					[p.name],
					true,
					identities
				);
				if (!slot) continue;
				names.set(p.name, slot);
				occupied.add(slot);
				edits.set(p.name.text, slot);
			}
			resultNames.set(output, edits);
			const arrow = inactiveArrows.get(row);
			if (arrow) {
				const slot = new Group();
				wrapperSlots.set(arrow, slot);
				resultNames.set(slot, edits);
			}
		}
		for (const [obj, used] of unreadRows) {
			const result = formResults.get(obj);
			const edits = new Map<string, string>();
			const occupied = new Set(used);
			if (
				!obj.properties.every(p => {
					if (
						!isPropertyAssignment(p) ||
						!isIdentifier(p.name) ||
						p.name.text === '__proto__' ||
						fixed?.has(p.name) ||
						names.has(p.name)
					)
						return false;
					occupied.add(p.name.text);
					return true;
				})
			)
				continue;
			for (const p of obj.properties) {
				if (
					!isPropertyAssignment(p) ||
					!isIdentifier(p.name) ||
					used.has(p.name.text) ||
					p.name.text in Object.prototype ||
					!(
						result ||
						isNumericLiteral(p.initializer) ||
						isStringLiteral(unwrap(p.initializer)) ||
						p.initializer.kind === SyntaxKind.FalseKeyword ||
						p.initializer.kind === SyntaxKind.TrueKeyword
					)
				)
					continue;
				const slot = propertySlot(
					p.name.text,
					occupied,
					[p.name],
					true,
					identities
				);
				if (slot) {
					names.set(p.name, slot);
					if (result) {
						edits.set(p.name.text, slot);
						resultNames.set(result, edits);
					}
					occupied.add(slot);
				}
			}
		}

		for (const table of helperTables) {
			if (
				[...table.values()].some(sites =>
					sites.some(site => names.has(site) || fixed?.has(site))
				)
			)
				continue;
			const occupied = new Set([
				...table.keys(),
				...Object.getOwnPropertyNames(Function.prototype),
				...Object.getOwnPropertyNames(Object.prototype),
				'prototype',
			]);
			for (const [key, sites] of table) {
				// The helper may have been copied to another private object.
				// Check the final consumer of each copy before changing its name.
				if (sites.length < 2 || !sites.slice(1).every(callOnly))
					continue;
				const slot = propertySlot(
					key,
					occupied,
					sites,
					true,
					identities
				);
				if (!slot) continue;
				occupied.add(slot);
				for (const site of sites) names.set(site, slot);
			}
		}
		// A destructuring parameter consumes selected attributes before
		// forwarding the rest. Model just those keys across every JSX caller.
		// Keep the names of the forwarded attributes, including optional ones.
		function literalAttributes(fn: Node) {
			if (
				!isFunctionDeclaration(fn) ||
				!fn.name ||
				!fn.body ||
				fn.parameters.length !== 1 ||
				fn.typeParameters?.length ||
				fn.modifiers?.some(m => m.kind !== SyntaxKind.ExportKeyword)
			)
				return;
			const source = fn.getSourceFile(),
				param = fn.parameters[0]!;
			if (
				!param.type ||
				param.initializer ||
				!isObjectBindingPattern(param.name) ||
				!param.name.elements.some(e => e.dotDotDotToken) ||
				opaque.has(source) ||
				unsafe.has(source) ||
				consumed?.namespaceCopies.has(source) ||
				!consumed?.automatic.has(source) ||
				/\barguments\b/.test(fn.body.getText(source)) ||
				routeExport(fn.name.text, checker, fn)
			)
				return;
			const symbol = checker.getSymbolAtLocation(fn.name);
			if (!symbol || symbol.declarations?.length !== 1) return;
			const columns = new Map<string, Identifier[]>(),
				reserved = new Set([
					'key',
					'ref',
					'children',
					'__self',
					'__source',
					'__proto__',
				]);
			const row = checker.getTypeAtLocation(param.type);
			if (checker.getIndexInfosOfType(row).length) return;
			for (const p of checker.getPropertiesOfType(row))
				reserved.add(p.name);
			for (const el of param.name.elements) {
				if (!isBindingElement(el) || !el.name || !isIdentifier(el.name))
					return;
				if (el.dotDotDotToken) continue;
				const key = el.propertyName ?? el.name;
				if (
					!isIdentifier(key) ||
					el.initializer ||
					fixed?.has(key) ||
					names.has(key)
				)
					return;
				if (
					!/^(key|ref|children|__self|__source|__proto__)$/.test(
						key.text
					) &&
					!(key.text in Object.prototype)
				)
					columns.set(key.text, [key]);
			}
			if (consumed?.selections.get(source)?.has('default')) return;
			const aliases = new Set([
				fn.name.text,
				...(defaultNames.get(fn) ?? []),
			]);
			const restInputs: Set<string>[] = [];
			let literal = false;
			for (const alias of aliases)
				for (const id of attributeRefs.get(alias) ?? []) {
					if (id === fn.name) continue;
					const p = id.parent;
					let ref = isShorthandPropertyAssignment(p)
						? checker.getShorthandAssignmentValueSymbol(p)
						: isExportSpecifier(p)
							? checker.getExportSpecifierLocalTargetSymbol(p)
							: checker.getSymbolAtLocation(id);
					if (ref && ref.flags & SymbolFlags.Alias)
						ref = checker.getAliasedSymbol(ref);
					if (ref !== symbol) continue;
					if (isImportSpecifier(p)) {
						aliases.add(p.name.text);
						continue;
					}
					if (p.kind === SyntaxKind.ImportClause) continue;
					if (
						p.kind === SyntaxKind.ExportAssignment &&
						id.getSourceFile() === source &&
						consumed?.defaultImports.has(source)
					)
						continue;
					const expr =
						isPropertyAccessExpression(p) && p.name === id ? p : id;
					const tag = expr.parent;
					if (isJsxClosingElement(tag) && tag.tagName === expr)
						continue;
					if (
						!(
							isJsxSelfClosingElement(tag) ||
							isJsxOpeningElement(tag)
						) ||
						tag.tagName !== expr ||
						!consumed?.automatic.has(id.getSourceFile()) ||
						unsafe.has(id.getSourceFile())
					)
						return;
					for (const attr of tag.attributes.properties) {
						if (isJsxAttribute(attr) && isIdentifier(attr.name)) {
							reserved.add(attr.name.text);
							columns.get(attr.name.text)?.push(attr.name);
							continue;
						}
						if (
							!isJsxSpreadAttribute(attr) ||
							!isObjectLiteralExpression(attr.expression)
						)
							return;
						for (const m of attr.expression.properties) {
							if (
								isShorthandPropertyAssignment(m) &&
								isIdentifier(m.name)
							) {
								literal = true;
								reserved.add(m.name.text);
								columns.get(m.name.text)?.push(m.name);
								continue;
							}
							if (
								!isSpreadAssignment(m) ||
								!isIdentifier(m.expression)
							)
								return;
							const decl = checker
								.getSymbolAtLocation(m.expression)
								?.declarations?.[0]?.resolve();
							if (
								!decl ||
								!isBindingElement(decl) ||
								!decl.dotDotDotToken ||
								!isObjectBindingPattern(decl.parent) ||
								decl.parent.parent.kind !== SyntaxKind.Parameter
							)
								return;
							const dropped = new Set<string>();
							for (const entry of decl.parent.elements) {
								if (
									!isBindingElement(entry) ||
									entry.dotDotDotToken
								)
									continue;
								const name = entry.propertyName ?? entry.name;
								if (name && isIdentifier(name))
									dropped.add(name.text);
							}
							restInputs.push(dropped);
							if (
								!decl.name ||
								!isIdentifier(decl.name) ||
								attributeRefs
									.get(m.expression.text)
									?.some(n => {
										if (
											n === m.expression ||
											n === decl.name
										)
											return false;
										const sym =
											isShorthandPropertyAssignment(
												n.parent
											)
												? checker.getShorthandAssignmentValueSymbol(
														n.parent
													)
												: checker.getSymbolAtLocation(
														n
													);
										return sym?.declarations?.some(
											d => d.resolve() === decl
										);
									})
							)
								return;
							const rest = checker.getTypeAtLocation(
								m.expression
							);
							if (
								!(rest.flags & TypeFlags.Object) ||
								checker.getIndexInfosOfType(rest).length
							)
								return;
							for (const prop of checker.getPropertiesOfType(
								rest
							)) {
								reserved.add(prop.name);
								columns.delete(prop.name);
							}
						}
					}
				}
			if (!literal) return;
			const slot = functions.get(fn)?.params[0];
			if (!slot || resultNames.has(slot) || layouts.has(slot.root))
				return;
			const edits = new Map<string, string>();
			for (const [key, sites] of columns) {
				if (
					sites.length < 2 ||
					restInputs.some(set => !set.has(key)) ||
					sites.some(k => names.has(k) || fixed?.has(k))
				)
					continue;
				const slot = propertySlot(
					key,
					reserved,
					sites,
					true,
					identities
				);
				if (!slot) continue;
				reserved.add(slot);
				edits.set(key, slot);
				for (const k of sites) names.set(k, slot);
			}
			if (edits.size) resultNames.set(slot, edits);
		}
		const defaultNames = new Map<Node, Set<string>>();
		const attributeRefs = new Map<string, Identifier[]>();
		if (remix && consumed) {
			const views = new Set<Node>();
			for (const id of ids) {
				const list = attributeRefs.get(id.text) ?? [];
				list.push(id);
				attributeRefs.set(id.text, list);
				const p = id.parent;
				if (p.kind === SyntaxKind.ImportClause) continue;
				if (
					!isShorthandPropertyAssignment(p) ||
					!isObjectLiteralExpression(p.parent) ||
					!isJsxSpreadAttribute(p.parent.parent)
				)
					continue;
				const tag = p.parent.parent.parent.parent;
				if (!isJsxOpeningElement(tag) && !isJsxSelfClosingElement(tag))
					continue;
				let ref = checker.getSymbolAtLocation(
					isPropertyAccessExpression(tag.tagName)
						? tag.tagName.name
						: tag.tagName
				);
				if (ref && ref.flags & SymbolFlags.Alias)
					ref = checker.getAliasedSymbol(ref);
				const view = ref?.declarations?.[0]?.resolve();
				if (view) views.add(view);
			}
			for (const [name, list] of attributeRefs)
				for (const id of list) {
					if (id.parent.kind !== SyntaxKind.ImportClause) continue;
					const ref = checker.getSymbolAtLocation(id);
					const fn =
						ref && ref.flags & SymbolFlags.Alias
							? checker
									.getAliasedSymbol(ref)
									.declarations?.[0]?.resolve()
							: undefined;
					if (
						!fn ||
						!views.has(fn) ||
						!isFunctionDeclaration(fn) ||
						!fn.name ||
						fn.name.text === name
					)
						continue;
					const refs = defaultNames.get(fn) ?? new Set<string>();
					refs.add(name);
					defaultNames.set(fn, refs);
				}
			for (const view of views) literalAttributes(view);
		}
		// npm is compiled as one program. Keep original keys on closed
		// records and describe those exact keys in Closure's JSDoc.
		if (mode === 'npm') {
			for (const key of names.keys()) names.set(key, key.text);
			for (const mapping of [
				...layouts.values(),
				...resultNames.values(),
			])
				for (const key of mapping.keys()) mapping.set(key, key);
		}
		// Dispatch and callback annotations must see the same producer.
		const implementations = new Map<Group, Signature | undefined>();
		for (const [fn, slot] of stored) {
			const root = slot.root;
			if (!root.open)
				implementations.set(
					root,
					implementations.has(root) ? undefined : functions.get(fn)
				);
		}
		// Resolve lazily so recursive record types need no eager expansion.
		function describe(
			g: Group | undefined,
			callback?: Signature
		): RecordLayout | undefined {
			if (!g) return;
			const root = g.root;
			callback ??= returnedCallbacks.get(g) ?? implementations.get(root);
			return {
				names: resultNames.get(g) ?? layouts.get(root),
				member: key => describe(byParent.get(root)?.get(key)),
				element: () => describe(byRoot.get(root)),
				fulfilled: () => describe(fulfilled.get(g)),
				mapArgument: i =>
					describe(
						byParent.get(root)?.get(i === 0 ? mapKey : mapValue)
					),
				argument: i => describe(callback?.params[i]),
				result: () => describe(callback?.result),
			};
		}
		return {
			names,
			nominal: (
				source: SourceFile,
				overlaps: (node: Node) => boolean,
				projection?: NominalProjection
			) =>
				nominalRecords(
					source,
					layouts,
					names,
					mode === 'linked',
					overlaps,
					projection
				),
			fields: (node: Node) => {
				const slot =
					wrapperSlots.get(node) ??
					readRows.get(node) ??
					slots.get(node);
				if (!isParameterDeclaration(node)) return describe(slot);
				const callback = functions.get(node);
				if (!isObjectBindingPattern(node.name))
					return describe(slot, callback);
				// Binding keys may have been allocated by the typed pass even
				// when this parameter has no record group of its own.
				const fields = new Map<string, string>();
				for (const element of node.name.elements) {
					const key = element.propertyName ?? element.name;
					if (!key || !(isIdentifier(key) || isStringLiteral(key)))
						continue;
					const name = fixed?.get(key) ?? names.get(key);
					if (name) fields.set(key.text, name);
				}
				if (!fields.size) return describe(slot, callback);
				const layout = describe(slot ?? new Group(), callback)!;
				return {
					...layout,
					names: new Map([...(layout.names ?? []), ...fields]),
				};
			},
		};
	}
	return { permitsRename, allocate, externalInputs };
}

type NominalProjection = {
	keys: Map<Map<string, string>, Set<string>>;
	type(node: ObjectLiteralExpression, key: string): string;
};

// Closure can reuse a name across unrelated nominal types. A @record
// would instead allow structural subtyping between these same objects.
// Cast literals and receivers without constructing an instance or changing
// any prototypes. Only use nominal identities within one compilation unit.
function nominalRecords(
	source: SourceFile,
	layouts: Map<Group, Map<string, string>>,
	names: Map<Key, string>,
	linked: boolean,
	overlaps: (node: Node) => boolean,
	projection?: NominalProjection
) {
	const edits: { start: number; end: number; name: string }[] = [];
	if (source.text.includes('__ccRow$') || source.text.includes('__ccField$'))
		return edits;
	let serial = 0;
	function insert(start: number, name: string) {
		edits.push({ start, end: start, name });
	}
	for (const [group, mapping] of layouts) {
		if (
			!mapping.size ||
			!group.objects.length ||
			group.arrayLiteral ||
			group.primitives ||
			group.objects[0]!.getSourceFile() !== source
		)
			continue;
		const sites = new Set<Key>();
		const receivers = new Set<Node>();
		let valid = true;
		for (const literal of group.objects) {
			if (literal.getSourceFile() !== source || overlaps(literal)) {
				valid = false;
				break;
			}
			receivers.add(literal);
			for (const prop of literal.properties) {
				if (!isPropertyAssignment(prop) || !isIdentifier(prop.name)) {
					valid = false;
					break;
				}
				if (mapping.has(prop.name.text)) sites.add(prop.name);
			}
		}
		if (!valid) continue;
		for (const read of group.reads) {
			if (!mapping.has(read.text)) continue;
			const access = read.parent;
			if (
				read.getSourceFile() !== source ||
				!isPropertyAccessExpression(access) ||
				access.name !== read ||
				!isIdentifier(access.expression) ||
				overlaps(access)
			) {
				valid = false;
				break;
			}
			sites.add(read);
			receivers.add(access.expression);
		}
		if (
			!valid ||
			!sites.size ||
			[...sites].some(site => names.get(site) !== mapping.get(site.text))
		)
			continue;
		const type = '__ccRow$' + serial++;
		// Keep one nominal identity per layout while each literal supplies
		// its own property types to propType transformations.
		const slots = new Map<string, string>();
		for (const key of projection?.keys.get(mapping) ?? [])
			slots.set(key, 'Field' + slots.size);
		const templates = slots.size
			? ' @template ' + [...slots.values()].join(', ')
			: '';
		let declaration =
			';/** @constructor @struct' +
			templates +
			' */ function ' +
			type +
			'(){}';
		for (const key of mapping.keys()) {
			// A linked vendor may expose the same spelling. Keep the domain
			// separate from externs but leave the final spelling to Closure.
			const field = linked ? '__ccField$' + key : key;
			mapping.set(key, field);
			declaration +=
				'/** @type {' +
				(slots.get(key) ?? '?') +
				'} */ ' +
				type +
				'.prototype.' +
				field +
				';';
		}
		for (const site of sites) names.set(site, mapping.get(site.text)!);
		for (const node of receivers) {
			const optional =
				isPropertyAccessExpression(node.parent) &&
				!!node.parent.questionDotToken;
			const args =
				projection && slots.size && isObjectLiteralExpression(node)
					? [...slots.keys()].map(key => projection.type(node, key))
					: undefined;
			insert(
				node.getStart(source),
				(optional ? '(' : '') +
					'/** @type {!' +
					type +
					(args ? '<' + args.join(', ') + '>' : '') +
					'} */ ('
			);
			insert(node.end, optional ? '))' : ')');
		}
		insert(source.end, '\n' + declaration);
	}
	return edits;
}

// Once Vite links a chunk we also have implementations for bundled
// dependencies. Analyze this actual JS, never a package's declaration stubs.
// Cross-chunk calls stay opaque here. Their names were fixed before linking.
export function linkedRecords(code: string, nominal = false) {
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
		const records = recordGraph(
			[source],
			project.checker,
			undefined,
			'linked'
		).allocate();
		const { names, fields } = records;
		const casts = nominal ? records.nominal(source, () => false) : [];
		// The linker keeps Closure annotations. Use each declaration's own
		// layout so two unrelated return records can share a field spelling.
		function annotate(type: Node, layout: RecordLayout) {
			if (isJSDocTypeExpression(type) || isJSDocOptionalType(type))
				annotate(type.type, layout);
			else if (isUnionTypeNode(type))
				for (const part of type.types) annotate(part, layout);
			else if (isTypeLiteralNode(type))
				for (const field of type.members) {
					if (
						!isPropertySignatureDeclaration(field) ||
						!isIdentifier(field.name)
					)
						continue;
					const slot = layout.names?.get(field.name.text);
					if (slot) names.set(field.name, slot);
				}
		}
		function docs(n: Node) {
			if (n.jsDoc && isFunctionLikeDeclaration(n))
				for (const doc of n.jsDoc)
					for (const tag of doc.tags ?? []) {
						if (!isJSDocReturnTag(tag) && !isJSDocParameterTag(tag))
							continue;
						if (!tag.typeExpression) continue;
						const parameter = isJSDocParameterTag(tag)
							? tag.name
							: undefined;
						const owner = parameter
							? n.parameters.find(
									p =>
										isIdentifier(p.name) &&
										isIdentifier(parameter) &&
										p.name.text === parameter.text
								)
							: n;
						const layout = owner && fields(owner);
						if (layout?.names?.size)
							annotate(tag.typeExpression, layout);
					}
			n.forEachChild(docs);
		}
		if (names.size && code.includes('/**')) docs(source);
		return casts.concat(
			Array.from(names, ([node, name]) => ({
				start: node.getStart(source),
				end: node.end,
				name:
					nominal && name.startsWith('__tscc$')
						? '__ccField$' + node.text
						: name,
			}))
		);
	} finally {
		api.close();
	}
}
