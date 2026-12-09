#[allow(dead_code)]
#[path = "../domain.rs"]
mod domain;
#[allow(dead_code)]
#[path = "../ingest.rs"]
mod ingest;
#[allow(dead_code)]
#[path = "../schema.rs"]
mod schema;
#[allow(dead_code)]
#[path = "../store/mod.rs"]
mod store;

use store::Store;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let data_dir =
        std::env::var("MAX_READER_DATA_DIR").map_err(|_| "MAX_READER_DATA_DIR is required")?;
    if !(data_dir.contains("/.scratch/") || data_dir.contains("/tmp/")) {
        return Err("inspect_slice1 refuses a non-scratch data directory".into());
    }
    let store = Store::new(&data_dir)?;
    let report = store.open()?;
    let items = store.list_items()?;
    println!(
        "{}",
        serde_json::json!({
            "dataDir": report.data_dir,
            "schemaVersion": report.schema_version,
            "integrity": report.integrity,
            "foreignKeysClean": report.foreign_keys_clean,
            "items": items.len(),
        })
    );
    Ok(())
}
