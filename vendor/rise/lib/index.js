import { t as __exportAll } from "./chunk-BYypO7fO.js";
import * as z$1 from "zod";
import z from "zod";
import { sha256 } from "@noble/hashes/sha2.js";
import { AccountRole, address, appendTransactionMessageInstructions, combineCodec, compileTransaction, createDecoder, createKeyPairSignerFromPrivateKeyBytes, createSignableMessage, createSolanaRpc, createTransactionMessage, fetchEncodedAccount, fixDecoderSize, fixEncoderSize, getAddressDecoder, getArrayDecoder, getArrayEncoder, getBase58Decoder, getBase58Encoder, getBase64EncodedWireTransaction, getBooleanDecoder, getBooleanEncoder, getBytesDecoder, getBytesEncoder, getConstantDecoder, getConstantEncoder, getDiscriminatedUnionDecoder, getDiscriminatedUnionEncoder, getEnumDecoder, getEnumEncoder, getHiddenPrefixDecoder, getHiddenPrefixEncoder, getI128Decoder, getI32Decoder, getI64Decoder, getI64Encoder, getI8Decoder, getOptionDecoder, getOptionEncoder, getProgramDerivedAddress, getStructDecoder, getStructEncoder, getU128Decoder, getU128Encoder, getU16Decoder, getU32Codec, getU32Decoder, getU32Encoder, getU64Decoder, getU64Encoder, getU8Codec, getU8Decoder, getU8Encoder, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, transformDecoder, transformEncoder } from "@solana/kit";
import { base64, base64urlnopad } from "@scure/base";
import { decompress } from "fzstd";
import { assign, createActor, setup } from "xstate";
import { createStore } from "zustand/vanilla";

//#region src/errors.ts
var PhoenixHttpError = class extends Error {
	body;
	constructor(status, message, code, retryAfterSeconds, body, attempts) {
		super(message);
		this.status = status;
		this.code = code;
		this.retryAfterSeconds = retryAfterSeconds;
		this.attempts = attempts;
		this.name = "PhoenixHttpError";
		this.body = body;
	}
};
var PhoenixAuthError = class extends Error {
	status;
	retryAfterSeconds;
	retryAfterMs;
	constructor(message, code, options = {}) {
		super(message, { cause: options.cause });
		this.code = code;
		this.name = "PhoenixAuthError";
		this.status = options.status;
		this.retryAfterSeconds = options.retryAfterSeconds;
		if (options.retryAfterSeconds !== void 0) this.retryAfterMs = Math.max(0, options.retryAfterSeconds * 1e3);
		else if (options.retryAt !== void 0 && options.retryAt !== null) this.retryAfterMs = Math.max(0, options.retryAt - Date.now());
	}
};

//#endregion
//#region src/http/rateLimitRetry.ts
const DEFAULT_RATE_LIMIT_RETRY_CONFIG = {
	maxRetries: 2,
	maxTotalWaitMs: 15e3,
	fallbackDelayMs: 1e3
};
const DEFAULT_FALLBACK_JITTER_RATIO = .15;
const finiteNonNegative = (value) => value !== void 0 && Number.isFinite(value) && value >= 0;
const resolveRateLimitRetryConfig = (config) => {
	if (config === false) return null;
	return {
		maxRetries: finiteNonNegative(config?.maxRetries) ? Math.floor(config.maxRetries) : DEFAULT_RATE_LIMIT_RETRY_CONFIG.maxRetries,
		maxTotalWaitMs: finiteNonNegative(config?.maxTotalWaitMs) ? Math.ceil(config.maxTotalWaitMs) : DEFAULT_RATE_LIMIT_RETRY_CONFIG.maxTotalWaitMs,
		fallbackDelayMs: finiteNonNegative(config?.fallbackDelayMs) ? Math.ceil(config.fallbackDelayMs) : DEFAULT_RATE_LIMIT_RETRY_CONFIG.fallbackDelayMs
	};
};
const parseRetryAfter = (value, nowMs = Date.now()) => {
	if (!value) return void 0;
	const raw = value.trim();
	if (!raw) return void 0;
	const parsedSeconds = Number(raw);
	if (Number.isFinite(parsedSeconds) && parsedSeconds >= 0) {
		const retryAfterMs = Math.ceil(parsedSeconds * 1e3);
		return {
			raw,
			retryAfterMs,
			retryAfterSeconds: Math.ceil(retryAfterMs / 1e3)
		};
	}
	const retryAtMs = Date.parse(raw);
	if (Number.isNaN(retryAtMs)) return void 0;
	const retryAfterMs = Math.max(0, retryAtMs - nowMs);
	return {
		raw,
		retryAfterMs,
		retryAfterSeconds: Math.ceil(retryAfterMs / 1e3)
	};
};
const parseRetryAfterSeconds = (value, nowMs) => parseRetryAfter(value, nowMs)?.retryAfterSeconds;
const isRateLimitRetryableMethod = (method) => {
	const normalized = method.toUpperCase();
	return normalized === "GET" || normalized === "HEAD";
};
const rateLimitRetryAttempts = /* @__PURE__ */ new WeakMap();
const setRateLimitRetryAttempts = (response, attempts) => {
	if (Number.isFinite(attempts) && attempts > 0) rateLimitRetryAttempts.set(response, Math.floor(attempts));
};
const getRateLimitRetryAttempts = (response) => rateLimitRetryAttempts.get(response);
const fallbackRateLimitDelayMs = (config) => {
	const jitter = 1 - DEFAULT_FALLBACK_JITTER_RATIO + Math.random() * DEFAULT_FALLBACK_JITTER_RATIO * 2;
	return Math.max(0, Math.round(config.fallbackDelayMs * jitter));
};
const rateLimitRetryDecision = (response, config, totalWaitMs) => {
	const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
	const waitMs = retryAfter?.retryAfterMs ?? fallbackRateLimitDelayMs(config);
	const nextTotalWaitMs = totalWaitMs + waitMs;
	const retryAfterSeconds = retryAfter?.retryAfterSeconds;
	const baseDecision = {
		waitMs,
		nextTotalWaitMs,
		...retryAfterSeconds !== void 0 ? { retryAfterSeconds } : {}
	};
	if (nextTotalWaitMs > config.maxTotalWaitMs) return {
		kind: "exhausted",
		...baseDecision
	};
	return {
		kind: "retry",
		...baseDecision
	};
};

//#endregion
//#region src/http/transport.ts
function appendQueryParams(url, params) {
	if (params instanceof URLSearchParams) {
		params.forEach((value, key) => url.searchParams.append(key, value));
		return;
	}
	for (const [key, value] of Object.entries(params)) {
		if (value === null || value === void 0) continue;
		if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, String(item));
		else url.searchParams.set(key, String(value));
	}
}
const parseErrorPayload$1 = (responseBody) => {
	if (!responseBody.trim()) return {};
	try {
		const parsed = JSON.parse(responseBody);
		return {
			code: typeof parsed.error === "string" ? parsed.error : void 0,
			message: typeof parsed.message === "string" ? parsed.message : void 0,
			body: parsed
		};
	} catch {
		return {};
	}
};
function formatHttpErrorMessage(method, endpoint, response, responseBody) {
	const url = response.url || endpoint;
	const statusText = response.statusText.trim();
	const statusLine = `${method.toUpperCase()} ${url} failed with HTTP ${response.status}${statusText ? ` ${statusText}` : ""}`;
	const trimmedBody = responseBody.trim();
	if (trimmedBody.length === 0) return statusLine;
	return `${statusLine}\n${trimmedBody}`;
}
async function send(transport, method, endpoint, schema, options, body) {
	const response = await transport.fetch(method, endpoint, options, body);
	if (!response.ok) {
		const retryAfter = parseRetryAfterSeconds(response.headers.get("retry-after"));
		const attempts = getRateLimitRetryAttempts(response);
		const responseBody = await response.text().catch(() => "");
		const payload = parseErrorPayload$1(responseBody);
		throw new PhoenixHttpError(response.status, formatHttpErrorMessage(method, endpoint, response, responseBody), payload.code, retryAfter, payload.body, attempts);
	}
	const data = await response.json();
	return schema.parse(data);
}
const get = (t, ep, s, o) => send(t, "GET", ep, s, o);
const post = (t, ep, s, body, o) => send(t, "POST", ep, s, o, body);
const put = (t, ep, s, body, o) => send(t, "PUT", ep, s, o, body);
const patch = (t, ep, s, body, o) => send(t, "PATCH", ep, s, o, body);
const del = (t, ep, s, o) => send(t, "DELETE", ep, s, o);

//#endregion
//#region src/api/candles/types.ts
const ApiCandleWireSchema = z.object({
	time: z.number().int(),
	open: z.number(),
	high: z.number(),
	low: z.number(),
	close: z.number(),
	markOpen: z.number().optional(),
	markHigh: z.number().optional(),
	markLow: z.number().optional(),
	markClose: z.number().optional(),
	volume: z.number(),
	volumeQuote: z.number().optional(),
	tradeCount: z.number().int(),
	isExternal: z.boolean().optional(),
	externalSource: z.string().optional()
});
const ApiCandleSchema = ApiCandleWireSchema.transform(({ isExternal: _isExternal, ...rest }) => rest);
const TradingCandlesQuerySchema = z.object({
	timeframe: z.string(),
	startTime: z.number().optional(),
	endTime: z.number().optional(),
	limit: z.number().optional(),
	enableExternalSource: z.boolean().optional()
});

//#endregion
//#region src/api/utils/query.ts
/**
* Remove null/undefined values from a params object, preserving field names.
*/
const compactParams = (params) => {
	if (!params) return void 0;
	const cleaned = {};
	for (const key in params) if (Object.prototype.hasOwnProperty.call(params, key) && params[key] !== void 0 && params[key] !== null) cleaned[key] = params[key];
	return Object.keys(cleaned).length > 0 ? cleaned : void 0;
};

//#endregion
//#region src/api/candles/client.ts
var V1CandlesClient = class {
	constructor(http) {
		this.http = http;
	}
	async getCandles(symbol, params) {
		return get(this.http, `/v1/candles/${symbol}`, ApiCandleSchema.array(), { params: compactParams(params) });
	}
};

//#endregion
//#region src/api/collateral/types.ts
const toNumber$3 = (value, fieldName) => {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		if (value.trim().length > 0) {
			const parsed = Number(value);
			if (!Number.isNaN(parsed)) return parsed;
		}
		const dateParsed = Date.parse(value);
		if (!Number.isNaN(dateParsed)) return dateParsed;
	}
	throw new Error(`Invalid numeric value for ${fieldName}`);
};
const requireField$3 = (value, fieldName) => {
	if (value === void 0 || value === null) throw new Error(`Missing field ${fieldName} in collateral history response`);
	return value;
};
const parseEventType = (value) => {
	if (typeof value === "string") {
		const normalized = value.toLowerCase();
		if (normalized === "deposit" || normalized === "withdrawal" || normalized === "transfer") return normalized;
	}
	throw new Error(`Invalid event type: ${String(value)}`);
};
const RawCollateralEventSchema = z.object({
	slot: z.union([z.number(), z.string()]),
	slotIndex: z.union([z.number(), z.string()]),
	eventIndex: z.union([z.number(), z.string()]),
	traderPdaIndex: z.union([z.number(), z.string()]),
	traderSubaccountIndex: z.union([z.number(), z.string()]),
	eventType: z.string(),
	amount: z.union([z.number(), z.string()]),
	collateralAfter: z.union([z.number(), z.string()]),
	timestamp: z.union([z.number(), z.string()])
}).loose();
const CollateralEventSchema = RawCollateralEventSchema.transform((raw) => ({
	slot: toNumber$3(raw.slot, "collateralEvent.slot"),
	slotIndex: toNumber$3(raw.slotIndex, "collateralEvent.slotIndex"),
	eventIndex: toNumber$3(raw.eventIndex, "collateralEvent.eventIndex"),
	traderPdaIndex: toNumber$3(raw.traderPdaIndex, "collateralEvent.traderPdaIndex"),
	traderSubaccountIndex: toNumber$3(raw.traderSubaccountIndex, "collateralEvent.traderSubaccountIndex"),
	eventType: parseEventType(raw.eventType),
	amount: toNumber$3(raw.amount, "collateralEvent.amount"),
	collateralAfter: toNumber$3(raw.collateralAfter, "collateralEvent.collateralAfter"),
	timestamp: toNumber$3(raw.timestamp, "collateralEvent.timestamp")
}));
const RawCollateralHistoryResponseSchema = z.object({
	data: z.array(RawCollateralEventSchema),
	nextCursor: z.string().nullable().optional(),
	prevCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const CollateralHistoryResponseSchema = RawCollateralHistoryResponseSchema.transform((raw) => ({
	data: raw.data.map((event) => CollateralEventSchema.parse(event)),
	nextCursor: raw.nextCursor ?? null,
	prevCursor: raw.prevCursor ?? null,
	hasMore: requireField$3(raw.hasMore, "collateralHistory.hasMore")
}));

//#endregion
//#region src/api/collateral/client.ts
const buildCollateralHistoryQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.pdaIndex !== void 0) params.pdaIndex = request.pdaIndex;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.nextCursor) params.nextCursor = request.nextCursor;
	if (request.prevCursor) params.prevCursor = request.prevCursor;
	if (request.cursor) params.cursor = request.cursor;
	return Object.keys(params).length > 0 ? params : void 0;
};
var V1CollateralClient = class {
	constructor(http) {
		this.http = http;
	}
	async getUserCollateralHistory(userPubkey, request) {
		return get(this.http, `/v1/users/${encodeURIComponent(userPubkey)}/collateral-history`, CollateralHistoryResponseSchema, { params: buildCollateralHistoryQuery(request) });
	}
	async getTraderCollateralHistory(authority, request) {
		return get(this.http, `/v1/trader/${encodeURIComponent(authority)}/collateral-history`, CollateralHistoryResponseSchema, { params: buildCollateralHistoryQuery(request) });
	}
	async getTraderPdaCollateralHistory(traderPubkey, request) {
		return get(this.http, `/v1/traders/${encodeURIComponent(traderPubkey)}/collateral-history`, CollateralHistoryResponseSchema, { params: buildCollateralHistoryQuery(request) });
	}
	async getAllUserCollateralHistory(userPubkey, pageSize = 1e3, request) {
		const allEvents = [];
		let cursor;
		let hasMore = true;
		while (hasMore) {
			const response = await this.getUserCollateralHistory(userPubkey, {
				...request,
				limit: pageSize,
				nextCursor: cursor
			});
			allEvents.push(...response.data);
			hasMore = response.hasMore;
			cursor = response.nextCursor ?? void 0;
		}
		return allEvents;
	}
	async getAllTraderCollateralHistory(authority, pageSize = 1e3, request) {
		const allEvents = [];
		let cursor;
		let hasMore = true;
		while (hasMore) {
			const response = await this.getTraderCollateralHistory(authority, {
				...request,
				limit: pageSize,
				nextCursor: cursor
			});
			allEvents.push(...response.data);
			hasMore = response.hasMore;
			cursor = response.nextCursor ?? void 0;
		}
		return allEvents;
	}
	async getAllTraderPdaCollateralHistory(traderPubkey, pageSize = 1e3, request) {
		const allEvents = [];
		let cursor;
		let hasMore = true;
		while (hasMore) {
			const response = await this.getTraderPdaCollateralHistory(traderPubkey, {
				...request,
				limit: pageSize,
				nextCursor: cursor
			});
			allEvents.push(...response.data);
			hasMore = response.hasMore;
			cursor = response.nextCursor ?? void 0;
		}
		return allEvents;
	}
};

//#endregion
//#region src/primitives/TokenAmount/types.ts
const TokenAmountSchema = z.object({
	value: z.number(),
	decimals: z.number(),
	ui: z.string()
});

//#endregion
//#region src/ws/numericSchemas.ts
const numericBigint$1 = (label) => z.bigint().or(z.string().regex(/^-?\d+$/)).or(z.number().int().refine((v) => Number.isSafeInteger(v), `${label} must be a safe integer`)).transform((v) => typeof v === "bigint" ? v : BigInt(v));

//#endregion
//#region src/api/exchange/types.ts
const AuthoritySetSchema = z.object({
	rootAuthority: z.string(),
	riskAuthority: z.string(),
	marketAuthority: z.string(),
	oracleAuthority: z.string(),
	adlAuthority: z.string(),
	cancelAuthority: z.string(),
	backstopAuthority: z.string()
});
const ExchangeKeysSchema = z.object({
	globalConfig: z.string(),
	currentAuthorities: AuthoritySetSchema,
	pendingAuthorities: AuthoritySetSchema,
	canonicalMint: z.string(),
	globalVault: z.string(),
	perpAssetMap: z.string(),
	globalTraderIndex: z.array(z.string()),
	activeTraderBuffer: z.array(z.string()),
	withdrawQueue: z.string()
});
const RegisterIxAccountMetaSchema = z.object({
	pubkey: z.string(),
	isSigner: z.boolean(),
	isWritable: z.boolean()
});
const RegisterIxInstructionSchema = z.object({
	data: z.array(z.number().int().min(0).max(255)),
	keys: z.array(RegisterIxAccountMetaSchema),
	programId: z.string()
});
const BuildRegisterIxsRequestSchema = z.object({
	traderAuthority: z.string(),
	txFeePayer: z.string(),
	maxPositions: z.number().int().min(32).max(128).optional()
});
const BuildRegisterIxsResponseSchema = z.object({
	instructions: z.array(RegisterIxInstructionSchema),
	traderPda: z.string(),
	traderOnboarder: z.string(),
	txFeePayer: z.string(),
	maxPositions: z.number().int(),
	includeRegisterTrader: z.boolean()
});
const SendRegisterIxsRequestSchema = z.object({
	transaction: z.string(),
	traderAuthority: z.string(),
	txFeePayer: z.string(),
	maxPositions: z.number().int().min(32).max(128).optional(),
	traderPdaIndex: z.number().int().min(0).max(255).optional(),
	traderSubaccountIndex: z.number().int().min(0).max(255).optional()
});
const SendRegisterIxsResponseSchema = z.object({
	signature: z.string(),
	traderPda: z.string(),
	traderOnboarder: z.string(),
	txFeePayer: z.string(),
	maxPositions: z.number().int(),
	includeRegisterTrader: z.boolean()
});
const ExchangeStatusViewSchema = z.object({
	active: z.boolean(),
	gated: z.boolean(),
	withdrawalsAvailable: z.boolean().default(true)
});
const ExchangeLeverageTierSchema = z.object({
	maxLeverage: z.number(),
	maxSizeBaseLots: z.number(),
	limitOrderRiskFactor: z.number(),
	limitOrderRiskFactorBps: z.number().optional()
});
const ExchangeRiskFactorsSchema = z.object({
	maintenance: z.number(),
	maintenanceBps: z.number().optional(),
	backstop: z.number(),
	backstopBps: z.number().optional(),
	highRisk: z.number(),
	highRiskBps: z.number().optional(),
	upnl: z.number(),
	upnlBps: z.number().optional(),
	upnlForWithdrawals: z.number(),
	upnlForWithdrawalsBps: z.number().optional(),
	cancelOrder: z.number(),
	cancelOrderBps: z.number().optional()
});
const MarketCalendarSchema = z.object({
	id: z.string(),
	description: z.string(),
	calendarUri: z.string(),
	contentSha256: z.string(),
	nextMarketTransitionUtc: z.string().nullable().optional()
});
const MarketPublicMetadataSchema = z.object({
	name: z.string().nullable().optional(),
	description: z.string().nullable().optional(),
	logoUri: z.string().nullable().optional(),
	coinGeckoId: z.string().nullable().optional(),
	coinMarketCapId: z.number().nullable().optional(),
	tokensXyzAssetId: z.string().nullable().optional(),
	calendar: MarketCalendarSchema.nullable().optional(),
	displayColor: z.string().nullable().optional()
});
const MarketStatsSnapshotSchema = z.object({
	slot: z.number(),
	slotIndex: z.number(),
	openInterestBaseLots: z.union([z.string(), z.number()]).transform(String),
	fundingStartIntervalTimestamp: z.union([z.string(), z.number()]).transform(String),
	cumulativeFundingRate: z.union([z.string(), z.number()]).transform(String)
});
const ExchangeMarketConfigSchema = z.object({
	symbol: z.string(),
	assetId: z.number(),
	marketStatus: z.string(),
	commodityStatus: z.string().optional(),
	commodityMetadata: z.lazy(() => ExchangeViewCommodityMetadataSchema).nullable().optional(),
	metadata: MarketPublicMetadataSchema.nullable().optional(),
	marketPubkey: z.string(),
	splinePubkey: z.string(),
	tickSize: z.number(),
	baseLotsDecimals: z.number(),
	takerFee: z.number(),
	makerFee: z.number(),
	leverageTiers: z.array(ExchangeLeverageTierSchema),
	riskFactors: ExchangeRiskFactorsSchema,
	fundingIntervalSeconds: z.number(),
	fundingPeriodSeconds: z.number(),
	maxFundingRatePerInterval: z.number(),
	maxFundingRatePerIntervalPercentage: z.number(),
	openInterestCapBaseLots: z.union([z.string(), z.number()]).transform(String),
	maxLiquidationSizeBaseLots: z.union([z.string(), z.number()]).transform(String),
	isolatedOnly: z.boolean(),
	statsSnapshot: MarketStatsSnapshotSchema.optional()
});
const ExchangeViewMarketPriceBandSchema = z.object({
	min: TokenAmountSchema,
	max: TokenAmountSchema
});
const ExchangeViewCommodityMetadataSchema = z.object({
	isCommodity: z.boolean(),
	isReopen: z.boolean(),
	isAfterHours: z.boolean(),
	status: z.string(),
	afterHoursRadius: TokenAmountSchema,
	lastKnownIndexPrice: TokenAmountSchema.nullable().optional(),
	markPriceBand: ExchangeViewMarketPriceBandSchema.nullable().optional(),
	executionPriceBand: ExchangeViewMarketPriceBandSchema.nullable().optional(),
	lastIndexExpiryTimestamp: z.number().nullable().optional()
});
const ExchangeConfigSchema = z.object({
	keys: ExchangeKeysSchema,
	markets: z.array(ExchangeMarketConfigSchema)
});
const ExchangeWsLeverageTierSchema = z.object({
	maxLeverage: z.number(),
	maxSizeBaseLots: numericBigint$1("maxSizeBaseLots"),
	limitOrderRiskFactor: z.number()
});
const ExchangeWsFundingConfigSchema = z.object({
	fundingIntervalSeconds: z.number(),
	fundingPeriodSeconds: z.number(),
	maxFundingRatePerInterval: z.number()
});
const ExchangeWsFeeConfigSchema = z.object({
	takerFee: z.number(),
	makerFee: z.number()
});
const ExchangeWsValidationRuleSchema = z.enum([
	"ignore",
	"require",
	"forbid"
]);
const ExchangeWsRiskActionPriceValidityRulesSchema = z.array(z.array(z.array(ExchangeWsValidationRuleSchema)));
const ExchangeWsMarkPriceParametersSchema = z.object({
	emaPeriodSlots: numericBigint$1("emaPeriodSlots"),
	emaDiffRadius: numericBigint$1("emaDiffRadius"),
	bookPriceRadius: numericBigint$1("bookPriceRadius"),
	commoditiesAfterHoursRadius: numericBigint$1("commoditiesAfterHoursRadius"),
	commoditiesAfterHoursRadiusBps: numericBigint$1("commoditiesAfterHoursRadiusBps").default(0n),
	adjustedExchangeSpotPriceWeight: numericBigint$1("adjustedExchangeSpotPriceWeight"),
	bookPriceWeight: numericBigint$1("bookPriceWeight"),
	exchangePerpPriceWeight: numericBigint$1("exchangePerpPriceWeight"),
	spotPriceStaleThreshold: numericBigint$1("spotPriceStaleThreshold"),
	bookPriceStaleThreshold: numericBigint$1("bookPriceStaleThreshold"),
	bookHardStaleMultiplier: z.number().default(0),
	perpPriceStaleThreshold: numericBigint$1("perpPriceStaleThreshold"),
	riskActionPriceValidityRules: ExchangeWsRiskActionPriceValidityRulesSchema,
	oracleDivergenceRadius: z.number(),
	oracleHardStaleMultiplier: z.number().default(0),
	minOracleResponses: z.number()
});
const ExchangeWsMarketPriceBandSchema = z.object({
	lower: TokenAmountSchema,
	upper: TokenAmountSchema
});
const ExchangeWsCommodityMetadataSchema = z.object({
	isCommodity: z.boolean(),
	isReopen: z.boolean(),
	isAfterHours: z.boolean(),
	status: z.string(),
	afterHoursRadius: TokenAmountSchema,
	lastKnownIndexPrice: TokenAmountSchema.nullable().optional(),
	markPriceBand: ExchangeWsMarketPriceBandSchema.nullable().optional(),
	executionPriceBand: ExchangeWsMarketPriceBandSchema.nullable().optional(),
	lastIndexExpiryTimestamp: z.number().nullable().optional()
});
const ExchangeStateSnapshotSchema = z.object({
	programId: z.string(),
	globalConfig: z.string(),
	currentAuthorities: AuthoritySetSchema,
	canonicalMint: z.string(),
	usdcMint: z.string(),
	globalVault: z.string(),
	perpAssetMap: z.string(),
	globalTraderIndex: z.array(z.string()),
	activeTraderBuffer: z.array(z.string()),
	withdrawQueue: z.string(),
	exchangeStatusBits: z.number(),
	exchangeStatusFeatures: z.array(z.string()),
	active: z.boolean(),
	gated: z.boolean(),
	withdrawalsAvailable: z.boolean().default(true)
});
const ExchangeMarketSnapshotSchema = z.object({
	symbol: z.string(),
	assetId: z.number(),
	marketStatus: z.string(),
	marketPubkey: z.string(),
	splinePubkey: z.string(),
	tickSize: z.number(),
	baseLotsDecimals: z.number(),
	takerFee: z.number(),
	makerFee: z.number(),
	leverageTiers: z.array(ExchangeWsLeverageTierSchema),
	riskFactors: ExchangeRiskFactorsSchema,
	fundingConfig: ExchangeWsFundingConfigSchema,
	openInterestCapBaseLots: numericBigint$1("openInterestCapBaseLots"),
	maxLiquidationSizeBaseLots: numericBigint$1("maxLiquidationSizeBaseLots"),
	isolatedOnly: z.boolean(),
	markPriceParameters: ExchangeWsMarkPriceParametersSchema,
	commodityMetadata: ExchangeWsCommodityMetadataSchema.nullable().optional(),
	metadata: MarketPublicMetadataSchema.nullable().optional()
});
const ExchangeSnapshotEncodingSchema = z.union([z.literal("json"), z.literal("base64+zstd")]);
const ExchangeSnapshotViewSchema = z.object({
	version: z.number(),
	sequenceNumber: numericBigint$1("sequenceNumber").optional(),
	slot: numericBigint$1("slot"),
	slotIndex: z.number(),
	exchange: ExchangeStateSnapshotSchema,
	markets: z.array(ExchangeMarketSnapshotSchema)
});

//#endregion
//#region src/api/exchange/client.ts
var V1ExchangeClient = class {
	constructor(http) {
		this.http = http;
	}
	async getExchange() {
		return get(this.http, "/v1/view/exchange", ExchangeConfigSchema);
	}
	async getSnapshot() {
		return get(this.http, "/v1/exchange/snapshot", ExchangeSnapshotViewSchema);
	}
	async getMarket(symbol) {
		return get(this.http, `/v1/view/exchange/market/${encodeURIComponent(symbol)}`, ExchangeMarketConfigSchema);
	}
	async getStatus() {
		return get(this.http, "/v1/view/exchange/status", ExchangeStatusViewSchema);
	}
	async getKeys() {
		return get(this.http, "/v1/view/exchange/keys", ExchangeKeysSchema);
	}
	async getMarkets() {
		return get(this.http, "/v1/view/exchange/markets", ExchangeMarketConfigSchema.array());
	}
	async buildRegisterIxs(request) {
		const payload = BuildRegisterIxsRequestSchema.parse(request);
		return post(this.http, "/v1/exchange/build-register-ixs", BuildRegisterIxsResponseSchema, payload);
	}
	async sendRegisterIxs(request) {
		const payload = SendRegisterIxsRequestSchema.parse(request);
		return post(this.http, "/v1/exchange/send-register-ixs", SendRegisterIxsResponseSchema, payload);
	}
};

//#endregion
//#region src/api/funding/types.ts
const toNumber$2 = (value, fieldName) => {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		if (value.trim().length > 0) {
			const parsed = Number(value);
			if (!Number.isNaN(parsed)) return parsed;
		}
		const dateParsed = Date.parse(value);
		if (!Number.isNaN(dateParsed)) return dateParsed;
	}
	throw new Error(`Invalid numeric value for ${fieldName}`);
};
const requireField$2 = (value, fieldName) => {
	if (value === void 0 || value === null) throw new Error(`Missing field ${fieldName} in funding response`);
	return value;
};
const RawFundingHourlyEventSchema = z.object({
	timestamp: z.union([z.number(), z.string()]),
	symbol: z.string(),
	fundingPayment: z.string(),
	fundingRatePercentage: z.string(),
	positionSize: z.string(),
	positionSide: z.string()
}).loose();
const FundingHourlyEventSchema = RawFundingHourlyEventSchema.transform((raw) => ({
	timestamp: toNumber$2(raw.timestamp, "fundingHourly.events.timestamp"),
	symbol: requireField$2(raw.symbol, "fundingHourly.events.symbol"),
	fundingPayment: requireField$2(raw.fundingPayment, "fundingHourly.events.fundingPayment"),
	fundingRatePercentage: requireField$2(raw.fundingRatePercentage, "fundingHourly.events.fundingRatePercentage"),
	positionSize: requireField$2(raw.positionSize, "fundingHourly.events.positionSize"),
	positionSide: requireField$2(raw.positionSide, "fundingHourly.events.positionSide")
}));
const RawFundingHourlyHistoryResponseSchema = z.object({
	events: z.array(FundingHourlyEventSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const FundingHourlyHistoryResponseSchema = RawFundingHourlyHistoryResponseSchema.transform((raw) => ({
	events: raw.events ?? [],
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: requireField$2(raw.hasMore, "fundingHourly.hasMore")
}));
const TraderFundingHistoryResponseSchema = FundingHourlyHistoryResponseSchema;
const RawFundingRatePointSchema = z.object({
	timestamp: z.union([z.number(), z.string()]),
	fundingRatePercentage: z.string()
}).loose();
const FundingRatePointSchema = RawFundingRatePointSchema.transform((raw) => ({
	timestamp: toNumber$2(raw.timestamp, "fundingRates.rates.timestamp"),
	fundingRatePercentage: requireField$2(raw.fundingRatePercentage, "fundingRates.rates.fundingRatePercentage")
}));
const RawFundingRateHistoryResponseSchema = z.object({
	marketId: z.union([z.number(), z.string()]),
	symbol: z.string(),
	rates: z.array(FundingRatePointSchema)
}).loose();
const FundingRateHistoryResponseSchema = RawFundingRateHistoryResponseSchema.transform((raw) => ({
	marketId: toNumber$2(raw.marketId, "fundingRates.marketId"),
	symbol: requireField$2(raw.symbol, "fundingRates.symbol"),
	rates: raw.rates ?? []
}));
const RawFundingOverviewPointSchema = z.object({
	timestamp: z.union([z.number(), z.string()]),
	fundingAmountPerUnit: z.string(),
	markPrice: z.string(),
	fundingRate: z.string()
}).loose();
const FundingOverviewPointSchema = RawFundingOverviewPointSchema.transform((raw) => ({
	timestamp: toNumber$2(raw.timestamp, "fundingOverview.points.timestamp"),
	fundingAmountPerUnit: requireField$2(raw.fundingAmountPerUnit, "fundingOverview.points.fundingAmountPerUnit"),
	markPrice: requireField$2(raw.markPrice, "fundingOverview.points.markPrice"),
	fundingRate: requireField$2(raw.fundingRate, "fundingOverview.points.fundingRate")
}));
const RawFundingOverviewSeriesSchema = z.object({
	marketId: z.union([z.number(), z.string()]),
	symbol: z.string(),
	points: z.array(FundingOverviewPointSchema)
}).loose();
const FundingOverviewSeriesSchema = RawFundingOverviewSeriesSchema.transform((raw) => ({
	marketId: toNumber$2(raw.marketId, "fundingOverview.series.marketId"),
	symbol: requireField$2(raw.symbol, "fundingOverview.series.symbol"),
	points: raw.points ?? []
}));
const RawFundingOverviewResponseSchema = z.object({ series: z.array(FundingOverviewSeriesSchema) }).loose();
const FundingOverviewResponseSchema = RawFundingOverviewResponseSchema.transform((raw) => ({ series: raw.series ?? [] }));
const GlobalFeeViewSchema = z.object({
	slot: z.number(),
	quoteDecimals: z.number(),
	totalQuoteFees: TokenAmountSchema,
	unclaimedQuoteFees: TokenAmountSchema,
	globalVault: z.string(),
	globalVaultBalance: TokenAmountSchema
});

//#endregion
//#region src/api/funding/client.ts
const setDefinedParam = (params, key, value) => {
	if (value !== void 0) params[key] = value;
};
const buildFundingRateHistoryQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	setDefinedParam(params, "startTime", request.startTime);
	setDefinedParam(params, "endTime", request.endTime);
	setDefinedParam(params, "limit", request.limit);
	return Object.keys(params).length > 0 ? params : void 0;
};
const buildFundingOverviewQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	setDefinedParam(params, "startTime", request.startTime);
	setDefinedParam(params, "endTime", request.endTime);
	setDefinedParam(params, "perMarketLimit", request.perMarketLimit);
	return Object.keys(params).length > 0 ? params : void 0;
};
var V1FundingClient = class {
	constructor(http) {
		this.http = http;
	}
	async getUserFundingHourly(userPubkey, request) {
		const params = {};
		setDefinedParam(params, "symbol", request?.symbol);
		setDefinedParam(params, "limit", request?.limit);
		setDefinedParam(params, "cursor", request?.cursor);
		setDefinedParam(params, "traderPdaIndex", request?.traderPdaIndex);
		return get(this.http, `/v1/users/${encodeURIComponent(userPubkey)}/funding-hourly`, FundingHourlyHistoryResponseSchema, { params: Object.keys(params).length > 0 ? params : void 0 });
	}
	async getTraderFundingHistory(authority, request) {
		const params = {};
		setDefinedParam(params, "traderPdaIndex", request?.pdaIndex);
		setDefinedParam(params, "symbol", request?.symbol);
		setDefinedParam(params, "startTime", request?.startTime);
		setDefinedParam(params, "endTime", request?.endTime);
		setDefinedParam(params, "limit", request?.limit);
		setDefinedParam(params, "cursor", request?.cursor);
		setDefinedParam(params, "resolution", request?.resolution);
		return get(this.http, `/v1/trader/${encodeURIComponent(authority)}/funding-history`, TraderFundingHistoryResponseSchema, { params: Object.keys(params).length > 0 ? params : void 0 });
	}
	async getFundingRateHistory(symbol, request) {
		return get(this.http, `/v1/funding/${encodeURIComponent(symbol)}/rates`, FundingRateHistoryResponseSchema, { params: buildFundingRateHistoryQuery(request) });
	}
	async getFundingOverview(request) {
		return get(this.http, "/v1/funding/overview", FundingOverviewResponseSchema, { params: buildFundingOverviewQuery(request) });
	}
};

//#endregion
//#region src/base64.ts
const getGlobalBuffer = () => {
	return globalThis.Buffer;
};
const decodeBase64ToBytes = (value) => {
	if (typeof globalThis.atob === "function") {
		const decoded = globalThis.atob(value);
		return Uint8Array.from(decoded, (char) => char.charCodeAt(0));
	}
	const buffer = getGlobalBuffer();
	if (buffer) return Uint8Array.from(buffer.from(value, "base64"));
	throw new Error("No base64 decoder is available in this runtime. Provide atob or Buffer.");
};
const encodeBytesToBase64 = (bytes) => {
	if (typeof globalThis.btoa === "function") {
		let binary = "";
		for (let offset = 0; offset < bytes.length; offset += 32768) {
			const chunk = bytes.subarray(offset, offset + 32768);
			binary += String.fromCharCode(...chunk);
		}
		return globalThis.btoa(binary);
	}
	const buffer = getGlobalBuffer();
	if (buffer) return buffer.from(bytes).toString("base64");
	throw new Error("No base64 encoder is available in this runtime. Provide btoa or Buffer.");
};

//#endregion
//#region src/core/discriminants.ts
const sha2_const = (input) => {
	return sha256(new TextEncoder().encode(input)).subarray(0, 8);
};
const DISCRIMINANTS = {
	PLACE_MARKET_ORDER: sha2_const("global:place_market_order"),
	PLACE_MARKET_ORDER_DELEGATED: sha2_const("global:place_market_order_delegated"),
	PLACE_LIMIT_ORDER: sha2_const("global:place_limit_order"),
	PLACE_MULTI_LIMIT_ORDER: sha2_const("global:place_multi_limit_order"),
	CANCEL_ORDERS_BY_ID: sha2_const("global:cancel_orders_by_id"),
	CANCEL_ALL: sha2_const("global:cancel_all"),
	CANCEL_UP_TO: sha2_const("global:cancel_up_to"),
	UNCROSS_CRANK: sha2_const("global:uncross_crank"),
	DEPOSIT_FUNDS: sha2_const("global:deposit_funds"),
	WITHDRAW_FUNDS: sha2_const("global:withdraw_funds"),
	REGISTER_TRADER: sha2_const("global:register_trader"),
	DELEGATE_TRADER: sha2_const("global:delegate_trader"),
	SET_TRADER_CAPABILITIES_DELEGATED: sha2_const("global:set_trader_capabilities_delegated"),
	TRANSFER_COLLATERAL: sha2_const("global:transfer_collateral"),
	TRANSFER_COLLATERAL_CHILD_TO_PARENT: sha2_const("global:transfer_collateral_child_to_parent"),
	SYNC_PARENT_TO_CHILD: sha2_const("global:sync_parent_to_child"),
	REGISTER_SPLINE: sha2_const("global:register_spline"),
	DEACTIVATE_SPLINE: sha2_const("global:deactivate_spline"),
	UPDATE_SPLINE_PRICE: sha2_const("global:update_spline_price"),
	UPDATE_SPLINE_PARAMETERS: sha2_const("global:update_spline_parameters"),
	UPDATE_SPLINE_POSITION_LIMITS_CONFIG: sha2_const("global:update_spline_position_limits_config"),
	PLACE_STOP_LOSS: sha2_const("global:place_stop_loss"),
	CANCEL_STOP_LOSS: sha2_const("global:cancel_stop_loss"),
	CREATE_PERMISSION: sha2_const("global:create_permission"),
	SET_PERMISSION: sha2_const("global:set_permission"),
	SET_PERMISSION_DELEGATED: sha2_const("global:set_permission_delegated"),
	CREATE_ESCROW_ACCOUNT: sha2_const("global:create_escrow_account"),
	CREATE_ESCROW_REQUEST: sha2_const("global:create_escrow_request"),
	ACCEPT_ESCROW_REQUEST: sha2_const("global:accept_escrow_request"),
	CANCEL_ESCROW_REQUEST: sha2_const("global:cancel_escrow_request"),
	CREATE_CONDITIONAL_ORDERS_ACCOUNT: sha2_const("global:create_conditional_orders_account"),
	PLACE_POSITION_CONDITIONAL_ORDER: sha2_const("global:place_position_conditional_order"),
	CANCEL_CONDITIONAL_ORDER: sha2_const("global:cancel_conditional_order"),
	PLACE_ATTACHED_CONDITIONAL_ORDER: sha2_const("global:place_attached_conditional_order"),
	PLACE_LIMIT_ORDER_WITH_CONDITIONALS: sha2_const("global:place_limit_order_with_conditionals"),
	UPDATE_TRADER_STATE: sha2_const("global:update_trader_state")
};
const EMBER_DISCRIMINANTS = {
	DEPOSIT: sha2_const("global:deposit"),
	WITHDRAW: sha2_const("global:withdraw")
};
const ACCOUNT_DISCRIMINANTS = {
	CONDITIONAL_ORDER_COLLECTION: sha2_const("account:conditional_order"),
	GLOBAL_CONFIGURATION: sha2_const("account:global_configuration"),
	MARKET: sha2_const("account:market"),
	ORDERBOOK: sha2_const("account:orderbook"),
	ORDERBOOK_HEADER: sha2_const("account:orderbook"),
	ACTIVE_TRADER_BUFFER_HEADER: sha2_const("account:active_trader_buffer"),
	ACTIVE_TRADER_BUFFER_ARENA_HEADER: sha2_const("account:active_trader_buffer_arena"),
	GLOBAL_TRADER_INDEX_HEADER: sha2_const("account:global_trader_index"),
	GLOBAL_TRADER_INDEX_ARENA_HEADER: sha2_const("account:global_trader_index_arena"),
	SPLINE_COLLECTION: sha2_const("account:spline_collection"),
	TRADER: sha2_const("account:trader"),
	DYNAMIC_TRADER: sha2_const("account:dynamic_trader"),
	PERP_ASSET_MAP: sha2_const("account:perp_asset_map"),
	PERMISSION_ACCOUNT: sha2_const("account:permission_account"),
	STOP_LOSSES: sha2_const("account:stop_losses"),
	WITHDRAW_QUEUE_HEADER: sha2_const("account:withdraw_queue")
};

//#endregion
//#region src/primitives/StopLoss/types.ts
/**
* Direction for stop loss trigger.
* - GreaterThan: trigger when price rises above the threshold
* - LessThan: trigger when price falls below the threshold
*/
let Direction = /* @__PURE__ */ function(Direction) {
	Direction[Direction["GreaterThan"] = 0] = "GreaterThan";
	Direction[Direction["LessThan"] = 1] = "LessThan";
	return Direction;
}({});
/**
* Order type for stop loss execution.
* - IOC: execute immediately, cancelling any unfilled remainder
* - Limit: place a limit order at the execution price
*/
let StopLossOrderKind = /* @__PURE__ */ function(StopLossOrderKind) {
	StopLossOrderKind[StopLossOrderKind["IOC"] = 0] = "IOC";
	StopLossOrderKind[StopLossOrderKind["Limit"] = 1] = "Limit";
	return StopLossOrderKind;
}({});

//#endregion
//#region src/primitives/StopLoss/codec.ts
const getDirectionEncoder = () => getEnumEncoder(Direction);
const getDirectionDecoder = () => getEnumDecoder(Direction);
const getDirectionCodec = () => combineCodec(getDirectionEncoder(), getDirectionDecoder());
const getStopLossOrderKindEncoder = () => getEnumEncoder(StopLossOrderKind);
const getStopLossOrderKindDecoder = () => getEnumDecoder(StopLossOrderKind);
const getStopLossOrderKindCodec = () => combineCodec(getStopLossOrderKindEncoder(), getStopLossOrderKindDecoder());

//#endregion
//#region src/primitives/Side/types.ts
/**
* Side of an order - either Bid (buy) or Ask (sell)
*/
let Side = /* @__PURE__ */ function(Side) {
	Side[Side["Bid"] = 0] = "Bid";
	Side[Side["Ask"] = 1] = "Ask";
	return Side;
}({});

//#endregion
//#region src/primitives/Side/casters.ts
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
const side = (value) => {
	const normalized = value.toLowerCase();
	if (normalized === "bid" || normalized === "buy") return Side.Bid;
	if (normalized === "ask" || normalized === "sell") return Side.Ask;
	throw new Error(`Invalid side value: "${value}". Expected "bid", "buy", "ask", or "sell".`);
};

//#endregion
//#region src/primitives/Side/codec.ts
const getSideDecoder = () => getEnumDecoder(Side);
const getSideEncoder = () => getEnumEncoder(Side);

//#endregion
//#region src/primitives/_numberTypes/casters.ts
const U64_MIN = 0n;
const U64_MAX = 18446744073709551615n;
const I64_MIN$1 = -9223372036854775808n;
const I64_MAX$1 = 9223372036854775807n;
/**
* Converts input to bigint, accepting number, bigint, or string.
*/
function toBigInt$2(value, typeName) {
	try {
		if (typeof value === "bigint") return value;
		if (typeof value === "number") {
			if (!Number.isFinite(value)) throw new Error(`${typeName}: value must be finite`);
			if (!Number.isSafeInteger(value)) throw new Error(`${typeName}: number value ${value} is not a safe integer, use bigint or string instead`);
			return BigInt(value);
		}
		if (typeof value === "string") return BigInt(value);
		throw new Error(`${typeName}: invalid input type ${typeof value}`);
	} catch (error) {
		if (error instanceof Error) throw error;
		throw new Error(`${typeName}: failed to convert value to bigint`, { cause: error });
	}
}
/**
* Validates that a bigint is within unsigned 64-bit range [0, 2^64-1].
*/
function validateU64(value, typeName) {
	if (value < U64_MIN || value > U64_MAX) throw new Error(`${typeName}: value ${value} is out of u64 range [${U64_MIN}, ${U64_MAX}]`);
}
/**
* Validates that a bigint is within signed 64-bit range [-2^63, 2^63-1].
*/
function validateI64(value, typeName) {
	if (value < I64_MIN$1 || value > I64_MAX$1) throw new Error(`${typeName}: value ${value} is out of i64 range [${I64_MIN$1}, ${I64_MAX$1}]`);
}
const ticks = (value) => {
	const v = toBigInt$2(value, "Ticks");
	validateU64(v, "Ticks");
	return v;
};
const baseLots = (value) => {
	const v = toBigInt$2(value, "BaseLots");
	validateU64(v, "BaseLots");
	return v;
};
const baseLotsPerTick = (value) => {
	const v = toBigInt$2(value, "BaseLotsPerTick");
	validateU64(v, "BaseLotsPerTick");
	return v;
};
const quoteLots = (value) => {
	const v = toBigInt$2(value, "QuoteLots");
	validateU64(v, "QuoteLots");
	return v;
};
const signedBaseLots = (value) => {
	const v = toBigInt$2(value, "SignedBaseLots");
	validateI64(v, "SignedBaseLots");
	return v;
};
const signedQuoteLots = (value) => {
	const v = toBigInt$2(value, "SignedQuoteLots");
	validateI64(v, "SignedQuoteLots");
	return v;
};

//#endregion
//#region src/primitives/_numberTypes/codec.ts
const getTicksDecoder = () => transformDecoder(getU64Decoder(), (v) => v);
const getTicksEncoder = () => getU64Encoder();
const getTicksCodec = () => combineCodec(getTicksEncoder(), getTicksDecoder());
const getBaseLotsDecoder = () => transformDecoder(getU64Decoder(), (v) => v);
const getBaseLotsEncoder = () => getU64Encoder();
const getBaseLotsCodec = () => combineCodec(getBaseLotsEncoder(), getBaseLotsDecoder());
const getBaseLotsPerTickDecoder = () => transformDecoder(getU64Decoder(), (v) => v);
const getBaseLotsPerTickEncoder = () => getU64Encoder();
const getBaseLotsPerTickCodec = () => combineCodec(getBaseLotsPerTickEncoder(), getBaseLotsPerTickDecoder());
const getQuoteLotsDecoder = () => transformDecoder(getU64Decoder(), (v) => v);
const getQuoteLotsEncoder = () => getU64Encoder();
const getQuoteLotsCodec = () => combineCodec(getQuoteLotsEncoder(), getQuoteLotsDecoder());
const getSignedBaseLotsDecoder = () => transformDecoder(getI64Decoder(), (v) => v);
const getSignedBaseLotsEncoder = () => getI64Encoder();
const getSignedBaseLotsCodec = () => combineCodec(getSignedBaseLotsEncoder(), getSignedBaseLotsDecoder());
const getSignedQuoteLotsDecoder = () => transformDecoder(getI64Decoder(), (v) => v);
const getSignedQuoteLotsEncoder = () => getI64Encoder();
const getSignedQuoteLotsCodec = () => combineCodec(getSignedQuoteLotsEncoder(), getSignedQuoteLotsDecoder());

//#endregion
//#region src/primitives/FIFOOrderId/codec.ts
const getFIFOOrderIdDecoder = () => getStructDecoder([["priceInTicks", getTicksDecoder()], ["orderSequenceNumber", getU64Decoder()]]);
const getFIFOOrderIdEncoder = () => getStructEncoder([["priceInTicks", getTicksEncoder()], ["orderSequenceNumber", getU64Encoder()]]);
const getFIFOOrderIdCodec = () => combineCodec(getFIFOOrderIdEncoder(), getFIFOOrderIdDecoder());

//#endregion
//#region src/primitives/_addressTypes/codec.ts
const PUBKEY_BYTES = 32;
const getPubkeyEncoder = () => fixEncoderSize(getBase58Encoder(), PUBKEY_BYTES);
const getPubkeyDecoder = () => transformDecoder(fixDecoderSize(getBase58Decoder(), PUBKEY_BYTES), (str) => address(str));
const getAuthorityEncoder = () => transformEncoder(getPubkeyEncoder(), (addr) => addr);
const getAuthorityDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getGlobalConfigurationAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getMintAddressEncoder = () => transformEncoder(getPubkeyEncoder(), (addr) => addr);
const getMintAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getGlobalVaultAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getPerpAssetMapAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getGlobalTraderIndexAddressHeaderDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getActiveTraderBufferAddressHeaderDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getWithdrawQueueAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getMarketAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);
const getTraderAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (addr) => addr);

//#endregion
//#region src/core/utils/optionCodec.ts
/**
* Creates a decoder that converts Option<T> to T | null
*/
const getOptionToNullDecoder = (decoder) => transformDecoder(getOptionDecoder(decoder), (option) => option.__option === "Some" ? option.value : null);
/**
* Creates an encoder that converts T | null to Option<T>
*/
const getOptionToNullEncoder = (encoder) => transformEncoder(getOptionEncoder(encoder), (value) => value === null ? { __option: "None" } : {
	__option: "Some",
	value
});

//#endregion
//#region src/core/utils/accountMeta.ts
const generateAccountMeta = (address, role) => {
	return {
		address,
		role
	};
};
const generateReadonlyAccount = (address) => {
	return {
		address,
		role: AccountRole.READONLY
	};
};
const generateWritableAccount = (address) => {
	return {
		address,
		role: AccountRole.WRITABLE
	};
};
const generateReadonlySignerAccount = (address) => {
	return {
		address,
		role: AccountRole.READONLY_SIGNER
	};
};
const generateWritableSignerAccount = (address) => {
	return {
		address,
		role: AccountRole.WRITABLE_SIGNER
	};
};
const generateArenaAccounts = (addresses) => {
	return addresses.map((address) => generateWritableAccount(address));
};

//#endregion
//#region src/core/constants.ts
const PHOENIX_PROGRAM_ADDRESS = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const PHOENIX_LOG_AUTHORITY_ADDRESS = address("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
const PHOENIX_GLOBAL_CONFIGURATION_ADDRESS = address("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");
const USDC_MINT_ADDRESS = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SPL_TOKEN_PROGRAM_ADDRESS = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const SPL_ATA_PROGRAM_ADDRESS = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM_PROGRAM_ADDRESS = address("11111111111111111111111111111111");
const EMBER_PROGRAM_ADDRESS = address("EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy");
const BETA_PHOENIX_PROGRAM_ADDRESS = address("phDEVv4w6BcfkLrLNeXr8HhhgQxnxziVGXpGPcaadMf");
const BETA_PHOENIX_LOG_AUTHORITY_ADDRESS = address("8Q1zeC7qAPUhJ2ncHAW8N1TGcpMVDsSxdSBPLaE8G2ab");
const BETA_PHOENIX_GLOBAL_CONFIGURATION_ADDRESS = address("3CkM38UaZW6nyTJku4ABE5jjS5AComQErrkd55LGTfxa");
const PROD_PHOENIX_INSTRUCTION_ADDRESSES = {
	programAddress: PHOENIX_PROGRAM_ADDRESS,
	logAuthorityAddress: PHOENIX_LOG_AUTHORITY_ADDRESS,
	globalConfigurationAddress: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS
};
const BETA_PHOENIX_INSTRUCTION_ADDRESSES = {
	programAddress: BETA_PHOENIX_PROGRAM_ADDRESS,
	logAuthorityAddress: BETA_PHOENIX_LOG_AUTHORITY_ADDRESS,
	globalConfigurationAddress: BETA_PHOENIX_GLOBAL_CONFIGURATION_ADDRESS
};
const normalizePhoenixEnv = (value) => {
	const normalized = value?.trim().toLowerCase();
	if (!normalized) return void 0;
	if (normalized === "beta") return "beta";
	if (normalized === "prod" || normalized === "production") return "prod";
};
const readRuntimePhoenixEnv = () => {
	const windowEnv = typeof window !== "undefined" ? normalizePhoenixEnv(window.__PHOENIX_ENV__?.phoenixEnv) : void 0;
	if (windowEnv) return windowEnv;
	if (typeof document !== "undefined") {
		const domEnv = document.documentElement?.getAttribute("data-phoenix-env");
		const normalizedDomEnv = normalizePhoenixEnv(domEnv);
		if (normalizedDomEnv) return normalizedDomEnv;
	}
};
const readProcessPhoenixEnv = () => {
	if (typeof process === "undefined" || process === null) return void 0;
	if (typeof process.env !== "object" || process.env === null) return void 0;
	return normalizePhoenixEnv(process.env.NEXT_PUBLIC_PHOENIX_ENV) ?? normalizePhoenixEnv(process.env.PHOENIX_ENV);
};
const knownPhoenixInstructionAddresses = (programAddress) => {
	if (!programAddress) return void 0;
	if (programAddress === BETA_PHOENIX_PROGRAM_ADDRESS) return BETA_PHOENIX_INSTRUCTION_ADDRESSES;
	if (programAddress === PHOENIX_PROGRAM_ADDRESS) return PROD_PHOENIX_INSTRUCTION_ADDRESSES;
};
const resolvePhoenixEnv = (input = {}) => {
	return normalizePhoenixEnv(input.phoenixEnv) ?? readRuntimePhoenixEnv() ?? readProcessPhoenixEnv() ?? "prod";
};
const resolvePhoenixInstructionAddresses = (input = {}) => {
	const defaults = knownPhoenixInstructionAddresses(input.programAddress) ?? (resolvePhoenixEnv(input) === "beta" ? BETA_PHOENIX_INSTRUCTION_ADDRESSES : PROD_PHOENIX_INSTRUCTION_ADDRESSES);
	return {
		programAddress: input.programAddress ?? defaults.programAddress,
		logAuthorityAddress: input.logAuthorityAddress ?? defaults.logAuthorityAddress,
		globalConfigurationAddress: input.globalConfigurationAddress ?? defaults.globalConfigurationAddress
	};
};
const getPhoenixProgramAddress = (input = {}) => resolvePhoenixInstructionAddresses(input).programAddress;
const getPhoenixInstructionAddresses = (input = {}) => resolvePhoenixInstructionAddresses(input);
const phoenixInstructionAddresses = (addresses) => ({
	programAddress: addresses.phoenixProgramAddress,
	logAuthorityAddress: addresses.logAuthorityAddress,
	globalConfigurationAddress: addresses.globalConfigurationAddress
});
const clientPhoenixInstructionAddresses = (client) => phoenixInstructionAddresses(client.addresses);
const DEFAULT_MARKET_ORDER_SLIPPAGE = .02;

//#endregion
//#region src/primitives/_utilityTypes/FixedLengthArray.ts
const generatePadding = (length, value) => {
	return Array(length).fill(value);
};
const getFixedLengthArrayCodec = (itemCodec, length) => {
	const arrayCodec = combineCodec(getArrayEncoder(itemCodec, { size: length }), getArrayDecoder(itemCodec, { size: length }));
	return {
		encode: (value) => {
			if (value.length !== length) throw new Error(`Expected array of length ${length}, got ${value.length}`);
			return arrayCodec.encode(value);
		},
		write: (value, bytes, offset = 0) => {
			if (value.length !== length) throw new Error(`Expected array of length ${length}, got ${value.length}`);
			return arrayCodec.write(value, bytes, offset);
		},
		getSizeFromValue: (value) => {
			if (value.length !== length) throw new Error(`Expected array of length ${length}, got ${value.length}`);
			return arrayCodec.getSizeFromValue(value);
		},
		maxSize: arrayCodec.maxSize,
		decode: (bytes, offset = 0) => {
			const [decoded, _newOffset] = arrayCodec.decode(bytes, offset);
			return decoded;
		},
		read: (bytes, offset = 0) => {
			const [decoded, newOffset] = arrayCodec.read(bytes, offset);
			return [decoded, newOffset];
		}
	};
};

//#endregion
//#region src/primitives/Symbol/casters.ts
const symbol = (value) => value;

//#endregion
//#region src/primitives/Symbol/codec.ts
const getSymbolEncoder = () => transformEncoder(getArrayEncoder(getU8Encoder(), { size: 16 }), (symbol) => {
	const output = Array(16).fill(0);
	const limit = Math.min(symbol.length, 16);
	for (let i = 0; i < limit; i++) {
		const codePoint = symbol.charCodeAt(i);
		if (codePoint > 127) throw new Error("Symbol contains non-ASCII characters");
		output[i] = codePoint;
	}
	return output;
});
const getSymbolDecoder = () => transformDecoder(getArrayDecoder(getU8Decoder(), { size: 16 }), (bytes) => {
	let end = bytes.indexOf(0);
	if (end === -1) end = bytes.length;
	let result = "";
	for (let i = 0; i < end; i++) {
		const byte = bytes[i];
		if (byte === void 0) break;
		result += String.fromCharCode(byte);
	}
	return result;
});
const getSymbolCodec = () => combineCodec(getSymbolEncoder(), getSymbolDecoder());

//#endregion
//#region src/primitives/MarginType/index.ts
let MarginType = /* @__PURE__ */ function(MarginType) {
	MarginType["Isolated"] = "isolated";
	MarginType["Cross"] = "cross";
	return MarginType;
}({});
const toMaxPositions = (marginType) => {
	return marginType === MarginType.Cross ? 128 : 1;
};

//#endregion
//#region src/primitives/CancelId/codec.ts
const getCancelIdDecoder = () => getStructDecoder([["nodePointer", getU32Decoder()], ["orderId", getFIFOOrderIdDecoder()]]);
const getCancelIdEncoder = () => transformEncoder(getStructEncoder([["nodePointer", getU32Encoder()], ["orderId", getFIFOOrderIdEncoder()]]), (value) => ({
	nodePointer: value.nodePointer ?? 0,
	orderId: value.orderId
}));
const getCancelIdCodec = () => combineCodec(getCancelIdEncoder(), getCancelIdDecoder());

//#endregion
//#region src/primitives/ConditionalOrder/codec.ts
const getTriggerOrderParamsEncoder = () => getStructEncoder([
	["triggerDirection", getDirectionEncoder()],
	["tradeSide", getSideEncoder()],
	["orderKind", getStopLossOrderKindEncoder()],
	["triggerPrice", getTicksEncoder()],
	["executionPrice", getTicksEncoder()]
]);
const getTriggerOrderParamsDecoder = () => getStructDecoder([
	["triggerDirection", getDirectionDecoder()],
	["tradeSide", getSideDecoder()],
	["orderKind", getStopLossOrderKindDecoder()],
	["triggerPrice", getTicksDecoder()],
	["executionPrice", getTicksDecoder()]
]);
const getTriggerOrderParamsCodec = () => combineCodec(getTriggerOrderParamsEncoder(), getTriggerOrderParamsDecoder());
const getConditionalOrderPacketEncoder = () => getDiscriminatedUnionEncoder([
	["PostOnly", getPostOnlyOrderPacketEncoder()],
	["Limit", getLimitOrderPacketEncoder()],
	["ImmediateOrCancel", getImmediateOrCancelOrderPacketEncoder()]
]);
const getConditionalOrderPacketDecoder = () => getDiscriminatedUnionDecoder([
	["PostOnly", getPostOnlyOrderPacketDecoder()],
	["Limit", getLimitOrderPacketDecoder()],
	["ImmediateOrCancel", getImmediateOrCancelOrderPacketDecoder()]
]);
const getConditionalOrderPacketCodec = () => combineCodec(getConditionalOrderPacketEncoder(), getConditionalOrderPacketDecoder());
const getPlaceAttachedConditionalOrderParamsEncoder = () => getStructEncoder([
	["orderId", getFIFOOrderIdEncoder()],
	["assetId", getU32Encoder()],
	["greaterTriggerOrder", getOptionToNullEncoder(getTriggerOrderParamsEncoder())],
	["lessTriggerOrder", getOptionToNullEncoder(getTriggerOrderParamsEncoder())]
]);
const getPlaceAttachedConditionalOrderParamsDecoder = () => getStructDecoder([
	["orderId", getFIFOOrderIdDecoder()],
	["assetId", getU32Decoder()],
	["greaterTriggerOrder", getOptionToNullDecoder(getTriggerOrderParamsDecoder())],
	["lessTriggerOrder", getOptionToNullDecoder(getTriggerOrderParamsDecoder())]
]);
const getPlaceAttachedConditionalOrderParamsCodec = () => combineCodec(getPlaceAttachedConditionalOrderParamsEncoder(), getPlaceAttachedConditionalOrderParamsDecoder());
const getPlacePositionConditionalOrderParamsEncoder = () => getStructEncoder([
	["assetId", getU32Encoder()],
	["greaterTriggerOrder", getOptionToNullEncoder(getTriggerOrderParamsEncoder())],
	["lessTriggerOrder", getOptionToNullEncoder(getTriggerOrderParamsEncoder())],
	["sizeBaseLots", getOptionToNullEncoder(getBaseLotsEncoder())],
	["sizePercent", getOptionToNullEncoder(getU8Encoder())]
]);
const getPlacePositionConditionalOrderParamsDecoder = () => getStructDecoder([
	["assetId", getU32Decoder()],
	["greaterTriggerOrder", getOptionToNullDecoder(getTriggerOrderParamsDecoder())],
	["lessTriggerOrder", getOptionToNullDecoder(getTriggerOrderParamsDecoder())],
	["sizeBaseLots", getOptionToNullDecoder(getBaseLotsDecoder())],
	["sizePercent", getOptionToNullDecoder(getU8Decoder())]
]);
const getPlacePositionConditionalOrderParamsCodec = () => combineCodec(getPlacePositionConditionalOrderParamsEncoder(), getPlacePositionConditionalOrderParamsDecoder());
const getPlaceLimitOrderWithConditionalsParamsEncoder = () => getStructEncoder([
	["orderPacket", getConditionalOrderPacketEncoder()],
	["slot", getU64Encoder()],
	["greaterTriggerOrder", getOptionToNullEncoder(getTriggerOrderParamsEncoder())],
	["lessTriggerOrder", getOptionToNullEncoder(getTriggerOrderParamsEncoder())]
]);
const getPlaceLimitOrderWithConditionalsParamsDecoder = () => getStructDecoder([
	["orderPacket", getConditionalOrderPacketDecoder()],
	["slot", getU64Decoder()],
	["greaterTriggerOrder", getOptionToNullDecoder(getTriggerOrderParamsDecoder())],
	["lessTriggerOrder", getOptionToNullDecoder(getTriggerOrderParamsDecoder())]
]);
const getPlaceLimitOrderWithConditionalsParamsCodec = () => combineCodec(getPlaceLimitOrderWithConditionalsParamsEncoder(), getPlaceLimitOrderWithConditionalsParamsDecoder());

//#endregion
//#region src/pdas.ts
const toLittleEndianU64Bytes = (value) => {
	const bytes = new Uint8Array(8);
	new DataView(bytes.buffer).setBigUint64(0, value, true);
	return bytes;
};
const getPhoenixLogAuthorityAddress = async (phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: phoenixProgramAddress,
		seeds: ["log"]
	});
	return pda;
};
const getPhoenixGlobalConfigurationAddress = async (phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: phoenixProgramAddress,
		seeds: ["global"]
	});
	return pda;
};
const getPhoenixSplineCollectionAddress = async (marketAccountAddress, phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: phoenixProgramAddress,
		seeds: ["spline", getBase58Encoder().encode(marketAccountAddress)]
	});
	return pda;
};
const getPhoenixTraderSubaccountAddress = async (params) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: params.phoenixProgramAddress ?? getPhoenixProgramAddress(),
		seeds: [
			"trader",
			getBase58Encoder().encode(params.authority),
			new Uint8Array([params.traderPdaIndex]),
			new Uint8Array([params.subaccountIndex])
		]
	});
	return pda;
};
const getPhoenixTraderTokenAccountAddress = async (authority, mint) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: SPL_ATA_PROGRAM_ADDRESS,
		seeds: [
			getBase58Encoder().encode(authority),
			getBase58Encoder().encode(SPL_TOKEN_PROGRAM_ADDRESS),
			getBase58Encoder().encode(mint)
		]
	});
	return pda;
};
const getPhoenixGlobalVaultAddress = async (mint, phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: phoenixProgramAddress,
		seeds: ["vault", getBase58Encoder().encode(mint)]
	});
	return pda;
};
const getEmberStateAddress = async (phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: EMBER_PROGRAM_ADDRESS,
		seeds: [getBase58Encoder().encode(phoenixProgramAddress), "state"]
	});
	return pda;
};
const getEmberVaultAddress = async (phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: EMBER_PROGRAM_ADDRESS,
		seeds: [getBase58Encoder().encode(phoenixProgramAddress), "vault"]
	});
	return pda;
};
const getPhoenixPermissionAddress = async (permissionAuthority, delegatedKey, phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: phoenixProgramAddress,
		seeds: [
			"permission",
			getBase58Encoder().encode(permissionAuthority),
			getBase58Encoder().encode(delegatedKey)
		]
	});
	return pda;
};
const getPhoenixEscrowAddress = async (authority, phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: phoenixProgramAddress,
		seeds: ["escrow", getBase58Encoder().encode(authority)]
	});
	return pda;
};
const getPhoenixStopLossAddress = async (params) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: params.phoenixProgramAddress ?? getPhoenixProgramAddress(),
		seeds: [
			"stoploss",
			getBase58Encoder().encode(params.traderAccount),
			toLittleEndianU64Bytes(params.assetId)
		]
	});
	return pda;
};
const getPhoenixConditionalOrdersAddress = async (params) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: params.phoenixProgramAddress ?? getPhoenixProgramAddress(),
		seeds: ["conditional_orders", getBase58Encoder().encode(params.traderAccount)]
	});
	return pda;
};

//#endregion
//#region src/core/helpers.ts
const MAX_SUBACCOUNTS = 100;
const brandAddress = (value) => value;
const toQuoteLots = (value) => quoteLots(value);
const toAuthority = (value) => brandAddress(value);
const toAuthoritySet = (value) => ({
	rootAuthority: toAuthority(value.rootAuthority),
	riskAuthority: toAuthority(value.riskAuthority),
	marketAuthority: toAuthority(value.marketAuthority),
	oracleAuthority: toAuthority(value.oracleAuthority),
	reservedAuthority: toAuthority(value.rootAuthority),
	adlAuthority: toAuthority(value.adlAuthority),
	cancelAuthority: toAuthority(value.cancelAuthority),
	backstopAuthority: toAuthority(value.backstopAuthority)
});
const getSuperblockDecoder = () => transformDecoder(getStructDecoder([
	["size", getU32Decoder()],
	["numArenas", getU16Decoder()],
	["numActiveArenas", getU16Decoder()],
	["numNodesPerArena", getU32Decoder()],
	["bumpIndex", getU32Decoder()],
	["freeListHead", getU32Decoder()],
	["_padding", getFixedLengthArrayCodec(getU32Codec(), 3)]
]), ({ _padding, ...superblock }) => superblock);
const getArenaHeaderDecoder = (discriminant) => transformDecoder(getHiddenPrefixDecoder(getStructDecoder([
	["sequenceNumber", getSequenceNumberDecoder()],
	["numAdditionalNodes", getU32Decoder()],
	["_padding0", getFixedLengthArrayCodec(getU8Codec(), 4)],
	["_padding1", getFixedLengthArrayCodec(getU8Codec(), 16)],
	["superblock", getSuperblockDecoder()],
	["root", getU32Decoder()],
	["_padding2", getFixedLengthArrayCodec(getU32Codec(), 3)]
]), [getConstantDecoder(discriminant)]), ({ _padding0, _padding1, _padding2, ...header }) => header);
const getArenaIndices = (superblock) => {
	const numArenas = superblock.numArenas >>> 0;
	const numActiveArenas = superblock.numActiveArenas >>> 0;
	const arenaIndices = [];
	const arenasToFetch = Math.max(0, Math.min(numArenas, numActiveArenas) - 1);
	for (let i = 1; i <= arenasToFetch; i++) arenaIndices.push(i);
	return arenaIndices;
};
const getArenaAddresses = async (arenaIndices, pdaSeed, programAddress) => {
	return await Promise.all(arenaIndices.map(async (index) => {
		const [pda] = await getProgramDerivedAddress({
			programAddress,
			seeds: [pdaSeed, new Uint8Array([index])]
		});
		return pda;
	}));
};
const decodeArenaHeader = async (client, address, discriminant) => {
	const account = await client.fetchAccount(address);
	return getArenaHeaderDecoder(discriminant).decode(account.data);
};
const getActiveTraderBufferAddresses = async (client) => {
	const headerAddress = (await AccountFetchers.GlobalConfiguration({
		client,
		address: client.addresses.globalConfigurationAddress
	})).activeTraderBufferHeaderKey;
	return [headerAddress, ...await getArenaAddresses(getArenaIndices((await decodeArenaHeader(client, headerAddress, ACCOUNT_DISCRIMINANTS.ACTIVE_TRADER_BUFFER_HEADER)).superblock), "active_trader_buffer", client.addresses.phoenixProgramAddress)];
};
const getGlobalTraderIndexAddresses = async (client) => {
	const headerAddress = (await AccountFetchers.GlobalConfiguration({
		client,
		address: client.addresses.globalConfigurationAddress
	})).globalTraderIndexHeaderKey;
	return [headerAddress, ...await getArenaAddresses(getArenaIndices((await decodeArenaHeader(client, headerAddress, ACCOUNT_DISCRIMINANTS.GLOBAL_TRADER_INDEX_HEADER)).superblock), "global_trader_index", client.addresses.phoenixProgramAddress)];
};
const fetchRequiredAccounts = async (client) => {
	if (client.exchange) {
		const snapshot = await client.exchange.ready();
		const globalTraderIndexHeader = snapshot.exchange.globalTraderIndex[0];
		const activeTraderBufferHeader = snapshot.exchange.activeTraderBuffer[0];
		if (!globalTraderIndexHeader || !activeTraderBufferHeader) throw new Error("Exchange metadata snapshot is missing global trader index or active trader buffer header addresses");
		return {
			globalConfiguration: {
				accountKey: brandAddress(snapshot.exchange.globalConfig),
				currentAuthorities: toAuthoritySet(snapshot.exchange.currentAuthorities),
				canonicalTokenMintKey: brandAddress(snapshot.exchange.canonicalMint),
				globalVaultKey: brandAddress(snapshot.exchange.globalVault),
				perpAssetMapKey: brandAddress(snapshot.exchange.perpAssetMap),
				globalTraderIndexHeaderKey: globalTraderIndexHeader,
				activeTraderBufferHeaderKey: activeTraderBufferHeader,
				totalQuoteLotFees: toQuoteLots(0n),
				unclaimedQuoteLotFees: toQuoteLots(0n),
				withdrawQueueKey: brandAddress(snapshot.exchange.withdrawQueue),
				exchangeStatus: snapshot.exchange.exchangeStatusBits,
				quoteDecimals: 6,
				withdrawalMarginFactorBps: 0,
				depositCooldownPeriodInSlots: 0n,
				pendingAuthorities: toAuthoritySet(snapshot.exchange.currentAuthorities)
			},
			arenaAddresses: snapshot.exchange.activeTraderBuffer,
			globalTraderIndexAddresses: snapshot.exchange.globalTraderIndex
		};
	}
	const [globalConfiguration, arenaAddresses, globalTraderIndexAddresses] = await Promise.all([
		AccountFetchers.GlobalConfiguration({
			client,
			address: client.addresses.globalConfigurationAddress
		}),
		getActiveTraderBufferAddresses(client),
		getGlobalTraderIndexAddresses(client)
	]);
	return {
		globalConfiguration,
		arenaAddresses,
		globalTraderIndexAddresses
	};
};
const resolveExchangeInstructionContext = async (symbol, client) => {
	if (!client.exchange) return void 0;
	await client.exchange.ready();
	return client.exchange.instructionContext(symbol);
};
const getMarketMetadataForSymbol = async (symbol, client) => {
	const exchangeContext = await resolveExchangeInstructionContext(symbol, client);
	if (exchangeContext) return {
		marketAddress: exchangeContext.market.marketPubkey,
		assetId: BigInt(exchangeContext.market.assetId),
		tickSize: exchangeContext.market.tickSize,
		baseLotDecimals: exchangeContext.market.baseLotsDecimals,
		splineAddress: exchangeContext.market.splinePubkey
	};
	const assetMetadata = (await fetchPerpAssetMap({
		client,
		address: (await AccountFetchers.GlobalConfiguration({
			client,
			address: client.addresses.globalConfigurationAddress
		})).perpAssetMapKey
	})).metadata.entries.find(({ key }) => key.toUpperCase() === symbol.toUpperCase())?.value;
	if (!assetMetadata) throw new Error(`Market for symbol '${symbol}' not found in PerpAssetMap`);
	return {
		marketAddress: brandAddress(assetMetadata.staticMarketParams.marketAccount),
		assetId: BigInt(assetMetadata.staticMarketParams.assetId)
	};
};
const getMarketAddressForSymbol = async (symbol, client) => (await getMarketMetadataForSymbol(symbol, client)).marketAddress;
const deriveTraderAddresses = (authority, traderPdaIndex, subaccountIndex, phoenixProgramAddress) => ({
	traderAccount: () => getPhoenixTraderSubaccountAddress({
		authority,
		traderPdaIndex,
		subaccountIndex,
		phoenixProgramAddress
	}),
	traderTokenAccount: (mint) => getPhoenixTraderTokenAccountAddress(authority, mint)
});
const getTraderAddresses = async (authority, mint, traderPdaIndex, traderSubaccountIndex, phoenixProgramAddress) => {
	const [traderAccount, traderTokenAccount] = await Promise.all([getPhoenixTraderSubaccountAddress({
		authority,
		traderPdaIndex,
		subaccountIndex: traderSubaccountIndex,
		phoenixProgramAddress
	}), getPhoenixTraderTokenAccountAddress(authority, mint)]);
	return {
		traderAccount,
		traderTokenAccount
	};
};
const getClientTraderAddresses = async (client, authority, mint, traderPdaIndex, traderSubaccountIndex) => getTraderAddresses(authority, mint, traderPdaIndex, traderSubaccountIndex, client.addresses.phoenixProgramAddress);
const fetchSubaccountForAsset = async (client, authority, traderPdaIndex, marginType, assetId) => {
	const maxPositions = toMaxPositions(marginType);
	for (let index = 0; index <= MAX_SUBACCOUNTS; index++) {
		const subaccountAddress = await getPhoenixTraderSubaccountAddress({
			authority,
			traderPdaIndex,
			subaccountIndex: index,
			phoenixProgramAddress: client.addresses.phoenixProgramAddress
		});
		try {
			const trader = await fetchTrader({
				client,
				address: subaccountAddress,
				skipCache: true
			});
			if (trader.maxPositions !== maxPositions) continue;
			let isSuitable = false;
			if (trader.positions.len === 0n) isSuitable = true;
			else if (marginType === MarginType.Isolated) isSuitable = trader.positions.entries.some(({ key }) => key === BigInt(assetId));
			else isSuitable = true;
			if (isSuitable) return {
				index,
				authority,
				address: subaccountAddress,
				maxPositions
			};
		} catch {
			continue;
		}
	}
	const marginTypeStr = marginType === MarginType.Isolated ? "isolated" : "cross";
	throw new Error(`No suitable ${marginTypeStr} subaccount found for trader ${authority} and asset ${assetId}. For isolated margin, you need either an empty subaccount or one with an existing position in asset ${assetId}.`);
};
const classifyIsolatedTrader = (trader, assetId, isolatedMaxPositions) => {
	if (trader.maxPositions !== isolatedMaxPositions) return "ineligible";
	if (trader.positions.entries.some(({ key }) => key === BigInt(assetId))) return "asset";
	if (trader.positions.len === 0n) return "empty";
	return "occupied";
};
/**
* Pick the isolated subaccount to use for an order on `assetId`, mirroring the
* backend `find_or_allocate_isolated_subaccount`. Subaccount 0 is reserved for
* cross margin, so isolated subaccounts start at index 1. Preference order:
*   1. an existing isolated subaccount already holding a position in `assetId`,
*   2. an existing empty isolated subaccount (reused, no registration),
*   3. the first unregistered index (caller must register it first).
*
* Unlike {@link fetchSubaccountForAsset}, this never throws on "nothing
* exists" — it returns the first free index with `needsRegistration: true` so
* the caller can prepend a `register_trader` instruction.
*
* When the client implements {@link AccountFetcherClient.fetchMaybeAccounts},
* the whole subaccount range is read in a single `getMultipleAccounts`
* round-trip; otherwise it falls back to a per-address scan (early-returning on
* an asset match to limit round-trips).
*/
const allocateIsolatedSubaccount = async (client, authority, traderPdaIndex, assetId) => {
	const isolatedMaxPositions = toMaxPositions(MarginType.Isolated);
	const candidates = await Promise.all(Array.from({ length: MAX_SUBACCOUNTS }, (_unused, i) => i + 1).map(async (index) => ({
		index,
		address: await getPhoenixTraderSubaccountAddress({
			authority,
			traderPdaIndex,
			subaccountIndex: index,
			phoenixProgramAddress: client.addresses.phoenixProgramAddress
		})
	})));
	let firstEmpty;
	let firstUnregistered;
	const recordEmpty = (slot) => {
		if (firstEmpty === void 0) firstEmpty = slot;
	};
	const recordUnregistered = (slot) => {
		if (firstUnregistered === void 0) firstUnregistered = slot;
	};
	const resolve = () => {
		if (firstEmpty !== void 0) return {
			...firstEmpty,
			needsRegistration: false
		};
		if (firstUnregistered !== void 0) return {
			...firstUnregistered,
			needsRegistration: true
		};
		throw new Error(`No available isolated subaccount slot for trader ${authority} and asset ${assetId} (all ${MAX_SUBACCOUNTS} subaccounts are in use by other assets).`);
	};
	if (client.fetchMaybeAccounts !== void 0) {
		const accounts = await client.fetchMaybeAccounts(candidates.map((candidate) => candidate.address));
		for (let i = 0; i < candidates.length; i++) {
			const { index, address } = candidates[i];
			const account = accounts[i];
			if (!account) {
				recordUnregistered({
					index,
					address
				});
				continue;
			}
			let trader;
			try {
				trader = decodeTrader(account.data);
			} catch {
				continue;
			}
			const classification = classifyIsolatedTrader(trader, assetId, isolatedMaxPositions);
			if (classification === "asset") return {
				index,
				address,
				needsRegistration: false
			};
			if (classification === "empty") recordEmpty({
				index,
				address
			});
		}
		return resolve();
	}
	for (const { index, address } of candidates) {
		if (!await client.accountExists(address)) {
			recordUnregistered({
				index,
				address
			});
			continue;
		}
		let trader;
		try {
			trader = await fetchTrader({
				client,
				address,
				skipCache: true
			});
		} catch {
			continue;
		}
		const classification = classifyIsolatedTrader(trader, assetId, isolatedMaxPositions);
		if (classification === "asset") return {
			index,
			address,
			needsRegistration: false
		};
		if (classification === "empty") recordEmpty({
			index,
			address
		});
	}
	return resolve();
};
const buildCreateAssociatedTokenAccountIdempotent = async (params) => {
	const { payer, owner, mint, tokenProgram = SPL_TOKEN_PROGRAM_ADDRESS } = params;
	return buildCreateAssociatedTokenAccountIdempotentSync({
		payer,
		ataAddress: await getPhoenixTraderTokenAccountAddress(owner, mint),
		owner,
		mint,
		tokenProgram
	});
};
const buildCreateAssociatedTokenAccountIdempotentSync = (params) => {
	const { payer, ataAddress, owner, mint, tokenProgram = SPL_TOKEN_PROGRAM_ADDRESS } = params;
	return {
		programAddress: SPL_ATA_PROGRAM_ADDRESS,
		accounts: [
			generateWritableSignerAccount(payer),
			generateWritableAccount(ataAddress),
			generateReadonlyAccount(owner),
			generateReadonlyAccount(mint),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS),
			generateReadonlyAccount(tokenProgram)
		],
		data: new Uint8Array([1])
	};
};
const buildSplTokenAmountInstructionData = (discriminator, amount) => {
	const amountBytes = new Uint8Array(8);
	new DataView(amountBytes.buffer).setBigUint64(0, amount, true);
	const data = new Uint8Array(9);
	data.set([discriminator], 0);
	data.set(amountBytes, 1);
	return data;
};
const buildSplTokenApprove = (params) => {
	return {
		programAddress: SPL_TOKEN_PROGRAM_ADDRESS,
		accounts: [
			generateWritableAccount(params.tokenAccount),
			generateReadonlyAccount(params.delegate),
			generateReadonlySignerAccount(params.owner)
		],
		data: buildSplTokenAmountInstructionData(4, params.amount)
	};
};
const buildSplTokenTransfer = (params) => {
	return {
		programAddress: SPL_TOKEN_PROGRAM_ADDRESS,
		accounts: [
			generateWritableAccount(params.sourceTokenAccount),
			generateWritableAccount(params.destinationTokenAccount),
			generateReadonlySignerAccount(params.owner)
		],
		data: buildSplTokenAmountInstructionData(3, params.amount)
	};
};

//#endregion
//#region src/core/ixBuilders/AcceptEscrowRequest/codec.ts
const getAcceptEscrowRequestEncoder = () => fixEncoderSize(getConstantEncoder(DISCRIMINANTS.ACCEPT_ESCROW_REQUEST), 8);
const getAcceptEscrowRequestDecoder = () => fixDecoderSize(getConstantDecoder(DISCRIMINANTS.ACCEPT_ESCROW_REQUEST), 8);
const getAcceptEscrowRequestCodec = () => combineCodec(getAcceptEscrowRequestEncoder(), getAcceptEscrowRequestDecoder());

//#endregion
//#region src/core/ixBuilders/AcceptEscrowRequest/ix.ts
const buildAcceptEscrowRequestIx = (params) => {
	validate$33(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getAcceptEscrowRequestEncoder().encode(void 0);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlyAccount(params.senderWallet),
			generateWritableAccount(params.senderTraderAccount),
			generateReadonlySignerAccount(params.receiverWallet),
			generateWritableAccount(params.receiverTraderAccount),
			generateWritableAccount(params.receiverEscrow),
			generateReadonlyAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer)
		],
		data
	};
};
const validate$33 = (params) => {
	if (!params.receiverWallet) throw new Error("Receiver wallet is required");
	if (!params.receiverTraderAccount) throw new Error("Receiver trader account is required");
	if (!params.receiverEscrow) throw new Error("Receiver escrow PDA is required");
	if (!params.senderWallet) throw new Error("Sender wallet is required");
	if (!params.senderTraderAccount) throw new Error("Sender trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
};

//#endregion
//#region src/core/ixBuilders/CancelAll/codec.ts
const getCancelAllEncoder = () => fixEncoderSize(getConstantEncoder(DISCRIMINANTS.CANCEL_ALL), 8);
const getCancelAllDecoder = () => fixDecoderSize(getConstantDecoder(DISCRIMINANTS.CANCEL_ALL), 8);
const getCancelAllCodec = () => combineCodec(getCancelAllEncoder(), getCancelAllDecoder());

//#endregion
//#region src/core/ixBuilders/CancelAll/ix.ts
const buildCancelAllIx = (params) => {
	validate$32(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getCancelAllEncoder().encode(void 0);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$32 = (params) => {
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
};

//#endregion
//#region src/core/ixBuilders/CancelUpTo/codec.ts
const getCancelUpToInstructionEncoder = () => getStructEncoder([
	["side", getSideEncoder()],
	["numOrdersToCancel", getOptionToNullEncoder(getU64Encoder())],
	["tickLimit", getOptionToNullEncoder(getU64Encoder())]
]);
const getCancelUpToInstructionDecoder = () => getStructDecoder([
	["side", getSideDecoder()],
	["numOrdersToCancel", getOptionToNullDecoder(getU64Decoder())],
	["tickLimit", getOptionToNullDecoder(getU64Decoder())]
]);
const getCancelUpToInstructionCodec = () => combineCodec(getCancelUpToInstructionEncoder(), getCancelUpToInstructionDecoder());
const getCancelUpToEncoder = () => getHiddenPrefixEncoder(getCancelUpToInstructionEncoder(), [getConstantEncoder(DISCRIMINANTS.CANCEL_UP_TO)]);
const getCancelUpToDecoder = () => getHiddenPrefixDecoder(getCancelUpToInstructionDecoder(), [getConstantDecoder(DISCRIMINANTS.CANCEL_UP_TO)]);
const getCancelUpToCodec = () => combineCodec(getCancelUpToEncoder(), getCancelUpToDecoder());

//#endregion
//#region src/core/ixBuilders/CancelUpTo/ix.ts
const buildCancelUpToIx = (params) => {
	validate$31(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getCancelUpToEncoder().encode({
		side: params.side,
		numOrdersToCancel: params.numOrdersToCancel,
		tickLimit: params.tickLimit
	});
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$31 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (params.side === void 0 || params.side === null) throw new Error("Side is required");
};

//#endregion
//#region src/core/ixBuilders/CancelConditionalOrder/codec.ts
const getCancelConditionalOrderParamsEncoder = () => getStructEncoder([
	["conditionalOrderIndex", getU8Encoder()],
	["disableFirst", getBooleanEncoder()],
	["disableSecond", getBooleanEncoder()]
]);
const getCancelConditionalOrderParamsDecoder = () => getStructDecoder([
	["conditionalOrderIndex", getU8Decoder()],
	["disableFirst", getBooleanDecoder()],
	["disableSecond", getBooleanDecoder()]
]);
const getCancelConditionalOrderEncoder = () => getHiddenPrefixEncoder(getCancelConditionalOrderParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.CANCEL_CONDITIONAL_ORDER)]);
const getCancelConditionalOrderDecoder = () => getHiddenPrefixDecoder(getCancelConditionalOrderParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.CANCEL_CONDITIONAL_ORDER)]);
const getCancelConditionalOrderCodec = () => combineCodec(getCancelConditionalOrderEncoder(), getCancelConditionalOrderDecoder());

//#endregion
//#region src/core/ixBuilders/CancelConditionalOrder/ix.ts
const buildCancelConditionalOrderIx = (params) => {
	validate$30(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableAccount(params.traderAccount),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.traderConditionalOrders)
		],
		data: getCancelConditionalOrderEncoder().encode({
			conditionalOrderIndex: params.conditionalOrderIndex,
			disableFirst: params.disableFirst,
			disableSecond: params.disableSecond
		})
	};
};
const validate$30 = (params) => {
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.traderConditionalOrders) throw new Error("Trader conditional orders account is required");
	if (!Number.isInteger(params.conditionalOrderIndex) || params.conditionalOrderIndex <= 0 || params.conditionalOrderIndex > 191) throw new Error("Conditional order index must be an integer in 1..=191");
	if (!params.disableFirst && !params.disableSecond) throw new Error("At least one disable flag must be set");
};

//#endregion
//#region src/core/ixBuilders/CancelEscrowRequest/codec.ts
const getCancelEscrowRequestEncoder = () => getHiddenPrefixEncoder(getU64Encoder(), [getConstantEncoder(DISCRIMINANTS.CANCEL_ESCROW_REQUEST)]);
const getCancelEscrowRequestDecoder = () => getHiddenPrefixDecoder(getU64Decoder(), [getConstantDecoder(DISCRIMINANTS.CANCEL_ESCROW_REQUEST)]);
const getCancelEscrowRequestCodec = () => combineCodec(getCancelEscrowRequestEncoder(), getCancelEscrowRequestDecoder());

//#endregion
//#region src/core/ixBuilders/CancelEscrowRequest/ix.ts
const buildCancelEscrowRequestIx = (params) => {
	validate$29(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getCancelEscrowRequestEncoder().encode(params.sequenceNumber);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.signerWallet),
			generateReadonlyAccount(params.receiverWallet),
			generateWritableAccount(params.receiverEscrow)
		],
		data
	};
};
const validate$29 = (params) => {
	if (!params.signerWallet) throw new Error("Signer wallet is required");
	if (!params.receiverWallet) throw new Error("Receiver wallet is required");
	if (!params.receiverEscrow) throw new Error("Receiver escrow PDA is required");
	if (params.sequenceNumber === void 0 || params.sequenceNumber === null) throw new Error("Sequence number is required");
};

//#endregion
//#region src/core/ixBuilders/CancelOrdersById/codec.ts
const getCancelOrdersByIdEncoder = () => getHiddenPrefixEncoder(getStructEncoder([["orderIds", getArrayEncoder(getCancelIdEncoder())]]), [getConstantEncoder(DISCRIMINANTS.CANCEL_ORDERS_BY_ID)]);
const getCancelOrdersByIdDecoder = () => getHiddenPrefixDecoder(getStructDecoder([["orderIds", getArrayDecoder(getCancelIdDecoder())]]), [getConstantDecoder(DISCRIMINANTS.CANCEL_ORDERS_BY_ID)]);
const getCancelOrdersByIdCodec = () => combineCodec(getCancelOrdersByIdEncoder(), getCancelOrdersByIdDecoder());

//#endregion
//#region src/core/ixBuilders/CancelOrdersById/ix.ts
const buildCancelOrdersByIdIx = (params) => {
	validate$28(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getCancelOrdersByIdEncoder().encode({ orderIds: params.orderIds });
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$28 = (params) => {
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex) throw new Error("Global trader index is required");
	if (!params.activeTraderBuffer) throw new Error("Active trader buffer is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.orderIds || params.orderIds.length === 0) throw new Error("At least one order ID is required");
	if (params.orderIds.length > 100) throw new Error("Too many order IDs (maximum 100)");
};

//#endregion
//#region src/core/ixBuilders/CancelStopLoss/codec.ts
const getCancelStopLossDataEncoder = () => getStructEncoder([["executionDirection", getDirectionEncoder()]]);
const getCancelStopLossDataDecoder = () => getStructDecoder([["executionDirection", getDirectionDecoder()]]);
const getCancelStopLossEncoder = () => getHiddenPrefixEncoder(getCancelStopLossDataEncoder(), [getConstantEncoder(DISCRIMINANTS.CANCEL_STOP_LOSS)]);
const getCancelStopLossDecoder = () => getHiddenPrefixDecoder(getCancelStopLossDataDecoder(), [getConstantDecoder(DISCRIMINANTS.CANCEL_STOP_LOSS)]);
const getCancelStopLossCodec = () => combineCodec(getCancelStopLossEncoder(), getCancelStopLossDecoder());

//#endregion
//#region src/core/ixBuilders/CancelStopLoss/ix.ts
const buildCancelStopLossIx = (params) => {
	validate$27(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getCancelStopLossEncoder().encode({ executionDirection: params.executionDirection });
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableAccount(params.funder),
			generateReadonlyAccount(params.traderAccount),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.stopLossAccount),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data
	};
};
const validate$27 = (params) => {
	if (!params.funder) throw new Error("Funder is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.stopLossAccount) throw new Error("Stop loss account is required");
	if (params.executionDirection === void 0) throw new Error("Execution direction is required");
};

//#endregion
//#region src/core/ixBuilders/CreateConditionalOrdersAccount/codec.ts
const getCreateConditionalOrdersAccountEncoder = () => getHiddenPrefixEncoder(getU8Encoder(), [getConstantEncoder(DISCRIMINANTS.CREATE_CONDITIONAL_ORDERS_ACCOUNT)]);
const getCreateConditionalOrdersAccountDecoder = () => getHiddenPrefixDecoder(getU8Decoder(), [getConstantDecoder(DISCRIMINANTS.CREATE_CONDITIONAL_ORDERS_ACCOUNT)]);
const getCreateConditionalOrdersAccountCodec = () => combineCodec(getCreateConditionalOrdersAccountEncoder(), getCreateConditionalOrdersAccountDecoder());

//#endregion
//#region src/core/ixBuilders/CreateConditionalOrdersAccount/ix.ts
const buildCreateConditionalOrdersAccountIx = (params) => {
	validate$26(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableSignerAccount(params.payer),
			generateReadonlyAccount(params.traderWallet),
			generateReadonlyAccount(params.traderAccount),
			generateWritableAccount(params.traderConditionalOrders),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: getCreateConditionalOrdersAccountEncoder().encode(params.capacity)
	};
};
const validate$26 = (params) => {
	if (!params.payer) throw new Error("Payer is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.traderConditionalOrders) throw new Error("Trader conditional orders account is required");
	if (!Number.isInteger(params.capacity) || params.capacity <= 0) throw new Error("Capacity must be a positive integer");
};

//#endregion
//#region src/core/ixBuilders/CreateEscrowAccount/codec.ts
const getCreateEscrowAccountEncoder = () => getHiddenPrefixEncoder(getU64Encoder(), [getConstantEncoder(DISCRIMINANTS.CREATE_ESCROW_ACCOUNT)]);
const getCreateEscrowAccountDecoder = () => getHiddenPrefixDecoder(getU64Decoder(), [getConstantDecoder(DISCRIMINANTS.CREATE_ESCROW_ACCOUNT)]);
const getCreateEscrowAccountCodec = () => combineCodec(getCreateEscrowAccountEncoder(), getCreateEscrowAccountDecoder());

//#endregion
//#region src/core/ixBuilders/CreateEscrowAccount/ix.ts
const buildCreateEscrowAccountIx = (params) => {
	validate$25(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getCreateEscrowAccountEncoder().encode(params.capacity);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableSignerAccount(params.payer),
			generateReadonlyAccount(params.traderWallet),
			generateWritableAccount(params.escrowPda),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data
	};
};
const validate$25 = (params) => {
	if (!params.payer) throw new Error("Payer is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.escrowPda) throw new Error("Escrow PDA is required");
	if (params.capacity === void 0 || params.capacity === null) throw new Error("Capacity is required");
	if (params.capacity <= 0n) throw new Error("Capacity must be greater than 0");
};

//#endregion
//#region src/core/ixBuilders/CreateEscrowRequest/codec.ts
const getEscrowActionEncoder = () => getDiscriminatedUnionEncoder([["noop", getStructEncoder([["_padding0", getArrayEncoder(getU8Encoder(), { size: 8 })], ["_padding1", getArrayEncoder(getU8Encoder(), { size: 128 })]])], ["cash", getStructEncoder([["amount", getU64Encoder()], ["_padding0", getArrayEncoder(getU8Encoder(), { size: 128 })]])]]);
const getEscrowActionDecoder = () => getDiscriminatedUnionDecoder([["noop", getStructDecoder([["_padding0", getArrayDecoder(getU8Decoder(), { size: 8 })], ["_padding1", getArrayDecoder(getU8Decoder(), { size: 128 })]])], ["cash", getStructDecoder([["amount", getU64Decoder()], ["_padding0", getArrayDecoder(getU8Decoder(), { size: 128 })]])]]);
const normalizeActions = (actions) => actions.map((action) => {
	if (action.kind === "noop") return {
		__kind: "noop",
		_padding0: new Array(8).fill(0),
		_padding1: new Array(128).fill(0)
	};
	return {
		__kind: "cash",
		amount: action.amount,
		_padding0: new Array(128).fill(0)
	};
});
const getCreateEscrowRequestParamsEncoder = () => getStructEncoder([
	["senderPdaIndex", getU8Encoder()],
	["senderSubaccountIndex", getU8Encoder()],
	["receiverPdaIndex", getU8Encoder()],
	["receiverSubaccountIndex", getU8Encoder()],
	["lastValidSlot", getOptionToNullEncoder(getU64Encoder())],
	["actions", getArrayEncoder(getEscrowActionEncoder())]
]);
const getCreateEscrowRequestParamsDecoder = () => getStructDecoder([
	["senderPdaIndex", getU8Decoder()],
	["senderSubaccountIndex", getU8Decoder()],
	["receiverPdaIndex", getU8Decoder()],
	["receiverSubaccountIndex", getU8Decoder()],
	["lastValidSlot", getOptionToNullDecoder(getU64Decoder())],
	["actions", getArrayDecoder(getEscrowActionDecoder())]
]);
const getCreateEscrowRequestParamsCodec = () => combineCodec(getCreateEscrowRequestParamsEncoder(), getCreateEscrowRequestParamsDecoder());
const getCreateEscrowRequestEncoder = () => getHiddenPrefixEncoder(getCreateEscrowRequestParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.CREATE_ESCROW_REQUEST)]);
const getCreateEscrowRequestDecoder = () => getHiddenPrefixDecoder(getCreateEscrowRequestParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.CREATE_ESCROW_REQUEST)]);
const getCreateEscrowRequestCodec = () => combineCodec(getCreateEscrowRequestEncoder(), getCreateEscrowRequestDecoder());

//#endregion
//#region src/core/ixBuilders/CreateEscrowRequest/ix.ts
const buildCreateEscrowRequestIx = (params) => {
	validate$24(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const actions = normalizeActions(params.actions);
	const data = getCreateEscrowRequestEncoder().encode({
		senderPdaIndex: params.senderPdaIndex,
		senderSubaccountIndex: params.senderSubaccountIndex,
		receiverPdaIndex: params.receiverPdaIndex,
		receiverSubaccountIndex: params.receiverSubaccountIndex,
		lastValidSlot: params.lastValidSlot ?? null,
		actions
	});
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.senderWallet),
			generateReadonlyAccount(params.senderTraderAccount),
			generateWritableAccount(params.permissionAccount),
			generateReadonlyAccount(params.receiverWallet),
			generateReadonlyAccount(params.receiverTraderAccount),
			generateWritableAccount(params.receiverEscrow),
			generateReadonlyAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer)
		],
		data
	};
};
const validate$24 = (params) => {
	if (!params.senderWallet) throw new Error("Sender wallet is required");
	if (!params.senderTraderAccount) throw new Error("Sender trader account is required");
	if (!params.permissionAccount) throw new Error("Permission account is required");
	if (!params.receiverWallet) throw new Error("Receiver wallet is required");
	if (!params.receiverTraderAccount) throw new Error("Receiver trader account is required");
	if (!params.receiverEscrow) throw new Error("Receiver escrow PDA is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.actions || params.actions.length === 0) throw new Error("At least one action is required");
	if (params.actions.length > 4) throw new Error("At most 4 actions are allowed");
};

//#endregion
//#region src/core/ixBuilders/DelegateTrader/codec.ts
const getDelegateTraderEncoder = () => fixEncoderSize(getConstantEncoder(DISCRIMINANTS.DELEGATE_TRADER), 8);
const getDelegateTraderDecoder = () => fixDecoderSize(getConstantDecoder(DISCRIMINANTS.DELEGATE_TRADER), 8);
const getDelegateTraderCodec = () => combineCodec(getDelegateTraderEncoder(), getDelegateTraderDecoder());

//#endregion
//#region src/core/ixBuilders/DelegateTrader/ix.ts
const buildDelegateTraderIx = (params) => {
	validate$23(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.traderAccount),
			generateReadonlyAccount(params.newPositionAuthority)
		],
		data: DISCRIMINANTS.DELEGATE_TRADER
	};
};
const validate$23 = (params) => {
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.newPositionAuthority) throw new Error("New position authority is required");
};

//#endregion
//#region src/core/ixBuilders/DepositFunds/codec.ts
const getDepositFundsEncoder = () => getHiddenPrefixEncoder(getU64Encoder(), [getConstantEncoder(DISCRIMINANTS.DEPOSIT_FUNDS)]);
const getDepositFundsDecoder = () => getHiddenPrefixDecoder(getU64Decoder(), [getConstantDecoder(DISCRIMINANTS.DEPOSIT_FUNDS)]);
const getDepositFundsCodec = () => combineCodec(getDepositFundsEncoder(), getDepositFundsDecoder());

//#endregion
//#region src/core/ixBuilders/DepositFunds/ix.ts
const buildDepositFundsIx = (params) => {
	validate$22(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getDepositFundsEncoder().encode(params.amount);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderTokenAccount),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.globalVault),
			generateReadonlyAccount(SPL_TOKEN_PROGRAM_ADDRESS),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			...params.permissionAccount ? [generateWritableAccount(params.permissionAccount)] : []
		],
		data
	};
};
const validate$22 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.mint) throw new Error("Mint address is required");
	if (!params.traderTokenAccount) throw new Error("Trader token account is required");
	if (!params.globalVault) throw new Error("Global vault address is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (params.amount === void 0 || params.amount === null) throw new Error("Amount is required");
	if (params.amount <= 0n) throw new Error("Amount must be greater than 0");
};

//#endregion
//#region src/core/ixBuilders/EmberDeposit/codec.ts
const getEmberDepositEncoder = () => getHiddenPrefixEncoder(getU64Encoder(), [getConstantEncoder(EMBER_DISCRIMINANTS.DEPOSIT)]);
const getEmberDepositDecoder = () => getHiddenPrefixDecoder(getU64Decoder(), [getConstantDecoder(EMBER_DISCRIMINANTS.DEPOSIT)]);
const getEmberDepositCodec = () => combineCodec(getEmberDepositEncoder(), getEmberDepositDecoder());

//#endregion
//#region src/core/ixBuilders/EmberDeposit/ix.ts
/**
* Build Ember Deposit instruction
* This creates the instruction that deposits USDC to the Ember program
* and receives wrapped Phoenix tokens in return
*/
const buildEmberDepositIx = (params) => {
	validate$21(params);
	const data = getEmberDepositEncoder().encode(params.amount);
	return {
		programAddress: EMBER_PROGRAM_ADDRESS,
		accounts: [
			generateReadonlySignerAccount(params.owner),
			generateReadonlyAccount(params.emberState),
			generateReadonlyAccount(params.inputMint),
			generateWritableAccount(params.outputMint),
			generateWritableAccount(params.inputTokenAccount),
			generateWritableAccount(params.outputTokenAccount),
			generateWritableAccount(params.emberVault),
			generateReadonlyAccount(SPL_TOKEN_PROGRAM_ADDRESS)
		],
		data
	};
};
const validate$21 = (params) => {
	if (!params.owner) throw new Error("Owner wallet is required");
	if (!params.inputMint) throw new Error("Input mint address is required");
	if (!params.outputMint) throw new Error("Output mint address is required");
	if (!params.inputTokenAccount) throw new Error("Input token account is required");
	if (!params.outputTokenAccount) throw new Error("Output token account is required");
	if (!params.emberState) throw new Error("Ember state address is required");
	if (!params.emberVault) throw new Error("Ember vault address is required");
	if (params.amount === void 0 || params.amount === null) throw new Error("Amount is required");
	if (params.amount <= 0n) throw new Error("Amount must be greater than 0");
};

//#endregion
//#region src/core/ixBuilders/EmberWithdraw/codec.ts
/**
* Encoder/Decoder for Ember Withdraw instruction
* Uses Borsh Option<u64> encoding: Some(amount) = [1, ...u64_bytes]
*
* Format: [discriminant (8 bytes), variant (1 byte), amount (8 bytes)] = 17 bytes
*/
const getEmberWithdrawEncoder = () => ({ encode: (amount) => {
	if (amount) {
		const result = new Uint8Array(17);
		result.set(EMBER_DISCRIMINANTS.WITHDRAW, 0);
		result[8] = 1;
		new DataView(result.buffer, 9, 8).setBigUint64(0, amount, true);
		return result;
	} else {
		const result = new Uint8Array(9);
		result.set(EMBER_DISCRIMINANTS.WITHDRAW, 0);
		result[8] = 0;
		return result;
	}
} });
const getEmberWithdrawDecoder = () => ({ decode: (bytes, offset = 0) => {
	const byteArray = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	const dataOffset = offset + 8;
	const variant = byteArray[dataOffset];
	if (variant === 0) return null;
	if (variant !== 1) throw new Error(`Invalid Option variant: ${variant}, expected 0 or 1`);
	return new DataView(byteArray.buffer, byteArray.byteOffset + dataOffset + 1, 8).getBigUint64(0, true);
} });
const getEmberWithdrawCodec = () => ({
	encode: getEmberWithdrawEncoder().encode,
	decode: getEmberWithdrawDecoder().decode
});

//#endregion
//#region src/core/ixBuilders/EmberWithdraw/ix.ts
/**
* Build Ember Withdraw instruction
* This creates the instruction that withdraws Phoenix tokens from the Ember program
* and receives USDC in return
*/
const buildEmberWithdrawIx = (params) => {
	validate$20(params);
	const data = getEmberWithdrawEncoder().encode(params.amount);
	return {
		programAddress: EMBER_PROGRAM_ADDRESS,
		accounts: [
			generateReadonlySignerAccount(params.owner),
			generateReadonlyAccount(params.emberState),
			generateReadonlyAccount(params.inputMint),
			generateWritableAccount(params.outputMint),
			generateWritableAccount(params.inputTokenAccount),
			generateWritableAccount(params.outputTokenAccount),
			generateWritableAccount(params.emberVault),
			generateReadonlyAccount(SPL_TOKEN_PROGRAM_ADDRESS)
		],
		data
	};
};
const validate$20 = (params) => {
	if (!params.owner) throw new Error("Owner wallet is required");
	if (!params.inputMint) throw new Error("Input mint address is required");
	if (!params.outputMint) throw new Error("Output mint address is required");
	if (!params.inputTokenAccount) throw new Error("Input token account is required");
	if (!params.outputTokenAccount) throw new Error("Output token account is required");
	if (!params.emberState) throw new Error("Ember state address is required");
	if (!params.emberVault) throw new Error("Ember vault address is required");
	if (params.amount && params.amount <= 0n) throw new Error("Amount must be greater than 0");
};

//#endregion
//#region src/core/ixBuilders/PlaceAttachedConditionalOrder/codec.ts
const getPlaceAttachedConditionalOrderEncoder = () => getHiddenPrefixEncoder(getPlaceAttachedConditionalOrderParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_ATTACHED_CONDITIONAL_ORDER)]);
const getPlaceAttachedConditionalOrderDecoder = () => getHiddenPrefixDecoder(getPlaceAttachedConditionalOrderParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_ATTACHED_CONDITIONAL_ORDER)]);
const getPlaceAttachedConditionalOrderCodec = () => combineCodec(getPlaceAttachedConditionalOrderEncoder(), getPlaceAttachedConditionalOrderDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceAttachedConditionalOrder/ix.ts
const buildPlaceAttachedConditionalOrderIx = (params) => {
	validate$19(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableAccount(params.traderAccount),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.traderConditionalOrders),
			generateWritableSignerAccount(params.payer),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: getPlaceAttachedConditionalOrderEncoder().encode({
			orderId: params.orderId,
			assetId: params.assetId,
			greaterTriggerOrder: params.greaterTriggerOrder,
			lessTriggerOrder: params.lessTriggerOrder
		})
	};
};
const validate$19 = (params) => {
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.traderConditionalOrders) throw new Error("Trader conditional orders account is required");
	if (!params.payer) throw new Error("Payer is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required");
	if (!Number.isInteger(params.assetId) || params.assetId < 0 || params.assetId > 4294967295) throw new Error("Asset id must be a u32");
	if (!params.greaterTriggerOrder && !params.lessTriggerOrder) throw new Error("At least one trigger direction is required");
	if (params.greaterTriggerOrder && params.greaterTriggerOrder.triggerDirection !== Direction.GreaterThan) throw new Error("Greater trigger must use Direction.GreaterThan");
	if (params.lessTriggerOrder && params.lessTriggerOrder.triggerDirection !== Direction.LessThan) throw new Error("Less trigger must use Direction.LessThan");
};

//#endregion
//#region src/core/ixBuilders/PlaceLimitOrder/codec.ts
const getPlaceLimitOrderEncoder = () => getHiddenPrefixEncoder(getLimitOrderPacketEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_LIMIT_ORDER), getConstantEncoder(new Uint8Array([1]))]);
const getPlaceLimitOrderDecoder = () => getHiddenPrefixDecoder(getLimitOrderPacketDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_LIMIT_ORDER), getConstantDecoder(new Uint8Array([1]))]);
const getPlaceLimitOrderCodec = () => combineCodec(getPlaceLimitOrderEncoder(), getPlaceLimitOrderDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceLimitOrder/ix.ts
const buildPlaceLimitOrderIx = (params) => {
	validate$18(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getPlaceLimitOrderEncoder().encode(params.orderPacket);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$18 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.orderPacket) throw new Error("Order packet is required");
};

//#endregion
//#region src/core/ixBuilders/PlaceLimitOrderWithConditionals/codec.ts
const getPlaceLimitOrderWithConditionalsEncoder = () => getHiddenPrefixEncoder(getPlaceLimitOrderWithConditionalsParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_LIMIT_ORDER_WITH_CONDITIONALS)]);
const getPlaceLimitOrderWithConditionalsDecoder = () => getHiddenPrefixDecoder(getPlaceLimitOrderWithConditionalsParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_LIMIT_ORDER_WITH_CONDITIONALS)]);
const getPlaceLimitOrderWithConditionalsCodec = () => combineCodec(getPlaceLimitOrderWithConditionalsEncoder(), getPlaceLimitOrderWithConditionalsDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceLimitOrderWithConditionals/ix.ts
const buildPlaceLimitOrderWithConditionalsIx = (params) => {
	validate$17(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection),
			generateWritableSignerAccount(params.payer),
			generateWritableAccount(params.traderConditionalOrders),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: getPlaceLimitOrderWithConditionalsEncoder().encode({
			orderPacket: params.orderPacket,
			slot: params.slot ?? 0n,
			greaterTriggerOrder: params.greaterTriggerOrder,
			lessTriggerOrder: params.lessTriggerOrder
		})
	};
};
const validate$17 = (params) => {
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.payer) throw new Error("Payer is required");
	if (!params.traderConditionalOrders) throw new Error("Trader conditional orders account is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required");
	if (!params.greaterTriggerOrder && !params.lessTriggerOrder) throw new Error("At least one trigger direction is required");
	if (params.greaterTriggerOrder && params.greaterTriggerOrder.triggerDirection !== Direction.GreaterThan) throw new Error("Greater trigger must use Direction.GreaterThan");
	if (params.lessTriggerOrder && params.lessTriggerOrder.triggerDirection !== Direction.LessThan) throw new Error("Less trigger must use Direction.LessThan");
};

//#endregion
//#region src/core/ixBuilders/PlaceMarketOrder/codec.ts
const getPlaceMarketOrderEncoder = () => getHiddenPrefixEncoder(getImmediateOrCancelOrderPacketEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_MARKET_ORDER), getConstantEncoder(new Uint8Array([2]))]);
const getPlaceMarketOrderDecoder = () => getHiddenPrefixDecoder(getImmediateOrCancelOrderPacketDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_MARKET_ORDER), getConstantDecoder(new Uint8Array([2]))]);
const getPlaceMarketOrderCodec = () => combineCodec(getPlaceMarketOrderEncoder(), getPlaceMarketOrderDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceMarketOrder/ix.ts
const buildPlaceMarketOrderIx = (params) => {
	validate$16(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getPlaceMarketOrderEncoder().encode(params.orderPacket);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$16 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.orderPacket) throw new Error("Order packet is required");
};

//#endregion
//#region src/core/ixBuilders/PlaceMarketOrderDelegated/codec.ts
const getPlaceMarketOrderDelegatedEncoder = () => getHiddenPrefixEncoder(getImmediateOrCancelOrderPacketEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_MARKET_ORDER_DELEGATED), getConstantEncoder(new Uint8Array([2]))]);
const getPlaceMarketOrderDelegatedDecoder = () => getHiddenPrefixDecoder(getImmediateOrCancelOrderPacketDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_MARKET_ORDER_DELEGATED), getConstantDecoder(new Uint8Array([2]))]);
const getPlaceMarketOrderDelegatedCodec = () => combineCodec(getPlaceMarketOrderDelegatedEncoder(), getPlaceMarketOrderDelegatedDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceMarketOrderDelegated/ix.ts
const buildPlaceMarketOrderDelegatedIx = (params) => {
	validate$15(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getPlaceMarketOrderDelegatedEncoder().encode(params.orderPacket);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.permissionAccount),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$15 = (params) => {
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.permissionAccount) throw new Error("Permission account is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.orderPacket) throw new Error("Order packet is required");
};

//#endregion
//#region src/core/ixBuilders/PlaceMultiLimitOrder/codec.ts
const getPlaceMultiLimitOrderEncoder = () => getHiddenPrefixEncoder(getMultipleOrderPacketEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_MULTI_LIMIT_ORDER)]);
const getPlaceMultiLimitOrderDecoder = () => getHiddenPrefixDecoder(getMultipleOrderPacketDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_MULTI_LIMIT_ORDER)]);
const getPlaceMultiLimitOrderCodec = () => combineCodec(getPlaceMultiLimitOrderEncoder(), getPlaceMultiLimitOrderDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceMultiLimitOrder/ix.ts
const buildPlaceMultiLimitOrderIx = (params) => {
	validate$14(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getPlaceMultiLimitOrderEncoder().encode(params.multipleOrderPacket);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$14 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.multipleOrderPacket) throw new Error("Multiple order packet is required");
};

//#endregion
//#region src/core/ixBuilders/PlacePostOnlyOrder/codec.ts
const getPlacePostOnlyOrderEncoder = () => getHiddenPrefixEncoder(getPostOnlyOrderPacketEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_LIMIT_ORDER), getConstantEncoder(new Uint8Array([0]))]);
const getPlacePostOnlyOrderDecoder = () => getHiddenPrefixDecoder(getPostOnlyOrderPacketDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_LIMIT_ORDER), getConstantDecoder(new Uint8Array([0]))]);
const getPlacePostOnlyOrderCodec = () => combineCodec(getPlacePostOnlyOrderEncoder(), getPlacePostOnlyOrderDecoder());

//#endregion
//#region src/core/ixBuilders/PlacePostOnlyOrder/ix.ts
const buildPlacePostOnlyOrderIx = (params) => {
	validate$13(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getPlacePostOnlyOrderEncoder().encode(params.orderPacket);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$13 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.orderPacket) throw new Error("Order packet is required");
};

//#endregion
//#region src/core/ixBuilders/PlacePositionConditionalOrder/codec.ts
const getPlacePositionConditionalOrderEncoder = () => getHiddenPrefixEncoder(getPlacePositionConditionalOrderParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_POSITION_CONDITIONAL_ORDER)]);
const getPlacePositionConditionalOrderDecoder = () => getHiddenPrefixDecoder(getPlacePositionConditionalOrderParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_POSITION_CONDITIONAL_ORDER)]);
const getPlacePositionConditionalOrderCodec = () => combineCodec(getPlacePositionConditionalOrderEncoder(), getPlacePositionConditionalOrderDecoder());

//#endregion
//#region src/core/ixBuilders/PlacePositionConditionalOrder/ix.ts
const buildPlacePositionConditionalOrderIx = (params) => {
	validate$12(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableSignerAccount(params.payer),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection),
			generateReadonlySignerAccount(params.traderWallet),
			generateWritableAccount(params.traderConditionalOrders),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: getPlacePositionConditionalOrderEncoder().encode({
			assetId: params.assetId,
			greaterTriggerOrder: params.greaterTriggerOrder,
			lessTriggerOrder: params.lessTriggerOrder,
			sizeBaseLots: params.sizeBaseLots,
			sizePercent: params.sizePercent
		})
	};
};
const validate$12 = (params) => {
	if (!params.payer) throw new Error("Payer is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.traderConditionalOrders) throw new Error("Trader conditional orders account is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required");
	if (!Number.isInteger(params.assetId) || params.assetId < 0 || params.assetId > 4294967295) throw new Error("Asset id must be a u32");
	if (!params.greaterTriggerOrder && !params.lessTriggerOrder) throw new Error("At least one trigger direction is required");
	if (params.greaterTriggerOrder && params.greaterTriggerOrder.triggerDirection !== Direction.GreaterThan) throw new Error("Greater trigger must use Direction.GreaterThan");
	if (params.lessTriggerOrder && params.lessTriggerOrder.triggerDirection !== Direction.LessThan) throw new Error("Less trigger must use Direction.LessThan");
	if ((params.sizeBaseLots === null || params.sizeBaseLots === void 0) && (params.sizePercent === null || params.sizePercent === void 0)) throw new Error("Either sizeBaseLots or sizePercent is required");
	if (params.sizeBaseLots !== null && params.sizeBaseLots !== void 0 && params.sizePercent !== null && params.sizePercent !== void 0) throw new Error("sizeBaseLots and sizePercent cannot both be set");
	if (params.sizePercent !== null && params.sizePercent !== void 0 && (!Number.isInteger(params.sizePercent) || params.sizePercent <= 0 || params.sizePercent > 100)) throw new Error("sizePercent must be an integer in 1..=100");
};

//#endregion
//#region src/core/ixBuilders/PlaceStopLoss/codec.ts
const getPlaceStopLossDataEncoder = () => getStructEncoder([
	["triggerPrice", getU64Encoder()],
	["executionPrice", getU64Encoder()],
	["tradeSize", getU64Encoder()],
	["tradeSide", getSideEncoder()],
	["executionDirection", getDirectionEncoder()],
	["orderKind", getStopLossOrderKindEncoder()]
]);
const getPlaceStopLossDataDecoder = () => getStructDecoder([
	["triggerPrice", getU64Decoder()],
	["executionPrice", getU64Decoder()],
	["tradeSize", getU64Decoder()],
	["tradeSide", getSideDecoder()],
	["executionDirection", getDirectionDecoder()],
	["orderKind", getStopLossOrderKindDecoder()]
]);
const getPlaceStopLossEncoder = () => getHiddenPrefixEncoder(getPlaceStopLossDataEncoder(), [getConstantEncoder(DISCRIMINANTS.PLACE_STOP_LOSS)]);
const getPlaceStopLossDecoder = () => getHiddenPrefixDecoder(getPlaceStopLossDataDecoder(), [getConstantDecoder(DISCRIMINANTS.PLACE_STOP_LOSS)]);
const getPlaceStopLossCodec = () => combineCodec(getPlaceStopLossEncoder(), getPlaceStopLossDecoder());

//#endregion
//#region src/core/ixBuilders/PlaceStopLoss/ix.ts
const buildPlaceStopLossIx = (params) => {
	validate$11(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getPlaceStopLossEncoder().encode({
		triggerPrice: params.triggerPrice,
		executionPrice: params.executionPrice,
		tradeSize: 0n,
		tradeSide: params.tradeSide,
		executionDirection: params.executionDirection,
		orderKind: params.orderKind
	});
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateWritableSignerAccount(params.funder),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection),
			generateReadonlySignerAccount(params.positionAuthority),
			generateWritableAccount(params.stopLossAccount),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data
	};
};
const validate$11 = (params) => {
	if (!params.funder) throw new Error("Funder is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.positionAuthority) throw new Error("Position authority is required");
	if (!params.stopLossAccount) throw new Error("Stop loss account is required");
	if (params.triggerPrice === void 0 || params.triggerPrice === null) throw new Error("Trigger price is required");
	if (params.executionPrice === void 0 || params.executionPrice === null) throw new Error("Execution price is required");
	if (params.executionDirection === void 0) throw new Error("Execution direction is required");
	if (params.orderKind === void 0) throw new Error("Order kind is required");
};

//#endregion
//#region src/core/ixBuilders/RegisterTrader/codec.ts
const getRegisterTraderParamsEncoder = () => transformEncoder(getStructEncoder([
	["maxPositions", getU32Encoder()],
	["traderPreferenceBits", getU32Encoder()],
	["traderPdaIndex", getU8Encoder()],
	["subaccountIndex", getU8Encoder()]
]), (value) => ({
	...value,
	maxPositions: Number(value.maxPositions),
	traderPreferenceBits: value.traderPreferenceBits ?? 0
}));
const getRegisterTraderParamsDecoder = () => transformDecoder(getStructDecoder([
	["maxPositions", getU32Decoder()],
	["traderPreferenceBits", getU32Decoder()],
	["traderPdaIndex", getU8Decoder()],
	["subaccountIndex", getU8Decoder()]
]), (value) => ({
	...value,
	maxPositions: BigInt(value.maxPositions)
}));
const getRegisterTraderParamsCodec = () => combineCodec(getRegisterTraderParamsEncoder(), getRegisterTraderParamsDecoder());
const getRegisterTraderInstructionEncoder = () => getHiddenPrefixEncoder(getRegisterTraderParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.REGISTER_TRADER)]);
const getRegisterTraderInstructionDecoder = () => getHiddenPrefixDecoder(getRegisterTraderParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.REGISTER_TRADER)]);
const getRegisterTraderInstructionCodec = () => combineCodec(getRegisterTraderInstructionEncoder(), getRegisterTraderInstructionDecoder());

//#endregion
//#region src/accounts/Trader/preferences.ts
let TraderPreferenceKind = /* @__PURE__ */ function(TraderPreferenceKind) {
	TraderPreferenceKind[TraderPreferenceKind["DisableCollateralSweep"] = 0] = "DisableCollateralSweep";
	return TraderPreferenceKind;
}({});
const TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP = 1 << TraderPreferenceKind.DisableCollateralSweep;
const TRADER_PREFERENCE_VALID_MASK = TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP;
const ALL_TRADER_PREFERENCE_KINDS = [TraderPreferenceKind.DisableCollateralSweep];
const traderPreferenceBit = (preference) => {
	switch (preference) {
		case TraderPreferenceKind.DisableCollateralSweep: return TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP;
	}
};
const traderPreferenceKey = (preference) => {
	switch (preference) {
		case TraderPreferenceKind.DisableCollateralSweep: return "disableCollateralSweep";
	}
};
const decodeTraderPreferenceFlags = (bits) => {
	const preferences = { disableCollateralSweep: (bits & TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP) !== 0 };
	const enabled = ALL_TRADER_PREFERENCE_KINDS.filter((preference) => (bits & traderPreferenceBit(preference)) !== 0);
	const reservedBits = bits & ~TRADER_PREFERENCE_VALID_MASK;
	return {
		bits,
		reservedBits,
		hasReservedBits: reservedBits !== 0,
		enabled,
		preferences
	};
};
const encodeTraderPreferences = (preferences) => preferences.reduce((bits, preference) => bits | traderPreferenceBit(preference), 0);

//#endregion
//#region src/core/ixBuilders/RegisterTrader/ix.ts
const buildRegisterTraderIx = (params) => {
	validate$10(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const traderPreferenceBits = resolveTraderPreferenceBits(params);
	const data = getRegisterTraderInstructionEncoder().encode({
		maxPositions: params.maxPositions,
		traderPreferenceBits,
		traderPdaIndex: params.traderPdaIndex,
		subaccountIndex: params.traderSubaccountIndex
	});
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableSignerAccount(params.payer),
			generateReadonlyAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data
	};
};
const validate$10 = (params) => {
	if (!params.payer) throw new Error("Payer wallet is required");
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (params.maxPositions <= 0n) throw new Error("Max positions must be greater than 0");
	if (params.maxPositions > 128n) throw new Error("Max positions cannot exceed 128");
	assertIntegerInRange(params.traderPdaIndex, "Trader PDA index", 0, 255);
	assertIntegerInRange(params.traderSubaccountIndex, "Trader subaccount index", 0, 100);
	if (params.traderPreferenceBits !== void 0) {
		if (!Number.isInteger(params.traderPreferenceBits)) throw new Error("Trader preference bits must be an integer");
		if (params.traderPreferenceBits < 0 || params.traderPreferenceBits > 4294967295) throw new Error("Trader preference bits must fit in a u32");
	}
	if (params.traderPreferences !== void 0) {
		const validPreferences = new Set(ALL_TRADER_PREFERENCE_KINDS);
		for (const preference of params.traderPreferences) if (!validPreferences.has(preference)) throw new Error(`Unknown trader preference: ${preference}`);
	}
};
const resolveTraderPreferenceBits = (params) => {
	let traderPreferenceBits = params.traderPreferenceBits ?? 0;
	if (params.traderPreferences !== void 0) traderPreferenceBits |= encodeTraderPreferences(params.traderPreferences);
	if (params.disableCollateralSweep === true) traderPreferenceBits |= TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP;
	else if (params.disableCollateralSweep === false) traderPreferenceBits &= ~TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP;
	return traderPreferenceBits;
};
const assertIntegerInRange = (value, label, min, max) => {
	if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label} must be an integer between ${min} and ${max}`);
};

//#endregion
//#region src/core/ixBuilders/OnboardTraderDelegated/codec.ts
var TraderCapabilityToggleTarget = /* @__PURE__ */ function(TraderCapabilityToggleTarget) {
	TraderCapabilityToggleTarget[TraderCapabilityToggleTarget["PlaceLimitOrder"] = 0] = "PlaceLimitOrder";
	TraderCapabilityToggleTarget[TraderCapabilityToggleTarget["PlaceMarketOrder"] = 1] = "PlaceMarketOrder";
	TraderCapabilityToggleTarget[TraderCapabilityToggleTarget["RiskIncreasingTrade"] = 2] = "RiskIncreasingTrade";
	TraderCapabilityToggleTarget[TraderCapabilityToggleTarget["RiskReducingTrade"] = 3] = "RiskReducingTrade";
	TraderCapabilityToggleTarget[TraderCapabilityToggleTarget["DepositCollateral"] = 4] = "DepositCollateral";
	TraderCapabilityToggleTarget[TraderCapabilityToggleTarget["WithdrawCollateral"] = 5] = "WithdrawCollateral";
	return TraderCapabilityToggleTarget;
}(TraderCapabilityToggleTarget || {});
const ALL_TRADER_CAPABILITY_TOGGLES = [
	{
		target: TraderCapabilityToggleTarget.PlaceLimitOrder,
		enable: true
	},
	{
		target: TraderCapabilityToggleTarget.PlaceMarketOrder,
		enable: true
	},
	{
		target: TraderCapabilityToggleTarget.RiskReducingTrade,
		enable: true
	},
	{
		target: TraderCapabilityToggleTarget.RiskIncreasingTrade,
		enable: true
	},
	{
		target: TraderCapabilityToggleTarget.DepositCollateral,
		enable: true
	},
	{
		target: TraderCapabilityToggleTarget.WithdrawCollateral,
		enable: true
	}
];
const getTraderCapabilityToggleTargetEncoder = () => getEnumEncoder(TraderCapabilityToggleTarget);
const getTraderCapabilityToggleTargetDecoder = () => getEnumDecoder(TraderCapabilityToggleTarget);
const getTraderCapabilityToggleEncoder = () => getStructEncoder([["target", getTraderCapabilityToggleTargetEncoder()], ["enable", getBooleanEncoder()]]);
const getTraderCapabilityToggleDecoder = () => getStructDecoder([["target", getTraderCapabilityToggleTargetDecoder()], ["enable", getBooleanDecoder()]]);
const getTraderCapabilityUpdateEncoder = () => getStructEncoder([["toggles", getArrayEncoder(getTraderCapabilityToggleEncoder())]]);
const getTraderCapabilityUpdateDecoder = () => getStructDecoder([["toggles", getArrayDecoder(getTraderCapabilityToggleDecoder())]]);
const getDelegatedCapabilityUpdateEncoder = () => getHiddenPrefixEncoder(getTraderCapabilityUpdateEncoder(), [getConstantEncoder(DISCRIMINANTS.SET_TRADER_CAPABILITIES_DELEGATED)]);
const getDelegatedCapabilityUpdateDecoder = () => getHiddenPrefixDecoder(getTraderCapabilityUpdateDecoder(), [getConstantDecoder(DISCRIMINANTS.SET_TRADER_CAPABILITIES_DELEGATED)]);
const getOnboardTraderDelegatedEncoder = () => transformEncoder(getDelegatedCapabilityUpdateEncoder(), (_) => ({ toggles: ALL_TRADER_CAPABILITY_TOGGLES }));
const getOnboardTraderDelegatedDecoder = () => transformDecoder(getDelegatedCapabilityUpdateDecoder(), () => void 0);
const getOnboardTraderDelegatedCodec = () => combineCodec(getOnboardTraderDelegatedEncoder(), getOnboardTraderDelegatedDecoder());

//#endregion
//#region src/core/ixBuilders/OnboardTraderDelegated/ix.ts
const buildOnboardTraderDelegatedIx = (params) => {
	validate$9(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.authority),
			generateWritableAccount(params.permissionAccount),
			generateWritableAccount(params.traderAccount),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer)
		],
		data: getOnboardTraderDelegatedEncoder().encode(void 0)
	};
};
const validate$9 = (params) => {
	if (!params.authority) throw new Error("Authority is required");
	if (!params.permissionAccount) throw new Error("Permission account is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
};

//#endregion
//#region src/core/ixBuilders/Spline/codec.ts
const normalizeClientOrderId = (clientOrderId) => {
	if (clientOrderId === void 0) return new Uint8Array(16);
	if (clientOrderId.length !== 16) throw new Error("Client order id must be 16 bytes");
	return clientOrderId;
};
const getTickRegionParamsEncoder = () => getStructEncoder([
	["startOffset", getU64Encoder()],
	["endOffset", getU64Encoder()],
	["density", getU32Encoder()],
	["topLevelHiddenTakeSize", getU32Encoder()],
	["lifespan", getU64Encoder()]
]);
const getUpdateSplinePriceParamsEncoder = () => getStructEncoder([
	["newMidPrice", getU64Encoder()],
	["userUpdateSlot", getOptionToNullEncoder(getU64Encoder())],
	["refreshRegions", getBooleanEncoder()]
]);
const getUpdateSplinePriceEncoder = () => getHiddenPrefixEncoder(getUpdateSplinePriceParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.UPDATE_SPLINE_PRICE)]);
const getUpdateSplinePriceParamsWithOrderingEncoder = () => {
	return transformEncoder(getStructEncoder([
		["newMidPrice", getU64Encoder()],
		["userUpdateSlot", getOptionToNullEncoder(getU64Encoder())],
		["refreshRegions", getBooleanEncoder()],
		["userSequenceNumber", getU64Encoder()],
		["clientOrderId", fixEncoderSize(getBytesEncoder(), 16)],
		["overrideSequenceNumber", getBooleanEncoder()]
	]), (value) => ({
		...value,
		clientOrderId: normalizeClientOrderId(value.clientOrderId),
		overrideSequenceNumber: value.overrideSequenceNumber ?? false
	}));
};
const getUpdateSplinePriceWithOrderingEncoder = () => getHiddenPrefixEncoder(getUpdateSplinePriceParamsWithOrderingEncoder(), [getConstantEncoder(DISCRIMINANTS.UPDATE_SPLINE_PRICE)]);
const getUpdateSplineParametersParamsWithOrderingEncoder = () => {
	return transformEncoder(getStructEncoder([
		["bidRegions", getArrayEncoder(getTickRegionParamsEncoder())],
		["askRegions", getArrayEncoder(getTickRegionParamsEncoder())],
		["refreshRegions", getBooleanEncoder()],
		["userSequenceNumber", getU64Encoder()],
		["clientOrderId", fixEncoderSize(getBytesEncoder(), 16)],
		["overrideSequenceNumber", getBooleanEncoder()]
	]), (value) => ({
		...value,
		clientOrderId: normalizeClientOrderId(value.clientOrderId),
		overrideSequenceNumber: value.overrideSequenceNumber ?? false
	}));
};
const getUpdateSplineParametersWithOrderingEncoder = () => getHiddenPrefixEncoder(getUpdateSplineParametersParamsWithOrderingEncoder(), [getConstantEncoder(DISCRIMINANTS.UPDATE_SPLINE_PARAMETERS)]);
const getPositionSizeLimitEncoder = () => getDiscriminatedUnionEncoder([["Disabled", getStructEncoder([])], ["Limit", getStructEncoder([["value", getStructEncoder([["long", getU32Encoder()], ["short", getU32Encoder()]])]])]]);
const getUpdateSplinePositionLimitsConfigParamsEncoder = () => getStructEncoder([["maxPositionSize", getOptionToNullEncoder(getPositionSizeLimitEncoder())], ["leverageDecreaseInBps", getOptionToNullEncoder(getU32Encoder())]]);
const getUpdateSplinePositionLimitsConfigEncoder = () => getHiddenPrefixEncoder(getUpdateSplinePositionLimitsConfigParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.UPDATE_SPLINE_POSITION_LIMITS_CONFIG)]);

//#endregion
//#region src/core/ixBuilders/Spline/types.ts
const MAX_SPLINE_REGIONS = 10;

//#endregion
//#region src/core/ixBuilders/Spline/ix.ts
const buildRegisterSplineIx = (params) => {
	validateRegisterSpline(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.authority),
			generateWritableAccount(params.permissionAccount ?? params.authority),
			generateWritableSignerAccount(params.payer),
			generateWritableAccount(params.splineCollection),
			generateReadonlyAccount(params.marketAccount),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.traderAccount),
			generateReadonlyAccount(params.perpAssetMap),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: DISCRIMINANTS.REGISTER_SPLINE
	};
};
const buildDeactivateSplineIx = (params) => {
	validateDeactivateSpline(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.authority),
			generateWritableAccount(params.permissionAccount ?? params.authority),
			generateWritableAccount(params.splineCollection),
			generateReadonlyAccount(params.marketAccount),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.traderAccount),
			generateReadonlyAccount(params.perpAssetMap),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: DISCRIMINANTS.DEACTIVATE_SPLINE
	};
};
const buildUpdateSplinePriceIx = (accounts, params) => {
	validateSplineUpdateAccounts(accounts);
	return {
		programAddress: getPhoenixInstructionAddresses(accounts).programAddress,
		accounts: buildSplineUpdateAccountMetas(accounts),
		data: getUpdateSplinePriceEncoder().encode(params)
	};
};
const buildUpdateSplinePriceWithOrderingIx = (accounts, params) => {
	validateSplineUpdateAccounts(accounts);
	return {
		programAddress: getPhoenixInstructionAddresses(accounts).programAddress,
		accounts: buildSplineUpdateAccountMetas(accounts),
		data: getUpdateSplinePriceWithOrderingEncoder().encode(params)
	};
};
const buildUpdateSplineParametersWithOrderingIx = (accounts, params) => {
	validateSplineUpdateAccounts(accounts);
	validateSplineParameters(params);
	return {
		programAddress: getPhoenixInstructionAddresses(accounts).programAddress,
		accounts: buildSplineUpdateAccountMetas(accounts),
		data: getUpdateSplineParametersWithOrderingEncoder().encode(params)
	};
};
const buildUpdateSplinePositionLimitsConfigIx = (accounts, params) => {
	validateSplineUpdateAccounts(accounts);
	validatePositionLimitsConfig(params);
	return {
		programAddress: getPhoenixInstructionAddresses(accounts).programAddress,
		accounts: buildSplineUpdateAccountMetas(accounts),
		data: getUpdateSplinePositionLimitsConfigEncoder().encode(params)
	};
};
const buildSplineUpdateAccountMetas = (accounts) => {
	const { programAddress, logAuthorityAddress } = getPhoenixInstructionAddresses(accounts);
	return [
		generateReadonlyAccount(programAddress),
		generateReadonlyAccount(logAuthorityAddress),
		generateReadonlySignerAccount(accounts.signer),
		generateReadonlyAccount(accounts.traderAccount),
		generateWritableAccount(accounts.splineCollection)
	];
};
const validateRegisterSpline = (params) => {
	if (!params.payer) throw new Error("Payer is required");
	validateDeactivateSpline(params);
};
const validateDeactivateSpline = (params) => {
	if (!params.authority) throw new Error("Authority is required");
	if (!params.marketAccount) throw new Error("Market account is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index accounts are required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer accounts are required");
};
const validateSplineUpdateAccounts = (accounts) => {
	if (!accounts.signer) throw new Error("Signer is required");
	if (!accounts.traderAccount) throw new Error("Trader account is required");
	if (!accounts.splineCollection) throw new Error("Spline collection is required");
};
const validateSplineParameters = (params) => {
	if (params.bidRegions.length === 0 && params.askRegions.length === 0) throw new Error("At least one spline region is required");
	if (params.bidRegions.length > MAX_SPLINE_REGIONS || params.askRegions.length > MAX_SPLINE_REGIONS) throw new Error(`Spline regions cannot exceed ${MAX_SPLINE_REGIONS}`);
};
const validatePositionLimitsConfig = (params) => {
	if (params.maxPositionSize === null && params.leverageDecreaseInBps === null) throw new Error("At least one spline position limit update is required");
	if (params.leverageDecreaseInBps !== null && params.leverageDecreaseInBps > 1e4) throw new Error("Leverage decrease bps cannot exceed 10000");
};

//#endregion
//#region src/core/ixBuilders/SyncParentToChild/codec.ts
/**
* Encoder for SyncParentToChild instruction.
* This instruction has no additional data - just the discriminant.
*/
const getSyncParentToChildEncoder = () => fixEncoderSize(getConstantEncoder(DISCRIMINANTS.SYNC_PARENT_TO_CHILD), 8);
/**
* Decoder for SyncParentToChild instruction.
* This instruction has no additional data - just the discriminant.
*/
const getSyncParentToChildDecoder = () => fixDecoderSize(getConstantDecoder(DISCRIMINANTS.SYNC_PARENT_TO_CHILD), 8);
/**
* Codec for SyncParentToChild instruction.
*/
const getSyncParentToChildCodec = () => combineCodec(getSyncParentToChildEncoder(), getSyncParentToChildDecoder());

//#endregion
//#region src/core/ixBuilders/SyncParentToChild/ix.ts
const buildSyncParentToChildIx = (params) => {
	validate$8(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlyAccount(params.traderWallet),
			generateReadonlyAccount(params.parentTraderAccount),
			generateWritableAccount(params.childTraderAccount),
			...generateArenaAccounts(params.globalTraderIndex)
		],
		data: DISCRIMINANTS.SYNC_PARENT_TO_CHILD
	};
};
const validate$8 = (params) => {
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.parentTraderAccount) throw new Error("Parent trader account is required");
	if (!params.childTraderAccount) throw new Error("Child trader account is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (params.childTraderAccount === params.parentTraderAccount) throw new Error("Child and parent trader accounts must be different");
};

//#endregion
//#region src/core/ixBuilders/TransferCollateral/codec.ts
const getTransferCollateralEncoder = () => getHiddenPrefixEncoder(getU64Encoder(), [getConstantEncoder(DISCRIMINANTS.TRANSFER_COLLATERAL)]);
const getTransferCollateralDecoder = () => getHiddenPrefixDecoder(getU64Decoder(), [getConstantDecoder(DISCRIMINANTS.TRANSFER_COLLATERAL)]);
const getTransferCollateralCodec = () => combineCodec(getTransferCollateralEncoder(), getTransferCollateralDecoder());

//#endregion
//#region src/core/ixBuilders/TransferCollateral/ix.ts
const buildTransferCollateralIx = (params) => {
	validate$7(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getTransferCollateralEncoder().encode(params.amount);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.srcTraderAccount),
			generateWritableAccount(params.dstTraderAccount),
			generateReadonlyAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			...params.permissionAccount ? [generateWritableAccount(params.permissionAccount)] : []
		],
		data
	};
};
const validate$7 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.srcTraderAccount) throw new Error("Source trader account is required");
	if (!params.dstTraderAccount) throw new Error("Destination trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (params.amount === void 0 || params.amount === null) throw new Error("Amount is required");
	if (params.amount <= 0n) throw new Error("Amount must be greater than 0");
};

//#endregion
//#region src/core/ixBuilders/TransferCollateralChildToParent/codec.ts
/**
* Encoder for TransferCollateralChildToParent instruction.
* This instruction has no additional data - just the discriminant.
*/
const getTransferCollateralChildToParentEncoder = () => fixEncoderSize(getConstantEncoder(DISCRIMINANTS.TRANSFER_COLLATERAL_CHILD_TO_PARENT), 8);
/**
* Decoder for TransferCollateralChildToParent instruction.
* This instruction has no additional data - just the discriminant.
*/
const getTransferCollateralChildToParentDecoder = () => fixDecoderSize(getConstantDecoder(DISCRIMINANTS.TRANSFER_COLLATERAL_CHILD_TO_PARENT), 8);
/**
* Codec for TransferCollateralChildToParent instruction.
*/
const getTransferCollateralChildToParentCodec = () => combineCodec(getTransferCollateralChildToParentEncoder(), getTransferCollateralChildToParentDecoder());

//#endregion
//#region src/core/ixBuilders/TransferCollateralChildToParent/ix.ts
const buildTransferCollateralChildToParentIx = (params) => {
	validate$6(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlyAccount(params.trader),
			generateWritableAccount(params.childTraderAccount),
			generateWritableAccount(params.parentTraderAccount),
			generateReadonlyAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer)
		],
		data: DISCRIMINANTS.TRANSFER_COLLATERAL_CHILD_TO_PARENT
	};
};
const validate$6 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.childTraderAccount) throw new Error("Child trader account is required");
	if (!params.parentTraderAccount) throw new Error("Parent trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (params.childTraderAccount === params.parentTraderAccount) throw new Error("Child and parent trader accounts must be different");
};

//#endregion
//#region src/core/ixBuilders/UncrossCrank/codec.ts
const getUncrossCrankInstructionEncoder = () => getStructEncoder([["matchLimit", getU64Encoder()]]);
const getUncrossCrankInstructionDecoder = () => getStructDecoder([["matchLimit", getU64Decoder()]]);
const getUncrossCrankInstructionCodec = () => combineCodec(getUncrossCrankInstructionEncoder(), getUncrossCrankInstructionDecoder());
const getUncrossCrankEncoder = () => getHiddenPrefixEncoder(getUncrossCrankInstructionEncoder(), [getConstantEncoder(DISCRIMINANTS.UNCROSS_CRANK)]);
const getUncrossCrankDecoder = () => getHiddenPrefixDecoder(getUncrossCrankInstructionDecoder(), [getConstantDecoder(DISCRIMINANTS.UNCROSS_CRANK)]);
const getUncrossCrankCodec = () => combineCodec(getUncrossCrankEncoder(), getUncrossCrankDecoder());

//#endregion
//#region src/core/ixBuilders/UncrossCrank/ix.ts
const buildUncrossCrankIx = (params) => {
	validate$5(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getUncrossCrankEncoder().encode({ matchLimit: params.matchLimit });
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateWritableAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.orderbook),
			generateWritableAccount(params.splineCollection)
		],
		data
	};
};
const validate$5 = (params) => {
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.orderbook) throw new Error("Orderbook is required");
	if (!params.splineCollection) throw new Error("Spline collection is required");
	if (params.matchLimit === void 0 || params.matchLimit === null) throw new Error("Match limit is required");
	if (params.matchLimit < 0n) throw new Error("Match limit must be non-negative");
};

//#endregion
//#region src/core/ixBuilders/UpdateTraderState/ix.ts
const buildUpdateTraderStateIx = (params) => {
	validate$4(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateWritableAccount(params.traderAccount),
			generateReadonlyAccount(params.perpAssetMap),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer)
		],
		data: DISCRIMINANTS.UPDATE_TRADER_STATE
	};
};
const validate$4 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index accounts are required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer accounts are required");
};

//#endregion
//#region src/core/ixBuilders/WithdrawFunds/codec.ts
const getWithdrawFundsEncoder = () => getHiddenPrefixEncoder(getU64Encoder(), [getConstantEncoder(DISCRIMINANTS.WITHDRAW_FUNDS)]);
const getWithdrawFundsDecoder = () => getHiddenPrefixDecoder(getU64Decoder(), [getConstantDecoder(DISCRIMINANTS.WITHDRAW_FUNDS)]);
const getWithdrawFundsCodec = () => combineCodec(getWithdrawFundsEncoder(), getWithdrawFundsDecoder());

//#endregion
//#region src/core/ixBuilders/WithdrawFunds/ix.ts
const buildWithdrawFundsIx = (params) => {
	validate$3(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	const data = getWithdrawFundsEncoder().encode(params.amount);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.trader),
			generateWritableAccount(params.traderAccount),
			generateWritableAccount(params.perpAssetMap),
			generateWritableAccount(params.globalVault),
			generateWritableAccount(params.destinationTokenAccount),
			generateReadonlyAccount(SPL_TOKEN_PROGRAM_ADDRESS),
			...generateArenaAccounts(params.globalTraderIndex),
			...generateArenaAccounts(params.activeTraderBuffer),
			generateWritableAccount(params.withdrawQueue)
		],
		data
	};
};
const validate$3 = (params) => {
	if (!params.trader) throw new Error("Trader wallet is required");
	if (!params.traderAccount) throw new Error("Trader account is required");
	if (!params.mint) throw new Error("Mint address is required");
	if (!params.perpAssetMap) throw new Error("Perp asset map is required");
	if (!params.destinationTokenAccount) throw new Error("Destination token account is required");
	if (!params.globalVault) throw new Error("Global vault address is required");
	if (!params.withdrawQueue) throw new Error("Withdraw queue is required");
	if (!params.activeTraderBuffer || params.activeTraderBuffer.length === 0) throw new Error("Active trader buffer array is required and must not be empty");
	if (!params.globalTraderIndex || params.globalTraderIndex.length === 0) throw new Error("Global trader index array is required and must not be empty");
	if (params.amount === void 0 || params.amount === null) throw new Error("Amount is required");
	if (params.amount <= 0n) throw new Error("Amount must be greater than 0");
};

//#endregion
//#region src/core/permissionInstructions.ts
const TRADER_ONBOARDING_PERMISSION = 1n << 4n;
const TRADER_MANAGEMENT_PERMISSION = 1n << 7n;
const getCreatePermissionEncoder = () => getConstantEncoder(DISCRIMINANTS.CREATE_PERMISSION);
const buildCreatePermissionIx = (params) => {
	const { programAddress, logAuthorityAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableSignerAccount(params.payer),
			generateWritableAccount(params.permissionPda),
			generateReadonlyAccount(params.permissionAuthority),
			generateReadonlyAccount(params.delegatedKey),
			generateReadonlyAccount(SYSTEM_PROGRAM_ADDRESS)
		],
		data: getCreatePermissionEncoder().encode(void 0)
	};
};
const getSetPermissionParamsEncoder = () => getStructEncoder([
	["permission", getU64Encoder()],
	["expiresAtTimestamp", getOptionToNullEncoder(getI64Encoder())],
	["allowedSignerActions", getOptionToNullEncoder(getI64Encoder())]
]);
const getSetPermissionParamsDecoder = () => getStructDecoder([
	["permission", getU64Decoder()],
	["expiresAtTimestamp", getOptionToNullDecoder(getI64Decoder())],
	["allowedSignerActions", getOptionToNullDecoder(getI64Decoder())]
]);
const getSetPermissionParamsCodec = () => combineCodec(getSetPermissionParamsEncoder(), getSetPermissionParamsDecoder());
const getSetPermissionInstructionEncoder = () => getHiddenPrefixEncoder(getSetPermissionParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.SET_PERMISSION)]);
const getSetPermissionInstructionDecoder = () => getHiddenPrefixDecoder(getSetPermissionParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.SET_PERMISSION)]);
const getSetPermissionInstructionCodec = () => combineCodec(getSetPermissionInstructionEncoder(), getSetPermissionInstructionDecoder());
const getSetPermissionDelegatedInstructionEncoder = () => getHiddenPrefixEncoder(getSetPermissionParamsEncoder(), [getConstantEncoder(DISCRIMINANTS.SET_PERMISSION_DELEGATED)]);
const getSetPermissionDelegatedInstructionDecoder = () => getHiddenPrefixDecoder(getSetPermissionParamsDecoder(), [getConstantDecoder(DISCRIMINANTS.SET_PERMISSION_DELEGATED)]);
const getSetPermissionDelegatedInstructionCodec = () => combineCodec(getSetPermissionDelegatedInstructionEncoder(), getSetPermissionDelegatedInstructionDecoder());
const buildSetPermissionIx = (params) => {
	const { programAddress, logAuthorityAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateWritableAccount(params.permissionPda),
			generateReadonlySignerAccount(params.permissionAuthority),
			generateReadonlyAccount(params.delegatedKey)
		],
		data: getSetPermissionInstructionEncoder().encode({
			permission: params.permission,
			expiresAtTimestamp: params.expiresAtTimestamp,
			allowedSignerActions: params.allowedSignerActions
		})
	};
};
const buildSetPermissionDelegatedIx = (params) => {
	validateSetPermissionDelegated(params);
	const { programAddress, logAuthorityAddress, globalConfigurationAddress } = getPhoenixInstructionAddresses(params);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(programAddress),
			generateReadonlyAccount(logAuthorityAddress),
			generateReadonlyAccount(globalConfigurationAddress),
			generateReadonlySignerAccount(params.authority),
			generateWritableAccount(params.authorityPermissionAccount),
			generateWritableAccount(params.targetPermissionAccount),
			generateReadonlyAccount(params.permissionAuthority),
			generateReadonlyAccount(params.delegatedKey)
		],
		data: getSetPermissionDelegatedInstructionEncoder().encode({
			permission: params.permission,
			expiresAtTimestamp: null,
			allowedSignerActions: params.allowedSignerActions
		})
	};
};
const validateSetPermissionDelegated = (params) => {
	if (params.permission === 0n) throw new Error("Permission must contain at least one bit");
	if (params.allowedSignerActions !== null && params.allowedSignerActions <= 0n) throw new Error("Allowed signer actions must be positive or null");
};

//#endregion
//#region src/primitives/OrderPacket/types.ts
/**
* Order flags for specifying order behavior
*/
let OrderFlags = /* @__PURE__ */ function(OrderFlags) {
	/** No special flags */
	OrderFlags[OrderFlags["None"] = 0] = "None";
	/** Stop-loss direction bit for TP/SL trigger-origin orders */
	OrderFlags[OrderFlags["IsStopLossDirection"] = 16] = "IsStopLossDirection";
	/** Conditional trigger-origin order bit */
	OrderFlags[OrderFlags["IsConditionalOrder"] = 32] = "IsConditionalOrder";
	/** TP/SL trigger-origin order bit */
	OrderFlags[OrderFlags["IsStopLoss"] = 64] = "IsStopLoss";
	/** Reduce only flag - order can only reduce existing position */
	OrderFlags[OrderFlags["ReduceOnly"] = 128] = "ReduceOnly";
	return OrderFlags;
}({});
/**
* Self-trade behavior for orders that can match against existing orders
*/
let SelfTradeBehavior = /* @__PURE__ */ function(SelfTradeBehavior) {
	/** Abort the new order if it would self-trade */
	SelfTradeBehavior[SelfTradeBehavior["Abort"] = 0] = "Abort";
	/** Cancel the existing order and provide the new order */
	SelfTradeBehavior[SelfTradeBehavior["CancelProvide"] = 1] = "CancelProvide";
	/** Decrement the existing order and provide the new order */
	SelfTradeBehavior[SelfTradeBehavior["DecrementTake"] = 2] = "DecrementTake";
	return SelfTradeBehavior;
}({});

//#endregion
//#region src/primitives/OrderPacket/codec.ts
const getOrderFlagsDecoder = () => {
	const u8Decoder = getU8Decoder();
	return {
		...u8Decoder,
		decode: (bytes, offset = 0) => u8Decoder.decode(bytes, offset)
	};
};
const getOrderFlagsEncoder = () => {
	const u8Encoder = getU8Encoder();
	return {
		...u8Encoder,
		encode: (value) => u8Encoder.encode(value)
	};
};
const getSelfTradeBehaviorDecoder = () => getEnumDecoder(SelfTradeBehavior);
const getSelfTradeBehaviorEncoder = () => getEnumEncoder(SelfTradeBehavior);
const getPostOnlyOrderPacketDecoder = () => getStructDecoder([
	["side", getSideDecoder()],
	["priceInTicks", getTicksDecoder()],
	["numBaseLots", getBaseLotsDecoder()],
	["clientOrderId", getU128Decoder()],
	["slide", getBooleanDecoder()],
	["lastValidSlot", getOptionToNullDecoder(getU64Decoder())],
	["orderFlags", getOrderFlagsDecoder()],
	["cancelExisting", getBooleanDecoder()]
]);
const getPostOnlyOrderPacketEncoder = () => getStructEncoder([
	["side", getSideEncoder()],
	["priceInTicks", getTicksEncoder()],
	["numBaseLots", getBaseLotsEncoder()],
	["clientOrderId", getU128Encoder()],
	["slide", getBooleanEncoder()],
	["lastValidSlot", getOptionToNullEncoder(getU64Encoder())],
	["orderFlags", getOrderFlagsEncoder()],
	["cancelExisting", getBooleanEncoder()]
]);
const getLimitOrderPacketDecoder = () => getStructDecoder([
	["side", getSideDecoder()],
	["priceInTicks", getTicksDecoder()],
	["numBaseLots", getBaseLotsDecoder()],
	["selfTradeBehavior", getSelfTradeBehaviorDecoder()],
	["matchLimit", getOptionToNullDecoder(getU64Decoder())],
	["clientOrderId", getU128Decoder()],
	["lastValidSlot", getOptionToNullDecoder(getU64Decoder())],
	["orderFlags", getOrderFlagsDecoder()],
	["cancelExisting", getBooleanDecoder()]
]);
const getLimitOrderPacketEncoder = () => getStructEncoder([
	["side", getSideEncoder()],
	["priceInTicks", getTicksEncoder()],
	["numBaseLots", getBaseLotsEncoder()],
	["selfTradeBehavior", getSelfTradeBehaviorEncoder()],
	["matchLimit", getOptionToNullEncoder(getU64Encoder())],
	["clientOrderId", getU128Encoder()],
	["lastValidSlot", getOptionToNullEncoder(getU64Encoder())],
	["orderFlags", getOrderFlagsEncoder()],
	["cancelExisting", getBooleanEncoder()]
]);
const getImmediateOrCancelOrderPacketDecoder = () => getStructDecoder([
	["side", getSideDecoder()],
	["priceInTicks", getOptionToNullDecoder(getTicksDecoder())],
	["numBaseLots", getBaseLotsDecoder()],
	["numQuoteLots", getOptionToNullDecoder(getQuoteLotsDecoder())],
	["minBaseLotsToFill", getBaseLotsDecoder()],
	["minQuoteLotsToFill", getQuoteLotsDecoder()],
	["selfTradeBehavior", getSelfTradeBehaviorDecoder()],
	["matchLimit", getOptionToNullDecoder(getU64Decoder())],
	["clientOrderId", getU128Decoder()],
	["lastValidSlot", getOptionToNullDecoder(getU64Decoder())],
	["orderFlags", getOrderFlagsDecoder()],
	["cancelExisting", getBooleanDecoder()]
]);
const getImmediateOrCancelOrderPacketEncoder = () => getStructEncoder([
	["side", getSideEncoder()],
	["priceInTicks", getOptionToNullEncoder(getTicksEncoder())],
	["numBaseLots", getBaseLotsEncoder()],
	["numQuoteLots", getOptionToNullEncoder(getQuoteLotsEncoder())],
	["minBaseLotsToFill", getBaseLotsEncoder()],
	["minQuoteLotsToFill", getQuoteLotsEncoder()],
	["selfTradeBehavior", getSelfTradeBehaviorEncoder()],
	["matchLimit", getOptionToNullEncoder(getU64Encoder())],
	["clientOrderId", getU128Encoder()],
	["lastValidSlot", getOptionToNullEncoder(getU64Encoder())],
	["orderFlags", getOrderFlagsEncoder()],
	["cancelExisting", getBooleanEncoder()]
]);
const getCondensedOrderDecoder = () => getStructDecoder([
	["priceInTicks", getU64Decoder()],
	["sizeInBaseLots", getU64Decoder()],
	["lastValidSlot", getOptionToNullDecoder(getU64Decoder())]
]);
const getCondensedOrderEncoder = () => getStructEncoder([
	["priceInTicks", getU64Encoder()],
	["sizeInBaseLots", getU64Encoder()],
	["lastValidSlot", getOptionToNullEncoder(getU64Encoder())]
]);
const getMultipleOrderPacketDecoder = () => getStructDecoder([
	["bids", getArrayDecoder(getCondensedOrderDecoder())],
	["asks", getArrayDecoder(getCondensedOrderDecoder())],
	["clientOrderId", getOptionToNullDecoder(getU128Decoder())],
	["slide", getBooleanDecoder()]
]);
const getMultipleOrderPacketEncoder = () => getStructEncoder([
	["bids", getArrayEncoder(getCondensedOrderEncoder())],
	["asks", getArrayEncoder(getCondensedOrderEncoder())],
	["clientOrderId", getOptionToNullEncoder(getU128Encoder())],
	["slide", getBooleanEncoder()]
]);

//#endregion
//#region src/accounts/internal.ts
const MAX_NUMBER_OF_PERP_ASSETS = 1024;
const ORDERBOOK_CAPACITY = 8192;
const CONDITIONAL_ORDER_BITS_LEN = 24;
const TRADER_POSITION_ENTRY_ASSET_INDEX_BOUND = 4278190080n;
const TRADER_POSITION_ENTRY_ASSET_INDEX_MASK = 4294967295n;
const getFixedArrayDecoder = (getItemDecoder, length) => {
	const itemDecoder = getItemDecoder();
	return createDecoder({ read: (bytes, offset) => {
		const items = [];
		let currentOffset = offset;
		for (let i = 0; i < length; i++) {
			const [item, nextOffset] = itemDecoder.read(bytes, currentOffset);
			items.push(item);
			currentOffset = nextOffset;
		}
		return [items, currentOffset];
	} });
};
const getOptionalConditionalOrderIndexDecoder = () => transformDecoder(getU8Decoder(), (value) => value === 0 ? null : value);
const getOptionalNonZeroU32Decoder = () => transformDecoder(getU32Decoder(), (value) => value === 0 ? null : value);
const getU32AsBigIntDecoder = () => transformDecoder(getU32Decoder(), (value) => BigInt(value));
const getSignedI56Decoder = () => createDecoder({ read: (bytes, offset) => {
	let value = 0n;
	for (let i = 0; i < 7; i++) value |= BigInt(bytes[offset + i] ?? 0) << 8n * BigInt(i);
	if ((bytes[offset + 6] ?? 0) & 128) value |= -1n << 56n;
	return [value, offset + 7];
} });
const hasFlag = (flags, flag) => (Number(flags) & Number(flag)) !== 0;
const decodeConditionalOrderBits = (bytes) => {
	const occupied = [];
	for (let byteIndex = 0; byteIndex < bytes.length; byteIndex++) {
		const value = bytes[byteIndex] ?? 0;
		for (let bit = 0; bit < 8; bit++) {
			if ((value & 1 << bit) === 0) continue;
			const index = byteIndex * 8 + bit;
			if (index >= 1 && index <= 191) occupied.push(index);
		}
	}
	return occupied;
};
const readU32LE = (bytes, offset) => (bytes[offset] ?? 0) | (bytes[offset + 1] ?? 0) << 8 | (bytes[offset + 2] ?? 0) << 16 | (bytes[offset + 3] ?? 0) << 24;
const calculateNodeStrideFromKeyStart = (bytes, keyStart, getKeyDecoder, getValueDecoder) => {
	const keyDecoder = getKeyDecoder();
	const valueDecoder = getValueDecoder();
	const [, afterKey] = keyDecoder.read(bytes, keyStart);
	const [, afterValue] = valueDecoder.read(bytes, afterKey);
	return afterValue;
};
const getSequenceNumberDecoder = () => getStructDecoder([["sequenceNumber", getU64Decoder()], ["lastUpdateSlot", getU64Decoder()]]);
const getAuthoritySetDecoder = () => getStructDecoder([
	["rootAuthority", getAuthorityDecoder()],
	["riskAuthority", getAuthorityDecoder()],
	["marketAuthority", getAuthorityDecoder()],
	["oracleAuthority", getAuthorityDecoder()],
	["reservedAuthority", getAuthorityDecoder()],
	["adlAuthority", getAuthorityDecoder()],
	["cancelAuthority", getAuthorityDecoder()],
	["backstopAuthority", getAuthorityDecoder()]
]);
const getStaticOrderedListMapEntriesDecoder = (getKeyDecoder, getValueDecoder, options) => {
	const { maxSize } = options;
	return createDecoder({ read: (bytes, offset) => {
		const head = readU32LE(bytes, offset);
		const size = Number(getU64Decoder().read(bytes, offset + 16)[0]);
		const nodesBase = offset + 16 + 16;
		const nodeStrideBytes = calculateNodeStrideFromKeyStart(bytes, nodesBase + 8, getKeyDecoder, getValueDecoder) - nodesBase;
		const consumed = 32 + nodeStrideBytes * maxSize;
		const keyDecoder = getKeyDecoder();
		const valueDecoder = getValueDecoder();
		const entries = [];
		let current = head >>> 0;
		for (let remaining = size; remaining > 0 && current !== 0; remaining--) {
			if (current > maxSize) throw new Error(`StaticOrderedListMap node pointer ${current} exceeds capacity ${maxSize}`);
			const nodeStart = nodesBase + (current - 1) * nodeStrideBytes;
			const [key, afterKey] = keyDecoder.read(bytes, nodeStart + 8);
			const [value] = valueDecoder.read(bytes, afterKey);
			entries.push({
				key,
				value
			});
			current = readU32LE(bytes, nodeStart + 4);
		}
		if (entries.length !== size) throw new Error(`StaticOrderedListMap decoded ${entries.length} entries, expected ${size}`);
		return [entries, offset + consumed];
	} });
};
const getCircBufDecoder = (getElementDecoder, capacity) => {
	const elementDecoder = getElementDecoder();
	return createDecoder({ read: (bytes, offset) => {
		const ptr = readU32LE(bytes, offset);
		const len = readU32LE(bytes, offset + 4);
		const [, sampleEnd] = elementDecoder.read(bytes, offset + 8);
		const elementSize = sampleEnd - (offset + 8);
		const bufferOffset = offset + 8;
		const raw = [];
		let currentOffset = bufferOffset;
		for (let i = 0; i < capacity; i++) {
			const [element] = elementDecoder.read(bytes, currentOffset);
			raw.push(element);
			currentOffset += elementSize;
		}
		const ordered = [];
		for (let i = 0; i < len; i++) ordered.push(raw[(ptr + i) % capacity]);
		return [ordered, bufferOffset + capacity * elementSize];
	} });
};
const getTraderStateDecoder = () => transformDecoder(getStructDecoder([
	["quoteLotCollateral", getSignedQuoteLotsDecoder()],
	["flags", getU32Decoder()],
	["_padding", getU8Decoder()],
	["globalPositionSequenceNumber", getU8Decoder()],
	["makerFeeOverrideMultiplier", getI8Decoder()],
	["takerFeeOverrideMultiplier", getI8Decoder()]
]), ({ _padding, ...state }) => state);
const getTraderPositionDecoder = () => getStructDecoder([
	["baseLotPosition", getSignedBaseLotsDecoder()],
	["virtualQuoteLotPosition", getSignedQuoteLotsDecoder()],
	["cumulativeFundingSnapshot", getI64Decoder()],
	["positionSequenceNumber", getU8Decoder()],
	["accumulatedFundingForActivePosition", getSignedI56Decoder()]
]);
const getTraderPositionEntriesDecoder = () => transformDecoder(getStructDecoder([
	["len", getU64Decoder()],
	["capacity", getU64Decoder()],
	["data", getBytesDecoder()]
]), (shortMap) => {
	const entries = [];
	const assetIdDecoder = getU64Decoder();
	const positionDecoder = getTraderPositionDecoder();
	let offset = 0;
	const buffer = new Uint8Array(shortMap.data.buffer, shortMap.data.byteOffset, shortMap.data.byteLength);
	for (let i = 0; i < Number(shortMap.len); i++) {
		const [assetId, afterAssetId] = assetIdDecoder.read(buffer, offset);
		const [value, afterValue] = positionDecoder.read(buffer, afterAssetId);
		const assetIndex = assetId & TRADER_POSITION_ENTRY_ASSET_INDEX_MASK;
		if (assetIndex < TRADER_POSITION_ENTRY_ASSET_INDEX_BOUND) entries.push({
			key: assetIndex,
			value
		});
		offset = afterValue;
	}
	return {
		len: BigInt(entries.length),
		capacity: shortMap.capacity,
		entries
	};
});
const getTicksAtSlotDecoder = () => getStructDecoder([["slot", getU64Decoder()], ["ticks", getTicksDecoder()]]);
const getOracleDataDecoder = () => transformDecoder(getStructDecoder([
	["oraclePubkey", getAuthorityDecoder()],
	["divergenceScore", getU8Decoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 7)]
]), ({ _padding, ...data }) => data);
const getOracleParametersDecoder = () => transformDecoder(getStructDecoder([
	["oracleDivergenceRadius", getU16Decoder()],
	["minOracleResponses", getU8Decoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 5)]
]), ({ _padding, ...parameters }) => parameters);
const getBookPriceComponentDecoder = () => getStructDecoder([
	["clampedBookMidPrice", getTicksAtSlotDecoder()],
	["weight", getU64Decoder()],
	["staleThreshold", getU64Decoder()],
	["bookPriceRadius", getU64Decoder()],
	["lastBestBid", getTicksAtSlotDecoder()],
	["lastBestAsk", getTicksAtSlotDecoder()],
	["lastTradePrice", getTicksAtSlotDecoder()]
]);
const getPerpPriceComponentDecoder = () => getStructDecoder([
	["lastExchangePerpPrice", getFixedArrayDecoder(getTicksAtSlotDecoder, 5)],
	["weight", getU64Decoder()],
	["staleThreshold", getU64Decoder()]
]);
const getSpotPriceComponentDecoder = () => getStructDecoder([
	["lastExchangeSpotPrice", getFixedArrayDecoder(getTicksAtSlotDecoder, 5)],
	["weight", getU64Decoder()],
	["staleThreshold", getU64Decoder()],
	["slot", getU64Decoder()],
	["midSpotDiffEmaTicks", getI64Decoder()],
	["midSpotDiffEmaTicksDust", getI64Decoder()],
	["emaPeriodSlots", getU64Decoder()],
	["emaDiffRadius", getU64Decoder()]
]);
const getMarkPriceDecoder = () => getStructDecoder([
	["price", getTicksAtSlotDecoder()],
	["spotPriceComponent", getSpotPriceComponentDecoder()],
	["perpPriceComponent", getPerpPriceComponentDecoder()],
	["bookPriceComponent", getBookPriceComponentDecoder()],
	["riskActionPriceValidityRules", getFixedArrayDecoder(getU8Decoder, 256)],
	["oracleData", getFixedArrayDecoder(getOracleDataDecoder, 5)],
	["oracleParameters", getOracleParametersDecoder()],
	["markPriceLastValidatedSlot", getFixedArrayDecoder(getU64Decoder, 4)],
	["oracleLastUpdatedTimestamps", getFixedArrayDecoder(getU64Decoder, 5)]
]);
const getPriceComponentDecoder = () => getStructDecoder([["priceSequenceNumber", getSequenceNumberDecoder()], ["markPrice", getMarkPriceDecoder()]]);
const getStaticMarketParamsDecoder = () => transformDecoder(getStructDecoder([
	["marketAccount", getMarketAddressDecoder()],
	["tickSize", getU64Decoder()],
	["assetIdLowerBytes", getU16Decoder()],
	["baseLotDecimals", getI8Decoder()],
	["_padding0", getU8Decoder()],
	["assetIdUpperBytes", getU16Decoder()],
	["_padding1", getFixedArrayDecoder(getU8Decoder, 2)]
]), ({ assetIdLowerBytes, assetIdUpperBytes, _padding0, _padding1, marketAccount, tickSize, baseLotDecimals }) => ({
	marketAccount,
	tickSize,
	assetId: assetIdLowerBytes + (assetIdUpperBytes << 16),
	baseLotDecimals
}));
const getLeverageTierDecoder = () => getStructDecoder([
	["upperBoundSize", getBaseLotsDecoder()],
	["maxLeverage", getU64Decoder()],
	["limitOrderRiskFactor", getU64Decoder()]
]);
const getTransferFeeTierDecoder = () => transformDecoder(getStructDecoder([
	["positionSizeLimit", getBaseLotsDecoder()],
	["feeRate", getU16Decoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 6)]
]), ({ _padding, ...tier }) => tier);
const getRiskParamsDecoder = () => transformDecoder(getStructDecoder([
	["leverageTiers", getFixedArrayDecoder(getLeverageTierDecoder, 4)],
	["upnlRiskFactor", getU64Decoder()],
	["maxLiquidationSize", getBaseLotsDecoder()],
	["transferFeeTiers", getFixedArrayDecoder(getTransferFeeTierDecoder, 4)],
	["riskFactors", getFixedArrayDecoder(getU16Decoder, 3)],
	["cancelOrderRiskFactor", getU16Decoder()],
	["upnlRiskFactorForWithdrawals", getU64Decoder()],
	["isolatedOnly", getU8Decoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 7)]
]), ({ _padding, ...params }) => params);
const getFundingAccumulatorDecoder = () => transformDecoder(getStructDecoder([
	["acc", getI128Decoder()],
	["lastDiff", getI128Decoder()],
	["cumulativeFundingRate", getI64Decoder()],
	["startIntervalTimestamp", getU64Decoder()],
	["lastFundingUpdateTimestamp", getU64Decoder()],
	["fundingIntervalSeconds", getU64Decoder()],
	["fundingPeriodSeconds", getU64Decoder()],
	["maxFundingRate", getI64Decoder()],
	["flags", getU8Decoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 15)]
]), ({ flags, _padding, ...accumulator }) => accumulator);
const getOpenInterestParamsDecoder = () => getStructDecoder([["openInterest", getBaseLotsDecoder()], ["openInterestCap", getBaseLotsDecoder()]]);
const ASSET_FLAG_COMMODITY = 1;
const ASSET_FLAG_COMMODITIES_REOPEN = 2;
const ASSET_FLAG_COMMODITIES_AFTER_HOURS = 4;
const getAssetFlagsDecoder = () => transformDecoder(getU8Decoder(), (bits) => ({
	bits,
	isCommodity: (bits & ASSET_FLAG_COMMODITY) !== 0,
	isCommoditiesReopen: (bits & ASSET_FLAG_COMMODITIES_REOPEN) !== 0,
	isCommoditiesAfterHours: (bits & ASSET_FLAG_COMMODITIES_AFTER_HOURS) !== 0
}));
const getOptionalTicksDecoder = () => transformDecoder(getTicksDecoder(), (value) => value === 0n ? null : value);
const getPerpAssetMetadataInternalDecoder = () => transformDecoder(getStructDecoder([
	["oraclePrice", getPriceComponentDecoder()],
	["_padding0", getFixedArrayDecoder(getU64Decoder, 2)],
	["staticMarketParams", getStaticMarketParamsDecoder()],
	["_padding1", getFixedArrayDecoder(getU64Decoder, 8)],
	["riskParams", getRiskParamsDecoder()],
	["_padding2", getFixedArrayDecoder(getU64Decoder, 8)],
	["fundingAccumulator", getFundingAccumulatorDecoder()],
	["_padding3", getFixedArrayDecoder(getU64Decoder, 6)],
	["openInterestParams", getOpenInterestParamsDecoder()],
	["finalizedMarkPrice", getU64Decoder()],
	["shortMapMetadata", transformDecoder(getStructDecoder([
		["indexNum", getU16Decoder()],
		["isTombstoned", getU8Decoder()],
		["_padding", getFixedArrayDecoder(getU8Decoder, 5)]
	]), ({ _padding, ...metadata }) => metadata)],
	["assetFlags", getAssetFlagsDecoder()],
	["_paddingFlags", getFixedArrayDecoder(getU8Decoder, 7)],
	["commoditiesAfterHoursRadius", getTicksDecoder()],
	["lastKnownIndexPrice", getOptionalTicksDecoder()],
	["lastIndexExpiryTimestamp", getU64Decoder()],
	["commoditiesAfterHoursRadiusBps", getU16Decoder()],
	["_padding4a", getFixedArrayDecoder(getU8Decoder, 6)],
	["_padding4", getFixedArrayDecoder(getU64Decoder, 9)]
]), ({ _padding0, _padding1, _padding2, _padding3, _padding4a, finalizedMarkPrice, _padding4, _paddingFlags, ...metadata }) => metadata);
const getPerpAssetMapMetadataEntriesDecoder = () => transformDecoder(getStructDecoder([
	["slotsUsed", getU32Decoder()],
	["tombstones", getU32Decoder()],
	["capacity", getU64Decoder()],
	["data", getFixedArrayDecoder(() => getStructDecoder([["key", getSymbolDecoder()], ["value", getPerpAssetMetadataInternalDecoder()]]), MAX_NUMBER_OF_PERP_ASSETS)]
]), (raw) => {
	const entries = raw.data.slice(0, raw.slotsUsed).filter((entry) => entry.value.shortMapMetadata.isTombstoned === 0).map((entry) => ({
		key: entry.key,
		value: (() => {
			const { shortMapMetadata, ...metadata } = entry.value;
			return metadata;
		})()
	}));
	return {
		len: BigInt(entries.length),
		capacity: raw.capacity,
		entries
	};
});
const getTickRegionDecoder = () => getStructDecoder([
	["startOffset", getTicksDecoder()],
	["endOffset", getTicksDecoder()],
	["density", getU32AsBigIntDecoder()],
	["topLevelHiddenTakeSize", getU32AsBigIntDecoder()],
	["totalSize", getBaseLotsDecoder()],
	["filledSize", transformDecoder(getU32Decoder(), (v) => BigInt(v))],
	["hiddenFilledSize", transformDecoder(getU32Decoder(), (v) => BigInt(v))],
	["lifespan", getU64Decoder()]
]);
const getSplineDecoder = () => transformDecoder(getStructDecoder([
	["trader", getTraderAddressDecoder()],
	["isActive", getBooleanDecoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 7)],
	["midPrice", getTicksDecoder()],
	["sequenceNumber", getSequenceNumberDecoder()],
	["userUpdateSlot", getU64Decoder()],
	["bidOffset", getTicksDecoder()],
	["askOffset", getTicksDecoder()],
	["bidFilledAmount", getBaseLotsDecoder()],
	["askFilledAmount", getBaseLotsDecoder()],
	["bidNumRegions", getU64Decoder()],
	["askNumRegions", getU64Decoder()],
	["bidRegions", getFixedArrayDecoder(getTickRegionDecoder, 10)],
	["askRegions", getFixedArrayDecoder(getTickRegionDecoder, 10)],
	["userPriceSequenceNumber", getU64Decoder()],
	["userParameterSequenceNumber", getU64Decoder()],
	["flags", getU32Decoder()],
	["leverageDecreaseInBps", getU32AsBigIntDecoder()],
	["maxPositionSizeLong", transformDecoder(getU32Decoder(), (v) => BigInt(v))],
	["maxPositionSizeShort", transformDecoder(getU32Decoder(), (v) => BigInt(v))],
	["_padding2", getFixedArrayDecoder(getU64Decoder, 28)]
]), ({ _padding, _padding2, flags, ...spline }) => ({
	...spline,
	flags,
	hasMaxPositionSize: (flags & 1) !== 0
}));
const getOrderFillDecoder = () => getStructDecoder([["price", getTicksDecoder()], ["quantity", getSignedBaseLotsDecoder()]]);
const getTradeEventDecoder = () => getStructDecoder([
	["slot", getU64Decoder()],
	["timestamp", getI64Decoder()],
	["tradeSequenceNumber", getU64Decoder()],
	["prevTradeSequenceNumberSlot", getU64Decoder()],
	["makerFill", getOrderFillDecoder()],
	["maker", getTraderAddressDecoder()]
]);
const getTraderPositionIdDecoder = () => getStructDecoder([["traderId", getOptionalNonZeroU32Decoder()], ["assetId", getU32Decoder()]]);
const getOrderbookRestingOrderDecoder = () => transformDecoder(getStructDecoder([
	["traderPositionId", getTraderPositionIdDecoder()],
	["initialTradeSize", getBaseLotsDecoder()],
	["numBaseLotsRemaining", getBaseLotsDecoder()],
	["orderFlags", getOrderFlagsDecoder()],
	["optionalConditionalOrderIndex", getOptionalConditionalOrderIndexDecoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 2)],
	["expirationOffset", getOptionalNonZeroU32Decoder()],
	["initialSlot", getU64Decoder()],
	["prevNode", getOptionalNonZeroU32Decoder()],
	["nextNode", getOptionalNonZeroU32Decoder()]
]), ({ _padding, expirationOffset, orderFlags, initialSlot, ...order }) => ({
	...order,
	orderFlags,
	expirationOffset,
	initialSlot,
	lastValidSlot: expirationOffset === null ? null : initialSlot + BigInt(expirationOffset),
	reduceOnly: hasFlag(orderFlags, OrderFlags.ReduceOnly),
	isStopLoss: hasFlag(orderFlags, OrderFlags.IsStopLoss),
	isStopLossDirection: hasFlag(orderFlags, OrderFlags.IsStopLossDirection),
	isConditionalOrder: hasFlag(orderFlags, OrderFlags.IsConditionalOrder)
}));
const getOrderbookHeaderDecoder$1 = () => transformDecoder(getStructDecoder([
	["marketStatus", getU8Decoder()],
	["baseLotsDecimals", getI8Decoder()],
	["_padding0", getFixedArrayDecoder(getU8Decoder, 6)],
	["sequenceNumber", getSequenceNumberDecoder()],
	["assetId", getU32Decoder()],
	["_assetIdPadding", getFixedArrayDecoder(getU8Decoder, 4)],
	["assetSymbol", getSymbolDecoder()],
	["tickSizeInQuoteLotsPerBaseLot", getU64Decoder()],
	["orderSequenceNumber", getSequenceNumberDecoder()],
	["tradeSequenceNumber", getSequenceNumberDecoder()],
	["defaultTakerFeeMicro", getU32Decoder()],
	["defaultMakerFeeMicro", getI32Decoder()],
	["totalMakerQuoteLotFees", getSignedQuoteLotsDecoder()],
	["totalTakerQuoteLotFees", getQuoteLotsDecoder()],
	["_padding1", getFixedArrayDecoder(getU64Decoder, 32)],
	["tradeList", getCircBufDecoder(getTradeEventDecoder, 64)]
]), ({ _padding0, _assetIdPadding, _padding1, ...header }) => header);
const getOccupiedConditionalOrderIndices = (conditionalOrderBits) => decodeConditionalOrderBits(conditionalOrderBits);

//#endregion
//#region src/accounts/ConditionalOrderCollection/codec.ts
const CONDITIONAL_ORDER_SIZE = 112;
const MAX_CONDITIONAL_ORDER_CAPACITY = 192;
const getConditionalOrderTriggerDecoder = () => createDecoder({
	fixedSize: 24,
	read: (bytes, offset) => {
		const ticksDecoder = getTicksDecoder();
		const u8Decoder = getU8Decoder();
		let currentOffset = offset;
		const [triggerPrice, afterTriggerPrice] = ticksDecoder.read(bytes, currentOffset);
		currentOffset = afterTriggerPrice;
		const [executionPrice, afterExecutionPrice] = ticksDecoder.read(bytes, currentOffset);
		currentOffset = afterExecutionPrice;
		const [positionSequenceNumber, afterPositionSequenceNumber] = u8Decoder.read(bytes, currentOffset);
		currentOffset = afterPositionSequenceNumber;
		const [flags, afterFlags] = u8Decoder.read(bytes, currentOffset);
		currentOffset = afterFlags + 6;
		return [{
			triggerPrice,
			executionPrice,
			positionSequenceNumber,
			isActive: (flags & 1) !== 0,
			executionDirection: (flags & 2) !== 0 ? Direction.GreaterThan : Direction.LessThan,
			tradeSide: (flags & 4) !== 0 ? Side.Bid : Side.Ask,
			orderKind: (flags & 8) !== 0 ? StopLossOrderKind.Limit : StopLossOrderKind.IOC
		}, currentOffset];
	}
});
const getConditionalOrderDecoder = () => createDecoder({
	fixedSize: CONDITIONAL_ORDER_SIZE,
	read: (bytes, offset) => {
		const u64Decoder = getU64Decoder();
		const u32Decoder = getU32Decoder();
		const u8Decoder = getU8Decoder();
		const baseLotsDecoder = getBaseLotsDecoder();
		const fifoOrderIdDecoder = getFIFOOrderIdDecoder();
		const triggerDecoder = getConditionalOrderTriggerDecoder();
		let currentOffset = offset;
		const [sequenceNumber, afterSequenceNumber] = u64Decoder.read(bytes, currentOffset);
		currentOffset = afterSequenceNumber;
		const [rawOrderId, afterOrderId] = fifoOrderIdDecoder.read(bytes, currentOffset);
		currentOffset = afterOrderId;
		const [maxSize, afterMaxSize] = baseLotsDecoder.read(bytes, currentOffset);
		currentOffset = afterMaxSize;
		const [fillableSize, afterFillableSize] = baseLotsDecoder.read(bytes, currentOffset);
		currentOffset = afterFillableSize;
		const [filledSize, afterFilledSize] = baseLotsDecoder.read(bytes, currentOffset);
		currentOffset = afterFilledSize;
		const [slot, afterSlot] = u64Decoder.read(bytes, currentOffset);
		currentOffset = afterSlot;
		const [assetId, afterAssetId] = u32Decoder.read(bytes, currentOffset);
		currentOffset = afterAssetId;
		const [flags, afterFlags] = u8Decoder.read(bytes, currentOffset);
		currentOffset = afterFlags;
		const [percent, afterPercent] = u8Decoder.read(bytes, currentOffset);
		currentOffset = afterPercent + 2;
		const [greaterTriggerOrder, afterGreaterTriggerOrder] = triggerDecoder.read(bytes, currentOffset);
		currentOffset = afterGreaterTriggerOrder;
		const [lessTriggerOrder, afterLessTriggerOrder] = triggerDecoder.read(bytes, currentOffset);
		currentOffset = afterLessTriggerOrder;
		return [{
			sequenceNumber,
			orderId: rawOrderId.priceInTicks === 0n && rawOrderId.orderSequenceNumber === 0n ? null : rawOrderId,
			maxSize,
			fillableSize,
			filledSize,
			slot,
			assetId,
			usePercent: (flags & 1) !== 0,
			percent,
			greaterTriggerOrder,
			lessTriggerOrder,
			isActive: greaterTriggerOrder.isActive || lessTriggerOrder.isActive
		}, currentOffset];
	}
});
const getConditionalOrderCollectionDecoder = () => getHiddenPrefixDecoder(createDecoder({ read: (bytes, offset) => {
	const addressDecoder = getAddressDecoder();
	const sequenceNumberDecoder = getSequenceNumberDecoder();
	const u8Decoder = getU8Decoder();
	const orderDecoder = getConditionalOrderDecoder();
	let currentOffset = offset;
	const [traderKey, afterTraderKey] = addressDecoder.read(bytes, currentOffset);
	currentOffset = afterTraderKey;
	const [fundingKey, afterFundingKey] = addressDecoder.read(bytes, currentOffset);
	currentOffset = afterFundingKey;
	const [sequenceNumber, afterSequenceNumber] = sequenceNumberDecoder.read(bytes, currentOffset);
	currentOffset = afterSequenceNumber;
	const [len, afterLen] = u8Decoder.read(bytes, currentOffset);
	currentOffset = afterLen;
	const [capacity, afterCapacity] = u8Decoder.read(bytes, currentOffset);
	currentOffset = afterCapacity + 6;
	if (capacity === 0 || capacity > MAX_CONDITIONAL_ORDER_CAPACITY) throw new Error(`ConditionalOrderCollection capacity ${capacity} is outside the valid range 1..=${MAX_CONDITIONAL_ORDER_CAPACITY}`);
	const header = {
		traderKey,
		fundingKey,
		sequenceNumber,
		len,
		capacity
	};
	const orders = [];
	const activeOrderIndices = [];
	for (let index = 0; index < capacity; index += 1) {
		const [order, afterOrder] = orderDecoder.read(bytes, currentOffset);
		currentOffset = afterOrder;
		orders.push(order);
		if (index !== 0 && order.isActive) activeOrderIndices.push(index);
	}
	return [{
		header,
		orders,
		activeOrderIndices
	}, currentOffset];
} }), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.CONDITIONAL_ORDER_COLLECTION)]);
const decodeConditionalOrderCollection = (bytes) => getConditionalOrderCollectionDecoder().decode(bytes);

//#endregion
//#region src/accounts/fetcherFactory.ts
const getOrFetchCached = async (client, cacheKey, fetcher) => {
	if (client._cacheEnabled === false || !client._accountCache) return fetcher();
	if (client._accountCache.has(cacheKey)) return client._accountCache.get(cacheKey);
	const result = await fetcher();
	client._accountCache.set(cacheKey, result);
	return result;
};
const invalidateCacheKey = (client, cacheKey) => {
	if (!client._accountCache) return false;
	return client._accountCache.delete(cacheKey);
};
const fetchAccount = async ({ client, address, decoder, cacheKey, skipCache }) => {
	const key = cacheKey ?? `account:${address}`;
	const getData = async () => {
		const account = await client.fetchAccount(address);
		return decoder.decode(account.data);
	};
	if (skipCache) return getData();
	return getOrFetchCached(client, key, getData);
};
const createAccountFetcher = (getDecoder) => {
	return async (params) => {
		return fetchAccount({
			client: params.client,
			address: params.address,
			decoder: getDecoder(),
			skipCache: params.skipCache
		});
	};
};
const createAccountFetcherWithDefault = (getDecoder, defaultAddress) => {
	return async (params) => {
		return fetchAccount({
			client: params.client,
			address: params.address ?? defaultAddress,
			decoder: getDecoder(),
			skipCache: params.skipCache
		});
	};
};

//#endregion
//#region src/accounts/ConditionalOrderCollection/fetcher.ts
const fetchConditionalOrderCollection = createAccountFetcher(getConditionalOrderCollectionDecoder);

//#endregion
//#region src/accounts/GlobalConfiguration/codec.ts
const getGlobalConfigurationDecoder = () => transformDecoder(getHiddenPrefixDecoder(getStructDecoder([
	["accountKey", getGlobalConfigurationAddressDecoder()],
	["currentAuthorities", getAuthoritySetDecoder()],
	["canonicalTokenMintKey", getMintAddressDecoder()],
	["globalVaultKey", getGlobalVaultAddressDecoder()],
	["perpAssetMapKey", getPerpAssetMapAddressDecoder()],
	["globalTraderIndexHeaderKey", getGlobalTraderIndexAddressHeaderDecoder()],
	["activeTraderBufferHeaderKey", getActiveTraderBufferAddressHeaderDecoder()],
	["totalQuoteLotFees", getQuoteLotsDecoder()],
	["unclaimedQuoteLotFees", getQuoteLotsDecoder()],
	["withdrawQueueKey", getWithdrawQueueAddressDecoder()],
	["exchangeStatus", getU8Decoder()],
	["quoteDecimals", getU8Decoder()],
	["withdrawalMarginFactorBps", getU16Decoder()],
	["_padding0", getFixedArrayDecoder(getU8Decoder, 4)],
	["depositCooldownPeriodInSlots", getU64Decoder()],
	["pendingAuthorities", getAuthoritySetDecoder()],
	["_padding1", getFixedArrayDecoder(getU64Decoder, 31)],
	["_padding2", getFixedArrayDecoder(getU64Decoder, 32)],
	["_padding3", getFixedArrayDecoder(getU64Decoder, 32)],
	["_padding4", getFixedArrayDecoder(getU64Decoder, 32)],
	["_padding5", getFixedArrayDecoder(getU64Decoder, 32)],
	["_padding6", getFixedArrayDecoder(getU64Decoder, 32)],
	["_padding7", getFixedArrayDecoder(getU64Decoder, 32)]
]), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.GLOBAL_CONFIGURATION)]), ({ _padding0, _padding1, _padding2, _padding3, _padding4, _padding5, _padding6, _padding7, ...configuration }) => configuration);
const decodeGlobalConfiguration = (bytes) => getGlobalConfigurationDecoder().decode(bytes);

//#endregion
//#region src/accounts/GlobalConfiguration/fetcher.ts
const fetchGlobalConfiguration = async ({ client, address, skipCache }) => createAccountFetcher(getGlobalConfigurationDecoder)({
	client,
	address: address ?? client.addresses.globalConfigurationAddress,
	skipCache
});

//#endregion
//#region src/accounts/Mint/codec.ts
const getMintInternalDecoder = () => getStructDecoder([
	["mintAuthorityOption", getU32Decoder()],
	["mintAuthority", getAuthorityDecoder()],
	["supply", getU64Decoder()],
	["decimals", getU8Decoder()],
	["isInitialized", getBooleanDecoder()],
	["freezeAuthorityOption", getU32Decoder()],
	["freezeAuthority", getAuthorityDecoder()]
]);
const getMintInternalEncoder = () => getStructEncoder([
	["mintAuthorityOption", getU32Encoder()],
	["mintAuthority", getAuthorityEncoder()],
	["supply", getU64Encoder()],
	["decimals", getU8Encoder()],
	["isInitialized", getBooleanEncoder()],
	["freezeAuthorityOption", getU32Encoder()],
	["freezeAuthority", getAuthorityEncoder()]
]);
const getMintEncoder = () => getMintInternalEncoder();
const getMintDecoder = () => transformDecoder(getMintInternalDecoder(), (internal) => ({
	...internal,
	mintAuthorityOption: internal.mintAuthorityOption,
	freezeAuthorityOption: internal.freezeAuthorityOption
}));
const getMintCodec = () => combineCodec(getMintEncoder(), getMintDecoder());
const decodeMint = (bytes) => getMintDecoder().decode(bytes);

//#endregion
//#region src/accounts/Mint/fetcher.ts
const fetchMint = createAccountFetcher(getMintDecoder);

//#endregion
//#region src/accounts/Orderbook/codec.ts
const getOrderbookDecoder = () => transformDecoder(getHiddenPrefixDecoder(createDecoder({ read: (bytes, offset) => {
	const [header, afterHeader] = getOrderbookHeaderDecoder$1().read(bytes, offset);
	const treeDecoder = getStaticOrderedListMapEntriesDecoder(getFIFOOrderIdDecoder, getOrderbookRestingOrderDecoder, { maxSize: ORDERBOOK_CAPACITY });
	const [bids, afterBids] = treeDecoder.read(bytes, afterHeader);
	const [asks, afterAsks] = treeDecoder.read(bytes, afterBids);
	return [{
		header,
		bids,
		asks
	}, afterAsks];
} }), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.ORDERBOOK)]), ({ header, bids, asks }) => ({
	header,
	bids: bids.map(({ key, value }) => ({
		orderId: key,
		order: value
	})),
	asks: asks.map(({ key, value }) => ({
		orderId: key,
		order: value
	}))
}));
const decodeOrderbook = (bytes) => getOrderbookDecoder().decode(bytes);

//#endregion
//#region src/accounts/OrderbookHeader/codec.ts
const getOrderbookHeaderDecoder = () => getHiddenPrefixDecoder(getOrderbookHeaderDecoder$1(), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.ORDERBOOK_HEADER)]);
const decodeOrderbookHeader = (bytes) => getOrderbookHeaderDecoder().decode(bytes);

//#endregion
//#region src/accounts/OrderbookHeader/fetcher.ts
const fetchOrderbookHeader = createAccountFetcher(getOrderbookHeaderDecoder);

//#endregion
//#region src/accounts/PerpAssetMap/codec.ts
const getPerpAssetMapDecoder = () => transformDecoder(getHiddenPrefixDecoder(getStructDecoder([
	["sequenceNumber", getSequenceNumberDecoder()],
	["numAssets", getU16Decoder()],
	["_padding", getFixedArrayDecoder(getU8Decoder, 6)],
	["metadata", getPerpAssetMapMetadataEntriesDecoder()]
]), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.PERP_ASSET_MAP)]), ({ _padding, ...map }) => map);
const decodePerpAssetMap = (bytes) => getPerpAssetMapDecoder().decode(bytes);

//#endregion
//#region src/accounts/PerpAssetMap/fetcher.ts
const fetchPerpAssetMap = createAccountFetcher(getPerpAssetMapDecoder);

//#endregion
//#region src/accounts/Permission/codec.ts
const getPermissionDecoder = () => getHiddenPrefixDecoder(createDecoder({
	fixedSize: 160,
	read: (bytes, offset) => {
		const addr = getAddressDecoder();
		const u64 = getU64Decoder();
		const i64 = getI64Decoder();
		let pos = offset;
		const [permissionAuthority, afterAuthority] = addr.read(bytes, pos);
		pos = afterAuthority;
		const [delegatedKey, afterDelegatedKey] = addr.read(bytes, pos);
		pos = afterDelegatedKey + 8;
		const [permission, afterPermission] = u64.read(bytes, pos);
		pos = afterPermission;
		const [expiresAtTimestamp, afterExpires] = i64.read(bytes, pos);
		pos = afterExpires;
		const [allowedSignerActions, afterActions] = i64.read(bytes, pos);
		return [{
			permissionAuthority,
			delegatedKey,
			permission,
			expiresAtTimestamp,
			allowedSignerActions
		}, afterActions + 64];
	}
}), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.PERMISSION_ACCOUNT)]);
const decodePermission = (bytes) => getPermissionDecoder().decode(bytes);

//#endregion
//#region src/accounts/Permission/fetcher.ts
const fetchPermission = createAccountFetcher(getPermissionDecoder);

//#endregion
//#region src/accounts/SplineCollection/codec.ts
const getSplineCollectionDecoder = () => getHiddenPrefixDecoder(createDecoder({ read: (bytes, offset) => {
	const [market, afterMarket] = getMarketAddressDecoder().read(bytes, offset);
	const [assetSymbol, afterSymbol] = getSymbolDecoder().read(bytes, afterMarket);
	const [sequenceNumber, afterSequence] = getSequenceNumberDecoder().read(bytes, afterSymbol);
	const [numSplines, afterNumSplines] = getU32Decoder().read(bytes, afterSequence);
	const [numActive, afterNumActive] = getU32Decoder().read(bytes, afterNumSplines);
	let currentOffset = afterNumActive + 32;
	const splines = [];
	const splineDecoder = getSplineDecoder();
	for (let i = 0; i < numSplines; i++) {
		const [spline, nextOffset] = splineDecoder.read(bytes, currentOffset);
		splines.push(spline);
		currentOffset = nextOffset;
	}
	return [{
		market,
		assetSymbol,
		sequenceNumber,
		numSplines,
		numActive,
		splines
	}, currentOffset];
} }), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.SPLINE_COLLECTION)]);
const decodeSplineCollection = (bytes) => getSplineCollectionDecoder().decode(bytes);

//#endregion
//#region src/accounts/SplineCollection/fetcher.ts
const fetchSplineCollection = createAccountFetcher(getSplineCollectionDecoder);

//#endregion
//#region src/accounts/StopLosses/codec.ts
const STOP_LOSS_SIZE = 80;
const STOP_LOSSES_ACCOUNT_SIZE = 328;
const STOP_LOSSES_PADDING_SIZE = 64;
const getStopLossDecoder = () => createDecoder({
	fixedSize: STOP_LOSS_SIZE,
	read: (bytes, offset) => {
		const u64Decoder = getU64Decoder();
		const ticksDecoder = getTicksDecoder();
		const baseLotsDecoder = getBaseLotsDecoder();
		const u8Decoder = getU8Decoder();
		let currentOffset = offset;
		const [sequenceNumber, afterSequenceNumber] = u64Decoder.read(bytes, currentOffset);
		currentOffset = afterSequenceNumber;
		const [triggerPrice, afterTriggerPrice] = ticksDecoder.read(bytes, currentOffset);
		currentOffset = afterTriggerPrice;
		const [executionPrice, afterExecutionPrice] = ticksDecoder.read(bytes, currentOffset);
		currentOffset = afterExecutionPrice;
		const [tradeSize, afterTradeSize] = baseLotsDecoder.read(bytes, currentOffset);
		currentOffset = afterTradeSize;
		const [slot, afterSlot] = u64Decoder.read(bytes, currentOffset);
		currentOffset = afterSlot;
		const [positionSequenceNumber, afterPositionSequenceNumber] = u8Decoder.read(bytes, currentOffset);
		currentOffset = afterPositionSequenceNumber;
		const [flags, afterFlags] = u8Decoder.read(bytes, currentOffset);
		currentOffset = afterFlags + 38;
		return [{
			sequenceNumber,
			triggerPrice,
			executionPrice,
			tradeSize,
			slot,
			positionSequenceNumber,
			isActive: (flags & 1) !== 0,
			executionDirection: (flags & 2) !== 0 ? Direction.GreaterThan : Direction.LessThan,
			tradeSide: (flags & 4) !== 0 ? Side.Bid : Side.Ask,
			orderKind: (flags & 8) !== 0 ? StopLossOrderKind.Limit : StopLossOrderKind.IOC
		}, currentOffset];
	}
});
const getStopLossesDecoder = () => getHiddenPrefixDecoder(createDecoder({
	fixedSize: STOP_LOSSES_ACCOUNT_SIZE - 8,
	read: (bytes, offset) => {
		const stopLossDecoder = getStopLossDecoder();
		const u64Decoder = getU64Decoder();
		const addressDecoder = getAddressDecoder();
		const sequenceNumberDecoder = getSequenceNumberDecoder();
		let currentOffset = offset;
		const [greaterThanStopLoss, afterGreaterThanStopLoss] = stopLossDecoder.read(bytes, currentOffset);
		currentOffset = afterGreaterThanStopLoss;
		const [lessThanStopLoss, afterLessThanStopLoss] = stopLossDecoder.read(bytes, currentOffset);
		currentOffset = afterLessThanStopLoss;
		const [initialized, afterInitialized] = u64Decoder.read(bytes, currentOffset);
		currentOffset = afterInitialized;
		const [sequenceNumber, afterSequenceNumber] = sequenceNumberDecoder.read(bytes, currentOffset);
		currentOffset = afterSequenceNumber;
		const [fundingKey, afterFundingKey] = addressDecoder.read(bytes, currentOffset);
		currentOffset = afterFundingKey;
		const [traderKey, afterTraderKey] = addressDecoder.read(bytes, currentOffset);
		currentOffset = afterTraderKey;
		const [assetId, afterAssetId] = u64Decoder.read(bytes, currentOffset);
		currentOffset = afterAssetId + STOP_LOSSES_PADDING_SIZE;
		return [{
			stopLosses: [greaterThanStopLoss, lessThanStopLoss],
			isInitialized: initialized !== 0n,
			sequenceNumber,
			fundingKey,
			traderKey,
			assetId
		}, currentOffset];
	}
}), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.STOP_LOSSES)]);
const decodeStopLosses = (bytes) => getStopLossesDecoder().decode(bytes);

//#endregion
//#region src/accounts/StopLosses/fetcher.ts
const fetchStopLosses = createAccountFetcher(getStopLossesDecoder);

//#endregion
//#region src/accounts/TokenAccount/types.ts
let TokenAccountState = /* @__PURE__ */ function(TokenAccountState) {
	TokenAccountState[TokenAccountState["Uninitialized"] = 0] = "Uninitialized";
	TokenAccountState[TokenAccountState["Initialized"] = 1] = "Initialized";
	TokenAccountState[TokenAccountState["Frozen"] = 2] = "Frozen";
	return TokenAccountState;
}({});

//#endregion
//#region src/accounts/TokenAccount/codec.ts
const getTokenAccountInternalDecoder = () => getStructDecoder([
	["mint", getMintAddressDecoder()],
	["owner", getAuthorityDecoder()],
	["amount", getU64Decoder()],
	["delegateOption", getU32Decoder()],
	["delegate", getAuthorityDecoder()],
	["state", getU8Decoder()],
	["isNativeOption", getU32Decoder()],
	["isNative", getU64Decoder()],
	["delegatedAmount", getU64Decoder()],
	["closeAuthorityOption", getU32Decoder()],
	["closeAuthority", getAuthorityDecoder()]
]);
const getTokenAccountInternalEncoder = () => getStructEncoder([
	["mint", getMintAddressEncoder()],
	["owner", getAuthorityEncoder()],
	["amount", getU64Encoder()],
	["delegateOption", getU32Encoder()],
	["delegate", getAuthorityEncoder()],
	["state", getU8Encoder()],
	["isNativeOption", getU32Encoder()],
	["isNative", getU64Encoder()],
	["delegatedAmount", getU64Encoder()],
	["closeAuthorityOption", getU32Encoder()],
	["closeAuthority", getAuthorityEncoder()]
]);
const getTokenAccountEncoder = () => getTokenAccountInternalEncoder();
const getTokenAccountDecoder = () => transformDecoder(getTokenAccountInternalDecoder(), (internal) => ({
	...internal,
	delegateOption: internal.delegateOption,
	state: internal.state,
	isNativeOption: internal.isNativeOption,
	closeAuthorityOption: internal.closeAuthorityOption
}));
const getTokenAccountCodec = () => combineCodec(getTokenAccountEncoder(), getTokenAccountDecoder());
const decodeTokenAccount = (bytes) => getTokenAccountDecoder().decode(bytes);

//#endregion
//#region src/accounts/TokenAccount/fetcher.ts
const fetchTokenAccount = createAccountFetcher(getTokenAccountDecoder);

//#endregion
//#region src/accounts/Trader/codec.ts
const getTraderDecoder = () => transformDecoder(getHiddenPrefixDecoder(getStructDecoder([
	["sequenceNumber", getSequenceNumberDecoder()],
	["key", getTraderAddressDecoder()],
	["authority", getAuthorityDecoder()],
	["state", getTraderStateDecoder()],
	["_padding0", getFixedArrayDecoder(getU8Decoder, 4)],
	["withdrawQueueNode", getOptionalNonZeroU32Decoder()],
	["maxPositions", getU32Decoder()],
	["traderPreferenceBits", getU32Decoder()],
	["positionAuthority", getAuthorityDecoder()],
	["numMarketsWithSplines", getU16Decoder()],
	["traderPdaIndex", getU8Decoder()],
	["traderSubaccountIndex", getU8Decoder()],
	["fundingKey", getAuthorityDecoder()],
	["_padding1", getFixedArrayDecoder(getU8Decoder, 4)],
	["lastDepositSlot", getU64Decoder()],
	["conditionalOrderBits", getFixedArrayDecoder(getU8Decoder, CONDITIONAL_ORDER_BITS_LEN)],
	["positions", getTraderPositionEntriesDecoder()]
]), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.TRADER)]), ({ _padding0, _padding1, conditionalOrderBits, traderPreferenceBits, ...trader }) => {
	const traderPreferenceFlags = decodeTraderPreferenceFlags(traderPreferenceBits);
	return {
		...trader,
		traderPreferenceBits,
		traderPreferenceFlags,
		preferences: traderPreferenceFlags.preferences,
		disableCollateralSweep: traderPreferenceFlags.preferences.disableCollateralSweep,
		conditionalOrderBits,
		occupiedConditionalOrderIndices: getOccupiedConditionalOrderIndices(conditionalOrderBits)
	};
});
const decodeTrader = (bytes) => getTraderDecoder().decode(bytes);

//#endregion
//#region src/accounts/Trader/fetcher.ts
const fetchTrader = createAccountFetcher(getTraderDecoder);

//#endregion
//#region src/accounts/WithdrawQueueHeader/codec.ts
const getWithdrawThrottleDecoder = () => getStructDecoder([
	["maxBudget", getQuoteLotsDecoder()],
	["remainingBudget", getQuoteLotsDecoder()],
	["replenishAmountPerSlot", getQuoteLotsDecoder()],
	["lastUpdateSlot", getU64Decoder()]
]);
const getWithdrawQueueHeaderInternalDecoder = () => getHiddenPrefixDecoder(getStructDecoder([
	["sequenceNumber", getSequenceNumberDecoder()],
	["withdrawThrottle", getWithdrawThrottleDecoder()],
	["totalQueuedAmount", getQuoteLotsDecoder()],
	["withdrawalFee", getQuoteLotsDecoder()],
	["enqueuingFee", getQuoteLotsDecoder()],
	["_reserved0", getU64Decoder()],
	["_reserved1", getU64Decoder()],
	["_reserved2", getU64Decoder()],
	["_reserved3", getU64Decoder()],
	["_reserved4", getU64Decoder()]
]), [getConstantDecoder(ACCOUNT_DISCRIMINANTS.WITHDRAW_QUEUE_HEADER)]);
const getWithdrawQueueHeaderDecoder = () => transformDecoder(getWithdrawQueueHeaderInternalDecoder(), ({ _reserved0, _reserved1, _reserved2, _reserved3, _reserved4, ...header }) => header);
const decodeWithdrawQueueHeader = (bytes) => getWithdrawQueueHeaderDecoder().decode(bytes);

//#endregion
//#region src/accounts/WithdrawQueueHeader/fetcher.ts
const fetchWithdrawQueueHeader = createAccountFetcher(getWithdrawQueueHeaderDecoder);

//#endregion
//#region src/accounts/accountFetchers.ts
const AccountFetchers = {
	ConditionalOrderCollection: fetchConditionalOrderCollection,
	GlobalConfiguration: fetchGlobalConfiguration,
	OrderbookHeader: fetchOrderbookHeader,
	PerpAssetMap: fetchPerpAssetMap,
	Permission: fetchPermission,
	SplineCollection: fetchSplineCollection,
	StopLosses: fetchStopLosses,
	Trader: fetchTrader,
	Mint: fetchMint,
	TokenAccount: fetchTokenAccount,
	WithdrawQueueHeader: fetchWithdrawQueueHeader
};

//#endregion
//#region src/ixs/trader.ts
const buildCancelStopLossIxResolved = (params) => buildCancelStopLossIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	funder: params.trader.funder ?? params.trader.authority,
	traderWallet: params.trader.authority,
	traderAccount: params.trader.traderAccount,
	stopLossAccount: params.trader.stopLossAccount,
	executionDirection: params.executionDirection
});
const buildDelegateTraderIxResolved = (params) => buildDelegateTraderIx({
	...params.exchange.logAuthorityAddress && params.exchange.globalConfigurationAddress ? phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}) : { programAddress: params.exchange.phoenixProgramAddress },
	traderWallet: params.trader.authority,
	traderAccount: params.trader.traderAccount,
	newPositionAuthority: params.newPositionAuthority
});
const buildRegisterTraderIxResolved = (params) => buildRegisterTraderIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	payer: params.trader.payer,
	trader: params.trader.authority,
	traderAccount: params.trader.traderAccount,
	maxPositions: params.maxPositions,
	traderPreferenceBits: params.traderPreferenceBits,
	traderPreferences: params.traderPreferences,
	disableCollateralSweep: params.disableCollateralSweep,
	traderPdaIndex: params.traderPdaIndex,
	traderSubaccountIndex: params.traderSubaccountIndex
});
const buildOnboardTraderDelegatedIxResolved = (params) => buildOnboardTraderDelegatedIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	authority: params.trader.authority,
	permissionAccount: params.trader.permissionAccount,
	traderAccount: params.trader.traderAccount,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer
});
const buildSyncParentToChildIxResolved = (params) => buildSyncParentToChildIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	traderWallet: params.trader.authority,
	parentTraderAccount: params.trader.parentTraderAccount,
	childTraderAccount: params.trader.childTraderAccount,
	globalTraderIndex: params.exchange.globalTraderIndex
});

//#endregion
//#region src/api/invite/referralActivationTx.ts
const DEFAULT_TRADER_PDA_INDEX = 0;
const DEFAULT_TRADER_SUBACCOUNT_INDEX = 0;
const MIN_REGISTER_TRADER_MAX_POSITIONS = 32n;
const DEFAULT_REGISTER_TRADER_MAX_POSITIONS = 128n;
const DEFAULT_LAST_VALID_BLOCK_HEIGHT = 0n;
const TRADER_CAPABILITY_CAN_DEPOSIT = 16;
const toAddress = (value) => address(value);
const toNonEmptyAddressArray = (values, fieldName) => {
	if (values.length === 0) throw new Error(`${fieldName} must include at least one address`);
	return values.map((value) => address(value));
};
const resolveRegisterTraderMaxPositions = (value) => {
	const maxPositions = value ?? DEFAULT_REGISTER_TRADER_MAX_POSITIONS;
	if (maxPositions < MIN_REGISTER_TRADER_MAX_POSITIONS || maxPositions > DEFAULT_REGISTER_TRADER_MAX_POSITIONS) throw new Error("registerTraderMaxPositions must be between 32 and 128");
	return maxPositions;
};
const hasReferralActivationCapabilities = (flags) => (flags & TRADER_CAPABILITY_CAN_DEPOSIT) === TRADER_CAPABILITY_CAN_DEPOSIT;
const resolveReferralActivationRpc = (params) => {
	if (params.rpc) return params.rpc;
	if (params.rpcUrl) return createSolanaRpc(params.rpcUrl);
};
const isKitTransaction = (value) => {
	if (typeof value !== "object" || value === null) return false;
	return "messageBytes" in value && "signatures" in value;
};
const isSerializableTransactionLike = (value) => {
	if (typeof value !== "object" || value === null) return false;
	return "serialize" in value && typeof value.serialize === "function";
};
const toUint8Array = (value) => {
	if (value instanceof Uint8Array) return value;
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	return Uint8Array.from(value);
};
const serializeReferralActivationSignedTransaction = (transaction) => {
	if (typeof transaction === "string") return transaction;
	if (isKitTransaction(transaction)) return getBase64EncodedWireTransaction(transaction);
	if (transaction instanceof Uint8Array || transaction instanceof ArrayBuffer) return encodeBytesToBase64(toUint8Array(transaction));
	if (isSerializableTransactionLike(transaction)) return encodeBytesToBase64(toUint8Array(transaction.serialize()));
	throw new Error("Unsupported signed transaction value. Return a base64 string, Kit transaction, bytes, or an object with serialize().");
};
const referralActivationExchangeAccountsFromSnapshot = async (snapshot) => {
	const phoenixProgramAddress = address(snapshot.programId);
	return {
		phoenixProgramAddress,
		logAuthorityAddress: await getPhoenixLogAuthorityAddress(phoenixProgramAddress),
		globalConfigurationAddress: snapshot.globalConfig,
		globalTraderIndex: snapshot.globalTraderIndex,
		activeTraderBuffer: snapshot.activeTraderBuffer
	};
};
const getReferralActivationTraderState = async (params) => {
	const rpc = resolveReferralActivationRpc(params);
	if (!rpc) throw new Error("RPC client is required to inspect referral activation trader state. Pass rpc or rpcUrl.");
	const traderAuthority = toAddress(params.traderAuthority);
	const phoenixProgramAddress = toAddress(params.exchangeAccounts.phoenixProgramAddress);
	const traderPda = await getPhoenixTraderSubaccountAddress({
		authority: traderAuthority,
		traderPdaIndex: params.traderPdaIndex ?? DEFAULT_TRADER_PDA_INDEX,
		subaccountIndex: params.traderSubaccountIndex ?? DEFAULT_TRADER_SUBACCOUNT_INDEX,
		phoenixProgramAddress
	});
	const account = await fetchEncodedAccount(rpc, traderPda);
	if (!account.exists || !account.data || account.data.length === 0) return {
		status: "missing",
		traderPda
	};
	const trader = decodeTrader(account.data);
	const flags = trader.state.flags;
	return {
		status: hasReferralActivationCapabilities(flags) ? "activated" : "registered",
		traderPda,
		flags,
		trader
	};
};
const buildReferralActivationTransaction = async (params) => {
	const traderAuthority = toAddress(params.traderAuthority);
	const includeRegisterTrader = params.includeRegisterTrader === true;
	const feePayer = toAddress(params.feePayer ?? (includeRegisterTrader ? params.rentPayer : void 0) ?? traderAuthority);
	const traderPdaIndex = params.traderPdaIndex ?? DEFAULT_TRADER_PDA_INDEX;
	const traderSubaccountIndex = params.traderSubaccountIndex ?? DEFAULT_TRADER_SUBACCOUNT_INDEX;
	const exchange = {
		phoenixProgramAddress: toAddress(params.exchangeAccounts.phoenixProgramAddress),
		logAuthorityAddress: toAddress(params.exchangeAccounts.logAuthorityAddress),
		globalConfigurationAddress: toAddress(params.exchangeAccounts.globalConfigurationAddress),
		globalTraderIndex: toNonEmptyAddressArray(params.exchangeAccounts.globalTraderIndex, "globalTraderIndex"),
		activeTraderBuffer: toNonEmptyAddressArray(params.exchangeAccounts.activeTraderBuffer, "activeTraderBuffer")
	};
	const traderAccount = await getPhoenixTraderSubaccountAddress({
		authority: traderAuthority,
		traderPdaIndex,
		subaccountIndex: traderSubaccountIndex,
		phoenixProgramAddress: exchange.phoenixProgramAddress
	});
	const instructions = [];
	if (includeRegisterTrader) instructions.push(buildRegisterTraderIxResolved({
		exchange,
		trader: {
			payer: feePayer,
			authority: traderAuthority,
			traderAccount
		},
		maxPositions: resolveRegisterTraderMaxPositions(params.registerTraderMaxPositions),
		traderPdaIndex,
		traderSubaccountIndex
	}));
	const onboardTraderIx = buildOnboardTraderDelegatedIxResolved({
		exchange,
		trader: {
			authority: toAddress(params.permission.trader_onboarder),
			permissionAccount: toAddress(params.permission.permission_account),
			traderAccount
		}
	});
	const activationIx = feePayer === traderAuthority ? onboardTraderIx : {
		...onboardTraderIx,
		accounts: [...onboardTraderIx.accounts, generateReadonlySignerAccount(traderAuthority)]
	};
	instructions.push(activationIx);
	const transaction = compileTransaction(appendTransactionMessageInstructions(instructions, setTransactionMessageLifetimeUsingBlockhash({
		blockhash: params.recentBlockhash,
		lastValidBlockHeight: params.lastValidBlockHeight ?? DEFAULT_LAST_VALID_BLOCK_HEIGHT
	}, setTransactionMessageFeePayer(feePayer, createTransactionMessage({ version: 0 })))));
	const unsignedTransactionBase64 = getBase64EncodedWireTransaction(transaction);
	return {
		requestFields: {
			referral_code: params.referralCode,
			trader_authority: traderAuthority,
			trader_pda_index: traderPdaIndex,
			trader_subaccount_index: traderSubaccountIndex,
			recent_blockhash: params.recentBlockhash
		},
		transaction,
		unsignedTransactionBase64,
		unsignedTransactionBytes: decodeBase64ToBytes(unsignedTransactionBase64),
		traderPda: traderAccount
	};
};
const buildActivateReferralTxRequest = async (params) => {
	const traderActivationState = params.includeRegisterTrader === void 0 && (params.rpc !== void 0 || params.rpcUrl !== void 0) ? await getReferralActivationTraderState({
		traderAuthority: params.traderAuthority,
		exchangeAccounts: params.exchangeAccounts,
		traderPdaIndex: params.traderPdaIndex,
		traderSubaccountIndex: params.traderSubaccountIndex,
		rpc: params.rpc,
		rpcUrl: params.rpcUrl
	}) : void 0;
	const includeRegisterTrader = params.includeRegisterTrader ?? traderActivationState?.status === "missing";
	const build = await buildReferralActivationTransaction({
		...params,
		permission: params.permission,
		exchangeAccounts: params.exchangeAccounts,
		includeRegisterTrader
	});
	const signedTransactionBase64 = serializeReferralActivationSignedTransaction(await params.signTransaction(build.transaction, build));
	return {
		...build,
		request: {
			...build.requestFields,
			transaction: signedTransactionBase64
		},
		signedTransactionBase64,
		includeRegisterTrader,
		traderActivationState
	};
};

//#endregion
//#region src/api/invite/types.ts
const ValidateInviteRequestSchema = z.object({
	code: z.string(),
	wallet_address: z.string(),
	transaction_signature: z.string().optional()
});
const ValidateInviteResponseSchema = z.object({
	success: z.boolean(),
	message: z.string(),
	whitelisted: z.boolean()
});
const CheckWalletResponseSchema = z.object({
	whitelisted: z.boolean(),
	whitelisted_at: z.string().nullable().optional(),
	invite_code_used: z.string().nullable().optional()
});
const ActivateInviteRequestSchema = z.object({
	authority: z.string(),
	code: z.string()
});
const ActivateReferralRequestSchema = z.object({
	authority: z.string(),
	referral_code: z.string()
});
const ActivateReferralTxRequestSchema = z.object({
	referral_code: z.string(),
	trader_authority: z.string(),
	trader_pda_index: z.number().int().min(0).max(255).optional(),
	trader_subaccount_index: z.number().int().min(0).max(255).optional(),
	recent_blockhash: z.string(),
	transaction: z.string()
});
const ActivateInviteResponseSchema = z.object({ trader_pda: z.string() });
const ACTIVATE_REFERRAL_TX_STATUSES = [
	"activated",
	"submitted",
	"already_activated"
];
const ActivateReferralTxResponseSchema = z.object({
	signature: z.string().optional(),
	trader_pda: z.string(),
	referral_code: z.string(),
	status: z.enum(ACTIVATE_REFERRAL_TX_STATUSES)
});
const ReferralActivationPermissionResponseSchema = z.object({
	trader_onboarder: z.string(),
	risk_authority: z.string(),
	permission_account: z.string()
});

//#endregion
//#region src/api/invite/client.ts
const REFERRAL_ACTIVATION_AUTH_MESSAGE = "Referral activation requires an authenticated user session for the authority wallet. Create the Rise client with auth enabled and sign in as that wallet owner before calling /v1/referral/activate.";
function withReferralActivationAuthContext(error) {
	if (error instanceof PhoenixHttpError && (error.status === 401 || error.code === "missing_access_token" || error.code === "invalid_access_token" || error.code === "access_token_expired" || error.code === "session_missing" || error.code === "no_auth_session" || error.code === "user_only")) throw new PhoenixHttpError(error.status, `${REFERRAL_ACTIVATION_AUTH_MESSAGE}\n${error.message}`, error.code, error.retryAfterSeconds, error.body);
	throw error;
}
var V1InviteClient = class {
	constructor(http) {
		this.http = http;
	}
	async validateInvite(request) {
		const payload = ValidateInviteRequestSchema.parse(request);
		return post(this.http, "/v1/invite/validate", ValidateInviteResponseSchema, payload);
	}
	async checkWallet(wallet) {
		return get(this.http, `/v1/invite/check/${wallet}`, CheckWalletResponseSchema);
	}
	async activateInvite(request) {
		const payload = ActivateInviteRequestSchema.parse(request);
		return post(this.http, "/v1/invite/activate", ActivateInviteResponseSchema, payload);
	}
	async activateReferral(request) {
		const payload = ActivateReferralRequestSchema.parse(request);
		try {
			return await post(this.http, "/v1/referral/activate", ActivateInviteResponseSchema, payload, { auth: "required" });
		} catch (error) {
			withReferralActivationAuthContext(error);
		}
	}
	async getReferralActivationPermission() {
		return get(this.http, "/v1/referral/activation-permission", ReferralActivationPermissionResponseSchema);
	}
	async activateReferralTx(request) {
		const payload = ActivateReferralTxRequestSchema.parse(request);
		return post(this.http, "/v1/referral/activate-tx", ActivateReferralTxResponseSchema, payload);
	}
	async buildActivateReferralTxRequest(params) {
		const [permission, snapshot] = await Promise.all([params.permission ?? this.getReferralActivationPermission(), params.exchangeAccounts ? void 0 : get(this.http, "/v1/exchange/snapshot", ExchangeSnapshotViewSchema)]);
		return buildActivateReferralTxRequest({
			...params,
			permission,
			exchangeAccounts: params.exchangeAccounts ?? await referralActivationExchangeAccountsFromSnapshot(snapshot.exchange)
		});
	}
};

//#endregion
//#region src/types/market.ts
const zSymbol$1 = z.string().transform(symbol);
const MarketUnitsSchema = z.object({
	tickSizeInQuoteLotsPerBaseLot: z.number(),
	baseLotsDecimals: z.number()
});
const MarketFeesSchema = z.object({
	takerFeeMicro: z.number(),
	makerFeeMicro: z.number().default(0).catch(0)
});
const LeverageTierSchema = z.object({
	maxLeverage: z.number(),
	maxSizeBaseLots: z.number(),
	limitOrderRiskFactor: z.number().default(0).catch(0)
});
const RiskFactorsSchema = z.object({
	maintenance: z.number(),
	backstop: z.number(),
	highRisk: z.number(),
	upnl: z.number().default(0).catch(0),
	upnlForWithdrawals: z.number().default(0).catch(0),
	cancelOrder: z.number().default(0).catch(0)
});
const MarketPriceBandSchema = z.object({
	min: TokenAmountSchema,
	max: TokenAmountSchema
});
const MarketCommodityMetadataSchema = z.object({
	isCommodity: z.boolean(),
	isReopen: z.boolean(),
	isAfterHours: z.boolean(),
	status: z.string(),
	afterHoursRadius: TokenAmountSchema,
	lastKnownIndexPrice: TokenAmountSchema.nullable().optional(),
	markPriceBand: MarketPriceBandSchema.nullable().optional(),
	executionPriceBand: MarketPriceBandSchema.nullable().optional(),
	lastIndexExpiryTimestamp: z.number().nullable().optional()
});
const MarketSummarySchema = z.object({
	symbol: zSymbol$1,
	assetId: z.number(),
	marketStatus: z.string(),
	commodityStatus: z.string().optional(),
	commodityMetadata: MarketCommodityMetadataSchema.nullable().optional(),
	units: MarketUnitsSchema,
	fees: MarketFeesSchema,
	openInterest: TokenAmountSchema,
	openInterestCap: TokenAmountSchema,
	leverageTiers: z.array(LeverageTierSchema),
	fundingIntervalInSlots: z.number(),
	fundingPeriodInSlots: z.number(),
	fundingStartIntervalSlot: z.number(),
	cumulativeFundingRate: z.number(),
	maxLiquidationSize: TokenAmountSchema,
	riskFactors: RiskFactorsSchema,
	isolatedOnly: z.boolean()
});
const MarketsResponseSchema = z.object({
	slot: z.number(),
	markets: z.array(MarketSummarySchema)
});

//#endregion
//#region src/api/markets/types.ts
const PriceDataSchema = z.object({
	price: z.number(),
	slot: z.number()
});
const OrderbookLevelSchema = z.tuple([z.number(), z.number()]);
const L2OrderbookSchema = z.object({
	bids: z.array(OrderbookLevelSchema),
	asks: z.array(OrderbookLevelSchema),
	mid: z.number().nullable()
});
const MarketViewSchema = z.object({
	symbol: z.string(),
	assetId: z.number(),
	marketStatus: z.string(),
	commodityStatus: z.string().optional(),
	commodityMetadata: MarketCommodityMetadataSchema.nullable().optional(),
	marketKey: z.string(),
	units: MarketUnitsSchema,
	fees: MarketFeesSchema,
	riskActionPriceValidityRules: z.array(z.array(z.array(z.number()))),
	openInterest: TokenAmountSchema,
	leverageTiers: z.array(LeverageTierSchema),
	riskFactors: RiskFactorsSchema,
	spotPrice: PriceDataSchema.nullable(),
	markPrice: PriceDataSchema.nullable(),
	fundingIntervalSeconds: z.number(),
	fundingPeriodSeconds: z.number(),
	fundingStartIntervalTimestamp: z.number(),
	cumulativeFundingRate: z.number(),
	maxFundingRatePerInterval: z.number(),
	currentFundingRatePercentage: z.number(),
	annualizedFundingRatePercentage: z.number(),
	l2Orderbook: L2OrderbookSchema
});
const MarketResponseSchema = z.object({
	slot: z.number(),
	market: MarketViewSchema
});
const MarketCalendarStateViewSchema = z.enum(["open", "afterHours"]);
const MarketCalendarHoursRangeSchema = z.object({
	start: z.string(),
	end: z.string()
});
const MarketCalendarDayScheduleSchema = z.object({
	activeHours: z.array(MarketCalendarHoursRangeSchema),
	inactiveHours: z.array(MarketCalendarHoursRangeSchema)
});
const MarketCalendarViewSchema = z.object({
	weeklySchedule: z.record(z.string(), MarketCalendarDayScheduleSchema),
	dateOverrides: z.record(z.string(), MarketCalendarDayScheduleSchema)
});
const MarketCalendarKindSchema = z.string();
const MarketCalendarResponseSchema = z.object({
	market: z.string(),
	marketCalendarId: z.string(),
	kind: MarketCalendarKindSchema,
	description: z.string(),
	calendarUri: z.string(),
	contentSha256: z.string(),
	loadedAt: z.string(),
	rawJson: z.string(),
	calendar: MarketCalendarViewSchema.optional()
});
const MarketCalendarRecordSchema = z.object({
	marketCalendarId: z.string(),
	kind: MarketCalendarKindSchema,
	description: z.string(),
	s3Path: z.string(),
	calendarUri: z.string(),
	contentSha256: z.string(),
	loadedAt: z.string(),
	updatedAt: z.string(),
	rawJson: z.string(),
	calendar: MarketCalendarViewSchema.optional()
});
const MarketCalendarSummarySchema = z.object({
	marketCalendarId: z.string(),
	kind: MarketCalendarKindSchema,
	description: z.string(),
	s3Path: z.string(),
	calendarUri: z.string(),
	contentSha256: z.string(),
	createdAt: z.string(),
	updatedAt: z.string()
});
const MarketCalendarListResponseSchema = z.object({ calendars: z.array(MarketCalendarSummarySchema) });
const CommodityMarketStateViewSchema = MarketCalendarStateViewSchema;
const CommodityMarketHoursRangeSchema = MarketCalendarHoursRangeSchema;
const CommodityMarketSessionRangeSchema = z.object({
	start: z.string(),
	end: z.string(),
	mode: z.string()
});
const CommodityMarketDayScheduleSchema = z.object({ sessions: z.array(CommodityMarketSessionRangeSchema) });
const CommodityMarketCalendarViewSchema = z.object({
	weeklySchedule: z.record(z.string(), CommodityMarketDayScheduleSchema),
	dateOverrides: z.record(z.string(), CommodityMarketDayScheduleSchema)
});
const CommodityMarketCalendarResponseSchema = z.object({
	market: z.string(),
	loadedAt: z.string(),
	rawJson: z.string(),
	calendar: CommodityMarketCalendarViewSchema
});
const NextMarketCalendarTransitionSchema = z.object({
	market: z.string(),
	marketCalendarId: z.string(),
	calendarUri: z.string(),
	loadedAt: z.string(),
	utcNextTransition: z.string().nullish(),
	nextMarketState: MarketCalendarStateViewSchema.nullish(),
	currentState: MarketCalendarStateViewSchema
});
const NextCommodityMarketTransitionSchema = z.object({
	market: z.string(),
	loadedAt: z.string(),
	utcNextTransition: z.string().nullish(),
	nextMarketState: CommodityMarketStateViewSchema.nullish(),
	currentState: CommodityMarketStateViewSchema
});
const LatestMarketStatsResponseSchema = z.object({
	symbol: z.string(),
	timestamp_ms: numericBigint$1("timestamp_ms"),
	mark_price: z.number(),
	oracle_price: z.number(),
	prev_day_mark_price: z.number(),
	open_interest: z.number(),
	day_volume_usd: z.number(),
	day_volume_base: z.number(),
	current_funding_rate: z.number(),
	eight_hour_funding_rate: z.number(),
	annualized_funding_rate: z.number()
});
const LatestMarketsStatsResponseSchema = z.object({ markets: LatestMarketStatsResponseSchema.array() });
const PricePointSchema = z.object({
	mark_price: z.number(),
	timestamp: z.string(),
	sequence_number: z.number(),
	exchange_spot_price: z.number().nullable(),
	exchange_perp_price: z.number().nullable(),
	best_bid: z.number().nullable(),
	best_ask: z.number().nullable(),
	last_trade: z.number().nullable(),
	mid_spot_diff_ema_ticks: z.number().nullable(),
	cumulative_funding_rate: z.number().nullable(),
	settled_contribution: z.number().nullable()
});
const PriceHistoryResponseSchema = z.object({
	market_id: z.number(),
	symbol: z.string(),
	timeframe: z.string().nullable(),
	prices: z.array(PricePointSchema)
});
const MarketStatsPointSchema = z.object({
	timestamp: z.string(),
	open_interest: z.number(),
	total_maker_fees: z.number().nullable(),
	total_taker_fees: z.number().nullable(),
	mark_price: z.number(),
	spot_price: z.number(),
	slot: z.number()
});
const MarketStatsHistoryResponseSchema = z.object({
	market_id: z.number(),
	symbol: z.string(),
	timeframe: z.string().nullable(),
	stats: z.array(MarketStatsPointSchema)
});

//#endregion
//#region src/api/markets/client.ts
var V1MarketsClient = class {
	constructor(http) {
		this.http = http;
	}
	async getMarkets() {
		return get(this.http, "/v1/view/exchange/markets", ExchangeMarketConfigSchema.array());
	}
	async getMarket(symbol) {
		return get(this.http, `/v1/view/exchange/market/${encodeURIComponent(symbol)}`, ExchangeMarketConfigSchema);
	}
	async getMarketStatsHistory(symbol, params) {
		return get(this.http, `/v1/market/${encodeURIComponent(symbol)}/stats`, MarketStatsHistoryResponseSchema, { params: compactParams(params) });
	}
	async getLatestMarketStats(symbol) {
		return get(this.http, `/v1/market/${encodeURIComponent(symbol)}/stats/latest`, LatestMarketStatsResponseSchema);
	}
	async getLatestMarketsStats() {
		return get(this.http, "/v1/markets/stats/latest", LatestMarketsStatsResponseSchema);
	}
	async getNextMarketCalendarTransition(symbol) {
		return get(this.http, `/v1/market/${encodeURIComponent(symbol)}/next-market-calendar-transition`, NextMarketCalendarTransitionSchema);
	}
	async getNextCommodityMarketTransition() {
		return get(this.http, "/v1/market/next-commodity-market-transition", NextCommodityMarketTransitionSchema);
	}
	async getMarketCalendar(symbol) {
		return get(this.http, `/v1/market/${encodeURIComponent(symbol)}/market-calendar`, MarketCalendarResponseSchema);
	}
	async getMarketCalendarById(marketCalendarId) {
		return get(this.http, `/v1/market-calendar/${encodeURIComponent(marketCalendarId)}`, MarketCalendarRecordSchema);
	}
	async getCommodityMarketCalendar() {
		return get(this.http, "/v1/market/commodity-calendar", CommodityMarketCalendarResponseSchema);
	}
};

//#endregion
//#region src/api/notifications/types.ts
const safeIntegerSchema = z.number().int().refine(Number.isSafeInteger, { message: "Expected safe integer" });
const bigintLikeSchema = z.bigint().or(z.string().regex(/^-?\d+$/)).or(safeIntegerSchema).transform((value) => typeof value === "bigint" ? value : BigInt(value));
const TradeEventDataSchema = z.object({
	slot: bigintLikeSchema,
	slotIndex: safeIntegerSchema,
	timestamp: bigintLikeSchema,
	symbol: z.string(),
	taker: z.string(),
	tradeSequenceNumber: bigintLikeSchema,
	side: z.enum(["bid", "ask"]),
	baseLotsFilled: bigintLikeSchema,
	quoteLotsFilled: bigintLikeSchema,
	feeInQuoteLots: bigintLikeSchema,
	baseAmount: z.number(),
	quoteAmount: z.number(),
	numFills: safeIntegerSchema
});
const OrderFillEventDataSchema = z.object({
	slot: bigintLikeSchema,
	slotIndex: safeIntegerSchema,
	timestamp: bigintLikeSchema,
	symbol: z.string(),
	maker: z.string(),
	taker: z.string(),
	orderSequenceNumber: bigintLikeSchema,
	tradeSequenceNumber: bigintLikeSchema,
	makerFee: bigintLikeSchema,
	takerFee: bigintLikeSchema,
	priceInTicks: bigintLikeSchema,
	price: z.number(),
	side: z.enum(["bid", "ask"]),
	baseLotsFilled: bigintLikeSchema,
	quoteLotsFilled: bigintLikeSchema,
	quantityRemaining: bigintLikeSchema,
	orderbookSequenceNumber: bigintLikeSchema
});
const OrderModifiedEventDataSchema = z.object({
	slot: bigintLikeSchema,
	slotIndex: safeIntegerSchema,
	timestamp: bigintLikeSchema,
	symbol: z.string(),
	orderSequenceNumber: bigintLikeSchema,
	side: z.enum(["bid", "ask"]),
	trader: z.string(),
	priceInTicks: bigintLikeSchema,
	baseLotsReleased: bigintLikeSchema,
	quoteLotsReleased: bigintLikeSchema,
	baseLotsRemaining: bigintLikeSchema,
	orderbookSequenceNumber: bigintLikeSchema.nullable().optional(),
	reason: z.string().optional()
});
const LiquidationTransferEventDataSchema = z.object({
	slot: bigintLikeSchema,
	slotIndex: safeIntegerSchema,
	timestamp: bigintLikeSchema,
	assetId: bigintLikeSchema,
	liquidatee: z.string(),
	liquidator: z.string(),
	baseLotsTransferred: bigintLikeSchema,
	virtualQuoteLotsTransferred: bigintLikeSchema,
	haircutRate: safeIntegerSchema,
	liquidateeCollateralChange: bigintLikeSchema,
	liquidatorCollateralChange: bigintLikeSchema
});
const CloseMatchedPositionsEventDataSchema = z.object({
	slot: bigintLikeSchema,
	slotIndex: safeIntegerSchema,
	timestamp: bigintLikeSchema,
	assetId: bigintLikeSchema,
	caller: z.string(),
	closedShort: z.string(),
	closedLong: z.string(),
	inProfitAccount: z.string(),
	baseLotsClosed: bigintLikeSchema,
	atLossCloseValue: bigintLikeSchema,
	inProfitCloseValue: bigintLikeSchema,
	atLossCollateralChange: bigintLikeSchema,
	inProfitCollateralChange: bigintLikeSchema
});
const GetNotificationsQuerySchema = z.object({
	limit: z.number().int().positive().max(100).optional(),
	cursor: z.string().optional(),
	unackedOnly: z.boolean().optional()
});
const EVENT_NOTIFICATION_TYPES = [
	"order_filled",
	"liquidation",
	"backstop_liquidation",
	"adl",
	"risk_engine_cancel_order",
	"stop_loss_executed",
	"conditional_order_executed"
];
const EventNotificationBaseSchema = z.object({
	source: z.literal("event"),
	id: z.number(),
	slot: z.number(),
	slotIndex: z.number(),
	instructionIndex: z.number(),
	eventIndex: z.number(),
	recipientIndex: z.number(),
	createdAt: z.string(),
	acked: z.boolean()
});
const OrderFilledDetailsSchema = z.object({
	type: z.literal("orderFilled"),
	symbol: z.string(),
	side: z.string(),
	baseLotsFilled: z.number(),
	price: z.number()
});
const RiskEngineCancelOrderDetailsSchema = z.object({
	type: z.literal("riskEngineCancelOrder"),
	symbol: z.string(),
	side: z.string(),
	baseLotsReleased: z.number()
});
const StopLossExecutedDetailsSchema = z.object({
	type: z.literal("stopLossExecuted"),
	symbol: z.string(),
	side: z.string(),
	baseAmount: z.number(),
	quoteAmount: z.number(),
	triggerType: z.enum(["take_profit", "stop_loss"]).optional()
});
const ConditionalOrderExecutedDetailsSchema = z.object({
	type: z.literal("conditionalOrderExecuted"),
	symbol: z.string(),
	side: z.string(),
	baseAmount: z.number(),
	quoteAmount: z.number(),
	triggerType: z.enum(["take_profit", "stop_loss"]).optional()
});
const LiquidationDetailsSchema = z.object({
	type: z.literal("liquidation"),
	symbol: z.string(),
	side: z.string(),
	baseAmount: z.number(),
	quoteAmount: z.number()
});
const AdlDetailsSchema = z.object({
	type: z.literal("adl"),
	assetId: z.number(),
	baseLotsClosed: z.number()
});
const BackstopLiquidationDetailsSchema = z.object({
	type: z.literal("backstopLiquidation"),
	assetId: z.number(),
	baseLotsTransferred: z.number(),
	virtualQuoteLotsTransferred: z.number(),
	haircutRate: z.number()
});
const EventNotificationItemSchema = z.discriminatedUnion("notificationType", [
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("order_filled"),
		data: OrderFillEventDataSchema,
		details: OrderFilledDetailsSchema.optional()
	}),
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("liquidation"),
		data: TradeEventDataSchema,
		details: LiquidationDetailsSchema.optional()
	}),
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("backstop_liquidation"),
		data: LiquidationTransferEventDataSchema,
		details: BackstopLiquidationDetailsSchema.optional()
	}),
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("adl"),
		data: CloseMatchedPositionsEventDataSchema,
		details: AdlDetailsSchema.optional()
	}),
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("risk_engine_cancel_order"),
		data: OrderModifiedEventDataSchema,
		details: RiskEngineCancelOrderDetailsSchema.optional()
	}),
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("stop_loss_executed"),
		data: TradeEventDataSchema,
		details: StopLossExecutedDetailsSchema.optional()
	}),
	EventNotificationBaseSchema.extend({
		notificationType: z.literal("conditional_order_executed"),
		data: TradeEventDataSchema,
		details: ConditionalOrderExecutedDetailsSchema.optional()
	})
]);
const AdminNotificationItemSchema = z.object({
	source: z.literal("admin"),
	id: z.number(),
	notificationType: z.string(),
	title: z.string().nullable().optional(),
	body: z.string().nullable(),
	data: z.unknown(),
	createdAt: z.string(),
	acked: z.boolean()
});
const GeneralNotificationItemSchema = z.object({
	source: z.literal("general"),
	id: z.number(),
	notificationType: z.string(),
	title: z.string().nullable().optional(),
	body: z.string().nullable(),
	data: z.unknown(),
	createdAt: z.string(),
	acked: z.boolean()
});
const NotificationItemSchema = z.discriminatedUnion("source", [
	EventNotificationItemSchema,
	AdminNotificationItemSchema,
	GeneralNotificationItemSchema
]);
const GetNotificationsResponseSchema = z.object({
	items: z.array(NotificationItemSchema),
	nextCursor: z.string().nullable()
});
const AckBeforeTimestampBodySchema = z.object({ beforeTimestamp: z.string() });
const AckNotificationItemSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.literal("event"),
		id: z.number().optional(),
		slot: z.number().optional(),
		slotIndex: z.number().optional(),
		instructionIndex: z.number().optional(),
		eventIndex: z.number().optional(),
		recipientIndex: z.number().optional()
	}),
	z.object({
		type: z.literal("admin"),
		id: z.number()
	}),
	z.object({
		type: z.literal("general"),
		id: z.number()
	})
]);
const AckNotificationsBodySchema = z.object({ items: z.array(AckNotificationItemSchema) });

//#endregion
//#region src/api/notifications/client.ts
var V1NotificationsClient = class {
	constructor(httpClient) {
		this.httpClient = httpClient;
	}
	async getNotificationsByTrader(traderPubkey, query) {
		return get(this.httpClient, `/v1/traders/${encodeURIComponent(traderPubkey)}/notifications`, GetNotificationsResponseSchema, { params: compactParams(query) });
	}
	async ackUpToTimestamp(traderPubkey, body) {
		return post(this.httpClient, `/v1/traders/${encodeURIComponent(traderPubkey)}/notifications/ack/up-to`, z.object({ ok: z.boolean() }), body);
	}
	async ackNotifications(traderPubkey, body) {
		return post(this.httpClient, `/v1/traders/${encodeURIComponent(traderPubkey)}/notifications/ack/notifications`, z.object({ ok: z.boolean() }), AckNotificationsBodySchema.parse(body));
	}
};

//#endregion
//#region src/api/splines/types.ts
const SplineRegionSchema = z.object({
	start: z.number(),
	end: z.number(),
	density: z.number(),
	totalSize: TokenAmountSchema,
	filledSize: TokenAmountSchema
});
const SplineSchema = z.object({
	traderKey: z.string(),
	midPrice: z.number(),
	bidFilledAmount: TokenAmountSchema,
	askFilledAmount: TokenAmountSchema,
	bidRegions: z.array(SplineRegionSchema),
	askRegions: z.array(SplineRegionSchema)
});
const SplinesViewSchema = z.object({
	slot: z.number(),
	symbol: z.string(),
	splines: z.array(SplineSchema)
});

//#endregion
//#region src/api/orderbook/types.ts
const OrderbookViewSchema = z.object({
	slot: z.number(),
	symbol: z.string(),
	bids: z.array(z.tuple([z.number(), z.number()])),
	asks: z.array(z.tuple([z.number(), z.number()])),
	mid: z.number().nullable().optional(),
	splines: z.array(SplineSchema).optional()
});
const OrderbookQueryParamsSchema = z.object({
	includeSplines: z.boolean().optional(),
	bypassExecutionBand: z.boolean().optional()
});
const OrderbookResponseSchema = z.object({
	bids: z.array(z.tuple([
		z.number(),
		z.number(),
		z.number()
	])),
	asks: z.array(z.tuple([
		z.number(),
		z.number(),
		z.number()
	])),
	mid: z.number(),
	symbol: z.string(),
	timestamp: z.number()
});

//#endregion
//#region src/api/orderbook/client.ts
var V1OrderbookClient = class {
	constructor(http) {
		this.http = http;
	}
	async getOrderbook(symbol, params) {
		return get(this.http, `/v1/view/orderbook/${encodeURIComponent(symbol)}`, OrderbookViewSchema, { params: compactParams(params) });
	}
};

//#endregion
//#region src/flight/core/constants.ts
const FLIGHT_PROGRAM_ADDRESS = address("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W");
const resolveFlightInstructionAddresses = (input = {}) => ({
	programAddress: input.programAddress ?? FLIGHT_PROGRAM_ADDRESS,
	phoenixProgramAddress: input.phoenixProgramAddress ?? getPhoenixProgramAddress({ phoenixEnv: input.phoenixEnv }),
	systemProgramAddress: input.systemProgramAddress ?? SYSTEM_PROGRAM_ADDRESS
});
const getFlightProgramAddress = (input = {}) => resolveFlightInstructionAddresses(input).programAddress;
const getFlightInstructionAddresses = (input = {}) => resolveFlightInstructionAddresses(input);
const flightInstructionAddresses = (addresses) => ({
	programAddress: addresses.flightProgramAddress,
	phoenixProgramAddress: addresses.phoenixProgramAddress,
	systemProgramAddress: addresses.systemProgramAddress
});
const clientFlightInstructionAddresses = (client) => flightInstructionAddresses(client.addresses);
const GLOBAL_STATE_SEED = "global_state";
const BUILDER_STATE_SEED = "builder_state";

//#endregion
//#region src/flight/core/discriminants.ts
const FLIGHT_DISCRIMINANTS = {
	INIT: sha2_const("global:init"),
	NAME_SUCCESSOR: sha2_const("global:name_successor"),
	CLAIM_SUCCESSOR: sha2_const("global:claim_successor"),
	UPDATE_GLOBAL_STATE: sha2_const("global:update_global_state"),
	UPDATE_BUILDER_STATUS: sha2_const("global:update_builder_status"),
	REGISTER_BUILDER: sha2_const("global:register_builder"),
	UPDATE_FEE: sha2_const("global:update_fee"),
	PROXY_INSTRUCTION: sha2_const("global:proxy_instruction"),
	PROXY_INSTRUCTION_WITH_FEE_OVERRIDE: sha2_const("global:proxy_instruction_with_fee_override")
};
const FLIGHT_ACCOUNT_DISCRIMINANTS = {
	GLOBAL_STATE: sha2_const("account:global_state"),
	BUILDER_STATE: sha2_const("account:builder_state")
};

//#endregion
//#region src/flight/core/ixBuilders/ProxyInstruction/codec.ts
const getProxyInstructionPrefixEncoder = () => getConstantEncoder(FLIGHT_DISCRIMINANTS.PROXY_INSTRUCTION);
const getProxyInstructionWithFeeOverridePrefixEncoder = () => getConstantEncoder(FLIGHT_DISCRIMINANTS.PROXY_INSTRUCTION_WITH_FEE_OVERRIDE);
const getProxyInstructionWithFeeOverrideParamsEncoder = () => getStructEncoder([["feeBpsOverride", getOptionToNullEncoder(getU64Encoder())]]);
const getProxyInstructionWithFeeOverrideParamsDecoder = () => getStructDecoder([["feeBpsOverride", getOptionToNullDecoder(getU64Decoder())]]);
const getProxyInstructionWithFeeOverrideParamsCodec = () => combineCodec(getProxyInstructionWithFeeOverrideParamsEncoder(), getProxyInstructionWithFeeOverrideParamsDecoder());
const encodeProxyInstructionData = (innerInstructionData = new Uint8Array(0)) => {
	const prefix = getProxyInstructionPrefixEncoder().encode(void 0);
	const data = new Uint8Array(prefix.length + innerInstructionData.length);
	data.set(prefix, 0);
	data.set(innerInstructionData, prefix.length);
	return data;
};
const encodeProxyInstructionWithFeeOverrideData = (feeBpsOverride, innerInstructionData = new Uint8Array(0)) => {
	const prefix = getProxyInstructionWithFeeOverridePrefixEncoder().encode(void 0);
	const params = getProxyInstructionWithFeeOverrideParamsEncoder().encode({ feeBpsOverride });
	const data = new Uint8Array(prefix.length + params.length + innerInstructionData.length);
	data.set(prefix, 0);
	data.set(params, prefix.length);
	data.set(innerInstructionData, prefix.length + params.length);
	return data;
};

//#endregion
//#region src/flight/pdas.ts
const getFlightGlobalStateAddress = async (phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: FLIGHT_PROGRAM_ADDRESS,
		seeds: [getBase58Encoder().encode(phoenixProgramAddress), GLOBAL_STATE_SEED]
	});
	return pda;
};
const getFlightBuilderStateAddress = async (authority, phoenixProgramAddress = getPhoenixProgramAddress()) => {
	const [pda] = await getProgramDerivedAddress({
		programAddress: FLIGHT_PROGRAM_ADDRESS,
		seeds: [
			getBase58Encoder().encode(phoenixProgramAddress),
			getBase58Encoder().encode(authority),
			BUILDER_STATE_SEED
		]
	});
	return pda;
};

//#endregion
//#region src/flight/core/ixBuilders/ProxyInstruction/ix.ts
const MAX_BASIS_POINTS = 10000n;
const buildProxyInstructionIx = async (params) => {
	const { programAddress, phoenixProgramAddress } = getFlightInstructionAddresses(params);
	validate$2(params, phoenixProgramAddress);
	const [globalStateAccount, builderStateAccount] = await Promise.all([getFlightGlobalStateAddress(phoenixProgramAddress), getFlightBuilderStateAddress(params.builderAuthority, phoenixProgramAddress)]);
	const accounts = [
		generateReadonlyAccount(globalStateAccount),
		generateReadonlyAccount(phoenixProgramAddress),
		generateReadonlyAccount(params.builderAuthority),
		generateWritableAccount(params.builderTraderAccount),
		generateReadonlyAccount(builderStateAccount),
		generateReadonlyAccount(params.traderWallet),
		...params.innerInstruction.accounts ?? []
	];
	const innerInstructionData = params.innerInstruction.data ?? new Uint8Array(0);
	return {
		programAddress,
		accounts,
		data: params.feeBpsOverride == null ? encodeProxyInstructionData(innerInstructionData) : encodeProxyInstructionWithFeeOverrideData(params.feeBpsOverride, innerInstructionData)
	};
};
const validate$2 = (params, phoenixProgramAddress) => {
	if (!params.builderAuthority) throw new Error("Builder authority is required");
	if (!params.builderTraderAccount) throw new Error("Builder trader account is required");
	if (!params.traderWallet) throw new Error("Trader wallet is required");
	if (!params.innerInstruction?.programAddress) throw new Error("Inner instruction program address is required");
	if (params.feeBpsOverride != null) {
		if (params.feeBpsOverride < 0n || params.feeBpsOverride > MAX_BASIS_POINTS) throw new Error("Fee bps override must be in the range 0..=10000");
	}
	if (params.innerInstruction.programAddress !== phoenixProgramAddress) throw new Error("Inner instruction program address must match phoenix program address");
};

//#endregion
//#region src/flight/core/ixBuilders/RegisterBuilder/codec.ts
const getRegisterBuilderParamsEncoder = () => getStructEncoder([
	["traderPdaIndex", getU8Encoder()],
	["traderSubaccountIndex", getU8Encoder()],
	["feeBps", getU64Encoder()]
]);
const getRegisterBuilderParamsDecoder = () => getStructDecoder([
	["traderPdaIndex", getU8Decoder()],
	["traderSubaccountIndex", getU8Decoder()],
	["feeBps", getU64Decoder()]
]);
const getRegisterBuilderParamsCodec = () => combineCodec(getRegisterBuilderParamsEncoder(), getRegisterBuilderParamsDecoder());
const getRegisterBuilderInstructionEncoder = () => getHiddenPrefixEncoder(getRegisterBuilderParamsEncoder(), [getConstantEncoder(FLIGHT_DISCRIMINANTS.REGISTER_BUILDER)]);
const getRegisterBuilderInstructionDecoder = () => getHiddenPrefixDecoder(getRegisterBuilderParamsDecoder(), [getConstantDecoder(FLIGHT_DISCRIMINANTS.REGISTER_BUILDER)]);
const getRegisterBuilderInstructionCodec = () => combineCodec(getRegisterBuilderInstructionEncoder(), getRegisterBuilderInstructionDecoder());

//#endregion
//#region src/flight/core/ixBuilders/RegisterBuilder/ix.ts
const buildRegisterBuilderIx = async (params) => {
	validate$1(params);
	const { programAddress, phoenixProgramAddress, systemProgramAddress } = getFlightInstructionAddresses(params);
	const traderPdaIndex = params.traderPdaIndex ?? 0;
	const traderSubaccountIndex = params.traderSubaccountIndex ?? 0;
	const [globalStateAccount, builderStateAccount, traderAccount] = await Promise.all([
		getFlightGlobalStateAddress(phoenixProgramAddress),
		getFlightBuilderStateAddress(params.traderAuthority, phoenixProgramAddress),
		getPhoenixTraderSubaccountAddress({
			authority: params.traderAuthority,
			traderPdaIndex,
			subaccountIndex: traderSubaccountIndex,
			phoenixProgramAddress
		})
	]);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(globalStateAccount),
			generateReadonlyAccount(phoenixProgramAddress),
			generateWritableSignerAccount(params.traderAuthority),
			generateWritableAccount(traderAccount),
			generateWritableAccount(builderStateAccount),
			generateReadonlyAccount(systemProgramAddress)
		],
		data: getRegisterBuilderInstructionEncoder().encode({
			traderPdaIndex,
			traderSubaccountIndex,
			feeBps: params.feeBps
		})
	};
};
const validate$1 = (params) => {
	if (!params.traderAuthority) throw new Error("Trader authority is required");
	if (params.feeBps < 0n) throw new Error("Fee BPS cannot be negative");
	if (params.traderPdaIndex !== void 0 && (params.traderPdaIndex < 0 || params.traderPdaIndex > 255)) throw new Error("Trader PDA index must be between 0 and 255");
	if (params.traderSubaccountIndex !== void 0 && (params.traderSubaccountIndex < 0 || params.traderSubaccountIndex > 255)) throw new Error("Trader subaccount index must be between 0 and 255");
};

//#endregion
//#region src/flight/core/ixBuilders/UpdateFee/codec.ts
const getUpdateFeeParamsEncoder = () => getU64Encoder();
const getUpdateFeeParamsDecoder = () => getU64Decoder();
const getUpdateFeeParamsCodec = () => combineCodec(getUpdateFeeParamsEncoder(), getUpdateFeeParamsDecoder());
const getUpdateFeeInstructionEncoder = () => getHiddenPrefixEncoder(getUpdateFeeParamsEncoder(), [getConstantEncoder(FLIGHT_DISCRIMINANTS.UPDATE_FEE)]);
const getUpdateFeeInstructionDecoder = () => getHiddenPrefixDecoder(getUpdateFeeParamsDecoder(), [getConstantDecoder(FLIGHT_DISCRIMINANTS.UPDATE_FEE)]);
const getUpdateFeeInstructionCodec = () => combineCodec(getUpdateFeeInstructionEncoder(), getUpdateFeeInstructionDecoder());

//#endregion
//#region src/flight/core/ixBuilders/UpdateFee/ix.ts
const buildUpdateFeeIx = async (params) => {
	validate(params);
	const { programAddress, phoenixProgramAddress } = getFlightInstructionAddresses(params);
	const [globalStateAccount, builderStateAccount] = await Promise.all([getFlightGlobalStateAddress(phoenixProgramAddress), getFlightBuilderStateAddress(params.traderAuthority, phoenixProgramAddress)]);
	return {
		programAddress,
		accounts: [
			generateReadonlyAccount(globalStateAccount),
			generateReadonlyAccount(phoenixProgramAddress),
			generateReadonlySignerAccount(params.traderAuthority),
			generateWritableAccount(builderStateAccount)
		],
		data: getUpdateFeeInstructionEncoder().encode(params.feeBps)
	};
};
const validate = (params) => {
	if (!params.traderAuthority) throw new Error("Trader authority is required");
	if (params.feeBps < 0n) throw new Error("Fee BPS cannot be negative");
};

//#endregion
//#region src/flight/helper.ts
const hasDiscriminant = (data, discriminant) => {
	if (!data || data.length < discriminant.length) return false;
	for (let index = 0; index < discriminant.length; index += 1) if (data[index] !== discriminant[index]) return false;
	return true;
};
const isFlightRoutableInstruction = (instruction) => hasDiscriminant(instruction.data, DISCRIMINANTS.PLACE_MARKET_ORDER) || hasDiscriminant(instruction.data, DISCRIMINANTS.PLACE_LIMIT_ORDER) || hasDiscriminant(instruction.data, DISCRIMINANTS.PLACE_STOP_LOSS) || hasDiscriminant(instruction.data, DISCRIMINANTS.PLACE_POSITION_CONDITIONAL_ORDER) || hasDiscriminant(instruction.data, DISCRIMINANTS.PLACE_ATTACHED_CONDITIONAL_ORDER) || hasDiscriminant(instruction.data, DISCRIMINANTS.PLACE_LIMIT_ORDER_WITH_CONDITIONALS);

//#endregion
//#region src/flight/client.ts
const resolvePhoenixFlightFeeCollectorTraderAddress = async (config, deriveTraderAddress) => {
	return deriveTraderAddress(config.builderPdaIndex ?? 0, config.builderSubaccountIndex ?? 0);
};
const resolvePhoenixFlightOrderRequestFields = async (config, deriveTraderAddress) => ({
	flightBuilderAuthority: config.builderAuthority,
	flightFeeCollectorTrader: await resolvePhoenixFlightFeeCollectorTraderAddress(config, deriveTraderAddress)
});
const wrapInstructionWithFlight = async (params) => {
	if (!isFlightRoutableInstruction(params.phoenixInstruction)) return params.phoenixInstruction;
	return buildProxyInstructionIx({
		phoenixProgramAddress: params.phoenixProgramAddress,
		builderAuthority: params.flight.builderAuthority,
		builderTraderAccount: await resolvePhoenixFlightFeeCollectorTraderAddress(params.flight, params.resolveFeeCollectorTraderAddress),
		traderWallet: params.authority,
		feeBpsOverride: params.flight.feeBpsOverride,
		innerInstruction: params.phoenixInstruction
	});
};
var PhoenixFlightClient = class {
	builderAuthority;
	builderPdaIndex;
	builderSubaccountIndex;
	feeBpsOverride;
	instructionClient;
	constructor(instructionClient, config) {
		this.instructionClient = instructionClient;
		this.builderAuthority = config.builderAuthority;
		this.builderPdaIndex = config.builderPdaIndex ?? 0;
		this.builderSubaccountIndex = config.builderSubaccountIndex ?? 0;
		this.feeBpsOverride = config.feeBpsOverride ?? null;
	}
	get addresses() {
		return this.instructionClient.addresses;
	}
	get exchange() {
		return this.instructionClient.exchange;
	}
	async fetchAccount(address) {
		return this.instructionClient.fetchAccount(address);
	}
	async tryWrapFlightInstruction(phoenixInstruction, authority) {
		return wrapInstructionWithFlight({
			phoenixInstruction,
			authority,
			phoenixProgramAddress: this.instructionClient.addresses.phoenixProgramAddress,
			flight: this,
			resolveFeeCollectorTraderAddress: (pdaIndex, subaccountIndex) => getPhoenixTraderSubaccountAddress({
				authority: this.builderAuthority,
				traderPdaIndex: pdaIndex,
				subaccountIndex,
				phoenixProgramAddress: this.instructionClient.addresses.phoenixProgramAddress
			})
		});
	}
};
const isFlightClient = (client) => {
	return "builderAuthority" in client && "builderPdaIndex" in client && "builderSubaccountIndex" in client;
};

//#endregion
//#region src/api/orders/types.ts
const toNumber$1 = (value, fieldName) => {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		if (value.trim().length > 0) {
			const parsed = Number(value);
			if (!Number.isNaN(parsed)) return parsed;
		}
		const dateParsed = Date.parse(value);
		if (!Number.isNaN(dateParsed)) return dateParsed;
	}
	throw new Error(`Invalid numeric value for ${fieldName}`);
};
const requireField$1 = (value, fieldName) => {
	if (value === void 0 || value === null) throw new Error(`Missing field ${fieldName} in history response`);
	return value;
};
const isSideValue = (value) => typeof value === "number" && Side[value] !== void 0;
const parseOrderSide = (value) => {
	if (isSideValue(value)) return value;
	if (typeof value === "string") {
		const normalized = value.toLowerCase();
		const sideFromString = {
			buy: Side.Bid,
			bid: Side.Bid,
			sell: Side.Ask,
			ask: Side.Ask
		};
		if (normalized in sideFromString) return sideFromString[normalized];
	}
	throw new Error(`Unsupported order side value: ${String(value)}`);
};
const isOrderStatusValue = (value) => Object.values(OrderStatus).includes(value);
const parseOrderStatus = (value) => {
	if (typeof value === "string") {
		const normalized = value.toLowerCase();
		const status = {
			active: OrderStatus.Active,
			open: OrderStatus.Active,
			[OrderStatus.Filled]: OrderStatus.Filled,
			[OrderStatus.Cancelled]: OrderStatus.Cancelled,
			[OrderStatus.Expired]: OrderStatus.Expired
		}[normalized];
		if (status !== void 0) return status;
	}
	if (isOrderStatusValue(value)) return value;
	throw new Error(`Unsupported order status value: ${String(value)}`);
};
const nullableTimestampSchema = z.union([z.number(), z.string()]).transform((val) => toNumber$1(val, "timestamp")).nullable();
let OrderStatus = /* @__PURE__ */ function(OrderStatus) {
	OrderStatus["Active"] = "active";
	OrderStatus["Filled"] = "filled";
	OrderStatus["Cancelled"] = "cancelled";
	OrderStatus["Expired"] = "expired";
	return OrderStatus;
}({});
const RawOrderHistoryItemSchema = z.object({
	orderSequenceNumber: z.string(),
	marketSymbol: z.string(),
	status: z.union([z.nativeEnum(OrderStatus), z.string()]),
	side: z.union([
		z.nativeEnum(Side),
		z.string(),
		z.number()
	]),
	price: z.string(),
	baseQty: z.string(),
	remainingBaseQty: z.string(),
	filledBaseQty: z.string(),
	isReduceOnly: z.boolean().nullable().optional().default(false),
	isStopLoss: z.boolean().nullable().optional().default(false),
	isStopLossDirection: z.boolean().nullable().optional().default(false),
	placedAt: nullableTimestampSchema.optional(),
	completedAt: nullableTimestampSchema.optional()
}).loose();
const OrderHistoryItemSchema = RawOrderHistoryItemSchema.transform((raw) => ({
	orderSequenceNumber: requireField$1(raw.orderSequenceNumber, "orderHistory.data.orderSequenceNumber"),
	marketSymbol: requireField$1(raw.marketSymbol, "orderHistory.data.marketSymbol"),
	status: parseOrderStatus(raw.status),
	side: parseOrderSide(raw.side),
	price: requireField$1(raw.price, "orderHistory.data.price"),
	baseQty: requireField$1(raw.baseQty, "orderHistory.data.baseQty"),
	remainingBaseQty: requireField$1(raw.remainingBaseQty, "orderHistory.data.remainingBaseQty"),
	filledBaseQty: requireField$1(raw.filledBaseQty, "orderHistory.data.filledBaseQty"),
	isReduceOnly: raw.isReduceOnly ?? false,
	isStopLoss: raw.isStopLoss ?? false,
	isStopLossDirection: raw.isStopLossDirection ?? false,
	placedAt: raw.placedAt ?? null,
	completedAt: raw.completedAt ?? null
}));
const RawOrderHistoryResponseSchema = z.object({
	data: z.array(OrderHistoryItemSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const OrderHistoryResponseSchema = RawOrderHistoryResponseSchema.transform((raw) => ({
	data: raw.data,
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: requireField$1(raw.hasMore, "orderHistory.hasMore")
}));
const ApiInstructionAccountMetaSchema = z.object({
	pubkey: z.string(),
	isSigner: z.boolean(),
	isWritable: z.boolean()
});
const ApiInstructionResponseSchema = z.object({
	data: z.array(z.number().int().min(0).max(255)),
	keys: z.array(ApiInstructionAccountMetaSchema),
	programId: z.string()
});
const PlaceIsolatedOrderEnhancedResponseSchema = z.object({
	instructions: z.array(ApiInstructionResponseSchema),
	estimatedLiquidationPriceUsd: z.number().nullable().optional()
}).transform((raw) => ({
	instructions: raw.instructions,
	estimatedLiquidationPriceUsd: raw.estimatedLiquidationPriceUsd ?? null
}));
const TpSlOrderConfigObjectSchema = z.object({
	takeProfitTriggerPrice: z.number().nullable().optional(),
	takeProfitTriggerPriceInTicks: z.number().int().nonnegative().nullable().optional(),
	takeProfitExecutionPrice: z.number().nullable().optional(),
	takeProfitExecutionPriceInTicks: z.number().int().nonnegative().nullable().optional(),
	stopLossTriggerPrice: z.number().nullable().optional(),
	stopLossTriggerPriceInTicks: z.number().int().nonnegative().nullable().optional(),
	stopLossExecutionPrice: z.number().nullable().optional(),
	stopLossExecutionPriceInTicks: z.number().int().nonnegative().nullable().optional(),
	orderKind: z.string().nullable().optional(),
	numBaseLots: z.number().int().nonnegative().nullable().optional(),
	quantity: z.number().nullable().optional()
});
const TpSlOrderConfigSchema = TpSlOrderConfigObjectSchema;
const PlaceStopLossOrderRequestSchema = TpSlOrderConfigObjectSchema.extend({
	authority: z.string(),
	positionAuthority: z.string().nullable().optional(),
	traderPdaIndex: z.number().int().nonnegative(),
	traderSubaccountIndex: z.number().int().nonnegative().nullable().optional(),
	isIsolated: z.boolean().optional(),
	symbol: z.string(),
	side: z.string(),
	feePayer: z.string().nullable().optional(),
	flightBuilderAuthority: z.string().nullable().optional(),
	flightFeeCollectorTrader: z.string().nullable().optional()
});
const CancelStopLossOrderExecutionDirectionSchema = z.enum(["greater_than", "less_than"]);
const CancelStopLossOrderRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().nullable().optional(),
	traderPdaIndex: z.number().int().nonnegative(),
	traderSubaccountIndex: z.number().int().nonnegative().nullable().optional(),
	isIsolated: z.boolean().optional(),
	symbol: z.string(),
	executionDirection: CancelStopLossOrderExecutionDirectionSchema
});
const ConditionalTriggerRequestSchema = z.object({
	side: z.string(),
	orderKind: z.string().nullable().optional(),
	triggerPrice: z.number().nullable().optional(),
	triggerPriceInTicks: z.number().int().nonnegative().nullable().optional(),
	executionPrice: z.number().nullable().optional(),
	executionPriceInTicks: z.number().int().nonnegative().nullable().optional()
});
const hasConditionalTrigger = (request) => request.greaterTrigger != null || request.lessTrigger != null;
const requiresConditionalTrigger = {
	message: "At least one of greaterTrigger or lessTrigger is required",
	path: ["greaterTrigger"]
};
const PlaceAttachedConditionalOrderRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().nullable().optional(),
	traderPdaIndex: z.number().int().nonnegative(),
	traderSubaccountIndex: z.number().int().nonnegative().nullable().optional(),
	isIsolated: z.boolean().optional(),
	symbol: z.string(),
	feePayer: z.string().nullable().optional(),
	orderSequenceNumber: z.string(),
	orderPriceInTicks: z.number().int().nonnegative(),
	greaterTrigger: ConditionalTriggerRequestSchema.nullable().optional(),
	lessTrigger: ConditionalTriggerRequestSchema.nullable().optional(),
	flightBuilderAuthority: z.string().nullable().optional(),
	flightFeeCollectorTrader: z.string().nullable().optional()
}).refine(hasConditionalTrigger, requiresConditionalTrigger);
const PlacePositionConditionalOrderRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().nullable().optional(),
	traderPdaIndex: z.number().int().nonnegative(),
	traderSubaccountIndex: z.number().int().nonnegative().nullable().optional(),
	isIsolated: z.boolean().optional(),
	symbol: z.string(),
	feePayer: z.string().nullable().optional(),
	greaterTrigger: ConditionalTriggerRequestSchema.nullable().optional(),
	lessTrigger: ConditionalTriggerRequestSchema.nullable().optional(),
	sizePercent: z.number().int().min(1).max(100).nullable().optional(),
	numBaseLots: z.number().int().nonnegative().nullable().optional(),
	quantity: z.number().nullable().optional(),
	flightBuilderAuthority: z.string().nullable().optional(),
	flightFeeCollectorTrader: z.string().nullable().optional()
}).refine(hasConditionalTrigger, requiresConditionalTrigger);
const CancelConditionalOrderExecutionDirectionSchema = z.enum(["greater_than", "less_than"]);
const CancelConditionalOrderRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().optional(),
	traderPdaIndex: z.number().int().nonnegative(),
	traderSubaccountIndex: z.number().int().nonnegative().optional(),
	isIsolated: z.boolean().optional(),
	symbol: z.string(),
	conditionalOrderIndex: z.number().int().positive().max(191),
	executionDirection: CancelConditionalOrderExecutionDirectionSchema
});
const PlaceIsolatedLimitOrderRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().optional(),
	symbol: z.string(),
	side: z.string(),
	priceInTicks: z.number().int().nonnegative().optional(),
	price: z.number().optional(),
	numBaseLots: z.number().int().nonnegative().optional(),
	quantity: z.number().optional(),
	transferAmount: z.number().int().nonnegative().optional(),
	pdaIndex: z.number().int().nonnegative().optional(),
	allowCrossAndIsolatedForAsset: z.boolean().optional(),
	feePayer: z.string().optional(),
	isReduceOnly: z.boolean().optional(),
	isPostOnly: z.boolean().optional(),
	slide: z.boolean().optional(),
	skipTransferToParent: z.boolean().optional(),
	flightBuilderAuthority: z.string().optional(),
	flightFeeCollectorTrader: z.string().optional(),
	tpSl: TpSlOrderConfigSchema.optional()
});
const PlaceIsolatedLimitOrderWithConditionalsRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().nullable().optional(),
	symbol: z.string(),
	side: z.string(),
	priceInTicks: z.number().int().nonnegative().nullable().optional(),
	price: z.number().nullable().optional(),
	numBaseLots: z.number().int().nonnegative().nullable().optional(),
	quantity: z.number().nullable().optional(),
	transferAmount: z.number().int().nonnegative().optional(),
	pdaIndex: z.number().int().nonnegative().nullable().optional(),
	allowCrossAndIsolatedForAsset: z.boolean().nullable().optional(),
	feePayer: z.string().nullable().optional(),
	isPostOnly: z.boolean().nullable().optional(),
	slide: z.boolean().nullable().optional(),
	skipTransferToParent: z.boolean().nullable().optional(),
	greaterTrigger: ConditionalTriggerRequestSchema.nullable().optional(),
	lessTrigger: ConditionalTriggerRequestSchema.nullable().optional(),
	flightBuilderAuthority: z.string().nullable().optional(),
	flightFeeCollectorTrader: z.string().nullable().optional()
}).refine(hasConditionalTrigger, requiresConditionalTrigger);
const PlaceIsolatedMarketOrderRequestSchema = z.object({
	authority: z.string(),
	positionAuthority: z.string().optional(),
	symbol: z.string(),
	side: z.string(),
	numBaseLots: z.number().int().nonnegative().optional(),
	quantity: z.number().optional(),
	transferAmount: z.number().int().nonnegative().optional(),
	maxPriceInTicks: z.number().int().nonnegative().optional(),
	pdaIndex: z.number().int().nonnegative().optional(),
	allowCrossAndIsolatedForAsset: z.boolean().optional(),
	feePayer: z.string().optional(),
	isReduceOnly: z.boolean().optional(),
	skipTransferToParent: z.boolean().optional(),
	flightBuilderAuthority: z.string().optional(),
	flightFeeCollectorTrader: z.string().optional(),
	tpSl: TpSlOrderConfigSchema.optional()
});
const IntendedOrderSchema = z.object({
	orderKind: z.string(),
	side: z.string(),
	priceInTicks: z.number().nullable(),
	priceUsd: z.string().nullable(),
	hasPriceLimit: z.boolean(),
	baseLots: z.number(),
	baseQty: z.string(),
	quoteLotBudget: z.number().nullable(),
	matchLimit: z.number().nullable(),
	lastValidSlot: z.number().nullable(),
	clientOrderId: z.string().nullable(),
	orderFlags: z.number(),
	isReduceOnly: z.boolean(),
	isStopLoss: z.boolean(),
	isStopLossDirection: z.boolean().optional().default(false),
	isConditionalOrder: z.boolean().optional().default(false),
	isPostOnly: z.boolean(),
	isTakeOnly: z.boolean(),
	cancelExisting: z.boolean()
});
const PlacedOrderSchema = z.object({
	orderSequenceNumber: z.number(),
	eventIndex: z.number(),
	side: z.string(),
	price: z.string(),
	baseQty: z.string(),
	lastValidSlot: z.number().nullable(),
	initialSlot: z.number().nullable(),
	orderFlags: z.number().nullable(),
	clientOrderId: z.string().nullable().optional(),
	transactionTimestamp: z.string()
});
const CurrentOrderStateSchema = z.object({
	orderSequenceNumber: z.number(),
	side: z.string(),
	price: z.string(),
	baseQty: z.string(),
	remainingBaseQty: z.string(),
	filledBaseQty: z.string(),
	releasedBaseQty: z.string(),
	orderStatus: z.string(),
	placedAt: z.string().nullable(),
	cancelledAt: z.string().nullable(),
	lastFillAt: z.string().nullable()
});
const OrderHistoryV2ItemSchema = z.object({
	userId: z.number(),
	traderId: z.number(),
	traderPdaIndex: z.number(),
	traderSubaccountIndex: z.number(),
	slot: z.number(),
	slotIndex: z.number(),
	instructionIndex: z.number(),
	eventIndex: z.number(),
	marketSymbol: z.string(),
	instructionType: z.string(),
	orderType: z.string(),
	createdAt: z.string(),
	price: z.string().optional(),
	intended: IntendedOrderSchema,
	fillBeforePlacement: z.object({
		totalBaseQtyFilled: z.string(),
		totalQuoteQtyFilled: z.string(),
		totalTakerFee: z.string(),
		totalNumFills: z.number(),
		numTrades: z.number()
	}).nullable(),
	placedOrder: PlacedOrderSchema.nullable(),
	currentOrderState: CurrentOrderStateSchema.nullable(),
	isReduceOnly: z.boolean(),
	isStopLoss: z.boolean(),
	isStopLossDirection: z.boolean().optional().default(false),
	isConditionalOrder: z.boolean().optional().default(false),
	status: z.string()
});
const OrderHistoryV2ResponseSchema = z.object({
	data: z.array(OrderHistoryV2ItemSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).transform((raw) => ({
	data: raw.data,
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: raw.hasMore
}));
const OrderFillSchema = z.object({
	slot: z.any(),
	slotIndex: z.any().nullable().optional(),
	eventIndex: z.any().nullable().optional(),
	tradeSequenceNumber: z.any().nullable().optional(),
	fillBaseQty: z.any(),
	fillQuoteQty: z.any(),
	makerFee: z.any().nullable().optional(),
	takerFee: z.any().nullable().optional(),
	transactionTimestamp: z.any()
});
const OrderModifiedEventSchema = z.object({
	eventIndex: z.any().nullable().optional(),
	slot: z.any(),
	slotIndex: z.any().nullable().optional(),
	price: z.any().nullable().optional(),
	baseLotsReleased: z.any().nullable().optional(),
	reason: z.string().nullable().optional(),
	transactionTimestamp: z.any()
});
const PnLEventSchema = z.object({
	slot: z.any(),
	slotIndex: z.any().nullable().optional(),
	eventIndex: z.any().nullable().optional(),
	realizedPnl: z.any().nullable().optional(),
	fundingPayment: z.any().nullable().optional(),
	baseLotsBefore: z.any().nullable().optional(),
	baseLotsAfter: z.any().nullable().optional(),
	virtualQuoteLotsBefore: z.any().nullable().optional(),
	virtualQuoteLotsAfter: z.any().nullable().optional(),
	transactionTimestamp: z.any()
});
const OrderDetailsResponseSchema = z.object({
	userId: z.number().nullable().optional(),
	traderId: z.number().nullable().optional(),
	traderPdaIndex: z.number().nullable().optional(),
	traderSubaccountIndex: z.number().nullable().optional(),
	slot: z.number().nullable().optional(),
	slotIndex: z.number().nullable().optional(),
	instructionIndex: z.number().nullable().optional(),
	eventIndex: z.number().nullable().optional(),
	marketSymbol: z.string().nullable().optional(),
	instructionType: z.string().nullable().optional(),
	orderType: z.string().nullable().optional(),
	createdAt: z.string().nullable().optional(),
	intended: IntendedOrderSchema.nullable().optional(),
	fillBeforePlacement: z.array(z.unknown()).nullable().optional(),
	placedOrder: PlacedOrderSchema.nullable().optional(),
	currentOrderState: CurrentOrderStateSchema.nullable().optional(),
	fills: z.array(OrderFillSchema).nullable().optional(),
	events: z.array(OrderModifiedEventSchema).nullable().optional(),
	pnls: z.array(PnLEventSchema).nullable().optional()
}).transform((raw) => raw);

//#endregion
//#region src/api/orders/client.ts
const buildOrderHistoryQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.traderPdaIndex !== void 0) params.traderPdaIndex = request.traderPdaIndex;
	if (request.marketSymbol) params.marketSymbol = request.marketSymbol;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.cursor) params.cursor = request.cursor;
	if (request.privyId) params.privyId = request.privyId;
	if (request.orderStatus) params.orderStatus = request.orderStatus;
	return Object.keys(params).length > 0 ? params : void 0;
};
const buildOrderHistoryV2Query = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.marketSymbol) params.market_symbol = request.marketSymbol;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.cursor) params.cursor = request.cursor;
	if (request.startTime) params.start_time = request.startTime.toISOString();
	if (request.endTime) params.end_time = request.endTime.toISOString();
	return Object.keys(params).length > 0 ? params : void 0;
};
const toInstruction = (apiInstruction) => ({
	programAddress: address(apiInstruction.programId),
	accounts: apiInstruction.keys.map((account) => ({
		address: address(account.pubkey),
		role: account.isSigner ? account.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER : account.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY
	})),
	data: Uint8Array.from(apiInstruction.data)
});
const resolveDefaultFlightFeeCollectorTrader = async (defaultFlight, requestFlightBuilderAuthority) => {
	if (requestFlightBuilderAuthority !== void 0 && requestFlightBuilderAuthority !== defaultFlight.config.builderAuthority) return defaultFlight.resolveFeeCollectorTraderAddress(requestFlightBuilderAuthority);
	return resolvePhoenixFlightFeeCollectorTraderAddress(defaultFlight.config, () => defaultFlight.resolveFeeCollectorTraderAddress());
};
const withDefaultFlightOrderRouting = async (request, defaultFlight) => {
	if (!defaultFlight) return request;
	const flightBuilderAuthority = request.flightBuilderAuthority ?? defaultFlight.config.builderAuthority;
	const requestFlightBuilderAuthority = request.flightBuilderAuthority ?? void 0;
	const flightFeeCollectorTrader = request.flightFeeCollectorTrader ?? await resolveDefaultFlightFeeCollectorTrader(defaultFlight, requestFlightBuilderAuthority);
	return {
		...request,
		flightBuilderAuthority,
		flightFeeCollectorTrader
	};
};
var V1OrdersClient = class {
	constructor(http, config = {}) {
		this.http = http;
		this.config = config;
	}
	async getTraderOrderHistory(authority, request) {
		return get(this.http, `/v1/trader/${encodeURIComponent(authority)}/order-history`, OrderHistoryResponseSchema, { params: buildOrderHistoryQuery(request) });
	}
	async getTraderOrderHistoryV2(traderPubkey, request) {
		return get(this.http, `/v1/traders/${encodeURIComponent(traderPubkey)}/orders_v2`, OrderHistoryV2ResponseSchema, { params: buildOrderHistoryV2Query(request) });
	}
	async cancelConditionalOrder(request) {
		return (await post(this.http, "/v1/ix/cancel-conditional-order", ApiInstructionResponseSchema.array(), CancelConditionalOrderRequestSchema.parse(request))).map(toInstruction);
	}
	async placeStopLossOrder(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		return (await post(this.http, "/v1/ix/place-stop-loss-order", ApiInstructionResponseSchema.array(), PlaceStopLossOrderRequestSchema.parse(routedRequest))).map(toInstruction);
	}
	async cancelStopLossOrder(request) {
		return (await post(this.http, "/v1/ix/cancel-stop-loss-order", ApiInstructionResponseSchema.array(), CancelStopLossOrderRequestSchema.parse(request))).map(toInstruction);
	}
	async placeAttachedConditionalOrder(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		return (await post(this.http, "/v1/ix/place-attached-conditional-order", ApiInstructionResponseSchema.array(), PlaceAttachedConditionalOrderRequestSchema.parse(routedRequest))).map(toInstruction);
	}
	async placePositionConditionalOrder(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		return (await post(this.http, "/v1/ix/place-position-conditional-order", ApiInstructionResponseSchema.array(), PlacePositionConditionalOrderRequestSchema.parse(routedRequest))).map(toInstruction);
	}
	async placeIsolatedLimitOrder(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		return (await post(this.http, "/v1/ix/place-isolated-limit-order", ApiInstructionResponseSchema.array(), PlaceIsolatedLimitOrderRequestSchema.parse(routedRequest))).map(toInstruction);
	}
	async placeIsolatedLimitOrderWithConditionals(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		return (await post(this.http, "/v1/ix/place-isolated-limit-order-with-conditionals", ApiInstructionResponseSchema.array(), PlaceIsolatedLimitOrderWithConditionalsRequestSchema.parse(routedRequest))).map(toInstruction);
	}
	async placeIsolatedLimitOrderEnhanced(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		const response = await post(this.http, "/v1/ix/place-isolated-limit-order-enhanced", PlaceIsolatedOrderEnhancedResponseSchema, PlaceIsolatedLimitOrderRequestSchema.parse(routedRequest));
		return {
			instructions: response.instructions.map(toInstruction),
			estimatedLiquidationPriceUsd: response.estimatedLiquidationPriceUsd
		};
	}
	async placeIsolatedMarketOrder(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		return (await post(this.http, "/v1/ix/place-isolated-market-order", ApiInstructionResponseSchema.array(), PlaceIsolatedMarketOrderRequestSchema.parse(routedRequest))).map(toInstruction);
	}
	async placeIsolatedMarketOrderEnhanced(request) {
		const routedRequest = await withDefaultFlightOrderRouting(request, this.config.defaultFlight);
		const response = await post(this.http, "/v1/ix/place-isolated-market-order-enhanced", PlaceIsolatedOrderEnhancedResponseSchema, PlaceIsolatedMarketOrderRequestSchema.parse(routedRequest));
		return {
			instructions: response.instructions.map(toInstruction),
			estimatedLiquidationPriceUsd: response.estimatedLiquidationPriceUsd
		};
	}
};

//#endregion
//#region src/types/trader.ts
const zSymbol = z.string().transform(symbol);
const zAuthority = z.string().transform((value) => value);
let RiskState = /* @__PURE__ */ function(RiskState) {
	RiskState["Healthy"] = "healthy";
	RiskState["Unhealthy"] = "unhealthy";
	RiskState["Underwater"] = "underwater";
	RiskState["ZeroCollateralNoPositions"] = "zeroCollateralNoPositions";
	return RiskState;
}({});
let RiskTier = /* @__PURE__ */ function(RiskTier) {
	RiskTier["Safe"] = "safe";
	RiskTier["AtRisk"] = "atRisk";
	RiskTier["Cancellable"] = "cancellable";
	RiskTier["Liquidatable"] = "liquidatable";
	RiskTier["BackstopLiquidatable"] = "backstopLiquidatable";
	RiskTier["HighRisk"] = "highRisk";
	return RiskTier;
}({});
const PositionSchema = z.object({
	symbol: zSymbol,
	positionSize: TokenAmountSchema,
	virtualQuotePosition: TokenAmountSchema,
	entryPrice: TokenAmountSchema,
	unrealizedPnl: TokenAmountSchema,
	discountedUnrealizedPnl: TokenAmountSchema.optional(),
	positionInitialMargin: TokenAmountSchema,
	initialMargin: TokenAmountSchema,
	maintenanceMargin: TokenAmountSchema,
	backstopMargin: TokenAmountSchema,
	limitOrderMargin: TokenAmountSchema,
	positionValue: TokenAmountSchema,
	unsettledFunding: TokenAmountSchema,
	accumulatedFunding: TokenAmountSchema,
	liquidationPrice: TokenAmountSchema,
	takeProfitPrice: TokenAmountSchema.nullable().optional(),
	stopLossPrice: TokenAmountSchema.nullable().optional()
});
const LimitOrderSchema = z.object({
	price: TokenAmountSchema,
	side: z.union([
		z.enum([
			"bid",
			"ask",
			"Bid",
			"Ask",
			"buy",
			"sell",
			"Buy",
			"Sell"
		]),
		z.literal(0),
		z.literal(1)
	]).transform((value) => {
		if (typeof value === "number") return value === 0 ? side("bid") : side("ask");
		return side(value);
	}),
	orderSequenceNumber: z.string(),
	initialTradeSize: TokenAmountSchema,
	tradeSizeRemaining: TokenAmountSchema,
	marginRequirement: TokenAmountSchema,
	marginFactor: TokenAmountSchema,
	isReduceOnly: z.boolean(),
	isStopLoss: z.boolean().optional().default(false),
	isStopLossDirection: z.boolean().optional().default(false)
});
const CapabilityAccessSchema = z.object({
	immediate: z.boolean(),
	viaColdActivation: z.boolean().optional().default(false)
});
const TraderCapabilitiesSchema = z.object({
	placeLimitOrder: CapabilityAccessSchema,
	placeMarketOrder: CapabilityAccessSchema,
	riskIncreasingTrade: CapabilityAccessSchema,
	riskReducingTrade: CapabilityAccessSchema,
	depositCollateral: CapabilityAccessSchema,
	withdrawCollateral: CapabilityAccessSchema
});
const TraderViewSchema = z.object({
	flags: z.number(),
	state: z.string(),
	capabilities: TraderCapabilitiesSchema,
	traderKey: zAuthority,
	slot: z.number(),
	slotIndex: z.number(),
	traderPdaIndex: z.number(),
	traderSubaccountIndex: z.number(),
	authority: zAuthority,
	collateralBalance: TokenAmountSchema,
	effectiveCollateral: TokenAmountSchema,
	effectiveCollateralForWithdrawals: TokenAmountSchema,
	unsettledFundingOwed: TokenAmountSchema,
	accumulatedFunding: TokenAmountSchema,
	portfolioValue: TokenAmountSchema,
	maintenanceMargin: TokenAmountSchema,
	cancelMargin: TokenAmountSchema,
	initialMargin: TokenAmountSchema,
	initialMarginForWithdrawals: TokenAmountSchema,
	unrealizedPnl: TokenAmountSchema,
	discountedUnrealizedPnl: TokenAmountSchema,
	riskState: z.enum(RiskState),
	riskTier: z.enum(RiskTier),
	positions: z.array(PositionSchema),
	limitOrders: z.record(z.string(), z.array(LimitOrderSchema)).transform((limitOrders) => Object.fromEntries(Object.entries(limitOrders).map(([marketSymbol, orders]) => [symbol(marketSymbol), orders]))),
	maxPositions: z.number(),
	lastDepositSlot: z.number().default(0),
	isInActiveTraders: z.boolean(),
	makerFeeOverrideMultiplier: z.number().default(1),
	takerFeeOverrideMultiplier: z.number().default(1)
}).transform((trader) => ({
	...trader,
	verifyCapabilities() {
		if (!this.capabilities.placeLimitOrder.immediate && !this.capabilities.placeLimitOrder.viaColdActivation) return false;
		return [
			this.capabilities.placeMarketOrder,
			this.capabilities.riskIncreasingTrade,
			this.capabilities.riskReducingTrade,
			this.capabilities.depositCollateral,
			this.capabilities.withdrawCollateral
		].every((cap) => cap.immediate || cap.viaColdActivation);
	}
}));

//#endregion
//#region src/api/traders/types.ts
const TraderCapabilityDescriptorSchema = z.object({
	key: z.string(),
	displayName: z.string(),
	description: z.string(),
	deprecated: z.boolean().optional().default(false)
});
const TraderCapabilitiesMetadataSchema = z.object({ capabilities: z.array(TraderCapabilityDescriptorSchema) });
const ActiveTraderViewSchema = z.object({
	slot: z.number(),
	traders: z.array(TraderViewSchema)
});
const TraderStateResponseSchema = z.object({
	slot: z.number(),
	slotIndex: z.number(),
	authority: z.string(),
	pdaIndex: z.number(),
	traders: z.array(TraderViewSchema)
});
const MarketPositionSnapshotSchema = z.object({
	baseLots: z.string(),
	quoteLots: z.string(),
	positionValue: z.string(),
	initialMargin: z.string()
});
const PortfolioValueDataPointSchema = z.object({
	timestamp: z.number(),
	startTime: z.number(),
	endTime: z.number(),
	value: z.number(),
	positions: z.record(z.string(), MarketPositionSnapshotSchema).nullable().optional()
});
const PnlDataPointSchema = z.object({
	timestamp: z.number(),
	startTime: z.number(),
	endTime: z.number(),
	cumulativePnl: z.number(),
	unrealizedPnl: z.number(),
	cumulativeFundingPayment: z.number(),
	cumulativeTakerFee: z.number()
});
const TraderMarketPnLPointSchema = z.object({
	timestamp: z.number(),
	startTime: z.number(),
	endTime: z.number(),
	realizedPnl: z.number(),
	cumulativePnl: z.number(),
	cumulativeFundingPayment: z.number(),
	totalTakerFee: z.number(),
	cumulativeTakerFee: z.number(),
	unrealizedPnl: z.number(),
	baseLots: z.number(),
	virtualQuoteLots: z.number(),
	markPrice: z.number()
});
const TraderMarketPnLSeriesSchema = z.object({
	marketId: z.number(),
	symbol: z.string(),
	tickSize: z.number(),
	baseDecimals: z.number(),
	points: z.array(TraderMarketPnLPointSchema)
});
const EscrowActionViewSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("noop") }), z.object({
	kind: z.literal("cash"),
	amount: z.number()
})]);
const PendingEscrowRequestViewSchema = z.object({
	sequenceNumber: z.number(),
	senderAuthority: z.string(),
	senderPdaIndex: z.number(),
	senderSubaccountIndex: z.number(),
	receiverPdaIndex: z.number(),
	receiverSubaccountIndex: z.number(),
	expirationOffset: z.number().nullable(),
	initialSlot: z.number(),
	actions: z.array(EscrowActionViewSchema)
});

//#endregion
//#region src/api/traders/traderState.ts
const numericBigint = (field) => z.union([
	z.bigint(),
	z.number().int(),
	z.string()
]).transform((value, ctx) => {
	try {
		return BigInt(value);
	} catch {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: `${field} must be a bigint-compatible number`
		});
		return z.NEVER;
	}
});
const TraderStateTriggerSchema = z.object({
	triggerPriceTicks: z.string(),
	executionPriceTicks: z.string(),
	side: z.enum(["bid", "ask"]),
	kind: z.enum(["ioc", "limit"])
});
const TraderStateTakeProfitTriggerSchema = z.object({
	takeProfitId: z.string(),
	trigger: TraderStateTriggerSchema,
	status: z.string()
});
const TraderStateStopLossTriggerSchema = z.object({
	stopLossId: z.string(),
	trigger: TraderStateTriggerSchema,
	status: z.string()
});
const TraderStateConditionalTriggerSchema = TraderStateTriggerSchema.and(z.object({
	attachedOrderSequenceNumber: z.string().nullable().optional(),
	maxSizeLots: z.string(),
	fillableSizeLots: z.string(),
	filledSizeLots: z.string(),
	usePercent: z.boolean(),
	percent: z.number()
}));
const TraderStateConditionalTakeProfitTriggerSchema = z.object({
	conditionalTakeProfitId: z.string(),
	trigger: TraderStateConditionalTriggerSchema,
	status: z.string()
});
const TraderStateConditionalStopLossTriggerSchema = z.object({
	conditionalStopLossId: z.string(),
	trigger: TraderStateConditionalTriggerSchema,
	status: z.string()
});
const TraderStateCapabilitiesSchema = z.object({
	flags: z.number(),
	state: z.enum([
		"uninitialized",
		"cold",
		"active",
		"reduceOnly",
		"frozen"
	]),
	capabilities: TraderCapabilitiesSchema
});
const CooldownStatusSchema = z.object({
	lastDepositSlot: z.number(),
	cooldownPeriodInSlots: z.number()
});
const TraderStatePositionRowSchema = z.object({
	positionSequenceNumber: z.string(),
	basePositionLots: z.string(),
	basePositionUnits: z.string().optional(),
	entryPriceTicks: z.string(),
	entryPriceUsd: z.string().optional(),
	virtualQuotePositionLots: z.string(),
	unsettledFundingQuoteLots: z.string(),
	accumulatedFundingQuoteLots: z.string(),
	takeProfitTriggers: z.array(TraderStateTakeProfitTriggerSchema),
	stopLossTriggers: z.array(TraderStateStopLossTriggerSchema),
	conditionalTakeProfitTriggers: z.array(TraderStateConditionalTakeProfitTriggerSchema),
	conditionalStopLossTriggers: z.array(TraderStateConditionalStopLossTriggerSchema)
});
const TraderStatePositionSnapshotSchema = z.object({
	symbol: z.string(),
	positionSequenceNumber: z.string(),
	basePositionLots: z.string(),
	basePositionUnits: z.string().optional(),
	entryPriceTicks: z.string(),
	entryPriceUsd: z.string().optional(),
	virtualQuotePositionLots: z.string(),
	unsettledFundingQuoteLots: z.string(),
	accumulatedFundingQuoteLots: z.string(),
	takeProfitTriggers: z.array(TraderStateTakeProfitTriggerSchema),
	stopLossTriggers: z.array(TraderStateStopLossTriggerSchema),
	conditionalTakeProfitTriggers: z.array(TraderStateConditionalTakeProfitTriggerSchema),
	conditionalStopLossTriggers: z.array(TraderStateConditionalStopLossTriggerSchema)
});
const TraderStateMarketLimitOrderRowSchema = z.object({
	change: z.enum(["updated", "closed"]).optional(),
	orderSequenceNumber: z.string(),
	side: z.enum(["bid", "ask"]),
	orderType: z.string(),
	conditionalKind: z.string().nullable().optional(),
	priceTicks: z.string(),
	priceUsd: z.string(),
	sizeRemainingLots: z.string(),
	sizeRemainingUnits: z.string().optional(),
	initialSizeLots: z.string(),
	reduceOnly: z.boolean(),
	isStopLoss: z.boolean().optional().default(false),
	isStopLossDirection: z.boolean().optional().default(false),
	isConditionalOrder: z.boolean().optional().default(false),
	status: z.string()
});
const TraderStateLimitOrderEventSchema = z.object({
	symbol: z.string(),
	orders: z.array(TraderStateMarketLimitOrderRowSchema).default([])
});
const TraderStatePositionDeltaSchema = z.object({
	symbol: z.string(),
	change: z.enum(["updated", "closed"]),
	position: TraderStatePositionRowSchema.optional()
});
const TraderStateTickRegionSchema = z.object({
	startPriceUsd: z.string().optional().default("0"),
	endPriceUsd: z.string().optional().default("0"),
	densityLotsPerTick: z.string(),
	totalSizeLots: z.string(),
	filledSizeLots: z.string()
});
const TraderStateSplineRowSchema = z.object({
	midPriceTicks: z.string(),
	midPriceUsd: z.string().optional().default("0"),
	bidFilledAmountLots: z.string(),
	askFilledAmountLots: z.string(),
	bidRegions: z.array(TraderStateTickRegionSchema).default([]),
	askRegions: z.array(TraderStateTickRegionSchema).default([])
});
const TraderStateSplineSnapshotSchema = z.object({
	symbol: z.string(),
	midPriceTicks: z.string(),
	midPriceUsd: z.string().optional().default("0"),
	bidFilledAmountLots: z.string(),
	askFilledAmountLots: z.string(),
	bidRegions: z.array(TraderStateTickRegionSchema).default([]),
	askRegions: z.array(TraderStateTickRegionSchema).default([])
});
const TraderStateSplineDeltaSchema = z.object({
	symbol: z.string(),
	change: z.enum(["updated", "closed"]),
	spline: TraderStateSplineRowSchema.optional()
});
const TraderStateTriggerRowSchema = z.object({
	takeProfitTriggers: z.array(TraderStateTakeProfitTriggerSchema).default([]),
	stopLossTriggers: z.array(TraderStateStopLossTriggerSchema).default([]),
	conditionalTakeProfitTriggers: z.array(TraderStateConditionalTakeProfitTriggerSchema).default([]),
	conditionalStopLossTriggers: z.array(TraderStateConditionalStopLossTriggerSchema).default([])
});
const TraderStateTriggerSnapshotSchema = z.object({
	symbol: z.string(),
	takeProfitTriggers: z.array(TraderStateTakeProfitTriggerSchema).default([]),
	stopLossTriggers: z.array(TraderStateStopLossTriggerSchema).default([]),
	conditionalTakeProfitTriggers: z.array(TraderStateConditionalTakeProfitTriggerSchema).default([]),
	conditionalStopLossTriggers: z.array(TraderStateConditionalStopLossTriggerSchema).default([])
});
const TraderStateTriggerDeltaSchema = z.object({
	symbol: z.string(),
	change: z.enum(["updated", "closed"]),
	triggers: TraderStateTriggerRowSchema.optional()
});
const TraderStateTradeHistoryDeltaSchema = z.object({
	timestamp: z.number(),
	slot: z.number(),
	slotIndex: z.number(),
	instructionIndex: z.number(),
	eventIndex: z.number(),
	market: z.string(),
	instructionType: z.string(),
	tradeType: z.enum([
		"limit",
		"market",
		"liquidation",
		"adl"
	]),
	fillId: z.string().nullable().optional().default(null),
	baseQtyBefore: z.string(),
	baseQtyAfter: z.string(),
	size: z.string(),
	liquidity: z.enum(["maker", "taker"]),
	price: z.string(),
	fee: z.string(),
	realizedPnl: z.string(),
	signature: z.string().nullable().optional().default(null)
});
const TraderStateOrderHistoryDeltaSchema = z.object({
	timestamp: z.number(),
	slot: z.number(),
	slotIndex: z.number(),
	instructionIndex: z.number(),
	eventIndex: z.number(),
	market: z.string(),
	instructionType: z.string(),
	orderType: z.string(),
	status: z.string(),
	size: z.string(),
	price: z.string(),
	filledSize: z.string()
});
const TraderStateSubaccountSnapshotSchema = z.object({
	subaccountIndex: z.number(),
	sequence: z.number(),
	collateral: z.string(),
	capabilities: TraderStateCapabilitiesSchema.optional(),
	cooldownStatus: CooldownStatusSchema.optional(),
	positions: z.array(TraderStatePositionSnapshotSchema).default([]),
	orders: z.array(TraderStateLimitOrderEventSchema).default([]),
	splines: z.array(TraderStateSplineSnapshotSchema).default([]),
	triggers: z.array(TraderStateTriggerSnapshotSchema).default([])
});
const TraderStateSubaccountDeltaSchema = z.object({
	subaccountIndex: z.number(),
	sequence: z.number(),
	collateral: z.string(),
	capabilities: TraderStateCapabilitiesSchema.optional(),
	cooldownStatus: CooldownStatusSchema.optional(),
	positions: z.array(TraderStatePositionDeltaSchema).default([]),
	orders: z.array(TraderStateLimitOrderEventSchema).default([]),
	splines: z.array(TraderStateSplineDeltaSchema).default([]),
	triggers: z.array(TraderStateTriggerDeltaSchema).default([]),
	tradeHistory: z.array(TraderStateTradeHistoryDeltaSchema).default([]),
	orderHistory: z.array(TraderStateOrderHistoryDeltaSchema).default([])
});
const TraderStateSnapshotSchema = z.object({
	version: z.number(),
	capabilities: TraderStateCapabilitiesSchema,
	makerFeeOverrideMultiplier: z.number(),
	takerFeeOverrideMultiplier: z.number(),
	subaccounts: z.array(TraderStateSubaccountSnapshotSchema)
});
const TraderStateSnapshotResponseSchema = z.object({
	authority: z.string(),
	traderPdaIndex: z.number(),
	slot: z.number(),
	slotIndex: z.number(),
	snapshot: TraderStateSnapshotSchema
});
const TraderStateServerMessageObject = z.object({
	channel: z.literal("traderState"),
	authority: z.string(),
	traderPdaIndex: z.number(),
	slot: numericBigint("slot"),
	messageType: z.enum(["snapshot", "delta"]),
	version: z.number().optional(),
	capabilities: TraderStateCapabilitiesSchema.optional(),
	makerFeeOverrideMultiplier: z.number().optional(),
	takerFeeOverrideMultiplier: z.number().optional(),
	subaccounts: z.array(TraderStateSubaccountSnapshotSchema).optional(),
	deltas: z.array(TraderStateSubaccountDeltaSchema).optional()
});
const TraderStateServerMessageSchema = TraderStateServerMessageObject.superRefine((value, ctx) => {
	if (value.messageType === "snapshot") {
		if (value.version === void 0) ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "snapshot payloads must include version",
			path: ["version"]
		});
		if (value.capabilities === void 0) ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "snapshot payloads must include capabilities",
			path: ["capabilities"]
		});
		if (value.makerFeeOverrideMultiplier === void 0) ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "snapshot payloads must include makerFeeOverrideMultiplier",
			path: ["makerFeeOverrideMultiplier"]
		});
		if (value.takerFeeOverrideMultiplier === void 0) ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "snapshot payloads must include takerFeeOverrideMultiplier",
			path: ["takerFeeOverrideMultiplier"]
		});
		if (value.subaccounts === void 0) ctx.addIssue({
			code: z.ZodIssueCode.custom,
			message: "snapshot payloads must include subaccounts",
			path: ["subaccounts"]
		});
	} else if (value.deltas === void 0) ctx.addIssue({
		code: z.ZodIssueCode.custom,
		message: "delta payloads must include deltas",
		path: ["deltas"]
	});
});

//#endregion
//#region src/api/traders/client.ts
const buildHistoricalValuesQuery = (request) => {
	const params = { resolution: request.resolution };
	if (request.startTime !== void 0) params.startTime = request.startTime;
	if (request.endTime !== void 0) params.endTime = request.endTime;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.includeEarliest !== void 0) params.includeEarliest = request.includeEarliest;
	if (request.includeLatest !== void 0) params.includeLatest = request.includeLatest;
	return params;
};
var V1TradersClient = class {
	constructor(http) {
		this.http = http;
	}
	async getTrader(pubkey) {
		return get(this.http, `/v1/view/trader/${pubkey}`, TraderViewSchema);
	}
	async getTraderStateSnapshot(authority, request) {
		const params = request?.traderPdaIndex !== void 0 ? { traderPdaIndex: request.traderPdaIndex } : void 0;
		return get(this.http, `/v1/trader/state/${encodeURIComponent(authority)}`, TraderStateSnapshotResponseSchema, { params });
	}
	async getTraderPnl(authority, request) {
		return get(this.http, `/v1/users/${encodeURIComponent(authority)}/pnl`, PnlDataPointSchema.array(), { params: buildHistoricalValuesQuery(request) });
	}
	async getTraderPortfolioValues(traderPubkey, request) {
		return get(this.http, `/v1/traders/${encodeURIComponent(traderPubkey)}/portfolio-values`, PortfolioValueDataPointSchema.array(), { params: buildHistoricalValuesQuery(request) });
	}
	async getTraderPnlValues(traderPubkey, request) {
		return get(this.http, `/v1/traders/${encodeURIComponent(traderPubkey)}/pnl`, PnlDataPointSchema.array(), { params: buildHistoricalValuesQuery(request) });
	}
	async getTraderCapabilities() {
		return get(this.http, "/v1/view/trader-capabilities", TraderCapabilitiesMetadataSchema);
	}
	async getTraderMarketPnl(traderPubkey, request) {
		const params = request ? {
			resolution: request.resolution,
			...request.startTime !== void 0 ? { startTime: request.startTime } : {},
			...request.endTime !== void 0 ? { endTime: request.endTime } : {},
			...request.limit !== void 0 ? { limit: request.limit } : {},
			...request.symbols && request.symbols.length > 0 ? { symbols: request.symbols } : {}
		} : void 0;
		return get(this.http, `/v1/traders/${encodeURIComponent(traderPubkey)}/pnl/markets`, TraderMarketPnLSeriesSchema.array(), { params });
	}
};

//#endregion
//#region src/api/trades/types.ts
const toNumber = (value, fieldName) => {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		if (value.trim().length > 0) {
			const parsed = Number(value);
			if (!Number.isNaN(parsed)) return parsed;
		}
		const dateParsed = Date.parse(value);
		if (!Number.isNaN(dateParsed)) return dateParsed;
	}
	throw new Error(`Invalid numeric value for ${fieldName}`);
};
const requireField = (value, fieldName) => {
	if (value === void 0 || value === null) throw new Error(`Missing field ${fieldName} in history response`);
	return value;
};
const requireNumberField = (value, fieldName) => toNumber(requireField(value, fieldName), fieldName);
const requireLiquidationType = (actual, expected, fieldName) => {
	if (actual !== expected) throw new Error(`Invalid ${fieldName} in history response: expected ${expected}, received ${actual}`);
};
const RawUserLiquidationHistoryPointSchema = z.object({
	kind: z.enum([
		"market_order",
		"adl",
		"backstop"
	]),
	type: z.enum([
		"market",
		"adl",
		"backstop"
	]),
	ixName: z.string(),
	role: z.enum([
		"liquidatee",
		"backstop_liquidatee",
		"adl_closed_short",
		"adl_closed_long",
		"adl_in_profit",
		"adl_caller"
	]),
	slot: z.union([z.number(), z.string()]),
	slotIndex: z.union([z.number(), z.string()]),
	eventIndex: z.union([z.number(), z.string()]),
	timestamp: z.union([z.number(), z.string()]),
	signature: z.string().nullable().optional(),
	symbol: z.string(),
	market: z.string(),
	subaccountIndex: z.union([z.number(), z.string()]).nullable().optional(),
	liquidatee: z.string().optional(),
	liquidator: z.string().optional(),
	side: z.enum(["LONG", "SHORT"]).optional(),
	size: z.string().optional(),
	price: z.string().optional(),
	positionClosed: z.boolean().optional(),
	baseLotsFilled: z.string().optional(),
	quoteLotsFilled: z.string().optional(),
	quoteSize: z.string().optional(),
	haircutRateBps: z.union([z.number(), z.string()]).optional(),
	liquidateeCollateralChange: z.string().optional(),
	liquidatorCollateralChange: z.string().optional(),
	caller: z.string().optional(),
	closedShort: z.string().optional(),
	closedLong: z.string().optional(),
	inProfitAccount: z.string().optional(),
	atLossCloseValue: z.string().optional(),
	inProfitCloseValue: z.string().optional(),
	atLossCollateralChange: z.string().optional(),
	inProfitCollateralChange: z.string().optional()
}).loose();
const UserLiquidationHistoryPointSchema = RawUserLiquidationHistoryPointSchema.transform((raw) => {
	const common = {
		ixName: requireField(raw.ixName, "userLiquidationHistoryPoint.ixName"),
		role: requireField(raw.role, "userLiquidationHistoryPoint.role"),
		slot: toNumber(raw.slot, "userLiquidationHistoryPoint.slot"),
		slotIndex: toNumber(raw.slotIndex, "userLiquidationHistoryPoint.slotIndex"),
		eventIndex: toNumber(raw.eventIndex, "userLiquidationHistoryPoint.eventIndex"),
		timestamp: toNumber(raw.timestamp, "userLiquidationHistoryPoint.timestamp"),
		signature: raw.signature ?? null,
		symbol: requireField(raw.symbol, "userLiquidationHistoryPoint.symbol"),
		market: requireField(raw.market, "userLiquidationHistoryPoint.market"),
		subaccountIndex: raw.subaccountIndex === null || raw.subaccountIndex === void 0 ? null : toNumber(raw.subaccountIndex, "userLiquidationHistoryPoint.subaccountIndex")
	};
	switch (raw.kind) {
		case "market_order":
			requireLiquidationType(raw.type, "market", "userLiquidationHistoryPoint.type");
			return {
				...common,
				kind: "market_order",
				type: "market",
				liquidatee: requireField(raw.liquidatee, "userLiquidationHistoryPoint.liquidatee"),
				liquidator: requireField(raw.liquidator, "userLiquidationHistoryPoint.liquidator"),
				side: requireField(raw.side, "userLiquidationHistoryPoint.side"),
				size: requireField(raw.size, "userLiquidationHistoryPoint.size"),
				price: requireField(raw.price, "userLiquidationHistoryPoint.price"),
				positionClosed: requireField(raw.positionClosed, "userLiquidationHistoryPoint.positionClosed"),
				baseLotsFilled: requireField(raw.baseLotsFilled, "userLiquidationHistoryPoint.baseLotsFilled"),
				quoteLotsFilled: requireField(raw.quoteLotsFilled, "userLiquidationHistoryPoint.quoteLotsFilled")
			};
		case "backstop":
			requireLiquidationType(raw.type, "backstop", "userLiquidationHistoryPoint.type");
			return {
				...common,
				kind: "backstop",
				type: "backstop",
				liquidatee: requireField(raw.liquidatee, "userLiquidationHistoryPoint.liquidatee"),
				liquidator: requireField(raw.liquidator, "userLiquidationHistoryPoint.liquidator"),
				size: requireField(raw.size, "userLiquidationHistoryPoint.size"),
				quoteSize: requireField(raw.quoteSize, "userLiquidationHistoryPoint.quoteSize"),
				haircutRateBps: requireNumberField(raw.haircutRateBps, "userLiquidationHistoryPoint.haircutRateBps"),
				liquidateeCollateralChange: requireField(raw.liquidateeCollateralChange, "userLiquidationHistoryPoint.liquidateeCollateralChange"),
				liquidatorCollateralChange: requireField(raw.liquidatorCollateralChange, "userLiquidationHistoryPoint.liquidatorCollateralChange")
			};
		case "adl":
			requireLiquidationType(raw.type, "adl", "userLiquidationHistoryPoint.type");
			return {
				...common,
				kind: "adl",
				type: "adl",
				caller: requireField(raw.caller, "userLiquidationHistoryPoint.caller"),
				closedShort: requireField(raw.closedShort, "userLiquidationHistoryPoint.closedShort"),
				closedLong: requireField(raw.closedLong, "userLiquidationHistoryPoint.closedLong"),
				inProfitAccount: requireField(raw.inProfitAccount, "userLiquidationHistoryPoint.inProfitAccount"),
				size: requireField(raw.size, "userLiquidationHistoryPoint.size"),
				atLossCloseValue: requireField(raw.atLossCloseValue, "userLiquidationHistoryPoint.atLossCloseValue"),
				inProfitCloseValue: requireField(raw.inProfitCloseValue, "userLiquidationHistoryPoint.inProfitCloseValue"),
				atLossCollateralChange: requireField(raw.atLossCollateralChange, "userLiquidationHistoryPoint.atLossCollateralChange"),
				inProfitCollateralChange: requireField(raw.inProfitCollateralChange, "userLiquidationHistoryPoint.inProfitCollateralChange")
			};
	}
});
const RawUserLiquidationHistoryResponseSchema = z.object({
	data: z.array(RawUserLiquidationHistoryPointSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const UserLiquidationHistoryResponseSchema = RawUserLiquidationHistoryResponseSchema.transform((raw) => ({
	data: raw.data.map((item) => UserLiquidationHistoryPointSchema.parse(item)),
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: requireField(raw.hasMore, "userLiquidationHistory.hasMore")
}));
const RawMarketFillRecordSchema = z.object({
	marketSymbol: z.string(),
	baseQty: z.string(),
	quoteQty: z.string(),
	price: z.string(),
	timestamp: z.union([z.number(), z.string()]),
	transactionSignature: z.string(),
	instructionType: z.string()
}).loose();
const MarketFillRecordSchema = RawMarketFillRecordSchema.transform((raw) => ({
	marketSymbol: requireField(raw.marketSymbol, "marketFillRecord.marketSymbol"),
	baseQty: requireField(raw.baseQty, "marketFillRecord.baseQty"),
	quoteQty: requireField(raw.quoteQty, "marketFillRecord.quoteQty"),
	price: requireField(raw.price, "marketFillRecord.price"),
	timestamp: toNumber(raw.timestamp, "marketFillRecord.timestamp"),
	transactionSignature: requireField(raw.transactionSignature, "marketFillRecord.transactionSignature"),
	instructionType: requireField(raw.instructionType, "marketFillRecord.instructionType")
}));
const RawMarketFillsResponseSchema = z.object({
	data: z.array(RawMarketFillRecordSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const MarketFillsResponseSchema = RawMarketFillsResponseSchema.transform((raw) => ({
	data: raw.data.map((r) => MarketFillRecordSchema.parse(r)),
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: requireField(raw.hasMore, "marketFillsResponse.hasMore")
}));
const RawFillRecordSchema = z.object({
	userId: z.union([z.number(), z.string()]),
	traderId: z.union([z.number(), z.string()]),
	traderPdaIndex: z.union([z.number(), z.string()]),
	subaccountIndex: z.union([z.number(), z.string()]),
	marketSymbol: z.string(),
	signature: z.string().nullable().optional(),
	fillId: z.string().nullable().optional(),
	timestamp: z.union([z.number(), z.string()]),
	slot: z.union([z.number(), z.string()]),
	slotIndex: z.union([z.number(), z.string()]),
	eventIndex: z.union([z.number(), z.string()]),
	instructionIndex: z.union([z.number(), z.string()]),
	instructionType: z.string(),
	baseLotsBefore: z.string(),
	baseLotsAfter: z.string(),
	baseLotsDelta: z.string(),
	virtualQuoteLotsBefore: z.string(),
	virtualQuoteLotsAfter: z.string(),
	virtualQuoteLotsDelta: z.string(),
	price: z.string(),
	realizedPnl: z.string(),
	fees: z.string(),
	liquidity: z.union([z.enum(["maker", "taker"]), z.string()]),
	orderSequenceNumber: z.union([z.number(), z.string()]).nullable().optional(),
	splineSequenceNumber: z.union([z.number(), z.string()]).nullable().optional(),
	tradeType: z.enum([
		"limit",
		"market",
		"liquidation",
		"adl"
	])
}).loose();
const FillRecordSchema = RawFillRecordSchema.transform((raw) => ({
	userId: toNumber(raw.userId, "fillRecord.userId"),
	traderId: toNumber(raw.traderId, "fillRecord.traderId"),
	traderPdaIndex: toNumber(raw.traderPdaIndex, "fillRecord.traderPdaIndex"),
	subaccountIndex: toNumber(raw.subaccountIndex, "fillRecord.subaccountIndex"),
	marketSymbol: requireField(raw.marketSymbol, "fillRecord.marketSymbol"),
	signature: raw.signature ?? null,
	fillId: raw.fillId ?? null,
	timestamp: toNumber(raw.timestamp, "fillRecord.timestamp"),
	slot: toNumber(raw.slot, "fillRecord.slot"),
	slotIndex: toNumber(raw.slotIndex, "fillRecord.slotIndex"),
	eventIndex: toNumber(raw.eventIndex, "fillRecord.eventIndex"),
	instructionIndex: toNumber(raw.instructionIndex, "fillRecord.instructionIndex"),
	instructionType: requireField(raw.instructionType, "fillRecord.instructionType"),
	baseLotsBefore: requireField(raw.baseLotsBefore, "fillRecord.baseLotsBefore"),
	baseLotsAfter: requireField(raw.baseLotsAfter, "fillRecord.baseLotsAfter"),
	baseLotsDelta: requireField(raw.baseLotsDelta, "fillRecord.baseLotsDelta"),
	virtualQuoteLotsBefore: requireField(raw.virtualQuoteLotsBefore, "fillRecord.virtualQuoteLotsBefore"),
	virtualQuoteLotsAfter: requireField(raw.virtualQuoteLotsAfter, "fillRecord.virtualQuoteLotsAfter"),
	virtualQuoteLotsDelta: requireField(raw.virtualQuoteLotsDelta, "fillRecord.virtualQuoteLotsDelta"),
	price: requireField(raw.price, "fillRecord.price"),
	realizedPnl: requireField(raw.realizedPnl, "fillRecord.realizedPnl"),
	fees: requireField(raw.fees, "fillRecord.fees"),
	liquidity: raw.liquidity === "taker" || raw.liquidity?.toLowerCase() === "taker" ? "taker" : "maker",
	orderSequenceNumber: raw.orderSequenceNumber === null || raw.orderSequenceNumber === void 0 ? null : toNumber(raw.orderSequenceNumber, "fillRecord.orderSequenceNumber"),
	splineSequenceNumber: raw.splineSequenceNumber === null || raw.splineSequenceNumber === void 0 ? null : toNumber(raw.splineSequenceNumber, "fillRecord.splineSequenceNumber"),
	tradeType: requireField(raw.tradeType, "fillRecord.tradeType")
}));
const RawFillsResponseSchema = z.object({
	data: z.array(RawFillRecordSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const FillsResponseSchema = RawFillsResponseSchema.transform((raw) => ({
	data: raw.data.map((r) => FillRecordSchema.parse(r)),
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: requireField(raw.hasMore, "fillsResponse.hasMore")
}));
const RawTradeHistoryV2ItemSchema = z.object({
	userId: z.union([z.number(), z.string()]),
	traderId: z.union([z.number(), z.string()]),
	traderPdaIndex: z.union([z.number(), z.string()]),
	subaccountIndex: z.union([z.number(), z.string()]),
	marketSymbol: z.string(),
	signature: z.string().nullable().optional(),
	fillId: z.string().nullable().optional(),
	timestamp: z.union([z.number(), z.string()]),
	slot: z.union([z.number(), z.string()]),
	slotIndex: z.union([z.number(), z.string()]),
	eventIndex: z.union([z.number(), z.string()]),
	instructionIndex: z.union([z.number(), z.string()]),
	instructionType: z.string(),
	baseLotsBefore: z.string(),
	baseLotsAfter: z.string(),
	baseLotsDelta: z.string(),
	virtualQuoteLotsBefore: z.string(),
	virtualQuoteLotsAfter: z.string(),
	virtualQuoteLotsDelta: z.string(),
	price: z.string(),
	realizedPnl: z.string(),
	fees: z.string(),
	liquidity: z.union([z.enum(["maker", "taker"]), z.string()]),
	orderSequenceNumber: z.union([z.number(), z.string()]).nullable().optional(),
	splineSequenceNumber: z.union([z.number(), z.string()]).nullable().optional(),
	tradeType: z.enum([
		"limit",
		"market",
		"liquidation",
		"adl"
	])
}).loose();
const TradeHistoryV2ItemSchema = RawTradeHistoryV2ItemSchema.transform((raw) => ({
	userId: toNumber(raw.userId, "tradeHistoryV2Item.userId"),
	traderId: toNumber(raw.traderId, "tradeHistoryV2Item.traderId"),
	traderPdaIndex: toNumber(raw.traderPdaIndex, "tradeHistoryV2Item.traderPdaIndex"),
	subaccountIndex: toNumber(raw.subaccountIndex, "tradeHistoryV2Item.subaccountIndex"),
	marketSymbol: requireField(raw.marketSymbol, "tradeHistoryV2Item.marketSymbol"),
	signature: raw.signature ?? null,
	fillId: raw.fillId ?? null,
	timestamp: toNumber(raw.timestamp, "tradeHistoryV2Item.timestamp"),
	slot: toNumber(raw.slot, "tradeHistoryV2Item.slot"),
	slotIndex: toNumber(raw.slotIndex, "tradeHistoryV2Item.slotIndex"),
	eventIndex: toNumber(raw.eventIndex, "tradeHistoryV2Item.eventIndex"),
	instructionIndex: toNumber(raw.instructionIndex, "tradeHistoryV2Item.instructionIndex"),
	instructionType: requireField(raw.instructionType, "tradeHistoryV2Item.instructionType"),
	baseLotsBefore: requireField(raw.baseLotsBefore, "tradeHistoryV2Item.baseLotsBefore"),
	baseLotsAfter: requireField(raw.baseLotsAfter, "tradeHistoryV2Item.baseLotsAfter"),
	baseLotsDelta: requireField(raw.baseLotsDelta, "tradeHistoryV2Item.baseLotsDelta"),
	virtualQuoteLotsBefore: requireField(raw.virtualQuoteLotsBefore, "tradeHistoryV2Item.virtualQuoteLotsBefore"),
	virtualQuoteLotsAfter: requireField(raw.virtualQuoteLotsAfter, "tradeHistoryV2Item.virtualQuoteLotsAfter"),
	virtualQuoteLotsDelta: requireField(raw.virtualQuoteLotsDelta, "tradeHistoryV2Item.virtualQuoteLotsDelta"),
	price: requireField(raw.price, "tradeHistoryV2Item.price"),
	realizedPnl: requireField(raw.realizedPnl, "tradeHistoryV2Item.realizedPnl"),
	fees: requireField(raw.fees, "tradeHistoryV2Item.fees"),
	liquidity: raw.liquidity === "taker" || raw.liquidity?.toLowerCase() === "taker" ? "taker" : "maker",
	orderSequenceNumber: raw.orderSequenceNumber === null || raw.orderSequenceNumber === void 0 ? null : toNumber(raw.orderSequenceNumber, "tradeHistoryV2Item.orderSequenceNumber"),
	splineSequenceNumber: raw.splineSequenceNumber === null || raw.splineSequenceNumber === void 0 ? null : toNumber(raw.splineSequenceNumber, "tradeHistoryV2Item.splineSequenceNumber"),
	tradeType: requireField(raw.tradeType, "tradeHistoryV2Item.tradeType")
}));
const RawTradeHistoryV2ResponseSchema = z.object({
	data: z.array(RawTradeHistoryV2ItemSchema),
	prevCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	hasMore: z.boolean()
}).loose();
const TradeHistoryV2ResponseSchema = RawTradeHistoryV2ResponseSchema.transform((raw) => ({
	data: raw.data.map((item) => TradeHistoryV2ItemSchema.parse(item)),
	prevCursor: raw.prevCursor ?? null,
	nextCursor: raw.nextCursor ?? null,
	hasMore: requireField(raw.hasMore, "tradeHistoryV2Response.hasMore")
}));

//#endregion
//#region src/api/trades/client.ts
const buildTradeHistoryQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.pdaIndex !== void 0) params.pdaIndex = request.pdaIndex;
	if (request.marketSymbol) params.marketSymbol = request.marketSymbol;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.cursor) params.cursor = request.cursor;
	if (request.privyId) params.privyId = request.privyId;
	return Object.keys(params).length > 0 ? params : void 0;
};
const buildMarketTradeHistoryQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.cursor) params.cursor = request.cursor;
	if (request.startTime !== void 0) params.startTime = request.startTime;
	if (request.endTime !== void 0) params.endTime = request.endTime;
	return Object.keys(params).length > 0 ? params : void 0;
};
const buildUserLiquidationHistoryQuery = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.pdaIndex !== void 0) params.pdaIndex = request.pdaIndex;
	if (request.subaccountIndex !== void 0) params.subaccountIndex = request.subaccountIndex;
	if (request.symbol) params.symbol = request.symbol;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.cursor) params.cursor = request.cursor;
	return Object.keys(params).length > 0 ? params : void 0;
};
const buildTradeHistoryV2Query = (request) => {
	if (!request) return void 0;
	const params = {};
	if (request.marketSymbol) params.market_symbol = request.marketSymbol;
	if (request.limit !== void 0) params.limit = request.limit;
	if (request.cursor) params.cursor = request.cursor;
	if (request.privyId) params.privy_id = request.privyId;
	return Object.keys(params).length > 0 ? params : void 0;
};
var V1TradesClient = class {
	constructor(http) {
		this.http = http;
	}
	async getUserLiquidationHistory(userPubkey, request) {
		return get(this.http, `/v1/users/${encodeURIComponent(userPubkey)}/liquidation-history`, UserLiquidationHistoryResponseSchema, { params: buildUserLiquidationHistoryQuery(request) });
	}
	async getTraderTradesHistory(authority, request) {
		return get(this.http, `/v1/trader/${encodeURIComponent(authority)}/trades-history`, FillsResponseSchema, { params: buildTradeHistoryQuery(request) });
	}
	async getTraderTradeHistoryV2(traderPubkey, request) {
		return get(this.http, `/v1/traders/${encodeURIComponent(traderPubkey)}/trades_v2`, TradeHistoryV2ResponseSchema, { params: buildTradeHistoryV2Query(request) });
	}
	async getMarketFills(symbol, request) {
		return get(this.http, `/v1/trades/${encodeURIComponent(symbol)}/fills`, MarketFillsResponseSchema, { params: buildMarketTradeHistoryQuery(request) });
	}
};

//#endregion
//#region src/auth/backoff.ts
const jitterMultiplier = () => .85 + Math.random() * .3;
var AuthBackoffManager = class {
	state = /* @__PURE__ */ new Map();
	constructor(config = {}) {
		this.config = config;
	}
	get(bucket) {
		return this.state.get(bucket) ?? {
			attempts: 0,
			nextRetryAt: null
		};
	}
	isBlocked(bucket, now = Date.now()) {
		const nextRetryAt = this.get(bucket).nextRetryAt;
		return nextRetryAt !== null && nextRetryAt > now;
	}
	reset(bucket) {
		this.state.delete(bucket);
	}
	markFailure(bucket, options = {}) {
		const now = options.now ?? Date.now();
		const attempts = this.get(bucket).attempts + 1;
		const baseMs = this.config.baseMs ?? 1e3;
		const maxMs = this.config.maxMs ?? 6e4;
		const exponentialMs = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempts - 1));
		const retryAfterMs = options.retryAfterSeconds !== void 0 ? Math.max(0, options.retryAfterSeconds) * 1e3 : 0;
		const nextState = {
			attempts,
			nextRetryAt: now + Math.max(retryAfterMs, Math.round(exponentialMs * jitterMultiplier())),
			lastErrorCode: options.errorCode
		};
		this.state.set(bucket, nextState);
		return nextState;
	}
};

//#endregion
//#region src/auth/session.ts
const decodeJwtPayload = (token) => {
	const parts = token.split(".");
	if (parts.length !== 3) throw new Error("Invalid JWT format");
	const payloadBytes = base64urlnopad.decode(parts[1]);
	const payload = new TextDecoder().decode(payloadBytes);
	return JSON.parse(payload);
};
const resetFromAuthResponse = (response) => {
	const payload = decodeJwtPayload(response.access_token);
	const jti = payload.jti;
	const sid = payload.sid;
	const exp = payload.exp;
	if (typeof jti !== "string") throw new Error("Missing jti in access token");
	if (typeof sid !== "string") throw new Error("Missing sid in access token");
	if (typeof exp !== "number") throw new Error("Missing exp in access token");
	const popKeyBytes = base64urlnopad.decode(response.pop_key);
	const nowMs = Date.now();
	return {
		sessionId: sid,
		accessToken: response.access_token,
		refreshToken: response.refresh_token,
		popKeyBytes: Uint8Array.from(popKeyBytes),
		accessJti: jti,
		expiresAt: exp * 1e3,
		refreshExpiresAt: nowMs + response.refresh_expires_in * 1e3,
		counter: 0n
	};
};
const advanceCounter = (session) => ({
	...session,
	counter: session.counter + 1n
});
const isAccessExpired = (session) => Date.now() >= session.expiresAt;
const isAccessExpiringWithin = (session, withinMs) => Date.now() + withinMs >= session.expiresAt;
const isRefreshExpired = (session) => Date.now() >= session.refreshExpiresAt;
const toSnapshot = (session) => ({
	sessionId: session.sessionId,
	accessToken: session.accessToken,
	refreshToken: session.refreshToken,
	popKey: base64urlnopad.encode(session.popKeyBytes),
	accessJti: session.accessJti,
	expiresAt: session.expiresAt,
	refreshExpiresAt: session.refreshExpiresAt,
	counter: session.counter.toString(10)
});
const fromSnapshot = (snapshot) => {
	const payload = decodeJwtPayload(snapshot.accessToken);
	const sid = typeof snapshot.sessionId === "string" ? snapshot.sessionId : typeof payload.sid === "string" ? payload.sid : null;
	if (!sid) throw new Error("Missing sid in access token snapshot");
	const exp = payload.exp;
	if (typeof exp !== "number") throw new Error("Missing exp in access token snapshot");
	return {
		sessionId: sid,
		accessToken: snapshot.accessToken,
		refreshToken: snapshot.refreshToken,
		popKeyBytes: Uint8Array.from(base64urlnopad.decode(snapshot.popKey)),
		accessJti: snapshot.accessJti,
		expiresAt: exp * 1e3,
		refreshExpiresAt: snapshot.refreshExpiresAt,
		counter: BigInt(snapshot.counter)
	};
};

//#endregion
//#region src/auth/refreshErrors.ts
const TERMINAL_REFRESH_ERROR_CODES = new Set([
	"invalid_refresh_token",
	"refresh_expired",
	"session_missing",
	"no_session"
]);
const SESSION_CLEARING_REFRESH_ERROR_CODES = new Set([
	"invalid_refresh_token",
	"refresh_expired",
	"session_missing"
]);
const getRefreshErrorCode = (error) => {
	if (!error || typeof error !== "object") return void 0;
	const code = error.code;
	return typeof code === "string" ? code : void 0;
};
const getRefreshRetryAfterMs = (error) => {
	if (!error || typeof error !== "object") return null;
	const candidate = error;
	if (typeof candidate.retryAfterMs === "number" && Number.isFinite(candidate.retryAfterMs)) return Math.max(0, candidate.retryAfterMs);
	if (typeof candidate.retryAfterSeconds === "number" && Number.isFinite(candidate.retryAfterSeconds)) return Math.max(0, candidate.retryAfterSeconds * 1e3);
	return null;
};
const isTerminalRefreshError = (error) => {
	const code = getRefreshErrorCode(error);
	return code !== void 0 && TERMINAL_REFRESH_ERROR_CODES.has(code);
};
const shouldClearSessionOnRefreshFailure = (errorOrCode) => {
	const code = typeof errorOrCode === "string" ? errorOrCode : getRefreshErrorCode(errorOrCode);
	return code !== void 0 && SESSION_CLEARING_REFRESH_ERROR_CODES.has(code);
};

//#endregion
//#region src/auth/manager.ts
const hasStorageLock = (storage) => {
	return typeof storage.withLock === "function";
};
const hasRefreshLock = (storage) => {
	return typeof storage.withRefreshLock === "function";
};
const hasStorageSubscription = (storage) => {
	return typeof storage.subscribe === "function";
};
var AsyncMutex = class {
	current = Promise.resolve();
	async runExclusive(fn) {
		let release = () => {};
		const next = new Promise((resolve) => {
			release = resolve;
		});
		const prev = this.current;
		this.current = prev.then(() => next);
		await prev;
		try {
			return await fn();
		} finally {
			release();
		}
	}
};
var AuthSessionManager = class {
	mutex = new AsyncMutex();
	refreshInFlight = null;
	cachedSession;
	listeners = /* @__PURE__ */ new Set();
	storageUnsubscribe;
	constructor(storage, initialSession) {
		this.storage = storage;
		this.cachedSession = initialSession;
		if (initialSession) this.storage.set(initialSession);
		if (hasStorageSubscription(storage)) this.storageUnsubscribe = storage.subscribe((session) => {
			if (sessionsEqual(this.cachedSession ?? null, session)) return;
			this.cachedSession = session;
			this.notify(session);
		});
	}
	dispose() {
		this.storageUnsubscribe?.();
		this.storageUnsubscribe = void 0;
		this.listeners.clear();
	}
	async withStorageLock(fn) {
		if (hasStorageLock(this.storage)) return this.storage.withLock(fn);
		return fn();
	}
	async withRefreshLock(fn) {
		if (hasRefreshLock(this.storage)) return this.storage.withRefreshLock(fn);
		return this.withStorageLock(fn);
	}
	async readSessionFromStorage() {
		return this.storage.get();
	}
	setCachedSession(session) {
		this.cachedSession = session;
		return session;
	}
	async getSession() {
		if (this.cachedSession !== void 0) return this.cachedSession;
		return this.setCachedSession(await this.storage.get());
	}
	async updateSession(session) {
		await this.withStorageLock(async () => {
			await this.storage.set(session);
			this.cachedSession = session;
		});
		this.notify(session);
	}
	async clearSession() {
		await this.withStorageLock(async () => {
			await this.storage.clear();
			this.cachedSession = null;
		});
		this.notify(null);
	}
	async withLock(fn) {
		return this.mutex.runExclusive(fn);
	}
	async refreshWith(refreshFn) {
		if (this.refreshInFlight) return this.refreshInFlight;
		const refreshPromise = (async () => {
			const baseline = await this.readSessionFromStorage();
			if (!baseline) {
				const error = /* @__PURE__ */ new Error("No session to refresh");
				error.code = "no_session";
				throw error;
			}
			return this.withRefreshLock(async () => {
				const current = await this.readSessionFromStorage();
				if (!current) {
					const error = /* @__PURE__ */ new Error("No session to refresh");
					error.code = "no_session";
					throw error;
				}
				if (!sessionsEqual(current, baseline) && !isAccessExpired$1(current)) {
					this.cachedSession = current;
					return current;
				}
				if (isRefreshExpired(current)) {
					const error = /* @__PURE__ */ new Error("Refresh token expired");
					error.code = "refresh_expired";
					await this.clearSession();
					throw error;
				}
				try {
					const next = await refreshFn(current.refreshToken);
					await this.updateSession(next);
					return next;
				} catch (error) {
					if (shouldClearSessionOnRefreshFailure(error)) await this.clearSession();
					throw error;
				}
			});
		})();
		this.refreshInFlight = refreshPromise;
		try {
			return await refreshPromise;
		} finally {
			this.refreshInFlight = null;
		}
	}
	async exportSnapshot() {
		const session = await this.getSession();
		return session ? toSnapshot(session) : null;
	}
	async importSnapshot(snapshot) {
		await this.updateSession(fromSnapshot(snapshot));
	}
	onChange(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	notify(session) {
		for (const listener of this.listeners) try {
			listener(session);
		} catch {}
	}
};
const isAccessExpired$1 = (session) => session.expiresAt <= Date.now();
const sessionsEqual = (left, right) => {
	if ((left ?? null) === (right ?? null)) return true;
	if (!left || !right) return false;
	if (left.sessionId !== right.sessionId) return false;
	if (left.accessToken !== right.accessToken) return false;
	if (left.refreshToken !== right.refreshToken) return false;
	if (left.accessJti !== right.accessJti) return false;
	if (left.expiresAt !== right.expiresAt) return false;
	if (left.refreshExpiresAt !== right.refreshExpiresAt) return false;
	if (left.counter !== right.counter) return false;
	if (left.popKeyBytes.length !== right.popKeyBytes.length) return false;
	for (let i = 0; i < left.popKeyBytes.length; i += 1) if (left.popKeyBytes[i] !== right.popKeyBytes[i]) return false;
	return true;
};

//#endregion
//#region src/auth/storage.ts
const DEFAULT_STORAGE_LOCK_TTL_MS = 2e3;
const DEFAULT_REFRESH_LOCK_TTL_MS = 35e3;
var MemoryAuthSessionStorage = class {
	session = null;
	async get() {
		return this.session;
	}
	async set(session) {
		this.session = session;
	}
	async clear() {
		this.session = null;
	}
};
var LocalStorageAuthSessionStorage = class {
	storageKey;
	lockKey;
	refreshLockKey;
	constructor(storageKey = "phoenix-rise-auth") {
		this.storageKey = storageKey;
		this.lockKey = `${storageKey}:lock`;
		this.refreshLockKey = `${storageKey}:refresh-lock`;
		if (typeof window === "undefined" || !window.localStorage) throw new Error("LocalStorageAuthSessionStorage requires a browser");
	}
	async withLease(key, ttlMs, fn) {
		const owner = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
		const deadline = Date.now() + ttlMs;
		const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
		const tryAcquire = () => {
			try {
				const raw = window.localStorage.getItem(key);
				if (raw) {
					const parsed = JSON.parse(raw);
					if (typeof parsed.expiresAt === "number" && parsed.expiresAt > Date.now()) return false;
				}
				const payload = JSON.stringify({
					owner,
					expiresAt: Date.now() + ttlMs
				});
				window.localStorage.setItem(key, payload);
				const confirm = window.localStorage.getItem(key);
				if (!confirm) return false;
				return JSON.parse(confirm).owner === owner;
			} catch {
				return false;
			}
		};
		while (!tryAcquire()) {
			if (Date.now() > deadline) throw new Error("Auth session lock timeout");
			await sleep(25 + Math.floor(Math.random() * 25));
		}
		try {
			return await fn();
		} finally {
			try {
				const raw = window.localStorage.getItem(key);
				if (raw) {
					if (JSON.parse(raw).owner === owner) window.localStorage.removeItem(key);
				}
			} catch {}
		}
	}
	async withLock(fn) {
		if (typeof window === "undefined" || !window.localStorage) return fn();
		return this.withLease(this.lockKey, DEFAULT_STORAGE_LOCK_TTL_MS, fn);
	}
	async withRefreshLock(fn) {
		if (typeof window === "undefined" || !window.localStorage) return fn();
		return this.withLease(this.refreshLockKey, DEFAULT_REFRESH_LOCK_TTL_MS, fn);
	}
	async get() {
		const raw = window.localStorage.getItem(this.storageKey);
		if (!raw) return null;
		try {
			return fromSnapshot(JSON.parse(raw));
		} catch {
			try {
				window.localStorage.removeItem(this.storageKey);
			} catch {}
			return null;
		}
	}
	async set(session) {
		window.localStorage.setItem(this.storageKey, JSON.stringify(toSnapshot(session)));
	}
	async clear() {
		window.localStorage.removeItem(this.storageKey);
	}
	subscribe(listener) {
		if (typeof window === "undefined" || typeof window.addEventListener !== "function" || typeof window.removeEventListener !== "function") return () => void 0;
		const handleStorage = (event) => {
			if (event.key !== this.storageKey && event.key !== null) return;
			const serialized = window.localStorage.getItem(this.storageKey);
			if (!serialized) {
				listener(null);
				return;
			}
			try {
				listener(fromSnapshot(JSON.parse(serialized)));
			} catch {
				listener(null);
			}
		};
		window.addEventListener("storage", handleStorage);
		return () => {
			window.removeEventListener("storage", handleStorage);
		};
	}
};

//#endregion
//#region package.json
var name = "@ellipsis-labs/rise";
var version = "0.4.67";

//#endregion
//#region src/clientIdentity.ts
const CLIENT_LANGUAGE = "typescript";
const DISABLE_CLIENT_HEADER_ENV_KEYS = ["PHOENIX_DISABLE_CLIENT_IDENTITY_HEADER", "NEXT_PUBLIC_PHOENIX_DISABLE_CLIENT_IDENTITY_HEADER"];
const PHOENIX_CLIENT_HEADER_NAME = "X-Phoenix-Client";
const PHOENIX_CLIENT_HEADER_VALUE = `language=${CLIENT_LANGUAGE};sdk=${name};version=${version}`;
const isTruthyDisableFlag = (value) => {
	const normalized = value?.trim().toLowerCase();
	return normalized === "1" || normalized === "true" || normalized === "yes";
};
const getRuntimeEnv$1 = () => {
	const runtimeProcess = globalThis.process;
	if (runtimeProcess?.env && typeof runtimeProcess.env === "object") return runtimeProcess.env;
	if (typeof process !== "undefined" && process !== null && typeof process.env === "object" && process.env !== null) return process.env;
};
const isPhoenixClientHeaderEnabled = () => {
	const env = getRuntimeEnv$1();
	if (!env) return true;
	return !DISABLE_CLIENT_HEADER_ENV_KEYS.some((key) => isTruthyDisableFlag(env[key]));
};
const getPhoenixClientHeader = () => isPhoenixClientHeaderEnabled() ? { [PHOENIX_CLIENT_HEADER_NAME]: PHOENIX_CLIENT_HEADER_VALUE } : {};

//#endregion
//#region src/apiUrl.ts
const DEFAULT_PHOENIX_API_URL = "https://perp-api.phoenix.trade";
const normalizePhoenixApiUrl = (value) => value.trim().replace(/\/+$/, "");
const resolvePhoenixApiUrl = (config = {}) => {
	const resolvedApiUrl = config.apiUrl;
	const deprecatedBaseUrl = config.baseUrl;
	if (resolvedApiUrl && deprecatedBaseUrl) {
		const normalizedApiUrl = normalizePhoenixApiUrl(resolvedApiUrl);
		if (normalizedApiUrl !== normalizePhoenixApiUrl(deprecatedBaseUrl)) throw new Error("apiUrl and deprecated baseUrl must match when both are provided");
		return normalizedApiUrl;
	}
	const normalized = normalizePhoenixApiUrl(resolvedApiUrl ?? deprecatedBaseUrl ?? DEFAULT_PHOENIX_API_URL);
	if (!normalized) throw new Error("apiUrl must be a non-empty string");
	return normalized;
};

//#endregion
//#region src/auth/types.ts
const AuthResponseSchema = z.object({
	token_type: z.literal("Bearer"),
	access_token: z.string(),
	expires_in: z.number(),
	refresh_token: z.string(),
	refresh_expires_in: z.number(),
	pop_key: z.string()
});
const PrivyWalletChallengeResponseSchema = z.object({
	nonce_id: z.string(),
	unsigned_transaction: z.string(),
	expires_at: z.string()
});
const WalletTransactionChallengeResponseSchema = z.object({
	nonce_id: z.string(),
	unsigned_transaction: z.string(),
	expires_at: z.string()
});
const WalletNonceResponseSchema = z.object({
	nonce_id: z.string(),
	message: z.string(),
	expires_at: z.string()
});
const AuthChallengeResponseSchema = z.object({
	nonce: z.string(),
	message: z.string(),
	expires_at: z.string(),
	key_id: z.string(),
	timestamp: z.string().optional()
});
const JsonWebKeySetSchema = z.object({ keys: z.array(z.unknown()).transform((keys) => keys) });
const isExternalSessionControl = (sessionControl) => sessionControl === "external";

//#endregion
//#region src/auth/serviceAccount.ts
const ENV_SERVICE_ACCOUNT_CREDENTIAL = "PHOENIX_SERVICE_ACCOUNT_CREDENTIAL";
const ENV_SERVICE_ACCOUNT_CLIENT_ID = "PHOENIX_SERVICE_ACCOUNT_CLIENT_ID";
const ENV_SERVICE_ACCOUNT_KEY_ID = "PHOENIX_SERVICE_ACCOUNT_KEY_ID";
const ENV_SERVICE_ACCOUNT_PRIVATE_KEY = "PHOENIX_SERVICE_ACCOUNT_PRIVATE_KEY";
const ENV_SERVICE_CLIENT_ID = "PHOENIX_SERVICE_CLIENT_ID";
const ENV_SERVICE_KEY_ID = "PHOENIX_SERVICE_KEY_ID";
const ENV_SERVICE_PRIVATE_KEY = "PHOENIX_SERVICE_PRIVATE_KEY";
const ServiceAccountCredentialSchema = z.object({
	client_id: z.string().min(1),
	key_id: z.string().min(1),
	public_key: z.string().optional(),
	private_key: z.string().min(1)
});
const readFirstTrimmedEnv = (env, names) => {
	for (const name of names) {
		const value = env[name]?.trim();
		if (value) return value;
	}
};
const currentEnv = () => {
	return globalThis.process?.env ?? {};
};
const expandHomePath = (path, env) => {
	if (path !== "~" && !path.startsWith("~/")) return path;
	const home = env.HOME?.trim();
	if (!home) throw new PhoenixAuthError("Unable to resolve home directory", "home_dir_unavailable");
	return path === "~" ? home : `${home}/${path.slice(2)}`;
};
const loadServiceAccountCredentialFromPath = async (path) => loadServiceAccountCredentialFromResolvedPath(path, currentEnv());
const loadServiceAccountCredentialFromEnv = async (env = currentEnv()) => {
	const credentialPath = readFirstTrimmedEnv(env, [ENV_SERVICE_ACCOUNT_CREDENTIAL]);
	if (credentialPath) return loadServiceAccountCredentialFromResolvedPath(credentialPath, env);
	const clientId = readFirstTrimmedEnv(env, [ENV_SERVICE_ACCOUNT_CLIENT_ID, ENV_SERVICE_CLIENT_ID]);
	const keyId = readFirstTrimmedEnv(env, [ENV_SERVICE_ACCOUNT_KEY_ID, ENV_SERVICE_KEY_ID]);
	const privateKey = readFirstTrimmedEnv(env, [ENV_SERVICE_ACCOUNT_PRIVATE_KEY, ENV_SERVICE_PRIVATE_KEY]);
	if (!clientId && !keyId && !privateKey) return null;
	if (clientId && keyId && privateKey) return {
		client_id: clientId,
		key_id: keyId,
		private_key: privateKey
	};
	const missing = [];
	if (!clientId) missing.push(`${ENV_SERVICE_ACCOUNT_CLIENT_ID} (or ${ENV_SERVICE_CLIENT_ID})`);
	if (!keyId) missing.push(`${ENV_SERVICE_ACCOUNT_KEY_ID} (or ${ENV_SERVICE_KEY_ID})`);
	if (!privateKey) missing.push(`${ENV_SERVICE_ACCOUNT_PRIVATE_KEY} (or ${ENV_SERVICE_PRIVATE_KEY})`);
	throw new PhoenixAuthError(`Incomplete service-account credential env; missing: ${missing.join(", ")}`, "incomplete_service_account_credential_env");
};
const loadServiceAccountCredentialFromResolvedPath = async (path, env) => {
	try {
		const { readFile } = await loadNodeFsPromises();
		const contents = await readFile(expandHomePath(path, env), "utf8");
		return ServiceAccountCredentialSchema.parse(JSON.parse(contents));
	} catch (error) {
		if (error instanceof PhoenixAuthError) throw error;
		throw new PhoenixAuthError(error instanceof Error ? `Failed to load service-account credential: ${error.message}` : "Failed to load service-account credential", "service_account_credential_load_failed", { cause: error });
	}
};
const isNodeFsPromisesModule = (value) => value !== null && typeof value === "object" && "readFile" in value && typeof value.readFile === "function";
const loadNodeFsPromises = async () => {
	const module = await import(nodeFsPromisesModuleSpecifier());
	if (!isNodeFsPromisesModule(module)) throw new PhoenixAuthError("Node fs/promises module is unavailable", "service_account_credential_file_unavailable");
	return module;
};
const nodeFsPromisesModuleSpecifier = () => ["node:", "fs/promises"].join("");
const decodePrivateKey = (privateKey) => {
	try {
		const bytes = base64urlnopad.decode(privateKey);
		if (bytes.length !== 32) throw new Error(`expected 32 bytes, got ${bytes.length}`);
		return bytes;
	} catch (error) {
		throw new PhoenixAuthError(error instanceof Error ? `Invalid service-account private key: ${error.message}` : "Invalid service-account private key", "invalid_service_account_private_key", { cause: error });
	}
};
const missingServiceAccountSignatureError = () => new PhoenixAuthError("Service-account signer did not return a message signature", "service_account_signature_missing");
const createServiceAccountAuthSigner = async (credential) => {
	const signer = await createKeyPairSignerFromPrivateKeyBytes(decodePrivateKey(credential.private_key));
	return {
		clientId: credential.client_id,
		keyId: credential.key_id,
		async signChallenge(challenge) {
			const [signature] = await signer.signMessages([createSignableMessage(challenge.message)]);
			if (!signature) throw missingServiceAccountSignatureError();
			const bytes = signature[signer.address];
			if (!bytes) throw missingServiceAccountSignatureError();
			return base64urlnopad.encode(bytes);
		}
	};
};
const loginWithServiceAccountSigner = async (client, signer) => {
	const challenge = await client.serviceChallenge({
		client_id: signer.clientId,
		...signer.keyId ? { key_id: signer.keyId } : {}
	});
	if (!challenge.timestamp) throw new PhoenixAuthError("Service-account challenge is missing a timestamp", "missing_timestamp_in_challenge");
	return client.loginWithServiceSignature({
		client_id: signer.clientId,
		key_id: challenge.key_id,
		nonce: challenge.nonce,
		timestamp: challenge.timestamp,
		signature: await signer.signChallenge(challenge)
	});
};
const loginWithServiceAccountCredential = async (client, credential) => loginWithServiceAccountSigner(client, await createServiceAccountAuthSigner(credential));
const loginWithServiceAccountFromEnv = async (client, env) => {
	const credential = await loadServiceAccountCredentialFromEnv(env);
	if (!credential) return null;
	return loginWithServiceAccountCredential(client, credential);
};

//#endregion
//#region src/auth/client.ts
const DEFAULT_TIMEOUT$1 = 3e4;
const DEFAULT_RATE_LIMIT_RETRY_SECONDS = 1;
const MAX_RATE_LIMIT_RETRY_SECONDS = 30;
const effectiveRetryAfterSeconds = (retryAfterSeconds) => {
	const value = retryAfterSeconds ?? DEFAULT_RATE_LIMIT_RETRY_SECONDS;
	return Math.min(MAX_RATE_LIMIT_RETRY_SECONDS, Math.max(DEFAULT_RATE_LIMIT_RETRY_SECONDS, Math.ceil(value)));
};
const extractTimestampFromMessage = (message) => {
	const match = message.match(/^timestamp:(.+)$/m);
	return match ? match[1].trim() : void 0;
};
var PhoenixAuthClient = class {
	apiUrl;
	timeout;
	sessionManager;
	sessionControl;
	clientHeaderProvider;
	constructor(config = {}) {
		this.apiUrl = resolvePhoenixApiUrl(config);
		this.timeout = config.timeout ?? DEFAULT_TIMEOUT$1;
		this.sessionManager = config.sessionManager;
		this.sessionControl = config.sessionControl;
		this.clientHeaderProvider = config.clientHeaderProvider;
	}
	shouldPersistSessionState() {
		return this.sessionControl !== "external";
	}
	async requestJson(method, endpoint, schema, body, params, extraHeaders) {
		const url = new URL(`${this.apiUrl}${endpoint}`);
		if (params) url.search = new URLSearchParams(params).toString();
		const execute = async () => {
			const controller = new AbortController();
			const timeoutId = setTimeout(() => controller.abort(), this.timeout);
			try {
				const response = await fetch(url.toString(), {
					method,
					headers: {
						...this.clientHeaderProvider?.() ?? getPhoenixClientHeader(),
						"Content-Type": "application/json",
						...extraHeaders ?? {}
					},
					body: body === void 0 ? void 0 : JSON.stringify(body),
					signal: controller.signal
				});
				if (!response.ok) {
					const errorText = await response.text();
					let message = errorText || response.statusText;
					let code = "auth_request_failed";
					const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
					try {
						const parsed = JSON.parse(errorText);
						const errorValue = parsed.error;
						const messageValue = parsed.message;
						if (typeof errorValue === "string") {
							code = errorValue;
							message = errorValue;
						}
						if (typeof messageValue === "string") message = messageValue;
					} catch {}
					throw new PhoenixAuthError(message, code, {
						status: response.status,
						retryAfterSeconds,
						retryAt: retryAfterSeconds !== void 0 ? Date.now() + retryAfterSeconds * 1e3 : null
					});
				}
				return schema.parse(await response.json());
			} catch (error) {
				if (error instanceof PhoenixAuthError) throw error;
				if (error instanceof Error && error.name === "AbortError") throw new PhoenixAuthError(`Request timeout after ${this.timeout}ms`, "timeout", { cause: error });
				throw new PhoenixAuthError(error instanceof Error ? error.message : "Auth request failed", "network_error", { cause: error });
			} finally {
				clearTimeout(timeoutId);
			}
		};
		try {
			return await execute();
		} catch (error) {
			if (error instanceof PhoenixAuthError && error.code === "rate_limited") {
				const retryAfterSeconds = effectiveRetryAfterSeconds(error.retryAfterMs !== void 0 ? Math.ceil(error.retryAfterMs / 1e3) : void 0);
				await new Promise((resolve) => setTimeout(resolve, retryAfterSeconds * 1e3));
				return execute();
			}
			throw error;
		}
	}
	async handleAuthResponse(response) {
		const session = resetFromAuthResponse(response);
		if (this.sessionManager && this.shouldPersistSessionState()) await this.sessionManager.updateSession(session);
		return session;
	}
	async loginWithPrivyToken(privyToken, walletPubkey, walletProof) {
		const body = {
			privy_token: privyToken,
			...walletPubkey ? { wallet_pubkey: walletPubkey } : {},
			...walletProof ? { wallet_proof: walletProof } : {}
		};
		const response = await this.requestJson("POST", "/v1/auth/login/privy", AuthResponseSchema, body);
		return this.handleAuthResponse(response);
	}
	/**
	* Fetches a Solana memo transaction the wallet must sign to prove ownership
	* during a Privy-authenticated login. Designed for Ledger users (and any
	* other wallet that can sign transactions but not arbitrary off-chain
	* messages). Returns the base64-encoded unsigned transaction; sign it with
	* the wallet, then pass `{ nonce_id, signed_transaction }` as `walletProof`
	* to `loginWithPrivyToken`.
	*/
	async getPrivyWalletChallenge(privyToken, walletPubkey) {
		return this.requestJson("POST", "/v1/auth/privy/wallet-challenge", PrivyWalletChallengeResponseSchema, {
			privy_token: privyToken,
			wallet_pubkey: walletPubkey
		});
	}
	async getWalletNonce(walletPubkey) {
		return this.requestJson("GET", "/v1/auth/nonce", WalletNonceResponseSchema, void 0, { wallet_pubkey: walletPubkey });
	}
	async loginWithWalletSignature(walletPubkey, signature, nonceId) {
		const response = await this.requestJson("POST", "/v1/auth/login/wallet", AuthResponseSchema, {
			wallet_pubkey: walletPubkey,
			signature,
			nonce_id: nonceId
		});
		return this.handleAuthResponse(response);
	}
	/**
	* Fetches a Solana memo transaction the wallet must sign to authenticate
	* with Phoenix directly. Designed for wallets that refuse off-chain
	* `signMessage` payloads (canonically: Ledger's Solana app). The Phoenix
	* session minted from `loginWithWalletTransaction` is interchangeable with
	* one minted from `loginWithWalletSignature`; downstream
	* `linkWithCustomJwt` (Privy) continues to work the same way.
	*/
	async getWalletTransactionChallenge(walletPubkey) {
		return this.requestJson("POST", "/v1/auth/wallet/transaction-challenge", WalletTransactionChallengeResponseSchema, { wallet_pubkey: walletPubkey });
	}
	async loginWithWalletTransaction(walletPubkey, signedTransaction, nonceId) {
		const body = {
			wallet_pubkey: walletPubkey,
			nonce_id: nonceId,
			signed_transaction: signedTransaction
		};
		const response = await this.requestJson("POST", "/v1/auth/login/wallet/transaction", AuthResponseSchema, body);
		return this.handleAuthResponse(response);
	}
	async serviceChallenge(request) {
		const response = await this.requestJson("POST", "/v1/auth/login/service/challenge", AuthChallengeResponseSchema, request);
		if (!response.timestamp) {
			const parsed = extractTimestampFromMessage(response.message);
			if (parsed) return {
				...response,
				timestamp: parsed
			};
		}
		return response;
	}
	async loginWithServiceSignature(request) {
		const response = await this.requestJson("POST", "/v1/auth/login/service", AuthResponseSchema, request);
		return this.handleAuthResponse(response);
	}
	async loginWithServiceAccountSigner(signer) {
		return loginWithServiceAccountSigner(this, signer);
	}
	async loginWithServiceAccountCredential(credential) {
		return loginWithServiceAccountCredential(this, credential);
	}
	async loginWithServiceAccountFromEnv() {
		return loginWithServiceAccountFromEnv(this);
	}
	async refresh(refreshToken) {
		try {
			const session = await this.sessionManager?.getSession();
			const extraHeaders = session !== void 0 && session !== null && !isAccessExpired(session) ? { Authorization: `Bearer ${session.accessToken}` } : void 0;
			const response = await this.requestJson("POST", "/v1/auth/refresh", AuthResponseSchema, { refresh_token: refreshToken }, void 0, extraHeaders);
			return await this.handleAuthResponse(response);
		} catch (error) {
			if (error instanceof PhoenixAuthError && shouldClearSessionOnRefreshFailure(error)) {
				if (this.shouldPersistSessionState()) await this.sessionManager?.clearSession();
			}
			throw error;
		}
	}
	async logout() {
		const session = await this.sessionManager?.getSession();
		const extraHeaders = session?.accessToken !== void 0 ? { Authorization: `Bearer ${session.accessToken}` } : void 0;
		await this.requestJson("POST", "/v1/auth/logout", { parse: () => void 0 }, void 0, void 0, extraHeaders);
		if (this.shouldPersistSessionState()) await this.sessionManager?.clearSession();
	}
	async getJwks() {
		return this.requestJson("GET", "/v1/auth/jwks", JsonWebKeySetSchema);
	}
};

//#endregion
//#region src/auth/runtime.ts
const ACCESS_REFRESH_WINDOW_MS$1 = 6e4;
const isSnapshot = (session) => "popKey" in session;
var RiseAuthRuntime = class {
	backoff = new AuthBackoffManager();
	sessionIsExternallyManaged;
	sessionManager;
	authClient;
	constructor(apiUrl, timeout, config) {
		this.sessionIsExternallyManaged = isExternalSessionControl(config?.sessionControl);
		if (!config) return;
		const normalizedInitialSession = config.initialSession ? isSnapshot(config.initialSession) ? fromSnapshot(config.initialSession) : config.initialSession : void 0;
		const sessionManager = config.sessionManager ?? new AuthSessionManager(resolveStorage(config), normalizedInitialSession);
		this.sessionManager = sessionManager;
		this.authClient = new PhoenixAuthClient({
			apiUrl,
			timeout,
			sessionManager,
			sessionControl: config.sessionControl
		});
		if (config.sessionManager && normalizedInitialSession) sessionManager.updateSession(normalizedInitialSession);
	}
	isEnabled() {
		return this.authClient !== void 0;
	}
	getSessionManager() {
		return this.sessionManager;
	}
	getAuthClient() {
		return this.authClient;
	}
	async exportSnapshot() {
		return this.sessionManager?.exportSnapshot() ?? null;
	}
	async maybeGetSession() {
		if (!this.sessionManager) return null;
		let session = await this.sessionManager.getSession();
		if (this.sessionIsExternallyManaged) {
			if (session && !isAccessExpired(session)) return session;
			return null;
		}
		if (session && isRefreshExpired(session)) {
			await this.sessionManager.clearSession();
			session = null;
		}
		if (session && isAccessExpiringWithin(session, ACCESS_REFRESH_WINDOW_MS$1)) {
			const refreshed = await this.tryRefresh();
			if (refreshed) session = refreshed;
		}
		if (session && !isAccessExpired(session)) return session;
		return null;
	}
	async recoverAfterUnauthorized() {
		if (this.sessionIsExternallyManaged) return null;
		const refreshed = await this.tryRefresh();
		if (refreshed) return refreshed;
		return null;
	}
	async tryRefresh() {
		if (!this.sessionManager || !this.authClient) return null;
		if (this.backoff.isBlocked("refresh")) return null;
		const session = await this.sessionManager.getSession();
		if (!session || isRefreshExpired(session)) return null;
		try {
			const next = await this.sessionManager.refreshWith((refreshToken) => this.authClient.refresh(refreshToken));
			this.backoff.reset("refresh");
			return next;
		} catch (error) {
			const retryAfterSeconds = error instanceof PhoenixAuthError && error.retryAfterMs !== void 0 ? Math.ceil(error.retryAfterMs / 1e3) : void 0;
			const code = error instanceof PhoenixAuthError ? error.code : "refresh_failed";
			this.backoff.markFailure("refresh", {
				retryAfterSeconds,
				errorCode: code
			});
			if (isTerminalRefreshError(error)) await this.sessionManager.clearSession();
			return null;
		}
	}
};
const isBrowserLocalStorageAvailable = () => {
	try {
		if (typeof window === "undefined" || !window.localStorage) return false;
		const probeKey = "__phoenix_rise_auth_probe__";
		window.localStorage.setItem(probeKey, "1");
		window.localStorage.removeItem(probeKey);
		return true;
	} catch {
		return false;
	}
};
const resolveStorage = (config) => {
	if (config.storage) return config.storage;
	if (isExternalSessionControl(config.sessionControl)) throw new Error("authConfig.sessionControl=\"external\" requires authConfig.sessionManager or authConfig.storage");
	if (isBrowserLocalStorageAvailable()) return new LocalStorageAuthSessionStorage();
	return new MemoryAuthSessionStorage();
};

//#endregion
//#region src/internal/_debug.ts
const COMMON_DEBUG_KEYS = {
	env: ["PHOENIX_DEBUG", "PHOENIX_DEBUG_RISE"],
	globals: ["__PHOENIX_DEBUG__", "__PHOENIX_DEBUG_RISE__"],
	storage: [
		"phoenix.debug",
		"phoenix-rise.debug",
		"phoenix.debug.rise"
	]
};
const DEBUG_KEYS_BY_NAMESPACE = {
	auth: {
		env: ["PHOENIX_DEBUG_AUTH"],
		globals: ["__PHOENIX_DEBUG_AUTH__"],
		storage: ["phoenix-debug-auth", "phoenix.debug.auth"]
	},
	cache: {
		env: ["PHOENIX_DEBUG_CACHE"],
		globals: ["__PHOENIX_DEBUG_CACHE__"],
		storage: [
			"phoenix-debug-cache",
			"phoenix.cache.debug",
			"phoenix.debug.cache"
		]
	},
	http: {
		env: ["PHOENIX_DEBUG_HTTP"],
		globals: ["__PHOENIX_DEBUG_HTTP__"],
		storage: [
			"phoenix-debug-http",
			"phoenix.http.debug",
			"phoenix.debug.http"
		]
	},
	ix: {
		env: ["PHOENIX_DEBUG_IX"],
		globals: ["__PHOENIX_DEBUG_IX__"],
		storage: [
			"phoenix-debug-ix",
			"phoenix.ix.debug",
			"phoenix.debug.ix"
		]
	},
	ws: {
		env: ["PHOENIX_DEBUG_WS"],
		globals: ["__PHOENIX_DEBUG_WS__"],
		storage: [
			"phoenix.ws.debug",
			"phoenix.debug.ws",
			"phoenix-debug-ws"
		]
	}
};
const readEnvFlag = (keys) => {
	if (typeof process === "undefined") return false;
	return keys.some((key) => process.env[key] === "1");
};
const readWindowFlag = (keys) => {
	if (typeof window === "undefined") return false;
	const globalWindow = window;
	return keys.some((key) => {
		const value = globalWindow[key];
		return value === true || value === "1";
	});
};
const readStorageFlag = (keys) => {
	if (typeof window === "undefined") return false;
	try {
		const localStorage = window.localStorage;
		if (!localStorage) return false;
		return keys.some((key) => localStorage.getItem(key) === "1");
	} catch {
		return false;
	}
};
const readDebugFlag = (namespace) => {
	const keys = DEBUG_KEYS_BY_NAMESPACE[namespace];
	return readEnvFlag(COMMON_DEBUG_KEYS.env) || readEnvFlag(keys.env) || readWindowFlag(COMMON_DEBUG_KEYS.globals) || readWindowFlag(keys.globals) || readStorageFlag(COMMON_DEBUG_KEYS.storage) || readStorageFlag(keys.storage);
};
const isRiseDebugEnabled = (namespace) => readDebugFlag(namespace);
const summarizeDebugError = (error) => {
	if (error instanceof Error) return {
		name: error.name,
		message: error.message
	};
	return { message: String(error) };
};
const debugRise = (namespace, message, details) => {
	if (!readDebugFlag(namespace)) return;
	const prefix = `[${(/* @__PURE__ */ new Date()).toISOString()}] [phoenix-rise:${namespace}] ${message}`;
	if (details) {
		console.debug(prefix, details);
		return;
	}
	console.debug(prefix);
};

//#endregion
//#region src/ws/adapters/_utils/createSubUnsubMessages.ts
const createSubUnsubMessages = (topic, data) => {
	const subscription = {
		channel: topic,
		...data
	};
	return {
		sub: {
			type: "subscribe",
			subscription
		},
		unsub: {
			type: "unsubscribe",
			subscription
		}
	};
};

//#endregion
//#region src/ws/adapters/_utils/messageUtils.ts
const isRecord = (value) => typeof value === "object" && value !== null;
const getStringField = (value, key) => {
	if (!isRecord(value)) return null;
	const field = value[key];
	return typeof field === "string" ? field : null;
};
const getNumberField = (value, key) => {
	if (!isRecord(value)) return null;
	const field = value[key];
	return typeof field === "number" && Number.isFinite(field) ? field : null;
};
const getBooleanField = (value, key) => {
	if (!isRecord(value)) return null;
	const field = value[key];
	return typeof field === "boolean" ? field : null;
};

//#endregion
//#region src/ws/errorHandling/errors.ts
let ErrorCode = /* @__PURE__ */ function(ErrorCode) {
	ErrorCode["CONNECTION_FAILED"] = "CONNECTION_FAILED";
	ErrorCode["PARSE_ERROR"] = "PARSE_ERROR";
	ErrorCode["INVALID_MESSAGE_FORMAT"] = "INVALID_MESSAGE_FORMAT";
	ErrorCode["SCHEMA_VALIDATION_ERROR"] = "SCHEMA_VALIDATION_ERROR";
	ErrorCode["WRONG_MARKET"] = "WRONG_MARKET";
	ErrorCode["WRONG_SYMBOL"] = "WRONG_SYMBOL";
	ErrorCode["INVALID_TIMESTAMP"] = "INVALID_TIMESTAMP";
	ErrorCode["UNKNOWN_CHANNEL"] = "UNKNOWN_CHANNEL";
	return ErrorCode;
}({});
var PhoenixWsError = class extends Error {
	constructor(message, context, originalError = void 0) {
		super(message);
		this.context = context;
		this.originalError = originalError;
		this.name = this.constructor.name;
	}
	toJSON() {
		return {
			name: this.name,
			code: this.code,
			message: this.message,
			retryable: this.retryable,
			context: this.context,
			originalError: this.originalError?.message,
			stack: this.stack
		};
	}
};
var ConnectionError = class extends PhoenixWsError {
	code = ErrorCode.CONNECTION_FAILED;
	retryable = true;
};
var ParseError = class extends PhoenixWsError {
	code = ErrorCode.PARSE_ERROR;
	retryable = false;
};
var InvalidMessageFormatError = class extends PhoenixWsError {
	code = ErrorCode.INVALID_MESSAGE_FORMAT;
	retryable = false;
};
var SchemaValidationError = class extends PhoenixWsError {
	code = ErrorCode.SCHEMA_VALIDATION_ERROR;
	retryable = false;
};
var WrongMarketError = class extends PhoenixWsError {
	code = ErrorCode.WRONG_MARKET;
	retryable = false;
};
var WrongSymbolError = class extends PhoenixWsError {
	code = ErrorCode.WRONG_SYMBOL;
	retryable = false;
};
var InvalidTimestampError = class extends PhoenixWsError {
	code = ErrorCode.INVALID_TIMESTAMP;
	retryable = false;
};
var UnknownChannelError = class extends PhoenixWsError {
	code = ErrorCode.UNKNOWN_CHANNEL;
	retryable = false;
};
const createConnectionError = (message, context = {}, originalError) => {
	return new ConnectionError(message, {
		timestamp: Date.now(),
		...context
	}, originalError);
};
const createParseError = (message, rawMessage, context = {}, originalError) => {
	return new ParseError(message, {
		timestamp: Date.now(),
		rawMessage,
		...context
	}, originalError);
};
const createSchemaValidationError = (message, rawMessage, context = {}, originalError) => {
	return new SchemaValidationError(message, {
		timestamp: Date.now(),
		rawMessage,
		...context
	}, originalError);
};
const createWrongMarketError = (expectedMarket, receivedMarket, context = {}) => {
	return new WrongMarketError(`Expected market '${expectedMarket}' but received '${receivedMarket}'`, {
		timestamp: Date.now(),
		...context
	});
};
const createWrongSymbolError = (expectedSymbol, receivedSymbol, context = {}) => {
	return new WrongSymbolError(`Expected symbol '${expectedSymbol}' but received '${receivedSymbol}'`, {
		timestamp: Date.now(),
		...context
	});
};
const createUnknownChannelError = (channel, rawMessage, context = {}) => {
	return new UnknownChannelError(`Unknown message channel: ${channel}`, {
		timestamp: Date.now(),
		rawMessage,
		...context
	});
};
const createInvalidTimestampError = (unit, context = {}) => {
	const detail = context.detail;
	return new InvalidTimestampError(detail ? `Invalid timestamp: ${detail}` : `Invalid timestamp unit: ${unit}. Must be 's' or 'ms'`, {
		timestamp: Date.now(),
		...context
	});
};
const isPhoenixWsError = (error) => {
	return error instanceof PhoenixWsError;
};
const isRetryableError = (error) => {
	return isPhoenixWsError(error) && error.retryable;
};

//#endregion
//#region src/ws/adapters/_utils/normalizeTimestamp.ts
const normalizeTimestamp = (timestamp, unit) => {
	if (unit !== "s" && unit !== "ms") throw createInvalidTimestampError(unit, {
		operation: "normalize_timestamp",
		detail: "unit must be 's' or 'ms'"
	});
	const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
	const minSafe = BigInt(Number.MIN_SAFE_INTEGER);
	let parsedFromIso = false;
	const parseIsoTimestamp = (value) => {
		const parsed = Date.parse(value);
		if (Number.isNaN(parsed)) throw createInvalidTimestampError(unit, {
			operation: "normalize_timestamp",
			rawMessage: value,
			detail: "timestamp string is neither integer nor ISO-8601"
		});
		const parsedBigInt = BigInt(parsed);
		if (parsedBigInt > maxSafe || parsedBigInt < minSafe) throw createInvalidTimestampError(unit, {
			operation: "normalize_timestamp",
			rawMessage: value,
			detail: "timestamp exceeds JS safe integer range after parsing"
		});
		return parsedBigInt;
	};
	const toBigInt = () => {
		if (typeof timestamp === "bigint") return timestamp;
		if (typeof timestamp === "string") {
			if (!/^-?\d+$/.test(timestamp)) {
				parsedFromIso = true;
				return parseIsoTimestamp(timestamp);
			}
			return BigInt(timestamp);
		}
		if (!Number.isFinite(timestamp)) throw createInvalidTimestampError(unit, {
			operation: "normalize_timestamp",
			rawMessage: timestamp,
			detail: "timestamp is not a finite number"
		});
		if (!Number.isSafeInteger(timestamp)) throw createInvalidTimestampError(unit, {
			operation: "normalize_timestamp",
			rawMessage: timestamp,
			detail: "timestamp exceeds JS safe integer range"
		});
		return BigInt(timestamp);
	};
	const ts = toBigInt();
	const scaled = unit === "s" && !parsedFromIso ? ts * 1000n : ts;
	if (scaled > maxSafe || scaled < minSafe) throw createInvalidTimestampError(unit, {
		operation: "normalize_timestamp",
		rawMessage: timestamp,
		detail: "timestamp exceeds JS safe integer range after scaling"
	});
	return Number(scaled);
};

//#endregion
//#region src/ws/adapters/_utils/plugin.ts
const createSubscriptionStatusPlugin = () => ({
	channel: "subscriptionStatus",
	validate: () => true,
	getKey: () => "",
	handle: async () => {}
});

//#endregion
//#region src/ws/AsyncQueue.ts
const createAsyncQueue = (capacity = 512, overflowStrategy = "drop-oldest", signal) => {
	const queue = [];
	let waiter = null;
	let closed = false;
	let error = null;
	let finishedResolve = null;
	const finished = new Promise((resolve) => {
		finishedResolve = resolve;
	});
	const push = (v) => {
		if (closed || error != null) return false;
		if (queue.length >= capacity) if (overflowStrategy === "drop-oldest") queue.shift();
		else return false;
		if (waiter) {
			const { resolve } = waiter;
			waiter = null;
			resolve({
				value: v,
				done: false
			});
			return true;
		}
		queue.push(v);
		return true;
	};
	const close = () => {
		if (closed) return;
		closed = true;
		cleanup();
		finishedResolve?.();
	};
	const fail = (e) => {
		if (error != null) return;
		error = e ?? /* @__PURE__ */ new Error("AsyncQueue error");
		cleanup();
		finishedResolve?.();
	};
	const cleanup = () => {
		if (waiter && queue.length) {
			const { resolve } = waiter;
			waiter = null;
			resolve({
				value: queue.shift(),
				done: false
			});
			return;
		}
		if ((closed || error !== null) && queue.length === 0 && waiter) {
			const { reject, resolve } = waiter;
			waiter = null;
			if (error !== null) reject(safeError(error));
			else resolve({
				value: void 0,
				done: true
			});
		}
	};
	const next = () => new Promise((resolve, reject) => {
		if (error !== null) return reject(safeError(error));
		if (queue.length) return resolve({
			value: queue.shift(),
			done: false
		});
		if (closed) return resolve({
			value: void 0,
			done: true
		});
		if (waiter !== null) return reject(/* @__PURE__ */ new Error("[AsyncQueue] Multiple concurrent consumers detected. Only one consumer can call next() at a time."));
		waiter = {
			resolve,
			reject
		};
	});
	const iterator = {
		next,
		return() {
			close();
			return Promise.resolve({
				value: void 0,
				done: true
			});
		},
		[Symbol.asyncIterator]() {
			return this;
		}
	};
	signal?.addEventListener("abort", () => close(), { once: true });
	return {
		push,
		close,
		fail,
		size: () => queue.length,
		isClosed: () => closed || error != null,
		finished,
		[Symbol.asyncIterator]: () => iterator
	};
};
const safeError = (e) => {
	if (e instanceof Error) return e;
	return new Error(String(e));
};

//#endregion
//#region src/ws/adapters/_utils/updateStreamFactory.ts
let nextUpdateStreamListenerId = 0;
function createUpdateStream(ws, config, options) {
	return (...args) => {
		const lastArg = args[args.length - 1];
		const signal = lastArg instanceof AbortSignal ? lastArg : void 0;
		const params = signal ? args.slice(0, -1) : args;
		const { buffer = 2048 } = options ?? {};
		const { errorMode = "console" } = config;
		const queue = createAsyncQueue(buffer, "drop-oldest");
		const routingKey = config.buildKey(...params);
		const listenerKey = `${routingKey}::listener:${nextUpdateStreamListenerId++}`;
		const subParams = config.buildSubParams(...params);
		const { sub, unsub } = createSubUnsubMessages(config.channel, subParams);
		const context = {
			subscriptionKey: routingKey,
			buffer
		};
		const subscribe = () => {
			if (signal?.aborted) return;
			ws.subscribe(listenerKey, sub, onMessage, { routingKey });
		};
		const refresh = () => {
			if (signal?.aborted) return;
			ws.subscribe(listenerKey, sub, onMessage, { routingKey });
		};
		const onMessage = (raw) => {
			(async () => {
				const parsed = config.schema.safeParse(raw);
				if (!parsed.success) {
					if (errorMode === "console") {
						const errorMsg = config.schemaErrorMessage || `Failed to parse ${config.channel} message`;
						const serialize = (value) => JSON.stringify(value, (_key, val) => typeof val === "bigint" ? val.toString() : val, 2);
						console.error(`${errorMsg}:`, parsed.error, typeof raw === "string" ? raw : serialize(raw));
					}
					return;
				}
				const result = await config.processMessage(parsed.data, params, context);
				if (result === null) return;
				if (Array.isArray(result)) for (const update of result) queue.push(update);
				else queue.push(result);
			})();
		};
		subscribe();
		signal?.addEventListener("abort", () => {
			ws.unsubscribe(listenerKey, unsub);
			queue.close();
		}, { once: true });
		return {
			refresh,
			[Symbol.asyncIterator]: () => queue[Symbol.asyncIterator]()
		};
	};
}

//#endregion
//#region src/ws/zodStrictMode.ts
const getTypeName = (schema) => schema._def?.typeName ?? schema._def?.type;
const isTypeName = (schema, typeName) => getTypeName(schema) === typeName;
const isTypeNameOneOf = (schema, names) => names.some((name) => isTypeName(schema, name));
const isPipeSchema = (schema) => isTypeName(schema, "pipe") || isTypeName(schema, "ZodPipeline");
function applyStrictModeRecursive(schema) {
	if (schema instanceof z$1.ZodObject) {
		const shape = schema.shape;
		const newShape = {};
		for (const [key, fieldSchema] of Object.entries(shape)) newShape[key] = applyStrictModeRecursive(fieldSchema);
		return z$1.object(newShape).strict();
	}
	if (isTypeNameOneOf(schema, ["ZodEffects", "effects"])) {
		const def = schema._def;
		const innerSchema = def.schema;
		const strictInner = applyStrictModeRecursive(innerSchema);
		const ctor = schema.constructor;
		return new ctor({
			...def,
			schema: strictInner
		});
	}
	if (isPipeSchema(schema)) {
		const def = schema._def;
		const strictIn = applyStrictModeRecursive(def.in);
		const strictOut = applyStrictModeRecursive(def.out);
		const ctor = schema.constructor;
		return new ctor({
			...def,
			in: strictIn,
			out: strictOut
		});
	}
	if (schema instanceof z$1.ZodArray) {
		const newElement = applyStrictModeRecursive(schema.element);
		return z$1.array(newElement);
	}
	if (schema instanceof z$1.ZodOptional) return applyStrictModeRecursive(schema.unwrap()).optional();
	if (schema instanceof z$1.ZodNullable) return applyStrictModeRecursive(schema.unwrap()).nullable();
	if (schema instanceof z$1.ZodUnion) {
		const newOptions = schema.options.map((opt) => applyStrictModeRecursive(opt));
		return z$1.union(newOptions);
	}
	if (isTypeNameOneOf(schema, ["ZodIntersection", "intersection"])) {
		const def = schema._def;
		const left = applyStrictModeRecursive(def.left);
		const right = applyStrictModeRecursive(def.right);
		return z$1.intersection(left, right);
	}
	if (isTypeNameOneOf(schema, ["ZodTuple", "tuple"])) {
		const newItems = schema._def.items.map((item) => applyStrictModeRecursive(item));
		return z$1.tuple(newItems);
	}
	if (isTypeNameOneOf(schema, ["ZodRecord", "record"])) {
		const def = schema._def;
		const valueType = applyStrictModeRecursive(def.valueType);
		return z$1.record(z$1.string(), valueType);
	}
	if (isTypeNameOneOf(schema, ["ZodLazy", "lazy"])) {
		const getter = schema._def.getter;
		return z$1.lazy(() => applyStrictModeRecursive(getter()));
	}
	return schema;
}

//#endregion
//#region src/ws/adapters/all-mids/wire.ts
const AllMidsUpdateSchema = z.object({
	mids: z.record(z.string(), z.number()),
	slot: numericBigint$1("slot"),
	slotIndex: z.number()
});
const AllMidsMsgSchema = z.object({
	channel: z.literal("allMids"),
	mids: z.record(z.string(), z.number()),
	slot: numericBigint$1("slot"),
	slotIndex: z.number()
});

//#endregion
//#region src/ws/adapters/all-mids/adapter.ts
const createAllMidsAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "allMids",
		schema: strictMode ? applyStrictModeRecursive(AllMidsMsgSchema) : AllMidsMsgSchema,
		buildKey: () => "allMids",
		buildSubParams: () => ({}),
		processMessage: async (message) => ({
			mids: message.mids,
			slot: message.slot,
			slotIndex: message.slotIndex
		}),
		schemaErrorMessage: "Failed to parse AllMids message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/all-mids/plugin.ts
const createAllMidsPlugin = () => ({
	channel: "allMids",
	validate: (message) => typeof message === "object" && message !== null,
	getKey: () => "allMids",
	handle: async (message, registry) => {
		registry.get("allMids")?.onMsg(message);
	}
});

//#endregion
//#region src/ws/errorHandling/ErrorSystem.ts
var PhoenixErrorSystem = class PhoenixErrorSystem {
	static instance;
	constructor() {}
	static getInstance() {
		if (!PhoenixErrorSystem.instance) PhoenixErrorSystem.instance = new PhoenixErrorSystem();
		return PhoenixErrorSystem.instance;
	}
	async handleError(error) {
		try {
			const logLevel = error.retryable ? "warn" : "error";
			const prefix = `[Phoenix Rise WS] ${error.code}`;
			console[logLevel](`${prefix}: ${error.message}`, {
				retryable: error.retryable,
				...error.context,
				originalError: error.originalError?.message
			});
			if (error.originalError) console[logLevel](`${prefix} - Original error:`, error.originalError);
		} catch (handlingError) {
			console.error("[Phoenix Rise WS] Error in error handler:", handlingError);
		}
	}
};
const handleError = async (error) => {
	await PhoenixErrorSystem.getInstance().handleError(error);
};
const initializeErrorSystem = () => {
	PhoenixErrorSystem.getInstance();
};

//#endregion
//#region src/ws/adapters/candles/wire.ts
const candlePayloadSchema = z.object({
	time: z.number().int(),
	low: z.number(),
	high: z.number(),
	open: z.number(),
	close: z.number(),
	markOpen: z.number().optional(),
	markHigh: z.number().optional(),
	markLow: z.number().optional(),
	markClose: z.number().optional(),
	volume: z.number(),
	volumeQuote: z.number().optional(),
	tradeCount: z.number().int()
});
const CandleUpdateSchema = z.object({
	candle: candlePayloadSchema,
	symbol: z.string(),
	timeframe: z.string()
});
const CandleMsgSchema = z.object({
	channel: z.literal("candle"),
	candle: candlePayloadSchema,
	symbol: z.string(),
	timeframe: z.string()
});

//#endregion
//#region src/ws/adapters/candles/adapter.ts
const createCandlesAdapter = (ws, opts, strictMode) => {
	const { timestampUnit = "s" } = opts ?? {};
	return createUpdateStream(ws, {
		channel: "candles",
		schema: strictMode ? applyStrictModeRecursive(CandleMsgSchema) : CandleMsgSchema,
		buildKey: (symbol, timeframe) => `candles:${symbol}:${timeframe}`,
		buildSubParams: (symbol, timeframe) => ({
			symbol,
			timeframe
		}),
		processMessage: async (m, [symbol, timeframe], context) => {
			if (m.symbol !== symbol || m.timeframe !== timeframe) {
				await handleError(createWrongSymbolError(`${symbol}:${timeframe}`, `${m.symbol}:${m.timeframe}`, {
					operation: "candle_validation",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
			try {
				const ts = normalizeTimestamp(m.candle.time, timestampUnit);
				return {
					candle: {
						...m.candle,
						time: ts
					},
					symbol: m.symbol,
					timeframe: m.timeframe
				};
			} catch {
				await handleError(createInvalidTimestampError(timestampUnit, {
					operation: "timestamp_normalization",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
		},
		schemaErrorMessage: "Failed to parse Candle message",
		errorMode: "console"
	}, opts);
};

//#endregion
//#region src/ws/adapters/candles/plugin.ts
const createCandlesPlugin = () => ({
	channel: "candle",
	validate: (message) => {
		return getStringField(message, "symbol") !== null && getStringField(message, "timeframe") !== null;
	},
	getKey: (message) => {
		const symbol = getStringField(message, "symbol");
		const timeframe = getStringField(message, "timeframe");
		if (!symbol || !timeframe) throw new Error("Invalid Candle message: missing symbol/timeframe");
		return `candles:${symbol}:${timeframe}`;
	},
	handle: async (message, registry) => {
		const symbol = getStringField(message, "symbol");
		const timeframe = getStringField(message, "timeframe");
		if (!symbol || !timeframe) throw new Error("Invalid Candle message: missing symbol/timeframe");
		const key = `candles:${symbol}:${timeframe}`;
		registry.get(key)?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/exchange/wire.ts
const KNOWN_EXCHANGE_DELTA_KINDS = new Set([
	"exchangeKeysUpdated",
	"exchangeStatusChanged",
	"marketAdded",
	"marketStatusChanged",
	"marketClosed",
	"marketTombstoned",
	"marketDeleted",
	"marketParameterUpdated",
	"marketMetadataUpdated"
]);
const KNOWN_MARKET_PARAMETER_UPDATE_KINDS = new Set([
	"cancelRiskFactorUpdated",
	"isolatedOnlyUpdated",
	"leverageTiersUpdated",
	"markPriceParametersUpdated",
	"openInterestCapUpdated",
	"maxLiquidationSizeUpdated",
	"upnlRiskFactorUpdated",
	"upnlRiskFactorForWithdrawalsUpdated",
	"fundingParametersUpdated",
	"marketFeesUpdated",
	"commodityMetadataUpdated"
]);
const normalizeUnknownExchangeDeltaOp = (op) => {
	const kind = op.kind;
	if (typeof kind !== "string" || KNOWN_EXCHANGE_DELTA_KINDS.has(kind)) return op;
	return {
		kind: "unknown",
		originalKind: kind,
		payload: op
	};
};
const normalizeUnknownMarketParameterUpdate = (update) => {
	const kind = update.kind;
	if (typeof kind !== "string" || KNOWN_MARKET_PARAMETER_UPDATE_KINDS.has(kind)) return update;
	return {
		kind: "unknown",
		originalKind: kind,
		payload: update
	};
};
const normalizeRiskFactorUpdateCoordinates = (update) => {
	if (update.previousBps === void 0) update.previousBps = update.previous_bps;
	if (update.newBps === void 0) update.newBps = update.new_bps;
	return update;
};
const normalizeExchangeDeltaOp = (value) => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return value;
	const op = { ...value };
	switch (op.kind) {
		case "exchangeStatusChanged":
			if (op.previousBits === void 0) op.previousBits = op.previous_bits;
			if (op.newBits === void 0) op.newBits = op.new_bits;
			if (op.previousFeatures === void 0) op.previousFeatures = op.previous_features;
			if (op.newFeatures === void 0) op.newFeatures = op.new_features;
			if (op.enabledFeatures === void 0) op.enabledFeatures = op.enabled_features;
			if (op.disabledFeatures === void 0) op.disabledFeatures = op.disabled_features;
			if (op.withdrawalsAvailable === void 0) op.withdrawalsAvailable = op.withdrawals_available ?? true;
			return op;
		case "marketStatusChanged":
			if (op.previousMarketStatus === void 0) op.previousMarketStatus = op.previous_market_status;
			if (op.newMarketStatus === void 0) op.newMarketStatus = op.new_market_status;
			return op;
		case "marketClosed":
			if (op.previousMarketStatus === void 0) op.previousMarketStatus = op.previous_market_status;
			if (op.finalizedMarkPrice === void 0) op.finalizedMarkPrice = op.finalized_mark_price;
			return op;
		case "marketTombstoned":
			if (op.previousMarketStatus === void 0) op.previousMarketStatus = op.previous_market_status;
			if (op.finalSequenceNumber === void 0) op.finalSequenceNumber = op.final_sequence_number;
			if (op.finalTradeSequenceNumber === void 0) op.finalTradeSequenceNumber = op.final_trade_sequence_number;
			if (op.finalOrderSequenceNumber === void 0) op.finalOrderSequenceNumber = op.final_order_sequence_number;
			return op;
		case "marketDeleted":
			if (op.assetId === void 0) op.assetId = op.asset_id;
			return op;
		case "marketParameterUpdated":
			if (op.update && typeof op.update === "object" && !Array.isArray(op.update)) {
				const update = normalizeUnknownMarketParameterUpdate({ ...op.update });
				if (update.kind === "cancelRiskFactorUpdated" || update.kind === "upnlRiskFactorUpdated" || update.kind === "upnlRiskFactorForWithdrawalsUpdated") op.update = normalizeRiskFactorUpdateCoordinates(update);
				else op.update = update;
			}
			return op;
		default: return normalizeUnknownExchangeDeltaOp(op);
	}
};
const ExchangeStatusChangedOpSchema = z.object({
	kind: z.literal("exchangeStatusChanged"),
	previousBits: z.number(),
	newBits: z.number(),
	previousFeatures: z.array(z.string()),
	newFeatures: z.array(z.string()),
	enabledFeatures: z.array(z.string()),
	disabledFeatures: z.array(z.string()),
	active: z.boolean(),
	gated: z.boolean(),
	withdrawalsAvailable: z.boolean().default(true)
});
const ExchangeKeysUpdatedOpSchema = z.object({
	kind: z.literal("exchangeKeysUpdated"),
	exchange: ExchangeStateSnapshotSchema
});
const MarketAddedOpSchema = z.object({
	kind: z.literal("marketAdded"),
	market: ExchangeMarketSnapshotSchema
});
const MarketStatusChangedOpSchema = z.object({
	kind: z.literal("marketStatusChanged"),
	symbol: z.string(),
	previousMarketStatus: z.string(),
	newMarketStatus: z.string()
});
const MarketClosedOpSchema = z.object({
	kind: z.literal("marketClosed"),
	symbol: z.string(),
	previousMarketStatus: z.string(),
	finalizedMarkPrice: numericBigint$1("finalizedMarkPrice")
});
const MarketTombstonedOpSchema = z.object({
	kind: z.literal("marketTombstoned"),
	symbol: z.string(),
	previousMarketStatus: z.string(),
	finalSequenceNumber: numericBigint$1("finalSequenceNumber"),
	finalTradeSequenceNumber: numericBigint$1("finalTradeSequenceNumber"),
	finalOrderSequenceNumber: numericBigint$1("finalOrderSequenceNumber")
});
const MarketDeletedOpSchema = z.object({
	kind: z.literal("marketDeleted"),
	symbol: z.string(),
	assetId: z.number()
});
const exchangeMarketParameterUpdateSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("cancelRiskFactorUpdated"),
		previous: z.number(),
		new: z.number(),
		previousBps: z.number().optional(),
		newBps: z.number().optional()
	}),
	z.object({
		kind: z.literal("isolatedOnlyUpdated"),
		previous: z.boolean(),
		new: z.boolean()
	}),
	z.object({
		kind: z.literal("leverageTiersUpdated"),
		previous: z.array(ExchangeWsLeverageTierSchema),
		new: z.array(ExchangeWsLeverageTierSchema)
	}),
	z.object({
		kind: z.literal("markPriceParametersUpdated"),
		previous: ExchangeWsMarkPriceParametersSchema,
		new: ExchangeWsMarkPriceParametersSchema
	}),
	z.object({
		kind: z.literal("openInterestCapUpdated"),
		previousBaseLots: numericBigint$1("previousBaseLots"),
		newBaseLots: numericBigint$1("newBaseLots")
	}),
	z.object({
		kind: z.literal("maxLiquidationSizeUpdated"),
		previousBaseLots: numericBigint$1("previousBaseLots"),
		newBaseLots: numericBigint$1("newBaseLots")
	}),
	z.object({
		kind: z.literal("upnlRiskFactorUpdated"),
		previous: z.number(),
		new: z.number(),
		previousBps: z.number().optional(),
		newBps: z.number().optional()
	}),
	z.object({
		kind: z.literal("upnlRiskFactorForWithdrawalsUpdated"),
		previous: z.number(),
		new: z.number(),
		previousBps: z.number().optional(),
		newBps: z.number().optional()
	}),
	z.object({
		kind: z.literal("fundingParametersUpdated"),
		previous: ExchangeWsFundingConfigSchema,
		new: ExchangeWsFundingConfigSchema
	}),
	z.object({
		kind: z.literal("marketFeesUpdated"),
		previous: ExchangeWsFeeConfigSchema,
		new: ExchangeWsFeeConfigSchema
	}),
	z.object({
		kind: z.literal("commodityMetadataUpdated"),
		previous: ExchangeWsCommodityMetadataSchema,
		new: ExchangeWsCommodityMetadataSchema
	}),
	z.object({
		kind: z.literal("unknown"),
		originalKind: z.string(),
		payload: z.record(z.string(), z.unknown())
	})
]);
const ExchangeMarketParameterUpdateSchema = exchangeMarketParameterUpdateSchema;
const MarketParameterUpdatedOpSchema = z.object({
	kind: z.literal("marketParameterUpdated"),
	symbol: z.string(),
	update: exchangeMarketParameterUpdateSchema
});
const MarketMetadataUpdatedOpSchema = z.object({
	kind: z.literal("marketMetadataUpdated"),
	symbol: z.string(),
	metadata: MarketPublicMetadataSchema.nullable().optional()
});
const UnknownExchangeDeltaOpSchema = z.object({
	kind: z.literal("unknown"),
	originalKind: z.string(),
	payload: z.record(z.string(), z.unknown())
});
const exchangeDeltaOpSchema = z.preprocess(normalizeExchangeDeltaOp, z.discriminatedUnion("kind", [
	ExchangeKeysUpdatedOpSchema,
	ExchangeStatusChangedOpSchema,
	MarketAddedOpSchema,
	MarketStatusChangedOpSchema,
	MarketClosedOpSchema,
	MarketTombstonedOpSchema,
	MarketDeletedOpSchema,
	MarketParameterUpdatedOpSchema,
	MarketMetadataUpdatedOpSchema,
	UnknownExchangeDeltaOpSchema
]));
const ExchangeDeltaOpSchema = exchangeDeltaOpSchema;
const exchangeSnapshotMsgSchema = z.object({
	channel: z.literal("exchange"),
	messageType: z.literal("snapshot"),
	version: z.number(),
	sequenceNumber: numericBigint$1("sequenceNumber"),
	slot: numericBigint$1("slot"),
	slotIndex: z.number(),
	reason: z.literal("snapshot"),
	exchange: ExchangeStateSnapshotSchema,
	markets: z.array(ExchangeMarketSnapshotSchema)
});
const ExchangeSnapshotMsgSchema = exchangeSnapshotMsgSchema;
const exchangeEncodedSnapshotMsgSchema = z.object({
	channel: z.literal("exchange"),
	messageType: z.literal("encodedSnapshot"),
	version: z.number(),
	sequenceNumber: numericBigint$1("sequenceNumber"),
	slot: numericBigint$1("slot"),
	slotIndex: z.number(),
	reason: z.literal("snapshot"),
	encoding: ExchangeSnapshotEncodingSchema,
	payload: z.string()
});
const ExchangeEncodedSnapshotMsgSchema = exchangeEncodedSnapshotMsgSchema;
const exchangeDeltaMsgSchema = z.object({
	channel: z.literal("exchange"),
	messageType: z.literal("delta"),
	version: z.number(),
	sequenceNumber: numericBigint$1("sequenceNumber"),
	slot: numericBigint$1("slot"),
	slotIndex: z.number(),
	ops: z.array(exchangeDeltaOpSchema)
});
const ExchangeDeltaMsgSchema = exchangeDeltaMsgSchema;
const exchangeWireMsgSchema = z.discriminatedUnion("messageType", [
	exchangeSnapshotMsgSchema,
	exchangeEncodedSnapshotMsgSchema,
	exchangeDeltaMsgSchema
]);
const ExchangeWireMsgSchema = exchangeWireMsgSchema;
const exchangeMsgSchema = z.discriminatedUnion("messageType", [exchangeSnapshotMsgSchema, exchangeDeltaMsgSchema]);
const ExchangeMsgSchema = exchangeMsgSchema;

//#endregion
//#region src/ws/adapters/exchange/adapter.ts
const createExchangeAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "exchange",
		schema: strictMode ? applyStrictModeRecursive(ExchangeWireMsgSchema) : ExchangeWireMsgSchema,
		buildKey: () => "exchange",
		buildSubParams: () => opts?.encoding === void 0 ? {} : { encoding: opts.encoding },
		processMessage: (message) => message.messageType === "encodedSnapshot" ? decodeExchangeSnapshot(message) : message,
		schemaErrorMessage: "Failed to parse exchange message"
	}, opts);
};
const decodeExchangeSnapshot = (message) => {
	const decodedBytes = decompress(base64.decode(message.payload));
	const decodedText = new TextDecoder().decode(decodedBytes);
	const decoded = JSON.parse(decodedText);
	const snapshotResult = ExchangeSnapshotMsgSchema.safeParse({
		channel: "exchange",
		messageType: "snapshot",
		...decoded
	});
	if (!snapshotResult.success) throw new Error("Failed to decode encoded exchange snapshot");
	const snapshot = snapshotResult.data;
	if (snapshot.version !== message.version || snapshot.sequenceNumber !== message.sequenceNumber || snapshot.slot !== message.slot || snapshot.slotIndex !== message.slotIndex || snapshot.reason !== message.reason) throw new Error("Encoded exchange snapshot metadata mismatch");
	return snapshot;
};

//#endregion
//#region src/ws/adapters/exchange/plugin.ts
const createExchangePlugin = () => ({
	channel: "exchange",
	validate: (message) => {
		return typeof message === "object" && message !== null;
	},
	getKey: () => "exchange",
	handle: async (message, registry) => {
		registry.get("exchange")?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/exchange-status/wire.ts
const ExchangeStatusPayloadSchema = z.object({
	exchangeStatusBits: z.number().int().refine((n) => Number.isSafeInteger(n) && n >= 0 && n <= 255, { message: "exchangeStatusBits must be a u8" }),
	previousExchangeStatusBits: z.number().int().refine((n) => Number.isSafeInteger(n) && n >= 0 && n <= 255, { message: "previousExchangeStatusBits must be a u8" }),
	active: z.boolean(),
	gated: z.boolean(),
	withdrawalsAvailable: z.boolean().default(true),
	authority: z.string()
}).passthrough();
const ExchangeStatusMsgSchema = z.object({
	channel: z.literal("exchangeStatus"),
	id: z.string(),
	notificationType: z.string(),
	data: ExchangeStatusPayloadSchema,
	isRead: z.boolean(),
	createdAt: z.string(),
	traderId: z.number().nullable().optional(),
	readAt: z.string().nullable().optional()
});

//#endregion
//#region src/ws/adapters/exchange-status/adapter.ts
const createExchangeStatusAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "exchangeStatus",
		schema: strictMode ? applyStrictModeRecursive(ExchangeStatusMsgSchema) : ExchangeStatusMsgSchema,
		buildKey: () => "exchangeStatus",
		buildSubParams: () => ({}),
		processMessage: (m) => ({
			id: m.id,
			notificationType: m.notificationType,
			data: m.data,
			isRead: m.isRead,
			createdAt: m.createdAt
		}),
		schemaErrorMessage: "Failed to parse ExchangeStatus message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/exchange-status/plugin.ts
const createExchangeStatusPlugin = () => ({
	channel: "exchangeStatus",
	validate: (message) => {
		return typeof message === "object" && message !== null;
	},
	getKey: () => "exchangeStatus",
	handle: async (message, registry) => {
		registry.get("exchangeStatus")?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/fills/wire.ts
const FillDataSchema = z.object({
	marketSymbol: z.string(),
	baseQty: z.string(),
	quoteQty: z.string(),
	price: z.string(),
	timestamp: z.union([
		z.number(),
		z.string(),
		z.bigint()
	]),
	transactionSignature: z.string(),
	instructionType: z.string()
});
const FillUpdateSchema = z.object({
	symbol: z.string(),
	fill: FillDataSchema.and(z.object({ timestampMs: z.number() }))
});
const FillsMsgSchema = z.object({
	channel: z.literal("fills"),
	symbol: z.string(),
	fills: z.array(FillDataSchema)
});

//#endregion
//#region src/ws/adapters/fills/adapter.ts
const createFillsAdapter = (ws, opts, strictMode) => {
	const { timestampUnit = "ms" } = opts ?? {};
	return createUpdateStream(ws, {
		channel: "fills",
		schema: strictMode ? applyStrictModeRecursive(FillsMsgSchema) : FillsMsgSchema,
		buildKey: (symbol) => symbol ? `fills:${symbol}` : "fills",
		buildSubParams: (symbol) => symbol ? { marketSymbol: symbol } : {},
		processMessage: (message, [symbol]) => {
			const updates = [];
			for (const fill of message.fills) {
				const parsed = FillDataSchema.safeParse(fill);
				if (!parsed.success) continue;
				const fillData = parsed.data;
				if (symbol && fillData.marketSymbol !== symbol) continue;
				const baseQty = Number.parseFloat(fillData.baseQty);
				const quoteQty = Number.parseFloat(fillData.quoteQty);
				fillData.price = Math.abs(baseQty) > 0 && Number.isFinite(baseQty) && Number.isFinite(quoteQty) ? (Math.abs(quoteQty) / Math.abs(baseQty)).toString() : fillData.price;
				let timestampMs;
				try {
					timestampMs = normalizeTimestamp(fillData.timestamp, timestampUnit);
				} catch {
					handleError(createInvalidTimestampError(timestampUnit, { operation: "timestamp_normalization" }));
					continue;
				}
				const isIsoString = typeof fillData.timestamp === "string" && !/^-?\\d+$/.test(fillData.timestamp);
				updates.push({
					symbol: message.symbol,
					fill: {
						...fillData,
						timestamp: isIsoString ? timestampMs : BigInt(fillData.timestamp),
						timestampMs
					}
				});
			}
			return updates;
		},
		schemaErrorMessage: "Failed to parse Fills message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/fills/plugin.ts
const getSymbol = (message) => getStringField(message, "symbol");
const hasFillsArray = (message) => isRecord(message) && Array.isArray(message.fills);
const createFillsPlugin = () => ({
	channel: "fills",
	validate: (message) => getSymbol(message) !== null && hasFillsArray(message),
	getKey: (message) => {
		const symbol = getSymbol(message);
		if (!symbol) throw new Error("Invalid Fills message: missing symbol");
		return `fills:${symbol}`;
	},
	handle: async (message, registry) => {
		const symbol = getSymbol(message);
		if (!symbol || !hasFillsArray(message)) throw new Error("Invalid Fills message: missing symbol or fills array");
		registry.get(`fills:${symbol}`)?.onMsg(message);
		registry.get("fills")?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/funding-rate/wire.ts
const FundingRateUpdateSchema = z.object({
	symbol: z.string(),
	funding: z.number()
});
const FundingRateMsgSchema = z.object({
	channel: z.literal("fundingRate"),
	symbol: z.string(),
	funding: z.number()
});

//#endregion
//#region src/ws/adapters/funding-rate/adapter.ts
const createFundingRateAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "fundingRate",
		schema: strictMode ? applyStrictModeRecursive(FundingRateMsgSchema) : FundingRateMsgSchema,
		buildKey: (symbol) => `fundingRate:${symbol}`,
		buildSubParams: (symbol) => ({ symbol }),
		processMessage: async (message, [symbol], context) => {
			if (message.symbol !== symbol) {
				await handleError(createWrongSymbolError(symbol, message.symbol, {
					operation: "funding_rate_validation",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
			return {
				symbol: message.symbol,
				funding: message.funding
			};
		},
		schemaErrorMessage: "Failed to parse FundingRate message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/funding-rate/plugin.ts
const createFundingRatePlugin = () => ({
	channel: "fundingRate",
	validate: (message) => {
		return getStringField(message, "symbol") !== null;
	},
	getKey: (message) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid FundingRate message: missing symbol");
		return `fundingRate:${symbol}`;
	},
	handle: async (message, registry) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid FundingRate message: missing symbol");
		registry.get(`fundingRate:${symbol}`)?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/l2-book/wire.ts
const L2BookUpdateSchema = z.object({
	market: z.string(),
	ts: z.number(),
	slot: numericBigint$1("slot"),
	bids: z.array(z.tuple([z.number(), z.number()])),
	asks: z.array(z.tuple([z.number(), z.number()])),
	bypassExecutionBand: z.boolean().optional()
});
const OrderbookUpdateSchema = L2BookUpdateSchema;
const L2BookMsgSchema = z.object({
	channel: z.literal("l2Book"),
	coin: z.string(),
	timestamp: numericBigint$1("timestamp"),
	slot: numericBigint$1("slot"),
	bids: z.array(z.tuple([z.number(), z.number()])),
	asks: z.array(z.tuple([z.number(), z.number()])),
	bypassExecutionBand: z.boolean().optional()
});

//#endregion
//#region src/ws/adapters/l2-book/adapter.ts
const buildL2BookSubscriptionKey = (coin, bypassExecutionBand) => {
	return bypassExecutionBand ? `l2Book:${coin}:bypassExecutionBand` : `l2Book:${coin}`;
};
const createL2BookAdapter = (ws, opts, strictMode) => {
	const { timestampUnit = "s" } = opts ?? {};
	const stream = createUpdateStream(ws, {
		channel: "l2Book",
		schema: strictMode ? applyStrictModeRecursive(L2BookMsgSchema) : L2BookMsgSchema,
		buildKey: (market, options) => buildL2BookSubscriptionKey(market, options?.bypassExecutionBand),
		buildSubParams: (market, options) => ({
			coin: market,
			...options?.bypassExecutionBand === void 0 ? {} : { bypassExecutionBand: options.bypassExecutionBand }
		}),
		processMessage: async (message, [market], context) => {
			if (message.coin !== market) {
				await handleError(createWrongMarketError(market, message.coin, {
					operation: "l2_book_validation",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
			try {
				const ts = normalizeTimestamp(message.timestamp, timestampUnit);
				return {
					market: message.coin,
					ts,
					slot: BigInt(message.slot),
					bids: message.bids,
					asks: message.asks,
					bypassExecutionBand: message.bypassExecutionBand
				};
			} catch {
				await handleError(createInvalidTimestampError(timestampUnit, {
					operation: "timestamp_normalization",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
		},
		schemaErrorMessage: "Failed to parse L2Book message"
	}, opts);
	const adapter = (market, optionsOrSignal, signal) => {
		return stream(market, optionsOrSignal instanceof AbortSignal ? void 0 : optionsOrSignal, optionsOrSignal instanceof AbortSignal ? optionsOrSignal : signal);
	};
	return adapter;
};

//#endregion
//#region src/ws/adapters/l2-book/plugin.ts
const createL2BookPlugin = () => ({
	channel: "l2Book",
	validate: (message) => {
		return getStringField(message, "coin") !== null;
	},
	getKey: (message) => {
		const coin = getStringField(message, "coin");
		if (!coin) throw new Error("Invalid L2Book message: missing coin");
		return buildL2BookSubscriptionKey(coin, getBooleanField(message, "bypassExecutionBand") ?? void 0);
	},
	handle: async (message, registry) => {
		const coin = getStringField(message, "coin");
		if (!coin) throw new Error("Invalid L2Book message: missing coin");
		const key = buildL2BookSubscriptionKey(coin, getBooleanField(message, "bypassExecutionBand") ?? void 0);
		registry.get(key)?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/mark-price/wire.ts
const MarkPriceMsgSchema = z.object({
	channel: z.literal("markPrice"),
	symbol: z.string(),
	slot: numericBigint$1("slot"),
	slotIndex: z.number(),
	markPrice: z.number()
});

//#endregion
//#region src/ws/adapters/mark-price/adapter.ts
const createMarkPriceAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "markPrice",
		schema: strictMode ? applyStrictModeRecursive(MarkPriceMsgSchema) : MarkPriceMsgSchema,
		buildKey: (symbol) => `markPrice:${symbol}`,
		buildSubParams: (symbol) => ({ symbol }),
		processMessage: (m) => ({
			symbol: m.symbol,
			slot: m.slot,
			slotIndex: m.slotIndex,
			markPrice: m.markPrice
		}),
		schemaErrorMessage: "Failed to parse MarkPrice message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/mark-price/plugin.ts
const createMarkPricePlugin = () => ({
	channel: "markPrice",
	validate: (message) => {
		return getStringField(message, "symbol") !== null;
	},
	getKey: (message) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid MarkPrice message: missing symbol");
		return `markPrice:${symbol}`;
	},
	handle: async (message, registry) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid MarkPrice message: missing symbol");
		const key = `markPrice:${symbol}`;
		const sub = registry.get(key);
		if (sub) sub.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/market/wire.ts
const MarketUpdateSchema = z.object({
	symbol: z.string(),
	dayNtlVlm: z.number(),
	prevDayPx: z.number(),
	markPx: z.number(),
	midPx: z.number().nullable().optional(),
	funding: z.number(),
	openInterest: z.number(),
	oraclePx: z.number()
});
const MarketMsgSchema = z.object({
	channel: z.literal("market"),
	symbol: z.string(),
	dayNtlVlm: z.number(),
	prevDayPx: z.number(),
	markPx: z.number(),
	midPx: z.number().nullable().optional(),
	funding: z.number(),
	openInterest: z.number(),
	oraclePx: z.number()
});

//#endregion
//#region src/ws/adapters/market/adapter.ts
const createMarketAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "market",
		schema: strictMode ? applyStrictModeRecursive(MarketMsgSchema) : MarketMsgSchema,
		buildKey: (symbol) => `market:${symbol}`,
		buildSubParams: (symbol) => ({ symbol }),
		processMessage: async (message, [symbol], context) => {
			if (message.symbol !== symbol) {
				await handleError(createWrongSymbolError(symbol, message.symbol, {
					operation: "market_validation",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
			return {
				symbol: message.symbol,
				dayNtlVlm: message.dayNtlVlm,
				prevDayPx: message.prevDayPx,
				markPx: message.markPx,
				midPx: message.midPx,
				funding: message.funding,
				openInterest: message.openInterest,
				oraclePx: message.oraclePx
			};
		},
		schemaErrorMessage: "Failed to parse Market message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/market/plugin.ts
const createMarketPlugin = () => ({
	channel: "market",
	validate: (message) => {
		return getStringField(message, "symbol") !== null;
	},
	getKey: (message) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid Market message: missing symbol");
		return `market:${symbol}`;
	},
	handle: async (message, registry) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid Market message: missing symbol");
		registry.get(`market:${symbol}`)?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/market-stats/wire.ts
const MarketStatsUpdateSchema = z.object({
	symbol: z.string(),
	stats: z.object({
		timestamp: numericBigint$1("timestamp"),
		openInterest: z.number(),
		markPrice: z.number(),
		oraclePrice: z.number(),
		prevDayMarkPrice: z.number(),
		dayVolumeUsd: z.number(),
		dayVolumeBase: z.number(),
		currentFundingRate: z.number(),
		eightHourFundingRate: z.number(),
		annualizedFundingRate: z.number()
	})
});
const MarketStatsMsgSchema = z.object({
	channel: z.literal("marketStats"),
	symbol: z.string(),
	timestamp: numericBigint$1("timestamp"),
	openInterest: z.number(),
	markPrice: z.number(),
	oraclePrice: z.number(),
	prevDayMarkPrice: z.number(),
	dayVolumeUsd: z.number(),
	dayVolumeBase: z.number(),
	currentFundingRate: z.number(),
	eightHourFundingRate: z.number(),
	annualizedFundingRate: z.number()
});

//#endregion
//#region src/ws/adapters/market-stats/adapter.ts
const createMarketStatsAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "marketStats",
		schema: strictMode ? applyStrictModeRecursive(MarketStatsMsgSchema) : MarketStatsMsgSchema,
		buildKey: (symbol) => symbol ? `marketStats:${symbol}` : "marketStats",
		buildSubParams: (symbol) => symbol ? { symbol } : {},
		processMessage: (m, [symbol]) => {
			if (symbol && m.symbol !== symbol) return null;
			let timestampMs;
			try {
				timestampMs = normalizeTimestamp(m.timestamp, "s");
			} catch {
				handleError(createInvalidTimestampError("s", { operation: "timestamp_normalization" }));
				return null;
			}
			return {
				symbol: m.symbol,
				stats: {
					timestamp: BigInt(timestampMs),
					openInterest: m.openInterest,
					markPrice: m.markPrice,
					oraclePrice: m.oraclePrice,
					prevDayMarkPrice: m.prevDayMarkPrice,
					dayVolumeUsd: m.dayVolumeUsd,
					dayVolumeBase: m.dayVolumeBase,
					currentFundingRate: m.currentFundingRate,
					eightHourFundingRate: m.eightHourFundingRate,
					annualizedFundingRate: m.annualizedFundingRate
				}
			};
		},
		schemaErrorMessage: "Failed to parse MarketStats message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/market-stats/plugin.ts
const createMarketStatsPlugin = () => ({
	channel: "marketStats",
	validate: (message) => {
		return getStringField(message, "symbol") !== null;
	},
	getKey: (message) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid MarketStats message: missing symbol");
		return `marketStats:${symbol}`;
	},
	handle: async (message, registry) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid MarketStats message: missing symbol");
		const symbolKey = `marketStats:${symbol}`;
		const symbolSub = registry.get(symbolKey);
		if (symbolSub) {
			symbolSub.onMsg(message);
			return;
		}
		const globalSub = registry.get("marketStats");
		if (globalSub) globalSub.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/notifications/wire.ts
const NotificationMsgSchema = z.object({
	channel: z.literal("notification"),
	payload: NotificationItemSchema,
	authority: z.string(),
	traderPubkey: z.string(),
	traderPdaIndex: z.number()
});

//#endregion
//#region src/ws/adapters/notifications/adapter.ts
const buildKey = (params) => {
	const { userId, authority } = params;
	if (userId != null && authority != null) throw new Error("Notifications subscription requires exactly one of userId or authority");
	if (userId != null) return `notifications:privy:${userId}`;
	if (authority != null) return `notifications:authority:${authority}`;
	throw new Error("Notifications subscription requires exactly one of userId or authority");
};
const buildSubParams = (params) => {
	const { userId, authority } = params;
	if (userId != null && authority != null) throw new Error("Notifications subscription requires exactly one of userId or authority");
	if (userId != null) return { userId };
	if (authority != null) return { authority };
	throw new Error("Notifications subscription requires exactly one of userId or authority");
};
const createNotificationsAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "notifications",
		schema: strictMode ? applyStrictModeRecursive(NotificationMsgSchema) : NotificationMsgSchema,
		buildKey,
		buildSubParams,
		processMessage: (message) => message.payload,
		schemaErrorMessage: "Failed to parse Notification message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/notifications/plugin.ts
const isNotificationMessage = (message) => {
	if (!isRecord(message)) return false;
	const payload = message.payload;
	if (!isRecord(payload)) return false;
	return getStringField(payload, "source") !== null && getNumberField(payload, "id") !== null && getStringField(payload, "notificationType") !== null && getBooleanField(payload, "acked") !== null && getStringField(payload, "createdAt") !== null;
};
const createNotificationsPlugin = () => ({
	channel: "notification",
	validate: (message) => isNotificationMessage(message),
	getKey: () => "notification",
	handle: async (message, registry) => {
		if (!isNotificationMessage(message)) throw new Error("Invalid Notification message");
		for (const [key, sub] of registry.entries()) if (key.startsWith("notifications:")) sub.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/orderbook/wire.ts
const OrderbookSnapshotUpdateSchema = z.object({
	symbol: z.string(),
	orderbook: L2OrderbookSchema,
	bypassExecutionBand: z.boolean().optional()
});
const OrderbookMsgSchema = z.object({
	channel: z.literal("orderbook"),
	symbol: z.string(),
	orderbook: L2OrderbookSchema,
	bypassExecutionBand: z.boolean().optional()
});

//#endregion
//#region src/ws/adapters/orderbook/adapter.ts
const buildOrderbookSubscriptionKey = (symbol, bypassExecutionBand) => {
	return bypassExecutionBand ? `orderbook:${symbol}:bypassExecutionBand` : `orderbook:${symbol}`;
};
const createOrderbookAdapter = (ws, opts, strictMode) => {
	const stream = createUpdateStream(ws, {
		channel: "orderbook",
		schema: strictMode ? applyStrictModeRecursive(OrderbookMsgSchema) : OrderbookMsgSchema,
		buildKey: (symbol, options) => buildOrderbookSubscriptionKey(symbol, options?.bypassExecutionBand),
		buildSubParams: (symbol, options) => ({
			symbol,
			...options?.bypassExecutionBand === void 0 ? {} : { bypassExecutionBand: options.bypassExecutionBand }
		}),
		processMessage: async (message, [symbol], context) => {
			if (message.symbol !== symbol) {
				await handleError(createWrongSymbolError(symbol, message.symbol, {
					operation: "orderbook_snapshot_validation",
					subscriptionKey: context.subscriptionKey
				}));
				return null;
			}
			return {
				symbol: message.symbol,
				orderbook: message.orderbook,
				bypassExecutionBand: message.bypassExecutionBand
			};
		},
		schemaErrorMessage: "Failed to parse Orderbook message"
	}, opts);
	const adapter = (symbol, optionsOrSignal, signal) => {
		return stream(symbol, optionsOrSignal instanceof AbortSignal ? void 0 : optionsOrSignal, optionsOrSignal instanceof AbortSignal ? optionsOrSignal : signal);
	};
	return adapter;
};

//#endregion
//#region src/ws/adapters/orderbook/plugin.ts
const createOrderbookPlugin = () => ({
	channel: "orderbook",
	validate: (message) => {
		return getStringField(message, "symbol") !== null;
	},
	getKey: (message) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid Orderbook message: missing symbol");
		return buildOrderbookSubscriptionKey(symbol, getBooleanField(message, "bypassExecutionBand") ?? void 0);
	},
	handle: async (message, registry) => {
		const symbol = getStringField(message, "symbol");
		if (!symbol) throw new Error("Invalid Orderbook message: missing symbol");
		const key = buildOrderbookSubscriptionKey(symbol, getBooleanField(message, "bypassExecutionBand") ?? void 0);
		registry.get(key)?.onMsg(message);
	}
});

//#endregion
//#region src/ws/adapters/trader-state/wire.ts
const TraderStateUpdateObjectSchema = z.object({
	authority: z.string(),
	traderPdaIndex: z.number(),
	slot: numericBigint$1("slot"),
	messageType: z.enum(["snapshot", "delta"]),
	version: z.number().optional(),
	capabilities: TraderStateCapabilitiesSchema.optional(),
	makerFeeOverrideMultiplier: z.number().optional(),
	takerFeeOverrideMultiplier: z.number().optional(),
	subaccounts: z.array(TraderStateSubaccountSnapshotSchema).default([]),
	deltas: z.array(TraderStateSubaccountDeltaSchema).default([])
});
const TraderStateServerMessageToUpdateSchema = TraderStateServerMessageSchema.transform((message) => ({
	authority: message.authority,
	traderPdaIndex: message.traderPdaIndex,
	slot: message.slot,
	messageType: message.messageType,
	version: message.version,
	capabilities: message.capabilities,
	makerFeeOverrideMultiplier: message.makerFeeOverrideMultiplier,
	takerFeeOverrideMultiplier: message.takerFeeOverrideMultiplier,
	subaccounts: message.subaccounts ?? [],
	deltas: message.deltas ?? []
}));
const TraderStateUpdateSchema = z.union([TraderStateUpdateObjectSchema, TraderStateServerMessageToUpdateSchema]);

//#endregion
//#region src/ws/adapters/trader-state/adapter.ts
const buildTraderStateSubscriptionKey = (authority, traderPdaIndex) => `traderState:${authority}:${traderPdaIndex}`;
const createTraderStateAdapter = (ws, opts, strictMode) => {
	return createUpdateStream(ws, {
		channel: "traderState",
		schema: strictMode ? applyStrictModeRecursive(TraderStateServerMessageSchema) : TraderStateServerMessageSchema,
		buildKey: buildTraderStateSubscriptionKey,
		buildSubParams: (authority, traderPdaIndex) => ({
			authority,
			traderPdaIndex
		}),
		processMessage: (m, [authority, traderPdaIndex]) => {
			if (m.authority !== authority || m.traderPdaIndex !== traderPdaIndex) {
				console.error("Received TraderState message for incorrect subscriber", {
					expectedAuthority: authority,
					receivedAuthority: m.authority,
					expectedPdaIndex: traderPdaIndex,
					receivedPdaIndex: m.traderPdaIndex
				});
				return null;
			}
			return {
				authority: m.authority,
				traderPdaIndex: m.traderPdaIndex,
				slot: m.slot,
				messageType: m.messageType,
				version: m.version,
				capabilities: m.capabilities,
				makerFeeOverrideMultiplier: m.makerFeeOverrideMultiplier,
				takerFeeOverrideMultiplier: m.takerFeeOverrideMultiplier,
				subaccounts: m.subaccounts ?? [],
				deltas: m.deltas ?? []
			};
		},
		schemaErrorMessage: "Failed to parse TraderState message"
	}, opts);
};

//#endregion
//#region src/ws/adapters/trader-state/plugin.ts
const createTraderStatePlugin = () => ({
	channel: "traderState",
	validate: (message) => {
		return getStringField(message, "authority") !== null && getNumberField(message, "traderPdaIndex") !== null;
	},
	getKey: (message) => {
		const authority = getStringField(message, "authority");
		const traderPdaIndex = getNumberField(message, "traderPdaIndex");
		if (!authority || traderPdaIndex === null) throw new Error("Invalid TraderState message: missing fields");
		return buildTraderStateSubscriptionKey(authority, traderPdaIndex);
	},
	handle: async (message, registry) => {
		const authority = getStringField(message, "authority");
		const traderPdaIndex = getNumberField(message, "traderPdaIndex");
		if (!authority || traderPdaIndex === null) throw new Error("Invalid TraderState message: missing fields");
		const key = buildTraderStateSubscriptionKey(authority, traderPdaIndex);
		registry.get(key)?.onMsg(message);
	}
});

//#endregion
//#region src/ws/registerSubscriptions.ts
const registeredChannelsByClient = /* @__PURE__ */ new WeakMap();
const getRegisteredChannelsForClient = (ws) => {
	let existing = registeredChannelsByClient.get(ws);
	if (!existing) {
		existing = /* @__PURE__ */ new Map();
		registeredChannelsByClient.set(ws, existing);
	}
	return existing;
};
const ensureMessageChannelRegistered = (ws, definition) => {
	const registeredMessageChannels = getRegisteredChannelsForClient(ws);
	const messageChannel = definition.messageChannel ?? definition.subscriptionChannel;
	const existingChannel = registeredMessageChannels.get(messageChannel);
	if (!existingChannel) {
		const parseMessage = (message) => definition.schema.safeParse(message);
		ws.registerChannel(messageChannel, {
			validate: (message) => parseMessage(message).success,
			getKey: (message) => {
				const parsed = parseMessage(message);
				if (!parsed.success) throw parsed.error;
				return definition.getKeyFromMessage(parsed.data);
			}
		});
		registeredMessageChannels.set(messageChannel, {
			schema: definition.schema,
			getKeyFromMessage: definition.getKeyFromMessage
		});
		return;
	}
	if (existingChannel.schema !== definition.schema || existingChannel.getKeyFromMessage !== definition.getKeyFromMessage) throw new Error(`Custom WebSocket message channel already registered with a different configuration: ${messageChannel}`);
};
const registerSubscription = (ws, definition) => {
	ensureMessageChannelRegistered(ws, definition);
	return createUpdateStream(ws, {
		channel: definition.subscriptionChannel,
		schema: definition.schema,
		buildKey: definition.buildKey,
		buildSubParams: definition.buildSubParams,
		processMessage: definition.processMessage,
		errorMode: definition.errorMode,
		schemaErrorMessage: definition.schemaErrorMessage
	}, definition.options);
};
const registerSubscriptions = (ws, definitions) => {
	const adapters = {};
	for (const [name, definition] of Object.entries(definitions)) adapters[name] = registerSubscription(ws, definition);
	return adapters;
};

//#endregion
//#region src/ws/messageHandler.ts
const createMessageHandler = (pluginRegistry) => {
	return async (rawMessage, registry) => {
		try {
			const parsedMessage = JSON.parse(rawMessage);
			if (typeof parsedMessage !== "object" || parsedMessage === null || !("channel" in parsedMessage) || typeof parsedMessage.channel !== "string") {
				await handleError(new InvalidMessageFormatError("Invalid message format: missing or invalid channel field", {
					timestamp: Date.now(),
					rawMessage: parsedMessage,
					operation: "message_parsing"
				}));
				return;
			}
			const message = parsedMessage;
			const handler = pluginRegistry.getHandler(message.channel);
			if (!handler) {
				await handleError(createUnknownChannelError(message.channel, message, { operation: "message_routing" }));
				return;
			}
			if (!handler.validate(message)) {
				await handleError(new InvalidMessageFormatError(`Invalid message format for ${message.channel} channel`, {
					timestamp: Date.now(),
					rawMessage: message,
					operation: `${message.channel}_validation`
				}));
				return;
			}
			await handler.handle(message, registry);
		} catch (error) {
			await handleError(createParseError("Failed to parse WebSocket message", rawMessage, { operation: "json_parsing" }, error instanceof Error ? error : new Error(String(error))));
		}
	};
};

//#endregion
//#region src/ws/plugins/default.ts
const createErrorPlugin = (onServerErrorFrame) => {
	return () => ({
		channel: "error",
		validate: (message) => {
			if (!message || typeof message !== "object") return false;
			const candidate = message;
			return typeof candidate.error === "string" && typeof candidate.code === "number";
		},
		getKey: () => "error",
		handle: async (message) => {
			const candidate = message;
			onServerErrorFrame?.({
				channel: "error",
				error: candidate.error,
				code: candidate.code
			});
		}
	});
};
const createDefaultPlugins = (options = {}) => [
	createAllMidsPlugin,
	createFundingRatePlugin,
	createMarketPlugin,
	createOrderbookPlugin,
	createL2BookPlugin,
	createCandlesPlugin,
	createExchangePlugin,
	createExchangeStatusPlugin,
	createFillsPlugin,
	createMarkPricePlugin,
	createMarketStatsPlugin,
	createNotificationsPlugin,
	createTraderStatePlugin,
	createSubscriptionStatusPlugin,
	createErrorPlugin(options.onServerErrorFrame)
];

//#endregion
//#region src/ws/plugins/registry.ts
const createPluginRegistry = (plugins = []) => {
	const pluginMap = /* @__PURE__ */ new Map();
	plugins.forEach((pluginFactory) => {
		const plugin = pluginFactory();
		pluginMap.set(plugin.channel, plugin);
	});
	return {
		register: (pluginFactory) => {
			const plugin = pluginFactory();
			pluginMap.set(plugin.channel, plugin);
		},
		unregister: (channel) => {
			pluginMap.delete(channel);
		},
		getHandler: (channel) => {
			return pluginMap.get(channel);
		},
		getAllChannels: () => {
			return Array.from(pluginMap.keys());
		}
	};
};

//#endregion
//#region src/ws/debug.ts
const isWsDebugEnabled = () => isRiseDebugEnabled("ws");
const debugWs = (message, details) => {
	debugRise("ws", message, details);
};

//#endregion
//#region src/ws/backoff.ts
const computeBackoffMs = (attempt, backoff, opts) => {
	if (attempt <= 0) return 0;
	if (!backoff) return 0;
	const baseMs = Math.max(0, backoff.baseMs);
	const maxMs = Math.max(0, backoff.maxMs);
	if (baseMs === 0 || maxMs === 0) return 0;
	const raw = baseMs * 2 ** (attempt - 1);
	const capped = Math.min(raw, maxMs);
	const jitter = opts?.jitter ?? "equal";
	if (jitter === "none") return capped;
	const random = opts?.random ?? Math.random;
	const r = Math.max(0, Math.min(1, random()));
	if (jitter === "full") return Math.floor(r * capped);
	return Math.floor(capped / 2 + r * (capped / 2));
};

//#endregion
//#region src/ws/authLifecycleMachine.ts
const AUTH_CLOSE_CODES = new Set([
	4401,
	4403,
	1008
]);
const AUTH_CLOSE_REASONS = new Set([
	"access_token_expired",
	"invalid_access_token",
	"access_jti_mismatch",
	"session_missing"
]);
const nextReconnect = (context, mode) => {
	if (mode === "immediate") return {
		reconnectAttempt: 0,
		effect: {
			type: "schedule_connect",
			waitMs: 0,
			mode
		}
	};
	const reconnectAttempt = context.reconnectAttempt + 1;
	return {
		reconnectAttempt,
		effect: {
			type: "schedule_connect",
			waitMs: computeBackoffMs(reconnectAttempt, context.backoff, { jitter: "equal" }),
			mode
		}
	};
};
const withQueuedReconnect = (context, mode, hasSocket) => {
	if (hasSocket) return {
		reconnectQueued: true,
		reconnectMode: context.reconnectQueued && context.reconnectMode === "backoff" && mode === "immediate" ? "immediate" : context.reconnectQueued ? context.reconnectMode : mode,
		closeForReconnect: true,
		effects: context.closeForReconnect ? context.effects : [...context.effects, { type: "close_socket" }]
	};
	const { reconnectAttempt, effect } = nextReconnect(context, mode);
	return {
		reconnectQueued: false,
		reconnectMode: mode,
		reconnectAttempt,
		closeForReconnect: false,
		effects: [...context.effects, effect]
	};
};
const onSocketClosed = (context, mode, event) => {
	const { reconnectAttempt, effect } = nextReconnect(context, mode);
	const effects = [...context.effects, effect];
	let lastError = null;
	if (!context.closeForReconnect) if (event.reason && AUTH_CLOSE_REASONS.has(event.reason) || event.code !== void 0 && AUTH_CLOSE_CODES.has(event.code)) {
		effects.push({ type: "handle_auth_close_policy" });
		lastError = {
			reason: "auth_close_policy",
			code: event.code,
			message: event.reason
		};
	} else lastError = {
		reason: "socket_close",
		code: event.code,
		message: event.reason
	};
	return {
		reconnectAttempt,
		reconnectQueued: false,
		reconnectMode: mode,
		closeForReconnect: false,
		connectionAuth: "anonymous",
		lastError,
		effects
	};
};
const onAuthSessionChanged = (context, event, inAwaitingAuth) => {
	if (context.authMode === "anonymous") return {};
	if (context.authMode === "authenticated") {
		if (!event.token) return {
			knownAuthToken: null,
			lastError: {
				reason: "auth_session_missing",
				message: "Authenticated websocket session is missing"
			},
			closeForReconnect: false,
			effects: event.hasSocket ? [...context.effects, { type: "close_socket" }] : context.effects
		};
		if (inAwaitingAuth || event.token !== context.knownAuthToken) return {
			knownAuthToken: event.token,
			...withQueuedReconnect(context, "immediate", event.hasSocket)
		};
		return { knownAuthToken: event.token };
	}
	if (event.token && (inAwaitingAuth || event.token !== context.knownAuthToken)) return {
		knownAuthToken: event.token,
		...withQueuedReconnect(context, "immediate", event.hasSocket)
	};
	if (!event.token && context.connectionAuth !== "anonymous") return {
		knownAuthToken: null,
		...withQueuedReconnect(context, "immediate", event.hasSocket)
	};
	return { knownAuthToken: event.token };
};
const wsLifecycleMachine = setup({ types: {
	context: {},
	events: {},
	input: {}
} }).createMachine({
	id: "riseWsLifecycle",
	initial: "idle",
	context: ({ input }) => ({
		closeForReconnect: false,
		connectionAuth: "anonymous",
		pendingAuth: "anonymous",
		reconnectAttempt: 0,
		reconnectQueued: false,
		reconnectMode: "backoff",
		knownAuthToken: null,
		authMode: input.authMode,
		effects: [],
		lastError: null,
		backoff: input.backoff
	}),
	states: {
		idle: { on: {
			CONNECT_START: {
				target: "connecting",
				actions: assign(({ event }) => ({
					pendingAuth: event.pendingAuth,
					closeForReconnect: false,
					lastError: null
				}))
			},
			AWAIT_AUTH: { target: "awaitingAuth" },
			AUTH_SESSION_CHANGED: [{
				guard: ({ context, event }) => context.authMode === "authenticated" && event.token === null,
				target: "awaitingAuth",
				actions: assign(({ context, event }) => onAuthSessionChanged(context, event, false))
			}, { actions: assign(({ context, event }) => onAuthSessionChanged(context, event, false)) }],
			AUTH_TOKEN_OBSERVED: { actions: assign(({ event }) => ({ knownAuthToken: event.token })) },
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => withQueuedReconnect(context, event.mode, event.hasSocket)) },
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		connecting: { on: {
			SOCKET_OPEN: {
				target: "connected",
				actions: assign(({ context }) => ({
					closeForReconnect: false,
					reconnectAttempt: 0,
					reconnectQueued: false,
					connectionAuth: context.pendingAuth,
					lastError: null
				}))
			},
			AWAIT_AUTH: { target: "awaitingAuth" },
			SOCKET_CLOSE: {
				target: "idle",
				actions: assign(({ context, event }) => {
					return onSocketClosed(context, context.closeForReconnect ? context.reconnectMode : "backoff", event);
				})
			},
			SOCKET_ERROR: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...onSocketClosed(context, "backoff", { type: "SOCKET_CLOSE" }),
					lastError: {
						reason: "socket_error",
						message: event.message
					}
				}))
			},
			AUTH_SESSION_CHANGED: [{
				guard: ({ context, event }) => context.authMode === "authenticated" && event.token === null,
				target: "awaitingAuth",
				actions: assign(({ context, event }) => onAuthSessionChanged(context, event, false))
			}, { actions: assign(({ context, event }) => onAuthSessionChanged(context, event, false)) }],
			AUTH_TOKEN_OBSERVED: { actions: assign(({ event }) => ({ knownAuthToken: event.token })) },
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => withQueuedReconnect(context, event.mode, event.hasSocket)) },
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		awaitingAuth: { on: {
			CONNECT_START: {
				target: "connecting",
				actions: assign(({ event }) => ({
					pendingAuth: event.pendingAuth,
					closeForReconnect: false,
					lastError: null
				}))
			},
			AUTH_SESSION_CHANGED: [{
				guard: ({ context, event }) => context.authMode === "authenticated" && event.token === null,
				actions: assign(({ context, event }) => onAuthSessionChanged(context, event, true))
			}, { actions: assign(({ context, event }) => onAuthSessionChanged(context, event, true)) }],
			AUTH_TOKEN_OBSERVED: { actions: assign(({ event }) => ({ knownAuthToken: event.token })) },
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => withQueuedReconnect(context, event.mode, event.hasSocket)) },
			SOCKET_CLOSE: {
				target: "idle",
				actions: assign(({ context, event }) => {
					return onSocketClosed(context, context.closeForReconnect ? context.reconnectMode : "backoff", event);
				})
			},
			SOCKET_ERROR: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...onSocketClosed(context, "backoff", { type: "SOCKET_CLOSE" }),
					lastError: {
						reason: "socket_error",
						message: event.message
					}
				}))
			},
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		connected: { on: {
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => withQueuedReconnect(context, event.mode, event.hasSocket)) },
			SOCKET_CLOSE: {
				target: "idle",
				actions: assign(({ context, event }) => {
					return onSocketClosed(context, context.closeForReconnect ? context.reconnectMode : "backoff", event);
				})
			},
			SOCKET_ERROR: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...onSocketClosed(context, "backoff", { type: "SOCKET_CLOSE" }),
					lastError: {
						reason: "socket_error",
						message: event.message
					}
				}))
			},
			AUTH_SESSION_CHANGED: [{
				guard: ({ context, event }) => context.authMode === "authenticated" && event.token === null,
				target: "awaitingAuth",
				actions: assign(({ context, event }) => onAuthSessionChanged(context, event, false))
			}, { actions: assign(({ context, event }) => onAuthSessionChanged(context, event, false)) }],
			AUTH_TOKEN_OBSERVED: { actions: assign(({ event }) => ({ knownAuthToken: event.token })) },
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		closed: { type: "final" }
	}
});
var AuthWsLifecycleController = class {
	actor;
	constructor(backoff, authMode) {
		this.actor = createActor(wsLifecycleMachine, { input: {
			backoff,
			authMode
		} }).start();
	}
	send(event) {
		const prev = this.actor.getSnapshot().value;
		this.actor.send(event);
		const next = this.actor.getSnapshot().value;
		if (prev !== next) debugWs("rise ws lifecycle transition", {
			event: event.type,
			from: prev,
			to: next,
			connectionAuth: this.connectionAuth,
			reconnectAttempt: this.reconnectAttempt
		});
	}
	drainEffects() {
		const { effects } = this.actor.getSnapshot().context;
		if (effects.length === 0) return [];
		this.send({ type: "CLEAR_EFFECTS" });
		return effects;
	}
	get isConnected() {
		return this.actor.getSnapshot().matches("connected");
	}
	get state() {
		return this.actor.getSnapshot().value;
	}
	get isClosing() {
		return this.actor.getSnapshot().matches("closed");
	}
	get isAwaitingAuth() {
		return this.actor.getSnapshot().matches("awaitingAuth");
	}
	get closeForReconnect() {
		return this.actor.getSnapshot().context.closeForReconnect;
	}
	get connectionAuth() {
		return this.actor.getSnapshot().context.connectionAuth;
	}
	get reconnectAttempt() {
		return this.actor.getSnapshot().context.reconnectAttempt;
	}
	get knownAuthToken() {
		return this.actor.getSnapshot().context.knownAuthToken;
	}
	get lastError() {
		return this.actor.getSnapshot().context.lastError;
	}
	stop() {
		this.actor.stop();
	}
};

//#endregion
//#region src/ws/WsClient.ts
const ACCESS_REFRESH_WINDOW_MS = 6e4;
const WS_OPEN = 1;
const DEFER_CONNECT_FOR_SESSION_OWNER = Symbol("defer-connect-for-session-owner");
const AUTH_REQUIRED_SUBSCRIPTION_CHANNELS = new Set([
	"events",
	"notifications",
	"trader",
	"traderVolume",
	"transaction"
]);
const createWsClient = (opts) => {
	let ws;
	let connectInFlight = null;
	let reconnectTimer = null;
	let idleCloseTimer = null;
	let authRefreshRetryTimer = null;
	let deferredScheduleImmediate = false;
	let suppressAuthChangeDuringProtocolRefresh = false;
	const authMode = opts.authMode ?? (opts.sessionManager ? "auto" : "anonymous");
	const sessionIsExternallyManaged = isExternalSessionControl(opts.sessionControl);
	const config = {
		...opts,
		backoff: opts.backoff ?? {
			baseMs: 500,
			maxMs: 1e4
		},
		connectMode: opts.connectMode ?? "eager"
	};
	const lifecycle = new AuthWsLifecycleController(config.backoff, authMode);
	debugWs("ws client initialized", {
		url: config.url,
		authMode,
		hasSessionManager: Boolean(opts.sessionManager)
	});
	initializeErrorSystem();
	const subscriptionRegistry = /* @__PURE__ */ new Map();
	const subscriptionListeners = /* @__PURE__ */ new Map();
	const listenerKeysByRoutingKey = /* @__PURE__ */ new Map();
	const serverErrorListeners = /* @__PURE__ */ new Set();
	if (opts.onServerError) serverErrorListeners.add(opts.onServerError);
	const emitServerError = (message) => {
		for (const listener of serverErrorListeners) try {
			listener(message);
		} catch {}
	};
	const pluginRegistry = createPluginRegistry(createDefaultPlugins({ onServerErrorFrame: emitServerError }));
	const customChannelRegistry = /* @__PURE__ */ new Map();
	const handleMessage = createMessageHandler(pluginRegistry);
	const getListenersForRoutingKey = (routingKey) => {
		const listenerKeys = listenerKeysByRoutingKey.get(routingKey);
		if (!listenerKeys) return [];
		const listeners = [];
		for (const listenerKey of listenerKeys) {
			const listener = subscriptionListeners.get(listenerKey);
			if (listener) listeners.push(listener);
		}
		return listeners;
	};
	const syncRoutingSubscription = (routingKey) => {
		if (getListenersForRoutingKey(routingKey).length === 0) {
			subscriptionRegistry.delete(routingKey);
			return;
		}
		subscriptionRegistry.set(routingKey, {
			onMsg: (data) => {
				for (const listener of getListenersForRoutingKey(routingKey)) listener.onMessage(data);
			},
			onResub: () => {
				const [listener] = getListenersForRoutingKey(routingKey);
				if (!listener) return;
				sendSubscriptionMessage(listener.subMsg);
			}
		});
	};
	const hasActiveSubscriptions = () => listenerKeysByRoutingKey.size > 0;
	const shouldMaintainConnection = () => config.connectMode === "eager" || hasActiveSubscriptions();
	const wantsAuthenticatedConnection = () => {
		if (authMode === "authenticated") return true;
		if (authMode === "anonymous") return false;
		return lifecycle.knownAuthToken !== null;
	};
	const isOpenSocket = (socket) => socket !== void 0 && (typeof socket.readyState !== "number" || socket.readyState === WS_OPEN);
	const canUseAnonymousSocketWhileAwaitingAuth = () => authMode === "auto" && lifecycle.isAwaitingAuth && lifecycle.connectionAuth === "anonymous" && !wantsAuthenticatedConnection();
	const clearReconnectTimer = () => {
		if (!reconnectTimer) return;
		clearTimeout(reconnectTimer);
		reconnectTimer = null;
	};
	const clearIdleCloseTimer = () => {
		if (!idleCloseTimer) return;
		clearTimeout(idleCloseTimer);
		idleCloseTimer = null;
	};
	const clearAuthRefreshRetryTimer = () => {
		if (!authRefreshRetryTimer) return;
		clearTimeout(authRefreshRetryTimer);
		authRefreshRetryTimer = null;
	};
	const scheduleIdleClose = () => {
		clearIdleCloseTimer();
		if (config.connectMode !== "lazy" || shouldMaintainConnection()) return;
		if (config.idleCloseMs === void 0 || config.idleCloseMs < 0) return;
		idleCloseTimer = setTimeout(() => {
			idleCloseTimer = null;
			if (shouldMaintainConnection()) return;
			clearReconnectTimer();
			try {
				ws?.close();
			} catch {}
		}, config.idleCloseMs);
	};
	const ensureConnection = () => {
		clearIdleCloseTimer();
		if (!shouldMaintainConnection()) return;
		if (canUseAnonymousSocketWhileAwaitingAuth() && isOpenSocket(ws)) return;
		if (lifecycle.isConnected || connectInFlight || reconnectTimer) return;
		connect();
	};
	const applyEffect = (effect) => {
		switch (effect.type) {
			case "close_socket":
				ws?.close();
				return;
			case "schedule_connect":
				if (!shouldMaintainConnection()) return;
				if (lifecycle.isClosing) return;
				if (connectInFlight) {
					deferredScheduleImmediate ||= effect.mode === "immediate";
					return;
				}
				clearReconnectTimer();
				reconnectTimer = setTimeout(() => {
					reconnectTimer = null;
					connect();
				}, effect.waitMs);
				return;
			case "handle_auth_close_policy":
				handleAuthClosePolicy();
				return;
		}
	};
	const flushEffects = () => {
		const effects = lifecycle.drainEffects();
		for (const effect of effects) applyEffect(effect);
	};
	const requestReconnect = (mode = "backoff") => {
		if (!shouldMaintainConnection()) return;
		if (lifecycle.isClosing) return;
		lifecycle.send({
			type: "REQUEST_RECONNECT",
			mode,
			hasSocket: Boolean(ws)
		});
		flushEffects();
	};
	const scheduleAuthRefreshRetry = (error, retry) => {
		if (isTerminalRefreshError(error)) return false;
		clearReconnectTimer();
		clearAuthRefreshRetryTimer();
		const waitMs = getRefreshRetryAfterMs(error) ?? config.backoff.baseMs;
		authRefreshRetryTimer = setTimeout(() => {
			authRefreshRetryTimer = null;
			if (lifecycle.isClosing) return;
			retry();
		}, waitMs);
		return true;
	};
	const awaitExternalSessionChange = () => {
		clearReconnectTimer();
		lifecycle.send({ type: "AWAIT_AUTH" });
	};
	const subscriptionRequiresAuth = (message) => {
		const channel = message.subscription.channel;
		return typeof channel === "string" && AUTH_REQUIRED_SUBSCRIPTION_CHANNELS.has(channel);
	};
	const isCurrentSocket = (socket) => ws === socket;
	const canUseCurrentSocketForMessage = (message) => {
		if (lifecycle.isConnected) return true;
		return canUseAnonymousSocketWhileAwaitingAuth() && !subscriptionRequiresAuth(message);
	};
	const requestAuthenticatedTransport = () => {
		if (authMode === "anonymous") return;
		if (sessionIsExternallyManaged && !lifecycle.knownAuthToken) {
			awaitExternalSessionChange();
			return;
		}
		requestReconnect("immediate");
	};
	const canSendSubscriptionMessage = (message) => {
		if (authMode !== "anonymous" && lifecycle.connectionAuth === "anonymous" && subscriptionRequiresAuth(message)) {
			requestAuthenticatedTransport();
			return false;
		}
		if (lifecycle.connectionAuth === "anonymous" && wantsAuthenticatedConnection()) {
			requestReconnect("immediate");
			return false;
		}
		return true;
	};
	const sendSerialized = (payload) => {
		const socket = ws;
		if (!socket || !isOpenSocket(socket)) return;
		if (lifecycle.connectionAuth === "anonymous" && wantsAuthenticatedConnection()) {
			requestReconnect("immediate");
			return;
		}
		socket.send(payload);
	};
	const sendSubscriptionMessage = (message) => {
		if (!canSendSubscriptionMessage(message)) return;
		sendSerialized(JSON.stringify(message));
	};
	const onClose = async (socket, evt) => {
		if (!isCurrentSocket(socket)) return;
		lifecycle.send({
			type: "SOCKET_CLOSE",
			code: evt?.code,
			reason: evt?.reason
		});
		ws = void 0;
		flushEffects();
	};
	const handleAuthClosePolicy = async () => {
		if (lifecycle.isClosing) return;
		const sessionManager = opts.sessionManager;
		if (!sessionManager) return;
		if (sessionIsExternallyManaged) {
			awaitExternalSessionChange();
			return;
		}
		if (!opts.refreshFn) return;
		try {
			await sessionManager.refreshWith(opts.refreshFn);
			requestReconnect("immediate");
		} catch (error) {
			scheduleAuthRefreshRetry(error, () => {
				handleAuthClosePolicy();
			});
		}
	};
	const onError = async (socket) => {
		if (!isCurrentSocket(socket)) return;
		lifecycle.send({
			type: "SOCKET_ERROR",
			message: "WebSocket connection error"
		});
		const activeSocket = ws;
		ws = void 0;
		try {
			activeSocket?.close();
		} catch {}
		flushEffects();
		await handleError(createConnectionError("WebSocket connection error", { operation: "connection" }));
	};
	const mergeProtocolToken = (protocol, token) => {
		if (!token) return protocol;
		if (!protocol) return ["phoenix-jwt", token];
		if (Array.isArray(protocol)) {
			const next = [...protocol];
			let injected = false;
			for (let i = 0; i < next.length; i += 1) {
				const lower = next[i].toLowerCase();
				if (lower === "phoenix-jwt") {
					if (i + 1 < next.length) next[i + 1] = token;
					else next.splice(i + 1, 0, token);
					injected = true;
					break;
				}
				if (lower.startsWith("phoenix-jwt=")) {
					next[i] = `phoenix-jwt=${token}`;
					injected = true;
					break;
				}
				if (lower.startsWith("phoenix-jwt:")) {
					next[i] = `phoenix-jwt:${token}`;
					injected = true;
					break;
				}
			}
			if (!injected) next.push("phoenix-jwt", token);
			return next;
		}
		const trimmed = protocol.trim();
		const lower = trimmed.toLowerCase();
		if (lower === "phoenix-jwt") return ["phoenix-jwt", token];
		if (lower.startsWith("phoenix-jwt=")) return `phoenix-jwt=${token}`;
		if (lower.startsWith("phoenix-jwt:")) return `phoenix-jwt:${token}`;
		if (trimmed.includes(",")) return mergeProtocolToken(trimmed.split(",").map((part) => part.trim()).filter(Boolean), token);
		return [
			protocol,
			"phoenix-jwt",
			token
		];
	};
	const extractProtocolToken = (protocol) => {
		if (!protocol) return null;
		const protocols = Array.isArray(protocol) ? protocol : protocol.split(",").map((part) => part.trim());
		for (let i = 0; i < protocols.length; i += 1) {
			const current = protocols[i];
			const lower = current.toLowerCase();
			if (lower === "phoenix-jwt") {
				const next = protocols[i + 1];
				if (next) return next;
			}
			if (lower.startsWith("phoenix-jwt=")) return current.slice(12);
			if (lower.startsWith("phoenix-jwt:")) return current.slice(12);
		}
		return null;
	};
	const getSessionForProtocol = async () => {
		const sessionManager = opts.sessionManager;
		if (!sessionManager || authMode === "anonymous") return null;
		const session = await sessionManager.getSession();
		if (!session) return null;
		if (!isAccessExpiringWithin(session, ACCESS_REFRESH_WINDOW_MS)) return session;
		if (sessionIsExternallyManaged) {
			awaitExternalSessionChange();
			return DEFER_CONNECT_FOR_SESSION_OWNER;
		}
		if (!opts.refreshFn || isRefreshExpired(session)) return isAccessExpired(session) ? null : session;
		try {
			suppressAuthChangeDuringProtocolRefresh = true;
			return await sessionManager.refreshWith(opts.refreshFn);
		} catch (error) {
			if (scheduleAuthRefreshRetry(error, () => {
				requestReconnect("immediate");
			})) return DEFER_CONNECT_FOR_SESSION_OWNER;
			return isAccessExpired(session) ? null : session;
		} finally {
			suppressAuthChangeDuringProtocolRefresh = false;
		}
	};
	const resolveProtocol = async () => {
		if (authMode === "anonymous") return config.protocol;
		const session = await getSessionForProtocol();
		if (session === DEFER_CONNECT_FOR_SESSION_OWNER) return DEFER_CONNECT_FOR_SESSION_OWNER;
		if (!session) return config.protocol;
		return mergeProtocolToken(config.protocol, session.accessToken);
	};
	const handleAuthChange = (session) => {
		if (suppressAuthChangeDuringProtocolRefresh) return;
		lifecycle.send({
			type: "AUTH_SESSION_CHANGED",
			token: session?.accessToken ?? null,
			hasSocket: Boolean(ws)
		});
		flushEffects();
	};
	const sessionUnsub = opts.sessionManager?.onChange(handleAuthChange);
	const connect = async () => {
		if (!shouldMaintainConnection()) return;
		if (lifecycle.isClosing || connectInFlight) return;
		clearReconnectTimer();
		clearIdleCloseTimer();
		connectInFlight = (async () => {
			try {
				const protocol = await resolveProtocol();
				if (protocol === DEFER_CONNECT_FOR_SESSION_OWNER) return;
				const protocolToken = extractProtocolToken(protocol);
				lifecycle.send({
					type: "AUTH_TOKEN_OBSERVED",
					token: protocolToken
				});
				if (authMode === "authenticated" && !protocolToken) {
					lifecycle.send({ type: "AWAIT_AUTH" });
					return;
				}
				const pendingAuth = protocolToken !== null ? "authenticated" : "anonymous";
				lifecycle.send({
					type: "CONNECT_START",
					pendingAuth
				});
				const websocket = new WebSocket(config.url, protocol);
				ws = websocket;
				websocket.onopen = () => {
					if (!isCurrentSocket(websocket)) {
						try {
							websocket.close();
						} catch {}
						return;
					}
					lifecycle.send({ type: "SOCKET_OPEN" });
					for (const sub of subscriptionRegistry.values()) sub.onResub?.();
				};
				websocket.onmessage = (evt) => {
					if (!isCurrentSocket(websocket)) return;
					if (typeof evt.data !== "string") return;
					handleMessage(evt.data, subscriptionRegistry);
				};
				websocket.onclose = (evt) => void onClose(websocket, evt);
				websocket.onerror = () => {
					onError(websocket);
				};
			} catch (error) {
				await handleError(createConnectionError("WebSocket connection failed", {
					operation: "connection",
					attempt: lifecycle.reconnectAttempt + 1,
					maxAttempts: 10
				}, error instanceof Error ? error : new Error(String(error))));
				requestReconnect("backoff");
			}
		})().finally(() => {
			connectInFlight = null;
			flushEffects();
			if (!shouldMaintainConnection()) scheduleIdleClose();
			if (!lifecycle.isClosing && deferredScheduleImmediate) {
				deferredScheduleImmediate = false;
				requestReconnect("immediate");
			}
		});
	};
	if (config.connectMode === "eager") connect();
	return {
		subscribe(key, subMsg, onMessage, options) {
			const routingKey = options?.routingKey ?? key;
			const existingListener = subscriptionListeners.get(key);
			if (existingListener && existingListener.routingKey !== routingKey) throw new Error(`WebSocket listener '${key}' already registered for '${existingListener.routingKey}'`);
			const listenerKeys = listenerKeysByRoutingKey.get(routingKey) ?? /* @__PURE__ */ new Set();
			const isFirstRoutingListener = listenerKeys.size === 0;
			listenerKeys.add(key);
			listenerKeysByRoutingKey.set(routingKey, listenerKeys);
			subscriptionListeners.set(key, {
				routingKey,
				subMsg,
				onMessage
			});
			syncRoutingSubscription(routingKey);
			ensureConnection();
			if (canUseCurrentSocketForMessage(subMsg)) {
				if (isFirstRoutingListener || existingListener) sendSubscriptionMessage(subMsg);
			}
		},
		unsubscribe(key, unsubMsg) {
			const listener = subscriptionListeners.get(key);
			if (!listener) return;
			subscriptionListeners.delete(key);
			const listenerKeys = listenerKeysByRoutingKey.get(listener.routingKey);
			listenerKeys?.delete(key);
			const isLastRoutingListener = !listenerKeys || listenerKeys.size === 0;
			if (listenerKeys && listenerKeys.size === 0) listenerKeysByRoutingKey.delete(listener.routingKey);
			syncRoutingSubscription(listener.routingKey);
			if (!hasActiveSubscriptions()) {
				clearReconnectTimer();
				scheduleIdleClose();
			}
			if (canUseCurrentSocketForMessage(unsubMsg)) {
				if (isLastRoutingListener) sendSubscriptionMessage(unsubMsg);
			}
		},
		registerChannel(channel, registration) {
			const existingCustom = customChannelRegistry.get(channel);
			if (existingCustom) {
				if (existingCustom.validate === registration.validate && existingCustom.getKey === registration.getKey) return () => {};
				throw new Error(`WebSocket channel already registered: ${channel}`);
			}
			if (pluginRegistry.getHandler(channel)) throw new Error(`WebSocket channel already registered: ${channel}`);
			customChannelRegistry.set(channel, registration);
			pluginRegistry.register(() => ({
				channel,
				validate: registration.validate,
				getKey: registration.getKey,
				handle: async (message, registry) => {
					registry.get(registration.getKey(message))?.onMsg(message);
				}
			}));
			return () => {
				customChannelRegistry.delete(channel);
				pluginRegistry.unregister(channel);
			};
		},
		close() {
			lifecycle.send({ type: "CLOSE_CLIENT" });
			clearReconnectTimer();
			clearIdleCloseTimer();
			clearAuthRefreshRetryTimer();
			sessionUnsub?.();
			ws?.close();
			subscriptionRegistry.clear();
			subscriptionListeners.clear();
			listenerKeysByRoutingKey.clear();
			customChannelRegistry.clear();
			lifecycle.stop();
		},
		onServerError(listener) {
			serverErrorListeners.add(listener);
			return () => {
				serverErrorListeners.delete(listener);
			};
		}
	};
};

//#endregion
//#region src/ws/PhoenixWsClient.ts
let nextPhoenixWsFacadeId = 0;
const DEFAULT_LAZY_IDLE_CLOSE_MS = 3e4;
const createScopedWsClient = (wsClient, ownsWsClient) => {
	const scopePrefix = `rise-facade:${nextPhoenixWsFacadeId++}:`;
	const scopedSubscriptions = /* @__PURE__ */ new Map();
	return {
		subscribe(key, subMsg, onMessage, options) {
			const scopedKey = scopedSubscriptions.get(key)?.scopedKey ?? `${scopePrefix}${key}`;
			scopedSubscriptions.set(key, {
				scopedKey,
				unsubMsg: {
					type: "unsubscribe",
					subscription: subMsg.subscription
				}
			});
			wsClient.subscribe(scopedKey, subMsg, onMessage, options);
		},
		unsubscribe(key, _unsubMsg) {
			const entry = scopedSubscriptions.get(key);
			if (!entry) return;
			scopedSubscriptions.delete(key);
			wsClient.unsubscribe(entry.scopedKey, entry.unsubMsg);
		},
		registerChannel(channel, registration) {
			return wsClient.registerChannel(channel, registration);
		},
		onServerError(listener) {
			return wsClient.onServerError(listener);
		},
		close() {
			for (const { scopedKey, unsubMsg } of scopedSubscriptions.values()) wsClient.unsubscribe(scopedKey, unsubMsg);
			scopedSubscriptions.clear();
			if (ownsWsClient) wsClient.close();
		}
	};
};
const createPhoenixWsFacade = ({ wsClient, adapterOptions, strictMode, ownsWsClient = false }) => {
	const scopedWsClient = createScopedWsClient(wsClient, ownsWsClient);
	return {
		wsClient,
		allMids: createAllMidsAdapter(scopedWsClient, adapterOptions?.allMids, strictMode),
		candles: createCandlesAdapter(scopedWsClient, adapterOptions?.candles, strictMode),
		exchange: createExchangeAdapter(scopedWsClient, adapterOptions?.exchange, strictMode),
		exchangeStatus: createExchangeStatusAdapter(scopedWsClient, adapterOptions?.exchangeStatus, strictMode),
		fills: createFillsAdapter(scopedWsClient, adapterOptions?.fills, strictMode),
		fundingRate: createFundingRateAdapter(scopedWsClient, adapterOptions?.fundingRate, strictMode),
		l2Book: createL2BookAdapter(scopedWsClient, adapterOptions?.l2Book, strictMode),
		markPrice: createMarkPriceAdapter(scopedWsClient, adapterOptions?.markPrice, strictMode),
		market: createMarketAdapter(scopedWsClient, adapterOptions?.market, strictMode),
		marketStats: createMarketStatsAdapter(scopedWsClient, adapterOptions?.marketStats, strictMode),
		notifications: createNotificationsAdapter(scopedWsClient, adapterOptions?.notifications, strictMode),
		orderbook: createL2BookAdapter(scopedWsClient, adapterOptions?.orderbook, strictMode),
		orderbookSnapshot: createOrderbookAdapter(scopedWsClient, adapterOptions?.orderbookSnapshot, strictMode),
		registerSubscription: (definition) => registerSubscription(scopedWsClient, definition),
		registerSubscriptions: (definitions) => registerSubscriptions(scopedWsClient, definitions),
		traderState: createTraderStateAdapter(scopedWsClient, adapterOptions?.traderState, strictMode),
		onServerError: (listener) => scopedWsClient.onServerError(listener),
		close: () => scopedWsClient.close()
	};
};
const createPhoenixWsClient = (config) => {
	const connectMode = config.connectMode ?? "eager";
	return createPhoenixWsFacade({
		wsClient: createWsClient({
			url: config.url,
			protocol: config.protocol,
			backoff: config.backoff,
			connectMode,
			idleCloseMs: config.idleCloseMs ?? (connectMode === "lazy" ? DEFAULT_LAZY_IDLE_CLOSE_MS : void 0),
			sessionManager: config.sessionManager,
			refreshFn: config.refreshFn,
			sessionControl: config.sessionControl,
			authMode: config.authMode,
			onServerError: config.onServerError
		}),
		adapterOptions: config.adapterOptions,
		strictMode: config.strictMode,
		ownsWsClient: true
	});
};

//#endregion
//#region src/ws/url.ts
const toWebSocketUrl = (apiUrl, path = "/v1/ws") => {
	const url = new URL(path, `${apiUrl.replace(/\/+$/, "")}/`);
	switch (url.protocol) {
		case "http:":
			url.protocol = "ws:";
			break;
		case "https:":
			url.protocol = "wss:";
			break;
		case "ws:":
		case "wss:": break;
		default: throw new Error(`Unsupported websocket URL protocol '${url.protocol}' in '${apiUrl}'`);
	}
	return url.toString();
};

//#endregion
//#region src/pdaClient.ts
const getConfiguredProgramAddress = (config, override) => {
	const configuredProgramAddress = override ?? config.addresses?.programAddress ?? config.addresses?.phoenixProgramAddress ?? config.programAddress;
	return getPhoenixProgramAddress({
		phoenixEnv: config.phoenixEnv,
		programAddress: configuredProgramAddress
	});
};
const cacheKey = (...segments) => segments.map((segment) => segment.toString()).join(":");
const DEFAULT_PDA_CACHE_MAX_ENTRIES = 1024;
const normalizePdaCacheConfig = (cache) => {
	if (cache === false) return {
		enabled: false,
		maxEntries: 0
	};
	if (cache === true || cache === void 0) return {
		enabled: true,
		maxEntries: DEFAULT_PDA_CACHE_MAX_ENTRIES
	};
	const maxEntries = cache.maxEntries ?? DEFAULT_PDA_CACHE_MAX_ENTRIES;
	if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new Error("pda cache maxEntries must be a positive integer");
	return {
		enabled: true,
		maxEntries
	};
};
const createPdaPromiseCache = (cache) => {
	const config = normalizePdaCacheConfig(cache);
	if (!config.enabled) return {
		get: () => void 0,
		set: () => {},
		delete: () => {},
		clear: () => {}
	};
	const cacheStore = /* @__PURE__ */ new Map();
	const touch = (key, value) => {
		cacheStore.delete(key);
		cacheStore.set(key, value);
	};
	return {
		get: (key) => {
			const cached = cacheStore.get(key);
			if (!cached) return;
			touch(key, cached);
			return cached;
		},
		set: (key, value) => {
			touch(key, value);
			while (cacheStore.size > config.maxEntries) {
				const oldestKey = cacheStore.keys().next().value;
				if (oldestKey === void 0) break;
				cacheStore.delete(oldestKey);
			}
		},
		delete: (key) => {
			cacheStore.delete(key);
		},
		clear: () => {
			cacheStore.clear();
		}
	};
};
const memoizeAsync = (cache, keyFor, derive) => {
	return (...args) => {
		const key = keyFor(...args);
		const cached = cache.get(key);
		if (cached) return cached;
		const pending = derive(...args).catch((error) => {
			cache.delete(key);
			throw error;
		});
		cache.set(key, pending);
		return pending;
	};
};
const createPhoenixPdaClient = (config = {}) => {
	const cache = createPdaPromiseCache(config.cache);
	const resolveProgramAddress = (input) => getConfiguredProgramAddress(config, input?.phoenixProgramAddress);
	return {
		getProgramAddress: (input = {}) => resolveProgramAddress(input),
		getLogAuthorityAddress: memoizeAsync(cache, (input) => cacheKey("logAuthority", resolveProgramAddress(input)), (input = {}) => getPhoenixLogAuthorityAddress(resolveProgramAddress(input))),
		getGlobalConfigurationAddress: memoizeAsync(cache, (input) => cacheKey("globalConfiguration", resolveProgramAddress(input)), (input = {}) => getPhoenixGlobalConfigurationAddress(resolveProgramAddress(input))),
		getSplineCollectionAddress: memoizeAsync(cache, (input) => cacheKey("splineCollection", resolveProgramAddress(input), input.marketAccountAddress), (input) => getPhoenixSplineCollectionAddress(input.marketAccountAddress, resolveProgramAddress(input))),
		getTraderAddress: memoizeAsync(cache, (input) => cacheKey("trader", resolveProgramAddress(input), input.authority, input.traderPdaIndex, input.subaccountIndex), (input) => getPhoenixTraderSubaccountAddress({
			...input,
			phoenixProgramAddress: resolveProgramAddress(input)
		})),
		getTraderTokenAccountAddress: memoizeAsync(cache, (input) => cacheKey("traderTokenAccount", input.authority, input.mint), (input) => getPhoenixTraderTokenAccountAddress(input.authority, input.mint)),
		getGlobalVaultAddress: memoizeAsync(cache, (input) => cacheKey("globalVault", resolveProgramAddress(input), input.mint), (input) => getPhoenixGlobalVaultAddress(input.mint, resolveProgramAddress(input))),
		getEmberStateAddress: memoizeAsync(cache, (input) => cacheKey("emberState", resolveProgramAddress(input)), (input = {}) => getEmberStateAddress(resolveProgramAddress(input))),
		getEmberVaultAddress: memoizeAsync(cache, (input) => cacheKey("emberVault", resolveProgramAddress(input)), (input = {}) => getEmberVaultAddress(resolveProgramAddress(input))),
		getPermissionAddress: memoizeAsync(cache, (input) => cacheKey("permission", resolveProgramAddress(input), input.permissionAuthority, input.delegatedKey), (input) => getPhoenixPermissionAddress(input.permissionAuthority, input.delegatedKey, resolveProgramAddress(input))),
		getEscrowAddress: memoizeAsync(cache, (input) => cacheKey("escrow", resolveProgramAddress(input), input.authority), (input) => getPhoenixEscrowAddress(input.authority, resolveProgramAddress(input))),
		getStopLossAddress: memoizeAsync(cache, (input) => cacheKey("stopLoss", resolveProgramAddress(input), input.traderAccount, input.assetId), (input) => getPhoenixStopLossAddress({
			...input,
			phoenixProgramAddress: resolveProgramAddress(input)
		})),
		getConditionalOrdersAddress: memoizeAsync(cache, (input) => cacheKey("conditionalOrders", resolveProgramAddress(input), input.traderAccount), (input) => getPhoenixConditionalOrdersAddress({
			...input,
			phoenixProgramAddress: resolveProgramAddress(input)
		})),
		getFlightGlobalStateAddress: memoizeAsync(cache, (input) => cacheKey("flightGlobalState", resolveProgramAddress(input)), (input = {}) => getFlightGlobalStateAddress(resolveProgramAddress(input))),
		getFlightBuilderStateAddress: memoizeAsync(cache, (authority, input) => cacheKey("flightBuilderState", resolveProgramAddress(input), authority), (authority, input = {}) => getFlightBuilderStateAddress(authority, resolveProgramAddress(input))),
		clearCache: () => {
			cache.clear();
		}
	};
};

//#endregion
//#region src/exchange-cache/store.ts
const MARKET_STATUS_ACTIVE = "active";
const MARKET_STATUS_CLOSED = "closed";
const MARKET_STATUS_TOMBSTONED = "tombstoned";
const MAX_RECENT_CHANGES$1 = 40;
const EMPTY_MARKETS_BY_SYMBOL$1 = {};
const EMPTY_MARKETS_BY_ASSET_ID = {};
const EMPTY_MARKETS_BY_PUBKEY = {};
const EMPTY_MARKET_METADATA_BY_SYMBOL = {};
const EMPTY_MARKET_METADATA_BY_ASSET_ID = {};
const EMPTY_MARKET_METADATA_BY_PUBKEY = {};
const EMPTY_MARKET_SYMBOLS = [];
const EMPTY_MARKET_STATUS_BY_SYMBOL = {};
const EMPTY_RECENT_CHANGES$1 = [];
const EMPTY_LATEST_CHANGE_BY_SYMBOL = {};
const DEFAULT_SOURCE_STATE = {
	active: "none",
	priority: "api",
	fallbackAvailable: false
};
const normalizeSymbol$5 = (symbol) => symbol.toUpperCase();
const cloneBand = (band) => band ? {
	lower: { ...band.lower },
	upper: { ...band.upper }
} : band;
const cloneCommodityMetadata = (metadata) => metadata ? {
	...metadata,
	afterHoursRadius: { ...metadata.afterHoursRadius },
	lastKnownIndexPrice: metadata.lastKnownIndexPrice ? { ...metadata.lastKnownIndexPrice } : metadata.lastKnownIndexPrice,
	markPriceBand: cloneBand(metadata.markPriceBand),
	executionPriceBand: cloneBand(metadata.executionPriceBand)
} : metadata;
const cloneLeverageTier = (tier) => ({ ...tier });
const cloneMarkPriceParameters = (params) => ({ ...params });
const cloneMarket = (market) => ({
	...market,
	leverageTiers: market.leverageTiers.map(cloneLeverageTier),
	riskFactors: { ...market.riskFactors },
	fundingConfig: { ...market.fundingConfig },
	markPriceParameters: cloneMarkPriceParameters(market.markPriceParameters),
	commodityMetadata: cloneCommodityMetadata(market.commodityMetadata),
	metadata: market.metadata ? { ...market.metadata } : market.metadata
});
const cloneExchange = (exchange) => ({
	...exchange,
	currentAuthorities: { ...exchange.currentAuthorities },
	globalTraderIndex: [...exchange.globalTraderIndex],
	activeTraderBuffer: [...exchange.activeTraderBuffer],
	exchangeStatusFeatures: [...exchange.exchangeStatusFeatures]
});
const riskFactorPercentToBps$1 = (value) => {
	if (!Number.isFinite(value)) return 0;
	return Math.round(value * 100);
};
const sortMarkets = (markets) => {
	markets.sort((left, right) => left.assetId - right.assetId || left.symbol.localeCompare(right.symbol));
};
const deepFreeze = (value) => {
	if (value && typeof value === "object" && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const child of Object.values(value)) deepFreeze(child);
	}
	return value;
};
const normalizeSnapshot = (snapshot) => {
	const normalized = {
		version: snapshot.version,
		sequenceNumber: snapshot.sequenceNumber,
		slot: BigInt(snapshot.slot),
		slotIndex: snapshot.slotIndex,
		exchange: cloneExchange(snapshot.exchange),
		markets: snapshot.markets.map(cloneMarket)
	};
	sortMarkets(normalized.markets);
	return normalized;
};
const toLifecycle = (marketStatus) => {
	const normalized = marketStatus.trim().toLowerCase();
	if (normalized === MARKET_STATUS_ACTIVE) return "active";
	if (normalized === MARKET_STATUS_CLOSED || normalized === MARKET_STATUS_TOMBSTONED) return "closed";
	return "gated";
};
const buildMarketStatusSummary = (market) => {
	const lifecycle = toLifecycle(market.marketStatus);
	return {
		symbol: market.symbol,
		marketStatus: market.marketStatus,
		lifecycle,
		isActive: lifecycle === "active",
		isGated: lifecycle === "gated",
		isClosed: lifecycle === "closed"
	};
};
const sortSymbols$1 = (symbols) => Array.from(symbols).sort((left, right) => left.localeCompare(right));
const sameMarketPublicMetadata = (left, right) => {
	const leftCalendar = left?.calendar ?? null;
	const rightCalendar = right?.calendar ?? null;
	return (left?.name ?? null) === (right?.name ?? null) && (left?.description ?? null) === (right?.description ?? null) && (left?.logoUri ?? null) === (right?.logoUri ?? null) && (left?.coinGeckoId ?? null) === (right?.coinGeckoId ?? null) && (left?.coinMarketCapId ?? null) === (right?.coinMarketCapId ?? null) && (left?.tokensXyzAssetId ?? null) === (right?.tokensXyzAssetId ?? null) && (leftCalendar?.id ?? null) === (rightCalendar?.id ?? null) && (leftCalendar?.description ?? null) === (rightCalendar?.description ?? null) && (leftCalendar?.calendarUri ?? null) === (rightCalendar?.calendarUri ?? null) && (leftCalendar?.contentSha256 ?? null) === (rightCalendar?.contentSha256 ?? null) && (leftCalendar?.nextMarketTransitionUtc ?? null) === (rightCalendar?.nextMarketTransitionUtc ?? null) && (left?.displayColor ?? null) === (right?.displayColor ?? null);
};
const buildIndexedSnapshot = (snapshot, previous) => {
	const normalized = normalizeSnapshot(snapshot);
	for (const market of normalized.markets) {
		const symbol = normalizeSymbol$5(market.symbol);
		const previousMetadata = previous?.marketMetadataBySymbol[symbol];
		if (market.metadata && previousMetadata && sameMarketPublicMetadata(market.metadata, previousMetadata)) market.metadata = previousMetadata;
	}
	const frozen = deepFreeze(normalized);
	const marketsBySymbol = {};
	const marketsByAssetId = {};
	const marketsByPubkey = {};
	const marketMetadataBySymbol = {};
	const marketMetadataByAssetId = {};
	const marketMetadataByPubkey = {};
	const marketStatusBySymbol = {};
	const activeSymbols = [];
	const gatedSymbols = [];
	const closedSymbols = [];
	for (const market of frozen.markets) {
		const symbol = normalizeSymbol$5(market.symbol);
		marketsBySymbol[symbol] = market;
		marketsByAssetId[market.assetId] = market;
		marketsByPubkey[market.marketPubkey] = market;
		const metadata = market.metadata ?? null;
		marketMetadataBySymbol[symbol] = metadata;
		marketMetadataByAssetId[market.assetId] = metadata;
		marketMetadataByPubkey[market.marketPubkey] = metadata;
		const summary = buildMarketStatusSummary(market);
		marketStatusBySymbol[symbol] = summary;
		if (summary.isActive) activeSymbols.push(symbol);
		else if (summary.isClosed) closedSymbols.push(symbol);
		else gatedSymbols.push(symbol);
	}
	return {
		snapshot: frozen,
		marketsBySymbol,
		marketsByAssetId,
		marketsByPubkey,
		marketMetadataBySymbol,
		marketMetadataByAssetId,
		marketMetadataByPubkey,
		marketSymbols: sortSymbols$1(Object.keys(marketsBySymbol)),
		activeMarketSymbols: sortSymbols$1(activeSymbols),
		gatedMarketSymbols: sortSymbols$1(gatedSymbols),
		closedMarketSymbols: sortSymbols$1(closedSymbols),
		marketStatusBySymbol
	};
};
const toRelevantChange = (event) => {
	const receivedAtMs = Date.now();
	switch (event.type) {
		case "exchangeUpdated": return {
			receivedAtMs,
			scope: "exchange",
			symbol: null,
			eventType: event.type,
			detail: event.change === "status" ? "Exchange status changed" : "Exchange keys updated",
			slot: event.slot,
			slotIndex: event.slotIndex
		};
		case "marketAdded": return {
			receivedAtMs,
			scope: "market",
			symbol: event.symbol,
			eventType: event.type,
			detail: `Market added: ${event.symbol}`,
			slot: event.slot,
			slotIndex: event.slotIndex
		};
		case "marketUpdated": return {
			receivedAtMs,
			scope: "market",
			symbol: event.symbol,
			eventType: `${event.type}:${event.change}`,
			detail: `${event.symbol} updated (${event.change})`,
			slot: event.slot,
			slotIndex: event.slotIndex
		};
		case "marketRemoved": return {
			receivedAtMs,
			scope: "market",
			symbol: event.symbol,
			eventType: event.type,
			detail: `Market removed: ${event.symbol}`,
			slot: event.slot,
			slotIndex: event.slotIndex
		};
		default: return null;
	}
};
const buildState = (indexed, current) => ({
	...current,
	snapshot: indexed?.snapshot ?? null,
	marketsBySymbol: indexed?.marketsBySymbol ?? EMPTY_MARKETS_BY_SYMBOL$1,
	marketsByAssetId: indexed?.marketsByAssetId ?? EMPTY_MARKETS_BY_ASSET_ID,
	marketsByPubkey: indexed?.marketsByPubkey ?? EMPTY_MARKETS_BY_PUBKEY,
	marketMetadataBySymbol: indexed?.marketMetadataBySymbol ?? EMPTY_MARKET_METADATA_BY_SYMBOL,
	marketMetadataByAssetId: indexed?.marketMetadataByAssetId ?? EMPTY_MARKET_METADATA_BY_ASSET_ID,
	marketMetadataByPubkey: indexed?.marketMetadataByPubkey ?? EMPTY_MARKET_METADATA_BY_PUBKEY,
	marketSymbols: indexed?.marketSymbols ?? EMPTY_MARKET_SYMBOLS,
	activeMarketSymbols: indexed?.activeMarketSymbols ?? EMPTY_MARKET_SYMBOLS,
	gatedMarketSymbols: indexed?.gatedMarketSymbols ?? EMPTY_MARKET_SYMBOLS,
	closedMarketSymbols: indexed?.closedMarketSymbols ?? EMPTY_MARKET_SYMBOLS,
	marketStatusBySymbol: indexed?.marketStatusBySymbol ?? EMPTY_MARKET_STATUS_BY_SYMBOL,
	lastUpdatedMs: indexed ? Date.now() : current.lastUpdatedMs
});
var ExchangeCacheSequenceError = class extends Error {
	constructor(expected, found) {
		super(expected === void 0 ? `exchange delta ${found} cannot be applied before a sequenced snapshot` : `exchange delta sequence gap: expected ${expected} but received ${found}`);
		this.expected = expected;
		this.found = found;
		this.name = "ExchangeCacheSequenceError";
	}
};
var PhoenixExchangeCacheStoreImpl = class {
	indexed;
	listeners = /* @__PURE__ */ new Set();
	store = createStore(() => ({
		health: "cold",
		source: DEFAULT_SOURCE_STATE,
		snapshot: null,
		marketsBySymbol: EMPTY_MARKETS_BY_SYMBOL$1,
		marketsByAssetId: EMPTY_MARKETS_BY_ASSET_ID,
		marketsByPubkey: EMPTY_MARKETS_BY_PUBKEY,
		marketMetadataBySymbol: EMPTY_MARKET_METADATA_BY_SYMBOL,
		marketMetadataByAssetId: EMPTY_MARKET_METADATA_BY_ASSET_ID,
		marketMetadataByPubkey: EMPTY_MARKET_METADATA_BY_PUBKEY,
		marketSymbols: EMPTY_MARKET_SYMBOLS,
		activeMarketSymbols: EMPTY_MARKET_SYMBOLS,
		gatedMarketSymbols: EMPTY_MARKET_SYMBOLS,
		closedMarketSymbols: EMPTY_MARKET_SYMBOLS,
		marketStatusBySymbol: EMPTY_MARKET_STATUS_BY_SYMBOL,
		latestChange: null,
		recentChanges: EMPTY_RECENT_CHANGES$1,
		latestChangeBySymbol: EMPTY_LATEST_CHANGE_BY_SYMBOL,
		lastUpdatedMs: null
	}));
	constructor(initialSnapshot) {
		this.indexed = initialSnapshot ? buildIndexedSnapshot(initialSnapshot) : null;
		if (this.indexed) this.store.setState((state) => buildState(this.indexed, state));
	}
	snapshot() {
		const snapshot = this.store.getState().snapshot;
		if (!snapshot) throw new Error("Exchange cache snapshot is not available yet.");
		return snapshot;
	}
	market(symbol) {
		return this.store.getState().marketsBySymbol[normalizeSymbol$5(symbol)];
	}
	marketByAssetId(assetId) {
		return this.store.getState().marketsByAssetId[assetId];
	}
	marketByPubkey(pubkey) {
		return this.store.getState().marketsByPubkey[pubkey];
	}
	marketMetadata(symbol) {
		return this.store.getState().marketMetadataBySymbol[normalizeSymbol$5(symbol)];
	}
	marketMetadataByAssetId(assetId) {
		return this.store.getState().marketMetadataByAssetId[assetId];
	}
	marketMetadataByPubkey(pubkey) {
		return this.store.getState().marketMetadataByPubkey[pubkey];
	}
	instructionContext(symbol) {
		const state = this.store.getState();
		const market = state.marketsBySymbol[normalizeSymbol$5(symbol)];
		if (!market || !state.snapshot) return void 0;
		return {
			exchange: state.snapshot.exchange,
			market
		};
	}
	onEvent(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	applySnapshot(snapshot, source = "http") {
		this.replaceSnapshot(snapshot, source);
	}
	applySnapshotMessage(message) {
		this.replaceSnapshot({
			version: message.version,
			sequenceNumber: message.sequenceNumber,
			slot: message.slot,
			slotIndex: message.slotIndex,
			exchange: message.exchange,
			markets: message.markets
		}, "websocket");
	}
	applyDelta(message) {
		const current = this.snapshot();
		const previousSequence = current.sequenceNumber;
		if (previousSequence === void 0) throw new ExchangeCacheSequenceError(void 0, message.sequenceNumber);
		const expectedSequence = previousSequence + 1n;
		if (message.sequenceNumber !== expectedSequence) throw new ExchangeCacheSequenceError(expectedSequence, message.sequenceNumber);
		let nextExchange = current.exchange;
		let nextMarkets = current.markets;
		const events = [];
		const replaceMarket = (symbol, updater) => {
			const marketIndex = nextMarkets.findIndex((market) => normalizeSymbol$5(market.symbol) === normalizeSymbol$5(symbol));
			if (marketIndex < 0) return;
			const updated = updater(nextMarkets[marketIndex]);
			if (updated === nextMarkets[marketIndex]) return;
			if (nextMarkets === current.markets) nextMarkets = [...current.markets];
			nextMarkets[marketIndex] = updated;
		};
		for (const op of message.ops) switch (op.kind) {
			case "exchangeKeysUpdated":
				nextExchange = cloneExchange(op.exchange);
				events.push({
					type: "exchangeUpdated",
					change: "keys",
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "exchangeStatusChanged":
				nextExchange = {
					...nextExchange,
					exchangeStatusBits: op.newBits,
					exchangeStatusFeatures: [...op.newFeatures],
					active: op.active,
					gated: op.gated,
					withdrawalsAvailable: op.withdrawalsAvailable
				};
				events.push({
					type: "exchangeUpdated",
					change: "status",
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "marketAdded":
				nextMarkets = nextMarkets === current.markets ? [...current.markets] : nextMarkets;
				nextMarkets.push(cloneMarket(op.market));
				sortMarkets(nextMarkets);
				events.push({
					type: "marketAdded",
					symbol: op.market.symbol,
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "marketStatusChanged":
				replaceMarket(op.symbol, (market) => ({
					...cloneMarket(market),
					marketStatus: op.newMarketStatus
				}));
				events.push({
					type: "marketUpdated",
					symbol: op.symbol,
					change: "status",
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "marketClosed":
				replaceMarket(op.symbol, (market) => ({
					...cloneMarket(market),
					marketStatus: MARKET_STATUS_CLOSED
				}));
				events.push({
					type: "marketUpdated",
					symbol: op.symbol,
					change: "closed",
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "marketTombstoned":
				replaceMarket(op.symbol, (market) => ({
					...cloneMarket(market),
					marketStatus: MARKET_STATUS_TOMBSTONED
				}));
				events.push({
					type: "marketUpdated",
					symbol: op.symbol,
					change: "tombstoned",
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "marketDeleted":
				nextMarkets = nextMarkets === current.markets ? [...current.markets] : nextMarkets;
				nextMarkets = nextMarkets.filter((market) => normalizeSymbol$5(market.symbol) !== normalizeSymbol$5(op.symbol));
				events.push({
					type: "marketRemoved",
					symbol: op.symbol,
					assetId: op.assetId,
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "marketParameterUpdated":
				{
					const change = this.marketChangeKind(op.update);
					if (change) {
						replaceMarket(op.symbol, (market) => this.applyMarketParameterUpdate(market, op.update));
						events.push({
							type: "marketUpdated",
							symbol: op.symbol,
							change,
							slot: message.slot,
							slotIndex: message.slotIndex
						});
					}
				}
				break;
			case "marketMetadataUpdated":
				replaceMarket(op.symbol, (market) => ({
					...cloneMarket(market),
					metadata: op.metadata ? { ...op.metadata } : op.metadata
				}));
				events.push({
					type: "marketUpdated",
					symbol: op.symbol,
					change: "metadata",
					slot: message.slot,
					slotIndex: message.slotIndex
				});
				break;
			case "unknown": break;
		}
		this.replaceSnapshot({
			version: message.version,
			sequenceNumber: message.sequenceNumber,
			slot: message.slot,
			slotIndex: message.slotIndex,
			exchange: nextExchange,
			markets: nextMarkets
		}, "websocket");
		for (const event of events) this.emit(event);
	}
	applyMessage(message) {
		if (message.messageType === "snapshot") {
			this.applySnapshotMessage(message);
			return;
		}
		this.applyDelta(message);
	}
	setHealth(health) {
		if (this.store.getState().health === health) return;
		this.store.setState({ health });
	}
	setSource(source) {
		const current = this.store.getState().source;
		if (current.active === source.active && current.priority === source.priority && current.fallbackAvailable === source.fallbackAvailable && current.lastSyncAt === source.lastSyncAt) return;
		this.store.setState({ source: {
			active: source.active,
			priority: source.priority,
			fallbackAvailable: source.fallbackAvailable,
			lastSyncAt: source.lastSyncAt
		} });
	}
	emit(event) {
		const change = toRelevantChange(event);
		if (change) this.store.setState((state) => ({
			latestChange: change,
			recentChanges: [...state.recentChanges.slice(-(MAX_RECENT_CHANGES$1 - 1)), change],
			latestChangeBySymbol: change.scope === "market" && change.symbol ? {
				...state.latestChangeBySymbol,
				[change.symbol]: change
			} : state.latestChangeBySymbol
		}));
		for (const listener of this.listeners) listener(event);
	}
	replaceSnapshot(snapshot, source) {
		this.indexed = buildIndexedSnapshot(snapshot, this.indexed);
		this.store.setState((state) => buildState(this.indexed, state));
		this.emit({
			type: "snapshotApplied",
			source,
			slot: this.indexed.snapshot.slot,
			slotIndex: this.indexed.snapshot.slotIndex,
			marketCount: this.indexed.snapshot.markets.length
		});
	}
	marketChangeKind(update) {
		switch (update.kind) {
			case "cancelRiskFactorUpdated": return "cancelRiskFactor";
			case "isolatedOnlyUpdated": return "isolatedOnly";
			case "leverageTiersUpdated": return "leverageTiers";
			case "markPriceParametersUpdated": return "markPriceParameters";
			case "openInterestCapUpdated": return "openInterestCap";
			case "maxLiquidationSizeUpdated": return "maxLiquidationSize";
			case "upnlRiskFactorUpdated": return "upnlRiskFactor";
			case "upnlRiskFactorForWithdrawalsUpdated": return "upnlRiskFactorForWithdrawals";
			case "fundingParametersUpdated": return "fundingParameters";
			case "marketFeesUpdated": return "marketFees";
			case "commodityMetadataUpdated": return "commodityMetadata";
			case "unknown": return null;
		}
	}
	applyMarketParameterUpdate(market, update) {
		const nextMarket = cloneMarket(market);
		switch (update.kind) {
			case "cancelRiskFactorUpdated":
				nextMarket.riskFactors = {
					...nextMarket.riskFactors,
					cancelOrder: update.new,
					cancelOrderBps: update.newBps ?? riskFactorPercentToBps$1(update.new)
				};
				return nextMarket;
			case "isolatedOnlyUpdated":
				nextMarket.isolatedOnly = update.new;
				return nextMarket;
			case "leverageTiersUpdated":
				nextMarket.leverageTiers = update.new.map(cloneLeverageTier);
				return nextMarket;
			case "markPriceParametersUpdated":
				nextMarket.markPriceParameters = cloneMarkPriceParameters(update.new);
				return nextMarket;
			case "openInterestCapUpdated":
				nextMarket.openInterestCapBaseLots = update.newBaseLots;
				return nextMarket;
			case "maxLiquidationSizeUpdated":
				nextMarket.maxLiquidationSizeBaseLots = update.newBaseLots;
				return nextMarket;
			case "upnlRiskFactorUpdated":
				nextMarket.riskFactors = {
					...nextMarket.riskFactors,
					upnl: update.new,
					upnlBps: update.newBps ?? riskFactorPercentToBps$1(update.new)
				};
				return nextMarket;
			case "upnlRiskFactorForWithdrawalsUpdated":
				nextMarket.riskFactors = {
					...nextMarket.riskFactors,
					upnlForWithdrawals: update.new,
					upnlForWithdrawalsBps: update.newBps ?? riskFactorPercentToBps$1(update.new)
				};
				return nextMarket;
			case "fundingParametersUpdated":
				nextMarket.fundingConfig = { ...update.new };
				return nextMarket;
			case "marketFeesUpdated":
				nextMarket.takerFee = update.new.takerFee;
				nextMarket.makerFee = update.new.makerFee;
				return nextMarket;
			case "commodityMetadataUpdated":
				nextMarket.commodityMetadata = cloneCommodityMetadata(update.new);
				return nextMarket;
			case "unknown": return market;
		}
	}
};
const createPhoenixExchangeCacheStore = (initialSnapshot) => new PhoenixExchangeCacheStoreImpl(initialSnapshot);

//#endregion
//#region src/exchange-cache/cache.ts
const DEFAULT_RESYNC_BACKOFF_MS$3 = 1e3;
const API_SOURCE_STATE = {
	active: "api",
	priority: "api",
	fallbackAvailable: false
};
const delay$2 = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var PhoenixExchangeCacheImpl = class {
	listeners = /* @__PURE__ */ new Set();
	readyPromise;
	resyncBackoffMs;
	currentAbort = null;
	closed = false;
	cacheStore = createPhoenixExchangeCacheStore();
	constructor(config, initialSnapshot) {
		this.config = config;
		this.resyncBackoffMs = Math.max(1, config.resyncBackoffMs ?? DEFAULT_RESYNC_BACKOFF_MS$3);
		this.cacheStore.onEvent((event) => this.emit(event));
		this.cacheStore.setSource(API_SOURCE_STATE);
		this.cacheStore.applySnapshot(initialSnapshot, "http");
		this.readyPromise = Promise.resolve(this.cacheStore.snapshot());
		this.transitionHealth("bootstrapped", "bootstrap");
	}
	start() {
		this.runLoop();
	}
	ready() {
		return this.readyPromise;
	}
	health() {
		return this.cacheStore.store.getState().health;
	}
	snapshot() {
		return this.cacheStore.snapshot();
	}
	market(symbol) {
		return this.cacheStore.market(symbol);
	}
	marketByAssetId(assetId) {
		return this.cacheStore.marketByAssetId(assetId);
	}
	marketByPubkey(pubkey) {
		return this.cacheStore.marketByPubkey(pubkey);
	}
	marketMetadata(symbol) {
		return this.cacheStore.marketMetadata(symbol);
	}
	marketMetadataByAssetId(assetId) {
		return this.cacheStore.marketMetadataByAssetId(assetId);
	}
	marketMetadataByPubkey(pubkey) {
		return this.cacheStore.marketMetadataByPubkey(pubkey);
	}
	instructionContext(symbol) {
		return this.cacheStore.instructionContext(symbol);
	}
	onEvent(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	subscribe(listener) {
		return this.onEvent(listener);
	}
	source() {
		return { ...this.cacheStore.store.getState().source };
	}
	close() {
		if (this.closed) return;
		this.closed = true;
		this.currentAbort?.abort();
		this.transitionHealth("closed", "closed");
		this.listeners.clear();
	}
	emit(event) {
		for (const listener of this.listeners) try {
			listener(event);
		} catch (error) {
			this.config.onBackgroundError?.(error);
		}
	}
	transitionHealth(next, reason) {
		const previous = this.cacheStore.store.getState().health;
		if (previous === next) return;
		this.cacheStore.setHealth(next);
		this.emit({
			type: "healthChanged",
			previous,
			current: next,
			reason
		});
	}
	async runLoop() {
		let needsHttpResync = false;
		let websocketRefreshAttempted = false;
		while (!this.closed) {
			if (needsHttpResync) {
				await this.recoverFromHttp();
				if (this.closed) return;
				websocketRefreshAttempted = false;
			}
			const restartReason = await this.consumeStream();
			if (this.closed || !restartReason) return;
			if (restartReason === "sequenceGap" && !websocketRefreshAttempted) {
				needsHttpResync = false;
				websocketRefreshAttempted = true;
				continue;
			}
			needsHttpResync = true;
			websocketRefreshAttempted = false;
			if (restartReason !== "sequenceGap") await delay$2(this.resyncBackoffMs);
		}
	}
	async recoverFromHttp() {
		while (!this.closed) try {
			this.cacheStore.applySnapshot(await this.config.api.getSnapshot(), "http");
			return;
		} catch (error) {
			this.config.onBackgroundError?.(error);
			await delay$2(this.resyncBackoffMs);
		}
	}
	async consumeStream() {
		const abort = new AbortController();
		this.currentAbort = abort;
		let awaitingSnapshot = true;
		let refreshPending = false;
		const stream = this.config.exchange(abort.signal);
		try {
			for await (const message of stream) {
				if (this.closed || abort.signal.aborted) return null;
				if (message.messageType === "snapshot") {
					this.cacheStore.applySnapshotMessage(message);
					awaitingSnapshot = false;
					refreshPending = false;
					this.transitionHealth("live", "websocketSnapshot");
					continue;
				}
				if (awaitingSnapshot) {
					this.transitionHealth("recovering", "sequenceGap");
					if (!refreshPending) {
						refreshPending = true;
						stream.refresh();
					}
					continue;
				}
				try {
					this.cacheStore.applyDelta(message);
				} catch (error) {
					if (error instanceof ExchangeCacheSequenceError) {
						this.transitionHealth("recovering", "sequenceGap");
						awaitingSnapshot = true;
						if (!refreshPending) {
							refreshPending = true;
							stream.refresh();
						}
						continue;
					}
					throw error;
				}
			}
			if (!this.closed && !abort.signal.aborted) {
				this.transitionHealth("recovering", "streamEnded");
				return "streamEnded";
			}
			return null;
		} catch (error) {
			if (!this.closed && !abort.signal.aborted) {
				this.config.onBackgroundError?.(error);
				this.transitionHealth("recovering", "streamError");
				return "streamError";
			}
			return null;
		} finally {
			abort.abort();
			if (this.currentAbort === abort) this.currentAbort = null;
		}
	}
};
const createPhoenixExchangeCache = async (config) => {
	const cache = new PhoenixExchangeCacheImpl(config, await config.api.getSnapshot());
	cache.start();
	return cache;
};

//#endregion
//#region src/hawkeye.ts
const HAWKEYE_PROGRAM_ADDRESS = address("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
const HAWKEYE_SIMULATION_FEE_PAYER = address("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const HAWKEYE_SIMULATION_COMPUTE_UNIT_LIMIT = 14e5;
const HAWKEYE_RETURN_VERSION = 1;
const HAWKEYE_VIEW_INSTRUCTIONS = {
	margin: "global:view_margin",
	asset: "global:view_margin_for_asset",
	liquidation: "global:view_liquidation_price",
	bbo: "global:view_bbo",
	funding: "global:view_funding"
};
const HAWKEYE_DISCRIMINANTS = {
	VIEW_MARGIN: sha2_const(HAWKEYE_VIEW_INSTRUCTIONS.margin),
	VIEW_MARGIN_FOR_ASSET: sha2_const(HAWKEYE_VIEW_INSTRUCTIONS.asset),
	VIEW_LIQUIDATION_PRICE: sha2_const(HAWKEYE_VIEW_INSTRUCTIONS.liquidation),
	VIEW_BBO: sha2_const(HAWKEYE_VIEW_INSTRUCTIONS.bbo),
	VIEW_FUNDING: sha2_const(HAWKEYE_VIEW_INSTRUCTIONS.funding)
};
const HAWKEYE_RETURN_LABELS = {
	margin: "view_margin",
	asset: "view_margin_for_asset",
	liquidation: "view_liquidation_price",
	bbo: "view_bbo",
	funding: "view_funding"
};
const HAWKEYE_RETURN_MAGICS = {
	margin: sha2_const("return:phoenix_hawkeye_margin"),
	asset: sha2_const("return:phoenix_hawkeye_asset"),
	liquidation: sha2_const("return:phoenix_hawkeye_liquidation_price"),
	bbo: sha2_const("return:phoenix_hawkeye_bbo"),
	funding: sha2_const("return:phoenix_hawkeye_funding")
};
const HAWKEYE_BBO_HAS_BID = 1;
const HAWKEYE_BBO_HAS_ASK = 2;
const HAWKEYE_FUNDING_HAS_ACCUMULATED = 1;
const HAWKEYE_FUNDING_HAS_UNSETTLED = 2;
const RISK_STATES = [
	"healthy",
	"unhealthy",
	"underwater",
	"zero_collateral_no_positions"
];
const RISK_TIERS = [
	"safe",
	"at_risk",
	"cancellable",
	"liquidatable",
	"backstop_liquidatable",
	"high_risk"
];
const LIQUIDATION_STATUSES = [
	"no_position",
	"found",
	"already_liquidatable",
	"no_price_in_bounds"
];
const SIDES = [
	"flat",
	"long",
	"short"
];
const buildHawkeyeViewMarginIx = (params) => buildTraderViewIx(params, "margin");
const buildHawkeyeViewMarginForAssetIx = (params) => buildTraderViewIx(params, "asset", params.assetId);
const buildHawkeyeViewLiquidationPriceIx = (params) => buildTraderViewIx(params, "liquidation", params.assetId);
const buildHawkeyeViewFundingIx = (params) => buildTraderViewIx(params, "funding", params.assetId);
const buildHawkeyeViewBboIx = (params) => ({
	programAddress: HAWKEYE_PROGRAM_ADDRESS,
	accounts: [
		...buildBaseAccounts(params),
		generateReadonlyAccount(params.orderbook),
		generateReadonlyAccount(params.splineCollection)
	],
	data: buildHawkeyeInstructionData("bbo")
});
const buildSetComputeUnitLimitIx = (units = HAWKEYE_SIMULATION_COMPUTE_UNIT_LIMIT) => {
	const data = new Uint8Array(5);
	const view = new DataView(data.buffer);
	view.setUint8(0, 2);
	view.setUint32(1, units, true);
	return {
		programAddress: address("ComputeBudget111111111111111111111111111111"),
		accounts: [],
		data
	};
};
const encodeHawkeyeSimulationTransaction = (params) => {
	return getBase64EncodedWireTransaction(compileTransaction(appendTransactionMessageInstructions([buildSetComputeUnitLimitIx(params.computeUnitLimit), params.instruction], setTransactionMessageLifetimeUsingBlockhash({
		blockhash: params.blockhash,
		lastValidBlockHeight: params.lastValidBlockHeight
	}, setTransactionMessageFeePayer(params.feePayer ?? HAWKEYE_SIMULATION_FEE_PAYER, createTransactionMessage({ version: 0 }))))));
};
const decodeHawkeyeReturnData = (bytes) => {
	switch (identifyHawkeyeReturnKind(bytes)) {
		case "margin": return decodeMargin(bytes);
		case "asset": return decodeAsset(bytes);
		case "liquidation": return decodeLiquidation(bytes);
		case "bbo": return decodeBbo(bytes);
		case "funding": return decodeFunding(bytes);
	}
};
const buildTraderViewIx = (params, kind, assetId) => ({
	programAddress: HAWKEYE_PROGRAM_ADDRESS,
	accounts: [...buildBaseAccounts(params), generateReadonlyAccount(params.traderAccount)],
	data: buildHawkeyeInstructionData(kind, assetId)
});
const buildBaseAccounts = (params) => [
	generateReadonlyAccount(params.phoenixProgramAddress),
	generateReadonlyAccount(params.globalConfigurationAddress),
	...params.globalTraderIndex.map(generateReadonlyAccount),
	...params.activeTraderBuffer.map(generateReadonlyAccount),
	generateReadonlyAccount(params.perpAssetMap)
];
const buildHawkeyeInstructionData = (kind, assetId) => {
	const needsAsset = kind === "asset" || kind === "liquidation" || kind === "funding";
	if (needsAsset && assetId === void 0) throw new Error("assetId is required for this Hawkeye view");
	const data = new Uint8Array(needsAsset ? 16 : 8);
	data.set(sha2_const(HAWKEYE_VIEW_INSTRUCTIONS[kind]), 0);
	if (needsAsset) new DataView(data.buffer).setUint32(8, assetId, true);
	return data;
};
const identifyHawkeyeReturnKind = (bytes) => {
	expectLengthAtLeast(bytes, 8, "Hawkeye return data");
	for (const [kind, magic] of Object.entries(HAWKEYE_RETURN_MAGICS)) if (bytesEqual(bytes.subarray(0, 8), magic)) return kind;
	throw new Error(`Unknown Hawkeye return data magic ${readMagic(bytes).hex}`);
};
const decodeMargin = (bytes) => {
	const view = viewFor(bytes, 112, "view_margin");
	return {
		kind: HAWKEYE_RETURN_LABELS.margin,
		magic: readMagic(bytes),
		version: view.getUint16(8, true),
		positionCount: view.getUint16(10, true),
		riskState: codeLabel(RISK_STATES, view.getUint8(12)),
		riskTier: codeLabel(RISK_TIERS, view.getUint8(13)),
		isLiquidatable: view.getUint8(14) !== 0,
		collateralQuoteLots: view.getBigInt64(16, true),
		effectiveCollateralQuoteLots: view.getBigInt64(24, true),
		freeCollateralQuoteLots: view.getBigInt64(32, true),
		withdrawableCollateralQuoteLots: view.getBigUint64(40, true),
		initialMarginQuoteLots: view.getBigUint64(48, true),
		maintenanceMarginQuoteLots: view.getBigUint64(56, true),
		cancelMarginQuoteLots: view.getBigUint64(64, true),
		backstopMarginQuoteLots: view.getBigUint64(72, true),
		highRiskMarginQuoteLots: view.getBigUint64(80, true),
		unrealizedPnlQuoteLots: view.getBigInt64(88, true),
		discountedUnrealizedPnlQuoteLots: view.getBigInt64(96, true),
		unsettledFundingQuoteLots: view.getBigInt64(104, true)
	};
};
const decodeAsset = (bytes) => {
	const view = viewFor(bytes, 128, "view_margin_for_asset");
	return {
		kind: HAWKEYE_RETURN_LABELS.asset,
		magic: readMagic(bytes),
		assetId: view.getUint32(8, true),
		version: view.getUint16(12, true),
		hasPositionOrOrders: view.getUint8(14) !== 0,
		riskState: codeLabel(RISK_STATES, view.getUint8(16)),
		riskTier: codeLabel(RISK_TIERS, view.getUint8(17)),
		baseLots: view.getBigInt64(24, true),
		virtualQuoteLots: view.getBigInt64(32, true),
		markPriceTicks: view.getBigUint64(40, true),
		entryPriceQuoteLotsPerBaseLot: view.getBigUint64(48, true),
		positionValueQuoteLots: view.getBigInt64(56, true),
		unrealizedPnlQuoteLots: view.getBigInt64(64, true),
		discountedUnrealizedPnlQuoteLots: view.getBigInt64(72, true),
		unsettledFundingQuoteLots: view.getBigInt64(80, true),
		initialMarginQuoteLots: view.getBigUint64(88, true),
		maintenanceMarginQuoteLots: view.getBigUint64(96, true),
		cancelMarginQuoteLots: view.getBigUint64(104, true),
		backstopMarginQuoteLots: view.getBigUint64(112, true),
		highRiskMarginQuoteLots: view.getBigUint64(120, true)
	};
};
const decodeLiquidation = (bytes) => {
	const view = viewFor(bytes, 56, "view_liquidation_price");
	return {
		kind: HAWKEYE_RETURN_LABELS.liquidation,
		magic: readMagic(bytes),
		assetId: view.getUint32(8, true),
		version: view.getUint16(12, true),
		status: codeLabel(LIQUIDATION_STATUSES, view.getUint8(14)),
		side: codeLabel(SIDES, view.getUint8(15)),
		liquidationPriceTicks: view.getBigUint64(16, true),
		markPriceTicks: view.getBigUint64(24, true),
		entryPriceQuoteLotsPerBaseLot: view.getBigUint64(32, true),
		effectiveCollateralQuoteLots: view.getBigInt64(40, true),
		maintenanceMarginQuoteLots: view.getBigUint64(48, true)
	};
};
const decodeBbo = (bytes) => {
	const view = viewFor(bytes, 64, "view_bbo");
	const flags = view.getUint8(10);
	return {
		kind: HAWKEYE_RETURN_LABELS.bbo,
		magic: readMagic(bytes),
		version: view.getUint16(8, true),
		flags,
		bestBidTicks: (flags & HAWKEYE_BBO_HAS_BID) !== 0 ? view.getBigUint64(16, true) : null,
		bestAskTicks: (flags & HAWKEYE_BBO_HAS_ASK) !== 0 ? view.getBigUint64(24, true) : null,
		markPriceTicks: view.getBigUint64(32, true),
		indexPriceTicks: view.getBigUint64(40, true),
		markPriceLastUpdatedSlot: view.getBigUint64(48, true),
		indexPriceLastUpdatedSlot: view.getBigUint64(56, true)
	};
};
const decodeFunding = (bytes) => {
	const view = viewFor(bytes, 48, "view_funding");
	const flags = view.getUint8(14);
	return {
		kind: HAWKEYE_RETURN_LABELS.funding,
		magic: readMagic(bytes),
		assetId: view.getUint32(8, true),
		version: view.getUint16(12, true),
		flags,
		totalAccumulatedFundingQuoteLots: (flags & HAWKEYE_FUNDING_HAS_ACCUMULATED) !== 0 ? view.getBigInt64(16, true) : null,
		totalUnsettledFundingQuoteLots: (flags & HAWKEYE_FUNDING_HAS_UNSETTLED) !== 0 ? view.getBigInt64(24, true) : null,
		currentFundingRateMicroBps: view.getBigInt64(32, true),
		projected1hFundingRateMicroBps: view.getBigInt64(40, true)
	};
};
const viewFor = (bytes, expectedLength, label) => {
	if (bytes.byteLength !== expectedLength) throw new Error(`${label} return data expected ${expectedLength} bytes, got ${bytes.byteLength}`);
	return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
};
const expectLengthAtLeast = (bytes, expectedLength, label) => {
	if (bytes.byteLength < expectedLength) throw new Error(`${label} expected at least ${expectedLength} bytes, got ${bytes.byteLength}`);
};
const readMagic = (bytes) => {
	const value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0, true);
	return {
		decimal: value.toString(),
		hex: `0x${value.toString(16).padStart(16, "0")}`
	};
};
const codeLabel = (labels, code) => ({
	code,
	label: labels[code] ?? "unknown"
});
const bytesEqual = (left, right) => {
	if (left.byteLength !== right.byteLength) return false;
	for (let index = 0; index < left.byteLength; index += 1) if (left[index] !== right[index]) return false;
	return true;
};

//#endregion
//#region src/rpcUrl.ts
const RPC_URL_ENV_KEYS = ["NEXT_PUBLIC_SOLANA_RPC_URL", "SOLANA_RPC_URL"];
const normalizePhoenixRpcUrl = (value) => value.trim().replace(/\/+$/, "");
const getRuntimeEnv = () => {
	const runtimeProcess = globalThis.process;
	if (runtimeProcess?.env && typeof runtimeProcess.env === "object") return runtimeProcess.env;
	if (typeof process !== "undefined" && process !== null && typeof process.env === "object" && process.env !== null) return process.env;
};
const readEnvRpcUrl = () => {
	const env = getRuntimeEnv();
	if (!env) return void 0;
	for (const key of RPC_URL_ENV_KEYS) {
		const value = env[key];
		if (typeof value !== "string") continue;
		const normalized = normalizePhoenixRpcUrl(value);
		if (normalized) return normalized;
	}
};
const resolvePhoenixRpcUrl = (config = {}) => {
	const resolved = config.rpcUrl ?? readEnvRpcUrl();
	if (resolved === void 0) return;
	const normalized = normalizePhoenixRpcUrl(resolved);
	if (!normalized) throw new Error("rpcUrl must be a non-empty string");
	return normalized;
};

//#endregion
//#region src/rpc.ts
const toRpcSlot = (value) => {
	if (typeof value === "bigint") return value;
	if (typeof value === "number") return BigInt(value);
	if (typeof value === "string") return BigInt(value);
	throw new Error("RPC response did not include a slot");
};
const decodeRpcAccountData = (encoded, address) => {
	if (!encoded || encoded[1] !== "base64") throw new Error(`Account ${address} was not returned from RPC`);
	return { data: decodeBase64ToBytes(encoded[0]) };
};
var PhoenixRpcAccountFetcherClient = class {
	constructor(url) {
		this.url = url;
	}
	async request(method, params) {
		const response = await globalThis.fetch(this.url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method,
				params
			})
		});
		if (!response.ok) throw new Error(`RPC ${method} failed with ${response.status}`);
		const payload = await response.json();
		if (payload.error) throw new Error(payload.error.message ?? `RPC ${method} failed`);
		if (payload.result === void 0) throw new Error(`RPC ${method} returned no result`);
		return payload.result;
	}
	async fetchAccount(address) {
		return decodeRpcAccountData((await this.request("getAccountInfo", [address, {
			encoding: "base64",
			commitment: "confirmed"
		}])).value?.data, address);
	}
	async fetchAccounts(addresses) {
		const result = await this.request("getMultipleAccounts", [addresses, {
			encoding: "base64",
			commitment: "confirmed"
		}]);
		const values = result.value;
		if (!values || values.length !== addresses.length) throw new Error("RPC getMultipleAccounts returned an unexpected payload");
		return {
			slot: toRpcSlot(result.context?.slot),
			accounts: values.map((account, index) => decodeRpcAccountData(account?.data, addresses[index]))
		};
	}
	async fetchMaybeAccounts(addresses) {
		if (addresses.length === 0) return [];
		const results = [];
		for (let start = 0; start < addresses.length; start += 100) {
			const chunk = addresses.slice(start, start + 100);
			const values = (await this.request("getMultipleAccounts", [chunk, {
				encoding: "base64",
				commitment: "confirmed"
			}])).value ?? [];
			for (let i = 0; i < chunk.length; i++) {
				const encoded = values[i]?.data;
				results.push(encoded && encoded[1] === "base64" ? { data: decodeBase64ToBytes(encoded[0]) } : null);
			}
		}
		return results;
	}
};
const assertRpcClient = (fetcher) => {
	if (!fetcher) throw new Error("RPC client is unavailable. Pass rpcUrl to createPhoenixClient(...) or set SOLANA_RPC_URL to enable client.rpc.");
	return fetcher;
};
const getMarketOrThrow = async (exchange, symbol) => {
	await exchange.ready();
	const market = exchange.market(symbol);
	if (market) return market;
	const availableSymbols = exchange.snapshot().markets.map((entry) => entry.symbol).join(", ");
	throw new Error(`Unknown market symbol '${symbol}'. Available symbols: ${availableSymbols}`);
};
const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const toBigInt$1 = (value) => typeof value === "bigint" ? value : BigInt(value);
const decodeSimulationReturnData = (returnData) => {
	if (!returnData) return null;
	const dataField = returnData.data;
	const base64 = Array.isArray(dataField) ? dataField[0] : dataField;
	const encoding = Array.isArray(dataField) ? dataField[1] : "base64";
	if (typeof base64 !== "string") return null;
	if (encoding !== "base64") throw new Error(`Unsupported Hawkeye return-data encoding '${encoding}'`);
	if (returnData.programId && returnData.programId !== HAWKEYE_PROGRAM_ADDRESS) throw new Error(`Hawkeye simulation returned data for program ${returnData.programId}, expected ${HAWKEYE_PROGRAM_ADDRESS}`);
	const bytes = decodeBase64ToBytes(base64);
	return {
		programId: returnData.programId ?? null,
		encoding,
		base64,
		hex: toHex(bytes),
		byteLength: bytes.byteLength,
		decoded: decodeHawkeyeReturnData(bytes)
	};
};
const createPhoenixHawkeyeRpcClient = (config) => {
	const simulateInstruction = async (instruction) => {
		const client = assertRpcClient(config.fetcher);
		const latestBlockhash = await client.request("getLatestBlockhash", [{ commitment: "confirmed" }]);
		const encodedTransaction = encodeHawkeyeSimulationTransaction({
			instruction,
			blockhash: latestBlockhash.value.blockhash,
			lastValidBlockHeight: toBigInt$1(latestBlockhash.value.lastValidBlockHeight),
			computeUnitLimit: HAWKEYE_SIMULATION_COMPUTE_UNIT_LIMIT
		});
		const result = await client.request("simulateTransaction", [encodedTransaction, {
			commitment: "confirmed",
			encoding: "base64",
			replaceRecentBlockhash: true,
			sigVerify: false
		}]);
		return {
			err: result.value.err ?? null,
			logs: result.value.logs ?? [],
			unitsConsumed: result.value.unitsConsumed ?? null,
			returnData: decodeSimulationReturnData(result.value.returnData ?? null)
		};
	};
	const resolveExchangeAccounts = async () => {
		await config.exchange.ready();
		const exchange = config.exchange.snapshot().exchange;
		return {
			phoenixProgramAddress: exchange.programId ?? config.pda.getProgramAddress(),
			globalConfigurationAddress: exchange.globalConfig,
			globalTraderIndex: exchange.globalTraderIndex,
			activeTraderBuffer: exchange.activeTraderBuffer,
			perpAssetMap: exchange.perpAssetMap
		};
	};
	const resolveTraderAccount = async (params) => {
		if (params.traderAccount !== void 0) return params.traderAccount;
		return config.pda.getTraderAddress({
			authority: params.authority,
			traderPdaIndex: params.traderPdaIndex ?? 0,
			subaccountIndex: params.traderSubaccountIndex ?? 0,
			phoenixProgramAddress: config.pda.getProgramAddress()
		});
	};
	const resolveTraderAccounts = async (params) => ({
		...await resolveExchangeAccounts(),
		traderAccount: await resolveTraderAccount(params)
	});
	const resolveAssetId = async (params) => {
		if (params.assetId !== void 0) return params.assetId;
		if (params.symbol === void 0) throw new Error("symbol or assetId is required for this Hawkeye view");
		return (await getMarketOrThrow(config.exchange, params.symbol)).assetId;
	};
	return {
		simulateInstruction,
		viewMargin: async (params) => simulateInstruction(buildHawkeyeViewMarginIx(await resolveTraderAccounts(params))),
		viewMarginForAsset: async (params) => simulateInstruction(buildHawkeyeViewMarginForAssetIx({
			...await resolveTraderAccounts(params),
			assetId: await resolveAssetId(params)
		})),
		viewLiquidationPrice: async (params) => simulateInstruction(buildHawkeyeViewLiquidationPriceIx({
			...await resolveTraderAccounts(params),
			assetId: await resolveAssetId(params)
		})),
		viewBbo: async (params) => {
			const [exchangeAccounts, market] = await Promise.all([resolveExchangeAccounts(), getMarketOrThrow(config.exchange, params.symbol)]);
			return simulateInstruction(buildHawkeyeViewBboIx({
				...exchangeAccounts,
				orderbook: market.marketPubkey,
				splineCollection: market.splinePubkey
			}));
		},
		viewFunding: async (params) => simulateInstruction(buildHawkeyeViewFundingIx({
			...await resolveTraderAccounts(params),
			assetId: await resolveAssetId(params)
		}))
	};
};
const createPhoenixRpcClient = (config) => {
	const rpcUrl = resolvePhoenixRpcUrl({ rpcUrl: config.rpcUrl });
	const fetcher = rpcUrl ? new PhoenixRpcAccountFetcherClient(rpcUrl) : void 0;
	return {
		available: fetcher !== void 0,
		accounts: { fetchAccount: async (address) => assertRpcClient(fetcher).fetchAccount(address) },
		exchange: {
			getGlobalConfiguration: async () => {
				const client = assertRpcClient(fetcher);
				const globalConfigurationAddress = await config.pda.getGlobalConfigurationAddress();
				return decodeGlobalConfiguration((await client.fetchAccount(globalConfigurationAddress)).data);
			},
			getPerpAssetMap: async () => {
				const client = assertRpcClient(fetcher);
				const globalConfigurationAddress = await config.pda.getGlobalConfigurationAddress();
				const globalConfiguration = decodeGlobalConfiguration((await client.fetchAccount(globalConfigurationAddress)).data);
				return decodePerpAssetMap((await client.fetchAccount(globalConfiguration.perpAssetMapKey)).data);
			}
		},
		markets: {
			getOrderbookHeader: async (symbol) => {
				const client = assertRpcClient(fetcher);
				const market = await getMarketOrThrow(config.exchange, symbol);
				return decodeOrderbookHeader((await client.fetchAccount(market.marketPubkey)).data);
			},
			getOrderbook: async (symbol) => {
				const client = assertRpcClient(fetcher);
				const market = await getMarketOrThrow(config.exchange, symbol);
				return decodeOrderbook((await client.fetchAccount(market.marketPubkey)).data);
			},
			getSplineCollection: async (symbol) => {
				const client = assertRpcClient(fetcher);
				const market = await getMarketOrThrow(config.exchange, symbol);
				return decodeSplineCollection((await client.fetchAccount(market.splinePubkey)).data);
			}
		},
		hawkeye: createPhoenixHawkeyeRpcClient({
			fetcher,
			exchange: config.exchange,
			pda: config.pda
		})
	};
};

//#endregion
//#region src/exchange-cache/_metadataShared.ts
const DEFAULT_RPC_POLL_INTERVAL_MS = 5e3;
const DEFAULT_RPC_TTL_MS = 3e4;
const DEFAULT_API_RESYNC_BACKOFF_MS = 1e3;
const delay$1 = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toValidationRule = (value) => {
	switch (value) {
		case 1: return "require";
		case 2: return "forbid";
		default: return "ignore";
	}
};
const decodeRiskActionPriceValidityRules = (values) => {
	const rules = [];
	for (let outer = 0; outer < 8; outer++) {
		const outerRules = [];
		for (let middle = 0; middle < 4; middle++) {
			const innerRules = [];
			for (let inner = 0; inner < 8; inner++) {
				const index = outer * 32 + middle * 8 + inner;
				innerRules.push(toValidationRule(values[index] ?? 0));
			}
			outerRules.push(innerRules);
		}
		rules.push(outerRules);
	}
	return rules;
};
const toExchangeStatusFeatures = (bits) => {
	const features = [];
	if ((bits & 128) !== 0) features.push("initialized");
	if ((bits & 1) !== 0) features.push("active");
	if ((bits & 2) !== 0) features.push("gated");
	return features;
};
const toMarketStatus = (status) => {
	switch (status) {
		case 0: return "uninitialized";
		case 1: return "active";
		case 2: return "postOnly";
		case 3: return "paused";
		case 4: return "closed";
		case 5: return "tombstoned";
		default: return "unknown";
	}
};
const toExchangeStateSnapshot = (globalConfiguration, withdrawQueueHeader, globalTraderIndex, activeTraderBuffer, programId) => {
	const exchangeStatusBits = globalConfiguration.exchangeStatus;
	const active = (exchangeStatusBits & 128) !== 0 && (exchangeStatusBits & 1) !== 0;
	return {
		programId,
		globalConfig: globalConfiguration.accountKey,
		currentAuthorities: {
			rootAuthority: globalConfiguration.currentAuthorities.rootAuthority,
			riskAuthority: globalConfiguration.currentAuthorities.riskAuthority,
			marketAuthority: globalConfiguration.currentAuthorities.marketAuthority,
			oracleAuthority: globalConfiguration.currentAuthorities.oracleAuthority,
			adlAuthority: globalConfiguration.currentAuthorities.adlAuthority,
			cancelAuthority: globalConfiguration.currentAuthorities.cancelAuthority,
			backstopAuthority: globalConfiguration.currentAuthorities.backstopAuthority
		},
		canonicalMint: globalConfiguration.canonicalTokenMintKey,
		usdcMint: globalConfiguration.canonicalTokenMintKey,
		globalVault: globalConfiguration.globalVaultKey,
		perpAssetMap: globalConfiguration.perpAssetMapKey,
		globalTraderIndex,
		activeTraderBuffer,
		withdrawQueue: globalConfiguration.withdrawQueueKey,
		exchangeStatusBits,
		exchangeStatusFeatures: toExchangeStatusFeatures(exchangeStatusBits),
		active,
		gated: (exchangeStatusBits & 128) !== 0 && (exchangeStatusBits & 2) !== 0,
		withdrawalsAvailable: active && (withdrawQueueHeader === null || withdrawQueueHeader.withdrawThrottle.maxBudget !== 0n)
	};
};
const DEFAULT_QUOTE_DECIMALS$1 = 6;
const MAX_PRICE_DECIMALS = 18;
const pow10 = (exponent) => 10n ** BigInt(exponent);
const divRoundNearest = (numerator, denominator) => (numerator + denominator / 2n) / denominator;
const formatScaledDecimal = (value, decimals) => {
	const negative = value < 0n;
	const absolute = negative ? -value : value;
	if (decimals === 0) return `${negative ? "-" : ""}${absolute.toString()}`;
	const scale = pow10(decimals);
	const whole = absolute / scale;
	const fraction = absolute % scale;
	return `${negative ? "-" : ""}${whole.toString()}.${fraction.toString().padStart(decimals, "0")}`;
};
const toPriceDecimal = (params) => {
	const decimals = Math.max(0, Math.min(MAX_PRICE_DECIMALS, params.quoteDecimals - params.baseLotsDecimals));
	const exponent = params.baseLotsDecimals + decimals - params.quoteDecimals;
	const tickValue = params.ticks * params.tickSize;
	const scaled = exponent >= 0 ? tickValue * pow10(exponent) : divRoundNearest(tickValue, pow10(-exponent));
	return {
		value: Number(scaled),
		decimals,
		ui: formatScaledDecimal(scaled, decimals)
	};
};
const toCommodityStatus = (metadata) => {
	if (metadata.assetFlags.isCommoditiesAfterHours) return "afterHours";
	if (metadata.assetFlags.isCommoditiesReopen) return "reopen";
	return "active";
};
const toCommodityBand = (params) => {
	if (!params) return null;
	return {
		lower: toPriceDecimal({
			ticks: params.lower,
			tickSize: params.tickSize,
			baseLotsDecimals: params.baseLotsDecimals,
			quoteDecimals: params.quoteDecimals
		}),
		upper: toPriceDecimal({
			ticks: params.upper,
			tickSize: params.tickSize,
			baseLotsDecimals: params.baseLotsDecimals,
			quoteDecimals: params.quoteDecimals
		})
	};
};
const toCommodityMetadata = (params) => {
	const { metadata, tickSize, baseLotsDecimals } = params;
	if (!metadata.assetFlags.isCommodity) return null;
	const quoteDecimals = params.quoteDecimals ?? DEFAULT_QUOTE_DECIMALS$1;
	const lastKnownIndexPrice = metadata.lastKnownIndexPrice;
	const afterHoursBand = metadata.assetFlags.isCommoditiesAfterHours && lastKnownIndexPrice !== null ? {
		lower: lastKnownIndexPrice > metadata.commoditiesAfterHoursRadius ? lastKnownIndexPrice - metadata.commoditiesAfterHoursRadius : 0n,
		upper: lastKnownIndexPrice + metadata.commoditiesAfterHoursRadius,
		tickSize,
		baseLotsDecimals,
		quoteDecimals
	} : void 0;
	return {
		isCommodity: true,
		isReopen: metadata.assetFlags.isCommoditiesReopen,
		isAfterHours: metadata.assetFlags.isCommoditiesAfterHours,
		status: toCommodityStatus(metadata),
		afterHoursRadius: toPriceDecimal({
			ticks: metadata.commoditiesAfterHoursRadius,
			tickSize,
			baseLotsDecimals,
			quoteDecimals
		}),
		lastKnownIndexPrice: lastKnownIndexPrice === null ? null : toPriceDecimal({
			ticks: lastKnownIndexPrice,
			tickSize,
			baseLotsDecimals,
			quoteDecimals
		}),
		markPriceBand: toCommodityBand(afterHoursBand),
		executionPriceBand: toCommodityBand(afterHoursBand),
		lastIndexExpiryTimestamp: metadata.lastIndexExpiryTimestamp === 0n ? null : Number(metadata.lastIndexExpiryTimestamp)
	};
};
const toMarkPriceParameters = (metadata) => ({
	emaPeriodSlots: metadata.oraclePrice.markPrice.spotPriceComponent.emaPeriodSlots,
	emaDiffRadius: metadata.oraclePrice.markPrice.spotPriceComponent.emaDiffRadius,
	bookPriceRadius: metadata.oraclePrice.markPrice.bookPriceComponent.bookPriceRadius,
	commoditiesAfterHoursRadius: metadata.commoditiesAfterHoursRadius,
	commoditiesAfterHoursRadiusBps: BigInt(metadata.commoditiesAfterHoursRadiusBps),
	adjustedExchangeSpotPriceWeight: metadata.oraclePrice.markPrice.spotPriceComponent.weight,
	bookPriceWeight: metadata.oraclePrice.markPrice.bookPriceComponent.weight,
	exchangePerpPriceWeight: metadata.oraclePrice.markPrice.perpPriceComponent.weight,
	spotPriceStaleThreshold: metadata.oraclePrice.markPrice.spotPriceComponent.staleThreshold,
	bookPriceStaleThreshold: metadata.oraclePrice.markPrice.bookPriceComponent.staleThreshold,
	bookHardStaleMultiplier: 0,
	perpPriceStaleThreshold: metadata.oraclePrice.markPrice.perpPriceComponent.staleThreshold,
	riskActionPriceValidityRules: decodeRiskActionPriceValidityRules(metadata.oraclePrice.markPrice.riskActionPriceValidityRules),
	oracleDivergenceRadius: metadata.oraclePrice.markPrice.oracleParameters.oracleDivergenceRadius,
	oracleHardStaleMultiplier: 0,
	minOracleResponses: metadata.oraclePrice.markPrice.oracleParameters.minOracleResponses
});
const toMarketSnapshot = async (metadata, symbol, client, pdaClient, quoteDecimals) => {
	const header = await fetchOrderbookHeader({
		client,
		address: metadata.staticMarketParams.marketAccount
	});
	const splinePubkey = await pdaClient.getSplineCollectionAddress({ marketAccountAddress: metadata.staticMarketParams.marketAccount });
	return {
		symbol,
		assetId: metadata.staticMarketParams.assetId,
		marketStatus: toMarketStatus(header.marketStatus),
		marketPubkey: metadata.staticMarketParams.marketAccount,
		splinePubkey,
		tickSize: Number(metadata.staticMarketParams.tickSize),
		baseLotsDecimals: metadata.staticMarketParams.baseLotDecimals,
		takerFee: header.defaultTakerFeeMicro / 1e6,
		makerFee: header.defaultMakerFeeMicro / 1e6,
		leverageTiers: metadata.riskParams.leverageTiers.map((tier) => ({
			maxLeverage: Number(tier.maxLeverage),
			maxSizeBaseLots: tier.upperBoundSize,
			limitOrderRiskFactor: Number(tier.limitOrderRiskFactor)
		})),
		riskFactors: {
			maintenance: metadata.riskParams.riskFactors[0] ?? 0,
			maintenanceBps: metadata.riskParams.riskFactors[0] ?? 0,
			backstop: metadata.riskParams.riskFactors[1] ?? 0,
			backstopBps: metadata.riskParams.riskFactors[1] ?? 0,
			highRisk: metadata.riskParams.riskFactors[2] ?? 0,
			highRiskBps: metadata.riskParams.riskFactors[2] ?? 0,
			upnl: Number(metadata.riskParams.upnlRiskFactor),
			upnlBps: Number(metadata.riskParams.upnlRiskFactor),
			upnlForWithdrawals: Number(metadata.riskParams.upnlRiskFactorForWithdrawals),
			upnlForWithdrawalsBps: Number(metadata.riskParams.upnlRiskFactorForWithdrawals),
			cancelOrder: metadata.riskParams.cancelOrderRiskFactor,
			cancelOrderBps: metadata.riskParams.cancelOrderRiskFactor
		},
		fundingConfig: {
			fundingIntervalSeconds: Number(metadata.fundingAccumulator.fundingIntervalSeconds),
			fundingPeriodSeconds: Number(metadata.fundingAccumulator.fundingPeriodSeconds),
			maxFundingRatePerInterval: Number(metadata.fundingAccumulator.maxFundingRate)
		},
		openInterestCapBaseLots: metadata.openInterestParams.openInterestCap,
		maxLiquidationSizeBaseLots: metadata.riskParams.maxLiquidationSize,
		isolatedOnly: metadata.riskParams.isolatedOnly !== 0,
		markPriceParameters: toMarkPriceParameters(metadata),
		commodityMetadata: toCommodityMetadata({
			metadata,
			tickSize: metadata.staticMarketParams.tickSize,
			baseLotsDecimals: metadata.staticMarketParams.baseLotDecimals,
			quoteDecimals
		})
	};
};
const areExchangeKeysEqual = (left, right) => left.globalConfig === right.globalConfig && left.canonicalMint === right.canonicalMint && left.globalVault === right.globalVault && left.perpAssetMap === right.perpAssetMap && left.withdrawQueue === right.withdrawQueue && left.programId === right.programId && stringifyComparable(left.currentAuthorities) === stringifyComparable(right.currentAuthorities) && stringifyComparable(left.globalTraderIndex) === stringifyComparable(right.globalTraderIndex) && stringifyComparable(left.activeTraderBuffer) === stringifyComparable(right.activeTraderBuffer);
const toComparableValue = (value) => {
	if (typeof value === "bigint") return value.toString();
	if (Array.isArray(value)) return value.map((item) => toComparableValue(item));
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, innerValue]) => [key, toComparableValue(innerValue)]));
	return value;
};
const stringifyComparable = (value) => JSON.stringify(toComparableValue(value)) ?? "undefined";
const toMarketComparable = (market) => stringifyComparable(market);
const determineMarketChangeKind = (previous, next) => {
	if (previous.marketStatus !== next.marketStatus) return "status";
	if (stringifyComparable(previous.leverageTiers) !== stringifyComparable(next.leverageTiers)) return "leverageTiers";
	if (previous.riskFactors.cancelOrder !== next.riskFactors.cancelOrder) return "cancelRiskFactor";
	if (previous.isolatedOnly !== next.isolatedOnly) return "isolatedOnly";
	if (previous.openInterestCapBaseLots !== next.openInterestCapBaseLots) return "openInterestCap";
	if (previous.riskFactors.upnl !== next.riskFactors.upnl) return "upnlRiskFactor";
	if (previous.riskFactors.upnlForWithdrawals !== next.riskFactors.upnlForWithdrawals) return "upnlRiskFactorForWithdrawals";
	if (stringifyComparable(previous.fundingConfig) !== stringifyComparable(next.fundingConfig)) return "fundingParameters";
	if (previous.takerFee !== next.takerFee || previous.makerFee !== next.makerFee) return "marketFees";
	if (stringifyComparable(previous.markPriceParameters) !== stringifyComparable(next.markPriceParameters)) return "markPriceParameters";
	if (stringifyComparable(previous.commodityMetadata) !== stringifyComparable(next.commodityMetadata)) return "commodityMetadata";
	if (stringifyComparable(previous.metadata) !== stringifyComparable(next.metadata)) return "metadata";
	if (toMarketComparable(previous) !== toMarketComparable(next)) return "status";
	return null;
};
const loadGlobalConfigurationAndPerpAssetMap = async (params) => {
	const { fetcher, globalConfigurationAddress } = params;
	let perpAssetMapAddress = decodeGlobalConfiguration((await fetcher.fetchAccount(globalConfigurationAddress)).data).perpAssetMapKey;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		const { slot, accounts } = await fetcher.fetchAccounts([globalConfigurationAddress, perpAssetMapAddress]);
		const globalConfiguration = decodeGlobalConfiguration(accounts[0].data);
		if (globalConfiguration.perpAssetMapKey !== perpAssetMapAddress) {
			perpAssetMapAddress = globalConfiguration.perpAssetMapKey;
			continue;
		}
		return {
			slot,
			globalConfiguration,
			perpAssetMap: decodePerpAssetMap(accounts[1].data)
		};
	}
	throw new Error("RPC GlobalConfiguration changed while loading PerpAssetMap; retry bootstrap");
};
const loadRpcSnapshot = async (rpcUrl, pdaClient) => {
	const fetcher = new PhoenixRpcAccountFetcherClient(rpcUrl);
	const globalConfigurationAddress = await pdaClient.getGlobalConfigurationAddress();
	const phoenixProgramAddress = pdaClient.getProgramAddress();
	const helperClient = {
		fetchAccount: fetcher.fetchAccount.bind(fetcher),
		addresses: {
			phoenixProgramAddress,
			globalConfigurationAddress
		}
	};
	const { slot, globalConfiguration, perpAssetMap } = await loadGlobalConfigurationAndPerpAssetMap({
		fetcher,
		globalConfigurationAddress
	});
	const helperClientWithCache = {
		...helperClient,
		_accountCache: new Map([[`account:${globalConfigurationAddress}`, globalConfiguration], [`account:${globalConfiguration.perpAssetMapKey}`, perpAssetMap]])
	};
	const [withdrawQueueHeader, globalTraderIndex, activeTraderBuffer, markets] = await Promise.all([
		fetchWithdrawQueueHeader({
			client: helperClientWithCache,
			address: globalConfiguration.withdrawQueueKey
		}).catch(() => null),
		getGlobalTraderIndexAddresses(helperClientWithCache),
		getActiveTraderBufferAddresses(helperClientWithCache),
		Promise.all(perpAssetMap.metadata.entries.map(({ key, value }) => toMarketSnapshot(value, key, fetcher, pdaClient, globalConfiguration.quoteDecimals)))
	]);
	return {
		version: 1,
		slot,
		slotIndex: 0,
		exchange: toExchangeStateSnapshot(globalConfiguration, withdrawQueueHeader, globalTraderIndex, activeTraderBuffer, phoenixProgramAddress),
		markets
	};
};
const determineExchangeChange = (previous, next) => {
	if (previous.exchangeStatusBits !== next.exchangeStatusBits || previous.active !== next.active || previous.gated !== next.gated || previous.withdrawalsAvailable !== next.withdrawalsAvailable) return "status";
	if (!areExchangeKeysEqual(previous, next)) return "keys";
	return null;
};
const emitExchangeDiffEvents = (params) => {
	const { current, next, emit } = params;
	if (!current) return;
	const slot = next.slot;
	const slotIndex = next.slotIndex;
	const exchangeChange = determineExchangeChange(current.exchange, next.exchange);
	if (exchangeChange) emit({
		type: "exchangeUpdated",
		change: exchangeChange,
		slot,
		slotIndex
	});
	const currentMarkets = new Map(current.markets.map((market) => [market.symbol.toUpperCase(), market]));
	const nextMarkets = new Map(next.markets.map((market) => [market.symbol.toUpperCase(), market]));
	for (const [symbolKey, market] of nextMarkets) {
		const previous = currentMarkets.get(symbolKey);
		if (!previous) {
			emit({
				type: "marketAdded",
				symbol: market.symbol,
				slot,
				slotIndex
			});
			continue;
		}
		const change = determineMarketChangeKind(previous, market);
		if (change) emit({
			type: "marketUpdated",
			symbol: market.symbol,
			change,
			slot,
			slotIndex
		});
	}
	for (const [symbolKey, market] of currentMarkets) {
		if (nextMarkets.has(symbolKey)) continue;
		emit({
			type: "marketRemoved",
			symbol: market.symbol,
			assetId: market.assetId,
			slot,
			slotIndex
		});
	}
};

//#endregion
//#region src/exchange-cache/_metadataApiSource.ts
const createApiSource = (context) => {
	let currentAbort = null;
	const loadSnapshot = async (reason) => {
		debugRise("cache", "exchange.api.snapshot:start", { reason });
		const snapshot = await context.config.api.api.getSnapshot();
		context.installSnapshot({
			snapshot,
			source: "http",
			active: "api"
		});
		context.transitionHealth("bootstrapped", reason);
		debugRise("cache", "exchange.api.snapshot:done", {
			reason,
			slot: snapshot.slot.toString(),
			slotIndex: snapshot.slotIndex,
			marketCount: snapshot.markets.length
		});
	};
	const consumeStream = async () => {
		const exchange = context.config.api?.exchange;
		if (!exchange) return null;
		const controller = new AbortController();
		currentAbort = controller;
		const stream = exchange(controller.signal);
		let awaitingSnapshot = false;
		let refreshPending = false;
		debugRise("cache", "exchange.api.stream:start", { liveUpdates: context.config.api?.liveUpdates });
		try {
			for await (const message of stream) {
				if (context.isClosed() || controller.signal.aborted) return null;
				if (message.messageType === "snapshot") {
					context.cacheStore.applySnapshotMessage(message);
					context.markSourceSynced();
					awaitingSnapshot = false;
					refreshPending = false;
					context.transitionHealth("live", "websocketSnapshot");
					debugRise("cache", "exchange.api.stream:snapshot", {
						slot: message.slot.toString(),
						slotIndex: message.slotIndex
					});
					continue;
				}
				if (awaitingSnapshot) {
					if (!refreshPending) {
						refreshPending = true;
						debugRise("cache", "exchange.api.stream:refresh", { reason: "awaitingSnapshot" });
						stream.refresh();
					}
					continue;
				}
				try {
					context.cacheStore.applyDelta(message);
					context.markSourceSynced();
				} catch (error) {
					if (error instanceof ExchangeCacheSequenceError) {
						awaitingSnapshot = true;
						context.transitionHealth("recovering", "sequenceGap");
						if (!refreshPending) {
							refreshPending = true;
							debugRise("cache", "exchange.api.stream:refresh", { reason: "sequenceGap" });
							stream.refresh();
						}
						continue;
					}
					throw error;
				}
			}
			if (!context.isClosed() && !controller.signal.aborted) {
				debugRise("cache", "exchange.api.stream:end");
				return "streamEnded";
			}
			return null;
		} catch (error) {
			if (!context.isClosed() && !controller.signal.aborted) {
				debugRise("cache", "exchange.api.stream:error", { ...summarizeDebugError(error) });
				context.onBackgroundError(error);
				return "streamError";
			}
			return null;
		} finally {
			controller.abort();
			if (currentAbort === controller) currentAbort = null;
		}
	};
	return {
		start: async () => {
			if (!context.canUseApi()) throw new Error("API exchange metadata source is not configured");
			debugRise("cache", "exchange.api:start");
			await loadSnapshot("bootstrap");
			if (context.config.api?.liveUpdates === "none" || context.config.api?.exchange === void 0) return null;
			context.transitionHealth("live", "websocketSnapshot");
			while (!context.isClosed()) {
				const restartReason = await consumeStream();
				if (context.isClosed() || restartReason === null) return null;
				context.transitionHealth("recovering", restartReason);
				debugRise("cache", "exchange.api:restart", { reason: restartReason });
				while (!context.isClosed()) try {
					await loadSnapshot("bootstrap");
					break;
				} catch (error) {
					debugRise("cache", "exchange.api:bootstrap:error", { ...summarizeDebugError(error) });
					context.onBackgroundError(error);
					if (context.isClosed()) return null;
					if (context.canUseRpc()) {
						debugRise("cache", "exchange.api:fallback", { to: "rpc" });
						return "fallbackToRpc";
					}
					await delay$1(DEFAULT_API_RESYNC_BACKOFF_MS);
				}
				if (!context.isClosed()) context.transitionHealth("live", "websocketSnapshot");
			}
			return null;
		},
		close: () => {
			debugRise("cache", "exchange.api:close");
			currentAbort?.abort();
			currentAbort = null;
		}
	};
};

//#endregion
//#region src/exchange-cache/_metadataRpcSource.ts
const createRpcSource = (context) => {
	let lastLoadedAtMs = 0;
	let refreshInFlight = null;
	const loadAndInstall = async (reason) => {
		const rpcUrl = context.config.rpc?.url;
		if (!rpcUrl) throw new Error("RPC exchange metadata source is not configured");
		debugRise("cache", "exchange.rpc.snapshot:start", {
			reason,
			rpcUrl
		});
		const snapshot = await loadRpcSnapshot(rpcUrl, context.pdaClient);
		context.installSnapshot({
			snapshot,
			source: "rpc",
			active: "rpc"
		});
		lastLoadedAtMs = Date.now();
		context.transitionHealth("bootstrapped", reason);
		debugRise("cache", "exchange.rpc.snapshot:done", {
			reason,
			slot: snapshot.slot.toString(),
			slotIndex: snapshot.slotIndex,
			marketCount: snapshot.markets.length
		});
	};
	const refresh = async (reason) => {
		if (refreshInFlight) {
			debugRise("cache", "exchange.rpc.refresh:join", { reason });
			await refreshInFlight;
			return;
		}
		const task = (async () => {
			try {
				debugRise("cache", "exchange.rpc.refresh:start", { reason });
				await loadAndInstall(reason);
			} catch (error) {
				debugRise("cache", "exchange.rpc.refresh:error", {
					reason,
					...summarizeDebugError(error)
				});
				context.onBackgroundError(error);
			} finally {
				refreshInFlight = null;
			}
		})();
		refreshInFlight = task;
		await task;
	};
	return {
		start: async (reason) => {
			if (!context.canUseRpc()) throw new Error("RPC exchange metadata source is not configured");
			debugRise("cache", "exchange.rpc:start", { reason });
			await loadAndInstall(reason);
			const pollIntervalMs = context.config.rpc?.pollIntervalMs ?? DEFAULT_RPC_POLL_INTERVAL_MS;
			if (pollIntervalMs <= 0) return;
			while (!context.isClosed() && context.activeSource() === "rpc") {
				await delay$1(pollIntervalMs);
				if (context.isClosed() || context.activeSource() !== "rpc") return;
				await refresh("pollRefresh");
			}
		},
		maybeScheduleTtlRefresh: () => {
			if (context.activeSource() !== "rpc") return;
			const ttlMs = context.config.rpc?.ttlMs ?? DEFAULT_RPC_TTL_MS;
			if (Date.now() - lastLoadedAtMs < ttlMs) return;
			debugRise("cache", "exchange.rpc.refresh:schedule", {
				reason: "ttlRefresh",
				ttlMs
			});
			refresh("ttlRefresh");
		}
	};
};

//#endregion
//#region src/exchange-cache/metadata.ts
var PhoenixExchangeMetadataImpl = class {
	listeners = /* @__PURE__ */ new Set();
	pdaClient;
	priority;
	sourceState;
	cacheStore = createPhoenixExchangeCacheStore();
	readyPromise;
	apiSource;
	rpcSource;
	readySettled = false;
	currentHealth = "cold";
	closed = false;
	started = false;
	readyResolve;
	readyReject;
	constructor(config) {
		this.config = config;
		this.pdaClient = this.config.pda ?? createPhoenixPdaClient();
		this.priority = this.config.priority ?? "api";
		this.sourceState = {
			active: "none",
			priority: this.priority,
			fallbackAvailable: this.config.rpc?.enabled !== false && !!this.config.rpc?.url
		};
		this.readyPromise = new Promise((resolve, reject) => {
			this.readyResolve = resolve;
			this.readyReject = reject;
		});
		const sourceContext = this.createSourceContext();
		this.apiSource = createApiSource(sourceContext);
		this.rpcSource = createRpcSource(sourceContext);
		this.cacheStore.setHealth(this.currentHealth);
		this.cacheStore.setSource(this.sourceState);
		this.cacheStore.onEvent((event) => this.emit(event));
	}
	get store() {
		return this.cacheStore.store;
	}
	ready() {
		this.ensureStarted();
		return this.readyPromise;
	}
	health() {
		this.ensureStarted();
		return this.currentHealth;
	}
	source() {
		this.ensureStarted();
		return { ...this.sourceState };
	}
	snapshot() {
		this.ensureStarted();
		const snapshot = this.cacheStore.store.getState().snapshot;
		if (!snapshot) throw new Error("Exchange metadata is not ready yet. Await client.exchange.ready() first.");
		this.rpcSource.maybeScheduleTtlRefresh();
		return snapshot;
	}
	market(symbol) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.market(symbol);
	}
	marketByAssetId(assetId) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.marketByAssetId(assetId);
	}
	marketByPubkey(pubkey) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.marketByPubkey(pubkey);
	}
	marketMetadata(symbol) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.marketMetadata(symbol);
	}
	marketMetadataByAssetId(assetId) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.marketMetadataByAssetId(assetId);
	}
	marketMetadataByPubkey(pubkey) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.marketMetadataByPubkey(pubkey);
	}
	instructionContext(symbol) {
		this.ensureStarted();
		this.rpcSource.maybeScheduleTtlRefresh();
		return this.cacheStore.instructionContext(symbol);
	}
	subscribe(listener) {
		this.ensureStarted();
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	onEvent(listener) {
		return this.subscribe(listener);
	}
	close() {
		if (this.closed) return;
		this.closed = true;
		debugRise("cache", "exchange.close", {
			health: this.currentHealth,
			source: this.sourceState.active
		});
		this.apiSource.close();
		this.transitionHealth("closed", "closed");
		this.listeners.clear();
	}
	emit(event) {
		for (const listener of this.listeners) listener(event);
	}
	transitionHealth(current, reason) {
		if (this.currentHealth === current) return;
		const previous = this.currentHealth;
		this.currentHealth = current;
		this.cacheStore.setHealth(current);
		this.emit({
			type: "healthChanged",
			previous,
			current,
			reason
		});
		debugRise("cache", "exchange.health", {
			previous,
			current,
			reason
		});
	}
	canUseApi() {
		return this.config.api?.enabled !== false && this.config.api?.api !== void 0;
	}
	canUseRpc() {
		return this.config.rpc?.enabled !== false && !!this.config.rpc?.url;
	}
	setSource(active) {
		const previous = this.sourceState.active;
		if (previous === active) return;
		this.sourceState.active = active;
		this.cacheStore.setSource(this.sourceState);
		this.emit({
			type: "sourceChanged",
			previous,
			current: active
		});
		debugRise("cache", "exchange.source", {
			previous,
			current: active
		});
	}
	markSourceSynced() {
		this.sourceState.lastSyncAt = Date.now();
		this.cacheStore.setSource(this.sourceState);
	}
	settleReady(snapshot) {
		if (this.readySettled) return;
		this.readySettled = true;
		debugRise("cache", "exchange.ready:resolved", {
			health: this.currentHealth,
			source: this.sourceState.active,
			slot: snapshot.slot.toString(),
			slotIndex: snapshot.slotIndex,
			marketCount: snapshot.markets.length
		});
		this.readyResolve(snapshot);
	}
	failReady(error) {
		if (this.readySettled) return;
		this.readySettled = true;
		debugRise("cache", "exchange.ready:error", {
			health: this.currentHealth,
			source: this.sourceState.active,
			...summarizeDebugError(error)
		});
		this.readyReject(error);
	}
	installSnapshot({ snapshot, source, active }) {
		emitExchangeDiffEvents({
			current: this.cacheStore.store.getState().snapshot,
			next: snapshot,
			emit: (event) => this.emit(event)
		});
		this.cacheStore.applySnapshot(snapshot, source);
		this.setSource(active);
		this.markSourceSynced();
		this.settleReady(this.cacheStore.snapshot());
		debugRise("cache", "exchange.snapshot", {
			source,
			active,
			slot: snapshot.slot.toString(),
			slotIndex: snapshot.slotIndex,
			marketCount: snapshot.markets.length
		});
	}
	async start() {
		if (this.priority === "rpc") {
			await this.startRpcThenApi();
			return;
		}
		await this.startApiThenRpc();
	}
	ensureStarted() {
		if (this.started || this.closed) return;
		this.started = true;
		debugRise("cache", "exchange.start", {
			priority: this.priority,
			canUseApi: this.canUseApi(),
			canUseRpc: this.canUseRpc()
		});
		this.start().catch((error) => {
			debugRise("cache", "exchange.start:error", { ...summarizeDebugError(error) });
			this.failReady(error);
			this.config.onBackgroundError?.(error);
		});
	}
	async startApiThenRpc() {
		try {
			debugRise("cache", "exchange.strategy", { strategy: "api-then-rpc" });
			if (await this.apiSource.start() === "fallbackToRpc") {
				debugRise("cache", "exchange.fallback", {
					from: "api",
					to: "rpc"
				});
				await this.rpcSource.start("rpcBootstrap");
			}
		} catch (error) {
			this.transitionHealth("recovering", "apiUnavailable");
			if (this.canUseRpc()) {
				debugRise("cache", "exchange.fallback", {
					from: "api",
					to: "rpc",
					reason: "apiUnavailable"
				});
				await this.rpcSource.start("rpcBootstrap");
				return;
			}
			this.config.onBackgroundError?.(error);
			throw error;
		}
	}
	async startRpcThenApi() {
		try {
			debugRise("cache", "exchange.strategy", { strategy: "rpc-then-api" });
			await this.rpcSource.start("rpcBootstrap");
		} catch (error) {
			this.transitionHealth("recovering", "rpcUnavailable");
			if (this.canUseApi()) {
				debugRise("cache", "exchange.fallback", {
					from: "rpc",
					to: "api",
					reason: "rpcUnavailable"
				});
				if (await this.apiSource.start() === "fallbackToRpc" && this.canUseRpc()) {
					debugRise("cache", "exchange.fallback", {
						from: "api",
						to: "rpc",
						reason: "apiStreamFallback"
					});
					await this.rpcSource.start("rpcBootstrap");
				}
				return;
			}
			this.config.onBackgroundError?.(error);
			throw error;
		}
	}
	createSourceContext() {
		return {
			cacheStore: this.cacheStore,
			config: this.config,
			pdaClient: this.pdaClient,
			isClosed: () => this.closed,
			canUseApi: () => this.canUseApi(),
			canUseRpc: () => this.canUseRpc(),
			activeSource: () => this.sourceState.active,
			installSnapshot: (params) => this.installSnapshot(params),
			markSourceSynced: () => this.markSourceSynced(),
			transitionHealth: (current, reason) => this.transitionHealth(current, reason),
			onBackgroundError: (error) => this.config.onBackgroundError?.(error)
		};
	}
};
const createPhoenixExchangeMetadata = (config) => new PhoenixExchangeMetadataImpl(config);

//#endregion
//#region src/exchange-cache/projectedMarket.ts
const QUOTE_LOTS_DECIMALS = 6;
const FEE_MICRO_MULTIPLIER$1 = 1e6;
const projectedMarketCache = /* @__PURE__ */ new WeakMap();
const projectedMarketsBySymbolCache = /* @__PURE__ */ new WeakMap();
const normalizePriceDecimalsForDisplay$1 = (decimals) => {
	const normalized = Math.max(0, Math.trunc(decimals));
	return normalized === 1 ? 2 : normalized;
};
const getDecimalPlacesFromLotTickSize = ({ baseLotsDecimals, quoteLotsDecimals, tickSizeInQuoteLotsPerBaseLot }) => {
	const decimalShift = Math.max(0, quoteLotsDecimals - baseLotsDecimals);
	let normalizedTickSize = Math.abs(tickSizeInQuoteLotsPerBaseLot);
	let trailingZeroCount = 0;
	while (normalizedTickSize !== 0 && normalizedTickSize % 10 === 0) {
		normalizedTickSize /= 10;
		trailingZeroCount += 1;
	}
	return normalizePriceDecimalsForDisplay$1(Math.max(0, decimalShift - trailingZeroCount));
};
const convertTickSizeToDecimalUnits = ({ baseLotsDecimals, quoteLotsDecimals, tickSizeInQuoteLotsPerBaseLot }) => tickSizeInQuoteLotsPerBaseLot * Math.pow(10, baseLotsDecimals - quoteLotsDecimals);
const toMarketFees = (market) => ({
	takerFeeMicro: Math.round(market.takerFee * FEE_MICRO_MULTIPLIER$1),
	makerFeeMicro: Math.round(market.makerFee * FEE_MICRO_MULTIPLIER$1)
});
const toLeverageTiers = (market) => market.leverageTiers.map((tier) => ({
	maxLeverage: tier.maxLeverage,
	maxSizeBaseLots: Number(tier.maxSizeBaseLots),
	limitOrderRiskFactor: tier.limitOrderRiskFactor
}));
const toUnits = (market) => ({
	baseLotsDecimals: market.baseLotsDecimals,
	tickSizeInQuoteLotsPerBaseLot: market.tickSize
});
const riskFactorPercentToBps = (value) => {
	if (!Number.isFinite(value)) return 0;
	return Math.round(value * 100);
};
const toRiskFactors = (market) => ({
	maintenance: market.riskFactors.maintenanceBps ?? riskFactorPercentToBps(market.riskFactors.maintenance),
	backstop: market.riskFactors.backstopBps ?? riskFactorPercentToBps(market.riskFactors.backstop),
	highRisk: market.riskFactors.highRiskBps ?? riskFactorPercentToBps(market.riskFactors.highRisk),
	upnl: market.riskFactors.upnlBps ?? riskFactorPercentToBps(market.riskFactors.upnl),
	upnlForWithdrawals: market.riskFactors.upnlForWithdrawalsBps ?? riskFactorPercentToBps(market.riskFactors.upnlForWithdrawals),
	cancelOrder: market.riskFactors.cancelOrderBps ?? riskFactorPercentToBps(market.riskFactors.cancelOrder)
});
const projectPhoenixMarket = (market) => {
	const cached = projectedMarketCache.get(market);
	if (cached) return cached;
	const units = toUnits(market);
	const projected = {
		symbol: symbol(market.symbol),
		assetId: market.assetId,
		marketStatus: market.marketStatus,
		marketPubkey: market.marketPubkey,
		splinePubkey: market.splinePubkey,
		commodityMetadata: market.commodityMetadata ?? null,
		units,
		fees: toMarketFees(market),
		leverageTiers: toLeverageTiers(market),
		riskFactors: toRiskFactors(market),
		isolatedOnly: market.isolatedOnly,
		priceDecimals: getDecimalPlacesFromLotTickSize({
			baseLotsDecimals: units.baseLotsDecimals,
			quoteLotsDecimals: QUOTE_LOTS_DECIMALS,
			tickSizeInQuoteLotsPerBaseLot: units.tickSizeInQuoteLotsPerBaseLot
		}),
		tickSize: convertTickSizeToDecimalUnits({
			baseLotsDecimals: units.baseLotsDecimals,
			quoteLotsDecimals: QUOTE_LOTS_DECIMALS,
			tickSizeInQuoteLotsPerBaseLot: units.tickSizeInQuoteLotsPerBaseLot
		})
	};
	projectedMarketCache.set(market, projected);
	return projected;
};
const projectPhoenixMarketsBySymbol = (marketsBySymbol) => {
	const cacheKey = marketsBySymbol;
	const cached = projectedMarketsBySymbolCache.get(cacheKey);
	if (cached) return cached;
	const projected = {};
	for (const [marketSymbol, market] of Object.entries(marketsBySymbol)) projected[marketSymbol] = projectPhoenixMarket(market);
	projectedMarketsBySymbolCache.set(cacheKey, projected);
	return projected;
};

//#endregion
//#region src/exchange-cache/selectors.ts
const DEFAULT_QUOTE_DECIMALS = 6;
const FEE_MICRO_MULTIPLIER = 1e6;
const normalizePriceDecimalsForDisplay = (decimals) => {
	const normalized = Math.max(0, decimals);
	return normalized === 1 ? 2 : normalized;
};
const normalizeSymbol$4 = (symbol) => symbol.trim().toUpperCase();
const normalizeSelectedSymbol$1 = (symbol) => symbol ? normalizeSymbol$4(symbol) : null;
const getPriceDecimalsFromLotTickSize = (params) => {
	const decimalShift = Math.max(0, params.quoteDecimals - params.baseLotsDecimals);
	let normalizedTickSize = Math.abs(params.tickSizeInQuoteLotsPerBaseLot);
	let trailingZeroCount = 0;
	while (normalizedTickSize !== 0 && normalizedTickSize % 10 === 0) {
		normalizedTickSize /= 10;
		trailingZeroCount += 1;
	}
	return normalizePriceDecimalsForDisplay(Math.max(0, decimalShift - trailingZeroCount));
};
const getDisplayTickSize = (params) => {
	const tickSize = 10 ** params.baseLotsDecimals / 10 ** params.quoteDecimals * params.tickSizeInQuoteLotsPerBaseLot;
	const decimals = getPriceDecimalsFromLotTickSize(params);
	return Number(tickSize.toFixed(decimals));
};
const projectedMarketStateCache = /* @__PURE__ */ new WeakMap();
const projectPhoenixExchangeMarketState = (state, symbol) => {
	const normalizedSymbol = normalizeSelectedSymbol$1(symbol);
	const cachedBySymbol = projectedMarketStateCache.get(state);
	const cached = cachedBySymbol?.get(normalizedSymbol);
	if (cached) return cached;
	const projected = {
		symbol: normalizedSymbol,
		market: normalizedSymbol ? state.marketsBySymbol[normalizedSymbol] ?? null : null,
		metadata: normalizedSymbol ? state.marketMetadataBySymbol[normalizedSymbol] ?? null : null,
		status: normalizedSymbol ? state.marketStatusBySymbol[normalizedSymbol] ?? null : null,
		latestChange: normalizedSymbol ? state.latestChangeBySymbol[normalizedSymbol] ?? null : null,
		health: state.health,
		source: state.source,
		lastUpdatedMs: state.lastUpdatedMs
	};
	const nextCache = cachedBySymbol ?? /* @__PURE__ */ new Map();
	nextCache.set(normalizedSymbol, projected);
	if (!cachedBySymbol) projectedMarketStateCache.set(state, nextCache);
	return projected;
};
const selectPhoenixExchangeMarket = (symbol) => (state) => state.marketsBySymbol[normalizeSymbol$4(symbol)] ?? null;
const selectPhoenixExchangeMarketStatus = (symbol) => (state) => state.marketStatusBySymbol[normalizeSymbol$4(symbol)] ?? null;
const selectPhoenixExchangeMarketMetadata = (symbol) => (state) => state.marketMetadataBySymbol[normalizeSymbol$4(symbol)] ?? null;
const selectPhoenixExchangeMarketChange = (symbol) => (state) => state.latestChangeBySymbol[normalizeSymbol$4(symbol)] ?? null;
const selectPhoenixExchangeMarketState = (symbol) => (state) => projectPhoenixExchangeMarketState(state, symbol);
const selectExchangeMarket = (symbol) => (state) => selectPhoenixExchangeMarket(symbol)(state) ?? void 0;
const selectExchangeMarketStatus = (symbol) => (state) => selectPhoenixExchangeMarketStatus(symbol)(state) ?? void 0;
const selectExchangeMarketMetadata = (symbol) => (state) => selectPhoenixExchangeMarketMetadata(symbol)(state) ?? void 0;
const projectExchangeMarket = (market, options = {}) => {
	const quoteDecimals = options.quoteDecimals ?? DEFAULT_QUOTE_DECIMALS;
	return {
		market,
		units: {
			tickSizeInQuoteLotsPerBaseLot: market.tickSize,
			baseLotsDecimals: market.baseLotsDecimals,
			quoteDecimals,
			tickSize: getDisplayTickSize({
				baseLotsDecimals: market.baseLotsDecimals,
				quoteDecimals,
				tickSizeInQuoteLotsPerBaseLot: market.tickSize
			})
		},
		fees: {
			takerFeeRate: market.takerFee,
			makerFeeRate: market.makerFee,
			takerFeeMicro: Math.round(market.takerFee * FEE_MICRO_MULTIPLIER),
			makerFeeMicro: Math.round(market.makerFee * FEE_MICRO_MULTIPLIER)
		},
		display: { priceDecimals: getPriceDecimalsFromLotTickSize({
			baseLotsDecimals: market.baseLotsDecimals,
			quoteDecimals,
			tickSizeInQuoteLotsPerBaseLot: market.tickSize
		}) }
	};
};
const createPhoenixExchangeMarketSelection = (exchange, initialSymbol = null) => {
	let currentSymbol = normalizeSelectedSymbol$1(initialSymbol);
	let closed = false;
	const projectCurrentState = () => projectPhoenixExchangeMarketState(exchange.store.getState(), currentSymbol);
	const store = createStore(() => projectCurrentState());
	const unsubscribe = exchange.store.subscribe((state) => {
		if (closed) return;
		store.setState(projectPhoenixExchangeMarketState(state, currentSymbol));
	});
	return {
		store,
		symbol: () => currentSymbol,
		market: () => store.getState().market,
		set: (symbol) => {
			if (closed) throw new Error("Phoenix exchange market selection is closed");
			currentSymbol = normalizeSelectedSymbol$1(symbol);
			const nextState = projectCurrentState();
			store.setState(nextState);
			return nextState.market;
		},
		clear: () => {
			if (closed) return;
			currentSymbol = null;
			store.setState(projectCurrentState());
		},
		ready: async () => {
			await exchange.ready();
			if (closed) return null;
			const nextState = projectCurrentState();
			store.setState(nextState);
			return nextState.market;
		},
		close: () => {
			if (closed) return;
			closed = true;
			unsubscribe();
		}
	};
};

//#endregion
//#region src/internal/_keyedResourceManager.ts
const createResourceRegistry = () => {
	const resources = /* @__PURE__ */ new Map();
	return {
		getOrCreate: (key, create) => {
			const existing = resources.get(key);
			if (existing) return existing;
			const resource = create();
			resources.set(key, resource);
			return resource;
		},
		peek: (key) => resources.get(key),
		delete: (key) => {
			const resource = resources.get(key);
			if (!resource) return;
			resources.delete(key);
			return resource;
		},
		values: () => resources.values(),
		clear: () => {
			resources.clear();
		}
	};
};

//#endregion
//#region src/internal/_resourceRuntime.ts
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const createLifecycle = (options = {}) => {
	let closed = false;
	let retainCount = 0;
	let pinned = false;
	const hasDemand = () => !closed && (pinned || retainCount > 0);
	const updateDemand = (wasDemand) => {
		const nextDemand = hasDemand();
		if (wasDemand === nextDemand) return;
		if (nextDemand) {
			options.onDemandStart?.();
			return;
		}
		options.onDemandStop?.();
	};
	return {
		retain: () => {
			if (closed) throw new Error("Resource is closed");
			const wasDemand = hasDemand();
			retainCount += 1;
			updateDemand(wasDemand);
			let released = false;
			return () => {
				if (released || closed) return;
				released = true;
				const previousDemand = hasDemand();
				retainCount = Math.max(0, retainCount - 1);
				updateDemand(previousDemand);
			};
		},
		pin: () => {
			if (closed) throw new Error("Resource is closed");
			const wasDemand = hasDemand();
			pinned = true;
			updateDemand(wasDemand);
		},
		close: () => {
			if (closed) return false;
			const hadDemand = hasDemand();
			closed = true;
			retainCount = 0;
			pinned = false;
			if (hadDemand) options.onDemandStop?.();
			return true;
		},
		isClosed: () => closed,
		hasDemand,
		retainCount: () => retainCount
	};
};
const normalizeBackgroundError = (error, fallbackMessage) => error instanceof Error ? error : new Error(fallbackMessage);
const runRetryLoop = async (params) => {
	while (params.shouldContinue()) {
		const controller = new AbortController();
		params.onController?.(controller);
		try {
			for await (const message of params.stream(controller.signal)) {
				if (controller.signal.aborted || !params.shouldContinue()) break;
				await params.onMessage(message);
			}
			if (controller.signal.aborted || !params.shouldContinue()) break;
			await params.onDisconnect?.();
		} catch (error) {
			if (controller.signal.aborted || !params.shouldContinue()) break;
			await params.onError?.(error);
		} finally {
			params.onController?.(null);
			controller.abort();
		}
		if (!params.shouldContinue()) break;
		await delay(Math.max(1, params.backoffMs));
		if (!params.shouldContinue()) break;
		await params.afterBackoff?.();
	}
};

//#endregion
//#region src/market-data/manager.ts
const DEFAULT_RESYNC_BACKOFF_MS$2 = 1e3;
const MAX_RECENT_CHANGES = 40;
const EMPTY_SYMBOLS = [];
const EMPTY_MARKETS_BY_SYMBOL = {};
const EMPTY_RECENT_CHANGES = [];
const RESOURCE_KEY_PREFIX = "marketData:";
const normalizeSymbol$3 = (symbol) => symbol.trim().toUpperCase();
const sortSymbols = (symbols) => Array.from(symbols).sort((left, right) => left.localeCompare(right));
const sameStringArray$1 = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);
const EMPTY_STATUS = {
	health: "cold",
	isConnected: false,
	isLoading: false,
	error: null
};
const createEmptyRow = (symbol) => ({
	symbol,
	timestamp: null,
	mid: null,
	markPrice: null,
	oraclePrice: null,
	openInterest: null,
	currentFundingRate: null,
	eightHourFundingRate: null,
	annualizedFundingRate: null,
	prevDayMarkPrice: null,
	dayVolumeUsd: null,
	dayVolumeBase: null,
	priceChange24h: null,
	priceChange24hPercent: null,
	lastMidSlot: null,
	lastMidSlotIndex: null,
	lastMarkPriceSlot: null,
	lastMarkPriceSlotIndex: null,
	lastUpdatedMs: null
});
const preserveRowReference = (previous, next) => {
	if (!previous) return next;
	if (previous.symbol === next.symbol && previous.timestamp === next.timestamp && previous.mid === next.mid && previous.markPrice === next.markPrice && previous.oraclePrice === next.oraclePrice && previous.openInterest === next.openInterest && previous.currentFundingRate === next.currentFundingRate && previous.eightHourFundingRate === next.eightHourFundingRate && previous.annualizedFundingRate === next.annualizedFundingRate && previous.prevDayMarkPrice === next.prevDayMarkPrice && previous.dayVolumeUsd === next.dayVolumeUsd && previous.dayVolumeBase === next.dayVolumeBase && previous.priceChange24h === next.priceChange24h && previous.priceChange24hPercent === next.priceChange24hPercent && previous.lastMidSlot === next.lastMidSlot && previous.lastMidSlotIndex === next.lastMidSlotIndex && previous.lastMarkPriceSlot === next.lastMarkPriceSlot && previous.lastMarkPriceSlotIndex === next.lastMarkPriceSlotIndex && previous.lastUpdatedMs === next.lastUpdatedMs) return previous;
	return next;
};
const createInitialState = () => ({
	status: EMPTY_STATUS,
	symbols: EMPTY_SYMBOLS,
	marketsBySymbol: EMPTY_MARKETS_BY_SYMBOL,
	latestChange: null,
	recentChanges: EMPTY_RECENT_CHANGES
});
const createResourceKey = (symbol) => `${RESOURCE_KEY_PREFIX}${normalizeSymbol$3(symbol)}`;
const createResourceState = (symbol, state) => ({
	key: createResourceKey(symbol),
	symbol,
	status: state.status,
	row: state.marketsBySymbol[symbol]
});
var PhoenixMarketDataResourceImpl = class {
	key;
	symbol;
	store;
	parentUnsubscribe = null;
	parentRelease = null;
	lifecycle = createLifecycle({
		onDemandStart: () => {
			if (!this.parentRelease) this.parentRelease = this.parent.retain();
		},
		onDemandStop: () => {
			this.parentRelease?.();
			this.parentRelease = null;
		}
	});
	constructor(symbol, parent, disposeFromManager) {
		this.parent = parent;
		this.disposeFromManager = disposeFromManager;
		this.symbol = normalizeSymbol$3(symbol);
		this.key = createResourceKey(this.symbol);
		this.store = createStore(() => createResourceState(this.symbol, this.parent.snapshot()));
		this.parentUnsubscribe = this.parent.store.subscribe((state) => {
			const next = createResourceState(this.symbol, state);
			this.store.setState((previous) => {
				if (previous.status === next.status && previous.row === next.row) return previous;
				return next;
			});
		});
	}
	retain() {
		if (this.lifecycle.isClosed()) throw new Error("Market data resource is closed");
		return this.lifecycle.retain();
	}
	async ready() {
		this.lifecycle.pin();
		await this.parent.ready();
		return this.snapshot();
	}
	status() {
		return this.store.getState().status;
	}
	snapshot() {
		return this.store.getState().row;
	}
	reconnect() {
		this.parent.reconnect();
	}
	subscribe(listener) {
		return this.store.subscribe(listener);
	}
	close() {
		if (!this.lifecycle.close()) return;
		this.store.setState((state) => ({
			...state,
			status: {
				health: "closed",
				isConnected: false,
				isLoading: false,
				error: null
			}
		}));
		this.parentUnsubscribe?.();
		this.parentUnsubscribe = null;
		this.disposeFromManager();
	}
};
var PhoenixMarketDataImpl = class {
	store = createStore(createInitialState);
	resources = createResourceRegistry();
	active = false;
	startPromise = null;
	allMidsTask = null;
	allMidsAbort = null;
	marketStatsTask = null;
	marketStatsAbort = null;
	markPriceTasks = /* @__PURE__ */ new Map();
	markPriceAborts = /* @__PURE__ */ new Map();
	exchangeUnsubscribe = null;
	exchangeSymbols = EMPTY_SYMBOLS;
	streamConnections = {
		allMids: false,
		marketStats: false,
		markPrices: /* @__PURE__ */ new Set()
	};
	lifecycle = createLifecycle({
		onDemandStart: () => {
			this.ensureActive();
		},
		onDemandStop: () => {
			this.stopStreams();
		}
	});
	constructor(config) {
		this.config = config;
	}
	retain() {
		if (this.lifecycle.isClosed()) throw new Error("Market data store is closed");
		return this.lifecycle.retain();
	}
	async ready() {
		this.lifecycle.pin();
		await this.ensureStarted();
		return this.store.getState();
	}
	status() {
		return this.store.getState().status;
	}
	snapshot() {
		return this.store.getState();
	}
	market(symbol) {
		return this.store.getState().marketsBySymbol[normalizeSymbol$3(symbol)];
	}
	resource(symbol) {
		if (this.lifecycle.isClosed()) throw new Error("Market data store is closed");
		const normalized = normalizeSymbol$3(symbol);
		if (!normalized) throw new Error("Market data resource symbol is required");
		const key = createResourceKey(normalized);
		return this.resources.getOrCreate(key, () => new PhoenixMarketDataResourceImpl(normalized, this, () => {
			this.resources.delete(key);
		}));
	}
	reconnect() {
		if (this.lifecycle.isClosed()) return;
		this.stopStreams();
		this.ensureActive();
	}
	close() {
		if (!this.lifecycle.close()) return;
		for (const resource of Array.from(this.resources.values())) resource.close();
		this.exchangeUnsubscribe?.();
		this.exchangeUnsubscribe = null;
		this.setStatus({
			health: "closed",
			isConnected: false,
			isLoading: false,
			error: null
		});
	}
	async ensureStarted() {
		if (this.startPromise) return this.startPromise;
		this.startPromise = (async () => {
			const exchange = this.config.exchange;
			if (!exchange || this.lifecycle.isClosed()) return;
			try {
				await exchange.ready();
			} catch (error) {
				this.handleBackgroundError(error);
			}
			if (this.lifecycle.isClosed()) return;
			const syncExchangeSymbols = () => {
				const symbols = exchange.store.getState().marketSymbols;
				this.exchangeSymbols = symbols;
				this.ensureRowsForSymbols(symbols);
				if (this.active) this.syncMarkPriceSubscriptions();
			};
			syncExchangeSymbols();
			this.exchangeUnsubscribe = exchange.store.subscribe((next, previous) => {
				if (next.marketSymbols !== previous.marketSymbols) syncExchangeSymbols();
			});
		})();
		return this.startPromise;
	}
	ensureActive() {
		if (this.lifecycle.isClosed() || this.active) return;
		this.active = true;
		this.ensureStarted();
		if (this.config.allMids || this.config.marketStats || this.config.markPrice) this.setStatus({
			...this.store.getState().status,
			health: "recovering",
			isConnected: false,
			isLoading: true,
			error: null
		});
		this.startAllMidsLoop();
		this.startMarketStatsLoop();
		this.syncMarkPriceSubscriptions();
	}
	stopStreams() {
		this.active = false;
		this.allMidsAbort?.abort();
		this.allMidsAbort = null;
		this.marketStatsAbort?.abort();
		this.marketStatsAbort = null;
		for (const controller of this.markPriceAborts.values()) controller.abort();
		this.markPriceAborts.clear();
		this.markPriceTasks.clear();
		this.allMidsTask = null;
		this.marketStatsTask = null;
		this.streamConnections = {
			allMids: false,
			marketStats: false,
			markPrices: /* @__PURE__ */ new Set()
		};
		if (!this.lifecycle.isClosed()) this.setStatus({
			...this.store.getState().status,
			health: "cold",
			isConnected: false,
			isLoading: false,
			error: null
		});
	}
	setStatus(next) {
		this.store.setState((state) => {
			if (state.status.health === next.health && state.status.isConnected === next.isConnected && state.status.isLoading === next.isLoading && state.status.error === next.error) return state;
			return {
				...state,
				status: next
			};
		});
	}
	updateConnectivity(error = null) {
		if (this.lifecycle.isClosed()) return;
		const isConnected = this.streamConnections.allMids || this.streamConnections.marketStats || this.streamConnections.markPrices.size > 0;
		const hasStreams = this.config.allMids !== void 0 || this.config.marketStats !== void 0 || this.config.markPrice !== void 0;
		this.setStatus({
			health: this.active && hasStreams ? isConnected ? "live" : "recovering" : "cold",
			isConnected,
			isLoading: this.active && hasStreams && !isConnected,
			error
		});
	}
	ensureRowsForSymbols(symbols) {
		const normalizedSymbols = sortSymbols(symbols.map((symbol) => normalizeSymbol$3(symbol)).filter(Boolean));
		this.store.setState((state) => {
			const marketsBySymbol = { ...state.marketsBySymbol };
			let changed = false;
			for (const symbol of normalizedSymbols) {
				if (marketsBySymbol[symbol]) continue;
				marketsBySymbol[symbol] = createEmptyRow(symbol);
				changed = true;
			}
			const nextSymbols = normalizedSymbols.length > 0 ? normalizedSymbols : state.symbols;
			if (!changed && sameStringArray$1(state.symbols, nextSymbols)) return state;
			return {
				...state,
				symbols: nextSymbols,
				marketsBySymbol: changed ? marketsBySymbol : state.marketsBySymbol
			};
		});
	}
	upsertRow(symbol, buildNext) {
		const normalized = normalizeSymbol$3(symbol);
		if (!normalized) return;
		this.store.setState((state) => {
			const previous = state.marketsBySymbol[normalized] ?? createEmptyRow(normalized);
			const { row: nextRow, change } = buildNext(previous);
			const stableRow = preserveRowReference(previous, nextRow);
			const hadSymbol = state.marketsBySymbol[normalized] !== void 0;
			const symbols = hadSymbol ? state.symbols : sortSymbols([...state.symbols, normalized]);
			if (hadSymbol && stableRow === previous && change === null && symbols === state.symbols) return state;
			const marketsBySymbol = hadSymbol && stableRow === previous ? state.marketsBySymbol : {
				...state.marketsBySymbol,
				[normalized]: stableRow
			};
			const recentChanges = change === null ? state.recentChanges : [...state.recentChanges.slice(-(MAX_RECENT_CHANGES - 1)), change];
			return {
				...state,
				symbols,
				marketsBySymbol,
				latestChange: change ?? state.latestChange,
				recentChanges
			};
		});
		if (this.active && this.config.markPrice) this.ensureMarkPriceLoop(normalized);
	}
	startAllMidsLoop() {
		if (!this.active || !this.config.allMids || this.allMidsTask) return;
		this.allMidsTask = (async () => {
			await runRetryLoop({
				shouldContinue: () => this.active && !this.lifecycle.isClosed(),
				backoffMs: this.config.resyncBackoffMs ?? DEFAULT_RESYNC_BACKOFF_MS$2,
				onController: (controller) => {
					this.allMidsAbort = controller;
				},
				stream: (signal) => this.config.allMids(signal),
				onMessage: (update) => {
					this.streamConnections.allMids = true;
					this.updateConnectivity(null);
					this.applyAllMids(update);
				},
				onDisconnect: () => {
					this.streamConnections.allMids = false;
					this.updateConnectivity(null);
				},
				onError: (error) => {
					this.streamConnections.allMids = false;
					this.updateConnectivity(normalizeBackgroundError(error, "all mids stream failed"));
					this.handleBackgroundError(error);
				}
			});
		})().finally(() => {
			this.streamConnections.allMids = false;
			this.updateConnectivity(null);
			this.allMidsTask = null;
			this.allMidsAbort = null;
		});
	}
	startMarketStatsLoop() {
		if (!this.active || !this.config.marketStats || this.marketStatsTask) return;
		this.marketStatsTask = (async () => {
			await runRetryLoop({
				shouldContinue: () => this.active && !this.lifecycle.isClosed(),
				backoffMs: this.config.resyncBackoffMs ?? DEFAULT_RESYNC_BACKOFF_MS$2,
				onController: (controller) => {
					this.marketStatsAbort = controller;
				},
				stream: (signal) => this.config.marketStats(void 0, signal),
				onMessage: (update) => {
					this.streamConnections.marketStats = true;
					this.updateConnectivity(null);
					this.applyMarketStats(update);
				},
				onDisconnect: () => {
					this.streamConnections.marketStats = false;
					this.updateConnectivity(null);
				},
				onError: (error) => {
					this.streamConnections.marketStats = false;
					this.updateConnectivity(normalizeBackgroundError(error, "market stats stream failed"));
					this.handleBackgroundError(error);
				}
			});
		})().finally(() => {
			this.streamConnections.marketStats = false;
			this.updateConnectivity(null);
			this.marketStatsTask = null;
			this.marketStatsAbort = null;
		});
	}
	syncMarkPriceSubscriptions() {
		if (!this.active || !this.config.markPrice) return;
		const symbols = this.store.getState().symbols;
		for (const symbol of symbols) this.ensureMarkPriceLoop(symbol);
	}
	ensureMarkPriceLoop(symbol) {
		const normalized = normalizeSymbol$3(symbol);
		if (!this.active || !this.config.markPrice || !normalized || this.markPriceTasks.has(normalized)) return;
		const task = (async () => {
			await runRetryLoop({
				shouldContinue: () => this.active && !this.lifecycle.isClosed(),
				backoffMs: this.config.resyncBackoffMs ?? DEFAULT_RESYNC_BACKOFF_MS$2,
				onController: (controller) => {
					if (controller) this.markPriceAborts.set(normalized, controller);
					else this.markPriceAborts.delete(normalized);
				},
				stream: (signal) => this.config.markPrice(normalized, signal),
				onMessage: (update) => {
					this.streamConnections.markPrices.add(normalized);
					this.updateConnectivity(null);
					this.applyMarkPrice(update);
				},
				onDisconnect: () => {
					this.streamConnections.markPrices.delete(normalized);
					this.updateConnectivity(null);
				},
				onError: (error) => {
					this.streamConnections.markPrices.delete(normalized);
					this.updateConnectivity(normalizeBackgroundError(error, "mark price stream failed"));
					this.handleBackgroundError(error);
				}
			});
		})().finally(() => {
			this.streamConnections.markPrices.delete(normalized);
			this.updateConnectivity(null);
			this.markPriceTasks.delete(normalized);
			this.markPriceAborts.delete(normalized);
		});
		this.markPriceTasks.set(normalized, task);
	}
	applyAllMids(update) {
		const midsBySymbol = /* @__PURE__ */ new Map();
		for (const [symbol, mid] of Object.entries(update.mids)) {
			const normalized = normalizeSymbol$3(symbol);
			if (!normalized) continue;
			midsBySymbol.set(normalized, mid);
		}
		const symbols = sortSymbols(midsBySymbol.keys());
		if (symbols.length === 0) return;
		this.ensureRowsForSymbols(sortSymbols(new Set([...this.exchangeSymbols, ...symbols])));
		const receivedAtMs = Date.now();
		const changedSymbols = [];
		this.store.setState((state) => {
			const marketsBySymbol = { ...state.marketsBySymbol };
			let changed = false;
			for (const symbol of symbols) {
				const previous = marketsBySymbol[symbol] ?? createEmptyRow(symbol);
				const next = preserveRowReference(previous, {
					...previous,
					mid: midsBySymbol.get(symbol) ?? previous.mid,
					lastMidSlot: update.slot,
					lastMidSlotIndex: update.slotIndex,
					lastUpdatedMs: receivedAtMs
				});
				if (next === previous) continue;
				marketsBySymbol[symbol] = next;
				changedSymbols.push(symbol);
				changed = true;
			}
			if (!changed) return state;
			const latestChange = {
				receivedAtMs,
				source: "allMids",
				raw: update,
				symbol: changedSymbols.length === 1 ? changedSymbols[0] : null,
				slot: update.slot,
				slotIndex: update.slotIndex,
				changedFields: ["mid"],
				symbolCount: changedSymbols.length,
				markPrice: null,
				previousMarkPrice: null,
				markPriceDelta: null,
				oraclePrice: null,
				previousOraclePrice: null,
				oraclePriceDelta: null,
				openInterest: null,
				previousOpenInterest: null,
				openInterestDelta: null,
				currentFundingRate: null,
				previousFundingRate: null,
				fundingRateDelta: null,
				dayVolumeUsd: null,
				previousDayVolumeUsd: null,
				dayVolumeUsdDelta: null,
				mid: changedSymbols.length === 1 ? marketsBySymbol[changedSymbols[0]]?.mid ?? null : null,
				previousMid: changedSymbols.length === 1 ? state.marketsBySymbol[changedSymbols[0]]?.mid ?? null : null,
				midDelta: changedSymbols.length === 1 ? (() => {
					const symbol = changedSymbols[0];
					const previous = state.marketsBySymbol[symbol]?.mid ?? null;
					const next = marketsBySymbol[symbol]?.mid ?? null;
					return previous === null || next === null ? null : next - previous;
				})() : null
			};
			return {
				...state,
				marketsBySymbol,
				latestChange,
				recentChanges: [...state.recentChanges.slice(-(MAX_RECENT_CHANGES - 1)), latestChange]
			};
		});
	}
	applyMarketStats(update) {
		this.upsertRow(update.symbol, (previous) => {
			const receivedAtMs = Date.now();
			const timestamp = typeof update.stats.timestamp === "bigint" ? Number(update.stats.timestamp) : update.stats.timestamp;
			const priceChange24h = update.stats.prevDayMarkPrice === 0 ? 0 : update.stats.markPrice - update.stats.prevDayMarkPrice;
			const priceChange24hPercent = update.stats.prevDayMarkPrice > 0 ? priceChange24h / update.stats.prevDayMarkPrice * 100 : 0;
			const stable = preserveRowReference(previous, {
				...previous,
				timestamp,
				markPrice: update.stats.markPrice,
				oraclePrice: update.stats.oraclePrice,
				openInterest: update.stats.openInterest,
				currentFundingRate: update.stats.currentFundingRate,
				eightHourFundingRate: update.stats.eightHourFundingRate,
				annualizedFundingRate: update.stats.annualizedFundingRate,
				prevDayMarkPrice: update.stats.prevDayMarkPrice,
				dayVolumeUsd: update.stats.dayVolumeUsd,
				dayVolumeBase: update.stats.dayVolumeBase,
				priceChange24h,
				priceChange24hPercent,
				lastUpdatedMs: receivedAtMs
			});
			const changedFields = [];
			if (stable.timestamp !== previous.timestamp) changedFields.push("timestamp");
			if (stable.markPrice !== previous.markPrice) changedFields.push("markPrice");
			if (stable.oraclePrice !== previous.oraclePrice) changedFields.push("oraclePrice");
			if (stable.openInterest !== previous.openInterest) changedFields.push("openInterest");
			if (stable.currentFundingRate !== previous.currentFundingRate) changedFields.push("currentFundingRate");
			if (stable.eightHourFundingRate !== previous.eightHourFundingRate) changedFields.push("eightHourFundingRate");
			if (stable.annualizedFundingRate !== previous.annualizedFundingRate) changedFields.push("annualizedFundingRate");
			if (stable.prevDayMarkPrice !== previous.prevDayMarkPrice) changedFields.push("prevDayMarkPrice");
			if (stable.dayVolumeUsd !== previous.dayVolumeUsd) changedFields.push("dayVolumeUsd");
			if (stable.dayVolumeBase !== previous.dayVolumeBase) changedFields.push("dayVolumeBase");
			if (stable.priceChange24h !== previous.priceChange24h) changedFields.push("priceChange24h");
			if (stable.priceChange24hPercent !== previous.priceChange24hPercent) changedFields.push("priceChange24hPercent");
			return {
				row: stable,
				change: changedFields.length === 0 ? null : {
					receivedAtMs,
					source: "marketStats",
					raw: update,
					symbol: stable.symbol,
					slot: null,
					slotIndex: null,
					changedFields,
					symbolCount: 1,
					markPrice: stable.markPrice,
					previousMarkPrice: previous.markPrice,
					markPriceDelta: previous.markPrice === null ? null : stable.markPrice === null ? null : stable.markPrice - previous.markPrice,
					oraclePrice: stable.oraclePrice,
					previousOraclePrice: previous.oraclePrice,
					oraclePriceDelta: previous.oraclePrice === null ? null : stable.oraclePrice === null ? null : stable.oraclePrice - previous.oraclePrice,
					openInterest: stable.openInterest,
					previousOpenInterest: previous.openInterest,
					openInterestDelta: previous.openInterest === null ? null : stable.openInterest === null ? null : stable.openInterest - previous.openInterest,
					currentFundingRate: stable.currentFundingRate,
					previousFundingRate: previous.currentFundingRate,
					fundingRateDelta: previous.currentFundingRate === null ? null : stable.currentFundingRate === null ? null : stable.currentFundingRate - previous.currentFundingRate,
					dayVolumeUsd: stable.dayVolumeUsd,
					previousDayVolumeUsd: previous.dayVolumeUsd,
					dayVolumeUsdDelta: previous.dayVolumeUsd === null ? null : stable.dayVolumeUsd === null ? null : stable.dayVolumeUsd - previous.dayVolumeUsd,
					mid: stable.mid,
					previousMid: previous.mid,
					midDelta: previous.mid === null ? null : stable.mid === null ? null : stable.mid - previous.mid
				}
			};
		});
	}
	applyMarkPrice(update) {
		this.upsertRow(update.symbol, (previous) => {
			const receivedAtMs = Date.now();
			const stable = preserveRowReference(previous, {
				...previous,
				markPrice: update.markPrice,
				lastMarkPriceSlot: update.slot,
				lastMarkPriceSlotIndex: update.slotIndex,
				lastUpdatedMs: receivedAtMs
			});
			const changedFields = [];
			if (stable.markPrice !== previous.markPrice) changedFields.push("markPrice");
			return {
				row: stable,
				change: changedFields.length === 0 ? null : {
					receivedAtMs,
					source: "markPrice",
					raw: update,
					symbol: stable.symbol,
					slot: update.slot,
					slotIndex: update.slotIndex,
					changedFields,
					symbolCount: 1,
					markPrice: stable.markPrice,
					previousMarkPrice: previous.markPrice,
					markPriceDelta: previous.markPrice === null ? null : stable.markPrice === null ? null : stable.markPrice - previous.markPrice,
					oraclePrice: stable.oraclePrice,
					previousOraclePrice: previous.oraclePrice,
					oraclePriceDelta: null,
					openInterest: stable.openInterest,
					previousOpenInterest: previous.openInterest,
					openInterestDelta: null,
					currentFundingRate: stable.currentFundingRate,
					previousFundingRate: previous.currentFundingRate,
					fundingRateDelta: null,
					dayVolumeUsd: stable.dayVolumeUsd,
					previousDayVolumeUsd: previous.dayVolumeUsd,
					dayVolumeUsdDelta: null,
					mid: stable.mid,
					previousMid: previous.mid,
					midDelta: null
				}
			};
		});
	}
	handleBackgroundError(error) {
		this.config.onBackgroundError?.(error);
	}
};
const createPhoenixMarketData = (config) => new PhoenixMarketDataImpl(config);

//#endregion
//#region src/market-data/selectors.ts
const normalizeSymbol$2 = (symbol) => symbol.trim().toUpperCase();
const normalizeSelectedSymbol = (symbol) => symbol ? normalizeSymbol$2(symbol) : null;
const projectedMarketDataStateCache = /* @__PURE__ */ new WeakMap();
const projectPhoenixMarketDataSelectionState = (state, symbol) => {
	const normalizedSymbol = normalizeSelectedSymbol(symbol);
	const cachedBySymbol = projectedMarketDataStateCache.get(state);
	const cached = cachedBySymbol?.get(normalizedSymbol);
	if (cached) return cached;
	const row = normalizedSymbol ? state.marketsBySymbol[normalizedSymbol] ?? null : null;
	const projected = {
		symbol: normalizedSymbol,
		row,
		markPrice: row?.markPrice ?? null,
		midPrice: row?.mid ?? null,
		latestChange: normalizedSymbol && state.latestChange?.symbol === normalizedSymbol ? state.latestChange : null,
		status: state.status,
		lastUpdatedMs: row?.lastUpdatedMs ?? null
	};
	const nextCache = cachedBySymbol ?? /* @__PURE__ */ new Map();
	nextCache.set(normalizedSymbol, projected);
	if (!cachedBySymbol) projectedMarketDataStateCache.set(state, nextCache);
	return projected;
};
const selectPhoenixMarketDataRow = (symbol) => (state) => state.marketsBySymbol[normalizeSymbol$2(symbol)] ?? null;
const selectMarketDataRow = (symbol) => (state) => selectPhoenixMarketDataRow(symbol)(state) ?? void 0;
const selectPhoenixMarkPrice = (symbol) => (state) => state.marketsBySymbol[normalizeSymbol$2(symbol)]?.markPrice ?? null;
const selectPhoenixMidPrice = (symbol) => (state) => state.marketsBySymbol[normalizeSymbol$2(symbol)]?.mid ?? null;
const createPhoenixMarketDataSelection = (marketData, initialSymbol = null) => {
	let currentSymbol = normalizeSelectedSymbol(initialSymbol);
	let closed = false;
	const projectCurrentState = () => projectPhoenixMarketDataSelectionState(marketData.store.getState(), currentSymbol);
	const store = createStore(() => projectCurrentState());
	const release = marketData.retain();
	const unsubscribe = marketData.store.subscribe((state) => {
		if (closed) return;
		store.setState(projectPhoenixMarketDataSelectionState(state, currentSymbol));
	});
	return {
		store,
		symbol: () => currentSymbol,
		row: () => store.getState().row,
		set: (symbol) => {
			if (closed) throw new Error("Phoenix market data selection is closed");
			currentSymbol = normalizeSelectedSymbol(symbol);
			const nextState = projectCurrentState();
			store.setState(nextState);
			return nextState.row;
		},
		clear: () => {
			if (closed) return;
			currentSymbol = null;
			store.setState(projectCurrentState());
		},
		ready: async () => {
			await marketData.ready();
			if (closed) return null;
			const nextState = projectCurrentState();
			store.setState(nextState);
			return nextState.row;
		},
		close: () => {
			if (closed) return;
			closed = true;
			unsubscribe();
			release();
		}
	};
};

//#endregion
//#region src/orderbooks/manager.ts
const DEFAULT_RESYNC_BACKOFF_MS$1 = 1e3;
const EMPTY_LEVELS = [];
const normalizeSymbol$1 = (symbol) => symbol.trim().toUpperCase();
const toRequestOptions = (bypassExecutionBand) => bypassExecutionBand === void 0 ? void 0 : { bypassExecutionBand };
const normalizeOrderbookRequest = (input, options) => {
	const request = typeof input === "string" ? {
		symbol: input,
		...options
	} : {
		...input,
		...options
	};
	return {
		symbol: normalizeSymbol$1(request.symbol),
		bypassExecutionBand: request.bypassExecutionBand === true,
		requestOptions: toRequestOptions(request.bypassExecutionBand)
	};
};
const getOrderbookStoreKey = (request) => request.bypassExecutionBand ? `orderbook:${request.symbol}:bypassExecutionBand` : `orderbook:${request.symbol}`;
const toTimestampMs = (value) => value === null || value === void 0 ? Date.now() : Number(value) > 1e10 ? Math.floor(Number(value)) : Math.floor(Number(value) * 1e3);
const sortLevels = (levels, side) => [...levels].sort((left, right) => side === "bids" ? right.price - left.price : left.price - right.price);
const toLevels = (levels, side) => sortLevels(levels.map((level) => ({
	price: Number(level[0] ?? 0),
	size: Number(level[1] ?? 0)
})), side);
const toLevelsFromUpdate = (levels, side) => sortLevels(levels.map(([price, size]) => ({
	price,
	size
})), side);
const levelsEqual = (left, right) => left.length === right.length && left.every((level, index) => level.price === right[index]?.price && level.size === right[index]?.size);
const buildBook = (params) => {
	const bestBid = params.bids[0] ?? null;
	const bestAsk = params.asks[0] ?? null;
	const derivedMid = bestBid && bestAsk ? (bestBid.price + bestAsk.price) / 2 : 0;
	const mid = params.mid ?? derivedMid;
	const spread = bestBid && bestAsk ? Math.max(0, bestAsk.price - bestBid.price) : 0;
	return {
		symbol: params.symbol,
		bypassExecutionBand: params.bypassExecutionBand,
		timestamp: Math.floor(params.timestampMs / 1e3),
		timestampMs: params.timestampMs,
		slot: params.slot,
		bids: params.bids,
		asks: params.asks,
		bestBid,
		bestAsk,
		mid,
		spread
	};
};
const preserveBookReference = (previous, next) => {
	if (!previous) return next;
	if (previous.symbol === next.symbol && previous.slot === next.slot && previous.timestampMs === next.timestampMs && previous.mid === next.mid && previous.spread === next.spread && levelsEqual(previous.bids, next.bids) && levelsEqual(previous.asks, next.asks)) return previous;
	return {
		...next,
		bids: levelsEqual(previous.bids, next.bids) ? previous.bids : next.bids,
		asks: levelsEqual(previous.asks, next.asks) ? previous.asks : next.asks,
		bestBid: previous.bestBid && next.bestBid && previous.bestBid.price === next.bestBid.price && previous.bestBid.size === next.bestBid.size ? previous.bestBid : next.bestBid,
		bestAsk: previous.bestAsk && next.bestAsk && previous.bestAsk.price === next.bestAsk.price && previous.bestAsk.size === next.bestAsk.size ? previous.bestAsk : next.bestAsk
	};
};
const createInitialStoreState$1 = (key, symbol, bypassExecutionBand) => ({
	key,
	symbol,
	bypassExecutionBand,
	status: {
		health: "cold",
		isConnected: false,
		isLoading: false,
		error: null
	},
	book: null,
	bids: EMPTY_LEVELS,
	asks: EMPTY_LEVELS,
	bestBid: null,
	bestAsk: null,
	mid: null,
	spread: null,
	slot: null,
	timestamp: null,
	timestampMs: null,
	lastUpdatedMs: null
});
var PhoenixOrderbookResourceImpl = class {
	key;
	symbol;
	bypassExecutionBand;
	store;
	bootstrapPromise = null;
	streamPromise = null;
	streamAbort = null;
	requestOptions;
	lifecycle = createLifecycle({ onDemandStop: () => {
		this.stopStream();
		this.updateStatus((status) => ({
			...status,
			health: this.snapshot() ? "bootstrapped" : status.health,
			isConnected: false
		}));
	} });
	constructor(request, config, disposeFromManager) {
		this.config = config;
		this.disposeFromManager = disposeFromManager;
		this.symbol = request.symbol;
		this.bypassExecutionBand = request.bypassExecutionBand;
		this.requestOptions = request.requestOptions;
		this.key = getOrderbookStoreKey(request);
		this.store = createStore(() => createInitialStoreState$1(this.key, this.symbol, this.bypassExecutionBand));
	}
	retain() {
		if (this.lifecycle.isClosed()) throw new Error(`Orderbook resource ${this.key} is closed`);
		const release = this.lifecycle.retain();
		this.ensureBootstrapped(false);
		this.ensureStreamLoop();
		return release;
	}
	async ready() {
		return this.ensureBootstrapped(false);
	}
	status() {
		return this.store.getState().status;
	}
	snapshot() {
		return this.store.getState().book;
	}
	async refresh() {
		return this.ensureBootstrapped(true);
	}
	reconnect() {
		if (this.lifecycle.isClosed()) return;
		this.stopStream();
		this.updateStatus((status) => ({
			...status,
			health: this.snapshot() ? "recovering" : "cold",
			isLoading: this.snapshot() === null,
			error: null
		}));
		this.ensureBootstrapped(true).finally(() => {
			this.ensureStreamLoop();
		});
	}
	subscribe(listener) {
		return this.store.subscribe(listener);
	}
	close() {
		if (!this.lifecycle.close()) return;
		this.stopStream();
		this.store.setState({
			...this.store.getState(),
			status: {
				...this.store.getState().status,
				health: "closed",
				isConnected: false,
				isLoading: false
			}
		}, true);
		this.disposeFromManager();
	}
	updateStatus(updater) {
		const current = this.store.getState();
		this.store.setState({
			...current,
			status: updater(current.status)
		}, true);
	}
	stopStream() {
		this.streamAbort?.abort();
		this.streamAbort = null;
	}
	ensureStreamLoop() {
		if (this.lifecycle.isClosed() || !this.config.l2Book || !this.lifecycle.hasDemand() || this.streamPromise) return;
		this.streamPromise = this.runStreamLoop().finally(() => {
			this.streamPromise = null;
		});
	}
	async runStreamLoop() {
		await runRetryLoop({
			shouldContinue: () => !this.lifecycle.isClosed() && this.lifecycle.hasDemand() && this.config.l2Book !== void 0,
			backoffMs: this.config.resyncBackoffMs ?? DEFAULT_RESYNC_BACKOFF_MS$1,
			onController: (controller) => {
				this.streamAbort = controller;
			},
			stream: (signal) => this.config.l2Book(this.symbol, this.requestOptions, signal),
			onMessage: (update) => {
				this.applyBookFromUpdate(update, "live");
			},
			onDisconnect: () => {
				this.updateStatus((status) => ({
					...status,
					health: this.snapshot() ? "recovering" : "cold",
					isConnected: false
				}));
			},
			onError: (error) => {
				const normalizedError = normalizeBackgroundError(error, `Orderbook websocket stream failed for ${this.symbol}`);
				this.config.onBackgroundError?.(normalizedError);
				this.updateStatus((status) => ({
					...status,
					health: this.snapshot() ? "recovering" : "cold",
					isConnected: this.snapshot() !== null,
					error: normalizedError
				}));
			},
			afterBackoff: async () => {
				try {
					await this.ensureBootstrapped(true);
				} catch (error) {
					this.config.onBackgroundError?.(error);
				}
			}
		});
	}
	applyBook(nextBook, health) {
		const current = this.store.getState();
		const book = preserveBookReference(current.book, nextBook);
		this.store.setState({
			...current,
			status: {
				health,
				isConnected: health === "live",
				isLoading: false,
				error: null
			},
			book,
			bids: book.bids,
			asks: book.asks,
			bestBid: book.bestBid,
			bestAsk: book.bestAsk,
			mid: book.mid,
			spread: book.spread,
			slot: book.slot,
			timestamp: book.timestamp,
			timestampMs: book.timestampMs,
			lastUpdatedMs: Date.now()
		}, true);
	}
	applyBookFromBootstrap(snapshot) {
		const book = buildBook({
			symbol: normalizeSymbol$1(snapshot.symbol || this.symbol),
			bypassExecutionBand: this.bypassExecutionBand,
			slot: snapshot.slot === null || snapshot.slot === void 0 ? null : BigInt(snapshot.slot),
			timestampMs: toTimestampMs(snapshot.timestamp),
			bids: toLevels(snapshot.bids, "bids"),
			asks: toLevels(snapshot.asks, "asks"),
			mid: snapshot.mid ?? null
		});
		this.applyBook(book, "bootstrapped");
		return book;
	}
	applyBookFromUpdate(update, health) {
		const book = buildBook({
			symbol: normalizeSymbol$1(update.market || this.symbol),
			bypassExecutionBand: this.bypassExecutionBand,
			slot: update.slot ?? null,
			timestampMs: toTimestampMs(update.ts),
			bids: toLevelsFromUpdate(update.bids, "bids"),
			asks: toLevelsFromUpdate(update.asks, "asks")
		});
		this.applyBook(book, health);
		return book;
	}
	async ensureBootstrapped(force) {
		if (this.lifecycle.isClosed()) return this.snapshot();
		if (this.bootstrapPromise) return this.bootstrapPromise;
		if (!force && this.snapshot()) return this.snapshot();
		if (!this.config.api) {
			this.ensureStreamLoop();
			if (this.snapshot()) return this.snapshot();
			throw new Error(`Orderbook snapshot API is not configured for ${this.symbol}`);
		}
		const current = this.store.getState();
		this.store.setState({
			...current,
			status: {
				...current.status,
				isLoading: current.book === null,
				error: null,
				health: current.book === null ? "cold" : current.status.health === "live" ? "live" : "bootstrapped"
			}
		}, true);
		this.bootstrapPromise = this.config.api.getOrderbook(this.symbol, this.requestOptions).then((response) => {
			const snapshot = this.applyBookFromBootstrap(response);
			this.ensureStreamLoop();
			return snapshot;
		}).catch((error) => {
			const normalizedError = error instanceof Error ? error : /* @__PURE__ */ new Error(`Failed to bootstrap orderbook for ${this.symbol}`);
			this.store.setState({
				...this.store.getState(),
				status: {
					...this.store.getState().status,
					isLoading: false,
					isConnected: this.snapshot() !== null,
					error: normalizedError,
					health: this.snapshot() ? "recovering" : "cold"
				}
			}, true);
			throw normalizedError;
		}).finally(() => {
			this.bootstrapPromise = null;
		});
		return this.bootstrapPromise;
	}
};
var PhoenixOrderbookManagerImpl = class {
	resources = createResourceRegistry();
	constructor(config) {
		this.config = config;
	}
	resource(input, options) {
		const request = normalizeOrderbookRequest(input, options);
		const key = getOrderbookStoreKey(request);
		return this.resources.getOrCreate(key, () => new PhoenixOrderbookResourceImpl(request, this.config, () => {
			this.resources.delete(key);
		}));
	}
	async prefetch(input, options) {
		const resource = this.resource(input, options);
		await resource.ready();
		return resource;
	}
	peek(input, options) {
		return this.resources.peek(getOrderbookStoreKey(normalizeOrderbookRequest(input, options)));
	}
	clear(input, options) {
		this.resources.peek(getOrderbookStoreKey(normalizeOrderbookRequest(input, options)))?.close();
	}
	close() {
		for (const resource of Array.from(this.resources.values())) resource.close();
		this.resources.clear();
	}
};
const createPhoenixOrderbookManager = (config) => new PhoenixOrderbookManagerImpl(config);

//#endregion
//#region src/orderPackets.ts
const MICRO_USD$1 = 1000000n;
const DECIMAL_PATTERN = /^(?:0|[1-9]\d*)(?:\.(\d+))?$/;
const parseNonNegativeDecimal = (value, fieldName) => {
	const normalized = typeof value === "bigint" ? value.toString() : typeof value === "number" ? Number.isFinite(value) ? value.toString() : "" : value.trim();
	if (!DECIMAL_PATTERN.exec(normalized)) throw new Error(`${fieldName} must be a non-negative base-10 decimal string, number, or bigint`);
	const [whole, fraction = ""] = normalized.split(".");
	const digits = `${whole}${fraction}`;
	return {
		numerator: digits.length > 0 ? BigInt(digits) : 0n,
		scale: 10n ** BigInt(fraction.length)
	};
};
const toBigIntStrict = (value, fieldName) => {
	if (typeof value === "bigint") return value;
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isSafeInteger(value)) throw new Error(`${fieldName} must be a finite safe integer when passed as a number`);
		return BigInt(value);
	}
	const trimmed = value.trim();
	if (!/^\d+$/.test(trimmed)) throw new Error(`${fieldName} must be a non-negative integer`);
	return BigInt(trimmed);
};
const priceUsdToTicksWithMarketParams = (priceUsd, marketParams) => {
	const { numerator, scale } = parseNonNegativeDecimal(priceUsd, "priceUsd");
	const priceMicros = numerator * MICRO_USD$1 / scale;
	const tickSize = toBigIntStrict(marketParams.tickSize, "tickSize");
	if (tickSize <= 0n) throw new Error("tickSize must be greater than zero");
	const decimals = marketParams.baseLotsDecimals;
	let scaledNumerator = priceMicros;
	let denominator = tickSize;
	const decimalScale = 10n ** BigInt(Math.abs(decimals));
	if (decimals >= 0) denominator *= decimalScale;
	else scaledNumerator *= decimalScale;
	return ticks(scaledNumerator / denominator);
};
/**
* Inverse of {@link priceUsdToTicksWithMarketParams}: convert an integer tick
* price back to a human-readable USD price for display/preview. The forward
* conversion floors, so this returns the USD value of the tick boundary itself
* (not the original pre-snap price). Returned as a `number` for display; the
* exact tick value remains the source of truth.
*/
const ticksToUsdWithMarketParams = (priceInTicks, marketParams) => {
	const tickValue = toBigIntStrict(priceInTicks, "priceInTicks");
	const tickSize = toBigIntStrict(marketParams.tickSize, "tickSize");
	if (tickSize <= 0n) throw new Error("tickSize must be greater than zero");
	const decimals = marketParams.baseLotsDecimals;
	const decimalScale = 10n ** BigInt(Math.abs(decimals));
	if (decimals >= 0) return Number(tickValue * tickSize * decimalScale) / Number(MICRO_USD$1);
	return Number(tickValue * tickSize) / (Number(decimalScale) * Number(MICRO_USD$1));
};
const baseUnitsToBaseLotsWithMarketParams = (baseUnits, marketParams) => {
	const { numerator, scale } = parseNonNegativeDecimal(baseUnits, "baseUnits");
	const decimals = marketParams.baseLotsDecimals;
	const decimalScale = 10n ** BigInt(Math.abs(decimals));
	return baseLots(decimals >= 0 ? numerator * decimalScale / scale : numerator / (scale * decimalScale));
};
const buildLimitOrderPacketFromMarketParams = (params, marketParams) => ({
	side: params.side,
	priceInTicks: priceUsdToTicksWithMarketParams(params.priceUsd, marketParams),
	numBaseLots: baseUnitsToBaseLotsWithMarketParams(params.baseUnits, marketParams),
	selfTradeBehavior: params.selfTradeBehavior ?? SelfTradeBehavior.CancelProvide,
	matchLimit: params.matchLimit ?? null,
	clientOrderId: params.clientOrderId ?? 0n,
	lastValidSlot: params.lastValidSlot ?? null,
	orderFlags: params.orderFlags ?? OrderFlags.None,
	cancelExisting: params.cancelExisting ?? false
});
const buildMarketOrderPacketFromMarketParams = (params, marketParams) => {
	const numBaseLots = baseUnitsToBaseLotsWithMarketParams(params.baseUnits, marketParams);
	const minBaseLotsToFill = params.minBaseUnitsToFill === void 0 || params.minBaseUnitsToFill === null ? numBaseLots : baseUnitsToBaseLotsWithMarketParams(params.minBaseUnitsToFill, marketParams);
	return {
		side: params.side,
		priceInTicks: params.priceLimitUsd === void 0 || params.priceLimitUsd === null ? null : priceUsdToTicksWithMarketParams(params.priceLimitUsd, marketParams),
		numBaseLots,
		numQuoteLots: params.numQuoteLots ?? null,
		minBaseLotsToFill,
		minQuoteLotsToFill: params.minQuoteLotsToFill ?? quoteLots(1n),
		selfTradeBehavior: params.selfTradeBehavior ?? SelfTradeBehavior.Abort,
		matchLimit: params.matchLimit ?? null,
		clientOrderId: params.clientOrderId ?? 0n,
		lastValidSlot: params.lastValidSlot ?? null,
		orderFlags: params.orderFlags ?? OrderFlags.None,
		cancelExisting: params.cancelExisting ?? false
	};
};

//#endregion
//#region src/ixs/orders.ts
const buildPlaceLimitOrderIxResolved = (params) => buildPlaceLimitOrderIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	orderPacket: params.orderPacket
});
const buildPlaceMarketOrderIxResolved = (params) => buildPlaceMarketOrderIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	orderPacket: params.orderPacket
});
const buildPlaceMultiLimitOrderIxResolved = (params) => buildPlaceMultiLimitOrderIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	multipleOrderPacket: params.multipleOrderPacket
});
const buildPlaceMarketOrderDelegatedIxResolved = (params) => {
	const traderWallet = params.traderWallet ?? params.trader.positionAuthority ?? params.trader.authority;
	return buildPlaceMarketOrderDelegatedIx({
		...phoenixInstructionAddresses({
			phoenixProgramAddress: params.exchange.phoenixProgramAddress,
			logAuthorityAddress: params.exchange.logAuthorityAddress,
			globalConfigurationAddress: params.exchange.globalConfigurationAddress
		}),
		traderWallet,
		permissionAccount: params.permissionAccount ?? traderWallet,
		traderAccount: params.trader.traderAccount,
		perpAssetMap: params.exchange.perpAssetMap,
		globalTraderIndex: params.exchange.globalTraderIndex,
		activeTraderBuffer: params.exchange.activeTraderBuffer,
		orderbook: params.market.marketAddress,
		splineCollection: params.market.splineCollection,
		orderPacket: params.orderPacket
	});
};
const buildPlacePostOnlyOrderIxResolved = (params) => buildPlacePostOnlyOrderIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	orderPacket: params.orderPacket
});
const buildCancelAllIxResolved = (params) => buildCancelAllIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	traderWallet: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection
});
const buildCancelOrdersByIdIxResolved = (params) => buildCancelOrdersByIdIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	traderWallet: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	orderIds: params.orderIds
});
const buildCancelUpToIxResolved = (params) => buildCancelUpToIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	side: params.side,
	numOrdersToCancel: params.numOrdersToCancel === void 0 || params.numOrdersToCancel === null ? null : BigInt(params.numOrdersToCancel),
	tickLimit: params.tickLimit ?? null
});
const buildUncrossCrankIxResolved = (params) => buildUncrossCrankIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	matchLimit: params.matchLimit === void 0 ? 100n : BigInt(params.matchLimit)
});
const buildPlaceStopLossIxResolved = (params) => buildPlaceStopLossIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	funder: params.trader.funder ?? params.trader.authority,
	traderAccount: params.trader.traderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	orderbook: params.market.marketAddress,
	splineCollection: params.market.splineCollection,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	positionAuthority: params.trader.positionAuthority ?? params.trader.authority,
	stopLossAccount: params.stopLossAccount,
	triggerPrice: params.triggerPrice,
	executionPrice: params.executionPrice,
	tradeSide: params.tradeSide,
	executionDirection: params.executionDirection,
	orderKind: params.orderKind
});

//#endregion
//#region src/ixs/collateral.ts
const buildDepositFundsIxResolved = (params) => buildDepositFundsIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.authority,
	mint: params.exchange.canonicalMint,
	traderAccount: params.trader.traderAccount,
	traderTokenAccount: params.trader.traderTokenAccount,
	globalVault: params.exchange.globalVault,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	permissionAccount: params.trader.permissionAddress,
	amount: params.amount
});
const buildWithdrawFundsIxResolved = (params) => buildWithdrawFundsIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.authority,
	traderAccount: params.trader.traderAccount,
	mint: params.exchange.canonicalMint,
	perpAssetMap: params.exchange.perpAssetMap,
	destinationTokenAccount: params.trader.destinationTokenAccount,
	globalVault: params.exchange.globalVault,
	withdrawQueue: params.exchange.withdrawQueue,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	amount: params.amount
});
const buildTransferCollateralIxResolved = (params) => buildTransferCollateralIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	srcTraderAccount: params.trader.srcTraderAccount,
	dstTraderAccount: params.trader.dstTraderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	permissionAccount: params.trader.permissionAddress,
	amount: params.amount
});
const buildTransferCollateralChildToParentIxResolved = (params) => buildTransferCollateralChildToParentIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	trader: params.trader.positionAuthority ?? params.trader.authority,
	childTraderAccount: params.trader.childTraderAccount,
	parentTraderAccount: params.trader.parentTraderAccount,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer
});
const buildEmberDepositIxResolved = (params) => buildEmberDepositIx({
	owner: params.trader.authority,
	inputMint: params.exchange.usdcMint,
	outputMint: params.exchange.canonicalMint,
	inputTokenAccount: params.trader.usdcTokenAccount,
	outputTokenAccount: params.trader.phoenixTokenAccount,
	emberState: params.exchange.emberState,
	emberVault: params.exchange.emberVault,
	amount: params.amount
});
const buildEmberWithdrawIxResolved = (params) => buildEmberWithdrawIx({
	owner: params.trader.authority,
	inputMint: params.exchange.usdcMint,
	outputMint: params.exchange.canonicalMint,
	inputTokenAccount: params.trader.usdcTokenAccount,
	outputTokenAccount: params.trader.phoenixTokenAccount,
	emberState: params.exchange.emberState,
	emberVault: params.exchange.emberVault,
	amount: params.amount
});
const buildDepositIxsResolved = (params) => {
	const createPhoenixAta = buildCreateAssociatedTokenAccountIdempotentSync({
		payer: params.feePayer ?? params.trader.authority,
		ataAddress: params.trader.phoenixTokenAccount,
		owner: params.trader.authority,
		mint: params.exchange.canonicalMint
	});
	const emberDeposit = buildEmberDepositIxResolved({
		exchange: {
			usdcMint: params.exchange.usdcMint,
			canonicalMint: params.exchange.canonicalMint,
			emberState: params.exchange.emberState,
			emberVault: params.exchange.emberVault
		},
		trader: {
			authority: params.trader.authority,
			usdcTokenAccount: params.trader.usdcTokenAccount,
			phoenixTokenAccount: params.trader.phoenixTokenAccount
		},
		amount: params.amount
	});
	const depositFunds = buildDepositFundsIxResolved({
		exchange: {
			phoenixProgramAddress: params.exchange.phoenixProgramAddress,
			logAuthorityAddress: params.exchange.logAuthorityAddress,
			globalConfigurationAddress: params.exchange.globalConfigurationAddress,
			canonicalMint: params.exchange.canonicalMint,
			globalVault: params.exchange.globalVault,
			globalTraderIndex: params.exchange.globalTraderIndex,
			activeTraderBuffer: params.exchange.activeTraderBuffer
		},
		trader: {
			authority: params.trader.authority,
			traderAccount: params.trader.traderAccount,
			traderTokenAccount: params.trader.phoenixTokenAccount
		},
		amount: params.amount
	});
	return {
		instructions: [
			createPhoenixAta,
			emberDeposit,
			depositFunds
		],
		named: {
			createPhoenixAta,
			emberDeposit,
			depositFunds
		}
	};
};
const buildWithdrawIxsResolved = (params) => {
	const feePayer = params.feePayer ?? params.trader.authority;
	const createPhoenixAta = buildCreateAssociatedTokenAccountIdempotentSync({
		payer: feePayer,
		ataAddress: params.trader.phoenixTokenAccount,
		owner: params.trader.authority,
		mint: params.exchange.canonicalMint
	});
	const approveToken = buildSplTokenApprove({
		owner: params.trader.authority,
		tokenAccount: params.trader.phoenixTokenAccount,
		delegate: params.exchange.emberState,
		amount: params.amount
	});
	const createUsdcAta = buildCreateAssociatedTokenAccountIdempotentSync({
		payer: feePayer,
		ataAddress: params.trader.usdcTokenAccount,
		owner: params.trader.authority,
		mint: params.exchange.usdcMint
	});
	const withdrawFunds = buildWithdrawFundsIxResolved({
		exchange: {
			phoenixProgramAddress: params.exchange.phoenixProgramAddress,
			logAuthorityAddress: params.exchange.logAuthorityAddress,
			globalConfigurationAddress: params.exchange.globalConfigurationAddress,
			canonicalMint: params.exchange.canonicalMint,
			perpAssetMap: params.exchange.perpAssetMap,
			globalVault: params.exchange.globalVault,
			withdrawQueue: params.exchange.withdrawQueue,
			globalTraderIndex: params.exchange.globalTraderIndex,
			activeTraderBuffer: params.exchange.activeTraderBuffer
		},
		trader: {
			authority: params.trader.authority,
			traderAccount: params.trader.traderAccount,
			destinationTokenAccount: params.trader.phoenixTokenAccount
		},
		amount: params.amount
	});
	const emberWithdraw = buildEmberWithdrawIxResolved({
		exchange: {
			usdcMint: params.exchange.usdcMint,
			canonicalMint: params.exchange.canonicalMint,
			emberState: params.exchange.emberState,
			emberVault: params.exchange.emberVault
		},
		trader: {
			authority: params.trader.authority,
			usdcTokenAccount: params.trader.usdcTokenAccount,
			phoenixTokenAccount: params.trader.phoenixTokenAccount
		},
		amount: params.amount
	});
	return {
		instructions: [
			createPhoenixAta,
			approveToken,
			createUsdcAta,
			withdrawFunds,
			emberWithdraw
		],
		named: {
			createPhoenixAta,
			approveToken,
			createUsdcAta,
			withdrawFunds,
			emberWithdraw
		}
	};
};

//#endregion
//#region src/ixs/escrow.ts
const buildCreateEscrowRequestIxResolved = (params) => buildCreateEscrowRequestIx({
	...phoenixInstructionAddresses({
		phoenixProgramAddress: params.exchange.phoenixProgramAddress,
		logAuthorityAddress: params.exchange.logAuthorityAddress,
		globalConfigurationAddress: params.exchange.globalConfigurationAddress
	}),
	senderWallet: params.sender.authority,
	senderTraderAccount: params.sender.traderAccount,
	permissionAccount: params.receiver.permissionAddress,
	receiverWallet: params.receiver.authority,
	receiverTraderAccount: params.receiver.traderAccount,
	receiverEscrow: params.receiver.escrowAddress,
	perpAssetMap: params.exchange.perpAssetMap,
	globalTraderIndex: params.exchange.globalTraderIndex,
	activeTraderBuffer: params.exchange.activeTraderBuffer,
	senderPdaIndex: params.sender.traderPdaIndex,
	senderSubaccountIndex: params.sender.traderSubaccountIndex,
	receiverPdaIndex: params.receiver.traderPdaIndex,
	receiverSubaccountIndex: params.receiver.traderSubaccountIndex,
	actions: params.actions,
	lastValidSlot: params.lastValidSlot
});

//#endregion
//#region src/flight/accounts/BuilderState/codec.ts
const BUILDER_STATE_DISCRIMINANT = getU64Decoder().decode(FLIGHT_ACCOUNT_DISCRIMINANTS.BUILDER_STATE);
const getBuilderStateDecoder = () => getHiddenPrefixDecoder(createDecoder({
	fixedSize: 208,
	read: (bytes, offset) => {
		const authority = getAuthorityDecoder();
		const trader = getTraderAddressDecoder();
		const u64 = getU64Decoder();
		let pos = offset;
		const [authorityKey, afterAuthority] = authority.read(bytes, pos);
		pos = afterAuthority;
		const [traderKey, afterTrader] = trader.read(bytes, pos);
		pos = afterTrader;
		const [status, afterStatus] = u64.read(bytes, pos);
		pos = afterStatus;
		const [feeBps, afterFeeBps] = u64.read(bytes, pos);
		return [{
			discriminant: BUILDER_STATE_DISCRIMINANT,
			authorityKey,
			traderKey,
			status,
			isActive: (status & 1n) !== 0n,
			feeBps
		}, afterFeeBps + 128];
	}
}), [getConstantDecoder(FLIGHT_ACCOUNT_DISCRIMINANTS.BUILDER_STATE)]);
const decodeBuilderState = (bytes) => getBuilderStateDecoder().decode(bytes);

//#endregion
//#region src/flight/accounts/BuilderState/fetcher.ts
const fetchBuilderState = async ({ client, address, authority, phoenixProgramAddress, skipCache }) => {
	const resolvedAddress = address ?? (authority ? await getFlightBuilderStateAddress(authority, phoenixProgramAddress) : void 0);
	if (!resolvedAddress) throw new Error("BuilderState fetch requires either an explicit address or an authority");
	return createAccountFetcher(getBuilderStateDecoder)({
		client,
		address: resolvedAddress,
		skipCache
	});
};

//#endregion
//#region src/flight/accounts/GlobalState/codec.ts
const getPhoenixProgramAddressDecoder = () => transformDecoder(getPubkeyDecoder(), (programAddress) => programAddress);
const GLOBAL_STATE_DISCRIMINANT = getU64Decoder().decode(FLIGHT_ACCOUNT_DISCRIMINANTS.GLOBAL_STATE);
const getGlobalStateDecoder = () => getHiddenPrefixDecoder(createDecoder({
	fixedSize: 360,
	read: (bytes, offset) => {
		const phoenixProgram = getPhoenixProgramAddressDecoder();
		const authority = getAuthorityDecoder();
		const u64 = getU64Decoder();
		let pos = offset;
		const [programId, afterProgramId] = phoenixProgram.read(bytes, pos);
		pos = afterProgramId;
		const [currentAuthority, afterCurrentAuthority] = authority.read(bytes, pos);
		pos = afterCurrentAuthority;
		const [pendingAuthority, afterPendingAuthority] = authority.read(bytes, pos);
		pos = afterPendingAuthority;
		const [maxFeeCapBps, afterMaxFeeCapBps] = u64.read(bytes, pos);
		return [{
			discriminant: GLOBAL_STATE_DISCRIMINANT,
			programId,
			currentAuthority,
			pendingAuthority,
			maxFeeCapBps
		}, afterMaxFeeCapBps + 256];
	}
}), [getConstantDecoder(FLIGHT_ACCOUNT_DISCRIMINANTS.GLOBAL_STATE)]);
const decodeGlobalState = (bytes) => getGlobalStateDecoder().decode(bytes);

//#endregion
//#region src/flight/accounts/GlobalState/fetcher.ts
const fetchGlobalState = async ({ client, address, phoenixProgramAddress, skipCache }) => {
	const resolvedAddress = address ?? await getFlightGlobalStateAddress(phoenixProgramAddress);
	return createAccountFetcher(getGlobalStateDecoder)({
		client,
		address: resolvedAddress,
		skipCache
	});
};

//#endregion
//#region src/ixs/context.ts
const buildResolvedPlaceOrderContext = (params) => ({
	exchange: {
		phoenixProgramAddress: params.phoenixProgramAddress,
		logAuthorityAddress: params.logAuthorityAddress,
		globalConfigurationAddress: params.instructionContext.exchange.globalConfig,
		perpAssetMap: params.instructionContext.exchange.perpAssetMap,
		globalTraderIndex: params.instructionContext.exchange.globalTraderIndex,
		activeTraderBuffer: params.instructionContext.exchange.activeTraderBuffer
	},
	market: {
		marketAddress: params.instructionContext.market.marketPubkey,
		splineCollection: params.instructionContext.market.splinePubkey
	},
	trader: {
		authority: params.authority,
		positionAuthority: params.positionAuthority,
		traderAccount: params.traderAccount
	}
});

//#endregion
//#region src/conditionalOrders.ts
const BPS_DENOMINATOR$3 = 10000n;
const TP_SL_MAX_SLIPPAGE_BPS = 1e3;
const executionPriceFromSlippageBps = (triggerPrice, tradeSide, slippageBps) => {
	if (!Number.isInteger(slippageBps) || slippageBps < 0) throw new Error("slippageBps must be a non-negative integer");
	const bps = BigInt(slippageBps);
	if (tradeSide === Side.Ask) {
		if (slippageBps >= 1e4) throw new Error("sell-side slippageBps must be less than 10000");
		let executionPrice = triggerPrice * (BPS_DENOMINATOR$3 - bps) / BPS_DENOMINATOR$3;
		if (slippageBps > 0 && executionPrice === triggerPrice) executionPrice -= 1n;
		if (executionPrice <= 0n) throw new Error("sell-side slippageBps resolves executionPrice to 0 ticks");
		return ticks(executionPrice);
	}
	let executionPrice = (triggerPrice * (BPS_DENOMINATOR$3 + bps) + BPS_DENOMINATOR$3 - 1n) / BPS_DENOMINATOR$3;
	if (slippageBps > 0 && executionPrice === triggerPrice) executionPrice += 1n;
	return ticks(executionPrice);
};
const buildTriggerOrderParams = (params) => ({
	triggerDirection: params.triggerDirection,
	tradeSide: params.tradeSide,
	orderKind: params.orderKind ?? StopLossOrderKind.IOC,
	triggerPrice: params.triggerPrice,
	executionPrice: resolveExecutionPrice(params)
});
const normalizeTriggerOrderParams = (params) => {
	if (params == null) return null;
	return buildTriggerOrderParams(params);
};
const buildTakeProfitStopLossTriggerOrders = (params) => {
	const tradeSide = params.primarySide === Side.Bid ? Side.Ask : Side.Bid;
	const slippageBps = params.slippageBps ?? TP_SL_MAX_SLIPPAGE_BPS;
	const takeProfit = params.takeProfitPrice == null ? null : buildTriggerOrderParams({
		triggerDirection: params.primarySide === Side.Bid ? Direction.GreaterThan : Direction.LessThan,
		tradeSide,
		orderKind: StopLossOrderKind.Limit,
		triggerPrice: params.takeProfitPrice,
		executionPrice: params.takeProfitPrice
	});
	const stopLoss = params.stopLossPrice == null ? null : buildTriggerOrderParams({
		triggerDirection: params.primarySide === Side.Bid ? Direction.LessThan : Direction.GreaterThan,
		tradeSide,
		orderKind: StopLossOrderKind.IOC,
		triggerPrice: params.stopLossPrice,
		slippageBps
	});
	return params.primarySide === Side.Bid ? {
		greaterTriggerOrder: takeProfit,
		lessTriggerOrder: stopLoss
	} : {
		greaterTriggerOrder: stopLoss,
		lessTriggerOrder: takeProfit
	};
};
const resolveExecutionPrice = (params) => {
	if (params.executionPrice != null && params.slippageBps != null) throw new Error("Provide executionPrice or slippageBps, not both");
	if (params.executionPrice != null) return params.executionPrice;
	if (params.slippageBps != null) return executionPriceFromSlippageBps(params.triggerPrice, params.tradeSide, params.slippageBps);
	if ((params.orderKind ?? StopLossOrderKind.IOC) === StopLossOrderKind.Limit) return params.triggerPrice;
	return executionPriceFromSlippageBps(params.triggerPrice, params.tradeSide, TP_SL_MAX_SLIPPAGE_BPS);
};

//#endregion
//#region src/ixs/operations.ts
const priceToTicks = (priceUsd, tickSize, baseLotsDecimals) => {
	const priceTicks = (typeof priceUsd === "bigint" ? Number(priceUsd) : priceUsd) * 1e6 / (tickSize * Math.pow(10, baseLotsDecimals));
	return BigInt(Math.floor(priceTicks));
};
const cancelOrderPriceInTicks = (order, market) => {
	if ("priceInTicks" in order && order.priceInTicks !== void 0) return ticks(order.priceInTicks);
	if (!("price" in order)) throw new Error("Cancel order requires priceInTicks or price");
	const { tickSize, baseLotsDecimals } = market;
	if (tickSize === void 0) throw new Error("Market metadata is missing tick size");
	if (baseLotsDecimals === void 0) throw new Error("Market metadata is missing base lot decimals");
	return ticks(priceToTicks(order.price, tickSize, baseLotsDecimals));
};
const createPhoenixIxOperations = (context) => {
	const buildWrappedOrder = async (params, buildInstruction) => {
		const input = {
			...await context.resolvePlaceOrderContext(params),
			...params
		};
		return context.maybeWrapOrderIx(buildInstruction(input), params.authority);
	};
	const buildWrappedLimitOrder = (params) => buildWrappedOrder(params, buildPlaceLimitOrderIxResolved);
	const buildWrappedMarketOrder = (params) => buildWrappedOrder(params, buildPlaceMarketOrderIxResolved);
	const buildWrappedMarketOrderDelegated = (params) => buildWrappedOrder(params, buildPlaceMarketOrderDelegatedIxResolved);
	const buildWrappedPostOnlyOrder = (params) => buildWrappedOrder(params, buildPlacePostOnlyOrderIxResolved);
	const resolveConditionalOrdersAccount = async (traderAccount) => getPhoenixConditionalOrdersAddress({
		traderAccount,
		phoenixProgramAddress: context.phoenixProgramAddress
	});
	const resolveHawkeyeBaseAccounts = async () => {
		const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
		return {
			phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
			globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
			globalTraderIndex: exchangeAccounts.globalTraderIndex,
			activeTraderBuffer: exchangeAccounts.activeTraderBuffer,
			perpAssetMap: exchangeAccounts.perpAssetMap
		};
	};
	const resolveHawkeyeTraderAccounts = async (params) => ({
		...await resolveHawkeyeBaseAccounts(),
		traderAccount: params.traderAccount !== void 0 ? params.traderAccount : await context.resolveTraderAccount({
			authority: params.authority,
			traderPdaIndex: params.traderPdaIndex,
			traderSubaccountIndex: params.traderSubaccountIndex
		})
	});
	const resolveHawkeyeAssetId = async (params) => {
		if (params.assetId !== void 0) return params.assetId;
		if (!params.symbol) throw new Error("symbol or assetId is required for this Hawkeye view");
		return (await context.resolveMarketContext(params.symbol)).assetId;
	};
	const resolveHawkeyeBboAccounts = async (params) => {
		const [baseAccounts, market] = await Promise.all([resolveHawkeyeBaseAccounts(), context.resolveMarketContext(params.symbol)]);
		return {
			...baseAccounts,
			orderbook: market.marketAddress,
			splineCollection: market.splineCollection
		};
	};
	const buildCreateConditionalOrdersAccount = async (params) => {
		const [logAuthorityAddress, globalConfigurationAddress, traderAccount] = await Promise.all([
			context.resolveLogAuthorityAddress(),
			context.resolveGlobalConfigurationAddress(),
			context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			})
		]);
		return buildCreateConditionalOrdersAccountIx({
			programAddress: context.phoenixProgramAddress,
			logAuthorityAddress,
			globalConfigurationAddress,
			payer: params.payer ?? params.authority,
			traderWallet: params.positionAuthority ?? params.authority,
			traderAccount,
			traderConditionalOrders: await resolveConditionalOrdersAccount(traderAccount),
			capacity: params.capacity ?? 32
		});
	};
	const buildWrappedPositionConditionalOrder = async (params) => {
		const [exchangeAccounts, market, traderAccount] = await Promise.all([
			context.resolveExchangeInstructionAccounts(),
			context.resolveMarketContext(params.symbol),
			context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			})
		]);
		return context.maybeWrapOrderIx(buildPlacePositionConditionalOrderIx({
			programAddress: exchangeAccounts.phoenixProgramAddress,
			logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
			globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
			payer: params.payer ?? params.authority,
			traderAccount,
			perpAssetMap: exchangeAccounts.perpAssetMap,
			globalTraderIndex: exchangeAccounts.globalTraderIndex,
			activeTraderBuffer: exchangeAccounts.activeTraderBuffer,
			orderbook: market.marketAddress,
			splineCollection: market.splineCollection,
			traderWallet: params.positionAuthority ?? params.authority,
			traderConditionalOrders: await resolveConditionalOrdersAccount(traderAccount),
			assetId: market.assetId,
			greaterTriggerOrder: normalizeTriggerOrderParams(params.greaterTriggerOrder),
			lessTriggerOrder: normalizeTriggerOrderParams(params.lessTriggerOrder),
			sizeBaseLots: params.sizeBaseLots ?? null,
			sizePercent: params.sizePercent ?? null
		}), params.authority);
	};
	const buildWrappedAttachedConditionalOrder = async (params) => {
		const [exchangeAccounts, market, traderAccount] = await Promise.all([
			context.resolveExchangeInstructionAccounts(),
			context.resolveMarketContext(params.symbol),
			context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			})
		]);
		return context.maybeWrapOrderIx(buildPlaceAttachedConditionalOrderIx({
			programAddress: exchangeAccounts.phoenixProgramAddress,
			logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
			globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
			traderAccount,
			traderWallet: params.positionAuthority ?? params.authority,
			orderbook: market.marketAddress,
			traderConditionalOrders: await resolveConditionalOrdersAccount(traderAccount),
			payer: params.payer ?? params.authority,
			globalTraderIndex: exchangeAccounts.globalTraderIndex,
			activeTraderBuffer: exchangeAccounts.activeTraderBuffer,
			orderId: params.orderId,
			assetId: market.assetId,
			greaterTriggerOrder: normalizeTriggerOrderParams(params.greaterTriggerOrder),
			lessTriggerOrder: normalizeTriggerOrderParams(params.lessTriggerOrder)
		}), params.authority);
	};
	const buildWrappedLimitOrderWithConditionals = async (params) => {
		const [exchangeAccounts, market, traderAccount] = await Promise.all([
			context.resolveExchangeInstructionAccounts(),
			context.resolveMarketContext(params.symbol),
			context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			})
		]);
		return context.maybeWrapOrderIx(buildPlaceLimitOrderWithConditionalsIx({
			programAddress: exchangeAccounts.phoenixProgramAddress,
			logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
			globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
			traderWallet: params.positionAuthority ?? params.authority,
			traderAccount,
			perpAssetMap: exchangeAccounts.perpAssetMap,
			globalTraderIndex: exchangeAccounts.globalTraderIndex,
			activeTraderBuffer: exchangeAccounts.activeTraderBuffer,
			orderbook: market.marketAddress,
			splineCollection: market.splineCollection,
			payer: params.payer ?? params.authority,
			traderConditionalOrders: await resolveConditionalOrdersAccount(traderAccount),
			orderPacket: params.orderPacket,
			slot: params.slot,
			greaterTriggerOrder: normalizeTriggerOrderParams(params.greaterTriggerOrder),
			lessTriggerOrder: normalizeTriggerOrderParams(params.lessTriggerOrder)
		}), params.authority);
	};
	return {
		orderPackets: context.orderPackets,
		buildCancelAll: async (params) => buildCancelAllIxResolved(await context.resolvePlaceOrderContext(params)),
		buildCancelOrdersById: async (params) => {
			const [exchangeAccounts, market, traderAccount] = await Promise.all([
				context.resolveExchangeInstructionAccounts(),
				context.resolveMarketContext(params.symbol),
				context.resolveTraderAccount({
					authority: params.authority,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			]);
			return buildCancelOrdersByIdIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				market: {
					marketAddress: market.marketAddress,
					splineCollection: market.splineCollection
				},
				trader: {
					authority: params.authority,
					positionAuthority: params.positionAuthority,
					traderAccount
				},
				orderIds: params.orders.map((order) => ({
					nodePointer: null,
					orderId: {
						priceInTicks: cancelOrderPriceInTicks(order, market),
						orderSequenceNumber: BigInt(order.orderSequenceNumber)
					}
				}))
			});
		},
		buildCancelUpTo: async (params) => buildCancelUpToIxResolved({
			...await context.resolvePlaceOrderContext(params),
			side: params.side,
			numOrdersToCancel: params.numOrdersToCancel,
			tickLimit: params.tickLimit
		}),
		buildUncrossCrank: async (params) => {
			const [exchangeAccounts, market] = await Promise.all([context.resolveExchangeInstructionAccounts(), context.resolveMarketContext(params.symbol)]);
			return buildUncrossCrankIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				market: {
					marketAddress: market.marketAddress,
					splineCollection: market.splineCollection
				},
				matchLimit: params.matchLimit
			});
		},
		buildCancelStopLoss: async (params) => {
			const [exchangeAccounts, market, traderAccount] = await Promise.all([
				context.resolveExchangeInstructionAccounts(),
				context.resolveMarketContext(params.symbol),
				context.resolveTraderAccount({
					authority: params.authority,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			]);
			const stopLossAccount = await context.resolveStopLossAddress({
				traderAccount,
				assetId: BigInt(market.assetId)
			});
			return buildCancelStopLossIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress
				},
				trader: {
					authority: params.authority,
					funder: params.funder,
					traderAccount,
					stopLossAccount
				},
				executionDirection: params.executionDirection
			});
		},
		buildCreateConditionalOrdersAccount,
		buildCreateEscrowRequest: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const senderPdaIndex = params.senderPdaIndex ?? 0;
			const senderSubaccountIndex = params.senderSubaccountIndex ?? 0;
			const receiverPdaIndex = params.receiverPdaIndex ?? 0;
			const receiverSubaccountIndex = params.receiverSubaccountIndex ?? 0;
			const [senderTraderAccount, receiverTraderAccount, receiverEscrow, permissionAccount] = await Promise.all([
				context.resolveTraderAccount({
					authority: params.senderAuthority,
					traderPdaIndex: senderPdaIndex,
					traderSubaccountIndex: senderSubaccountIndex
				}),
				context.resolveTraderAccount({
					authority: params.receiverAuthority,
					traderPdaIndex: receiverPdaIndex,
					traderSubaccountIndex: receiverSubaccountIndex
				}),
				context.resolveEscrowAddress(params.receiverAuthority),
				context.resolvePermissionAddress({
					permissionAuthority: params.receiverAuthority,
					delegatedKey: params.senderAuthority
				})
			]);
			return buildCreateEscrowRequestIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				sender: {
					authority: params.senderAuthority,
					traderAccount: senderTraderAccount,
					traderPdaIndex: senderPdaIndex,
					traderSubaccountIndex: senderSubaccountIndex
				},
				receiver: {
					authority: params.receiverAuthority,
					traderAccount: receiverTraderAccount,
					escrowAddress: receiverEscrow,
					permissionAddress: permissionAccount,
					traderPdaIndex: receiverPdaIndex,
					traderSubaccountIndex: receiverSubaccountIndex
				},
				actions: params.actions,
				lastValidSlot: params.lastValidSlot
			});
		},
		buildDelegateTrader: async (params) => buildDelegateTraderIxResolved({
			exchange: {
				phoenixProgramAddress: context.phoenixProgramAddress,
				logAuthorityAddress: await context.resolveLogAuthorityAddress(),
				globalConfigurationAddress: await context.resolveGlobalConfigurationAddress()
			},
			trader: {
				authority: params.traderWallet,
				traderAccount: await context.resolveTraderAccount({
					authority: params.traderWallet,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			},
			newPositionAuthority: params.newPositionAuthority
		}),
		buildOnboardTraderDelegated: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const traderAccount = await context.resolveTraderAccount({
				authority: params.traderAuthority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			});
			return buildOnboardTraderDelegatedIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				trader: {
					authority: params.authority,
					permissionAccount: params.permissionAccount,
					traderAccount
				}
			});
		},
		buildPlaceLimitOrder: buildWrappedLimitOrder,
		buildPlaceMarketOrder: buildWrappedMarketOrder,
		buildPlaceMarketOrderDelegated: buildWrappedMarketOrderDelegated,
		buildPlacePositionConditionalOrder: buildWrappedPositionConditionalOrder,
		buildPlaceAttachedConditionalOrder: buildWrappedAttachedConditionalOrder,
		buildPlaceLimitOrderWithConditionals: buildWrappedLimitOrderWithConditionals,
		buildPlacePostOnlyOrder: buildWrappedPostOnlyOrder,
		placeLimitOrder: buildWrappedLimitOrder,
		placeMarketOrder: buildWrappedMarketOrder,
		placeMarketOrderDelegated: buildWrappedMarketOrderDelegated,
		placePositionConditionalOrder: buildWrappedPositionConditionalOrder,
		placePostOnlyOrder: buildWrappedPostOnlyOrder,
		buildDepositFunds: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const [traderAccount, { phoenixTokenAccount }] = await Promise.all([context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			}), context.resolveTraderTokenAccounts(params.authority, {
				canonicalMint: exchangeAccounts.canonicalMint,
				usdcMint: exchangeAccounts.usdcMint
			})]);
			return buildDepositFundsIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					canonicalMint: exchangeAccounts.canonicalMint,
					globalVault: exchangeAccounts.globalVault,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				trader: {
					authority: params.authority,
					traderAccount,
					traderTokenAccount: phoenixTokenAccount,
					permissionAddress: params.permissionAddress
				},
				amount: params.amount
			});
		},
		buildWithdrawFunds: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const [traderAccount, { phoenixTokenAccount }] = await Promise.all([context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			}), context.resolveTraderTokenAccounts(params.authority, {
				canonicalMint: exchangeAccounts.canonicalMint,
				usdcMint: exchangeAccounts.usdcMint
			})]);
			return buildWithdrawFundsIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					canonicalMint: exchangeAccounts.canonicalMint,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalVault: exchangeAccounts.globalVault,
					withdrawQueue: exchangeAccounts.withdrawQueue,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				trader: {
					authority: params.authority,
					traderAccount,
					destinationTokenAccount: phoenixTokenAccount
				},
				amount: params.amount
			});
		},
		buildTransferCollateral: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const [srcTraderAccount, dstTraderAccount] = await Promise.all([context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.srcSubaccountIndex
			}), context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.dstSubaccountIndex
			})]);
			return buildTransferCollateralIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				trader: {
					authority: params.authority,
					positionAuthority: params.positionAuthority,
					permissionAddress: params.permissionAddress,
					srcTraderAccount,
					dstTraderAccount
				},
				amount: params.amount
			});
		},
		buildTransferCollateralChildToParent: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const [childTraderAccount, parentTraderAccount] = await Promise.all([context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.childSubaccountIndex
			}), context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: 0
			})]);
			return buildTransferCollateralChildToParentIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				trader: {
					authority: params.authority,
					positionAuthority: params.positionAuthority,
					childTraderAccount,
					parentTraderAccount
				}
			});
		},
		buildEmberDeposit: async (params) => {
			const [exchangeAccounts, emberAccounts] = await Promise.all([context.resolveExchangeInstructionAccounts(), context.resolveEmberAccounts()]);
			const { phoenixTokenAccount, usdcTokenAccount } = await context.resolveTraderTokenAccounts(params.authority, {
				canonicalMint: exchangeAccounts.canonicalMint,
				usdcMint: exchangeAccounts.usdcMint
			});
			return buildEmberDepositIxResolved({
				exchange: {
					usdcMint: exchangeAccounts.usdcMint,
					canonicalMint: exchangeAccounts.canonicalMint,
					emberState: emberAccounts.emberState,
					emberVault: emberAccounts.emberVault
				},
				trader: {
					authority: params.authority,
					usdcTokenAccount,
					phoenixTokenAccount
				},
				amount: params.amount
			});
		},
		buildEmberWithdraw: async (params) => {
			const [exchangeAccounts, emberAccounts] = await Promise.all([context.resolveExchangeInstructionAccounts(), context.resolveEmberAccounts()]);
			const { phoenixTokenAccount, usdcTokenAccount } = await context.resolveTraderTokenAccounts(params.authority, {
				canonicalMint: exchangeAccounts.canonicalMint,
				usdcMint: exchangeAccounts.usdcMint
			});
			return buildEmberWithdrawIxResolved({
				exchange: {
					usdcMint: exchangeAccounts.usdcMint,
					canonicalMint: exchangeAccounts.canonicalMint,
					emberState: emberAccounts.emberState,
					emberVault: emberAccounts.emberVault
				},
				trader: {
					authority: params.authority,
					usdcTokenAccount,
					phoenixTokenAccount
				},
				amount: params.amount
			});
		},
		buildPlaceStopLoss: async (params) => {
			const [exchangeAccounts, market, traderAccount] = await Promise.all([
				context.resolveExchangeInstructionAccounts(),
				context.resolveMarketContext(params.symbol),
				context.resolveTraderAccount({
					authority: params.authority,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			]);
			const stopLossAccount = await context.resolveStopLossAddress({
				traderAccount,
				assetId: BigInt(market.assetId)
			});
			const triggerOrder = buildTriggerOrderParams({
				triggerDirection: params.executionDirection,
				tradeSide: params.tradeSide,
				orderKind: params.orderKind,
				triggerPrice: ticks(params.triggerPrice),
				executionPrice: params.executionPrice == null ? params.executionPrice : ticks(params.executionPrice),
				slippageBps: params.slippageBps
			});
			return context.maybeWrapOrderIx(buildPlaceStopLossIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				market: {
					marketAddress: market.marketAddress,
					splineCollection: market.splineCollection
				},
				trader: {
					authority: params.authority,
					funder: params.payer,
					positionAuthority: params.positionAuthority,
					traderAccount
				},
				stopLossAccount,
				triggerPrice: triggerOrder.triggerPrice,
				executionPrice: triggerOrder.executionPrice,
				tradeSide: triggerOrder.tradeSide,
				executionDirection: triggerOrder.triggerDirection,
				orderKind: triggerOrder.orderKind
			}), params.authority);
		},
		buildRegisterTrader: async (params) => {
			const traderPdaIndex = params.traderPdaIndex ?? 0;
			if (traderPdaIndex !== 0) throw new Error("Non-zero traderPdaIndex is not yet supported.");
			const traderSubaccountIndex = params.marginType === MarginType.Isolated ? params.traderSubaccountIndex : 0;
			if (params.marginType === MarginType.Isolated) {
				if (traderSubaccountIndex === void 0) throw new Error("Trader subaccount index is required for isolated margin");
				if (traderSubaccountIndex === 0) throw new Error("Trader subaccount index 0 is reserved for cross margin");
			}
			if ((traderSubaccountIndex ?? 0) > MAX_SUBACCOUNTS) throw new Error("Trader subaccount index is out of bounds");
			const traderAccount = await context.resolveTraderAccount({
				authority: params.authority,
				traderPdaIndex,
				traderSubaccountIndex: traderSubaccountIndex ?? 0
			});
			if (await context.accountExists(traderAccount)) throw new Error(params.marginType === MarginType.Isolated ? "Isolated margin trader account already exists" : "Cross-margin trader account already exists");
			return buildRegisterTraderIxResolved({
				exchange: {
					phoenixProgramAddress: context.phoenixProgramAddress,
					logAuthorityAddress: await context.resolveLogAuthorityAddress(),
					globalConfigurationAddress: await context.resolveGlobalConfigurationAddress()
				},
				trader: {
					payer: params.feePayer ?? params.authority,
					authority: params.authority,
					traderAccount
				},
				maxPositions: BigInt(toMaxPositions(params.marginType)),
				traderPreferenceBits: params.traderPreferenceBits,
				traderPreferences: params.traderPreferences,
				disableCollateralSweep: params.disableCollateralSweep,
				traderPdaIndex,
				traderSubaccountIndex: traderSubaccountIndex ?? 0
			});
		},
		buildSyncParentToChild: async (params) => {
			const exchangeAccounts = await context.resolveExchangeInstructionAccounts();
			const [parentTraderAccount, childTraderAccount] = await Promise.all([context.resolveTraderAccount({
				authority: params.traderWallet,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: 0
			}), context.resolveTraderAccount({
				authority: params.traderWallet,
				traderPdaIndex: params.traderPdaIndex,
				traderSubaccountIndex: params.traderSubaccountIndex
			})]);
			return buildSyncParentToChildIxResolved({
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					globalTraderIndex: exchangeAccounts.globalTraderIndex
				},
				trader: {
					authority: params.traderWallet,
					parentTraderAccount,
					childTraderAccount
				}
			});
		},
		buildDepositIxs: async (params) => {
			const [exchangeAccounts, emberAccounts, traderAccount] = await Promise.all([
				context.resolveExchangeInstructionAccounts(),
				context.resolveEmberAccounts(),
				context.resolveTraderAccount({
					authority: params.authority,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			]);
			const { phoenixTokenAccount, usdcTokenAccount } = await context.resolveTraderTokenAccounts(params.authority, {
				canonicalMint: exchangeAccounts.canonicalMint,
				usdcMint: exchangeAccounts.usdcMint
			});
			return buildDepositIxsResolved({
				feePayer: params.feePayer,
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					canonicalMint: exchangeAccounts.canonicalMint,
					usdcMint: exchangeAccounts.usdcMint,
					globalVault: exchangeAccounts.globalVault,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer,
					emberState: emberAccounts.emberState,
					emberVault: emberAccounts.emberVault
				},
				trader: {
					authority: params.authority,
					traderAccount,
					usdcTokenAccount,
					phoenixTokenAccount
				},
				amount: params.amount
			});
		},
		buildWithdrawIxs: async (params) => {
			const [exchangeAccounts, emberAccounts, traderAccount] = await Promise.all([
				context.resolveExchangeInstructionAccounts(),
				context.resolveEmberAccounts(),
				context.resolveTraderAccount({
					authority: params.authority,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			]);
			const { phoenixTokenAccount, usdcTokenAccount } = await context.resolveTraderTokenAccounts(params.authority, {
				canonicalMint: exchangeAccounts.canonicalMint,
				usdcMint: exchangeAccounts.usdcMint
			});
			return buildWithdrawIxsResolved({
				feePayer: params.feePayer,
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					canonicalMint: exchangeAccounts.canonicalMint,
					usdcMint: exchangeAccounts.usdcMint,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalVault: exchangeAccounts.globalVault,
					withdrawQueue: exchangeAccounts.withdrawQueue,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer,
					emberState: emberAccounts.emberState,
					emberVault: emberAccounts.emberVault
				},
				trader: {
					authority: params.authority,
					traderAccount,
					usdcTokenAccount,
					phoenixTokenAccount
				},
				amount: params.amount
			});
		},
		buildHawkeyeViewMargin: async (params) => buildHawkeyeViewMarginIx(await resolveHawkeyeTraderAccounts(params)),
		buildHawkeyeViewMarginForAsset: async (params) => buildHawkeyeViewMarginForAssetIx({
			...await resolveHawkeyeTraderAccounts(params),
			assetId: await resolveHawkeyeAssetId(params)
		}),
		buildHawkeyeViewLiquidationPrice: async (params) => buildHawkeyeViewLiquidationPriceIx({
			...await resolveHawkeyeTraderAccounts(params),
			assetId: await resolveHawkeyeAssetId(params)
		}),
		buildHawkeyeViewBbo: async (params) => buildHawkeyeViewBboIx(await resolveHawkeyeBboAccounts(params)),
		buildHawkeyeViewFunding: async (params) => buildHawkeyeViewFundingIx({
			...await resolveHawkeyeTraderAccounts(params),
			assetId: await resolveHawkeyeAssetId(params)
		})
	};
};

//#endregion
//#region src/ixs/client.ts
const IX_METHOD_NAMES = [
	"buildCancelAll",
	"buildCancelOrdersById",
	"buildCancelUpTo",
	"buildUncrossCrank",
	"buildCancelStopLoss",
	"buildCreateConditionalOrdersAccount",
	"buildCreateEscrowRequest",
	"buildDelegateTrader",
	"buildOnboardTraderDelegated",
	"buildPlaceAttachedConditionalOrder",
	"buildPlaceLimitOrder",
	"buildPlaceLimitOrderWithConditionals",
	"buildPlaceMarketOrder",
	"buildPlaceMarketOrderDelegated",
	"buildPlacePositionConditionalOrder",
	"buildPlacePostOnlyOrder",
	"placeLimitOrder",
	"placeMarketOrder",
	"placeMarketOrderDelegated",
	"placePositionConditionalOrder",
	"placePostOnlyOrder",
	"buildDepositFunds",
	"buildWithdrawFunds",
	"buildTransferCollateral",
	"buildTransferCollateralChildToParent",
	"buildEmberDeposit",
	"buildEmberWithdraw",
	"buildPlaceStopLoss",
	"buildRegisterTrader",
	"buildSyncParentToChild",
	"buildDepositIxs",
	"buildWithdrawIxs",
	"buildHawkeyeViewMargin",
	"buildHawkeyeViewMarginForAsset",
	"buildHawkeyeViewLiquidationPrice",
	"buildHawkeyeViewBbo",
	"buildHawkeyeViewFunding"
];
const summarizeIxParams = (params) => {
	if (!params || typeof params !== "object") return {};
	const input = params;
	const summary = {};
	for (const key of [
		"symbol",
		"authority",
		"traderAuthority",
		"traderWallet",
		"positionAuthority",
		"permissionAuthority",
		"permissionAccount",
		"delegatedKey",
		"traderPdaIndex",
		"traderSubaccountIndex",
		"subaccountIndex",
		"amount",
		"feePayer",
		"side",
		"numOrdersToCancel",
		"tickLimit",
		"matchLimit"
	]) if (key in input) summary[key] = input[key];
	if ("orderPacket" in input) {
		const packet = input.orderPacket;
		if (packet && typeof packet === "object") {
			const orderPacket = packet;
			summary.orderPacketKeys = Object.keys(orderPacket).sort();
			if ("side" in orderPacket) summary.side = orderPacket.side;
		}
	}
	return summary;
};
const withIxDebugLogging = (client) => {
	const wrapped = { ...client };
	const wrappedRecord = wrapped;
	for (const method of IX_METHOD_NAMES) {
		const original = client[method];
		wrappedRecord[method] = async (params) => {
			const startedAt = Date.now();
			debugRise("ix", `${String(method)}:start`, summarizeIxParams(params));
			try {
				const result = await original(params);
				debugRise("ix", `${String(method)}:done`, {
					durationMs: Date.now() - startedAt,
					...summarizeIxParams(params)
				});
				return result;
			} catch (error) {
				debugRise("ix", `${String(method)}:error`, {
					durationMs: Date.now() - startedAt,
					...summarizeIxParams(params),
					...summarizeDebugError(error)
				});
				throw error;
			}
		};
	}
	return wrapped;
};
const getInstructionContextOrThrow = async (exchange, symbol) => {
	debugRise("ix", "exchange.ready:instructionContext", { symbol });
	await exchange.ready();
	const context = exchange.instructionContext(symbol);
	if (context) return context;
	const availableSymbols = exchange.snapshot().markets.map((market) => market.symbol).join(", ");
	throw new Error(`Unknown market symbol '${symbol}'. Available symbols: ${availableSymbols}`);
};
const getExchangeSnapshot = async (exchange) => {
	debugRise("ix", "exchange.ready:exchangeSnapshot");
	await exchange.ready();
	return exchange.snapshot().exchange;
};
const createPhoenixIxClient = (config) => {
	const phoenixProgramAddress = config.pda.getProgramAddress();
	const logAuthorityAddressPromise = config.pda.getLogAuthorityAddress({ phoenixProgramAddress });
	const emberStatePromise = config.pda.getEmberStateAddress({ phoenixProgramAddress });
	const emberVaultPromise = config.pda.getEmberVaultAddress({ phoenixProgramAddress });
	const resolveContext = async (params) => {
		const [instructionContext, logAuthorityAddress, traderAccount] = await Promise.all([
			getInstructionContextOrThrow(config.exchange, params.symbol),
			logAuthorityAddressPromise,
			config.pda.getTraderAddress({
				authority: params.authority,
				traderPdaIndex: params.traderPdaIndex ?? 0,
				subaccountIndex: params.traderSubaccountIndex ?? 0,
				phoenixProgramAddress
			})
		]);
		return buildResolvedPlaceOrderContext({
			instructionContext,
			phoenixProgramAddress,
			logAuthorityAddress,
			authority: params.authority,
			positionAuthority: params.positionAuthority,
			traderAccount
		});
	};
	const resolveMarketContext = async (symbol) => {
		const instructionContext = await getInstructionContextOrThrow(config.exchange, symbol);
		return {
			assetId: instructionContext.market.assetId,
			marketAddress: instructionContext.market.marketPubkey,
			splineCollection: instructionContext.market.splinePubkey,
			tickSize: instructionContext.market.tickSize,
			baseLotsDecimals: instructionContext.market.baseLotsDecimals
		};
	};
	const resolveExchangeInstructionAccounts = async () => {
		const [exchangeSnapshot, logAuthorityAddress] = await Promise.all([getExchangeSnapshot(config.exchange), logAuthorityAddressPromise]);
		return {
			phoenixProgramAddress,
			logAuthorityAddress,
			globalConfigurationAddress: exchangeSnapshot.globalConfig,
			canonicalMint: exchangeSnapshot.canonicalMint,
			usdcMint: exchangeSnapshot.usdcMint,
			perpAssetMap: exchangeSnapshot.perpAssetMap,
			globalVault: exchangeSnapshot.globalVault,
			withdrawQueue: exchangeSnapshot.withdrawQueue,
			globalTraderIndex: exchangeSnapshot.globalTraderIndex,
			activeTraderBuffer: exchangeSnapshot.activeTraderBuffer
		};
	};
	const resolveEmberAccounts = async () => {
		const [emberState, emberVault] = await Promise.all([emberStatePromise, emberVaultPromise]);
		return {
			emberState,
			emberVault
		};
	};
	const resolveTraderAccount = async (params) => config.pda.getTraderAddress({
		authority: params.authority,
		traderPdaIndex: params.traderPdaIndex ?? 0,
		subaccountIndex: params.traderSubaccountIndex ?? 0,
		phoenixProgramAddress
	});
	const resolveFlightFeeCollectorTraderAddress = async (builderAuthority, traderPdaIndex, subaccountIndex) => {
		if (!config.flight) throw new Error("Flight routing is not configured for this client");
		const rpc = config.rpc;
		if (rpc?.available) try {
			const builderState = await fetchBuilderState({
				client: {
					fetchAccount: (address) => rpc.accounts.fetchAccount(address),
					_cacheEnabled: false
				},
				authority: builderAuthority,
				phoenixProgramAddress,
				skipCache: true
			});
			if (builderState.isActive) return builderState.traderKey;
		} catch (error) {
			debugRise("ix", "flight.resolveFeeCollector:builderStateMiss", {
				builderAuthority,
				traderPdaIndex,
				subaccountIndex,
				...summarizeDebugError(error)
			});
		}
		return config.pda.getTraderAddress({
			authority: builderAuthority,
			traderPdaIndex,
			subaccountIndex,
			phoenixProgramAddress
		});
	};
	const maybeWrapOrderIx = async (instruction, authority) => {
		if (!config.flight) return instruction;
		debugRise("ix", "flight.wrap:start", { authority });
		return await wrapInstructionWithFlight({
			phoenixInstruction: instruction,
			authority,
			phoenixProgramAddress,
			flight: config.flight,
			resolveFeeCollectorTraderAddress: (traderPdaIndex, subaccountIndex) => resolveFlightFeeCollectorTraderAddress(config.flight.builderAuthority, traderPdaIndex, subaccountIndex)
		});
	};
	const resolveTraderTokenAccounts = async (authority, params) => {
		const [phoenixTokenAccount, usdcTokenAccount] = await Promise.all([config.pda.getTraderTokenAccountAddress({
			authority,
			mint: params.canonicalMint
		}), config.pda.getTraderTokenAccountAddress({
			authority,
			mint: params.usdcMint
		})]);
		return {
			phoenixTokenAccount,
			usdcTokenAccount
		};
	};
	const accountExists = async (address) => {
		if (!config.rpc?.available) return false;
		try {
			await config.rpc.accounts.fetchAccount(address);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (message.includes(`Account ${address} was not returned from RPC`) || message.includes("RPC getAccountInfo failed")) return false;
			throw error;
		}
	};
	return withIxDebugLogging(createPhoenixIxOperations({
		orderPackets: config.orderPackets,
		phoenixProgramAddress,
		resolvePlaceOrderContext: resolveContext,
		resolveMarketContext,
		resolveExchangeInstructionAccounts,
		resolveTraderAccount,
		resolveTraderTokenAccounts,
		resolveEmberAccounts,
		resolveLogAuthorityAddress: () => logAuthorityAddressPromise,
		resolveGlobalConfigurationAddress: () => config.pda.getGlobalConfigurationAddress({ phoenixProgramAddress }),
		resolveEscrowAddress: (authority) => config.pda.getEscrowAddress({
			authority,
			phoenixProgramAddress
		}),
		resolvePermissionAddress: ({ permissionAuthority, delegatedKey }) => config.pda.getPermissionAddress({
			permissionAuthority,
			delegatedKey,
			phoenixProgramAddress
		}),
		resolveStopLossAddress: ({ traderAccount, assetId }) => config.pda.getStopLossAddress({
			traderAccount,
			assetId,
			phoenixProgramAddress
		}),
		maybeWrapOrderIx,
		accountExists
	}));
};

//#endregion
//#region src/client.ts
const DEFAULT_TIMEOUT = 3e4;
const DEFAULT_CLIENT_WS_IDLE_CLOSE_MS = 3e4;
const AUTH_RETRYABLE_CODES = new Set([
	"missing_access_token",
	"invalid_access_token",
	"access_token_expired",
	"access_jti_mismatch",
	"session_missing"
]);
const summarizeRequestBody = (body) => {
	if (body === void 0) return;
	if (body === null) return { bodyType: "null" };
	if (Array.isArray(body)) return {
		bodyType: "array",
		bodyLength: body.length
	};
	if (typeof body === "object") return {
		bodyType: "object",
		bodyKeys: Object.keys(body).sort()
	};
	return { bodyType: typeof body };
};
const parseErrorPayload = async (response) => {
	const text = await response.text().catch(() => "");
	if (!text.trim()) return {};
	try {
		const parsed = JSON.parse(text);
		return {
			code: typeof parsed.error === "string" ? parsed.error : void 0,
			message: typeof parsed.message === "string" ? parsed.message : void 0,
			body: parsed
		};
	} catch {
		return {};
	}
};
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
var PhoenixHttpClient = class {
	apiUrl;
	timeout;
	extraHeaders;
	rateLimitRetry;
	authRuntime;
	pda;
	candlesClient;
	collateralClient;
	exchangeClient;
	fundingClient;
	inviteClient;
	marketsClient;
	notificationsClient;
	orderbookClient;
	ordersClient;
	tradersClient;
	tradesClient;
	constructor(config = {}) {
		this.apiUrl = resolvePhoenixApiUrl(config);
		this.timeout = config.timeout ?? DEFAULT_TIMEOUT;
		this.extraHeaders = config.extraHeaders;
		this.rateLimitRetry = resolveRateLimitRetryConfig(config.rateLimitRetry);
		this.pda = createPhoenixPdaClient({
			phoenixEnv: config.phoenixEnv,
			addresses: config.addresses,
			programAddress: config.programAddress,
			cache: config.pdaCache
		});
		if (config.authConfig && !config.auth) throw new Error("authConfig requires auth: true");
		this.authRuntime = config.auth ? new RiseAuthRuntime(this.apiUrl, this.timeout, config.authConfig ?? {}) : void 0;
		this.candlesClient = new V1CandlesClient(this);
		this.collateralClient = new V1CollateralClient(this);
		this.exchangeClient = new V1ExchangeClient(this);
		this.fundingClient = new V1FundingClient(this);
		this.inviteClient = new V1InviteClient(this);
		this.marketsClient = new V1MarketsClient(this);
		this.notificationsClient = new V1NotificationsClient(this);
		this.orderbookClient = new V1OrderbookClient(this);
		const flightConfig = config.flight;
		this.ordersClient = new V1OrdersClient(this, flightConfig ? { defaultFlight: {
			config: flightConfig,
			resolveFeeCollectorTraderAddress: (builderAuthority) => this.pda.getTraderAddress({
				authority: builderAuthority ?? flightConfig.builderAuthority,
				traderPdaIndex: flightConfig.builderPdaIndex ?? 0,
				subaccountIndex: flightConfig.builderSubaccountIndex ?? 0,
				phoenixProgramAddress: this.pda.getProgramAddress()
			})
		} } : void 0);
		this.tradersClient = new V1TradersClient(this);
		this.tradesClient = new V1TradesClient(this);
	}
	async performFetch(url, method, headers, body, controller) {
		try {
			return await globalThis.fetch(url.toString(), {
				method,
				headers,
				body,
				signal: controller.signal
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : "unknown network error";
			throw new Error(`Failed to connect to the Phoenix HTTP API (${method} ${url.toString()}): ${message}`, { cause: error });
		}
	}
	async resolveExtraHeaders() {
		if (!this.extraHeaders) return {};
		return await this.extraHeaders() ?? {};
	}
	async fetch(method, endpoint, options, body) {
		const url = new URL(`${this.apiUrl}${endpoint}`);
		if (options?.params) appendQueryParams(url, options.params);
		const startedAt = Date.now();
		const authMode = options?.auth ?? "optional";
		const authEnabled = authMode !== "disabled" && this.authRuntime !== void 0;
		const session = authEnabled ? await this.authRuntime?.maybeGetSession() : void 0;
		if (authEnabled && authMode === "required" && !session) throw new PhoenixAuthError("Authenticated request requires a valid auth session", "no_auth_session");
		const requestBody = body !== void 0 ? JSON.stringify(body) : void 0;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.timeout);
		try {
			debugRise("http", "request:start", {
				method: method.toUpperCase(),
				url: url.toString(),
				auth: authMode,
				hasSession: Boolean(session),
				routeId: options?.routeId,
				params: options?.params instanceof URLSearchParams ? options.params.toString() : options?.params,
				...summarizeRequestBody(body)
			});
			const baseHeaders = {
				...getPhoenixClientHeader(),
				...await this.resolveExtraHeaders(),
				...options?.headers
			};
			if (requestBody !== void 0) baseHeaders["content-type"] = "application/json";
			const execute = async (authorization) => {
				const headers = { ...baseHeaders };
				if (authorization) headers.Authorization = authorization;
				return this.performFetch(url, method, headers, requestBody, controller);
			};
			let authorizedResponse = await execute(session ? `Bearer ${session.accessToken}` : void 0);
			debugRise("http", "request:response", {
				method: method.toUpperCase(),
				url: url.toString(),
				status: authorizedResponse.status,
				durationMs: Date.now() - startedAt
			});
			let rateLimitRetries = 0;
			let totalRateLimitWaitMs = 0;
			while (authorizedResponse.status === 429 && this.rateLimitRetry !== null && isRateLimitRetryableMethod(method) && rateLimitRetries < this.rateLimitRetry.maxRetries) {
				const retry = rateLimitRetryDecision(authorizedResponse, this.rateLimitRetry, totalRateLimitWaitMs);
				if (retry.kind === "exhausted") {
					debugRise("http", "request:retry-after-exhausted", {
						method: method.toUpperCase(),
						url: url.toString(),
						status: authorizedResponse.status,
						waitMs: retry.waitMs,
						nextTotalWaitMs: retry.nextTotalWaitMs,
						totalWaitMs: totalRateLimitWaitMs,
						maxTotalWaitMs: this.rateLimitRetry.maxTotalWaitMs,
						retryAfterSeconds: retry.retryAfterSeconds
					});
					break;
				}
				debugRise("http", "request:retry-after", {
					method: method.toUpperCase(),
					url: url.toString(),
					status: authorizedResponse.status,
					waitMs: retry.waitMs,
					attempt: rateLimitRetries + 2,
					retryAfterSeconds: retry.retryAfterSeconds
				});
				await new Promise((resolve) => setTimeout(resolve, retry.waitMs));
				totalRateLimitWaitMs = retry.nextTotalWaitMs;
				rateLimitRetries += 1;
				authorizedResponse = await execute(session ? `Bearer ${session.accessToken}` : void 0);
				debugRise("http", "request:retry-response", {
					method: method.toUpperCase(),
					url: url.toString(),
					status: authorizedResponse.status,
					durationMs: Date.now() - startedAt,
					attempt: rateLimitRetries + 1
				});
			}
			if (authorizedResponse.status === 429) setRateLimitRetryAttempts(authorizedResponse, rateLimitRetries + 1);
			if (authEnabled && session && (authorizedResponse.status === 401 || authorizedResponse.status === 403 || authorizedResponse.status === 4401 || authorizedResponse.status === 4403)) {
				const { code } = await parseErrorPayload(authorizedResponse.clone());
				if (code && AUTH_RETRYABLE_CODES.has(code)) {
					const recovered = await this.authRuntime?.recoverAfterUnauthorized();
					if (recovered) {
						debugRise("http", "request:auth-retry", {
							method: method.toUpperCase(),
							url: url.toString(),
							status: authorizedResponse.status,
							code
						});
						return execute(`Bearer ${recovered.accessToken}`);
					}
				}
			}
			return authorizedResponse;
		} catch (error) {
			debugRise("http", "request:error", {
				method: method.toUpperCase(),
				url: url.toString(),
				durationMs: Date.now() - startedAt,
				...summarizeDebugError(error)
			});
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}
	candles() {
		return this.candlesClient;
	}
	collateral() {
		return this.collateralClient;
	}
	exchange() {
		return this.exchangeClient;
	}
	funding() {
		return this.fundingClient;
	}
	invite() {
		return this.inviteClient;
	}
	markets() {
		return this.marketsClient;
	}
	notifications() {
		return this.notificationsClient;
	}
	orderbook() {
		return this.orderbookClient;
	}
	orders() {
		return this.ordersClient;
	}
	traders() {
		return this.tradersClient;
	}
	trades() {
		return this.tradesClient;
	}
	auth() {
		return this.authRuntime?.getAuthClient();
	}
	sessionManager() {
		return this.authRuntime?.getSessionManager();
	}
	async exportAuthSnapshot() {
		return this.authRuntime?.exportSnapshot() ?? null;
	}
	dispose() {
		this.authRuntime?.getSessionManager()?.dispose();
	}
};
const createPhoenixClient = (config = {}) => {
	const apiUrl = resolvePhoenixApiUrl(config);
	const resolvedRpcUrl = resolvePhoenixRpcUrl({ rpcUrl: config.rpcUrl });
	const exchangeRpcConfig = config.exchangeMetadata?.rpc;
	const exchangeRpcUrl = resolvePhoenixRpcUrl({ rpcUrl: exchangeRpcConfig?.url ?? resolvedRpcUrl });
	const exchangeStreamSetting = config.exchangeMetadata?.stream;
	const exchangeLiveUpdatesSetting = config.exchangeMetadata?.api?.liveUpdates;
	if (exchangeStreamSetting !== void 0 && exchangeLiveUpdatesSetting !== void 0 && exchangeStreamSetting !== (exchangeLiveUpdatesSetting === "ws")) throw new Error("exchangeMetadata.stream conflicts with exchangeMetadata.api.liveUpdates");
	const exchangeLiveUpdates = exchangeStreamSetting !== void 0 ? exchangeStreamSetting ? "ws" : "none" : exchangeLiveUpdatesSetting ?? "none";
	const api = new PhoenixHttpClient(config);
	const auth = api.auth();
	const sessionManager = api.sessionManager();
	const sessionControl = config.authConfig?.sessionControl;
	const wsSetting = config.ws === false ? false : config.ws ?? {};
	const externalWsClient = wsSetting === false ? void 0 : wsSetting.wsClient;
	const wsConfig = wsSetting === false ? void 0 : (({ wsClient: _wsClient, ...rest }) => rest)(wsSetting);
	const streams = wsSetting !== false ? externalWsClient ? createPhoenixWsFacade({
		wsClient: externalWsClient,
		adapterOptions: wsSetting.adapterOptions,
		strictMode: wsSetting.strictMode
	}) : createPhoenixWsClient({
		...wsConfig,
		connectMode: wsConfig?.connectMode ?? "lazy",
		idleCloseMs: wsConfig?.idleCloseMs ?? DEFAULT_CLIENT_WS_IDLE_CLOSE_MS,
		url: wsConfig?.url ?? toWebSocketUrl(apiUrl),
		sessionManager,
		sessionControl,
		refreshFn: auth ? (refreshToken) => auth.refresh(refreshToken) : void 0
	}) : void 0;
	const exchange = createPhoenixExchangeMetadata({
		...config.exchangeMetadata,
		pda: api.pda,
		api: {
			api: api.exchange(),
			exchange: streams?.exchange,
			enabled: true,
			liveUpdates: streams && exchangeLiveUpdates === "ws" ? "ws" : "none",
			...config.exchangeMetadata?.api ?? {}
		},
		rpc: exchangeRpcUrl !== void 0 || exchangeRpcConfig !== void 0 ? {
			...exchangeRpcConfig,
			url: exchangeRpcUrl,
			enabled: exchangeRpcConfig?.enabled ?? exchangeRpcUrl !== void 0
		} : void 0
	});
	const orderPackets = {
		buildLimitOrderPacket: async ({ symbol, ...params }) => {
			await exchange.ready();
			const market = exchange.market(symbol);
			if (!market) {
				const availableSymbols = exchange.snapshot().markets.map((innerMarket) => innerMarket.symbol).join(", ");
				throw new Error(`Unknown market symbol '${symbol}'. Available symbols: ${availableSymbols}`);
			}
			return buildLimitOrderPacketFromMarketParams(params, {
				tickSize: market.tickSize,
				baseLotsDecimals: market.baseLotsDecimals
			});
		},
		buildMarketOrderPacket: async ({ symbol, ...params }) => {
			await exchange.ready();
			const market = exchange.market(symbol);
			if (!market) {
				const availableSymbols = exchange.snapshot().markets.map((innerMarket) => innerMarket.symbol).join(", ");
				throw new Error(`Unknown market symbol '${symbol}'. Available symbols: ${availableSymbols}`);
			}
			return buildMarketOrderPacketFromMarketParams(params, {
				tickSize: market.tickSize,
				baseLotsDecimals: market.baseLotsDecimals
			});
		}
	};
	const rpc = createPhoenixRpcClient({
		rpcUrl: resolvedRpcUrl,
		exchange,
		pda: api.pda
	});
	const ixs = createPhoenixIxClient({
		exchange,
		pda: api.pda,
		orderPackets,
		rpc,
		flight: config.flight
	});
	let marketDataSingleton;
	let orderbooksSingleton;
	const marketData = () => {
		if (!marketDataSingleton) marketDataSingleton = createPhoenixMarketData({
			exchange,
			marketStats: streams?.marketStats
		});
		return marketDataSingleton;
	};
	const orderbooks = () => {
		if (!orderbooksSingleton) orderbooksSingleton = createPhoenixOrderbookManager({
			api: { getOrderbook: (symbol, options) => api.orderbook().getOrderbook(symbol, options) },
			l2Book: streams?.l2Book
		});
		return orderbooksSingleton;
	};
	return {
		api,
		pda: api.pda,
		auth,
		sessionManager,
		streams,
		exchange,
		marketData,
		orderbooks,
		orderPackets,
		ixs,
		rpc,
		dispose: () => {
			marketDataSingleton?.close();
			orderbooksSingleton?.close();
			exchange.close();
			streams?.close();
			api.dispose();
		}
	};
};

//#endregion
//#region src/scaleOrders.ts
/**
* Bounds for the number of sub-orders in a scale (multi-limit) order. The
* on-chain matching engine allows at most 64 resting limit orders per trader
* per market per side (`MAX_LIMIT_ORDERS`); a scale batch is one-sided, so the
* order count is capped there.
*/
const MIN_SCALE_ORDERS = 2;
const MAX_SCALE_ORDERS = 64;
/** Distribution bias slider range (maps to the `-100% … +100%` UI). */
const MIN_SCALE_BIAS = -1;
const MAX_SCALE_BIAS = 1;
/** Per-order floor in base lots; an order may not rest below this. */
const DEFAULT_MIN_BASE_LOTS_PER_ORDER = 1;
/**
* Conservative default for how many sub-orders to pack into a single
* `place_multi_limit_order` transaction. A full 64-order side does not fit one
* legacy transaction (~39 max) and only ~54 fit a v0 transaction with an
* Address Lookup Table, before compute-unit limits. 30 leaves headroom for a
* blockhash, signatures, a compute-budget instruction and a client order id.
* Callers using v0 + ALT can raise this via {@link chunkScaleLevelsForTx}.
*/
const DEFAULT_MAX_ORDERS_PER_TX = 30;
const clampScaleBias = (bias) => {
	if (!Number.isFinite(bias)) return 0;
	return Math.max(MIN_SCALE_BIAS, Math.min(MAX_SCALE_BIAS, bias));
};
const clampScaleOrderCount = (count) => {
	if (!Number.isFinite(count)) return MIN_SCALE_ORDERS;
	return Math.max(MIN_SCALE_ORDERS, Math.min(MAX_SCALE_ORDERS, Math.floor(count)));
};
const marketParamsOf = (input) => ({
	tickSize: input.tickSize,
	baseLotsDecimals: input.baseLotsDecimals
});
/** Format a positive float as a plain decimal string (never exponential). */
const toUsdString = (price) => Number.isFinite(price) && price > 0 ? price.toFixed(12) : "0";
/** Snap a raw USD price to the nearest tick, returning both the tick and its USD value. */
const snapToNearestTick = (rawPrice, marketParams) => {
	const floorTicks = priceUsdToTicksWithMarketParams(toUsdString(rawPrice), marketParams);
	const ceilTicks = floorTicks + 1n;
	const floorUsd = ticksToUsdWithMarketParams(floorTicks, marketParams);
	const ceilUsd = ticksToUsdWithMarketParams(ceilTicks, marketParams);
	const nearest = Math.abs(rawPrice - floorUsd) <= Math.abs(ceilUsd - rawPrice) ? floorTicks : ceilTicks;
	return {
		priceInTicks: nearest,
		priceUsd: ticksToUsdWithMarketParams(nearest, marketParams)
	};
};
/**
* Allocate `total` base lots across `weights`, flooring each share and
* distributing the rounding remainder to the largest-weight indices so the
* allocated total exactly equals `total`.
*/
const allocateByWeight = (weights, total) => {
	let weightSum = weights.reduce((sum, w) => sum + w, 0);
	let effectiveWeights = weights;
	if (weightSum <= 0) {
		effectiveWeights = weights.map(() => 1);
		weightSum = effectiveWeights.length;
	}
	const sizes = effectiveWeights.map((w) => Math.floor(total * w / weightSum));
	let remainder = total - sizes.reduce((sum, size) => sum + size, 0);
	const byWeightDesc = effectiveWeights.map((w, i) => ({
		w,
		i
	})).sort((a, b) => b.w - a.w).map((entry) => entry.i);
	let cursor = 0;
	while (remainder > 0 && byWeightDesc.length > 0) {
		sizes[byWeightDesc[cursor % byWeightDesc.length]] += 1;
		remainder -= 1;
		cursor += 1;
	}
	return sizes;
};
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
const previewScaleOrder = (input) => {
	const marketParams = marketParamsOf(input);
	const priceBias = clampScaleBias(input.priceBias);
	const sizeBias = clampScaleBias(input.sizeBias);
	const totalBaseLots = Math.max(0, Math.floor(input.totalBaseLots));
	const requestedOrderCount = Number.isFinite(input.orderCount) ? Math.floor(input.orderCount) : 0;
	const minPerOrder = Math.max(1, Math.floor(input.minBaseLotsPerOrder ?? DEFAULT_MIN_BASE_LOTS_PER_ORDER));
	const warnings = [];
	const hasValidRange = Number.isFinite(input.lowerPrice) && Number.isFinite(input.upperPrice) && input.lowerPrice > 0 && input.upperPrice > 0 && input.lowerPrice < input.upperPrice;
	if (!hasValidRange) warnings.push({
		code: "INVALID_PRICE_RANGE",
		message: "Scale order requires a positive price range with lowerPrice < upperPrice."
	});
	if (totalBaseLots <= 0) warnings.push({
		code: "NON_POSITIVE_TOTAL_SIZE",
		message: "Scale order total size must be greater than zero."
	});
	const maxOrderCountForSize = totalBaseLots <= 0 ? 0 : Math.min(MAX_SCALE_ORDERS, Math.floor(totalBaseLots / minPerOrder));
	const invalid = (distinctTickCount = 0) => ({
		levels: [],
		requestedOrderCount,
		effectiveOrderCount: 0,
		maxOrderCountForSize,
		distinctTickCount,
		totalBaseLotsAllocated: 0,
		isValid: false,
		warnings
	});
	if (!hasValidRange || totalBaseLots <= 0) return invalid();
	const lowerSnap = snapToNearestTick(input.lowerPrice, marketParams);
	const upperSnap = snapToNearestTick(input.upperPrice, marketParams);
	const distinctTickCount = Math.max(1, Number(upperSnap.priceInTicks - lowerSnap.priceInTicks) + 1);
	if (requestedOrderCount > MAX_SCALE_ORDERS) warnings.push({
		code: "ORDER_COUNT_EXCEEDS_MAX",
		message: `Requested ${requestedOrderCount} orders exceeds the on-chain limit of ${MAX_SCALE_ORDERS} per side; clamped to at most ${MAX_SCALE_ORDERS} (the effective count may be reduced further by available size and tick spacing).`
	});
	let count = clampScaleOrderCount(requestedOrderCount);
	if (count > maxOrderCountForSize) {
		warnings.push({
			code: "INSUFFICIENT_SIZE_FOR_COUNT",
			message: `Total size of ${totalBaseLots} base lots supports at most ${maxOrderCountForSize} order(s) of ${minPerOrder} base lot(s); reducing order count.`
		});
		count = maxOrderCountForSize;
	}
	if (count < MIN_SCALE_ORDERS) return invalid(distinctTickCount);
	const exponent = Math.pow(2, -Math.abs(priceBias));
	const span = input.upperPrice - input.lowerPrice;
	const weights = [];
	const snapped = [];
	for (let i = 0; i < count; i++) {
		const t = i / (count - 1);
		const warped = priceBias >= 0 ? Math.pow(t, exponent) : 1 - Math.pow(1 - t, exponent);
		const rawPrice = input.lowerPrice + span * warped;
		snapped.push(snapToNearestTick(rawPrice, marketParams));
		weights.push(Math.max(0, 1 + sizeBias * (2 * t - 1)));
	}
	const merged = [];
	let mergedAny = false;
	for (let i = 0; i < count; i++) {
		const prev = merged[merged.length - 1];
		if (prev !== void 0 && prev.priceInTicks === snapped[i].priceInTicks) {
			prev.weight += weights[i];
			mergedAny = true;
		} else merged.push({
			priceInTicks: snapped[i].priceInTicks,
			priceUsd: snapped[i].priceUsd,
			weight: weights[i]
		});
	}
	if (mergedAny) warnings.push({
		code: "LEVELS_MERGED_DUPLICATE_TICK",
		message: `Some price levels snapped to the same tick and were merged; ${merged.length} distinct level(s) remain.`
	});
	if (merged.length < MIN_SCALE_ORDERS) return invalid(distinctTickCount);
	const surplus = totalBaseLots - merged.length * minPerOrder;
	const surplusShares = allocateByWeight(merged.map((level) => level.weight), surplus);
	const baseLotsMultiplier = 10 ** input.baseLotsDecimals;
	const levels = merged.map((level, index) => {
		const sizeBaseLots = minPerOrder + surplusShares[index];
		return {
			index,
			priceUsd: level.priceUsd,
			priceInTicks: level.priceInTicks,
			sizeBaseLots,
			sizeUnits: sizeBaseLots / baseLotsMultiplier
		};
	});
	const totalBaseLotsAllocated = levels.reduce((sum, level) => sum + level.sizeBaseLots, 0);
	return {
		levels,
		requestedOrderCount,
		effectiveOrderCount: levels.length,
		maxOrderCountForSize,
		distinctTickCount,
		totalBaseLotsAllocated,
		isValid: levels.length >= MIN_SCALE_ORDERS,
		warnings
	};
};
/**
* Compute the price + size for each sub-order of a scale (multi-limit) order.
* Returns the final, merged levels (size ≥ per-order minimum, one per tick), or
* an empty array for invalid input. Use {@link previewScaleOrder} for the
* validation/warning detail behind an empty or clamped result.
*/
const computeScaleOrderLevels = (input) => previewScaleOrder(input).levels;
/**
* Map computed levels + a {@link Side} into a one-sided {@link MultipleOrderPacket}.
* `Side.Bid` populates `bids`; `Side.Ask` populates `asks`. Zero-size levels are
* skipped. Throws if more than {@link MAX_SCALE_ORDERS} orders are supplied (the
* on-chain per-side cap) — split with {@link chunkScaleLevelsForTx} first.
*/
const scaleLevelsToMultipleOrderPacket = (levels, side, options) => {
	const orders = levels.filter((level) => level.sizeBaseLots > 0).map((level) => ({
		priceInTicks: level.priceInTicks,
		sizeInBaseLots: BigInt(level.sizeBaseLots),
		lastValidSlot: options?.lastValidSlot ?? null
	}));
	if (orders.length > MAX_SCALE_ORDERS) throw new Error(`A scale order side may have at most ${MAX_SCALE_ORDERS} orders; got ${orders.length}. Use chunkScaleLevelsForTx to split across transactions.`);
	return {
		bids: side === Side.Bid ? orders : [],
		asks: side === Side.Ask ? orders : [],
		clientOrderId: options?.clientOrderId ?? null,
		slide: options?.slide ?? false
	};
};
/**
* Partition levels into transaction-sized chunks (each at most `maxOrdersPerTx`,
* never above {@link MAX_SCALE_ORDERS}). Pure and deterministic; preserves the
* input order. A large ladder cannot fit one transaction, so the caller turns
* each chunk into its own `place_multi_limit_order` transaction.
*/
const chunkScaleLevelsForTx = (levels, options) => {
	const requestedRaw = options?.maxOrdersPerTx ?? DEFAULT_MAX_ORDERS_PER_TX;
	const requested = Number.isFinite(requestedRaw) ? Math.floor(requestedRaw) : DEFAULT_MAX_ORDERS_PER_TX;
	const max = Math.max(1, Math.min(MAX_SCALE_ORDERS, requested));
	const chunks = [];
	for (let i = 0; i < levels.length; i += max) chunks.push(levels.slice(i, i + max));
	return chunks;
};

//#endregion
//#region src/margin/math.ts
const BPS_DENOMINATOR$2 = 10000n;
const toBigInt = (value) => {
	if (typeof value === "bigint") return value;
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new Error("value is not finite");
		if (!Number.isSafeInteger(value)) throw new Error("value is not a safe integer");
		return BigInt(value);
	}
	return BigInt(value);
};
const absBigInt = (value) => value < 0n ? -value : value;
const maxBigInt = (a, b) => a > b ? a : b;
const minBigInt$1 = (a, b) => a < b ? a : b;
const divCeil = (numerator, denominator) => {
	if (denominator === 0n) throw new Error("division by zero");
	if (numerator === 0n) return 0n;
	return (numerator + denominator - 1n) / denominator;
};
const applyBps = (value, bps) => value * bps / BPS_DENOMINATOR$2;
const applyBpsCeil = (value, bps) => divCeil(value * bps, BPS_DENOMINATOR$2);
const interpolateU64 = (x1, y1, x2, y2, x) => {
	if (x1 === x2 || y1 === y2) return y1;
	const xRange = Number(x2) - Number(x1);
	if (xRange <= 0) return y1;
	const yRange = Number(y2) - Number(y1);
	const xOffset = Number(x) - Number(x1);
	const percentOfXRange = Math.min(Math.max(xOffset / xRange, 0), 1);
	const interpolatedValue = Number(y1) + percentOfXRange * yRange;
	return BigInt(Math.trunc(interpolatedValue));
};
const getLeverageConstant = (tiers, positionSize) => {
	for (let i = 0; i < tiers.length; i += 1) {
		const tier = tiers[i];
		if (positionSize <= tier.upperBoundSize) {
			if (i === 0) return tier.maxLeverage;
			const prev = tiers[i - 1];
			return interpolateU64(prev.upperBoundSize, prev.maxLeverage, tier.upperBoundSize, tier.maxLeverage, positionSize);
		}
	}
	return 1n;
};
const getLimitOrderRiskFactor = (tiers, positionSize) => {
	for (let i = 0; i < tiers.length; i += 1) {
		const tier = tiers[i];
		if (positionSize <= tier.upperBoundSize) {
			if (i === 0) return tier.limitOrderRiskFactorBps;
			const prev = tiers[i - 1];
			return interpolateU64(prev.upperBoundSize, prev.limitOrderRiskFactorBps, tier.upperBoundSize, tier.limitOrderRiskFactorBps, positionSize);
		}
	}
	return BPS_DENOMINATOR$2;
};

//#endregion
//#region src/margin/inputs.ts
const isActiveOrder$1 = (order) => order.status ? order.status === "active" : true;
/**
* Aggregate active orders into a `LimitOrderMarginState`.
*
* `basePositionLots` is the signed base-lot position; reduce-only totals are
* capped by the position they can actually reduce (a reduce-only ask can only
* reduce a long, a reduce-only bid only a short), mirroring the canonical
* `From<&TraderPositionState>`. Without the cap a large reduce-only order
* against a small opposite position would over-reserve adverse-fill margin.
*/
const buildLimitOrderMarginStateFromOrders = (orders, basePositionLots = 0n) => buildLimitOrderMarginStateFromOrdersInternal(orders, basePositionLots);
const buildLimitOrderMarginStateFromOrdersAtMark = (orders, basePositionLots = 0n, markPriceTicks) => buildLimitOrderMarginStateFromOrdersInternal(orders, basePositionLots, markPriceTicks);
const buildLimitOrderMarginStateFromOrdersInternal = (orders, basePositionLots, markPriceTicks) => {
	let totalNonReduceOnlyBidBaseLots = 0n;
	let totalNonReduceOnlyAskBaseLots = 0n;
	let totalReduceOnlyBidBaseLots = 0n;
	let totalReduceOnlyAskBaseLots = 0n;
	let highestBid = 0n;
	let lowestAsk = 0n;
	let numBidOrders = 0;
	let numAskOrders = 0;
	for (const order of orders) {
		if (!isActiveOrder$1(order)) continue;
		const size = toBigInt(order.sizeRemainingLots);
		const priceTicks = toBigInt(order.priceTicks);
		if (order.side === "bid") {
			numBidOrders += 1;
			if ((markPriceTicks === void 0 || priceTicks > markPriceTicks) && priceTicks > highestBid) highestBid = priceTicks;
			if (order.reduceOnly) totalReduceOnlyBidBaseLots += size;
			else totalNonReduceOnlyBidBaseLots += size;
		} else {
			numAskOrders += 1;
			if ((markPriceTicks === void 0 || priceTicks < markPriceTicks) && (lowestAsk === 0n || priceTicks < lowestAsk)) lowestAsk = priceTicks;
			if (order.reduceOnly) totalReduceOnlyAskBaseLots += size;
			else totalNonReduceOnlyAskBaseLots += size;
		}
	}
	const reducibleLong = basePositionLots > 0n ? basePositionLots : 0n;
	const reducibleShort = basePositionLots < 0n ? -basePositionLots : 0n;
	const cappedReduceOnlyAskBaseLots = minBigInt$1(totalReduceOnlyAskBaseLots, reducibleLong);
	const cappedReduceOnlyBidBaseLots = minBigInt$1(totalReduceOnlyBidBaseLots, reducibleShort);
	return {
		numAskOrders,
		numBidOrders,
		lowestAsk: lowestAsk.toString(),
		highestBid: highestBid.toString(),
		totalNonReduceOnlyAskBaseLots: totalNonReduceOnlyAskBaseLots.toString(),
		totalReduceOnlyAskBaseLots: cappedReduceOnlyAskBaseLots.toString(),
		totalNonReduceOnlyBidBaseLots: totalNonReduceOnlyBidBaseLots.toString(),
		totalReduceOnlyBidBaseLots: cappedReduceOnlyBidBaseLots.toString()
	};
};

//#endregion
//#region src/margin/snapshot.ts
const isActiveOrder = (order) => order.status ? order.status === "active" : true;
const toLimitOrderMarginInput = (order) => ({
	orderSequenceNumber: order.orderSequenceNumber,
	side: order.side,
	priceTicks: order.priceTicks,
	sizeRemainingLots: order.sizeRemainingLots,
	initialSizeLots: order.initialSizeLots,
	reduceOnly: order.reduceOnly,
	isStopLoss: order.isStopLoss,
	isStopLossDirection: order.isStopLossDirection,
	status: order.status
});
const buildMarginPositionStateFromSnapshot = (position) => ({
	basePositionLots: position.basePositionLots,
	virtualQuotePositionLots: position.virtualQuotePositionLots,
	entryPriceTicks: position.entryPriceTicks,
	unsettledFundingQuoteLots: position.unsettledFundingQuoteLots,
	accumulatedFundingQuoteLots: position.accumulatedFundingQuoteLots
});
const buildMarketMarginInputsFromSnapshot = (symbol, position, orders) => {
	const activeOrders = orders.map(toLimitOrderMarginInput).filter(isActiveOrder);
	return {
		symbol,
		position: position ? buildMarginPositionStateFromSnapshot(position) : void 0,
		limitOrders: activeOrders.length > 0 ? activeOrders : void 0
	};
};
const buildSubaccountMarginInputsFromSnapshot = (subaccount) => {
	const positionsBySymbol = /* @__PURE__ */ new Map();
	for (const position of subaccount.positions ?? []) positionsBySymbol.set(position.symbol, position);
	const ordersBySymbol = /* @__PURE__ */ new Map();
	for (const orderEvent of subaccount.orders ?? []) ordersBySymbol.set(orderEvent.symbol, orderEvent.orders ?? []);
	const symbols = new Set([...positionsBySymbol.keys(), ...ordersBySymbol.keys()]);
	const markets = [];
	for (const symbol of symbols) markets.push(buildMarketMarginInputsFromSnapshot(symbol, positionsBySymbol.get(symbol), ordersBySymbol.get(symbol) ?? []));
	return {
		subaccountIndex: subaccount.subaccountIndex,
		collateralBalanceQuoteLots: subaccount.collateral ?? "0",
		markets
	};
};
const buildTraderMarginInputsFromSnapshot = (message) => {
	if (message.messageType !== "snapshot") throw new Error("TraderState message must be a snapshot to build inputs");
	const subaccounts = message.subaccounts ?? [];
	return {
		authority: message.authority,
		traderPdaIndex: message.traderPdaIndex,
		subaccounts: subaccounts.map(buildSubaccountMarginInputsFromSnapshot)
	};
};

//#endregion
//#region src/trader-state/manager.ts
const DEFAULT_RESYNC_BACKOFF_MS = 1e3;
const HISTORY_LIMIT = 1e3;
const EMPTY_MESSAGE_META = {
	lastMessageAtMs: null,
	lastMessageSlot: null,
	lastMessageType: null,
	lastSnapshotSlot: null,
	lastSnapshotAtMs: null,
	slotDelta: null,
	messageDeltaMs: null
};
const EMPTY_SUBACCOUNT_INDICES = [];
const EMPTY_SUBACCOUNTS_BY_INDEX = {};
const EMPTY_MARGIN_INPUTS = null;
const EMPTY_ORDERS = [];
const normalizeTraderPdaIndex = (traderPdaIndex) => Number.isFinite(traderPdaIndex) ? Math.max(0, Math.trunc(traderPdaIndex ?? 0)) : 0;
const getTraderStateStoreKey = (authority, traderPdaIndex) => `trader:${authority.trim()}:${normalizeTraderPdaIndex(traderPdaIndex)}`;
const normalizeSymbol = (symbol) => symbol.toUpperCase();
const sameNumberArray = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);
const sameStringArray = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);
const sortedSymbols = (symbols) => Array.from(symbols).sort((left, right) => left.localeCompare(right));
const sortedSubaccountIndices = (subaccountIndices) => Array.from(subaccountIndices).sort((left, right) => left - right);
const sortedOrderSequenceNumbers = (orderSequenceNumbers) => Array.from(orderSequenceNumbers).sort((left, right) => left.localeCompare(right));
const SKIP_SYMBOL_DELTA = Symbol("skipSymbolDelta");
const reuseSortedStringKeys = (current, next, sort = sortedSymbols) => {
	const sorted = sort(next);
	return sameStringArray(current, sorted) ? current : sorted;
};
const applySymbolCollectionDeltas = (params) => {
	if (params.deltas.length === 0) return {
		bySymbol: params.currentBySymbol,
		symbols: params.currentSymbols
	};
	const bySymbol = { ...params.currentBySymbol };
	for (const delta of params.deltas) {
		const symbol = normalizeSymbol(params.getSymbol(delta));
		const next = params.applyDelta(delta, bySymbol[symbol]);
		if (next === SKIP_SYMBOL_DELTA) continue;
		if (next === null) {
			delete bySymbol[symbol];
			continue;
		}
		bySymbol[symbol] = next;
	}
	return {
		bySymbol,
		symbols: reuseSortedStringKeys(params.currentSymbols, Object.keys(bySymbol))
	};
};
const buildSplineKey = (symbol, midPriceTicks) => `${normalizeSymbol(symbol)}:${midPriceTicks ?? ""}`;
const mergeHistory = (existing, incoming, makeId) => {
	if (incoming.length === 0) return existing;
	const seen = new Set(existing.map(makeId));
	const merged = [...existing];
	for (const row of incoming) {
		const id = makeId(row);
		if (seen.has(id)) continue;
		seen.add(id);
		merged.push(row);
	}
	if (merged.length <= HISTORY_LIMIT) return merged;
	return merged.slice(-HISTORY_LIMIT);
};
const makeTradeHistoryId = (row) => row.fillId?.trim() ? row.fillId : `${row.slot}-${row.slotIndex}-${row.instructionIndex}-${row.eventIndex}-${row.market}`;
const makeOrderHistoryId = (row) => `${row.slot}-${row.slotIndex}-${row.instructionIndex}-${row.eventIndex}-${row.market}`;
const cloneOrder = (order) => ({ ...order });
const clonePosition = (position) => ({
	...position,
	takeProfitTriggers: [...position.takeProfitTriggers],
	stopLossTriggers: [...position.stopLossTriggers],
	conditionalTakeProfitTriggers: [...position.conditionalTakeProfitTriggers],
	conditionalStopLossTriggers: [...position.conditionalStopLossTriggers]
});
const cloneSpline = (spline) => ({
	...spline,
	bidRegions: spline.bidRegions.map((region) => ({ ...region })),
	askRegions: spline.askRegions.map((region) => ({ ...region }))
});
const cloneTriggers = (triggers) => ({
	...triggers,
	takeProfitTriggers: [...triggers.takeProfitTriggers],
	stopLossTriggers: [...triggers.stopLossTriggers],
	conditionalTakeProfitTriggers: [...triggers.conditionalTakeProfitTriggers],
	conditionalStopLossTriggers: [...triggers.conditionalStopLossTriggers]
});
const buildOrderBucket = (symbol, orders) => {
	const ordersBySequence = {};
	for (const order of orders) ordersBySequence[order.orderSequenceNumber] = cloneOrder(order);
	return {
		symbol,
		orderSequenceNumbers: sortedOrderSequenceNumbers(Object.keys(ordersBySequence)),
		ordersBySequence
	};
};
const buildSplineBucket = (symbol, splines) => {
	const splinesByKey = {};
	for (const spline of splines) splinesByKey[buildSplineKey(symbol, spline.midPriceTicks)] = cloneSpline(spline);
	return {
		symbol,
		splineKeys: sortedSymbols(Object.keys(splinesByKey)),
		splinesByKey
	};
};
const buildSubaccountSnapshotFromState = (state) => {
	const positions = state.positionSymbols.map((symbol) => clonePosition(state.positionsBySymbol[symbol]));
	const orders = state.orderSymbols.map((symbol) => {
		const bucket = state.ordersBySymbol[symbol];
		return {
			symbol,
			orders: bucket.orderSequenceNumbers.map((orderSequenceNumber) => cloneOrder(bucket.ordersBySequence[orderSequenceNumber]))
		};
	});
	const splines = state.splineSymbols.flatMap((symbol) => {
		const bucket = state.splinesBySymbol[symbol];
		return bucket.splineKeys.map((splineKey) => cloneSpline(bucket.splinesByKey[splineKey]));
	});
	const triggers = state.triggerSymbols.map((symbol) => cloneTriggers(state.triggersBySymbol[symbol]));
	return {
		subaccountIndex: state.subaccountIndex,
		sequence: state.sequence,
		collateral: state.collateral,
		capabilities: state.capabilities,
		cooldownStatus: state.cooldownStatus,
		positions,
		orders,
		splines,
		triggers,
		tradeHistory: [...state.tradeHistory],
		orderHistory: [...state.orderHistory]
	};
};
const buildSubaccountStateFromSnapshot = (snapshot) => {
	const positionsBySymbol = {};
	for (const position of snapshot.positions) positionsBySymbol[normalizeSymbol(position.symbol)] = clonePosition(position);
	const positionSymbols = sortedSymbols(Object.keys(positionsBySymbol));
	const ordersBySymbol = {};
	for (const orderEvent of snapshot.orders) {
		const symbol = normalizeSymbol(orderEvent.symbol);
		ordersBySymbol[symbol] = buildOrderBucket(symbol, orderEvent.orders ?? []);
	}
	const orderSymbols = sortedSymbols(Object.keys(ordersBySymbol));
	const splinesBySymbol = {};
	for (const spline of snapshot.splines) {
		const symbol = normalizeSymbol(spline.symbol);
		const existing = splinesBySymbol[symbol];
		const nextSplines = existing ? existing.splineKeys.map((key) => existing.splinesByKey[key]) : [];
		nextSplines.push(spline);
		splinesBySymbol[symbol] = buildSplineBucket(symbol, nextSplines);
	}
	const splineSymbols = sortedSymbols(Object.keys(splinesBySymbol));
	const triggersBySymbol = {};
	for (const trigger of snapshot.triggers) triggersBySymbol[normalizeSymbol(trigger.symbol)] = cloneTriggers(trigger);
	const triggerSymbols = sortedSymbols(Object.keys(triggersBySymbol));
	const nextSnapshot = {
		...snapshot,
		positions: snapshot.positions.map(clonePosition),
		orders: snapshot.orders.map((event) => ({
			symbol: event.symbol,
			orders: (event.orders ?? []).map(cloneOrder)
		})),
		splines: snapshot.splines.map(cloneSpline),
		triggers: snapshot.triggers.map(cloneTriggers),
		tradeHistory: [...snapshot.tradeHistory],
		orderHistory: [...snapshot.orderHistory]
	};
	return {
		subaccountIndex: snapshot.subaccountIndex,
		sequence: snapshot.sequence,
		collateral: snapshot.collateral,
		capabilities: snapshot.capabilities,
		cooldownStatus: snapshot.cooldownStatus,
		positionSymbols,
		positionsBySymbol,
		orderSymbols,
		ordersBySymbol,
		splineSymbols,
		splinesBySymbol,
		triggerSymbols,
		triggersBySymbol,
		tradeHistory: nextSnapshot.tradeHistory,
		orderHistory: nextSnapshot.orderHistory,
		snapshot: nextSnapshot,
		marginInputs: buildSubaccountMarginInputsFromSnapshot(nextSnapshot)
	};
};
const buildInitialSubaccountState = (subaccountIndex) => buildSubaccountStateFromSnapshot({
	subaccountIndex,
	sequence: 0,
	collateral: "0",
	positions: [],
	orders: [],
	splines: [],
	triggers: [],
	tradeHistory: [],
	orderHistory: []
});
const buildTraderMarginInputs = (authority, traderPdaIndex, subaccountIndices, subaccountsByIndex) => ({
	authority,
	traderPdaIndex,
	subaccounts: subaccountIndices.map((subaccountIndex) => subaccountsByIndex[subaccountIndex].marginInputs)
});
const buildSnapshotMetadata = (snapshot) => ({
	authority: snapshot.authority,
	traderPdaIndex: snapshot.traderPdaIndex,
	slot: snapshot.slot,
	version: snapshot.version,
	capabilities: snapshot.capabilities,
	makerFeeOverrideMultiplier: snapshot.makerFeeOverrideMultiplier,
	takerFeeOverrideMultiplier: snapshot.takerFeeOverrideMultiplier
});
const toServerMessage = (response) => ({
	channel: "traderState",
	authority: response.authority,
	traderPdaIndex: response.traderPdaIndex,
	slot: BigInt(response.slot),
	messageType: "snapshot",
	version: response.snapshot.version,
	capabilities: response.snapshot.capabilities,
	makerFeeOverrideMultiplier: response.snapshot.makerFeeOverrideMultiplier,
	takerFeeOverrideMultiplier: response.snapshot.takerFeeOverrideMultiplier,
	subaccounts: response.snapshot.subaccounts
});
const applyPositionDeltas = (current, deltas) => {
	const { bySymbol, symbols } = applySymbolCollectionDeltas({
		currentBySymbol: current.positionsBySymbol,
		currentSymbols: current.positionSymbols,
		deltas,
		getSymbol: (delta) => delta.symbol,
		applyDelta: (delta) => {
			if (delta.change === "closed") return null;
			if (!delta.position) return SKIP_SYMBOL_DELTA;
			return clonePosition({
				symbol: delta.symbol,
				...delta.position
			});
		}
	});
	return {
		positionsBySymbol: bySymbol,
		positionSymbols: symbols
	};
};
const applyOrderDeltas = (current, deltas) => {
	const { bySymbol, symbols } = applySymbolCollectionDeltas({
		currentBySymbol: current.ordersBySymbol,
		currentSymbols: current.orderSymbols,
		deltas,
		getSymbol: (delta) => delta.symbol,
		applyDelta: (event, currentBucket) => {
			const symbol = normalizeSymbol(event.symbol);
			const ordersBySequence = { ...currentBucket?.ordersBySequence ?? {} };
			for (const order of event.orders ?? []) if (order.change === "closed") delete ordersBySequence[order.orderSequenceNumber];
			else ordersBySequence[order.orderSequenceNumber] = cloneOrder(order);
			if (Object.keys(ordersBySequence).length === 0) return null;
			return {
				symbol,
				orderSequenceNumbers: reuseSortedStringKeys(currentBucket?.orderSequenceNumbers ?? [], Object.keys(ordersBySequence), sortedOrderSequenceNumbers),
				ordersBySequence
			};
		}
	});
	return {
		ordersBySymbol: bySymbol,
		orderSymbols: symbols
	};
};
const applySplineDeltas = (current, deltas) => {
	const { bySymbol, symbols } = applySymbolCollectionDeltas({
		currentBySymbol: current.splinesBySymbol,
		currentSymbols: current.splineSymbols,
		deltas,
		getSymbol: (delta) => delta.symbol,
		applyDelta: (delta, currentBucket) => {
			const symbol = normalizeSymbol(delta.symbol);
			const splinesByKey = { ...currentBucket?.splinesByKey ?? {} };
			if (delta.change === "closed") if (delta.spline?.midPriceTicks !== void 0) delete splinesByKey[buildSplineKey(delta.symbol, delta.spline.midPriceTicks)];
			else for (const key of Object.keys(splinesByKey)) delete splinesByKey[key];
			else if (delta.spline) splinesByKey[buildSplineKey(delta.symbol, delta.spline.midPriceTicks)] = cloneSpline({
				symbol: delta.symbol,
				...delta.spline
			});
			else return SKIP_SYMBOL_DELTA;
			if (Object.keys(splinesByKey).length === 0) return null;
			return {
				symbol,
				splineKeys: reuseSortedStringKeys(currentBucket?.splineKeys ?? [], Object.keys(splinesByKey)),
				splinesByKey
			};
		}
	});
	return {
		splinesBySymbol: bySymbol,
		splineSymbols: symbols
	};
};
const applyTriggerDeltas = (current, deltas) => {
	const { bySymbol, symbols } = applySymbolCollectionDeltas({
		currentBySymbol: current.triggersBySymbol,
		currentSymbols: current.triggerSymbols,
		deltas,
		getSymbol: (delta) => delta.symbol,
		applyDelta: (delta) => {
			if (delta.change === "closed") return null;
			if (!delta.triggers) return SKIP_SYMBOL_DELTA;
			return cloneTriggers({
				symbol: delta.symbol,
				...delta.triggers
			});
		}
	});
	return {
		triggersBySymbol: bySymbol,
		triggerSymbols: symbols
	};
};
const applyDeltaToSubaccount = (current, delta) => {
	const positions = applyPositionDeltas(current, delta.positions ?? []);
	const orders = applyOrderDeltas(current, delta.orders ?? []);
	const splines = applySplineDeltas(current, delta.splines ?? []);
	const triggers = applyTriggerDeltas(current, delta.triggers ?? []);
	const tradeHistory = mergeHistory(current.tradeHistory, delta.tradeHistory ?? [], makeTradeHistoryId);
	const orderHistory = mergeHistory(current.orderHistory, delta.orderHistory ?? [], makeOrderHistoryId);
	const nextBaseState = {
		subaccountIndex: delta.subaccountIndex,
		sequence: delta.sequence,
		collateral: delta.collateral,
		capabilities: delta.capabilities ?? current.capabilities,
		cooldownStatus: delta.cooldownStatus ?? current.cooldownStatus,
		positionSymbols: positions.positionSymbols,
		positionsBySymbol: positions.positionsBySymbol,
		orderSymbols: orders.orderSymbols,
		ordersBySymbol: orders.ordersBySymbol,
		splineSymbols: splines.splineSymbols,
		splinesBySymbol: splines.splinesBySymbol,
		triggerSymbols: triggers.triggerSymbols,
		triggersBySymbol: triggers.triggersBySymbol,
		tradeHistory,
		orderHistory
	};
	const snapshot = buildSubaccountSnapshotFromState(nextBaseState);
	return {
		...nextBaseState,
		snapshot,
		marginInputs: buildSubaccountMarginInputsFromSnapshot(snapshot)
	};
};
const buildStateFromSnapshotMessage = (key, message, now, health, previousState) => {
	const subaccountsByIndex = {};
	const subaccountIndices = sortedSubaccountIndices((message.subaccounts ?? []).map((subaccount) => subaccount.subaccountIndex));
	for (const subaccount of message.subaccounts ?? []) {
		const snapshot = {
			...subaccount,
			positions: (subaccount.positions ?? []).map(clonePosition),
			orders: (subaccount.orders ?? []).map((event) => ({
				symbol: event.symbol,
				orders: (event.orders ?? []).map(cloneOrder)
			})),
			splines: (subaccount.splines ?? []).map(cloneSpline),
			triggers: (subaccount.triggers ?? []).map(cloneTriggers),
			tradeHistory: [],
			orderHistory: []
		};
		subaccountsByIndex[subaccount.subaccountIndex] = buildSubaccountStateFromSnapshot(snapshot);
	}
	const snapshot = {
		authority: message.authority,
		traderPdaIndex: message.traderPdaIndex,
		slot: message.slot,
		version: message.version,
		capabilities: message.capabilities,
		makerFeeOverrideMultiplier: message.makerFeeOverrideMultiplier,
		takerFeeOverrideMultiplier: message.takerFeeOverrideMultiplier,
		subaccounts: subaccountIndices.map((subaccountIndex) => subaccountsByIndex[subaccountIndex].snapshot)
	};
	const previousMessage = previousState.lastMessage;
	return {
		key,
		authority: message.authority,
		traderPdaIndex: message.traderPdaIndex,
		status: {
			health,
			isConnected: health === "live",
			isLoading: false,
			error: null
		},
		snapshot,
		snapshotMeta: buildSnapshotMetadata(snapshot),
		subaccountIndices,
		subaccountsByIndex,
		lastMessage: message,
		messageMeta: {
			lastMessageAtMs: now,
			lastMessageSlot: message.slot,
			lastMessageType: "snapshot",
			lastSnapshotSlot: message.slot,
			lastSnapshotAtMs: now,
			slotDelta: previousMessage && previousMessage.slot !== message.slot ? message.slot - previousMessage.slot : null,
			messageDeltaMs: previousState.messageMeta.lastMessageAtMs !== null ? now - previousState.messageMeta.lastMessageAtMs : null
		},
		marginInputs: buildTraderMarginInputs(message.authority, message.traderPdaIndex, subaccountIndices, subaccountsByIndex)
	};
};
const applyDeltaMessage = (current, message, now, health) => {
	if (!current.snapshot) return current;
	let subaccountsByIndex = current.subaccountsByIndex;
	let subaccountIndices = current.subaccountIndices;
	let changed = false;
	for (const delta of message.deltas ?? []) {
		const nextSubaccount = applyDeltaToSubaccount(current.subaccountsByIndex[delta.subaccountIndex] ?? buildInitialSubaccountState(delta.subaccountIndex), delta);
		if (subaccountsByIndex === current.subaccountsByIndex) subaccountsByIndex = { ...current.subaccountsByIndex };
		subaccountsByIndex[delta.subaccountIndex] = nextSubaccount;
		changed = true;
		if (!current.subaccountsByIndex[delta.subaccountIndex]) {
			const nextIndices = sortedSubaccountIndices([...subaccountIndices, delta.subaccountIndex]);
			subaccountIndices = sameNumberArray(subaccountIndices, nextIndices) ? subaccountIndices : nextIndices;
		}
	}
	const snapshotSubaccounts = changed || current.snapshot.subaccounts.length !== subaccountIndices.length ? subaccountIndices.map((subaccountIndex) => subaccountsByIndex[subaccountIndex].snapshot) : current.snapshot.subaccounts;
	const snapshot = {
		authority: current.snapshot.authority,
		traderPdaIndex: current.snapshot.traderPdaIndex,
		slot: message.slot,
		version: message.version ?? current.snapshot.version,
		capabilities: message.capabilities ?? current.snapshot.capabilities,
		makerFeeOverrideMultiplier: message.makerFeeOverrideMultiplier ?? current.snapshot.makerFeeOverrideMultiplier,
		takerFeeOverrideMultiplier: message.takerFeeOverrideMultiplier ?? current.snapshot.takerFeeOverrideMultiplier,
		subaccounts: snapshotSubaccounts
	};
	return {
		...current,
		status: {
			health,
			isConnected: true,
			isLoading: false,
			error: null
		},
		snapshot,
		snapshotMeta: buildSnapshotMetadata(snapshot),
		subaccountIndices,
		subaccountsByIndex,
		lastMessage: message,
		messageMeta: {
			lastMessageAtMs: now,
			lastMessageSlot: message.slot,
			lastMessageType: "delta",
			lastSnapshotSlot: current.messageMeta.lastSnapshotSlot,
			lastSnapshotAtMs: current.messageMeta.lastSnapshotAtMs,
			slotDelta: current.lastMessage && current.lastMessage.slot !== message.slot ? message.slot - current.lastMessage.slot : null,
			messageDeltaMs: current.messageMeta.lastMessageAtMs !== null ? now - current.messageMeta.lastMessageAtMs : null
		},
		marginInputs: changed || current.marginInputs === null ? buildTraderMarginInputs(snapshot.authority, snapshot.traderPdaIndex, subaccountIndices, subaccountsByIndex) : current.marginInputs
	};
};
const createInitialStoreState = (key, authority, traderPdaIndex) => ({
	key,
	authority,
	traderPdaIndex,
	status: {
		health: "cold",
		isConnected: false,
		isLoading: false,
		error: null
	},
	snapshot: null,
	snapshotMeta: null,
	subaccountIndices: EMPTY_SUBACCOUNT_INDICES,
	subaccountsByIndex: EMPTY_SUBACCOUNTS_BY_INDEX,
	lastMessage: null,
	messageMeta: EMPTY_MESSAGE_META,
	marginInputs: EMPTY_MARGIN_INPUTS
});
var PhoenixTraderStateResourceImpl = class {
	key;
	authority;
	traderPdaIndex;
	store;
	bootstrapPromise = null;
	streamPromise = null;
	streamAbort = null;
	lifecycle = createLifecycle({ onDemandStop: () => {
		this.stopStream();
		this.updateStatus((status) => ({
			...status,
			health: this.snapshot() ? "bootstrapped" : status.health,
			isConnected: false
		}));
	} });
	constructor(params, config, disposeFromManager) {
		this.config = config;
		this.disposeFromManager = disposeFromManager;
		this.authority = params.authority;
		this.traderPdaIndex = params.traderPdaIndex;
		this.key = getTraderStateStoreKey(params.authority, params.traderPdaIndex);
		this.store = createStore(() => createInitialStoreState(this.key, this.authority, this.traderPdaIndex));
	}
	retain() {
		if (this.lifecycle.isClosed()) throw new Error(`Trader state resource ${this.key} is closed`);
		const release = this.lifecycle.retain();
		this.ensureBootstrapped(false);
		this.ensureStreamLoop();
		return release;
	}
	async ready() {
		return this.ensureBootstrapped(false);
	}
	status() {
		return this.store.getState().status;
	}
	snapshot() {
		return this.store.getState().snapshot;
	}
	snapshotMeta() {
		return this.store.getState().snapshotMeta;
	}
	subaccountIndices() {
		return this.store.getState().subaccountIndices;
	}
	subaccount(subaccountIndex) {
		return this.store.getState().subaccountsByIndex[subaccountIndex] ?? null;
	}
	position(subaccountIndex, symbol) {
		const subaccount = this.subaccount(subaccountIndex);
		if (!subaccount) return null;
		return subaccount.positionsBySymbol[normalizeSymbol(symbol)] ?? null;
	}
	orders(subaccountIndex, symbol) {
		const subaccount = this.subaccount(subaccountIndex);
		if (!subaccount) return EMPTY_ORDERS;
		const bucket = subaccount.ordersBySymbol[normalizeSymbol(symbol)];
		if (!bucket) return EMPTY_ORDERS;
		return bucket.orderSequenceNumbers.map((orderSequenceNumber) => bucket.ordersBySequence[orderSequenceNumber]);
	}
	order(subaccountIndex, symbol, orderSequenceNumber) {
		const subaccount = this.subaccount(subaccountIndex);
		if (!subaccount) return null;
		return subaccount.ordersBySymbol[normalizeSymbol(symbol)]?.ordersBySequence[orderSequenceNumber] ?? null;
	}
	triggers(subaccountIndex, symbol) {
		const subaccount = this.subaccount(subaccountIndex);
		if (!subaccount) return null;
		return subaccount.triggersBySymbol[normalizeSymbol(symbol)] ?? null;
	}
	lastMessage() {
		return this.store.getState().lastMessage;
	}
	messageMeta() {
		return this.store.getState().messageMeta;
	}
	marginInputs() {
		return this.store.getState().marginInputs;
	}
	async refresh() {
		return this.ensureBootstrapped(true);
	}
	reconnect() {
		if (this.lifecycle.isClosed()) return;
		this.stopStream();
		this.updateStatus((status) => ({
			...status,
			health: this.snapshot() ? "recovering" : "cold",
			isLoading: this.snapshot() === null,
			error: null
		}));
		this.ensureBootstrapped(true).finally(() => {
			this.ensureStreamLoop();
		});
	}
	subscribe(listener) {
		return this.store.subscribe(listener);
	}
	close() {
		if (!this.lifecycle.close()) return;
		this.stopStream();
		this.store.setState({
			...this.store.getState(),
			status: {
				...this.store.getState().status,
				health: "closed",
				isConnected: false,
				isLoading: false
			}
		}, true);
		this.disposeFromManager();
	}
	updateStatus(updater) {
		const current = this.store.getState();
		this.store.setState({
			...current,
			status: updater(current.status)
		}, true);
	}
	stopStream() {
		this.streamAbort?.abort();
		this.streamAbort = null;
	}
	ensureStreamLoop() {
		if (this.lifecycle.isClosed() || !this.config.traderState || !this.lifecycle.hasDemand() || this.streamPromise) return;
		this.streamPromise = this.runStreamLoop().finally(() => {
			this.streamPromise = null;
		});
	}
	async runStreamLoop() {
		await runRetryLoop({
			shouldContinue: () => !this.lifecycle.isClosed() && this.lifecycle.hasDemand() && this.config.traderState !== void 0,
			backoffMs: this.config.resyncBackoffMs ?? DEFAULT_RESYNC_BACKOFF_MS,
			onController: (controller) => {
				this.streamAbort = controller;
			},
			stream: (signal) => this.config.traderState(this.authority, this.traderPdaIndex, signal),
			onMessage: (update) => {
				const message = {
					channel: "traderState",
					authority: update.authority,
					traderPdaIndex: update.traderPdaIndex,
					slot: update.slot,
					messageType: update.messageType,
					version: update.version,
					capabilities: update.capabilities,
					makerFeeOverrideMultiplier: update.makerFeeOverrideMultiplier,
					takerFeeOverrideMultiplier: update.takerFeeOverrideMultiplier,
					subaccounts: update.subaccounts ?? [],
					deltas: update.deltas ?? []
				};
				this.applyMessage(message, "live");
			},
			onDisconnect: () => {
				this.updateStatus((status) => ({
					...status,
					health: this.snapshot() ? "recovering" : "cold",
					isConnected: this.snapshot() !== null
				}));
			},
			onError: (error) => {
				const normalizedError = normalizeBackgroundError(error, "Trader state websocket stream failed");
				this.config.onBackgroundError?.(normalizedError);
				this.updateStatus((status) => ({
					...status,
					health: this.snapshot() ? "recovering" : "cold",
					isConnected: this.snapshot() !== null,
					error: normalizedError
				}));
			},
			afterBackoff: async () => {
				try {
					await this.ensureBootstrapped(true);
				} catch (error) {
					this.config.onBackgroundError?.(error);
				}
			}
		});
	}
	applyMessage(message, health) {
		const current = this.store.getState();
		const now = Date.now();
		const next = message.messageType === "snapshot" ? buildStateFromSnapshotMessage(this.key, message, now, health, current) : applyDeltaMessage(current, message, now, health);
		this.store.setState(next, true);
	}
	async ensureBootstrapped(force) {
		if (this.lifecycle.isClosed()) return this.snapshot();
		if (this.bootstrapPromise) return this.bootstrapPromise;
		if (!force && this.snapshot()) return this.snapshot();
		const current = this.store.getState();
		this.store.setState({
			...current,
			status: {
				...current.status,
				isLoading: current.snapshot === null,
				error: null,
				health: current.snapshot === null ? "cold" : current.status.health === "live" ? "live" : "bootstrapped"
			}
		}, true);
		this.bootstrapPromise = this.config.api.getTraderStateSnapshot(this.authority, { traderPdaIndex: this.traderPdaIndex }).then((response) => {
			const message = toServerMessage(response);
			this.applyMessage(message, "bootstrapped");
			this.ensureStreamLoop();
			return this.snapshot();
		}).catch((error) => {
			const normalizedError = error instanceof Error ? error : /* @__PURE__ */ new Error("Failed to bootstrap trader state");
			this.store.setState({
				...this.store.getState(),
				status: {
					...this.store.getState().status,
					isLoading: false,
					isConnected: this.snapshot() !== null,
					error: normalizedError,
					health: this.snapshot() ? "recovering" : "cold"
				}
			}, true);
			throw normalizedError;
		}).finally(() => {
			this.bootstrapPromise = null;
		});
		return this.bootstrapPromise;
	}
};
var PhoenixTraderStateManagerImpl = class {
	resources = createResourceRegistry();
	constructor(config) {
		this.config = config;
	}
	resource(params) {
		const normalizedParams = {
			authority: params.authority.trim(),
			traderPdaIndex: normalizeTraderPdaIndex(params.traderPdaIndex)
		};
		const key = getTraderStateStoreKey(normalizedParams.authority, normalizedParams.traderPdaIndex);
		return this.resources.getOrCreate(key, () => new PhoenixTraderStateResourceImpl(normalizedParams, this.config, () => {
			this.resources.delete(key);
		}));
	}
	async prefetch(params) {
		const resource = this.resource(params);
		await resource.ready();
		return resource;
	}
	peek(params) {
		return this.resources.peek(getTraderStateStoreKey(params.authority, params.traderPdaIndex));
	}
	clear(params) {
		const key = getTraderStateStoreKey(params.authority, params.traderPdaIndex);
		const resource = this.resources.peek(key);
		if (!resource) return;
		resource.close();
	}
	close() {
		for (const resource of Array.from(this.resources.values())) resource.close();
		this.resources.clear();
	}
};
const createPhoenixTraderStateManager = (config) => new PhoenixTraderStateManagerImpl(config);

//#endregion
//#region src/trader-state/store.ts
const createTraderStateStore = (client, config = {}) => createPhoenixTraderStateManager({
	...config,
	api: { getTraderStateSnapshot: (authority, request) => client.api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: request?.traderPdaIndex }) },
	traderState: client.streams?.traderState
});

//#endregion
//#region src/auth/debug.ts
const isAuthDebugEnabled = () => isRiseDebugEnabled("auth");
const debugAuth = (message, details) => {
	debugRise("auth", message, details);
};

//#endregion
//#region src/auth/index.ts
var auth_exports = /* @__PURE__ */ __exportAll({
	AuthBackoffManager: () => AuthBackoffManager,
	AuthChallengeResponseSchema: () => AuthChallengeResponseSchema,
	AuthResponseSchema: () => AuthResponseSchema,
	AuthSessionManager: () => AuthSessionManager,
	JsonWebKeySetSchema: () => JsonWebKeySetSchema,
	LocalStorageAuthSessionStorage: () => LocalStorageAuthSessionStorage,
	MemoryAuthSessionStorage: () => MemoryAuthSessionStorage,
	PhoenixAuthClient: () => PhoenixAuthClient,
	PrivyWalletChallengeResponseSchema: () => PrivyWalletChallengeResponseSchema,
	WalletNonceResponseSchema: () => WalletNonceResponseSchema,
	WalletTransactionChallengeResponseSchema: () => WalletTransactionChallengeResponseSchema,
	advanceCounter: () => advanceCounter,
	createServiceAccountAuthSigner: () => createServiceAccountAuthSigner,
	debugAuth: () => debugAuth,
	fromSnapshot: () => fromSnapshot,
	isAccessExpired: () => isAccessExpired,
	isAccessExpiringWithin: () => isAccessExpiringWithin,
	isAuthDebugEnabled: () => isAuthDebugEnabled,
	isExternalSessionControl: () => isExternalSessionControl,
	isRefreshExpired: () => isRefreshExpired,
	loadServiceAccountCredentialFromEnv: () => loadServiceAccountCredentialFromEnv,
	loadServiceAccountCredentialFromPath: () => loadServiceAccountCredentialFromPath,
	loginWithServiceAccountCredential: () => loginWithServiceAccountCredential,
	loginWithServiceAccountFromEnv: () => loginWithServiceAccountFromEnv,
	loginWithServiceAccountSigner: () => loginWithServiceAccountSigner,
	resetFromAuthResponse: () => resetFromAuthResponse,
	toSnapshot: () => toSnapshot
});

//#endregion
//#region src/flight/index.ts
var flight_exports = /* @__PURE__ */ __exportAll({
	BUILDER_STATE_SEED: () => BUILDER_STATE_SEED,
	FLIGHT_ACCOUNT_DISCRIMINANTS: () => FLIGHT_ACCOUNT_DISCRIMINANTS,
	FLIGHT_DISCRIMINANTS: () => FLIGHT_DISCRIMINANTS,
	FLIGHT_PROGRAM_ADDRESS: () => FLIGHT_PROGRAM_ADDRESS,
	GLOBAL_STATE_SEED: () => GLOBAL_STATE_SEED,
	PhoenixFlightClient: () => PhoenixFlightClient,
	buildProxyInstructionIx: () => buildProxyInstructionIx,
	buildRegisterBuilderIx: () => buildRegisterBuilderIx,
	buildUpdateFeeIx: () => buildUpdateFeeIx,
	clientFlightInstructionAddresses: () => clientFlightInstructionAddresses,
	decodeBuilderState: () => decodeBuilderState,
	decodeGlobalState: () => decodeGlobalState,
	encodeProxyInstructionData: () => encodeProxyInstructionData,
	encodeProxyInstructionWithFeeOverrideData: () => encodeProxyInstructionWithFeeOverrideData,
	fetchBuilderState: () => fetchBuilderState,
	fetchGlobalState: () => fetchGlobalState,
	flightInstructionAddresses: () => flightInstructionAddresses,
	getBuilderStateDecoder: () => getBuilderStateDecoder,
	getFlightBuilderStateAddress: () => getFlightBuilderStateAddress,
	getFlightGlobalStateAddress: () => getFlightGlobalStateAddress,
	getFlightInstructionAddresses: () => getFlightInstructionAddresses,
	getFlightProgramAddress: () => getFlightProgramAddress,
	getGlobalStateDecoder: () => getGlobalStateDecoder,
	getProxyInstructionPrefixEncoder: () => getProxyInstructionPrefixEncoder,
	getProxyInstructionWithFeeOverrideParamsCodec: () => getProxyInstructionWithFeeOverrideParamsCodec,
	getProxyInstructionWithFeeOverrideParamsDecoder: () => getProxyInstructionWithFeeOverrideParamsDecoder,
	getProxyInstructionWithFeeOverrideParamsEncoder: () => getProxyInstructionWithFeeOverrideParamsEncoder,
	getProxyInstructionWithFeeOverridePrefixEncoder: () => getProxyInstructionWithFeeOverridePrefixEncoder,
	getRegisterBuilderInstructionCodec: () => getRegisterBuilderInstructionCodec,
	getRegisterBuilderInstructionDecoder: () => getRegisterBuilderInstructionDecoder,
	getRegisterBuilderInstructionEncoder: () => getRegisterBuilderInstructionEncoder,
	getRegisterBuilderParamsCodec: () => getRegisterBuilderParamsCodec,
	getRegisterBuilderParamsDecoder: () => getRegisterBuilderParamsDecoder,
	getRegisterBuilderParamsEncoder: () => getRegisterBuilderParamsEncoder,
	getUpdateFeeInstructionCodec: () => getUpdateFeeInstructionCodec,
	getUpdateFeeInstructionDecoder: () => getUpdateFeeInstructionDecoder,
	getUpdateFeeInstructionEncoder: () => getUpdateFeeInstructionEncoder,
	getUpdateFeeParamsCodec: () => getUpdateFeeParamsCodec,
	getUpdateFeeParamsDecoder: () => getUpdateFeeParamsDecoder,
	getUpdateFeeParamsEncoder: () => getUpdateFeeParamsEncoder,
	isFlightClient: () => isFlightClient,
	resolveFlightInstructionAddresses: () => resolveFlightInstructionAddresses,
	resolvePhoenixFlightFeeCollectorTraderAddress: () => resolvePhoenixFlightFeeCollectorTraderAddress,
	resolvePhoenixFlightOrderRequestFields: () => resolvePhoenixFlightOrderRequestFields,
	wrapInstructionWithFlight: () => wrapInstructionWithFlight
});

//#endregion
//#region src/margin/normalize.ts
const parseLeverageTiers = (tiers) => tiers.map((tier) => ({
	upperBoundSize: toBigInt(tier.upperBoundSize),
	maxLeverage: toBigInt(tier.maxLeverage),
	limitOrderRiskFactorBps: toBigInt(tier.limitOrderRiskFactorBps)
}));
const normalizeMarketParams = (market) => ({
	symbol: market.symbol,
	assetId: market.assetId,
	markPriceTicks: toBigInt(market.markPriceTicks),
	tickSize: toBigInt(market.tickSize),
	baseLotDecimals: market.baseLotDecimals,
	leverageTiers: parseLeverageTiers(market.leverageTiers),
	riskFactors: {
		maintenanceMarginFactorBps: toBigInt(market.riskFactors.maintenanceMarginFactorBps),
		backstopMarginFactorBps: toBigInt(market.riskFactors.backstopMarginFactorBps),
		highRiskMarginFactorBps: toBigInt(market.riskFactors.highRiskMarginFactorBps)
	},
	cancelOrderRiskFactorBps: toBigInt(market.cancelOrderRiskFactorBps),
	upnlRiskFactor: toBigInt(market.upnlRiskFactor),
	upnlRiskFactorForWithdrawals: toBigInt(market.upnlRiskFactorForWithdrawals),
	isolatedOnly: market.isolatedOnly
});
const buildNormalizedMarketParamsBySymbol = (markets) => {
	const map = {};
	for (const market of markets) {
		if (map[market.symbol]) throw new Error(`Duplicate market params for symbol ${market.symbol}`);
		map[market.symbol] = normalizeMarketParams(market);
	}
	return map;
};

//#endregion
//#region src/margin/marketParamsStore.ts
const DEFAULT_TTL_MS = 3e4;
const MICRO_USD = 1000000n;
const RISK_FACTOR_BPS_MAX = 1e4;
const resolveMarketsClient = (client) => {
	if ("markets" in client) return typeof client.markets === "function" ? client.markets() : client.markets;
	throw new Error("Margin client does not expose public market endpoints");
};
const expandScientificNotation = (value) => {
	const match = value.trim().toLowerCase().match(/^([+-]?)(\d+)(?:\.(\d*))?e([+-]?\d+)$/);
	if (!match) return value;
	const sign = match[1] ?? "";
	const integerPart = match[2] ?? "0";
	const fractionalPart = match[3] ?? "";
	const exponent = Number(match[4]);
	const digits = `${integerPart}${fractionalPart}`;
	const decimalIndex = integerPart.length + exponent;
	if (decimalIndex <= 0) return `${sign}0.${"0".repeat(-decimalIndex)}${digits}`;
	if (decimalIndex >= digits.length) return `${sign}${digits}${"0".repeat(decimalIndex - digits.length)}`;
	return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
};
const parseUsdToMicros = (value) => {
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new Error("mark price is not finite");
		return parseUsdToMicros(value.toString());
	}
	const trimmed = expandScientificNotation(value).trim();
	if (!trimmed) throw new Error("mark price is empty");
	let sign = 1n;
	let digits = trimmed;
	if (digits.startsWith("+")) digits = digits.slice(1);
	else if (digits.startsWith("-")) {
		sign = -1n;
		digits = digits.slice(1);
	}
	const [whole = "0", fraction = ""] = digits.split(".");
	if (!/^\d+$/.test(whole) || fraction && !/^\d+$/.test(fraction)) throw new Error(`invalid mark price: ${value}`);
	const paddedFraction = `${fraction}000000`.slice(0, 6);
	const micros = BigInt(whole) * MICRO_USD + BigInt(paddedFraction || "0");
	return sign * micros;
};
const priceUsdToTicks = (priceUsd, units) => {
	const priceMicros = parseUsdToMicros(priceUsd);
	const tickSize = BigInt(units.tickSizeInQuoteLotsPerBaseLot);
	if (tickSize === 0n) throw new Error("tick size denominator is zero");
	const scale = 10n ** BigInt(Math.abs(units.baseLotsDecimals));
	let numerator = priceMicros;
	let denominator = tickSize;
	if (units.baseLotsDecimals >= 0) denominator *= scale;
	else numerator *= scale;
	return (numerator / denominator).toString();
};
const riskFactorBpsToMarginBps = (value, field) => {
	if (!Number.isFinite(value)) throw new Error(`${field} risk factor is not finite`);
	if (value < 0) throw new Error(`${field} risk factor must be non-negative`);
	const basisPoints = value;
	if (basisPoints > RISK_FACTOR_BPS_MAX) throw new Error(`${field} risk factor must be at most ${RISK_FACTOR_BPS_MAX} bps`);
	const rounded = Math.round(basisPoints);
	if (Math.abs(rounded - basisPoints) > 1e-9) throw new Error(`${field} risk factor must resolve to whole bps`);
	return rounded.toString();
};
const buildMarketParamsFromSummary = (market, markPriceUsd, opts) => {
	const missingPriceBehavior = opts?.missingPriceBehavior ?? "error";
	if (markPriceUsd === null || markPriceUsd === void 0) {
		if (missingPriceBehavior === "skip") return null;
		if (missingPriceBehavior === "zero") markPriceUsd = 0;
		else throw new Error(`Missing mark price for ${String(market.symbol)}`);
	}
	return {
		symbol: market.symbol,
		assetId: market.assetId,
		markPriceTicks: priceUsdToTicks(markPriceUsd, market.units),
		tickSize: market.units.tickSizeInQuoteLotsPerBaseLot.toString(),
		baseLotDecimals: market.units.baseLotsDecimals,
		leverageTiers: market.leverageTiers.map((tier) => ({
			upperBoundSize: tier.maxSizeBaseLots.toString(),
			maxLeverage: tier.maxLeverage.toString(),
			limitOrderRiskFactorBps: riskFactorBpsToMarginBps(tier.limitOrderRiskFactor, "leverage_tier.limit_order_risk_factor")
		})),
		riskFactors: {
			maintenanceMarginFactorBps: riskFactorBpsToMarginBps(market.riskFactors.maintenance, "maintenance"),
			backstopMarginFactorBps: riskFactorBpsToMarginBps(market.riskFactors.backstop, "backstop"),
			highRiskMarginFactorBps: riskFactorBpsToMarginBps(market.riskFactors.highRisk, "high_risk")
		},
		cancelOrderRiskFactorBps: riskFactorBpsToMarginBps(market.riskFactors.cancelOrder, "cancel_order"),
		upnlRiskFactor: riskFactorBpsToMarginBps(market.riskFactors.upnl, "upnl"),
		upnlRiskFactorForWithdrawals: riskFactorBpsToMarginBps(market.riskFactors.upnlForWithdrawals, "upnl_for_withdrawals"),
		isolatedOnly: market.isolatedOnly
	};
};
const buildMarketParamsBySymbol = (markets, markPricesBySymbol, opts) => {
	const paramsBySymbol = {};
	for (const market of markets) {
		const symbol = String(market.symbol);
		const params = buildMarketParamsFromSummary(market, markPricesBySymbol[symbol], opts);
		if (!params) continue;
		paramsBySymbol[symbol] = params;
	}
	return paramsBySymbol;
};
const defaultPriceSource = { async getMarkPrices(symbols, client) {
	const marketsClient = resolveMarketsClient(client);
	const entries = await Promise.all(symbols.map(async (symbol) => {
		return [symbol, (await marketsClient.getMarket(symbol)).market.markPrice?.price ?? null];
	}));
	return Object.fromEntries(entries);
} };
var MarginMarketParamsStore = class {
	client;
	ttlMs;
	autoRefreshIntervalMs;
	priceSource;
	missingPriceBehavior;
	now;
	refreshPromise = null;
	lastSnapshot = null;
	lastMarkets = null;
	listeners = /* @__PURE__ */ new Set();
	timer = null;
	constructor(opts) {
		this.client = opts.client;
		this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
		this.autoRefreshIntervalMs = opts.autoRefreshIntervalMs;
		this.priceSource = opts.priceSource ?? defaultPriceSource;
		this.missingPriceBehavior = opts.missingPriceBehavior ?? "error";
		this.now = opts.now ?? Date.now;
		if (this.autoRefreshIntervalMs !== void 0) this.startAutoRefresh();
	}
	subscribe(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	async getMarketParamsBySymbol() {
		return (await this.getSnapshot()).paramsBySymbol;
	}
	async getSnapshot() {
		if (this.lastSnapshot && !this.isExpired()) return this.lastSnapshot;
		return this.refresh();
	}
	async refresh() {
		if (this.refreshPromise) return this.refreshPromise;
		this.refreshPromise = this.refreshInternal().finally(() => {
			this.refreshPromise = null;
		});
		return this.refreshPromise;
	}
	updateMarkPrices(markPricesBySymbol) {
		if (!this.lastMarkets) throw new Error("Market summaries have not been loaded yet");
		const paramsBySymbol = buildMarketParamsBySymbol(this.lastMarkets, markPricesBySymbol, { missingPriceBehavior: this.missingPriceBehavior });
		this.updateSnapshot(paramsBySymbol, this.lastSnapshot?.slot);
	}
	startAutoRefresh() {
		if (this.timer || this.autoRefreshIntervalMs === void 0) return;
		this.timer = setInterval(() => {
			this.refresh().catch(() => void 0);
		}, this.autoRefreshIntervalMs);
	}
	stopAutoRefresh() {
		if (!this.timer) return;
		clearInterval(this.timer);
		this.timer = null;
	}
	isExpired() {
		if (!this.lastSnapshot) return true;
		if (!Number.isFinite(this.ttlMs)) return false;
		return this.now() - this.lastSnapshot.updatedAt > this.ttlMs;
	}
	async refreshInternal() {
		const marketsResponse = await resolveMarketsClient(this.client).getMarkets();
		const markets = marketsResponse.markets;
		const symbols = markets.map((market) => String(market.symbol));
		const markPricesBySymbol = await this.priceSource.getMarkPrices(symbols, this.client);
		this.lastMarkets = markets;
		const paramsBySymbol = buildMarketParamsBySymbol(markets, markPricesBySymbol, { missingPriceBehavior: this.missingPriceBehavior });
		return this.updateSnapshot(paramsBySymbol, marketsResponse.slot);
	}
	updateSnapshot(paramsBySymbol, slot) {
		const snapshot = {
			paramsBySymbol,
			updatedAt: this.now(),
			slot
		};
		this.lastSnapshot = snapshot;
		for (const listener of this.listeners) listener(snapshot);
		return snapshot;
	}
};

//#endregion
//#region src/margin/liquidation.ts
const QUOTE_LOTS_PER_USD$1 = 1e6;
const EPSILON = 1e-12;
const BPS_DENOMINATOR$1 = 1e4;
const MAX_HAWKEYE_LIQUIDATION_TICKS = 4294967295n;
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
const calculateLiquidationPriceUsd = ({ positionSize, entryPriceUsd, leverage, maintenanceMarginBps, upnlRiskFactorBps = BPS_DENOMINATOR$1, collateralUsd, otherAssetUnrealizedPnlUsd = 0, otherAssetMaintenanceMarginUsd = 0, targetLimitOrderMaintenanceCoefficient = 0, allowNonPositive = false }) => {
	if (Math.abs(positionSize) < EPSILON || leverage <= 0 || maintenanceMarginBps <= 0) return null;
	const price = solveLiquidationPriceUsd({
		positionSize,
		entryPriceUsd,
		leverage,
		maintenanceMarginBps,
		targetUpnlMultiplier: 1,
		collateralUsd,
		otherAssetUnrealizedPnlUsd,
		otherAssetMaintenanceMarginUsd,
		targetLimitOrderMaintenanceCoefficient
	});
	if (price === null) return null;
	const discountedPrice = targetUnrealizedPnlUsd(positionSize, entryPriceUsd, price) > EPSILON && upnlRiskFactorBps < BPS_DENOMINATOR$1 ? solveLiquidationPriceUsd({
		positionSize,
		entryPriceUsd,
		leverage,
		maintenanceMarginBps,
		targetUpnlMultiplier: upnlRiskFactorBps / BPS_DENOMINATOR$1,
		collateralUsd,
		otherAssetUnrealizedPnlUsd,
		otherAssetMaintenanceMarginUsd,
		targetLimitOrderMaintenanceCoefficient
	}) : price;
	if (discountedPrice === null || !Number.isFinite(discountedPrice) || !allowNonPositive && discountedPrice <= 0) return null;
	return discountedPrice;
};
const solveLiquidationPriceUsd = ({ positionSize, entryPriceUsd, leverage, maintenanceMarginBps, targetUpnlMultiplier, collateralUsd, otherAssetUnrealizedPnlUsd, otherAssetMaintenanceMarginUsd, targetLimitOrderMaintenanceCoefficient }) => {
	if (!Number.isFinite(targetLimitOrderMaintenanceCoefficient) || targetLimitOrderMaintenanceCoefficient < 0) return null;
	const maintenanceRatio = maintenanceMarginBps / BPS_DENOMINATOR$1 / leverage;
	const maintenanceCoefficient = Math.abs(positionSize) * maintenanceRatio + targetLimitOrderMaintenanceCoefficient;
	const numerator = collateralUsd + otherAssetUnrealizedPnlUsd - otherAssetMaintenanceMarginUsd - targetUpnlMultiplier * entryPriceUsd * positionSize;
	const denominator = maintenanceCoefficient - targetUpnlMultiplier * positionSize;
	if (Math.abs(denominator) < EPSILON) return null;
	const price = numerator / denominator;
	return Number.isFinite(price) ? price : null;
};
const targetUnrealizedPnlUsd = (positionSize, entryPriceUsd, priceUsd) => positionSize * (priceUsd - entryPriceUsd);
/**
* Computes Hawkeye-compatible static liquidation prices for a subaccount.
*
* These prices use the current margin snapshot and do not simulate any future
* fills. They are the canonical value to compare against program/Hawkeye
* output for the current state.
*/
const computeSubaccountLiquidationPricesFromMargin = (subaccount, marketsBySymbol) => ({
	subaccountIndex: subaccount.subaccountIndex,
	positions: subaccount.marketMargins.flatMap((market) => {
		const marketParams = marketsBySymbol[market.symbol];
		if (!marketParams) throw new Error(`Missing market params for symbol ${market.symbol}`);
		const liquidationPrice = computeMarketLiquidationPriceFromMargin(market, subaccount, marketParams);
		return liquidationPrice ? [liquidationPrice] : [];
	})
});
/**
* Computes Hawkeye-compatible static liquidation prices for every subaccount
* in a trader margin result.
*/
const computeTraderLiquidationPricesFromMargin = (trader, marketsBySymbol) => ({
	authority: trader.authority,
	traderPdaIndex: trader.traderPdaIndex,
	subaccounts: trader.subaccounts.map((subaccount) => computeSubaccountLiquidationPricesFromMargin(subaccount, marketsBySymbol))
});
/**
* Computes one market's static/current-state liquidation price from a margin
* result.
*
* The returned boundary assumes only the target-market mark changes. Resting
* orders affect current maintenance margin through the supplied margin result,
* but they do not fill along the price path.
*/
const computeMarketLiquidationPriceFromMargin = (market, subaccount, marketParams) => {
	const basePositionLots = toBigInt(market.basePositionLots);
	if (basePositionLots === 0n) return null;
	const basePositionUnits = baseLotsToUnits(basePositionLots, marketParams.baseLotDecimals);
	if (!Number.isFinite(basePositionUnits) || Math.abs(basePositionUnits) === 0) return null;
	const virtualQuotePositionLots = toBigInt(market.virtualQuotePositionLots);
	validateEntryPriceSignInvariant(market.symbol, basePositionLots, virtualQuotePositionLots);
	const entryPriceUsd = quoteLotsToUsd(absBigInt(virtualQuotePositionLots)) / Math.abs(basePositionUnits);
	const currentMarkTicks = toBigInt(marketParams.markPriceTicks);
	if (isLiquidatableAtTicks(currentMarkTicks, market, subaccount, marketParams)) return {
		symbol: market.symbol,
		basePositionLots: market.basePositionLots,
		basePositionUnits,
		entryPriceUsd,
		liquidationPriceUsd: markPriceUsdFromParams(marketParams),
		liquidationPriceTicks: currentMarkTicks.toString()
	};
	const liquidationPriceTicks = findLiquidationBoundaryTicks(market, subaccount, marketParams);
	const liquidationPriceUsd = liquidationPriceTicks === null ? null : ticksToPriceUsd(liquidationPriceTicks, marketParams);
	return {
		symbol: market.symbol,
		basePositionLots: market.basePositionLots,
		basePositionUnits,
		entryPriceUsd,
		liquidationPriceUsd,
		liquidationPriceTicks: liquidationPriceTicks?.toString() ?? null
	};
};
const otherMarketMaintenanceMarginQuoteLots = (market, subaccount) => {
	return checkedSubtractQuoteLots(toBigInt(subaccount.margin.maintenanceMarginQuoteLots), toBigInt(market.maintenanceMarginQuoteLots), `Portfolio maintenance margin underflow for symbol ${market.symbol}`);
};
const checkedSubtractQuoteLots = (minuend, subtrahend, underflowMessage) => {
	if (minuend < subtrahend) throw new Error(`${underflowMessage}: ${minuend.toString()} < ${subtrahend.toString()}`);
	return minuend - subtrahend;
};
const validateEntryPriceSignInvariant = (symbol, basePositionLots, virtualQuotePositionLots) => {
	if (basePositionLots > 0n && virtualQuotePositionLots > 0n || basePositionLots < 0n && virtualQuotePositionLots < 0n) throw new Error(`Invalid position sign invariant for ${symbol}: basePositionLots and virtualQuotePositionLots must have opposite signs`);
};
const quoteLotsToUsd = (quoteLots) => Number(quoteLots) / QUOTE_LOTS_PER_USD$1;
const baseLotsToUnits = (baseLots, baseLotDecimals) => Number(baseLots) / Math.pow(10, baseLotDecimals);
const ticksToPriceUsd = (ticks, marketParams) => {
	return Number(ticks * toBigInt(marketParams.tickSize)) * Math.pow(10, marketParams.baseLotDecimals) / QUOTE_LOTS_PER_USD$1;
};
const markPriceUsdFromParams = (marketParams) => ticksToPriceUsd(toBigInt(marketParams.markPriceTicks), marketParams);
const findLiquidationBoundaryTicks = (market, subaccount, marketParams) => {
	const basePositionLots = toBigInt(market.basePositionLots);
	if (basePositionLots === 0n) return null;
	const currentMarkTicks = toBigInt(marketParams.markPriceTicks);
	if (currentMarkTicks <= 0n) return null;
	if (basePositionLots > 0n) {
		if (!isLiquidatableAtTicks(0n, market, subaccount, marketParams)) return null;
		let low = 0n;
		let high = currentMarkTicks;
		while (low + 1n < high) {
			const mid = low + (high - low) / 2n;
			if (isLiquidatableAtTicks(mid, market, subaccount, marketParams)) low = mid;
			else high = mid;
		}
		return low;
	}
	if (!isLiquidatableAtTicks(MAX_HAWKEYE_LIQUIDATION_TICKS, market, subaccount, marketParams)) return null;
	let low = currentMarkTicks;
	let high = MAX_HAWKEYE_LIQUIDATION_TICKS;
	while (low + 1n < high) {
		const mid = low + (high - low) / 2n;
		if (isLiquidatableAtTicks(mid, market, subaccount, marketParams)) high = mid;
		else low = mid;
	}
	return high;
};
const isLiquidatableAtTicks = (ticks, market, subaccount, marketParams) => {
	const basePositionLots = toBigInt(market.basePositionLots);
	const virtualQuotePositionLots = toBigInt(market.virtualQuotePositionLots);
	const tickSize = toBigInt(marketParams.tickSize);
	const rawTargetPnl = virtualQuotePositionLots + basePositionLots * ticks * tickSize;
	const upnlRiskFactor = toBigInt(marketParams.upnlRiskFactor);
	const targetDiscountedPnl = rawTargetPnl > 0n ? applyBpsCeil(rawTargetPnl, upnlRiskFactor) : rawTargetPnl;
	const effectiveCollateral = toBigInt(subaccount.margin.collateralBalanceQuoteLots) + toBigInt(subaccount.margin.unsettledFundingQuoteLots) + (toBigInt(subaccount.margin.discountedUnrealizedPnlQuoteLots) - toBigInt(market.discountedUnrealizedPnlQuoteLots)) + targetDiscountedPnl;
	if (effectiveCollateral < 0n) return true;
	const targetMaintenance = maintenanceMarginAtTicks(ticks, market, subaccount, marketParams);
	return effectiveCollateral < otherMarketMaintenanceMarginQuoteLots(market, subaccount) + targetMaintenance;
};
const maintenanceMarginAtTicks = (ticks, market, subaccount, marketParams) => {
	return applyBps(initialMarginForAssetAtTicks(toBigInt(market.basePositionLots), aggregateLimitOrderState(market, subaccount, toBigInt(marketParams.markPriceTicks)), ticks, marketParams), toBigInt(marketParams.riskFactors.maintenanceMarginFactorBps));
};
const aggregateLimitOrderState = (market, subaccount, markPriceTicks) => aggregateLimitOrderStateFromOrders(subaccount.limitOrders.filter((order) => order.symbol === market.symbol).map((order) => ({
	side: order.side,
	priceTicks: toBigInt(order.priceTicks),
	baseLotsRemaining: toBigInt(order.tradeSizeRemainingLots),
	reduceOnly: order.reduceOnly
})), toBigInt(market.basePositionLots), markPriceTicks);
/**
* Aggregates resting orders into the limit-order margin state used by the
* liquidation predicates. Best-price sentinels are built relative to the
* given mark: only orders that could cross at that mark reserve fill-loss
* margin, mirroring the canonical adverse-only sentinel semantics.
*/
const aggregateLimitOrderStateFromOrders = (orders, basePositionLots, markPriceTicks) => {
	let totalNonReduceOnlyAskBaseLots = 0n;
	let totalReduceOnlyAskBaseLots = 0n;
	let totalNonReduceOnlyBidBaseLots = 0n;
	let totalReduceOnlyBidBaseLots = 0n;
	let lowestAsk = 0n;
	let highestBid = 0n;
	for (const order of orders) {
		const size = order.baseLotsRemaining;
		const priceTicks = order.priceTicks;
		if (order.side === "ask") {
			if (priceTicks < markPriceTicks) lowestAsk = lowestAsk === 0n ? priceTicks : minBigInt(lowestAsk, priceTicks);
			if (order.reduceOnly) totalReduceOnlyAskBaseLots += size;
			else totalNonReduceOnlyAskBaseLots += size;
		} else {
			if (priceTicks > markPriceTicks) highestBid = maxBigInt(highestBid, priceTicks);
			if (order.reduceOnly) totalReduceOnlyBidBaseLots += size;
			else totalNonReduceOnlyBidBaseLots += size;
		}
	}
	if (basePositionLots >= 0n) {
		totalReduceOnlyAskBaseLots = minBigInt(totalReduceOnlyAskBaseLots, basePositionLots);
		totalReduceOnlyBidBaseLots = 0n;
	} else {
		totalReduceOnlyAskBaseLots = 0n;
		totalReduceOnlyBidBaseLots = minBigInt(totalReduceOnlyBidBaseLots, absBigInt(basePositionLots));
	}
	return {
		totalNonReduceOnlyAskBaseLots,
		totalReduceOnlyAskBaseLots,
		totalNonReduceOnlyBidBaseLots,
		totalReduceOnlyBidBaseLots,
		lowestAsk,
		highestBid
	};
};
const initialMarginForAssetAtTicks = (position, limitOrderState, ticks, marketParams) => {
	const totalBid = limitOrderState.totalNonReduceOnlyBidBaseLots;
	const totalAsk = limitOrderState.totalNonReduceOnlyAskBaseLots;
	const totalBidAll = totalBid + limitOrderState.totalReduceOnlyBidBaseLots;
	const totalAskAll = totalAsk + limitOrderState.totalReduceOnlyAskBaseLots;
	if (position === 0n && totalBid === 0n && totalAsk === 0n && totalBidAll === 0n && totalAskAll === 0n) return 0n;
	const tickSize = toBigInt(marketParams.tickSize);
	const assetUnitPrice = ticks * tickSize;
	let collateralRequired = 0n;
	let existingPositionMarginOffset = 0n;
	if (position !== 0n) {
		const absolutePositionSize = absBigInt(position);
		const leverageBasedMargin = divCeil(assetUnitPrice * absolutePositionSize, getLeverageConstant(marketParams.leverageTiers, absolutePositionSize));
		collateralRequired += leverageBasedMargin;
		existingPositionMarginOffset = leverageBasedMargin;
	}
	const marginBid = totalBid > 0n ? marginIncreaseForBids$1(position, totalBid, assetUnitPrice, marketParams.leverageTiers, existingPositionMarginOffset) : 0n;
	const marginAsk = totalAsk > 0n ? marginIncreaseForAsks$1(position, totalAsk, assetUnitPrice, marketParams.leverageTiers, existingPositionMarginOffset) : 0n;
	collateralRequired += maxBigInt(marginBid, marginAsk);
	collateralRequired += totalBidAll > 0n ? limitOrderFillLoss$1("bid", totalBidAll, limitOrderState.highestBid, assetUnitPrice, tickSize) : 0n;
	collateralRequired += totalAskAll > 0n ? limitOrderFillLoss$1("ask", totalAskAll, limitOrderState.lowestAsk, assetUnitPrice, tickSize) : 0n;
	return collateralRequired;
};
const marginIncreaseForBids$1 = (position, bidSize, assetUnitPrice, tiers, existingPositionMarginOffset) => {
	if (bidSize + position - absBigInt(position) <= 0n) return 0n;
	const totalExposure = absBigInt(position + bidSize);
	return applyBpsCeil(maxBigInt(divCeil(assetUnitPrice * totalExposure, getLeverageConstant(tiers, totalExposure)) - existingPositionMarginOffset, 0n), getLimitOrderRiskFactor(tiers, totalExposure));
};
const marginIncreaseForAsks$1 = (position, askSize, assetUnitPrice, tiers, existingPositionMarginOffset) => {
	if (askSize - position - absBigInt(position) <= 0n) return 0n;
	const totalExposure = absBigInt(position - askSize);
	return applyBpsCeil(maxBigInt(divCeil(assetUnitPrice * totalExposure, getLeverageConstant(tiers, totalExposure)) - existingPositionMarginOffset, 0n), getLimitOrderRiskFactor(tiers, totalExposure));
};
const limitOrderFillLoss$1 = (side, size, limitPriceTicks, assetUnitPrice, tickSize) => {
	if (limitPriceTicks === 0n) return 0n;
	const limitPrice = limitPriceTicks * tickSize;
	if (side === "bid") return limitPrice > assetUnitPrice ? size * (limitPrice - assetUnitPrice) : 0n;
	return limitPrice < assetUnitPrice ? size * (assetUnitPrice - limitPrice) : 0n;
};
const minBigInt = (a, b) => a < b ? a : b;
const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;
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
const computeProjectedLiquidation = (input, marketParams) => {
	const fills = [];
	let basePositionLots = input.basePositionLots;
	let virtualQuotePositionLots = input.virtualQuotePositionLots;
	if (basePositionLots === 0n) return {
		liquidationPriceTicks: null,
		staticLiquidationPriceTicks: null,
		fills
	};
	const isLong = basePositionLots > 0n;
	let simMarkTicks = toBigInt(marketParams.markPriceTicks);
	if (simMarkTicks <= 0n) return {
		liquidationPriceTicks: null,
		staticLiquidationPriceTicks: null,
		fills
	};
	const consumed = input.visibleOrders.map(() => false);
	const fillOrder = input.visibleOrders.map((_, index) => index).filter((index) => {
		const order = input.visibleOrders[index];
		return !order.reduceOnly && (order.side === "bid" ? isLong : !isLong);
	}).sort((a, b) => {
		const priceA = input.visibleOrders[a].priceTicks;
		const priceB = input.visibleOrders[b].priceTicks;
		const ordered = isLong ? priceB - priceA : priceA - priceB;
		return ordered > 0n ? 1 : ordered < 0n ? -1 : 0;
	});
	let limitOrderState = input.limitOrderState;
	let staticLiquidationPriceTicks = null;
	let nextFill = 0;
	for (;;) {
		if (isProjectedLiquidatableAtTicks(simMarkTicks, basePositionLots, virtualQuotePositionLots, limitOrderState, input, marketParams)) return {
			liquidationPriceTicks: simMarkTicks,
			staticLiquidationPriceTicks: nextFill === 0 ? simMarkTicks : staticLiquidationPriceTicks,
			fills
		};
		const boundary = findProjectedLiquidationBoundaryTicks(basePositionLots, virtualQuotePositionLots, limitOrderState, simMarkTicks, input, marketParams);
		if (nextFill === 0) staticLiquidationPriceTicks = boundary;
		if (nextFill >= fillOrder.length) return {
			liquidationPriceTicks: boundary,
			staticLiquidationPriceTicks,
			fills
		};
		const order = input.visibleOrders[fillOrder[nextFill]];
		if (boundary !== null) {
			if (isLong ? boundary >= order.priceTicks : boundary <= order.priceTicks) return {
				liquidationPriceTicks: boundary,
				staticLiquidationPriceTicks,
				fills
			};
		}
		const deltaBaseLots = order.side === "bid" ? order.baseLotsRemaining : -order.baseLotsRemaining;
		const fillUnitPrice = order.priceTicks * toBigInt(marketParams.tickSize);
		basePositionLots += deltaBaseLots;
		virtualQuotePositionLots -= deltaBaseLots * fillUnitPrice;
		if (basePositionLots < I64_MIN || basePositionLots > I64_MAX || virtualQuotePositionLots < I64_MIN || virtualQuotePositionLots > I64_MAX) return {
			liquidationPriceTicks: null,
			staticLiquidationPriceTicks,
			fills
		};
		consumed[fillOrder[nextFill]] = true;
		fills.push({
			side: order.side,
			priceTicks: order.priceTicks,
			baseLots: order.baseLotsRemaining
		});
		nextFill += 1;
		simMarkTicks = order.priceTicks;
		limitOrderState = aggregateLimitOrderStateFromOrders(input.visibleOrders.filter((_, index) => !consumed[index]), basePositionLots, simMarkTicks);
	}
};
const isProjectedLiquidatableAtTicks = (ticks, basePositionLots, virtualQuotePositionLots, limitOrderState, input, marketParams) => {
	const tickSize = toBigInt(marketParams.tickSize);
	const rawTargetPnl = virtualQuotePositionLots + basePositionLots * ticks * tickSize;
	const upnlRiskFactor = toBigInt(marketParams.upnlRiskFactor);
	const targetDiscountedPnl = rawTargetPnl > 0n ? applyBpsCeil(rawTargetPnl, upnlRiskFactor) : rawTargetPnl;
	const effectiveCollateral = input.collateralBalanceQuoteLots + input.portfolioUnsettledFundingQuoteLots + (input.portfolioDiscountedUnrealizedPnlQuoteLots - input.targetDiscountedUnrealizedPnlQuoteLots) + targetDiscountedPnl;
	if (effectiveCollateral < 0n) return true;
	return effectiveCollateral < checkedSubtractQuoteLots(input.portfolioMaintenanceMarginQuoteLots, input.targetMaintenanceMarginQuoteLots, "Portfolio maintenance margin underflow in projected liquidation") + applyBps(initialMarginForAssetAtTicks(basePositionLots, limitOrderState, ticks, marketParams), toBigInt(marketParams.riskFactors.maintenanceMarginFactorBps));
};
const findProjectedLiquidationBoundaryTicks = (basePositionLots, virtualQuotePositionLots, limitOrderState, currentMarkTicks, input, marketParams) => {
	const liquidatable = (ticks) => isProjectedLiquidatableAtTicks(ticks, basePositionLots, virtualQuotePositionLots, limitOrderState, input, marketParams);
	if (basePositionLots > 0n) {
		if (!liquidatable(0n)) return null;
		let low = 0n;
		let high = currentMarkTicks;
		while (low + 1n < high) {
			const mid = low + (high - low) / 2n;
			if (liquidatable(mid)) low = mid;
			else high = mid;
		}
		return low;
	}
	if (!liquidatable(MAX_HAWKEYE_LIQUIDATION_TICKS)) return null;
	let low = currentMarkTicks;
	let high = MAX_HAWKEYE_LIQUIDATION_TICKS;
	while (low + 1n < high) {
		const mid = low + (high - low) / 2n;
		if (liquidatable(mid)) high = mid;
		else low = mid;
	}
	return high;
};
/**
* Computes the projected liquidation price for one market from computed margin
* results, mirroring {@link computeMarketLiquidationPriceFromMargin}.
*
* Use this alongside the static market liquidation price to show the difference
* between "current state" and "position-side orders fill first" risk. Returns
* `null` for markets without a position.
*/
const computeMarketProjectedLiquidationFromMargin = (market, subaccount, marketParams, compute = computeProjectedLiquidation) => {
	const input = buildProjectedLiquidationInput(market, subaccount, marketParams);
	if (input === null) return null;
	const result = compute(input, marketParams);
	return {
		symbol: market.symbol,
		basePositionLots: market.basePositionLots,
		liquidationPriceUsd: result.liquidationPriceTicks === null ? null : projectedTicksToPriceUsd(result.liquidationPriceTicks, marketParams),
		liquidationPriceTicks: result.liquidationPriceTicks?.toString() ?? null,
		staticLiquidationPriceTicks: result.staticLiquidationPriceTicks?.toString() ?? null,
		fills: result.fills
	};
};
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
const computeSubaccountProjectedLiquidationFromMargin = (subaccount, marketsBySymbol, compute) => ({
	subaccountIndex: subaccount.subaccountIndex,
	positions: subaccount.marketMargins.flatMap((market) => {
		const marketParams = marketsBySymbol[market.symbol];
		if (!marketParams) throw new Error(`Missing market params for symbol ${market.symbol}`);
		const projected = computeMarketProjectedLiquidationFromMargin(market, subaccount, marketParams, compute);
		return projected ? [projected] : [];
	})
});
const buildProjectedLiquidationInput = (market, subaccount, marketParams) => {
	const basePositionLots = toBigInt(market.basePositionLots);
	if (basePositionLots === 0n) return null;
	const markPriceTicks = toBigInt(marketParams.markPriceTicks);
	const visibleOrders = subaccount.limitOrders.filter((order) => order.symbol === market.symbol).map((order) => ({
		side: order.side,
		priceTicks: toBigInt(order.priceTicks),
		baseLotsRemaining: toBigInt(order.tradeSizeRemainingLots),
		reduceOnly: order.reduceOnly
	}));
	return {
		basePositionLots,
		virtualQuotePositionLots: toBigInt(market.virtualQuotePositionLots),
		limitOrderState: aggregateLimitOrderStateFromOrders(visibleOrders, basePositionLots, markPriceTicks),
		visibleOrders,
		collateralBalanceQuoteLots: toBigInt(subaccount.margin.collateralBalanceQuoteLots),
		portfolioUnsettledFundingQuoteLots: toBigInt(subaccount.margin.unsettledFundingQuoteLots),
		portfolioDiscountedUnrealizedPnlQuoteLots: toBigInt(subaccount.margin.discountedUnrealizedPnlQuoteLots),
		portfolioMaintenanceMarginQuoteLots: toBigInt(subaccount.margin.maintenanceMarginQuoteLots),
		targetDiscountedUnrealizedPnlQuoteLots: toBigInt(market.discountedUnrealizedPnlQuoteLots),
		targetMaintenanceMarginQuoteLots: toBigInt(market.maintenanceMarginQuoteLots)
	};
};
const projectedTicksToPriceUsd = (ticks, marketParams) => {
	return Number(ticks * toBigInt(marketParams.tickSize)) * Math.pow(10, marketParams.baseLotDecimals) / QUOTE_LOTS_PER_USD$1;
};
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
const createProjectedLiquidationCalculator = (options) => {
	const maxCacheEntries = options?.maxCacheEntries ?? 128;
	const cache = /* @__PURE__ */ new Map();
	return (input, marketParams) => {
		const key = projectedLiquidationCacheKey(input, marketParams);
		const cached = cache.get(key);
		if (cached) {
			const markTicks = toBigInt(marketParams.markPriceTicks);
			const boundary = cached.staticLiquidationPriceTicks;
			if (boundary === null ? markTicks > 0n : input.basePositionLots > 0n ? markTicks > boundary : markTicks < boundary) {
				cache.delete(key);
				cache.set(key, cached);
				return cached;
			}
			cache.delete(key);
		}
		const result = computeProjectedLiquidation(input, marketParams);
		cache.set(key, result);
		if (cache.size > maxCacheEntries) {
			const oldest = cache.keys().next().value;
			if (oldest !== void 0) cache.delete(oldest);
		}
		return result;
	};
};
const projectedLiquidationCacheKey = (input, marketParams) => {
	const state = input.limitOrderState;
	const orders = input.visibleOrders.map((order) => `${order.side}:${order.priceTicks}:${order.baseLotsRemaining}:${order.reduceOnly ? 1 : 0}`).join(",");
	const tiers = marketParams.leverageTiers.map((tier) => `${tier.upperBoundSize}:${tier.maxLeverage}:${tier.limitOrderRiskFactorBps}`).join(",");
	return [
		marketParams.symbol,
		input.basePositionLots,
		input.virtualQuotePositionLots,
		input.collateralBalanceQuoteLots,
		input.portfolioUnsettledFundingQuoteLots,
		input.portfolioDiscountedUnrealizedPnlQuoteLots,
		input.portfolioMaintenanceMarginQuoteLots,
		input.targetDiscountedUnrealizedPnlQuoteLots,
		input.targetMaintenanceMarginQuoteLots,
		state.totalNonReduceOnlyAskBaseLots,
		state.totalReduceOnlyAskBaseLots,
		state.totalNonReduceOnlyBidBaseLots,
		state.totalReduceOnlyBidBaseLots,
		state.lowestAsk,
		state.highestBid,
		orders,
		marketParams.tickSize,
		marketParams.upnlRiskFactor,
		marketParams.riskFactors.maintenanceMarginFactorBps,
		tiers
	].join("|");
};

//#endregion
//#region src/margin/compute.ts
const buildMarketParamsBySymbol$1 = (markets) => {
	const map = {};
	for (const market of markets) {
		if (map[market.symbol]) throw new Error(`Duplicate market params for symbol ${market.symbol}`);
		map[market.symbol] = market;
	}
	return map;
};
const createMarginCalculator = (markets) => {
	const normalized = buildNormalizedMarketParamsBySymbol(markets);
	return {
		markets: normalized,
		computeTraderMargin: (inputs, callOptions) => computeTraderMargin(inputs, normalized, callOptions),
		computeSubaccountMargin: (inputs, callOptions) => computeSubaccountMargin(inputs, normalized, callOptions),
		computeTraderMarginFromInputs: (inputs, callOptions) => computeTraderMarginFromInputs(inputs, normalized, callOptions),
		computeSubaccountMarginFromInputs: (inputs, callOptions) => computeSubaccountMarginFromInputs(inputs, normalized, callOptions),
		computeTraderLiquidationPricesFromInputs: (inputs) => computeTraderLiquidationPricesFromInputs(inputs, normalized),
		computeSubaccountLiquidationPricesFromInputs: (inputs) => computeSubaccountLiquidationPricesFromInputs(inputs, normalized),
		simulateMargin: (inputs) => simulateMarginFromInputs(inputs, normalized),
		simulateMarginScenarios: (inputs) => simulateMarginScenariosFromInputs(inputs, normalized),
		simulatePositionFill: (inputs) => simulatePositionFillFromInputs(inputs, normalized)
	};
};
const computeTraderMargin = (inputs, marketsBySymbol, options) => {
	return computeTraderMarginFromInputs(inputs, marketsBySymbol, options);
};
const computeSubaccountMargin = (inputs, marketsBySymbol, options) => {
	return computeSubaccountMarginFromInputs(inputs, marketsBySymbol, options);
};
const computeTraderMarginFromInputs = (inputs, marketsBySymbol, options) => ({
	authority: inputs.authority,
	traderPdaIndex: inputs.traderPdaIndex,
	subaccounts: inputs.subaccounts.map((subaccount) => computeSubaccountMarginFromInputs(subaccount, marketsBySymbol, options))
});
const computeSubaccountMarginFromInputs = (inputs, marketsBySymbol, options) => {
	const marketMargins = [];
	const limitOrders = [];
	let totalInitialMargin = 0n;
	let hasOrderLeverageAdjustedInitialMargin = false;
	let totalOrderLeverageAdjustedInitialMargin = 0n;
	let totalInitialMarginForWithdrawals = 0n;
	let totalMaintenanceMargin = 0n;
	let totalCancelMargin = 0n;
	let totalBackstopMargin = 0n;
	let totalHighRiskMargin = 0n;
	let totalLimitOrderMargin = 0n;
	let totalUnrealizedPnl = 0n;
	let totalDiscountedUnrealizedPnl = 0n;
	let totalDiscountedPnlForWithdrawals = 0n;
	let totalUnsettledFunding = 0n;
	let totalAccumulatedFunding = 0n;
	const seenSymbols = /* @__PURE__ */ new Set();
	for (const marketInput of inputs.markets) {
		if (seenSymbols.has(marketInput.symbol)) throw new Error(`Duplicate margin inputs for symbol ${marketInput.symbol}`);
		seenSymbols.add(marketInput.symbol);
		const symbol = marketInput.symbol;
		const marketParams = marketsBySymbol[symbol];
		if (!marketParams) throw new Error(`Missing market params for symbol ${symbol}`);
		const result = computeMarketMarginFromInputs(marketInput, marketParams, options);
		marketMargins.push(result.market);
		limitOrders.push(...result.limitOrders);
		totalInitialMargin += result.margin.initialMargin;
		hasOrderLeverageAdjustedInitialMargin = hasOrderLeverageAdjustedInitialMargin || result.margin.orderLeverageAdjustedInitialMargin !== void 0;
		totalOrderLeverageAdjustedInitialMargin += result.margin.orderLeverageAdjustedInitialMargin ?? result.margin.initialMargin;
		totalInitialMarginForWithdrawals += result.margin.initialMarginForWithdrawals;
		totalMaintenanceMargin += result.margin.maintenanceMargin;
		totalCancelMargin += result.margin.cancelMargin;
		totalBackstopMargin += result.margin.backstopMargin;
		totalHighRiskMargin += result.margin.highRiskMargin;
		totalLimitOrderMargin += result.margin.limitOrderMargin;
		totalUnrealizedPnl += result.margin.unrealizedPnl;
		totalDiscountedUnrealizedPnl += result.margin.discountedUnrealizedPnl;
		totalDiscountedPnlForWithdrawals += result.margin.discountedPnlForWithdrawals;
		totalUnsettledFunding += result.margin.unsettledFunding;
		totalAccumulatedFunding += result.margin.accumulatedFunding;
	}
	marketMargins.sort((a, b) => a.symbol.localeCompare(b.symbol));
	limitOrders.sort((a, b) => {
		const symbolCmp = a.symbol.localeCompare(b.symbol);
		if (symbolCmp !== 0) return symbolCmp;
		return a.orderSequenceNumber.localeCompare(b.orderSequenceNumber);
	});
	const collateralBalance = toBigInt(inputs.collateralBalanceQuoteLots ?? "0");
	const effectiveCollateral = collateralBalance + totalDiscountedUnrealizedPnl + totalUnsettledFunding;
	const effectiveCollateralForWithdrawals = collateralBalance + totalDiscountedPnlForWithdrawals + totalUnsettledFunding;
	const portfolioValue = collateralBalance + totalUnrealizedPnl;
	const riskState = computeRiskState(totalInitialMargin, effectiveCollateral);
	const riskTier = computeRiskTier(totalHighRiskMargin, totalBackstopMargin, totalMaintenanceMargin, totalCancelMargin, totalInitialMargin, effectiveCollateral);
	const margin = {
		collateralBalanceQuoteLots: collateralBalance.toString(),
		effectiveCollateralQuoteLots: effectiveCollateral.toString(),
		effectiveCollateralForWithdrawalsQuoteLots: effectiveCollateralForWithdrawals.toString(),
		portfolioValueQuoteLots: portfolioValue.toString(),
		initialMarginQuoteLots: totalInitialMargin.toString(),
		initialMarginForWithdrawalsQuoteLots: totalInitialMarginForWithdrawals.toString(),
		maintenanceMarginQuoteLots: totalMaintenanceMargin.toString(),
		cancelMarginQuoteLots: totalCancelMargin.toString(),
		backstopMarginQuoteLots: totalBackstopMargin.toString(),
		highRiskMarginQuoteLots: totalHighRiskMargin.toString(),
		limitOrderMarginQuoteLots: totalLimitOrderMargin.toString(),
		unrealizedPnlQuoteLots: totalUnrealizedPnl.toString(),
		discountedUnrealizedPnlQuoteLots: totalDiscountedUnrealizedPnl.toString(),
		discountedPnlForWithdrawalsQuoteLots: totalDiscountedPnlForWithdrawals.toString(),
		unsettledFundingQuoteLots: totalUnsettledFunding.toString(),
		accumulatedFundingQuoteLots: totalAccumulatedFunding.toString(),
		riskState,
		riskTier
	};
	if (hasOrderLeverageAdjustedInitialMargin && totalOrderLeverageAdjustedInitialMargin !== totalInitialMargin) margin.orderLeverageAdjustedInitialMarginQuoteLots = totalOrderLeverageAdjustedInitialMargin.toString();
	return {
		subaccountIndex: inputs.subaccountIndex,
		margin,
		marketMargins,
		limitOrders
	};
};
const computeTraderLiquidationPricesFromInputs = (inputs, marketsBySymbol) => computeTraderLiquidationPricesFromMargin(computeTraderMarginFromInputs(inputs, marketsBySymbol), marketsBySymbol);
const computeSubaccountLiquidationPricesFromInputs = (inputs, marketsBySymbol) => computeSubaccountLiquidationPricesFromMargin(computeSubaccountMarginFromInputs(inputs, marketsBySymbol), marketsBySymbol);
/**
* Simulates a fully filled position change at `priceTicks` and recomputes the
* resulting margin and liquidation price. The provided price is treated as the
* exact fill price; slippage is intentionally ignored. Pass `feeQuoteLots`
* when projecting a fill path that deducts trading fees from collateral.
*/
const simulatePositionFillFromInputs = (input, marketsBySymbol) => {
	const marketParams = marketsBySymbol[input.symbol];
	if (!marketParams) throw new Error(`Missing market params for symbol ${input.symbol}`);
	const marginMode = input.marginMode ?? (marketParams.isolatedOnly ? "isolated" : "cross");
	const simulation = simulateMarginFromInputs({
		subaccount: input.subaccount,
		marginMode,
		isolatedSymbol: input.symbol,
		isolatedCollateralBalanceQuoteLots: input.isolatedCollateralBalanceQuoteLots,
		actions: [{
			type: "fillPosition",
			symbol: input.symbol,
			side: input.side,
			baseLots: input.baseLots,
			priceTicks: input.priceTicks,
			feeQuoteLots: input.feeQuoteLots
		}]
	}, marketsBySymbol);
	const fillReport = simulation.actionReports.find((report) => report.type === "fillPosition" && report.symbol === input.symbol);
	if (!fillReport) throw new Error(`Missing fill simulation report for symbol ${input.symbol}`);
	return {
		marginMode: simulation.marginMode,
		symbol: input.symbol,
		priceTicks: fillReport.priceTicks,
		priceUsd: fillReport.priceUsd,
		realizedPnlQuoteLots: fillReport.realizedPnlQuoteLots,
		feeQuoteLots: fillReport.feeQuoteLots,
		projectedPosition: fillReport.projectedPosition,
		projectedSubaccountInput: simulation.projectedSubaccountInput,
		margin: simulation.after,
		liquidationPrice: simulation.liquidationPrices.positions.find((position) => position.symbol === input.symbol) ?? null
	};
};
const simulateMarginFromInputs = (input, marketsBySymbol) => {
	const scope = resolveSimulationScope(input, marketsBySymbol);
	const scenarioMarketsBySymbol = cloneNormalizedMarketsBySymbol(marketsBySymbol);
	applyMarkPriceOverrides(scenarioMarketsBySymbol, input.markPriceOverrides);
	const projectedSubaccountInput = buildScopedSubaccountInput(input.subaccount, scope);
	const before = computeSubaccountMarginFromInputs(projectedSubaccountInput, scenarioMarketsBySymbol);
	const actionReports = [];
	for (const action of input.actions) applySimulationAction(projectedSubaccountInput, scenarioMarketsBySymbol, scope, action, actionReports);
	const after = computeSubaccountMarginFromInputs(projectedSubaccountInput, scenarioMarketsBySymbol);
	return {
		marginMode: scope.marginMode,
		before,
		after,
		delta: computeMarginSimulationDelta(before, after),
		projectedSubaccountInput,
		liquidationPrices: computeSubaccountLiquidationPricesFromMargin(after, scenarioMarketsBySymbol),
		actionReports
	};
};
/**
* Simulates independent labeled scenarios that all branch from one shared
* baseline (`baseActions` applied to the subaccount). Each scenario's
* `simulation.before` is the shared post-base margin, so scenario deltas
* isolate the scenario's own effect. This maps 1:1 onto batched what-if API
* requests (e.g. price ladders or order previews).
*/
const simulateMarginScenariosFromInputs = (input, marketsBySymbol) => {
	const baseActions = input.baseActions ?? [];
	const combinedActions = [...baseActions, ...input.scenarios.flatMap((scenario) => scenario.actions)];
	const scope = resolveSimulationScope({
		subaccount: input.subaccount,
		actions: combinedActions,
		marginMode: input.marginMode,
		isolatedSymbol: input.isolatedSymbol,
		isolatedCollateralBalanceQuoteLots: input.isolatedCollateralBalanceQuoteLots
	}, marketsBySymbol);
	const baseMarketsBySymbol = cloneNormalizedMarketsBySymbol(marketsBySymbol);
	applyMarkPriceOverrides(baseMarketsBySymbol, input.markPriceOverrides);
	const baseSubaccountInput = buildScopedSubaccountInput(input.subaccount, scope);
	const before = computeSubaccountMarginFromInputs(baseSubaccountInput, baseMarketsBySymbol);
	const baseActionReports = [];
	for (const action of baseActions) applySimulationAction(baseSubaccountInput, baseMarketsBySymbol, scope, action, baseActionReports);
	const base = computeSubaccountMarginFromInputs(baseSubaccountInput, baseMarketsBySymbol);
	const scenarios = input.scenarios.map((scenario) => {
		const scenarioSubaccountInput = cloneSubaccountInput(baseSubaccountInput);
		const scenarioMarketsBySymbol = cloneNormalizedMarketsBySymbol(baseMarketsBySymbol);
		const actionReports = [];
		for (const action of scenario.actions) applySimulationAction(scenarioSubaccountInput, scenarioMarketsBySymbol, scope, action, actionReports);
		const after = computeSubaccountMarginFromInputs(scenarioSubaccountInput, scenarioMarketsBySymbol);
		return {
			label: scenario.label,
			simulation: {
				marginMode: scope.marginMode,
				before: base,
				after,
				delta: computeMarginSimulationDelta(base, after),
				projectedSubaccountInput: scenarioSubaccountInput,
				liquidationPrices: computeSubaccountLiquidationPricesFromMargin(after, scenarioMarketsBySymbol),
				actionReports
			}
		};
	});
	return {
		marginMode: scope.marginMode,
		before,
		base,
		baseActionReports,
		scenarios
	};
};
const QUOTE_LOTS_PER_USD = 1e6;
const resolveSimulationScope = (input, marketsBySymbol) => {
	const isolatedSymbol = input.isolatedSymbol ?? inferSingleActionSymbol(input);
	const inferredMarket = isolatedSymbol ? marketsBySymbol[isolatedSymbol] : void 0;
	const marginMode = input.marginMode ?? (inferredMarket?.isolatedOnly ? "isolated" : "cross");
	if (marginMode === "isolated" && !isolatedSymbol) throw new Error("isolatedSymbol is required when simulating isolated margin");
	for (const symbol of actionSymbols(input.actions)) {
		const marketParams = marketsBySymbol[symbol];
		if (!marketParams) throw new Error(`Missing market params for symbol ${symbol}`);
		if (marginMode === "cross" && marketParams.isolatedOnly) throw new Error(`Market ${symbol} only supports isolated margin`);
		if (marginMode === "isolated" && symbol !== isolatedSymbol) throw new Error(`Isolated margin simulation for ${isolatedSymbol} cannot include action for ${symbol}`);
	}
	return {
		marginMode,
		isolatedSymbol,
		isolatedCollateralBalanceQuoteLots: input.isolatedCollateralBalanceQuoteLots
	};
};
const inferSingleActionSymbol = (input) => {
	const symbols = [...actionSymbols(input.actions)];
	return symbols.length === 1 ? symbols[0] : void 0;
};
const actionSymbols = (actions) => {
	const symbols = /* @__PURE__ */ new Set();
	for (const action of actions) switch (action.type) {
		case "adjustCollateral":
		case "cancelAllOrders":
		case "setCollateral":
		case "settleFunding":
			if ("symbol" in action && action.symbol) symbols.add(action.symbol);
			break;
		case "applyFundingPayment":
		case "cancelOrder":
		case "closePosition":
		case "fillPosition":
		case "moveMarkPrice":
		case "placeLimitOrder":
		case "setMarkPrice":
			symbols.add(action.symbol);
			break;
		default: assertNever(action);
	}
	return symbols;
};
const cloneNormalizedMarketsBySymbol = (marketsBySymbol) => {
	const clone = {};
	for (const [symbol, marketParams] of Object.entries(marketsBySymbol)) clone[symbol] = {
		...marketParams,
		leverageTiers: marketParams.leverageTiers.map((tier) => ({ ...tier })),
		riskFactors: { ...marketParams.riskFactors }
	};
	return clone;
};
const buildScopedSubaccountInput = (subaccount, scope) => {
	if (scope.marginMode === "isolated") {
		const symbol = requireIsolatedSymbol(scope);
		const currentMarket = subaccount.markets.find((marketInput) => marketInput.symbol === symbol);
		return {
			subaccountIndex: subaccount.subaccountIndex,
			collateralBalanceQuoteLots: scope.isolatedCollateralBalanceQuoteLots ?? subaccount.collateralBalanceQuoteLots,
			markets: [cloneMarketInput(currentMarket ?? { symbol })]
		};
	}
	return {
		subaccountIndex: subaccount.subaccountIndex,
		collateralBalanceQuoteLots: subaccount.collateralBalanceQuoteLots,
		markets: subaccount.markets.map((marketInput) => cloneMarketInput(marketInput))
	};
};
const applySimulationAction = (subaccount, marketsBySymbol, scope, action, actionReports) => {
	assertActionAllowedInScope(action, scope);
	switch (action.type) {
		case "fillPosition":
			actionReports.push(applyFillPositionAction(subaccount, marketsBySymbol, scope, action));
			return;
		case "closePosition":
			actionReports.push(applyClosePositionAction(subaccount, marketsBySymbol, scope, action));
			return;
		case "placeLimitOrder":
			actionReports.push(applyPlaceLimitOrderAction(subaccount, scope, action));
			return;
		case "cancelOrder":
			actionReports.push(applyCancelOrderAction(subaccount, scope, action));
			return;
		case "cancelAllOrders":
			actionReports.push(applyCancelAllOrdersAction(subaccount, scope, action));
			return;
		case "adjustCollateral":
			actionReports.push(applyAdjustCollateralAction(subaccount, action));
			return;
		case "setCollateral":
			actionReports.push(applySetCollateralAction(subaccount, action));
			return;
		case "settleFunding":
			actionReports.push(applySettleFundingAction(subaccount, scope, action));
			return;
		case "applyFundingPayment":
			actionReports.push(applyFundingPaymentAction(subaccount, action));
			return;
		case "setMarkPrice":
			actionReports.push(applySetMarkPriceAction(marketsBySymbol, action));
			return;
		case "moveMarkPrice":
			actionReports.push(applyMoveMarkPriceAction(marketsBySymbol, action));
			return;
		default: assertNever(action);
	}
};
const applyFillPositionAction = (subaccount, marketsBySymbol, scope, action) => {
	const marketParams = requireMarketParams(marketsBySymbol, action.symbol);
	const fillBaseLots = requirePositiveBigInt(action.baseLots, "Simulated fill baseLots must be positive");
	const fillPriceTicks = requirePositiveBigInt(action.priceTicks, "Simulated fill priceTicks must be positive");
	const feeQuoteLots = requireNonNegativeBigInt(action.feeQuoteLots ?? "0", "Simulated fill feeQuoteLots must be non-negative");
	const settledFundingQuoteLots = settleFundingForActionScope(subaccount, scope);
	const marketInput = getOrCreateMarketInput(subaccount, action.symbol);
	const currentPosition = marketInput.position;
	const projection = projectPositionAfterFill(currentPosition ? toBigInt(currentPosition.basePositionLots) : 0n, currentPosition ? toBigInt(currentPosition.virtualQuotePositionLots) : 0n, action.side === "bid" ? fillBaseLots : -fillBaseLots, fillPriceTicks * marketParams.tickSize);
	const projectedPosition = buildProjectedPosition(projection.projectedBaseLots, projection.projectedVirtualQuoteLots, projection.resetAccumulatedFunding, currentPosition, marketParams);
	subaccount.collateralBalanceQuoteLots = (toBigInt(subaccount.collateralBalanceQuoteLots) + projection.realizedPnlQuoteLots - feeQuoteLots).toString();
	marketInput.position = projectedPosition ?? void 0;
	return {
		type: "fillPosition",
		symbol: action.symbol,
		priceTicks: fillPriceTicks.toString(),
		priceUsd: priceTicksToUsd(fillPriceTicks, marketParams),
		realizedPnlQuoteLots: projection.realizedPnlQuoteLots.toString(),
		feeQuoteLots: feeQuoteLots.toString(),
		settledFundingQuoteLots: settledFundingQuoteLots.toString(),
		projectedPosition
	};
};
const BPS_DENOMINATOR = 10000n;
const MAX_TICKS = 4294967295n;
const applyClosePositionAction = (subaccount, marketsBySymbol, scope, action) => {
	const marketParams = requireMarketParams(marketsBySymbol, action.symbol);
	const position = getMarketInput(subaccount, action.symbol)?.position;
	if (!position) throw new Error(`Cannot close position for ${action.symbol} without an open position`);
	const fractionBps = requirePositiveBigInt(action.fractionBps ?? BPS_DENOMINATOR.toString(), "Close position fractionBps must be positive");
	if (fractionBps > BPS_DENOMINATOR) throw new Error(`Close position fractionBps must be at most ${BPS_DENOMINATOR}`);
	const currentBaseLots = toBigInt(position.basePositionLots);
	const closedBaseLots = absBigInt(currentBaseLots) * fractionBps / BPS_DENOMINATOR;
	if (closedBaseLots === 0n) throw new Error(`Close fraction ${fractionBps} bps of position for ${action.symbol} rounds to zero base lots`);
	const fillReport = applyFillPositionAction(subaccount, marketsBySymbol, scope, {
		type: "fillPosition",
		symbol: action.symbol,
		side: currentBaseLots > 0n ? "ask" : "bid",
		baseLots: closedBaseLots.toString(),
		priceTicks: action.priceTicks ?? marketParams.markPriceTicks.toString(),
		feeQuoteLots: action.feeQuoteLots
	});
	return {
		type: "closePosition",
		symbol: fillReport.symbol,
		closedBaseLots: closedBaseLots.toString(),
		priceTicks: fillReport.priceTicks,
		priceUsd: fillReport.priceUsd,
		realizedPnlQuoteLots: fillReport.realizedPnlQuoteLots,
		feeQuoteLots: fillReport.feeQuoteLots,
		settledFundingQuoteLots: fillReport.settledFundingQuoteLots,
		projectedPosition: fillReport.projectedPosition
	};
};
const applyMoveMarkPriceAction = (marketsBySymbol, action) => {
	const marketParams = requireMarketParams(marketsBySymbol, action.symbol);
	const percentDeltaBps = toBigInt(action.percentDeltaBps);
	const newMarkPriceTicks = marketParams.markPriceTicks * (BPS_DENOMINATOR + percentDeltaBps) / BPS_DENOMINATOR;
	if (newMarkPriceTicks <= 0n || newMarkPriceTicks > MAX_TICKS) throw new Error(`Mark price move of ${percentDeltaBps} bps for ${action.symbol} does not produce a positive in-range tick price`);
	const setReport = applySetMarkPriceAction(marketsBySymbol, {
		type: "setMarkPrice",
		symbol: action.symbol,
		markPriceTicks: newMarkPriceTicks.toString()
	});
	return {
		type: "moveMarkPrice",
		symbol: setReport.symbol,
		percentDeltaBps: percentDeltaBps.toString(),
		previousMarkPriceTicks: setReport.previousMarkPriceTicks,
		newMarkPriceTicks: setReport.newMarkPriceTicks
	};
};
const applyMarkPriceOverrides = (marketsBySymbol, markPriceOverrides) => {
	for (const [symbol, markPriceTicks] of Object.entries(markPriceOverrides ?? {})) {
		const marketParams = requireMarketParams(marketsBySymbol, symbol);
		marketParams.markPriceTicks = requirePositiveBigInt(markPriceTicks, `Mark price override for ${symbol} must be positive`);
	}
};
const applyPlaceLimitOrderAction = (subaccount, scope, action) => {
	const settledFundingQuoteLots = settleFundingForActionScope(subaccount, scope);
	const marketInput = getOrCreateMarketInput(subaccount, action.symbol);
	ensureOrderListCanBeMutated(marketInput, "place limit order");
	const filteredOrders = (marketInput.limitOrders ?? []).filter((order) => order.orderSequenceNumber !== action.orderSequenceNumber);
	filteredOrders.push({
		orderSequenceNumber: action.orderSequenceNumber,
		side: action.side,
		priceTicks: requirePositiveBigInt(action.priceTicks, "Limit order priceTicks must be positive").toString(),
		sizeRemainingLots: requirePositiveBigInt(action.sizeLots, "Limit order sizeLots must be positive").toString(),
		initialSizeLots: requirePositiveBigInt(action.initialSizeLots ?? action.sizeLots, "Limit order initialSizeLots must be positive").toString(),
		reduceOnly: action.reduceOnly ?? false,
		isStopLoss: action.isStopLoss,
		isStopLossDirection: action.isStopLossDirection,
		status: "active"
	});
	marketInput.limitOrders = filteredOrders;
	marketInput.limitOrderMargin = void 0;
	return {
		type: "placeLimitOrder",
		symbol: action.symbol,
		orderSequenceNumber: action.orderSequenceNumber,
		settledFundingQuoteLots: settledFundingQuoteLots.toString()
	};
};
const applyCancelOrderAction = (subaccount, scope, action) => {
	const settledFundingQuoteLots = settleFundingForActionScope(subaccount, scope);
	const marketInput = getMarketInput(subaccount, action.symbol);
	if (!marketInput) return {
		type: "cancelOrder",
		symbol: action.symbol,
		orderSequenceNumber: action.orderSequenceNumber,
		removed: false,
		settledFundingQuoteLots: settledFundingQuoteLots.toString()
	};
	ensureOrderListCanBeMutated(marketInput, "cancel order");
	const orders = marketInput.limitOrders ?? [];
	const filteredOrders = orders.filter((order) => order.orderSequenceNumber !== action.orderSequenceNumber);
	marketInput.limitOrders = filteredOrders;
	marketInput.limitOrderMargin = void 0;
	return {
		type: "cancelOrder",
		symbol: action.symbol,
		orderSequenceNumber: action.orderSequenceNumber,
		removed: filteredOrders.length !== orders.length,
		settledFundingQuoteLots: settledFundingQuoteLots.toString()
	};
};
const applyCancelAllOrdersAction = (subaccount, scope, action) => {
	const settledFundingQuoteLots = settleFundingForActionScope(subaccount, scope);
	let removed = 0;
	let removedCountKnown = true;
	const markets = action.symbol ? subaccount.markets.filter((marketInput) => marketInput.symbol === action.symbol) : subaccount.markets;
	for (const marketInput of markets) {
		if (marketInput.limitOrders) removed += marketInput.limitOrders.length;
		else if (marketInput.limitOrderMargin) removedCountKnown = false;
		marketInput.limitOrders = [];
		marketInput.limitOrderMargin = void 0;
	}
	return {
		type: "cancelAllOrders",
		symbol: action.symbol,
		removed: removedCountKnown ? removed : null,
		settledFundingQuoteLots: settledFundingQuoteLots.toString()
	};
};
const applyAdjustCollateralAction = (subaccount, action) => {
	const quoteLotsDelta = toBigInt(action.quoteLotsDelta);
	subaccount.collateralBalanceQuoteLots = (toBigInt(subaccount.collateralBalanceQuoteLots) + quoteLotsDelta).toString();
	return {
		type: "adjustCollateral",
		quoteLotsDelta: quoteLotsDelta.toString()
	};
};
const applySetCollateralAction = (subaccount, action) => {
	const previousQuoteLots = subaccount.collateralBalanceQuoteLots;
	const newQuoteLots = toBigInt(action.quoteLots).toString();
	subaccount.collateralBalanceQuoteLots = newQuoteLots;
	return {
		type: "setCollateral",
		previousQuoteLots,
		newQuoteLots
	};
};
const applySettleFundingAction = (subaccount, scope, action) => ({
	type: "settleFunding",
	symbol: action.symbol,
	settledFundingQuoteLots: settleFundingForActionScope(subaccount, scope, action.symbol).toString()
});
const applyFundingPaymentAction = (subaccount, action) => {
	const marketInput = getMarketInput(subaccount, action.symbol);
	if (!marketInput?.position) throw new Error(`Cannot apply funding payment for ${action.symbol} without an open position`);
	const fundingPayment = toBigInt(action.quoteLots);
	marketInput.position = {
		...marketInput.position,
		unsettledFundingQuoteLots: (toBigInt(marketInput.position.unsettledFundingQuoteLots) + fundingPayment).toString()
	};
	return {
		type: "applyFundingPayment",
		symbol: action.symbol,
		fundingPaymentQuoteLots: fundingPayment.toString()
	};
};
const applySetMarkPriceAction = (marketsBySymbol, action) => {
	const marketParams = requireMarketParams(marketsBySymbol, action.symbol);
	const previousMarkPriceTicks = marketParams.markPriceTicks.toString();
	marketParams.markPriceTicks = requirePositiveBigInt(action.markPriceTicks, "markPriceTicks must be positive");
	return {
		type: "setMarkPrice",
		symbol: action.symbol,
		previousMarkPriceTicks,
		newMarkPriceTicks: marketParams.markPriceTicks.toString()
	};
};
const computeMarginSimulationDelta = (before, after) => ({
	collateralBalanceQuoteLots: subtractQuoteLotStrings(after.margin.collateralBalanceQuoteLots, before.margin.collateralBalanceQuoteLots),
	effectiveCollateralQuoteLots: subtractQuoteLotStrings(after.margin.effectiveCollateralQuoteLots, before.margin.effectiveCollateralQuoteLots),
	initialMarginQuoteLots: subtractQuoteLotStrings(after.margin.initialMarginQuoteLots, before.margin.initialMarginQuoteLots),
	maintenanceMarginQuoteLots: subtractQuoteLotStrings(after.margin.maintenanceMarginQuoteLots, before.margin.maintenanceMarginQuoteLots),
	unrealizedPnlQuoteLots: subtractQuoteLotStrings(after.margin.unrealizedPnlQuoteLots, before.margin.unrealizedPnlQuoteLots),
	unsettledFundingQuoteLots: subtractQuoteLotStrings(after.margin.unsettledFundingQuoteLots, before.margin.unsettledFundingQuoteLots)
});
const settleFundingForActionScope = (subaccount, scope, symbol) => {
	const targetSymbol = scope.marginMode === "isolated" ? requireIsolatedSymbol(scope) : symbol;
	const markets = targetSymbol === void 0 ? subaccount.markets : subaccount.markets.filter((marketInput) => marketInput.symbol === targetSymbol);
	let settledFundingQuoteLots = 0n;
	for (const marketInput of markets) {
		if (!marketInput.position) continue;
		const unsettledFundingQuoteLots = toBigInt(marketInput.position.unsettledFundingQuoteLots);
		settledFundingQuoteLots += unsettledFundingQuoteLots;
		marketInput.position = {
			...marketInput.position,
			unsettledFundingQuoteLots: "0"
		};
	}
	subaccount.collateralBalanceQuoteLots = (toBigInt(subaccount.collateralBalanceQuoteLots) + settledFundingQuoteLots).toString();
	return settledFundingQuoteLots;
};
const getOrCreateMarketInput = (subaccount, symbol) => {
	const existing = getMarketInput(subaccount, symbol);
	if (existing) return existing;
	const created = { symbol };
	subaccount.markets.push(created);
	return created;
};
const getMarketInput = (subaccount, symbol) => subaccount.markets.find((marketInput) => marketInput.symbol === symbol);
const ensureOrderListCanBeMutated = (marketInput, action) => {
	if (marketInput.limitOrderMargin && marketInput.limitOrders === void 0) throw new Error(`Cannot ${action} for ${marketInput.symbol} when only aggregate limitOrderMargin is provided`);
};
const assertActionAllowedInScope = (action, scope) => {
	if (scope.marginMode !== "isolated") return;
	const isolatedSymbol = requireIsolatedSymbol(scope);
	if ("symbol" in action && action.symbol && action.symbol !== isolatedSymbol) throw new Error(`Isolated margin simulation for ${isolatedSymbol} cannot include action for ${action.symbol}`);
};
const requireIsolatedSymbol = (scope) => {
	if (!scope.isolatedSymbol) throw new Error("isolatedSymbol is required for isolated margin simulation");
	return scope.isolatedSymbol;
};
const requireMarketParams = (marketsBySymbol, symbol) => {
	const marketParams = marketsBySymbol[symbol];
	if (!marketParams) throw new Error(`Missing market params for symbol ${symbol}`);
	return marketParams;
};
const requirePositiveBigInt = (value, errorMessage) => {
	const parsed = toBigInt(value);
	if (parsed <= 0n) throw new Error(errorMessage);
	return parsed;
};
const requireNonNegativeBigInt = (value, errorMessage) => {
	const parsed = toBigInt(value);
	if (parsed < 0n) throw new Error(errorMessage);
	return parsed;
};
const subtractQuoteLotStrings = (lhs, rhs) => (toBigInt(lhs) - toBigInt(rhs)).toString();
const assertNever = (value) => {
	throw new Error(`Unexpected margin simulation action: ${JSON.stringify(value)}`);
};
const projectPositionAfterFill = (currentBaseLots, currentVirtualQuoteLots, deltaBaseLots, fillQuoteLotsPerBaseLot) => {
	const fillVirtualQuoteLots = -deltaBaseLots * fillQuoteLotsPerBaseLot;
	if (currentBaseLots === 0n || signBigInt(currentBaseLots) === signBigInt(deltaBaseLots)) return {
		projectedBaseLots: currentBaseLots + deltaBaseLots,
		projectedVirtualQuoteLots: currentVirtualQuoteLots + fillVirtualQuoteLots,
		realizedPnlQuoteLots: 0n,
		resetAccumulatedFunding: currentBaseLots === 0n
	};
	const currentAbsBaseLots = absBigInt(currentBaseLots);
	const baseLotsToClose = absBigInt(deltaBaseLots) > currentAbsBaseLots ? -currentBaseLots : deltaBaseLots;
	const baseLotsRemainingFromFill = deltaBaseLots - baseLotsToClose;
	const quoteLotsToClosePosition = fillVirtualQuoteLots * baseLotsToClose / deltaBaseLots;
	const quoteLotsRemainingFromFill = fillVirtualQuoteLots - quoteLotsToClosePosition;
	const quoteLotsToEnterPosition = currentVirtualQuoteLots * baseLotsToClose / currentBaseLots;
	let projectedBaseLots = currentBaseLots + baseLotsToClose;
	let projectedVirtualQuoteLots = currentVirtualQuoteLots + quoteLotsToEnterPosition;
	let realizedPnlQuoteLots = quoteLotsToClosePosition - quoteLotsToEnterPosition;
	const flipped = projectedBaseLots === 0n;
	if (flipped) {
		realizedPnlQuoteLots += projectedVirtualQuoteLots;
		projectedBaseLots = baseLotsRemainingFromFill;
		projectedVirtualQuoteLots = quoteLotsRemainingFromFill;
	}
	return {
		projectedBaseLots,
		projectedVirtualQuoteLots,
		realizedPnlQuoteLots,
		resetAccumulatedFunding: flipped
	};
};
const buildProjectedPosition = (projectedBaseLots, projectedVirtualQuoteLots, resetAccumulatedFunding, currentPosition, marketParams) => {
	if (projectedBaseLots === 0n) return null;
	return {
		basePositionLots: projectedBaseLots.toString(),
		virtualQuotePositionLots: projectedVirtualQuoteLots.toString(),
		entryPriceTicks: entryPriceTicksForPosition(projectedBaseLots, projectedVirtualQuoteLots, marketParams).toString(),
		unsettledFundingQuoteLots: "0",
		accumulatedFundingQuoteLots: resetAccumulatedFunding ? "0" : currentPosition?.accumulatedFundingQuoteLots ?? "0"
	};
};
const cloneSubaccountInput = (subaccount) => ({
	subaccountIndex: subaccount.subaccountIndex,
	collateralBalanceQuoteLots: subaccount.collateralBalanceQuoteLots,
	markets: subaccount.markets.map((marketInput) => cloneMarketInput(marketInput))
});
const cloneMarketInput = (marketInput) => ({
	symbol: marketInput.symbol,
	position: marketInput.position ? { ...marketInput.position } : void 0,
	limitOrderMargin: marketInput.limitOrderMargin ? { ...marketInput.limitOrderMargin } : void 0,
	limitOrders: marketInput.limitOrders?.map((order) => ({ ...order }))
});
const priceTicksToUsd = (priceTicks, marketParams) => Number(priceTicks * marketParams.tickSize) * Math.pow(10, marketParams.baseLotDecimals) / QUOTE_LOTS_PER_USD;
const entryPriceTicksForPosition = (basePositionLots, virtualQuotePositionLots, marketParams) => {
	const absBasePositionLots = absBigInt(basePositionLots);
	if (absBasePositionLots === 0n) return 0n;
	return roundDivBigInt(absBigInt(virtualQuotePositionLots), absBasePositionLots * marketParams.tickSize);
};
const roundDivBigInt = (numerator, denominator) => {
	if (denominator <= 0n) throw new Error("Cannot divide by a non-positive denominator");
	return (numerator + denominator / 2n) / denominator;
};
const signBigInt = (value) => {
	if (value > 0n) return 1n;
	if (value < 0n) return -1n;
	return 0n;
};
const filterActiveOrders = (orders) => orders.filter((order) => order.status ? order.status === "active" : true);
const resolveLimitOrderMarginState = (orders, limitOrderMargin, basePositionLots, markPriceTicks) => {
	if (limitOrderMargin) return limitOrderMargin;
	if (orders.length === 0) return;
	return buildLimitOrderMarginStateFromOrdersAtMark(orders, basePositionLots, markPriceTicks);
};
const getOrderLeverageLimitForSymbol = (symbol, options) => {
	const rawLimit = options?.orderLeverageLimitsBySymbol?.[symbol];
	if (rawLimit === void 0 || !Number.isFinite(rawLimit)) return;
	const flooredLimit = Math.floor(rawLimit);
	if (flooredLimit < 1 || !Number.isSafeInteger(flooredLimit)) return;
	return BigInt(flooredLimit);
};
const getEffectiveLeverageConstant = (tiers, positionSize, orderLeverageLimit) => {
	const protocolMaxLeverage = getLeverageConstant(tiers, positionSize);
	return orderLeverageLimit !== void 0 && orderLeverageLimit < protocolMaxLeverage ? orderLeverageLimit : protocolMaxLeverage;
};
const computeMarketMarginFromInputs = (input, marketParams, options) => {
	const assetUnitPrice = marketParams.markPriceTicks * marketParams.tickSize;
	const position = input.position;
	const basePositionLots = position ? toBigInt(position.basePositionLots) : 0n;
	const virtualQuotePositionLots = position ? toBigInt(position.virtualQuotePositionLots) : 0n;
	const entryPriceTicks = position ? toBigInt(position.entryPriceTicks) : 0n;
	const unsettledFunding = position ? toBigInt(position.unsettledFundingQuoteLots) : 0n;
	const accumulatedFunding = position ? toBigInt(position.accumulatedFundingQuoteLots) : 0n;
	const positionValue = assetUnitPrice * basePositionLots;
	const unrealizedPnl = virtualQuotePositionLots + positionValue;
	const upnlRiskFactor = marketParams.upnlRiskFactor;
	const upnlRiskFactorForWithdrawals = marketParams.upnlRiskFactorForWithdrawals;
	const discountedUnrealizedPnl = unrealizedPnl > 0n ? applyBpsCeil(unrealizedPnl, upnlRiskFactor) : unrealizedPnl;
	const discountedPnlForWithdrawals = unrealizedPnl > 0n ? applyBpsCeil(unrealizedPnl, upnlRiskFactorForWithdrawals) : unrealizedPnl;
	const activeOrders = filterActiveOrders(input.limitOrders ?? []);
	const limitOrderState = resolveLimitOrderMarginState(activeOrders, input.limitOrderMargin, basePositionLots, marketParams.markPriceTicks);
	const totalBid = limitOrderState ? toBigInt(limitOrderState.totalNonReduceOnlyBidBaseLots) : 0n;
	const totalAsk = limitOrderState ? toBigInt(limitOrderState.totalNonReduceOnlyAskBaseLots) : 0n;
	const leverageTiers = marketParams.leverageTiers;
	const orderLeverageLimit = getOrderLeverageLimitForSymbol(input.symbol, options);
	const fillLossInputs = limitOrderState ? {
		totalBidBaseLots: totalBid + toBigInt(limitOrderState.totalReduceOnlyBidBaseLots),
		totalAskBaseLots: totalAsk + toBigInt(limitOrderState.totalReduceOnlyAskBaseLots),
		highestBid: toBigInt(limitOrderState.highestBid),
		lowestAsk: toBigInt(limitOrderState.lowestAsk),
		tickSize: marketParams.tickSize
	} : {
		totalBidBaseLots: 0n,
		totalAskBaseLots: 0n,
		highestBid: 0n,
		lowestAsk: 0n,
		tickSize: marketParams.tickSize
	};
	const initialMargin = initialMarginForAsset(basePositionLots, totalBid, totalAsk, assetUnitPrice, leverageTiers, false, fillLossInputs);
	const orderLeverageAdjustedInitialMargin = orderLeverageLimit === void 0 ? initialMargin : initialMarginForAsset(basePositionLots, totalBid, totalAsk, assetUnitPrice, leverageTiers, false, fillLossInputs, orderLeverageLimit);
	const positionOnlyInitialMargin = initialMarginForAsset(basePositionLots, 0n, 0n, assetUnitPrice, leverageTiers, false);
	const initialMarginForWithdrawals = initialMarginForAsset(basePositionLots, totalBid, totalAsk, assetUnitPrice, leverageTiers, true, fillLossInputs);
	const limitOrderMargin = maxBigInt(initialMargin - positionOnlyInitialMargin, 0n);
	const orderLeverageAdjustedInitialMarginOverride = orderLeverageAdjustedInitialMargin !== initialMargin ? orderLeverageAdjustedInitialMargin : void 0;
	const maintenanceMargin = applyBps(initialMargin, marketParams.riskFactors.maintenanceMarginFactorBps);
	const backstopMargin = applyBps(initialMargin, marketParams.riskFactors.backstopMarginFactorBps);
	const highRiskMargin = applyBps(initialMargin, marketParams.riskFactors.highRiskMarginFactorBps);
	const cancelMargin = applyBps(initialMargin, marketParams.cancelOrderRiskFactorBps);
	const protocolLimitOrders = computeLimitOrderMargins(input.symbol, basePositionLots, activeOrders, assetUnitPrice, leverageTiers);
	const limitOrders = orderLeverageLimit === void 0 ? protocolLimitOrders : withOrderLeverageAdjustedLimitOrderMargins(protocolLimitOrders, computeLimitOrderMargins(input.symbol, basePositionLots, activeOrders, assetUnitPrice, leverageTiers, orderLeverageLimit));
	return {
		market: {
			symbol: input.symbol,
			basePositionLots: basePositionLots.toString(),
			virtualQuotePositionLots: virtualQuotePositionLots.toString(),
			entryPriceTicks: entryPriceTicks.toString(),
			unrealizedPnlQuoteLots: unrealizedPnl.toString(),
			discountedUnrealizedPnlQuoteLots: discountedUnrealizedPnl.toString(),
			positionInitialMarginQuoteLots: positionOnlyInitialMargin.toString(),
			initialMarginQuoteLots: initialMargin.toString(),
			maintenanceMarginQuoteLots: maintenanceMargin.toString(),
			cancelMarginQuoteLots: cancelMargin.toString(),
			backstopMarginQuoteLots: backstopMargin.toString(),
			highRiskMarginQuoteLots: highRiskMargin.toString(),
			limitOrderMarginQuoteLots: limitOrderMargin.toString(),
			positionValueQuoteLots: positionValue.toString(),
			unsettledFundingQuoteLots: unsettledFunding.toString(),
			accumulatedFundingQuoteLots: accumulatedFunding.toString()
		},
		limitOrders,
		margin: {
			initialMargin,
			orderLeverageAdjustedInitialMargin: orderLeverageAdjustedInitialMarginOverride,
			initialMarginForWithdrawals,
			maintenanceMargin,
			backstopMargin,
			highRiskMargin,
			cancelMargin,
			limitOrderMargin,
			unrealizedPnl,
			discountedUnrealizedPnl,
			discountedPnlForWithdrawals,
			unsettledFunding,
			accumulatedFunding,
			positionValue
		}
	};
};
/**
* Reserve for the immediate mark-to-market loss if resting orders on `side` were
* to fill at their limit price. A resting bid above mark (or ask below mark)
* fills in-the-money for the counterparty, so reserve `size * |limitPrice -
* markPrice|`. Orders resting on the passive side of mark contribute nothing.
* Mirrors `limit_order_fill_loss` in program-core/exchange/src/margin.rs.
*/
const limitOrderFillLoss = (side, size, limitPriceTicks, markPrice, tickSize) => {
	if (limitPriceTicks === 0n) return 0n;
	const limitPrice = limitPriceTicks * tickSize;
	let priceDifference;
	if (side === "bid") {
		if (limitPrice <= markPrice) return 0n;
		priceDifference = limitPrice - markPrice;
	} else {
		if (limitPrice >= markPrice) return 0n;
		priceDifference = markPrice - limitPrice;
	}
	return size * priceDifference;
};
const initialMarginForAsset = (position, totalBid, totalAsk, assetUnitPrice, tiers, bypassRiskFactor, fillLoss, orderLeverageLimit) => {
	const totalBidAll = fillLoss?.totalBidBaseLots ?? 0n;
	const totalAskAll = fillLoss?.totalAskBaseLots ?? 0n;
	if (position === 0n && totalBid === 0n && totalAsk === 0n && totalBidAll === 0n && totalAskAll === 0n) return 0n;
	let collateralRequired = 0n;
	let existingPositionMarginOffset = 0n;
	if (position !== 0n) {
		const absolutePositionSize = absBigInt(position);
		const leverageBasedMargin = divCeil(assetUnitPrice * absolutePositionSize, getEffectiveLeverageConstant(tiers, absolutePositionSize, orderLeverageLimit));
		collateralRequired += leverageBasedMargin;
		existingPositionMarginOffset = leverageBasedMargin;
	}
	const marginBid = totalBid > 0n ? marginIncreaseForBids(position, totalBid, assetUnitPrice, tiers, existingPositionMarginOffset, bypassRiskFactor, orderLeverageLimit) : 0n;
	const marginAsk = totalAsk > 0n ? marginIncreaseForAsks(position, totalAsk, assetUnitPrice, tiers, existingPositionMarginOffset, bypassRiskFactor, orderLeverageLimit) : 0n;
	collateralRequired += maxBigInt(marginBid, marginAsk);
	if (fillLoss) {
		const bidFillLoss = totalBidAll > 0n ? limitOrderFillLoss("bid", totalBidAll, fillLoss.highestBid, assetUnitPrice, fillLoss.tickSize) : 0n;
		const askFillLoss = totalAskAll > 0n ? limitOrderFillLoss("ask", totalAskAll, fillLoss.lowestAsk, assetUnitPrice, fillLoss.tickSize) : 0n;
		collateralRequired += bidFillLoss + askFillLoss;
	}
	return collateralRequired;
};
const marginIncreaseForBids = (position, bidSize, assetUnitPrice, tiers, existingPositionMarginOffset, bypassRiskFactor, orderLeverageLimit) => {
	if (bidSize + position - absBigInt(position) <= 0n) return 0n;
	const totalExposure = absBigInt(position + bidSize);
	const incrementalMargin = maxBigInt(divCeil(assetUnitPrice * totalExposure, getEffectiveLeverageConstant(tiers, totalExposure, orderLeverageLimit)) - existingPositionMarginOffset, 0n);
	if (bypassRiskFactor) return incrementalMargin;
	return applyBpsCeil(incrementalMargin, getLimitOrderRiskFactor(tiers, totalExposure));
};
const marginIncreaseForAsks = (position, askSize, assetUnitPrice, tiers, existingPositionMarginOffset, bypassRiskFactor, orderLeverageLimit) => {
	if (askSize - position - absBigInt(position) <= 0n) return 0n;
	const totalExposure = absBigInt(position - askSize);
	const incrementalMargin = maxBigInt(divCeil(assetUnitPrice * totalExposure, getEffectiveLeverageConstant(tiers, totalExposure, orderLeverageLimit)) - existingPositionMarginOffset, 0n);
	if (bypassRiskFactor) return incrementalMargin;
	return applyBpsCeil(incrementalMargin, getLimitOrderRiskFactor(tiers, totalExposure));
};
const withOrderLeverageAdjustedLimitOrderMargins = (protocolOrders, orderLeverageAdjustedOrders) => protocolOrders.map((order, index) => {
	const orderLeverageAdjustedOrder = orderLeverageAdjustedOrders[index];
	if (!orderLeverageAdjustedOrder || orderLeverageAdjustedOrder.marginRequirementQuoteLots === order.marginRequirementQuoteLots) return order;
	return {
		...order,
		orderLeverageAdjustedMarginRequirementQuoteLots: orderLeverageAdjustedOrder.marginRequirementQuoteLots
	};
});
const computeLimitOrderMargins = (symbol, position, orders, assetUnitPrice, tiers, orderLeverageLimit) => {
	const result = [];
	const existingPositionMarginOffset = position === 0n ? 0n : divCeil(assetUnitPrice * absBigInt(position), getEffectiveLeverageConstant(tiers, absBigInt(position), orderLeverageLimit));
	for (const order of orders) {
		const remainingBaseLots = order.reduceOnly ? 0n : toBigInt(order.sizeRemainingLots);
		const orderSize = remainingBaseLots;
		const marginRequirement = order.side === "bid" ? marginIncreaseForBids(position, orderSize, assetUnitPrice, tiers, existingPositionMarginOffset, false, orderLeverageLimit) : marginIncreaseForAsks(position, orderSize, assetUnitPrice, tiers, existingPositionMarginOffset, false, orderLeverageLimit);
		const marginFactor = marginRequirement === 0n ? 0n : getLimitOrderRiskFactor(tiers, order.side === "bid" ? absBigInt(position + remainingBaseLots) : absBigInt(position - remainingBaseLots));
		result.push({
			symbol,
			orderSequenceNumber: order.orderSequenceNumber,
			side: order.side,
			priceTicks: order.priceTicks,
			tradeSizeRemainingLots: order.sizeRemainingLots,
			initialSizeLots: order.initialSizeLots,
			reduceOnly: order.reduceOnly,
			isStopLoss: order.isStopLoss ?? false,
			isStopLossDirection: order.isStopLossDirection ?? false,
			marginRequirementQuoteLots: marginRequirement.toString(),
			marginFactorBps: marginFactor.toString()
		});
	}
	return result;
};
const computeRiskState = (initialMargin, effectiveCollateral) => {
	if (effectiveCollateral < 0n) return "underwater";
	if (effectiveCollateral === 0n) return initialMargin === 0n ? "zeroCollateralNoPositions" : "underwater";
	return effectiveCollateral >= initialMargin ? "healthy" : "unhealthy";
};
const computeRiskTier = (highRiskMargin, backstopMargin, maintenanceMargin, cancelMargin, initialMargin, effectiveCollateral) => {
	if (effectiveCollateral < 0n) return "highRisk";
	const effective = effectiveCollateral;
	if (effective < highRiskMargin) return "highRisk";
	if (effective < backstopMargin) return "backstopLiquidatable";
	if (effective < maintenanceMargin) return "liquidatable";
	if (effective < cancelMargin) return "cancellable";
	if (effective < initialMargin) return "atRisk";
	return "safe";
};

//#endregion
//#region src/api/index.ts
var api_exports = /* @__PURE__ */ __exportAll({
	ACTIVATE_REFERRAL_TX_STATUSES: () => ACTIVATE_REFERRAL_TX_STATUSES,
	AckBeforeTimestampBodySchema: () => AckBeforeTimestampBodySchema,
	AckNotificationItemSchema: () => AckNotificationItemSchema,
	AckNotificationsBodySchema: () => AckNotificationsBodySchema,
	ActivateInviteRequestSchema: () => ActivateInviteRequestSchema,
	ActivateInviteResponseSchema: () => ActivateInviteResponseSchema,
	ActivateReferralRequestSchema: () => ActivateReferralRequestSchema,
	ActivateReferralTxRequestSchema: () => ActivateReferralTxRequestSchema,
	ActivateReferralTxResponseSchema: () => ActivateReferralTxResponseSchema,
	ActiveTraderViewSchema: () => ActiveTraderViewSchema,
	ApiCandleSchema: () => ApiCandleSchema,
	ApiInstructionAccountMetaSchema: () => ApiInstructionAccountMetaSchema,
	ApiInstructionResponseSchema: () => ApiInstructionResponseSchema,
	AuthoritySetSchema: () => AuthoritySetSchema,
	BuildRegisterIxsRequestSchema: () => BuildRegisterIxsRequestSchema,
	BuildRegisterIxsResponseSchema: () => BuildRegisterIxsResponseSchema,
	CancelConditionalOrderExecutionDirectionSchema: () => CancelConditionalOrderExecutionDirectionSchema,
	CancelConditionalOrderRequestSchema: () => CancelConditionalOrderRequestSchema,
	CancelStopLossOrderExecutionDirectionSchema: () => CancelStopLossOrderExecutionDirectionSchema,
	CancelStopLossOrderRequestSchema: () => CancelStopLossOrderRequestSchema,
	CheckWalletResponseSchema: () => CheckWalletResponseSchema,
	CloseMatchedPositionsEventDataSchema: () => CloseMatchedPositionsEventDataSchema,
	CollateralEventSchema: () => CollateralEventSchema,
	CollateralHistoryResponseSchema: () => CollateralHistoryResponseSchema,
	CommodityMarketCalendarResponseSchema: () => CommodityMarketCalendarResponseSchema,
	CommodityMarketCalendarViewSchema: () => CommodityMarketCalendarViewSchema,
	CommodityMarketDayScheduleSchema: () => CommodityMarketDayScheduleSchema,
	CommodityMarketHoursRangeSchema: () => CommodityMarketHoursRangeSchema,
	CommodityMarketSessionRangeSchema: () => CommodityMarketSessionRangeSchema,
	CommodityMarketStateViewSchema: () => CommodityMarketStateViewSchema,
	ConditionalTriggerRequestSchema: () => ConditionalTriggerRequestSchema,
	CooldownStatusSchema: () => CooldownStatusSchema,
	EVENT_NOTIFICATION_TYPES: () => EVENT_NOTIFICATION_TYPES,
	EscrowActionViewSchema: () => EscrowActionViewSchema,
	ExchangeConfigSchema: () => ExchangeConfigSchema,
	ExchangeKeysSchema: () => ExchangeKeysSchema,
	ExchangeLeverageTierSchema: () => ExchangeLeverageTierSchema,
	ExchangeMarketConfigSchema: () => ExchangeMarketConfigSchema,
	ExchangeMarketSnapshotSchema: () => ExchangeMarketSnapshotSchema,
	ExchangeRiskFactorsSchema: () => ExchangeRiskFactorsSchema,
	ExchangeSnapshotEncodingSchema: () => ExchangeSnapshotEncodingSchema,
	ExchangeSnapshotViewSchema: () => ExchangeSnapshotViewSchema,
	ExchangeStateSnapshotSchema: () => ExchangeStateSnapshotSchema,
	ExchangeStatusViewSchema: () => ExchangeStatusViewSchema,
	ExchangeViewCommodityMetadataSchema: () => ExchangeViewCommodityMetadataSchema,
	ExchangeViewMarketPriceBandSchema: () => ExchangeViewMarketPriceBandSchema,
	ExchangeWsCommodityMetadataSchema: () => ExchangeWsCommodityMetadataSchema,
	ExchangeWsFeeConfigSchema: () => ExchangeWsFeeConfigSchema,
	ExchangeWsFundingConfigSchema: () => ExchangeWsFundingConfigSchema,
	ExchangeWsLeverageTierSchema: () => ExchangeWsLeverageTierSchema,
	ExchangeWsMarkPriceParametersSchema: () => ExchangeWsMarkPriceParametersSchema,
	ExchangeWsMarketPriceBandSchema: () => ExchangeWsMarketPriceBandSchema,
	ExchangeWsRiskActionPriceValidityRulesSchema: () => ExchangeWsRiskActionPriceValidityRulesSchema,
	ExchangeWsValidationRuleSchema: () => ExchangeWsValidationRuleSchema,
	FillRecordSchema: () => FillRecordSchema,
	FillsResponseSchema: () => FillsResponseSchema,
	FundingHourlyEventSchema: () => FundingHourlyEventSchema,
	FundingHourlyHistoryResponseSchema: () => FundingHourlyHistoryResponseSchema,
	FundingOverviewPointSchema: () => FundingOverviewPointSchema,
	FundingOverviewResponseSchema: () => FundingOverviewResponseSchema,
	FundingOverviewSeriesSchema: () => FundingOverviewSeriesSchema,
	FundingRateHistoryResponseSchema: () => FundingRateHistoryResponseSchema,
	FundingRatePointSchema: () => FundingRatePointSchema,
	GetNotificationsQuerySchema: () => GetNotificationsQuerySchema,
	GetNotificationsResponseSchema: () => GetNotificationsResponseSchema,
	GlobalFeeViewSchema: () => GlobalFeeViewSchema,
	L2OrderbookSchema: () => L2OrderbookSchema,
	LatestMarketStatsResponseSchema: () => LatestMarketStatsResponseSchema,
	LatestMarketsStatsResponseSchema: () => LatestMarketsStatsResponseSchema,
	LeverageTierSchema: () => LeverageTierSchema,
	LimitOrderSchema: () => LimitOrderSchema,
	LiquidationTransferEventDataSchema: () => LiquidationTransferEventDataSchema,
	MarketCalendarDayScheduleSchema: () => MarketCalendarDayScheduleSchema,
	MarketCalendarHoursRangeSchema: () => MarketCalendarHoursRangeSchema,
	MarketCalendarKindSchema: () => MarketCalendarKindSchema,
	MarketCalendarListResponseSchema: () => MarketCalendarListResponseSchema,
	MarketCalendarRecordSchema: () => MarketCalendarRecordSchema,
	MarketCalendarResponseSchema: () => MarketCalendarResponseSchema,
	MarketCalendarSchema: () => MarketCalendarSchema,
	MarketCalendarStateViewSchema: () => MarketCalendarStateViewSchema,
	MarketCalendarSummarySchema: () => MarketCalendarSummarySchema,
	MarketCalendarViewSchema: () => MarketCalendarViewSchema,
	MarketFeesSchema: () => MarketFeesSchema,
	MarketFillRecordSchema: () => MarketFillRecordSchema,
	MarketFillsResponseSchema: () => MarketFillsResponseSchema,
	MarketPositionSnapshotSchema: () => MarketPositionSnapshotSchema,
	MarketPublicMetadataSchema: () => MarketPublicMetadataSchema,
	MarketResponseSchema: () => MarketResponseSchema,
	MarketStatsHistoryResponseSchema: () => MarketStatsHistoryResponseSchema,
	MarketStatsPointSchema: () => MarketStatsPointSchema,
	MarketStatsSnapshotSchema: () => MarketStatsSnapshotSchema,
	MarketSummarySchema: () => MarketSummarySchema,
	MarketUnitsSchema: () => MarketUnitsSchema,
	MarketViewSchema: () => MarketViewSchema,
	MarketsResponseSchema: () => MarketsResponseSchema,
	NextCommodityMarketTransitionSchema: () => NextCommodityMarketTransitionSchema,
	NextMarketCalendarTransitionSchema: () => NextMarketCalendarTransitionSchema,
	NotificationItemSchema: () => NotificationItemSchema,
	OrderDetailsResponseSchema: () => OrderDetailsResponseSchema,
	OrderFillEventDataSchema: () => OrderFillEventDataSchema,
	OrderHistoryItemSchema: () => OrderHistoryItemSchema,
	OrderHistoryResponseSchema: () => OrderHistoryResponseSchema,
	OrderHistoryV2ResponseSchema: () => OrderHistoryV2ResponseSchema,
	OrderModifiedEventDataSchema: () => OrderModifiedEventDataSchema,
	OrderStatus: () => OrderStatus,
	OrderbookLevelSchema: () => OrderbookLevelSchema,
	OrderbookQueryParamsSchema: () => OrderbookQueryParamsSchema,
	OrderbookResponseSchema: () => OrderbookResponseSchema,
	OrderbookViewSchema: () => OrderbookViewSchema,
	PendingEscrowRequestViewSchema: () => PendingEscrowRequestViewSchema,
	PlaceAttachedConditionalOrderRequestSchema: () => PlaceAttachedConditionalOrderRequestSchema,
	PlaceIsolatedLimitOrderRequestSchema: () => PlaceIsolatedLimitOrderRequestSchema,
	PlaceIsolatedLimitOrderWithConditionalsRequestSchema: () => PlaceIsolatedLimitOrderWithConditionalsRequestSchema,
	PlaceIsolatedMarketOrderRequestSchema: () => PlaceIsolatedMarketOrderRequestSchema,
	PlaceIsolatedOrderEnhancedResponseSchema: () => PlaceIsolatedOrderEnhancedResponseSchema,
	PlacePositionConditionalOrderRequestSchema: () => PlacePositionConditionalOrderRequestSchema,
	PlaceStopLossOrderRequestSchema: () => PlaceStopLossOrderRequestSchema,
	PnlDataPointSchema: () => PnlDataPointSchema,
	PortfolioValueDataPointSchema: () => PortfolioValueDataPointSchema,
	PositionSchema: () => PositionSchema,
	PriceDataSchema: () => PriceDataSchema,
	PriceHistoryResponseSchema: () => PriceHistoryResponseSchema,
	PricePointSchema: () => PricePointSchema,
	ReferralActivationPermissionResponseSchema: () => ReferralActivationPermissionResponseSchema,
	RegisterIxAccountMetaSchema: () => RegisterIxAccountMetaSchema,
	RegisterIxInstructionSchema: () => RegisterIxInstructionSchema,
	RiskFactorsSchema: () => RiskFactorsSchema,
	RiskState: () => RiskState,
	RiskTier: () => RiskTier,
	SendRegisterIxsRequestSchema: () => SendRegisterIxsRequestSchema,
	SendRegisterIxsResponseSchema: () => SendRegisterIxsResponseSchema,
	SplineRegionSchema: () => SplineRegionSchema,
	SplineSchema: () => SplineSchema,
	SplinesViewSchema: () => SplinesViewSchema,
	TpSlOrderConfigSchema: () => TpSlOrderConfigSchema,
	TradeEventDataSchema: () => TradeEventDataSchema,
	TradeHistoryV2ItemSchema: () => TradeHistoryV2ItemSchema,
	TradeHistoryV2ResponseSchema: () => TradeHistoryV2ResponseSchema,
	TraderCapabilitiesMetadataSchema: () => TraderCapabilitiesMetadataSchema,
	TraderCapabilitiesSchema: () => TraderCapabilitiesSchema,
	TraderCapabilityDescriptorSchema: () => TraderCapabilityDescriptorSchema,
	TraderFundingHistoryResponseSchema: () => TraderFundingHistoryResponseSchema,
	TraderMarketPnLPointSchema: () => TraderMarketPnLPointSchema,
	TraderMarketPnLSeriesSchema: () => TraderMarketPnLSeriesSchema,
	TraderStateCapabilitiesSchema: () => TraderStateCapabilitiesSchema,
	TraderStateResponseSchema: () => TraderStateResponseSchema,
	TraderStateServerMessageSchema: () => TraderStateServerMessageSchema,
	TraderStateSnapshotResponseSchema: () => TraderStateSnapshotResponseSchema,
	TraderStateSnapshotSchema: () => TraderStateSnapshotSchema,
	TraderStateSubaccountDeltaSchema: () => TraderStateSubaccountDeltaSchema,
	TraderStateSubaccountSnapshotSchema: () => TraderStateSubaccountSnapshotSchema,
	TraderViewSchema: () => TraderViewSchema,
	TradingCandlesQuerySchema: () => TradingCandlesQuerySchema,
	UserLiquidationHistoryPointSchema: () => UserLiquidationHistoryPointSchema,
	UserLiquidationHistoryResponseSchema: () => UserLiquidationHistoryResponseSchema,
	V1CandlesClient: () => V1CandlesClient,
	V1CollateralClient: () => V1CollateralClient,
	V1ExchangeClient: () => V1ExchangeClient,
	V1FundingClient: () => V1FundingClient,
	V1InviteClient: () => V1InviteClient,
	V1MarketsClient: () => V1MarketsClient,
	V1NotificationsClient: () => V1NotificationsClient,
	V1OrderbookClient: () => V1OrderbookClient,
	V1OrdersClient: () => V1OrdersClient,
	V1TradersClient: () => V1TradersClient,
	V1TradesClient: () => V1TradesClient,
	ValidateInviteRequestSchema: () => ValidateInviteRequestSchema,
	ValidateInviteResponseSchema: () => ValidateInviteResponseSchema,
	buildActivateReferralTxRequest: () => buildActivateReferralTxRequest,
	buildReferralActivationTransaction: () => buildReferralActivationTransaction,
	getReferralActivationTraderState: () => getReferralActivationTraderState,
	hasReferralActivationCapabilities: () => hasReferralActivationCapabilities,
	referralActivationExchangeAccountsFromSnapshot: () => referralActivationExchangeAccountsFromSnapshot,
	serializeReferralActivationSignedTransaction: () => serializeReferralActivationSignedTransaction
});

//#endregion
//#region src/ws/lifecycleMachine.ts
const queueConnect = (context, mode) => {
	if (mode === "immediate") return {
		reconnectAttempt: 0,
		reconnectQueued: false,
		reconnectMode: mode,
		closeForReconnect: false,
		effects: [...context.effects, {
			type: "schedule_connect",
			waitMs: 0
		}]
	};
	const reconnectAttempt = context.reconnectAttempt + 1;
	return {
		reconnectAttempt,
		reconnectQueued: false,
		reconnectMode: mode,
		closeForReconnect: false,
		effects: [...context.effects, {
			type: "schedule_connect",
			waitMs: computeBackoffMs(reconnectAttempt, context.backoff, { jitter: "equal" })
		}]
	};
};
const wsCoreMachine = setup({ types: {
	context: {},
	events: {},
	input: {}
} }).createMachine({
	id: "wsCoreLifecycle",
	initial: "idle",
	context: ({ input }) => ({
		closeForReconnect: false,
		reconnectAttempt: 0,
		reconnectQueued: false,
		reconnectMode: "backoff",
		lastError: null,
		effects: [],
		backoff: input.backoff
	}),
	states: {
		idle: { on: {
			CONNECT_START: {
				target: "connecting",
				actions: assign({ lastError: null })
			},
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => {
				if (event.hasSocket) return {
					reconnectQueued: true,
					reconnectMode: "immediate",
					closeForReconnect: true,
					effects: context.closeForReconnect ? context.effects : [...context.effects, { type: "close_socket" }]
				};
				return queueConnect(context, "backoff");
			}) },
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		connecting: { on: {
			SOCKET_OPEN: {
				target: "connected",
				actions: assign({
					reconnectAttempt: 0,
					reconnectQueued: false,
					reconnectMode: "backoff",
					closeForReconnect: false,
					lastError: null
				})
			},
			SOCKET_CLOSE: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...queueConnect(context, context.closeForReconnect ? context.reconnectMode : "backoff"),
					lastError: context.closeForReconnect ? null : {
						reason: "socket_close",
						message: event.message
					}
				}))
			},
			SOCKET_ERROR: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...queueConnect(context, "backoff"),
					lastError: {
						reason: "socket_error",
						message: event.message
					}
				}))
			},
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => {
				if (!event.hasSocket) return queueConnect(context, "backoff");
				return {
					reconnectQueued: true,
					reconnectMode: "immediate",
					closeForReconnect: true,
					effects: context.closeForReconnect ? context.effects : [...context.effects, { type: "close_socket" }]
				};
			}) },
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		connected: { on: {
			REQUEST_RECONNECT: { actions: assign(({ context, event }) => {
				if (!event.hasSocket) return queueConnect(context, "backoff");
				return {
					reconnectQueued: true,
					reconnectMode: "immediate",
					closeForReconnect: true,
					effects: context.closeForReconnect ? context.effects : [...context.effects, { type: "close_socket" }]
				};
			}) },
			SOCKET_CLOSE: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...queueConnect(context, context.closeForReconnect ? context.reconnectMode : "backoff"),
					lastError: context.closeForReconnect ? null : {
						reason: "socket_close",
						message: event.message
					}
				}))
			},
			SOCKET_ERROR: {
				target: "idle",
				actions: assign(({ context, event }) => ({
					...queueConnect(context, "backoff"),
					lastError: {
						reason: "socket_error",
						message: event.message
					}
				}))
			},
			CLOSE_CLIENT: { target: "closed" },
			CLEAR_EFFECTS: { actions: assign({ effects: [] }) }
		} },
		closed: { type: "final" }
	}
});
var WsCoreLifecycleController = class {
	actor;
	constructor(backoff) {
		this.actor = createActor(wsCoreMachine, { input: { backoff } }).start();
	}
	send(event) {
		const prev = this.actor.getSnapshot().value;
		this.actor.send(event);
		const next = this.actor.getSnapshot().value;
		if (prev !== next) debugWs("ws core lifecycle transition", {
			event: event.type,
			from: prev,
			to: next,
			reconnectAttempt: this.reconnectAttempt
		});
	}
	drainEffects() {
		const { effects } = this.actor.getSnapshot().context;
		if (effects.length === 0) return [];
		this.send({ type: "CLEAR_EFFECTS" });
		return effects;
	}
	get isConnected() {
		return this.actor.getSnapshot().matches("connected");
	}
	get isClosing() {
		return this.actor.getSnapshot().matches("closed");
	}
	get reconnectAttempt() {
		return this.actor.getSnapshot().context.reconnectAttempt;
	}
	get lastError() {
		return this.actor.getSnapshot().context.lastError;
	}
	stop() {
		this.actor.stop();
	}
};

//#endregion
//#region src/ws/index.ts
var ws_exports = /* @__PURE__ */ __exportAll({
	AllMidsMsgSchema: () => AllMidsMsgSchema,
	AllMidsUpdateSchema: () => AllMidsUpdateSchema,
	CandleMsgSchema: () => CandleMsgSchema,
	CandleUpdateSchema: () => CandleUpdateSchema,
	ConnectionError: () => ConnectionError,
	ErrorCode: () => ErrorCode,
	ExchangeDeltaMsgSchema: () => ExchangeDeltaMsgSchema,
	ExchangeDeltaOpSchema: () => ExchangeDeltaOpSchema,
	ExchangeEncodedSnapshotMsgSchema: () => ExchangeEncodedSnapshotMsgSchema,
	ExchangeMarketParameterUpdateSchema: () => ExchangeMarketParameterUpdateSchema,
	ExchangeMsgSchema: () => ExchangeMsgSchema,
	ExchangeSnapshotMsgSchema: () => ExchangeSnapshotMsgSchema,
	ExchangeStatusMsgSchema: () => ExchangeStatusMsgSchema,
	ExchangeWireMsgSchema: () => ExchangeWireMsgSchema,
	FillDataSchema: () => FillDataSchema,
	FillUpdateSchema: () => FillUpdateSchema,
	FillsMsgSchema: () => FillsMsgSchema,
	FundingRateMsgSchema: () => FundingRateMsgSchema,
	FundingRateUpdateSchema: () => FundingRateUpdateSchema,
	InvalidMessageFormatError: () => InvalidMessageFormatError,
	InvalidTimestampError: () => InvalidTimestampError,
	L2BookMsgSchema: () => L2BookMsgSchema,
	L2BookUpdateSchema: () => L2BookUpdateSchema,
	MarkPriceMsgSchema: () => MarkPriceMsgSchema,
	MarketMsgSchema: () => MarketMsgSchema,
	MarketStatsMsgSchema: () => MarketStatsMsgSchema,
	MarketStatsUpdateSchema: () => MarketStatsUpdateSchema,
	MarketUpdateSchema: () => MarketUpdateSchema,
	NotificationMsgSchema: () => NotificationMsgSchema,
	OrderbookMsgSchema: () => OrderbookMsgSchema,
	OrderbookSnapshotUpdateSchema: () => OrderbookSnapshotUpdateSchema,
	OrderbookUpdateSchema: () => OrderbookUpdateSchema,
	ParseError: () => ParseError,
	PhoenixWsError: () => PhoenixWsError,
	SchemaValidationError: () => SchemaValidationError,
	TraderStateServerMessageSchema: () => TraderStateServerMessageSchema,
	TraderStateServerMessageToUpdateSchema: () => TraderStateServerMessageToUpdateSchema,
	TraderStateSnapshotResponseSchema: () => TraderStateSnapshotResponseSchema,
	TraderStateUpdateSchema: () => TraderStateUpdateSchema,
	UnknownChannelError: () => UnknownChannelError,
	WrongMarketError: () => WrongMarketError,
	WrongSymbolError: () => WrongSymbolError,
	WsCoreLifecycleController: () => WsCoreLifecycleController,
	buildL2BookSubscriptionKey: () => buildL2BookSubscriptionKey,
	buildOrderbookSubscriptionKey: () => buildOrderbookSubscriptionKey,
	buildTraderStateSubscriptionKey: () => buildTraderStateSubscriptionKey,
	computeBackoffMs: () => computeBackoffMs,
	createAllMidsAdapter: () => createAllMidsAdapter,
	createAllMidsPlugin: () => createAllMidsPlugin,
	createAsyncQueue: () => createAsyncQueue,
	createCandlesAdapter: () => createCandlesAdapter,
	createCandlesPlugin: () => createCandlesPlugin,
	createConnectionError: () => createConnectionError,
	createDefaultPlugins: () => createDefaultPlugins,
	createExchangeAdapter: () => createExchangeAdapter,
	createExchangePlugin: () => createExchangePlugin,
	createExchangeStatusAdapter: () => createExchangeStatusAdapter,
	createExchangeStatusPlugin: () => createExchangeStatusPlugin,
	createFillsAdapter: () => createFillsAdapter,
	createFillsPlugin: () => createFillsPlugin,
	createFundingRateAdapter: () => createFundingRateAdapter,
	createFundingRatePlugin: () => createFundingRatePlugin,
	createInvalidTimestampError: () => createInvalidTimestampError,
	createL2BookAdapter: () => createL2BookAdapter,
	createL2BookPlugin: () => createL2BookPlugin,
	createMarkPriceAdapter: () => createMarkPriceAdapter,
	createMarkPricePlugin: () => createMarkPricePlugin,
	createMarketAdapter: () => createMarketAdapter,
	createMarketPlugin: () => createMarketPlugin,
	createMarketStatsAdapter: () => createMarketStatsAdapter,
	createMarketStatsPlugin: () => createMarketStatsPlugin,
	createMessageHandler: () => createMessageHandler,
	createNotificationsAdapter: () => createNotificationsAdapter,
	createNotificationsPlugin: () => createNotificationsPlugin,
	createOrderbookAdapter: () => createOrderbookAdapter,
	createOrderbookPlugin: () => createOrderbookPlugin,
	createParseError: () => createParseError,
	createPhoenixWsClient: () => createPhoenixWsClient,
	createPhoenixWsFacade: () => createPhoenixWsFacade,
	createPluginRegistry: () => createPluginRegistry,
	createSchemaValidationError: () => createSchemaValidationError,
	createSubUnsubMessages: () => createSubUnsubMessages,
	createSubscriptionStatusPlugin: () => createSubscriptionStatusPlugin,
	createTraderStateAdapter: () => createTraderStateAdapter,
	createTraderStatePlugin: () => createTraderStatePlugin,
	createUnknownChannelError: () => createUnknownChannelError,
	createUpdateStream: () => createUpdateStream,
	createWrongMarketError: () => createWrongMarketError,
	createWrongSymbolError: () => createWrongSymbolError,
	createWsClient: () => createWsClient,
	debugWs: () => debugWs,
	getBooleanField: () => getBooleanField,
	getNumberField: () => getNumberField,
	getStringField: () => getStringField,
	handleError: () => handleError,
	initializeErrorSystem: () => initializeErrorSystem,
	isPhoenixWsError: () => isPhoenixWsError,
	isRecord: () => isRecord,
	isRetryableError: () => isRetryableError,
	isWsDebugEnabled: () => isWsDebugEnabled,
	normalizeTimestamp: () => normalizeTimestamp,
	numericBigint: () => numericBigint$1,
	registerSubscription: () => registerSubscription,
	registerSubscriptions: () => registerSubscriptions,
	toWebSocketUrl: () => toWebSocketUrl
});

//#endregion
//#region src/flame.ts
const FLAME_PROGRAM_ADDRESS = address("FLameGi7e6q6oDf4osFqQFtFJureWKKpnMFU4JmiRDvF");
const assertU8 = (value, fieldName) => {
	if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error(`${fieldName} must be between 0 and 255`);
};
const resolveFlameAddresses = (input = {}) => ({
	flameProgramAddress: input.flameProgramAddress ?? FLAME_PROGRAM_ADDRESS,
	phoenixProgramAddress: input.phoenixProgramAddress ?? getPhoenixProgramAddress()
});
const deriveFlameProxyAuthorityAddress = async ({ userAuthority, traderPdaIndex, ...input }) => {
	assertU8(traderPdaIndex, "Trader PDA index");
	const { flameProgramAddress, phoenixProgramAddress } = resolveFlameAddresses(input);
	const base58Encoder = getBase58Encoder();
	const [proxyAuthority] = await getProgramDerivedAddress({
		programAddress: flameProgramAddress,
		seeds: [
			"proxy",
			base58Encoder.encode(phoenixProgramAddress),
			base58Encoder.encode(userAuthority),
			new Uint8Array([traderPdaIndex])
		]
	});
	return proxyAuthority;
};
const deriveFlameDepositAddress = async (input) => {
	const { depositAddress } = await deriveFlameDepositAddresses(input);
	return depositAddress;
};
const deriveFlameDepositAddresses = async ({ mintAddress, ...input }) => {
	const proxyAuthority = await deriveFlameProxyAuthorityAddress(input);
	const proxyAta = await getPhoenixTraderTokenAccountAddress(proxyAuthority, mintAddress);
	return {
		proxyAuthority,
		depositAddress: proxyAta,
		proxyAta
	};
};

//#endregion
//#region src/builders.ts
const unsupportedOrderPackets = {
	buildLimitOrderPacket: async () => {
		throw new Error("orderPackets are unavailable from the standalone builder helpers");
	},
	buildMarketOrderPacket: async () => {
		throw new Error("orderPackets are unavailable from the standalone builder helpers");
	}
};
const sendBuiltInstruction = async (client, instruction, options) => client.sendAndConfirmFromInstruction(await instruction, options);
const createLegacyPhoenixIxOperationContext = (client) => {
	const phoenixProgramAddress = client.addresses.phoenixProgramAddress;
	const requiredAccountsPromise = fetchRequiredAccounts(client);
	const resolveExchangeInstructionAccounts = async () => {
		const { globalConfiguration, arenaAddresses, globalTraderIndexAddresses } = await requiredAccountsPromise;
		const globalVault = await getPhoenixGlobalVaultAddress(globalConfiguration.canonicalTokenMintKey, phoenixProgramAddress);
		return {
			phoenixProgramAddress,
			logAuthorityAddress: client.addresses.logAuthorityAddress,
			globalConfigurationAddress: client.addresses.globalConfigurationAddress,
			canonicalMint: globalConfiguration.canonicalTokenMintKey,
			usdcMint: client.addresses.usdcMintAddress,
			perpAssetMap: globalConfiguration.perpAssetMapKey,
			globalVault,
			withdrawQueue: globalConfiguration.withdrawQueueKey,
			globalTraderIndex: globalTraderIndexAddresses,
			activeTraderBuffer: arenaAddresses
		};
	};
	const resolveMarketContext = async (symbol) => {
		const metadata = await getMarketMetadataForSymbol(symbol, client);
		if (metadata.tickSize === void 0 || metadata.baseLotDecimals === void 0) throw new Error(`Market metadata for ${symbol} is missing tick size or base lot decimals`);
		return {
			assetId: Number(metadata.assetId),
			marketAddress: metadata.marketAddress,
			splineCollection: metadata.splineAddress ?? await getPhoenixSplineCollectionAddress(metadata.marketAddress, phoenixProgramAddress),
			tickSize: metadata.tickSize,
			baseLotsDecimals: metadata.baseLotDecimals
		};
	};
	const resolveTraderAccount = async (params) => getPhoenixTraderSubaccountAddress({
		authority: params.authority,
		traderPdaIndex: params.traderPdaIndex ?? 0,
		subaccountIndex: params.traderSubaccountIndex ?? 0,
		phoenixProgramAddress
	});
	const resolveTraderTokenAccounts = async (authority, params) => {
		const [phoenixTokenAccount, usdcTokenAccount] = await Promise.all([getPhoenixTraderTokenAccountAddress(authority, params.canonicalMint), getPhoenixTraderTokenAccountAddress(authority, params.usdcMint)]);
		return {
			phoenixTokenAccount,
			usdcTokenAccount
		};
	};
	const maybeWrapOrderIx = async (instruction, authority) => {
		if (!isFlightClient(client)) return instruction;
		return await client.tryWrapFlightInstruction(instruction, authority);
	};
	return {
		orderPackets: unsupportedOrderPackets,
		phoenixProgramAddress,
		resolvePlaceOrderContext: async (params) => {
			const [exchangeAccounts, market, traderAccount] = await Promise.all([
				resolveExchangeInstructionAccounts(),
				resolveMarketContext(params.symbol),
				resolveTraderAccount({
					authority: params.authority,
					traderPdaIndex: params.traderPdaIndex,
					traderSubaccountIndex: params.traderSubaccountIndex
				})
			]);
			return {
				exchange: {
					phoenixProgramAddress: exchangeAccounts.phoenixProgramAddress,
					logAuthorityAddress: exchangeAccounts.logAuthorityAddress,
					globalConfigurationAddress: exchangeAccounts.globalConfigurationAddress,
					perpAssetMap: exchangeAccounts.perpAssetMap,
					globalTraderIndex: exchangeAccounts.globalTraderIndex,
					activeTraderBuffer: exchangeAccounts.activeTraderBuffer
				},
				market: {
					marketAddress: market.marketAddress,
					splineCollection: market.splineCollection
				},
				trader: {
					authority: params.authority,
					positionAuthority: params.positionAuthority,
					traderAccount
				}
			};
		},
		resolveMarketContext,
		resolveExchangeInstructionAccounts,
		resolveTraderAccount,
		resolveTraderTokenAccounts,
		resolveEmberAccounts: async () => ({
			emberState: client.addresses.emberStateAddress,
			emberVault: await getEmberVaultAddress(phoenixProgramAddress)
		}),
		resolveLogAuthorityAddress: async () => client.addresses.logAuthorityAddress,
		resolveGlobalConfigurationAddress: async () => client.addresses.globalConfigurationAddress,
		resolveEscrowAddress: async (authority) => getPhoenixEscrowAddress(authority, phoenixProgramAddress),
		resolvePermissionAddress: async ({ permissionAuthority, delegatedKey }) => getPhoenixPermissionAddress(permissionAuthority, delegatedKey, phoenixProgramAddress),
		resolveStopLossAddress: async ({ traderAccount, assetId }) => getPhoenixStopLossAddress({
			traderAccount,
			assetId,
			phoenixProgramAddress
		}),
		maybeWrapOrderIx,
		accountExists: async (address) => typeof client.accountExists === "function" ? client.accountExists(address) : false
	};
};
const createLegacyPhoenixIxOperations = (client) => createPhoenixIxOperations(createLegacyPhoenixIxOperationContext(client));
const buildLegacyEmberWithdraw = async (params, client) => {
	const context = createLegacyPhoenixIxOperationContext(client);
	const [exchangeAccounts, emberAccounts] = await Promise.all([context.resolveExchangeInstructionAccounts(), context.resolveEmberAccounts()]);
	const { phoenixTokenAccount, usdcTokenAccount } = await context.resolveTraderTokenAccounts(params.authority, {
		canonicalMint: exchangeAccounts.canonicalMint,
		usdcMint: exchangeAccounts.usdcMint
	});
	return buildEmberWithdrawIxResolved({
		exchange: {
			usdcMint: exchangeAccounts.usdcMint,
			canonicalMint: exchangeAccounts.canonicalMint,
			emberState: emberAccounts.emberState,
			emberVault: emberAccounts.emberVault
		},
		trader: {
			authority: params.authority,
			usdcTokenAccount,
			phoenixTokenAccount
		},
		amount: params.amount
	});
};
const buildCancelAll = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildCancelAll({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const cancelAllOrders = async (client, params, options = {}) => sendBuiltInstruction(client, buildCancelAll(params, client, options.traderPdaIndex ?? 0, options.traderSubaccountIndex ?? 0), options);
const buildCancelOrdersById = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildCancelOrdersById({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const cancelOrdersById = async (client, params, options = {}) => sendBuiltInstruction(client, buildCancelOrdersById(params, client, options.traderPdaIndex ?? 0, options.traderSubaccountIndex ?? 0), options);
const buildCancelUpTo = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildCancelUpTo({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const cancelUpToOrders = async (client, params, options = {}) => sendBuiltInstruction(client, buildCancelUpTo(params, client, options.traderPdaIndex ?? 0, options.traderSubaccountIndex ?? 0), options);
const buildUncrossCrank = async (params, client) => createLegacyPhoenixIxOperations(client).buildUncrossCrank(params);
const uncrossCrank = async (client, params, options = {}) => sendBuiltInstruction(client, buildUncrossCrank(params, client), options);
const buildCancelStopLoss = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildCancelStopLoss({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const buildCreateEscrowRequest = async (params, client) => createLegacyPhoenixIxOperations(client).buildCreateEscrowRequest(params);
const createEscrowRequest = async (client, params, options = {}) => sendBuiltInstruction(client, buildCreateEscrowRequest(params, client), options);
const buildDelegateTrader = async (params) => {
	const traderAccount = await getPhoenixTraderSubaccountAddress({
		authority: params.traderWallet,
		traderPdaIndex: params.traderPdaIndex,
		subaccountIndex: params.traderSubaccountIndex,
		phoenixProgramAddress: params.phoenixAddresses?.phoenixProgramAddress
	});
	return buildDelegateTraderIxResolved({
		exchange: {
			phoenixProgramAddress: params.phoenixAddresses?.phoenixProgramAddress ?? getPhoenixProgramAddress(),
			logAuthorityAddress: params.phoenixAddresses?.logAuthorityAddress,
			globalConfigurationAddress: params.phoenixAddresses?.globalConfigurationAddress
		},
		trader: {
			authority: params.traderWallet,
			traderAccount
		},
		newPositionAuthority: params.newPositionAuthority
	});
};
const buildDepositFunds = async (params, client, traderPdaIndex = 0) => createLegacyPhoenixIxOperations(client).buildDepositFunds({
	...params,
	traderPdaIndex,
	traderSubaccountIndex: 0
});
const depositFunds = async (client, params, options = {}) => sendBuiltInstruction(client, buildDepositFunds(params, client, options.traderPdaIndex ?? 0), options);
const buildEmberDeposit = async (params, client) => createLegacyPhoenixIxOperations(client).buildEmberDeposit(params);
const buildEmberWithdraw = async (params, client) => buildLegacyEmberWithdraw(params, client);
const buildPlaceLimitOrder = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlaceLimitOrder({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const placeLimitOrder = async (client, params, options = {}) => sendBuiltInstruction(client, buildPlaceLimitOrder(params, client, options.traderPdaIndex ?? 0), options);
const buildPlaceMarketOrder = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlaceMarketOrder({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const buildPlaceMarketOrderDelegated = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlaceMarketOrderDelegated({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const placeMarketOrder = async (client, params, options = {}) => sendBuiltInstruction(client, buildPlaceMarketOrder(params, client, options.traderPdaIndex ?? 0, options.traderSubaccountIndex ?? 0), options);
const placeMarketOrderDelegated = async (client, params, options = {}) => sendBuiltInstruction(client, buildPlaceMarketOrderDelegated(params, client, options.traderPdaIndex ?? 0, options.traderSubaccountIndex ?? 0), options);
const buildPlacePostOnlyOrder = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlacePostOnlyOrder({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const placePostOnlyOrder = async (client, params, options = {}) => sendBuiltInstruction(client, buildPlacePostOnlyOrder(params, client, options.traderPdaIndex ?? 0), options);
const buildPlaceStopLoss = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlaceStopLoss({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const buildCreateConditionalOrdersAccount = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => {
	const { globalConfiguration } = await fetchRequiredAccounts(client);
	const { traderAccount } = await getClientTraderAddresses(client, params.authority, globalConfiguration.canonicalTokenMintKey, traderPdaIndex, traderSubaccountIndex);
	const traderConditionalOrders = await getPhoenixConditionalOrdersAddress({
		traderAccount,
		phoenixProgramAddress: client.addresses.phoenixProgramAddress
	});
	return buildCreateConditionalOrdersAccountIx({
		...clientPhoenixInstructionAddresses(client),
		payer: params.payer ?? params.authority,
		traderWallet: params.positionAuthority ?? params.authority,
		traderAccount,
		traderConditionalOrders,
		capacity: params.capacity ?? 32
	});
};
const buildPlacePositionConditionalOrder = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlacePositionConditionalOrder({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const buildPlaceAttachedConditionalOrder = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlaceAttachedConditionalOrder({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const buildPlaceLimitOrderWithConditionals = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildPlaceLimitOrderWithConditionals({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const buildCancelConditionalOrder = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => {
	const { globalConfiguration } = await fetchRequiredAccounts(client);
	const { traderAccount } = await getClientTraderAddresses(client, params.authority, globalConfiguration.canonicalTokenMintKey, traderPdaIndex, traderSubaccountIndex);
	const marketAddress = await getMarketAddressForSymbol(params.symbol, client);
	const traderConditionalOrders = await getPhoenixConditionalOrdersAddress({
		traderAccount,
		phoenixProgramAddress: client.addresses.phoenixProgramAddress
	});
	return buildCancelConditionalOrderIx({
		...clientPhoenixInstructionAddresses(client),
		traderAccount,
		traderWallet: params.positionAuthority ?? params.authority,
		orderbook: marketAddress,
		traderConditionalOrders,
		conditionalOrderIndex: params.conditionalOrderIndex,
		disableFirst: params.disableFirst,
		disableSecond: params.disableSecond
	});
};
const buildRegisterTrader = async (params, client) => createLegacyPhoenixIxOperations(client).buildRegisterTrader(params);
const buildOnboardTraderDelegated = async (params, client) => createLegacyPhoenixIxOperations(client).buildOnboardTraderDelegated(params);
const registerTrader = async (client, params, options = {}) => sendBuiltInstruction(client, buildRegisterTrader(params, client), options);
const buildSyncParentToChild = async (params, client) => createLegacyPhoenixIxOperations(client).buildSyncParentToChild(params);
const buildTransferCollateral = async (params, client) => createLegacyPhoenixIxOperations(client).buildTransferCollateral(params);
const transferCollateral = async (client, params, options = {}) => sendBuiltInstruction(client, buildTransferCollateral(params, client), options);
const buildTransferCollateralChildToParent = async (params, client) => createLegacyPhoenixIxOperations(client).buildTransferCollateralChildToParent(params);
const buildWithdrawFunds = async (params, client, traderPdaIndex = 0, traderSubaccountIndex = 0) => createLegacyPhoenixIxOperations(client).buildWithdrawFunds({
	...params,
	traderPdaIndex,
	traderSubaccountIndex
});
const withdrawFunds = async (client, params, options = {}) => sendBuiltInstruction(client, buildWithdrawFunds(params, client, options.traderPdaIndex ?? 0), options);

//#endregion
//#region src/flows.ts
const ALLOW_ESCROW_REQUEST_PERMISSION = 1n << 8n;
const resolveFlowPayer = (params) => {
	const sponsorOverride = process.env.PHOENIX_TEST_SPONSOR_FEE_PAYER;
	return params.feePayer != null ? sponsorOverride ? address(sponsorOverride) : params.feePayer : params.authority;
};
const validatePlaceMarketOrderFlowMinimums = ({ numBaseLots, minBaseLotsToFill, minQuoteLotsToFill }) => {
	if (minBaseLotsToFill !== void 0 && minBaseLotsToFill < 0n) throw new Error(`minBaseLotsToFill must be non-negative, got ${minBaseLotsToFill.toString()}`);
	if (minQuoteLotsToFill !== void 0 && minQuoteLotsToFill < 0n) throw new Error(`minQuoteLotsToFill must be non-negative, got ${minQuoteLotsToFill.toString()}`);
	if (minBaseLotsToFill !== void 0 && minBaseLotsToFill > numBaseLots) throw new Error(`minBaseLotsToFill must be <= numBaseLots, got minBaseLotsToFill=${minBaseLotsToFill.toString()} and numBaseLots=${numBaseLots.toString()}`);
};
const buildDepositFlow = async (params, client) => {
	const { authority, amount, traderPdaIndex = 0 } = params;
	const { globalConfiguration } = await fetchRequiredAccounts(client);
	const phoenixMint = globalConfiguration.canonicalTokenMintKey;
	const payer = resolveFlowPayer(params);
	const [createAta, emberDeposit, depositFunds] = await Promise.all([
		buildCreateAssociatedTokenAccountIdempotent({
			payer,
			owner: authority,
			mint: phoenixMint
		}),
		buildEmberDeposit({
			authority,
			amount
		}, client),
		buildDepositFunds({
			authority,
			amount
		}, client, traderPdaIndex)
	]);
	return {
		instructions: [
			createAta,
			emberDeposit,
			depositFunds
		],
		named: {
			createAta,
			emberDeposit,
			depositFunds
		}
	};
};
const buildFlameDepositFundingFlow = async (params, client) => {
	const { authority, amount, traderPdaIndex = 0 } = params;
	const payer = resolveFlowPayer(params);
	const { depositAddress, proxyAuthority, proxyAta } = await deriveFlameDepositAddresses({
		userAuthority: authority,
		traderPdaIndex,
		mintAddress: client.addresses.usdcMintAddress,
		phoenixProgramAddress: client.addresses.phoenixProgramAddress
	});
	const userUsdcAta = await getPhoenixTraderTokenAccountAddress(authority, client.addresses.usdcMintAddress);
	const createProxyAta = buildCreateAssociatedTokenAccountIdempotentSync({
		payer,
		ataAddress: proxyAta,
		owner: proxyAuthority,
		mint: client.addresses.usdcMintAddress
	});
	const transferUsdcToProxy = buildSplTokenTransfer({
		owner: authority,
		sourceTokenAccount: userUsdcAta,
		destinationTokenAccount: proxyAta,
		amount
	});
	return {
		instructions: [createProxyAta, transferUsdcToProxy],
		named: {
			createProxyAta,
			transferUsdcToProxy
		},
		proxyAuthority,
		depositAddress,
		proxyAta,
		traderPdaIndex
	};
};
const buildWithdrawFlow = async (params, client) => {
	const { authority, amount } = params;
	const { globalConfiguration } = await fetchRequiredAccounts(client);
	const phoenixMint = globalConfiguration.canonicalTokenMintKey;
	const payer = resolveFlowPayer(params);
	const [phoenixAta, createPhoenixAta, createUsdcAta, withdrawIx, emberWithdraw] = await Promise.all([
		getPhoenixTraderTokenAccountAddress(authority, phoenixMint),
		buildCreateAssociatedTokenAccountIdempotent({
			payer,
			owner: authority,
			mint: phoenixMint
		}),
		buildCreateAssociatedTokenAccountIdempotent({
			payer,
			owner: authority,
			mint: client.addresses.usdcMintAddress
		}),
		buildWithdrawFunds({
			authority,
			amount
		}, client),
		buildEmberWithdraw({
			authority,
			amount
		}, client)
	]);
	const approve = buildSplTokenApprove({
		owner: authority,
		tokenAccount: phoenixAta,
		delegate: client.addresses.emberStateAddress,
		amount
	});
	return {
		instructions: [
			createPhoenixAta,
			approve,
			createUsdcAta,
			withdrawIx,
			emberWithdraw
		],
		named: {
			createPhoenixAta,
			approveToken: approve,
			createUsdcAta,
			withdrawFunds: withdrawIx,
			emberWithdraw
		}
	};
};
const resolveMarketMetadata = async (marketSymbol, globalConfiguration, client) => {
	const cached = await getMarketMetadataForSymbol(marketSymbol, client).catch(() => null);
	if (cached) {
		const snapshot = client.exchange?.snapshot();
		return {
			assetId: Number(cached.assetId),
			marketAccount: cached.marketAddress,
			availableSymbols: snapshot?.markets.map((market) => market.symbol) ?? []
		};
	}
	const perpAssetMap = await fetchPerpAssetMap({
		client,
		address: globalConfiguration.perpAssetMapKey
	});
	let assetId;
	let marketAccount;
	for (const { key, value } of perpAssetMap.metadata.entries) {
		if (key.toUpperCase() !== marketSymbol.toUpperCase()) continue;
		assetId = Number(value.staticMarketParams.assetId);
		marketAccount = value.staticMarketParams.marketAccount;
		break;
	}
	if (assetId === void 0 || !marketAccount) throw new Error(`Market not found for symbol: ${marketSymbol}. Available symbols: ${Array.from(perpAssetMap.metadata.entries, ({ key }) => key).join(", ")}`);
	return {
		assetId,
		marketAccount,
		availableSymbols: Array.from(perpAssetMap.metadata.entries, ({ key }) => key)
	};
};
const resolveSubaccount = async (client, globalConfiguration, authority, marketSymbol, marginType, explicitSubaccountIndex, transferAmount, pdaIndex) => {
	if (marginType === MarginType.Cross && explicitSubaccountIndex === void 0) throw new Error("For cross margin orders, you must specify subaccountIndex. Use index 0 for the default cross margin account.");
	if (marginType === MarginType.Isolated && explicitSubaccountIndex === void 0 && transferAmount === void 0) throw new Error("transfer_amount is required for isolated accounts when subaccount_index is not specified. This ensures you have sufficient margin for your position.");
	const { assetId, marketAccount } = await resolveMarketMetadata(marketSymbol, globalConfiguration, client);
	if (explicitSubaccountIndex !== void 0) return {
		subaccountIndex: explicitSubaccountIndex,
		subaccountAddress: await getPhoenixTraderSubaccountAddress({
			authority,
			traderPdaIndex: pdaIndex,
			subaccountIndex: explicitSubaccountIndex,
			phoenixProgramAddress: client.addresses.phoenixProgramAddress
		}),
		assetId,
		marketAccount
	};
	const subaccountInfo = await fetchSubaccountForAsset(client, authority, pdaIndex, marginType, assetId);
	return {
		subaccountIndex: subaccountInfo.index,
		subaccountAddress: subaccountInfo.address,
		assetId,
		marketAccount
	};
};
const buildPlaceLimitOrderFlow = async (params, client) => {
	const { authority, positionAuthority, symbol: marketSymbol, side, priceInTicks, numBaseLots, marginType, transferAmount, subaccountIndex: explicitSubaccountIndex, pdaIndex = 0, isReduceOnly, isPostOnly, slide = false, skipTransferToParent = false } = params;
	const { globalConfiguration, arenaAddresses, globalTraderIndexAddresses } = await fetchRequiredAccounts(client);
	const { subaccountIndex, subaccountAddress, marketAccount } = await resolveSubaccount(client, globalConfiguration, authority, marketSymbol, marginType, explicitSubaccountIndex, transferAmount, pdaIndex);
	const instructions = [];
	const named = {};
	if (transferAmount !== void 0 && transferAmount > 0n) {
		const transferIx = await buildTransferCollateral({
			authority,
			positionAuthority,
			srcSubaccountIndex: 0,
			dstSubaccountIndex: subaccountIndex,
			traderPdaIndex: pdaIndex,
			amount: transferAmount
		}, client);
		instructions.push(transferIx);
		named.transferCollateral = transferIx;
	}
	const splineCollection = await getPhoenixSplineCollectionAddress(marketAccount, client.addresses.phoenixProgramAddress);
	const orderFlags = isReduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None;
	const placeOrderIx = isPostOnly ? buildPlacePostOnlyOrderIx({
		...clientPhoenixInstructionAddresses(client),
		trader: positionAuthority ?? authority,
		traderAccount: subaccountAddress,
		perpAssetMap: globalConfiguration.perpAssetMapKey,
		orderbook: marketAccount,
		splineCollection,
		activeTraderBuffer: arenaAddresses,
		globalTraderIndex: globalTraderIndexAddresses,
		orderPacket: {
			side,
			priceInTicks,
			numBaseLots,
			clientOrderId: 0n,
			slide,
			lastValidSlot: null,
			orderFlags,
			cancelExisting: false
		}
	}) : buildPlaceLimitOrderIx({
		...clientPhoenixInstructionAddresses(client),
		trader: positionAuthority ?? authority,
		traderAccount: subaccountAddress,
		perpAssetMap: globalConfiguration.perpAssetMapKey,
		orderbook: marketAccount,
		splineCollection,
		activeTraderBuffer: arenaAddresses,
		globalTraderIndex: globalTraderIndexAddresses,
		orderPacket: {
			side,
			priceInTicks,
			numBaseLots,
			selfTradeBehavior: SelfTradeBehavior.CancelProvide,
			matchLimit: null,
			clientOrderId: 0n,
			lastValidSlot: null,
			orderFlags,
			cancelExisting: false
		}
	});
	const maybeWrappedIx = isFlightClient(client) ? await client.tryWrapFlightInstruction(placeOrderIx, authority) : placeOrderIx;
	instructions.push(maybeWrappedIx);
	named.placeLimitOrder = maybeWrappedIx;
	if (!skipTransferToParent && subaccountIndex > 0) {
		const transferToParentIx = await buildTransferCollateralChildToParent({
			authority,
			positionAuthority,
			traderPdaIndex: pdaIndex,
			childSubaccountIndex: subaccountIndex
		}, client);
		instructions.push(transferToParentIx);
		named.transferCollateralChildToParent = transferToParentIx;
	}
	return {
		instructions,
		named,
		subaccountIndex
	};
};
const buildPlaceMarketOrderFlow = async (params, client) => {
	const { authority, positionAuthority, symbol: marketSymbol, side, numBaseLots, marginType, transferAmount, subaccountIndex: explicitSubaccountIndex, pdaIndex = 0, isReduceOnly, priceInTicksLimit, minBaseLotsToFill, minQuoteLotsToFill, skipTransferToParent = false } = params;
	validatePlaceMarketOrderFlowMinimums({
		numBaseLots,
		minBaseLotsToFill,
		minQuoteLotsToFill
	});
	const { globalConfiguration, arenaAddresses, globalTraderIndexAddresses } = await fetchRequiredAccounts(client);
	const { subaccountIndex, subaccountAddress, marketAccount } = await resolveSubaccount(client, globalConfiguration, authority, marketSymbol, marginType, explicitSubaccountIndex, transferAmount, pdaIndex);
	const instructions = [];
	const named = {};
	if (transferAmount !== void 0 && transferAmount > 0n) {
		const transferIx = await buildTransferCollateral({
			authority,
			positionAuthority,
			srcSubaccountIndex: 0,
			dstSubaccountIndex: subaccountIndex,
			traderPdaIndex: pdaIndex,
			amount: transferAmount
		}, client);
		instructions.push(transferIx);
		named.transferCollateral = transferIx;
	}
	const splineCollection = await getPhoenixSplineCollectionAddress(marketAccount, client.addresses.phoenixProgramAddress);
	let resolvedPriceInTicks = priceInTicksLimit ?? null;
	if (resolvedPriceInTicks === null) {
		const marketView = await client.markets.getMarket(marketSymbol);
		const mid = marketView.market.l2Orderbook.mid;
		if (mid === void 0 || mid === null) throw new Error(`No mid price available for ${marketSymbol}; cannot compute market order limit`);
		const limitPriceUsd = side === Side.Bid ? mid * (1 + DEFAULT_MARKET_ORDER_SLIPPAGE) : mid * (1 - DEFAULT_MARKET_ORDER_SLIPPAGE);
		const { tickSizeInQuoteLotsPerBaseLot: tickSize, baseLotsDecimals } = marketView.market.units;
		const priceTicks = limitPriceUsd * 1e6 / (tickSize * Math.pow(10, baseLotsDecimals));
		resolvedPriceInTicks = ticks(BigInt(Math.floor(priceTicks)));
	}
	const placeOrderIx = buildPlaceMarketOrderIx({
		...clientPhoenixInstructionAddresses(client),
		trader: positionAuthority ?? authority,
		traderAccount: subaccountAddress,
		perpAssetMap: globalConfiguration.perpAssetMapKey,
		orderbook: marketAccount,
		splineCollection,
		activeTraderBuffer: arenaAddresses,
		globalTraderIndex: globalTraderIndexAddresses,
		orderPacket: {
			side,
			priceInTicks: resolvedPriceInTicks,
			numBaseLots,
			numQuoteLots: null,
			minBaseLotsToFill: minBaseLotsToFill ?? numBaseLots,
			minQuoteLotsToFill: minQuoteLotsToFill ?? quoteLots(1),
			selfTradeBehavior: SelfTradeBehavior.Abort,
			matchLimit: null,
			clientOrderId: 0n,
			lastValidSlot: null,
			orderFlags: isReduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None,
			cancelExisting: false
		}
	});
	const maybeWrappedIx = isFlightClient(client) ? await client.tryWrapFlightInstruction(placeOrderIx, authority) : placeOrderIx;
	instructions.push(maybeWrappedIx);
	named.placeMarketOrder = maybeWrappedIx;
	if (!skipTransferToParent && subaccountIndex > 0) {
		const transferToParentIx = await buildTransferCollateralChildToParent({
			authority,
			positionAuthority,
			traderPdaIndex: pdaIndex,
			childSubaccountIndex: subaccountIndex
		}, client);
		instructions.push(transferToParentIx);
		named.transferCollateralChildToParent = transferToParentIx;
	}
	return {
		instructions,
		named,
		subaccountIndex
	};
};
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
const buildPlaceMultiLimitOrderFlow = async (params, client) => {
	const { authority, positionAuthority, symbol: marketSymbol, side, levels, marginType, transferAmount, subaccountIndex: explicitSubaccountIndex, pdaIndex = 0, slide = false, clientOrderId = null, maxOrdersPerTx, skipTransferToParent = false } = params;
	const placeableLevels = levels.filter((level) => level.sizeBaseLots > 0);
	if (placeableLevels.length === 0) throw new Error("Scale order has no levels with positive size");
	if (placeableLevels.length > MAX_SCALE_ORDERS) throw new Error(`Scale order side may have at most ${MAX_SCALE_ORDERS} orders; got ${placeableLevels.length}`);
	const { globalConfiguration, arenaAddresses, globalTraderIndexAddresses } = await fetchRequiredAccounts(client);
	const isIsolated = marginType === MarginType.Isolated;
	let subaccountIndex;
	let subaccountAddress;
	let marketAccount;
	let needsRegistration = false;
	if (isIsolated && explicitSubaccountIndex === void 0) {
		if (transferAmount === void 0 || transferAmount <= 0n) throw new Error("transfer_amount is required (and must be > 0) for isolated scale orders when subaccount_index is not specified. It funds the isolated child subaccount.");
		const metadata = await resolveMarketMetadata(marketSymbol, globalConfiguration, client);
		marketAccount = metadata.marketAccount;
		const allocation = await allocateIsolatedSubaccount(client, authority, pdaIndex, metadata.assetId);
		subaccountIndex = allocation.index;
		subaccountAddress = allocation.address;
		needsRegistration = allocation.needsRegistration;
	} else {
		const resolved = await resolveSubaccount(client, globalConfiguration, authority, marketSymbol, marginType, explicitSubaccountIndex, transferAmount, pdaIndex);
		subaccountIndex = resolved.subaccountIndex;
		subaccountAddress = resolved.subaccountAddress;
		marketAccount = resolved.marketAccount;
	}
	const splineCollection = await getPhoenixSplineCollectionAddress(marketAccount, client.addresses.phoenixProgramAddress);
	const registerIx = isIsolated && needsRegistration ? await buildRegisterTrader({
		authority,
		marginType: MarginType.Isolated,
		traderPdaIndex: pdaIndex,
		traderSubaccountIndex: subaccountIndex,
		feePayer: resolveFlowPayer(params),
		sponsorshipToken: ""
	}, client) : void 0;
	const syncIx = isIsolated ? await buildSyncParentToChild({
		traderWallet: authority,
		traderPdaIndex: pdaIndex,
		traderSubaccountIndex: subaccountIndex
	}, client) : void 0;
	const transferIx = transferAmount !== void 0 && transferAmount > 0n ? await buildTransferCollateral({
		authority,
		positionAuthority,
		srcSubaccountIndex: 0,
		dstSubaccountIndex: subaccountIndex,
		traderPdaIndex: pdaIndex,
		amount: transferAmount
	}, client) : void 0;
	const sweepIx = !skipTransferToParent && subaccountIndex > 0 ? await buildTransferCollateralChildToParent({
		authority,
		positionAuthority,
		traderPdaIndex: pdaIndex,
		childSubaccountIndex: subaccountIndex
	}, client) : void 0;
	const chunks = chunkScaleLevelsForTx(placeableLevels, { maxOrdersPerTx });
	const batches = [];
	for (let i = 0; i < chunks.length; i++) {
		const multipleOrderPacket = scaleLevelsToMultipleOrderPacket(chunks[i], side, {
			slide,
			clientOrderId
		});
		const placeIx = buildPlaceMultiLimitOrderIx({
			...clientPhoenixInstructionAddresses(client),
			trader: positionAuthority ?? authority,
			traderAccount: subaccountAddress,
			perpAssetMap: globalConfiguration.perpAssetMapKey,
			orderbook: marketAccount,
			splineCollection,
			activeTraderBuffer: arenaAddresses,
			globalTraderIndex: globalTraderIndexAddresses,
			multipleOrderPacket
		});
		const placeMultiLimitOrder = isFlightClient(client) ? await client.tryWrapFlightInstruction(placeIx, authority) : placeIx;
		const instructions = [];
		const named = { placeMultiLimitOrder };
		if (i === 0) {
			if (registerIx !== void 0) {
				instructions.push(registerIx);
				named.registerTrader = registerIx;
			}
			if (syncIx !== void 0) {
				instructions.push(syncIx);
				named.syncParentToChild = syncIx;
			}
			if (transferIx !== void 0) {
				instructions.push(transferIx);
				named.transferCollateral = transferIx;
			}
		}
		instructions.push(placeMultiLimitOrder);
		if (i === chunks.length - 1 && sweepIx !== void 0) {
			instructions.push(sweepIx);
			named.transferCollateralChildToParent = sweepIx;
		}
		batches.push({
			instructions,
			named
		});
	}
	return {
		batches,
		subaccountIndex
	};
};
const buildGrantEscrowPermissionFlow = async (params, client) => {
	const permissionPda = await getPhoenixPermissionAddress(params.permissionAuthority, params.delegatedKey, client.addresses.phoenixProgramAddress);
	const instructions = [];
	let createPermission;
	let currentPermission = 0n;
	if (!await client.accountExists(permissionPda)) {
		createPermission = buildCreatePermissionIx({
			...clientPhoenixInstructionAddresses(client),
			payer: params.payer ?? params.permissionAuthority,
			permissionAuthority: params.permissionAuthority,
			delegatedKey: params.delegatedKey,
			permissionPda
		});
		instructions.push(createPermission);
	} else currentPermission = (await fetchPermission({
		client,
		address: permissionPda
	})).permission;
	const setPermission = buildSetPermissionIx({
		...clientPhoenixInstructionAddresses(client),
		permissionAuthority: params.permissionAuthority,
		delegatedKey: params.delegatedKey,
		permissionPda,
		permission: currentPermission | ALLOW_ESCROW_REQUEST_PERMISSION,
		expiresAtTimestamp: params.expiresAtTimestamp ?? null,
		allowedSignerActions: params.allowedSignerActions ?? null
	});
	instructions.push(setPermission);
	return {
		instructions,
		named: {
			createPermission,
			setPermission
		},
		permissionPda
	};
};
const buildRevokeEscrowPermissionFlow = async (params, client) => {
	const permissionPda = await getPhoenixPermissionAddress(params.permissionAuthority, params.delegatedKey, client.addresses.phoenixProgramAddress);
	const current = await fetchPermission({
		client,
		address: permissionPda
	});
	const setPermission = buildSetPermissionIx({
		...clientPhoenixInstructionAddresses(client),
		permissionAuthority: params.permissionAuthority,
		delegatedKey: params.delegatedKey,
		permissionPda,
		permission: current.permission & ~ALLOW_ESCROW_REQUEST_PERMISSION,
		expiresAtTimestamp: current.expiresAtTimestamp < 0n ? null : current.expiresAtTimestamp,
		allowedSignerActions: current.allowedSignerActions < 0n ? null : current.allowedSignerActions
	});
	return {
		instructions: [setPermission],
		named: { setPermission },
		permissionPda
	};
};

//#endregion
export { ACCOUNT_DISCRIMINANTS, ACTIVATE_REFERRAL_TX_STATUSES, ALL_TRADER_PREFERENCE_KINDS, AccountFetchers, AckBeforeTimestampBodySchema, AckNotificationItemSchema, AckNotificationsBodySchema, ActivateInviteRequestSchema, ActivateInviteResponseSchema, ActivateReferralRequestSchema, ActivateReferralTxRequestSchema, ActivateReferralTxResponseSchema, ActiveTraderViewSchema, AllMidsMsgSchema, AllMidsUpdateSchema, ApiCandleSchema, ApiInstructionAccountMetaSchema, ApiInstructionResponseSchema, AuthBackoffManager, AuthChallengeResponseSchema, AuthResponseSchema, AuthSessionManager, AuthoritySetSchema, BuildRegisterIxsRequestSchema, BuildRegisterIxsResponseSchema, CancelStopLossOrderExecutionDirectionSchema, CancelStopLossOrderRequestSchema, CandleMsgSchema, CandleUpdateSchema, CheckWalletResponseSchema, CollateralEventSchema, CollateralHistoryResponseSchema, CommodityMarketCalendarResponseSchema, CommodityMarketCalendarViewSchema, CommodityMarketDayScheduleSchema, CommodityMarketHoursRangeSchema, CommodityMarketStateViewSchema, ConditionalTriggerRequestSchema, DEFAULT_MARKET_ORDER_SLIPPAGE, DEFAULT_MAX_ORDERS_PER_TX, DEFAULT_MIN_BASE_LOTS_PER_ORDER, DEFAULT_PHOENIX_API_URL, DISCRIMINANTS, Direction, EMBER_DISCRIMINANTS, EMBER_PROGRAM_ADDRESS, EscrowActionViewSchema, ExchangeCacheSequenceError, ExchangeConfigSchema, ExchangeDeltaMsgSchema, ExchangeDeltaOpSchema, ExchangeEncodedSnapshotMsgSchema, ExchangeKeysSchema, ExchangeLeverageTierSchema, ExchangeMarketConfigSchema, ExchangeMarketParameterUpdateSchema, ExchangeMarketSnapshotSchema, ExchangeMsgSchema, ExchangeRiskFactorsSchema, ExchangeSnapshotEncodingSchema, ExchangeSnapshotMsgSchema, ExchangeSnapshotViewSchema, ExchangeStateSnapshotSchema, ExchangeStatusMsgSchema, ExchangeStatusViewSchema, ExchangeWireMsgSchema, ExchangeWsCommodityMetadataSchema, ExchangeWsFeeConfigSchema, ExchangeWsFundingConfigSchema, ExchangeWsLeverageTierSchema, ExchangeWsMarkPriceParametersSchema, ExchangeWsMarketPriceBandSchema, FLAME_PROGRAM_ADDRESS, FillDataSchema, FillRecordSchema, FillUpdateSchema, FillsMsgSchema, FillsResponseSchema, FundingHourlyEventSchema, FundingHourlyHistoryResponseSchema, FundingOverviewPointSchema, FundingOverviewResponseSchema, FundingOverviewSeriesSchema, FundingRateHistoryResponseSchema, FundingRateMsgSchema, FundingRatePointSchema, FundingRateUpdateSchema, GetNotificationsQuerySchema, GetNotificationsResponseSchema, GlobalFeeViewSchema, HAWKEYE_BBO_HAS_ASK, HAWKEYE_BBO_HAS_BID, HAWKEYE_DISCRIMINANTS, HAWKEYE_FUNDING_HAS_ACCUMULATED, HAWKEYE_FUNDING_HAS_UNSETTLED, HAWKEYE_PROGRAM_ADDRESS, HAWKEYE_RETURN_LABELS, HAWKEYE_RETURN_VERSION, HAWKEYE_SIMULATION_COMPUTE_UNIT_LIMIT, HAWKEYE_SIMULATION_FEE_PAYER, HAWKEYE_VIEW_INSTRUCTIONS, JsonWebKeySetSchema, L2BookMsgSchema, L2BookUpdateSchema, L2OrderbookSchema, LatestMarketStatsResponseSchema, LatestMarketsStatsResponseSchema, LeverageTierSchema, LimitOrderSchema, LocalStorageAuthSessionStorage, MAX_SCALE_BIAS, MAX_SCALE_ORDERS, MAX_SPLINE_REGIONS, MAX_SUBACCOUNTS, MIN_SCALE_BIAS, MIN_SCALE_ORDERS, MarginMarketParamsStore, MarginType, MarkPriceMsgSchema, MarketCalendarDayScheduleSchema, MarketCalendarHoursRangeSchema, MarketCalendarKindSchema, MarketCalendarListResponseSchema, MarketCalendarRecordSchema, MarketCalendarResponseSchema, MarketCalendarSchema, MarketCalendarStateViewSchema, MarketCalendarSummarySchema, MarketCalendarViewSchema, MarketFeesSchema, MarketFillRecordSchema, MarketFillsResponseSchema, MarketMsgSchema, MarketPositionSnapshotSchema, MarketPublicMetadataSchema, MarketResponseSchema, MarketStatsHistoryResponseSchema, MarketStatsMsgSchema, MarketStatsPointSchema, MarketStatsSnapshotSchema, MarketStatsUpdateSchema, MarketSummarySchema, MarketUnitsSchema, MarketUpdateSchema, MarketViewSchema, MarketsResponseSchema, MemoryAuthSessionStorage, NextCommodityMarketTransitionSchema, NextMarketCalendarTransitionSchema, NotificationItemSchema, NotificationMsgSchema, OrderDetailsResponseSchema, OrderFlags, OrderHistoryItemSchema, OrderHistoryResponseSchema, OrderHistoryV2ResponseSchema, OrderStatus, OrderbookLevelSchema, OrderbookMsgSchema, OrderbookQueryParamsSchema, OrderbookResponseSchema, OrderbookSnapshotUpdateSchema, OrderbookUpdateSchema, OrderbookViewSchema, PHOENIX_GLOBAL_CONFIGURATION_ADDRESS, PHOENIX_LOG_AUTHORITY_ADDRESS, PHOENIX_PROGRAM_ADDRESS, PendingEscrowRequestViewSchema, PhoenixAuthClient, PhoenixAuthError, PhoenixHttpClient, PhoenixHttpError, PlaceAttachedConditionalOrderRequestSchema, PlaceIsolatedLimitOrderRequestSchema, PlaceIsolatedLimitOrderWithConditionalsRequestSchema, PlaceIsolatedMarketOrderRequestSchema, PlacePositionConditionalOrderRequestSchema, PlaceStopLossOrderRequestSchema, PnlDataPointSchema, PortfolioValueDataPointSchema, PositionSchema, PriceDataSchema, PriceHistoryResponseSchema, PricePointSchema, PrivyWalletChallengeResponseSchema, ReferralActivationPermissionResponseSchema, RegisterIxAccountMetaSchema, RegisterIxInstructionSchema, RiskFactorsSchema, RiskState, RiskTier, SPL_ATA_PROGRAM_ADDRESS, SPL_TOKEN_PROGRAM_ADDRESS, SYSTEM_PROGRAM_ADDRESS, SelfTradeBehavior, SendRegisterIxsRequestSchema, SendRegisterIxsResponseSchema, Side, SplineRegionSchema, SplineSchema, SplinesViewSchema, StopLossOrderKind, TP_SL_MAX_SLIPPAGE_BPS, TRADER_MANAGEMENT_PERMISSION, TRADER_ONBOARDING_PERMISSION, TRADER_PREFERENCE_DISABLE_COLLATERAL_SWEEP, TRADER_PREFERENCE_VALID_MASK, TokenAccountState, TokenAmountSchema, TpSlOrderConfigSchema, TradeHistoryV2ItemSchema, TradeHistoryV2ResponseSchema, TraderCapabilitiesMetadataSchema, TraderCapabilitiesSchema, TraderCapabilityDescriptorSchema, TraderFundingHistoryResponseSchema, TraderMarketPnLPointSchema, TraderMarketPnLSeriesSchema, TraderPreferenceKind, TraderStateResponseSchema, TraderStateServerMessageSchema, TraderStateServerMessageToUpdateSchema, TraderStateSnapshotResponseSchema, TraderStateUpdateSchema, TraderViewSchema, TradingCandlesQuerySchema, USDC_MINT_ADDRESS, UserLiquidationHistoryPointSchema, UserLiquidationHistoryResponseSchema, ValidateInviteRequestSchema, ValidateInviteResponseSchema, WalletNonceResponseSchema, WalletTransactionChallengeResponseSchema, advanceCounter, aggregateLimitOrderStateFromOrders, api_exports as api, auth_exports as auth, baseLots, baseLotsPerTick, baseUnitsToBaseLotsWithMarketParams, buildAcceptEscrowRequestIx, buildActivateReferralTxRequest, buildCancelAll, buildCancelAllIx, buildCancelAllIxResolved, buildCancelConditionalOrder, buildCancelConditionalOrderIx, buildCancelEscrowRequestIx, buildCancelOrdersById, buildCancelOrdersByIdIx, buildCancelOrdersByIdIxResolved, buildCancelStopLoss, buildCancelStopLossIx, buildCancelStopLossIxResolved, buildCancelUpTo, buildCancelUpToIx, buildCancelUpToIxResolved, buildCreateAssociatedTokenAccountIdempotent, buildCreateAssociatedTokenAccountIdempotentSync, buildCreateConditionalOrdersAccount, buildCreateConditionalOrdersAccountIx, buildCreateEscrowAccountIx, buildCreateEscrowRequest, buildCreateEscrowRequestIx, buildCreateEscrowRequestIxResolved, buildCreatePermissionIx, buildDeactivateSplineIx, buildDelegateTrader, buildDelegateTraderIx, buildDelegateTraderIxResolved, buildDepositFlow, buildDepositFunds, buildDepositFundsIx, buildDepositFundsIxResolved, buildDepositIxsResolved, buildEmberDeposit, buildEmberDepositIx, buildEmberDepositIxResolved, buildEmberWithdraw, buildEmberWithdrawIx, buildEmberWithdrawIxResolved, buildFlameDepositFundingFlow, buildGrantEscrowPermissionFlow, buildHawkeyeViewBboIx, buildHawkeyeViewFundingIx, buildHawkeyeViewLiquidationPriceIx, buildHawkeyeViewMarginForAssetIx, buildHawkeyeViewMarginIx, buildLimitOrderMarginStateFromOrders, buildLimitOrderMarginStateFromOrdersAtMark, buildLimitOrderPacketFromMarketParams, buildMarginPositionStateFromSnapshot, buildMarketMarginInputsFromSnapshot, buildMarketOrderPacketFromMarketParams, buildMarketParamsBySymbol, buildMarketParamsBySymbol$1 as buildMarketParamsBySymbolFromParams, buildMarketParamsFromSummary, buildNormalizedMarketParamsBySymbol, buildOnboardTraderDelegated, buildOnboardTraderDelegatedIx, buildOnboardTraderDelegatedIxResolved, buildPlaceAttachedConditionalOrder, buildPlaceAttachedConditionalOrderIx, buildPlaceLimitOrder, buildPlaceLimitOrderFlow, buildPlaceLimitOrderIx, buildPlaceLimitOrderIxResolved, buildPlaceLimitOrderWithConditionals, buildPlaceLimitOrderWithConditionalsIx, buildPlaceMarketOrder, buildPlaceMarketOrderDelegated, buildPlaceMarketOrderDelegatedIx, buildPlaceMarketOrderDelegatedIxResolved, buildPlaceMarketOrderFlow, buildPlaceMarketOrderIx, buildPlaceMarketOrderIxResolved, buildPlaceMultiLimitOrderFlow, buildPlaceMultiLimitOrderIx, buildPlaceMultiLimitOrderIxResolved, buildPlacePositionConditionalOrder, buildPlacePositionConditionalOrderIx, buildPlacePostOnlyOrder, buildPlacePostOnlyOrderIx, buildPlacePostOnlyOrderIxResolved, buildPlaceStopLoss, buildPlaceStopLossIx, buildPlaceStopLossIxResolved, buildReferralActivationTransaction, buildRegisterSplineIx, buildRegisterTrader, buildRegisterTraderIx, buildRegisterTraderIxResolved, buildRevokeEscrowPermissionFlow, buildSetComputeUnitLimitIx, buildSetPermissionDelegatedIx, buildSetPermissionIx, buildSplTokenApprove, buildSplTokenTransfer, buildSubaccountMarginInputsFromSnapshot, buildSyncParentToChild, buildSyncParentToChildIx, buildSyncParentToChildIxResolved, buildTakeProfitStopLossTriggerOrders, buildTraderMarginInputsFromSnapshot, buildTraderStateSubscriptionKey, buildTransferCollateral, buildTransferCollateralChildToParent, buildTransferCollateralChildToParentIx, buildTransferCollateralChildToParentIxResolved, buildTransferCollateralIx, buildTransferCollateralIxResolved, buildTriggerOrderParams, buildUncrossCrank, buildUncrossCrankIx, buildUncrossCrankIxResolved, buildUpdateSplineParametersWithOrderingIx, buildUpdateSplinePositionLimitsConfigIx, buildUpdateSplinePriceIx, buildUpdateSplinePriceWithOrderingIx, buildUpdateTraderStateIx, buildWithdrawFlow, buildWithdrawFunds, buildWithdrawFundsIx, buildWithdrawFundsIxResolved, buildWithdrawIxsResolved, calculateLiquidationPriceUsd, cancelAllOrders, cancelOrdersById, cancelUpToOrders, chunkScaleLevelsForTx, clampScaleBias, clampScaleOrderCount, clientPhoenixInstructionAddresses, computeMarketLiquidationPriceFromMargin, computeMarketProjectedLiquidationFromMargin, computeProjectedLiquidation, computeScaleOrderLevels, computeSubaccountLiquidationPricesFromInputs, computeSubaccountLiquidationPricesFromMargin, computeSubaccountMargin, computeSubaccountMarginFromInputs, computeSubaccountProjectedLiquidationFromMargin, computeTraderLiquidationPricesFromInputs, computeTraderLiquidationPricesFromMargin, computeTraderMargin, computeTraderMarginFromInputs, createAccountFetcher, createAccountFetcherWithDefault, createAllMidsAdapter, createCandlesAdapter, createEscrowRequest, createExchangeAdapter, createExchangeStatusAdapter, createFillsAdapter, createFundingRateAdapter, createL2BookAdapter, createMarginCalculator, createMarkPriceAdapter, createMarketAdapter, createMarketStatsAdapter, createNotificationsAdapter, createOrderbookAdapter, createPhoenixClient, createPhoenixExchangeCache, createPhoenixExchangeCacheStore, createPhoenixExchangeMarketSelection, createPhoenixExchangeMetadata, createPhoenixIxClient, createPhoenixMarketData, createPhoenixMarketDataSelection, createPhoenixOrderbookManager, createPhoenixPdaClient, createPhoenixRpcClient, createPhoenixTraderStateManager, createPhoenixWsClient, createPhoenixWsFacade, createProjectedLiquidationCalculator, createServiceAccountAuthSigner, createTraderStateAdapter, createTraderStateStore, createWsClient, debugAuth, decodeConditionalOrderCollection, decodeGlobalConfiguration, decodeHawkeyeReturnData, decodeMint, decodeOrderbook, decodeOrderbookHeader, decodePermission, decodePerpAssetMap, decodeSplineCollection, decodeStopLosses, decodeTokenAccount, decodeTrader, decodeTraderPreferenceFlags, decodeWithdrawQueueHeader, del, depositFunds, deriveFlameDepositAddress, deriveFlameDepositAddresses, deriveFlameProxyAuthorityAddress, deriveTraderAddresses, encodeHawkeyeSimulationTransaction, encodeTraderPreferences, executionPriceFromSlippageBps, fetchConditionalOrderCollection, fetchGlobalConfiguration, fetchMint, fetchOrderbookHeader, fetchPermission, fetchPerpAssetMap, fetchRequiredAccounts, fetchSplineCollection, fetchStopLosses, fetchSubaccountForAsset, fetchTokenAccount, fetchTrader, fetchWithdrawQueueHeader, flight_exports as flight, fromSnapshot, generateAccountMeta, generateArenaAccounts, generatePadding, generateReadonlyAccount, generateReadonlySignerAccount, generateWritableAccount, generateWritableSignerAccount, get, getAcceptEscrowRequestCodec, getAcceptEscrowRequestDecoder, getAcceptEscrowRequestEncoder, getActiveTraderBufferAddresses, getArenaAddresses, getBaseLotsCodec, getBaseLotsDecoder, getBaseLotsEncoder, getBaseLotsPerTickCodec, getBaseLotsPerTickDecoder, getBaseLotsPerTickEncoder, getCancelAllCodec, getCancelAllDecoder, getCancelAllEncoder, getCancelConditionalOrderCodec, getCancelConditionalOrderDecoder, getCancelConditionalOrderEncoder, getCancelConditionalOrderParamsDecoder, getCancelConditionalOrderParamsEncoder, getCancelEscrowRequestCodec, getCancelEscrowRequestDecoder, getCancelEscrowRequestEncoder, getCancelIdCodec, getCancelIdDecoder, getCancelIdEncoder, getCancelOrdersByIdCodec, getCancelOrdersByIdDecoder, getCancelOrdersByIdEncoder, getCancelStopLossCodec, getCancelStopLossDecoder, getCancelStopLossEncoder, getCancelUpToCodec, getCancelUpToDecoder, getCancelUpToEncoder, getCancelUpToInstructionCodec, getCancelUpToInstructionDecoder, getCancelUpToInstructionEncoder, getClientTraderAddresses, getCondensedOrderDecoder, getCondensedOrderEncoder, getConditionalOrderCollectionDecoder, getConditionalOrderPacketCodec, getConditionalOrderPacketDecoder, getConditionalOrderPacketEncoder, getCreateConditionalOrdersAccountCodec, getCreateConditionalOrdersAccountDecoder, getCreateConditionalOrdersAccountEncoder, getCreateEscrowAccountCodec, getCreateEscrowAccountDecoder, getCreateEscrowAccountEncoder, getCreateEscrowRequestCodec, getCreateEscrowRequestDecoder, getCreateEscrowRequestEncoder, getCreateEscrowRequestParamsCodec, getCreateEscrowRequestParamsDecoder, getCreateEscrowRequestParamsEncoder, getCreatePermissionEncoder, getDelegateTraderCodec, getDelegateTraderDecoder, getDelegateTraderEncoder, getDepositFundsCodec, getDepositFundsDecoder, getDepositFundsEncoder, getDirectionCodec, getDirectionDecoder, getDirectionEncoder, getEmberDepositCodec, getEmberDepositDecoder, getEmberDepositEncoder, getEmberStateAddress, getEmberVaultAddress, getEmberWithdrawCodec, getEmberWithdrawDecoder, getEmberWithdrawEncoder, getFIFOOrderIdCodec, getFIFOOrderIdDecoder, getFIFOOrderIdEncoder, getFixedLengthArrayCodec, getGlobalConfigurationDecoder, getGlobalTraderIndexAddresses, getImmediateOrCancelOrderPacketDecoder, getImmediateOrCancelOrderPacketEncoder, getLimitOrderPacketDecoder, getLimitOrderPacketEncoder, getMarketAddressForSymbol, getMarketMetadataForSymbol, getMintCodec, getMintDecoder, getMintEncoder, getMultipleOrderPacketDecoder, getMultipleOrderPacketEncoder, getOnboardTraderDelegatedCodec, getOnboardTraderDelegatedDecoder, getOnboardTraderDelegatedEncoder, getOptionToNullDecoder, getOptionToNullEncoder, getOrFetchCached, getOrderFlagsDecoder, getOrderFlagsEncoder, getOrderbookDecoder, getOrderbookHeaderDecoder, getPermissionDecoder, getPerpAssetMapDecoder, getPhoenixConditionalOrdersAddress, getPhoenixEscrowAddress, getPhoenixGlobalConfigurationAddress, getPhoenixGlobalVaultAddress, getPhoenixInstructionAddresses, getPhoenixLogAuthorityAddress, getPhoenixPermissionAddress, getPhoenixProgramAddress, getPhoenixSplineCollectionAddress, getPhoenixStopLossAddress, getPhoenixTraderSubaccountAddress, getPhoenixTraderTokenAccountAddress, getPlaceAttachedConditionalOrderCodec, getPlaceAttachedConditionalOrderDecoder, getPlaceAttachedConditionalOrderEncoder, getPlaceAttachedConditionalOrderParamsCodec, getPlaceAttachedConditionalOrderParamsDecoder, getPlaceAttachedConditionalOrderParamsEncoder, getPlaceLimitOrderCodec, getPlaceLimitOrderDecoder, getPlaceLimitOrderEncoder, getPlaceLimitOrderWithConditionalsCodec, getPlaceLimitOrderWithConditionalsDecoder, getPlaceLimitOrderWithConditionalsEncoder, getPlaceLimitOrderWithConditionalsParamsCodec, getPlaceLimitOrderWithConditionalsParamsDecoder, getPlaceLimitOrderWithConditionalsParamsEncoder, getPlaceMarketOrderCodec, getPlaceMarketOrderDecoder, getPlaceMarketOrderDelegatedCodec, getPlaceMarketOrderDelegatedDecoder, getPlaceMarketOrderDelegatedEncoder, getPlaceMarketOrderEncoder, getPlaceMultiLimitOrderCodec, getPlaceMultiLimitOrderDecoder, getPlaceMultiLimitOrderEncoder, getPlacePositionConditionalOrderCodec, getPlacePositionConditionalOrderDecoder, getPlacePositionConditionalOrderEncoder, getPlacePositionConditionalOrderParamsCodec, getPlacePositionConditionalOrderParamsDecoder, getPlacePositionConditionalOrderParamsEncoder, getPlacePostOnlyOrderCodec, getPlacePostOnlyOrderDecoder, getPlacePostOnlyOrderEncoder, getPlaceStopLossCodec, getPlaceStopLossDataDecoder, getPlaceStopLossDataEncoder, getPlaceStopLossDecoder, getPlaceStopLossEncoder, getPostOnlyOrderPacketDecoder, getPostOnlyOrderPacketEncoder, getQuoteLotsCodec, getQuoteLotsDecoder, getQuoteLotsEncoder, getReferralActivationTraderState, getRegisterTraderInstructionCodec, getRegisterTraderInstructionDecoder, getRegisterTraderInstructionEncoder, getRegisterTraderParamsCodec, getRegisterTraderParamsDecoder, getRegisterTraderParamsEncoder, getSelfTradeBehaviorDecoder, getSelfTradeBehaviorEncoder, getSetPermissionDelegatedInstructionCodec, getSetPermissionDelegatedInstructionDecoder, getSetPermissionDelegatedInstructionEncoder, getSetPermissionInstructionCodec, getSetPermissionInstructionDecoder, getSetPermissionInstructionEncoder, getSetPermissionParamsCodec, getSetPermissionParamsDecoder, getSetPermissionParamsEncoder, getSideDecoder, getSideEncoder, getSignedBaseLotsCodec, getSignedBaseLotsDecoder, getSignedBaseLotsEncoder, getSignedQuoteLotsCodec, getSignedQuoteLotsDecoder, getSignedQuoteLotsEncoder, getSplineCollectionDecoder, getStopLossOrderKindCodec, getStopLossOrderKindDecoder, getStopLossOrderKindEncoder, getStopLossesDecoder, getSymbolCodec, getSymbolDecoder, getSymbolEncoder, getSyncParentToChildCodec, getSyncParentToChildDecoder, getSyncParentToChildEncoder, getTicksCodec, getTicksDecoder, getTicksEncoder, getTokenAccountCodec, getTokenAccountDecoder, getTokenAccountEncoder, getTraderAddresses, getTraderDecoder, getTransferCollateralChildToParentCodec, getTransferCollateralChildToParentDecoder, getTransferCollateralChildToParentEncoder, getTransferCollateralCodec, getTransferCollateralDecoder, getTransferCollateralEncoder, getTriggerOrderParamsCodec, getTriggerOrderParamsDecoder, getTriggerOrderParamsEncoder, getUncrossCrankCodec, getUncrossCrankDecoder, getUncrossCrankEncoder, getUncrossCrankInstructionCodec, getUncrossCrankInstructionDecoder, getUncrossCrankInstructionEncoder, getWithdrawFundsCodec, getWithdrawFundsDecoder, getWithdrawFundsEncoder, getWithdrawQueueHeaderDecoder, hasReferralActivationCapabilities, invalidateCacheKey, isAccessExpired, isAccessExpiringWithin, isAuthDebugEnabled, isExternalSessionControl, isRefreshExpired, loadServiceAccountCredentialFromEnv, loadServiceAccountCredentialFromPath, loginWithServiceAccountCredential, loginWithServiceAccountFromEnv, loginWithServiceAccountSigner, normalizeActions, normalizeMarketParams, normalizeTriggerOrderParams, patch, phoenixInstructionAddresses, placeLimitOrder, placeMarketOrder, placeMarketOrderDelegated, placePostOnlyOrder, post, previewScaleOrder, priceUsdToTicks, priceUsdToTicksWithMarketParams, projectExchangeMarket, projectPhoenixExchangeMarketState, projectPhoenixMarket, projectPhoenixMarketDataSelectionState, projectPhoenixMarketsBySymbol, put, quoteLots, referralActivationExchangeAccountsFromSnapshot, registerSubscription, registerSubscriptions, registerTrader, resetFromAuthResponse, resolvePhoenixEnv, resolvePhoenixInstructionAddresses, scaleLevelsToMultipleOrderPacket, selectExchangeMarket, selectExchangeMarketMetadata, selectExchangeMarketStatus, selectMarketDataRow, selectPhoenixExchangeMarket, selectPhoenixExchangeMarketChange, selectPhoenixExchangeMarketMetadata, selectPhoenixExchangeMarketState, selectPhoenixExchangeMarketStatus, selectPhoenixMarkPrice, selectPhoenixMarketDataRow, selectPhoenixMidPrice, send, serializeReferralActivationSignedTransaction, sha2_const, side, signedBaseLots, signedQuoteLots, simulateMarginFromInputs, simulateMarginScenariosFromInputs, simulatePositionFillFromInputs, symbol, ticks, ticksToUsdWithMarketParams, toMaxPositions, toSnapshot, toWebSocketUrl, traderPreferenceBit, traderPreferenceKey, transferCollateral, uncrossCrank, withdrawFunds, ws_exports as ws };
//# sourceMappingURL=index.js.map