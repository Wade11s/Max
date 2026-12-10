import { expect, test } from "nsh/test";
import {
  ENVELOPE_END,
  ENVELOPE_OPEN,
  extractEnvelope,
  parseEnvelope,
  parseResult,
  replyCitations,
  resolveQuotes,
  streamedMessage,
  type AgentSourceBlock,
} from "./output";

const BLOCK_A: AgentSourceBlock = {
  id: "tb_a",
  versionId: "cv_output000000000001",
  startRune: 0,
  page: null,
  text: "The harbor opened at dawn. The ferry left at six.",
};

const BLOCK_B: AgentSourceBlock = {
  id: "tb_b",
  versionId: "cv_output000000000001",
  startRune: 52,
  page: 3,
  text: "Sailors signed the log before boarding.",
};

const BLOCKS = [BLOCK_A, BLOCK_B];

function envelope(value: unknown): string {
  return `${ENVELOPE_OPEN}${JSON.stringify(value)}${ENVELOPE_END}`;
}

test("the last complete envelope is the answer and outside text is diagnostics", () => {
  const text =
    "diagnostic intro\n" +
    envelope({ claims: [{ text: "渡轮六点离港。", quotes: ["The ferry left at six."] }] }) +
    "\ntrailing note";
  const { body, diagnostics } = extractEnvelope(text);
  expect(body).toBe(
    JSON.stringify({ claims: [{ text: "渡轮六点离港。", quotes: ["The ferry left at six."] }] }),
  );
  expect(diagnostics).toBeGreaterThan(0);

  const result = parseResult("summarize", "zh-Hans", text, BLOCKS);
  expect(result.claims).toHaveLength(1);
  expect(result.claims[0].text).toBe("渡轮六点离港。");
  expect(result.claims[0].citations).toEqual([
    {
      versionId: "cv_output000000000001",
      blockId: "tb_a",
      startRune: 27,
      endRune: 49,
      quote: "The ferry left at six.",
      page: null,
    },
  ]);

  const last =
    envelope({ message: "first", quotes: [] }) +
    envelope({
      message: "渡轮六点离港。",
      quotes: ["The ferry left at six."],
    });
  const chat = parseResult("chat", "zh-Hans", last, BLOCKS);
  expect(chat.message).toBe("渡轮六点离港。");
  expect(replyCitations(chat)).toHaveLength(1);
});

test("a bare JSON object without an envelope fails closed", () => {
  expect(() =>
    parseResult(
      "chat",
      "en",
      JSON.stringify({ message: "The ferry left at six.", quotes: [] }),
      BLOCKS,
    ),
  ).toThrow("the answer has no final_json envelope");
  expect(() =>
    parseResult(
      "summarize",
      "en",
      JSON.stringify({ claims: [{ text: "One.", quotes: ["The ferry left at six."] }] }),
      BLOCKS,
    ),
  ).toThrow("the answer has no final_json envelope");
});

test("unknown fields, wrong types, and trailing data fail closed", () => {
  const cases: [string, string, string][] = [
    ["no envelope", "摘要：渡轮六点离港。", "the answer has no final_json envelope"],
    ["empty envelope", `${ENVELOPE_OPEN}   ${ENVELOPE_END}`, "the final_json envelope is empty"],
    ["invalid json", `<final_json>{"claims":[</final_json>`, "not valid JSON"],
    [
      "unknown field",
      envelope({ claims: [], answer: "x" }),
      "not valid JSON",
    ],
    [
      "unknown claim field",
      envelope({ claims: [{ text: "One.", quotes: [], startRune: 0 }] }),
      "not valid JSON",
    ],
    [
      "wrong quote type",
      envelope({ claims: [{ text: "One.", quotes: [7] }] }),
      "not valid JSON",
    ],
    [
      "trailing garbage",
      ENVELOPE_OPEN +
        '{"claims":[{"text":"One.","quotes":["The ferry left at six."]}]} {}' +
        ENVELOPE_END,
      "has trailing data",
    ],
    [
      "no claims",
      envelope({ claims: [] }),
      "a summary needs 1 to 8 claims",
    ],
    [
      "too many claims",
      envelope({
        claims: Array.from({ length: 9 }, () => ({
          text: "One.",
          quotes: ["The ferry left at six."],
        })),
      }),
      "a summary needs 1 to 8 claims",
    ],
    [
      "claim without quotes",
      envelope({ claims: [{ text: "一。", quotes: [] }] }),
      "claim 1 needs 1 to 4 quotes",
    ],
    [
      "claim with too many quotes",
      envelope({
        claims: [
          {
            text: "一。",
            quotes: [
              "The ferry left at six.",
              "Sailors signed the log",
              "The ferry left at six.",
              "Sailors signed the log",
              "The harbor opened at dawn.",
            ],
          },
        ],
      }),
      "claim 1 needs 1 to 4 quotes",
    ],
    [
      "claim too long",
      envelope({
        claims: [{ text: "a".repeat(601), quotes: ["The ferry left at six."] }],
      }),
      "claim 1: is longer than 600 characters",
    ],
    [
      "invented quote",
      envelope({
        claims: [{ text: "一。", quotes: ["The ferry left at nine."] }],
      }),
      "claim 1: quotes text that is not in the supplied blocks",
    ],
    [
      "empty quote",
      envelope({ claims: [{ text: "一。", quotes: ["   "] }] }),
      "claim 1: has an empty quote",
    ],
    [
      "kana claim",
      envelope({
        claims: [{ text: "ふぇりーはろくじにでます。", quotes: ["The ferry left at six."] }],
      }),
      "claim 1: is not written in Simplified Chinese",
    ],
    [
      "english claim",
      envelope({
        claims: [
          { text: "The ferry left at six.", quotes: ["The ferry left at six."] },
        ],
      }),
      "claim 1: is not written in Simplified Chinese",
    ],
    [
      "empty claim text",
      envelope({ claims: [{ text: " ", quotes: ["The ferry left at six."] }] }),
      "claim 1: is empty",
    ],
    [
      "chat in summary",
      envelope({ message: "渡轮六点离港。", quotes: [] }),
      "a summary answer may only contain claims",
    ],
    [
      "relation fields in summary",
      envelope({ claims: [], relations: [{ target: "ci_x" }] }),
      "only a relation task may return relations, recommendations, or tag operations",
    ],
  ];
  for (const [name, text, message] of cases) {
    let failure: Error | null = null;
    try {
      parseResult("summarize", "zh-Hans", text, BLOCKS);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    if (failure === null) throw new Error(`${name}: parsed without error`);
    if (!failure.message.includes(message)) {
      throw new Error(`${name}: message ${failure.message} does not name ${message}`);
    }
    if (!failure.message.startsWith("invalid_output: ")) {
      throw new Error(`${name}: error is not invalid_output: ${failure.message}`);
    }
  }
});

const CANDIDATE_BLOCK: AgentSourceBlock = {
  id: "tb_cand",
  versionId: "cv_output000000000009",
  startRune: 100,
  page: 2,
  text: "Canonical items make local reading stable. The harbor ferry runs daily.",
};

const CANDIDATES = [
  { contentId: "ci_candidate000000001", blocks: [CANDIDATE_BLOCK] },
];

function validRelation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    target: "ci_candidate000000001",
    type: "extends",
    rationale: "Both discuss the harbor ferry.",
    from_quotes: ["The ferry left at six."],
    to_quotes: ["The harbor ferry runs daily."],
    ...overrides,
  };
}

test("a relation answer resolves exact quotes on both sides", () => {
  const result = parseResult(
    "discover_relations",
    "en",
    envelope({ relations: [validRelation()] }),
    BLOCKS,
    CANDIDATES,
  );
  expect(result.kind).toBe("discover_relations");
  expect(result.relations).toHaveLength(1);
  const proposal = result.relations[0];
  expect(proposal.target).toBe("ci_candidate000000001");
  expect(proposal.type).toBe("extends");
  expect(proposal.rationale).toBe("Both discuss the harbor ferry.");
  expect(proposal.fromCitations).toEqual([
    {
      versionId: "cv_output000000000001",
      blockId: "tb_a",
      startRune: 27,
      endRune: 49,
      quote: "The ferry left at six.",
      page: null,
    },
  ]);
  const local = CANDIDATE_BLOCK.text.indexOf("The harbor ferry runs daily.");
  expect(proposal.toCitations).toEqual([
    {
      versionId: "cv_output000000000009",
      blockId: "tb_cand",
      startRune: 100 + local,
      endRune: 100 + local + [..."The harbor ferry runs daily."].length,
      quote: "The harbor ferry runs daily.",
      page: 2,
    },
  ]);
});

test("a relation answer accepts up to three quotes per side and none", () => {
  const three = parseResult(
    "discover_relations",
    "en",
    envelope({
      relations: [
        validRelation({
          from_quotes: [
            "The harbor opened at dawn.",
            "The ferry left at six.",
            "Sailors signed the log",
          ],
          to_quotes: [
            "Canonical items make local reading stable.",
            "The harbor ferry runs daily.",
            "local reading stable",
          ],
        }),
      ],
    }),
    BLOCKS,
    CANDIDATES,
  );
  expect(three.relations[0].fromCitations).toHaveLength(3);
  expect(three.relations[0].toCitations).toHaveLength(3);

  const none = parseResult(
    "discover_relations",
    "en",
    envelope({ relations: [] }),
    BLOCKS,
    CANDIDATES,
  );
  expect(none.relations).toEqual([]);
});

test("relation answers fail closed on invalid proposals and envelopes", () => {
  const cases: [string, string, string][] = [
    [
      "unknown target",
      envelope({ relations: [validRelation({ target: "ci_missing00000000001" })] }),
      "names a target that is not in the context pack",
    ],
    [
      "bad type",
      envelope({ relations: [validRelation({ type: "similar" })] }),
      "has an invalid type",
    ],
    [
      "missing rationale",
      envelope({
        relations: [
          {
            target: "ci_candidate000000001",
            type: "related",
            from_quotes: ["The ferry left at six."],
            to_quotes: ["The harbor ferry runs daily."],
          },
        ],
      }),
      "rationale: is empty",
    ],
    [
      "blank rationale",
      envelope({ relations: [validRelation({ rationale: "  " })] }),
      "rationale: is empty",
    ],
    [
      "unresolvable item quote",
      envelope({ relations: [validRelation({ from_quotes: ["A quote not in the item."] })] }),
      "item evidence: quotes text that is not in the supplied blocks",
    ],
    [
      "unresolvable target quote",
      envelope({ relations: [validRelation({ to_quotes: ["A quote not in the target."] })] }),
      "target evidence: quotes text that is not in the supplied blocks",
    ],
    [
      "duplicate target and type",
      envelope({ relations: [validRelation(), validRelation({ rationale: "Again." })] }),
      "repeats a target and type",
    ],
    [
      "repeated quote",
      envelope({
        relations: [
          validRelation({
            from_quotes: ["The ferry left at six.", "The ferry left at six."],
          }),
        ],
      }),
      "item evidence repeats a quote",
    ],
    [
      "too many item quotes",
      envelope({
        relations: [
          validRelation({
            from_quotes: [
              "The harbor opened at dawn.",
              "The ferry left at six.",
              "Sailors signed the log",
              "before boarding",
            ],
          }),
        ],
      }),
      "item evidence needs 1 to 3 quotes",
    ],
    [
      "no target quotes",
      envelope({ relations: [validRelation({ to_quotes: [] })] }),
      "target evidence needs 1 to 3 quotes",
    ],
    [
      "unknown relation field",
      envelope({ relations: [validRelation({ confidence: 1 })] }),
      "has an unknown field",
    ],
    [
      "recommendations are outside the relation contract",
      envelope({
        relations: [validRelation()],
        recommendations: [{ target: "ci_candidate000000001", reason: "Read it." }],
      }),
      "a relation answer may only contain relations",
    ],
    [
      "tag operations are outside the relation contract",
      envelope({
        relations: [validRelation()],
        tag_operations: [{ op: "create", tag: "ferry" }],
      }),
      "a relation answer may only contain relations",
    ],
    [
      "claims are outside the relation contract",
      envelope({
        relations: [validRelation()],
        claims: [{ text: "One.", quotes: ["The ferry left at six."] }],
      }),
      "a relation answer may only contain relations",
    ],
    ["no envelope", JSON.stringify({ relations: [] }), "has no final_json envelope"],
  ];
  for (const [name, text, message] of cases) {
    let failure: Error | null = null;
    try {
      parseResult("discover_relations", "en", text, BLOCKS, CANDIDATES);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    }
    if (failure === null) throw new Error(`${name}: parsed without error`);
    if (!failure.message.includes(message)) {
      throw new Error(`${name}: message ${failure.message} does not name ${message}`);
    }
    if (!failure.message.startsWith("invalid_output: ")) {
      throw new Error(`${name}: error is not invalid_output: ${failure.message}`);
    }
  }
  expect(() =>
    parseResult(
      "discover_relations",
      "zh-Hans",
      envelope({ relations: [validRelation()] }),
      BLOCKS,
      CANDIDATES,
    ),
  ).toThrow("rationale: is not written in Simplified Chinese");
});

test("a chat reply may be uncited and rejects claims or invented quotes", () => {
  const uncited = parseResult(
    "chat",
    "en",
    envelope({ message: "The item does not say.", quotes: [] }),
    BLOCKS,
  );
  expect(uncited.message).toBe("The item does not say.");
  expect(replyCitations(uncited)).toEqual([]);

  expect(() =>
    parseResult(
      "chat",
      "en",
      envelope({ message: "It says nine.", quotes: ["The ferry left at nine."] }),
      BLOCKS,
    ),
  ).toThrow("reply: quotes text that is not in the supplied blocks");
  expect(() =>
    parseResult(
      "chat",
      "en",
      envelope({ claims: [{ text: "One.", quotes: [] }], message: "It says six." }),
      BLOCKS,
    ),
  ).toThrow("a chat answer may not contain claims");
  expect(() =>
    parseResult(
      "chat",
      "en",
      envelope({ message: "a".repeat(4001), quotes: [] }),
      BLOCKS,
    ),
  ).toThrow("reply: is longer than 4000 characters");
});

test("quote resolution uses exact rune offsets, dedupes, and names its block", () => {
  const citations = resolveQuotes(BLOCKS, [
    "The ferry left at six.",
    "The ferry left at six.",
    "Sailors signed the log",
  ]);
  expect(citations).toHaveLength(2);
  expect(citations[0]).toMatchObject({
    blockId: "tb_a",
    startRune: 27,
    endRune: 49,
    page: null,
  });
  expect(citations[1]).toMatchObject({
    blockId: "tb_b",
    startRune: 52,
    endRune: 74,
    page: 3,
  });

  const shifted: AgentSourceBlock = {
    id: "tb_c",
    versionId: "cv_output000000000002",
    startRune: 500,
    page: 9,
    text: "🙂 中文 prefix gamma delta tail",
  };
  const shiftedCitations = resolveQuotes([shifted], ["gamma delta"]);
  expect(shiftedCitations[0].startRune).toBe(500 + [..."🙂 中文 prefix "].length);
  expect(shiftedCitations[0].endRune).toBe(
    500 + [..."🙂 中文 prefix gamma delta"].length,
  );

  expect(() => resolveQuotes(BLOCKS, ["a".repeat(1001)])).toThrow(
    "has a quote longer than 1000 characters",
  );
});

test("parseEnvelope reads the documented envelope fields", () => {
  const parsed = parseEnvelope(
    JSON.stringify({
      message: "Answer",
      quotes: ["The ferry left at six."],
      claims: [{ text: "One.", quotes: [] }],
      relations: [],
      recommendations: [],
      tag_operations: [],
    }),
  );
  expect(parsed.message).toBe("Answer");
  expect(parsed.quotes).toEqual(["The ferry left at six."]);
  expect(parsed.claims).toEqual([{ text: "One.", quotes: [] }]);

  expect(() => parseEnvelope("{} {}")).toThrow("has trailing data");
  expect(() => parseEnvelope("{")).toThrow("not valid JSON");
});

test("streamed chat text decodes only complete string characters", () => {
  const full =
    `Thinking first. ${ENVELOPE_OPEN}` +
    `{"message":"灯下，\\"Capture\\" 要 boring。\\n第二段 \\ud83d\\ude00 \\u6587","quotes":["The ferry left at six."]}${ENVELOPE_END}`;
  const want = '灯下，"Capture" 要 boring。\n第二段 😀 文';
  let previous = "";
  for (let index = 0; index <= full.length; index += 1) {
    const got = streamedMessage(full.slice(0, index));
    if (got.includes("{") || got.includes("}") || got.includes("\\u")) {
      throw new Error(`prefix ${index} leaked envelope syntax: ${got}`);
    }
    if (!want.startsWith(got) || !got.startsWith(previous)) {
      throw new Error(`prefix ${index} = ${got} is not a growing answer prefix`);
    }
    previous = got;
  }
  expect(previous).toBe(want);
});

test("streamed chat text stays empty before the answer", () => {
  for (const text of [
    "",
    "preamble",
    `${ENVELOPE_OPEN}{`,
    `${ENVELOPE_OPEN}{"quotes":[]`,
  ]) {
    expect(streamedMessage(text)).toBe("");
  }
});
