//! Keep type declarations outside the checker snapshot and the runtime
//! module graph. npm consumes them with the module, Remix shares them
//! across independently compiled routes through the manifest.
use crate::{maps, Bindings};
use std::{
    collections::HashMap,
    fs,
    io::{BufWriter, Write},
    path::{Component, Path, PathBuf},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
// Property spellings may include lone UTF-16 surrogates. Retain the
// checker's escaped JSON so they survive without conversion to UTF-8.
pub type Metadata = (String, String, String, Option<String>);
pub type Module = (String, String, String, maps::Request);

pub struct Artifacts {
    directory: PathBuf,
    remix: bool,
    modules: Bindings,
    shared: Bindings,
    local: HashMap<String, Bindings>,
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
    pub fn register(&mut self, file: String, definitions: Bindings) {
        if self.remix {
            self.shared.extend(definitions);
        } else if !definitions.is_empty() {
            self.local.insert(file, definitions);
        }
    }
    pub fn write(&mut self, (file, source, name, request): Module) -> Result<()> {
        let basename = relative(&source)?
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid source name")?;
        let dest = self.directory.join("modules").join(relative(&name)?);
        let (mut code, mappings, content) = maps::remap(request)?;
        finish_code(&mut code, self.local.remove(&file).unwrap_or_default());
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
    pub fn manifest(&self, (properties, slots, spellings, private): Metadata) -> Result<()> {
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
