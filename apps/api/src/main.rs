use noti_school_api::{AppState, config::Config};
use std::time::Duration;

fn main() {
    let args: Vec<_> = std::env::args_os().collect();
    if args
        .get(1)
        .is_some_and(|a| a == "--extract-pdf" || a == "--extract-html")
    {
        if args.len() != 4
            || (if args[1] == "--extract-html" {
                noti_school_api::pdf::extract_html_child
            } else {
                noti_school_api::pdf::extract_child
            })(
                std::path::Path::new(&args[2]),
                std::path::Path::new(&args[3]),
            )
            .is_err()
        {
            std::process::exit(1);
        }
        return;
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("runtime");
    if runtime.block_on(run()).is_err() {
        eprintln!("noti-school-api: startup or runtime failure (details redacted)");
        std::process::exit(1);
    }
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::load().map_err(|_| "invalid API configuration")?;
    let bind = config.bind.clone();
    let state = AppState::new(config).map_err(|_| "API initialization failed")?;
    let worker = tokio::spawn(noti_school_api::worker::run(state.clone()));
    let listener = tokio::net::TcpListener::bind(&bind).await?;
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
    let server = axum::serve(
        listener,
        noti_school_api::router(state)
            .into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = stop_rx.await;
    });
    let task = tokio::spawn(async move { server.await });
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    tokio::select! { _=tokio::signal::ctrl_c()=>{}, _=term.recv()=>{} }
    let _ = stop_tx.send(());
    worker.abort();
    let _ = worker.await;
    let _ = tokio::time::timeout(Duration::from_secs(14), task).await;
    Ok(())
}
