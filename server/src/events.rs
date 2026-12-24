//! Tournaments in the reference databases: list, standings and rounds.

use axum::Router;

use crate::api::App;

pub fn routes() -> Router<App> {
    Router::new()
}
