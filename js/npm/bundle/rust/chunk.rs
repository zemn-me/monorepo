//! Adapt a linked Rolldown chunk to Closure without moving any module
//! initializers across client, server or dynamic import boundaries.
use super::*;
use std::process::{Command, Stdio};
use swc_ecma_ast::ArrowFunctionBody;

const BRIDGE: &str = "__remixPublish";

#[derive(Default)]
struct Boundary {
    imports: String,
    exports: Vec<(String, String)>,
    externs: String,
}

impl Boundary {
    fn prepare(&mut self, mut code: String) -> Result<String> {
        if code.contains(BRIDGE) {
            return Err("Reserved Closure bridge name in chunk".into());
        }
        for item in parse(&code)?.body.into_iter().rev() {
            let ModuleItem::ModuleDecl(decl) = item else {
                continue;
            };
            let (span, passthrough) = match decl {
                ModuleDecl::Import(i) => {
                    for binding in i.specifiers {
                        self.externs
                            .push_str(&format!("var {};\n", binding.local().sym));
                    }
                    (i.span, true)
                }
                ModuleDecl::ExportNamed(e) if e.src.is_some() => (e.span, true),
                ModuleDecl::ExportAll(e) => (e.span, true),
                ModuleDecl::ExportNamed(e) => {
                    for spec in e.specifiers {
                        let ExportSpecifier::Named(n) = spec else {
                            return Err("Unexpected local export".into());
                        };
                        let local = export_name(&n.orig)?;
                        let exported = n
                            .exported
                            .as_ref()
                            .map(export_name)
                            .transpose()?
                            .unwrap_or_else(|| local.clone());
                        self.exports.push((local, exported));
                    }
                    (e.span, false)
                }
                _ => return Err("Expected linked ESM export lists from Rolldown".into()),
            };
            let span = range(span);
            let text = &code[span.clone()];
            if passthrough {
                self.imports.insert_str(0, &format!("{text}\n"));
            }
            // The next map in Vite's chain addresses the original UTF-16 columns.
            let blank: String = text
                .encode_utf16()
                .map(|c| if c == 10 { '\n' } else { ' ' })
                .collect();
            code.replace_range(span, &blank);
        }
        self.publish(&mut code, BRIDGE);
        code.push_str("\nexport {};");
        Ok(code)
    }

    // A getter keeps mutable exports live until their renamed identifiers
    // can be recovered. Graph facades may publish only string literals, so
    // add a numeric tail to prevent Closure's array-to-string split rewrite.
    fn publish(&mut self, code: &mut String, bridge: &str) {
        if self.exports.is_empty() {
            return;
        }
        self.externs.push_str(&format!("var {bridge};\n"));
        let mut names = self
            .exports
            .iter()
            .map(|(name, _)| name.as_str())
            .collect::<Vec<_>>();
        if bridge != BRIDGE {
            names.push("0");
        }
        code.push_str(&format!("\n{bridge}=()=>[{}];", names.join(",")));
    }

    fn restore(&self, mut code: String, bridge: &str) -> Result<String> {
        if self.exports.is_empty() {
            return Ok(code);
        }
        let pos = code
            .rfind(&format!("{bridge}="))
            .ok_or("Closure dropped the ESM bridge")?;
        let parsed = parse(&code[pos..])?;
        let Some(ModuleItem::Stmt(Stmt::Expr(stmt))) = parsed.body.first() else {
            return Err("Missing publication".into());
        };
        let Some((_, _, Expr::Arrow(getter))) = assignment(&stmt.expr) else {
            return Err("Unexpected publication".into());
        };
        let ArrowFunctionBody::Expr(expr) = &*getter.body else {
            return Err("Invalid getter".into());
        };
        let Expr::Array(array) = &**expr else {
            return Err("Expected export array".into());
        };
        if array.elems.len() != self.exports.len() + usize::from(bridge != BRIDGE) {
            return Err("Changed export count".into());
        }
        let mut aliases = Vec::new();
        let mut constants = String::new();
        for (i, (element, export)) in array.elems.iter().zip(&self.exports).enumerate().rev() {
            let element = element.as_ref().ok_or("Missing export")?;
            let local = if let Expr::Ident(id) = &*element.expr {
                let span = range(id.span);
                // Re-export the live identifier directly. Never read it early
                // when materialising other exports in a cyclic dependency.
                code.replace_range(
                    pos + span.start..pos + span.end,
                    &format!("{:width$}", 0, width = id.sym.encode_utf16().count()),
                );
                id.sym.to_string()
            } else {
                let name = format!("{bridge}{i}");
                constants.push_str(&format!("const {name}={bridge}Values[{i}];"));
                name
            };
            aliases.push(format!("{local} as {}", export.1));
        }
        if constants.is_empty() && (pos == 0 || code[..pos].ends_with([';', '}', '\n'])) {
            // When Closure retained every binding there is no runtime bridge.
            let end = pos + range(stmt.span).end;
            code.replace_range(pos..end, "");
        } else {
            code.push_str(&format!("\nvar {bridge};"));
        }
        if !constants.is_empty() {
            code.push_str(&format!("const {bridge}Values={bridge}();{constants}"));
        }
        code.push_str(&format!("export {{{}}};", aliases.join(",")));
        Ok(code)
    }
}

fn reserve_properties(externs: &mut String, request: &Value) -> Result<()> {
    for p in list(&request["properties"])? {
        let p = string(p)?;
        if identifier(p) {
            externs.push_str(&format!("Object.prototype.{p};\n"));
        }
    }
    Ok(())
}

// Closure's property map is per compilation. Ask the same binary to name
// the shared record slots once so independently compiled routes agree.
// An exported reader makes every property observable to ADVANCED.
pub(super) fn properties(compiler: &Path, dir: &Path) -> Result<()> {
    let request: Value = serde_json::from_reader(std::io::stdin().lock())?;
    let mut externs = String::new();
    reserve_properties(&mut externs, &request)?;
    let previous: BTreeMap<String, String> = serde_json::from_value(request["previous"].clone())?;
    let mut reads = Vec::new();
    for item in list(&request["slots"])? {
        let slot = string(item)?;
        if !identifier(slot) {
            return Err("Invalid property identity".into());
        }
        reads.push(format!("record.{slot}"));
    }
    // A public field with the same name stays quoted, and must not
    // accidentally become the output spelling of another private field.
    if let Some(keys) = request.get("quoted") {
        for item in list(keys)? {
            reads.push(format!("record[{item}]"));
        }
    }
    let src = format!(
        "window['__slotReader']=function(record){{return [{}]}};",
        reads.join(",")
    );
    compile(
        compiler,
        dir,
        &externs,
        vec![json!({"path":"slots.js","src":src})],
        &[],
        Some(&previous),
    )?;
    // The built-in externs can reserve a spelling even when no user extern
    // mentions it. Return the actual subset so the linker can isolate those
    // particular keys and request a complete map.
    let map = report(dir)?;
    serde_json::to_writer(std::io::stdout().lock(), &map)?;
    Ok(())
}

fn report(dir: &Path) -> Result<BTreeMap<String, String>> {
    let mut map = BTreeMap::new();
    for line in fs::read_to_string(dir.join("renames"))?.lines() {
        let (from, to) = line.split_once(':').ok_or("Bad Closure property report")?;
        map.insert(from.to_owned(), to.to_owned());
    }
    Ok(map)
}

// The input map is a preference. A chunk can reject a name after
// folding a quoted property. Withhold that output and report the names
// that need a new assignment across the whole bundle.
fn conflicts(shared: &BTreeMap<String, String>, actual: &BTreeMap<String, String>) -> Vec<String> {
    actual
        .iter()
        .filter_map(|(slot, name)| {
            shared
                .get(slot)
                .filter(|expected| *expected != name)
                .cloned()
        })
        .collect()
}

pub(super) fn run(compiler: &Path, dir: &Path) -> Result<()> {
    let mut request: Value = serde_json::from_reader(std::io::stdin().lock())?;
    let mut boundary = Boundary::default();
    let Value::String(code) = request["code"].take() else {
        return Err("Missing chunk".into());
    };
    let src = boundary.prepare(code)?;
    reserve_properties(&mut boundary.externs, &request)?;
    let shared: BTreeMap<String, String> = match request.get("shared") {
        Some(map) => serde_json::from_value(map.clone())?,
        None => BTreeMap::new(),
    };
    let mut outputs = compile(
        compiler,
        dir,
        &boundary.externs,
        vec![json!({"path":"chunk.js","src":src})],
        &[],
        Some(&shared),
    )?;
    let actual = report(dir)?;
    let rejected = conflicts(&shared, &actual);
    if !rejected.is_empty() {
        serde_json::to_writer(std::io::stdout().lock(), &json!({"rejected": rejected}))?;
        return Ok(());
    }
    let [output] = outputs.as_mut_slice() else {
        return Err("Expected one chunk".into());
    };
    let Value::String(src) = output["src"].take() else {
        return Err("Missing compiled chunk".into());
    };
    let code = boundary.restore(src, BRIDGE)?;
    let mut map: Value = serde_json::from_str(string(&output["source_map"])?)?;
    map["mappings"] =
        Value::String(";".repeat(boundary.imports.lines().count()) + string(&map["mappings"])?);
    serde_json::to_writer(
        std::io::stdout().lock(),
        &json!({"code":boundary.imports+&code, "map":map, "assigned":actual}),
    )?;
    Ok(())
}

fn compile(
    compiler: &Path,
    dir: &Path,
    declarations: &str,
    inputs: Vec<Value>,
    chunks: &[String],
    shared: Option<&BTreeMap<String, String>>,
) -> Result<Vec<Value>> {
    let externs = dir.join("externs.js");
    fs::write(&externs, declarations.as_bytes())?;
    let mut command = Command::new(compiler);
    if chunks.is_empty() {
        command
            .arg("--property_renaming_report")
            .arg(dir.join("renames"));
    }
    if let Some(names) = shared.filter(|m| !m.is_empty()) {
        let path = dir.join("shared");
        let mut file = File::create(&path)?;
        for (slot, name) in names {
            if !identifier(slot) || !identifier(name) {
                return Err("Invalid property map".into());
            }
            writeln!(file, "{slot}:{name}")?;
        }
        command.arg("--property_map_input_file").arg(path);
    }
    let mut child = command
        .args(chunks)
        .args([
            "--compilation_level=ADVANCED",
            "--use_types_for_optimization=true",
            "--language_out=ECMASCRIPT_NEXT",
            "--chunk_output_type=ES_MODULES",
            // Dynamic import URLs are Rolldown hash placeholders resolved after this hook.
            "--jscomp_off=moduleLoad",
            // Runtime globals (including Node and WebXR) vary by environment.
            // TypeScript has already checked these against the target's declarations.
            "--jscomp_off=undefinedVars",
            // Avoid copying entire generated vendor lines into every warning.
            "--warning_level=QUIET",
            "--rewrite_polyfills=false",
            "--json_streams=BOTH",
            "--create_source_map=%outname%.map",
            "--externs",
        ])
        .arg(externs)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    serde_json::to_writer(child.stdin.take().unwrap(), &inputs)?;
    let out = child.wait_with_output()?;
    if !out.status.success() {
        return Err(format!("Closure failed: {}", out.status).into());
    }
    Ok(serde_json::from_slice(&out.stdout)?)
}

// Each input has one output. Closure may inline along dependency edges,
// while public ESM bindings stay observable through per-entry getters.
pub(super) fn graph(compiler: &Path, dir: &Path) -> Result<()> {
    let mut request: Value = serde_json::from_reader(std::io::stdin().lock())?;
    let mut externs = String::new();
    reserve_properties(&mut externs, &request)?;
    let mut globals = HashSet::new();
    let mut inputs = Vec::new();
    let mut chunks = Vec::new();
    let mut boundaries = BTreeMap::new();
    let Value::Array(modules) = request["modules"].take() else {
        return Err("Missing graph".into());
    };
    for (index, mut module) in modules.into_iter().enumerate() {
        let name = format!("__typed{index}");
        let mut spec = format!("{name}:1");
        for (position, dep) in list(&module["deps"])?.iter().enumerate() {
            let id = dep.as_u64().ok_or("Invalid chunk index")? as usize;
            if id >= index {
                return Err("Expected topologically sorted chunks".into());
            }
            spec.push(if position == 0 { ':' } else { ',' });
            spec.push_str(&format!("__typed{id}"));
        }
        chunks.push(format!("--chunk={spec}"));
        let mut boundary = Boundary::default();
        for binding in list(&module["globals"])? {
            let binding = string(binding)?;
            if globals.insert(binding.to_owned()) {
                externs.push_str(&format!("var {binding};\n"));
            }
        }
        let Value::String(mut src) = module["code"].take() else {
            return Err("Missing source".into());
        };
        let bridge = format!("__graphPublish_{index}");
        if src.contains("__graphPublish_") {
            return Err("Reserved Closure graph binding".into());
        }
        for pair in list(&module["exports"])? {
            boundary
                .exports
                .push((string(&pair[0])?.to_owned(), string(&pair[1])?.to_owned()));
        }
        boundary.publish(&mut src, &bridge);
        externs.push_str(&boundary.externs);
        let path = format!("{name}.js");
        let mut input = json!({"path":path,"src":src});
        if !module["map"].is_null() {
            input["source_map"] = module["map"].take();
        }
        inputs.push(input);
        boundaries.insert(path, (boundary, bridge));
    }
    let mut result = BTreeMap::new();
    for mut out in compile(compiler, dir, &externs, inputs, &chunks, None)? {
        let path = string(&out["path"])?.trim_start_matches("./").to_owned();
        let (boundary, bridge) = boundaries.remove(&path).ok_or("Unknown Closure chunk")?;
        let Value::String(code) = out["src"].take() else {
            return Err("Missing JS".into());
        };
        let map: Value = serde_json::from_str(string(&out["source_map"])?)?;
        result.insert(
            path,
            json!({"code":boundary.restore(code,&bridge)?,"map":map}),
        );
    }
    if !boundaries.is_empty() {
        return Err("Missing Closure outputs".into());
    }
    serde_json::to_writer(std::io::stdout().lock(), &result)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linked_chunks_can_drop_properties_but_cannot_reassign_shared_names() {
        let shared = BTreeMap::from([
            ("__tscc$0".into(), "a".into()),
            ("__tscc$1".into(), "b".into()),
        ]);
        let mut actual = BTreeMap::from([
            ("__tscc$1".into(), "b".into()),
            ("__tscc$2".into(), "c".into()),
        ]);
        assert!(conflicts(&shared, &actual).is_empty());
        actual.insert("__tscc$1".into(), "d".into());
        assert_eq!(conflicts(&shared, &actual), ["b"]);
    }

    #[test]
    fn graph_exports_keep_live_names_and_discard_the_string_array_guard() {
        let mut boundary = Boundary::default();
        boundary.exports.push(("state".into(), "value".into()));
        let mut code = String::new();
        boundary.publish(&mut code, "__graphPublish_4");
        assert!(code.contains("[state,0]"));
        let output = boundary
            .restore(
                "let a=1;__graphPublish_4=()=>[a,0];".into(),
                "__graphPublish_4",
            )
            .unwrap();
        assert_eq!(output, "let a=1;export {a as value};");
    }

    #[test]
    fn keeps_import_order_and_live_bindings() {
        let mut boundary = Boundary::default();
        let source="import './first';\nimport * as peer from './second';\nlet state=peer.value;\nexport {state as current, state, peer};";
        let input = boundary.prepare(source.to_owned()).unwrap();
        assert!(input.contains("let state=peer.value;"));
        assert!(boundary.externs.contains("var peer;"));
        let result = boundary
            .restore(
                "let a=peer.value;__remixPublish=()=>[a,a,peer];export{};".into(),
                BRIDGE,
            )
            .unwrap();
        assert!(result.starts_with("let a=peer.value;"));
        assert!(result.contains("a as current"));
        assert!(result.contains("a as state"));
        assert!(result.contains("peer as peer"));
        assert_eq!(
            boundary.imports,
            "import './first';\nimport * as peer from './second';\n"
        );
    }

    #[test]
    fn constants_do_not_snapshot_live_siblings() {
        let mut boundary = Boundary::default();
        boundary
            .prepare("var x=1;let y=0;export {x,y};".into())
            .unwrap();
        let code = boundary
            .restore("let a=0;__remixPublish=()=>[1,a];export{};".into(), BRIDGE)
            .unwrap();
        parse(&code).unwrap();
        assert!(code.contains("a as y"));
        assert!(code.contains("()=>[1,0]"));
        assert!(boundary
            .restore("__remixPublish=()=>[1];".into(), BRIDGE)
            .is_err());
    }
}
