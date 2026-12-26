// Lexicon desktop shell (Tauri v2).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::env;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
#[cfg(target_os = "windows")]
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(target_os = "windows")]
use tauri::webview::PageLoadEvent;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};
#[cfg(target_os = "windows")]
use tauri::{WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

struct BackendState {
    child: Mutex<Option<BackendProcess>>,
    last_activity: Mutex<Instant>,
    tier1_offloaded: Mutex<bool>,
    tier2_offloaded: Mutex<bool>,
    lifecycle: Mutex<()>,
    auth_token: Mutex<String>,
}

impl BackendState {
    fn new() -> Self {
        Self {
            child: Mutex::new(None),
            last_activity: Mutex::new(Instant::now()),
            tier1_offloaded: Mutex::new(false),
            tier2_offloaded: Mutex::new(false),
            lifecycle: Mutex::new(()),
            auth_token: Mutex::new(String::new()),
        }
    }

    fn clear_auth_token(&self) {
        if let Ok(mut auth_lock) = self.auth_token.lock() {
            auth_lock.clear();
        }
    }

    fn set_auth_token(&self, token: String) {
        let mut auth_lock = self
            .auth_token
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *auth_lock = token;
    }

    fn effective_auth_token_at(&self, token_path: Option<&Path>) -> Option<String> {
        let cached = self
            .auth_token
            .lock()
            .ok()
            .map(|t| t.clone())
            .filter(|t| !t.is_empty());
        cached.or_else(|| read_auth_token_from_path(token_path))
    }

    fn resolve_auth_token_at(
        &self,
        token_path: Option<&Path>,
        refresh: bool,
    ) -> Result<String, String> {
        {
            let auth_lock = self
                .auth_token
                .lock()
                .map_err(|_| "backend auth lock is unavailable".to_string())?;
            if !refresh && !auth_lock.is_empty() {
                return Ok(auth_lock.clone());
            }
        }

        if let Some(token) = read_auth_token_from_path(token_path) {
            let mut auth_lock = self
                .auth_token
                .lock()
                .map_err(|_| "backend auth lock is unavailable".to_string())?;
            *auth_lock = token.clone();
            return Ok(token);
        }

        if refresh {
            self.clear_auth_token();
        }

        Err("auth token is not available".to_string())
    }
}

const BACKEND_PORT: u16 = 18000;
const TIER1_LLM_IDLE_SECS: u64 = 5 * 60; // 5 minutes: unload LLM model weights
const TIER2_LT_IDLE_SECS: u64 = 15 * 60; // 15 minutes: stop LanguageTool JVM
const BACKEND_IDLE_POLL: Duration = Duration::from_secs(15);
const DESKTOP_UI_POLL: Duration = Duration::from_millis(1500);
const MAX_BACKEND_RESPONSE_BYTES: usize = 8192;
const OPEN_AI_SETTINGS_ACTION: &str = "open_ai_settings";
const OPEN_AI_SETTINGS_EVENT: &str = "lexicon:open-ai-settings";
const BACKEND_SHUTDOWN_WAIT: Duration = Duration::from_secs(2);
const PROCESS_TERMINATE_WAIT: Duration = Duration::from_secs(3);
const PROCESS_POLL: Duration = Duration::from_millis(50);
const AUTOSTART_ARG: &str = "--autostart";
const MAIN_WINDOW_LABEL: &str = "main";
const NATIVE_PDF_WINDOW_LABEL: &str = "lexicon-pdf-preview";
const AUTH_TOKEN_BYTES: usize = 32;
#[cfg(target_os = "windows")]
const NATIVE_PDF_TIMEOUT: Duration = Duration::from_secs(900);

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

struct PendingNativePdf {
    result: mpsc::Sender<Result<(), String>>,
    started: bool,
}

struct NativePdfState(Mutex<Option<PendingNativePdf>>);

fn resolve_auth_token_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
            return Some(PathBuf::from(local_app_data).join("Lexicon").join("auth_token"));
        }
        if let Ok(app_data) = env::var("APPDATA") {
            return Some(PathBuf::from(app_data).join("Lexicon").join("auth_token"));
        }
        if let Ok(home) = env::var("USERPROFILE") {
            return Some(PathBuf::from(home).join(".lexicon").join("auth_token"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = env::var("HOME") {
            return Some(PathBuf::from(home).join("Library").join("Application Support").join("Lexicon").join("auth_token"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(runtime_dir) = env::var("XDG_RUNTIME_DIR") {
            return Some(PathBuf::from(runtime_dir).join("lexicon").join("auth_token"));
        }
        if let Ok(home) = env::var("HOME") {
            return Some(PathBuf::from(home).join(".local").join("share").join("lexicon").join("auth_token"));
        }
    }
    None
}

fn read_auth_token_from_path(path: Option<&Path>) -> Option<String> {
    let path = path?;
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn remove_auth_token_at(path: Option<&Path>) {
    if let Some(path) = path {
        let _ = std::fs::remove_file(path);
    }
}

fn encode_hex(bytes: &[u8]) -> String {
    const HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX_DIGITS[(byte >> 4) as usize] as char);
        out.push(HEX_DIGITS[(byte & 0x0f) as usize] as char);
    }
    out
}

#[cfg(target_os = "windows")]
fn fill_random_bytes(buffer: &mut [u8]) -> Result<(), String> {
    use std::ffi::c_void;

    type NTSTATUS = i32;
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x00000002;

    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(
            h_algorithm: *mut c_void,
            pb_buffer: *mut u8,
            cb_buffer: u32,
            dw_flags: u32,
        ) -> NTSTATUS;
    }

    // A null algorithm handle selects the system preferred random source.
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status < 0 {
        return Err(format!("BCryptGenRandom failed with status {status}"));
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn fill_random_bytes(buffer: &mut [u8]) -> Result<(), String> {
    let mut file = std::fs::File::open("/dev/urandom")
        .map_err(|error| format!("failed to open /dev/urandom: {error}"))?;
    file.read_exact(buffer)
        .map_err(|error| format!("failed to read /dev/urandom: {error}"))
}

fn generate_auth_token() -> Result<String, String> {
    let mut bytes = [0u8; AUTH_TOKEN_BYTES];
    fill_random_bytes(&mut bytes)?;
    Ok(encode_hex(&bytes))
}

fn post_backend_endpoint(endpoint: &str, token: Option<&str>) -> bool {
    let address: SocketAddr = match format!("127.0.0.1:{BACKEND_PORT}").parse() {
        Ok(address) => address,
        Err(_) => return false,
    };
    let mut stream = match TcpStream::connect_timeout(&address, Duration::from_millis(500)) {
        Ok(stream) => stream,
        Err(_) => return false,
    };
    let auth_header = match token {
        Some(t) if !t.is_empty() => format!("Authorization: Bearer {t}\r\n"),
        _ => String::new(),
    };
    let request = format!(
        "POST {endpoint} HTTP/1.1\r\nHost: 127.0.0.1:{BACKEND_PORT}\r\n{auth_header}Content-Length: 0\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    let mut response = Vec::new();
    let _ = stream.read_to_end(&mut response);
    true
}

fn post_backend_endpoint_with_body_at(
    address: SocketAddr,
    endpoint: &str,
    token: Option<&str>,
    max_bytes: usize,
) -> Option<String> {
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(500)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
    let host = address.to_string();
    let auth_header = match token {
        Some(t) if !t.is_empty() => format!("Authorization: Bearer {t}\r\n"),
        _ => String::new(),
    };
    let request = format!(
        "POST {endpoint} HTTP/1.1\r\nHost: {host}\r\n{auth_header}Content-Length: 0\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return None;
    }
    // Read one byte past the cap so oversized responses fail closed instead of truncating JSON.
    let mut response = Vec::new();
    let mut limited = stream.take((max_bytes as u64).saturating_add(1));
    limited.read_to_end(&mut response).ok()?;
    if response.is_empty() || response.len() > max_bytes {
        return None;
    }
    String::from_utf8(response).ok()
}

fn parse_desktop_ui_action(http_response: &str) -> Option<String> {
    let (head, body) = http_response.split_once("\r\n\r\n")?;
    let status_line = head.lines().next()?;
    let status_code = status_line.split_whitespace().nth(1)?;
    if status_code != "200" {
        return None;
    }
    let parsed: serde_json::Value = serde_json::from_str(body).ok()?;
    match parsed.get("action").and_then(|value| value.as_str()) {
        Some(OPEN_AI_SETTINGS_ACTION) => Some(OPEN_AI_SETTINGS_ACTION.to_string()),
        _ => None,
    }
}

fn launched_from_autostart() -> bool {
    env::args().any(|argument| argument == AUTOSTART_ARG)
}

// Flatpak sets FLATPAK_ID for every process in the sandbox. A Flatpak build
// cannot replace its own files or write the host autostart entry.
fn running_in_flatpak() -> bool {
    env::var_os("FLATPAK_ID").is_some_and(|id| !id.is_empty())
}

#[cfg(target_os = "windows")]
#[cfg_attr(debug_assertions, allow(dead_code))]
fn user_disabled_in_task_manager() -> bool {
    use std::os::windows::process::CommandExt;
    let mut cmd = Command::new("reg");
    cmd.args([
        "query",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
        "/v",
        "Lexicon",
    ]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    if let Ok(output) = cmd.output() {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout).to_uppercase();
            // Windows records byte 0x03 when a user disables a startup entry in Task Manager.
            if text.contains("03000000") || text.contains("REG_BINARY    03") {
                return true;
            }
        }
    }
    false
}

#[cfg(not(target_os = "windows"))]
#[cfg_attr(debug_assertions, allow(dead_code))]
fn user_disabled_in_task_manager() -> bool {
    false
}

fn request_backend_shutdown(token: Option<&str>) -> bool {
    post_backend_endpoint("/shutdown", token)
}

struct BackendProcess {
    child: Child,
    #[cfg(target_os = "windows")]
    job: Option<windows_job::JobHandle>,
}

fn wait_for_child_exit(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) | Err(_) => return true,
            Ok(None) if Instant::now() >= deadline => return false,
            Ok(None) => thread::sleep(PROCESS_POLL),
        }
    }
}

fn terminate_backend_tree(process: &mut BackendProcess) {
    if !wait_for_child_exit(&mut process.child, Duration::ZERO) {
        #[cfg(target_os = "windows")]
        {
            if let Some(job) = process.job.take() {
                job.terminate();
                drop(job);
            } else {
                let _ = process.child.kill();
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = process.child.kill();
        }
    }
    let _ = wait_for_child_exit(&mut process.child, PROCESS_TERMINATE_WAIT);
}

#[cfg_attr(debug_assertions, allow(dead_code))]
fn resolve_bundled_java_home(resource_dir: &std::path::Path) -> String {
    let jre_dir = resource_dir.join("jre");
    let mac_home = jre_dir.join("Contents").join("Home");
    let java_bin = if cfg!(target_os = "windows") {
        "java.exe"
    } else {
        "java"
    };
    let standard_java = jre_dir.join("bin").join(java_bin);
    let mac_java = mac_home.join("bin").join(java_bin);
    // Use Contents/Home only when that bundle contains java.
    // A directory without the binary must not replace jre/bin/java.
    if standard_java.is_file() {
        jre_dir.to_string_lossy().to_string()
    } else if mac_java.is_file() {
        mac_home.to_string_lossy().to_string()
    } else if jre_dir.is_dir() {
        jre_dir.to_string_lossy().to_string()
    } else {
        String::new()
    }
}

fn start_backend(
    _app_handle: &tauri::AppHandle,
) -> Result<(BackendProcess, String), String> {
    let auth_token = generate_auth_token()?;
    #[cfg(not(debug_assertions))]
    let java_home = {
        let resource_dir = _app_handle
            .path()
            .resource_dir()
            .map_err(|error| format!("failed to resolve resource dir: {error}"))?;
        resolve_bundled_java_home(&resource_dir)
    };
    #[cfg(debug_assertions)]
    let java_home = String::new();

    #[cfg(all(unix, not(debug_assertions)))]
    {
        use std::os::unix::fs::PermissionsExt;
        let resource_dir = _app_handle
            .path()
            .resource_dir()
            .map_err(|error| format!("failed to resolve resource dir: {error}"))?;
        let executable = resource_dir
            .join("lexicon-backend")
            .join(if cfg!(target_os = "windows") {
                "lexicon-backend.exe"
            } else {
                "lexicon-backend"
            });
        if let Ok(metadata) = std::fs::metadata(&executable) {
            let mut perms = metadata.permissions();
            if perms.mode() & 0o111 == 0 {
                perms.set_mode(0o755);
                let _ = std::fs::set_permissions(&executable, perms);
            }
        }

        let java_candidates = [
            resource_dir.join("jre").join("bin").join("java"),
            resource_dir.join("jre").join("lib").join("jspawnhelper"),
            resource_dir
                .join("jre")
                .join("Contents")
                .join("Home")
                .join("bin")
                .join("java"),
            resource_dir
                .join("jre")
                .join("Contents")
                .join("Home")
                .join("lib")
                .join("jspawnhelper"),
        ];
        for java_bin in java_candidates {
            if let Ok(metadata) = std::fs::metadata(&java_bin) {
                let mut perms = metadata.permissions();
                if perms.mode() & 0o111 == 0 {
                    perms.set_mode(0o755);
                    std::fs::set_permissions(&java_bin, perms).map_err(|error| {
                        format!(
                            "failed to set Java executable permissions on {}: {error}",
                            java_bin.display()
                        )
                    })?;
                }
            }
        }
    }

    #[cfg(debug_assertions)]
    let mut cmd = {
        let backend_script =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../backend/launcher.py");
        if !backend_script.is_file() {
            return Err(format!(
                "development backend not found at {}",
                backend_script.display()
            ));
        }
        let python = env::var_os("LEXICON_PYTHON").unwrap_or_else(|| "python".into());
        let mut command = Command::new(python);
        command.arg(&backend_script).current_dir(
            backend_script
                .parent()
                .ok_or_else(|| "development backend path has no parent".to_string())?,
        );
        command
    };

    #[cfg(not(debug_assertions))]
    let mut cmd = {
        let resource_dir = _app_handle
            .path()
            .resource_dir()
            .map_err(|error| format!("failed to resolve resource dir: {error}"))?;
        let sidecar_name = if cfg!(target_os = "windows") {
            "lexicon-backend.exe"
        } else {
            "lexicon-backend"
        };
        let sidecar_exe: PathBuf = resource_dir.join("lexicon-backend").join(sidecar_name);
        let command = Command::new(&sidecar_exe);
        command
    };

    // Production uses a dedicated port so a running development backend on
    // 8000 cannot steal the desktop app's requests.
    cmd.env("LEXICON_PORT", BACKEND_PORT.to_string());
    cmd.env("LEXICON_HOST", "127.0.0.1");
    cmd.env("LEXICON_AUTH_TOKEN", &auth_token);
    // Only development builds enable local Vite origins. Packaged builds
    // remove any inherited flag so the handshake rejects localhost origins.
    #[cfg(debug_assertions)]
    cmd.env("LEXICON_DEV_ORIGINS", "1");
    #[cfg(not(debug_assertions))]
    cmd.env_remove("LEXICON_DEV_ORIGINS");
    if !java_home.is_empty() {
        cmd.env("LEXICON_JAVA_HOME", &java_home);
        cmd.env("JAVA_HOME", &java_home);
    }

    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::null());
    cmd.stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    // Remove any leftover token file from a crashed run before wait_for_backend runs.
    remove_auth_token_at(resolve_auth_token_path().as_deref());

    let mut child = cmd
        .spawn()
        .map_err(|error| format!("failed to spawn backend: {error}"))?;

    #[cfg(target_os = "windows")]
    let job = windows_job::assign_child_to_job(&child);

    if let Err(error) = wait_for_backend(&mut child, BACKEND_PORT) {
        let mut process = BackendProcess {
            child,
            #[cfg(target_os = "windows")]
            job,
        };
        terminate_backend_tree(&mut process);
        return Err(error);
    }
    Ok((
        BackendProcess {
            child,
            #[cfg(target_os = "windows")]
            job,
        },
        auth_token,
    ))
}

#[cfg(target_os = "windows")]
mod windows_job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::ptr;

    type HANDLE = *mut std::ffi::c_void;
    type BOOL = i32;
    type DWORD = u32;

    #[repr(C)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: DWORD,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: DWORD,
        affinity: usize,
        priority_class: DWORD,
        scheduling_class: DWORD,
    }

    #[repr(C)]
    struct IO_COUNTERS {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        basic_limit_information: JOBOBJECT_BASIC_LIMIT_INFORMATION,
        io_info: IO_COUNTERS,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: DWORD = 0x00002000;
    const JOBOBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;

    extern "system" {
        fn CloseHandle(handle: HANDLE) -> BOOL;
        fn CreateJobObjectW(job_attributes: *mut std::ffi::c_void, name: *const u16) -> HANDLE;
        fn SetInformationJobObject(
            h_job: HANDLE,
            job_object_information_class: i32,
            lp_job_object_information: *const std::ffi::c_void,
            cb_job_object_information_length: DWORD,
        ) -> BOOL;
        fn AssignProcessToJobObject(h_job: HANDLE, h_process: HANDLE) -> BOOL;
        fn TerminateJobObject(h_job: HANDLE, u_exit_code: u32) -> BOOL;
    }

    pub struct JobHandle(HANDLE);

    // The handle is owned and moved only for process cleanup.
    unsafe impl Send for JobHandle {}

    impl JobHandle {
        pub fn terminate(&self) {
            unsafe {
                let _ = TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for JobHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    pub fn assign_child_to_job(child: &Child) -> Option<JobHandle> {
        unsafe {
            let job = CreateJobObjectW(ptr::null_mut(), ptr::null());
            if job.is_null() {
                return None;
            }

            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            if SetInformationJobObject(
                job,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as DWORD,
            ) == 0
            {
                let _ = CloseHandle(job);
                return None;
            }

            let process_handle = child.as_raw_handle() as HANDLE;
            if AssignProcessToJobObject(job, process_handle) == 0 {
                let _ = CloseHandle(job);
                return None;
            }

            Some(JobHandle(job))
        }
    }
}

fn stop_backend(app_handle: &tauri::AppHandle) {
    if let Some(state) = app_handle.try_state::<BackendState>() {
        let Ok(_lifecycle) = state.lifecycle.lock() else {
            return;
        };
        if let Ok(mut child_lock) = state.child.lock() {
            if let Some(mut process) = child_lock.take() {
                let disk_path = resolve_auth_token_path();
                let token = state.effective_auth_token_at(disk_path.as_deref());
                if request_backend_shutdown(token.as_deref()) {
                    let _ = wait_for_child_exit(&mut process.child, BACKEND_SHUTDOWN_WAIT);
                }
                terminate_backend_tree(&mut process);
                remove_auth_token_at(disk_path.as_deref());
            }
            state.clear_auth_token();
        }
    }
}

fn wait_for_backend(child: &mut Child, port: u16) -> Result<(), String> {
    let address: SocketAddr = format!("127.0.0.1:{port}")
        .parse()
        .map_err(|error| format!("invalid backend address: {error}"))?;
    let deadline = Instant::now() + Duration::from_secs(20);

    while Instant::now() < deadline {
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("failed to inspect backend sidecar: {error}"))?
        {
            return Err(format!(
                "backend sidecar exited before becoming ready: {status}"
            ));
        }
        if TcpStream::connect_timeout(&address, Duration::from_millis(250)).is_ok() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
    }

    Err(format!(
        "backend sidecar did not become ready on 127.0.0.1:{port}"
    ))
}

#[tauri::command]
fn ensure_backend(
    app_handle: tauri::AppHandle,
    touch_activity: Option<bool>,
) -> Result<(), String> {
    let state = app_handle.state::<BackendState>();
    let _lifecycle = state
        .lifecycle
        .lock()
        .map_err(|_| "backend lifecycle lock is unavailable".to_string())?;
    let mut child = state
        .child
        .lock()
        .map_err(|_| "backend process lock is unavailable".to_string())?;

    let mut needs_start = child.is_none();
    if let Some(process) = child.as_mut() {
        match process.child.try_wait() {
            Ok(None) => {}
            Ok(Some(_)) | Err(_) => needs_start = true,
        }
    }

    if needs_start {
        if let Some(mut old_process) = child.take() {
            terminate_backend_tree(&mut old_process);
        }
        state.clear_auth_token();
        let (process, token) = start_backend(&app_handle)?;
        state.set_auth_token(token);
        *child = Some(process);

        if let Ok(mut t1) = state.tier1_offloaded.lock() {
            *t1 = false;
        }
        if let Ok(mut t2) = state.tier2_offloaded.lock() {
            *t2 = false;
        }

        *state
            .last_activity
            .lock()
            .map_err(|_| "backend activity lock is unavailable".to_string())? = Instant::now();
    } else if touch_activity.unwrap_or(true) {
        *state
            .last_activity
            .lock()
            .map_err(|_| "backend activity lock is unavailable".to_string())? = Instant::now();
    }

    Ok(())
}

#[tauri::command]
fn restart_backend(app_handle: tauri::AppHandle) -> Result<(), String> {
    stop_backend(&app_handle);
    ensure_backend(app_handle, Some(true))
}

fn command_owner(command: &str) -> Option<&'static str> {
    match command {
        "ensure_backend"
        | "restart_backend"
        | "get_auth_token"
        | "prepare_for_update"
        | "updates_managed_by_flatpak"
        | "fetch_update"
        | "install_update"
        | "native_pdf_export" => Some(MAIN_WINDOW_LABEL),
        "native_pdf_preview_ready"
        | "native_pdf_save"
        | "native_pdf_failed"
        | "native_pdf_cancel" => Some(NATIVE_PDF_WINDOW_LABEL),
        _ => None,
    }
}

// The capability files apply the same policy. This check keeps commands
// isolated if a capability grants a command to the wrong window.
fn ipc_command_allowed(command: &str, window_label: &str) -> bool {
    command_owner(command) == Some(window_label)
}

fn auth_token_ipc_allowed(window_label: &str) -> bool {
    window_label == "main"
}

#[tauri::command]
fn get_auth_token(
    window: tauri::Window,
    app_handle: tauri::AppHandle,
    refresh: Option<bool>,
) -> Result<String, String> {
    if !auth_token_ipc_allowed(window.label()) {
        return Err("The auth token is only available to the main window.".to_string());
    }
    let state = app_handle.state::<BackendState>();
    let disk_path = resolve_auth_token_path();
    state.resolve_auth_token_at(disk_path.as_deref(), refresh.unwrap_or(false))
}

#[cfg(target_os = "windows")]
fn kill_backend_processes() {
    // Ensure no lingering backend executable processes remain open on Windows
    // and allow Windows kernel time to release file locks on DLLs.
    let _ = Command::new("taskkill")
        .args(["/IM", "lexicon-backend.exe", "/T", "/F"])
        .status();
    thread::sleep(Duration::from_millis(500));
}

#[tauri::command]
fn prepare_for_update(app_handle: tauri::AppHandle) -> Result<(), String> {
    stop_backend(&app_handle);
    #[cfg(target_os = "windows")]
    kill_backend_processes();
    Ok(())
}



fn report_native_pdf_result(app_handle: &tauri::AppHandle, result: Result<(), String>) {
    let sender = app_handle.try_state::<NativePdfState>().and_then(|state| {
        state
            .0
            .lock()
            .ok()
            .and_then(|pending| pending.as_ref().map(|pending| pending.result.clone()))
    });

    if let Some(sender) = sender {
        let _ = sender.send(result);
    }
}

fn clear_native_pdf_request(app_handle: &tauri::AppHandle) {
    if let Some(state) = app_handle.try_state::<NativePdfState>() {
        if let Ok(mut pending) = state.0.lock() {
            *pending = None;
        }
    }
}

#[cfg(target_os = "windows")]
fn start_windows_pdf_print(
    window: tauri::WebviewWindow,
    path: PathBuf,
    result_sender: mpsc::Sender<Result<(), String>>,
) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7,
    };
    use windows::core::{Interface, PCWSTR};

    let start_error_sender = result_sender.clone();
    let callback_sender = result_sender.clone();

    window
        .with_webview(move |webview| {
            let start_result = (|| -> windows::core::Result<()> {
                unsafe {
                    let core: ICoreWebView2_7 = webview
                        .controller()
                        .CoreWebView2()
                        .and_then(|core| core.cast())?;
                    let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
                    let settings = environment.CreatePrintSettings()?;

                    // WebView2 owns the browser date, title, URL, and page number
                    // headers. Disable them so only document content and its CSS
                    // are included in the generated PDF.
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    settings.SetHeaderTitle(PCWSTR::null())?;
                    settings.SetFooterUri(PCWSTR::null())?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetMarginTop(0.0)?;
                    settings.SetMarginBottom(0.0)?;
                    settings.SetMarginLeft(0.0)?;
                    settings.SetMarginRight(0.0)?;

                    let wide_path: Vec<u16> = path
                        .as_os_str()
                        .encode_wide()
                        .chain(std::iter::once(0))
                        .collect();
                    let callback = webview2_com::PrintToPdfCompletedHandler::create(Box::new(
                        move |error_code, succeeded| {
                            let result = if succeeded {
                                Ok(())
                            } else {
                                Err(format!(
                                    "WebView2 PDF export did not complete successfully: {error_code:?}"
                                ))
                            };
                            let _ = callback_sender.send(result);
                            Ok(())
                        },
                    ));

                    core.PrintToPdf(PCWSTR::from_raw(wide_path.as_ptr()), &settings, &callback)
                }
            })();

            if let Err(error) = start_result {
                let _ = start_error_sender
                    .send(Err(format!("WebView2 PDF export failed to start: {error}")));
            }
        })
        .map_err(|error| format!("Could not access the PDF print webview: {error}"))
}

#[tauri::command]
fn native_pdf_preview_ready(app_handle: tauri::AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app_handle;
        return Err("Native PDF export is only available on Windows.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let state = app_handle
            .try_state::<NativePdfState>()
            .ok_or_else(|| "Native PDF export state is unavailable.".to_string())?;

        let pending = state
            .0
            .lock()
            .map_err(|_| "Native PDF export state is unavailable.".to_string())?;
        if pending.is_none() {
            return Err("There is no active native PDF export.".to_string());
        }
        Ok(())
    }
}

#[tauri::command]
async fn native_pdf_save(app_handle: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app_handle;
        return Err("Native PDF export is only available on Windows.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let preview_window = app_handle
            .get_webview_window(NATIVE_PDF_WINDOW_LABEL)
            .ok_or_else(|| "The native PDF preview window is unavailable.".to_string())?;
        let (path_tx, mut path_rx) = tauri::async_runtime::channel(1);
        app_handle
            .dialog()
            .file()
            .set_title("Save PDF")
            .set_file_name("document.pdf")
            .add_filter("PDF document", &["pdf"])
            .set_parent(&preview_window)
            .save_file(move |selected_path| {
                // A non-blocking send avoids panics if the callback runs on a runtime thread.
                let _ = path_tx.try_send(selected_path);
            });
        let Some(selected_path) = path_rx
            .recv()
            .await
            .ok_or_else(|| "The PDF save dialog closed unexpectedly.".to_string())?
        else {
            return Ok(false);
        };

        let mut output_path = selected_path
            .into_path()
            .map_err(|error| format!("Could not read the selected PDF path: {error}"))?;
        if !output_path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
        {
            output_path.set_extension("pdf");
        }

        let result_sender = {
            let state = app_handle
                .try_state::<NativePdfState>()
                .ok_or_else(|| "Native PDF export state is unavailable.".to_string())?;
            let mut pending = state
                .0
                .lock()
                .map_err(|_| "Native PDF export state is unavailable.".to_string())?;
            let pending = pending
                .as_mut()
                .ok_or_else(|| "There is no active native PDF export.".to_string())?;

            if pending.started {
                return Ok(true);
            }
            pending.started = true;
            pending.result.clone()
        };

        if let Err(error) = start_windows_pdf_print(preview_window, output_path, result_sender) {
            report_native_pdf_result(&app_handle, Err(error.clone()));
        }

        Ok(true)
    }
}

#[tauri::command]
fn native_pdf_failed(app_handle: tauri::AppHandle, error: String) -> Result<(), String> {
    report_native_pdf_result(
        &app_handle,
        Err(if error.trim().is_empty() {
            "The native PDF print webview could not prepare the document.".to_string()
        } else {
            error
        }),
    );
    Ok(())
}

#[tauri::command]
fn native_pdf_cancel(app_handle: tauri::AppHandle) -> Result<(), String> {
    report_native_pdf_result(&app_handle, Ok(()));
    Ok(())
}

#[tauri::command]
async fn native_pdf_export(app_handle: tauri::AppHandle, html: String) -> Result<(), String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app_handle, html);
        return Err("Native PDF export is only available on Windows.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        if html.trim().is_empty() {
            return Err("There is no document content to export.".to_string());
        }

        {
            let state = app_handle.state::<NativePdfState>();
            if state
                .0
                .lock()
                .map_err(|_| "Native PDF export state is unavailable.".to_string())?
                .is_some()
            {
                return Err("A PDF export is already in progress.".to_string());
            }
        }

        if let Some(window) = app_handle.get_webview_window(NATIVE_PDF_WINDOW_LABEL) {
            let _ = window.destroy();
        }

        let (result_sender, result_receiver) = mpsc::channel();
        {
            let state = app_handle.state::<NativePdfState>();
            let mut pending = state
                .0
                .lock()
                .map_err(|_| "Native PDF export state is unavailable.".to_string())?;
            if pending.is_some() {
                return Err("A PDF export is already in progress.".to_string());
            }
            *pending = Some(PendingNativePdf {
                result: result_sender,
                started: false,
            });
        }

        let injection_script = serde_json::to_string(&html)
            .map(|html| format!("window.__LEXICON_SET_PRINT_HTML__({html});"))
            .map_err(|error| format!("Could not prepare the PDF document: {error}"))?;
        let injection_script = Arc::new(injection_script);
        let injected = Arc::new(AtomicBool::new(false));
        let app_for_page_load = app_handle.clone();
        let injection_for_page_load = Arc::clone(&injection_script);
        let injected_for_page_load = Arc::clone(&injected);

        let print_window = match WebviewWindowBuilder::new(
            &app_handle,
            NATIVE_PDF_WINDOW_LABEL,
            WebviewUrl::App(PathBuf::from("print.html")),
        )
        .title("PDF Preview")
        .visible(true)
        .on_page_load(move |window, payload| {
            if payload.event() != PageLoadEvent::Finished
                || injected_for_page_load.swap(true, Ordering::SeqCst)
            {
                return;
            }

            if let Err(error) = window.eval(injection_for_page_load.as_ref().clone()) {
                report_native_pdf_result(
                    &app_for_page_load,
                    Err(format!("Could not load the PDF document: {error}")),
                );
            }
        })
        .build()
        {
            Ok(window) => window,
            Err(error) => {
                clear_native_pdf_request(&app_handle);
                return Err(format!("Could not create the PDF print webview: {error}"));
            }
        };

        let result = match tauri::async_runtime::spawn_blocking(move || {
            match result_receiver.recv_timeout(NATIVE_PDF_TIMEOUT) {
                Ok(result) => result,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    Err("The PDF export timed out while preparing the document.".to_string())
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    Err("The PDF export process ended unexpectedly.".to_string())
                }
            }
        })
        .await
        {
            Ok(result) => result,
            Err(error) => Err(format!("The PDF export task failed: {error}")),
        };

        clear_native_pdf_request(&app_handle);
        let _ = print_window.destroy();
        result
    }
}

// ── Release channels (stable / beta) ──────────────────────────────────
//
// Stable builds check the latest GitHub release's updater manifest; beta
// builds check a manifest published to the gh-pages branch. The frontend
// opts users into the beta channel; stable users never hit the beta URL.

const STABLE_UPDATE_ENDPOINT: &str =
    "https://github.com/AashishH15/Lexicon/releases/latest/download/latest.json";
const BETA_UPDATE_ENDPOINT: &str =
    "https://raw.githubusercontent.com/AashishH15/Lexicon/gh-pages/beta.json";

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Preparing,
    Installing,
    Finished,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetadata {
    version: String,
    current_version: String,
    body: String,
}

struct PendingUpdate(Mutex<Option<Update>>);

#[tauri::command]
fn updates_managed_by_flatpak() -> bool {
    running_in_flatpak()
}

#[tauri::command]
async fn fetch_update(
    app: tauri::AppHandle,
    pending: tauri::State<'_, PendingUpdate>,
    beta: bool,
) -> Result<Option<UpdateMetadata>, String> {
    // The Flatpak build gets new versions from a new Flatpak install.
    // The update check must not send a network request there.
    if running_in_flatpak() {
        return Ok(None);
    }
    let endpoint = if beta {
        BETA_UPDATE_ENDPOINT
    } else {
        STABLE_UPDATE_ENDPOINT
    };
    let update = app
        .updater_builder()
        .endpoints(vec![
            Url::parse(endpoint).map_err(|error| error.to_string())?
        ])
        .map_err(|error| error.to_string())?
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;

    let metadata = update.as_ref().map(|update| UpdateMetadata {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        body: update.body.clone().unwrap_or_default(),
    });

    *pending
        .0
        .lock()
        .map_err(|_| "update state lock is unavailable".to_string())? = update;
    Ok(metadata)
}

#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    pending: tauri::State<'_, PendingUpdate>,
    on_event: Channel<DownloadEvent>,
) -> Result<(), String> {
    if running_in_flatpak() {
        return Err("the Flatpak build cannot install updates".to_string());
    }
    let update = pending
        .0
        .lock()
        .map_err(|_| "update state lock is unavailable".to_string())?
        .take()
        .ok_or_else(|| "there is no pending update".to_string())?;

    let mut first_chunk = true;
    let bytes = update
        .download(
            |chunk_length, content_length| {
                if first_chunk {
                    let _ = on_event.send(DownloadEvent::Started { content_length });
                    first_chunk = false;
                }
                let _ = on_event.send(DownloadEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(DownloadEvent::Finished);
            },
        )
        .await
        .map_err(|error| error.to_string())?;

    // Windows installers replace the bundled backend/JRE files. Stop the
    // backend explicitly before installing so its DLLs are no longer locked.
    let _ = on_event.send(DownloadEvent::Preparing);
    stop_backend(&app);
    #[cfg(target_os = "windows")]
    kill_backend_processes();

    let _ = on_event.send(DownloadEvent::Installing);
    update.install(bytes).map_err(|error| error.to_string())?;
    Ok(())
}

fn start_idle_monitor(app_handle: tauri::AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(BACKEND_IDLE_POLL);
        let Some(state) = app_handle.try_state::<BackendState>() else {
            continue;
        };
        // Keep the sidecar running while the tray app is active. The extension
        // cannot invoke the Tauri command that starts the sidecar.
        if state.child.lock().map_or(true, |child| child.is_none()) {
            continue;
        }
        let Ok(last_activity) = state.last_activity.lock() else {
            continue;
        };
        let elapsed = last_activity.elapsed();

        let disk_path = resolve_auth_token_path();
        let token = state.effective_auth_token_at(disk_path.as_deref());

        if elapsed >= Duration::from_secs(TIER2_LT_IDLE_SECS) {
            if let Ok(mut t2) = state.tier2_offloaded.lock() {
                if !*t2 {
                    if post_backend_endpoint("/languagetool/unload", token.as_deref()) {
                        *t2 = true;
                    }
                }
            }
        }

        if elapsed >= Duration::from_secs(TIER1_LLM_IDLE_SECS) {
            if let Ok(mut t1) = state.tier1_offloaded.lock() {
                if !*t1 {
                    if post_backend_endpoint("/ai/unload", token.as_deref()) {
                        *t1 = true;
                    }
                }
            }
        }
    });
}

fn start_ui_action_monitor(app_handle: tauri::AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(DESKTOP_UI_POLL);
        let Some(state) = app_handle.try_state::<BackendState>() else {
            continue;
        };
        // Do not touch BackendState::last_activity so idle offload timers keep firing.
        if state.child.lock().map_or(true, |child| child.is_none()) {
            continue;
        }
        let disk_path = resolve_auth_token_path();
        let token = state.effective_auth_token_at(disk_path.as_deref());
        if token.is_none() {
            continue;
        }
        let Ok(address) = format!("127.0.0.1:{BACKEND_PORT}").parse() else {
            continue;
        };
        let Some(response) = post_backend_endpoint_with_body_at(
            address,
            "/desktop/ui-action/claim",
            token.as_deref(),
            MAX_BACKEND_RESPONSE_BYTES,
        ) else {
            continue;
        };
        if parse_desktop_ui_action(&response).as_deref() == Some(OPEN_AI_SETTINGS_ACTION) {
            if let Some(window) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
                // Target only the main window so auxiliary windows never receive it.
                let _ = app_handle.emit_to(MAIN_WINDOW_LABEL, OPEN_AI_SETTINGS_EVENT, ());
                let _ = window.eval("window.dispatchEvent(new Event('resize'));");
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
fn main() {
    let launched_from_autostart = launched_from_autostart();
    let command_handler: Box<tauri::ipc::InvokeHandler<tauri::Wry>> =
        Box::new(tauri::generate_handler![
            ensure_backend,
            restart_backend,
            get_auth_token,
            prepare_for_update,
            updates_managed_by_flatpak,
            fetch_update,
            install_update,
            native_pdf_export,
            native_pdf_preview_ready,
            native_pdf_save,
            native_pdf_failed,
            native_pdf_cancel
        ]);

    tauri::Builder::default()
        // Keep repeated launches from creating duplicate windows. The plugin
        // must be registered before the other plugins so the second process
        // exits before starting the backend or any other app resources.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|argument| argument == AUTOSTART_ARG) {
                return;
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
                let _ = window.eval("window.dispatchEvent(new Event('resize'));");
            }
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args([AUTOSTART_ARG])
                .app_name("Lexicon")
                .build(),
        )
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            #[cfg(not(debug_assertions))]
            {
                // Restore startup registration on launch or update,
                // unless the user disabled Lexicon in their OS startup manager.
                if !running_in_flatpak() && !user_disabled_in_task_manager() {
                    let autolaunch = app.autolaunch();
                    if let Ok(false) = autolaunch.is_enabled() {
                        if let Err(error) = autolaunch.enable() {
                            eprintln!("Warning: failed to restore Lexicon startup: {error}");
                        }
                    }
                }
            }

            #[cfg(debug_assertions)]
            {
                // In development mode, ensure development binaries are not in startup.
                let autolaunch = app.autolaunch();
                if let Ok(true) = autolaunch.is_enabled() {
                    let _ = autolaunch.disable();
                }
            }

            app.manage(BackendState::new());
            app.manage(PendingUpdate(Mutex::new(None)));
            app.manage(NativePdfState(Mutex::new(None)));
            let handle_clone = app.handle().clone();
            thread::spawn(move || {
                if let Some(state) = handle_clone.try_state::<BackendState>() {
                    let Ok(_lifecycle) = state.lifecycle.lock() else {
                        return;
                    };
                    if let Ok(mut child_lock) = state.child.lock() {
                        if child_lock.is_none() {
                            match start_backend(&handle_clone) {
                                Ok((child, token)) => {
                                    state.set_auth_token(token);
                                    *child_lock = Some(child);
                                }
                                Err(error) => {
                                    eprintln!(
                                        "Warning: initial backend sidecar start failed: {error}"
                                    );
                                }
                            }
                        }
                    }
                }
            });
            start_idle_monitor(app.handle().clone());
            start_ui_action_monitor(app.handle().clone());

            let open_item = MenuItemBuilder::with_id("open", "Open Lexicon").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit Lexicon").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&open_item, &quit_item])
                .build()?;

            let mut tray = TrayIconBuilder::with_id("lexicon-tray")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .tooltip("Lexicon")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                            let _ = window.eval("window.dispatchEvent(new Event('resize'));");
                        }
                    }
                    "quit" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.hide();
                        }
                        stop_backend(app);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                            let _ = window.eval("window.dispatchEvent(new Event('resize'));");
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                if launched_from_autostart {
                    let _ = window.hide();
                } else {
                    let _ = window.show();
                }
            }

            Ok(())
        })
        .invoke_handler(move |invoke| {
            let window = invoke.message.webview_ref().window();
            if !ipc_command_allowed(invoke.message.command(), window.label()) {
                invoke
                    .resolver
                    .reject("This window must not use this command.");
                // `true` tells Tauri that this handler sent the response.
                return true;
            }
            command_handler(invoke)
        })
        .build(tauri::generate_context!())
        .expect("error while building Lexicon")
        .run(|app_handle, event| match event {
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } => {
                if label == "main" {
                    api.prevent_close();
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.hide();
                    }
                } else if label == NATIVE_PDF_WINDOW_LABEL {
                    report_native_pdf_result(&app_handle, Ok(()));
                }
            }
            RunEvent::ExitRequested { .. } | RunEvent::Exit => {
                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.hide();
                }
                stop_backend(app_handle);
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_auth_token_shape() {
        let token = generate_auth_token().unwrap();
        assert_eq!(token.len(), 64);
        assert!(token
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
    }

    #[test]
    fn test_generate_auth_token_is_unique() {
        let first = generate_auth_token().unwrap();
        let second = generate_auth_token().unwrap();
        assert_ne!(first, second);
    }

    #[test]
    fn test_encode_hex() {
        assert_eq!(encode_hex(&[0x00, 0x0f, 0xa5, 0xff]), "000fa5ff");
    }

    #[test]
    fn test_backend_state_set_auth_token_syncs_cache() {
        let state = BackendState::new();
        state.set_auth_token("generated-token".to_string());
        assert_eq!(
            state.effective_auth_token_at(None).as_deref(),
            Some("generated-token")
        );
        state.set_auth_token("rotated-token".to_string());
        assert_eq!(
            state.effective_auth_token_at(None).as_deref(),
            Some("rotated-token")
        );
    }

    #[test]
    fn test_user_disabled_in_task_manager_execution() {
        // Must execute cleanly without panic.
        let _ = user_disabled_in_task_manager();
    }

    #[test]
    fn test_running_in_flatpak_reads_flatpak_id() {
        // This test is the only test that changes FLATPAK_ID.
        // Parallel tests must not set or remove this variable.
        let original = env::var_os("FLATPAK_ID");

        env::remove_var("FLATPAK_ID");
        assert!(!running_in_flatpak());

        env::set_var("FLATPAK_ID", "");
        assert!(!running_in_flatpak());

        env::set_var("FLATPAK_ID", "io.github.AashishH15.Lexicon");
        assert!(running_in_flatpak());

        match original {
            Some(value) => env::set_var("FLATPAK_ID", value),
            None => env::remove_var("FLATPAK_ID"),
        }
    }

    #[test]
    fn test_resolve_bundled_java_home_finds_macos_bundle() {
        let root = env::temp_dir().join(format!("lexicon-jre-mac-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let mac_home = root.join("jre").join("Contents").join("Home");
        let mac_bin = mac_home.join("bin");
        std::fs::create_dir_all(&mac_bin).unwrap();
        let java_bin = if cfg!(target_os = "windows") {
            "java.exe"
        } else {
            "java"
        };
        std::fs::write(mac_bin.join(java_bin), "").unwrap();

        assert_eq!(resolve_bundled_java_home(&root), mac_home.to_string_lossy());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_resolve_bundled_java_home_prefers_standard_layout() {
        let root = env::temp_dir().join(format!("lexicon-jre-std-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let jre_dir = root.join("jre");
        let std_bin = jre_dir.join("bin");
        let mac_bin = jre_dir.join("Contents").join("Home").join("bin");
        std::fs::create_dir_all(&std_bin).unwrap();
        std::fs::create_dir_all(&mac_bin).unwrap();
        let java_bin = if cfg!(target_os = "windows") {
            "java.exe"
        } else {
            "java"
        };
        std::fs::write(std_bin.join(java_bin), "").unwrap();
        std::fs::write(mac_bin.join(java_bin), "").unwrap();

        assert_eq!(resolve_bundled_java_home(&root), jre_dir.to_string_lossy());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_resolve_bundled_java_home_ignores_empty_contents_home() {
        let root = env::temp_dir().join(format!("lexicon-jre-empty-mac-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let jre_dir = root.join("jre");
        std::fs::create_dir_all(jre_dir.join("Contents").join("Home").join("bin")).unwrap();

        assert_eq!(resolve_bundled_java_home(&root), jre_dir.to_string_lossy());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_resolve_bundled_java_home_returns_empty_when_missing() {
        let root = env::temp_dir().join(format!("lexicon-jre-none-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();

        assert_eq!(resolve_bundled_java_home(&root), "");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_backend_state_clears_and_refreshes_token_across_restarts() {
        let root = env::temp_dir().join(format!("lexicon-auth-refresh-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let token_path = root.join("auth_token");

        std::fs::write(&token_path, "token-session-1\n").unwrap();
        let state = BackendState::new();
        assert_eq!(
            state
                .resolve_auth_token_at(Some(&token_path), false)
                .unwrap(),
            "token-session-1"
        );

        // Clearing cached auth state forces next lookup to read the new disk token.
        std::fs::write(&token_path, "token-session-2\n").unwrap();
        state.clear_auth_token();
        assert_eq!(
            state
                .resolve_auth_token_at(Some(&token_path), false)
                .unwrap(),
            "token-session-2"
        );

        // Explicit refresh bypasses an uninvalidated cached token.
        std::fs::write(&token_path, "token-session-3\n").unwrap();
        assert_eq!(
            state
                .resolve_auth_token_at(Some(&token_path), true)
                .unwrap(),
            "token-session-3"
        );

        // Missing token file during refresh clears stale cache instead of returning it.
        remove_auth_token_at(Some(&token_path));
        assert!(!token_path.exists());
        assert!(state.resolve_auth_token_at(Some(&token_path), true).is_err());
        assert!(state.auth_token.lock().unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_effective_auth_token_falls_back_to_disk_when_cache_empty() {
        let root = env::temp_dir().join(format!("lexicon-auth-fallback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let token_path = root.join("auth_token");
        std::fs::write(&token_path, "disk-token-before-ipc").unwrap();

        let state = BackendState::new();
        assert_eq!(
            state.effective_auth_token_at(Some(&token_path)).as_deref(),
            Some("disk-token-before-ipc")
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    fn capability_json(file_name: &str) -> serde_json::Value {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("capabilities")
            .join(file_name);
        let raw = std::fs::read_to_string(&path).unwrap_or_else(|error| {
            panic!("failed to read capability file {}: {error}", path.display())
        });
        serde_json::from_str(&raw).unwrap_or_else(|error| {
            panic!("failed to parse capability file {}: {error}", path.display())
        })
    }

    fn permission_ids(capability: &serde_json::Value) -> Vec<String> {
        capability["permissions"]
            .as_array()
            .expect("capability permissions must be an array")
            .iter()
            .map(|entry| {
                entry
                    .as_str()
                    .unwrap_or_else(|| panic!("capability permission must be a string: {entry}"))
                    .to_string()
            })
            .collect()
    }

    #[test]
    fn test_main_capability_covers_only_the_main_window() {
        let capability = capability_json("default.json");
        let windows = capability["windows"]
            .as_array()
            .expect("main capability windows must be an array");
        assert_eq!(windows, &vec![serde_json::json!("main")]);
        assert!(!windows
            .iter()
            .any(|window| window.as_str() == Some(NATIVE_PDF_WINDOW_LABEL)));
    }

    #[test]
    fn test_pdf_preview_capability_is_minimal() {
        let capability = capability_json("pdf-preview.json");
        let windows = capability["windows"]
            .as_array()
            .expect("PDF preview capability windows must be an array");
        assert_eq!(
            windows,
            &vec![serde_json::json!(NATIVE_PDF_WINDOW_LABEL)]
        );
        let permissions = permission_ids(&capability);
        assert_eq!(
            permissions,
            [
                "core:default",
                "allow-native-pdf-preview-ready",
                "allow-native-pdf-save",
                "allow-native-pdf-failed",
                "allow-native-pdf-cancel",
            ]
        );
        for forbidden in [
            "process:default",
            "updater:default",
            "opener:default",
            "core:webview:allow-set-webview-zoom",
        ] {
            assert!(
                !permissions.iter().any(|permission| permission == forbidden),
                "PDF preview capability must not include {forbidden}"
            );
        }
    }

    // This table is separate from the production lists so that a change to a
    // command owner must also change the expected result here.
    const EXPECTED_COMMAND_OWNERS: [(&str, &str); 12] = [
        ("ensure_backend", "main"),
        ("restart_backend", "main"),
        ("get_auth_token", "main"),
        ("prepare_for_update", "main"),
        ("updates_managed_by_flatpak", "main"),
        ("fetch_update", "main"),
        ("install_update", "main"),
        ("native_pdf_export", "main"),
        ("native_pdf_preview_ready", NATIVE_PDF_WINDOW_LABEL),
        ("native_pdf_save", NATIVE_PDF_WINDOW_LABEL),
        ("native_pdf_failed", NATIVE_PDF_WINDOW_LABEL),
        ("native_pdf_cancel", NATIVE_PDF_WINDOW_LABEL),
    ];

    fn expected_commands() -> Vec<&'static str> {
        let mut commands: Vec<_> = EXPECTED_COMMAND_OWNERS
            .iter()
            .map(|(command, _)| *command)
            .collect();
        commands.sort_unstable();
        commands
    }

    // A `#[cfg]` attribute inside the list changes the parsed names. The
    // comparison then fails, which keeps the list the same on all platforms.
    fn listed_commands(source: &'static str, list_start: &str) -> Vec<&'static str> {
        let (_, rest) = source
            .split_once(list_start)
            .unwrap_or_else(|| panic!("source must contain {list_start}"));
        let (list, _) = rest
            .split_once(']')
            .expect("the command list must have a closing bracket");
        let mut commands: Vec<_> = list
            .split(',')
            .map(|entry| entry.trim().trim_matches('"'))
            .filter(|entry| !entry.is_empty())
            .collect();
        commands.sort_unstable();
        commands
    }

    #[test]
    fn test_invoke_handler_lists_only_the_expected_commands() {
        assert_eq!(
            listed_commands(include_str!("main.rs"), "generate_handler!["),
            expected_commands()
        );
    }

    #[test]
    fn test_build_manifest_lists_only_the_expected_commands() {
        assert_eq!(
            listed_commands(include_str!("../build.rs"), ".commands(&["),
            expected_commands()
        );
    }

    #[test]
    fn test_compiled_acl_grants_each_command_only_to_its_owner() {
        let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!(test = true);
        let authority = context.runtime_authority_mut();
        let mut mismatches = Vec::new();
        for (command, owner) in EXPECTED_COMMAND_OWNERS {
            for label in ["main", NATIVE_PDF_WINDOW_LABEL, "unknown-window"] {
                let granted = authority
                    .resolve_access(command, label, label, &tauri::ipc::Origin::Local)
                    .is_some();
                if granted != (label == owner) {
                    mismatches.push(format!("{command} on {label}: granted={granted}"));
                }
            }
        }
        assert!(mismatches.is_empty(), "ACL mismatches: {mismatches:#?}");
    }

    #[test]
    fn test_runtime_guard_allows_each_command_only_for_its_owner() {
        let mut mismatches = Vec::new();
        for (command, owner) in EXPECTED_COMMAND_OWNERS {
            for label in ["main", NATIVE_PDF_WINDOW_LABEL, "unknown-window", "", "Main"] {
                let allowed = ipc_command_allowed(command, label);
                if allowed != (label == owner) {
                    mismatches.push(format!("{command} on {label:?}: allowed={allowed}"));
                }
            }
        }
        assert!(mismatches.is_empty(), "guard mismatches: {mismatches:#?}");
    }

    #[test]
    fn test_runtime_guard_rejects_unregistered_commands() {
        for command in ["", "unregistered_command", "Ensure_Backend"] {
            for label in ["main", NATIVE_PDF_WINDOW_LABEL, "unknown-window"] {
                assert!(
                    !ipc_command_allowed(command, label),
                    "{command:?} must not be allowed on {label:?}"
                );
            }
        }
    }

    #[test]
    fn test_auth_token_ipc_allows_only_the_main_window() {
        assert!(auth_token_ipc_allowed("main"));
        assert!(!auth_token_ipc_allowed(NATIVE_PDF_WINDOW_LABEL));
        assert!(!auth_token_ipc_allowed(""));
        assert!(!auth_token_ipc_allowed("Main"));
    }

    fn command_block(source: &str, name: &str) -> (String, String) {
        let normalized = source.replace("\r\n", "\n");
        let section = normalized
            .split("#[tauri::command]")
            .skip(1)
            .find(|chunk| {
                chunk.split_once('{').is_some_and(|(sig, _)| {
                    sig.split(|c: char| !c.is_alphanumeric() && c != '_')
                        .any(|token| token == name)
                })
            })
            .unwrap_or_else(|| panic!("missing #[tauri::command] for {name}"));
        let (signature, after_open) = section
            .split_once('{')
            .unwrap_or_else(|| panic!("missing body for command {name}"));

        // Strip line comments and skip string/char literals while matching the
        // closing brace so later functions cannot satisfy assertions.
        let mut depth = 1usize;
        let mut code_body = String::new();
        let mut chars = after_open.chars().peekable();
        let mut in_string = false;
        let mut in_char = false;
        let mut in_line_comment = false;
        let mut escaped = false;

        while let Some(ch) = chars.next() {
            if in_line_comment {
                if ch == '\n' {
                    in_line_comment = false;
                    code_body.push(ch);
                }
                continue;
            }
            if in_string {
                code_body.push(ch);
                if escaped {
                    escaped = false;
                } else if ch == '\\' {
                    escaped = true;
                } else if ch == '"' {
                    in_string = false;
                }
                continue;
            }
            if in_char {
                code_body.push(ch);
                if escaped {
                    escaped = false;
                } else if ch == '\\' {
                    escaped = true;
                } else if ch == '\'' {
                    in_char = false;
                }
                continue;
            }

            if ch == '/' && chars.peek() == Some(&'/') {
                chars.next();
                in_line_comment = true;
                continue;
            }
            match ch {
                '"' => {
                    in_string = true;
                    code_body.push(ch);
                }
                '\'' => {
                    // Skip char literals like '{' without treating lifetimes like 'static as chars.
                    let mut lookahead = chars.clone();
                    let is_char_literal = match lookahead.next() {
                        Some('\\') => lookahead.nth(1) == Some('\''),
                        Some(_) => lookahead.next() == Some('\''),
                        None => false,
                    };
                    if is_char_literal {
                        in_char = true;
                    }
                    code_body.push(ch);
                }
                '{' => {
                    depth += 1;
                    code_body.push(ch);
                }
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        return (signature.to_string(), code_body);
                    }
                    code_body.push(ch);
                }
                _ => code_body.push(ch),
            }
        }

        panic!("unterminated body for command {name}");
    }

    #[test]
    fn test_native_pdf_save_is_async_and_non_blocking() {
        let (signature, body) = command_block(include_str!("main.rs"), "native_pdf_save");
        let normalized_sig = signature.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(
            normalized_sig.contains("async fn native_pdf_save("),
            "native_pdf_save must be async so it never executes on the main UI thread"
        );
        assert!(
            !body.contains("blocking_save_file") && !body.contains(".blocking_"),
            "native_pdf_save must not call blocking dialog APIs"
        );
        assert!(
            body.contains(".save_file("),
            "native_pdf_save must use the non-blocking save_file callback API"
        );
    }

    #[test]
    fn test_native_pdf_export_sets_preview_window_title() {
        let (_, body) = command_block(include_str!("main.rs"), "native_pdf_export");
        assert!(
            body.contains(".title(\"PDF Preview\")"),
            "native_pdf_export must set the preview window title instead of defaulting to Tauri App"
        );
    }

    #[test]
    fn test_parse_desktop_ui_action_accepts_only_open_ai_settings() {
        assert_eq!(
            parse_desktop_ui_action(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"ok\":true,\"action\":\"open_ai_settings\"}"
            ),
            Some("open_ai_settings".to_string())
        );
        assert_eq!(
            parse_desktop_ui_action("HTTP/1.0 200 OK\r\n\r\n{\"ok\":true,\"action\":null}"),
            None
        );
        assert_eq!(
            parse_desktop_ui_action(
                "HTTP/1.1 200 OK\r\n\r\n{\"ok\":true,\"action\":\"run_shell\"}"
            ),
            None
        );
        assert_eq!(
            parse_desktop_ui_action(
                "HTTP/1.1 401 Unauthorized\r\n\r\n{\"ok\":true,\"action\":\"open_ai_settings\"}"
            ),
            None
        );
        assert_eq!(parse_desktop_ui_action("HTTP/1.1 200 OK\r\n\r\nnot-json"), None);
        assert_eq!(parse_desktop_ui_action("invalid"), None);
    }

    #[test]
    fn test_post_backend_endpoint_with_body_round_trip_and_byte_cap() {
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let n = stream.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            assert!(req.starts_with("POST /desktop/ui-action/claim HTTP/1.1\r\n"));
            assert!(req.contains("Authorization: Bearer test-desktop-token\r\n"));
            assert!(req.contains("Connection: close\r\n"));
            let body = "{\"ok\":true,\"action\":\"open_ai_settings\"}";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(resp.as_bytes()).unwrap();
        });

        let response = post_backend_endpoint_with_body_at(
            addr,
            "/desktop/ui-action/claim",
            Some("test-desktop-token"),
            MAX_BACKEND_RESPONSE_BYTES,
        )
        .unwrap();
        handle.join().unwrap();
        assert_eq!(
            parse_desktop_ui_action(&response).as_deref(),
            Some("open_ai_settings")
        );

        let cap_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let cap_addr = cap_listener.local_addr().unwrap();
        let cap_handle = thread::spawn(move || {
            let (mut stream, _) = cap_listener.accept().unwrap();
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            let big = "a".repeat(MAX_BACKEND_RESPONSE_BYTES + 2048);
            let resp = format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{big}");
            let _ = stream.write_all(resp.as_bytes());
        });

        let capped = post_backend_endpoint_with_body_at(
            cap_addr,
            "/desktop/ui-action/claim",
            None,
            MAX_BACKEND_RESPONSE_BYTES,
        );
        cap_handle.join().unwrap();
        assert!(capped.is_none());
    }
}
