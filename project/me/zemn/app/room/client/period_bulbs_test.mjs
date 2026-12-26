// Guard new and lazily mounted rooms as well as the initial study scene.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript5';

const directory = new URL('./', import.meta.url);
// These scene lights represent daylight, flames, reflected light or the
// offscreen catalogue photographer. Each exception matches one construction.
const otherSources = new Set([
	'hearth.ts:candlelight', 'grate-fire.ts:glow', 'grate-fire.ts:hearthGlow', 'grate-fire.ts:spill',
	'observatory.ts:aperture', 'reading-lights.ts:bounce',
	'room.ts:skyLight', 'room.ts:sun', 'window-weather.ts:light',
	'garden.ts:gardenSun', 'garden.ts:probeSun', 'garden.ts:probeSky',
	'furniture-plates.ts:HemisphereLight', 'furniture-plates.ts:key',
]);
const lightTypes = new Set(['PointLight','SpotLight','AmbientLight','HemisphereLight','RectAreaLight','DirectionalLight']);

function auditSource(file, text, exceptions) {
	const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
	const names = new Map();
	const namespaces = new Set();
	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== 'three') continue;
		const bindings = statement.importClause?.namedBindings;
		if (!bindings) continue;
		if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
		else for (const item of bindings.elements) names.set(item.name.text, (item.propertyName ?? item.name).text);
	}
	function visit(node) {
		if (ts.isNewExpression(node)) {
			const ctor = node.expression;
			const type = ts.isIdentifier(ctor) ? names.get(ctor.text) :
				ts.isPropertyAccessExpression(ctor) && namespaces.has(ctor.expression.getText(source)) ? ctor.name.text : undefined;
			if (lightTypes.has(type)) {
				const id = file + ':' + (ts.isVariableDeclaration(node.parent) ? node.parent.name.getText(source) : type);
				if (!exceptions.delete(id)) {
					assert.match(node.arguments?.[1]?.getText(source) ?? '', /^electricFittings\.\w+\.intensity$/, id + ' must select a period electric fitting');
				}
			}
		}
		ts.forEachChild(node, visit);
	}
	visit(source);
}

for (const file of readdirSync(directory).filter(name => name.endsWith('.ts') && !name.endsWith('.d.ts') && !name.endsWith('_test.ts'))) {
	auditSource(file, readFileSync(new URL(file, directory), 'utf8'), otherSources);
}
assert.deepEqual([...otherSources], [], 'Update the inventory when a non-electric light is removed');

// Exercise the failure path even when every installed fixture is correct.
for (const statement of [
	"import * as T from 'three'; const lamp = new T.PointLight(0xffffff, 5.2);",
	"import {SpotLight as Lamp} from 'three'; const lamp = new Lamp();",
]) {
	assert.throws(() => auditSource('new-room.ts', statement, new Set()), /must select a period electric fitting/);
}
