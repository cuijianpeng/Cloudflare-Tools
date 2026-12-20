use base64::Engine;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use x25519_dalek::{PublicKey, StaticSecret};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const R2_BASE: &str = "https://pub-453eabf12730419aa802d8e819e1333d.r2.dev";
const WARPSCOUT_VERSION: &str = "0.16.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    pub os: String,
    pub arch: String,
    pub data_dir: String,
    pub output_path: String,
    pub warpscout_ready: bool,
    pub warpscout_version: String,
    pub account_ready: bool,
    pub zero_trust_ready: bool,
    pub detected_proxy: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZeroTrustAccount {
    pub private_key: String,
    pub public_key: String,
    pub ip: String,
    pub ipv6: Option<String>,
    pub reserved: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointItem {
    pub endpoint: String,
    pub ping_ms: Option<f64>,
    pub ping_text: String,
    pub seen_as: String,
    pub node: String,
    pub location: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub protocol: String,
    pub total_working: usize,
    pub selected: Vec<EndpointItem>,
    pub output_path: String,
    pub yaml_content: String,
}

fn emit_log(app: &AppHandle, msg: impl Into<String>) {
    let _ = app.emit("warp-log", msg.into());
}

fn get_data_dir() -> Result<PathBuf, String> {
    let base = dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Could not determine local data directory".to_string())?;
    let dir = base.join("warp-node-scanner");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create data dir: {e}"))?;
    Ok(dir)
}

fn warpscout_exe_path(data_dir: &Path) -> PathBuf {
    if cfg!(windows) {
        data_dir.join("warpscout.exe")
    } else {
        data_dir.join("warpscout")
    }
}

fn detect_system_proxy() -> Option<String> {
    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;
        if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
        {
            let enabled: u32 = hkcu.get_value("ProxyEnable").unwrap_or(0);
            if enabled == 1 {
                if let Ok(server) = hkcu.get_value::<String, _>("ProxyServer") {
                    let s = server.trim();
                    if !s.is_empty() {
                        if s.contains('=') {
                            for part in s.split(';') {
                                if let Some(v) = part.strip_prefix("https=") {
                                    return Some(format!("http://{v}"));
                                }
                            }
                            for part in s.split(';') {
                                if let Some(v) = part.strip_prefix("http=") {
                                    return Some(format!("http://{v}"));
                                }
                            }
                            for part in s.split(';') {
                                if let Some(v) = part.strip_prefix("socks=") {
                                    return Some(format!("socks5://{v}"));
                                }
                            }
                        } else if s.contains("://") {
                            return Some(s.to_string());
                        } else {
                            return Some(format!("http://{s}"));
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("scutil").arg("--proxy").output() {
            let text = String::from_utf8_lossy(&out.stdout);
            let get_val = |k: &str| -> Option<String> {
                text.lines().find_map(|line| {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    if parts.len() >= 3 && parts[0] == k {
                        Some(parts[2].to_string())
                    } else {
                        None
                    }
                })
            };
            if get_val("HTTPSEnable").as_deref() == Some("1") {
                if let (Some(h), Some(p)) = (get_val("HTTPSProxy"), get_val("HTTPSPort")) {
                    return Some(format!("http://{h}:{p}"));
                }
            }
            if get_val("HTTPEnable").as_deref() == Some("1") {
                if let (Some(h), Some(p)) = (get_val("HTTPProxy"), get_val("HTTPPort")) {
                    return Some(format!("http://{h}:{p}"));
                }
            }
            if get_val("SOCKSEnable").as_deref() == Some("1") {
                if let (Some(h), Some(p)) = (get_val("SOCKSProxy"), get_val("SOCKSPort")) {
                    return Some(format!("socks5://{h}:{p}"));
                }
            }
        }
    }

    None
}

fn download_url_for_platform() -> Result<(String, bool), String> {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    let (platform, is_zip) = match (os, arch) {
        ("windows", "x86_64") => ("windows_amd64", true),
        ("windows", "aarch64") => ("windows_arm64", true),
        ("macos", "aarch64") => ("darwin_arm64", false),
        ("macos", "x86_64") => ("darwin_amd64", false),
        ("linux", "x86_64") => ("linux_amd64", false),
        ("linux", "aarch64") => ("linux_arm64", false),
        _ => return Err(format!("Unsupported platform: {os}/{arch}")),
    };
    let ext = if is_zip { "zip" } else { "tar.gz" };
    Ok((
        format!("{R2_BASE}/warpscout_{WARPSCOUT_VERSION}_{platform}.{ext}"),
        is_zip,
    ))
}

fn run_warpscout_stream(
    app: &AppHandle,
    exe: &Path,
    cwd: &Path,
    args: &[&str],
) -> Result<i32, String> {
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start warpscout: {e}"))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let t_out = std::thread::spawn(move || {
        if let Some(out) = stdout {
            let reader = BufReader::new(out);
            for line in reader.lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    emit_log(&app_out, line);
                }
            }
        }
    });

    let app_err = app.clone();
    let t_err = std::thread::spawn(move || {
        if let Some(err) = stderr {
            let reader = BufReader::new(err);
            for line in reader.lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    emit_log(&app_err, line);
                }
            }
        }
    });

    let status = child
        .wait()
        .map_err(|e| format!("Failed waiting for warpscout: {e}"))?;
    let _ = t_out.join();
    let _ = t_err.join();

    Ok(status.code().unwrap_or(-1))
}

fn get_yaml_value(text: &str, key: &str) -> Option<String> {
    let pattern = format!(r"(?m)^\s*{}\s*:\s*(\S+)", regex::escape(key));
    let re = Regex::new(&pattern).ok()?;
    let caps = re.captures(text)?;
    let raw = caps.get(1)?.as_str().trim();
    Some(raw.trim_matches('"').trim_matches('\'').to_string())
}

fn quote_yaml(val: &str) -> String {
    format!("'{}'", val.replace('\'', "''"))
}

fn parse_scan_report(report: &str) -> Vec<EndpointItem> {
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut in_table = false;
    let re = Regex::new(
        r"^\s*((?:\d{1,3}\.){3}\d{1,3}:\d{1,5})\s+(\d+(?:\.\d+)?ms|\?)\s+(\S+)\s+(\S+)\s*(.*)$",
    )
    .unwrap();

    for line in report.lines() {
        if line.starts_with("ENDPOINT ") || line.starts_with("ENDPOINT\t") {
            in_table = true;
            continue;
        }
        if line.starts_with("# ") && line.contains("torn down") {
            break;
        }
        if !in_table {
            continue;
        }
        if let Some(caps) = re.captures(line) {
            let endpoint = caps[1].to_string();
            if seen.insert(endpoint.clone()) {
                let ping_text = caps[2].to_string();
                let ping_ms = if ping_text == "?" {
                    None
                } else {
                    ping_text.trim_end_matches("ms").parse::<f64>().ok()
                };
                items.push(EndpointItem {
                    endpoint,
                    ping_ms,
                    ping_text,
                    seen_as: caps[3].to_string(),
                    node: caps[4].to_string(),
                    location: caps[5].trim().to_string(),
                });
            }
        }
    }

    items.sort_by(|a, b| {
        let pa = a.ping_ms.unwrap_or(f64::MAX);
        let pb = b.ping_ms.unwrap_or(f64::MAX);
        pa.partial_cmp(&pb)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.endpoint.cmp(&b.endpoint))
    });
    items
}

fn node_to_zh(colo: &str) -> &str {
    match colo {
        "LAX" => "美国洛杉矶",
        "SJC" => "美国圣何塞",
        "SEA" => "美国西雅图",
        "ORD" => "美国芝加哥",
        "EWR" | "JFK" => "美国纽约",
        "IAD" => "美国华盛顿",
        "DFW" => "美国达拉斯",
        "MIA" => "美国迈阿密",
        "ATL" => "美国亚特兰大",
        "NRT" | "HND" => "日本东京",
        "KIX" => "日本大阪",
        "HKG" => "中国香港",
        "SIN" => "新加坡",
        "TPE" => "中国台湾",
        "ICN" => "韩国首尔",
        "FRA" => "德国法兰克福",
        "LHR" => "英国伦敦",
        "AMS" => "荷兰阿姆斯特丹",
        "CDG" => "法国巴黎",
        "SYD" => "澳大利亚悉尼",
        "YYZ" => "加拿大多伦多",
        "YVR" => "加拿大温哥华",
        _ => colo,
    }
}

fn country_to_zh(code: &str) -> &str {
    match code {
        "CN" => "中国",
        "US" => "美国",
        "JP" => "日本",
        "HK" => "香港",
        "SG" => "新加坡",
        "TW" => "台湾",
        "KR" => "韩国",
        "DE" => "德国",
        "GB" => "英国",
        "NL" => "荷兰",
        "FR" => "法国",
        "AU" => "澳大利亚",
        "CA" => "加拿大",
        _ => code,
    }
}

fn format_node_name(proto: &str, idx: usize, item: &EndpointItem, is_zt: bool) -> String {
    let tag = match proto {
        "awg" => "AWG",
        "wg" => "WG",
        "masque" => "MASQUE",
        _ => "H2",
    };
    let brand = if is_zt { "ZT" } else { "WARP" };
    let colo_zh = node_to_zh(&item.node);
    let seen_zh = country_to_zh(&item.seen_as);
    format!("{brand}-{tag}-{:02} {colo_zh} (识别:{seen_zh})", idx + 1)
}

fn build_mihomo_yaml(
    proto: &str,
    best_yaml: &str,
    selected: &[EndpointItem],
    zt: Option<&ZeroTrustAccount>,
) -> Result<String, String> {
    let is_wg_like = proto == "awg" || proto == "wg";
    let use_zt = zt.is_some();

    let private_key = if let Some(acc) = zt.filter(|_| is_wg_like) {
        acc.private_key.clone()
    } else {
        get_yaml_value(best_yaml, "private-key")
            .ok_or_else(|| "best-mihomo.yaml missing private-key".to_string())?
    };
    let public_key = if let Some(acc) = zt.filter(|_| is_wg_like) {
        acc.public_key.clone()
    } else {
        get_yaml_value(best_yaml, "public-key")
            .ok_or_else(|| "best-mihomo.yaml missing public-key".to_string())?
    };
    let ip = if let Some(acc) = zt {
        acc.ip.clone()
    } else {
        get_yaml_value(best_yaml, "ip")
            .ok_or_else(|| "best-mihomo.yaml missing ip".to_string())?
    };
    let ipv6 = if let Some(acc) = zt {
        acc.ipv6.clone()
    } else {
        get_yaml_value(best_yaml, "ipv6")
    };
    let reserved = zt.filter(|_| is_wg_like).and_then(|a| a.reserved.clone());
    let sni = get_yaml_value(best_yaml, "sni");

    let mut awg_options = Vec::new();
    if proto == "awg" {
        let mut in_awg = false;
        for line in best_yaml.lines() {
            if line.trim_start().starts_with("amnezia-wg-option:") {
                in_awg = true;
                awg_options.push("    amnezia-wg-option:".to_string());
                continue;
            }
            if in_awg {
                let leading = line.len() - line.trim_start().len();
                if leading >= 6 && !line.trim().is_empty() {
                    awg_options.push(format!("      {}", line.trim()));
                } else {
                    in_awg = false;
                }
            }
        }
    }

    let node_names: Vec<String> = selected
        .iter()
        .enumerate()
        .map(|(idx, item)| format_node_name(proto, idx, item, use_zt))
        .collect();

    let mut lines = vec![
        "mixed-port: 7890".to_string(),
        "allow-lan: false".to_string(),
        "mode: rule".to_string(),
        "log-level: info".to_string(),
        "".to_string(),
        "proxies:".to_string(),
    ];

    for (idx, item) in selected.iter().enumerate() {
        let mut parts = item.endpoint.split(':');
        let server = parts.next().unwrap_or("");
        let port = parts.next().unwrap_or("");
        let name = &node_names[idx];

        lines.push(format!("  - name: {}", quote_yaml(name)));
        if proto == "awg" || proto == "wg" {
            lines.push("    type: wireguard".to_string());
            lines.push(format!("    private-key: {}", quote_yaml(&private_key)));
            lines.push(format!("    ip: {}", quote_yaml(&ip)));
            if let Some(ref v6) = ipv6 {
                lines.push(format!("    ipv6: {}", quote_yaml(v6)));
            }
            lines.push("    peers:".to_string());
            lines.push(format!("      - server: {server}"));
            lines.push(format!("        port: {port}"));
            lines.push(format!("        public-key: {}", quote_yaml(&public_key)));
            if let Some(ref res) = reserved {
                let res_str: Vec<String> = res.iter().map(|b| b.to_string()).collect();
                lines.push(format!("        reserved: [{}]", res_str.join(", ")));
            }
            lines.push("        allowed-ips: ['0.0.0.0/0']".to_string());
            lines.push("        persistent-keepalive: 25".to_string());
            for opt in &awg_options {
                lines.push(opt.clone());
            }
            lines.push("    udp: true".to_string());
            lines.push("    remote-dns-resolve: true".to_string());
            lines.push("    dns: [1.1.1.1, 1.0.0.1]".to_string());
        } else {
            let sni_val = sni
                .as_deref()
                .ok_or_else(|| "best-mihomo.yaml missing sni".to_string())?;
            lines.push("    type: masque".to_string());
            lines.push(format!("    server: {server}"));
            lines.push(format!("    port: {port}"));
            if proto == "masque-h2" {
                lines.push("    network: h2".to_string());
            }
            lines.push(format!("    sni: {}", quote_yaml(sni_val)));
            lines.push(format!("    private-key: {}", quote_yaml(&private_key)));
            lines.push(format!("    public-key: {}", quote_yaml(&public_key)));
            lines.push(format!("    ip: {}", quote_yaml(&ip)));
            if let Some(ref v6) = ipv6 {
                lines.push(format!("    ipv6: {}", quote_yaml(v6)));
            }
            lines.push("    udp: true".to_string());
            lines.push("    remote-dns-resolve: true".to_string());
            lines.push("    dns: [1.1.1.1, 1.0.0.1]".to_string());
        }
        lines.push("".to_string());
    }

    lines.push("proxy-groups:".to_string());
    lines.push("  - name: WARP-自动优选".to_string());
    lines.push("    type: url-test".to_string());
    lines.push("    proxies:".to_string());
    for name in &node_names {
        lines.push(format!("      - {}", quote_yaml(name)));
    }
    lines.push("    url: https://www.cloudflare.com/cdn-cgi/trace".to_string());
    lines.push("    interval: 300".to_string());
    lines.push("    tolerance: 50".to_string());
    lines.push("".to_string());
    lines.push("rules:".to_string());
    lines.push("  - MATCH,WARP-自动优选".to_string());

    Ok(lines.join("\n") + "\n")
}

#[tauri::command]
fn get_status() -> Result<AppStatus, String> {
    let data_dir = get_data_dir()?;
    let exe = warpscout_exe_path(&data_dir);
    let warpscout_ready = exe.is_file();
    let warpscout_version = if warpscout_ready {
        let mut cmd = Command::new(&exe);
        cmd.arg("version");
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd.output()
            .ok()
            .and_then(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .next()
                    .map(|s| s.trim().to_string())
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| WARPSCOUT_VERSION.to_string())
    } else {
        "Not installed".to_string()
    };

    let account_ready = data_dir.join("warpscout-account.json").is_file();
    let zero_trust_ready = data_dir.join("zero-trust-account.json").is_file();
    let output_path = data_dir.join("warp-multi.yaml");

    Ok(AppStatus {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        data_dir: data_dir.to_string_lossy().to_string(),
        output_path: output_path.to_string_lossy().to_string(),
        warpscout_ready,
        warpscout_version,
        account_ready,
        zero_trust_ready,
        detected_proxy: detect_system_proxy(),
    })
}

#[tauri::command]
async fn prepare_warpscout(app: AppHandle) -> Result<AppStatus, String> {
    tauri::async_runtime::spawn_blocking(move || prepare_warpscout_blocking(app))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

fn prepare_warpscout_blocking(app: AppHandle) -> Result<AppStatus, String> {
    let data_dir = get_data_dir()?;
    let exe = warpscout_exe_path(&data_dir);

    if !exe.is_file() {
        let (url, is_zip) = download_url_for_platform()?;
        emit_log(&app, format!("Downloading warpscout from {url} ..."));

        let mut resp = reqwest::blocking::get(&url)
            .map_err(|e| format!("Download failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Download failed with HTTP {}", resp.status()));
        }
        let mut bytes = Vec::new();
        resp.read_to_end(&mut bytes)
            .map_err(|e| format!("Failed reading download stream: {e}"))?;

        emit_log(&app, format!("Downloaded {} bytes, extracting...", bytes.len()));

        if is_zip {
            let reader = std::io::Cursor::new(bytes);
            let mut archive =
                zip::ZipArchive::new(reader).map_err(|e| format!("Invalid zip: {e}"))?;
            let mut found = false;
            for i in 0..archive.len() {
                let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
                if file.name().ends_with("warpscout.exe") {
                    let mut out = fs::File::create(&exe).map_err(|e| e.to_string())?;
                    std::io::copy(&mut file, &mut out).map_err(|e| e.to_string())?;
                    found = true;
                    break;
                }
            }
            if !found {
                return Err("warpscout.exe not found inside zip archive".to_string());
            }
        } else {
            let gz = flate2::read::GzDecoder::new(std::io::Cursor::new(bytes));
            let mut archive = tar::Archive::new(gz);
            let mut found = false;
            for entry in archive.entries().map_err(|e| e.to_string())? {
                let mut entry = entry.map_err(|e| e.to_string())?;
                let path = entry.path().map_err(|e| e.to_string())?;
                if path.file_name().and_then(|n| n.to_str()) == Some("warpscout") {
                    entry.unpack(&exe).map_err(|e| e.to_string())?;
                    found = true;
                    break;
                }
            }
            if !found {
                return Err("warpscout binary not found inside tar.gz archive".to_string());
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = fs::metadata(&exe).map_err(|e| e.to_string())?.permissions();
                perms.set_mode(0o755);
                fs::set_permissions(&exe, perms).map_err(|e| e.to_string())?;
            }
        }
        emit_log(&app, "warpscout is ready.");
    } else {
        emit_log(&app, "warpscout already installed.");
    }

    get_status()
}

#[tauri::command]
async fn register_account(
    app: AppHandle,
    proxy: Option<String>,
    force_fresh: bool,
) -> Result<AppStatus, String> {
    tauri::async_runtime::spawn_blocking(move || register_account_blocking(app, proxy, force_fresh))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

fn register_account_blocking(
    app: AppHandle,
    proxy: Option<String>,
    force_fresh: bool,
) -> Result<AppStatus, String> {
    let data_dir = get_data_dir()?;
    let exe = warpscout_exe_path(&data_dir);
    if !exe.is_file() {
        return Err("warpscout is not installed yet.".to_string());
    }

    let account_file = data_dir.join("warpscout-account.json");
    if account_file.is_file() && !force_fresh {
        emit_log(&app, "Existing WARP account found; skipping registration.");
        return get_status();
    }

    let effective_proxy = proxy
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(detect_system_proxy);

    let mut code = -1;
    if let Some(ref p) = effective_proxy {
        emit_log(&app, format!("Registering WARP account via proxy {p} ..."));
        let mut args = vec!["register", "-plain", "-proxy", p.as_str()];
        if force_fresh {
            args.push("-fresh");
        }
        code = run_warpscout_stream(&app, &exe, &data_dir, &args)?;
        if code != 0 {
            emit_log(&app, "Proxy registration failed; retrying direct...");
        }
    }

    if code != 0 {
        emit_log(&app, "Registering WARP account directly...");
        let mut args = vec!["register", "-plain"];
        if force_fresh {
            args.push("-fresh");
        }
        code = run_warpscout_stream(&app, &exe, &data_dir, &args)?;
    }

    if code != 0 || !account_file.is_file() {
        return Err("WARP account registration failed. Check proxy or network.".to_string());
    }

    emit_log(&app, "WARP account registered successfully.");
    get_status()
}

#[tauri::command]
async fn register_zero_trust(
    app: AppHandle,
    jwt: String,
    proxy: Option<String>,
) -> Result<AppStatus, String> {
    tauri::async_runtime::spawn_blocking(move || register_zero_trust_blocking(app, jwt, proxy))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

fn extract_jwt(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(idx) = trimmed.find("token=") {
        let after = &trimmed[idx + 6..];
        let end = after
            .find(|c: char| c == '"' || c == '\'' || c == '&' || c.is_whitespace())
            .unwrap_or(after.len());
        return after[..end].to_string();
    }
    trimmed.trim_matches('"').trim_matches('\'').to_string()
}

fn register_zero_trust_blocking(
    app: AppHandle,
    jwt: String,
    proxy: Option<String>,
) -> Result<AppStatus, String> {
    let jwt = extract_jwt(&jwt);
    if jwt.is_empty() {
        return Err("请填写 Zero Trust JWT Token".to_string());
    }

    let data_dir = get_data_dir()?;
    emit_log(&app, "正在生成 Zero Trust X25519 密钥对...");

    let secret = StaticSecret::random_from_rng(rand::rngs::OsRng);
    let public = PublicKey::from(&secret);
    let priv_b64 = base64::engine::general_purpose::STANDARD.encode(secret.to_bytes());
    let pub_b64 = base64::engine::general_purpose::STANDARD.encode(public.as_bytes());

    let effective_proxy = proxy
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(detect_system_proxy);

    let mut builder = reqwest::blocking::Client::builder();
    if let Some(ref p) = effective_proxy {
        emit_log(&app, format!("通过代理 {p} 注册 Zero Trust 设备..."));
        if let Ok(prx) = reqwest::Proxy::all(p) {
            builder = builder.proxy(prx);
        }
    } else {
        emit_log(&app, "正在直连 Cloudflare API 注册 Zero Trust 设备...");
    }

    let client = builder.build().map_err(|e| format!("HTTP client error: {e}"))?;
    let body = serde_json::json!({
        "key": pub_b64,
        "install_id": "",
        "fcm_token": "",
        "tos": "2026-01-01T00:00:00.000Z",
        "type": "Android",
        "locale": "en_US"
    });

    let resp = client
        .post("https://api.cloudflareclient.com/v0a2158/reg")
        .header("CF-Access-Jwt-Assertion", &jwt)
        .header("User-Agent", "okhttp/3.12.1")
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .map_err(|e| format!("Zero Trust 注册请求失败: {e}"))?;

    let status = resp.status();
    let text = resp.text().unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Zero Trust 注册失败 (HTTP {status}): {text}"));
    }

    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("解析响应失败: {e}"))?;

    let v4 = json["config"]["interface"]["addresses"]["v4"]
        .as_str()
        .ok_or_else(|| "响应缺少 IPv4 地址".to_string())?
        .to_string();
    let v6 = json["config"]["interface"]["addresses"]["v6"]
        .as_str()
        .map(|s| s.to_string());
    let peer_pub = json["config"]["peers"][0]["public_key"]
        .as_str()
        .unwrap_or("bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=")
        .to_string();
    let reserved = json["config"]["client_id"].as_str().and_then(|cid| {
        base64::engine::general_purpose::STANDARD
            .decode(cid)
            .ok()
            .filter(|bytes| bytes.len() == 3)
    });

    let acc = ZeroTrustAccount {
        private_key: priv_b64,
        public_key: peer_pub,
        ip: v4,
        ipv6: v6,
        reserved,
    };

    let zt_file = data_dir.join("zero-trust-account.json");
    let serialized =
        serde_json::to_string_pretty(&acc).map_err(|e| format!("序列化失败: {e}"))?;
    fs::write(&zt_file, serialized).map_err(|e| format!("保存 Zero Trust 账号失败: {e}"))?;

    emit_log(&app, format!("Zero Trust 设备注册成功 -> {}", zt_file.display()));
    get_status()
}

#[tauri::command]
async fn scan_endpoints(
    app: AppHandle,
    proto: String,
    sample: u32,
    max_nodes: usize,
    use_zero_trust: Option<bool>,
) -> Result<ScanResult, String> {
    let zt_flag = use_zero_trust.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        scan_endpoints_blocking(app, proto, sample, max_nodes, zt_flag)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

fn scan_endpoints_blocking(
    app: AppHandle,
    proto: String,
    sample: u32,
    max_nodes: usize,
    use_zero_trust: bool,
) -> Result<ScanResult, String> {
    let data_dir = get_data_dir()?;
    let exe = warpscout_exe_path(&data_dir);
    if !exe.is_file() {
        return Err("warpscout is not installed yet.".to_string());
    }
    if !data_dir.join("warpscout-account.json").is_file() {
        return Err("WARP account is not registered yet.".to_string());
    }

    let report_file = data_dir.join("scan-report.txt");
    let best_file = data_dir.join("best-mihomo.yaml");
    let output_file = data_dir.join("warp-multi.yaml");
    let sample_str = sample.clamp(1, 50).to_string();

    let run_scan = |p: &str| -> Result<i32, String> {
        let _ = fs::remove_file(&report_file);
        let _ = fs::remove_file(&best_file);
        emit_log(&app, format!("Scanning with protocol={p}, sample={sample_str}..."));
        let mut args = vec![
            "scan",
            "-p",
            p,
            "-n",
            &sample_str,
            "-plain",
            "-o",
            "scan-report.txt",
            "-conf",
            "best-mihomo.yaml",
            "-conf-type",
            "mihomo",
        ];
        if p == "masque" || p == "masque-h2" {
            args.push("-masque-sni");
            args.push("www.cloudflare.com");
        }
        run_warpscout_stream(&app, &exe, &data_dir, &args)
    };

    let used_proto = if proto == "auto" {
        let code = run_scan("masque")?;
        if code == 0 && report_file.is_file() && best_file.is_file() {
            "masque".to_string()
        } else {
            emit_log(&app, "MASQUE blocked or failed; falling back to AWG...");
            let code2 = run_scan("awg")?;
            if code2 != 0 {
                return Err("Both MASQUE and AWG scans failed.".to_string());
            }
            "awg".to_string()
        }
    } else {
        let code = run_scan(&proto)?;
        if code != 0 {
            return Err(format!("Scan with protocol {proto} failed."));
        }
        proto
    };

    let report_text = fs::read_to_string(&report_file)
        .map_err(|e| format!("Failed reading scan-report.txt: {e}"))?;
    let best_text = fs::read_to_string(&best_file)
        .map_err(|e| format!("Failed reading best-mihomo.yaml: {e}"))?;

    let all_items = parse_scan_report(&report_text);
    if all_items.is_empty() {
        return Err("No working endpoints found in scan report.".to_string());
    }

    let total_working = all_items.len();
    let take_n = max_nodes.clamp(1, 16);
    let selected: Vec<EndpointItem> = all_items.into_iter().take(take_n).collect();

    let zt_account = if use_zero_trust {
        let zt_file = data_dir.join("zero-trust-account.json");
        if zt_file.is_file() {
            let raw = fs::read_to_string(&zt_file)
                .map_err(|e| format!("Failed reading zero-trust-account.json: {e}"))?;
            let acc: ZeroTrustAccount = serde_json::from_str(&raw)
                .map_err(|e| format!("Invalid zero-trust-account.json: {e}"))?;
            emit_log(&app, "已启用 Zero Trust 模式生成 Mihomo 配置。");
            Some(acc)
        } else {
            return Err("已选择 Zero Trust 模式，但尚未注册 Zero Trust 设备，请先填写 JWT 注册。".to_string());
        }
    } else {
        None
    };

    let yaml_content = build_mihomo_yaml(&used_proto, &best_text, &selected, zt_account.as_ref())?;
    fs::write(&output_file, &yaml_content)
        .map_err(|e| format!("Failed writing warp-multi.yaml: {e}"))?;

    emit_log(
        &app,
        format!(
            "Done! Found {total_working} working endpoints, exported top {} to {}",
            selected.len(),
            output_file.display()
        ),
    );

    Ok(ScanResult {
        protocol: used_proto,
        total_working,
        selected,
        output_path: output_file.to_string_lossy().to_string(),
        yaml_content,
    })
}

#[tauri::command]
async fn login_zero_trust_window(
    app: AppHandle,
    team: String,
    proxy: Option<String>,
) -> Result<(), String> {
    let team = team.trim().to_string();
    if team.is_empty() {
        return Err("请填写 Zero Trust 团队名".to_string());
    }

    let login_url_str = format!("https://{team}.cloudflareaccess.com/warp");
    let login_url = url::Url::parse(&login_url_str)
        .map_err(|e| format!("无效的团队名或网址: {e}"))?;

    if let Some(existing) = app.get_webview_window("zt-login") {
        let _ = existing.close();
    }

    emit_log(&app, format!("正在打开 Zero Trust 登录窗口: {login_url_str}"));

    let app_for_nav = app.clone();
    let proxy_for_nav = proxy.clone();
    let handled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let handled_nav = handled.clone();

    WebviewWindowBuilder::new(&app, "zt-login", WebviewUrl::External(login_url))
        .title("Cloudflare Zero Trust 登录")
        .inner_size(520.0, 680.0)
        .center()
        .on_navigation(move |nav_url| {
            let s = nav_url.as_str();
            if s.contains("token=") {
                if !handled_nav.swap(true, std::sync::atomic::Ordering::SeqCst) {
                    let jwt = extract_jwt(s);
                    let app_bg = app_for_nav.clone();
                    let app_emit = app_for_nav.clone();
                    let proxy_bg = proxy_for_nav.clone();
                    if let Some(w) = app_for_nav.get_webview_window("zt-login") {
                        let _ = w.close();
                    }
                    tauri::async_runtime::spawn(async move {
                        let res = tauri::async_runtime::spawn_blocking(move || {
                            register_zero_trust_blocking(app_bg.clone(), jwt, proxy_bg)
                        })
                        .await;
                        match res {
                            Ok(Ok(status)) => {
                                let _ = app_emit.emit("zt-login-done", status);
                            }
                            Ok(Err(err)) => {
                                let _ = app_emit.emit("zt-login-error", err);
                            }
                            Err(e) => {
                                let _ = app_emit
                                    .emit("zt-login-error", format!("Task join error: {e}"));
                            }
                        }
                    });
                }
                return false;
            }
            true
        })
        .build()
        .map_err(|e| format!("无法打开登录窗口: {e}"))?;

    Ok(())
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let url = url.trim();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Invalid URL".to_string());
    }
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_data_dir() -> Result<(), String> {
    let dir = get_data_dir()?;
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_status,
            prepare_warpscout,
            register_account,
            register_zero_trust,
            login_zero_trust_window,
            scan_endpoints,
            open_data_dir,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
