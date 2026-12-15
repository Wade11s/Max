# Max Reader UI synthesis — M2 base, M4 inspector

Scope: compare M2 (`aws-quick/smart`), M4 (`kimi-code-cn/k3.1-pro`), M1 (`workbuddy/minimax-m4`) and M3 (`openrouter/meta/muse-ember-1.1:free`). M5 is excluded and its Page has been deleted.

Decision hierarchy from the user:

1. M2 is the primary template and has the best left sidebar.
2. M4 is the secondary reference and has the best right-side detail layout.
3. M1 and M3 are auxiliary only; borrow isolated strengths, not their overall visual direction.

## Part-by-part analysis

| Part | M2 — primary | M4 — secondary | M1 / M3 — auxiliary | Synthesis decision |
|---|---|---|---|---|
| Overall visual language | **Best balance.** Neutral Linear-like surfaces, compact 13px UI, quiet metadata, cobalt accent, strong completeness. Risk: can feel mechanically dense; little brand warmth. | Cooler blue-gray system, slightly larger reading type, clear hierarchy. Risk: flatter and more generic; some screens feel like a dashboard rather than a reading product. | M1 has the warmest “reading room” personality and beautiful serif reading; M3 has the strongest editorial marginalia character. Both are too stylistic to lead the whole product. | Keep M2’s neutral system, cobalt accent, compact density and component discipline. Add only M4’s clearer inspector hierarchy and a small amount of M1’s reading warmth through typography, not palette. |
| Left sidebar / navigation | **Best.** Clear Max identity, Capture, Search, five working destinations, Pinned, More, local-storage footer. Counts and active states are quiet and readable. | Also good, with eight flat destinations and pinned views, but visually heavier and less hierarchical. | M1’s sidebar is elegant but over-grouped; M3’s is warmer but less dense and less Linear-precise. | Use M2’s sidebar almost unchanged. Keep Tags and Review under More; do not adopt M4’s flatter eight-item rail. |
| Today / queue | **Best task fit.** Continue Reading, Shortlist, Agent recommendations, hidden items, weekly review, undo and keyboard footer are all explicit. Agent picks are clearly separated from the user’s queue. | Strong weekly metrics and selected-item inspector, but the queue is more generic and the right panel competes with the main list. | M1 has the richest queue metadata and reorder model; M3 has the warmest queue presentation. | Keep M2’s queue structure and copy. Add M4’s compact weekly summary strip and selected-item inspector. Do not add M1’s extra shortcut card or M3’s large weekly-review block. |
| Inbox / triage | **Best.** Compact rows, extraction states, duplicate handling, single-key triage and a focused failure detail. Long titles wrap correctly. | Compact rows also test well, but the screen is less complete and the detail side is less task-focused. | M3’s Inbox is visually pleasant but less dense; M1’s is comprehensive but over-designed. | Keep M2’s Inbox rows, keyboard footer and failure-first detail. Use M4’s task tabs in the inspector so Summary/Relations/Notes/Tags do not become one long scroll. |
| Library | **Best.** Cards carry the information needed for a reading decision; shared detail panel preserves comparison; filters and saved views are compact and credible. | Cards are clean and the inspector is strong, but the main area is less differentiated and the card metadata is weaker. | M1’s cards are elegant but too tall; M3’s are editorial but less scannable. | Keep M2’s card grid and shared detail panel. Increase relation visibility using M4’s labelled relation row. Preserve full title wrapping. |
| Reader typography and actions | **Best baseline.** Source Serif 4, 34em measure, quiet progress, split Finish/Skimmed, floating selection toolbar. The header still carries many actions. | Reading type is slightly larger and the task tabs are excellent, but the header is visually heavy and the selection toolbar is less refined. | M1 has the most beautiful reading canvas and selection toolbar; M3 has the best marginalia feel. | Keep M2’s measure and split Finish actions. Reduce header noise by moving secondary commands into More. Use M4’s task-tabbed inspector. Borrow M1’s restrained selection toolbar spacing, not its green palette. |
| Right-side detail panel | Good content coverage, but Summary, citations, Relations, Tags and Agent state are stacked into a long scroll. The user must scan to find the relevant task. | **Best structure.** Selected-item header, status chips, task tabs, selected-context card, citation blocks and relation evidence create a strong task-focused hierarchy. | M1’s tabbed inspector is also good but more elaborate; M3’s panel is warmer but less structured. | Replace M2’s continuous inspector with an M4-style task-tabbed inspector: Summary / Chat / Relations / Notes / Tags. Keep M2’s typography, colors and components inside it. |
| Agent Summary and Chat | Strong provenance, citations, cancellation, failure and retry. Chat is functional but visually dense. | Clear selected-context block and cited Chinese Chat; the task tabs make Agent work feel first-class. | M1’s Agent panel is calm and readable; M3’s is elegant but more decorative. | Use M4’s selected-context + citation hierarchy inside M2’s panel. Keep explicit Agent/model identity, task state and no silent fallback. |
| Notes and selections | Good Markdown editing, passage links and Agent revision diff. The selection toolbar is clear but can dominate the reading canvas. | Strong linked-note flow and selected-passage context. | M1 has the cleanest note-from-selection transition; M3 has the most editorial note presentation. | Keep M2’s editor and diff behavior. Use M4’s “Selection attached” context in the inspector and M1’s quieter toolbar proportions. |
| Relations and Tags | Accurate provenance, explained relations, merge undo and audit. Relation rows are useful but not always prominent enough in cards. | Relation evidence and task tabs are clearer; warning vs danger semantics are better. | M1 has rich relation rationale; M3 has beautiful editorial relation blocks. | Keep M2’s card relation count and Tag workflow. Use M4’s labelled relation type, rationale and evidence blocks in the inspector. |
| Timeline and Insights | Complete, question-led and restrained. Weekly review is useful but visually plain. | Strong data consistency and clear acquisition/history modes. | M1’s Insights are polished; M3’s are elegant but less dense. | Keep M2’s Timeline and Weekly review. Add M4’s explicit mode labels and tighter data hierarchy. |
| Capture and overlays | **Best.** Duplicate, validation, destructive confirmation, first-use data boundary and command menu are all designed. | Complete but less refined; capture is more utilitarian. | M1’s overlays are calm; M3’s are warm but inconsistent with the main system. | Keep M2’s overlay set and component styling. Do not redesign these from M1/M3. |
| States, responsive and dark | Broad coverage, honest empty/loading/error states, narrow and dark Reader. Dark coverage is limited to Reader/gallery. | Dark Reader and narrow layout are good; state board is comprehensive. | M1 has the widest state coverage; M3 has a strong dark Reader. | Keep M2’s state board and overlays. Add M4’s narrow “details replace Reader” rule and a dark Today/Library pair. |
| Component system and prototype | **Best overall.** 13 reusable components, 59 tokens, 30 frames, 99 links, measured experiments and consistent screens. | 22 components and 170 links, but the visual system is less cohesive and the experiment timings are less credible. | M1 is comprehensive but over-built; M3 is coherent but smaller. | Reuse M2 tokens/components as the implementation system. Add only final-specific inspector patterns if needed. Retarget all prototype links to the new Page. |

## Final design rules

1. **Shell:** M2 left sidebar, M2 main region, M4-style right inspector.
2. **Palette:** M2 neutral grounds and cobalt accent. No green, vermilion or warm-paper palette.
3. **Typography:** M2 Geist UI and Source Serif 4 reading. Keep 13px UI and 34em measure.
4. **Navigation:** M2 hierarchy — Today, Inbox, Timeline, Library, Notes; Pinned; More → Tags, Review.
5. **Queue:** M2 sections and keyboard footer; M4 compact weekly summary and selected-item inspector.
6. **Inspector:** M4 task tabs and selected-context block; M2 component styling and provenance rules.
7. **Reader:** M2 split Finish/Skimmed and selection actions; secondary commands move into More.
8. **Relations:** M4 labelled type/rationale/evidence; M2 card counts and Tag provenance.
9. **States:** M2 overlay/state coverage; M4 narrow replacement behavior; add dark Today and Library.
10. **Do not import:** M1’s green reading-room palette, M3’s paper/vermilion editorial palette, or either model’s alternative navigation.

## Deliverable

New Doop Page: `Final · Smart base + Kimi inspector` (`QVxoe56Dq2`).

- Page: http://localhost:4300/c/TAYXaP6Y9t?page=QVxoe56Dq2
- Prototype: http://localhost:4300/c/TAYXaP6Y9t/proto?page=QVxoe56Dq2
- 34 frames: comparative analysis, reused M2 system/evidence, full product screens, dark Today/Library/Reader, narrow variants, final decisions.
- 112 prototype interactions, 0 missing targets; start frame = Today.
- M5 is not referenced.
