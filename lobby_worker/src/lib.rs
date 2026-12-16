use worker::*;

// Export the Durable Object from server_do
pub use server_do::MatchDO;

#[event(fetch)]
pub async fn main(req: Request, env: Env, _ctx: worker::Context) -> Result<Response> {
    let router = Router::new();

    router
        .get_async("/", handle_index)
        .get_async("/create", handle_create)
        .get_async("/join/:code", handle_join)
        .get_async("/ws/:code", handle_websocket)
        .run(req, env)
        .await
}

async fn handle_index(_req: Request, _ctx: RouteContext<()>) -> Result<Response> {
    let html = include_str!("../index.html");
    Response::from_html(html)
}

fn match_stub(env: &Env, code: &str) -> Result<Stub> {
    env.durable_object("MATCH")?.id_from_name(code)?.get_stub()
}

async fn handle_create(_req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let code = generate_match_code();

    // Resolving the stub verifies the MATCH binding before handing the code out;
    // the Durable Object instance itself wakes lazily on first fetch.
    let _stub = match_stub(&ctx.env, &code)?;

    Response::from_json(&serde_json::json!({
        "code": code
    }))
}

async fn handle_join(_req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let code = ctx.param("code").map_or("", |v| v);

    if code.len() != 5 {
        return Response::error("Invalid match code", 400);
    }

    let _stub = match_stub(&ctx.env, code)?;

    Response::ok(format!(
        "Match {code} found. Connect via WebSocket at /ws/{code}"
    ))
}

async fn handle_websocket(req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let code = ctx.param("code").map_or("", |v| v);

    if code.len() != 5 {
        return Response::error("Invalid match code", 400);
    }

    let stub = match_stub(&ctx.env, code)?;

    // Ensure request method is GET (required for WebSocket upgrade)
    if req.method() != Method::Get {
        console_error!(
            "Worker: WebSocket upgrade requires GET method, got: {:?}",
            req.method()
        );
        return Response::error("WebSocket upgrade requires GET method", 405);
    }

    // Forward the original Request so the Upgrade/Connection headers reach the DO.
    match stub.fetch_with_request(req).await {
        Ok(resp) => Ok(resp),
        Err(err) => {
            let err_str = format!("{err:?}");
            console_error!(
                "Worker: Error forwarding WebSocket upgrade for code {}: {}",
                code,
                err_str
            );

            // Best-effort detection of the Cloudflare free-tier cap by matching the
            // error's Debug string; the wording is not a stable contract.
            if err_str.contains("Exceeded allowed volume") || err_str.contains("free tier") {
                Response::error(
                    "Service temporarily unavailable due to rate limits. Please try again later.",
                    503,
                )
            } else {
                Response::error(
                    format!("Worker failed to forward WebSocket request: {err_str}"),
                    500,
                )
            }
        }
    }
}

/// Generate a random 5-character match code (A-Z, 0-9)
fn generate_match_code() -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    (0..5)
        .map(|_| {
            let idx = rng.gen_range(0..CHARS.len());
            CHARS[idx] as char
        })
        .collect()
}
