//! Turns the user's own mistakes into exercises with spaced repetition.

use axum::Router;

use crate::api::App;

pub fn routes() -> Router<App> {
    Router::new()
}
