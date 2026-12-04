# ui.287 · POLY Agent, by name; briefs that always parse; Ask Poly that answers

Three things from the second live hour.

- **The name.** The page and the API said `claude-sonnet-5-5` / `claude-haiku-5-5`. They now say **POLY Agent** everywhere a visitor reads
  (the status line, the brief card, the Ask answer, `/api/solana/poly`, `/poly/market`, `/poly/ask`); the model ids stay in the server log
  and the env. The desk's status `model` is `POLY Agent` (or `off`), a brief carries `agent`, an answer carries `agent`.
- **"the brief was not JSON".** A search turn can write prose, fence the object, or run out of output budget mid-object. `parseBrief` now
  strips fences, starts at `{"direction"`, reads the longest balanced object, and when the object was cut closes it (`closeJson`: an open
  string, a dangling key, a dangling colon, a trailing comma, the open arrays and objects). A search turn gets 2,000 output tokens. When the
  answer still is not JSON, one cheap repair call on the routine model turns the analyst's own answer into the object (its facts and URLs kept),
  so the search that ran is not wasted. The log says `repaired`.
- **"I'd stay".** Ask Poly ran on the brief's system prompt, whose first rule is "answer with ONE JSON object": the routine model obeyed the
  spirit and answered in three words. Ask Poly has its own prompt now (`ASK_SYSTEM`: 3 to 6 sentences, the read, the facts, what would change
  it, no JSON, no list), 400 output tokens, and an answer under 40 characters is retried once on the main model.
- **The stale error.** `brief lol-fur-…: the model answered empty` stayed on the status line after briefs were landing: a brief that lands
  clears the last error, and the view hides an error older than 15 minutes.

The `lol-fur-c9…` lines in the log came from the ui.284 desk before the restart; with ui.286 on, sports lines are out of the pick and the
first refresh after boot replaces them.
