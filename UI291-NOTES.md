# ui.291 · The PayBox badge

Every coin an agent launches through PayBox now says so on the site, from the record the launch already carried (`custodial: { via: 'paybox' }`
since ui.289):

- **Beside the name**: the PayBox tile (the mark as PayBox draws it, rounded like an app icon) next to the curated hallmark on the coin page
  title, on the market table rows, on the explorer cards (in the tag row) and in the explorer's list view. Hover says what it means.
- **Under the title** on the coin page: a strip, "Launched by an AI agent through PayBox: the agent proposed this coin, the creator approved and
  paid the launch ticket in PayBox with a passkey, and Ember launched it. The creator never shared a key; the keeper pays the creator side of
  the fees to that wallet."
- **Finding them**: the explorer's module select has "Launched via PayBox"; the classic table has a PayBox tab; the partner list answers
  `/api/solana/launches?via=paybox` and every row carries `launchedVia`.
- **The demo** has Agent One (AGENT1, pool `DemoPool…081`) as a PayBox launch, so the badge can be seen without a live coin.
- Chinese strings for all of it.

Nothing on the server's money path changed; this is the record read back. Agent One on production shows the badge the moment this build is
live. The tile is PayBox's own mark (the file you sent, resized to 400 / 128 / 64): fine as an attribution of where a coin came from, and worth a
nod from the PayBox team when you talk to them, since it is their trademark on your pages.
