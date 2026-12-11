package com.aiagent.support;

import com.aiagent.ai.llm.LlmClient;
import com.aiagent.ai.llm.LlmModels.*;
import com.aiagent.exception.AiUnavailableException;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import java.util.Deque;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;

/** Deterministic stand-in for the LLM: replays scripted responses and records every request it receives. */
public class ScriptedLlmClient implements LlmClient {

    private final Deque<Function<LlmRequest, LlmResponse>> script = new ConcurrentLinkedDeque<>();
    public final List<LlmRequest> requests = new CopyOnWriteArrayList<>();
    public volatile boolean configured = true;

    @Override
    public LlmResponse chat(LlmRequest request) {
        requests.add(request);
        Function<LlmRequest, LlmResponse> next = script.poll();
        if (next == null) {
            throw new IllegalStateException("No scripted LLM response left");
        }
        return next.apply(request);
    }

    @Override
    public boolean isConfigured() {
        return configured;
    }

    @Override
    public String modelName() {
        return "scripted";
    }

    public ScriptedLlmClient then(Function<LlmRequest, LlmResponse> step) {
        script.add(step);
        return this;
    }

    public ScriptedLlmClient thenText(String text) {
        return then(r -> text(text));
    }

    public ScriptedLlmClient thenCall(String tool, String argsJson) {
        return then(r -> call(tool, argsJson));
    }

    public ScriptedLlmClient thenFail() {
        return then(r -> {
            throw new AiUnavailableException("The AI service is temporarily unavailable. Please try again.");
        });
    }

    public void reset() {
        script.clear();
        requests.clear();
        configured = true;
    }

    public LlmRequest lastRequest() {
        return requests.get(requests.size() - 1);
    }

    public static LlmResponse text(String text) {
        return new LlmResponse(text, List.of(), "stop", new Usage(10, 10));
    }

    public static LlmResponse call(String tool, String argsJson) {
        return new LlmResponse(null, List.of(new ToolCall("call_" + UUID.randomUUID(), tool, argsJson)),
                "tool_calls", new Usage(10, 10));
    }

    @TestConfiguration
    public static class Config {
        @Bean
        @Primary
        public ScriptedLlmClient scriptedLlmClient() {
            return new ScriptedLlmClient();
        }
    }
}
