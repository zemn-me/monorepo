//! Emit structural records whose method signatures and field names have
//! already been selected by the checker.

type Method = (Vec<String>, Vec<String>, String, Option<String>);
type Bindings = Vec<(String, String)>;
pub type Callable = (Method, Bindings);
type Field = (String, String, Option<Method>);
pub type Record = (Vec<String>, Vec<Field>, Vec<String>);

// Each record in a cycle advances the payload by its array layers.
// Inline branches also pass the specialized companion to their owner.
type Links = (String, Vec<(String, Vec<bool>, usize, Vec<String>)>);
pub type Cycle = (Option<String>, Vec<Links>);

pub fn bind_cycles(plans: &mut [crate::Plan], cycles: Vec<Cycle>) -> Result<(), String> {
    if cycles.is_empty() {
        return Ok(());
    }
    let mut rows: std::collections::HashMap<_, _> = plans
        .iter_mut()
        .filter_map(|(id, _, record, _)| Some((id.as_str(), record.as_mut()?)))
        .collect();
    let elements: std::collections::HashMap<_, _> = rows
        .iter()
        .filter_map(|(&id, row)| (row.0.len() >= 2).then_some((id, row.0.len())))
        .collect();
    for (owner, chain) in cycles {
        for (id, edges) in &chain {
            let row = rows
                .remove(id.as_str())
                .ok_or_else(|| format!("Missing or duplicate recursive row {id}"))?;
            let ([param] | [param, _] | [param, _, _]) = row.0.as_slice() else {
                return Err(format!(
                    "Expected a payload and optional element templates for recursive row {id}"
                ));
            };
            for (key, layers, destination, nullish) in edges {
                let (next, _) = chain
                    .get(*destination)
                    .ok_or_else(|| format!("Missing target for {id}.{key}"))?;
                let wrap = |layers: &[bool]| {
                    let mut array = String::new();
                    for readonly in layers {
                        array.push_str(if *readonly {
                            "!ReadonlyArray<"
                        } else {
                            "!Array<"
                        });
                    }
                    array.push_str(param);
                    array.extend(std::iter::repeat_n('>', layers.len()));
                    array
                };
                let array = wrap(layers);
                let reference = if let Some(&arity) = elements.get(next.as_str()) {
                    let inner = layers
                        .get(1..)
                        .ok_or_else(|| format!("Missing array layer for {id}.{key}"))?;
                    let item = wrap(inner);
                    if arity == 3 {
                        let mutable = if layers[0] { "?" } else { item.as_str() };
                        format!("!{next}<{array}, {item}, {mutable}>")
                    } else {
                        format!("!{next}<{array}, {item}>")
                    }
                } else {
                    format!("!{next}<{array}>")
                };
                let ty = match &owner {
                    Some(base) => format!("!{base}<{array}, {reference}>"),
                    None => reference,
                };
                let ty = if nullish.is_empty() {
                    ty
                } else {
                    format!("({}|{ty})", nullish.join("|"))
                };
                row.1.push((key.clone(), ty, None));
            }
        }
    }
    Ok(())
}

// A method captures templates from its enclosing record. A standalone
// generic signature may instead bind lazy recursive alternatives by name.
fn signature(
    (names, params, result, receiver): Method,
    id: &str,
    bindings: Bindings,
) -> (String, String) {
    let mut tags = format!("@template {}", names.join(", "));
    if !bindings.is_empty() {
        for (alternatives, name) in bindings {
            tags.push_str(&format!(
                "\n * @template {name} := union(typeOfVar(\"{id}\"),{alternatives}) =:"
            ));
        }
        tags.push_str("\n *");
    }
    let mut args = Vec::with_capacity(params.len());
    for (i, ty) in params.into_iter().enumerate() {
        let arg = format!("arg{i}");
        tags.push_str(&format!(" @param {{{ty}}} {arg}"));
        args.push(arg);
    }
    tags.push_str(&format!(" @return {{{result}}}"));
    if let Some(this) = receiver {
        tags.push_str(&format!(" @this {{{this}}}"));
    }
    (tags, args.join(","))
}

pub fn callable(id: &str, (method, bindings): Callable) -> String {
    let (tags, args) = signature(method, id, bindings);
    format!("/** {tags} */ function {id}({args}) {{throw 0;}}")
}

pub fn render(id: &str, (names, fields, parents): Record) -> String {
    let parents = parents
        .iter()
        .map(|base| format!("@extends {{{}}} ", base.strip_prefix('!').unwrap_or(base)))
        .collect::<String>();
    let template = if names.is_empty() {
        String::new()
    } else {
        format!("@template {}", names.join(", "))
    };
    let mut lines = vec![format!(
        "/** @record {parents}{template} */ function {id}() {{"
    )];
    let mut methods = Vec::new();
    let mut quoted = Vec::new();
    for (key, value, method) in fields {
        // The checker sends an identifier or a complete JS string literal.
        if !key.starts_with('"') {
            if let Some(method) = method {
                let (tags, params) = signature(method, id, vec![]);
                methods.push(format!(
                    "/** {tags} */ {id}.prototype.{key} = function({params}) {{}};"
                ));
            } else {
                lines.push(format!("/** @type {{{value}}} */ this.{key};"));
            }
        } else {
            // Closure does not declare a structural member on this["..."].
            if let Some(method) = method {
                let (tags, params) = signature(method, id, vec![]);
                quoted.push(format!("/** {tags} */ {key}: function({params}) {{}}"));
            } else {
                // This prototype describes the structural type only. A getter
                // declares the value without inventing a nullable initializer.
                quoted.push(format!(
                    "/** @return {{{value}}} */ get {key}() {{throw 0;}}"
                ));
            }
        }
    }
    lines.push("}".into());
    // Install the prototype literal before assigning individual methods.
    if !quoted.is_empty() {
        lines.push(format!("{id}.prototype = {{{}}};", quoted.join(", ")));
    }
    lines.extend(methods);
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn array_cycles_keep_each_edges_mutability() {
        let mut plans: Vec<crate::Plan> = serde_json::from_str(
            r#"[
            ["A",null,[["T"],[["value","T",null]],[]],null],
            ["B",null,[["T","Element"],[],[]],null],
            ["C",null,[["T"],[],[]],null]
        ]"#,
        )
        .unwrap();
        let cycles: Vec<Cycle> = serde_json::from_str(
            r#"[
          [null,[["A",[["next",[false,true],1,[]],["self",[true],0,["undefined","null"]]]],["B",[["prev",[true],0,[]]]]]],
          ["Owner",[["C",[["left",[true],0,[]],["right",[false],0,[]]]]]]
        ]"#,
        )
        .unwrap();
        bind_cycles(&mut plans, cycles).unwrap();
        let a = plans[0].2.as_ref().unwrap();
        assert_eq!(a.0, ["T"]);
        assert_eq!(a.1[1].1, "!B<!Array<!ReadonlyArray<T>>, !ReadonlyArray<T>>");
        assert_eq!(a.1[2].1, "(undefined|null|!A<!ReadonlyArray<T>>)");
        assert_eq!(plans[1].2.as_ref().unwrap().1[0].1, "!A<!ReadonlyArray<T>>");
        let c = &plans[2].2.as_ref().unwrap().1;
        assert_eq!(c[0].1, "!Owner<!ReadonlyArray<T>, !C<!ReadonlyArray<T>>>");
        assert_eq!(c[1].1, "!Owner<!Array<T>, !C<!Array<T>>>");
    }
    #[test]
    fn recursive_signatures_keep_each_transformation_on_its_own_line() {
        let plan: Callable = serde_json::from_str(
            r#"[
            [["R"],["function(Child,Next): R","number="],"R",null],
            [["\"null\"","Child"],["\"undefined\"","Next"]]
        ]"#,
        )
        .unwrap();
        assert_eq!(callable("Loop",plan), concat!(
            "/** @template R\n",
            " * @template Child := union(typeOfVar(\"Loop\"),\"null\") =:\n",
            " * @template Next := union(typeOfVar(\"Loop\"),\"undefined\") =:\n",
            " * @param {function(Child,Next): R} arg0 @param {number=} arg1 @return {R} */ function Loop(arg0,arg1) {throw 0;}"
        ));
    }

    #[test]
    fn mixed_fields_retain_order_and_method_signatures() {
        let record: Record = serde_json::from_str(
            r#"[
          ["T","U"], [
            ["get","?",[["V"],["V","T"],"U",null]],
            ["next","(!R<T, U>|undefined)",null],
            ["\"a-b\"","T",null],
            ["\"call me\"","?",[["V"],[],"T",null]],
            ["$id","number",null]
          ], ["!Parent<T>", "Iterable<U>"]
        ]"#,
        )
        .unwrap();
        assert_eq!(
            render("R", record),
            concat!(
                "/** @record @extends {Parent<T>} @extends {Iterable<U>} @template T, U */ function R() {\n",
                "/** @type {(!R<T, U>|undefined)} */ this.next;\n",
                "/** @type {number} */ this.$id;\n",
                "}\n",
                "R.prototype = {/** @return {T} */ get \"a-b\"() {throw 0;}, ",
                "/** @template V @return {T} */ \"call me\": function() {}};\n",
                "/** @template V @param {V} arg0 @param {T} arg1 @return {U} */ R.prototype.get = function(arg0,arg1) {};"
            )
        );
    }

    #[test]
    fn preserve_escaped_utf16_keys() {
        let field = (r#""\ud800""#.into(), "string".into(), None);
        let text = render("R", (vec![], vec![field], vec![]));
        assert!(text.contains(r#"get "\ud800"()"#));
    }

    #[test]
    fn empty_record_has_no_prototype_assignment() {
        assert_eq!(
            render("Empty", Default::default()),
            "/** @record  */ function Empty() {\n}"
        );
    }
}
