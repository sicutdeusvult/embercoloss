# ui.288 · The thinking that ate the answer; the read, short and sharp

Two things from your screenshots.

- **`the model answered empty (max_tokens)` on Ask Poly.** Not credits, not tokens in the account: the output budget. Claude Sonnet 5.5 and
  Haiku 5.5 **think before they answer unless told not to**; the thinking is billed as output tokens and counts against `max_tokens`. Ask Poly
  gave the routine model 400 tokens, the model spent them thinking, and the answer came back as thinking only: no text, `stop_reason: max_tokens`.
  The same thing produced some of the `brief …: the model answered empty` lines. The desk now sends each model its lowest thinking setting
  (`thinking: {type: "between_tools"}` on Sonnet 5.5, which rejects `disabled`; `{type: "disabled"}` on Haiku 5.5, Sonnet 5 and Opus 5; nothing on
  Opus 5.5 / Fable / Mythos, which cannot stop thinking and get 1,200 tokens of room instead; nothing on the 4.x models, which are off already) and
  `output_config.effort: low` on the models that take it. Both are knobs: `POLY_AGENT_THINKING=on` leaves the model's default, `POLY_AGENT_EFFORT`
  takes `low | medium | high`. A model that refuses either field (a 400 naming it) is called once more without it and the refusal is remembered;
  an answer that is still all thinking is asked once more with three times the room. Net effect: the thinking tokens you were paying for on every
  brief and every question are gone, and a 400-token answer is a 400-token answer.
- **Citation tags in the brief.** A search turn writes `<cite index="8-4">…</cite>` around the sentences it sourced, and the page showed them. They
  are stripped from every text now (briefs, repairs, answers), including briefs already on the live desk, which are cleaned on the way out.
- **Poly's read, short and sharp.** The prompt asks for it: a headline under 90 characters, 2 or 3 why / 1 or 2 watch / 1 or 2 risks, every bullet one
  sentence of at most 12 words with its number, no two-sentence bullets, no markdown, up to 3 news lines. And the desk enforces it whatever the model
  wrote (`tightenBrief`, on the way in and on the way out, so the briefs written before this build fit too): 3 / 2 / 2 / 3, a bullet over 120
  characters cut at its first sentence end or at a word with an ellipsis, the headline at 140. Ask Poly answers in 2 to 4 sentences (40 to 90 words).
- **The card.** Three pointed columns, each with its own rule and marker (why blue, watch gold, risks red), one sentence a line; the news as compact
  rows with the source's host on the right; the headline clamped to three lines. The columns follow the card's own width (a container query), not the
  viewport: three across on a wide card, why on top with watch and risks side by side in the desk's centre column, one column on a phone, where the
  news rows wrap and drop the host. No text overlaps at any width: the bullets are plain blocks with their own line height.

Deploy as before; no new env needed. `POLY_AGENT_EFFORT=medium` if you ever want deeper reads at a higher price.
