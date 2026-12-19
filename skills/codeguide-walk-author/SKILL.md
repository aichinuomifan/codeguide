---
name: codeguide-walk-author
description: Analyze real repository source and create or update directly playable CodeGuide v0.1.0 project tours (*.walk.yaml or *.walk.yml) with a coherent teaching order, accurate explanations, and verified file/symbol/text anchors. Use for CodeGuide walks, guided code-reading routes, onboarding tours, or call-chain walkthroughs. Do not use to implement or modify the CodeGuide extension, recorder, MR changesets, AI generation, or comment threads.
---

# CodeGuide Walk Author

Produce a finished tour file that CodeGuide `0.1.0` can locate and play. Recommendations, pseudocode, invented locations, or a YAML file with unverified anchors do not complete the task.

## Read first

Before authoring, read [references/walk-format.md](references/walk-format.md) completely. It is the field, parser, locator, and failure reference for v0.1.0. For a new tour, copy or adapt [assets/tour-template.walk.yaml](assets/tour-template.walk.yaml) instead of recalling the schema.

Use the bundled offline validator from this skill directory:

```bash
node scripts/validate-walk.cjs <tour.walk.yaml> --root <workspace-root>
```

## Scope

Work only on the requested tour file. Do not edit the explained project's business source, the CodeGuide extension, prototype HTML, reference samples, schema, or locator. Do not expose unsupported features such as visual recording, `changeset`/GitHub MR scope, AI generation, comment threads, or extra anchor metadata.

Infer sensible defaults when the request is underspecified: use the most informative entry point or public API in the target workspace, write the tour at that workspace root as `<slug>.walk.yaml`, and choose depth from the user's goal. Ask only when the target workspace or desired subject cannot be identified reasonably.

## Authoring workflow

1. **Establish the workspace base.** Identify the folder CodeGuide will use to resolve `at.file`. Prefer placing the tour in the workspace root. If the YAML is nested, pass the actual workspace root to the validator with `--root`; paths are never relative to an arbitrary shell cwd.
2. **Trace real code.** Start from the requested entry, public API, state transition, or call chain. Read the definitions, call sites, types, configuration, and relevant tests. Record only behavior you directly observed. A test proves a scenario only when its setup and assertion actually exercise that scenario.
3. **Design the route before writing YAML.** Give each step one teachable idea. Prefer a sequence such as: establish the map → follow input or control flow → inspect the key decision or boundary → observe the downstream result → confirm with tests or call sites. Use meaningful phase names in `group` and verb/outcome-oriented titles such as “先看清配置的合并顺序”; avoid empty labels such as “代码分析一” or “模块介绍”.
4. **Capture anchors from source as you read.** For each location, select a contiguous snippet from the actual file, choose its enclosing real symbol when useful, and assign its teaching role. Build the explanation around the selected code, not around a location guessed afterward.
5. **Write the lesson.** Use `body` to say where to look, what happens, why it is organized that way, and how it connects upstream/downstream. Add only the optional blocks that help this step. Keep explanations about relationships rather than pasting long source blocks.
6. **Validate and repair.** Run the bundled validator, fix every error by correcting the YAML or choosing a better real anchor, and re-run. Inspect warnings and verify any symbol scope not covered by the offline index. Deliver only after all locations resolve.

## Anchor rules that cannot be relaxed

- `at.file` is a real workspace-relative path using `/`; never use absolute paths, `..` escapes, files outside the root, or nonexistent files.
- `at.symbol` is optional. Fill it with a real top-level or nested path (for example `loadConfig` or `ConfigLoader.load`). Do not invent a symbol for a test, callback, imported binding, or dynamic declaration; omit it when it cannot be confirmed.
- `at.text` is an exact continuous source fragment, not an outline, paraphrase, or assembled excerpt. Multiline text belongs in a YAML literal block such as `|-`.
- Whitespace runs are normalized during matching, but non-whitespace characters and punctuation must match. Do not change identifiers or reformat expressions inside the snippet.
- A found symbol restricts matching to that symbol's range. If the text lies outside it, the plugin does not search the rest of the file. Fix the symbol or the snippet.
- The snippet must be unique in its effective scope. Prefer a complete statement or compact block that is unique in the entire file; that also survives the designed whole-file fallback when a symbol is renamed or unavailable.
- Use `primary` for the main range, `secondary` for related ranges, and `warning` for important easily missed details. Use multiple locations when the relationship between ranges is the lesson.
- Every location needs a short accurate `label`; give every highlight a useful `note` for the native hover summary.

## Teaching quality

- `outlineTitle` is the short question/outcome shown in the outline; `title` is the full panel heading. `category` names the kind of reading move; `goal` states what the reader should understand by the end.
- `visual` is optional. Use `facts` for a small set of concrete facts (type, range, default, result) and `flow` for ordered priority, data flow, or responsibility. Use only tones `neutral`, `blue`, `teal`, or `amber`. Omit decorative cards that add no information.
- `why` is for a real design decision, tradeoff, or likely misunderstanding. Keep it grounded in observed code.
- `check.question` should test the causal rule just taught, not trivia such as the filename. `check.answer` must follow from code already shown or other verified source, including relevant conditions and caveats.
- `body`, `why.body`, `check.question`, and `check.answer` may use inline code, emphasis, simple lists, and workspace-local Markdown images such as `![流程图](docs/flow.png)`. Use images only when a real diagram materially helps; paths are relative to the workspace root and may use `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, or `.avif`. Raw HTML, links, remote URLs, and `data:` images remain unsupported; `note` is for native hover text and should not depend on embedded images.
- Estimate `estimatedMinutes` from the number and density of steps, not as a promise. Chinese prose may mix naturally with exact English identifiers from source.

## Validation and failure handling

Run the bundled validator from the target workspace when possible so it can auto-detect TypeScript symbols. From a different cwd, pass absolute paths or run from a directory where `typescript` is resolvable. For non-TypeScript languages, `--symbols <index.json>` may supply `CodeSymbol[]` ranges; see the reference for its shape.

The validator checks strict v0.1.0 structure, paths, file existence, whole-file unique matching after whitespace normalization, and symbol containment when a symbol index is available. It also rejects symlink escapes. Its exit code is `0` only when there are no errors.

Handle failures without weakening the rules:

- **YAML/schema error:** correct syntax, required fields, unknown fields, enum values, or duplicate IDs. Never add extra metadata to make a file “fit”.
- **Missing or escaped file:** correct `at.file` or `--root`. Never move or edit project source to satisfy the tour unless the user separately asks.
- **Text not found:** re-open the current source, copy the actual continuous fragment, and retry. Do not treat a similar-looking fragment as a match.
- **Ambiguous match:** choose a larger fragment with distinguishing context that occurs once. Do not rely on line numbers or “first occurrence”.
- **Outside symbol:** correct the symbol path to the actual enclosing declaration, or select the snippet that teaches the intended idea inside that declaration.
- **`anchor.symbol-unverified`:** whole-file uniqueness is confirmed, but the symbol scope is not. Confirm it through an editor outline, a supplied `--symbols` index, or actual CodeGuide playback. If it still cannot be verified, prefer omitting the optional symbol and delivering a verified whole-file anchor; report the limitation instead of claiming symbol validation.
- **`anchor.file-fallback`:** the offline index did not find the symbol, so CodeGuide will also fall back to the whole-file match. Keep the unique snippet, and when using the real CodeGuide extension confirm there is no stale highlight.

Inside the CodeGuide plugin repository, `npm test` includes `test/demo.test.ts`, which checks the bundled configuration example against its reference YAML and demo sources. Run it when exercising that repository. Never change CodeGuide's parser or locator to make a bad tour pass.

## Delivery

Write the requested `.walk.yaml` or `.walk.yml` and report:

- the created or updated file path;
- the number of steps and the teaching route in one short sentence per phase;
- the exact validator command and result;
- any warnings, fallback-only symbols, or symbol scopes that could not be independently verified.

If the user asks for analysis only, do not create files. If they ask for a tour, finish the tour file; stop before delivery when any location is missing, non-unique, outside its symbol, or otherwise unverified.
