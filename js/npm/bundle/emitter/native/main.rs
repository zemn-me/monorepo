//! Stream a module at a time so the checker can validate tentative field
//! layouts before it commits to the annotations for the program.
mod artifacts;
mod calls;
mod docs;
mod edits;
mod maps;
mod projections;
mod records;
mod types;
mod views;
mod vlq;

use edits::{apply_edits, Edit};
use std::io::{self, BufRead, Write};
use types::Resolver;

type Bindings = Vec<(String, String)>;
type Plan = (
    String,
    Option<String>,
    Option<records::Record>,
    Option<records::Callable>,
);
type Module = (
    String,
    Vec<Edit>,
    Vec<String>,
    Vec<String>,
    Vec<Plan>,
    Vec<records::Cycle>,
    docs::Docs,
    Vec<views::View>,
    Vec<maps::Field>,
);
type Output = (String, Vec<Edit>, Bindings, Vec<maps::Field>);

fn emit(
    (source, mut edits, records, projections, mut plans, cycles, docs, views, mut fields): Module,
) -> Result<Output, String> {
    views::render(&mut edits, views)?;
    records::bind_cycles(&mut plans, cycles)?;
    let mut plans = types::order(plans)?;
    let mut arguments = projections::analyze(&plans, records, projections);
    let mut declarations = Vec::with_capacity(plans.len());
    let mut replacements = Vec::new();
    for (id, _, record, _) in &mut plans {
        if let (Some(plan), Some(extra)) = (record, arguments.remove(id)) {
            plan.0.extend(extra);
            replacements.push((id.clone(), format!("!{id}<{}>", plan.0.join(", "))));
        }
    }
    let resolver = Resolver::new(replacements);
    for (id, body, record, callable) in plans {
        let text = match (body, record, callable) {
            (Some(body), None, None) => format!("/** @typedef {{{body}}} */ var {id};"),
            (None, None, Some(signature)) => records::callable(&id, signature),
            (None, Some(mut plan), None) => {
                // A parent carries the same captures as a member reference.
                // Resolve it before @extends removes the non-null prefix.
                for base in &mut plan.2 {
                    if base.starts_with("!__ccType$") {
                        *base = resolver.resolve(base);
                    }
                }
                records::render(&id, plan)
            }
            _ => return Err(format!("Invalid declaration plan for {id}")),
        };
        declarations.push((id, resolver.resolve(&text)));
    }
    docs::fill(&mut edits, docs)?;
    for (_, _, field) in &mut fields {
        *field = resolver.resolve(field);
    }
    for (_, _, replacement) in &mut edits {
        *replacement = resolver.resolve(replacement);
    }
    let text = apply_edits(&source, &mut edits).map_err(|e| e.to_string())?;
    Ok((text, edits, declarations, fields))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let mut artifacts = artifacts::Artifacts::new(
        args.next().ok_or("Missing output directory")?.into(),
        args.next().as_deref() == Some(std::ffi::OsStr::new("remix")),
    );
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let line = line?;
        if let Some(data) = line.strip_prefix("calls ") {
            let graph = serde_json::from_str(data)?;
            serde_json::to_writer(&mut out, &calls::analyze(graph))?;
        } else if let Some(data) = line.strip_prefix("module ") {
            artifacts.write(serde_json::from_str(data)?)?;
            out.write_all(b"null")?;
        } else if let Some(data) = line.strip_prefix("manifest ") {
            artifacts.manifest(serde_json::from_str(data)?)?;
            out.write_all(b"null")?;
        } else if let Some(data) = line.strip_prefix("position ") {
            let (file, offset): (String, usize) = serde_json::from_str(data)?;
            serde_json::to_writer(&mut out, &artifacts.position(&file, offset)?)?;
        } else {
            let (file, module) = serde_json::from_str(&line)?;
            let (text, edits, definitions, fields) = emit(module)?;
            artifacts.register(file, definitions, edits, fields);
            serde_json::to_writer(&mut out, &text)?;
        }
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derived_records_capture_their_bases_before_rendering() {
        let module: Module = serde_json::from_str(
            r#"[
        "",[],["__ccType$0$0","__ccType$0$1"],["__ccProjection$1"],
        [
        ["__ccType$0$0",null,[["T"],[],["!__ccType$0$1<T>"]],null],
        ["__ccType$0$1",null,[["T"],[["item","__ccProjection$1",null]],[]],null]
        ],[],[],[],[]]"#,
        )
        .unwrap();
        let (_, _, declarations, _) = emit(module).unwrap();
        assert_eq!(declarations[0].0, "__ccType$0$1");
        assert!(declarations[1].1.contains(
            "@extends {__ccType$0$1<T, __ccProjection$1>} @template T, __ccProjection$1"
        ));
    }

    #[test]
    fn later_record_captures_reach_earlier_typedefs_and_signatures() {
        let module: Module = serde_json::from_str(
            r#"[
            "", [[0,0,""]], ["__ccType$0$1"], ["__ccProjection$1","__ccProjection$2"],
            [
              ["__ccType$0$0","(!__ccType$0$1<T>|undefined)",null,null],
              ["__ccType$0$2",null,null,[[["T"],["!__ccType$0$1<T>"],"T","Date"],[]]],
              ["__ccType$0$1",null,[["T"],[["next","!__ccType$0$1<T>",null],["x","__ccProjection$1",null],["y","__ccProjection$2",null]],[]],null]
            ], [], [[0,["declaration",["T"],[],"!__ccType$0$1<T>",[]]]], [], [[11,"item","!__ccType$0$1<T>"]]
        ]"#,
        )
        .unwrap();
        let (text, _, declarations, fields) = emit(module).unwrap();
        assert_eq!(
            text,
            "/**\n * @template T\n * @return {!__ccType$0$1<T, __ccProjection$1, __ccProjection$2>}\n */\n"
        );
        assert_eq!(
            fields[0].2,
            "!__ccType$0$1<T, __ccProjection$1, __ccProjection$2>"
        );
        assert_eq!(
            declarations[0].1,
            "/** @typedef {(!__ccType$0$1<T, __ccProjection$1, __ccProjection$2>|undefined)} */ var __ccType$0$0;"
        );
        assert_eq!(declarations[1].1,"/** @template T @param {!__ccType$0$1<T, __ccProjection$1, __ccProjection$2>} arg0 @return {T} @this {Date} */ function __ccType$0$2(arg0) {throw 0;}");
        assert!(declarations[2].1.contains(
            "@type {!__ccType$0$1<T, __ccProjection$1, __ccProjection$2>} */ this.next;"
        ));
    }
}
