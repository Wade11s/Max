mod bridge;
mod domain;
mod ingest;
mod schema;
mod store;

use nsh_core::prelude::*;

#[native_module("reader-core")]
fn native(registry: &mut Registry) {
    registry.module::<bridge::ReaderCore>();
}
