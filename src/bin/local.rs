//! Local-only host for the open-source engine. Stdin/stdout use JSON lines;
//! any UI is a separate local process, with no login or upload subsystem.
use execution_engine::{
    identify,
    job::Outcome,
    orchestrator::{partial_main_phase_set, Orchestrator},
    procedure::{
        expand::{FsSequenceLocator, SequenceLocator},
        loader::{load_procedure_definition, load_procedure_definition_with},
        schema::PhaseDefinition,
        ProcedureDefinition, PythonPackageLocator, UnitConfig,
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

fn load_for_run(path: &Path, python: PathBuf) -> Result<(ProcedureDefinition, PathBuf), String> {
    // Resolve the absolute path, but not symlinks: venv/bin/python often
    // links to the base interpreter and requires its own path.
    let python = std::path::absolute(python).map_err(|e| format!("Python executable: {e}"))?;
    if let Some(error) = execution_engine::path_utils::diagnose_interpreter(&python) {
        return Err(error);
    }
    let procedure = load_procedure_definition_with(path, &PythonPackageLocator::new(&python))?;
    Ok((procedure, python))
}

fn preview_scope(
    procedure: &ProcedureDefinition,
    target: &str,
    by_name: bool,
) -> Result<Value, String> {
    let mut matches = procedure.main.iter().filter(|phase| {
        if by_name {
            phase.source.is_none() && phase.name == target
        } else {
            phase.key == target
        }
    });
    let selected = matches.next().ok_or_else(|| {
        format!("'{target}' is not a Main phase. Only individual Main phases can be debugged.")
    })?;
    if matches.next().is_some() {
        return Err(format!(
            "Multiple Main phases match '{target}'. Set and use an explicit key."
        ));
    }
    if selected.should_skip() {
        return Err(format!(
            "Main phase '{}' is disabled or skipped",
            selected.key
        ));
    }
    let keys = partial_main_phase_set(procedure, &selected.key)?;
    let item = |phase: &PhaseDefinition| {
        json!({
            "key": phase.key,
            "name": phase.name,
            "enabled": !phase.should_skip(),
            "target": phase.key == selected.key,
        })
    };
    Ok(json!({
        "mode": "phase_preview",
        "phase_key": selected.key,
        "setup": procedure.setup.iter().map(item).collect::<Vec<_>>(),
        "main": procedure.main.iter().filter(|phase| keys.contains(&phase.key)).map(item).collect::<Vec<_>>(),
        "teardown": procedure.teardown.iter().map(item).collect::<Vec<_>>(),
    }))
}

async fn run(
    path: &Path,
    python: PathBuf,
    dir: &Path,
    output: Arc<Output>,
    phase: Option<&str>,
) -> Result<Option<Outcome>, String> {
    let (procedure, python) = load_for_run(path, python)?;
    // Refuse an invalid/disabled selection before reporting, spawning
    // Python workers, or asking the operator to connect anything.
    let scope = phase
        .map(|key| preview_scope(&procedure, key, false))
        .transpose()?;
    let targets = phase.map(str::to_string).into_iter().collect::<Vec<_>>();
    let execution = procedure.execution.clone().unwrap_or_default();
    let run_id = uuid::Uuid::new_v4().to_string();
    let report_dir = if scope.is_some() {
        dir.join("phase-previews")
    } else {
        dir.to_path_buf()
    }
    .join(&run_id);
    fs::create_dir_all(report_dir.join("attachments")).map_err(|e| e.to_string())?;
    let report_path = report_dir.join("events.ndjson");
    let report_file = File::create(&report_path).map_err(|e| format!("Local report: {e}"))?;
    *output.report.lock().expect("report lock") = Some(Ok(report_file));
    let mode = if scope.is_some() {
        "phase_preview"
    } else {
        "full"
    };
    output.event(json!({
        "type":"local_run","run_id":run_id,"report":report_path,
        "mode":mode,"phase_key":phase,"scope":scope
    }));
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
            .submit_procedure(slot_keys, execution.strategy, identities, &targets)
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
    output.event(json!({"type":"local_outcome","outcome":outcome,"mode":mode,"phase_key":phase}));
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

struct SequenceDraft {
    path: PathBuf,
    text: String,
    read: std::cell::Cell<bool>,
}

impl SequenceLocator for SequenceDraft {
    fn locate(&self, reference: &str, base_dir: &Path) -> Result<PathBuf, String> {
        FsSequenceLocator.locate(reference, base_dir)
    }

    fn resolves_packages(&self) -> bool {
        false
    }

    fn read(&self, path: &Path) -> io::Result<String> {
        if path.canonicalize()? == self.path {
            self.read.set(true);
            Ok(self.text.clone())
        } else {
            FsSequenceLocator.read(path)
        }
    }
}

fn validate_sequence_draft(procedure: &Path, source: &Path) -> Result<(), String> {
    use io::Read;
    let path = source.canonicalize().map_err(|e| e.to_string())?;
    let mut text = String::new();
    io::stdin()
        .take(2 * 1024 * 1024 + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() > 2 * 1024 * 1024 {
        return Err("Sequence draft exceeds 2 MiB".into());
    }
    let draft = SequenceDraft {
        path,
        text,
        read: std::cell::Cell::new(false),
    };
    load_procedure_definition_with(procedure, &draft)?;
    if !draft.read.get() {
        return Err("The procedure no longer references this sequence".into());
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let output = Arc::new(Output::default());
    let result = match args.as_slice() {
        [command, path] if command == "validate" =>
            load_procedure_definition(Path::new(path)).map(|_| Some(Outcome::Pass)),
        [command, procedure, source] if command == "validate-sequence" =>
            validate_sequence_draft(Path::new(procedure), Path::new(source)).map(|_| Some(Outcome::Pass)),
        [command, path, python, target_mode, target] if command == "preview-plan"
            && (target_mode == "--phase-key" || target_mode == "--phase-name") => {
            let target = target.to_str().ok_or("Phase selector must be UTF-8");
            execution_engine::path_utils::canonicalize_for_spawn(Path::new(path))
                .map_err(|error| error.to_string())
                .and_then(|path| load_for_run(&path, python.into()))
                .and_then(|(procedure, _)| preview_scope(&procedure, target?, target_mode == "--phase-name"))
                .map(|scope| {
                    output.event(json!({"type":"phase_preview_scope","scope":scope}));
                    Some(Outcome::Pass)
                })
        }
        [command, path, python, dir, mode, options @ ..] if command == "run" && mode == "--interactive" => {
            let target: Result<Option<&str>, String> = match options {
                [] => Ok(None),
                [flag, key] if flag == "--phase-key" => key.to_str().map(Some).ok_or_else(|| "Phase key must be UTF-8".into()),
                _ => Err("Expected optional --phase-key MAIN_PHASE_KEY".into()),
            };
            match (execution_engine::path_utils::canonicalize_for_spawn(Path::new(path)), target) {
                (Ok(path), Ok(phase)) => run(&path, python.into(), Path::new(dir), output.clone(), phase).await,
                (Err(e), _) => Err(e.to_string()),
                (_, Err(e)) => Err(e),
            }
        }
        _ => Err("Usage: tofupilot-local validate PROCEDURE | validate-sequence PROCEDURE SOURCE (YAML on stdin) | preview-plan PROCEDURE PYTHON (--phase-key|--phase-name) TARGET | run PROCEDURE PYTHON REPORT_DIR --interactive [--phase-key KEY]".into()),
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
