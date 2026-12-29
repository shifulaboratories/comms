//! Finding and checking a Comms server. No Tauri here, so `cargo test` covers
//! it without a window. A port of `apps/desktop/src/servers.js`.

use std::collections::BTreeMap;
use std::time::Duration;

use serde::Serialize;
use url::Url;

/// The port Comms for Mac (and `pnpm start`) listens on unless it was taken.
pub const DEFAULT_PORT: u16 = 3000;

/// What someone might type, turned into the addresses worth trying, best first.
///
/// ```text
///   "mac-mini.local"        → http://mac-mini.local:3000, http://mac-mini.local, https://…
///   "inbox.acme.com"        → https://inbox.acme.com, http://inbox.acme.com:3000, http://…
///   "http://10.0.0.5:3000/" → http://10.0.0.5:3000
/// ```
pub fn candidate_urls(input: &str) -> Vec<String> {
    let raw = input.trim();
    if raw.is_empty() {
        return vec![];
    }
    if has_http_scheme(raw) {
        return safe_url(raw).map(|u| vec![origin(&u)]).unwrap_or_default();
    }
    if has_any_scheme(raw) || raw.to_ascii_lowercase().starts_with("javascript:") {
        return vec![]; // ftp://, file://, javascript:, …
    }
    let Some(url) = safe_url(&format!("http://{raw}")) else {
        return vec![];
    };
    let Some(host) = url.host_str().map(str::to_string) else {
        return vec![];
    };
    if host.is_empty() {
        return vec![];
    }
    if let Some(port) = url.port() {
        return unique(vec![
            format!("http://{host}:{port}"),
            format!("https://{host}:{port}"),
        ]);
    }
    let list = if is_local_host(&host) {
        vec![
            format!("http://{host}:{DEFAULT_PORT}"),
            format!("http://{host}"),
            format!("https://{host}"),
        ]
    } else {
        vec![
            format!("https://{host}"),
            format!("http://{host}:{DEFAULT_PORT}"),
            format!("http://{host}"),
        ]
    };
    unique(
        list.iter()
            .filter_map(|u| safe_url(u))
            .map(|u| origin(&u))
            .collect(),
    )
}

/// Hosts that are only reachable on this network: no public https to expect.
pub fn is_local_host(host: &str) -> bool {
    let h = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    if h == "localhost" || h.ends_with(".local") || h.ends_with(".lan") || h.ends_with(".home") {
        return true;
    }
    if !h.contains('.') && !h.contains(':') {
        return true; // a bare machine name
    }
    if h.starts_with("10.")
        || h.starts_with("127.")
        || h.starts_with("192.168.")
        || h.starts_with("169.254.")
    {
        return true;
    }
    if let Some(rest) = h.strip_prefix("172.") {
        if let Some(n) = rest.split('.').next().and_then(|s| s.parse::<u8>().ok()) {
            if (16..=31).contains(&n) {
                return true;
            }
        }
    }
    h.starts_with("fe80:") || h.starts_with("fd") && h.contains(':') || h == "::1"
}

/// The page a pasted link points at, so an invite or a link to one
/// conversation opens there after connecting. None for a bare address.
pub fn route_from(input: &str) -> Option<String> {
    let raw = input.trim();
    let url = if has_http_scheme(raw) {
        safe_url(raw)
    } else {
        safe_url(&format!("http://{raw}"))
    }?;
    let path = url.path();
    if (path == "/" || path.is_empty()) && url.query().is_none() {
        return None;
    }
    if path.starts_with("/api/") {
        return None;
    }
    let mut route = path.to_string();
    if let Some(q) = url.query() {
        route.push('?');
        route.push_str(q);
    }
    if let Some(f) = url.fragment() {
        route.push('#');
        route.push_str(f);
    }
    Some(route)
}

/// `scheme://host[:port]` of an http(s) address, or None for anything else.
pub fn origin_of(s: &str) -> Option<String> {
    safe_url(s).map(|u| origin(&u))
}

fn origin(u: &Url) -> String {
    u.origin().ascii_serialization()
}

fn safe_url(s: &str) -> Option<Url> {
    let u = Url::parse(s).ok()?;
    matches!(u.scheme(), "http" | "https").then_some(u)
}

fn has_http_scheme(s: &str) -> bool {
    let l = s.to_ascii_lowercase();
    l.starts_with("http://") || l.starts_with("https://")
}

fn has_any_scheme(s: &str) -> bool {
    let Some(i) = s.find("://") else { return false };
    let scheme = &s[..i];
    let mut chars = scheme.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

fn unique(xs: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(xs.len());
    for x in xs {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

fn client(timeout: Duration) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(timeout)
        .connect_timeout(timeout)
        .user_agent(concat!("CommsDesktop/", env!("CARGO_PKG_VERSION")))
        .build()
        .expect("http client")
}

/// Is a Comms server answering at this origin? Comms' health route says
/// `service: "comms-web"`, which tells it apart from anything else on the port.
pub async fn is_comms(origin: &str, timeout: Duration) -> bool {
    let res = match client(timeout)
        .get(format!("{origin}/api/health"))
        .header("accept", "application/json")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return false,
    };
    match res.json::<serde_json::Value>().await {
        Ok(body) => body.get("service").and_then(|v| v.as_str()) == Some("comms-web"),
        Err(_) => false,
    }
}

/// Try each address the input could mean; the first that is Comms wins.
pub async fn resolve_server(input: &str, timeout: Duration) -> Option<String> {
    for origin in candidate_urls(input) {
        if is_comms(&origin, timeout).await {
            return Some(origin);
        }
    }
    None
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Found {
    pub name: String,
    pub url: String,
}

/// Comms for Mac announces itself on the local network as `_comms._tcp`.
/// Look for a few seconds and return what answered, checked.
pub async fn discover(wait: Duration) -> Vec<Found> {
    let seen = tokio::task::spawn_blocking(move || browse(wait))
        .await
        .unwrap_or_default();

    let mut found: BTreeMap<String, Found> = BTreeMap::new();
    for svc in seen {
        let port = if svc.port == 0 {
            DEFAULT_PORT
        } else {
            svc.port
        };
        // Prefer the name (survives the Mac getting a new IP), fall back to the
        // IP when this computer can't resolve .local names.
        let mut tries = vec![];
        let host = svc.host.trim_end_matches('.');
        if !host.is_empty() {
            tries.push(format!("http://{host}:{port}"));
        }
        tries.extend(svc.ipv4.iter().map(|a| format!("http://{a}:{port}")));
        for origin in tries {
            if is_comms(&origin, Duration::from_millis(2500)).await {
                found.insert(
                    origin.clone(),
                    Found {
                        name: pretty_name(&svc.instance, &svc.host),
                        url: origin,
                    },
                );
                break;
            }
        }
    }
    found.into_values().collect()
}

struct Seen {
    instance: String,
    host: String,
    port: u16,
    ipv4: Vec<String>,
}

fn browse(wait: Duration) -> Vec<Seen> {
    use mdns_sd::{ServiceDaemon, ServiceEvent};
    const TYPE: &str = "_comms._tcp.local.";
    let Ok(daemon) = ServiceDaemon::new() else {
        return vec![];
    };
    let Ok(rx) = daemon.browse(TYPE) else {
        let _ = daemon.shutdown();
        return vec![];
    };
    let deadline = std::time::Instant::now() + wait;
    let mut seen = vec![];
    while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(ServiceEvent::ServiceResolved(svc)) => {
                let fullname = svc.get_fullname();
                let instance = mdns_sd::instance_name_unescaped(fullname);
                let mut ipv4: Vec<String> = svc
                    .get_addresses_v4()
                    .iter()
                    .map(|a| a.to_string())
                    .collect();
                ipv4.sort();
                seen.push(Seen {
                    instance,
                    host: svc.get_hostname().to_string(),
                    port: svc.get_port(),
                    ipv4,
                });
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
    let _ = daemon.stop_browse(TYPE);
    let _ = daemon.shutdown();
    seen
}

fn pretty_name(instance: &str, host: &str) -> String {
    let host = host.trim_end_matches('.');
    let host = host
        .strip_suffix(".local")
        .unwrap_or(host)
        .replace('-', " ");
    if !instance.is_empty() && instance != "Comms" {
        instance.to_string()
    } else if !host.is_empty() {
        format!("Comms on {host}")
    } else {
        "Comms".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn local_name_tries_comms_for_mac_port_first_over_http() {
        assert_eq!(
            candidate_urls("office-mac.local"),
            [
                "http://office-mac.local:3000",
                "http://office-mac.local",
                "https://office-mac.local"
            ]
        );
    }

    #[test]
    fn public_name_tries_https_first() {
        assert_eq!(
            candidate_urls(" inbox.acme.com/inbox "),
            [
                "https://inbox.acme.com",
                "http://inbox.acme.com:3000",
                "http://inbox.acme.com"
            ]
        );
    }

    #[test]
    fn full_link_is_used_as_given_path_dropped() {
        assert_eq!(
            candidate_urls("http://10.0.0.5:3000/inbox/abc"),
            ["http://10.0.0.5:3000"]
        );
        assert_eq!(
            candidate_urls("https://abc.trycloudflare.com"),
            ["https://abc.trycloudflare.com"]
        );
    }

    #[test]
    fn host_with_port_tries_http_then_https() {
        assert_eq!(
            candidate_urls("192.168.1.20:3001"),
            ["http://192.168.1.20:3001", "https://192.168.1.20:3001"]
        );
    }

    #[test]
    fn nonsense_gives_nothing_to_try() {
        assert!(candidate_urls("").is_empty());
        assert!(candidate_urls("ftp://x").is_empty());
        assert!(candidate_urls("javascript:alert(1)").is_empty());
    }

    #[test]
    fn local_network_hosts() {
        for h in [
            "localhost",
            "mac-mini.local",
            "macmini",
            "10.1.2.3",
            "192.168.0.4",
            "172.20.0.1",
        ] {
            assert!(is_local_host(h), "{h}");
        }
        for h in ["inbox.acme.com", "8.8.8.8", "172.40.0.1"] {
            assert!(!is_local_host(h), "{h}");
        }
    }

    #[test]
    fn pasted_link_to_a_page_opens_that_page() {
        assert_eq!(
            route_from("http://office-mac.local:3000/inbox/abc?x=1").as_deref(),
            Some("/inbox/abc?x=1")
        );
        assert_eq!(
            route_from("office-mac.local:3000/invite/xyz").as_deref(),
            Some("/invite/xyz")
        );
        assert_eq!(route_from("office-mac.local:3000"), None);
        assert_eq!(route_from("https://inbox.acme.com/"), None);
        assert_eq!(route_from("https://inbox.acme.com/api/health"), None);
    }

    #[test]
    fn names_from_bonjour() {
        assert_eq!(
            pretty_name("Comms", "office-mac.local."),
            "Comms on office mac"
        );
        assert_eq!(pretty_name("Front desk", "x.local."), "Front desk");
        assert_eq!(pretty_name("", ""), "Comms");
    }

    /// A one-route HTTP server on a random port, answering `body` to everything.
    fn serve(body: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut s) = stream else { continue };
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let _ = write!(
                    s,
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
            }
        });
        port
    }

    #[tokio::test]
    async fn recognises_comms_by_its_health_route_and_nothing_else() {
        let comms = serve(r#"{"status":"ok","service":"comms-web"}"#);
        let other = serve(r#"{"status":"ok"}"#);
        let t = Duration::from_secs(2);
        assert!(is_comms(&format!("http://127.0.0.1:{comms}"), t).await);
        assert!(!is_comms(&format!("http://127.0.0.1:{other}"), t).await);
        assert_eq!(
            resolve_server(&format!("127.0.0.1:{comms}"), t).await,
            Some(format!("http://127.0.0.1:{comms}"))
        );
        assert_eq!(
            resolve_server(&format!("127.0.0.1:{other}"), Duration::from_secs(1)).await,
            None
        );
    }
}
