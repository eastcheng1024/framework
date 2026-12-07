use std::{env, fs, path::Path};

fn main() {
    let out = env::var_os("OUT_DIR").expect("OUT_DIR");
    for file in ["tp_worker.py", "tp_plug.py"] {
        let path = format!("python/{file}");
        println!("cargo:rerun-if-changed={path}");
        let mut source = fs::read_to_string(&path).expect("Python runtime source");
        if env::var_os("CARGO_FEATURE_LOCAL_ONLY").is_some() {
            source = source.replace("\r\n", "\n");
            let start = source
                .find("# BEGIN OPTIONAL DASHBOARD CLIENT\n")
                .expect("dashboard start");
            let end_marker = "# END OPTIONAL DASHBOARD CLIENT\n";
            let end = source.find(end_marker).expect("dashboard end") + end_marker.len();
            assert!(end > start);
            source.replace_range(start..end, "");
            let mut lines = source.lines();
            let mut local = String::new();
            let mut replaced = 0;
            while let Some(line) = lines.next() {
                if line.trim() == "# OPTIONAL DASHBOARD INJECTION" {
                    let injection = lines.next().expect("dashboard injection");
                    assert!(injection.trim_end().ends_with("= dashboard_client()"));
                    let indent = &injection[..injection.len() - injection.trim_start().len()];
                    local.push_str(indent);
                    local.push_str("raise RuntimeError(\"This local build does not provide the dashboard parameter\")\n");
                    replaced += 1;
                } else {
                    local.push_str(line);
                    local.push('\n');
                }
            }
            assert_eq!(replaced, 1, "{path}");
            assert!(!local.contains("dashboard_client(") && !local.contains("from tofupilot.v2"));
            source = local;
        }
        fs::write(Path::new(&out).join(file), source).expect("write embedded runtime");
    }
}
