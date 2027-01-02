//! Keep type declarations outside the checker snapshot and the runtime
//! module graph. npm consumes them with the module, Remix shares them
//! across independently compiled routes through the manifest.
use crate::{maps, Bindings, Edit};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufWriter, Write},
    path::{Component, Path, PathBuf},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
// Property spellings may include lone UTF-16 surrogates. Retain the
// checker's escaped JSON so they survive without conversion to UTF-8.
type Names = Vec<String>;
pub type Metadata = (
    Names,
    Names,
    Bindings,
    Option<Names>,
    Option<(Names, Names)>,
);

fn metadata(
    (mut properties, mut slots, identities, private, boundary): Metadata,
) -> Result<(String, String, String, Option<String>)> {
    // npm can release a quoted spelling only when every use was rewritten.
    // Remix shares stable slot identities across independently built routes.
    if let Some((eligible, blocked)) = boundary {
        let eligible: HashSet<_> = eligible.into_iter().collect();
        let blocked: HashSet<_> = blocked.into_iter().collect();
        properties.retain(|k| !eligible.contains(k) || blocked.contains(k));
        slots.clear();
    }
    let public: HashSet<_> = properties.iter().collect();
    let private = private.map(|mut names| {
        names.retain(|name| !public.contains(name));
        format!("[{}]", names.join(","))
    });
    let mut used = HashSet::new();
    slots.retain(|slot| used.insert(slot.clone()));
    for slot in &slots {
        if public.contains(&serde_json::to_string(slot)?) {
            return Err(format!("Reserved Closure slot: {slot}").into());
        }
    }
    let mut spellings = Vec::new();
    for (key, slot) in identities {
        if used.contains(&slot) {
            spellings.push(format!("{}:{key}", serde_json::to_string(&slot)?));
        }
    }
    Ok((
        format!("[{}]", properties.join(",")),
        serde_json::to_string(&slots)?,
        format!("{{{}}}", spellings.join(",")),
        private,
    ))
}
type JavaScript = (String, String, String, String);
pub type Module = (String, String, String, JavaScript);

struct Annotations {
    spans: Vec<maps::Edit>,
    fields: Vec<maps::Field>,
    definitions: Bindings,
}

pub struct Artifacts {
    directory: PathBuf,
    remix: bool,
    modules: Bindings,
    shared: Bindings,
    local: HashMap<String, Annotations>,
}

// Keep checker order, including dependencies before their consumers.
fn bindings(out: &mut impl Write, pairs: &Bindings) -> Result<()> {
    out.write_all(b"{")?;
    for (i, (key, value)) in pairs.iter().enumerate() {
        if i != 0 {
            out.write_all(b",")?;
        }
        serde_json::to_writer(&mut *out, key)?;
        out.write_all(b":")?;
        serde_json::to_writer(&mut *out, value)?;
    }
    out.write_all(b"}")?;
    Ok(())
}

fn relative(name: &str) -> Result<&Path> {
    let path = Path::new(name);
    if name.is_empty()
        || !path
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(format!("Invalid module path: {name}").into());
    }
    Ok(path)
}

fn finish_code(code: &mut String, definitions: Bindings) {
    // Closure loads maps separately using the original TS path. Remove
    // only the trailing directive produced by the checker.
    if let Some((start, line)) = code.rsplit_once('\n') {
        if line.starts_with("//# sourceMappingURL=") {
            code.truncate(start.len() + 1);
        }
    } else if code.starts_with("//# sourceMappingURL=") {
        code.clear();
    }
    if !definitions.is_empty() {
        code.push('\n');
        for (_, text) in definitions {
            code.push_str(&text);
            code.push('\n');
        }
    }
}

fn source_map(mut out: impl Write, name: &str, content: &str, mappings: &str) -> Result<()> {
    let mapped = !mappings.is_empty();
    out.write_all(br#"{"version":3,"sources":"#)?;
    serde_json::to_writer(&mut out, mapped.then_some(name).as_slice())?;
    out.write_all(br#","names":[],"mappings":"#)?;
    serde_json::to_writer(&mut out, mappings)?;
    out.write_all(br#","sourcesContent":"#)?;
    serde_json::to_writer(&mut out, mapped.then_some(content).as_slice())?;
    out.write_all(b"}")?;
    out.flush()?;
    Ok(())
}

impl Artifacts {
    pub fn new(directory: PathBuf, remix: bool) -> Self {
        Self {
            directory,
            remix,
            modules: Vec::new(),
            shared: Vec::new(),
            local: HashMap::new(),
        }
    }
    // A tentative checker layout is replaced by the next attempt or by
    // final emission, including when the final edit list is empty.
    pub fn register(
        &mut self,
        file: String,
        mut definitions: Bindings,
        edits: Vec<Edit>,
        fields: Vec<maps::Field>,
    ) {
        if self.remix {
            self.shared.append(&mut definitions);
        }
        let spans = edits
            .into_iter()
            .map(|(start, end, text)| (start, end, text.encode_utf16().count()))
            .collect();
        self.local.insert(
            file,
            Annotations {
                spans,
                fields,
                definitions,
            },
        );
    }
    pub fn position(&self, file: &str, offset: usize) -> Result<usize> {
        let annotations = self.local.get(file).ok_or("Missing validation layout")?;
        Ok(maps::position(offset, &annotations.spans))
    }
    pub fn write(
        &mut self,
        (file, source, name, (map, original, updated, js)): Module,
    ) -> Result<()> {
        let basename = relative(&source)?
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid source name")?;
        let dest = self.directory.join("modules").join(relative(&name)?);
        let Annotations {
            spans,
            fields,
            definitions,
        } = self
            .local
            .remove(&file)
            .ok_or("Missing module annotations")?;
        let (mut code, mappings, content) =
            maps::remap((map, original, updated, spans, js, fields))?;
        finish_code(&mut code, definitions);
        fs::create_dir_all(dest.parent().ok_or("Missing module directory")?)?;
        fs::write(&dest, code)?;
        let mut map = dest.into_os_string();
        map.push(".map");
        source_map(
            BufWriter::new(fs::File::create(map)?),
            basename,
            &content,
            &mappings,
        )?;
        self.modules.push((source, name));
        Ok(())
    }
    pub fn manifest(&self, plan: Metadata) -> Result<()> {
        let (properties, slots, spellings, private) = metadata(plan)?;
        fs::create_dir_all(&self.directory)?;
        let mut out = BufWriter::new(fs::File::create(self.directory.join("manifest.json"))?);
        out.write_all(br#"{"modules":"#)?;
        bindings(&mut out, &self.modules)?;
        out.write_all(br#","definitions":"#)?;
        bindings(&mut out, &self.shared)?;
        out.write_all(br#","properties":"#)?;
        out.write_all(properties.as_bytes())?;
        out.write_all(br#","slots":"#)?;
        out.write_all(slots.as_bytes())?;
        out.write_all(br#","spellings":"#)?;
        out.write_all(spellings.as_bytes())?;
        if let Some(names) = private {
            out.write_all(br#","privateNames":"#)?;
            out.write_all(names.as_bytes())?;
        }
        out.write_all(b"}")?;
        out.flush()?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manifests_respect_public_and_private_spellings() {
        let q = |s: &str| serde_json::to_string(s).unwrap();
        let lone = r#""\ud800""#.to_string();
        let slots = vec!["s2".to_string(), "s1".into(), "s2".into()];
        let ids = vec![
            (lone.clone(), "s1".into()),
            (q("unused"), "s0".into()),
            (q("shared"), "s2".into()),
        ];
        let out = metadata((
            vec![q("shared")],
            slots.clone(),
            ids.clone(),
            Some(vec![lone.clone(), q("shared")]),
            None,
        ))
        .unwrap();
        assert_eq!(out.1, r#"["s2","s1"]"#);
        assert_eq!(out.2, r#"{"s1":"\ud800","s2":"shared"}"#);
        assert_eq!(out.3.unwrap(), r#"["\ud800"]"#);
        let keys = vec![q("local"), q("blocked")];
        let out = metadata((
            keys.clone(),
            slots.clone(),
            ids,
            None,
            Some((keys, vec![q("blocked")])),
        ))
        .unwrap();
        assert_eq!(
            out,
            (r#"["blocked"]"#.to_string(), "[]".into(), "{}".into(), None)
        );
        assert!(metadata((vec![q("s1")], slots, vec![], None, None)).is_err());
    }
    #[test]
    fn validation_uses_utf16_and_replaces_prior_layouts() {
        let mut artifacts = Artifacts::new(PathBuf::new(), true);
        let file = "src/日本.ts";
        artifacts.register(file.into(), vec![], vec![(2, 3, "🦀".into())], vec![]);
        assert_eq!(artifacts.position(file, 3).unwrap(), 2);
        assert_eq!(artifacts.position(file, 5).unwrap(), 4);
        artifacts.register(file.into(), vec![], vec![], vec![]);
        assert_eq!(artifacts.position(file, 5).unwrap(), 5);
    }
    #[test]
    fn output_paths_are_relative() {
        for name in ["", "../a", "a/../../b", "/absolute"] {
            assert!(relative(name).is_err());
        }
        assert!(relative("dir/a.js").is_ok());
    }
    #[test]
    fn maps_preserve_unicode_and_empty_sources() {
        for mappings in ["", "AAAA"] {
            let mut bytes = vec![];
            source_map(&mut bytes, "a.ts", "😀\"\n", mappings).unwrap();
            let data: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(
                data["sources"].as_array().unwrap().is_empty(),
                mappings.is_empty()
            );
            if !mappings.is_empty() {
                assert_eq!(data["sourcesContent"][0], "😀\"\n");
            }
        }
    }
    #[test]
    fn append_after_stripping_only_final_directive() {
        let mut code =
            "const s = '//# sourceMappingURL=x';\n//# sourceMappingURL=a.js.map".to_owned();
        finish_code(&mut code, vec![("T".into(), "var T;".into())]);
        assert_eq!(code, "const s = '//# sourceMappingURL=x';\n\nvar T;\n");
    }
}
