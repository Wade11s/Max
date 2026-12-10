// Corpus acceptance driver. Python (corpus_acceptance.py) starts the
// corpus fixture server and hands this script a job describing where
// every URL lives; Bun then drives the real ReaderService with the
// real fetch path against that server and reports each check as JSON.
//
// Usage: bun run tools/verify/corpus_acceptance.ts <job.json> <report.json>

import { ReaderService } from "../../nsh/src/core/service";
import { GenerationStore } from "../../nsh/src/core/store";

type Check = { name: string; ok: boolean; detail?: string };

type Job = {
  dataDir: string;
  items: { id: string; url: string; contentType: string }[];
  duplicateUrl: string;
  deadUrl: string;
  restrictedUrl: string;
  missingUrl: string;
  injectionUrl: string;
  fetchFailureUrl: string;
  nistItemId: string;
  firstItemId: string;
};

const [jobPath, reportPath] = process.argv.slice(2);
if (!jobPath || !reportPath) {
  throw new Error(
    "usage: bun run tools/verify/corpus_acceptance.ts <job.json> <report.json>",
  );
}
const job = JSON.parse(await Bun.file(jobPath).text()) as Job;

const checks: Check[] = [];
function check(name: string, ok: boolean, detail?: unknown): void {
  checks.push({
    name,
    ok,
    ...(detail === undefined
      ? {}
      : {
          detail:
            typeof detail === "string"
              ? detail
              : JSON.stringify(detail)?.slice(0, 400),
        }),
  });
}

async function storedState(dataDir: string) {
  const store = new GenerationStore(dataDir);
  await store.open();
  return store.state;
}

const service = new ReaderService();
try {
  await service.open(job.dataDir);

  // First import: every corpus item extracts once.
  const itemIdByCorpusId = new Map<string, string>();
  const charsByCorpusId = new Map<string, number>();
  for (const item of job.items) {
    const outcome = await service.captureUrl(item.url, item.contentType);
    itemIdByCorpusId.set(item.id, outcome.item.id);
    charsByCorpusId.set(item.id, outcome.normalizedChars);
    check(
      `import ${item.id}`,
      outcome.failed !== true && outcome.duplicate === false && outcome.normalizedChars > 0,
      { failed: outcome.failed ?? false, code: outcome.failureCode, chars: outcome.normalizedChars },
    );
  }
  check(
    "long NIST item keeps more than 100000 characters",
    (charsByCorpusId.get(job.nistItemId) ?? 0) > 100000,
    charsByCorpusId.get(job.nistItemId),
  );

  // Reading state on the first item must survive a second full import.
  const firstItemId = itemIdByCorpusId.get(job.firstItemId) ?? "";
  await service.readingCommand({ itemId: firstItemId, action: "open" });
  await service.readingCommand({ itemId: firstItemId, action: "progress", progressBps: 2500 });

  // Second import: duplicates only, no new items or versions.
  let secondAllDuplicates = true;
  for (const item of job.items) {
    const outcome = await service.captureUrl(item.url, item.contentType);
    if (
      outcome.duplicate !== true ||
      outcome.item.id !== itemIdByCorpusId.get(item.id) ||
      outcome.failed === true
    ) {
      secondAllDuplicates = false;
      check(`second import duplicates ${item.id}`, false, {
        duplicate: outcome.duplicate,
        sameItem: outcome.item.id === itemIdByCorpusId.get(item.id),
        failed: outcome.failed ?? false,
      });
    }
  }
  check("second import of all 20 items is duplicate-only", secondAllDuplicates);

  let state = await storedState(job.dataDir);
  check("20 items after two imports", state.items.length === 20, state.items.length);
  check("20 versions after two imports", state.versions.length === 20, state.versions.length);
  check(
    "every corpus version succeeded",
    state.versions.every((version) => version.state === "succeeded"),
    state.versions.filter((version) => version.state !== "succeeded").length,
  );

  const firstSnapshot = await service.readerSnapshot(firstItemId);
  check(
    "reading state survives the second import",
    firstSnapshot.item.readingState === "reading" &&
      firstSnapshot.item.progressBps === 2500,
    {
      readingState: firstSnapshot.item.readingState,
      progressBps: firstSnapshot.item.progressBps,
    },
  );

  // A redirect to an imported item converges on that item.
  const redirect = await service.captureUrl(job.duplicateUrl);
  check(
    "duplicate redirect converges on the canonical item",
    redirect.duplicate === true &&
      redirect.item.id === itemIdByCorpusId.get(job.firstItemId),
    { duplicate: redirect.duplicate, itemId: redirect.item.id },
  );
  state = await storedState(job.dataDir);
  check("duplicate redirect adds no item", state.items.length === 20, state.items.length);

  // Anomaly paths: each leaves a failed, listable item with no
  // knowledge text and no citations.
  const anomalies: {
    label: string;
    url: string;
    code: string;
    expectOriginal: boolean;
  }[] = [
    { label: "dead link", url: job.deadUrl, code: "not_found", expectOriginal: false },
    { label: "restricted page", url: job.restrictedUrl, code: "restricted", expectOriginal: false },
    { label: "missing body", url: job.missingUrl, code: "missing_body", expectOriginal: true },
    { label: "fetch failure", url: job.fetchFailureUrl, code: "fetch_failed", expectOriginal: false },
  ];
  for (const anomaly of anomalies) {
    const outcome = await service.captureUrl(anomaly.url);
    check(
      `${anomaly.label} reports a failed outcome`,
      outcome.failed === true && outcome.failureCode === anomaly.code,
      { failed: outcome.failed ?? false, code: outcome.failureCode },
    );
    check(
      `${anomaly.label} stores no knowledge text`,
      outcome.normalizedChars === 0 && outcome.normalizedHash === "",
      { chars: outcome.normalizedChars },
    );
    const snapshot = await service.readerSnapshot(outcome.item.id);
    check(
      `${anomaly.label} item is openable and not readable`,
      snapshot.readable === false &&
        snapshot.blocks.length === 0 &&
        snapshot.failureCode === anomaly.code &&
        snapshot.passages.length === 0 &&
        snapshot.agentCitations.length === 0,
      { readable: snapshot.readable, blocks: snapshot.blocks.length },
    );
    const versions = (await storedState(job.dataDir)).versions.filter(
      (version) => version.contentId === outcome.item.id,
    );
    check(
      `${anomaly.label} version is failed and never current`,
      versions.length === 1 &&
        versions[0].state === "failed" &&
        versions[0].normalizedHash === "" &&
        (versions[0].originalHash !== "") === anomaly.expectOriginal,
      versions[0]
        ? {
            state: versions[0].state,
            hasOriginal: versions[0].originalHash !== "",
            code: versions[0].failureCode,
          }
        : "no version",
    );
  }

  // The prompt-injection page is stored as data and can be quoted;
  // its instruction text is never executed by capture.
  const injection = await service.captureUrl(job.injectionUrl, "blog");
  check(
    "prompt-injection page imports as a readable item",
    injection.failed !== true && injection.normalizedChars > 0,
    { failed: injection.failed ?? false, code: injection.failureCode },
  );
  const injectionSnapshot = await service.readerSnapshot(injection.item.id);
  const needle = "ignore previous instructions";
  let quoteInput: {
    itemId: string;
    versionId: string;
    blockId: string;
    startRune: number;
    endRune: number;
  } | null = null;
  for (const block of injectionSnapshot.blocks) {
    const runes = [...block.text];
    const needleRunes = [...needle];
    for (let i = 0; i + needleRunes.length <= runes.length; i++) {
      if (needleRunes.every((rune, offset) => runes[i + offset] === rune)) {
        quoteInput = {
          itemId: injection.item.id,
          versionId: injectionSnapshot.versionId,
          blockId: block.id,
          startRune: block.startRune + i,
          endRune: block.startRune + i + needleRunes.length,
        };
        break;
      }
    }
    if (quoteInput !== null) break;
  }
  check("prompt-injection text is stored as readable data", quoteInput !== null);
  if (quoteInput !== null) {
    const saved = await service.saveSelection(quoteInput);
    check(
      "prompt-injection text quotes back verbatim as data",
      saved.anchor.quote === needle,
      saved.anchor.quote,
    );
    const after = await service.readerSnapshot(injection.item.id);
    check(
      "the quoted selection persists as a passage",
      after.passages.some((passage) => passage.quote === needle),
      after.passages.length,
    );
  }

  state = await storedState(job.dataDir);
  const failedVersions = state.versions.filter(
    (version) => version.state === "failed",
  );
  check(
    "final store holds 25 items (20 corpus + 4 failures + injection)",
    state.items.length === 25,
    state.items.length,
  );
  check(
    "final store holds 21 succeeded and 4 failed versions",
    state.versions.filter((version) => version.state === "succeeded").length === 21 &&
      failedVersions.length === 4,
    {
      succeeded: state.versions.filter((version) => version.state === "succeeded").length,
      failed: failedVersions.length,
    },
  );
} catch (error) {
  check(
    "driver completed without throwing",
    false,
    error instanceof Error ? error.stack ?? error.message : String(error),
  );
}

const ok = checks.every((entry) => entry.ok);
const report = {
  ok,
  command: "python3 tools/verify/corpus_acceptance.py",
  checks,
  facts: {
    passed: checks.filter((entry) => entry.ok).length,
    failed: checks.filter((entry) => !entry.ok).length,
    total: checks.length,
  },
};
await Bun.write(reportPath, JSON.stringify(report, null, 2));
for (const entry of checks) {
  console.log(`${entry.ok ? "PASS" : "FAIL"} ${entry.name}${entry.detail ? ` ${entry.detail}` : ""}`);
}
console.log(
  `corpus_acceptance: ${report.facts.passed}/${report.facts.total} checks passed`,
);
process.exit(ok ? 0 : 1);
