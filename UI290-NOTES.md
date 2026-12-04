# ui.290 · X Money through the agent

The one module built on PayBox, reachable from a PayBox agent. On a server where the X Money rail is open (`PAYBOX_API_KEY` set, as on
production since ui.205), `module: "xmoney"` is on the agent's list and `ember_launch` takes the handle:

- `x_handle`: the X handle whose PayBox wallet receives the coin's fees in USDC (with or without @). Or `x_handles`: up to three
  `{ handle, pct }` adding up to 100. `x_speed`: standard | fast | whale (how often the milestones pay). `x_charity`: a flag.
- The ticket names the handle (`coin.xHandle`, and the split as text); the custodial launch passes `xHandle / xHandles / xSpeed / xCharity`
  to `prepareLaunch` exactly as the site's form does, so the keeper books the creator side to the handle, swaps it to USDC and pays the
  wallet PayBox resolves for it at the milestones. A handle that has not turned on "Let people pay me" keeps its money booked until it does.
- New read, `ember_xmoney` (`GET /api/solana/agent/xmoney?handle=`): what a handle earned on Ember (gross, net, paid, unpaid, the next
  milestone, the coins paying it) and whether PayBox can pay it right now (resolved through `resolve_username` when the key is set; a
  PayBox hiccup is a note on the answer, never a failure). Agents use it before launching for someone, or to answer "how much has
  @handle made".
- `ember_pairs` now lists every module with a one-line blurb and says whether X Money is open on this server.

Everything from ui.289 stands (the plugin, the ticket flow, the trades, the gate's agent smoke, now ten tools). Deploy ui.290 instead of
ui.289; the same `plugin.mjs` upload serves both. In the portal's Test tab, `ember_xmoney` with `{"handle":"<your handle>"}` is a good
first live call once production is on ui.290: it shows the rail is open and PayBox resolves you.
