use std::{collections::BTreeMap, env, fmt::Write, fs, path::PathBuf};

type Dictionary = BTreeMap<String, String>;

fn read(path: &str) -> String {
    println!("cargo:rerun-if-changed={path}");
    fs::read_to_string(path).unwrap_or_else(|error| panic!("{path}: {error}"))
}

fn component(name: &str) {
    assert!(
        !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':', '\0']),
        "Invalid notebook component {name:?}"
    );
}

// Bake only the native dialog and menu labels into the Rust executable.
// The editor loads the complete JSON dictionary for the active language.
pub fn generate() {
    let labels: BTreeMap<String, [String; 2]> =
        serde_json::from_str(&read("native-labels.json")).unwrap();
    let languages: BTreeMap<String, Dictionary> =
        serde_json::from_str(&read("languages.json")).unwrap();
    let mut out = String::from("const NOTEBOOKS: &[Notebook] = &[\n");
    let mut dictionaries = Vec::new();
    for (i, (tag, folder, files)) in [
        ("en", "Folby Notebook", "SAMPLES_EN"),
        ("ja", "Folby ノート", "SAMPLES_JA"),
    ]
    .iter()
    .enumerate()
    {
        writeln!(out, "({tag:?}, {folder:?}, {files}),").unwrap();
        dictionaries.push(
            labels
                .iter()
                .map(|(k, v)| (k.clone(), v[i].clone()))
                .collect::<Dictionary>(),
        );
    }
    for (tag, language) in languages {
        component(&tag);
        let folder = &language["folder"];
        component(folder);
        let pack: Dictionary = serde_json::from_str(&read(&format!("locales/{tag}.json"))).unwrap();
        writeln!(out, "({tag:?}, {folder:?}, &[").unwrap();
        for key in ["湖上清晨.md", "写作指南.md"] {
            let name = &pack[key];
            component(name);
            assert!(name.ends_with(".md"));
            let file = format!("/notebooks/{tag}/{name}");
            println!("cargo:rerun-if-changed=.{file}");
            writeln!(
                out,
                "({name:?}, include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"),{file:?}))),"
            )
            .unwrap();
        }
        out.push_str("LAKE]),\n");
        dictionaries.push(pack);
    }
    out.push_str(
        "];\nfn native_label(i: usize, key: &'static str) -> &'static str {\nmatch key {\n",
    );
    for key in labels.keys() {
        let words: Vec<_> = dictionaries.iter().map(|dict| &dict[key]).collect();
        writeln!(out, "{key:?} => {words:?}[i],").unwrap();
    }
    out.push_str("_ => key,\n}\n}\n");
    let root = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(root.join("locales.rs"), out).unwrap();
}
