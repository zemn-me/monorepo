//! Fill reserved edits before resolving record captures or sorting by offset.
use crate::edits::Edit;

type Parameter = (String, String, bool);
type Projection = (String, String);
type Doc = (
    String,
    Vec<String>,
    Vec<Parameter>,
    Option<String>,
    Vec<Projection>,
);
pub type Docs = Vec<(usize, Doc)>;

pub fn fill(edits: &mut [Edit], docs: Docs) -> Result<(), String> {
    for (index, (style, templates, params, result, projections)) in docs {
        let Some((_, _, text)) = edits.get_mut(index) else {
            return Err(format!("Missing JSDoc edit {index}"));
        };
        let inline = match style.as_str() {
            "inline" | "wrapped" | "class" => true,
            "member" | "declaration" => false,
            _ => return Err(format!("Unknown JSDoc style {style}")),
        };
        // Closure transformations consume the rest of a line. Group a
        // multiline inline comment with its expression to avoid ASI after
        // return. The visitor reserves the matching ')' after the body.
        let multiline = inline && projections.len() > 1;
        if multiline {
            text.push('(');
        }
        if style == "member" {
            text.push('\n');
        }
        text.push_str("/**");
        let prefix = if inline { " " } else { "\n * " };
        if !templates.is_empty() {
            text.push_str(prefix);
            text.push_str("@template ");
            text.push_str(&templates.join(", "));
        }
        for (name, ty, optional) in params {
            text.push_str(prefix);
            if name == "this" {
                text.push_str(&format!("@this {{{ty}}}"));
            } else {
                let suffix = if optional { "=" } else { "" };
                text.push_str(&format!("@param {{{ty}{suffix}}} {name}"));
            }
        }
        if let Some(ty) = result {
            text.push_str(prefix);
            text.push_str(&format!("@return {{{ty}}}"));
        }
        for (expression, name) in projections {
            text.push_str(if multiline { "\n * " } else { prefix });
            text.push_str("@template ");
            text.push_str(&name);
            if !expression.starts_with("slot:") {
                text.push_str(" := ");
                text.push_str(&expression);
                text.push_str(" =:");
            }
        }
        text.push_str(match style.as_str() {
            "class" => " */\n",
            "inline" => " */ ",
            "wrapped" => " */ (",
            _ => "\n */\n",
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_projection_lines_and_same_position_edits() {
        let docs = serde_json::from_str(
            r#"[
          [2,["wrapped",["T"],[["x","T",false]],"A",[["typeOfVar('x')","A"]]]],
          [0,["inline",[],[],"B",[["slot:0","A"],["union(A,A)","B"]]]]
        ]"#,
        )
        .unwrap();
        let mut edits = [
            (0, 0, String::new()),
            (0, 0, ";".to_owned()),
            (0, 0, String::new()),
        ];
        fill(&mut edits, docs).unwrap();
        assert_eq!(
            edits[0].2,
            "(/** @return {B}\n * @template A\n * @template B := union(A,A) =: */ "
        );
        assert_eq!(edits[1].2, ";");
        assert_eq!(
            edits[2].2,
            "/** @template T @param {T} x @return {A} @template A := typeOfVar('x') =: */ ("
        );
    }

    #[test]
    fn class_and_member_tags() {
        let docs = serde_json::from_str(
            r#"[
            [0,["class",["T","U"],[],null,[]]],
            [1,["member",[],[["this","T",false],["x","U",true],["ys","...T",false]],null,[]]]
        ]"#,
        )
        .unwrap();
        let mut edits = [(0, 0, String::new()), (1, 1, String::new())];
        fill(&mut edits, docs).unwrap();
        assert_eq!(edits[0].2, "/** @template T, U */\n");
        assert_eq!(
            edits[1].2,
            "\n/**\n * @this {T}\n * @param {U=} x\n * @param {...T} ys\n */\n"
        );
    }
}
