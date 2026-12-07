//! Developer-only manual session with one plug declared by a local procedure.
//! stdin/stdout are JSON lines, and the one service port is allocated by the
//! engine. A call represents a real device action; disconnect is not rollback.
use execution_engine::{
    path_utils::{canonicalize_for_spawn, diagnose_interpreter},
    plugs::{manager::ResourceManager, plug_service::call_plug_method},
    procedure::{
        introspect::{introspect_plug_methods, PlugMethodInfo},
        loader::load_procedure_definition_with,
        resolve_values,
        values::{mask_json, MASK_MIN_LEN},
        ProcedureContext, PythonPackageLocator, ResolvedValue, ResolvedValues, RunContext,
        ValueSource,
    },
    protocol::{PlugRequest, PlugResponse},
    transport, EventSink, ExecutionEvent,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    collections::HashSet,
    env,
    ffi::OsString,
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{io::BufReader, net::TcpStream, sync::mpsc};

const MAX_COMMAND_BYTES: usize = 256 * 1024;
const MAX_ERROR_CHARS: usize = 4000;
const CLEANUP_WAIT: Duration = Duration::from_secs(5);
const CONNECT_BOUND_MS: u64 = 30_000;
const PRIVATE_OVERRIDES: &str = "TP_PLUG_OVERRIDE_JSON";

#[derive(Default)]
struct Output {
    masks: Vec<String>,
}

impl Output {
    fn send(&self, mut value: Value) {
        // Match the engine's mask policy for all stdout, including plug logs.
        mask_json(&mut value, &self.masks);
        if let Ok(data) = serde_json::to_vec(&value) {
            let mut stdout = io::stdout().lock();
            let _ = stdout
                .write_all(&data)
                .and_then(|()| stdout.write_all(b"\n"));
        }
    }
}

impl EventSink for Output {
    fn emit(&self, event: &ExecutionEvent) {
        if let Ok(value) = serde_json::to_value(event) {
            self.send(value);
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum Command {
    Call {
        id: Value,
        method: String,
        #[serde(default)]
        args: Vec<Value>,
        #[serde(default)]
        kwargs: Map<String, Value>,
    },
    Disconnect,
}

enum Input {
    Valid(Command),
    Invalid(String),
}

fn short(value: impl AsRef<str>) -> String {
    value.as_ref().chars().take(MAX_ERROR_CHARS).collect()
}

/// Reading stdin on a detached thread avoids waiting for the pipe to close
/// after Disconnect. Limit the accumulated bytes even if a host sends
/// an arbitrarily long non-terminated line. The runtime owns all process I/O.
fn stdin_messages() -> mpsc::Receiver<Input> {
    let (tx, rx) = mpsc::channel(16);
    std::thread::spawn(move || {
        let stdin = io::stdin();
        let mut guard = stdin.lock();
        let mut line = Vec::new();
        let mut overflow = false;
        loop {
            let (n, completed) = match guard.fill_buf() {
                Ok(chunk) if !chunk.is_empty() => {
                    let end = chunk.iter().position(|&c| c == b'\n').map(|i| i + 1);
                    let n = end.unwrap_or(chunk.len());
                    if !overflow && line.len() + n <= MAX_COMMAND_BYTES {
                        line.extend_from_slice(&chunk[..n]);
                    } else {
                        overflow = true;
                    }
                    (n, end.is_some())
                }
                _ => break,
            };
            guard.consume(n);
            if completed {
                let input = if overflow {
                    Input::Invalid("Request exceeds the local debugger's line size limit".into())
                } else {
                    match serde_json::from_slice(&line) {
                        Ok(command) => Input::Valid(command),
                        Err(err) => Input::Invalid(format!("Invalid debugger request: {err}")),
                    }
                };
                if tx.blocking_send(input).is_err() {
                    return;
                }
                line.clear();
                overflow = false;
            }
        }
        // EOF is always a disconnect; an incomplete command never runs.
    });
    rx
}

fn value_overrides(raw: Option<&OsString>) -> Result<Map<String, Value>, String> {
    let Some(raw) = raw else {
        return Ok(Map::new());
    };
    let raw = raw.to_str().ok_or("Overrides must be UTF-8 JSON")?;
    if raw.len() > MAX_COMMAND_BYTES {
        return Err("Constructor overrides exceed the size limit".into());
    }
    serde_json::from_str(raw).map_err(|_| "Constructor overrides must be a JSON object".into())
}

fn sensitive_key(key: &str) -> bool {
    let s = key.to_lowercase();
    [
        "secret",
        "password",
        "passwd",
        "token",
        "credential",
        "api_key",
        "apikey",
    ]
    .iter()
    .any(|word| s.contains(word))
}

fn collect_masks(value: &Value, sensitive: bool, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, val) in map {
                collect_masks(val, sensitive || sensitive_key(key), out);
            }
        }
        Value::Array(values) => {
            for value in values {
                collect_masks(value, sensitive, out);
            }
        }
        Value::String(s) if sensitive && s.chars().count() >= MASK_MIN_LEN => out.push(s.clone()),
        Value::Number(n) if sensitive && n.to_string().len() >= MASK_MIN_LEN => {
            out.push(n.to_string());
        }
        _ => {}
    }
}

fn option_display(methods: &[PlugMethodInfo]) -> Vec<Value> {
    methods
        .iter()
        .map(|m| {
            let params: Vec<_> = m
                .params
                .iter()
                .map(|p| {
                    let default = if sensitive_key(&p.name) { None } else {p.default_json.as_deref()};
                    json!({
                        "name":p.name,
                        "kind":p.declared_kind.as_deref().unwrap_or(&p.kind),
                        "required":p.required,
                        "annotation":p.annotation,
                        "type":p.annotation,
                        "default_json":default,
                        "default":default.and_then(|value| serde_json::from_str::<Value>(value).ok()),
                        "has_default":default.is_some(),
                    })
                })
                .collect();
            json!({"name":m.name,"doc":m.doc,"params":params})
        })
        .collect()
}

fn public(name: &str) -> bool {
    name.chars().next().is_some_and(|c| c.is_alphabetic())
        && name.chars().all(|c| c.is_alphanumeric() || c == '_')
}

fn valid_id(id: &Value) -> bool {
    id.as_str()
        .is_some_and(|s| !s.is_empty() && s.chars().count() <= 120)
        || id.as_u64().is_some()
        || id.as_i64().is_some()
}

fn emit_result(
    out: &Output,
    id: &Value,
    method: &str,
    elapsed: Duration,
    result: Result<Value, String>,
) {
    let ok = result.is_ok();
    let (result, error) = match result {
        Ok(value) => (Some(value), None),
        Err(error) => (None, Some(short(error))),
    };
    out.send(json!({
        "type":"debug_result","id":id,"method":method,"ok":ok,"result":result,"error":error,
        "ms":elapsed.as_secs_f64()*1000.0,
    }));
}

async fn invoke(
    port: u16,
    method: &str,
    args: &[Value],
    kwargs: &Map<String, Value>,
) -> Result<Value, String> {
    let answer = call_plug_method(
        port,
        method,
        Some(serde_json::to_string(args).map_err(|_e| "Cannot encode arguments")?),
        Some(serde_json::to_string(kwargs).map_err(|_e| "Cannot encode named arguments")?),
    )
    .await?;
    if !answer.success {
        return Err(answer
            .error
            .unwrap_or_else(|| "Plug reported an error".into()));
    }
    match answer.result_json {
        None => Ok(Value::Null),
        Some(json) => serde_json::from_str(&json).map_err(|e| format!("Invalid result JSON: {e}")),
    }
}

async fn verify_runtime_cleanup(port: u16) -> bool {
    // `stop_manual_plug` may return Ok after process escalation. Observe the
    // stronger Cleanup acknowledgement separately: explicit success and
    // finalized from this version's runtime only, not proof of hardware state.
    let request = async {
        let socket = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
            .await
            .map_err(|e| e.to_string())?;
        let (read, mut write) = tokio::io::split(socket);
        transport::write_json_line(&mut write, &PlugRequest::Cleanup).await?;
        transport::read_json_line::<PlugResponse, _>(&mut BufReader::new(read)).await
    };
    matches!(tokio::time::timeout(CLEANUP_WAIT,request).await,
        Ok(Ok(Some(answer))) if answer.success && answer.finalized == Some(true))
}

async fn serve(
    args: Vec<OsString>,
    private: Option<OsString>,
    mut rx: mpsc::Receiver<Input>,
) -> Result<bool, String> {
    let [procedure, python, plug_key, ..] = args.as_slice() else {
        return Err(
            "Usage: tofupilot-plug-debug PROCEDURE PYTHON PLUG_KEY [OVERRIDES_JSON]".into(),
        );
    };
    if args.len() > 4 || (args.len() == 4 && private.is_some()) {
        return Err("Supply at most one constructor overrides object".into());
    }
    let plug_key = plug_key
        .to_str()
        .filter(|key| public(key) || key.starts_with('_'))
        .ok_or("Invalid plug key")?;
    let overrides = value_overrides(private.as_ref().or(args.get(3)))?;
    let procedure = canonicalize_for_spawn(Path::new(procedure)).map_err(|e| e.to_string())?;
    let project = procedure
        .parent()
        .ok_or("Procedure directory is missing")?
        .to_owned();
    // Keep venv/python symlinks intact, matching the execution runner.
    let python = std::path::absolute(PathBuf::from(python)).map_err(|e| e.to_string())?;
    if let Some(error) = diagnose_interpreter(&python) {
        return Err(error);
    }
    let definition =
        load_procedure_definition_with(&procedure, &PythonPackageLocator::new(&python))?;
    let target = definition
        .plugs
        .iter()
        .find(|candidate| candidate.key == plug_key)
        .ok_or_else(|| format!("No declared plug with key {plug_key}"))?;

    let declared = definition.declared_values();
    let provided = |map: &std::collections::BTreeMap<String, _>| {
        map.keys()
            .filter_map(|key| {
                env::var(key)
                    .ok()
                    .map(|value| (key.clone(), ResolvedValue::new(value, ValueSource::Shell)))
            })
            .collect()
    };
    let context = RunContext {
        procedure: ProcedureContext {
            id: definition.id.clone(),
            name: Some(definition.name.clone()),
            version: Some(definition.version.clone()).filter(|s| !s.is_empty()),
        },
        ..Default::default()
    };
    let values = resolve_values(
        &definition,
        context,
        &ResolvedValues {
            config: provided(&declared.config),
            secrets: provided(&declared.secrets),
        },
    )
    .map_err(|e| e.to_string())?;

    let uses_slot = !target.scope_is_execution() && !target.scope_is_station();
    let slots = definition
        .execution
        .as_ref()
        .map(|e| e.slots.as_slice())
        .unwrap_or_default();
    let slot = match (uses_slot, slots) {
        (true, []) => Some(execution_engine::procedure::SlotContext {
            key: "default".into(),
            name: "default".into(),
        }),
        (true, [slot]) => Some(execution_engine::procedure::SlotContext {
            key: slot.key.clone(),
            name: slot.name.clone(),
        }),
        _ => None,
    };
    if slot.is_none() && uses_slot {
        let raw = serde_json::to_value(target).map_err(|e| e.to_string())?;
        use execution_engine::procedure::markers::{markers_in_value, MarkerRef};
        let has_slot_markers = ["config", "env", "identity"].into_iter().any(|field| {
            raw.get(field).is_some_and(|v| {
                markers_in_value(v).into_iter().any(|marker| match marker {
                    MarkerRef::Namespaced { namespace, field } => {
                        namespace == "run" && field.starts_with("slot.")
                    }
                    MarkerRef::SlotAlias | MarkerRef::SlotNameAlias => {
                        field != "config" || !target.with_written_as_config
                    }
                })
            })
        });
        if has_slot_markers {
            return Err("This plug needs a specific fixture slot. Connect from a procedure with one explicit slot.".into());
        }
    }
    let resolved = target.to_resolved_config_json(&project, &values, slot.as_ref())?;
    let root_env = values.expand_env(&definition.env, None);
    let mut masks = values.masked_values();
    collect_masks(&resolved, false, &mut masks);
    collect_masks(&Value::Object(overrides.clone()), false, &mut masks);
    masks.sort_by_key(|value| std::cmp::Reverse(value.len()));
    masks.dedup();
    let output = Arc::new(Output { masks });

    let prepared = session(
        &project,
        python,
        plug_key,
        resolved,
        overrides,
        root_env,
        output.clone(),
        &mut rx,
    )
    .await;
    if let Err(error) = &prepared {
        output.send(json!({"type":"debug_error","error":short(error)}));
    }
    // The event is already emitted with the correct masks; avoid repeating
    // raw plug configuration errors via the top-level error handler.
    Ok(prepared.is_ok())
}

async fn session(
    project: &Path,
    python: PathBuf,
    key: &str,
    mut spawn_config: Value,
    overrides: Map<String, Value>,
    root_env: Vec<(String, String)>,
    out: Arc<Output>,
    rx: &mut mpsc::Receiver<Input>,
) -> Result<(), String> {
    let module = spawn_config
        .get("file")
        .or_else(|| spawn_config.get("module"))
        .and_then(Value::as_str)
        .ok_or("Missing resolved plug module")?;
    let class = spawn_config
        .get("class")
        .and_then(Value::as_str)
        .ok_or("Missing plug class")?;
    let python = Some(python);
    let all = introspect_plug_methods(&python, project, module, class).await?;
    let constructor_names = all
        .iter()
        .find(|p| p.name == "__init__")
        .map(|p| {
            p.params
                .iter()
                .filter(|p| matches!(p.kind.as_str(), "positional_or_keyword" | "keyword_only"))
                .map(|p| p.name.as_str())
                .collect::<HashSet<_>>()
        })
        .unwrap_or_default();
    let mut config = spawn_config
        .get("config")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    for (name, value) in overrides {
        if name == "dashboard"
            || !public(&name)
            || !(constructor_names.contains(name.as_str()) || config.contains_key(&name))
        {
            return Err(format!("Unknown or reserved constructor override: {name}"));
        }
        config.insert(name, value);
    }
    if config.contains_key("dashboard") {
        return Err("Dashboard client is not available in the local debugger".into());
    }
    spawn_config["config"] = Value::Object(config);
    // Protect the local browser session from a YAML timeout spanning an
    // hour. It does not imply plug construction or device commands are safe.
    let ready_ms = spawn_config["init_timeout_ms"]
        .as_u64()
        .unwrap_or(CONNECT_BOUND_MS);
    spawn_config["init_timeout_ms"] = ready_ms.min(CONNECT_BOUND_MS).into();
    let methods: Vec<_> = all.into_iter().filter(|m| public(&m.name)).collect();
    let allowed: HashSet<_> = methods.iter().map(|m| m.name.as_str()).collect();
    let manager = ResourceManager::new_with_python(project.to_owned(), python);
    manager.set_procedure_env(root_env);
    let sink: Arc<dyn EventSink> = out.clone();
    // If Disconnect/EOF arrived while the class was being introspected, do
    // not instantiate. Reject protocol calls until readiness.
    let mut aborted = false;
    loop {
        match rx.try_recv() {
            Ok(Input::Valid(Command::Disconnect))
            | Err(mpsc::error::TryRecvError::Disconnected) => {
                aborted = true;
                break;
            }
            Ok(Input::Valid(Command::Call { id, method, .. })) => emit_result(
                &out,
                &id,
                &method,
                Duration::ZERO,
                Err("Plug not ready".into()),
            ),
            Ok(Input::Invalid(error)) => {
                out.send(json!({"type":"debug_input_error","error":error}))
            }
            Err(mpsc::error::TryRecvError::Empty) => break,
        }
    }
    if aborted {
        out.send(
            json!({"type":"debug_disconnected","cleanup_confirmed":false,
            "runtime_cleanup_confirmed":false,"hardware_safe_confirmed":false,
            "service_stop_requested":false,"error":"Cancelled before connection"}),
        );
        return Ok(());
    }
    let (port, cancelled_start) = {
        // Never drop the engine's startup future while it is spawning and
        // registering the child. Process the cancellation after readiness
        // (or the configured timeout), without briefly offering methods.
        let start = manager.start_manual_plug(key.to_owned(), spawn_config, &sink);
        tokio::pin!(start);
        let mut cancelled = false;
        let port = loop {
            tokio::select! {
                biased;
                next=rx.recv(), if !cancelled => match next {
                    None|Some(Input::Valid(Command::Disconnect))=>cancelled=true,
                    Some(Input::Valid(Command::Call{id,method,..}))=>emit_result(&out,&id,&method,Duration::ZERO,Err("Plug not ready".into())),
                    Some(Input::Invalid(error))=>out.send(json!({"type":"debug_input_error","error":error})),
                },
                result=&mut start=>break result?,
            }
        };
        (port, cancelled)
    };
    if !cancelled_start {
        out.send(json!({"type":"debug_connected","plug":key,"methods":option_display(&methods)}));
    }

    let mut interrupted = false;
    'session: while !cancelled_start {
        let Some(input) = rx.recv().await else { break };
        let Command::Call {
            id,
            method,
            args,
            kwargs,
        } = (match input {
            Input::Valid(value) => value,
            Input::Invalid(error) => {
                out.send(json!({"type":"debug_input_error","error":error}));
                continue;
            }
        })
        else {
            break;
        };
        let refusal = if !valid_id(&id) {
            Some("Request id must be an integer or a nonempty string of at most 120 characters")
        } else if !allowed.contains(method.as_str()) {
            Some("Method not in the public method list")
        } else if args.len() > 256 || kwargs.len() > 256 {
            Some("Too many arguments in the plug call")
        } else {
            None
        };
        if let Some(error) = refusal {
            emit_result(&out, &id, &method, Duration::ZERO, Err(error.into()));
            continue;
        }
        let started = Instant::now();
        let call = invoke(port, &method, &args, &kwargs);
        tokio::pin!(call);
        loop {
            tokio::select! {
                biased;
                result=&mut call=>{
                    emit_result(&out,&id,&method,started.elapsed(),result);
                    break;
                }
                next=rx.recv()=>{
                    match next {
                        None|Some(Input::Valid(Command::Disconnect))=>{
                            interrupted=true;
                            emit_result(&out,&id,&method,started.elapsed(),Err("Disconnected while the call was in progress; the device action may still have occurred".into()));
                            break 'session;
                        }
                        Some(Input::Valid(Command::Call{id,method,..}))=>emit_result(&out,&id,&method,Duration::ZERO,Err("A plug method is already in progress".into())),
                        Some(Input::Invalid(error))=>out.send(json!({"type":"debug_input_error","error":error})),
                    }
                }
            }
        }
    }
    let runtime_cleanup_confirmed = verify_runtime_cleanup(port).await;
    let stopped = manager.stop_manual_plug(key, &sink).await;
    let error = stopped.as_ref().err().map(|e| short(e));
    out.send(
        json!({"type":"debug_disconnected","cleanup_confirmed":runtime_cleanup_confirmed,
        "runtime_cleanup_confirmed":runtime_cleanup_confirmed,"hardware_safe_confirmed":false,
        "service_stop_requested":true,"interrupted_call":interrupted,"cancelled_during_connect":cancelled_start,"error":error}),
    );
    Ok(())
}

fn main() {
    // Read and erase the optional private overrides before any runtime
    // threads or Python children exist. Never pass it to the plug runtime.
    let private = env::var_os(PRIVATE_OVERRIDES);
    env::remove_var(PRIVATE_OVERRIDES);
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(e) => {
            Output::default().send(json!({"type":"debug_error","error":e.to_string()}));
            std::process::exit(2);
        }
    };
    let args = env::args_os().skip(1).collect();
    let result = runtime.block_on(serve(args, private, stdin_messages()));
    match result {
        Ok(true) => {}
        Ok(false) => std::process::exit(2),
        Err(error) => {
            Output::default().send(json!({"type":"debug_error","error":short(error)}));
            std::process::exit(2);
        }
    }
}
