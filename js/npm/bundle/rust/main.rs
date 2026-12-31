//! Bridge typed ESM graphs to Closure ADVANCED and restore public ESM bindings.
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env,
    error::Error,
    fs::{self, File},
    io,
    ops::Range,
    path::Path,
    process::{Command, Stdio},
};
use swc_common::{BytePos, Span};
use swc_ecma_ast::{
    AssignOp, AssignTarget, ExportSpecifier, Expr, ImportSpecifier, Module, ModuleDecl,
    ModuleExportName, ModuleItem, SimpleAssignTarget, Stmt,
};
use swc_ecma_parser::{lexer::Lexer, Parser, StringInput, Syntax};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn parse(src: &str) -> Result<Module> {
    let input = StringInput::new(src, BytePos(1), BytePos(u32::try_from(src.len())? + 1));
    let mut parser = Parser::new_from(Lexer::new(
        Syntax::Es(Default::default()),
        Default::default(),
        input,
        None,
    ));
    let module = parser
        .parse_module()
        .map_err(|e| format!("JavaScript parse error: {e:?}"))?;
    if let Some(e) = parser.take_errors().first() {
        return Err(format!("Invalid JavaScript: {e:?}").into());
    }
    Ok(module)
}

fn range(span: Span) -> Range<usize> {
    (span.lo.0 - 1) as usize..(span.hi.0 - 1) as usize
}

fn identifier(name: &str) -> bool {
    !name.is_empty()
        && !name.as_bytes()[0].is_ascii_digit()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'$')
}

fn string(value: &Value) -> Result<&str> {
    value
        .as_str()
        .ok_or_else(|| "Expected a string in the module graph".into())
}

fn list(value: &Value) -> Result<&[Value]> {
    value
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| "Expected an array in the module graph".into())
}

fn export_name(name: &ModuleExportName) -> Result<String> {
    match name {
        ModuleExportName::Ident(id) => Ok(id.sym.to_string()),
        ModuleExportName::Str(_) => Err("String-literal exports are unsupported".into()),
    }
}

fn external_names(decl: &ModuleDecl) -> Result<Vec<String>> {
    match decl {
        ModuleDecl::Import(import) => import
            .specifiers
            .iter()
            .map(|binding| match binding {
                ImportSpecifier::Default(_) => Ok("default".to_owned()),
                ImportSpecifier::Named(n) => match &n.imported {
                    Some(name) => export_name(name),
                    None => Ok(n.local.sym.to_string()),
                },
                ImportSpecifier::Namespace(_) => {
                    Err("Unsupported external namespace import".into())
                }
            })
            .collect(),
        ModuleDecl::ExportNamed(export) => export
            .specifiers
            .iter()
            .map(|binding| match binding {
                ExportSpecifier::Named(n) => export_name(&n.orig),
                _ => Err("Unsupported external re-export".into()),
            })
            .collect(),
        _ => Err("Unsupported external namespace export".into()),
    }
}

#[derive(Default)]
struct Graph {
    paths: HashMap<String, String>,
    peers: Vec<(String, Vec<String>)>,
    files: Vec<Value>,
    externs: String,
    prefix: String,
    entries: HashMap<String, String>,
    exports: usize,
}

impl Graph {
    fn add_module(&mut self, input: &Value) -> Result<()> {
        let path = string(&input["path"])?;
        let mut src = string(&input["src"])?.to_owned();
        let imports = list(&input["imports"])?;
        // Flat synthetic filenames make resolution independent of the Bazel sandbox.
        for item in parse(&src)?.body.into_iter().rev() {
            let ModuleItem::ModuleDecl(decl) = item else {
                continue;
            };
            let spec = match &decl {
                ModuleDecl::Import(i) => &i.src,
                ModuleDecl::ExportNamed(e) => match &e.src {
                    Some(s) => s,
                    None => continue,
                },
                ModuleDecl::ExportAll(e) => &e.src,
                _ => continue,
            };
            let name = spec.value.to_string_lossy();
            let resolved = imports
                .iter()
                .find(|i| i["specifier"] == name.as_ref())
                .ok_or_else(|| format!("{path}: unresolved import {name}"))?;
            let dest = string(&resolved["path"])?;
            let target = if resolved["external"] == true {
                let index = self
                    .peers
                    .iter()
                    .position(|(p, _)| p == dest)
                    .unwrap_or_else(|| {
                        self.peers.push((dest.to_owned(), Vec::new()));
                        self.peers.len() - 1
                    });
                let names = &mut self.peers[index].1;
                for field in external_names(&decl)? {
                    if !names.contains(&field) {
                        names.push(field);
                    }
                }
                format!("peer{index}.js")
            } else {
                self.paths
                    .get(dest)
                    .ok_or_else(|| format!("Missing module {dest}"))?
                    .clone()
            };
            src.replace_range(range(spec.span), &format!("\"./{target}\""));
        }
        self.files.push(
            json!({"path":self.paths[path], "src":src, "source_map":string(&input["source_map"])?}),
        );
        Ok(())
    }

    fn add_peers(&mut self) -> Result<()> {
        for (index, (path, names)) in self.peers.iter().enumerate() {
            let id = format!("__peer{index}");
            self.prefix
                .push_str(&format!("import * as {id} from {};\n", json!(path)));
            self.externs.push_str(&format!("var {id};\n"));
            let mut src = String::new();
            for name in names {
                if !identifier(name) {
                    return Err(format!("Invalid peer export {name}").into());
                }
                let binding = if name == "default" {
                    "default ".to_owned()
                } else {
                    format!("const {name}=")
                };
                src.push_str(&format!("export {binding}{id}[\"{name}\"];\n"));
            }
            if src.is_empty() {
                src.push_str("export {};");
            }
            self.files
                .push(json!({"path":format!("peer{index}.js"),"src":src}));
        }
        Ok(())
    }

    fn from_request(request: &Value) -> Result<Self> {
        let mut graph = Self::default();
        let modules = list(&request["modules"])?;
        for (i, module) in modules.iter().enumerate() {
            graph
                .paths
                .insert(string(&module["path"])?.to_owned(), format!("m{i}.js"));
        }
        for module in modules {
            graph.add_module(module)?;
        }
        graph.add_peers()?;
        for p in list(&request["properties"])? {
            let prop = string(p)?;
            if identifier(prop) {
                graph
                    .externs
                    .push_str(&format!("Object.prototype.{prop};\n"));
            }
        }
        let mut bridge = String::new();
        let mut assignments = String::new();
        for (i, entry) in list(&request["entries"])?.iter().enumerate() {
            let path = string(&entry["entryPoint"])?;
            let target = graph
                .paths
                .get(path)
                .ok_or_else(|| format!("Missing entry {path}"))?;
            bridge.push_str(&format!("import * as entry{i} from \"./{target}\";\n"));
            let mut exports = Vec::new();
            for export in list(&entry["exports"])? {
                let name = string(export)?;
                if !identifier(name) {
                    return Err(format!("Unsupported export {name}").into());
                }
                let n = graph.exports;
                graph.exports += 1;
                graph
                    .externs
                    .push_str(&format!("var __bundleExports{n};\n"));
                assignments.push_str(&format!("__bundleExports{n}=entry{i}.{name};\n"));
                exports.push(format!("v{n} as {name}"));
            }
            graph.entries.insert(
                path.to_owned(),
                format!(
                    "export {{ {} }} from \"closure:compiled\";",
                    exports.join(",")
                ),
            );
        }
        graph
            .files
            .push(json!({"path":"entry.js","src":bridge+&assignments}));
        Ok(graph)
    }
}

fn assignment(expr: &Expr) -> Option<(&str, Span, &Expr)> {
    let Expr::Assign(a) = expr else { return None };
    let AssignTarget::Simple(SimpleAssignTarget::Ident(id)) = &a.left else {
        return None;
    };
    (a.op == AssignOp::Assign).then_some((id.id.sym.as_ref(), id.id.span, &a.right))
}

// Closure may coalesce assignments for aliases. Keep every replacement the
// same width so the source map remains valid, including after non-ASCII text.
fn restore_exports(mut src: String, count: usize) -> Result<String> {
    let mut remaining: HashSet<String> =
        (0..count).map(|i| format!("__bundleExports{i}")).collect();
    let mut aliases = String::new();
    for item in parse(&src)?.body {
        let ModuleItem::Stmt(Stmt::Expr(stmt)) = item else {
            continue;
        };
        let Some((name, span, mut rhs)) = assignment(&stmt.expr) else {
            continue;
        };
        if !remaining.remove(name) {
            continue;
        }
        let binding = name.replace("__bundleExports", "v");
        src.replace_range(range(span), &format!("export const  {binding}"));
        while let Some((alias, span, value)) = assignment(rhs) {
            if !remaining.remove(alias) {
                break;
            }
            let start = range(span).start;
            let end = range(span).end;
            let eq = src[end..].find('=').ok_or("Missing assignment operator")? + end;
            let spaces = src[start..=eq]
                .chars()
                .map(|ch| if ch == '\n' || ch == '\r' { ch } else { ' ' })
                .collect::<String>();
            src.replace_range(start..=eq, &spaces);
            aliases.push_str(&format!(
                "export {{{binding} as {}}};\n",
                alias.replace("__bundleExports", "v")
            ));
            rhs = value;
        }
    }
    if !remaining.is_empty() {
        return Err(format!("Missing Closure assignments: {remaining:?}").into());
    }
    Ok(format!("{src}\n{aliases}"))
}

fn run(compiler: &Path, dir: &Path, graph: Graph) -> Result<Value> {
    let externs = dir.join("externs.js");
    let input = dir.join("inputs.json");
    fs::write(&externs, graph.externs)?;
    serde_json::to_writer(File::create(&input)?, &graph.files)?;
    let output = Command::new(compiler)
        .args([
            "--compilation_level=ADVANCED",
            "--use_types_for_optimization=true",
            "--dependency_mode=PRUNE",
            "--entry_point=./entry.js",
            "--language_out=ECMASCRIPT_NEXT",
            "--rewrite_polyfills=false",
            "--json_streams=BOTH",
            "--source_map_include_content",
            "--apply_input_source_maps",
            "--create_source_map=out.js.map",
            "--externs",
        ])
        .arg(externs)
        .stdin(File::open(input)?)
        .stderr(Stdio::inherit())
        .output()?;
    if !output.status.success() {
        return Err(format!("Closure failed: {}", output.status).into());
    }
    let outputs: Vec<Value> = serde_json::from_slice(&output.stdout)?;
    let [out] = outputs.as_slice() else {
        return Err("Expected one Closure output".into());
    };
    let code = restore_exports(string(&out["src"])?.to_owned(), graph.exports)?;
    let mut map: Value = serde_json::from_str(string(&out["source_map"])?)?;
    map["mappings"] =
        Value::String(";".repeat(graph.prefix.lines().count()) + string(&map["mappings"])?);
    Ok(json!({"code":graph.prefix+&code, "map":map,"entries":graph.entries}))
}

fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let compiler = args.next().ok_or("Missing Closure executable")?;
    let dir = args.next().ok_or("Missing work directory")?;
    let request: Value = serde_json::from_reader(io::stdin().lock())?;
    let output = run(
        Path::new(&compiler),
        Path::new(&dir),
        Graph::from_request(&request)?,
    )?;
    serde_json::to_writer(io::stdout().lock(), &output)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_columns_and_aliases() {
        let src = "const msg='λ';__bundleExports1=__bundleExports0=msg;".to_owned();
        let output = restore_exports(src.clone(), 2).unwrap();
        assert_eq!(src.rfind("msg;"), output.rfind("msg;"));
        assert!(output.contains("export const  v1="));
        assert!(output.contains("export {v1 as v0}"));
        assert!(restore_exports("let a=1;".to_owned(), 1).is_err());
    }

    #[test]
    fn unresolved_import_is_fatal() {
        let request =
            json!({"modules":[{"path":"app.ts","src":"import './missing.js';","imports":[]}]});
        assert!(Graph::from_request(&request)
            .err()
            .unwrap()
            .to_string()
            .contains("missing.js"));
    }
}
