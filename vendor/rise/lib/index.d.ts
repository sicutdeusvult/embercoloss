import z, { ZodSchema } from "zod";
import { AccountMeta, AccountRole, Address, Blockhash, Codec, Decoder, Encoder, Instruction, InstructionWithAccounts, InstructionWithData, ReadonlyAccount, ReadonlySignerAccount, ReadonlyUint8Array, Signature, Transaction, TransactionWithLifetime, WritableAccount, WritableSignerAccount, createSolanaRpc } from "@solana/kit";
import { StoreApi } from "zustand/vanilla";

//#region src/http/transport.d.ts
type ParamValue = string | number | boolean | string[] | number[] | null | undefined;
type QueryParams = Record<string, ParamValue> | URLSearchParams;
interface RequestOptions {
  params?: QueryParams;
  headers?: Record<string, string>;
  auth?: "disabled" | "optional" | "required";
  /**
  * @deprecated Ignored by the transport and retained only for compatibility.
  */
  routeId?: string;
}
interface HttpTransport {
  fetch(method: string, endpoint: string, options?: RequestOptions, body?: unknown): Promise<Response>;
}
declare function send<T>(transport: HttpTransport, method: string, endpoint: string, schema: z.ZodSchema<T>, options?: RequestOptions, body?: unknown): Promise<T>;
declare const get: <T>(t: HttpTransport, ep: string, s: z.ZodSchema<T>, o?: RequestOptions) => Promise<T>;
declare const post: <T>(t: HttpTransport, ep: string, s: z.ZodSchema<T>, body?: unknown, o?: RequestOptions) => Promise<T>;
declare const put: <T>(t: HttpTransport, ep: string, s: z.ZodSchema<T>, body?: unknown, o?: RequestOptions) => Promise<T>;
declare const patch: <T>(t: HttpTransport, ep: string, s: z.ZodSchema<T>, body?: unknown, o?: RequestOptions) => Promise<T>;
declare const del: <T>(t: HttpTransport, ep: string, s: z.ZodSchema<T>, o?: RequestOptions) => Promise<T>;
//#endregion
//#region src/http/rateLimitRetry.d.ts
interface RateLimitRetryConfig {
  /** Maximum number of retries after the initial request. */
  maxRetries?: number;
  /** Maximum total time spent waiting between retries. */
  maxTotalWaitMs?: number;
  /** Fallback delay used when Retry-After is missing or invalid. */
  fallbackDelayMs?: number;
}
//#endregion
//#region src/api/candles/types.d.ts
interface ApiCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen?: number;
  markHigh?: number;
  markLow?: number;
  markClose?: number;
  volume: number;
  /** Quote volume for the candle period. */
  volumeQuote?: number;
  tradeCount: number;
  /** External candle source name (e.g., "binance", "coinbase"). Omitted for exchange candles. */
  externalSource?: string;
}
declare const ApiCandleSchema: z.ZodType<ApiCandle>;
interface TradingCandlesQuery {
  timeframe: string;
  startTime?: number;
  endTime?: number;
  limit?: number;
  /** Opt-in external candles stored in the DB (default: false). */
  enableExternalSource?: boolean;
}
declare const TradingCandlesQuerySchema: z.ZodType<TradingCandlesQuery>;
//#endregion
//#region src/api/candles/client.d.ts
declare class V1CandlesClient {
  private http;
  constructor(http: HttpTransport);
  getCandles(symbol: string, params?: TradingCandlesQuery): Promise<ApiCandle[]>;
}
//#endregion
//#region src/api/collateral/types.d.ts
interface CollateralHistoryRequest {
  /** Trader PDA index for legacy authority-based collateral history calls. */
  pdaIndex?: number;
  /** Number of items to return (max 1000) */
  limit?: number;
  /** Cursor for fetching older events (base64-encoded) */
  nextCursor?: string;
  /** Cursor for fetching newer events (base64-encoded) */
  prevCursor?: string;
  /** Legacy cursor param (deprecated, use nextCursor) */
  cursor?: string;
}
type CollateralEventType = "deposit" | "withdrawal" | "transfer";
interface CollateralEvent {
  slot: number;
  slotIndex: number;
  eventIndex: number;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  eventType: CollateralEventType;
  amount: number;
  collateralAfter: number;
  timestamp: number;
}
interface CollateralHistoryResponse {
  data: CollateralEvent[];
  nextCursor: string | null;
  prevCursor: string | null;
  hasMore: boolean;
}
declare const CollateralEventSchema: z.ZodType<CollateralEvent>;
declare const CollateralHistoryResponseSchema: z.ZodType<CollateralHistoryResponse>;
//#endregion
//#region src/api/collateral/client.d.ts
declare class V1CollateralClient {
  private readonly http;
  constructor(http: HttpTransport);
  getUserCollateralHistory(userPubkey: string, request?: Omit<CollateralHistoryRequest, "pdaIndex">): Promise<CollateralHistoryResponse>;
  getTraderCollateralHistory(authority: string, request?: CollateralHistoryRequest): Promise<CollateralHistoryResponse>;
  getTraderPdaCollateralHistory(traderPubkey: string, request?: Omit<CollateralHistoryRequest, "pdaIndex">): Promise<CollateralHistoryResponse>;
  getAllUserCollateralHistory(userPubkey: string, pageSize?: number, request?: Omit<CollateralHistoryRequest, "limit" | "nextCursor" | "pdaIndex">): Promise<CollateralHistoryResponse["data"]>;
  getAllTraderCollateralHistory(authority: string, pageSize?: number, request?: Omit<CollateralHistoryRequest, "limit" | "nextCursor">): Promise<CollateralHistoryResponse["data"]>;
  getAllTraderPdaCollateralHistory(traderPubkey: string, pageSize?: number, request?: Omit<CollateralHistoryRequest, "limit" | "nextCursor" | "pdaIndex">): Promise<CollateralHistoryResponse["data"]>;
}
//#endregion
//#region src/primitives/TokenAmount/types.d.ts
interface TokenAmount {
  value: number;
  decimals: number;
  ui: string;
}
declare const TokenAmountSchema: z.ZodType<TokenAmount>;
//#endregion
//#region src/api/exchange/types.d.ts
interface AuthoritySet {
  rootAuthority: string;
  riskAuthority: string;
  marketAuthority: string;
  oracleAuthority: string;
  adlAuthority: string;
  cancelAuthority: string;
  backstopAuthority: string;
}
declare const AuthoritySetSchema: z.ZodType<AuthoritySet>;
interface ExchangeKeys {
  globalConfig: string;
  currentAuthorities: AuthoritySet;
  pendingAuthorities: AuthoritySet;
  canonicalMint: string;
  globalVault: string;
  perpAssetMap: string;
  globalTraderIndex: string[];
  activeTraderBuffer: string[];
  withdrawQueue: string;
}
declare const ExchangeKeysSchema: z.ZodType<ExchangeKeys>;
interface RegisterIxAccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}
declare const RegisterIxAccountMetaSchema: z.ZodType<RegisterIxAccountMeta>;
interface RegisterIxInstruction {
  data: number[];
  keys: RegisterIxAccountMeta[];
  programId: string;
}
declare const RegisterIxInstructionSchema: z.ZodType<RegisterIxInstruction>;
interface BuildRegisterIxsRequest {
  traderAuthority: string;
  txFeePayer: string;
  maxPositions?: number;
}
declare const BuildRegisterIxsRequestSchema: z.ZodType<BuildRegisterIxsRequest>;
interface BuildRegisterIxsResponse {
  instructions: RegisterIxInstruction[];
  traderPda: string;
  traderOnboarder: string;
  txFeePayer: string;
  maxPositions: number;
  includeRegisterTrader: boolean;
}
declare const BuildRegisterIxsResponseSchema: z.ZodType<BuildRegisterIxsResponse>;
interface SendRegisterIxsRequest {
  transaction: string;
  traderAuthority: string;
  txFeePayer: string;
  maxPositions?: number;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
declare const SendRegisterIxsRequestSchema: z.ZodType<SendRegisterIxsRequest>;
interface SendRegisterIxsResponse {
  signature: string;
  traderPda: string;
  traderOnboarder: string;
  txFeePayer: string;
  maxPositions: number;
  includeRegisterTrader: boolean;
}
declare const SendRegisterIxsResponseSchema: z.ZodType<SendRegisterIxsResponse>;
interface ExchangeStatusView {
  active: boolean;
  gated: boolean;
  withdrawalsAvailable: boolean;
}
declare const ExchangeStatusViewSchema: z.ZodType<ExchangeStatusView>;
interface ExchangeLeverageTier {
  maxLeverage: number;
  maxSizeBaseLots: number;
  /** Limit order risk factor as a percentage (e.g. 60 = 60%). */
  limitOrderRiskFactor: number;
  /** Limit order risk factor in basis points (e.g. 6000 = 60%). */
  limitOrderRiskFactorBps?: number;
}
declare const ExchangeLeverageTierSchema: z.ZodType<ExchangeLeverageTier>;
interface ExchangeRiskFactors {
  /** Maintenance margin risk factor as a percentage (e.g. 50 = 50%). */
  maintenance: number;
  /** Maintenance margin risk factor in basis points (e.g. 5000 = 50%). */
  maintenanceBps?: number;
  /** Backstop liquidation risk factor as a percentage. */
  backstop: number;
  /** Backstop liquidation risk factor in basis points. */
  backstopBps?: number;
  /** High-risk threshold as a percentage. */
  highRisk: number;
  /** High-risk threshold in basis points. */
  highRiskBps?: number;
  /** Positive unrealized PnL discount factor as a percentage. */
  upnl: number;
  /** Positive unrealized PnL discount factor in basis points. */
  upnlBps?: number;
  /** Positive unrealized PnL discount factor for withdrawals as a percentage. */
  upnlForWithdrawals: number;
  /** Positive unrealized PnL discount factor for withdrawals in basis points. */
  upnlForWithdrawalsBps?: number;
  /** Cancel-order risk factor as a percentage. */
  cancelOrder: number;
  /** Cancel-order risk factor in basis points. */
  cancelOrderBps?: number;
}
declare const ExchangeRiskFactorsSchema: z.ZodType<ExchangeRiskFactors>;
interface MarketCalendar {
  id: string;
  description: string;
  calendarUri: string;
  contentSha256: string;
  nextMarketTransitionUtc?: string | null;
}
declare const MarketCalendarSchema: z.ZodType<MarketCalendar>;
interface MarketPublicMetadata {
  name?: string | null;
  description?: string | null;
  logoUri?: string | null;
  coinGeckoId?: string | null;
  coinMarketCapId?: number | null;
  tokensXyzAssetId?: string | null;
  calendar?: MarketCalendar | null;
  displayColor?: string | null;
}
declare const MarketPublicMetadataSchema: z.ZodType<MarketPublicMetadata>;
interface MarketStatsSnapshot {
  slot: number;
  slotIndex: number;
  openInterestBaseLots: string;
  fundingStartIntervalTimestamp: string;
  cumulativeFundingRate: string;
}
declare const MarketStatsSnapshotSchema: z.ZodType<MarketStatsSnapshot>;
interface ExchangeMarketConfig {
  symbol: string;
  assetId: number;
  marketStatus: string;
  commodityStatus?: string;
  commodityMetadata?: ExchangeViewCommodityMetadata | null;
  metadata?: MarketPublicMetadata | null;
  marketPubkey: string;
  splinePubkey: string;
  tickSize: number;
  baseLotsDecimals: number;
  takerFee: number;
  makerFee: number;
  leverageTiers: ExchangeLeverageTier[];
  riskFactors: ExchangeRiskFactors;
  fundingIntervalSeconds: number;
  fundingPeriodSeconds: number;
  maxFundingRatePerInterval: number;
  maxFundingRatePerIntervalPercentage: number;
  openInterestCapBaseLots: string;
  maxLiquidationSizeBaseLots: string;
  isolatedOnly: boolean;
  statsSnapshot?: MarketStatsSnapshot;
}
declare const ExchangeMarketConfigSchema: z.ZodType<ExchangeMarketConfig>;
interface ExchangeViewMarketPriceBand {
  min: TokenAmount;
  max: TokenAmount;
}
declare const ExchangeViewMarketPriceBandSchema: z.ZodType<ExchangeViewMarketPriceBand>;
interface ExchangeViewCommodityMetadata {
  isCommodity: boolean;
  isReopen: boolean;
  isAfterHours: boolean;
  status: string;
  afterHoursRadius: TokenAmount;
  lastKnownIndexPrice?: TokenAmount | null;
  markPriceBand?: ExchangeViewMarketPriceBand | null;
  executionPriceBand?: ExchangeViewMarketPriceBand | null;
  lastIndexExpiryTimestamp?: number | null;
}
declare const ExchangeViewCommodityMetadataSchema: z.ZodType<ExchangeViewCommodityMetadata>;
interface ExchangeConfig {
  keys: ExchangeKeys;
  markets: ExchangeMarketConfig[];
}
declare const ExchangeConfigSchema: z.ZodType<ExchangeConfig>;
interface ExchangeWsLeverageTier {
  maxLeverage: number;
  maxSizeBaseLots: bigint;
  /** Limit order risk factor in basis points (e.g. 6000 = 60%). */
  limitOrderRiskFactor: number;
}
declare const ExchangeWsLeverageTierSchema: z.ZodType<ExchangeWsLeverageTier>;
interface ExchangeWsFundingConfig {
  fundingIntervalSeconds: number;
  fundingPeriodSeconds: number;
  maxFundingRatePerInterval: number;
}
declare const ExchangeWsFundingConfigSchema: z.ZodType<ExchangeWsFundingConfig>;
interface ExchangeWsFeeConfig {
  takerFee: number;
  makerFee: number;
}
declare const ExchangeWsFeeConfigSchema: z.ZodType<ExchangeWsFeeConfig>;
type ExchangeWsValidationRule = "ignore" | "require" | "forbid";
declare const ExchangeWsValidationRuleSchema: z.ZodType<ExchangeWsValidationRule>;
type ExchangeWsRiskActionPriceValidityRules = ExchangeWsValidationRule[][][];
declare const ExchangeWsRiskActionPriceValidityRulesSchema: z.ZodType<ExchangeWsRiskActionPriceValidityRules>;
interface ExchangeWsMarkPriceParameters {
  emaPeriodSlots: bigint;
  emaDiffRadius: bigint;
  bookPriceRadius: bigint;
  commoditiesAfterHoursRadius: bigint;
  commoditiesAfterHoursRadiusBps: bigint;
  adjustedExchangeSpotPriceWeight: bigint;
  bookPriceWeight: bigint;
  exchangePerpPriceWeight: bigint;
  spotPriceStaleThreshold: bigint;
  bookPriceStaleThreshold: bigint;
  bookHardStaleMultiplier?: number;
  perpPriceStaleThreshold: bigint;
  riskActionPriceValidityRules: ExchangeWsRiskActionPriceValidityRules;
  oracleDivergenceRadius: number;
  oracleHardStaleMultiplier?: number;
  minOracleResponses: number;
}
declare const ExchangeWsMarkPriceParametersSchema: z.ZodType<ExchangeWsMarkPriceParameters>;
interface ExchangeWsMarketPriceBand {
  lower: TokenAmount;
  upper: TokenAmount;
}
declare const ExchangeWsMarketPriceBandSchema: z.ZodType<ExchangeWsMarketPriceBand>;
interface ExchangeWsCommodityMetadata {
  isCommodity: boolean;
  isReopen: boolean;
  isAfterHours: boolean;
  status: string;
  afterHoursRadius: TokenAmount;
  lastKnownIndexPrice?: TokenAmount | null;
  markPriceBand?: ExchangeWsMarketPriceBand | null;
  executionPriceBand?: ExchangeWsMarketPriceBand | null;
  lastIndexExpiryTimestamp?: number | null;
}
declare const ExchangeWsCommodityMetadataSchema: z.ZodType<ExchangeWsCommodityMetadata>;
interface ExchangeStateSnapshot {
  programId: string;
  globalConfig: string;
  currentAuthorities: AuthoritySet;
  canonicalMint: string;
  usdcMint: string;
  globalVault: string;
  perpAssetMap: string;
  globalTraderIndex: string[];
  activeTraderBuffer: string[];
  withdrawQueue: string;
  exchangeStatusBits: number;
  exchangeStatusFeatures: string[];
  active: boolean;
  gated: boolean;
  withdrawalsAvailable: boolean;
}
declare const ExchangeStateSnapshotSchema: z.ZodType<ExchangeStateSnapshot>;
interface ExchangeMarketSnapshot {
  symbol: string;
  assetId: number;
  marketStatus: string;
  marketPubkey: string;
  splinePubkey: string;
  tickSize: number;
  baseLotsDecimals: number;
  takerFee: number;
  makerFee: number;
  leverageTiers: ExchangeWsLeverageTier[];
  riskFactors: ExchangeRiskFactors;
  fundingConfig: ExchangeWsFundingConfig;
  openInterestCapBaseLots: bigint;
  maxLiquidationSizeBaseLots: bigint;
  isolatedOnly: boolean;
  markPriceParameters: ExchangeWsMarkPriceParameters;
  commodityMetadata?: ExchangeWsCommodityMetadata | null;
  metadata?: MarketPublicMetadata | null;
}
declare const ExchangeMarketSnapshotSchema: z.ZodType<ExchangeMarketSnapshot>;
type ExchangeSnapshotEncoding = "json" | "base64+zstd";
declare const ExchangeSnapshotEncodingSchema: z.ZodType<ExchangeSnapshotEncoding>;
interface ExchangeSnapshotView {
  version: number;
  sequenceNumber?: bigint;
  slot: bigint;
  slotIndex: number;
  exchange: ExchangeStateSnapshot;
  markets: ExchangeMarketSnapshot[];
}
declare const ExchangeSnapshotViewSchema: z.ZodType<ExchangeSnapshotView>;
//#endregion
//#region src/api/exchange/client.d.ts
declare class V1ExchangeClient {
  private http;
  constructor(http: HttpTransport);
  getExchange(): Promise<ExchangeConfig>;
  getSnapshot(): Promise<ExchangeSnapshotView>;
  getMarket(symbol: string): Promise<ExchangeMarketConfig>;
  getStatus(): Promise<ExchangeStatusView>;
  getKeys(): Promise<ExchangeKeys>;
  getMarkets(): Promise<ExchangeMarketConfig[]>;
  buildRegisterIxs(request: BuildRegisterIxsRequest): Promise<BuildRegisterIxsResponse>;
  sendRegisterIxs(request: SendRegisterIxsRequest): Promise<SendRegisterIxsResponse>;
}
//#endregion
//#region src/api/funding/types.d.ts
interface FundingHourlyRequest {
  symbol?: string;
  limit?: number;
  cursor?: string;
  traderPdaIndex?: number;
}
interface TraderFundingHistoryRequest {
  pdaIndex?: number;
  symbol?: string;
  startTime?: number;
  endTime?: number;
  limit?: number;
  cursor?: string;
  resolution?: string;
}
interface FundingRateHistoryRequest {
  startTime?: number;
  endTime?: number;
  limit?: number;
}
interface FundingOverviewRequest {
  startTime?: number;
  endTime?: number;
  perMarketLimit?: number;
}
interface FundingHourlyEvent {
  timestamp: number;
  symbol: string;
  fundingPayment: string;
  fundingRatePercentage: string;
  positionSize: string;
  positionSide: string;
}
declare const FundingHourlyEventSchema: z.ZodType<FundingHourlyEvent>;
interface FundingHourlyHistoryResponse {
  events: FundingHourlyEvent[];
  prevCursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
type TraderFundingHistoryResponse = FundingHourlyHistoryResponse;
declare const FundingHourlyHistoryResponseSchema: z.ZodType<FundingHourlyHistoryResponse>;
declare const TraderFundingHistoryResponseSchema: z.ZodType<TraderFundingHistoryResponse>;
interface FundingRatePoint {
  timestamp: number;
  fundingRatePercentage: string;
}
declare const FundingRatePointSchema: z.ZodType<FundingRatePoint>;
interface FundingRateHistoryResponse {
  marketId: number;
  symbol: string;
  rates: FundingRatePoint[];
}
declare const FundingRateHistoryResponseSchema: z.ZodType<FundingRateHistoryResponse>;
interface FundingOverviewPoint {
  timestamp: number;
  fundingAmountPerUnit: string;
  markPrice: string;
  fundingRate: string;
}
declare const FundingOverviewPointSchema: z.ZodType<FundingOverviewPoint>;
interface FundingOverviewSeries {
  marketId: number;
  symbol: string;
  points: FundingOverviewPoint[];
}
declare const FundingOverviewSeriesSchema: z.ZodType<FundingOverviewSeries>;
interface FundingOverviewResponse {
  series: FundingOverviewSeries[];
}
declare const FundingOverviewResponseSchema: z.ZodType<FundingOverviewResponse>;
interface GlobalFeeView {
  slot: number;
  quoteDecimals: number;
  totalQuoteFees: TokenAmount;
  unclaimedQuoteFees: TokenAmount;
  globalVault: string;
  globalVaultBalance: TokenAmount;
}
declare const GlobalFeeViewSchema: z.ZodType<GlobalFeeView>;
//#endregion
//#region src/api/funding/client.d.ts
declare class V1FundingClient {
  private readonly http;
  constructor(http: HttpTransport);
  getUserFundingHourly(userPubkey: string, request?: FundingHourlyRequest): Promise<FundingHourlyHistoryResponse>;
  getTraderFundingHistory(authority: string, request?: TraderFundingHistoryRequest): Promise<TraderFundingHistoryResponse>;
  getFundingRateHistory(symbol: string, request?: FundingRateHistoryRequest): Promise<FundingRateHistoryResponse>;
  getFundingOverview(request?: FundingOverviewRequest): Promise<FundingOverviewResponse>;
}
//#endregion
//#region src/core/utils/branded.d.ts
declare const __brand: unique symbol;
type Brand<B extends string> = {
  readonly [__brand]: B;
};
type Branded<T, B extends string> = T & Brand<B>;
//#endregion
//#region src/primitives/_numberTypes/types.d.ts
type Ticks = Branded<bigint, "Ticks">;
type BaseLots = Branded<bigint, "BaseLots">;
type BaseLotsPerTick = Branded<bigint, "BaseLotsPerTick">;
type QuoteLots = Branded<bigint, "QuoteLots">;
type SignedBaseLots = Branded<bigint, "SignedBaseLots">;
type SignedQuoteLots = Branded<bigint, "SignedQuoteLots">;
//#endregion
//#region src/primitives/_numberTypes/casters.d.ts
declare const ticks: (value: number | bigint | string) => Ticks;
declare const baseLots: (value: number | bigint | string) => BaseLots;
declare const baseLotsPerTick: (value: number | bigint | string) => BaseLotsPerTick;
declare const quoteLots: (value: number | bigint | string) => QuoteLots;
declare const signedBaseLots: (value: number | bigint | string) => SignedBaseLots;
declare const signedQuoteLots: (value: number | bigint | string) => SignedQuoteLots;
//#endregion
//#region src/primitives/_numberTypes/codec.d.ts
declare const getTicksDecoder: () => Decoder<Ticks>;
declare const getTicksEncoder: () => Encoder<Ticks>;
declare const getTicksCodec: () => Codec<Ticks>;
declare const getBaseLotsDecoder: () => Decoder<BaseLots>;
declare const getBaseLotsEncoder: () => Encoder<BaseLots>;
declare const getBaseLotsCodec: () => Codec<BaseLots>;
declare const getBaseLotsPerTickDecoder: () => Decoder<BaseLotsPerTick>;
declare const getBaseLotsPerTickEncoder: () => Encoder<BaseLotsPerTick>;
declare const getBaseLotsPerTickCodec: () => Codec<BaseLotsPerTick>;
declare const getQuoteLotsDecoder: () => Decoder<QuoteLots>;
declare const getQuoteLotsEncoder: () => Encoder<QuoteLots>;
declare const getQuoteLotsCodec: () => Codec<QuoteLots>;
declare const getSignedBaseLotsDecoder: () => Decoder<SignedBaseLots>;
declare const getSignedBaseLotsEncoder: () => Encoder<SignedBaseLots>;
declare const getSignedBaseLotsCodec: () => Codec<SignedBaseLots>;
declare const getSignedQuoteLotsDecoder: () => Decoder<SignedQuoteLots>;
declare const getSignedQuoteLotsEncoder: () => Encoder<SignedQuoteLots>;
declare const getSignedQuoteLotsCodec: () => Codec<SignedQuoteLots>;
//#endregion
//#region src/primitives/FIFOOrderId/types.d.ts
interface FIFOOrderId {
  /**
  The price of the order, in ticks. Each market has a designated
  tick size (some number of quote lots per base unit) that is used to
  convert the price to ticks. For example, if the tick size is 0.01,
  then a price of 1.23 is converted to 123 ticks. If the quote lot
  size is 0.001, this means that there is a spacing of 10 quote lots
  in between each tick.
  */
  priceInTicks: Ticks;
  /**
  This is the unique identifier of the order, which is used to determine
  the side of the order. It is derived from the sequence number of the
  market.
  
  If the order is a bid, the sequence number will have its bits inverted,
  and if it is an ask, the sequence number will be used as is.
  
  The way to identify the side of the order is to check the leading bit of
  `order_id`. A leading bit of 0 indicates an ask, and a leading bit
  of 1 indicates a bid. See Side::from_order_id.
  */
  orderSequenceNumber: bigint;
}
//#endregion
//#region src/primitives/FIFOOrderId/codec.d.ts
declare const getFIFOOrderIdDecoder: () => Decoder<FIFOOrderId>;
declare const getFIFOOrderIdEncoder: () => Encoder<FIFOOrderId>;
declare const getFIFOOrderIdCodec: () => Codec<FIFOOrderId>;
//#endregion
//#region src/primitives/StopLoss/types.d.ts
/**
* Direction for stop loss trigger.
* - GreaterThan: trigger when price rises above the threshold
* - LessThan: trigger when price falls below the threshold
*/
declare enum Direction {
  GreaterThan = 0,
  LessThan = 1
}
/**
* Order type for stop loss execution.
* - IOC: execute immediately, cancelling any unfilled remainder
* - Limit: place a limit order at the execution price
*/
declare enum StopLossOrderKind {
  IOC = 0,
  Limit = 1
}
//#endregion
//#region src/primitives/StopLoss/codec.d.ts
declare const getDirectionEncoder: () => Encoder<Direction>;
declare const getDirectionDecoder: () => Decoder<Direction>;
declare const getDirectionCodec: () => Codec<Direction>;
declare const getStopLossOrderKindEncoder: () => Encoder<StopLossOrderKind>;
declare const getStopLossOrderKindDecoder: () => Decoder<StopLossOrderKind>;
declare const getStopLossOrderKindCodec: () => Codec<StopLossOrderKind>;
//#endregion
//#region src/primitives/Side/types.d.ts
/**
* Side of an order - either Bid (buy) or Ask (sell)
*/
declare enum Side {
  Bid = 0,
  Ask = 1
}
//#endregion
//#region src/primitives/Side/casters.d.ts
/**
* Converts a string representation of a side to the Side enum.
* Accepts "bid", "buy" (converts to Side.Bid) or "ask", "sell" (converts to Side.Ask).
* Case-insensitive.
*
* @param value - The string representation of the side: "bid", "buy", "ask", or "sell"
* @returns The corresponding Side enum value
* @throws Error if the input string is not a valid side value
*
* @example
* ```typescript
* side("bid")  // Returns Side.Bid
* side("buy")  // Returns Side.Bid
* side("ask")  // Returns Side.Ask
* side("sell") // Returns Side.Ask
* side("BID")  // Returns Side.Bid (case-insensitive)
* ```
*/
declare const side: (value: "bid" | "buy" | "ask" | "sell") => Side;
//#endregion
//#region src/primitives/Side/codec.d.ts
declare const getSideDecoder: () => Decoder<Side>;
declare const getSideEncoder: () => Encoder<Side>;
//#endregion
//#region src/primitives/_addressTypes/types.d.ts
type PhoenixProgramAddress = Branded<Address, "PhoenixProgram">;
type LogAuthorityAddress = Branded<Address, "LogAuthority">;
type GlobalConfigurationAddress = Branded<Address, "GlobalConfig">;
type MintAddress = Branded<Address, "Mint">;
type SPLTokenProgramAddress = Branded<Address, "SPLTokenProgram">;
type SPLATAProgramAddress = Branded<Address, "SPLATAProgram">;
type SystemProgramAddress = Branded<Address, "SystemProgram">;
type EmberProgramAddress = Branded<Address, "EmberProgram">;
type FlameProgramAddress = Branded<Address, "FlameProgram">;
type Authority = Branded<Address, "Authority">;
type PerpAssetMapAddress = Branded<Address, "PerpAssetMap">;
type TraderAddress = Branded<Address, "Trader">;
type MarketAddress = Branded<Address, "Market">;
type SplineCollectionAddress = Branded<Address, "SplineCollection">;
type ActiveTraderBufferHeaderAddress = Branded<Address, "ActiveTraderBufferHeader">;
type ActiveTraderBufferArenaAddress = Branded<Address, "ActiveTraderBufferArena">;
type ActiveTraderBufferAddressArray = [ActiveTraderBufferHeaderAddress, ...ActiveTraderBufferArenaAddress[]];
type GlobalTraderIndexHeaderAddress = Branded<Address, "GlobalTraderIndexHeader">;
type GlobalTraderIndexArenaAddress = Branded<Address, "GlobalTraderIndexArena">;
type GlobalTraderIndexAddressArray = [GlobalTraderIndexHeaderAddress, ...GlobalTraderIndexArenaAddress[]];
type TokenAccountAddress = Branded<Address, "TokenAccount">;
type GlobalVaultAddress = Branded<Address, "GlobalVault">;
type WithdrawQueueAddress = Branded<Address, "WithdrawQueue">;
type EmberStateAddress = Branded<Address, "EmberState">;
type EmberVaultAddress = Branded<Address, "EmberVault">;
//#endregion
//#region src/primitives/OrderPacket/types.d.ts
/**
* Order flags for specifying order behavior
*/
declare enum OrderFlags {
  /** No special flags */
  None = 0,
  /** Stop-loss direction bit for TP/SL trigger-origin orders */
  IsStopLossDirection = 16,
  /** Conditional trigger-origin order bit */
  IsConditionalOrder = 32,
  /** TP/SL trigger-origin order bit */
  IsStopLoss = 64,
  /** Reduce only flag - order can only reduce existing position */
  ReduceOnly = 128
}
/**
* Self-trade behavior for orders that can match against existing orders
*/
declare enum SelfTradeBehavior {
  /** Abort the new order if it would self-trade */
  Abort = 0,
  /** Cancel the existing order and provide the new order */
  CancelProvide = 1,
  /** Decrement the existing order and provide the new order */
  DecrementTake = 2
}
/**
* This order type is used to place a limit order on the book.
* It will never be matched against other existing limit orders
*/
interface PostOnlyOrderPacket {
  side: Side;
  /**
  * The price of the order, in ticks
  */
  priceInTicks: Ticks;
  /**
  * The number of base lots to place on the book
  */
  numBaseLots: BaseLots;
  /**
  * The client order id used to identify the order in the response to the client
  */
  clientOrderId: bigint;
  /**
  * Flag for whether or not to slide the order to the top of the book if it would immediately match
  */
  slide: boolean;
  /**
  * If this is set, the order will be invalid after the specified slot
  */
  lastValidSlot: bigint | null;
  orderFlags: OrderFlags;
  /**
  * If set, cancels resting orders rather than rejecting when margin check fails
  */
  cancelExisting: boolean;
}
/**
* This order type is used to place a limit order on the book.
* It can be matched against other existing limit orders, but will be posted
* at the specified level if it is not matched.
*/
interface LimitOrderPacket {
  /** Side of the order (Bid or Ask) */
  side: Side;
  /** The price of the order, in ticks */
  priceInTicks: Ticks;
  /** Total number of base lots to place on the book or fill at a better price */
  numBaseLots: BaseLots;
  /** How the matching engine should handle a self trade */
  selfTradeBehavior: SelfTradeBehavior;
  /** Number of orders to match against. If this is null there is no limit */
  matchLimit: bigint | null;
  /** Client order id used to identify the order in the response to the client */
  clientOrderId: bigint;
  /** If this is set, the order will be invalid after the specified slot */
  lastValidSlot: bigint | null;
  orderFlags: OrderFlags;
  /**
  * If set, cancels resting orders rather than rejecting when margin check fails
  */
  cancelExisting: boolean;
}
/**
* This order type is used to place an order that will be matched against
* existing resting orders. If the order matches fewer than `min_lots`
* lots, it will be cancelled.
*
* Fill or Kill (FOK) orders are a subset of Immediate or Cancel (IOC)
* orders where either the `numBaseLots` is equal to the
* `minBaseLotsToFill` of the order, or the `numQuoteLots` is
* equal to the `minQuoteLotsToFill` of the order.
*/
interface ImmediateOrCancelOrderPacket {
  /** Side of the order (Bid or Ask) */
  side: Side;
  /**
  * The most aggressive price an order can be matched at. If this value is null,
  * then the order is treated as a market order.
  */
  priceInTicks: Ticks | null;
  /**
  * The number of base lots to fill against the order book. This must be set to a nonzero value.
  */
  numBaseLots: BaseLots;
  /**
  * The number of quote lots to fill against the order book. This can optionally be set to a nonzero value.
  */
  numQuoteLots: QuoteLots | null;
  /**
  * The minimum number of base lots to fill against the order book. If the order does not fill this many base lots, it will be voided.
  */
  minBaseLotsToFill: BaseLots;
  /**
  * The minimum number of quote lots to fill against the order book. If the order does not fill this many quote lots, it will be voided.
  */
  minQuoteLotsToFill: QuoteLots;
  /**
  * How the matching engine should handle a self trade.
  */
  selfTradeBehavior: SelfTradeBehavior;
  /**
  * Number of orders to match against. If set to null, there is no limit.
  */
  matchLimit: bigint | null;
  /**
  * Client order id used to identify the order in the program's inner instruction data.
  */
  clientOrderId: bigint;
  /**
  * If this is set, the order will be invalid after the specified slot
  */
  lastValidSlot: bigint | null;
  orderFlags: OrderFlags;
  /**
  * If set, cancels resting orders rather than rejecting when margin check fails
  */
  cancelExisting: boolean;
}
/**
* Condensed order for multiple order packets
*/
interface CondensedOrder {
  /** Price in ticks */
  priceInTicks: bigint;
  /** Size in base lots */
  sizeInBaseLots: bigint;
  /** If this is set, the order will be invalid after the specified slot */
  lastValidSlot: bigint | null;
}
/**
* Multiple order packet for sending multiple bids and asks as PostOnly orders in a single packet
*/
interface MultipleOrderPacket {
  /** Bids and asks are in the format (price in ticks, size in base lots) */
  bids: CondensedOrder[];
  asks: CondensedOrder[];
  /** Client order id for the batch */
  clientOrderId: bigint | null;
  /** Whether orders should slide to the top of the book if they would cross. If false, orders that would cross generate PostOnlyCross error */
  slide: boolean;
}
//#endregion
//#region src/primitives/OrderPacket/codec.d.ts
declare const getOrderFlagsDecoder: () => Decoder<OrderFlags>;
declare const getOrderFlagsEncoder: () => Encoder<OrderFlags>;
declare const getSelfTradeBehaviorDecoder: () => Decoder<SelfTradeBehavior>;
declare const getSelfTradeBehaviorEncoder: () => Encoder<SelfTradeBehavior>;
declare const getPostOnlyOrderPacketDecoder: () => Decoder<PostOnlyOrderPacket>;
declare const getPostOnlyOrderPacketEncoder: () => Encoder<PostOnlyOrderPacket>;
declare const getLimitOrderPacketDecoder: () => Decoder<LimitOrderPacket>;
declare const getLimitOrderPacketEncoder: () => Encoder<LimitOrderPacket>;
declare const getImmediateOrCancelOrderPacketDecoder: () => Decoder<ImmediateOrCancelOrderPacket>;
declare const getImmediateOrCancelOrderPacketEncoder: () => Encoder<ImmediateOrCancelOrderPacket>;
declare const getCondensedOrderDecoder: () => Decoder<CondensedOrder>;
declare const getCondensedOrderEncoder: () => Encoder<CondensedOrder>;
declare const getMultipleOrderPacketDecoder: () => Decoder<MultipleOrderPacket>;
declare const getMultipleOrderPacketEncoder: () => Encoder<MultipleOrderPacket>;
//#endregion
//#region src/primitives/Symbol/types.d.ts
type Symbol = Branded<string, "Symbol">;
//#endregion
//#region src/primitives/Symbol/casters.d.ts
declare const symbol: (value: string) => Symbol;
//#endregion
//#region src/primitives/Symbol/codec.d.ts
declare const getSymbolEncoder: () => Encoder<Symbol>;
declare const getSymbolDecoder: () => Decoder<Symbol>;
declare const getSymbolCodec: () => Codec<Symbol>;
//#endregion
//#region src/accounts/internal.d.ts
interface SequenceNumber {
  sequenceNumber: bigint;
  lastUpdateSlot: bigint;
}
interface AuthoritySet$1 {
  rootAuthority: Authority;
  riskAuthority: Authority;
  marketAuthority: Authority;
  oracleAuthority: Authority;
  reservedAuthority: Authority;
  adlAuthority: Authority;
  cancelAuthority: Authority;
  backstopAuthority: Authority;
}
interface ShortEntries<K, V> {
  len: bigint;
  capacity: bigint;
  entries: Array<{
    key: K;
    value: V;
  }>;
}
type TraderCapabilityFlags = number;
interface TraderState {
  quoteLotCollateral: SignedQuoteLots;
  flags: TraderCapabilityFlags;
  globalPositionSequenceNumber: number;
  makerFeeOverrideMultiplier: number;
  takerFeeOverrideMultiplier: number;
}
interface TraderPosition {
  baseLotPosition: SignedBaseLots;
  virtualQuoteLotPosition: SignedQuoteLots;
  cumulativeFundingSnapshot: bigint;
  positionSequenceNumber: number;
  accumulatedFundingForActivePosition: bigint;
}
interface TicksAtSlot {
  slot: bigint;
  ticks: Ticks;
}
interface OracleData {
  oraclePubkey: Authority;
  divergenceScore: number;
}
interface OracleParameters {
  oracleDivergenceRadius: number;
  minOracleResponses: number;
}
interface BookPriceComponent {
  clampedBookMidPrice: TicksAtSlot;
  weight: bigint;
  staleThreshold: bigint;
  bookPriceRadius: bigint;
  lastBestBid: TicksAtSlot;
  lastBestAsk: TicksAtSlot;
  lastTradePrice: TicksAtSlot;
}
interface PerpPriceComponent {
  lastExchangePerpPrice: TicksAtSlot[];
  weight: bigint;
  staleThreshold: bigint;
}
interface SpotPriceComponent {
  lastExchangeSpotPrice: TicksAtSlot[];
  weight: bigint;
  staleThreshold: bigint;
  slot: bigint;
  midSpotDiffEmaTicks: bigint;
  midSpotDiffEmaTicksDust: bigint;
  emaPeriodSlots: bigint;
  emaDiffRadius: bigint;
}
interface MarkPrice {
  price: TicksAtSlot;
  spotPriceComponent: SpotPriceComponent;
  perpPriceComponent: PerpPriceComponent;
  bookPriceComponent: BookPriceComponent;
  riskActionPriceValidityRules: number[];
  oracleData: OracleData[];
  oracleParameters: OracleParameters;
  markPriceLastValidatedSlot: bigint[];
  oracleLastUpdatedTimestamps: bigint[];
}
interface PriceComponent {
  priceSequenceNumber: SequenceNumber;
  markPrice: MarkPrice;
}
interface StaticMarketParams {
  marketAccount: MarketAddress;
  tickSize: bigint;
  assetId: number;
  baseLotDecimals: number;
}
interface LeverageTier {
  upperBoundSize: BaseLots;
  maxLeverage: bigint;
  limitOrderRiskFactor: bigint;
}
interface TransferFeeTier {
  positionSizeLimit: BaseLots;
  feeRate: number;
}
interface RiskParams {
  leverageTiers: LeverageTier[];
  upnlRiskFactor: bigint;
  maxLiquidationSize: BaseLots;
  transferFeeTiers: TransferFeeTier[];
  riskFactors: number[];
  cancelOrderRiskFactor: number;
  upnlRiskFactorForWithdrawals: bigint;
  isolatedOnly: number;
}
interface FundingAccumulator {
  acc: bigint;
  lastDiff: bigint;
  cumulativeFundingRate: bigint;
  startIntervalTimestamp: bigint;
  lastFundingUpdateTimestamp: bigint;
  fundingIntervalSeconds: bigint;
  fundingPeriodSeconds: bigint;
  maxFundingRate: bigint;
}
interface OpenInterestParams {
  openInterest: BaseLots;
  openInterestCap: BaseLots;
}
interface AssetFlags {
  bits: number;
  isCommodity: boolean;
  isCommoditiesReopen: boolean;
  isCommoditiesAfterHours: boolean;
}
interface PerpAssetMetadata {
  oraclePrice: PriceComponent;
  staticMarketParams: StaticMarketParams;
  riskParams: RiskParams;
  fundingAccumulator: FundingAccumulator;
  openInterestParams: OpenInterestParams;
  assetFlags: AssetFlags;
  commoditiesAfterHoursRadius: Ticks;
  lastKnownIndexPrice: Ticks | null;
  lastIndexExpiryTimestamp: bigint;
  commoditiesAfterHoursRadiusBps: number;
}
interface TraderPositionEntry {
  assetId: bigint;
  position: TraderPosition;
}
interface TickRegion {
  startOffset: Ticks;
  endOffset: Ticks;
  density: bigint;
  topLevelHiddenTakeSize: bigint;
  totalSize: BaseLots;
  filledSize: BaseLots;
  hiddenFilledSize: BaseLots;
  lifespan: bigint;
}
interface Spline {
  trader: TraderAddress;
  isActive: boolean;
  midPrice: Ticks;
  sequenceNumber: SequenceNumber;
  userUpdateSlot: bigint;
  bidOffset: Ticks;
  askOffset: Ticks;
  bidFilledAmount: BaseLots;
  askFilledAmount: BaseLots;
  bidNumRegions: bigint;
  askNumRegions: bigint;
  bidRegions: TickRegion[];
  askRegions: TickRegion[];
  userPriceSequenceNumber: bigint;
  userParameterSequenceNumber: bigint;
  flags: number;
  leverageDecreaseInBps: bigint;
  maxPositionSizeLong: BaseLots;
  maxPositionSizeShort: BaseLots;
  hasMaxPositionSize: boolean;
}
interface OrderFill$1 {
  price: Ticks;
  quantity: SignedBaseLots;
}
interface TradeEvent {
  slot: bigint;
  timestamp: bigint;
  tradeSequenceNumber: bigint;
  prevTradeSequenceNumberSlot: bigint;
  makerFill: OrderFill$1;
  maker: TraderAddress;
}
interface TraderPositionId {
  traderId: number | null;
  assetId: number;
}
interface OrderbookRestingOrder {
  traderPositionId: TraderPositionId;
  initialTradeSize: BaseLots;
  numBaseLotsRemaining: BaseLots;
  orderFlags: OrderFlags;
  optionalConditionalOrderIndex: number | null;
  expirationOffset: number | null;
  initialSlot: bigint;
  prevNode: number | null;
  nextNode: number | null;
  lastValidSlot: bigint | null;
  reduceOnly: boolean;
  isStopLoss: boolean;
  isStopLossDirection: boolean;
  isConditionalOrder: boolean;
}
interface OrderbookHeader {
  marketStatus: number;
  baseLotsDecimals: number;
  sequenceNumber: SequenceNumber;
  assetId: number;
  assetSymbol: Symbol;
  tickSizeInQuoteLotsPerBaseLot: bigint;
  orderSequenceNumber: SequenceNumber;
  tradeSequenceNumber: SequenceNumber;
  defaultTakerFeeMicro: number;
  defaultMakerFeeMicro: number;
  totalMakerQuoteLotFees: SignedQuoteLots;
  totalTakerQuoteLotFees: QuoteLots;
  tradeList: TradeEvent[];
}
interface OrderbookEntry {
  orderId: FIFOOrderId;
  order: OrderbookRestingOrder;
}
//#endregion
//#region src/accounts/ConditionalOrderCollection/types.d.ts
interface ConditionalOrderCollectionHeader {
  traderKey: Address;
  fundingKey: Address;
  sequenceNumber: SequenceNumber;
  len: number;
  capacity: number;
}
interface ConditionalOrderTrigger {
  triggerPrice: Ticks;
  executionPrice: Ticks;
  positionSequenceNumber: number;
  isActive: boolean;
  executionDirection: Direction;
  tradeSide: Side;
  orderKind: StopLossOrderKind;
}
interface ConditionalOrder {
  sequenceNumber: bigint;
  orderId: FIFOOrderId | null;
  maxSize: BaseLots;
  fillableSize: BaseLots;
  filledSize: BaseLots;
  slot: bigint;
  assetId: number;
  usePercent: boolean;
  percent: number;
  greaterTriggerOrder: ConditionalOrderTrigger;
  lessTriggerOrder: ConditionalOrderTrigger;
  isActive: boolean;
}
interface ConditionalOrderCollection {
  header: ConditionalOrderCollectionHeader;
  orders: ConditionalOrder[];
  activeOrderIndices: number[];
}
//#endregion
//#region src/accounts/ConditionalOrderCollection/codec.d.ts
declare const getConditionalOrderCollectionDecoder: () => Decoder<ConditionalOrderCollection>;
declare const decodeConditionalOrderCollection: (bytes: Uint8Array | Readonly<Uint8Array>) => ConditionalOrderCollection;
//#endregion
//#region src/accounts/fetcherFactory.d.ts
interface AccountFetcherClient {
  fetchAccount: (address: Address) => Promise<{
    readonly data: ReadonlyUint8Array;
  }>;
  /**
  * Optional batch fetch backed by a single `getMultipleAccounts` round-trip
  * (the implementation may chunk internally to respect the 100-account RPC
  * limit). Returns one entry per input address, in order, with `null` for
  * accounts that do not exist — unlike a strict batch fetch, missing accounts
  * are tolerated rather than throwing, which is what makes it usable for
  * sparse scans (e.g. isolated-subaccount allocation). When present, callers
  * that would otherwise probe many addresses sequentially collapse those
  * round-trips into one; clients that do not implement it fall back to
  * per-address `fetchAccount`/`accountExists`.
  */
  fetchMaybeAccounts?: (addresses: readonly Address[]) => Promise<ReadonlyArray<{
    readonly data: ReadonlyUint8Array;
  } | null>>;
  readonly _accountCache?: Map<string, unknown>;
  readonly _cacheEnabled?: boolean;
}
interface AccountFetcherClientWithAddresses extends AccountFetcherClient {
  readonly addresses: {
    readonly globalConfigurationAddress: Address;
  };
}
declare const getOrFetchCached: <T>(client: AccountFetcherClient, cacheKey: string, fetcher: () => Promise<T>) => Promise<T>;
declare const invalidateCacheKey: (client: AccountFetcherClient, cacheKey: string) => boolean;
type AccountFetcher = <T, TAddress extends Address, TClient extends AccountFetcherClient = AccountFetcherClient>(params: {
  client: TClient;
  address: TAddress;
  skipCache?: boolean;
}) => Promise<T>;
type AccountFetcherFor<T, TAddress extends Address, TClient extends AccountFetcherClient = AccountFetcherClient> = (params: {
  client: TClient;
  address: TAddress;
  skipCache?: boolean;
}) => Promise<T>;
type AccountFetcherWithDefaultFor<T, TClient extends AccountFetcherClient = AccountFetcherClient> = (params: {
  client: TClient;
  address?: Address;
  skipCache?: boolean;
}) => Promise<T>;
declare const createAccountFetcher: <T, TAddress extends Address, TClient extends AccountFetcherClient = AccountFetcherClient>(getDecoder: () => Decoder<T>) => ((params: {
  client: TClient;
  address: TAddress;
  skipCache?: boolean;
}) => Promise<T>);
declare const createAccountFetcherWithDefault: <T, TClient extends AccountFetcherClient = AccountFetcherClient>(getDecoder: () => Decoder<T>, defaultAddress: Address) => ((params: {
  client: TClient;
  address?: Address;
  skipCache?: boolean;
}) => Promise<T>);
//#endregion
//#region src/accounts/ConditionalOrderCollection/fetcher.d.ts
declare const fetchConditionalOrderCollection: AccountFetcherFor<ConditionalOrderCollection, Address>;
//#endregion
//#region src/accounts/GlobalConfiguration/types.d.ts
interface GlobalConfiguration {
  accountKey: GlobalConfigurationAddress;
  currentAuthorities: AuthoritySet$1;
  canonicalTokenMintKey: MintAddress;
  globalVaultKey: GlobalVaultAddress;
  perpAssetMapKey: PerpAssetMapAddress;
  globalTraderIndexHeaderKey: GlobalTraderIndexHeaderAddress;
  activeTraderBufferHeaderKey: ActiveTraderBufferHeaderAddress;
  totalQuoteLotFees: QuoteLots;
  unclaimedQuoteLotFees: QuoteLots;
  withdrawQueueKey: WithdrawQueueAddress;
  exchangeStatus: number;
  quoteDecimals: number;
  withdrawalMarginFactorBps: number;
  depositCooldownPeriodInSlots: bigint;
  pendingAuthorities: AuthoritySet$1;
}
//#endregion
//#region src/accounts/GlobalConfiguration/codec.d.ts
declare const getGlobalConfigurationDecoder: () => Decoder<GlobalConfiguration>;
declare const decodeGlobalConfiguration: (bytes: Uint8Array | Readonly<Uint8Array>) => GlobalConfiguration;
//#endregion
//#region src/accounts/GlobalConfiguration/fetcher.d.ts
declare const fetchGlobalConfiguration: AccountFetcherWithDefaultFor<GlobalConfiguration, AccountFetcherClientWithAddresses>;
//#endregion
//#region src/accounts/Mint/types.d.ts
interface Mint {
  mintAuthorityOption: 0 | 1;
  mintAuthority: Authority;
  supply: bigint;
  decimals: number;
  isInitialized: boolean;
  freezeAuthorityOption: 0 | 1;
  freezeAuthority: Authority;
}
//#endregion
//#region src/accounts/Mint/codec.d.ts
declare const getMintEncoder: () => Encoder<Mint>;
declare const getMintDecoder: () => Decoder<Mint>;
declare const getMintCodec: () => Codec<Mint>;
declare const decodeMint: (bytes: Uint8Array | Readonly<Uint8Array>) => Mint;
//#endregion
//#region src/accounts/Mint/fetcher.d.ts
declare const fetchMint: AccountFetcherFor<Mint, MintAddress>;
//#endregion
//#region src/accounts/OrderbookHeader/codec.d.ts
declare const getOrderbookHeaderDecoder: () => Decoder<OrderbookHeader>;
declare const decodeOrderbookHeader: (bytes: Uint8Array | Readonly<Uint8Array>) => OrderbookHeader;
//#endregion
//#region src/accounts/OrderbookHeader/fetcher.d.ts
declare const fetchOrderbookHeader: AccountFetcherFor<OrderbookHeader, MarketAddress>;
//#endregion
//#region src/accounts/Orderbook/types.d.ts
interface Orderbook {
  header: OrderbookHeader;
  bids: OrderbookEntry[];
  asks: OrderbookEntry[];
}
//#endregion
//#region src/accounts/Orderbook/codec.d.ts
declare const getOrderbookDecoder: () => Decoder<Orderbook>;
declare const decodeOrderbook: (bytes: Uint8Array | Readonly<Uint8Array>) => Orderbook;
//#endregion
//#region src/accounts/PerpAssetMap/types.d.ts
interface PerpAssetMap {
  sequenceNumber: SequenceNumber;
  numAssets: number;
  metadata: ShortEntries<Symbol, PerpAssetMetadata>;
}
//#endregion
//#region src/accounts/PerpAssetMap/codec.d.ts
declare const getPerpAssetMapDecoder: () => Decoder<PerpAssetMap>;
declare const decodePerpAssetMap: (bytes: Uint8Array | Readonly<Uint8Array>) => PerpAssetMap;
//#endregion
//#region src/accounts/PerpAssetMap/fetcher.d.ts
declare const fetchPerpAssetMap: AccountFetcherFor<PerpAssetMap, PerpAssetMapAddress>;
//#endregion
//#region src/accounts/Permission/types.d.ts
interface Permission {
  permissionAuthority: Address;
  delegatedKey: Address;
  permission: bigint;
  expiresAtTimestamp: bigint;
  allowedSignerActions: bigint;
}
//#endregion
//#region src/accounts/Permission/codec.d.ts
declare const getPermissionDecoder: () => Decoder<Permission>;
declare const decodePermission: (bytes: Uint8Array | Readonly<Uint8Array>) => Permission;
//#endregion
//#region src/accounts/Permission/fetcher.d.ts
declare const fetchPermission: AccountFetcherFor<Permission, Address>;
//#endregion
//#region src/accounts/SplineCollection/types.d.ts
interface SplineCollection {
  market: MarketAddress;
  assetSymbol: Symbol;
  sequenceNumber: SequenceNumber;
  numSplines: number;
  numActive: number;
  splines: Spline[];
}
//#endregion
//#region src/accounts/SplineCollection/codec.d.ts
declare const getSplineCollectionDecoder: () => Decoder<SplineCollection>;
declare const decodeSplineCollection: (bytes: Uint8Array | Readonly<Uint8Array>) => SplineCollection;
//#endregion
//#region src/accounts/SplineCollection/fetcher.d.ts
declare const fetchSplineCollection: AccountFetcherFor<SplineCollection, SplineCollectionAddress>;
//#endregion
//#region src/accounts/StopLosses/types.d.ts
interface StopLoss {
  sequenceNumber: bigint;
  triggerPrice: Ticks;
  executionPrice: Ticks;
  tradeSize: BaseLots;
  slot: bigint;
  positionSequenceNumber: number;
  isActive: boolean;
  executionDirection: Direction;
  tradeSide: Side;
  orderKind: StopLossOrderKind;
}
interface StopLosses {
  stopLosses: [StopLoss, StopLoss];
  isInitialized: boolean;
  sequenceNumber: SequenceNumber;
  fundingKey: Address;
  traderKey: Address;
  assetId: bigint;
}
//#endregion
//#region src/accounts/StopLosses/codec.d.ts
declare const getStopLossesDecoder: () => Decoder<StopLosses>;
declare const decodeStopLosses: (bytes: Uint8Array | Readonly<Uint8Array>) => StopLosses;
//#endregion
//#region src/accounts/StopLosses/fetcher.d.ts
declare const fetchStopLosses: AccountFetcherFor<StopLosses, Address>;
//#endregion
//#region src/accounts/TokenAccount/types.d.ts
declare enum TokenAccountState {
  Uninitialized = 0,
  Initialized = 1,
  Frozen = 2
}
interface TokenAccount {
  mint: MintAddress;
  owner: Authority;
  amount: bigint;
  delegateOption: 0 | 1;
  delegate: Authority;
  state: TokenAccountState;
  isNativeOption: 0 | 1;
  isNative: bigint;
  delegatedAmount: bigint;
  closeAuthorityOption: 0 | 1;
  closeAuthority: Authority;
}
//#endregion
//#region src/accounts/TokenAccount/codec.d.ts
declare const getTokenAccountEncoder: () => Encoder<TokenAccount>;
declare const getTokenAccountDecoder: () => Decoder<TokenAccount>;
declare const getTokenAccountCodec: () => Codec<TokenAccount>;
declare const decodeTokenAccount: (bytes: Uint8Array | Readonly<Uint8Array>) => TokenAccount;
//#endregion
//#region src/accounts/TokenAccount/fetcher.d.ts
declare const fetchTokenAccount: AccountFetcherFor<TokenAccount, TokenAccountAddress>;
//#endregion
//#region src/accounts/Trader/preferences.d.ts
declare enum TraderPreferenceKind {
  DisableCollateralSweep = 0
}
declare const TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP: number;
declare const TRADER_PREFERENCE_VALID_MASK: number;
declare const ALL_TRADER_PREFERENCE_KINDS: readonly TraderPreferenceKind[];
interface TraderPreferences {
  disableCollateralSweep: boolean;
}
interface TraderPreferenceFlags {
  bits: number;
  reservedBits: number;
  hasReservedBits: boolean;
  enabled: TraderPreferenceKind[];
  preferences: TraderPreferences;
}
declare const traderPreferenceBit: (preference: TraderPreferenceKind) => number;
declare const traderPreferenceKey: (preference: TraderPreferenceKind) => keyof TraderPreferences;
declare const decodeTraderPreferenceFlags: (bits: number) => TraderPreferenceFlags;
declare const encodeTraderPreferences: (preferences: readonly TraderPreferenceKind[]) => number;
//#endregion
//#region src/accounts/Trader/types.d.ts
interface Trader {
  sequenceNumber: SequenceNumber;
  key: TraderAddress;
  authority: Authority;
  state: TraderState;
  withdrawQueueNode: number | null;
  maxPositions: number;
  traderPreferenceBits: number;
  traderPreferenceFlags: TraderPreferenceFlags;
  preferences: TraderPreferences;
  disableCollateralSweep: boolean;
  positionAuthority: Authority;
  numMarketsWithSplines: number;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  fundingKey: Authority;
  lastDepositSlot: bigint;
  conditionalOrderBits: number[];
  occupiedConditionalOrderIndices: number[];
  positions: ShortEntries<bigint, TraderPosition>;
}
//#endregion
//#region src/accounts/Trader/codec.d.ts
declare const getTraderDecoder: () => Decoder<Trader>;
declare const decodeTrader: (bytes: Uint8Array | Readonly<Uint8Array>) => Trader;
//#endregion
//#region src/accounts/Trader/fetcher.d.ts
declare const fetchTrader: AccountFetcherFor<Trader, TraderAddress>;
//#endregion
//#region src/accounts/WithdrawQueueHeader/types.d.ts
interface WithdrawThrottle {
  maxBudget: QuoteLots;
  remainingBudget: QuoteLots;
  replenishAmountPerSlot: QuoteLots;
  lastUpdateSlot: bigint;
}
interface WithdrawQueueHeader {
  sequenceNumber: SequenceNumber;
  withdrawThrottle: WithdrawThrottle;
  totalQueuedAmount: QuoteLots;
  withdrawalFee: QuoteLots;
  enqueuingFee: QuoteLots;
}
//#endregion
//#region src/accounts/WithdrawQueueHeader/codec.d.ts
declare const getWithdrawQueueHeaderDecoder: () => Decoder<WithdrawQueueHeader>;
declare const decodeWithdrawQueueHeader: (bytes: Uint8Array | Readonly<Uint8Array>) => WithdrawQueueHeader;
//#endregion
//#region src/accounts/WithdrawQueueHeader/fetcher.d.ts
declare const fetchWithdrawQueueHeader: AccountFetcherFor<WithdrawQueueHeader, WithdrawQueueAddress>;
//#endregion
//#region src/accounts/accountFetchers.d.ts
type AccountFetchersType = {
  ConditionalOrderCollection: AccountFetcherFor<ConditionalOrderCollection, Address>;
  GlobalConfiguration: AccountFetcherWithDefaultFor<GlobalConfiguration, AccountFetcherClientWithAddresses>;
  OrderbookHeader: AccountFetcherFor<OrderbookHeader, MarketAddress>;
  PerpAssetMap: AccountFetcherFor<PerpAssetMap, PerpAssetMapAddress>;
  Permission: AccountFetcherFor<Permission, Address>;
  SplineCollection: AccountFetcherFor<SplineCollection, SplineCollectionAddress>;
  StopLosses: AccountFetcherFor<StopLosses, Address>;
  Trader: AccountFetcherFor<Trader, TraderAddress>;
  Mint: AccountFetcherFor<Mint, MintAddress>;
  TokenAccount: AccountFetcherFor<TokenAccount, TokenAccountAddress>;
  WithdrawQueueHeader: AccountFetcherFor<WithdrawQueueHeader, WithdrawQueueAddress>;
};
declare const AccountFetchers: AccountFetchersType;
//#endregion
//#region src/api/invite/types.d.ts
interface ValidateInviteRequest {
  code: string;
  wallet_address: string;
  transaction_signature?: string;
}
declare const ValidateInviteRequestSchema: z.ZodType<ValidateInviteRequest>;
interface ValidateInviteResponse {
  success: boolean;
  message: string;
  whitelisted: boolean;
}
declare const ValidateInviteResponseSchema: z.ZodType<ValidateInviteResponse>;
interface CheckWalletResponse {
  whitelisted: boolean;
  whitelisted_at?: string | null;
  invite_code_used?: string | null;
}
declare const CheckWalletResponseSchema: z.ZodType<CheckWalletResponse>;
interface ActivateInviteRequest {
  authority: string;
  code: string;
}
declare const ActivateInviteRequestSchema: z.ZodType<ActivateInviteRequest>;
interface ActivateReferralRequest {
  authority: string;
  referral_code: string;
}
declare const ActivateReferralRequestSchema: z.ZodType<ActivateReferralRequest>;
interface ActivateReferralTxRequest {
  referral_code: string;
  trader_authority: string;
  trader_pda_index?: number;
  trader_subaccount_index?: number;
  recent_blockhash: string;
  transaction: string;
}
declare const ActivateReferralTxRequestSchema: z.ZodType<ActivateReferralTxRequest>;
interface ActivateInviteResponse {
  trader_pda: string;
}
declare const ActivateInviteResponseSchema: z.ZodType<ActivateInviteResponse>;
interface ActivateReferralTxResponse {
  signature?: string;
  trader_pda: string;
  referral_code: string;
  status: ActivateReferralTxStatus;
}
declare const ACTIVATE_REFERRAL_TX_STATUSES: readonly ["activated", "submitted", "already_activated"];
type ActivateReferralTxStatus = (typeof ACTIVATE_REFERRAL_TX_STATUSES)[number];
declare const ActivateReferralTxResponseSchema: z.ZodType<ActivateReferralTxResponse>;
interface ReferralActivationPermissionResponse {
  trader_onboarder: string;
  risk_authority: string;
  permission_account: string;
}
declare const ReferralActivationPermissionResponseSchema: z.ZodType<ReferralActivationPermissionResponse>;
//#endregion
//#region src/api/invite/referralActivationTx.d.ts
interface ReferralActivationExchangeAccounts {
  phoenixProgramAddress: string;
  logAuthorityAddress: string;
  globalConfigurationAddress: string;
  globalTraderIndex: readonly string[];
  activeTraderBuffer: readonly string[];
}
type ReferralActivationTransaction = Transaction & TransactionWithLifetime;
type ReferralActivationRpc = ReturnType<typeof createSolanaRpc>;
type ReferralActivationTraderStatus = "missing" | "registered" | "activated";
interface ReferralActivationTraderState {
  status: ReferralActivationTraderStatus;
  traderPda: string;
  flags?: number;
  trader?: Trader;
}
interface BuildReferralActivationTransactionParams {
  referralCode: string;
  traderAuthority: string | Address;
  recentBlockhash: string | Blockhash;
  permission: ReferralActivationPermissionResponse;
  exchangeAccounts: ReferralActivationExchangeAccounts;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  feePayer?: string | Address;
  /**
  * Include `register_trader` before delegated onboarding. Set this only when
  * the trader account does not already exist.
  */
  includeRegisterTrader?: boolean;
  /**
  * Max positions used by `register_trader` when `includeRegisterTrader` is
  * true. Must be between 32 and 128. Defaults to 128.
  */
  registerTraderMaxPositions?: bigint;
  /**
  * @deprecated Use `feePayer`. When `includeRegisterTrader` is true, this is
  * treated as a fallback fee payer for compatibility with older callers.
  */
  rentPayer?: string | Address;
  lastValidBlockHeight?: bigint;
}
interface ReferralActivationTransactionBuild {
  requestFields: Omit<ActivateReferralTxRequest, "transaction">;
  transaction: ReferralActivationTransaction;
  unsignedTransactionBase64: string;
  /**
  * Full unsigned wire transaction bytes. Browser wallet adapters that use
  * web3.js can deserialize these bytes into a VersionedTransaction, sign it,
  * and return the signed object from the signer callback.
  */
  unsignedTransactionBytes: Uint8Array;
  traderPda: string;
}
interface SerializableTransactionLike {
  serialize(): Uint8Array | ArrayLike<number>;
}
type ReferralActivationSignedTransaction = Transaction | string | Uint8Array | ArrayBuffer | SerializableTransactionLike;
type ReferralActivationTransactionSignerContext = ReferralActivationTransactionBuild;
type ReferralActivationTransactionSigner = (transaction: ReferralActivationTransaction, context: ReferralActivationTransactionSignerContext) => ReferralActivationSignedTransaction | Promise<ReferralActivationSignedTransaction>;
interface BuildActivateReferralTxRequestParams extends BuildReferralActivationTransactionParams {
  signTransaction: ReferralActivationTransactionSigner;
  /**
  * Optional Solana RPC client used to inspect the trader account and choose
  * whether to include `register_trader`.
  */
  rpc?: ReferralActivationRpc;
  /**
  * Optional Solana RPC URL. Used only when `rpc` is omitted.
  */
  rpcUrl?: string;
}
interface BuildActivateReferralTxRequestWithClientParams extends Omit<BuildActivateReferralTxRequestParams, "permission" | "exchangeAccounts"> {
  permission?: ReferralActivationPermissionResponse;
  exchangeAccounts?: ReferralActivationExchangeAccounts;
}
interface BuildActivateReferralTxRequestResult extends ReferralActivationTransactionBuild {
  request: ActivateReferralTxRequest;
  signedTransactionBase64: string;
  includeRegisterTrader: boolean;
  traderActivationState?: ReferralActivationTraderState;
}
declare const hasReferralActivationCapabilities: (flags: number) => boolean;
declare const serializeReferralActivationSignedTransaction: (transaction: ReferralActivationSignedTransaction) => string;
declare const referralActivationExchangeAccountsFromSnapshot: (snapshot: ExchangeStateSnapshot) => Promise<ReferralActivationExchangeAccounts>;
declare const getReferralActivationTraderState: (params: {
  traderAuthority: string | Address;
  exchangeAccounts: ReferralActivationExchangeAccounts;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  rpc?: ReferralActivationRpc;
  rpcUrl?: string;
}) => Promise<ReferralActivationTraderState>;
declare const buildReferralActivationTransaction: (params: BuildReferralActivationTransactionParams) => Promise<ReferralActivationTransactionBuild>;
declare const buildActivateReferralTxRequest: (params: BuildActivateReferralTxRequestParams) => Promise<BuildActivateReferralTxRequestResult>;
//#endregion
//#region src/api/invite/client.d.ts
declare class V1InviteClient {
  private readonly http;
  constructor(http: HttpTransport);
  validateInvite(request: ValidateInviteRequest): Promise<ValidateInviteResponse>;
  checkWallet(wallet: string): Promise<CheckWalletResponse>;
  activateInvite(request: ActivateInviteRequest): Promise<ActivateInviteResponse>;
  activateReferral(request: ActivateReferralRequest): Promise<ActivateInviteResponse>;
  getReferralActivationPermission(): Promise<ReferralActivationPermissionResponse>;
  activateReferralTx(request: ActivateReferralTxRequest): Promise<ActivateReferralTxResponse>;
  buildActivateReferralTxRequest(params: BuildActivateReferralTxRequestWithClientParams): Promise<BuildActivateReferralTxRequestResult>;
}
//#endregion
//#region src/types/market.d.ts
interface MarketUnits {
  tickSizeInQuoteLotsPerBaseLot: number;
  baseLotsDecimals: number;
}
declare const MarketUnitsSchema: z.ZodType<MarketUnits>;
interface MarketFees {
  takerFeeMicro: number;
  makerFeeMicro: number;
}
declare const MarketFeesSchema: z.ZodType<MarketFees>;
interface MarketLeverageTier {
  maxLeverage: number;
  maxSizeBaseLots: number;
  /** Limit order risk factor in basis points (e.g. 6000 = 60%). */
  limitOrderRiskFactor: number;
}
declare const LeverageTierSchema: z.ZodType<MarketLeverageTier>;
interface RiskFactors {
  /** Maintenance margin risk factor in basis points (e.g. 5000 = 50%). */
  maintenance: number;
  /** Backstop liquidation risk factor in basis points. */
  backstop: number;
  /** High-risk threshold in basis points. */
  highRisk: number;
  /** Positive unrealized PnL discount factor in basis points. */
  upnl: number;
  /** Positive unrealized PnL discount factor for withdrawals in basis points. */
  upnlForWithdrawals: number;
  /** Cancel-order risk factor in basis points. */
  cancelOrder: number;
}
declare const RiskFactorsSchema: z.ZodType<RiskFactors>;
interface MarketPriceBand {
  min: TokenAmount;
  max: TokenAmount;
}
interface MarketCommodityMetadata {
  isCommodity: boolean;
  isReopen: boolean;
  isAfterHours: boolean;
  status: string;
  afterHoursRadius: TokenAmount;
  lastKnownIndexPrice?: TokenAmount | null;
  markPriceBand?: MarketPriceBand | null;
  executionPriceBand?: MarketPriceBand | null;
  lastIndexExpiryTimestamp?: number | null;
}
interface MarketSummary {
  symbol: Symbol;
  assetId: number;
  marketStatus: string;
  commodityStatus?: string;
  commodityMetadata?: MarketCommodityMetadata | null;
  units: MarketUnits;
  fees: MarketFees;
  openInterest: TokenAmount;
  openInterestCap: TokenAmount;
  leverageTiers: MarketLeverageTier[];
  fundingIntervalInSlots: number;
  fundingPeriodInSlots: number;
  fundingStartIntervalSlot: number;
  cumulativeFundingRate: number;
  maxLiquidationSize: TokenAmount;
  riskFactors: RiskFactors;
  isolatedOnly: boolean;
}
declare const MarketSummarySchema: z.ZodType<MarketSummary>;
interface MarketsResponse {
  slot: number;
  markets: MarketSummary[];
}
declare const MarketsResponseSchema: z.ZodType<MarketsResponse>;
//#endregion
//#region src/api/markets/types.d.ts
interface PriceData {
  price: number;
  slot: number;
}
declare const PriceDataSchema: z.ZodType<PriceData>;
type OrderbookLevel = [number, number];
declare const OrderbookLevelSchema: z.ZodType<OrderbookLevel>;
interface L2Orderbook {
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  mid: number | null;
}
declare const L2OrderbookSchema: z.ZodType<L2Orderbook>;
interface MarketView {
  symbol: string;
  assetId: number;
  marketStatus: string;
  commodityStatus?: string;
  commodityMetadata?: MarketCommodityMetadata | null;
  marketKey: string;
  units: MarketUnits;
  fees: MarketFees;
  riskActionPriceValidityRules: number[][][];
  openInterest: TokenAmount;
  leverageTiers: MarketLeverageTier[];
  riskFactors: RiskFactors;
  spotPrice: PriceData | null;
  markPrice: PriceData | null;
  fundingIntervalSeconds: number;
  fundingPeriodSeconds: number;
  fundingStartIntervalTimestamp: number;
  cumulativeFundingRate: number;
  maxFundingRatePerInterval: number;
  currentFundingRatePercentage: number;
  annualizedFundingRatePercentage: number;
  l2Orderbook: L2Orderbook;
}
declare const MarketViewSchema: z.ZodType<MarketView>;
interface MarketResponse {
  slot: number;
  market: MarketView;
}
declare const MarketResponseSchema: z.ZodType<MarketResponse>;
type MarketCalendarStateView = "open" | "afterHours";
declare const MarketCalendarStateViewSchema: z.ZodType<MarketCalendarStateView>;
interface MarketCalendarHoursRange {
  start: string;
  end: string;
}
declare const MarketCalendarHoursRangeSchema: z.ZodType<MarketCalendarHoursRange>;
interface MarketCalendarDaySchedule {
  activeHours: MarketCalendarHoursRange[];
  inactiveHours: MarketCalendarHoursRange[];
}
declare const MarketCalendarDayScheduleSchema: z.ZodType<MarketCalendarDaySchedule>;
interface MarketCalendarView {
  weeklySchedule: Record<string, MarketCalendarDaySchedule>;
  dateOverrides: Record<string, MarketCalendarDaySchedule>;
}
declare const MarketCalendarViewSchema: z.ZodType<MarketCalendarView>;
type MarketCalendarKind = string;
declare const MarketCalendarKindSchema: z.ZodType<MarketCalendarKind>;
interface MarketCalendarResponse {
  market: string;
  marketCalendarId: string;
  kind: MarketCalendarKind;
  description: string;
  calendarUri: string;
  contentSha256: string;
  loadedAt: string;
  rawJson: string;
  calendar?: MarketCalendarView;
}
declare const MarketCalendarResponseSchema: z.ZodType<MarketCalendarResponse>;
interface MarketCalendarRecord {
  marketCalendarId: string;
  kind: MarketCalendarKind;
  description: string;
  s3Path: string;
  calendarUri: string;
  contentSha256: string;
  loadedAt: string;
  updatedAt: string;
  rawJson: string;
  calendar?: MarketCalendarView;
}
declare const MarketCalendarRecordSchema: z.ZodType<MarketCalendarRecord>;
interface MarketCalendarSummary {
  marketCalendarId: string;
  kind: MarketCalendarKind;
  description: string;
  s3Path: string;
  calendarUri: string;
  contentSha256: string;
  createdAt: string;
  updatedAt: string;
}
declare const MarketCalendarSummarySchema: z.ZodType<MarketCalendarSummary>;
interface MarketCalendarListResponse {
  calendars: MarketCalendarSummary[];
}
declare const MarketCalendarListResponseSchema: z.ZodType<MarketCalendarListResponse>;
type CommodityMarketStateView = MarketCalendarStateView;
declare const CommodityMarketStateViewSchema: z.ZodType<CommodityMarketStateView>;
type CommodityMarketHoursRange = MarketCalendarHoursRange;
declare const CommodityMarketHoursRangeSchema: z.ZodType<CommodityMarketHoursRange>;
/**
* A single named session within a {@link CommodityMarketDaySchedule}.
*
* `mode` is the serialized calendar mode. The API erases the underlying Rust
* enum to a plain string, so this stays a `string` for forward compatibility;
* known values are the SCREAMING_SNAKE_CASE variants of the futures calendar
* (`"EXTERNAL"`, `"INTERNAL"`) and the equities calendar (`"EXTERNAL"`,
* `"INTERNAL"`, `"CASH_SESSION"`, `"PRE_MARKET"`, `"POST_MARKET"`,
* `"OVERNIGHT"`, `"FUTURES_SESSION"`).
*/
interface CommodityMarketSessionRange {
  start: string;
  end: string;
  mode: string;
}
declare const CommodityMarketSessionRangeSchema: z.ZodType<CommodityMarketSessionRange>;
interface CommodityMarketDaySchedule {
  sessions: CommodityMarketSessionRange[];
}
declare const CommodityMarketDayScheduleSchema: z.ZodType<CommodityMarketDaySchedule>;
interface CommodityMarketCalendarView {
  weeklySchedule: Record<string, CommodityMarketDaySchedule>;
  dateOverrides: Record<string, CommodityMarketDaySchedule>;
}
declare const CommodityMarketCalendarViewSchema: z.ZodType<CommodityMarketCalendarView>;
interface CommodityMarketCalendarResponse {
  market: string;
  loadedAt: string;
  rawJson: string;
  calendar: CommodityMarketCalendarView;
}
declare const CommodityMarketCalendarResponseSchema: z.ZodType<CommodityMarketCalendarResponse>;
interface NextMarketCalendarTransition {
  market: string;
  marketCalendarId: string;
  calendarUri: string;
  loadedAt: string;
  utcNextTransition?: string | null;
  nextMarketState?: MarketCalendarStateView | null;
  currentState: MarketCalendarStateView;
}
declare const NextMarketCalendarTransitionSchema: z.ZodType<NextMarketCalendarTransition>;
interface NextCommodityMarketTransition {
  market: string;
  loadedAt: string;
  utcNextTransition?: string | null;
  nextMarketState?: CommodityMarketStateView | null;
  currentState: CommodityMarketStateView;
}
declare const NextCommodityMarketTransitionSchema: z.ZodType<NextCommodityMarketTransition>;
interface PriceHistoryParams {
  start_time?: string;
  end_time?: string;
  limit?: number;
  timeframe?: string;
}
interface MarketStatsHistoryParams {
  start_time?: string;
  end_time?: string;
  limit?: number;
  timeframe?: string;
}
interface LatestMarketStatsResponse {
  symbol: string;
  timestamp_ms: bigint;
  mark_price: number;
  oracle_price: number;
  prev_day_mark_price: number;
  open_interest: number;
  day_volume_usd: number;
  day_volume_base: number;
  current_funding_rate: number;
  eight_hour_funding_rate: number;
  annualized_funding_rate: number;
}
declare const LatestMarketStatsResponseSchema: z.ZodType<LatestMarketStatsResponse>;
interface LatestMarketsStatsResponse {
  markets: LatestMarketStatsResponse[];
}
declare const LatestMarketsStatsResponseSchema: z.ZodType<LatestMarketsStatsResponse>;
interface PricePoint {
  mark_price: number;
  timestamp: string;
  sequence_number: number;
  exchange_spot_price: number | null;
  exchange_perp_price: number | null;
  best_bid: number | null;
  best_ask: number | null;
  last_trade: number | null;
  mid_spot_diff_ema_ticks: number | null;
  cumulative_funding_rate: number | null;
  settled_contribution: number | null;
}
declare const PricePointSchema: z.ZodType<PricePoint>;
interface PriceHistoryResponse {
  market_id: number;
  symbol: string;
  timeframe: string | null;
  prices: PricePoint[];
}
declare const PriceHistoryResponseSchema: z.ZodType<PriceHistoryResponse>;
interface MarketStatsPoint {
  timestamp: string;
  open_interest: number;
  total_maker_fees: number | null;
  total_taker_fees: number | null;
  mark_price: number;
  spot_price: number;
  slot: number;
}
declare const MarketStatsPointSchema: z.ZodType<MarketStatsPoint>;
interface MarketStatsHistoryResponse {
  market_id: number;
  symbol: string;
  timeframe: string | null;
  stats: MarketStatsPoint[];
}
declare const MarketStatsHistoryResponseSchema: z.ZodType<MarketStatsHistoryResponse>;
//#endregion
//#region src/api/markets/client.d.ts
declare class V1MarketsClient {
  private http;
  constructor(http: HttpTransport);
  getMarkets(): Promise<ExchangeMarketConfig[]>;
  getMarket(symbol: string): Promise<ExchangeMarketConfig>;
  getMarketStatsHistory(symbol: string, params?: MarketStatsHistoryParams): Promise<MarketStatsHistoryResponse>;
  getLatestMarketStats(symbol: string): Promise<LatestMarketStatsResponse>;
  getLatestMarketsStats(): Promise<LatestMarketsStatsResponse>;
  getNextMarketCalendarTransition(symbol: string): Promise<NextMarketCalendarTransition>;
  getNextCommodityMarketTransition(): Promise<NextCommodityMarketTransition>;
  getMarketCalendar(symbol: string): Promise<MarketCalendarResponse>;
  getMarketCalendarById(marketCalendarId: string): Promise<MarketCalendarRecord>;
  getCommodityMarketCalendar(): Promise<CommodityMarketCalendarResponse>;
}
//#endregion
//#region src/api/notifications/types.d.ts
interface TradeEventData {
  slot: bigint;
  slotIndex: number;
  timestamp: bigint;
  symbol: string;
  taker: string;
  tradeSequenceNumber: bigint;
  side: "bid" | "ask";
  baseLotsFilled: bigint;
  quoteLotsFilled: bigint;
  feeInQuoteLots: bigint;
  baseAmount: number;
  quoteAmount: number;
  numFills: number;
}
declare const TradeEventDataSchema: z.ZodType<TradeEventData>;
interface OrderFillEventData {
  slot: bigint;
  slotIndex: number;
  timestamp: bigint;
  symbol: string;
  maker: string;
  taker: string;
  orderSequenceNumber: bigint;
  tradeSequenceNumber: bigint;
  makerFee: bigint;
  takerFee: bigint;
  priceInTicks: bigint;
  price: number;
  side: "bid" | "ask";
  baseLotsFilled: bigint;
  quoteLotsFilled: bigint;
  quantityRemaining: bigint;
  orderbookSequenceNumber: bigint;
}
declare const OrderFillEventDataSchema: z.ZodType<OrderFillEventData>;
interface OrderModifiedEventData {
  slot: bigint;
  slotIndex: number;
  timestamp: bigint;
  symbol: string;
  orderSequenceNumber: bigint;
  side: "bid" | "ask";
  trader: string;
  priceInTicks: bigint;
  baseLotsReleased: bigint;
  quoteLotsReleased: bigint;
  baseLotsRemaining: bigint;
  orderbookSequenceNumber?: bigint | null;
  reason?: string;
}
declare const OrderModifiedEventDataSchema: z.ZodType<OrderModifiedEventData>;
interface LiquidationTransferEventData {
  slot: bigint;
  slotIndex: number;
  timestamp: bigint;
  assetId: bigint;
  liquidatee: string;
  liquidator: string;
  baseLotsTransferred: bigint;
  virtualQuoteLotsTransferred: bigint;
  haircutRate: number;
  liquidateeCollateralChange: bigint;
  liquidatorCollateralChange: bigint;
}
declare const LiquidationTransferEventDataSchema: z.ZodType<LiquidationTransferEventData>;
interface CloseMatchedPositionsEventData {
  slot: bigint;
  slotIndex: number;
  timestamp: bigint;
  assetId: bigint;
  caller: string;
  closedShort: string;
  closedLong: string;
  inProfitAccount: string;
  baseLotsClosed: bigint;
  atLossCloseValue: bigint;
  inProfitCloseValue: bigint;
  atLossCollateralChange: bigint;
  inProfitCollateralChange: bigint;
}
declare const CloseMatchedPositionsEventDataSchema: z.ZodType<CloseMatchedPositionsEventData>;
interface GetNotificationsQuery {
  limit?: number;
  cursor?: string;
  unackedOnly?: boolean;
}
declare const GetNotificationsQuerySchema: z.ZodType<GetNotificationsQuery>;
declare const EVENT_NOTIFICATION_TYPES: readonly ["order_filled", "liquidation", "backstop_liquidation", "adl", "risk_engine_cancel_order", "stop_loss_executed", "conditional_order_executed"];
type EventNotificationType = (typeof EVENT_NOTIFICATION_TYPES)[number];
interface EventNotificationBase {
  source: "event";
  id: number;
  slot: number;
  slotIndex: number;
  instructionIndex: number;
  eventIndex: number;
  recipientIndex: number;
  createdAt: string;
  acked: boolean;
}
interface OrderFilledDetails {
  type: "orderFilled";
  symbol: string;
  side: string;
  baseLotsFilled: number;
  price: number;
}
interface RiskEngineCancelOrderDetails {
  type: "riskEngineCancelOrder";
  symbol: string;
  side: string;
  baseLotsReleased: number;
}
interface StopLossExecutedDetails {
  type: "stopLossExecuted";
  symbol: string;
  side: string;
  baseAmount: number;
  quoteAmount: number;
  triggerType?: "take_profit" | "stop_loss";
}
interface ConditionalOrderExecutedDetails {
  type: "conditionalOrderExecuted";
  symbol: string;
  side: string;
  baseAmount: number;
  quoteAmount: number;
  triggerType?: "take_profit" | "stop_loss";
}
interface LiquidationDetails {
  type: "liquidation";
  symbol: string;
  side: string;
  baseAmount: number;
  quoteAmount: number;
}
interface AdlDetails {
  type: "adl";
  assetId: number;
  baseLotsClosed: number;
}
interface BackstopLiquidationDetails {
  type: "backstopLiquidation";
  assetId: number;
  baseLotsTransferred: number;
  virtualQuoteLotsTransferred: number;
  haircutRate: number;
}
type OrderFilledNotification = EventNotificationBase & {
  notificationType: "order_filled";
  data: OrderFillEventData;
  details?: OrderFilledDetails;
};
type LiquidationNotification = EventNotificationBase & {
  notificationType: "liquidation";
  data: TradeEventData;
  details?: LiquidationDetails;
};
type BackstopLiquidationNotification = EventNotificationBase & {
  notificationType: "backstop_liquidation";
  data: LiquidationTransferEventData;
  details?: BackstopLiquidationDetails;
};
type AdlNotification = EventNotificationBase & {
  notificationType: "adl";
  data: CloseMatchedPositionsEventData;
  details?: AdlDetails;
};
type RiskEngineCancelOrderNotification = EventNotificationBase & {
  notificationType: "risk_engine_cancel_order";
  data: OrderModifiedEventData;
  details?: RiskEngineCancelOrderDetails;
};
type StopLossExecutedNotification = EventNotificationBase & {
  notificationType: "stop_loss_executed";
  data: TradeEventData;
  details?: StopLossExecutedDetails;
};
type ConditionalOrderExecutedNotification = EventNotificationBase & {
  notificationType: "conditional_order_executed";
  data: TradeEventData;
  details?: ConditionalOrderExecutedDetails;
};
type EventNotificationItem = OrderFilledNotification | LiquidationNotification | BackstopLiquidationNotification | AdlNotification | RiskEngineCancelOrderNotification | StopLossExecutedNotification | ConditionalOrderExecutedNotification;
interface AdminNotificationItem {
  source: "admin";
  id: number;
  notificationType: string;
  title?: string | null;
  body: string | null;
  data: unknown;
  createdAt: string;
  acked: boolean;
}
interface GeneralNotificationItem {
  source: "general";
  id: number;
  notificationType: string;
  title?: string | null;
  body: string | null;
  data: unknown;
  createdAt: string;
  acked: boolean;
}
type NotificationItem = EventNotificationItem | AdminNotificationItem | GeneralNotificationItem;
declare const NotificationItemSchema: z.ZodType<NotificationItem>;
interface GetNotificationsResponse {
  items: NotificationItem[];
  nextCursor: string | null;
}
declare const GetNotificationsResponseSchema: z.ZodType<GetNotificationsResponse>;
interface AckBeforeTimestampBody {
  beforeTimestamp: string;
}
declare const AckBeforeTimestampBodySchema: z.ZodType<AckBeforeTimestampBody>;
type AckNotificationItem = {
  type: "event";
  id?: number;
  slot?: number;
  slotIndex?: number;
  instructionIndex?: number;
  eventIndex?: number;
  recipientIndex?: number;
} | {
  type: "admin";
  id: number;
} | {
  type: "general";
  id: number;
};
declare const AckNotificationItemSchema: z.ZodType<AckNotificationItem>;
interface AckNotificationsBody {
  items: AckNotificationItem[];
}
declare const AckNotificationsBodySchema: z.ZodType<AckNotificationsBody>;
//#endregion
//#region src/api/notifications/client.d.ts
declare class V1NotificationsClient {
  private readonly httpClient;
  constructor(httpClient: HttpTransport);
  getNotificationsByTrader(traderPubkey: string, query?: GetNotificationsQuery): Promise<GetNotificationsResponse>;
  ackUpToTimestamp(traderPubkey: string, body: AckBeforeTimestampBody): Promise<{
    ok: boolean;
  }>;
  ackNotifications(traderPubkey: string, body: AckNotificationsBody): Promise<{
    ok: boolean;
  }>;
}
//#endregion
//#region src/api/splines/types.d.ts
interface SplineRegion {
  start: number;
  end: number;
  density: number;
  totalSize: TokenAmount;
  filledSize: TokenAmount;
}
declare const SplineRegionSchema: z.ZodType<SplineRegion>;
interface APISpline {
  traderKey: string;
  midPrice: number;
  bidFilledAmount: TokenAmount;
  askFilledAmount: TokenAmount;
  bidRegions: SplineRegion[];
  askRegions: SplineRegion[];
}
declare const SplineSchema: z.ZodType<APISpline>;
interface SplinesView {
  slot: number;
  symbol: string;
  splines: APISpline[];
}
declare const SplinesViewSchema: z.ZodType<SplinesView>;
//#endregion
//#region src/api/orderbook/types.d.ts
interface OrderbookView {
  slot: number;
  symbol: string;
  bids: [number, number][];
  asks: [number, number][];
  mid?: number | null;
  splines?: APISpline[];
}
declare const OrderbookViewSchema: z.ZodType<OrderbookView>;
interface OrderbookQueryParams {
  includeSplines?: boolean;
  bypassExecutionBand?: boolean;
}
declare const OrderbookQueryParamsSchema: z.ZodType<OrderbookQueryParams>;
type OrderbookLevelTuple = [number, number, number];
interface OrderbookResponse {
  bids: OrderbookLevelTuple[];
  asks: OrderbookLevelTuple[];
  mid: number;
  symbol: string;
  timestamp: number;
}
declare const OrderbookResponseSchema: z.ZodType<OrderbookResponse>;
//#endregion
//#region src/api/orderbook/client.d.ts
declare class V1OrderbookClient {
  private readonly http;
  constructor(http: HttpTransport);
  getOrderbook(symbol: string, params?: OrderbookQueryParams): Promise<OrderbookView>;
}
//#endregion
//#region src/primitives/_utilityTypes/FixedLengthArray.d.ts
type FixedLengthArray<T, N extends number> = T[] & {
  readonly length: N;
};
declare const generatePadding: <T, N extends number>(length: N, value: T) => FixedLengthArray<T, N>;
declare const getFixedLengthArrayCodec: <T, N extends number>(itemCodec: Codec<T>, length: N) => Codec<FixedLengthArray<T, N>>;
//#endregion
//#region src/primitives/_utilityTypes/Instructions.d.ts
type InstructionsWithAccountsAndData = Readonly<InstructionWithAccounts<readonly AccountMeta[]> & InstructionWithData<ReadonlyUint8Array>>;
type InstructionsWithFixedAccountsAndData<N extends number> = InstructionWithAccounts<FixedLengthArray<AccountMeta, N>> & InstructionWithData<ReadonlyUint8Array>;
//#endregion
//#region src/primitives/MarginType/index.d.ts
declare enum MarginType {
  Isolated = "isolated",
  Cross = "cross"
}
declare const toMaxPositions: (marginType: MarginType) => number;
//#endregion
//#region src/primitives/CancelId/types.d.ts
type NodePointer = number;
interface CancelId {
  nodePointer: NodePointer | null;
  orderId: FIFOOrderId;
}
//#endregion
//#region src/primitives/CancelId/codec.d.ts
declare const getCancelIdDecoder: () => Decoder<CancelId>;
declare const getCancelIdEncoder: () => Encoder<CancelId>;
declare const getCancelIdCodec: () => Codec<CancelId>;
//#endregion
//#region src/primitives/ConditionalOrder/types.d.ts
interface TriggerOrderParams {
  triggerDirection: Direction;
  tradeSide: Side;
  orderKind: StopLossOrderKind;
  triggerPrice: Ticks;
  executionPrice: Ticks;
}
type ConditionalOrderPacket = ({
  __kind: "PostOnly";
} & PostOnlyOrderPacket) | ({
  __kind: "Limit";
} & LimitOrderPacket) | ({
  __kind: "ImmediateOrCancel";
} & ImmediateOrCancelOrderPacket);
type ConditionalOrderIndex = number;
type Percent = number;
interface PlaceAttachedConditionalOrderData {
  orderId: FIFOOrderId;
  assetId: number;
  greaterTriggerOrder: TriggerOrderParams | null;
  lessTriggerOrder: TriggerOrderParams | null;
}
interface PlacePositionConditionalOrderData {
  assetId: number;
  greaterTriggerOrder: TriggerOrderParams | null;
  lessTriggerOrder: TriggerOrderParams | null;
  sizeBaseLots: BaseLots | null;
  sizePercent: Percent | null;
}
interface PlaceLimitOrderWithConditionalsData {
  orderPacket: ConditionalOrderPacket;
  slot: bigint;
  greaterTriggerOrder: TriggerOrderParams | null;
  lessTriggerOrder: TriggerOrderParams | null;
}
//#endregion
//#region src/primitives/ConditionalOrder/codec.d.ts
declare const getTriggerOrderParamsEncoder: () => Encoder<TriggerOrderParams>;
declare const getTriggerOrderParamsDecoder: () => Decoder<TriggerOrderParams>;
declare const getTriggerOrderParamsCodec: () => Codec<TriggerOrderParams>;
declare const getConditionalOrderPacketEncoder: () => Encoder<ConditionalOrderPacket>;
declare const getConditionalOrderPacketDecoder: () => Decoder<ConditionalOrderPacket>;
declare const getConditionalOrderPacketCodec: () => Codec<ConditionalOrderPacket>;
declare const getPlaceAttachedConditionalOrderParamsEncoder: () => Encoder<PlaceAttachedConditionalOrderData>;
declare const getPlaceAttachedConditionalOrderParamsDecoder: () => Decoder<PlaceAttachedConditionalOrderData>;
declare const getPlaceAttachedConditionalOrderParamsCodec: () => Codec<PlaceAttachedConditionalOrderData>;
declare const getPlacePositionConditionalOrderParamsEncoder: () => Encoder<PlacePositionConditionalOrderData>;
declare const getPlacePositionConditionalOrderParamsDecoder: () => Decoder<PlacePositionConditionalOrderData>;
declare const getPlacePositionConditionalOrderParamsCodec: () => Codec<PlacePositionConditionalOrderData>;
declare const getPlaceLimitOrderWithConditionalsParamsEncoder: () => Encoder<PlaceLimitOrderWithConditionalsData>;
declare const getPlaceLimitOrderWithConditionalsParamsDecoder: () => Decoder<PlaceLimitOrderWithConditionalsData>;
declare const getPlaceLimitOrderWithConditionalsParamsCodec: () => Codec<PlaceLimitOrderWithConditionalsData>;
//#endregion
//#region src/core/constants.d.ts
declare const PHOENIX_PROGRAM_ADDRESS: PhoenixProgramAddress;
declare const PHOENIX_LOG_AUTHORITY_ADDRESS: LogAuthorityAddress;
declare const PHOENIX_GLOBAL_CONFIGURATION_ADDRESS: GlobalConfigurationAddress;
declare const USDC_MINT_ADDRESS: MintAddress;
declare const SPL_TOKEN_PROGRAM_ADDRESS: SPLTokenProgramAddress;
declare const SPL_ATA_PROGRAM_ADDRESS: SPLATAProgramAddress;
declare const SYSTEM_PROGRAM_ADDRESS: SystemProgramAddress;
declare const EMBER_PROGRAM_ADDRESS: EmberProgramAddress;
interface PhoenixInstructionAddresses {
  programAddress: PhoenixProgramAddress;
  logAuthorityAddress: LogAuthorityAddress;
  globalConfigurationAddress: GlobalConfigurationAddress;
}
interface PhoenixInstructionAddressSource {
  phoenixProgramAddress: PhoenixProgramAddress;
  logAuthorityAddress: LogAuthorityAddress;
  globalConfigurationAddress: GlobalConfigurationAddress;
}
interface PhoenixInstructionAddressCarrier {
  addresses: PhoenixInstructionAddressSource;
}
type PhoenixEnv = "prod" | "beta";
type PhoenixInstructionAddressOverrides = Partial<PhoenixInstructionAddresses>;
interface ResolvePhoenixInstructionAddressesInput extends PhoenixInstructionAddressOverrides {
  phoenixEnv?: string | null;
}
interface RuntimePhoenixEnvShape {
  phoenixEnv?: string;
}
declare global {
  interface Window {
    __PHOENIX_ENV__?: RuntimePhoenixEnvShape;
  }
}
declare const resolvePhoenixEnv: (input?: Pick<ResolvePhoenixInstructionAddressesInput, "phoenixEnv">) => PhoenixEnv;
declare const resolvePhoenixInstructionAddresses: (input?: ResolvePhoenixInstructionAddressesInput) => PhoenixInstructionAddresses;
declare const getPhoenixProgramAddress: (input?: ResolvePhoenixInstructionAddressesInput) => PhoenixProgramAddress;
declare const getPhoenixInstructionAddresses: (input?: ResolvePhoenixInstructionAddressesInput) => PhoenixInstructionAddresses;
declare const phoenixInstructionAddresses: (addresses: PhoenixInstructionAddressSource) => PhoenixInstructionAddresses;
declare const clientPhoenixInstructionAddresses: (client: PhoenixInstructionAddressCarrier) => PhoenixInstructionAddresses;
declare const DEFAULT_MARKET_ORDER_SLIPPAGE = .02;
//#endregion
//#region src/core/utils/optionCodec.d.ts
/**
* Creates a decoder that converts Option<T> to T | null
*/
declare const getOptionToNullDecoder: <T>(decoder: Decoder<T>) => Decoder<T | null>;
/**
* Creates an encoder that converts T | null to Option<T>
*/
declare const getOptionToNullEncoder: <T>(encoder: Encoder<T>) => Encoder<T | null>;
//#endregion
//#region src/core/utils/accountMeta.d.ts
declare const generateAccountMeta: (address: Address, role: AccountRole) => AccountMeta;
declare const generateReadonlyAccount: (address: Address) => ReadonlyAccount;
declare const generateWritableAccount: (address: Address) => WritableAccount;
declare const generateReadonlySignerAccount: (address: Address) => ReadonlySignerAccount;
declare const generateWritableSignerAccount: (address: Address) => WritableSignerAccount;
declare const generateArenaAccounts: (addresses: ActiveTraderBufferAddressArray | GlobalTraderIndexAddressArray) => AccountMeta[];
//#endregion
//#region src/flight/types.d.ts
type FlightProgramAddress = Branded<Address, "FlightProgram">;
type FlightGlobalStateAddress = Branded<Address, "FlightGlobalState">;
type FlightBuilderStateAddress = Branded<Address, "FlightBuilderState">;
//#endregion
//#region src/flight/core/constants.d.ts
declare const FLIGHT_PROGRAM_ADDRESS: FlightProgramAddress;
interface FlightInstructionAddresses {
  programAddress: FlightProgramAddress;
  phoenixProgramAddress: PhoenixProgramAddress;
  systemProgramAddress: SystemProgramAddress;
}
interface FlightInstructionAddressSource {
  flightProgramAddress: FlightProgramAddress;
  phoenixProgramAddress: PhoenixProgramAddress;
  systemProgramAddress: SystemProgramAddress;
}
interface FlightInstructionAddressCarrier {
  addresses: FlightInstructionAddressSource;
}
type FlightInstructionAddressOverrides = Partial<FlightInstructionAddresses>;
interface ResolveFlightInstructionAddressesInput extends FlightInstructionAddressOverrides, Pick<ResolvePhoenixInstructionAddressesInput, "phoenixEnv"> {}
declare const resolveFlightInstructionAddresses: (input?: ResolveFlightInstructionAddressesInput) => FlightInstructionAddresses;
declare const getFlightProgramAddress: (input?: ResolveFlightInstructionAddressesInput) => FlightProgramAddress;
declare const getFlightInstructionAddresses: (input?: ResolveFlightInstructionAddressesInput) => FlightInstructionAddresses;
declare const flightInstructionAddresses: (addresses: FlightInstructionAddressSource) => FlightInstructionAddresses;
declare const clientFlightInstructionAddresses: (client: FlightInstructionAddressCarrier) => FlightInstructionAddresses;
declare const GLOBAL_STATE_SEED = "global_state";
declare const BUILDER_STATE_SEED = "builder_state";
//#endregion
//#region src/flight/core/discriminants.d.ts
type DiscriminantMap$2 = Record<string, Uint8Array>;
declare const FLIGHT_DISCRIMINANTS: DiscriminantMap$2;
declare const FLIGHT_ACCOUNT_DISCRIMINANTS: DiscriminantMap$2;
//#endregion
//#region src/flight/core/ixBuilders/ProxyInstruction/codec.d.ts
interface ProxyInstructionWithFeeOverrideParamsData {
  feeBpsOverride: bigint | null;
}
declare const getProxyInstructionPrefixEncoder: () => Encoder<void>;
declare const getProxyInstructionWithFeeOverridePrefixEncoder: () => Encoder<void>;
declare const getProxyInstructionWithFeeOverrideParamsEncoder: () => Encoder<ProxyInstructionWithFeeOverrideParamsData>;
declare const getProxyInstructionWithFeeOverrideParamsDecoder: () => Decoder<ProxyInstructionWithFeeOverrideParamsData>;
declare const getProxyInstructionWithFeeOverrideParamsCodec: () => Codec<ProxyInstructionWithFeeOverrideParamsData>;
declare const encodeProxyInstructionData: (innerInstructionData?: Uint8Array | ReadonlyUint8Array) => Uint8Array;
declare const encodeProxyInstructionWithFeeOverrideData: (feeBpsOverride: bigint, innerInstructionData?: Uint8Array | ReadonlyUint8Array) => Uint8Array;
//#endregion
//#region src/flight/core/ixBuilders/ProxyInstruction/types.d.ts
interface ProxyInstructionParams extends ResolveFlightInstructionAddressesInput {
  builderAuthority: Authority;
  builderTraderAccount: TraderAddress;
  traderWallet: Authority;
  feeBpsOverride?: bigint | null;
  innerInstruction: InstructionsWithAccountsAndData;
}
type ProxyInstructionAccounts = readonly AccountMeta[];
type ProxyInstructionIx = InstructionsWithAccountsAndData;
//#endregion
//#region src/flight/core/ixBuilders/ProxyInstruction/ix.d.ts
declare const buildProxyInstructionIx: (params: ProxyInstructionParams) => Promise<ProxyInstructionIx>;
//#endregion
//#region src/flight/core/ixBuilders/RegisterBuilder/codec.d.ts
interface RegisterBuilderParamsData {
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  feeBps: bigint;
}
declare const getRegisterBuilderParamsEncoder: () => Encoder<RegisterBuilderParamsData>;
declare const getRegisterBuilderParamsDecoder: () => Decoder<RegisterBuilderParamsData>;
declare const getRegisterBuilderParamsCodec: () => Codec<RegisterBuilderParamsData>;
declare const getRegisterBuilderInstructionEncoder: () => Encoder<RegisterBuilderParamsData>;
declare const getRegisterBuilderInstructionDecoder: () => Decoder<RegisterBuilderParamsData>;
declare const getRegisterBuilderInstructionCodec: () => Codec<RegisterBuilderParamsData>;
//#endregion
//#region src/flight/core/ixBuilders/RegisterBuilder/types.d.ts
interface RegisterBuilderParams extends ResolveFlightInstructionAddressesInput {
  traderAuthority: Authority;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  feeBps: bigint;
}
type RegisterBuilderAccounts = readonly AccountMeta[];
type RegisterBuilderIx = InstructionsWithAccountsAndData;
//#endregion
//#region src/flight/core/ixBuilders/RegisterBuilder/ix.d.ts
declare const buildRegisterBuilderIx: (params: RegisterBuilderParams) => Promise<RegisterBuilderIx>;
//#endregion
//#region src/flight/core/ixBuilders/UpdateFee/codec.d.ts
type UpdateFeeParamsData = bigint;
declare const getUpdateFeeParamsEncoder: () => Encoder<UpdateFeeParamsData>;
declare const getUpdateFeeParamsDecoder: () => Decoder<UpdateFeeParamsData>;
declare const getUpdateFeeParamsCodec: () => Codec<UpdateFeeParamsData>;
declare const getUpdateFeeInstructionEncoder: () => Encoder<UpdateFeeParamsData>;
declare const getUpdateFeeInstructionDecoder: () => Decoder<UpdateFeeParamsData>;
declare const getUpdateFeeInstructionCodec: () => Codec<UpdateFeeParamsData>;
//#endregion
//#region src/flight/core/ixBuilders/UpdateFee/types.d.ts
interface UpdateFeeParams extends ResolveFlightInstructionAddressesInput {
  traderAuthority: Authority;
  feeBps: bigint;
}
type UpdateFeeAccounts = readonly AccountMeta[];
type UpdateFeeIx = InstructionsWithAccountsAndData;
//#endregion
//#region src/flight/core/ixBuilders/UpdateFee/ix.d.ts
declare const buildUpdateFeeIx: (params: UpdateFeeParams) => Promise<UpdateFeeIx>;
//#endregion
//#region src/auth/session.d.ts
type AuthResponseLike = {
  access_token: string;
  refresh_token: string;
  refresh_expires_in: number;
  pop_key: string;
};
interface AuthSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  popKeyBytes: Uint8Array;
  accessJti: string;
  expiresAt: number;
  refreshExpiresAt: number;
  counter: bigint;
}
interface AuthSessionSnapshot {
  sessionId?: string;
  accessToken: string;
  refreshToken: string;
  popKey: string;
  accessJti: string;
  expiresAt: number;
  refreshExpiresAt: number;
  counter: string;
}
declare const resetFromAuthResponse: (response: AuthResponseLike) => AuthSession;
declare const advanceCounter: (session: AuthSession) => AuthSession;
declare const isAccessExpired: (session: AuthSession) => boolean;
declare const isAccessExpiringWithin: (session: AuthSession, withinMs: number) => boolean;
declare const isRefreshExpired: (session: AuthSession) => boolean;
declare const toSnapshot: (session: AuthSession) => AuthSessionSnapshot;
declare const fromSnapshot: (snapshot: AuthSessionSnapshot) => AuthSession;
//#endregion
//#region src/auth/storage.d.ts
interface AuthSessionStorage {
  get(): Promise<AuthSession | null>;
  set(session: AuthSession): Promise<void>;
  clear(): Promise<void>;
}
interface AuthSessionStorageSubscriber {
  subscribe(listener: (session: AuthSession | null) => void): () => void;
}
interface AuthSessionRefreshLock {
  withRefreshLock<T>(fn: () => Promise<T>): Promise<T>;
}
declare class MemoryAuthSessionStorage implements AuthSessionStorage {
  private session;
  get(): Promise<AuthSession | null>;
  set(session: AuthSession): Promise<void>;
  clear(): Promise<void>;
}
declare class LocalStorageAuthSessionStorage implements AuthSessionStorage, AuthSessionStorageSubscriber {
  private readonly storageKey;
  private readonly lockKey;
  private readonly refreshLockKey;
  constructor(storageKey?: string);
  private withLease;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
  withRefreshLock<T>(fn: () => Promise<T>): Promise<T>;
  get(): Promise<AuthSession | null>;
  set(session: AuthSession): Promise<void>;
  clear(): Promise<void>;
  subscribe(listener: (session: AuthSession | null) => void): () => void;
}
//#endregion
//#region src/auth/manager.d.ts
declare class AuthSessionManager {
  protected readonly storage: AuthSessionStorage;
  private readonly mutex;
  private refreshInFlight;
  private cachedSession;
  private readonly listeners;
  private storageUnsubscribe?;
  constructor(storage: AuthSessionStorage, initialSession?: AuthSession);
  dispose(): void;
  protected withStorageLock<T>(fn: () => Promise<T>): Promise<T>;
  protected withRefreshLock<T>(fn: () => Promise<T>): Promise<T>;
  protected readSessionFromStorage(): Promise<AuthSession | null>;
  protected setCachedSession(session: AuthSession | null): AuthSession | null;
  getSession(): Promise<AuthSession | null>;
  updateSession(session: AuthSession): Promise<void>;
  clearSession(): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
  refreshWith(refreshFn: (refreshToken: string) => Promise<AuthSession>): Promise<AuthSession>;
  exportSnapshot(): Promise<AuthSessionSnapshot | null>;
  importSnapshot(snapshot: AuthSessionSnapshot): Promise<void>;
  onChange(listener: (session: AuthSession | null) => void): () => void;
  protected notify(session: AuthSession | null): void;
}
//#endregion
//#region src/auth/types.d.ts
interface AuthResponse {
  token_type: "Bearer";
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
  pop_key: string;
}
declare const AuthResponseSchema: z.ZodType<AuthResponse>;
interface PrivyLoginRequest {
  privy_token: string;
  /**
  * Solana wallet pubkey the caller is asserting ownership of. Optional for
  * legacy clients, but provide it to establish or confirm the DID to pubkey
  * mapping and obtain wallet-bound, user-scoped authorization. For
  * first-time bindings ownership must be proved either by supplying
  * `wallet_proof` (Solana memo transaction signed by the wallet — works for
  * Ledger) or, absent a proof, by Privy's `linked_accounts` API confirming
  * the wallet is linked to the authenticated user. An unverified pubkey is
  * rejected with `wallet_not_linked`. For returning users, if supplied, it
  * must match the bound pubkey. If omitted when no mapping exists,
  * authentication still succeeds but the issued token will not include a
  * `wallet` claim.
  */
  wallet_pubkey?: string;
  /**
  * Proof of ownership of `wallet_pubkey`, obtained by signing the
  * transaction returned from `POST /v1/auth/privy/wallet-challenge`. Use
  * this path for Ledger and any other wallet that can sign transactions but
  * not arbitrary off-chain messages.
  */
  wallet_proof?: PrivyWalletProof;
}
interface PrivyWalletProof {
  /** Echo of the `nonce_id` returned from the wallet-challenge endpoint. */
  nonce_id: string;
  /**
  * Base64-encoded fully-signed Solana legacy transaction (bincode wire
  * format), exactly the bytes returned from the challenge endpoint, signed
  * by the wallet whose pubkey is being asserted.
  */
  signed_transaction: string;
}
interface PrivyWalletChallengeRequest {
  privy_token: string;
  wallet_pubkey: string;
}
interface PrivyWalletChallengeResponse {
  nonce_id: string;
  /**
  * Base64-encoded unsigned Solana legacy transaction with a single Memo
  * instruction. Sign byte-for-byte with the wallet and return as
  * `wallet_proof.signed_transaction` on the subsequent login call.
  */
  unsigned_transaction: string;
  expires_at: string;
}
declare const PrivyWalletChallengeResponseSchema: z.ZodType<PrivyWalletChallengeResponse>;
interface WalletLoginRequest {
  wallet_pubkey: string;
  signature: string;
  nonce_id: string;
}
interface WalletTransactionChallengeRequest {
  wallet_pubkey: string;
}
interface WalletTransactionChallengeResponse {
  nonce_id: string;
  /**
  * Base64-encoded unsigned Solana legacy transaction containing a single
  * Memo instruction. Wallets may prepend ComputeBudget instructions before
  * signing (some, like Phantom, inject these automatically) but the Memo
  * instruction, the recent blockhash, and the wallet's required-signer
  * slot must be preserved. The transaction uses a deterministic,
  * non-recent blockhash and is never submitted on-chain.
  */
  unsigned_transaction: string;
  expires_at: string;
}
declare const WalletTransactionChallengeResponseSchema: z.ZodType<WalletTransactionChallengeResponse>;
interface WalletTransactionLoginRequest {
  wallet_pubkey: string;
  nonce_id: string;
  /**
  * Base64-encoded fully-signed Solana legacy transaction (bincode wire
  * format), built from the bytes returned by
  * `getWalletTransactionChallenge`. Wallets are permitted to prepend
  * ComputeBudget instructions before signing; any other instruction other
  * than the issued Memo is rejected by the server. The server verifies the
  * signature, the Memo payload, and that the message still uses the issued
  * (deterministic, non-recent) blockhash so the signed bytes cannot be
  * broadcast on-chain.
  */
  signed_transaction: string;
}
interface ServiceChallengeRequest {
  client_id: string;
  key_id?: string;
}
interface ServiceLoginRequest {
  client_id: string;
  key_id?: string;
  nonce: string;
  timestamp: string;
  signature: string;
}
interface RefreshRequest {
  refresh_token: string;
}
interface WalletNonceResponse {
  nonce_id: string;
  message: string;
  expires_at: string;
}
declare const WalletNonceResponseSchema: z.ZodType<WalletNonceResponse>;
interface AuthChallengeResponse {
  nonce: string;
  message: string;
  expires_at: string;
  key_id: string;
  timestamp?: string;
}
declare const AuthChallengeResponseSchema: z.ZodType<AuthChallengeResponse>;
interface JsonWebKeySet {
  keys: JsonWebKey[];
}
declare const JsonWebKeySetSchema: z.ZodType<JsonWebKeySet>;
/**
* Controls whether the SDK owns session refresh / persistence or relies on an
* external session owner.
*
* `managed` remains supported for compatibility and behaves like the default
* SDK-owned mode.
*/
type RiseSessionControl = "managed" | "external";
type RiseWsAuthMode = "auto" | "authenticated" | "anonymous";
declare const isExternalSessionControl: (sessionControl?: RiseSessionControl) => boolean;
interface RiseAuthConfig {
  initialSession?: AuthSession | AuthSessionSnapshot;
  sessionManager?: AuthSessionManager;
  storage?: AuthSessionStorage;
  sessionControl?: RiseSessionControl;
}
type LogoutResponse = void;
//#endregion
//#region src/ws/types.d.ts
type WsServerErrorMessage = {
  channel: "error";
  error: string;
  code: number;
};
type WsConnectMode = "eager" | "lazy";
interface WsClientOpts {
  url: string;
  protocol?: string | string[] | undefined;
  backoff?: {
    baseMs: number;
    maxMs: number;
  };
  connectMode?: WsConnectMode;
  idleCloseMs?: number;
  sessionManager?: AuthSessionManager;
  refreshFn?: (refreshToken: string) => Promise<AuthSession>;
  sessionControl?: RiseSessionControl;
  authMode?: RiseWsAuthMode;
  onServerError?: WsServerErrorListener;
}
type WsClientConfig = Omit<WsClientOpts, "backoff" | "connectMode"> & {
  backoff: Required<NonNullable<WsClientOpts["backoff"]>>;
  connectMode: NonNullable<WsClientOpts["connectMode"]>;
};
interface SubscriptionMessage {
  type: "subscribe" | "unsubscribe";
  subscription: Record<string, unknown>;
}
interface WsChannelRegistration {
  validate: (message: unknown) => boolean;
  getKey: (message: unknown) => string;
}
interface SubscriptionOptions {
  routingKey?: string;
}
interface WsClient {
  subscribe(key: string, subMsg: SubscriptionMessage, onMessage: (data: unknown) => void, options?: SubscriptionOptions): void;
  unsubscribe(key: string, unsubMsg: SubscriptionMessage): void;
  registerChannel(channel: string, registration: WsChannelRegistration): () => void;
  close(): void;
  onServerError(listener: WsServerErrorListener): () => void;
}
type Subscription = {
  onMsg: (data: unknown) => void;
  onResub?: () => void;
};
type WsServerErrorListener = (message: WsServerErrorMessage) => void;
//#endregion
//#region src/ws/adapters/_utils/createSubUnsubMessages.d.ts
declare const createSubUnsubMessages: (topic: string, data: Record<string, unknown>) => {
  sub: SubscriptionMessage;
  unsub: SubscriptionMessage;
};
//#endregion
//#region src/ws/adapters/_utils/messageUtils.d.ts
declare const isRecord: (value: unknown) => value is Record<string, unknown>;
declare const getStringField: (value: unknown, key: string) => string | null;
declare const getNumberField: (value: unknown, key: string) => number | null;
declare const getBooleanField: (value: unknown, key: string) => boolean | null;
//#endregion
//#region src/ws/adapters/_utils/normalizeTimestamp.d.ts
declare const normalizeTimestamp: (timestamp: number | string | bigint, unit: "s" | "ms") => number;
//#endregion
//#region src/ws/plugins/types.d.ts
type MessageHandler = (message: unknown, registry: Map<string, Subscription>) => Promise<void>;
type MessageValidator = (message: unknown) => boolean;
type KeyExtractor = (message: unknown) => string;
interface MessageHandlerPlugin {
  channel: string;
  validate: MessageValidator;
  getKey: KeyExtractor;
  handle: MessageHandler;
}
type PluginFactory = () => MessageHandlerPlugin;
interface PluginRegistry {
  register(pluginFactory: PluginFactory): void;
  unregister(channel: string): void;
  getHandler(channel: string): MessageHandlerPlugin | undefined;
  getAllChannels(): string[];
}
//#endregion
//#region src/ws/adapters/_utils/plugin.d.ts
declare const createSubscriptionStatusPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/_utils/updateStreamFactory.d.ts
interface UpdateStreamConfig<TRaw, TUpdate, TParams extends unknown[] = []> {
  channel: string;
  schema: ZodSchema<TRaw>;
  buildKey: (...params: TParams) => string;
  buildSubParams: (...params: TParams) => Record<string, unknown>;
  processMessage: (message: TRaw, params: TParams, context: ProcessMessageContext) => TUpdate | TUpdate[] | null | Promise<TUpdate | TUpdate[] | null>;
  errorMode?: "console" | "system";
  schemaErrorMessage?: string;
}
interface ProcessMessageContext {
  subscriptionKey: string;
  buffer: number;
}
interface UpdateStreamOptions {
  buffer?: number;
}
interface RefreshableAsyncIterable<T> extends AsyncIterable<T> {
  refresh(): void;
}
declare function createUpdateStream<TRaw, TUpdate, TParams extends unknown[] = []>(ws: WsClient, config: UpdateStreamConfig<TRaw, TUpdate, TParams>, options?: UpdateStreamOptions): (...args: [...TParams, AbortSignal?]) => RefreshableAsyncIterable<TUpdate>;
//#endregion
//#region src/ws/adapters/exchange/wire.d.ts
type ExchangeSnapshotReason = "snapshot";
interface ExchangeKeysUpdatedOp {
  kind: "exchangeKeysUpdated";
  exchange: z.infer<typeof ExchangeStateSnapshotSchema>;
}
interface ExchangeStatusChangedOp {
  kind: "exchangeStatusChanged";
  previousBits: number;
  newBits: number;
  previousFeatures: string[];
  newFeatures: string[];
  enabledFeatures: string[];
  disabledFeatures: string[];
  active: boolean;
  gated: boolean;
  withdrawalsAvailable: boolean;
}
interface MarketAddedOp {
  kind: "marketAdded";
  market: z.infer<typeof ExchangeMarketSnapshotSchema>;
}
interface MarketStatusChangedOp {
  kind: "marketStatusChanged";
  symbol: string;
  previousMarketStatus: string;
  newMarketStatus: string;
}
interface MarketClosedOp {
  kind: "marketClosed";
  symbol: string;
  previousMarketStatus: string;
  finalizedMarkPrice: bigint;
}
interface MarketTombstonedOp {
  kind: "marketTombstoned";
  symbol: string;
  previousMarketStatus: string;
  finalSequenceNumber: bigint;
  finalTradeSequenceNumber: bigint;
  finalOrderSequenceNumber: bigint;
}
interface MarketDeletedOp {
  kind: "marketDeleted";
  symbol: string;
  assetId: number;
}
interface MarketMetadataUpdatedOp {
  kind: "marketMetadataUpdated";
  symbol: string;
  metadata?: MarketPublicMetadata | null;
}
interface UnknownExchangeDeltaOp {
  kind: "unknown";
  originalKind: string;
  payload: Record<string, unknown>;
}
interface CancelRiskFactorUpdated {
  kind: "cancelRiskFactorUpdated";
  previous: number;
  new: number;
  previousBps?: number;
  newBps?: number;
}
interface IsolatedOnlyUpdated {
  kind: "isolatedOnlyUpdated";
  previous: boolean;
  new: boolean;
}
interface LeverageTiersUpdated {
  kind: "leverageTiersUpdated";
  previous: z.infer<typeof ExchangeWsLeverageTierSchema>[];
  new: z.infer<typeof ExchangeWsLeverageTierSchema>[];
}
interface MarkPriceParametersUpdated {
  kind: "markPriceParametersUpdated";
  previous: z.infer<typeof ExchangeWsMarkPriceParametersSchema>;
  new: z.infer<typeof ExchangeWsMarkPriceParametersSchema>;
}
interface OpenInterestCapUpdated {
  kind: "openInterestCapUpdated";
  previousBaseLots: bigint;
  newBaseLots: bigint;
}
interface MaxLiquidationSizeUpdated {
  kind: "maxLiquidationSizeUpdated";
  previousBaseLots: bigint;
  newBaseLots: bigint;
}
interface UpnlRiskFactorUpdated {
  kind: "upnlRiskFactorUpdated";
  previous: number;
  new: number;
  previousBps?: number;
  newBps?: number;
}
interface UpnlRiskFactorForWithdrawalsUpdated {
  kind: "upnlRiskFactorForWithdrawalsUpdated";
  previous: number;
  new: number;
  previousBps?: number;
  newBps?: number;
}
interface FundingParametersUpdated {
  kind: "fundingParametersUpdated";
  previous: z.infer<typeof ExchangeWsFundingConfigSchema>;
  new: z.infer<typeof ExchangeWsFundingConfigSchema>;
}
interface MarketFeesUpdated {
  kind: "marketFeesUpdated";
  previous: z.infer<typeof ExchangeWsFeeConfigSchema>;
  new: z.infer<typeof ExchangeWsFeeConfigSchema>;
}
interface CommodityMetadataUpdated {
  kind: "commodityMetadataUpdated";
  previous: z.infer<typeof ExchangeWsCommodityMetadataSchema>;
  new: z.infer<typeof ExchangeWsCommodityMetadataSchema>;
}
interface UnknownMarketParameterUpdate {
  kind: "unknown";
  originalKind: string;
  payload: Record<string, unknown>;
}
type ExchangeMarketParameterUpdate = CancelRiskFactorUpdated | IsolatedOnlyUpdated | LeverageTiersUpdated | MarkPriceParametersUpdated | OpenInterestCapUpdated | MaxLiquidationSizeUpdated | UpnlRiskFactorUpdated | UpnlRiskFactorForWithdrawalsUpdated | FundingParametersUpdated | MarketFeesUpdated | CommodityMetadataUpdated | UnknownMarketParameterUpdate;
interface MarketParameterUpdatedOp {
  kind: "marketParameterUpdated";
  symbol: string;
  update: ExchangeMarketParameterUpdate;
}
type ExchangeDeltaOp = ExchangeKeysUpdatedOp | ExchangeStatusChangedOp | MarketAddedOp | MarketStatusChangedOp | MarketClosedOp | MarketTombstonedOp | MarketDeletedOp | MarketParameterUpdatedOp | MarketMetadataUpdatedOp | UnknownExchangeDeltaOp;
interface ExchangeSnapshotMsg {
  channel: "exchange";
  messageType: "snapshot";
  version: number;
  sequenceNumber: bigint;
  slot: bigint;
  slotIndex: number;
  reason: ExchangeSnapshotReason;
  exchange: z.infer<typeof ExchangeStateSnapshotSchema>;
  markets: z.infer<typeof ExchangeMarketSnapshotSchema>[];
}
interface ExchangeDeltaMsg {
  channel: "exchange";
  messageType: "delta";
  version: number;
  sequenceNumber: bigint;
  slot: bigint;
  slotIndex: number;
  ops: ExchangeDeltaOp[];
}
type ExchangeMsg = ExchangeSnapshotMsg | ExchangeDeltaMsg;
interface ExchangeEncodedSnapshotMsg {
  channel: "exchange";
  messageType: "encodedSnapshot";
  version: number;
  sequenceNumber: bigint;
  slot: bigint;
  slotIndex: number;
  reason: ExchangeSnapshotReason;
  encoding: ExchangeSnapshotEncoding;
  payload: string;
}
type ExchangeWireMsg = ExchangeMsg | ExchangeEncodedSnapshotMsg;
declare const ExchangeMarketParameterUpdateSchema: z.ZodType<ExchangeMarketParameterUpdate>;
declare const ExchangeDeltaOpSchema: z.ZodType<ExchangeDeltaOp>;
declare const ExchangeSnapshotMsgSchema: z.ZodType<ExchangeSnapshotMsg>;
declare const ExchangeEncodedSnapshotMsgSchema: z.ZodType<ExchangeEncodedSnapshotMsg>;
declare const ExchangeDeltaMsgSchema: z.ZodType<ExchangeDeltaMsg>;
declare const ExchangeWireMsgSchema: z.ZodType<ExchangeWireMsg>;
declare const ExchangeMsgSchema: z.ZodType<ExchangeMsg>;
//#endregion
//#region src/ws/adapters/exchange/ports.d.ts
type ExchangeStream = RefreshableAsyncIterable<ExchangeMsg>;
interface ExchangePort {
  (signal?: AbortSignal): ExchangeStream;
}
//#endregion
//#region src/ws/adapters/exchange/adapter.d.ts
type ExchangeAdapter = ExchangePort;
interface ExchangeAdapterOptions {
  buffer?: number;
  encoding?: ExchangeSnapshotEncoding;
}
declare const createExchangeAdapter: (ws: WsClient, opts?: ExchangeAdapterOptions, strictMode?: boolean) => ExchangeAdapter;
//#endregion
//#region src/ws/adapters/exchange/plugin.d.ts
declare const createExchangePlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/pdas.d.ts
interface TraderSubaccountAddressParams {
  authority: Authority;
  traderPdaIndex: number;
  subaccountIndex: number;
  phoenixProgramAddress?: PhoenixProgramAddress;
}
interface StopLossAddressParams {
  traderAccount: TraderAddress;
  assetId: bigint;
  phoenixProgramAddress?: PhoenixProgramAddress;
}
interface ConditionalOrdersAddressParams {
  traderAccount: TraderAddress;
  phoenixProgramAddress?: PhoenixProgramAddress;
}
declare const getPhoenixLogAuthorityAddress: (phoenixProgramAddress?: PhoenixProgramAddress) => Promise<LogAuthorityAddress>;
declare const getPhoenixGlobalConfigurationAddress: (phoenixProgramAddress?: PhoenixProgramAddress) => Promise<GlobalConfigurationAddress>;
declare const getPhoenixSplineCollectionAddress: (marketAccountAddress: MarketAddress, phoenixProgramAddress?: PhoenixProgramAddress) => Promise<SplineCollectionAddress>;
declare const getPhoenixTraderSubaccountAddress: (params: TraderSubaccountAddressParams) => Promise<TraderAddress>;
declare const getPhoenixTraderTokenAccountAddress: (authority: Authority, mint: MintAddress) => Promise<TokenAccountAddress>;
declare const getPhoenixGlobalVaultAddress: (mint: MintAddress, phoenixProgramAddress?: PhoenixProgramAddress) => Promise<GlobalVaultAddress>;
declare const getEmberStateAddress: (phoenixProgramAddress?: PhoenixProgramAddress) => Promise<EmberStateAddress>;
declare const getEmberVaultAddress: (phoenixProgramAddress?: PhoenixProgramAddress) => Promise<EmberVaultAddress>;
declare const getPhoenixPermissionAddress: (permissionAuthority: Address, delegatedKey: Address, phoenixProgramAddress?: PhoenixProgramAddress) => Promise<Address>;
declare const getPhoenixEscrowAddress: (authority: Address, phoenixProgramAddress?: PhoenixProgramAddress) => Promise<Address>;
declare const getPhoenixStopLossAddress: (params: StopLossAddressParams) => Promise<Address>;
declare const getPhoenixConditionalOrdersAddress: (params: ConditionalOrdersAddressParams) => Promise<Address>;
//#endregion
//#region src/pdaClient.d.ts
interface PhoenixPdaAddressOverrides {
  programAddress?: PhoenixProgramAddress;
  phoenixProgramAddress?: PhoenixProgramAddress;
}
interface PhoenixPdaClientConfig {
  phoenixEnv?: string | null;
  programAddress?: PhoenixProgramAddress;
  addresses?: PhoenixPdaAddressOverrides;
  cache?: boolean | PhoenixPdaCacheConfig;
}
interface PhoenixPdaCacheConfig {
  /**
  * Maximum number of cached PDA derivations retained per PDA client.
  *
  * The cache uses LRU eviction when this limit is reached.
  */
  maxEntries?: number;
}
interface PhoenixProgramAddressOverride {
  phoenixProgramAddress?: PhoenixProgramAddress;
}
interface PhoenixPdaClient {
  getProgramAddress: (input?: PhoenixProgramAddressOverride) => PhoenixProgramAddress;
  getLogAuthorityAddress: (input?: PhoenixProgramAddressOverride) => Promise<LogAuthorityAddress>;
  getGlobalConfigurationAddress: (input?: PhoenixProgramAddressOverride) => Promise<GlobalConfigurationAddress>;
  getSplineCollectionAddress: (input: {
    marketAccountAddress: MarketAddress;
    phoenixProgramAddress?: PhoenixProgramAddress;
  }) => Promise<SplineCollectionAddress>;
  getTraderAddress: (input: TraderSubaccountAddressParams) => Promise<TraderAddress>;
  getTraderTokenAccountAddress: (input: {
    authority: Authority;
    mint: MintAddress;
  }) => Promise<TokenAccountAddress>;
  getGlobalVaultAddress: (input: {
    mint: MintAddress;
    phoenixProgramAddress?: PhoenixProgramAddress;
  }) => Promise<GlobalVaultAddress>;
  getEmberStateAddress: (input?: PhoenixProgramAddressOverride) => Promise<EmberStateAddress>;
  getEmberVaultAddress: (input?: PhoenixProgramAddressOverride) => Promise<EmberVaultAddress>;
  getPermissionAddress: (input: {
    permissionAuthority: Address;
    delegatedKey: Address;
    phoenixProgramAddress?: PhoenixProgramAddress;
  }) => Promise<Address>;
  getEscrowAddress: (input: {
    authority: Address;
    phoenixProgramAddress?: PhoenixProgramAddress;
  }) => Promise<Address>;
  getStopLossAddress: (input: StopLossAddressParams) => Promise<Address>;
  getConditionalOrdersAddress: (input: {
    traderAccount: TraderAddress;
    phoenixProgramAddress?: PhoenixProgramAddress;
  }) => Promise<Address>;
  getFlightGlobalStateAddress: (input?: PhoenixProgramAddressOverride) => Promise<FlightGlobalStateAddress>;
  getFlightBuilderStateAddress: (authority: Authority, input?: PhoenixProgramAddressOverride) => Promise<FlightBuilderStateAddress>;
  clearCache: () => void;
}
declare const createPhoenixPdaClient: (config?: PhoenixPdaClientConfig) => PhoenixPdaClient;
//#endregion
//#region src/exchange-cache/types.d.ts
type ExchangeCacheHealth = "cold" | "bootstrapped" | "live" | "recovering" | "closed";
type ExchangeCacheHealthReason = "bootstrap" | "rpcBootstrap" | "pollRefresh" | "ttlRefresh" | "apiUnavailable" | "rpcUnavailable" | "websocketSnapshot" | "sequenceGap" | "streamEnded" | "streamError" | "closed";
type ExchangeCacheSnapshotSource = "http" | "websocket" | "rpc";
type ExchangeMetadataPriority = "api" | "rpc";
type ExchangeMetadataSource = "api" | "rpc" | "none";
type ExchangeMarketLifecycle = "active" | "gated" | "closed";
type ExchangeCacheExchangeChangeKind = "keys" | "status";
type ExchangeCacheMarketChangeKind = "status" | "closed" | "tombstoned" | "cancelRiskFactor" | "isolatedOnly" | "leverageTiers" | "markPriceParameters" | "openInterestCap" | "maxLiquidationSize" | "upnlRiskFactor" | "upnlRiskFactorForWithdrawals" | "fundingParameters" | "marketFees" | "commodityMetadata" | "metadata";
type ExchangeCacheEvent = {
  type: "healthChanged";
  previous: ExchangeCacheHealth;
  current: ExchangeCacheHealth;
  reason: ExchangeCacheHealthReason;
} | {
  type: "sourceChanged";
  previous: ExchangeMetadataSource;
  current: ExchangeMetadataSource;
} | {
  type: "snapshotApplied";
  source: ExchangeCacheSnapshotSource;
  slot: bigint;
  slotIndex: number;
  marketCount: number;
} | {
  type: "exchangeUpdated";
  change: ExchangeCacheExchangeChangeKind;
  slot: bigint;
  slotIndex: number;
} | {
  type: "marketAdded";
  symbol: string;
  slot: bigint;
  slotIndex: number;
} | {
  type: "marketUpdated";
  symbol: string;
  change: ExchangeCacheMarketChangeKind;
  slot: bigint;
  slotIndex: number;
} | {
  type: "marketRemoved";
  symbol: string;
  assetId: number;
  slot: bigint;
  slotIndex: number;
};
interface ExchangeInstructionContext {
  exchange: ExchangeStateSnapshot;
  market: ExchangeMarketSnapshot;
}
interface ExchangeSnapshotApi {
  getSnapshot(): Promise<ExchangeSnapshotView>;
}
interface PhoenixExchangeMetadataApiConfig {
  api: ExchangeSnapshotApi;
  exchange?: ExchangePort;
  enabled?: boolean;
  liveUpdates?: "ws" | "none";
}
interface PhoenixExchangeMetadataRpcConfig {
  url?: string;
  enabled?: boolean;
  pollIntervalMs?: number;
  ttlMs?: number;
}
interface PhoenixExchangeMetadataSourceState {
  active: ExchangeMetadataSource;
  priority: ExchangeMetadataPriority;
  fallbackAvailable: boolean;
  lastSyncAt?: number;
}
interface ExchangeMarketStatusSummary {
  symbol: string;
  marketStatus: string;
  lifecycle: ExchangeMarketLifecycle;
  isActive: boolean;
  isGated: boolean;
  isClosed: boolean;
}
interface ExchangeRelevantChange {
  receivedAtMs: number;
  scope: "exchange" | "market";
  symbol: string | null;
  eventType: string;
  detail: string;
  slot: bigint | null;
  slotIndex: number | null;
}
interface PhoenixExchangeStoreState {
  health: ExchangeCacheHealth;
  source: PhoenixExchangeMetadataSourceState;
  snapshot: Readonly<ExchangeSnapshotView> | null;
  marketsBySymbol: Readonly<Record<string, ExchangeMarketSnapshot>>;
  marketsByAssetId: Readonly<Record<number, ExchangeMarketSnapshot>>;
  marketsByPubkey: Readonly<Record<string, ExchangeMarketSnapshot>>;
  marketMetadataBySymbol: Readonly<Record<string, MarketPublicMetadata | null>>;
  marketMetadataByAssetId: Readonly<Record<number, MarketPublicMetadata | null>>;
  marketMetadataByPubkey: Readonly<Record<string, MarketPublicMetadata | null>>;
  marketSymbols: readonly string[];
  activeMarketSymbols: readonly string[];
  gatedMarketSymbols: readonly string[];
  closedMarketSymbols: readonly string[];
  marketStatusBySymbol: Readonly<Record<string, ExchangeMarketStatusSummary>>;
  latestChange: ExchangeRelevantChange | null;
  recentChanges: readonly ExchangeRelevantChange[];
  latestChangeBySymbol: Readonly<Record<string, ExchangeRelevantChange>>;
  lastUpdatedMs: number | null;
}
type PhoenixExchangeStore = StoreApi<PhoenixExchangeStoreState>;
interface PhoenixExchangeMetadataConfig {
  priority?: ExchangeMetadataPriority;
  api?: PhoenixExchangeMetadataApiConfig;
  rpc?: PhoenixExchangeMetadataRpcConfig;
  pda?: PhoenixPdaClient;
  onBackgroundError?: (error: unknown) => void;
}
interface PhoenixExchangeCacheConfig {
  api: ExchangeSnapshotApi;
  exchange: ExchangePort;
  resyncBackoffMs?: number;
  onBackgroundError?: (error: unknown) => void;
}
interface PhoenixExchangeCacheStore {
  readonly store: PhoenixExchangeStore;
  snapshot(): Readonly<ExchangeSnapshotView>;
  market(symbol: string): ExchangeMarketSnapshot | undefined;
  marketByAssetId(assetId: number): ExchangeMarketSnapshot | undefined;
  marketByPubkey(pubkey: string): ExchangeMarketSnapshot | undefined;
  marketMetadata(symbol: string): MarketPublicMetadata | null | undefined;
  marketMetadataByAssetId(assetId: number): MarketPublicMetadata | null | undefined;
  marketMetadataByPubkey(pubkey: string): MarketPublicMetadata | null | undefined;
  instructionContext(symbol: string): ExchangeInstructionContext | undefined;
  onEvent(listener: (event: ExchangeCacheEvent) => void): () => void;
  applySnapshot(snapshot: ExchangeSnapshotView, source?: ExchangeCacheSnapshotSource): void;
  applySnapshotMessage(message: ExchangeSnapshotMsg): void;
  applyDelta(message: ExchangeDeltaMsg): void;
  applyMessage(message: ExchangeMsg): void;
  setHealth(health: ExchangeCacheHealth): void;
  setSource(source: PhoenixExchangeMetadataSourceState): void;
}
interface PhoenixExchangeCache {
  ready(): Promise<Readonly<ExchangeSnapshotView>>;
  health(): ExchangeCacheHealth;
  snapshot(): Readonly<ExchangeSnapshotView>;
  market(symbol: string): ExchangeMarketSnapshot | undefined;
  marketByAssetId(assetId: number): ExchangeMarketSnapshot | undefined;
  marketByPubkey(pubkey: string): ExchangeMarketSnapshot | undefined;
  marketMetadata(symbol: string): MarketPublicMetadata | null | undefined;
  marketMetadataByAssetId(assetId: number): MarketPublicMetadata | null | undefined;
  marketMetadataByPubkey(pubkey: string): MarketPublicMetadata | null | undefined;
  instructionContext(symbol: string): ExchangeInstructionContext | undefined;
  source(): PhoenixExchangeMetadataSourceState;
  subscribe(listener: (event: ExchangeCacheEvent) => void): () => void;
  onEvent(listener: (event: ExchangeCacheEvent) => void): () => void;
  close(): void;
}
interface PhoenixExchangeMetadata extends PhoenixExchangeCache {
  readonly store: PhoenixExchangeStore;
}
//#endregion
//#region src/core/clientTypes.d.ts
interface PhoenixBuilderAddresses {
  phoenixProgramAddress: PhoenixProgramAddress;
  logAuthorityAddress: LogAuthorityAddress;
  globalConfigurationAddress: GlobalConfigurationAddress;
  usdcMintAddress: MintAddress;
  emberStateAddress: EmberStateAddress;
  flightBuilderAuthority?: Authority;
}
interface PhoenixInstructionClient extends AccountFetcherClient {
  readonly addresses: PhoenixBuilderAddresses;
  readonly exchange?: PhoenixExchangeMetadata;
}
interface PhoenixAccountExistenceClient {
  accountExists: (address: Address) => Promise<boolean>;
}
interface PhoenixMarketDataClient {
  readonly markets: {
    getMarket: (symbol: string) => Promise<MarketResponse>;
  };
}
interface SendInstructionOptions {
  commitment?: "processed" | "confirmed" | "finalized";
  priorityFee?: number;
}
interface PhoenixTransactionClient {
  sendAndConfirmFromInstruction: (ix: Instruction | Instruction[], options?: SendInstructionOptions) => Promise<Signature>;
}
//#endregion
//#region src/flight/client.d.ts
interface PhoenixFlightClientConfig {
  builderAuthority: Authority;
  builderPdaIndex?: number;
  builderSubaccountIndex?: number;
  feeBpsOverride?: bigint | null;
}
declare const resolvePhoenixFlightFeeCollectorTraderAddress: (config: PhoenixFlightClientConfig, deriveTraderAddress: (traderPdaIndex: number, subaccountIndex: number) => Promise<TraderAddress>) => Promise<TraderAddress>;
interface PhoenixFlightOrderRequestFields {
  flightBuilderAuthority: Authority;
  flightFeeCollectorTrader: TraderAddress;
}
declare const resolvePhoenixFlightOrderRequestFields: (config: PhoenixFlightClientConfig, deriveTraderAddress: (traderPdaIndex: number, subaccountIndex: number) => Promise<TraderAddress>) => Promise<PhoenixFlightOrderRequestFields>;
declare const wrapInstructionWithFlight: (params: {
  phoenixInstruction: InstructionsWithAccountsAndData;
  authority: Authority;
  phoenixProgramAddress: PhoenixInstructionClient["addresses"]["phoenixProgramAddress"];
  flight: PhoenixFlightClientConfig;
  resolveFeeCollectorTraderAddress: (traderPdaIndex: number, subaccountIndex: number) => Promise<TraderAddress>;
}) => Promise<InstructionsWithAccountsAndData>;
declare class PhoenixFlightClient implements PhoenixInstructionClient {
  readonly builderAuthority: Authority;
  readonly builderPdaIndex: number;
  readonly builderSubaccountIndex: number;
  readonly feeBpsOverride: bigint | null;
  readonly instructionClient: PhoenixInstructionClient;
  constructor(instructionClient: PhoenixInstructionClient, config: PhoenixFlightClientConfig);
  get addresses(): PhoenixBuilderAddresses;
  get exchange(): PhoenixExchangeMetadata | undefined;
  fetchAccount(address: Address): Promise<{
    readonly data: ReadonlyUint8Array;
  }>;
  tryWrapFlightInstruction(phoenixInstruction: InstructionsWithAccountsAndData, authority: Authority): Promise<ProxyInstructionIx>;
}
declare const isFlightClient: (client: PhoenixInstructionClient) => client is PhoenixFlightClient;
//#endregion
//#region src/api/orders/types.d.ts
interface OrderHistoryRequest {
  traderPdaIndex?: number;
  marketSymbol?: string;
  limit?: number;
  cursor?: string;
  privyId?: string;
  orderStatus?: string;
}
declare enum OrderStatus {
  Active = "active",
  Filled = "filled",
  Cancelled = "cancelled",
  Expired = "expired"
}
interface OrderHistoryItem {
  orderSequenceNumber: string;
  marketSymbol: string;
  status: OrderStatus;
  side: Side;
  isReduceOnly: boolean;
  isStopLoss?: boolean;
  isStopLossDirection?: boolean;
  price: string;
  baseQty: string;
  remainingBaseQty: string;
  filledBaseQty: string;
  placedAt: number | null;
  completedAt: number | null;
}
declare const OrderHistoryItemSchema: z.ZodType<OrderHistoryItem>;
interface OrderHistoryResponse {
  data: OrderHistoryItem[];
  prevCursor?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
declare const OrderHistoryResponseSchema: z.ZodType<OrderHistoryResponse>;
interface ApiInstructionAccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}
declare const ApiInstructionAccountMetaSchema: z.ZodType<ApiInstructionAccountMeta>;
interface ApiInstructionResponse {
  data: number[];
  keys: ApiInstructionAccountMeta[];
  programId: string;
}
declare const ApiInstructionResponseSchema: z.ZodType<ApiInstructionResponse>;
interface PlaceIsolatedOrderEnhancedResponse {
  instructions: ApiInstructionResponse[];
  estimatedLiquidationPriceUsd: number | null;
}
interface PlaceIsolatedOrderEnhancedInstructionsResponse {
  instructions: InstructionsWithAccountsAndData[];
  estimatedLiquidationPriceUsd: number | null;
}
declare const PlaceIsolatedOrderEnhancedResponseSchema: z.ZodType<PlaceIsolatedOrderEnhancedResponse>;
interface TpSlOrderConfig {
  takeProfitTriggerPrice?: number | null;
  takeProfitTriggerPriceInTicks?: number | null;
  takeProfitExecutionPrice?: number | null;
  takeProfitExecutionPriceInTicks?: number | null;
  stopLossTriggerPrice?: number | null;
  stopLossTriggerPriceInTicks?: number | null;
  stopLossExecutionPrice?: number | null;
  stopLossExecutionPriceInTicks?: number | null;
  orderKind?: string | null;
  numBaseLots?: number | null;
  quantity?: number | null;
}
declare const TpSlOrderConfigSchema: z.ZodType<TpSlOrderConfig>;
interface PlaceStopLossOrderRequest extends TpSlOrderConfig {
  authority: string;
  positionAuthority?: string | null;
  traderPdaIndex: number;
  traderSubaccountIndex?: number | null;
  isIsolated?: boolean;
  symbol: string;
  side: string;
  feePayer?: string | null;
  flightBuilderAuthority?: string | null;
  flightFeeCollectorTrader?: string | null;
}
declare const PlaceStopLossOrderRequestSchema: z.ZodType<PlaceStopLossOrderRequest>;
type CancelStopLossOrderExecutionDirection = "greater_than" | "less_than";
declare const CancelStopLossOrderExecutionDirectionSchema: z.ZodType<CancelStopLossOrderExecutionDirection>;
interface CancelStopLossOrderRequest {
  authority: string;
  positionAuthority?: string | null;
  traderPdaIndex: number;
  traderSubaccountIndex?: number | null;
  isIsolated?: boolean;
  symbol: string;
  executionDirection: CancelStopLossOrderExecutionDirection;
}
declare const CancelStopLossOrderRequestSchema: z.ZodType<CancelStopLossOrderRequest>;
interface ConditionalTriggerRequest {
  side: string;
  orderKind?: string | null;
  triggerPrice?: number | null;
  triggerPriceInTicks?: number | null;
  executionPrice?: number | null;
  executionPriceInTicks?: number | null;
}
declare const ConditionalTriggerRequestSchema: z.ZodType<ConditionalTriggerRequest>;
interface PlaceAttachedConditionalOrderRequest {
  authority: string;
  positionAuthority?: string | null;
  traderPdaIndex: number;
  traderSubaccountIndex?: number | null;
  isIsolated?: boolean;
  symbol: string;
  feePayer?: string | null;
  orderSequenceNumber: string;
  orderPriceInTicks: number;
  greaterTrigger?: ConditionalTriggerRequest | null;
  lessTrigger?: ConditionalTriggerRequest | null;
  flightBuilderAuthority?: string | null;
  flightFeeCollectorTrader?: string | null;
}
declare const PlaceAttachedConditionalOrderRequestSchema: z.ZodType<PlaceAttachedConditionalOrderRequest>;
interface PlacePositionConditionalOrderRequest {
  authority: string;
  positionAuthority?: string | null;
  traderPdaIndex: number;
  traderSubaccountIndex?: number | null;
  isIsolated?: boolean;
  symbol: string;
  feePayer?: string | null;
  greaterTrigger?: ConditionalTriggerRequest | null;
  lessTrigger?: ConditionalTriggerRequest | null;
  sizePercent?: number | null;
  numBaseLots?: number | null;
  quantity?: number | null;
  flightBuilderAuthority?: string | null;
  flightFeeCollectorTrader?: string | null;
}
declare const PlacePositionConditionalOrderRequestSchema: z.ZodType<PlacePositionConditionalOrderRequest>;
type CancelConditionalOrderExecutionDirection = "greater_than" | "less_than";
declare const CancelConditionalOrderExecutionDirectionSchema: z.ZodType<CancelConditionalOrderExecutionDirection>;
interface CancelConditionalOrderRequest {
  authority: string;
  positionAuthority?: string;
  traderPdaIndex: number;
  traderSubaccountIndex?: number;
  isIsolated?: boolean;
  symbol: string;
  conditionalOrderIndex: number;
  executionDirection: CancelConditionalOrderExecutionDirection;
}
declare const CancelConditionalOrderRequestSchema: z.ZodType<CancelConditionalOrderRequest>;
interface PlaceIsolatedLimitOrderRequest {
  authority: string;
  positionAuthority?: string;
  symbol: string;
  side: string;
  priceInTicks?: number;
  price?: number;
  numBaseLots?: number;
  quantity?: number;
  transferAmount?: number;
  pdaIndex?: number;
  allowCrossAndIsolatedForAsset?: boolean;
  feePayer?: string;
  isReduceOnly?: boolean;
  isPostOnly?: boolean;
  slide?: boolean;
  skipTransferToParent?: boolean;
  flightBuilderAuthority?: string;
  flightFeeCollectorTrader?: string;
  tpSl?: TpSlOrderConfig;
}
declare const PlaceIsolatedLimitOrderRequestSchema: z.ZodType<PlaceIsolatedLimitOrderRequest>;
interface PlaceIsolatedLimitOrderWithConditionalsRequest {
  authority: string;
  positionAuthority?: string | null;
  symbol: string;
  side: string;
  priceInTicks?: number | null;
  price?: number | null;
  numBaseLots?: number | null;
  quantity?: number | null;
  transferAmount?: number;
  pdaIndex?: number | null;
  allowCrossAndIsolatedForAsset?: boolean | null;
  feePayer?: string | null;
  isPostOnly?: boolean | null;
  slide?: boolean | null;
  skipTransferToParent?: boolean | null;
  greaterTrigger?: ConditionalTriggerRequest | null;
  lessTrigger?: ConditionalTriggerRequest | null;
  flightBuilderAuthority?: string | null;
  flightFeeCollectorTrader?: string | null;
}
declare const PlaceIsolatedLimitOrderWithConditionalsRequestSchema: z.ZodType<PlaceIsolatedLimitOrderWithConditionalsRequest>;
interface PlaceIsolatedMarketOrderRequest {
  authority: string;
  positionAuthority?: string;
  symbol: string;
  side: string;
  numBaseLots?: number;
  quantity?: number;
  transferAmount?: number;
  maxPriceInTicks?: number;
  pdaIndex?: number;
  allowCrossAndIsolatedForAsset?: boolean;
  feePayer?: string;
  isReduceOnly?: boolean;
  skipTransferToParent?: boolean;
  flightBuilderAuthority?: string;
  flightFeeCollectorTrader?: string;
  tpSl?: TpSlOrderConfig;
}
declare const PlaceIsolatedMarketOrderRequestSchema: z.ZodType<PlaceIsolatedMarketOrderRequest>;
type ServerBuiltInstruction = InstructionsWithAccountsAndData;
interface OrderHistoryV2Request {
  marketSymbol?: string;
  limit?: number;
  cursor?: string;
  traderPdaIndex?: number;
  startTime?: Date;
  endTime?: Date;
}
interface IntendedOrder {
  orderKind: string;
  side: string;
  priceInTicks: number | null;
  priceUsd: string | null;
  hasPriceLimit: boolean;
  baseLots: number;
  baseQty: string;
  quoteLotBudget: number | null;
  matchLimit: number | null;
  lastValidSlot: number | null;
  clientOrderId: string | null;
  orderFlags: number;
  isReduceOnly: boolean;
  isStopLoss: boolean;
  isStopLossDirection?: boolean;
  isConditionalOrder: boolean;
  isPostOnly: boolean;
  isTakeOnly: boolean;
  cancelExisting: boolean;
}
interface PlacedOrder {
  orderSequenceNumber: number;
  eventIndex: number;
  side: string;
  price: string;
  baseQty: string;
  lastValidSlot: number | null;
  initialSlot: number | null;
  orderFlags: number | null;
  clientOrderId?: string | null;
  transactionTimestamp: string;
}
interface CurrentOrderState {
  orderSequenceNumber: number;
  side: string;
  price: string;
  baseQty: string;
  remainingBaseQty: string;
  filledBaseQty: string;
  releasedBaseQty: string;
  orderStatus: string;
  placedAt: string | null;
  cancelledAt: string | null;
  lastFillAt: string | null;
}
interface AggregatedTrades {
  totalBaseQtyFilled: string;
  totalQuoteQtyFilled: string;
  totalTakerFee: string;
  totalNumFills: number;
  numTrades: number;
}
interface OrderHistoryV2Item {
  userId: number;
  traderId: number;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  slot: number;
  slotIndex: number;
  instructionIndex: number;
  eventIndex: number;
  marketSymbol: string;
  instructionType: string;
  orderType: string;
  createdAt: string;
  price?: string;
  intended: IntendedOrder;
  fillBeforePlacement: AggregatedTrades | null;
  placedOrder: PlacedOrder | null;
  currentOrderState: CurrentOrderState | null;
  isReduceOnly: boolean;
  isStopLoss: boolean;
  isStopLossDirection?: boolean;
  isConditionalOrder: boolean;
  status: string;
}
interface OrderHistoryV2Response {
  data: OrderHistoryV2Item[];
  prevCursor?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
declare const OrderHistoryV2ResponseSchema: z.ZodType<OrderHistoryV2Response>;
interface OrderFill {
  slot: number;
  slotIndex?: number | null;
  eventIndex?: number | null;
  tradeSequenceNumber?: number | null;
  fillBaseQty: string;
  fillQuoteQty: string;
  makerFee?: string | null;
  takerFee?: string | null;
  transactionTimestamp: string;
}
interface OrderModifiedEvent {
  eventIndex?: number | null;
  slot: number;
  slotIndex?: number | null;
  price?: string | null;
  baseLotsReleased?: number | null;
  reason?: string | null;
  transactionTimestamp: string;
}
interface PnLEvent {
  slot: number;
  slotIndex?: number | null;
  eventIndex?: number | null;
  realizedPnl?: string | null;
  fundingPayment?: string | null;
  baseLotsBefore?: number | null;
  baseLotsAfter?: number | null;
  virtualQuoteLotsBefore?: number | null;
  virtualQuoteLotsAfter?: number | null;
  transactionTimestamp: string;
}
interface OrderDetailsResponse {
  userId?: number | null;
  traderId?: number | null;
  traderPdaIndex?: number | null;
  traderSubaccountIndex?: number | null;
  slot?: number | null;
  slotIndex?: number | null;
  instructionIndex?: number | null;
  eventIndex?: number | null;
  marketSymbol?: string | null;
  instructionType?: string | null;
  orderType?: string | null;
  createdAt?: string | null;
  intended?: IntendedOrder | null;
  fillBeforePlacement?: unknown[] | null;
  placedOrder?: PlacedOrder | null;
  currentOrderState?: CurrentOrderState | null;
  fills?: OrderFill[] | null;
  events?: OrderModifiedEvent[] | null;
  pnls?: PnLEvent[] | null;
}
declare const OrderDetailsResponseSchema: z.ZodType<OrderDetailsResponse>;
//#endregion
//#region src/api/orders/client.d.ts
interface V1OrdersClientConfig {
  defaultFlight?: {
    config: PhoenixFlightClientConfig;
    resolveFeeCollectorTraderAddress: (builderAuthority?: Authority) => Promise<TraderAddress>;
  };
}
declare class V1OrdersClient {
  private readonly http;
  private readonly config;
  constructor(http: HttpTransport, config?: V1OrdersClientConfig);
  getTraderOrderHistory(authority: string, request?: OrderHistoryRequest): Promise<OrderHistoryResponse>;
  getTraderOrderHistoryV2(traderPubkey: string, request?: OrderHistoryV2Request): Promise<OrderHistoryV2Response>;
  cancelConditionalOrder(request: CancelConditionalOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  placeStopLossOrder(request: PlaceStopLossOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  cancelStopLossOrder(request: CancelStopLossOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  placeAttachedConditionalOrder(request: PlaceAttachedConditionalOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  placePositionConditionalOrder(request: PlacePositionConditionalOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  placeIsolatedLimitOrder(request: PlaceIsolatedLimitOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  placeIsolatedLimitOrderWithConditionals(request: PlaceIsolatedLimitOrderWithConditionalsRequest): Promise<InstructionsWithAccountsAndData[]>;
  placeIsolatedLimitOrderEnhanced(request: PlaceIsolatedLimitOrderRequest): Promise<PlaceIsolatedOrderEnhancedInstructionsResponse>;
  placeIsolatedMarketOrder(request: PlaceIsolatedMarketOrderRequest): Promise<InstructionsWithAccountsAndData[]>;
  placeIsolatedMarketOrderEnhanced(request: PlaceIsolatedMarketOrderRequest): Promise<PlaceIsolatedOrderEnhancedInstructionsResponse>;
}
//#endregion
//#region src/types/trader.d.ts
declare enum RiskState {
  Healthy = "healthy",
  Unhealthy = "unhealthy",
  Underwater = "underwater",
  ZeroCollateralNoPositions = "zeroCollateralNoPositions"
}
declare enum RiskTier {
  Safe = "safe",
  AtRisk = "atRisk",
  Cancellable = "cancellable",
  Liquidatable = "liquidatable",
  BackstopLiquidatable = "backstopLiquidatable",
  HighRisk = "highRisk"
}
interface Position {
  symbol: Symbol;
  positionSize: TokenAmount;
  virtualQuotePosition: TokenAmount;
  entryPrice: TokenAmount;
  unrealizedPnl: TokenAmount;
  discountedUnrealizedPnl?: TokenAmount;
  positionInitialMargin: TokenAmount;
  initialMargin: TokenAmount;
  maintenanceMargin: TokenAmount;
  backstopMargin: TokenAmount;
  limitOrderMargin: TokenAmount;
  positionValue: TokenAmount;
  unsettledFunding: TokenAmount;
  accumulatedFunding: TokenAmount;
  liquidationPrice: TokenAmount;
  takeProfitPrice?: TokenAmount | null;
  stopLossPrice?: TokenAmount | null;
}
declare const PositionSchema: z.ZodType<Position>;
interface LimitOrder {
  price: TokenAmount;
  side: Side;
  orderSequenceNumber: string;
  initialTradeSize: TokenAmount;
  tradeSizeRemaining: TokenAmount;
  marginRequirement: TokenAmount;
  marginFactor: TokenAmount;
  isReduceOnly: boolean;
  isStopLoss?: boolean;
  isStopLossDirection?: boolean;
}
declare const LimitOrderSchema: z.ZodType<LimitOrder>;
interface CapabilityAccess {
  immediate: boolean;
  viaColdActivation: boolean;
}
interface TraderCapabilities {
  placeLimitOrder: CapabilityAccess;
  placeMarketOrder: CapabilityAccess;
  riskIncreasingTrade: CapabilityAccess;
  riskReducingTrade: CapabilityAccess;
  depositCollateral: CapabilityAccess;
  withdrawCollateral: CapabilityAccess;
}
declare const TraderCapabilitiesSchema: z.ZodType<TraderCapabilities>;
interface TraderView {
  flags: number;
  state: string;
  capabilities: TraderCapabilities;
  slot: number;
  slotIndex: number;
  traderKey: Authority;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  authority: Authority;
  collateralBalance: TokenAmount;
  effectiveCollateral: TokenAmount;
  effectiveCollateralForWithdrawals: TokenAmount;
  unrealizedPnl: TokenAmount;
  discountedUnrealizedPnl: TokenAmount;
  unsettledFundingOwed: TokenAmount;
  accumulatedFunding: TokenAmount;
  portfolioValue: TokenAmount;
  maintenanceMargin: TokenAmount;
  cancelMargin: TokenAmount;
  initialMargin: TokenAmount;
  initialMarginForWithdrawals: TokenAmount;
  riskState: RiskState;
  riskTier: RiskTier;
  positions: Position[];
  limitOrders: Record<Symbol, LimitOrder[]>;
  maxPositions: number;
  lastDepositSlot: number;
  isInActiveTraders: boolean;
  makerFeeOverrideMultiplier: number;
  takerFeeOverrideMultiplier: number;
  verifyCapabilities(): boolean;
}
declare const TraderViewSchema: z.ZodType<TraderView>;
//#endregion
//#region src/api/traders/types.d.ts
interface TraderCapabilityDescriptor {
  key: string;
  displayName: string;
  description: string;
  deprecated?: boolean;
}
declare const TraderCapabilityDescriptorSchema: z.ZodType<TraderCapabilityDescriptor>;
interface TraderCapabilitiesMetadata {
  capabilities: TraderCapabilityDescriptor[];
}
declare const TraderCapabilitiesMetadataSchema: z.ZodType<TraderCapabilitiesMetadata>;
interface ActiveTraderView {
  slot: number;
  traders: TraderView[];
}
declare const ActiveTraderViewSchema: z.ZodType<ActiveTraderView>;
interface TraderStateResponse {
  slot: number;
  slotIndex: number;
  authority: string;
  pdaIndex: number;
  traders: TraderView[];
}
declare const TraderStateResponseSchema: z.ZodType<TraderStateResponse>;
interface HistoricalValuesRequest {
  resolution: string;
  startTime?: number;
  endTime?: number;
  limit?: number;
  includeEarliest?: boolean;
  includeLatest?: boolean;
}
interface MarketPositionSnapshot {
  baseLots: string;
  quoteLots: string;
  positionValue: string;
  initialMargin: string;
}
declare const MarketPositionSnapshotSchema: z.ZodType<MarketPositionSnapshot>;
interface PortfolioValueDataPoint {
  timestamp: number;
  startTime: number;
  endTime: number;
  value: number;
  positions?: Record<string, MarketPositionSnapshot> | null;
}
declare const PortfolioValueDataPointSchema: z.ZodType<PortfolioValueDataPoint>;
interface PnlDataPoint {
  timestamp: number;
  startTime: number;
  endTime: number;
  cumulativePnl: number;
  unrealizedPnl: number;
  cumulativeFundingPayment: number;
  cumulativeTakerFee: number;
}
declare const PnlDataPointSchema: z.ZodType<PnlDataPoint>;
interface TraderMarketPnLQueryParams {
  resolution: string;
  startTime?: number;
  endTime?: number;
  limit?: number;
  symbols?: string[];
}
interface TraderMarketPnLPoint {
  timestamp: number;
  startTime: number;
  endTime: number;
  realizedPnl: number;
  cumulativePnl: number;
  cumulativeFundingPayment: number;
  totalTakerFee: number;
  cumulativeTakerFee: number;
  unrealizedPnl: number;
  baseLots: number;
  virtualQuoteLots: number;
  markPrice: number;
}
declare const TraderMarketPnLPointSchema: z.ZodType<TraderMarketPnLPoint>;
interface TraderMarketPnLSeries {
  marketId: number;
  symbol: string;
  tickSize: number;
  baseDecimals: number;
  points: TraderMarketPnLPoint[];
}
declare const TraderMarketPnLSeriesSchema: z.ZodType<TraderMarketPnLSeries>;
type EscrowActionView = {
  kind: "noop";
} | {
  kind: "cash";
  amount: number;
};
declare const EscrowActionViewSchema: z.ZodType<EscrowActionView>;
interface PendingEscrowRequestView {
  sequenceNumber: number;
  senderAuthority: string;
  senderPdaIndex: number;
  senderSubaccountIndex: number;
  receiverPdaIndex: number;
  receiverSubaccountIndex: number;
  expirationOffset: number | null;
  initialSlot: number;
  actions: EscrowActionView[];
}
declare const PendingEscrowRequestViewSchema: z.ZodType<PendingEscrowRequestView>;
//#endregion
//#region src/api/traders/traderState.d.ts
type TraderStateRowChangeKind = "updated" | "closed";
type TraderStateSide = "bid" | "ask";
type TraderStateStopLossOrderKind = "ioc" | "limit";
type TraderActivityState = "uninitialized" | "cold" | "active" | "reduceOnly" | "frozen";
interface TraderStateCapabilities {
  flags: number;
  state: TraderActivityState;
  capabilities: TraderCapabilities;
}
interface CooldownStatus {
  lastDepositSlot: number;
  cooldownPeriodInSlots: number;
}
interface TraderStateTrigger {
  triggerPriceTicks: string;
  executionPriceTicks: string;
  side: TraderStateSide;
  kind: TraderStateStopLossOrderKind;
}
interface TraderStateTakeProfitTrigger {
  takeProfitId: string;
  trigger: TraderStateTrigger;
  status: string;
}
interface TraderStateStopLossTrigger {
  stopLossId: string;
  trigger: TraderStateTrigger;
  status: string;
}
interface TraderStateConditionalTrigger extends TraderStateTrigger {
  attachedOrderSequenceNumber?: string | null;
  maxSizeLots: string;
  fillableSizeLots: string;
  filledSizeLots: string;
  usePercent: boolean;
  percent: number;
}
interface TraderStateConditionalTakeProfitTrigger {
  conditionalTakeProfitId: string;
  trigger: TraderStateConditionalTrigger;
  status: string;
}
interface TraderStateConditionalStopLossTrigger {
  conditionalStopLossId: string;
  trigger: TraderStateConditionalTrigger;
  status: string;
}
interface TraderStatePositionRow {
  positionSequenceNumber: string;
  basePositionLots: string;
  basePositionUnits?: string;
  entryPriceTicks: string;
  entryPriceUsd?: string;
  virtualQuotePositionLots: string;
  unsettledFundingQuoteLots: string;
  accumulatedFundingQuoteLots: string;
  takeProfitTriggers: TraderStateTakeProfitTrigger[];
  stopLossTriggers: TraderStateStopLossTrigger[];
  conditionalTakeProfitTriggers: TraderStateConditionalTakeProfitTrigger[];
  conditionalStopLossTriggers: TraderStateConditionalStopLossTrigger[];
}
interface TraderStatePositionSnapshot extends TraderStatePositionRow {
  symbol: string;
}
interface TraderStateMarketLimitOrderRow {
  change?: TraderStateRowChangeKind;
  orderSequenceNumber: string;
  side: TraderStateSide;
  orderType: string;
  conditionalKind?: string | null;
  priceTicks: string;
  priceUsd: string;
  sizeRemainingLots: string;
  sizeRemainingUnits?: string;
  initialSizeLots: string;
  reduceOnly: boolean;
  isStopLoss?: boolean;
  isStopLossDirection?: boolean;
  isConditionalOrder?: boolean;
  status: string;
}
interface TraderStateLimitOrderEvent {
  symbol: string;
  orders: TraderStateMarketLimitOrderRow[];
}
interface TraderStatePositionDelta {
  symbol: string;
  change: TraderStateRowChangeKind;
  position?: TraderStatePositionRow;
}
interface TraderStateTickRegion {
  startPriceUsd: string;
  endPriceUsd: string;
  densityLotsPerTick: string;
  totalSizeLots: string;
  filledSizeLots: string;
}
interface TraderStateSplineRow {
  midPriceTicks: string;
  midPriceUsd: string;
  bidFilledAmountLots: string;
  askFilledAmountLots: string;
  bidRegions: TraderStateTickRegion[];
  askRegions: TraderStateTickRegion[];
}
interface TraderStateSplineSnapshot extends TraderStateSplineRow {
  symbol: string;
}
interface TraderStateSplineDelta {
  symbol: string;
  change: TraderStateRowChangeKind;
  spline?: TraderStateSplineRow;
}
interface TraderStateTriggerRow {
  takeProfitTriggers: TraderStateTakeProfitTrigger[];
  stopLossTriggers: TraderStateStopLossTrigger[];
  conditionalTakeProfitTriggers: TraderStateConditionalTakeProfitTrigger[];
  conditionalStopLossTriggers: TraderStateConditionalStopLossTrigger[];
}
interface TraderStateTriggerSnapshot extends TraderStateTriggerRow {
  symbol: string;
}
interface TraderStateTriggerDelta {
  symbol: string;
  change: TraderStateRowChangeKind;
  triggers?: TraderStateTriggerRow;
}
interface TraderStateTradeHistoryDelta {
  timestamp: number;
  slot: number;
  slotIndex: number;
  instructionIndex: number;
  eventIndex: number;
  market: string;
  instructionType: string;
  tradeType: "limit" | "market" | "liquidation" | "adl";
  fillId?: string | null;
  baseQtyBefore: string;
  baseQtyAfter: string;
  size: string;
  liquidity: "maker" | "taker";
  price: string;
  fee: string;
  realizedPnl: string;
  signature: string | null;
}
interface TraderStateOrderHistoryDelta {
  timestamp: number;
  slot: number;
  slotIndex: number;
  instructionIndex: number;
  eventIndex: number;
  market: string;
  instructionType: string;
  orderType: string;
  status: string;
  size: string;
  price: string;
  filledSize: string;
}
interface TraderStateSubaccountSnapshot {
  subaccountIndex: number;
  sequence: number;
  collateral: string;
  capabilities?: TraderStateCapabilities;
  cooldownStatus?: CooldownStatus;
  positions: TraderStatePositionSnapshot[];
  orders: TraderStateLimitOrderEvent[];
  splines: TraderStateSplineSnapshot[];
  triggers: TraderStateTriggerSnapshot[];
}
interface TraderStateSubaccountDelta {
  subaccountIndex: number;
  sequence: number;
  collateral: string;
  capabilities?: TraderStateCapabilities;
  cooldownStatus?: CooldownStatus;
  positions: TraderStatePositionDelta[];
  orders: TraderStateLimitOrderEvent[];
  splines: TraderStateSplineDelta[];
  triggers: TraderStateTriggerDelta[];
  tradeHistory: TraderStateTradeHistoryDelta[];
  orderHistory: TraderStateOrderHistoryDelta[];
}
interface TraderStateSnapshot {
  version: number;
  capabilities: TraderStateCapabilities;
  makerFeeOverrideMultiplier: number;
  takerFeeOverrideMultiplier: number;
  subaccounts: TraderStateSubaccountSnapshot[];
}
interface TraderStateSnapshotResponse {
  authority: string;
  traderPdaIndex: number;
  slot: number;
  slotIndex: number;
  snapshot: TraderStateSnapshot;
}
interface TraderStateRequest {
  traderPdaIndex?: number;
}
interface TraderStateServerMessage {
  channel: "traderState";
  authority: string;
  traderPdaIndex: number;
  slot: bigint;
  messageType: "snapshot" | "delta";
  version?: number;
  capabilities?: TraderStateCapabilities;
  makerFeeOverrideMultiplier?: number;
  takerFeeOverrideMultiplier?: number;
  subaccounts?: TraderStateSubaccountSnapshot[];
  deltas?: TraderStateSubaccountDelta[];
}
declare const TraderStateCapabilitiesSchema: z.ZodType<TraderStateCapabilities>;
declare const CooldownStatusSchema: z.ZodType<CooldownStatus>;
declare const TraderStateSubaccountSnapshotSchema: z.ZodType<TraderStateSubaccountSnapshot>;
declare const TraderStateSubaccountDeltaSchema: z.ZodType<TraderStateSubaccountDelta>;
declare const TraderStateSnapshotSchema: z.ZodType<TraderStateSnapshot>;
declare const TraderStateSnapshotResponseSchema: z.ZodType<TraderStateSnapshotResponse>;
declare const TraderStateServerMessageSchema: z.ZodType<TraderStateServerMessage>;
//#endregion
//#region src/api/traders/client.d.ts
declare class V1TradersClient {
  private http;
  constructor(http: HttpTransport);
  getTrader(pubkey: string): Promise<TraderView>;
  getTraderStateSnapshot(authority: string, request?: {
    traderPdaIndex?: number;
  }): Promise<TraderStateSnapshotResponse>;
  getTraderPnl(authority: string, request: HistoricalValuesRequest): Promise<PnlDataPoint[]>;
  getTraderPortfolioValues(traderPubkey: string, request: HistoricalValuesRequest): Promise<PortfolioValueDataPoint[]>;
  getTraderPnlValues(traderPubkey: string, request: HistoricalValuesRequest): Promise<PnlDataPoint[]>;
  getTraderCapabilities(): Promise<TraderCapabilitiesMetadata>;
  getTraderMarketPnl(traderPubkey: string, request?: TraderMarketPnLQueryParams): Promise<TraderMarketPnLSeries[]>;
}
//#endregion
//#region src/api/trades/types.d.ts
interface TradeHistoryRequest {
  pdaIndex?: number;
  marketSymbol?: string;
  limit?: number;
  cursor?: string;
  privyId?: string;
}
interface UserLiquidationHistoryRequest {
  pdaIndex?: number;
  subaccountIndex?: number;
  symbol?: string;
  /** Number of items to return (max 100, API default 100). */
  limit?: number;
  cursor?: string;
}
type UserLiquidationHistoryKind = "market_order" | "adl" | "backstop";
type UserLiquidationHistoryType = "market" | "adl" | "backstop";
type UserLiquidationHistoryRole = "liquidatee" | "backstop_liquidatee" | "adl_closed_short" | "adl_closed_long" | "adl_in_profit" | "adl_caller";
interface UserLiquidationHistoryBasePoint {
  ixName: string;
  role: UserLiquidationHistoryRole;
  slot: number;
  slotIndex: number;
  eventIndex: number;
  timestamp: number;
  signature: string | null;
  symbol: string;
  market: string;
  subaccountIndex: number | null;
}
interface UserMarketLiquidationHistoryPoint extends UserLiquidationHistoryBasePoint {
  kind: "market_order";
  type: "market";
  liquidatee: string;
  liquidator: string;
  side: "LONG" | "SHORT";
  size: string;
  price: string;
  positionClosed: boolean;
  baseLotsFilled: string;
  quoteLotsFilled: string;
}
interface UserBackstopLiquidationHistoryPoint extends UserLiquidationHistoryBasePoint {
  kind: "backstop";
  type: "backstop";
  liquidatee: string;
  liquidator: string;
  size: string;
  quoteSize: string;
  haircutRateBps: number;
  liquidateeCollateralChange: string;
  liquidatorCollateralChange: string;
}
interface UserAdlLiquidationHistoryPoint extends UserLiquidationHistoryBasePoint {
  kind: "adl";
  type: "adl";
  caller: string;
  closedShort: string;
  closedLong: string;
  inProfitAccount: string;
  size: string;
  atLossCloseValue: string;
  inProfitCloseValue: string;
  atLossCollateralChange: string;
  inProfitCollateralChange: string;
}
type UserLiquidationHistoryPoint = UserMarketLiquidationHistoryPoint | UserBackstopLiquidationHistoryPoint | UserAdlLiquidationHistoryPoint;
declare const UserLiquidationHistoryPointSchema: z.ZodType<UserLiquidationHistoryPoint>;
interface UserLiquidationHistoryResponse {
  data: UserLiquidationHistoryPoint[];
  prevCursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
declare const UserLiquidationHistoryResponseSchema: z.ZodType<UserLiquidationHistoryResponse>;
interface MarketTradeHistoryRequest {
  limit?: number;
  cursor?: string;
  startTime?: number;
  endTime?: number;
}
interface MarketFillRecord {
  marketSymbol: string;
  baseQty: string;
  quoteQty: string;
  price: string;
  timestamp: number;
  transactionSignature: string;
  instructionType: string;
}
declare const MarketFillRecordSchema: z.ZodType<MarketFillRecord>;
interface MarketFillsResponse {
  data: MarketFillRecord[];
  prevCursor?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
declare const MarketFillsResponseSchema: z.ZodType<MarketFillsResponse>;
interface FillRecord {
  userId: number;
  traderId: number;
  traderPdaIndex: number;
  subaccountIndex: number;
  marketSymbol: string;
  signature: string | null;
  fillId: string | null;
  timestamp: number;
  slot: number;
  slotIndex: number;
  eventIndex: number;
  instructionIndex: number;
  instructionType: string;
  baseLotsBefore: string;
  baseLotsAfter: string;
  baseLotsDelta: string;
  virtualQuoteLotsBefore: string;
  virtualQuoteLotsAfter: string;
  virtualQuoteLotsDelta: string;
  price: string;
  realizedPnl: string;
  fees: string;
  liquidity: "maker" | "taker";
  orderSequenceNumber: number | null;
  splineSequenceNumber: number | null;
  tradeType: "limit" | "market" | "liquidation" | "adl";
}
declare const FillRecordSchema: z.ZodType<FillRecord>;
interface FillsResponse {
  data: FillRecord[];
  prevCursor?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
declare const FillsResponseSchema: z.ZodType<FillsResponse>;
interface TradeHistoryV2Item {
  userId: number;
  traderId: number;
  traderPdaIndex: number;
  subaccountIndex: number;
  marketSymbol: string;
  signature: string | null;
  fillId: string | null;
  timestamp: number;
  slot: number;
  slotIndex: number;
  eventIndex: number;
  instructionIndex: number;
  instructionType: string;
  baseLotsBefore: string;
  baseLotsAfter: string;
  baseLotsDelta: string;
  virtualQuoteLotsBefore: string;
  virtualQuoteLotsAfter: string;
  virtualQuoteLotsDelta: string;
  price: string;
  realizedPnl: string;
  fees: string;
  liquidity: "maker" | "taker";
  orderSequenceNumber: number | null;
  splineSequenceNumber: number | null;
  tradeType: "limit" | "market" | "liquidation" | "adl";
}
declare const TradeHistoryV2ItemSchema: z.ZodType<TradeHistoryV2Item>;
interface TradeHistoryV2Response {
  data: TradeHistoryV2Item[];
  prevCursor?: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}
declare const TradeHistoryV2ResponseSchema: z.ZodType<TradeHistoryV2Response>;
//#endregion
//#region src/api/trades/client.d.ts
declare class V1TradesClient {
  private readonly http;
  constructor(http: HttpTransport);
  getUserLiquidationHistory(userPubkey: string, request?: UserLiquidationHistoryRequest): Promise<UserLiquidationHistoryResponse>;
  getTraderTradesHistory(authority: string, request?: TradeHistoryRequest): Promise<FillsResponse>;
  getTraderTradeHistoryV2(traderPubkey: string, request?: TradeHistoryRequest): Promise<TradeHistoryV2Response>;
  getMarketFills(symbol: string, request?: MarketTradeHistoryRequest): Promise<MarketFillsResponse>;
}
//#endregion
//#region src/apiUrl.d.ts
declare const DEFAULT_PHOENIX_API_URL = "https://perp-api.phoenix.trade";
interface PhoenixApiUrlConfig {
  /** Base URL of the Phoenix API server (default: https://perp-api.phoenix.trade). */
  apiUrl?: string;
  /** @deprecated Use `apiUrl` instead. */
  baseUrl?: string;
}
//#endregion
//#region src/auth/serviceAccount.d.ts
interface PhoenixServiceAccountCredential {
  client_id: string;
  key_id: string;
  public_key?: string;
  private_key: string;
}
interface PhoenixServiceAccountAuthSigner {
  clientId: string;
  keyId?: string;
  signChallenge(challenge: AuthChallengeResponse): Promise<string>;
}
interface PhoenixServiceAccountAuthClient {
  serviceChallenge(request: ServiceChallengeRequest): Promise<AuthChallengeResponse>;
  loginWithServiceSignature(request: ServiceLoginRequest): Promise<AuthSession>;
}
type PhoenixServiceAccountCredentialEnv = Readonly<Record<string, string | undefined>>;
declare const loadServiceAccountCredentialFromPath: (path: string) => Promise<PhoenixServiceAccountCredential>;
declare const loadServiceAccountCredentialFromEnv: (env?: PhoenixServiceAccountCredentialEnv) => Promise<PhoenixServiceAccountCredential | null>;
declare const createServiceAccountAuthSigner: (credential: PhoenixServiceAccountCredential) => Promise<PhoenixServiceAccountAuthSigner>;
declare const loginWithServiceAccountSigner: (client: PhoenixServiceAccountAuthClient, signer: PhoenixServiceAccountAuthSigner) => Promise<AuthSession>;
declare const loginWithServiceAccountCredential: (client: PhoenixServiceAccountAuthClient, credential: PhoenixServiceAccountCredential) => Promise<AuthSession>;
declare const loginWithServiceAccountFromEnv: (client: PhoenixServiceAccountAuthClient, env?: PhoenixServiceAccountCredentialEnv) => Promise<AuthSession | null>;
//#endregion
//#region src/auth/client.d.ts
interface PhoenixAuthClientConfig extends PhoenixApiUrlConfig {
  timeout?: number;
  sessionManager?: AuthSessionManager;
  sessionControl?: RiseSessionControl;
  clientHeaderProvider?: () => Record<string, string>;
}
declare class PhoenixAuthClient {
  private readonly apiUrl;
  private readonly timeout;
  private readonly sessionManager?;
  private readonly sessionControl?;
  private readonly clientHeaderProvider?;
  constructor(config?: PhoenixAuthClientConfig);
  private shouldPersistSessionState;
  private requestJson;
  private handleAuthResponse;
  loginWithPrivyToken(privyToken: string, walletPubkey?: string, walletProof?: PrivyWalletProof): Promise<AuthSession>;
  /**
  * Fetches a Solana memo transaction the wallet must sign to prove ownership
  * during a Privy-authenticated login. Designed for Ledger users (and any
  * other wallet that can sign transactions but not arbitrary off-chain
  * messages). Returns the base64-encoded unsigned transaction; sign it with
  * the wallet, then pass `{ nonce_id, signed_transaction }` as `walletProof`
  * to `loginWithPrivyToken`.
  */
  getPrivyWalletChallenge(privyToken: string, walletPubkey: string): Promise<PrivyWalletChallengeResponse>;
  getWalletNonce(walletPubkey: string): Promise<WalletNonceResponse>;
  loginWithWalletSignature(walletPubkey: string, signature: string, nonceId: string): Promise<AuthSession>;
  /**
  * Fetches a Solana memo transaction the wallet must sign to authenticate
  * with Phoenix directly. Designed for wallets that refuse off-chain
  * `signMessage` payloads (canonically: Ledger's Solana app). The Phoenix
  * session minted from `loginWithWalletTransaction` is interchangeable with
  * one minted from `loginWithWalletSignature`; downstream
  * `linkWithCustomJwt` (Privy) continues to work the same way.
  */
  getWalletTransactionChallenge(walletPubkey: string): Promise<WalletTransactionChallengeResponse>;
  loginWithWalletTransaction(walletPubkey: string, signedTransaction: string, nonceId: string): Promise<AuthSession>;
  serviceChallenge(request: ServiceChallengeRequest): Promise<AuthChallengeResponse>;
  loginWithServiceSignature(request: ServiceLoginRequest): Promise<AuthSession>;
  loginWithServiceAccountSigner(signer: PhoenixServiceAccountAuthSigner): Promise<AuthSession>;
  loginWithServiceAccountCredential(credential: PhoenixServiceAccountCredential): Promise<AuthSession>;
  loginWithServiceAccountFromEnv(): Promise<AuthSession | null>;
  refresh(refreshToken: string): Promise<AuthSession>;
  logout(): Promise<void>;
  getJwks(): Promise<JsonWebKeySet>;
}
//#endregion
//#region src/ws/adapters/all-mids/wire.d.ts
interface AllMidsUpdate {
  mids: Record<string, number>;
  slot: bigint;
  slotIndex: number;
}
interface AllMidsMsg extends AllMidsUpdate {
  channel: "allMids";
}
declare const AllMidsUpdateSchema: z.ZodType<AllMidsUpdate>;
declare const AllMidsMsgSchema: z.ZodType<AllMidsMsg>;
//#endregion
//#region src/ws/adapters/all-mids/ports.d.ts
type AllMidsPort = (signal?: AbortSignal) => AsyncIterable<AllMidsUpdate>;
//#endregion
//#region src/ws/adapters/all-mids/adapter.d.ts
type AllMidsAdapter = AllMidsPort;
interface AllMidsAdapterOptions {
  buffer?: number;
}
declare const createAllMidsAdapter: (ws: WsClient, opts?: AllMidsAdapterOptions, strictMode?: boolean) => AllMidsAdapter;
//#endregion
//#region src/ws/adapters/all-mids/plugin.d.ts
declare const createAllMidsPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/candles/wire.d.ts
interface WSCandle {
  time: number;
  low: number;
  high: number;
  open: number;
  close: number;
  markOpen?: number;
  markHigh?: number;
  markLow?: number;
  markClose?: number;
  volume: number;
  volumeQuote?: number;
  tradeCount: number;
}
interface CandleUpdate {
  candle: WSCandle;
  symbol: string;
  timeframe: string;
}
interface CandleMsg {
  channel: "candle";
  candle: WSCandle;
  symbol: string;
  timeframe: string;
}
declare const CandleUpdateSchema: z.ZodType<CandleUpdate>;
declare const CandleMsgSchema: z.ZodType<CandleMsg>;
//#endregion
//#region src/ws/adapters/candles/ports.d.ts
type CandlesPort = (symbol: string, timeframe: string, signal?: AbortSignal) => AsyncIterable<CandleUpdate>;
//#endregion
//#region src/ws/adapters/candles/adapter.d.ts
type CandlesAdapter = CandlesPort;
interface CandlesAdapterOptions {
  buffer?: number;
  timestampUnit?: "s" | "ms";
}
declare const createCandlesAdapter: (ws: WsClient, opts?: CandlesAdapterOptions, strictMode?: boolean) => CandlesAdapter;
//#endregion
//#region src/ws/adapters/candles/plugin.d.ts
declare const createCandlesPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/exchange-status/wire.d.ts
interface ExchangeStatusPayload {
  exchangeStatusBits: number;
  previousExchangeStatusBits: number;
  active: boolean;
  gated: boolean;
  withdrawalsAvailable: boolean;
  authority: string;
  [key: string]: unknown;
}
type ExchangeStatusBase = {
  id: string;
  notificationType: string;
  data: ExchangeStatusPayload;
  isRead: boolean;
  createdAt: string;
  traderId?: number | null;
  readAt?: string | null;
};
type ExchangeStatusUpdate = ExchangeStatusBase;
type ExchangeStatusMsg = ExchangeStatusBase & {
  channel: "exchangeStatus";
};
declare const ExchangeStatusMsgSchema: z.ZodType<ExchangeStatusMsg>;
//#endregion
//#region src/ws/adapters/exchange-status/ports.d.ts
type ExchangeStatusPort = (signal?: AbortSignal) => AsyncIterable<ExchangeStatusUpdate>;
//#endregion
//#region src/ws/adapters/exchange-status/adapter.d.ts
type ExchangeStatusAdapter = ExchangeStatusPort;
interface ExchangeStatusAdapterOptions {
  buffer?: number;
}
declare const createExchangeStatusAdapter: (ws: WsClient, opts?: ExchangeStatusAdapterOptions, strictMode?: boolean) => ExchangeStatusAdapter;
//#endregion
//#region src/ws/adapters/exchange-status/plugin.d.ts
declare const createExchangeStatusPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/fills/wire.d.ts
/**
* Individual fill record from the websocket fills channel.
* Matches the FillRecord type from phoenix-api-types.
*/
interface FillData {
  marketSymbol: string;
  baseQty: string;
  quoteQty: string;
  price: string;
  timestamp: bigint | string | number;
  transactionSignature: string;
  instructionType: string;
}
declare const FillDataSchema: z.ZodType<FillData>;
interface FillUpdate {
  symbol: string;
  fill: FillData & {
    timestampMs: number;
  };
}
declare const FillUpdateSchema: z.ZodType<FillUpdate>;
interface FillsMsg {
  channel: "fills";
  symbol: string;
  fills: FillData[];
}
declare const FillsMsgSchema: z.ZodType<FillsMsg>;
//#endregion
//#region src/ws/adapters/fills/ports.d.ts
type FillsPort = (symbol?: string, signal?: AbortSignal) => AsyncIterable<FillUpdate>;
//#endregion
//#region src/ws/adapters/fills/adapter.d.ts
type FillsAdapter = FillsPort;
interface FillsAdapterOptions {
  buffer?: number;
  timestampUnit?: "s" | "ms";
}
declare const createFillsAdapter: (ws: WsClient, opts?: FillsAdapterOptions, strictMode?: boolean) => FillsAdapter;
//#endregion
//#region src/ws/adapters/fills/plugin.d.ts
declare const createFillsPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/funding-rate/wire.d.ts
interface FundingRateUpdate {
  symbol: string;
  funding: number;
}
interface FundingRateMsg extends FundingRateUpdate {
  channel: "fundingRate";
}
declare const FundingRateUpdateSchema: z.ZodType<FundingRateUpdate>;
declare const FundingRateMsgSchema: z.ZodType<FundingRateMsg>;
//#endregion
//#region src/ws/adapters/funding-rate/ports.d.ts
type FundingRatePort = (symbol: string, signal?: AbortSignal) => AsyncIterable<FundingRateUpdate>;
//#endregion
//#region src/ws/adapters/funding-rate/adapter.d.ts
type FundingRateAdapter = FundingRatePort;
interface FundingRateAdapterOptions {
  buffer?: number;
}
declare const createFundingRateAdapter: (ws: WsClient, opts?: FundingRateAdapterOptions, strictMode?: boolean) => FundingRateAdapter;
//#endregion
//#region src/ws/adapters/funding-rate/plugin.d.ts
declare const createFundingRatePlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/l2-book/wire.d.ts
interface L2BookUpdate {
  market: string;
  ts: number;
  slot: bigint;
  bids: Array<[price: number, size: number]>;
  asks: Array<[price: number, size: number]>;
  bypassExecutionBand?: boolean;
}
type OrderbookUpdate = L2BookUpdate;
declare const L2BookUpdateSchema: z.ZodType<L2BookUpdate>;
declare const OrderbookUpdateSchema: z.ZodType<OrderbookUpdate>;
interface L2BookMsg {
  channel: "l2Book";
  coin: string;
  timestamp: bigint;
  slot: bigint;
  bids: Array<[price: number, size: number]>;
  asks: Array<[price: number, size: number]>;
  bypassExecutionBand?: boolean;
}
declare const L2BookMsgSchema: z.ZodType<L2BookMsg>;
//#endregion
//#region src/ws/adapters/l2-book/ports.d.ts
interface L2BookSubscriptionOptions {
  bypassExecutionBand?: boolean;
}
type L2BookPort = {
  (market: string, signal?: AbortSignal): AsyncIterable<L2BookUpdate>;
  (market: string, options?: L2BookSubscriptionOptions, signal?: AbortSignal): AsyncIterable<L2BookUpdate>;
};
//#endregion
//#region src/ws/adapters/l2-book/adapter.d.ts
type L2BookAdapter = L2BookPort;
interface L2BookAdapterOptions {
  buffer?: number;
  timestampUnit?: "s" | "ms";
}
declare const buildL2BookSubscriptionKey: (coin: string, bypassExecutionBand?: boolean) => string;
declare const createL2BookAdapter: (ws: WsClient, opts?: L2BookAdapterOptions, strictMode?: boolean) => L2BookAdapter;
//#endregion
//#region src/ws/adapters/l2-book/plugin.d.ts
declare const createL2BookPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/mark-price/wire.d.ts
interface MarkPriceUpdate {
  symbol: string;
  slot: bigint;
  slotIndex: number;
  markPrice: number;
}
interface MarkPriceMsg {
  channel: "markPrice";
  symbol: string;
  slot: bigint;
  slotIndex: number;
  markPrice: number;
}
declare const MarkPriceMsgSchema: z.ZodType<MarkPriceMsg>;
//#endregion
//#region src/ws/adapters/mark-price/ports.d.ts
type MarkPricePort = (symbol: string, signal?: AbortSignal) => AsyncIterable<MarkPriceUpdate>;
//#endregion
//#region src/ws/adapters/mark-price/adapter.d.ts
type MarkPriceAdapter = MarkPricePort;
interface MarkPriceAdapterOptions {
  buffer?: number;
}
declare const createMarkPriceAdapter: (ws: WsClient, opts?: MarkPriceAdapterOptions, strictMode?: boolean) => MarkPriceAdapter;
//#endregion
//#region src/ws/adapters/mark-price/plugin.d.ts
declare const createMarkPricePlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/market/wire.d.ts
interface MarketUpdate {
  symbol: string;
  dayNtlVlm: number;
  prevDayPx: number;
  markPx: number;
  midPx?: number | null;
  funding: number;
  openInterest: number;
  oraclePx: number;
}
interface MarketMsg extends MarketUpdate {
  channel: "market";
}
declare const MarketUpdateSchema: z.ZodType<MarketUpdate>;
declare const MarketMsgSchema: z.ZodType<MarketMsg>;
//#endregion
//#region src/ws/adapters/market/ports.d.ts
type MarketPort = (symbol: string, signal?: AbortSignal) => AsyncIterable<MarketUpdate>;
//#endregion
//#region src/ws/adapters/market/adapter.d.ts
type MarketAdapter = MarketPort;
interface MarketAdapterOptions {
  buffer?: number;
}
declare const createMarketAdapter: (ws: WsClient, opts?: MarketAdapterOptions, strictMode?: boolean) => MarketAdapter;
//#endregion
//#region src/ws/adapters/market/plugin.d.ts
declare const createMarketPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/market-stats/wire.d.ts
interface MarketStats {
  timestamp: bigint;
  openInterest: number;
  markPrice: number;
  oraclePrice: number;
  prevDayMarkPrice: number;
  dayVolumeUsd: number;
  dayVolumeBase: number;
  currentFundingRate: number;
  eightHourFundingRate: number;
  annualizedFundingRate: number;
}
interface MarketStatsUpdate {
  symbol: string;
  stats: MarketStats;
}
declare const MarketStatsUpdateSchema: z.ZodType<MarketStatsUpdate>;
interface MarketStatsMsg {
  channel: "marketStats";
  symbol: string;
  timestamp: bigint;
  openInterest: number;
  markPrice: number;
  oraclePrice: number;
  prevDayMarkPrice: number;
  dayVolumeUsd: number;
  dayVolumeBase: number;
  currentFundingRate: number;
  eightHourFundingRate: number;
  annualizedFundingRate: number;
}
declare const MarketStatsMsgSchema: z.ZodType<MarketStatsMsg>;
//#endregion
//#region src/ws/adapters/market-stats/ports.d.ts
type MarketStatsPort = (symbol?: string, signal?: AbortSignal) => AsyncIterable<MarketStatsUpdate>;
//#endregion
//#region src/ws/adapters/market-stats/adapter.d.ts
type MarketStatsAdapter = MarketStatsPort;
interface MarketStatsAdapterOptions {
  buffer?: number;
}
declare const createMarketStatsAdapter: (ws: WsClient, opts?: MarketStatsAdapterOptions, strictMode?: boolean) => MarketStatsAdapter;
//#endregion
//#region src/ws/adapters/market-stats/plugin.d.ts
declare const createMarketStatsPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/notifications/ports.d.ts
type NotificationsSubscriptionParams = {
  userId?: string;
  authority?: string;
};
type NotificationsPort = (params: NotificationsSubscriptionParams, signal?: AbortSignal) => AsyncIterable<NotificationItem>;
//#endregion
//#region src/ws/adapters/notifications/adapter.d.ts
type NotificationsAdapter = NotificationsPort;
interface NotificationsAdapterOptions {
  buffer?: number;
}
declare const createNotificationsAdapter: (ws: WsClient, opts?: NotificationsAdapterOptions, strictMode?: boolean) => NotificationsAdapter;
//#endregion
//#region src/ws/adapters/notifications/plugin.d.ts
declare const createNotificationsPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/notifications/wire.d.ts
type NotificationMsg = {
  channel: "notification";
  payload: NotificationItem;
  authority: string;
  traderPubkey: string;
  traderPdaIndex: number;
};
declare const NotificationMsgSchema: z.ZodType<NotificationMsg>;
type NotificationUpdate = NotificationItem;
//#endregion
//#region src/ws/adapters/orderbook/wire.d.ts
interface OrderbookSnapshotUpdate {
  symbol: string;
  orderbook: L2Orderbook;
  bypassExecutionBand?: boolean;
}
declare const OrderbookSnapshotUpdateSchema: z.ZodType<OrderbookSnapshotUpdate>;
interface OrderbookMsg {
  channel: "orderbook";
  symbol: string;
  orderbook: L2Orderbook;
  bypassExecutionBand?: boolean;
}
declare const OrderbookMsgSchema: z.ZodType<OrderbookMsg>;
//#endregion
//#region src/ws/adapters/orderbook/ports.d.ts
interface OrderbookSubscriptionOptions {
  bypassExecutionBand?: boolean;
}
type OrderbookPort = {
  (symbol: string, signal?: AbortSignal): AsyncIterable<OrderbookSnapshotUpdate>;
  (symbol: string, options?: OrderbookSubscriptionOptions, signal?: AbortSignal): AsyncIterable<OrderbookSnapshotUpdate>;
};
//#endregion
//#region src/ws/adapters/orderbook/adapter.d.ts
type OrderbookAdapter = OrderbookPort;
interface OrderbookAdapterOptions {
  buffer?: number;
}
declare const buildOrderbookSubscriptionKey: (symbol: string, bypassExecutionBand?: boolean) => string;
declare const createOrderbookAdapter: (ws: WsClient, opts?: OrderbookAdapterOptions, strictMode?: boolean) => OrderbookAdapter;
//#endregion
//#region src/ws/adapters/orderbook/plugin.d.ts
declare const createOrderbookPlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/trader-state/wire.d.ts
interface TraderSnapshotMessage {
  authority: string;
  traderPdaIndex: number;
  slot: number | bigint;
  messageType: "snapshot";
  version?: number;
  capabilities?: TraderStateCapabilities;
  makerFeeOverrideMultiplier?: number;
  takerFeeOverrideMultiplier?: number;
  subaccounts?: TraderStateSubaccountSnapshot[];
}
interface TraderStateUpdate {
  authority: string;
  traderPdaIndex: number;
  slot: bigint;
  messageType: "snapshot" | "delta";
  version?: number;
  capabilities?: TraderStateCapabilities;
  makerFeeOverrideMultiplier?: number;
  takerFeeOverrideMultiplier?: number;
  subaccounts: TraderStateSubaccountSnapshot[];
  deltas: TraderStateSubaccountDelta[];
}
declare const TraderStateServerMessageToUpdateSchema: z.ZodType<TraderStateUpdate>;
declare const TraderStateUpdateSchema: z.ZodType<TraderStateUpdate>;
//#endregion
//#region src/ws/adapters/trader-state/ports.d.ts
type TraderStatePort = (authority: string, traderPdaIndex: number, signal?: AbortSignal) => AsyncIterable<TraderStateUpdate>;
//#endregion
//#region src/ws/adapters/trader-state/adapter.d.ts
type TraderStateAdapter = TraderStatePort;
interface TraderStateAdapterOptions {
  buffer?: number;
}
declare const buildTraderStateSubscriptionKey: (authority: string, traderPdaIndex: number) => string;
declare const createTraderStateAdapter: (ws: WsClient, opts?: TraderStateAdapterOptions, strictMode?: boolean) => TraderStateAdapter;
//#endregion
//#region src/ws/adapters/trader-state/plugin.d.ts
declare const createTraderStatePlugin: () => MessageHandlerPlugin;
//#endregion
//#region src/ws/adapters/options.d.ts
interface PublicAdapterOptions {
  allMids?: AllMidsAdapterOptions;
  candles?: CandlesAdapterOptions;
  exchange?: ExchangeAdapterOptions;
  exchangeStatus?: ExchangeStatusAdapterOptions;
  fills?: FillsAdapterOptions;
  fundingRate?: FundingRateAdapterOptions;
  l2Book?: L2BookAdapterOptions;
  markPrice?: MarkPriceAdapterOptions;
  market?: MarketAdapterOptions;
  marketStats?: MarketStatsAdapterOptions;
  notifications?: NotificationsAdapterOptions;
  orderbook?: L2BookAdapterOptions;
  orderbookSnapshot?: OrderbookAdapterOptions;
  traderState?: TraderStateAdapterOptions;
}
//#endregion
//#region src/ws/registerSubscriptions.d.ts
interface CustomSubscriptionDefinition<TRaw, TUpdate, TParams extends unknown[] = []> {
  subscriptionChannel: string;
  messageChannel?: string;
  schema: ZodSchema<TRaw>;
  buildKey: (...params: TParams) => string;
  buildSubParams: (...params: TParams) => Record<string, unknown>;
  getKeyFromMessage: (message: TRaw) => string;
  processMessage: (message: TRaw, params: TParams, context: ProcessMessageContext) => TUpdate | TUpdate[] | null | Promise<TUpdate | TUpdate[] | null>;
  options?: UpdateStreamOptions;
  errorMode?: "console" | "system";
  schemaErrorMessage?: string;
}
type CustomSubscriptionDefinitions = Record<string, CustomSubscriptionDefinition<any, any, any[]>>;
type RegisteredSubscriptionAdapter<TUpdate, TParams extends unknown[] = []> = (...args: [...TParams, AbortSignal?]) => AsyncIterable<TUpdate>;
type RegisteredSubscriptionAdapters<T extends CustomSubscriptionDefinitions> = { [K in keyof T]: T[K] extends CustomSubscriptionDefinition<infer _TRaw, infer TUpdate, infer TParams> ? RegisteredSubscriptionAdapter<TUpdate, TParams> : never };
declare const registerSubscription: <TRaw, TUpdate, TParams extends unknown[]>(ws: WsClient, definition: CustomSubscriptionDefinition<TRaw, TUpdate, TParams>) => RegisteredSubscriptionAdapter<TUpdate, TParams>;
declare const registerSubscriptions: <T extends CustomSubscriptionDefinitions>(ws: WsClient, definitions: T) => RegisteredSubscriptionAdapters<T>;
//#endregion
//#region src/ws/PhoenixWsClient.d.ts
interface PhoenixWsClientConfig extends WsClientOpts {
  adapterOptions?: PublicAdapterOptions;
  strictMode?: boolean;
  sessionManager?: AuthSessionManager;
  refreshFn?: (refreshToken: string) => Promise<AuthSession>;
  sessionControl?: RiseSessionControl;
  authMode?: RiseWsAuthMode;
  onServerError?: WsServerErrorListener;
}
type PhoenixWsTransportClient = Pick<WsClient, "subscribe" | "unsubscribe" | "registerChannel" | "close" | "onServerError">;
interface PhoenixWsFacadeConfig {
  wsClient: PhoenixWsTransportClient;
  adapterOptions?: PublicAdapterOptions;
  strictMode?: boolean;
  ownsWsClient?: boolean;
}
interface PhoenixWsClient {
  wsClient: PhoenixWsTransportClient;
  allMids: ReturnType<typeof createAllMidsAdapter>;
  candles: ReturnType<typeof createCandlesAdapter>;
  exchange: ReturnType<typeof createExchangeAdapter>;
  exchangeStatus: ReturnType<typeof createExchangeStatusAdapter>;
  fills: ReturnType<typeof createFillsAdapter>;
  fundingRate: ReturnType<typeof createFundingRateAdapter>;
  l2Book: ReturnType<typeof createL2BookAdapter>;
  markPrice: ReturnType<typeof createMarkPriceAdapter>;
  market: ReturnType<typeof createMarketAdapter>;
  marketStats: ReturnType<typeof createMarketStatsAdapter>;
  notifications: ReturnType<typeof createNotificationsAdapter>;
  orderbook: ReturnType<typeof createL2BookAdapter>;
  orderbookSnapshot: ReturnType<typeof createOrderbookAdapter>;
  registerSubscription: <TRaw, TUpdate, TParams extends unknown[]>(definition: CustomSubscriptionDefinition<TRaw, TUpdate, TParams>) => RegisteredSubscriptionAdapter<TUpdate, TParams>;
  registerSubscriptions: <T extends CustomSubscriptionDefinitions>(definitions: T) => RegisteredSubscriptionAdapters<T>;
  traderState: ReturnType<typeof createTraderStateAdapter>;
  onServerError: (listener: WsServerErrorListener) => () => void;
  close: () => void;
}
declare const createPhoenixWsFacade: ({
  wsClient,
  adapterOptions,
  strictMode,
  ownsWsClient
}: PhoenixWsFacadeConfig) => PhoenixWsClient;
declare const createPhoenixWsClient: (config: PhoenixWsClientConfig) => PhoenixWsClient;
//#endregion
//#region src/exchange-cache/cache.d.ts
declare const createPhoenixExchangeCache: (config: PhoenixExchangeCacheConfig) => Promise<PhoenixExchangeCache>;
//#endregion
//#region src/exchange-cache/metadata.d.ts
declare const createPhoenixExchangeMetadata: (config: PhoenixExchangeMetadataConfig) => PhoenixExchangeMetadata;
//#endregion
//#region src/exchange-cache/projectedMarket.d.ts
interface PhoenixProjectedMarket {
  symbol: Symbol;
  assetId: number;
  marketStatus: string;
  marketPubkey: string;
  splinePubkey: string;
  commodityMetadata: ExchangeWsCommodityMetadata | null;
  units: MarketUnits;
  fees: MarketFees;
  leverageTiers: readonly MarketLeverageTier[];
  riskFactors: RiskFactors;
  isolatedOnly: boolean;
  priceDecimals: number;
  tickSize: number;
}
type PhoenixProjectedMarketsBySymbol = Record<string, PhoenixProjectedMarket>;
declare const projectPhoenixMarket: (market: ExchangeMarketSnapshot) => PhoenixProjectedMarket;
declare const projectPhoenixMarketsBySymbol: (marketsBySymbol: Readonly<Record<string, ExchangeMarketSnapshot>>) => PhoenixProjectedMarketsBySymbol;
//#endregion
//#region src/exchange-cache/selectors.d.ts
interface ProjectedExchangeMarket {
  market: ExchangeMarketSnapshot;
  units: {
    tickSizeInQuoteLotsPerBaseLot: number;
    baseLotsDecimals: number;
    quoteDecimals: number;
    tickSize: number;
  };
  fees: {
    takerFeeRate: number;
    makerFeeRate: number;
    takerFeeMicro: number;
    makerFeeMicro: number;
  };
  display: {
    priceDecimals: number;
  };
}
interface PhoenixExchangeMarketState {
  symbol: string | null;
  market: ExchangeMarketSnapshot | null;
  metadata: MarketPublicMetadata | null;
  status: ExchangeMarketStatusSummary | null;
  latestChange: ExchangeRelevantChange | null;
  health: ExchangeCacheHealth;
  source: PhoenixExchangeMetadataSourceState;
  lastUpdatedMs: number | null;
}
interface PhoenixExchangeMarketSelection {
  readonly store: StoreApi<PhoenixExchangeMarketState>;
  symbol(): string | null;
  market(): ExchangeMarketSnapshot | null;
  set(symbol: string | null): ExchangeMarketSnapshot | null;
  clear(): void;
  ready(): Promise<ExchangeMarketSnapshot | null>;
  close(): void;
}
declare const projectPhoenixExchangeMarketState: (state: PhoenixExchangeStoreState, symbol: string | null) => PhoenixExchangeMarketState;
declare const selectPhoenixExchangeMarket: (symbol: string) => (state: PhoenixExchangeStoreState) => ExchangeMarketSnapshot | null;
declare const selectPhoenixExchangeMarketStatus: (symbol: string) => (state: PhoenixExchangeStoreState) => ExchangeMarketStatusSummary | null;
declare const selectPhoenixExchangeMarketMetadata: (symbol: string) => (state: PhoenixExchangeStoreState) => MarketPublicMetadata | null;
declare const selectPhoenixExchangeMarketChange: (symbol: string) => (state: PhoenixExchangeStoreState) => ExchangeRelevantChange | null;
declare const selectPhoenixExchangeMarketState: (symbol: string | null) => (state: PhoenixExchangeStoreState) => PhoenixExchangeMarketState;
declare const selectExchangeMarket: (symbol: string) => (state: PhoenixExchangeStoreState) => ExchangeMarketSnapshot | undefined;
declare const selectExchangeMarketStatus: (symbol: string) => (state: PhoenixExchangeStoreState) => ExchangeMarketStatusSummary | undefined;
declare const selectExchangeMarketMetadata: (symbol: string) => (state: PhoenixExchangeStoreState) => MarketPublicMetadata | undefined;
declare const projectExchangeMarket: (market: ExchangeMarketSnapshot, options?: {
  quoteDecimals?: number;
}) => ProjectedExchangeMarket;
declare const createPhoenixExchangeMarketSelection: (exchange: PhoenixExchangeMetadata, initialSymbol?: string | null) => PhoenixExchangeMarketSelection;
//#endregion
//#region src/exchange-cache/store.d.ts
declare class ExchangeCacheSequenceError extends Error {
  readonly expected: bigint | undefined;
  readonly found: bigint;
  constructor(expected: bigint | undefined, found: bigint);
}
declare const createPhoenixExchangeCacheStore: (initialSnapshot?: ExchangeSnapshotView | null) => PhoenixExchangeCacheStore;
//#endregion
//#region src/market-data/types.d.ts
type PhoenixMarketDataHealth = "cold" | "live" | "recovering" | "closed";
interface PhoenixMarketDataStatus {
  health: PhoenixMarketDataHealth;
  isConnected: boolean;
  isLoading: boolean;
  error: Error | null;
}
interface PhoenixMarketDataRow {
  symbol: string;
  timestamp: number | null;
  mid: number | null;
  markPrice: number | null;
  oraclePrice: number | null;
  openInterest: number | null;
  currentFundingRate: number | null;
  eightHourFundingRate: number | null;
  annualizedFundingRate: number | null;
  prevDayMarkPrice: number | null;
  dayVolumeUsd: number | null;
  dayVolumeBase: number | null;
  priceChange24h: number | null;
  priceChange24hPercent: number | null;
  lastMidSlot: bigint | null;
  lastMidSlotIndex: number | null;
  lastMarkPriceSlot: bigint | null;
  lastMarkPriceSlotIndex: number | null;
  lastUpdatedMs: number | null;
}
type PhoenixMarketDataChangedField = "mid" | "markPrice" | "oraclePrice" | "openInterest" | "currentFundingRate" | "eightHourFundingRate" | "annualizedFundingRate" | "prevDayMarkPrice" | "dayVolumeUsd" | "dayVolumeBase" | "priceChange24h" | "priceChange24hPercent" | "timestamp";
interface PhoenixMarketDataChange {
  receivedAtMs: number;
  source: "allMids" | "marketStats" | "markPrice";
  raw: AllMidsUpdate | MarketStatsUpdate | MarkPriceUpdate;
  symbol: string | null;
  slot: bigint | null;
  slotIndex: number | null;
  changedFields: readonly PhoenixMarketDataChangedField[];
  symbolCount: number;
  markPrice: number | null;
  previousMarkPrice: number | null;
  markPriceDelta: number | null;
  oraclePrice: number | null;
  previousOraclePrice: number | null;
  oraclePriceDelta: number | null;
  openInterest: number | null;
  previousOpenInterest: number | null;
  openInterestDelta: number | null;
  currentFundingRate: number | null;
  previousFundingRate: number | null;
  fundingRateDelta: number | null;
  dayVolumeUsd: number | null;
  previousDayVolumeUsd: number | null;
  dayVolumeUsdDelta: number | null;
  mid: number | null;
  previousMid: number | null;
  midDelta: number | null;
}
interface PhoenixMarketDataStoreState {
  status: PhoenixMarketDataStatus;
  symbols: readonly string[];
  marketsBySymbol: Readonly<Record<string, PhoenixMarketDataRow>>;
  latestChange: PhoenixMarketDataChange | null;
  recentChanges: readonly PhoenixMarketDataChange[];
}
type PhoenixMarketDataStore = StoreApi<PhoenixMarketDataStoreState>;
interface PhoenixMarketDataResourceState {
  key: string;
  symbol: string;
  status: PhoenixMarketDataStatus;
  row: PhoenixMarketDataRow | undefined;
}
type PhoenixMarketDataResourceStore = StoreApi<PhoenixMarketDataResourceState>;
interface PhoenixMarketDataConfig {
  exchange?: PhoenixExchangeMetadata;
  allMids?: AllMidsPort;
  marketStats?: MarketStatsPort;
  markPrice?: MarkPricePort;
  resyncBackoffMs?: number;
  onBackgroundError?: (error: unknown) => void;
}
interface PhoenixMarketData {
  readonly store: PhoenixMarketDataStore;
  retain(): () => void;
  ready(): Promise<Readonly<PhoenixMarketDataStoreState>>;
  status(): PhoenixMarketDataStatus;
  snapshot(): Readonly<PhoenixMarketDataStoreState>;
  market(symbol: string): PhoenixMarketDataRow | undefined;
  resource(symbol: string): PhoenixMarketDataResource;
  reconnect(): void;
  close(): void;
}
interface PhoenixMarketDataResource {
  readonly key: string;
  readonly symbol: string;
  readonly store: PhoenixMarketDataResourceStore;
  retain(): () => void;
  ready(): Promise<PhoenixMarketDataRow | undefined>;
  status(): PhoenixMarketDataStatus;
  snapshot(): PhoenixMarketDataRow | undefined;
  reconnect(): void;
  subscribe(listener: (state: PhoenixMarketDataResourceState, previousState: PhoenixMarketDataResourceState) => void): () => void;
  close(): void;
}
//#endregion
//#region src/market-data/manager.d.ts
declare const createPhoenixMarketData: (config: PhoenixMarketDataConfig) => PhoenixMarketData;
//#endregion
//#region src/market-data/selectors.d.ts
interface PhoenixMarketDataSelectionState {
  symbol: string | null;
  row: PhoenixMarketDataRow | null;
  markPrice: number | null;
  midPrice: number | null;
  latestChange: PhoenixMarketDataChange | null;
  status: PhoenixMarketDataStatus;
  lastUpdatedMs: number | null;
}
interface PhoenixMarketDataSelection {
  readonly store: StoreApi<PhoenixMarketDataSelectionState>;
  symbol(): string | null;
  row(): PhoenixMarketDataRow | null;
  set(symbol: string | null): PhoenixMarketDataRow | null;
  clear(): void;
  ready(): Promise<PhoenixMarketDataRow | null>;
  close(): void;
}
declare const projectPhoenixMarketDataSelectionState: (state: PhoenixMarketDataStoreState, symbol: string | null) => PhoenixMarketDataSelectionState;
declare const selectPhoenixMarketDataRow: (symbol: string) => (state: PhoenixMarketDataStoreState) => PhoenixMarketDataRow | null;
declare const selectMarketDataRow: (symbol: string) => (state: PhoenixMarketDataStoreState) => PhoenixMarketDataRow | undefined;
declare const selectPhoenixMarkPrice: (symbol: string) => (state: PhoenixMarketDataStoreState) => number | null;
declare const selectPhoenixMidPrice: (symbol: string) => (state: PhoenixMarketDataStoreState) => number | null;
declare const createPhoenixMarketDataSelection: (marketData: PhoenixMarketData, initialSymbol?: string | null) => PhoenixMarketDataSelection;
//#endregion
//#region src/orderbooks/types.d.ts
type PhoenixOrderbookHealth = "cold" | "bootstrapped" | "live" | "recovering" | "closed";
interface PhoenixOrderbookLevel {
  price: number;
  size: number;
}
interface PhoenixOrderbookRequestOptions {
  bypassExecutionBand?: boolean;
}
interface PhoenixOrderbookRequest extends PhoenixOrderbookRequestOptions {
  symbol: string;
}
type PhoenixOrderbookResourceInput = string | PhoenixOrderbookRequest;
type PhoenixOrderbookLevelTuple = readonly [price: number, size: number] | readonly [price: number, size: number, depth: number];
interface PhoenixOrderbookSnapshot {
  symbol: string;
  bypassExecutionBand: boolean;
  timestamp: number;
  timestampMs: number;
  slot: bigint | null;
  bids: readonly PhoenixOrderbookLevel[];
  asks: readonly PhoenixOrderbookLevel[];
  bestBid: PhoenixOrderbookLevel | null;
  bestAsk: PhoenixOrderbookLevel | null;
  mid: number;
  spread: number;
}
interface PhoenixOrderbookStatus {
  health: PhoenixOrderbookHealth;
  isConnected: boolean;
  isLoading: boolean;
  error: Error | null;
}
interface PhoenixOrderbookStoreState {
  key: string;
  symbol: string;
  bypassExecutionBand: boolean;
  status: PhoenixOrderbookStatus;
  book: PhoenixOrderbookSnapshot | null;
  bids: readonly PhoenixOrderbookLevel[];
  asks: readonly PhoenixOrderbookLevel[];
  bestBid: PhoenixOrderbookLevel | null;
  bestAsk: PhoenixOrderbookLevel | null;
  mid: number | null;
  spread: number | null;
  slot: bigint | null;
  timestamp: number | null;
  timestampMs: number | null;
  lastUpdatedMs: number | null;
}
interface PhoenixOrderbookBootstrapSnapshot {
  symbol: string;
  slot?: number | bigint | null;
  timestamp?: number | null;
  bids: readonly PhoenixOrderbookLevelTuple[];
  asks: readonly PhoenixOrderbookLevelTuple[];
  mid?: number | null;
}
interface PhoenixOrderbookSnapshotApi {
  getOrderbook(symbol: string, options?: PhoenixOrderbookRequestOptions): Promise<PhoenixOrderbookBootstrapSnapshot>;
}
interface PhoenixOrderbookManagerConfig {
  api?: PhoenixOrderbookSnapshotApi;
  l2Book?: L2BookPort;
  resyncBackoffMs?: number;
  onBackgroundError?: (error: unknown) => void;
}
interface PhoenixOrderbookResource {
  readonly key: string;
  readonly symbol: string;
  readonly bypassExecutionBand: boolean;
  readonly store: StoreApi<PhoenixOrderbookStoreState>;
  retain(): () => void;
  ready(): Promise<PhoenixOrderbookSnapshot | null>;
  status(): PhoenixOrderbookStatus;
  snapshot(): PhoenixOrderbookSnapshot | null;
  refresh(): Promise<PhoenixOrderbookSnapshot | null>;
  reconnect(): void;
  subscribe(listener: (state: PhoenixOrderbookStoreState, previousState: PhoenixOrderbookStoreState) => void): () => void;
  close(): void;
}
interface PhoenixOrderbookManager {
  resource(input: PhoenixOrderbookResourceInput, options?: PhoenixOrderbookRequestOptions): PhoenixOrderbookResource;
  prefetch(input: PhoenixOrderbookResourceInput, options?: PhoenixOrderbookRequestOptions): Promise<PhoenixOrderbookResource>;
  peek(input: PhoenixOrderbookResourceInput, options?: PhoenixOrderbookRequestOptions): PhoenixOrderbookResource | undefined;
  clear(input: PhoenixOrderbookResourceInput, options?: PhoenixOrderbookRequestOptions): void;
  close(): void;
}
//#endregion
//#region src/orderbooks/manager.d.ts
declare const createPhoenixOrderbookManager: (config: PhoenixOrderbookManagerConfig) => PhoenixOrderbookManager;
//#endregion
//#region src/orderPackets.d.ts
interface OrderPacketMarketParams {
  tickSize: number | string | bigint;
  baseLotsDecimals: number;
}
interface BuildLimitOrderPacketFromMarketParamsInput {
  side: Side;
  priceUsd: number | string | bigint;
  baseUnits: number | string | bigint;
  selfTradeBehavior?: SelfTradeBehavior;
  matchLimit?: bigint | null;
  clientOrderId?: bigint;
  lastValidSlot?: bigint | null;
  orderFlags?: OrderFlags;
  cancelExisting?: boolean;
}
interface BuildMarketOrderPacketFromMarketParamsInput {
  side: Side;
  baseUnits: number | string | bigint;
  priceLimitUsd?: number | string | bigint | null;
  numQuoteLots?: QuoteLots | null;
  minBaseUnitsToFill?: number | string | bigint;
  minQuoteLotsToFill?: QuoteLots | null;
  selfTradeBehavior?: SelfTradeBehavior;
  matchLimit?: bigint | null;
  clientOrderId?: bigint;
  lastValidSlot?: bigint | null;
  orderFlags?: OrderFlags;
  cancelExisting?: boolean;
}
interface PhoenixOrderPacketBuilders {
  buildLimitOrderPacket: (params: {
    symbol: string;
  } & BuildLimitOrderPacketFromMarketParamsInput) => Promise<LimitOrderPacket>;
  buildMarketOrderPacket: (params: {
    symbol: string;
  } & BuildMarketOrderPacketFromMarketParamsInput) => Promise<ImmediateOrCancelOrderPacket>;
}
declare const priceUsdToTicksWithMarketParams: (priceUsd: number | string | bigint, marketParams: OrderPacketMarketParams) => Ticks;
/**
* Inverse of {@link priceUsdToTicksWithMarketParams}: convert an integer tick
* price back to a human-readable USD price for display/preview. The forward
* conversion floors, so this returns the USD value of the tick boundary itself
* (not the original pre-snap price). Returned as a `number` for display; the
* exact tick value remains the source of truth.
*/
declare const ticksToUsdWithMarketParams: (priceInTicks: number | string | bigint, marketParams: OrderPacketMarketParams) => number;
declare const baseUnitsToBaseLotsWithMarketParams: (baseUnits: number | string | bigint, marketParams: Pick<OrderPacketMarketParams, "baseLotsDecimals">) => BaseLots;
declare const buildLimitOrderPacketFromMarketParams: (params: BuildLimitOrderPacketFromMarketParamsInput, marketParams: OrderPacketMarketParams) => LimitOrderPacket;
declare const buildMarketOrderPacketFromMarketParams: (params: BuildMarketOrderPacketFromMarketParamsInput, marketParams: OrderPacketMarketParams) => ImmediateOrCancelOrderPacket;
//#endregion
//#region src/core/ixBuilders/CreateEscrowRequest/types.d.ts
type EscrowAction = {
  kind: "noop";
} | {
  kind: "cash";
  amount: bigint;
};
interface CreateEscrowRequestParams extends PhoenixInstructionAddressOverrides {
  senderWallet: Authority;
  senderTraderAccount: TraderAddress;
  permissionAccount: Address;
  receiverWallet: Authority;
  receiverTraderAccount: TraderAddress;
  receiverEscrow: Address;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  senderPdaIndex: number;
  senderSubaccountIndex: number;
  receiverPdaIndex: number;
  receiverSubaccountIndex: number;
  actions: EscrowAction[];
  lastValidSlot?: bigint | null;
}
type CreateEscrowRequestIx = InstructionsWithAccountsAndData;
type CreateEscrowRequestAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CreateEscrowRequest/codec.d.ts
type InternalEscrowAction = {
  __kind: "noop";
  _padding0: number[];
  _padding1: number[];
} | {
  __kind: "cash";
  amount: bigint | number;
  _padding0: number[];
};
interface CreateEscrowRequestData {
  senderPdaIndex: number;
  senderSubaccountIndex: number;
  receiverPdaIndex: number;
  receiverSubaccountIndex: number;
  lastValidSlot: bigint | null;
  actions: InternalEscrowAction[];
}
declare const normalizeActions: (actions: EscrowAction[]) => InternalEscrowAction[];
declare const getCreateEscrowRequestParamsEncoder: () => Encoder<CreateEscrowRequestData>;
declare const getCreateEscrowRequestParamsDecoder: () => Decoder<CreateEscrowRequestData>;
declare const getCreateEscrowRequestParamsCodec: () => Codec<CreateEscrowRequestData>;
declare const getCreateEscrowRequestEncoder: () => Encoder<CreateEscrowRequestData>;
declare const getCreateEscrowRequestDecoder: () => Decoder<CreateEscrowRequestData>;
declare const getCreateEscrowRequestCodec: () => Codec<CreateEscrowRequestData>;
//#endregion
//#region src/core/ixBuilders/CreateEscrowRequest/ix.d.ts
declare const buildCreateEscrowRequestIx: (params: CreateEscrowRequestParams) => CreateEscrowRequestIx;
//#endregion
//#region src/core/ixBuilders/CancelAll/codec.d.ts
type CancelAll = Record<string, never>;
declare const getCancelAllEncoder: () => Encoder<void>;
declare const getCancelAllDecoder: () => Decoder<void>;
declare const getCancelAllCodec: () => Codec<void>;
//#endregion
//#region src/core/ixBuilders/CancelAll/types.d.ts
interface CancelAllParams extends PhoenixInstructionAddressOverrides {
  traderWallet: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
}
type CancelAllIx = InstructionsWithAccountsAndData;
type CancelAllAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CancelAll/ix.d.ts
declare const buildCancelAllIx: (params: CancelAllParams) => CancelAllIx;
//#endregion
//#region src/core/ixBuilders/CancelOrdersById/types.d.ts
interface CancelOrdersById {
  orderIds: CancelId[];
}
interface CancelOrdersByIdParams extends CancelOrdersById, PhoenixInstructionAddressOverrides {
  traderWallet: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
}
type CancelOrdersByIdIx = InstructionsWithAccountsAndData;
type CancelOrdersByIdAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CancelOrdersById/codec.d.ts
declare const getCancelOrdersByIdEncoder: () => Encoder<CancelOrdersById>;
declare const getCancelOrdersByIdDecoder: () => Decoder<CancelOrdersById>;
declare const getCancelOrdersByIdCodec: () => Codec<CancelOrdersById>;
//#endregion
//#region src/core/ixBuilders/CancelOrdersById/ix.d.ts
declare const buildCancelOrdersByIdIx: (params: CancelOrdersByIdParams) => CancelOrdersByIdIx;
//#endregion
//#region src/core/ixBuilders/CancelStopLoss/types.d.ts
interface CancelStopLossParams extends PhoenixInstructionAddressOverrides {
  funder: Authority;
  traderWallet: Authority;
  traderAccount: TraderAddress;
  stopLossAccount: Address;
  executionDirection: Direction;
}
interface CancelStopLossData {
  executionDirection: Direction;
}
type CancelStopLossIx = InstructionsWithAccountsAndData;
type CancelStopLossAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CancelStopLoss/codec.d.ts
declare const getCancelStopLossEncoder: () => Encoder<CancelStopLossData>;
declare const getCancelStopLossDecoder: () => Decoder<CancelStopLossData>;
declare const getCancelStopLossCodec: () => Codec<CancelStopLossData>;
//#endregion
//#region src/core/ixBuilders/CancelStopLoss/ix.d.ts
declare const buildCancelStopLossIx: (params: CancelStopLossParams) => CancelStopLossIx;
//#endregion
//#region src/core/ixBuilders/CancelUpTo/types.d.ts
interface CancelUpToParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  side: Side;
  numOrdersToCancel: bigint | null;
  tickLimit: bigint | null;
}
interface CancelUpToInstruction {
  side: Side;
  numOrdersToCancel: bigint | null;
  tickLimit: bigint | null;
}
type CancelUpToIx = InstructionsWithAccountsAndData;
type CancelUpToAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CancelUpTo/codec.d.ts
declare const getCancelUpToInstructionEncoder: () => Encoder<CancelUpToInstruction>;
declare const getCancelUpToInstructionDecoder: () => Decoder<CancelUpToInstruction>;
declare const getCancelUpToInstructionCodec: () => Codec<CancelUpToInstruction>;
declare const getCancelUpToEncoder: () => Encoder<CancelUpToInstruction>;
declare const getCancelUpToDecoder: () => Decoder<CancelUpToInstruction>;
declare const getCancelUpToCodec: () => Codec<CancelUpToInstruction>;
//#endregion
//#region src/core/ixBuilders/CancelUpTo/ix.d.ts
declare const buildCancelUpToIx: (params: CancelUpToParams) => CancelUpToIx;
//#endregion
//#region src/core/ixBuilders/CreateConditionalOrdersAccount/types.d.ts
interface CreateConditionalOrdersAccountParams extends PhoenixInstructionAddressOverrides {
  payer: Authority;
  traderWallet: Authority;
  traderAccount: TraderAddress;
  traderConditionalOrders: Address;
  capacity: number;
}
type CreateConditionalOrdersAccountIx = InstructionsWithAccountsAndData;
type CreateConditionalOrdersAccountAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CreateConditionalOrdersAccount/ix.d.ts
declare const buildCreateConditionalOrdersAccountIx: (params: CreateConditionalOrdersAccountParams) => CreateConditionalOrdersAccountIx;
//#endregion
//#region src/core/ixBuilders/CreateConditionalOrdersAccount/codec.d.ts
declare const getCreateConditionalOrdersAccountEncoder: () => Encoder<number>;
declare const getCreateConditionalOrdersAccountDecoder: () => Decoder<number>;
declare const getCreateConditionalOrdersAccountCodec: () => Codec<number>;
//#endregion
//#region src/core/ixBuilders/DelegateTrader/codec.d.ts
declare const getDelegateTraderEncoder: () => Encoder<void>;
declare const getDelegateTraderDecoder: () => Decoder<void>;
declare const getDelegateTraderCodec: () => Codec<void>;
//#endregion
//#region src/core/ixBuilders/DelegateTrader/types.d.ts
interface DelegateTraderParams extends PhoenixInstructionAddressOverrides {
  traderWallet: Authority;
  traderAccount: TraderAddress;
  newPositionAuthority: Address;
}
type DelegateTraderIx = InstructionsWithAccountsAndData;
type DelegateTraderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/DelegateTrader/ix.d.ts
declare const buildDelegateTraderIx: (params: DelegateTraderParams) => DelegateTraderIx;
//#endregion
//#region src/core/ixBuilders/DepositFunds/codec.d.ts
declare const getDepositFundsEncoder: () => Encoder<bigint>;
declare const getDepositFundsDecoder: () => Decoder<bigint>;
declare const getDepositFundsCodec: () => Codec<bigint>;
//#endregion
//#region src/core/ixBuilders/DepositFunds/types.d.ts
interface DepositFundsParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  mint: MintAddress;
  traderAccount: TraderAddress;
  traderTokenAccount: TokenAccountAddress;
  globalVault: GlobalVaultAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  amount: bigint;
  permissionAccount?: Address;
}
type DepositFundsIx = InstructionsWithAccountsAndData;
type DepositFundsAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/DepositFunds/ix.d.ts
declare const buildDepositFundsIx: (params: DepositFundsParams) => DepositFundsIx;
//#endregion
//#region src/core/ixBuilders/EmberDeposit/codec.d.ts
declare const getEmberDepositEncoder: () => Encoder<bigint>;
declare const getEmberDepositDecoder: () => Decoder<bigint>;
declare const getEmberDepositCodec: () => Codec<bigint>;
//#endregion
//#region src/core/ixBuilders/EmberDeposit/types.d.ts
interface EmberDepositParams {
  owner: Authority;
  inputMint: MintAddress;
  outputMint: MintAddress;
  inputTokenAccount: TokenAccountAddress;
  outputTokenAccount: TokenAccountAddress;
  emberState: EmberStateAddress;
  emberVault: EmberVaultAddress;
  amount: bigint;
}
type EmberDepositIx = InstructionsWithAccountsAndData;
type EmberDepositAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/EmberDeposit/ix.d.ts
/**
* Build Ember Deposit instruction
* This creates the instruction that deposits USDC to the Ember program
* and receives wrapped Phoenix tokens in return
*/
declare const buildEmberDepositIx: (params: EmberDepositParams) => EmberDepositIx;
//#endregion
//#region src/core/ixBuilders/EmberWithdraw/codec.d.ts
/**
* Encoder/Decoder for Ember Withdraw instruction
* Uses Borsh Option<u64> encoding: Some(amount) = [1, ...u64_bytes]
*
* Format: [discriminant (8 bytes), variant (1 byte), amount (8 bytes)] = 17 bytes
*/
declare const getEmberWithdrawEncoder: () => {
  encode: (amount: bigint | null) => Uint8Array;
};
declare const getEmberWithdrawDecoder: () => {
  decode: (bytes: Uint8Array | readonly number[], offset?: number) => bigint | null;
};
declare const getEmberWithdrawCodec: () => {
  encode: (amount: bigint | null) => Uint8Array;
  decode: (bytes: Uint8Array | readonly number[], offset?: number) => bigint | null;
};
//#endregion
//#region src/core/ixBuilders/EmberWithdraw/types.d.ts
interface EmberWithdrawParams {
  owner: Authority;
  inputMint: MintAddress;
  outputMint: MintAddress;
  inputTokenAccount: TokenAccountAddress;
  outputTokenAccount: TokenAccountAddress;
  emberState: EmberStateAddress;
  emberVault: EmberVaultAddress;
  amount: bigint | null;
}
type EmberWithdrawIx = InstructionsWithAccountsAndData;
type EmberWithdrawAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/EmberWithdraw/ix.d.ts
/**
* Build Ember Withdraw instruction
* This creates the instruction that withdraws Phoenix tokens from the Ember program
* and receives USDC in return
*/
declare const buildEmberWithdrawIx: (params: EmberWithdrawParams) => EmberWithdrawIx;
//#endregion
//#region src/core/ixBuilders/PlaceAttachedConditionalOrder/types.d.ts
interface PlaceAttachedConditionalOrderParams extends PhoenixInstructionAddressOverrides, PlaceAttachedConditionalOrderData {
  traderAccount: TraderAddress;
  traderWallet: Authority;
  orderbook: MarketAddress;
  traderConditionalOrders: Address;
  payer: Authority;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
}
type PlaceAttachedConditionalOrderIx = InstructionsWithAccountsAndData;
type PlaceAttachedConditionalOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceAttachedConditionalOrder/ix.d.ts
declare const buildPlaceAttachedConditionalOrderIx: (params: PlaceAttachedConditionalOrderParams) => PlaceAttachedConditionalOrderIx;
//#endregion
//#region src/core/ixBuilders/PlaceAttachedConditionalOrder/codec.d.ts
declare const getPlaceAttachedConditionalOrderEncoder: () => Encoder<PlaceAttachedConditionalOrderData>;
declare const getPlaceAttachedConditionalOrderDecoder: () => Decoder<PlaceAttachedConditionalOrderData>;
declare const getPlaceAttachedConditionalOrderCodec: () => Codec<PlaceAttachedConditionalOrderData>;
//#endregion
//#region src/core/ixBuilders/PlaceLimitOrder/codec.d.ts
declare const getPlaceLimitOrderEncoder: () => Encoder<LimitOrderPacket>;
declare const getPlaceLimitOrderDecoder: () => Decoder<LimitOrderPacket>;
declare const getPlaceLimitOrderCodec: () => Codec<LimitOrderPacket>;
//#endregion
//#region src/core/ixBuilders/PlaceLimitOrder/types.d.ts
interface PlaceLimitOrderParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  orderPacket: LimitOrderPacket;
}
type PlaceLimitOrderIx = InstructionsWithAccountsAndData;
type PlaceLimitOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceLimitOrder/ix.d.ts
declare const buildPlaceLimitOrderIx: (params: PlaceLimitOrderParams) => PlaceLimitOrderIx;
//#endregion
//#region src/core/ixBuilders/PlaceLimitOrderWithConditionals/types.d.ts
interface PlaceLimitOrderWithConditionalsParams extends PhoenixInstructionAddressOverrides, Omit<PlaceLimitOrderWithConditionalsData, "slot"> {
  traderWallet: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  payer: Authority;
  traderConditionalOrders: Address;
  slot?: bigint;
}
type PlaceLimitOrderWithConditionalsIx = InstructionsWithAccountsAndData;
type PlaceLimitOrderWithConditionalsAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceLimitOrderWithConditionals/ix.d.ts
declare const buildPlaceLimitOrderWithConditionalsIx: (params: PlaceLimitOrderWithConditionalsParams) => PlaceLimitOrderWithConditionalsIx;
//#endregion
//#region src/core/ixBuilders/PlaceLimitOrderWithConditionals/codec.d.ts
declare const getPlaceLimitOrderWithConditionalsEncoder: () => Encoder<PlaceLimitOrderWithConditionalsData>;
declare const getPlaceLimitOrderWithConditionalsDecoder: () => Decoder<PlaceLimitOrderWithConditionalsData>;
declare const getPlaceLimitOrderWithConditionalsCodec: () => Codec<PlaceLimitOrderWithConditionalsData>;
//#endregion
//#region src/core/ixBuilders/PlacePositionConditionalOrder/types.d.ts
interface PlacePositionConditionalOrderParams extends PhoenixInstructionAddressOverrides, PlacePositionConditionalOrderData {
  payer: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  traderWallet: Authority;
  traderConditionalOrders: Address;
}
type PlacePositionConditionalOrderIx = InstructionsWithAccountsAndData;
type PlacePositionConditionalOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlacePositionConditionalOrder/ix.d.ts
declare const buildPlacePositionConditionalOrderIx: (params: PlacePositionConditionalOrderParams) => PlacePositionConditionalOrderIx;
//#endregion
//#region src/core/ixBuilders/PlacePositionConditionalOrder/codec.d.ts
declare const getPlacePositionConditionalOrderEncoder: () => Encoder<PlacePositionConditionalOrderData>;
declare const getPlacePositionConditionalOrderDecoder: () => Decoder<PlacePositionConditionalOrderData>;
declare const getPlacePositionConditionalOrderCodec: () => Codec<PlacePositionConditionalOrderData>;
//#endregion
//#region src/core/ixBuilders/PlaceMarketOrder/codec.d.ts
declare const getPlaceMarketOrderEncoder: () => Encoder<ImmediateOrCancelOrderPacket>;
declare const getPlaceMarketOrderDecoder: () => Decoder<ImmediateOrCancelOrderPacket>;
declare const getPlaceMarketOrderCodec: () => Codec<ImmediateOrCancelOrderPacket>;
//#endregion
//#region src/core/ixBuilders/PlaceMarketOrder/types.d.ts
interface PlaceMarketOrderParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  orderPacket: ImmediateOrCancelOrderPacket;
}
type PlaceMarketOrderIx = InstructionsWithAccountsAndData;
type PlaceMarketOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceMarketOrder/ix.d.ts
declare const buildPlaceMarketOrderIx: (params: PlaceMarketOrderParams) => PlaceMarketOrderIx;
//#endregion
//#region src/core/ixBuilders/PlaceMarketOrderDelegated/codec.d.ts
declare const getPlaceMarketOrderDelegatedEncoder: () => Encoder<ImmediateOrCancelOrderPacket>;
declare const getPlaceMarketOrderDelegatedDecoder: () => Decoder<ImmediateOrCancelOrderPacket>;
declare const getPlaceMarketOrderDelegatedCodec: () => Codec<ImmediateOrCancelOrderPacket>;
//#endregion
//#region src/core/ixBuilders/PlaceMarketOrderDelegated/types.d.ts
interface PlaceMarketOrderDelegatedParams extends PhoenixInstructionAddressOverrides {
  traderWallet: Authority;
  permissionAccount: Address;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  orderPacket: ImmediateOrCancelOrderPacket;
}
type PlaceMarketOrderDelegatedIx = InstructionsWithAccountsAndData;
type PlaceMarketOrderDelegatedAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceMarketOrderDelegated/ix.d.ts
declare const buildPlaceMarketOrderDelegatedIx: (params: PlaceMarketOrderDelegatedParams) => PlaceMarketOrderDelegatedIx;
//#endregion
//#region src/core/ixBuilders/PlacePostOnlyOrder/codec.d.ts
declare const getPlacePostOnlyOrderEncoder: () => Encoder<PostOnlyOrderPacket>;
declare const getPlacePostOnlyOrderDecoder: () => Decoder<PostOnlyOrderPacket>;
declare const getPlacePostOnlyOrderCodec: () => Codec<PostOnlyOrderPacket>;
//#endregion
//#region src/core/ixBuilders/PlacePostOnlyOrder/types.d.ts
interface PlacePostOnlyOrderParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  orderPacket: PostOnlyOrderPacket;
}
type PlacePostOnlyOrderIx = InstructionsWithAccountsAndData;
type PlacePostOnlyOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlacePostOnlyOrder/ix.d.ts
declare const buildPlacePostOnlyOrderIx: (params: PlacePostOnlyOrderParams) => PlacePostOnlyOrderIx;
//#endregion
//#region src/core/ixBuilders/PlaceStopLoss/codec.d.ts
interface PlaceStopLossData {
  triggerPrice: bigint;
  executionPrice: bigint;
  tradeSize: bigint;
  tradeSide: Side;
  executionDirection: Direction;
  orderKind: StopLossOrderKind;
}
declare const getPlaceStopLossDataEncoder: () => Encoder<PlaceStopLossData>;
declare const getPlaceStopLossDataDecoder: () => Decoder<PlaceStopLossData>;
declare const getPlaceStopLossEncoder: () => Encoder<PlaceStopLossData>;
declare const getPlaceStopLossDecoder: () => Decoder<PlaceStopLossData>;
declare const getPlaceStopLossCodec: () => Codec<PlaceStopLossData>;
//#endregion
//#region src/core/ixBuilders/PlaceStopLoss/types.d.ts
interface PlaceStopLossParams extends PhoenixInstructionAddressOverrides {
  funder: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  positionAuthority: Authority;
  stopLossAccount: Address;
  triggerPrice: bigint;
  executionPrice: bigint;
  tradeSide: Side;
  executionDirection: Direction;
  orderKind: StopLossOrderKind;
}
type PlaceStopLossIx = InstructionsWithAccountsAndData;
type PlaceStopLossAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceStopLoss/ix.d.ts
declare const buildPlaceStopLossIx: (params: PlaceStopLossParams) => PlaceStopLossIx;
//#endregion
//#region src/core/ixBuilders/RegisterTrader/codec.d.ts
interface RegisterTraderParamsData {
  maxPositions: bigint;
  traderPreferenceBits?: number;
  traderPdaIndex: number;
  subaccountIndex: number;
}
declare const getRegisterTraderParamsEncoder: () => Encoder<RegisterTraderParamsData>;
declare const getRegisterTraderParamsDecoder: () => Decoder<RegisterTraderParamsData>;
declare const getRegisterTraderParamsCodec: () => Codec<RegisterTraderParamsData>;
declare const getRegisterTraderInstructionEncoder: () => Encoder<RegisterTraderParamsData>;
declare const getRegisterTraderInstructionDecoder: () => Decoder<RegisterTraderParamsData>;
declare const getRegisterTraderInstructionCodec: () => Codec<RegisterTraderParamsData>;
//#endregion
//#region src/core/ixBuilders/RegisterTrader/types.d.ts
interface RegisterTraderParams extends PhoenixInstructionAddressOverrides {
  payer: Authority;
  trader: Authority;
  traderAccount: TraderAddress;
  maxPositions: bigint;
  traderPreferenceBits?: number;
  traderPreferences?: readonly TraderPreferenceKind[];
  disableCollateralSweep?: boolean;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
}
type RegisterTraderAccounts = readonly AccountMeta[];
type RegisterTraderIx = InstructionsWithAccountsAndData;
//#endregion
//#region src/core/ixBuilders/RegisterTrader/ix.d.ts
declare const buildRegisterTraderIx: (params: RegisterTraderParams) => RegisterTraderIx;
//#endregion
//#region src/core/ixBuilders/OnboardTraderDelegated/codec.d.ts
declare const getOnboardTraderDelegatedEncoder: () => Encoder<void>;
declare const getOnboardTraderDelegatedDecoder: () => Decoder<void>;
declare const getOnboardTraderDelegatedCodec: () => Codec<void>;
//#endregion
//#region src/core/ixBuilders/OnboardTraderDelegated/types.d.ts
interface OnboardTraderDelegatedParams extends PhoenixInstructionAddressOverrides {
  authority: Authority;
  permissionAccount: Address;
  traderAccount: TraderAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
}
type OnboardTraderDelegatedIx = InstructionsWithAccountsAndData;
type OnboardTraderDelegatedAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/OnboardTraderDelegated/ix.d.ts
declare const buildOnboardTraderDelegatedIx: (params: OnboardTraderDelegatedParams) => OnboardTraderDelegatedIx;
//#endregion
//#region src/core/ixBuilders/SyncParentToChild/codec.d.ts
/**
* Encoder for SyncParentToChild instruction.
* This instruction has no additional data - just the discriminant.
*/
declare const getSyncParentToChildEncoder: () => Encoder<void>;
/**
* Decoder for SyncParentToChild instruction.
* This instruction has no additional data - just the discriminant.
*/
declare const getSyncParentToChildDecoder: () => Decoder<void>;
/**
* Codec for SyncParentToChild instruction.
*/
declare const getSyncParentToChildCodec: () => Codec<void>;
//#endregion
//#region src/core/ixBuilders/SyncParentToChild/types.d.ts
interface SyncParentToChildParams extends PhoenixInstructionAddressOverrides {
  traderWallet: Address;
  parentTraderAccount: TraderAddress;
  childTraderAccount: TraderAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
}
type SyncParentToChildIx = InstructionsWithAccountsAndData;
type SyncParentToChildAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/SyncParentToChild/ix.d.ts
declare const buildSyncParentToChildIx: (params: SyncParentToChildParams) => SyncParentToChildIx;
//#endregion
//#region src/core/ixBuilders/TransferCollateralChildToParent/codec.d.ts
/**
* Encoder for TransferCollateralChildToParent instruction.
* This instruction has no additional data - just the discriminant.
*/
declare const getTransferCollateralChildToParentEncoder: () => Encoder<void>;
/**
* Decoder for TransferCollateralChildToParent instruction.
* This instruction has no additional data - just the discriminant.
*/
declare const getTransferCollateralChildToParentDecoder: () => Decoder<void>;
/**
* Codec for TransferCollateralChildToParent instruction.
*/
declare const getTransferCollateralChildToParentCodec: () => Codec<void>;
//#endregion
//#region src/core/ixBuilders/TransferCollateralChildToParent/types.d.ts
interface TransferCollateralChildToParentParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  childTraderAccount: TraderAddress;
  parentTraderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
}
type TransferCollateralChildToParentIx = InstructionsWithAccountsAndData;
type TransferCollateralChildToParentAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/TransferCollateralChildToParent/ix.d.ts
declare const buildTransferCollateralChildToParentIx: (params: TransferCollateralChildToParentParams) => TransferCollateralChildToParentIx;
//#endregion
//#region src/core/ixBuilders/TransferCollateral/codec.d.ts
declare const getTransferCollateralEncoder: () => Encoder<bigint>;
declare const getTransferCollateralDecoder: () => Decoder<bigint>;
declare const getTransferCollateralCodec: () => Codec<bigint>;
//#endregion
//#region src/core/ixBuilders/TransferCollateral/types.d.ts
interface TransferCollateralParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  srcTraderAccount: TraderAddress;
  dstTraderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  permissionAccount?: Address;
  amount: bigint;
}
type TransferCollateralIx = InstructionsWithAccountsAndData;
type TransferCollateralAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/TransferCollateral/ix.d.ts
declare const buildTransferCollateralIx: (params: TransferCollateralParams) => TransferCollateralIx;
//#endregion
//#region src/core/ixBuilders/UncrossCrank/types.d.ts
interface UncrossCrankParams extends PhoenixInstructionAddressOverrides {
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  matchLimit: bigint;
}
interface UncrossCrankInstruction {
  matchLimit: bigint;
}
type UncrossCrankIx = InstructionsWithAccountsAndData;
type UncrossCrankAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/UncrossCrank/codec.d.ts
declare const getUncrossCrankInstructionEncoder: () => Encoder<UncrossCrankInstruction>;
declare const getUncrossCrankInstructionDecoder: () => Decoder<UncrossCrankInstruction>;
declare const getUncrossCrankInstructionCodec: () => Codec<UncrossCrankInstruction>;
declare const getUncrossCrankEncoder: () => Encoder<UncrossCrankInstruction>;
declare const getUncrossCrankDecoder: () => Decoder<UncrossCrankInstruction>;
declare const getUncrossCrankCodec: () => Codec<UncrossCrankInstruction>;
//#endregion
//#region src/core/ixBuilders/UncrossCrank/ix.d.ts
declare const buildUncrossCrankIx: (params: UncrossCrankParams) => UncrossCrankIx;
//#endregion
//#region src/core/ixBuilders/WithdrawFunds/codec.d.ts
declare const getWithdrawFundsEncoder: () => Encoder<bigint>;
declare const getWithdrawFundsDecoder: () => Decoder<bigint>;
declare const getWithdrawFundsCodec: () => Codec<bigint>;
//#endregion
//#region src/core/ixBuilders/WithdrawFunds/types.d.ts
interface WithdrawFundsParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  mint: MintAddress;
  perpAssetMap: PerpAssetMapAddress;
  destinationTokenAccount: TokenAccountAddress;
  globalVault: GlobalVaultAddress;
  withdrawQueue: WithdrawQueueAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  amount: bigint;
}
type WithdrawFundsIx = InstructionsWithAccountsAndData;
type WithdrawFundsAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/WithdrawFunds/ix.d.ts
declare const buildWithdrawFundsIx: (params: WithdrawFundsParams) => WithdrawFundsIx;
//#endregion
//#region src/hawkeye.d.ts
declare const HAWKEYE_PROGRAM_ADDRESS: Address;
declare const HAWKEYE_SIMULATION_FEE_PAYER: Address;
declare const HAWKEYE_SIMULATION_COMPUTE_UNIT_LIMIT: number;
declare const HAWKEYE_RETURN_VERSION: number;
type HawkeyeViewInstructionDiscriminators = {
  readonly margin: "global:view_margin";
  readonly asset: "global:view_margin_for_asset";
  readonly liquidation: "global:view_liquidation_price";
  readonly bbo: "global:view_bbo";
  readonly funding: "global:view_funding";
};
declare const HAWKEYE_VIEW_INSTRUCTIONS: HawkeyeViewInstructionDiscriminators;
type DiscriminantMap$1 = Record<string, Uint8Array>;
declare const HAWKEYE_DISCRIMINANTS: DiscriminantMap$1;
type HawkeyeReturnLabels = {
  readonly margin: "view_margin";
  readonly asset: "view_margin_for_asset";
  readonly liquidation: "view_liquidation_price";
  readonly bbo: "view_bbo";
  readonly funding: "view_funding";
};
declare const HAWKEYE_RETURN_LABELS: HawkeyeReturnLabels;
type HawkeyeViewKind = keyof typeof HAWKEYE_VIEW_INSTRUCTIONS;
declare const HAWKEYE_BBO_HAS_BID: number;
declare const HAWKEYE_BBO_HAS_ASK: number;
declare const HAWKEYE_FUNDING_HAS_ACCUMULATED: number;
declare const HAWKEYE_FUNDING_HAS_UNSETTLED: number;
declare const RISK_STATES: readonly ["healthy", "unhealthy", "underwater", "zero_collateral_no_positions"];
declare const RISK_TIERS: readonly ["safe", "at_risk", "cancellable", "liquidatable", "backstop_liquidatable", "high_risk"];
declare const LIQUIDATION_STATUSES: readonly ["no_position", "found", "already_liquidatable", "no_price_in_bounds"];
declare const SIDES: readonly ["flat", "long", "short"];
type HawkeyeCodeLabel<TLabel extends string = string> = {
  code: number;
  label: TLabel | "unknown";
};
type HawkeyeMagic = {
  decimal: string;
  hex: string;
};
type HawkeyeMarginReturn = {
  kind: typeof HAWKEYE_RETURN_LABELS.margin;
  magic: HawkeyeMagic;
  version: number;
  positionCount: number;
  riskState: HawkeyeCodeLabel<(typeof RISK_STATES)[number]>;
  riskTier: HawkeyeCodeLabel<(typeof RISK_TIERS)[number]>;
  isLiquidatable: boolean;
  collateralQuoteLots: bigint;
  effectiveCollateralQuoteLots: bigint;
  freeCollateralQuoteLots: bigint;
  withdrawableCollateralQuoteLots: bigint;
  initialMarginQuoteLots: bigint;
  maintenanceMarginQuoteLots: bigint;
  cancelMarginQuoteLots: bigint;
  backstopMarginQuoteLots: bigint;
  highRiskMarginQuoteLots: bigint;
  unrealizedPnlQuoteLots: bigint;
  discountedUnrealizedPnlQuoteLots: bigint;
  unsettledFundingQuoteLots: bigint;
};
type HawkeyeAssetReturn = {
  kind: typeof HAWKEYE_RETURN_LABELS.asset;
  magic: HawkeyeMagic;
  assetId: number;
  version: number;
  hasPositionOrOrders: boolean;
  riskState: HawkeyeCodeLabel<(typeof RISK_STATES)[number]>;
  riskTier: HawkeyeCodeLabel<(typeof RISK_TIERS)[number]>;
  baseLots: bigint;
  virtualQuoteLots: bigint;
  markPriceTicks: bigint;
  entryPriceQuoteLotsPerBaseLot: bigint;
  positionValueQuoteLots: bigint;
  unrealizedPnlQuoteLots: bigint;
  discountedUnrealizedPnlQuoteLots: bigint;
  unsettledFundingQuoteLots: bigint;
  initialMarginQuoteLots: bigint;
  maintenanceMarginQuoteLots: bigint;
  cancelMarginQuoteLots: bigint;
  backstopMarginQuoteLots: bigint;
  highRiskMarginQuoteLots: bigint;
};
type HawkeyeLiquidationPriceReturn = {
  kind: typeof HAWKEYE_RETURN_LABELS.liquidation;
  magic: HawkeyeMagic;
  assetId: number;
  version: number;
  status: HawkeyeCodeLabel<(typeof LIQUIDATION_STATUSES)[number]>;
  side: HawkeyeCodeLabel<(typeof SIDES)[number]>;
  liquidationPriceTicks: bigint;
  markPriceTicks: bigint;
  entryPriceQuoteLotsPerBaseLot: bigint;
  effectiveCollateralQuoteLots: bigint;
  maintenanceMarginQuoteLots: bigint;
};
type HawkeyeBboReturn = {
  kind: typeof HAWKEYE_RETURN_LABELS.bbo;
  magic: HawkeyeMagic;
  version: number;
  flags: number;
  bestBidTicks: bigint | null;
  bestAskTicks: bigint | null;
  markPriceTicks: bigint;
  indexPriceTicks: bigint;
  markPriceLastUpdatedSlot: bigint;
  indexPriceLastUpdatedSlot: bigint;
};
type HawkeyeFundingReturn = {
  kind: typeof HAWKEYE_RETURN_LABELS.funding;
  magic: HawkeyeMagic;
  assetId: number;
  version: number;
  flags: number;
  totalAccumulatedFundingQuoteLots: bigint | null;
  totalUnsettledFundingQuoteLots: bigint | null;
  currentFundingRateMicroBps: bigint;
  projected1hFundingRateMicroBps: bigint;
};
type HawkeyeReturnData = HawkeyeMarginReturn | HawkeyeAssetReturn | HawkeyeLiquidationPriceReturn | HawkeyeBboReturn | HawkeyeFundingReturn;
type HawkeyeBaseAccounts = {
  phoenixProgramAddress: PhoenixProgramAddress;
  globalConfigurationAddress: GlobalConfigurationAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  perpAssetMap: PerpAssetMapAddress;
};
type HawkeyeTraderViewAccounts = HawkeyeBaseAccounts & {
  traderAccount: TraderAddress;
};
type HawkeyeBboViewAccounts = HawkeyeBaseAccounts & {
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
};
type HawkeyeIx = InstructionsWithAccountsAndData;
declare const buildHawkeyeViewMarginIx: (params: HawkeyeTraderViewAccounts) => HawkeyeIx;
declare const buildHawkeyeViewMarginForAssetIx: (params: HawkeyeTraderViewAccounts & {
  assetId: number;
}) => HawkeyeIx;
declare const buildHawkeyeViewLiquidationPriceIx: (params: HawkeyeTraderViewAccounts & {
  assetId: number;
}) => HawkeyeIx;
declare const buildHawkeyeViewFundingIx: (params: HawkeyeTraderViewAccounts & {
  assetId: number;
}) => HawkeyeIx;
declare const buildHawkeyeViewBboIx: (params: HawkeyeBboViewAccounts) => HawkeyeIx;
declare const buildSetComputeUnitLimitIx: (units?: number) => Instruction;
declare const encodeHawkeyeSimulationTransaction: (params: {
  instruction: Instruction;
  blockhash: Blockhash;
  lastValidBlockHeight: bigint;
  feePayer?: Address;
  computeUnitLimit?: number;
}) => string;
declare const decodeHawkeyeReturnData: (bytes: Uint8Array) => HawkeyeReturnData;
//#endregion
//#region src/conditionalOrders.d.ts
declare const TP_SL_MAX_SLIPPAGE_BPS = 1e3;
type TriggerOrderParamsInput = {
  triggerDirection: Direction;
  tradeSide: Side;
  orderKind?: StopLossOrderKind;
  triggerPrice: Ticks;
  executionPrice?: Ticks | null;
  slippageBps?: number | null;
};
type TakeProfitStopLossTriggerOrdersInput = {
  primarySide: Side;
  takeProfitPrice?: Ticks | null;
  stopLossPrice?: Ticks | null;
  slippageBps?: number | null;
};
type TakeProfitStopLossTriggerOrders = {
  greaterTriggerOrder: TriggerOrderParams | null;
  lessTriggerOrder: TriggerOrderParams | null;
};
declare const executionPriceFromSlippageBps: (triggerPrice: Ticks, tradeSide: Side, slippageBps: number) => Ticks;
declare const buildTriggerOrderParams: (params: TriggerOrderParamsInput) => TriggerOrderParams;
declare const normalizeTriggerOrderParams: (params: TriggerOrderParamsInput | null | undefined) => TriggerOrderParams | null;
declare const buildTakeProfitStopLossTriggerOrders: (params: TakeProfitStopLossTriggerOrdersInput) => TakeProfitStopLossTriggerOrders;
//#endregion
//#region src/ixs/types.d.ts
interface ResolvedPlaceOrderContext {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    perpAssetMap: PerpAssetMapAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  market: {
    marketAddress: MarketAddress;
    splineCollection: SplineCollectionAddress;
  };
  trader: {
    authority: Authority;
    funder?: Authority;
    positionAuthority?: Authority;
    traderAccount: TraderAddress;
  };
}
interface BuildPlaceLimitOrderIxResolvedInput extends ResolvedPlaceOrderContext {
  orderPacket: LimitOrderPacket;
}
interface BuildPlaceMarketOrderIxResolvedInput extends ResolvedPlaceOrderContext {
  orderPacket: ImmediateOrCancelOrderPacket;
}
interface BuildPlaceMarketOrderDelegatedIxResolvedInput extends ResolvedPlaceOrderContext {
  orderPacket: ImmediateOrCancelOrderPacket;
  traderWallet?: Authority;
  permissionAccount?: Address;
}
interface BuildPlaceMultiLimitOrderIxResolvedInput extends ResolvedPlaceOrderContext {
  multipleOrderPacket: MultipleOrderPacket;
}
interface BuildPlacePostOnlyOrderIxResolvedInput extends ResolvedPlaceOrderContext {
  orderPacket: PostOnlyOrderPacket;
}
type BuildCancelAllIxResolvedInput = ResolvedPlaceOrderContext;
interface BuildCancelOrdersByIdIxResolvedInput extends ResolvedPlaceOrderContext {
  orderIds: CancelId[];
}
interface BuildCancelUpToIxResolvedInput extends ResolvedPlaceOrderContext {
  side: Side;
  numOrdersToCancel?: bigint | number | null;
  tickLimit?: bigint | null;
}
interface BuildUncrossCrankIxResolvedInput {
  exchange: ResolvedPlaceOrderContext["exchange"];
  market: ResolvedPlaceOrderContext["market"];
  matchLimit?: bigint | number;
}
interface BuildPlaceStopLossIxResolvedInput extends ResolvedPlaceOrderContext {
  stopLossAccount: Address;
  triggerPrice: bigint;
  executionPrice: bigint;
  tradeSide: Side;
  executionDirection: Direction;
  orderKind: StopLossOrderKind;
}
interface ClientPlaceOrderInput<TPacket> {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: TPacket;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientPlaceMarketOrderDelegatedInput extends ClientPlaceOrderInput<ImmediateOrCancelOrderPacket> {
  traderWallet?: Authority;
  permissionAccount?: Address;
}
interface ClientCancelAllInput {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
type ClientCancelOrdersByIdOrder = {
  priceInTicks: Ticks | bigint | number | string;
  price?: never;
  orderSequenceNumber: string | number | bigint;
} | {
  /** @deprecated Prefer priceInTicks when cancelling an order from trader state. */price: number | bigint;
  priceInTicks?: never;
  orderSequenceNumber: string | number | bigint;
};
interface ClientCancelOrdersByIdInput extends ClientCancelAllInput {
  orders: ClientCancelOrdersByIdOrder[];
}
interface ClientCancelUpToInput extends ClientCancelAllInput {
  side: Side;
  numOrdersToCancel?: bigint | number | null;
  tickLimit?: bigint | null;
}
interface ClientUncrossCrankInput {
  symbol: Symbol;
  matchLimit?: bigint | number;
}
interface ClientCancelStopLossInput {
  authority: Authority;
  funder?: Authority;
  symbol: Symbol;
  executionDirection: Direction;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientCreateEscrowRequestInput {
  senderAuthority: Authority;
  receiverAuthority: Authority;
  actions: EscrowAction[];
  senderPdaIndex?: number;
  senderSubaccountIndex?: number;
  receiverPdaIndex?: number;
  receiverSubaccountIndex?: number;
  lastValidSlot?: bigint | null;
}
interface ClientDelegateTraderInput {
  traderWallet: Authority;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  newPositionAuthority: Address;
}
interface ClientOnboardTraderDelegatedInput {
  /** Delegated onboarder signer. */
  authority: Authority;
  /** Trader authority whose trader account will be onboarded. */
  traderAuthority: Authority;
  permissionAccount: Address;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientCreateConditionalOrdersAccountInput {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  capacity?: number;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientDepositInput {
  authority: Authority;
  amount: bigint;
  feePayer?: Authority;
  permissionAddress?: Address;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientWithdrawInput {
  authority: Authority;
  amount: bigint;
  feePayer?: Authority;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientTransferCollateralInput {
  authority: Authority;
  positionAuthority?: Authority;
  permissionAddress?: Address;
  traderPdaIndex: number;
  srcSubaccountIndex: number;
  dstSubaccountIndex: number;
  amount: bigint;
}
interface ClientTransferCollateralChildToParentInput {
  authority: Authority;
  positionAuthority?: Authority;
  traderPdaIndex: number;
  childSubaccountIndex: number;
}
interface ClientPlaceStopLossInput {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  triggerPrice: bigint;
  executionPrice?: bigint;
  slippageBps?: number | null;
  tradeSide: Side;
  executionDirection: Direction;
  orderKind: StopLossOrderKind;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientPlacePositionConditionalOrderInput {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  greaterTriggerOrder?: TriggerOrderParamsInput | null;
  lessTriggerOrder?: TriggerOrderParamsInput | null;
  sizeBaseLots?: BaseLots | null;
  sizePercent?: number | null;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientPlaceAttachedConditionalOrderInput {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  orderId: FIFOOrderId;
  greaterTriggerOrder?: TriggerOrderParamsInput | null;
  lessTriggerOrder?: TriggerOrderParamsInput | null;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
interface ClientPlaceLimitOrderWithConditionalsInput {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  orderPacket: ConditionalOrderPacket;
  slot?: bigint;
  greaterTriggerOrder?: TriggerOrderParamsInput | null;
  lessTriggerOrder?: TriggerOrderParamsInput | null;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}
type ClientHawkeyeTraderInput = {
  authority: Authority;
  traderAccount?: never;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
} | {
  authority?: never;
  traderAccount: TraderAddress;
  traderPdaIndex?: never;
  traderSubaccountIndex?: never;
};
type ClientHawkeyeTraderAssetInput = ClientHawkeyeTraderInput & {
  assetId?: number;
  symbol?: Symbol;
};
interface ClientHawkeyeBboInput {
  symbol: Symbol;
}
interface BaseBuildRegisterTraderParams {
  authority: Authority;
  marginType: MarginType;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  traderPreferenceBits?: number;
  traderPreferences?: readonly TraderPreferenceKind[];
  disableCollateralSweep?: boolean;
}
type SponsoredBuildRegisterTraderParams = BaseBuildRegisterTraderParams & {
  userId?: string;
  userPubkey?: Authority;
  feePayer: Authority;
  sponsorshipToken: string;
};
interface NonSponsoredBuildRegisterTraderParams extends BaseBuildRegisterTraderParams {
  feePayer?: null;
}
type BuildRegisterTraderParams = SponsoredBuildRegisterTraderParams | NonSponsoredBuildRegisterTraderParams;
interface ClientSyncParentToChildInput {
  traderWallet: Authority;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
}
interface ResolvedCancelStopLossIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
  };
  trader: {
    authority: Authority;
    funder?: Authority;
    traderAccount: TraderAddress;
    stopLossAccount: Address;
  };
  executionDirection: Direction;
}
interface ResolvedCreateEscrowRequestIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    perpAssetMap: PerpAssetMapAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  sender: {
    authority: Authority;
    traderAccount: TraderAddress;
    traderPdaIndex: number;
    traderSubaccountIndex: number;
  };
  receiver: {
    authority: Authority;
    traderAccount: TraderAddress;
    escrowAddress: Address;
    permissionAddress: Address;
    traderPdaIndex: number;
    traderSubaccountIndex: number;
  };
  actions: EscrowAction[];
  lastValidSlot?: bigint | null;
}
interface ResolvedDelegateTraderIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress?: LogAuthorityAddress;
    globalConfigurationAddress?: GlobalConfigurationAddress;
  };
  trader: {
    authority: Authority;
    traderAccount: TraderAddress;
  };
  newPositionAuthority: Address;
}
interface ResolvedRegisterTraderIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
  };
  trader: {
    payer: Authority;
    authority: Authority;
    traderAccount: TraderAddress;
  };
  maxPositions: bigint;
  traderPreferenceBits?: number;
  traderPreferences?: readonly TraderPreferenceKind[];
  disableCollateralSweep?: boolean;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
}
interface ResolvedOnboardTraderDelegatedIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  trader: {
    authority: Authority;
    permissionAccount: Address;
    traderAccount: TraderAddress;
  };
}
interface ResolvedSyncParentToChildIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
  };
  trader: {
    authority: Authority;
    parentTraderAccount: TraderAddress;
    childTraderAccount: TraderAddress;
  };
}
interface ResolvedDepositFundsIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    canonicalMint: MintAddress;
    globalVault: GlobalVaultAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  trader: {
    authority: Authority;
    traderAccount: TraderAddress;
    traderTokenAccount: TokenAccountAddress;
    permissionAddress?: Address;
  };
  amount: bigint;
}
interface ResolvedWithdrawFundsIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    canonicalMint: MintAddress;
    perpAssetMap: PerpAssetMapAddress;
    globalVault: GlobalVaultAddress;
    withdrawQueue: WithdrawQueueAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  trader: {
    authority: Authority;
    traderAccount: TraderAddress;
    destinationTokenAccount: TokenAccountAddress;
  };
  amount: bigint;
}
interface ResolvedTransferCollateralIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    perpAssetMap: PerpAssetMapAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  trader: {
    authority: Authority;
    positionAuthority?: Authority;
    permissionAddress?: Address;
    srcTraderAccount: TraderAddress;
    dstTraderAccount: TraderAddress;
  };
  amount: bigint;
}
interface ResolvedTransferCollateralChildToParentIxInput {
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    perpAssetMap: PerpAssetMapAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
  };
  trader: {
    authority: Authority;
    positionAuthority?: Authority;
    childTraderAccount: TraderAddress;
    parentTraderAccount: TraderAddress;
  };
}
interface ResolvedEmberDepositIxInput {
  exchange: {
    usdcMint: MintAddress;
    canonicalMint: MintAddress;
    emberState: EmberStateAddress;
    emberVault: EmberVaultAddress;
  };
  trader: {
    authority: Authority;
    usdcTokenAccount: TokenAccountAddress;
    phoenixTokenAccount: TokenAccountAddress;
  };
  amount: bigint;
}
interface ResolvedEmberWithdrawIxInput {
  exchange: {
    usdcMint: MintAddress;
    canonicalMint: MintAddress;
    emberState: EmberStateAddress;
    emberVault: EmberVaultAddress;
  };
  trader: {
    authority: Authority;
    usdcTokenAccount: TokenAccountAddress;
    phoenixTokenAccount: TokenAccountAddress;
  };
  amount: bigint | null;
}
interface BuildDepositIxsResolvedInput {
  feePayer?: Authority;
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    canonicalMint: MintAddress;
    usdcMint: MintAddress;
    globalVault: GlobalVaultAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
    emberState: EmberStateAddress;
    emberVault: EmberVaultAddress;
  };
  trader: {
    authority: Authority;
    traderAccount: TraderAddress;
    usdcTokenAccount: TokenAccountAddress;
    phoenixTokenAccount: TokenAccountAddress;
  };
  amount: bigint;
}
interface BuildWithdrawIxsResolvedInput {
  feePayer?: Authority;
  exchange: {
    phoenixProgramAddress: PhoenixProgramAddress;
    logAuthorityAddress: LogAuthorityAddress;
    globalConfigurationAddress: GlobalConfigurationAddress;
    canonicalMint: MintAddress;
    usdcMint: MintAddress;
    perpAssetMap: PerpAssetMapAddress;
    globalVault: GlobalVaultAddress;
    withdrawQueue: WithdrawQueueAddress;
    globalTraderIndex: GlobalTraderIndexAddressArray;
    activeTraderBuffer: ActiveTraderBufferAddressArray;
    emberState: EmberStateAddress;
    emberVault: EmberVaultAddress;
  };
  trader: {
    authority: Authority;
    traderAccount: TraderAddress;
    usdcTokenAccount: TokenAccountAddress;
    phoenixTokenAccount: TokenAccountAddress;
  };
  amount: bigint;
}
interface DepositIxsResult {
  instructions: InstructionsWithAccountsAndData[];
  named: {
    createPhoenixAta: InstructionsWithAccountsAndData;
    emberDeposit: EmberDepositIx;
    depositFunds: DepositFundsIx;
  };
}
interface WithdrawIxsResult {
  instructions: InstructionsWithAccountsAndData[];
  named: {
    createPhoenixAta: InstructionsWithAccountsAndData;
    approveToken: InstructionsWithAccountsAndData;
    createUsdcAta: InstructionsWithAccountsAndData;
    withdrawFunds: WithdrawFundsIx;
    emberWithdraw: EmberWithdrawIx;
  };
}
interface PhoenixIxClient {
  orderPackets: PhoenixOrderPacketBuilders;
  buildCancelAll(params: ClientCancelAllInput): Promise<CancelAllIx>;
  buildCancelOrdersById(params: ClientCancelOrdersByIdInput): Promise<CancelOrdersByIdIx>;
  buildCancelUpTo(params: ClientCancelUpToInput): Promise<CancelUpToIx>;
  buildUncrossCrank(params: ClientUncrossCrankInput): Promise<UncrossCrankIx>;
  buildCancelStopLoss(params: ClientCancelStopLossInput): Promise<CancelStopLossIx>;
  buildCreateConditionalOrdersAccount(params: ClientCreateConditionalOrdersAccountInput): Promise<CreateConditionalOrdersAccountIx>;
  buildCreateEscrowRequest(params: ClientCreateEscrowRequestInput): Promise<CreateEscrowRequestIx>;
  buildDelegateTrader(params: ClientDelegateTraderInput): Promise<DelegateTraderIx>;
  buildOnboardTraderDelegated(params: ClientOnboardTraderDelegatedInput): Promise<OnboardTraderDelegatedIx>;
  buildPlaceLimitOrder(params: ClientPlaceOrderInput<LimitOrderPacket>): Promise<PlaceLimitOrderIx>;
  buildPlaceMarketOrder(params: ClientPlaceOrderInput<ImmediateOrCancelOrderPacket>): Promise<PlaceMarketOrderIx>;
  buildPlaceMarketOrderDelegated(params: ClientPlaceMarketOrderDelegatedInput): Promise<PlaceMarketOrderDelegatedIx>;
  buildPlacePositionConditionalOrder(params: ClientPlacePositionConditionalOrderInput): Promise<PlacePositionConditionalOrderIx>;
  buildPlaceAttachedConditionalOrder(params: ClientPlaceAttachedConditionalOrderInput): Promise<PlaceAttachedConditionalOrderIx>;
  buildPlaceLimitOrderWithConditionals(params: ClientPlaceLimitOrderWithConditionalsInput): Promise<PlaceLimitOrderWithConditionalsIx>;
  buildPlacePostOnlyOrder(params: ClientPlaceOrderInput<PostOnlyOrderPacket>): Promise<PlacePostOnlyOrderIx>;
  placeLimitOrder(params: ClientPlaceOrderInput<LimitOrderPacket>): Promise<PlaceLimitOrderIx>;
  placeMarketOrder(params: ClientPlaceOrderInput<ImmediateOrCancelOrderPacket>): Promise<PlaceMarketOrderIx>;
  placeMarketOrderDelegated(params: ClientPlaceMarketOrderDelegatedInput): Promise<PlaceMarketOrderDelegatedIx>;
  placePositionConditionalOrder(params: ClientPlacePositionConditionalOrderInput): Promise<PlacePositionConditionalOrderIx>;
  placePostOnlyOrder(params: ClientPlaceOrderInput<PostOnlyOrderPacket>): Promise<PlacePostOnlyOrderIx>;
  buildDepositFunds(params: ClientDepositInput): Promise<DepositFundsIx>;
  buildWithdrawFunds(params: ClientWithdrawInput): Promise<WithdrawFundsIx>;
  buildTransferCollateral(params: ClientTransferCollateralInput): Promise<TransferCollateralIx>;
  buildTransferCollateralChildToParent(params: ClientTransferCollateralChildToParentInput): Promise<TransferCollateralChildToParentIx>;
  buildEmberDeposit(params: ClientDepositInput): Promise<EmberDepositIx>;
  buildEmberWithdraw(params: ClientWithdrawInput): Promise<EmberWithdrawIx>;
  buildPlaceStopLoss(params: ClientPlaceStopLossInput): Promise<PlaceStopLossIx>;
  buildRegisterTrader(params: BuildRegisterTraderParams): Promise<RegisterTraderIx>;
  buildSyncParentToChild(params: ClientSyncParentToChildInput): Promise<SyncParentToChildIx>;
  buildDepositIxs(params: ClientDepositInput): Promise<DepositIxsResult>;
  buildWithdrawIxs(params: ClientWithdrawInput): Promise<WithdrawIxsResult>;
  buildHawkeyeViewMargin(params: ClientHawkeyeTraderInput): Promise<HawkeyeIx>;
  buildHawkeyeViewMarginForAsset(params: ClientHawkeyeTraderAssetInput): Promise<HawkeyeIx>;
  buildHawkeyeViewLiquidationPrice(params: ClientHawkeyeTraderAssetInput): Promise<HawkeyeIx>;
  buildHawkeyeViewBbo(params: ClientHawkeyeBboInput): Promise<HawkeyeIx>;
  buildHawkeyeViewFunding(params: ClientHawkeyeTraderAssetInput): Promise<HawkeyeIx>;
}
//#endregion
//#region src/core/ixBuilders/PlaceMultiLimitOrder/codec.d.ts
declare const getPlaceMultiLimitOrderEncoder: () => Encoder<MultipleOrderPacket>;
declare const getPlaceMultiLimitOrderDecoder: () => Decoder<MultipleOrderPacket>;
declare const getPlaceMultiLimitOrderCodec: () => Codec<MultipleOrderPacket>;
//#endregion
//#region src/core/ixBuilders/PlaceMultiLimitOrder/types.d.ts
interface PlaceMultiLimitOrderParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  orderbook: MarketAddress;
  splineCollection: SplineCollectionAddress;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  multipleOrderPacket: MultipleOrderPacket;
}
type PlaceMultiLimitOrderIx = InstructionsWithAccountsAndData;
type PlaceMultiLimitOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/PlaceMultiLimitOrder/ix.d.ts
declare const buildPlaceMultiLimitOrderIx: (params: PlaceMultiLimitOrderParams) => PlaceMultiLimitOrderIx;
//#endregion
//#region src/ixs/orders.d.ts
declare const buildPlaceLimitOrderIxResolved: (params: BuildPlaceLimitOrderIxResolvedInput) => PlaceLimitOrderIx;
declare const buildPlaceMarketOrderIxResolved: (params: BuildPlaceMarketOrderIxResolvedInput) => PlaceMarketOrderIx;
declare const buildPlaceMultiLimitOrderIxResolved: (params: BuildPlaceMultiLimitOrderIxResolvedInput) => PlaceMultiLimitOrderIx;
declare const buildPlaceMarketOrderDelegatedIxResolved: (params: BuildPlaceMarketOrderDelegatedIxResolvedInput) => PlaceMarketOrderDelegatedIx;
declare const buildPlacePostOnlyOrderIxResolved: (params: BuildPlacePostOnlyOrderIxResolvedInput) => PlacePostOnlyOrderIx;
declare const buildCancelAllIxResolved: (params: BuildCancelAllIxResolvedInput) => CancelAllIx;
declare const buildCancelOrdersByIdIxResolved: (params: BuildCancelOrdersByIdIxResolvedInput) => CancelOrdersByIdIx;
declare const buildCancelUpToIxResolved: (params: BuildCancelUpToIxResolvedInput) => CancelUpToIx;
declare const buildUncrossCrankIxResolved: (params: BuildUncrossCrankIxResolvedInput) => UncrossCrankIx;
declare const buildPlaceStopLossIxResolved: (params: BuildPlaceStopLossIxResolvedInput) => PlaceStopLossIx;
//#endregion
//#region src/ixs/trader.d.ts
declare const buildCancelStopLossIxResolved: (params: ResolvedCancelStopLossIxInput) => CancelStopLossIx;
declare const buildDelegateTraderIxResolved: (params: ResolvedDelegateTraderIxInput) => DelegateTraderIx;
declare const buildRegisterTraderIxResolved: (params: ResolvedRegisterTraderIxInput) => RegisterTraderIx;
declare const buildOnboardTraderDelegatedIxResolved: (params: ResolvedOnboardTraderDelegatedIxInput) => OnboardTraderDelegatedIx;
declare const buildSyncParentToChildIxResolved: (params: ResolvedSyncParentToChildIxInput) => SyncParentToChildIx;
//#endregion
//#region src/ixs/collateral.d.ts
declare const buildDepositFundsIxResolved: (params: ResolvedDepositFundsIxInput) => DepositFundsIx;
declare const buildWithdrawFundsIxResolved: (params: ResolvedWithdrawFundsIxInput) => WithdrawFundsIx;
declare const buildTransferCollateralIxResolved: (params: ResolvedTransferCollateralIxInput) => TransferCollateralIx;
declare const buildTransferCollateralChildToParentIxResolved: (params: ResolvedTransferCollateralChildToParentIxInput) => TransferCollateralChildToParentIx;
declare const buildEmberDepositIxResolved: (params: ResolvedEmberDepositIxInput) => EmberDepositIx;
declare const buildEmberWithdrawIxResolved: (params: ResolvedEmberWithdrawIxInput) => EmberWithdrawIx;
declare const buildDepositIxsResolved: (params: BuildDepositIxsResolvedInput) => DepositIxsResult;
declare const buildWithdrawIxsResolved: (params: BuildWithdrawIxsResolvedInput) => WithdrawIxsResult;
//#endregion
//#region src/ixs/escrow.d.ts
declare const buildCreateEscrowRequestIxResolved: (params: ResolvedCreateEscrowRequestIxInput) => CreateEscrowRequestIx;
//#endregion
//#region src/rpc.d.ts
interface PhoenixRpcClient {
  readonly available: boolean;
  accounts: {
    fetchAccount(address: Address): Promise<{
      readonly data: Uint8Array;
    }>;
  };
  exchange: {
    getGlobalConfiguration(): Promise<GlobalConfiguration>;
    getPerpAssetMap(): Promise<PerpAssetMap>;
  };
  markets: {
    getOrderbookHeader(symbol: Symbol): Promise<OrderbookHeader>;
    getOrderbook(symbol: Symbol): Promise<Orderbook>;
    getSplineCollection(symbol: Symbol): Promise<SplineCollection>;
  };
  hawkeye: PhoenixHawkeyeRpcClient;
}
type HawkeyeTraderLookup = {
  authority: Authority;
  traderAccount?: never;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
} | {
  authority?: never;
  traderAccount: TraderAddress;
  traderPdaIndex?: never;
  traderSubaccountIndex?: never;
};
type HawkeyeAssetLookup = {
  assetId: number;
  symbol?: Symbol;
} | {
  symbol: Symbol;
  assetId?: number;
};
type HawkeyeTraderAssetLookup = HawkeyeTraderLookup & HawkeyeAssetLookup;
interface HawkeyeSimulationReturnData<TDecoded extends HawkeyeReturnData> {
  programId: string | null;
  encoding: string;
  base64: string;
  hex: string;
  byteLength: number;
  decoded: TDecoded;
}
interface HawkeyeSimulation<TDecoded extends HawkeyeReturnData> {
  err: unknown;
  logs: string[];
  unitsConsumed: number | null;
  returnData: HawkeyeSimulationReturnData<TDecoded> | null;
}
interface PhoenixHawkeyeRpcClient {
  simulateInstruction<TDecoded extends HawkeyeReturnData = HawkeyeReturnData>(instruction: Instruction): Promise<HawkeyeSimulation<TDecoded>>;
  viewMargin(params: HawkeyeTraderLookup): Promise<HawkeyeSimulation<HawkeyeMarginReturn>>;
  viewMarginForAsset(params: HawkeyeTraderAssetLookup): Promise<HawkeyeSimulation<HawkeyeAssetReturn>>;
  viewLiquidationPrice(params: HawkeyeTraderAssetLookup): Promise<HawkeyeSimulation<HawkeyeLiquidationPriceReturn>>;
  viewBbo(params: {
    symbol: Symbol;
  }): Promise<HawkeyeSimulation<HawkeyeBboReturn>>;
  viewFunding(params: HawkeyeTraderAssetLookup): Promise<HawkeyeSimulation<HawkeyeFundingReturn>>;
}
declare const createPhoenixRpcClient: (config: {
  rpcUrl?: string;
  exchange: PhoenixExchangeMetadata;
  pda: PhoenixPdaClient;
}) => PhoenixRpcClient;
//#endregion
//#region src/ixs/client.d.ts
declare const createPhoenixIxClient: (config: {
  exchange: PhoenixExchangeMetadata;
  pda: PhoenixPdaClient;
  orderPackets: PhoenixOrderPacketBuilders;
  rpc?: PhoenixRpcClient;
  flight?: PhoenixFlightClientConfig;
}) => PhoenixIxClient;
//#endregion
//#region src/client.d.ts
interface PhoenixHttpClientConfig extends PhoenixApiUrlConfig {
  /** Optional Phoenix env/address config used by the PDA helper surface. */
  phoenixEnv?: string | null;
  /** Optional Phoenix address overrides used by the PDA helper surface. */
  addresses?: PhoenixPdaAddressOverrides;
  /** Optional explicit Phoenix program override used by the PDA helper surface. */
  programAddress?: PhoenixProgramAddress;
  /**
  * Memoize PDA derivations on `client.pda`.
  *
  * Pass `false` to disable caching or `{ maxEntries }` to bound the shared
  * PDA cache with LRU eviction.
  */
  pdaCache?: boolean | PhoenixPdaCacheConfig;
  /** Request timeout in ms (default: 30000) */
  timeout?: number;
  /** Optional additional headers resolved per request. */
  extraHeaders?: (() => Promise<Record<string, string> | undefined> | Record<string, string> | undefined) | undefined;
  /** Enables shared auth/session handling for HTTP and unified websocket clients. */
  auth?: boolean;
  /** Optional auth/session overrides used when `auth: true`. */
  authConfig?: RiseAuthConfig;
  /** Automatic rate-limit retry behavior for idempotent HTTP requests. */
  rateLimitRetry?: RateLimitRetryConfig | false;
  /** Optional flight routing defaults applied to supported order-building paths. */
  flight?: PhoenixFlightClientConfig;
}
/**
* HTTP client for the public Phoenix API surface exposed by `rise`.
*
* @example
* ```ts
* const client = new PhoenixHttpClient();
*
* const exchange = await client.exchange().getExchange();
* const trader = await client.traders().getTrader(traderPubkey);
* ```
*/
declare class PhoenixHttpClient implements HttpTransport {
  private readonly apiUrl;
  private readonly timeout;
  private readonly extraHeaders?;
  private readonly rateLimitRetry;
  private readonly authRuntime?;
  readonly pda: PhoenixPdaClient;
  private readonly candlesClient;
  private readonly collateralClient;
  private readonly exchangeClient;
  private readonly fundingClient;
  private readonly inviteClient;
  private readonly marketsClient;
  private readonly notificationsClient;
  private readonly orderbookClient;
  private readonly ordersClient;
  private readonly tradersClient;
  private readonly tradesClient;
  constructor(config?: PhoenixHttpClientConfig);
  private performFetch;
  private resolveExtraHeaders;
  fetch(method: string, endpoint: string, options?: RequestOptions, body?: unknown): Promise<Response>;
  candles(): V1CandlesClient;
  collateral(): V1CollateralClient;
  exchange(): V1ExchangeClient;
  funding(): V1FundingClient;
  invite(): V1InviteClient;
  markets(): V1MarketsClient;
  notifications(): V1NotificationsClient;
  orderbook(): V1OrderbookClient;
  orders(): V1OrdersClient;
  traders(): V1TradersClient;
  trades(): V1TradesClient;
  auth(): PhoenixAuthClient | undefined;
  sessionManager(): AuthSessionManager | undefined;
  exportAuthSnapshot(): Promise<AuthSessionSnapshot | null>;
  dispose(): void;
}
interface PhoenixClientConfig extends PhoenixHttpClientConfig {
  /**
  * Solana RPC URL used by `client.rpc` and exchange metadata fallback.
  *
  * When omitted, `NEXT_PUBLIC_SOLANA_RPC_URL` or `SOLANA_RPC_URL` will be
  * used if present.
  */
  rpcUrl?: string;
  ws?: false | (Omit<PhoenixWsClientConfig, "authMode" | "refreshFn" | "sessionControl" | "sessionManager" | "url"> & {
    url?: string;
    wsClient?: PhoenixWsTransportClient;
  });
  exchangeMetadata?: PhoenixClientExchangeMetadataConfig;
}
type PhoenixClientExchangeMetadataApiConfig = Omit<PhoenixExchangeMetadataApiConfig, "api" | "exchange">;
interface PhoenixClientExchangeMetadataConfig extends Omit<PhoenixExchangeMetadataConfig, "api"> {
  api?: PhoenixClientExchangeMetadataApiConfig;
  stream?: boolean;
}
interface PhoenixClient {
  api: PhoenixHttpClient;
  pda: PhoenixPdaClient;
  auth?: PhoenixAuthClient;
  sessionManager?: AuthSessionManager;
  streams?: PhoenixWsClient;
  exchange: PhoenixExchangeMetadata;
  orderPackets: PhoenixOrderPacketBuilders;
  ixs: PhoenixIxClient;
  rpc: PhoenixRpcClient;
  marketData(): PhoenixMarketData;
  orderbooks(): PhoenixOrderbookManager;
  dispose(): void;
}
declare const createPhoenixClient: (config?: PhoenixClientConfig) => PhoenixClient;
//#endregion
//#region src/scaleOrders.d.ts
/**
* Bounds for the number of sub-orders in a scale (multi-limit) order. The
* on-chain matching engine allows at most 64 resting limit orders per trader
* per market per side (`MAX_LIMIT_ORDERS`); a scale batch is one-sided, so the
* order count is capped there.
*/
declare const MIN_SCALE_ORDERS = 2;
declare const MAX_SCALE_ORDERS = 64;
/** Distribution bias slider range (maps to the `-100% … +100%` UI). */
declare const MIN_SCALE_BIAS = -1;
declare const MAX_SCALE_BIAS = 1;
/** Per-order floor in base lots; an order may not rest below this. */
declare const DEFAULT_MIN_BASE_LOTS_PER_ORDER = 1;
/**
* Conservative default for how many sub-orders to pack into a single
* `place_multi_limit_order` transaction. A full 64-order side does not fit one
* legacy transaction (~39 max) and only ~54 fit a v0 transaction with an
* Address Lookup Table, before compute-unit limits. 30 leaves headroom for a
* blockhash, signatures, a compute-budget instruction and a client order id.
* Callers using v0 + ALT can raise this via {@link chunkScaleLevelsForTx}.
*/
declare const DEFAULT_MAX_ORDERS_PER_TX = 30;
interface ScaleOrderInput {
  /** Lower (min) price bound of the ladder, in USD. */
  lowerPrice: number;
  /** Upper (max) price bound of the ladder, in USD. */
  upperPrice: number;
  /** Requested number of sub-orders to spread across the range. */
  orderCount: number;
  /** Total order size in base lots (integer). */
  totalBaseLots: number;
  /**
  * Price distribution bias in `[-1, 1]`. Negative clusters price levels toward
  * the lower bound, positive toward the upper bound, `0` spaces them evenly.
  */
  priceBias: number;
  /**
  * Amount (base size) distribution bias in `[-1, 1]`. Negative assigns more
  * base size to lower prices, positive to higher prices, `0` splits size
  * uniformly. Weighting is by base size, not notional.
  */
  sizeBias: number;
  baseLotsDecimals: number;
  /** Market tick size, as accepted by {@link OrderPacketMarketParams}. */
  tickSize: number | string | bigint;
  /** Per-order floor in base lots; defaults to {@link DEFAULT_MIN_BASE_LOTS_PER_ORDER}. */
  minBaseLotsPerOrder?: number;
}
interface ScaleOrderLevel {
  /** 0-based index of the sub-order, ascending by price. */
  index: number;
  /** Nearest-tick-snapped price in USD (for display/preview). */
  priceUsd: number;
  /** Price in ticks (for the on-chain order packet). */
  priceInTicks: bigint;
  /** Allocated size in base lots. */
  sizeBaseLots: number;
  /** Allocated size in base units (for display/preview). */
  sizeUnits: number;
}
type ScaleOrderWarningCode = "ORDER_COUNT_EXCEEDS_MAX" | "INSUFFICIENT_SIZE_FOR_COUNT" | "LEVELS_MERGED_DUPLICATE_TICK" | "INVALID_PRICE_RANGE" | "NON_POSITIVE_TOTAL_SIZE";
interface ScaleOrderWarning {
  code: ScaleOrderWarningCode;
  message: string;
  /** Indices (in the final level list) affected, when applicable. */
  levelIndices?: number[];
}
interface ScaleOrderPreview {
  /** Final, merged levels — every level rests at a distinct tick with size ≥ min. */
  levels: ScaleOrderLevel[];
  /** Raw order count the caller requested. */
  requestedOrderCount: number;
  /** Number of levels actually produced (after clamp / merge / drop). */
  effectiveOrderCount: number;
  /** `min(64, floor(totalBaseLots / minBaseLotsPerOrder))`. */
  maxOrderCountForSize: number;
  /** How many distinct ticks the price range can support. */
  distinctTickCount: number;
  /** Sum of `sizeBaseLots` across levels; equals `totalBaseLots` when valid. */
  totalBaseLotsAllocated: number;
  /** Whether the configuration is submittable. */
  isValid: boolean;
  warnings: ScaleOrderWarning[];
}
interface ScaleLevelsToPacketOptions {
  clientOrderId?: bigint | null;
  slide?: boolean;
  lastValidSlot?: bigint | null;
}
declare const clampScaleBias: (bias: number) => number;
declare const clampScaleOrderCount: (count: number) => number;
/**
* Compute a full scale-order preview: the laddered levels plus the validation
* the UI needs to surface (order-count cap, size-vs-count limit, merged
* duplicate ticks).
*
* Price levels warp a normalized position `t in [0, 1]` with a
* mirror-symmetric power law: a positive `priceBias` applies `t^(2^-bias)`
* (clusters toward the upper bound) and a negative bias applies the reflection
* `1 - (1-t)^(2^-|bias|)` (clusters toward the lower bound), so `bias` and
* `-bias` yield exactly mirrored ladders. Levels snap to the **nearest** tick
* and any that land on the same tick are merged.
*
* Base size is allocated so the requested order count is preserved: every
* surviving level is first reserved `minBaseLotsPerOrder` (the smallest tradable
* amount), and the remaining surplus is distributed by a linear weight ramp
* `1 + sizeBias*(2t - 1)`, floored to whole base lots with the remainder going
* to the largest-weight levels. The smallest levels are therefore rounded **up**
* to the minimum rather than dropped, and the allocated total always equals
* `totalBaseLots`. The count is only reduced when the size cannot support it
* (`INSUFFICIENT_SIZE_FOR_COUNT`) or when levels collide on the same tick
* (`LEVELS_MERGED_DUPLICATE_TICK`).
*/
declare const previewScaleOrder: (input: ScaleOrderInput) => ScaleOrderPreview;
/**
* Compute the price + size for each sub-order of a scale (multi-limit) order.
* Returns the final, merged levels (size ≥ per-order minimum, one per tick), or
* an empty array for invalid input. Use {@link previewScaleOrder} for the
* validation/warning detail behind an empty or clamped result.
*/
declare const computeScaleOrderLevels: (input: ScaleOrderInput) => ScaleOrderLevel[];
/**
* Map computed levels + a {@link Side} into a one-sided {@link MultipleOrderPacket}.
* `Side.Bid` populates `bids`; `Side.Ask` populates `asks`. Zero-size levels are
* skipped. Throws if more than {@link MAX_SCALE_ORDERS} orders are supplied (the
* on-chain per-side cap) — split with {@link chunkScaleLevelsForTx} first.
*/
declare const scaleLevelsToMultipleOrderPacket: (levels: ScaleOrderLevel[], side: Side, options?: ScaleLevelsToPacketOptions) => MultipleOrderPacket;
/**
* Partition levels into transaction-sized chunks (each at most `maxOrdersPerTx`,
* never above {@link MAX_SCALE_ORDERS}). Pure and deterministic; preserves the
* input order. A large ladder cannot fit one transaction, so the caller turns
* each chunk into its own `place_multi_limit_order` transaction.
*/
declare const chunkScaleLevelsForTx: (levels: ScaleOrderLevel[], options?: {
  maxOrdersPerTx?: number;
}) => ScaleOrderLevel[][];
//#endregion
//#region src/margin/types.d.ts
interface LeverageTierParams {
  upperBoundSize: string;
  maxLeverage: string;
  limitOrderRiskFactorBps: string;
}
interface RiskFactorParams {
  maintenanceMarginFactorBps: string;
  backstopMarginFactorBps: string;
  highRiskMarginFactorBps: string;
}
interface SnapshotPrice {
  price: number;
  slot: number;
}
interface SnapshotL2Orderbook {
  bids: Array<[number, number]>;
  asks: Array<[number, number]>;
  mid: number | null;
}
interface MarketParams {
  symbol: string;
  assetId: number;
  spotPrice?: SnapshotPrice;
  markPriceTicks: string;
  l2Orderbook?: SnapshotL2Orderbook;
  tickSize: string;
  baseLotDecimals: number;
  leverageTiers: LeverageTierParams[];
  riskFactors: RiskFactorParams;
  cancelOrderRiskFactorBps: string;
  upnlRiskFactor: string;
  upnlRiskFactorForWithdrawals: string;
  isolatedOnly: boolean;
}
interface MarginPositionState {
  basePositionLots: string;
  virtualQuotePositionLots: string;
  entryPriceTicks: string;
  /**
  * Funding with the margin-engine sign convention: positive increases
  * effective collateral.
  */
  unsettledFundingQuoteLots: string;
  accumulatedFundingQuoteLots: string;
}
interface LimitOrderMarginState {
  numAskOrders: number;
  numBidOrders: number;
  lowestAsk: string;
  highestBid: string;
  totalNonReduceOnlyAskBaseLots: string;
  totalReduceOnlyAskBaseLots: string;
  totalNonReduceOnlyBidBaseLots: string;
  totalReduceOnlyBidBaseLots: string;
}
interface LimitOrderMarginInput {
  orderSequenceNumber: string;
  side: "bid" | "ask";
  priceTicks: string;
  sizeRemainingLots: string;
  initialSizeLots: string;
  reduceOnly: boolean;
  isStopLoss?: boolean;
  isStopLossDirection?: boolean;
  /**
  * Optional status hint. When provided, non-active rows are ignored by the
  * snapshot helpers.
  */
  status?: string;
}
interface MarketMarginInputs {
  symbol: string;
  position?: MarginPositionState;
  limitOrderMargin?: LimitOrderMarginState;
  limitOrders?: LimitOrderMarginInput[];
}
/**
* Per-symbol product/order leverage preferences. The margin calculator floors
* finite values to safe integers and ignores non-finite values, unsafe values,
* or values below 1.
*/
type OrderLeverageLimitsBySymbol = Record<string, number>;
interface MarginCalculationOptions {
  orderLeverageLimitsBySymbol?: OrderLeverageLimitsBySymbol;
}
interface SubaccountMarginInputs {
  subaccountIndex: number;
  collateralBalanceQuoteLots: string;
  markets: MarketMarginInputs[];
}
interface TraderMarginInputs {
  authority: string;
  traderPdaIndex: number;
  subaccounts: SubaccountMarginInputs[];
}
type MarginRiskState = "healthy" | "unhealthy" | "underwater" | "zeroCollateralNoPositions";
type MarginRiskTier = "safe" | "atRisk" | "cancellable" | "liquidatable" | "backstopLiquidatable" | "highRisk";
interface MarginTotals {
  collateralBalanceQuoteLots: string;
  effectiveCollateralQuoteLots: string;
  effectiveCollateralForWithdrawalsQuoteLots: string;
  portfolioValueQuoteLots: string;
  initialMarginQuoteLots: string;
  /**
  * Initial margin computed with optional order leverage limits.
  * Present only when it differs from protocol initial margin.
  */
  orderLeverageAdjustedInitialMarginQuoteLots?: string;
  initialMarginForWithdrawalsQuoteLots: string;
  maintenanceMarginQuoteLots: string;
  cancelMarginQuoteLots: string;
  backstopMarginQuoteLots: string;
  highRiskMarginQuoteLots: string;
  limitOrderMarginQuoteLots: string;
  unrealizedPnlQuoteLots: string;
  discountedUnrealizedPnlQuoteLots: string;
  discountedPnlForWithdrawalsQuoteLots: string;
  unsettledFundingQuoteLots: string;
  accumulatedFundingQuoteLots: string;
  riskState: MarginRiskState;
  riskTier: MarginRiskTier;
}
interface MarketMarginResult {
  symbol: string;
  basePositionLots: string;
  virtualQuotePositionLots: string;
  entryPriceTicks: string;
  unrealizedPnlQuoteLots: string;
  discountedUnrealizedPnlQuoteLots: string;
  positionInitialMarginQuoteLots: string;
  initialMarginQuoteLots: string;
  maintenanceMarginQuoteLots: string;
  cancelMarginQuoteLots: string;
  backstopMarginQuoteLots: string;
  highRiskMarginQuoteLots: string;
  limitOrderMarginQuoteLots: string;
  positionValueQuoteLots: string;
  unsettledFundingQuoteLots: string;
  accumulatedFundingQuoteLots: string;
}
interface OrderMarginResult {
  symbol: string;
  orderSequenceNumber: string;
  side: "bid" | "ask";
  priceTicks: string;
  tradeSizeRemainingLots: string;
  initialSizeLots: string;
  reduceOnly: boolean;
  isStopLoss: boolean;
  isStopLossDirection: boolean;
  marginRequirementQuoteLots: string;
  /**
  * Margin requirement computed with optional order leverage limits.
  * Present only when it differs from protocol margin requirement.
  */
  orderLeverageAdjustedMarginRequirementQuoteLots?: string;
  marginFactorBps: string;
}
interface SubaccountMarginResult {
  subaccountIndex: number;
  margin: MarginTotals;
  marketMargins: MarketMarginResult[];
  limitOrders: OrderMarginResult[];
}
interface TraderMarginResult {
  authority: string;
  traderPdaIndex: number;
  subaccounts: SubaccountMarginResult[];
}
interface MarginSnapshotSource {
  type: "s3" | "file" | "rpc";
  bucket?: string;
  prefix?: string;
  slot?: number;
  path?: string;
  url?: string;
}
interface TraderExpectedSnapshot {
  subaccounts: Array<{
    traderKey: string;
    traderSubaccountIndex: number;
    margin: MarginTotals;
    marketMargins: MarketMarginResult[];
    limitOrders: OrderMarginResult[];
  }>;
}
interface MarginSnapshotTrader {
  authority: string;
  traderPdaIndex: number;
  message: unknown;
  expected: TraderExpectedSnapshot;
}
interface MarginSnapshotFile {
  schemaVersion: number;
  generatedAt: string;
  slot: number;
  snapshotSource: MarginSnapshotSource;
  markets: MarketParams[];
  traders: MarginSnapshotTrader[];
}
//#endregion
//#region src/trader-state/types.d.ts
type TraderStateHealth = "cold" | "bootstrapped" | "live" | "recovering" | "closed";
interface TraderStateMessageMeta {
  lastMessageAtMs: number | null;
  lastMessageSlot: bigint | null;
  lastMessageType: "snapshot" | "delta" | null;
  lastSnapshotSlot: bigint | null;
  lastSnapshotAtMs: number | null;
  slotDelta: bigint | null;
  messageDeltaMs: number | null;
}
interface TraderStateSnapshotMetadata {
  authority: string;
  traderPdaIndex: number;
  slot: bigint;
  version?: number;
  capabilities?: TraderStateCapabilities;
  makerFeeOverrideMultiplier?: number;
  takerFeeOverrideMultiplier?: number;
}
type TraderStateSubaccountSnapshotState = TraderStateSubaccountSnapshot & {
  tradeHistory: TraderStateTradeHistoryDelta[];
  orderHistory: TraderStateOrderHistoryDelta[];
};
interface TraderStateSnapshotState {
  authority: string;
  traderPdaIndex: number;
  slot: bigint;
  version?: number;
  capabilities?: TraderStateCapabilities;
  makerFeeOverrideMultiplier?: number;
  takerFeeOverrideMultiplier?: number;
  subaccounts: TraderStateSubaccountSnapshotState[];
}
interface TraderStateOrderBucket {
  symbol: string;
  orderSequenceNumbers: readonly string[];
  ordersBySequence: Readonly<Record<string, TraderStateMarketLimitOrderRow>>;
}
interface TraderStateSplineBucket {
  symbol: string;
  splineKeys: readonly string[];
  splinesByKey: Readonly<Record<string, TraderStateSplineSnapshot>>;
}
interface TraderStateSubaccountState {
  subaccountIndex: number;
  sequence: number;
  collateral: string;
  capabilities?: TraderStateCapabilities;
  cooldownStatus?: CooldownStatus;
  positionSymbols: readonly string[];
  positionsBySymbol: Readonly<Record<string, TraderStatePositionSnapshot>>;
  orderSymbols: readonly string[];
  ordersBySymbol: Readonly<Record<string, TraderStateOrderBucket>>;
  splineSymbols: readonly string[];
  splinesBySymbol: Readonly<Record<string, TraderStateSplineBucket>>;
  triggerSymbols: readonly string[];
  triggersBySymbol: Readonly<Record<string, TraderStateTriggerSnapshot>>;
  tradeHistory: readonly TraderStateTradeHistoryDelta[];
  orderHistory: readonly TraderStateOrderHistoryDelta[];
  snapshot: TraderStateSubaccountSnapshotState;
  marginInputs: SubaccountMarginInputs;
}
interface TraderStateStatus {
  health: TraderStateHealth;
  isConnected: boolean;
  isLoading: boolean;
  error: Error | null;
}
interface PhoenixTraderStateStoreState {
  key: string;
  authority: string;
  traderPdaIndex: number;
  status: TraderStateStatus;
  snapshot: TraderStateSnapshotState | null;
  snapshotMeta: TraderStateSnapshotMetadata | null;
  subaccountIndices: readonly number[];
  subaccountsByIndex: Readonly<Record<number, TraderStateSubaccountState>>;
  lastMessage: TraderStateServerMessage | null;
  messageMeta: TraderStateMessageMeta;
  marginInputs: TraderMarginInputs | null;
}
interface PhoenixTraderStateSnapshotApi {
  getTraderStateSnapshot(authority: string, request?: {
    traderPdaIndex?: number;
  }): Promise<TraderStateSnapshotResponse>;
}
interface PhoenixTraderStateManagerConfig {
  api: PhoenixTraderStateSnapshotApi;
  traderState?: TraderStatePort;
  resyncBackoffMs?: number;
  onBackgroundError?: (error: unknown) => void;
}
interface PhoenixTraderStateResourceParams {
  authority: string;
  traderPdaIndex?: number;
}
interface PhoenixTraderStateResource {
  readonly key: string;
  readonly authority: string;
  readonly traderPdaIndex: number;
  readonly store: StoreApi<PhoenixTraderStateStoreState>;
  retain(): () => void;
  ready(): Promise<TraderStateSnapshotState | null>;
  status(): TraderStateStatus;
  snapshot(): TraderStateSnapshotState | null;
  snapshotMeta(): TraderStateSnapshotMetadata | null;
  subaccountIndices(): readonly number[];
  subaccount(subaccountIndex: number): TraderStateSubaccountState | null;
  position(subaccountIndex: number, symbol: string): TraderStatePositionSnapshot | null;
  orders(subaccountIndex: number, symbol: string): readonly TraderStateMarketLimitOrderRow[];
  order(subaccountIndex: number, symbol: string, orderSequenceNumber: string): TraderStateMarketLimitOrderRow | null;
  triggers(subaccountIndex: number, symbol: string): TraderStateTriggerSnapshot | null;
  lastMessage(): TraderStateServerMessage | null;
  messageMeta(): TraderStateMessageMeta;
  marginInputs(): TraderMarginInputs | null;
  refresh(): Promise<TraderStateSnapshotState | null>;
  reconnect(): void;
  subscribe(listener: (state: PhoenixTraderStateStoreState, previousState: PhoenixTraderStateStoreState) => void): () => void;
  close(): void;
}
interface PhoenixTraderStateManager {
  resource(params: PhoenixTraderStateResourceParams): PhoenixTraderStateResource;
  prefetch(params: PhoenixTraderStateResourceParams): Promise<PhoenixTraderStateResource>;
  peek(params: PhoenixTraderStateResourceParams): PhoenixTraderStateResource | undefined;
  clear(params: PhoenixTraderStateResourceParams): void;
  close(): void;
}
//#endregion
//#region src/trader-state/manager.d.ts
declare const createPhoenixTraderStateManager: (config: PhoenixTraderStateManagerConfig) => PhoenixTraderStateManager;
//#endregion
//#region src/trader-state/store.d.ts
type CreateTraderStateStoreConfig = Omit<PhoenixTraderStateManagerConfig, "api" | "traderState">;
interface TraderStateStoreClientLike {
  api: Pick<PhoenixHttpClient, "traders">;
  streams?: {
    traderState?: TraderStatePort;
  };
}
declare const createTraderStateStore: (client: Pick<PhoenixClient, "api" | "streams"> | TraderStateStoreClientLike, config?: CreateTraderStateStoreConfig) => PhoenixTraderStateManager;
//#endregion
//#region src/errors.d.ts
declare class PhoenixHttpError extends Error {
  readonly status: number;
  readonly code?: string | undefined;
  readonly retryAfterSeconds?: number | undefined;
  readonly attempts?: number | undefined;
  readonly body?: Record<string, unknown>;
  constructor(status: number, message: string, code?: string | undefined, retryAfterSeconds?: number | undefined, body?: Record<string, unknown>, attempts?: number | undefined);
}
declare class PhoenixAuthError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly retryAfterMs?: number;
  constructor(message: string, code: string, options?: {
    status?: number;
    retryAfterSeconds?: number;
    retryAt?: number | null;
    cause?: unknown;
  });
}
//#endregion
//#region src/auth/backoff.d.ts
type AuthBackoffBucket = "refresh";
type AuthBackoffState = {
  readonly attempts: number;
  readonly nextRetryAt: number | null;
  readonly lastErrorCode?: string;
};
declare class AuthBackoffManager {
  private readonly config;
  private readonly state;
  constructor(config?: {
    baseMs?: number;
    maxMs?: number;
  });
  get(bucket: AuthBackoffBucket): AuthBackoffState;
  isBlocked(bucket: AuthBackoffBucket, now?: number): boolean;
  reset(bucket: AuthBackoffBucket): void;
  markFailure(bucket: AuthBackoffBucket, options?: {
    retryAfterSeconds?: number;
    errorCode?: string;
    now?: number;
  }): AuthBackoffState;
}
//#endregion
//#region src/auth/debug.d.ts
declare const isAuthDebugEnabled: () => boolean;
declare const debugAuth: (message: string, details?: Record<string, unknown>) => void;
declare namespace index_d_exports$1 {
  export { AuthBackoffBucket, AuthBackoffManager, AuthBackoffState, AuthChallengeResponse, AuthChallengeResponseSchema, AuthResponse, AuthResponseSchema, AuthSession, AuthSessionManager, AuthSessionRefreshLock, AuthSessionSnapshot, AuthSessionStorage, AuthSessionStorageSubscriber, JsonWebKeySet, JsonWebKeySetSchema, LocalStorageAuthSessionStorage, LogoutResponse, MemoryAuthSessionStorage, PhoenixAuthClient, PhoenixAuthClientConfig, PhoenixServiceAccountAuthClient, PhoenixServiceAccountAuthSigner, PhoenixServiceAccountCredential, PhoenixServiceAccountCredentialEnv, PrivyLoginRequest, PrivyWalletChallengeRequest, PrivyWalletChallengeResponse, PrivyWalletChallengeResponseSchema, PrivyWalletProof, RefreshRequest, RiseAuthConfig, RiseSessionControl, RiseWsAuthMode, ServiceChallengeRequest, ServiceLoginRequest, WalletLoginRequest, WalletNonceResponse, WalletNonceResponseSchema, WalletTransactionChallengeRequest, WalletTransactionChallengeResponse, WalletTransactionChallengeResponseSchema, WalletTransactionLoginRequest, advanceCounter, createServiceAccountAuthSigner, debugAuth, fromSnapshot, isAccessExpired, isAccessExpiringWithin, isAuthDebugEnabled, isExternalSessionControl, isRefreshExpired, loadServiceAccountCredentialFromEnv, loadServiceAccountCredentialFromPath, loginWithServiceAccountCredential, loginWithServiceAccountFromEnv, loginWithServiceAccountSigner, resetFromAuthResponse, toSnapshot };
}
//#endregion
//#region src/flight/accounts/BuilderState/types.d.ts
interface BuilderState {
  discriminant: bigint;
  authorityKey: Authority;
  traderKey: TraderAddress;
  status: bigint;
  isActive: boolean;
  feeBps: bigint;
}
//#endregion
//#region src/flight/accounts/BuilderState/codec.d.ts
declare const getBuilderStateDecoder: () => Decoder<BuilderState>;
declare const decodeBuilderState: (bytes: Uint8Array | Readonly<Uint8Array>) => BuilderState;
//#endregion
//#region src/flight/accounts/BuilderState/fetcher.d.ts
interface FetchBuilderStateParams<TClient extends AccountFetcherClient = AccountFetcherClient> {
  client: TClient;
  address?: FlightBuilderStateAddress;
  authority?: Authority;
  phoenixProgramAddress?: PhoenixProgramAddress;
  skipCache?: boolean;
}
declare const fetchBuilderState: <TClient extends AccountFetcherClient = AccountFetcherClient>({
  client,
  address,
  authority,
  phoenixProgramAddress,
  skipCache
}: FetchBuilderStateParams<TClient>) => Promise<BuilderState>;
//#endregion
//#region src/flight/accounts/GlobalState/types.d.ts
interface GlobalState {
  discriminant: bigint;
  programId: PhoenixProgramAddress;
  currentAuthority: Authority;
  pendingAuthority: Authority;
  maxFeeCapBps: bigint;
}
//#endregion
//#region src/flight/accounts/GlobalState/codec.d.ts
declare const getGlobalStateDecoder: () => Decoder<GlobalState>;
declare const decodeGlobalState: (bytes: Uint8Array | Readonly<Uint8Array>) => GlobalState;
//#endregion
//#region src/flight/accounts/GlobalState/fetcher.d.ts
interface FetchGlobalStateParams<TClient extends AccountFetcherClient = AccountFetcherClient> {
  client: TClient;
  address?: FlightGlobalStateAddress;
  phoenixProgramAddress?: PhoenixProgramAddress;
  skipCache?: boolean;
}
declare const fetchGlobalState: <TClient extends AccountFetcherClient = AccountFetcherClient>({
  client,
  address,
  phoenixProgramAddress,
  skipCache
}: FetchGlobalStateParams<TClient>) => Promise<GlobalState>;
//#endregion
//#region src/flight/pdas.d.ts
declare const getFlightGlobalStateAddress: (phoenixProgramAddress?: PhoenixProgramAddress) => Promise<FlightGlobalStateAddress>;
declare const getFlightBuilderStateAddress: (authority: Authority, phoenixProgramAddress?: PhoenixProgramAddress) => Promise<FlightBuilderStateAddress>;
declare namespace index_d_exports$2 {
  export { BUILDER_STATE_SEED, BuilderState, FLIGHT_ACCOUNT_DISCRIMINANTS, FLIGHT_DISCRIMINANTS, FLIGHT_PROGRAM_ADDRESS, FetchBuilderStateParams, FetchGlobalStateParams, FlightBuilderStateAddress, FlightGlobalStateAddress, FlightInstructionAddressCarrier, FlightInstructionAddressOverrides, FlightInstructionAddressSource, FlightInstructionAddresses, FlightProgramAddress, GLOBAL_STATE_SEED, GlobalState, PhoenixFlightClient, PhoenixFlightClientConfig, PhoenixFlightOrderRequestFields, ProxyInstructionAccounts, ProxyInstructionIx, ProxyInstructionParams, ProxyInstructionWithFeeOverrideParamsData, RegisterBuilderAccounts, RegisterBuilderIx, RegisterBuilderParams, RegisterBuilderParamsData, ResolveFlightInstructionAddressesInput, UpdateFeeAccounts, UpdateFeeIx, UpdateFeeParams, UpdateFeeParamsData, buildProxyInstructionIx, buildRegisterBuilderIx, buildUpdateFeeIx, clientFlightInstructionAddresses, decodeBuilderState, decodeGlobalState, encodeProxyInstructionData, encodeProxyInstructionWithFeeOverrideData, fetchBuilderState, fetchGlobalState, flightInstructionAddresses, getBuilderStateDecoder, getFlightBuilderStateAddress, getFlightGlobalStateAddress, getFlightInstructionAddresses, getFlightProgramAddress, getGlobalStateDecoder, getProxyInstructionPrefixEncoder, getProxyInstructionWithFeeOverrideParamsCodec, getProxyInstructionWithFeeOverrideParamsDecoder, getProxyInstructionWithFeeOverrideParamsEncoder, getProxyInstructionWithFeeOverridePrefixEncoder, getRegisterBuilderInstructionCodec, getRegisterBuilderInstructionDecoder, getRegisterBuilderInstructionEncoder, getRegisterBuilderParamsCodec, getRegisterBuilderParamsDecoder, getRegisterBuilderParamsEncoder, getUpdateFeeInstructionCodec, getUpdateFeeInstructionDecoder, getUpdateFeeInstructionEncoder, getUpdateFeeParamsCodec, getUpdateFeeParamsDecoder, getUpdateFeeParamsEncoder, isFlightClient, resolveFlightInstructionAddresses, resolvePhoenixFlightFeeCollectorTraderAddress, resolvePhoenixFlightOrderRequestFields, wrapInstructionWithFlight };
}
//#endregion
//#region src/margin/math.d.ts
interface LeverageTier$1 {
  upperBoundSize: bigint;
  maxLeverage: bigint;
  limitOrderRiskFactorBps: bigint;
}
//#endregion
//#region src/margin/normalize.d.ts
interface NormalizedRiskFactors {
  maintenanceMarginFactorBps: bigint;
  backstopMarginFactorBps: bigint;
  highRiskMarginFactorBps: bigint;
}
interface NormalizedMarketParams {
  symbol: string;
  assetId: number;
  markPriceTicks: bigint;
  tickSize: bigint;
  baseLotDecimals: number;
  leverageTiers: LeverageTier$1[];
  riskFactors: NormalizedRiskFactors;
  cancelOrderRiskFactorBps: bigint;
  upnlRiskFactor: bigint;
  upnlRiskFactorForWithdrawals: bigint;
  isolatedOnly: boolean;
}
type NormalizedMarketParamsBySymbol = Record<string, NormalizedMarketParams>;
declare const normalizeMarketParams: (market: MarketParams) => NormalizedMarketParams;
declare const buildNormalizedMarketParamsBySymbol: (markets: MarketParams[]) => NormalizedMarketParamsBySymbol;
//#endregion
//#region src/margin/liquidation.d.ts
type LiquidationLimitOrderState = {
  totalNonReduceOnlyAskBaseLots: bigint;
  totalReduceOnlyAskBaseLots: bigint;
  totalNonReduceOnlyBidBaseLots: bigint;
  totalReduceOnlyBidBaseLots: bigint;
  lowestAsk: bigint;
  highestBid: bigint;
};
/**
* Inputs for the static/current-state liquidation equation.
*
* This equation answers the Hawkeye-style question: "at what target-market
* mark would this current account state become liquidatable if only the mark
* changed?" It does not simulate resting orders filling before that boundary.
*/
interface CalculateLiquidationPriceUsdInput {
  positionSize: number;
  entryPriceUsd: number;
  leverage: number;
  maintenanceMarginBps: number;
  upnlRiskFactorBps?: number;
  collateralUsd: number;
  otherAssetUnrealizedPnlUsd?: number;
  otherAssetMaintenanceMarginUsd?: number;
  /**
  * Target-market limit-order maintenance in USD per $1 move in the target
  * mark price. This keeps same-market order margin price-dependent while the
  * root is solved.
  */
  targetLimitOrderMaintenanceCoefficient?: number;
  /**
  * By default, non-positive liquidation prices return null because they are
  * not actionable prices. Set this to true when callers need the raw equation
  * root for diagnostics or parity checks.
  */
  allowNonPositive?: boolean;
}
interface MarketLiquidationPriceResult {
  symbol: string;
  basePositionLots: string;
  basePositionUnits: number;
  entryPriceUsd: number;
  liquidationPriceUsd: number | null;
  liquidationPriceTicks: string | null;
}
interface SubaccountLiquidationPricesResult {
  subaccountIndex: number;
  positions: MarketLiquidationPriceResult[];
}
interface TraderLiquidationPricesResult {
  authority: string;
  traderPdaIndex: number;
  subaccounts: SubaccountLiquidationPricesResult[];
}
/**
* Solves the static/current-state SDK liquidation-price preview equation.
*
* This is the closed-form version of the Hawkeye-compatible boundary used by
* {@link computeMarketLiquidationPriceFromMargin}. Use it when integrators
* need the liquidation price for the current account state, such as API
* snapshots, parity checks, or liquidation eligibility previews.
*
* This function does not mutate the account state while the price moves. In
* particular, target-market resting orders remain limit-order exposure only;
* they are not filled, removed, or used to change entry price/collateral. For
* "what if my orders fill before liquidation?" displays, use
* {@link computeProjectedLiquidation} or
* {@link computeSubaccountProjectedLiquidationFromMargin} alongside the static
* value.
*
* Assumptions: target-market limit-order maintenance is linear in the target
* mark price over the solved regime, soft-stale oracle margin inflation is not
* modeled, and positive target-market uPnL is discounted with
* `upnlRiskFactorBps`.
*/
declare const calculateLiquidationPriceUsd: ({
  positionSize,
  entryPriceUsd,
  leverage,
  maintenanceMarginBps,
  upnlRiskFactorBps,
  collateralUsd,
  otherAssetUnrealizedPnlUsd,
  otherAssetMaintenanceMarginUsd,
  targetLimitOrderMaintenanceCoefficient,
  allowNonPositive
}: CalculateLiquidationPriceUsdInput) => number | null;
/**
* Computes Hawkeye-compatible static liquidation prices for a subaccount.
*
* These prices use the current margin snapshot and do not simulate any future
* fills. They are the canonical value to compare against program/Hawkeye
* output for the current state.
*/
declare const computeSubaccountLiquidationPricesFromMargin: (subaccount: SubaccountMarginResult, marketsBySymbol: NormalizedMarketParamsBySymbol) => SubaccountLiquidationPricesResult;
/**
* Computes Hawkeye-compatible static liquidation prices for every subaccount
* in a trader margin result.
*/
declare const computeTraderLiquidationPricesFromMargin: (trader: TraderMarginResult, marketsBySymbol: NormalizedMarketParamsBySymbol) => TraderLiquidationPricesResult;
/**
* Computes one market's static/current-state liquidation price from a margin
* result.
*
* The returned boundary assumes only the target-market mark changes. Resting
* orders affect current maintenance margin through the supplied margin result,
* but they do not fill along the price path.
*/
declare const computeMarketLiquidationPriceFromMargin: (market: MarketMarginResult, subaccount: SubaccountMarginResult, marketParams: NormalizedMarketParams) => MarketLiquidationPriceResult | null;
/**
* Aggregates resting orders into the limit-order margin state used by the
* liquidation predicates. Best-price sentinels are built relative to the
* given mark: only orders that could cross at that mark reserve fill-loss
* margin, mirroring the canonical adverse-only sentinel semantics.
*/
declare const aggregateLimitOrderStateFromOrders: (orders: ProjectedLiquidationOrderInput[], basePositionLots: bigint, markPriceTicks: bigint) => LiquidationLimitOrderState;
/**
* A resting order considered by the projected liquidation path.
*
* Only visible target-market orders are needed here. The projected path will
* consider non-reduce-only orders that increase the current position direction
* and will ignore reduce-only or opposite-side orders.
*/
interface ProjectedLiquidationOrderInput {
  side: "bid" | "ask";
  priceTicks: bigint;
  baseLotsRemaining: bigint;
  reduceOnly: boolean;
}
/** A resting-order fill applied along the projected liquidation path. */
interface ProjectedLiquidationFill {
  side: "bid" | "ask";
  priceTicks: bigint;
  baseLots: bigint;
}
/**
* Result of the projected (path-dependent) liquidation price calculation.
*
* `liquidationPriceTicks` is `null` when the account cannot become
* liquidatable at any tick in the adverse direction, even after every
* projected fill is applied. `staticLiquidationPriceTicks` is the ordinary
* current-state boundary for the same inputs, computed as the projection's
* first path segment.
*
* When `fills` is empty, the projected and static boundaries are the same.
* When `fills` is non-empty, `liquidationPriceTicks` is a scenario estimate for
* the post-fill account state and should be displayed as projected risk rather
* than as the canonical Hawkeye liquidation price.
*/
interface ProjectedLiquidationResult {
  liquidationPriceTicks: bigint | null;
  staticLiquidationPriceTicks: bigint | null;
  /** Fills applied before the boundary, in path order. */
  fills: ProjectedLiquidationFill[];
}
/**
* Inputs for {@link computeProjectedLiquidation}.
*
* The portfolio fields carry the same aggregates the static liquidation search
* uses; the target fields are the target market's contribution to those
* aggregates at the current mark. The first path segment therefore starts from
* the same account state as {@link computeMarketLiquidationPriceFromMargin}.
*/
interface ProjectedLiquidationInput {
  basePositionLots: bigint;
  virtualQuotePositionLots: bigint;
  /**
  * Target-market limit-order margin state for the current state (canonical
  * when available).
  */
  limitOrderState: LiquidationLimitOrderState;
  /** The trader's visible resting orders in the target market. */
  visibleOrders: ProjectedLiquidationOrderInput[];
  collateralBalanceQuoteLots: bigint;
  portfolioUnsettledFundingQuoteLots: bigint;
  portfolioDiscountedUnrealizedPnlQuoteLots: bigint;
  portfolioMaintenanceMarginQuoteLots: bigint;
  targetDiscountedUnrealizedPnlQuoteLots: bigint;
  targetMaintenanceMarginQuoteLots: bigint;
}
/**
* Computes a projected liquidation price by re-solving the static boundary
* after simulating the trader's own risk-increasing resting orders filling
* along the adverse price path.
*
* This answers a different question than the static/Hawkeye liquidation price.
* Static liquidation asks where the current state becomes liquidatable if only
* the mark changes. Projected liquidation asks where the trader would become
* liquidatable if the mark trades through their position-side resting orders,
* those orders fill at their limit prices, and each post-fill state is
* re-evaluated.
*
* Use the projected value as a risk/explainer estimate for dashboards,
* portfolio tools, and pre-trade education when resting orders can materially
* change the future position. Do not use it as the source of truth for current
* liquidation eligibility or for parity with Hawkeye/program output; keep the
* static value visible for that.
*
* The path model is deliberately minimal and deterministic:
* - Only non-reduce-only orders on the position side fill (bids for a long,
*   asks for a short), fully and exactly at their limit price, most adverse
*   first. Fees, slippage, contra liquidity, trigger orders, and
*   opposite-side (risk-reducing) fills are not modeled.
* - Fills extend the position in its current direction, so no PnL is
*   realized and collateral stays constant; funding is treated as settled at
*   the current rate.
* - Non-target markets stay fixed at their snapshot aggregates, exactly like
*   the static liquidation search.
*
* When no orders would fill before the boundary this returns the static
* result.
*/
declare const computeProjectedLiquidation: (input: ProjectedLiquidationInput, marketParams: NormalizedMarketParams) => ProjectedLiquidationResult;
/** Per-market projected liquidation result with display USD at the edge. */
interface MarketProjectedLiquidationResult {
  symbol: string;
  basePositionLots: string;
  liquidationPriceUsd: number | null;
  liquidationPriceTicks: string | null;
  staticLiquidationPriceTicks: string | null;
  fills: ProjectedLiquidationFill[];
}
interface SubaccountProjectedLiquidationResult {
  subaccountIndex: number;
  positions: MarketProjectedLiquidationResult[];
}
/**
* Computes the projected liquidation price for one market from computed margin
* results, mirroring {@link computeMarketLiquidationPriceFromMargin}.
*
* Use this alongside the static market liquidation price to show the difference
* between "current state" and "position-side orders fill first" risk. Returns
* `null` for markets without a position.
*/
declare const computeMarketProjectedLiquidationFromMargin: (market: MarketMarginResult, subaccount: SubaccountMarginResult, marketParams: NormalizedMarketParams, compute?: (input: ProjectedLiquidationInput, marketParams: NormalizedMarketParams) => ProjectedLiquidationResult) => MarketProjectedLiquidationResult | null;
/**
* Computes projected liquidation prices for every market with a position in
* the subaccount, mirroring
* {@link computeSubaccountLiquidationPricesFromMargin}.
*
* These values are scenario estimates and are additive to the static prices,
* not replacements. Pass a memoized `compute` from
* {@link createProjectedLiquidationCalculator} to reuse results across small
* target-market mark moves.
*/
declare const computeSubaccountProjectedLiquidationFromMargin: (subaccount: SubaccountMarginResult, marketsBySymbol: NormalizedMarketParamsBySymbol, compute?: (input: ProjectedLiquidationInput, marketParams: NormalizedMarketParams) => ProjectedLiquidationResult) => SubaccountProjectedLiquidationResult;
/**
* Creates a memoizing wrapper around {@link computeProjectedLiquidation}.
*
* This is useful for live dashboards that display projected liquidation
* alongside mark updates. It avoids re-running the path simulation while the
* account state is unchanged and the mark remains on the safe side of the
* static boundary.
*
* The projected boundary is a function of the account state, not of the
* target market's mark: while the account stays non-liquidatable at the
* current mark, a target-market mark move changes neither the fill ladder
* nor any path segment's boundary. Cached results are therefore keyed on
* every input except the mark and reused while the mark stays on the safe
* side of the cached static boundary. Any change to positions, orders,
* collateral, funding, or other-market aggregates changes the key and
* recomputes.
*/
declare const createProjectedLiquidationCalculator: (options?: {
  maxCacheEntries?: number;
}) => ((input: ProjectedLiquidationInput, marketParams: NormalizedMarketParams) => ProjectedLiquidationResult);
//#endregion
//#region src/margin/compute.d.ts
interface MarketParamsBySymbol {
  [symbol: string]: MarketParams;
}
declare const buildMarketParamsBySymbol$1: (markets: MarketParams[]) => MarketParamsBySymbol;
interface MarginCalculator {
  markets: NormalizedMarketParamsBySymbol;
  computeTraderMargin: (inputs: TraderMarginInputs, options?: MarginCalculationOptions) => TraderMarginResult;
  computeSubaccountMargin: (inputs: SubaccountMarginInputs, options?: MarginCalculationOptions) => SubaccountMarginResult;
  computeTraderMarginFromInputs: (inputs: TraderMarginInputs, options?: MarginCalculationOptions) => TraderMarginResult;
  computeSubaccountMarginFromInputs: (inputs: SubaccountMarginInputs, options?: MarginCalculationOptions) => SubaccountMarginResult;
  computeTraderLiquidationPricesFromInputs: (inputs: TraderMarginInputs) => TraderLiquidationPricesResult;
  computeSubaccountLiquidationPricesFromInputs: (inputs: SubaccountMarginInputs) => SubaccountLiquidationPricesResult;
  simulateMargin: (inputs: SimulateMarginInput) => SimulateMarginResult;
  simulateMarginScenarios: (inputs: SimulateMarginScenariosInput) => SimulateMarginScenariosResult;
  simulatePositionFill: (inputs: SimulatePositionFillInput) => SimulatedPositionFillResult;
}
declare const createMarginCalculator: (markets: MarketParams[]) => MarginCalculator;
declare const computeTraderMargin: (inputs: TraderMarginInputs, marketsBySymbol: NormalizedMarketParamsBySymbol, options?: MarginCalculationOptions) => TraderMarginResult;
declare const computeSubaccountMargin: (inputs: SubaccountMarginInputs, marketsBySymbol: NormalizedMarketParamsBySymbol, options?: MarginCalculationOptions) => SubaccountMarginResult;
declare const computeTraderMarginFromInputs: (inputs: TraderMarginInputs, marketsBySymbol: NormalizedMarketParamsBySymbol, options?: MarginCalculationOptions) => TraderMarginResult;
declare const computeSubaccountMarginFromInputs: (inputs: SubaccountMarginInputs, marketsBySymbol: NormalizedMarketParamsBySymbol, options?: MarginCalculationOptions) => SubaccountMarginResult;
declare const computeTraderLiquidationPricesFromInputs: (inputs: TraderMarginInputs, marketsBySymbol: NormalizedMarketParamsBySymbol) => TraderLiquidationPricesResult;
declare const computeSubaccountLiquidationPricesFromInputs: (inputs: SubaccountMarginInputs, marketsBySymbol: NormalizedMarketParamsBySymbol) => SubaccountLiquidationPricesResult;
type MarginSimulationMode = "cross" | "isolated";
interface SimulatePositionFillInput {
  subaccount: SubaccountMarginInputs;
  symbol: string;
  side: "bid" | "ask";
  baseLots: string;
  priceTicks: string;
  feeQuoteLots?: string;
  marginMode?: MarginSimulationMode;
  isolatedCollateralBalanceQuoteLots?: string;
}
interface SimulatedPositionFillResult {
  marginMode: MarginSimulationMode;
  symbol: string;
  priceTicks: string;
  priceUsd: number;
  realizedPnlQuoteLots: string;
  feeQuoteLots: string;
  projectedPosition: MarginPositionState | null;
  projectedSubaccountInput: SubaccountMarginInputs;
  margin: SubaccountMarginResult;
  liquidationPrice: MarketLiquidationPriceResult | null;
}
type MarginSimulationAction = {
  type: "fillPosition";
  symbol: string;
  side: "bid" | "ask";
  baseLots: string;
  priceTicks: string;
  feeQuoteLots?: string;
} | {
  /**
  * Close part or all of the current position with a simulated fill. The
  * close size is `|position| * fractionBps / 10_000` (floor, default the
  * full position) and the side opposes the current position. When
  * `priceTicks` is omitted, the current scenario mark price is used.
  */
  type: "closePosition";
  symbol: string;
  fractionBps?: string;
  priceTicks?: string;
  feeQuoteLots?: string;
} | {
  type: "placeLimitOrder";
  symbol: string;
  orderSequenceNumber: string;
  side: "bid" | "ask";
  priceTicks: string;
  sizeLots: string;
  initialSizeLots?: string;
  reduceOnly?: boolean;
  isStopLoss?: boolean;
  isStopLossDirection?: boolean;
} | {
  type: "cancelOrder";
  symbol: string;
  orderSequenceNumber: string;
} | {
  type: "cancelAllOrders";
  symbol?: string;
} | {
  type: "adjustCollateral";
  quoteLotsDelta: string;
} | {
  type: "setCollateral";
  quoteLots: string;
} | {
  type: "settleFunding";
  symbol?: string;
} | {
  type: "applyFundingPayment";
  symbol: string;
  quoteLots: string;
} | {
  type: "setMarkPrice";
  symbol: string;
  markPriceTicks: string;
} | {
  /**
  * Move the mark price by a signed basis-point delta relative to the
  * current scenario mark price: `new = current * (10_000 + delta) /
  * 10_000` (truncated). The result must stay a positive valid tick price.
  */
  type: "moveMarkPrice";
  symbol: string;
  percentDeltaBps: string;
};
type MarginSimulationActionReport = {
  type: "fillPosition";
  symbol: string;
  priceTicks: string;
  priceUsd: number;
  realizedPnlQuoteLots: string;
  feeQuoteLots: string;
  settledFundingQuoteLots: string;
  projectedPosition: MarginPositionState | null;
} | {
  type: "closePosition";
  symbol: string;
  closedBaseLots: string;
  priceTicks: string;
  priceUsd: number;
  realizedPnlQuoteLots: string;
  feeQuoteLots: string;
  settledFundingQuoteLots: string;
  projectedPosition: MarginPositionState | null;
} | {
  type: "placeLimitOrder";
  symbol: string;
  orderSequenceNumber: string;
  settledFundingQuoteLots: string;
} | {
  type: "cancelOrder";
  symbol: string;
  orderSequenceNumber: string;
  removed: boolean;
  settledFundingQuoteLots: string;
} | {
  type: "cancelAllOrders";
  symbol?: string;
  removed: number | null;
  settledFundingQuoteLots: string;
} | {
  type: "adjustCollateral";
  quoteLotsDelta: string;
} | {
  type: "setCollateral";
  previousQuoteLots: string;
  newQuoteLots: string;
} | {
  type: "settleFunding";
  symbol?: string;
  settledFundingQuoteLots: string;
} | {
  type: "applyFundingPayment";
  symbol: string;
  fundingPaymentQuoteLots: string;
} | {
  type: "setMarkPrice";
  symbol: string;
  previousMarkPriceTicks: string;
  newMarkPriceTicks: string;
} | {
  type: "moveMarkPrice";
  symbol: string;
  percentDeltaBps: string;
  previousMarkPriceTicks: string;
  newMarkPriceTicks: string;
};
interface MarginSimulationDelta {
  collateralBalanceQuoteLots: string;
  effectiveCollateralQuoteLots: string;
  initialMarginQuoteLots: string;
  maintenanceMarginQuoteLots: string;
  unrealizedPnlQuoteLots: string;
  unsettledFundingQuoteLots: string;
}
interface SimulateMarginInput {
  subaccount: SubaccountMarginInputs;
  actions: MarginSimulationAction[];
  marginMode?: MarginSimulationMode;
  isolatedSymbol?: string;
  isolatedCollateralBalanceQuoteLots?: string;
  /**
  * Mark prices (in ticks) to use instead of the market-parameter marks for
  * the whole simulation, including the `before` margin. Use this to compute
  * against caller-supplied prices (e.g. API price overrides). To model a mark
  * move as part of the scenario itself, use the `setMarkPrice` or
  * `moveMarkPrice` actions instead.
  */
  markPriceOverrides?: {
    [symbol: string]: string;
  };
}
interface SimulateMarginResult {
  marginMode: MarginSimulationMode;
  before: SubaccountMarginResult;
  after: SubaccountMarginResult;
  delta: MarginSimulationDelta;
  projectedSubaccountInput: SubaccountMarginInputs;
  liquidationPrices: SubaccountLiquidationPricesResult;
  actionReports: MarginSimulationActionReport[];
}
/**
* A labeled action list applied on top of the shared base state in
* `simulateMarginScenariosFromInputs`.
*/
interface MarginScenario {
  label: string;
  actions: MarginSimulationAction[];
}
interface SimulateMarginScenariosInput {
  subaccount: SubaccountMarginInputs;
  /** Actions applied once to form the shared baseline every scenario starts
  * from. */
  baseActions?: MarginSimulationAction[];
  scenarios: MarginScenario[];
  marginMode?: MarginSimulationMode;
  isolatedSymbol?: string;
  isolatedCollateralBalanceQuoteLots?: string;
  /** Mark prices (in ticks) to use instead of the market-parameter marks for
  * the whole batch, including the `before` and base margins. */
  markPriceOverrides?: {
    [symbol: string]: string;
  };
}
/**
* One scenario outcome. `simulation.before` is the shared post-base-action
* margin, so `simulation.delta` isolates the scenario's own effect.
*/
interface MarginScenarioResult {
  label: string;
  simulation: SimulateMarginResult;
}
interface SimulateMarginScenariosResult {
  marginMode: MarginSimulationMode;
  /** Margin before base actions and scenarios (after mark-price overrides). */
  before: SubaccountMarginResult;
  /** Margin after base actions; every scenario branches from this state. */
  base: SubaccountMarginResult;
  baseActionReports: MarginSimulationActionReport[];
  scenarios: MarginScenarioResult[];
}
/**
* Simulates a fully filled position change at `priceTicks` and recomputes the
* resulting margin and liquidation price. The provided price is treated as the
* exact fill price; slippage is intentionally ignored. Pass `feeQuoteLots`
* when projecting a fill path that deducts trading fees from collateral.
*/
declare const simulatePositionFillFromInputs: (input: SimulatePositionFillInput, marketsBySymbol: NormalizedMarketParamsBySymbol) => SimulatedPositionFillResult;
declare const simulateMarginFromInputs: (input: SimulateMarginInput, marketsBySymbol: NormalizedMarketParamsBySymbol) => SimulateMarginResult;
/**
* Simulates independent labeled scenarios that all branch from one shared
* baseline (`baseActions` applied to the subaccount). Each scenario's
* `simulation.before` is the shared post-base margin, so scenario deltas
* isolate the scenario's own effect. This maps 1:1 onto batched what-if API
* requests (e.g. price ladders or order previews).
*/
declare const simulateMarginScenariosFromInputs: (input: SimulateMarginScenariosInput, marketsBySymbol: NormalizedMarketParamsBySymbol) => SimulateMarginScenariosResult;
//#endregion
//#region src/margin/marketParamsStore.d.ts
type MissingPriceBehavior = "error" | "skip" | "zero";
interface MarketParamsBuildOptions {
  missingPriceBehavior?: MissingPriceBehavior;
}
interface MarginMarketsClient {
  getMarkets(): Promise<MarketsResponse>;
  getMarket(symbol: string): Promise<MarketResponse>;
}
interface MarginClientWithMarketsProperty {
  markets: MarginMarketsClient;
}
interface MarginClientWithMarketsMethod {
  markets(): MarginMarketsClient;
}
type MarginClient = MarginClientWithMarketsProperty | MarginClientWithMarketsMethod;
interface MarketPriceSource<ClientType extends MarginClient = MarginClient> {
  getMarkPrices(symbols: string[], client: ClientType): Promise<Record<string, number | string | null>>;
}
interface MarginMarketParamsSnapshot {
  paramsBySymbol: MarketParamsBySymbol;
  updatedAt: number;
  slot?: number;
}
interface MarginMarketParamsStoreOptions<ClientType extends MarginClient = MarginClient> {
  client: ClientType;
  ttlMs?: number;
  autoRefreshIntervalMs?: number;
  missingPriceBehavior?: MissingPriceBehavior;
  priceSource?: MarketPriceSource<ClientType>;
  now?: () => number;
}
declare const priceUsdToTicks: (priceUsd: number | string, units: {
  baseLotsDecimals: number;
  tickSizeInQuoteLotsPerBaseLot: number;
}) => string;
declare const buildMarketParamsFromSummary: (market: MarketSummary, markPriceUsd: number | string | null | undefined, opts?: MarketParamsBuildOptions) => MarketParams | null;
declare const buildMarketParamsBySymbol: (markets: MarketSummary[], markPricesBySymbol: Record<string, number | string | null>, opts?: MarketParamsBuildOptions) => MarketParamsBySymbol;
declare class MarginMarketParamsStore<ClientType extends MarginClient = MarginClient> {
  private client;
  private ttlMs;
  private autoRefreshIntervalMs?;
  private priceSource;
  private missingPriceBehavior;
  private now;
  private refreshPromise;
  private lastSnapshot;
  private lastMarkets;
  private listeners;
  private timer;
  constructor(opts: MarginMarketParamsStoreOptions<ClientType>);
  subscribe(listener: (snapshot: MarginMarketParamsSnapshot) => void): () => void;
  getMarketParamsBySymbol(): Promise<MarketParamsBySymbol>;
  getSnapshot(): Promise<MarginMarketParamsSnapshot>;
  refresh(): Promise<MarginMarketParamsSnapshot>;
  updateMarkPrices(markPricesBySymbol: Record<string, number | string | null>): void;
  startAutoRefresh(): void;
  stopAutoRefresh(): void;
  private isExpired;
  private refreshInternal;
  private updateSnapshot;
}
//#endregion
//#region src/margin/inputs.d.ts
/**
* Aggregate active orders into a `LimitOrderMarginState`.
*
* `basePositionLots` is the signed base-lot position; reduce-only totals are
* capped by the position they can actually reduce (a reduce-only ask can only
* reduce a long, a reduce-only bid only a short), mirroring the canonical
* `From<&TraderPositionState>`. Without the cap a large reduce-only order
* against a small opposite position would over-reserve adverse-fill margin.
*/
declare const buildLimitOrderMarginStateFromOrders: (orders: LimitOrderMarginInput[], basePositionLots?: bigint) => LimitOrderMarginState;
declare const buildLimitOrderMarginStateFromOrdersAtMark: (orders: LimitOrderMarginInput[], basePositionLots: bigint | undefined, markPriceTicks: bigint) => LimitOrderMarginState;
//#endregion
//#region src/margin/snapshot.d.ts
interface MarginSnapshotMarketLimitOrderRow {
  orderSequenceNumber: string;
  side: "bid" | "ask";
  priceTicks: string;
  sizeRemainingLots: string;
  initialSizeLots: string;
  reduceOnly: boolean;
  isStopLoss?: boolean;
  isStopLossDirection?: boolean;
  status?: string;
}
interface MarginSnapshotLimitOrderEvent {
  symbol: string;
  orders?: MarginSnapshotMarketLimitOrderRow[];
}
interface MarginSnapshotPosition {
  symbol: string;
  basePositionLots: string;
  virtualQuotePositionLots: string;
  entryPriceTicks: string;
  unsettledFundingQuoteLots: string;
  accumulatedFundingQuoteLots: string;
}
interface MarginSnapshotSubaccount {
  subaccountIndex: number;
  collateral?: string | null;
  positions?: MarginSnapshotPosition[];
  orders?: MarginSnapshotLimitOrderEvent[];
}
interface MarginTraderSnapshotMessage {
  authority: string;
  traderPdaIndex: number;
  messageType: "snapshot";
  subaccounts?: MarginSnapshotSubaccount[];
}
interface MarginTraderStateSnapshotMessage {
  authority: string;
  traderPdaIndex: number;
  messageType: "snapshot" | "delta";
  subaccounts?: MarginSnapshotSubaccount[];
}
declare const buildMarginPositionStateFromSnapshot: (position: MarginSnapshotPosition) => MarginPositionState;
declare const buildMarketMarginInputsFromSnapshot: (symbol: string, position: MarginSnapshotPosition | undefined, orders: MarginSnapshotMarketLimitOrderRow[]) => MarketMarginInputs;
declare const buildSubaccountMarginInputsFromSnapshot: (subaccount: MarginSnapshotSubaccount) => SubaccountMarginInputs;
declare const buildTraderMarginInputsFromSnapshot: (message: MarginTraderSnapshotMessage | MarginTraderStateSnapshotMessage) => TraderMarginInputs;
declare namespace index_d_exports {
  export { ACTIVATE_REFERRAL_TX_STATUSES, APISpline, AckBeforeTimestampBody, AckBeforeTimestampBodySchema, AckNotificationItem, AckNotificationItemSchema, AckNotificationsBody, AckNotificationsBodySchema, ActivateInviteRequest, ActivateInviteRequestSchema, ActivateInviteResponse, ActivateInviteResponseSchema, ActivateReferralRequest, ActivateReferralRequestSchema, ActivateReferralTxRequest, ActivateReferralTxRequestSchema, ActivateReferralTxResponse, ActivateReferralTxResponseSchema, ActivateReferralTxStatus, ActiveTraderView, ActiveTraderViewSchema, AdlDetails, AdlNotification, AdminNotificationItem, AggregatedTrades, ApiCandle, ApiCandleSchema, ApiInstructionAccountMeta, ApiInstructionAccountMetaSchema, ApiInstructionResponse, ApiInstructionResponseSchema, AuthoritySet, AuthoritySetSchema, BackstopLiquidationDetails, BackstopLiquidationNotification, BuildActivateReferralTxRequestParams, BuildActivateReferralTxRequestResult, BuildActivateReferralTxRequestWithClientParams, BuildReferralActivationTransactionParams, BuildRegisterIxsRequest, BuildRegisterIxsRequestSchema, BuildRegisterIxsResponse, BuildRegisterIxsResponseSchema, CancelConditionalOrderExecutionDirection, CancelConditionalOrderExecutionDirectionSchema, CancelConditionalOrderRequest, CancelConditionalOrderRequestSchema, CancelStopLossOrderExecutionDirection, CancelStopLossOrderExecutionDirectionSchema, CancelStopLossOrderRequest, CancelStopLossOrderRequestSchema, CapabilityAccess, CheckWalletResponse, CheckWalletResponseSchema, CloseMatchedPositionsEventData, CloseMatchedPositionsEventDataSchema, CollateralEvent, CollateralEventSchema, CollateralEventType, CollateralHistoryRequest, CollateralHistoryResponse, CollateralHistoryResponseSchema, CommodityMarketCalendarResponse, CommodityMarketCalendarResponseSchema, CommodityMarketCalendarView, CommodityMarketCalendarViewSchema, CommodityMarketDaySchedule, CommodityMarketDayScheduleSchema, CommodityMarketHoursRange, CommodityMarketHoursRangeSchema, CommodityMarketSessionRange, CommodityMarketSessionRangeSchema, CommodityMarketStateView, CommodityMarketStateViewSchema, ConditionalOrderExecutedDetails, ConditionalOrderExecutedNotification, ConditionalTriggerRequest, ConditionalTriggerRequestSchema, CooldownStatus, CooldownStatusSchema, CurrentOrderState, EVENT_NOTIFICATION_TYPES, EscrowActionView, EscrowActionViewSchema, EventNotificationItem, EventNotificationType, ExchangeConfig, ExchangeConfigSchema, ExchangeKeys, ExchangeKeysSchema, ExchangeLeverageTier, ExchangeLeverageTierSchema, ExchangeMarketConfig, ExchangeMarketConfigSchema, ExchangeMarketSnapshot, ExchangeMarketSnapshotSchema, ExchangeRiskFactors, ExchangeRiskFactorsSchema, ExchangeSnapshotEncoding, ExchangeSnapshotEncodingSchema, ExchangeSnapshotView, ExchangeSnapshotViewSchema, ExchangeStateSnapshot, ExchangeStateSnapshotSchema, ExchangeStatusView, ExchangeStatusViewSchema, ExchangeViewCommodityMetadata, ExchangeViewCommodityMetadataSchema, ExchangeViewMarketPriceBand, ExchangeViewMarketPriceBandSchema, ExchangeWsCommodityMetadata, ExchangeWsCommodityMetadataSchema, ExchangeWsFeeConfig, ExchangeWsFeeConfigSchema, ExchangeWsFundingConfig, ExchangeWsFundingConfigSchema, ExchangeWsLeverageTier, ExchangeWsLeverageTierSchema, ExchangeWsMarkPriceParameters, ExchangeWsMarkPriceParametersSchema, ExchangeWsMarketPriceBand, ExchangeWsMarketPriceBandSchema, ExchangeWsRiskActionPriceValidityRules, ExchangeWsRiskActionPriceValidityRulesSchema, ExchangeWsValidationRule, ExchangeWsValidationRuleSchema, FillRecord, FillRecordSchema, FillsResponse, FillsResponseSchema, FundingHourlyEvent, FundingHourlyEventSchema, FundingHourlyHistoryResponse, FundingHourlyHistoryResponseSchema, FundingHourlyRequest, FundingOverviewPoint, FundingOverviewPointSchema, FundingOverviewRequest, FundingOverviewResponse, FundingOverviewResponseSchema, FundingOverviewSeries, FundingOverviewSeriesSchema, FundingRateHistoryRequest, FundingRateHistoryResponse, FundingRateHistoryResponseSchema, FundingRatePoint, FundingRatePointSchema, GeneralNotificationItem, GetNotificationsQuery, GetNotificationsQuerySchema, GetNotificationsResponse, GetNotificationsResponseSchema, GlobalFeeView, GlobalFeeViewSchema, HistoricalValuesRequest, IntendedOrder, L2Orderbook, L2OrderbookSchema, LatestMarketStatsResponse, LatestMarketStatsResponseSchema, LatestMarketsStatsResponse, LatestMarketsStatsResponseSchema, LeverageTierSchema, LimitOrder, LimitOrderSchema, LiquidationDetails, LiquidationNotification, LiquidationTransferEventData, LiquidationTransferEventDataSchema, MarketCalendar, MarketCalendarDaySchedule, MarketCalendarDayScheduleSchema, MarketCalendarHoursRange, MarketCalendarHoursRangeSchema, MarketCalendarKind, MarketCalendarKindSchema, MarketCalendarListResponse, MarketCalendarListResponseSchema, MarketCalendarRecord, MarketCalendarRecordSchema, MarketCalendarResponse, MarketCalendarResponseSchema, MarketCalendarSchema, MarketCalendarStateView, MarketCalendarStateViewSchema, MarketCalendarSummary, MarketCalendarSummarySchema, MarketCalendarView, MarketCalendarViewSchema, MarketFees, MarketFeesSchema, MarketFillRecord, MarketFillRecordSchema, MarketFillsResponse, MarketFillsResponseSchema, MarketLeverageTier, MarketPositionSnapshot, MarketPositionSnapshotSchema, MarketPublicMetadata, MarketPublicMetadataSchema, MarketResponse, MarketResponseSchema, MarketStatsHistoryParams, MarketStatsHistoryResponse, MarketStatsHistoryResponseSchema, MarketStatsPoint, MarketStatsPointSchema, MarketStatsSnapshot, MarketStatsSnapshotSchema, MarketSummary, MarketSummarySchema, MarketTradeHistoryRequest, MarketUnits, MarketUnitsSchema, MarketView, MarketViewSchema, MarketsResponse, MarketsResponseSchema, NextCommodityMarketTransition, NextCommodityMarketTransitionSchema, NextMarketCalendarTransition, NextMarketCalendarTransitionSchema, NotificationItem, NotificationItemSchema, OrderDetailsResponse, OrderDetailsResponseSchema, OrderFill, OrderFillEventData, OrderFillEventDataSchema, OrderFilledDetails, OrderFilledNotification, OrderHistoryItem, OrderHistoryItemSchema, OrderHistoryRequest, OrderHistoryResponse, OrderHistoryResponseSchema, OrderHistoryV2Item, OrderHistoryV2Request, OrderHistoryV2Response, OrderHistoryV2ResponseSchema, OrderModifiedEvent, OrderModifiedEventData, OrderModifiedEventDataSchema, OrderStatus, OrderbookLevel, OrderbookLevelSchema, OrderbookLevelTuple, OrderbookQueryParams, OrderbookQueryParamsSchema, OrderbookResponse, OrderbookResponseSchema, OrderbookView, OrderbookViewSchema, PendingEscrowRequestView, PendingEscrowRequestViewSchema, PlaceAttachedConditionalOrderRequest, PlaceAttachedConditionalOrderRequestSchema, PlaceIsolatedLimitOrderRequest, PlaceIsolatedLimitOrderRequestSchema, PlaceIsolatedLimitOrderWithConditionalsRequest, PlaceIsolatedLimitOrderWithConditionalsRequestSchema, PlaceIsolatedMarketOrderRequest, PlaceIsolatedMarketOrderRequestSchema, PlaceIsolatedOrderEnhancedInstructionsResponse, PlaceIsolatedOrderEnhancedResponse, PlaceIsolatedOrderEnhancedResponseSchema, PlacePositionConditionalOrderRequest, PlacePositionConditionalOrderRequestSchema, PlaceStopLossOrderRequest, PlaceStopLossOrderRequestSchema, PlacedOrder, PnLEvent, PnlDataPoint, PnlDataPointSchema, PortfolioValueDataPoint, PortfolioValueDataPointSchema, Position, PositionSchema, PriceData, PriceDataSchema, PriceHistoryParams, PriceHistoryResponse, PriceHistoryResponseSchema, PricePoint, PricePointSchema, ReferralActivationExchangeAccounts, ReferralActivationPermissionResponse, ReferralActivationPermissionResponseSchema, ReferralActivationRpc, ReferralActivationSignedTransaction, ReferralActivationTraderState, ReferralActivationTraderStatus, ReferralActivationTransaction, ReferralActivationTransactionBuild, ReferralActivationTransactionSigner, ReferralActivationTransactionSignerContext, RegisterIxAccountMeta, RegisterIxAccountMetaSchema, RegisterIxInstruction, RegisterIxInstructionSchema, RiskEngineCancelOrderDetails, RiskEngineCancelOrderNotification, RiskFactors, RiskFactorsSchema, RiskState, RiskTier, SendRegisterIxsRequest, SendRegisterIxsRequestSchema, SendRegisterIxsResponse, SendRegisterIxsResponseSchema, SerializableTransactionLike, ServerBuiltInstruction, SplineRegion, SplineRegionSchema, SplineSchema, SplinesView, SplinesViewSchema, StopLossExecutedDetails, StopLossExecutedNotification, TpSlOrderConfig, TpSlOrderConfigSchema, TradeEventData, TradeEventDataSchema, TradeHistoryRequest, TradeHistoryV2Item, TradeHistoryV2ItemSchema, TradeHistoryV2Response, TradeHistoryV2ResponseSchema, TraderActivityState, TraderCapabilities, TraderCapabilitiesMetadata, TraderCapabilitiesMetadataSchema, TraderCapabilitiesSchema, TraderCapabilityDescriptor, TraderCapabilityDescriptorSchema, TraderFundingHistoryRequest, TraderFundingHistoryResponse, TraderFundingHistoryResponseSchema, TraderMarketPnLPoint, TraderMarketPnLPointSchema, TraderMarketPnLQueryParams, TraderMarketPnLSeries, TraderMarketPnLSeriesSchema, TraderStateCapabilities, TraderStateCapabilitiesSchema, TraderStateConditionalStopLossTrigger, TraderStateConditionalTakeProfitTrigger, TraderStateConditionalTrigger, TraderStateLimitOrderEvent, TraderStateMarketLimitOrderRow, TraderStateOrderHistoryDelta, TraderStatePositionDelta, TraderStatePositionRow, TraderStatePositionSnapshot, TraderStateRequest, TraderStateResponse, TraderStateResponseSchema, TraderStateRowChangeKind, TraderStateServerMessage, TraderStateServerMessageSchema, TraderStateSide, TraderStateSnapshot, TraderStateSnapshotResponse, TraderStateSnapshotResponseSchema, TraderStateSnapshotSchema, TraderStateSplineDelta, TraderStateSplineRow, TraderStateSplineSnapshot, TraderStateStopLossOrderKind, TraderStateStopLossTrigger, TraderStateSubaccountDelta, TraderStateSubaccountDeltaSchema, TraderStateSubaccountSnapshot, TraderStateSubaccountSnapshotSchema, TraderStateTakeProfitTrigger, TraderStateTickRegion, TraderStateTradeHistoryDelta, TraderStateTrigger, TraderStateTriggerDelta, TraderStateTriggerRow, TraderStateTriggerSnapshot, TraderView, TraderViewSchema, TradingCandlesQuery, TradingCandlesQuerySchema, UserAdlLiquidationHistoryPoint, UserBackstopLiquidationHistoryPoint, UserLiquidationHistoryBasePoint, UserLiquidationHistoryKind, UserLiquidationHistoryPoint, UserLiquidationHistoryPointSchema, UserLiquidationHistoryRequest, UserLiquidationHistoryResponse, UserLiquidationHistoryResponseSchema, UserLiquidationHistoryRole, UserLiquidationHistoryType, UserMarketLiquidationHistoryPoint, V1CandlesClient, V1CollateralClient, V1ExchangeClient, V1FundingClient, V1InviteClient, V1MarketsClient, V1NotificationsClient, V1OrderbookClient, V1OrdersClient, V1TradersClient, V1TradesClient, ValidateInviteRequest, ValidateInviteRequestSchema, ValidateInviteResponse, ValidateInviteResponseSchema, buildActivateReferralTxRequest, buildReferralActivationTransaction, getReferralActivationTraderState, hasReferralActivationCapabilities, referralActivationExchangeAccountsFromSnapshot, serializeReferralActivationSignedTransaction };
}
//#endregion
//#region src/ws/AsyncQueue.d.ts
type OverflowStrategy = "drop-oldest" | "drop-newest";
interface AsyncQueue<T> extends AsyncIterable<T> {
  push(v: T): boolean;
  close(): void;
  fail(e: unknown): void;
  size(): number;
  isClosed(): boolean;
  finished: Promise<void>;
}
declare const createAsyncQueue: <T>(capacity?: number, overflowStrategy?: OverflowStrategy, signal?: AbortSignal) => AsyncQueue<T>;
//#endregion
//#region src/ws/backoff.d.ts
type BackoffConfig = {
  baseMs: number;
  maxMs: number;
};
type BackoffJitter = "none" | "equal" | "full";
type BackoffComputeOpts = {
  jitter?: BackoffJitter;
  random?: () => number;
};
declare const computeBackoffMs: (attempt: number, backoff?: BackoffConfig, opts?: BackoffComputeOpts) => number;
//#endregion
//#region src/ws/debug.d.ts
declare const isWsDebugEnabled: () => boolean;
declare const debugWs: (message: string, details?: Record<string, unknown>) => void;
//#endregion
//#region src/ws/errorHandling/errors.d.ts
declare enum ErrorCode {
  CONNECTION_FAILED = "CONNECTION_FAILED",
  PARSE_ERROR = "PARSE_ERROR",
  INVALID_MESSAGE_FORMAT = "INVALID_MESSAGE_FORMAT",
  SCHEMA_VALIDATION_ERROR = "SCHEMA_VALIDATION_ERROR",
  WRONG_MARKET = "WRONG_MARKET",
  WRONG_SYMBOL = "WRONG_SYMBOL",
  INVALID_TIMESTAMP = "INVALID_TIMESTAMP",
  UNKNOWN_CHANNEL = "UNKNOWN_CHANNEL"
}
interface ErrorContext {
  subscriptionKey?: string;
  rawMessage?: unknown;
  detail?: string;
  operation?: string;
  timestamp: number;
  attempt?: number;
  maxAttempts?: number;
}
declare abstract class PhoenixWsError extends Error {
  readonly context: ErrorContext;
  readonly originalError: Error | undefined;
  abstract readonly code: ErrorCode;
  abstract readonly retryable: boolean;
  constructor(message: string, context: ErrorContext, originalError?: Error | undefined);
  toJSON(): {
    name: string;
    code: ErrorCode;
    message: string;
    retryable: boolean;
    context: ErrorContext;
    originalError: string | undefined;
    stack: string | undefined;
  };
}
declare class ConnectionError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class ParseError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class InvalidMessageFormatError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class SchemaValidationError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class WrongMarketError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class WrongSymbolError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class InvalidTimestampError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare class UnknownChannelError extends PhoenixWsError {
  readonly code: ErrorCode;
  readonly retryable: boolean;
}
declare const createConnectionError: (message: string, context?: Partial<ErrorContext>, originalError?: Error) => ConnectionError;
declare const createParseError: (message: string, rawMessage: unknown, context?: Partial<ErrorContext>, originalError?: Error) => ParseError;
declare const createSchemaValidationError: (message: string, rawMessage: unknown, context?: Partial<ErrorContext>, originalError?: Error) => SchemaValidationError;
declare const createWrongMarketError: (expectedMarket: string, receivedMarket: string, context?: Partial<ErrorContext>) => WrongMarketError;
declare const createWrongSymbolError: (expectedSymbol: string, receivedSymbol: string, context?: Partial<ErrorContext>) => WrongSymbolError;
declare const createUnknownChannelError: (channel: string, rawMessage: unknown, context?: Partial<ErrorContext>) => UnknownChannelError;
declare const createInvalidTimestampError: (unit: string, context?: Partial<ErrorContext>) => InvalidTimestampError;
declare const isPhoenixWsError: (error: unknown) => error is PhoenixWsError;
declare const isRetryableError: (error: unknown) => boolean;
//#endregion
//#region src/ws/errorHandling/ErrorSystem.d.ts
declare const handleError: (error: PhoenixWsError) => Promise<void>;
declare const initializeErrorSystem: () => void;
//#endregion
//#region src/ws/lifecycleMachine.d.ts
type WsCoreEffect = {
  type: "close_socket";
} | {
  type: "schedule_connect";
  waitMs: number;
};
type WsCoreErrorReason = "socket_error" | "socket_close";
type WsCoreError = {
  reason: WsCoreErrorReason;
  message?: string;
};
type WsCoreEvent = {
  type: "CONNECT_START";
} | {
  type: "SOCKET_OPEN";
} | {
  type: "SOCKET_CLOSE";
  message?: string;
} | {
  type: "SOCKET_ERROR";
  message?: string;
} | {
  type: "REQUEST_RECONNECT";
  hasSocket: boolean;
} | {
  type: "CLOSE_CLIENT";
} | {
  type: "CLEAR_EFFECTS";
};
declare class WsCoreLifecycleController {
  private actor;
  constructor(backoff: {
    baseMs: number;
    maxMs: number;
  });
  send(event: WsCoreEvent): void;
  drainEffects(): WsCoreEffect[];
  get isConnected(): boolean;
  get isClosing(): boolean;
  get reconnectAttempt(): number;
  get lastError(): WsCoreError | null;
  stop(): void;
}
//#endregion
//#region src/ws/plugins/default.d.ts
type PluginOptions = {
  onServerErrorFrame?: (message: WsServerErrorMessage) => void;
};
declare const createDefaultPlugins: (options?: PluginOptions) => PluginFactory[];
//#endregion
//#region src/ws/plugins/registry.d.ts
declare const createPluginRegistry: (plugins?: PluginFactory[]) => PluginRegistry;
//#endregion
//#region src/ws/messageHandler.d.ts
declare const createMessageHandler: (pluginRegistry: PluginRegistry) => (rawMessage: string, registry: Map<string, Subscription>) => Promise<void>;
//#endregion
//#region src/ws/numericSchemas.d.ts
declare const numericBigint: (label: string) => z.ZodType<bigint>;
//#endregion
//#region src/ws/url.d.ts
declare const toWebSocketUrl: (apiUrl: string, path?: string) => string;
//#endregion
//#region src/ws/WsClient.d.ts
declare const createWsClient: (opts: WsClientOpts) => WsClient;
declare namespace index_d_exports$3 {
  export { AllMidsAdapter, AllMidsAdapterOptions, AllMidsMsg, AllMidsMsgSchema, AllMidsPort, AllMidsUpdate, AllMidsUpdateSchema, AsyncQueue, BackoffComputeOpts, BackoffConfig, BackoffJitter, CancelRiskFactorUpdated, CandleMsg, CandleMsgSchema, CandleUpdate, CandleUpdateSchema, CandlesAdapter, CandlesAdapterOptions, CandlesPort, CommodityMetadataUpdated, ConnectionError, CooldownStatus, CustomSubscriptionDefinition, CustomSubscriptionDefinitions, ErrorCode, ErrorContext, ExchangeAdapter, ExchangeAdapterOptions, ExchangeDeltaMsg, ExchangeDeltaMsgSchema, ExchangeDeltaOp, ExchangeDeltaOpSchema, ExchangeEncodedSnapshotMsg, ExchangeEncodedSnapshotMsgSchema, ExchangeKeysUpdatedOp, ExchangeMarketParameterUpdate, ExchangeMarketParameterUpdateSchema, ExchangeMsg, ExchangeMsgSchema, ExchangePort, ExchangeSnapshotMsg, ExchangeSnapshotMsgSchema, ExchangeSnapshotReason, ExchangeStatusAdapter, ExchangeStatusAdapterOptions, ExchangeStatusChangedOp, ExchangeStatusMsg, ExchangeStatusMsgSchema, ExchangeStatusPayload, ExchangeStatusPort, ExchangeStatusUpdate, ExchangeStream, ExchangeWireMsg, ExchangeWireMsgSchema, FillData, FillDataSchema, FillUpdate, FillUpdateSchema, FillsAdapter, FillsAdapterOptions, FillsMsg, FillsMsgSchema, FillsPort, FundingParametersUpdated, FundingRateAdapter, FundingRateAdapterOptions, FundingRateMsg, FundingRateMsgSchema, FundingRatePort, FundingRateUpdate, FundingRateUpdateSchema, InvalidMessageFormatError, InvalidTimestampError, IsolatedOnlyUpdated, KeyExtractor, L2BookAdapter, L2BookAdapterOptions, L2BookMsg, L2BookMsgSchema, L2BookPort, L2BookSubscriptionOptions, L2BookUpdate, L2BookUpdateSchema, LeverageTiersUpdated, MarkPriceAdapter, MarkPriceAdapterOptions, MarkPriceMsg, MarkPriceMsgSchema, MarkPriceParametersUpdated, MarkPricePort, MarkPriceUpdate, MarketAdapter, MarketAdapterOptions, MarketAddedOp, MarketClosedOp, MarketDeletedOp, MarketFeesUpdated, MarketMetadataUpdatedOp, MarketMsg, MarketMsgSchema, MarketParameterUpdatedOp, MarketPort, MarketStats, MarketStatsAdapter, MarketStatsAdapterOptions, MarketStatsMsg, MarketStatsMsgSchema, MarketStatsPort, MarketStatsUpdate, MarketStatsUpdateSchema, MarketStatusChangedOp, MarketTombstonedOp, MarketUpdate, MarketUpdateSchema, MaxLiquidationSizeUpdated, MessageHandler, MessageHandlerPlugin, MessageValidator, NotificationMsg, NotificationMsgSchema, NotificationUpdate, NotificationsAdapter, NotificationsAdapterOptions, NotificationsPort, NotificationsSubscriptionParams, OpenInterestCapUpdated, OrderbookAdapter, OrderbookAdapterOptions, OrderbookMsg, OrderbookMsgSchema, OrderbookPort, OrderbookSnapshotUpdate, OrderbookSnapshotUpdateSchema, OrderbookSubscriptionOptions, OrderbookUpdate, OrderbookUpdateSchema, ParseError, PhoenixWsClient, PhoenixWsClientConfig, PhoenixWsError, PhoenixWsFacadeConfig, PhoenixWsTransportClient, PluginFactory, PluginRegistry, ProcessMessageContext, PublicAdapterOptions, RefreshableAsyncIterable, RegisteredSubscriptionAdapter, RegisteredSubscriptionAdapters, SchemaValidationError, Subscription, SubscriptionMessage, SubscriptionOptions, TraderActivityState, TraderSnapshotMessage, TraderStateAdapter, TraderStateAdapterOptions, TraderStateCapabilities, TraderStateConditionalStopLossTrigger, TraderStateConditionalTakeProfitTrigger, TraderStateMarketLimitOrderRow, TraderStateOrderHistoryDelta, TraderStatePort, TraderStatePositionDelta, TraderStatePositionRow, TraderStatePositionSnapshot, TraderStateRequest, TraderStateRowChangeKind, TraderStateServerMessage, TraderStateServerMessageSchema, TraderStateServerMessageToUpdateSchema, TraderStateSide, TraderStateSnapshot, TraderStateSnapshotResponse, TraderStateSnapshotResponseSchema, TraderStateSplineDelta, TraderStateSplineRow, TraderStateSplineSnapshot, TraderStateStopLossOrderKind, TraderStateStopLossTrigger, TraderStateSubaccountDelta, TraderStateSubaccountSnapshot, TraderStateTakeProfitTrigger, TraderStateTradeHistoryDelta, TraderStateTrigger, TraderStateTriggerDelta, TraderStateTriggerRow, TraderStateTriggerSnapshot, TraderStateUpdate, TraderStateUpdateSchema, UnknownChannelError, UnknownExchangeDeltaOp, UnknownMarketParameterUpdate, UpdateStreamConfig, UpdateStreamOptions, UpnlRiskFactorForWithdrawalsUpdated, UpnlRiskFactorUpdated, WrongMarketError, WrongSymbolError, WsChannelRegistration, WsClient, WsClientConfig, WsClientOpts, WsConnectMode, WsCoreEffect, WsCoreError, WsCoreErrorReason, WsCoreLifecycleController, WsServerErrorListener, WsServerErrorMessage, buildL2BookSubscriptionKey, buildOrderbookSubscriptionKey, buildTraderStateSubscriptionKey, computeBackoffMs, createAllMidsAdapter, createAllMidsPlugin, createAsyncQueue, createCandlesAdapter, createCandlesPlugin, createConnectionError, createDefaultPlugins, createExchangeAdapter, createExchangePlugin, createExchangeStatusAdapter, createExchangeStatusPlugin, createFillsAdapter, createFillsPlugin, createFundingRateAdapter, createFundingRatePlugin, createInvalidTimestampError, createL2BookAdapter, createL2BookPlugin, createMarkPriceAdapter, createMarkPricePlugin, createMarketAdapter, createMarketPlugin, createMarketStatsAdapter, createMarketStatsPlugin, createMessageHandler, createNotificationsAdapter, createNotificationsPlugin, createOrderbookAdapter, createOrderbookPlugin, createParseError, createPhoenixWsClient, createPhoenixWsFacade, createPluginRegistry, createSchemaValidationError, createSubUnsubMessages, createSubscriptionStatusPlugin, createTraderStateAdapter, createTraderStatePlugin, createUnknownChannelError, createUpdateStream, createWrongMarketError, createWrongSymbolError, createWsClient, debugWs, getBooleanField, getNumberField, getStringField, handleError, initializeErrorSystem, isPhoenixWsError, isRecord, isRetryableError, isWsDebugEnabled, normalizeTimestamp, numericBigint, registerSubscription, registerSubscriptions, toWebSocketUrl };
}
//#endregion
//#region src/core/discriminants.d.ts
declare const sha2_const: (input: string) => Uint8Array;
type DiscriminantMap = Record<string, Uint8Array>;
declare const DISCRIMINANTS: DiscriminantMap;
declare const EMBER_DISCRIMINANTS: DiscriminantMap;
declare const ACCOUNT_DISCRIMINANTS: DiscriminantMap;
//#endregion
//#region src/core/helpers.d.ts
interface RequiredAccounts {
  globalConfiguration: Awaited<ReturnType<typeof AccountFetchers.GlobalConfiguration>>;
  arenaAddresses: ActiveTraderBufferAddressArray;
  globalTraderIndexAddresses: GlobalTraderIndexAddressArray;
}
interface MarketMetadataForSymbol {
  marketAddress: MarketAddress;
  assetId: bigint;
  tickSize?: number;
  baseLotDecimals?: number;
  splineAddress?: SplineCollectionAddress;
}
interface SubaccountInfo {
  index: number;
  authority: Authority;
  address: TraderAddress;
  maxPositions: number;
}
declare const MAX_SUBACCOUNTS = 100;
type ExchangeLookupClient = Pick<PhoenixInstructionClient, "fetchAccount"> & {
  addresses: Pick<PhoenixInstructionClient["addresses"], "globalConfigurationAddress" | "phoenixProgramAddress">;
};
declare const getArenaAddresses: <T extends ActiveTraderBufferArenaAddress[] | GlobalTraderIndexArenaAddress[] = ActiveTraderBufferArenaAddress[] | GlobalTraderIndexArenaAddress[]>(arenaIndices: number[], pdaSeed: string, programAddress: PhoenixProgramAddress) => Promise<T>;
declare const getActiveTraderBufferAddresses: (client: ExchangeLookupClient) => Promise<ActiveTraderBufferAddressArray>;
declare const getGlobalTraderIndexAddresses: (client: ExchangeLookupClient) => Promise<GlobalTraderIndexAddressArray>;
declare const fetchRequiredAccounts: (client: PhoenixInstructionClient) => Promise<RequiredAccounts>;
declare const getMarketMetadataForSymbol: (symbol: Symbol, client: PhoenixInstructionClient) => Promise<MarketMetadataForSymbol>;
declare const getMarketAddressForSymbol: (symbol: Symbol, client: PhoenixInstructionClient) => Promise<MarketAddress>;
declare const deriveTraderAddresses: (authority: Authority, traderPdaIndex: number, subaccountIndex: number, phoenixProgramAddress?: PhoenixProgramAddress) => {
  traderAccount: () => Promise<TraderAddress>;
  traderTokenAccount: (mint: MintAddress) => Promise<TokenAccountAddress>;
};
declare const getTraderAddresses: (authority: Authority, mint: MintAddress, traderPdaIndex: number, traderSubaccountIndex: number, phoenixProgramAddress?: PhoenixProgramAddress) => Promise<{
  traderAccount: TraderAddress;
  traderTokenAccount: TokenAccountAddress;
}>;
declare const getClientTraderAddresses: (client: Pick<PhoenixInstructionClient, "addresses">, authority: Authority, mint: MintAddress, traderPdaIndex: number, traderSubaccountIndex: number) => Promise<{
  traderAccount: TraderAddress;
  traderTokenAccount: TokenAccountAddress;
}>;
declare const fetchSubaccountForAsset: (client: PhoenixInstructionClient, authority: Authority, traderPdaIndex: number, marginType: MarginType, assetId: number) => Promise<SubaccountInfo>;
declare const buildCreateAssociatedTokenAccountIdempotent: (params: {
  payer: Authority;
  owner: Authority;
  mint: MintAddress;
  tokenProgram?: SPLTokenProgramAddress;
}) => Promise<InstructionsWithAccountsAndData>;
declare const buildCreateAssociatedTokenAccountIdempotentSync: (params: {
  payer: Authority;
  ataAddress: Address;
  owner: Authority;
  mint: MintAddress;
  tokenProgram?: SPLTokenProgramAddress;
}) => InstructionsWithAccountsAndData;
declare const buildSplTokenApprove: (params: {
  owner: Authority;
  tokenAccount: TokenAccountAddress;
  delegate: Authority | EmberStateAddress;
  amount: bigint;
}) => InstructionsWithAccountsAndData;
declare const buildSplTokenTransfer: (params: {
  owner: Authority;
  sourceTokenAccount: TokenAccountAddress;
  destinationTokenAccount: TokenAccountAddress;
  amount: bigint;
}) => InstructionsWithAccountsAndData;
//#endregion
//#region src/core/ixBuilders/AcceptEscrowRequest/codec.d.ts
declare const getAcceptEscrowRequestEncoder: () => Encoder<void>;
declare const getAcceptEscrowRequestDecoder: () => Decoder<void>;
declare const getAcceptEscrowRequestCodec: () => Codec<void>;
//#endregion
//#region src/core/ixBuilders/AcceptEscrowRequest/types.d.ts
interface AcceptEscrowRequestParams extends PhoenixInstructionAddressOverrides {
  receiverWallet: Authority;
  receiverTraderAccount: TraderAddress;
  receiverEscrow: Address;
  senderWallet: Authority;
  senderTraderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
}
type AcceptEscrowRequestIx = InstructionsWithAccountsAndData;
type AcceptEscrowRequestAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/AcceptEscrowRequest/ix.d.ts
declare const buildAcceptEscrowRequestIx: (params: AcceptEscrowRequestParams) => AcceptEscrowRequestIx;
//#endregion
//#region src/core/ixBuilders/CancelConditionalOrder/types.d.ts
interface CancelConditionalOrderParams extends PhoenixInstructionAddressOverrides {
  traderAccount: TraderAddress;
  traderWallet: Authority;
  orderbook: MarketAddress;
  traderConditionalOrders: Address;
  conditionalOrderIndex: ConditionalOrderIndex;
  disableFirst: boolean;
  disableSecond: boolean;
}
interface CancelConditionalOrderData {
  conditionalOrderIndex: ConditionalOrderIndex;
  disableFirst: boolean;
  disableSecond: boolean;
}
type CancelConditionalOrderIx = InstructionsWithAccountsAndData;
type CancelConditionalOrderAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CancelConditionalOrder/ix.d.ts
declare const buildCancelConditionalOrderIx: (params: CancelConditionalOrderParams) => CancelConditionalOrderIx;
//#endregion
//#region src/core/ixBuilders/CancelConditionalOrder/codec.d.ts
declare const getCancelConditionalOrderParamsEncoder: () => Encoder<CancelConditionalOrderData>;
declare const getCancelConditionalOrderParamsDecoder: () => Decoder<CancelConditionalOrderData>;
declare const getCancelConditionalOrderEncoder: () => Encoder<CancelConditionalOrderData>;
declare const getCancelConditionalOrderDecoder: () => Decoder<CancelConditionalOrderData>;
declare const getCancelConditionalOrderCodec: () => Codec<CancelConditionalOrderData>;
//#endregion
//#region src/core/ixBuilders/CancelEscrowRequest/codec.d.ts
declare const getCancelEscrowRequestEncoder: () => Encoder<bigint>;
declare const getCancelEscrowRequestDecoder: () => Decoder<bigint>;
declare const getCancelEscrowRequestCodec: () => Codec<bigint>;
//#endregion
//#region src/core/ixBuilders/CancelEscrowRequest/types.d.ts
interface CancelEscrowRequestParams extends PhoenixInstructionAddressOverrides {
  signerWallet: Authority;
  receiverWallet: Authority;
  receiverEscrow: Address;
  sequenceNumber: bigint;
}
type CancelEscrowRequestIx = InstructionsWithAccountsAndData;
type CancelEscrowRequestAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CancelEscrowRequest/ix.d.ts
declare const buildCancelEscrowRequestIx: (params: CancelEscrowRequestParams) => CancelEscrowRequestIx;
//#endregion
//#region src/core/ixBuilders/CreateEscrowAccount/codec.d.ts
declare const getCreateEscrowAccountEncoder: () => Encoder<bigint>;
declare const getCreateEscrowAccountDecoder: () => Decoder<bigint>;
declare const getCreateEscrowAccountCodec: () => Codec<bigint>;
//#endregion
//#region src/core/ixBuilders/CreateEscrowAccount/types.d.ts
interface CreateEscrowAccountParams extends PhoenixInstructionAddressOverrides {
  payer: Authority;
  traderWallet: Authority;
  escrowPda: Address;
  capacity: bigint;
}
type CreateEscrowAccountIx = InstructionsWithAccountsAndData;
type CreateEscrowAccountAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/CreateEscrowAccount/ix.d.ts
declare const buildCreateEscrowAccountIx: (params: CreateEscrowAccountParams) => CreateEscrowAccountIx;
//#endregion
//#region src/core/ixBuilders/Spline/types.d.ts
declare const MAX_SPLINE_REGIONS = 10;
interface RegisterSplineParams extends PhoenixInstructionAddressOverrides {
  payer: Authority;
  authority: Authority;
  permissionAccount?: Address;
  marketAccount: MarketAddress;
  splineCollection: SplineCollectionAddress;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
}
interface DeactivateSplineParams extends PhoenixInstructionAddressOverrides {
  authority: Authority;
  permissionAccount?: Address;
  marketAccount: MarketAddress;
  splineCollection: SplineCollectionAddress;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
}
interface SplineUpdateAccounts extends PhoenixInstructionAddressOverrides {
  signer: Authority;
  traderAccount: TraderAddress;
  splineCollection: SplineCollectionAddress;
}
interface TickRegionParams {
  startOffset: bigint;
  endOffset: bigint;
  density: number;
  topLevelHiddenTakeSize: number;
  lifespan: bigint;
}
interface UpdateSplinePriceParams {
  newMidPrice: bigint;
  userUpdateSlot: bigint | null;
  refreshRegions: boolean;
}
interface UpdateSplinePriceParamsWithOrdering extends UpdateSplinePriceParams {
  userSequenceNumber: bigint;
  clientOrderId?: Uint8Array;
  overrideSequenceNumber?: boolean;
}
interface UpdateSplineParametersParamsWithOrdering {
  bidRegions: TickRegionParams[];
  askRegions: TickRegionParams[];
  refreshRegions: boolean;
  userSequenceNumber: bigint;
  clientOrderId?: Uint8Array;
  overrideSequenceNumber?: boolean;
}
interface PositionSizeLimits {
  long: number;
  short: number;
}
type PositionSizeLimit = {
  __kind: "Disabled";
} | {
  __kind: "Limit";
  value: PositionSizeLimits;
};
interface UpdateSplinePositionLimitsConfigParams {
  maxPositionSize: PositionSizeLimit | null;
  leverageDecreaseInBps: number | null;
}
type RegisterSplineIx = InstructionsWithAccountsAndData;
type DeactivateSplineIx = InstructionsWithAccountsAndData;
type UpdateSplinePriceIx = InstructionsWithAccountsAndData;
type UpdateSplinePriceWithOrderingIx = InstructionsWithAccountsAndData;
type UpdateSplineParametersWithOrderingIx = InstructionsWithAccountsAndData;
type UpdateSplinePositionLimitsConfigIx = InstructionsWithAccountsAndData;
type RegisterSplineAccounts = readonly AccountMeta[];
type DeactivateSplineAccounts = readonly AccountMeta[];
type SplineUpdateAccountMetas = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/Spline/ix.d.ts
declare const buildRegisterSplineIx: (params: RegisterSplineParams) => RegisterSplineIx;
declare const buildDeactivateSplineIx: (params: DeactivateSplineParams) => DeactivateSplineIx;
declare const buildUpdateSplinePriceIx: (accounts: SplineUpdateAccounts, params: UpdateSplinePriceParams) => UpdateSplinePriceIx;
declare const buildUpdateSplinePriceWithOrderingIx: (accounts: SplineUpdateAccounts, params: UpdateSplinePriceParamsWithOrdering) => UpdateSplinePriceWithOrderingIx;
declare const buildUpdateSplineParametersWithOrderingIx: (accounts: SplineUpdateAccounts, params: UpdateSplineParametersParamsWithOrdering) => UpdateSplineParametersWithOrderingIx;
declare const buildUpdateSplinePositionLimitsConfigIx: (accounts: SplineUpdateAccounts, params: UpdateSplinePositionLimitsConfigParams) => UpdateSplinePositionLimitsConfigIx;
//#endregion
//#region src/core/ixBuilders/UpdateTraderState/types.d.ts
interface UpdateTraderStateParams extends PhoenixInstructionAddressOverrides {
  trader: Authority;
  traderAccount: TraderAddress;
  perpAssetMap: PerpAssetMapAddress;
  globalTraderIndex: GlobalTraderIndexAddressArray;
  activeTraderBuffer: ActiveTraderBufferAddressArray;
}
type UpdateTraderStateIx = InstructionsWithAccountsAndData;
type UpdateTraderStateAccounts = readonly AccountMeta[];
//#endregion
//#region src/core/ixBuilders/UpdateTraderState/ix.d.ts
declare const buildUpdateTraderStateIx: (params: UpdateTraderStateParams) => UpdateTraderStateIx;
//#endregion
//#region src/core/permissionInstructions.d.ts
interface CreatePermissionParams extends PhoenixInstructionAddressOverrides {
  payer: Address;
  permissionAuthority: Address;
  delegatedKey: Address;
  permissionPda: Address;
}
interface SetPermissionData {
  permission: bigint;
  expiresAtTimestamp: bigint | null;
  allowedSignerActions: bigint | null;
}
interface SetPermissionParams extends PhoenixInstructionAddressOverrides, SetPermissionData {
  permissionAuthority: Address;
  delegatedKey: Address;
  permissionPda: Address;
}
interface SetPermissionDelegatedParams extends PhoenixInstructionAddressOverrides, Pick<SetPermissionData, "permission" | "allowedSignerActions"> {
  authority: Address;
  authorityPermissionAccount: Address;
  targetPermissionAccount: Address;
  permissionAuthority: Address;
  delegatedKey: Address;
}
type CreatePermissionIx = InstructionsWithAccountsAndData;
type CreatePermissionAccounts = readonly AccountMeta[];
type SetPermissionIx = InstructionsWithAccountsAndData;
type SetPermissionAccounts = readonly AccountMeta[];
type SetPermissionDelegatedIx = InstructionsWithAccountsAndData;
type SetPermissionDelegatedAccounts = readonly AccountMeta[];
declare const TRADER_ONBOARDING_PERMISSION: bigint;
declare const TRADER_MANAGEMENT_PERMISSION: bigint;
declare const getCreatePermissionEncoder: () => Encoder<void>;
declare const buildCreatePermissionIx: (params: CreatePermissionParams) => CreatePermissionIx;
declare const getSetPermissionParamsEncoder: () => Encoder<SetPermissionData>;
declare const getSetPermissionParamsDecoder: () => Decoder<SetPermissionData>;
declare const getSetPermissionParamsCodec: () => Codec<SetPermissionData>;
declare const getSetPermissionInstructionEncoder: () => Encoder<SetPermissionData>;
declare const getSetPermissionInstructionDecoder: () => Decoder<SetPermissionData>;
declare const getSetPermissionInstructionCodec: () => Codec<SetPermissionData>;
declare const getSetPermissionDelegatedInstructionEncoder: () => Encoder<SetPermissionData>;
declare const getSetPermissionDelegatedInstructionDecoder: () => Decoder<SetPermissionData>;
declare const getSetPermissionDelegatedInstructionCodec: () => Codec<SetPermissionData>;
declare const buildSetPermissionIx: (params: SetPermissionParams) => SetPermissionIx;
declare const buildSetPermissionDelegatedIx: (params: SetPermissionDelegatedParams) => SetPermissionDelegatedIx;
//#endregion
//#region src/flame.d.ts
declare const FLAME_PROGRAM_ADDRESS: FlameProgramAddress;
interface ResolveFlameAddressesInput {
  phoenixProgramAddress?: PhoenixProgramAddress;
  flameProgramAddress?: FlameProgramAddress;
}
interface FlameProxyAuthorityAddressInput extends ResolveFlameAddressesInput {
  userAuthority: Authority;
  traderPdaIndex: number;
}
interface FlameDepositAddressInput extends FlameProxyAuthorityAddressInput {
  mintAddress: MintAddress;
}
interface FlameDepositAddresses {
  proxyAuthority: Authority;
  depositAddress: TokenAccountAddress;
  proxyAta: TokenAccountAddress;
}
declare const deriveFlameProxyAuthorityAddress: ({
  userAuthority,
  traderPdaIndex,
  ...input
}: FlameProxyAuthorityAddressInput) => Promise<Authority>;
declare const deriveFlameDepositAddress: (input: FlameDepositAddressInput) => Promise<TokenAccountAddress>;
declare const deriveFlameDepositAddresses: ({
  mintAddress,
  ...input
}: FlameDepositAddressInput) => Promise<FlameDepositAddresses>;
//#endregion
//#region src/builders.d.ts
type Commitment = SendInstructionOptions["commitment"];
type BuildCancelOrdersByIdParams = Omit<ClientCancelOrdersByIdInput, "traderPdaIndex" | "traderSubaccountIndex">;
declare const buildCancelAll: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<CancelAllIx>;
declare const cancelAllOrders: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
}, options?: {
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildCancelOrdersById: (params: BuildCancelOrdersByIdParams, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<CancelOrdersByIdIx>;
declare const cancelOrdersById: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: BuildCancelOrdersByIdParams, options?: {
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildCancelUpTo: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  side: Side;
  numOrdersToCancel?: bigint | number | null;
  tickLimit?: bigint | null;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<CancelUpToIx>;
declare const cancelUpToOrders: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  side: Side;
  numOrdersToCancel?: bigint | number | null;
  tickLimit?: bigint | null;
}, options?: {
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildUncrossCrank: (params: {
  symbol: Symbol;
  matchLimit?: bigint | number;
}, client: PhoenixInstructionClient) => Promise<UncrossCrankIx>;
declare const uncrossCrank: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  symbol: Symbol;
  matchLimit?: bigint | number;
}, options?: {
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildCancelStopLoss: (params: {
  authority: Authority;
  symbol: Symbol;
  executionDirection: Direction;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<CancelStopLossIx>;
declare const buildCreateEscrowRequest: (params: {
  senderAuthority: Authority;
  receiverAuthority: Authority;
  actions: EscrowAction[];
  senderPdaIndex?: number;
  senderSubaccountIndex?: number;
  receiverPdaIndex?: number;
  receiverSubaccountIndex?: number;
  lastValidSlot?: bigint | null;
}, client: PhoenixInstructionClient) => Promise<CreateEscrowRequestIx>;
declare const createEscrowRequest: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  senderAuthority: Authority;
  receiverAuthority: Authority;
  actions: EscrowAction[];
  senderPdaIndex?: number;
  senderSubaccountIndex?: number;
  receiverPdaIndex?: number;
  receiverSubaccountIndex?: number;
  lastValidSlot?: bigint | null;
}, options?: SendInstructionOptions) => Promise<Signature>;
declare const buildDelegateTrader: (params: {
  traderWallet: Authority;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
  newPositionAuthority: Address;
  phoenixAddresses?: {
    phoenixProgramAddress: PhoenixInstructionClient["addresses"]["phoenixProgramAddress"];
    logAuthorityAddress: PhoenixInstructionClient["addresses"]["logAuthorityAddress"];
    globalConfigurationAddress: PhoenixInstructionClient["addresses"]["globalConfigurationAddress"];
  };
}) => Promise<DelegateTraderIx>;
declare const buildDepositFunds: (params: {
  authority: Authority;
  amount: bigint;
  permissionAddress?: Address;
}, client: PhoenixInstructionClient, traderPdaIndex?: number) => Promise<DepositFundsIx>;
declare const depositFunds: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  amount: bigint;
  permissionAddress?: Address;
}, options?: {
  traderPdaIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildEmberDeposit: (params: {
  authority: Authority;
  amount: bigint;
}, client: PhoenixInstructionClient) => Promise<EmberDepositIx>;
declare const buildEmberWithdraw: (params: {
  authority: Authority;
  amount: bigint | null;
}, client: PhoenixInstructionClient) => Promise<EmberWithdrawIx>;
declare const buildPlaceLimitOrder: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: LimitOrderPacket;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlaceLimitOrderIx>;
declare const placeLimitOrder: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: LimitOrderPacket;
}, options?: {
  traderPdaIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildPlaceMarketOrder: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: ImmediateOrCancelOrderPacket;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlaceMarketOrderIx>;
declare const buildPlaceMarketOrderDelegated: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  traderWallet?: Authority;
  permissionAccount?: Address;
  symbol: Symbol;
  orderPacket: ImmediateOrCancelOrderPacket;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlaceMarketOrderDelegatedIx>;
declare const placeMarketOrder: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: ImmediateOrCancelOrderPacket;
}, options?: {
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const placeMarketOrderDelegated: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  traderWallet?: Authority;
  permissionAccount?: Address;
  symbol: Symbol;
  orderPacket: ImmediateOrCancelOrderPacket;
}, options?: {
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildPlacePostOnlyOrder: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: PostOnlyOrderPacket;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlacePostOnlyOrderIx>;
declare const placePostOnlyOrder: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  orderPacket: PostOnlyOrderPacket;
}, options?: {
  traderPdaIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildPlaceStopLoss: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  triggerPrice: bigint;
  executionPrice?: bigint;
  slippageBps?: number | null;
  tradeSide: Side;
  executionDirection: Direction;
  orderKind: StopLossOrderKind;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlaceStopLossIx>;
declare const buildCreateConditionalOrdersAccount: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  capacity?: number;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<CreateConditionalOrdersAccountIx>;
declare const buildPlacePositionConditionalOrder: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  greaterTriggerOrder?: TriggerOrderParamsInput | null;
  lessTriggerOrder?: TriggerOrderParamsInput | null;
  sizeBaseLots?: BaseLots | null;
  sizePercent?: number | null;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlacePositionConditionalOrderIx>;
declare const buildPlaceAttachedConditionalOrder: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  orderId: FIFOOrderId;
  greaterTriggerOrder?: TriggerOrderParamsInput | null;
  lessTriggerOrder?: TriggerOrderParamsInput | null;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlaceAttachedConditionalOrderIx>;
declare const buildPlaceLimitOrderWithConditionals: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  payer?: Authority;
  symbol: Symbol;
  orderPacket: ConditionalOrderPacket;
  slot?: bigint;
  greaterTriggerOrder?: TriggerOrderParamsInput | null;
  lessTriggerOrder?: TriggerOrderParamsInput | null;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<PlaceLimitOrderWithConditionalsIx>;
declare const buildCancelConditionalOrder: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  conditionalOrderIndex: number;
  disableFirst: boolean;
  disableSecond: boolean;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<CancelConditionalOrderIx>;
declare const buildRegisterTrader: (params: BuildRegisterTraderParams, client: PhoenixInstructionClient & PhoenixAccountExistenceClient) => Promise<RegisterTraderIx>;
declare const buildOnboardTraderDelegated: (params: {
  authority: Authority;
  traderAuthority: Authority;
  permissionAccount: Address;
  traderPdaIndex?: number;
  traderSubaccountIndex?: number;
}, client: PhoenixInstructionClient) => Promise<OnboardTraderDelegatedIx>;
declare const registerTrader: (client: PhoenixInstructionClient & PhoenixAccountExistenceClient & PhoenixTransactionClient, params: BuildRegisterTraderParams, options?: {
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildSyncParentToChild: (params: {
  traderWallet: Authority;
  traderPdaIndex: number;
  traderSubaccountIndex: number;
}, client: PhoenixInstructionClient) => Promise<SyncParentToChildIx>;
declare const buildTransferCollateral: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  permissionAddress?: Address;
  traderPdaIndex: number;
  srcSubaccountIndex: number;
  dstSubaccountIndex: number;
  amount: bigint;
}, client: PhoenixInstructionClient) => Promise<TransferCollateralIx>;
declare const transferCollateral: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  positionAuthority?: Authority;
  permissionAddress?: Address;
  traderPdaIndex: number;
  srcSubaccountIndex: number;
  dstSubaccountIndex: number;
  amount: bigint;
}, options?: {
  commitment?: Commitment;
}) => Promise<Signature>;
declare const buildTransferCollateralChildToParent: (params: {
  authority: Authority;
  positionAuthority?: Authority;
  traderPdaIndex: number;
  childSubaccountIndex: number;
}, client: PhoenixInstructionClient) => Promise<TransferCollateralChildToParentIx>;
declare const buildWithdrawFunds: (params: {
  authority: Authority;
  amount: bigint;
}, client: PhoenixInstructionClient, traderPdaIndex?: number, traderSubaccountIndex?: number) => Promise<WithdrawFundsIx>;
declare const withdrawFunds: (client: PhoenixInstructionClient & PhoenixTransactionClient, params: {
  authority: Authority;
  amount: bigint;
}, options?: {
  traderPdaIndex?: number;
  commitment?: Commitment;
}) => Promise<Signature>;
//#endregion
//#region src/flows.d.ts
type SponsorshipUserIdentifier = {
  userId?: string;
  userPubkey?: Authority;
};
interface BaseDepositFlowParams {
  authority: Authority;
  amount: bigint;
  traderPdaIndex?: number;
}
type SponsoredDepositFlowParams = BaseDepositFlowParams & SponsorshipUserIdentifier & {
  feePayer: Authority;
  sponsorshipToken: string;
};
interface NonSponsoredDepositFlowParams extends BaseDepositFlowParams {
  feePayer?: null;
}
type DepositFlowParams = SponsoredDepositFlowParams | NonSponsoredDepositFlowParams;
interface DepositFlowInstructions {
  createAta: InstructionsWithAccountsAndData;
  emberDeposit: InstructionsWithAccountsAndData;
  depositFunds: InstructionsWithAccountsAndData;
}
interface DepositFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: DepositFlowInstructions;
}
type FlameDepositFundingFlowParams = DepositFlowParams;
interface FlameDepositFundingFlowInstructions {
  createProxyAta: InstructionsWithAccountsAndData;
  transferUsdcToProxy: InstructionsWithAccountsAndData;
}
interface FlameDepositFundingFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: FlameDepositFundingFlowInstructions;
  proxyAuthority: Authority;
  depositAddress: TokenAccountAddress;
  proxyAta: TokenAccountAddress;
  traderPdaIndex: number;
}
interface BaseWithdrawFlowParams {
  authority: Authority;
  amount: bigint;
}
type SponsoredWithdrawFlowParams = BaseWithdrawFlowParams & SponsorshipUserIdentifier & {
  feePayer: Authority;
  sponsorshipToken: string;
};
interface NonSponsoredWithdrawFlowParams extends BaseWithdrawFlowParams {
  feePayer?: null;
}
type WithdrawFlowParams = SponsoredWithdrawFlowParams | NonSponsoredWithdrawFlowParams;
interface WithdrawFlowInstructions {
  createPhoenixAta: InstructionsWithAccountsAndData;
  approveToken: InstructionsWithAccountsAndData;
  createUsdcAta: InstructionsWithAccountsAndData;
  withdrawFunds: InstructionsWithAccountsAndData;
  emberWithdraw: InstructionsWithAccountsAndData;
}
interface WithdrawFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: WithdrawFlowInstructions;
}
interface PlaceLimitOrderFlowParams {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  side: Side;
  priceInTicks: Ticks;
  numBaseLots: BaseLots;
  marginType: MarginType;
  transferAmount?: bigint;
  subaccountIndex?: number;
  pdaIndex?: number;
  isReduceOnly?: boolean;
  isPostOnly?: boolean;
  slide?: boolean;
  skipTransferToParent?: boolean;
}
interface PlaceLimitOrderFlowInstructions {
  transferCollateral?: InstructionsWithAccountsAndData;
  placeLimitOrder: InstructionsWithAccountsAndData;
  transferCollateralChildToParent?: InstructionsWithAccountsAndData;
}
interface PlaceLimitOrderFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: PlaceLimitOrderFlowInstructions;
  subaccountIndex: number;
}
interface PlaceMarketOrderFlowParams {
  authority: Authority;
  positionAuthority?: Authority;
  symbol: Symbol;
  side: Side;
  numBaseLots: BaseLots;
  marginType: MarginType;
  transferAmount?: bigint;
  subaccountIndex?: number;
  pdaIndex?: number;
  isReduceOnly?: boolean;
  priceInTicksLimit?: Ticks;
  minBaseLotsToFill?: BaseLots;
  minQuoteLotsToFill?: QuoteLots;
  skipTransferToParent?: boolean;
}
interface PlaceMarketOrderFlowInstructions {
  transferCollateral?: InstructionsWithAccountsAndData;
  placeMarketOrder: InstructionsWithAccountsAndData;
  transferCollateralChildToParent?: InstructionsWithAccountsAndData;
}
interface PlaceMarketOrderFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: PlaceMarketOrderFlowInstructions;
  subaccountIndex: number;
}
interface PlaceMultiLimitOrderFlowParams {
  authority: Authority;
  positionAuthority?: Authority;
  /**
  * Sponsor fee payer. Isolated-only: when a fresh child subaccount must be
  * registered, this account pays the trader-account rent and signs the
  * register instruction (matching the backend `place-isolated-*` endpoints).
  * Defaults to `authority` — which fails for sponsored + delegated sessions,
  * where neither the sponsor nor the delegate can sign for `authority`.
  */
  feePayer?: Authority | null;
  symbol: Symbol;
  side: Side;
  /** Pre-computed ladder levels (e.g. from `computeScaleOrderLevels`). */
  levels: ScaleOrderLevel[];
  marginType: MarginType;
  /** Collateral to move into the isolated child before placing (cross ignores). */
  transferAmount?: bigint;
  subaccountIndex?: number;
  pdaIndex?: number;
  slide?: boolean;
  clientOrderId?: bigint | null;
  /** Max sub-orders per transaction; defaults to `DEFAULT_MAX_ORDERS_PER_TX`. */
  maxOrdersPerTx?: number;
  skipTransferToParent?: boolean;
}
interface PlaceMultiLimitOrderFlowBatchInstructions {
  /** Isolated-only: registers the child subaccount when it does not exist yet. */
  registerTrader?: InstructionsWithAccountsAndData;
  /** Isolated-only: syncs parent (cross) state into the child before funding. */
  syncParentToChild?: InstructionsWithAccountsAndData;
  transferCollateral?: InstructionsWithAccountsAndData;
  placeMultiLimitOrder: InstructionsWithAccountsAndData;
  transferCollateralChildToParent?: InstructionsWithAccountsAndData;
}
/**
* One transaction's worth of instructions. A large ladder spans several
* batches; the caller submits each batch as its own transaction (adding a
* compute-budget instruction sized to the order count). Batches are NOT atomic
* across transactions — a later failure can leave a partial ladder, and for
* isolated margin, collateral funded but not yet swept back.
*/
interface PlaceMultiLimitOrderFlowBatch {
  instructions: InstructionsWithAccountsAndData[];
  named: PlaceMultiLimitOrderFlowBatchInstructions;
}
interface PlaceMultiLimitOrderFlowResult {
  batches: PlaceMultiLimitOrderFlowBatch[];
  subaccountIndex: number;
}
interface GrantEscrowPermissionFlowParams {
  permissionAuthority: Address;
  delegatedKey: Address;
  payer?: Address;
  expiresAtTimestamp?: bigint | null;
  allowedSignerActions?: bigint | null;
}
interface GrantEscrowPermissionFlowInstructions {
  createPermission?: InstructionsWithAccountsAndData;
  setPermission: InstructionsWithAccountsAndData;
}
interface GrantEscrowPermissionFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: GrantEscrowPermissionFlowInstructions;
  permissionPda: Address;
}
interface RevokeEscrowPermissionFlowParams {
  permissionAuthority: Address;
  delegatedKey: Address;
}
interface RevokeEscrowPermissionFlowInstructions {
  setPermission: InstructionsWithAccountsAndData;
}
interface RevokeEscrowPermissionFlowResult {
  instructions: InstructionsWithAccountsAndData[];
  named: RevokeEscrowPermissionFlowInstructions;
  permissionPda: Address;
}
declare const buildDepositFlow: (params: DepositFlowParams, client: PhoenixInstructionClient) => Promise<DepositFlowResult>;
declare const buildFlameDepositFundingFlow: (params: FlameDepositFundingFlowParams, client: PhoenixInstructionClient) => Promise<FlameDepositFundingFlowResult>;
declare const buildWithdrawFlow: (params: WithdrawFlowParams, client: PhoenixInstructionClient) => Promise<WithdrawFlowResult>;
declare const buildPlaceLimitOrderFlow: (params: PlaceLimitOrderFlowParams, client: PhoenixInstructionClient) => Promise<PlaceLimitOrderFlowResult>;
declare const buildPlaceMarketOrderFlow: (params: PlaceMarketOrderFlowParams, client: PhoenixInstructionClient & PhoenixMarketDataClient) => Promise<PlaceMarketOrderFlowResult>;
/**
* Build a scale (multi-limit) order: a laddered set of PostOnly limit orders
* placed via `place_multi_limit_order`. Works for both cross (subaccount 0) and
* isolated margin.
*
* **Cross** targets subaccount 0 directly and may span several transaction
* batches (a full 64-order side does not fit one transaction); the caller
* submits each batch in order.
*
* **Isolated** mirrors the backend `place-isolated-*` endpoints: it allocates
* (and, when missing, registers) the child subaccount, syncs parent → child,
* funds the child, places the ladder, then sweeps the child back to the parent.
* The register/sync/fund setup lands in the first batch and the sweep in the
* last, so a single-batch ladder is fully atomic. Larger isolated ladders may
* span several batches (like cross) up to the {@link MAX_SCALE_ORDERS} per-side
* cap; batches are NOT atomic across transactions, so a mid-batch failure can
* leave a partial ladder and collateral funded-but-not-yet-swept. Callers that
* need atomicity should keep isolated ladders to a single batch (size the order
* count to `maxOrdersPerTx`).
*/
declare const buildPlaceMultiLimitOrderFlow: (params: PlaceMultiLimitOrderFlowParams, client: PhoenixInstructionClient & PhoenixMarketDataClient & PhoenixAccountExistenceClient) => Promise<PlaceMultiLimitOrderFlowResult>;
declare const buildGrantEscrowPermissionFlow: (params: GrantEscrowPermissionFlowParams, client: PhoenixInstructionClient & PhoenixAccountExistenceClient) => Promise<GrantEscrowPermissionFlowResult>;
declare const buildRevokeEscrowPermissionFlow: (params: RevokeEscrowPermissionFlowParams, client: PhoenixInstructionClient) => Promise<RevokeEscrowPermissionFlowResult>;
//#endregion
export { ACCOUNT_DISCRIMINANTS, ACTIVATE_REFERRAL_TX_STATUSES, ALL_TRADER_PREFERENCE_KINDS, type APISpline, type AcceptEscrowRequestAccounts, type AcceptEscrowRequestIx, type AcceptEscrowRequestParams, AccountFetcher, AccountFetcherClient, AccountFetcherClientWithAddresses, AccountFetcherFor, AccountFetcherWithDefaultFor, AccountFetchers, type AckBeforeTimestampBody, AckBeforeTimestampBodySchema, type AckNotificationItem, AckNotificationItemSchema, type AckNotificationsBody, AckNotificationsBodySchema, type ActivateInviteRequest, ActivateInviteRequestSchema, type ActivateInviteResponse, ActivateInviteResponseSchema, type ActivateReferralRequest, ActivateReferralRequestSchema, type ActivateReferralTxRequest, ActivateReferralTxRequestSchema, type ActivateReferralTxResponse, ActivateReferralTxResponseSchema, type ActivateReferralTxStatus, type ActiveTraderBufferAddressArray, type ActiveTraderBufferArenaAddress, type ActiveTraderBufferHeaderAddress, type ActiveTraderView, ActiveTraderViewSchema, type AdminNotificationItem, type AggregatedTrades, type AllMidsAdapter, type AllMidsAdapterOptions, type AllMidsMsg, AllMidsMsgSchema, type AllMidsPort, type AllMidsUpdate, AllMidsUpdateSchema, type ApiCandle, ApiCandleSchema, type ApiInstructionAccountMeta, ApiInstructionAccountMetaSchema, type ApiInstructionResponse, ApiInstructionResponseSchema, type AssetFlags, AuthBackoffBucket, AuthBackoffManager, AuthBackoffState, AuthChallengeResponse, AuthChallengeResponseSchema, AuthResponse, AuthResponseSchema, AuthSession, AuthSessionManager, AuthSessionRefreshLock, AuthSessionSnapshot, AuthSessionStorage, AuthSessionStorageSubscriber, type Authority, type AuthoritySet, AuthoritySetSchema, type BaseLots, type BaseLotsPerTick, type BookPriceComponent, type Branded, type BuildActivateReferralTxRequestParams, type BuildActivateReferralTxRequestResult, type BuildActivateReferralTxRequestWithClientParams, type BuildCancelAllIxResolvedInput, type BuildCancelOrdersByIdIxResolvedInput, type BuildCancelUpToIxResolvedInput, type BuildDepositIxsResolvedInput, type BuildLimitOrderPacketFromMarketParamsInput, type BuildMarketOrderPacketFromMarketParamsInput, type BuildPlaceLimitOrderIxResolvedInput, type BuildPlaceMarketOrderDelegatedIxResolvedInput, type BuildPlaceMarketOrderIxResolvedInput, type BuildPlaceMultiLimitOrderIxResolvedInput, type BuildPlacePostOnlyOrderIxResolvedInput, type BuildPlaceStopLossIxResolvedInput, type BuildReferralActivationTransactionParams, type BuildRegisterIxsRequest, BuildRegisterIxsRequestSchema, type BuildRegisterIxsResponse, BuildRegisterIxsResponseSchema, type BuildRegisterTraderParams, type BuildUncrossCrankIxResolvedInput, type BuildWithdrawIxsResolvedInput, CalculateLiquidationPriceUsdInput, type CancelAll, type CancelAllAccounts, type CancelAllIx, type CancelAllParams, type CancelConditionalOrderAccounts, type CancelConditionalOrderData, type CancelConditionalOrderIx, type CancelConditionalOrderParams, type CancelEscrowRequestAccounts, type CancelEscrowRequestIx, type CancelEscrowRequestParams, type CancelId, type CancelOrdersById, type CancelOrdersByIdAccounts, type CancelOrdersByIdIx, type CancelOrdersByIdParams, type CancelStopLossAccounts, type CancelStopLossData, type CancelStopLossIx, type CancelStopLossOrderExecutionDirection, CancelStopLossOrderExecutionDirectionSchema, type CancelStopLossOrderRequest, CancelStopLossOrderRequestSchema, type CancelStopLossParams, type CancelUpToAccounts, type CancelUpToInstruction, type CancelUpToIx, type CancelUpToParams, type CandleMsg, CandleMsgSchema, type CandleUpdate, CandleUpdateSchema, type CandlesAdapter, type CandlesAdapterOptions, type CandlesPort, type CapabilityAccess, type CheckWalletResponse, CheckWalletResponseSchema, type ClientCancelAllInput, type ClientCancelOrdersByIdInput, type ClientCancelStopLossInput, type ClientCancelUpToInput, type ClientCreateConditionalOrdersAccountInput, type ClientCreateEscrowRequestInput, type ClientDelegateTraderInput, type ClientDepositInput, type ClientOnboardTraderDelegatedInput, type ClientPlaceMarketOrderDelegatedInput, type ClientPlaceOrderInput, type ClientPlacePositionConditionalOrderInput, type ClientPlaceStopLossInput, type ClientSyncParentToChildInput, type ClientTransferCollateralChildToParentInput, type ClientTransferCollateralInput, type ClientUncrossCrankInput, type ClientWithdrawInput, type CollateralEvent, CollateralEventSchema, type CollateralEventType, type CollateralHistoryRequest, type CollateralHistoryResponse, CollateralHistoryResponseSchema, type CommodityMarketCalendarResponse, CommodityMarketCalendarResponseSchema, type CommodityMarketCalendarView, CommodityMarketCalendarViewSchema, type CommodityMarketDaySchedule, CommodityMarketDayScheduleSchema, type CommodityMarketHoursRange, CommodityMarketHoursRangeSchema, type CommodityMarketStateView, CommodityMarketStateViewSchema, type CondensedOrder, type ConditionalOrder, type ConditionalOrderCollection, type ConditionalOrderCollectionHeader, type ConditionalOrderIndex, type ConditionalOrderPacket, type ConditionalOrderTrigger, type ConditionalOrdersAddressParams, type ConditionalTriggerRequest, ConditionalTriggerRequestSchema, type CooldownStatus, type CreateConditionalOrdersAccountAccounts, type CreateConditionalOrdersAccountIx, type CreateConditionalOrdersAccountParams, type CreateEscrowAccountAccounts, type CreateEscrowAccountIx, type CreateEscrowAccountParams, type CreateEscrowRequestAccounts, type CreateEscrowRequestData, type CreateEscrowRequestIx, type CreateEscrowRequestParams, type CreatePermissionAccounts, type CreatePermissionIx, type CreatePermissionParams, type CreateTraderStateStoreConfig, type CurrentOrderState, type CustomSubscriptionDefinition, type CustomSubscriptionDefinitions, DEFAULT_MARKET_ORDER_SLIPPAGE, DEFAULT_MAX_ORDERS_PER_TX, DEFAULT_MIN_BASE_LOTS_PER_ORDER, DEFAULT_PHOENIX_API_URL, DISCRIMINANTS, type DeactivateSplineAccounts, type DeactivateSplineIx, type DeactivateSplineParams, type DelegateTraderAccounts, type DelegateTraderIx, type DelegateTraderParams, type DepositFlowInstructions, type DepositFlowParams, type DepositFlowResult, type DepositFundsAccounts, type DepositFundsIx, type DepositFundsParams, type DepositIxsResult, Direction, EMBER_DISCRIMINANTS, EMBER_PROGRAM_ADDRESS, type EmberDepositAccounts, type EmberDepositIx, type EmberDepositParams, type EmberProgramAddress, type EmberStateAddress, type EmberVaultAddress, type EmberWithdrawAccounts, type EmberWithdrawIx, type EmberWithdrawParams, type EscrowAction, type EscrowActionView, EscrowActionViewSchema, type EventNotificationItem, type ExchangeAdapter, type ExchangeAdapterOptions, ExchangeCacheEvent, ExchangeCacheExchangeChangeKind, ExchangeCacheHealth, ExchangeCacheHealthReason, ExchangeCacheMarketChangeKind, ExchangeCacheSequenceError, ExchangeCacheSnapshotSource, type ExchangeConfig, ExchangeConfigSchema, type ExchangeDeltaMsg, ExchangeDeltaMsgSchema, type ExchangeDeltaOp, ExchangeDeltaOpSchema, type ExchangeEncodedSnapshotMsg, ExchangeEncodedSnapshotMsgSchema, ExchangeInstructionContext, type ExchangeKeys, ExchangeKeysSchema, type ExchangeLeverageTier, ExchangeLeverageTierSchema, type ExchangeMarketConfig, ExchangeMarketConfigSchema, ExchangeMarketLifecycle, type ExchangeMarketParameterUpdate, ExchangeMarketParameterUpdateSchema, type ExchangeMarketSnapshot, ExchangeMarketSnapshotSchema, ExchangeMarketStatusSummary, ExchangeMetadataPriority, ExchangeMetadataSource, type ExchangeMsg, ExchangeMsgSchema, type ExchangePort, ExchangeRelevantChange, type ExchangeRiskFactors, ExchangeRiskFactorsSchema, ExchangeSnapshotApi, type ExchangeSnapshotEncoding, ExchangeSnapshotEncodingSchema, type ExchangeSnapshotMsg, ExchangeSnapshotMsgSchema, type ExchangeSnapshotReason, type ExchangeSnapshotView, ExchangeSnapshotViewSchema, type ExchangeStateSnapshot, ExchangeStateSnapshotSchema, type ExchangeStatusAdapter, type ExchangeStatusAdapterOptions, type ExchangeStatusMsg, ExchangeStatusMsgSchema, type ExchangeStatusPayload, type ExchangeStatusPort, type ExchangeStatusUpdate, type ExchangeStatusView, ExchangeStatusViewSchema, type ExchangeWireMsg, ExchangeWireMsgSchema, type ExchangeWsCommodityMetadata, ExchangeWsCommodityMetadataSchema, type ExchangeWsFeeConfig, ExchangeWsFeeConfigSchema, type ExchangeWsFundingConfig, ExchangeWsFundingConfigSchema, type ExchangeWsLeverageTier, ExchangeWsLeverageTierSchema, type ExchangeWsMarkPriceParameters, ExchangeWsMarkPriceParametersSchema, type ExchangeWsMarketPriceBand, ExchangeWsMarketPriceBandSchema, type FIFOOrderId, FLAME_PROGRAM_ADDRESS, type FillData, FillDataSchema, type FillRecord, FillRecordSchema, type FillUpdate, FillUpdateSchema, type FillsAdapter, type FillsAdapterOptions, type FillsMsg, FillsMsgSchema, type FillsPort, type FillsResponse, FillsResponseSchema, type FixedLengthArray, type FlameDepositAddressInput, type FlameDepositAddresses, type FlameDepositFundingFlowInstructions, type FlameDepositFundingFlowParams, type FlameDepositFundingFlowResult, type FlameProgramAddress, type FlameProxyAuthorityAddressInput, type FundingAccumulator, type FundingHourlyEvent, FundingHourlyEventSchema, type FundingHourlyHistoryResponse, FundingHourlyHistoryResponseSchema, type FundingHourlyRequest, type FundingOverviewPoint, FundingOverviewPointSchema, type FundingOverviewRequest, type FundingOverviewResponse, FundingOverviewResponseSchema, type FundingOverviewSeries, FundingOverviewSeriesSchema, type FundingRateAdapter, type FundingRateAdapterOptions, type FundingRateHistoryRequest, type FundingRateHistoryResponse, FundingRateHistoryResponseSchema, type FundingRateMsg, FundingRateMsgSchema, type FundingRatePoint, FundingRatePointSchema, type FundingRatePort, type FundingRateUpdate, FundingRateUpdateSchema, type GeneralNotificationItem, type GetNotificationsQuery, GetNotificationsQuerySchema, type GetNotificationsResponse, GetNotificationsResponseSchema, type GlobalConfiguration, type GlobalConfigurationAddress, type GlobalFeeView, GlobalFeeViewSchema, type GlobalTraderIndexAddressArray, type GlobalTraderIndexArenaAddress, type GlobalTraderIndexHeaderAddress, type GlobalVaultAddress, type GrantEscrowPermissionFlowInstructions, type GrantEscrowPermissionFlowParams, type GrantEscrowPermissionFlowResult, HAWKEYE_BBO_HAS_ASK, HAWKEYE_BBO_HAS_BID, HAWKEYE_DISCRIMINANTS, HAWKEYE_FUNDING_HAS_ACCUMULATED, HAWKEYE_FUNDING_HAS_UNSETTLED, HAWKEYE_PROGRAM_ADDRESS, HAWKEYE_RETURN_LABELS, HAWKEYE_RETURN_VERSION, HAWKEYE_SIMULATION_COMPUTE_UNIT_LIMIT, HAWKEYE_SIMULATION_FEE_PAYER, HAWKEYE_VIEW_INSTRUCTIONS, HawkeyeAssetReturn, HawkeyeBaseAccounts, HawkeyeBboReturn, HawkeyeBboViewAccounts, HawkeyeCodeLabel, HawkeyeFundingReturn, HawkeyeIx, HawkeyeLiquidationPriceReturn, HawkeyeMagic, HawkeyeMarginReturn, HawkeyeReturnData, HawkeyeReturnLabels, HawkeyeTraderViewAccounts, HawkeyeViewInstructionDiscriminators, HawkeyeViewKind, type HistoricalValuesRequest, type HttpTransport, type ImmediateOrCancelOrderPacket, type InstructionsWithAccountsAndData, type InstructionsWithFixedAccountsAndData, type IntendedOrder, JsonWebKeySet, JsonWebKeySetSchema, type L2BookAdapter, type L2BookAdapterOptions, type L2BookMsg, L2BookMsgSchema, type L2BookPort, type L2BookUpdate, L2BookUpdateSchema, type L2Orderbook, L2OrderbookSchema, type LatestMarketStatsResponse, LatestMarketStatsResponseSchema, type LatestMarketsStatsResponse, LatestMarketsStatsResponseSchema, type LeverageTier, LeverageTierParams, LeverageTierSchema, type LimitOrder, LimitOrderMarginInput, LimitOrderMarginState, type LimitOrderPacket, LimitOrderSchema, LiquidationLimitOrderState, LocalStorageAuthSessionStorage, type LogAuthorityAddress, LogoutResponse, MAX_SCALE_BIAS, MAX_SCALE_ORDERS, MAX_SPLINE_REGIONS, MAX_SUBACCOUNTS, MIN_SCALE_BIAS, MIN_SCALE_ORDERS, MarginCalculationOptions, type MarginCalculator, MarginClient, MarginClientWithMarketsMethod, MarginClientWithMarketsProperty, MarginMarketParamsSnapshot, MarginMarketParamsStore, MarginMarketParamsStoreOptions, MarginMarketsClient, MarginPositionState, MarginRiskState, MarginRiskTier, type MarginScenario, type MarginScenarioResult, type MarginSimulationAction, type MarginSimulationActionReport, type MarginSimulationDelta, type MarginSimulationMode, MarginSnapshotFile, MarginSnapshotLimitOrderEvent, MarginSnapshotMarketLimitOrderRow, MarginSnapshotPosition, MarginSnapshotSource, MarginSnapshotSubaccount, MarginSnapshotTrader, MarginTotals, MarginTraderSnapshotMessage, MarginTraderStateSnapshotMessage, MarginType, type MarkPrice, type MarkPriceAdapter, type MarkPriceAdapterOptions, type MarkPriceMsg, MarkPriceMsgSchema, type MarkPricePort, type MarkPriceUpdate, type MarketAdapter, type MarketAdapterOptions, type MarketAddress, type MarketCalendar, type MarketCalendarDaySchedule, MarketCalendarDayScheduleSchema, type MarketCalendarHoursRange, MarketCalendarHoursRangeSchema, type MarketCalendarKind, MarketCalendarKindSchema, type MarketCalendarListResponse, MarketCalendarListResponseSchema, type MarketCalendarRecord, MarketCalendarRecordSchema, type MarketCalendarResponse, MarketCalendarResponseSchema, MarketCalendarSchema, type MarketCalendarStateView, MarketCalendarStateViewSchema, type MarketCalendarSummary, MarketCalendarSummarySchema, type MarketCalendarView, MarketCalendarViewSchema, type MarketFees, MarketFeesSchema, type MarketFillRecord, MarketFillRecordSchema, type MarketFillsResponse, MarketFillsResponseSchema, type MarketLeverageTier, MarketLiquidationPriceResult, MarketMarginInputs, MarketMarginResult, type MarketMetadataForSymbol, type MarketMsg, MarketMsgSchema, MarketParams, MarketParamsBuildOptions, type MarketParamsBySymbol, type MarketPort, type MarketPositionSnapshot, MarketPositionSnapshotSchema, MarketPriceSource, MarketProjectedLiquidationResult, type MarketPublicMetadata, MarketPublicMetadataSchema, type MarketResponse, MarketResponseSchema, type MarketStats, type MarketStatsAdapter, type MarketStatsAdapterOptions, type MarketStatsHistoryParams, type MarketStatsHistoryResponse, MarketStatsHistoryResponseSchema, type MarketStatsMsg, MarketStatsMsgSchema, type MarketStatsPoint, MarketStatsPointSchema, type MarketStatsPort, type MarketStatsSnapshot, MarketStatsSnapshotSchema, type MarketStatsUpdate, MarketStatsUpdateSchema, type MarketSummary, MarketSummarySchema, type MarketTradeHistoryRequest, type MarketUnits, MarketUnitsSchema, type MarketUpdate, MarketUpdateSchema, type MarketView, MarketViewSchema, type MarketsResponse, MarketsResponseSchema, MemoryAuthSessionStorage, type Mint, type MintAddress, MissingPriceBehavior, type MultipleOrderPacket, type NextCommodityMarketTransition, NextCommodityMarketTransitionSchema, type NextMarketCalendarTransition, NextMarketCalendarTransitionSchema, NormalizedMarketParams, NormalizedMarketParamsBySymbol, NormalizedRiskFactors, type NotificationItem, NotificationItemSchema, type NotificationMsg, NotificationMsgSchema, type NotificationUpdate, type NotificationsAdapter, type NotificationsAdapterOptions, type NotificationsPort, type NotificationsSubscriptionParams as NotificationsSubscriptionRequest, type OnboardTraderDelegatedAccounts, type OnboardTraderDelegatedIx, type OnboardTraderDelegatedParams, type OpenInterestParams, type OracleData, type OracleParameters, type OrderDetailsResponse, OrderDetailsResponseSchema, type OrderFill, OrderFlags, type OrderHistoryItem, OrderHistoryItemSchema, type OrderHistoryRequest, type OrderHistoryResponse, OrderHistoryResponseSchema, type OrderHistoryV2Item, type OrderHistoryV2Request, type OrderHistoryV2Response, OrderHistoryV2ResponseSchema, OrderLeverageLimitsBySymbol, OrderMarginResult, type OrderModifiedEvent, type OrderPacketMarketParams, OrderStatus, type Orderbook, type OrderbookAdapter, type OrderbookAdapterOptions, type OrderbookEntry, type OrderbookHeader, type OrderbookLevel, OrderbookLevelSchema, type OrderbookLevelTuple, type OrderbookMsg, OrderbookMsgSchema, type OrderbookPort, type OrderbookQueryParams, OrderbookQueryParamsSchema, type OrderbookResponse, OrderbookResponseSchema, type OrderbookRestingOrder, type OrderbookSnapshotUpdate, OrderbookSnapshotUpdateSchema, type OrderbookUpdate, OrderbookUpdateSchema, type OrderbookView, OrderbookViewSchema, PHOENIX_GLOBAL_CONFIGURATION_ADDRESS, PHOENIX_LOG_AUTHORITY_ADDRESS, PHOENIX_PROGRAM_ADDRESS, type ParamValue, type PendingEscrowRequestView, PendingEscrowRequestViewSchema, type Percent, type Permission, type PerpAssetMap, type PerpAssetMapAddress, type PerpAssetMetadata, type PerpPriceComponent, type PhoenixAccountExistenceClient, type PhoenixApiUrlConfig, PhoenixAuthClient, PhoenixAuthClientConfig, PhoenixAuthError, type PhoenixBuilderAddresses, type PhoenixClient, type PhoenixClientConfig, type PhoenixClientExchangeMetadataApiConfig, type PhoenixClientExchangeMetadataConfig, type PhoenixEnv, PhoenixExchangeCache, PhoenixExchangeCacheConfig, PhoenixExchangeCacheStore, PhoenixExchangeMarketSelection, PhoenixExchangeMarketState, PhoenixExchangeMetadata, PhoenixExchangeMetadataApiConfig, PhoenixExchangeMetadataConfig, PhoenixExchangeMetadataRpcConfig, PhoenixExchangeMetadataSourceState, PhoenixExchangeStore, PhoenixExchangeStoreState, PhoenixHttpClient, type PhoenixHttpClientConfig, PhoenixHttpError, type PhoenixInstructionAddressCarrier, type PhoenixInstructionAddressOverrides, type PhoenixInstructionAddressSource, type PhoenixInstructionAddresses, type PhoenixInstructionClient, type PhoenixIxClient, type PhoenixMarketData, type PhoenixMarketDataChange, type PhoenixMarketDataChangedField, type PhoenixMarketDataClient, type PhoenixMarketDataConfig, type PhoenixMarketDataHealth, type PhoenixMarketDataResource, type PhoenixMarketDataResourceState, type PhoenixMarketDataResourceStore, type PhoenixMarketDataRow, PhoenixMarketDataSelection, PhoenixMarketDataSelectionState, type PhoenixMarketDataStatus, type PhoenixMarketDataStore, type PhoenixMarketDataStoreState, type PhoenixOrderPacketBuilders, PhoenixOrderbookBootstrapSnapshot, PhoenixOrderbookHealth, PhoenixOrderbookLevel, PhoenixOrderbookLevelTuple, PhoenixOrderbookManager, PhoenixOrderbookManagerConfig, PhoenixOrderbookRequest, PhoenixOrderbookRequestOptions, PhoenixOrderbookResource, PhoenixOrderbookResourceInput, PhoenixOrderbookSnapshot, PhoenixOrderbookSnapshotApi, PhoenixOrderbookStatus, PhoenixOrderbookStoreState, type PhoenixPdaCacheConfig, type PhoenixPdaClient, type PhoenixPdaClientConfig, type PhoenixProgramAddress, type PhoenixProgramAddressOverride, PhoenixProjectedMarket, PhoenixProjectedMarketsBySymbol, type PhoenixRpcClient, PhoenixServiceAccountAuthClient, PhoenixServiceAccountAuthSigner, PhoenixServiceAccountCredential, PhoenixServiceAccountCredentialEnv, type PhoenixTraderStateManager, type PhoenixTraderStateManagerConfig, type PhoenixTraderStateResource, type PhoenixTraderStateResourceParams, type PhoenixTraderStateSnapshotApi, type PhoenixTraderStateStoreState, type PhoenixTransactionClient, type PhoenixWsClient, type PhoenixWsClientConfig, type PhoenixWsFacadeConfig, type PhoenixWsTransportClient, type PlaceAttachedConditionalOrderAccounts, type PlaceAttachedConditionalOrderData, type PlaceAttachedConditionalOrderIx, type PlaceAttachedConditionalOrderParams, type PlaceAttachedConditionalOrderRequest, PlaceAttachedConditionalOrderRequestSchema, type PlaceIsolatedLimitOrderRequest, PlaceIsolatedLimitOrderRequestSchema, type PlaceIsolatedLimitOrderWithConditionalsRequest, PlaceIsolatedLimitOrderWithConditionalsRequestSchema, type PlaceIsolatedMarketOrderRequest, PlaceIsolatedMarketOrderRequestSchema, type PlaceLimitOrderAccounts, type PlaceLimitOrderFlowInstructions, type PlaceLimitOrderFlowParams, type PlaceLimitOrderFlowResult, type PlaceLimitOrderIx, type PlaceLimitOrderParams, type PlaceLimitOrderWithConditionalsAccounts, type PlaceLimitOrderWithConditionalsData, type PlaceLimitOrderWithConditionalsIx, type PlaceLimitOrderWithConditionalsParams, type PlaceMarketOrderAccounts, type PlaceMarketOrderDelegatedAccounts, type PlaceMarketOrderDelegatedIx, type PlaceMarketOrderDelegatedParams, type PlaceMarketOrderFlowInstructions, type PlaceMarketOrderFlowParams, type PlaceMarketOrderFlowResult, type PlaceMarketOrderIx, type PlaceMarketOrderParams, type PlaceMultiLimitOrderAccounts, type PlaceMultiLimitOrderFlowBatch, type PlaceMultiLimitOrderFlowBatchInstructions, type PlaceMultiLimitOrderFlowParams, type PlaceMultiLimitOrderFlowResult, type PlaceMultiLimitOrderIx, type PlaceMultiLimitOrderParams, type PlacePositionConditionalOrderAccounts, type PlacePositionConditionalOrderData, type PlacePositionConditionalOrderIx, type PlacePositionConditionalOrderParams, type PlacePositionConditionalOrderRequest, PlacePositionConditionalOrderRequestSchema, type PlacePostOnlyOrderAccounts, type PlacePostOnlyOrderIx, type PlacePostOnlyOrderParams, type PlaceStopLossAccounts, type PlaceStopLossData, type PlaceStopLossIx, type PlaceStopLossOrderRequest, PlaceStopLossOrderRequestSchema, type PlaceStopLossParams, type PlacedOrder, type PnLEvent, type PnlDataPoint, PnlDataPointSchema, type PortfolioValueDataPoint, PortfolioValueDataPointSchema, type Position, PositionSchema, type PositionSizeLimit, type PositionSizeLimits, type PostOnlyOrderPacket, type PriceComponent, type PriceData, PriceDataSchema, type PriceHistoryParams, type PriceHistoryResponse, PriceHistoryResponseSchema, type PricePoint, PricePointSchema, PrivyLoginRequest, PrivyWalletChallengeRequest, PrivyWalletChallengeResponse, PrivyWalletChallengeResponseSchema, PrivyWalletProof, ProjectedExchangeMarket, ProjectedLiquidationFill, ProjectedLiquidationInput, ProjectedLiquidationOrderInput, ProjectedLiquidationResult, type PublicAdapterOptions, type QueryParams, type QuoteLots, type RateLimitRetryConfig, type ReferralActivationExchangeAccounts, type ReferralActivationPermissionResponse, ReferralActivationPermissionResponseSchema, type ReferralActivationRpc, type ReferralActivationSignedTransaction, type ReferralActivationTraderState, type ReferralActivationTraderStatus, type ReferralActivationTransaction, type ReferralActivationTransactionBuild, type ReferralActivationTransactionSigner, type ReferralActivationTransactionSignerContext, RefreshRequest, type RegisterIxAccountMeta, RegisterIxAccountMetaSchema, type RegisterIxInstruction, RegisterIxInstructionSchema, type RegisterSplineAccounts, type RegisterSplineIx, type RegisterSplineParams, type RegisterTraderAccounts, type RegisterTraderIx, type RegisterTraderParams, type RegisterTraderParamsData, type RegisteredSubscriptionAdapter, type RegisteredSubscriptionAdapters, type RequestOptions, type RequiredAccounts, type ResolveFlameAddressesInput, type ResolvePhoenixInstructionAddressesInput, type ResolvedCancelStopLossIxInput, type ResolvedCreateEscrowRequestIxInput, type ResolvedDelegateTraderIxInput, type ResolvedDepositFundsIxInput, type ResolvedEmberDepositIxInput, type ResolvedEmberWithdrawIxInput, type ResolvedOnboardTraderDelegatedIxInput, type ResolvedPlaceOrderContext, type ResolvedRegisterTraderIxInput, type ResolvedSyncParentToChildIxInput, type ResolvedTransferCollateralChildToParentIxInput, type ResolvedTransferCollateralIxInput, type ResolvedWithdrawFundsIxInput, type RevokeEscrowPermissionFlowInstructions, type RevokeEscrowPermissionFlowParams, type RevokeEscrowPermissionFlowResult, RiseAuthConfig, RiseSessionControl, RiseWsAuthMode, RiskFactorParams, type RiskFactors, RiskFactorsSchema, type RiskParams, RiskState, RiskTier, type SPLATAProgramAddress, type SPLTokenProgramAddress, SPL_ATA_PROGRAM_ADDRESS, SPL_TOKEN_PROGRAM_ADDRESS, SYSTEM_PROGRAM_ADDRESS, type ScaleLevelsToPacketOptions, type ScaleOrderInput, type ScaleOrderLevel, type ScaleOrderPreview, type ScaleOrderWarning, type ScaleOrderWarningCode, SelfTradeBehavior, type SendInstructionOptions, type SendRegisterIxsRequest, SendRegisterIxsRequestSchema, type SendRegisterIxsResponse, SendRegisterIxsResponseSchema, type SequenceNumber, type SerializableTransactionLike, type ServerBuiltInstruction, ServiceChallengeRequest, ServiceLoginRequest, type SetPermissionAccounts, type SetPermissionData, type SetPermissionDelegatedAccounts, type SetPermissionDelegatedIx, type SetPermissionDelegatedParams, type SetPermissionIx, type SetPermissionParams, type ShortEntries, Side, type SignedBaseLots, type SignedQuoteLots, type SimulateMarginInput, type SimulateMarginResult, type SimulateMarginScenariosInput, type SimulateMarginScenariosResult, type SimulatePositionFillInput, type SimulatedPositionFillResult, SnapshotL2Orderbook, SnapshotPrice, type Spline, type SplineCollection, type SplineCollectionAddress, type SplineRegion, SplineRegionSchema, SplineSchema, type SplineUpdateAccountMetas, type SplineUpdateAccounts, type SplinesView, SplinesViewSchema, type SpotPriceComponent, type StaticMarketParams, type StopLoss, type StopLossAddressParams, StopLossOrderKind, type StopLosses, type SubaccountInfo, SubaccountLiquidationPricesResult, SubaccountMarginInputs, SubaccountMarginResult, SubaccountProjectedLiquidationResult, type Subscription, type SubscriptionMessage, type Symbol, type SyncParentToChildAccounts, type SyncParentToChildIx, type SyncParentToChildParams, type SystemProgramAddress, TP_SL_MAX_SLIPPAGE_BPS, TRADER_MANAGEMENT_PERMISSION, TRADER_ONBOARDING_PERMISSION, TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP, TRADER_PREFERENCE_VALID_MASK, type TakeProfitStopLossTriggerOrders, type TakeProfitStopLossTriggerOrdersInput, type TickRegion, type TickRegionParams, type Ticks, type TicksAtSlot, type TokenAccount, type TokenAccountAddress, TokenAccountState, type TokenAmount, TokenAmountSchema, type TpSlOrderConfig, TpSlOrderConfigSchema, type TradeEvent, type TradeHistoryRequest, type TradeHistoryV2Item, TradeHistoryV2ItemSchema, type TradeHistoryV2Response, TradeHistoryV2ResponseSchema, type Trader, type TraderActivityState, type TraderAddress, type TraderCapabilities, type TraderCapabilitiesMetadata, TraderCapabilitiesMetadataSchema, TraderCapabilitiesSchema, type TraderCapabilityDescriptor, TraderCapabilityDescriptorSchema, type TraderCapabilityFlags, TraderExpectedSnapshot, type TraderFundingHistoryRequest, type TraderFundingHistoryResponse, TraderFundingHistoryResponseSchema, TraderLiquidationPricesResult, TraderMarginInputs, TraderMarginResult, type TraderMarketPnLPoint, TraderMarketPnLPointSchema, type TraderMarketPnLQueryParams, type TraderMarketPnLSeries, TraderMarketPnLSeriesSchema, type TraderPosition, type TraderPositionEntry, type TraderPositionId, type TraderPreferenceFlags, TraderPreferenceKind, type TraderPreferences, type TraderSnapshotMessage, type TraderState, type TraderStateAdapter, type TraderStateAdapterOptions, type TraderStateCapabilities, type TraderStateConditionalStopLossTrigger, type TraderStateConditionalTakeProfitTrigger, type TraderStateHealth, type TraderStateMarketLimitOrderRow, type TraderStateMessageMeta, type TraderStateOrderBucket, type TraderStateOrderHistoryDelta, type TraderStatePort, type TraderStatePositionDelta, type TraderStatePositionRow, type TraderStatePositionSnapshot, type TraderStateRequest, type TraderStateResponse, TraderStateResponseSchema, type TraderStateRowChangeKind, type TraderStateServerMessage, TraderStateServerMessageSchema, TraderStateServerMessageToUpdateSchema, type TraderStateSide, type TraderStateSnapshot, type TraderStateSnapshotMetadata, type TraderStateSnapshotResponse, TraderStateSnapshotResponseSchema, type TraderStateSnapshotState, type TraderStateSplineBucket, type TraderStateSplineDelta, type TraderStateSplineRow, type TraderStateSplineSnapshot, type TraderStateStatus, type TraderStateStopLossOrderKind, type TraderStateStopLossTrigger, type TraderStateStoreClientLike, type TraderStateSubaccountDelta, type TraderStateSubaccountSnapshot, type TraderStateSubaccountSnapshotState, type TraderStateSubaccountState, type TraderStateTakeProfitTrigger, type TraderStateTradeHistoryDelta, type TraderStateTrigger, type TraderStateTriggerDelta, type TraderStateTriggerRow, type TraderStateTriggerSnapshot, type TraderStateUpdate, TraderStateUpdateSchema, type TraderSubaccountAddressParams, type TraderView, TraderViewSchema, type TradingCandlesQuery, TradingCandlesQuerySchema, type TransferCollateralAccounts, type TransferCollateralChildToParentAccounts, type TransferCollateralChildToParentIx, type TransferCollateralChildToParentParams, type TransferCollateralIx, type TransferCollateralParams, type TransferFeeTier, type TriggerOrderParams, type TriggerOrderParamsInput, USDC_MINT_ADDRESS, type UncrossCrankAccounts, type UncrossCrankInstruction, type UncrossCrankIx, type UncrossCrankParams, type UpdateSplineParametersParamsWithOrdering, type UpdateSplineParametersWithOrderingIx, type UpdateSplinePositionLimitsConfigIx, type UpdateSplinePositionLimitsConfigParams, type UpdateSplinePriceIx, type UpdateSplinePriceParams, type UpdateSplinePriceParamsWithOrdering, type UpdateSplinePriceWithOrderingIx, type UpdateTraderStateAccounts, type UpdateTraderStateIx, type UpdateTraderStateParams, type UserAdlLiquidationHistoryPoint, type UserBackstopLiquidationHistoryPoint, type UserLiquidationHistoryBasePoint, type UserLiquidationHistoryKind, type UserLiquidationHistoryPoint, UserLiquidationHistoryPointSchema, type UserLiquidationHistoryRequest, type UserLiquidationHistoryResponse, UserLiquidationHistoryResponseSchema, type UserLiquidationHistoryRole, type UserLiquidationHistoryType, type UserMarketLiquidationHistoryPoint, type ValidateInviteRequest, ValidateInviteRequestSchema, type ValidateInviteResponse, ValidateInviteResponseSchema, WalletLoginRequest, WalletNonceResponse, WalletNonceResponseSchema, WalletTransactionChallengeRequest, WalletTransactionChallengeResponse, WalletTransactionChallengeResponseSchema, WalletTransactionLoginRequest, type WithdrawFlowInstructions, type WithdrawFlowParams, type WithdrawFlowResult, type WithdrawFundsAccounts, type WithdrawFundsIx, type WithdrawFundsParams, type WithdrawIxsResult, type WithdrawQueueAddress, type WithdrawQueueHeader, type WithdrawThrottle, type WsChannelRegistration, type WsClient, type WsClientConfig, type WsClientOpts, advanceCounter, aggregateLimitOrderStateFromOrders, index_d_exports as api, index_d_exports$1 as auth, baseLots, baseLotsPerTick, baseUnitsToBaseLotsWithMarketParams, buildAcceptEscrowRequestIx, buildActivateReferralTxRequest, buildCancelAll, buildCancelAllIx, buildCancelAllIxResolved, buildCancelConditionalOrder, buildCancelConditionalOrderIx, buildCancelEscrowRequestIx, buildCancelOrdersById, buildCancelOrdersByIdIx, buildCancelOrdersByIdIxResolved, buildCancelStopLoss, buildCancelStopLossIx, buildCancelStopLossIxResolved, buildCancelUpTo, buildCancelUpToIx, buildCancelUpToIxResolved, buildCreateAssociatedTokenAccountIdempotent, buildCreateAssociatedTokenAccountIdempotentSync, buildCreateConditionalOrdersAccount, buildCreateConditionalOrdersAccountIx, buildCreateEscrowAccountIx, buildCreateEscrowRequest, buildCreateEscrowRequestIx, buildCreateEscrowRequestIxResolved, buildCreatePermissionIx, buildDeactivateSplineIx, buildDelegateTrader, buildDelegateTraderIx, buildDelegateTraderIxResolved, buildDepositFlow, buildDepositFunds, buildDepositFundsIx, buildDepositFundsIxResolved, buildDepositIxsResolved, buildEmberDeposit, buildEmberDepositIx, buildEmberDepositIxResolved, buildEmberWithdraw, buildEmberWithdrawIx, buildEmberWithdrawIxResolved, buildFlameDepositFundingFlow, buildGrantEscrowPermissionFlow, buildHawkeyeViewBboIx, buildHawkeyeViewFundingIx, buildHawkeyeViewLiquidationPriceIx, buildHawkeyeViewMarginForAssetIx, buildHawkeyeViewMarginIx, buildLimitOrderMarginStateFromOrders, buildLimitOrderMarginStateFromOrdersAtMark, buildLimitOrderPacketFromMarketParams, buildMarginPositionStateFromSnapshot, buildMarketMarginInputsFromSnapshot, buildMarketOrderPacketFromMarketParams, buildMarketParamsBySymbol, buildMarketParamsBySymbol$1 as buildMarketParamsBySymbolFromParams, buildMarketParamsFromSummary, buildNormalizedMarketParamsBySymbol, buildOnboardTraderDelegated, buildOnboardTraderDelegatedIx, buildOnboardTraderDelegatedIxResolved, buildPlaceAttachedConditionalOrder, buildPlaceAttachedConditionalOrderIx, buildPlaceLimitOrder, buildPlaceLimitOrderFlow, buildPlaceLimitOrderIx, buildPlaceLimitOrderIxResolved, buildPlaceLimitOrderWithConditionals, buildPlaceLimitOrderWithConditionalsIx, buildPlaceMarketOrder, buildPlaceMarketOrderDelegated, buildPlaceMarketOrderDelegatedIx, buildPlaceMarketOrderDelegatedIxResolved, buildPlaceMarketOrderFlow, buildPlaceMarketOrderIx, buildPlaceMarketOrderIxResolved, buildPlaceMultiLimitOrderFlow, buildPlaceMultiLimitOrderIx, buildPlaceMultiLimitOrderIxResolved, buildPlacePositionConditionalOrder, buildPlacePositionConditionalOrderIx, buildPlacePostOnlyOrder, buildPlacePostOnlyOrderIx, buildPlacePostOnlyOrderIxResolved, buildPlaceStopLoss, buildPlaceStopLossIx, buildPlaceStopLossIxResolved, buildReferralActivationTransaction, buildRegisterSplineIx, buildRegisterTrader, buildRegisterTraderIx, buildRegisterTraderIxResolved, buildRevokeEscrowPermissionFlow, buildSetComputeUnitLimitIx, buildSetPermissionDelegatedIx, buildSetPermissionIx, buildSplTokenApprove, buildSplTokenTransfer, buildSubaccountMarginInputsFromSnapshot, buildSyncParentToChild, buildSyncParentToChildIx, buildSyncParentToChildIxResolved, buildTakeProfitStopLossTriggerOrders, buildTraderMarginInputsFromSnapshot, buildTraderStateSubscriptionKey, buildTransferCollateral, buildTransferCollateralChildToParent, buildTransferCollateralChildToParentIx, buildTransferCollateralChildToParentIxResolved, buildTransferCollateralIx, buildTransferCollateralIxResolved, buildTriggerOrderParams, buildUncrossCrank, buildUncrossCrankIx, buildUncrossCrankIxResolved, buildUpdateSplineParametersWithOrderingIx, buildUpdateSplinePositionLimitsConfigIx, buildUpdateSplinePriceIx, buildUpdateSplinePriceWithOrderingIx, buildUpdateTraderStateIx, buildWithdrawFlow, buildWithdrawFunds, buildWithdrawFundsIx, buildWithdrawFundsIxResolved, buildWithdrawIxsResolved, calculateLiquidationPriceUsd, cancelAllOrders, cancelOrdersById, cancelUpToOrders, chunkScaleLevelsForTx, clampScaleBias, clampScaleOrderCount, clientPhoenixInstructionAddresses, computeMarketLiquidationPriceFromMargin, computeMarketProjectedLiquidationFromMargin, computeProjectedLiquidation, computeScaleOrderLevels, computeSubaccountLiquidationPricesFromInputs, computeSubaccountLiquidationPricesFromMargin, computeSubaccountMargin, computeSubaccountMarginFromInputs, computeSubaccountProjectedLiquidationFromMargin, computeTraderLiquidationPricesFromInputs, computeTraderLiquidationPricesFromMargin, computeTraderMargin, computeTraderMarginFromInputs, createAccountFetcher, createAccountFetcherWithDefault, createAllMidsAdapter, createCandlesAdapter, createEscrowRequest, createExchangeAdapter, createExchangeStatusAdapter, createFillsAdapter, createFundingRateAdapter, createL2BookAdapter, createMarginCalculator, createMarkPriceAdapter, createMarketAdapter, createMarketStatsAdapter, createNotificationsAdapter, createOrderbookAdapter, createPhoenixClient, createPhoenixExchangeCache, createPhoenixExchangeCacheStore, createPhoenixExchangeMarketSelection, createPhoenixExchangeMetadata, createPhoenixIxClient, createPhoenixMarketData, createPhoenixMarketDataSelection, createPhoenixOrderbookManager, createPhoenixPdaClient, createPhoenixRpcClient, createPhoenixTraderStateManager, createPhoenixWsClient, createPhoenixWsFacade, createProjectedLiquidationCalculator, createServiceAccountAuthSigner, createTraderStateAdapter, createTraderStateStore, createWsClient, debugAuth, decodeConditionalOrderCollection, decodeGlobalConfiguration, decodeHawkeyeReturnData, decodeMint, decodeOrderbook, decodeOrderbookHeader, decodePermission, decodePerpAssetMap, decodeSplineCollection, decodeStopLosses, decodeTokenAccount, decodeTrader, decodeTraderPreferenceFlags, decodeWithdrawQueueHeader, del, depositFunds, deriveFlameDepositAddress, deriveFlameDepositAddresses, deriveFlameProxyAuthorityAddress, deriveTraderAddresses, encodeHawkeyeSimulationTransaction, encodeTraderPreferences, executionPriceFromSlippageBps, fetchConditionalOrderCollection, fetchGlobalConfiguration, fetchMint, fetchOrderbookHeader, fetchPermission, fetchPerpAssetMap, fetchRequiredAccounts, fetchSplineCollection, fetchStopLosses, fetchSubaccountForAsset, fetchTokenAccount, fetchTrader, fetchWithdrawQueueHeader, index_d_exports$2 as flight, fromSnapshot, generateAccountMeta, generateArenaAccounts, generatePadding, generateReadonlyAccount, generateReadonlySignerAccount, generateWritableAccount, generateWritableSignerAccount, get, getAcceptEscrowRequestCodec, getAcceptEscrowRequestDecoder, getAcceptEscrowRequestEncoder, getActiveTraderBufferAddresses, getArenaAddresses, getBaseLotsCodec, getBaseLotsDecoder, getBaseLotsEncoder, getBaseLotsPerTickCodec, getBaseLotsPerTickDecoder, getBaseLotsPerTickEncoder, getCancelAllCodec, getCancelAllDecoder, getCancelAllEncoder, getCancelConditionalOrderCodec, getCancelConditionalOrderDecoder, getCancelConditionalOrderEncoder, getCancelConditionalOrderParamsDecoder, getCancelConditionalOrderParamsEncoder, getCancelEscrowRequestCodec, getCancelEscrowRequestDecoder, getCancelEscrowRequestEncoder, getCancelIdCodec, getCancelIdDecoder, getCancelIdEncoder, getCancelOrdersByIdCodec, getCancelOrdersByIdDecoder, getCancelOrdersByIdEncoder, getCancelStopLossCodec, getCancelStopLossDecoder, getCancelStopLossEncoder, getCancelUpToCodec, getCancelUpToDecoder, getCancelUpToEncoder, getCancelUpToInstructionCodec, getCancelUpToInstructionDecoder, getCancelUpToInstructionEncoder, getClientTraderAddresses, getCondensedOrderDecoder, getCondensedOrderEncoder, getConditionalOrderCollectionDecoder, getConditionalOrderPacketCodec, getConditionalOrderPacketDecoder, getConditionalOrderPacketEncoder, getCreateConditionalOrdersAccountCodec, getCreateConditionalOrdersAccountDecoder, getCreateConditionalOrdersAccountEncoder, getCreateEscrowAccountCodec, getCreateEscrowAccountDecoder, getCreateEscrowAccountEncoder, getCreateEscrowRequestCodec, getCreateEscrowRequestDecoder, getCreateEscrowRequestEncoder, getCreateEscrowRequestParamsCodec, getCreateEscrowRequestParamsDecoder, getCreateEscrowRequestParamsEncoder, getCreatePermissionEncoder, getDelegateTraderCodec, getDelegateTraderDecoder, getDelegateTraderEncoder, getDepositFundsCodec, getDepositFundsDecoder, getDepositFundsEncoder, getDirectionCodec, getDirectionDecoder, getDirectionEncoder, getEmberDepositCodec, getEmberDepositDecoder, getEmberDepositEncoder, getEmberStateAddress, getEmberVaultAddress, getEmberWithdrawCodec, getEmberWithdrawDecoder, getEmberWithdrawEncoder, getFIFOOrderIdCodec, getFIFOOrderIdDecoder, getFIFOOrderIdEncoder, getFixedLengthArrayCodec, getGlobalConfigurationDecoder, getGlobalTraderIndexAddresses, getImmediateOrCancelOrderPacketDecoder, getImmediateOrCancelOrderPacketEncoder, getLimitOrderPacketDecoder, getLimitOrderPacketEncoder, getMarketAddressForSymbol, getMarketMetadataForSymbol, getMintCodec, getMintDecoder, getMintEncoder, getMultipleOrderPacketDecoder, getMultipleOrderPacketEncoder, getOnboardTraderDelegatedCodec, getOnboardTraderDelegatedDecoder, getOnboardTraderDelegatedEncoder, getOptionToNullDecoder, getOptionToNullEncoder, getOrFetchCached, getOrderFlagsDecoder, getOrderFlagsEncoder, getOrderbookDecoder, getOrderbookHeaderDecoder, getPermissionDecoder, getPerpAssetMapDecoder, getPhoenixConditionalOrdersAddress, getPhoenixEscrowAddress, getPhoenixGlobalConfigurationAddress, getPhoenixGlobalVaultAddress, getPhoenixInstructionAddresses, getPhoenixLogAuthorityAddress, getPhoenixPermissionAddress, getPhoenixProgramAddress, getPhoenixSplineCollectionAddress, getPhoenixStopLossAddress, getPhoenixTraderSubaccountAddress, getPhoenixTraderTokenAccountAddress, getPlaceAttachedConditionalOrderCodec, getPlaceAttachedConditionalOrderDecoder, getPlaceAttachedConditionalOrderEncoder, getPlaceAttachedConditionalOrderParamsCodec, getPlaceAttachedConditionalOrderParamsDecoder, getPlaceAttachedConditionalOrderParamsEncoder, getPlaceLimitOrderCodec, getPlaceLimitOrderDecoder, getPlaceLimitOrderEncoder, getPlaceLimitOrderWithConditionalsCodec, getPlaceLimitOrderWithConditionalsDecoder, getPlaceLimitOrderWithConditionalsEncoder, getPlaceLimitOrderWithConditionalsParamsCodec, getPlaceLimitOrderWithConditionalsParamsDecoder, getPlaceLimitOrderWithConditionalsParamsEncoder, getPlaceMarketOrderCodec, getPlaceMarketOrderDecoder, getPlaceMarketOrderDelegatedCodec, getPlaceMarketOrderDelegatedDecoder, getPlaceMarketOrderDelegatedEncoder, getPlaceMarketOrderEncoder, getPlaceMultiLimitOrderCodec, getPlaceMultiLimitOrderDecoder, getPlaceMultiLimitOrderEncoder, getPlacePositionConditionalOrderCodec, getPlacePositionConditionalOrderDecoder, getPlacePositionConditionalOrderEncoder, getPlacePositionConditionalOrderParamsCodec, getPlacePositionConditionalOrderParamsDecoder, getPlacePositionConditionalOrderParamsEncoder, getPlacePostOnlyOrderCodec, getPlacePostOnlyOrderDecoder, getPlacePostOnlyOrderEncoder, getPlaceStopLossCodec, getPlaceStopLossDataDecoder, getPlaceStopLossDataEncoder, getPlaceStopLossDecoder, getPlaceStopLossEncoder, getPostOnlyOrderPacketDecoder, getPostOnlyOrderPacketEncoder, getQuoteLotsCodec, getQuoteLotsDecoder, getQuoteLotsEncoder, getReferralActivationTraderState, getRegisterTraderInstructionCodec, getRegisterTraderInstructionDecoder, getRegisterTraderInstructionEncoder, getRegisterTraderParamsCodec, getRegisterTraderParamsDecoder, getRegisterTraderParamsEncoder, getSelfTradeBehaviorDecoder, getSelfTradeBehaviorEncoder, getSetPermissionDelegatedInstructionCodec, getSetPermissionDelegatedInstructionDecoder, getSetPermissionDelegatedInstructionEncoder, getSetPermissionInstructionCodec, getSetPermissionInstructionDecoder, getSetPermissionInstructionEncoder, getSetPermissionParamsCodec, getSetPermissionParamsDecoder, getSetPermissionParamsEncoder, getSideDecoder, getSideEncoder, getSignedBaseLotsCodec, getSignedBaseLotsDecoder, getSignedBaseLotsEncoder, getSignedQuoteLotsCodec, getSignedQuoteLotsDecoder, getSignedQuoteLotsEncoder, getSplineCollectionDecoder, getStopLossOrderKindCodec, getStopLossOrderKindDecoder, getStopLossOrderKindEncoder, getStopLossesDecoder, getSymbolCodec, getSymbolDecoder, getSymbolEncoder, getSyncParentToChildCodec, getSyncParentToChildDecoder, getSyncParentToChildEncoder, getTicksCodec, getTicksDecoder, getTicksEncoder, getTokenAccountCodec, getTokenAccountDecoder, getTokenAccountEncoder, getTraderAddresses, getTraderDecoder, getTransferCollateralChildToParentCodec, getTransferCollateralChildToParentDecoder, getTransferCollateralChildToParentEncoder, getTransferCollateralCodec, getTransferCollateralDecoder, getTransferCollateralEncoder, getTriggerOrderParamsCodec, getTriggerOrderParamsDecoder, getTriggerOrderParamsEncoder, getUncrossCrankCodec, getUncrossCrankDecoder, getUncrossCrankEncoder, getUncrossCrankInstructionCodec, getUncrossCrankInstructionDecoder, getUncrossCrankInstructionEncoder, getWithdrawFundsCodec, getWithdrawFundsDecoder, getWithdrawFundsEncoder, getWithdrawQueueHeaderDecoder, hasReferralActivationCapabilities, invalidateCacheKey, isAccessExpired, isAccessExpiringWithin, isAuthDebugEnabled, isExternalSessionControl, isRefreshExpired, loadServiceAccountCredentialFromEnv, loadServiceAccountCredentialFromPath, loginWithServiceAccountCredential, loginWithServiceAccountFromEnv, loginWithServiceAccountSigner, normalizeActions, normalizeMarketParams, normalizeTriggerOrderParams, patch, phoenixInstructionAddresses, placeLimitOrder, placeMarketOrder, placeMarketOrderDelegated, placePostOnlyOrder, post, previewScaleOrder, priceUsdToTicks, priceUsdToTicksWithMarketParams, projectExchangeMarket, projectPhoenixExchangeMarketState, projectPhoenixMarket, projectPhoenixMarketDataSelectionState, projectPhoenixMarketsBySymbol, put, quoteLots, referralActivationExchangeAccountsFromSnapshot, registerSubscription, registerSubscriptions, registerTrader, resetFromAuthResponse, resolvePhoenixEnv, resolvePhoenixInstructionAddresses, scaleLevelsToMultipleOrderPacket, selectExchangeMarket, selectExchangeMarketMetadata, selectExchangeMarketStatus, selectMarketDataRow, selectPhoenixExchangeMarket, selectPhoenixExchangeMarketChange, selectPhoenixExchangeMarketMetadata, selectPhoenixExchangeMarketState, selectPhoenixExchangeMarketStatus, selectPhoenixMarkPrice, selectPhoenixMarketDataRow, selectPhoenixMidPrice, send, serializeReferralActivationSignedTransaction, sha2_const, side, signedBaseLots, signedQuoteLots, simulateMarginFromInputs, simulateMarginScenariosFromInputs, simulatePositionFillFromInputs, symbol, ticks, ticksToUsdWithMarketParams, toMaxPositions, toSnapshot, toWebSocketUrl, traderPreferenceBit, traderPreferenceKey, transferCollateral, uncrossCrank, withdrawFunds, index_d_exports$3 as ws };
//# sourceMappingURL=index.d.ts.map