//! Stream a module at a time so the checker can validate tentative field
//! layouts before it commits to the annotations for the program.
mod calls;
mod docs;
mod edits;
mod maps;
mod projections;
mod records;
mod types;
mod views;
mod vlq;
use projections::Edges;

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
    Edges,
    Edges,
    Vec<Plan>,
    docs::Docs,
    Vec<views::View>,
    Vec<String>,
);
type Output = (String, Vec<Edit>, Bindings, Vec<String>);

fn emit(
    (source, mut edits, captures, consumers, plans, docs, views, mut fields): Module,
) -> Result<Output, String> {
    views::render(&mut edits, views)?;
    let mut arguments = projections::propagate(captures, consumers);
    let mut declarations = Vec::with_capacity(plans.len());
    let mut replacements = Vec::new();
    for (id, body, record, callable) in plans {
        let text = match (body, record, callable) {
            (Some(body), None, None) => format!("/** @typedef {{{body}}} */ var {id};"),
            (None, None, Some(signature)) => records::callable(&id, signature),
            (None, Some(mut plan), None) => {
                if let Some(extra) = arguments.remove(&id) {
                    plan.0.extend(extra);
                    replacements.push((id.clone(), format!("!{id}<{}>", plan.0.join(", "))));
                }
                records::render(&id, plan)
            }
            _ => return Err(format!("Invalid declaration plan for {id}")),
        };
        declarations.push((id, text));
    }
    docs::fill(&mut edits, docs)?;
    let resolver = Resolver::new(replacements);
    let declarations = resolver.definitions(declarations)?;
    for field in &mut fields {
        *field = resolver.resolve(field);
    }
    for (_, _, replacement) in &mut edits {
        *replacement = resolver.resolve(replacement);
    }
    let text = apply_edits(&source, &mut edits).map_err(|e| e.to_string())?;
    Ok((text, edits, declarations, fields))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let line = line?;
        if let Some(data) = line.strip_prefix("calls ") {
            let edges: Vec<calls::Edge> = serde_json::from_str(data)?;
            serde_json::to_writer(&mut out, &calls::growing(&edges))?;
        } else if let Some(data) = line.strip_prefix("map ") {
            let request: maps::Request = serde_json::from_str(data)?;
            serde_json::to_writer(&mut out, &maps::remap(request)?)?;
        } else if let Some(data) = line.strip_prefix("position ") {
            let request = serde_json::from_str(data)?;
            serde_json::to_writer(&mut out, &maps::position(request))?;
        } else {
            let module = serde_json::from_str(&line)?;
            serde_json::to_writer(&mut out, &emit(module)?)?;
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
    fn later_record_captures_reach_earlier_typedefs_and_signatures() {
        let module: Module = serde_json::from_str(
            r#"[
            "", [[0,0,""]], [["__ccType$0$1",["X","Y"]]], [],
            [
              ["__ccType$0$0","(!__ccType$0$1<T>|undefined)",null,null],
              ["__ccType$0$2",null,null,[[["T"],["!__ccType$0$1<T>"],"T","Date"],[]]],
              ["__ccType$0$1",null,[["T"],[["next","!__ccType$0$1<T>",null]],""],null]
            ], [[0,["declaration",["T"],[],"!__ccType$0$1<T>",[]]]], [], ["!__ccType$0$1<T>"]
        ]"#,
        )
        .unwrap();
        let (text, _, declarations, fields) = emit(module).unwrap();
        assert_eq!(
            text,
            "/**\n * @template T\n * @return {!__ccType$0$1<T, X, Y>}\n */\n"
        );
        assert_eq!(fields, ["!__ccType$0$1<T, X, Y>"]);
        assert_eq!(
            declarations[0].1,
            "/** @typedef {(!__ccType$0$1<T, X, Y>|undefined)} */ var __ccType$0$0;"
        );
        assert_eq!(declarations[1].1,"/** @template T @param {!__ccType$0$1<T, X, Y>} arg0 @return {T} @this {Date} */ function __ccType$0$2(arg0) {throw 0;}");
        assert!(declarations[2]
            .1
            .contains("@type {!__ccType$0$1<T, X, Y>} */ this.next;"));
    }
}
