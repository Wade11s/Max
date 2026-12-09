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

use domain::{AgentCitationInput, SelectionInput};
use store::Store;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let data_dir =
        std::env::var("MAX_READER_DATA_DIR").map_err(|_| "MAX_READER_DATA_DIR is required")?;
    if !(data_dir.contains("/.scratch/") || data_dir.contains("/tmp/")) {
        return Err("seed_slice1 refuses a non-scratch data directory".into());
    }
    let fixture_url = std::env::var("MAX_READER_FIXTURE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8934/article".to_owned());
    let store = Store::new(&data_dir)?;
    let report = store.open()?;
    let outcome = store.capture_url(&fixture_url)?;
    let mut snapshot = store.reader_snapshot(&outcome.item.id)?;
    if snapshot.blocks.len() < 2 {
        return Err("fixture must produce at least two blocks".into());
    }
    if snapshot.agent_citations.is_empty() {
        let block = snapshot
            .blocks
            .iter()
            .find(|block| block.text.contains("citation target"))
            .ok_or("fixture has no citation target")?;
        let index = block
            .text
            .find("citation target")
            .ok_or("citation target index")?;
        let start_rune = block.start_rune + block.text[..index].chars().count();
        store.save_agent_citation(&AgentCitationInput {
            selection: SelectionInput {
                item_id: outcome.item.id.clone(),
                version_id: snapshot.version_id.clone(),
                block_id: block.id.clone(),
                start_rune,
                end_rune: start_rune + "citation target".chars().count(),
            },
            claim_text: "Slice 1 fixture citation".to_owned(),
        })?;
        snapshot = store.reader_snapshot(&outcome.item.id)?;
    }
    println!(
        "{}",
        serde_json::json!({
            "dataDir": report.data_dir,
            "schemaVersion": report.schema_version,
            "integrity": report.integrity,
            "foreignKeysClean": report.foreign_keys_clean,
            "itemId": outcome.item.id,
            "versionId": snapshot.version_id,
            "blocks": snapshot.blocks.len(),
            "agentCitations": snapshot.agent_citations.len(),
            "passages": snapshot.passages.len(),
            "duplicate": outcome.duplicate,
        })
    );
    Ok(())
}
