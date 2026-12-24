//! Compares the user's games with a reference database and finds unanswered moves.

use axum::Router;

use crate::api::App;

pub fn routes() -> Router<App> {
    Router::new()
}
