//! Emit structural records whose method signatures and field names have
//! already been selected by the checker.
use swc_ecma_ast::Ident;

type Method = (String, Vec<String>);
type Field = (String, String, Option<Method>);
pub type Record = (Vec<String>, Vec<Field>, String);

fn identifier(key: &str) -> bool {
    let mut chars = key.chars();
    chars.next().is_some_and(Ident::is_valid_start)
        && chars.all(|c| matches!(c, '\u{200c}' | '\u{200d}') || Ident::is_valid_continue(c))
}

pub fn render(id: &str, (names, fields, parents): Record) -> String {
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
        if identifier(&key) {
            if let Some((tags, args)) = method {
                let params = args.join(",");
                methods.push(format!(
                    "/** {tags} */ {id}.prototype.{key} = function({params}) {{}};"
                ));
            } else {
                lines.push(format!("/** @type {{{value}}} */ this.{key};"));
            }
        } else {
            // Closure does not declare a structural member on this["..."].
            let name = serde_json::to_string(&key).expect("string serialization");
            if let Some((tags, args)) = method {
                let params = args.join(",");
                quoted.push(format!("/** {tags} */ {name}: function({params}) {{}}"));
            } else {
                quoted.push(format!(
                    "/** @type {{{value}}} */ {name}: /** @type {{?}} */ (null)"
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
    fn mixed_fields_retain_order_and_method_signatures() {
        let record: Record = serde_json::from_str(
            r#"[
          ["T","U"], [
            ["get","?",["@return {U}",["x","y"]]],
            ["next","(!R<T, U>|undefined)",null],
            ["a-b","T",null],
            ["call me","?",["@return {T}",[]]],
            ["$id","number",null]
          ], "@extends {Parent<T>} "
        ]"#,
        )
        .unwrap();
        assert_eq!(
            render("R", record),
            concat!(
                "/** @record @extends {Parent<T>} @template T, U */ function R() {\n",
                "/** @type {(!R<T, U>|undefined)} */ this.next;\n",
                "/** @type {number} */ this.$id;\n",
                "}\n",
                "R.prototype = {/** @type {T} */ \"a-b\": /** @type {?} */ (null), ",
                "/** @return {T} */ \"call me\": function() {}};\n",
                "/** @return {U} */ R.prototype.get = function(x,y) {};"
            )
        );
    }

    #[test]
    fn unicode_identifier_names_and_json_escaping() {
        for key in [
            "default",
            "_",
            "$",
            "δ$9",
            "a\u{200c}b\u{200d}",
            "e\u{301}",
            "𐐀",
        ] {
            assert!(identifier(key), "{key}");
        }
        for key in ["", "\u{200d}", "1x", "a-b", "💡", "\u{301}"] {
            assert!(!identifier(key), "{key}");
        }
        let field = ("a\"\\\n\u{1}".into(), "?".into(), None);
        let text = render("R", (vec![], vec![field], String::new()));
        assert_eq!(
            text,
            concat!(
                "/** @record  */ function R() {\n}\n",
                r#"R.prototype = {/** @type {?} */ "a\"\\\n\u0001": /** @type {?} */ (null)};"#
            )
        );
    }

    #[test]
    fn empty_record_has_no_prototype_assignment() {
        assert_eq!(
            render("Empty", Default::default()),
            "/** @record  */ function Empty() {\n}"
        );
    }
}
