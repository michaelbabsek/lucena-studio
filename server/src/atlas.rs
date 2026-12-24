//! The opening tree of a database as one picture.

use axum::Router;

use crate::api::App;

pub fn routes() -> Router<App> {
    Router::new()
}
