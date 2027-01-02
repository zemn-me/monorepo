//! Bridge typed ESM graphs to Closure ADVANCED and restore public ESM bindings.
mod chunk;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    env,
    error::Error,
    fs::{self, File},
    io::{BufReader, BufWriter, Write},
    ops::Range,
    path::Path,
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
    entries: BTreeMap<String, String>,
    exports: usize,
}

impl Graph {
    fn rewrite(&mut self, input: &Value, mut src: String) -> Result<String> {
        let path = string(&input["path"])?;
        let imports = list(&input["imports"])?;
        // Flat synthetic filenames make resolution independent of the Bazel sandbox.
        // Register peers in source order so their initializers run in order.
        let mut replacements = Vec::new();
        for item in parse(&src)?.body {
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
            replacements.push((range(spec.span), target));
        }
        // Apply edits from the end to keep SWC's byte offsets valid.
        for (span, target) in replacements.into_iter().rev() {
            src.replace_range(span, &format!("\"./{target}\""));
        }
        Ok(src)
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

    fn prepare(request: &Value, root: &Path, mut out: impl Write) -> Result<Self> {
        let mut graph = Self::default();
        let modules = list(&request["modules"])?;
        if modules.is_empty() && list(&request["entries"])?.is_empty() {
            return Ok(graph);
        }
        for (i, module) in modules.iter().enumerate() {
            graph
                .paths
                .insert(string(&module["path"])?.to_owned(), format!("m{i}.js"));
        }
        // Serialize one module at a time. A large source map is never copied
        // through Node's child-process pipes or retained for the whole graph.
        out.write_all(b"[")?;
        for module in modules {
            let path = string(&module["path"])?;
            let file = root.join(string(&module["file"])?);
            let src = graph.rewrite(module, fs::read_to_string(&file)?)?;
            let mut map: Value = serde_json::from_reader(BufReader::new(File::open(
                file.with_extension("js.map"),
            )?))?;
            let sources = map["sources"]
                .as_array_mut()
                .ok_or("Expected map sources")?;
            for source in sources {
                *source = json!(Path::new(path).with_file_name(string(source)?));
            }
            serde_json::to_writer(
                &mut out,
                &json!({"path":graph.paths[path],"src":src,"source_map":map.to_string()}),
            )?;
            out.write_all(b",")?;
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
        for (index, file) in graph.files.iter().enumerate() {
            if index > 0 {
                out.write_all(b",")?;
            }
            serde_json::to_writer(&mut out, file)?;
        }
        out.write_all(b"]")?;
        out.flush()?;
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

fn read(path: &Path) -> Result<Value> {
    Ok(serde_json::from_reader(BufReader::new(File::open(path)?))?)
}

fn restore(link: Value, compiled: &Path) -> Result<Value> {
    if link["entries"]
        .as_object()
        .is_some_and(|entries| entries.is_empty())
    {
        return Ok(json!({"entries":{}, "code":"", "map":{"sources":[]}}));
    }
    let count = link["exports"].as_u64().ok_or("Missing export count")? as usize;
    let prefix = string(&link["prefix"])?;
    let mut outputs: Vec<Value> = serde_json::from_reader(BufReader::new(File::open(compiled)?))?;
    let [out] = outputs.as_mut_slice() else {
        return Err("Expected one Closure output".into());
    };
    let Value::String(src) = out["src"].take() else {
        return Err("Missing Closure output".into());
    };
    let code = restore_exports(src, count)?;
    let mut map: Value = serde_json::from_str(string(&out["source_map"])?)?;
    map["mappings"] = Value::String(";".repeat(prefix.lines().count()) + string(&map["mappings"])?);
    Ok(json!({"code":prefix.to_owned()+&code, "map":map,"entries":link["entries"]}))
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    match args.as_slice() {
        [mode, compiler, dir] if mode == "properties" => {
            chunk::properties(Path::new(compiler), Path::new(dir))?
        }
        [mode, compiler, dir] if mode == "graph" => {
            chunk::graph(Path::new(compiler), Path::new(dir))?
        }
        [mode, compiler, dir] if mode == "chunk" => {
            chunk::run(Path::new(compiler), Path::new(dir))?
        }
        [mode, request, root, input, externs, link] if mode == "prepare" => {
            let graph = Graph::prepare(
                &read(Path::new(request))?,
                Path::new(root),
                BufWriter::new(File::create(input)?),
            )?;
            fs::write(externs, graph.externs)?;
            serde_json::to_writer(
                File::create(link)?,
                &json!({"prefix":graph.prefix,"entries":graph.entries,"exports":graph.exports}),
            )?;
        }
        [mode, link, compiled, output] if mode == "restore" => {
            let result = restore(read(Path::new(link))?, Path::new(compiled))?;
            let mut writer = BufWriter::new(File::create(output)?);
            serde_json::to_writer(&mut writer, &result)?;
            writer.flush()?;
        }
        _ => return Err("Expected prepare or restore with Bazel artifact paths".into()),
    }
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
    fn external_imports_keep_initialization_order() {
        let mut graph = Graph::default();
        let input = json!({"path":"app.ts","imports":[
            {"specifier":"polyfill","path":"polyfill","external":true},
            {"specifier":"consumer","path":"consumer","external":true}
        ]});
        let rewritten = graph
            .rewrite(&input, "import 'polyfill'; import 'consumer';".to_owned())
            .unwrap();
        graph.add_peers().unwrap();
        assert_eq!(rewritten, r#"import "./peer0.js"; import "./peer1.js";"#);
        assert_eq!(
            graph.prefix,
            "import * as __peer0 from \"polyfill\";\nimport * as __peer1 from \"consumer\";\n"
        );
    }

    #[test]
    fn unresolved_import_is_fatal() {
        let input = json!({"path":"app.ts","imports":[]});
        assert!(Graph::default()
            .rewrite(&input, "import './missing.js';".to_owned())
            .err()
            .unwrap()
            .to_string()
            .contains("missing.js"));
    }
}
