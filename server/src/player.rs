//! Profiles of players in any database: results, openings, rating history.

use axum::Router;

use crate::api::App;

pub fn routes() -> Router<App> {
    Router::new()
}
