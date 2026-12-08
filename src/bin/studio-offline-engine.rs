//! Offline Studio entrypoint over the upstream TofuPilot execution engine.
//! The browser workbench communicates with it by JSON lines on local pipes.
use execution_engine::{
    identify,
    job::Outcome,
    orchestrator::Orchestrator,
    procedure::{
        loader::{load_procedure_definition, load_procedure_definition_with},
        PythonPackageLocator, UnitConfig,
    },
    ui::{channels, validate_response, UI_RESPONSE_CHANNELS},
    EventSink, ExecutionEvent, IdentifyHost, IdentifyHostError, PromptRequest, SlotRef,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tokio::sync::{oneshot, watch};

struct PendingIdentify {
    sender: oneshot::Sender<HashMap<String, String>>,
    components: Vec<execution_engine::ui::UiComponent>,
}
#[derive(Default)]
struct Output {
    report: Mutex<Option<io::Result<File>>>,
    identify: tokio::sync::Mutex<HashMap<String, PendingIdentify>>,
}
impl Output {
    fn event(&self, value: Value) {
        let mut report = self.report.lock().expect("report lock");
        let Ok(mut line) = serde_json::to_vec(&value) else {
            return;
        };
        line.push(b'\n');
        let _ = io::stdout().lock().write_all(&line);
        if let Some(Ok(file)) = &mut *report {
            if let Err(error) = file.write_all(&line) {
                *report = Some(Err(error));
            }
        }
    }
    fn finish_report(&self) -> Result<(), String> {
        match self.report.lock().expect("report lock").take() {
            Some(Ok(file)) => file.sync_all().map_err(|e| e.to_string()),
            Some(Err(error)) => Err(error.to_string()),
            None => Ok(()),
        }
    }
}
impl EventSink for Output {
    fn emit(&self, event: &ExecutionEvent) {
        if let Ok(value) = serde_json::to_value(event) {
            self.event(value);
        }
    }
}

#[async_trait::async_trait]
impl IdentifyHost for Output {
    async fn prompt(
        &self,
        req: PromptRequest,
    ) -> Result<HashMap<String, String>, IdentifyHostError> {
        let (tx, rx) = oneshot::channel();
        self.identify.lock().await.insert(
            req.request_id.clone(),
            PendingIdentify {
                sender: tx,
                components: req.components.clone(),
            },
        );
        self.event(json!({
            "type":"identify_request", "request_id":req.request_id, "slot_id":req.slot_id,
            "phase_key":req.phase_key, "components":req.components
        }));
        rx.await
            .map_err(|_| IdentifyHostError::Cancelled("Local session closed".into()))
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Input {
    Respond {
        request_id: String,
        values: HashMap<String, String>,
    },
    Press {
        request_id: String,
        name: String,
    },
    Stop,
}
async fn process_input(output: &Output, stop: &watch::Sender<bool>, line: &str) {
    match serde_json::from_str(line) {
        Ok(Input::Respond {
            request_id,
            mut values,
        }) => {
            {
                let mut identities = output.identify.lock().await;
                if let Some(prompt) = identities.get(&request_id) {
                    let errors = validate_response(&prompt.components, &values);
                    if !errors.is_empty() {
                        output.event(json!({"type":"response_error","request_id":request_id,"errors":errors}));
                        return;
                    }
                    if let Some(prompt) = identities.remove(&request_id) {
                        let _ = prompt.sender.send(values);
                        output.event(json!({"type":"response_accepted","request_id":request_id}));
                    }
                    return;
                }
            }
            let mut pending = UI_RESPONSE_CHANNELS.lock().await;
            if let Some(prompt) = pending.get(&request_id) {
                let errors = validate_response(&prompt.components, &values);
                if !errors.is_empty() {
                    output.event(
                        json!({"type":"response_error","request_id":request_id,"errors":errors}),
                    );
                    return;
                }
            }
            if let Some(prompt) = pending.remove(&request_id) {
                drop(pending);
                channels::unregister_ui_channel(&request_id).await;
                values.remove("__bound_measurements__");
                if let Some(bound) = execution_engine::ui::build_bound_measurements_payload(
                    &prompt.components,
                    |component| values.get(&component.key).cloned(),
                ) {
                    values.insert("__bound_measurements__".into(), bound);
                }
                let _ = prompt.sender.send(values);
                output.event(json!({"type":"response_accepted","request_id":request_id}));
            } else {
                output.event(json!({"type":"response_error","request_id":request_id,"error":"Prompt is no longer active"}));
            }
        }
        Ok(Input::Press { request_id, name }) => {
            let _ = channels::press(&request_id, &name);
        }
        Ok(Input::Stop) => {
            let _ = stop.send(true);
        }
        Err(error) => output.event(json!({"type":"input_error","error":error.to_string()})),
    }
}

async fn resolve_units(
    procedure: &execution_engine::procedure::ProcedureDefinition,
    slots: &[execution_engine::procedure::schema::SlotConfig],
    output: &Output,
) -> Result<HashMap<String, execution_engine::unit::UnitInfo>, String> {
    let mut identities = HashMap::new();
    if procedure.unit.is_none() && procedure.operated_by.is_none() {
        return Ok(identities);
    }
    let default_unit: UnitConfig = serde_json::from_value(json!({})).map_err(|e| e.to_string())?;
    let unit = procedure.unit.as_ref().unwrap_or(&default_unit);
    for slot in slots
        .iter()
        .map(Some)
        .chain(slots.is_empty().then_some(None))
    {
        let slot_ref = slot.map(|slot| SlotRef::new(&slot.key, Some(&slot.name)));
        let slot_id = slot.map(|slot| slot.key.clone());
        let info = identify(unit, procedure.operated_by.as_ref(), slot_ref, output)
            .await
            .map_err(|e| e.to_string())?;
        output.event(json!({"type":"local_unit","slot_id":slot_id,"info":info}));
        identities.insert(slot_id.unwrap_or_else(|| "default".into()), info);
    }
    Ok(identities)
}

async fn run(
    path: &Path,
    python: PathBuf,
    dir: &Path,
    output: Arc<Output>,
    only: &[String],
) -> Result<Option<Outcome>, String> {
    // Do not resolve symlinks: venv/bin/python is often a symlink but its
    // own path is needed by Python to find pyvenv.cfg and site packages.
    let python = std::path::absolute(python).map_err(|e| format!("Python executable: {e}"))?;
    if let Some(error) = execution_engine::path_utils::diagnose_interpreter(&python) {
        return Err(error);
    }
    let procedure = load_procedure_definition_with(path, &PythonPackageLocator::new(&python))?;
    let execution = procedure.execution.clone().unwrap_or_default();
    let run_id = uuid::Uuid::new_v4().to_string();
    let report_dir = dir.join(&run_id);
    fs::create_dir_all(report_dir.join("attachments")).map_err(|e| e.to_string())?;
    let report_path = report_dir.join("events.ndjson");
    let report_file = File::create(&report_path).map_err(|e| format!("Local report: {e}"))?;
    *output.report.lock().expect("report lock") = Some(Ok(report_file));
    output.event(json!({"type":"local_run","run_id":run_id,"report":report_path}));
    let (tx, mut rx) = watch::channel(false);
    // Blocking stdio on a dedicated thread avoids Tokio waiting for an
    // open operator pipe to reach EOF when the run has already finished.
    let input_output = output.clone();
    let handle = tokio::runtime::Handle::current();
    std::thread::spawn(move || read_blocking_input(input_output, tx, handle));
    let identities = tokio::select! {
        result = resolve_units(&procedure, &execution.slots, &output) => result?,
        _ = rx.changed() => return Err("Run cancelled before scheduling".into()),
    };
    let slot_keys = if execution.slots.is_empty() {
        vec!["default".to_string()]
    } else {
        execution.slots.iter().map(|s| s.key.clone()).collect()
    };
    let mut engine = Orchestrator::new_with_python(
        execution.workers,
        path.parent()
            .ok_or("Procedure directory is missing")?
            .into(),
        Some(python),
        Some(report_dir.join("attachments")),
        run_id.clone(),
        run_id,
        procedure,
        None,
    );
    engine.set_event_sink(output.clone());
    let result = async {
        engine.initialize().await?;
        engine
            .submit_procedure(slot_keys, execution.strategy, identities, only)
            .await?;
        tokio::select! {
                stats = engine.execute_all() => stats.and_then(|s| {
                if s.total_jobs == 0 {
                    Err("No test jobs were scheduled".into())
                } else {
                    Ok(s.run_outcome)
                }
            }),
                _ = rx.changed() => {
                    engine.state.write().await.request_shutdown(
                        execution_engine::state::ShutdownCause::Operator,
                    );
                    Ok(Some(Outcome::Stop))
                }
        }
    }
    .await;
    let cleanup = engine.shutdown().await;
    let outcome = result?;
    cleanup?;
    output.event(json!({"type":"local_outcome","outcome":outcome}));
    Ok(outcome)
}

fn read_blocking_input(
    output: Arc<Output>,
    stop: watch::Sender<bool>,
    handle: tokio::runtime::Handle,
) {
    use std::io::BufRead;
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        handle.block_on(process_input(&output, &stop, &line));
    }
    let _ = stop.send(true);
}

#[tokio::main]
async fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let output = Arc::new(Output::default());
    let result = match args.as_slice() {
        [command, path] if command == "inspect" => load_procedure_definition(Path::new(path)).map(|plan| {
            output.event(json!({"type":"procedure", "definition":plan}));
            Some(Outcome::Pass)
        }),
        [command, path] if command == "validate-text" => inspect_text(Path::new(path)).map(|_| Some(Outcome::Pass)),
        [command, path, python, key] if command == "plugin" =>
            plugin_session(Path::new(path), python.into(), &key.to_string_lossy(), output.clone()).await,
        [command, path] if command == "validate" =>
            load_procedure_definition(Path::new(path)).map(|_| Some(Outcome::Pass)),
        [command, path, python, dir, phases @ ..] if command == "run" && phases.len() <= 1 =>
            match execution_engine::path_utils::canonicalize_for_spawn(Path::new(path)) {
                Ok(path) => {
                    let only = phases.iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>();
                    run(&path, python.into(), Path::new(dir), output.clone(), &only).await
                },
                Err(e) => Err(e.to_string()),
            },
        _ => Err("Usage: studio-offline-engine [inspect|validate|validate-text] PROCEDURE | run PROCEDURE PYTHON REPORT_DIR [MAIN_PHASE] | plugin PROCEDURE PYTHON KEY".into()),
    };
    if let Err(error) = &result {
        output.event(json!({"type":"local_error","error":error}));
    }
    let report = output.finish_report();
    output.event(json!({"type":"local_finished","report_error":report.as_ref().err()}));
    std::process::exit(match (result, report) {
        (Ok(Some(Outcome::Pass)), Ok(())) => 0,
        (Ok(Some(Outcome::Fail)), Ok(())) => 1,
        (Ok(Some(Outcome::Stop)), Ok(())) => 3,
        _ => 2,
    });
}

fn inspect_text(path: &Path) -> Result<(), String> {
    use execution_engine::procedure::{
        expand::FsSequenceLocator, loader::inspect_procedure_definition_at,
    };
    use std::io::Read;
    let mut text = String::new();
    std::io::stdin()
        .take(2 * 1024 * 1024 + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() > 2 * 1024 * 1024 {
        return Err("YAML is too large".into());
    }
    let inspected = inspect_procedure_definition_at(&text, path.parent(), &FsSequenceLocator);
    if inspected.errors.is_empty() && inspected.definition.is_some() {
        return Ok(());
    }
    Err(inspected
        .errors
        .iter()
        .map(|e| e.render(&path.display().to_string()))
        .collect::<Vec<_>>()
        .join("\n"))
}

async fn plugin_session(
    path: &Path,
    python: PathBuf,
    key: &str,
    output: Arc<Output>,
) -> Result<Option<Outcome>, String> {
    use execution_engine::{
        plugs::plug_service::{call_plug_method, PlugServiceManager},
        procedure::introspect::introspect_plug_methods,
    };
    use std::io::BufRead;
    let path =
        execution_engine::path_utils::canonicalize_for_spawn(path).map_err(|e| e.to_string())?;
    let root = path.parent().ok_or("Procedure directory is missing")?;
    let plan = load_procedure_definition_with(&path, &PythonPackageLocator::new(&python))?;
    let plug = plan
        .plugs
        .iter()
        .find(|p| p.key == key)
        .ok_or("Unknown plug")?;
    let mut config = plug.with.clone().unwrap_or_default();
    let mut lines = io::stdin().lock().lines();
    let request: Value = serde_json::from_str(
        &lines
            .next()
            .ok_or("Missing connect request")?
            .map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let overrides = request
        .get("with")
        .and_then(Value::as_object)
        .ok_or("Expected a JSON object in with")?;
    if overrides.contains_key("dashboard") {
        return Err("Unsupported plug option".into());
    }
    config.extend(overrides.clone());
    let (file, module, class) = match plug.python.installed_module(root) {
        Some((module, class)) => (None, module, class),
        None => {
            let (file, class) = plug.python.parse(root)?;
            (
                Some(file.clone()),
                file.to_string_lossy().into_owned(),
                class,
            )
        }
    };
    let python = Some(python);
    let methods = introspect_plug_methods(&python, root, &module, &class).await?;
    let allowed: Vec<_> = methods
        .iter()
        .filter(|m| !m.name.starts_with('_'))
        .collect();
    let method_info: Vec<_> = allowed
        .iter()
        .map(|m| {
            json!({"name":m.name,"parameters":m.params.iter().map(|p|
        json!({"name":p.name,"required":p.required,"default_json":p.default_json,"kind":p.kind})
    ).collect::<Vec<_>>() })
        })
        .collect();
    let mut full =
        json!({"class":class,"config":config,"env":plug.env,"init_timeout_ms":plug.init_timeout});
    if let Some(file) = file {
        full["file"] = json!(file);
    } else {
        full["module"] = json!(module);
    }
    let mgr = PlugServiceManager::new_with_python(root.into(), python);
    let sink: Arc<dyn EventSink> = output.clone();
    let result = async {
        let port = mgr
            .start_plug_service(key.into(), key.into(), plug.name.clone(), full, None, &sink)
            .await?;
        output.event(json!({"type":"plug_connected","methods":method_info}));
        for line in lines {
            let line = line.map_err(|e| e.to_string())?;
            let request: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
            if request.get("type").and_then(Value::as_str) == Some("disconnect") {
                break;
            }
            let name = request
                .get("method")
                .and_then(Value::as_str)
                .ok_or("Missing method")?;
            if !allowed.iter().any(|m| m.name == name) {
                return Err("Method not available for debug".into());
            }
            let args = request
                .get("args")
                .and_then(Value::as_array)
                .ok_or("Expected args array")?;
            let kwargs = request
                .get("kwargs")
                .and_then(Value::as_object)
                .ok_or("Expected kwargs object")?;
            if kwargs.contains_key("dashboard") {
                return Err("Unsupported method option".into());
            }
            let response = call_plug_method(
                port,
                name,
                Some(json!(args).to_string()),
                Some(json!(kwargs).to_string()),
            )
            .await?;
            output.event(json!({"type":"plug_result","method":name,"response":response}));
        }
        Ok(Some(Outcome::Pass))
    }
    .await;
    let cleanup = mgr.stop_all_services().await;
    result.and_then(|ok| cleanup.map(|_| ok))
}
