import assert from "node:assert/strict";
import test from "node:test";
import {
	buildModelCatalog,
	DEFAULT_BASE_URL,
	inferModelDefinition,
	isEligibleChatModel,
	normalizeBaseUrl,
	parseModelListResponse,
	resolveBaseUrl,
} from "../extensions/helpers.ts";

test("resolveBaseUrl defaults to China and handles region aliases", () => {
	assert.equal(resolveBaseUrl({}), DEFAULT_BASE_URL);
	assert.equal(resolveBaseUrl({ DASHSCOPE_REGION: "CN" }), DEFAULT_BASE_URL);
	assert.equal(
		resolveBaseUrl({ DASHSCOPE_REGION: "international" }),
		"https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
	);
	assert.equal(resolveBaseUrl({ DASHSCOPE_REGION: "virginia" }), "https://dashscope-us.aliyuncs.com/compatible-mode/v1");
	assert.throws(() => resolveBaseUrl({ DASHSCOPE_REGION: "moon" }), /Unsupported DASHSCOPE_REGION/);
});

test("normalizeBaseUrl appends the compatibility path only to host-only URLs", () => {
	assert.equal(normalizeBaseUrl("https://example.com"), "https://example.com/compatible-mode/v1");
	assert.equal(normalizeBaseUrl("https://example.com/"), "https://example.com/compatible-mode/v1");
	assert.equal(normalizeBaseUrl("https://example.com/compatible-mode/v1/"), "https://example.com/compatible-mode/v1");
	assert.equal(normalizeBaseUrl("https://proxy.example.com/custom/v1"), "https://proxy.example.com/custom/v1");
	assert.equal(normalizeBaseUrl("https://proxy.example.com/custom"), "https://proxy.example.com/custom");
	assert.throws(() => normalizeBaseUrl("not a URL"), /valid http\(s\) URL/);
	assert.throws(() => normalizeBaseUrl("http://proxy.example.com"), /must use https/);
	assert.throws(() => normalizeBaseUrl("https://user:secret@example.com"), /must not contain credentials/);
});

test("custom base URL takes precedence over region", () => {
	assert.equal(
		resolveBaseUrl({ DASHSCOPE_BASE_URL: "https://workspace.cn-beijing.maas.aliyuncs.com", DASHSCOPE_REGION: "us" }),
		"https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
	);
});

test("eligibility keeps agent chat models and rejects non-agent APIs", () => {
	const accepted = [
		"qwen3.8-max",
		"qwen3.8-max-latest",
		"qwen3-coder-plus-2025-09-23",
		"qwen3-vl-plus",
		"qwen-plus-2025-12-01",
		"qwen-coder-plus",
		"qwq-plus",
		"deepseek-v4-pro",
		"siliconflow/deepseek-v3.2",
		"kimi/kimi-k2.7-code",
		"kimi/kimi-k3",
		"ZHIPU/GLM-5.2",
		"MiniMax/MiniMax-M3",
		"xiaomi/mimo-v2.5-pro",
	];
	for (const id of accepted) assert.equal(isEligibleChatModel(id), true, id);

	const rejected = [
		"qwen-image-3.0",
		"qwen3.7-text-embedding",
		"qwen-audio-3.0-asr-flash",
		"qwen3-tts-flash",
		"qwen3-omni-flash",
		"qwen3.5-omni-plus-realtime",
		"qwen-mt-plus",
		"qwen-deep-research",
		"qwen-flash-character",
		"qwen3.5-ocr",
		"qwen-long",
		"qwen-max-longcontext",
		"qwen-1.8b-longcontext-chat",
		"qwen1.5-7b-chat",
		"codeqwen1.5-7b-chat",
		"qwen2.5-1.5b-instruct",
		"deepseek-r1-distill-qwen-32b",
		"minimax-video-01",
		"MiniMax/MiniMax-Hailuo-02",
		"glm-4v",
		"kimi-audio-preview",
		"wan2.7-image",
	];
	for (const id of rejected) assert.equal(isEligibleChatModel(id), false, id);
});

test("exact metadata is applied to recommended models", () => {
	const qwen = inferModelDefinition("qwen3.8-max");
	assert.equal(qwen.contextWindow, 1_000_000);
	assert.equal(qwen.maxTokens, 131_072);
	assert.deepEqual(qwen.input, ["text", "image"]);
	assert.equal(qwen.compat.thinkingFormat, "qwen");
	assert.equal(qwen.compat.supportsReasoningEffort, true);
	assert.deepEqual(qwen.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

	const coder = inferModelDefinition("qwen3-coder-plus-2025-09-23");
	assert.equal(coder.contextWindow, 1_000_000);
	assert.deepEqual(coder.input, ["text"]);

	const deepseek = inferModelDefinition("deepseek-v4-pro");
	assert.equal(deepseek.maxTokens, 384_000);
	assert.equal(deepseek.thinkingLevelMap?.max, "max");

	const kimi = inferModelDefinition("kimi/kimi-k3");
	assert.equal(kimi.reasoning, true);
	assert.equal(kimi.contextWindow, 1_048_576);
	assert.equal(kimi.maxTokens, 131_072);
	assert.deepEqual(kimi.input, ["text", "image"]);
	assert.equal(kimi.compat.supportsReasoningEffort, false);
});

test("eligible unknown model IDs receive conservative family metadata", () => {
	const model = inferModelDefinition("qwen3.9-coder-plus-2027-01-01");
	assert.equal(model.reasoning, true);
	assert.equal(model.contextWindow, 1_000_000);
	assert.equal(model.maxTokens, 65_536);
	assert.deepEqual(model.input, ["text"]);
});

test("parseModelListResponse validates the OpenAI model list shape", () => {
	assert.deepEqual(parseModelListResponse({ object: "list", data: [{ id: "qwen3.8-max" }, { id: "glm-5.2" }] }), [
		"qwen3.8-max",
		"glm-5.2",
	]);
	assert.throws(() => parseModelListResponse(null), /data array/);
	assert.throws(() => parseModelListResponse({ data: {} }), /data array/);
	assert.throws(() => parseModelListResponse({ data: [{ name: "missing-id" }] }), /string id/);
	assert.throws(() => parseModelListResponse({ data: [{ id: " " }] }), /cannot be empty/);
});

test("buildModelCatalog filters, deduplicates, and puts recommendations first", () => {
	const models = buildModelCatalog([
		"zzz-unsupported",
		"glm-5.2",
		"qwen3.7-plus",
		"qwen3.8-max",
		"qwen-image-3.0",
		"glm-5.2",
		"qwen3.9-coder-plus",
	]);
	assert.deepEqual(
		models.map((model) => model.id),
		["qwen3.8-max", "qwen3.7-plus", "glm-5.2", "qwen3.9-coder-plus"],
	);
});
