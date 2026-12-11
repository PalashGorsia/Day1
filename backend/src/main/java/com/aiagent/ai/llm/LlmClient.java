package com.aiagent.ai.llm;

import com.aiagent.ai.llm.LlmModels.LlmRequest;
import com.aiagent.ai.llm.LlmModels.LlmResponse;

/** Abstraction over a chat-completion LLM with tool calling. */
public interface LlmClient {

    /** @throws com.aiagent.exception.AiUnavailableException when the provider is unreachable or rejects the call */
    LlmResponse chat(LlmRequest request);

    boolean isConfigured();

    String modelName();
}
