//! Stream a module at a time so the checker can validate tentative field
//! layouts before it commits to the annotations for the program.
mod calls;
mod edits;
mod projections;
mod records;
mod types;
use projections::Edges;

use edits::{apply_edits, Edit};
use std::io::{self, BufRead, Write};
use types::Resolver;

type Bindings = Vec<(String, String)>;
type Plan = (String, Option<String>, Option<records::Record>);
type Module = (String, Vec<Edit>, Edges, Edges, Vec<Plan>, Vec<String>);
type Output = (String, Vec<Edit>, Bindings, Vec<String>);

fn emit(
    (source, mut edits, captures, consumers, plans, mut fields): Module,
) -> Result<Output, String> {
    let mut arguments = projections::propagate(captures, consumers);
    let mut declarations = Vec::with_capacity(plans.len());
    let mut replacements = Vec::new();
    for (id, raw, record) in plans {
        let text = match (raw, record) {
            (Some(text), None) => text,
            (None, Some(mut plan)) => {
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
        } else {
            let module = serde_json::from_str(&line)?;
            serde_json::to_writer(&mut out, &emit(module)?)?;
        }
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
